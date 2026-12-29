package service

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strconv"
	"strings"
	"sync"
	"time"

	"vesperlens/internal/model"
	"vesperlens/internal/provider"

	"github.com/xuri/excelize/v2"
	"gorm.io/gorm"
)

type SearchService struct {
	db          *gorm.DB
	registry    *provider.Registry
	providerSvc *ProviderService
	creditSvc   *CreditService
	poolLocks   sync.Map
	fetchPoolFn func(ctx context.Context, opts PoolFetchOptions) (*PoolFetchResult, error)
}

func (s *SearchService) fetchPoolSlice(ctx context.Context, opts PoolFetchOptions) (*PoolFetchResult, error) {
	if s.fetchPoolFn != nil {
		return s.fetchPoolFn(ctx, opts)
	}
	return s.FetchPoolSlice(ctx, opts)
}

func NewSearchService(db *gorm.DB, reg *provider.Registry, providerSvc *ProviderService, creditSvc *CreditService) *SearchService {
	return &SearchService{
		db:          db,
		registry:    reg,
		providerSvc: providerSvc,
		creditSvc:   creditSvc,
	}
}

type SearchRequest struct {
	Mode            string                   `json:"mode"`      // single | aggregate
	Providers       []string                 `json:"providers"` // e.g. ["quake"], ["zoomeye"], ["fofa"]
	Query           string                   `json:"query"`
	ProviderQueries map[string]string        `json:"provider_queries,omitempty"`
	Structured      provider.StructuredQuery `json:"structured"`
	Page            int                      `json:"page"`
	PageSize        int                      `json:"page_size"`
	ForceLive       bool                     `json:"force_live"`
	// CacheOnly serves the request from the local cache only and never calls an upstream engine (0 credits).
	CacheOnly   bool   `json:"cache_only,omitempty"`
	SubType     string `json:"sub_type"`
	QuakeLatest *bool  `json:"quake_latest"`
}

type SearchResponse struct {
	Mode             string                          `json:"mode"`
	Providers        []string                        `json:"providers"`
	Total            int64                           `json:"total"`
	MaxProviderTotal int64                           `json:"max_provider_total"`
	Page             int                             `json:"page"`
	PageSize         int                             `json:"page_size"`
	BrowsableLimit   int64                           `json:"browsable_limit,omitempty"`
	FromCache        bool                            `json:"from_cache"`
	CachedAt         *time.Time                      `json:"cached_at,omitempty"`
	CachedCount      int                             `json:"cached_count"`
	DurationMs       int64                           `json:"duration_ms"`
	Assets           []provider.Asset                `json:"assets"`
	Facets           provider.Facets                 `json:"facets"`
	ProviderSummary  []provider.ProviderSearchResult `json:"provider_summary"`
	Warnings         []string                        `json:"warnings,omitempty"`
}

func resolveEngineQuery(p provider.Provider, rawQuery string, sq provider.StructuredQuery, perEngine map[string]string) string {
	if perEngine != nil {
		if q := strings.TrimSpace(perEngine[p.Name()]); q != "" {
			return q
		}
	}
	if sq.HasStructuredFields() {
		if q := strings.TrimSpace(p.TranslateStructured(sq)); q != "" {
			return q
		}
	}
	return strings.TrimSpace(rawQuery)
}

func hasAnyProviderQuery(m map[string]string) bool {
	for _, v := range m {
		if strings.TrimSpace(v) != "" {
			return true
		}
	}
	return false
}

func formatDisplayQuery(providers []string, rawQuery string, sq provider.StructuredQuery, perEngine map[string]string) string {
	if q := strings.TrimSpace(rawQuery); q != "" {
		return q
	}
	if hasAnyProviderQuery(perEngine) {
		var parts []string
		for _, p := range providers {
			if q := strings.TrimSpace(perEngine[p]); q != "" {
				parts = append(parts, fmt.Sprintf("%s: %s", p, q))
			}
		}
		if len(parts) > 0 {
			return strings.Join(parts, " | ")
		}
	}
	if sq.HasStructuredFields() {
		b, _ := json.Marshal(sq)
		return string(b)
	}
	return ""
}

