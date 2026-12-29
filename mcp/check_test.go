package main

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

const checkToken = "vl_check-secret-token"

type fakeCheckPlatform struct {
	mu    sync.Mutex
	paths []string
	// overrides, keyed by "METHOD /path"; absent keys get the healthy default.
	overrides map[string]func(w http.ResponseWriter)
}

func writeJSON(w http.ResponseWriter, status int, body string) {
	w.WriteHeader(status)
	w.Write([]byte(body))
}

func (f *fakeCheckPlatform) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.paths = append(f.paths, r.Method+" "+r.URL.Path)
	f.mu.Unlock()
	key := r.Method + " " + r.URL.Path
	if h, ok := f.overrides[key]; ok {
		h(w)
		return
	}
	switch key {
	case "GET /api/v1/auth/me":
		writeJSON(w, 200, `{"code":0,"data":{"username":"alice","display_name":"Alice","role":"analyst","active":true,"daily_query_limit":50}}`)
	case "GET /api/v1/users":
		writeJSON(w, 403, `{"code":403,"message":"该接口不支持使用 API Token 访问","reason":"api_token_route_forbidden"}`)
	case "GET /api/v1/providers":
		writeJSON(w, 200, `{"code":0,"data":[{"name":"zoomeye","display_name":"ZoomEye","enabled":false,"has_key":true},{"name":"quake","display_name":"360 Quake","enabled":true,"has_key":false},{"name":"fofa","display_name":"FOFA","enabled":true,"has_key":true}]}`)
	case "GET /api/v1/enterprises":
		writeJSON(w, 200, `{"code":0,"data":{"items":[],"total":7,"page":1,"page_size":1}}`)
	case "GET /api/v1/icp":
		writeJSON(w, 200, `{"code":0,"data":{"items":[],"total":3,"page":1,"page_size":1}}`)
	case "GET /api/v1/credits/summary":
		writeJSON(w, 200, `{"code":0,"data":{"today_credits":0,"today_saved_credits":4}}`)
	case "POST /api/v1/search":
		writeJSON(w, 200, `{"code":0,"data":{"assets":[],"total":0}}`)
	default:
		writeJSON(w, 404, `{"code":404,"message":"nf"}`)
	}
}

func (f *fakeCheckPlatform) sawPath(p string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, x := range f.paths {
		if x == p {
			return true
		}
	}
	return false
}

func runCheck(t *testing.T, plat *fakeCheckPlatform, mod func(*CheckConfig)) (string, int) {
	t.Helper()
	srv := httptest.NewServer(plat)
	t.Cleanup(srv.Close)
	cfg := CheckConfig{URL: srv.URL, Token: checkToken, Version: "test"}
	if mod != nil {
		mod(&cfg)
	}
	var out bytes.Buffer
	code := RunCheck(context.Background(), &out, cfg)
	return out.String(), code
}

func TestCheckHealthyPlatformPasses(t *testing.T) {
	plat := &fakeCheckPlatform{}
	out, code := runCheck(t, plat, nil)
	if code != 0 {
		t.Fatalf("exit %d\n%s", code, out)
	}
	for _, want := range []string{"Alice", "analyst", "被正确拒绝", "FOFA", "已启用但没有 API Key：360 Quake", "企业库：共 7 家", "ICP 备案：共 3 条", "缓存检索接口正常", "10 个工具", "实时查询：已关闭"} {
		if !strings.Contains(out, want) {
			t.Errorf("report missing %q:\n%s", want, out)
		}
	}
	if !strings.Contains(out, "通过，但有 1 项提示") {
		t.Errorf("a missing key should surface as a warning, not a failure:\n%s", out)
	}
}

func TestCheckNeverPrintsTheToken(t *testing.T) {
	for name, plat := range map[string]*fakeCheckPlatform{
		"healthy": {},
		"401": {overrides: map[string]func(http.ResponseWriter){
			"GET /api/v1/auth/me": func(w http.ResponseWriter) { writeJSON(w, 401, `{"code":401,"message":"echo `+checkToken+`"}`) },
		}},
	} {
		out, _ := runCheck(t, plat, nil)
		if strings.Contains(out, checkToken) || strings.Contains(out, "check-secret") {
			t.Errorf("%s: token leaked into the report:\n%s", name, out)
		}
	}
}

func TestCheckBadTokenStopsEarlyWithHint(t *testing.T) {
	plat := &fakeCheckPlatform{overrides: map[string]func(http.ResponseWriter){
		"GET /api/v1/auth/me": func(w http.ResponseWriter) { writeJSON(w, 401, `{"code":401,"message":"x"}`) },
	}}
	out, code := runCheck(t, plat, nil)
	if code != 1 || !strings.Contains(out, "无效、已过期或已被吊销") || !strings.Contains(out, "重新创建") {
		t.Fatalf("exit=%d\n%s", code, out)
	}
	if plat.sawPath("GET /api/v1/users") || plat.sawPath("POST /api/v1/search") {
		t.Fatal("after an authentication failure no further probing should happen")
	}
}

