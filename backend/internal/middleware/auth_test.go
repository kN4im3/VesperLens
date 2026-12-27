package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"vesperlens/internal/model"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

func init() {
	gin.SetMode(gin.TestMode)
}

func TestAuthRequiredRejectsInvalidTokens(t *testing.T) {
	const secret = "test-jwt-secret-key"

	makeSigned := func(method jwt.SigningMethod, key any, issuer string, exp *time.Time) string {
		reg := jwt.RegisteredClaims{Issuer: issuer}
		if exp != nil {
			reg.ExpiresAt = jwt.NewNumericDate(*exp)
		}
		claims := &Claims{
			UserID:           1,
			Username:         "admin",
			Role:             model.RoleAdmin,
			RegisteredClaims: reg,
		}
		tok, err := jwt.NewWithClaims(method, claims).SignedString(key)
		if err != nil {
			t.Fatalf("failed to sign token: %v", err)
		}
		return tok
	}

	r := gin.New()
	r.GET("/protected", AuthRequired(secret, nil), func(c *gin.Context) {
		c.Status(http.StatusOK)
	})

	future := time.Now().Add(time.Hour)
	past := time.Now().Add(-time.Minute)

	cases := []struct {
		name   string
		header string
	}{
		{"missing header", ""},
		{"non-bearer prefix", "Basic dXNlcjpwYXNz"},
		{"alg none token", "Bearer " + makeSigned(jwt.SigningMethodNone, jwt.UnsafeAllowNoneSignatureType, "vesperlens", &future)},
		{"hs384 disallowed alg", "Bearer " + makeSigned(jwt.SigningMethodHS384, []byte(secret), "vesperlens", &future)},
		{"wrong secret", "Bearer " + makeSigned(jwt.SigningMethodHS256, []byte("wrong-secret"), "vesperlens", &future)},
		{"expired token", "Bearer " + makeSigned(jwt.SigningMethodHS256, []byte(secret), "vesperlens", &past)},
		{"missing expiration", "Bearer " + makeSigned(jwt.SigningMethodHS256, []byte(secret), "vesperlens", nil)},
		{"wrong issuer", "Bearer " + makeSigned(jwt.SigningMethodHS256, []byte(secret), "other-app", &future)},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/protected", nil)
			if tc.header != "" {
				req.Header.Set("Authorization", tc.header)
			}
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if w.Code != http.StatusUnauthorized {
				t.Fatalf("got status %d want 401 (body=%s)", w.Code, w.Body.String())
			}
		})
	}
}

func TestRequireRoles(t *testing.T) {
	r := gin.New()
	r.GET("/unauthed", RequireRoles(model.RoleAdmin), func(c *gin.Context) {
		c.Status(http.StatusOK)
	})
	r.GET("/admin-only", func(c *gin.Context) {
		role := model.Role(c.GetHeader("X-Test-Role"))
		c.Set(ContextUserKey, &model.User{ID: 2, Username: "tester", Role: role})
		c.Next()
	}, RequireRoles(model.RoleAdmin, model.RoleAnalyst), func(c *gin.Context) {
		c.Status(http.StatusOK)
	})

	// Unauthenticated
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/unauthed", nil))
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("got status %d want 401", w.Code)
	}

	// Forbidden role
	reqForbidden := httptest.NewRequest(http.MethodGet, "/admin-only", nil)
	reqForbidden.Header.Set("X-Test-Role", string(model.RoleViewer))
	wForbidden := httptest.NewRecorder()
	r.ServeHTTP(wForbidden, reqForbidden)
	if wForbidden.Code != http.StatusForbidden {
		t.Fatalf("got status %d want 403", wForbidden.Code)
	}

	// Allowed role
	reqAllowed := httptest.NewRequest(http.MethodGet, "/admin-only", nil)
	reqAllowed.Header.Set("X-Test-Role", string(model.RoleAnalyst))
	wAllowed := httptest.NewRecorder()
	r.ServeHTTP(wAllowed, reqAllowed)
	if wAllowed.Code != http.StatusOK {
		t.Fatalf("got status %d want 200", wAllowed.Code)
	}
}

func TestNewIPRateLimiter(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	r := gin.New()
	r.POST("/login", NewIPRateLimiter(ctx, 3, time.Minute), func(c *gin.Context) {
		c.Status(http.StatusOK)
	})

	for i := 0; i < 3; i++ {
		req := httptest.NewRequest(http.MethodPost, "/login", nil)
		req.RemoteAddr = "198.51.100.10:12345"
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("request %d got %d want 200", i+1, w.Code)
		}
	}

	// 4th request from same IP should be rate limited
	reqLimited := httptest.NewRequest(http.MethodPost, "/login", nil)
	reqLimited.RemoteAddr = "198.51.100.10:54321"
	wLimited := httptest.NewRecorder()
	r.ServeHTTP(wLimited, reqLimited)
	if wLimited.Code != http.StatusTooManyRequests {
		t.Fatalf("got status %d want 429", wLimited.Code)
	}
	if wLimited.Header().Get("Retry-After") == "" {
		t.Fatal("expected Retry-After header on 429 response")
	}

	// Different IP should still pass
	reqOther := httptest.NewRequest(http.MethodPost, "/login", nil)
	reqOther.RemoteAddr = "198.51.100.11:12345"
	wOther := httptest.NewRecorder()
	r.ServeHTTP(wOther, reqOther)
	if wOther.Code != http.StatusOK {
		t.Fatalf("other IP got status %d want 200", wOther.Code)
	}
}