func (s *SearchService) CheckUserDailyLimit(user *model.User) error {
	if user == nil || user.DailyQueryLimit <= 0 || user.Role == model.RoleAdmin {
		return nil
	}
	now := time.Now()
	dayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	var used int64
	s.db.Model(&model.QueryHistory{}).
		Where("user_id = ? AND from_cache = ? AND status = ? AND created_at >= ?", user.ID, false, "success", dayStart).
		Count(&used)
	if int(used) >= user.DailyQueryLimit {
		return fmt.Errorf("已达到今日实时查询限额 (%d/%d 次)，请使用缓存或联系管理员调高限额", used, user.DailyQueryLimit)
	}
	return nil
}

func (s *SearchService) Search(ctx context.Context, user *model.User, req SearchRequest) (*SearchResponse, error) {
	started := time.Now()

	if req.Page < 1 {
		req.Page = 1
	}
	if req.PageSize < 1 {
		req.PageSize = 20
	}
	if req.CacheOnly {
		req.ForceLive = false
	}

	maxPageSize := s.providerSvc.GetSettingInt("max_page_size", 100)
	if user != nil && user.Role == model.RoleViewer {
		viewerMax := s.providerSvc.GetSettingInt("viewer_max_size", 20)
		if req.PageSize > viewerMax {
			req.PageSize = viewerMax
		}
		req.ForceLive = false
	} else if req.PageSize > maxPageSize {
		req.PageSize = maxPageSize
	}

	targetProviders := s.resolveProviders(req.Providers)
	if len(targetProviders) == 0 {
		return nil, errors.New("请至少选择一个已启用的测绘引擎，或前往【测绘引擎】完成 API Key 配置")
	}

	mode := req.Mode
	if mode == "" {
		if len(targetProviders) > 1 {
			mode = "aggregate"
		} else {
			mode = "single"
		}
	}

	if strings.TrimSpace(req.Query) == "" && !req.Structured.HasStructuredFields() && strings.TrimSpace(req.Structured.RawQuery) == "" && !hasAnyProviderQuery(req.ProviderQueries) {
		return nil, errors.New("请输入查询语法或至少填写一个筛选条件")
	}
	if req.Structured.RawQuery == "" {
		req.Structured.RawQuery = strings.TrimSpace(req.Query)
	}

	latest := true
	if req.QuakeLatest != nil {
		latest = *req.QuakeLatest
	}

	upstreamMax := maxPageSize
	if upstreamMax > 100 {
		upstreamMax = 100
	}
	offset := (req.Page - 1) * req.PageSize

	var (
		summaries        []provider.ProviderSearchResult
		warnings         []string
		allCached        = true
		anySuccess       = false
		totalAcross      int64
		maxProviderTotal int64
		browsableLimit   int64
		totalCachedCount int
		earliestCachedAt *time.Time
		assets           []provider.Asset
		facets           provider.Facets
	)

	if len(targetProviders) == 1 {
		fetchCap := req.PageSize
		if fetchCap < 100 {
			fetchCap = 100
		}
		name := targetProviders[0]
		p, ok := s.registry.Get(name)
		if !ok {
			warnings = append(warnings, fmt.Sprintf("未知引擎: %s", name))
		} else {
			queryStr := resolveEngineQuery(p, req.Query, req.Structured, req.ProviderQueries)
			if queryStr == "" {
				warnings = append(warnings, fmt.Sprintf("%s 查询语句为空", p.DisplayName()))
			} else {
				poolRes, err := s.fetchPoolSlice(ctx, PoolFetchOptions{
					ProviderName:        name,
					Query:               queryStr,
					SubType:             req.SubType,
					Latest:              latest,
					Offset:              offset,
					Limit:               req.PageSize,
					ForceRefresh:        req.ForceLive,
					OnlyCached:          req.CacheOnly,
					User:                user,
					SourceType:          "search",
					CheckDailyLimit:     true,
					MaxUpstreamPageSize: upstreamMax,
					MaxFetchCap:         fetchCap,
				})
				if err != nil {
					warnings = append(warnings, fmt.Sprintf("%s: %v", p.DisplayName(), err))
					summaries = append(summaries, provider.ProviderSearchResult{
						Provider:  name,
						QueryUsed: queryStr,
						Error:     err.Error(),
					})
				} else {
					res := poolRes.Result
					if poolRes.PartialError != "" {
						warnings = append(warnings, fmt.Sprintf("%s: %s", p.DisplayName(), poolRes.PartialError))
					}
					if !poolRes.FromCache {
						allCached = false
					}
					if poolRes.CachedAt != nil {
						ts := *poolRes.CachedAt
						earliestCachedAt = &ts
					}
					totalCachedCount += poolRes.CachedCount
					anySuccess = true
					totalAcross = res.Total
					maxProviderTotal = res.Total
					assets = res.Assets
					if len(assets) > req.PageSize {
						assets = assets[:req.PageSize]
					}
					facets = res.Facets
					summaries = append(summaries, provider.ProviderSearchResult{
						Provider:    res.Provider,
						QueryUsed:   res.QueryUsed,
						Total:       res.Total,
						DurationMs:  res.DurationMs,
						FromCache:   poolRes.FromCache,
						CachedAt:    poolRes.CachedAt,
						CachedCount: poolRes.CachedCount,
						FetchedNew:  poolRes.FetchedNew,
					})
				}
			}
		}
	} else {
		const aggregateMaxWindow = 1000
		const maxExpandRounds = 30
		nEng := len(targetProviders)
		needEnd := offset + req.PageSize
		if needEnd > aggregateMaxWindow {
			return nil, fmt.Errorf("多引擎聚合分页最多支持在线浏览前 %d 条去重结果，请缩小筛选条件、切换单引擎查询或使用「全量导出」", aggregateMaxWindow)
		}
		perEngineCap := roundUp10(needEnd + 100)
		if perEngineCap > aggregateMaxWindow {
			perEngineCap = aggregateMaxWindow
		}
		browsableLimit = aggregateMaxWindow

		slotPoolRes := make([]*PoolFetchResult, nEng)
		slotErr := make([]error, nEng)
		slotQuery := make([]string, nEng)
		slotExhausted := make([]bool, nEng)
		slotUsedLive := make([]bool, nEng)
		slotFetchedNew := make([]int, nEng)
		slotProviders := make([]provider.Provider, nEng)
		slotSkipReason := make([]string, nEng)

		for i, name := range targetProviders {
			p, ok := s.registry.Get(name)
			if !ok {
				slotSkipReason[i] = fmt.Sprintf("未知引擎: %s", name)
				slotExhausted[i] = true
				continue
			}
			slotProviders[i] = p
			qStr := resolveEngineQuery(p, req.Query, req.Structured, req.ProviderQueries)
			if qStr == "" {
				slotSkipReason[i] = fmt.Sprintf("%s 查询语句为空", p.DisplayName())
				slotExhausted[i] = true
				continue
			}
			slotQuery[i] = qStr
		}

		fetchSlots := func(indices []int, slotOffset, slotLimit int, forceRefresh bool) {
			capPerEngine := slotLimit
			if capPerEngine < 100 {
				capPerEngine = 100
			}
			var wg sync.WaitGroup
			for _, idx := range indices {
				wg.Add(1)
				go func(i int) {
					defer wg.Done()
					poolRes, err := s.fetchPoolSlice(ctx, PoolFetchOptions{
						ProviderName:        targetProviders[i],
						Query:               slotQuery[i],
						SubType:             req.SubType,
						Latest:              latest,
						Offset:              slotOffset,
						Limit:               slotLimit,
						ForceRefresh:        forceRefresh,
						OnlyCached:          req.CacheOnly,
						User:                user,
						SourceType:          "search",
						CheckDailyLimit:     true,
						MaxUpstreamPageSize: upstreamMax,
						MaxFetchCap:         capPerEngine,
					})
					if err != nil {
						slotErr[i] = err
						slotExhausted[i] = true
						return
					}
					slotErr[i] = nil
					slotPoolRes[i] = poolRes
					if !poolRes.FromCache {
						slotUsedLive[i] = true
					}
					slotFetchedNew[i] += poolRes.FetchedNew
					got := len(poolRes.Result.Assets)
					if got < slotLimit || poolRes.PartialError != "" || (poolRes.Result.Total > 0 && int64(slotOffset+got) >= poolRes.Result.Total) {
						slotExhausted[i] = true
					}
				}(idx)
			}
			wg.Wait()
		}

		var merged []provider.Asset
		hitPerEngineCap := false
		perEngineNeed := roundUp10((needEnd + nEng - 1) / nEng)
		if perEngineNeed > perEngineCap {
			perEngineNeed = perEngineCap
		}
		for round := 0; round < maxExpandRounds; round++ {
			var toFetch []int
			for i := 0; i < nEng; i++ {
				if slotProviders[i] == nil || slotQuery[i] == "" || slotExhausted[i] {
					continue
				}
				if slotPoolRes[i] != nil && len(slotPoolRes[i].Result.Assets) >= perEngineNeed {
					continue
				}
				toFetch = append(toFetch, i)
			}
			if len(toFetch) > 0 {
				fetchSlots(toFetch, 0, perEngineNeed, req.ForceLive && round == 0)
			}

			activeResults := make([]*provider.ProviderSearchResult, 0, nEng)
			rawFetchedSum := 0
			for i := 0; i < nEng; i++ {
				if slotPoolRes[i] != nil && slotPoolRes[i].Result != nil {
					activeResults = append(activeResults, slotPoolRes[i].Result)
					rawFetchedSum += len(slotPoolRes[i].Result.Assets)
				}
			}
			merged = provider.MergeAndDeduplicateInterleaved(activeResults)
			if len(merged) >= needEnd {
				break
			}
			expandable := 0
			for i := 0; i < nEng; i++ {
				if slotProviders[i] != nil && slotQuery[i] != "" && !slotExhausted[i] {
					expandable++
				}
			}
			if expandable == 0 {
				break
			}
			if perEngineNeed >= perEngineCap {
				hitPerEngineCap = true
				break
			}
			missing := needEnd - len(merged)
			var estRawNeeded int
			if rawFetchedSum > 0 && len(merged) > 0 && len(merged) < rawFetchedSum {
				estRawNeeded = (missing*rawFetchedSum + len(merged) - 1) / len(merged)
			} else if len(merged) == 0 {
				estRawNeeded = missing * expandable
			} else {
				estRawNeeded = missing
			}
			step := roundUp10((estRawNeeded + expandable - 1) / expandable)
			if step < 10 {
				step = 10
			}
			nextNeed := perEngineNeed + step
			if nextNeed > perEngineCap {
				nextNeed = perEngineCap
			}
			if nextNeed <= perEngineNeed {
				hitPerEngineCap = true
				break
			}
			perEngineNeed = nextNeed
			if round == maxExpandRounds-1 {
				hitPerEngineCap = true
			}
		}

		if hitPerEngineCap {
			warnings = append(warnings, fmt.Sprintf("已达多引擎单引擎前缀拉取上限（%d 条），当前去重命中 %d 条；如需更多请缩小筛选条件或使用「全量导出」", perEngineCap, len(merged)))
		}

		facets = provider.ComputeFacets(merged)
		start := offset
		if start > len(merged) {
			start = len(merged)
		}
		end := start + req.PageSize
		if end > len(merged) {
			end = len(merged)
		}
		assets = merged[start:end]

		summaries = make([]provider.ProviderSearchResult, 0, nEng)
		allSucceededExhausted := true
		anyPartialErr := false
		for i, name := range targetProviders {
			if slotSkipReason[i] != "" {
				warnings = append(warnings, slotSkipReason[i])
				continue
			}
			poolRes := slotPoolRes[i]
			if poolRes == nil || poolRes.Result == nil {
				if slotErr[i] != nil {
					warnings = append(warnings, fmt.Sprintf("%s: %v", slotProviders[i].DisplayName(), slotErr[i]))
					summaries = append(summaries, provider.ProviderSearchResult{
						Provider:  name,
						QueryUsed: slotQuery[i],
						Error:     slotErr[i].Error(),
					})
				}
				continue
			}
			res := poolRes.Result
			var partialParts []string
			if poolRes.PartialError != "" {
				partialParts = append(partialParts, poolRes.PartialError)
			}
			if slotErr[i] != nil {
				partialParts = append(partialParts, slotErr[i].Error())
			}
			partialMsg := strings.Join(partialParts, "; ")
			if partialMsg != "" {
				anyPartialErr = true
				warnings = append(warnings, fmt.Sprintf("%s: %s", slotProviders[i].DisplayName(), partialMsg))
			}
			if !slotExhausted[i] {
				allSucceededExhausted = false
			}
			if slotUsedLive[i] {
				allCached = false
			}
			if poolRes.CachedAt != nil && (earliestCachedAt == nil || poolRes.CachedAt.Before(*earliestCachedAt)) {
				ts := *poolRes.CachedAt
				earliestCachedAt = &ts
			}
			totalCachedCount += poolRes.CachedCount
			anySuccess = true
			totalAcross += res.Total
			if res.Total > maxProviderTotal {
				maxProviderTotal = res.Total
			}
			summaries = append(summaries, provider.ProviderSearchResult{
				Provider:    res.Provider,
				QueryUsed:   res.QueryUsed,
				Total:       res.Total,
				DurationMs:  res.DurationMs,
				Error:       partialMsg,
				FromCache:   !slotUsedLive[i],
				CachedAt:    poolRes.CachedAt,
				CachedCount: poolRes.CachedCount,
				FetchedNew:  slotFetchedNew[i],
			})
		}

		if anySuccess && allSucceededExhausted && !anyPartialErr && !hitPerEngineCap {
			totalAcross = int64(len(merged))
		}
	}

	durationMs := time.Since(started).Milliseconds()
	displayQuery := formatDisplayQuery(targetProviders, req.Query, req.Structured, req.ProviderQueries)

	if !anySuccess {
		errMsg := strings.Join(warnings, "; ")
		if errMsg == "" {
			errMsg = "所有测绘引擎查询均失败"
		}
		s.saveHistory(user, mode, targetProviders, displayQuery, req.Page, req.PageSize, 0, 0, false, durationMs, "error", errMsg)
		return nil, errors.New(errMsg)
	}

	if assets == nil {
		assets = make([]provider.Asset, 0)
	}
	if req.CacheOnly && len(assets) == 0 {
		warnings = append(warnings, "仅缓存模式：本地缓存中没有该查询的结果（不会调用上游引擎、不消耗积分）。请先在平台网页端执行该查询，或为 API Token 开启「允许实时查询」")
	}

	s.saveHistory(user, mode, targetProviders, displayQuery, req.Page, req.PageSize, totalAcross, len(assets), allCached, durationMs, "success", "")

	return &SearchResponse{
		Mode:             mode,
		Providers:        targetProviders,
		Total:            totalAcross,
		MaxProviderTotal: maxProviderTotal,
		Page:             req.Page,
		PageSize:         req.PageSize,
		BrowsableLimit:   browsableLimit,
		FromCache:        allCached,
		CachedAt:         earliestCachedAt,
		CachedCount:      totalCachedCount,
		DurationMs:       durationMs,
		Assets:           assets,
		Facets:           facets,
		ProviderSummary:  summaries,
		Warnings:         warnings,
	}, nil
}

