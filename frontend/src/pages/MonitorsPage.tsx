import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BellPlus, Play, Trash2, BellRing, Webhook } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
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

export function MonitorsPage() {
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const canEdit = user?.role === 'admin' || user?.role === 'analyst'

  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState({
    name: '',
    provider: 'quake',
    query: '',
    interval_minutes: 1440,
    page_size: 50,
    webhook_type: 'feishu',
    webhook_url: '',
  })

  const { data: tasks } = useQuery({
    queryKey: ['monitors'],
    queryFn: api.listMonitors,
  })

  const { data: alerts } = useQuery({
    queryKey: ['monitor-alerts'],
    queryFn: api.listMonitorAlerts,
  })

  const createMutation = useMutation({
    mutationFn: () => api.createMonitor(form),
    onSuccess: () => {
      toast.success('定时监控任务已创建（首次运行将建立基线快照）')
      setCreateOpen(false)
      setForm({ ...form, name: '', query: '', webhook_url: '' })
      qc.invalidateQueries({ queryKey: ['monitors'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) => api.updateMonitor(id, { enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['monitors'] }),
  })

  const runMutation = useMutation({
    mutationFn: api.runMonitorNow,
    onSuccess: (res) => {
      if (res.alert) {
        toast.warning(`巡检发现 ${res.alert.new_count} 条新增暴露资产！`)
      } else {
        toast.success('巡检执行完成，基线已更新（本次无新增变更）')
      }
      qc.invalidateQueries({ queryKey: ['monitors'] })
      qc.invalidateQueries({ queryKey: ['monitor-alerts'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const delMutation = useMutation({
    mutationFn: api.deleteMonitor,
    onSuccess: () => {
      toast.success('监控任务已删除')
      qc.invalidateQueries({ queryKey: ['monitors'] })
      qc.invalidateQueries({ queryKey: ['monitor-alerts'] })
    },
  })

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">定时资产监控与变更告警</h1>
          <p className="text-sm text-muted-foreground">
            定时执行指定测绘语法，自动比对历史基线快照；发现新增开放端口或暴露站点时通过飞书 / 钉钉 / 企业微信 / Webhook 实时推送。
          </p>
        </div>
        {canEdit && (
          <Button onClick={() => setCreateOpen(true)}>
            <BellPlus className="h-4 w-4" /> 新建监控任务
          </Button>
        )}
      </div>

      <Card className="overflow-hidden">
        <CardHeader className="border-b py-3.5">
          <CardTitle className="text-base">巡检监控列表 ({tasks?.length ?? 0})</CardTitle>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>任务名称</TableHead>
              <TableHead>引擎与语法</TableHead>
              <TableHead>周期 / 通知</TableHead>
              <TableHead>上次巡检</TableHead>
              <TableHead>状态</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!tasks || tasks.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-xs text-muted-foreground">
                  暂无定时监控任务
                </TableCell>
              </TableRow>
            ) : (
              tasks.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="font-medium text-xs">{t.name}</TableCell>
                  <TableCell className="max-w-xs">
                    <div className="flex items-center gap-1.5">
                      <Badge variant={t.provider === 'quake' ? 'quake' : t.provider === 'fofa' ? 'fofa' : 'zoomeye'}>
                        {t.provider}
                      </Badge>
                      <span className="truncate font-mono text-xs" title={t.query}>{t.query}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-xs">
                    <div className="font-mono">每 {t.interval_minutes} 分钟</div>
                    {t.webhook_url && (
                      <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                        <Webhook className="h-3 w-3" /> {t.webhook_type}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    <div>{formatDateTime(t.last_run_at)}</div>
                    {t.last_status && (
                      <Badge variant={t.last_status === 'ok' ? 'success' : 'destructive'} className="mt-0.5 text-[10px]">
                        {t.last_status === 'ok' ? `命中 ${t.last_total}` : '执行异常'}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={t.enabled}
                      disabled={!canEdit}
                      onCheckedChange={(v) => toggleMutation.mutate({ id: t.id, enabled: v })}
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    {canEdit && (
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          disabled={runMutation.isPending}
                          onClick={() => runMutation.mutate(t.id)}
                        >
                          <Play className="h-3 w-3" /> 立即巡检
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          onClick={() => delMutation.mutate(t.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader className="border-b py-3.5">
          <CardTitle className="flex items-center gap-2 text-base">
            <BellRing className="h-4 w-4 text-primary" /> 变更告警历史 ({alerts?.length ?? 0})
          </CardTitle>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>告警时间</TableHead>
              <TableHead>监控任务</TableHead>
              <TableHead>引擎</TableHead>
              <TableHead>新增资产</TableHead>
              <TableHead>Webhook 推送</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!alerts || alerts.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-xs text-muted-foreground">
                  暂无增量变更告警记录
                </TableCell>
              </TableRow>
            ) : (
              alerts.map((al) => (
                <TableRow key={al.id}>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {formatDateTime(al.created_at)}
                  </TableCell>
                  <TableCell className="text-xs font-medium">{al.monitor_name}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="font-mono text-[11px]">{al.provider}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant="destructive">+{al.new_count} 条新增（总 {al.total_count}）</Badge>
                  </TableCell>
                  <TableCell className="text-xs">
                    {al.notified ? (
                      <Badge variant="success">已推送</Badge>
                    ) : al.notify_error ? (
                      <Badge variant="destructive" title={al.notify_error}>推送失败</Badge>
                    ) : (
                      <span className="text-muted-foreground">未配置 Webhook</span>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>新建定时资产监控</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              createMutation.mutate()
            }}
            className="space-y-3"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs">监控名称 *</Label>
                <Input
                  required
                  placeholder="如：官网主域名暴露面巡检"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">测绘引擎 *</Label>
                <select
                  value={form.provider}
                  onChange={(e) => setForm({ ...form, provider: e.target.value })}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="quake">360 Quake v3</option>
                  <option value="zoomeye">ZoomEye v2</option>
                  <option value="fofa">FOFA v1</option>
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">测绘语法 *</Label>
              <Input
                required
                className="font-mono text-xs"
                placeholder='如：domain:"example.com"'
                value={form.query}
                onChange={(e) => setForm({ ...form, query: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs">巡检周期（分钟）</Label>
                <select
                  value={form.interval_minutes}
                  onChange={(e) => setForm({ ...form, interval_minutes: Number(e.target.value) })}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value={60}>每 1 小时</option>
                  <option value={360}>每 6 小时</option>
                  <option value={720}>每 12 小时</option>
                  <option value={1440}>每天 1 次</option>
                  <option value={10080}>每周 1 次</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">单次巡检条数上限</Label>
                <Input
                  type="number"
                  min={10}
                  max={100}
                  value={form.page_size}
                  onChange={(e) => setForm({ ...form, page_size: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label className="text-xs">通知类型</Label>
                <select
                  value={form.webhook_type}
                  onChange={(e) => setForm({ ...form, webhook_type: e.target.value })}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="feishu">飞书机器人</option>
                  <option value="dingtalk">钉钉机器人</option>
                  <option value="wecom">企业微信</option>
                  <option value="generic">通用 Webhook</option>
                </select>
              </div>
              <div className="col-span-2 space-y-1">
                <Label className="text-xs">Webhook URL（可选）</Label>
                <Input
                  placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                  value={form.webhook_url}
                  onChange={(e) => setForm({ ...form, webhook_url: e.target.value })}
                  className="font-mono text-xs"
                />
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>取消</Button>
              <Button type="submit" disabled={createMutation.isPending}>创建监控</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
