package model

import "time"

type Role string

const (
	RoleAdmin   Role = "admin"
	RoleAnalyst Role = "analyst"
	RoleViewer  Role = "viewer"
)

func (r Role) IsValid() bool {
	return r == RoleAdmin || r == RoleAnalyst || r == RoleViewer
}

type User struct {
	ID              uint       `gorm:"primaryKey" json:"id"`
	Username        string     `gorm:"uniqueIndex;size:64;not null" json:"username"`
	DisplayName     string     `gorm:"size:128" json:"display_name"`
	Email           string     `gorm:"size:128" json:"email"`
	PasswordHash    string     `gorm:"size:255;not null" json:"-"`
	Role            Role       `gorm:"size:20;not null;default:'viewer'" json:"role"`
	Active          bool       `gorm:"not null;default:true" json:"active"`
	DailyQueryLimit int        `gorm:"not null;default:0" json:"daily_query_limit"` // 0 = unlimited
	LastLoginAt     *time.Time `json:"last_login_at"`
	// TokenVersion is embedded in every issued JWT; bumping it invalidates all outstanding sessions.
	TokenVersion int `gorm:"not null;default:0" json:"-"`
	// FailedLoginCount / LockedUntil implement per-account temporary lockout after repeated failures.
	FailedLoginCount int        `gorm:"not null;default:0" json:"-"`
	LockedUntil      *time.Time `json:"locked_until,omitempty"`
	// MustChangePassword forces the user to set a new password before using anything else
	// (set for publicly known default passwords and after an administrator resets a password).
	MustChangePassword bool      `gorm:"not null;default:false" json:"must_change_password"`
	CreatedAt          time.Time `json:"created_at"`
	UpdatedAt          time.Time `json:"updated_at"`
}

// APIToken is a personal access token for programmatic / agent access (MCP, scripts).
// Only the SHA-256 of the secret is stored; the plaintext is shown once at creation.
type APIToken struct {
	ID     uint   `gorm:"primaryKey" json:"id"`
	UserID uint   `gorm:"index;not null" json:"user_id"`
	Name   string `gorm:"size:64;not null" json:"name"`
	// TokenHash is the hex SHA-256 of the full token string.
	TokenHash string `gorm:"uniqueIndex;size:64;not null" json:"-"`
	// Prefix is the first characters of the token, shown so users can tell tokens apart.
	Prefix string `gorm:"size:16;not null" json:"prefix"`
	// AllowLive lets the token trigger paid live upstream queries. When false, every search or export
	// made with this token is served from the local cache only (0 credits).
	AllowLive  bool       `gorm:"not null;default:false" json:"allow_live"`
	ExpiresAt  time.Time  `gorm:"not null" json:"expires_at"`
	LastUsedAt *time.Time `json:"last_used_at"`
	LastUsedIP string     `gorm:"size:64" json:"last_used_ip"`
	RevokedAt  *time.Time `json:"revoked_at"`
	CreatedAt  time.Time  `json:"created_at"`
	// Username is filled in for the administrator listing only.
	Username string `gorm:"-" json:"username,omitempty"`
}

