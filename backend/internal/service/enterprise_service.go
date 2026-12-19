package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"cyberlens/internal/model"
	"cyberlens/internal/provider"

	"golang.org/x/net/idna"
	"gorm.io/gorm"
)

const enterpriseRelationLockKey int64 = 0x4359424552454E54

type EnterpriseService struct {
	db          *gorm.DB
	registry    *provider.Registry
	providerSvc *ProviderService
	searchSvc   *SearchService
	relMu       sync.Mutex
}

func NewEnterpriseService(db *gorm.DB, reg *provider.Registry, providerSvc *ProviderService, searchSvc *SearchService) *EnterpriseService {
	return &EnterpriseService{
		db:          db,
		registry:    reg,
		providerSvc: providerSvc,
		searchSvc:   searchSvc,
	}
}

type EnterpriseInput struct {
	Name        string `json:"name"`
	CreditCode  string `json:"credit_code"`
	LegalPerson string `json:"legal_person"`
	RegCapital  string `json:"reg_capital"`
	Status      string `json:"status"`
	Industry    string `json:"industry"`
	Region      string `json:"region"`
	Website     string `json:"website"`
	Tags        string `json:"tags"`
	Notes       string `json:"notes"`
	Source      string `json:"source"`
}

type EnterpriseDetail struct {
	Enterprise model.Enterprise          `json:"enterprise"`
	Relations  []EnterpriseRelationBrief `json:"relations"`
	ICPRecords []model.ICPRecord         `json:"icp_records"`
	AssetCount int64                     `json:"asset_count"`
}

type EnterpriseRelationBrief struct {
	ID           uint    `json:"id"`
	ParentID     uint    `json:"parent_id"`
	ParentName   string  `json:"parent_name"`
	ChildID      uint    `json:"child_id"`
	ChildName    string  `json:"child_name"`
	RelationType string  `json:"relation_type"`
	HoldingRatio float64 `json:"holding_ratio"`
	InvestAmount string  `json:"invest_amount"`
	Notes        string  `json:"notes"`
}

type EquityGraphNode struct {
	ID              uint   `json:"id"`
	Name            string `json:"name"`
	CreditCode      string `json:"credit_code"`
	LegalPerson     string `json:"legal_person"`
	RegCapital      string `json:"reg_capital"`
	Status          string `json:"status"`
	Region          string `json:"region"`
	Depth           int    `json:"depth"`
	ParentCount     int64  `json:"parent_count"`
	SubsidiaryCount int64  `json:"subsidiary_count"`
	ICPCount        int64  `json:"icp_count"`
	AssetCount      int64  `json:"asset_count"`
}

type EquityGraphEdge struct {
	ID           uint    `json:"id"`
	ParentID     uint    `json:"parent_id"`
	ChildID      uint    `json:"child_id"`
	RelationType string  `json:"relation_type"`
	HoldingRatio float64 `json:"holding_ratio"`
	InvestAmount string  `json:"invest_amount"`
}

type EquityGraphResponse struct {
	RootID uint              `json:"root_id"`
	Nodes  []EquityGraphNode `json:"nodes"`
	Edges  []EquityGraphEdge `json:"edges"`
}

type EnterprisesPage struct {
	Items    []model.Enterprise `json:"items"`
	Total    int64              `json:"total"`
	Page     int                `json:"page"`
	PageSize int                `json:"page_size"`
}

type EnterpriseAssetsPage struct {
	Items    []model.EnterpriseAsset `json:"items"`
	Total    int64                   `json:"total"`
	Page     int                     `json:"page"`
	PageSize int                     `json:"page_size"`
}

func (s *EnterpriseService) buildEnterpriseFilterQuery(q string) *gorm.DB {
	tx := s.db.Model(&model.Enterprise{})
	if kw := strings.TrimSpace(q); kw != "" {
		like := "%" + kw + "%"
		tx = tx.Where("name ILIKE ? OR credit_code ILIKE ? OR legal_person ILIKE ? OR region ILIKE ? OR tags ILIKE ?", like, like, like, like, like)
	}
	return tx
}

func (s *EnterpriseService) populateEnterpriseCounts(list []model.Enterprise) {
	if len(list) == 0 {
		return
	}

	ids := make([]uint, 0, len(list))
	for _, e := range list {
		ids = append(ids, e.ID)
	}

	type cntRow struct {
		Key   uint
		Count int64
	}
	parentMap := make(map[uint]int64, len(ids))
	subMap := make(map[uint]int64, len(ids))
	icpMap := make(map[uint]int64, len(ids))
	assetMap := make(map[uint]int64, len(ids))

	var parentRows, subRows, icpRows, assetRows []cntRow
	_ = s.db.Model(&model.EnterpriseRelation{}).
		Select("child_id AS key, COUNT(*) AS count").
		Where("child_id IN ?", ids).
		Group("child_id").
		Scan(&parentRows).Error
	for _, r := range parentRows {
		parentMap[r.Key] = r.Count
	}

	_ = s.db.Model(&model.EnterpriseRelation{}).
		Select("parent_id AS key, COUNT(*) AS count").
		Where("parent_id IN ?", ids).
		Group("parent_id").
		Scan(&subRows).Error
	for _, r := range subRows {
		subMap[r.Key] = r.Count
	}

	_ = s.db.Model(&model.ICPRecord{}).
		Select("enterprise_id AS key, COUNT(*) AS count").
		Where("enterprise_id IN ?", ids).
		Group("enterprise_id").
		Scan(&icpRows).Error
	for _, r := range icpRows {
		icpMap[r.Key] = r.Count
	}

	_ = s.db.Model(&model.EnterpriseAsset{}).
		Select("enterprise_id AS key, COUNT(*) AS count").
		Where("enterprise_id IN ?", ids).
		Group("enterprise_id").
		Scan(&assetRows).Error
	for _, r := range assetRows {
		assetMap[r.Key] = r.Count
	}

	for i := range list {
		id := list[i].ID
		list[i].ParentCount = parentMap[id]
		list[i].SubsidiaryCount = subMap[id]
		list[i].ICPCount = icpMap[id]
		list[i].AssetCount = assetMap[id]
	}
}

func (s *EnterpriseService) ListEnterprises(q string) ([]model.Enterprise, error) {
	list := make([]model.Enterprise, 0)
	if err := s.buildEnterpriseFilterQuery(q).Order("updated_at desc, id desc").Find(&list).Error; err != nil {
		return nil, err
	}
	s.populateEnterpriseCounts(list)
	return list, nil
}

func (s *EnterpriseService) ListEnterprisesPaged(q string, page, pageSize int) (*EnterprisesPage, error) {
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 200 {
		pageSize = 200
	}
	var total int64
	if err := s.buildEnterpriseFilterQuery(q).Count(&total).Error; err != nil {
		return nil, err
	}
	items := make([]model.Enterprise, 0)
	offset := (page - 1) * pageSize
	if total > 0 && int64(offset) < total {
		if err := s.buildEnterpriseFilterQuery(q).
			Order("updated_at desc, id desc").
			Offset(offset).
			Limit(pageSize).
			Find(&items).Error; err != nil {
			return nil, err
		}
		s.populateEnterpriseCounts(items)
	}
	return &EnterprisesPage{
		Items:    items,
		Total:    total,
		Page:     page,
		PageSize: pageSize,
	}, nil
}

func (s *EnterpriseService) GetEnterprise(id uint) (*EnterpriseDetail, error) {
	var ent model.Enterprise
	if err := s.db.First(&ent, id).Error; err != nil {
		return nil, errors.New("企业不存在")
	}

	var rels []model.EnterpriseRelation
	_ = s.db.Where("parent_id = ? OR child_id = ?", id, id).Order("holding_ratio desc, id asc").Find(&rels).Error

	entIDs := map[uint]bool{id: true}
	for _, r := range rels {
		entIDs[r.ParentID] = true
		entIDs[r.ChildID] = true
	}
	allIDs := make([]uint, 0, len(entIDs))
	for k := range entIDs {
		allIDs = append(allIDs, k)
	}
	var relatedEnts []model.Enterprise
	_ = s.db.Where("id IN ?", allIDs).Find(&relatedEnts).Error
	nameMap := make(map[uint]string, len(relatedEnts))
	for _, e := range relatedEnts {
		nameMap[e.ID] = e.Name
	}

	briefs := make([]EnterpriseRelationBrief, 0, len(rels))
	for _, r := range rels {
		briefs = append(briefs, EnterpriseRelationBrief{
			ID:           r.ID,
			ParentID:     r.ParentID,
			ParentName:   nameMap[r.ParentID],
			ChildID:      r.ChildID,
			ChildName:    nameMap[r.ChildID],
			RelationType: r.RelationType,
			HoldingRatio: r.HoldingRatio,
			InvestAmount: r.InvestAmount,
			Notes:        r.Notes,
		})
	}

	icps := make([]model.ICPRecord, 0)
	_ = s.db.Where("enterprise_id = ? OR company_name = ?", id, ent.Name).Order("updated_at desc").Find(&icps).Error

	var assetCnt int64
	_ = s.db.Model(&model.EnterpriseAsset{}).Where("enterprise_id = ?", id).Count(&assetCnt).Error

	ent.ICPCount = int64(len(icps))
	ent.AssetCount = assetCnt
	for _, r := range rels {
		if r.ParentID == id {
			ent.SubsidiaryCount++
		}
		if r.ChildID == id {
			ent.ParentCount++
		}
	}

	return &EnterpriseDetail{
		Enterprise: ent,
		Relations:  briefs,
		ICPRecords: icps,
		AssetCount: assetCnt,
	}, nil
}

func (s *EnterpriseService) CreateEnterprise(user *model.User, in EnterpriseInput) (*model.Enterprise, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return nil, errors.New("企业名称不能为空")
	}
	var existing model.Enterprise
	if err := s.db.Where("name = ?", name).First(&existing).Error; err == nil {
		return nil, fmt.Errorf("企业「%s」已存在", name)
	}
	status := strings.TrimSpace(in.Status)
	if status == "" {
		status = "存续"
	}
	source := strings.TrimSpace(in.Source)
	if source == "" {
		source = "manual"
	}
	actor := ""
	if user != nil {
		actor = user.Username
	}
	ent := &model.Enterprise{
		Name:        name,
		CreditCode:  strings.TrimSpace(in.CreditCode),
		LegalPerson: strings.TrimSpace(in.LegalPerson),
		RegCapital:  strings.TrimSpace(in.RegCapital),
		Status:      status,
		Industry:    strings.TrimSpace(in.Industry),
		Region:      strings.TrimSpace(in.Region),
		Website:     strings.TrimSpace(in.Website),
		Tags:        strings.TrimSpace(in.Tags),
		Notes:       strings.TrimSpace(in.Notes),
		Source:      source,
		CreatedBy:   actor,
	}
	if err := s.db.Create(ent).Error; err != nil {
		return nil, err
	}
	// Link orphaned ICP records matching this enterprise name
	_ = s.db.Model(&model.ICPRecord{}).
		Where("enterprise_id IS NULL AND company_name = ?", ent.Name).
		Update("enterprise_id", ent.ID).Error
	return ent, nil
}

func (s *EnterpriseService) UpdateEnterprise(id uint, in EnterpriseInput) (*model.Enterprise, error) {
	var ent model.Enterprise
	if err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.First(&ent, id).Error; err != nil {
			return errors.New("企业不存在")
		}
		oldName := ent.Name
		if n := strings.TrimSpace(in.Name); n != "" && n != ent.Name {
			var dup model.Enterprise
			if err := tx.Where("name = ? AND id <> ?", n, id).First(&dup).Error; err == nil {
				return fmt.Errorf("企业「%s」已存在", n)
			}
			ent.Name = n
		}
		ent.CreditCode = strings.TrimSpace(in.CreditCode)
		ent.LegalPerson = strings.TrimSpace(in.LegalPerson)
		ent.RegCapital = strings.TrimSpace(in.RegCapital)
		if st := strings.TrimSpace(in.Status); st != "" {
			ent.Status = st
		}
		ent.Industry = strings.TrimSpace(in.Industry)
		ent.Region = strings.TrimSpace(in.Region)
		ent.Website = strings.TrimSpace(in.Website)
		ent.Tags = strings.TrimSpace(in.Tags)
		ent.Notes = strings.TrimSpace(in.Notes)
		if err := tx.Save(&ent).Error; err != nil {
			return err
		}
		if ent.Name != oldName {
			if err := tx.Model(&model.ICPRecord{}).
				Where("enterprise_id = ?", ent.ID).
				Update("company_name", ent.Name).Error; err != nil {
				return err
			}
			if err := tx.Model(&model.ICPRecord{}).
				Where("enterprise_id IS NULL AND company_name = ?", ent.Name).
				Update("enterprise_id", ent.ID).Error; err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return nil, err
	}
	return &ent, nil
}

func (s *EnterpriseService) DeleteEnterprise(id uint) error {
	return s.db.Transaction(func(tx *gorm.DB) error {
		var ent model.Enterprise
		if err := tx.First(&ent, id).Error; err != nil {
			return errors.New("企业不存在")
		}
		if err := tx.Where("parent_id = ? OR child_id = ?", id, id).Delete(&model.EnterpriseRelation{}).Error; err != nil {
			return err
		}
		if err := tx.Where("enterprise_id = ?", id).Delete(&model.EnterpriseAsset{}).Error; err != nil {
			return err
		}
		if err := tx.Model(&model.ICPRecord{}).Where("enterprise_id = ?", id).Update("enterprise_id", nil).Error; err != nil {
			return err
		}
		return tx.Delete(&ent).Error
	})
}

