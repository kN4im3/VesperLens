import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Search,
  Sparkles,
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
  X,
  RefreshCw,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn, formatRelativeTime } from '@/lib/utils'
import {
  EMPTY_STRUCTURED,
  cleanStructured,
  countStructuredFields,
  formatStructuredToSearchText,
  hasStructuredValues,
  parseUnifiedSearchInput,
} from '@/lib/queryParser'
import {
  EngineSelector,
  useSyncedEngineSelection,
  type ProviderId,
} from '@/components/common/EngineSelector'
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

function formatLegacyReqForDisplay(req: SearchRequest): string {
  if (req.provider_queries && Object.keys(req.provider_queries).length > 0) {
    const parts: string[] = []
    for (const p of req.providers) {
      const q = req.provider_queries[p]?.trim()
      if (q) {
        parts.push(`${p}: ${q}`)
      }
    }
    if (parts.length > 0) {
      return parts.join(' | ')
    }
  }
  return req.query?.trim() || ''
}

function buildFacetClause(
  provider: string,
  field: 'country' | 'port' | 'service' | 'component',
  val: string
): string {
  const esc = val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  if (field === 'port') {
    return provider === 'quake' ? `port:${esc}` : provider === 'fofa' ? `port="${esc}"` : `port=${esc}`
  }
  if (field === 'country') {
    return provider === 'quake' ? `country_cn:"${esc}"` : `country="${esc}"`
  }
  if (field === 'service') {
    return provider === 'quake'
      ? `service:"${esc}"`
      : provider === 'fofa'
      ? `protocol="${esc}"`
      : `service="${esc}"`
  }
  return provider === 'quake' ? `app:"${esc}"` : `app="${esc}"`
}

function appendFacetClause(provider: string, baseQuery: string, clause: string): string {
  const trimmed = baseQuery.trim()
  if (!trimmed) return clause
  const joiner = provider === 'quake' ? ' AND ' : ' && '
  return `(${trimmed})${joiner}${clause}`
}

