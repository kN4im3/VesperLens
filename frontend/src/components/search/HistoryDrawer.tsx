import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { describeQuery } from '@/lib/queryParser'
import { Bookmark, RecentlyViewed } from '@carbon/icons-react'
import { EmptyState } from '@/components/common/EmptyState'
import { SidePanel } from '@/components/common/SidePanel'

/** Saved and recent queries, one click away from the workspace. */
export function HistoryDrawer({
  open,
  onClose,
  onRun,
}: {
  open: boolean
  onClose: () => void
  onRun: (query: string, provider: string) => void
}) {
  const { data: saved } = useQuery({ queryKey: ['saved-queries'], queryFn: api.listSavedQueries, enabled: open })
  const { data: history } = useQuery({
    queryKey: ['query-history'],
    queryFn: () => api.listHistory(80),
    enabled: open,
  })

  const row = (key: string, title: string, sub: string, query: string, provider: string) => (
    <li key={key} className="vl-row">
      <button
        type="button"
        className="vl-list-button w-full"
        onClick={() => {
          onClose()
          onRun(query, provider)
        }}
      >
        <span className="block truncate">{title}</span>
        <span className="vl-support block truncate">{sub}</span>
      </button>
    </li>
  )

  return (
    <SidePanel open={open} onClose={onClose} title="历史与收藏" label="测绘" className="vl-query-surface">
      <div className="flex flex-col gap-6">
        <section>
          <h3 className="vl-heading">收藏语法</h3>
          {!saved || saved.length === 0 ? (
            <EmptyState icon={Bookmark} title="暂无收藏语法">
              查询后点「收藏查询」，常用语法会列在这里
            </EmptyState>
          ) : (
            <ul className="m-0 list-none p-0">
              {saved.map((q) => row(`s${q.id}`, q.name, describeQuery(q.query), q.query, q.provider))}
            </ul>
          )}
          <Link to="/records/saved" className="cds--link">
            管理收藏
          </Link>
        </section>
        <section>
          <h3 className="vl-heading">最近查询</h3>
          {!history || history.length === 0 ? (
            <EmptyState icon={RecentlyViewed} title="暂无查询历史">
              发起过的查询会按时间列在这里
            </EmptyState>
          ) : (
            <ul className="m-0 list-none p-0">
              {history
                .slice(0, 20)
                .map((h) =>
                  row(
                    `h${h.id}`,
                    describeQuery(h.query),
                    `${h.providers} · ${formatDateTime(h.created_at)}`,
                    h.query,
                    h.providers
                  )
                )}
            </ul>
          )}
          <Link to="/records/history" className="cds--link">
            全部历史
          </Link>
        </section>
      </div>
    </SidePanel>
  )
}
