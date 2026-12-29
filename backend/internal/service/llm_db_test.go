package service

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"vesperlens/internal/config"
	"vesperlens/internal/crypto"
	"vesperlens/internal/model"
	"vesperlens/internal/testutil"

	"gorm.io/gorm"
)

func boolPtr(b bool) *bool { return &b }

// allowLoopbackLLM lets the SSRF guard accept the httptest server on 127.0.0.1.
func allowLoopbackLLM(t *testing.T) {
	t.Helper()
	t.Setenv("VESPERLENS_ALLOW_PRIVATE_LLM", "true")
	t.Setenv("CYBERLENS_ALLOW_PRIVATE_LLM", "")
}

func newLLMTestSvc(t *testing.T) (*LLMService, *gorm.DB) {
	t.Helper()
	db := testutil.NewDB(t)
	cfg := &config.Config{EncryptionKey: []byte("0123456789abcdef0123456789abcdef")}
	return NewLLMService(db, cfg, nil), db
}

// fakeOpenAI is a minimal OpenAI-compatible server that records every request.
type fakeOpenAI struct {
	*httptest.Server
	mu       sync.Mutex
	auths    []string
	bodies   []map[string]any
	respond  func(call int, body map[string]any) string
	redirect string
}

func newFakeOpenAI(t *testing.T, respond func(call int, body map[string]any) string) *fakeOpenAI {
	t.Helper()
	f := &fakeOpenAI{respond: respond}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if f.redirect != "" && r.URL.Path == "/v1/chat/completions" {
			http.Redirect(w, r, f.redirect, http.StatusTemporaryRedirect)
			return
		}
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(raw, &body)
		f.mu.Lock()
		f.auths = append(f.auths, r.Header.Get("Authorization"))
		f.bodies = append(f.bodies, body)
		call := len(f.bodies)
		f.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(f.respond(call, body)))
	}))
	t.Cleanup(f.Close)
	return f
}

func textReply(content string) string {
	b, _ := json.Marshal(map[string]any{
		"model": "fake-model-1",
		"choices": []map[string]any{{
			"finish_reason": "stop",
			"message":       map[string]any{"role": "assistant", "content": content},
		}},
	})
	return string(b)
}

func TestCreateProviderEncryptsKeyAndManagesDefault(t *testing.T) {
	s, db := newLLMTestSvc(t)
	first, err := s.CreateProvider(LLMProviderInput{Name: "A", Model: "m1", BaseURL: "https://api.example.com/v1", APIKey: "sk-secret-AAAA1111"})
	if err != nil {
		t.Fatal(err)
	}
	if !first.IsDefault || !first.Enabled || !first.HasKey {
		t.Fatalf("first enabled provider must become default: %+v", first)
	}
	var stored model.LLMProvider
	db.First(&stored, first.ID)
	if stored.APIKeyEnc == "" || strings.Contains(stored.APIKeyEnc, "sk-secret") || strings.Contains(stored.APIKeyMasked, "secret-AAAA") {
		t.Fatalf("key must be encrypted and masked at rest: enc=%q masked=%q", stored.APIKeyEnc, stored.APIKeyMasked)
	}
	if plain, err := s.decryptAPIKey(&stored); err != nil || plain != "sk-secret-AAAA1111" {
		t.Fatalf("decrypt round trip failed: %q %v", plain, err)
	}

	second, err := s.CreateProvider(LLMProviderInput{Name: "B", Model: "m2", BaseURL: "https://api.example.org/v1", IsDefault: boolPtr(true)})
	if err != nil {
		t.Fatal(err)
	}
	var defaults int64
	db.Model(&model.LLMProvider{}).Where("is_default = ?", true).Count(&defaults)
	if defaults != 1 {
		t.Fatalf("exactly one default expected, got %d", defaults)
	}
	got, _ := s.ResolveActiveProvider(nil)
	if got.ID != second.ID {
		t.Fatalf("default must resolve to the newest default: %d vs %d", got.ID, second.ID)
	}

	list, _ := s.ListProviders()
	raw, _ := json.Marshal(list)
	if strings.Contains(string(raw), "sk-secret") || strings.Contains(string(raw), stored.APIKeyEnc) {
		t.Fatal("provider list JSON must never contain key material")
	}
}

func TestUpdateProviderRequiresKeyWhenEndpointChanges(t *testing.T) {
	s, _ := newLLMTestSvc(t)
	p, err := s.CreateProvider(LLMProviderInput{Name: "GW", Model: "m", BaseURL: "https://gw.example.com/TenantA/v1", APIKey: "sk-one-key-0001"})
	if err != nil {
		t.Fatal(err)
	}

	// Cosmetic differences must not trigger the guard.
	if _, err := s.UpdateProvider(p.ID, LLMProviderInput{BaseURL: "https://GW.example.com/TenantA/v1/", Description: "同一个地址"}); err != nil {
		t.Fatalf("host case / trailing slash must be accepted: %v", err)
	}
	for _, changed := range []string{
		"https://evil.example.net/TenantA/v1",
		"https://gw.example.com/tenanta/v1", // path is case-sensitive
		"https://gw.example.com:8443/TenantA/v1",
	} {
		if _, err := s.UpdateProvider(p.ID, LLMProviderInput{BaseURL: changed}); err == nil {
			t.Fatalf("changing endpoint to %q without a new key must be rejected", changed)
		}
	}
	if _, err := s.UpdateProvider(p.ID, LLMProviderInput{BaseURL: "https://gw2.example.com/v1", APIKey: "sk-two-key-0002"}); err != nil {
		t.Fatalf("new endpoint with a new key must succeed: %v", err)
	}
	if _, err := s.UpdateProvider(p.ID, LLMProviderInput{BaseURL: "https://gw3.example.com/v1", APIKey: "__CLEAR__"}); err != nil {
		t.Fatalf("new endpoint with the key cleared must succeed: %v", err)
	}
	cleared, _ := s.UpdateProvider(p.ID, LLMProviderInput{Description: "x"})
	if cleared.HasKey {
		t.Fatal("__CLEAR__ must remove the stored key")
	}
	// A provider without a stored key can change endpoint freely.
	if _, err := s.UpdateProvider(p.ID, LLMProviderInput{BaseURL: "https://gw4.example.com/v1"}); err != nil {
		t.Fatalf("keyless provider may change endpoint: %v", err)
	}
}

