package service

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestParseRegistryRowsEnvelopes(t *testing.T) {
	cases := map[string]string{
		"data.list": `{"code":0,"data":{"total":2,"list":[
			{"entName":"示例云计算有限公司","regStatus":"存续","regCapital":"5000万元","legalPerson":"张三","proportion":"51.00%","subConAm":"2550万元"},
			{"entName":"<em>示例</em>数据服务有限公司","proportion":100}]}}`,
		"result.items": `{"result":{"items":[
			{"name":"示例云计算有限公司","ratio":"51%","creditCode":"91440300XXXX","status":"存续"},
			{"name":"示例数据服务有限公司","ratio":"100"}]}}`,
		"bare array + cn keys": `[{"企业名称":"示例云计算有限公司","持股比例":"51%"},{"企业名称":"示例数据服务有限公司","持股比例":"100%"}]`,
		"nested unknown key":   `{"x":{"y":{"investees":[{"companyName":"示例云计算有限公司","percent":"51%"},{"companyName":"示例数据服务有限公司","percent":"100%"}]}}}`,
	}
	for name, body := range cases {
		rows, err := parseRegistryRows([]byte(body))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if len(rows) != 2 {
			t.Fatalf("%s: want 2 rows, got %d (%+v)", name, len(rows), rows)
		}
		if rows[0].Name != "示例云计算有限公司" || rows[0].HoldingRatio != 51 {
			t.Fatalf("%s: row0=%+v", name, rows[0])
		}
		if rows[1].Name != "示例数据服务有限公司" || rows[1].HoldingRatio != 100 {
			t.Fatalf("%s: row1=%+v (html tags must be stripped, numeric ratio kept)", name, rows[1])
		}
	}

	// Junk / duplicates / short names are dropped; empty and non-JSON behave.
	rows, _ := parseRegistryRows([]byte(`{"data":[{"name":"张三"},{"name":"示例云计算有限公司"},{"name":"示例云计算有限公司"}]}`))
	if len(rows) != 1 {
		t.Fatalf("dedupe/short-name filter: %+v", rows)
	}
	if rows, err := parseRegistryRows([]byte(`{"code":0,"data":{"list":[]}}`)); err != nil || len(rows) != 0 {
		t.Fatalf("empty: %v %v", rows, err)
	}
	if _, err := parseRegistryRows([]byte(`<html>`)); err == nil {
		t.Fatal("expected JSON error")
	}
}

func TestBuildRegistryURL(t *testing.T) {
	if got := buildRegistryURL("https://a.example/invest?name={keyword}&p={page}", "示例 公司", 2); got != "https://a.example/invest?name=%E7%A4%BA%E4%BE%8B+%E5%85%AC%E5%8F%B8&p=2" {
		t.Fatal(got)
	}
	if got := buildRegistryURL("https://a.example/invest", "a b", 1); got != "https://a.example/invest?keyword=a+b" {
		t.Fatal(got)
	}
}

func TestNormalizeRegistryTypes(t *testing.T) {
	both := RegistryAPIConfig{InvestURL: "u1", BranchURL: "u2"}
	if got := normalizeRegistryTypes(nil, both); strings.Join(got, ",") != "invest,branch" {
		t.Fatal(got)
	}
	if got := normalizeRegistryTypes([]string{"branch"}, both); strings.Join(got, ",") != "branch" {
		t.Fatal(got)
	}
	if got := normalizeRegistryTypes([]string{"branch"}, RegistryAPIConfig{InvestURL: "u1"}); len(got) != 0 {
		t.Fatalf("unconfigured type must be dropped: %v", got)
	}
}

// ---- BFS with fakes ----

type fakeStore struct {
	ids     map[string]uint
	next    uint
	links   map[string]string // "p>c" -> type
	failFor map[string]bool
}

