package provider

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const fofaProfileTTL = 30 * time.Minute

type fofaKeyProfile struct {
	VIPLevel     int
	IsVIP        bool
	PlanName     string
	DeniedFields map[string]bool
	CheckedAt    time.Time
}

type FOFAProvider struct {
	profileMu sync.RWMutex
	profiles  map[string]*fofaKeyProfile
}

func NewFOFAProvider() *FOFAProvider {
	return &FOFAProvider{
		profiles: make(map[string]*fofaKeyProfile),
	}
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
	Error   bool    `json:"error"`
	ErrMsg  string  `json:"errmsg"`
	Size    int64   `json:"size"`
	Page    int     `json:"page"`
	Mode    string  `json:"mode"`
	Query   string  `json:"query"`
	Results [][]any `json:"results"`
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
	// 基础/个人版默认允许的字段（不包含仅限专业版及以上的 lastupdatetime/product/cname）
	fofaStandardFields = []string{
		"ip", "port", "protocol", "host", "domain", "title", "server", "os",
		"country_name", "region", "city", "as_number", "as_organization",
		"icp", "banner", "header", "cert",
	}
	// 专业版 / 高级会员及以上允许的扩展字段
	fofaProExtraFields = []string{
		"product", "cname", "lastupdatetime",
	}
	// 商业版 / 企业版 / 红队版及以上允许的扩展字段
	fofaBusinessExtraFields = []string{
		"product_category",
	}
	fofaBasicFields = []string{
		"ip", "port", "protocol", "host", "domain", "title", "server",
		"country_name", "region", "city", "os", "icp",
	}
	fofaMinimalFields = []string{
		"ip", "port", "protocol", "host", "domain", "title",
	}
	fofaDeniedFieldRe = regexp.MustCompile(`(?i)(?:没有权限搜索|no permission[^a-z0-9_]+(?:field[:\s]*)?)([a-z0-9_.]+)`)
)

