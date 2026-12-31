package handler

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"vesperlens/internal/middleware"
	"vesperlens/internal/model"
	"vesperlens/internal/provider"
	"vesperlens/internal/service"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type MonitorHandler struct {
	db         *gorm.DB
	monitorSvc *service.MonitorService
	authSvc    *service.AuthService
	registry   *provider.Registry
}

func NewMonitorHandler(db *gorm.DB, monitorSvc *service.MonitorService, authSvc *service.AuthService, reg *provider.Registry) *MonitorHandler {
	return &MonitorHandler{db: db, monitorSvc: monitorSvc, authSvc: authSvc, registry: reg}
}

func (h *MonitorHandler) List(c *gin.Context) {
	var tasks []model.MonitorTask
	if err := h.db.Order("created_at desc").Find(&tasks).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "获取监控任务失败")
		return
	}
	OK(c, tasks)
}

type createMonitorReq struct {
	Name            string `json:"name" binding:"required"`
	Provider        string `json:"provider" binding:"required"`
	Query           string `json:"query" binding:"required"`
	IntervalMinutes int    `json:"interval_minutes"`
	PageSize        int    `json:"page_size"`
	ChannelID       *uint  `json:"channel_id"`
	WebhookURL      string `json:"webhook_url"`
	WebhookType     string `json:"webhook_type"`
	Enabled         *bool  `json:"enabled"`
}

func (h *MonitorHandler) Create(c *gin.Context) {
	var req createMonitorReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "请填写完整的监控任务名称、引擎与查询语法")
		return
	}
	pName := strings.ToLower(strings.TrimSpace(req.Provider))
	if _, ok := h.registry.Get(pName); !ok {
		Fail(c, http.StatusBadRequest, "不支持的测绘引擎: "+pName)
		return
	}
	interval := req.IntervalMinutes
	if interval < 10 {
		interval = 60
	}
	pageSize := req.PageSize
	if pageSize <= 0 || pageSize > 100 {
		pageSize = 50
	}
	whType := strings.ToLower(strings.TrimSpace(req.WebhookType))
	if whType == "" {
		whType = "generic"
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}

	var channelID *uint
	if req.ChannelID != nil && *req.ChannelID > 0 {
		var ch model.NotificationChannel
		if err := h.db.Select("id").First(&ch, *req.ChannelID).Error; err != nil {
			Fail(c, http.StatusBadRequest, "指定的通知渠道不存在")
			return
		}
		channelID = &ch.ID
	}

	webhookURL := strings.TrimSpace(req.WebhookURL)
	if model.IsMaskedWebhookURL(webhookURL) {
		Fail(c, http.StatusBadRequest, maskedWebhookMsg)
		return
	}
	if webhookURL != "" {
		if err := service.ValidateWebhookURL(webhookURL); err != nil {
			Fail(c, http.StatusBadRequest, "Webhook 地址不合法: "+err.Error())
			return
		}
	}

	user := middleware.CurrentUser(c)
	nextRun := time.Now().Add(time.Duration(interval) * time.Minute)
	task := model.MonitorTask{
		UserID:          user.ID,
		Username:        user.Username,
		Name:            strings.TrimSpace(req.Name),
		Provider:        pName,
		Query:           strings.TrimSpace(req.Query),
		IntervalMinutes: interval,
		PageSize:        pageSize,
		ChannelID:       channelID,
		WebhookURL:      model.WebhookURL(webhookURL),
		WebhookType:     whType,
		Enabled:         enabled,
		NextRunAt:       &nextRun,
	}
	if err := h.db.Create(&task).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "创建监控任务失败")
		return
	}
	h.authSvc.RecordAudit(user, "monitor.create", task.Name, fmt.Sprintf("创建定时监控 (%s, 每 %d 分钟)", task.Provider, task.IntervalMinutes), c.ClientIP())
	OK(c, task)
}

type updateMonitorReq struct {
	Enabled         *bool   `json:"enabled"`
	IntervalMinutes *int    `json:"interval_minutes"`
	ChannelID       *uint   `json:"channel_id"`
	WebhookURL      *string `json:"webhook_url"`
	WebhookType     *string `json:"webhook_type"`
}

func (h *MonitorHandler) Update(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的任务 ID")
		return
	}
	var req updateMonitorReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "参数错误")
		return
	}
	var task model.MonitorTask
	if err := h.db.First(&task, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "监控任务不存在")
		return
	}
	if req.Enabled != nil {
		task.Enabled = *req.Enabled
	}
	if req.IntervalMinutes != nil && *req.IntervalMinutes >= 10 {
		task.IntervalMinutes = *req.IntervalMinutes
	}
	if req.ChannelID != nil {
		if *req.ChannelID == 0 {
			task.ChannelID = nil
		} else {
			var ch model.NotificationChannel
			if err := h.db.Select("id").First(&ch, *req.ChannelID).Error; err != nil {
				Fail(c, http.StatusBadRequest, "指定的通知渠道不存在")
				return
			}
			task.ChannelID = &ch.ID
		}
	}
	// A client that sends back the masked value it was given means "unchanged".
	if req.WebhookURL != nil && strings.TrimSpace(*req.WebhookURL) != task.WebhookURL.Masked() {
		webhookURL := strings.TrimSpace(*req.WebhookURL)
		if model.IsMaskedWebhookURL(webhookURL) {
			Fail(c, http.StatusBadRequest, maskedWebhookMsg)
			return
		}
		if webhookURL != "" {
			if err := service.ValidateWebhookURL(webhookURL); err != nil {
				Fail(c, http.StatusBadRequest, "Webhook 地址不合法: "+err.Error())
				return
			}
		}
		task.WebhookURL = model.WebhookURL(webhookURL)
	}
	if req.WebhookType != nil {
		task.WebhookType = strings.TrimSpace(*req.WebhookType)
	}
	_ = h.db.Save(&task).Error
	OK(c, task)
}

func (h *MonitorHandler) Delete(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的任务 ID")
		return
	}
	_ = h.db.Where("monitor_task_id = ?", id).Delete(&model.MonitorAlert{}).Error
	_ = h.db.Delete(&model.MonitorTask{}, id).Error
	OK(c, gin.H{"deleted": true})
}

func (h *MonitorHandler) RunNow(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的任务 ID")
		return
	}
	alert, err := h.monitorSvc.RunTask(c.Request.Context(), uint(id))
	if err != nil {
		Fail(c, http.StatusBadRequest, "执行巡检失败: "+err.Error())
		return
	}
	user := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(user, "monitor.run", strconv.Itoa(id), "手动触发资产监控巡检", c.ClientIP())
	OK(c, gin.H{
		"executed": true,
		"alert":    alert,
	})
}

func (h *MonitorHandler) ListAlerts(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var alerts []model.MonitorAlert
	if err := h.db.Order("created_at desc").Limit(limit).Find(&alerts).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "获取告警记录失败")
		return
	}
	OK(c, alerts)
}
