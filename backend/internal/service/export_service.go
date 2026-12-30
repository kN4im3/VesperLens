package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"vesperlens/internal/config"
	"vesperlens/internal/model"
	"vesperlens/internal/provider"

	"gorm.io/gorm"
)

type ExportTaskService struct {
	baseCtx     context.Context
	db          *gorm.DB
	cfg         *config.Config
	registry    *provider.Registry
	providerSvc *ProviderService
	searchSvc   *SearchService
	exportDir   string
	sem         chan struct{}
}

func NewExportTaskService(ctx context.Context, db *gorm.DB, cfg *config.Config, reg *provider.Registry, providerSvc *ProviderService, searchSvc *SearchService) *ExportTaskService {
	if ctx == nil {
		ctx = context.Background()
	}
	exportDir := filepath.Join(cfg.DataDir, "exports")
	_ = os.MkdirAll(exportDir, 0o750)
	return &ExportTaskService{
		baseCtx:     ctx,
		db:          db,
		cfg:         cfg,
		registry:    reg,
		providerSvc: providerSvc,
		searchSvc:   searchSvc,
		exportDir:   exportDir,
		sem:         make(chan struct{}, 3),
	}
}

type CreateExportTaskInput struct {
	Provider        string                   `json:"provider"` // quake, zoomeye, fofa (or comma-separated)
	Providers       []string                 `json:"providers,omitempty"`
	Query           string                   `json:"query"`
	ProviderQueries map[string]string        `json:"provider_queries,omitempty"`
	Structured      provider.StructuredQuery `json:"structured,omitempty"`
	SubType         string                   `json:"sub_type,omitempty"`
	Format          string                   `json:"format"`       // xlsx, csv, json, ip_port, urls
	TargetCount     int                      `json:"target_count"` // per engine limit; e.g. 200, 500, 2000
	ExportAll       bool                     `json:"export_all,omitempty"`
	CacheOnly       bool                     `json:"cache_only,omitempty"`
	ForceLive       bool                     `json:"force_live,omitempty"`
}

type exportJobSpec struct {
	Providers    []string
	Queries      map[string]string
	SubType      string
	Format       string
	TargetCount  int
	DisplayQuery string
	CacheOnly    bool
	ForceLive    bool
}

func normalizeExportFormat(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "csv":
		return "csv"
	case "json":
		return "json"
	case "ip_port", "txt":
		return "ip_port"
	case "urls":
		return "urls"
	default:
		return "xlsx"
	}
}

func (s *ExportTaskService) prepareExportPlan(in CreateExportTaskInput, maxExport int) (exportJobSpec, error) {
	if maxExport <= 0 {
		maxExport = 2000
	}

	rawProviders := in.Providers
	if len(rawProviders) == 0 && strings.TrimSpace(in.Provider) != "" {
		rawProviders = strings.Split(in.Provider, ",")
	}

	seen := map[string]bool{}
	var activeProviders []string
	queries := make(map[string]string)

	for _, rp := range rawProviders {
		pName := strings.ToLower(strings.TrimSpace(rp))
		if pName == "" || seen[pName] {
			continue
		}
		p, ok := s.registry.Get(pName)
		if !ok {
			if len(rawProviders) == 1 {
				return exportJobSpec{}, fmt.Errorf("不支持的导出引擎: %s", pName)
			}
			continue
		}
		seen[pName] = true
		q := resolveEngineQuery(p, in.Query, in.Structured, in.ProviderQueries)
		if q != "" {
			activeProviders = append(activeProviders, pName)
			queries[pName] = q
		}
	}

	if len(seen) == 0 {
		return exportJobSpec{}, errors.New("请至少选择一个有效的导出引擎")
	}
	if len(activeProviders) == 0 {
		return exportJobSpec{}, errors.New("查询语句不能为空")
	}

	target := in.TargetCount
	if in.ExportAll || target > maxExport {
		target = maxExport
	} else if target <= 0 {
		target = 200
		if target > maxExport {
			target = maxExport
		}
	}

	subType := strings.TrimSpace(in.SubType)
	if subType == "" {
		subType = "all"
	}

	format := normalizeExportFormat(in.Format)
	displayQuery := formatDisplayQuery(activeProviders, in.Query, in.Structured, in.ProviderQueries)

	return exportJobSpec{
		Providers:    activeProviders,
		Queries:      queries,
		SubType:      subType,
		Format:       format,
		TargetCount:  target,
		DisplayQuery: displayQuery,
		CacheOnly:    in.CacheOnly,
		ForceLive:    in.ForceLive,
	}, nil
}