func (s *EnterpriseService) wouldCreateCycleTx(tx *gorm.DB, parentID, childID uint) (bool, error) {
	if parentID == childID {
		return true, nil
	}
	// Check if parentID is reachable starting from childID
	var all []model.EnterpriseRelation
	if err := tx.Select("parent_id, child_id").Find(&all).Error; err != nil {
		return false, err
	}
	adj := make(map[uint][]uint)
	for _, r := range all {
		adj[r.ParentID] = append(adj[r.ParentID], r.ChildID)
	}
	visited := map[uint]bool{childID: true}
	queue := []uint{childID}
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		for _, nxt := range adj[cur] {
			if nxt == parentID {
				return true, nil
			}
			if !visited[nxt] {
				visited[nxt] = true
				queue = append(queue, nxt)
			}
		}
	}
	return false, nil
}

func (s *EnterpriseService) CreateRelation(parentID, childID uint, relType string, holdingRatio float64, investAmount, notes, source string) (*model.EnterpriseRelation, error) {
	if parentID == 0 || childID == 0 {
		return nil, errors.New("请选择有效的母公司和子公司")
	}
	if parentID == childID {
		return nil, errors.New("不能将企业自身设为子公司")
	}

	relType = strings.ToLower(strings.TrimSpace(relType))
	if relType != "investment" && relType != "branch" && relType != "affiliate" {
		relType = "investment"
	}
	if holdingRatio < 0 {
		holdingRatio = 0
	}
	if holdingRatio > 100 {
		holdingRatio = 100
	}
	if source == "" {
		source = "manual"
	}

	s.relMu.Lock()
	defer s.relMu.Unlock()

	var resultRel *model.EnterpriseRelation
	if err := s.db.Transaction(func(tx *gorm.DB) error {
		if tx.Dialector.Name() == "postgres" {
			if err := tx.Exec("SELECT pg_advisory_xact_lock(?)", enterpriseRelationLockKey).Error; err != nil {
				return err
			}
		}

		var p, c model.Enterprise
		if err := tx.First(&p, parentID).Error; err != nil {
			return errors.New("母公司不存在")
		}
		if err := tx.First(&c, childID).Error; err != nil {
			return errors.New("子公司不存在")
		}
		hasCycle, err := s.wouldCreateCycleTx(tx, parentID, childID)
		if err != nil {
			return err
		}
		if hasCycle {
			return errors.New("该股权关联会形成环形持股闭环，请检查上下游方向")
		}

		var existing model.EnterpriseRelation
		if err := tx.Where("parent_id = ? AND child_id = ?", parentID, childID).First(&existing).Error; err == nil {
			existing.RelationType = relType
			existing.HoldingRatio = holdingRatio
			existing.InvestAmount = strings.TrimSpace(investAmount)
			existing.Notes = strings.TrimSpace(notes)
			if err := tx.Save(&existing).Error; err != nil {
				return err
			}
			resultRel = &existing
			return nil
		}

		rel := &model.EnterpriseRelation{
			ParentID:     parentID,
			ChildID:      childID,
			RelationType: relType,
			HoldingRatio: holdingRatio,
			InvestAmount: strings.TrimSpace(investAmount),
			Depth:        1,
			Source:       source,
			Notes:        strings.TrimSpace(notes),
		}
		if err := tx.Create(rel).Error; err != nil {
			return err
		}
		resultRel = rel
		return nil
	}); err != nil {
		return nil, err
	}
	return resultRel, nil
}

func (s *EnterpriseService) DeleteRelation(relID uint) error {
	res := s.db.Delete(&model.EnterpriseRelation{}, relID)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return errors.New("关联记录不存在")
	}
	return nil
}

func buildEquityGraphTraversal(rootID uint, allRels []model.EnterpriseRelation, maxDepth int, minRatio float64, direction string) (map[uint]int, []EquityGraphEdge) {
	if maxDepth <= 0 {
		maxDepth = 3
	}
	if maxDepth > 5 {
		maxDepth = 5
	}
	dir := strings.ToLower(strings.TrimSpace(direction))
	if dir != "down" && dir != "up" && dir != "both" {
		dir = "both"
	}

	byParent := make(map[uint][]model.EnterpriseRelation)
	byChild := make(map[uint][]model.EnterpriseRelation)
	for _, r := range allRels {
		if minRatio > 0 && r.HoldingRatio < minRatio {
			continue
		}
		byParent[r.ParentID] = append(byParent[r.ParentID], r)
		byChild[r.ChildID] = append(byChild[r.ChildID], r)
	}

	depthMap := map[uint]int{rootID: 0}

	if dir == "down" || dir == "both" {
		queue := []uint{rootID}
		for len(queue) > 0 {
			cur := queue[0]
			queue = queue[1:]
			curDepth := depthMap[cur]
			if curDepth >= maxDepth {
				continue
			}
			for _, r := range byParent[cur] {
				if _, seen := depthMap[r.ChildID]; !seen {
					depthMap[r.ChildID] = curDepth + 1
					queue = append(queue, r.ChildID)
				}
			}
		}
	}

	if dir == "up" || dir == "both" {
		queue := []uint{rootID}
		for len(queue) > 0 {
			cur := queue[0]
			queue = queue[1:]
			curDepth := depthMap[cur]
			if curDepth <= -maxDepth {
				continue
			}
			for _, r := range byChild[cur] {
				if _, seen := depthMap[r.ParentID]; !seen {
					depthMap[r.ParentID] = curDepth - 1
					queue = append(queue, r.ParentID)
				}
			}
		}
	}

	edges := make([]EquityGraphEdge, 0)
	edgeSeen := map[uint]bool{}
	for _, r := range allRels {
		if minRatio > 0 && r.HoldingRatio < minRatio {
			continue
		}
		_, hasP := depthMap[r.ParentID]
		_, hasC := depthMap[r.ChildID]
		if !hasP || !hasC || edgeSeen[r.ID] {
			continue
		}
		edgeSeen[r.ID] = true
		edges = append(edges, EquityGraphEdge{
			ID:           r.ID,
			ParentID:     r.ParentID,
			ChildID:      r.ChildID,
			RelationType: r.RelationType,
			HoldingRatio: r.HoldingRatio,
			InvestAmount: r.InvestAmount,
		})
	}
	return depthMap, edges
}

func (s *EnterpriseService) GetEquityGraph(rootID uint, maxDepth int, minRatio float64, direction string) (*EquityGraphResponse, error) {
	var root model.Enterprise
	if err := s.db.First(&root, rootID).Error; err != nil {
		return nil, errors.New("目标企业不存在")
	}

	var allRels []model.EnterpriseRelation
	_ = s.db.Order("holding_ratio desc, id asc").Find(&allRels).Error
	depthMap, edges := buildEquityGraphTraversal(root.ID, allRels, maxDepth, minRatio, direction)

	nodeIDs := make([]uint, 0, len(depthMap))
	for id := range depthMap {
		nodeIDs = append(nodeIDs, id)
	}
	var ents []model.Enterprise
	_ = s.db.Where("id IN ?", nodeIDs).Find(&ents).Error

	type cntRow struct {
		Key   uint
		Count int64
	}
	parentMap := make(map[uint]int64, len(nodeIDs))
	subMap := make(map[uint]int64, len(nodeIDs))
	icpMap := make(map[uint]int64, len(nodeIDs))
	assetMap := make(map[uint]int64, len(nodeIDs))
	var parentRows, subRows, icpRows, assetRows []cntRow
	_ = s.db.Model(&model.EnterpriseRelation{}).Select("child_id AS key, COUNT(*) AS count").Where("child_id IN ?", nodeIDs).Group("child_id").Scan(&parentRows).Error
	for _, r := range parentRows {
		parentMap[r.Key] = r.Count
	}
	_ = s.db.Model(&model.EnterpriseRelation{}).Select("parent_id AS key, COUNT(*) AS count").Where("parent_id IN ?", nodeIDs).Group("parent_id").Scan(&subRows).Error
	for _, r := range subRows {
		subMap[r.Key] = r.Count
	}
	_ = s.db.Model(&model.ICPRecord{}).Select("enterprise_id AS key, COUNT(*) AS count").Where("enterprise_id IN ?", nodeIDs).Group("enterprise_id").Scan(&icpRows).Error
	for _, r := range icpRows {
		icpMap[r.Key] = r.Count
	}
	_ = s.db.Model(&model.EnterpriseAsset{}).Select("enterprise_id AS key, COUNT(*) AS count").Where("enterprise_id IN ?", nodeIDs).Group("enterprise_id").Scan(&assetRows).Error
	for _, r := range assetRows {
		assetMap[r.Key] = r.Count
	}

	nodes := make([]EquityGraphNode, 0, len(ents))
	for _, e := range ents {
		nodes = append(nodes, EquityGraphNode{
			ID:              e.ID,
			Name:            e.Name,
			CreditCode:      e.CreditCode,
			LegalPerson:     e.LegalPerson,
			RegCapital:      e.RegCapital,
			Status:          e.Status,
			Region:          e.Region,
			Depth:           depthMap[e.ID],
			ParentCount:     parentMap[e.ID],
			SubsidiaryCount: subMap[e.ID],
			ICPCount:        icpMap[e.ID],
			AssetCount:      assetMap[e.ID],
		})
	}
	sort.Slice(nodes, func(i, j int) bool {
		if nodes[i].Depth != nodes[j].Depth {
			return nodes[i].Depth < nodes[j].Depth
		}
		return nodes[i].ID < nodes[j].ID
	})

	return &EquityGraphResponse{
		RootID: root.ID,
		Nodes:  nodes,
		Edges:  edges,
	}, nil
}

// --- ICP Filing Management & Dual-Channel Lookup ---

type ICPRecordInput struct {
	EnterpriseID   *uint  `json:"enterprise_id"`
	CompanyName    string `json:"company_name"`
	Domain         string `json:"domain"`
	MainLicense    string `json:"main_license"`
	ServiceLicense string `json:"service_license"`
	SiteName       string `json:"site_name"`
	CompanyType    string `json:"company_type"`
	AuditTime      string `json:"audit_time"`
	Source         string `json:"source"`
}

func (s *EnterpriseService) buildICPFilterQuery(q string, enterpriseID uint, source string) *gorm.DB {
	tx := s.db.Model(&model.ICPRecord{})
	if enterpriseID > 0 {
		tx = tx.Where("enterprise_id = ?", enterpriseID)
	}
	if src := strings.TrimSpace(source); src != "" && src != "all" {
		tx = tx.Where("source = ?", src)
	}
	if kw := strings.TrimSpace(q); kw != "" {
		like := "%" + kw + "%"
		tx = tx.Where("domain ILIKE ? OR company_name ILIKE ? OR main_license ILIKE ? OR service_license ILIKE ? OR site_name ILIKE ?", like, like, like, like, like)
	}
	return tx
}

type ICPRecordsPage struct {
	Items    []model.ICPRecord `json:"items"`
	Total    int64             `json:"total"`
	Page     int               `json:"page"`
	PageSize int               `json:"page_size"`
}

func (s *EnterpriseService) ListICPRecords(q string, enterpriseID uint, source string, limit int) ([]model.ICPRecord, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	list := make([]model.ICPRecord, 0)
	err := s.buildICPFilterQuery(q, enterpriseID, source).
		Order("updated_at desc, id desc").
		Limit(limit).
		Find(&list).Error
	return list, err
}

func (s *EnterpriseService) ListICPRecordsPaged(q string, enterpriseID uint, source string, page, pageSize int) (*ICPRecordsPage, error) {
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 50
	}
	if pageSize > 200 {
		pageSize = 200
	}
	var total int64
	if err := s.buildICPFilterQuery(q, enterpriseID, source).Count(&total).Error; err != nil {
		return nil, err
	}
	items := make([]model.ICPRecord, 0)
	offset := (page - 1) * pageSize
	if total > 0 && int64(offset) < total {
		if err := s.buildICPFilterQuery(q, enterpriseID, source).
			Order("updated_at desc, id desc").
			Offset(offset).
			Limit(pageSize).
			Find(&items).Error; err != nil {
			return nil, err
		}
	}
	return &ICPRecordsPage{
		Items:    items,
		Total:    total,
		Page:     page,
		PageSize: pageSize,
	}, nil
}

func (s *EnterpriseService) ListAllICPRecordsForExport(q string, enterpriseID uint, source string, maxRows int) ([]model.ICPRecord, error) {
	if maxRows <= 0 {
		maxRows = 50000
	}
	var total int64
	if err := s.buildICPFilterQuery(q, enterpriseID, source).Count(&total).Error; err != nil {
		return nil, err
	}
	if total == 0 {
		return nil, nil
	}
	if total > int64(maxRows) {
		return nil, fmt.Errorf("当前筛选命中 %d 条 ICP 记录，超过单次导出上限 (%d 条)，请先缩小筛选范围后再导出", total, maxRows)
	}

	const batchSize = 1000
	out := make([]model.ICPRecord, 0, int(total))
	var lastID uint
	for {
		tx := s.buildICPFilterQuery(q, enterpriseID, source)
		if lastID > 0 {
			tx = tx.Where("id < ?", lastID)
		}
		var chunk []model.ICPRecord
		if err := tx.Order("id desc").Limit(batchSize).Find(&chunk).Error; err != nil {
			return nil, err
		}
		if len(chunk) == 0 {
			break
		}
		out = append(out, chunk...)
		lastID = chunk[len(chunk)-1].ID
		if len(chunk) < batchSize {
			break
		}
	}
	return out, nil
}

func normalizeDomainClean(raw string) string {
	d := strings.ToLower(strings.TrimSpace(raw))
	d = strings.TrimPrefix(d, "http://")
	d = strings.TrimPrefix(d, "https://")
	if idx := strings.Index(d, "/"); idx >= 0 {
		d = d[:idx]
	}
	if idx := strings.Index(d, ":"); idx >= 0 {
		d = d[:idx]
	}
	return strings.Trim(d, ". ")
}

