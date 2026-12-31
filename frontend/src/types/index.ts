export type Role = 'admin' | 'analyst' | 'viewer'

export interface User {
  id: number
  username: string
  display_name: string
  email: string
  role: Role
  active: boolean
  daily_query_limit: number
  last_login_at?: string | null
  /** Set while the account is temporarily locked after repeated failed logins. */
  locked_until?: string | null
  /** The user must choose a new password before anything else is usable. */
  must_change_password?: boolean
  created_at: string
  updated_at: string
}

export interface ProviderConfig {
  id: number
  name: string
  display_name: string
  base_url: string
  api_key_masked: string
  has_key: boolean
  key_count: number
  enabled: boolean
  timeout_sec: number
  description: string
  updated_at: string
}

export interface QuotaInfo {
  provider: string
  display_name: string
  enabled: boolean
  configured: boolean
  connected: boolean
  username?: string
  plan?: string
  remaining_credits: number
  monthly_credits: number
  persistent_credits: number
  expire_date?: string
  message?: string
  checked_at: string
}

export interface Asset {
  id: string
  ip: string
  port: number
  transport: string
  domain: string
  host: string
  url: string
  service: string
  protocol: string
  title: string
  status_code: number
  product: string
  version: string
  os: string
  components?: string[]
  banner: string
  headers: string
  ssl: string
  icp: string
  country: string
  province: string
  city: string
  isp: string
  asn: string
  org: string
  updated_at: string
  sources: string[]
  raw_data?: Record<string, unknown>
}

export interface FacetBucket {
  key: string
  count: number
}

export interface Facets {
  countries?: FacetBucket[]
  ports?: FacetBucket[]
  services?: FacetBucket[]
  products?: FacetBucket[]
}

export interface StructuredQuery {
  ip?: string
  domain?: string
  port?: string
  title?: string
  service?: string
  component?: string
  country?: string
  city?: string
  asn?: string
  org?: string
  raw_query?: string
}

export interface SearchRequest {
  mode: 'single' | 'aggregate'
  providers: string[]
  query: string
  provider_queries?: Record<string, string>
  structured?: StructuredQuery
  page: number
  page_size: number
  force_live: boolean
  sub_type?: string
  quake_latest?: boolean
}

export interface ProviderSummary {
  provider: string
  query_used: string
  total: number
  duration_ms: number
  error?: string
  from_cache?: boolean
  cached_at?: string | null
  cached_count?: number
  fetched_new?: number
}

export interface SearchResponse {
  mode: string
  providers: string[]
  total: number
  max_provider_total?: number
  page: number
  page_size: number
  browsable_limit?: number
  from_cache: boolean
  cached_at?: string | null
  cached_count?: number
  duration_ms: number
  assets: Asset[]
  facets: Facets
  provider_summary: ProviderSummary[]
  warnings?: string[]
}

export interface BatchChunkReport {
  provider: string
  chunk_index: number
  query_used: string
  hit_count: number
  error?: string
}

export interface BatchSearchResponse {
  total_targets: number
  total_assets: number
  duration_ms: number
  assets: Asset[]
  facets: Facets
  chunks: BatchChunkReport[]
  warnings?: string[]
}

export interface PresetQuery {
  name: string
  category: string
  description: string
  quake_query: string
  zoomeye_query: string
  fofa_query: string
  structured?: StructuredQuery
}

export interface QueryHistory {
  id: number
  user_id: number
  username: string
  mode: string
  providers: string
  query: string
  page: number
  page_size: number
  total: number
  result_count: number
  from_cache: boolean
  duration_ms: number
  status: string
  error_msg?: string
  created_at: string
}

export interface SavedQuery {
  id: number
  user_id: number
  username: string
  name: string
  provider: string
  query: string
  tags: string
  description: string
  is_shared: boolean
  created_at: string
  updated_at: string
}

export interface ExportTask {
  id: number
  user_id: number
  username: string
  provider: string
  query: string
  format: string
  target_count: number
  fetched_count: number
  cached_count?: number
  estimated_cost: number
  actual_cost?: number
  status: 'pending' | 'running' | 'completed' | 'failed'
  file_name: string
  error_msg?: string
  created_at: string
  finished_at?: string | null
  /** The server kept the original request, so it can submit it again. */
  retryable?: boolean
}

export interface Project {
  id: number
  name: string
  description: string
  owner_id: number
  owner_name: string
  archived: boolean
  asset_count: number
  created_at: string
  updated_at: string
}