function parseProviderOverrideQuery(raw: string): Record<string, string> | null {
  const segments: string[] = []
  let inQuotes = false
  let escaped = false
  let start = 0

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    if (ch === '"') {
      inQuotes = !inQuotes
      continue
    }
    if (!inQuotes && raw.startsWith(' | ', i)) {
      segments.push(raw.slice(start, i))
      start = i + 3
      i += 2
    }
  }
  segments.push(raw.slice(start))

  const perEngine: Record<string, string> = {}
  for (const seg of segments) {
    const m = seg.match(/^(quake|zoomeye|fofa):\s+(.+)$/i)
    if (!m) return null
    perEngine[m[1].toLowerCase() as ProviderId] = m[2].trim()
  }
  return Object.keys(perEngine).length > 0 ? perEngine : null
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

  // Unified workspace state synced with enabled engines
  const {
    selected: selectedProviders,
    setSelected: setSelectedProviders,
    toggle: toggleProvider,
    selectAllEnabled,
    providers,
    providersLoaded,
    enabledMap,
    enabledIds,
    anyEnabled,
  } = useSyncedEngineSelection()

  const [searchText, setSearchText] = useState('')
  const [structuredForm, setStructuredForm] = useState<StructuredQuery>(EMPTY_STRUCTURED)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [legacyMode, setLegacyMode] = useState(false)

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [jumpPageInput, setJumpPageInput] = useState('')
  const [subType, setSubType] = useState('all')

  const [result, setResult] = useState<SearchResponse | null>(null)
  const [lastSearchReq, setLastSearchReq] = useState<SearchRequest | null>(null)
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null)
  const [selectedMap, setSelectedMap] = useState<Map<string, Asset>>(new Map())

  const [showMobileFacets, setShowMobileFacets] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [saveTags, setSaveTags] = useState('')
  const [saveShared, setSaveShared] = useState(false)

  // Async full / multi-page export dialog
  const [asyncExportOpen, setAsyncExportOpen] = useState(false)
  const [exportProviders, setExportProviders] = useState<ProviderId[]>(['quake', 'zoomeye', 'fofa'])
  const [exportFormat, setExportFormat] = useState<'xlsx' | 'csv' | 'json' | 'ip_port' | 'urls'>('xlsx')
  const [exportAllMode, setExportAllMode] = useState(true)
  const [exportCount, setExportCount] = useState(500)
  const [exportCacheOnly, setExportCacheOnly] = useState(false)
  const [exportForceLive, setExportForceLive] = useState(false)
  const [exportTargetReq, setExportTargetReq] = useState<SearchRequest | null>(null)

  // Add to project workspace dialog
  const [projectOpen, setProjectOpen] = useState(false)
  const [targetProjectId, setTargetProjectId] = useState<number>(0)
  const [projectTags, setProjectTags] = useState('')

  const { data: presets } = useQuery({
    queryKey: ['search-presets'],
    queryFn: api.getPresets,
    staleTime: 300_000,
  })

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  })

  const searchMutation = useMutation({
    mutationFn: api.search,
    onSuccess: (data) => {
      setResult(data)
      qc.invalidateQueries({ queryKey: ['query-history'] })
      qc.invalidateQueries({ queryKey: ['credit-summary'] })
      qc.invalidateQueries({ queryKey: ['credit-logs'] })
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
      const payload: Parameters<typeof api.createExportTask>[0] = {
        providers: exportProviders,
        format: exportFormat,
        sub_type: exportTargetReq?.sub_type || subType,
        export_all: exportCacheOnly ? true : exportAllMode,
        target_count: exportCacheOnly || exportAllMode ? 10000 : exportCount,
        cache_only: exportCacheOnly,
        force_live: exportCacheOnly ? false : exportForceLive,
      }
      if (exportTargetReq) {
        if (exportTargetReq.structured && hasStructuredValues(exportTargetReq.structured)) {
          payload.structured = exportTargetReq.structured
        } else if (
          exportTargetReq.provider_queries &&
          Object.keys(exportTargetReq.provider_queries).length > 0
        ) {
          payload.provider_queries = exportTargetReq.provider_queries
        } else if (exportTargetReq.query?.trim()) {
          payload.query = exportTargetReq.query.trim()
        }
      } else {
        payload.structured = structuredForm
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
      provs: ProviderId[]
      sq: StructuredQuery
      targetPage: number
      targetSize: number
      resetSelection: boolean
      reuseLastReq: boolean
      forceRefreshOnce: boolean
    }>
  ) => {
    const targetPage = override?.targetPage ?? 1
    const targetSize = override?.targetSize ?? pageSize
    const refreshOnce = !isViewer && Boolean(override?.forceRefreshOnce)

    if (override?.resetSelection) {
      setSelectedMap(new Map())
    }

    if (override?.reuseLastReq && lastSearchReq) {
      const nextReq: SearchRequest = {
        ...lastSearchReq,
        page: targetPage,
        page_size: targetSize,
        force_live: refreshOnce,
        sub_type: subType,
      }
      setPage(targetPage)
      setLastSearchReq({ ...nextReq, force_live: false })
      searchMutation.mutate(nextReq)
      return
    }

    const activeProvs = (override?.provs ?? selectedProviders).filter(
      (id) => !providersLoaded || enabledMap[id]
    )
    const activeSq = override?.sq ?? (hasStructuredValues(structuredForm) ? structuredForm : parseUnifiedSearchInput(searchText))

    if (activeProvs.length === 0) {
      toast.error('当前没有已启用的测绘引擎，请前往「测绘引擎」启用')
      return
    }

    if (legacyMode && !override?.sq && lastSearchReq) {
      const nextLegacy: SearchRequest = {
        ...lastSearchReq,
        mode: activeProvs.length > 1 ? 'aggregate' : 'single',
        providers: activeProvs,
        page: targetPage,
        page_size: targetSize,
        force_live: refreshOnce,
        sub_type: subType,
      }
      setPage(targetPage)
      setLastSearchReq({ ...nextLegacy, force_live: false })
      searchMutation.mutate(nextLegacy)
      return
    }

    if (!hasStructuredValues(activeSq)) {
      toast.error('请输入检索条件（如域名、IP、标题或组合筛选）')
      return
    }

    const req: SearchRequest = {
      mode: activeProvs.length > 1 ? 'aggregate' : 'single',
      providers: activeProvs,
      query: '',
      structured: activeSq,
      page: targetPage,
      page_size: targetSize,
      force_live: refreshOnce,
      sub_type: subType,
      quake_latest: true,
    }
    setPage(targetPage)
    setLastSearchReq({ ...req, force_live: false })
    searchMutation.mutate(req)
  }

  // Handle history / bookmark / ICP / toolbox rerun navigation state
  useEffect(() => {
    const st = location.state as { query?: string; provider?: string } | null
    if (!st?.query || !providersLoaded) return

    const rawProv = (st.provider || '').trim()
    let parsedProvs: ProviderId[]
    if (rawProv === 'aggregate' || rawProv === '') {
      parsedProvs = enabledIds
    } else {
      const parsed = rawProv
        .split(',')
        .map((s) => s.trim() as ProviderId)
        .filter((id) => id === 'quake' || id === 'zoomeye' || id === 'fofa')
      parsedProvs = parsed.length > 0 ? parsed : enabledIds
    }

    const validProvs = parsedProvs.filter((id) => enabledMap[id])
    const activeProvs = validProvs.length > 0 ? validProvs : enabledIds
    if (parsedProvs.length > 0 && validProvs.length === 0 && enabledIds.length > 0) {
      toast.info('原指定引擎已关闭，已自动切换为当前已启用的引擎')
    }

    if (activeProvs.length > 0) {
      setSelectedProviders(activeProvs)
    }

    if (st.query.startsWith('{')) {
      try {
        const parsedSq = JSON.parse(st.query) as StructuredQuery
        const mergedSq = { ...EMPTY_STRUCTURED, ...parsedSq }
        setLegacyMode(false)
        setStructuredForm(mergedSq)
        setSearchText(formatStructuredToSearchText(mergedSq))
        window.history.replaceState({}, '')
        if (activeProvs.length === 0) {
          toast.error('暂无已启用的测绘引擎，请前往「测绘引擎」启用')
          return
        }
        runSearch({
          provs: activeProvs,
          sq: mergedSq,
          targetPage: 1,
          resetSelection: true,
        })
        return
      } catch {
        // fallback for legacy non-JSON history entries below
      }
    }

    const legacyReq: SearchRequest = {
      mode: activeProvs.length > 1 ? 'aggregate' : 'single',
      providers: activeProvs,
      query: '',
      page: 1,
      page_size: pageSize,
      force_live: false,
      sub_type: subType,
      quake_latest: true,
    }
    const perEngine = parseProviderOverrideQuery(st.query)
    if (perEngine) {
      legacyReq.provider_queries = perEngine
    } else {
      legacyReq.query = st.query
    }
    setLegacyMode(true)
    setStructuredForm(EMPTY_STRUCTURED)
    setSearchText(st.query)
    setSelectedMap(new Map())
    setPage(1)
    setLastSearchReq(legacyReq)
    window.history.replaceState({}, '')
    if (activeProvs.length === 0) {
      toast.error('暂无已启用的测绘引擎，请前往「测绘引擎」启用')
      return
    }
    searchMutation.mutate(legacyReq)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state, providersLoaded])

  const handleSelectFacet = (field: 'country' | 'port' | 'service' | 'component', val: string) => {
    const hasLegacyReq =
      legacyMode &&
      !hasStructuredValues(structuredForm) &&
      lastSearchReq &&
      (Boolean(lastSearchReq.query?.trim()) ||
        Boolean(lastSearchReq.provider_queries && Object.keys(lastSearchReq.provider_queries).length > 0))

    if (hasLegacyReq && lastSearchReq) {
      let nextReq: SearchRequest
      if (
        lastSearchReq.providers.length === 1 &&
        lastSearchReq.query?.trim() &&
        (!lastSearchReq.provider_queries || Object.keys(lastSearchReq.provider_queries).length === 0)
      ) {
        const only = lastSearchReq.providers[0]
        nextReq = {
          ...lastSearchReq,
          query: appendFacetClause(only, lastSearchReq.query, buildFacetClause(only, field, val)),
          page: 1,
          force_live: false,
        }
      } else {
        const nextPerEngine: Record<string, string> = {}
        for (const p of lastSearchReq.providers) {
          const baseQ = lastSearchReq.provider_queries?.[p] ?? lastSearchReq.query ?? ''
          nextPerEngine[p] = appendFacetClause(p, baseQ, buildFacetClause(p, field, val))
        }
        nextReq = {
          ...lastSearchReq,
          query: '',
          provider_queries: nextPerEngine,
          page: 1,
          force_live: false,
        }
      }
      setSelectedMap(new Map())
      setPage(1)
      setLastSearchReq(nextReq)
      setSearchText(formatLegacyReqForDisplay(nextReq))
      searchMutation.mutate(nextReq)
      return
    }

    const baseSq = hasStructuredValues(structuredForm)
      ? structuredForm
      : parseUnifiedSearchInput(searchText)
    const nextSq = { ...baseSq }
    if (field === 'port') nextSq.port = val
    else if (field === 'country') nextSq.country = val
    else if (field === 'service') nextSq.service = val
    else nextSq.component = val
    setLegacyMode(false)
    setStructuredForm(nextSq)
    setSearchText(formatStructuredToSearchText(nextSq))
    runSearch({
      provs: selectedProviders,
      sq: nextSq,
      targetPage: 1,
      resetSelection: true,
    })
  }

  const updateStructuredField = (field: keyof StructuredQuery, value: string) => {
    setLegacyMode(false)
    setStructuredForm((prev) => {
      const next = { ...prev, [field]: value }
      setSearchText(formatStructuredToSearchText(next))
      return next
    })
  }

  const canSubmitOrExport = () =>
    (hasStructuredValues(structuredForm) || (legacyMode && Boolean(searchText.trim()))) &&
    selectedProviders.length > 0

  const openFullExportModal = (fromResult = false) => {
    if ((fromResult || legacyMode) && lastSearchReq) {
      setExportTargetReq(lastSearchReq)
      const baseProvs = fromResult ? lastSearchReq.providers : selectedProviders
      const valid = baseProvs.filter(
        (id): id is ProviderId =>
          (id === 'quake' || id === 'zoomeye' || id === 'fofa') && (!providersLoaded || enabledMap[id])
      )
      setExportProviders(valid.length > 0 ? valid : selectedProviders)
    } else {
      setExportTargetReq(null)
      setExportProviders(selectedProviders)
    }
    setExportCacheOnly(false)
    setExportForceLive(false)
    setAsyncExportOpen(true)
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
    if (legacyMode) {
      return (lastSearchReq ? formatLegacyReqForDisplay(lastSearchReq) : '') || searchText.trim()
    }
    return JSON.stringify(cleanStructured(structuredForm))
  }

  const handleSaveBookmark = async (e: React.FormEvent) => {
    e.preventDefault()
    const qVal = getBookmarkQueryValue()
    if (!qVal) return
    try {
      await api.createSavedQuery({
        name: saveName,
        provider: selectedProviders.join(','),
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

  const activeFieldCount = countStructuredFields(structuredForm)
  const effectiveTotal = result
    ? result.mode === 'aggregate'
      ? Math.max(result.total, result.assets.length)
      : Math.max(result.max_provider_total ?? result.total, result.assets.length)
    : 0
  const browsableTotal =
    result?.browsable_limit && result.browsable_limit > 0
      ? Math.min(effectiveTotal, result.browsable_limit)
      : effectiveTotal
  const totalPages = result ? Math.max(1, Math.ceil(browsableTotal / result.page_size)) : 1
  const pageNumbers = buildPageNumbers(page, totalPages)

  return (
    <div className="space-y-4">
      {providers && !anyEnabled && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/12 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              当前没有已启用的测绘引擎，请前往 <strong>测绘引擎</strong> 开启至少一个引擎并配置 API Key。
            </span>
          </div>
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => navigate('/providers')}>
            前往配置
          </Button>
        </div>
      )}

      {/* Search-Engine-Style Asset Search Control Panel */}
      <Card>
        <CardContent className="space-y-3 p-4">
          {/* Top Bar: Engine Selector + PageSize/Options */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <EngineSelector
              selected={selectedProviders}
              onToggle={toggleProvider}
              onSelectAll={selectAllEnabled}
              enabledMap={enabledMap}
              providersLoaded={providersLoaded}
              showSelectAll
            />

            <div className="flex flex-wrap items-center gap-3 text-xs">
              {selectedProviders.includes('zoomeye') && (!providersLoaded || enabledMap.zoomeye) && (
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
            </div>
          </div>

          {/* Search-Engine-Style Primary Input Bar + Collapsible Advanced Filters */}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              runSearch({ targetPage: 1, resetSelection: true })
            }}
            className="space-y-3"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchText}
                  onChange={(e) => {
                    const val = e.target.value
                    setSearchText(val)
                    setLegacyMode(false)
                    setStructuredForm(parseUnifiedSearchInput(val))
                  }}
                  placeholder='输入域名、IP/网段、标题关键词，或组合条件（如 domain=example.com port=443 title="后台"）'
                  className="h-10 pl-9 pr-8 font-mono text-xs sm:text-sm"
                />
                {searchText && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchText('')
                      setLegacyMode(false)
                      setStructuredForm(EMPTY_STRUCTURED)
                    }}
                    title="清空输入"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant={advancedOpen ? 'secondary' : 'outline'}
                  className="h-10 shrink-0 gap-1.5 px-3 text-xs"
                  onClick={() => setAdvancedOpen((v) => !v)}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  高级筛选
                  {activeFieldCount > 0 && (
                    <Badge variant="default" className="h-4 px-1.5 text-[10px]">
                      {activeFieldCount}
                    </Badge>
                  )}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  className="h-10 shrink-0 gap-1.5 px-3 text-xs"
                  onClick={() =>
                    navigate('/ai', {
                      state: searchText.trim() ? { prompt: searchText.trim() } : undefined,
                    })
                  }
                  title="打开 AI 助手帮我查或生成语法"
                >
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  <span className="hidden sm:inline">AI 帮我查</span>
                </Button>

                <Button
                  type="submit"
                  disabled={searchMutation.isPending || enabledIds.length === 0}
                  className="h-10 min-w-[112px] shrink-0 px-4 text-xs sm:text-sm"
                >
                  <Search className="h-4 w-4" />
                  {searchMutation.isPending
                    ? '查询中...'
                    : selectedProviders.length > 1
                    ? '聚合查询'
                    : '查询'}
                </Button>
              </div>
            </div>

            {advancedOpen && (
              <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/25 p-3 sm:grid-cols-4">
                <Input
                  placeholder="域名 (domain)，如 example.com"
                  value={structuredForm.domain || ''}
                  onChange={(e) => updateStructuredField('domain', e.target.value)}
                  className="h-8.5 font-mono text-xs"
                />
                <Input
                  placeholder="IP / 网段，如 1.1.1.0/24"
                  value={structuredForm.ip || ''}
                  onChange={(e) => updateStructuredField('ip', e.target.value)}
                  className="h-8.5 font-mono text-xs"
                />
                <Input
                  placeholder="端口 (port)，如 443"
                  value={structuredForm.port || ''}
                  onChange={(e) => updateStructuredField('port', e.target.value)}
                  className="h-8.5 font-mono text-xs"
                />
                <Input
                  placeholder="网站标题 (title)"
                  value={structuredForm.title || ''}
                  onChange={(e) => updateStructuredField('title', e.target.value)}
                  className="h-8.5 font-mono text-xs"
                />
                <Input
                  placeholder="服务协议，如 https / ssh"
                  value={structuredForm.service || ''}
                  onChange={(e) => updateStructuredField('service', e.target.value)}
                  className="h-8.5 font-mono text-xs"
                />
                <Input
                  placeholder="组件指纹，如 Nginx"
                  value={structuredForm.component || ''}
                  onChange={(e) => updateStructuredField('component', e.target.value)}
                  className="h-8.5 font-mono text-xs"
                />
                <Input
                  placeholder="国家代码，如 CN"
                  value={structuredForm.country || ''}
                  onChange={(e) => updateStructuredField('country', e.target.value)}
                  className="h-8.5 font-mono text-xs"
                />
                <Input
                  placeholder="归属组织 (org)"
                  value={structuredForm.org || ''}
                  onChange={(e) => updateStructuredField('org', e.target.value)}
                  className="h-8.5 font-mono text-xs"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {presets && presets.length > 0 && (
                  <>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Sparkles className="h-3.5 w-3.5 text-primary" /> 常用条件:
                    </span>
                    {presets.map((p) => (
                      <button
                        key={p.name}
                        type="button"
                        title={p.description}
                        onClick={() => {
                          const nextSq = {
                            ...EMPTY_STRUCTURED,
                            ...(p.structured || {}),
                          }
                          setLegacyMode(false)
                          setStructuredForm(nextSq)
                          setSearchText(formatStructuredToSearchText(nextSq))
                        }}
                        className="rounded-md bg-muted/50 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                      >
                        {p.name}
                      </button>
                    ))}
                  </>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={!canSubmitOrExport()}
                  onClick={() => setSaveOpen(true)}
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  收藏
                </Button>
                {canExport && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={!canSubmitOrExport()}
                    onClick={() => openFullExportModal(false)}
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    全量导出
                  </Button>
                )}
              </div>
            </div>
          </form>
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
                    共命中 <strong className="text-sm font-semibold tabular-nums text-foreground">{result.total.toLocaleString()}</strong> 条 · 本页{' '}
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
                {result.from_cache ? `缓存 · ${formatRelativeTime(result.cached_at)}同步` : `${result.duration_ms} ms`}
              </Badge>

              {(result.cached_count ?? 0) > 0 && (
                <Badge variant="outline" className="font-mono text-[11px]">
                  本地已缓存 {(result.cached_count ?? 0).toLocaleString()} 条
                </Badge>
              )}

              {!isViewer && lastSearchReq && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs text-primary hover:bg-primary/10"
                  disabled={searchMutation.isPending}
                  onClick={() => runSearch({ reuseLastReq: true, forceRefreshOnce: true, targetPage: page })}
                  title="仅本次跳过本地缓存并更新最新资产数据"
                >
                  <RefreshCw className={cn('h-3 w-3', searchMutation.isPending && 'animate-spin')} />
                  刷新最新
                </Button>
              )}

              {result.provider_summary.map((ps) => (
                <span
                  key={ps.provider}
                  title={ps.error ? ps.error : `命中 ${ps.total.toLocaleString()} 条`}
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
                    onClick={() => openFullExportModal(true)}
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
                  {result.browsable_limit && effectiveTotal > result.browsable_limit ? (
                    <span className="ml-1 text-amber-600 dark:text-amber-300">
                      （在线浏览前 {result.browsable_limit.toLocaleString()} 条，更多请用全量导出）
                    </span>
                  ) : null}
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
              输入域名、IP/网段或关键词即可直接检索，也可展开「高级筛选」组合多维条件
            </p>
          </CardContent>
        </Card>
      )}

      <AssetDetailSheet
        asset={selectedAsset}
        open={Boolean(selectedAsset)}
        onOpenChange={(open) => !open && setSelectedAsset(null)}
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

      {/* Async Full / Multi-Page Export Dialog */}
      <Dialog open={asyncExportOpen} onOpenChange={setAsyncExportOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>全量 / 多页后台导出</DialogTitle>
            <DialogDescription>
              自动分页拉取（选多引擎时按 IP:Port:Domain 去重合并），完成后在「导出与历史」下载。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1.5">
              <Label className="text-xs">导出引擎（可多选去重）</Label>
              <EngineSelector
                compact
                selected={exportProviders}
                onToggle={(id) => {
                  if (providersLoaded && !enabledMap[id]) return
                  setExportProviders((prev) =>
                    prev.includes(id)
                      ? prev.length > 1
                        ? prev.filter((x) => x !== id)
                        : prev
                      : [...prev, id]
                  )
                }}
                enabledMap={enabledMap}
                providersLoaded={providersLoaded}
              />
            </div>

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
                <Label className="text-xs">拉取模式与范围</Label>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={exportCacheOnly ? 'default' : 'outline'}
                    className="h-9 flex-1 text-xs"
                    disabled={Boolean(result && (result.cached_count ?? 0) === 0)}
                    onClick={() => {
                      setExportCacheOnly(true)
                      setExportForceLive(false)
                    }}
                  >
                    仅导出已缓存 (0 积分)
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={!exportCacheOnly && exportAllMode ? 'default' : 'outline'}
                    className="h-9 flex-1 text-xs"
                    onClick={() => {
                      setExportCacheOnly(false)
                      setExportAllMode(true)
                    }}
                  >
                    全部命中
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={!exportCacheOnly && !exportAllMode ? 'default' : 'outline'}
                    className="h-9 flex-1 text-xs"
                    onClick={() => {
                      setExportCacheOnly(false)
                      setExportAllMode(false)
                    }}
                  >
                    指定条数
                  </Button>
                </div>
              </div>
            </div>

            {!exportCacheOnly && !exportAllMode && (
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
            )}

            {!exportCacheOnly && (
              <div className="flex items-center gap-2 rounded-md border px-3 py-2">
                <Switch
                  id="export-force-live"
                  checked={exportForceLive}
                  onCheckedChange={setExportForceLive}
                />
                <Label htmlFor="export-force-live" className="text-xs cursor-pointer">
                  忽略本地缓存，重新拉取全量最新数据（将重新消耗对应积分）
                </Label>
              </div>
            )}

            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
              {result && (
                <div>
                  当前查询总命中约 <strong>{result.total.toLocaleString()}</strong> 条，本地已缓存{' '}
                  <strong>{(result.cached_count ?? 0).toLocaleString()}</strong> 条；
                </div>
              )}
              {exportCacheOnly ? (
                <span>仅打包本地已缓存结果，不调用第三方平台 API，0 积分消耗。</span>
              ) : exportForceLive ? (
                <span>已开启「忽略缓存」，将按目标条数向所选平台重新拉取并覆盖更新本地缓存。</span>
              ) : exportAllMode ? (
                <span>优先复用本地已缓存数据，仅对未缓存的新页按系统设置上限（默认 2000 条/引擎）增量拉取。</span>
              ) : (
                <span>
                  每个选中引擎最多导出 <strong>{exportCount}</strong> 条：优先复用本地缓存，仅对超出部分增量调 API 扣积分。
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
