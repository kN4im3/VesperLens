import { engineName } from '@/components/common/ProviderTag'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueries, useQuery } from '@tanstack/react-query'
import {
  Accordion,
  AccordionItem,
  Button,
  ContentSwitcher,
  ProgressBar,
  Search,
  Switch,
  Tag,
} from '@carbon/react'
import { Download, Renew, Search as SearchIcon } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime, formatRelativeTime } from '@/lib/utils'
import { describeQuery, hasStructuredValues, parseUnifiedSearchInput } from '@/lib/queryParser'
import { useAuthStore } from '@/store/authStore'
import type { QuotaInfo } from '@/types'

type Kind = 'all' | 'alert' | 'review' | 'export'

interface Todo {
  key: string
  kind: Exclude<Kind, 'all'> | 'engine'
  tag: { label: string; type: 'red' | 'warm-gray' | 'green' | 'blue' }
  title: string
  detail: string
  action: { label: string; run: () => void; icon?: typeof Download }
}

const FILTERS: { id: Kind; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'alert', label: '告警' },
  { id: 'review', label: '核查' },
  { id: 'export', label: '导出' },
]

export function DashboardPage() {
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const canWrite = user?.role === 'admin' || user?.role === 'analyst'
  const [text, setText] = useState('')
  const [filter, setFilter] = useState<Kind>('all')

  const { data: stats } = useQuery({
    queryKey: ['dashboard-stats'],
    queryFn: api.getDashboardStats,
    refetchInterval: 30_000,
  })
  const quotas = useQuery({ queryKey: ['provider-quotas'], queryFn: api.getQuotas })
  const { data: history } = useQuery({ queryKey: ['query-history'], queryFn: () => api.listHistory(80) })
  const { data: alerts } = useQuery({ queryKey: ['monitor-alerts'], queryFn: api.listMonitorAlerts })
  const { data: exportTasks } = useQuery({ queryKey: ['export-tasks'], queryFn: api.listExportTasks })
  const { data: projects } = useQuery({ queryKey: ['projects'], queryFn: api.listProjects })

  // Pending assets per project, for the ten most recent projects that can still be edited.
  const open = (canWrite ? projects?.filter((p) => !p.archived && p.asset_count > 0) : [])?.slice(0, 10) ?? []
  const pending = useQueries({
    queries: open.map((p) => ({
      queryKey: ['project-assets', p.id, 'pending', ''],
      queryFn: () => api.listProjectAssets(p.id, 'pending', ''),
    })),
  })

  const todos: Todo[] = []
  for (const q of quotas.data ?? []) {
    if (q.enabled && q.configured && !q.connected) {
      todos.push({
        key: `engine-${q.provider}`,
        kind: 'engine',
        tag: { label: '引擎', type: 'red' },
        title: `${q.display_name} 连接异常`,
        detail: q.message || '引擎返回异常，请检查 API Key',
        action: { label: '去处理', run: () => navigate('/settings/providers') },
      })
    }
  }
  for (const a of alerts?.slice(0, 5) ?? []) {
    todos.push({
      key: `alert-${a.id}`,
      kind: 'alert',
      tag: { label: '告警', type: 'red' },
      title: `${a.monitor_name}：新增 ${a.new_count}，变更 ${a.changed_count || 0}`,
      detail: `${a.query} · ${formatRelativeTime(a.created_at)}`,
      action: { label: '查看变更', run: () => navigate('/assets/alerts') },
    })
  }
  open.forEach((p, i) => {
    const count = pending[i]?.data?.length ?? 0
    if (count > 0) {
      todos.push({
        key: `review-${p.id}`,
        kind: 'review',
        tag: { label: '核查', type: 'warm-gray' },
        title: `${p.name}：${count >= 500 ? '500+' : count} 个资产待核查`,
        detail: p.description || `共 ${p.asset_count} 条资产`,
        action: { label: '逐条核查', run: () => navigate('/assets', { state: { projectId: p.id, triage: true } }) },
      })
    }
  })
  for (const t of exportTasks?.filter((t) => t.status === 'completed').slice(0, 3) ?? []) {
    todos.push({
      key: `export-${t.id}`,
      kind: 'export',
      tag: { label: '导出', type: 'green' },
      title: t.file_name || `导出任务 #${t.id}`,
      detail: `${t.fetched_count} 条 · ${formatDateTime(t.finished_at ?? t.created_at)}`,
      action: { label: '下载', icon: Download, run: () => void api.downloadExportTask(t.id, t.file_name) },
    })
  }
  const shown = todos.filter((t) => filter === 'all' || t.kind === filter)

  const run = () => {
    const structured = parseUnifiedSearchInput(text)
    if (!hasStructuredValues(structured)) {
      toast.error('请输入检索条件（如域名、IP、标题关键词）')
      return
    }
    navigate('/', { state: { query: JSON.stringify(structured), provider: '' } })
  }

  const recent = history?.filter((h) => h.username === user?.username).slice(0, 3) ?? []
  const trend = stats?.query_trend ?? []
  const maxTrend = Math.max(...trend.map((d) => d.total), 1)
  const summary = stats?.summary

  return (
    <div className="vl-page">
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          run()
        }}
      >
        <h1 className="vl-title">今天要查什么？</h1>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="min-w-0 flex-1">
            <Search
              id="home-search"
              size="lg"
              labelText="检索条件"
              closeButtonLabelText="清空输入"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="域名、IP/网段、标题关键词，或组合条件"
            />
          </div>
          <Button type="submit" size="lg" renderIcon={SearchIcon}>
            开始查询
          </Button>
        </div>
        {recent.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className="text-secondary">继续上次</span>
            {recent.map((h) => (
              <button
                key={h.id}
                type="button"
                className="vl-text-button max-w-xs truncate !text-xs"
                onClick={() => navigate('/', { state: { query: h.query, provider: h.providers } })}
              >
                {describeQuery(h.query)}
              </button>
            ))}
          </div>
        )}
      </form>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
        <section className="vl-panel">
          <div className="vl-panel-header">
            <h2 className="vl-heading">待处理</h2>
            <div className="w-80 max-w-full">
              <ContentSwitcher
                size="sm"
                selectedIndex={FILTERS.findIndex((f) => f.id === filter)}
                onChange={({ name }: { name?: string | number }) => setFilter(name as Kind)}
              >
                {FILTERS.map((f) => (
                  <Switch key={f.id} name={f.id} text={f.label} />
                ))}
              </ContentSwitcher>
            </div>
          </div>
          {shown.length === 0 ? (
            <div className="vl-empty">没有待处理的事项</div>
          ) : (
            <ul className="m-0 list-none p-0">
              {shown.map((t) => (
                <li key={t.key} className="vl-row flex flex-wrap items-center gap-3 px-4">
                  <Tag type={t.tag.type} size="sm">{t.tag.label}</Tag>
                  <div className="min-w-0 flex-1 basis-48">
                    <div className="truncate">{t.title}</div>
                    <div className="truncate text-xs text-secondary">{t.detail}</div>
                  </div>
                  <Button kind="ghost" size="sm" renderIcon={t.action.icon} onClick={t.action.run}>
                    {t.action.label}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

          <section className="vl-panel flex-1">
            <div className="vl-panel-header">
              <h2 className="vl-heading">近 7 日查询</h2>
              <div className="flex items-center gap-3 text-xs text-secondary">
                <span className="flex items-center gap-1">
                  <span className="vl-dot vl-series-live" /> 实时
                </span>
                <span className="flex items-center gap-1">
                  <span className="vl-dot vl-series-cached" /> 缓存
                </span>
              </div>
            </div>
            <div className="vl-panel-body flex flex-col gap-4">
              <div className="flex items-end justify-between gap-2">
                {trend.map((day) => (
                  <div key={day.date} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                    <div className="text-xs tabular-nums text-secondary">{day.total}</div>
                    <div className="flex h-20 w-full max-w-6 flex-col justify-end">
                      {day.cached > 0 && (
                        <div
                          className="vl-series-cached w-full"
                          style={{ height: `${Math.max(Math.round((day.cached / maxTrend) * 100), 6)}%` }}
                          title={`缓存: ${day.cached}`}
                        />
                      )}
                      {day.live > 0 && (
                        <div
                          className="vl-series-live w-full"
                          style={{ height: `${Math.max(Math.round((day.live / maxTrend) * 100), 6)}%` }}
                          title={`实时: ${day.live}`}
                        />
                      )}
                    </div>
                    <div className="truncate text-xs tabular-nums text-helper">{day.date}</div>
                  </div>
                ))}
              </div>
              <div className="text-xs text-secondary">
                累计 {summary?.total_queries ?? 0} 次查询，缓存命中 {(summary?.cache_hit_rate ?? 0).toFixed(1)}%（
                {summary?.cached_queries ?? 0} 次未消耗积分）
              </div>
              <div className="text-xs text-secondary">
                台账 {summary?.total_project_assets ?? 0} 条资产 / {summary?.total_projects ?? 0} 个项目 · 监控{' '}
                {summary?.active_monitors ?? 0} 个运行中 · 累计告警 {summary?.total_alerts ?? 0}
              </div>
            </div>
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <section className="vl-panel">
            <div className="vl-panel-header">
              <h2 className="vl-heading">引擎配额</h2>
              <Button
                kind="ghost"
                size="sm"
                renderIcon={Renew}
                disabled={quotas.isFetching}
                onClick={() => quotas.refetch().then(() => toast.success('已刷新平台配额'))}
              >
                {quotas.isFetching ? '刷新中...' : '刷新'}
              </Button>
            </div>
            <Accordion>
              {(quotas.data ?? []).map((q) => (
                <AccordionItem key={q.provider} title={<QuotaTitle q={q} />}>
                  <QuotaDetail q={q} />
                </AccordionItem>
              ))}
            </Accordion>
            <div className="flex flex-wrap justify-between gap-2 p-4 text-xs">
              <Link to="/records/credits" className="cds--link">
                积分流水
              </Link>
              <Link to="/settings/providers" className="cds--link">
                引擎配置
              </Link>
            </div>
          </section>

          <section className="vl-panel flex-1">
            <div className="vl-panel-header">
              <h2 className="vl-heading">引擎查询占比</h2>
            </div>
            <div className="vl-panel-body flex flex-col gap-4">
              {stats?.engine_breakdown?.map((item) => {
                const total = stats.engine_breakdown.reduce((acc, x) => acc + x.value, 0) || 1
                const pct = Math.round((item.value / total) * 100)
                return (
                  <ProgressBar key={item.name} size="small" label={engineName(item.name)} helperText={`${item.value} 次 (${pct}%)`} value={pct} />
                )
              })}
              {!stats?.engine_breakdown?.length && <div className="text-xs text-secondary">暂无查询记录</div>}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

function QuotaTitle({ q }: { q: QuotaInfo }) {
  return (
    <span className="flex items-center justify-between gap-2">
      <span className="truncate">{q.display_name}</span>
      {!q.enabled ? (
        <Tag type="warm-gray" size="sm">已关闭</Tag>
      ) : q.connected ? (
        <span className="tabular-nums">{q.remaining_credits.toLocaleString()}</span>
      ) : (
        <Tag type={q.configured ? 'red' : 'gray'} size="sm">{q.configured ? '异常' : '未配置'}</Tag>
      )}
    </span>
  )
}

function QuotaDetail({ q }: { q: QuotaInfo }) {
  const n = (v: number) => (q.connected ? v.toLocaleString() : '-')
  const rows: [string, string][] = [
    ['平台账号', q.username || '-'],
    ['会员等级', q.plan || '-'],
    ['总可用积分', n(q.remaining_credits)],
    ['到期时间', q.expire_date || '-'],
    ['月度 / 常规', n(q.monthly_credits)],
    ['永久 / 扩展', n(q.persistent_credits)],
  ]
  return (
    <div className="text-xs">
      <dl className="m-0 grid grid-cols-2 gap-2">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-helper">{label}</dt>
            <dd className="m-0 truncate tabular-nums" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 text-secondary">状态：{q.message || '-'}</div>
      <div className="text-helper">更新：{formatDateTime(q.checked_at)}</div>
    </div>
  )
}