export interface ProjectAsset {
  id: number
  project_id: number
  asset_key: string
  ip: string
  port: number
  domain: string
  url: string
  title: string
  service: string
  product: string
  country: string
  city: string
  sources: string
  status: 'pending' | 'critical' | 'resolved' | 'ignored'
  tags: string
  notes: string
  added_by: string
  created_at: string
  updated_at: string
}

export interface MonitorTask {
  id: number
  user_id: number
  username: string
  name: string
  provider: string
  query: string
  interval_minutes: number
  page_size: number
  channel_id?: number | null
  webhook_url: string
  webhook_type: 'generic' | 'feishu' | 'dingtalk' | 'wecom'
  enabled: boolean
  last_run_at?: string | null
  next_run_at?: string | null
  last_total: number
  last_status: string
  last_error?: string
  created_at: string
}

export interface NotificationChannel {
  id: number
  name: string
  type: 'generic' | 'feishu' | 'dingtalk' | 'wecom'
  webhook_url: string
  enabled: boolean
  created_by: string
  created_at: string
  updated_at: string
}

export interface AssetFieldChange {
  field: string
  label: string
  before: string
  after: string
}

export interface AssetChangeRecord {
  asset_key: string
  ip: string
  port: number
  domain?: string
  changes: AssetFieldChange[]
}

export interface FieldMappingSpec {
  name: string
  label: string
  type: string
  aliases?: string[]
  example?: string
  platforms: Record<string, string>
}

export interface MonitorAlert {
  id: number
  monitor_task_id: number
  monitor_name: string
  provider: string
  query: string
  new_count: number
  changed_count: number
  total_count: number
  new_assets_json: string
  changes_json?: string
  notified: boolean
  notify_error?: string
  created_at: string
}

export interface FaviconHashResult {
  source_url?: string
  size_bytes: number
  mmh3: number
  md5: string
  fofa_query: string
  quake_query: string
  zoomeye_query: string
  shodan_query: string
}

export interface DashboardStats {
  summary: {
    total_queries: number
    cached_queries: number
    cache_hit_rate: number
    total_projects: number
    total_project_assets: number
    active_monitors: number
    total_alerts: number
    enabled_engines: number
  }
  query_trend: { date: string; total: number; cached: number; live: number }[]
  engine_breakdown: { name: string; value: number }[]
  asset_status: { name: string; value: number }[]
  recent_alerts: MonitorAlert[]
}

export interface AuditLog {
  id: number
  user_id: number
  username: string
  action: string
  target: string
  detail: string
  ip: string
  created_at: string
}

export interface CreditLog {
  id: number
  user_id: number
  username: string
  source_type: 'search' | 'batch' | 'export' | 'monitor' | 'enterprise' | string
  provider: string
  query: string
  fetched_rows: number
  cached_rows: number
  estimated_credits: number
  key_label: string
  from_cache: boolean
  created_at: string
}

export interface CreditSummary {
  today_credits: number
  month_credits: number
  total_credits: number
  today_saved_credits: number
  total_saved_credits: number
  by_provider: { provider: string; credits: number; saved_credits: number; requests: number }[]
  by_source: { source_type: string; credits: number; saved_credits: number; requests: number }[]
  daily_trend: { date: string; credits: number; saved_credits: number }[]
}

export interface CreditLogsPage {
  items: CreditLog[]
  total: number
  page: number
  page_size: number
}

export interface Enterprise {
  id: number
  name: string
  credit_code: string
  legal_person: string
  reg_capital: string
  status: string
  industry: string
  region: string
  website: string
  tags: string
  notes: string
  source: string
  created_by: string
  parent_count?: number
  subsidiary_count: number
  icp_count: number
  asset_count: number
  created_at: string
  updated_at: string
}

export interface EnterpriseRelationBrief {
  id: number
  parent_id: number
  parent_name: string
  child_id: number
  child_name: string
  relation_type: 'investment' | 'branch' | 'affiliate' | string
  holding_ratio: number
  invest_amount: string
  notes: string
}

/** A relation about to be removed, named so the person can tell which one. */
export interface RelationRef {
  id: number
  parent: string
  child: string
}

export interface ICPRecord {
  id: number
  enterprise_id?: number | null
  company_name: string
  domain: string
  main_license: string
  service_license: string
  site_name: string
  company_type: string
  audit_time: string
  source: string
  created_by: string
  created_at: string
  updated_at: string
}

export interface ICPRecordsPage {
  items: ICPRecord[]
  total: number
  page: number
  page_size: number
}

export interface EnterpriseDetail {
  enterprise: Enterprise
  relations: EnterpriseRelationBrief[]
  icp_records: ICPRecord[]
  asset_count: number
}

