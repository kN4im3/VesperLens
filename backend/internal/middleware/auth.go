package middleware

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"vesperlens/internal/crypto"
	"vesperlens/internal/model"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"gorm.io/gorm"
)

const (
	ContextUserKey = "auth_user"
	// ContextAPITokenKey is set (to *model.APIToken) only for requests authenticated with a personal access token.
	ContextAPITokenKey = "auth_api_token"

	// ReasonPasswordChangeRequired is returned in the "reason" field while a forced password change is pending.
	ReasonPasswordChangeRequired = "password_change_required"
)

// allowedWhilePasswordChangePending are the only endpoints usable while user.MustChangePassword is set.
var allowedWhilePasswordChangePending = map[string]bool{
	"/api/v1/auth/me":       true,
	"/api/v1/auth/password": true,
}

// apiTokenRoutePolicy is the complete list of endpoints a personal access token may call, keyed by
// "METHOD /full/route". Everything else is refused (default deny): in particular nothing under
// /auth (a token must not be able to mint tokens or change passwords), no user / settings / provider /
// LLM administration and no AI chat. The value says whether the endpoint can reach paid upstream
// services; those are only usable by tokens created with allow_live.
var apiTokenRoutePolicy = map[string]bool{
	"GET /api/v1/auth/me": false,

	"GET /api/v1/search/presets":    false,
	"GET /api/v1/search/fields":     false,
	"POST /api/v1/search/translate": false,
	// Search and export are allowed for every token, but handlers force cache-only mode unless
	// the token has allow_live (see RequiresCacheOnly).
	"POST /api/v1/search": false,

	"GET /api/v1/export-tasks":              false,
	"POST /api/v1/export-tasks":             false,
	"GET /api/v1/export-tasks/:id/download": false,

	"GET /api/v1/providers":        false,
	"GET /api/v1/providers/quotas": true, // asks the upstream engines for their remaining quota

	"GET /api/v1/credits/summary":     false,
	"GET /api/v1/history":             false,
	"GET /api/v1/projects":            false,
	"GET /api/v1/projects/:id/assets": false,

	"GET /api/v1/enterprises":            false,
	"GET /api/v1/enterprises/:id":        false,
	"GET /api/v1/enterprises/:id/graph":  false,
	"GET /api/v1/enterprises/:id/assets": false,
	"GET /api/v1/icp":                    false,
}

// apiTokenLastUsedGranularity bounds how often last_used_* is written for a busy token.
const apiTokenLastUsedGranularity = 5 * time.Minute

// CurrentAPIToken returns the personal access token that authenticated this request, or nil for a normal login session.
func CurrentAPIToken(c *gin.Context) *model.APIToken {
	if v, ok := c.Get(ContextAPITokenKey); ok {
		if t, ok := v.(*model.APIToken); ok {
			return t
		}
	}
	return nil
}

// RequiresCacheOnly reports whether the request must be served from the local cache only
// (0 credits): true for personal access tokens that were not created with allow_live.
func RequiresCacheOnly(c *gin.Context) bool {
	t := CurrentAPIToken(c)
	return t != nil && !t.AllowLive
}

type Claims struct {
	UserID   uint       `json:"uid"`
	Username string     `json:"username"`
	Role     model.Role `json:"role"`
	// TokenVersion must equal the user's current token_version; legacy tokens without it read as 0.
	TokenVersion int `json:"tv"`
	jwt.RegisteredClaims
}

// AuthOption customises AuthRequired.
type AuthOption func(*authOptions)

type authOptions struct {
	tokenFailures *FailureLimiter
}

// WithAPITokenFailureLimiter makes AuthRequired refuse (429) clients that keep presenting API tokens that do not exist.
// Only unknown tokens count as failures: expired and revoked ones are real tokens, and an IP that is blocked is
// refused before any database lookup, valid tokens included, until its failures age out of the window.
func WithAPITokenFailureLimiter(f *FailureLimiter) AuthOption {
	return func(o *authOptions) { o.tokenFailures = f }
}

