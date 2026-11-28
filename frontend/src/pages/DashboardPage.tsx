import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  Activity,
  BellRing,
  Database,
  FolderKanban,
  Radar,
  Search,
  Cpu,
  ArrowRight,
} from 'lucide-react'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

const statusLabels: Record<string, { label: string; color: string }> = {
  pending: { label: '待核查', color: 'bg-amber-400' },
  critical: { label: '高危暴露', color: 'bg-rose-500' },
  resolved: { label: '已处置', color: 'bg-emerald-400' },
  ignored: { label: '已加白', color: 'bg-zinc-400' },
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">平台概览与测绘态势</h1>
          <p className="text-sm text-muted-foreground">
            实时掌握团队查询活跃度、缓存积分节省率、项目资产台账与自动化监控告警状态。
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate('/batch')}>
            批量目标测绘
          </Button>
          <Button size="sm" onClick={() => navigate('/')}>
            <Search className="h-3.5 w-3.5" /> 进入测绘工作台
          </Button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title="累计测绘查询"
          value={s?.total_queries ?? 0}
          sub={`缓存命中率 ${(s?.cache_hit_rate ?? 0).toFixed(1)}%（节省 ${s?.cached_queries ?? 0} 次实时消耗）`}
          icon={Activity}
        />
        <KpiCard
          title="已启用测绘引擎"
          value={s?.enabled_engines ?? 0}
          sub="支持 Quake v3 · ZoomEye v2 · FOFA v1"
          icon={Cpu}
        />
        <KpiCard
          title="台账入库资产"
          value={s?.total_project_assets ?? 0}
          sub={`分布在 ${s?.total_projects ?? 0} 个专项资产项目中`}
          icon={FolderKanban}
        />
        <KpiCard
          title="活跃监控 / 告警"
          value={`${s?.active_monitors ?? 0} / ${s?.total_alerts ?? 0}`}
          sub="定时资产增量巡检与 Webhook 推送"
          icon={BellRing}
        />
      </div>

      {/* Charts Row */}
      <div className="grid gap-4 lg:grid-cols-3">
        {/* 7-day Query Trend */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">近 7 日团队测绘查询趋势</CardTitle>
            <CardDescription>蓝色为实时拉取，绿色为本地缓存命中（0 积分消耗）</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex h-52 items-end justify-between gap-3 pt-4">
              {stats?.query_trend?.map((day) => {
                const livePct = Math.round((day.live / maxTrend) * 100)
                const cachePct = Math.round((day.cached / maxTrend) * 100)
                return (
                  <div key={day.date} className="flex flex-1 flex-col items-center gap-2">
                    <div className="text-[11px] font-mono text-muted-foreground">{day.total}</div>
                    <div className="flex h-36 w-full max-w-12 flex-col justify-end overflow-hidden rounded-t-md bg-muted/40">
                      {day.cached > 0 && (
                        <div
                          className="w-full bg-emerald-500/80 transition-all"
                          style={{ height: `${Math.max(cachePct, 6)}%` }}
                          title={`缓存命中: ${day.cached}`}
                        />
                      )}
                      {day.live > 0 && (
                        <div
                          className="w-full bg-primary transition-all"
                          style={{ height: `${Math.max(livePct, 6)}%` }}
                          title={`实时查询: ${day.live}`}
                        />
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground">{day.date}</div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>

        {/* Engine & Asset Status Breakdown */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">引擎调用分布 &amp; 台账状态</CardTitle>
            <CardDescription>近 7 日引擎活跃度与资产处置进度</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-muted-foreground">引擎活跃度</div>
              {stats?.engine_breakdown && stats.engine_breakdown.length > 0 ? (
                stats.engine_breakdown.map((item) => {
                  const total = stats.engine_breakdown.reduce((acc, x) => acc + x.value, 0) || 1
                  const pct = Math.round((item.value / total) * 100)
                  return (
                    <div key={item.name} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-mono font-medium">{item.name}</span>
                        <span className="font-mono text-muted-foreground">
                          {item.value} 次 ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  )
                })
              ) : (
                <div className="text-xs text-muted-foreground">暂无近期调用数据</div>
              )}
            </div>

            <div className="space-y-2 border-t pt-4">
              <div className="text-xs font-semibold text-muted-foreground">台账资产处置分布</div>
              {stats?.asset_status && stats.asset_status.length > 0 ? (
                <div className="grid grid-cols-2 gap-2">
                  {stats.asset_status.map((st) => {
                    const meta = statusLabels[st.name] || { label: st.name, color: 'bg-primary' }
                    return (
                      <div key={st.name} className="flex items-center justify-between rounded-lg border bg-muted/20 px-2.5 py-2 text-xs">
                        <span className="flex items-center gap-1.5">
                          <span className={`h-2 w-2 rounded-full ${meta.color}`} />
                          {meta.label}
                        </span>
                        <span className="font-mono font-semibold">{st.value}</span>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="text-xs text-muted-foreground">尚未向项目台账添加资产</div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Bottom Row: Quotas + Recent Alerts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base">测绘平台实时配额</CardTitle>
              <CardDescription>支持多 Key 轮询池聚合额度显示</CardDescription>
            </div>
            <Button variant="ghost" size="sm" className="text-xs" onClick={() => navigate('/providers')}>
              管理引擎 <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {quotas?.map((q) => (
              <div
                key={q.provider}
                className="flex items-center justify-between rounded-lg border bg-muted/20 px-3.5 py-2.5 text-xs"
              >
                <div className="flex items-center gap-2.5">
                  <Radar className="h-4 w-4 text-primary" />
                  <div>
                    <div className="font-semibold">{q.display_name}</div>
                    <div className="text-[11px] text-muted-foreground">{q.message}</div>
                  </div>
                </div>
                <div className="text-right font-mono">
                  {q.connected ? (
                    <>
                      <div className="text-sm font-bold text-primary">
                        {q.remaining_credits.toLocaleString()}
                      </div>
                      <div className="text-[10px] text-muted-foreground">{q.plan || '已连接'}</div>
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
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base">最新资产变更告警</CardTitle>
              <CardDescription>定时巡检发现的新暴露资产通知记录</CardDescription>
            </div>
            <Button variant="ghost" size="sm" className="text-xs" onClick={() => navigate('/monitors')}>
              全部监控 <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {stats?.recent_alerts && stats.recent_alerts.length > 0 ? (
              stats.recent_alerts.map((al) => (
                <div
                  key={al.id}
                  className="flex items-center justify-between rounded-lg border bg-muted/20 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium">
                      <Badge variant="destructive">+{al.new_count} 新资产</Badge>
                      <span className="truncate">{al.monitor_name}</span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                      {al.query}
                    </div>
                  </div>
                  <div className="ml-3 shrink-0 text-right font-mono text-[11px] text-muted-foreground">
                    {formatDateTime(al.created_at)}
                  </div>
                </div>
              ))
            ) : (
              <div className="flex flex-col items-center justify-center py-8 text-center text-xs text-muted-foreground">
                <Database className="mb-2 h-6 w-6 opacity-50" />
                暂无资产变更告警，可前往「监控告警」创建核心域名/IP段定时巡检任务。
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
      <CardContent className="p-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">{title}</span>
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Icon className="h-4 w-4" />
          </div>
        </div>
        <div className="mt-2 font-mono text-2xl font-bold">{value}</div>
        <div className="mt-1 truncate text-[11px] text-muted-foreground">{sub}</div>
      </CardContent>
    </Card>
  )
}
