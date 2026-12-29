package service

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"vesperlens/internal/config"
	"vesperlens/internal/crypto"
	"vesperlens/internal/middleware"
	"vesperlens/internal/model"
	"vesperlens/internal/testutil"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"gorm.io/gorm"
)

const testJWTSecret = "integration-test-jwt-secret-0123456789"

func newAuthTestSvc(t *testing.T) (*AuthService, *gorm.DB) {
	t.Helper()
	db := testutil.NewDB(t)
	return NewAuthService(db, &config.Config{JWTSecret: testJWTSecret, JWTExpireHours: 1}), db
}

func mustUser(t *testing.T, db *gorm.DB, username, password string, role model.Role, active bool) *model.User {
	t.Helper()
	hash, err := crypto.HashPassword(password)
	if err != nil {
		t.Fatal(err)
	}
	u := &model.User{Username: username, PasswordHash: hash, Role: role, Active: true}
	if err := db.Create(u).Error; err != nil {
		t.Fatal(err)
	}
	if !active { // gorm skips zero-value bools on create when a default tag exists
		if err := db.Model(u).Update("active", false).Error; err != nil {
			t.Fatal(err)
		}
	}
	return u
}

func TestLoginRules(t *testing.T) {
	s, db := newAuthTestSvc(t)
	mustUser(t, db, "alice", "Correct-Horse-1", model.RoleAnalyst, true)
	mustUser(t, db, "bob", "Correct-Horse-2", model.RoleViewer, false)

	if tok, u, err := s.Login(" alice ", "Correct-Horse-1"); err != nil || tok == "" || u.Username != "alice" || u.LastLoginAt == nil {
		t.Fatalf("valid login failed: %v %v", u, err)
	}
	for name, c := range map[string][2]string{
		"wrong password": {"alice", "nope-nope-nope"},
		"unknown user":   {"ghost", "Correct-Horse-1"},
		"disabled user":  {"bob", "Correct-Horse-2"},
	} {
		if tok, _, err := s.Login(c[0], c[1]); err == nil || tok != "" {
			t.Fatalf("%s must be rejected", name)
		}
	}
	// The error for wrong password and unknown user must be identical (no user enumeration).
	_, _, e1 := s.Login("alice", "wrong-password-1")
	_, _, e2 := s.Login("ghost", "wrong-password-1")
	if e1 == nil || e2 == nil || e1.Error() != e2.Error() {
		t.Fatalf("login errors must not reveal whether the user exists: %v / %v", e1, e2)
	}
}

func TestChangePassword(t *testing.T) {
	s, db := newAuthTestSvc(t)
	u := mustUser(t, db, "carol", "Old-Password-1", model.RoleAnalyst, true)

	if _, err := s.ChangePassword(u.ID, "bad-old-password", "New-Password-1"); err == nil {
		t.Fatal("wrong old password must be rejected")
	}
	if _, err := s.ChangePassword(u.ID, "Old-Password-1", "short"); err == nil {
		t.Fatal("weak new password must be rejected")
	}
	if _, err := s.ChangePassword(u.ID, "Old-Password-1", "Old-Password-1"); err == nil {
		t.Fatal("reusing the old password must be rejected")
	}
	if _, err := s.ChangePassword(u.ID, "Old-Password-1", "VesperLens@2026"); err == nil {
		t.Fatal("a publicly known default password must be rejected")
	}
	if tok, err := s.ChangePassword(u.ID, "Old-Password-1", "New-Password-1"); err != nil || tok == "" {
		t.Fatalf("change failed: %q %v", tok, err)
	}
	if _, _, err := s.Login("carol", "Old-Password-1"); err == nil {
		t.Fatal("old password must stop working")
	}
	if _, _, err := s.Login("carol", "New-Password-1"); err != nil {
		t.Fatalf("new password must work: %v", err)
	}
}

// End-to-end: a token issued by Login is accepted by the real middleware, and account changes
// in the database take effect on the very next request (role demotion, disable, delete).
func TestIssuedTokenAgainstMiddlewareHonoursAccountChanges(t *testing.T) {
	gin.SetMode(gin.TestMode)
	s, db := newAuthTestSvc(t)
	u := mustUser(t, db, "dave", "Dave-Password-1", model.RoleAdmin, true)
	token, _, err := s.Login("dave", "Dave-Password-1")
	if err != nil {
		t.Fatal(err)
	}

	r := gin.New()
	r.GET("/me", middleware.AuthRequired(testJWTSecret, db), func(c *gin.Context) { c.String(200, "ok") })
	r.GET("/admin", middleware.AuthRequired(testJWTSecret, db), middleware.RequireRoles(model.RoleAdmin), func(c *gin.Context) { c.String(200, "ok") })
	call := func(path string) int {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w.Code
	}

	if call("/me") != 200 || call("/admin") != 200 {
		t.Fatal("fresh admin token must be accepted")
	}
	db.Model(u).Update("role", model.RoleViewer)
	if got := call("/admin"); got != http.StatusForbidden {
		t.Fatalf("demotion must apply immediately even though the token still says admin, got %d", got)
	}
	db.Model(u).Update("active", false)
	if got := call("/me"); got != http.StatusForbidden {
		t.Fatalf("disabled account must be refused immediately, got %d", got)
	}
	db.Delete(u)
	if got := call("/me"); got != http.StatusUnauthorized {
		t.Fatalf("deleted account must be refused, got %d", got)
	}
}

