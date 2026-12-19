package provider

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestTranslateStructured(t *testing.T) {
	sq := StructuredQuery{
		IP:        "1.2.3.4",
		Port:      "443",
		Title:     "Admin",
		Component: "Nginx",
		Country:   "CN",
	}

	q := TranslateToQuake(sq)
	expectedQ := `ip:"1.2.3.4" AND port:443 AND title:"Admin" AND app:"Nginx" AND country:"CN"`
	if q != expectedQ {
		t.Fatalf("quake translate mismatch:\ngot:  %s\nwant: %s", q, expectedQ)
	}

	z := TranslateToZoomEye(sq)
	expectedZ := `ip="1.2.3.4" && port=443 && title="Admin" && app="Nginx" && country="CN"`
	if z != expectedZ {
		t.Fatalf("zoomeye translate mismatch:\ngot:  %s\nwant: %s", z, expectedZ)
	}

	f := TranslateToFOFA(sq)
	expectedF := `ip="1.2.3.4" && port="443" && title="Admin" && app="Nginx" && country="CN"`
	if f != expectedF {
		t.Fatalf("fofa translate mismatch:\ngot:  %s\nwant: %s", f, expectedF)
	}
}

func TestFOFAAdapterSearchAndQuota(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("key") != "fofa-secret-key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v1/info/my":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error":            false,
				"username":         "fofa_pro",
				"email":            "fofa@example.com",
				"fofa_point":       5000,
				"remain_api_query": 12000,
				"remain_api_data":  100000,
				"isvip":            true,
				"vip_level":        4,
			})
		case "/api/v1/search/all":
			fieldsParam := r.URL.Query().Get("fields")
			fields := strings.Split(fieldsParam, ",")
			hasProduct, hasCname, hasLastUpdate := false, false, false
			row := make([]any, len(fields))
			vals := map[string]any{
				"ip":              "198.51.100.5",
				"port":            "443",
				"protocol":        "https",
				"host":            "https://fofa.example.com",
				"domain":          "fofa.example.com",
				"title":           "FOFA Demo",
				"server":          "nginx/1.25",
				"os":              "Linux",
				"country_name":    "China",
				"region":          "Shanghai",
				"city":            "Shanghai",
				"as_number":       "4134",
				"as_organization": "ChinaNet",
				"icp":             "沪ICP备123号",
				"banner":          "HTTP/1.1 200 OK",
				"header":          "Server: nginx",
				"cert":            "CERT",
				"product":         "Nginx, OpenSSL",
				"cname":           "cdn.fofa.example.com",
				"lastupdatetime":  "2026-11-28",
			}
			for i, fld := range fields {
				if fld == "product" {
					hasProduct = true
				}
				if fld == "cname" {
					hasCname = true
				}
				if fld == "lastupdatetime" {
					hasLastUpdate = true
				}
				row[i] = vals[fld]
			}
			if !hasProduct || !hasCname || !hasLastUpdate {
				t.Fatalf("expected VIP Lv.4 FOFA request to include product/cname/lastupdatetime, got %s", fieldsParam)
			}
			decoded, _ := base64.StdEncoding.DecodeString(r.URL.Query().Get("qbase64"))
			if string(decoded) != `app="nginx"` {
				t.Fatalf("unexpected fofa qbase64 decoded: %s", string(decoded))
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error":   false,
				"size":    88,
				"page":    1,
				"results": [][]any{row},
			})
		}
	}))
	defer srv.Close()

	f := NewFOFAProvider()
	cfg := RuntimeConfig{BaseURL: srv.URL, APIKey: "fofa@example.com:fofa-secret-key", TimeoutSec: 5}

	q, err := f.GetQuota(context.Background(), cfg)
	if err != nil || !q.Connected || q.RemainingCredits != 12000 || q.Plan != "VIP Lv.4" {
		t.Fatalf("unexpected fofa quota: %+v err=%v", q, err)
	}

	res, err := f.Search(context.Background(), cfg, SearchParams{Query: `app="nginx"`, Page: 1, PageSize: 10, Latest: true})
	if err != nil || res.Total != 88 || len(res.Assets) != 1 {
		t.Fatalf("unexpected fofa search: %+v err=%v", res, err)
	}
	if res.Assets[0].IP != "198.51.100.5" || res.Assets[0].Port != 443 || res.Assets[0].Title != "FOFA Demo" || res.Assets[0].Product != "Nginx" || res.Assets[0].UpdatedAt != "2026-11-28" {
		t.Fatalf("unexpected normalized fofa asset: %+v", res.Assets[0])
	}
}

