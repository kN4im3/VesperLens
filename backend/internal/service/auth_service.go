package service

import (
	"errors"
	"strings"
	"time"

	"cyberlens/internal/config"
	"cyberlens/internal/crypto"
	"cyberlens/internal/middleware"
	"cyberlens/internal/model"

	"github.com/golang-jwt/jwt/v5"
	"gorm.io/gorm"
)

type AuthService struct {
	db  *gorm.DB
	cfg *config.Config
}

func NewAuthService(db *gorm.DB, cfg *config.Config) *AuthService {
	return &AuthService{db: db, cfg: cfg}
}

func (s *AuthService) Login(username, password string) (string, *model.User, error) {
	username = strings.TrimSpace(username)
	var user model.User
	if err := s.db.Where("username = ?", username).First(&user).Error; err != nil {
		return "", nil, errors.New("用户名或密码错误")
	}
	if !user.Active {
		return "", nil, errors.New("账号已被禁用，请联系管理员")
	}
	if !crypto.CheckPassword(user.PasswordHash, password) {
		return "", nil, errors.New("用户名或密码错误")
	}

	now := time.Now()
	user.LastLoginAt = &now
	_ = s.db.Model(&user).Update("last_login_at", now).Error

	expires := now.Add(time.Duration(s.cfg.JWTExpireHours) * time.Hour)
	claims := middleware.Claims{
		UserID:   user.ID,
		Username: user.Username,
		Role:     user.Role,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(expires),
			IssuedAt:  jwt.NewNumericDate(now),
			Issuer:    "cyberlens",
		},
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString([]byte(s.cfg.JWTSecret))
	if err != nil {
		return "", nil, err
	}
	return signed, &user, nil
}

func (s *AuthService) ChangePassword(userID uint, oldPass, newPass string) error {
	if len(newPass) < 8 {
		return errors.New("新密码长度不能少于 8 位")
	}
	var user model.User
	if err := s.db.First(&user, userID).Error; err != nil {
		return errors.New("用户不存在")
	}
	if !crypto.CheckPassword(user.PasswordHash, oldPass) {
		return errors.New("原密码不正确")
	}
	hash, err := crypto.HashPassword(newPass)
	if err != nil {
		return err
	}
	return s.db.Model(&user).Update("password_hash", hash).Error
}

func (s *AuthService) RecordAudit(user *model.User, action, target, detail, ip string) {
	var uid uint
	var uname string
	if user != nil {
		uid = user.ID
		uname = user.Username
	}
	_ = s.db.Create(&model.AuditLog{
		UserID:   uid,
		Username: uname,
		Action:   action,
		Target:   target,
		Detail:   detail,
		IP:       ip,
	}).Error
}
