import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Button, ProgressBar, Tag, Tile } from '@carbon/react'
import { ArrowRight } from '@carbon/icons-react'
import { api } from '@/lib/api'
import { cn, formatDateTime } from '@/lib/utils'
import { PageHeader } from '@/components/common/PageHeader'

const statusLabels: Record<string, { label: string; dot: string }> = {
  pending: { label: '待核查', dot: 'vl-dot--warning' },
  critical: { label: '高危', dot: 'vl-dot--error' },
  resolved: { label: '已处置', dot: 'vl-dot--success' },
  ignored: { label: '已忽略', dot: '' },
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
    <div className="vl-page">
      <PageHeader title="概览大盘" />

      <div className="vl-stats">
        <Stat
          title="累计查询"
          value={s?.total_queries ?? 0}
          sub={`缓存命中 ${(s?.cache_hit_rate ?? 0).toFixed(1)}% · ${s?.cached_queries ?? 0} 次`}
        />
        <Stat title="已启用引擎" value={s?.enabled_engines ?? 0} sub="Quake · ZoomEye · FOFA" />
        <Stat title="台账资产" value={s?.total_project_assets ?? 0} sub={`${s?.total_projects ?? 0} 个项目`} />
        <Stat
          title="监控 / 告警"
          value={`${s?.active_monitors ?? 0} / ${s?.total_alerts ?? 0}`}
          sub="运行中任务 / 累计告警"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="vl-panel flex flex-col">
          <div className="vl-panel-header">
            <h2 className="vl-heading">近 7 日查询统计</h2>
            <div className="flex items-center gap-4 text-xs text-secondary">
              <span className="flex items-center gap-2">
                <span className="vl-dot vl-series-live" /> 实时
              </span>
              <span className="flex items-center gap-2">
                <span className="vl-dot vl-series-cached" /> 缓存
              </span>
            </div>
          </div>
          <div className="vl-panel-body flex flex-1 items-end justify-between gap-3">
            {stats?.query_trend?.map((day) => {
              const livePct = Math.round((day.live / maxTrend) * 100)
              const cachePct = Math.round((day.cached / maxTrend) * 100)
              return (
                <div key={day.date} className="flex flex-1 flex-col items-center gap-2">
                  <div className="text-xs tabular-nums text-secondary">{day.total}</div>
                  <div className="flex h-36 w-full max-w-10 flex-col justify-end">
                    {day.cached > 0 && (
                      <div
                        className="vl-series-cached w-full"
                        style={{ height: `${Math.max(cachePct, 6)}%` }}
                        title={`缓存: ${day.cached}`}
                      />
                    )}
                    {day.live > 0 && (
                      <div
                        className="vl-series-live w-full"
                        style={{ height: `${Math.max(livePct, 6)}%` }}
                        title={`实时: ${day.live}`}
                      />
                    )}
                  </div>
                  <div className="text-xs tabular-nums text-helper">{day.date}</div>
                </div>
              )
            })}
          </div>
        </section>

        <section className="vl-panel">
          <div className="vl-panel-header">
            <h2 className="vl-heading">分布统计</h2>
          </div>
          <div className="vl-panel-body flex flex-col gap-4">
            <div className="text-xs text-secondary">引擎调用</div>
            {stats?.engine_breakdown && stats.engine_breakdown.length > 0 ? (
              stats.engine_breakdown.map((item) => {
                const total = stats.engine_breakdown.reduce((acc, x) => acc + x.value, 0) || 1
                const pct = Math.round((item.value / total) * 100)
                return (
                  <ProgressBar
                    key={item.name}
                    label={item.name}
                    helperText={`${item.value} 次 (${pct}%)`}
                    value={pct}
                  />
                )
              })
            ) : (
              <div className="text-xs text-helper">暂无记录</div>
            )}

            <div className="text-xs text-secondary">资产状态</div>
            {stats?.asset_status && stats.asset_status.length > 0 ? (
              <div className="grid grid-cols-2 gap-2">
                {stats.asset_status.map((st) => {
                  const meta = statusLabels[st.name] || { label: st.name, dot: 'vl-dot--info' }
                  return (
                    <div key={st.name} className="flex items-center justify-between py-1 text-xs">
                      <span className="flex items-center gap-2">
                        <span className={cn('vl-dot', meta.dot)} />
                        {meta.label}
                      </span>
                      <span className="tabular-nums">{st.value}</span>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="text-xs text-helper">暂无资产</div>
            )}
          </div>
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="vl-panel">
          <div className="vl-panel-header">
            <h2 className="vl-heading">引擎配额</h2>
            <Button kind="ghost" size="sm" renderIcon={ArrowRight} onClick={() => navigate('/providers')}>
              配置
            </Button>
          </div>
          <div className="vl-panel-body flex flex-col gap-4">
            {quotas?.map((q) => (
              <div key={q.provider} className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div>{q.display_name}</div>
                  <div className="truncate text-xs text-secondary">
                    {!q.enabled ? '该引擎已关闭，暂不参与查询' : q.message}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  {!q.enabled ? (
                    <Tag type="warm-gray" size="sm">已关闭</Tag>
                  ) : q.connected ? (
                    <>
                      <div className="tabular-nums">{q.remaining_credits.toLocaleString()}</div>
                      <div className="text-xs text-secondary">{q.plan || '已连接'}</div>
                    </>
                  ) : (
                    <Tag type={q.configured ? 'red' : 'gray'} size="sm">{q.configured ? '异常' : '未配置'}</Tag>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="vl-panel">
          <div className="vl-panel-header">
            <h2 className="vl-heading">最新告警</h2>
            <Button kind="ghost" size="sm" renderIcon={ArrowRight} onClick={() => navigate('/monitors')}>
              全部
            </Button>
          </div>
          <div className="vl-panel-body flex flex-col gap-4">
            {stats?.recent_alerts && stats.recent_alerts.length > 0 ? (
              stats.recent_alerts.map((al) => (
                <div key={al.id} className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Tag type="red" size="sm" className="tabular-nums">+{al.new_count}</Tag>
                      <span className="truncate">{al.monitor_name}</span>
                    </div>
                    <div className="truncate font-mono text-xs text-secondary">{al.query}</div>
                  </div>
                  <div className="shrink-0 text-xs tabular-nums text-helper">{formatDateTime(al.created_at)}</div>
                </div>
              ))
            ) : (
              <div className="vl-empty">暂无告警记录</div>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

function Stat({ title, value, sub }: { title: string; value: string | number; sub: string }) {
  return (
    <Tile>
      <div className="vl-stat-label">{title}</div>
      <div className="vl-stat-value">{value}</div>
      <div className="mt-1 truncate text-xs text-helper">{sub}</div>
    </Tile>
  )
}
