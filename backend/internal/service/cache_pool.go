package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"

	"vesperlens/internal/model"
	"vesperlens/internal/provider"
)

type cachedPoolPayload struct {
	Provider  string           `json:"provider"`
	QueryUsed string           `json:"query_used"`
	Total     int64            `json:"total"`
	Assets    []provider.Asset `json:"assets"`
	Facets    provider.Facets  `json:"facets"`
	Exhausted bool             `json:"exhausted"`
	CachedAt  time.Time        `json:"cached_at"`
}

type PoolFetchOptions struct {
	ProviderName        string
	Query               string
	SubType             string
	Latest              bool
	Offset              int
	Limit               int
	ForceRefresh        bool
	OnlyCached          bool
	User                *model.User
	SourceType          string // search, batch, export, monitor, enterprise
	CheckDailyLimit     bool
	MaxUpstreamPageSize int
	MaxFetchCap         int
	PageDelay           time.Duration
}

type PoolFetchResult struct {
	Result       *provider.ProviderSearchResult
	FromCache    bool
	CachedAt     *time.Time
	CachedCount  int
	FetchedNew   int
	CachedUsed   int
	PartialError string
}

func buildPoolKey(providerName, query, subType string, latest bool) string {
	raw := fmt.Sprintf("pool|v2|%s|%s|%s|%t", providerName, query, subType, latest)
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func buildSinglePageCacheKey(providerName, query string, offset, limit int, subType string, latest bool) string {
	raw := fmt.Sprintf("page|v2|%s|%s|%d|%d|%s|%t", providerName, query, offset, limit, subType, latest)
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

// planNextUpstreamPage selects a clean aligned (page, size) from {100, 50, 20, 10}
// so sequential expansion from offset 0 never fetches overlapping rows from upstream engines.
func planNextUpstreamPage(curOffset, needEnd, maxPageSize int) (int, int) {
	if needEnd <= curOffset || curOffset < 0 {
		return 0, 0
	}
	if curOffset%10 != 0 {
		return 0, 0
	}
	if maxPageSize <= 0 {
		maxPageSize = 100
	}
	if maxPageSize < 10 {
		maxPageSize = 10
	}
	if maxPageSize > 100 {
		maxPageSize = 100
	}

	missing := needEnd - curOffset
	candidates := []int{100, 50, 20, 10}

	// Pick the largest clean divisor of curOffset within maxPageSize that doesn't exceed missing.
	for _, sz := range candidates {
		if sz <= maxPageSize && curOffset%sz == 0 && sz <= missing {
			return curOffset/sz + 1, sz
		}
	}
	// If missing < 10 (or smaller than smallest candidate), pick smallest aligned size.
	for i := len(candidates) - 1; i >= 0; i-- {
		sz := candidates[i]
		if sz <= maxPageSize && curOffset%sz == 0 {
			return curOffset/sz + 1, sz
		}
	}
	return 0, 0
}

func (s *SearchService) getPoolLock(poolKey string) *sync.Mutex {
	val, _ := s.poolLocks.LoadOrStore(poolKey, &sync.Mutex{})
	return val.(*sync.Mutex)
}

func (s *SearchService) invalidateQueryCaches(providerName, query string) {
	if s.db == nil {
		return
	}
	_ = s.db.Where("provider = ? AND query = ?", providerName, query).Delete(&model.QueryCache{}).Error
}

func (s *SearchService) loadPool(poolKey string) (*cachedPoolPayload, bool) {
	if s.db == nil {
		return nil, false
	}
	var entry model.QueryCache
	if err := s.db.Where("cache_key = ? AND expires_at > ?", poolKey, time.Now()).First(&entry).Error; err != nil {
		return nil, false
	}
	var payload cachedPoolPayload
	if err := json.Unmarshal([]byte(entry.ResponseJSON), &payload); err != nil {
		return nil, false
	}
	if payload.CachedAt.IsZero() {
		if !entry.CachedAt.IsZero() {
			payload.CachedAt = entry.CachedAt
		} else {
			payload.CachedAt = entry.CreatedAt
		}
	}
	return &payload, true
}

func (s *SearchService) savePool(poolKey, providerName, query string, payload *cachedPoolPayload, ttl time.Duration) {
	if s.db == nil || payload == nil {
		return
	}
	b, err := json.Marshal(payload)
	if err != nil {
		return
	}
	now := time.Now()
	if payload.CachedAt.IsZero() {
		payload.CachedAt = now
	}
	entry := model.QueryCache{
		CacheKey:     poolKey,
		Provider:     providerName,
		Query:        query,
		Total:        payload.Total,
		FetchedCount: len(payload.Assets),
		CachedAt:     payload.CachedAt,
		ResponseJSON: string(b),
		ExpiresAt:    payload.CachedAt.Add(ttl),
	}
	var existing model.QueryCache
	if err := s.db.Where("cache_key = ?", poolKey).First(&existing).Error; err == nil {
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

func (s *SearchService) recordCredit(opts PoolFetchOptions, fetchedRows, cachedRows int, keyLabel string) {
	if s.creditSvc == nil {
		return
	}
	var uid uint
	var uname string
	if opts.User != nil {
		uid = opts.User.ID
		uname = opts.User.Username
	}
	if uname == "" {
		uname = "system"
	}
	s.creditSvc.Record(model.CreditLog{
		UserID:           uid,
		Username:         uname,
		SourceType:       opts.SourceType,
		Provider:         opts.ProviderName,
		Query:            opts.Query,
		FetchedRows:      fetchedRows,
		CachedRows:       cachedRows,
		EstimatedCredits: fetchedRows,
		KeyLabel:         keyLabel,
		FromCache:        fetchedRows == 0 && cachedRows > 0,
	})
}

func (s *SearchService) FetchPoolSlice(ctx context.Context, opts PoolFetchOptions) (*PoolFetchResult, error) {
	p, ok := s.registry.Get(opts.ProviderName)
	if !ok {
		return nil, fmt.Errorf("未知引擎: %s", opts.ProviderName)
	}
	if strings.TrimSpace(opts.Query) == "" {
		return nil, fmt.Errorf("%s 查询语句为空", p.DisplayName())
	}
	if opts.Offset < 0 {
		opts.Offset = 0
	}
	if opts.Limit <= 0 {
		opts.Limit = 20
	}
	if opts.SubType == "" {
		opts.SubType = "all"
	}
	if opts.SourceType == "" {
		opts.SourceType = "search"
	}
	if opts.MaxUpstreamPageSize <= 0 {
		opts.MaxUpstreamPageSize = s.providerSvc.GetSettingInt("max_page_size", 100)
	}
	if opts.MaxFetchCap <= 0 {
		opts.MaxFetchCap = opts.Limit
	}

	cacheEnabled := s.providerSvc.GetSetting("enable_query_cache", "true") == "true"
	cacheTTL := time.Duration(s.providerSvc.GetSettingInt("cache_ttl_minutes", 1440)) * time.Minute

	poolKey := buildPoolKey(opts.ProviderName, opts.Query, opts.SubType, opts.Latest)
	lock := s.getPoolLock(poolKey)
	lock.Lock()
	defer lock.Unlock()

	needEnd := opts.Offset + opts.Limit

	var pool *cachedPoolPayload
	if cacheEnabled && !opts.ForceRefresh {
		if loaded, ok := s.loadPool(poolKey); ok {
			pool = loaded
		}
	}

	// Only-cached mode (e.g. "仅导出已缓存 (0 积分)")
	if opts.OnlyCached {
		if pool == nil || len(pool.Assets) == 0 || opts.Offset >= len(pool.Assets) {
			return &PoolFetchResult{
				Result: &provider.ProviderSearchResult{
					Provider:    opts.ProviderName,
					QueryUsed:   opts.Query,
					Total:       0,
					Assets:      []provider.Asset{},
					FromCache:   true,
					CachedCount: 0,
				},
				FromCache:   true,
				CachedCount: 0,
			}, nil
		}
		end := needEnd
		if end > len(pool.Assets) {
			end = len(pool.Assets)
		}
		sliced := make([]provider.Asset, end-opts.Offset)
		copy(sliced, pool.Assets[opts.Offset:end])
		cachedAt := pool.CachedAt
		s.recordCredit(opts, 0, len(sliced), "")
		return &PoolFetchResult{
			Result: &provider.ProviderSearchResult{
				Provider:    opts.ProviderName,
				QueryUsed:   pool.QueryUsed,
				Total:       pool.Total,
				Assets:      sliced,
				Facets:      pool.Facets,
				FromCache:   true,
				CachedAt:    &cachedAt,
				CachedCount: len(pool.Assets),
			},
			FromCache:   true,
			CachedAt:    &cachedAt,
			CachedCount: len(pool.Assets),
			CachedUsed:  len(sliced),
		}, nil
	}

	// Random page jump beyond the cached frontier: fetch that exact page without backfilling intermediate pages
	existingPoolLen := 0
	if pool != nil {
		existingPoolLen = len(pool.Assets)
	}
	if opts.Offset > existingPoolLen {
		pageCacheKey := buildSinglePageCacheKey(opts.ProviderName, opts.Query, opts.Offset, opts.Limit, opts.SubType, opts.Latest)
		if cacheEnabled && !opts.ForceRefresh {
			if cachedPage, ok := s.getCache(pageCacheKey); ok {
				cachedPage.FromCache = true
				cachedPage.CachedCount = existingPoolLen
				s.recordCredit(opts, 0, len(cachedPage.Assets), "")
				return &PoolFetchResult{
					Result:      cachedPage,
					FromCache:   true,
					CachedAt:    cachedPage.CachedAt,
					CachedCount: existingPoolLen,
					CachedUsed:  len(cachedPage.Assets),
				}, nil
			}
		}
		if opts.CheckDailyLimit {
			if err := s.CheckUserDailyLimit(opts.User); err != nil {
				return nil, err
			}
		}
		page := opts.Offset/opts.Limit + 1
		res, keyLabel, err := s.providerSvc.SearchWithFailoverMeta(ctx, p, provider.SearchParams{
			Query:       opts.Query,
			Page:        page,
			PageSize:    opts.Limit,
			IgnoreCache: opts.ForceRefresh,
			SubType:     opts.SubType,
			Latest:      opts.Latest,
		})
		if err != nil {
			return nil, err
		}
		now := time.Now()
		res.CachedAt = &now
		res.FetchedNew = len(res.Assets)
		if opts.ForceRefresh && cacheEnabled {
			s.invalidateQueryCaches(opts.ProviderName, opts.Query)
			existingPoolLen = 0
		}
		res.CachedCount = existingPoolLen
		if cacheEnabled {
			s.setCache(pageCacheKey, opts.ProviderName, opts.Query, res, cacheTTL)
		}
		s.recordCredit(opts, len(res.Assets), 0, keyLabel)
		return &PoolFetchResult{
			Result:      res,
			FromCache:   false,
			CachedAt:    &now,
			CachedCount: existingPoolLen,
			FetchedNew:  len(res.Assets),
		}, nil
	}

	// Sequential pool mode (offset <= existingPoolLen)
	poolLoadedFromCache := pool != nil
	if pool == nil {
		pool = &cachedPoolPayload{
			Provider:  opts.ProviderName,
			QueryUsed: opts.Query,
			Assets:    []provider.Asset{},
		}
	}
	initialCachedLen := len(pool.Assets)
	fetchedThisCall := 0
	upstreamSucceeded := false
	var partialErr string
	var lastDuration int64
	var lastKeyLabel string

	for len(pool.Assets) < needEnd && !pool.Exhausted {
		if pool.Total > 0 && int64(len(pool.Assets)) >= pool.Total {
			pool.Exhausted = true
			break
		}
		if fetchedThisCall >= opts.MaxFetchCap {
			break
		}
		if opts.CheckDailyLimit {
			if err := s.CheckUserDailyLimit(opts.User); err != nil {
				if len(pool.Assets) > opts.Offset {
					partialErr = err.Error()
					break
				}
				return nil, err
			}
		}

		page, size := planNextUpstreamPage(len(pool.Assets), needEnd, opts.MaxUpstreamPageSize)
		if size == 0 {
			pool.Exhausted = true
			break
		}

		res, keyLabel, err := s.providerSvc.SearchWithFailoverMeta(ctx, p, provider.SearchParams{
			Query:       opts.Query,
			Page:        page,
			PageSize:    size,
			IgnoreCache: opts.ForceRefresh,
			SubType:     opts.SubType,
			Latest:      opts.Latest,
		})
		if err != nil {
			if len(pool.Assets) > opts.Offset {
				partialErr = err.Error()
				break
			}
			return nil, err
		}

		upstreamSucceeded = true
		lastDuration += res.DurationMs
		if keyLabel != "" {
			lastKeyLabel = keyLabel
		}
		if res.Total > 0 {
			pool.Total = res.Total
		}
		if res.QueryUsed != "" {
			pool.QueryUsed = res.QueryUsed
		}
		if len(pool.Facets.Countries) == 0 && len(pool.Facets.Ports) == 0 && len(pool.Facets.Services) == 0 && len(pool.Facets.Products) == 0 {
			pool.Facets = res.Facets
		}

		pool.Assets = append(pool.Assets, res.Assets...)
		fetchedThisCall += len(res.Assets)

		if len(res.Assets) < size || (pool.Total > 0 && int64(len(pool.Assets)) >= pool.Total) {
			pool.Exhausted = true
			break
		}
		if len(pool.Assets) >= needEnd || fetchedThisCall >= opts.MaxFetchCap {
			break
		}
		if opts.PageDelay > 0 {
			select {
			case <-ctx.Done():
				pool.Exhausted = false
				if ctx.Err() != nil {
					partialErr = ctx.Err().Error()
				}
				goto doneLoop
			case <-time.After(opts.PageDelay):
			}
		}
	}

doneLoop:
	if cacheEnabled {
		if opts.ForceRefresh && upstreamSucceeded {
			s.invalidateQueryCaches(opts.ProviderName, opts.Query)
		}
		if upstreamSucceeded {
			if !poolLoadedFromCache || opts.ForceRefresh || pool.CachedAt.IsZero() {
				pool.CachedAt = time.Now()
			}
			s.savePool(poolKey, opts.ProviderName, opts.Query, pool, cacheTTL)
		}
	}

	start := opts.Offset
	if start > len(pool.Assets) {
		start = len(pool.Assets)
	}
	end := needEnd
	if end > len(pool.Assets) {
		end = len(pool.Assets)
	}
	sliced := make([]provider.Asset, end-start)
	copy(sliced, pool.Assets[start:end])

	cachedReused := 0
	if start < initialCachedLen {
		reuseEnd := end
		if reuseEnd > initialCachedLen {
			reuseEnd = initialCachedLen
		}
		if reuseEnd > start {
			cachedReused = reuseEnd - start
		}
	}

	fromCache := !upstreamSucceeded && poolLoadedFromCache
	var cachedAtPtr *time.Time
	if !pool.CachedAt.IsZero() {
		ts := pool.CachedAt
		cachedAtPtr = &ts
	}

	s.recordCredit(opts, fetchedThisCall, cachedReused, lastKeyLabel)

	return &PoolFetchResult{
		Result: &provider.ProviderSearchResult{
			Provider:    opts.ProviderName,
			QueryUsed:   pool.QueryUsed,
			Total:       pool.Total,
			Assets:      sliced,
			Facets:      pool.Facets,
			DurationMs:  lastDuration,
			FromCache:   fromCache,
			CachedAt:    cachedAtPtr,
			CachedCount: len(pool.Assets),
			FetchedNew:  fetchedThisCall,
		},
		FromCache:    fromCache,
		CachedAt:     cachedAtPtr,
		CachedCount:  len(pool.Assets),
		FetchedNew:   fetchedThisCall,
		CachedUsed:   cachedReused,
		PartialError: partialErr,
	}, nil
}
