package service

import (
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"vesperlens/internal/model"

	"github.com/xuri/excelize/v2"
)

type EnterpriseImportResult struct {
	EnterprisesCreated int      `json:"enterprises_created"`
	RelationsCreated   int      `json:"relations_created"`
	ICPCreated         int      `json:"icp_created"`
	Skipped            int      `json:"skipped"`
	SheetsProcessed    []string `json:"sheets_processed"`
}

func parseHoldingRatio(raw string) float64 {
	s := strings.TrimSpace(raw)
	s = strings.TrimSuffix(s, "%")
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return 0
	}
	if v > 0 && v <= 1 && strings.Contains(raw, ".") && !strings.Contains(raw, "%") {
		// Values like 0.51 without % sign represent 51%
		v = v * 100
	}
	if v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return v
}

const (
	maxImportRows       = 10000
	maxImportCells      = 200000
	maxImportColsPerRow = 100
)

type parsedSheet struct {
	Name string
	Rows [][]string
}

func parseSpreadsheetRows(filename string, data []byte) ([]parsedSheet, error) {
	ext := strings.ToLower(filepath.Ext(filename))
	var sheets []parsedSheet
	totalRows := 0
	totalCells := 0

	if ext == ".csv" {
		cleaned := bytes.TrimPrefix(data, []byte{0xEF, 0xBB, 0xBF})
		r := csv.NewReader(bytes.NewReader(cleaned))
		r.FieldsPerRecord = -1
		var rows [][]string
		for {
			rec, err := r.Read()
			if err == io.EOF {
				break
			}
			if err != nil {
				return nil, fmt.Errorf("解析 CSV 失败: %w", err)
			}
			if len(rec) > maxImportColsPerRow {
				return nil, fmt.Errorf("单行列数不能超过 %d 列", maxImportColsPerRow)
			}
			totalRows++
			totalCells += len(rec)
			if totalRows > maxImportRows {
				return nil, errors.New("单次导入最多支持 10,000 行记录")
			}
			if totalCells > maxImportCells {
				return nil, errors.New("导入数据单元格数量超过安全上限")
			}
			rows = append(rows, rec)
		}
		if len(rows) > 0 {
			sheets = append(sheets, parsedSheet{Name: "CSV", Rows: rows})
		}
		return sheets, nil
	}

	f, err := excelize.OpenReader(bytes.NewReader(data), excelize.Options{
		UnzipSizeLimit:    64 << 20,
		UnzipXMLSizeLimit: 32 << 20,
	})
	if err != nil {
		return nil, fmt.Errorf("解析 Excel 文件失败: %w", err)
	}
	defer f.Close()

	for _, name := range f.GetSheetList() {
		rowsIter, err := f.Rows(name)
		if err != nil {
			continue
		}
		var rows [][]string
		for rowsIter.Next() {
			cols, colErr := rowsIter.Columns()
			if colErr != nil {
				_ = rowsIter.Close()
				return nil, fmt.Errorf("读取工作表 %s 失败: %w", name, colErr)
			}
			if len(cols) > maxImportColsPerRow {
				_ = rowsIter.Close()
				return nil, fmt.Errorf("单行列数不能超过 %d 列", maxImportColsPerRow)
			}
			totalRows++
			totalCells += len(cols)
			if totalRows > maxImportRows {
				_ = rowsIter.Close()
				return nil, errors.New("单次导入最多支持 10,000 行记录")
			}
			if totalCells > maxImportCells {
				_ = rowsIter.Close()
				return nil, errors.New("导入数据单元格数量超过安全上限")
			}
			rows = append(rows, cols)
		}
		if rowErr := rowsIter.Error(); rowErr != nil {
			_ = rowsIter.Close()
			return nil, fmt.Errorf("读取工作表 %s 失败: %w", name, rowErr)
		}
		_ = rowsIter.Close()
		if len(rows) > 0 {
			sheets = append(sheets, parsedSheet{Name: name, Rows: rows})
		}
	}
	return sheets, nil
}

func buildHeaderIndex(header []string) map[string]int {
	idx := make(map[string]int, len(header))
	for i, h := range header {
		norm := strings.ToLower(strings.TrimSpace(h))
		if norm != "" {
			idx[norm] = i
		}
	}
	return idx
}