func (s *EnterpriseService) upsertICPRecord(user *model.User, in ICPRecordInput) (*model.ICPRecord, bool, error) {
	domain := normalizeDomainClean(in.Domain)
	if domain == "" {
		return nil, false, errors.New("备案域名不能为空")
	}
	companyName := strings.TrimSpace(in.CompanyName)
	entID := in.EnterpriseID
	if entID == nil && companyName != "" {
		var ent model.Enterprise
		if err := s.db.Where("name = ?", companyName).First(&ent).Error; err == nil {
			idCopy := ent.ID
			entID = &idCopy
		}
	}
	src := strings.TrimSpace(in.Source)
	if src == "" {
		src = "manual"
	}
	actor := ""
	if user != nil {
		actor = user.Username
	}
	svcLic := strings.TrimSpace(in.ServiceLicense)
	mainLic := strings.TrimSpace(in.MainLicense)
	if mainLic == "" && svcLic != "" {
		if idx := strings.LastIndex(svcLic, "-"); idx > 0 {
			mainLic = svcLic[:idx]
		} else {
			mainLic = svcLic
		}
	}

	var existing model.ICPRecord
	err := s.db.Where("domain = ? AND service_license = ?", domain, svcLic).First(&existing).Error
	if err == nil {
		if in.EnterpriseID != nil {
			existing.EnterpriseID = in.EnterpriseID
			if companyName == "" {
				var ent model.Enterprise
				if err := s.db.First(&ent, *in.EnterpriseID).Error; err == nil {
					companyName = ent.Name
				}
			}
		}
		if companyName != "" {
			if companyName != existing.CompanyName {
				existing.CompanyName = companyName
				if in.EnterpriseID == nil {
					// Reconcile EnterpriseID to the new owner (or nil if unmatched) so old enterprise links do not persist.
					existing.EnterpriseID = entID
				}
			} else if existing.EnterpriseID == nil && entID != nil {
				existing.EnterpriseID = entID
			}
		}
		if mainLic != "" {
			existing.MainLicense = mainLic
		}
		if strings.TrimSpace(in.SiteName) != "" {
			existing.SiteName = strings.TrimSpace(in.SiteName)
		}
		if strings.TrimSpace(in.CompanyType) != "" {
			existing.CompanyType = strings.TrimSpace(in.CompanyType)
		}
		if strings.TrimSpace(in.AuditTime) != "" {
			existing.AuditTime = strings.TrimSpace(in.AuditTime)
		}
		if err := s.db.Save(&existing).Error; err != nil {
			return nil, false, err
		}
		return &existing, false, nil
	}

	rec := &model.ICPRecord{
		EnterpriseID:   entID,
		CompanyName:    companyName,
		Domain:         domain,
		MainLicense:    mainLic,
		ServiceLicense: svcLic,
		SiteName:       strings.TrimSpace(in.SiteName),
		CompanyType:    strings.TrimSpace(in.CompanyType),
		AuditTime:      strings.TrimSpace(in.AuditTime),
		Source:         src,
		CreatedBy:      actor,
	}
	if err := s.db.Create(rec).Error; err != nil {
		return nil, false, err
	}
	return rec, true, nil
}

func (s *EnterpriseService) CreateICPRecord(user *model.User, in ICPRecordInput) (*model.ICPRecord, error) {
	rec, _, err := s.upsertICPRecord(user, in)
	return rec, err
}

func (s *EnterpriseService) DeleteICPRecord(id uint) error {
	res := s.db.Delete(&model.ICPRecord{}, id)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return errors.New("ICP 备案记录不存在")
	}
	return nil
}

type ICPLookupEngineReport struct {
	Provider  string `json:"provider"`
	QueryUsed string `json:"query_used"`
	RawHits   int    `json:"raw_hits"`
	Extracted int    `json:"extracted"`
	FromCache bool   `json:"from_cache"`
	Error     string `json:"error,omitempty"`
}

type ICPLookupResponse struct {
	Keyword       string                  `json:"keyword"`
	Mode          string                  `json:"mode"`
	Inserted      int                     `json:"inserted"`
	Updated       int                     `json:"updated"`
	Total         int                     `json:"total"`
	Records       []model.ICPRecord       `json:"records"`
	EngineReports []ICPLookupEngineReport `json:"engine_reports,omitempty"`
	Warnings      []string                `json:"warnings,omitempty"`
}

var (
	domainLabelRe    = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`)
	asciiTLDRe       = regexp.MustCompile(`^[a-z]{2,63}$`)
	punycodeTLDRe    = regexp.MustCompile(`^xn--[a-z0-9]{2,59}$`)
	telecomLicenseRe = regexp.MustCompile(`^[\p{Han}][A-Za-z][12](?:\.[A-Za-z][12])?-\d{6,12}$`)
	icpSuffixRe      = regexp.MustCompile(`-\d+$`)
	icpTextExtractRe = regexp.MustCompile(`[\p{Han}]ICP[备证]\d{6,12}号(?:-\d+)?`)
)

func isICPLicense(kw string) bool {
	trimmed := strings.TrimSpace(kw)
	if trimmed == "" {
		return false
	}
	upper := strings.ToUpper(trimmed)
	return strings.Contains(upper, "ICP备") || strings.Contains(upper, "ICP证") || telecomLicenseRe.MatchString(trimmed)
}

func stripICPSuffix(lic string) string {
	trimmed := strings.TrimSpace(lic)
	upper := strings.ToUpper(trimmed)
	if strings.Contains(upper, "ICP备") || strings.Contains(upper, "ICP证") {
		return icpSuffixRe.ReplaceAllString(trimmed, "")
	}
	return trimmed
}

func isValidDomainName(d string) bool {
	if d == "" || strings.HasPrefix(d, "[") || strings.ContainsAny(d, " \t\r\n/\\:@") {
		return false
	}
	if _, err := netip.ParseAddr(d); err == nil {
		return false
	}
	ascii, err := idna.Lookup.ToASCII(d)
	if err != nil || ascii == "" || len(ascii) > 253 || !strings.Contains(ascii, ".") {
		return false
	}
	if _, err := netip.ParseAddr(ascii); err == nil {
		return false
	}
	ascii = strings.ToLower(ascii)
	labels := strings.Split(ascii, ".")
	if len(labels) < 2 {
		return false
	}
	for _, lbl := range labels {
		if !domainLabelRe.MatchString(lbl) {
			return false
		}
	}
	tld := labels[len(labels)-1]
	return asciiTLDRe.MatchString(tld) || punycodeTLDRe.MatchString(tld)
}

func applyMatchedLicenseFallback(keyword, mainLic, svcLic string) (string, string) {
	if isICPLicense(keyword) && mainLic == "" && svcLic == "" {
		return stripICPSuffix(keyword), ""
	}
	return mainLic, svcLic
}

func buildICPLookupQuery(engine, keyword string) string {
	trimmed := strings.TrimSpace(keyword)
	if trimmed == "" {
		return ""
	}
	safe := strings.ReplaceAll(trimmed, `"`, `\"`)
	isLicense := isICPLicense(trimmed)
	baseLic := strings.ReplaceAll(stripICPSuffix(trimmed), `"`, `\"`)
	cleanDom := normalizeDomainClean(trimmed)
	isDomain := isValidDomainName(cleanDom)

	switch engine {
	case "quake":
		if isLicense {
			if baseLic != "" && baseLic != safe {
				return fmt.Sprintf(`icp:"%s" OR icp:"%s"`, safe, baseLic)
			}
			return fmt.Sprintf(`icp:"%s"`, safe)
		}
		if isDomain {
			return fmt.Sprintf(`domain:"%s"`, cleanDom)
		}
		return fmt.Sprintf(`icp_keywords:"%s"`, safe)
	case "fofa":
		if isLicense {
			if baseLic != "" && baseLic != safe {
				return fmt.Sprintf(`icp="%s" || icp="%s"`, safe, baseLic)
			}
			return fmt.Sprintf(`icp="%s"`, safe)
		}
		if isDomain {
			return fmt.Sprintf(`domain="%s"`, cleanDom)
		}
		return fmt.Sprintf(`body="%s" || cert="%s"`, safe, safe)
	case "zoomeye":
		if isLicense {
			if baseLic != "" && baseLic != safe {
				return fmt.Sprintf(`icp="%s" || icp="%s" || http.body="%s"`, safe, baseLic, baseLic)
			}
			return fmt.Sprintf(`icp="%s" || http.body="%s"`, safe, safe)
		}
		if isDomain {
			return fmt.Sprintf(`domain="%s"`, cleanDom)
		}
		return fmt.Sprintf(`http.body="%s" || title="%s"`, safe, safe)
	default:
		return ""
	}
}

func extractICPFieldsFromMap(icpObj map[string]any) (companyName, mainLicense, serviceLicense, companyType, icpDomain string) {
	if icpObj == nil {
		return "", "", "", "", ""
	}
	if mainLic, ok := icpObj["main_licence"].(map[string]any); ok {
		companyName = firstStringField(mainLic, "unit", "unitName", "company_name")
		mainLicense = firstStringField(mainLic, "licence", "license", "mainLicence", "main_license")
		companyType = firstStringField(mainLic, "nature", "natureName", "company_type")
	}
	if companyName == "" {
		companyName = firstStringField(icpObj, "unit", "unitName", "company_name", "organizer")
	}
	if mainLicense == "" {
		mainLicense = firstStringField(icpObj, "mainLicence", "main_license", "main_licence")
	}
	serviceLicense = firstStringField(icpObj, "licence", "license", "serviceLicence", "service_license", "content_licence", "icp")
	if companyType == "" {
		companyType = firstStringField(icpObj, "nature", "natureName", "company_type")
	}
	icpDomain = firstStringField(icpObj, "domain", "domainName")
	return
}

func extractICPFromHTTPObj(httpObj map[string]any) (companyName, mainLicense, serviceLicense, companyType, icpDomain string, ok bool) {
	if httpObj == nil {
		return "", "", "", "", "", false
	}
	if icpObj, isMap := httpObj["icp"].(map[string]any); isMap {
		companyName, mainLicense, serviceLicense, companyType, icpDomain = extractICPFieldsFromMap(icpObj)
		return companyName, mainLicense, serviceLicense, companyType, icpDomain, true
	}
	if icpStr, isStr := httpObj["icp"].(string); isStr && strings.TrimSpace(icpStr) != "" {
		serviceLicense = strings.TrimSpace(icpStr)
		mainLicense = firstStringField(httpObj, "main_licence", "mainLicence", "main_license")
		companyType = firstStringField(httpObj, "icp_nature", "nature", "natureName")
		companyName = firstStringField(httpObj, "icp_company", "unit", "unitName")
		return companyName, mainLicense, serviceLicense, companyType, "", true
	}
	return "", "", "", "", "", false
}

// extractAssetICPMetadata reads authentic ICP filing-owner metadata from provider RawData
// and intentionally ignores a.Org (which represents network/ASN hosting organization).
func extractAssetICPMetadata(a provider.Asset) (companyName, mainLicense, serviceLicense, companyType, icpDomain string) {
	if a.RawData != nil {
		if svc, ok := a.RawData["service"].(map[string]any); ok {
			if httpObj, ok := svc["http"].(map[string]any); ok {
				companyName, mainLicense, serviceLicense, companyType, icpDomain, _ = extractICPFromHTTPObj(httpObj)
			}
		}
		if companyName == "" && mainLicense == "" && serviceLicense == "" && icpDomain == "" {
			if httpObj, ok := a.RawData["http"].(map[string]any); ok {
				companyName, mainLicense, serviceLicense, companyType, icpDomain, _ = extractICPFromHTTPObj(httpObj)
			}
		}
		if companyName == "" && mainLicense == "" && serviceLicense == "" && icpDomain == "" {
			if icpObj, ok := a.RawData["icp"].(map[string]any); ok {
				companyName, mainLicense, serviceLicense, companyType, icpDomain = extractICPFieldsFromMap(icpObj)
			} else if icpStr, ok := a.RawData["icp"].(string); ok && strings.TrimSpace(icpStr) != "" {
				serviceLicense = strings.TrimSpace(icpStr)
			}
		}
	}
	if serviceLicense == "" {
		serviceLicense = strings.TrimSpace(a.ICP)
	}
	if serviceLicense == "" && mainLicense == "" {
		if matched := icpTextExtractRe.FindString(a.Banner); matched != "" {
			serviceLicense = matched
		} else if matched := icpTextExtractRe.FindString(a.Title); matched != "" {
			serviceLicense = matched
		}
	}
	return
}

