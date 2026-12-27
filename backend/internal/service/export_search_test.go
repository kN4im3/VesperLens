package service

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"

	"vesperlens/internal/config"
	"vesperlens/internal/provider"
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

func TestMultiEngineSearchPaginationExactPageSize(t *testing.T) {
	reg := provider.NewRegistry()
	svc := NewSearchService(nil, reg, nil, nil)

	// Guard: loadPool must safely return (nil, false) when db is nil
	if pool, ok := svc.loadPool("nonexistent"); ok || pool != nil {
		t.Fatalf("expected loadPool with nil db to return (nil, false), got (%v, %v)", pool, ok)
	}

	// Build 2 mock datasets:
	// - quake: 8 unique + 2 overlapping = 10 total
	// - fofa:  5 unique + 2 overlapping = 7 total
	// Combined unique total = 8 + 5 + 2 = 15 items!
	// Wait: prompt/plan says 8 & 7 unique + 2 overlap OR exact total 15;
	// let's make quake: 6 unique + 2 overlap = 8 items, fofa: 7 unique + 2 overlap = 9 items => total unique = 6 + 7 + 2 = 15!
	quakeItems := make([]provider.Asset, 0, 8)
	quakeItems = append(quakeItems,
		provider.Asset{IP: "10.0.0.1", Port: 443, Domain: "dup1.example", Sources: []string{"quake"}},
		provider.Asset{IP: "10.0.0.2", Port: 443, Domain: "dup2.example", Sources: []string{"quake"}},
	)
	for i := 1; i <= 6; i++ {
		quakeItems = append(quakeItems, provider.Asset{
			IP:      fmt.Sprintf("10.1.0.%d", i),
			Port:    80,
			Domain:  fmt.Sprintf("q%d.example", i),
			Sources: []string{"quake"},
		})
	}
	fofaItems := make([]provider.Asset, 0, 9)
	fofaItems = append(fofaItems,
		provider.Asset{IP: "10.0.0.1", Port: 443, Domain: "dup1.example", Sources: []string{"fofa"}},
		provider.Asset{IP: "10.0.0.2", Port: 443, Domain: "dup2.example", Sources: []string{"fofa"}},
	)
	for i := 1; i <= 7; i++ {
		fofaItems = append(fofaItems, provider.Asset{
			IP:      fmt.Sprintf("10.2.0.%d", i),
			Port:    80,
			Domain:  fmt.Sprintf("f%d.example", i),
			Sources: []string{"fofa"},
		})
	}

	datasets := map[string][]provider.Asset{
		"quake": quakeItems,
		"fofa":  fofaItems,
	}

	var mu sync.Mutex
	cachedFrontier := map[string]int{}
	upstreamFetches := map[string]int{}

	svc.fetchPoolFn = func(ctx context.Context, opts PoolFetchOptions) (*PoolFetchResult, error) {
		mu.Lock()
		defer mu.Unlock()
		all := datasets[opts.ProviderName]
		end := opts.Offset + opts.Limit
		if end > len(all) {
			end = len(all)
		}
		prev := cachedFrontier[opts.ProviderName]
		fromCache := end <= prev && !opts.ForceRefresh
		fetchedNew := 0
		if !fromCache {
			upstreamFetches[opts.ProviderName]++
			if end > prev {
				fetchedNew = end - prev
				cachedFrontier[opts.ProviderName] = end
			}
		}
		start := opts.Offset
		if start > len(all) {
			start = len(all)
		}
		slice := make([]provider.Asset, end-start)
		copy(slice, all[start:end])
		return &PoolFetchResult{
			Result: &provider.ProviderSearchResult{
				Provider:  opts.ProviderName,
				QueryUsed: opts.Query,
				Total:     int64(len(all)),
				Assets:    slice,
				Facets:    provider.ComputeFacets(slice),
			},
			FromCache:   fromCache,
			CachedCount: cachedFrontier[opts.ProviderName],
			FetchedNew:  fetchedNew,
		}, nil
	}

	// Page 1: page_size=10 must return strictly 10 items
	p1, err := svc.Search(context.Background(), nil, SearchRequest{
		Mode:      "aggregate",
		Providers: []string{"quake", "fofa"},
		Query:     `domain="example"`,
		Page:      1,
		PageSize:  10,
	})
	if err != nil {
		t.Fatalf("page 1 search failed: %v", err)
	}
	if len(p1.Assets) != 10 {
		t.Fatalf("expected page 1 to return strictly 10 assets, got %d", len(p1.Assets))
	}
	if p1.Total != 15 {
		t.Fatalf("expected exact deduplicated total 15 on page 1 (both engines exhausted), got %d", p1.Total)
	}

	// Page 2: page_size=10 must return remaining 5 items with 0 duplicates and reuse cache!
	p2, err := svc.Search(context.Background(), nil, SearchRequest{
		Mode:      "aggregate",
		Providers: []string{"quake", "fofa"},
		Query:     `domain="example"`,
		Page:      2,
		PageSize:  10,
	})
	if err != nil {
		t.Fatalf("page 2 search failed: %v", err)
	}
	if len(p2.Assets) != 5 {
		t.Fatalf("expected page 2 to return 5 remaining assets, got %d", len(p2.Assets))
	}
	if p2.Total != 15 {
		t.Fatalf("expected exact deduplicated total 15 on page 2, got %d", p2.Total)
	}
	if !p2.FromCache {
		t.Fatalf("expected page 2 to reuse cached prefix pool (FromCache=true), got false")
	}
	if upstreamFetches["quake"] != 1 || upstreamFetches["fofa"] != 1 {
		t.Fatalf("expected zero extra upstream fetches on page 2, got %+v", upstreamFetches)
	}

	seen := make(map[string]bool)
	for _, a := range append(p1.Assets, p2.Assets...) {
		key := fmt.Sprintf("%s:%d:%s", a.IP, a.Port, a.Domain)
		if seen[key] {
			t.Fatalf("duplicate asset across page 1 and page 2: %s", key)
		}
		seen[key] = true
	}
	if len(seen) != 15 {
		t.Fatalf("expected 15 unique assets across pages 1 and 2, got %d", len(seen))
	}
}

