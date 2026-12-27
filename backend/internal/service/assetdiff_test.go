package service

import (
	"testing"

	"vesperlens/internal/provider"
)

func TestCompareAssetSnapshots(t *testing.T) {
	base := TakeAssetSnapshot(provider.Asset{
		UpdatedAt:  "2026-12-01T10:00:00Z",
		Title:      "  Portal   Home ",
		StatusCode: 200,
		Service:    "https",
		Product:    "nginx",
		Components: []string{"OpenSSL", "Nginx"},
		SSL:        "CN=example.com exp=2027-01-01",
		URL:        "https://example.com",
	})

	// Missing fields on new scan must NOT produce false positives
	partial := TakeAssetSnapshot(provider.Asset{
		UpdatedAt: "2026-12-02T10:00:00Z",
		Title:     "Portal Home",
		Service:   "https",
	})
	if changes := CompareAssetSnapshots(base, partial); len(changes) != 0 {
		t.Fatalf("expected 0 changes when new snapshot has empty fields, got %+v", changes)
	}

	// Older timestamp returned by search engine must NOT produce false positives
	stale := TakeAssetSnapshot(provider.Asset{
		UpdatedAt:  "2026-11-30T10:00:00Z",
		Title:      "Old Maintenance Page",
		StatusCode: 503,
	})
	if changes := CompareAssetSnapshots(base, stale); len(changes) != 0 {
		t.Fatalf("expected 0 changes when after.UpdatedAt < before.UpdatedAt, got %+v", changes)
	}

	// Real changes across fields should be detected accurately
	changed := TakeAssetSnapshot(provider.Asset{
		UpdatedAt:  "2026-12-03T10:00:00Z",
		Title:      "Hacked Index",
		StatusCode: 302,
		Service:    "https",
		Product:    "caddy",
		Components: []string{"nginx", "openssl", "php"},
	})
	diff := CompareAssetSnapshots(base, changed)
	if len(diff) != 4 {
		t.Fatalf("expected 4 field changes (title, status, product, components), got %d: %+v", len(diff), diff)
	}
}

func TestMergeAssetSnapshot(t *testing.T) {
	older := TakeAssetSnapshot(provider.Asset{
		UpdatedAt:  "2026-12-01T00:00:00Z",
		Title:      "Admin Panel",
		StatusCode: 200,
		SSL:        "CN=example.com",
	})
	newer := TakeAssetSnapshot(provider.Asset{
		UpdatedAt:  "2026-12-02T00:00:00Z",
		Title:      "Updated Panel",
		StatusCode: 0, // missing in this crawl
	})

	merged := MergeAssetSnapshot(older, newer)
	if merged.Title != "Updated Panel" {
		t.Fatalf("expected newer title, got %q", merged.Title)
	}
	if merged.StatusCode != 200 || merged.SSL != "CN=example.com" {
		t.Fatalf("expected missing fields to fall back to older baseline, got %+v", merged)
	}
}