func roundUp10(n int) int {
	if n <= 0 {
		return 10
	}
	return ((n + 9) / 10) * 10
}

func (s *SearchService) resolveProviders(requested []string) []string {
	var out []string
	if len(requested) > 0 {
		seen := map[string]bool{}
		for _, p := range requested {
			p = strings.ToLower(strings.TrimSpace(p))
			if _, ok := s.registry.Get(p); ok && !seen[p] {
				seen[p] = true
				out = append(out, p)
			}
		}
		return out
	}
	var enabled []model.ProviderConfig
	_ = s.db.Where("enabled = ?", true).Order("id asc").Find(&enabled).Error
	for _, pc := range enabled {
		out = append(out, pc.Name)
	}
	return out
}

func (s *SearchService) getCache(key string) (*provider.ProviderSearchResult, bool) {
	if s.db == nil {
		return nil, false
	}
	var entry model.QueryCache
	if err := s.db.Where("cache_key = ? AND expires_at > ?", key, time.Now()).First(&entry).Error; err != nil {
		return nil, false
	}
	var res provider.ProviderSearchResult
	if err := json.Unmarshal([]byte(entry.ResponseJSON), &res); err != nil {
		return nil, false
	}
	if res.CachedAt == nil {
		ts := entry.CachedAt
		if ts.IsZero() {
			ts = entry.CreatedAt
		}
		res.CachedAt = &ts
	}
	return &res, true
}