func TestQuakeAdapterSearchAndQuota(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-QuakeToken") != "test-quake-token" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v3/user/info":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code":    0,
				"message": "Successful.",
				"data": map[string]any{
					"credit":                 2500,
					"month_remaining_credit": 1000,
					"persistent_credit":      1500,
					"user":                   map[string]any{"username": "secops"},
					"role":                   []any{map[string]any{"fullname": "VIP会员"}},
				},
			})
		case "/api/v3/search/quake_service":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code":    0,
				"message": "Successful.",
				"data": []any{
					map[string]any{
						"ip":        "203.0.113.10",
						"port":      443,
						"transport": "tcp",
						"domain":    "demo.example.com",
						"asn":       13335,
						"org":       "Example Org",
						"time":      "2026-11-28T10:00:00Z",
						"location": map[string]any{
							"country_cn":  "中国",
							"province_cn": "北京",
							"city_cn":     "北京",
							"isp":         "China Telecom",
						},
						"service": map[string]any{
							"name":     "http/ssl",
							"response": "HTTP/1.1 200 OK\r\nServer: nginx",
							"http": map[string]any{
								"title":       "Demo Portal",
								"status_code": 200,
								"host":        "demo.example.com",
							},
						},
						"components": []any{
							map[string]any{"product_name_en": "Nginx", "version": "1.26"},
						},
					},
				},
				"meta": map[string]any{
					"pagination": map[string]any{"total": 42, "count": 1},
				},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	p := NewQuakeProvider()
	cfg := RuntimeConfig{BaseURL: srv.URL, APIKey: "test-quake-token", TimeoutSec: 5}

	quota, err := p.GetQuota(context.Background(), cfg)
	if err != nil || !quota.Connected || quota.RemainingCredits != 2500 || quota.Username != "secops" {
		t.Fatalf("unexpected quake quota: %+v, err=%v", quota, err)
	}

	res, err := p.Search(context.Background(), cfg, SearchParams{Query: `app:"Nginx"`, Page: 1, PageSize: 10})
	if err != nil {
		t.Fatalf("quake search failed: %v", err)
	}
	if res.Total != 42 || len(res.Assets) != 1 {
		t.Fatalf("unexpected quake search result: total=%d len=%d", res.Total, len(res.Assets))
	}
	a := res.Assets[0]
	if a.IP != "203.0.113.10" || a.Title != "Demo Portal" || a.URL != "https://demo.example.com" {
		t.Fatalf("unexpected normalized quake asset: %+v", a)
	}
}

