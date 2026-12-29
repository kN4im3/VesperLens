package service

import (
	"errors"
	"time"

	"vesperlens/internal/crypto"
	"vesperlens/internal/model"

	"gorm.io/gorm"
)

// ErrReauthLocked is returned when an already signed-in user is asked for their password again (to create an
// API token or change the password) but the account is temporarily locked by too many wrong guesses.
var ErrReauthLocked = errors.New("密码错误次数过多，账号已临时锁定，请稍后再试")

type reauthOutcome int

const (
	reauthOK reauthOutcome = iota
	reauthWrong
	reauthLocked
)

// verifyPasswordCounted checks a password a signed-in user re-enters for a sensitive action. Wrong guesses count
// towards the same temporary lockout as Login (same counter, same threshold, same duration), so a stolen browser
// session cannot be used as an unthrottled oracle for the account password through these endpoints.
//
// user must be the row locked FOR UPDATE inside tx. A wrong or locked result is not an error: the caller has to
// return nil from the transaction so the updated failure count is committed, and report the outcome afterwards.
// While locked the password is not even compared, so the lock is not a way to test guesses.
func verifyPasswordCounted(tx *gorm.DB, user *model.User, password string) (reauthOutcome, error) {
	now := time.Now()
	if user.LockedUntil != nil && user.LockedUntil.After(now) {
		return reauthLocked, nil
	}
	count := user.FailedLoginCount
	if user.LockedUntil != nil { // an expired lock: start counting from zero again
		count = 0
	}

	if !crypto.CheckPassword(user.PasswordHash, password) {
		count++
		updates := map[string]any{"failed_login_count": count, "locked_until": nil}
		if count >= maxFailedLogins {
			updates["locked_until"] = now.Add(lockoutDuration)
			updates["failed_login_count"] = 0
		}
		if err := tx.Model(&model.User{}).Where("id = ?", user.ID).Updates(updates).Error; err != nil {
			return reauthWrong, err
		}
		return reauthWrong, nil
	}

	if count != 0 || user.LockedUntil != nil {
		if err := tx.Model(&model.User{}).Where("id = ?", user.ID).
			Updates(map[string]any{"failed_login_count": 0, "locked_until": nil}).Error; err != nil {
			return reauthOK, err
		}
		user.FailedLoginCount, user.LockedUntil = 0, nil
	}
	return reauthOK, nil
}
