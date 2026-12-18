import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BellPlus, Play, Trash2, BellRing, Webhook, Send, Plus, Eye } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { ENGINE_META, useEnabledProviders, type ProviderId } from '@/components/common/EngineSelector'
import { useAuthStore } from '@/store/authStore'
import type { AssetChangeRecord, MonitorAlert } from '@/types'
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
  const [channelOpen, setChannelOpen] = useState(false)
  const [detailAlert, setDetailAlert] = useState<MonitorAlert | null>(null)
  const [form, setForm] = useState({
    name: '',
    provider: 'quake',
    query: '',
    interval_minutes: 1440,
    page_size: 50,
    channel_id: '' as string,
    webhook_type: 'feishu',
    webhook_url: '',
  })
  const [chForm, setChForm] = useState({
    name: '',
    type: 'feishu',
    webhook_url: '',
  })

  const { providersLoaded, enabledMap, enabledIds } = useEnabledProviders()

  useEffect(() => {
    if (!providersLoaded || enabledIds.length === 0) return
    const cur = form.provider as ProviderId
    if (!enabledMap[cur]) {
      setForm((prev) => ({ ...prev, provider: enabledIds[0] }))
    }
  }, [providersLoaded, enabledMap, enabledIds, form.provider])

  const { data: channels } = useQuery({
    queryKey: ['channels'],
    queryFn: api.listChannels,
  })

  const { data: tasks } = useQuery({
    queryKey: ['monitors'],
    queryFn: api.listMonitors,
  })

  const { data: alerts } = useQuery({
    queryKey: ['monitor-alerts'],
    queryFn: api.listMonitorAlerts,
  })

  const createChannelMutation = useMutation({
    mutationFn: () => api.createChannel(chForm),
    onSuccess: () => {
      toast.success('通知渠道已保存')
      setChannelOpen(false)
      setChForm({ name: '', type: 'feishu', webhook_url: '' })
      qc.invalidateQueries({ queryKey: ['channels'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const testChannelMutation = useMutation({
    mutationFn: api.testChannel,
    onSuccess: () => toast.success('测试通知发送成功'),
    onError: (e: Error) => toast.error(e.message),
  })

  const delChannelMutation = useMutation({
    mutationFn: api.deleteChannel,
    onSuccess: () => {
      toast.success('通知渠道已删除')
      qc.invalidateQueries({ queryKey: ['channels'] })
      qc.invalidateQueries({ queryKey: ['monitors'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const createMutation = useMutation({
    mutationFn: () =>
      api.createMonitor({
        name: form.name,
        provider: form.provider,
        query: form.query,
        interval_minutes: form.interval_minutes,
        page_size: form.page_size,
        channel_id: form.channel_id ? Number(form.channel_id) : null,
        webhook_type: form.webhook_type,
        webhook_url: form.channel_id ? '' : form.webhook_url,
      }),
    onSuccess: () => {
      toast.success('定时监控任务已创建（首次运行将建立基线快照）')
      setCreateOpen(false)
      setForm({ ...form, name: '', query: '', channel_id: '', webhook_url: '' })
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
        toast.warning(`巡检发现 ${res.alert.new_count} 条新增、${res.alert.changed_count || 0} 条字段变更`)
      } else {
        toast.success('巡检执行完成，基线已更新（本次无变更）')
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
        <h1 className="text-xl font-bold">监控告警</h1>
        {canEdit && (
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => setChannelOpen(true)}>
              <Plus className="h-4 w-4" /> 通知渠道
            </Button>
            <Button onClick={() => setCreateOpen(true)}>
              <BellPlus className="h-4 w-4" /> 新建监控
            </Button>
          </div>
        )}
      </div>

      {channels && channels.length > 0 && (
        <Card className="overflow-hidden">
          <CardHeader className="border-b py-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Webhook className="h-4 w-4 text-primary" /> 通知渠道 ({channels.length})
            </CardTitle>
          </CardHeader>
          <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3">
            {channels.map((ch) => (
              <div key={ch.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-medium">
                    <span className="truncate">{ch.name}</span>
                    <Badge variant="outline" className="text-[10px]">{ch.type}</Badge>
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" title={ch.webhook_url}>
                    {ch.webhook_url}
                  </div>
                </div>
                {canEdit && (
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      title="发送测试通知"
                      disabled={testChannelMutation.isPending}
                      onClick={() => testChannelMutation.mutate(ch.id)}
                    >
                      <Send className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      title="删除渠道"
                      onClick={() => delChannelMutation.mutate(ch.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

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
                      {providersLoaded &&
                        (t.provider === 'quake' || t.provider === 'zoomeye' || t.provider === 'fofa') &&
                        !enabledMap[t.provider] && (
                          <Badge variant="warning" className="text-[10px]">
                            已关闭
                          </Badge>
                        )}
                      <span className="truncate font-mono text-xs" title={t.query}>{t.query}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-xs">
                    <div className="font-mono">每 {t.interval_minutes} 分钟</div>
                    {t.channel_id ? (
                      <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                        <Webhook className="h-3 w-3" />{' '}
                        {channels?.find((c) => c.id === t.channel_id)?.name || `渠道 #${t.channel_id}`}
                      </div>
                    ) : t.webhook_url ? (
                      <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                        <Webhook className="h-3 w-3" /> {t.webhook_type}
                      </div>
                    ) : null}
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
              <TableHead>新增 / 字段变更</TableHead>
              <TableHead>Webhook 推送</TableHead>
              <TableHead className="text-right">详情</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!alerts || alerts.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-xs text-muted-foreground">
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
                    <div className="flex flex-wrap items-center gap-1">
                      {al.new_count > 0 && (
                        <Badge variant="destructive">+{al.new_count} 新增</Badge>
                      )}
                      {al.changed_count > 0 && (
                        <Badge variant="warning">~{al.changed_count} 字段变更</Badge>
                      )}
                      <span className="text-[11px] text-muted-foreground">总 {al.total_count}</span>
                    </div>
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
                  <TableCell className="text-right">
                    {al.changed_count > 0 && (
                      <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setDetailAlert(al)}>
                        <Eye className="h-3.5 w-3.5" /> 变更
                      </Button>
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
                  {ENGINE_META.map((eng) => {
                    const isDisabled = providersLoaded && !enabledMap[eng.id]
                    return (
                      <option key={eng.id} value={eng.id} disabled={isDisabled}>
                        {eng.label}
                        {isDisabled ? '（已关闭）' : ''}
                      </option>
                    )
                  })}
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

            {channels && channels.length > 0 && (
              <div className="space-y-1">
                <Label className="text-xs">复用通知渠道（可选）</Label>
                <select
                  value={form.channel_id}
                  onChange={(e) => setForm({ ...form, channel_id: e.target.value })}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
                >
                  <option value="">不使用复用渠道（下方自定义或留空）</option>
                  {channels.filter((c) => c.enabled).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.type})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!form.channel_id && (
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
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>取消</Button>
              <Button type="submit" disabled={createMutation.isPending}>创建监控</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create Notification Channel Dialog */}
      <Dialog open={channelOpen} onOpenChange={setChannelOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>添加通知渠道</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              createChannelMutation.mutate()
            }}
            className="space-y-3"
          >
            <div className="space-y-1">
              <Label className="text-xs">渠道名称 *</Label>
              <Input
                required
                placeholder="如：安全运营飞书群"
                value={chForm.name}
                onChange={(e) => setChForm({ ...chForm, name: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">渠道类型</Label>
              <select
                value={chForm.type}
                onChange={(e) => setChForm({ ...chForm, type: e.target.value })}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
              >
                <option value="feishu">飞书机器人</option>
                <option value="dingtalk">钉钉机器人</option>
                <option value="wecom">企业微信</option>
                <option value="generic">通用 Webhook</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Webhook URL *</Label>
              <Input
                required
                placeholder="https://..."
                value={chForm.webhook_url}
                onChange={(e) => setChForm({ ...chForm, webhook_url: e.target.value })}
                className="font-mono text-xs"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setChannelOpen(false)}>取消</Button>
              <Button type="submit" disabled={createChannelMutation.isPending}>保存渠道</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Asset Field Diff Detail Dialog */}
      <Dialog open={Boolean(detailAlert)} onOpenChange={(o) => !o && setDetailAlert(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{detailAlert?.monitor_name} — 字段级变更明细</DialogTitle>
          </DialogHeader>
          <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1 text-xs">
            {(() => {
              let records: AssetChangeRecord[] = []
              if (detailAlert?.changes_json) {
                try {
                  records = JSON.parse(detailAlert.changes_json)
                } catch {
                  records = []
                }
              }
              if (records.length === 0) {
                return <div className="py-6 text-center text-muted-foreground">暂无字段变更详情</div>
              }
              return records.map((rec) => (
                <div key={rec.asset_key} className="rounded-lg border p-3">
                  <div className="font-mono font-semibold">
                    {rec.ip}:{rec.port} {rec.domain ? `(${rec.domain})` : ''}
                  </div>
                  <div className="mt-2 space-y-1">
                    {rec.changes.map((ch) => (
                      <div key={ch.field} className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <Badge variant="outline">{ch.label}</Badge>
                        <span className="line-through text-muted-foreground">{ch.before}</span>
                        <span>→</span>
                        <span className="font-medium text-foreground">{ch.after}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            })()}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
