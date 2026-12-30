import { Fragment, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  Search,
  Tab,
  TabList,
  Table,
  TableBody,
  TableCell,
  TableExpandedRow,
  TableExpandHeader,
  TableExpandRow,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  Tag,
} from '@carbon/react'
import { Download, PlayFilledAlt, Renew, TrashCan, View } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { describeQuery, parseProviderOverrideQuery } from '@/lib/queryParser'
import { useAuthStore } from '@/store/authStore'
import { ProviderTag } from '@/components/common/ProviderTag'
import { CreditLedger } from '@/components/records/CreditLedger'
import type { ExportTask, StructuredQuery } from '@/types'

const TABS = [
  { id: 'exports', label: '导出任务' },
  { id: 'history', label: '查询历史' },
  { id: 'saved', label: '收藏语法' },
  { id: 'credits', label: '积分流水' },
]

export function RecordsPage() {
  const navigate = useNavigate()
  const { tab = 'exports' } = useParams()
  const index = Math.max(
    0,
    TABS.findIndex((t) => t.id === tab)
  )
  const [filter, setFilter] = useState('')

  return (
    <div className="vl-page">
      <h1 className="vl-title">记录</h1>
      <Tabs
        selectedIndex={index}
        onChange={({ selectedIndex }) => navigate(`/records/${TABS[selectedIndex].id}`)}
      >
        <TabList aria-label="记录类型" contained>
          {TABS.map((t) => (
            <Tab key={t.id}>{t.label}</Tab>
          ))}
        </TabList>
      </Tabs>

      {TABS[index].id === 'credits' ? (
        <CreditLedger />
      ) : (
        <section className="vl-panel">
          <Search
            id="records-filter"
            size="lg"
            labelText="筛选记录"
            closeButtonLabelText="清空筛选"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="按查询语句、名称或操作人筛选"
          />
          {TABS[index].id === 'exports' && <Exports filter={filter} />}
          {TABS[index].id === 'history' && <History filter={filter} />}
          {TABS[index].id === 'saved' && <Saved filter={filter} />}
        </section>
      )}
    </div>
  )
}

function matches(filter: string, ...values: (string | undefined)[]): boolean {
  const term = filter.trim().toLowerCase()
  return !term || values.some((v) => v?.toLowerCase().includes(term))
}

function useRerun() {
  const navigate = useNavigate()
  return (query: string, provider: string) => navigate('/', { state: { query, provider } })
}

