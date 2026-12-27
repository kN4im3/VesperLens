package service

import (
	"strings"
	"time"

	"vesperlens/internal/model"

	"gorm.io/gorm"
)

type CreditService struct {
	db *gorm.DB
}

func NewCreditService(db *gorm.DB) *CreditService {
	return &CreditService{db: db}
}

func (s *CreditService) Record(entry model.CreditLog) {
	if s == nil || s.db == nil {
		return
	}
	if entry.SourceType == "" {
		entry.SourceType = "search"
	}
	if entry.Provider == "" {
		return
	}
	if entry.FetchedRows == 0 && entry.CachedRows == 0 && entry.EstimatedCredits == 0 {
		return
	}
	_ = s.db.Create(&entry).Error
}

type ProviderCreditBreakdown struct {
	Provider     string `json:"provider"`
	Credits      int64  `json:"credits"`
	SavedCredits int64  `json:"saved_credits"`
	Requests     int64  `json:"requests"`
}

type SourceCreditBreakdown struct {
	SourceType   string `json:"source_type"`
	Credits      int64  `json:"credits"`
	SavedCredits int64  `json:"saved_credits"`
	Requests     int64  `json:"requests"`
}

type DailyCreditPoint struct {
	Date         string `json:"date"`
	Credits      int64  `json:"credits"`
	SavedCredits int64  `json:"saved_credits"`
}

type CreditSummary struct {
	TodayCredits      int64                     `json:"today_credits"`
	MonthCredits      int64                     `json:"month_credits"`
	TotalCredits      int64                     `json:"total_credits"`
	TodaySavedCredits int64                     `json:"today_saved_credits"`
	TotalSavedCredits int64                     `json:"total_saved_credits"`
	ByProvider        []ProviderCreditBreakdown `json:"by_provider"`
	BySource          []SourceCreditBreakdown   `json:"by_source"`
	DailyTrend        []DailyCreditPoint        `json:"daily_trend"`
}

type CreditLogFilter struct {
	Provider   string
	SourceType string
	Kind       string // all, billed, cached
	Username   string
	Days       int
	Page       int
	PageSize   int
}

type CreditLogsPage struct {
	Items    []model.CreditLog `json:"items"`
	Total    int64             `json:"total"`
	Page     int               `json:"page"`
	PageSize int               `json:"page_size"`
}

func (s *CreditService) scopeQuery(user *model.User, usernameFilter string) *gorm.DB {
	tx := s.db.Model(&model.CreditLog{})
	if user != nil && user.Role != model.RoleAdmin {
		tx = tx.Where("user_id = ?", user.ID)
	} else if u := strings.TrimSpace(usernameFilter); u != "" {
		tx = tx.Where("username = ?", u)
	}
	return tx
}

