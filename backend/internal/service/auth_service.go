package service

import (
	"errors"
	"strings"
	"time"

	"vesperlens/internal/config"
	"vesperlens/internal/crypto"
	"vesperlens/internal/middleware"
	"vesperlens/internal/model"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

// dummyPasswordHash ensures constant-time bcrypt work even when the requested user does not exist.
var dummyPasswordHash = func() string {
	b, _ := bcrypt.GenerateFromPassword([]byte("vesperlens-dummy-password"), bcrypt.DefaultCost)
	return string(b)
}()

// ValidatePassword checks minimum complexity and avoids bcrypt's silent 72-byte truncation.
func ValidatePassword(pw string) error {
	if len(pw) < 8 {
		return errors.New("密码长度不能少于 8 位")
	}
	if len([]byte(pw)) > 72 {
		return errors.New("密码长度不能超过 72 字节")
	}
	return nil
}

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
	err := s.db.Where("username = ?", username).First(&user).Error
	hash := dummyPasswordHash
	if err == nil && user.PasswordHash != "" {
		hash = user.PasswordHash
	}
	pwMatch := crypto.CheckPassword(hash, password)
	if err != nil || !pwMatch {
		return "", nil, errors.New("用户名或密码错误")
	}
	if !user.Active {
		return "", nil, errors.New("账号已被禁用，请联系管理员")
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
			Issuer:    "vesperlens",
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
	if err := ValidatePassword(newPass); err != nil {
		return err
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
