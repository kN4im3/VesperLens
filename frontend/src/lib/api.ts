import { useAuthStore } from '@/store/authStore'
import type {
  APIToken,
  AIChatRequest,
  AIChatResponse,
  AIConversation,
  AIConversationDetail,
  Asset,
  AuditLog,
  BatchSearchResponse,
  CreditLogsPage,
  CreditSummary,
  DashboardStats,
  Enterprise,
  EnterpriseAggregateResponse,
  EnterpriseAsset,
  EnterpriseAssetsPage,
  EnterpriseDetail,
  EnterpriseImportResult,
  EnterprisesPage,
  EquityGraphResponse,
  ExportTask,
  FaviconHashResult,
  FieldMappingSpec,
  ICPLookupResponse,
  ICPRecord,
  ICPRecordsPage,
  LLMProvider,
  LLMProviderInput,
  LLMTestResult,
  LLMVendorPreset,
  MonitorAlert,
  MonitorTask,
  NotificationChannel,
  PresetQuery,
  Project,
  ProjectAsset,
  ProviderConfig,
  QueryHistory,
  QuotaInfo,
  Role,
  SavedQuery,
  SearchRequest,
  SearchResponse,
  StructuredQuery,
  User,
} from '@/types'

const BASE_URL = '/api/v1'

/** An error response from the server (as opposed to a network failure, which surfaces as a plain Error). */
export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

interface ApiEnvelope<T> {
  code: number
  message: string
  data: T
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = useAuthStore.getState().token
  const headers = new Headers(init?.headers)
  if (!headers.has('Content-Type') && init?.body && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers,
  })

  // Parse first, then decide: reading the body is asynchronous, so the session may have been replaced
  // (e.g. by a password change) between the response headers and the body arriving.
  const json = (await res.json().catch(() => null)) as (ApiEnvelope<T> & { reason?: string }) | null

  // Everything below acts on the *session*, so it only applies if that session is still the one this
  // request was sent with. After a password change the server revokes the old token while background
  // requests may still be in flight; their late 401/403 responses must neither log out nor re-flag the
  // freshly issued replacement session.
  if (useAuthStore.getState().token === token) {
    if (res.status === 401) {
      useAuthStore.getState().logout()
    } else if (res.status === 403 && json?.reason === 'password_change_required') {
      // The server flagged this account while a session was already open: show the forced-change screen.
      const { user, setUser } = useAuthStore.getState()
      if (user && !user.must_change_password) setUser({ ...user, must_change_password: true })
    }
  }
  if (!res.ok || !json || json.code !== 0) {
    throw new ApiError(json?.message || `请求失败 (HTTP ${res.status})`, res.status)
  }
  return json.data
}

