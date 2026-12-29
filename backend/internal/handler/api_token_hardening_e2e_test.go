package handler

import (
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"vesperlens/internal/model"
)

// doFrom is e.do with a chosen client address, for the per-IP limits.
func (e *tokenEnv) doFrom(ip, method, path, bearer string) resp {
	e.t.Helper()
	req := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(""))
	req.RemoteAddr = ip + ":40000"
	req.Header.Set("Authorization", "Bearer "+bearer)
	w := httptest.NewRecorder()
	e.r.ServeHTTP(w, req)
	return resp{code: w.Code, raw: w.Body.String(), body: nil}
}

func (e *tokenEnv) retryAfter(ip, bearer string) string {
	req := httptest.NewRequest("GET", "/api/v1/auth/me", nil)
	req.RemoteAddr = ip + ":40000"
	req.Header.Set("Authorization", "Bearer "+bearer)
	w := httptest.NewRecorder()
	e.r.ServeHTTP(w, req)
	return w.Header().Get("Retry-After")
}

func (e *tokenEnv) auditCount(action string) int64 {
	var n int64
	e.db.Model(&model.AuditLog{}).Where("action = ?", action).Count(&n)
	return n
}

// End to end: after the owner changes their password the old API token is dead on the very next request, the new
// browser session works, and a token minted with the new password works.
func TestChangingPasswordKillsAPITokensEndToEnd(t *testing.T) {
	e := newTokenEnv(t)
	e.user("gia", model.RoleAnalyst)
	tok, _ := e.mint("gia", false)
	if r := e.do("GET", "/auth/me", tok, nil); r.code != 200 {
		t.Fatalf("token should work before the change: %d", r.code)
	}

	newPw := "Gia-Brand-New-Pw-9"
	res := e.do("POST", "/auth/password", e.jwtFor["gia"], map[string]any{"old_password": e.pw["gia"], "new_password": newPw})
	if res.code != 200 {
		t.Fatalf("change password: %d %s", res.code, res.raw)
	}
	if r := e.do("GET", "/auth/me", tok, nil); r.code != 401 {
		t.Fatalf("the old API token must be revoked by a password change, got %d", r.code)
	}
	newJWT, _ := res.data()["token"].(string)
	if r := e.do("GET", "/auth/me", newJWT, nil); r.code != 200 {
		t.Fatalf("the session returned by the change must keep working: %d", r.code)
	}
	mint := e.do("POST", "/auth/tokens", newJWT, map[string]any{"name": "again", "password": newPw})
	if mint.code != 200 {
		t.Fatalf("minting with the new password: %d %s", mint.code, mint.raw)
	}
	fresh, _ := mint.data()["token"].(string)
	if r := e.do("GET", "/auth/me", fresh, nil); r.code != 200 {
		t.Fatalf("a token created after the change must work: %d", r.code)
	}
}

// A stolen browser session cannot grind through passwords via token creation or the change-password prompt: the
// lock engages after five wrong guesses, answers 429 (not 400) and is audited, and the legitimate password is
// then refused too until the lock expires.
func TestReauthGuessingLocksAndIsReportedAs429(t *testing.T) {
	for name, attempt := range map[string]func(e *tokenEnv, user, pw string) resp{
		"create token": func(e *tokenEnv, user, pw string) resp {
			return e.do("POST", "/auth/tokens", e.jwtFor[user], map[string]any{"name": "x", "password": pw})
		},
		"change password": func(e *tokenEnv, user, pw string) resp {
			return e.do("POST", "/auth/password", e.jwtFor[user], map[string]any{"old_password": pw, "new_password": "Totally-New-Pw-77"})
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := newTokenEnv(t)
			e.user("hal", model.RoleAnalyst)
			for i := 0; i < 5; i++ {
				if r := attempt(e, "hal", "wrong-password-x"); r.code != 400 {
					t.Fatalf("guess %d: wrong password is a 400, got %d %s", i+1, r.code, r.raw)
				}
			}
			r := attempt(e, "hal", e.pw["hal"])
			if r.code != 429 || !strings.Contains(r.raw, "临时锁定") {
				t.Fatalf("locked account must answer 429 even for the right password: %d %s", r.code, r.raw)
			}
			if n := e.auditCount("auth.reauth.locked"); n != 1 {
				t.Fatalf("a refused attempt under lock must be audited, got %d entries", n)
			}
			var active int64
			e.db.Model(&model.APIToken{}).Count(&active)
			if active != 0 {
				t.Fatalf("no token may be created while locked, %d exist", active)
			}
		})
	}
}

