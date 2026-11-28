package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type QuakeProvider struct{}

func NewQuakeProvider() *QuakeProvider {
	return &QuakeProvider{}
}

func (q *QuakeProvider) Name() string        { return "quake" }
func (q *QuakeProvider) DisplayName() string { return "360 Quake" }

func (q *QuakeProvider) TranslateStructured(sq StructuredQuery) string {
	return TranslateToQuake(sq)
}

type quakeEnvelope struct {
	Code    json.RawMessage `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data"`
	Meta    struct {
		Pagination struct {
			Count     int64 `json:"count"`
			PageIndex int   `json:"page_index"`
			PageSize  int   `json:"page_size"`
			Total     int64 `json:"total"`
		} `json:"pagination"`
	} `json:"meta"`
}

func isQuakeSuccess(code json.RawMessage) bool {
	s := strings.Trim(strings.TrimSpace(string(code)), `"`)
	return s == "0"
}

func (q *QuakeProvider) Search(ctx context.Context, cfg RuntimeConfig, params SearchParams) (*ProviderSearchResult, error) {
	started := time.Now()
	baseURL := strings.TrimRight(cfg.BaseURL, "/")
	if baseURL == "" {
		baseURL = "https://quake.360.net"
	}
	if cfg.APIKey == "" {
		return nil, fmt.Errorf("360 Quake API Key 未配置")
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
	start := (page - 1) * size

	payload := map[string]any{
		"query":        params.Query,
		"start":        start,
		"size":         size,
		"ignore_cache": params.IgnoreCache,
		"latest":       params.Latest,
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/api/v3/search/quake_service", bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-QuakeToken", cfg.APIKey)

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("请求 Quake API 失败: %w", err)
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 20<<20))
	if err != nil {
		return nil, fmt.Errorf("读取 Quake 响应失败: %w", err)
	}

	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("Quake API 返回 HTTP %d: %s", resp.StatusCode, truncateStr(string(respBody), 300))
	}

	var env quakeEnvelope
	if err := json.Unmarshal(respBody, &env); err != nil {
		return nil, fmt.Errorf("解析 Quake 响应失败: %w", err)
	}
	if !isQuakeSuccess(env.Code) {
		msg := env.Message
		if msg == "" {
			msg = string(env.Code)
		}
		return nil, fmt.Errorf("Quake 查询错误: %s", msg)
	}

	var rawItems []map[string]any
	if len(env.Data) > 0 && string(env.Data) != "null" {
		if err := json.Unmarshal(env.Data, &rawItems); err != nil {
			return nil, fmt.Errorf("解析 Quake 资产列表失败: %w", err)
		}
	}

	assets := make([]Asset, 0, len(rawItems))
	for _, item := range rawItems {
		assets = append(assets, normalizeQuakeItem(item))
	}

	total := env.Meta.Pagination.Total
	if total == 0 {
		total = env.Meta.Pagination.Count
	}
	if total == 0 && len(assets) > 0 {
		total = int64(len(assets))
	}

	return &ProviderSearchResult{
		Provider:   q.Name(),
		QueryUsed:  params.Query,
		Total:      total,
		Assets:     assets,
		Facets:     ComputeFacets(assets),
		DurationMs: time.Since(started).Milliseconds(),
	}, nil
}