func cellByAliases(row []string, hdr map[string]int, aliases ...string) string {
	for _, a := range aliases {
		if i, ok := hdr[strings.ToLower(a)]; ok && i >= 0 && i < len(row) {
			if v := strings.TrimSpace(row[i]); v != "" {
				return v
			}
		}
	}
	return ""
}

func hasHeaderAlias(hdr map[string]int, aliases ...string) bool {
	for _, a := range aliases {
		if _, ok := hdr[strings.ToLower(a)]; ok {
			return true
		}
	}
	return false
}

func (s *EnterpriseService) ensureEnterpriseByName(user *model.User, name, creditCode, status, source string) (*model.Enterprise, bool, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, false, errors.New("企业名称为空")
	}
	var ent model.Enterprise
	if err := s.db.Where("name = ?", name).First(&ent).Error; err == nil {
		return &ent, false, nil
	}
	created, err := s.CreateEnterprise(user, EnterpriseInput{
		Name:       name,
		CreditCode: creditCode,
		Status:     status,
		Source:     source,
	})
	if err != nil {
		return nil, false, err
	}
	return created, true, nil
}

func (s *EnterpriseService) upsertImportedEnterprise(user *model.User, in EnterpriseInput) (bool, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return false, errors.New("企业名称为空")
	}
	var existing model.Enterprise
	if err := s.db.Where("name = ?", name).First(&existing).Error; err == nil {
		changed := false
		fill := func(dst *string, val string) {
			if strings.TrimSpace(*dst) == "" && strings.TrimSpace(val) != "" {
				*dst = strings.TrimSpace(val)
				changed = true
			}
		}
		fill(&existing.CreditCode, in.CreditCode)
		fill(&existing.LegalPerson, in.LegalPerson)
		fill(&existing.RegCapital, in.RegCapital)
		fill(&existing.Status, in.Status)
		fill(&existing.Industry, in.Industry)
		fill(&existing.Region, in.Region)
		fill(&existing.Website, in.Website)
		fill(&existing.Tags, in.Tags)
		fill(&existing.Notes, in.Notes)
		if changed {
			if err := s.db.Save(&existing).Error; err != nil {
				return false, err
			}
		}
		return false, nil
	}
	if _, err := s.CreateEnterprise(user, in); err != nil {
		return false, err
	}
	return true, nil
}

func classifyImportSheet(sheetName string, hdr map[string]int) string {
	lowerSheet := strings.ToLower(sheetName)
	sheetLooksRelation := strings.Contains(lowerSheet, "关系") ||
		strings.Contains(lowerSheet, "投资") ||
		strings.Contains(lowerSheet, "控股") ||
		strings.Contains(lowerSheet, "分支") ||
		strings.Contains(lowerSheet, "股东") ||
		strings.Contains(lowerSheet, "子公司")
	hasParentCol := hasHeaderAlias(hdr, "母公司", "parent_name", "parent", "主体企业", "关联来源", "来源", "from", "投资方", "股东名称", "股东")
	hasChildCol := hasHeaderAlias(hdr, "子公司", "child_name", "child", "被投资企业", "关联企业", "投资企业", "控股企业", "分支机构")
	hasAnyEntityCol := hasChildCol || hasHeaderAlias(hdr, "企业名称", "公司名称", "name", "股东名称", "股东")

	if (hasParentCol && hasChildCol) || (sheetLooksRelation && hasAnyEntityCol) {
		return "relation"
	}
	if hasHeaderAlias(hdr, "域名", "domain", "备案号", "网站备案/许可证号", "service_license", "main_license") ||
		strings.Contains(lowerSheet, "icp") || strings.Contains(lowerSheet, "备案") {
		return "icp"
	}
	if hasHeaderAlias(hdr, "企业名称", "公司名称", "name", "统一社会信用代码", "credit_code", "法定代表人") ||
		strings.Contains(lowerSheet, "企业") {
		return "enterprise"
	}
	return ""
}

func sheetKindOrder(kind string) int {
	switch kind {
	case "enterprise":
		return 0
	case "relation":
		return 1
	case "icp":
		return 2
	default:
		return 3
	}
}

