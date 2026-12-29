package testutil

import (
	"testing"

	"vesperlens/internal/model"
)

func TestNewDBIsolatedAndMigrated(t *testing.T) {
	a := NewDB(t)
	b := NewDB(t)
	if err := a.Create(&model.Enterprise{Name: "A 公司"}).Error; err != nil {
		t.Fatalf("insert into A: %v", err)
	}
	var cntA, cntB int64
	a.Model(&model.Enterprise{}).Count(&cntA)
	b.Model(&model.Enterprise{}).Count(&cntB)
	if cntA != 1 || cntB != 0 {
		t.Fatalf("schemas are not isolated: A=%d B=%d", cntA, cntB)
	}
}
