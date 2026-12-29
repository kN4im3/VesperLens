package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"vesperlens/internal/config"
	"vesperlens/internal/crypto"
	"vesperlens/internal/model"
	"vesperlens/internal/provider"
	"vesperlens/internal/service"
	"vesperlens/internal/testutil"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// tokenEnv wires the real router to a throw-away database and a fake Quake upstream whose
// search endpoint hit-count is the ground truth for "did this request spend credits?".
type tokenEnv struct {
	t      *testing.T
	r      *gin.Engine
	db     *gorm.DB
	auth   *service.AuthService
	hits   *atomic.Int64
	pw     map[string]string
	jwtFor map[string]string
}

func newTokenEnv(t *testing.T) *tokenEnv {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db := testutil.NewDB(t)
	cfg := &config.Config{
		JWTSecret:      "token-e2e-secret-0123456789abcdef0123",
		JWTExpireHours: 1,
		EncryptionKey:  []byte("0123456789abcdef0123456789abcdef"),
		DataDir:        t.TempDir(),
		GinMode:        gin.TestMode,
	}

	hits := &atomic.Int64{}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v3/search/quake_service":
			hits.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0, "message": "Successful.",
				"data": []any{map[string]any{
					"ip": "203.0.113.10", "port": 443, "transport": "tcp", "domain": "demo.example.com",
					"service": map[string]any{"name": "http/ssl", "http": map[string]any{"title": "Demo", "status_code": 200, "host": "demo.example.com"}},
				}},
				"meta": map[string]any{"pagination": map[string]any{"total": 1, "count": 1}},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(upstream.Close)

	if err := db.Create(&model.ProviderConfig{Name: "quake", DisplayName: "Quake", BaseURL: upstream.URL, TimeoutSec: 20, Enabled: true}).Error; err != nil {
		t.Fatal(err)
	}
	provSvc := service.NewProviderService(db, cfg, provider.NewRegistry())
	if _, err := provSvc.UpdateConfig("quake", service.UpdateProviderInput{APIKey: "quake-test-key"}); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	e := &tokenEnv{
		t: t, db: db, hits: hits,
		r:      NewRouter(ctx, cfg, db),
		auth:   service.NewAuthService(db, cfg),
		pw:     map[string]string{},
		jwtFor: map[string]string{},
	}
	return e
}

func (e *tokenEnv) user(name string, role model.Role) *model.User {
	e.t.Helper()
	pw := "Passw0rd-" + name + "-1"
	hash, _ := crypto.HashPassword(pw)
	u := &model.User{Username: name, PasswordHash: hash, Role: role, Active: true}
	if err := e.db.Create(u).Error; err != nil {
		e.t.Fatal(err)
	}
	tok, _, err := e.auth.Login(name, pw)
	if err != nil {
		e.t.Fatal(err)
	}
	e.pw[name], e.jwtFor[name] = pw, tok
	return u
}

type resp struct {
	code int
	raw  string
	body map[string]any
}

func (e *tokenEnv) do(method, path, bearer string, payload any) resp {
	e.t.Helper()
	var rd *bytes.Reader
	if payload != nil {
		raw, _ := json.Marshal(payload)
		rd = bytes.NewReader(raw)
	} else {
		rd = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, "/api/v1"+path, rd)
	req.Header.Set("Content-Type", "application/json")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	w := httptest.NewRecorder()
	e.r.ServeHTTP(w, req)
	out := resp{code: w.Code, raw: w.Body.String()}
	_ = json.Unmarshal(w.Body.Bytes(), &out.body)
	return out
}

func (r resp) data() map[string]any {
	d, _ := r.body["data"].(map[string]any)
	return d
}

// mint creates a token for user via the real endpoint and returns the plaintext.
func (e *tokenEnv) mint(user string, allowLive bool) (string, uint) {
	e.t.Helper()
	res := e.do("POST", "/auth/tokens", e.jwtFor[user], map[string]any{
		"name": user + "-agent", "password": e.pw[user], "allow_live": allowLive,
	})
	if res.code != 200 {
		e.t.Fatalf("create token: %d %s", res.code, res.raw)
	}
	plain, _ := res.data()["token"].(string)
	info, _ := res.data()["info"].(map[string]any)
	id, _ := info["id"].(float64)
	if !strings.HasPrefix(plain, "vl_") {
		e.t.Fatalf("token should start with vl_: %q", plain)
	}
	return plain, uint(id)
}

func searchBody(q string, forceLive bool) map[string]any {
	return map[string]any{"providers": []string{"quake"}, "query": q, "page": 1, "page_size": 10, "force_live": forceLive}
}

