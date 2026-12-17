import { useAuthStore } from '@/store/authStore'
import type {
  Asset,
  AuditLog,
  BatchSearchResponse,
  DashboardStats,
  ExportTask,
  FaviconHashResult,
  FieldMappingSpec,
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

  if (res.status === 401) {
    useAuthStore.getState().logout()
  }

  const json = (await res.json().catch(() => null)) as ApiEnvelope<T> | null
  if (!res.ok || !json || json.code !== 0) {
    throw new Error(json?.message || `请求失败 (HTTP ${res.status})`)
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
    request<{ updated: boolean }>('/auth/password', {
      method: 'POST',
      body: JSON.stringify({ old_password, new_password }),
    }),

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
    downloadFile('/search/export', `cyberlens-export.${format}`, {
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
  }) =>
    request<ExportTask>('/export-tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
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
}
