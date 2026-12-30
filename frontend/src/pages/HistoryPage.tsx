import { useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Tab, TabList, TabPanel, TabPanels, Tabs, TableCell, TableRow, Tag } from '@carbon/react'
import { Download, PlayFilledAlt, TrashCan } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { PageHeader } from '@/components/common/PageHeader'
import { SimpleTable } from '@/components/common/SimpleTable'
import { ProviderTag } from '@/components/common/ProviderTag'

const TAB_IDS = ['history', 'exports', 'saved']

export function HistoryPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const qc = useQueryClient()
  const initialTab = (location.state as { tab?: string } | null)?.tab || 'history'

  const { data: history } = useQuery({
    queryKey: ['query-history'],
    queryFn: () => api.listHistory(80),
  })

  const { data: saved } = useQuery({
    queryKey: ['saved-queries'],
    queryFn: api.listSavedQueries,
  })

  const { data: exportTasks } = useQuery({
    queryKey: ['export-tasks'],
    queryFn: api.listExportTasks,
    refetchInterval: 4000,
  })

  const delHistory = useMutation({
    mutationFn: api.deleteHistory,
    onSuccess: () => {
      toast.success('已删除历史记录')
      qc.invalidateQueries({ queryKey: ['query-history'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const delSaved = useMutation({
    mutationFn: api.deleteSavedQuery,
    onSuccess: () => {
      toast.success('已移除语法书签')
      qc.invalidateQueries({ queryKey: ['saved-queries'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const rerun = (query: string, provider: string) => {
    navigate('/', { state: { query, provider } })
  }

  return (
    <div className="vl-page">
      <PageHeader title="导出与历史" />

      <Tabs defaultSelectedIndex={Math.max(0, TAB_IDS.indexOf(initialTab))}>
        <TabList aria-label="导出与历史" contained>
          <Tab>查询历史 ({history?.length ?? 0})</Tab>
          <Tab>异步导出任务 ({exportTasks?.length ?? 0})</Tab>
          <Tab>语法收藏夹 ({saved?.length ?? 0})</Tab>
        </TabList>
        <TabPanels>
          <TabPanel className="vl-panel !p-0">
            <SimpleTable
              label="查询历史"
              headers={['时间', '操作人', '引擎', '查询语法', '命中 / 返回', '状态', '操作']}
              isEmpty={!history || history.length === 0}
              empty="暂无查询历史记录"
            >
              {history?.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="whitespace-nowrap">{formatDateTime(item.created_at)}</TableCell>
                  <TableCell>{item.username}</TableCell>
                  <TableCell>
                    <Tag type="gray" size="sm">{item.providers}</Tag>
                  </TableCell>
                  <TableCell className="max-w-md truncate font-mono" title={item.query}>
                    {item.query}
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {item.total.toLocaleString()} / {item.result_count}
                    {item.from_cache && <Tag type="green" size="sm">缓存</Tag>}
                  </TableCell>
                  <TableCell>
                    <Tag type={item.status === 'success' ? 'green' : 'red'} size="sm">
                      {item.status === 'success' ? `${item.duration_ms}ms` : '失败'}
                    </Tag>
                  </TableCell>
                  <TableCell>
                    <div className="flex">
                      <Button
                        kind="ghost"
                        size="sm"
                        hasIconOnly
                        renderIcon={PlayFilledAlt}
                        iconDescription="重新执行查询"
                        onClick={() => rerun(item.query, item.providers)}
                      />
                      <Button
                        kind="danger--ghost"
                        size="sm"
                        hasIconOnly
                        renderIcon={TrashCan}
                        iconDescription="删除记录"
                        onClick={() => delHistory.mutate(item.id)}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </SimpleTable>
          </TabPanel>

          <TabPanel className="vl-panel !p-0">
            <SimpleTable
              label="异步导出任务"
              headers={['创建时间', '引擎与语法', '格式', '拉取进度', '任务状态', '操作']}
              isEmpty={!exportTasks || exportTasks.length === 0}
              empty="暂无异步导出任务，可在「资产测绘」点击「全量导出」创建"
            >
              {exportTasks?.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="whitespace-nowrap">{formatDateTime(t.created_at)}</TableCell>
                  <TableCell className="max-w-md">
                    <div className="flex flex-wrap items-center gap-1">
                      {t.provider.split(',').filter(Boolean).map((p) => (
                        <ProviderTag key={p} provider={p} />
                      ))}
                      <span className="truncate font-mono" title={t.query}>{t.query}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Tag type="gray" size="sm" className="uppercase">{t.format}</Tag>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    <div>{t.fetched_count} / {t.target_count}</div>
                    {((t.cached_count ?? 0) > 0 || (t.actual_cost ?? 0) > 0) && (
                      <div className="text-xs text-secondary">
                        缓存复用 {t.cached_count ?? 0} · 新增计费 {t.actual_cost ?? 0}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <Tag
                      type={t.status === 'completed' ? 'green' : t.status === 'failed' ? 'red' : 'blue'}
                      size="sm"
                      title={t.error_msg || ''}
                    >
                      {t.status === 'completed'
                        ? '已完成'
                        : t.status === 'failed'
                        ? '失败'
                        : t.status === 'running'
                        ? '拉取中...'
                        : '排队中'}
                    </Tag>
                  </TableCell>
                  <TableCell>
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
                  </TableCell>
                </TableRow>
              ))}
            </SimpleTable>
          </TabPanel>

          <TabPanel className="vl-panel !p-0">
            <SimpleTable
              label="语法收藏夹"
              headers={['名称', '目标引擎', '测绘语法', '标签 / 共享', '创建人', '操作']}
              isEmpty={!saved || saved.length === 0}
              empty="暂无收藏语法，可在资产测绘一键收藏常用语句"
            >
              {saved?.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>{item.name}</TableCell>
                  <TableCell>
                    <ProviderTag provider={item.provider} />
                  </TableCell>
                  <TableCell className="max-w-md truncate font-mono" title={item.query}>
                    {item.query}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {item.is_shared && <Tag type="green" size="sm">团队共享</Tag>}
                      {item.tags &&
                        item.tags.split(',').map((t) => (
                          <Tag key={t} type="gray" size="sm">{t.trim()}</Tag>
                        ))}
                    </div>
                  </TableCell>
                  <TableCell>{item.username}</TableCell>
                  <TableCell>
                    <div className="flex">
                      <Button
                        kind="ghost"
                        size="sm"
                        hasIconOnly
                        renderIcon={PlayFilledAlt}
                        iconDescription="应用查询"
                        onClick={() => rerun(item.query, item.provider)}
                      />
                      <Button
                        kind="danger--ghost"
                        size="sm"
                        hasIconOnly
                        renderIcon={TrashCan}
                        iconDescription="移除收藏"
                        onClick={() => delSaved.mutate(item.id)}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </SimpleTable>
          </TabPanel>
        </TabPanels>
      </Tabs>
    </div>
  )
}
