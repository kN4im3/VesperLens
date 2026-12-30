package handler

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"vesperlens/internal/middleware"
	"vesperlens/internal/model"
	"vesperlens/internal/provider"
	"vesperlens/internal/service"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type SearchHandler struct {
	db            *gorm.DB
	searchSvc     *service.SearchService
	exportTaskSvc *service.ExportTaskService
	authSvc       *service.AuthService
	registry      *provider.Registry
}

func NewSearchHandler(db *gorm.DB, searchSvc *service.SearchService, exportTaskSvc *service.ExportTaskService, authSvc *service.AuthService, reg *provider.Registry) *SearchHandler {
	return &SearchHandler{
		db:            db,
		searchSvc:     searchSvc,
		exportTaskSvc: exportTaskSvc,
		authSvc:       authSvc,
		registry:      reg,
	}
}

func (h *SearchHandler) Search(c *gin.Context) {
	var req service.SearchRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "查询参数格式错误")
		return
	}
	user := middleware.CurrentUser(c)
	if middleware.RequiresCacheOnly(c) {
		// API tokens without allow_live never reach the upstream engines, whatever the body says.
		req.CacheOnly = true
		req.ForceLive = false
	}
	resp, err := h.searchSvc.Search(c.Request.Context(), user, req)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	OK(c, resp)
}

func (h *SearchHandler) BatchSearch(c *gin.Context) {
	var req service.BatchSearchRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "批量测绘参数格式错误")
		return
	}
	user := middleware.CurrentUser(c)
	resp, err := h.searchSvc.BatchSearch(c.Request.Context(), user, req)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "search.batch", strings.Join(req.Providers, ","), fmt.Sprintf("批量测绘 %d 个目标，命中 %d 条资产", resp.TotalTargets, resp.TotalAssets), c.ClientIP())
	OK(c, resp)
}

func (h *SearchHandler) CreateExportTask(c *gin.Context) {
	var req service.CreateExportTaskInput
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "请填写引擎与查询语句")
		return
	}
	user := middleware.CurrentUser(c)
	if middleware.RequiresCacheOnly(c) {
		req.CacheOnly = true
		req.ForceLive = false
	}
	task, err := h.exportTaskSvc.CreateTask(user, req)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "export.task.create", task.Provider, fmt.Sprintf("创建异步导出任务 (%s, 目标 %d 条)", task.Format, task.TargetCount), c.ClientIP())
	OK(c, task)
}

func (h *SearchHandler) ListExportTasks(c *gin.Context) {
	user := middleware.CurrentUser(c)
	tasks, err := h.exportTaskSvc.ListTasks(user, 50)
	if err != nil {
		Fail(c, http.StatusInternalServerError, "获取导出任务失败")
		return
	}
	OK(c, tasks)
}

func (h *SearchHandler) RetryExportTask(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的任务 ID")
		return
	}
	user := middleware.CurrentUser(c)
	task, err := h.exportTaskSvc.RetryTask(user, uint(id))
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "export.task.create", task.Provider, fmt.Sprintf("重新发起导出任务 #%d (%s, 目标 %d 条)", id, task.Format, task.TargetCount), c.ClientIP())
	OK(c, task)
}

func (h *SearchHandler) DownloadExportTask(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的任务 ID")
		return
	}
	user := middleware.CurrentUser(c)
	task, err := h.exportTaskSvc.GetTaskForDownload(user, uint(id))
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	c.FileAttachment(task.FilePath, task.FileName)
}

func (h *SearchHandler) Translate(c *gin.Context) {
	var sq provider.StructuredQuery
	if err := c.ShouldBindJSON(&sq); err != nil {
		Fail(c, http.StatusBadRequest, "结构化查询参数错误")
		return
	}
	translated := make(map[string]string)
	for _, name := range h.registry.Names() {
		if p, ok := h.registry.Get(name); ok {
			translated[name] = p.TranslateStructured(sq)
		}
	}
	OK(c, translated)
}

func (h *SearchHandler) Presets(c *gin.Context) {
	OK(c, provider.DefaultPresets())
}

