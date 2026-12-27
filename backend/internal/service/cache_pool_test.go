package service

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sort"
	"strings"
	"testing"

	"vesperlens/internal/provider"

	"github.com/xuri/excelize/v2"
)

func TestPlanNextUpstreamPage(t *testing.T) {
	// Starting from 0 wanting 20 rows should pick size=20, page=1
	if p, s := planNextUpstreamPage(0, 20, 100); p != 1 || s != 20 {
		t.Fatalf("expected (1,20), got (%d,%d)", p, s)
	}
	// Starting from 20 wanting 40 rows should pick size=20, page=2 (zero overlap!)
	if p, s := planNextUpstreamPage(20, 40, 100); p != 2 || s != 20 {
		t.Fatalf("expected (2,20), got (%d,%d)", p, s)
	}
	// Starting from 40 wanting 60 rows should pick size=20, page=3
	if p, s := planNextUpstreamPage(40, 60, 100); p != 3 || s != 20 {
		t.Fatalf("expected (3,20), got (%d,%d)", p, s)
	}
	// Export stepping from 60 wanting 300 rows should bridge 60->80->100->200->300 cleanly with zero duplicates
	offset := 60
	visited := map[int]bool{}
	for offset < 300 {
		p, s := planNextUpstreamPage(offset, 300, 100)
		if s == 0 {
			t.Fatalf("unexpected stop at offset=%d", offset)
		}
		startIdx := (p - 1) * s
		if startIdx != offset {
			t.Fatalf("non-contiguous upstream slice: offset=%d startIdx=%d (page=%d size=%d)", offset, startIdx, p, s)
		}
		for i := startIdx; i < startIdx+s; i++ {
			if visited[i] {
				t.Fatalf("duplicate upstream index %d", i)
			}
			visited[i] = true
		}
		offset += s
	}
	if offset != 300 {
		t.Fatalf("expected final offset 300, got %d", offset)
	}

	// Non-10-aligned offset returns 0,0
	if p, s := planNextUpstreamPage(15, 40, 100); p != 0 || s != 0 {
		t.Fatalf("expected (0,0) for unaligned offset, got (%d,%d)", p, s)
	}
	// Respect maxPageSize cap
	if p, s := planNextUpstreamPage(0, 100, 20); p != 1 || s != 20 {
		t.Fatalf("expected maxPageSize cap 20, got (%d,%d)", p, s)
	}
}

func TestParseHoldingRatio(t *testing.T) {
	cases := []struct {
		in   string
		want float64
	}{
		{"100%", 100},
		{"51.5%", 51.5},
		{"0.51", 51},
		{"49", 49},
		{"", 0},
		{"150%", 100},
	}
	for _, tc := range cases {
		if got := parseHoldingRatio(tc.in); got != tc.want {
			t.Fatalf("parseHoldingRatio(%q) = %v, want %v", tc.in, got, tc.want)
		}
	}
}

func TestParseExternalICPResponse(t *testing.T) {
	payloads := []struct {
		name string
		body string
	}{
		{
			name: "params.list",
			body: `{"code":200,"params":{"list":[{"unitName":"示例科技","domain":"example.com","mainLicence":"京ICP备100001号","serviceLicence":"京ICP备100001号-1","siteName":"官网"}]}}`,
		},
		{
			name: "data.list",
			body: `{"code":0,"data":{"list":[{"company_name":"示例科技","domain":"sub.example.com","icp":"京ICP备100001号-2"}]}}`,
		},
		{
			name: "flat_data_array",
			body: `{"data":[{"organizer":"示例科技","Domain":"api.example.com","备案号":"京ICP备100001号-3"}]}`,
		},
	}
	for _, tc := range payloads {
		recs, err := parseExternalICPResponse([]byte(tc.body))
		if err != nil {
			t.Fatalf("%s error: %v", tc.name, err)
		}
		if len(recs) != 1 || recs[0].CompanyName != "示例科技" || recs[0].Domain == "" {
			t.Fatalf("%s unexpected parsed records: %+v", tc.name, recs)
		}
	}
}

