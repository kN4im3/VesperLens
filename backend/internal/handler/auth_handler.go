package handler

import (
	"errors"
	"net/http"
	"strings"

	"vesperlens/internal/middleware"
	"vesperlens/internal/service"

	"github.com/gin-gonic/gin"
)

type AuthHandler struct {
	authSvc *service.AuthService
}

func NewAuthHandler(authSvc *service.AuthService) *AuthHandler {
	return &AuthHandler{authSvc: authSvc}
}

type loginReq struct {
	Username string `json:"username" binding:"required"`
	Password string `json:"password" binding:"required"`
}

func (h *AuthHandler) Login(c *gin.Context) {
	var req loginReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "请输入用户名和密码")
		return
	}
	token, user, err := h.authSvc.Login(req.Username, req.Password)
	if err != nil {
		attempted := strings.TrimSpace(req.Username)
		if runes := []rune(attempted); len(runes) > 64 {
			attempted = string(runes[:64])
		}
		action, detail := "auth.login_failed", "用户登录失败"
		if errors.Is(err, service.ErrAccountLocked) {
			action, detail = "auth.login_locked", "账号处于临时锁定期，登录被拒绝"
		}
		h.authSvc.RecordAudit(nil, action, attempted, detail, c.ClientIP())
		Fail(c, http.StatusUnauthorized, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "auth.login", user.Username, "用户登录成功", c.ClientIP())
	OK(c, gin.H{
		"token": token,
		"user":  user,
	})
}

func (h *AuthHandler) Me(c *gin.Context) {
	user := middleware.CurrentUser(c)
	OK(c, user)
}

type changePasswordReq struct {
	OldPassword string `json:"old_password" binding:"required"`
	NewPassword string `json:"new_password" binding:"required"`
}

func (h *AuthHandler) ChangePassword(c *gin.Context) {
	var req changePasswordReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "参数不完整")
		return
	}
	user := middleware.CurrentUser(c)
	token, err := h.authSvc.ChangePassword(user.ID, req.OldPassword, req.NewPassword)
	if err != nil {
		if errors.Is(err, service.ErrReauthLocked) {
			h.authSvc.RecordAudit(user, "auth.reauth.locked", user.Username, "修改密码被拒绝：账号因密码错误次数过多处于临时锁定", c.ClientIP())
			Fail(c, http.StatusTooManyRequests, err.Error())
			return
		}
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "auth.change_password", user.Username, "修改个人密码（其他设备上的登录和全部 API Token 已失效）", c.ClientIP())
	// Every previously issued token is now invalid; hand back a fresh one so this session continues.
	OK(c, gin.H{"updated": true, "token": token})
}