func (s *ExportTaskService) CreateTask(user *model.User, in CreateExportTaskInput) (*model.ExportTask, error) {
	maxExport := s.providerSvc.GetSettingInt("max_export_rows", 2000)
	spec, err := s.prepareExportPlan(in, maxExport)
	if err != nil {
		return nil, err
	}

	request, err := json.Marshal(in)
	if err != nil {
		return nil, err
	}

	task := &model.ExportTask{
		RequestJSON:   string(request),
		UserID:        user.ID,
		Username:      user.Username,
		Provider:      strings.Join(spec.Providers, ","),
		Query:         spec.DisplayQuery,
		Format:        spec.Format,
		TargetCount:   spec.TargetCount,
		EstimatedCost: spec.TargetCount * len(spec.Providers),
		Status:        "pending",
	}
	if err := s.db.Create(task).Error; err != nil {
		return nil, err
	}

	go s.runTask(task.ID, spec)
	return task, nil
}

func (s *ExportTaskService) runTask(taskID uint, spec exportJobSpec) {
	var task model.ExportTask
	if err := s.db.First(&task, taskID).Error; err != nil {
		return
	}

	select {
	case s.sem <- struct{}{}:
		defer func() { <-s.sem }()
	case <-s.baseCtx.Done():
		s.failTask(&task, "服务正在关闭，任务已取消")
		return
	}

	_ = s.db.Model(&task).Update("status", "running").Error

	ctx, cancel := context.WithTimeout(s.baseCtx, 8*time.Minute)
	defer cancel()

	pageSize := 100
	if spec.TargetCount < pageSize {
		pageSize = spec.TargetCount
	}

	var provResults []*provider.ProviderSearchResult
	var warnings []string
	totalRawFetched := 0
	totalCachedReused := 0
	totalNewlyFetched := 0
	taskUser := &model.User{ID: task.UserID, Username: task.Username}

	for _, pName := range spec.Providers {
		if ctx.Err() != nil {
			warnings = append(warnings, "导出任务已超时或取消")
			break
		}
		queryStr := spec.Queries[pName]
		if s.searchSvc != nil {
			poolRes, err := s.searchSvc.FetchPoolSlice(ctx, PoolFetchOptions{
				ProviderName:        pName,
				Query:               queryStr,
				SubType:             spec.SubType,
				Latest:              true,
				Offset:              0,
				Limit:               spec.TargetCount,
				ForceRefresh:        spec.ForceLive,
				OnlyCached:          spec.CacheOnly,
				User:                taskUser,
				SourceType:          "export",
				CheckDailyLimit:     false,
				MaxUpstreamPageSize: 100,
				MaxFetchCap:         spec.TargetCount,
				PageDelay:           350 * time.Millisecond,
			})
			if err != nil {
				warnings = append(warnings, fmt.Sprintf("%s: %v", pName, err))
				continue
			}
			if poolRes.PartialError != "" {
				warnings = append(warnings, fmt.Sprintf("%s: 拉取中途中断 (%s)", pName, poolRes.PartialError))
			}
			totalCachedReused += poolRes.CachedUsed
			totalNewlyFetched += poolRes.FetchedNew
			if len(poolRes.Result.Assets) > 0 {
				totalRawFetched += len(poolRes.Result.Assets)
				_ = s.db.Model(&task).Updates(map[string]any{
					"fetched_count": totalRawFetched,
					"cached_count":  totalCachedReused,
					"actual_cost":   totalNewlyFetched,
				}).Error
				provResults = append(provResults, &provider.ProviderSearchResult{
					Provider: pName,
					Assets:   poolRes.Result.Assets,
				})
			}
			continue
		}

		// Fallback if searchSvc is nil (e.g. isolated unit tests). It always talks to the upstream engine,
		// so it must never run for a cache-only job.
		if spec.CacheOnly {
			continue
		}
		p, ok := s.registry.Get(pName)
		if !ok {
			warnings = append(warnings, fmt.Sprintf("未知测绘引擎: %s", pName))
			continue
		}
		var engineAssets []provider.Asset

		for page := 1; len(engineAssets) < spec.TargetCount; page++ {
			remaining := spec.TargetCount - len(engineAssets)
			size := pageSize
			if remaining < size {
				size = remaining
			}
			res, err := s.providerSvc.SearchWithFailover(ctx, p, provider.SearchParams{
				Query:       queryStr,
				Page:        page,
				PageSize:    size,
				IgnoreCache: spec.ForceLive,
				SubType:     spec.SubType,
				Latest:      true,
			})
			if err != nil {
				warnings = append(warnings, fmt.Sprintf("%s: %v", p.DisplayName(), err))
				break
			}
			if len(res.Assets) == 0 {
				break
			}
			engineAssets = append(engineAssets, res.Assets...)
			totalRawFetched += len(res.Assets)
			totalNewlyFetched += len(res.Assets)
			_ = s.db.Model(&task).Updates(map[string]any{
				"fetched_count": totalRawFetched,
				"actual_cost":   totalNewlyFetched,
			}).Error

			if int64(len(engineAssets)) >= res.Total || len(res.Assets) < size || len(engineAssets) >= spec.TargetCount {
				break
			}
			select {
			case <-ctx.Done():
				warnings = append(warnings, fmt.Sprintf("%s: 任务中断", p.DisplayName()))
			case <-time.After(400 * time.Millisecond):
			}
			if ctx.Err() != nil {
				break
			}
		}

		if len(engineAssets) > 0 {
			provResults = append(provResults, &provider.ProviderSearchResult{
				Provider: pName,
				Assets:   engineAssets,
			})
		}
	}

	var collected []provider.Asset
	if len(provResults) == 1 {
		collected = provResults[0].Assets
	} else if len(provResults) > 1 {
		collected = provider.MergeAndDeduplicate(provResults)
	}

	if len(collected) == 0 {
		msg := "未拉取到任何资产数据"
		if spec.CacheOnly {
			msg = "本地尚无该查询的缓存数据，请先执行查询或取消「仅导出已缓存」"
		} else if len(warnings) > 0 {
			msg = strings.Join(warnings, "；")
		}
		s.failTask(&task, msg)
		return
	}
	if len(warnings) > 0 {
		task.ErrorMsg = "部分引擎拉取提示: " + strings.Join(warnings, "；")
	}

	data, _, fileName, err := ExportAssets(collected, task.Format)
	if err != nil {
		s.failTask(&task, "生成导出文件失败: "+err.Error())
		return
	}

	savedName := fmt.Sprintf("task-%d-%s", task.ID, fileName)
	fullPath := filepath.Join(s.exportDir, savedName)
	if err := os.WriteFile(fullPath, data, 0o640); err != nil {
		s.failTask(&task, "写入导出文件失败: "+err.Error())
		return
	}

	now := time.Now()
	task.Status = "completed"
	task.FetchedCount = len(collected)
	task.CachedCount = totalCachedReused
	task.ActualCost = totalNewlyFetched
	task.FilePath = fullPath
	task.FileName = fileName
	task.FinishedAt = &now
	_ = s.db.Save(&task).Error
}

