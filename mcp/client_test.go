package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestValidateBaseURL(t *testing.T) {
	cases := []struct {
		in       string
		insecure bool
		want     string
		wantErr  string
	}{
		{"https://vl.example.com", false, "https://vl.example.com", ""},
		{"https://vl.example.com/", false, "https://vl.example.com", ""},
		{"https://vl.example.com/api/v1", false, "https://vl.example.com", ""},
		{"https://vl.example.com/sub/api/v1/", false, "https://vl.example.com/sub", ""},
		{"HTTPS://VL.example.com:8443", false, "https://VL.example.com:8443", ""},
		{"http://localhost:8080", false, "http://localhost:8080", ""},
		{"http://127.0.0.1:8099", false, "http://127.0.0.1:8099", ""},
		{"http://[::1]:8099", false, "http://[::1]:8099", ""},
		{"http://vl.internal", false, "", "明文 HTTP"},
		{"http://vl.internal", true, "http://vl.internal", ""},
		{"", false, "", "未设置"},
		{"ftp://vl.example.com", false, "", "仅支持"},
		{"https://user:pw@vl.example.com", false, "", "用户名"},
		{"https://vl.example.com?x=1", false, "", "查询参数"},
		{"https://vl.example.com#frag", false, "", "查询参数"},
		{"not a url", false, "", "不是有效"},
		// A hostname that merely starts with "localhost" must not be treated as loopback.
		{"http://localhost.evil.com", false, "", "明文 HTTP"},
	}
	for _, c := range cases {
		got, err := ValidateBaseURL(c.in, c.insecure)
		if c.wantErr != "" {
			if err == nil || !strings.Contains(err.Error(), c.wantErr) {
				t.Errorf("%q: want error containing %q, got %v (%q)", c.in, c.wantErr, err, got)
			}
			continue
		}
		if err != nil || got != c.want {
			t.Errorf("%q: got %q, %v; want %q", c.in, got, err, c.want)
		}
	}
}

func TestValidateToken(t *testing.T) {
	if _, err := ValidateToken(""); err == nil {
		t.Error("empty token must be rejected")
	}
	if _, err := ValidateToken("eyJhbGciOi.session.jwt"); err == nil || !strings.Contains(err.Error(), "vl_") {
		t.Errorf("a login JWT must be rejected with a hint, got %v", err)
	}
	if got, err := ValidateToken("  vl_abc  "); err != nil || got != "vl_abc" {
		t.Errorf("got %q, %v", got, err)
	}
}

func newTestClient(t *testing.T, h http.HandlerFunc) *Client {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return NewClient(srv.URL, "vl_secret-token", "test/1", 0)
}

func TestClientSendsTokenAndUnwrapsEnvelope(t *testing.T) {
	c := newTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer vl_secret-token" {
			t.Errorf("missing bearer token: %q", r.Header.Get("Authorization"))
		}
		if r.URL.Path != "/api/v1/enterprises" || r.URL.Query().Get("q") != "a&b=c" {
			t.Errorf("unexpected request %s", r.URL.String())
		}
		w.Write([]byte(`{"code":0,"message":"ok","data":{"total":12345678901234567890}}`))
	})
	got, err := c.Get(context.Background(), "/enterprises", map[string][]string{"q": {"a&b=c"}})
	if err != nil {
		t.Fatal(err)
	}
	// Big numbers must survive untouched (json.Number), not be rounded through float64.
	if s := string(mustJSON(got)); !strings.Contains(s, "12345678901234567890") {
		t.Errorf("number precision lost: %s", s)
	}
}

func TestClientRefusesRedirects(t *testing.T) {
	var followed bool
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		followed = true
		t.Errorf("the redirect target must never be contacted (auth header=%q)", r.Header.Get("Authorization"))
	}))
	defer other.Close()
	c := newTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, other.URL+"/steal", http.StatusFound)
	})
	_, err := c.Get(context.Background(), "/auth/me", nil)
	if err == nil || !strings.Contains(err.Error(), "重定向") {
		t.Fatalf("want redirect refusal, got %v", err)
	}
	if followed {
		t.Fatal("redirect was followed")
	}
}

func TestClientErrorMapping(t *testing.T) {
	cases := []struct {
		name    string
		status  int
		body    string
		headers map[string]string
		want    string
		notWant string
	}{
		{"401 gives a re-create hint", 401, `{"code":401,"message":"internal detail"}`, nil, "重新创建", "internal detail"},
		{"403 keeps the platform's own reason", 403, `{"code":403,"message":"该接口不支持使用 API Token 访问","reason":"api_token_route_forbidden"}`, nil, "不支持使用 API Token", ""},
		{"429 reports retry-after", 429, `{"code":429,"message":"too many"}`, map[string]string{"Retry-After": "17"}, "17 秒", ""},
		{"non-VesperLens body", 502, `<html>bad gateway</html>`, nil, "VESPERLENS_URL", "<html>"},
		{"200 with an error code", 200, `{"code":400,"message":"查询参数错误"}`, nil, "查询参数错误", ""},
		{"200 but not JSON", 200, `<html>login</html>`, nil, "这个地址是 VesperLens", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := newTestClient(t, func(w http.ResponseWriter, r *http.Request) {
				for k, v := range tc.headers {
					w.Header().Set(k, v)
				}
				w.WriteHeader(tc.status)
				w.Write([]byte(tc.body))
			})
			_, err := c.Get(context.Background(), "/x", nil)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("want %q in error, got %v", tc.want, err)
			}
			if tc.notWant != "" && strings.Contains(err.Error(), tc.notWant) {
				t.Fatalf("error leaked %q: %v", tc.notWant, err)
			}
			if strings.Contains(err.Error(), "vl_secret-token") {
				t.Fatal("token leaked into an error message")
			}
		})
	}
}

func TestClientRejectsOversizedResponse(t *testing.T) {
	c := newTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"code":0,"data":"`))
		chunk := strings.Repeat("a", 1<<20)
		for i := 0; i < 9; i++ {
			w.Write([]byte(chunk))
		}
		w.Write([]byte(`"}`))
	})
	_, err := c.Get(context.Background(), "/x", nil)
	if err == nil || !strings.Contains(err.Error(), "超过") {
		t.Fatalf("want oversize refusal, got %v", err)
	}
}

func TestClientConnectionErrorMentionsHostNotToken(t *testing.T) {
	c := NewClient("http://127.0.0.1:1", "vl_secret-token", "test/1", 0)
	_, err := c.Get(context.Background(), "/x", nil)
	if err == nil || !strings.Contains(err.Error(), "无法连接平台") || strings.Contains(err.Error(), "vl_secret-token") {
		t.Fatalf("unexpected error: %v", err)
	}
}