// Blind token guessing is capped per client IP: after 30 unknown tokens that address gets 429 + Retry-After
// (valid tokens from it included, until the failures age out), while other addresses are untouched.
func TestUnknownTokenGuessingIsLimitedPerIP(t *testing.T) {
	e := newTokenEnv(t)
	e.user("ivy", model.RoleAnalyst)
	good, _ := e.mint("ivy", false)

	const attacker, bystander = "198.51.100.7", "198.51.100.8"
	for i := 0; i < 30; i++ {
		guess := "vl_" + strings.Repeat("x", 40) + string(rune('a'+i%26)) + string(rune('a'+i/26))
		if r := e.doFrom(attacker, "GET", "/auth/me", guess); r.code != 401 {
			t.Fatalf("guess %d should be a plain 401, got %d", i+1, r.code)
		}
	}
	if r := e.doFrom(attacker, "GET", "/auth/me", "vl_"+strings.Repeat("y", 42)); r.code != 429 {
		t.Fatalf("the 31st unknown token must be refused with 429, got %d", r.code)
	}
	if ra := e.retryAfter(attacker, "vl_"+strings.Repeat("z", 42)); ra == "" {
		t.Fatal("429 must carry Retry-After")
	}
	if r := e.doFrom(attacker, "GET", "/auth/me", good); r.code != 429 {
		t.Fatalf("a blocked address is refused before any lookup, valid token included: %d", r.code)
	}
	if r := e.doFrom(bystander, "GET", "/auth/me", good); r.code != 200 {
		t.Fatalf("another address must be unaffected: %d", r.code)
	}
	// Browser sessions are not subject to the token-guessing block.
	if r := e.doFrom(attacker, "GET", "/auth/me", e.jwtFor["ivy"]); r.code != 200 {
		t.Fatalf("login sessions must not be blocked by token guessing: %d", r.code)
	}
}

// Only tokens that do not exist count as guesses. A revoked token (a stale agent config) or garbage that is not even
// token-shaped never blocks an address, and ordinary success does not consume the budget.
func TestOnlyUnknownTokensCountAsGuesses(t *testing.T) {
	e := newTokenEnv(t)
	e.user("jed", model.RoleAnalyst)
	revoked, id := e.mint("jed", false)
	good, _ := e.mint("jed", false)
	if r := e.do("DELETE", "/auth/tokens/"+strconv.Itoa(int(id)), e.jwtFor["jed"], nil); r.code != 200 {
		t.Fatalf("revoke: %d", r.code)
	}

	const ip = "203.0.113.50"
	for i := 0; i < 60; i++ {
		if r := e.doFrom(ip, "GET", "/auth/me", revoked); r.code != 401 {
			t.Fatalf("revoked token attempt %d: %d", i+1, r.code)
		}
	}
	for i := 0; i < 60; i++ {
		if r := e.doFrom(ip, "GET", "/auth/me", "not-a-token-"+strconv.Itoa(i)); r.code != 401 {
			t.Fatalf("junk bearer %d must be 401 and uncounted: %d", i+1, r.code)
		}
	}
	// 60 requests/minute is the per-token budget; stay below it.
	for i := 0; i < 40; i++ {
		if r := e.doFrom(ip, "GET", "/auth/me", good); r.code != 200 {
			t.Fatalf("a valid token must keep working: %d at %d", r.code, i+1)
		}
	}
}
