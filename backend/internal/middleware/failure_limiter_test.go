package middleware

import (
	"context"
	"testing"
	"time"
)

type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time          { return c.t }
func (c *fakeClock) advance(d time.Duration) { c.t = c.t.Add(d) }

func newTestLimiter(limit int, window time.Duration, maxKeys int) (*FailureLimiter, *fakeClock) {
	clk := &fakeClock{t: time.Unix(1_700_000_000, 0)}
	f := NewFailureLimiter(nil, limit, window, maxKeys)
	f.now = clk.now
	return f, clk
}

func TestFailureLimiterBlocksAtLimitAndRecoversWithTheWindow(t *testing.T) {
	f, clk := newTestLimiter(3, time.Minute, 100)
	for i := 0; i < 3; i++ {
		if _, blocked := f.Blocked("1.1.1.1"); blocked {
			t.Fatalf("blocked after only %d failures", i)
		}
		f.Record("1.1.1.1")
		clk.advance(10 * time.Second)
	}
	retry, blocked := f.Blocked("1.1.1.1")
	if !blocked {
		t.Fatal("3 failures within the window must block")
	}
	// the oldest failure was 30s ago, so it leaves the window in 30s
	if retry != 30*time.Second {
		t.Fatalf("retry-after should be when the oldest failure expires, got %v", retry)
	}
	if _, blocked := f.Blocked("2.2.2.2"); blocked {
		t.Fatal("another key must be unaffected")
	}

	// Asking while blocked must not extend the block (only Record adds failures).
	for i := 0; i < 20; i++ {
		f.Blocked("1.1.1.1")
	}
	clk.advance(31 * time.Second)
	if _, blocked := f.Blocked("1.1.1.1"); blocked {
		t.Fatal("must recover once the oldest failure is outside the window")
	}
}

func TestFailureLimiterIsASlidingWindowNotAFixedReset(t *testing.T) {
	f, clk := newTestLimiter(2, time.Minute, 100)
	f.Record("k")
	clk.advance(50 * time.Second)
	f.Record("k") // blocked now: 2 within 60s
	clk.advance(15 * time.Second)
	// first failure (65s old) is out, only one remains
	if _, blocked := f.Blocked("k"); blocked {
		t.Fatal("old failures must age out individually")
	}
	f.Record("k")
	if _, blocked := f.Blocked("k"); !blocked {
		t.Fatal("two failures inside the window must block again")
	}
}

func TestFailureLimiterMemoryIsBounded(t *testing.T) {
	f, clk := newTestLimiter(5, time.Minute, 3)
	for _, k := range []string{"a", "b", "c", "d", "e"} {
		f.Record(k)
	}
	if len(f.hits) != 3 {
		t.Fatalf("table must stay at maxKeys while entries are live, got %d", len(f.hits))
	}
	// Existing keys keep counting even when the table is full.
	for i := 0; i < 5; i++ {
		f.Record("a")
	}
	if _, blocked := f.Blocked("a"); !blocked {
		t.Fatal("a tracked key must still be limited when the table is full")
	}
	// Once entries expire there is room again for new keys.
	clk.advance(2 * time.Minute)
	f.Record("z")
	if len(f.hits) != 1 {
		t.Fatalf("expired entries must be swept to make room, got %d keys", len(f.hits))
	}
}

func TestFailureLimiterBackgroundSweepStopsWithContext(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	f := NewFailureLimiter(ctx, 1, 20*time.Millisecond, 10)
	f.Record("x")
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		f.mu.Lock()
		n := len(f.hits)
		f.mu.Unlock()
		if n == 0 {
			cancel()
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	t.Fatal("stale keys were never swept")
}

// Record must prune on its own: a caller that never asks Blocked (or asks rarely) must not make one key's history grow
// without bound.
func TestFailureLimiterRecordPrunesWithoutBlockedCalls(t *testing.T) {
	f, clk := newTestLimiter(1000, time.Minute, 10)
	for i := 0; i < 500; i++ {
		f.Record("k")
		clk.advance(10 * time.Second)
	}
	if n := len(f.hits["k"]); n > 7 { // one minute of history at 10s spacing
		t.Fatalf("history must only keep the current window, holds %d stamps", n)
	}
}
