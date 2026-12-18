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

	"cyberlens/internal/model"
	"cyberlens/internal/provider"

	"github.com/xuri/excelize/v2"
	"gorm.io/gorm"
)

type SearchService struct {
	db          *gorm.DB
	registry    *provider.Registry
	providerSvc *ProviderService
	creditSvc   *CreditService
	poolLocks   sync.Map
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
	SubType         string                   `json:"sub_type"`
	QuakeLatest     *bool                    `json:"quake_latest"`
}

type SearchResponse struct {
	Mode             string                          `json:"mode"`
	Providers        []string                        `json:"providers"`
	Total            int64                           `json:"total"`
	MaxProviderTotal int64                           `json:"max_provider_total"`
	Page             int                             `json:"page"`
	PageSize         int                             `json:"page_size"`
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
	fetchCap := req.PageSize
	if fetchCap < 100 {
		fetchCap = 100
	}

	var (
		wg               sync.WaitGroup
		mu               sync.Mutex
		results          = make([]*provider.ProviderSearchResult, 0, len(targetProviders))
		summaries        = make([]provider.ProviderSearchResult, 0, len(targetProviders))
		warnings         []string
		allCached        = true
		anySuccess       = false
		totalAcross      int64
		maxProviderTotal int64
		totalCachedCount int
		earliestCachedAt *time.Time
	)

	for _, pName := range targetProviders {
		wg.Add(1)
		go func(name string) {
			defer wg.Done()
			p, ok := s.registry.Get(name)
			if !ok {
				mu.Lock()
				warnings = append(warnings, fmt.Sprintf("未知引擎: %s", name))
				mu.Unlock()
				return
			}

			queryStr := resolveEngineQuery(p, req.Query, req.Structured, req.ProviderQueries)
			if queryStr == "" {
				mu.Lock()
				warnings = append(warnings, fmt.Sprintf("%s 查询语句为空", p.DisplayName()))
				mu.Unlock()
				return
			}

			poolRes, err := s.FetchPoolSlice(ctx, PoolFetchOptions{
				ProviderName:        name,
				Query:               queryStr,
				SubType:             req.SubType,
				Latest:              latest,
				Offset:              offset,
				Limit:               req.PageSize,
				ForceRefresh:        req.ForceLive,
				User:                user,
				SourceType:          "search",
				CheckDailyLimit:     true,
				MaxUpstreamPageSize: upstreamMax,
				MaxFetchCap:         fetchCap,
			})
			if err != nil {
				mu.Lock()
				warnings = append(warnings, fmt.Sprintf("%s: %v", p.DisplayName(), err))
				summaries = append(summaries, provider.ProviderSearchResult{
					Provider:  name,
					QueryUsed: queryStr,
					Error:     err.Error(),
				})
				mu.Unlock()
				return
			}

			res := poolRes.Result

			mu.Lock()
			if poolRes.PartialError != "" {
				warnings = append(warnings, fmt.Sprintf("%s: %s", p.DisplayName(), poolRes.PartialError))
			}
			if !poolRes.FromCache {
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
			results = append(results, res)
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
			mu.Unlock()
		}(pName)
	}
	wg.Wait()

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

	var assets []provider.Asset
	var facets provider.Facets
	if len(results) == 1 {
		assets = results[0].Assets
		facets = results[0].Facets
	} else {
		assets = provider.MergeAndDeduplicate(results)
		facets = provider.ComputeFacets(assets)
	}

	s.saveHistory(user, mode, targetProviders, displayQuery, req.Page, req.PageSize, totalAcross, len(assets), allCached, durationMs, "success", "")

	return &SearchResponse{
		Mode:             mode,
		Providers:        targetProviders,
		Total:            totalAcross,
		MaxProviderTotal: maxProviderTotal,
		Page:             req.Page,
		PageSize:         req.PageSize,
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
			log.Printf("[CyberLens Cache] cleared %d expired query cache entries", removed)
		}
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if removed := s.ClearExpiredCache(); removed > 0 {
					log.Printf("[CyberLens Cache] cleared %d expired query cache entries", removed)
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
		return b, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fmt.Sprintf("cyberlens-assets-%s.xlsx", ts), err
	case "json":
		b, err := json.MarshalIndent(assets, "", "  ")
		return b, "application/json; charset=utf-8", fmt.Sprintf("cyberlens-assets-%s.json", ts), err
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
		return buf.Bytes(), "text/plain; charset=utf-8", fmt.Sprintf("cyberlens-targets-%s.txt", ts), nil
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
		return buf.Bytes(), "text/plain; charset=utf-8", fmt.Sprintf("cyberlens-urls-%s.txt", ts), nil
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
		return buf.Bytes(), "text/csv; charset=utf-8", fmt.Sprintf("cyberlens-assets-%s.csv", ts), w.Error()
	}
}

func ExportAssetsXLSX(assets []provider.Asset) ([]byte, error) {
	f := excelize.NewFile()
	defer f.Close()

	sheet := "CyberLens资产报表"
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
