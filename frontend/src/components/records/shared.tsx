import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, CodeSnippet, Search, Tag } from '@carbon/react'
import { ArrowRight, SearchLocate } from '@carbon/icons-react'
import type { ComponentType } from 'react'
import { EmptyState } from '@/components/common/EmptyState'
import { QueryBody } from '@/components/common/LoadStates'
import { ProviderTag } from '@/components/common/ProviderTag'
import { SidePanel } from '@/components/common/SidePanel'
import { describeQuery } from '@/lib/queryParser'

const OTHER_ENGINES: Record<string, string> = { aggregate: '多引擎聚合' }

/** The engines of a record, which may be several, comma-separated. */
export function Engines({ providers }: { providers: string }) {
  return (
    <span className="vl-tags">
      {providers
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => (
          <ProviderTag key={p} provider={p} label={OTHER_ENGINES[p]} />
        ))}
    </span>
  )
}

/** A query kept to two lines; it opens the record's details. */
export function QueryLink({ query, onOpen }: { query: string; onOpen: () => void }) {
  const text = describeQuery(query)
  return (
    <button type="button" className="vl-cell-link vl-cell-query vl-clamp" title={text} onClick={onOpen}>
      {text}
    </button>
  )
}

export function useRerun() {
  const navigate = useNavigate()
  return (query: string, provider: string) => navigate('/', { state: { query, provider } })
}

export function matches(filter: string, ...values: (string | undefined)[]): boolean {
  const term = filter.trim().toLowerCase()
  return !term || values.some((v) => v?.toLowerCase().includes(term))
}

/**
 * A list of records: a search over what was read, then the rows. Nothing to search while there is
 * nothing at all, and a search that finds nothing says so rather than looking empty.
 */
export function ListPanel<T>({
  query,
  match,
  failed,
  limit,
  empty,
  children,
}: {
  query: { data?: T[]; error: unknown; refetch: () => unknown }
  match: (row: T, filter: string) => boolean
  failed: string
  /** how many the server returns at most */
  limit?: number
  empty: { icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>; title: string; hint: string }
  children: (rows: T[]) => ReactNode
}) {
  const navigate = useNavigate()
  const [filter, setFilter] = useState('')
  const total = query.data?.length ?? 0
  const shown = query.data?.filter((row) => match(row, filter)) ?? []
  const atLimit = limit !== undefined && total >= limit

  return (
    <section id="record-list" tabIndex={-1} className="vl-panel">
      {total > 0 && (
        <div className="vl-toolbar">
          <div className="vl-toolbar-search">
            <Search
              id="records-filter"
              size="md"
              labelText="筛选记录"
              closeButtonLabelText="清空筛选"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="按查询语句、名称或操作人筛选"
            />
          </div>
          <p className="vl-support" role="status">
            {filter.trim() ? `匹配 ${shown.length} 条 · ` : ''}
            {atLimit ? `仅显示最近 ${limit} 条` : `共 ${total} 条`}
          </p>
        </div>
      )}
      <QueryBody
        query={query}
        failed={failed}
        empty={
          <EmptyState
            icon={empty.icon}
            title={empty.title}
            action={
              <Button kind="tertiary" size="sm" renderIcon={ArrowRight} onClick={() => navigate('/')}>
                前往测绘
              </Button>
            }
          >
            {empty.hint}
          </EmptyState>
        }
      >
        {() =>
          shown.length ? (
            children(shown)
          ) : (
            <EmptyState
              icon={SearchLocate}
              title="未找到匹配的记录"
              action={
                <Button kind="tertiary" size="sm" onClick={() => setFilter('')}>
                  清除筛选
                </Button>
              }
            >
              {atLimit ? `只在最近 ${limit} 条记录中查找。` : undefined}
            </EmptyState>
          )
        }
      </QueryBody>
    </section>
  )
}

export interface Fact {
  label: string
  value: ReactNode
}

/** Everything about one record, with the query in full. */
export function RecordDetail({
  open,
  onClose,
  title,
  query,
  facts,
  error,
  actions,
}: {
  open: boolean
  onClose: () => void
  title: string
  query: string
  facts: Fact[]
  error?: string
  actions?: ReactNode
}) {
  // the last record stays in the drawer while it slides away
  const [last, setLast] = useState({ title, query, facts, error, actions })
  if (open && (last.query !== query || last.title !== title)) setLast({ title, query, facts, error, actions })
  const shown = open ? { title, query, facts, error, actions } : last

  return (
    <SidePanel
      open={open}
      onClose={onClose}
      title={shown.title}
      className="vl-console-surface"
      initialFocus="[data-autofocus]"
    >
      <div className="vl-detail">
        <div>
          <span className="vl-stat-label">查询语法</span>
          <CodeSnippet type="multi" wrapText feedback="已复制" copyButtonDescription="复制查询语法" minCollapsedNumberOfRows={1}>
            {describeQuery(shown.query)}
          </CodeSnippet>
        </div>
        {shown.error && (
          <div>
            <span className="vl-stat-label">错误信息</span>
            <p className="m-0 text-error break-words">{shown.error}</p>
          </div>
        )}
        <dl className="vl-facts">
          {shown.facts.map((f) => (
            <div key={f.label}>
              <dt className="vl-stat-label">{f.label}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
        <div className="vl-actions">
          {shown.actions}
          <Button kind="ghost" size="md" data-autofocus onClick={onClose}>
            关闭
          </Button>
        </div>
      </div>
    </SidePanel>
  )
}

export const CacheTag = () => (
  <Tag type="green" size="sm">
    缓存
  </Tag>
)
