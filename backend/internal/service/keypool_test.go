package service

import (
	"errors"
	"testing"
	"time"

	"vesperlens/internal/provider"
)

func TestClassifyKeyError(t *testing.T) {
	if st, d := classifyKeyError(errors.New("HTTP 429 too many requests")); st != keyStatusCooldown || d <= 0 {
		t.Fatalf("expected cooldown for 429, got (%s, %v)", st, d)
	}
	if st, d := classifyKeyError(errors.New("积分不足，请充值")); st != keyStatusExhausted || d <= 0 {
		t.Fatalf("expected exhausted for quota error, got (%s, %v)", st, d)
	}
	if st, d := classifyKeyError(errors.New("HTTP 401 unauthorized")); st != keyStatusInvalid || d <= 0 {
		t.Fatalf("expected invalid for 401, got (%s, %v)", st, d)
	}
	if st, d := classifyKeyError(errors.New("context deadline exceeded")); st != keyStatusHealthy || d != 0 {
		t.Fatalf("transient network timeout should not mark key unhealthy, got (%s, %v)", st, d)
	}
}

func TestOrderPoolByHealthAndRecovery(t *testing.T) {
	svc := NewProviderService(nil, nil, nil)
	pool := []provider.RuntimeConfig{
		{APIKey: "key-1"},
		{APIKey: "key-2"},
		{APIKey: "key-3"},
	}

	svc.recordKeyError("quake", "key-1", errors.New("HTTP 429 rate limit"))
	ordered := svc.orderPoolByHealth("quake", pool)
	if ordered[0].APIKey != "key-2" || ordered[1].APIKey != "key-3" || ordered[2].APIKey != "key-1" {
		t.Fatalf("expected cooling key-1 to be deprioritized to tail, got %+v", ordered)
	}

	// Recover key-1 -> returns to original order
	svc.markKeyHealthy("quake", "key-1")
	recovered := svc.orderPoolByHealth("quake", pool)
	if recovered[0].APIKey != "key-1" {
		t.Fatalf("expected recovered key-1 first, got %+v", recovered)
	}

	// Clear entire provider health removes cooling entries
	svc.recordKeyError("quake", "key-2", errors.New("HTTP 401 unauthorized"))
	svc.clearProviderHealth("quake")
	afterClear := svc.orderPoolByHealth("quake", pool)
	if afterClear[1].APIKey != "key-2" {
		t.Fatalf("expected key-2 healthy after clearProviderHealth, got %+v", afterClear)
	}

	// Expired cooldown recovers lazily
	fp := keyFingerprint("quake", "key-3")
	svc.keyHealthMu.Lock()
	svc.keyHealth[fp] = keyHealthState{
		Status:        keyStatusCooldown,
		CooldownUntil: time.Now().Add(-time.Second),
	}
	svc.keyHealthMu.Unlock()
	if svc.isKeyCooling("quake", "key-3", time.Now()) {
		t.Fatal("expected expired cooldown to be cleared lazily")
	}
}

func TestValidatePasswordBounds(t *testing.T) {
	if err := ValidatePassword("short"); err == nil {
		t.Fatal("expected short password to fail")
	}
	long := string(make([]byte, 73))
	if err := ValidatePassword(long); err == nil {
		t.Fatal("expected >72 byte password to fail")
	}
	if err := ValidatePassword("ValidPass@2026"); err != nil {
		t.Fatalf("expected valid password to pass, got %v", err)
	}
}