/** A table whose rows open to show what does not fit in a cell. */
function ExpandableTable<T>({
  label,
  headers,
  items,
  rowKey,
  cells,
  detail,
  empty,
}: {
  label: string
  headers: string[]
  items: T[]
  rowKey: (item: T) => number
  cells: (item: T) => React.ReactNode
  detail: (item: T) => React.ReactNode
  empty: string
}) {
  const [open, setOpen] = useState<number[]>([])
  return (
    <div className="vl-table-wrap">
      <Table size="md" aria-label={label}>
        <TableHead>
          <TableRow>
            <TableExpandHeader aria-label="展开" />
            {headers.map((h) => (
              <TableHeader key={h}>{h}</TableHeader>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {items.length === 0 && (
            <TableRow>
              <TableCell colSpan={headers.length + 1}>
                <div className="vl-empty">{empty}</div>
              </TableCell>
            </TableRow>
          )}
          {items.map((item) => {
            const id = rowKey(item)
            const expanded = open.includes(id)
            return (
              <Fragment key={id}>
                <TableExpandRow
                  aria-label={expanded ? '收起详情' : '展开详情'}
                  isExpanded={expanded}
                  onExpand={() => setOpen((list) => (expanded ? list.filter((x) => x !== id) : [...list, id]))}
                >
                  {cells(item)}
                </TableExpandRow>
                {expanded && <TableExpandedRow colSpan={headers.length + 1}>{detail(item)}</TableExpandedRow>}
              </Fragment>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

const FullQuery = ({ query }: { query: string }) => (
  <div className="break-all font-mono text-xs">{describeQuery(query)}</div>
)

const EXPORT_STATUS: Record<ExportTask['status'], { label: string; tag: 'green' | 'red' | 'blue' }> = {
  completed: { label: '已完成', tag: 'green' },
  failed: { label: '失败', tag: 'red' },
  running: { label: '拉取中...', tag: 'blue' },
  pending: { label: '排队中', tag: 'blue' },
}

/** The same conditions, format and size as an earlier task, rebuilt from how it was recorded. */
function replay(task: ExportTask): Parameters<typeof api.createExportTask>[0] {
  const payload: Parameters<typeof api.createExportTask>[0] = {
    providers: task.provider.split(',').filter(Boolean),
    format: task.format as Parameters<typeof api.createExportTask>[0]['format'],
    target_count: task.target_count,
  }
  if (task.query.startsWith('{')) {
    payload.structured = JSON.parse(task.query) as StructuredQuery
  } else {
    const perEngine = parseProviderOverrideQuery(task.query)
    if (perEngine) payload.provider_queries = perEngine
    else payload.query = task.query
  }
  return payload
}

function Exports({ filter }: { filter: string }) {
  const qc = useQueryClient()
  const rerun = useRerun()
  const canExport = useAuthStore((s) => s.user?.role !== 'viewer')
  const { data: tasks } = useQuery({
    queryKey: ['export-tasks'],
    queryFn: api.listExportTasks,
    refetchInterval: 4000,
  })

  const retry = useMutation({
    mutationFn: (task: ExportTask) => api.createExportTask(replay(task)),
    onSuccess: () => {
      toast.success('已重新发起导出任务')
      qc.invalidateQueries({ queryKey: ['export-tasks'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <ExpandableTable
      label="导出任务"
      headers={['创建时间', '引擎与语法', '格式', '拉取进度', '任务状态', '操作']}
      items={(tasks ?? []).filter((t) => matches(filter, describeQuery(t.query), t.username, t.file_name))}
      rowKey={(t) => t.id}
      empty="暂无导出任务，可在「测绘」里点击「全量导出」创建"
      cells={(t) => (
        <>
          <TableCell className="whitespace-nowrap">{formatDateTime(t.created_at)}</TableCell>
          <TableCell className="max-w-md">
            <div className="flex items-center gap-1">
              {t.provider.split(',').filter(Boolean).map((p) => (
                <ProviderTag key={p} provider={p} />
              ))}
              <span className="truncate font-mono">{describeQuery(t.query)}</span>
            </div>
          </TableCell>
          <TableCell>
            <Tag type="gray" size="sm" className="uppercase">{t.format}</Tag>
          </TableCell>
          <TableCell className="tabular-nums">
            {t.fetched_count} / {t.target_count}
          </TableCell>
          <TableCell>
            <Tag type={EXPORT_STATUS[t.status].tag} size="sm">
              {EXPORT_STATUS[t.status].label}
            </Tag>
          </TableCell>
          <TableCell>
            <div className="flex whitespace-nowrap">
              {t.status === 'completed' && (
                <Button
                  kind="ghost"
                  size="sm"
                  renderIcon={Download}
                  onClick={() => api.downloadExportTask(t.id, t.file_name)}
                >
                  下载
                </Button>
              )}
              {t.status === 'failed' && canExport && (
                <Button kind="ghost" size="sm" renderIcon={Renew} disabled={retry.isPending} onClick={() => retry.mutate(t)}>
                  重新发起
                </Button>
              )}
              <Button kind="ghost" size="sm" renderIcon={View} onClick={() => rerun(t.query, t.provider)}>
                查看
              </Button>
            </div>
          </TableCell>
        </>
      )}
      detail={(t) => (
        <div className="flex flex-col gap-2">
          <FullQuery query={t.query} />
          <div className="text-xs text-secondary">
            缓存复用 {t.cached_count ?? 0} · 新增计费 {t.actual_cost ?? 0} · 操作人 {t.username}
            {t.finished_at ? ` · 完成于 ${formatDateTime(t.finished_at)}` : ''}
          </div>
          {t.error_msg && <div className="text-xs text-error">{t.error_msg}</div>}
        </div>
      )}
    />
  )
}

function History({ filter }: { filter: string }) {
  const qc = useQueryClient()
  const rerun = useRerun()
  const { data: history } = useQuery({ queryKey: ['query-history'], queryFn: () => api.listHistory(80) })

  const remove = useMutation({
    mutationFn: api.deleteHistory,
    onSuccess: () => {
      toast.success('已删除历史记录')
      qc.invalidateQueries({ queryKey: ['query-history'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <ExpandableTable
      label="查询历史"
      headers={['时间', '操作人', '引擎', '查询语法', '命中 / 返回', '状态', '操作']}
      items={(history ?? []).filter((h) => matches(filter, describeQuery(h.query), h.username, h.providers))}
      rowKey={(h) => h.id}
      empty="暂无查询历史记录"
      cells={(h) => (
        <>
          <TableCell className="whitespace-nowrap">{formatDateTime(h.created_at)}</TableCell>
          <TableCell>{h.username}</TableCell>
          <TableCell>
            <Tag type="gray" size="sm">{h.providers}</Tag>
          </TableCell>
          <TableCell className="max-w-md truncate font-mono">{describeQuery(h.query)}</TableCell>
          <TableCell className="whitespace-nowrap tabular-nums">
            {h.total.toLocaleString()} / {h.result_count}
            {h.from_cache && <Tag type="green" size="sm">缓存</Tag>}
          </TableCell>
          <TableCell>
            <Tag type={h.status === 'success' ? 'green' : 'red'} size="sm">
              {h.status === 'success' ? `${h.duration_ms}ms` : '失败'}
            </Tag>
          </TableCell>
          <TableCell>
            <div className="flex whitespace-nowrap">
              <Button kind="ghost" size="sm" renderIcon={PlayFilledAlt} onClick={() => rerun(h.query, h.providers)}>
                再次查询
              </Button>
              <Button
                kind="danger--ghost"
                size="sm"
                hasIconOnly
                renderIcon={TrashCan}
                iconDescription="删除记录"
                onClick={() => remove.mutate(h.id)}
              />
            </div>
          </TableCell>
        </>
      )}
      detail={(h) => <FullQuery query={h.query} />}
    />
  )
}

function Saved({ filter }: { filter: string }) {
  const qc = useQueryClient()
  const rerun = useRerun()
  const { data: saved } = useQuery({ queryKey: ['saved-queries'], queryFn: api.listSavedQueries })

  const remove = useMutation({
    mutationFn: api.deleteSavedQuery,
    onSuccess: () => {
      toast.success('已移除语法书签')
      qc.invalidateQueries({ queryKey: ['saved-queries'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <ExpandableTable
      label="收藏语法"
      headers={['名称', '目标引擎', '测绘语法', '标签 / 共享', '创建人', '操作']}
      items={(saved ?? []).filter((q) => matches(filter, q.name, describeQuery(q.query), q.tags, q.username))}
      rowKey={(q) => q.id}
      empty="暂无收藏语法，可在「测绘」里收藏常用查询"
      cells={(q) => (
        <>
          <TableCell>{q.name}</TableCell>
          <TableCell>
            <ProviderTag provider={q.provider} />
          </TableCell>
          <TableCell className="max-w-md truncate font-mono">{describeQuery(q.query)}</TableCell>
          <TableCell>
            <div className="flex flex-wrap gap-1">
              {q.is_shared && <Tag type="green" size="sm">团队共享</Tag>}
              {q.tags &&
                q.tags.split(',').map((t) => (
                  <Tag key={t} type="gray" size="sm">{t.trim()}</Tag>
                ))}
            </div>
          </TableCell>
          <TableCell>{q.username}</TableCell>
          <TableCell>
            <div className="flex whitespace-nowrap">
              <Button kind="ghost" size="sm" renderIcon={PlayFilledAlt} onClick={() => rerun(q.query, q.provider)}>
                使用
              </Button>
              <Button
                kind="danger--ghost"
                size="sm"
                hasIconOnly
                renderIcon={TrashCan}
                iconDescription="移除收藏"
                onClick={() => remove.mutate(q.id)}
              />
            </div>
          </TableCell>
        </>
      )}
      detail={(q) => <FullQuery query={q.query} />}
    />
  )
}
