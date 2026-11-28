package provider

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

type FOFAProvider struct{}

func NewFOFAProvider() *FOFAProvider {
	return &FOFAProvider{}
}

func (f *FOFAProvider) Name() string        { return "fofa" }
func (f *FOFAProvider) DisplayName() string { return "FOFA" }

func (f *FOFAProvider) TranslateStructured(sq StructuredQuery) string {
	return TranslateToFOFA(sq)
}

// parseFOFAKey supports both modern "key" format and legacy "email:key" format.
func parseFOFAKey(raw string) (email, key string) {
	raw = strings.TrimSpace(raw)
	if idx := strings.Index(raw, ":"); idx > 0 && strings.Contains(raw[:idx], "@") {
		return strings.TrimSpace(raw[:idx]), strings.TrimSpace(raw[idx+1:])
	}
	return "", raw
}

type fofaSearchResp struct {
	Error   bool            `json:"error"`
	ErrMsg  string          `json:"errmsg"`
	Size    int64           `json:"size"`
	Page    int             `json:"page"`
	Mode    string          `json:"mode"`
	Query   string          `json:"query"`
	Results [][]any         `json:"results"`
}

type fofaUserResp struct {
	Error           bool   `json:"error"`
	ErrMsg          string `json:"errmsg"`
	Email           string `json:"email"`
	Username        string `json:"username"`
	Category        string `json:"category"`
	Fcoin           int64  `json:"fcoin"`
	FofaPoint       int64  `json:"fofa_point"`
	RemainFreePoint int64  `json:"remain_free_point"`
	RemainAPIQuery  int64  `json:"remain_api_query"`
	RemainAPIData   int64  `json:"remain_api_data"`
	IsVIP           bool   `json:"isvip"`
	VIPLevel        int    `json:"vip_level"`
}

var (
	fofaRichFields = []string{
		"ip", "port", "protocol", "host", "domain", "title", "server", "os",
		"country_name", "region", "city", "as_number", "as_organization",
		"icp", "banner", "header", "cert", "lastupdatetime",
	}
	fofaBasicFields = []string{
		"ip", "port", "protocol", "host", "domain", "title", "server",
		"country_name", "region", "city", "os", "lastupdatetime",
	}
)

func (f *FOFAProvider) Search(ctx context.Context, cfg RuntimeConfig, params SearchParams) (*ProviderSearchResult, error) {
	res, err := f.searchWithFields(ctx, cfg, params, fofaRichFields)
	if err != nil && (strings.Contains(err.Error(), "820001") || strings.Contains(err.Error(), "field") || strings.Contains(err.Error(), "权限")) {
		// Automatically fallback to basic fields for non-VIP or limited-tier FOFA accounts
		return f.searchWithFields(ctx, cfg, params, fofaBasicFields)
	}
	return res, err
}

func (f *FOFAProvider) searchWithFields(ctx context.Context, cfg RuntimeConfig, params SearchParams, fields []string) (*ProviderSearchResult, error) {
	started := time.Now()
	baseURL := strings.TrimRight(cfg.BaseURL, "/")
	if baseURL == "" {
		baseURL = "https://fofa.info"
	}
	if strings.TrimSpace(cfg.APIKey) == "" {
		return nil, fmt.Errorf("FOFA API Key 未配置")
	}

	client, err := NewHTTPClient(cfg.TimeoutSec, cfg.ProxyURL)
	if err != nil {
		return nil, err
	}

	page := params.Page
	if page < 1 {
		page = 1
	}
	size := params.PageSize
	if size < 1 {
		size = 20
	}

	email, key := parseFOFAKey(cfg.APIKey)
	qbase64 := base64.StdEncoding.EncodeToString([]byte(params.Query))

	u, err := url.Parse(baseURL + "/api/v1/search/all")
	if err != nil {
		return nil, err
	}
	qs := u.Query()
	qs.Set("key", key)
	if email != "" {
		qs.Set("email", email)
	}
	qs.Set("qbase64", qbase64)
	qs.Set("fields", strings.Join(fields, ","))
	qs.Set("page", strconv.Itoa(page))
	qs.Set("size", strconv.Itoa(size))
	if !params.Latest {
		qs.Set("full", "true")
	}
	u.RawQuery = qs.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("请求 FOFA API 失败: %w", err)
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 20<<20))
	if err != nil {
		return nil, fmt.Errorf("读取 FOFA 响应失败: %w", err)
	}
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("FOFA API 返回 HTTP %d: %s", resp.StatusCode, truncateStr(string(respBody), 300))
	}

	var parsed fofaSearchResp
	if err := json.Unmarshal(respBody, &parsed); err != nil {
		return nil, fmt.Errorf("解析 FOFA 响应失败: %w", err)
	}
	if parsed.Error {
		return nil, fmt.Errorf("FOFA 查询错误: %s", parsed.ErrMsg)
	}

	assets := make([]Asset, 0, len(parsed.Results))
	for _, row := range parsed.Results {
		rowMap := make(map[string]any, len(fields))
		for i, col := range fields {
			if i < len(row) {
				rowMap[col] = row[i]
			}
		}
		assets = append(assets, normalizeFOFAItem(rowMap))
	}

	return &ProviderSearchResult{
		Provider:   f.Name(),
		QueryUsed:  params.Query,
		Total:      parsed.Size,
		Assets:     assets,
		Facets:     ComputeFacets(assets),
		DurationMs: time.Since(started).Milliseconds(),
	}, nil
}

