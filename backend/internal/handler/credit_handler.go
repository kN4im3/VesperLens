package handler

import (
	"net/http"
	"strconv"

	"vesperlens/internal/middleware"
	"vesperlens/internal/service"

	"github.com/gin-gonic/gin"
)

type CreditHandler struct {
	creditSvc *service.CreditService
}

func NewCreditHandler(creditSvc *service.CreditService) *CreditHandler {
	return &CreditHandler{creditSvc: creditSvc}
}

func (h *CreditHandler) Summary(c *gin.Context) {
	user := middleware.CurrentUser(c)
	days, _ := strconv.Atoi(c.DefaultQuery("days", "14"))
	username := c.Query("username")
	sum, err := h.creditSvc.GetSummary(user, days, username)
	if err != nil {
		Fail(c, http.StatusInternalServerError, "获取积分汇总失败")
		return
	}
	OK(c, sum)
}

func (h *CreditHandler) ListLogs(c *gin.Context) {
	user := middleware.CurrentUser(c)
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	days, _ := strconv.Atoi(c.DefaultQuery("days", "30"))

	res, err := h.creditSvc.ListLogs(user, service.CreditLogFilter{
		Provider:   c.Query("provider"),
		SourceType: c.Query("source_type"),
		Kind:       c.Query("kind"),
		Username:   c.Query("username"),
		Days:       days,
		Page:       page,
		PageSize:   pageSize,
	})
	if err != nil {
		Fail(c, http.StatusInternalServerError, "读取积分明细失败")
		return
	}
	OK(c, res)
}
