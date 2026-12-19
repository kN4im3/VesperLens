package service

import (
	"testing"

	"cyberlens/internal/model"
	"cyberlens/internal/provider"
)

func TestBuildEquityGraphTraversalBidirectional(t *testing.T) {
	// Hierarchy:
	//   1 (grandparent) --80%--> 2 (parent) --60%--> 3 (root) --100%--> 4 (child) --51%--> 5 (grandchild)
	//   6 (minority parent) --15%--> 3 (root)
	//   2 (parent) --40%--> 4 (child) (cross-edge within depth window)
	rels := []model.EnterpriseRelation{
		{ID: 1, ParentID: 1, ChildID: 2, RelationType: "investment", HoldingRatio: 80},
		{ID: 2, ParentID: 2, ChildID: 3, RelationType: "investment", HoldingRatio: 60},
		{ID: 3, ParentID: 3, ChildID: 4, RelationType: "investment", HoldingRatio: 100},
		{ID: 4, ParentID: 4, ChildID: 5, RelationType: "investment", HoldingRatio: 51},
		{ID: 5, ParentID: 6, ChildID: 3, RelationType: "affiliate", HoldingRatio: 15},
		{ID: 6, ParentID: 2, ChildID: 4, RelationType: "investment", HoldingRatio: 40},
	}

	// 1. direction = "both", maxDepth = 2, minRatio = 0
	depthBoth, edgesBoth := buildEquityGraphTraversal(3, rels, 2, 0, "both")
	wantBoth := map[uint]int{
		1: -2,
		2: -1,
		6: -1,
		3: 0,
		4: 1,
		5: 2,
	}
	if len(depthBoth) != len(wantBoth) {
		t.Fatalf("both: expected %d nodes, got %v", len(wantBoth), depthBoth)
	}
	for id, wantD := range wantBoth {
		if gotD, ok := depthBoth[id]; !ok || gotD != wantD {
			t.Fatalf("both: node %d depth=%d (ok=%v), want %d", id, gotD, ok, wantD)
		}
	}
	// Cross edge (ID=6: 2 -> 4) must be included when both endpoints are in depthMap
	if len(edgesBoth) != 6 {
		t.Fatalf("both: expected 6 edges (including cross edge), got %d (%+v)", len(edgesBoth), edgesBoth)
	}

	// 2. direction = "down", maxDepth = 2, minRatio = 0 (must NEVER include parents 1,2,6)
	depthDown, edgesDown := buildEquityGraphTraversal(3, rels, 2, 0, "down")
	if _, hasParent := depthDown[2]; hasParent {
		t.Fatalf("down: must not include parent node 2, got %v", depthDown)
	}
	if _, hasGrandparent := depthDown[1]; hasGrandparent {
		t.Fatalf("down: must not include grandparent node 1, got %v", depthDown)
	}
	if len(depthDown) != 3 || depthDown[3] != 0 || depthDown[4] != 1 || depthDown[5] != 2 {
		t.Fatalf("down: unexpected depth map %v", depthDown)
	}
	if len(edgesDown) != 2 {
		t.Fatalf("down: expected 2 edges, got %d", len(edgesDown))
	}

	// 3. direction = "up", maxDepth = 1, minRatio = 0 (must only include immediate parents 2 & 6 + root 3)
	depthUp, edgesUp := buildEquityGraphTraversal(3, rels, 1, 0, "up")
	if len(depthUp) != 3 || depthUp[3] != 0 || depthUp[2] != -1 || depthUp[6] != -1 {
		t.Fatalf("up maxDepth=1: unexpected depth map %v", depthUp)
	}
	if len(edgesUp) != 2 {
		t.Fatalf("up maxDepth=1: expected 2 edges, got %d", len(edgesUp))
	}

	// 4. minRatio = 50 filters out minority parent (15%) and cross-edge (40%)
	depthRatio, edgesRatio := buildEquityGraphTraversal(3, rels, 3, 50, "both")
	if _, hasMinority := depthRatio[6]; hasMinority {
		t.Fatalf("minRatio=50: should exclude node 6 (15%%), got %v", depthRatio)
	}
	for _, e := range edgesRatio {
		if e.HoldingRatio < 50 {
			t.Fatalf("minRatio=50: unexpected edge below ratio %+v", e)
		}
	}
	if len(edgesRatio) != 4 {
		t.Fatalf("minRatio=50: expected 4 edges, got %d", len(edgesRatio))
	}
}