func newFakeStore() *fakeStore {
	return &fakeStore{ids: map[string]uint{"集团母公司有限公司": 1}, next: 1, links: map[string]string{}, failFor: map[string]bool{}}
}
func (f *fakeStore) UpsertCompany(r registryRow) (uint, bool, error) {
	if f.failFor[r.Name] {
		return 0, false, errors.New("boom")
	}
	if id, ok := f.ids[r.Name]; ok {
		return id, false, nil
	}
	f.next++
	f.ids[r.Name] = f.next
	return f.next, true, nil
}
func (f *fakeStore) name(id uint) string {
	for n, i := range f.ids {
		if i == id {
			return n
		}
	}
	return "?"
}
func (f *fakeStore) LinkCompanies(p, c uint, rt string, ratio float64, amt string) (bool, error) {
	k := f.name(p) + ">" + f.name(c)
	_, existed := f.links[k]
	f.links[k] = rt
	return existed, nil
}

func fakeFetch(calls *[]string, data map[string][]registryRow) registryFetcher {
	return func(ctx context.Context, rel, name string) ([]registryRow, error) {
		*calls = append(*calls, rel+":"+name)
		return data[rel+":"+name], nil
	}
}

func TestExpandRegistryFindsSecondLevelAndBranches(t *testing.T) {
	root := "集团母公司有限公司"
	data := map[string][]registryRow{
		"invest:" + root:          {{Name: "集团云计算有限公司", HoldingRatio: 100}, {Name: "集团参股小公司有限公司", HoldingRatio: 3}},
		"branch:" + root:          {{Name: "集团母公司有限公司北京分公司"}},
		"invest:集团云计算有限公司":        {{Name: "集团云安全有限公司", HoldingRatio: 60}, {Name: "已注销孙公司有限公司", HoldingRatio: 80, Status: "注销"}},
		"branch:集团云计算有限公司":        {{Name: "集团云计算有限公司杭州分公司"}},
		"invest:集团云安全有限公司":        {{Name: "集团云安全第三层有限公司", HoldingRatio: 100}},
		"invest:集团云安全第三层有限公司":     {{Name: "不应被访问的第四层有限公司", HoldingRatio: 100}},
		"invest:" + "集团参股小公司有限公司": {{Name: "不应被访问的小股东孙公司有限公司", HoldingRatio: 100}},
		"invest:集团云计算有限公司/loop":   nil,
	}
	var calls []string
	st := newFakeStore()
	res := expandRegistry(context.Background(), fakeFetch(&calls, data), st, 1, root, []string{"invest", "branch"}, RegistryExpandInput{MaxDepth: 3, MinRatio: 10})

	for _, want := range []string{
		root + ">集团云计算有限公司",
		"集团云计算有限公司>集团云安全有限公司",      // second level
		"集团云安全有限公司>集团云安全第三层有限公司",   // third level
		"集团云计算有限公司>集团云计算有限公司杭州分公司", // branch of a subsidiary, not flattened under root
		root + ">集团母公司有限公司北京分公司",
		"集团云计算有限公司>已注销孙公司有限公司",
	} {
		if _, ok := st.links[want]; !ok {
			t.Fatalf("missing edge %s; got %v", want, st.links)
		}
	}
	if st.links["集团云计算有限公司>集团云计算有限公司杭州分公司"] != "branch" || st.links[root+">集团云计算有限公司"] != "investment" {
		t.Fatalf("relation types wrong: %v", st.links)
	}
	joined := strings.Join(calls, "|")
	for _, bad := range []string{"第四层", "小股东孙公司", "已注销孙公司", ":集团母公司有限公司北京分公司", ":集团云计算有限公司杭州分公司"} {
		if strings.Contains(joined, bad) {
			t.Fatalf("must not query %q (depth cap / min ratio / deregistered / branch dead-end): %v", bad, calls)
		}
	}
	// 3% investee is recorded but not walked.
	if _, ok := st.links[root+">集团参股小公司有限公司"]; !ok {
		t.Fatal("below-min-ratio investee should still be linked")
	}
	if res.CompaniesCreated != 7 || res.Truncated {
		t.Fatalf("res=%+v", res)
	}
}