export interface EquityGraphNode {
  id: number
  name: string
  credit_code: string
  legal_person?: string
  reg_capital?: string
  status: string
  region: string
  depth: number
  parent_count?: number
  subsidiary_count?: number
  icp_count: number
  asset_count: number
}

export interface EquityGraphEdge {
  id: number
  parent_id: number
  child_id: number
  relation_type: string
  holding_ratio: number
  invest_amount: string
}

export interface EquityGraphResponse {
  root_id: number
  nodes: EquityGraphNode[]
  edges: EquityGraphEdge[]
}

export interface ICPLookupEngineReport {
  provider: string
  query_used: string
  raw_hits: number
  extracted: number
  from_cache: boolean
  error?: string
}

export interface ICPLookupResponse {
  keyword: string
  mode: string
  inserted: number
  updated: number
  total: number
  records: ICPRecord[]
  engine_reports?: ICPLookupEngineReport[]
  warnings?: string[]
}

export interface EnterpriseAsset {
  id: number
  enterprise_id: number
  asset_key: string
  matched_via: string
  ip: string
  port: number
  domain: string
  url: string
  title: string
  service: string
  product: string
  icp: string
  org: string
  country: string
  city: string
  sources: string
  created_at: string
  updated_at: string
}

export interface EnterpriseAggregateResponse {
  enterprise_id: number
  enterprise_name: string
  company_count: number
  domain_count: number
  icp_count: number
  total_assets: number
  cached_hits: number
  warnings?: string[]
  assets: EnterpriseAsset[]
  facets: Facets
}

export interface EnterprisesPage {
  items: Enterprise[]
  total: number
  page: number
  page_size: number
}

export interface EnterpriseAssetsPage {
  items: EnterpriseAsset[]
  total: number
  page: number
  page_size: number
}

export interface EnterpriseImportResult {
  enterprises_created: number
  relations_created: number
  icp_created: number
  skipped: number
  sheets_processed: string[]
}

export interface LLMVendorPreset {
  vendor: string
  display_name: string
  protocol: 'openai' | 'anthropic' | string
  default_base_url: string
  suggested_models: string[]
  requires_key: boolean
  description: string
  is_local: boolean
}

export interface LLMProvider {
  id: number
  name: string
  vendor: string
  protocol: 'openai' | 'anthropic' | string
  base_url: string
  api_key_masked: string
  has_key: boolean
  model: string
  temperature: number
  max_tokens: number
  timeout_sec: number
  enabled: boolean
  is_default: boolean
  description: string
  created_at: string
  updated_at: string
}

export interface LLMProviderInput {
  name: string
  vendor: string
  protocol: 'openai' | 'anthropic' | string
  base_url: string
  api_key?: string
  model: string
  temperature?: number
  max_tokens?: number
  timeout_sec?: number
  enabled?: boolean
  is_default?: boolean
  description?: string
}

export interface LLMTestResult {
  connected: boolean
  latency_ms: number
  model: string
  reply?: string
  message: string
}

export interface AIConversation {
  id: number
  user_id: number
  title: string
  llm_provider_id?: number | null
  mode: 'agent' | 'syntax' | string
  created_at: string
  updated_at: string
}

export interface AIToolTrace {
  name: string
  label: string
  summary: string
  status: 'ok' | 'error' | 'fallback' | string
  from_cache?: boolean
  count?: number
  duration_ms?: number
}

export interface AIMessage {
  id: number
  conversation_id: number
  role: 'user' | 'assistant' | string
  content: string
  tool_calls?: AIToolTrace[]
  structured_query?: StructuredQuery
  assets_preview?: Asset[]
  provider_name?: string
  model_used?: string
  created_at: string
}

export interface AIConversationDetail {
  conversation: AIConversation
  messages: AIMessage[]
}

export interface AIChatRequest {
  conversation_id?: number
  llm_provider_id?: number
  mode: 'agent' | 'syntax'
  message: string
  providers?: string[]
}

export interface AIChatResponse {
  conversation: AIConversation
  user_message: AIMessage
  assistant_message: AIMessage
}

/** A personal access token (the secret itself is only ever returned once, at creation). */
export interface APIToken {
  id: number
  user_id: number
  /** Only present in the administrator listing. */
  username?: string
  name: string
  /** Leading characters of the token, to tell tokens apart. */
  prefix: string
  /** false = every search/export made with this token is served from the local cache only. */
  allow_live: boolean
  expires_at: string
  last_used_at?: string | null
  last_used_ip?: string
  revoked_at?: string | null
  created_at: string
}
