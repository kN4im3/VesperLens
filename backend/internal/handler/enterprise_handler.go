package handler

import (
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"

	"cyberlens/internal/middleware"
	"cyberlens/internal/service"

	"github.com/gin-gonic/gin"
)

type EnterpriseHandler struct {
	entSvc  *service.EnterpriseService
	authSvc *service.AuthService
}

func NewEnterpriseHandler(entSvc *service.EnterpriseService, authSvc *service.AuthService) *EnterpriseHandler {
	return &EnterpriseHandler{entSvc: entSvc, authSvc: authSvc}
}

func (h *EnterpriseHandler) List(c *gin.Context) {
	if c.Query("page") != "" || c.Query("page_size") != "" {
		page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
		pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
		res, err := h.entSvc.ListEnterprisesPaged(c.Query("q"), page, pageSize)
		if err != nil {
			Fail(c, http.StatusInternalServerError, "获取企业清单失败")
			return
		}
		OK(c, res)
		return
	}
	list, err := h.entSvc.ListEnterprises(c.Query("q"))
	if err != nil {
		Fail(c, http.StatusInternalServerError, "获取企业清单失败")
		return
	}
	OK(c, list)
}

func (h *EnterpriseHandler) Get(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的企业 ID")
		return
	}
	detail, err := h.entSvc.GetEnterprise(uint(id))
	if err != nil {
		Fail(c, http.StatusNotFound, err.Error())
		return
	}
	OK(c, detail)
}

func (h *EnterpriseHandler) Create(c *gin.Context) {
	var in service.EnterpriseInput
	if err := c.ShouldBindJSON(&in); err != nil {
		Fail(c, http.StatusBadRequest, "企业参数格式错误")
		return
	}
	user := middleware.CurrentUser(c)
	ent, err := h.entSvc.CreateEnterprise(user, in)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "enterprise.create", ent.Name, "新建企业情报档案", c.ClientIP())
	OK(c, ent)
}

func (h *EnterpriseHandler) Update(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的企业 ID")
		return
	}
	var in service.EnterpriseInput
	if err := c.ShouldBindJSON(&in); err != nil {
		Fail(c, http.StatusBadRequest, "企业参数格式错误")
		return
	}
	ent, err := h.entSvc.UpdateEnterprise(uint(id), in)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	user := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(user, "enterprise.update", ent.Name, "更新企业档案信息", c.ClientIP())
	OK(c, ent)
}

func (h *EnterpriseHandler) Delete(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的企业 ID")
		return
	}
	if err := h.entSvc.DeleteEnterprise(uint(id)); err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	user := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(user, "enterprise.delete", strconv.Itoa(id), "删除企业档案", c.ClientIP())
	OK(c, gin.H{"deleted": true})
}

func (h *EnterpriseHandler) Graph(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的企业 ID")
		return
	}
	depth, _ := strconv.Atoi(c.DefaultQuery("depth", "3"))
	minRatio, _ := strconv.ParseFloat(c.DefaultQuery("min_ratio", "0"), 64)
	direction := c.DefaultQuery("direction", "both")
	graph, err := h.entSvc.GetEquityGraph(uint(id), depth, minRatio, direction)
	if err != nil {
		Fail(c, http.StatusNotFound, err.Error())
		return
	}
	OK(c, graph)
}

type createRelationReq struct {
	ChildID      uint    `json:"child_id" binding:"required"`
	RelationType string  `json:"relation_type"`
	HoldingRatio float64 `json:"holding_ratio"`
	InvestAmount string  `json:"invest_amount"`
	Notes        string  `json:"notes"`
}

func (h *EnterpriseHandler) CreateRelation(c *gin.Context) {
	parentID, err := strconv.Atoi(c.Param("id"))
	if err != nil || parentID <= 0 {
		Fail(c, http.StatusBadRequest, "无效的母公司 ID")
		return
	}
	var req createRelationReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "股权关系参数错误")
		return
	}
	rel, err := h.entSvc.CreateRelation(uint(parentID), req.ChildID, req.RelationType, req.HoldingRatio, req.InvestAmount, req.Notes, "manual")
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	user := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(user, "enterprise.relation.create", fmt.Sprintf("%d->%d", parentID, req.ChildID), fmt.Sprintf("新增股权关系 %.1f%%", req.HoldingRatio), c.ClientIP())
	OK(c, rel)
}

