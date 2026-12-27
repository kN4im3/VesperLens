package handler

import (
	"encoding/json"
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

type ProjectHandler struct {
	db      *gorm.DB
	authSvc *service.AuthService
}

func NewProjectHandler(db *gorm.DB, authSvc *service.AuthService) *ProjectHandler {
	return &ProjectHandler{db: db, authSvc: authSvc}
}

func (h *ProjectHandler) List(c *gin.Context) {
	var projects []model.Project
	if err := h.db.Order("updated_at desc").Find(&projects).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "查询项目列表失败")
		return
	}
	if len(projects) > 0 {
		projectIDs := make([]uint, 0, len(projects))
		for _, p := range projects {
			projectIDs = append(projectIDs, p.ID)
		}
		type countRow struct {
			ProjectID uint
			Count     int64
		}
		var rows []countRow
		if err := h.db.Model(&model.ProjectAsset{}).
			Select("project_id, COUNT(*) as count").
			Where("project_id IN ?", projectIDs).
			Group("project_id").
			Scan(&rows).Error; err == nil {
			countMap := make(map[uint]int64, len(rows))
			for _, r := range rows {
				countMap[r.ProjectID] = r.Count
			}
			for i := range projects {
				projects[i].AssetCount = countMap[projects[i].ID]
			}
		}
	}
	OK(c, projects)
}

type createProjectReq struct {
	Name        string `json:"name" binding:"required"`
	Description string `json:"description"`
}

func (h *ProjectHandler) Create(c *gin.Context) {
	var req createProjectReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "请填写项目名称")
		return
	}
	user := middleware.CurrentUser(c)
	p := model.Project{
		Name:        strings.TrimSpace(req.Name),
		Description: strings.TrimSpace(req.Description),
		OwnerID:     user.ID,
		OwnerName:   user.Username,
	}
	if err := h.db.Create(&p).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "创建项目失败")
		return
	}
	h.authSvc.RecordAudit(user, "project.create", p.Name, "创建资产台账项目", c.ClientIP())
	OK(c, p)
}

func (h *ProjectHandler) Delete(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的项目 ID")
		return
	}
	var p model.Project
	if err := h.db.First(&p, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "项目不存在")
		return
	}
	user := middleware.CurrentUser(c)
	if user.Role != model.RoleAdmin && p.OwnerID != user.ID {
		Fail(c, http.StatusForbidden, "仅管理员或项目创建者可删除该项目")
		return
	}
	_ = h.db.Where("project_id = ?", p.ID).Delete(&model.ProjectAsset{}).Error
	_ = h.db.Delete(&p).Error
	h.authSvc.RecordAudit(user, "project.delete", p.Name, "删除项目及其关联资产", c.ClientIP())
	OK(c, gin.H{"deleted": true})
}

type archiveProjectReq struct {
	Archived bool `json:"archived"`
}

func (h *ProjectHandler) SetArchived(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的项目 ID")
		return
	}
	var req archiveProjectReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "参数错误")
		return
	}
	var p model.Project
	if err := h.db.First(&p, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "项目不存在")
		return
	}
	user := middleware.CurrentUser(c)
	if user.Role != model.RoleAdmin && p.OwnerID != user.ID {
		Fail(c, http.StatusForbidden, "仅管理员或项目创建者可变更归档状态")
		return
	}
	if err := h.db.Model(&p).Update("archived", req.Archived).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "更新项目归档状态失败")
		return
	}
	p.Archived = req.Archived
	action := "project.archive"
	detail := "归档项目（设为只读）"
	if !req.Archived {
		action = "project.unarchive"
		detail = "取消项目归档（恢复可写）"
	}
	h.authSvc.RecordAudit(user, action, p.Name, detail, c.ClientIP())
	OK(c, p)
}

func (h *ProjectHandler) ListAssets(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的项目 ID")
		return
	}
	var proj model.Project
	if err := h.db.Select("id").First(&proj, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "项目不存在")
		return
	}
	tx := h.db.Model(&model.ProjectAsset{}).Where("project_id = ?", id).Order("updated_at desc")
	if st := strings.TrimSpace(c.Query("status")); st != "" && st != "all" {
		tx = tx.Where("status = ?", st)
	}
	if kw := strings.TrimSpace(c.Query("q")); kw != "" {
		like := "%" + kw + "%"
		tx = tx.Where("ip ILIKE ? OR domain ILIKE ? OR title ILIKE ? OR product ILIKE ? OR tags ILIKE ? OR notes ILIKE ?", like, like, like, like, like, like)
	}
	var assets []model.ProjectAsset
	if err := tx.Limit(500).Find(&assets).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "读取项目资产失败")
		return
	}
	OK(c, assets)
}

type addProjectAssetsReq struct {
	Assets []provider.Asset `json:"assets" binding:"required"`
	Tags   string           `json:"tags"`
	Status string           `json:"status"`
}

