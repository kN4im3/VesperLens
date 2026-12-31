package database

import (
	"fmt"
	"log"
	"time"

	"vesperlens/internal/config"
	"vesperlens/internal/crypto"
	"vesperlens/internal/model"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func Init(cfg *config.Config) (*gorm.DB, error) {
	db, err := gorm.Open(postgres.Open(cfg.PostgresDSN()), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Warn),
	})
	if err != nil {
		return nil, fmt.Errorf("connect postgresql failed: %w", err)
	}

	sqlDB, err := db.DB()
	if err != nil {
		return nil, fmt.Errorf("get underlying sql.DB: %w", err)
	}
	sqlDB.SetMaxIdleConns(10)
	sqlDB.SetMaxOpenConns(50)
	sqlDB.SetConnMaxLifetime(time.Hour)

	if err := sqlDB.Ping(); err != nil {
		return nil, fmt.Errorf("ping postgresql failed: %w", err)
	}

	if err := Migrate(db); err != nil {
		return nil, err
	}

	if err := seedDefaults(db, cfg); err != nil {
		return nil, err
	}

	log.Printf("[VesperLens] Connected to PostgreSQL (%s:%s/%s)", cfg.DBHost, cfg.DBPort, cfg.DBName)
	return db, nil
}

// Migrate creates / updates all application tables. It is shared by Init and the integration tests.
func Migrate(db *gorm.DB) error {
	if err := db.AutoMigrate(
		&model.User{},
		&model.APIToken{},
		&model.ProviderConfig{},
		&model.QueryCache{},
		&model.QueryHistory{},
		&model.SavedQuery{},
		&model.SystemSetting{},
		&model.AuditLog{},
		&model.Project{},
		&model.ProjectAsset{},
		&model.ExportTask{},
		&model.NotificationChannel{},
		&model.MonitorTask{},
		&model.MonitorAlert{},
		&model.CreditLog{},
		&model.Enterprise{},
		&model.EnterpriseRelation{},
		&model.ICPRecord{},
		&model.EnterpriseAsset{},
		&model.LLMProvider{},
		&model.AIConversation{},
		&model.AIMessage{},
	); err != nil {
		return fmt.Errorf("auto migrate: %w", err)
	}
	if err := scrubStoredSecrets(db); err != nil {
		return fmt.Errorf("scrub stored secrets: %w", err)
	}
	return nil
}

func seedDefaults(db *gorm.DB, cfg *config.Config) error {
	// 1. Seed default admin user if no users exist
	var userCount int64
	db.Model(&model.User{}).Count(&userCount)
	if userCount == 0 {
		hash, err := crypto.HashPassword(cfg.DefaultAdminPass)
		if err != nil {
			return err
		}
		admin := model.User{
			Username:     cfg.DefaultAdminUser,
			DisplayName:  "系统管理员",
			Email:        "admin@vesperlens.local",
			PasswordHash: hash,
			Role:         model.RoleAdmin,
			Active:       true,
			// A publicly documented default password must be replaced on first login.
			MustChangePassword: crypto.IsKnownDefaultPassword(cfg.DefaultAdminPass),
		}
		if err := db.Create(&admin).Error; err != nil {
			return err
		}
		log.Printf("[VesperLens] Initialized default admin account: username=%s", cfg.DefaultAdminUser)
	}

	warnDefaultAdminPasswords(db)

	// 2. Seed provider configs (Quake v3, ZoomEye v2, FOFA v1)
	defaultProviders := []model.ProviderConfig{
		{
			Name:        "quake",
			DisplayName: "360 Quake",
			BaseURL:     "https://quake.360.net",
			Enabled:     false,
			TimeoutSec:  20,
			Description: "360 网络空间测绘系统 (API v3，X-QuakeToken 认证，支持每行一个多 Key 轮询)",
		},
		{
			Name:        "zoomeye",
			DisplayName: "ZoomEye",
			BaseURL:     "https://api.zoomeye.ai",
			Enabled:     false,
			TimeoutSec:  20,
			Description: "知道创宇钟馗之眼测绘引擎 (API v2，API-KEY 认证，支持每行一个多 Key 轮询)",
		},
		{
			Name:        "fofa",
			DisplayName: "FOFA",
			BaseURL:     "https://fofa.info",
			Enabled:     false,
			TimeoutSec:  20,
			Description: "华顺信安 FOFA 测绘引擎 (API v1，填 Key 或 email:key，支持多 Key 轮询)",
		},
	}
	for _, p := range defaultProviders {
		var existing model.ProviderConfig
		if db.Where("name = ?", p.Name).Limit(1).Find(&existing).RowsAffected == 0 {
			if err := db.Create(&p).Error; err != nil {
				return err
			}
		}
	}

	// 3. Seed default system settings
	defaultSettings := map[string]string{
		"proxy_url":          "",
		"cache_ttl_minutes":  "1440",
		"max_page_size":      "100",
		"viewer_max_size":    "20",
		"enable_query_cache": "true",
		"max_export_rows":    "2000",
		"icp_api_url":        "",
		"icp_api_header":     "Authorization",
	}
	for k, v := range defaultSettings {
		var s model.SystemSetting
		if db.Where("key = ?", k).Limit(1).Find(&s).RowsAffected == 0 {
			if err := db.Create(&model.SystemSetting{Key: k, Value: v}).Error; err != nil {
				return err
			}
		}
	}

	return nil
}

// warnDefaultAdminPasswords flags every active admin that still uses a publicly known default
// password: a warning is logged and the account is forced to choose a new password at next login.
func warnDefaultAdminPasswords(db *gorm.DB) {
	var admins []model.User
	if err := db.Where("role = ? AND active = ?", model.RoleAdmin, true).Find(&admins).Error; err != nil {
		return
	}
	for _, a := range admins {
		for _, pw := range []string{"VesperLens@2026", "CyberLens@2026"} {
			if crypto.CheckPassword(a.PasswordHash, pw) {
				if !a.MustChangePassword {
					_ = db.Model(&model.User{}).Where("id = ?", a.ID).Update("must_change_password", true).Error
				}
				log.Printf("[VesperLens] WARNING: admin account %q still uses a publicly known default password — it must be changed at the next login.", a.Username)
				break
			}
		}
	}
}
