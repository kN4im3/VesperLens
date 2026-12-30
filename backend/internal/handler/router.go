package handler

import (
	"context"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"vesperlens/internal/config"
	"vesperlens/internal/middleware"
	"vesperlens/internal/model"
	"vesperlens/internal/provider"
	"vesperlens/internal/service"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func NewRouter(ctx context.Context, cfg *config.Config, db *gorm.DB) *gin.Engine {
	gin.SetMode(cfg.GinMode)
	r := gin.New()
	if err := r.SetTrustedProxies(cfg.TrustedProxies); err != nil {
		log.Printf("[VesperLens] invalid VESPERLENS_TRUSTED_PROXIES (%v), falling back to nil: %v", cfg.TrustedProxies, err)
		_ = r.SetTrustedProxies(nil)
	}
	r.Use(gin.Logger(), gin.Recovery(), middleware.SecurityHeaders(), middleware.CORS(cfg.CORSAllowOrigins))

	registry := provider.NewRegistry()
	authSvc := service.NewAuthService(db, cfg)
	providerSvc := service.NewProviderService(db, cfg, registry)
	creditSvc := service.NewCreditService(db)
	searchSvc := service.NewSearchService(db, registry, providerSvc, creditSvc)
	exportTaskSvc := service.NewExportTaskService(ctx, db, cfg, registry, providerSvc, searchSvc)
	monitorSvc := service.NewMonitorService(db, registry, providerSvc, creditSvc)
	enterpriseSvc := service.NewEnterpriseService(db, registry, providerSvc, searchSvc)
	llmSvc := service.NewLLMService(db, cfg, providerSvc)
	aiSvc := service.NewAIService(db, llmSvc, searchSvc, providerSvc, creditSvc, enterpriseSvc, registry)

	// Start background asset change monitor scheduler & expired cache cleanup bound to server lifecycle context
	monitorSvc.StartScheduler(ctx)
	searchSvc.StartCacheCleaner(ctx, time.Hour)

	authH := NewAuthHandler(authSvc)
	userH := NewUserHandler(db, authSvc)
	providerH := NewProviderHandler(providerSvc, authSvc)
	searchH := NewSearchHandler(db, searchSvc, exportTaskSvc, authSvc, registry)
	settingsH := NewSettingsHandler(db, providerSvc, searchSvc, authSvc)
	projectH := NewProjectHandler(db, authSvc)
	monitorH := NewMonitorHandler(db, monitorSvc, authSvc, registry)
	channelH := NewChannelHandler(db, monitorSvc, authSvc)
	toolboxH := NewToolboxHandler(db, providerSvc)
	creditH := NewCreditHandler(creditSvc)
	enterpriseH := NewEnterpriseHandler(enterpriseSvc, authSvc)
	aiH := NewAIHandler(llmSvc, aiSvc, authSvc)
	tokenH := NewAPITokenHandler(service.NewAPITokenService(db), authSvc)

	v1 := r.Group("/api/v1")
	{
		v1.GET("/health", func(c *gin.Context) {
			c.JSON(http.StatusOK, gin.H{
				"status":  "ok",
				"service": "VesperLens",
				"engines": registry.Names(),
			})
		})
		loginLimiter := middleware.NewIPRateLimiter(ctx, 10, time.Minute)
		v1.POST("/auth/login", loginLimiter, authH.Login)
	}

	authed := v1.Group("")
	// Blind guessing of API tokens is capped per client IP (tokens are 256-bit random, so this is defence in depth and
	// a bound on the database lookups guessing can cause).
	tokenFailures := middleware.NewFailureLimiter(ctx, 30, time.Minute, 50000)
	authed.Use(middleware.AuthRequired(cfg.JWTSecret, db, middleware.WithAPITokenFailureLimiter(tokenFailures)))
	// Personal access tokens get their own per-token budget (requests per minute) on top of the route allowlist.
	authed.Use(middleware.NewAPITokenRateLimiter(ctx, 60, time.Minute))
	{
		// Account self-service
		authed.GET("/auth/me", authH.Me)
		authed.POST("/auth/password", authH.ChangePassword)

		// Personal access tokens (browser sessions only: tokens cannot manage tokens)
		authed.GET("/auth/tokens", tokenH.List)
		authed.POST("/auth/tokens", tokenH.Create)
		authed.DELETE("/auth/tokens/:id", tokenH.Revoke)

		// Dashboard & Toolbox
		authed.GET("/dashboard/stats", toolboxH.DashboardStats)
		authed.POST("/toolbox/favicon-url", toolboxH.FaviconByURL)
		authed.POST("/toolbox/favicon-upload", toolboxH.FaviconUpload)

		// Providers read & quota check
		authed.GET("/providers", providerH.List)
		authed.GET("/providers/quotas", providerH.Quotas)

		// LLM read & AI Assistant
		authed.GET("/llm/vendors", aiH.ListLLMVendors)
		authed.GET("/llm/providers", aiH.ListLLMProviders)
		authed.GET("/ai/conversations", aiH.ListConversations)
		authed.GET("/ai/conversations/:id", aiH.GetConversation)
		authed.DELETE("/ai/conversations/:id", aiH.DeleteConversation)
		authed.POST("/ai/chat", aiH.Chat)

		// Cyberspace mapping search workspace
		authed.GET("/search/presets", searchH.Presets)
		authed.GET("/search/fields", searchH.Fields)
		authed.POST("/search/translate", searchH.Translate)
		authed.POST("/search", searchH.Search)
		authed.POST("/search/batch", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), searchH.BatchSearch)
		authed.POST("/search/export", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), searchH.Export)

		// Async Multi-page Export Tasks (XLSX / CSV / JSON)
		authed.GET("/export-tasks", searchH.ListExportTasks)
		authed.POST("/export-tasks", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), searchH.CreateExportTask)
		authed.POST("/export-tasks/:id/retry", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), searchH.RetryExportTask)
		authed.GET("/export-tasks/:id/download", searchH.DownloadExportTask)

		// Projects & Asset Workspace
		authed.GET("/projects", projectH.List)
		authed.POST("/projects", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), projectH.Create)
		authed.PUT("/projects/:id/archive", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), projectH.SetArchived)
		authed.DELETE("/projects/:id", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), projectH.Delete)
		authed.GET("/projects/:id/assets", projectH.ListAssets)
		authed.POST("/projects/:id/assets", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), projectH.AddAssets)
		authed.PUT("/projects/:id/assets/:assetId", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), projectH.UpdateAsset)
		authed.DELETE("/projects/:id/assets/:assetId", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), projectH.DeleteAsset)
		authed.GET("/projects/:id/export", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), projectH.ExportProjectAssets)

		// Scheduled Monitors, Notification Channels & Alerts
		authed.GET("/channels", channelH.List)
		authed.POST("/channels", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), channelH.Create)
		authed.PUT("/channels/:id", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), channelH.Update)
		authed.DELETE("/channels/:id", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), channelH.Delete)
		authed.POST("/channels/:id/test", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), channelH.Test)

		authed.GET("/monitors", monitorH.List)
		authed.GET("/monitors/alerts", monitorH.ListAlerts)
		authed.POST("/monitors", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), monitorH.Create)
		authed.PUT("/monitors/:id", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), monitorH.Update)
		authed.DELETE("/monitors/:id", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), monitorH.Delete)
		authed.POST("/monitors/:id/run", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), monitorH.RunNow)

		// Query history & saved syntax bookmarks & credit ledger
		authed.GET("/history", searchH.ListHistory)
		authed.DELETE("/history/:id", searchH.DeleteHistory)
		authed.GET("/saved-queries", searchH.ListSavedQueries)
		authed.POST("/saved-queries", searchH.CreateSavedQuery)
		authed.DELETE("/saved-queries/:id", searchH.DeleteSavedQuery)
		authed.GET("/credits/summary", creditH.Summary)
		authed.GET("/credits/logs", creditH.ListLogs)

		// Enterprise intelligence, equity relations, ICP filing & asset aggregation
		authed.GET("/enterprises", enterpriseH.List)
		authed.GET("/enterprises/import-template", enterpriseH.DownloadTemplate)
		authed.POST("/enterprises", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), enterpriseH.Create)
		authed.POST("/enterprises/import", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), enterpriseH.Import)
		authed.GET("/enterprises/:id", enterpriseH.Get)
		authed.PUT("/enterprises/:id", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), enterpriseH.Update)
		authed.DELETE("/enterprises/:id", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), enterpriseH.Delete)
		authed.GET("/enterprises/:id/graph", enterpriseH.Graph)
		authed.POST("/enterprises/:id/relations", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), enterpriseH.CreateRelation)
		authed.DELETE("/enterprises/relations/:relId", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), enterpriseH.DeleteRelation)
		authed.POST("/enterprises/:id/aggregate", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), enterpriseH.Aggregate)
		authed.GET("/enterprises/:id/assets", enterpriseH.ListAssets)
		authed.GET("/enterprises/:id/assets/export", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), enterpriseH.ExportAssets)

		authed.GET("/icp", enterpriseH.ListICP)
		authed.POST("/icp", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), enterpriseH.CreateICP)
		authed.DELETE("/icp/:id", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), enterpriseH.DeleteICP)
		authed.POST("/icp/lookup", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), enterpriseH.LookupICP)
		authed.GET("/icp/export", middleware.RequireRoles(model.RoleAdmin, model.RoleAnalyst), enterpriseH.ExportICP)

		// Admin-only routes
		admin := authed.Group("")
		admin.Use(middleware.RequireRoles(model.RoleAdmin))
		{
			admin.PUT("/providers/:name", providerH.Update)
			admin.POST("/providers/:name/test", providerH.TestConnection)

			admin.POST("/llm/providers", aiH.CreateLLMProvider)
			admin.PUT("/llm/providers/:id", aiH.UpdateLLMProvider)
			admin.DELETE("/llm/providers/:id", aiH.DeleteLLMProvider)
			admin.POST("/llm/providers/:id/default", aiH.SetDefaultLLMProvider)
			admin.POST("/llm/providers/:id/test", aiH.TestLLMProvider)

			admin.GET("/users", userH.List)
			admin.POST("/users", userH.Create)
			admin.PUT("/users/:id", userH.Update)
			admin.POST("/users/:id/reset-password", userH.ResetPassword)
			admin.DELETE("/users/:id", userH.Delete)

			admin.GET("/settings", settingsH.Get)
			admin.PUT("/settings", settingsH.Update)
			admin.POST("/settings/clear-cache", settingsH.ClearCache)
			admin.GET("/audit-logs", settingsH.ListAuditLogs)

			admin.GET("/admin/tokens", tokenH.AdminList)
			admin.DELETE("/admin/tokens/:id", tokenH.AdminRevoke)
		}
	}

	// Optional production SPA static file serving (e.g. Docker / single-server deployment)
	staticDir := strings.TrimSpace(os.Getenv("VESPERLENS_STATIC_DIR"))
	if staticDir == "" {
		staticDir = strings.TrimSpace(os.Getenv("CYBERLENS_STATIC_DIR"))
	}
	if staticDir == "" {
		if info, err := os.Stat("./static/index.html"); err == nil && !info.IsDir() {
			staticDir = "./static"
		}
	}
	if staticDir != "" {
		if absStaticDir, err := filepath.Abs(staticDir); err == nil {
			r.NoRoute(func(c *gin.Context) {
				if strings.HasPrefix(c.Request.URL.Path, "/api/") {
					Fail(c, http.StatusNotFound, "API 路径不存在")
					return
				}
				cleanRel := strings.TrimPrefix(filepath.Clean("/"+c.Request.URL.Path), "/")
				if cleanRel != "" {
					candidate := filepath.Join(absStaticDir, cleanRel)
					if rel, relErr := filepath.Rel(absStaticDir, candidate); relErr == nil &&
						rel != "." && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
						if info, statErr := os.Stat(candidate); statErr == nil && !info.IsDir() {
							c.File(candidate)
							return
						}
					}
				}
				c.File(filepath.Join(absStaticDir, "index.html"))
			})
		}
	}

	return r
}
