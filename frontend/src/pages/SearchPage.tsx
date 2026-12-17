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
  Check,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { Asset, SearchRequest, SearchResponse, StructuredQuery } from '@/types'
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

type ProviderId = 'quake' | 'zoomeye' | 'fofa'
type EngineMode = ProviderId | 'aggregate'
type AggInputMode = 'structured' | 'per_engine'

const ALL_PROVIDERS: { id: ProviderId; label: string; short: string; dotClass: string }[] = [
  { id: 'quake', label: '360 Quake v3', short: 'Quake', dotClass: 'bg-cyan-400' },
  { id: 'zoomeye', label: 'ZoomEye v2', short: 'ZoomEye', dotClass: 'bg-violet-400' },
  { id: 'fofa', label: 'FOFA v1', short: 'FOFA', dotClass: 'bg-amber-400' },
]

const EMPTY_STRUCTURED: StructuredQuery = {
  ip: '',
  domain: '',
  port: '',
  title: '',
  service: '',
  component: '',
  country: '',
  city: '',
  asn: '',
  org: '',
}

function hasStructuredValues(sq: StructuredQuery): boolean {
  return Boolean(
    sq.ip?.trim() ||
      sq.domain?.trim() ||
      sq.port?.trim() ||
      sq.title?.trim() ||
      sq.service?.trim() ||
      sq.component?.trim() ||
      sq.country?.trim() ||
      sq.city?.trim() ||
      sq.asn?.trim() ||
      sq.org?.trim()
  )
}