func TestMultiEngineSearchPaginationBeyond500Contiguous(t *testing.T) {
	reg := provider.NewRegistry()
	svc := NewSearchService(nil, reg, nil, nil)

	// 2 disjoint engines, 400 items each (800 unique total)
	makeItems := func(prefix, src string, n int) []provider.Asset {
		out := make([]provider.Asset, 0, n)
		for i := 0; i < n; i++ {
			out = append(out, provider.Asset{
				IP:      fmt.Sprintf("%s.%d.%d", prefix, i/250, i%250),
				Port:    443,
				Domain:  fmt.Sprintf("%s-%d.example", src, i),
				Sources: []string{src},
			})
		}
		return out
	}
	datasets := map[string][]provider.Asset{
		"quake": makeItems("10.1", "quake", 400),
		"fofa":  makeItems("10.2", "fofa", 400),
	}

	svc.fetchPoolFn = func(ctx context.Context, opts PoolFetchOptions) (*PoolFetchResult, error) {
		all := datasets[opts.ProviderName]
		start := opts.Offset
		if start > len(all) {
			start = len(all)
		}
		end := opts.Offset + opts.Limit
		if end > len(all) {
			end = len(all)
		}
		slice := make([]provider.Asset, end-start)
		copy(slice, all[start:end])
		return &PoolFetchResult{
			Result: &provider.ProviderSearchResult{
				Provider:  opts.ProviderName,
				QueryUsed: opts.Query,
				Total:     int64(len(all)),
				Assets:    slice,
				Facets:    provider.ComputeFacets(slice),
			},
			FromCache:   false,
			CachedCount: end,
			FetchedNew:  end - start,
		}, nil
	}

	p10, err := svc.Search(context.Background(), nil, SearchRequest{
		Mode:      "aggregate",
		Providers: []string{"quake", "fofa"},
		Query:     `domain="example"`,
		Page:      10,
		PageSize:  50,
	})
	if err != nil {
		t.Fatalf("page 10 search failed: %v", err)
	}
	if len(p10.Assets) != 50 {
		t.Fatalf("expected 50 assets on page 10, got %d", len(p10.Assets))
	}
	if p10.BrowsableLimit != 1000 {
		t.Fatalf("expected BrowsableLimit=1000, got %d", p10.BrowsableLimit)
	}

	p11, err := svc.Search(context.Background(), nil, SearchRequest{
		Mode:      "aggregate",
		Providers: []string{"quake", "fofa"},
		Query:     `domain="example"`,
		Page:      11,
		PageSize:  50,
	})
	if err != nil {
		t.Fatalf("page 11 search failed: %v", err)
	}
	if len(p11.Assets) != 50 {
		t.Fatalf("expected 50 assets on page 11, got %d", len(p11.Assets))
	}

	// Verify exact contiguous interleaved ranges:
	// Page 10 (offsets 450..499) -> quake-225..249 & fofa-225..249
	// Page 11 (offsets 500..549) -> quake-250..274 & fofa-250..274
	if p10.Assets[0].Domain != "quake-225.example" || p10.Assets[49].Domain != "fofa-249.example" {
		t.Fatalf("unexpected page 10 boundaries: first=%s last=%s", p10.Assets[0].Domain, p10.Assets[49].Domain)
	}
	if p11.Assets[0].Domain != "quake-250.example" || p11.Assets[49].Domain != "fofa-274.example" {
		t.Fatalf("unexpected page 11 boundaries (skipped rows?): first=%s last=%s", p11.Assets[0].Domain, p11.Assets[49].Domain)
	}

	seen := make(map[string]bool)
	for _, a := range append(p10.Assets, p11.Assets...) {
		if seen[a.Domain] {
			t.Fatalf("duplicate domain across page 10 and page 11: %s", a.Domain)
		}
		seen[a.Domain] = true
	}

	// Exceeding aggregateMaxWindow (1000) must return an explicit error
	if _, err := svc.Search(context.Background(), nil, SearchRequest{
		Mode:      "aggregate",
		Providers: []string{"quake", "fofa"},
		Query:     `domain="example"`,
		Page:      11,
		PageSize:  100,
	}); err == nil {
		t.Fatal("expected error when needEnd exceeds 1000 aggregate window")
	}
}