func (h *EnterpriseHandler) DeleteRelation(c *gin.Context) {
	relID, err := strconv.Atoi(c.Param("relId"))
	if err != nil || relID <= 0 {
		Fail(c, http.StatusBadRequest, "无效的关联 ID")
		return
	}
	if err := h.entSvc.DeleteRelation(uint(relID)); err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	OK(c, gin.H{"deleted": true})
}

func (h *EnterpriseHandler) DownloadTemplate(c *gin.Context) {
	data, err := h.entSvc.BuildImportTemplateXLSX()
	if err != nil {
		Fail(c, http.StatusInternalServerError, "生成模板失败")
		return
	}
	c.Header("Content-Disposition", `attachment; filename="cyberlens-enterprise-template.xlsx"`)
	c.Data(http.StatusOK, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data)
}

func (h *EnterpriseHandler) Import(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<20)
	fh, err := c.FormFile("file")
	if err != nil {
		Fail(c, http.StatusBadRequest, "请选择需要导入的 Excel (.xlsx) 或 CSV (.csv) 文件")
		return
	}
	ext := strings.ToLower(filepath.Ext(fh.Filename))
	if ext != ".xlsx" && ext != ".csv" {
		Fail(c, http.StatusBadRequest, "仅支持导入 .xlsx 或 .csv 文件")
		return
	}
	if fh.Size > 15<<20 {
		Fail(c, http.StatusBadRequest, "导入文件大小不能超过 15 MB")
		return
	}
	f, err := fh.Open()
	if err != nil {
		Fail(c, http.StatusBadRequest, "打开上传文件失败")
		return
	}
	defer f.Close()

	data, err := io.ReadAll(io.LimitReader(f, 16<<20))
	if err != nil {
		Fail(c, http.StatusBadRequest, "读取上传文件失败")
		return
	}
	user := middleware.CurrentUser(c)
	res, err := h.entSvc.ImportSpreadsheet(user, fh.Filename, data)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "enterprise.import", fh.Filename, fmt.Sprintf("导入企业 %d 家 / 关系 %d 条 / ICP %d 条", res.EnterprisesCreated, res.RelationsCreated, res.ICPCreated), c.ClientIP())
	OK(c, res)
}

func (h *EnterpriseHandler) ListICP(c *gin.Context) {
	entID, _ := strconv.Atoi(c.DefaultQuery("enterprise_id", "0"))
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.Query("page_size"))
	if pageSize <= 0 {
		pageSize, _ = strconv.Atoi(c.DefaultQuery("limit", "50"))
	}
	res, err := h.entSvc.ListICPRecordsPaged(c.Query("q"), uint(entID), c.Query("source"), page, pageSize)
	if err != nil {
		Fail(c, http.StatusInternalServerError, "获取 ICP 备案列表失败")
		return
	}
	OK(c, res)
}

func (h *EnterpriseHandler) CreateICP(c *gin.Context) {
	var in service.ICPRecordInput
	if err := c.ShouldBindJSON(&in); err != nil {
		Fail(c, http.StatusBadRequest, "ICP 备案参数错误")
		return
	}
	user := middleware.CurrentUser(c)
	rec, err := h.entSvc.CreateICPRecord(user, in)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	OK(c, rec)
}

func (h *EnterpriseHandler) DeleteICP(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的 ICP 记录 ID")
		return
	}
	if err := h.entSvc.DeleteICPRecord(uint(id)); err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	OK(c, gin.H{"deleted": true})
}

type icpLookupReq struct {
	Keyword   string   `json:"keyword" binding:"required"`
	Mode      string   `json:"mode"`
	Providers []string `json:"providers"`
	ForceLive bool     `json:"force_live"`
}

func (h *EnterpriseHandler) LookupICP(c *gin.Context) {
	var req icpLookupReq
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "请输入需要反查的企业名称、域名或备案号")
		return
	}
	user := middleware.CurrentUser(c)
	res, err := h.entSvc.LookupICP(c.Request.Context(), user, req.Keyword, req.Mode, req.Providers, req.ForceLive)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "icp.lookup", req.Keyword, fmt.Sprintf("ICP 反查 (%s) 新增 %d / 更新 %d", res.Mode, res.Inserted, res.Updated), c.ClientIP())
	OK(c, res)
}

