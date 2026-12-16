package service

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"strings"
	"time"

	"golang.org/x/net/proxy"
)

var (
	cgnatPrefix = netip.MustParsePrefix("100.64.0.0/10")
	lookupNetIP = net.DefaultResolver.LookupNetIP
)

// IsRestrictedIP returns true if the IP address is non-public, loopback, private, link-local, CGNAT, multicast, or unspecified.
func IsRestrictedIP(addr netip.Addr) bool {
	addr = addr.Unmap()
	if !addr.IsValid() {
		return true
	}
	return addr.IsLoopback() ||
		addr.IsPrivate() ||
		addr.IsLinkLocalUnicast() ||
		addr.IsLinkLocalMulticast() ||
		addr.IsMulticast() ||
		addr.IsUnspecified() ||
		cgnatPrefix.Contains(addr)
}

// AllowPrivateWebhooks reports whether internal/private webhook destinations are explicitly allowed by environment config.
func AllowPrivateWebhooks() bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv("CYBERLENS_ALLOW_PRIVATE_WEBHOOKS")))
	return v == "true" || v == "1"
}

// ValidateExternalURL validates that rawURL is an http(s) URL and, unless allowPrivate is true, rejects local/private hosts.
func ValidateExternalURL(rawURL string, allowPrivate bool) (*url.URL, error) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return nil, errors.New("URL 不能为空")
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return nil, fmt.Errorf("无效的 URL 格式: %w", err)
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return nil, errors.New("仅支持 http 或 https 协议")
	}
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	if host == "" {
		return nil, errors.New("URL 缺少有效的主机名")
	}
	if !allowPrivate {
		if isReservedLocalHostname(host) {
			return nil, errors.New("不允许访问本地或内网保留域名")
		}
		if addr, err := netip.ParseAddr(host); err == nil && IsRestrictedIP(addr) {
			return nil, fmt.Errorf("不允许访问内网或保留 IP 地址: %s", addr.Unmap().String())
		}
	}
	return u, nil
}

func isReservedLocalHostname(host string) bool {
	return host == "localhost" ||
		strings.HasSuffix(host, ".localhost") ||
		strings.HasSuffix(host, ".local") ||
		strings.HasSuffix(host, ".internal")
}

// resolveAndValidateIPs performs strict Fail-Closed hostname resolution and verifies every resolved IP.
func resolveAndValidateIPs(ctx context.Context, rawHost string, allowPrivate bool) ([]netip.Addr, error) {
	host := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(rawHost), "."))
	if host == "" {
		return nil, errors.New("URL 缺少有效的主机名")
	}
	if !allowPrivate && isReservedLocalHostname(host) {
		return nil, errors.New("不允许访问本地或内网保留域名")
	}
	if addr, err := netip.ParseAddr(host); err == nil {
		unmapped := addr.Unmap()
		if !allowPrivate && IsRestrictedIP(unmapped) {
			return nil, fmt.Errorf("不允许访问内网或保留 IP 地址: %s", unmapped.String())
		}
		return []netip.Addr{unmapped}, nil
	}

	ips, err := lookupNetIP(ctx, "ip", host)
	if err != nil {
		return nil, fmt.Errorf("解析目标主机失败: %w", err)
	}
	if len(ips) == 0 {
		return nil, fmt.Errorf("无法解析目标主机: %s", host)
	}

	v4 := make([]netip.Addr, 0, len(ips))
	v6 := make([]netip.Addr, 0, len(ips))
	for _, ip := range ips {
		unmapped := ip.Unmap()
		if !allowPrivate && IsRestrictedIP(unmapped) {
			return nil, fmt.Errorf("已拦截受限内网/保留 IP 访问: %s", unmapped.String())
		}
		if unmapped.Is4() {
			v4 = append(v4, unmapped)
		} else {
			v6 = append(v6, unmapped)
		}
	}
	return append(v4, v6...), nil
}

func selectPreferredIP(ips []netip.Addr) netip.Addr {
	for _, ip := range ips {
		if ip.Is4() {
			return ip
		}
	}
	return ips[0]
}

// ValidateWebhookURL checks that a monitor webhook target is a safe HTTP(S) URL.
func ValidateWebhookURL(rawURL string) error {
	_, err := ValidateExternalURL(rawURL, AllowPrivateWebhooks())
	return err
}

type safeRoundTripper struct {
	base         *http.Transport
	allowPrivate bool
}

func (rt *safeRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	if _, err := ValidateExternalURL(req.URL.String(), rt.allowPrivate); err != nil {
		return nil, err
	}
	return rt.base.RoundTrip(req)
}

func (rt *safeRoundTripper) CloseIdleConnections() {
	rt.base.CloseIdleConnections()
}

type httpProxyRoundTripper struct {
	base         *http.Transport
	allowPrivate bool
}