func TestClassifyImportSheetENScanHeaders(t *testing.T) {
	cases := []struct {
		sheet  string
		header []string
		want   string
	}{
		{
			sheet:  "对外投资",
			header: []string{"企业名称", "持股比例", "来源"},
			want:   "relation",
		},
		{
			sheet:  "控股企业",
			header: []string{"企业名称", "投资比例", "状态"},
			want:   "relation",
		},
		{
			sheet:  "分支机构",
			header: []string{"企业名称", "负责人", "来源"},
			want:   "relation",
		},
		{
			sheet:  "主要股东",
			header: []string{"股东名称", "持股比例", "来源"},
			want:   "relation",
		},
		{
			sheet:  "企业信息",
			header: []string{"企业名称", "统一社会信用代码", "法定代表人"},
			want:   "enterprise",
		},
		{
			sheet:  "ICP备案",
			header: []string{"主办单位", "域名", "备案号"},
			want:   "icp",
		},
	}

	for _, tc := range cases {
		hdr := buildHeaderIndex(tc.header)
		if got := classifyImportSheet(tc.sheet, hdr); got != tc.want {
			t.Fatalf("classifyImportSheet(%q, %v) = %q, want %q", tc.sheet, tc.header, got, tc.want)
		}
	}
}

func TestResolveRelationEndpointsShareholderPriority(t *testing.T) {
	// Explicit 企业名称 column on a shareholder sheet must take precedence over defaultRootName.
	hdrExplicit := buildHeaderIndex([]string{"股东名称", "企业名称", "持股比例"})
	p, c := resolveRelationEndpoints(true, []string{"大股东集团", "目标子公司", "60%"}, hdrExplicit, "默认主企业", nil)
	if p != "大股东集团" || c != "目标子公司" {
		t.Fatalf("expected explicit target company, got parent=%q child=%q", p, c)
	}

	// Only fall back to defaultRootName when all explicit child columns are empty.
	p, c = resolveRelationEndpoints(true, []string{"大股东集团", "", "60%"}, hdrExplicit, "默认主企业", nil)
	if p != "大股东集团" || c != "默认主企业" {
		t.Fatalf("expected fallback to defaultRootName, got parent=%q child=%q", p, c)
	}

	// Non-shareholder investment sheet falls back parent to defaultRootName when omitted.
	hdrInv := buildHeaderIndex([]string{"企业名称", "持股比例"})
	p, c = resolveRelationEndpoints(false, []string{"子公司A", "100%"}, hdrInv, "默认主企业", nil)
	if p != "默认主企业" || c != "子公司A" {
		t.Fatalf("expected investment sheet default parent, got parent=%q child=%q", p, c)
	}
}

