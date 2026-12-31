import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  ContentSwitcher,
  InlineLoading,
  MenuButton,
  MenuItem,
  OverflowMenu,
  OverflowMenuItem,
  Search,
  Select,
  SelectItem,
  Switch,
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Tabs,
  TableCell,
  TableRow,
  Tag,
  TextInput,
  Toggle,
} from '@carbon/react'
import {
  ArrowDownRight,
  ArrowUpRight,
  ChartNetwork,
  Copy,
  DataBase,
  FolderAdd,
  Launch,
  Link as LinkIcon,
  PlayFilledAlt,
  Unlink,
  View,
  Search as SearchIcon,
} from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { EngineSelector, useSyncedEngineSelection } from '@/components/common/EngineSelector'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadFailed, Loading } from '@/components/common/LoadStates'
import type { GraphView } from '@/hooks/useGraphView'
import { useExpandedView } from '@/hooks/useExpandedView'
import { PaginationBar } from '@/components/common/PaginationBar'
import { ProviderTag } from '@/components/common/ProviderTag'
import { SimpleTable } from '@/components/common/SimpleTable'
import { FormModal } from '@/components/common/FormModal'
import { AssetDetailSheet } from '@/components/search/AssetDetailSheet'
import { EquityGraphCanvas, ExpandButton } from '@/components/enterprise/EquityGraphCanvas'
import { IcpRecords } from '@/components/targets/IcpRecords'
import type { Asset, Enterprise, EnterpriseAsset, RelationRef } from '@/types'

const REL_LABELS: Record<string, string> = {
  investment: '对外投资',
  branch: '分支机构',
  affiliate: '关联企业',
}

export type TargetView = 'graph' | 'icp' | 'assets'

function toAsset(ea: EnterpriseAsset): Asset {
  return {
    id: `${ea.ip}:${ea.port}:${ea.domain}`,
    ip: ea.ip,
    port: ea.port,
    transport: '',
    domain: ea.domain,
    host: ea.domain || ea.ip,
    url: ea.url,
    service: ea.service,
    protocol: ea.service,
    title: ea.title,
    status_code: 0,
    product: ea.product,
    version: '',
    os: '',
    components: [],
    banner: '',
    headers: '',
    ssl: '',
    icp: ea.icp,
    country: ea.country,
    province: '',
    city: ea.city,
    isp: '',
    asn: '',
    org: ea.org,
    updated_at: ea.updated_at,
    sources: ea.sources ? ea.sources.split(',').filter(Boolean) : [],
  }
}