func TestCheckFailsWhenTokenIsTooPowerful(t *testing.T) {
	plat := &fakeCheckPlatform{overrides: map[string]func(http.ResponseWriter){
		"GET /api/v1/users": func(w http.ResponseWriter) { writeJSON(w, 200, `{"code":0,"data":[]}`) },
	}}
	out, code := runCheck(t, plat, nil)
	if code != 1 || !strings.Contains(out, "竟然能访问管理类接口") {
		t.Fatalf("an over-privileged token must fail the check (exit=%d)\n%s", code, out)
	}
}

func TestCheckOldPlatformIsAWarningNotAPass(t *testing.T) {
	plat := &fakeCheckPlatform{overrides: map[string]func(http.ResponseWriter){
		"GET /api/v1/users": func(w http.ResponseWriter) { writeJSON(w, 403, `{"code":403,"message":"需要管理员权限"}`) },
	}}
	out, code := runCheck(t, plat, nil)
	if code != 0 || !strings.Contains(out, "不是预期的") {
		t.Fatalf("exit=%d\n%s", code, out)
	}
}

func TestCheckNoUsableEngineSkipsSearch(t *testing.T) {
	plat := &fakeCheckPlatform{overrides: map[string]func(http.ResponseWriter){
		"GET /api/v1/providers": func(w http.ResponseWriter) {
			writeJSON(w, 200, `{"code":0,"data":[{"name":"fofa","enabled":false,"has_key":false}]}`)
		},
	}}
	out, code := runCheck(t, plat, nil)
	if code != 0 || !strings.Contains(out, "没有可用的测绘引擎") || !strings.Contains(out, "已跳过") {
		t.Fatalf("exit=%d\n%s", code, out)
	}
	if plat.sawPath("POST /api/v1/search") {
		t.Fatal("must not search without a usable engine")
	}
}

func TestCheckSearchIsCacheOnlyAndUsesAUsableEngine(t *testing.T) {
	var body string
	plat := &fakeCheckPlatform{overrides: map[string]func(http.ResponseWriter){}}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" && r.URL.Path == "/api/v1/search" {
			buf := new(bytes.Buffer)
			buf.ReadFrom(r.Body)
			body = buf.String()
		}
		plat.ServeHTTP(w, r)
	}))
	defer srv.Close()
	var out bytes.Buffer
	if code := RunCheck(context.Background(), &out, CheckConfig{URL: srv.URL, Token: checkToken, Version: "t"}); code != 0 {
		t.Fatalf("exit %d\n%s", code, out.String())
	}
	if !strings.Contains(body, `"cache_only":true`) || !strings.Contains(body, `"providers":["fofa"]`) || strings.Contains(body, "force_live") {
		t.Fatalf("self-test search must be cache-only on a usable engine, got %s", body)
	}
}

func TestCheckConfigErrorsAreReportedWithoutNetwork(t *testing.T) {
	plat := &fakeCheckPlatform{}
	out, code := runCheck(t, plat, func(c *CheckConfig) { c.Token = "eyJ.session.jwt" })
	if code != 1 || !strings.Contains(out, "vl_") || len(plat.paths) != 0 {
		t.Fatalf("exit=%d paths=%v\n%s", code, plat.paths, out)
	}
	out, code = runCheck(t, &fakeCheckPlatform{}, func(c *CheckConfig) { c.URL = "http://plain.example.com" })
	if code != 1 || !strings.Contains(out, "明文 HTTP") {
		t.Fatalf("exit=%d\n%s", code, out)
	}
}

func TestCheckFlagsLiveMode(t *testing.T) {
	out, code := runCheck(t, &fakeCheckPlatform{}, func(c *CheckConfig) { c.AllowLive = true })
	if code != 0 || !strings.Contains(out, "VESPERLENS_ALLOW_LIVE=true") || strings.Contains(out, "实时查询：已关闭") {
		t.Fatalf("exit=%d\n%s", code, out)
	}
}

func TestCheckPlaintextWarningOnlyForNonLoopback(t *testing.T) {
	out, _ := runCheck(t, &fakeCheckPlatform{}, nil) // httptest serves http://127.0.0.1
	if strings.Contains(out, "明文 http") {
		t.Errorf("loopback http must not warn:\n%s", out)
	}
	out, _ = runCheck(t, &fakeCheckPlatform{}, func(c *CheckConfig) {
		// 127.0.0.1 -> a non-loopback spelling that still reaches the test server
		c.URL = strings.Replace(c.URL, "127.0.0.1", "localhost.localdomain", 1)
		c.AllowInsecureHTTP = true
	})
	if !strings.Contains(out, "明文 http") {
		t.Errorf("non-loopback http must warn (even when allowed):\n%s", out)
	}
}
