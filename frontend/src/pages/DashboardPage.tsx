import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  Activity,
  BellRing,
  Database,
  FolderKanban,
  Radar,
  Cpu,
  ArrowRight,
} from 'lucide-react'
import { api } from '@/lib/api'
import { cn, formatDateTime } from '@/lib/utils'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

const statusLabels: Record<string, { label: string; color: string }> = {
  pending: { label: '待核查', color: 'bg-amber-400' },
  critical: { label: '高危', color: 'bg-rose-500' },
  resolved: { label: '已处置', color: 'bg-emerald-400' },
  ignored: { label: '已忽略', color: 'bg-zinc-400' },
}

export function DashboardPage() {
  const navigate = useNavigate()
  const { data: stats } = useQuery({
    queryKey: ['dashboard-stats'],
    queryFn: api.getDashboardStats,
    refetchInterval: 30_000,
  })

  const { data: quotas } = useQuery({
    queryKey: ['provider-quotas'],
    queryFn: api.getQuotas,
  })

  const s = stats?.summary
  const maxTrend = Math.max(...(stats?.query_trend?.map((d) => d.total) ?? [1]), 1)

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold tracking-tight">概览大盘</h1>

      {/* KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title="累计查询"
          value={s?.total_queries ?? 0}
          sub={`缓存命中 ${(s?.cache_hit_rate ?? 0).toFixed(1)}% · ${s?.cached_queries ?? 0} 次`}
          icon={Activity}
        />
        <KpiCard
          title="已启用引擎"
          value={s?.enabled_engines ?? 0}
          sub="Quake · ZoomEye · FOFA"
          icon={Cpu}
        />
        <KpiCard
          title="台账资产"
          value={s?.total_project_assets ?? 0}
          sub={`${s?.total_projects ?? 0} 个项目`}
          icon={FolderKanban}
        />
        <KpiCard
          title="监控 / 告警"
          value={`${s?.active_monitors ?? 0} / ${s?.total_alerts ?? 0}`}
          sub="运行中任务 / 累计告警"
          icon={BellRing}
        />
      </div>

      {/* Charts Row (1:1 symmetric) */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-base">近 7 日查询统计</CardTitle>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-xs bg-primary" /> 实时
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-xs bg-emerald-500/80" /> 缓存
              </span>
            </div>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col justify-end">
            <div className="flex h-52 items-end justify-between gap-3 pt-4">
              {stats?.query_trend?.map((day) => {
                const livePct = Math.round((day.live / maxTrend) * 100)
                const cachePct = Math.round((day.cached / maxTrend) * 100)
                return (
                  <div key={day.date} className="flex flex-1 flex-col items-center gap-2">
                    <div className="text-xs font-medium tabular-nums text-muted-foreground">
                      {day.total}
                    </div>
                    <div className="flex h-36 w-full max-w-10 flex-col justify-end overflow-hidden rounded-t-md bg-muted/45">
                      {day.cached > 0 && (
                        <div
                          className="w-full bg-emerald-500/80 transition-[height] duration-200 ease-out"
                          style={{ height: `${Math.max(cachePct, 6)}%` }}
                          title={`缓存: ${day.cached}`}
                        />
                      )}
                      {day.live > 0 && (
                        <div
                          className="w-full bg-primary transition-[height] duration-200 ease-out"
                          style={{ height: `${Math.max(livePct, 6)}%` }}
                          title={`实时: ${day.live}`}
                        />
                      )}
                    </div>
                    <div className="text-xs tabular-nums text-muted-foreground">{day.date}</div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>

        <Card className="flex flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">分布统计</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col justify-between space-y-5 pt-2">
            <div className="space-y-3">
              <div className="text-xs font-medium text-muted-foreground">引擎调用</div>
              {stats?.engine_breakdown && stats.engine_breakdown.length > 0 ? (
                stats.engine_breakdown.map((item) => {
                  const total = stats.engine_breakdown.reduce((acc, x) => acc + x.value, 0) || 1
                  const pct = Math.round((item.value / total) * 100)
                  return (
                    <div key={item.name} className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="font-medium">{item.name}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {item.value} 次 ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  )
                })
              ) : (
                <div className="text-xs text-muted-foreground">暂无记录</div>
              )}
            </div>

            <div className="space-y-2.5 border-t pt-4">
              <div className="text-xs font-medium text-muted-foreground">资产状态</div>
              {stats?.asset_status && stats.asset_status.length > 0 ? (
                <div className="grid grid-cols-2 gap-2">
                  {stats.asset_status.map((st) => {
                    const meta = statusLabels[st.name] || { label: st.name, color: 'bg-primary' }
                    return (
                      <div
                        key={st.name}
                        className="flex items-center justify-between rounded-lg bg-muted/45 px-3 py-2 text-xs"
                      >
                        <span className="flex items-center gap-2">
                          <span className={`h-2 w-2 rounded-full ${meta.color}`} />
                          {meta.label}
                        </span>
                        <span className="font-semibold tabular-nums">{st.value}</span>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="text-xs text-muted-foreground">暂无资产</div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Bottom Row: Quotas + Recent Alerts (flat hairline dividers, no card-in-card borders) */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-base">引擎配额</CardTitle>
            <Button variant="ghost" size="sm" className="text-xs" onClick={() => navigate('/providers')}>
              配置 <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="divide-y divide-border/70">
            {quotas?.map((q) => (
              <div key={q.provider} className="flex items-center justify-between py-3 first:pt-1 last:pb-0 text-sm">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                      !q.enabled ? 'bg-amber-500/15 text-amber-500' : 'bg-muted/60 text-primary'
                    )}
                  >
                    <Radar className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{q.display_name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {!q.enabled ? '该引擎已关闭，暂不参与查询' : q.message}
                    </div>
                  </div>
                </div>
                <div className="ml-3 shrink-0 text-right">
                  {!q.enabled ? (
                    <Badge variant="warning">已关闭</Badge>
                  ) : q.connected ? (
                    <>
                      <div className="text-sm font-semibold tabular-nums text-primary">
                        {q.remaining_credits.toLocaleString()}
                      </div>
                      <div className="text-xs text-muted-foreground">{q.plan || '已连接'}</div>
                    </>
                  ) : (
                    <Badge variant="outline">{q.configured ? '异常' : '未配置'}</Badge>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-base">最新告警</CardTitle>
            <Button variant="ghost" size="sm" className="text-xs" onClick={() => navigate('/monitors')}>
              全部 <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="divide-y divide-border/70">
            {stats?.recent_alerts && stats.recent_alerts.length > 0 ? (
              stats.recent_alerts.map((al) => (
                <div key={al.id} className="flex items-center justify-between py-3 first:pt-1 last:pb-0 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-medium text-sm">
                      <Badge variant="destructive" className="tabular-nums">+{al.new_count}</Badge>
                      <span className="truncate">{al.monitor_name}</span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                      {al.query}
                    </div>
                  </div>
                  <div className="ml-3 shrink-0 text-right tabular-nums text-xs text-muted-foreground">
                    {formatDateTime(al.created_at)}
                  </div>
                </div>
              ))
            ) : (
              <div className="flex flex-col items-center justify-center py-10 text-center text-xs text-muted-foreground">
                <Database className="mb-2 h-6 w-6 opacity-40" />
                暂无告警记录
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function KpiCard({
  title,
  value,
  sub,
  icon: Icon,
}: {
  title: string
  value: string | number
  sub: string
  icon: typeof Activity
}) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">{title}</span>
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Icon className="h-4 w-4" />
          </div>
        </div>
        <div className="mt-2.5 text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
        <div className="mt-1 truncate text-xs tabular-nums text-muted-foreground">{sub}</div>
      </CardContent>
    </Card>
  )
}
