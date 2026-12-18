import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Building2,
  Plus,
  Upload,
  Download,
  GitFork,
  Network,
  Pencil,
  Trash2,
  Link2,
  Unlink,
  ArrowDownRight,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import type { Enterprise, EnterpriseImportResult } from '@/types'
import { useAuthStore } from '@/store/authStore'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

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
  const fileRef = useRef<HTMLInputElement | null>(null)

  // Graph & Relation state
  const [graphRootId, setGraphRootId] = useState<number>(0)
  const [graphDepth, setGraphDepth] = useState(3)
  const [graphMinRatio, setGraphMinRatio] = useState(0)
  const [relOpen, setRelOpen] = useState(false)
  const [relParentId, setRelParentId] = useState<number>(0)
  const [relChildId, setRelChildId] = useState<number>(0)
  const [relType, setRelType] = useState<'investment' | 'branch' | 'affiliate'>('investment')
  const [relRatio, setRelRatio] = useState<string>('100')
  const [relAmount, setRelAmount] = useState('')

  const { data: enterprises, isLoading } = useQuery({
    queryKey: ['enterprises', searchQ],
    queryFn: () => api.listEnterprises(searchQ),
  })

  const effectiveRootId = graphRootId || enterprises?.[0]?.id || 0

  const { data: graphData, isFetching: graphLoading } = useQuery({
    queryKey: ['equity-graph', effectiveRootId, graphDepth, graphMinRatio],
    queryFn: () => api.getEquityGraph(effectiveRootId, graphDepth, graphMinRatio),
    enabled: effectiveRootId > 0 && tab === 'graph',
  })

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

  const saveEntMutation = useMutation({
    mutationFn: () =>
      editingEnt
        ? api.updateEnterprise(editingEnt.id, entForm)
        : api.createEnterprise(entForm),
    onSuccess: () => {
      toast.success(editingEnt ? '已更新企业档案' : '已新建企业档案')
      setEntDialogOpen(false)
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['equity-graph'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteEntMutation = useMutation({
    mutationFn: api.deleteEnterprise,
    onSuccess: () => {
      toast.success('已删除企业档案')
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['equity-graph'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const importMutation = useMutation({
    mutationFn: (file: File) => api.importEnterprises(file),
    onSuccess: (res) => {
      setImportResult(res)
      toast.success(`导入完成：企业 +${res.enterprises_created} / 关系 +${res.relations_created} / ICP +${res.icp_created}`)
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['icp-records'] })
      qc.invalidateQueries({ queryKey: ['equity-graph'] })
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
      qc.invalidateQueries({ queryKey: ['equity-graph'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteRelMutation = useMutation({
    mutationFn: api.deleteEnterpriseRelation,
    onSuccess: () => {
      toast.success('已移除股权关联')
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['equity-graph'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">企业清单与股权关系</h1>
          <p className="text-xs text-muted-foreground">
            管理目标企业档案与母子公司股权投资穿透图谱，支持导入 ENScan / Excel 表格
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => api.downloadEnterpriseTemplate()}>
            <Download className="h-3.5 w-3.5" /> 下载模板
          </Button>
          {canWrite && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setImportResult(null)
                  setImportOpen(true)
                }}
              >
                <Upload className="h-3.5 w-3.5" /> 导入 ENScan / Excel
              </Button>
              <Button size="sm" onClick={openCreateEnt}>
                <Plus className="h-3.5 w-3.5" /> 新建企业
              </Button>
            </>
          )}
        </div>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'list' | 'graph')}>
        <TabsList>
          <TabsTrigger value="list" className="gap-1.5">
            <Building2 className="h-3.5 w-3.5" /> 企业清单 ({enterprises?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="graph" className="gap-1.5">
            <GitFork className="h-3.5 w-3.5" /> 企业关系图谱
          </TabsTrigger>
        </TabsList>

        <TabsContent value="list" className="space-y-3">
          <div className="flex items-center gap-2">
            <Input
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="搜索企业名称、统一社会信用代码、法人、地区、标签..."
              className="max-w-sm text-xs"
            />
          </div>

          <Card className="overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>企业名称 / 信用代码</TableHead>
                  <TableHead>法人 / 注册资本</TableHead>
                  <TableHead>状态 / 地区</TableHead>
                  <TableHead>子公司</TableHead>
                  <TableHead>ICP 备案</TableHead>
                  <TableHead>聚合资产</TableHead>
                  <TableHead className="w-52 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                      加载中...
                    </TableCell>
                  </TableRow>
                ) : !enterprises || enterprises.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                      暂无企业档案，点击右上角「新建企业」或「导入 ENScan / Excel」开始
                    </TableCell>
                  </TableRow>
                ) : (
                  enterprises.map((e) => (
                    <TableRow key={e.id}>
                      <TableCell>
                        <div className="font-medium text-sm">{e.name}</div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {e.credit_code || e.website || '-'}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">
                        <div>{e.legal_person || '-'}</div>
                        <div className="text-[11px] text-muted-foreground">{e.reg_capital || '-'}</div>
                      </TableCell>
                      <TableCell className="text-xs">
                        <Badge variant="outline" className="text-[10px]">
                          {e.status || '存续'}
                        </Badge>
                        {e.region && (
                          <div className="mt-0.5 text-[11px] text-muted-foreground">{e.region}</div>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{e.subsidiary_count}</TableCell>
                      <TableCell className="font-mono text-xs">{e.icp_count}</TableCell>
                      <TableCell className="font-mono text-xs">{e.asset_count}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            title="查看股权关系图谱"
                            onClick={() => {
                              setGraphRootId(e.id)
                              setTab('graph')
                            }}
                          >
                            <GitFork className="h-3.5 w-3.5" /> 关系
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs text-primary"
                            title="联动子公司与 ICP 聚合测绘"
                            onClick={() => navigate(`/enterprise-agg?enterpriseId=${e.id}`)}
                          >
                            <Network className="h-3.5 w-3.5" /> 聚合
                          </Button>
                          {canWrite && (
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                onClick={() => openEditEnt(e)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                onClick={() => deleteEntMutation.mutate(e.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>

        <TabsContent value="graph" className="space-y-3">
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-muted-foreground">主企业:</span>
                <select
                  value={effectiveRootId}
                  onChange={(e) => setGraphRootId(Number(e.target.value))}
                  className="h-8 min-w-[220px] rounded-md border bg-background px-2.5 text-xs"
                >
                  {enterprises?.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>

                <span className="text-muted-foreground">穿透层级:</span>
                <select
                  value={graphDepth}
                  onChange={(e) => setGraphDepth(Number(e.target.value))}
                  className="h-8 rounded-md border bg-background px-2 text-xs"
                >
                  <option value={1}>1 级</option>
                  <option value={2}>2 级</option>
                  <option value={3}>3 级</option>
                  <option value={4}>4 级</option>
                </select>

                <span className="text-muted-foreground">最低持股:</span>
                <select
                  value={graphMinRatio}
                  onChange={(e) => setGraphMinRatio(Number(e.target.value))}
                  className="h-8 rounded-md border bg-background px-2 text-xs"
                >
                  <option value={0}>全部</option>
                  <option value={20}>≥ 20%</option>
                  <option value={50}>≥ 50% (控股)</option>
                  <option value={100}>100% (全资)</option>
                </select>
              </div>

              {canWrite && effectiveRootId > 0 && (
                <Button
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => {
                    setRelParentId(effectiveRootId)
                    const candidate = enterprises?.find((x) => x.id !== effectiveRootId)?.id || 0
                    setRelChildId(candidate)
                    setRelRatio('100')
                    setRelAmount('')
                    setRelOpen(true)
                  }}
                >
                  <Link2 className="h-3.5 w-3.5" /> 添加关联子公司
                </Button>
              )}
            </CardContent>
          </Card>

          {!effectiveRootId ? (
            <Card className="border-dashed">
              <CardContent className="py-12 text-center text-sm text-muted-foreground">
                请先创建或导入至少一家企业档案
              </CardContent>
            </Card>
          ) : graphLoading ? (
            <Card>
              <CardContent className="py-12 text-center text-sm text-muted-foreground">
                正在加载股权图谱...
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {nodesByDepth.map(([depth, nodes]) => (
                <Card key={depth}>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-xs font-semibold text-muted-foreground">
                      {depth === 0 ? '母公司主体 (根节点)' : `第 ${depth} 层关联 / 子公司 (${nodes.length} 家)`}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {nodes.map((node) => {
                      const incoming = (graphData?.edges ?? []).filter((ed) => ed.child_id === node.id)
                      return (
                        <div
                          key={node.id}
                          className="flex flex-col justify-between rounded-lg border bg-card p-3 shadow-2xs"
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="font-medium text-sm leading-snug">{node.name}</div>
                              <Badge variant="outline" className="shrink-0 text-[10px]">
                                {node.status || '存续'}
                              </Badge>
                            </div>
                            {node.credit_code && (
                              <div className="font-mono text-[11px] text-muted-foreground">
                                {node.credit_code}
                              </div>
                            )}
                            {incoming.map((ed) => {
                              const parentNode = graphData?.nodes.find((n) => n.id === ed.parent_id)
                              return (
                                <div
                                  key={ed.id}
                                  className="flex items-center justify-between rounded bg-muted/50 px-2 py-1 text-[11px]"
                                >
                                  <span className="flex items-center gap-1 truncate">
                                    <ArrowDownRight className="h-3 w-3 shrink-0 text-primary" />
                                    <span className="truncate">{parentNode?.name}</span>
                                    <Badge variant="secondary" className="text-[10px]">
                                      {REL_LABELS[ed.relation_type] || ed.relation_type}
                                      {ed.holding_ratio > 0 ? ` ${ed.holding_ratio}%` : ''}
                                    </Badge>
                                  </span>
                                  {canWrite && (
                                    <button
                                      type="button"
                                      title="解除该关联"
                                      onClick={() => deleteRelMutation.mutate(ed.id)}
                                      className="ml-1 text-muted-foreground hover:text-destructive cursor-pointer"
                                    >
                                      <Unlink className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              )
                            })}
                          </div>

                          <div className="mt-3 flex items-center justify-between border-t pt-2 text-[11px] text-muted-foreground">
                            <span>
                              ICP {node.icp_count} · 资产 {node.asset_count}
                            </span>
                            <div className="flex gap-1">
                              <button
                                type="button"
                                className="rounded px-1.5 py-0.5 text-primary hover:bg-primary/10 cursor-pointer"
                                onClick={() => setGraphRootId(node.id)}
                              >
                                设为根
                              </button>
                              <button
                                type="button"
                                className="rounded px-1.5 py-0.5 text-primary hover:bg-primary/10 cursor-pointer"
                                onClick={() => navigate(`/enterprise-agg?enterpriseId=${node.id}`)}
                              >
                                聚合测绘
                              </button>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Create / Edit Enterprise Dialog */}
      <Dialog open={entDialogOpen} onOpenChange={setEntDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingEnt ? '编辑企业档案' : '新建企业档案'}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              saveEntMutation.mutate()
            }}
            className="space-y-3 text-xs"
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 space-y-1">
                <Label className="text-xs">企业名称 *</Label>
                <Input
                  required
                  value={entForm.name}
                  onChange={(e) => setEntForm({ ...entForm, name: e.target.value })}
                  placeholder="请输入工商登记企业全称"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">统一社会信用代码</Label>
                <Input
                  value={entForm.credit_code}
                  onChange={(e) => setEntForm({ ...entForm, credit_code: e.target.value })}
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">法定代表人</Label>
                <Input
                  value={entForm.legal_person}
                  onChange={(e) => setEntForm({ ...entForm, legal_person: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">注册资本</Label>
                <Input
                  value={entForm.reg_capital}
                  onChange={(e) => setEntForm({ ...entForm, reg_capital: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">经营状态</Label>
                <Input
                  value={entForm.status}
                  onChange={(e) => setEntForm({ ...entForm, status: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">所属地区</Label>
                <Input
                  value={entForm.region}
                  onChange={(e) => setEntForm({ ...entForm, region: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">官网域名</Label>
                <Input
                  value={entForm.website}
                  onChange={(e) => setEntForm({ ...entForm, website: e.target.value })}
                  placeholder="example.com"
                  className="font-mono text-xs"
                />
              </div>
              <div className="col-span-2 space-y-1">
                <Label className="text-xs">标签 / 备注</Label>
                <Input
                  value={entForm.tags}
                  onChange={(e) => setEntForm({ ...entForm, tags: e.target.value })}
                  placeholder="如：主目标, 核心子公司"
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEntDialogOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={saveEntMutation.isPending}>
                保存
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add Equity Relation Dialog */}
      <Dialog open={relOpen} onOpenChange={setRelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>添加企业股权 / 关联关系</DialogTitle>
            <DialogDescription>
              建立母公司与子公司之间的持股比例或分支关系，系统会自动防止环形持股死循环。
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              createRelMutation.mutate()
            }}
            className="space-y-3 text-xs"
          >
            <div className="space-y-1">
              <Label className="text-xs">母公司 / 投资方</Label>
              <select
                value={relParentId}
                onChange={(e) => setRelParentId(Number(e.target.value))}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
              >
                {enterprises?.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">子公司 / 被投资方</Label>
              <select
                value={relChildId}
                onChange={(e) => setRelChildId(Number(e.target.value))}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
              >
                <option value={0}>请选择子公司...</option>
                {enterprises
                  ?.filter((e) => e.id !== relParentId)
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">关系类型</Label>
                <select
                  value={relType}
                  onChange={(e) => setRelType(e.target.value as 'investment' | 'branch' | 'affiliate')}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="investment">对外投资</option>
                  <option value="branch">分支机构</option>
                  <option value="affiliate">关联企业</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">持股比例 (%)</Label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  value={relRatio}
                  onChange={(e) => setRelRatio(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">认缴出资</Label>
                <Input
                  value={relAmount}
                  onChange={(e) => setRelAmount(e.target.value)}
                  placeholder="如 1000万"
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRelOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={createRelMutation.isPending || relChildId === 0}>
                确认关联
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Import ENScan / Excel / CSV Dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>导入 ENScan / Excel / CSV</DialogTitle>
            <DialogDescription>
              兼容 ENScan_GO 导出的多 Sheet Excel（企业信息 / 对外投资 / 控股企业 / 分支机构 / ICP备案）及平台标准导入模板。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.csv"
              className="block w-full rounded-md border border-input bg-background px-3 py-2 text-xs file:mr-3 file:rounded file:border-0 file:bg-primary/15 file:px-2.5 file:py-1 file:text-xs file:text-primary"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) {
                  importMutation.mutate(file)
                }
              }}
            />
            {importMutation.isPending && (
              <div className="text-muted-foreground">正在解析并入库，请稍候...</div>
            )}
            {importResult && (
              <div className="space-y-1 rounded-md border bg-muted/40 p-3">
                <div className="font-medium text-emerald-400">导入完成</div>
                <div>新增企业：{importResult.enterprises_created} 家</div>
                <div>新增股权关系：{importResult.relations_created} 条</div>
                <div>新增 ICP 备案：{importResult.icp_created} 条</div>
                {importResult.sheets_processed?.length > 0 && (
                  <div className="text-muted-foreground">
                    已处理工作表：{importResult.sheets_processed.join('、')}
                  </div>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => api.downloadEnterpriseTemplate()}>
              下载标准模板
            </Button>
            <Button onClick={() => setImportOpen(false)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
