package service

import (
	"context"
	"strings"
	"testing"

	"cyberlens/internal/config"
	"cyberlens/internal/provider"
)

func TestResolveEngineQueryAndFormatDisplay(t *testing.T) {
	reg := provider.NewRegistry()
	quake, _ := reg.Get("quake")
	fofa, _ := reg.Get("fofa")

	sq := provider.StructuredQuery{Domain: "example.com", Port: "443"}
	perEngine := map[string]string{
		"quake": `domain:"custom.example"`,
	}

	// Per-engine override beats structured and raw query
	if got := resolveEngineQuery(quake, "fallback", sq, perEngine); got != `domain:"custom.example"` {
		t.Fatalf("expected per-engine override, got %q", got)
	}
	// Structured query beats raw query when per-engine is absent
	if got := resolveEngineQuery(fofa, "fallback", sq, perEngine); !strings.Contains(got, `domain="example.com"`) {
		t.Fatalf("expected structured translation for fofa, got %q", got)
	}
	// Fallback to raw query when neither per-engine nor structured is provided
	if got := resolveEngineQuery(fofa, `title="Admin"`, provider.StructuredQuery{}, nil); got != `title="Admin"` {
		t.Fatalf("expected raw fallback, got %q", got)
	}

	disp := formatDisplayQuery([]string{"quake", "fofa"}, "", provider.StructuredQuery{}, map[string]string{
		"quake": "port:443",
		"fofa":  `port="443"`,
	})
	if disp != `quake: port:443 | fofa: port="443"` {
		t.Fatalf("unexpected display query: %q", disp)
	}
}

func TestPrepareExportPlan(t *testing.T) {
	reg := provider.NewRegistry()
	cfg := &config.Config{DataDir: t.TempDir()}
	svc := NewExportTaskService(context.Background(), nil, cfg, reg, nil, nil)

	// Multi-engine structured ExportAll caps at maxExport and supports ip_port/urls
	spec, err := svc.prepareExportPlan(CreateExportTaskInput{
		Providers:  []string{"quake", "fofa", "quake"},
		Structured: provider.StructuredQuery{Domain: "example.com"},
		Format:     "ip_port",
		ExportAll:  true,
		CacheOnly:  true,
	}, 2000)
	if err != nil {
		t.Fatalf("prepareExportPlan multi-engine failed: %v", err)
	}
	if !spec.CacheOnly || spec.ForceLive {
		t.Fatalf("expected CacheOnly=true ForceLive=false, got CacheOnly=%v ForceLive=%v", spec.CacheOnly, spec.ForceLive)
	}
	if len(spec.Providers) != 2 || spec.Providers[0] != "quake" || spec.Providers[1] != "fofa" {
		t.Fatalf("unexpected deduplicated providers: %v", spec.Providers)
	}
	if spec.Format != "ip_port" {
		t.Fatalf("expected format ip_port, got %q", spec.Format)
	}
	if spec.TargetCount != 2000 {
		t.Fatalf("expected ExportAll target count 2000, got %d", spec.TargetCount)
	}
	if spec.Queries["quake"] == "" || spec.Queries["fofa"] == "" {
		t.Fatalf("expected queries translated for both engines: %+v", spec.Queries)
	}

	// Oversized target count is capped at maxExport
	specCapped, err := svc.prepareExportPlan(CreateExportTaskInput{
		Provider:    "zoomeye",
		Query:       `app="Nginx"`,
		Format:      "urls",
		TargetCount: 99999,
	}, 1500)
	if err != nil {
		t.Fatalf("prepareExportPlan capped failed: %v", err)
	}
	if specCapped.TargetCount != 1500 || specCapped.Format != "urls" {
		t.Fatalf("unexpected capped spec: %+v", specCapped)
	}

	// Empty query rejects cleanly
	if _, err := svc.prepareExportPlan(CreateExportTaskInput{Provider: "quake", Query: ""}, 2000); err == nil {
		t.Fatal("expected error for empty query")
	}
	// Unsupported single provider rejects cleanly
	if _, err := svc.prepareExportPlan(CreateExportTaskInput{Provider: "unknown", Query: "ip:1.1.1.1"}, 2000); err == nil {
		t.Fatal("expected error for unknown provider")
	}
}
