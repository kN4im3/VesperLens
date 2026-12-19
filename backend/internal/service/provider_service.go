package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"cyberlens/internal/config"
	"cyberlens/internal/crypto"
	"cyberlens/internal/model"
	"cyberlens/internal/provider"

	"gorm.io/gorm"
)

const (
	keyStatusHealthy   = "healthy"
	keyStatusCooldown  = "cooldown"
	keyStatusExhausted = "exhausted"
	keyStatusInvalid   = "invalid"
)

type keyHealthState struct {
	Status        string
	CooldownUntil time.Time
	LastError     string
	UpdatedAt     time.Time
}

type ProviderService struct {
	db          *gorm.DB
	cfg         *config.Config
	registry    *provider.Registry
	rrMu        sync.Mutex
	rrIdx       map[string]*uint64
	keyHealthMu sync.Mutex
	keyHealth   map[string]keyHealthState
}

func NewProviderService(db *gorm.DB, cfg *config.Config, reg *provider.Registry) *ProviderService {
	return &ProviderService{
		db:        db,
		cfg:       cfg,
		registry:  reg,
		rrIdx:     make(map[string]*uint64),
		keyHealth: make(map[string]keyHealthState),
	}
}

func providerAAD(name string) []byte {
	return []byte("cyberlens/provider/" + strings.ToLower(strings.TrimSpace(name)))
}

func (s *ProviderService) encryptProviderKeys(name, plain string) (string, error) {
	return crypto.EncryptWithAAD(s.cfg.EncryptionKey, plain, providerAAD(name))
}

func (s *ProviderService) decryptProviderKeys(name, encoded string) (string, error) {
	plain, err := crypto.DecryptWithAAD(s.cfg.EncryptionKey, encoded, providerAAD(name))
	if err == nil {
		return plain, nil
	}
	// Fallback for legacy records encrypted without AAD
	return crypto.Decrypt(s.cfg.EncryptionKey, encoded)
}

func keyFingerprint(providerName, apiKey string) string {
	sum := sha256.Sum256([]byte(apiKey))
	return strings.ToLower(strings.TrimSpace(providerName)) + ":" + hex.EncodeToString(sum[:])
}

func classifyKeyError(err error) (string, time.Duration) {
	if err == nil {
		return keyStatusHealthy, 0
	}
	msg := strings.ToLower(err.Error())
	for _, kw := range []string{"401", "403", "unauthorized", "invalid key", "invalid token", "invalid api", "认证失败", "无效的 key", "鉴权失败"} {
		if strings.Contains(msg, kw) {
			return keyStatusInvalid, 10 * time.Minute
		}
	}
	for _, kw := range []string{"402", "quota", "credit", "积分不足", "余额不足", "额度", "exhausted", "insufficient"} {
		if strings.Contains(msg, kw) {
			return keyStatusExhausted, 15 * time.Minute
		}
	}
	for _, kw := range []string{"429", "rate limit", "too many requests", "频率", "频繁", "qps", "throttl"} {
		if strings.Contains(msg, kw) {
			return keyStatusCooldown, 30 * time.Second
		}
	}
	return keyStatusHealthy, 0
}

func (s *ProviderService) isKeyCooling(providerName, apiKey string, now time.Time) bool {
	if apiKey == "" {
		return false
	}
	fp := keyFingerprint(providerName, apiKey)
	s.keyHealthMu.Lock()
	defer s.keyHealthMu.Unlock()
	st, ok := s.keyHealth[fp]
	if !ok {
		return false
	}
	if !st.CooldownUntil.IsZero() && now.Before(st.CooldownUntil) {
		return true
	}
	// Expired cooldown -> recover lazily
	if st.Status != keyStatusHealthy {
		delete(s.keyHealth, fp)
	}
	return false
}

func (s *ProviderService) markKeyHealthy(providerName, apiKey string) {
	if apiKey == "" {
		return
	}
	fp := keyFingerprint(providerName, apiKey)
	s.keyHealthMu.Lock()
	delete(s.keyHealth, fp)
	s.keyHealthMu.Unlock()
}

