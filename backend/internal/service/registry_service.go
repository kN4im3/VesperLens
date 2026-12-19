package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"cyberlens/internal/model"
)

// Registry expansion walks an authoritative 工商 data API (对外投资 + 分支机构) recursively from a
// root enterprise and writes the result into the relation graph. Unlike cyberspace clue
// discovery it does not depend on the target exposing ICP/cert metadata on the internet, so it
// is what finds subsidiaries, second-level units and branches reliably.

const (
	registryDefaultDepth    = 2
	registryMaxDepth        = 4
	registryDefaultMaxCos   = 100
	registryHardMaxCos      = 300
	registryDefaultMaxReqs  = 60
	registryHardMaxReqs     = 200
	registryMaxPages        = 5
	registryAbortAfterError = 3
)

const (
	registryRelInvest = "invest"
	registryRelBranch = "branch"
)

type RegistryExpandInput struct {
	MaxDepth     int      `json:"max_depth"`     // levels below the root to walk (default 2, max 4)
	MinRatio     float64  `json:"min_ratio"`     // only recurse into investees held >= this % (unknown ratio still recurses)
	Types        []string `json:"types"`         // subset of ["invest","branch"]; empty = every configured one
	MaxCompanies int      `json:"max_companies"` // safety cap on distinct companies visited
	MaxRequests  int      `json:"max_requests"`  // safety cap on upstream API calls (quota protection)
}

type RegistryEdge struct {
	Parent       string  `json:"parent"`
	Child        string  `json:"child"`
	RelationType string  `json:"relation_type"`
	HoldingRatio float64 `json:"holding_ratio"`
	Depth        int     `json:"depth"`
	NewCompany   bool    `json:"new_company"`
}

type RegistryExpandResult struct {
	EnterpriseID     uint           `json:"enterprise_id"`
	EnterpriseName   string         `json:"enterprise_name"`
	CompaniesCreated int            `json:"companies_created"`
	RelationsWritten int            `json:"relations_written"`
	RelationsKept    int            `json:"relations_kept"`
	Skipped          int            `json:"skipped"`
	Requests         int            `json:"requests"`
	Truncated        bool           `json:"truncated"`
	Edges            []RegistryEdge `json:"edges"`
	Warnings         []string       `json:"warnings"`
}

// registryRow is one company returned by the registry API.
type registryRow struct {
	Name         string
	CreditCode   string
	LegalPerson  string
	RegCapital   string
	Status       string
	Region       string
	Industry     string
	HoldingRatio float64
	InvestAmount string
}

type registryFetcher func(ctx context.Context, relation, name string) ([]registryRow, error)

type registryStore interface {
	// UpsertCompany returns the enterprise ID for row.Name, creating it (and filling blank
	// profile fields of an existing one) as needed.
	UpsertCompany(row registryRow) (id uint, created bool, err error)
	// LinkCompanies records parent -> child. Existing manually curated ratios are never
	// overwritten by an unknown (0) ratio. kept=true means an equal-or-better relation existed.
	LinkCompanies(parentID, childID uint, relType string, ratio float64, amount string) (kept bool, err error)
}

// ---------------------------------------------------------------- response parsing

var (
	registryNameKeys = []string{
		"entName", "enterpriseName", "companyName", "company_name", "name", "Name", "ENTNAME",
		"investeeName", "investedEntName", "branchName", "title",
		"企业名称", "公司名称", "被投资企业名称", "被投资企业", "分支机构名称", "分支机构",
	}
	registryCreditKeys  = []string{"creditCode", "credit_code", "unifiedSocialCreditCode", "uscc", "regNo", "统一社会信用代码", "信用代码"}
	registryLegalKeys   = []string{"legalPerson", "legal_person", "legalPersonName", "legalRepresentative", "operName", "法定代表人", "法人", "负责人"}
	registryCapitalKeys = []string{"regCapital", "reg_capital", "registeredCapital", "regCap", "注册资本"}
	registryStatusKeys  = []string{"status", "regStatus", "entStatus", "openStatus", "经营状态", "状态"}
	registryRegionKeys  = []string{"region", "province", "regLocation", "area", "所属地区", "省份"}
	registryIndustryKey = []string{"industry", "industryName", "所属行业", "行业"}
	registryRatioKeys   = []string{
		"holdingRatio", "holding_ratio", "ratio", "percent", "proportion", "shareRatio", "regRate",
		"fundedRatio", "investRatio", "持股比例", "投资比例", "出资比例", "占比",
	}
	registryAmountKeys = []string{"investAmount", "invest_amount", "subConAm", "contribution", "认缴出资", "出资金额", "投资数额"}

	registryContainerPref = []string{"data", "result", "list", "items", "records", "rows", "datas", "investList", "branchList", "children"}
	htmlTagRe             = regexp.MustCompile(`<[^>]+>`)
)

