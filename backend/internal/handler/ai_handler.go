package handler

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"vesperlens/internal/middleware"
	"vesperlens/internal/model"
	"vesperlens/internal/service"

	"github.com/gin-gonic/gin"
)

type AIHandler struct {
	llmSvc  *service.LLMService
	aiSvc   *service.AIService
	authSvc *service.AuthService
}

func NewAIHandler(llmSvc *service.LLMService, aiSvc *service.AIService, authSvc *service.AuthService) *AIHandler {
	return &AIHandler{
		llmSvc:  llmSvc,
		aiSvc:   aiSvc,
		authSvc: authSvc,
	}
}

func (h *AIHandler) ListLLMVendors(c *gin.Context) {
	OK(c, h.llmSvc.ListVendorPresets())
}

func (h *AIHandler) ListLLMProviders(c *gin.Context) {
	list, err := h.llmSvc.ListProviders()
	if err != nil {
		Fail(c, http.StatusInternalServerError, "获取大模型配置失败")
		return
	}
	// Endpoint addresses may point to internal hosts; only admins need to see them.
	if user := middleware.CurrentUser(c); user == nil || user.Role != model.RoleAdmin {
		for i := range list {
			list[i].BaseURL = ""
		}
	}
	OK(c, list)
}

func (h *AIHandler) CreateLLMProvider(c *gin.Context) {
	var req service.LLMProviderInput
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "参数格式错误")
		return
	}
	rec, err := h.llmSvc.CreateProvider(req)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	actor := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(actor, "llm.create", rec.Name, fmt.Sprintf("新增大模型配置: vendor=%s protocol=%s model=%s enabled=%t", rec.Vendor, rec.Protocol, rec.Model, rec.Enabled), c.ClientIP())
	OK(c, rec)
}

func (h *AIHandler) UpdateLLMProvider(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的模型配置 ID")
		return
	}
	var req service.LLMProviderInput
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "参数格式错误")
		return
	}
	rec, err := h.llmSvc.UpdateProvider(uint(id), req)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	actor := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(actor, "llm.update", rec.Name, fmt.Sprintf("更新大模型配置: model=%s enabled=%t default=%t", rec.Model, rec.Enabled, rec.IsDefault), c.ClientIP())
	OK(c, rec)
}

func (h *AIHandler) DeleteLLMProvider(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的模型配置 ID")
		return
	}
	if err := h.llmSvc.DeleteProvider(uint(id)); err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	actor := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(actor, "llm.delete", strconv.Itoa(id), "删除大模型配置", c.ClientIP())
	OK(c, gin.H{"deleted": true})
}

func (h *AIHandler) SetDefaultLLMProvider(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的模型配置 ID")
		return
	}
	rec, err := h.llmSvc.SetDefaultProvider(uint(id))
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	actor := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(actor, "llm.default", rec.Name, fmt.Sprintf("设置默认大模型: id=%d model=%s", rec.ID, rec.Model), c.ClientIP())
	OK(c, rec)
}

func (h *AIHandler) TestLLMProvider(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的模型配置 ID")
		return
	}
	res, err := h.llmSvc.TestProvider(c.Request.Context(), uint(id))
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	OK(c, res)
}

func (h *AIHandler) ListConversations(c *gin.Context) {
	user := middleware.CurrentUser(c)
	list, err := h.aiSvc.ListConversations(user, 50)
	if err != nil {
		Fail(c, http.StatusInternalServerError, "获取对话列表失败")
		return
	}
	OK(c, list)
}

func (h *AIHandler) GetConversation(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的对话 ID")
		return
	}
	user := middleware.CurrentUser(c)
	detail, err := h.aiSvc.GetConversation(user, uint(id))
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	OK(c, detail)
}

func (h *AIHandler) DeleteConversation(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		Fail(c, http.StatusBadRequest, "无效的对话 ID")
		return
	}
	user := middleware.CurrentUser(c)
	if err := h.aiSvc.DeleteConversation(user, uint(id)); err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	OK(c, gin.H{"deleted": true})
}

func (h *AIHandler) Chat(c *gin.Context) {
	var req service.AIChatInput
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "对话参数格式错误")
		return
	}
	user := middleware.CurrentUser(c)
	resp, err := h.aiSvc.Chat(c.Request.Context(), user, req)
	if err != nil {
		if errors.Is(err, service.ErrAIRateLimited) {
			Fail(c, http.StatusTooManyRequests, err.Error())
			return
		}
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	OK(c, resp)
}