func fofaProfileCacheKey(cfg RuntimeConfig) string {
	raw := strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/") + "|" + strings.TrimSpace(cfg.APIKey)
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func fofaPlanLabel(isVIP bool, vipLevel int) string {
	switch vipLevel {
	case 0:
		if isVIP {
			return "VIP会员"
		}
		return "注册用户"
	case 1:
		return "普通会员"
	case 2:
		return "高级会员"
	case 3, 5:
		return "企业版"
	case 11:
		return "个人版"
	case 12:
		return "专业版"
	case 13:
		return "商业版"
	case 20:
		return "红队版"
	case 22:
		return "教育账户"
	default:
		if isVIP || vipLevel > 0 {
			return fmt.Sprintf("VIP Lv.%d", vipLevel)
		}
		return "注册用户"
	}
}

func isFOFAProOrAbove(vipLevel int) bool {
	switch vipLevel {
	case 2, 3, 4, 5, 12, 13, 20:
		return true
	default:
		return false
	}
}

func isFOFABusinessOrAbove(vipLevel int) bool {
	switch vipLevel {
	case 3, 5, 13, 20:
		return true
	default:
		return false
	}
}

func cloneFOFAKeyProfile(p *fofaKeyProfile) *fofaKeyProfile {
	if p == nil {
		return nil
	}
	cp := *p
	if len(p.DeniedFields) > 0 {
		cp.DeniedFields = make(map[string]bool, len(p.DeniedFields))
		for k, v := range p.DeniedFields {
			cp.DeniedFields[k] = v
		}
	}
	return &cp
}

func filterFOFAFields(fields []string, denied map[string]bool) []string {
	out := make([]string, 0, len(fields))
	for _, f := range fields {
		if denied != nil && denied[strings.ToLower(f)] {
			continue
		}
		out = append(out, f)
	}
	if len(out) == 0 {
		return append([]string(nil), fofaMinimalFields...)
	}
	return out
}

func fofaFieldsForProfile(p *fofaKeyProfile) []string {
	fields := append([]string(nil), fofaStandardFields...)
	var denied map[string]bool
	if p != nil {
		denied = p.DeniedFields
		if isFOFAProOrAbove(p.VIPLevel) {
			fields = append(fields, fofaProExtraFields...)
		}
		if isFOFABusinessOrAbove(p.VIPLevel) {
			fields = append(fields, fofaBusinessExtraFields...)
		}
	}
	return filterFOFAFields(fields, denied)
}

func (f *FOFAProvider) cacheProfile(cfg RuntimeConfig, resp *fofaUserResp) *fofaKeyProfile {
	if resp == nil {
		return nil
	}
	key := fofaProfileCacheKey(cfg)
	f.profileMu.Lock()
	defer f.profileMu.Unlock()
	if f.profiles == nil {
		f.profiles = make(map[string]*fofaKeyProfile)
	}
	var denied map[string]bool
	if prev, ok := f.profiles[key]; ok && prev != nil {
		// Preserve remembered denied fields unless the account tier changed
		if prev.VIPLevel == resp.VIPLevel && prev.IsVIP == resp.IsVIP && len(prev.DeniedFields) > 0 {
			denied = make(map[string]bool, len(prev.DeniedFields))
			for k, v := range prev.DeniedFields {
				denied[k] = v
			}
		}
	}
	p := &fofaKeyProfile{
		VIPLevel:     resp.VIPLevel,
		IsVIP:        resp.IsVIP,
		PlanName:     fofaPlanLabel(resp.IsVIP, resp.VIPLevel),
		DeniedFields: denied,
		CheckedAt:    time.Now(),
	}
	f.profiles[key] = p
	return cloneFOFAKeyProfile(p)
}

func (f *FOFAProvider) rememberDeniedField(cfg RuntimeConfig, field string) {
	clean := strings.ToLower(strings.TrimSpace(field))
	if clean == "" {
		return
	}
	key := fofaProfileCacheKey(cfg)
	f.profileMu.Lock()
	defer f.profileMu.Unlock()
	if f.profiles == nil {
		f.profiles = make(map[string]*fofaKeyProfile)
	}
	p, ok := f.profiles[key]
	if !ok || p == nil {
		p = &fofaKeyProfile{}
		f.profiles[key] = p
	}
	if p.DeniedFields == nil {
		p.DeniedFields = make(map[string]bool)
	}
	p.DeniedFields[clean] = true
}

func (f *FOFAProvider) resolveKeyProfile(ctx context.Context, cfg RuntimeConfig) *fofaKeyProfile {
	key := fofaProfileCacheKey(cfg)
	f.profileMu.RLock()
	var cached *fofaKeyProfile
	if f.profiles != nil {
		if p, ok := f.profiles[key]; ok && p != nil {
			cached = cloneFOFAKeyProfile(p)
		}
	}
	f.profileMu.RUnlock()

	if cached != nil && !cached.CheckedAt.IsZero() && time.Since(cached.CheckedAt) < fofaProfileTTL {
		return cached
	}

	probeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	if userInfo, err := f.fetchUserInfo(probeCtx, cfg); err == nil && userInfo != nil {
		return f.cacheProfile(cfg, userInfo)
	}
	return cached
}

func isFOFAFieldPermErr(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	lower := strings.ToLower(msg)
	return strings.Contains(msg, "820001") ||
		strings.Contains(msg, "没有权限搜索") ||
		strings.Contains(lower, "no permission") ||
		(strings.Contains(lower, "field") && (strings.Contains(msg, "权限") || strings.Contains(lower, "permission")))
}

func stripFOFAField(fields []string, target string) ([]string, bool) {
	if target == "" {
		return fields, false
	}
	out := make([]string, 0, len(fields))
	removed := false
	for _, f := range fields {
		if strings.EqualFold(f, target) {
			removed = true
			continue
		}
		out = append(out, f)
	}
	if !removed || len(out) == 0 {
		return fields, false
	}
	return out, true
}

func (f *FOFAProvider) Search(ctx context.Context, cfg RuntimeConfig, params SearchParams) (*ProviderSearchResult, error) {
	profile := f.resolveKeyProfile(ctx, cfg)
	var denied map[string]bool
	if profile != nil {
		denied = profile.DeniedFields
	}

	tiers := [][]string{
		fofaFieldsForProfile(profile),
		filterFOFAFields(fofaStandardFields, denied),
		filterFOFAFields(fofaBasicFields, denied),
		append([]string(nil), fofaMinimalFields...),
	}
	tierIdx := 0
	current := append([]string(nil), tiers[tierIdx]...)

	for attempt := 0; attempt < 6; attempt++ {
		res, err := f.searchWithFields(ctx, cfg, params, current)
		if err == nil || !isFOFAFieldPermErr(err) {
			return res, err
		}
		if m := fofaDeniedFieldRe.FindStringSubmatch(err.Error()); len(m) > 1 {
			deniedField := strings.TrimSpace(m[1])
			if next, ok := stripFOFAField(current, deniedField); ok {
				f.rememberDeniedField(cfg, deniedField)
				current = next
				continue
			}
			// The denied field came from the query expression itself, not the fields list.
			return nil, err
		}
		if tierIdx+1 < len(tiers) {
			tierIdx++
			current = append([]string(nil), tiers[tierIdx]...)
			continue
		}
		return nil, err
	}
	return nil, fmt.Errorf("FOFA 字段权限不足")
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
		return nil, fmt.Errorf("请求 FOFA API 失败: %w", redactRequestError(err))
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 20<<20))
	if err != nil {
		return nil, fmt.Errorf("读取 FOFA 响应失败: %w", err)
	}
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("FOFA API 返回 HTTP %d: %s", resp.StatusCode, truncateStr(redactSecret(string(respBody), key), 300))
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