func (q *QuakeProvider) GetQuota(ctx context.Context, cfg RuntimeConfig) (*QuotaInfo, error) {
	info := &QuotaInfo{
		Provider:    q.Name(),
		DisplayName: q.DisplayName(),
		Configured:  cfg.APIKey != "",
		CheckedAt:   time.Now(),
	}
	if cfg.APIKey == "" {
		info.Message = "未配置 X-QuakeToken"
		return info, nil
	}

	baseURL := strings.TrimRight(cfg.BaseURL, "/")
	if baseURL == "" {
		baseURL = "https://quake.360.net"
	}

	client, err := NewHTTPClient(cfg.TimeoutSec, cfg.ProxyURL)
	if err != nil {
		info.Message = err.Error()
		return info, nil
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"/api/v3/user/info", nil)
	if err != nil {
		info.Message = err.Error()
		return info, nil
	}
	req.Header.Set("X-QuakeToken", cfg.APIKey)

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

	var env quakeEnvelope
	if err := json.Unmarshal(respBody, &env); err != nil {
		info.Message = fmt.Sprintf("解析失败: %v", err)
		return info, nil
	}
	if !isQuakeSuccess(env.Code) {
		info.Message = env.Message
		return info, nil
	}

	var data map[string]any
	if err := json.Unmarshal(env.Data, &data); err != nil {
		info.Message = fmt.Sprintf("解析用户数据失败: %v", err)
		return info, nil
	}

	info.Connected = true
	info.RemainingCredits = getInt64(data, "credit")
	info.MonthlyCredits = getInt64(data, "month_remaining_credit")
	info.PersistentCredits = getInt64(data, "persistent_credit")
	if info.RemainingCredits == 0 && (info.MonthlyCredits > 0 || info.PersistentCredits > 0) {
		info.RemainingCredits = info.MonthlyCredits + info.PersistentCredits
	}
	if userObj := getMap(data, "user"); userObj != nil {
		info.Username = getString(userObj, "username")
		if info.Username == "" {
			info.Username = getString(userObj, "fullname")
		}
	}
	if roles, ok := data["role"].([]any); ok && len(roles) > 0 {
		if r0, ok := roles[0].(map[string]any); ok {
			info.Plan = firstNonEmpty(getString(r0, "fullname"), getString(r0, "name"))
		}
	}
	info.Message = "连接正常"
	return info, nil
}

func normalizeQuakeItem(item map[string]any) Asset {
	ip := getString(item, "ip")
	port := int(getInt64(item, "port"))
	transport := firstNonEmpty(getString(item, "transport"), "tcp")
	domain := getString(item, "domain")
	hostname := getString(item, "hostname")
	asn := getString(item, "asn")
	org := getString(item, "org")
	updatedAt := getString(item, "time")

	var serviceName, product, version, banner, title, headers, httpHost, icp, sslInfo string
	var statusCode int

	if svc := getMap(item, "service"); svc != nil {
		serviceName = getString(svc, "name")
		product = getString(svc, "product")
		version = getString(svc, "version")
		banner = getString(svc, "response")

		if httpObj := getMap(svc, "http"); httpObj != nil {
			title = getString(httpObj, "title")
			statusCode = int(getInt64(httpObj, "status_code"))
			httpHost = getString(httpObj, "host")
			headers = getString(httpObj, "response_headers")
			if product == "" {
				product = getString(httpObj, "server")
			}
			if icpObj := getMap(httpObj, "icp"); icpObj != nil {
				if mainLic := getMap(icpObj, "main_licence"); mainLic != nil {
					icp = firstNonEmpty(getString(mainLic, "licence"), getString(mainLic, "unit"))
				}
				if icp == "" {
					icp = getString(icpObj, "licence")
				}
			}
		}

		if tlsObj := getMap(svc, "tls"); tlsObj != nil {
			if b, err := json.MarshalIndent(tlsObj, "", "  "); err == nil {
				sslInfo = truncateStr(string(b), 4000)
			}
		} else if cert := getString(svc, "cert"); cert != "" {
			sslInfo = truncateStr(cert, 4000)
		}
	}

	// Fallback for top-level http object if present in some Quake responses
	if httpObj := getMap(item, "http"); httpObj != nil {
		if title == "" {
			title = getString(httpObj, "title")
		}
		if statusCode == 0 {
			statusCode = int(getInt64(httpObj, "status_code"))
		}
		if httpHost == "" {
			httpHost = getString(httpObj, "host")
		}
		if headers == "" {
			headers = getString(httpObj, "response_headers")
		}
	}

	var country, province, city, isp string
	if loc := getMap(item, "location"); loc != nil {
		country = firstNonEmpty(getString(loc, "country_cn"), getString(loc, "country_name"), getString(loc, "country_en"))
		province = firstNonEmpty(getString(loc, "province_cn"), getString(loc, "province_name"), getString(loc, "province_en"))
		city = firstNonEmpty(getString(loc, "city_cn"), getString(loc, "city_name"), getString(loc, "city_en"))
		isp = getString(loc, "isp")
		if org == "" {
			org = getString(loc, "owner")
		}
	}

	var components []string
	compSeen := map[string]struct{}{}
	if comps, ok := item["components"].([]any); ok {
		for _, c := range comps {
			cm, ok := c.(map[string]any)
			if !ok {
				continue
			}
			name := firstNonEmpty(getString(cm, "product_name_en"), getString(cm, "product_name_cn"))
			ver := getString(cm, "version")
			if name != "" {
				label := name
				if ver != "" {
					label = name + " " + ver
				}
				if _, exists := compSeen[label]; !exists {
					compSeen[label] = struct{}{}
					components = append(components, label)
				}
			}
		}
	}
	if product == "" && len(components) > 0 {
		product = components[0]
	}

	host := firstNonEmpty(httpHost, domain, hostname, ip)
	urlStr := buildAssetURL(serviceName, host, ip, port)
	id := fmt.Sprintf("quake:%s:%d:%s", ip, port, host)

	return Asset{
		ID:         id,
		IP:         ip,
		Port:       port,
		Transport:  transport,
		Domain:     firstNonEmpty(domain, hostname),
		Host:       host,
		URL:        urlStr,
		Service:    serviceName,
		Protocol:   serviceName,
		Title:      strings.TrimSpace(title),
		StatusCode: statusCode,
		Product:    product,
		Version:    version,
		OS:         getString(item, "os_name"),
		Components: components,
		Banner:     truncateStr(banner, 8000),
		Headers:    truncateStr(headers, 4000),
		SSL:        sslInfo,
		ICP:        icp,
		Country:    country,
		Province:   province,
		City:       city,
		ISP:        isp,
		ASN:        asn,
		Org:        org,
		UpdatedAt:  updatedAt,
		Sources:    []string{"quake"},
		RawData:    item,
	}
}

