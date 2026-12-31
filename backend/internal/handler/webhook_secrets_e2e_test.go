package handler

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"

	"vesperlens/internal/database"
	"vesperlens/internal/model"
)

// Every credential planted in a webhook (or engine) URL carries this marker, so one substring
// check covers path, query, userinfo and subdomain tokens, whole or truncated.
const secretMark = "s3cr3t"

func (e *tokenEnv) mustNotLeak(label string, r resp) {
	e.t.Helper()
	if strings.Contains(strings.ToLower(r.raw), secretMark) {
		e.t.Errorf("%s leaks a credential: %d %s", label, r.code, r.raw)
	}
}

func TestWebhookCredentialsNeverReachResponses(t *testing.T) {
	t.Setenv("VESPERLENS_ALLOW_PRIVATE_WEBHOOKS", "true")
	e := newTokenEnv(t)
	e.user("root", model.RoleAdmin)
	e.user("vic", model.RoleViewer)
	admin, viewer := e.jwtFor["root"], e.jwtFor["vic"]

	var mu sync.Mutex
	var delivered []string
	hook := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		delivered = append(delivered, r.URL.RequestURI())
		mu.Unlock()
		switch {
		case strings.HasPrefix(r.URL.Path, "/ok/"):
		case strings.HasPrefix(r.URL.Path, "/redirect/"):
			w.Header().Set("Location", "http://127.0.0.1:1/next/"+secretMark)
			w.WriteHeader(http.StatusTemporaryRedirect)
		default: // Frameworks commonly repeat the request path in error bodies.
			http.Error(w, "Cannot POST "+r.URL.RequestURI(), http.StatusNotFound)
		}
	}))
	t.Cleanup(hook.Close)

	urls := map[string]string{
		"ok":        hook.URL + "/ok/" + secretMark + "-path?access_token=" + secretMark + "-query",
		"notfound":  hook.URL + "/gone/" + secretMark + "-path?key=" + secretMark + "-query",
		"redirect":  hook.URL + "/redirect/" + secretMark,
		"refused":   "http://user:" + secretMark + "-pw@127.0.0.1:1/hook/" + secretMark,
		"subdomain": "https://" + secretMark + ".invalid/hook",
	}

	var taskIDs []string
	for name, u := range urls {
		ch := e.do("POST", "/channels", admin, map[string]any{"name": name, "type": "feishu", "webhook_url": u})
		if ch.code != 200 {
			t.Fatalf("create channel %s: %d %s", name, ch.code, ch.raw)
		}
		e.mustNotLeak("POST /channels", ch)
		id := strconv.Itoa(int(ch.body["data"].(map[string]any)["id"].(float64)))

		test := e.do("POST", "/channels/"+id+"/test", admin, nil)
		if (test.code == 200) != (name == "ok") {
			t.Errorf("test %s: unexpected %d %s", name, test.code, test.raw)
		}
		e.mustNotLeak("POST /channels/:id/test "+name, test)
		e.mustNotLeak("PUT /channels/:id", e.do("PUT", "/channels/"+id, admin, map[string]any{"name": name}))

		// A monitor with its own webhook, whose next run sees a "new" asset and notifies.
		mon := e.do("POST", "/monitors", admin, map[string]any{"name": name, "provider": "quake", "query": "x", "webhook_url": u})
		if mon.code != 200 {
			t.Fatalf("create monitor %s: %d %s", name, mon.code, mon.raw)
		}
		e.mustNotLeak("POST /monitors", mon)
		monID := strconv.Itoa(int(mon.body["data"].(map[string]any)["id"].(float64)))
		taskIDs = append(taskIDs, monID)
		e.db.Model(&model.MonitorTask{}).Where("id = ?", monID).UpdateColumn("snapshot_keys_json", `["old"]`)

		run := e.do("POST", "/monitors/"+monID+"/run", admin, nil)
		if run.code != 200 || run.body["data"].(map[string]any)["alert"] == nil {
			t.Fatalf("run %s: %d %s", name, run.code, run.raw)
		}
		e.mustNotLeak("POST /monitors/:id/run "+name, run)
		e.mustNotLeak("PUT /monitors/:id", e.do("PUT", "/monitors/"+monID, admin, map[string]any{"enabled": false}))
	}

	// Sending itself is unchanged: the full path and query reach the receiver.
	want := "/ok/" + secretMark + "-path?access_token=" + secretMark + "-query"
	mu.Lock()
	full := 0
	for _, u := range delivered {
		if u == want {
			full++
		}
	}
	mu.Unlock()
	if full != 2 { // channel test and monitor run
		t.Errorf("expected 2 deliveries to %s, got %d in %v", want, full, delivered)
	}

	// An alert written before delivery errors were sanitised is cleaned by the migration.
	e.db.Create(&model.MonitorAlert{MonitorTaskID: 1, NotifyError: `Post "https://open.feishu.cn/hook/` + secretMark + `": EOF`})
	if err := database.Migrate(e.db); err != nil {
		t.Fatal(err)
	}

	// Nothing stored outside the webhook columns holds a credential.
	var alerts []model.MonitorAlert
	e.db.Find(&alerts)
	for _, a := range alerts {
		if strings.Contains(a.NotifyError, secretMark) {
			t.Errorf("stored notify_error holds a credential: %s", a.NotifyError)
		}
		if a.NotifyError != "" && !strings.HasPrefix(a.NotifyError, model.DeliveryErrorPrefix) {
			t.Errorf("unexpected notify_error: %s", a.NotifyError)
		}
	}

	// Every GET route, as the read-only role.
	checked := 0
	for _, route := range e.r.Routes() {
		if route.Method != "GET" || !strings.HasPrefix(route.Path, "/api/v1/") {
			continue
		}
		path := strings.TrimPrefix(route.Path, "/api/v1")
		ids := []string{"1"}
		if strings.Contains(path, ":id") {
			ids = append(ids, taskIDs...)
		}
		for _, id := range ids {
			p := strings.NewReplacer(":id", id, ":assetId", "1", ":name", "quake").Replace(path)
			e.mustNotLeak("viewer GET "+p, e.do("GET", p, viewer, nil))
			checked++
		}
	}
	if checked < 30 {
		t.Fatalf("route walk covered only %d requests", checked)
	}
	for _, p := range []string{"/channels", "/monitors", "/monitors/alerts", "/dashboard/stats"} {
		if r := e.do("GET", p, viewer, nil); r.code != 200 {
			t.Errorf("viewer GET %s: %d %s", p, r.code, r.raw)
		}
	}
}

