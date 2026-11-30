import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Search,
  Sparkles,
  Wand2,
  BookmarkPlus,
  Download,
  Copy,
  ExternalLink,
  AlertTriangle,
  Database,
  Zap,
  ChevronLeft,
  ChevronRight,
  Layers,
  FolderPlus,
  FileSpreadsheet,
  SlidersHorizontal,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { Asset, SearchResponse, StructuredQuery } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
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
import { AssetDetailSheet } from '@/components/search/AssetDetailSheet'
import { FacetSidebar } from '@/components/search/FacetSidebar'
import { QueryBuilderModal } from '@/components/search/QueryBuilderModal'

type EngineMode = 'quake' | 'zoomeye' | 'fofa' | 'aggregate'

export function SearchPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const isViewer = user?.role === 'viewer'
  const canExport = user?.role === 'admin' || user?.role === 'analyst'

  const [engineMode, setEngineMode] = useState<EngineMode>('quake')
  const [queryText, setQueryText] = useState('')
  const [structured, setStructured] = useState<StructuredQuery | undefined>(undefined)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [forceLive, setForceLive] = useState(false)
  const [subType, setSubType] = useState('all')

  const [result, setResult] = useState<SearchResponse | null>(null)
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [showMobileFacets, setShowMobileFacets] = useState(false)
  const [builderOpen, setBuilderOpen] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [saveTags, setSaveTags] = useState('')
  const [saveShared, setSaveShared] = useState(false)

  // Async multi-page export dialog
  const [asyncExportOpen, setAsyncExportOpen] = useState(false)
  const [exportProvider, setExportProvider] = useState<'quake' | 'zoomeye' | 'fofa'>('quake')
  const [exportFormat, setExportFormat] = useState<'xlsx' | 'csv' | 'json'>('xlsx')
  const [exportCount, setExportCount] = useState(200)

  // Add to project workspace dialog
  const [projectOpen, setProjectOpen] = useState(false)
  const [targetProjectId, setTargetProjectId] = useState<number>(0)
  const [projectTags, setProjectTags] = useState('')

  const { data: presets } = useQuery({
    queryKey: ['search-presets'],
    queryFn: api.getPresets,
    staleTime: 300_000,
  })

  const { data: providers } = useQuery({
    queryKey: ['providers'],
    queryFn: api.listProviders,
  })

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  })

  const searchMutation = useMutation({
    mutationFn: api.search,
    onSuccess: (data) => {
      setResult(data)
      setSelectedIds(new Set())
      qc.invalidateQueries({ queryKey: ['query-history'] })
      if (!data.from_cache) {
        qc.invalidateQueries({ queryKey: ['provider-quotas'] })
      }
      if (data.warnings && data.warnings.length > 0) {
        toast.warning(data.warnings.join('；'))
      }
    },
    onError: (err: Error) => {
      toast.error(err.message)
    },
  })

  const createAsyncExport = useMutation({
    mutationFn: () =>
      api.createExportTask({
        provider: exportProvider,
        query: queryText,
        format: exportFormat,
        target_count: exportCount,
      }),
    onSuccess: () => {
      toast.success('后台导出任务已启动，完成后可在「导出与历史」下载')
      setAsyncExportOpen(false)
      qc.invalidateQueries({ queryKey: ['export-tasks'] })
      navigate('/history', { state: { tab: 'exports' } })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const runSearch = (
    override?: Partial<{
      mode: EngineMode
      query: string
      sq?: StructuredQuery
      targetPage: number
      targetSize: number
    }>
  ) => {
    const activeMode = override?.mode ?? engineMode
    const activeQuery = override?.query ?? queryText
    const activeSQ = override && 'sq' in override ? override.sq : structured
    const targetPage = override?.targetPage ?? 1
    const targetSize = override?.targetSize ?? pageSize

    if (!activeQuery.trim() && !activeSQ) {
      toast.error('请输入测绘查询语法，或点击“可视化构建”')
      return
    }

    setPage(targetPage)
    const providerList =
      activeMode === 'aggregate' ? ['quake', 'zoomeye', 'fofa'] : [activeMode]

    searchMutation.mutate({
      mode: activeMode === 'aggregate' ? 'aggregate' : 'single',
      providers: providerList,
      query: activeQuery,
      structured: activeSQ,
      page: targetPage,
      page_size: targetSize,
      force_live: isViewer ? false : forceLive,
      sub_type: subType,
      quake_latest: true,
    })
  }

  useEffect(() => {
    const st = location.state as { query?: string; provider?: string } | null
    if (st?.query) {
      const m: EngineMode =
        st.provider === 'zoomeye'
          ? 'zoomeye'
          : st.provider === 'fofa'
          ? 'fofa'
          : st.provider === 'aggregate' || st.provider?.includes(',')
          ? 'aggregate'
          : 'quake'
      setEngineMode(m)
      setQueryText(st.query)
      setStructured(undefined)
      runSearch({ mode: m, query: st.query, sq: undefined, targetPage: 1 })
      window.history.replaceState({}, '')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state])

  const handleApplyStructured = (sq: StructuredQuery, previews: Record<string, string>) => {
    setStructured(sq)
    const nextMode: EngineMode = 'aggregate'
    setEngineMode(nextMode)
    const display = previews.quake || previews.zoomeye || previews.fofa || ''
    setQueryText(display)
    runSearch({ mode: nextMode, query: display, sq, targetPage: 1 })
  }

  const handleSelectFacet = (field: 'country' | 'port' | 'service' | 'component', val: string) => {
    const isQuake = engineMode === 'quake'
    const isFofa = engineMode === 'fofa'
    let snippet = ''
    if (field === 'port') {
      snippet = isQuake ? `port:${val}` : isFofa ? `port="${val}"` : `port=${val}`
    } else if (field === 'country') {
      snippet = isQuake ? `country_cn:"${val}"` : `country="${val}"`
    } else if (field === 'service') {
      snippet = isQuake ? `service:"${val}"` : isFofa ? `protocol="${val}"` : `service="${val}"`
    } else {
      snippet = isQuake ? `app:"${val}"` : `app="${val}"`
    }
    const joiner = isQuake ? ' AND ' : ' && '
    const nextQuery = queryText.trim() ? `${queryText.trim()}${joiner}${snippet}` : snippet
    setQueryText(nextQuery)
    setStructured(undefined)
    runSearch({ query: nextQuery, sq: undefined, targetPage: 1 })
  }

  const getActiveSelection = (): Asset[] => {
    if (!result) return []
    return selectedIds.size > 0
      ? result.assets.filter((a) => selectedIds.has(a.id))
      : result.assets
  }

  const handleExport = async (format: 'xlsx' | 'csv' | 'json' | 'ip_port' | 'urls') => {
    const list = getActiveSelection()
    if (list.length === 0) return
    try {
      await api.exportAssets(format, list)
      toast.success(`已导出 ${list.length} 条资产 (${format.toUpperCase()})`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出失败')
    }
  }

  const handleSaveToProject = async () => {
    const list = getActiveSelection()
    if (!targetProjectId || list.length === 0) return
    try {
      const res = await api.addProjectAssets(targetProjectId, {
        assets: list,
        tags: projectTags,
        status: 'pending',
      })
      toast.success(`已入库 ${res.added} 条资产（去重跳过 ${res.skipped} 条）`)
      setProjectOpen(false)
      qc.invalidateQueries({ queryKey: ['projects'] })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '入库失败')
    }
  }

  const handleSaveBookmark = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!queryText.trim()) return
    try {
      await api.createSavedQuery({
        name: saveName,
        provider: engineMode,
        query: queryText,
        tags: saveTags,
        is_shared: saveShared,
      })
      toast.success('已添加到语法收藏夹')
      setSaveOpen(false)
      setSaveName('')
      setSaveTags('')
      qc.invalidateQueries({ queryKey: ['saved-queries'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '收藏失败')
    }
  }

  const toggleRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAll = () => {
    if (!result) return
    if (selectedIds.size === result.assets.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(result.assets.map((a) => a.id)))
    }
  }

  const anyEnabledProvider = providers?.some((p) => p.enabled)

  return (
    <div className="space-y-4">
      {providers && !anyEnabledProvider && (
        <div className="flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              当前尚未启用任何测绘引擎，请管理员前往 <strong>左侧「测绘引擎」</strong> 配置 360 Quake、ZoomEye 或 FOFA API Key。
            </span>
          </div>
        </div>
      )}

      {/* Search Control Panel */}
      <Card>
        <CardContent className="space-y-3.5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-muted p-1">
              <EngineTab
                active={engineMode === 'quake'}
                onClick={() => {
                  setEngineMode('quake')
                  setStructured(undefined)
                }}
                label="360 Quake v3"
                dotClass="bg-cyan-400"
              />
              <EngineTab
                active={engineMode === 'zoomeye'}
                onClick={() => {
                  setEngineMode('zoomeye')
                  setStructured(undefined)
                }}
                label="ZoomEye v2"
                dotClass="bg-violet-400"
              />
              <EngineTab
                active={engineMode === 'fofa'}
                onClick={() => {
                  setEngineMode('fofa')
                  setStructured(undefined)
                }}
                label="FOFA v1"
                dotClass="bg-amber-400"
              />
              <EngineTab
                active={engineMode === 'aggregate'}
                onClick={() => setEngineMode('aggregate')}
                label="三引擎聚合去重"
                dotClass="bg-emerald-400"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              {(engineMode === 'zoomeye' || engineMode === 'aggregate') && (
                <div className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">ZoomEye 范围:</span>
                  <select
                    value={subType}
                    onChange={(e) => setSubType(e.target.value)}
                    className="h-7 rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="all">全部 (all)</option>
                    <option value="v4">IPv4 (v4)</option>
                    <option value="v6">IPv6 (v6)</option>
                    <option value="web">Web 资产 (web)</option>
                  </select>
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <span className="text-muted-foreground">每页条数:</span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="h-7 rounded-md border bg-background px-2 text-xs font-mono"
                >
                  <option value={10}>10</option>
                  <option value={20}>20</option>
                  {!isViewer && <option value={50}>50</option>}
                  {!isViewer && <option value={100}>100</option>}
                </select>
              </div>

              {!isViewer && (
                <div className="flex items-center gap-1.5" title="开启将跳过本地缓存并消耗平台实时查询积分">
                  <Switch id="force-live" checked={forceLive} onCheckedChange={setForceLive} />
                  <Label htmlFor="force-live" className="text-xs cursor-pointer">
                    强制实时
                  </Label>
                </div>
              )}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              runSearch({ targetPage: 1 })
            }}
            className="flex flex-wrap gap-2"
          >
            <div className="relative min-w-[260px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={queryText}
                onChange={(e) => {
                  setQueryText(e.target.value)
                  if (structured) setStructured(undefined)
                }}
                placeholder={
                  engineMode === 'zoomeye'
                    ? '输入 ZoomEye v2 语法，如: app="Nginx" && country="CN" && port=443'
                    : engineMode === 'fofa'
                    ? '输入 FOFA v1 语法，如: app="nginx" && country="CN" && port="443"'
                    : engineMode === 'aggregate'
                    ? '建议使用右侧「可视化构建」自动翻译三平台语法，或直接输入通用语句'
                    : '输入 360 Quake v3 语法，如: app:"Nginx" AND country:"CN" AND port:443'
                }
                className="pl-9 font-mono text-sm"
              />
            </div>

            <Button type="button" variant="outline" onClick={() => setBuilderOpen(true)}>
              <Wand2 className="h-4 w-4" />
              可视化构建
            </Button>

            {canExport && (
              <Button
                type="button"
                variant="outline"
                disabled={!queryText.trim()}
                onClick={() => {
                  setExportProvider(engineMode === 'aggregate' ? 'quake' : engineMode)
                  setAsyncExportOpen(true)
                }}
                title="后台自动翻页拉取并导出大批量 Excel 报表"
              >
                <FileSpreadsheet className="h-4 w-4" />
                批量导出任务
              </Button>
            )}

            <Button
              type="button"
              variant="outline"
              disabled={!queryText.trim()}
              onClick={() => setSaveOpen(true)}
              title="收藏当前查询语法"
            >
              <BookmarkPlus className="h-4 w-4" />
              收藏
            </Button>

            <Button type="submit" disabled={searchMutation.isPending} className="min-w-[100px]">
              {searchMutation.isPending ? '测绘中...' : '执行查询'}
            </Button>
          </form>

          {presets && presets.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Sparkles className="h-3.5 w-3.5 text-primary" /> 常用语法:
              </span>
              {presets.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  title={p.description}
                  onClick={() => {
                    const q =
                      engineMode === 'zoomeye'
                        ? p.zoomeye_query
                        : engineMode === 'fofa'
                        ? p.fofa_query
                        : p.quake_query
                    setQueryText(q)
                    setStructured(undefined)
                  }}
                  className="rounded-md border bg-background/60 px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground cursor-pointer"
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {result ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <Layers className="h-4 w-4 text-primary" />
                <span>
                  总命中 <strong className="font-mono text-sm text-foreground">{result.total.toLocaleString()}</strong> 条，当前展示{' '}
                  <strong className="font-mono text-foreground">{result.assets.length}</strong> 条
                </span>
              </div>

              <Badge variant={result.from_cache ? 'success' : 'warning'} className="gap-1">
                {result.from_cache ? <Database className="h-3 w-3" /> : <Zap className="h-3 w-3" />}
                {result.from_cache ? '命中本地缓存（0 积分）' : `实时拉取 (${result.duration_ms} ms)`}
              </Badge>

              {result.provider_summary.map((ps) => (
                <span key={ps.provider} className="text-muted-foreground font-mono">
                  [{ps.provider}: {ps.error ? `失败` : `${ps.total.toLocaleString()} hits`}]
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant={showMobileFacets ? 'default' : 'outline'}
                size="sm"
                className="h-7 text-xs xl:hidden"
                onClick={() => setShowMobileFacets((v) => !v)}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                维度统计
              </Button>
              {canExport ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => {
                      if (!projects || projects.length === 0) {
                        toast.error('请先在左侧「资产台账」创建一个项目')
                        return
                      }
                      setTargetProjectId(projects[0].id)
                      setProjectOpen(true)
                    }}
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    {selectedIds.size > 0 ? `入库 (${selectedIds.size})` : '入库项目'}
                  </Button>
                  <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => handleExport('xlsx')}>
                    <Download className="h-3 w-3" /> Excel
                  </Button>
                  <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => handleExport('csv')}>
                    CSV
                  </Button>
                  <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => handleExport('json')}>
                    JSON
                  </Button>
                  <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => handleExport('ip_port')}>
                    IP:Port
                  </Button>
                  <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => handleExport('urls')}>
                    URLs
                  </Button>
                </>
              ) : (
                <span className="text-muted-foreground">只读角色已限制批量导出</span>
              )}
            </div>
          </div>

          {showMobileFacets && (
            <div className="xl:hidden">
              <FacetSidebar
                facets={result.facets}
                className="grid w-full grid-cols-1 gap-3 space-y-0 sm:grid-cols-2"
                onSelectFacet={(field, val) => {
                  setShowMobileFacets(false)
                  handleSelectFacet(field, val)
                }}
              />
            </div>
          )}

          <div className="flex items-start gap-4">
            <div className="hidden xl:block">
              <FacetSidebar facets={result.facets} onSelectFacet={handleSelectFacet} />
            </div>

            <Card className="min-w-0 flex-1 overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <input
                        type="checkbox"
                        checked={result.assets.length > 0 && selectedIds.size === result.assets.length}
                        onChange={toggleAll}
                        className="accent-primary"
                      />
                    </TableHead>
                    <TableHead>资产地址 (IP:Port / URL)</TableHead>
                    <TableHead>网站标题 / 域名</TableHead>
                    <TableHead>服务与组件指纹</TableHead>
                    <TableHead>地理与归属</TableHead>
                    <TableHead className="w-28">来源引擎</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.assets.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="py-12 text-center text-muted-foreground">
                        本次查询未命中任何资产数据
                      </TableCell>
                    </TableRow>
                  ) : (
                    result.assets.map((asset) => (
                      <TableRow
                        key={asset.id}
                        className="cursor-pointer"
                        onClick={() => setSelectedAsset(asset)}
                      >
                        <TableCell onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedIds.has(asset.id)}
                            onChange={() => toggleRow(asset.id)}
                            className="accent-primary"
                          />
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-foreground">
                              {asset.ip}:{asset.port}
                            </span>
                            <button
                              type="button"
                              className="text-muted-foreground hover:text-primary cursor-pointer"
                              title="复制 IP:Port"
                              onClick={(e) => {
                                e.stopPropagation()
                                navigator.clipboard.writeText(`${asset.ip}:${asset.port}`)
                                toast.success('已复制 ' + asset.ip + ':' + asset.port)
                              }}
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                            {asset.url && (
                              <a
                                href={asset.url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="text-muted-foreground hover:text-primary"
                                title={asset.url}
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                          {asset.status_code > 0 && (
                            <Badge
                              variant={asset.status_code < 400 ? 'success' : 'warning'}
                              className="mt-1 text-[10px]"
                            >
                              HTTP {asset.status_code}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="max-w-[260px]">
                          <div className="truncate text-xs font-medium" title={asset.title}>
                            {asset.title || <span className="text-muted-foreground">-</span>}
                          </div>
                          {asset.domain && (
                            <div className="truncate font-mono text-[11px] text-muted-foreground">
                              {asset.domain}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="max-w-[240px]">
                          <div className="flex flex-wrap gap-1">
                            {asset.service && (
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {asset.service}
                              </Badge>
                            )}
                            {asset.product && (
                              <Badge variant="secondary" className="text-[10px]">
                                {asset.product}
                              </Badge>
                            )}
                            {asset.components?.slice(0, 2).map((c) => (
                              <Badge key={c} variant="secondary" className="text-[10px]">
                                {c}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className="max-w-[200px]">
                          <div className="truncate text-xs">
                            {[asset.country, asset.province, asset.city].filter(Boolean).join(' · ') || '-'}
                          </div>
                          {(asset.org || asset.isp) && (
                            <div className="truncate text-[11px] text-muted-foreground">
                              {asset.org || asset.isp}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {asset.sources.map((src) => (
                              <Badge
                                key={src}
                                variant={src === 'quake' ? 'quake' : src === 'fofa' ? 'fofa' : 'zoomeye'}
                              >
                                {src === 'quake' ? 'Quake' : src === 'fofa' ? 'FOFA' : 'ZoomEye'}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>

              <div className="flex items-center justify-between border-t px-4 py-2.5 text-xs text-muted-foreground">
                <div>第 {page} 页 · 每页 {pageSize} 条</div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={page <= 1 || searchMutation.isPending}
                    onClick={() => runSearch({ targetPage: page - 1 })}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> 上一页
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={result.assets.length < pageSize || searchMutation.isPending}
                    onClick={() => runSearch({ targetPage: page + 1 })}
                  >
                    下一页 <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </Card>
          </div>
        </div>
      ) : (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Search className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-base font-semibold">开始网络空间资产测绘</h3>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              支持 360 Quake v3、ZoomEye v2、FOFA v1 原生语句及三引擎并发聚合去重。
              默认启用本地查询缓存，避免重复翻页消耗积分。
            </p>
          </CardContent>
        </Card>
      )}

      <AssetDetailSheet
        asset={selectedAsset}
        open={Boolean(selectedAsset)}
        onOpenChange={(open) => !open && setSelectedAsset(null)}
      />

      <QueryBuilderModal
        open={builderOpen}
        onOpenChange={setBuilderOpen}
        onApply={handleApplyStructured}
      />

      {/* Bookmark Dialog */}
      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>收藏测绘语法</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveBookmark} className="space-y-3">
            <div className="space-y-1">
              <Label>语法名称</Label>
              <Input
                required
                placeholder="如：公司核心 Web 资产排查"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>查询语句</Label>
              <Input value={queryText} readOnly className="font-mono text-xs bg-muted/40" />
            </div>
            <div className="space-y-1">
              <Label>分类标签（逗号分隔）</Label>
              <Input
                placeholder="如：Web, 高危组件, 巡检"
                value={saveTags}
                onChange={(e) => setSaveTags(e.target.value)}
              />
            </div>
            {!isViewer && (
              <div className="flex items-center gap-2 pt-1">
                <Switch id="share-bookmark" checked={saveShared} onCheckedChange={setSaveShared} />
                <Label htmlFor="share-bookmark" className="text-xs cursor-pointer">
                  共享给平台内所有团队成员可见
                </Label>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSaveOpen(false)}>取消</Button>
              <Button type="submit">保存收藏</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Async Multi-Page Excel Export Confirmation Dialog */}
      <Dialog open={asyncExportOpen} onOpenChange={setAsyncExportOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>创建后台大批量导出任务</DialogTitle>
            <DialogDescription>
              后端将自动翻页拉取目标数量的资产并生成报表，请确认预计消耗积分后再启动。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">测绘引擎</Label>
              <select
                value={exportProvider}
                onChange={(e) => setExportProvider(e.target.value as 'quake' | 'zoomeye' | 'fofa')}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="quake">360 Quake v3</option>
                <option value="zoomeye">ZoomEye v2</option>
                <option value="fofa">FOFA v1</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">查询语法</Label>
              <Input value={queryText} readOnly className="font-mono text-xs bg-muted/40" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">导出格式</Label>
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as 'xlsx' | 'csv' | 'json')}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="xlsx">Excel 报表 (.xlsx)</option>
                  <option value="csv">CSV 表格 (.csv)</option>
                  <option value="json">原始 JSON (.json)</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">目标拉取条数</Label>
                <Input
                  type="number"
                  min={20}
                  max={1000}
                  step={50}
                  value={exportCount}
                  onChange={(e) => setExportCount(Number(e.target.value))}
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
              积分风险提示：本次任务最多将翻页拉取 <strong>{exportCount}</strong> 条资产，预计最高消耗约{' '}
              <strong>{exportCount}</strong> 积分/数据额度（受系统最大导出条数上限保护）。
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsyncExportOpen(false)}>取消</Button>
            <Button onClick={() => createAsyncExport.mutate()} disabled={createAsyncExport.isPending}>
              确认消耗并启动导出
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add to Project Dialog */}
      <Dialog open={projectOpen} onOpenChange={setProjectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>收藏资产到项目台账</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">目标项目</Label>
              <select
                value={targetProjectId}
                onChange={(e) => setTargetProjectId(Number(e.target.value))}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {projects?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.asset_count} 条)
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">标签（可选，逗号分隔）</Label>
              <Input
                value={projectTags}
                onChange={(e) => setProjectTags(e.target.value)}
                placeholder="如：Web暴露面, 需复核"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setProjectOpen(false)}>取消</Button>
            <Button onClick={handleSaveToProject}>
              确认入库 ({getActiveSelection().length} 条)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function EngineTab({
  active,
  onClick,
  label,
  dotClass,
}: {
  active: boolean
  onClick: () => void
  label: string
  dotClass: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all cursor-pointer',
        active
          ? 'bg-background text-foreground shadow-xs'
          : 'text-muted-foreground hover:text-foreground'
      )}
    >
      <span className={cn('h-2 w-2 rounded-full', dotClass)} />
      {label}
    </button>
  )
}