func TestZoomEyeV2AdapterSearchAndDedup(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("API-KEY") != "test-zoomeye-key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/v2/userinfo":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code":    60000,
				"message": "success",
				"data": map[string]any{
					"username": "ze_user",
					"subscription": map[string]any{
						"plan":           "Professional",
						"end_date":       "2027-01-01",
						"points":         800,
						"zoomeye_points": 200,
					},
				},
			})
		case "/v2/search":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			qb64, _ := body["qbase64"].(string)
			decoded, _ := base64.StdEncoding.DecodeString(qb64)
			if string(decoded) != `app="Nginx"` {
				t.Fatalf("expected base64 decoded query app=\"Nginx\", got %s", string(decoded))
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code":    60000,
				"message": "success",
				"total":   120,
				"data": []any{
					map[string]any{
						"ip":          "203.0.113.10",
						"port":        443,
						"domain":      "demo.example.com",
						"url":         "https://demo.example.com",
						"protocol":    "tcp",
						"service":     "https",
						"product":     "Nginx",
						"version":     "1.26",
						"os":          "Linux",
						"title":       "Demo Portal",
						"country":     map[string]any{"name": "China"},
						"city":        "Beijing",
						"update_time": "2026-11-28T11:00:00Z",
					},
				},
			})
		}
	}))
	defer srv.Close()

	z := NewZoomEyeProvider()
	cfg := RuntimeConfig{BaseURL: srv.URL, APIKey: "test-zoomeye-key", TimeoutSec: 5}

	quota, err := z.GetQuota(context.Background(), cfg)
	if err != nil || !quota.Connected || quota.RemainingCredits != 1000 || quota.Plan != "Professional" {
		t.Fatalf("unexpected zoomeye quota: %+v, err=%v", quota, err)
	}

	resZ, err := z.Search(context.Background(), cfg, SearchParams{Query: `app="Nginx"`, Page: 1, PageSize: 10})
	if err != nil || resZ.Total != 120 || len(resZ.Assets) != 1 {
		t.Fatalf("unexpected zoomeye search: %+v, err=%v", resZ, err)
	}

	// Test deduplication with a Quake asset on same IP:Port:Domain
	resQ := &ProviderSearchResult{
		Provider: "quake",
		Assets: []Asset{
			{
				IP:         "203.0.113.10",
				Port:       443,
				Domain:     "demo.example.com",
				ICP:        "京ICP备000001号",
				Sources:    []string{"quake"},
				Components: []string{"OpenSSL 3.0"},
			},
		},
	}

	merged := MergeAndDeduplicate([]*ProviderSearchResult{resZ, resQ})
	if len(merged) != 1 {
		t.Fatalf("expected 1 deduplicated asset, got %d", len(merged))
	}
	if len(merged[0].Sources) != 2 || merged[0].ICP != "京ICP备000001号" || merged[0].OS != "Linux" {
		t.Fatalf("unexpected merged asset: %+v", merged[0])
	}
}

func TestFOFAFieldPermissionFallback(t *testing.T) {
	// Case 1: Denied field in fields= is stripped and retried automatically while preserving icp,
	// and remembered so the next Search with the same key succeeds in 1 search request.
	searchCalls := 0
	srv1 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/info/my" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		searchCalls++
		fields := strings.Split(r.URL.Query().Get("fields"), ",")
		hasCert := false
		hasICP := false
		for _, fld := range fields {
			if fld == "cert" {
				hasCert = true
			}
			if fld == "icp" {
				hasICP = true
			}
		}
		if hasCert {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error":  true,
				"errmsg": "[820001] 没有权限搜索cert",
			})
			return
		}
		if !hasICP {
			t.Fatalf("expected icp field to be preserved after stripping cert, got fields=%v", fields)
		}
		row := make([]any, len(fields))
		for i, fld := range fields {
			switch fld {
			case "ip":
				row[i] = "198.51.100.9"
			case "port":
				row[i] = "443"
			case "domain":
				row[i] = "icp.example.com"
			case "icp":
				row[i] = "京ICP备030173号"
			}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error":   false,
			"size":    1,
			"results": [][]any{row},
		})
	}))
	defer srv1.Close()

	f := NewFOFAProvider()
	res, err := f.Search(context.Background(), RuntimeConfig{BaseURL: srv1.URL, APIKey: "k", TimeoutSec: 5}, SearchParams{
		Query: `icp="京ICP备030173号"`, Page: 1, PageSize: 10, Latest: true,
	})
	if err != nil {
		t.Fatalf("expected FOFA retry after stripping cert to succeed, got %v", err)
	}
	if searchCalls != 2 || len(res.Assets) != 1 || res.Assets[0].ICP != "京ICP备030173号" {
		t.Fatalf("unexpected fallback result searchCalls=%d res=%+v", searchCalls, res)
	}

	// Second call with the same key remembers cert is denied and completes in 1 search call.
	res2, err := f.Search(context.Background(), RuntimeConfig{BaseURL: srv1.URL, APIKey: "k", TimeoutSec: 5}, SearchParams{
		Query: `icp="京ICP备030173号"`, Page: 1, PageSize: 10, Latest: true,
	})
	if err != nil || searchCalls != 3 || len(res2.Assets) != 1 {
		t.Fatalf("expected cached denied field to skip retry: searchCalls=%d err=%v", searchCalls, err)
	}

	// Case 2: Denied field from query expression itself (e.g., body= not in fields) returns immediately in 1 call.
	searchCalls2 := 0
	srv2 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/info/my" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		searchCalls2++
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error":  true,
			"errmsg": "[820001] 没有权限搜索body",
		})
	}))
	defer srv2.Close()

	_, err = f.Search(context.Background(), RuntimeConfig{BaseURL: srv2.URL, APIKey: "k2", TimeoutSec: 5}, SearchParams{
		Query: `body="test"`, Page: 1, PageSize: 10, Latest: true,
	})
	if err == nil || !strings.Contains(err.Error(), "没有权限搜索body") {
		t.Fatalf("expected body permission error, got %v", err)
	}
	if searchCalls2 != 1 {
		t.Fatalf("expected single request when denied field is not in fields list, got %d calls", searchCalls2)
	}
}

