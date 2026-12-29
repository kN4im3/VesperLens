package service

import (
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"vesperlens/internal/crypto"
	"vesperlens/internal/model"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	maxActiveAPITokensPerUser = 10
	defaultAPITokenDays       = 90
	maxAPITokenDays           = 365
	// Revoked / expired tokens are kept briefly so users can see what happened, then purged.
	apiTokenRetention = 30 * 24 * time.Hour
)

// APITokenService manages personal access tokens (used by scripts and the MCP server).
type APITokenService struct {
	db *gorm.DB
}

func NewAPITokenService(db *gorm.DB) *APITokenService {
	return &APITokenService{db: db}
}

// Create issues a new token for user and returns the plaintext secret, which is never retrievable again.
//
// The caller's password is required so a stolen browser session alone cannot mint a long-lived credential.
// It is checked against the row locked for this transaction, which also serialises concurrent creations
// so the per-user cap cannot be exceeded.
func (s *APITokenService) Create(userID uint, password, name string, expiresInDays int, allowLive bool) (string, *model.APIToken, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", nil, errors.New("请填写令牌名称")
	}
	if utf8.RuneCountInString(name) > 64 {
		return "", nil, errors.New("令牌名称不能超过 64 个字符")
	}
	if expiresInDays == 0 {
		expiresInDays = defaultAPITokenDays
	}
	if expiresInDays < 1 || expiresInDays > maxAPITokenDays {
		return "", nil, fmt.Errorf("有效期需在 1 到 %d 天之间", maxAPITokenDays)
	}

	plain, hash, err := crypto.NewAPIToken()
	if err != nil {
		return "", nil, err
	}
	now := time.Now()
	tok := &model.APIToken{
		UserID:    userID,
		Name:      name,
		TokenHash: hash,
		Prefix:    plain[:len(crypto.APITokenPrefix)+5],
		AllowLive: allowLive,
		ExpiresAt: now.Add(time.Duration(expiresInDays) * 24 * time.Hour),
	}

	var denied error // a refused password must still commit its failure count, so it is not returned from the transaction
	err = s.db.Transaction(func(tx *gorm.DB) error {
		var user model.User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&user, userID).Error; err != nil {
			return errors.New("用户不存在")
		}
		if !user.Active {
			return errors.New("账号已被禁用")
		}
		switch res, err := verifyPasswordCounted(tx, &user, password); {
		case err != nil:
			return err
		case res == reauthLocked:
			denied = ErrReauthLocked
			return nil
		case res == reauthWrong:
			denied = errors.New("密码不正确")
			return nil
		}

		// Housekeeping: drop long-dead tokens.
		cutoff := now.Add(-apiTokenRetention)
		if err := tx.Where("user_id = ? AND ((revoked_at IS NOT NULL AND revoked_at < ?) OR expires_at < ?)", userID, cutoff, cutoff).
			Delete(&model.APIToken{}).Error; err != nil {
			return err
		}

		var active int64
		if err := tx.Model(&model.APIToken{}).
			Where("user_id = ? AND revoked_at IS NULL AND expires_at > ?", userID, now).
			Count(&active).Error; err != nil {
			return err
		}
		if active >= maxActiveAPITokensPerUser {
			return fmt.Errorf("最多同时保留 %d 个有效令牌，请先吊销不再使用的令牌", maxActiveAPITokensPerUser)
		}
		return tx.Create(tok).Error
	})
	if err != nil {
		return "", nil, err
	}
	if denied != nil {
		return "", nil, denied
	}
	return plain, tok, nil
}

// ListForUser returns the user's tokens, newest first.
func (s *APITokenService) ListForUser(userID uint) ([]model.APIToken, error) {
	var list []model.APIToken
	err := s.db.Where("user_id = ?", userID).Order("created_at DESC, id DESC").Find(&list).Error
	return list, err
}

// ListAll is the administrator view over every user's tokens.
func (s *APITokenService) ListAll() ([]model.APIToken, error) {
	var list []model.APIToken
	if err := s.db.Order("created_at DESC, id DESC").Find(&list).Error; err != nil {
		return nil, err
	}
	names := map[uint]string{}
	for i := range list {
		uid := list[i].UserID
		if _, ok := names[uid]; !ok {
			var u model.User
			if err := s.db.Select("id", "username").First(&u, uid).Error; err == nil {
				names[uid] = u.Username
			} else {
				names[uid] = ""
			}
		}
		list[i].Username = names[uid]
	}
	return list, nil
}

// Revoke invalidates a token. When ownerID is non-nil the token must belong to that user
// (self-service); nil means an administrator revoking any token. Revoking twice is a no-op.
func (s *APITokenService) Revoke(id uint, ownerID *uint) (*model.APIToken, error) {
	var tok model.APIToken
	q := s.db.Where("id = ?", id)
	if ownerID != nil {
		q = q.Where("user_id = ?", *ownerID)
	}
	if err := q.First(&tok).Error; err != nil {
		return nil, errors.New("令牌不存在")
	}
	if tok.RevokedAt == nil {
		now := time.Now()
		if err := s.db.Model(&model.APIToken{}).Where("id = ? AND revoked_at IS NULL", tok.ID).
			Update("revoked_at", now).Error; err != nil {
			return nil, err
		}
		tok.RevokedAt = &now
	}
	return &tok, nil
}

// RevokeAllAPITokens invalidates every active token of a user (disable, delete, admin password reset, own password change).
func RevokeAllAPITokens(db *gorm.DB, userID uint) error {
	return db.Model(&model.APIToken{}).
		Where("user_id = ? AND revoked_at IS NULL", userID).
		Update("revoked_at", time.Now()).Error
}
