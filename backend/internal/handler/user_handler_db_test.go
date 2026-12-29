package handler

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"vesperlens/internal/config"
	"vesperlens/internal/crypto"
	"vesperlens/internal/middleware"
	"vesperlens/internal/model"
	"vesperlens/internal/service"
	"vesperlens/internal/testutil"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type userAdminEnv struct {
	r     *gin.Engine
	db    *gorm.DB
	auth  *service.AuthService
	admin *model.User
}

func newUserAdminEnv(t *testing.T) *userAdminEnv {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db := testutil.NewDB(t)
	auth := service.NewAuthService(db, &config.Config{JWTSecret: "handler-test-secret-0123456789abcdef", JWTExpireHours: 1})
	hash, _ := crypto.HashPassword("Admin-Password-1")
	admin := &model.User{Username: "root", PasswordHash: hash, Role: model.RoleAdmin, Active: true}
	if err := db.Create(admin).Error; err != nil {
		t.Fatal(err)
	}
	h := NewUserHandler(db, auth)
	r := gin.New()
	as := func(c *gin.Context) { c.Set(middleware.ContextUserKey, admin) }
	r.POST("/users", as, h.Create)
	r.PUT("/users/:id", as, h.Update)
	r.POST("/users/:id/reset-password", as, h.ResetPassword)
	return &userAdminEnv{r: r, db: db, auth: auth, admin: admin}
}

func (e *userAdminEnv) do(t *testing.T, method, path string, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(method, path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	e.r.ServeHTTP(w, req)
	return w
}

func TestAdminCreatedUsersMustChangeTheirTemporaryPassword(t *testing.T) {
	e := newUserAdminEnv(t)
	w := e.do(t, "POST", "/users", map[string]any{"username": "newbie", "password": "Temp-Password-1", "role": "viewer"})
	if w.Code != http.StatusOK {
		t.Fatalf("create failed: %d %s", w.Code, w.Body.String())
	}
	var u model.User
	e.db.Where("username = ?", "newbie").First(&u)
	if !u.MustChangePassword {
		t.Fatal("a password chosen by an administrator must be temporary")
	}
}

func TestAdminResetPasswordRevokesSessions(t *testing.T) {
	e := newUserAdminEnv(t)
	hash, _ := crypto.HashPassword("Victim-Password-1")
	victim := &model.User{Username: "victim", PasswordHash: hash, Role: model.RoleAnalyst, Active: true}
	e.db.Create(victim)
	oldToken, _, err := e.auth.Login("victim", "Victim-Password-1")
	if err != nil {
		t.Fatal(err)
	}

	w := e.do(t, "POST", "/users/"+strconv.Itoa(int(victim.ID))+"/reset-password", map[string]any{"new_password": "Reset-By-Admin-1"})
	if w.Code != http.StatusOK {
		t.Fatalf("reset failed: %d %s", w.Code, w.Body.String())
	}
	var after model.User
	e.db.First(&after, victim.ID)
	if after.TokenVersion != 1 || !after.MustChangePassword || !crypto.CheckPassword(after.PasswordHash, "Reset-By-Admin-1") {
		t.Fatalf("reset must bump the version, flag the user and store the hash: %+v", after)
	}

	// The old session is now rejected by the real middleware.
	gate := gin.New()
	gate.GET("/x", middleware.AuthRequired("handler-test-secret-0123456789abcdef", e.db), func(c *gin.Context) { c.String(200, "ok") })
	req := httptest.NewRequest("GET", "/x", nil)
	req.Header.Set("Authorization", "Bearer "+oldToken)
	rec := httptest.NewRecorder()
	gate.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("pre-reset token must be revoked, got %d", rec.Code)
	}
}

func TestUpdateUserDoesNotClobberSecurityColumnsAndCanUnlock(t *testing.T) {
	e := newUserAdminEnv(t)
	hash, _ := crypto.HashPassword("Target-Password-1")
	locked := time.Now().Add(time.Hour)
	target := &model.User{Username: "target", PasswordHash: hash, Role: model.RoleViewer, Active: true}
	e.db.Create(target)
	e.db.Model(target).Updates(map[string]any{"token_version": 7, "failed_login_count": 2, "locked_until": locked})

	// A plain profile edit must leave password hash, token version and lockout untouched.
	w := e.do(t, "PUT", "/users/"+strconv.Itoa(int(target.ID)), map[string]any{"display_name": "目标用户", "role": "analyst"})
	if w.Code != http.StatusOK {
		t.Fatalf("update failed: %d %s", w.Code, w.Body.String())
	}
	var got model.User
	e.db.First(&got, target.ID)
	if got.DisplayName != "目标用户" || got.Role != model.RoleAnalyst {
		t.Fatalf("requested fields not applied: %+v", got)
	}
	if got.TokenVersion != 7 || got.PasswordHash != hash || got.LockedUntil == nil || got.FailedLoginCount != 2 {
		t.Fatalf("an edit must not touch security columns: %+v", got)
	}

	w = e.do(t, "PUT", "/users/"+strconv.Itoa(int(target.ID)), map[string]any{"unlock": true})
	if w.Code != http.StatusOK {
		t.Fatalf("unlock failed: %d %s", w.Code, w.Body.String())
	}
	var unlocked model.User
	e.db.First(&unlocked, target.ID)
	if unlocked.LockedUntil != nil || unlocked.FailedLoginCount != 0 || unlocked.TokenVersion != 7 {
		t.Fatalf("unlock must clear only the lockout: %+v", unlocked)
	}
}
