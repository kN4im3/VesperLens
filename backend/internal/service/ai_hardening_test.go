package service

import (
	"testing"
	"time"
)

func TestUserRateLimiterSlidingWindow(t *testing.T) {
	l := newUserRateLimiter(3, time.Minute)
	base := time.Now()
	for i := 0; i < 3; i++ {
		if !l.allow(1, base.Add(time.Duration(i)*time.Second)) {
			t.Fatalf("request %d should be allowed", i)
		}
	}
	if l.allow(1, base.Add(10*time.Second)) {
		t.Fatal("4th request inside the window must be rejected")
	}
	if !l.allow(2, base.Add(10*time.Second)) {
		t.Fatal("another user must have an independent budget")
	}
	if !l.allow(1, base.Add(61*time.Second)) {
		t.Fatal("budget must recover after the window slides")
	}
}

func TestSameLLMBaseURL(t *testing.T) {
	cases := []struct {
		a, b string
		want bool
	}{
		{"https://api.openai.com/v1", "https://api.openai.com/v1/", true},
		{"https://API.openai.com/v1", "https://api.openai.com/v1", true},
		{"https://api.openai.com/v1", "https://evil.example.com/v1", false},
		{"https://api.openai.com/v1", "https://api.openai.com/v2", false},
		{"https://gw.example.com/TenantA/v1", "https://gw.example.com/tenanta/v1", false},
		{"https://gw.example.com/v1?Key=A", "https://gw.example.com/v1?key=A", false},
		{"https://gw.example.com:8443/v1", "https://gw.example.com/v1", false},
		{"http://gw.example.com/v1", "https://gw.example.com/v1", false},
	}
	for _, c := range cases {
		if got := sameLLMBaseURL(c.a, c.b); got != c.want {
			t.Errorf("sameLLMBaseURL(%q,%q)=%v want %v", c.a, c.b, got, c.want)
		}
	}
}

func TestValidateLLMBaseURLRejectsQueryFragmentAndUserinfo(t *testing.T) {
	t.Setenv("VESPERLENS_ALLOW_PRIVATE_LLM", "")
	t.Setenv("CYBERLENS_ALLOW_PRIVATE_LLM", "")
	bad := []string{
		"https://gw.example.com/v1#other",
		"https://gw.example.com/v1?x=1",
		"https://gw.example.com/v1?",
		"https://gw.example.com/v1#",
		"https://user:pass@gw.example.com/v1",
	}
	for _, raw := range bad {
		if _, err := validateLLMBaseURL(raw); err == nil {
			t.Errorf("validateLLMBaseURL(%q) should be rejected", raw)
		}
	}
	got, err := validateLLMBaseURL(" https://api.openai.com/v1/ ")
	if err != nil || got != "https://api.openai.com/v1" {
		t.Errorf("valid URL rejected or not normalized: %q %v", got, err)
	}
}