// explicitParentAliases are columns that always hold a company name; they are taken verbatim
// (English names such as "IBM" included). ambiguousSourceAliases may instead hold only the data
// platform an exporter pulled the row from, so they alone go through the source heuristics.
var explicitParentAliases = []string{"母公司", "parent_name", "parent", "主体企业", "上级企业", "上级单位", "所属企业", "投资方"}

var ambiguousSourceAliases = []string{"投资来源", "关联来源", "信息关联", "关联信息", "来源", "from", "infrom"}

// dataSourceTokens are values of a 来源-style column that identify the data platform rather
// than a company. Treating them as parent names created a bogus "aiqicha" enterprise that
// owned every imported subsidiary.
var dataSourceTokens = []string{
	"aiqicha", "爱企查", "tianyancha", "天眼查", "tyc", "qcc", "企查查", "qichacha", "kuaicha", "快查",
	"xiaolanben", "小蓝本", "xlb", "riskbird", "风鸟", "qimai", "七麦", "chinaz", "站长之家", "enscan",
	"beian", "miit", "工信部", "all", "api",
}

var relationLabelPrefixes = []string{"对外投资", "控股企业", "分支机构", "分支信息", "投资信息", "股东信息", "投资", "控股", "分支", "股东"}

// sanitizeRelationCompanyCell keeps a 来源/关联 cell only when it actually names a company,
// stripping exporter decorations such as "aiqicha:对外投资 XX有限公司".
func sanitizeRelationCompanyCell(raw string) string {
	v := strings.TrimSpace(raw)
	if v == "" {
		return ""
	}
	// Take the last segment of "source | label | company"-style values.
	for _, sep := range []string{"|", "｜", "->", "→", ">", ":", "："} {
		if idx := strings.LastIndex(v, sep); idx >= 0 {
			v = strings.TrimSpace(v[idx+len(sep):])
		}
	}
	for _, lbl := range relationLabelPrefixes {
		// Only strip a label that is separated from the name ("对外投资 XX公司"), never the
		// leading characters of a real name such as "投资控股有限公司".
		if rest := strings.TrimPrefix(v, lbl); rest != v && strings.TrimLeft(rest, " \t\u3000") != rest {
			if r := strings.TrimSpace(rest); r != "" {
				v = r
			}
			break
		}
	}
	lower := strings.ToLower(v)
	for _, tok := range dataSourceTokens {
		if lower == tok {
			return ""
		}
	}
	if containsHan(v) {
		if utf8.RuneCountInString(v) < 4 {
			return ""
		}
		return v
	}
	// Non-Chinese names must at least look like an organisation.
	for _, kw := range []string{"ltd", "limited", "inc", "corp", "co.", "llc", "gmbh", "group", "company", "university"} {
		if strings.Contains(lower, kw) {
			return v
		}
	}
	return ""
}

// firstCompanyCell returns the first usable company name among aliases, in order. Aliases in
// ambiguousSourceAliases are sanitized (platform names skipped); all others are explicit
// company fields and are returned as written.
func firstCompanyCell(row []string, hdr map[string]int, aliases ...string) string {
	ambiguous := make(map[string]bool, len(ambiguousSourceAliases))
	for _, a := range ambiguousSourceAliases {
		ambiguous[a] = true
	}
	for _, a := range aliases {
		v := cellByAliases(row, hdr, a)
		if ambiguous[a] {
			v = sanitizeRelationCompanyCell(v)
		}
		if v != "" {
			return v
		}
	}
	return ""
}

// resolveRelationEndpoints maps one relation row to (parent, child). When a non-shareholder row
// carries no usable parent column (typical for ENScan 对外投资/控股企业/分支机构 sheets), the
// parent is inferred from namePool by registered-name convention (so a deep export's
// "XX子公司深圳分公司" lands under "XX子公司"), falling back to defaultRootName.
func resolveRelationEndpoints(isShareholderSheet bool, row []string, hdr map[string]int, defaultRootName string, namePool []string) (parentName, childName string) {
	if isShareholderSheet {
		parentName = cellByAliases(row, hdr, "股东名称", "股东", "投资方", "母公司", "parent_name", "parent")
		childName = firstCompanyCell(row, hdr, "主体企业", "关联来源", "信息关联", "来源", "from", "被投资企业", "子公司", "child_name", "child", "企业名称", "公司名称")
		if childName == "" {
			childName = defaultRootName
		}
	} else {
		parentName = firstCompanyCell(row, hdr, append(append([]string{}, explicitParentAliases...), ambiguousSourceAliases...)...)
		childName = cellByAliases(row, hdr, "子公司", "child_name", "child", "被投资企业", "控股企业", "关联企业", "投资企业", "分支机构", "企业名称", "公司名称")
		if parentName == "" {
			parentName = inferParentByName(strings.TrimSpace(childName), namePool)
		}
		if parentName == "" {
			parentName = defaultRootName
		}
	}
	return strings.TrimSpace(parentName), strings.TrimSpace(childName)
}