func (s *SearchService) setCache(key, providerName, query string, res *provider.ProviderSearchResult, ttl time.Duration) {
	if s.db == nil || res == nil {
		return
	}
	b, err := json.Marshal(res)
	if err != nil {
		return
	}
	now := time.Now()
	cachedAt := now
	if res.CachedAt != nil && !res.CachedAt.IsZero() {
		cachedAt = *res.CachedAt
	}
	entry := model.QueryCache{
		CacheKey:     key,
		Provider:     providerName,
		Query:        query,
		Total:        res.Total,
		FetchedCount: len(res.Assets),
		CachedAt:     cachedAt,
		ResponseJSON: string(b),
		ExpiresAt:    now.Add(ttl),
	}
	var existing model.QueryCache
	if err := s.db.Where("cache_key = ?", key).First(&existing).Error; err == nil {
		existing.Total = entry.Total
		existing.FetchedCount = entry.FetchedCount
		existing.CachedAt = entry.CachedAt
		existing.ResponseJSON = entry.ResponseJSON
		existing.ExpiresAt = entry.ExpiresAt
		_ = s.db.Save(&existing).Error
	} else {
		_ = s.db.Create(&entry).Error
	}
}

func (s *SearchService) ClearExpiredCache() int64 {
	res := s.db.Where("expires_at <= ?", time.Now()).Delete(&model.QueryCache{})
	return res.RowsAffected
}