func TestFOFAIdentityAwareFieldSelection(t *testing.T) {
	infoCalls := map[string]int{}
	var seenFields []string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		k := r.URL.Query().Get("key")
		switch r.URL.Path {
		case "/api/v1/info/my":
			infoCalls[k]++
			vipLevel := 11
			switch k {
			case "pro-key":
				vipLevel = 12
			case "biz-key":
				vipLevel = 13
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error":            false,
				"username":         k,
				"remain_api_query": 500,
				"isvip":            true,
				"vip_level":        vipLevel,
			})
		case "/api/v1/search/all":
			fieldsParam := r.URL.Query().Get("fields")
			seenFields = append(seenFields, fieldsParam)
			fields := strings.Split(fieldsParam, ",")
			row := make([]any, len(fields))
			vals := map[string]any{
				"ip":               "203.0.113.50",
				"port":             "443",
				"protocol":         "https",
				"host":             "https://pro.example.com",
				"domain":           "pro.example.com",
				"title":            "Pro Portal",
				"server":           "openresty",
				"product":          "OpenResty, Lua",
				"cname":            "edge.example.com",
				"lastupdatetime":   "2026-12-18",
				"product_category": "Web服务器",
			}
			for i, fld := range fields {
				row[i] = vals[fld]
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error":   false,
				"size":    1,
				"results": [][]any{row},
			})
		}
	}))
	defer srv.Close()

	f := NewFOFAProvider()
	personalCfg := RuntimeConfig{BaseURL: srv.URL, APIKey: "personal-key", TimeoutSec: 5}
	proCfg := RuntimeConfig{BaseURL: srv.URL, APIKey: "pro-key", TimeoutSec: 5}
	bizCfg := RuntimeConfig{BaseURL: srv.URL, APIKey: "biz-key", TimeoutSec: 5}

	// 1. Personal account (vip_level=11): GetQuota warms cache -> Search excludes pro/biz fields and reuses cache.
	qPersonal, err := f.GetQuota(context.Background(), personalCfg)
	if err != nil || qPersonal.Plan != "个人版" {
		t.Fatalf("unexpected personal quota: %+v err=%v", qPersonal, err)
	}
	if _, err := f.Search(context.Background(), personalCfg, SearchParams{Query: `domain="example.com"`}); err != nil {
		t.Fatalf("personal search failed: %v", err)
	}
	if infoCalls["personal-key"] != 1 {
		t.Fatalf("expected personal-key /info/my called once, got %d", infoCalls["personal-key"])
	}
	for _, forbidden := range []string{"lastupdatetime", "product", "cname", "product_category"} {
		if strings.Contains(seenFields[0], forbidden) {
			t.Fatalf("personal-key should not request %q, got %s", forbidden, seenFields[0])
		}
	}

	// 2. Pro account (vip_level=12): Search auto-probes /info/my once, requests product/cname/lastupdatetime, not product_category.
	resPro, err := f.Search(context.Background(), proCfg, SearchParams{Query: `domain="pro.example.com"`})
	if err != nil {
		t.Fatalf("pro search failed: %v", err)
	}
	if infoCalls["pro-key"] != 1 {
		t.Fatalf("expected pro-key /info/my called once, got %d", infoCalls["pro-key"])
	}
	for _, want := range []string{"product", "cname", "lastupdatetime"} {
		if !strings.Contains(seenFields[1], want) {
			t.Fatalf("pro-key should request %q, got %s", want, seenFields[1])
		}
	}
	if strings.Contains(seenFields[1], "product_category") {
		t.Fatalf("pro-key should not request product_category, got %s", seenFields[1])
	}
	if resPro.Assets[0].Product != "OpenResty" || resPro.Assets[0].UpdatedAt != "2026-12-18" || len(resPro.Assets[0].Components) < 2 {
		t.Fatalf("unexpected pro normalized asset: %+v", resPro.Assets[0])
	}
	// Second pro search reuses cached profile -> 0 extra /info/my calls.
	if _, err := f.Search(context.Background(), proCfg, SearchParams{Query: `domain="pro.example.com"`}); err != nil {
		t.Fatalf("second pro search failed: %v", err)
	}
	if infoCalls["pro-key"] != 1 {
		t.Fatalf("expected pro-key /info/my cached at 1 call, got %d", infoCalls["pro-key"])
	}

	// 3. Business account (vip_level=13): requests product_category as well.
	qBiz, err := f.GetQuota(context.Background(), bizCfg)
	if err != nil || qBiz.Plan != "商业版" {
		t.Fatalf("unexpected biz quota: %+v err=%v", qBiz, err)
	}
	if _, err := f.Search(context.Background(), bizCfg, SearchParams{Query: `domain="pro.example.com"`}); err != nil {
		t.Fatalf("biz search failed: %v", err)
	}
	if !strings.Contains(seenFields[3], "product_category") || !strings.Contains(seenFields[3], "lastupdatetime") {
		t.Fatalf("biz-key should request product_category and lastupdatetime, got %s", seenFields[3])
	}
}