func newAuthRouter(db *gorm.DB) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	g := r.Group("/api/v1", middleware.AuthRequired(testJWTSecret, db))
	g.GET("/auth/me", func(c *gin.Context) { c.String(200, "ok") })
	g.POST("/auth/password", func(c *gin.Context) { c.String(200, "ok") })
	g.GET("/search/presets", func(c *gin.Context) { c.String(200, "ok") })
	return r
}

func callAPI(r *gin.Engine, method, path, token string) (int, string) {
	req := httptest.NewRequest(method, path, nil)
	req.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w.Code, w.Body.String()
}

func TestLoginLockoutAfterRepeatedFailures(t *testing.T) {
	s, db := newAuthTestSvc(t)
	u := mustUser(t, db, "erin", "Erin-Password-1", model.RoleAnalyst, true)
	mustUser(t, db, "frank", "Frank-Password-1", model.RoleAnalyst, true)

	for i := 0; i < maxFailedLogins; i++ {
		if _, _, err := s.Login("erin", "wrong-password-x"); err == nil {
			t.Fatal("wrong password must fail")
		}
	}
	// Locked: even the correct password is refused, and the message is the generic one.
	_, _, lockedErr := s.Login("erin", "Erin-Password-1")
	_, _, wrongErr := s.Login("nobody", "whatever-password")
	if lockedErr == nil || !errors.Is(lockedErr, ErrAccountLocked) {
		t.Fatalf("locked account must refuse the correct password: %v", lockedErr)
	}
	if lockedErr.Error() != wrongErr.Error() {
		t.Fatalf("lock must be indistinguishable from a wrong password: %q vs %q", lockedErr, wrongErr)
	}
	var row model.User
	db.First(&row, u.ID)
	if row.LockedUntil == nil || !row.LockedUntil.After(time.Now().Add(lockoutDuration-time.Minute)) {
		t.Fatalf("locked_until not set to ~%s ahead: %v", lockoutDuration, row.LockedUntil)
	}
	// Attempts during the lock must not extend it.
	before := *row.LockedUntil
	_, _, _ = s.Login("erin", "wrong-password-x")
	db.First(&row, u.ID)
	if !row.LockedUntil.Equal(before) {
		t.Fatal("attempts during a lock must not extend it")
	}
	// Other accounts are unaffected.
	if _, _, err := s.Login("frank", "Frank-Password-1"); err != nil {
		t.Fatalf("other users must not be locked: %v", err)
	}

	// Once the lock expires the user can log in again and the counters reset.
	db.Model(&row).Update("locked_until", time.Now().Add(-time.Second))
	if _, _, err := s.Login("erin", "Erin-Password-1"); err != nil {
		t.Fatalf("login must work after the lock expires: %v", err)
	}
	var after model.User // fresh value: gorm does not blank pointer fields that read back as NULL
	db.First(&after, u.ID)
	if after.FailedLoginCount != 0 || after.LockedUntil != nil {
		t.Fatalf("success must reset lockout state: %+v", after)
	}
}

func TestLoginFailureCountResetsOnSuccessAndAfterExpiredLock(t *testing.T) {
	s, db := newAuthTestSvc(t)
	u := mustUser(t, db, "gina", "Gina-Password-1", model.RoleViewer, true)
	for i := 0; i < maxFailedLogins-1; i++ {
		_, _, _ = s.Login("gina", "wrong-password-x")
	}
	if _, _, err := s.Login("gina", "Gina-Password-1"); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < maxFailedLogins-1; i++ {
		_, _, _ = s.Login("gina", "wrong-password-x")
	}
	if _, _, err := s.Login("gina", "Gina-Password-1"); err != nil {
		t.Fatalf("failures separated by a success must not accumulate: %v", err)
	}

	// An expired lock restarts the count at 1 instead of re-locking on the first new failure.
	db.Model(&model.User{}).Where("id = ?", u.ID).Updates(map[string]any{"failed_login_count": 0, "locked_until": time.Now().Add(-time.Minute)})
	_, _, _ = s.Login("gina", "wrong-password-x")
	var row model.User
	db.First(&row, u.ID)
	if row.LockedUntil != nil || row.FailedLoginCount != 1 {
		t.Fatalf("after an expired lock one failure must count as 1: %+v", row)
	}
}

