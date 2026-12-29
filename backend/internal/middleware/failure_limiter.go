package middleware

import (
	"context"
	"sync"
	"time"
)

// FailureLimiter counts failed credential attempts per key (the client IP) in a sliding window and reports when a
// key has used up its budget. Unlike NewKeyedRateLimiter it counts only failures, so legitimate traffic is never
// throttled by it; it exists to cap blind guessing of API tokens and the database lookups that guessing causes.
//
// Memory is bounded: at most maxKeys distinct keys are tracked. When the table is full of live entries a new key is
// simply not recorded (the limiter fails open for it) rather than growing without limit or evicting someone else.
type FailureLimiter struct {
	mu      sync.Mutex
	limit   int
	window  time.Duration
	maxKeys int
	now     func() time.Time
	hits    map[string][]time.Time
}

// NewFailureLimiter allows limit failures per key within window. Stale keys are swept in the background while ctx is live.
func NewFailureLimiter(ctx context.Context, limit int, window time.Duration, maxKeys int) *FailureLimiter {
	if limit <= 0 {
		limit = 30
	}
	if window <= 0 {
		window = time.Minute
	}
	if maxKeys <= 0 {
		maxKeys = 50000
	}
	f := &FailureLimiter{limit: limit, window: window, maxKeys: maxKeys, now: time.Now, hits: make(map[string][]time.Time)}
	if ctx != nil {
		go func() {
			ticker := time.NewTicker(window)
			defer ticker.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					f.mu.Lock()
					f.sweepLocked(f.now())
					f.mu.Unlock()
				}
			}
		}()
	}
	return f
}

func (f *FailureLimiter) liveLocked(key string, now time.Time) []time.Time {
	cutoff := now.Add(-f.window)
	stamps := f.hits[key]
	valid := stamps[:0]
	for _, ts := range stamps {
		if ts.After(cutoff) {
			valid = append(valid, ts)
		}
	}
	if len(valid) == 0 {
		delete(f.hits, key)
		return nil
	}
	f.hits[key] = valid
	return valid
}

func (f *FailureLimiter) sweepLocked(now time.Time) {
	for key := range f.hits {
		f.liveLocked(key, now)
	}
}

// Blocked reports whether key has already failed limit times within the window, and how long until the oldest
// failure leaves the window (when one more attempt becomes possible). Blocked attempts are not recorded, so a
// blocked key recovers on schedule instead of being kept out by its own retries.
func (f *FailureLimiter) Blocked(key string) (time.Duration, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	now := f.now()
	valid := f.liveLocked(key, now)
	if len(valid) < f.limit {
		return 0, false
	}
	retry := valid[0].Add(f.window).Sub(now)
	if retry < time.Second {
		retry = time.Second
	}
	return retry, true
}

// Record notes one failed attempt for key.
func (f *FailureLimiter) Record(key string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	now := f.now()
	if _, tracked := f.hits[key]; !tracked && len(f.hits) >= f.maxKeys {
		f.sweepLocked(now)
		if len(f.hits) >= f.maxKeys {
			return
		}
	}
	f.hits[key] = append(f.liveLocked(key, now), now)
}