// collectImportNamePool gathers every company name of the workbook (enterprise sheets and the
// child column of relation sheets) for second-level parent inference.
func collectImportNamePool(sheets []parsedSheet, kinds map[string]string, hdrs map[string]map[string]int) []string {
	seen := map[string]bool{}
	out := make([]string, 0)
	for _, sh := range sheets {
		kind := kinds[sh.Name]
		hdr := hdrs[sh.Name]
		if (kind != "enterprise" && kind != "relation") || strings.Contains(strings.ToLower(sh.Name), "股东") {
			continue
		}
		for _, row := range sh.Rows[1:] {
			var n string
			if kind == "enterprise" {
				n = cellByAliases(row, hdr, "企业名称", "公司名称", "name")
			} else {
				n = cellByAliases(row, hdr, "子公司", "child_name", "child", "被投资企业", "控股企业", "关联企业", "投资企业", "分支机构", "企业名称", "公司名称")
			}
			n = strings.TrimSpace(n)
			if n != "" && !seen[n] {
				seen[n] = true
				out = append(out, n)
			}
		}
	}
	return out
}

func (s *EnterpriseService) ImportSpreadsheet(user *model.User, filename string, data []byte) (*EnterpriseImportResult, error) {
	sheets, err := parseSpreadsheetRows(filename, data)
	if err != nil {
		return nil, err
	}
	if len(sheets) == 0 {
		return nil, errors.New("上传文件中未读取到有效工作表数据")
	}

	type classifiedSheet struct {
		sheet parsedSheet
		hdr   map[string]int
		kind  string
	}
	var ordered []classifiedSheet
	for _, sh := range sheets {
		if len(sh.Rows) < 2 {
			continue
		}
		hdr := buildHeaderIndex(sh.Rows[0])
		kind := classifyImportSheet(sh.Name, hdr)
		if kind == "" {
			continue
		}
		ordered = append(ordered, classifiedSheet{sheet: sh, hdr: hdr, kind: kind})
	}
	sort.SliceStable(ordered, func(i, j int) bool {
		return sheetKindOrder(ordered[i].kind) < sheetKindOrder(ordered[j].kind)
	})
	kinds := make(map[string]string, len(ordered))
	hdrs := make(map[string]map[string]int, len(ordered))
	poolSheets := make([]parsedSheet, 0, len(ordered))
	for _, it := range ordered {
		kinds[it.sheet.Name] = it.kind
		hdrs[it.sheet.Name] = it.hdr
		poolSheets = append(poolSheets, it.sheet)
	}
	namePool := collectImportNamePool(poolSheets, kinds, hdrs)

	res := &EnterpriseImportResult{}
	defaultRootName := ""

	for _, item := range ordered {
		sheetName := item.sheet.Name
		rows := item.sheet.Rows
		hdr := item.hdr
		lowerSheet := strings.ToLower(sheetName)
		isShareholderSheet := strings.Contains(lowerSheet, "股东")
		res.SheetsProcessed = append(res.SheetsProcessed, sheetName)

		for _, row := range rows[1:] {
			switch item.kind {
			case "relation":
				parentName, childName := resolveRelationEndpoints(isShareholderSheet, row, hdr, defaultRootName, namePool)
				if parentName == "" || childName == "" || strings.EqualFold(parentName, childName) {
					res.Skipped++
					continue
				}
				pEnt, pNew, err := s.ensureEnterpriseByName(user, parentName, "", "", "import")
				if err != nil {
					res.Skipped++
					continue
				}
				if pNew {
					res.EnterprisesCreated++
				}
				cEnt, cNew, err := s.ensureEnterpriseByName(user, childName, cellByAliases(row, hdr, "信用代码", "credit_code", "统一社会信用代码"), "", "import")
				if err != nil {
					res.Skipped++
					continue
				}
				if cNew {
					res.EnterprisesCreated++
				}
				ratio := parseHoldingRatio(cellByAliases(row, hdr, "持股比例", "holding_ratio", "投资比例", "占比", "出资比例"))
				relType := cellByAliases(row, hdr, "关系类型", "relation_type")
				if relType == "" && strings.Contains(lowerSheet, "分支") {
					relType = "branch"
				}
				// CreateRelation upserts, so only count an edge as created when it did not exist before.
				var existed int64
				s.db.Model(&model.EnterpriseRelation{}).Where("parent_id = ? AND child_id = ?", pEnt.ID, cEnt.ID).Count(&existed)
				if _, err := s.CreateRelation(pEnt.ID, cEnt.ID, relType, ratio, cellByAliases(row, hdr, "认缴出资", "invest_amount", "出资金额"), cellByAliases(row, hdr, "备注", "notes"), "import"); err == nil {
					if existed == 0 {
						res.RelationsCreated++
					}
				} else {
					res.Skipped++
				}

			case "icp":
				dom := cellByAliases(row, hdr, "域名", "domain", "网址", "domainname")
				if dom == "" {
					res.Skipped++
					continue
				}
				compName := cellByAliases(row, hdr, "主办单位", "主办单位名称", "企业名称", "公司名称", "company_name", "unitname", "关联企业")
				if compName != "" {
					if _, cNew, err := s.ensureEnterpriseByName(user, compName, "", "", "import"); err == nil && cNew {
						res.EnterprisesCreated++
					}
				}
				_, isNew, err := s.upsertICPRecord(user, ICPRecordInput{
					CompanyName:    compName,
					Domain:         dom,
					MainLicense:    cellByAliases(row, hdr, "主体备案号", "main_license", "mainlicence"),
					ServiceLicense: cellByAliases(row, hdr, "备案号", "网站备案/许可证号", "service_license", "servicelicence", "icp"),
					SiteName:       cellByAliases(row, hdr, "网站名称", "site_name", "sitename"),
					CompanyType:    cellByAliases(row, hdr, "单位性质", "company_type", "naturename"),
					AuditTime:      cellByAliases(row, hdr, "审核日期", "audit_time", "updaterecordtime"),
					Source:         "import",
				})
				if err != nil {
					res.Skipped++
					continue
				}
				if isNew {
					res.ICPCreated++
				}

			case "enterprise":
				name := cellByAliases(row, hdr, "企业名称", "公司名称", "name")
				if name == "" {
					res.Skipped++
					continue
				}
				if defaultRootName == "" {
					defaultRootName = name
				}
				created, err := s.upsertImportedEnterprise(user, EnterpriseInput{
					Name:        name,
					CreditCode:  cellByAliases(row, hdr, "统一社会信用代码", "信用代码", "credit_code"),
					LegalPerson: cellByAliases(row, hdr, "法定代表人", "法人", "legal_person"),
					RegCapital:  cellByAliases(row, hdr, "注册资本", "reg_capital"),
					Status:      cellByAliases(row, hdr, "经营状态", "状态", "status"),
					Industry:    cellByAliases(row, hdr, "所属行业", "行业", "industry"),
					Region:      cellByAliases(row, hdr, "所属地区", "地区", "省份", "region"),
					Website:     cellByAliases(row, hdr, "官网", "网址", "website"),
					Tags:        cellByAliases(row, hdr, "标签", "tags"),
					Notes:       cellByAliases(row, hdr, "备注", "notes"),
					Source:      "import",
				})
				if err != nil {
					res.Skipped++
				} else if created {
					res.EnterprisesCreated++
				}
			}
		}
	}

	return res, nil
}