func (rt *httpProxyRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	u, err := ValidateExternalURL(req.URL.String(), rt.allowPrivate)
	if err != nil {
		return nil, err
	}
	if rt.allowPrivate {
		return rt.base.RoundTrip(req)
	}

	origHost := u.Hostname()
	origPort := u.Port()
	ips, err := resolveAndValidateIPs(req.Context(), origHost, false)
	if err != nil {
		return nil, err
	}
	pinnedIP := selectPreferredIP(ips)

	effectivePort := origPort
	if effectivePort == "" {
		if strings.EqualFold(u.Scheme, "https") {
			effectivePort = "443"
		} else {
			effectivePort = "80"
		}
	}

	cloned := req.Clone(req.Context())
	if cloned.Host == "" {
		cloned.Host = req.URL.Host
	}
	pinnedHostPort := net.JoinHostPort(pinnedIP.String(), effectivePort)
	cloned.URL.Host = pinnedHostPort
	// For plain HTTP over an HTTP proxy, Go's Request.write builds the proxy request-line URI
	// using r.Host unless URL.Opaque is set. Setting Opaque forces the proxy to dial pinnedHostPort
	// while keeping the original Host header. For HTTPS, Transport uses CONNECT cloned.URL.Host.
	if !strings.EqualFold(u.Scheme, "https") {
		escapedPath := cloned.URL.EscapedPath()
		if escapedPath == "" {
			escapedPath = "/"
		}
		cloned.URL.Opaque = "//" + pinnedHostPort + escapedPath
	}

	var resp *http.Response
	if _, parseErr := netip.ParseAddr(origHost); parseErr != nil && strings.EqualFold(u.Scheme, "https") {
		trClone := rt.base.Clone()
		if trClone.TLSClientConfig == nil {
			trClone.TLSClientConfig = &tls.Config{ServerName: origHost}
		} else {
			trClone.TLSClientConfig.ServerName = origHost
		}
		resp, err = trClone.RoundTrip(cloned)
		if err != nil {
			trClone.CloseIdleConnections()
			return nil, err
		}
	} else {
		resp, err = rt.base.RoundTrip(cloned)
		if err != nil {
			return nil, err
		}
	}

	if resp != nil {
		resp.Request = req
	}
	return resp, nil
}

func (rt *httpProxyRoundTripper) CloseIdleConnections() {
	rt.base.CloseIdleConnections()
}

// NewSafeHTTPClient builds a short-lived http.Client that enforces Fail-Closed destination IP/URL restrictions,
// pins resolved public IPs when using outbound proxies, and bounds idle connection lifetimes.
func NewSafeHTTPClient(timeout time.Duration, insecureSkipVerify bool, allowPrivate bool, proxyURL string) (*http.Client, error) {
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	dialer := &net.Dialer{
		Timeout:   timeout,
		KeepAlive: 30 * time.Second,
	}

	tr := &http.Transport{
		DisableKeepAlives:     true,
		MaxIdleConns:          10,
		IdleConnTimeout:       30 * time.Second,
		TLSHandshakeTimeout:   timeout,
		ExpectContinueTimeout: 2 * time.Second,
	}
	if insecureSkipVerify {
		tr.TLSClientConfig = &tls.Config{InsecureSkipVerify: true}
	}

	var transport http.RoundTripper = tr
	proxyURL = strings.TrimSpace(proxyURL)
	if proxyURL != "" {
		parsed, err := url.Parse(proxyURL)
		if err != nil {
			return nil, fmt.Errorf("invalid proxy url: %w", err)
		}
		scheme := strings.ToLower(parsed.Scheme)
		switch scheme {
		case "http", "https":
			tr.Proxy = http.ProxyURL(parsed)
			tr.DialContext = dialer.DialContext
			transport = &httpProxyRoundTripper{base: tr, allowPrivate: allowPrivate}
		case "socks5", "socks5h":
			var auth *proxy.Auth
			if parsed.User != nil {
				pwd, _ := parsed.User.Password()
				auth = &proxy.Auth{
					User:     parsed.User.Username(),
					Password: pwd,
				}
			}
			s5Dialer, err := proxy.SOCKS5("tcp", parsed.Host, auth, proxy.Direct)
			if err != nil {
				return nil, fmt.Errorf("create socks5 dialer: %w", err)
			}
			dialS5 := func(ctx context.Context, network, targetAddr string) (net.Conn, error) {
				if ctxDialer, ok := s5Dialer.(proxy.ContextDialer); ok {
					return ctxDialer.DialContext(ctx, network, targetAddr)
				}
				return s5Dialer.Dial(network, targetAddr)
			}
			tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
				if allowPrivate {
					return dialS5(ctx, network, addr)
				}
				host, port, err := net.SplitHostPort(addr)
				if err != nil {
					return nil, err
				}
				ips, err := resolveAndValidateIPs(ctx, host, false)
				if err != nil {
					return nil, err
				}
				var lastErr error
				for _, ip := range ips {
					conn, err := dialS5(ctx, network, net.JoinHostPort(ip.String(), port))
					if err == nil {
						return conn, nil
					}
					lastErr = err
				}
				return nil, lastErr
			}
			transport = &safeRoundTripper{base: tr, allowPrivate: allowPrivate}
		default:
			return nil, fmt.Errorf("unsupported proxy scheme: %s", scheme)
		}
	} else {
		tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			ips, err := resolveAndValidateIPs(ctx, host, allowPrivate)
			if err != nil {
				return nil, err
			}
			var lastErr error
			for _, ip := range ips {
				conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
				if err == nil {
					return conn, nil
				}
				lastErr = err
			}
			return nil, lastErr
		}
	}

	return &http.Client{
		Timeout:   timeout,
		Transport: transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("重定向次数过多")
			}
			if _, err := ValidateExternalURL(req.URL.String(), allowPrivate); err != nil {
				return fmt.Errorf("重定向目标不安全: %w", err)
			}
			return nil
		},
	}, nil
}
