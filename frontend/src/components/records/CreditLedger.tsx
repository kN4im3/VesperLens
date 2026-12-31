import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ContentSwitcher,
  Select,
  SelectItem,
  Switch,
  Tag,
  TextInput,
  Tile,
} from '@carbon/react'
import { api } from '@/lib/api'
import type { CreditLog } from '@/types'
import { cn, formatDateTime } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import { Receipt, SearchLocate } from '@carbon/icons-react'
import { DataList, type Column } from '@/components/common/DataList'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadFailed, Loading } from '@/components/common/LoadStates'
import { PaginationBar } from '@/components/common/PaginationBar'
import { ProviderTag } from '@/components/common/ProviderTag'

const SOURCE_LABELS: Record<string, string> = {
  search: '测绘查询',
  batch: '批量测绘',
  export: '后台导出',
  monitor: '定时监控',
  enterprise: '企业/ICP',
}

const KINDS = [
  { id: 'all', label: '全部' },
  { id: 'billed', label: '实时扣费' },
  { id: 'cached', label: '缓存复用' },
] as const

const PROVIDER_LABELS: Record<string, string> = {
  quake: 'Quake',
  zoomeye: 'ZoomEye',
  fofa: 'FOFA',
}

export function CreditLedger() {
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin'

  const [providerFilter, setProviderFilter] = useState('all')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [kindFilter, setKindFilter] = useState<'all' | 'billed' | 'cached'>('all')
  const [daysFilter, setDaysFilter] = useState(30)
  const [usernameFilter, setUsernameFilter] = useState('')
  const [page, setPage] = useState(1)
  const pageSize = 20

  const summaryQuery = useQuery({
    queryKey: ['credit-summary', daysFilter, usernameFilter],
    queryFn: () => api.getCreditSummary(14, usernameFilter),
  })
  const summary = summaryQuery.data
  // a figure that has not been read is not a zero
  const figure = (value: number | undefined) => (value === undefined ? '—' : value.toLocaleString())

  const logsQuery = useQuery({
    queryKey: ['credit-logs', providerFilter, sourceFilter, kindFilter, daysFilter, usernameFilter, page],
    queryFn: () =>
      api.listCreditLogs({
        provider: providerFilter,
        source_type: sourceFilter,
        kind: kindFilter,
        days: daysFilter,
        username: usernameFilter,
        page,
        page_size: pageSize,
      }),
  })
  const logsPage = logsQuery.data
  const narrowed = providerFilter !== 'all' || sourceFilter !== 'all' || kindFilter !== 'all' || Boolean(usernameFilter)

  const columns: Column<CreditLog>[] = [
    {
      key: 'query',
      header: '查询语法',
      place: 'title',
      cell: (item) => (
        <>
          <div className="vl-cell-query vl-clamp" title={item.query}>
            {item.query || '-'}
          </div>
          <span className="vl-inline">
            <ProviderTag provider={item.provider} label={PROVIDER_LABELS[item.provider]} />
            <Tag type="gray" size="sm">
              {SOURCE_LABELS[item.source_type] || item.source_type}
            </Tag>
          </span>
        </>
      ),
    },
    {
      key: 'cost',
      header: '扣费',
      width: '7rem',
      place: 'labelled',
      cell: (item) =>
        item.estimated_credits > 0 ? (
          <span className="vl-time text-error">-{item.estimated_credits}</span>
        ) : (
          <span className="vl-time text-helper">0</span>
        ),
    },
    {
      key: 'cached',
      header: '缓存复用',
      width: '9rem',
      place: 'labelled',
      cell: (item) =>
        item.cached_rows > 0 ? (
          <Tag type="green" size="sm">
            复用 {item.cached_rows} 条
          </Tag>
        ) : (
          <span className="text-helper">-</span>
        ),
    },
    { key: 'user', header: '操作人', width: '9rem', place: 'labelled', cell: (item) => item.username || 'system' },
    { key: 'key', header: 'Key 标签', width: '8rem', place: 'labelled', cell: (item) => item.key_label || '-' },
    {
      key: 'time',
      header: '时间',
      width: '11rem',
      place: 'labelled',
      cell: (item) => <span className="vl-time">{formatDateTime(item.created_at)}</span>,
    },
  ]

  const maxTrendVal = Math.max(
    1,
    ...(summary?.daily_trend.map((d) => d.credits + d.saved_credits) ?? [1])
  )

  return (
    <div className="vl-credit">
      {summaryQuery.error && !summary && (
        <section className="vl-panel">
          <LoadFailed title="积分汇总读取失败" error={summaryQuery.error} retry={summaryQuery.refetch} />
        </section>
      )}
      <div className="vl-stats">
        <Tile>
          <div className="vl-stat-label">今日消耗积分</div>
          <div className="vl-stat-value">{figure(summary?.today_credits)}</div>
          <div className="mt-1 text-xs text-helper">
            今日缓存节省 {figure(summary?.today_saved_credits)} 条次
          </div>
        </Tile>
        <Tile>
          <div className="vl-stat-label">本月消耗积分</div>
          <div className="vl-stat-value">{figure(summary?.month_credits)}</div>
          <div className="mt-1 text-xs text-helper">历史累计消耗 {figure(summary?.total_credits)}</div>
        </Tile>
        <Tile>
          <div className="vl-stat-label">缓存累计节省</div>
          <div className="vl-stat-value vl-saved">{figure(summary?.total_saved_credits)}</div>
          <div className="mt-1 text-xs text-helper">复用本地结果池免扣费条数</div>
        </Tile>
        <Tile>
          <div className="vl-stat-label">各引擎消耗分布</div>
          <div className="mt-2 flex flex-col gap-1 text-xs">
            {!summary ? (
              <div className="text-helper">—</div>
            ) : !summary.by_provider?.length ? (
              <div className="text-helper">暂无消耗记录</div>
            ) : (
              summary.by_provider.map((p) => (
                <div key={p.provider} className="flex items-center justify-between tabular-nums">
                  <span>{PROVIDER_LABELS[p.provider] || p.provider}</span>
                  <span>
                    {p.credits.toLocaleString()}
                    {p.saved_credits > 0 && (
                      <span className="ml-1 vl-saved">(省 {p.saved_credits.toLocaleString()})</span>
                    )}
                  </span>
                </div>
              ))
            )}
          </div>
        </Tile>
      </div>

      {summary?.daily_trend && summary.daily_trend.length > 0 && (
        <section className="vl-panel">
          <div className="vl-panel-header">
            <h2 className="vl-heading">近 14 日积分消耗 vs 缓存节省趋势</h2>
            <div className="flex items-center gap-4 text-xs text-secondary">
              <span className="flex items-center gap-2">
                <span className="vl-dot vl-series-live" /> 实时扣费
              </span>
              <span className="flex items-center gap-2">
                <span className="vl-dot vl-series-cached" /> 缓存节省
              </span>
            </div>
          </div>
          <div className="vl-panel-body flex h-36 items-stretch gap-1">
            {summary.daily_trend.map((pt, index) => {
              const billedPct = Math.round((pt.credits / maxTrendVal) * 100)
              const savedPct = Math.round((pt.saved_credits / maxTrendVal) * 100)
              return (
                <div
                  key={pt.date}
                  className="flex min-w-0 flex-1 flex-col items-center gap-1"
                  title={`${pt.date}: 消耗 ${pt.credits} / 缓存节省 ${pt.saved_credits}`}
                >
                  <div className="flex w-full flex-1 items-end justify-center gap-0.5">
                    <div
                      className="vl-series-live w-2"
                      style={{ height: `${Math.max(pt.credits > 0 ? 4 : 0, billedPct)}%` }}
                    />
                    <div
                      className="vl-series-cached w-2"
                      style={{ height: `${Math.max(pt.saved_credits > 0 ? 4 : 0, savedPct)}%` }}
                    />
                  </div>
                  <span
                    className={cn(
                      'whitespace-nowrap text-xs text-helper',
                      (summary.daily_trend.length - 1 - index) % 3 !== 0 && 'invisible sm:visible'
                    )}
                  >
                    {pt.date.slice(5)}
                  </span>
                </div>
              )
            })}
          </div>
        </section>
      )}

      <section className="vl-panel">
        <div className="vl-panel-header">
          <h2 className="vl-heading">流水明细</h2>
          <p className="vl-support">下面的筛选只作用于明细；上方汇总{isAdmin ? '仅随用户名变化' : '不受影响'}。</p>
        </div>
        <div className="vl-filters">
          <div className="vl-filter vl-filter--switch">
            <ContentSwitcher
              size="md"
              selectedIndex={KINDS.findIndex((k) => k.id === kindFilter)}
              onChange={({ name }: { name?: string | number }) => {
                setKindFilter(name as typeof kindFilter)
                setPage(1)
              }}
            >
              {KINDS.map((k) => (
                <Switch key={k.id} name={k.id} text={k.label} />
              ))}
            </ContentSwitcher>
          </div>

          <div className="vl-filter">
            <Select
              id="credit-provider"
              labelText="引擎"
              value={providerFilter}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                setProviderFilter(e.target.value)
                setPage(1)
              }}
            >
              <SelectItem value="all" text="全部引擎" />
              <SelectItem value="quake" text="Quake" />
              <SelectItem value="zoomeye" text="ZoomEye" />
              <SelectItem value="fofa" text="FOFA" />
            </Select>
          </div>

          <div className="vl-filter">
            <Select
              id="credit-source"
              labelText="来源"
              value={sourceFilter}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                setSourceFilter(e.target.value)
                setPage(1)
              }}
            >
              <SelectItem value="all" text="全部来源" />
              {Object.entries(SOURCE_LABELS).map(([value, text]) => (
                <SelectItem key={value} value={value} text={text} />
              ))}
            </Select>
          </div>

          <div className="vl-filter">
            <Select
              id="credit-days"
              labelText="时间范围"
              value={daysFilter}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                setDaysFilter(Number(e.target.value))
                setPage(1)
              }}
            >
              <SelectItem value={7} text="最近 7 天" />
              <SelectItem value={30} text="最近 30 天" />
              <SelectItem value={90} text="最近 90 天" />
              <SelectItem value={0} text="全部时间" />
            </Select>
          </div>

          {isAdmin && (
            <div className="vl-filter">
              <TextInput
                id="credit-user"
                labelText="用户名"
                value={usernameFilter}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                  setUsernameFilter(e.target.value)
                  setPage(1)
                }}
                placeholder="按用户名筛选..."
              />
            </div>
          )}
        </div>

        {!logsPage ? (
          logsQuery.error ? (
            <LoadFailed title="积分流水读取失败" error={logsQuery.error} retry={logsQuery.refetch} />
          ) : (
            <Loading />
          )
        ) : logsPage.items.length === 0 ? (
          <EmptyState
            icon={narrowed ? SearchLocate : Receipt}
            title={narrowed ? '没有符合筛选条件的流水' : daysFilter ? `最近 ${daysFilter} 天没有积分流水` : '暂无积分流水'}
          >
            {narrowed ? '换一个筛选条件或扩大时间范围。' : '实时查询扣费和缓存复用都会记录在这里。'}
          </EmptyState>
        ) : (
          <DataList label="积分流水" rows={logsPage.items} rowKey={(item) => item.id} columns={columns} wideAt={66} />
        )}

        {logsPage && logsPage.total > pageSize && (
          <PaginationBar page={page} pageSize={pageSize} total={logsPage.total} onPageChange={setPage} />
        )}
      </section>
    </div>
  )
}
