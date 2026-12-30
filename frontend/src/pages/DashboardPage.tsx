import { useNavigate } from 'react-router-dom'
import { useQueries, useQuery } from '@tanstack/react-query'
import { Button } from '@carbon/react'
import { AlertOverview, type Todo } from '@/components/dashboard/AlertOverview'
import { EngineUsage } from '@/components/dashboard/EngineUsage'
import { QueryTrend } from '@/components/dashboard/QueryTrend'
import { RecentExports } from '@/components/dashboard/RecentExports'
import { SummaryStrip } from '@/components/dashboard/SummaryStrip'
import { api } from '@/lib/api'
import { formatRelativeTime } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'

export function DashboardPage() {
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const canWrite = user?.role === 'admin' || user?.role === 'analyst'

  const stats = useQuery({ queryKey: ['dashboard-stats'], queryFn: api.getDashboardStats, refetchInterval: 30_000 })
  const quotas = useQuery({ queryKey: ['provider-quotas'], queryFn: api.getQuotas })
  const alerts = useQuery({ queryKey: ['monitor-alerts'], queryFn: api.listMonitorAlerts })
  const exportTasks = useQuery({ queryKey: ['export-tasks'], queryFn: api.listExportTasks })
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.listProjects })

  // Pending assets per project, for the ten most recent projects that can still be edited.
  const open = (canWrite ? projects.data?.filter((p) => !p.archived && p.asset_count > 0) : [])?.slice(0, 10) ?? []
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
  for (const a of alerts.data?.slice(0, 5) ?? []) {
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

  const sources = [quotas, alerts, ...(canWrite ? [projects, ...pending] : [])]

  // The server reports whole days, so this is a date; it gives no refresh time to show.
  const through = stats.data?.query_trend.at(-1)?.date

  return (
    <div className="vl-page vl-dash">
      <header className="vl-dash-header">
        <h1 className="vl-dash-h1">工作台</h1>
        {through && <span className="vl-dash-support">数据截至 {through}</span>}
      </header>

      {stats.isError && (
        <div className="vl-dash-notice vl-dash-notice--page" role="alert">
          {stats.data ? '统计数据更新失败，显示的是上次结果' : '统计数据加载失败'}
          <Button kind="ghost" size="sm" onClick={() => void stats.refetch()}>
            重试
          </Button>
        </div>
      )}

      <SummaryStrip stats={stats.data} failed={stats.isError} />

      <div className="vl-dash-split">
        <QueryTrend stats={stats.data} failed={stats.isError} />
        <EngineUsage
          quotas={quotas.data}
          quotasFailed={quotas.isError}
          refreshing={quotas.isFetching}
          refresh={() => quotas.refetch()}
          stats={stats.data}
          statsFailed={stats.isError}
        />
      </div>

      <div className="vl-dash-split">
        <RecentExports tasks={exportTasks.data} failed={exportTasks.isError} retry={() => void exportTasks.refetch()} />
        <AlertOverview
          todos={todos}
          stats={stats.data}
          loading={sources.some((q) => q.isLoading)}
          failed={sources.some((q) => q.isError)}
          retry={() => sources.filter((q) => q.isError).forEach((q) => void q.refetch())}
        />
      </div>
    </div>
  )
}
