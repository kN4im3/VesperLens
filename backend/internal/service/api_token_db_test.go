package service

import (
	"strings"
	"sync"
	"testing"
	"time"

	"vesperlens/internal/crypto"
	"vesperlens/internal/model"
)

func TestAPITokenCreateValidation(t *testing.T) {
	_, db := newAuthTestSvc(t)
	s := NewAPITokenService(db)
	u := mustUser(t, db, "tina", "Tina-Password-1", model.RoleAnalyst, true)
	off := mustUser(t, db, "off", "Off-Password-1", model.RoleAnalyst, false)

	cases := map[string]struct {
		uid      uint
		pw, name string
		days     int
	}{
		"wrong password":  {u.ID, "bad-password-1", "ok", 30},
		"empty name":      {u.ID, "Tina-Password-1", "   ", 30},
		"name too long":   {u.ID, "Tina-Password-1", strings.Repeat("名", 65), 30},
		"negative expiry": {u.ID, "Tina-Password-1", "ok", -1},
		"expiry too long": {u.ID, "Tina-Password-1", "ok", maxAPITokenDays + 1},
		"disabled user":   {off.ID, "Off-Password-1", "ok", 30},
		"missing user":    {9999, "x", "ok", 30},
	}
	for name, c := range cases {
		if plain, _, err := s.Create(c.uid, c.pw, c.name, c.days, false); err == nil || plain != "" {
			t.Errorf("%s must be rejected", name)
		}
	}
	var n int64
	db.Model(&model.APIToken{}).Count(&n)
	if n != 0 {
		t.Fatalf("rejected requests must not create rows, found %d", n)
	}

	plain, tok, err := s.Create(u.ID, "Tina-Password-1", "  CI agent  ", 0, false)
	if err != nil {
		t.Fatal(err)
	}
	if tok.Name != "CI agent" || tok.AllowLive {
		t.Fatalf("unexpected token: %+v", tok)
	}
	if !strings.HasPrefix(plain, crypto.APITokenPrefix) || len(plain) < 40 {
		t.Fatalf("token looks too weak: %q", plain)
	}
	if !strings.HasPrefix(plain, tok.Prefix) || tok.Prefix == plain {
		t.Fatalf("prefix must be a short lead-in of the token: %q / %q", tok.Prefix, plain)
	}
	if d := time.Until(tok.ExpiresAt); d < 89*24*time.Hour || d > 91*24*time.Hour {
		t.Fatalf("default expiry should be 90 days, got %v", d)
	}
	// Two tokens never collide and never repeat.
	plain2, _, _ := s.Create(u.ID, "Tina-Password-1", "second", 1, true)
	if plain2 == plain {
		t.Fatal("tokens must be unique")
	}
}

// Parallel creations must not be able to slip past the per-user cap.
func TestAPITokenCapHoldsUnderConcurrency(t *testing.T) {
	_, db := newAuthTestSvc(t)
	s := NewAPITokenService(db)
	u := mustUser(t, db, "cap", "Cap-Password-1", model.RoleAnalyst, true)
	other := mustUser(t, db, "other", "Other-Password-1", model.RoleAnalyst, true)

	var wg sync.WaitGroup
	var mu sync.Mutex
	ok := 0
	for i := 0; i < 24; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, _, err := s.Create(u.ID, "Cap-Password-1", "t", 30, false); err == nil {
				mu.Lock()
				ok++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if ok != maxActiveAPITokensPerUser {
		t.Fatalf("exactly %d concurrent creations may succeed, %d did", maxActiveAPITokensPerUser, ok)
	}
	// The cap is per user, and revoking frees a slot; expired/revoked tokens do not count.
	if _, _, err := s.Create(other.ID, "Other-Password-1", "t", 30, false); err != nil {
		t.Fatalf("another user is unaffected by the cap: %v", err)
	}
	list, _ := s.ListForUser(u.ID)
	if _, err := s.Revoke(list[0].ID, &u.ID); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Create(u.ID, "Cap-Password-1", "t", 30, false); err != nil {
		t.Fatalf("revoking a token should free a slot: %v", err)
	}
	if _, _, err := s.Create(u.ID, "Cap-Password-1", "t", 30, false); err == nil {
		t.Fatal("cap must apply again once full")
	}
}

func TestAPITokenRevokeOwnershipAndIdempotence(t *testing.T) {
	_, db := newAuthTestSvc(t)
	s := NewAPITokenService(db)
	a := mustUser(t, db, "a", "A-Password-12", model.RoleAnalyst, true)
	b := mustUser(t, db, "b", "B-Password-12", model.RoleAnalyst, true)
	_, tok, _ := s.Create(a.ID, "A-Password-12", "t", 30, false)

	if _, err := s.Revoke(tok.ID, &b.ID); err == nil {
		t.Fatal("a user must not revoke someone else's token")
	}
	first, err := s.Revoke(tok.ID, &a.ID)
	if err != nil || first.RevokedAt == nil {
		t.Fatalf("owner revoke failed: %v", err)
	}
	stamp := first.RevokedAt.Truncate(time.Microsecond) // PostgreSQL stores microseconds
	second, err := s.Revoke(tok.ID, nil)                // admin, already revoked
	if err != nil || second.RevokedAt == nil || !second.RevokedAt.Truncate(time.Microsecond).Equal(stamp) {
		t.Fatalf("revoking twice must keep the original timestamp: %v %v", err, second)
	}
	if _, err := s.Revoke(424242, nil); err == nil {
		t.Fatal("unknown token must error")
	}
}

func TestAPITokenHousekeepingDropsOnlyLongDeadTokens(t *testing.T) {
	_, db := newAuthTestSvc(t)
	s := NewAPITokenService(db)
	u := mustUser(t, db, "hk", "Hk-Password-12", model.RoleAnalyst, true)
	old := time.Now().Add(-40 * 24 * time.Hour)
	recent := time.Now().Add(-2 * 24 * time.Hour)
	mk := func(name string, expires time.Time, revoked *time.Time) uint {
		tk := &model.APIToken{UserID: u.ID, Name: name, TokenHash: crypto.HashAPIToken(name), Prefix: "vl_x", ExpiresAt: expires, RevokedAt: revoked}
		if err := db.Create(tk).Error; err != nil {
			t.Fatal(err)
		}
		return tk.ID
	}
	oldExpired := mk("old-expired", old, nil)
	oldRevoked := mk("old-revoked", time.Now().Add(24*time.Hour), &old)
	recentRevoked := mk("recent-revoked", time.Now().Add(24*time.Hour), &recent)
	recentExpired := mk("recent-expired", recent, nil)

	if _, _, err := s.Create(u.ID, "Hk-Password-12", "new", 30, false); err != nil {
		t.Fatal(err)
	}
	exists := func(id uint) bool {
		var n int64
		db.Model(&model.APIToken{}).Where("id = ?", id).Count(&n)
		return n == 1
	}
	if exists(oldExpired) || exists(oldRevoked) {
		t.Fatal("tokens dead for more than 30 days should be purged")
	}
	if !exists(recentRevoked) || !exists(recentExpired) {
		t.Fatal("recently dead tokens stay visible to the user")
	}
}