func cleanRegistryName(raw string) string {
	v := strings.TrimSpace(htmlTagRe.ReplaceAllString(raw, ""))
	v = strings.Trim(v, "\"'　 ")
	if v == "" || utf8.RuneCountInString(v) > 120 {
		return ""
	}
	if containsHan(v) {
		if utf8.RuneCountInString(v) < 4 {
			return ""
		}
		return v
	}
	lower := strings.ToLower(v)
	for _, kw := range []string{"ltd", "limited", "inc", "corp", "co.", "llc", "gmbh", "group", "company"} {
		if strings.Contains(lower, kw) {
			return v
		}
	}
	return ""
}

func anyToString(v any) string {
	switch t := v.(type) {
	case string:
		return strings.TrimSpace(t)
	case json.Number:
		return t.String()
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	}
	return ""
}

func decodeJSONAny(body []byte) (any, error) {
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	var root any
	if err := dec.Decode(&root); err != nil {
		return nil, err
	}
	return root, nil
}

func firstValueString(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok {
			if s := anyToString(v); s != "" {
				return s
			}
		}
	}
	return ""
}

func hasNameField(m map[string]any) bool {
	return cleanRegistryName(firstValueString(m, registryNameKeys...)) != ""
}

// findRegistryRows locates the first array of company-like objects anywhere in the response,
// preferring conventional container keys, so vendor-specific envelopes need no code change.
func findRegistryRows(v any, depth int) []map[string]any {
	if depth > 5 {
		return nil
	}
	switch t := v.(type) {
	case []any:
		rows := make([]map[string]any, 0, len(t))
		for _, it := range t {
			if m, ok := it.(map[string]any); ok && hasNameField(m) {
				rows = append(rows, m)
			}
		}
		if len(rows) > 0 {
			return rows
		}
		for _, it := range t {
			if r := findRegistryRows(it, depth+1); len(r) > 0 {
				return r
			}
		}
	case map[string]any:
		seen := map[string]bool{}
		for _, k := range registryContainerPref {
			if sub, ok := t[k]; ok {
				seen[k] = true
				if r := findRegistryRows(sub, depth+1); len(r) > 0 {
					return r
				}
			}
		}
		keys := make([]string, 0, len(t))
		for k := range t {
			if !seen[k] {
				keys = append(keys, k)
			}
		}
		sort.Strings(keys)
		for _, k := range keys {
			switch t[k].(type) {
			case []any, map[string]any:
				if r := findRegistryRows(t[k], depth+1); len(r) > 0 {
					return r
				}
			}
		}
	}
	return nil
}

func parseRegistryRows(body []byte) ([]registryRow, error) {
	root, err := decodeJSONAny(body)
	if err != nil {
		return nil, fmt.Errorf("解析工商接口响应 JSON 失败: %w", err)
	}
	raw := findRegistryRows(root, 0)
	out := make([]registryRow, 0, len(raw))
	seen := map[string]bool{}
	for _, m := range raw {
		name := cleanRegistryName(firstValueString(m, registryNameKeys...))
		if name == "" || seen[strings.ToLower(name)] {
			continue
		}
		seen[strings.ToLower(name)] = true
		out = append(out, registryRow{
			Name:         name,
			CreditCode:   firstValueString(m, registryCreditKeys...),
			LegalPerson:  firstValueString(m, registryLegalKeys...),
			RegCapital:   firstValueString(m, registryCapitalKeys...),
			Status:       firstValueString(m, registryStatusKeys...),
			Region:       firstValueString(m, registryRegionKeys...),
			Industry:     firstValueString(m, registryIndustryKey...),
			HoldingRatio: parseHoldingRatio(firstValueString(m, registryRatioKeys...)),
			InvestAmount: firstValueString(m, registryAmountKeys...),
		})
	}
	return out, nil
}

// buildRegistryURL fills {keyword} (URL-escaped) and {page}; a template without {keyword}
// gets keyword=… appended, matching the ICP API behaviour.
func buildRegistryURL(tpl, keyword string, page int) string {
	target := tpl
	esc := url.QueryEscape(keyword)
	if strings.Contains(target, "{keyword}") {
		target = strings.ReplaceAll(target, "{keyword}", esc)
	} else {
		sep := "?"
		if strings.Contains(target, "?") {
			sep = "&"
		}
		target += sep + "keyword=" + esc
	}
	return strings.ReplaceAll(target, "{page}", strconv.Itoa(page))
}

