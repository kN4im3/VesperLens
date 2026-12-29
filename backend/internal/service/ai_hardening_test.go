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