func TestExtractEnterpriseCoreKeyword(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"深圳市腾讯计算机系统有限公司", "腾讯"},
		{"中国移动通信集团有限公司", "中国移动"},
		{"国家电网有限公司", "国家电网"},
		{"阿里巴巴（中国）网络技术有限公司", "阿里巴巴"},
		{"杭州海康威视数字技术股份有限公司", "海康威视"},
		{"华为技术有限公司", "华为"},
		{"清华大学", "清华大学"},
		{"北京科技有限公司", ""},
		{"中国", "中国"},
		{"", ""},
	}
	for _, tc := range cases {
		if got := extractEnterpriseCoreKeyword(tc.in); got != tc.want {
			t.Fatalf("extractEnterpriseCoreKeyword(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestExtractAssetCertSubjectOrg(t *testing.T) {
	// 1. Quake structured RawData
	aQuake := provider.Asset{
		RawData: map[string]any{
			"service": map[string]any{
				"tls": map[string]any{
					"certificate": map[string]any{
						"parsed": map[string]any{
							"subject": map[string]any{
								"organization": []any{"腾讯科技（深圳）有限公司"},
							},
						},
					},
				},
			},
		},
	}
	if got := extractAssetCertSubjectOrg(aQuake); got != "腾讯科技（深圳）有限公司" {
		t.Fatalf("quake cert org = %q, want 腾讯科技（深圳）有限公司", got)
	}

	// 2. ZoomEye structured RawData
	aZoom := provider.Asset{
		RawData: map[string]any{
			"ssl": map[string]any{
				"cert": map[string]any{
					"subject": map[string]any{
						"O": "China Mobile Communications Group Co.,Ltd.",
					},
				},
			},
		},
	}
	if got := extractAssetCertSubjectOrg(aZoom); got != "China Mobile Communications Group Co.,Ltd." {
		t.Fatalf("zoomeye cert org = %q", got)
	}

	// 3. Text SSL containing Subject: O=... and Issuer: O=DigiCert Inc -> must extract Subject ONLY
	aText := provider.Asset{
		SSL: "Certificate:\n  Subject: C=CN, ST=Guangdong, O=Shenzhen Tencent Computer Systems Company Limited, CN=*.qq.com\n  Issuer: C=US, O=DigiCert Inc, CN=DigiCert Global G2 TLS RSA SHA256 2020 CA1\n",
	}
	if got := extractAssetCertSubjectOrg(aText); got != "Shenzhen Tencent Computer Systems Company Limited" {
		t.Fatalf("text Subject org = %q, want Shenzhen Tencent Computer Systems Company Limited", got)
	}

	// 4. Text SSL with Issuer ONLY -> must return "" (NEVER extract CA)
	aIssuerOnly := provider.Asset{
		SSL: "Subject: CN=example.com\nIssuer: C=US, O=DigiCert Inc, CN=DigiCert\n",
	}
	if got := extractAssetCertSubjectOrg(aIssuerOnly); got != "" {
		t.Fatalf("issuer-only cert must return empty, got %q", got)
	}

	// 5. Reject domain / IP as org value
	aInvalid := provider.Asset{
		SSL: "Subject: O=example.com, CN=example.com\nIssuer: O=Let's Encrypt\n",
	}
	if got := extractAssetCertSubjectOrg(aInvalid); got != "" {
		t.Fatalf("domain as org must be rejected, got %q", got)
	}

	// 6. Quoted comma in Subject O
	aQuoted := provider.Asset{
		SSL: `Subject: O="Acme, Inc.", CN=example.com` + "\nIssuer: O=DigiCert Inc\n",
	}
	if got := extractAssetCertSubjectOrg(aQuoted); got != "Acme, Inc." {
		t.Fatalf("quoted Subject O = %q, want %q", got, "Acme, Inc.")
	}

	// 7. RFC 2253 escaped comma in Subject O
	aEscaped := provider.Asset{
		SSL: `Subject: C=US, O=Acme\, Inc., CN=example.com` + "\nIssuer: O=DigiCert Inc\n",
	}
	if got := extractAssetCertSubjectOrg(aEscaped); got != "Acme, Inc." {
		t.Fatalf("escaped Subject O = %q, want %q", got, "Acme, Inc.")
	}

	// 8. Multiline Organization: with comma
	aMultiLine := provider.Asset{
		SSL: "Subject:\n  Organization: Acme, Inc.\nIssuer:\n  Organization: DigiCert Inc\n",
	}
	if got := extractAssetCertSubjectOrg(aMultiLine); got != "Acme, Inc." {
		t.Fatalf("multiline Organization = %q, want %q", got, "Acme, Inc.")
	}

	// 9. OU= must not be mistaken for O=
	aOUOnly := provider.Asset{
		SSL: "Subject: C=US, OU=Engineering, CN=example.com\nIssuer: O=DigiCert Inc\n",
	}
	if got := extractAssetCertSubjectOrg(aOUOnly); got != "" {
		t.Fatalf("OU-only subject must return empty, got %q", got)
	}
}
