package config

import (
	"reflect"
	"testing"
)

func TestLoadTrustedProxies(t *testing.T) {
	t.Setenv("CYBERLENS_DATA_DIR", t.TempDir())
	t.Setenv("CYBERLENS_TRUSTED_PROXIES", "")

	cfg := Load()
	if len(cfg.TrustedProxies) != 0 {
		t.Fatalf("expected empty TrustedProxies by default, got %v", cfg.TrustedProxies)
	}

	t.Setenv("CYBERLENS_TRUSTED_PROXIES", "127.0.0.1, ::1, , 172.16.0.0/12")
	cfg = Load()
	want := []string{"127.0.0.1", "::1", "172.16.0.0/12"}
	if !reflect.DeepEqual(cfg.TrustedProxies, want) {
		t.Fatalf("TrustedProxies = %v, want %v", cfg.TrustedProxies, want)
	}
}
