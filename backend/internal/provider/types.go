package provider

import (
	"context"
	"time"
)

// Asset is the normalized representation of a network asset across all cyberspace mapping engines.
type Asset struct {
	ID         string         `json:"id"`
	IP         string         `json:"ip"`
	Port       int            `json:"port"`
	Transport  string         `json:"transport"`
	Domain     string         `json:"domain"`
	Host       string         `json:"host"`
	URL        string         `json:"url"`
	Service    string         `json:"service"`
	Protocol   string         `json:"protocol"`
	Title      string         `json:"title"`
	StatusCode int            `json:"status_code"`
	Product    string         `json:"product"`
	Version    string         `json:"version"`
	OS         string         `json:"os"`
	Components []string       `json:"components"`
	Banner     string         `json:"banner"`
	Headers    string         `json:"headers"`
	SSL        string         `json:"ssl"`
	ICP        string         `json:"icp"`
	Country    string         `json:"country"`
	Province   string         `json:"province"`
	City       string         `json:"city"`
	ISP        string         `json:"isp"`
	ASN        string         `json:"asn"`
	Org        string         `json:"org"`
	UpdatedAt  string         `json:"updated_at"`
	Sources    []string       `json:"sources"`
	RawData    map[string]any `json:"raw_data,omitempty"`
}

type FacetBucket struct {
	Key   string `json:"key"`
	Count int64  `json:"count"`
}

type Facets struct {
	Countries []FacetBucket `json:"countries"`
	Ports     []FacetBucket `json:"ports"`
	Services  []FacetBucket `json:"services"`
	Products  []FacetBucket `json:"products"`
}

// StructuredQuery supports visual query building & multi-engine aggregation translation.
type StructuredQuery struct {
	IP        string `json:"ip"`
	Domain    string `json:"domain"`
	Port      string `json:"port"`
	Title     string `json:"title"`
	Service   string `json:"service"`
	Component string `json:"component"`
	Country   string `json:"country"`
	City      string `json:"city"`
	ASN       string `json:"asn"`
	Org       string `json:"org"`
	RawQuery  string `json:"raw_query"`
}

func (s StructuredQuery) HasStructuredFields() bool {
	return s.IP != "" || s.Domain != "" || s.Port != "" || s.Title != "" ||
		s.Service != "" || s.Component != "" || s.Country != "" || s.City != "" ||
		s.ASN != "" || s.Org != ""
}

type SearchParams struct {
	Query       string
	Page        int
	PageSize    int
	IgnoreCache bool
	SubType     string // ZoomEye: all, v4, v6, web
	Latest      bool   // Quake: latest data only
}

type ProviderSearchResult struct {
	Provider    string     `json:"provider"`
	QueryUsed   string     `json:"query_used"`
	Total       int64      `json:"total"`
	Assets      []Asset    `json:"assets"`
	Facets      Facets     `json:"facets"`
	DurationMs  int64      `json:"duration_ms"`
	Error       string     `json:"error,omitempty"`
	FromCache   bool       `json:"from_cache,omitempty"`
	CachedAt    *time.Time `json:"cached_at,omitempty"`
	CachedCount int        `json:"cached_count,omitempty"`
	FetchedNew  int        `json:"fetched_new,omitempty"`
}

type QuotaInfo struct {
	Provider          string    `json:"provider"`
	DisplayName       string    `json:"display_name"`
	Enabled           bool      `json:"enabled"`
	Configured        bool      `json:"configured"`
	Connected         bool      `json:"connected"`
	Username          string    `json:"username,omitempty"`
	Plan              string    `json:"plan,omitempty"`
	RemainingCredits  int64     `json:"remaining_credits"`
	MonthlyCredits    int64     `json:"monthly_credits"`
	PersistentCredits int64     `json:"persistent_credits"`
	ExpireDate        string    `json:"expire_date,omitempty"`
	Message           string    `json:"message,omitempty"`
	CheckedAt         time.Time `json:"checked_at"`
}

type RuntimeConfig struct {
	BaseURL    string
	APIKey     string
	TimeoutSec int
	ProxyURL   string
}

type PresetQuery struct {
	Name        string          `json:"name"`
	Category    string          `json:"category"`
	Description string          `json:"description"`
	QuakeQuery  string          `json:"quake_query"`
	ZoomQuery   string          `json:"zoomeye_query"`
	FOFAQuery   string          `json:"fofa_query"`
	Structured  StructuredQuery `json:"structured"`
}

// Provider defines the pluggable adapter interface for any cyberspace mapping platform.
type Provider interface {
	Name() string
	DisplayName() string
	TranslateStructured(sq StructuredQuery) string
	Search(ctx context.Context, cfg RuntimeConfig, params SearchParams) (*ProviderSearchResult, error)
	GetQuota(ctx context.Context, cfg RuntimeConfig) (*QuotaInfo, error)
}