type exportReq struct {
	Format string           `json:"format"` // csv, json, ip_port, urls
	Assets []provider.Asset `json:"assets" binding:"required"`
}

func (h *SearchHandler) Export(c *gin.Context) {
	var req exportReq
	if err := c.ShouldBindJSON(&req); err != nil || len(req.Assets) == 0 {
		Fail(c, http.StatusBadRequest, "请选择需要导出的资产记录")
		return
	}
	data, contentType, filename, err := service.ExportAssets(req.Assets, req.Format)
	if err != nil {
		Fail(c, http.StatusInternalServerError, "导出生成失败: "+err.Error())
		return
	}
	user := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(user, "search.export", req.Format, fmt.Sprintf("导出 %d 条资产数据", len(req.Assets)), c.ClientIP())

	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Data(http.StatusOK, contentType, data)
}

func (h *SearchHandler) ListHistory(c *gin.Context) {
	user := middleware.CurrentUser(c)
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if limit <= 0 || limit > 200 {
		limit = 50
	}

	tx := h.db.Model(&model.QueryHistory{}).Order("created_at desc").Limit(limit)
	if user.Role != model.RoleAdmin || c.Query("scope") == "mine" {
		tx = tx.Where("user_id = ?", user.ID)
	}
	var list []model.QueryHistory
	if err := tx.Find(&list).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "读取查询历史失败")
		return
	}
	OK(c, list)
}

func (h *SearchHandler) DeleteHistory(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的历史记录 ID")
		return
	}
	user := middleware.CurrentUser(c)
	var rec model.QueryHistory
	if err := h.db.First(&rec, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "记录不存在")
		return
	}
	if user.Role != model.RoleAdmin && rec.UserID != user.ID {
		Fail(c, http.StatusForbidden, "无权删除他人查询记录")
		return
	}
	_ = h.db.Delete(&rec).Error
	OK(c, gin.H{"deleted": true})
}

func (h *SearchHandler) ListSavedQueries(c *gin.Context) {
	user := middleware.CurrentUser(c)
	var list []model.SavedQuery
	if err := h.db.Where("user_id = ? OR is_shared = ?", user.ID, true).Order("updated_at desc").Find(&list).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "读取语法收藏失败")
		return
	}
	OK(c, list)
}

type saveQueryReq struct {
	Name        string `json:"name" binding:"required"`
	Provider    string `json:"provider" binding:"required"`
	Query       string `json:"query" binding:"required"`
	Tags        string `json:"tags"`
	Description string `json:"description"`
	IsShared    bool   `json:"is_shared"`
}

func (h *SearchHandler) CreateSavedQuery(c *gin.Context) {
	var req saveQueryReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "请填写语法名称、引擎和查询语句")
		return
	}
	user := middleware.CurrentUser(c)
	isShared := req.IsShared
	if user.Role == model.RoleViewer {
		isShared = false
	}
	item := model.SavedQuery{
		UserID:      user.ID,
		Username:    user.Username,
		Name:        strings.TrimSpace(req.Name),
		Provider:    strings.ToLower(strings.TrimSpace(req.Provider)),
		Query:       strings.TrimSpace(req.Query),
		Tags:        strings.TrimSpace(req.Tags),
		Description: strings.TrimSpace(req.Description),
		IsShared:    isShared,
	}
	if err := h.db.Create(&item).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "保存语法失败")
		return
	}
	OK(c, item)
}

func (h *SearchHandler) DeleteSavedQuery(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的书签 ID")
		return
	}
	user := middleware.CurrentUser(c)
	var item model.SavedQuery
	if err := h.db.First(&item, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "收藏语法不存在")
		return
	}
	if user.Role != model.RoleAdmin && item.UserID != user.ID {
		Fail(c, http.StatusForbidden, "无权删除他人收藏的语法")
		return
	}
	_ = h.db.Delete(&item).Error
	OK(c, gin.H{"deleted": true})
}

func (h *SearchHandler) Fields(c *gin.Context) {
	specs, err := provider.LoadFieldMappings()
	if err != nil {
		Fail(c, http.StatusInternalServerError, "加载字段映射表失败: "+err.Error())
		return
	}
	OK(c, specs)
}
