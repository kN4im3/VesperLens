package provider

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoadFieldMappings(t *testing.T) {
	specs, err := LoadFieldMappings()
	if err != nil {
		t.Fatalf("LoadFieldMappings embedded failed: %v", err)
	}
	if len(specs) == 0 {
		t.Fatal("expected non-empty embedded field mappings")
	}

	// Verify external override via VESPERLENS_DSL_FIELDS
	tmp := filepath.Join(t.TempDir(), "fields.json")
	if err := os.WriteFile(tmp, []byte(`[{"name":"ip","label":"IP","type":"ip","platforms":{"fofa":"ip"}}]`), 0o600); err != nil {
		t.Fatalf("write temp fields.json: %v", err)
	}
	t.Setenv("VESPERLENS_DSL_FIELDS", tmp)
	override, err := LoadFieldMappings()
	if err != nil {
		t.Fatalf("LoadFieldMappings override failed: %v", err)
	}
	if len(override) != 1 || override[0].Name != "ip" {
		t.Fatalf("unexpected override result: %+v", override)
	}
}
