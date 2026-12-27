package handler

import (
	"io"
	"net/http"
	"strings"
	"time"

	"vesperlens/internal/model"
	"vesperlens/internal/service"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type ToolboxHandler struct {
	db          *gorm.DB
	providerSvc *service.ProviderService
}

func NewToolboxHandler(db *gorm.DB, providerSvc *service.ProviderService) *ToolboxHandler {
	return &ToolboxHandler{db: db, providerSvc: providerSvc}
}

type faviconURLReq struct {
	URL string `json:"url" binding:"required"`
}

func (h *ToolboxHandler) FaviconByURL(c *gin.Context) {
	var req faviconURLReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "请输入目标 URL")
		return
	}
	res, err := h.providerSvc.FetchFaviconAndHash(c.Request.Context(), req.URL)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	OK(c, res)
}

func (h *ToolboxHandler) FaviconUpload(c *gin.Context) {
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		Fail(c, http.StatusBadRequest, "请上传图标文件 (file)")
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, 2<<20))
	if err != nil || len(data) == 0 {
		Fail(c, http.StatusBadRequest, "读取上传文件失败")
		return
	}
	res := service.ComputeFaviconHashes(data, header.Filename)
	OK(c, res)
}

type dayTrend struct {
	Date   string `json:"date"`
	Total  int64  `json:"total"`
	Cached int64  `json:"cached"`
	Live   int64  `json:"live"`
}

type kvCount struct {
	Name  string `json:"name"`
	Value int64  `json:"value"`
}

func (h *ToolboxHandler) DashboardStats(c *gin.Context) {
	var totalQueries, cachedQueries, totalProjects, totalProjectAssets, activeMonitors, totalAlerts, enabledEngines int64

	h.db.Model(&model.QueryHistory{}).Count(&totalQueries)
	h.db.Model(&model.QueryHistory{}).Where("from_cache = ?", true).Count(&cachedQueries)
	h.db.Model(&model.Project{}).Count(&totalProjects)
	h.db.Model(&model.ProjectAsset{}).Count(&totalProjectAssets)
	h.db.Model(&model.MonitorTask{}).Where("enabled = ?", true).Count(&activeMonitors)
	h.db.Model(&model.MonitorAlert{}).Count(&totalAlerts)
	h.db.Model(&model.ProviderConfig{}).Where("enabled = ?", true).Count(&enabledEngines)

	// Last 7 days trend
	now := time.Now()
	startDay := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).AddDate(0, 0, -6)
	var recentHistory []model.QueryHistory
	h.db.Where("created_at >= ?", startDay).Find(&recentHistory)

	trendMap := make(map[string]*dayTrend, 7)
	trendOrder := make([]string, 0, 7)
	for i := 0; i < 7; i++ {
		d := startDay.AddDate(0, 0, i).Format("01-02")
		trendMap[d] = &dayTrend{Date: d}
		trendOrder = append(trendOrder, d)
	}

	engineCounts := map[string]int64{}
	for _, rec := range recentHistory {
		d := rec.CreatedAt.Format("01-02")
		if bucket, ok := trendMap[d]; ok {
			bucket.Total++
			if rec.FromCache {
				bucket.Cached++
			} else {
				bucket.Live++
			}
		}
		for _, p := range strings.Split(rec.Providers, ",") {
			p = strings.TrimSpace(p)
			if p != "" {
				engineCounts[p]++
			}
		}
	}

	trend := make([]dayTrend, 0, 7)
	for _, d := range trendOrder {
		trend = append(trend, *trendMap[d])
	}

	engines := make([]kvCount, 0, len(engineCounts))
	for k, v := range engineCounts {
		engines = append(engines, kvCount{Name: strings.ToUpper(k), Value: v})
	}

	// Project assets by status
	type statusRow struct {
		Status string
		Cnt    int64
	}
	var sRows []statusRow
	h.db.Model(&model.ProjectAsset{}).Select("status, count(*) as cnt").Group("status").Scan(&sRows)
	assetStatus := make([]kvCount, 0, len(sRows))
	for _, r := range sRows {
		assetStatus = append(assetStatus, kvCount{Name: r.Status, Value: r.Cnt})
	}

	var recentAlerts []model.MonitorAlert
	h.db.Order("created_at desc").Limit(6).Find(&recentAlerts)

	cacheRate := 0.0
	if totalQueries > 0 {
		cacheRate = float64(cachedQueries) * 100.0 / float64(totalQueries)
	}

	OK(c, gin.H{
		"summary": gin.H{
			"total_queries":        totalQueries,
			"cached_queries":       cachedQueries,
			"cache_hit_rate":       cacheRate,
			"total_projects":       totalProjects,
			"total_project_assets": totalProjectAssets,
			"active_monitors":      activeMonitors,
			"total_alerts":         totalAlerts,
			"enabled_engines":      enabledEngines,
		},
		"query_trend":       trend,
		"engine_breakdown":  engines,
		"asset_status":      assetStatus,
		"recent_alerts":     recentAlerts,
	})
}
