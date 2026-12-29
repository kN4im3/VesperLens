package handler

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"vesperlens/internal/middleware"
	"vesperlens/internal/service"

	"github.com/gin-gonic/gin"
)

type APITokenHandler struct {
	tokenSvc *service.APITokenService
	authSvc  *service.AuthService
}

func NewAPITokenHandler(tokenSvc *service.APITokenService, authSvc *service.AuthService) *APITokenHandler {
	return &APITokenHandler{tokenSvc: tokenSvc, authSvc: authSvc}
}

// List returns the caller's own tokens (never their secrets).
func (h *APITokenHandler) List(c *gin.Context) {
	user := middleware.CurrentUser(c)
	list, err := h.tokenSvc.ListForUser(user.ID)
	if err != nil {
		Fail(c, http.StatusInternalServerError, "获取令牌列表失败")
		return
	}
	OK(c, list)
}

type createAPITokenReq struct {
	Name          string `json:"name"`
	ExpiresInDays int    `json:"expires_in_days"`
	AllowLive     bool   `json:"allow_live"`
	Password      string `json:"password"`
}

// Create issues a token. The plaintext is returned once, in this response only.
func (h *APITokenHandler) Create(c *gin.Context) {
	var req createAPITokenReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "参数格式错误")
		return
	}
	if req.Password == "" {
		Fail(c, http.StatusBadRequest, "请输入当前密码以确认创建")
		return
	}
	user := middleware.CurrentUser(c)
	plain, tok, err := h.tokenSvc.Create(user.ID, req.Password, req.Name, req.ExpiresInDays, req.AllowLive)
	if err != nil {
		if errors.Is(err, service.ErrReauthLocked) {
			h.authSvc.RecordAudit(user, "auth.reauth.locked", user.Username, "创建 API Token 被拒绝：账号因密码错误次数过多处于临时锁定", c.ClientIP())
			Fail(c, http.StatusTooManyRequests, err.Error())
			return
		}
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	mode := "仅缓存"
	if tok.AllowLive {
		mode = "允许实时查询"
	}
	h.authSvc.RecordAudit(user, "auth.token.create", tok.Prefix, fmt.Sprintf("创建 API Token「%s」（%s，有效期至 %s）", tok.Name, mode, tok.ExpiresAt.Format("2006-01-02")), c.ClientIP())
	c.Header("Cache-Control", "no-store")
	OK(c, gin.H{"token": plain, "info": tok})
}

// Revoke lets a user invalidate one of their own tokens.
func (h *APITokenHandler) Revoke(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的令牌 ID")
		return
	}
	user := middleware.CurrentUser(c)
	tok, err := h.tokenSvc.Revoke(uint(id), &user.ID)
	if err != nil {
		Fail(c, http.StatusNotFound, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "auth.token.revoke", tok.Prefix, fmt.Sprintf("吊销 API Token「%s」", tok.Name), c.ClientIP())
	OK(c, gin.H{"revoked": true})
}

// AdminList shows every user's tokens (administrators only).
func (h *APITokenHandler) AdminList(c *gin.Context) {
	list, err := h.tokenSvc.ListAll()
	if err != nil {
		Fail(c, http.StatusInternalServerError, "获取令牌列表失败")
		return
	}
	OK(c, list)
}

// AdminRevoke lets an administrator invalidate any user's token.
func (h *APITokenHandler) AdminRevoke(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的令牌 ID")
		return
	}
	actor := middleware.CurrentUser(c)
	tok, err := h.tokenSvc.Revoke(uint(id), nil)
	if err != nil {
		Fail(c, http.StatusNotFound, err.Error())
		return
	}
	h.authSvc.RecordAudit(actor, "admin.token.revoke", tok.Prefix, fmt.Sprintf("管理员吊销用户 #%d 的 API Token「%s」", tok.UserID, tok.Name), c.ClientIP())
	OK(c, gin.H{"revoked": true})
}