func (s *ExportTaskService) failTask(task *model.ExportTask, msg string) {
	now := time.Now()
	task.Status = "failed"
	task.ErrorMsg = msg
	task.FinishedAt = &now
	_ = s.db.Save(task).Error
}

func (s *ExportTaskService) ListTasks(user *model.User, limit int) ([]model.ExportTask, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	tx := s.db.Model(&model.ExportTask{}).Order("created_at desc").Limit(limit)
	if user.Role != model.RoleAdmin {
		tx = tx.Where("user_id = ?", user.ID)
	}
	var list []model.ExportTask
	err := tx.Find(&list).Error
	for i := range list {
		list[i].Retryable = list[i].RequestJSON != ""
	}
	return list, err
}

// RetryTask submits a failed task's original request again, as a new task owned by the caller.
func (s *ExportTaskService) RetryTask(user *model.User, id uint) (*model.ExportTask, error) {
	var task model.ExportTask
	if err := s.db.First(&task, id).Error; err != nil {
		return nil, errors.New("导出任务不存在")
	}
	if user.Role != model.RoleAdmin && task.UserID != user.ID {
		return nil, errors.New("无权重新发起他人导出任务")
	}
	if task.Status != "failed" {
		return nil, errors.New("只有失败的任务可以重新发起")
	}
	var in CreateExportTaskInput
	if task.RequestJSON == "" || json.Unmarshal([]byte(task.RequestJSON), &in) != nil {
		return nil, errors.New("该任务没有记录原始参数，请回到测绘页重新导出")
	}
	return s.CreateTask(user, in)
}

func (s *ExportTaskService) GetTaskForDownload(user *model.User, id uint) (*model.ExportTask, error) {
	var task model.ExportTask
	if err := s.db.First(&task, id).Error; err != nil {
		return nil, errors.New("导出任务不存在")
	}
	if user.Role != model.RoleAdmin && task.UserID != user.ID {
		return nil, errors.New("无权下载他人导出任务")
	}
	if task.Status != "completed" || task.FilePath == "" {
		return nil, errors.New("导出任务尚未完成或无可用文件")
	}
	absDir, err := filepath.Abs(s.exportDir)
	if err != nil {
		return nil, errors.New("导出目录不可用")
	}
	absFile, err := filepath.Abs(task.FilePath)
	if err != nil {
		return nil, errors.New("导出文件路径无效")
	}
	rel, err := filepath.Rel(absDir, absFile)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return nil, errors.New("非法的导出文件路径")
	}
	task.FilePath = absFile
	return &task, nil
}
