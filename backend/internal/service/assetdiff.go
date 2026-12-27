package service

import (
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"vesperlens/internal/provider"
)

// AssetSnapshot stores key normalized asset attributes for field-level change detection.
type AssetSnapshot struct {
	UpdatedAt  string   `json:"updated_at,omitempty"`
	Title      string   `json:"title,omitempty"`
	StatusCode int      `json:"status_code,omitempty"`
	Service    string   `json:"service,omitempty"`
	Product    string   `json:"product,omitempty"`
	Components []string `json:"components,omitempty"`
	SSL        string   `json:"ssl,omitempty"`
	URL        string   `json:"url,omitempty"`
}

// AssetFieldChange represents a single field transition between two asset snapshots.
type AssetFieldChange struct {
	Field  string `json:"field"`
	Label  string `json:"label"`
	Before string `json:"before"`
	After  string `json:"after"`
}

// AssetChangeRecord groups field-level changes for an existing tracked asset.
type AssetChangeRecord struct {
	AssetKey string             `json:"asset_key"`
	IP       string             `json:"ip"`
	Port     int                `json:"port"`
	Domain   string             `json:"domain,omitempty"`
	Changes  []AssetFieldChange `json:"changes"`
}

func cleanSnapText(s string, maxRunes int) string {
	s = strings.Join(strings.Fields(s), " ")
	if maxRunes > 0 && utf8.RuneCountInString(s) > maxRunes {
		return string([]rune(s)[:maxRunes])
	}
	return s
}

func normalizeComponents(items []string) []string {
	if len(items) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(items))
	out := make([]string, 0, len(items))
	for _, it := range items {
		c := strings.ToLower(cleanSnapText(it, 80))
		if c == "" {
			continue
		}
		if _, ok := seen[c]; !ok {
			seen[c] = struct{}{}
			out = append(out, c)
		}
	}
	if len(out) == 0 {
		return nil
	}
	sort.Strings(out)
	return out
}

func parseSnapshotTime(raw string) (time.Time, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return time.Time{}, false
	}
	layouts := []string{
		time.RFC3339Nano,
		time.RFC3339,
		"2006-01-02 15:04:05",
		"2006-01-02T15:04:05",
		"2006-01-02",
	}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, raw); err == nil {
			return t.UTC(), true
		}
	}
	return time.Time{}, false
}

// TakeAssetSnapshot builds a normalized snapshot from a search result asset.
func TakeAssetSnapshot(a provider.Asset) AssetSnapshot {
	return AssetSnapshot{
		UpdatedAt:  strings.TrimSpace(a.UpdatedAt),
		Title:      cleanSnapText(a.Title, 240),
		StatusCode: a.StatusCode,
		Service:    strings.ToLower(cleanSnapText(a.Service, 64)),
		Product:    cleanSnapText(a.Product, 160),
		Components: normalizeComponents(a.Components),
		SSL:        cleanSnapText(a.SSL, 240),
		URL:        cleanSnapText(a.URL, 240),
	}
}

// CompareAssetSnapshots detects meaningful field changes while ignoring missing/empty fields
// and stale records whose UpdatedAt timestamp is older than the baseline.
func CompareAssetSnapshots(before, after AssetSnapshot) []AssetFieldChange {
	if bt, bok := parseSnapshotTime(before.UpdatedAt); bok {
		if at, aok := parseSnapshotTime(after.UpdatedAt); aok && at.Before(bt) {
			return nil
		}
	}

	var changes []AssetFieldChange
	checkStr := func(field, label, b, a string) {
		if b != "" && a != "" && b != a {
			changes = append(changes, AssetFieldChange{
				Field:  field,
				Label:  label,
				Before: b,
				After:  a,
			})
		}
	}

	checkStr("title", "网站标题", before.Title, after.Title)
	if before.StatusCode != 0 && after.StatusCode != 0 && before.StatusCode != after.StatusCode {
		changes = append(changes, AssetFieldChange{
			Field:  "status_code",
			Label:  "HTTP状态",
			Before: strconv.Itoa(before.StatusCode),
			After:  strconv.Itoa(after.StatusCode),
		})
	}
	checkStr("service", "协议/服务", before.Service, after.Service)
	checkStr("product", "产品指纹", before.Product, after.Product)
	if len(before.Components) > 0 && len(after.Components) > 0 {
		bJoin := strings.Join(before.Components, ", ")
		aJoin := strings.Join(after.Components, ", ")
		if bJoin != aJoin {
			changes = append(changes, AssetFieldChange{
				Field:  "components",
				Label:  "识别组件",
				Before: cleanSnapText(bJoin, 240),
				After:  cleanSnapText(aJoin, 240),
			})
		}
	}
	checkStr("ssl", "TLS证书", before.SSL, after.SSL)
	checkStr("url", "访问URL", before.URL, after.URL)

	return changes
}

// MergeAssetSnapshot keeps the newer snapshot's values and fills any missing fields from the older snapshot.
func MergeAssetSnapshot(before, after AssetSnapshot) AssetSnapshot {
	if bt, bok := parseSnapshotTime(before.UpdatedAt); bok {
		if at, aok := parseSnapshotTime(after.UpdatedAt); aok && at.Before(bt) {
			before, after = after, before
		}
	}
	out := after
	if out.UpdatedAt == "" {
		out.UpdatedAt = before.UpdatedAt
	}
	if out.Title == "" {
		out.Title = before.Title
	}
	if out.StatusCode == 0 {
		out.StatusCode = before.StatusCode
	}
	if out.Service == "" {
		out.Service = before.Service
	}
	if out.Product == "" {
		out.Product = before.Product
	}
	if len(out.Components) == 0 {
		out.Components = before.Components
	}
	if out.SSL == "" {
		out.SSL = before.SSL
	}
	if out.URL == "" {
		out.URL = before.URL
	}
	return out
}