// StartCacheCleaner periodically prunes expired query cache entries bound to ctx.
func (s *SearchService) StartCacheCleaner(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = time.Hour
	}
	go func() {
		if removed := s.ClearExpiredCache(); removed > 0 {
			log.Printf("[VesperLens Cache] cleared %d expired query cache entries", removed)
		}
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if removed := s.ClearExpiredCache(); removed > 0 {
					log.Printf("[VesperLens Cache] cleared %d expired query cache entries", removed)
				}
			}
		}
	}()
}

// SanitizeSpreadsheetCell neutralizes spreadsheet formula injection prefixes (=, +, -, @, \t, \r).
func SanitizeSpreadsheetCell(s string) string {
	if s == "" {
		return s
	}
	trimmed := strings.TrimLeft(s, " ")
	target := s
	if trimmed != "" {
		target = trimmed
	}
	switch target[0] {
	case '=', '+', '-', '@', '\t', '\r':
		return "'" + s
	}
	if s[0] == '\t' || s[0] == '\r' {
		return "'" + s
	}
	return s
}

func (s *SearchService) ClearAllCache() int64 {
	res := s.db.Where("1 = 1").Delete(&model.QueryCache{})
	return res.RowsAffected
}

func (s *SearchService) saveHistory(user *model.User, mode string, providers []string, query string, page, pageSize int, total int64, resCnt int, fromCache bool, durationMs int64, status, errMsg string) {
	if user == nil {
		return
	}
	_ = s.db.Create(&model.QueryHistory{
		UserID:     user.ID,
		Username:   user.Username,
		Mode:       mode,
		Providers:  strings.Join(providers, ","),
		Query:      query,
		Page:       page,
		PageSize:   pageSize,
		Total:      total,
		ResultCnt:  resCnt,
		FromCache:  fromCache,
		DurationMs: durationMs,
		Status:     status,
		ErrorMsg:   errMsg,
	}).Error
}

