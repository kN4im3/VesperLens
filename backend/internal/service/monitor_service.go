package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	"vesperlens/internal/model"
	"vesperlens/internal/provider"

	"gorm.io/gorm"
)

type MonitorService struct {
	db          *gorm.DB
	registry    *provider.Registry
	providerSvc *ProviderService
	creditSvc   *CreditService
}

func NewMonitorService(db *gorm.DB, reg *provider.Registry, providerSvc *ProviderService, creditSvc *CreditService) *MonitorService {
	return &MonitorService{
		db:          db,
		registry:    reg,
		providerSvc: providerSvc,
		creditSvc:   creditSvc,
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
			log.Printf("[VesperLens Monitor] task=%d (%s) error: %v", tasks[i].ID, tasks[i].Name, err)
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

	res, keyLabel, err := s.providerSvc.SearchWithFailoverMeta(ctx, p, provider.SearchParams{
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
	if s.creditSvc != nil {
		s.creditSvc.Record(model.CreditLog{
			UserID:           task.UserID,
			Username:         task.Username,
			SourceType:       "monitor",
			Provider:         task.Provider,
			Query:            task.Query,
			FetchedRows:      len(res.Assets),
			EstimatedCredits: len(res.Assets),
			KeyLabel:         keyLabel,
			FromCache:        false,
		})
	}

	var prevKeys []string
	if task.SnapshotKeysJSON != "" {
		_ = json.Unmarshal([]byte(task.SnapshotKeysJSON), &prevKeys)
	}
	prevSet := make(map[string]bool, len(prevKeys))
	for _, k := range prevKeys {
		prevSet[k] = true
	}

	prevState := make(map[string]AssetSnapshot)
	if task.SnapshotStateJSON != "" {
		_ = json.Unmarshal([]byte(task.SnapshotStateJSON), &prevState)
	}
	nextState := make(map[string]AssetSnapshot, len(prevState)+len(res.Assets))
	for k, v := range prevState {
		nextState[k] = v
	}

	currentKeys := make([]string, 0, len(res.Assets))
	var newAssets []provider.Asset
	var changedRecords []AssetChangeRecord
	isFirstSnapshot := len(prevKeys) == 0 && len(prevState) == 0

	for _, a := range res.Assets {
		key := fmt.Sprintf("%s:%d:%s", a.IP, a.Port, strings.ToLower(a.Domain))
		currentKeys = append(currentKeys, key)
		snap := TakeAssetSnapshot(a)
		if !isFirstSnapshot {
			if !prevSet[key] {
				newAssets = append(newAssets, a)
			} else if oldSnap, ok := prevState[key]; ok {
				if changes := CompareAssetSnapshots(oldSnap, snap); len(changes) > 0 {
					changedRecords = append(changedRecords, AssetChangeRecord{
						AssetKey: key,
						IP:       a.IP,
						Port:     a.Port,
						Domain:   a.Domain,
						Changes:  changes,
					})
				}
			}
		}
		if existingSnap, ok := nextState[key]; ok {
			nextState[key] = MergeAssetSnapshot(existingSnap, snap)
		} else {
			nextState[key] = snap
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

	// Cap SnapshotStateJSON to the latest 2000 tracked assets
	stateCap := allKnown
	if len(stateCap) > 2000 {
		stateCap = stateCap[len(stateCap)-2000:]
	}
	trimmedState := make(map[string]AssetSnapshot, len(stateCap))
	for _, k := range stateCap {
		if snap, ok := nextState[k]; ok {
			trimmedState[k] = snap
		}
	}

	snapBytes, _ := json.Marshal(allKnown)
	stateBytes, _ := json.Marshal(trimmedState)
	task.SnapshotKeysJSON = string(snapBytes)
	task.SnapshotStateJSON = string(stateBytes)
	task.LastTotal = res.Total
	task.LastStatus = "ok"
	task.LastError = ""
	_ = s.db.Save(&task).Error

	if len(newAssets) == 0 && len(changedRecords) == 0 {
		return nil, nil
	}

	newBytes, _ := json.Marshal(newAssets)
	changesBytes, _ := json.Marshal(changedRecords)
	alert := &model.MonitorAlert{
		MonitorTaskID: task.ID,
		MonitorName:   task.Name,
		Provider:      task.Provider,
		Query:         task.Query,
		NewCount:      len(newAssets),
		ChangedCount:  len(changedRecords),
		TotalCount:    res.Total,
		NewAssetsJSON: string(newBytes),
		ChangesJSON:   string(changesBytes),
	}

	whType, whURL := s.resolveWebhookTarget(&task)
	if whURL != "" {
		if err := s.sendWebhookPayload(ctx, whType, whURL, &task, newAssets, changedRecords); err != nil {
			alert.Notified = false
			alert.NotifyError = err.Error()
		} else {
			alert.Notified = true
		}
	}

	_ = s.db.Create(alert).Error
	return alert, nil
}

func (s *MonitorService) resolveWebhookTarget(task *model.MonitorTask) (string, string) {
	if task.ChannelID != nil && *task.ChannelID > 0 {
		var ch model.NotificationChannel
		if err := s.db.First(&ch, *task.ChannelID).Error; err == nil && ch.Enabled && strings.TrimSpace(string(ch.WebhookURL)) != "" {
			return ch.Type, strings.TrimSpace(string(ch.WebhookURL))
		}
	}
	return task.WebhookType, strings.TrimSpace(string(task.WebhookURL))
}

func (s *MonitorService) SendTestWebhook(ctx context.Context, webhookType, webhookURL, channelName string) error {
	text := fmt.Sprintf("【VesperLens 通知渠道测试】\n渠道名称: %s\n时间: %s\n状态: 连通测试成功", channelName, time.Now().Format("2006-01-02 15:04:05"))
	payload := buildWebhookPayload(webhookType, text, map[string]any{
		"event":        "vesperlens.channel.test",
		"channel_name": channelName,
		"summary":      text,
		"timestamp":    time.Now().Format(time.RFC3339),
	})
	return s.dispatchWebhook(ctx, webhookURL, payload)
}

func (s *MonitorService) sendWebhookPayload(ctx context.Context, webhookType, webhookURL string, task *model.MonitorTask, newAssets []provider.Asset, changedRecords []AssetChangeRecord) error {
	var sections []string
	if len(newAssets) > 0 {
		var lines []string
		for i, a := range newAssets {
			if i >= 10 {
				lines = append(lines, fmt.Sprintf("... 等共 %d 条新增资产", len(newAssets)))
				break
			}
			lines = append(lines, fmt.Sprintf("- [新增] %s:%d | %s | %s", a.IP, a.Port, a.Service, a.Title))
		}
		sections = append(sections, fmt.Sprintf("发现新增资产 %d 条:\n%s", len(newAssets), strings.Join(lines, "\n")))
	}
	if len(changedRecords) > 0 {
		var lines []string
		for i, rec := range changedRecords {
			if i >= 10 {
				lines = append(lines, fmt.Sprintf("... 等共 %d 条字段变更", len(changedRecords)))
				break
			}
			var parts []string
			for _, ch := range rec.Changes {
				parts = append(parts, fmt.Sprintf("%s: %s -> %s", ch.Label, ch.Before, ch.After))
			}
			lines = append(lines, fmt.Sprintf("- [变更] %s:%d (%s)", rec.IP, rec.Port, strings.Join(parts, "; ")))
		}
		sections = append(sections, fmt.Sprintf("发现已有资产字段变更 %d 条:\n%s", len(changedRecords), strings.Join(lines, "\n")))
	}

	text := fmt.Sprintf(
		"【VesperLens 资产变更告警】\n监控任务: %s\n测绘引擎: %s\n查询语法: %s\n%s",
		task.Name, strings.ToUpper(task.Provider), task.Query, strings.Join(sections, "\n\n"),
	)

	payload := buildWebhookPayload(webhookType, text, map[string]any{
		"event":         "vesperlens.monitor.diff",
		"monitor_name":  task.Name,
		"provider":      task.Provider,
		"query":         task.Query,
		"new_count":     len(newAssets),
		"changed_count": len(changedRecords),
		"summary":       text,
		"assets":        newAssets,
		"changes":       changedRecords,
		"timestamp":     time.Now().Format(time.RFC3339),
	})
	return s.dispatchWebhook(ctx, webhookURL, payload)
}

func buildWebhookPayload(webhookType, text string, genericPayload map[string]any) any {
	switch strings.ToLower(strings.TrimSpace(webhookType)) {
	case "feishu":
		return map[string]any{
			"msg_type": "text",
			"content":  map[string]string{"text": text},
		}
	case "dingtalk", "wecom":
		return map[string]any{
			"msgtype": "text",
			"text":    map[string]string{"content": text},
		}
	default:
		return genericPayload
	}
}

// dispatchWebhook posts payload to webhookURL. Its errors never contain the URL or the response
// body, so callers may store and return them.
func (s *MonitorService) dispatchWebhook(ctx context.Context, webhookURL string, payload any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return deliveryError(err)
	}

	if err := ValidateWebhookURL(webhookURL); err != nil {
		return errors.New(model.DeliveryErrorPrefix + "webhook 地址不安全或无效")
	}

	proxyURL := s.providerSvc.GetSetting("proxy_url", "")
	client, err := NewSafeHTTPClient(15*time.Second, false, AllowPrivateWebhooks(), proxyURL)
	if err != nil {
		// Can quote the proxy URL, which may hold a password.
		return errors.New(model.DeliveryErrorPrefix + "代理配置无效")
	}
	defer client.CloseIdleConnections()

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, webhookURL, bytes.NewReader(body))
	if err != nil {
		return deliveryError(err)
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return deliveryError(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("%swebhook HTTP %d", model.DeliveryErrorPrefix, resp.StatusCode)
	}
	return nil
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