func TestIPRateLimiterWithTrustedProxy(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	r := gin.New()
	if err := r.SetTrustedProxies([]string{"127.0.0.1", "172.16.0.0/12"}); err != nil {
		t.Fatalf("SetTrustedProxies failed: %v", err)
	}
	r.POST("/login", NewIPRateLimiter(ctx, 2, time.Minute), func(c *gin.Context) {
		c.Status(http.StatusOK)
	})

	// Trusted Docker bridge proxy forwarding distinct client IPs
	for i := 0; i < 2; i++ {
		req := httptest.NewRequest(http.MethodPost, "/login", nil)
		req.RemoteAddr = "172.18.0.1:45678"
		req.Header.Set("X-Forwarded-For", "203.0.113.1")
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("trusted proxy client1 req %d got %d want 200", i+1, w.Code)
		}
	}
	reqClient1Blocked := httptest.NewRequest(http.MethodPost, "/login", nil)
	reqClient1Blocked.RemoteAddr = "172.18.0.1:45678"
	reqClient1Blocked.Header.Set("X-Forwarded-For", "203.0.113.1")
	wClient1Blocked := httptest.NewRecorder()
	r.ServeHTTP(wClient1Blocked, reqClient1Blocked)
	if wClient1Blocked.Code != http.StatusTooManyRequests {
		t.Fatalf("trusted proxy client1 3rd req got %d want 429", wClient1Blocked.Code)
	}

	// Second real client behind the same Docker bridge proxy is tracked independently
	reqClient2 := httptest.NewRequest(http.MethodPost, "/login", nil)
	reqClient2.RemoteAddr = "172.18.0.1:45678"
	reqClient2.Header.Set("X-Forwarded-For", "203.0.113.2")
	wClient2 := httptest.NewRecorder()
	r.ServeHTTP(wClient2, reqClient2)
	if wClient2.Code != http.StatusOK {
		t.Fatalf("trusted proxy client2 got %d want 200", wClient2.Code)
	}

	// Untrusted direct client cannot bypass rate limit by spoofing X-Forwarded-For
	spoofed := []string{"203.0.113.10", "203.0.113.11", "203.0.113.12"}
	for i, xff := range spoofed {
		req := httptest.NewRequest(http.MethodPost, "/login", nil)
		req.RemoteAddr = "198.51.100.9:45678"
		req.Header.Set("X-Forwarded-For", xff)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		want := http.StatusOK
		if i == 2 {
			want = http.StatusTooManyRequests
		}
		if w.Code != want {
			t.Fatalf("untrusted spoofed req %d got %d want %d", i+1, w.Code, want)
		}
	}
}

func TestCORSMiddleware(t *testing.T) {
	// Wildcard mode must send * and never Allow-Credentials: true
	rWildcard := gin.New()
	rWildcard.Use(CORS([]string{"*"}))
	rWildcard.GET("/ping", func(c *gin.Context) { c.Status(http.StatusOK) })

	req := httptest.NewRequest(http.MethodGet, "/ping", nil)
	req.Header.Set("Origin", "https://evil.example")
	w := httptest.NewRecorder()
	rWildcard.ServeHTTP(w, req)
	if got := w.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("wildcard ACAO = %q, want *", got)
	}
	if got := w.Header().Get("Access-Control-Allow-Credentials"); got != "" {
		t.Fatalf("wildcard must not set Allow-Credentials, got %q", got)
	}

	// Explicit allowlist mode
	rStrict := gin.New()
	rStrict.Use(CORS([]string{"https://vesperlens.example.com"}))
	rStrict.GET("/ping", func(c *gin.Context) { c.Status(http.StatusOK) })

	reqAllowed := httptest.NewRequest(http.MethodGet, "/ping", nil)
	reqAllowed.Header.Set("Origin", "https://vesperlens.example.com")
	wAllowed := httptest.NewRecorder()
	rStrict.ServeHTTP(wAllowed, reqAllowed)
	if got := wAllowed.Header().Get("Access-Control-Allow-Origin"); got != "https://vesperlens.example.com" {
		t.Fatalf("allowed ACAO = %q", got)
	}
	if got := wAllowed.Header().Get("Access-Control-Allow-Credentials"); got != "true" {
		t.Fatalf("allowed ACAC = %q, want true", got)
	}

	reqDisallowed := httptest.NewRequest(http.MethodGet, "/ping", nil)
	reqDisallowed.Header.Set("Origin", "https://evil.example")
	wDisallowed := httptest.NewRecorder()
	rStrict.ServeHTTP(wDisallowed, reqDisallowed)
	if got := wDisallowed.Header().Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("disallowed origin should not receive ACAO, got %q", got)
	}
	if got := wDisallowed.Header().Get("Access-Control-Allow-Credentials"); got != "" {
		t.Fatalf("disallowed origin should not receive ACAC, got %q", got)
	}
}

func TestSecurityHeaders(t *testing.T) {
	r := gin.New()
	r.Use(SecurityHeaders())
	r.GET("/ping", func(c *gin.Context) { c.Status(http.StatusOK) })

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/ping", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("got status %d want 200", w.Code)
	}
	checks := map[string]string{
		"X-Content-Type-Options": "nosniff",
		"X-Frame-Options":        "DENY",
		"Referrer-Policy":        "strict-origin-when-cross-origin",
	}
	for k, want := range checks {
		if got := w.Header().Get(k); got != want {
			t.Errorf("header %s = %q, want %q", k, got, want)
		}
	}
}