/** Everything about one target enterprise. Remount (by key) to switch to another. */
export function TargetDetail({
  enterprise,
  canWrite,
  view,
  onViewChange,
  startAggregating,
  onAggregateOpened,
  onSelect,
  onAggregate,
  onOpenDetail,
  onEdit,
  onDelete,
  onImport,
  onAddRelation,
  onDeleteRelation,
  graphView: graphViewMode,
  onGraphViewChange: setGraphViewMode,
  graphExpanded,
  onGraphExpandedChange,
}: {
  enterprise: Enterprise
  canWrite: boolean
  view: TargetView
  onViewChange: (view: TargetView) => void
  /** Open the aggregation scope straight away (arrived through "聚合"). */
  startAggregating: boolean
  /** The request has been acted on, so a later one is noticed again. */
  onAggregateOpened: () => void
  onSelect: (id: number) => void
  onAggregate: (id: number) => void
  onOpenDetail: (id: number) => void
  onEdit: () => void
  onDelete: () => void
  onImport: () => void
  onAddRelation: (targetId: number, direction?: 'child' | 'parent') => void
  onDeleteRelation: (relation: RelationRef) => void
  graphView: GraphView
  onGraphViewChange: (view: GraphView) => void
  graphExpanded: boolean
  onGraphExpandedChange: (expanded: boolean) => void
}) {
  const id = enterprise.id
  const setView = onViewChange
  const moreRef = useRef<HTMLDivElement>(null)
  // The menu item is gone once the menu shuts, so a dialog it opens could not give the focus back to
  // it. Put the focus on the menu's own button first.
  const fromMenu = (action: () => void) => () => {
    moreRef.current?.querySelector('button')?.focus()
    action()
  }
  const qc = useQueryClient()
  const [scopeOpen, setScopeOpen] = useState(startAggregating)
  useEffect(() => {
    if (!startAggregating) return
    setScopeOpen(true)
    onAggregateOpened()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startAggregating])

  const [graphDepth, setGraphDepth] = useState(3)
  const [graphMinRatio, setGraphMinRatio] = useState(0)
  const [graphDirection, setGraphDirection] = useState<'both' | 'down' | 'up'>('both')

  const {
    data: graphData,
    isFetching: graphLoading,
    error: graphError,
    refetch: retryGraph,
  } = useQuery({
    queryKey: ['equity-graph', id, graphDepth, graphMinRatio, graphDirection],
    queryFn: () =>
      api.getEquityGraph(id, graphDepth, graphMinRatio, graphDirection),
    enabled: view === 'graph',
  })

  const graphStats = useMemo(() => {
    const nodes = graphData?.nodes ?? []
    const upstream = nodes.filter((n) => n.depth < 0).length
    const downstream = nodes.filter((n) => n.depth > 0).length
    const edges = graphData?.edges?.length ?? 0
    return { upstream, downstream, edges }
  }, [graphData])

  const nodesByDepth = useMemo(() => {
    const nodes = graphData?.nodes ?? []
    if (nodes.length === 0) return []
    const map = new Map<number, typeof nodes>()
    for (const n of nodes) {
      const list = map.get(n.depth) || []
      list.push(n)
      map.set(n.depth, list)
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0])
  }, [graphData])

  const [maxDepth, setMaxDepth] = useState(2)
  const [minRatio, setMinRatio] = useState(0)
  const {
    selected: providers,
    toggle: toggleProv,
    enabledMap,
    providersLoaded,
  } = useSyncedEngineSelection()
  const [includeICP, setIncludeICP] = useState(true)
  const [includeOrg, setIncludeOrg] = useState(false)
  const [forceLive, setForceLive] = useState(false)
  const [assetFilter, setAssetFilter] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [savingToProject, setSavingToProject] = useState(false)
  const [lastSummary, setLastSummary] = useState<{
    company_count: number
    domain_count: number
    icp_count: number
    total_assets: number
    cached_hits: number
  } | null>(null)

  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null)
  const [projectOpen, setProjectOpen] = useState(false)
  const [targetProjectId, setTargetProjectId] = useState<number>(0)
  const [projectTags, setProjectTags] = useState('企业聚合')

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  })

  const {
    data: assetsPage,
    isFetching: assetsLoading,
    error: assetsError,
    refetch: retryAssets,
  } = useQuery({
    queryKey: ['enterprise-assets', id, assetFilter, page, pageSize],
    queryFn: () =>
      api.listEnterpriseAssetsPaged(id, {
        q: assetFilter,
        page,
        page_size: pageSize,
      }),
    enabled: id > 0,
  })
  const savedAssets = assetsPage?.items ?? []
  const totalAssets = assetsPage?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(totalAssets / (assetsPage?.page_size || pageSize)))

  useEffect(() => {
    if (assetsPage && page > totalPages) {
      setPage(totalPages)
    }
  }, [assetsPage, page, totalPages])

  const aggregateMutation = useMutation({
    mutationFn: () =>
      api.aggregateEnterpriseAssets(id, {
        max_depth: maxDepth,
        min_ratio: minRatio,
        providers,
        include_icp: includeICP,
        include_org: includeOrg,
        force_live: forceLive,
      }),
    onSuccess: (res) => {
      setLastSummary({
        company_count: res.company_count,
        domain_count: res.domain_count,
        icp_count: res.icp_count,
        total_assets: res.total_assets,
        cached_hits: res.cached_hits,
      })
      setScopeOpen(false)
      setView('assets')
      toast.success(`聚合完成：覆盖 ${res.company_count} 家企业，共去重 ${res.total_assets} 条资产`)
      if (res.warnings && res.warnings.length > 0) {
        toast.warning(res.warnings.join('；'))
      }
      qc.invalidateQueries({ queryKey: ['enterprise-assets', id] })
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['credit-summary'] })
      qc.invalidateQueries({ queryKey: ['enterprise-detail'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const handleSaveToProject = async () => {
    if (!targetProjectId || totalAssets === 0) return
    setSavingToProject(true)
    try {
      const fullList = await api.listEnterpriseAssets(id, assetFilter)
      if (fullList.length === 0) {
        toast.error('当前筛选下没有可入库的资产')
        return
      }
      const res = await api.addProjectAssets(targetProjectId, {
        assets: fullList.map(toAsset),
        tags: projectTags || enterprise.name || '企业聚合',
        status: 'pending',
      })
      toast.success(`已入库 ${res.added} 条资产（去重跳过 ${res.skipped} 条）`)
      setProjectOpen(false)
      qc.invalidateQueries({ queryKey: ['projects'] })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '入库失败')
    } finally {
      setSavingToProject(false)
    }
  }

  const exportAggregated = (format: 'xlsx' | 'csv' | 'ip_port' | 'urls') =>
    api
      .exportEnterpriseAssets(id, format, assetFilter)
      .catch((e) => toast.error(e instanceof Error ? e.message : '导出失败'))

  // `name` is the other end of the edge, `own` the enterprise whose row this is
  const relationRow = (edgeId: number, icon: 'up' | 'down', name = '', own: string, type: string, ratio: number) => {
    const Icon = icon === 'up' ? ArrowUpRight : ArrowDownRight
    return (
      <div key={`${icon}-${edgeId}`} className="vl-support flex items-center gap-2">
        <span className="flex min-w-0 items-start gap-1">
          <Icon size={16} className="shrink-0" />
          <span className="min-w-0 break-words">
            {icon === 'up' ? '控股方' : '下级'}: {name}{' '}
            <Tag type="gray" size="sm">
              {REL_LABELS[type] || type}
              {ratio > 0 ? ` ${ratio}%` : ''}
            </Tag>
          </span>
        </span>
        {canWrite && (
          <Button
            kind="ghost"
            size="sm"
            hasIconOnly
            renderIcon={Unlink}
            iconDescription="解除该关联"
            tooltipPosition="left"
            onClick={() =>
              onDeleteRelation(
                icon === 'up' ? { id: edgeId, parent: name, child: own } : { id: edgeId, parent: own, child: name }
              )
            }
          />
        )}
      </div>
    )
  }

  const n = (v: number | undefined) => (v === undefined ? '—' : v.toLocaleString())
  const summary: [string, string][] = lastSummary
    ? [
        ['覆盖企业', n(lastSummary.company_count)],
        ['域名', n(lastSummary.domain_count)],
        ['备案记录', n(lastSummary.icp_count)],
        ['去重资产', n(lastSummary.total_assets)],
      ]
    : [
        ['控股方 / 子公司', `${n(enterprise.parent_count)} / ${n(enterprise.subsidiary_count)}`],
        ['备案记录', n(enterprise.icp_count)],
        ['聚合资产', n(enterprise.asset_count)],
      ]

  // only the graph tab has anything to expand
  const graphPanelRef = useExpandedView(graphExpanded && view === 'graph', () => onGraphExpandedChange(false))
  // leaving the tab some other way (the back button) must not bring it back expanded
  useEffect(() => {
    if (view !== 'graph') onGraphExpandedChange(false)
  }, [view, onGraphExpandedChange])

  const nodes = graphData?.nodes ?? []
  const legend = (
    <div className="vl-graph-legend vl-support">
      <span>
        <span className="vl-dot vl-dot--warning" /> 上游控股/股东 {graphData ? graphStats.upstream : '—'}
      </span>
      <span>
        <span className="vl-dot vl-dot--info" /> 当前中心
      </span>
      <span>
        <span className="vl-dot vl-dot--success" /> 下游子公司/关联 {graphData ? graphStats.downstream : '—'}
      </span>
      <span>关系连线 {graphData ? graphStats.edges : '—'}</span>
    </div>
  )

  return (
    <div className="vl-page vl-target">
      <div className="vl-page-header">
        <div className="vl-target-id">
          <h2 className="vl-subtitle break-words">{enterprise.name}</h2>
          <div className="vl-support mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <Tag type="outline" size="sm">{enterprise.status || '存续'}</Tag>
            {enterprise.credit_code && <span className="font-mono">{enterprise.credit_code}</span>}
            {enterprise.legal_person && <span>法人 {enterprise.legal_person}</span>}
            {enterprise.region && <span>{enterprise.region}</span>}
          </div>
        </div>
        <div className="vl-actions">
          {canWrite && (
            <Button
              kind="tertiary"
              size="md"
              renderIcon={PlayFilledAlt}
              aria-expanded={scopeOpen}
              onClick={() => setScopeOpen((v) => !v)}
            >
              聚合资产
            </Button>
          )}
          <Button className="vl-group-start" kind="ghost" size="md" renderIcon={View} onClick={() => onOpenDetail(id)}>
            企业详情
          </Button>
          {canWrite && (
            <div ref={moreRef}>
              <OverflowMenu
                size="md"
                flipped
                align="top-end"
                aria-label="更多企业操作"
                iconDescription="更多企业操作"
                menuOptionsClass="vl-more-menu"
              >
                <OverflowMenuItem itemText="编辑企业" onClick={fromMenu(onEdit)} />
                {/* asks before it deletes anything */}
                <OverflowMenuItem itemText="删除企业" isDelete hasDivider onClick={fromMenu(onDelete)} />
              </OverflowMenu>
            </div>
          )}
        </div>
      </div>

      {scopeOpen && (
        <section className="vl-panel vl-panel-body flex flex-col gap-4" aria-label="聚合范围">
          <div>
            <h3 className="vl-heading">聚合范围</h3>
            <p className="vl-support mt-1">
              串联「本企业 → 控股子公司 → 备案域名/备案号 → 多引擎去重」。优先复用本地缓存以节省积分。
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              id="agg-depth"
              labelText="股权穿透层级"
              value={maxDepth}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setMaxDepth(Number(e.target.value))}
            >
              <SelectItem value={1} text="仅本企业 (0~1 级)" />
              <SelectItem value={2} text="穿透 2 级子公司" />
              <SelectItem value={3} text="穿透 3 级子公司" />
            </Select>
            <Select
              id="agg-ratio"
              labelText="子公司最低持股比例"
              value={minRatio}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setMinRatio(Number(e.target.value))}
            >
              <SelectItem value={0} text="不限制比例" />
              <SelectItem value={20} text="≥ 20%" />
              <SelectItem value={50} text="≥ 50% (绝对控股)" />
              <SelectItem value={100} text="100% (全资子公司)" />
            </Select>
          </div>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-6">
              <EngineSelector
                compact
                selected={providers}
                onToggle={toggleProv}
                enabledMap={enabledMap}
                providersLoaded={providersLoaded}
              />
              <Toggle
                id="agg-icp"
                size="sm"
                labelText="包含 ICP 备案号"
                labelA="否"
                labelB="是"
                toggled={includeICP}
                onToggle={setIncludeICP}
              />
              <Toggle
                id="agg-org"
                size="sm"
                labelText="按企业名称检索 (org)"
                labelA="否"
                labelB="是"
                toggled={includeOrg}
                onToggle={setIncludeOrg}
              />
              <Toggle
                id="agg-live"
                size="sm"
                labelText="忽略缓存强制刷新"
                labelA="否"
                labelB="是"
                toggled={forceLive}
                onToggle={setForceLive}
              />
            </div>

            {canWrite && (
              <Button
                size="md"
                renderIcon={PlayFilledAlt}
                disabled={ providers.length === 0 || aggregateMutation.isPending}
                onClick={() => aggregateMutation.mutate()}
              >
                {aggregateMutation.isPending ? '正在聚合资产...' : '开始聚合'}
              </Button>
            )}
          </div>
        </section>
      )}

      <div className="vl-strip-wrap">
        <dl className="vl-strip" data-count={summary.length}>
          {summary.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className="vl-strip-value" style={{ '--chars': value.length } as React.CSSProperties}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {aggregateMutation.isPending && <InlineLoading description="正在聚合：展开股权、检索备案并向各引擎查询..." />}

      <div className="vl-target-tabs">
      <Tabs
        selectedIndex={['graph', 'icp', 'assets'].indexOf(view)}
        onChange={({ selectedIndex }) => setView((['graph', 'icp', 'assets'] as const)[selectedIndex])}
      >
        <TabList aria-label="企业数据">
          <Tab>股权关系</Tab>
          <Tab>备案域名</Tab>
          <Tab>资产</Tab>
        </TabList>
        <TabPanels>
          <TabPanel className="!px-0 !pb-0">
            {view === 'graph' && (
              <section
                ref={graphPanelRef}
                className={cn('vl-panel vl-graph-panel', graphExpanded && 'vl-graph-panel--expanded')}
                aria-label={graphExpanded ? `${enterprise.name} 股权关系` : '股权关系'}
                role={graphExpanded ? 'dialog' : undefined}
                aria-modal={graphExpanded || undefined}
              >
                <div className="vl-graph-bar">
                  <div className="vl-graph-filters">
                    <Select
                      id="target-graph-direction"
                      inline
                      size="sm"
                      labelText="方向"
                      value={graphDirection}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        setGraphDirection(e.target.value as 'both' | 'down' | 'up')
                      }
                    >
                      <SelectItem value="both" text="上下游全览" />
                      <SelectItem value="down" text="仅看下游子公司" />
                      <SelectItem value="up" text="仅看上游控股方" />
                    </Select>
                    <Select
                      id="target-graph-depth"
                      inline
                      size="sm"
                      labelText="层级"
                      value={graphDepth}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setGraphDepth(Number(e.target.value))}
                    >
                      {[1, 2, 3, 4].map((depth) => (
                        <SelectItem key={depth} value={depth} text={`${depth} 级`} />
                      ))}
                    </Select>
                    <Select
                      id="target-graph-ratio"
                      inline
                      size="sm"
                      labelText="持股"
                      value={graphMinRatio}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setGraphMinRatio(Number(e.target.value))}
                    >
                      <SelectItem value={0} text="全部" />
                      <SelectItem value={20} text="≥ 20%" />
                      <SelectItem value={50} text="≥ 50% (控股)" />
                      <SelectItem value={100} text="100% (全资)" />
                    </Select>
                  </div>

                  <div className="vl-graph-actions">
                    <div className="vl-graph-switch">
                      <ContentSwitcher
                        size="sm"
                        selectedIndex={graphViewMode === 'canvas' ? 0 : 1}
                        onChange={({ name }: { name?: string | number }) => setGraphViewMode(name as GraphView)}
                      >
                        <Switch name="canvas" text="图谱视图" />
                        <Switch name="list" text="列表视图" />
                      </ContentSwitcher>
                    </div>
                    {canWrite && (
                      <Button kind="ghost" size="sm" renderIcon={LinkIcon} onClick={() => onAddRelation(id, 'child')}>
                        添加关联关系
                      </Button>
                    )}
                  </div>
                </div>

                {graphLoading ? (
                  <Loading>正在加载股权图谱…</Loading>
                ) : !graphData ? (
                  <LoadFailed title="股权图谱加载失败" error={graphError} retry={retryGraph} />
                ) : graphViewMode === 'canvas' ? (
                  <EquityGraphCanvas
                    graph={graphData}
                    canWrite={canWrite}
                    legend={legend}
                    expanded={graphExpanded}
                    onToggleExpanded={() => onGraphExpandedChange(!graphExpanded)}
                    onSelectNode={(id) => onOpenDetail(id)}
                    onSetRoot={(id) => onSelect(id)}
                    onAddRelation={() => onAddRelation(id, 'child')}
                    onImport={onImport}
                  />
                ) : (
                  <>
                    <div className="vl-graph-legendbar">
                      {legend}
                      {/* only a way out: expanding is for the graph */}
                      {graphExpanded && (
                        <div className="vl-graph-zoom">
                          <ExpandButton expanded onClick={() => onGraphExpandedChange(false)} />
                        </div>
                      )}
                    </div>
                    {nodesByDepth.map(([depth, group]) => (
                      <section key={depth}>
                        <h3 className="vl-node-group vl-support">
                          {depth === 0
                            ? '当前中心企业 (根节点)'
                            : depth < 0
                            ? `上游控股 / 股东 (上 ${Math.abs(depth)} 层 · ${group.length} 家)`
                            : `下游子公司 / 关联 (第 ${depth} 层 · ${group.length} 家)`}
                        </h3>
                        <ul className="m-0 list-none p-0">
                          {group.map((node) => {
                            const incoming = graphData.edges.filter((ed) => ed.child_id === node.id)
                            const outgoing = graphData.edges.filter((ed) => ed.parent_id === node.id)
                            return (
                              <li key={node.id} className="vl-node-row">
                                <div className="vl-node-main">
                                  <div className="flex flex-wrap items-center gap-x-2">
                                    <button type="button" className="vl-text-button" onClick={() => onOpenDetail(node.id)}>
                                      {node.name}
                                    </button>
                                    <Tag type="outline" size="sm">{node.status || '存续'}</Tag>
                                  </div>
                                  {node.credit_code && <div className="vl-support font-mono">{node.credit_code}</div>}
                                  <div className="vl-support">
                                    控股 {node.parent_count ?? 0} · 子 {node.subsidiary_count ?? 0} · ICP {node.icp_count} ·
                                    资产 {node.asset_count}
                                  </div>
                                  {incoming.map((ed) =>
                                    relationRow(
                                      ed.id,
                                      'up',
                                      nodes.find((x) => x.id === ed.parent_id)?.name,
                                      node.name,
                                      ed.relation_type,
                                      ed.holding_ratio
                                    )
                                  )}
                                  {outgoing.map((ed) =>
                                    relationRow(
                                      ed.id,
                                      'down',
                                      nodes.find((x) => x.id === ed.child_id)?.name,
                                      node.name,
                                      ed.relation_type,
                                      ed.holding_ratio
                                    )
                                  )}
                                </div>
                                <div className="vl-node-actions">
                                  <Button kind="ghost" size="sm" onClick={() => onOpenDetail(node.id)}>
                                    详情
                                  </Button>
                                  {node.id !== id && (
                                    <Button kind="ghost" size="sm" renderIcon={ChartNetwork} onClick={() => onSelect(node.id)}>
                                      设为中心
                                    </Button>
                                  )}
                                  {canWrite && (
                                    <Button kind="ghost" size="sm" onClick={() => onAggregate(node.id)}>
                                      聚合资产
                                    </Button>
                                  )}
                                </div>
                              </li>
                            )
                          })}
                        </ul>
                      </section>
                    ))}
                  </>
                )}
              </section>
            )}
          </TabPanel>
          <TabPanel className="!px-0 !pb-0">
            {view === 'icp' && <IcpRecords enterprise={{ id, name: enterprise.name }} />}
          </TabPanel>
          <TabPanel className="!px-0 !pb-0">
      <section className="vl-panel">
        <div className="vl-panel-header">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              已沉淀 <strong>{totalAssets.toLocaleString()}</strong> 条聚合资产
            </span>
            {lastSummary && lastSummary.cached_hits > 0 && (
              <Tag type="green" size="sm">命中本地缓存 {lastSummary.cached_hits} 批</Tag>
            )}
          </div>

          <div className="vl-actions">
            <div className="w-64 max-w-full">
              <Search
                id="target-asset-filter"
                size="sm"
                labelText="筛选聚合资产"
                closeButtonLabelText="清空筛选"
                value={assetFilter}
                onChange={(e) => {
                  setAssetFilter(e.target.value)
                  setPage(1)
                }}
                placeholder="筛选资产"
              />
            </div>
            {canWrite && totalAssets > 0 && (
              <>
                <Button
                  kind="ghost"
                  size="sm"
                  renderIcon={FolderAdd}
                  onClick={() => {
                    const writable = projects?.filter((p) => !p.archived) ?? []
                    if (writable.length === 0) {
                      toast.error('请先到「资产」创建一个未归档项目')
                      return
                    }
                    setTargetProjectId(writable[0].id)
                    setProjectTags(enterprise.name || '企业聚合')
                    setProjectOpen(true)
                  }}
                >
                  入库台账
                </Button>
                <MenuButton kind="tertiary" size="sm" label="导出">
                  <MenuItem label="Excel (.xlsx)" onClick={() => exportAggregated('xlsx')} />
                  <MenuItem label="CSV" onClick={() => exportAggregated('csv')} />
                  <MenuItem label="IP:Port" onClick={() => exportAggregated('ip_port')} />
                  <MenuItem label="URLs" onClick={() => exportAggregated('urls')} />
                </MenuButton>
              </>
            )}
          </div>
        </div>

        {assetsLoading ? (
          <Loading />
        ) : savedAssets.length === 0 ? (
          assetsError ? (
            <LoadFailed title="聚合资产加载失败" error={assetsError} retry={retryAssets} />
          ) : assetFilter ? (
            <EmptyState icon={SearchIcon} title="没有匹配的资产">
              换个关键词再试
            </EmptyState>
          ) : (
            <EmptyState icon={DataBase} title="当前企业暂无聚合资产">
              {canWrite ? '点击上方「聚合资产」开始收集' : undefined}
            </EmptyState>
          )
        ) : (
          <SimpleTable
            label="聚合资产"
            headers={['资产地址 (IP:Port)', '网站标题 / 域名', '服务与组件', '命中来源 (关联路径)', '来源引擎']}
          >
            {savedAssets.map((a) => (
              <TableRow
                key={a.id}
                className="vl-clickable"
                tabIndex={0}
                onClick={() => setSelectedAsset(toAsset(a))}
                onKeyDown={(e: React.KeyboardEvent) => {
                  if (e.key !== 'Enter' || e.target !== e.currentTarget) return
                  // the drawer takes the focus at once; the same key press must not then close it
                  e.preventDefault()
                  setSelectedAsset(toAsset(a))
                }}
              >
                <TableCell>
                  <div className="flex items-center gap-1 whitespace-nowrap">
                    <span className="font-mono">
                      {a.ip}:{a.port}
                    </span>
                    <Button
                      kind="ghost"
                      size="sm"
                      hasIconOnly
                      renderIcon={Copy}
                      iconDescription="复制 IP:Port"
                      onClick={(e: React.MouseEvent) => {
                        e.stopPropagation()
                        navigator.clipboard.writeText(`${a.ip}:${a.port}`)
                        toast.success(`已复制 ${a.ip}:${a.port}`)
                      }}
                    />
                    {a.url && (
                      <Button
                        kind="ghost"
                        size="sm"
                        hasIconOnly
                        renderIcon={Launch}
                        iconDescription="在新标签页打开"
                        href={a.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e: React.MouseEvent) => e.stopPropagation()}
                      />
                    )}
                  </div>
                </TableCell>
                <TableCell className="max-w-[260px]">
                  <div className="truncate" title={a.title}>{a.title || '-'}</div>
                  {a.domain && <div className="vl-support truncate font-mono">{a.domain}</div>}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {a.service && <Tag type="outline" size="sm">{a.service}</Tag>}
                    {a.product && <Tag type="gray" size="sm">{a.product}</Tag>}
                  </div>
                </TableCell>
                <TableCell className="max-w-[260px] truncate" title={a.matched_via}>
                  {a.matched_via || '-'}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {a.sources.split(',').filter(Boolean).map((src) => (
                      <ProviderTag key={src} provider={src} />
                    ))}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </SimpleTable>
        )}
        <PaginationBar
          page={page}
          pageSize={assetsPage?.page_size || pageSize}
          total={totalAssets}
          onPageChange={setPage}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize)
            setPage(1)
          }}
          disabled={assetsLoading}
        />
      </section>

          </TabPanel>
        </TabPanels>
      </Tabs>
      </div>

      <AssetDetailSheet
        asset={selectedAsset}
        open={Boolean(selectedAsset)}
        onOpenChange={(open) => !open && setSelectedAsset(null)}
        className="vl-targets-surface"
      />

      <FormModal
        className="vl-targets-surface"
        open={projectOpen}
        onClose={() => setProjectOpen(false)}
        title="将企业聚合资产收藏到项目台账"
        onSubmit={handleSaveToProject}
        submitText={savingToProject ? '入库中...' : `确认入库 (${totalAssets.toLocaleString()} 条)`}
        submitDisabled={savingToProject}
      >
        <Select
          id="agg-project"
          labelText="目标项目"
          value={targetProjectId}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setTargetProjectId(Number(e.target.value))}
        >
          {projects?.filter((p) => !p.archived).map((p) => (
            <SelectItem key={p.id} value={p.id} text={`${p.name} (${p.asset_count} 条)`} />
          ))}
        </Select>
        <TextInput
          id="agg-tags"
          labelText="资产标签"
          value={projectTags}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setProjectTags(e.target.value)}
        />
      </FormModal>
    </div>
  )
}
