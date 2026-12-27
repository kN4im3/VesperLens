package handler

import (
	"fmt"
	"net/http"

	"vesperlens/internal/middleware"
	"vesperlens/internal/service"

	"github.com/gin-gonic/gin"
)

type ProviderHandler struct {
	providerSvc *service.ProviderService
	authSvc     *service.AuthService
}

func NewProviderHandler(providerSvc *service.ProviderService, authSvc *service.AuthService) *ProviderHandler {
	return &ProviderHandler{providerSvc: providerSvc, authSvc: authSvc}
}

func (h *ProviderHandler) List(c *gin.Context) {
	list, err := h.providerSvc.ListConfigs()
	if err != nil {
		Fail(c, http.StatusInternalServerError, "获取测绘引擎配置失败")
		return
	}
	OK(c, list)
}

func (h *ProviderHandler) Update(c *gin.Context) {
	name := c.Param("name")
	var req service.UpdateProviderInput
	if err := c.ShouldBindJSON(&req); err != nil {
		Fail(c, http.StatusBadRequest, "参数格式错误")
		return
	}
	updated, err := h.providerSvc.UpdateConfig(name, req)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	actor := middleware.CurrentUser(c)
	h.authSvc.RecordAudit(actor, "provider.update", name, fmt.Sprintf("更新引擎配置: enabled=%t base_url=%s", updated.Enabled, updated.BaseURL), c.ClientIP())
	OK(c, updated)
}

func (h *ProviderHandler) TestConnection(c *gin.Context) {
	name := c.Param("name")
	quota, err := h.providerSvc.CheckQuota(c.Request.Context(), name)
	if err != nil {
		Fail(c, http.StatusBadRequest, err.Error())
		return
	}
	OK(c, quota)
}

func (h *ProviderHandler) Quotas(c *gin.Context) {
	quotas, err := h.providerSvc.GetAllQuotas(c.Request.Context())
	if err != nil {
		Fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	OK(c, quotas)
}
