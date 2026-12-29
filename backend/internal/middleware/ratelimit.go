package middleware

import (
	"context"
	"math"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

// NewIPRateLimiter enforces a per-IP sliding-window request limit and cleans up stale buckets when ctx is active.
func NewIPRateLimiter(ctx context.Context, limit int, window time.Duration) gin.HandlerFunc {
	return NewKeyedRateLimiter(ctx, limit, window, func(c *gin.Context) string {
		if ip := c.ClientIP(); ip != "" {
			return ip
		}
		return "unknown"
	})
}

// NewAPITokenRateLimiter limits requests made with personal access tokens, per token. Requests
// authenticated any other way are not counted (they have their own limits).
func NewAPITokenRateLimiter(ctx context.Context, limit int, window time.Duration) gin.HandlerFunc {
	return NewKeyedRateLimiter(ctx, limit, window, func(c *gin.Context) string {
		if t := CurrentAPIToken(c); t != nil {
			return "token:" + strconv.FormatUint(uint64(t.ID), 10)
		}
		return ""
	})
}

// NewKeyedRateLimiter enforces a sliding-window limit per key. A handler returning an empty key is not limited.
func NewKeyedRateLimiter(ctx context.Context, limit int, window time.Duration, keyFn func(*gin.Context) string) gin.HandlerFunc {
	if limit <= 0 {
		limit = 10
	}
	if window <= 0 {
		window = time.Minute
	}

	var (
		mu      sync.Mutex
		buckets = make(map[string][]time.Time)
	)

	if ctx != nil {
		go func() {
			ticker := time.NewTicker(5 * time.Minute)
			defer ticker.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					cutoff := time.Now().Add(-window)
					mu.Lock()
					for ip, stamps := range buckets {
						valid := stamps[:0]
						for _, ts := range stamps {
							if ts.After(cutoff) {
								valid = append(valid, ts)
							}
						}
						if len(valid) == 0 {
							delete(buckets, ip)
						} else {
							buckets[ip] = valid
						}
					}
					mu.Unlock()
				}
			}
		}()
	}

	return func(c *gin.Context) {
		ip := keyFn(c)
		if ip == "" {
			c.Next()
			return
		}
		now := time.Now()
		cutoff := now.Add(-window)

		mu.Lock()
		stamps := buckets[ip]
		valid := stamps[:0]
		for _, ts := range stamps {
			if ts.After(cutoff) {
				valid = append(valid, ts)
			}
		}
		if len(valid) >= limit {
			buckets[ip] = valid
			retryAfterSec := int(math.Ceil(valid[0].Add(window).Sub(now).Seconds()))
			if retryAfterSec < 1 {
				retryAfterSec = 1
			}
			mu.Unlock()

			c.Header("Retry-After", strconv.Itoa(retryAfterSec))
			c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
				"code":    429,
				"message": "请求过于频繁，请稍后再试",
			})
			return
		}
		buckets[ip] = append(valid, now)
		mu.Unlock()

		c.Next()
	}
}
