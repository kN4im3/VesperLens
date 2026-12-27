package service

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"vesperlens/internal/config"
	"vesperlens/internal/crypto"
	"vesperlens/internal/model"
)

func newTestLLMHTTPClient() *http.Client {
	return &http.Client{
		Timeout: 5 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

func TestCallOpenAIAndToolCallParsing(t *testing.T) {
	var gotPath, gotAuth string
	var gotBody map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotAuth = r.Header.Get("Authorization")
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &gotBody)

		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"model": "gpt-4o-mini-2024",
			"choices": [{
				"finish_reason": "tool_calls",
				"message": {
					"role": "assistant",
					"content": "正在为你查询",
					"tool_calls": [{
						"id": "call_123",
						"type": "function",
						"function": {
							"name": "search_assets",
							"arguments": "{\"domain\":\"example.com\",\"port\":\"443\"}"
						}
					}]
				}
			}]
		}`))
	}))
	defer srv.Close()

	temp := 0.2
	resp, err := callOpenAI(context.Background(), newTestLLMHTTPClient(), srv.URL+"/v1", "sk-test-secret", "gpt-4o-mini", LLMCompletionRequest{
		Messages: []LLMChatMessage{
			{Role: "system", Content: "sys"},
			{Role: "user", Content: "查 example.com"},
		},
		Tools:       buildAITools(AIModeAgent),
		MaxTokens:   512,
		Temperature: &temp,
	}, 512)
	if err != nil {
		t.Fatalf("callOpenAI failed: %v", err)
	}
	if gotPath != "/v1/chat/completions" {
		t.Fatalf("unexpected path: %s", gotPath)
	}
	if gotAuth != "Bearer sk-test-secret" {
		t.Fatalf("unexpected Authorization header: %s", gotAuth)
	}
	if gotBody["model"] != "gpt-4o-mini" {
		t.Fatalf("unexpected model in request: %v", gotBody["model"])
	}
	if tools, ok := gotBody["tools"].([]any); !ok || len(tools) != 5 {
		t.Fatalf("expected 5 agent tools, got %v", gotBody["tools"])
	}
	if resp.Content != "正在为你查询" || resp.Model != "gpt-4o-mini-2024" {
		t.Fatalf("unexpected response content/model: %+v", resp)
	}
	if len(resp.ToolCalls) != 1 || resp.ToolCalls[0].ID != "call_123" || resp.ToolCalls[0].Name != "search_assets" {
		t.Fatalf("unexpected tool calls: %+v", resp.ToolCalls)
	}
}

func TestCallAnthropicAndToolUseParsing(t *testing.T) {
	var gotPath, gotAPIKey, gotVersion string
	var gotBody map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotAPIKey = r.Header.Get("x-api-key")
		gotVersion = r.Header.Get("anthropic-version")
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &gotBody)

		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"model": "claude-sonnet-4-20250514",
			"stop_reason": "tool_use",
			"content": [
				{"type": "text", "text": "我来帮你翻译语法。"},
				{"type": "tool_use", "id": "toolu_01", "name": "translate_query", "input": {"domain": "example.com", "port": "443"}}
			]
		}`))
	}))
	defer srv.Close()

	resp, err := callAnthropic(context.Background(), newTestLLMHTTPClient(), srv.URL, "sk-ant-test", "claude-sonnet-4-20250514", LLMCompletionRequest{
		Messages: []LLMChatMessage{
			{Role: "system", Content: "system rule"},
			{Role: "user", Content: "翻译语法"},
			{Role: "assistant", Content: "prev", ToolCalls: []LLMToolCall{{ID: "t0", Name: "translate_query", Arguments: `{"port":"80"}`}}},
			{Role: "tool", ToolCallID: "t0", Content: `{"quake":"port:80"}`},
			{Role: "tool", ToolCallID: "t1", Content: `{"fofa":"port=\"80\""}`},
		},
		Tools:     buildAITools(AIModeSyntax),
		MaxTokens: 1024,
	}, 1024)
	if err != nil {
		t.Fatalf("callAnthropic failed: %v", err)
	}
	if gotPath != "/v1/messages" {
		t.Fatalf("unexpected path: %s", gotPath)
	}
	if gotAPIKey != "sk-ant-test" || gotVersion != "2023-06-01" {
		t.Fatalf("unexpected anthropic headers: key=%q ver=%q", gotAPIKey, gotVersion)
	}
	if gotBody["system"] != "system rule" {
		t.Fatalf("expected top-level system string, got %v", gotBody["system"])
	}
	tools, ok := gotBody["tools"].([]any)
	if !ok || len(tools) != 1 {
		t.Fatalf("expected 1 syntax tool, got %v", gotBody["tools"])
	}
	firstTool := tools[0].(map[string]any)
	if firstTool["name"] != "translate_query" || firstTool["input_schema"] == nil {
		t.Fatalf("unexpected anthropic tool schema: %+v", firstTool)
	}
	msgs := gotBody["messages"].([]any)
	// Consecutive tool results must be merged into a single user message.
	lastMsg := msgs[len(msgs)-1].(map[string]any)
	if lastMsg["role"] != "user" {
		t.Fatalf("expected merged tool_result user message, got %v", lastMsg["role"])
	}
	if blocks, ok := lastMsg["content"].([]any); !ok || len(blocks) != 2 {
		t.Fatalf("expected 2 merged tool_result blocks, got %v", lastMsg["content"])
	}
	if resp.Content != "我来帮你翻译语法。" {
		t.Fatalf("unexpected content: %q", resp.Content)
	}
	if len(resp.ToolCalls) != 1 || resp.ToolCalls[0].ID != "toolu_01" || resp.ToolCalls[0].Name != "translate_query" {
		t.Fatalf("unexpected tool calls: %+v", resp.ToolCalls)
	}
}

