package service

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"sync"
	"time"

	"vesperlens/internal/model"
	"vesperlens/internal/provider"
)

type BatchSearchRequest struct {
	Providers   []string `json:"providers" binding:"required"` // quake, zoomeye, fofa
	Targets     []string `json:"targets" binding:"required"`   // IP, CIDR, or domain lines
	ExtraFilter string   `json:"extra_filter"`                 // optional extra condition per chunk
	PageSize    int      `json:"page_size"`
}

type BatchChunkReport struct {
	Provider   string `json:"provider"`
	ChunkIndex int    `json:"chunk_index"`
	QueryUsed  string `json:"query_used"`
	HitCount   int    `json:"hit_count"`
	Error      string `json:"error,omitempty"`
}

type BatchSearchResponse struct {
	TotalTargets int                `json:"total_targets"`
	TotalAssets  int                `json:"total_assets"`
	DurationMs   int64              `json:"duration_ms"`
	Assets       []provider.Asset   `json:"assets"`
	Facets       provider.Facets    `json:"facets"`
	Chunks       []BatchChunkReport `json:"chunks"`
	Warnings     []string           `json:"warnings,omitempty"`
}

func (s *SearchService) BatchSearch(ctx context.Context, user *model.User, req BatchSearchRequest) (*BatchSearchResponse, error) {
	started := time.Now()

	if err := s.CheckUserDailyLimit(user); err != nil {
		return nil, err
	}

	providers := s.resolveProviders(req.Providers)
	if len(providers) == 0 {
		return nil, errors.New("请至少选择一个已启用的测绘引擎")
	}

	// Clean and deduplicate target lines (max 200 targets per batch to protect credits)
	var targets []string
	seen := map[string]bool{}
	for _, raw := range req.Targets {
		t := strings.TrimSpace(raw)
		if t == "" || strings.HasPrefix(t, "#") {
			continue
		}
		if !seen[t] {
			seen[t] = true
			targets = append(targets, t)
		}
	}
	if len(targets) == 0 {
		return nil, errors.New("请至少输入一个有效的 IP / CIDR 或域名目标")
	}
	if len(targets) > 200 {
		targets = targets[:200]
	}

	pageSize := req.PageSize
	if pageSize <= 0 {
		pageSize = 50
	}
	maxPage := s.providerSvc.GetSettingInt("max_page_size", 100)
	if pageSize > maxPage {
		pageSize = maxPage
	}

	// Split targets into chunks of 10 so OR queries stay clean and within provider URL/DSL limits
	const chunkSize = 10
	var targetChunks [][]string
	for i := 0; i < len(targets); i += chunkSize {
		end := i + chunkSize
		if end > len(targets) {
			end = len(targets)
		}
		targetChunks = append(targetChunks, targets[i:end])
	}

	var (
		mu       sync.Mutex
		wg       sync.WaitGroup
		sem      = make(chan struct{}, 3) // max 3 concurrent requests to stay friendly with rate limits
		results  []*provider.ProviderSearchResult
		reports  []BatchChunkReport
		warnings []string
	)

	for _, pName := range providers {
		p, ok := s.registry.Get(pName)
		if !ok {
			continue
		}
		for idx, chunk := range targetChunks {
			query := buildBatchChunkQuery(pName, chunk, req.ExtraFilter)
			wg.Add(1)
			go func(prov provider.Provider, cIdx int, q string) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()

				res, keyLabel, err := s.providerSvc.SearchWithFailoverMeta(ctx, prov, provider.SearchParams{
					Query:    q,
					Page:     1,
					PageSize: pageSize,
					SubType:  "all",
					Latest:   true,
				})
				if err == nil && s.creditSvc != nil {
					var uid uint
					var uname string
					if user != nil {
						uid = user.ID
						uname = user.Username
					}
					s.creditSvc.Record(model.CreditLog{
						UserID:           uid,
						Username:         uname,
						SourceType:       "batch",
						Provider:         prov.Name(),
						Query:            q,
						FetchedRows:      len(res.Assets),
						EstimatedCredits: len(res.Assets),
						KeyLabel:         keyLabel,
						FromCache:        false,
					})
				}
				mu.Lock()
				defer mu.Unlock()
				if err != nil {
					warnings = append(warnings, fmt.Sprintf("[%s #%d] %v", prov.DisplayName(), cIdx+1, err))
					reports = append(reports, BatchChunkReport{
						Provider:   prov.Name(),
						ChunkIndex: cIdx + 1,
						QueryUsed:  q,
						Error:      err.Error(),
					})
					return
				}
				results = append(results, res)
				reports = append(reports, BatchChunkReport{
					Provider:   prov.Name(),
					ChunkIndex: cIdx + 1,
					QueryUsed:  q,
					HitCount:   len(res.Assets),
				})
			}(p, idx, query)
		}
	}
	wg.Wait()

	merged := provider.MergeAndDeduplicate(results)
	durationMs := time.Since(started).Milliseconds()

	s.saveHistory(
		user,
		"batch",
		providers,
		fmt.Sprintf("批量测绘 %d 个目标 (%s...)", len(targets), targets[0]),
		1,
		pageSize,
		int64(len(merged)),
		len(merged),
		false,
		durationMs,
		"success",
		strings.Join(warnings, "; "),
	)

	return &BatchSearchResponse{
		TotalTargets: len(targets),
		TotalAssets:  len(merged),
		DurationMs:   durationMs,
		Assets:       merged,
		Facets:       provider.ComputeFacets(merged),
		Chunks:       reports,
		Warnings:     warnings,
	}, nil
}

func isIPOrCIDR(s string) bool {
	if net.ParseIP(s) != nil {
		return true
	}
	_, _, err := net.ParseCIDR(s)
	return err == nil
}

func buildBatchChunkQuery(providerName string, targets []string, extra string) string {
	var clauses []string
	for _, t := range targets {
		safe := strings.ReplaceAll(t, `"`, `\"`)
		isIP := isIPOrCIDR(safe)
		switch providerName {
		case "quake":
			if isIP {
				clauses = append(clauses, fmt.Sprintf(`ip:"%s"`, safe))
			} else {
				clauses = append(clauses, fmt.Sprintf(`domain:"%s"`, safe))
			}
		case "zoomeye":
			if isIP {
				clauses = append(clauses, fmt.Sprintf(`ip="%s"`, safe))
			} else {
				clauses = append(clauses, fmt.Sprintf(`domain="%s"`, safe))
			}
		case "fofa":
			if isIP {
				clauses = append(clauses, fmt.Sprintf(`ip="%s"`, safe))
			} else {
				clauses = append(clauses, fmt.Sprintf(`domain="%s"`, safe))
			}
		}
	}

	var orJoiner, andJoiner string
	if providerName == "quake" {
		orJoiner = " OR "
		andJoiner = " AND "
	} else {
		orJoiner = " || "
		andJoiner = " && "
	}

	base := strings.Join(clauses, orJoiner)
	extra = strings.TrimSpace(extra)
	if extra != "" {
		return fmt.Sprintf("(%s)%s(%s)", base, andJoiner, extra)
	}
	return base
}