func TestMultiEngineSearchPaginationHeavyOverlapAndCap(t *testing.T) {
	reg := provider.NewRegistry()

	// Case 1: 2 engines returning identical 600 ordered assets; page 5 with page_size=100 (needEnd=500)
	// must return a full 100 items (not stop early after 4 rounds).
	svc := NewSearchService(nil, reg, nil, nil)
	makeShared := func(src string, n int) []provider.Asset {
		out := make([]provider.Asset, 0, n)
		for i := 0; i < n; i++ {
			out = append(out, provider.Asset{
				IP:      fmt.Sprintf("192.0.%d.%d", i/250, i%250),
				Port:    80,
				Domain:  fmt.Sprintf("shared-%d.example", i),
				Sources: []string{src},
			})
		}
		return out
	}
	sharedData := map[string][]provider.Asset{
		"quake": makeShared("quake", 600),
		"fofa":  makeShared("fofa", 600),
	}
	svc.fetchPoolFn = func(ctx context.Context, opts PoolFetchOptions) (*PoolFetchResult, error) {
		all := sharedData[opts.ProviderName]
		end := opts.Offset + opts.Limit
		if end > len(all) {
			end = len(all)
		}
		start := opts.Offset
		if start > len(all) {
			start = len(all)
		}
		slice := make([]provider.Asset, end-start)
		copy(slice, all[start:end])
		return &PoolFetchResult{
			Result: &provider.ProviderSearchResult{
				Provider:  opts.ProviderName,
				QueryUsed: opts.Query,
				Total:     int64(len(all)),
				Assets:    slice,
				Facets:    provider.ComputeFacets(slice),
			},
			CachedCount: end,
			FetchedNew:  end - start,
		}, nil
	}

	p5, err := svc.Search(context.Background(), nil, SearchRequest{
		Mode:      "aggregate",
		Providers: []string{"quake", "fofa"},
		Query:     `domain="example"`,
		Page:      5,
		PageSize:  100,
	})
	if err != nil {
		t.Fatalf("heavy-overlap page 5 search failed: %v", err)
	}
	if len(p5.Assets) != 100 {
		t.Fatalf("expected full 100 assets on page 5 under heavy overlap, got %d", len(p5.Assets))
	}
	if p5.Assets[0].Domain != "shared-400.example" || p5.Assets[99].Domain != "shared-499.example" {
		t.Fatalf("unexpected page 5 slice: first=%s last=%s", p5.Assets[0].Domain, p5.Assets[99].Domain)
	}

	// Case 2: Degenerate engines returning only duplicates with Total=5000 must hit perEngineCap,
	// terminate cleanly, and emit an explicit warning.
	svcCap := NewSearchService(nil, reg, nil, nil)
	svcCap.fetchPoolFn = func(ctx context.Context, opts PoolFetchOptions) (*PoolFetchResult, error) {
		slice := make([]provider.Asset, opts.Limit)
		for i := 0; i < opts.Limit; i++ {
			slice[i] = provider.Asset{
				IP:      "203.0.113.1",
				Port:    443,
				Domain:  "only-dup.example",
				Sources: []string{opts.ProviderName},
			}
		}
		return &PoolFetchResult{
			Result: &provider.ProviderSearchResult{
				Provider:  opts.ProviderName,
				QueryUsed: opts.Query,
				Total:     5000,
				Assets:    slice,
				Facets:    provider.ComputeFacets(slice),
			},
			CachedCount: opts.Limit,
			FetchedNew:  opts.Limit,
		}, nil
	}

	capRes, err := svcCap.Search(context.Background(), nil, SearchRequest{
		Mode:      "aggregate",
		Providers: []string{"quake", "fofa"},
		Query:     `domain="example"`,
		Page:      1,
		PageSize:  10,
	})
	if err != nil {
		t.Fatalf("degenerate cap search failed: %v", err)
	}
	if len(capRes.Assets) != 1 {
		t.Fatalf("expected 1 unique asset, got %d", len(capRes.Assets))
	}
	if capRes.Total == 1 {
		t.Fatalf("expected Total NOT to be claimed exact when perEngineCap was hit, got %d", capRes.Total)
	}
	foundCapWarn := false
	for _, w := range capRes.Warnings {
		if strings.Contains(w, "上限") {
			foundCapWarn = true
			break
		}
	}
	if !foundCapWarn {
		t.Fatalf("expected explicit prefix cap warning, got warnings=%v", capRes.Warnings)
	}
}
