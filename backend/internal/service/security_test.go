package service

import (
	"net/netip"
	"strings"
	"testing"

	"cyberlens/internal/provider"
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
	t.Setenv("CYBERLENS_ALLOW_PRIVATE_WEBHOOKS", "")
	if err := ValidateWebhookURL("http://192.168.1.50:8080/hook"); err == nil {
		t.Fatal("expected private webhook URL to be rejected by default")
	}
	if err := ValidateWebhookURL("https://open.feishu.cn/open-apis/bot/v2/hook/abc"); err != nil {
		t.Fatalf("expected public webhook URL to be allowed, got %v", err)
	}

	t.Setenv("CYBERLENS_ALLOW_PRIVATE_WEBHOOKS", "true")
	if err := ValidateWebhookURL("http://192.168.1.50:8080/hook"); err != nil {
		t.Fatalf("expected private webhook URL to be allowed when env enabled, got %v", err)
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