func TestMergeAndDeduplicateInterleaved(t *testing.T) {
	r1 := &ProviderSearchResult{
		Provider: "quake",
		Assets: []Asset{
			{IP: "1.1.1.1", Port: 80, Domain: "a1.example", Title: "A1", Sources: []string{"quake"}},
			{IP: "2.2.2.2", Port: 443, Domain: "shared.example", Sources: []string{"quake"}},
			{IP: "1.1.1.3", Port: 80, Domain: "a3.example", Sources: []string{"quake"}},
		},
	}
	r2 := &ProviderSearchResult{
		Provider: "fofa",
		Assets: []Asset{
			{IP: "3.3.3.1", Port: 80, Domain: "b1.example", Title: "B1", Sources: []string{"fofa"}},
			{IP: "2.2.2.2", Port: 443, Domain: "shared.example", Title: "Shared Title", Sources: []string{"fofa"}},
			{IP: "3.3.3.3", Port: 80, Domain: "b3.example", Sources: []string{"fofa"}},
		},
	}

	merged := MergeAndDeduplicateInterleaved([]*ProviderSearchResult{r1, r2})
	if len(merged) != 5 {
		t.Fatalf("expected 5 deduplicated interleaved assets, got %d", len(merged))
	}
	wantOrder := []string{"a1.example", "b1.example", "shared.example", "a3.example", "b3.example"}
	for i, want := range wantOrder {
		if merged[i].Domain != want {
			t.Fatalf("merged[%d].Domain = %q, want %q", i, merged[i].Domain, want)
		}
	}
	// Verify shared asset merged metadata & sources from both engines
	if merged[2].Title != "Shared Title" || len(merged[2].Sources) != 2 {
		t.Fatalf("expected merged shared asset metadata & 2 sources, got %+v", merged[2])
	}
}