func TestLoginLockoutUnderConcurrentGuessing(t *testing.T) {
	s, db := newAuthTestSvc(t)
	u := mustUser(t, db, "hank", "Hank-Password-1", model.RoleAnalyst, true)
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _, _ = s.Login("hank", "wrong-password-x")
		}()
	}
	wg.Wait()
	var row model.User
	db.First(&row, u.ID)
	if row.LockedUntil == nil || !row.LockedUntil.After(time.Now()) {
		t.Fatalf("20 parallel guesses must lock the account: %+v", row)
	}
	if _, _, err := s.Login("hank", "Hank-Password-1"); err == nil {
		t.Fatal("a locked account must refuse even the right password")
	}
}

func TestChangePasswordRevokesOtherSessionsButKeepsCurrent(t *testing.T) {
	s, db := newAuthTestSvc(t)
	r := newAuthRouter(db)
	u := mustUser(t, db, "ivy", "Ivy-Password-1", model.RoleAnalyst, true)

	laptop, _, _ := s.Login("ivy", "Ivy-Password-1")
	phone, _, _ := s.Login("ivy", "Ivy-Password-1")
	if code, _ := callAPI(r, "GET", "/api/v1/search/presets", laptop); code != 200 {
		t.Fatalf("fresh token must work, got %d", code)
	}
	fresh, err := s.ChangePassword(u.ID, "Ivy-Password-1", "Ivy-New-Password-2")
	if err != nil {
		t.Fatal(err)
	}
	for name, tok := range map[string]string{"laptop": laptop, "phone": phone} {
		if code, _ := callAPI(r, "GET", "/api/v1/search/presets", tok); code != http.StatusUnauthorized {
			t.Fatalf("%s token must be revoked by the password change, got %d", name, code)
		}
	}
	if code, _ := callAPI(r, "GET", "/api/v1/search/presets", fresh); code != 200 {
		t.Fatalf("the token returned by ChangePassword must keep the session alive, got %d", code)
	}
}

func TestLegacyTokensWithoutVersionStillWorkUntilFirstBump(t *testing.T) {
	_, db := newAuthTestSvc(t)
	r := newAuthRouter(db)
	u := mustUser(t, db, "jack", "Jack-Password-1", model.RoleAnalyst, true)
	claims := middleware.Claims{UserID: u.ID, Username: "jack", Role: model.RoleAnalyst, RegisteredClaims: jwt.RegisteredClaims{
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)), Issuer: "vesperlens"}}
	legacy, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(testJWTSecret))
	if code, _ := callAPI(r, "GET", "/api/v1/search/presets", legacy); code != 200 {
		t.Fatalf("pre-upgrade tokens (no tv claim) must keep working, got %d", code)
	}
	db.Model(u).Update("token_version", 1)
	if code, _ := callAPI(r, "GET", "/api/v1/search/presets", legacy); code != http.StatusUnauthorized {
		t.Fatalf("they must stop working once the version is bumped, got %d", code)
	}
}

func TestMustChangePasswordGate(t *testing.T) {
	s, db := newAuthTestSvc(t)
	r := newAuthRouter(db)
	u := mustUser(t, db, "kate", "Kate-Temp-Password-1", model.RoleAdmin, true)
	db.Model(u).Update("must_change_password", true)
	tok, loginUser, _ := s.Login("kate", "Kate-Temp-Password-1")
	if !loginUser.MustChangePassword {
		t.Fatal("login must report must_change_password so the UI can force the change")
	}

	if code, _ := callAPI(r, "GET", "/api/v1/auth/me", tok); code != 200 {
		t.Fatalf("/auth/me must stay reachable, got %d", code)
	}
	if code, _ := callAPI(r, "POST", "/api/v1/auth/password", tok); code != 200 {
		t.Fatalf("/auth/password must stay reachable, got %d", code)
	}
	code, body := callAPI(r, "GET", "/api/v1/search/presets", tok)
	if code != http.StatusForbidden || !strings.Contains(body, middleware.ReasonPasswordChangeRequired) {
		t.Fatalf("everything else must be blocked with the reason code: %d %s", code, body)
	}

	fresh, err := s.ChangePassword(u.ID, "Kate-Temp-Password-1", "Kate-Chosen-Password-2")
	if err != nil {
		t.Fatal(err)
	}
	if code, _ := callAPI(r, "GET", "/api/v1/search/presets", fresh); code != 200 {
		t.Fatalf("the gate must open after the password is changed, got %d", code)
	}
}

