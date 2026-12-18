import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Coins, Database, TrendingDown, Layers, ChevronLeft, ChevronRight } from 'lucide-react'
import { api } from '@/lib/api'
import { cn, formatDateTime } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

const SOURCE_LABELS: Record<string, string> = {
  search: '测绘查询',
  batch: '批量测绘',
  export: '后台导出',
  monitor: '定时监控',
  enterprise: '企业/ICP',
}

const PROVIDER_LABELS: Record<string, string> = {
  quake: 'Quake',
  zoomeye: 'ZoomEye',
  fofa: 'FOFA',
}

export function CreditsPage() {
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin'

  const [providerFilter, setProviderFilter] = useState('all')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [kindFilter, setKindFilter] = useState<'all' | 'billed' | 'cached'>('all')
  const [daysFilter, setDaysFilter] = useState(30)
  const [usernameFilter, setUsernameFilter] = useState('')
  const [page, setPage] = useState(1)
  const pageSize = 20

  const { data: summary } = useQuery({
    queryKey: ['credit-summary', daysFilter, usernameFilter],
    queryFn: () => api.getCreditSummary(14, usernameFilter),
  })

  const { data: logsPage, isLoading } = useQuery({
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

  const maxTrendVal = Math.max(
    1,
    ...(summary?.daily_trend.map((d) => d.credits + d.saved_credits) ?? [1])
  )

  const totalPages = logsPage ? Math.max(1, Math.ceil(logsPage.total / logsPage.page_size)) : 1

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">积分明细</h1>
          <p className="text-xs text-muted-foreground">
            统计每次测绘查询、批量任务、后台导出、监控告警与企业聚合的平台积分消耗及本地缓存节省情况
          </p>
        </div>
      </div>

      {/* Summary KPI cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>今日消耗积分</span>
              <Coins className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
              {(summary?.today_credits ?? 0).toLocaleString()}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              今日缓存节省 {(summary?.today_saved_credits ?? 0).toLocaleString()} 条次
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>本月消耗积分</span>
              <Layers className="h-4 w-4 text-primary" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
              {(summary?.month_credits ?? 0).toLocaleString()}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              历史累计消耗 {(summary?.total_credits ?? 0).toLocaleString()}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>缓存累计节省</span>
              <Database className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-400">
              {(summary?.total_saved_credits ?? 0).toLocaleString()}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              复用本地结果池免扣费条数
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>各引擎消耗分布</span>
              <TrendingDown className="h-4 w-4 text-cyan-400" />
            </div>
            <div className="mt-2 space-y-1 text-xs">
              {!summary?.by_provider || summary.by_provider.length === 0 ? (
                <div className="text-muted-foreground">暂无消耗记录</div>
              ) : (
                summary.by_provider.map((p) => (
                  <div key={p.provider} className="flex items-center justify-between font-mono">
                    <span>{PROVIDER_LABELS[p.provider] || p.provider}</span>
                    <span>
                      {p.credits.toLocaleString()}
                      {p.saved_credits > 0 && (
                        <span className="ml-1 text-emerald-400">(省 {p.saved_credits.toLocaleString()})</span>
                      )}
                    </span>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 14-day trend bar strip */}
      {summary?.daily_trend && summary.daily_trend.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between text-sm">
              <span>近 14 日积分消耗 vs 缓存节省趋势</span>
              <div className="flex items-center gap-3 text-[11px] font-normal text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs bg-primary" /> 实时扣费
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs bg-emerald-500/70" /> 缓存节省
                </span>
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid h-28 grid-cols-14 items-end gap-1.5 pt-2">
              {summary.daily_trend.map((pt) => {
                const billedPct = Math.round((pt.credits / maxTrendVal) * 100)
                const savedPct = Math.round((pt.saved_credits / maxTrendVal) * 100)
                return (
                  <div
                    key={pt.date}
                    className="group flex h-full flex-col items-center justify-end gap-1"
                    title={`${pt.date}: 消耗 ${pt.credits} / 缓存节省 ${pt.saved_credits}`}
                  >
                    <div className="flex w-full flex-1 items-end justify-center gap-0.5">
                      <div
                        className="w-2 rounded-t bg-primary/85 transition-all"
                        style={{ height: `${Math.max(pt.credits > 0 ? 4 : 0, billedPct)}%` }}
                      />
                      <div
                        className="w-2 rounded-t bg-emerald-500/75 transition-all"
                        style={{ height: `${Math.max(pt.saved_credits > 0 ? 4 : 0, savedPct)}%` }}
                      />
                    </div>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {pt.date.slice(5)}
                    </span>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Filter Bar */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-2.5 p-3.5 text-xs">
          <div className="flex items-center gap-1 rounded-md bg-muted p-0.5">
            {(
              [
                { id: 'all', label: '全部流水' },
                { id: 'billed', label: '仅实时扣费' },
                { id: 'cached', label: '仅缓存复用' },
              ] as const
            ).map((k) => (
              <button
                key={k.id}
                type="button"
                onClick={() => {
                  setKindFilter(k.id)
                  setPage(1)
                }}
                className={cn(
                  'rounded px-2.5 py-1 font-medium cursor-pointer transition-colors',
                  kindFilter === k.id
                    ? 'bg-background text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {k.label}
              </button>
            ))}
          </div>

          <select
            value={providerFilter}
            onChange={(e) => {
              setProviderFilter(e.target.value)
              setPage(1)
            }}
            className="h-8 rounded-md border bg-background px-2.5 text-xs"
          >
            <option value="all">全部引擎</option>
            <option value="quake">Quake</option>
            <option value="zoomeye">ZoomEye</option>
            <option value="fofa">FOFA</option>
          </select>

          <select
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value)
              setPage(1)
            }}
            className="h-8 rounded-md border bg-background px-2.5 text-xs"
          >
            <option value="all">全部来源</option>
            <option value="search">测绘查询</option>
            <option value="batch">批量测绘</option>
            <option value="export">后台导出</option>
            <option value="monitor">定时监控</option>
            <option value="enterprise">企业/ICP</option>
          </select>

          <select
            value={daysFilter}
            onChange={(e) => {
              setDaysFilter(Number(e.target.value))
              setPage(1)
            }}
            className="h-8 rounded-md border bg-background px-2.5 text-xs"
          >
            <option value={7}>最近 7 天</option>
            <option value={30}>最近 30 天</option>
            <option value={90}>最近 90 天</option>
            <option value={0}>全部时间</option>
          </select>

          {isAdmin && (
            <Input
              value={usernameFilter}
              onChange={(e) => {
                setUsernameFilter(e.target.value)
                setPage(1)
              }}
              placeholder="按用户名筛选..."
              className="h-8 w-40 text-xs"
            />
          )}
        </CardContent>
      </Card>

      {/* Credit Logs Table */}
      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>时间</TableHead>
              <TableHead>操作人</TableHead>
              <TableHead>来源场景</TableHead>
              <TableHead>测绘引擎</TableHead>
              <TableHead>查询语法</TableHead>
              <TableHead>新增拉取 / 扣费</TableHead>
              <TableHead>缓存复用</TableHead>
              <TableHead>Key 标签</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={8} className="py-10 text-center text-muted-foreground">
                  加载中...
                </TableCell>
              </TableRow>
            ) : !logsPage || logsPage.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="py-10 text-center text-muted-foreground">
                  暂无积分消耗或缓存复用记录
                </TableCell>
              </TableRow>
            ) : (
              logsPage.items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                    {formatDateTime(item.created_at)}
                  </TableCell>
                  <TableCell className="text-xs font-medium">{item.username || 'system'}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="text-[11px]">
                      {SOURCE_LABELS[item.source_type] || item.source_type}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        item.provider === 'quake'
                          ? 'quake'
                          : item.provider === 'fofa'
                          ? 'fofa'
                          : 'zoomeye'
                      }
                    >
                      {PROVIDER_LABELS[item.provider] || item.provider}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-xs truncate font-mono text-xs" title={item.query}>
                    {item.query}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {item.estimated_credits > 0 ? (
                      <span className="font-semibold text-amber-400">-{item.estimated_credits}</span>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {item.cached_rows > 0 ? (
                      <Badge variant="success" className="text-[10px]">
                        复用 {item.cached_rows} 条
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground">-</span>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {item.key_label || '-'}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>

        {logsPage && logsPage.total > pageSize && (
          <div className="flex items-center justify-between border-t px-4 py-2.5 text-xs text-muted-foreground">
            <div>
              第 <strong className="text-foreground">{page}</strong> / {totalPages} 页 · 共{' '}
              {logsPage.total.toLocaleString()} 条
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                <ChevronLeft className="h-3.5 w-3.5" /> 上一页
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                下一页 <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}