func TestResolveActiveProviderRules(t *testing.T) {
	s, _ := newLLMTestSvc(t)
	if _, err := s.ResolveActiveProvider(nil); err == nil {
		t.Fatal("no provider configured must error")
	}
	a, _ := s.CreateProvider(LLMProviderInput{Name: "A", Model: "m", BaseURL: "https://a.example.com/v1"})
	b, _ := s.CreateProvider(LLMProviderInput{Name: "B", Model: "m", BaseURL: "https://b.example.com/v1", Enabled: boolPtr(false)})
	if b.IsDefault {
		t.Fatal("disabled provider must never become default")
	}
	id := b.ID
	if _, err := s.ResolveActiveProvider(&id); err == nil {
		t.Fatal("explicitly requesting a disabled provider must error")
	}
	if _, err := s.SetDefaultProvider(b.ID); err == nil {
		t.Fatal("disabled provider cannot be made default")
	}
	// Disable the default: resolution falls back to another enabled provider, or errors.
	if _, err := s.UpdateProvider(a.ID, LLMProviderInput{Enabled: boolPtr(false)}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ResolveActiveProvider(nil); err == nil {
		t.Fatal("all providers disabled must error")
	}
	if _, err := s.UpdateProvider(b.ID, LLMProviderInput{Enabled: boolPtr(true)}); err != nil {
		t.Fatal(err)
	}
	got, err := s.ResolveActiveProvider(nil)
	if err != nil || got.ID != b.ID {
		t.Fatalf("should fall back to the only enabled provider: %v %+v", err, got)
	}
}

func TestCompleteSendsDecryptedKeyOverSafeClient(t *testing.T) {
	allowLoopbackLLM(t)
	s, db := newLLMTestSvc(t)
	srv := newFakeOpenAI(t, func(int, map[string]any) string { return textReply("OK 已连通") })

	p, err := s.CreateProvider(LLMProviderInput{Name: "Fake", Model: "fake-model", BaseURL: srv.URL + "/v1", APIKey: "sk-live-key-9999"})
	if err != nil {
		t.Fatal(err)
	}
	res, err := s.TestProvider(context.Background(), p.ID)
	if err != nil || !res.Connected {
		t.Fatalf("test connection failed: %+v %v", res, err)
	}
	if len(srv.auths) != 1 || srv.auths[0] != "Bearer sk-live-key-9999" {
		t.Fatalf("stored key must be decrypted into the Authorization header, got %v", srv.auths)
	}
	if srv.bodies[0]["model"] != "fake-model" {
		t.Fatalf("configured model not sent: %v", srv.bodies[0]["model"])
	}

	// Legacy (pre-rebrand) ciphertext must still decrypt.
	legacy, _ := crypto.EncryptWithAAD(s.cfg.EncryptionKey, "sk-legacy-key-0000", legacyLLMProviderAAD(p.ID))
	db.Model(&model.LLMProvider{}).Where("id = ?", p.ID).Update("api_key_enc", legacy)
	if _, err := s.TestProvider(context.Background(), p.ID); err != nil {
		t.Fatal(err)
	}
	if srv.auths[len(srv.auths)-1] != "Bearer sk-legacy-key-0000" {
		t.Fatalf("legacy-AAD key not honoured: %v", srv.auths)
	}
}

func TestCompleteRefusesRedirectsAndPrivateEndpoints(t *testing.T) {
	allowLoopbackLLM(t)
	s, _ := newLLMTestSvc(t)

	var leaked bool
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		leaked = r.Header.Get("Authorization") != ""
		_, _ = w.Write([]byte(textReply("should never be reached")))
	}))
	defer target.Close()
	srv := newFakeOpenAI(t, func(int, map[string]any) string { return textReply("x") })
	srv.redirect = target.URL + "/steal"

	p, _ := s.CreateProvider(LLMProviderInput{Name: "Redir", Model: "m", BaseURL: srv.URL + "/v1", APIKey: "sk-redirect-0001"})
	res, _ := s.TestProvider(context.Background(), p.ID)
	if res.Connected || leaked {
		t.Fatalf("redirect must be refused and the key never forwarded: connected=%v leaked=%v", res.Connected, leaked)
	}

	// With the loopback allowance removed, the same stored endpoint is refused before any request.
	t.Setenv("VESPERLENS_ALLOW_PRIVATE_LLM", "")
	res, _ = s.TestProvider(context.Background(), p.ID)
	if res.Connected {
		t.Fatal("private endpoint must be refused when ALLOW_PRIVATE_LLM is off")
	}
	if _, err := s.CreateProvider(LLMProviderInput{Name: "Local", Model: "m", BaseURL: "http://127.0.0.1:11434/v1"}); err == nil {
		t.Fatal("creating a loopback endpoint must be rejected by default")
	}
}
