package config

import (
	"reflect"
	"testing"
)

func TestLoadTrustedProxies(t *testing.T) {
	t.Setenv("VESPERLENS_DATA_DIR", t.TempDir())
	t.Setenv("VESPERLENS_TRUSTED_PROXIES", "")
	t.Setenv("CYBERLENS_TRUSTED_PROXIES", "")

	cfg := Load()
	if len(cfg.TrustedProxies) != 0 {
		t.Fatalf("expected empty TrustedProxies by default, got %v", cfg.TrustedProxies)
	}

	// Primary VESPERLENS_* env var
	t.Setenv("VESPERLENS_TRUSTED_PROXIES", "127.0.0.1, ::1, , 172.16.0.0/12")
	cfg = Load()
	want := []string{"127.0.0.1", "::1", "172.16.0.0/12"}
	if !reflect.DeepEqual(cfg.TrustedProxies, want) {
		t.Fatalf("TrustedProxies = %v, want %v", cfg.TrustedProxies, want)
	}

	// Backward-compatible legacy CYBERLENS_* fallback
	t.Setenv("VESPERLENS_TRUSTED_PROXIES", "")
	t.Setenv("CYBERLENS_TRUSTED_PROXIES", "10.0.0.1, 10.0.0.2")
	cfg = Load()
	wantLegacy := []string{"10.0.0.1", "10.0.0.2"}
	if !reflect.DeepEqual(cfg.TrustedProxies, wantLegacy) {
		t.Fatalf("legacy TrustedProxies = %v, want %v", cfg.TrustedProxies, wantLegacy)
	}
}
