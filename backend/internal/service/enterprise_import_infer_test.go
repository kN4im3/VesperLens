package service

import (
	"testing"
)

func TestInferParentByName(t *testing.T) {
	pool := []string{
		"中国移动通信集团有限公司",
		"中国移动通信集团广东有限公司",
		"中国移动通信集团广东有限公司深圳分公司",
		"华为技术有限公司",
		"北京科技有限公司",
	}
	cases := []struct{ in, want string }{
		// 分支机构 of a second-level subsidiary -> the subsidiary, not the group.
		{"中国移动通信集团广东有限公司深圳分公司", "中国移动通信集团广东有限公司"},
		{"中国移动通信集团广东有限公司深圳分公司福田营业部", "中国移动通信集团广东有限公司深圳分公司"},
		// Provincial subsidiary -> group via stem prefix.
		{"中国移动通信集团广东有限公司", "中国移动通信集团有限公司"},
		{"华为技术服务有限公司", "华为技术有限公司"},
		// Non-branch unit carrying the group's stem still belongs to the group.
		{"中国移动通信集团有限公司工会委员会", "中国移动通信集团有限公司"},
		{"中国联合网络通信集团有限公司", ""},
		// Short stems ("北京科技" is 4 runes but this name merely shares a region word) still need a real prefix.
		{"北京字节跳动科技有限公司", ""},
		{"深圳市腾讯计算机系统有限公司", ""},
		{"中国移动通信集团有限公司", ""},
		{"", ""},
	}
	for _, tc := range cases {
		if got := inferParentByName(tc.in, pool); got != tc.want {
			t.Fatalf("inferParentByName(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestSanitizeRelationCompanyCell(t *testing.T) {
	cases := map[string]string{
		"aiqicha":  "",
		"爱企查":      "",
		"TYC":      "",
		"示例集团有限公司": "示例集团有限公司",
		"aiqicha:对外投资 示例集团有限公司":  "示例集团有限公司",
		"对外投资 示例集团有限公司":          "示例集团有限公司",
		"投资控股有限公司":               "投资控股有限公司",
		"示例":                     "",
		"Example Tech Co., Ltd.": "Example Tech Co., Ltd.",
		"-":                      "",
	}
	for in, want := range cases {
		if got := sanitizeRelationCompanyCell(in); got != want {
			t.Fatalf("sanitizeRelationCompanyCell(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestResolveRelationEndpointsDeepExport(t *testing.T) {
	// ENScan-style 分支机构 sheet of a deep (-deep 2) export: no parent column, and the
	// 来源 column only carries the data platform.
	hdr := buildHeaderIndex([]string{"企业名称", "负责人", "来源"})
	pool := []string{"示例集团有限公司", "示例云计算有限公司", "示例云计算有限公司杭州分公司"}

	p, c := resolveRelationEndpoints(false, []string{"示例云计算有限公司杭州分公司", "张三", "aiqicha"}, hdr, "示例集团有限公司", pool)
	if p != "示例云计算有限公司" || c != "示例云计算有限公司杭州分公司" {
		t.Fatalf("second-level branch: parent=%q child=%q", p, c)
	}
	p, _ = resolveRelationEndpoints(false, []string{"示例集团有限公司北京分公司", "李四", "爱企查"}, hdr, "示例集团有限公司", pool)
	if p != "示例集团有限公司" {
		t.Fatalf("first-level branch: parent=%q", p)
	}
	// An explicit company in 来源 still wins.
	p, _ = resolveRelationEndpoints(false, []string{"某孙公司", "王五", "示例云计算有限公司"}, hdr, "示例集团有限公司", pool)
	if p != "示例云计算有限公司" {
		t.Fatalf("explicit parent: parent=%q", p)
	}
}

func TestResolveRelationEndpointsKeepsExplicitEnglishNames(t *testing.T) {
	hdr := buildHeaderIndex([]string{"母公司", "子公司", "来源"})
	p, c := resolveRelationEndpoints(false, []string{"IBM", "Red Hat", "aiqicha"}, hdr, "默认主企业", nil)
	if p != "IBM" || c != "Red Hat" {
		t.Fatalf("explicit parent/child must survive: parent=%q child=%q", p, c)
	}
	hdr = buildHeaderIndex([]string{"parent_name", "企业名称"})
	if p, c = resolveRelationEndpoints(false, []string{"OpenAI", "示例云计算有限公司"}, hdr, "默认主企业", nil); p != "OpenAI" || c != "示例云计算有限公司" {
		t.Fatalf("parent_name column: parent=%q child=%q", p, c)
	}
	// Shareholder sheet: an explicit English target name is not dropped either.
	hdr = buildHeaderIndex([]string{"股东名称", "子公司"})
	if p, c = resolveRelationEndpoints(true, []string{"大股东集团", "Acme Robotics"}, hdr, "默认主企业", nil); c != "Acme Robotics" || p != "大股东集团" {
		t.Fatalf("shareholder sheet: parent=%q child=%q", p, c)
	}
	// An ambiguous 来源 column holding only a platform name still falls back.
	hdr = buildHeaderIndex([]string{"企业名称", "来源"})
	if p, _ = resolveRelationEndpoints(false, []string{"示例云计算有限公司", "爱企查"}, hdr, "示例集团有限公司", nil); p != "示例集团有限公司" {
		t.Fatalf("platform source must be ignored: parent=%q", p)
	}
}

func TestInferParentByNameRejectsSameStemLegalFormVariants(t *testing.T) {
	// Same stem, different legal form: no hierarchy evidence, must not infer either direction.
	pool := []string{"示例科技有限公司", "示例科技股份有限公司"}
	if got := inferParentByName("示例科技有限公司", pool); got != "" {
		t.Fatalf("有限公司 must not get a parent from its legal-form twin, got %q", got)
	}
	if got := inferParentByName("示例科技股份有限公司", pool); got != "" {
		t.Fatalf("股份有限公司 must not get a parent from its legal-form twin, got %q", got)
	}
	// Group vs company with the same stem is equally ambiguous.
	if got := inferParentByName("示例科技集团有限公司", []string{"示例科技有限公司"}); got != "" {
		t.Fatalf("same-stem group/company must be ambiguous, got %q", got)
	}
	// A genuinely longer stem still resolves, in one direction only.
	pool = append(pool, "示例科技华南有限公司")
	if got := inferParentByName("示例科技华南有限公司", pool[:2]); got != "示例科技有限公司" && got != "示例科技股份有限公司" {
		t.Fatalf("longer stem should still infer a parent, got %q", got)
	}
	for _, other := range []string{"示例科技有限公司", "示例科技股份有限公司"} {
		if got := inferParentByName(other, []string{"示例科技华南有限公司"}); got != "" {
			t.Fatalf("%q must not be a child of its own descendant, got %q", other, got)
		}
	}
}
