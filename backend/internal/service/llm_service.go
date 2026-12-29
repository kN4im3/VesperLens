package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"vesperlens/internal/config"
	"vesperlens/internal/crypto"
	"vesperlens/internal/model"

	"gorm.io/gorm"
)

const (
	LLMProtocolOpenAI    = "openai"
	LLMProtocolAnthropic = "anthropic"
	maxLLMResponseBytes  = 4 << 20
)

type LLMVendorPreset struct {
	Vendor          string   `json:"vendor"`
	DisplayName     string   `json:"display_name"`
	Protocol        string   `json:"protocol"`
	DefaultBaseURL  string   `json:"default_base_url"`
	SuggestedModels []string `json:"suggested_models"`
	RequiresKey     bool     `json:"requires_key"`
	Description     string   `json:"description"`
	IsLocal         bool     `json:"is_local"`
}

type LLMProviderInput struct {
	Name        string   `json:"name"`
	Vendor      string   `json:"vendor"`
	Protocol    string   `json:"protocol"`
	BaseURL     string   `json:"base_url"`
	APIKey      string   `json:"api_key"` // empty on update = keep; "__CLEAR__" = clear
	Model       string   `json:"model"`
	Temperature *float64 `json:"temperature"`
	MaxTokens   *int     `json:"max_tokens"`
	TimeoutSec  *int     `json:"timeout_sec"`
	Enabled     *bool    `json:"enabled"`
	IsDefault   *bool    `json:"is_default"`
	Description string   `json:"description"`
}

type LLMTestResult struct {
	Connected bool   `json:"connected"`
	LatencyMs int64  `json:"latency_ms"`
	Model     string `json:"model"`
	Reply     string `json:"reply,omitempty"`
	Message   string `json:"message"`
}

type LLMToolDef struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Parameters  map[string]any `json:"parameters"`
}

type LLMToolCall struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"` // JSON object string
}

type LLMChatMessage struct {
	Role       string        `json:"role"` // system, user, assistant, tool
	Content    string        `json:"content"`
	ToolCallID string        `json:"tool_call_id,omitempty"`
	ToolCalls  []LLMToolCall `json:"tool_calls,omitempty"`
}

type LLMCompletionRequest struct {
	Messages    []LLMChatMessage
	Tools       []LLMToolDef
	MaxTokens   int
	Temperature *float64
}

type LLMCompletionResponse struct {
	Content      string
	ToolCalls    []LLMToolCall
	Model        string
	FinishReason string
}

type LLMHTTPError struct {
	StatusCode int
	Message    string
}

func (e *LLMHTTPError) Error() string {
	if e.StatusCode > 0 {
		return fmt.Sprintf("模型接口返回 HTTP %d: %s", e.StatusCode, e.Message)
	}
	return e.Message
}

type LLMService struct {
	db          *gorm.DB
	cfg         *config.Config
	providerSvc *ProviderService
}

func NewLLMService(db *gorm.DB, cfg *config.Config, providerSvc *ProviderService) *LLMService {
	return &LLMService{
		db:          db,
		cfg:         cfg,
		providerSvc: providerSvc,
	}
}

func llmProviderAAD(id uint) []byte {
	return []byte(fmt.Sprintf("vesperlens/llm/%d", id))
}

func legacyLLMProviderAAD(id uint) []byte {
	return []byte(fmt.Sprintf("cyberlens/llm/%d", id))
}

