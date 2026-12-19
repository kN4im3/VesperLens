package provider

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
)

type Registry struct {
	providers map[string]Provider
	order     []string
}

func NewRegistry() *Registry {
	r := &Registry{
		providers: make(map[string]Provider),
	}
	r.Register(NewQuakeProvider())
	r.Register(NewZoomEyeProvider())
	r.Register(NewFOFAProvider())
	return r
}

func (r *Registry) Register(p Provider) {
	name := strings.ToLower(p.Name())
	if _, exists := r.providers[name]; !exists {
		r.order = append(r.order, name)
	}
	r.providers[name] = p
}

func (r *Registry) Get(name string) (Provider, bool) {
	p, ok := r.providers[strings.ToLower(name)]
	return p, ok
}

func (r *Registry) Names() []string {
	cp := make([]string, len(r.order))
	copy(cp, r.order)
	return cp
}

// MergeAndDeduplicate merges normalized assets from multiple providers, deduplicating by ip:port:domain.
func MergeAndDeduplicate(results []*ProviderSearchResult) []Asset {
	index := make(map[string]int)
	merged := make([]Asset, 0)

	for _, res := range results {
		if res == nil {
			continue
		}
		for _, a := range res.Assets {
			key := dedupKey(a)
			if idx, exists := index[key]; exists {
				mergeAssetInto(&merged[idx], a)
			} else {
				index[key] = len(merged)
				merged = append(merged, a)
			}
		}
	}

	return merged
}

// MergeAndDeduplicateInterleaved merges normalized assets from multiple providers
// by interleaving rank-by-rank (engine0[0], engine1[0], engine0[1], engine1[1], ...),
// deduplicating by ip:port:domain so early pages fairly represent all selected engines.
func MergeAndDeduplicateInterleaved(results []*ProviderSearchResult) []Asset {
	maxLen := 0
	for _, res := range results {
		if res != nil && len(res.Assets) > maxLen {
			maxLen = len(res.Assets)
		}
	}
	index := make(map[string]int)
	merged := make([]Asset, 0)

	for rank := 0; rank < maxLen; rank++ {
		for _, res := range results {
			if res == nil || rank >= len(res.Assets) {
				continue
			}
			a := res.Assets[rank]
			key := dedupKey(a)
			if idx, exists := index[key]; exists {
				mergeAssetInto(&merged[idx], a)
			} else {
				index[key] = len(merged)
				merged = append(merged, a)
			}
		}
	}

	return merged
}

func mergeAssetInto(existing *Asset, a Asset) {
	existing.Sources = appendUnique(existing.Sources, a.Sources...)
	existing.Components = appendUnique(existing.Components, a.Components...)
	if existing.Title == "" {
		existing.Title = a.Title
	}
	if existing.Domain == "" {
		existing.Domain = a.Domain
	}
	if existing.URL == "" {
		existing.URL = a.URL
	}
	if existing.Service == "" {
		existing.Service = a.Service
	}
	if existing.Product == "" {
		existing.Product = a.Product
	}
	if existing.Version == "" {
		existing.Version = a.Version
	}
	if existing.OS == "" {
		existing.OS = a.OS
	}
	if existing.Banner == "" {
		existing.Banner = a.Banner
	}
	if existing.Headers == "" {
		existing.Headers = a.Headers
	}
	if existing.SSL == "" {
		existing.SSL = a.SSL
	}
	if existing.ICP == "" {
		existing.ICP = a.ICP
	}
	if existing.Country == "" {
		existing.Country = a.Country
	}
	if existing.Province == "" {
		existing.Province = a.Province
	}
	if existing.City == "" {
		existing.City = a.City
	}
	if existing.ISP == "" {
		existing.ISP = a.ISP
	}
	if existing.ASN == "" {
		existing.ASN = a.ASN
	}
	if existing.Org == "" {
		existing.Org = a.Org
	}
	if existing.StatusCode == 0 {
		existing.StatusCode = a.StatusCode
	}
	// Preserve merged raw data keyed by source
	if existing.RawData != nil && a.RawData != nil {
		if _, wrapped := existing.RawData["_merged_sources"]; !wrapped {
			prevSrc := "primary"
			if len(existing.Sources) > 0 {
				prevSrc = existing.Sources[0]
			}
			existing.RawData = map[string]any{
				"_merged_sources": true,
				prevSrc:           existing.RawData,
			}
		}
		for _, src := range a.Sources {
			existing.RawData[src] = a.RawData
		}
	}
}

func dedupKey(a Asset) string {
	host := strings.ToLower(strings.TrimSpace(a.Domain))
	return fmt.Sprintf("%s:%d:%s", strings.TrimSpace(a.IP), a.Port, host)
}

func appendUnique(dst []string, items ...string) []string {
	seen := make(map[string]struct{}, len(dst))
	for _, v := range dst {
		seen[v] = struct{}{}
	}
	for _, it := range items {
		it = strings.TrimSpace(it)
		if it == "" {
			continue
		}
		if _, ok := seen[it]; !ok {
			seen[it] = struct{}{}
			dst = append(dst, it)
		}
	}
	return dst
}

func ComputeFacets(assets []Asset) Facets {
	countries := make(map[string]int64)
	ports := make(map[string]int64)
	services := make(map[string]int64)
	products := make(map[string]int64)

	for _, a := range assets {
		if a.Country != "" {
			countries[a.Country]++
		}
		if a.Port > 0 {
			ports[strconv.Itoa(a.Port)]++
		}
		if a.Service != "" {
			services[strings.ToLower(a.Service)]++
		}
		if a.Product != "" {
			products[a.Product]++
		}
	}

	return Facets{
		Countries: topBuckets(countries, 10),
		Ports:     topBuckets(ports, 10),
		Services:  topBuckets(services, 10),
		Products:  topBuckets(products, 10),
	}
}

func topBuckets(m map[string]int64, limit int) []FacetBucket {
	out := make([]FacetBucket, 0, len(m))
	for k, v := range m {
		out = append(out, FacetBucket{Key: k, Count: v})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count == out[j].Count {
			return out[i].Key < out[j].Key
		}
		return out[i].Count > out[j].Count
	})
	if len(out) > limit {
		out = out[:limit]
	}
	return out
}
