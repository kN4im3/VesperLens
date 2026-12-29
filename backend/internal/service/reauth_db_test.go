package service

import (
	"errors"
	"sync"
	"testing"
	"time"

	"vesperlens/internal/model"
)

func failedCount(t *testing.T, s *AuthService, id uint) (int, *time.Time) {
	t.Helper()
	var u model.User
	if err := s.db.First(&u, id).Error; err != nil {
		t.Fatal(err)
	}
	return u.FailedLoginCount, u.LockedUntil
}

func activeTokens(t *testing.T, s *AuthService, id uint) int64 {
	t.Helper()
	var n int64
	s.db.Model(&model.APIToken{}).Where("user_id = ? AND revoked_at IS NULL", id).Count(&n)
	return n
}

// Changing your own password revokes every personal API token (the administrator reset already did), and only
// that user's. A token minted afterwards works normally.
func TestChangePasswordRevokesAPITokens(t *testing.T) {
	s, db := newAuthTestSvc(t)
	ts := NewAPITokenService(db)
	u := mustUser(t, db, "pam", "Pam-Password-1", model.RoleAnalyst, true)
	other := mustUser(t, db, "otto", "Otto-Password-1", model.RoleAnalyst, true)
	for i := 0; i < 2; i++ {
		if _, _, err := ts.Create(u.ID, "Pam-Password-1", "mine", 30, false); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err := ts.Create(other.ID, "Otto-Password-1", "theirs", 30, false); err != nil {
		t.Fatal(err)
	}

	// A failed change must not revoke anything.
	if _, err := s.ChangePassword(u.ID, "not-the-password-1", "Pam-New-Password-2"); err == nil {
		t.Fatal("wrong old password must fail")
	}
	if n := activeTokens(t, s, u.ID); n != 2 {
		t.Fatalf("a rejected change must leave tokens alone, %d active", n)
	}

	if _, err := s.ChangePassword(u.ID, "Pam-Password-1", "Pam-New-Password-2"); err != nil {
		t.Fatal(err)
	}
	if n := activeTokens(t, s, u.ID); n != 0 {
		t.Fatalf("changing the password must revoke the user's API tokens, %d still active", n)
	}
	if n := activeTokens(t, s, other.ID); n != 1 {
		t.Fatalf("another user's tokens must be untouched, %d active", n)
	}
	if _, _, err := ts.Create(u.ID, "Pam-New-Password-2", "after", 30, false); err != nil {
		t.Fatalf("a fresh token must be creatable with the new password: %v", err)
	}
	if n := activeTokens(t, s, u.ID); n != 1 {
		t.Fatalf("expected exactly the new token, %d active", n)
	}
}

// Wrong passwords at token creation feed the same lockout as login: the failure counts are really committed (the
// refusal is not a rolled-back error), the account locks at the same threshold, the correct password is then refused
// and no token appears, and the lock applies to login as well.
func TestTokenCreateWrongPasswordsCountTowardsLockout(t *testing.T) {
	s, db := newAuthTestSvc(t)
	ts := NewAPITokenService(db)
	u := mustUser(t, db, "quin", "Quin-Password-1", model.RoleAnalyst, true)

	if _, _, err := ts.Create(u.ID, "wrong-password-x", "t", 30, false); err == nil || errors.Is(err, ErrReauthLocked) {
		t.Fatalf("first wrong guess is a plain wrong-password error: %v", err)
	}
	if c, _ := failedCount(t, s, u.ID); c != 1 {
		t.Fatalf("the failure must be committed, got count %d", c)
	}
	for i := 1; i < maxFailedLogins; i++ {
		_, _, _ = ts.Create(u.ID, "wrong-password-x", "t", 30, false)
	}
	c, lockedUntil := failedCount(t, s, u.ID)
	if lockedUntil == nil || !lockedUntil.After(time.Now().Add(lockoutDuration-time.Minute)) || c != 0 {
		t.Fatalf("account must be locked for ~%s after %d failures, got count=%d until=%v", lockoutDuration, maxFailedLogins, c, lockedUntil)
	}

	if _, _, err := ts.Create(u.ID, "Quin-Password-1", "t", 30, false); !errors.Is(err, ErrReauthLocked) {
		t.Fatalf("the correct password must be refused while locked, got %v", err)
	}
	if n := activeTokens(t, s, u.ID); n != 0 {
		t.Fatalf("no token may be issued while locked, %d exist", n)
	}
	if _, _, err := s.Login("quin", "Quin-Password-1"); !errors.Is(err, ErrAccountLocked) {
		t.Fatalf("the lock is shared with login: %v", err)
	}
	// Attempts during the lock do not extend it.
	before := *lockedUntil
	_, _, _ = ts.Create(u.ID, "wrong-password-x", "t", 30, false)
	if _, after := failedCount(t, s, u.ID); after == nil || !after.Equal(before) {
		t.Fatal("attempts during a lock must not extend it")
	}

	// Lock expires: works again and the counters are clean.
	db.Model(&model.User{}).Where("id = ?", u.ID).Update("locked_until", time.Now().Add(-time.Second))
	if _, _, err := ts.Create(u.ID, "Quin-Password-1", "t", 30, false); err != nil {
		t.Fatalf("must work once the lock expired: %v", err)
	}
	if c, l := failedCount(t, s, u.ID); c != 0 || l != nil {
		t.Fatalf("success must reset lockout state: %d %v", c, l)
	}
}

func TestTokenCreateSuccessResetsPartialFailureCount(t *testing.T) {
	s, db := newAuthTestSvc(t)
	ts := NewAPITokenService(db)
	u := mustUser(t, db, "rhea", "Rhea-Password-1", model.RoleAnalyst, true)
	for i := 0; i < maxFailedLogins-1; i++ {
		_, _, _ = ts.Create(u.ID, "wrong-password-x", "t", 30, false)
	}
	if c, _ := failedCount(t, s, u.ID); c != maxFailedLogins-1 {
		t.Fatalf("expected %d counted failures, got %d", maxFailedLogins-1, c)
	}
	if _, _, err := ts.Create(u.ID, "Rhea-Password-1", "t", 30, false); err != nil {
		t.Fatal(err)
	}
	if c, _ := failedCount(t, s, u.ID); c != 0 {
		t.Fatalf("a correct password must reset the count, got %d", c)
	}
	// So four more wrong guesses do not lock (it would have, had the count carried over).
	for i := 0; i < maxFailedLogins-1; i++ {
		_, _, _ = ts.Create(u.ID, "wrong-password-x", "t", 30, false)
	}
	if _, l := failedCount(t, s, u.ID); l != nil {
		t.Fatal("count must have restarted from zero")
	}
}

// The old password prompt of the change-password endpoint is the same oracle and gets the same protection; a
// refused change leaves password and tokens untouched.
func TestChangePasswordWrongOldPasswordsLockTheAccount(t *testing.T) {
	s, db := newAuthTestSvc(t)
	ts := NewAPITokenService(db)
	u := mustUser(t, db, "sol", "Sol-Password-1", model.RoleAnalyst, true)
	if _, _, err := ts.Create(u.ID, "Sol-Password-1", "keep", 30, false); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < maxFailedLogins; i++ {
		if _, err := s.ChangePassword(u.ID, "wrong-password-x", "Sol-New-Password-2"); err == nil {
			t.Fatal("wrong old password must fail")
		}
	}
	if _, err := s.ChangePassword(u.ID, "Sol-Password-1", "Sol-New-Password-2"); !errors.Is(err, ErrReauthLocked) {
		t.Fatalf("correct old password must be refused while locked: %v", err)
	}
	if _, _, err := s.Login("sol", "Sol-Password-1"); !errors.Is(err, ErrAccountLocked) {
		t.Fatalf("lock is shared with login: %v", err)
	}
	if n := activeTokens(t, s, u.ID); n != 1 {
		t.Fatalf("a refused change must not revoke tokens, %d active", n)
	}
	db.Model(&model.User{}).Where("id = ?", u.ID).Update("locked_until", time.Now().Add(-time.Second))
	if _, _, err := s.Login("sol", "Sol-Password-1"); err != nil {
		t.Fatalf("the old password must still be valid after refused changes: %v", err)
	}
}

// Concurrent guessing cannot get more than maxFailedLogins attempts out of one lock: the rows are serialised, so
// exactly that many are judged "wrong" and every other attempt is refused as locked.
func TestTokenCreateLockoutUnderConcurrentGuessing(t *testing.T) {
	s, db := newAuthTestSvc(t)
	ts := NewAPITokenService(db)
	u := mustUser(t, db, "uma", "Uma-Password-1", model.RoleAnalyst, true)

	const tries = 24
	var wg sync.WaitGroup
	var mu sync.Mutex
	wrong, locked := 0, 0
	for i := 0; i < tries; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _, err := ts.Create(u.ID, "wrong-password-x", "t", 30, false)
			mu.Lock()
			defer mu.Unlock()
			if errors.Is(err, ErrReauthLocked) {
				locked++
			} else if err != nil {
				wrong++
			}
		}()
	}
	wg.Wait()
	if wrong != maxFailedLogins || locked != tries-maxFailedLogins {
		t.Fatalf("exactly %d guesses may be evaluated per lock, got wrong=%d locked=%d", maxFailedLogins, wrong, locked)
	}
	if _, l := failedCount(t, s, u.ID); l == nil {
		t.Fatal("account must end up locked")
	}
}
