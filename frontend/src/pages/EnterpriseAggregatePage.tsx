import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Network, Play, Download, FolderPlus, Copy, ExternalLink, Database } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { EngineSelector, useSyncedEngineSelection } from '@/components/common/EngineSelector'
import { PaginationBar } from '@/components/common/PaginationBar'
import type { Asset, EnterpriseAsset } from '@/types'
import { useAuthStore } from '@/store/authStore'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { AssetDetailSheet } from '@/components/search/AssetDetailSheet'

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

export function EnterpriseAggregatePage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const canWrite = user?.role === 'admin' || user?.role === 'analyst'

  const paramId = Number(searchParams.get('enterpriseId') || 0)
  const [enterpriseId, setEnterpriseId] = useState<number>(paramId)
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

  const { data: enterprises } = useQuery({
    queryKey: ['enterprises', ''],
    queryFn: () => api.listEnterprises(''),
  })

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  })

  useEffect(() => {
    if (paramId > 0) {
      setEnterpriseId(paramId)
    } else if (!enterpriseId && enterprises && enterprises.length > 0) {
      setEnterpriseId(enterprises[0].id)
    }
  }, [paramId, enterpriseId, enterprises])

  const { data: assetsPage, isFetching: assetsLoading } = useQuery({
    queryKey: ['enterprise-assets', enterpriseId, assetFilter, page, pageSize],
    queryFn: () =>
      api.listEnterpriseAssetsPaged(enterpriseId, {
        q: assetFilter,
        page,
        page_size: pageSize,
      }),
    enabled: enterpriseId > 0,
  })
  const savedAssets = assetsPage?.items ?? []
  const totalAssets = assetsPage?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(totalAssets / (assetsPage?.page_size || pageSize)))

  useEffect(() => {
    if (assetsPage && page > totalPages) {
      setPage(totalPages)
    }
  }, [assetsPage, page, totalPages])

  const selectedEnterprise = useMemo(
    () => enterprises?.find((e) => e.id === enterpriseId),
    [enterprises, enterpriseId]
  )

  const aggregateMutation = useMutation({
    mutationFn: () =>
      api.aggregateEnterpriseAssets(enterpriseId, {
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
      toast.success(`聚合完成：覆盖 ${res.company_count} 家企业，共去重 ${res.total_assets} 条资产`)
      if (res.warnings && res.warnings.length > 0) {
        toast.warning(res.warnings.join('；'))
      }
      qc.invalidateQueries({ queryKey: ['enterprise-assets', enterpriseId] })
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['credit-summary'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const handleSaveToProject = async () => {
    if (!targetProjectId || totalAssets === 0) return
    setSavingToProject(true)
    try {
      const fullList = await api.listEnterpriseAssets(enterpriseId, assetFilter)
      if (fullList.length === 0) {
        toast.error('当前筛选下没有可入库的资产')
        return
      }
      const res = await api.addProjectAssets(targetProjectId, {
        assets: fullList.map(toAsset),
        tags: projectTags || selectedEnterprise?.name || '企业聚合',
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

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">企业数据聚合</h1>
        <p className="text-xs text-muted-foreground">
          自动串联「母公司 → 控股子公司 → ICP 备案域名/备案号 → 多引擎测绘去重」，形成完整企业暴露面台账
        </p>
      </div>

      {/* Control Panel */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Network className="h-4 w-4 text-primary" /> 聚合参数配置
          </CardTitle>
          <CardDescription className="text-xs">
            优先复用本地缓存池减少积分消耗；支持按股权层级与最低持股比例收窄聚合边界。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="grid gap-3 md:grid-cols-4">
            <div className="space-y-1 md:col-span-2">
              <Label className="text-xs">目标主企业</Label>
              <select
                value={enterpriseId}
                onChange={(e) => {
                  const id = Number(e.target.value)
                  setEnterpriseId(id)
                  setPage(1)
                  setSearchParams(id ? { enterpriseId: String(id) } : {})
                  setLastSummary(null)
                }}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
              >
                <option value={0}>请选择目标企业...</option>
                {enterprises?.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} (子公司 {e.subsidiary_count} · ICP {e.icp_count} · 资产 {e.asset_count})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">股权穿透层级</Label>
              <select
                value={maxDepth}
                onChange={(e) => setMaxDepth(Number(e.target.value))}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
              >
                <option value={1}>仅本企业 (0~1 级)</option>
                <option value={2}>穿透 2 级子公司</option>
                <option value={3}>穿透 3 级子公司</option>
              </select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">子公司最低持股比例</Label>
              <select
                value={minRatio}
                onChange={(e) => setMinRatio(Number(e.target.value))}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
              >
                <option value={0}>不限制比例</option>
                <option value={20}>≥ 20%</option>
                <option value={50}>≥ 50% (绝对控股)</option>
                <option value={100}>100% (全资子公司)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-1.5">
                <span className="text-muted-foreground">引擎:</span>
                <EngineSelector
                  compact
                  selected={providers}
                  onToggle={toggleProv}
                  enabledMap={enabledMap}
                  providersLoaded={providersLoaded}
                />
              </div>

              <div className="flex items-center gap-1.5">
                <Switch id="agg-icp" checked={includeICP} onCheckedChange={setIncludeICP} />
                <Label htmlFor="agg-icp" className="text-xs cursor-pointer">
                  包含 ICP 备案号
                </Label>
              </div>

              <div className="flex items-center gap-1.5">
                <Switch id="agg-org" checked={includeOrg} onCheckedChange={setIncludeOrg} />
                <Label htmlFor="agg-org" className="text-xs cursor-pointer">
                  按企业名称检索 (org)
                </Label>
              </div>

              <div className="flex items-center gap-1.5">
                <Switch id="agg-live" checked={forceLive} onCheckedChange={setForceLive} />
                <Label htmlFor="agg-live" className="text-xs cursor-pointer">
                  忽略缓存强制刷新
                </Label>
              </div>
            </div>

            {canWrite && (
              <Button
                disabled={!enterpriseId || providers.length === 0 || aggregateMutation.isPending}
                onClick={() => aggregateMutation.mutate()}
              >
                <Play className="h-3.5 w-3.5" />
                {aggregateMutation.isPending ? '聚合测绘中...' : '一键聚合测绘'}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Summary & Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          {lastSummary ? (
            <>
              <span>
                覆盖企业 <strong>{lastSummary.company_count}</strong> 家 · 域名{' '}
                <strong>{lastSummary.domain_count}</strong> 个 · 去重资产{' '}
                <strong className="text-primary">{lastSummary.total_assets}</strong> 条
              </span>
              {lastSummary.cached_hits > 0 && (
                <Badge variant="success" className="gap-1 text-[10px]">
                  <Database className="h-3 w-3" /> 命中本地缓存 {lastSummary.cached_hits} 批
                </Badge>
              )}
            </>
          ) : (
            <span>
              当前台账已沉淀 <strong>{totalAssets.toLocaleString()}</strong> 条聚合资产
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            value={assetFilter}
            onChange={(e) => {
              setAssetFilter(e.target.value)
              setPage(1)
            }}
            placeholder="筛 IP / 域名 / 标题 / 命中来源..."
            className="h-7 w-48 text-xs"
          />
          {canWrite && totalAssets > 0 && (
            <>
              <Button
                variant="secondary"
                size="sm"
                className="h-7 text-xs"
                onClick={() => {
                  const writable = projects?.filter((p) => !p.archived) ?? []
                  if (writable.length === 0) {
                    toast.error('请先在左侧「资产台账」创建一个未归档项目')
                    return
                  }
                  setTargetProjectId(writable[0].id)
                  setProjectTags(selectedEnterprise?.name || '企业聚合')
                  setProjectOpen(true)
                }}
              >
                <FolderPlus className="h-3.5 w-3.5" /> 入库台账
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() =>
                  api
                    .exportEnterpriseAssets(enterpriseId, 'xlsx', assetFilter)
                    .catch((e) => toast.error(e instanceof Error ? e.message : '导出失败'))
                }
              >
                <Download className="h-3 w-3" /> Excel
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() =>
                  api
                    .exportEnterpriseAssets(enterpriseId, 'csv', assetFilter)
                    .catch((e) => toast.error(e instanceof Error ? e.message : '导出失败'))
                }
              >
                CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() =>
                  api
                    .exportEnterpriseAssets(enterpriseId, 'ip_port', assetFilter)
                    .catch((e) => toast.error(e instanceof Error ? e.message : '导出失败'))
                }
              >
                IP:Port
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() =>
                  api
                    .exportEnterpriseAssets(enterpriseId, 'urls', assetFilter)
                    .catch((e) => toast.error(e instanceof Error ? e.message : '导出失败'))
                }
              >
                URLs
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Aggregated Assets Table */}
      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>资产地址 (IP:Port)</TableHead>
              <TableHead>网站标题 / 域名</TableHead>
              <TableHead>服务与组件</TableHead>
              <TableHead>命中来源 (关联路径)</TableHead>
              <TableHead>来源引擎</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {assetsLoading ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                  加载中...
                </TableCell>
              </TableRow>
            ) : !savedAssets || savedAssets.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-12 text-center text-muted-foreground">
                  当前企业暂无聚合资产，选择企业后点击右上角「一键聚合测绘」开始收集
                </TableCell>
              </TableRow>
            ) : (
              savedAssets.map((a) => (
                <TableRow
                  key={a.id}
                  className="cursor-pointer"
                  onClick={() => setSelectedAsset(toAsset(a))}
                >
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold">
                        {a.ip}:{a.port}
                      </span>
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-primary cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation()
                          navigator.clipboard.writeText(`${a.ip}:${a.port}`)
                          toast.success(`已复制 ${a.ip}:${a.port}`)
                        }}
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      {a.url && (
                        <a
                          href={a.url}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-muted-foreground hover:text-primary"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-[260px]">
                    <div className="truncate text-xs font-medium">{a.title || '-'}</div>
                    {a.domain && (
                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                        {a.domain}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    <div className="flex flex-wrap gap-1">
                      {a.service && (
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {a.service}
                        </Badge>
                      )}
                      {a.product && (
                        <Badge variant="secondary" className="text-[10px]">
                          {a.product}
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-[260px] truncate text-xs text-muted-foreground" title={a.matched_via}>
                    {a.matched_via || '-'}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {a.sources
                        .split(',')
                        .filter(Boolean)
                        .map((src) => (
                          <Badge
                            key={src}
                            variant={src === 'quake' ? 'quake' : src === 'fofa' ? 'fofa' : 'zoomeye'}
                          >
                            {src}
                          </Badge>
                        ))}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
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
      </Card>

      <AssetDetailSheet
        asset={selectedAsset}
        open={Boolean(selectedAsset)}
        onOpenChange={(open) => !open && setSelectedAsset(null)}
      />

      <Dialog open={projectOpen} onOpenChange={setProjectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>将企业聚合资产收藏到项目台账</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <Label className="text-xs">目标项目</Label>
              <select
                value={targetProjectId}
                onChange={(e) => setTargetProjectId(Number(e.target.value))}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {projects?.filter((p) => !p.archived).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.asset_count} 条)
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">资产标签</Label>
              <Input value={projectTags} onChange={(e) => setProjectTags(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setProjectOpen(false)}>
              取消
            </Button>
            <Button disabled={savingToProject} onClick={handleSaveToProject}>
              {savingToProject ? '入库中...' : `确认入库 (${totalAssets.toLocaleString()} 条)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