func ExportAssets(assets []provider.Asset, format string) ([]byte, string, string, error) {
	ts := time.Now().Format("20060102-150405")
	switch strings.ToLower(format) {
	case "xlsx", "excel":
		b, err := ExportAssetsXLSX(assets)
		return b, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fmt.Sprintf("vesperlens-assets-%s.xlsx", ts), err
	case "json":
		b, err := json.MarshalIndent(assets, "", "  ")
		return b, "application/json; charset=utf-8", fmt.Sprintf("vesperlens-assets-%s.json", ts), err
	case "ip_port", "txt":
		var buf bytes.Buffer
		seen := map[string]bool{}
		for _, a := range assets {
			line := fmt.Sprintf("%s:%d", a.IP, a.Port)
			if a.IP != "" && !seen[line] {
				seen[line] = true
				buf.WriteString(line + "\n")
			}
		}
		return buf.Bytes(), "text/plain; charset=utf-8", fmt.Sprintf("vesperlens-targets-%s.txt", ts), nil
	case "urls":
		var buf bytes.Buffer
		seen := map[string]bool{}
		for _, a := range assets {
			u := a.URL
			if u == "" && a.IP != "" {
				u = fmt.Sprintf("%s:%d", a.IP, a.Port)
			}
			if u != "" && !seen[u] {
				seen[u] = true
				buf.WriteString(u + "\n")
			}
		}
		return buf.Bytes(), "text/plain; charset=utf-8", fmt.Sprintf("vesperlens-urls-%s.txt", ts), nil
	default: // csv
		var buf bytes.Buffer
		buf.Write([]byte{0xEF, 0xBB, 0xBF})
		w := csv.NewWriter(&buf)
		_ = w.Write([]string{
			"IP", "Port", "Transport", "Domain", "URL", "Service", "Title",
			"StatusCode", "Product", "Components", "Country", "Province", "City",
			"ISP", "ASN", "Org", "ICP", "Sources", "UpdatedAt",
		})
		for _, a := range assets {
			_ = w.Write([]string{
				SanitizeSpreadsheetCell(a.IP),
				strconv.Itoa(a.Port),
				SanitizeSpreadsheetCell(a.Transport),
				SanitizeSpreadsheetCell(a.Domain),
				SanitizeSpreadsheetCell(a.URL),
				SanitizeSpreadsheetCell(a.Service),
				SanitizeSpreadsheetCell(a.Title),
				strconv.Itoa(a.StatusCode),
				SanitizeSpreadsheetCell(a.Product),
				SanitizeSpreadsheetCell(strings.Join(a.Components, "; ")),
				SanitizeSpreadsheetCell(a.Country),
				SanitizeSpreadsheetCell(a.Province),
				SanitizeSpreadsheetCell(a.City),
				SanitizeSpreadsheetCell(a.ISP),
				SanitizeSpreadsheetCell(a.ASN),
				SanitizeSpreadsheetCell(a.Org),
				SanitizeSpreadsheetCell(a.ICP),
				SanitizeSpreadsheetCell(strings.Join(a.Sources, ",")),
				SanitizeSpreadsheetCell(a.UpdatedAt),
			})
		}
		w.Flush()
		return buf.Bytes(), "text/csv; charset=utf-8", fmt.Sprintf("vesperlens-assets-%s.csv", ts), w.Error()
	}
}