func AuthRequired(jwtSecret string, db *gorm.DB, opts ...AuthOption) gin.HandlerFunc {
	var o authOptions
	for _, opt := range opts {
		opt(&o)
	}
	return func(c *gin.Context) {
		authHeader := c.GetHeader("Authorization")
		if authHeader == "" || !strings.HasPrefix(authHeader, "Bearer ") {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    401,
				"message": "未登录或令牌缺失",
			})
			return
		}

		tokenStr := strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
		if strings.HasPrefix(tokenStr, crypto.APITokenPrefix) {
			authenticateAPIToken(c, db, tokenStr, o.tokenFailures)
			return
		}
		claims := &Claims{}
		token, err := jwt.ParseWithClaims(
			tokenStr,
			claims,
			func(t *jwt.Token) (any, error) {
				if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
					return nil, fmt.Errorf("unexpected signing method: %v", t.Header["alg"])
				}
				return []byte(jwtSecret), nil
			},
			jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
			jwt.WithIssuer("vesperlens"),
			jwt.WithExpirationRequired(),
		)
		if err != nil || !token.Valid {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    401,
				"message": "登录令牌无效或已过期",
			})
			return
		}

		var user model.User
		if err := db.First(&user, claims.UserID).Error; err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    401,
				"message": "账号不存在",
			})
			return
		}
		if !user.Active {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"code":    403,
				"message": "账号已被禁用，请联系管理员",
			})
			return
		}
		if claims.TokenVersion != user.TokenVersion {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    401,
				"message": "登录已失效（密码已变更或会话已被撤销），请重新登录",
			})
			return
		}
		if user.MustChangePassword && !allowedWhilePasswordChangePending[c.FullPath()] {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"code":    403,
				"message": "请先修改初始/临时密码后再继续使用",
				"reason":  ReasonPasswordChangeRequired,
			})
			return
		}

		c.Set(ContextUserKey, &user)
		c.Next()
	}
}

func unauthorized(c *gin.Context, msg string) {
	c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"code": 401, "message": msg})
}

// authenticateAPIToken authenticates "Authorization: Bearer vl_..." requests. Failure responses are
// deliberately uniform for unknown / revoked / expired tokens.
func authenticateAPIToken(c *gin.Context, db *gorm.DB, tokenStr string, failures *FailureLimiter) {
	const invalid = "API Token 无效、已过期或已被吊销"

	ip := c.ClientIP()
	if failures != nil {
		if retry, blocked := failures.Blocked(ip); blocked {
			c.Header("Retry-After", strconv.Itoa(int((retry+time.Second-1)/time.Second)))
			c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
				"code":    429,
				"message": "无效 API Token 的尝试次数过多，请稍后再试",
			})
			return
		}
	}

	var tok model.APIToken
	if err := db.Where("token_hash = ?", crypto.HashAPIToken(tokenStr)).First(&tok).Error; err != nil {
		if failures != nil && errors.Is(err, gorm.ErrRecordNotFound) {
			failures.Record(ip)
		}
		unauthorized(c, invalid)
		return
	}
	now := time.Now()
	if tok.RevokedAt != nil || !tok.ExpiresAt.After(now) {
		unauthorized(c, invalid)
		return
	}

	var user model.User
	if err := db.First(&user, tok.UserID).Error; err != nil {
		unauthorized(c, invalid)
		return
	}
	if !user.Active {
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"code": 403, "message": "账号已被禁用，请联系管理员"})
		return
	}
	if user.MustChangePassword {
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
			"code":    403,
			"message": "账号需要先在网页端修改初始/临时密码后，API Token 才能使用",
			"reason":  ReasonPasswordChangeRequired,
		})
		return
	}

	live, allowed := apiTokenRoutePolicy[c.Request.Method+" "+c.FullPath()]
	if !allowed {
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
			"code":    403,
			"message": "该接口不支持使用 API Token 访问，请在网页端操作",
			"reason":  "api_token_route_forbidden",
		})
		return
	}
	if live && !tok.AllowLive {
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
			"code":    403,
			"message": "该 API Token 未开启「允许实时查询」，无法调用会访问上游引擎的接口",
			"reason":  "api_token_live_forbidden",
		})
		return
	}

	// Record usage at most every few minutes so a busy agent doesn't turn every read into a write.
	if tok.LastUsedAt == nil || now.Sub(*tok.LastUsedAt) >= apiTokenLastUsedGranularity {
		db.Model(&model.APIToken{}).Where("id = ?", tok.ID).Updates(map[string]any{
			"last_used_at": now,
			"last_used_ip": c.ClientIP(),
		})
	}

	c.Set(ContextUserKey, &user)
	c.Set(ContextAPITokenKey, &tok)
	c.Next()
}

func RequireRoles(roles ...model.Role) gin.HandlerFunc {
	allowed := make(map[model.Role]struct{}, len(roles))
	for _, r := range roles {
		allowed[r] = struct{}{}
	}
	return func(c *gin.Context) {
		user := CurrentUser(c)
		if user == nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    401,
				"message": "未认证用户",
			})
			return
		}
		if _, ok := allowed[user.Role]; !ok {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"code":    403,
				"message": "权限不足，当前角色无权执行此操作",
			})
			return
		}
		c.Next()
	}
}

func CurrentUser(c *gin.Context) *model.User {
	if v, ok := c.Get(ContextUserKey); ok {
		if u, ok := v.(*model.User); ok {
			return u
		}
	}
	return nil
}
