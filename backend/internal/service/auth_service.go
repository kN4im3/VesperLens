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
	"gorm.io/gorm/clause"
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

// afterCredentialSnapshot runs between the unlocked bcrypt check and taking the row lock in Login.
// It is a no-op in production; tests use it to deterministically interleave a password change.
var afterCredentialSnapshot = func() {}

const (
	maxFailedLogins = 5
	lockoutDuration = 15 * time.Minute
)

// ErrLoginFailed and ErrAccountLocked intentionally share one message so a response never reveals
// whether the account exists or is locked; the handler tells them apart only for the audit log.
var (
	ErrLoginFailed   = errors.New("用户名或密码错误（连续失败过多将临时锁定账号）")
	ErrAccountLocked = errors.New("用户名或密码错误（连续失败过多将临时锁定账号）")
)

func (s *AuthService) issueToken(user *model.User) (string, error) {
	now := time.Now()
	claims := middleware.Claims{
		UserID:       user.ID,
		Username:     user.Username,
		Role:         user.Role,
		TokenVersion: user.TokenVersion,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(now.Add(time.Duration(s.cfg.JWTExpireHours) * time.Hour)),
			IssuedAt:  jwt.NewNumericDate(now),
			Issuer:    "vesperlens",
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(s.cfg.JWTSecret))
}

// Login authenticates a user. After maxFailedLogins consecutive failures the account is locked for
// lockoutDuration; while locked even the correct password is refused (otherwise the lock would not
// slow guessing down). bcrypt always runs so timing does not reveal whether the user exists.
func (s *AuthService) Login(username, password string) (string, *model.User, error) {
	username = strings.TrimSpace(username)
	var user model.User
	lookupErr := s.db.Where("username = ?", username).First(&user).Error
	hash := dummyPasswordHash
	if lookupErr == nil && user.PasswordHash != "" {
		hash = user.PasswordHash
	}
	pwMatch := crypto.CheckPassword(hash, password)
	if lookupErr != nil {
		return "", nil, ErrLoginFailed
	}
	afterCredentialSnapshot()

	var outcome error
	var fresh model.User
	if err := s.db.Transaction(func(tx *gorm.DB) error {
		// Row lock so concurrent attempts cannot lose failure counts.
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&fresh, user.ID).Error; err != nil {
			return err
		}
		// The bcrypt check above used a snapshot taken before the lock. If the password was changed
		// or reset in between, that result is stale (the old password would be accepted and paired
		// with the new token version), so check again against the locked row.
		matched := pwMatch
		if fresh.PasswordHash != hash {
			matched = crypto.CheckPassword(fresh.PasswordHash, password)
		}
		now := time.Now()
		if fresh.LockedUntil != nil && fresh.LockedUntil.After(now) {
			outcome = ErrAccountLocked
			return nil
		}
		if fresh.LockedUntil != nil { // lock has expired: start counting from zero again
			fresh.FailedLoginCount = 0
			fresh.LockedUntil = nil
		}
		if !matched {
			fresh.FailedLoginCount++
			updates := map[string]any{"failed_login_count": fresh.FailedLoginCount, "locked_until": nil}
			if fresh.FailedLoginCount >= maxFailedLogins {
				until := now.Add(lockoutDuration)
				updates["locked_until"] = until
				updates["failed_login_count"] = 0
			}
			outcome = ErrLoginFailed
			return tx.Model(&model.User{}).Where("id = ?", fresh.ID).Updates(updates).Error
		}
		if !fresh.Active {
			outcome = errors.New("账号已被禁用，请联系管理员")
			return nil
		}
		fresh.LastLoginAt = &now
		return tx.Model(&model.User{}).Where("id = ?", fresh.ID).Updates(map[string]any{
			"failed_login_count": 0,
			"locked_until":       nil,
			"last_login_at":      now,
		}).Error
	}); err != nil {
		return "", nil, err
	}
	if outcome != nil {
		return "", nil, outcome
	}
	fresh.FailedLoginCount, fresh.LockedUntil = 0, nil
	token, err := s.issueToken(&fresh)
	if err != nil {
		return "", nil, err
	}
	return token, &fresh, nil
}