func TestMaskedWebhookEchoedBackDoesNotOverwriteTheRealOne(t *testing.T) {
	e := newTokenEnv(t)
	e.user("root", model.RoleAdmin)
	admin := e.jwtFor["root"]
	const real = "https://open.feishu.cn/open-apis/bot/v2/hook/abc"
	const masked = "https://open.feishu.cn/****"

	for _, path := range []string{"/channels", "/monitors"} {
		body := map[string]any{"name": "n", "provider": "quake", "query": "x", "webhook_url": real}
		created := e.do("POST", path, admin, body)
		data := created.body["data"].(map[string]any)
		if data["webhook_url"] != masked {
			t.Fatalf("%s: want masked URL, got %s", path, created.raw)
		}
		item := path + "/" + strconv.Itoa(int(data["id"].(float64)))
		if r := e.do("PUT", item, admin, map[string]any{"webhook_url": masked}); r.code != 200 {
			t.Errorf("PUT %s with the masked value: %d %s", item, r.code, r.raw)
		}
		if r := e.do("PUT", item, admin, map[string]any{"webhook_url": "https://example.com/****"}); r.code != 400 {
			t.Errorf("PUT %s with another masked value must fail: %d %s", item, r.code, r.raw)
		}
		body["webhook_url"] = masked
		if r := e.do("POST", path, admin, body); r.code != 400 {
			t.Errorf("POST %s with a masked value must fail: %d %s", path, r.code, r.raw)
		}
	}
	var ch model.NotificationChannel
	var task model.MonitorTask
	e.db.First(&ch)
	e.db.First(&task)
	if string(ch.WebhookURL) != real || string(task.WebhookURL) != real {
		t.Fatalf("stored URL changed: %q %q", string(ch.WebhookURL), string(task.WebhookURL))
	}
}

// FOFA carries its key in the query string, so a transport error must not reach users with it.
func TestFOFAKeyNeverReachesMonitorErrors(t *testing.T) {
	e := newTokenEnv(t)
	e.user("root", model.RoleAdmin)
	e.user("vic", model.RoleViewer)
	admin, viewer := e.jwtFor["root"], e.jwtFor["vic"]

	if err := e.db.Create(&model.ProviderConfig{Name: "fofa", DisplayName: "FOFA", BaseURL: "http://127.0.0.1:1", TimeoutSec: 5}).Error; err != nil {
		t.Fatal(err)
	}
	if r := e.do("PUT", "/providers/fofa", admin, map[string]any{"api_key": secretMark + "-fofa", "base_url": "http://127.0.0.1:1", "enabled": true}); r.code != 200 {
		t.Fatalf("configure fofa: %d %s", r.code, r.raw)
	}
	mon := e.do("POST", "/monitors", admin, map[string]any{"name": "f", "provider": "fofa", "query": "x"})
	id := strconv.Itoa(int(mon.body["data"].(map[string]any)["id"].(float64)))

	run := e.do("POST", "/monitors/"+id+"/run", admin, nil)
	if run.code != 400 {
		t.Fatalf("run: %d %s", run.code, run.raw)
	}
	e.mustNotLeak("POST /monitors/:id/run", run)
	list := e.do("GET", "/monitors", viewer, nil)
	e.mustNotLeak("GET /monitors", list)
	if !strings.Contains(list.raw, "请求 FOFA API 失败") {
		t.Errorf("the cause should still be reported: %s", list.raw)
	}
	e.mustNotLeak("GET /providers/quotas", e.do("GET", "/providers/quotas", viewer, nil))
	e.mustNotLeak("POST /search", e.do("POST", "/search", viewer, map[string]any{"provider": "fofa", "query": "x"}))
	e.mustNotLeak("GET /history", e.do("GET", "/history", viewer, nil))

	// Rows written before the fix are cleaned by the migration.
	old := `请求 FOFA API 失败: Get "https://fofa.info/api/v1/search/all?fields=ip&key=` + secretMark + `&page=1": EOF`
	e.db.Model(&model.MonitorTask{}).Where("id = ?", id).UpdateColumn("last_error", old)
	e.db.Create(&model.AIMessage{ConversationID: 1, Role: "assistant", Content: "c",
		ToolCallsJSON: `[{"summary":"Get \"https://fofa.info/api/v1/search/all?email=a\u0026key=` + secretMark + `\u0026page=1\": EOF"}]`})
	if err := database.Migrate(e.db); err != nil {
		t.Fatal(err)
	}
	var task model.MonitorTask
	var msg model.AIMessage
	e.db.First(&task, id)
	e.db.First(&msg)
	if strings.Contains(task.LastError+msg.ToolCallsJSON, secretMark) {
		t.Fatalf("migration left the key: %s %s", task.LastError, msg.ToolCallsJSON)
	}
	if want := `请求 FOFA API 失败: Get "https://fofa.info/api/v1/search/all?****": EOF`; task.LastError != want {
		t.Fatalf("got %s", task.LastError)
	}
}
