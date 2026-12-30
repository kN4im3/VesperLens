import { DataBase, Flash, Notification, Search } from '@carbon/icons-react'
import { sevenDays } from '@/components/dashboard/format'
import type { DashboardStats } from '@/types'

/** Four headline numbers. A dash means "not known"; a 0 is a zero the server confirmed. */
export function SummaryStrip({ stats, failed }: { stats?: DashboardStats; failed: boolean }) {
  const s = stats?.summary
  const unknown = failed ? '暂时无法获取' : '加载中…'
  const n = (v: number | undefined) => (v === undefined ? '—' : v.toLocaleString())

  const days = sevenDays(stats?.query_trend ?? [])
  const known = days.filter((d) => d.data)
  const week = known.reduce((sum, d) => sum + d.data!.total, 0)
  const weekText = !known.length
    ? '近 7 日数据缺失'
    : known.length < days.length
      ? `近 7 日至少 ${week.toLocaleString()} 次（数据不全）`
      : `近 7 日 ${week.toLocaleString()} 次`

  const items = [
    { label: '累计查询', Icon: Search, value: n(s?.total_queries), note: s ? weekText : unknown },
    {
      label: '缓存命中率',
      Icon: Flash,
      // With no queries at all there is no rate, although the server reports 0.
      value: s && s.total_queries > 0 ? `${s.cache_hit_rate.toFixed(1)}%` : '—',
      note: !s ? unknown : s.total_queries > 0 ? `缓存命中 ${n(s.cached_queries)} 次` : '还没有查询记录',
    },
    {
      label: '台账资产',
      Icon: DataBase,
      value: n(s?.total_project_assets),
      note: s ? `${n(s.total_projects)} 个项目` : unknown,
    },
    {
      label: '累计告警',
      Icon: Notification,
      value: n(s?.total_alerts),
      note: !s ? unknown : s.active_monitors > 0 ? `${n(s.active_monitors)} 个监控运行中` : '没有运行中的监控',
    },
  ]

  return (
    <dl className="vl-dash-summary">
      {items.map(({ label, Icon, value, note }) => (
        <div key={label} className="vl-dash-stat">
          <dt>
            <span>{label}</span>
            <Icon size={16} aria-hidden="true" />
          </dt>
          {/* the length lets a very long number shrink to its column instead of breaking in two */}
          <dd className="vl-dash-stat-value" style={{ '--chars': value.length } as React.CSSProperties}>
            {value}
          </dd>
          <dd className="vl-dash-support">{note}</dd>
        </div>
      ))}
    </dl>
  )
}