function buildPageNumbers(current: number, totalPages: number): Array<number | 'dots'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1)
  }
  const pages: Array<number | 'dots'> = [1]
  const start = Math.max(2, current - 1)
  const end = Math.min(totalPages - 1, current + 1)
  if (start > 2) pages.push('dots')
  for (let p = start; p <= end; p++) pages.push(p)
  if (end < totalPages - 1) pages.push('dots')
  pages.push(totalPages)
  return pages
}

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

  // Aggregate mode controls: selectable providers + unified structured vs per-engine native queries
  const [aggProviders, setAggProviders] = useState<ProviderId[]>(['quake', 'zoomeye', 'fofa'])
  const [aggInitialized, setAggInitialized] = useState(false)
  const [aggInputMode, setAggInputMode] = useState<AggInputMode>('structured')
  const [aggStructured, setAggStructured] = useState<StructuredQuery>(EMPTY_STRUCTURED)
  const [aggPreviews, setAggPreviews] = useState<Record<string, string>>({})
  const [aggQueries, setAggQueries] = useState<Record<ProviderId, string>>({
    quake: '',
    zoomeye: '',
    fofa: '',
  })

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [jumpPageInput, setJumpPageInput] = useState('')
  const [forceLive, setForceLive] = useState(false)
  const [subType, setSubType] = useState('all')

  const [result, setResult] = useState<SearchResponse | null>(null)
  const [lastSearchReq, setLastSearchReq] = useState<SearchRequest | null>(null)
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null)
  // Cross-page selected asset map keyed by asset.id
  const [selectedMap, setSelectedMap] = useState<Map<string, Asset>>(new Map())

  const [showMobileFacets, setShowMobileFacets] = useState(false)
  const [builderOpen, setBuilderOpen] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [saveTags, setSaveTags] = useState('')
  const [saveShared, setSaveShared] = useState(false)

  // Async full / multi-page export dialog
  const [asyncExportOpen, setAsyncExportOpen] = useState(false)
  const [exportUseAggregate, setExportUseAggregate] = useState(false)
  const [exportProvider, setExportProvider] = useState<ProviderId>('quake')
  const [exportProviders, setExportProviders] = useState<ProviderId[]>(['quake', 'zoomeye', 'fofa'])
  const [exportFormat, setExportFormat] = useState<'xlsx' | 'csv' | 'json' | 'ip_port' | 'urls'>('xlsx')
  const [exportAllMode, setExportAllMode] = useState(true)
  const [exportCount, setExportCount] = useState(500)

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

  // Initialize default aggregate selection from enabled providers once loaded
  useEffect(() => {
    if (aggInitialized || !providers) return
    const enabledIds = providers
      .filter((p) => p.enabled)
      .map((p) => p.name as ProviderId)
      .filter((id) => id === 'quake' || id === 'zoomeye' || id === 'fofa')
    if (enabledIds.length > 0) {
      setAggProviders(enabledIds)
    }
    setAggInitialized(true)
  }, [providers, aggInitialized])

  // Debounced live translation preview in aggregate unified-condition mode
  useEffect(() => {
    if (engineMode !== 'aggregate' || aggInputMode !== 'structured') return
    if (!hasStructuredValues(aggStructured)) {
      setAggPreviews({})
      return
    }
    const timer = setTimeout(() => {
      api
        .translateQuery(aggStructured)
        .then(setAggPreviews)
        .catch(() => {})
    }, 200)
    return () => clearTimeout(timer)
  }, [engineMode, aggInputMode, aggStructured])

  const searchMutation = useMutation({
    mutationFn: api.search,
    onSuccess: (data) => {
      setResult(data)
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
    mutationFn: () => {
      const targetProviders = exportUseAggregate ? exportProviders : [exportProvider]
      const payload: Parameters<typeof api.createExportTask>[0] = {
        providers: targetProviders,
        format: exportFormat,
        sub_type: subType,
        export_all: exportAllMode,
        target_count: exportAllMode ? 10000 : exportCount,
      }
      if (exportUseAggregate) {
        if (aggInputMode === 'structured' && hasStructuredValues(aggStructured)) {
          payload.structured = aggStructured
        } else {
          const perEngine: Record<string, string> = {}
          for (const p of targetProviders) {
            const q = aggQueries[p]?.trim()
            if (q) perEngine[p] = q
          }
          if (Object.keys(perEngine).length > 0) {
            payload.provider_queries = perEngine
          } else {
            payload.query = queryText
          }
        }
      } else {
        payload.provider = exportProvider
        payload.query = queryText.trim() || aggQueries[exportProvider] || ''
      }
      return api.createExportTask(payload)
    },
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
      aggProvs: ProviderId[]
      aggMode: AggInputMode
      aggSq: StructuredQuery
      aggQMap: Record<ProviderId, string>
      targetPage: number
      targetSize: number
      resetSelection: boolean
      reuseLastReq: boolean
    }>
  ) => {
    const targetPage = override?.targetPage ?? 1
    const targetSize = override?.targetSize ?? pageSize

    if (override?.resetSelection) {
      setSelectedMap(new Map())
    }

    if (override?.reuseLastReq && lastSearchReq) {
      const nextReq: SearchRequest = {
        ...lastSearchReq,
        page: targetPage,
        page_size: targetSize,
        force_live: isViewer ? false : forceLive,
        sub_type: subType,
      }
      setPage(targetPage)
      setLastSearchReq(nextReq)
      searchMutation.mutate(nextReq)
      return
    }

    const activeMode = override?.mode ?? engineMode

    if (activeMode === 'aggregate') {
      const activeProvs = override?.aggProvs ?? aggProviders
      const activeAggMode = override?.aggMode ?? aggInputMode
      const activeAggSq = override?.aggSq ?? aggStructured
      const activeAggQueries = override?.aggQMap ?? aggQueries

      if (activeProvs.length === 0) {
        toast.error('请至少选择一个参与聚合的测绘引擎')
        return
      }

      if (activeAggMode === 'structured') {
        if (!hasStructuredValues(activeAggSq)) {
          toast.error('请至少填写一个查询条件')
          return
        }
        const req: SearchRequest = {
          mode: 'aggregate',
          providers: activeProvs,
          query: '',
          structured: activeAggSq,
          page: targetPage,
          page_size: targetSize,
          force_live: isViewer ? false : forceLive,
          sub_type: subType,
          quake_latest: true,
        }
        setPage(targetPage)
        setLastSearchReq(req)
        searchMutation.mutate(req)
        return
      }

      // Per-engine native syntax mode
      const perEngine: Record<string, string> = {}
      for (const p of activeProvs) {
        const q = activeAggQueries[p]?.trim()
        if (q) perEngine[p] = q
      }
      if (Object.keys(perEngine).length === 0) {
        toast.error('请至少为一个选中的引擎填写查询语法')
        return
      }
      const req: SearchRequest = {
        mode: 'aggregate',
        providers: activeProvs,
        query: '',
        provider_queries: perEngine,
        page: targetPage,
        page_size: targetSize,
        force_live: isViewer ? false : forceLive,
        sub_type: subType,
        quake_latest: true,
      }
      setPage(targetPage)
      setLastSearchReq(req)
      searchMutation.mutate(req)
      return
    }

    // Single engine mode
    const activeQuery = override?.query ?? queryText
    const activeSQ = override && 'sq' in override ? override.sq : structured
    if (!activeQuery.trim() && !activeSQ) {
      toast.error('请输入测绘查询语法，或点击“条件构建”')
      return
    }

    const req: SearchRequest = {
      mode: 'single',
      providers: [activeMode],
      query: activeQuery,
      structured: activeSQ,
      page: targetPage,
      page_size: targetSize,
      force_live: isViewer ? false : forceLive,
      sub_type: subType,
      quake_latest: true,
    }
    setPage(targetPage)
    setLastSearchReq(req)
    searchMutation.mutate(req)
  }

  // Handle history rerun navigation state
  useEffect(() => {
    const st = location.state as { query?: string; provider?: string } | null
    if (!st?.query) return

    const rawProv = (st.provider || '').trim()
    if (rawProv === 'aggregate' || rawProv.includes(',')) {
      const parsedProvs = rawProv
        .split(',')
        .map((s) => s.trim() as ProviderId)
        .filter((id) => id === 'quake' || id === 'zoomeye' || id === 'fofa')
      const activeProvs: ProviderId[] = parsedProvs.length > 0 ? parsedProvs : ['quake', 'zoomeye', 'fofa']
      setEngineMode('aggregate')
      setAggProviders(activeProvs)

      // Check if saved query is JSON structured query or per-engine string
      if (st.query.startsWith('{')) {
        try {
          const parsedSq = JSON.parse(st.query) as StructuredQuery
          setAggInputMode('structured')
          setAggStructured({ ...EMPTY_STRUCTURED, ...parsedSq })
          runSearch({
            mode: 'aggregate',
            aggProvs: activeProvs,
            aggMode: 'structured',
            aggSq: parsedSq,
            targetPage: 1,
            resetSelection: true,
          })
          window.history.replaceState({}, '')
          return
        } catch {
          // fallback below
        }
      }

      const nextMap: Record<ProviderId, string> = { quake: '', zoomeye: '', fofa: '' }
      if (st.query.includes(': ') && st.query.includes(' | ')) {
        for (const seg of st.query.split(' | ')) {
          const idx = seg.indexOf(': ')
          if (idx > 0) {
            const p = seg.slice(0, idx).trim() as ProviderId
            if (p === 'quake' || p === 'zoomeye' || p === 'fofa') {
              nextMap[p] = seg.slice(idx + 2).trim()
            }
          }
        }
      } else {
        for (const p of activeProvs) {
          nextMap[p] = st.query
        }
      }
      setAggInputMode('per_engine')
      setAggQueries(nextMap)
      runSearch({
        mode: 'aggregate',
        aggProvs: activeProvs,
        aggMode: 'per_engine',
        aggQMap: nextMap,
        targetPage: 1,
        resetSelection: true,
      })
    } else {
      const m: EngineMode = rawProv === 'zoomeye' ? 'zoomeye' : rawProv === 'fofa' ? 'fofa' : 'quake'
      setEngineMode(m)
      setQueryText(st.query)
      setStructured(undefined)
      runSearch({ mode: m, query: st.query, sq: undefined, targetPage: 1, resetSelection: true })
    }
    window.history.replaceState({}, '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state])

  const handleApplyStructured = (sq: StructuredQuery) => {
    setEngineMode('aggregate')
    setAggInputMode('structured')
    setAggStructured(sq)
    runSearch({
      mode: 'aggregate',
      aggProvs: aggProviders,
      aggMode: 'structured',
      aggSq: sq,
      targetPage: 1,
      resetSelection: true,
    })
  }

  const handleSelectFacet = (field: 'country' | 'port' | 'service' | 'component', val: string) => {
    if (engineMode === 'aggregate' && aggInputMode === 'structured') {
      const nextSq = { ...aggStructured }
      if (field === 'port') nextSq.port = val
      else if (field === 'country') nextSq.country = val
      else if (field === 'service') nextSq.service = val
      else nextSq.component = val
      setAggStructured(nextSq)
      runSearch({
        mode: 'aggregate',
        aggProvs: aggProviders,
        aggMode: 'structured',
        aggSq: nextSq,
        targetPage: 1,
        resetSelection: true,
      })
      return
    }

    if (engineMode === 'aggregate' && aggInputMode === 'per_engine') {
      const nextMap = { ...aggQueries }
      for (const p of aggProviders) {
        const isQuake = p === 'quake'
        const isFofa = p === 'fofa'
        let snippet = ''
        if (field === 'port') snippet = isQuake ? `port:${val}` : isFofa ? `port="${val}"` : `port=${val}`
        else if (field === 'country') snippet = isQuake ? `country_cn:"${val}"` : `country="${val}"`
        else if (field === 'service') snippet = isQuake ? `service:"${val}"` : isFofa ? `protocol="${val}"` : `service="${val}"`
        else snippet = `app:"${val}"`
        const joiner = isQuake ? ' AND ' : ' && '
        nextMap[p] = nextMap[p]?.trim() ? `${nextMap[p].trim()}${joiner}${snippet}` : snippet
      }
      setAggQueries(nextMap)
      runSearch({
        mode: 'aggregate',
        aggProvs: aggProviders,
        aggMode: 'per_engine',
        aggQMap: nextMap,
        targetPage: 1,
        resetSelection: true,
      })
      return
    }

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
      snippet = `app:"${val}"`
    }
    const joiner = isQuake ? ' AND ' : ' && '
    const nextQuery = queryText.trim() ? `${queryText.trim()}${joiner}${snippet}` : snippet
    setQueryText(nextQuery)
    setStructured(undefined)
    runSearch({ query: nextQuery, sq: undefined, targetPage: 1, resetSelection: true })
  }

  const toggleAggProvider = (id: ProviderId) => {
    setAggProviders((prev) => {
      if (prev.includes(id)) {
        if (prev.length === 1) {
          toast.error('至少保留 1 个测绘引擎')
          return prev
        }
        return prev.filter((item) => item !== id)
      }
      return [...prev, id]
    })
  }

  const openFullExportModal = () => {
    if (engineMode === 'aggregate') {
      setExportUseAggregate(true)
      setExportProviders(aggProviders)
    } else {
      setExportUseAggregate(false)
      setExportProvider(engineMode)
    }
    setAsyncExportOpen(true)
  }

  const canOpenFullExport = () => {
    if (engineMode === 'aggregate') {
      if (aggInputMode === 'structured') return hasStructuredValues(aggStructured)
      return aggProviders.some((p) => aggQueries[p]?.trim())
    }
    return Boolean(queryText.trim())
  }

  const getActiveSelection = (): Asset[] => {
    if (selectedMap.size > 0) {
      return Array.from(selectedMap.values())
    }
    return result?.assets ?? []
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

  const getBookmarkQueryValue = (): string => {
    if (engineMode === 'aggregate') {
      if (aggInputMode === 'structured') return JSON.stringify(aggStructured)
      return aggProviders
        .filter((p) => aggQueries[p]?.trim())
        .map((p) => `${p}: ${aggQueries[p].trim()}`)
        .join(' | ')
    }
    return queryText.trim()
  }

  const handleSaveBookmark = async (e: React.FormEvent) => {
    e.preventDefault()
    const qVal = getBookmarkQueryValue()
    if (!qVal) return
    try {
      await api.createSavedQuery({
        name: saveName,
        provider: engineMode === 'aggregate' ? aggProviders.join(',') : engineMode,
        query: qVal,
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

  const toggleRow = (asset: Asset) => {
    setSelectedMap((prev) => {
      const next = new Map(prev)
      if (next.has(asset.id)) next.delete(asset.id)
      else next.set(asset.id, asset)
      return next
    })
  }

  const currentPageAllSelected =
    Boolean(result && result.assets.length > 0 && result.assets.every((a) => selectedMap.has(a.id)))

  const toggleAllCurrentPage = () => {
    if (!result || result.assets.length === 0) return
    setSelectedMap((prev) => {
      const next = new Map(prev)
      if (currentPageAllSelected) {
        for (const a of result.assets) next.delete(a.id)
      } else {
        for (const a of result.assets) next.set(a.id, a)
      }
      return next
    })
  }

  const enabledMap = new Map<string, boolean>()
  providers?.forEach((p) => enabledMap.set(p.name, p.enabled))
  const anyEnabledProvider = providers?.some((p) => p.enabled)

  const effectiveTotal = result ? Math.max(result.max_provider_total ?? result.total, result.assets.length) : 0
  const totalPages = result ? Math.max(1, Math.ceil(effectiveTotal / result.page_size)) : 1
  const pageNumbers = buildPageNumbers(page, totalPages)

  return (
    <div className="space-y-4">
      {providers && !anyEnabledProvider && (
        <div className="flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              尚未启用测绘引擎，请先前往 <strong>测绘引擎</strong> 配置 API Key。
            </span>
          </div>
        </div>
      )}

      {/* Search Control Panel */}
      <Card>
        <CardContent className="space-y-3.5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted p-1">
              {ALL_PROVIDERS.map((p) => (
                <EngineTab
                  key={p.id}
                  active={engineMode === p.id}
                  onClick={() => {
                    setEngineMode(p.id)
                    setStructured(undefined)
                  }}
                  label={p.label}
                  dotClass={p.dotClass}
                  enabled={enabledMap.get(p.id)}
                />
              ))}
              <EngineTab
                active={engineMode === 'aggregate'}
                onClick={() => setEngineMode('aggregate')}
                label="多引擎聚合（去重）"
                dotClass="bg-emerald-400"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              {(engineMode === 'zoomeye' || (engineMode === 'aggregate' && aggProviders.includes('zoomeye'))) && (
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
                  onChange={(e) => {
                    const nextSize = Number(e.target.value)
                    setPageSize(nextSize)
                    if (result) {
                      runSearch({ targetPage: 1, targetSize: nextSize, reuseLastReq: true })
                    }
                  }}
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

          {engineMode !== 'aggregate' ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                runSearch({ targetPage: 1, resetSelection: true })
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
                      ? '例如: app="Nginx" && country="CN" && port=443'
                      : engineMode === 'fofa'
                      ? '例如: app="nginx" && country="CN" && port="443"'
                      : '例如: app:"Nginx" AND country:"CN" AND port:443'
                  }
                  className="pl-9 font-mono text-sm"
                />
              </div>

              <Button type="button" variant="outline" onClick={() => setBuilderOpen(true)}>
                <Wand2 className="h-4 w-4" />
                条件构建
              </Button>

              {canExport && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canOpenFullExport()}
                  onClick={openFullExportModal}
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  全量导出
                </Button>
              )}

              <Button
                type="button"
                variant="outline"
                disabled={!queryText.trim()}
                onClick={() => setSaveOpen(true)}
              >
                <BookmarkPlus className="h-4 w-4" />
                收藏
              </Button>

              <Button type="submit" disabled={searchMutation.isPending} className="min-w-[88px]">
                {searchMutation.isPending ? '查询中...' : '查询'}
              </Button>
            </form>
          ) : (
            <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
              {/* Selectable engines & input sub-mode */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground mr-1">参与引擎:</span>
                  {ALL_PROVIDERS.map((p) => {
                    const checked = aggProviders.includes(p.id)
                    const isEnabled = enabledMap.get(p.id)
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggleAggProvider(p.id)}
                        className={cn(
                          'flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                          checked
                            ? 'border-primary/60 bg-primary/10 text-foreground'
                            : 'border-border bg-background text-muted-foreground hover:text-foreground'
                        )}
                      >
                        <span
                          className={cn(
                            'flex h-3.5 w-3.5 items-center justify-center rounded border text-[10px]',
                            checked ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40'
                          )}
                        >
                          {checked && <Check className="h-2.5 w-2.5" />}
                        </span>
                        <span className={cn('h-1.5 w-1.5 rounded-full', p.dotClass)} />
                        {p.short}
                        {isEnabled === false && (
                          <span className="text-[10px] text-amber-400">(未启用)</span>
                        )}
                      </button>
                    )
                  })}
                </div>

                <div className="flex items-center gap-1 rounded-md bg-muted p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setAggInputMode('structured')}
                    className={cn(
                      'rounded px-2.5 py-1 font-medium cursor-pointer transition-colors',
                      aggInputMode === 'structured'
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    统一条件（自动翻译）
                  </button>
                  <button
                    type="button"
                    onClick={() => setAggInputMode('per_engine')}
                    className={cn(
                      'rounded px-2.5 py-1 font-medium cursor-pointer transition-colors',
                      aggInputMode === 'per_engine'
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    分引擎语法
                  </button>
                </div>
              </div>

              {aggInputMode === 'structured' ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    runSearch({ targetPage: 1, resetSelection: true })
                  }}
                  className="space-y-2.5"
                >
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <Input
                      placeholder="域名 (domain)，如 example.com"
                      value={aggStructured.domain || ''}
                      onChange={(e) => setAggStructured((p) => ({ ...p, domain: e.target.value }))}
                      className="h-8 font-mono text-xs bg-background"
                    />
                    <Input
                      placeholder="IP / 网段，如 1.1.1.0/24"
                      value={aggStructured.ip || ''}
                      onChange={(e) => setAggStructured((p) => ({ ...p, ip: e.target.value }))}
                      className="h-8 font-mono text-xs bg-background"
                    />
                    <Input
                      placeholder="端口 (port)，如 443"
                      value={aggStructured.port || ''}
                      onChange={(e) => setAggStructured((p) => ({ ...p, port: e.target.value }))}
                      className="h-8 font-mono text-xs bg-background"
                    />
                    <Input
                      placeholder="网站标题 (title)"
                      value={aggStructured.title || ''}
                      onChange={(e) => setAggStructured((p) => ({ ...p, title: e.target.value }))}
                      className="h-8 font-mono text-xs bg-background"
                    />
                    <Input
                      placeholder="服务协议，如 https / ssh"
                      value={aggStructured.service || ''}
                      onChange={(e) => setAggStructured((p) => ({ ...p, service: e.target.value }))}
                      className="h-8 font-mono text-xs bg-background"
                    />
                    <Input
                      placeholder="组件指纹，如 Nginx"
                      value={aggStructured.component || ''}
                      onChange={(e) => setAggStructured((p) => ({ ...p, component: e.target.value }))}
                      className="h-8 font-mono text-xs bg-background"
                    />
                    <Input
                      placeholder="国家代码，如 CN"
                      value={aggStructured.country || ''}
                      onChange={(e) => setAggStructured((p) => ({ ...p, country: e.target.value }))}
                      className="h-8 font-mono text-xs bg-background"
                    />
                    <Input
                      placeholder="归属组织 (org)"
                      value={aggStructured.org || ''}
                      onChange={(e) => setAggStructured((p) => ({ ...p, org: e.target.value }))}
                      className="h-8 font-mono text-xs bg-background"
                    />
                  </div>

                  {hasStructuredValues(aggStructured) && (
                    <div className="space-y-1 rounded-md border bg-background/70 px-3 py-2 font-mono text-[11px]">
                      {aggProviders.map((pid) => {
                        const meta = ALL_PROVIDERS.find((x) => x.id === pid)!
                        return (
                          <div key={pid} className="truncate">
                            <span className="font-semibold text-muted-foreground">{meta.short}: </span>
                            <span>{aggPreviews[pid] || '...'}</span>
                          </div>
                        )
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => setAggStructured(EMPTY_STRUCTURED)}
                    >
                      清空条件
                    </Button>
                    {canExport && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs"
                        disabled={!canOpenFullExport()}
                        onClick={openFullExportModal}
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        全量去重导出
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      disabled={!canOpenFullExport()}
                      onClick={() => setSaveOpen(true)}
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      收藏
                    </Button>
                    <Button type="submit" size="sm" disabled={searchMutation.isPending} className="h-8 min-w-[100px] text-xs">
                      <Layers className="h-3.5 w-3.5" />
                      {searchMutation.isPending ? '聚合查询中...' : '聚合去重查询'}
                    </Button>
                  </div>
                </form>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    runSearch({ targetPage: 1, resetSelection: true })
                  }}
                  className="space-y-2"
                >
                  <div className="space-y-2">
                    {aggProviders.map((pid) => {
                      const meta = ALL_PROVIDERS.find((x) => x.id === pid)!
                      return (
                        <div key={pid} className="flex items-center gap-2">
                          <div className="flex w-24 shrink-0 items-center gap-1.5 text-xs font-medium">
                            <span className={cn('h-2 w-2 rounded-full', meta.dotClass)} />
                            {meta.short}
                          </div>
                          <Input
                            value={aggQueries[pid]}
                            onChange={(e) => setAggQueries((prev) => ({ ...prev, [pid]: e.target.value }))}
                            placeholder={
                              pid === 'quake'
                                ? 'Quake 语法，如 domain:"example.com"'
                                : pid === 'zoomeye'
                                ? 'ZoomEye 语法，如 domain="example.com"'
                                : 'FOFA 语法，如 domain="example.com"'
                            }
                            className="h-8 flex-1 font-mono text-xs bg-background"
                          />
                        </div>
                      )
                    })}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {canExport && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs"
                        disabled={!canOpenFullExport()}
                        onClick={openFullExportModal}
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        全量去重导出
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      disabled={!canOpenFullExport()}
                      onClick={() => setSaveOpen(true)}
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      收藏
                    </Button>
                    <Button type="submit" size="sm" disabled={searchMutation.isPending} className="h-8 min-w-[100px] text-xs">
                      <Layers className="h-3.5 w-3.5" />
                      {searchMutation.isPending ? '聚合查询中...' : '聚合去重查询'}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          )}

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
                    if (engineMode === 'aggregate') {
                      setAggInputMode('per_engine')
                      setAggQueries({
                        quake: p.quake_query,
                        zoomeye: p.zoomeye_query,
                        fofa: p.fofa_query,
                      })
                      return
                    }
                    const q =
                      engineMode === 'zoomeye'
                        ? p.zoomeye_query
                        : engineMode === 'fofa'
                        ? p.fofa_query
                        : p.quake_query
                    setQueryText(q)
                    setStructured(undefined)
                  }}
                  className="rounded-md bg-muted/50 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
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
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <Layers className="h-4 w-4 text-primary" />
                {result.mode === 'aggregate' ? (
                  <span>
                    各引擎合计 <strong className="text-sm font-semibold tabular-nums text-foreground">{result.total.toLocaleString()}</strong> 条 · 本页去重后{' '}
                    <strong className="font-semibold tabular-nums text-foreground">{result.assets.length}</strong> 条
                  </span>
                ) : (
                  <span>
                    共命中 <strong className="text-sm font-semibold tabular-nums text-foreground">{result.total.toLocaleString()}</strong> 条 · 本页{' '}
                    <strong className="font-semibold tabular-nums text-foreground">{result.assets.length}</strong> 条
                  </span>
                )}
              </div>

              <Badge variant={result.from_cache ? 'success' : 'warning'} className="gap-1">
                {result.from_cache ? <Database className="h-3 w-3" /> : <Zap className="h-3 w-3" />}
                {result.from_cache ? '缓存' : `${result.duration_ms} ms`}
              </Badge>

              {result.provider_summary.map((ps) => (
                <span
                  key={ps.provider}
                  title={ps.error ? ps.error : `实际语法: ${ps.query_used}`}
                  className={cn(
                    'font-mono',
                    ps.error ? 'text-destructive' : 'text-muted-foreground'
                  )}
                >
                  [{ps.provider}: {ps.error ? '失败' : `${ps.total.toLocaleString()} 条`}]
                </span>
              ))}

              {selectedMap.size > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md bg-primary/15 px-2 py-0.5 font-medium text-primary">
                  已跨页选中 {selectedMap.size} 条
                  <button
                    type="button"
                    onClick={() => setSelectedMap(new Map())}
                    className="hover:text-foreground cursor-pointer"
                    title="清空已选"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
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
                      const writable = projects?.filter((p) => !p.archived) ?? []
                      if (writable.length === 0) {
                        toast.error('请先在左侧「资产台账」创建一个未归档项目')
                        return
                      }
                      setTargetProjectId(writable[0].id)
                      setProjectOpen(true)
                    }}
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    {selectedMap.size > 0 ? `入库已选 (${selectedMap.size})` : '入库本页'}
                  </Button>

                  <span className="mx-0.5 text-[11px] text-muted-foreground">
                    {selectedMap.size > 0 ? `导出已选(${selectedMap.size}):` : '导出本页:'}
                  </span>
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

                  <Button
                    variant="default"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={openFullExportModal}
                  >
                    <FileSpreadsheet className="h-3 w-3" /> 导出全部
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
                        checked={currentPageAllSelected}
                        onChange={toggleAllCurrentPage}
                        title="全选/取消本页（保留跨页已选）"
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
                            checked={selectedMap.has(asset.id)}
                            onChange={() => toggleRow(asset)}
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

              {/* Full Pagination Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5 text-xs tabular-nums text-muted-foreground">
                <div>
                  第 <strong className="text-foreground">{page}</strong> / {totalPages.toLocaleString()} 页 · 共{' '}
                  {effectiveTotal.toLocaleString()} 条 · 每页 {result.page_size} 条
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    disabled={page <= 1 || searchMutation.isPending}
                    onClick={() => runSearch({ targetPage: page - 1, reuseLastReq: true })}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> 上一页
                  </Button>

                  <div className="hidden sm:flex items-center gap-1">
                    {pageNumbers.map((item, idx) =>
                      item === 'dots' ? (
                        <span key={`dots-${idx}`} className="px-1.5 text-muted-foreground">
                          ...
                        </span>
                      ) : (
                        <Button
                          key={item}
                          variant={item === page ? 'default' : 'outline'}
                          size="sm"
                          className="h-7 min-w-7 px-2 font-mono text-xs"
                          disabled={searchMutation.isPending || item === page}
                          onClick={() => runSearch({ targetPage: item, reuseLastReq: true })}
                        >
                          {item}
                        </Button>
                      )
                    )}
                  </div>

                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    disabled={page >= totalPages || searchMutation.isPending}
                    onClick={() => runSearch({ targetPage: page + 1, reuseLastReq: true })}
                  >
                    下一页 <ChevronRight className="h-3.5 w-3.5" />
                  </Button>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      const n = parseInt(jumpPageInput, 10)
                      if (!Number.isFinite(n) || n < 1 || n > totalPages) {
                        toast.error(`请输入 1 到 ${totalPages} 之间的页码`)
                        return
                      }
                      setJumpPageInput('')
                      runSearch({ targetPage: n, reuseLastReq: true })
                    }}
                    className="ml-1 flex items-center gap-1"
                  >
                    <span>跳至</span>
                    <Input
                      type="number"
                      min={1}
                      max={totalPages}
                      value={jumpPageInput}
                      onChange={(e) => setJumpPageInput(e.target.value)}
                      placeholder={String(page)}
                      className="h-7 w-14 px-1.5 text-center font-mono text-xs"
                    />
                    <span>页</span>
                    <Button type="submit" variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={searchMutation.isPending}>
                      跳转
                    </Button>
                  </form>
                </div>
              </div>
            </Card>
          </div>
        </div>
      ) : (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-14 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Search className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              选择单引擎查询，或切换至「多引擎聚合（去重）」跨平台完整收拢资产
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
              <Input value={getBookmarkQueryValue()} readOnly className="font-mono text-xs bg-muted/40" />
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

      {/* Async Full / Multi-Engine Export Dialog */}
      <Dialog open={asyncExportOpen} onOpenChange={setAsyncExportOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>全量 / 多页后台导出</DialogTitle>
            <DialogDescription>
              支持单引擎或跨平台去重合并导出，完成后可在「导出与历史」下载。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between rounded-lg border bg-muted/20 px-3 py-2">
              <div>
                <div className="font-medium text-foreground">导出模式</div>
                <div className="text-[11px] text-muted-foreground">
                  {exportUseAggregate ? '多引擎自动分页拉取并按 IP:Port:Domain 去重合并' : '单引擎分页拉取'}
                </div>
              </div>
              <div className="flex gap-1 rounded-md bg-muted p-0.5">
                <button
                  type="button"
                  onClick={() => setExportUseAggregate(false)}
                  className={cn(
                    'rounded px-2.5 py-1 text-xs cursor-pointer',
                    !exportUseAggregate ? 'bg-background text-foreground font-medium shadow-xs' : 'text-muted-foreground'
                  )}
                >
                  单引擎
                </button>
                <button
                  type="button"
                  onClick={() => setExportUseAggregate(true)}
                  className={cn(
                    'rounded px-2.5 py-1 text-xs cursor-pointer',
                    exportUseAggregate ? 'bg-background text-foreground font-medium shadow-xs' : 'text-muted-foreground'
                  )}
                >
                  多引擎去重
                </button>
              </div>
            </div>

            {!exportUseAggregate ? (
              <div className="space-y-1">
                <Label className="text-xs">测绘引擎</Label>
                <select
                  value={exportProvider}
                  onChange={(e) => setExportProvider(e.target.value as ProviderId)}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="quake">360 Quake v3</option>
                  <option value="zoomeye">ZoomEye v2</option>
                  <option value="fofa">FOFA v1</option>
                </select>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label className="text-xs">选择导出引擎（可多选去重）</Label>
                <div className="flex flex-wrap gap-2">
                  {ALL_PROVIDERS.map((p) => {
                    const checked = exportProviders.includes(p.id)
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setExportProviders((prev) =>
                            prev.includes(p.id)
                              ? prev.length > 1
                                ? prev.filter((x) => x !== p.id)
                                : prev
                              : [...prev, p.id]
                          )
                        }}
                        className={cn(
                          'flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs cursor-pointer',
                          checked ? 'border-primary bg-primary/10 text-foreground font-medium' : 'text-muted-foreground'
                        )}
                      >
                        <span className={cn('h-1.5 w-1.5 rounded-full', p.dotClass)} />
                        {p.short}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs">导出格式</Label>
                <select
                  value={exportFormat}
                  onChange={(e) =>
                    setExportFormat(e.target.value as 'xlsx' | 'csv' | 'json' | 'ip_port' | 'urls')
                  }
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
                >
                  <option value="xlsx">Excel 报表 (.xlsx)</option>
                  <option value="csv">CSV 表格 (.csv)</option>
                  <option value="json">原始 JSON (.json)</option>
                  <option value="ip_port">目标列表 (IP:Port .txt)</option>
                  <option value="urls">URL 清单 (.txt)</option>
                </select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">拉取范围（每引擎条数）</Label>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={exportAllMode ? 'default' : 'outline'}
                    className="h-9 flex-1 text-xs"
                    onClick={() => setExportAllMode(true)}
                  >
                    全部命中
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={!exportAllMode ? 'default' : 'outline'}
                    className="h-9 flex-1 text-xs"
                    onClick={() => setExportAllMode(false)}
                  >
                    指定条数
                  </Button>
                </div>
              </div>
            </div>

            {!exportAllMode && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[200, 500, 1000, 2000].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setExportCount(n)}
                      className={cn(
                        'rounded border px-2 py-0.5 font-mono text-xs cursor-pointer',
                        exportCount === n ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground'
                      )}
                    >
                      {n} 条
                    </button>
                  ))}
                  <Input
                    type="number"
                    min={10}
                    max={10000}
                    step={50}
                    value={exportCount}
                    onChange={(e) => setExportCount(Number(e.target.value))}
                    className="h-7 w-24 font-mono text-xs"
                  />
                </div>
              </div>
            )}

            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
              {result && (
                <div>
                  当前查询总命中约 <strong>{result.total.toLocaleString()}</strong> 条；
                </div>
              )}
              {exportAllMode ? (
                <span>将按系统设置上限（默认 2000 条/引擎，可在系统设置调整）自动翻页拉取全部命中并按实际返回消耗积分。</span>
              ) : (
                <span>
                  每个选中引擎最多拉取 <strong>{exportCount}</strong> 条，将按实际返回消耗对应平台额度。
                </span>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsyncExportOpen(false)}>取消</Button>
            <Button onClick={() => createAsyncExport.mutate()} disabled={createAsyncExport.isPending}>
              {createAsyncExport.isPending ? '提交中...' : '开始后台导出'}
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
                {projects?.filter((p) => !p.archived).map((p) => (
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
  enabled,
}: {
  active: boolean
  onClick: () => void
  label: string
  dotClass: string
  enabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-[background-color,color,box-shadow] duration-150 cursor-pointer',
        active
          ? 'bg-background text-foreground shadow-xs'
          : 'text-muted-foreground hover:text-foreground'
      )}
    >
      <span className={cn('h-2 w-2 rounded-full', dotClass)} />
      <span>{label}</span>
      {enabled === false && <span className="text-[10px] text-amber-400">·未启用</span>}
    </button>
  )
}