func (s *EnterpriseService) BuildImportTemplateXLSX() ([]byte, error) {
	f := excelize.NewFile()
	defer f.Close()

	// Sheet 1: 企业清单
	s1 := "企业清单"
	_ = f.SetSheetName("Sheet1", s1)
	_ = f.SetSheetRow(s1, "A1", &[]string{"企业名称", "统一社会信用代码", "法定代表人", "注册资本", "经营状态", "所属行业", "所属地区", "官网", "标签", "备注"})
	_ = f.SetSheetRow(s1, "A2", &[]string{"示例集团有限公司", "91110000000000001A", "张三", "10000万元", "存续", "软件与信息技术", "北京市", "example.com", "核心集团", "示例主企业"})
	_ = f.SetSheetRow(s1, "A3", &[]string{"示例云计算科技有限公司", "91310000000000002B", "李四", "5000万元", "存续", "云计算", "上海市", "cloud.example.com", "子公司", "示例子公司"})

	// Sheet 2: 股权关系
	s2 := "股权关系"
	_, _ = f.NewSheet(s2)
	_ = f.SetSheetRow(s2, "A1", &[]string{"母公司", "子公司", "关系类型", "持股比例", "认缴出资", "备注"})
	_ = f.SetSheetRow(s2, "A2", &[]string{"示例集团有限公司", "示例云计算科技有限公司", "investment", "100%", "5000万元", "全资控股"})

	// Sheet 3: ICP备案
	s3 := "ICP备案"
	_, _ = f.NewSheet(s3)
	_ = f.SetSheetRow(s3, "A1", &[]string{"主办单位", "域名", "主体备案号", "网站备案/许可证号", "网站名称", "单位性质", "审核日期"})
	_ = f.SetSheetRow(s3, "A2", &[]string{"示例集团有限公司", "example.com", "京ICP备2024000001号", "京ICP备2024000001号-1", "示例集团官网", "企业", "2024-06-01"})

	buf, err := f.WriteToBuffer()
	if err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func (s *EnterpriseService) ExportICPRecords(records []model.ICPRecord, format string) ([]byte, string, string, error) {
	ts := time.Now().Format("20060102-150405")
	if strings.EqualFold(format, "csv") {
		var buf bytes.Buffer
		buf.Write([]byte{0xEF, 0xBB, 0xBF})
		w := csv.NewWriter(&buf)
		_ = w.Write([]string{"主办单位", "域名", "主体备案号", "网站备案/许可证号", "网站名称", "单位性质", "审核日期", "来源"})
		for _, r := range records {
			_ = w.Write([]string{
				SanitizeSpreadsheetCell(r.CompanyName),
				SanitizeSpreadsheetCell(r.Domain),
				SanitizeSpreadsheetCell(r.MainLicense),
				SanitizeSpreadsheetCell(r.ServiceLicense),
				SanitizeSpreadsheetCell(r.SiteName),
				SanitizeSpreadsheetCell(r.CompanyType),
				SanitizeSpreadsheetCell(r.AuditTime),
				SanitizeSpreadsheetCell(r.Source),
			})
		}
		w.Flush()
		return buf.Bytes(), "text/csv; charset=utf-8", fmt.Sprintf("vesperlens-icp-%s.csv", ts), w.Error()
	}

	f := excelize.NewFile()
	defer f.Close()
	sheet := "ICP备案清单"
	_ = f.SetSheetName("Sheet1", sheet)
	headers := []string{"主办单位", "域名", "主体备案号", "网站备案/许可证号", "网站名称", "单位性质", "审核日期", "来源"}
	for idx, h := range headers {
		col, _ := excelize.ColumnNumberToName(idx + 1)
		_ = f.SetCellValue(sheet, col+"1", h)
		_ = f.SetColWidth(sheet, col, col, 22)
	}
	for rowIdx, r := range records {
		rowNum := rowIdx + 2
		vals := []string{
			SanitizeSpreadsheetCell(r.CompanyName),
			SanitizeSpreadsheetCell(r.Domain),
			SanitizeSpreadsheetCell(r.MainLicense),
			SanitizeSpreadsheetCell(r.ServiceLicense),
			SanitizeSpreadsheetCell(r.SiteName),
			SanitizeSpreadsheetCell(r.CompanyType),
			SanitizeSpreadsheetCell(r.AuditTime),
			SanitizeSpreadsheetCell(r.Source),
		}
		for cIdx, v := range vals {
			cell, _ := excelize.CoordinatesToCellName(cIdx+1, rowNum)
			_ = f.SetCellValue(sheet, cell, v)
		}
	}
	buf, err := f.WriteToBuffer()
	if err != nil {
		return nil, "", "", err
	}
	return buf.Bytes(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fmt.Sprintf("vesperlens-icp-%s.xlsx", ts), nil
}
