package handler

import (
	"fmt"
	"net/http"
	"strconv"

	"vesperlens/internal/middleware"
	"vesperlens/internal/model"
	"vesperlens/internal/service"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type SettingsHandler struct {
	db          *gorm.DB
	providerSvc *service.ProviderService
	searchSvc   *service.SearchService
	authSvc     *service.AuthService
}

func NewSettingsHandler(db *gorm.DB, providerSvc *service.ProviderService, searchSvc *service.SearchService, authSvc *service.AuthService) *SettingsHandler {
	return &SettingsHandler{
		db:          db,
		providerSvc: providerSvc,
		searchSvc:   searchSvc,
		authSvc:     authSvc,
	}
}

func (h *SettingsHandler) Get(c *gin.Context) {
	settings, err := h.providerSvc.GetAllSettings()
	if err != nil {
		Fail(c, http.StatusInternalServerError, "获取系统设置失败")
		return
	}
	OK(c, settings)
}

func (h *SettingsHandler) Update(c *gin.Context) {
	var body map[string]string
	if err := c.ShouldBindJSON(&body); err != nil {
		Fail(c, http.StatusBadRequest, "设置参数格式错误")
		return
	}
	if err := h.providerSvc.SaveSettings(body); err != nil {
		Fail(c, http.StatusInternalServerError, "保存设置失败")
		return
	}
	actor := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(actor, "settings.update", "system", "更新全局代理/缓存/风控设置", c.ClientIP())
	updated, _ := h.providerSvc.GetAllSettings()
	OK(c, updated)
}

func (h *SettingsHandler) ClearCache(c *gin.Context) {
	removed := h.searchSvc.ClearAllCache()
	actor := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(actor, "cache.clear", "query_cache", fmt.Sprintf("清空缓存 %d 条", removed), c.ClientIP())
	OK(c, gin.H{"cleared": removed})
}

func (h *SettingsHandler) ListAuditLogs(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "100"))
	if limit <= 0 || limit > 300 {
		limit = 100
	}
	var logs []model.AuditLog
	if err := h.db.Order("created_at desc").Limit(limit).Find(&logs).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "获取审计日志失败")
		return
	}
	OK(c, logs)
}