func assetCount(r resp) int {
	a, _ := r.data()["assets"].([]any)
	return len(a)
}

// The core guarantee: a token without allow_live can read what the platform already cached but can
// never make the server call an upstream engine - whatever the request body says.
func TestCacheOnlyTokenNeverReachesUpstream(t *testing.T) {
	e := newTokenEnv(t)
	e.user("ann", model.RoleAnalyst)

	// 1. A normal logged-in search goes upstream once and fills the cache.
	live := e.do("POST", "/search", e.jwtFor["ann"], searchBody(`app:"nginx"`, false))
	if live.code != 200 || assetCount(live) != 1 || e.hits.Load() != 1 {
		t.Fatalf("baseline live search: %d hits=%d %s", live.code, e.hits.Load(), live.raw)
	}

	cacheTok, _ := e.mint("ann", false)

	// 2. The cache-only token is served from that cache - even when it asks for force_live.
	for _, force := range []bool{false, true} {
		r := e.do("POST", "/search", cacheTok, searchBody(`app:"nginx"`, force))
		if r.code != 200 || assetCount(r) != 1 || r.data()["from_cache"] != true {
			t.Fatalf("cached query via token (force_live=%v): %d %s", force, r.code, r.raw)
		}
	}
	if e.hits.Load() != 1 {
		t.Fatalf("cache-only token reached the upstream: hits=%d", e.hits.Load())
	}

	// 3. A query that was never cached returns nothing plus an explanation - and still no upstream call.
	miss := e.do("POST", "/search", cacheTok, searchBody(`app:"apache"`, true))
	if miss.code != 200 || assetCount(miss) != 0 {
		t.Fatalf("uncached query via cache-only token: %d %s", miss.code, miss.raw)
	}
	if w, _ := miss.data()["warnings"].([]any); len(w) == 0 || !strings.Contains(w[0].(string), "仅缓存") {
		t.Fatalf("expected a cache-only explanation, got %s", miss.raw)
	}
	if e.hits.Load() != 1 {
		t.Fatalf("cache-only token reached the upstream on a miss: hits=%d", e.hits.Load())
	}

	// 4. Multi-engine aggregate mode takes a different code path; it must be cache-only too.
	agg := e.do("POST", "/search", cacheTok, map[string]any{
		"providers": []string{"quake", "fofa", "zoomeye"}, "query": `app:"iis"`, "page": 1, "page_size": 10, "force_live": true,
	})
	if agg.code != 200 && agg.code != 400 {
		t.Fatalf("aggregate via token: %d %s", agg.code, agg.raw)
	}
	if e.hits.Load() != 1 {
		t.Fatalf("aggregate search with a cache-only token reached the upstream: hits=%d", e.hits.Load())
	}

	// 5. Async export is cache-only as well: it is accepted but finds nothing and fails without spending credits.
	exp := e.do("POST", "/export-tasks", cacheTok, map[string]any{"provider": "quake", "query": `app:"tomcat"`, "format": "csv", "target_count": 50, "force_live": true})
	if exp.code != 200 {
		t.Fatalf("export via token: %d %s", exp.code, exp.raw)
	}
	taskID := uint(exp.data()["id"].(float64))
	deadline := time.Now().Add(10 * time.Second)
	for {
		var task model.ExportTask
		e.db.First(&task, taskID)
		if task.Status != "pending" && task.Status != "running" {
			if task.Status != "failed" || !strings.Contains(task.ErrorMsg, "缓存") {
				t.Fatalf("cache-only export should fail with a no-cache message, got %q / %q", task.Status, task.ErrorMsg)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("export task did not finish")
		}
		time.Sleep(100 * time.Millisecond)
	}
	if e.hits.Load() != 1 {
		t.Fatalf("cache-only export reached the upstream: hits=%d", e.hits.Load())
	}

	// 6. A token created with allow_live may query upstream.
	liveTok, _ := e.mint("ann", true)
	r := e.do("POST", "/search", liveTok, searchBody(`app:"apache"`, false))
	if r.code != 200 || assetCount(r) != 1 || e.hits.Load() != 2 {
		t.Fatalf("allow_live token should reach upstream: %d hits=%d %s", r.code, e.hits.Load(), r.raw)
	}
}

// Tokens are a narrow credential: they cannot manage credentials or reach administration, AI or write endpoints.
func TestTokenRouteAllowlistAndRoles(t *testing.T) {
	e := newTokenEnv(t)
	e.user("root", model.RoleAdmin)
	e.user("vic", model.RoleViewer)
	adminTok, _ := e.mint("root", true) // even an admin's most powerful token stays inside the allowlist
	viewerTok, _ := e.mint("vic", false)

	forbidden := []struct{ method, path string }{
		{"POST", "/auth/tokens"}, // cannot mint more tokens
		{"GET", "/auth/tokens"},
		{"DELETE", "/auth/tokens/1"},
		{"POST", "/auth/password"},
		{"GET", "/users"},
		{"POST", "/users"},
		{"GET", "/admin/tokens"},
		{"GET", "/settings"},
		{"GET", "/audit-logs"},
		{"PUT", "/providers/quake"},
		{"GET", "/llm/providers"},
		{"POST", "/llm/providers"},
		{"POST", "/ai/chat"},
		{"POST", "/enterprises"},
		{"POST", "/icp/lookup"},
		{"POST", "/enterprises/1/aggregate"},
		{"POST", "/search/batch"},
		{"POST", "/monitors"},
		{"POST", "/projects"},
	}
	for _, f := range forbidden {
		r := e.do(f.method, f.path, adminTok, map[string]any{})
		if r.code != 403 || r.body["reason"] != "api_token_route_forbidden" {
			t.Errorf("%s %s with an admin token must be refused as a forbidden route, got %d %s", f.method, f.path, r.code, r.raw)
		}
	}

	allowed := []struct{ method, path string }{
		{"GET", "/auth/me"}, {"GET", "/search/presets"}, {"GET", "/search/fields"},
		{"GET", "/providers"}, {"GET", "/credits/summary"}, {"GET", "/history"},
		{"GET", "/enterprises"}, {"GET", "/icp"}, {"GET", "/export-tasks"}, {"GET", "/projects"},
	}
	for _, a := range allowed {
		if r := e.do(a.method, a.path, viewerTok, nil); r.code != 200 {
			t.Errorf("%s %s should be reachable with a token, got %d %s", a.method, a.path, r.code, r.raw)
		}
	}
	if r := e.do("POST", "/search/translate", viewerTok, map[string]any{}); r.code != 200 {
		t.Errorf("translate: %d %s", r.code, r.raw)
	}

	// The user's role still applies: a viewer's token cannot create exports.
	if r := e.do("POST", "/export-tasks", viewerTok, map[string]any{"provider": "quake", "query": "x", "format": "csv"}); r.code != 403 || r.body["reason"] != nil {
		t.Errorf("viewer token must be refused by the role check, got %d %s", r.code, r.raw)
	}

	// Quota lookups ask the upstream engines, so they need allow_live.
	if r := e.do("GET", "/providers/quotas", viewerTok, nil); r.code != 403 || r.body["reason"] != "api_token_live_forbidden" {
		t.Errorf("quotas with a cache-only token: %d %s", r.code, r.raw)
	}
	if r := e.do("GET", "/providers/quotas", adminTok, nil); r.code == 403 {
		t.Errorf("quotas with an allow_live token should not be refused: %d %s", r.code, r.raw)
	}

	// Browser sessions are unaffected by the allowlist.
	if r := e.do("GET", "/users", e.jwtFor["root"], nil); r.code != 200 {
		t.Errorf("admin session must still reach /users: %d %s", r.code, r.raw)
	}
}

func TestTokenLifecycleAndSecretHandling(t *testing.T) {
	e := newTokenEnv(t)
	e.user("lee", model.RoleAnalyst)

	// Wrong password / missing password / bad input are refused.
	for name, body := range map[string]map[string]any{
		"wrong password":  {"name": "x", "password": "nope-nope-nope"},
		"no password":     {"name": "x"},
		"no name":         {"name": "  ", "password": e.pw["lee"]},
		"too long expiry": {"name": "x", "password": e.pw["lee"], "expires_in_days": 400},
	} {
		if r := e.do("POST", "/auth/tokens", e.jwtFor["lee"], body); r.code != 400 {
			t.Errorf("%s: want 400, got %d %s", name, r.code, r.raw)
		}
	}

	plain, id := e.mint("lee", false)

	// Only the hash is stored; the list never returns secret material.
	var row model.APIToken
	e.db.First(&row, id)
	if row.TokenHash != crypto.HashAPIToken(plain) || strings.Contains(row.TokenHash, plain) {
		t.Fatalf("stored hash mismatch: %+v", row)
	}
	var cnt int64
	e.db.Raw("SELECT count(*) FROM api_tokens WHERE token_hash = ? OR prefix = ?", plain, plain).Scan(&cnt)
	if cnt != 0 {
		t.Fatal("plaintext token must not be stored")
	}
	list := e.do("GET", "/auth/tokens", e.jwtFor["lee"], nil)
	if strings.Contains(list.raw, plain) || strings.Contains(list.raw, row.TokenHash) || strings.Contains(list.raw, "token_hash") {
		t.Fatalf("token list leaked secret material: %s", list.raw)
	}
	if exp := row.ExpiresAt.Sub(row.CreatedAt); exp < 89*24*time.Hour || exp > 91*24*time.Hour {
		t.Fatalf("default expiry should be ~90 days, got %v", exp)
	}

	// Usage tracking is throttled: the first call records it, a second within minutes does not rewrite it.
	if r := e.do("GET", "/search/presets", plain, nil); r.code != 200 {
		t.Fatal(r.raw)
	}
	e.db.First(&row, id)
	if row.LastUsedAt == nil {
		t.Fatal("last_used_at should be set after use")
	}
	first := *row.LastUsedAt
	e.do("GET", "/search/presets", plain, nil)
	e.db.First(&row, id)
	if !row.LastUsedAt.Equal(first) {
		t.Fatal("last_used_at should not be rewritten on every request")
	}

	// Other users cannot revoke it; the owner can; afterwards it is dead.
	e.user("mal", model.RoleAnalyst)
	if r := e.do("DELETE", "/auth/tokens/"+strconv.Itoa(int(id)), e.jwtFor["mal"], nil); r.code != 404 {
		t.Fatalf("another user must not revoke the token: %d %s", r.code, r.raw)
	}
	if r := e.do("GET", "/search/presets", plain, nil); r.code != 200 {
		t.Fatal("token must still work after a failed revoke attempt")
	}
	if r := e.do("DELETE", "/auth/tokens/"+strconv.Itoa(int(id)), e.jwtFor["lee"], nil); r.code != 200 {
		t.Fatalf("owner revoke: %d %s", r.code, r.raw)
	}
	dead := e.do("GET", "/search/presets", plain, nil)
	if dead.code != 401 {
		t.Fatalf("revoked token must be refused, got %d", dead.code)
	}

	// Revoked, expired and unknown tokens are indistinguishable.
	expiredTok, expiredID := e.mint("lee", false)
	e.db.Model(&model.APIToken{}).Where("id = ?", expiredID).Update("expires_at", time.Now().Add(-time.Minute))
	exp := e.do("GET", "/search/presets", expiredTok, nil)
	unknown := e.do("GET", "/search/presets", "vl_"+strings.Repeat("A", 43), nil)
	if exp.code != 401 || unknown.code != 401 || exp.body["message"] != dead.body["message"] || unknown.body["message"] != dead.body["message"] {
		t.Fatalf("invalid tokens must give one uniform answer: %q / %q / %q", dead.body["message"], exp.body["message"], unknown.body["message"])
	}

	// Garbage that merely starts like a token never falls through to JWT parsing or panics.
	if r := e.do("GET", "/search/presets", "vl_", nil); r.code != 401 {
		t.Fatalf("bare prefix: %d", r.code)
	}
}

// Anything that signals "this account may be compromised or gone" takes the account's tokens with it.
func TestTokensDieWithTheirAccountState(t *testing.T) {
	e := newTokenEnv(t)
	e.user("root", model.RoleAdmin)
	target := e.user("zed", model.RoleAnalyst)
	tok := func() string { p, _ := e.mint("zed", false); return p }
	works := func(p string) bool { return e.do("GET", "/search/presets", p, nil).code == 200 }

	// Disable then re-enable: the old token must not come back to life.
	p1 := tok()
	if !works(p1) {
		t.Fatal("fresh token should work")
	}
	if r := e.do("PUT", "/users/"+strconv.Itoa(int(target.ID)), e.jwtFor["root"], map[string]any{"active": false}); r.code != 200 {
		t.Fatalf("disable: %d %s", r.code, r.raw)
	}
	if works(p1) {
		t.Fatal("token must not work for a disabled account")
	}
	if r := e.do("PUT", "/users/"+strconv.Itoa(int(target.ID)), e.jwtFor["root"], map[string]any{"active": true}); r.code != 200 {
		t.Fatalf("re-enable: %d %s", r.code, r.raw)
	}
	if works(p1) {
		t.Fatal("re-enabling an account must not resurrect tokens revoked by disabling it")
	}

	// Admin password reset revokes tokens and forces a password change before any token can be used again.
	e.jwtFor["zed"] = func() string { tk, _, _ := e.auth.Login("zed", e.pw["zed"]); return tk }()
	p2 := tok()
	if !works(p2) {
		t.Fatal("new token should work")
	}
	if r := e.do("POST", "/users/"+strconv.Itoa(int(target.ID))+"/reset-password", e.jwtFor["root"], map[string]any{"new_password": "Temp-Reset-Pass-9"}); r.code != 200 {
		t.Fatalf("reset: %d %s", r.code, r.raw)
	}
	if works(p2) {
		t.Fatal("admin password reset must revoke the user's tokens")
	}
	// Isolate the revocation from the forced-password-change gate (which also blocks the token):
	// once the user has changed their password the old token must still be dead.
	e.db.Model(&model.User{}).Where("id = ?", target.ID).Update("must_change_password", false)
	if r := e.do("GET", "/search/presets", p2, nil); r.code != 401 {
		t.Fatalf("the token must be revoked, not merely blocked by the pending password change: %d %s", r.code, r.raw)
	}
	e.db.Model(&model.User{}).Where("id = ?", target.ID).Update("must_change_password", true)

	// A user who still has a pending forced password change cannot use a token (it cannot be created either).
	e.db.Model(&model.User{}).Where("id = ?", target.ID).Update("must_change_password", false)
	e.jwtFor["zed"], _, _ = e.auth.Login("zed", "Temp-Reset-Pass-9")
	e.pw["zed"] = "Temp-Reset-Pass-9"
	p3 := tok()
	e.db.Model(&model.User{}).Where("id = ?", target.ID).Update("must_change_password", true)
	if r := e.do("GET", "/search/presets", p3, nil); r.code != 403 || r.body["reason"] != "password_change_required" {
		t.Fatalf("token of a user pending a forced password change: %d %s", r.code, r.raw)
	}
	e.db.Model(&model.User{}).Where("id = ?", target.ID).Update("must_change_password", false)

	// A user disabled behind the application's back (no revocation happened) is refused as well.
	p4 := tok()
	e.db.Model(&model.User{}).Where("id = ?", target.ID).Update("active", false)
	if r := e.do("GET", "/search/presets", p4, nil); r.code != 403 {
		t.Fatalf("a disabled account's still-valid token must be refused: %d %s", r.code, r.raw)
	}
	e.db.Model(&model.User{}).Where("id = ?", target.ID).Update("active", true)

	// Deleting the user removes the tokens.
	if r := e.do("DELETE", "/users/"+strconv.Itoa(int(target.ID)), e.jwtFor["root"], nil); r.code != 200 {
		t.Fatalf("delete: %d %s", r.code, r.raw)
	}
	var left int64
	e.db.Model(&model.APIToken{}).Where("user_id = ?", target.ID).Count(&left)
	if left != 0 || works(p3) {
		t.Fatalf("deleting a user must delete their tokens (left=%d)", left)
	}
}

func TestAdminCanListAndRevokeAnyToken(t *testing.T) {
	e := newTokenEnv(t)
	e.user("root", model.RoleAdmin)
	e.user("ivy", model.RoleAnalyst)
	plain, id := e.mint("ivy", false)

	if r := e.do("GET", "/admin/tokens", e.jwtFor["ivy"], nil); r.code != 403 {
		t.Fatalf("non-admin must not list all tokens: %d", r.code)
	}
	list := e.do("GET", "/admin/tokens", e.jwtFor["root"], nil)
	if list.code != 200 || !strings.Contains(list.raw, `"username":"ivy"`) || strings.Contains(list.raw, plain) {
		t.Fatalf("admin list: %d %s", list.code, list.raw)
	}
	if r := e.do("DELETE", "/admin/tokens/"+strconv.Itoa(int(id)), e.jwtFor["root"], nil); r.code != 200 {
		t.Fatalf("admin revoke: %d %s", r.code, r.raw)
	}
	if r := e.do("GET", "/search/presets", plain, nil); r.code != 401 {
		t.Fatalf("revoked-by-admin token still works: %d", r.code)
	}
}

func TestTokenRateLimitIsPerToken(t *testing.T) {
	e := newTokenEnv(t)
	e.user("rae", model.RoleAnalyst)
	busy, _ := e.mint("rae", false)
	other, _ := e.mint("rae", false)

	var limited int
	for i := 0; i < 70; i++ {
		if r := e.do("GET", "/search/presets", busy, nil); r.code == 429 {
			limited++
		}
	}
	if limited < 5 {
		t.Fatalf("a token hammering the API should hit the per-token limit, only %d refusals", limited)
	}
	if r := e.do("GET", "/search/presets", other, nil); r.code != 200 {
		t.Fatalf("another token must have its own budget: %d", r.code)
	}
	if r := e.do("GET", "/search/presets", e.jwtFor["rae"], nil); r.code != 200 {
		t.Fatalf("browser sessions are not throttled by token usage: %d", r.code)
	}
}
