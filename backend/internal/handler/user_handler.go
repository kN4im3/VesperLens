package handler

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"vesperlens/internal/crypto"
	"vesperlens/internal/middleware"
	"vesperlens/internal/model"
	"vesperlens/internal/service"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type UserHandler struct {
	db      *gorm.DB
	authSvc *service.AuthService
}

func NewUserHandler(db *gorm.DB, authSvc *service.AuthService) *UserHandler {
	return &UserHandler{db: db, authSvc: authSvc}
}

func (h *UserHandler) List(c *gin.Context) {
	var users []model.User
	if err := h.db.Order("id asc").Find(&users).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "查询用户列表失败")
		return
	}
	OK(c, users)
}

type createUserReq struct {
	Username        string     `json:"username" binding:"required"`
	DisplayName     string     `json:"display_name"`
	Email           string     `json:"email"`
	Password        string     `json:"password" binding:"required"`
	Role            model.Role `json:"role" binding:"required"`
	DailyQueryLimit int        `json:"daily_query_limit"`
}

func (h *UserHandler) Create(c *gin.Context) {
	var req createUserReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "请填写完整的用户信息")
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	if len(req.Username) < 3 {
		Fail(c, http.StatusBadRequest, "用户名至少 3 个字符")
		return
	}
	if err := service.ValidatePassword(req.Password); err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if !req.Role.IsValid() {
		Fail(c, http.StatusBadRequest, "无效的角色，可选: admin / analyst / viewer")
		return
	}

	var count int64
	h.db.Model(&model.User{}).Where("username = ?", req.Username).Count(&count)
	if count > 0 {
		Fail(c, http.StatusConflict, "用户名已存在")
		return
	}

	hash, err := crypto.HashPassword(req.Password)
	if err != nil {
		Fail(c, http.StatusInternalServerError, "密码加密失败")
		return
	}

	displayName := strings.TrimSpace(req.DisplayName)
	if displayName == "" {
		displayName = req.Username
	}
	user := model.User{
		Username:        req.Username,
		DisplayName:     displayName,
		Email:           strings.TrimSpace(req.Email),
		PasswordHash:    hash,
		Role:            req.Role,
		Active:          true,
		DailyQueryLimit: req.DailyQueryLimit,
		// The administrator knows this password, so the user must choose their own at first login.
		MustChangePassword: true,
	}
	if err := h.db.Create(&user).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "创建用户失败")
		return
	}

	actor := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(actor, "user.create", user.Username, fmt.Sprintf("创建用户，角色: %s", user.Role), c.ClientIP())
	OK(c, user)
}

type updateUserReq struct {
	DisplayName     *string     `json:"display_name"`
	Email           *string     `json:"email"`
	Role            *model.Role `json:"role"`
	Active          *bool       `json:"active"`
	DailyQueryLimit *int        `json:"daily_query_limit"`
	Unlock          *bool       `json:"unlock"` // true clears a temporary login lockout
}

func (h *UserHandler) Update(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的用户 ID")
		return
	}
	var req updateUserReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "参数格式错误")
		return
	}

	var target model.User
	if err := h.db.First(&target, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "用户不存在")
		return
	}

	actor := middleware.CurrentUser(c)
	if target.ID == actor.ID {
		if req.Active != nil && !*req.Active {
			Fail(c, http.StatusBadRequest, "不能禁用当前登录的管理员账号")
			return
		}
		if req.Role != nil && *req.Role != model.RoleAdmin {
			Fail(c, http.StatusBadRequest, "不能降级当前登录的管理员角色")
			return
		}
	}

	// Only touch the columns that were asked for: a whole-row Save would write back stale
	// password_hash / token_version values if the user changed their password in the meantime.
	updates := map[string]any{}
	if req.DisplayName != nil {
		updates["display_name"] = strings.TrimSpace(*req.DisplayName)
	}
	if req.Email != nil {
		updates["email"] = strings.TrimSpace(*req.Email)
	}
	if req.Role != nil {
		if !req.Role.IsValid() {
			Fail(c, http.StatusBadRequest, "无效的角色")
			return
		}
		updates["role"] = *req.Role
	}
	if req.Active != nil {
		updates["active"] = *req.Active
	}
	if req.DailyQueryLimit != nil && *req.DailyQueryLimit >= 0 {
		updates["daily_query_limit"] = *req.DailyQueryLimit
	}
	if len(updates) > 0 {
		if err := h.db.Transaction(func(tx *gorm.DB) error {
			if err := tx.Model(&model.User{}).Where("id = ?", target.ID).Updates(updates).Error; err != nil {
				return err
			}
			// Disabling an account also revokes its personal access tokens, so re-enabling it later
			// does not silently bring old credentials back.
			if req.Active != nil && !*req.Active {
				return service.RevokeAllAPITokens(tx, target.ID)
			}
			return nil
		}); err != nil {
			Fail(c, http.StatusInternalServerError, "更新用户失败")
			return
		}
	}
	if req.Unlock != nil && *req.Unlock {
		if err := h.authSvc.UnlockUser(target.ID); err != nil {
			Fail(c, http.StatusInternalServerError, "解锁用户失败")
			return
		}
	}
	if err := h.db.First(&target, target.ID).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "更新用户失败")
		return
	}
	h.authSvc.RecordAudit(actor, "user.update", target.Username, fmt.Sprintf("更新用户: role=%s active=%t", target.Role, target.Active), c.ClientIP())
	OK(c, target)
}

type resetPassReq struct {
	NewPassword string `json:"new_password" binding:"required"`
}

func (h *UserHandler) ResetPassword(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的用户 ID")
		return
	}
	var req resetPassReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "请填写新密码")
		return
	}
	if err := service.ValidatePassword(req.NewPassword); err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}

	var target model.User
	if err := h.db.First(&target, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "用户不存在")
		return
	}
	if err := h.authSvc.SetPasswordByAdmin(target.ID, req.NewPassword); err != nil {
		Fail(c, http.StatusInternalServerError, "重置密码失败")
		return
	}
	actor := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(actor, "user.reset_password", target.Username, "管理员重置用户密码（已撤销该用户所有会话与 API Token，下次登录须修改密码）", c.ClientIP())
	OK(c, gin.H{"reset": true})
}

func (h *UserHandler) Delete(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的用户 ID")
		return
	}
	actor := middleware.CurrentUser(c)
	if uint(id) == actor.ID {
		Fail(c, http.StatusBadRequest, "不能删除当前登录账号")
		return
	}
	var target model.User
	if err := h.db.First(&target, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "用户不存在")
		return
	}
	if err := h.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("user_id = ?", target.ID).Delete(&model.APIToken{}).Error; err != nil {
			return err
		}
		return tx.Delete(&target).Error
	}); err != nil {
		Fail(c, http.StatusInternalServerError, "删除用户失败")
		return
	}
	h.authSvc.RecordAudit(actor, "user.delete", target.Username, "删除用户", c.ClientIP())
	OK(c, gin.H{"deleted": true})
}
