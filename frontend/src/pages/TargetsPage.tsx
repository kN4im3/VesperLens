import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  ContentSwitcher,
  FileUploaderDropContainer,
  InlineLoading,
  InlineNotification,
  OverflowMenu,
  OverflowMenuItem,
  Search,
  Select,
  SelectItem,
  Switch,
  TextInput,
} from '@carbon/react'
import { Add, Catalog, ChevronDown, ChevronUp, Download, Enterprise as EnterpriseIcon, Search as SearchIcon, Upload } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadFailed, Loading } from '@/components/common/LoadStates'
import { useGraphView } from '@/hooks/useGraphView'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { PaginationBar } from '@/components/common/PaginationBar'
import { EnterpriseDetailSheet } from '@/components/enterprise/EnterpriseDetailSheet'
import { TargetDetail, type TargetView } from '@/components/targets/TargetDetail'
import type { Enterprise, EnterpriseImportResult, RelationRef } from '@/types'
import { useAuthStore } from '@/store/authStore'
import { FormModal } from '@/components/common/FormModal'

export function TargetsPage() {
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const canWrite = user?.role === 'admin' || user?.role === 'analyst'
  const navigate = useNavigate()
  const phone = useMediaQuery('(max-width: 41.98rem)')
  // The selected enterprise, its open tab and "start aggregating" live in the URL so they can be linked to.
  const [params, setParams] = useSearchParams()

  const [searchQ, setSearchQ] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  // Enterprise detail drawer state
  const [detailEnterpriseId, setDetailEnterpriseId] = useState<number | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)

  // Create / Edit Enterprise Dialog
  const [entDialogOpen, setEntDialogOpen] = useState(false)
  const [editingEnt, setEditingEnt] = useState<Enterprise | null>(null)
  const [entForm, setEntForm] = useState({
    name: '',
    credit_code: '',
    legal_person: '',
    reg_capital: '',
    status: '存续',
    industry: '',
    region: '',
    website: '',
    tags: '',
    notes: '',
  })

  // Import Excel/CSV Dialog
  const [importOpen, setImportOpen] = useState(false)
  const [importResult, setImportResult] = useState<EnterpriseImportResult | null>(null)

  // Relation dialog
  const [relOpen, setRelOpen] = useState(false)
  const [relMode, setRelMode] = useState<'child' | 'parent'>('child')
  const [relParentId, setRelParentId] = useState<number>(0)
  const [relChildId, setRelChildId] = useState<number>(0)
  const [relType, setRelType] = useState<'investment' | 'branch' | 'affiliate'>('investment')
  const [relRatio, setRelRatio] = useState<string>('100')
  const [relAmount, setRelAmount] = useState('')

  // Held here so that choosing another enterprise keeps the view, and the expanded graph stays open.
  const [graphView, setGraphView] = useGraphView()
  const [graphExpanded, setGraphExpanded] = useState(false)

  // On narrow screens the list folds away, so the chosen enterprise is not a screen further down.
  const [listOpen, setListOpen] = useState(false)
  const listToggle = useRef<HTMLButtonElement>(null)

  const {
    data: enterprisesPage,
    isLoading,
    error: listError,
    refetch: retryList,
  } = useQuery({
    queryKey: ['enterprises-paged', searchQ, page, pageSize],
    queryFn: () => api.listEnterprisesPaged({ q: searchQ, page, page_size: pageSize }),
  })
  const enterprises = enterprisesPage?.items ?? []
  const totalEnterprises = enterprisesPage?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(totalEnterprises / (enterprisesPage?.page_size || pageSize)))

  useEffect(() => {
    if (enterprisesPage && page > totalPages) {
      setPage(totalPages)
    }
  }, [enterprisesPage, page, totalPages])

  const {
    data: allEnterprises,
    error: allError,
    refetch: retryAll,
  } = useQuery({
    queryKey: ['enterprises', ''],
    queryFn: () => api.listEnterprises(''),
  })

  const requestedId = Number(params.get('id') || 0)
  const selected =
    allEnterprises?.find((e) => e.id === requestedId) ?? (allEnterprises ? allEnterprises[0] : undefined)
  const view = (['graph', 'icp', 'assets'].includes(params.get('view') || '') ? params.get('view') : 'graph') as TargetView

  const select = (id: number, extra: Record<string, string> = {}) => setParams({ id: String(id), ...extra })
  const setView = (next: TargetView) => {
    if (selected) setParams({ id: String(selected.id), view: next }, { replace: true })
  }

  const openCreateEnt = () => {
    setEditingEnt(null)
    setEntForm({
      name: '',
      credit_code: '',
      legal_person: '',
      reg_capital: '',
      status: '存续',
      industry: '',
      region: '',
      website: '',
      tags: '',
      notes: '',
    })
    setEntDialogOpen(true)
  }

  const openEditEnt = (e: Enterprise) => {
    setEditingEnt(e)
    setEntForm({
      name: e.name,
      credit_code: e.credit_code,
      legal_person: e.legal_person,
      reg_capital: e.reg_capital,
      status: e.status || '存续',
      industry: e.industry,
      region: e.region,
      website: e.website,
      tags: e.tags,
      notes: e.notes,
    })
    setEntDialogOpen(true)
  }

  const openAddRelationModal = (targetId: number, direction: 'child' | 'parent' = 'child') => {
    const pool = allEnterprises ?? enterprises
    const otherId = pool.find((x) => x.id !== targetId)?.id || 0
    setRelMode(direction)
    if (direction === 'parent') {
      setRelParentId(otherId)
      setRelChildId(targetId)
    } else {
      setRelParentId(targetId)
      setRelChildId(otherId)
    }
    setRelType('investment')
    setRelRatio('100')
    setRelAmount('')
    setRelOpen(true)
  }

  const openEnterpriseDetail = (id: number) => {
    setDetailEnterpriseId(id)
    setDetailOpen(true)
  }

  const saveEntMutation = useMutation({
    mutationFn: () =>
      editingEnt
        ? api.updateEnterprise(editingEnt.id, entForm)
        : api.createEnterprise(entForm),
    onSuccess: (saved) => {
      if (!editingEnt) select(saved.id)
      toast.success(editingEnt ? '已更新企业档案' : '已新建企业档案')
      setEntDialogOpen(false)
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['enterprises-paged'] })
      qc.invalidateQueries({ queryKey: ['equity-graph'] })
      qc.invalidateQueries({ queryKey: ['enterprise-detail'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  // Deleting takes the relations and assets with it, so it is asked about first.
  const [deletingEnt, setDeletingEnt] = useState<Enterprise | null>(null)

  const deleteEntMutation = useMutation({
    mutationFn: api.deleteEnterprise,
    onSuccess: (_, id) => {
      toast.success('已删除企业档案')
      // Drop it from the list at once so another one is selected, and never ask for it again.
      qc.setQueryData<Enterprise[]>(['enterprises', ''], (list) => list?.filter((e) => e.id !== id))
      // close once the list has caught up, then leave the focus on whichever enterprise is now shown
      return Promise.all([
        qc.invalidateQueries({ queryKey: ['enterprises'] }),
        qc.invalidateQueries({ queryKey: ['enterprises-paged'] }),
        qc.invalidateQueries({ queryKey: ['equity-graph'], predicate: (q) => q.queryKey[1] !== id }),
        qc.invalidateQueries({ queryKey: ['enterprise-detail'], predicate: (q) => q.queryKey[1] !== id }),
      ]).then(() => {
        setDeletingEnt(null)
        setTimeout(() => {
          const row = document.querySelector<HTMLElement>('.vl-ent-side .vl-navitem--active')
          ;(row?.offsetParent ? row : listToggle.current)?.focus()
        })
      })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const importMutation = useMutation({
    mutationFn: (file: File) => api.importEnterprises(file),
    onSuccess: (res) => {
      setImportResult(res)
      toast.success(`导入完成：企业 +${res.enterprises_created} / 关系 +${res.relations_created} / ICP +${res.icp_created}`)
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['enterprises-paged'] })
      qc.invalidateQueries({ queryKey: ['icp-records'] })
      qc.invalidateQueries({ queryKey: ['equity-graph'] })
      qc.invalidateQueries({ queryKey: ['enterprise-detail'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const createRelMutation = useMutation({
    mutationFn: () =>
      api.createEnterpriseRelation(relParentId, {
        child_id: relChildId,
        relation_type: relType,
        holding_ratio: parseFloat(relRatio) || 0,
        invest_amount: relAmount,
      }),
    onSuccess: () => {
      toast.success('已添加股权关系')
      setRelOpen(false)
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['enterprises-paged'] })
      qc.invalidateQueries({ queryKey: ['equity-graph'] })
      qc.invalidateQueries({ queryKey: ['enterprise-detail'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const [unlinking, setUnlinking] = useState<RelationRef | null>(null)

  const deleteRelMutation = useMutation({
    mutationFn: api.deleteEnterpriseRelation,
    onSuccess: async () => {
      toast.success('已移除股权关联')
      // close only once the row is gone, so the focus is not handed back to it
      await Promise.all(
        ['enterprises', 'enterprises-paged', 'equity-graph', 'enterprise-detail'].map((key) =>
          qc.invalidateQueries({ queryKey: [key] })
        )
      )
      setUnlinking(null)
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const openImport = () => {
    setImportResult(null)
    setImportOpen(true)
  }
  const rootChoices = allEnterprises ?? enterprises

  const closeList = () => {
    setListOpen(false)
    // only there on narrow screens; elsewhere the focus stays on the row
    listToggle.current?.focus()
  }

  return (
    <div className="vl-page vl-targets">
      <div className="vl-page-header">
        <h1 className="vl-title">目标企业</h1>
        <div className="vl-actions">
          {/* a phone has room for the two things that add data; the library moves into the menu */}
          {!(phone && canWrite) && (
            <Button as={Link} to="/targets/icp" kind="ghost" size="md" renderIcon={Catalog}>
              全部备案记录
            </Button>
          )}
          {/* the import dialog offers the template too, but only those who can import ever see it */}
          {!canWrite && (
            <Button kind="ghost" size="md" renderIcon={Download} onClick={() => api.downloadEnterpriseTemplate()}>
              下载模板
            </Button>
          )}
          {canWrite && (
            <>
              <Button className="vl-group-start" kind="tertiary" size="md" renderIcon={Upload} onClick={openImport}>
                导入数据
              </Button>
              <Button size="md" renderIcon={Add} onClick={openCreateEnt}>
                新建企业
              </Button>
              {phone && (
                <OverflowMenu
                  size="md"
                  flipped
                  align="top-end"
                  aria-label="更多页面操作"
                  iconDescription="更多页面操作"
                  menuOptionsClass="vl-more-menu"
                >
                  <OverflowMenuItem itemText="全部备案记录" onClick={() => navigate('/targets/icp')} />
                </OverflowMenu>
              )}
            </>
          )}
        </div>
      </div>

      <div className="vl-split">
        <aside
          className={cn('vl-split-side vl-ent-side', listOpen && 'vl-ent-side--open')}
          aria-label="企业列表"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && listOpen) closeList()
          }}
        >
          <button
            ref={listToggle}
            type="button"
            className="vl-ent-toggle"
            aria-expanded={listOpen}
            aria-controls="ent-list"
            onClick={() => setListOpen((open) => !open)}
          >
            <span>切换企业{enterprisesPage ? ` · 共 ${totalEnterprises.toLocaleString()} 家` : ''}</span>
            {listOpen ? <ChevronUp size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
          </button>

          <div id="ent-list" className="vl-ent-list">
            <Search
              id="ent-search"
              size="md"
              labelText="搜索企业"
              closeButtonLabelText="清空搜索"
              value={searchQ}
              onChange={(e) => {
                setSearchQ(e.target.value)
                setPage(1)
              }}
              placeholder="搜索企业"
            />
            <ul className="vl-pick-list">
              {enterprises.map((e) => (
                <li key={e.id}>
                  <button
                    type="button"
                    className={cn('vl-navitem', selected?.id === e.id && 'vl-navitem--active')}
                    aria-current={selected?.id === e.id ? 'true' : undefined}
                    title={e.name}
                    onClick={() => {
                      select(e.id)
                      closeList()
                    }}
                  >
                    <span className="min-w-0">
                      <span className="vl-ent-name">{e.name}</span>
                      <span className="vl-support block">
                        子公司 {e.subsidiary_count} · 备案 {e.icp_count} · 资产 {e.asset_count}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {enterprises.length === 0 &&
              (listError ? (
                <LoadFailed title="企业列表加载失败" error={listError} retry={retryList} />
              ) : isLoading ? (
                <Loading />
              ) : searchQ ? (
                <EmptyState icon={SearchIcon} title="没有匹配的企业">
                  换个名称再试
                </EmptyState>
              ) : (
                <EmptyState icon={EnterpriseIcon} title="暂无企业档案" />
              ))}
            {totalEnterprises > pageSize && (
              <PaginationBar
                page={page}
                pageSize={enterprisesPage?.page_size || pageSize}
                total={totalEnterprises}
                onPageChange={setPage}
                disabled={isLoading}
              />
            )}
          </div>
        </aside>

        <div className="vl-split-main">
          {selected ? (
            <TargetDetail
              key={selected.id}
              enterprise={selected}
              canWrite={canWrite}
              view={view}
              onViewChange={setView}
              graphView={graphView}
              onGraphViewChange={setGraphView}
              graphExpanded={graphExpanded}
              onGraphExpandedChange={setGraphExpanded}
              startAggregating={params.get('aggregate') === '1'}
              onAggregateOpened={() => setParams({ id: String(selected.id), view }, { replace: true })}
              onSelect={(id) => select(id)}
              onAggregate={(id) => select(id, { aggregate: '1' })}
              onOpenDetail={openEnterpriseDetail}
              onEdit={() => openEditEnt(selected)}
              onDelete={() => setDeletingEnt(selected)}
              onImport={openImport}
              onAddRelation={openAddRelationModal}
              onDeleteRelation={setUnlinking}
            />
          ) : allEnterprises ? (
            <EmptyState icon={EnterpriseIcon} title="暂无企业档案" panel>
              {canWrite ? '点击「新建企业」或「导入数据」开始' : '当前账号为只读，暂时没有可查看的企业'}
            </EmptyState>
          ) : allError ? (
            <LoadFailed title="企业档案加载失败" error={allError} retry={retryAll} panel />
          ) : (
            <Loading panel />
          )}
        </div>
      </div>

      <FormModal
        className="vl-targets-surface"
        open={Boolean(deletingEnt)}
        onClose={() => setDeletingEnt(null)}
        title="删除企业"
        danger
        submitText={deleteEntMutation.isPending ? '正在删除…' : '确认删除'}
        submitDisabled={deleteEntMutation.isPending}
        onSubmit={() => deletingEnt && deleteEntMutation.mutate(deletingEnt.id)}
      >
        <p className="m-0 break-words">确定要删除企业「{deletingEnt?.name}」吗？</p>
        <p className="m-0 text-secondary">
          它的股权关系和聚合资产会一并删除，备案记录保留但不再关联该企业。删除后无法恢复。
        </p>
      </FormModal>

      <FormModal
        className="vl-targets-surface"
        open={Boolean(unlinking)}
        onClose={() => setUnlinking(null)}
        title="解除关联关系"
        danger
        submitText={deleteRelMutation.isPending ? '正在解除…' : '解除'}
        submitDisabled={deleteRelMutation.isPending}
        onSubmit={() => unlinking && deleteRelMutation.mutate(unlinking.id)}
      >
        <p className="m-0 break-words">
          确认解除「{unlinking?.parent}」与「{unlinking?.child}」的关联关系吗？
        </p>
        <p className="m-0 text-secondary">两家企业的档案会保留；持股比例等关系信息会删除，需要时要重新录入。</p>
      </FormModal>

      <FormModal
        className="vl-targets-surface"
        open={entDialogOpen}
        onClose={() => setEntDialogOpen(false)}
        title={editingEnt ? '编辑企业档案' : '新建企业档案'}
        size="md"
        onSubmit={() => saveEntMutation.mutate()}
        submitText="保存"
        submitDisabled={saveEntMutation.isPending}
      >
          <TextInput
            id="ent-name"
            labelText="企业名称 *"
            required
            placeholder="请输入工商登记企业全称"
            value={entForm.name}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEntForm({ ...entForm, name: e.target.value })}
          />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextInput
            id="ent-code"
            labelText="统一社会信用代码"
            value={entForm.credit_code}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEntForm({ ...entForm, credit_code: e.target.value })}
          />
          <TextInput
            id="ent-legal"
            labelText="法定代表人"
            value={entForm.legal_person}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEntForm({ ...entForm, legal_person: e.target.value })}
          />
          <TextInput
            id="ent-capital"
            labelText="注册资本"
            value={entForm.reg_capital}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEntForm({ ...entForm, reg_capital: e.target.value })}
          />
          <TextInput
            id="ent-status"
            labelText="经营状态"
            value={entForm.status}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEntForm({ ...entForm, status: e.target.value })}
          />
          <TextInput
            id="ent-region"
            labelText="所属地区"
            value={entForm.region}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEntForm({ ...entForm, region: e.target.value })}
          />
          <TextInput
            id="ent-website"
            labelText="官网域名"
            placeholder="example.com"
            value={entForm.website}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEntForm({ ...entForm, website: e.target.value })}
          />
        </div>
          <TextInput
            id="ent-tags"
            labelText="标签 / 备注"
            placeholder="如：主目标, 核心子公司"
            value={entForm.tags}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEntForm({ ...entForm, tags: e.target.value })}
          />
      </FormModal>

      <FormModal
        className="vl-targets-surface"
        open={relOpen}
        onClose={() => setRelOpen(false)}
        title="添加企业股权 / 关联关系"
        description="建立母公司与子公司之间的持股比例或分支关系，系统会自动防止环形持股死循环。"
        size="md"
        onSubmit={() => createRelMutation.mutate()}
        submitText="确认关联"
        submitDisabled={createRelMutation.isPending || relChildId === 0}
      >
        <ContentSwitcher
          size="md"
          selectedIndex={relMode === 'child' ? 0 : 1}
          onChange={({ name }: { name?: string | number }) => {
            if (name !== relMode) {
              setRelMode(name as 'child' | 'parent')
              setRelParentId(relChildId)
              setRelChildId(relParentId)
            }
          }}
        >
          <Switch name="child" text="添加下级子公司 / 关联" />
          <Switch name="parent" text="添加上级控股公司 / 股东" />
        </ContentSwitcher>
        <Select
          id="rel-parent"
          labelText={relMode === 'parent' ? '上级控股公司 / 股东（投资方）' : '母公司 / 投资方'}
          value={relParentId}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setRelParentId(Number(e.target.value))}
        >
          <SelectItem value={0} text="请选择投资方..." />
          {rootChoices
            .filter((e) => e.id !== relChildId || relMode === 'child')
            .map((e) => (
              <SelectItem key={e.id} value={e.id} text={e.name} />
            ))}
        </Select>
        <Select
          id="rel-child"
          labelText={relMode === 'parent' ? '当前企业（被投资方）' : '子公司 / 被投资方'}
          value={relChildId}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setRelChildId(Number(e.target.value))}
        >
          <SelectItem value={0} text="请选择子公司..." />
          {rootChoices
            .filter((e) => e.id !== relParentId)
            .map((e) => (
              <SelectItem key={e.id} value={e.id} text={e.name} />
            ))}
        </Select>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Select
            id="rel-type"
            labelText="关系类型"
            value={relType}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
              setRelType(e.target.value as 'investment' | 'branch' | 'affiliate')
            }
          >
            <SelectItem value="investment" text="对外投资" />
            <SelectItem value="branch" text="分支机构" />
            <SelectItem value="affiliate" text="关联企业" />
          </Select>
          <TextInput
            id="rel-ratio"
            labelText="持股比例 (%)"
            type="number"
            min={0}
            max={100}
            step="0.1"
            value={relRatio}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRelRatio(e.target.value)}
          />
          <TextInput
            id="rel-amount"
            labelText="认缴出资"
            value={relAmount}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRelAmount(e.target.value)}
            placeholder="如 1000万"
          />
        </div>
      </FormModal>

      <FormModal
        className="vl-targets-surface"
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="导入数据"
        description="支持 .xlsx 和 .csv 文件：ENScan_GO 导出的多 Sheet Excel（企业信息 / 对外投资 / 控股企业 / 分支机构 / ICP备案），或按标准模板填写的表格。"
        cancelText="关闭"
      >
        <FileUploaderDropContainer
          labelText="点击选择或拖入 .xlsx / .csv 文件"
          accept={['.xlsx', '.csv']}
          disabled={importMutation.isPending}
          onAddFiles={(_, { addedFiles }) => {
            const file = addedFiles[0]
            if (file) importMutation.mutate(file)
          }}
        />
        <div>
          <Button kind="ghost" size="sm" renderIcon={Download} onClick={() => api.downloadEnterpriseTemplate()}>
            下载标准模板
          </Button>
        </div>
        {importMutation.isPending && <InlineLoading description="正在解析并入库，请稍候..." />}
        {importResult && (
          <InlineNotification
            kind="success"
            lowContrast
            hideCloseButton
            title="导入完成"
            subtitle={`新增企业 ${importResult.enterprises_created} 家 · 股权关系 ${importResult.relations_created} 条 · ICP 备案 ${importResult.icp_created} 条${
              importResult.sheets_processed?.length ? `；已处理工作表：${importResult.sheets_processed.join('、')}` : ''
            }`}
          />
        )}
      </FormModal>

      <EnterpriseDetailSheet
        enterpriseId={detailEnterpriseId}
        open={detailOpen}
        canWrite={canWrite}
        currentId={selected?.id}
        currentTab={view}
        onOpenChange={setDetailOpen}
        onSelectEnterprise={(id) => setDetailEnterpriseId(id)}
        onSetGraphRoot={(id) => select(id, { view: 'graph' })}
        onAggregate={(id) => {
          setDetailOpen(false)
          select(id, { aggregate: '1' })
        }}
        onAddRelation={(targetId, direction) => openAddRelationModal(targetId, direction)}
        onDeleteRelation={setUnlinking}
      />
    </div>
  )
}
