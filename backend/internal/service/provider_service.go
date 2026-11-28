package service

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"

	"cyberlens/internal/config"
	"cyberlens/internal/crypto"
	"cyberlens/internal/model"
	"cyberlens/internal/provider"

	"gorm.io/gorm"
)

type ProviderService struct {
	db       *gorm.DB
	cfg      *config.Config
	registry *provider.Registry
	rrMu     sync.Mutex
	rrIdx    map[string]*uint64
}

func NewProviderService(db *gorm.DB, cfg *config.Config, reg *provider.Registry) *ProviderService {
	return &ProviderService{
		db:       db,
		cfg:      cfg,
		registry: reg,
		rrIdx:    make(map[string]*uint64),
	}
}

func parseKeyPool(raw string) []string {
	var keys []string
	seen := map[string]bool{}
	for _, line := range strings.Split(raw, "\n") {
		k := strings.TrimSpace(line)
		if k != "" && !seen[k] {
			seen[k] = true
			keys = append(keys, k)
		}
	}
	return keys
}

func maskKeyPool(keys []string) string {
	if len(keys) == 0 {
		return ""
	}
	if len(keys) == 1 {
		return crypto.MaskSecret(keys[0])
	}
	return fmt.Sprintf("%s (+%d 个备用 Key)", crypto.MaskSecret(keys[0]), len(keys)-1)
}

func (s *ProviderService) ListConfigs() ([]model.ProviderConfig, error) {
	var configs []model.ProviderConfig
	if err := s.db.Order("id asc").Find(&configs).Error; err != nil {
		return nil, err
	}
	for i := range configs {
		configs[i].HasKey = configs[i].APIKeyEnc != ""
		if configs[i].HasKey {
			if plain, err := crypto.Decrypt(s.cfg.EncryptionKey, configs[i].APIKeyEnc); err == nil {
				configs[i].KeyCount = len(parseKeyPool(plain))
			}
		}
	}
	return configs, nil
}

type UpdateProviderInput struct {
	BaseURL    string `json:"base_url"`
	APIKey     string `json:"api_key"` // empty = keep unchanged; "__CLEAR__" = clear; multi-line = key pool
	Enabled    *bool  `json:"enabled"`
	TimeoutSec *int   `json:"timeout_sec"`
}

func (s *ProviderService) UpdateConfig(name string, in UpdateProviderInput) (*model.ProviderConfig, error) {
	name = strings.ToLower(strings.TrimSpace(name))
	if _, ok := s.registry.Get(name); !ok {
		return nil, fmt.Errorf("不支持的测绘引擎: %s", name)
	}

	var pc model.ProviderConfig
	if err := s.db.Where("name = ?", name).First(&pc).Error; err != nil {
		return nil, fmt.Errorf("未找到引擎配置: %s", name)
	}

	if u := strings.TrimSpace(in.BaseURL); u != "" {
		pc.BaseURL = strings.TrimRight(u, "/")
	}
	if in.TimeoutSec != nil && *in.TimeoutSec >= 5 && *in.TimeoutSec <= 120 {
		pc.TimeoutSec = *in.TimeoutSec
	}
	if in.Enabled != nil {
		pc.Enabled = *in.Enabled
	}

	switch in.APIKey {
	case "":
		// Keep existing key pool
	case "__CLEAR__":
		pc.APIKeyEnc = ""
		pc.APIKeyMasked = ""
		pc.Enabled = false
	default:
		keys := parseKeyPool(in.APIKey)
		if len(keys) == 0 {
			pc.APIKeyEnc = ""
			pc.APIKeyMasked = ""
		} else {
			joined := strings.Join(keys, "\n")
			enc, err := crypto.Encrypt(s.cfg.EncryptionKey, joined)
			if err != nil {
				return nil, fmt.Errorf("加密 API Key 失败: %w", err)
			}
			pc.APIKeyEnc = enc
			pc.APIKeyMasked = maskKeyPool(keys)
		}
	}

	if err := s.db.Save(&pc).Error; err != nil {
		return nil, err
	}
	pc.HasKey = pc.APIKeyEnc != ""
	if pc.HasKey {
		if plain, err := crypto.Decrypt(s.cfg.EncryptionKey, pc.APIKeyEnc); err == nil {
			pc.KeyCount = len(parseKeyPool(plain))
		}
	}
	return &pc, nil
}