// ChangePassword verifies the old password, stores the new one, revokes every previously issued
// session (token_version bump) and every personal API token, and returns a fresh token so the caller
// stays signed in. Wrong old passwords count towards the login lockout.
//
// Everything happens under a row lock: the old password is checked against the locked row (so two
// concurrent changes cannot both succeed with the same old password) and the returned token is bound
// to the exact version this update produced (not a later one written by someone else).
func (s *AuthService) ChangePassword(userID uint, oldPass, newPass string) (string, error) {
	if err := ValidatePassword(newPass); err != nil {
		return "", err
	}
	if oldPass == newPass {
		return "", errors.New("新密码不能与原密码相同")
	}
	if crypto.IsKnownDefaultPassword(newPass) {
		return "", errors.New("新密码不能使用公开的默认密码")
	}
	newHash, err := crypto.HashPassword(newPass)
	if err != nil {
		return "", err
	}

	var token string
	var denied error // committed with the failure count, so not returned from the transaction
	if err := s.db.Transaction(func(tx *gorm.DB) error {
		var user model.User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&user, userID).Error; err != nil {
			return errors.New("用户不存在")
		}
		switch res, err := verifyPasswordCounted(tx, &user, oldPass); {
		case err != nil:
			return err
		case res == reauthLocked:
			denied = ErrReauthLocked
			return nil
		case res == reauthWrong:
			denied = errors.New("原密码不正确")
			return nil
		}
		user.TokenVersion++
		user.PasswordHash = newHash
		user.MustChangePassword = false
		user.FailedLoginCount = 0
		user.LockedUntil = nil
		if err := tx.Model(&model.User{}).Where("id = ?", user.ID).Updates(map[string]any{
			"password_hash":        newHash,
			"token_version":        user.TokenVersion,
			"must_change_password": false,
			"failed_login_count":   0,
			"locked_until":         nil,
		}).Error; err != nil {
			return err
		}
		// A password change is the "my credentials may be exposed" lever: tokens minted under the old
		// password go too (create a new one afterwards), just like on an administrator reset.
		if err := RevokeAllAPITokens(tx, userID); err != nil {
			return err
		}
		t, err := s.issueToken(&user)
		token = t
		return err
	}); err != nil {
		return "", err
	}
	if denied != nil {
		return "", denied
	}
	return token, nil
}

// SetPasswordByAdmin replaces a user's password on behalf of an administrator. All of the user's
// sessions are revoked, any lockout is cleared, and the user must choose their own password at the
// next login because the administrator knows the temporary one.
func (s *AuthService) SetPasswordByAdmin(userID uint, newPass string) error {
	if err := ValidatePassword(newPass); err != nil {
		return err
	}
	hash, err := crypto.HashPassword(newPass)
	if err != nil {
		return err
	}
	// An administrator reset is the "this account may be compromised" lever, so it also revokes the
	// user's personal access tokens, not just their browser sessions.
	return s.db.Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&model.User{}).Where("id = ?", userID).Updates(map[string]any{
			"password_hash":        hash,
			"token_version":        gorm.Expr("token_version + 1"),
			"must_change_password": true,
			"failed_login_count":   0,
			"locked_until":         nil,
		})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return errors.New("用户不存在")
		}
		return RevokeAllAPITokens(tx, userID)
	})
}

// UnlockUser clears a temporary lockout immediately.
func (s *AuthService) UnlockUser(userID uint) error {
	return s.db.Model(&model.User{}).Where("id = ?", userID).Updates(map[string]any{
		"failed_login_count": 0,
		"locked_until":       nil,
	}).Error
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