async function downloadFile(path: string, fallbackName: string, init?: RequestInit) {
  const token = useAuthStore.getState().token
  const headers = new Headers(init?.headers)
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  const res = await fetch(`${BASE_URL}${path}`, { ...init, headers })
  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as { message?: string } | null
    throw new Error(errJson?.message || '下载失败')
  }
  const disposition = res.headers.get('Content-Disposition') || ''
  const match = disposition.match(/filename="?([^"]+)"?/)
  const filename = match?.[1] || fallbackName
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export const api = {
  // Auth
  login: (username: string, password: string) =>
    request<{ token: string; user: User }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  me: () => request<User>('/auth/me'),
  changePassword: (old_password: string, new_password: string) =>
    request<{ updated: boolean; token: string }>('/auth/password', {
      method: 'POST',
      body: JSON.stringify({ old_password, new_password }),
    }),

  // Personal access tokens
  listAPITokens: () => request<APIToken[]>('/auth/tokens'),
  createAPIToken: (payload: {
    name: string
    password: string
    expires_in_days: number
    allow_live: boolean
  }) =>
    request<{ token: string; info: APIToken }>('/auth/tokens', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  revokeAPIToken: (id: number) =>
    request<{ revoked: boolean }>(`/auth/tokens/${id}`, { method: 'DELETE' }),
  adminListAPITokens: () => request<APIToken[]>('/admin/tokens'),
  adminRevokeAPIToken: (id: number) =>
    request<{ revoked: boolean }>(`/admin/tokens/${id}`, { method: 'DELETE' }),

  // Dashboard & Toolbox
  getDashboardStats: () => request<DashboardStats>('/dashboard/stats'),
  faviconByURL: (url: string) =>
    request<FaviconHashResult>('/toolbox/favicon-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  faviconByFile: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return request<FaviconHashResult>('/toolbox/favicon-upload', {
      method: 'POST',
      body: fd,
    })
  },

  // Providers
  listProviders: () => request<ProviderConfig[]>('/providers'),
  updateProvider: (
    name: string,
    payload: { base_url?: string; api_key?: string; enabled?: boolean; timeout_sec?: number }
  ) =>
    request<ProviderConfig>(`/providers/${name}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testProvider: (name: string) =>
    request<QuotaInfo>(`/providers/${name}/test`, { method: 'POST' }),
  getQuotas: () => request<QuotaInfo[]>('/providers/quotas'),

  // Search & Batch & Export
  search: (payload: SearchRequest) =>
    request<SearchResponse>('/search', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  batchSearch: (payload: {
    providers: string[]
    targets: string[]
    extra_filter?: string
    page_size?: number
  }) =>
    request<BatchSearchResponse>('/search/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  translateQuery: (sq: StructuredQuery) =>
    request<Record<string, string>>('/search/translate', {
      method: 'POST',
      body: JSON.stringify(sq),
    }),
  getSearchFields: () => request<FieldMappingSpec[]>('/search/fields'),
  getPresets: () => request<PresetQuery[]>('/search/presets'),
  exportAssets: (format: 'xlsx' | 'csv' | 'json' | 'ip_port' | 'urls', assets: Asset[]) =>
    downloadFile('/search/export', `vesperlens-export.${format}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format, assets }),
    }),

  // Async Export Tasks
  listExportTasks: () => request<ExportTask[]>('/export-tasks'),
  createExportTask: (payload: {
    provider?: string
    providers?: string[]
    query?: string
    provider_queries?: Record<string, string>
    structured?: StructuredQuery
    sub_type?: string
    format: 'xlsx' | 'csv' | 'json' | 'ip_port' | 'urls'
    target_count?: number
    export_all?: boolean
    cache_only?: boolean
    force_live?: boolean
  }) =>
    request<ExportTask>('/export-tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  retryExportTask: (id: number) => request<ExportTask>(`/export-tasks/${id}/retry`, { method: 'POST' }),
  downloadExportTask: (id: number, fallbackName: string) =>
    downloadFile(`/export-tasks/${id}/download`, fallbackName),

  // Projects & Asset Ledger
  listProjects: () => request<Project[]>('/projects'),
  createProject: (payload: { name: string; description: string }) =>
    request<Project>('/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteProject: (id: number) =>
    request<{ deleted: boolean }>(`/projects/${id}`, { method: 'DELETE' }),
  setProjectArchived: (id: number, archived: boolean) =>
    request<Project>(`/projects/${id}/archive`, {
      method: 'PUT',
      body: JSON.stringify({ archived }),
    }),
  listProjectAssets: (id: number, status?: string, q?: string) => {
    const qs = new URLSearchParams()
    if (status && status !== 'all') qs.set('status', status)
    if (q) qs.set('q', q)
    return request<ProjectAsset[]>(`/projects/${id}/assets?${qs.toString()}`)
  },
  addProjectAssets: (
    projectId: number,
    payload: { assets: Asset[]; tags?: string; status?: string }
  ) =>
    request<{ added: number; skipped: number }>(`/projects/${projectId}/assets`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProjectAsset: (
    projectId: number,
    assetId: number,
    payload: { status?: string; tags?: string; notes?: string }
  ) =>
    request<ProjectAsset>(`/projects/${projectId}/assets/${assetId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteProjectAsset: (projectId: number, assetId: number) =>
    request<{ deleted: boolean }>(`/projects/${projectId}/assets/${assetId}`, {
      method: 'DELETE',
    }),
  exportProjectAssets: (projectId: number, format: 'xlsx' | 'csv' | 'json' | 'ip_port') =>
    downloadFile(`/projects/${projectId}/export?format=${format}`, `project-${projectId}.${format}`),

  // Notification Channels & Scheduled Monitors & Alerts
  listChannels: () => request<NotificationChannel[]>('/channels'),
  createChannel: (payload: {
    name: string
    type: string
    webhook_url: string
    enabled?: boolean
  }) =>
    request<NotificationChannel>('/channels', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateChannel: (
    id: number,
    payload: { name?: string; type?: string; webhook_url?: string; enabled?: boolean }
  ) =>
    request<NotificationChannel>(`/channels/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteChannel: (id: number) =>
    request<{ deleted: boolean }>(`/channels/${id}`, { method: 'DELETE' }),
  testChannel: (id: number) =>
    request<{ sent: boolean }>(`/channels/${id}/test`, { method: 'POST' }),

  listMonitors: () => request<MonitorTask[]>('/monitors'),
  listMonitorAlerts: () => request<MonitorAlert[]>('/monitors/alerts'),
  createMonitor: (payload: {
    name: string
    provider: string
    query: string
    interval_minutes: number
    page_size: number
    channel_id?: number | null
    webhook_url: string
    webhook_type: string
  }) =>
    request<MonitorTask>('/monitors', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateMonitor: (
    id: number,
    payload: { enabled?: boolean; interval_minutes?: number; channel_id?: number | null; webhook_url?: string }
  ) =>
    request<MonitorTask>(`/monitors/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteMonitor: (id: number) =>
    request<{ deleted: boolean }>(`/monitors/${id}`, { method: 'DELETE' }),
  runMonitorNow: (id: number) =>
    request<{ executed: boolean; alert?: MonitorAlert | null }>(`/monitors/${id}/run`, {
      method: 'POST',
    }),

  // History & Saved queries
  listHistory: (limit = 50, scope?: 'mine' | 'all') =>
    request<QueryHistory[]>(`/history?limit=${limit}${scope ? `&scope=${scope}` : ''}`),
  deleteHistory: (id: number) =>
    request<{ deleted: boolean }>(`/history/${id}`, { method: 'DELETE' }),
  listSavedQueries: () => request<SavedQuery[]>('/saved-queries'),
  createSavedQuery: (payload: {
    name: string
    provider: string
    query: string
    tags?: string
    description?: string
    is_shared?: boolean
  }) =>
    request<SavedQuery>('/saved-queries', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteSavedQuery: (id: number) =>
    request<{ deleted: boolean }>(`/saved-queries/${id}`, { method: 'DELETE' }),

  // Users (Admin)
  listUsers: () => request<User[]>('/users'),
  createUser: (payload: {
    username: string
    display_name: string
    email: string
    password: string
    role: Role
    daily_query_limit?: number
  }) =>
    request<User>('/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateUser: (
    id: number,
    payload: {
      display_name?: string
      email?: string
      role?: Role
      active?: boolean
      daily_query_limit?: number
      unlock?: boolean
    }
  ) =>
    request<User>(`/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  resetUserPassword: (id: number, new_password: string) =>
    request<{ reset: boolean }>(`/users/${id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ new_password }),
    }),
  deleteUser: (id: number) =>
    request<{ deleted: boolean }>(`/users/${id}`, { method: 'DELETE' }),

  // Settings & Audit (Admin)
  getSettings: () => request<Record<string, string>>('/settings'),
  updateSettings: (payload: Record<string, string>) =>
    request<Record<string, string>>('/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  clearCache: () => request<{ cleared: number }>('/settings/clear-cache', { method: 'POST' }),
  listAuditLogs: (limit = 100) => request<AuditLog[]>(`/audit-logs?limit=${limit}`),

  // Credit Ledger
  getCreditSummary: (days = 14, username = '') => {
    const qs = new URLSearchParams({ days: String(days) })
    if (username) qs.set('username', username)
    return request<CreditSummary>(`/credits/summary?${qs.toString()}`)
  },
  listCreditLogs: (params: {
    provider?: string
    source_type?: string
    kind?: string
    username?: string
    days?: number
    page?: number
    page_size?: number
  }) => {
    const qs = new URLSearchParams()
    if (params.provider && params.provider !== 'all') qs.set('provider', params.provider)
    if (params.source_type && params.source_type !== 'all') qs.set('source_type', params.source_type)
    if (params.kind && params.kind !== 'all') qs.set('kind', params.kind)
    if (params.username) qs.set('username', params.username)
    if (params.days !== undefined) qs.set('days', String(params.days))
    if (params.page) qs.set('page', String(params.page))
    if (params.page_size) qs.set('page_size', String(params.page_size))
    return request<CreditLogsPage>(`/credits/logs?${qs.toString()}`)
  },

  // Enterprise Intelligence, Equity Relations, ICP Filing & Asset Aggregation
  listEnterprises: (q = '') =>
    request<Enterprise[]>(`/enterprises${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  listEnterprisesPaged: (params: { q?: string; page: number; page_size: number }) => {
    const qs = new URLSearchParams({
      page: String(params.page),
      page_size: String(params.page_size),
    })
    if (params.q) qs.set('q', params.q)
    return request<EnterprisesPage>(`/enterprises?${qs.toString()}`)
  },
  getEnterprise: (id: number) => request<EnterpriseDetail>(`/enterprises/${id}`),
  createEnterprise: (payload: Partial<Enterprise>) =>
    request<Enterprise>('/enterprises', { method: 'POST', body: JSON.stringify(payload) }),
  updateEnterprise: (id: number, payload: Partial<Enterprise>) =>
    request<Enterprise>(`/enterprises/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteEnterprise: (id: number) =>
    request<{ deleted: boolean }>(`/enterprises/${id}`, { method: 'DELETE' }),
  getEquityGraph: (
    id: number,
    depth = 3,
    minRatio = 0,
    direction: 'both' | 'down' | 'up' = 'both'
  ) =>
    request<EquityGraphResponse>(
      `/enterprises/${id}/graph?depth=${depth}&min_ratio=${minRatio}&direction=${direction}`
    ),
  createEnterpriseRelation: (
    parentId: number,
    payload: {
      child_id: number
      relation_type?: string
      holding_ratio?: number
      invest_amount?: string
      notes?: string
    }
  ) =>
    request(`/enterprises/${parentId}/relations`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteEnterpriseRelation: (relId: number) =>
    request<{ deleted: boolean }>(`/enterprises/relations/${relId}`, { method: 'DELETE' }),
  downloadEnterpriseTemplate: () =>
    downloadFile('/enterprises/import-template', 'vesperlens-enterprise-template.xlsx'),
  importEnterprises: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return request<EnterpriseImportResult>('/enterprises/import', {
      method: 'POST',
      body: fd,
    })
  },
  aggregateEnterpriseAssets: (
    enterpriseId: number,
    payload: {
      max_depth?: number
      min_ratio?: number
      providers?: string[]
      include_org?: boolean
      include_icp?: boolean
      force_live?: boolean
      per_chunk_size?: number
    }
  ) =>
    request<EnterpriseAggregateResponse>(`/enterprises/${enterpriseId}/aggregate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listEnterpriseAssets: (enterpriseId: number, q = '') =>
    request<EnterpriseAsset[]>(
      `/enterprises/${enterpriseId}/assets${q ? `?q=${encodeURIComponent(q)}` : ''}`
    ),
  listEnterpriseAssetsPaged: (
    enterpriseId: number,
    params: { q?: string; page: number; page_size: number }
  ) => {
    const qs = new URLSearchParams({
      page: String(params.page),
      page_size: String(params.page_size),
    })
    if (params.q) qs.set('q', params.q)
    return request<EnterpriseAssetsPage>(`/enterprises/${enterpriseId}/assets?${qs.toString()}`)
  },
  exportEnterpriseAssets: (
    enterpriseId: number,
    format: 'xlsx' | 'csv' | 'json' | 'ip_port' | 'urls',
    q = ''
  ) => {
    const qs = new URLSearchParams({ format })
    if (q) qs.set('q', q)
    return downloadFile(
      `/enterprises/${enterpriseId}/assets/export?${qs.toString()}`,
      `enterprise-${enterpriseId}-assets.${format === 'ip_port' || format === 'urls' ? 'txt' : format}`
    )
  },

  // ICP Filing
  listICPRecords: (params?: {
    q?: string
    enterprise_id?: number
    source?: string
    page?: number
    page_size?: number
  }) => {
    const qs = new URLSearchParams()
    if (params?.q) qs.set('q', params.q)
    if (params?.enterprise_id) qs.set('enterprise_id', String(params.enterprise_id))
    if (params?.source && params.source !== 'all') qs.set('source', params.source)
    if (params?.page) qs.set('page', String(params.page))
    if (params?.page_size) qs.set('page_size', String(params.page_size))
    const suffix = qs.toString()
    return request<ICPRecordsPage>(`/icp${suffix ? `?${suffix}` : ''}`)
  },
  createICPRecord: (payload: Partial<ICPRecord>) =>
    request<ICPRecord>('/icp', { method: 'POST', body: JSON.stringify(payload) }),
  deleteICPRecord: (id: number) =>
    request<{ deleted: boolean }>(`/icp/${id}`, { method: 'DELETE' }),
  lookupICP: (payload: {
    keyword: string
    mode: 'cyberspace' | 'api' | 'all'
    providers?: string[]
    force_live?: boolean
  }) =>
    request<ICPLookupResponse>('/icp/lookup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  exportICP: (format: 'xlsx' | 'csv', q = '', source = '', enterpriseId = 0) => {
    const qs = new URLSearchParams({ format })
    if (q) qs.set('q', q)
    if (enterpriseId) qs.set('enterprise_id', String(enterpriseId))
    if (source && source !== 'all') qs.set('source', source)
    return downloadFile(`/icp/export?${qs.toString()}`, `vesperlens-icp.${format}`)
  },

  // LLM Providers
  listLLMVendors: () => request<LLMVendorPreset[]>('/llm/vendors'),
  listLLMProviders: () => request<LLMProvider[]>('/llm/providers'),
  createLLMProvider: (payload: LLMProviderInput) =>
    request<LLMProvider>('/llm/providers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateLLMProvider: (id: number, payload: LLMProviderInput) =>
    request<LLMProvider>(`/llm/providers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteLLMProvider: (id: number) =>
    request<{ deleted: boolean }>(`/llm/providers/${id}`, { method: 'DELETE' }),
  setDefaultLLMProvider: (id: number) =>
    request<LLMProvider>(`/llm/providers/${id}/default`, { method: 'POST' }),
  testLLMProvider: (id: number) =>
    request<LLMTestResult>(`/llm/providers/${id}/test`, { method: 'POST' }),

  // AI Assistant
  listAIConversations: () => request<AIConversation[]>('/ai/conversations'),
  getAIConversation: (id: number) => request<AIConversationDetail>(`/ai/conversations/${id}`),
  deleteAIConversation: (id: number) =>
    request<{ deleted: boolean }>(`/ai/conversations/${id}`, { method: 'DELETE' }),
  aiChat: (payload: AIChatRequest) =>
    request<AIChatResponse>('/ai/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
}
