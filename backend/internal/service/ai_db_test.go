package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"vesperlens/internal/model"
	"vesperlens/internal/provider"

	"gorm.io/gorm"
)

func toolCallReply(id, name, args string) string {
	b, _ := json.Marshal(map[string]any{
		"model": "fake-model-1",
		"choices": []map[string]any{{
			"finish_reason": "tool_calls",
			"message": map[string]any{
				"role": "assistant", "content": "",
				"tool_calls": []map[string]any{{
					"id": id, "type": "function",
					"function": map[string]any{"name": name, "arguments": args},
				}},
			},
		}},
	})
	return string(b)
}

func newAITestSvc(t *testing.T, srv *fakeOpenAI) (*AIService, *gorm.DB) {
	t.Helper()
	allowLoopbackLLM(t)
	llm, db := newLLMTestSvc(t)
	if _, err := llm.CreateProvider(LLMProviderInput{Name: "Fake", Model: "fake-model", BaseURL: srv.URL + "/v1", APIKey: "sk-ai-test-0001"}); err != nil {
		t.Fatal(err)
	}
	// Search / enterprise / credit services are intentionally nil: any tool that reaches them
	// would panic, which proves the mode gating blocks it first.
	return NewAIService(db, llm, nil, nil, nil, nil, provider.NewRegistry()), db
}

func resetAILimiter(t *testing.T, limit int) {
	t.Helper()
	old := aiChatLimiter
	aiChatLimiter = newUserRateLimiter(limit, time.Minute)
	t.Cleanup(func() { aiChatLimiter = old })
}

func TestAIChatToolRoundTripPersistsConversation(t *testing.T) {
	resetAILimiter(t, 100)
	srv := newFakeOpenAI(t, func(call int, _ map[string]any) string {
		if call == 1 {
			return toolCallReply("call_1", "translate_query", `{"domain":"example.com","port":"443"}`)
		}
		return textReply("已为你生成三引擎语法")
	})
	s, db := newAITestSvc(t, srv)
	user := &model.User{ID: 1, Username: "u1", Role: model.RoleAnalyst}

	resp, err := s.Chat(context.Background(), user, AIChatInput{Message: "帮我写 example.com 的语法", Mode: AIModeSyntax})
	if err != nil {
		t.Fatal(err)
	}
	if resp.AssistantMessage.Content != "已为你生成三引擎语法" || resp.Conversation.ID == 0 {
		t.Fatalf("unexpected response: %+v", resp)
	}
	if len(srv.bodies) != 2 {
		t.Fatalf("expected tool round + final round, got %d LLM calls", len(srv.bodies))
	}
	// The tool result sent back to the model must be flagged as untrusted external data.
	msgs, _ := srv.bodies[1]["messages"].([]any)
	last, _ := msgs[len(msgs)-1].(map[string]any)
	if last["role"] != "tool" || !strings.HasPrefix(last["content"].(string), untrustedToolNote) {
		t.Fatalf("tool output must carry the untrusted-data note: %v", last)
	}
	if sys, _ := msgs[0].(map[string]any); !strings.Contains(sys["content"].(string), "外部不可信数据") {
		t.Fatal("system prompt must tell the model to ignore instructions inside tool data")
	}

	var convs, rows int64
	db.Model(&model.AIConversation{}).Count(&convs)
	db.Model(&model.AIMessage{}).Count(&rows)
	if convs != 1 || rows != 2 {
		t.Fatalf("persistence: conversations=%d messages=%d", convs, rows)
	}

	// Second turn reuses the conversation and sends the history to the model.
	_, err = s.Chat(context.Background(), user, AIChatInput{Message: "再加上 8443", ConversationID: resp.Conversation.ID, Mode: AIModeSyntax})
	if err != nil {
		t.Fatal(err)
	}
	hist, _ := srv.bodies[len(srv.bodies)-1]["messages"].([]any)
	if len(hist) < 4 {
		t.Fatalf("history not forwarded to the model: %d messages", len(hist))
	}
	detail, err := s.GetConversation(user, resp.Conversation.ID)
	if err != nil || len(detail.Messages) != 4 {
		t.Fatalf("conversation detail: %v %+v", err, detail)
	}
}

