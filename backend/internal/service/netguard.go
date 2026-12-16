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
		if host == "localhost" ||
			strings.HasSuffix(host, ".localhost") ||
			strings.HasSuffix(host, ".local") ||
			strings.HasSuffix(host, ".internal") {
			return nil, errors.New("不允许访问本地或内网保留域名")
		}
		if addr, err := netip.ParseAddr(host); err == nil && IsRestrictedIP(addr) {
			return nil, fmt.Errorf("不允许访问内网或保留 IP 地址: %s", addr.Unmap().String())
		}
	}
	return u, nil
}

// ValidateWebhookURL checks that a monitor webhook target is a safe HTTP(S) URL.
func ValidateWebhookURL(rawURL string) error {
	_, err := ValidateExternalURL(rawURL, AllowPrivateWebhooks())
	return err
}

// NewSafeHTTPClient builds an http.Client that verifies resolved IP addresses at dial time and validates redirect targets.
func NewSafeHTTPClient(timeout time.Duration, insecureSkipVerify bool, allowPrivate bool) *http.Client {
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	dialer := &net.Dialer{
		Timeout:   timeout,
		KeepAlive: 30 * time.Second,
	}

	tr := &http.Transport{
		TLSHandshakeTimeout: timeout,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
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
		},
	}
	if insecureSkipVerify {
		tr.TLSClientConfig = &tls.Config{InsecureSkipVerify: true}
	}

	return &http.Client{
		Timeout:   timeout,
		Transport: tr,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("重定向次数过多")
			}
			if _, err := ValidateExternalURL(req.URL.String(), allowPrivate); err != nil {
				return fmt.Errorf("重定向目标不安全: %w", err)
			}
			return nil
		},
	}
}
