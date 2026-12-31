package handler

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"vesperlens/internal/middleware"
	"vesperlens/internal/model"
	"vesperlens/internal/service"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type ChannelHandler struct {
	db         *gorm.DB
	monitorSvc *service.MonitorService
	authSvc    *service.AuthService
}

func NewChannelHandler(db *gorm.DB, monitorSvc *service.MonitorService, authSvc *service.AuthService) *ChannelHandler {
	return &ChannelHandler{db: db, monitorSvc: monitorSvc, authSvc: authSvc}
}

const maskedWebhookMsg = "Webhook 地址是脱敏后的值，请填写完整地址"

func isValidChannelType(t string) bool {
	switch t {
	case "feishu", "dingtalk", "wecom", "generic":
		return true
	default:
		return false
	}
}

func (h *ChannelHandler) List(c *gin.Context) {
	var channels []model.NotificationChannel
	if err := h.db.Order("created_at desc").Find(&channels).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "获取通知渠道失败")
		return
	}
	OK(c, channels)
}

type createChannelReq struct {
	Name       string `json:"name" binding:"required"`
	Type       string `json:"type"`
	WebhookURL string `json:"webhook_url" binding:"required"`
	Enabled    *bool  `json:"enabled"`
}

func (h *ChannelHandler) Create(c *gin.Context) {
	var req createChannelReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "请填写完整的渠道名称与 Webhook 地址")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		Fail(c, http.StatusBadRequest, "渠道名称不能为空")
		return
	}
	chType := strings.ToLower(strings.TrimSpace(req.Type))
	if chType == "" {
		chType = "generic"
	}
	if !isValidChannelType(chType) {
		Fail(c, http.StatusBadRequest, "不支持的通知类型: "+chType)
		return
	}
	whURL := strings.TrimSpace(req.WebhookURL)
	if model.IsMaskedWebhookURL(whURL) {
		Fail(c, http.StatusBadRequest, maskedWebhookMsg)
		return
	}
	if err := service.ValidateWebhookURL(whURL); err != nil {
		Fail(c, http.StatusBadRequest, "Webhook 地址不合法: "+err.Error())
		return
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}

	user := middleware.CurrentUser(c)
	ch := model.NotificationChannel{
		Name:       name,
		Type:       chType,
		WebhookURL: model.WebhookURL(whURL),
		Enabled:    enabled,
		CreatedBy:  user.Username,
	}
	if err := h.db.Create(&ch).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "创建通知渠道失败")
		return
	}
	h.authSvc.RecordAudit(user, "channel.create", ch.Name, fmt.Sprintf("创建通知渠道 (%s)", ch.Type), c.ClientIP())
	OK(c, ch)
}

type updateChannelReq struct {
	Name       *string `json:"name"`
	Type       *string `json:"type"`
	WebhookURL *string `json:"webhook_url"`
	Enabled    *bool   `json:"enabled"`
}

func (h *ChannelHandler) Update(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的渠道 ID")
		return
	}
	var req updateChannelReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "参数错误")
		return
	}
	var ch model.NotificationChannel
	if err := h.db.First(&ch, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "通知渠道不存在")
		return
	}
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" {
			Fail(c, http.StatusBadRequest, "渠道名称不能为空")
			return
		}
		ch.Name = name
	}
	if req.Type != nil {
		t := strings.ToLower(strings.TrimSpace(*req.Type))
		if !isValidChannelType(t) {
			Fail(c, http.StatusBadRequest, "不支持的通知类型: "+t)
			return
		}
		ch.Type = t
	}
	// A client that sends back the masked value it was given means "unchanged".
	if req.WebhookURL != nil && strings.TrimSpace(*req.WebhookURL) != ch.WebhookURL.Masked() {
		whURL := strings.TrimSpace(*req.WebhookURL)
		if model.IsMaskedWebhookURL(whURL) {
			Fail(c, http.StatusBadRequest, maskedWebhookMsg)
			return
		}
		if err := service.ValidateWebhookURL(whURL); err != nil {
			Fail(c, http.StatusBadRequest, "Webhook 地址不合法: "+err.Error())
			return
		}
		ch.WebhookURL = model.WebhookURL(whURL)
	}
	if req.Enabled != nil {
		ch.Enabled = *req.Enabled
	}
	if err := h.db.Save(&ch).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "更新通知渠道失败")
		return
	}
	OK(c, ch)
}

func (h *ChannelHandler) Delete(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的渠道 ID")
		return
	}
	var ch model.NotificationChannel
	if err := h.db.First(&ch, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "通知渠道不存在")
		return
	}
	_ = h.db.Model(&model.MonitorTask{}).Where("channel_id = ?", id).Update("channel_id", nil).Error
	_ = h.db.Delete(&ch).Error
	user := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(user, "channel.delete", ch.Name, "删除通知渠道", c.ClientIP())
	OK(c, gin.H{"deleted": true})
}

func (h *ChannelHandler) Test(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的渠道 ID")
		return
	}
	var ch model.NotificationChannel
	if err := h.db.First(&ch, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "通知渠道不存在")
		return
	}
	if err := h.monitorSvc.SendTestWebhook(c.Request.Context(), ch.Type, string(ch.WebhookURL), ch.Name); err != nil {
		Fail(c, http.StatusBadRequest, "测试推送失败: "+err.Error())
		return
	}
	OK(c, gin.H{"sent": true})
}