func ListLLMVendorPresets() []LLMVendorPreset {
	return []LLMVendorPreset{
		{
			Vendor:          "openai",
			DisplayName:     "OpenAI",
			Protocol:        LLMProtocolOpenAI,
			DefaultBaseURL:  "https://api.openai.com/v1",
			SuggestedModels: []string{"gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-4.1"},
			RequiresKey:     true,
			Description:     "OpenAI 官方 API，原生支持 Function Calling",
		},
		{
			Vendor:          "deepseek",
			DisplayName:     "DeepSeek",
			Protocol:        LLMProtocolOpenAI,
			DefaultBaseURL:  "https://api.deepseek.com/v1",
			SuggestedModels: []string{"deepseek-chat", "deepseek-reasoner"},
			RequiresKey:     true,
			Description:     "DeepSeek 官方接口，高性价比中文与推理能力",
		},
		{
			Vendor:          "qwen",
			DisplayName:     "通义千问 DashScope",
			Protocol:        LLMProtocolOpenAI,
			DefaultBaseURL:  "https://dashscope.aliyuncs.com/compatible-mode/v1",
			SuggestedModels: []string{"qwen-plus", "qwen-max", "qwen-turbo", "qwen2.5-72b-instruct"},
			RequiresKey:     true,
			Description:     "阿里云百炼 / DashScope OpenAI 兼容模式",
		},
		{
			Vendor:          "zhipu",
			DisplayName:     "智谱 GLM",
			Protocol:        LLMProtocolOpenAI,
			DefaultBaseURL:  "https://open.bigmodel.cn/api/paas/v4",
			SuggestedModels: []string{"glm-4-plus", "glm-4-flash", "glm-4-air"},
			RequiresKey:     true,
			Description:     "智谱开放平台 GLM 系列模型接口",
		},
		{
			Vendor:          "moonshot",
			DisplayName:     "Kimi / Moonshot",
			Protocol:        LLMProtocolOpenAI,
			DefaultBaseURL:  "https://api.moonshot.cn/v1",
			SuggestedModels: []string{"moonshot-v1-8k", "moonshot-v1-32k", "kimi-k2-0711-preview"},
			RequiresKey:     true,
			Description:     "月之暗面 Kimi 开放平台接口",
		},
		{
			Vendor:          "doubao",
			DisplayName:     "火山引擎豆包 Ark",
			Protocol:        LLMProtocolOpenAI,
			DefaultBaseURL:  "https://ark.cn-beijing.volces.com/api/v3",
			SuggestedModels: []string{"doubao-1-5-pro-32k-250115", "doubao-1-5-lite-32k-250115"},
			RequiresKey:     true,
			Description:     "火山方舟接口，模型名可填写 Model ID 或自定义接入点 Endpoint ID",
		},
		{
			Vendor:          "gemini",
			DisplayName:     "Google Gemini",
			Protocol:        LLMProtocolOpenAI,
			DefaultBaseURL:  "https://generativelanguage.googleapis.com/v1beta/openai",
			SuggestedModels: []string{"gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"},
			RequiresKey:     true,
			Description:     "Google AI Studio OpenAI 兼容端点",
		},
		{
			Vendor:          "anthropic",
			DisplayName:     "Anthropic Claude",
			Protocol:        LLMProtocolAnthropic,
			DefaultBaseURL:  "https://api.anthropic.com",
			SuggestedModels: []string{"claude-sonnet-4-20250514", "claude-3-7-sonnet-latest", "claude-3-5-haiku-latest"},
			RequiresKey:     true,
			Description:     "Anthropic 原生 /v1/messages 协议，支持工具调用",
		},
		{
			Vendor:          "openrouter",
			DisplayName:     "OpenRouter",
			Protocol:        LLMProtocolOpenAI,
			DefaultBaseURL:  "https://openrouter.ai/api/v1",
			SuggestedModels: []string{"openai/gpt-4o-mini", "anthropic/claude-3.5-sonnet", "deepseek/deepseek-chat"},
			RequiresKey:     true,
			Description:     "多厂商聚合路由网关，单个 Key 调用全球主流模型",
		},
		{
			Vendor:          "siliconflow",
			DisplayName:     "硅基流动 SiliconFlow",
			Protocol:        LLMProtocolOpenAI,
			DefaultBaseURL:  "https://api.siliconflow.cn/v1",
			SuggestedModels: []string{"Qwen/Qwen2.5-72B-Instruct", "deepseek-ai/DeepSeek-V3"},
			RequiresKey:     true,
			Description:     "开源大模型高速推理 API 平台",
		},
		{
			Vendor:          "ollama",
			DisplayName:     "Ollama 本地模型",
			Protocol:        LLMProtocolOpenAI,
			DefaultBaseURL:  "http://127.0.0.1:11434/v1",
			SuggestedModels: []string{"qwen2.5:14b", "llama3.1:8b", "deepseek-r1:14b"},
			RequiresKey:     false,
			IsLocal:         true,
			Description:     "本地私有化部署。需设置 VESPERLENS_ALLOW_PRIVATE_LLM=true（Docker 内建议用 host.docker.internal）",
		},
		{
			Vendor:          "custom_openai",
			DisplayName:     "自定义 OpenAI 兼容",
			Protocol:        LLMProtocolOpenAI,
			DefaultBaseURL:  "https://api.example.com/v1",
			SuggestedModels: []string{"gpt-4o-mini"},
			RequiresKey:     false,
			Description:     "适配 OneAPI / NewAPI / LiteLLM / vLLM 等兼容 OpenAI 协议的网关",
		},
	}
}

