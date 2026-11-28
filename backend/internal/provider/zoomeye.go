package provider

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

type ZoomEyeProvider struct{}

func NewZoomEyeProvider() *ZoomEyeProvider {
	return &ZoomEyeProvider{}
}

func (z *ZoomEyeProvider) Name() string        { return "zoomeye" }
func (z *ZoomEyeProvider) DisplayName() string { return "ZoomEye" }

func (z *ZoomEyeProvider) TranslateStructured(sq StructuredQuery) string {
	return TranslateToZoomEye(sq)
}

type zoomeyeSearchResp struct {
	Code    int              `json:"code"`
	Message string           `json:"message"`
	Total   int64            `json:"total"`
	Query   string           `json:"query"`
	Data    []map[string]any `json:"data"`
	Facets  map[string]any   `json:"facets"`
}

type zoomeyeUserResp struct {
	Code    int            `json:"code"`
	Message string         `json:"message"`
	Data    map[string]any `json:"data"`
}

func (z *ZoomEyeProvider) Search(ctx context.Context, cfg RuntimeConfig, params SearchParams) (*ProviderSearchResult, error) {
	started := time.Now()
	baseURL := strings.TrimRight(cfg.BaseURL, "/")
	if baseURL == "" {
		baseURL = "https://api.zoomeye.ai"
	}
	if cfg.APIKey == "" {
		return nil, fmt.Errorf("ZoomEye API Key 未配置")
	}

	client, err := NewHTTPClient(cfg.TimeoutSec, cfg.ProxyURL)
	if err != nil {
		return nil, err
	}

	page := params.Page
	if page < 1 {
		page = 1
	}
	pageSize := params.PageSize
	if pageSize < 1 {
		pageSize = 20
	}
	subType := params.SubType
	if subType == "" {
		subType = "all"
	}

	qbase64 := base64.StdEncoding.EncodeToString([]byte(params.Query))
	payload := map[string]any{
		"qbase64":      qbase64,
		"fields":       "ip,port,domain,url,protocol,service,product,version,os,title,banner,ssl,header,country,province,city,isp,asn,org,icp,update_time",
		"sub_type":     subType,
		"page":         page,
		"pagesize":     pageSize,
		"facets":       "country,port,service,product",
		"ignore_cache": params.IgnoreCache,
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/v2/search", bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("API-KEY", cfg.APIKey)

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("请求 ZoomEye v2 API 失败: %w", err)
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 20<<20))
	if err != nil {
		return nil, fmt.Errorf("读取 ZoomEye 响应失败: %w", err)
	}

	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("ZoomEye API 返回 HTTP %d: %s", resp.StatusCode, truncateStr(string(respBody), 300))
	}

	var parsed zoomeyeSearchResp
	if err := json.Unmarshal(respBody, &parsed); err != nil {
		return nil, fmt.Errorf("解析 ZoomEye 响应失败: %w", err)
	}
	if parsed.Code != 60000 {
		return nil, fmt.Errorf("ZoomEye 查询错误 (code=%d): %s", parsed.Code, parsed.Message)
	}

	assets := make([]Asset, 0, len(parsed.Data))
	for _, item := range parsed.Data {
		assets = append(assets, normalizeZoomEyeItem(item))
	}

	facets := parseZoomEyeFacets(parsed.Facets)
	if len(facets.Countries) == 0 && len(facets.Ports) == 0 && len(assets) > 0 {
		facets = ComputeFacets(assets)
	}

	return &ProviderSearchResult{
		Provider:   z.Name(),
		QueryUsed:  params.Query,
		Total:      parsed.Total,
		Assets:     assets,
		Facets:     facets,
		DurationMs: time.Since(started).Milliseconds(),
	}, nil
}