func (h *EnterpriseHandler) ExportICP(c *gin.Context) {
	entID, _ := strconv.Atoi(c.DefaultQuery("enterprise_id", "0"))
	records, err := h.entSvc.ListAllICPRecordsForExport(c.Query("q"), uint(entID), c.Query("source"), 50000)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if len(records) == 0 {
		Fail(c, http.StatusBadRequest, "暂无可导出的 ICP 备案记录")
		return
	}
	format := strings.TrimSpace(c.DefaultQuery("format", "xlsx"))
	data, contentType, filename, err := h.entSvc.ExportICPRecords(records, format)
	if err != nil {
		Fail(c, http.StatusInternalServerError, "导出失败: "+err.Error())
		return
	}
	user := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(user, "icp.export", format, fmt.Sprintf("导出 %d 条 ICP 备案记录", len(records)), c.ClientIP())
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Data(http.StatusOK, contentType, data)
}

func (h *EnterpriseHandler) Aggregate(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的企业 ID")
		return
	}
	var opts service.AggregateEnterpriseOptions
	_ = c.ShouldBindJSON(&opts)
	user := middleware.CurrentUser(c)
	res, err := h.entSvc.AggregateAssets(c.Request.Context(), user, uint(id), opts)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "enterprise.aggregate", res.EnterpriseName, fmt.Sprintf("企业聚合测绘（覆盖 %d 家公司，去重资产 %d 条）", res.CompanyCount, res.TotalAssets), c.ClientIP())
	OK(c, res)
}

func (h *EnterpriseHandler) ListAssets(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的企业 ID")
		return
	}
	if c.Query("page") != "" || c.Query("page_size") != "" {
		page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
		pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
		res, err := h.entSvc.ListEnterpriseAssetsPaged(uint(id), c.Query("q"), page, pageSize)
		if err != nil {
			Fail(c, http.StatusInternalServerError, "获取企业聚合资产失败")
			return
		}
		OK(c, res)
		return
	}
	list, err := h.entSvc.ListEnterpriseAssets(uint(id), c.Query("q"))
	if err != nil {
		Fail(c, http.StatusInternalServerError, "获取企业聚合资产失败")
		return
	}
	OK(c, list)
}

func (h *EnterpriseHandler) DiscoverClues(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的企业 ID")
		return
	}
	var in service.DiscoverEnterpriseCluesInput
	_ = c.ShouldBindJSON(&in)
	user := middleware.CurrentUser(c)
	res, err := h.entSvc.DiscoverEnterpriseClues(c.Request.Context(), user, uint(id), in)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "enterprise.discover", res.EnterpriseName, fmt.Sprintf("测绘发现线索：ICP 新增 %d / 更新 %d，候选企业 %d 家", res.ICPInserted, res.ICPUpdated, len(res.Candidates)), c.ClientIP())
	OK(c, res)
}

func (h *EnterpriseHandler) ConfirmClues(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的企业 ID")
		return
	}
	var in service.ConfirmCluesInput
	if err := c.ShouldBindJSON(&in); err != nil {
		Fail(c, http.StatusBadRequest, "线索确认参数格式错误")
		return
	}
	user := middleware.CurrentUser(c)
	res, err := h.entSvc.ConfirmEnterpriseClues(user, uint(id), in)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "enterprise.clues.confirm", strconv.Itoa(id), fmt.Sprintf("确认入库企业 %d 家，关联 %d 条，跳过 %d 条", res.CreatedEnterprises, res.CreatedRelations, res.Skipped), c.ClientIP())
	OK(c, res)
}

func (h *EnterpriseHandler) ExportAssets(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的企业 ID")
		return
	}
	format := strings.TrimSpace(c.DefaultQuery("format", "xlsx"))
	data, contentType, filename, err := h.entSvc.ExportEnterpriseAssets(uint(id), c.Query("q"), format)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	user := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(user, "enterprise.assets.export", strconv.Itoa(id), fmt.Sprintf("导出企业聚合资产 (%s)", format), c.ClientIP())
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Data(http.StatusOK, contentType, data)
}

func (h *EnterpriseHandler) RegistryExpand(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的企业 ID")
		return
	}
	var in service.RegistryExpandInput
	_ = c.ShouldBindJSON(&in)
	user := middleware.CurrentUser(c)
	res, err := h.entSvc.ExpandFromRegistry(c.Request.Context(), user, uint(id), in)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	h.authSvc.RecordAudit(user, "enterprise.registry_expand", res.EnterpriseName, fmt.Sprintf("工商穿透：新增企业 %d / 写入关系 %d / 保留 %d，请求 %d 次", res.CompaniesCreated, res.RelationsWritten, res.RelationsKept, res.Requests), c.ClientIP())
	OK(c, res)
}