func (s *LLMService) ListVendorPresets() []LLMVendorPreset {
	return ListLLMVendorPresets()
}

func normalizeLLMProtocol(p string) (string, error) {
	v := strings.ToLower(strings.TrimSpace(p))
	if v == "" {
		return LLMProtocolOpenAI, nil
	}
	if v != LLMProtocolOpenAI && v != LLMProtocolAnthropic {
		return "", fmt.Errorf("不支持的模型协议: %s（仅支持 openai 或 anthropic）", p)
	}
	return v, nil
}

func validateLLMBaseURL(raw string) (string, error) {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	u, err := ValidateExternalURL(trimmed, AllowPrivateLLM())
	if err == nil {
		// The request path is built by appending to the raw string, so a query or fragment would
		// swallow the suffix and silently redirect the authenticated call to another handler.
		if u.User != nil {
			return "", errors.New("接口地址不能包含用户名或密码")
		}
		if u.RawQuery != "" || u.Fragment != "" || strings.ContainsAny(trimmed, "?#") {
			return "", errors.New("接口地址不能包含查询参数（?）或锚点（#），请只填写基础路径，如 https://api.example.com/v1")
		}
	}
	if err != nil {
		if !AllowPrivateLLM() && (strings.Contains(err.Error(), "内网") || strings.Contains(err.Error(), "本地")) {
			return "", fmt.Errorf("%s（若对接本地 Ollama / 内网 vLLM，请在环境变量设置 VESPERLENS_ALLOW_PRIVATE_LLM=true）", err.Error())
		}
		return "", err
	}
	return trimmed, nil
}

// sameLLMBaseURL reports whether two endpoint URLs target the same place. Scheme and host are
// case-insensitive, while path and query stay case-sensitive (gateways may route on them);
// trailing slashes are ignored. Anything that fails to parse is treated as different.
func sameLLMBaseURL(a, b string) bool {
	norm := func(raw string) (string, bool) {
		u, err := url.Parse(strings.TrimSpace(raw))
		if err != nil || u.Host == "" {
			return "", false
		}
		path := strings.TrimRight(u.EscapedPath(), "/")
		return strings.ToLower(u.Scheme) + "://" + strings.ToLower(u.Host) + path + "?" + u.RawQuery, true
	}
	na, okA := norm(a)
	nb, okB := norm(b)
	return okA && okB && na == nb
}

func clampLLMParams(temp *float64, maxTokens *int, timeoutSec *int) (float64, int, int) {
	t := 0.3
	if temp != nil {
		t = *temp
		if t < 0 {
			t = 0
		}
		if t > 2 {
			t = 2
		}
	}
	mt := 2048
	if maxTokens != nil {
		mt = *maxTokens
		if mt < 128 {
			mt = 128
		}
		if mt > 32768 {
			mt = 32768
		}
	}
	to := 60
	if timeoutSec != nil {
		to = *timeoutSec
		if to < 5 {
			to = 5
		}
		if to > 180 {
			to = 180
		}
	}
	return t, mt, to
}

func (s *LLMService) ListProviders() ([]model.LLMProvider, error) {
	list := make([]model.LLMProvider, 0)
	if err := s.db.Order("is_default desc, enabled desc, id asc").Find(&list).Error; err != nil {
		return nil, err
	}
	for i := range list {
		list[i].HasKey = list[i].APIKeyEnc != ""
	}
	return list, nil
}

