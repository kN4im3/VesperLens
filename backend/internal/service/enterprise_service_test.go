package service

import (
	"strings"
	"testing"

	"vesperlens/internal/provider"
)

func TestICPLicenseAndDomainHelpers(t *testing.T) {
	licenseCases := []struct {
		in       string
		wantLic  bool
		stripped string
	}{
		{"京ICP备030173号", true, "京ICP备030173号"},
		{"京ICP备030173号-1", true, "京ICP备030173号"},
		{"京icp备12345678号-2", true, "京icp备12345678号"},
		{"京ICP证030173号", true, "京ICP证030173号"},
		{"粤B2-20090059", true, "粤B2-20090059"},
		{"北京百度网讯科技有限公司", false, "北京百度网讯科技有限公司"},
		{"baidu.com", false, "baidu.com"},
	}
	for _, tc := range licenseCases {
		if got := isICPLicense(tc.in); got != tc.wantLic {
			t.Errorf("isICPLicense(%q) = %v, want %v", tc.in, got, tc.wantLic)
		}
		if got := stripICPSuffix(tc.in); got != tc.stripped {
			t.Errorf("stripICPSuffix(%q) = %q, want %q", tc.in, got, tc.stripped)
		}
	}

	validDomains := []string{
		"example.com",
		"sub.a.co.cn",
		"www.baidu.com",
		"例子.中国",
		"测试.com",
		"xn--fsqu00a.xn--fiqs8s",
	}
	for _, d := range validDomains {
		if !isValidDomainName(d) {
			t.Errorf("expected isValidDomainName(%q) = true", d)
		}
	}
	invalidDomains := []string{
		"",
		"1.2.3.4",
		"::1",
		"[::1]",
		"localhost",
		"沪b1.b2-20120004",
		"-bad.com",
		"bad-.com",
		"not a domain",
		"a..b.com",
	}
	for _, d := range invalidDomains {
		if isValidDomainName(d) {
			t.Errorf("expected isValidDomainName(%q) = false", d)
		}
	}

	// Matching a suffixed license without asset ICP metadata may infer the suffix-free main license,
	// but must never invent a site-specific service license.
	gotMain, gotSvc := applyMatchedLicenseFallback("京ICP备030173号-1", "", "")
	if gotMain != "京ICP备030173号" || gotSvc != "" {
		t.Errorf("applyMatchedLicenseFallback = (%q, %q), want (%q, %q)", gotMain, gotSvc, "京ICP备030173号", "")
	}
}

func TestBuildICPLookupQuery(t *testing.T) {
	cases := []struct {
		engine    string
		keyword   string
		want      string
		forbidden []string
	}{
		{
			engine:    "quake",
			keyword:   "京ICP备030173号",
			want:      `icp:"京ICP备030173号"`,
			forbidden: []string{"service.http.icp.licence", "service.http.icp.main_licence.unit"},
		},
		{
			engine:    "quake",
			keyword:   "京ICP备030173号-1",
			want:      `icp:"京ICP备030173号-1" OR icp:"京ICP备030173号"`,
			forbidden: []string{"service.http.icp.licence"},
		},
		{
			engine:    "quake",
			keyword:   "https://www.Example.com/login",
			want:      `domain:"www.example.com"`,
			forbidden: []string{"icp_keywords"},
		},
		{
			engine:    "quake",
			keyword:   "北京测试科技有限公司",
			want:      `icp_keywords:"北京测试科技有限公司"`,
			forbidden: []string{"service.http.icp.main_licence.unit", `org:`},
		},
		{
			engine:    "fofa",
			keyword:   "京ICP备030173号-1",
			want:      `icp="京ICP备030173号-1" || icp="京ICP备030173号"`,
			forbidden: []string{"org="},
		},
		{
			engine:    "fofa",
			keyword:   "example.com",
			want:      `domain="example.com"`,
			forbidden: []string{"body="},
		},
		{
			engine:    "fofa",
			keyword:   "北京测试科技有限公司",
			want:      `body="北京测试科技有限公司" || cert="北京测试科技有限公司"`,
			forbidden: []string{"org="},
		},
		{
			engine:    "quake",
			keyword:   "例子.中国",
			want:      `domain:"例子.中国"`,
			forbidden: []string{"icp_keywords"},
		},
		{
			engine:    "fofa",
			keyword:   "例子.中国",
			want:      `domain="例子.中国"`,
			forbidden: []string{"body="},
		},
		{
			engine:    "zoomeye",
			keyword:   "京ICP备030173号-1",
			want:      `icp="京ICP备030173号-1" || icp="京ICP备030173号" || http.body="京ICP备030173号"`,
			forbidden: []string{"org="},
		},
		{
			engine:    "quake",
			keyword:   "例子.中国",
			want:      `domain:"例子.中国"`,
			forbidden: []string{"icp_keywords"},
		},
		{
			engine:    "fofa",
			keyword:   "例子.中国",
			want:      `domain="例子.中国"`,
			forbidden: []string{"body="},
		},
		{
			engine:    "zoomeye",
			keyword:   "example.com",
			want:      `domain="example.com"`,
			forbidden: []string{"http.body="},
		},
		{
			engine:    "quake",
			keyword:   "例子.中国",
			want:      `domain:"例子.中国"`,
			forbidden: []string{"icp_keywords"},
		},
		{
			engine:    "fofa",
			keyword:   "例子.中国",
			want:      `domain="例子.中国"`,
			forbidden: []string{"body="},
		},
		{
			engine:    "zoomeye",
			keyword:   "北京测试科技有限公司",
			want:      `http.body="北京测试科技有限公司" || title="北京测试科技有限公司"`,
			forbidden: []string{"org="},
		},
	}

	for _, tc := range cases {
		got := buildICPLookupQuery(tc.engine, tc.keyword)
		if got != tc.want {
			t.Errorf("buildICPLookupQuery(%q, %q) = %q, want %q", tc.engine, tc.keyword, got, tc.want)
		}
		for _, bad := range tc.forbidden {
			if strings.Contains(got, bad) {
				t.Errorf("buildICPLookupQuery(%q, %q) = %q unexpectedly contains %q", tc.engine, tc.keyword, got, bad)
			}
		}
	}
}

