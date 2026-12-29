package service

import (
	"strings"
	"sync"
	"testing"

	"vesperlens/internal/model"
	"vesperlens/internal/testutil"

	"gorm.io/gorm"
)

func newEnterpriseTestSvc(t *testing.T) (*EnterpriseService, *gorm.DB) {
	t.Helper()
	db := testutil.NewDB(t)
	return NewEnterpriseService(db, nil, nil, nil), db
}

func mustEnterprise(t *testing.T, s *EnterpriseService, name string) *model.Enterprise {
	t.Helper()
	e, err := s.CreateEnterprise(nil, EnterpriseInput{Name: name})
	if err != nil {
		t.Fatalf("create enterprise %q: %v", name, err)
	}
	return e
}

func TestCreateEnterpriseRejectsBlankAndDuplicate(t *testing.T) {
	s, _ := newEnterpriseTestSvc(t)
	if _, err := s.CreateEnterprise(nil, EnterpriseInput{Name: "   "}); err == nil {
		t.Fatal("blank name must be rejected")
	}
	e := mustEnterprise(t, s, "示例集团有限公司")
	if e.Status != "存续" || e.Source != "manual" {
		t.Fatalf("defaults not applied: status=%q source=%q", e.Status, e.Source)
	}
	if _, err := s.CreateEnterprise(nil, EnterpriseInput{Name: "示例集团有限公司"}); err == nil {
		t.Fatal("duplicate name must be rejected")
	}
}

func TestCreateEnterpriseLinksOrphanICPRecords(t *testing.T) {
	s, db := newEnterpriseTestSvc(t)
	if err := db.Create(&model.ICPRecord{CompanyName: "孤儿科技有限公司", Domain: "orphan.example.com", Source: "manual"}).Error; err != nil {
		t.Fatal(err)
	}
	e := mustEnterprise(t, s, "孤儿科技有限公司")
	var rec model.ICPRecord
	if err := db.Where("domain = ?", "orphan.example.com").First(&rec).Error; err != nil {
		t.Fatal(err)
	}
	if rec.EnterpriseID == nil || *rec.EnterpriseID != e.ID {
		t.Fatalf("orphan ICP record was not linked: %+v", rec.EnterpriseID)
	}
}