func (f *FOFAProvider) GetQuota(ctx context.Context, cfg RuntimeConfig) (*QuotaInfo, error) {
	info := &QuotaInfo{
		Provider:    f.Name(),
		DisplayName: f.DisplayName(),
		Configured:  strings.TrimSpace(cfg.APIKey) != "",
		CheckedAt:   time.Now(),
	}
	if !info.Configured {
		info.Message = "未配置 FOFA API Key"
		return info, nil
	}

	baseURL := strings.TrimRight(cfg.BaseURL, "/")
	if baseURL == "" {
		baseURL = "https://fofa.info"
	}

	client, err := NewHTTPClient(cfg.TimeoutSec, cfg.ProxyURL)
	if err != nil {
		info.Message = err.Error()
		return info, nil
	}

	email, key := parseFOFAKey(cfg.APIKey)
	u, err := url.Parse(baseURL + "/api/v1/info/my")
	if err != nil {
		info.Message = err.Error()
		return info, nil
	}
	qs := u.Query()
	qs.Set("key", key)
	if email != "" {
		qs.Set("email", email)
	}
	u.RawQuery = qs.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		info.Message = err.Error()
		return info, nil
	}

	resp, err := client.Do(req)
	if err != nil {
		info.Message = fmt.Sprintf("连接失败: %v", err)
		return info, nil
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		info.Message = fmt.Sprintf("读取响应失败: %v", err)
		return info, nil
	}
	if resp.StatusCode >= 400 {
		info.Message = fmt.Sprintf("HTTP %d: %s", resp.StatusCode, truncateStr(string(respBody), 200))
		return info, nil
	}

	var parsed fofaUserResp
	if err := json.Unmarshal(respBody, &parsed); err != nil {
		info.Message = fmt.Sprintf("解析失败: %v", err)
		return info, nil
	}
	if parsed.Error {
		info.Message = parsed.ErrMsg
		return info, nil
	}

	info.Connected = true
	info.Username = firstNonEmpty(parsed.Username, parsed.Email)
	if parsed.IsVIP {
		info.Plan = fmt.Sprintf("VIP Lv.%d", parsed.VIPLevel)
	} else {
		info.Plan = "普通用户"
	}
	info.MonthlyCredits = parsed.RemainAPIQuery
	info.PersistentCredits = parsed.FofaPoint + parsed.RemainFreePoint
	if parsed.RemainAPIQuery > 0 {
		info.RemainingCredits = parsed.RemainAPIQuery
	} else {
		info.RemainingCredits = info.PersistentCredits
	}
	info.Message = fmt.Sprintf("连接正常 (剩余数据量: %d)", parsed.RemainAPIData)
	return info, nil
}

func normalizeFOFAItem(item map[string]any) Asset {
	ip := getString(item, "ip")
	port := int(getInt64(item, "port"))
	protocol := firstNonEmpty(getString(item, "protocol"), "tcp")
	rawHost := getString(item, "host")
	domain := getString(item, "domain")
	title := getString(item, "title")
	server := getString(item, "server")
	osName := getString(item, "os")
	country := getString(item, "country_name")
	province := getString(item, "region")
	city := getString(item, "city")
	asn := getString(item, "as_number")
	org := getString(item, "as_organization")
	icp := getString(item, "icp")
	banner := getString(item, "banner")
	headers := getString(item, "header")
	cert := getString(item, "cert")
	updatedAt := getString(item, "lastupdatetime")

	urlStr := ""
	if strings.HasPrefix(rawHost, "http://") || strings.HasPrefix(rawHost, "https://") {
		urlStr = rawHost
	} else {
		urlStr = buildAssetURL(protocol, firstNonEmpty(domain, rawHost, ip), ip, port)
	}

	host := firstNonEmpty(domain, strings.TrimPrefix(strings.TrimPrefix(rawHost, "https://"), "http://"), ip)
	var components []string
	if server != "" {
		components = append(components, server)
	}

	return Asset{
		ID:         fmt.Sprintf("fofa:%s:%d:%s", ip, port, host),
		IP:         ip,
		Port:       port,
		Transport:  "tcp",
		Domain:     domain,
		Host:       host,
		URL:        urlStr,
		Service:    protocol,
		Protocol:   protocol,
		Title:      strings.TrimSpace(title),
		Product:    server,
		OS:         osName,
		Components: components,
		Banner:     truncateStr(banner, 8000),
		Headers:    truncateStr(headers, 4000),
		SSL:        truncateStr(cert, 4000),
		ICP:        icp,
		Country:    country,
		Province:   province,
		City:       city,
		ASN:        asn,
		Org:        org,
		UpdatedAt:  updatedAt,
		Sources:    []string{"fofa"},
		RawData:    item,
	}
}