func TestAdminPasswordResetRevokesSessionsAndForcesChange(t *testing.T) {
	s, db := newAuthTestSvc(t)
	r := newAuthRouter(db)
	u := mustUser(t, db, "liam", "Liam-Password-1", model.RoleAnalyst, true)
	old, _, _ := s.Login("liam", "Liam-Password-1")
	db.Model(u).Updates(map[string]any{"failed_login_count": 3, "locked_until": time.Now().Add(time.Hour)})

	if err := s.SetPasswordByAdmin(u.ID, "short"); err == nil {
		t.Fatal("weak admin-set passwords must be rejected")
	}
	if err := s.SetPasswordByAdmin(9999, "Whatever-Password-1"); err == nil {
		t.Fatal("unknown user must error")
	}
	if err := s.SetPasswordByAdmin(u.ID, "Temp-Password-From-Admin-1"); err != nil {
		t.Fatal(err)
	}
	if code, _ := callAPI(r, "GET", "/api/v1/auth/me", old); code != http.StatusUnauthorized {
		t.Fatalf("existing sessions must be revoked by an admin reset, got %d", code)
	}
	tok, user, err := s.Login("liam", "Temp-Password-From-Admin-1")
	if err != nil {
		t.Fatalf("the reset also clears the lockout: %v", err)
	}
	if !user.MustChangePassword {
		t.Fatal("an admin-set password must be temporary")
	}
	if code, _ := callAPI(r, "GET", "/api/v1/search/presets", tok); code != http.StatusForbidden {
		t.Fatalf("gate must apply after an admin reset, got %d", code)
	}
}

// Two simultaneous changes that both know the old password: exactly one may win, the winner's token
// must be bound to the version its own update produced, and the loser must not keep a valid session.
func TestChangePasswordConcurrentRequestsOnlyOneWins(t *testing.T) {
	s, db := newAuthTestSvc(t)
	r := newAuthRouter(db)
	u := mustUser(t, db, "mona", "Mona-Password-1", model.RoleAnalyst, true)

	passwords := []string{"Mona-Candidate-A1", "Mona-Candidate-B2", "Mona-Candidate-C3", "Mona-Candidate-D4"}
	tokens := make([]string, len(passwords))
	errs := make([]error, len(passwords))
	var wg sync.WaitGroup
	for i := range passwords {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			tokens[i], errs[i] = s.ChangePassword(u.ID, "Mona-Password-1", passwords[i])
		}(i)
	}
	wg.Wait()

	winner := -1
	for i, err := range errs {
		if err == nil {
			if winner != -1 {
				t.Fatalf("more than one concurrent change succeeded with the same old password (%d and %d)", winner, i)
			}
			winner = i
		}
	}
	if winner == -1 {
		t.Fatalf("one of the changes must succeed: %v", errs)
	}
	var row model.User
	db.First(&row, u.ID)
	if row.TokenVersion != 1 || !crypto.CheckPassword(row.PasswordHash, passwords[winner]) {
		t.Fatalf("exactly one version bump and the winner's password expected: %+v", row)
	}
	if code, _ := callAPI(r, "GET", "/api/v1/search/presets", tokens[winner]); code != 200 {
		t.Fatalf("the winner's token must be valid, got %d", code)
	}
}

// A password change or reset that lands after Login's unlocked bcrypt check but before it takes the
// row lock must not let the replaced password through (nor refuse the new one).
func TestLoginRechecksPasswordAgainstLockedRow(t *testing.T) {
	s, db := newAuthTestSvc(t)
	r := newAuthRouter(db)
	u := mustUser(t, db, "nina", "Nina-Old-Password-1", model.RoleAnalyst, true)

	t.Cleanup(func() { afterCredentialSnapshot = func() {} })
	var once sync.Once
	afterCredentialSnapshot = func() {
		once.Do(func() {
			if err := s.SetPasswordByAdmin(u.ID, "Nina-Reset-Password-2"); err != nil {
				t.Errorf("interleaved reset failed: %v", err)
			}
		})
	}

	if tok, _, err := s.Login("nina", "Nina-Old-Password-1"); err == nil || tok != "" {
		t.Fatal("a password replaced between the snapshot and the lock must be refused")
	}

	// The reverse interleaving: the NEW password is presented while the snapshot still holds the old hash.
	once = sync.Once{}
	db.Model(u).Updates(map[string]any{"failed_login_count": 0, "locked_until": nil})
	afterCredentialSnapshot = func() {
		once.Do(func() {
			if err := s.SetPasswordByAdmin(u.ID, "Nina-Third-Password-3"); err != nil {
				t.Errorf("interleaved reset failed: %v", err)
			}
		})
	}
	tok, _, err := s.Login("nina", "Nina-Third-Password-3")
	if err != nil {
		t.Fatalf("the newly set password must be accepted even if the snapshot was stale: %v", err)
	}
	if code, _ := callAPI(r, "GET", "/api/v1/auth/me", tok); code != 200 {
		t.Fatalf("token from the re-verified login must be valid, got %d", code)
	}
}