func TestCreateRelationRejectsSelfAndCycles(t *testing.T) {
	s, _ := newEnterpriseTestSvc(t)
	a, b, c := mustEnterprise(t, s, "A集团"), mustEnterprise(t, s, "B公司"), mustEnterprise(t, s, "C公司")

	if _, err := s.CreateRelation(a.ID, a.ID, "investment", 10, "", "", ""); err == nil {
		t.Fatal("self relation must be rejected")
	}
	if _, err := s.CreateRelation(a.ID, b.ID, "investment", 60, "", "", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateRelation(b.ID, c.ID, "investment", 40, "", "", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateRelation(c.ID, a.ID, "investment", 10, "", "", ""); err == nil || !strings.Contains(err.Error(), "环") {
		t.Fatalf("transitive cycle C→A must be rejected, got %v", err)
	}
	if _, err := s.CreateRelation(b.ID, a.ID, "investment", 10, "", "", ""); err == nil {
		t.Fatal("direct reverse edge must be rejected")
	}
	if _, err := s.CreateRelation(9999, a.ID, "investment", 10, "", "", ""); err == nil {
		t.Fatal("missing parent must be rejected")
	}
}

func TestCreateRelationUpsertsAndNormalizesInput(t *testing.T) {
	s, db := newEnterpriseTestSvc(t)
	a, b := mustEnterprise(t, s, "上游公司"), mustEnterprise(t, s, "下游公司")

	r1, err := s.CreateRelation(a.ID, b.ID, "weird-type", 150, "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	if r1.RelationType != "investment" || r1.HoldingRatio != 100 || r1.Source != "manual" {
		t.Fatalf("input not normalized: %+v", r1)
	}
	r2, err := s.CreateRelation(a.ID, b.ID, "branch", 30, "", "改为分支", "")
	if err != nil {
		t.Fatal(err)
	}
	if r2.ID != r1.ID || r2.RelationType != "branch" || r2.HoldingRatio != 30 {
		t.Fatalf("second call must update the same edge: %+v", r2)
	}
	var cnt int64
	db.Model(&model.EnterpriseRelation{}).Count(&cnt)
	if cnt != 1 {
		t.Fatalf("expected exactly one edge, got %d", cnt)
	}
}

// Two requests creating opposite edges at the same time must never both succeed, otherwise the
// graph would contain a cycle that breaks every traversal.
func TestCreateRelationConcurrentOppositeEdgesNeverFormCycle(t *testing.T) {
	s, db := newEnterpriseTestSvc(t)
	a, b := mustEnterprise(t, s, "并发甲"), mustEnterprise(t, s, "并发乙")

	var wg sync.WaitGroup
	results := make([]error, 2)
	pairs := [][2]uint{{a.ID, b.ID}, {b.ID, a.ID}}
	for i := range pairs {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, results[i] = s.CreateRelation(pairs[i][0], pairs[i][1], "investment", 50, "", "", "")
		}(i)
	}
	wg.Wait()

	ok := 0
	for _, err := range results {
		if err == nil {
			ok++
		}
	}
	var cnt int64
	db.Model(&model.EnterpriseRelation{}).Count(&cnt)
	if ok != 1 || cnt != 1 {
		t.Fatalf("exactly one opposite edge must win: successes=%d edges=%d errs=%v", ok, cnt, results)
	}
}

func TestGetEquityGraphDirectionsDepthAndRatio(t *testing.T) {
	s, _ := newEnterpriseTestSvc(t)
	g := mustEnterprise(t, s, "祖父集团")
	p := mustEnterprise(t, s, "父公司")
	m := mustEnterprise(t, s, "中心公司")
	c1 := mustEnterprise(t, s, "子公司一")
	c2 := mustEnterprise(t, s, "子公司二")
	gc := mustEnterprise(t, s, "孙公司")
	for _, r := range []struct {
		p, c  uint
		ratio float64
	}{{g.ID, p.ID, 100}, {p.ID, m.ID, 80}, {m.ID, c1.ID, 51}, {m.ID, c2.ID, 5}, {c1.ID, gc.ID, 100}} {
		if _, err := s.CreateRelation(r.p, r.c, "investment", r.ratio, "", "", ""); err != nil {
			t.Fatal(err)
		}
	}

	depths := func(resp *EquityGraphResponse) map[string]int {
		out := map[string]int{}
		for _, n := range resp.Nodes {
			out[n.Name] = n.Depth
		}
		return out
	}

	both, err := s.GetEquityGraph(m.ID, 5, 0, "both")
	if err != nil {
		t.Fatal(err)
	}
	d := depths(both)
	want := map[string]int{"祖父集团": -2, "父公司": -1, "中心公司": 0, "子公司一": 1, "子公司二": 1, "孙公司": 2}
	if len(d) != len(want) {
		t.Fatalf("both: got %v", d)
	}
	for k, v := range want {
		if d[k] != v {
			t.Fatalf("both: %s depth=%d want %d (%v)", k, d[k], v, d)
		}
	}
	if len(both.Edges) != 5 {
		t.Fatalf("both: expected 5 edges, got %d", len(both.Edges))
	}

	up, _ := s.GetEquityGraph(m.ID, 5, 0, "up")
	if len(up.Nodes) != 3 {
		t.Fatalf("up: expected 3 nodes, got %d", len(up.Nodes))
	}
	down, _ := s.GetEquityGraph(m.ID, 1, 0, "down")
	if dd := depths(down); len(dd) != 3 {
		t.Fatalf("down depth 1 expected center + 2 children, got %v", dd)
	}
	if _, has := depths(down)["孙公司"]; has {
		t.Fatal("down with maxDepth=1 must not include grandchildren")
	}

	filtered, _ := s.GetEquityGraph(m.ID, 5, 50, "down")
	if _, has := depths(filtered)["子公司二"]; has {
		t.Fatal("5% holding must be filtered out by minRatio=50")
	}
	if _, err := s.GetEquityGraph(99999, 2, 0, "both"); err == nil {
		t.Fatal("unknown root must error")
	}
}

func TestDeleteEnterpriseCleansRelationsAndUnlinksICP(t *testing.T) {
	s, db := newEnterpriseTestSvc(t)
	a, b, c := mustEnterprise(t, s, "删除上游"), mustEnterprise(t, s, "删除中间"), mustEnterprise(t, s, "删除下游")
	_, _ = s.CreateRelation(a.ID, b.ID, "investment", 50, "", "", "")
	_, _ = s.CreateRelation(b.ID, c.ID, "investment", 50, "", "", "")
	bid := b.ID
	db.Create(&model.ICPRecord{CompanyName: "删除中间", Domain: "mid.example.com", EnterpriseID: &bid, Source: "manual"})
	db.Create(&model.EnterpriseAsset{EnterpriseID: b.ID, IP: "1.1.1.1"})

	if err := s.DeleteEnterprise(b.ID); err != nil {
		t.Fatal(err)
	}
	var rels, assets int64
	db.Model(&model.EnterpriseRelation{}).Count(&rels)
	db.Model(&model.EnterpriseAsset{}).Count(&assets)
	if rels != 0 || assets != 0 {
		t.Fatalf("relations=%d assets=%d must be cleaned", rels, assets)
	}
	var icp model.ICPRecord
	if err := db.Where("domain = ?", "mid.example.com").First(&icp).Error; err != nil {
		t.Fatal("ICP record itself must survive deletion")
	}
	if icp.EnterpriseID != nil {
		t.Fatal("ICP record must be unlinked, not left dangling")
	}
	if err := s.DeleteEnterprise(b.ID); err == nil {
		t.Fatal("deleting twice must error")
	}
}

func TestImportTemplateRoundTrip(t *testing.T) {
	s, db := newEnterpriseTestSvc(t)
	data, err := s.BuildImportTemplateXLSX()
	if err != nil {
		t.Fatal(err)
	}
	res, err := s.ImportSpreadsheet(nil, "template.xlsx", data)
	if err != nil {
		t.Fatal(err)
	}
	if res.EnterprisesCreated < 2 || res.RelationsCreated < 1 || len(res.SheetsProcessed) < 2 {
		t.Fatalf("unexpected import result: %+v", res)
	}
	var ents, rels int64
	db.Model(&model.Enterprise{}).Count(&ents)
	db.Model(&model.EnterpriseRelation{}).Count(&rels)
	if ents != int64(res.EnterprisesCreated) || rels != int64(res.RelationsCreated) {
		t.Fatalf("result/db mismatch: %+v ents=%d rels=%d", res, ents, rels)
	}

	again, err := s.ImportSpreadsheet(nil, "template.xlsx", data)
	if err != nil {
		t.Fatal(err)
	}
	if again.EnterprisesCreated != 0 || again.RelationsCreated != 0 {
		t.Fatalf("re-import must be idempotent: %+v", again)
	}
	var ents2, rels2 int64
	db.Model(&model.Enterprise{}).Count(&ents2)
	db.Model(&model.EnterpriseRelation{}).Count(&rels2)
	if ents2 != ents || rels2 != rels {
		t.Fatalf("re-import changed row counts: %d→%d, %d→%d", ents, ents2, rels, rels2)
	}
}
