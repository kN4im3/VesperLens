package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"vesperlens/internal/config"
	"vesperlens/internal/middleware"
	"vesperlens/internal/model"
	"vesperlens/internal/service"
	"vesperlens/internal/testutil"

	"github.com/gin-gonic/gin"
)

type apiEnvelope struct {
	Code int                 `json:"code"`
	Data []model.LLMProvider `json:"data"`
}

func TestListLLMProvidersHidesEndpointFromNonAdmins(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := testutil.NewDB(t)
	cfg := &config.Config{EncryptionKey: []byte("0123456789abcdef0123456789abcdef")}
	llm := service.NewLLMService(db, cfg, nil)
	if _, err := llm.CreateProvider(service.LLMProviderInput{
		Name: "内网网关", Model: "m", BaseURL: "https://llm.corp.example.com/v1", APIKey: "sk-handler-test-0001",
	}); err != nil {
		t.Fatal(err)
	}
	h := NewAIHandler(llm, nil, nil)

	fetch := func(role model.Role) apiEnvelope {
		r := gin.New()
		r.GET("/llm/providers", func(c *gin.Context) {
			c.Set(middleware.ContextUserKey, &model.User{ID: 1, Role: role})
		}, h.ListLLMProviders)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/llm/providers", nil))
		if w.Code != http.StatusOK {
			t.Fatalf("status %d: %s", w.Code, w.Body.String())
		}
		if bytesContain(w.Body.Bytes(), "sk-handler-test") {
			t.Fatal("response must never contain key material")
		}
		var env apiEnvelope
		if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil || len(env.Data) != 1 {
			t.Fatalf("bad body: %v %s", err, w.Body.String())
		}
		return env
	}

	if got := fetch(model.RoleAdmin).Data[0].BaseURL; got != "https://llm.corp.example.com/v1" {
		t.Fatalf("admin must see the endpoint, got %q", got)
	}
	for _, role := range []model.Role{model.RoleAnalyst, model.RoleViewer} {
		p := fetch(role).Data[0]
		if p.BaseURL != "" {
			t.Fatalf("%s must not see the endpoint, got %q", role, p.BaseURL)
		}
		if p.Name != "内网网关" || p.Model != "m" || !p.HasKey {
			t.Fatalf("%s should still see the selectable provider metadata: %+v", role, p)
		}
	}
}

func bytesContain(b []byte, sub string) bool { return strings.Contains(string(b), sub) }
