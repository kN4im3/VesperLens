package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	// maxAPIResponseBytes bounds what we are willing to read from the platform in one response.
	maxAPIResponseBytes = 8 << 20
	defaultTimeout      = 90 * time.Second
	tokenPrefix         = "vl_"
)

// APIError is a failure reported by the platform (as opposed to a transport problem).
type APIError struct {
	Status  int
	Reason  string
	Message string
}

func (e *APIError) Error() string { return e.Message }

// Client talks to the VesperLens REST API with a personal access token.
type Client struct {
	base  string // e.g. https://host (no trailing slash, no /api/v1)
	token string
	http  *http.Client
	ua    string
}

// ValidateBaseURL normalises the platform URL and refuses configurations that would expose the token:
// plaintext http to anything but a loopback host (unless explicitly allowed), embedded credentials, or
// a query/fragment.
func ValidateBaseURL(raw string, allowInsecureHTTP bool) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", errors.New("VESPERLENS_URL 未设置（例如 https://vesperlens.example.com）")
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return "", fmt.Errorf("VESPERLENS_URL 不是有效的 URL: %q", raw)
	}
	if u.User != nil {
		return "", errors.New("VESPERLENS_URL 不能包含用户名/密码")
	}
	if u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("VESPERLENS_URL 不能包含查询参数或片段")
	}
	switch strings.ToLower(u.Scheme) {
	case "https":
	case "http":
		if !isLoopbackHost(u.Hostname()) && !allowInsecureHTTP {
			return "", fmt.Errorf("拒绝通过明文 HTTP 向 %s 发送 API Token；请使用 https，或（仅限可信内网）设置 VESPERLENS_ALLOW_INSECURE_HTTP=true", u.Hostname())
		}
	default:
		return "", fmt.Errorf("VESPERLENS_URL 仅支持 http/https，收到 %q", u.Scheme)
	}
	p := strings.TrimRight(u.Path, "/")
	p = strings.TrimSuffix(p, "/api/v1")
	return strings.ToLower(u.Scheme) + "://" + u.Host + p, nil
}

func isLoopbackHost(h string) bool {
	if strings.EqualFold(h, "localhost") {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

// ValidateToken makes the common mistake of pasting a browser session JWT (or nothing) obvious.
func ValidateToken(t string) (string, error) {
	t = strings.TrimSpace(t)
	if t == "" {
		return "", errors.New("VESPERLENS_TOKEN 未设置：请在平台「用户菜单 → API Token」创建个人令牌")
	}
	if !strings.HasPrefix(t, tokenPrefix) {
		return "", errors.New("VESPERLENS_TOKEN 必须是以 vl_ 开头的个人 API Token（不是登录会话令牌）")
	}
	return t, nil
}

func NewClient(base, token, userAgent string, timeout time.Duration) *Client {
	if timeout <= 0 {
		timeout = defaultTimeout
	}
	return &Client{
		base:  base,
		token: token,
		ua:    userAgent,
		http: &http.Client{
			Timeout: timeout,
			// The platform never redirects API calls. Refusing redirects means the Authorization
			// header can never be replayed to a different location.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
}

// Get performs GET /api/v1<path>?<query> and decodes the "data" member of the response envelope.
func (c *Client) Get(ctx context.Context, path string, query url.Values) (any, error) {
	return c.do(ctx, http.MethodGet, path, query, nil)
}

// Post performs POST /api/v1<path> with a JSON body.
func (c *Client) Post(ctx context.Context, path string, body any) (any, error) {
	raw, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	return c.do(ctx, http.MethodPost, path, nil, raw)
}

func (c *Client) do(ctx context.Context, method, path string, query url.Values, body []byte) (any, error) {
	full := c.base + "/api/v1" + path
	if len(query) > 0 {
		full += "?" + query.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, full, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", c.ua)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := c.http.Do(req)
	if err != nil {
		// url.Error embeds the request URL (no secrets in it) but never headers.
		var ue *url.Error
		if errors.As(err, &ue) {
			return nil, fmt.Errorf("无法连接平台 %s：%v", c.base, ue.Err)
		}
		return nil, fmt.Errorf("无法连接平台 %s：%v", c.base, err)
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxAPIResponseBytes+1))
	if err != nil {
		return nil, fmt.Errorf("读取平台响应失败：%v", err)
	}
	if len(raw) > maxAPIResponseBytes {
		return nil, fmt.Errorf("平台响应超过 %d MB，已拒绝；请缩小查询范围或减小 page_size", maxAPIResponseBytes>>20)
	}

	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		return nil, fmt.Errorf("平台返回了重定向（HTTP %d），为避免令牌泄露已拒绝跟随；请检查 VESPERLENS_URL 是否应使用 https 或正确的主机名", resp.StatusCode)
	}

	var env struct {
		Code    int             `json:"code"`
		Message string          `json:"message"`
		Reason  string          `json:"reason"`
		Data    json.RawMessage `json:"data"`
	}
	jsonErr := json.Unmarshal(raw, &env)

	if resp.StatusCode >= 400 || (jsonErr == nil && env.Code != 0) {
		return nil, mapAPIError(resp, env.Message, env.Reason, jsonErr != nil)
	}
	if jsonErr != nil {
		return nil, errors.New("平台返回了无法解析的响应（这个地址是 VesperLens 吗？）")
	}
	var data any
	if len(env.Data) > 0 {
		dec := json.NewDecoder(bytes.NewReader(env.Data))
		dec.UseNumber()
		if err := dec.Decode(&data); err != nil {
			return nil, errors.New("平台返回的数据格式不正确")
		}
	}
	return data, nil
}

func mapAPIError(resp *http.Response, msg, reason string, unparsable bool) error {
	e := &APIError{Status: resp.StatusCode, Reason: reason, Message: strings.TrimSpace(msg)}
	switch {
	case unparsable && e.Message == "":
		e.Message = fmt.Sprintf("平台返回 HTTP %d（响应不是 VesperLens 的格式，请检查 VESPERLENS_URL）", resp.StatusCode)
	case resp.StatusCode == http.StatusUnauthorized:
		e.Message = "API Token 无效、已过期或已被吊销。请在平台「用户菜单 → API Token」重新创建，并更新 VESPERLENS_TOKEN。"
	case resp.StatusCode == http.StatusTooManyRequests:
		after := resp.Header.Get("Retry-After")
		if after != "" {
			e.Message = fmt.Sprintf("请求过于频繁（每个令牌每分钟有上限），请 %s 秒后再试。", after)
		} else {
			e.Message = "请求过于频繁（每个令牌每分钟有上限），请稍后再试。"
		}
	case e.Message == "":
		e.Message = fmt.Sprintf("平台返回 HTTP %d", resp.StatusCode)
	}
	return e
}
