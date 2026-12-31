package service

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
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
	cgnatPrefix  = netip.MustParsePrefix("100.64.0.0/10")
	lookupNetIP  = net.DefaultResolver.LookupNetIP
	proxyRootCAs *x509.CertPool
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
	v := strings.ToLower(strings.TrimSpace(os.Getenv("VESPERLENS_ALLOW_PRIVATE_WEBHOOKS")))
	if v == "" {
		v = strings.ToLower(strings.TrimSpace(os.Getenv("CYBERLENS_ALLOW_PRIVATE_WEBHOOKS")))
	}
	return v == "true" || v == "1"
}

// AllowPrivateLLM reports whether internal/private LLM endpoints (e.g., Ollama/vLLM on localhost or LAN) are explicitly allowed.
func AllowPrivateLLM() bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv("VESPERLENS_ALLOW_PRIVATE_LLM")))
	if v == "" {
		v = strings.ToLower(strings.TrimSpace(os.Getenv("CYBERLENS_ALLOW_PRIVATE_LLM")))
	}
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

// blockedDestinationError is a refusal by the SSRF policy. Its text names at most an IP address,
// so it can be shown to users.
type blockedDestinationError struct{ msg string }

func (e *blockedDestinationError) Error() string { return e.msg }

// resolveAndValidateIPs performs strict Fail-Closed hostname resolution and verifies every resolved IP.
func resolveAndValidateIPs(ctx context.Context, rawHost string, allowPrivate bool) ([]netip.Addr, error) {
	host := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(rawHost), "."))
	if host == "" {
		return nil, errors.New("URL 缺少有效的主机名")
	}
	if !allowPrivate && isReservedLocalHostname(host) {
		return nil, &blockedDestinationError{"不允许访问本地或内网保留域名"}
	}
	if addr, err := netip.ParseAddr(host); err == nil {
		unmapped := addr.Unmap()
		if !allowPrivate && IsRestrictedIP(unmapped) {
			return nil, &blockedDestinationError{"不允许访问内网或保留 IP 地址: " + unmapped.String()}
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
			return nil, &blockedDestinationError{"已拦截受限内网/保留 IP 访问: " + unmapped.String()}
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

type bufferedConn struct {
	net.Conn
	r *bufio.Reader
}

func (c *bufferedConn) Read(p []byte) (int, error) {
	return c.r.Read(p)
}

// dialHTTPProxyConnect dials an HTTP/HTTPS proxy (isolating proxy TLS verification from the target host)
// and establishes a CONNECT tunnel to targetAddr.
func dialHTTPProxyConnect(ctx context.Context, dialer *net.Dialer, proxyURL *url.URL, targetAddr string) (net.Conn, error) {
	proxyHost := proxyURL.Hostname()
	proxyPort := proxyURL.Port()
	if proxyPort == "" {
		if strings.EqualFold(proxyURL.Scheme, "https") {
			proxyPort = "443"
		} else {
			proxyPort = "80"
		}
	}

	conn, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort(proxyHost, proxyPort))
	if err != nil {
		return nil, err
	}

	if strings.EqualFold(proxyURL.Scheme, "https") {
		tlsConn := tls.Client(conn, &tls.Config{
			ServerName: proxyHost,
			RootCAs:    proxyRootCAs,
		})
		if err := tlsConn.HandshakeContext(ctx); err != nil {
			_ = tlsConn.Close()
			return nil, err
		}
		conn = tlsConn
	}

	stopCancel := context.AfterFunc(ctx, func() {
		_ = conn.SetDeadline(time.Now())
	})

	hdr := make(http.Header)
	if proxyURL.User != nil {
		user := proxyURL.User.Username()
		pass, _ := proxyURL.User.Password()
		cred := base64.StdEncoding.EncodeToString([]byte(user + ":" + pass))
		hdr.Set("Proxy-Authorization", "Basic "+cred)
	}
	connectReq := &http.Request{
		Method: http.MethodConnect,
		URL:    &url.URL{Opaque: targetAddr},
		Host:   targetAddr,
		Header: hdr,
	}
	if err := connectReq.Write(conn); err != nil {
		_ = stopCancel()
		_ = conn.Close()
		return nil, err
	}

	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, connectReq)
	if err != nil {
		_ = stopCancel()
		_ = conn.Close()
		return nil, err
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_ = stopCancel()
		_ = conn.Close()
		return nil, fmt.Errorf("proxy CONNECT failed: HTTP %d %s", resp.StatusCode, resp.Status)
	}

	if !stopCancel() {
		_ = conn.Close()
		if ctxErr := ctx.Err(); ctxErr != nil {
			return nil, ctxErr
		}
		return nil, errors.New("proxy CONNECT cancelled")
	}
	_ = conn.SetDeadline(time.Time{})

	if br.Buffered() > 0 {
		return &bufferedConn{Conn: conn, r: br}, nil
	}
	return conn, nil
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
	plainTr      *http.Transport
	tunnelTr     *http.Transport
	allowPrivate bool
}

