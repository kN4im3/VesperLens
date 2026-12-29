package service

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"vesperlens/internal/config"
	"vesperlens/internal/crypto"
	"vesperlens/internal/middleware"
	"vesperlens/internal/model"
	"vesperlens/internal/testutil"

	"github.com/gin-gonic/gin"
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

	if err := s.ChangePassword(u.ID, "bad-old-password", "New-Password-1"); err == nil {
		t.Fatal("wrong old password must be rejected")
	}
	if err := s.ChangePassword(u.ID, "Old-Password-1", "short"); err == nil {
		t.Fatal("weak new password must be rejected")
	}
	if err := s.ChangePassword(u.ID, "Old-Password-1", "New-Password-1"); err != nil {
		t.Fatal(err)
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
