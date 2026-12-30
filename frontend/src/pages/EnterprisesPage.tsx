import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  ContentSwitcher,
  FileUploaderDropContainer,
  InlineLoading,
  InlineNotification,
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
  Tile,
} from '@carbon/react'
import {
  Add,
  ArrowDownRight,
  ArrowUpRight,
  ChartNetwork,
  Download,
  Edit,
  Link as LinkIcon,
  TrashCan,
  Unlink,
  Upload,
  View,
} from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { PaginationBar } from '@/components/common/PaginationBar'
import { EquityGraphCanvas } from '@/components/enterprise/EquityGraphCanvas'
import { EnterpriseDetailSheet } from '@/components/enterprise/EnterpriseDetailSheet'
import type {
  Enterprise,
  EnterpriseImportResult,
} from '@/types'
import { useAuthStore } from '@/store/authStore'
import { FormModal } from '@/components/common/FormModal'
import { PageHeader } from '@/components/common/PageHeader'
import { SimpleTable } from '@/components/common/SimpleTable'

const REL_LABELS: Record<string, string> = {
  investment: '对外投资',
  branch: '分支机构',
  affiliate: '关联企业',
}

export function EnterprisesPage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const canWrite = user?.role === 'admin' || user?.role === 'analyst'

  const [tab, setTab] = useState<'list' | 'graph'>('list')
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

  // Graph & Relation state
  const [graphRootId, setGraphRootId] = useState<number>(0)
  const [graphDepth, setGraphDepth] = useState(3)
  const [graphMinRatio, setGraphMinRatio] = useState(0)
  const [graphDirection, setGraphDirection] = useState<'both' | 'down' | 'up'>('both')
  const [graphViewMode, setGraphViewMode] = useState<'canvas' | 'list'>('canvas')
  const [relOpen, setRelOpen] = useState(false)
  const [relMode, setRelMode] = useState<'child' | 'parent'>('child')
  const [relParentId, setRelParentId] = useState<number>(0)
  const [relChildId, setRelChildId] = useState<number>(0)
  const [relType, setRelType] = useState<'investment' | 'branch' | 'affiliate'>('investment')
  const [relRatio, setRelRatio] = useState<string>('100')
  const [relAmount, setRelAmount] = useState('')

  const { data: enterprisesPage, isLoading } = useQuery({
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

  const { data: allEnterprises } = useQuery({
    queryKey: ['enterprises', ''],
    queryFn: () => api.listEnterprises(''),
  })

  const effectiveRootId = graphRootId || allEnterprises?.[0]?.id || enterprises[0]?.id || 0

  const { data: graphData, isFetching: graphLoading } = useQuery({
    queryKey: ['equity-graph', effectiveRootId, graphDepth, graphMinRatio, graphDirection],
    queryFn: () =>
      api.getEquityGraph(effectiveRootId, graphDepth, graphMinRatio, graphDirection),
    enabled: effectiveRootId > 0 && tab === 'graph',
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
    onSuccess: () => {
      toast.success(editingEnt ? '已更新企业档案' : '已新建企业档案')
      setEntDialogOpen(false)
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['enterprises-paged'] })
      qc.invalidateQueries({ queryKey: ['equity-graph'] })
      qc.invalidateQueries({ queryKey: ['enterprise-detail'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteEntMutation = useMutation({
    mutationFn: api.deleteEnterprise,
    onSuccess: () => {
      toast.success('已删除企业档案')
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['enterprises-paged'] })
      qc.invalidateQueries({ queryKey: ['equity-graph'] })
      qc.invalidateQueries({ queryKey: ['enterprise-detail'] })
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

  const deleteRelMutation = useMutation({
    mutationFn: api.deleteEnterpriseRelation,
    onSuccess: () => {
      toast.success('已移除股权关联')
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['enterprises-paged'] })
      qc.invalidateQueries({ queryKey: ['equity-graph'] })
      qc.invalidateQueries({ queryKey: ['enterprise-detail'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const openImport = () => {
    setImportResult(null)
    setImportOpen(true)
  }
  const rootChoices = allEnterprises ?? enterprises

  const relationRow = (edgeId: number, icon: 'up' | 'down', name: string | undefined, type: string, ratio: number) => {
    const Icon = icon === 'up' ? ArrowUpRight : ArrowDownRight
    return (
      <div key={`${icon}-${edgeId}`} className="flex items-center justify-between gap-2 text-xs">
        <span className="flex min-w-0 items-center gap-1">
          <Icon size={16} className="shrink-0" />
          <span className="truncate text-secondary">
            {icon === 'up' ? '控股方' : '下级'}: {name}
          </span>
          <Tag type="gray" size="sm">
            {REL_LABELS[type] || type}
            {ratio > 0 ? ` ${ratio}%` : ''}
          </Tag>
        </span>
        {canWrite && (
          <Button
            kind="ghost"
            size="sm"
            hasIconOnly
            renderIcon={Unlink}
            iconDescription="解除该关联"
            tooltipPosition="left"
            onClick={() => deleteRelMutation.mutate(edgeId)}
          />
        )}
      </div>
    )
  }

  return (
    <div className="vl-page">
      <PageHeader
        title="企业清单与股权关系"
        description="管理目标企业档案与母子公司股权投资穿透图谱，支持导入 ENScan / Excel 表格"
      >
        <Button kind="ghost" size="md" renderIcon={Download} onClick={() => api.downloadEnterpriseTemplate()}>
          下载模板
        </Button>
        {canWrite && (
          <>
            <Button kind="tertiary" size="md" renderIcon={Upload} onClick={openImport}>
              导入 ENScan / Excel
            </Button>
            <Button size="md" renderIcon={Add} onClick={openCreateEnt}>
              新建企业
            </Button>
          </>
        )}
      </PageHeader>

      <Tabs selectedIndex={tab === 'list' ? 0 : 1} onChange={({ selectedIndex }) => setTab(selectedIndex === 0 ? 'list' : 'graph')}>
        <TabList aria-label="企业视图" contained>
          <Tab>企业清单 ({totalEnterprises})</Tab>
          <Tab>企业关系图谱</Tab>
        </TabList>
        <TabPanels>
          <TabPanel className="!px-0">
            <section className="vl-panel">
              <div className="vl-panel-body">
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
                  placeholder="搜索企业名称、统一社会信用代码、法人、地区、标签..."
                />
              </div>
              <SimpleTable
                label="企业清单"
                headers={['企业名称 / 信用代码', '法人 / 注册资本', '状态 / 地区', '控股方 / 子公司', 'ICP 备案', '聚合资产', '操作']}
                isEmpty={isLoading || enterprises.length === 0}
                empty={isLoading ? '加载中...' : '暂无企业档案，点击右上角「新建企业」或「导入 ENScan / Excel」开始'}
              >
                {enterprises.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>
                      <button type="button" className="vl-text-button" onClick={() => openEnterpriseDetail(e.id)}>
                        {e.name}
                      </button>
                      <div className="font-mono text-xs text-secondary">{e.credit_code || e.website || '-'}</div>
                    </TableCell>
                    <TableCell>
                      <div>{e.legal_person || '-'}</div>
                      <div className="text-xs text-secondary">{e.reg_capital || '-'}</div>
                    </TableCell>
                    <TableCell>
                      <Tag type="outline" size="sm">{e.status || '存续'}</Tag>
                      {e.region && <div className="text-xs text-secondary">{e.region}</div>}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      <span title="上级控股公司 / 股东数">{e.parent_count ?? 0}</span>
                      <span className="mx-1 text-helper">/</span>
                      <span title="下级子公司 / 关联企业数">{e.subsidiary_count}</span>
                    </TableCell>
                    <TableCell className="tabular-nums">{e.icp_count}</TableCell>
                    <TableCell className="tabular-nums">{e.asset_count}</TableCell>
                    <TableCell>
                      <div className="flex whitespace-nowrap">
                        <Button
                          kind="ghost"
                          size="sm"
                          renderIcon={View}
                          title="查看企业详情、上下游关联与 ICP 备案"
                          onClick={() => openEnterpriseDetail(e.id)}
                        >
                          详情
                        </Button>
                        <Button
                          kind="ghost"
                          size="sm"
                          title="查看股权关系图谱"
                          onClick={() => {
                            setGraphRootId(e.id)
                            setTab('graph')
                          }}
                        >
                          关系
                        </Button>
                        <Button
                          kind="ghost"
                          size="sm"
                          title="联动子公司与 ICP 聚合测绘"
                          onClick={() => navigate(`/enterprise-agg?enterpriseId=${e.id}`)}
                        >
                          聚合
                        </Button>
                        {canWrite && (
                          <>
                            <Button
                              kind="ghost"
                              size="sm"
                              hasIconOnly
                              renderIcon={Edit}
                              iconDescription="编辑企业"
                              onClick={() => openEditEnt(e)}
                            />
                            <Button
                              kind="danger--ghost"
                              size="sm"
                              hasIconOnly
                              renderIcon={TrashCan}
                              iconDescription="删除企业"
                              onClick={() => deleteEntMutation.mutate(e.id)}
                            />
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </SimpleTable>
              <PaginationBar
                page={page}
                pageSize={enterprisesPage?.page_size || pageSize}
                total={totalEnterprises}
                onPageChange={setPage}
                onPageSizeChange={(nextSize) => {
                  setPageSize(nextSize)
                  setPage(1)
                }}
                disabled={isLoading}
              />
            </section>
          </TabPanel>

          <TabPanel className="!px-0">
            {tab === 'graph' && (
              <div className="flex flex-col gap-4">
                <section className="vl-panel vl-panel-body flex flex-wrap items-end justify-between gap-4">
                  <div className="flex flex-wrap items-end gap-4">
                    <div className="w-64">
                      <Select
                        id="graph-root"
                        labelText="主企业"
                        value={effectiveRootId}
                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setGraphRootId(Number(e.target.value))}
                      >
                        {rootChoices.map((e) => (
                          <SelectItem key={e.id} value={e.id} text={e.name} />
                        ))}
                      </Select>
                    </div>
                    <div className="w-44">
                      <Select
                        id="graph-direction"
                        labelText="穿透方向"
                        value={graphDirection}
                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                          setGraphDirection(e.target.value as 'both' | 'down' | 'up')
                        }
                      >
                        <SelectItem value="both" text="上下游全览" />
                        <SelectItem value="down" text="仅看下游子公司" />
                        <SelectItem value="up" text="仅看上游控股方" />
                      </Select>
                    </div>
                    <div className="w-28">
                      <Select
                        id="graph-depth"
                        labelText="穿透层级"
                        value={graphDepth}
                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setGraphDepth(Number(e.target.value))}
                      >
                        {[1, 2, 3, 4].map((n) => (
                          <SelectItem key={n} value={n} text={`${n} 级`} />
                        ))}
                      </Select>
                    </div>
                    <div className="w-36">
                      <Select
                        id="graph-ratio"
                        labelText="最低持股"
                        value={graphMinRatio}
                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setGraphMinRatio(Number(e.target.value))}
                      >
                        <SelectItem value={0} text="全部" />
                        <SelectItem value={20} text="≥ 20%" />
                        <SelectItem value={50} text="≥ 50% (控股)" />
                        <SelectItem value={100} text="100% (全资)" />
                      </Select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="w-56">
                      <ContentSwitcher
                        size="md"
                        selectedIndex={graphViewMode === 'canvas' ? 0 : 1}
                        onChange={({ name }: { name?: string | number }) => setGraphViewMode(name as 'canvas' | 'list')}
                      >
                        <Switch name="canvas" text="图谱视图" />
                        <Switch name="list" text="列表视图" />
                      </ContentSwitcher>
                    </div>
                    {canWrite && effectiveRootId > 0 && (
                      <>
                        <Button kind="ghost" size="md" renderIcon={Upload} onClick={openImport}>
                          导入
                        </Button>
                        <Button size="md" renderIcon={LinkIcon} onClick={() => openAddRelationModal(effectiveRootId, 'child')}>
                          添加关联关系
                        </Button>
                      </>
                    )}
                  </div>
                </section>

                {effectiveRootId > 0 && graphData && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag type="warm-gray" size="sm">上游控股公司 {graphStats.upstream} 家</Tag>
                    <Tag type="blue" size="sm">下游子公司/关联 {graphStats.downstream} 家</Tag>
                    <Tag type="gray" size="sm">关系连线 {graphStats.edges} 条</Tag>
                  </div>
                )}

                {!effectiveRootId ? (
                  <div className="vl-panel vl-empty">请先创建或导入至少一家企业档案</div>
                ) : graphLoading ? (
                  <div className="vl-panel vl-empty">
                    <InlineLoading description="正在加载股权图谱..." className="justify-center" />
                  </div>
                ) : graphViewMode === 'canvas' && graphData ? (
                  <EquityGraphCanvas
                    graph={graphData}
                    canWrite={canWrite}
                    onSelectNode={(id) => openEnterpriseDetail(id)}
                    onSetRoot={(id) => setGraphRootId(id)}
                    onAddRelation={() => openAddRelationModal(effectiveRootId, 'child')}
                    onImport={openImport}
                  />
                ) : (
                  nodesByDepth.map(([depth, nodes]) => (
                    <section key={depth}>
                      <h3 className="vl-stat-label mb-2">
                        {depth === 0
                          ? '当前中心企业 (根节点)'
                          : depth < 0
                          ? `上游控股 / 股东 (上 ${Math.abs(depth)} 层 · ${nodes.length} 家)`
                          : `下游子公司 / 关联 (第 ${depth} 层 · ${nodes.length} 家)`}
                      </h3>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {nodes.map((node) => {
                          const incoming = (graphData?.edges ?? []).filter((ed) => ed.child_id === node.id)
                          const outgoing = (graphData?.edges ?? []).filter((ed) => ed.parent_id === node.id)
                          return (
                            <Tile key={node.id} className="flex flex-col gap-2">
                              <div className="flex items-start justify-between gap-2">
                                <button type="button" className="vl-text-button" onClick={() => openEnterpriseDetail(node.id)}>
                                  {node.name}
                                </button>
                                <Tag type="outline" size="sm">{node.status || '存续'}</Tag>
                              </div>
                              {node.credit_code && <div className="font-mono text-xs text-secondary">{node.credit_code}</div>}
                              {incoming.map((ed) =>
                                relationRow(
                                  ed.id,
                                  'up',
                                  graphData?.nodes.find((n) => n.id === ed.parent_id)?.name,
                                  ed.relation_type,
                                  ed.holding_ratio
                                )
                              )}
                              {outgoing.map((ed) =>
                                relationRow(
                                  ed.id,
                                  'down',
                                  graphData?.nodes.find((n) => n.id === ed.child_id)?.name,
                                  ed.relation_type,
                                  ed.holding_ratio
                                )
                              )}
                              <div className="mt-auto text-xs text-helper">
                                控股 {node.parent_count ?? 0} · 子 {node.subsidiary_count ?? 0} · ICP {node.icp_count} · 资产{' '}
                                {node.asset_count}
                              </div>
                              <div className="flex">
                                <Button kind="ghost" size="sm" onClick={() => openEnterpriseDetail(node.id)}>
                                  详情
                                </Button>
                                <Button kind="ghost" size="sm" renderIcon={ChartNetwork} onClick={() => setGraphRootId(node.id)}>
                                  设为根
                                </Button>
                                <Button kind="ghost" size="sm" onClick={() => navigate(`/enterprise-agg?enterpriseId=${node.id}`)}>
                                  聚合
                                </Button>
                              </div>
                            </Tile>
                          )
                        })}
                      </div>
                    </section>
                  ))
                )}
              </div>
            )}
          </TabPanel>
        </TabPanels>
      </Tabs>

      <FormModal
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
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="导入 ENScan / Excel / CSV"
        description="兼容 ENScan_GO 导出的多 Sheet Excel（企业信息 / 对外投资 / 控股企业 / 分支机构 / ICP备案）及平台标准导入模板。"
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
        onOpenChange={setDetailOpen}
        onSelectEnterprise={(id) => setDetailEnterpriseId(id)}
        onSetGraphRoot={(id) => {
          setGraphRootId(id)
          setTab('graph')
        }}
        onAddRelation={(targetId, direction) => openAddRelationModal(targetId, direction)}
        onDeleteRelation={(relId) => deleteRelMutation.mutate(relId)}
      />
    </div>
  )
}
