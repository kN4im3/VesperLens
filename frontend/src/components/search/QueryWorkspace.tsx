import { engineName } from '@/components/common/ProviderTag'
import { useEffect, useId, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  Checkbox,
  CodeSnippet,
  ContentSwitcher,
  IconButton,
  InlineLoading,
  InlineNotification,
  MenuButton,
  MenuItem,
  Search,
  Select,
  SelectItem,
  Switch,
  TableCell,
  TableRow,
  Tag,
  TextInput,
  Toggle,
} from '@carbon/react'
import {
  BookmarkAdd,
  Close,
  Copy,
  DocumentExport,
  Filter,
  FolderAdd,
  Launch,
  NotificationNew,
  Radar,
  Renew,
  Search as SearchIcon,
  Watson,
} from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { cn, formatRelativeTime } from '@/lib/utils'
import {
  EMPTY_STRUCTURED,
  cleanStructured,
  countStructuredFields,
  describeQuery,
  formatStructuredToSearchText,
  hasStructuredValues,
  isRawSyntax,
  parseProviderOverrideQuery,
  parseUnifiedSearchInput,
} from '@/lib/queryParser'
import {
  EngineSelector,
  useSyncedEngineSelection,
  type ProviderId,
} from '@/components/common/EngineSelector'
import { useAuthStore } from '@/store/authStore'
import type { Asset, SearchRequest, SearchResponse, StructuredQuery } from '@/types'
import { AssetDetail, AssetDetailSheet } from '@/components/search/AssetDetailSheet'
import { FacetSidebar } from '@/components/search/FacetSidebar'
import { EmptyState } from '@/components/common/EmptyState'
import { FormModal } from '@/components/common/FormModal'
import { PaginationBar } from '@/components/common/PaginationBar'
import { ProviderTag } from '@/components/common/ProviderTag'
import { SimpleTable } from '@/components/common/SimpleTable'
import { useUiStore } from '@/store/uiStore'
import { useMediaQuery } from '@/hooks/useMediaQuery'

const ENGINE_NAMES: Record<string, string> = { quake: 'Quake', fofa: 'FOFA', zoomeye: 'ZoomEye' }

const ADVANCED_FIELDS: { key: keyof StructuredQuery; label: string; placeholder: string }[] = [
  { key: 'domain', label: '域名 (domain)', placeholder: '如 example.com' },
  { key: 'ip', label: 'IP / 网段', placeholder: '如 1.1.1.0/24' },
  { key: 'port', label: '端口 (port)', placeholder: '如 443' },
  { key: 'title', label: '网站标题 (title)', placeholder: '如 后台管理' },
  { key: 'service', label: '服务协议', placeholder: '如 https / ssh' },
  { key: 'component', label: '组件指纹', placeholder: '如 Nginx' },
  { key: 'country', label: '国家代码', placeholder: '如 CN' },
  { key: 'org', label: '归属组织 (org)', placeholder: '组织名称' },
]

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

/** A query handed to a workspace from elsewhere (history, bookmarks, ICP records, the assistant...). */
export interface IncomingQuery {
  nonce: number
  query: string
  provider: string
}