func (h *ProjectHandler) AddAssets(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的项目 ID")
		return
	}
	var proj model.Project
	if err := h.db.First(&proj, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "项目不存在")
		return
	}
	if proj.Archived {
		Fail(c, http.StatusConflict, "项目已归档为只读状态，如需修改请先取消归档")
		return
	}
	var req addProjectAssetsReq
	if err := c.ShouldBindJSON(&req); err != nil || len(req.Assets) == 0 {
		Fail(c, http.StatusBadRequest, "请选择需要入库的资产")
		return
	}

	status := strings.TrimSpace(req.Status)
	if status == "" {
		status = "pending"
	}
	user := middleware.CurrentUser(c)
	added := 0
	skipped := 0

	for _, a := range req.Assets {
		key := fmt.Sprintf("%s:%d:%s", strings.TrimSpace(a.IP), a.Port, strings.ToLower(strings.TrimSpace(a.Domain)))
		var existing model.ProjectAsset
		if err := h.db.Where("project_id = ? AND asset_key = ?", proj.ID, key).First(&existing).Error; err == nil {
			skipped++
			continue
		}
		rawJSON, _ := json.Marshal(a)
		rec := model.ProjectAsset{
			ProjectID: proj.ID,
			AssetKey:  key,
			IP:        a.IP,
			Port:      a.Port,
			Domain:    a.Domain,
			URL:       a.URL,
			Title:     a.Title,
			Service:   a.Service,
			Product:   a.Product,
			Country:   a.Country,
			City:      a.City,
			Sources:   strings.Join(a.Sources, ","),
			Status:    status,
			Tags:      strings.TrimSpace(req.Tags),
			AssetJSON: string(rawJSON),
			AddedBy:   user.Username,
		}
		if err := h.db.Create(&rec).Error; err == nil {
			added++
		}
	}

	h.authSvc.RecordAudit(user, "project.add_assets", proj.Name, fmt.Sprintf("入库 %d 条资产 (去重跳过 %d 条)", added, skipped), c.ClientIP())
	OK(c, gin.H{"added": added, "skipped": skipped})
}

type updateProjectAssetReq struct {
	Status *string `json:"status"`
	Tags   *string `json:"tags"`
	Notes  *string `json:"notes"`
}

func (h *ProjectHandler) UpdateAsset(c *gin.Context) {
	projectID, err := strconv.Atoi(c.Param("id"))
	if err != nil || projectID <= 0 {
		Fail(c, http.StatusBadRequest, "无效的项目 ID")
		return
	}
	assetID, err := strconv.Atoi(c.Param("assetId"))
	if err != nil || assetID <= 0 {
		Fail(c, http.StatusBadRequest, "无效的资产 ID")
		return
	}
	var proj model.Project
	if err := h.db.Select("id, archived").First(&proj, projectID).Error; err != nil {
		Fail(c, http.StatusNotFound, "项目不存在")
		return
	}
	if proj.Archived {
		Fail(c, http.StatusConflict, "项目已归档为只读状态，如需修改请先取消归档")
		return
	}
	var req updateProjectAssetReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "参数错误")
		return
	}
	var rec model.ProjectAsset
	if err := h.db.Where("id = ? AND project_id = ?", assetID, projectID).First(&rec).Error; err != nil {
		Fail(c, http.StatusNotFound, "资产记录不存在")
		return
	}
	if req.Status != nil {
		rec.Status = strings.TrimSpace(*req.Status)
	}
	if req.Tags != nil {
		rec.Tags = strings.TrimSpace(*req.Tags)
	}
	if req.Notes != nil {
		rec.Notes = strings.TrimSpace(*req.Notes)
	}
	if err := h.db.Save(&rec).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "更新资产失败")
		return
	}
	OK(c, rec)
}

func (h *ProjectHandler) DeleteAsset(c *gin.Context) {
	projectID, err := strconv.Atoi(c.Param("id"))
	if err != nil || projectID <= 0 {
		Fail(c, http.StatusBadRequest, "无效的项目 ID")
		return
	}
	assetID, err := strconv.Atoi(c.Param("assetId"))
	if err != nil || assetID <= 0 {
		Fail(c, http.StatusBadRequest, "无效的资产 ID")
		return
	}
	var proj model.Project
	if err := h.db.Select("id, archived").First(&proj, projectID).Error; err != nil {
		Fail(c, http.StatusNotFound, "项目不存在")
		return
	}
	if proj.Archived {
		Fail(c, http.StatusConflict, "项目已归档为只读状态，如需修改请先取消归档")
		return
	}
	res := h.db.Where("id = ? AND project_id = ?", assetID, projectID).Delete(&model.ProjectAsset{})
	if res.Error != nil {
		Fail(c, http.StatusInternalServerError, "删除资产失败")
		return
	}
	if res.RowsAffected == 0 {
		Fail(c, http.StatusNotFound, "资产记录不存在")
		return
	}
	OK(c, gin.H{"deleted": true})
}

func (h *ProjectHandler) ExportProjectAssets(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的项目 ID")
		return
	}
	var proj model.Project
	if err := h.db.Select("id").First(&proj, id).Error; err != nil {
		Fail(c, http.StatusNotFound, "项目不存在")
		return
	}
	format := c.DefaultQuery("format", "xlsx")
	var recs []model.ProjectAsset
	if err := h.db.Where("project_id = ?", id).Order("id desc").Find(&recs).Error; err != nil {
		Fail(c, http.StatusInternalServerError, "查询项目资产失败")
		return
	}
	assets := make([]provider.Asset, 0, len(recs))
	for _, r := range recs {
		var a provider.Asset
		if r.AssetJSON != "" && json.Unmarshal([]byte(r.AssetJSON), &a) == nil {
			assets = append(assets, a)
		} else {
			assets = append(assets, provider.Asset{
				IP: r.IP, Port: r.Port, Domain: r.Domain, URL: r.URL, Title: r.Title,
				Service: r.Service, Product: r.Product, Country: r.Country, City: r.City,
				Sources: strings.Split(r.Sources, ","),
			})
		}
	}
	data, contentType, filename, err := service.ExportAssets(assets, format)
	if err != nil {
		Fail(c, http.StatusInternalServerError, "导出失败: "+err.Error())
		return
	}
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Data(http.StatusOK, contentType, data)
}
