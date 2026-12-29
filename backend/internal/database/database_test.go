package database_test

import (
	"bytes"
	"log"
	"os"
	"strings"
	"testing"

	"vesperlens/internal/config"
	"vesperlens/internal/crypto"
	"vesperlens/internal/database"
	"vesperlens/internal/model"
	"vesperlens/internal/testutil"
)

func captureLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	log.SetOutput(&buf)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	return &buf
}

func TestSeedDefaultsCreatesAdminAndProvidersOnce(t *testing.T) {
	db := testutil.NewDB(t)
	cfg := &config.Config{DefaultAdminUser: "root", DefaultAdminPass: "Seed-Password-123", EncryptionKey: []byte("0123456789abcdef0123456789abcdef")}
	if err := database.SeedDefaults(db, cfg); err != nil {
		t.Fatal(err)
	}
	var admin model.User
	if err := db.Where("username = ?", "root").First(&admin).Error; err != nil {
		t.Fatalf("admin not seeded: %v", err)
	}
	if admin.Role != model.RoleAdmin || !admin.Active || !crypto.CheckPassword(admin.PasswordHash, "Seed-Password-123") {
		t.Fatalf("seeded admin is wrong: %+v", admin)
	}
	if admin.MustChangePassword {
		t.Fatal("an operator-chosen admin password must not force a change")
	}
	var providers int64
	db.Model(&model.ProviderConfig{}).Count(&providers)
	if providers != 3 {
		t.Fatalf("expected quake/zoomeye/fofa seeded, got %d", providers)
	}

	// Re-running (every server start) must not duplicate anything or reset a changed password.
	db.Model(&admin).Update("password_hash", mustHash(t, "Changed-Password-9"))
	if err := database.SeedDefaults(db, cfg); err != nil {
		t.Fatal(err)
	}
	var users, providers2 int64
	db.Model(&model.User{}).Count(&users)
	db.Model(&model.ProviderConfig{}).Count(&providers2)
	if users != 1 || providers2 != 3 {
		t.Fatalf("seeding is not idempotent: users=%d providers=%d", users, providers2)
	}
	db.First(&admin, admin.ID)
	if !crypto.CheckPassword(admin.PasswordHash, "Changed-Password-9") {
		t.Fatal("re-seeding must not overwrite the admin's password")
	}
}

func mustHash(t *testing.T, pw string) string {
	t.Helper()
	h, err := crypto.HashPassword(pw)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func TestWarnDefaultAdminPasswords(t *testing.T) {
	db := testutil.NewDB(t)
	db.Create(&model.User{Username: "admin", PasswordHash: mustHash(t, "VesperLens@2026"), Role: model.RoleAdmin, Active: true})
	db.Create(&model.User{Username: "legacy", PasswordHash: mustHash(t, "CyberLens@2026"), Role: model.RoleAdmin, Active: true})
	db.Create(&model.User{Username: "safe", PasswordHash: mustHash(t, "Totally-Unique-Pass-7"), Role: model.RoleAdmin, Active: true})
	db.Create(&model.User{Username: "viewer", PasswordHash: mustHash(t, "VesperLens@2026"), Role: model.RoleViewer, Active: true})

	buf := captureLog(t)
	database.WarnDefaultAdminPasswords(db)
	out := buf.String()
	for _, want := range []string{`"admin"`, `"legacy"`} {
		if !strings.Contains(out, want) {
			t.Errorf("expected a warning naming %s, log was:\n%s", want, out)
		}
	}
	for _, unwanted := range []string{`"safe"`, `"viewer"`} {
		if strings.Contains(out, unwanted) {
			t.Errorf("must not warn about %s, log was:\n%s", unwanted, out)
		}
	}
	if strings.Contains(out, "VesperLens@2026") || strings.Contains(out, "CyberLens@2026") {
		t.Error("the warning must not print the password itself")
	}

	mustChange := map[string]bool{}
	var users []model.User
	db.Find(&users)
	for _, u := range users {
		mustChange[u.Username] = u.MustChangePassword
	}
	if !mustChange["admin"] || !mustChange["legacy"] {
		t.Errorf("admins on a public default password must be forced to change it: %v", mustChange)
	}
	if mustChange["safe"] || mustChange["viewer"] {
		t.Errorf("only default-password admins may be flagged: %v", mustChange)
	}
}

func TestSeedDefaultAdminWithPublicPasswordMustChangeIt(t *testing.T) {
	db := testutil.NewDB(t)
	cfg := &config.Config{DefaultAdminUser: "admin", DefaultAdminPass: "VesperLens@2026", EncryptionKey: []byte("0123456789abcdef0123456789abcdef")}
	if err := database.SeedDefaults(db, cfg); err != nil {
		t.Fatal(err)
	}
	var admin model.User
	db.Where("username = ?", "admin").First(&admin)
	if !admin.MustChangePassword {
		t.Fatal("the publicly documented default password must be changed at first login")
	}
}