func (s *LLMService) CreateProvider(in LLMProviderInput) (*model.LLMProvider, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return nil, errors.New("请填写模型配置名称")
	}
	modelName := strings.TrimSpace(in.Model)
	if modelName == "" {
		return nil, errors.New("请填写模型名称（Model ID）")
	}
	vendor := strings.ToLower(strings.TrimSpace(in.Vendor))
	if vendor == "" {
		vendor = "custom_openai"
	}
	protocol, err := normalizeLLMProtocol(in.Protocol)
	if err != nil {
		return nil, err
	}
	baseURL, err := validateLLMBaseURL(in.BaseURL)
	if err != nil {
		return nil, err
	}
	temp, maxTokens, timeoutSec := clampLLMParams(in.Temperature, in.MaxTokens, in.TimeoutSec)
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	wantDefault := enabled && in.IsDefault != nil && *in.IsDefault

	var created model.LLMProvider
	if err := s.db.Transaction(func(tx *gorm.DB) error {
		if wantDefault {
			if err := tx.Model(&model.LLMProvider{}).Where("is_default = ?", true).Update("is_default", false).Error; err != nil {
				return err
			}
		} else if enabled {
			var defaultCnt int64
			tx.Model(&model.LLMProvider{}).Where("enabled = ? AND is_default = ?", true, true).Count(&defaultCnt)
			if defaultCnt == 0 {
				wantDefault = true
			}
		}

		rec := model.LLMProvider{
			Name:        name,
			Vendor:      vendor,
			Protocol:    protocol,
			BaseURL:     baseURL,
			Model:       modelName,
			Temperature: temp,
			MaxTokens:   maxTokens,
			TimeoutSec:  timeoutSec,
			Enabled:     enabled,
			IsDefault:   wantDefault,
			Description: strings.TrimSpace(in.Description),
		}
		if err := tx.Create(&rec).Error; err != nil {
			return err
		}

		updates := map[string]any{
			"enabled":     enabled,
			"temperature": temp,
			"is_default":  wantDefault,
		}
		key := strings.TrimSpace(in.APIKey)
		if key != "" && key != "__CLEAR__" {
			enc, encErr := crypto.EncryptWithAAD(s.cfg.EncryptionKey, key, llmProviderAAD(rec.ID))
			if encErr != nil {
				return fmt.Errorf("加密 API Key 失败: %w", encErr)
			}
			rec.APIKeyEnc = enc
			rec.APIKeyMasked = crypto.MaskSecret(key)
			updates["api_key_enc"] = enc
			updates["api_key_masked"] = rec.APIKeyMasked
		}
		// Explicitly persist boolean/numeric fields so GORM default tags cannot overwrite explicit false or 0.
		if err := tx.Model(&rec).Updates(updates).Error; err != nil {
			return err
		}
		rec.Enabled = enabled
		rec.Temperature = temp
		rec.IsDefault = wantDefault
		rec.HasKey = rec.APIKeyEnc != ""
		created = rec
		return nil
	}); err != nil {
		return nil, err
	}
	return &created, nil
}

func (s *LLMService) UpdateProvider(id uint, in LLMProviderInput) (*model.LLMProvider, error) {
	var updated model.LLMProvider
	if err := s.db.Transaction(func(tx *gorm.DB) error {
		var rec model.LLMProvider
		if err := tx.First(&rec, id).Error; err != nil {
			return errors.New("大模型配置不存在")
		}

		if name := strings.TrimSpace(in.Name); name != "" {
			rec.Name = name
		}
		if vendor := strings.ToLower(strings.TrimSpace(in.Vendor)); vendor != "" {
			rec.Vendor = vendor
		}
		if strings.TrimSpace(in.Protocol) != "" {
			protocol, err := normalizeLLMProtocol(in.Protocol)
			if err != nil {
				return err
			}
			rec.Protocol = protocol
		}
		baseURLChanged := false
		if strings.TrimSpace(in.BaseURL) != "" {
			baseURL, err := validateLLMBaseURL(in.BaseURL)
			if err != nil {
				return err
			}
			baseURLChanged = !sameLLMBaseURL(baseURL, rec.BaseURL)
			rec.BaseURL = baseURL
		}
		if m := strings.TrimSpace(in.Model); m != "" {
			rec.Model = m
		}
		if in.Temperature != nil || in.MaxTokens != nil || in.TimeoutSec != nil {
			t := rec.Temperature
			if in.Temperature != nil {
				t = *in.Temperature
			}
			mt := rec.MaxTokens
			if in.MaxTokens != nil {
				mt = *in.MaxTokens
			}
			to := rec.TimeoutSec
			if in.TimeoutSec != nil {
				to = *in.TimeoutSec
			}
			rec.Temperature, rec.MaxTokens, rec.TimeoutSec = clampLLMParams(&t, &mt, &to)
		}
		if in.Description != "" {
			rec.Description = strings.TrimSpace(in.Description)
		}
		if in.Enabled != nil {
			rec.Enabled = *in.Enabled
		}

		switch strings.TrimSpace(in.APIKey) {
		case "":
			// A stored key must never be silently forwarded to a different endpoint.
			if baseURLChanged && rec.APIKeyEnc != "" {
				return errors.New("修改接口地址时必须重新输入 API Key（或清除已保存的 Key），避免旧 Key 被发送到新地址")
			}
		case "__CLEAR__":
			rec.APIKeyEnc = ""
			rec.APIKeyMasked = ""
		default:
			key := strings.TrimSpace(in.APIKey)
			enc, encErr := crypto.EncryptWithAAD(s.cfg.EncryptionKey, key, llmProviderAAD(rec.ID))
			if encErr != nil {
				return fmt.Errorf("加密 API Key 失败: %w", encErr)
			}
			rec.APIKeyEnc = enc
			rec.APIKeyMasked = crypto.MaskSecret(key)
		}

		if in.IsDefault != nil {
			if *in.IsDefault {
				if !rec.Enabled {
					return errors.New("停用的模型不能设为默认")
				}
				if err := tx.Model(&model.LLMProvider{}).Where("id <> ? AND is_default = ?", rec.ID, true).Update("is_default", false).Error; err != nil {
					return err
				}
				rec.IsDefault = true
			} else {
				rec.IsDefault = false
			}
		} else if !rec.Enabled && rec.IsDefault {
			rec.IsDefault = false
		}

		if err := tx.Save(&rec).Error; err != nil {
			return err
		}
		rec.HasKey = rec.APIKeyEnc != ""
		updated = rec
		return nil
	}); err != nil {
		return nil, err
	}
	return &updated, nil
}