func (f *FOFAProvider) fetchUserInfo(ctx context.Context, cfg RuntimeConfig) (*fofaUserResp, error) {
	baseURL := strings.TrimRight(cfg.BaseURL, "/")
	if baseURL == "" {
		baseURL = "https://fofa.info"
	}

	client, err := NewHTTPClient(cfg.TimeoutSec, cfg.ProxyURL)
	if err != nil {
		return nil, err
	}

	email, key := parseFOFAKey(cfg.APIKey)
	u, err := url.Parse(baseURL + "/api/v1/info/my")
	if err != nil {
		return nil, err
	}
	qs := u.Query()
	qs.Set("key", key)
	if email != "" {
		qs.Set("email", email)
	}
	u.RawQuery = qs.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("连接失败: %w", redactRequestError(err))
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, fmt.Errorf("读取响应失败: %v", err)
	}
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("HTTP %d: %s", resp.StatusCode, truncateStr(redactSecret(string(respBody), key), 200))
	}

	var parsed fofaUserResp
	if err := json.Unmarshal(respBody, &parsed); err != nil {
		return nil, fmt.Errorf("解析失败: %v", err)
	}
	if parsed.Error {
		return nil, fmt.Errorf("%s", parsed.ErrMsg)
	}
	return &parsed, nil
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

	parsed, err := f.fetchUserInfo(ctx, cfg)
	if err != nil {
		info.Message = err.Error()
		return info, nil
	}

	f.cacheProfile(cfg, parsed)
	info.Connected = true
	info.Username = firstNonEmpty(parsed.Username, parsed.Email)
	info.Plan = fofaPlanLabel(parsed.IsVIP, parsed.VIPLevel)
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
	productStr := getString(item, "product")
	osName := getString(item, "os")
	country := getString(item, "country_name")
	province := getString(item, "region")
	city := getString(item, "city")
	asn := firstNonEmpty(getString(item, "as_number"), getString(item, "asn"))
	org := firstNonEmpty(getString(item, "as_organization"), getString(item, "org"))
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
	compSeen := map[string]struct{}{}
	firstProduct := ""
	if productStr != "" {
		for _, part := range strings.Split(productStr, ",") {
			p := strings.TrimSpace(part)
			if p != "" {
				if firstProduct == "" {
					firstProduct = p
				}
				if _, exists := compSeen[p]; !exists {
					compSeen[p] = struct{}{}
					components = append(components, p)
				}
			}
		}
	}
	if server != "" {
		if _, exists := compSeen[server]; !exists {
			compSeen[server] = struct{}{}
			components = append(components, server)
		}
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
		Product:    firstNonEmpty(firstProduct, server),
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
