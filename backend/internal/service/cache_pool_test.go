package service

import (
	"testing"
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
	for _, name := range []string{"企业清单", "股权关系", "ICP备案"} {
		rows, ok := sheets[name]
		if !ok || len(rows) < 2 {
			t.Fatalf("missing or empty template sheet %q", name)
		}
	}
}