func (s *LLMService) DeleteProvider(id uint) error {
	res := s.db.Delete(&model.LLMProvider{}, id)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return errors.New("大模型配置不存在")
	}
	return nil
}

func (s *LLMService) SetDefaultProvider(id uint) (*model.LLMProvider, error) {
	var rec model.LLMProvider
	if err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.First(&rec, id).Error; err != nil {
			return errors.New("大模型配置不存在")
		}
		if !rec.Enabled {
			return errors.New("请先启用该模型后再设为默认")
		}
		if err := tx.Model(&model.LLMProvider{}).Where("is_default = ?", true).Update("is_default", false).Error; err != nil {
			return err
		}
		rec.IsDefault = true
		return tx.Model(&rec).Update("is_default", true).Error
	}); err != nil {
		return nil, err
	}
	rec.HasKey = rec.APIKeyEnc != ""
	return &rec, nil
}

func (s *LLMService) ResolveActiveProvider(requestedID *uint) (*model.LLMProvider, error) {
	if requestedID != nil && *requestedID > 0 {
		var rec model.LLMProvider
		if err := s.db.First(&rec, *requestedID).Error; err != nil {
			return nil, errors.New("指定的模型配置不存在")
		}
		if !rec.Enabled {
			return nil, fmt.Errorf("模型「%s」已停用，请先启用或切换其他模型", rec.Name)
		}
		rec.HasKey = rec.APIKeyEnc != ""
		return &rec, nil
	}

	var rec model.LLMProvider
	if err := s.db.Where("enabled = ? AND is_default = ?", true, true).Order("id asc").First(&rec).Error; err == nil {
		rec.HasKey = rec.APIKeyEnc != ""
		return &rec, nil
	}
	if err := s.db.Where("enabled = ?", true).Order("id asc").First(&rec).Error; err == nil {
		rec.HasKey = rec.APIKeyEnc != ""
		return &rec, nil
	}
	return nil, errors.New("尚未配置可用的大模型，请前往「平台管理 → 大模型配置」添加并启用模型")
}

func (s *LLMService) decryptAPIKey(rec *model.LLMProvider) (string, error) {
	if rec.APIKeyEnc == "" {
		return "", nil
	}
	if plain, err := crypto.DecryptWithAAD(s.cfg.EncryptionKey, rec.APIKeyEnc, llmProviderAAD(rec.ID)); err == nil {
		return plain, nil
	}
	// Fallback for records encrypted under legacy CyberLens AAD
	return crypto.DecryptWithAAD(s.cfg.EncryptionKey, rec.APIKeyEnc, legacyLLMProviderAAD(rec.ID))
}

