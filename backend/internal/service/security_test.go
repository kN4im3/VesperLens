package service

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"net/netip"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"vesperlens/internal/provider"
)

func TestIsRestrictedIP(t *testing.T) {
	restricted := []string{
		"127.0.0.1",
		"127.10.20.30",
		"::1",
		"::ffff:127.0.0.1",
		"10.0.0.1",
		"172.16.0.1",
		"192.168.1.100",
		"fc00::1",
		"fd12:3456:789a::1",
		"169.254.169.254",
		"fe80::1",
		"100.64.0.1",
		"100.100.100.200",
		"0.0.0.0",
		"224.0.0.1",
	}
	for _, s := range restricted {
		addr, err := netip.ParseAddr(s)
		if err != nil {
			t.Fatalf("ParseAddr(%q) failed: %v", s, err)
		}
		if !IsRestrictedIP(addr) {
			t.Errorf("expected %s to be restricted", s)
		}
	}

	allowed := []string{
		"1.1.1.1",
		"8.8.8.8",
		"93.184.216.34",
		"2606:4700:4700::1111",
	}
	for _, s := range allowed {
		addr, err := netip.ParseAddr(s)
		if err != nil {
			t.Fatalf("ParseAddr(%q) failed: %v", s, err)
		}
		if IsRestrictedIP(addr) {
			t.Errorf("expected %s to be allowed", s)
		}
	}
}

func TestValidateExternalURL(t *testing.T) {
	blocked := []string{
		"",
		"file:///etc/passwd",
		"gopher://1.1.1.1:70/_",
		"ftp://example.com/file",
		"http://localhost/admin",
		"https://sub.localhost/test",
		"http://service.internal/metrics",
		"http://printer.local/",
		"http://127.0.0.1:8088/api/v1/health",
		"http://169.254.169.254/latest/meta-data/",
		"http://[::1]:8088/",
		"http://[::ffff:127.0.0.1]/",
		"http://10.0.0.5/favicon.ico",
		"http://192.168.1.1/favicon.ico",
		"http://100.100.100.200/latest/meta-data/",
	}
	for _, u := range blocked {
		if _, err := ValidateExternalURL(u, false); err == nil {
			t.Errorf("expected ValidateExternalURL(%q, false) to fail", u)
		}
	}

	allowed := []string{
		"https://example.com/favicon.ico",
		"http://1.1.1.1/favicon.ico",
		"https://[2606:4700:4700::1111]/favicon.ico",
	}
	for _, u := range allowed {
		if _, err := ValidateExternalURL(u, false); err != nil {
			t.Errorf("expected ValidateExternalURL(%q, false) to succeed, got %v", u, err)
		}
	}
}

func TestValidateWebhookURL(t *testing.T) {
	t.Setenv("VESPERLENS_ALLOW_PRIVATE_WEBHOOKS", "")
	t.Setenv("CYBERLENS_ALLOW_PRIVATE_WEBHOOKS", "")
	if err := ValidateWebhookURL("http://192.168.1.50:8080/hook"); err == nil {
		t.Fatal("expected private webhook URL to be rejected by default")
	}
	if err := ValidateWebhookURL("https://open.feishu.cn/open-apis/bot/v2/hook/abc"); err != nil {
		t.Fatalf("expected public webhook URL to be allowed, got %v", err)
	}

	t.Setenv("VESPERLENS_ALLOW_PRIVATE_WEBHOOKS", "true")
	if err := ValidateWebhookURL("http://192.168.1.50:8080/hook"); err != nil {
		t.Fatalf("expected private webhook URL to be allowed when env enabled, got %v", err)
	}
	t.Setenv("VESPERLENS_ALLOW_PRIVATE_WEBHOOKS", "")
	t.Setenv("CYBERLENS_ALLOW_PRIVATE_WEBHOOKS", "true")
	if err := ValidateWebhookURL("http://192.168.1.50:8080/hook"); err != nil {
		t.Fatalf("expected private webhook URL to be allowed via legacy env fallback, got %v", err)
	}
	if err := ValidateWebhookURL("file:///etc/passwd"); err == nil {
		t.Fatal("expected non-http scheme to still be rejected even with private webhooks allowed")
	}
}

