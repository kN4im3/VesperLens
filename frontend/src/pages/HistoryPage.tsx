import { useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bookmark, Clock, Play, Trash2, Database, Share2, FileSpreadsheet, Download } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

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
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">导出与历史</h1>
      </div>

      <Tabs defaultValue={initialTab}>
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="history" className="gap-1.5">
            <Clock className="h-3.5 w-3.5" /> 查询历史 ({history?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="exports" className="gap-1.5">
            <FileSpreadsheet className="h-3.5 w-3.5" /> 异步导出任务 ({exportTasks?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="saved" className="gap-1.5">
            <Bookmark className="h-3.5 w-3.5" /> 语法收藏夹 ({saved?.length ?? 0})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="history">
          <Card className="overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>时间</TableHead>
                  <TableHead>操作人</TableHead>
                  <TableHead>引擎</TableHead>
                  <TableHead>查询语法</TableHead>
                  <TableHead>命中 / 返回</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className="w-28 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!history || history.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                      暂无查询历史记录
                    </TableCell>
                  </TableRow>
                ) : (
                  history.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {formatDateTime(item.created_at)}
                      </TableCell>
                      <TableCell className="text-xs font-medium">{item.username}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-[11px]">
                          {item.providers}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-md truncate font-mono text-xs" title={item.query}>
                        {item.query}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {item.total.toLocaleString()} / {item.result_count}
                        {item.from_cache && (
                          <Badge variant="success" className="ml-1.5 gap-0.5 text-[10px]">
                            <Database className="h-2.5 w-2.5" /> 缓存
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={item.status === 'success' ? 'success' : 'destructive'}>
                          {item.status === 'success' ? `${item.duration_ms}ms` : '失败'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            title="重新执行查询"
                            onClick={() => rerun(item.query, item.providers)}
                          >
                            <Play className="h-3.5 w-3.5 text-primary" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                            onClick={() => delHistory.mutate(item.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>

        <TabsContent value="exports">
          <Card className="overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>创建时间</TableHead>
                  <TableHead>引擎与语法</TableHead>
                  <TableHead>格式</TableHead>
                  <TableHead>拉取进度</TableHead>
                  <TableHead>任务状态</TableHead>
                  <TableHead className="w-28 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!exportTasks || exportTasks.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                      暂无异步导出任务，可在「测绘工作台」点击「批量导出任务」创建
                    </TableCell>
                  </TableRow>
                ) : (
                  exportTasks.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {formatDateTime(t.created_at)}
                      </TableCell>
                      <TableCell className="max-w-md">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {t.provider.split(',').filter(Boolean).map((p) => (
                            <Badge
                              key={p}
                              variant={p === 'quake' ? 'quake' : p === 'fofa' ? 'fofa' : 'zoomeye'}
                            >
                              {p}
                            </Badge>
                          ))}
                          <span className="truncate font-mono text-xs" title={t.query}>{t.query}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary" className="uppercase font-mono text-[10px]">
                          {t.format}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        <div>{t.fetched_count} / {t.target_count}</div>
                        {((t.cached_count ?? 0) > 0 || (t.actual_cost ?? 0) > 0) && (
                          <div className="text-[11px] text-muted-foreground">
                            缓存复用 {t.cached_count ?? 0} · 新增计费 {t.actual_cost ?? 0}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            t.status === 'completed'
                              ? 'success'
                              : t.status === 'failed'
                              ? 'destructive'
                              : 'warning'
                          }
                          title={t.error_msg || ''}
                        >
                          {t.status === 'completed'
                            ? '已完成'
                            : t.status === 'failed'
                            ? '失败'
                            : t.status === 'running'
                            ? '拉取中...'
                            : '排队中'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {t.status === 'completed' && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => api.downloadExportTask(t.id, t.file_name)}
                          >
                            <Download className="h-3 w-3" /> 下载
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>

        <TabsContent value="saved">
          <Card className="overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>目标引擎</TableHead>
                  <TableHead>测绘语法</TableHead>
                  <TableHead>标签 / 共享</TableHead>
                  <TableHead>创建人</TableHead>
                  <TableHead className="w-28 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!saved || saved.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                      暂无收藏语法，可在测绘工作台一键收藏常用语句
                    </TableCell>
                  </TableRow>
                ) : (
                  saved.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="font-medium text-xs">{item.name}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            item.provider === 'quake'
                              ? 'quake'
                              : item.provider === 'fofa'
                              ? 'fofa'
                              : item.provider === 'zoomeye'
                              ? 'zoomeye'
                              : 'default'
                          }
                        >
                          {item.provider}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-md truncate font-mono text-xs" title={item.query}>
                        {item.query}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {item.is_shared && (
                            <Badge variant="success" className="gap-1 text-[10px]">
                              <Share2 className="h-2.5 w-2.5" /> 团队共享
                            </Badge>
                          )}
                          {item.tags &&
                            item.tags.split(',').map((t) => (
                              <Badge key={t} variant="secondary" className="text-[10px]">
                                {t.trim()}
                              </Badge>
                            ))}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{item.username}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            title="应用查询"
                            onClick={() => rerun(item.query, item.provider)}
                          >
                            <Play className="h-3.5 w-3.5 text-primary" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                            onClick={() => delSaved.mutate(item.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
