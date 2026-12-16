package service

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"cyberlens/internal/config"
	"cyberlens/internal/model"
	"cyberlens/internal/provider"

	"gorm.io/gorm"
)

type ExportTaskService struct {
	baseCtx     context.Context
	db          *gorm.DB
	cfg         *config.Config
	registry    *provider.Registry
	providerSvc *ProviderService
	exportDir   string
	sem         chan struct{}
}

func NewExportTaskService(ctx context.Context, db *gorm.DB, cfg *config.Config, reg *provider.Registry, providerSvc *ProviderService) *ExportTaskService {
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
		exportDir:   exportDir,
		sem:         make(chan struct{}, 3),
	}
}

type CreateExportTaskInput struct {
	Provider    string `json:"provider" binding:"required"` // quake, zoomeye, fofa
	Query       string `json:"query" binding:"required"`
	Format      string `json:"format"`       // xlsx, csv, json
	TargetCount int    `json:"target_count"` // e.g. 200, 500, 1000
}

func (s *ExportTaskService) CreateTask(user *model.User, in CreateExportTaskInput) (*model.ExportTask, error) {
	pName := strings.ToLower(strings.TrimSpace(in.Provider))
	if _, ok := s.registry.Get(pName); !ok {
		return nil, fmt.Errorf("不支持的导出引擎: %s", pName)
	}
	if strings.TrimSpace(in.Query) == "" {
		return nil, errors.New("查询语句不能为空")
	}

	maxExport := s.providerSvc.GetSettingInt("max_export_rows", 1000)
	target := in.TargetCount
	if target <= 0 {
		target = 100
	}
	if target > maxExport {
		target = maxExport
	}

	format := strings.ToLower(strings.TrimSpace(in.Format))
	if format != "csv" && format != "json" {
		format = "xlsx"
	}

	task := &model.ExportTask{
		UserID:        user.ID,
		Username:      user.Username,
		Provider:      pName,
		Query:         strings.TrimSpace(in.Query),
		Format:        format,
		TargetCount:   target,
		EstimatedCost: target,
		Status:        "pending",
	}
	if err := s.db.Create(task).Error; err != nil {
		return nil, err
	}

	go s.runTask(task.ID)
	return task, nil
}

func (s *ExportTaskService) runTask(taskID uint) {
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

	p, ok := s.registry.Get(task.Provider)
	if !ok {
		s.failTask(&task, "未知测绘引擎")
		return
	}

	ctx, cancel := context.WithTimeout(s.baseCtx, 5*time.Minute)
	defer cancel()

	pageSize := 100
	if task.TargetCount < pageSize {
		pageSize = task.TargetCount
	}

	var collected []provider.Asset
	for page := 1; len(collected) < task.TargetCount; page++ {
		remaining := task.TargetCount - len(collected)
		size := pageSize
		if remaining < size {
			size = remaining
		}
		res, err := s.providerSvc.SearchWithFailover(ctx, p, provider.SearchParams{
			Query:       task.Query,
			Page:        page,
			PageSize:    size,
			IgnoreCache: false,
			SubType:     "all",
			Latest:      true,
		})
		if err != nil {
			if len(collected) == 0 {
				s.failTask(&task, err.Error())
				return
			}
			// Partial export succeeded; finalize what we got with warning note
			task.ErrorMsg = "部分页拉取中断: " + err.Error()
			break
		}
		if len(res.Assets) == 0 {
			break
		}
		collected = append(collected, res.Assets...)
		_ = s.db.Model(&task).Update("fetched_count", len(collected)).Error
		if int64(len(collected)) >= res.Total || len(res.Assets) < size {
			break
		}
		// Gentle pacing between pages to respect third-party rate limits
		time.Sleep(400 * time.Millisecond)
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
	return list, tx.Find(&list).Error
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