func (z *ZoomEyeProvider) GetQuota(ctx context.Context, cfg RuntimeConfig) (*QuotaInfo, error) {
	info := &QuotaInfo{
		Provider:    z.Name(),
		DisplayName: z.DisplayName(),
		Configured:  cfg.APIKey != "",
		CheckedAt:   time.Now(),
	}
	if cfg.APIKey == "" {
		info.Message = "未配置 ZoomEye API-KEY"
		return info, nil
	}

	baseURL := strings.TrimRight(cfg.BaseURL, "/")
	if baseURL == "" {
		baseURL = "https://api.zoomeye.ai"
	}

	client, err := NewHTTPClient(cfg.TimeoutSec, cfg.ProxyURL)
	if err != nil {
		info.Message = err.Error()
		return info, nil
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/v2/userinfo", bytes.NewReader([]byte(`{}`)))
	if err != nil {
		info.Message = err.Error()
		return info, nil
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("API-KEY", cfg.APIKey)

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

	var parsed zoomeyeUserResp
	if err := json.Unmarshal(respBody, &parsed); err != nil {
		info.Message = fmt.Sprintf("解析失败: %v", err)
		return info, nil
	}
	if parsed.Code != 60000 {
		info.Message = fmt.Sprintf("API 错误 (code=%d): %s", parsed.Code, parsed.Message)
		return info, nil
	}

	data := parsed.Data
	info.Connected = true
	info.Username = firstNonEmpty(getString(data, "username"), getString(data, "email"))

	points := getInt64(data, "points")
	zePoints := getInt64(data, "zoomeye_points")
	if sub := getMap(data, "subscription"); sub != nil {
		info.Plan = getString(sub, "plan")
		info.ExpireDate = getString(sub, "end_date")
		if points == 0 {
			points = getInt64(sub, "points")
		}
		if zePoints == 0 {
			zePoints = getInt64(sub, "zoomeye_points")
		}
	}
	info.MonthlyCredits = points
	info.PersistentCredits = zePoints
	info.RemainingCredits = points + zePoints
	info.Message = "连接正常"
	return info, nil
}

func normalizeZoomEyeItem(item map[string]any) Asset {
	ip := getString(item, "ip")
	port := int(getInt64(item, "port"))
	domain := firstNonEmpty(getString(item, "domain"))
	urlStr := firstNonEmpty(getString(item, "url"))
	protocol := firstNonEmpty(getString(item, "protocol"), "tcp")
	service := firstNonEmpty(getString(item, "service"), protocol)
	product := getString(item, "product")
	version := getString(item, "version")
	osName := getString(item, "os")
	title := getString(item, "title")
	banner := getString(item, "banner")
	headers := getString(item, "header")
	asn := getString(item, "asn")
	org := getString(item, "org")
	isp := getString(item, "isp")
	updatedAt := getString(item, "update_time")

	country := extractZoomEyeGeo(item, "country")
	province := firstNonEmpty(extractZoomEyeGeo(item, "province"), extractZoomEyeGeo(item, "subdivisions"))
	city := extractZoomEyeGeo(item, "city")

	var sslInfo string
	if s := getString(item, "ssl"); s != "" {
		sslInfo = truncateStr(s, 4000)
	} else if sslMap := getMap(item, "ssl"); sslMap != nil {
		if b, err := json.MarshalIndent(sslMap, "", "  "); err == nil {
			sslInfo = truncateStr(string(b), 4000)
		}
	}

	var icp string
	if s := getString(item, "icp"); s != "" {
		icp = s
	} else if icpMap := getMap(item, "icp"); icpMap != nil {
		icp = firstNonEmpty(getString(icpMap, "license"), getString(icpMap, "licence"), getString(icpMap, "icp"))
	}

	var components []string
	if product != "" {
		label := product
		if version != "" {
			label = product + " " + version
		}
		components = append(components, label)
	}

	host := firstNonEmpty(domain, ip)
	if urlStr == "" {
		urlStr = buildAssetURL(service, host, ip, port)
	}
	id := fmt.Sprintf("zoomeye:%s:%d:%s", ip, port, host)

	return Asset{
		ID:         id,
		IP:         ip,
		Port:       port,
		Transport:  protocol,
		Domain:     domain,
		Host:       host,
		URL:        urlStr,
		Service:    service,
		Protocol:   protocol,
		Title:      strings.TrimSpace(title),
		StatusCode: int(getInt64(item, "status_code")),
		Product:    product,
		Version:    version,
		OS:         osName,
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
		Sources:    []string{"zoomeye"},
		RawData:    item,
	}
}

func extractZoomEyeGeo(item map[string]any, key string) string {
	if s := getString(item, key); s != "" {
		return s
	}
	if m := getMap(item, key); m != nil {
		return firstNonEmpty(getString(m, "name"), getString(m, "zh-CN"), getString(m, "en"))
	}
	return ""
}

func parseZoomEyeFacets(raw map[string]any) Facets {
	if len(raw) == 0 {
		return Facets{}
	}
	extract := func(key string) []FacetBucket {
		arr, ok := raw[key].([]any)
		if !ok {
			return nil
		}
		out := make([]FacetBucket, 0, len(arr))
		for _, elem := range arr {
			m, ok := elem.(map[string]any)
			if !ok {
				continue
			}
			k := firstNonEmpty(getString(m, "name"), getString(m, "key"))
			c := getInt64(m, "count")
			if k != "" && c > 0 {
				out = append(out, FacetBucket{Key: k, Count: c})
			}
		}
		if len(out) > 10 {
			out = out[:10]
		}
		return out
	}

	return Facets{
		Countries: extract("country"),
		Ports:     extract("port"),
		Services:  extract("service"),
		Products:  extract("product"),
	}
}