func TestSanitizeSpreadsheetCellAndCSVExport(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"", ""},
		{"normal-title", "normal-title"},
		{"=cmd|'/C calc'!A0", "'=cmd|'/C calc'!A0"},
		{"  =1+1", "'  =1+1"},
		{"+1+1", "'+1+1"},
		{"-2+3", "'-2+3"},
		{"@SUM(A1:A2)", "'@SUM(A1:A2)"},
		{"\tcmd", "'\tcmd"},
		{"\rcmd", "'\rcmd"},
	}
	for _, tc := range cases {
		if got := SanitizeSpreadsheetCell(tc.in); got != tc.want {
			t.Errorf("SanitizeSpreadsheetCell(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}

	data, _, _, err := ExportAssets([]provider.Asset{
		{
			IP:     "1.2.3.4",
			Port:   80,
			Domain: "example.com",
			Title:  "=HYPERLINK(\"http://evil\",\"Click\")",
			Org:    "+MaliciousOrg",
		},
	}, "csv")
	if err != nil {
		t.Fatalf("ExportAssets csv failed: %v", err)
	}
	csvStr := string(data)
	if !strings.Contains(csvStr, "'=HYPERLINK") {
		t.Fatalf("expected formula-prefixed title to be neutralized in CSV output: %s", csvStr)
	}
	if !strings.Contains(csvStr, "'+MaliciousOrg") {
		t.Fatalf("expected '+' prefixed org to be neutralized in CSV output: %s", csvStr)
	}
}

func TestNewSafeHTTPClientProxyAndGuards(t *testing.T) {
	origLookup := lookupNetIP
	t.Cleanup(func() { lookupNetIP = origLookup })
	lookupNetIP = func(_ context.Context, _ string, host string) ([]netip.Addr, error) {
		switch host {
		case "public.example.com":
			return []netip.Addr{netip.MustParseAddr("93.184.216.34")}, nil
		case "rebind.example.com":
			return []netip.Addr{
				netip.MustParseAddr("93.184.216.34"),
				netip.MustParseAddr("10.0.0.5"),
			}, nil
		case "internal-only.corp":
			return nil, errors.New("no such host")
		default:
			return nil, errors.New("unexpected dns lookup")
		}
	}

	type recordedReq struct {
		method  string
		host    string
		urlHost string
		path    string
	}
	var mu sync.Mutex
	var recorded []recordedReq
	var wroteHosts []string
	var proxyHits atomic.Int32
	var sawCloseHeader atomic.Bool

	proxySrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		proxyHits.Add(1)
		if strings.EqualFold(r.Header.Get("Connection"), "close") || r.Close {
			sawCloseHeader.Store(true)
		}
		mu.Lock()
		recorded = append(recorded, recordedReq{
			method:  r.Method,
			host:    r.Host,
			urlHost: r.URL.Host,
			path:    r.URL.Path,
		})
		mu.Unlock()

		if r.Method == http.MethodConnect {
			http.Error(w, "connect probe captured", http.StatusBadGateway)
			return
		}
		if r.URL.Path == "/redirect" {
			http.Redirect(w, r, "/next", http.StatusFound)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("proxied-ok"))
	}))
	defer proxySrv.Close()

	client, err := NewSafeHTTPClient(5*time.Second, true, false, proxySrv.URL)
	if err != nil {
		t.Fatalf("NewSafeHTTPClient failed: %v", err)
	}
	defer client.CloseIdleConnections()

	// 1. Fail-closed on unresolvable hostnames and hostnames returning private IPs.
	blockedTargets := []string{
		"http://internal-only.corp/secret",
		"http://rebind.example.com/admin",
		"http://127.0.0.1/secret",
		"http://169.254.169.254/latest/meta-data/",
		"http://localhost/admin",
	}
	for _, target := range blockedTargets {
		if _, err := client.Get(target); err == nil {
			t.Errorf("expected proxied request to %q to be blocked", target)
		}
	}
	if proxyHits.Load() != 0 {
		t.Fatalf("expected blocked targets not to hit proxy, proxyHits=%d", proxyHits.Load())
	}

	// 2. Public domain should traverse proxy pinned to resolved IP while preserving Host header.
	traceCtx := httptrace.WithClientTrace(context.Background(), &httptrace.ClientTrace{
		WroteHeaderField: func(key string, value []string) {
			if strings.EqualFold(key, "Host") && len(value) > 0 {
				mu.Lock()
				wroteHosts = append(wroteHosts, value[0])
				mu.Unlock()
			}
		},
	})
	reqPublic, _ := http.NewRequestWithContext(traceCtx, http.MethodGet, "http://public.example.com/favicon.ico", nil)
	resp, err := client.Do(reqPublic)
	if err != nil {
		t.Fatalf("expected proxied public domain request to succeed, got %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if string(body) != "proxied-ok" {
		t.Fatalf("unexpected body %q", string(body))
	}
	if !sawCloseHeader.Load() {
		t.Fatal("expected DisableKeepAlives=true to send Connection: close")
	}

	// 3. Relative redirect should preserve original hostname & Host header and re-pin IP.
	reqRedir, _ := http.NewRequestWithContext(traceCtx, http.MethodGet, "http://public.example.com/redirect", nil)
	respRedir, err := client.Do(reqRedir)
	if err != nil {
		t.Fatalf("expected proxied relative redirect to succeed, got %v", err)
	}
	_ = respRedir.Body.Close()

	// 4. HTTPS CONNECT request must target the pinned public IP:443 rather than raw hostname.
	_, _ = client.Get("https://public.example.com/favicon.ico")

	mu.Lock()
	defer mu.Unlock()
	if len(recorded) != 4 {
		t.Fatalf("expected 4 proxy requests (get, redir1, redir2, connect), got %d: %+v", len(recorded), recorded)
	}
	for i := 0; i < 3; i++ {
		if recorded[i].urlHost != "93.184.216.34:80" {
			t.Fatalf("request %d mismatch: got %+v", i, recorded[i])
		}
	}
	if len(wroteHosts) != 3 {
		t.Fatalf("expected 3 traced wire Host headers, got %v", wroteHosts)
	}
	for i, h := range wroteHosts {
		if h != "public.example.com" {
			t.Fatalf("wire Host header %d = %q, want public.example.com", i, h)
		}
	}
	if recorded[2].path != "/next" {
		t.Fatalf("expected relative redirect to /next, got %+v", recorded[2])
	}
	if recorded[3].method != http.MethodConnect || recorded[3].host != "93.184.216.34:443" {
		t.Fatalf("expected CONNECT pinned to 93.184.216.34:443, got %+v", recorded[3])
	}

	if _, err := NewSafeHTTPClient(5*time.Second, false, false, "ftp://127.0.0.1:21"); err == nil {
		t.Fatal("expected unsupported proxy scheme to return error")
	}
	s5Client, err := NewSafeHTTPClient(5*time.Second, false, false, "socks5://127.0.0.1:1080")
	if err != nil {
		t.Fatalf("expected socks5 proxy client creation to succeed, got %v", err)
	}
	s5Client.CloseIdleConnections()
}

