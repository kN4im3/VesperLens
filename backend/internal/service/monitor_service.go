package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"cyberlens/internal/model"
	"cyberlens/internal/provider"

	"gorm.io/gorm"
)

type MonitorService struct {
	db          *gorm.DB
	registry    *provider.Registry
	providerSvc *ProviderService
}

func NewMonitorService(db *gorm.DB, reg *provider.Registry, providerSvc *ProviderService) *MonitorService {
	return &MonitorService{
		db:          db,
		registry:    reg,
		providerSvc: providerSvc,
	}
}

// StartScheduler runs a lightweight background loop checking for due monitor tasks every 60 seconds.
func (s *MonitorService) StartScheduler(ctx context.Context) {
	ticker := time.NewTicker(60 * time.Second)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.runDueTasks(ctx)
			}
		}
	}()
}

func (s *MonitorService) runDueTasks(ctx context.Context) {
	var tasks []model.MonitorTask
	now := time.Now()
	if err := s.db.Where("enabled = ? AND (next_run_at IS NULL OR next_run_at <= ?)", true, now).Find(&tasks).Error; err != nil {
		return
	}
	for i := range tasks {
		if ctx.Err() != nil {
			return
		}
		taskCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
		_, err := s.RunTask(taskCtx, tasks[i].ID)
		cancel()
		if err != nil {
			log.Printf("[CyberLens Monitor] task=%d (%s) error: %v", tasks[i].ID, tasks[i].Name, err)
		}
	}
}

func (s *MonitorService) RunTask(ctx context.Context, taskID uint) (*model.MonitorAlert, error) {
	var task model.MonitorTask
	if err := s.db.First(&task, taskID).Error; err != nil {
		return nil, fmt.Errorf("监控任务不存在")
	}

	p, ok := s.registry.Get(task.Provider)
	if !ok {
		return nil, fmt.Errorf("未知测绘引擎: %s", task.Provider)
	}

	now := time.Now()
	nextRun := now.Add(time.Duration(maxInt(task.IntervalMinutes, 10)) * time.Minute)
	task.LastRunAt = &now
	task.NextRunAt = &nextRun

	res, err := s.providerSvc.SearchWithFailover(ctx, p, provider.SearchParams{
		Query:       task.Query,
		Page:        1,
		PageSize:    maxInt(task.PageSize, 20),
		IgnoreCache: true,
		SubType:     "all",
		Latest:      true,
	})
	if err != nil {
		task.LastStatus = "error"
		task.LastError = err.Error()
		_ = s.db.Save(&task).Error
		return nil, err
	}

	var prevKeys []string
	if task.SnapshotKeysJSON != "" {
		_ = json.Unmarshal([]byte(task.SnapshotKeysJSON), &prevKeys)
	}
	prevSet := make(map[string]bool, len(prevKeys))
	for _, k := range prevKeys {
		prevSet[k] = true
	}

	currentKeys := make([]string, 0, len(res.Assets))
	var newAssets []provider.Asset
	isFirstSnapshot := len(prevKeys) == 0

	for _, a := range res.Assets {
		key := fmt.Sprintf("%s:%d:%s", a.IP, a.Port, strings.ToLower(a.Domain))
		currentKeys = append(currentKeys, key)
		if !isFirstSnapshot && !prevSet[key] {
			newAssets = append(newAssets, a)
		}
	}

	// Merge previous + current keys so snapshot grows and doesn't re-alert on pagination drift
	allKnown := make([]string, 0, len(prevSet)+len(currentKeys))
	seen := map[string]bool{}
	for _, k := range append(prevKeys, currentKeys...) {
		if !seen[k] {
			seen[k] = true
			allKnown = append(allKnown, k)
		}
	}
	if len(allKnown) > 5000 {
		allKnown = allKnown[len(allKnown)-5000:]
	}

	snapBytes, _ := json.Marshal(allKnown)
	task.SnapshotKeysJSON = string(snapBytes)
	task.LastTotal = res.Total
	task.LastStatus = "ok"
	task.LastError = ""
	_ = s.db.Save(&task).Error

	// If newly exposed assets detected (or first baseline established with webhook test? only alert on real diff > 0)
	if len(newAssets) == 0 {
		return nil, nil
	}

	newBytes, _ := json.Marshal(newAssets)
	alert := &model.MonitorAlert{
		MonitorTaskID: task.ID,
		MonitorName:   task.Name,
		Provider:      task.Provider,
		Query:         task.Query,
		NewCount:      len(newAssets),
		TotalCount:    res.Total,
		NewAssetsJSON: string(newBytes),
	}

	if strings.TrimSpace(task.WebhookURL) != "" {
		if err := s.sendWebhook(ctx, &task, newAssets); err != nil {
			alert.Notified = false
			alert.NotifyError = err.Error()
		} else {
			alert.Notified = true
		}
	}

	_ = s.db.Create(alert).Error
	return alert, nil
}

func (s *MonitorService) sendWebhook(ctx context.Context, task *model.MonitorTask, newAssets []provider.Asset) error {
	var lines []string
	for i, a := range newAssets {
		if i >= 10 {
			lines = append(lines, fmt.Sprintf("... 等共 %d 条新增资产", len(newAssets)))
			break
		}
		lines = append(lines, fmt.Sprintf("- %s:%d | %s | %s", a.IP, a.Port, a.Service, a.Title))
	}

	text := fmt.Sprintf(
		"【CyberLens 资产变更告警】\n监控任务: %s\n测绘引擎: %s\n查询语法: %s\n发现新增资产: %d 条\n%s",
		task.Name, strings.ToUpper(task.Provider), task.Query, len(newAssets), strings.Join(lines, "\n"),
	)

	var payload any
	switch strings.ToLower(task.WebhookType) {
	case "feishu":
		payload = map[string]any{
			"msg_type": "text",
			"content":  map[string]string{"text": text},
		}
	case "dingtalk", "wecom":
		payload = map[string]any{
			"msgtype": "text",
			"text":    map[string]string{"content": text},
		}
	default:
		payload = map[string]any{
			"event":        "cyberlens.monitor.new_assets",
			"monitor_name": task.Name,
			"provider":     task.Provider,
			"query":        task.Query,
			"new_count":    len(newAssets),
			"summary":      text,
			"assets":       newAssets,
			"timestamp":    time.Now().Format(time.RFC3339),
		}
	}

	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}

	if err := ValidateWebhookURL(task.WebhookURL); err != nil {
		return fmt.Errorf("webhook 地址不安全: %w", err)
	}

	proxyURL := s.providerSvc.GetSetting("proxy_url", "")
	client, err := NewSafeHTTPClient(15*time.Second, false, AllowPrivateWebhooks(), proxyURL)
	if err != nil {
		return err
	}
	defer client.CloseIdleConnections()

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, task.WebhookURL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("webhook HTTP %d: %s", resp.StatusCode, string(respBody))
	}
	return nil
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