func buildAssetURL(service, host, ip string, port int) string {
	svc := strings.ToLower(service)
	target := host
	if target == "" {
		target = ip
	}
	if target == "" {
		return ""
	}
	if strings.HasPrefix(target, "http://") || strings.HasPrefix(target, "https://") {
		return target
	}
	isHTTPS := strings.Contains(svc, "https") || strings.Contains(svc, "ssl") || strings.Contains(svc, "tls") || port == 443 || port == 8443
	isHTTP := strings.Contains(svc, "http") || port == 80 || port == 8080 || port == 8000
	if !isHTTPS && !isHTTP {
		return ""
	}
	scheme := "http"
	if isHTTPS {
		scheme = "https"
	}
	if strings.Contains(target, ":") && !strings.HasPrefix(target, "[") {
		// Host already includes port or is IPv6
		if strings.Count(target, ":") == 1 {
			return fmt.Sprintf("%s://%s", scheme, target)
		}
		target = "[" + target + "]"
	}
	if (scheme == "http" && port == 80) || (scheme == "https" && port == 443) || port == 0 {
		return fmt.Sprintf("%s://%s", scheme, target)
	}
	return fmt.Sprintf("%s://%s:%d", scheme, target, port)
}

func getMap(m map[string]any, key string) map[string]any {
	if m == nil {
		return nil
	}
	if v, ok := m[key].(map[string]any); ok {
		return v
	}
	return nil
}

func getString(m map[string]any, key string) string {
	if m == nil {
		return ""
	}
	v, ok := m[key]
	if !ok || v == nil {
		return ""
	}
	switch t := v.(type) {
	case string:
		return strings.TrimSpace(t)
	case float64:
		if t == float64(int64(t)) {
			return strconv.FormatInt(int64(t), 10)
		}
		return strconv.FormatFloat(t, 'f', -1, 64)
	case int:
		return strconv.Itoa(t)
	case int64:
		return strconv.FormatInt(t, 10)
	case json.Number:
		return t.String()
	case []any:
		var parts []string
		for _, elem := range t {
			if s, ok := elem.(string); ok && strings.TrimSpace(s) != "" {
				parts = append(parts, strings.TrimSpace(s))
			}
		}
		return strings.Join(parts, ", ")
	default:
		return ""
	}
}

func getInt64(m map[string]any, key string) int64 {
	if m == nil {
		return 0
	}
	v, ok := m[key]
	if !ok || v == nil {
		return 0
	}
	switch t := v.(type) {
	case float64:
		return int64(t)
	case int64:
		return t
	case int:
		return int64(t)
	case json.Number:
		n, _ := t.Int64()
		return n
	case string:
		n, _ := strconv.ParseInt(strings.TrimSpace(t), 10, 64)
		return n
	default:
		return 0
	}
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		v = strings.TrimSpace(v)
		if v != "" && v != "[unknown]" && strings.ToLower(v) != "unknown" {
			return v
		}
	}
	return ""
}

func truncateStr(s string, maxLen int) string {
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen] + "\n... (truncated)"
}