type ProviderConfig struct {
	ID           uint      `gorm:"primaryKey" json:"id"`
	Name         string    `gorm:"uniqueIndex;size:32;not null" json:"name"` // quake, zoomeye, fofa
	DisplayName  string    `gorm:"size:64;not null" json:"display_name"`
	BaseURL      string    `gorm:"size:255;not null" json:"base_url"`
	APIKeyEnc    string    `gorm:"type:text" json:"-"` // encrypted single or newline-separated key pool
	APIKeyMasked string    `gorm:"size:255" json:"api_key_masked"`
	HasKey       bool      `gorm:"-" json:"has_key"`
	KeyCount     int       `gorm:"-" json:"key_count"`
	Enabled      bool      `gorm:"not null;default:false" json:"enabled"`
	TimeoutSec   int       `gorm:"not null;default:20" json:"timeout_sec"`
	Description  string    `gorm:"size:255" json:"description"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type QueryCache struct {
	ID           uint      `gorm:"primaryKey"`
	CacheKey     string    `gorm:"uniqueIndex;size:128;not null"`
	Provider     string    `gorm:"index;size:32;not null"`
	Query        string    `gorm:"type:text;not null"`
	Total        int64     `gorm:"not null;default:0"`
	FetchedCount int       `gorm:"not null;default:0"`
	CachedAt     time.Time `gorm:"index"`
	ResponseJSON string    `gorm:"type:text;not null"`
	ExpiresAt    time.Time `gorm:"index;not null"`
	CreatedAt    time.Time
}

type QueryHistory struct {
	ID         uint      `gorm:"primaryKey" json:"id"`
	UserID     uint      `gorm:"index;not null" json:"user_id"`
	Username   string    `gorm:"size:64" json:"username"`
	Mode       string    `gorm:"size:20;not null" json:"mode"` // single, aggregate, batch, export
	Providers  string    `gorm:"size:128;not null" json:"providers"`
	Query      string    `gorm:"type:text;not null" json:"query"`
	Page       int       `json:"page"`
	PageSize   int       `json:"page_size"`
	Total      int64     `json:"total"`
	ResultCnt  int       `json:"result_count"`
	FromCache  bool      `json:"from_cache"`
	DurationMs int64     `json:"duration_ms"`
	Status     string    `gorm:"size:20;not null" json:"status"` // success, error
	ErrorMsg   string    `gorm:"type:text" json:"error_msg,omitempty"`
	CreatedAt  time.Time `gorm:"index" json:"created_at"`
}

type SavedQuery struct {
	ID          uint      `gorm:"primaryKey" json:"id"`
	UserID      uint      `gorm:"index;not null" json:"user_id"`
	Username    string    `gorm:"size:64" json:"username"`
	Name        string    `gorm:"size:128;not null" json:"name"`
	Provider    string    `gorm:"size:32;not null" json:"provider"` // quake, zoomeye, fofa, aggregate
	Query       string    `gorm:"type:text;not null" json:"query"`
	Tags        string    `gorm:"size:255" json:"tags"`
	Description string    `gorm:"size:255" json:"description"`
	IsShared    bool      `gorm:"not null;default:false" json:"is_shared"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type SystemSetting struct {
	Key       string    `gorm:"primaryKey;size:64" json:"key"`
	Value     string    `gorm:"type:text" json:"value"`
	UpdatedAt time.Time `json:"updated_at"`
}

type AuditLog struct {
	ID        uint      `gorm:"primaryKey" json:"id"`
	UserID    uint      `gorm:"index" json:"user_id"`
	Username  string    `gorm:"size:64" json:"username"`
	Action    string    `gorm:"index;size:64;not null" json:"action"`
	Target    string    `gorm:"size:128" json:"target"`
	Detail    string    `gorm:"type:text" json:"detail"`
	IP        string    `gorm:"size:64" json:"ip"`
	CreatedAt time.Time `gorm:"index" json:"created_at"`
}

// Project represents a team asset workspace/ledger.
type Project struct {
	ID          uint      `gorm:"primaryKey" json:"id"`
	Name        string    `gorm:"size:128;not null" json:"name"`
	Description string    `gorm:"type:text" json:"description"`
	OwnerID     uint      `gorm:"index;not null" json:"owner_id"`
	OwnerName   string    `gorm:"size:64" json:"owner_name"`
	Archived    bool      `gorm:"not null;default:false" json:"archived"`
	AssetCount  int64     `gorm:"-" json:"asset_count"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type ProjectAsset struct {
	ID        uint      `gorm:"primaryKey" json:"id"`
	ProjectID uint      `gorm:"index;not null;uniqueIndex:idx_proj_asset_key" json:"project_id"`
	AssetKey  string    `gorm:"size:255;not null;uniqueIndex:idx_proj_asset_key" json:"asset_key"`
	IP        string    `gorm:"index;size:64" json:"ip"`
	Port      int       `json:"port"`
	Domain    string    `gorm:"size:255" json:"domain"`
	URL       string    `gorm:"size:512" json:"url"`
	Title     string    `gorm:"size:512" json:"title"`
	Service   string    `gorm:"size:64" json:"service"`
	Product   string    `gorm:"size:128" json:"product"`
	Country   string    `gorm:"size:64" json:"country"`
	City      string    `gorm:"size:64" json:"city"`
	Sources   string    `gorm:"size:64" json:"sources"`
	Status    string    `gorm:"size:32;not null;default:'pending'" json:"status"` // pending, critical, resolved, ignored
	Tags      string    `gorm:"size:255" json:"tags"`
	Notes     string    `gorm:"type:text" json:"notes"`
	AssetJSON string    `gorm:"type:text" json:"-"`
	AddedBy   string    `gorm:"size:64" json:"added_by"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// ExportTask tracks background multi-page fetching & Excel/CSV/JSON export jobs.
type ExportTask struct {
	ID            uint       `gorm:"primaryKey" json:"id"`
	UserID        uint       `gorm:"index;not null" json:"user_id"`
	Username      string     `gorm:"size:64" json:"username"`
	Provider      string     `gorm:"size:64;not null" json:"provider"`
	Query         string     `gorm:"type:text;not null" json:"query"`
	Format        string     `gorm:"size:16;not null" json:"format"` // xlsx, csv, json
	TargetCount   int        `json:"target_count"`
	FetchedCount  int        `json:"fetched_count"`
	CachedCount   int        `json:"cached_count"`
	EstimatedCost int        `json:"estimated_cost"`
	ActualCost    int        `json:"actual_cost"`
	Status        string     `gorm:"size:20;not null;default:'pending'" json:"status"` // pending, running, completed, failed
	FilePath      string     `gorm:"size:512" json:"-"`
	FileName      string     `gorm:"size:255" json:"file_name"`
	ErrorMsg      string     `gorm:"type:text" json:"error_msg,omitempty"`
	CreatedAt     time.Time  `gorm:"index" json:"created_at"`
	FinishedAt    *time.Time `json:"finished_at"`
	// RequestJSON is the request as submitted, so a retry keeps its limits (cache_only, force_live...).
	RequestJSON string `gorm:"type:text" json:"-"`
	// Retryable is false for tasks created before the request was recorded.
	Retryable bool `gorm:"-" json:"retryable"`
}

// MonitorTask tracks scheduled asset discovery & change alerts.
type MonitorTask struct {
	ID                uint       `gorm:"primaryKey" json:"id"`
	UserID            uint       `gorm:"index;not null" json:"user_id"`
	Username          string     `gorm:"size:64" json:"username"`
	Name              string     `gorm:"size:128;not null" json:"name"`
	Provider          string     `gorm:"size:32;not null" json:"provider"` // quake, zoomeye, fofa
	Query             string     `gorm:"type:text;not null" json:"query"`
	IntervalMinutes   int        `gorm:"not null;default:1440" json:"interval_minutes"`
	PageSize          int        `gorm:"not null;default:50" json:"page_size"`
	ChannelID         *uint      `gorm:"index" json:"channel_id"`
	WebhookURL        WebhookURL `gorm:"size:512" json:"webhook_url"`
	WebhookType       string     `gorm:"size:32;not null;default:'generic'" json:"webhook_type"` // generic, feishu, dingtalk, wecom
	Enabled           bool       `gorm:"not null;default:true" json:"enabled"`
	LastRunAt         *time.Time `json:"last_run_at"`
	NextRunAt         *time.Time `gorm:"index" json:"next_run_at"`
	LastTotal         int64      `json:"last_total"`
	LastStatus        string     `gorm:"size:20" json:"last_status"`
	LastError         string     `gorm:"type:text" json:"last_error,omitempty"`
	SnapshotKeysJSON  string     `gorm:"type:text" json:"-"`
	SnapshotStateJSON string     `gorm:"type:text" json:"-"`
	CreatedAt         time.Time  `json:"created_at"`
	UpdatedAt         time.Time  `json:"updated_at"`
}

type NotificationChannel struct {
	ID         uint       `gorm:"primaryKey" json:"id"`
	Name       string     `gorm:"size:128;not null" json:"name"`
	Type       string     `gorm:"size:32;not null;default:'generic'" json:"type"` // generic, feishu, dingtalk, wecom
	WebhookURL WebhookURL `gorm:"size:512;not null" json:"webhook_url"`
	Enabled    bool       `gorm:"not null;default:true" json:"enabled"`
	CreatedBy  string     `gorm:"size:64" json:"created_by"`
	CreatedAt  time.Time  `json:"created_at"`
	UpdatedAt  time.Time  `json:"updated_at"`
}

type MonitorAlert struct {
	ID            uint      `gorm:"primaryKey" json:"id"`
	MonitorTaskID uint      `gorm:"index;not null" json:"monitor_task_id"`
	MonitorName   string    `gorm:"size:128" json:"monitor_name"`
	Provider      string    `gorm:"size:32" json:"provider"`
	Query         string    `gorm:"type:text" json:"query"`
	NewCount      int       `json:"new_count"`
	ChangedCount  int       `json:"changed_count"`
	TotalCount    int64     `json:"total_count"`
	NewAssetsJSON string    `gorm:"type:text" json:"new_assets_json"`
	ChangesJSON   string    `gorm:"type:text" json:"changes_json"`
	Notified      bool      `json:"notified"`
	NotifyError   string    `gorm:"type:text" json:"notify_error,omitempty"`
	CreatedAt     time.Time `gorm:"index" json:"created_at"`
}

// CreditLog records third-party cyberspace mapping API credit usage & cache savings per operation.
type CreditLog struct {
	ID               uint      `gorm:"primaryKey" json:"id"`
	UserID           uint      `gorm:"index" json:"user_id"`
	Username         string    `gorm:"index;size:64" json:"username"`
	SourceType       string    `gorm:"index;size:24;not null" json:"source_type"` // search, batch, export, monitor, enterprise
	Provider         string    `gorm:"index;size:32;not null" json:"provider"`
	Query            string    `gorm:"type:text" json:"query"`
	FetchedRows      int       `json:"fetched_rows"`
	CachedRows       int       `json:"cached_rows"`
	EstimatedCredits int       `json:"estimated_credits"`
	KeyLabel         string    `gorm:"size:64" json:"key_label"`
	FromCache        bool      `json:"from_cache"`
	CreatedAt        time.Time `gorm:"index" json:"created_at"`
}

// Enterprise represents a target organization / subsidiary node in the intelligence inventory.
type Enterprise struct {
	ID              uint      `gorm:"primaryKey" json:"id"`
	Name            string    `gorm:"uniqueIndex;size:255;not null" json:"name"`
	CreditCode      string    `gorm:"index;size:64" json:"credit_code"`
	LegalPerson     string    `gorm:"size:64" json:"legal_person"`
	RegCapital      string    `gorm:"size:64" json:"reg_capital"`
	Status          string    `gorm:"size:32;not null;default:'存续'" json:"status"`
	Industry        string    `gorm:"size:128" json:"industry"`
	Region          string    `gorm:"size:128" json:"region"`
	Website         string    `gorm:"size:255" json:"website"`
	Tags            string    `gorm:"size:255" json:"tags"`
	Notes           string    `gorm:"type:text" json:"notes"`
	Source          string    `gorm:"size:32;not null;default:'manual'" json:"source"`
	CreatedBy       string    `gorm:"size:64" json:"created_by"`
	ParentCount     int64     `gorm:"-" json:"parent_count"`
	SubsidiaryCount int64     `gorm:"-" json:"subsidiary_count"`
	ICPCount        int64     `gorm:"-" json:"icp_count"`
	AssetCount      int64     `gorm:"-" json:"asset_count"`
	CreatedAt       time.Time `json:"created_at"`
	UpdatedAt       time.Time `json:"updated_at"`
}

// EnterpriseRelation represents an investment, subsidiary, or branch edge between two enterprises.
type EnterpriseRelation struct {
	ID           uint      `gorm:"primaryKey" json:"id"`
	ParentID     uint      `gorm:"index;not null;uniqueIndex:idx_ent_rel" json:"parent_id"`
	ChildID      uint      `gorm:"index;not null;uniqueIndex:idx_ent_rel" json:"child_id"`
	RelationType string    `gorm:"size:32;not null;default:'investment'" json:"relation_type"` // investment, branch, affiliate
	HoldingRatio float64   `gorm:"not null;default:0" json:"holding_ratio"`
	InvestAmount string    `gorm:"size:64" json:"invest_amount"`
	Depth        int       `gorm:"not null;default:1" json:"depth"`
	Source       string    `gorm:"size:32;not null;default:'manual'" json:"source"`
	Notes        string    `gorm:"size:255" json:"notes"`
	CreatedAt    time.Time `json:"created_at"`
}

// ICPRecord stores domain ICP filing records linked to enterprises.
type ICPRecord struct {
	ID             uint      `gorm:"primaryKey" json:"id"`
	EnterpriseID   *uint     `gorm:"index" json:"enterprise_id"`
	CompanyName    string    `gorm:"index;size:255" json:"company_name"`
	Domain         string    `gorm:"uniqueIndex:idx_icp_domain_lic;size:255;not null" json:"domain"`
	MainLicense    string    `gorm:"index;size:128" json:"main_license"`
	ServiceLicense string    `gorm:"uniqueIndex:idx_icp_domain_lic;size:128" json:"service_license"`
	SiteName       string    `gorm:"size:255" json:"site_name"`
	CompanyType    string    `gorm:"size:64" json:"company_type"`
	AuditTime      string    `gorm:"size:64" json:"audit_time"`
	Source         string    `gorm:"size:32;not null;default:'manual'" json:"source"` // manual, import, icp_api, cyberspace
	CreatedBy      string    `gorm:"size:64" json:"created_by"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

// EnterpriseAsset stores deduplicated cyberspace assets aggregated across an enterprise equity tree.
type EnterpriseAsset struct {
	ID           uint      `gorm:"primaryKey" json:"id"`
	EnterpriseID uint      `gorm:"index;not null;uniqueIndex:idx_ent_asset_key" json:"enterprise_id"`
	AssetKey     string    `gorm:"size:255;not null;uniqueIndex:idx_ent_asset_key" json:"asset_key"`
	MatchedVia   string    `gorm:"size:255" json:"matched_via"`
	IP           string    `gorm:"index;size:64" json:"ip"`
	Port         int       `json:"port"`
	Domain       string    `gorm:"size:255" json:"domain"`
	URL          string    `gorm:"size:512" json:"url"`
	Title        string    `gorm:"size:512" json:"title"`
	Service      string    `gorm:"size:64" json:"service"`
	Product      string    `gorm:"size:128" json:"product"`
	ICP          string    `gorm:"size:128" json:"icp"`
	Org          string    `gorm:"size:255" json:"org"`
	Country      string    `gorm:"size:64" json:"country"`
	City         string    `gorm:"size:64" json:"city"`
	Sources      string    `gorm:"size:64" json:"sources"`
	AssetJSON    string    `gorm:"type:text" json:"-"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

// LLMProvider stores a configured large language model vendor endpoint and encrypted credentials.
type LLMProvider struct {
	ID           uint      `gorm:"primaryKey" json:"id"`
	Name         string    `gorm:"size:128;not null" json:"name"`
	Vendor       string    `gorm:"index;size:64;not null" json:"vendor"`
	Protocol     string    `gorm:"size:32;not null;default:'openai'" json:"protocol"` // openai, anthropic
	BaseURL      string    `gorm:"size:512;not null" json:"base_url"`
	APIKeyEnc    string    `gorm:"type:text" json:"-"`
	APIKeyMasked string    `gorm:"size:255" json:"api_key_masked"`
	HasKey       bool      `gorm:"-" json:"has_key"`
	Model        string    `gorm:"size:128;not null" json:"model"`
	Temperature  float64   `gorm:"not null;default:0.3" json:"temperature"`
	MaxTokens    int       `gorm:"not null;default:2048" json:"max_tokens"`
	TimeoutSec   int       `gorm:"not null;default:60" json:"timeout_sec"`
	Enabled      bool      `gorm:"not null;default:true" json:"enabled"`
	IsDefault    bool      `gorm:"not null;default:false" json:"is_default"`
	Description  string    `gorm:"size:255" json:"description"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

// AIConversation represents a per-user persistent AI assistant chat session.
type AIConversation struct {
	ID            uint      `gorm:"primaryKey" json:"id"`
	UserID        uint      `gorm:"index;not null" json:"user_id"`
	Title         string    `gorm:"size:255;not null" json:"title"`
	LLMProviderID *uint     `gorm:"index" json:"llm_provider_id"`
	Mode          string    `gorm:"size:20;not null;default:'agent'" json:"mode"` // agent, syntax
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `gorm:"index" json:"updated_at"`
}

// AIMessage stores a single message inside an AIConversation.
type AIMessage struct {
	ID                  uint      `gorm:"primaryKey" json:"id"`
	ConversationID      uint      `gorm:"index;not null" json:"conversation_id"`
	Role                string    `gorm:"size:20;not null" json:"role"` // user, assistant
	Content             string    `gorm:"type:text;not null" json:"content"`
	ToolCallsJSON       string    `gorm:"type:text" json:"-"`
	StructuredQueryJSON string    `gorm:"type:text" json:"-"`
	AssetsPreviewJSON   string    `gorm:"type:text" json:"-"`
	ProviderName        string    `gorm:"size:128" json:"provider_name,omitempty"`
	ModelUsed           string    `gorm:"size:128" json:"model_used,omitempty"`
	CreatedAt           time.Time `gorm:"index" json:"created_at"`
}