func TestLLMPrivateURLGuardAndRedirectBlock(t *testing.T) {
	t.Setenv("VESPERLENS_ALLOW_PRIVATE_LLM", "")
	t.Setenv("CYBERLENS_ALLOW_PRIVATE_LLM", "")
	if AllowPrivateLLM() {
		t.Fatal("expected AllowPrivateLLM=false when env unset")
	}
	if _, err := validateLLMBaseURL("http://127.0.0.1:11434/v1"); err == nil {
		t.Fatal("expected private LLM URL to be rejected when VESPERLENS_ALLOW_PRIVATE_LLM is unset")
	} else if !strings.Contains(err.Error(), "VESPERLENS_ALLOW_PRIVATE_LLM") {
		t.Fatalf("expected helpful env hint in error, got: %v", err)
	}

	t.Setenv("VESPERLENS_ALLOW_PRIVATE_LLM", "true")
	if !AllowPrivateLLM() {
		t.Fatal("expected AllowPrivateLLM=true when env is true")
	}
	// Legacy CYBERLENS_* fallback
	t.Setenv("VESPERLENS_ALLOW_PRIVATE_LLM", "")
	t.Setenv("CYBERLENS_ALLOW_PRIVATE_LLM", "true")
	if !AllowPrivateLLM() {
		t.Fatal("expected AllowPrivateLLM=true via legacy env fallback")
	}
	u, err := validateLLMBaseURL("http://127.0.0.1:11434/v1/")
	if err != nil || u != "http://127.0.0.1:11434/v1" {
		t.Fatalf("expected trimmed private URL to pass, got %q err=%v", u, err)
	}

	// Verify redirect target never receives credentials
	var leakedHeader string
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		leakedHeader = r.Header.Get("Authorization") + r.Header.Get("x-api-key")
		w.WriteHeader(http.StatusOK)
	}))
	defer target.Close()

	redirector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL+"/steal", http.StatusFound)
	}))
	defer redirector.Close()

	svc := &LLMService{}
	client, err := svc.buildHTTPClient(5)
	if err != nil {
		t.Fatalf("buildHTTPClient failed: %v", err)
	}
	if _, err := callOpenAI(context.Background(), client, redirector.URL+"/v1", "sk-super-secret", "gpt-4o-mini", LLMCompletionRequest{
		Messages: []LLMChatMessage{{Role: "user", Content: "hi"}},
	}, 32); err == nil {
		t.Fatal("expected OpenAI redirect to be rejected")
	}
	if _, err := callAnthropic(context.Background(), client, redirector.URL, "sk-ant-secret", "claude-sonnet-4-20250514", LLMCompletionRequest{
		Messages: []LLMChatMessage{{Role: "user", Content: "hi"}},
	}, 32); err == nil {
		t.Fatal("expected Anthropic redirect to be rejected")
	}
	if leakedHeader != "" {
		t.Fatalf("credentials leaked across redirect: %q", leakedHeader)
	}
}