func (s *EnterpriseService) LookupICP(ctx context.Context, user *model.User, keyword, mode string, providers []string, forceLive bool) (*ICPLookupResponse, error) {
	started := time.Now()
	kw := strings.TrimSpace(keyword)
	if kw == "" {
		return nil, errors.New("请输入企业名称、域名或 ICP 备案号")
	}
	mode = strings.ToLower(strings.TrimSpace(mode))
	if mode == "" {
		mode = "cyberspace"
	}

	var collected []ICPRecordInput
	var warnings []string

	if mode == "api" || mode == "all" {
		apiRecords, err := s.lookupExternalICPAPI(ctx, kw)
		if err != nil {
			if mode == "api" {
				return nil, err
			}
			warnings = append(warnings, "外部 ICP 接口: "+err.Error())
		} else {
			collected = append(collected, apiRecords...)
		}
	}

	var activeProvs []string
	var succeededCyberspace int
	var anyLiveICPFetch bool
	engineReports := make([]ICPLookupEngineReport, 0)

	if mode == "cyberspace" || mode == "all" {
		activeProvs = s.searchSvc.resolveProviders(providers)
		if len(activeProvs) == 0 {
			if mode == "cyberspace" && len(collected) == 0 {
				return nil, errors.New("暂无已启用的测绘引擎，请先配置 API Key 或改用外部 ICP 接口")
			}
		} else {
			engineReports = make([]ICPLookupEngineReport, len(activeProvs))
			var wg sync.WaitGroup
			var mu sync.Mutex
			for i, pName := range activeProvs {
				q := buildICPLookupQuery(pName, kw)
				engineReports[i] = ICPLookupEngineReport{
					Provider:  pName,
					QueryUsed: q,
				}
				if q == "" {
					continue
				}
				wg.Add(1)
				go func(idx int, eng, query string) {
					defer wg.Done()
					res, err := s.searchSvc.FetchPoolSlice(ctx, PoolFetchOptions{
						ProviderName:        eng,
						Query:               query,
						SubType:             "all",
						Latest:              true,
						Offset:              0,
						Limit:               50,
						ForceRefresh:        forceLive,
						User:                user,
						SourceType:          "enterprise",
						CheckDailyLimit:     true,
						MaxUpstreamPageSize: 50,
						MaxFetchCap:         50,
					})
					if err != nil {
						mu.Lock()
						engineReports[idx].Error = err.Error()
						warnings = append(warnings, fmt.Sprintf("%s: %v", eng, err))
						mu.Unlock()
						return
					}
					var found []ICPRecordInput
					for _, a := range res.Result.Assets {
						comp, mainLic, svcLic, compType, icpDom := extractAssetICPMetadata(a)
						dom := ""
						for _, cand := range []string{icpDom, a.Domain, a.Host, a.URL} {
							if c := normalizeDomainClean(cand); isValidDomainName(c) {
								dom = c
								break
							}
						}
						if dom == "" {
							continue
						}
						mainLic, svcLic = applyMatchedLicenseFallback(kw, mainLic, svcLic)
						found = append(found, ICPRecordInput{
							CompanyName:    comp,
							Domain:         dom,
							MainLicense:    mainLic,
							ServiceLicense: svcLic,
							SiteName:       strings.TrimSpace(a.Title),
							CompanyType:    compType,
							Source:         "cyberspace",
						})
					}
					mu.Lock()
					succeededCyberspace++
					engineReports[idx].RawHits = len(res.Result.Assets)
					engineReports[idx].Extracted = len(found)
					engineReports[idx].FromCache = res.FromCache
					if res.PartialError != "" {
						engineReports[idx].Error = res.PartialError
						warnings = append(warnings, fmt.Sprintf("%s: %s", eng, res.PartialError))
					}
					if res.FetchedNew > 0 {
						anyLiveICPFetch = true
					}
					collected = append(collected, found...)
					mu.Unlock()
				}(i, pName, q)
			}
			wg.Wait()
			if mode == "cyberspace" && succeededCyberspace == 0 && len(warnings) > 0 {
				return nil, errors.New(strings.Join(warnings, "；"))
			}
		}
	}

	inserted := 0
	updated := 0
	seenKey := map[string]bool{}
	out := make([]model.ICPRecord, 0)

	for _, item := range collected {
		dom := normalizeDomainClean(item.Domain)
		if !isValidDomainName(dom) {
			continue
		}
		dedupKey := dom + "|" + strings.TrimSpace(item.ServiceLicense)
		if seenKey[dedupKey] {
			continue
		}
		seenKey[dedupKey] = true
		rec, isNew, err := s.upsertICPRecord(user, item)
		if err != nil {
			continue
		}
		if isNew {
			inserted++
		} else {
			updated++
		}
		out = append(out, *rec)
	}

	if len(activeProvs) > 0 && succeededCyberspace > 0 {
		s.searchSvc.saveHistory(user, "enterprise", activeProvs, "ICP反查: "+kw, 1, 50, int64(len(out)), len(out), !anyLiveICPFetch, time.Since(started).Milliseconds(), "success", strings.Join(warnings, "; "))
	}

	return &ICPLookupResponse{
		Keyword:       kw,
		Mode:          mode,
		Inserted:      inserted,
		Updated:       updated,
		Total:         len(out),
		Records:       out,
		EngineReports: engineReports,
		Warnings:      warnings,
	}, nil
}

func effectivePort(u *url.URL) string {
	if p := u.Port(); p != "" {
		return p
	}
	switch strings.ToLower(u.Scheme) {
	case "https":
		return "443"
	case "http":
		return "80"
	default:
		return ""
	}
}

func sameOriginURL(a, b *url.URL) bool {
	if a == nil || b == nil {
		return false
	}
	return strings.EqualFold(a.Scheme, b.Scheme) &&
		strings.EqualFold(strings.TrimSuffix(a.Hostname(), "."), strings.TrimSuffix(b.Hostname(), ".")) &&
		effectivePort(a) == effectivePort(b)
}

func wrapICPRedirectGuard(
	baseCheck func(*http.Request, []*http.Request) error,
	origURL *url.URL,
	headerName, token string,
) func(*http.Request, []*http.Request) error {
	return func(req *http.Request, via []*http.Request) error {
		if baseCheck != nil {
			if err := baseCheck(req, via); err != nil {
				return err
			}
		}
		if !sameOriginURL(origURL, req.URL) {
			if headerName != "" {
				req.Header.Del(headerName)
			}
			req.Header.Del("Authorization")
			req.Header.Del("Cookie")
			if token != "" {
				return errors.New("外部 ICP 接口不允许携带凭证进行跨域或协议降级重定向")
			}
		}
		return nil
	}
}

func (s *EnterpriseService) lookupExternalICPAPI(ctx context.Context, keyword string) ([]ICPRecordInput, error) {
	urlTpl, headerName, token, proxyURL := s.providerSvc.GetICPAPIConfig()
	if urlTpl == "" {
		return nil, errors.New("未配置外部 ICP 查询接口，请前往「系统设置」填写 icp_api_url")
	}

	escaped := url.QueryEscape(keyword)
	targetURL := urlTpl
	if strings.Contains(targetURL, "{keyword}") {
		targetURL = strings.ReplaceAll(targetURL, "{keyword}", escaped)
	} else {
		sep := "?"
		if strings.Contains(targetURL, "?") {
			sep = "&"
		}
		targetURL = targetURL + sep + "keyword=" + escaped
	}

	allowPrivate := AllowPrivateWebhooks()
	parsedTarget, err := ValidateExternalURL(targetURL, allowPrivate)
	if err != nil {
		return nil, fmt.Errorf("外部 ICP 接口地址不合法: %w", err)
	}

	client, err := NewSafeHTTPClient(15*time.Second, false, allowPrivate, proxyURL)
	if err != nil {
		return nil, err
	}
	defer client.CloseIdleConnections()
	client.CheckRedirect = wrapICPRedirectGuard(client.CheckRedirect, parsedTarget, headerName, token)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, err
	}
	if token != "" {
		req.Header.Set(headerName, token)
	}
	req.Header.Set("Accept", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("请求外部 ICP 接口失败: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 5<<20))
	if err != nil {
		return nil, fmt.Errorf("读取外部 ICP 接口响应失败: %w", err)
	}
	if resp.StatusCode >= 400 {
		msg := strings.TrimSpace(string(body))
		if len(msg) > 200 {
			msg = msg[:200] + "..."
		}
		return nil, fmt.Errorf("外部 ICP 接口返回 HTTP %d: %s", resp.StatusCode, msg)
	}

	return parseExternalICPResponse(body)
}

func firstStringField(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok && v != nil {
			s := strings.TrimSpace(fmt.Sprintf("%v", v))
			if s != "" && s != "<nil>" {
				return s
			}
		}
	}
	return ""
}