func (s *LLMService) buildHTTPClient(timeoutSec int) (*http.Client, error) {
	if timeoutSec <= 0 {
		timeoutSec = 60
	}
	proxyURL := ""
	if s.providerSvc != nil {
		proxyURL = strings.TrimSpace(s.providerSvc.GetSetting("proxy_url", ""))
	}
	client, err := NewSafeHTTPClient(time.Duration(timeoutSec)*time.Second, false, AllowPrivateLLM(), proxyURL)
	if err != nil {
		return nil, err
	}
	// Never follow redirects when calling LLM APIs so Authorization / x-api-key headers cannot leak cross-origin.
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		return errors.New("大模型接口不允许重定向")
	}
	return client, nil
}

func (s *LLMService) Complete(ctx context.Context, rec *model.LLMProvider, req LLMCompletionRequest) (*LLMCompletionResponse, error) {
	if rec == nil {
		return nil, errors.New("未选择大模型配置")
	}
	baseURL, err := validateLLMBaseURL(rec.BaseURL)
	if err != nil {
		return nil, err
	}
	apiKey, err := s.decryptAPIKey(rec)
	if err != nil {
		return nil, errors.New("解密模型 API Key 失败，请检查主密钥配置或重新录入 Key")
	}
	client, err := s.buildHTTPClient(rec.TimeoutSec)
	if err != nil {
		return nil, err
	}

	maxTokens := req.MaxTokens
	if maxTokens <= 0 {
		maxTokens = rec.MaxTokens
	}
	if maxTokens <= 0 {
		maxTokens = 2048
	}

	if rec.Protocol == LLMProtocolAnthropic {
		return callAnthropic(ctx, client, baseURL, apiKey, rec.Model, req, maxTokens)
	}
	return callOpenAI(ctx, client, baseURL, apiKey, rec.Model, req, maxTokens)
}

func (s *LLMService) TestProvider(ctx context.Context, id uint) (*LLMTestResult, error) {
	var rec model.LLMProvider
	if err := s.db.First(&rec, id).Error; err != nil {
		return nil, errors.New("大模型配置不存在")
	}
	started := time.Now()
	resp, err := s.Complete(ctx, &rec, LLMCompletionRequest{
		Messages: []LLMChatMessage{
			{Role: "user", Content: "Reply OK"},
		},
		MaxTokens:   16,
		Temperature: nil,
	})
	latency := time.Since(started).Milliseconds()
	if err != nil {
		return &LLMTestResult{
			Connected: false,
			LatencyMs: latency,
			Model:     rec.Model,
			Message:   err.Error(),
		}, nil
	}
	usedModel := resp.Model
	if usedModel == "" {
		usedModel = rec.Model
	}
	reply := strings.TrimSpace(resp.Content)
	if len([]rune(reply)) > 80 {
		reply = string([]rune(reply)[:80]) + "..."
	}
	return &LLMTestResult{
		Connected: true,
		LatencyMs: latency,
		Model:     usedModel,
		Reply:     reply,
		Message:   "连通性测试成功",
	}, nil
}

func extractLLMErrorMessage(body []byte, apiKey string) string {
	var env struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
		Message string `json:"message"`
	}
	msg := ""
	if json.Unmarshal(body, &env) == nil {
		if env.Error.Message != "" {
			msg = env.Error.Message
		} else if env.Message != "" {
			msg = env.Message
		}
	}
	if msg == "" {
		msg = strings.TrimSpace(string(body))
	}
	if apiKey != "" && len(apiKey) >= 6 {
		msg = strings.ReplaceAll(msg, apiKey, "***")
	}
	runes := []rune(msg)
	if len(runes) > 300 {
		msg = string(runes[:300]) + "..."
	}
	if msg == "" {
		return "未知错误"
	}
	return msg
}

