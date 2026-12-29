package service

import (
	"errors"
	"sync"
	"time"
)

// ErrAIRateLimited is returned when a user exceeds the AI chat request budget.
var ErrAIRateLimited = errors.New("AI 助手请求过于频繁，请稍后再试")

// userRateLimiter is a per-user sliding-window limiter. Each AI chat can fan out into several
// LLM calls and engine searches, so it is bounded to keep prompt-injected or runaway usage cheap.
type userRateLimiter struct {
	mu      sync.Mutex
	limit   int
	window  time.Duration
	buckets map[uint][]time.Time
}

func newUserRateLimiter(limit int, window time.Duration) *userRateLimiter {
	return &userRateLimiter{limit: limit, window: window, buckets: make(map[uint][]time.Time)}
}

func (l *userRateLimiter) allow(userID uint, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	cutoff := now.Add(-l.window)
	stamps := l.buckets[userID]
	valid := stamps[:0]
	for _, ts := range stamps {
		if ts.After(cutoff) {
			valid = append(valid, ts)
		}
	}
	if len(valid) >= l.limit {
		l.buckets[userID] = valid
		return false
	}
	l.buckets[userID] = append(valid, now)
	// Opportunistically drop idle users so the map cannot grow without bound.
	if len(l.buckets) > 1024 {
		for id, st := range l.buckets {
			if id != userID && (len(st) == 0 || !st[len(st)-1].After(cutoff)) {
				delete(l.buckets, id)
			}
		}
	}
	return true
}

var aiChatLimiter = newUserRateLimiter(aiChatRateLimit, aiChatRateWindow)