func extractMapSlice(raw any) []map[string]any {
	arr, ok := raw.([]any)
	if !ok {
		return nil
	}
	out := make([]map[string]any, 0, len(arr))
	for _, item := range arr {
		if m, ok := item.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

func parseExternalICPResponse(body []byte) ([]ICPRecordInput, error) {
	var root any
	if err := json.Unmarshal(body, &root); err != nil {
		return nil, fmt.Errorf("解析外部 ICP 响应 JSON 失败: %w", err)
	}

	var rows []map[string]any
	switch v := root.(type) {
	case []any:
		rows = extractMapSlice(v)
	case map[string]any:
		for _, k := range []string{"list", "records", "items", "result"} {
			if s := extractMapSlice(v[k]); len(s) > 0 {
				rows = s
				break
			}
		}
		if len(rows) == 0 {
			for _, containerKey := range []string{"data", "params", "result"} {
				if sub, ok := v[containerKey].(map[string]any); ok {
					for _, k := range []string{"list", "records", "items", "data"} {
						if s := extractMapSlice(sub[k]); len(s) > 0 {
							rows = s
							break
						}
					}
					if len(rows) > 0 {
						break
					}
				} else if s := extractMapSlice(v[containerKey]); len(s) > 0 {
					rows = s
					break
				}
			}
		}
		if len(rows) == 0 && (v["domain"] != nil || v["Domain"] != nil || v["unitName"] != nil) {
			rows = []map[string]any{v}
		}
	}

	out := make([]ICPRecordInput, 0, len(rows))
	for _, r := range rows {
		dom := firstStringField(r, "domain", "Domain", "domainName", "域名")
		if dom == "" {
			continue
		}
		out = append(out, ICPRecordInput{
			CompanyName:    firstStringField(r, "unitName", "company_name", "companyName", "organizer", "主办单位名称", "主办单位"),
			Domain:         dom,
			MainLicense:    firstStringField(r, "mainLicence", "main_license", "mainLicense", "主体备案号"),
			ServiceLicense: firstStringField(r, "serviceLicence", "service_license", "serviceLicense", "icp", "ICP", "备案号", "网站备案/许可证号"),
			SiteName:       firstStringField(r, "siteName", "site_name", "webName", "网站名称"),
			CompanyType:    firstStringField(r, "natureName", "company_type", "companyType", "单位性质"),
			AuditTime:      firstStringField(r, "updateRecordTime", "audit_time", "auditTime", "审核日期"),
			Source:         "icp_api",
		})
	}
	return out, nil
}

// --- Enterprise Asset Aggregation ---

type AggregateEnterpriseOptions struct {
	MaxDepth     int      `json:"max_depth"`
	MinRatio     float64  `json:"min_ratio"`
	Providers    []string `json:"providers"`
	IncludeOrg   bool     `json:"include_org"`
	IncludeICP   bool     `json:"include_icp"`
	ForceLive    bool     `json:"force_live"`
	PerChunkSize int      `json:"per_chunk_size"`
}

type EnterpriseAggregateResponse struct {
	EnterpriseID   uint                    `json:"enterprise_id"`
	EnterpriseName string                  `json:"enterprise_name"`
	CompanyCount   int                     `json:"company_count"`
	DomainCount    int                     `json:"domain_count"`
	ICPCount       int                     `json:"icp_count"`
	TotalAssets    int                     `json:"total_assets"`
	CachedHits     int                     `json:"cached_hits"`
	Warnings       []string                `json:"warnings,omitempty"`
	Assets         []model.EnterpriseAsset `json:"assets"`
	Facets         provider.Facets         `json:"facets"`
}

func buildAggregateChunkQuery(engine string, domains []string, icps []string, orgs []string) string {
	var clauses []string
	for _, d := range domains {
		safe := strings.ReplaceAll(d, `"`, `\"`)
		if engine == "quake" {
			clauses = append(clauses, fmt.Sprintf(`domain:"%s"`, safe))
		} else {
			clauses = append(clauses, fmt.Sprintf(`domain="%s"`, safe))
		}
	}
	for _, icp := range icps {
		safe := strings.ReplaceAll(icp, `"`, `\"`)
		switch engine {
		case "quake":
			clauses = append(clauses, fmt.Sprintf(`icp:"%s"`, safe))
		default:
			clauses = append(clauses, fmt.Sprintf(`icp="%s"`, safe))
		}
	}
	for _, o := range orgs {
		safe := strings.ReplaceAll(o, `"`, `\"`)
		switch engine {
		case "quake":
			clauses = append(clauses, fmt.Sprintf(`(icp_keywords:"%s" OR org:"%s")`, safe, safe))
		default:
			clauses = append(clauses, fmt.Sprintf(`org="%s"`, safe))
		}
	}
	if len(clauses) == 0 {
		return ""
	}
	joiner := " || "
	if engine == "quake" {
		joiner = " OR "
	}
	return strings.Join(clauses, joiner)
}

func (s *EnterpriseService) AggregateAssets(ctx context.Context, user *model.User, enterpriseID uint, opts AggregateEnterpriseOptions) (*EnterpriseAggregateResponse, error) {
	started := time.Now()
	graph, err := s.GetEquityGraph(enterpriseID, opts.MaxDepth, opts.MinRatio, "down")
	if err != nil {
		return nil, err
	}
	activeProvs := s.searchSvc.resolveProviders(opts.Providers)
	if len(activeProvs) == 0 {
		return nil, errors.New("请至少选择一个已启用的测绘引擎")
	}
	if opts.PerChunkSize <= 0 || opts.PerChunkSize > 100 {
		opts.PerChunkSize = 50
	}

	rootName := ""
	nodeIDs := make([]uint, 0, len(graph.Nodes))
	nodeNames := make(map[uint]string, len(graph.Nodes))
	for _, n := range graph.Nodes {
		nodeIDs = append(nodeIDs, n.ID)
		nodeNames[n.ID] = n.Name
		if n.ID == enterpriseID {
			rootName = n.Name
		}
	}

	var ents []model.Enterprise
	_ = s.db.Where("id IN ?", nodeIDs).Find(&ents).Error
	var icps []model.ICPRecord
	_ = s.db.Where("enterprise_id IN ?", nodeIDs).Find(&icps).Error

	type targetSpec struct {
		kind  string // domain, icp, org
		value string
		via   string
	}
	seenTarget := map[string]bool{}
	var targets []targetSpec
	domainSet := map[string]bool{}
	icpSet := map[string]bool{}

	for _, r := range icps {
		comp := r.CompanyName
		if comp == "" && r.EnterpriseID != nil {
			comp = nodeNames[*r.EnterpriseID]
		}
		if d := normalizeDomainClean(r.Domain); d != "" && !seenTarget["domain:"+d] {
			seenTarget["domain:"+d] = true
			domainSet[d] = true
			targets = append(targets, targetSpec{kind: "domain", value: d, via: fmt.Sprintf("%s · 备案域名(%s)", comp, d)})
		}
		if opts.IncludeICP && strings.TrimSpace(r.MainLicense) != "" && !seenTarget["icp:"+r.MainLicense] {
			seenTarget["icp:"+r.MainLicense] = true
			icpSet[r.MainLicense] = true
			targets = append(targets, targetSpec{kind: "icp", value: r.MainLicense, via: fmt.Sprintf("%s · 备案号(%s)", comp, r.MainLicense)})
		}
	}
	for _, e := range ents {
		if d := normalizeDomainClean(e.Website); d != "" && !seenTarget["domain:"+d] {
			seenTarget["domain:"+d] = true
			domainSet[d] = true
			targets = append(targets, targetSpec{kind: "domain", value: d, via: fmt.Sprintf("%s · 官网域名(%s)", e.Name, d)})
		}
		if opts.IncludeOrg && strings.TrimSpace(e.Name) != "" && !seenTarget["org:"+e.Name] {
			seenTarget["org:"+e.Name] = true
			targets = append(targets, targetSpec{kind: "org", value: e.Name, via: fmt.Sprintf("%s · 企业名称", e.Name)})
		}
	}

	const maxAggregateTargets = 500
	if len(targets) == 0 {
		return nil, errors.New("当前企业及子公司暂无可用域名、ICP 备案号或企业名称线索，请先补充或反查 ICP 备案")
	}
	if len(targets) > maxAggregateTargets {
		return nil, fmt.Errorf("目标线索共 %d 个，超过单次聚合上限 (%d 个)，请调小股权穿透层级、提高最低持股比例或关闭企业名检索后再试", len(targets), maxAggregateTargets)
	}

	const chunkSize = 10
	var chunks [][]targetSpec
	for i := 0; i < len(targets); i += chunkSize {
		end := i + chunkSize
		if end > len(targets) {
			end = len(targets)
		}
		chunks = append(chunks, targets[i:end])
	}

	var (
		wg                sync.WaitGroup
		mu                sync.Mutex
		sem               = make(chan struct{}, 3)
		results           []*provider.ProviderSearchResult
		warnings          []string
		cachedHits        int
		succeededRequests int
		anyLiveAggFetch   bool
	)

	for _, pName := range activeProvs {
		for _, ch := range chunks {
			var doms, licList, orgList []string
			for _, t := range ch {
				switch t.kind {
				case "domain":
					doms = append(doms, t.value)
				case "icp":
					licList = append(licList, t.value)
				case "org":
					orgList = append(orgList, t.value)
				}
			}
			qStr := buildAggregateChunkQuery(pName, doms, licList, orgList)
			if qStr == "" {
				continue
			}
			wg.Add(1)
			go func(eng, query string) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()

				poolRes, err := s.searchSvc.FetchPoolSlice(ctx, PoolFetchOptions{
					ProviderName:        eng,
					Query:               query,
					SubType:             "all",
					Latest:              true,
					Offset:              0,
					Limit:               opts.PerChunkSize,
					ForceRefresh:        opts.ForceLive,
					User:                user,
					SourceType:          "enterprise",
					CheckDailyLimit:     true,
					MaxUpstreamPageSize: opts.PerChunkSize,
					MaxFetchCap:         opts.PerChunkSize,
				})
				mu.Lock()
				defer mu.Unlock()
				if err != nil {
					warnings = append(warnings, fmt.Sprintf("[%s] %v", eng, err))
					return
				}
				succeededRequests++
				if poolRes.FetchedNew > 0 {
					anyLiveAggFetch = true
				}
				if poolRes.PartialError != "" {
					warnings = append(warnings, fmt.Sprintf("[%s] %s", eng, poolRes.PartialError))
				}
				if poolRes.Result.Total > int64(len(poolRes.Result.Assets)) {
					warnings = append(warnings, fmt.Sprintf("[%s] 单批共命中 %d 条，受单批上限 (%d 条) 限制已截断", eng, poolRes.Result.Total, len(poolRes.Result.Assets)))
				}
				if poolRes.FromCache {
					cachedHits++
				}
				results = append(results, poolRes.Result)
			}(pName, qStr)
		}
	}
	wg.Wait()

	if succeededRequests == 0 {
		msg := "所有测绘引擎请求均失败，已保留原有企业聚合资产快照"
		if len(warnings) > 0 {
			msg = strings.Join(warnings, "；")
		}
		return nil, errors.New(msg)
	}

	merged := provider.MergeAndDeduplicate(results)
	facets := provider.ComputeFacets(merged)

	matchVia := func(a provider.Asset) string {
		d := normalizeDomainClean(a.Domain)
		for _, t := range targets {
			switch t.kind {
			case "domain":
				if d != "" && (d == t.value || strings.HasSuffix(d, "."+t.value)) {
					return t.via
				}
			case "icp":
				if a.ICP != "" && strings.Contains(a.ICP, t.value) {
					return t.via
				}
			case "org":
				if a.Org != "" && strings.Contains(a.Org, t.value) {
					return t.via
				}
			}
		}
		return rootName
	}

	if err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("enterprise_id = ?", enterpriseID).Delete(&model.EnterpriseAsset{}).Error; err != nil {
			return err
		}
		for _, a := range merged {
			key := fmt.Sprintf("%s:%d:%s", a.IP, a.Port, strings.ToLower(a.Domain))
			rawJSON, _ := json.Marshal(a)
			row := model.EnterpriseAsset{
				EnterpriseID: enterpriseID,
				AssetKey:     key,
				MatchedVia:   matchVia(a),
				IP:           a.IP,
				Port:         a.Port,
				Domain:       a.Domain,
				URL:          a.URL,
				Title:        a.Title,
				Service:      a.Service,
				Product:      a.Product,
				ICP:          a.ICP,
				Org:          a.Org,
				Country:      a.Country,
				City:         a.City,
				Sources:      strings.Join(a.Sources, ","),
				AssetJSON:    string(rawJSON),
			}
			var existing model.EnterpriseAsset
			if err := tx.Where("enterprise_id = ? AND asset_key = ?", enterpriseID, key).First(&existing).Error; err == nil {
				continue
			}
			if err := tx.Create(&row).Error; err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return nil, err
	}

	savedAssets, _ := s.ListEnterpriseAssets(enterpriseID, "")

	s.searchSvc.saveHistory(user, "enterprise", activeProvs, "企业聚合: "+rootName, 1, opts.PerChunkSize, int64(len(savedAssets)), len(savedAssets), !anyLiveAggFetch, time.Since(started).Milliseconds(), "success", strings.Join(warnings, "; "))

	return &EnterpriseAggregateResponse{
		EnterpriseID:   enterpriseID,
		EnterpriseName: rootName,
		CompanyCount:   len(graph.Nodes),
		DomainCount:    len(domainSet),
		ICPCount:       len(icpSet),
		TotalAssets:    len(savedAssets),
		CachedHits:     cachedHits,
		Warnings:       warnings,
		Assets:         savedAssets,
		Facets:         facets,
	}, nil
}

func (s *EnterpriseService) buildEnterpriseAssetsQuery(enterpriseID uint, q string) *gorm.DB {
	tx := s.db.Model(&model.EnterpriseAsset{}).Where("enterprise_id = ?", enterpriseID)
	if kw := strings.TrimSpace(q); kw != "" {
		like := "%" + kw + "%"
		tx = tx.Where("ip ILIKE ? OR domain ILIKE ? OR title ILIKE ? OR product ILIKE ? OR matched_via ILIKE ? OR icp ILIKE ?", like, like, like, like, like, like)
	}
	return tx
}

func (s *EnterpriseService) ListEnterpriseAssets(enterpriseID uint, q string) ([]model.EnterpriseAsset, error) {
	list := make([]model.EnterpriseAsset, 0)
	return list, s.buildEnterpriseAssetsQuery(enterpriseID, q).Order("id desc").Find(&list).Error
}

func (s *EnterpriseService) ListEnterpriseAssetsPaged(enterpriseID uint, q string, page, pageSize int) (*EnterpriseAssetsPage, error) {
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 200 {
		pageSize = 200
	}
	var total int64
	if err := s.buildEnterpriseAssetsQuery(enterpriseID, q).Count(&total).Error; err != nil {
		return nil, err
	}
	items := make([]model.EnterpriseAsset, 0)
	offset := (page - 1) * pageSize
	if total > 0 && int64(offset) < total {
		if err := s.buildEnterpriseAssetsQuery(enterpriseID, q).
			Order("id desc").
			Offset(offset).
			Limit(pageSize).
			Find(&items).Error; err != nil {
			return nil, err
		}
	}
	return &EnterpriseAssetsPage{
		Items:    items,
		Total:    total,
		Page:     page,
		PageSize: pageSize,
	}, nil
}

// --- Cyberspace Enterprise Clue Discovery (Option A: existing engines only) ---

var (
	parenQualifierRe   = regexp.MustCompile(`[（(][^（）()]{1,20}[）)]`)
	sslSubjectEndRe    = regexp.MustCompile(`(?i)\n\s*(?:issuer:|validity|subject public key info|x509v3|\s*$)`)
	sslSubjectOrgTxtRe = regexp.MustCompile(`(?i)(?:^|\n)\s*Organization\s*:\s*([^\n]+)`)

	// Ordered longest-first; NEVER include 中国 / 国家 / 中华 so state-owned brands remain intact.
	cnRegionPrefixes = []string{
		"内蒙古自治区", "广西壮族自治区", "西藏自治区", "宁夏回族自治区", "新疆维吾尔自治区",
		"黑龙江省", "内蒙古", "黑龙江",
		"北京市", "天津市", "上海市", "重庆市",
		"河北省", "山西省", "辽宁省", "吉林省", "江苏省", "浙江省", "安徽省", "福建省",
		"江西省", "山东省", "河南省", "湖北省", "湖南省", "广东省", "海南省", "四川省",
		"贵州省", "云南省", "陕西省", "甘肃省", "青海省", "台湾省",
		"深圳市", "广州市", "杭州市", "南京市", "苏州市", "无锡市", "宁波市", "温州市",
		"成都市", "武汉市", "西安市", "郑州市", "长沙市", "合肥市", "福州市", "厦门市",
		"青岛市", "济南市", "大连市", "沈阳市", "哈尔滨市", "长春市", "石家庄市", "太原市",
		"南昌市", "昆明市", "贵阳市", "南宁市", "海口市", "兰州市", "银川市", "西宁市", "乌鲁木齐市",
		"呼和浩特市", "拉萨市", "珠海市", "佛山市", "东莞市", "中山市", "常州市", "南通市",
		"北京", "天津", "上海", "重庆",
		"河北", "山西", "辽宁", "吉林", "江苏", "浙江", "安徽", "福建",
		"江西", "山东", "河南", "湖北", "湖南", "广东", "广西", "海南",
		"四川", "贵州", "云南", "西藏", "陕西", "甘肃", "青海", "宁夏", "新疆",
		"深圳", "广州", "杭州", "南京", "苏州", "无锡", "宁波", "温州",
		"成都", "武汉", "西安", "郑州", "长沙", "合肥", "福州", "厦门",
		"青岛", "济南", "大连", "沈阳", "哈尔滨", "长春", "石家庄", "太原",
		"南昌", "昆明", "贵阳", "南宁", "海口", "兰州", "银川", "西宁", "乌鲁木齐",
		"呼和浩特", "拉萨", "珠海", "佛山", "东莞", "中山", "常州", "南通",
	}

	legalSuffixes = []string{
		"股份有限公司", "有限责任公司", "集团有限公司", "股份公司",
		"有限公司", "集团公司", "控股", "集团", "公司",
		"Co., Ltd.", "Co.,Ltd.", "Limited", "Corp.", "Corporation", "Inc.", "LLC", "Ltd.", "Ltd",
	}

	industrySuffixes = []string{
		"计算机系统", "信息科技", "信息技术", "网络科技", "网络技术", "数字科技", "数字技术",
		"电子科技", "通信技术", "软件技术", "技术服务", "咨询服务", "网络信息", "电子商务",
		"通信", "科技", "技术", "信息", "网络", "软件", "电子", "数字",
	}

	genericBrandStopWords = map[string]bool{
		"科技": true, "信息": true, "网络": true, "技术": true, "集团": true, "公司": true,
		"软件": true, "电子": true, "通信": true, "数字": true, "投资": true, "控股": true,
		"有限": true, "股份": true, "实业": true, "发展": true, "建设": true, "服务": true,
		"管理": true, "咨询": true, "商业": true, "贸易": true, "工程": true, "企业": true,
	}
)

func containsHan(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}

func isValidCoreKeyword(kw string) bool {
	trimmed := strings.TrimSpace(kw)
	if trimmed == "" {
		return false
	}
	runeLen := utf8.RuneCountInString(trimmed)
	if runeLen > 40 {
		return false
	}
	if genericBrandStopWords[trimmed] {
		return false
	}
	if containsHan(trimmed) {
		return runeLen >= 2
	}
	return runeLen >= 3
}

func extractEnterpriseCoreKeyword(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	// Strip parenthetical qualifiers like （中国） or (北京) only if >= 2 runes remain.
	if stripped := strings.TrimSpace(parenQualifierRe.ReplaceAllString(s, "")); utf8.RuneCountInString(stripped) >= 2 {
		s = stripped
	}
	// Strip at most 1 regional prefix (never 中国/国家/中华).
	for _, p := range cnRegionPrefixes {
		if strings.HasPrefix(s, p) {
			rest := strings.TrimSpace(strings.TrimPrefix(s, p))
			if utf8.RuneCountInString(rest) >= 2 {
				s = rest
				break
			}
		}
	}
	// Iteratively strip trailing legal forms and industry descriptors while preserving core length.
	for i := 0; i < 6; i++ {
		changed := false
		for _, suf := range legalSuffixes {
			if len(s) >= len(suf) && strings.EqualFold(s[len(s)-len(suf):], suf) {
				rest := strings.TrimRight(strings.TrimSpace(s[:len(s)-len(suf)]), " ,.-_")
				if isValidCoreKeyword(rest) || (containsHan(rest) && utf8.RuneCountInString(rest) >= 2) {
					s = rest
					changed = true
					break
				}
			}
		}
		if changed {
			continue
		}
		for _, suf := range industrySuffixes {
			if strings.HasSuffix(s, suf) {
				rest := strings.TrimSpace(strings.TrimSuffix(s, suf))
				if isValidCoreKeyword(rest) {
					s = rest
					changed = true
					break
				}
			}
		}
		if !changed {
			break
		}
	}
	s = strings.TrimSpace(s)
	if !isValidCoreKeyword(s) {
		return ""
	}
	return s
}

func suggestRelationTypeByName(name string) string {
	n := strings.TrimSpace(name)
	if isBranchUnitName(n) {
		return "branch"
	}
	for _, kw := range []string{"分公司", "分社", "支行", "分部", "办事处"} {
		if strings.Contains(n, kw) {
			return "branch"
		}
	}
	return "affiliate"
}

func isUsableCertOrg(val string) bool {
	s := strings.TrimSpace(strings.Trim(val, `"'`))
	if s == "" || strings.Contains(s, "://") {
		return false
	}
	rLen := utf8.RuneCountInString(s)
	if rLen < 2 || rLen > 80 {
		return false
	}
	if _, err := netip.ParseAddr(s); err == nil {
		return false
	}
	if isValidDomainName(normalizeDomainClean(s)) {
		return false
	}
	return true
}

func firstOrgFromAny(v any) string {
	switch tv := v.(type) {
	case string:
		if isUsableCertOrg(tv) {
			return strings.TrimSpace(tv)
		}
	case []any:
		for _, it := range tv {
			if s, ok := it.(string); ok && isUsableCertOrg(s) {
				return strings.TrimSpace(s)
			}
		}
	case []string:
		for _, s := range tv {
			if isUsableCertOrg(s) {
				return strings.TrimSpace(s)
			}
		}
	}
	return ""
}

func extractMapNested(root map[string]any, path ...string) map[string]any {
	cur := root
	for _, k := range path {
		if cur == nil {
			return nil
		}
		next, ok := cur[k].(map[string]any)
		if !ok {
			return nil
		}
		cur = next
	}
	return cur
}

func parseDNOrgValue(block string) string {
	n := len(block)
	inQuotes := false
	for i := 0; i < n; i++ {
		ch := block[i]
		if inQuotes {
			if ch == '\\' && i+1 < n {
				i++
				continue
			}
			if ch == '"' {
				inQuotes = false
			}
			continue
		}
		if ch == '"' {
			inQuotes = true
			continue
		}
		if ch != 'O' && ch != 'o' {
			continue
		}
		// Must start at a DN attribute boundary.
		if i > 0 {
			prev := block[i-1]
			if prev != ',' && prev != '/' && prev != ';' && prev != ' ' && prev != '\t' && prev != '\n' {
				continue
			}
		}
		j := i + 1
		for j < n && (block[j] == ' ' || block[j] == '\t') {
			j++
		}
		if j >= n || block[j] != '=' {
			continue
		}
		j++
		for j < n && (block[j] == ' ' || block[j] == '\t') {
			j++
		}
		if j >= n {
			return ""
		}

		var buf strings.Builder
		if block[j] == '"' {
			j++
			for j < n {
				c := block[j]
				if c == '\\' && j+1 < n {
					buf.WriteByte(block[j+1])
					j += 2
					continue
				}
				if c == '"' {
					break
				}
				buf.WriteByte(c)
				j++
			}
		} else {
			for j < n {
				c := block[j]
				if c == '\\' && j+1 < n {
					buf.WriteByte(block[j+1])
					j += 2
					continue
				}
				if c == ',' || c == '/' || c == ';' || c == '\n' {
					break
				}
				buf.WriteByte(c)
				j++
			}
		}
		if val := strings.TrimSpace(buf.String()); val != "" {
			return val
		}
	}
	return ""
}

func extractAssetCertSubjectOrg(a provider.Asset) string {
	if a.RawData != nil {
		// Quake: service.tls.certificate.parsed.subject.organization
		if subj := extractMapNested(a.RawData, "service", "tls", "certificate", "parsed", "subject"); subj != nil {
			if o := firstOrgFromAny(subj["organization"]); o != "" {
				return o
			}
			if o := firstOrgFromAny(subj["O"]); o != "" {
				return o
			}
		}
		// ZoomEye: ssl.cert.subject.O / organization
		if subj := extractMapNested(a.RawData, "ssl", "cert", "subject"); subj != nil {
			if o := firstOrgFromAny(subj["O"]); o != "" {
				return o
			}
			if o := firstOrgFromAny(subj["organization"]); o != "" {
				return o
			}
		}
		// ZoomEye alternate: ssl.subject.O / organization
		if subj := extractMapNested(a.RawData, "ssl", "subject"); subj != nil {
			if o := firstOrgFromAny(subj["O"]); o != "" {
				return o
			}
			if o := firstOrgFromAny(subj["organization"]); o != "" {
				return o
			}
		}
	}

	// Fallback: parse ONLY the Subject: block in a.SSL text (never Issuer:).
	sslText := strings.ReplaceAll(a.SSL, "\r\n", "\n")
	if sslText == "" {
		return ""
	}
	lowerSSL := strings.ToLower(sslText)
	idx := strings.Index(lowerSSL, "subject:")
	if idx < 0 {
		return ""
	}
	block := sslText[idx+len("subject:"):]
	if loc := sslSubjectEndRe.FindStringIndex(block); loc != nil {
		block = block[:loc[0]]
	}
	if org := parseDNOrgValue(block); isUsableCertOrg(org) {
		return strings.TrimSpace(strings.Trim(org, `"'`))
	}
	if m := sslSubjectOrgTxtRe.FindStringSubmatch(block); len(m) > 1 && isUsableCertOrg(m[1]) {
		return strings.TrimSpace(strings.Trim(m[1], `"'`))
	}
	return ""
}

// maxCoreQueryExcludes caps how many already-known company names are negated in a core
// keyword query, keeping the DSL short enough for every engine's URL/query length limits.
const maxCoreQueryExcludes = 8

// buildCoreKeywordQuery builds the brand/short-name spread query. Known company names in
// excludes (the root itself and entities already in its graph) are negated so that the
// limited result window is not consumed by assets of companies we already know: without
// this, the first page of `icp_keywords:"腾讯"` is almost entirely the parent company and
// subsidiaries never surface.
func buildCoreKeywordQuery(engine, core string, excludes []string) string {
	esc := func(v string) string { return strings.ReplaceAll(strings.TrimSpace(v), `"`, `\"`) }
	safe := esc(core)
	if safe == "" {
		return ""
	}
	coreLower := strings.ToLower(strings.TrimSpace(core))
	negs := make([]string, 0, maxCoreQueryExcludes)
	seen := map[string]bool{}
	for _, ex := range excludes {
		e := esc(ex)
		lower := strings.ToLower(e)
		// Negating the core itself (or a name not containing it) is pointless or self-defeating.
		if e == "" || seen[lower] || lower == coreLower || !strings.Contains(lower, coreLower) {
			continue
		}
		seen[lower] = true
		negs = append(negs, e)
		if len(negs) >= maxCoreQueryExcludes {
			break
		}
	}
	var b strings.Builder
	switch engine {
	case "quake":
		fmt.Fprintf(&b, `icp_keywords:"%s"`, safe)
		for _, n := range negs {
			fmt.Fprintf(&b, ` AND NOT icp_keywords:"%s"`, n)
		}
	case "fofa":
		fmt.Fprintf(&b, `cert="%s"`, safe)
		for _, n := range negs {
			fmt.Fprintf(&b, ` && cert!="%s"`, n)
		}
	case "zoomeye":
		fmt.Fprintf(&b, `ssl="%s"`, safe)
		for _, n := range negs {
			fmt.Fprintf(&b, ` && ssl!="%s"`, n)
		}
	default:
		return ""
	}
	return b.String()
}

// coreBranchMarkers are the branch-style words used by the companion query below.
var coreBranchMarkers = []string{"分公司", "分行", "支行"}

// buildCoreBranchQuery is the positive-only companion of buildCoreKeywordQuery: core brand AND a
// branch marker. Engines match field values by substring, so the negations in the main query
// ("cert!=\"示例科技有限公司\"") also hide "示例科技有限公司深圳分公司" — exactly the second-level
// units being looked for. This query has no negations and therefore keeps them reachable.
func buildCoreBranchQuery(engine, core string) string {
	safe := strings.ReplaceAll(strings.TrimSpace(core), `"`, `\"`)
	if safe == "" {
		return ""
	}
	field, and, or := "", "", ""
	switch engine {
	case "quake":
		field, and, or = "icp_keywords", " AND ", " OR "
		parts := make([]string, 0, len(coreBranchMarkers))
		for _, m := range coreBranchMarkers {
			parts = append(parts, fmt.Sprintf(`%s:"%s"`, field, m))
		}
		return fmt.Sprintf(`%s:"%s"%s(%s)`, field, safe, and, strings.Join(parts, or))
	case "fofa":
		field, and, or = "cert", " && ", " || "
	case "zoomeye":
		field, and, or = "ssl", " && ", " || "
	default:
		return ""
	}
	parts := make([]string, 0, len(coreBranchMarkers))
	for _, m := range coreBranchMarkers {
		parts = append(parts, fmt.Sprintf(`%s="%s"`, field, m))
	}
	return fmt.Sprintf(`%s="%s"%s(%s)`, field, safe, and, strings.Join(parts, or))
}

// buildCoreKeywordQueries returns every query to run for the core-brand spread of one engine:
// the exclusion query and, only when exclusions were actually applied, the branch companion.
func buildCoreKeywordQueries(engine, core string, excludes []string) []string {
	main := buildCoreKeywordQuery(engine, core, excludes)
	if main == "" {
		return nil
	}
	out := []string{main}
	if main != buildCoreKeywordQuery(engine, core, nil) {
		if b := buildCoreBranchQuery(engine, core); b != "" {
			out = append(out, b)
		}
	}
	return out
}

// branchUnitMarkers are name endings that denote a non-independent unit (分支机构/二级单位)
// whose registered name is "<上级单位全称><地区/序号><标记>".
var branchUnitMarkers = []string{
	"分公司", "分行", "支行", "分理处", "营业部", "营业所", "分部", "办事处", "分社",
	"分院", "分所", "分中心", "分厂", "分店", "分局", "代表处", "工作站", "服务部",
}

// legalFormSuffixes are stripped (once) from a potential parent name to obtain its stem.
var legalFormSuffixes = []string{
	"集团股份有限公司", "集团有限责任公司", "集团有限公司", "股份有限公司", "有限责任公司", "有限公司", "集团公司", "公司",
}

func isBranchUnitName(name string) bool {
	for _, m := range branchUnitMarkers {
		if strings.HasSuffix(name, m) {
			return true
		}
	}
	return false
}

func stripLegalFormOnce(name string) string {
	for _, suf := range legalFormSuffixes {
		if strings.HasSuffix(name, suf) {
			return strings.TrimSpace(strings.TrimSuffix(name, suf))
		}
	}
	return name
}

// inferParentByName guesses the closest superior unit of name among pool using Chinese
// registered-name conventions, so that second-level units are attached under their real
// parent instead of being flattened onto the root:
//
//	"中国移动通信集团广东有限公司深圳分公司" -> "中国移动通信集团广东有限公司" (full-name prefix)
//	"中国移动通信集团广东有限公司"         -> "中国移动通信集团有限公司"     (stem prefix)
//
// The longest (most specific) match wins. Returns "" when nothing in pool qualifies.
func inferParentByName(name string, pool []string) string {
	name = strings.TrimSpace(name)
	if name == "" {
		return ""
	}
	best, bestLen := "", 0
	for _, raw := range pool {
		p := strings.TrimSpace(raw)
		if p == "" || p == name {
			continue
		}
		matchLen := 0
		if strings.HasPrefix(name, p) {
			// Full-name prefix only makes sense for branch-style units: "<上级全称>XX分公司".
			if isBranchUnitName(strings.TrimPrefix(name, p)) {
				matchLen = len(p)
			}
		}
		if matchLen == 0 && !isBranchUnitName(p) {
			stem := stripLegalFormOnce(p)
			// The candidate's own stem must be strictly longer than the parent's. Names that differ
			// only by legal form ("示例科技有限公司" vs "示例科技股份有限公司") share a stem, carry no
			// hierarchy evidence and would otherwise infer each other as parent (a cycle).
			nameStem := stripLegalFormOnce(name)
			// Require a reasonably specific stem so "XX科技" does not swallow unrelated firms.
			if stem != p && utf8.RuneCountInString(stem) >= 4 && strings.HasPrefix(nameStem, stem) && len(nameStem) > len(stem) {
				matchLen = len(stem)
			}
		}
		if matchLen > bestLen {
			best, bestLen = p, matchLen
		}
	}
	return best
}

type DiscoverEnterpriseCluesInput struct {
	Providers   []string `json:"providers"`
	ForceLive   bool     `json:"force_live"`
	CoreKeyword string   `json:"core_keyword"`
	DisableCore bool     `json:"disable_core"`
}

type EnterpriseClueCandidate struct {
	Name                  string   `json:"name"`
	CompanyType           string   `json:"company_type"`
	Domains               []string `json:"domains"`
	MainLicenses          []string `json:"main_licenses"`
	Evidence              string   `json:"evidence"`
	SuggestedRelationType string   `json:"suggested_relation_type,omitempty"`
	// SuggestedParentName is set when the candidate looks like a second-level unit of another
	// candidate or of an entity already in the root's graph (e.g. "XX公司深圳分公司").
	SuggestedParentName string `json:"suggested_parent_name,omitempty"`
	AlreadyEnterpriseID *uint  `json:"already_enterprise_id,omitempty"`
	AlreadyLinked       bool   `json:"already_linked"`
}

type EnterpriseDiscoverResponse struct {
	EnterpriseID    uint                      `json:"enterprise_id"`
	EnterpriseName  string                    `json:"enterprise_name"`
	CoreKeywordUsed string                    `json:"core_keyword_used,omitempty"`
	ICPInserted     int                       `json:"icp_inserted"`
	ICPUpdated      int                       `json:"icp_updated"`
	ICPTotal        int                       `json:"icp_total"`
	Candidates      []EnterpriseClueCandidate `json:"candidates"`
	EngineReports   []ICPLookupEngineReport   `json:"engine_reports"`
	Warnings        []string                  `json:"warnings"`
}

type ConfirmClueItem struct {
	Name         string `json:"name"`
	RelationType string `json:"relation_type"`
	Direction    string `json:"direction"` // child (default) | parent
	// ParentName optionally attaches a child under another unit of the root's graph (or another
	// item of the same batch) instead of directly under the root. Ignored for direction=parent.
	ParentName   string   `json:"parent_name,omitempty"`
	HoldingRatio float64  `json:"holding_ratio"`
	Notes        string   `json:"notes"`
	Domains      []string `json:"domains,omitempty"`
	MainLicense  string   `json:"main_license,omitempty"`
	CompanyType  string   `json:"company_type,omitempty"`
}

type ConfirmCluesInput struct {
	Items []ConfirmClueItem `json:"items"`
}

type ConfirmCluesResult struct {
	CreatedEnterprises int      `json:"created_enterprises"`
	CreatedRelations   int      `json:"created_relations"`
	Skipped            int      `json:"skipped"`
	Warnings           []string `json:"warnings"`
}

// enterpriseGraphNames returns the names of every enterprise connected to rootID in the
// relation graph (excluding the root, nearest first) and, separately, only its descendants.
func (s *EnterpriseService) enterpriseGraphNames(rootID uint) (all []string, descendants []string) {
	var allRels []model.EnterpriseRelation
	if err := s.db.Find(&allRels).Error; err != nil || len(allRels) == 0 {
		return nil, nil
	}
	depthMap, _ := buildEquityGraphTraversal(rootID, allRels, 5, 0, "both")
	ids := make([]uint, 0, len(depthMap))
	for id := range depthMap {
		if id != rootID {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil, nil
	}
	var ents []model.Enterprise
	_ = s.db.Select("id", "name").Where("id IN ?", ids).Find(&ents).Error
	abs := func(v int) int {
		if v < 0 {
			return -v
		}
		return v
	}
	sort.Slice(ents, func(i, j int) bool {
		di, dj := abs(depthMap[ents[i].ID]), abs(depthMap[ents[j].ID])
		if di != dj {
			return di < dj
		}
		return ents[i].ID < ents[j].ID
	})
	for _, e := range ents {
		all = append(all, e.Name)
		if depthMap[e.ID] > 0 {
			descendants = append(descendants, e.Name)
		}
	}
	return all, descendants
}

func (s *EnterpriseService) DiscoverEnterpriseClues(ctx context.Context, user *model.User, enterpriseID uint, in DiscoverEnterpriseCluesInput) (*EnterpriseDiscoverResponse, error) {
	started := time.Now()
	var ent model.Enterprise
	if err := s.db.First(&ent, enterpriseID).Error; err != nil {
		return nil, errors.New("企业不存在")
	}

	activeProvs := s.searchSvc.resolveProviders(in.Providers)
	if len(activeProvs) == 0 {
		return nil, errors.New("请至少选择一个已启用的测绘引擎，或前往【测绘引擎】完成 API Key 配置")
	}

	// Everything already reachable from the root (any depth, either direction). Used to mark
	// candidates already in the graph (so a known 二级单位 is not re-linked directly under the
	// root, flattening the hierarchy), to negate known names in the core query, and as the
	// pool for second-level parent inference.
	graphNames, descendantNames := s.enterpriseGraphNames(ent.ID)

	lookupRes, lookupErr := s.LookupICP(ctx, user, ent.Name, "cyberspace", activeProvs, in.ForceLive)
	engineReports := make([]ICPLookupEngineReport, 0)
	warnings := make([]string, 0)
	icpInserted := 0
	icpUpdated := 0
	var collectedICPs []model.ICPRecord

	if lookupErr != nil {
		warnings = append(warnings, "企业名反查 ICP: "+lookupErr.Error())
	} else if lookupRes != nil {
		icpInserted = lookupRes.Inserted
		icpUpdated = lookupRes.Updated
		if len(lookupRes.EngineReports) > 0 {
			engineReports = append(engineReports, lookupRes.EngineReports...)
		}
		if len(lookupRes.Warnings) > 0 {
			warnings = append(warnings, lookupRes.Warnings...)
		}
		collectedICPs = append(collectedICPs, lookupRes.Records...)
	}

	// Load enterprise's existing ICP records to gather up to 5 distinct main_license values
	var entICPs []model.ICPRecord
	_ = s.db.Where("enterprise_id = ? OR company_name = ?", ent.ID, ent.Name).
		Order("updated_at desc, id desc").
		Find(&entICPs).Error

	seenLic := make(map[string]bool)
	licenses := make([]string, 0, 5)
	addLic := func(raw string) {
		lic := strings.TrimSpace(raw)
		if lic == "" || seenLic[lic] || len(licenses) >= 5 {
			return
		}
		seenLic[lic] = true
		licenses = append(licenses, lic)
	}
	for _, r := range entICPs {
		addLic(r.MainLicense)
	}
	for _, r := range collectedICPs {
		addLic(r.MainLicense)
	}

	type candAgg struct {
		name        string
		companyType string
		domainSet   map[string]bool
		domains     []string
		licSet      map[string]bool
		licenses    []string
		evidences   []string
		evidenceSet map[string]bool
	}
	candMap := make(map[string]*candAgg)
	selfLower := strings.ToLower(strings.TrimSpace(ent.Name))

	addCandidate := func(compName, compType, dom, mainLic, evidence string) {
		name := strings.TrimSpace(compName)
		if name == "" || strings.ToLower(name) == selfLower {
			return
		}
		key := strings.ToLower(name)
		agg, ok := candMap[key]
		if !ok {
			agg = &candAgg{
				name:        name,
				domainSet:   make(map[string]bool),
				domains:     make([]string, 0),
				licSet:      make(map[string]bool),
				licenses:    make([]string, 0),
				evidences:   make([]string, 0),
				evidenceSet: make(map[string]bool),
			}
			candMap[key] = agg
		}
		if agg.companyType == "" && strings.TrimSpace(compType) != "" {
			agg.companyType = strings.TrimSpace(compType)
		}
		if d := normalizeDomainClean(dom); d != "" && !agg.domainSet[d] {
			agg.domainSet[d] = true
			agg.domains = append(agg.domains, d)
		}
		if l := strings.TrimSpace(mainLic); l != "" && !agg.licSet[l] {
			agg.licSet[l] = true
			agg.licenses = append(agg.licenses, l)
		}
		if ev := strings.TrimSpace(evidence); ev != "" && !agg.evidenceSet[ev] {
			agg.evidenceSet[ev] = true
			agg.evidences = append(agg.evidences, ev)
		}
	}

	// Candidates from LookupICP results
	for _, r := range collectedICPs {
		addCandidate(r.CompanyName, r.CompanyType, r.Domain, r.MainLicense, "测绘反查 ICP 元数据")
	}

	// Cross-query same main_license values via enabled engines
	anyLiveCross := false
	for _, lic := range licenses {
		var wg sync.WaitGroup
		var mu sync.Mutex
		for _, pName := range activeProvs {
			qStr := buildICPLookupQuery(pName, lic)
			if qStr == "" {
				continue
			}
			wg.Add(1)
			go func(eng, query, mainLic string) {
				defer wg.Done()
				res, err := s.searchSvc.FetchPoolSlice(ctx, PoolFetchOptions{
					ProviderName:        eng,
					Query:               query,
					SubType:             "all",
					Latest:              true,
					Offset:              0,
					Limit:               50,
					ForceRefresh:        in.ForceLive,
					User:                user,
					SourceType:          "enterprise",
					CheckDailyLimit:     true,
					MaxUpstreamPageSize: 50,
					MaxFetchCap:         50,
				})
				if err != nil {
					mu.Lock()
					engineReports = append(engineReports, ICPLookupEngineReport{
						Provider:  eng,
						QueryUsed: query,
						Error:     err.Error(),
					})
					warnings = append(warnings, fmt.Sprintf("%s 同主体备案(%s): %v", eng, mainLic, err))
					mu.Unlock()
					return
				}

				extracted := 0
				type foundItem struct {
					input ICPRecordInput
				}
				found := make([]foundItem, 0)
				for _, a := range res.Result.Assets {
					comp, mLic, svcLic, compType, icpDom := extractAssetICPMetadata(a)
					dom := ""
					for _, cand := range []string{icpDom, a.Domain, a.Host, a.URL} {
						if c := normalizeDomainClean(cand); isValidDomainName(c) {
							dom = c
							break
						}
					}
					if dom == "" {
						continue
					}
					mLic, svcLic = applyMatchedLicenseFallback(mainLic, mLic, svcLic)
					found = append(found, foundItem{
						input: ICPRecordInput{
							CompanyName:    comp,
							Domain:         dom,
							MainLicense:    mLic,
							ServiceLicense: svcLic,
							SiteName:       strings.TrimSpace(a.Title),
							CompanyType:    compType,
							Source:         "cyberspace",
						},
					})
				}

				mu.Lock()
				if res.FetchedNew > 0 {
					anyLiveCross = true
				}
				if res.PartialError != "" {
					warnings = append(warnings, fmt.Sprintf("%s 同主体备案(%s): %s", eng, mainLic, res.PartialError))
				}
				for _, fi := range found {
					rec, isNew, uErr := s.upsertICPRecord(user, fi.input)
					if uErr == nil {
						extracted++
						if isNew {
							icpInserted++
						} else {
							icpUpdated++
						}
						addCandidate(rec.CompanyName, rec.CompanyType, rec.Domain, rec.MainLicense, "同主体备案号反查("+mainLic+")")
					}
				}
				engineReports = append(engineReports, ICPLookupEngineReport{
					Provider:  eng,
					QueryUsed: query,
					RawHits:   len(res.Result.Assets),
					Extracted: extracted,
					FromCache: res.FromCache,
					Error:     res.PartialError,
				})
				mu.Unlock()
			}(pName, qStr, lic)
		}
		wg.Wait()
	}

	if len(licenses) > 0 {
		s.searchSvc.saveHistory(user, "enterprise", activeProvs, "企业线索反查: "+ent.Name, 1, 50, int64(icpInserted+icpUpdated), icpInserted+icpUpdated, !anyLiveCross, time.Since(started).Milliseconds(), "success", strings.Join(warnings, "; "))
	}

	// Also check local DB ICP records sharing any of the enterprise's main_license values
	if len(licenses) > 0 {
		var sharedDB []model.ICPRecord
		_ = s.db.Where("main_license IN ?", licenses).Find(&sharedDB).Error
		for _, r := range sharedDB {
			addCandidate(r.CompanyName, r.CompanyType, r.Domain, r.MainLicense, "本地同主体备案("+r.MainLicense+")")
		}
	}

	// Core brand / short-name discovery across existing engines + local tables
	coreKeywordUsed := ""
	coreInput := strings.TrimSpace(in.CoreKeyword)
	candidateCore := ""
	if coreInput != "" {
		if isValidCoreKeyword(coreInput) {
			candidateCore = coreInput
		} else {
			warnings = append(warnings, fmt.Sprintf("核心字号「%s」过短或过于宽泛，已跳过字号扩散反查", coreInput))
		}
	} else if !in.DisableCore {
		candidateCore = extractEnterpriseCoreKeyword(ent.Name)
	}

	if candidateCore != "" && !strings.EqualFold(candidateCore, strings.TrimSpace(ent.Name)) {
		coreKeywordUsed = candidateCore
		coreLower := strings.ToLower(candidateCore)
		anyLiveCore := false
		coreHits := 0

		var wg sync.WaitGroup
		var mu sync.Mutex
		coreExcludes := append([]string{ent.Name}, graphNames...)
		for _, pName := range activeProvs {
			for _, qStr := range buildCoreKeywordQueries(pName, candidateCore, coreExcludes) {
				limit := 50
				if pName == "quake" {
					limit = 100
				}
				wg.Add(1)
				go func(eng, query string, lim int) {
					defer wg.Done()
					res, err := s.searchSvc.FetchPoolSlice(ctx, PoolFetchOptions{
						ProviderName:        eng,
						Query:               query,
						SubType:             "all",
						Latest:              true,
						Offset:              0,
						Limit:               lim,
						ForceRefresh:        in.ForceLive,
						User:                user,
						SourceType:          "enterprise",
						CheckDailyLimit:     true,
						MaxUpstreamPageSize: lim,
						MaxFetchCap:         lim,
					})
					if err != nil {
						mu.Lock()
						engineReports = append(engineReports, ICPLookupEngineReport{
							Provider:  eng,
							QueryUsed: query,
							Error:     err.Error(),
						})
						warnings = append(warnings, fmt.Sprintf("%s 核心字号(%s): %v", eng, candidateCore, err))
						mu.Unlock()
						return
					}

					type coreFound struct {
						comp     string
						compType string
						dom      string
						mainLic  string
						svcLic   string
						title    string
						evidence string
					}
					found := make([]coreFound, 0)
					for _, a := range res.Result.Assets {
						icpComp, mLic, svcLic, compType, icpDom := extractAssetICPMetadata(a)
						comp := strings.TrimSpace(icpComp)
						ev := fmt.Sprintf("核心字号 ICP 反查(%s)", candidateCore)
						if comp == "" {
							if certOrg := extractAssetCertSubjectOrg(a); certOrg != "" {
								comp = certOrg
								ev = fmt.Sprintf("核心字号证书反查(%s)", candidateCore)
							}
						}
						if comp == "" || !strings.Contains(strings.ToLower(comp), coreLower) {
							continue
						}
						dom := ""
						for _, cand := range []string{icpDom, a.Domain, a.Host, a.URL} {
							if c := normalizeDomainClean(cand); isValidDomainName(c) {
								dom = c
								break
							}
						}
						found = append(found, coreFound{
							comp:     comp,
							compType: compType,
							dom:      dom,
							mainLic:  mLic,
							svcLic:   svcLic,
							title:    strings.TrimSpace(a.Title),
							evidence: ev,
						})
					}

					mu.Lock()
					if res.FetchedNew > 0 {
						anyLiveCore = true
					}
					if res.PartialError != "" {
						warnings = append(warnings, fmt.Sprintf("%s 核心字号(%s): %s", eng, candidateCore, res.PartialError))
					}
					extracted := 0
					for _, f := range found {
						// Do not pollute icp_records with unconfirmed candidate companies; only upsert self.
						if strings.EqualFold(f.comp, strings.TrimSpace(ent.Name)) {
							if f.dom != "" {
								entIDCopy := ent.ID
								if _, isNew, uErr := s.upsertICPRecord(user, ICPRecordInput{
									EnterpriseID:   &entIDCopy,
									CompanyName:    ent.Name,
									Domain:         f.dom,
									MainLicense:    f.mainLic,
									ServiceLicense: f.svcLic,
									SiteName:       f.title,
									CompanyType:    f.compType,
									Source:         "cyberspace",
								}); uErr == nil {
									if isNew {
										icpInserted++
									} else {
										icpUpdated++
									}
								}
							}
							continue
						}
						extracted++
						coreHits++
						addCandidate(f.comp, f.compType, f.dom, f.mainLic, f.evidence)
					}
					engineReports = append(engineReports, ICPLookupEngineReport{
						Provider:  eng,
						QueryUsed: query,
						RawHits:   len(res.Result.Assets),
						Extracted: extracted,
						FromCache: res.FromCache,
						Error:     res.PartialError,
					})
					mu.Unlock()
				}(pName, qStr, limit)
			}
		}
		wg.Wait()

		s.searchSvc.saveHistory(user, "enterprise", activeProvs, fmt.Sprintf("企业字号反查: %s (%s)", ent.Name, candidateCore), 1, 100, int64(coreHits), coreHits, !anyLiveCore, time.Since(started).Milliseconds(), "success", strings.Join(warnings, "; "))

		// Local 0-credit matching in ICP records and enterprise inventory
		likeCore := "%" + candidateCore + "%"
		var localICPs []model.ICPRecord
		_ = s.db.Where("company_name ILIKE ?", likeCore).Limit(500).Find(&localICPs).Error
		for _, r := range localICPs {
			addCandidate(r.CompanyName, r.CompanyType, r.Domain, r.MainLicense, "本地 ICP 台账匹配")
		}
		var localEnts []model.Enterprise
		_ = s.db.Where("name ILIKE ? AND id <> ?", likeCore, ent.ID).Limit(200).Find(&localEnts).Error
		for _, e := range localEnts {
			addCandidate(e.Name, "", e.Website, "", "本地企业清单匹配")
		}
	}

	// Annotate existing enterprises & relations (either direction)
	candidates := make([]EnterpriseClueCandidate, 0, len(candMap))
	if len(candMap) > 0 {
		candNames := make([]string, 0, len(candMap))
		for _, agg := range candMap {
			candNames = append(candNames, agg.name)
		}
		var existingEnts []model.Enterprise
		_ = s.db.Where("name IN ?", candNames).Find(&existingEnts).Error
		entByLower := make(map[string]uint, len(existingEnts))
		for _, e := range existingEnts {
			entByLower[strings.ToLower(strings.TrimSpace(e.Name))] = e.ID
		}

		linkedLower := make(map[string]bool, len(graphNames))
		for _, n := range graphNames {
			linkedLower[strings.ToLower(strings.TrimSpace(n))] = true
		}
		// Superior units a candidate may hang under: the root's descendants plus other candidates.
		parentPool := make([]string, 0, len(descendantNames)+len(candNames)+1)
		parentPool = append(parentPool, ent.Name)
		parentPool = append(parentPool, descendantNames...)
		parentPool = append(parentPool, candNames...)

		for key, agg := range candMap {
			sort.Strings(agg.domains)
			sort.Strings(agg.licenses)
			c := EnterpriseClueCandidate{
				Name:                  agg.name,
				CompanyType:           agg.companyType,
				Domains:               agg.domains,
				MainLicenses:          agg.licenses,
				Evidence:              strings.Join(agg.evidences, " / "),
				SuggestedRelationType: suggestRelationTypeByName(agg.name),
			}
			if id, ok := entByLower[key]; ok {
				idCopy := id
				c.AlreadyEnterpriseID = &idCopy
				c.AlreadyLinked = linkedLower[key]
			}
			if p := inferParentByName(agg.name, parentPool); p != "" && !strings.EqualFold(p, ent.Name) {
				c.SuggestedParentName = p
			}
			candidates = append(candidates, c)
		}

		sort.Slice(candidates, func(i, j int) bool {
			if candidates[i].AlreadyLinked != candidates[j].AlreadyLinked {
				return !candidates[i].AlreadyLinked
			}
			if len(candidates[i].Domains) != len(candidates[j].Domains) {
				return len(candidates[i].Domains) > len(candidates[j].Domains)
			}
			return candidates[i].Name < candidates[j].Name
		})
	}

	// Count total ICP records now associated with this enterprise
	var icpTotal int64
	_ = s.db.Model(&model.ICPRecord{}).Where("enterprise_id = ? OR company_name = ?", ent.ID, ent.Name).Count(&icpTotal).Error

	return &EnterpriseDiscoverResponse{
		EnterpriseID:    ent.ID,
		EnterpriseName:  ent.Name,
		CoreKeywordUsed: coreKeywordUsed,
		ICPInserted:     icpInserted,
		ICPUpdated:      icpUpdated,
		ICPTotal:        int(icpTotal),
		Candidates:      candidates,
		EngineReports:   engineReports,
		Warnings:        warnings,
	}, nil
}

// orderConfirmItems returns items ordered so that every item comes after the batch item it
// names as ParentName (stable otherwise). Dependency levels are computed against an immutable
// name lookup *before* sorting: sorting mutates the slice in place, so resolving parents by
// index inside the comparator would read shifted, unrelated items.
func orderConfirmItems(in []ConfirmClueItem) []ConfirmClueItem {
	byName := make(map[string]ConfirmClueItem, len(in))
	for _, it := range in {
		byName[strings.ToLower(strings.TrimSpace(it.Name))] = it
	}
	type leveled struct {
		item  ConfirmClueItem
		level int
	}
	all := make([]leveled, len(in))
	for i, it := range in {
		lvl, cur := 0, it
		for lvl < len(in) { // bounded, so a parent_name cycle cannot loop forever
			pn := strings.ToLower(strings.TrimSpace(cur.ParentName))
			if pn == "" || strings.EqualFold(strings.TrimSpace(cur.Direction), "parent") {
				break
			}
			next, ok := byName[pn]
			if !ok {
				break
			}
			lvl++
			cur = next
		}
		all[i] = leveled{item: it, level: lvl}
	}
	sort.SliceStable(all, func(i, j int) bool { return all[i].level < all[j].level })
	out := make([]ConfirmClueItem, len(all))
	for i, l := range all {
		out[i] = l.item
	}
	return out
}

func (s *EnterpriseService) ConfirmEnterpriseClues(user *model.User, enterpriseID uint, in ConfirmCluesInput) (*ConfirmCluesResult, error) {
	var parent model.Enterprise
	if err := s.db.First(&parent, enterpriseID).Error; err != nil {
		return nil, errors.New("目标企业不存在")
	}
	if len(in.Items) == 0 || len(in.Items) > 100 {
		return nil, errors.New("请选择 1 到 100 家待确认的线索企业")
	}

	res := &ConfirmCluesResult{
		Warnings: make([]string, 0),
	}
	selfLower := strings.ToLower(strings.TrimSpace(parent.Name))

	// Units a child may be attached under: the root and its current descendants, plus every
	// item linked under them earlier in this batch.
	attachable := map[string]uint{selfLower: parent.ID}
	if _, desc := s.enterpriseGraphNames(parent.ID); len(desc) > 0 {
		var descEnts []model.Enterprise
		_ = s.db.Select("id", "name").Where("name IN ?", desc).Find(&descEnts).Error
		for _, e := range descEnts {
			attachable[strings.ToLower(strings.TrimSpace(e.Name))] = e.ID
		}
	}

	// Process superior units before the units that name them as parent_name.
	items := orderConfirmItems(in.Items)

	for _, item := range items {
		name := strings.TrimSpace(item.Name)
		if name == "" || strings.ToLower(name) == selfLower {
			res.Skipped++
			continue
		}

		var child model.Enterprise
		if err := s.db.Where("name = ?", name).First(&child).Error; err != nil {
			created, cErr := s.CreateEnterprise(user, EnterpriseInput{
				Name:   name,
				Source: "cyberspace",
				Notes:  strings.TrimSpace(item.Notes),
			})
			if cErr != nil {
				res.Skipped++
				res.Warnings = append(res.Warnings, fmt.Sprintf("%s 创建失败: %v", name, cErr))
				continue
			}
			child = *created
			res.CreatedEnterprises++
		}

		relType := strings.TrimSpace(item.RelationType)
		if relType == "" {
			relType = "affiliate"
		}
		notes := strings.TrimSpace(item.Notes)
		if notes == "" {
			notes = "来源: 测绘线索反查确认"
		}
		parentID, childID := parent.ID, child.ID
		isUpward := strings.EqualFold(strings.TrimSpace(item.Direction), "parent")
		if isUpward {
			parentID, childID = child.ID, parent.ID
		} else if pn := strings.ToLower(strings.TrimSpace(item.ParentName)); pn != "" && pn != selfLower {
			if pid, ok := attachable[pn]; ok && pid != child.ID {
				parentID = pid
			} else {
				res.Warnings = append(res.Warnings, fmt.Sprintf("%s 的上级单位「%s」不在当前企业图谱中，已直接挂载到 %s", name, strings.TrimSpace(item.ParentName), parent.Name))
			}
		}
		_, rErr := s.CreateRelation(parentID, childID, relType, item.HoldingRatio, "", notes, "cyberspace")
		if rErr != nil {
			res.Skipped++
			res.Warnings = append(res.Warnings, fmt.Sprintf("%s 关联失败: %v", name, rErr))
			continue
		}
		if !isUpward {
			attachable[strings.ToLower(strings.TrimSpace(child.Name))] = child.ID
		}
		// First link any unlinked ICP records whose company_name already matches this enterprise.
		_ = s.db.Model(&model.ICPRecord{}).
			Where("enterprise_id IS NULL AND company_name = ?", child.Name).
			Update("enterprise_id", child.ID).Error

		// Associate up to 50 valid discovered domains without creating duplicate empty-license rows.
		if len(item.Domains) > 0 {
			entIDCopy := child.ID
			mainLic := strings.TrimSpace(item.MainLicense)
			compType := strings.TrimSpace(item.CompanyType)
			limit := len(item.Domains)
			if limit > 50 {
				limit = 50
			}
			for _, rawDom := range item.Domains[:limit] {
				dom := normalizeDomainClean(rawDom)
				if !isValidDomainName(dom) {
					continue
				}
				var existing []model.ICPRecord
				_ = s.db.Where("domain = ?", dom).Find(&existing).Error
				if len(existing) > 0 {
					for i := range existing {
						rec := &existing[i]
						if rec.EnterpriseID != nil {
							continue
						}
						if rec.CompanyName != "" && !strings.EqualFold(strings.TrimSpace(rec.CompanyName), strings.TrimSpace(child.Name)) {
							continue
						}
						rec.EnterpriseID = &entIDCopy
						rec.CompanyName = child.Name
						if rec.MainLicense == "" && mainLic != "" {
							rec.MainLicense = mainLic
						}
						if rec.CompanyType == "" && compType != "" {
							rec.CompanyType = compType
						}
						_ = s.db.Save(rec).Error
					}
					continue
				}
				_, _, _ = s.upsertICPRecord(user, ICPRecordInput{
					EnterpriseID: &entIDCopy,
					CompanyName:  child.Name,
					Domain:       dom,
					MainLicense:  mainLic,
					CompanyType:  compType,
					Source:       "cyberspace",
				})
			}
		}
		res.CreatedRelations++
	}

	return res, nil
}

func (s *EnterpriseService) ExportEnterpriseAssets(enterpriseID uint, q string, format string) ([]byte, string, string, error) {
	rows, err := s.ListEnterpriseAssets(enterpriseID, q)
	if err != nil {
		return nil, "", "", err
	}
	if len(rows) == 0 {
		return nil, "", "", errors.New("暂无可导出的企业聚合资产")
	}
	assets := make([]provider.Asset, 0, len(rows))
	for _, r := range rows {
		var a provider.Asset
		if r.AssetJSON != "" && json.Unmarshal([]byte(r.AssetJSON), &a) == nil {
			assets = append(assets, a)
			continue
		}
		assets = append(assets, provider.Asset{
			IP:      r.IP,
			Port:    r.Port,
			Domain:  r.Domain,
			URL:     r.URL,
			Title:   r.Title,
			Service: r.Service,
			Product: r.Product,
			ICP:     r.ICP,
			Org:     r.Org,
			Country: r.Country,
			City:    r.City,
			Sources: strings.Split(r.Sources, ","),
		})
	}
	return ExportAssets(assets, format)
}