// BuildRuntimePool returns ordered RuntimeConfigs starting from the next round-robin slot for automatic failover.
func (s *ProviderService) BuildRuntimePool(name string) ([]provider.RuntimeConfig, *model.ProviderConfig, error) {
	name = strings.ToLower(name)
	var pc model.ProviderConfig
	if err := s.db.Where("name = ?", name).First(&pc).Error; err != nil {
		return nil, nil, fmt.Errorf("引擎 %s 未配置", name)
	}
	plain, err := crypto.Decrypt(s.cfg.EncryptionKey, pc.APIKeyEnc)
	if err != nil {
		return nil, nil, fmt.Errorf("解密引擎 %s API Key 失败: %w", name, err)
	}
	proxyURL := s.GetSetting("proxy_url", "")
	keys := parseKeyPool(plain)
	if len(keys) == 0 {
		return []provider.RuntimeConfig{{
			BaseURL:    pc.BaseURL,
			APIKey:     "",
			TimeoutSec: pc.TimeoutSec,
			ProxyURL:   proxyURL,
		}}, &pc, nil
	}

	s.rrMu.Lock()
	counter, ok := s.rrIdx[name]
	if !ok {
		var zero uint64
		counter = &zero
		s.rrIdx[name] = counter
	}
	s.rrMu.Unlock()

	start := int((atomic.AddUint64(counter, 1) - 1) % uint64(len(keys)))
	pool := make([]provider.RuntimeConfig, 0, len(keys))
	for i := 0; i < len(keys); i++ {
		k := keys[(start+i)%len(keys)]
		pool = append(pool, provider.RuntimeConfig{
			BaseURL:    pc.BaseURL,
			APIKey:     k,
			TimeoutSec: pc.TimeoutSec,
			ProxyURL:   proxyURL,
		})
	}
	return pool, &pc, nil
}

// SearchWithFailover tries keys in the provider's round-robin key pool until one succeeds.
func (s *ProviderService) SearchWithFailover(ctx context.Context, p provider.Provider, params provider.SearchParams) (*provider.ProviderSearchResult, error) {
	pool, pc, err := s.BuildRuntimePool(p.Name())
	if err != nil {
		return nil, err
	}
	if !pc.Enabled {
		return nil, fmt.Errorf("%s 尚未启用", p.DisplayName())
	}
	var lastErr error
	for _, rc := range pool {
		res, err := p.Search(ctx, rc, params)
		if err == nil {
			return res, nil
		}
		lastErr = err
	}
	return nil, lastErr
}

func (s *ProviderService) GetAllQuotas(ctx context.Context) ([]*provider.QuotaInfo, error) {
	configs, err := s.ListConfigs()
	if err != nil {
		return nil, err
	}

	results := make([]*provider.QuotaInfo, len(configs))
	var wg sync.WaitGroup
	for i, pc := range configs {
		wg.Add(1)
		go func(idx int, cfgModel model.ProviderConfig) {
			defer wg.Done()
			q, _ := s.CheckQuota(ctx, cfgModel.Name)
			if q != nil {
				q.Enabled = cfgModel.Enabled
			}
			results[idx] = q
		}(i, pc)
	}
	wg.Wait()
	return results, nil
}

func (s *ProviderService) CheckQuota(ctx context.Context, name string) (*provider.QuotaInfo, error) {
	p, ok := s.registry.Get(name)
	if !ok {
		return nil, fmt.Errorf("未知引擎: %s", name)
	}
	pool, pc, err := s.BuildRuntimePool(name)
	if err != nil {
		return &provider.QuotaInfo{
			Provider:    p.Name(),
			DisplayName: p.DisplayName(),
			Message:     err.Error(),
		}, nil
	}

	// Aggregate credits across all configured keys in the pool
	var combined *provider.QuotaInfo
	connectedKeys := 0
	for _, rc := range pool {
		q, _ := p.GetQuota(ctx, rc)
		if q == nil {
			continue
		}
		if combined == nil {
			cp := *q
			combined = &cp
			if q.Connected {
				connectedKeys++
			}
		} else {
			if q.Connected {
				connectedKeys++
				combined.Connected = true
				combined.RemainingCredits += q.RemainingCredits
				combined.MonthlyCredits += q.MonthlyCredits
				combined.PersistentCredits += q.PersistentCredits
			}
		}
	}
	if combined == nil {
		combined = &provider.QuotaInfo{
			Provider:    p.Name(),
			DisplayName: p.DisplayName(),
			Message:     "无法获取配额",
		}
	}
	combined.Enabled = pc.Enabled
	if len(pool) > 1 && combined.Connected {
		combined.Message = fmt.Sprintf("Key 池在线 (%d/%d 个 Key 正常)", connectedKeys, len(pool))
	}
	return combined, nil
}

func (s *ProviderService) GetSetting(key, fallback string) string {
	var st model.SystemSetting
	if err := s.db.Where("key = ?", key).First(&st).Error; err != nil {
		return fallback
	}
	return st.Value
}

func (s *ProviderService) GetSettingInt(key string, fallback int) int {
	raw := s.GetSetting(key, "")
	if n, err := strconv.Atoi(strings.TrimSpace(raw)); err == nil && n > 0 {
		return n
	}
	return fallback
}

func (s *ProviderService) GetAllSettings() (map[string]string, error) {
	var list []model.SystemSetting
	if err := s.db.Find(&list).Error; err != nil {
		return nil, err
	}
	out := make(map[string]string, len(list))
	for _, item := range list {
		out[item.Key] = item.Value
	}
	return out, nil
}

func (s *ProviderService) SaveSettings(values map[string]string) error {
	allowedKeys := map[string]bool{
		"proxy_url":          true,
		"cache_ttl_minutes":  true,
		"max_page_size":      true,
		"viewer_max_size":    true,
		"enable_query_cache": true,
		"max_export_rows":    true,
	}
	for k, v := range values {
		if !allowedKeys[k] {
			continue
		}
		if err := s.db.Save(&model.SystemSetting{Key: k, Value: strings.TrimSpace(v)}).Error; err != nil {
			return err
		}
	}
	return nil
}