func (s *ProviderService) recordKeyError(providerName, apiKey string, err error) {
	if apiKey == "" || err == nil {
		return
	}
	status, cooldown := classifyKeyError(err)
	if cooldown <= 0 || status == keyStatusHealthy {
		return
	}
	now := time.Now()
	fp := keyFingerprint(providerName, apiKey)
	s.keyHealthMu.Lock()
	s.keyHealth[fp] = keyHealthState{
		Status:        status,
		CooldownUntil: now.Add(cooldown),
		LastError:     err.Error(),
		UpdatedAt:     now,
	}
	s.keyHealthMu.Unlock()
}

func (s *ProviderService) clearProviderHealth(providerName string) {
	prefix := strings.ToLower(strings.TrimSpace(providerName)) + ":"
	s.keyHealthMu.Lock()
	for k := range s.keyHealth {
		if strings.HasPrefix(k, prefix) {
			delete(s.keyHealth, k)
		}
	}
	s.keyHealthMu.Unlock()
}

func (s *ProviderService) orderPoolByHealth(providerName string, rotated []provider.RuntimeConfig) []provider.RuntimeConfig {
	if len(rotated) <= 1 {
		return rotated
	}
	now := time.Now()
	ready := make([]provider.RuntimeConfig, 0, len(rotated))
	cooling := make([]provider.RuntimeConfig, 0, len(rotated))
	for _, rc := range rotated {
		if s.isKeyCooling(providerName, rc.APIKey, now) {
			cooling = append(cooling, rc)
		} else {
			ready = append(ready, rc)
		}
	}
	return append(ready, cooling...)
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
			if plain, err := s.decryptProviderKeys(configs[i].Name, configs[i].APIKeyEnc); err == nil {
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
			enc, err := s.encryptProviderKeys(name, joined)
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
	s.clearProviderHealth(name)
	pc.HasKey = pc.APIKeyEnc != ""
	if pc.HasKey {
		if plain, err := s.decryptProviderKeys(name, pc.APIKeyEnc); err == nil {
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
	plain, err := s.decryptProviderKeys(name, pc.APIKeyEnc)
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
	return s.orderPoolByHealth(name, pool), &pc, nil
}

// SearchWithFailover tries keys in the provider's round-robin key pool (prioritizing healthy keys) until one succeeds.
func (s *ProviderService) SearchWithFailover(ctx context.Context, p provider.Provider, params provider.SearchParams) (*provider.ProviderSearchResult, error) {
	res, _, err := s.SearchWithFailoverMeta(ctx, p, params)
	return res, err
}

// SearchWithFailoverMeta behaves like SearchWithFailover and also returns the masked label of the succeeding API key.
func (s *ProviderService) SearchWithFailoverMeta(ctx context.Context, p provider.Provider, params provider.SearchParams) (*provider.ProviderSearchResult, string, error) {
	pool, pc, err := s.BuildRuntimePool(p.Name())
	if err != nil {
		return nil, "", err
	}
	if !pc.Enabled {
		return nil, "", fmt.Errorf("%s 尚未启用", p.DisplayName())
	}
	var lastErr error
	for _, rc := range pool {
		res, err := p.Search(ctx, rc, params)
		if err == nil {
			s.markKeyHealthy(p.Name(), rc.APIKey)
			return res, crypto.MaskSecret(rc.APIKey), nil
		}
		s.recordKeyError(p.Name(), rc.APIKey, err)
		lastErr = err
	}
	return nil, "", lastErr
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
		if q.Connected && q.RemainingCredits > 0 {
			s.markKeyHealthy(name, rc.APIKey)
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
	if s == nil || s.db == nil {
		return fallback
	}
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

var icpTokenAAD = []byte("cyberlens/setting/icp_api_token")
var regTokenAAD = []byte("cyberlens/setting/reg_api_token")

func (s *ProviderService) GetAllSettings() (map[string]string, error) {
	var list []model.SystemSetting
	if err := s.db.Find(&list).Error; err != nil {
		return nil, err
	}
	out := make(map[string]string, len(list))
	tokenSet, regTokenSet := false, false
	for _, item := range list {
		if item.Key == "icp_api_token_enc" {
			tokenSet = strings.TrimSpace(item.Value) != ""
			continue
		}
		if item.Key == "reg_api_token_enc" {
			regTokenSet = strings.TrimSpace(item.Value) != ""
			continue
		}
		out[item.Key] = item.Value
	}
	out["icp_api_token_set"] = strconv.FormatBool(tokenSet)
	out["reg_api_token_set"] = strconv.FormatBool(regTokenSet)
	return out, nil
}

// GetICPAPIConfig returns the configured external ICP API URL template, header name, decrypted token, and global proxy URL.
func (s *ProviderService) GetICPAPIConfig() (urlTemplate, headerName, token, proxyURL string) {
	urlTemplate = strings.TrimSpace(s.GetSetting("icp_api_url", ""))
	headerName = strings.TrimSpace(s.GetSetting("icp_api_header", "Authorization"))
	if headerName == "" {
		headerName = "Authorization"
	}
	enc := strings.TrimSpace(s.GetSetting("icp_api_token_enc", ""))
	if enc != "" {
		if plain, err := crypto.DecryptWithAAD(s.cfg.EncryptionKey, enc, icpTokenAAD); err == nil {
			token = plain
		}
	}
	proxyURL = strings.TrimSpace(s.GetSetting("proxy_url", ""))
	return
}

// RegistryAPIConfig is the external 工商/企业关系 data API (investments and branches).
type RegistryAPIConfig struct {
	InvestURL  string // template with {keyword} and optional {page}
	BranchURL  string // template with {keyword} and optional {page}
	HeaderName string
	Token      string
	ProxyURL   string
}

func (c RegistryAPIConfig) Configured() bool { return c.InvestURL != "" || c.BranchURL != "" }

func (s *ProviderService) GetRegistryAPIConfig() RegistryAPIConfig {
	cfg := RegistryAPIConfig{
		InvestURL:  strings.TrimSpace(s.GetSetting("reg_api_invest_url", "")),
		BranchURL:  strings.TrimSpace(s.GetSetting("reg_api_branch_url", "")),
		HeaderName: strings.TrimSpace(s.GetSetting("reg_api_header", "Authorization")),
		ProxyURL:   strings.TrimSpace(s.GetSetting("proxy_url", "")),
	}
	if cfg.HeaderName == "" {
		cfg.HeaderName = "Authorization"
	}
	if enc := strings.TrimSpace(s.GetSetting("reg_api_token_enc", "")); enc != "" {
		if plain, err := crypto.DecryptWithAAD(s.cfg.EncryptionKey, enc, regTokenAAD); err == nil {
			cfg.Token = plain
		}
	}
	return cfg
}

// saveEncryptedToken stores (or clears with "__CLEAR__") an API token encrypted under aad.
func (s *ProviderService) saveEncryptedToken(prefix, value string, aad []byte, label string) error {
	switch value {
	case "":
		return nil
	case "__CLEAR__":
		if err := s.db.Save(&model.SystemSetting{Key: prefix + "_enc", Value: ""}).Error; err != nil {
			return err
		}
		return s.db.Save(&model.SystemSetting{Key: prefix + "_masked", Value: ""}).Error
	}
	enc, err := crypto.EncryptWithAAD(s.cfg.EncryptionKey, value, aad)
	if err != nil {
		return fmt.Errorf("加密 %s 失败: %w", label, err)
	}
	if err := s.db.Save(&model.SystemSetting{Key: prefix + "_enc", Value: enc}).Error; err != nil {
		return err
	}
	return s.db.Save(&model.SystemSetting{Key: prefix + "_masked", Value: crypto.MaskSecret(value)}).Error
}

func (s *ProviderService) SaveSettings(values map[string]string) error {
	allowedKeys := map[string]bool{
		"proxy_url":          true,
		"cache_ttl_minutes":  true,
		"max_page_size":      true,
		"viewer_max_size":    true,
		"enable_query_cache": true,
		"max_export_rows":    true,
		"icp_api_url":        true,
		"icp_api_header":     true,
		"icp_api_token":      true,
		"reg_api_invest_url": true,
		"reg_api_branch_url": true,
		"reg_api_header":     true,
		"reg_api_token":      true,
	}
	for k, v := range values {
		if !allowedKeys[k] {
			continue
		}
		trimmed := strings.TrimSpace(v)
		if k == "icp_api_token" {
			if err := s.saveEncryptedToken("icp_api_token", trimmed, icpTokenAAD, "ICP 接口 Token"); err != nil {
				return err
			}
			continue
		}
		if k == "reg_api_token" {
			if err := s.saveEncryptedToken("reg_api_token", trimmed, regTokenAAD, "工商接口 Token"); err != nil {
				return err
			}
			continue
		}
		if err := s.db.Save(&model.SystemSetting{Key: k, Value: trimmed}).Error; err != nil {
			return err
		}
	}
	return nil
}