func (rt *httpProxyRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	u, err := ValidateExternalURL(req.URL.String(), rt.allowPrivate)
	if err != nil {
		return nil, err
	}
	if strings.EqualFold(u.Scheme, "https") {
		return rt.tunnelTr.RoundTrip(req)
	}
	if rt.allowPrivate {
		return rt.plainTr.RoundTrip(req)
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
		effectivePort = "80"
	}

	cloned := req.Clone(req.Context())
	if cloned.Host == "" {
		cloned.Host = req.URL.Host
	}
	pinnedHostPort := net.JoinHostPort(pinnedIP.String(), effectivePort)
	cloned.URL.Host = pinnedHostPort
	// For plain HTTP over an HTTP proxy, Go's Request.write builds the proxy request-line URI
	// using r.Host unless URL.Opaque is set. Setting Opaque forces the proxy to dial pinnedHostPort
	// while keeping the original Host header.
	escapedPath := cloned.URL.EscapedPath()
	if escapedPath == "" {
		escapedPath = "/"
	}
	cloned.URL.Opaque = "//" + pinnedHostPort + escapedPath

	resp, err := rt.plainTr.RoundTrip(cloned)
	if err != nil {
		return nil, err
	}
	if resp != nil {
		resp.Request = req
	}
	return resp, nil
}

func (rt *httpProxyRoundTripper) CloseIdleConnections() {
	rt.plainTr.CloseIdleConnections()
	rt.tunnelTr.CloseIdleConnections()
}

func newBaseSafeTransport(timeout time.Duration) *http.Transport {
	return &http.Transport{
		DisableKeepAlives:     true,
		MaxIdleConns:          10,
		IdleConnTimeout:       30 * time.Second,
		TLSHandshakeTimeout:   timeout,
		ExpectContinueTimeout: 2 * time.Second,
	}
}

// NewSafeHTTPClient builds a short-lived http.Client that enforces Fail-Closed destination IP/URL restrictions,
// pins resolved public IPs when using outbound proxies (keeping proxy and destination TLS handshakes isolated),
// and bounds idle connection lifetimes.
func NewSafeHTTPClient(timeout time.Duration, insecureSkipVerify bool, allowPrivate bool, proxyURL string) (*http.Client, error) {
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	dialer := &net.Dialer{
		Timeout:   timeout,
		KeepAlive: 30 * time.Second,
	}

	var transport http.RoundTripper
	proxyURL = strings.TrimSpace(proxyURL)
	if proxyURL != "" {
		parsed, err := url.Parse(proxyURL)
		if err != nil {
			return nil, fmt.Errorf("invalid proxy url: %w", err)
		}
		scheme := strings.ToLower(parsed.Scheme)
		switch scheme {
		case "http", "https":
			plainTr := newBaseSafeTransport(timeout)
			plainTr.Proxy = http.ProxyURL(parsed)
			plainTr.DialContext = dialer.DialContext
			if proxyRootCAs != nil {
				plainTr.TLSClientConfig = &tls.Config{RootCAs: proxyRootCAs}
			}

			tunnelTr := newBaseSafeTransport(timeout)
			if insecureSkipVerify {
				tunnelTr.TLSClientConfig = &tls.Config{InsecureSkipVerify: true}
			}
			tunnelTr.DialContext = func(ctx context.Context, _ string, addr string) (net.Conn, error) {
				if allowPrivate {
					return dialHTTPProxyConnect(ctx, dialer, parsed, addr)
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
					conn, err := dialHTTPProxyConnect(ctx, dialer, parsed, net.JoinHostPort(ip.String(), port))
					if err == nil {
						return conn, nil
					}
					lastErr = err
				}
				return nil, lastErr
			}

			transport = &httpProxyRoundTripper{
				plainTr:      plainTr,
				tunnelTr:     tunnelTr,
				allowPrivate: allowPrivate,
			}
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
			tr := newBaseSafeTransport(timeout)
			if insecureSkipVerify {
				tr.TLSClientConfig = &tls.Config{InsecureSkipVerify: true}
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
		tr := newBaseSafeTransport(timeout)
		if insecureSkipVerify {
			tr.TLSClientConfig = &tls.Config{InsecureSkipVerify: true}
		}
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
		transport = tr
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
