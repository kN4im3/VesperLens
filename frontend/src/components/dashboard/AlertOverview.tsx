import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, ContentSwitcher, Switch, Tag } from '@carbon/react'
import type { DashboardStats } from '@/types'

export interface Todo {
  key: string
  kind: 'alert' | 'review' | 'engine'
  tag: { label: string; type: 'red' | 'warm-gray' }
  title: string
  detail: string
  action: { label: string; run: () => void }
}

type Filter = 'all' | 'alert' | 'review'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'alert', label: '告警' },
  { id: 'review', label: '核查' },
]

interface Props {
  todos: Todo[]
  stats?: DashboardStats
  /** Some source of pending work has not answered yet. */
  loading: boolean
  /** Some source of pending work failed, so the list may be incomplete. */
  failed: boolean
  retry: () => void
}

export function AlertOverview({ todos, stats, loading, failed, retry }: Props) {
  const [filter, setFilter] = useState<Filter>('all')
  const shown = todos.filter((t) => filter === 'all' || t.kind === filter)
  const summary = stats?.summary

  return (
    <section className="vl-dash-panel" aria-labelledby="dash-alerts">
      <div className="vl-dash-head">
        <h2 id="dash-alerts" className="vl-heading">
          告警概况
        </h2>
        <div className="vl-dash-switch vl-dash-switch--wide">
          <ContentSwitcher
            size="sm"
            selectedIndex={FILTERS.findIndex((f) => f.id === filter)}
            onChange={({ name }: { name?: string | number }) => setFilter(name as Filter)}
          >
            {FILTERS.map((f) => (
              <Switch key={f.id} name={f.id} text={f.label} />
            ))}
          </ContentSwitcher>
        </div>
      </div>

      {failed && (
        <div className="vl-dash-notice" role="status">
          部分待处理数据加载失败
          <Button kind="ghost" size="sm" onClick={retry}>
            重试
          </Button>
        </div>
      )}

      {shown.length > 0 ? (
        <ul className="vl-dash-list">
          {shown.map((t) => (
            <li key={t.key} className="vl-dash-todo">
              <Tag type={t.tag.type} size="sm">
                {t.tag.label}
              </Tag>
              <div className="min-w-0 flex-1 basis-40">
                <div className="break-words">{t.title}</div>
                <div className="vl-dash-support truncate" title={t.detail}>
                  {t.detail}
                </div>
              </div>
              <Button kind="ghost" size="sm" onClick={t.action.run}>
                {t.action.label}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="vl-dash-empty">
          {loading ? (
            '加载中…'
          ) : failed ? (
            '暂时无法确认是否有待处理事项'
          ) : summary && summary.active_monitors === 0 ? (
            // Nothing pending does not mean nothing changed when nothing is being watched.
            <>
              尚未开启监控，资产变更不会产生告警
              <Link to="/assets/monitors" className="cds--link">
                去设置监控
              </Link>
            </>
          ) : (
            '当前没有待处理的事项'
          )}
        </div>
      )}

      <div className="vl-dash-foot">
        <span className="vl-dash-support">
          {summary
            ? `监控 ${summary.active_monitors.toLocaleString()} 个运行中 · 累计告警 ${summary.total_alerts.toLocaleString()}`
            : '监控状态未知'}
        </span>
        <Link to="/assets/alerts" className="cds--link">
          全部告警
        </Link>
      </div>
    </section>
  )
}