func TestExpandRegistryGuards(t *testing.T) {
	root := "集团母公司有限公司"

	// Cycle / repeated names never loop forever.
	loop := map[string][]registryRow{
		"invest:" + root:  {{Name: "甲甲甲甲有限公司"}},
		"invest:甲甲甲甲有限公司": {{Name: root}, {Name: "乙乙乙乙有限公司"}},
		"invest:乙乙乙乙有限公司": {{Name: "甲甲甲甲有限公司"}},
	}
	var calls []string
	res := expandRegistry(context.Background(), fakeFetch(&calls, loop), newFakeStore(), 1, root, []string{"invest"}, RegistryExpandInput{MaxDepth: 4})
	if len(calls) != 3 || res.Truncated {
		t.Fatalf("cycle handling: calls=%v res=%+v", calls, res)
	}

	// Request cap.
	calls = nil
	res = expandRegistry(context.Background(), fakeFetch(&calls, loop), newFakeStore(), 1, root, []string{"invest"}, RegistryExpandInput{MaxDepth: 4, MaxRequests: 1})
	if len(calls) != 1 || !res.Truncated || len(res.Warnings) == 0 {
		t.Fatalf("request cap: calls=%v res=%+v", calls, res)
	}

	// Company cap.
	wide := map[string][]registryRow{"invest:" + root: {}}
	for _, n := range []string{"一一一一有限公司", "二二二二有限公司", "三三三三有限公司", "四四四四有限公司"} {
		wide["invest:"+root] = append(wide["invest:"+root], registryRow{Name: n})
	}
	calls = nil
	st := newFakeStore()
	res = expandRegistry(context.Background(), fakeFetch(&calls, wide), st, 1, root, []string{"invest"}, RegistryExpandInput{MaxDepth: 1, MaxCompanies: 3})
	if !res.Truncated || len(st.links) != 2 { // root + 2 more reaches the cap of 3
		t.Fatalf("company cap: links=%v res=%+v", st.links, res)
	}

	// Consecutive upstream errors abort early instead of burning quota.
	calls = nil
	failing := func(ctx context.Context, rel, name string) ([]registryRow, error) {
		calls = append(calls, name)
		return nil, errors.New("HTTP 401")
	}
	res = expandRegistry(context.Background(), failing, newFakeStore(), 1, root, []string{"invest", "branch"}, RegistryExpandInput{MaxDepth: 3})
	if len(calls) != 2 { // only two types exist for the root; nothing to expand further
		t.Fatalf("calls=%v", calls)
	}
	if len(res.Warnings) == 0 {
		t.Fatal("expected a warning for upstream errors")
	}
	calls = nil
	many := map[string][]registryRow{"invest:" + root: {{Name: "一一一一有限公司"}, {Name: "二二二二有限公司"}, {Name: "三三三三有限公司"}, {Name: "四四四四有限公司"}}}
	flaky := func(ctx context.Context, rel, name string) ([]registryRow, error) {
		calls = append(calls, name)
		if name == root {
			return many["invest:"+root], nil
		}
		return nil, errors.New("HTTP 429")
	}
	res = expandRegistry(context.Background(), flaky, newFakeStore(), 1, root, []string{"invest"}, RegistryExpandInput{MaxDepth: 2})
	if len(calls) != 1+registryAbortAfterError || !res.Truncated {
		t.Fatalf("abort after consecutive errors: calls=%v res=%+v", calls, res)
	}

	// A single failing store write skips only that company.
	st = newFakeStore()
	st.failFor["二二二二有限公司"] = true
	res = expandRegistry(context.Background(), fakeFetch(&calls, wide), st, 1, root, []string{"invest"}, RegistryExpandInput{MaxDepth: 1})
	if res.Skipped != 1 || len(st.links) != 3 {
		t.Fatalf("store failure isolation: links=%v res=%+v", st.links, res)
	}
}