func ExportAssetsXLSX(assets []provider.Asset) ([]byte, error) {
	f := excelize.NewFile()
	defer f.Close()

	sheet := "VesperLens资产报表"
	idx, err := f.NewSheet(sheet)
	if err != nil {
		return nil, err
	}
	_ = f.DeleteSheet("Sheet1")
	f.SetActiveSheet(idx)

	headers := []string{
		"IP", "端口", "协议/服务", "域名", "URL", "网站标题", "HTTP状态",
		"产品/指纹", "识别组件", "国家", "省份", "城市", "运营商(ISP)",
		"ASN", "归属组织", "ICP备案", "来源引擎", "更新时间",
	}
	widths := []float64{16, 8, 12, 24, 32, 32, 10, 20, 28, 12, 12, 12, 18, 12, 24, 20, 14, 22}

	headerStyle, _ := f.NewStyle(&excelize.Style{
		Font:      &excelize.Font{Bold: true, Color: "#FFFFFF", Size: 11},
		Fill:      excelize.Fill{Type: "pattern", Color: []string{"#312E81"}, Pattern: 1},
		Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center"},
	})

	for colIdx, h := range headers {
		colName, _ := excelize.ColumnNumberToName(colIdx + 1)
		cell := fmt.Sprintf("%s1", colName)
		_ = f.SetCellValue(sheet, cell, h)
		_ = f.SetCellStyle(sheet, cell, cell, headerStyle)
		_ = f.SetColWidth(sheet, colName, colName, widths[colIdx])
	}
	_ = f.SetRowHeight(sheet, 1, 24)

	for rowIdx, a := range assets {
		r := rowIdx + 2
		vals := []any{
			SanitizeSpreadsheetCell(a.IP),
			a.Port,
			SanitizeSpreadsheetCell(a.Service),
			SanitizeSpreadsheetCell(a.Domain),
			SanitizeSpreadsheetCell(a.URL),
			SanitizeSpreadsheetCell(a.Title),
			a.StatusCode,
			SanitizeSpreadsheetCell(a.Product),
			SanitizeSpreadsheetCell(strings.Join(a.Components, "; ")),
			SanitizeSpreadsheetCell(a.Country),
			SanitizeSpreadsheetCell(a.Province),
			SanitizeSpreadsheetCell(a.City),
			SanitizeSpreadsheetCell(a.ISP),
			SanitizeSpreadsheetCell(a.ASN),
			SanitizeSpreadsheetCell(a.Org),
			SanitizeSpreadsheetCell(a.ICP),
			SanitizeSpreadsheetCell(strings.Join(a.Sources, ",")),
			SanitizeSpreadsheetCell(a.UpdatedAt),
		}
		for cIdx, v := range vals {
			cell, _ := excelize.CoordinatesToCellName(cIdx+1, r)
			_ = f.SetCellValue(sheet, cell, v)
		}
	}

	lastCol, _ := excelize.ColumnNumberToName(len(headers))
	_ = f.AutoFilter(sheet, fmt.Sprintf("A1:%s%d", lastCol, len(assets)+1), nil)
	_ = f.SetPanes(sheet, &excelize.Panes{Freeze: true, Split: false, YSplit: 1, TopLeftCell: "A2", ActivePane: "bottomLeft"})

	buf, err := f.WriteToBuffer()
	if err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