// ---------------------------------------------------------------- expansion

func normalizeRegistryTypes(in []string, cfg RegistryAPIConfig) []string {
	want := map[string]bool{}
	for _, t := range in {
		switch strings.ToLower(strings.TrimSpace(t)) {
		case registryRelInvest, "investment":
			want[registryRelInvest] = true
		case registryRelBranch:
			want[registryRelBranch] = true
		}
	}
	all := len(want) == 0
	out := make([]string, 0, 2)
	if cfg.InvestURL != "" && (all || want[registryRelInvest]) {
		out = append(out, registryRelInvest)
	}
	if cfg.BranchURL != "" && (all || want[registryRelBranch]) {
		out = append(out, registryRelBranch)
	}
	return out
}

func clampInt(v, def, hard int) int {
	if v <= 0 {
		return def
	}
	if v > hard {
		return hard
	}
	return v
}

func expandRegistry(ctx context.Context, fetch registryFetcher, store registryStore, rootID uint, rootName string, types []string, in RegistryExpandInput) *RegistryExpandResult {
	maxDepth := clampInt(in.MaxDepth, registryDefaultDepth, registryMaxDepth)
	maxCos := clampInt(in.MaxCompanies, registryDefaultMaxCos, registryHardMaxCos)
	maxReqs := clampInt(in.MaxRequests, registryDefaultMaxReqs, registryHardMaxReqs)

	res := &RegistryExpandResult{
		EnterpriseID:   rootID,
		EnterpriseName: rootName,
		Edges:          make([]RegistryEdge, 0),
		Warnings:       make([]string, 0),
	}

	type node struct {
		id    uint
		name  string
		depth int
	}
	visited := map[string]bool{strings.ToLower(rootName): true}
	queue := []node{{id: rootID, name: rootName, depth: 0}}
	consecutiveErrs := 0
	warned := map[string]bool{}
	warn := func(msg string) {
		if !warned[msg] {
			warned[msg] = true
			res.Warnings = append(res.Warnings, msg)
		}
	}

	for len(queue) > 0 {
		if ctx.Err() != nil {
			warn("请求已取消，结果不完整")
			res.Truncated = true
			break
		}
		cur := queue[0]
		queue = queue[1:]
		if cur.depth >= maxDepth {
			continue
		}

		for _, relation := range types {
			if res.Requests >= maxReqs {
				res.Truncated = true
				warn(fmt.Sprintf("已达到单次请求上限（%d 次），结果不完整，可提高上限或缩小深度后继续", maxReqs))
				return res
			}
			if consecutiveErrs >= registryAbortAfterError {
				res.Truncated = true
				warn("工商接口连续失败，已中止以避免浪费额度，请检查 URL / Token / 额度")
				return res
			}
			rows, err := fetch(ctx, relation, cur.name)
			res.Requests++
			if err != nil {
				consecutiveErrs++
				warn(fmt.Sprintf("%s（%s）: %v", cur.name, relationLabel(relation), err))
				continue
			}
			consecutiveErrs = 0

			for _, row := range rows {
				key := strings.ToLower(row.Name)
				if key == strings.ToLower(cur.name) {
					continue
				}
				if !visited[key] && len(visited) >= maxCos {
					res.Truncated = true
					warn(fmt.Sprintf("已达到企业数量上限（%d 家），结果不完整", maxCos))
					continue
				}
				childID, created, err := store.UpsertCompany(row)
				if err != nil {
					res.Skipped++
					warn(fmt.Sprintf("%s 入库失败: %v", row.Name, err))
					continue
				}
				if created {
					res.CompaniesCreated++
				}
				relType, ratio := "investment", row.HoldingRatio
				if relation == registryRelBranch {
					relType, ratio = "branch", 0
				}
				kept, err := store.LinkCompanies(cur.id, childID, relType, ratio, row.InvestAmount)
				if err != nil {
					res.Skipped++
					warn(fmt.Sprintf("%s → %s 关联失败: %v", cur.name, row.Name, err))
					continue
				}
				if kept {
					res.RelationsKept++
				} else {
					res.RelationsWritten++
				}
				res.Edges = append(res.Edges, RegistryEdge{
					Parent: cur.name, Child: row.Name, RelationType: relType,
					HoldingRatio: ratio, Depth: cur.depth + 1, NewCompany: created,
				})

				// Branches are not independent legal entities with their own investments;
				// deregistered investees are dead ends. Everything else is walked further.
				if relation == registryRelBranch || strings.Contains(row.Status, "注销") || visited[key] {
					visited[key] = true
					continue
				}
				visited[key] = true
				if ratio > 0 && in.MinRatio > 0 && ratio < in.MinRatio {
					continue
				}
				queue = append(queue, node{id: childID, name: row.Name, depth: cur.depth + 1})
			}
		}
	}
	return res
}