func TestBuildImportTemplateXLSXRoundTrip(t *testing.T) {
	svc := &EnterpriseService{}
	b, err := svc.BuildImportTemplateXLSX()
	if err != nil {
		t.Fatalf("BuildImportTemplateXLSX failed: %v", err)
	}
	sheets, err := parseSpreadsheetRows("template.xlsx", b)
	if err != nil {
		t.Fatalf("parseSpreadsheetRows failed: %v", err)
	}
	found := map[string]int{}
	for _, sh := range sheets {
		found[sh.Name] = len(sh.Rows)
	}
	for _, name := range []string{"企业清单", "股权关系", "ICP备案"} {
		if found[name] < 2 {
			t.Fatalf("missing or empty template sheet %q", name)
		}
	}
}

func TestImportSheetOrderingAndRowCap(t *testing.T) {
	// 1. Verify reversed workbook sorts enterprise -> relation -> icp deterministically
	f := excelize.NewFile()
	_ = f.SetSheetName("Sheet1", "ICP备案")
	_ = f.SetSheetRow("ICP备案", "A1", &[]string{"主办单位", "域名", "网站备案/许可证号"})
	_ = f.SetSheetRow("ICP备案", "A2", &[]string{"总公司", "example.com", "京ICP备1号"})
	_, _ = f.NewSheet("股权关系")
	_ = f.SetSheetRow("股权关系", "A1", &[]string{"母公司", "子公司", "持股比例"})
	_ = f.SetSheetRow("股权关系", "A2", &[]string{"总公司", "子公司", "100%"})
	_, _ = f.NewSheet("企业清单")
	_ = f.SetSheetRow("企业清单", "A1", &[]string{"企业名称", "统一社会信用代码"})
	_ = f.SetSheetRow("企业清单", "A2", &[]string{"总公司", "911100001"})
	buf, err := f.WriteToBuffer()
	_ = f.Close()
	if err != nil {
		t.Fatalf("WriteToBuffer failed: %v", err)
	}

	sheets, err := parseSpreadsheetRows("reversed.xlsx", buf.Bytes())
	if err != nil {
		t.Fatalf("parseSpreadsheetRows failed: %v", err)
	}
	type item struct {
		name  string
		order int
	}
	var classified []item
	for _, sh := range sheets {
		kind := classifyImportSheet(sh.Name, buildHeaderIndex(sh.Rows[0]))
		classified = append(classified, item{name: sh.Name, order: sheetKindOrder(kind)})
	}
	sort.SliceStable(classified, func(i, j int) bool {
		return classified[i].order < classified[j].order
	})
	wantOrder := []string{"企业清单", "股权关系", "ICP备案"}
	for i, w := range wantOrder {
		if classified[i].name != w {
			t.Fatalf("unexpected sheet priority order: %+v", classified)
		}
	}

	// 2. Verify CSV exceeding maxImportRows is rejected during streaming read
	var csvBuf bytes.Buffer
	csvBuf.WriteString("企业名称\n")
	for i := 0; i < maxImportRows; i++ {
		csvBuf.WriteString("公司A\n")
	}
	if _, err := parseSpreadsheetRows("too_many.csv", csvBuf.Bytes()); err == nil || !strings.Contains(err.Error(), "10,000") {
		t.Fatalf("expected row cap error for >10000 rows, got %v", err)
	}
}