func (s *CreditService) GetSummary(user *model.User, days int, usernameFilter string) (*CreditSummary, error) {
	if days <= 0 || days > 90 {
		days = 14
	}
	now := time.Now()
	todayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	monthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location())
	trendStart := todayStart.AddDate(0, 0, -(days - 1))

	type aggSum struct {
		Credits int64
		Saved   int64
	}

	sum := &CreditSummary{}

	var todayAgg, monthAgg, totalAgg aggSum
	_ = s.scopeQuery(user, usernameFilter).
		Where("created_at >= ?", todayStart).
		Select("COALESCE(SUM(estimated_credits), 0) AS credits, COALESCE(SUM(cached_rows), 0) AS saved").
		Scan(&todayAgg).Error
	sum.TodayCredits = todayAgg.Credits
	sum.TodaySavedCredits = todayAgg.Saved

	_ = s.scopeQuery(user, usernameFilter).
		Where("created_at >= ?", monthStart).
		Select("COALESCE(SUM(estimated_credits), 0) AS credits, COALESCE(SUM(cached_rows), 0) AS saved").
		Scan(&monthAgg).Error
	sum.MonthCredits = monthAgg.Credits

	_ = s.scopeQuery(user, usernameFilter).
		Select("COALESCE(SUM(estimated_credits), 0) AS credits, COALESCE(SUM(cached_rows), 0) AS saved").
		Scan(&totalAgg).Error
	sum.TotalCredits = totalAgg.Credits
	sum.TotalSavedCredits = totalAgg.Saved

	var provRows []ProviderCreditBreakdown
	_ = s.scopeQuery(user, usernameFilter).
		Select("provider, COALESCE(SUM(estimated_credits), 0) AS credits, COALESCE(SUM(cached_rows), 0) AS saved_credits, COUNT(*) AS requests").
		Group("provider").
		Order("credits desc").
		Scan(&provRows).Error
	if provRows == nil {
		provRows = []ProviderCreditBreakdown{}
	}
	sum.ByProvider = provRows

	var srcRows []SourceCreditBreakdown
	_ = s.scopeQuery(user, usernameFilter).
		Select("source_type, COALESCE(SUM(estimated_credits), 0) AS credits, COALESCE(SUM(cached_rows), 0) AS saved_credits, COUNT(*) AS requests").
		Group("source_type").
		Order("credits desc").
		Scan(&srcRows).Error
	if srcRows == nil {
		srcRows = []SourceCreditBreakdown{}
	}
	sum.BySource = srcRows

	var recent []model.CreditLog
	_ = s.scopeQuery(user, usernameFilter).
		Where("created_at >= ?", trendStart).
		Select("created_at, estimated_credits, cached_rows").
		Find(&recent).Error

	dayMap := make(map[string]*DailyCreditPoint, days)
	orderedDates := make([]string, 0, days)
	for i := 0; i < days; i++ {
		d := trendStart.AddDate(0, 0, i).Format("2006-01-02")
		orderedDates = append(orderedDates, d)
		dayMap[d] = &DailyCreditPoint{Date: d}
	}
	for _, r := range recent {
		d := r.CreatedAt.In(now.Location()).Format("2006-01-02")
		if pt, ok := dayMap[d]; ok {
			pt.Credits += int64(r.EstimatedCredits)
			pt.SavedCredits += int64(r.CachedRows)
		}
	}
	sum.DailyTrend = make([]DailyCreditPoint, 0, len(orderedDates))
	for _, d := range orderedDates {
		sum.DailyTrend = append(sum.DailyTrend, *dayMap[d])
	}

	return sum, nil
}

func (s *CreditService) ListLogs(user *model.User, f CreditLogFilter) (*CreditLogsPage, error) {
	if f.Page < 1 {
		f.Page = 1
	}
	if f.PageSize <= 0 {
		f.PageSize = 20
	}
	if f.PageSize > 100 {
		f.PageSize = 100
	}

	tx := s.scopeQuery(user, f.Username)
	if p := strings.ToLower(strings.TrimSpace(f.Provider)); p != "" && p != "all" {
		tx = tx.Where("provider = ?", p)
	}
	if st := strings.ToLower(strings.TrimSpace(f.SourceType)); st != "" && st != "all" {
		tx = tx.Where("source_type = ?", st)
	}
	switch strings.ToLower(strings.TrimSpace(f.Kind)) {
	case "billed":
		tx = tx.Where("estimated_credits > 0")
	case "cached":
		tx = tx.Where("cached_rows > 0")
	}
	if f.Days > 0 {
		since := time.Now().AddDate(0, 0, -f.Days)
		tx = tx.Where("created_at >= ?", since)
	}

	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, err
	}

	var items []model.CreditLog
	offset := (f.Page - 1) * f.PageSize
	if err := tx.Order("created_at desc, id desc").Offset(offset).Limit(f.PageSize).Find(&items).Error; err != nil {
		return nil, err
	}
	if items == nil {
		items = []model.CreditLog{}
	}

	return &CreditLogsPage{
		Items:    items,
		Total:    total,
		Page:     f.Page,
		PageSize: f.PageSize,
	}, nil
}