func relationLabel(rel string) string {
	if rel == registryRelBranch {
		return "分支机构"
	}
	return "对外投资"
}

// ---------------------------------------------------------------- service wiring

type dbRegistryStore struct {
	s    *EnterpriseService
	user *model.User
}

func (d dbRegistryStore) UpsertCompany(row registryRow) (uint, bool, error) {
	created, err := d.s.upsertImportedEnterprise(d.user, EnterpriseInput{
		Name:        row.Name,
		CreditCode:  row.CreditCode,
		LegalPerson: row.LegalPerson,
		RegCapital:  row.RegCapital,
		Status:      row.Status,
		Industry:    row.Industry,
		Region:      row.Region,
		Source:      "registry_api",
	})
	if err != nil {
		return 0, false, err
	}
	var ent model.Enterprise
	if err := d.s.db.Select("id").Where("name = ?", row.Name).First(&ent).Error; err != nil {
		return 0, false, err
	}
	return ent.ID, created, nil
}

func (d dbRegistryStore) LinkCompanies(parentID, childID uint, relType string, ratio float64, amount string) (bool, error) {
	var existing model.EnterpriseRelation
	if err := d.s.db.Where("parent_id = ? AND child_id = ?", parentID, childID).First(&existing).Error; err == nil {
		// Keep curated data unless the registry brings a concrete, different ratio.
		if ratio == 0 || existing.HoldingRatio == ratio {
			return true, nil
		}
		relType = existing.RelationType
		if existing.RelationType == "branch" {
			return true, nil
		}
	}
	_, err := d.s.CreateRelation(parentID, childID, relType, ratio, amount, "来源: 工商接口", "registry_api")
	return false, err
}

func (s *EnterpriseService) fetchRegistryRows(cfg RegistryAPIConfig) registryFetcher {
	return func(ctx context.Context, relation, name string) ([]registryRow, error) {
		tpl := cfg.InvestURL
		if relation == registryRelBranch {
			tpl = cfg.BranchURL
		}
		paged := strings.Contains(tpl, "{page}")
		pages := 1
		if paged {
			pages = registryMaxPages
		}
		var all []registryRow
		seen := map[string]bool{}
		for page := 1; page <= pages; page++ {
			body, err := fetchExternalJSON(ctx, buildRegistryURL(tpl, name, page), cfg.HeaderName, cfg.Token, cfg.ProxyURL)
			if err != nil {
				if len(all) > 0 {
					break // keep what earlier pages returned
				}
				return nil, err
			}
			rows, err := parseRegistryRows(body)
			if err != nil {
				if len(all) > 0 {
					break
				}
				return nil, err
			}
			fresh := 0
			for _, r := range rows {
				if k := strings.ToLower(r.Name); !seen[k] {
					seen[k] = true
					all = append(all, r)
					fresh++
				}
			}
			if fresh == 0 { // empty page, or a vendor repeating its last page
				break
			}
		}
		return all, nil
	}
}

// ExpandFromRegistry walks the configured 工商 API from the enterprise and persists
// investees and branches (recursively) into the relation graph.
func (s *EnterpriseService) ExpandFromRegistry(ctx context.Context, user *model.User, enterpriseID uint, in RegistryExpandInput) (*RegistryExpandResult, error) {
	var ent model.Enterprise
	if err := s.db.First(&ent, enterpriseID).Error; err != nil {
		return nil, errors.New("企业不存在")
	}
	cfg := s.providerSvc.GetRegistryAPIConfig()
	if !cfg.Configured() {
		return nil, errors.New("未配置工商数据接口，请前往「系统设置」填写对外投资 / 分支机构接口 URL")
	}
	types := normalizeRegistryTypes(in.Types, cfg)
	if len(types) == 0 {
		return nil, errors.New("所选关系类型尚未配置对应的接口 URL")
	}
	return expandRegistry(ctx, s.fetchRegistryRows(cfg), dbRegistryStore{s: s, user: user}, ent.ID, ent.Name, types, in), nil
}
