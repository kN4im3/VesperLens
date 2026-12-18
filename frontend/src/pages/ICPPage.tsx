import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Globe, Plus, Search, Trash2, Download, Radar, ChevronLeft, ChevronRight, Database } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { EngineSelector, useSyncedEngineSelection } from '@/components/common/EngineSelector'
import { useAuthStore } from '@/store/authStore'
import type { ICPLookupResponse } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

const SOURCE_LABELS: Record<string, string> = {
  manual: '手工录入',
  import: '表格导入',
  cyberspace: '测绘反查',
  icp_api: '外部接口',
}

export function ICPPage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const canWrite = user?.role === 'admin' || user?.role === 'analyst'

  const [filterQ, setFilterQ] = useState('')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [page, setPage] = useState(1)
  const pageSize = 50

  // Lookup state
  const [lookupKeyword, setLookupKeyword] = useState('')
  const [lookupMode, setLookupMode] = useState<'cyberspace' | 'api' | 'all'>('cyberspace')
  const [forceLive, setForceLive] = useState(false)
  const [lastLookup, setLastLookup] = useState<ICPLookupResponse | null>(null)
  const {
    selected: lookupProviders,
    toggle: toggleProv,
    enabledMap,
    providersLoaded,
    enabledIds,
  } = useSyncedEngineSelection()

  // Manual create modal
  const [addOpen, setAddOpen] = useState(false)
  const [form, setForm] = useState({
    company_name: '',
    domain: '',
    main_license: '',
    service_license: '',
    site_name: '',
    company_type: '企业',
    audit_time: '',
  })

  const { data: icpPage, isLoading } = useQuery({
    queryKey: ['icp-records', filterQ, sourceFilter, page],
    queryFn: () =>
      api.listICPRecords({
        q: filterQ,
        source: sourceFilter,
        page,
        page_size: pageSize,
      }),
  })
  const records = icpPage?.items ?? []
  const totalRecords = icpPage?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(totalRecords / (icpPage?.page_size || pageSize)))

  useEffect(() => {
    if (icpPage && page > totalPages) {
      setPage(totalPages)
    }
  }, [icpPage, page, totalPages])

  const lookupMutation = useMutation({
    mutationFn: () =>
      api.lookupICP({
        keyword: lookupKeyword.trim(),
        mode: lookupMode,
        providers: lookupProviders,
        force_live: forceLive,
      }),
    onSuccess: (res) => {
      setLastLookup(res)
      toast.success(`反查完成：新增 ${res.inserted} 条，更新 ${res.updated} 条备案`)
      if (res.warnings && res.warnings.length > 0) {
        toast.warning(res.warnings.join('；'))
      }
      qc.invalidateQueries({ queryKey: ['icp-records'] })
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['credit-summary'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const createMutation = useMutation({
    mutationFn: () => api.createICPRecord(form),
    onSuccess: () => {
      toast.success('已添加 ICP 备案记录')
      setAddOpen(false)
      setForm({
        company_name: '',
        domain: '',
        main_license: '',
        service_license: '',
        site_name: '',
        company_type: '企业',
        audit_time: '',
      })
      qc.invalidateQueries({ queryKey: ['icp-records'] })
      qc.invalidateQueries({ queryKey: ['enterprises'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteMutation = useMutation({
    mutationFn: api.deleteICPRecord,
    onSuccess: () => {
      toast.success('已删除备案记录')
      qc.invalidateQueries({ queryKey: ['icp-records'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const canLookupSubmit =
    !lookupMutation.isPending &&
    (lookupMode === 'api' || lookupProviders.length > 0)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">ICP 备案</h1>
          <p className="text-xs text-muted-foreground">
            维护并反查目标单位的域名备案台账，支持测绘引擎联动反查、外部 ICP 接口及批量导入
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                api.exportICP('xlsx', filterQ, sourceFilter).catch((e) =>
                  toast.error(e instanceof Error ? e.message : '导出失败')
                )
              }
            >
              <Download className="h-3.5 w-3.5" /> 导出 Excel
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                api.exportICP('csv', filterQ, sourceFilter).catch((e) =>
                  toast.error(e instanceof Error ? e.message : '导出失败')
                )
              }
            >
              导出 CSV
            </Button>
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> 手工新增备案
            </Button>
          </div>
        )}
      </div>

      {/* Live Reverse Lookup Card */}
      {canWrite && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Globe className="h-4 w-4 text-primary" /> ICP 备案联动反查并入库
            </CardTitle>
            <CardDescription className="text-xs">
              输入企业全称、域名或 ICP 备案号（如 京ICP备2024000001号），自动提取归属域名并关联至对应企业档案。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!lookupKeyword.trim()) {
                  toast.error('请输入企业名称、域名或备案号')
                  return
                }
                lookupMutation.mutate()
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <Input
                value={lookupKeyword}
                onChange={(e) => setLookupKeyword(e.target.value)}
                placeholder="企业全称 / 主域名 / ICP 备案号"
                className="min-w-[260px] flex-1 text-sm"
              />
              <select
                value={lookupMode}
                onChange={(e) => setLookupMode(e.target.value as 'cyberspace' | 'api' | 'all')}
                className="h-9 rounded-md border bg-background px-3 text-xs"
              >
                <option value="cyberspace">测绘引擎联动反查</option>
                <option value="api">外部 ICP 接口</option>
                <option value="all">全部联动（接口 + 测绘）</option>
              </select>
              <Button type="submit" disabled={!canLookupSubmit}>
                <Search className="h-3.5 w-3.5" />
                {lookupMutation.isPending ? '反查中...' : '反查并入库'}
              </Button>
            </form>

            {lookupMode !== 'api' && (
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground">反查测绘引擎:</span>
                  <EngineSelector
                    compact
                    selected={lookupProviders}
                    onToggle={toggleProv}
                    enabledMap={enabledMap}
                    providersLoaded={providersLoaded}
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <Switch id="icp-force-live" checked={forceLive} onCheckedChange={setForceLive} />
                  <Label htmlFor="icp-force-live" className="text-xs cursor-pointer text-muted-foreground">
                    刷新最新（跳过缓存）
                  </Label>
                </div>
              </div>
            )}

            {lastLookup && (
              <div className="space-y-2 rounded-lg border bg-muted/25 p-3 text-xs">
                {lastLookup.engine_reports && lastLookup.engine_reports.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {lastLookup.engine_reports.map((rep) => (
                      <div
                        key={rep.provider}
                        title={rep.query_used ? `查询语句: ${rep.query_used}` : undefined}
                        className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1 text-xs"
                      >
                        <Badge
                          variant={
                            rep.provider === 'quake'
                              ? 'quake'
                              : rep.provider === 'fofa'
                              ? 'fofa'
                              : 'zoomeye'
                          }
                          className="text-[10px]"
                        >
                          {rep.provider}
                        </Badge>
                        {rep.error ? (
                          <span className="text-destructive">{rep.error}</span>
                        ) : (
                          <span>
                            命中 <strong>{rep.raw_hits}</strong> 条 · 提取域名{' '}
                            <strong>{rep.extracted}</strong> 个
                          </span>
                        )}
                        {rep.from_cache && (
                          <Badge variant="success" className="gap-0.5 text-[10px]">
                            <Database className="h-2.5 w-2.5" /> 缓存
                          </Badge>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {lastLookup.total === 0 && (
                  <div className="text-amber-600 dark:text-amber-300">
                    未从当前引擎提取到备案域名：测绘引擎仅覆盖已被扫描的在线 Web 资产；如需全量工信部 ICP 备案查询，可在「系统设置 → 外部 ICP 接口」配置专用备案 API 后选择「外部 ICP 接口」。
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={filterQ}
          onChange={(e) => {
            setFilterQ(e.target.value)
            setPage(1)
          }}
          placeholder="筛选本地已入库台账（域名、主办单位、备案号、网站名称）..."
          className="max-w-sm text-xs"
        />
        <select
          value={sourceFilter}
          onChange={(e) => {
            setSourceFilter(e.target.value)
            setPage(1)
          }}
          className="h-9 rounded-md border bg-background px-3 text-xs"
        >
          <option value="all">全部来源</option>
          <option value="cyberspace">测绘反查</option>
          <option value="icp_api">外部接口</option>
          <option value="import">表格导入</option>
          <option value="manual">手工录入</option>
        </select>
        <span className="text-xs text-muted-foreground">共 {totalRecords.toLocaleString()} 条记录</span>
      </div>

      {/* ICP Records Table */}
      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>域名</TableHead>
              <TableHead>主办单位</TableHead>
              <TableHead>备案号</TableHead>
              <TableHead>网站名称</TableHead>
              <TableHead>来源 / 审核日期</TableHead>
              <TableHead className="w-32 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                  加载中...
                </TableCell>
              </TableRow>
            ) : records.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                  暂无 ICP 备案记录，可使用上方「反查并入库」或在「企业清单」导入表格
                </TableCell>
              </TableRow>
            ) : (
              records.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono text-xs font-semibold text-primary">
                    {r.domain}
                  </TableCell>
                  <TableCell className="text-xs">
                    {r.company_name || <span className="text-muted-foreground">-</span>}
                    {r.company_type && (
                      <Badge variant="outline" className="ml-1.5 text-[10px]">
                        {r.company_type}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    <div>{r.service_license || r.main_license || '-'}</div>
                    {r.main_license && r.service_license && r.main_license !== r.service_license && (
                      <div className="text-[11px] text-muted-foreground">主体: {r.main_license}</div>
                    )}
                  </TableCell>
                  <TableCell className="max-w-xs truncate text-xs" title={r.site_name}>
                    {r.site_name || '-'}
                  </TableCell>
                  <TableCell className="text-xs">
                    <Badge variant="secondary" className="text-[10px]">
                      {SOURCE_LABELS[r.source] || r.source}
                    </Badge>
                    <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                      {r.audit_time || formatDateTime(r.updated_at).slice(0, 10)}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs text-primary"
                        title="跳转资产测绘查询该域名资产"
                        onClick={() =>
                          navigate('/', {
                            state: {
                              query: JSON.stringify({ domain: r.domain }),
                              provider: enabledIds.join(',') || 'quake,zoomeye,fofa',
                            },
                          })
                        }
                      >
                        <Radar className="h-3.5 w-3.5" /> 测绘
                      </Button>
                      {canWrite && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          onClick={() => deleteMutation.mutate(r.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>

        {totalRecords > pageSize && (
          <div className="flex items-center justify-between border-t px-4 py-2.5 text-xs text-muted-foreground">
            <div>
              第 <strong className="text-foreground">{page}</strong> / {totalPages} 页 · 共{' '}
              {totalRecords.toLocaleString()} 条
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

      {/* Manual Create ICP Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新增 ICP 备案记录</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              createMutation.mutate()
            }}
            className="space-y-3 text-xs"
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">域名 *</Label>
                <Input
                  required
                  value={form.domain}
                  onChange={(e) => setForm({ ...form, domain: e.target.value })}
                  placeholder="example.com"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">主办单位名称</Label>
                <Input
                  value={form.company_name}
                  onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                  placeholder="自动匹配企业清单"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">主体备案号</Label>
                <Input
                  value={form.main_license}
                  onChange={(e) => setForm({ ...form, main_license: e.target.value })}
                  placeholder="京ICP备2024000001号"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">网站备案/许可证号</Label>
                <Input
                  value={form.service_license}
                  onChange={(e) => setForm({ ...form, service_license: e.target.value })}
                  placeholder="京ICP备2024000001号-1"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">网站名称</Label>
                <Input
                  value={form.site_name}
                  onChange={(e) => setForm({ ...form, site_name: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">审核日期</Label>
                <Input
                  value={form.audit_time}
                  onChange={(e) => setForm({ ...form, audit_time: e.target.value })}
                  placeholder="2025-01-01"
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                保存
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