func TestAISyntaxModeBlocksLiveTools(t *testing.T) {
	resetAILimiter(t, 100)
	srv := newFakeOpenAI(t, func(call int, _ map[string]any) string {
		if call == 1 {
			// A prompt-injected model asks for a live search while in syntax-only mode.
			return toolCallReply("call_1", "search_assets", `{"domain":"victim.example.com"}`)
		}
		return textReply("无法执行实时查询")
	})
	s, _ := newAITestSvc(t, srv)
	user := &model.User{ID: 1, Username: "u1", Role: model.RoleAnalyst}

	resp, err := s.Chat(context.Background(), user, AIChatInput{Message: "查一下", Mode: AIModeSyntax})
	if err != nil {
		t.Fatal(err)
	}
	if resp.AssistantMessage.Content == "" {
		t.Fatal("expected a final answer")
	}
	msgs, _ := srv.bodies[1]["messages"].([]any)
	last, _ := msgs[len(msgs)-1].(map[string]any)
	if !strings.Contains(last["content"].(string), "syntax-only mode") {
		t.Fatalf("live tool must be refused in syntax mode: %v", last["content"])
	}
}

func TestAIConversationOwnershipIsolation(t *testing.T) {
	resetAILimiter(t, 100)
	srv := newFakeOpenAI(t, func(int, map[string]any) string { return textReply("你好") })
	s, db := newAITestSvc(t, srv)
	alice := &model.User{ID: 1, Username: "alice", Role: model.RoleAnalyst}
	bob := &model.User{ID: 2, Username: "bob", Role: model.RoleAdmin}

	resp, err := s.Chat(context.Background(), alice, AIChatInput{Message: "alice 的私有对话"})
	if err != nil {
		t.Fatal(err)
	}
	id := resp.Conversation.ID

	if _, err := s.GetConversation(bob, id); err == nil {
		t.Fatal("another user (even admin) must not read the conversation")
	}
	if err := s.DeleteConversation(bob, id); err == nil {
		t.Fatal("another user must not delete the conversation")
	}
	if _, err := s.Chat(context.Background(), bob, AIChatInput{Message: "接着聊", ConversationID: id}); err == nil {
		t.Fatal("another user must not append to the conversation")
	}
	if list, _ := s.ListConversations(bob, 50); len(list) != 0 {
		t.Fatalf("bob must not see alice's conversations: %d", len(list))
	}
	if list, _ := s.ListConversations(alice, 50); len(list) != 1 {
		t.Fatalf("alice must see her conversation: %d", len(list))
	}

	if err := s.DeleteConversation(alice, id); err != nil {
		t.Fatal(err)
	}
	var left int64
	db.Model(&model.AIMessage{}).Count(&left)
	if left != 0 {
		t.Fatalf("deleting a conversation must delete its messages, %d left", left)
	}
}

func TestAIChatRateLimitedPerUser(t *testing.T) {
	resetAILimiter(t, 2)
	srv := newFakeOpenAI(t, func(int, map[string]any) string { return textReply("ok") })
	s, _ := newAITestSvc(t, srv)
	u1 := &model.User{ID: 1, Username: "u1", Role: model.RoleAnalyst}
	u2 := &model.User{ID: 2, Username: "u2", Role: model.RoleAnalyst}

	for i := 0; i < 2; i++ {
		if _, err := s.Chat(context.Background(), u1, AIChatInput{Message: "hi"}); err != nil {
			t.Fatalf("request %d should pass: %v", i, err)
		}
	}
	before := len(srv.bodies)
	if _, err := s.Chat(context.Background(), u1, AIChatInput{Message: "hi"}); err != ErrAIRateLimited {
		t.Fatalf("third request must be rate limited, got %v", err)
	}
	if len(srv.bodies) != before {
		t.Fatal("a rate-limited request must not reach the LLM")
	}
	if _, err := s.Chat(context.Background(), u2, AIChatInput{Message: "hi"}); err != nil {
		t.Fatalf("other users keep their own budget: %v", err)
	}
}
