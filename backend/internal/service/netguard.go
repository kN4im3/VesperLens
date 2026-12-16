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

var cgnatPrefix = netip.MustParsePrefix("100.64.0.0/10")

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

func checkHostAllowed(ctx context.Context, rawHost string, allowPrivate bool, requireDNS bool) error {
	if allowPrivate {
		return nil
	}
	host := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(rawHost), "."))
	if host == "" {
		return errors.New("URL 缺少有效的主机名")
	}
	if isReservedLocalHostname(host) {
		return errors.New("不允许访问本地或内网保留域名")
	}
	if addr, err := netip.ParseAddr(host); err == nil {
		if IsRestrictedIP(addr) {
			return fmt.Errorf("不允许访问内网或保留 IP 地址: %s", addr.Unmap().String())
		}
		return nil
	}

	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		if requireDNS {
			return err
		}
		// In proxy mode, DNS may only be resolvable by the upstream proxy.
		return nil
	}
	for _, ip := range ips {
		if IsRestrictedIP(ip) {
			return fmt.Errorf("已拦截受限内网/保留 IP 访问: %s", ip.Unmap().String())
		}
	}
	return nil
}

func checkTargetAllowed(ctx context.Context, targetURL string, allowPrivate bool, requireDNS bool) error {
	u, err := ValidateExternalURL(targetURL, allowPrivate)
	if err != nil {
		return err
	}
	return checkHostAllowed(ctx, u.Hostname(), allowPrivate, requireDNS)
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
	if err := checkTargetAllowed(req.Context(), req.URL.String(), rt.allowPrivate, false); err != nil {
		return nil, err
	}
	return rt.base.RoundTrip(req)
}

func (rt *safeRoundTripper) CloseIdleConnections() {
	rt.base.CloseIdleConnections()
}

// NewSafeHTTPClient builds a short-lived http.Client that enforces destination IP/URL restrictions,
// supports optional configured outbound proxies, and bounds idle connection lifetimes.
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
			transport = &safeRoundTripper{base: tr, allowPrivate: allowPrivate}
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
			tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
				host, _, err := net.SplitHostPort(addr)
				if err != nil {
					return nil, err
				}
				if err := checkHostAllowed(ctx, host, allowPrivate, false); err != nil {
					return nil, err
				}
				if ctxDialer, ok := s5Dialer.(proxy.ContextDialer); ok {
					return ctxDialer.DialContext(ctx, network, addr)
				}
				return s5Dialer.Dial(network, addr)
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
			ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
			if err != nil {
				return nil, err
			}
			if len(ips) == 0 {
				return nil, fmt.Errorf("无法解析目标主机: %s", host)
			}
			if !allowPrivate {
				for _, ip := range ips {
					if IsRestrictedIP(ip) {
						return nil, fmt.Errorf("已拦截受限内网/保留 IP 访问: %s", ip.Unmap().String())
					}
				}
			}
			var lastErr error
			for _, ip := range ips {
				conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.Unmap().String(), port))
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
