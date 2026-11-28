package provider

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
			decoded, _ := base64.StdEncoding.DecodeString(r.URL.Query().Get("qbase64"))
			if string(decoded) != `app="nginx"` {
				t.Fatalf("unexpected fofa qbase64 decoded: %s", string(decoded))
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error": false,
				"size":  88,
				"page":  1,
				"results": [][]any{
					{
						"198.51.100.5", "443", "https", "https://fofa.example.com", "fofa.example.com",
						"FOFA Demo", "nginx/1.25", "Linux", "China", "Shanghai", "Shanghai",
						"4134", "ChinaNet", "沪ICP备123号", "HTTP/1.1 200 OK", "Server: nginx", "CERT", "2026-11-28",
					},
				},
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
	if res.Assets[0].IP != "198.51.100.5" || res.Assets[0].Port != 443 || res.Assets[0].Title != "FOFA Demo" {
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