func callOpenAI(ctx context.Context, client *http.Client, baseURL, apiKey, modelName string, req LLMCompletionRequest, maxTokens int) (*LLMCompletionResponse, error) {
	endpoint := strings.TrimRight(baseURL, "/")
	if !strings.HasSuffix(endpoint, "/chat/completions") {
		endpoint += "/chat/completions"
	}

	messages := make([]map[string]any, 0, len(req.Messages))
	for _, m := range req.Messages {
		item := map[string]any{
			"role": m.Role,
		}
		if m.Role == "tool" {
			item["tool_call_id"] = m.ToolCallID
			item["content"] = m.Content
		} else if len(m.ToolCalls) > 0 {
			if m.Content != "" {
				item["content"] = m.Content
			} else {
				item["content"] = nil
			}
			tcs := make([]map[string]any, 0, len(m.ToolCalls))
			for _, tc := range m.ToolCalls {
				args := tc.Arguments
				if strings.TrimSpace(args) == "" {
					args = "{}"
				}
				tcs = append(tcs, map[string]any{
					"id":   tc.ID,
					"type": "function",
					"function": map[string]any{
						"name":      tc.Name,
						"arguments": args,
					},
				})
			}
			item["tool_calls"] = tcs
		} else {
			item["content"] = m.Content
		}
		messages = append(messages, item)
	}

	payload := map[string]any{
		"model":      modelName,
		"messages":   messages,
		"max_tokens": maxTokens,
	}
	if req.Temperature != nil {
		payload["temperature"] = *req.Temperature
	}
	if len(req.Tools) > 0 {
		tools := make([]map[string]any, 0, len(req.Tools))
		for _, td := range req.Tools {
			tools = append(tools, map[string]any{
				"type": "function",
				"function": map[string]any{
					"name":        td.Name,
					"description": td.Description,
					"parameters":  td.Parameters,
				},
			})
		}
		payload["tools"] = tools
	}

	rawBody, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(rawBody))
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "application/json")
	if apiKey != "" {
		httpReq.Header.Set("Authorization", "Bearer "+apiKey)
	}

	httpResp, err := client.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("请求模型接口失败: %w", err)
	}
	defer httpResp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(httpResp.Body, maxLLMResponseBytes))
	if err != nil {
		return nil, fmt.Errorf("读取模型响应失败: %w", err)
	}
	if httpResp.StatusCode < 200 || httpResp.StatusCode >= 300 {
		return nil, &LLMHTTPError{
			StatusCode: httpResp.StatusCode,
			Message:    extractLLMErrorMessage(respBytes, apiKey),
		}
	}

	var parsed struct {
		Model   string `json:"model"`
		Choices []struct {
			FinishReason string `json:"finish_reason"`
			Message      struct {
				Content          json.RawMessage `json:"content"`
				ReasoningContent string          `json:"reasoning_content"`
				ToolCalls        []struct {
					ID       string `json:"id"`
					Type     string `json:"type"`
					Function struct {
						Name      string `json:"name"`
						Arguments string `json:"arguments"`
					} `json:"function"`
				} `json:"tool_calls"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		return nil, fmt.Errorf("解析 OpenAI 响应失败: %w", err)
	}
	if len(parsed.Choices) == 0 {
		return nil, errors.New("模型未返回任何候选结果")
	}

	choice := parsed.Choices[0]
	content := parseOpenAIMessageContent(choice.Message.Content)
	tcs := make([]LLMToolCall, 0, len(choice.Message.ToolCalls))
	for _, tc := range choice.Message.ToolCalls {
		args := tc.Function.Arguments
		if strings.TrimSpace(args) == "" {
			args = "{}"
		}
		tcs = append(tcs, LLMToolCall{
			ID:        tc.ID,
			Name:      tc.Function.Name,
			Arguments: args,
		})
	}
	if strings.TrimSpace(content) == "" && len(tcs) == 0 && strings.TrimSpace(choice.Message.ReasoningContent) != "" {
		content = choice.Message.ReasoningContent
	}
	return &LLMCompletionResponse{
		Content:      content,
		ToolCalls:    tcs,
		Model:        parsed.Model,
		FinishReason: choice.FinishReason,
	}, nil
}

func parseOpenAIMessageContent(raw json.RawMessage) string {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return ""
	}
	var s string
	if json.Unmarshal(trimmed, &s) == nil {
		return s
	}
	var parts []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(trimmed, &parts) == nil {
		var out strings.Builder
		for _, p := range parts {
			if p.Text != "" {
				out.WriteString(p.Text)
			}
		}
		return out.String()
	}
	return ""
}

func callAnthropic(ctx context.Context, client *http.Client, baseURL, apiKey, modelName string, req LLMCompletionRequest, maxTokens int) (*LLMCompletionResponse, error) {
	endpoint := strings.TrimRight(baseURL, "/")
	if !strings.HasSuffix(endpoint, "/messages") {
		if strings.HasSuffix(endpoint, "/v1") {
			endpoint += "/messages"
		} else {
			endpoint += "/v1/messages"
		}
	}

	var systemParts []string
	messages := make([]map[string]any, 0, len(req.Messages))
	var pendingToolResults []map[string]any

	flushToolResults := func() {
		if len(pendingToolResults) == 0 {
			return
		}
		copied := make([]map[string]any, len(pendingToolResults))
		copy(copied, pendingToolResults)
		messages = append(messages, map[string]any{
			"role":    "user",
			"content": copied,
		})
		pendingToolResults = pendingToolResults[:0]
	}

	for _, m := range req.Messages {
		switch m.Role {
		case "system":
			if strings.TrimSpace(m.Content) != "" {
				systemParts = append(systemParts, m.Content)
			}
		case "tool":
			pendingToolResults = append(pendingToolResults, map[string]any{
				"type":        "tool_result",
				"tool_use_id": m.ToolCallID,
				"content":     m.Content,
			})
		case "assistant":
			flushToolResults()
			blocks := make([]map[string]any, 0, len(m.ToolCalls)+1)
			if strings.TrimSpace(m.Content) != "" {
				blocks = append(blocks, map[string]any{
					"type": "text",
					"text": m.Content,
				})
			}
			for _, tc := range m.ToolCalls {
				var inputObj any = map[string]any{}
				if strings.TrimSpace(tc.Arguments) != "" {
					var tmp map[string]any
					if json.Unmarshal([]byte(tc.Arguments), &tmp) == nil && tmp != nil {
						inputObj = tmp
					}
				}
				blocks = append(blocks, map[string]any{
					"type":  "tool_use",
					"id":    tc.ID,
					"name":  tc.Name,
					"input": inputObj,
				})
			}
			if len(blocks) == 0 {
				continue
			}
			messages = append(messages, map[string]any{
				"role":    "assistant",
				"content": blocks,
			})
		default: // user
			flushToolResults()
			messages = append(messages, map[string]any{
				"role":    "user",
				"content": m.Content,
			})
		}
	}
	flushToolResults()

	payload := map[string]any{
		"model":      modelName,
		"messages":   messages,
		"max_tokens": maxTokens,
	}
	if len(systemParts) > 0 {
		payload["system"] = strings.Join(systemParts, "\n\n")
	}
	if req.Temperature != nil {
		payload["temperature"] = *req.Temperature
	}
	if len(req.Tools) > 0 {
		tools := make([]map[string]any, 0, len(req.Tools))
		for _, td := range req.Tools {
			tools = append(tools, map[string]any{
				"name":         td.Name,
				"description":  td.Description,
				"input_schema": td.Parameters,
			})
		}
		payload["tools"] = tools
	}

	rawBody, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(rawBody))
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "application/json")
	httpReq.Header.Set("anthropic-version", "2023-06-01")
	if apiKey != "" {
		httpReq.Header.Set("x-api-key", apiKey)
	}

	httpResp, err := client.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("请求 Anthropic 接口失败: %w", err)
	}
	defer httpResp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(httpResp.Body, maxLLMResponseBytes))
	if err != nil {
		return nil, fmt.Errorf("读取 Anthropic 响应失败: %w", err)
	}
	if httpResp.StatusCode < 200 || httpResp.StatusCode >= 300 {
		return nil, &LLMHTTPError{
			StatusCode: httpResp.StatusCode,
			Message:    extractLLMErrorMessage(respBytes, apiKey),
		}
	}

	var parsed struct {
		Model      string `json:"model"`
		StopReason string `json:"stop_reason"`
		Content    []struct {
			Type  string          `json:"type"`
			Text  string          `json:"text"`
			ID    string          `json:"id"`
			Name  string          `json:"name"`
			Input json.RawMessage `json:"input"`
		} `json:"content"`
	}
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		return nil, fmt.Errorf("解析 Anthropic 响应失败: %w", err)
	}

	var textParts []string
	tcs := make([]LLMToolCall, 0)
	for _, b := range parsed.Content {
		switch b.Type {
		case "text":
			if b.Text != "" {
				textParts = append(textParts, b.Text)
			}
		case "tool_use":
			args := "{}"
			if len(bytes.TrimSpace(b.Input)) > 0 {
				args = string(bytes.TrimSpace(b.Input))
			}
			tcs = append(tcs, LLMToolCall{
				ID:        b.ID,
				Name:      b.Name,
				Arguments: args,
			})
		}
	}
	return &LLMCompletionResponse{
		Content:      strings.Join(textParts, "\n"),
		ToolCalls:    tcs,
		Model:        parsed.Model,
		FinishReason: parsed.StopReason,
	}, nil
}