func TestNewSafeHTTPClientHTTPSProxyTLSAndSNISeparation(t *testing.T) {
	origLookup := lookupNetIP
	origProxyCAs := proxyRootCAs
	t.Cleanup(func() {
		lookupNetIP = origLookup
		proxyRootCAs = origProxyCAs
	})

	lookupNetIP = func(_ context.Context, _ string, host string) ([]netip.Addr, error) {
		switch host {
		case "public.example.com":
			return []netip.Addr{netip.MustParseAddr("93.184.216.34")}, nil
		case "internal-only.corp":
			return nil, errors.New("no such host")
		default:
			return nil, errors.New("unexpected dns lookup")
		}
	}

	// Dummy TLS server purely to borrow a distinct self-signed certificate for the tunnel destination.
	dummyTarget := httptest.NewUnstartedServer(nil)
	dummyTarget.StartTLS()
	defer dummyTarget.Close()

	var mu sync.Mutex
	var connectHost string
	var capturedSNI string
	var innerHost string
	var innerPath string

	httpsProxy := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodConnect {
			http.Error(w, "expected CONNECT", http.StatusMethodNotAllowed)
			return
		}
		mu.Lock()
		connectHost = r.Host
		mu.Unlock()

		hj, ok := w.(http.Hijacker)
		if !ok {
			http.Error(w, "hijack unsupported", http.StatusInternalServerError)
			return
		}
		conn, _, err := hj.Hijack()
		if err != nil {
			return
		}
		defer conn.Close()

		if _, err := io.WriteString(conn, "HTTP/1.1 200 Connection Established\r\n\r\n"); err != nil {
			return
		}

		tlsConn := tls.Server(conn, &tls.Config{
			Certificates: dummyTarget.TLS.Certificates,
			GetConfigForClient: func(chi *tls.ClientHelloInfo) (*tls.Config, error) {
				mu.Lock()
				capturedSNI = chi.ServerName
				mu.Unlock()
				return nil, nil
			},
		})
		defer tlsConn.Close()
		if err := tlsConn.Handshake(); err != nil {
			return
		}

		innerReq, err := http.ReadRequest(bufio.NewReader(tlsConn))
		if err != nil {
			return
		}
		_ = innerReq.Body.Close()

		mu.Lock()
		innerHost = innerReq.Host
		innerPath = innerReq.URL.Path
		mu.Unlock()

		const payload = "https-via-https-proxy-ok"
		resp := &http.Response{
			StatusCode:    http.StatusOK,
			Status:        "200 OK",
			ProtoMajor:    1,
			ProtoMinor:    1,
			Header:        http.Header{"Connection": {"close"}},
			Body:          io.NopCloser(strings.NewReader(payload)),
			ContentLength: int64(len(payload)),
		}
		_ = resp.Write(tlsConn)
	}))
	defer httpsProxy.Close()

	pool := x509.NewCertPool()
	pool.AddCert(httpsProxy.Certificate())
	proxyRootCAs = pool

	client, err := NewSafeHTTPClient(5*time.Second, true, false, httpsProxy.URL)
	if err != nil {
		t.Fatalf("NewSafeHTTPClient failed: %v", err)
	}
	defer client.CloseIdleConnections()

	// Unresolvable host must fail closed before contacting the HTTPS proxy.
	if _, err := client.Get("https://internal-only.corp/secret"); err == nil {
		t.Fatal("expected unresolvable target through HTTPS proxy to be blocked")
	}

	// Destination request: proxy cert is verified against proxy host (127.0.0.1),
	// CONNECT is pinned to 93.184.216.34:443, and inner TLS uses destination SNI & Host.
	resp, err := client.Get("https://public.example.com/favicon.ico")
	if err != nil {
		t.Fatalf("expected HTTPS request through HTTPS proxy to succeed, got %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if string(body) != "https-via-https-proxy-ok" {
		t.Fatalf("unexpected body %q", string(body))
	}

	mu.Lock()
	defer mu.Unlock()
	if connectHost != "93.184.216.34:443" {
		t.Fatalf("expected CONNECT target 93.184.216.34:443, got %q", connectHost)
	}
	if capturedSNI != "public.example.com" {
		t.Fatalf("expected destination TLS SNI public.example.com, got %q", capturedSNI)
	}
	if innerHost != "public.example.com" || innerPath != "/favicon.ico" {
		t.Fatalf("unexpected inner request host=%q path=%q", innerHost, innerPath)
	}
}