func TestICPRedirectGuardBlocksCrossOriginTokenLeak(t *testing.T) {
	var leakedHeader string
	targetSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		leakedHeader = r.Header.Get("X-API-Key")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"data":[]}`))
	}))
	defer targetSrv.Close()

	redirectSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/same" {
			http.Redirect(w, r, "/final", http.StatusFound)
			return
		}
		if r.URL.Path == "/final" {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"data":[]}`))
			return
		}
		http.Redirect(w, r, targetSrv.URL+"/steal", http.StatusFound)
	}))
	defer redirectSrv.Close()

	origURL, _ := url.Parse(redirectSrv.URL)

	// 1. Cross-origin redirect with configured token must be rejected and header never sent to targetSrv
	client := &http.Client{
		CheckRedirect: wrapICPRedirectGuard(nil, origURL, "X-API-Key", "secret-icp-token"),
	}
	req, _ := http.NewRequest(http.MethodGet, redirectSrv.URL+"/cross", nil)
	req.Header.Set("X-API-Key", "secret-icp-token")
	resp, err := client.Do(req)
	if err == nil {
		_ = resp.Body.Close()
		t.Fatal("expected cross-origin redirect with token to fail")
	}
	if leakedHeader != "" {
		t.Fatalf("expected X-API-Key not leaked to target server, got %q", leakedHeader)
	}

	// 2. Cross-origin redirect without token strips sensitive headers cleanly
	clientNoTok := &http.Client{
		CheckRedirect: wrapICPRedirectGuard(nil, origURL, "X-API-Key", ""),
	}
	req2, _ := http.NewRequest(http.MethodGet, redirectSrv.URL+"/cross", nil)
	req2.Header.Set("X-API-Key", "stale-val")
	resp2, err := clientNoTok.Do(req2)
	if err != nil {
		t.Fatalf("expected tokenless redirect to succeed after stripping header, got %v", err)
	}
	_ = resp2.Body.Close()
	if leakedHeader != "" {
		t.Fatalf("expected X-API-Key stripped on cross-origin redirect, got %q", leakedHeader)
	}

	// 3. Same-origin redirect succeeds with token intact
	req3, _ := http.NewRequest(http.MethodGet, redirectSrv.URL+"/same", nil)
	req3.Header.Set("X-API-Key", "secret-icp-token")
	resp3, err := client.Do(req3)
	if err != nil {
		t.Fatalf("expected same-origin redirect to succeed, got %v", err)
	}
	_ = resp3.Body.Close()
}

func TestExtractAssetICPMetadataIgnoresNetworkOrg(t *testing.T) {
	// 1. FOFA asset hosted on a cloud ASN: a.Org is the hosting provider, NOT ICP owner.
	fofaAsset := provider.Asset{
		Domain: "customer.example.com",
		ICP:    "京ICP备202500001号-1",
		Org:    "Alibaba Cloud Computing Ltd.",
	}
	comp, mainLic, svcLic, compType, _ := extractAssetICPMetadata(fofaAsset)
	if comp != "" {
		t.Fatalf("expected empty CompanyName for FOFA hosting org, got %q", comp)
	}
	if svcLic != "京ICP备202500001号-1" || mainLic != "" || compType != "" {
		t.Fatalf("unexpected metadata for FOFA asset: main=%q svc=%q type=%q", mainLic, svcLic, compType)
	}

	// 2. Quake asset with authentic service.http.icp.main_licence metadata
	quakeAsset := provider.Asset{
		Domain: "example.com",
		ICP:    "京ICP备202500002号",
		Org:    "China Telecom",
		RawData: map[string]any{
			"service": map[string]any{
				"http": map[string]any{
					"icp": map[string]any{
						"licence": "京ICP备202500002号-2",
						"main_licence": map[string]any{
							"unit":    "真实备案企业有限公司",
							"licence": "京ICP备202500002号",
							"nature":  "企业",
						},
					},
				},
			},
		},
	}
	comp, mainLic, svcLic, compType, _ = extractAssetICPMetadata(quakeAsset)
	if comp != "真实备案企业有限公司" || mainLic != "京ICP备202500002号" || svcLic != "京ICP备202500002号-2" || compType != "企业" {
		t.Fatalf("unexpected Quake ICP metadata: comp=%q main=%q svc=%q type=%q", comp, mainLic, svcLic, compType)
	}
}