export function QueryWorkspace({
  incoming,
  onTitle,
  onOpenQuery,
}: {
  incoming: IncomingQuery | null
  onTitle: (title: string) => void
  /** Run another query in a tab of its own. */
  onOpenQuery: (query: string, provider: string) => void
}) {
  const uid = useId()
  const navigate = useNavigate()
  // Dialogs are portalled to <body>; keep them from showing while this page is kept mounted out of sight.
  const onPage = useLocation().pathname === '/'
  const { openAi, aiOpen } = useUiStore()
  const wide = useMediaQuery('(min-width: 66rem)')
  const handledNonce = useRef(0)
  const [syntaxOpen, setSyntaxOpen] = useState(false)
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
  // engine syntax typed into the box and not yet run; once run it is held in legacy mode
  const typedRaw = !legacyMode && !hasStructuredValues(structuredForm) && isRawSyntax(searchText)

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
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
      toast.success('后台导出任务已启动，完成后可在「记录 → 导出任务」下载')
      setAsyncExportOpen(false)
      qc.invalidateQueries({ queryKey: ['export-tasks'] })
      navigate('/records/exports')
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const rawRequest = (providers: ProviderId[], page: number, size: number, forceLive: boolean): SearchRequest => ({
    mode: providers.length > 1 ? 'aggregate' : 'single',
    providers,
    query: searchText.trim(),
    page,
    page_size: size,
    force_live: forceLive,
    sub_type: subType,
    quake_latest: true,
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
      toast.error('当前没有已启用的测绘引擎，请到「设置 → 测绘引擎」启用')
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

    if (typedRaw && !override?.sq) {
      const nextRaw = rawRequest(activeProvs, targetPage, targetSize, refreshOnce)
      setLegacyMode(true)
      setSelectedMap(new Map())
      setPage(targetPage)
      setLastSearchReq({ ...nextRaw, force_live: false })
      searchMutation.mutate(nextRaw)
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

  // Run a query handed over from history, a bookmark, ICP records, the toolbox or the assistant.
  useEffect(() => {
    const st = incoming
    if (!st?.query || !providersLoaded || handledNonce.current === st.nonce) return
    handledNonce.current = st.nonce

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
        if (activeProvs.length === 0) {
          toast.error('暂无已启用的测绘引擎，请到「设置 → 测绘引擎」启用')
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
    if (activeProvs.length === 0) {
      toast.error('暂无已启用的测绘引擎，请到「设置 → 测绘引擎」启用')
      return
    }
    searchMutation.mutate(legacyReq)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming?.nonce, providersLoaded])

  const handleSelectFacet = (field: 'country' | 'port' | 'service' | 'component', val: string) => {
    const hasLegacyReq =
      legacyMode &&
      !hasStructuredValues(structuredForm) &&
      lastSearchReq &&
      (Boolean(lastSearchReq.query?.trim()) ||
        Boolean(lastSearchReq.provider_queries && Object.keys(lastSearchReq.provider_queries).length > 0))

    if ((hasLegacyReq || typedRaw) && lastSearchReq) {
      const base = typedRaw ? rawRequest(selectedProviders, 1, pageSize, false) : lastSearchReq
      let nextReq: SearchRequest
      if (
        base.providers.length === 1 &&
        base.query?.trim() &&
        (!base.provider_queries || Object.keys(base.provider_queries).length === 0)
      ) {
        const only = base.providers[0]
        nextReq = {
          ...base,
          query: appendFacetClause(only, base.query, buildFacetClause(only, field, val)),
          page: 1,
          force_live: false,
        }
      } else {
        const nextPerEngine: Record<string, string> = {}
        for (const p of base.providers) {
          const baseQ = base.provider_queries?.[p] ?? base.query ?? ''
          nextPerEngine[p] = appendFacetClause(p, baseQ, buildFacetClause(p, field, val))
        }
        nextReq = {
          ...base,
          query: '',
          provider_queries: nextPerEngine,
          page: 1,
          force_live: false,
        }
      }
      setLegacyMode(true)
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
    (hasStructuredValues(structuredForm) || typedRaw || (legacyMode && Boolean(searchText.trim()))) &&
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
      setExportTargetReq(typedRaw ? rawRequest(selectedProviders, 1, pageSize, false) : null)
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
    if (typedRaw) return searchText.trim()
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

  const changePageSize = (nextSize: number) => {
    setPageSize(nextSize)
    if (result) {
      runSearch({ targetPage: 1, targetSize: nextSize, reuseLastReq: true })
    }
  }

  const openAddToProject = () => {
    const writable = projects?.filter((p) => !p.archived) ?? []
    if (writable.length === 0) {
      toast.error('请先到「资产」创建一个未归档项目')
      return
    }
    setTargetProjectId(writable[0].id)
    setProjectOpen(true)
  }

  const copyAddress = (asset: Asset) => {
    navigator.clipboard.writeText(`${asset.ip}:${asset.port}`)
    toast.success('已复制 ' + asset.ip + ':' + asset.port)
  }

  const pageSizes = isViewer ? [10, 20] : [10, 20, 50, 100]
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

  const { data: quotas } = useQuery({ queryKey: ['provider-quotas'], queryFn: api.getQuotas })
  const credits: Partial<Record<ProviderId, string>> = {}
  for (const q of quotas ?? []) {
    if (q.enabled && q.connected) credits[q.provider as ProviderId] = `余 ${q.remaining_credits.toLocaleString()}`
  }

  const syntaxSource = cleanStructured(structuredForm)
  const { data: syntax } = useQuery({
    queryKey: ['search-translate', syntaxSource],
    queryFn: () => api.translateQuery(syntaxSource),
    enabled: syntaxOpen && !legacyMode && hasStructuredValues(syntaxSource),
  })

  useEffect(() => {
    if (!lastSearchReq) return
    const text = lastSearchReq.structured
      ? formatStructuredToSearchText({ ...EMPTY_STRUCTURED, ...lastSearchReq.structured })
      : describeQuery(formatLegacyReqForDisplay(lastSearchReq))
    onTitle(text)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastSearchReq])

  // Monitors take one engine's own syntax, so hand over what was actually sent to the first engine.
  const monitorThisQuery = async () => {
    if (!lastSearchReq) return
    const provider = lastSearchReq.providers[0]
    try {
      const query = lastSearchReq.structured
        ? (await api.translateQuery(lastSearchReq.structured))[provider]
        : lastSearchReq.provider_queries?.[provider] ?? lastSearchReq.query
      navigate('/assets/monitors', { state: { newMonitor: { provider, query } } })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '语法转换失败')
    }
  }

  const copySelected = () => {
    const list = Array.from(selectedMap.values())
    navigator.clipboard.writeText(list.map((a) => `${a.ip}:${a.port}`).join('\n'))
    toast.success(`已复制 ${list.length} 条 IP:Port`)
  }

  const detailActions = (asset: Asset) => (
    <>
      {canExport && (
        <Button
          kind="ghost"
          size="sm"
          renderIcon={FolderAdd}
          onClick={() => {
            setSelectedMap(new Map([[asset.id, asset]]))
            openAddToProject()
          }}
        >
          加入项目
        </Button>
      )}
      <Button
        kind="ghost"
        size="sm"
        renderIcon={SearchIcon}
        onClick={() => onOpenQuery(JSON.stringify({ ip: asset.ip }), selectedProviders.join(','))}
      >
        查同 IP 资产
      </Button>
    </>
  )

  const detail = result ? selectedAsset : null
  const docked = Boolean(detail) && wide
  const showFacetColumn = !(docked && aiOpen)

  return (
    <div className="vl-page">
      {/* The button sits beside the notification: Carbon throws if InlineNotification has interactive children. */}
      {providers && !anyEnabled && (
        <div className="flex flex-wrap items-center gap-2">
          <InlineNotification
            kind="warning"
            lowContrast
            hideCloseButton
            className="!m-0 !max-w-full flex-1"
            title="当前没有已启用的测绘引擎"
            subtitle="请到「设置 → 测绘引擎」开启至少一个引擎并配置 API Key。"
          />
          <Button kind="tertiary" size="sm" onClick={() => navigate('/settings/providers')}>
            前往配置
          </Button>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault()
          runSearch({ targetPage: 1, resetSelection: true })
        }}
        className="vl-querybar"
      >
        <div className="vl-querybar-search flex flex-col gap-2 sm:flex-row">
          <div className="min-w-0 flex-1">
            <Search
              id={`${uid}search`}
              size="lg"
              labelText="检索条件"
              closeButtonLabelText="清空输入"
              value={searchText}
              onChange={(e) => {
                const val = e.target.value
                setSearchText(val)
                setLegacyMode(false)
                setStructuredForm(parseUnifiedSearchInput(val))
              }}
              placeholder={wide ? '域名、IP/网段、关键词，或组合条件（如 domain=example.com port=443 title="后台"）' : '域名、IP、关键词或组合条件'}
            />
          </div>
          <Button
            type="submit"
            size="lg"
            renderIcon={SearchIcon}
            disabled={searchMutation.isPending || enabledIds.length === 0}
          >
            {searchMutation.isPending ? '查询中...' : selectedProviders.length > 1 ? '聚合查询' : '查询'}
          </Button>
        </div>

        {isRawSyntax(searchText) && (
          <p className="vl-support m-0">识别为引擎原生语法，将原样发送给所选引擎。各家写法不同，建议只选一个。</p>
        )}

        <div className="vl-querybar-options flex flex-wrap items-center gap-x-6 gap-y-2">
          <EngineSelector
            compact
            selected={selectedProviders}
            onToggle={toggleProvider}
            onSelectAll={selectAllEnabled}
            enabledMap={enabledMap}
            providersLoaded={providersLoaded}
            credits={credits}
            showSelectAll
          />
          {selectedProviders.includes('zoomeye') && (!providersLoaded || enabledMap.zoomeye) && (
            <Select
              id={`${uid}subtype`}
              inline
              size="sm"
              labelText="ZoomEye 范围"
              value={subType}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setSubType(e.target.value)}
            >
              <SelectItem value="all" text="全部 (all)" />
              <SelectItem value="v4" text="IPv4 (v4)" />
              <SelectItem value="v6" text="IPv6 (v6)" />
              <SelectItem value="web" text="Web 资产 (web)" />
            </Select>
          )}
          <Select
            id={`${uid}pagesize`}
            inline
            size="sm"
            labelText="每页条数"
            value={pageSize}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => changePageSize(Number(e.target.value))}
          >
            {pageSizes.map((n) => (
              <SelectItem key={n} value={n} text={String(n)} />
            ))}
          </Select>
        </div>

        <div className="vl-querybar-tools flex flex-wrap items-center justify-between gap-2">
          <div className="vl-flush-start flex flex-wrap items-center gap-1">
            <Button
              className={advancedOpen ? 'vl-toggled' : undefined}
              kind="ghost"
              size="sm"
              renderIcon={Filter}
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((v) => !v)}
            >
              高级筛选{activeFieldCount > 0 ? ` (${activeFieldCount})` : ''}
            </Button>
            <Button
              className={syntaxOpen ? 'vl-toggled' : undefined}
              kind="ghost"
              size="sm"
              aria-expanded={syntaxOpen}
              onClick={() => setSyntaxOpen((v) => !v)}
            >
              三引擎语法对照
            </Button>
            <Button
              kind="ghost"
              size="sm"
              renderIcon={Watson}
              onClick={() => openAi(searchText.trim() || undefined)}
              title="打开 AI 助手帮我查或生成语法"
            >
              AI 帮我查
            </Button>
          </div>
          <div className="vl-flush-end flex flex-wrap items-center gap-1">
            <Button
              kind="ghost"
              size="sm"
              renderIcon={BookmarkAdd}
              disabled={!canSubmitOrExport()}
              onClick={() => setSaveOpen(true)}
            >
              收藏查询
            </Button>
            {canExport && (
              <Button
                kind="ghost"
                size="sm"
                renderIcon={DocumentExport}
                disabled={!canSubmitOrExport()}
                onClick={() => openFullExportModal(false)}
              >
                全量导出
              </Button>
            )}
          </div>
        </div>

        {advancedOpen && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {ADVANCED_FIELDS.map((f) => (
              <TextInput
                key={f.key}
                id={`${uid}adv-${f.key}`}
                labelText={f.label}
                placeholder={f.placeholder}
                value={structuredForm[f.key] || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => updateStructuredField(f.key, e.target.value)}
                className="font-mono"
              />
            ))}
          </div>
        )}

        {syntaxOpen && (
          <div className="vl-syntax">
            {legacyMode || typedRaw ? (
              <span className="vl-support">当前是某个引擎的原始语法，不做转换。</span>
            ) : !hasStructuredValues(structuredForm) ? (
              <span className="vl-support">输入检索条件后，这里显示发给每个引擎的实际语法。</span>
            ) : (
              Object.entries(syntax ?? {}).map(([provider, text]) => (
                <div key={provider} className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                  <span className="vl-support w-20 shrink-0">{ENGINE_NAMES[provider] ?? provider}</span>
                  <CodeSnippet type="single" feedback="已复制" aria-label={`复制 ${ENGINE_NAMES[provider] ?? provider} 语法`}>
                    {text}
                  </CodeSnippet>
                </div>
              ))
            )}
          </div>
        )}

        {presets && presets.length > 0 && !result && (
          <div className="vl-presets flex flex-wrap items-center gap-2">
            <span className="vl-support">常用条件</span>
            {presets.map((p) => (
              <Button
                key={p.name}
                kind="ghost"
                size="sm"
                title={p.description}
                onClick={() => {
                  const nextSq = { ...EMPTY_STRUCTURED, ...(p.structured || {}) }
                  setLegacyMode(false)
                  setStructuredForm(nextSq)
                  setSearchText(formatStructuredToSearchText(nextSq))
                }}
              >
                {p.name}
              </Button>
            ))}
          </div>
        )}
      </form>

      {result ? (
        <div className="flex items-start gap-4">
          <section className="vl-results" aria-label="查询结果">
            <div className="vl-results-head">
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  共命中 <strong className="tabular-nums">{result.total.toLocaleString()}</strong> 条 · 本页{' '}
                  <strong className="tabular-nums">{result.assets.length}</strong> 条
                </span>
                <Tag type={result.from_cache ? 'green' : 'blue'} size="sm">
                  {result.from_cache ? `缓存 · ${formatRelativeTime(result.cached_at)}同步` : `${result.duration_ms} ms`}
                </Tag>
                {(result.cached_count ?? 0) > 0 && (
                  <Tag type="outline" size="sm">本地已缓存 {(result.cached_count ?? 0).toLocaleString()} 条</Tag>
                )}
                {result.provider_summary.map((ps) => (
                  <span
                    key={ps.provider}
                    title={ps.error ? ps.error : `命中 ${ps.total.toLocaleString()} 条`}
                    className={cn('tabular-nums', ps.error ? 'text-error' : 'text-secondary')}
                  >
                    {engineName(ps.provider)} {ps.error ? '失败' : `${ps.total.toLocaleString()} 条`}
                  </span>
                ))}
              </div>

              <div className="vl-results-actions">
                <Button
                  kind={showMobileFacets ? 'tertiary' : 'ghost'}
                  size="sm"
                  renderIcon={Filter}
                  className="xl:!hidden"
                  aria-expanded={showMobileFacets}
                  onClick={() => setShowMobileFacets((v) => !v)}
                >
                  维度统计
                </Button>
                {!isViewer && lastSearchReq && (
                  <Button
                    kind="ghost"
                    size="sm"
                    renderIcon={Renew}
                    disabled={searchMutation.isPending}
                    onClick={() => runSearch({ reuseLastReq: true, forceRefreshOnce: true, targetPage: page })}
                    title="仅本次跳过本地缓存并更新最新资产数据"
                  >
                    刷新最新
                  </Button>
                )}
                {!isViewer && (
                  <Button kind="ghost" size="sm" renderIcon={NotificationNew} onClick={monitorThisQuery}>
                    监控此查询
                  </Button>
                )}
                {canExport ? (
                  <Button kind="tertiary" size="sm" renderIcon={DocumentExport} onClick={() => openFullExportModal(true)}>
                    导出全部
                  </Button>
                ) : (
                  <span className="vl-support">只读角色已限制批量导出</span>
                )}
              </div>
            </div>

            {showMobileFacets && (
              <div className="xl:hidden">
                <FacetSidebar
                  facets={result.facets}
                  className="vl-facets-inline"
                  onSelectFacet={(field, val) => {
                    setShowMobileFacets(false)
                    handleSelectFacet(field, val)
                  }}
                />
              </div>
            )}

            {selectedMap.size > 0 && (
              <div className="vl-batch" role="toolbar" aria-label="已选资产操作">
                <span className="vl-batch-count">已选 {selectedMap.size} 条</span>
                {canExport && (
                  <>
                    <Button size="sm" renderIcon={FolderAdd} onClick={openAddToProject}>
                      加入项目
                    </Button>
                    <MenuButton kind="primary" size="sm" label="导出所选">
                      <MenuItem label="Excel (.xlsx)" onClick={() => handleExport('xlsx')} />
                      <MenuItem label="CSV" onClick={() => handleExport('csv')} />
                      <MenuItem label="JSON" onClick={() => handleExport('json')} />
                      <MenuItem label="IP:Port" onClick={() => handleExport('ip_port')} />
                      <MenuItem label="URLs" onClick={() => handleExport('urls')} />
                    </MenuButton>
                  </>
                )}
                <Button size="sm" renderIcon={Copy} onClick={copySelected}>
                  复制 IP:Port
                </Button>
                <Button size="sm" onClick={() => setSelectedMap(new Map())}>
                  取消
                </Button>
              </div>
            )}

            <div className="vl-results-body">
              {showFacetColumn && (
                <FacetSidebar facets={result.facets} className="vl-facets-side hidden xl:block" onSelectFacet={handleSelectFacet} />
              )}

              <div className="min-w-0 flex-1">
                <SimpleTable
                  label="资产查询结果"
                  headers={[
                    <Checkbox
                      key="all"
                      id={`${uid}select-page`}
                      labelText="全选/取消本页（保留跨页已选）"
                      hideLabel
                      checked={currentPageAllSelected}
                      indeterminate={!currentPageAllSelected && result.assets.some((a) => selectedMap.has(a.id))}
                      onChange={toggleAllCurrentPage}
                    />,
                    '资产',
                    '标题 / 域名',
                    '指纹',
                    ...(docked ? [] : ['归属']),
                    '来源',
                  ]}
                  isEmpty={result.assets.length === 0}
                  empty={
                    <EmptyState icon={SearchIcon} title="没有匹配的资产">
                      本次查询未命中任何资产数据
                    </EmptyState>
                  }
                >
                  {result.assets.map((asset) => (
                    <TableRow
                      key={asset.id}
                      className={cn('vl-clickable', docked && detail?.id === asset.id && 'vl-row-active')}
                      tabIndex={0}
                      aria-current={docked && detail?.id === asset.id ? 'true' : undefined}
                      onClick={() => setSelectedAsset(asset)}
                      onKeyDown={(e: React.KeyboardEvent) => {
                        if (e.key !== 'Enter' || e.target !== e.currentTarget) return
                        // the drawer takes the focus at once; the same key press must not then close it
                        e.preventDefault()
                        setSelectedAsset(asset)
                      }}
                    >
                      <TableCell onClick={(e: React.MouseEvent) => e.stopPropagation()}>
                        <Checkbox
                          id={`${uid}select-${asset.id}`}
                          labelText={`选择 ${asset.ip}:${asset.port}`}
                          hideLabel
                          checked={selectedMap.has(asset.id)}
                          onChange={() => toggleRow(asset)}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1 whitespace-nowrap">
                          <span className="font-mono">
                            {asset.ip}:{asset.port}
                          </span>
                          <Button
                            kind="ghost"
                            size="sm"
                            hasIconOnly
                            renderIcon={Copy}
                            iconDescription="复制 IP:Port"
                            onClick={(e: React.MouseEvent) => {
                              e.stopPropagation()
                              copyAddress(asset)
                            }}
                          />
                          {asset.url && (
                            <Button
                              kind="ghost"
                              size="sm"
                              hasIconOnly
                              renderIcon={Launch}
                              iconDescription={asset.url}
                              href={asset.url}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e: React.MouseEvent) => e.stopPropagation()}
                            />
                          )}
                        </div>
                        {asset.status_code > 0 && (
                          <Tag type={asset.status_code < 400 ? 'green' : 'warm-gray'} size="sm">
                            HTTP {asset.status_code}
                          </Tag>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[260px]">
                        <div className="truncate" title={asset.title}>
                          {asset.title || <span className="text-helper">-</span>}
                        </div>
                        {asset.domain && <div className="vl-support truncate font-mono">{asset.domain}</div>}
                      </TableCell>
                      <TableCell className="max-w-[240px]">
                        <div className="flex flex-wrap gap-1">
                          {asset.service && <Tag type="outline" size="sm">{asset.service}</Tag>}
                          {asset.product && <Tag type="gray" size="sm">{asset.product}</Tag>}
                          {asset.components?.slice(0, 2).map((c) => (
                            <Tag key={c} type="gray" size="sm">{c}</Tag>
                          ))}
                        </div>
                      </TableCell>
                      {!docked && (
                        <TableCell className="max-w-[200px]">
                          <div className="truncate">
                            {[asset.country, asset.province, asset.city].filter(Boolean).join(' · ') || '-'}
                          </div>
                          {(asset.org || asset.isp) && (
                            <div className="vl-support truncate">{asset.org || asset.isp}</div>
                          )}
                        </TableCell>
                      )}
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {asset.sources.map((src) => (
                            <ProviderTag key={src} provider={src} label={ENGINE_NAMES[src] ?? src} />
                          ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </SimpleTable>

                {result.browsable_limit && effectiveTotal > result.browsable_limit ? (
                  <div className="vl-support vl-results-note">
                    在线浏览前 {result.browsable_limit.toLocaleString()} 条（共 {effectiveTotal.toLocaleString()} 条），更多请用全量导出
                  </div>
                ) : null}
                <PaginationBar
                  page={page}
                  pageSize={result.page_size}
                  total={browsableTotal}
                  pageSizeOptions={pageSizes}
                  disabled={searchMutation.isPending}
                  onPageChange={(next) => runSearch({ targetPage: next, reuseLastReq: true })}
                  onPageSizeChange={changePageSize}
                />
              </div>
            </div>
          </section>

          {docked && detail && (
            <aside className="vl-detail" aria-label="资产详情">
              <div className="flex items-start justify-between gap-2">
                <h2 className="vl-heading break-all font-mono">
                  {detail.ip}:{detail.port}
                </h2>
                <IconButton kind="ghost" size="sm" label="关闭详情" align="left" onClick={() => setSelectedAsset(null)}>
                  <Close />
                </IconButton>
              </div>
              <AssetDetail asset={detail} actions={detailActions(detail)} />
            </aside>
          )}
        </div>
      ) : searchMutation.isPending ? (
        <div className="vl-state vl-state--panel">
          <InlineLoading description="正在查询…" />
        </div>
      ) : (
        <EmptyState icon={Radar} title="开始一次测绘查询" panel>
          输入域名、IP/网段或关键词即可直接检索，也可展开「高级筛选」组合多维条件
        </EmptyState>
      )}

      {!docked && (
        <AssetDetailSheet
          asset={detail}
          open={onPage && Boolean(detail)}
          onOpenChange={(open) => !open && setSelectedAsset(null)}
          className="vl-query-surface"
        />
      )}

      <FormModal
        className="vl-query-surface"
        open={onPage && saveOpen}
        onClose={() => setSaveOpen(false)}
        title="收藏测绘语法"
        onSubmit={handleSaveBookmark}
        submitText="保存收藏"
      >
        <TextInput
          id={`${uid}bm-name`}
          labelText="语法名称"
          required
          placeholder="如：公司核心 Web 资产排查"
          value={saveName}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSaveName(e.target.value)}
        />
        <TextInput id={`${uid}bm-query`} labelText="查询语句" readOnly value={getBookmarkQueryValue()} className="font-mono" />
        <TextInput
          id={`${uid}bm-tags`}
          labelText="分类标签（逗号分隔）"
          placeholder="如：Web, 高危组件, 巡检"
          value={saveTags}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSaveTags(e.target.value)}
        />
        {!isViewer && (
          <Toggle
            id={`${uid}share-bookmark`}
            size="sm"
            labelText="共享给平台内所有团队成员可见"
            labelA="不共享"
            labelB="共享"
            toggled={saveShared}
            onToggle={setSaveShared}
          />
        )}
      </FormModal>

      <FormModal
        className="vl-query-surface"
        open={onPage && asyncExportOpen}
        onClose={() => setAsyncExportOpen(false)}
        title="全量 / 多页后台导出"
        description="自动分页拉取（选多引擎时按 IP:Port:Domain 去重合并），完成后在「记录 → 导出任务」下载。"
        size="md"
        onSubmit={() => createAsyncExport.mutate()}
        submitText={createAsyncExport.isPending ? '提交中...' : '开始后台导出'}
        submitDisabled={createAsyncExport.isPending}
      >
        <div>
          <div className="vl-stat-label mb-2">导出引擎（可多选去重）</div>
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

        <Select
          id={`${uid}export-format`}
          labelText="导出格式"
          value={exportFormat}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
            setExportFormat(e.target.value as 'xlsx' | 'csv' | 'json' | 'ip_port' | 'urls')
          }
        >
          <SelectItem value="xlsx" text="Excel 报表 (.xlsx)" />
          <SelectItem value="csv" text="CSV 表格 (.csv)" />
          <SelectItem value="json" text="原始 JSON (.json)" />
          <SelectItem value="ip_port" text="目标列表 (IP:Port .txt)" />
          <SelectItem value="urls" text="URL 清单 (.txt)" />
        </Select>

        <div>
          <div className="vl-stat-label mb-2">拉取模式与范围</div>
          <ContentSwitcher
            size="md"
            selectedIndex={exportCacheOnly ? 0 : exportAllMode ? 1 : 2}
            onChange={({ name }: { name?: string | number }) => {
              setExportCacheOnly(name === 'cache')
              if (name === 'cache') setExportForceLive(false)
              else setExportAllMode(name === 'all')
            }}
          >
            <Switch name="cache" text="仅已缓存 (0 积分)" disabled={Boolean(result && (result.cached_count ?? 0) === 0)} />
            <Switch name="all" text="全部命中" />
            <Switch name="count" text="指定条数" />
          </ContentSwitcher>
        </div>

        {!exportCacheOnly && !exportAllMode && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-40">
              <TextInput
                id={`${uid}export-count`}
                labelText="每引擎条数"
                type="number"
                min={10}
                max={10000}
                value={exportCount}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setExportCount(Number(e.target.value))}
              />
            </div>
            {[200, 500, 1000, 2000].map((n) => (
              <Button
                key={n}
                kind={exportCount === n ? 'tertiary' : 'ghost'}
                size="md"
                aria-pressed={exportCount === n}
                onClick={() => setExportCount(n)}
              >
                {n} 条
              </Button>
            ))}
          </div>
        )}

        {!exportCacheOnly && (
          <Toggle
            id={`${uid}export-force-live`}
            size="sm"
            labelText="忽略本地缓存，重新拉取全量最新数据（将重新消耗对应积分）"
            labelA="否"
            labelB="是"
            toggled={exportForceLive}
            onToggle={setExportForceLive}
          />
        )}

        <div className="vl-support">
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
      </FormModal>

      <FormModal
        className="vl-query-surface"
        open={onPage && projectOpen}
        onClose={() => setProjectOpen(false)}
        title="收藏资产到项目台账"
        onSubmit={handleSaveToProject}
        submitText={`确认入库 (${getActiveSelection().length} 条)`}
      >
        <Select
          id={`${uid}search-project`}
          labelText="目标项目"
          value={targetProjectId}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setTargetProjectId(Number(e.target.value))}
        >
          {projects?.filter((p) => !p.archived).map((p) => (
            <SelectItem key={p.id} value={p.id} text={`${p.name} (${p.asset_count} 条)`} />
          ))}
        </Select>
        <TextInput
          id={`${uid}search-project-tags`}
          labelText="标签（可选，逗号分隔）"
          value={projectTags}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setProjectTags(e.target.value)}
          placeholder="如：Web暴露面, 需复核"
        />
      </FormModal>
    </div>
  )
}
