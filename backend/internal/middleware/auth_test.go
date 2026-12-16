package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"cyberlens/internal/model"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

func init() {
	gin.SetMode(gin.TestMode)
}

func TestAuthRequiredRejectsInvalidTokens(t *testing.T) {
	const secret = "test-jwt-secret-key"

	makeSigned := func(method jwt.SigningMethod, key any, exp time.Time) string {
		claims := &Claims{
			UserID:   1,
			Username: "admin",
			Role:     model.RoleAdmin,
			RegisteredClaims: jwt.RegisteredClaims{
				ExpiresAt: jwt.NewNumericDate(exp),
			},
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

	cases := []struct {
		name   string
		header string
	}{
		{"missing header", ""},
		{"non-bearer prefix", "Basic dXNlcjpwYXNz"},
		{"alg none token", "Bearer " + makeSigned(jwt.SigningMethodNone, jwt.UnsafeAllowNoneSignatureType, time.Now().Add(time.Hour))},
		{"hs384 disallowed alg", "Bearer " + makeSigned(jwt.SigningMethodHS384, []byte(secret), time.Now().Add(time.Hour))},
		{"wrong secret", "Bearer " + makeSigned(jwt.SigningMethodHS256, []byte("wrong-secret"), time.Now().Add(time.Hour))},
		{"expired token", "Bearer " + makeSigned(jwt.SigningMethodHS256, []byte(secret), time.Now().Add(-time.Minute))},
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