func TestExtractAssetICPMetadata(t *testing.T) {
	// Nested Quake service.http.icp map with main_licence & domain; must ignore a.Org
	nested := provider.Asset{
		Org: "Aliyun Computing Co., LTD",
		RawData: map[string]any{
			"service": map[string]any{
				"http": map[string]any{
					"icp": map[string]any{
						"licence": "京ICP备030173号-1",
						"domain":  "baidu.com",
						"main_licence": map[string]any{
							"unit":    "北京百度网讯科技有限公司",
							"licence": "京ICP备030173号",
							"nature":  "企业",
						},
					},
				},
			},
		},
	}
	comp, mainLic, svcLic, compType, dom := extractAssetICPMetadata(nested)
	if comp != "北京百度网讯科技有限公司" || mainLic != "京ICP备030173号" || svcLic != "京ICP备030173号-1" || compType != "企业" || dom != "baidu.com" {
		t.Fatalf("unexpected nested extraction: comp=%q main=%q svc=%q type=%q dom=%q", comp, mainLic, svcLic, compType, dom)
	}

	// String service.http.icp + sibling fields
	strHTTP := provider.Asset{
		Org: "Tencent Cloud",
		RawData: map[string]any{
			"service": map[string]any{
				"http": map[string]any{
					"icp":         "粤B2-20090059",
					"icp_nature":  "企业",
					"icp_company": "深圳市腾讯计算机系统有限公司",
				},
			},
		},
	}
	comp, mainLic, svcLic, compType, _ = extractAssetICPMetadata(strHTTP)
	if comp != "深圳市腾讯计算机系统有限公司" || svcLic != "粤B2-20090059" || compType != "企业" || mainLic != "" {
		t.Fatalf("unexpected string http extraction: comp=%q main=%q svc=%q type=%q", comp, mainLic, svcLic, compType)
	}

	// Banner regex fallback; Org must never bleed into companyName
	bannerAsset := provider.Asset{
		Org:    "China Telecom",
		Banner: "<footer>版权所有 © 2025 测试公司 沪ICP备2024001234号-2</footer>",
	}
	comp, _, svcLic, _, _ = extractAssetICPMetadata(bannerAsset)
	if comp != "" {
		t.Fatalf("expected Org not to be attributed as companyName, got %q", comp)
	}
	if svcLic != "沪ICP备2024001234号-2" {
		t.Fatalf("expected banner fallback license 沪ICP备2024001234号-2, got %q", svcLic)
	}
}

func TestBuildAggregateChunkQuery(t *testing.T) {
	qQuake := buildAggregateChunkQuery("quake", []string{"example.com"}, []string{"京ICP备030173号"}, []string{"测试公司"})
	wantQuake := `domain:"example.com" OR icp:"京ICP备030173号" OR (icp_keywords:"测试公司" OR org:"测试公司")`
	if qQuake != wantQuake {
		t.Fatalf("quake aggregate query = %q, want %q", qQuake, wantQuake)
	}
	if strings.Contains(qQuake, "service.http.icp.licence") {
		t.Fatalf("unexpected legacy quake field in %q", qQuake)
	}

	qFOFA := buildAggregateChunkQuery("fofa", []string{"example.com"}, []string{"京ICP备030173号"}, []string{"测试公司"})
	wantFOFA := `domain="example.com" || icp="京ICP备030173号" || org="测试公司"`
	if qFOFA != wantFOFA {
		t.Fatalf("fofa aggregate query = %q, want %q", qFOFA, wantFOFA)
	}
}