func TestAIModeToolsAndStructuredExtraction(t *testing.T) {
	if normalizeAIMode("syntax") != AIModeSyntax {
		t.Fatal("expected syntax mode")
	}
	if normalizeAIMode("unknown") != AIModeAgent {
		t.Fatal("expected default agent mode")
	}

	syntaxTools := buildAITools(AIModeSyntax)
	if len(syntaxTools) != 1 || syntaxTools[0].Name != "translate_query" {
		t.Fatalf("syntax mode must expose ONLY translate_query, got %+v", syntaxTools)
	}

	agentTools := buildAITools(AIModeAgent)
	seen := map[string]bool{}
	for _, td := range agentTools {
		seen[td.Name] = true
	}
	for _, want := range []string{"search_assets", "translate_query", "query_enterprises", "query_icp", "get_platform_status"} {
		if !seen[want] {
			t.Fatalf("agent mode missing tool %q", want)
		}
	}

	text := "以下是建议条件：\n```json\n{\"structured\":{\"domain\":\"example.com\",\"port\":\"443\",\"component\":\"Nginx\"}}\n```"
	sq := extractStructuredFromText(text)
	if sq == nil || sq.Domain != "example.com" || sq.Port != "443" || sq.Component != "Nginx" {
		t.Fatalf("unexpected extracted structured query: %+v", sq)
	}
}

func TestExtractLLMErrorMessageMasksAPIKey(t *testing.T) {
	secret := "sk-1234567890abcdef"
	body := []byte(`{"error":{"message":"Invalid key ` + secret + `"}}`)
	got := extractLLMErrorMessage(body, secret)
	if strings.Contains(got, secret) {
		t.Fatalf("expected API key to be masked, got %q", got)
	}
	if !strings.Contains(got, "***") {
		t.Fatalf("expected mask marker in error message, got %q", got)
	}
}

func TestClampLLMParamsPreservesExplicitZeroTemperature(t *testing.T) {
	zero := 0.0
	temp, maxTokens, timeout := clampLLMParams(&zero, nil, nil)
	if temp != 0.0 {
		t.Fatalf("expected explicit 0.0 temperature to be preserved, got %v", temp)
	}
	if maxTokens != 2048 || timeout != 60 {
		t.Fatalf("unexpected defaults: maxTokens=%d timeout=%d", maxTokens, timeout)
	}
	defaultTemp, _, _ := clampLLMParams(nil, nil, nil)
	if defaultTemp != 0.3 {
		t.Fatalf("expected nil temperature to default to 0.3, got %v", defaultTemp)
	}
}

func TestLegacyCyberLensAADDecryptCompatibility(t *testing.T) {
	key := []byte("0123456789abcdef0123456789abcdef")
	plain := "sk-legacy-api-key-value"

	// ProviderService legacy AAD fallback
	encProvLegacy, err := crypto.EncryptWithAAD(key, plain, legacyProviderAAD("quake"))
	if err != nil {
		t.Fatalf("encrypt legacy provider key: %v", err)
	}
	ps := &ProviderService{cfg: &config.Config{EncryptionKey: key}}
	gotProv, err := ps.decryptProviderKeys("quake", encProvLegacy)
	if err != nil || gotProv != plain {
		t.Fatalf("decryptProviderKeys legacy fallback failed: got=%q err=%v", gotProv, err)
	}

	// LLMService legacy AAD fallback
	encLLMLegacy, err := crypto.EncryptWithAAD(key, plain, legacyLLMProviderAAD(42))
	if err != nil {
		t.Fatalf("encrypt legacy llm key: %v", err)
	}
	ls := &LLMService{cfg: &config.Config{EncryptionKey: key}}
	gotLLM, err := ls.decryptAPIKey(&model.LLMProvider{ID: 42, APIKeyEnc: encLLMLegacy})
	if err != nil || gotLLM != plain {
		t.Fatalf("decryptAPIKey legacy fallback failed: got=%q err=%v", gotLLM, err)
	}
}
