package service

import (
	"testing"

	"vesperlens/internal/model"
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
