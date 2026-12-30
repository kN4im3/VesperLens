import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  Select,
  SelectItem,
  TableCell,
  TableRow,
  Tag,
  TextInput,
  Toggle,
} from '@carbon/react'
import { Add, FolderAdd, NotificationNew, PlayFilledAlt, SendAlt, TrashCan, View } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { ENGINE_META, useEnabledProviders, type ProviderId } from '@/components/common/EngineSelector'
import { useAuthStore } from '@/store/authStore'
import type { Asset, AssetChangeRecord, MonitorAlert } from '@/types'
import { FormModal } from '@/components/common/FormModal'
import { ProviderTag } from '@/components/common/ProviderTag'
import { SimpleTable } from '@/components/common/SimpleTable'

const CHANNEL_TYPES = [
  ['feishu', '飞书机器人'],
  ['dingtalk', '钉钉机器人'],
  ['wecom', '企业微信'],
  ['generic', '通用 Webhook'],
]

export type MonitorView = 'monitors' | 'alerts' | 'channels'

export function Monitoring({ view }: { view: MonitorView }) {
  const qc = useQueryClient()
  const location = useLocation()
  const navigate = useNavigate()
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

  // "监控此查询" on the search page arrives with the engine and its query already filled in.
  useEffect(() => {
    const seed = (location.state as { newMonitor?: { provider: string; query: string } } | null)?.newMonitor
    if (!seed) return
    setForm((prev) => ({ ...prev, provider: seed.provider, query: seed.query }))
    setCreateOpen(true)
    navigate(location.pathname, { replace: true, state: null })
  }, [location.state, location.pathname, navigate])

  const { data: projects } = useQuery({ queryKey: ['projects'], queryFn: api.listProjects })
  const [adopting, setAdopting] = useState<Asset[] | null>(null)
  const [adoptProjectId, setAdoptProjectId] = useState(0)

  const writableProjects = projects?.filter((p) => !p.archived) ?? []

  const openAdopt = (alert: MonitorAlert) => {
    let fresh: Asset[] = []
    try {
      fresh = JSON.parse(alert.new_assets_json || '[]') ?? []
    } catch {
      fresh = []
    }
    if (fresh.length === 0) {
      toast.error('这条告警没有保存新增资产的明细')
      return
    }
    if (writableProjects.length === 0) {
      toast.error('请先在「资产台账」创建一个未归档项目')
      return
    }
    setAdoptProjectId(writableProjects[0].id)
    setAdopting(fresh)
  }

  const adoptMutation = useMutation({
    mutationFn: () =>
      api.addProjectAssets(adoptProjectId, { assets: adopting ?? [], tags: '监控新增', status: 'pending' }),
    onSuccess: (res) => {
      toast.success(`已入库 ${res.added} 条资产（去重跳过 ${res.skipped} 条）`)
      setAdopting(null)
      qc.invalidateQueries({ queryKey: ['projects'] })
      qc.invalidateQueries({ queryKey: ['project-assets'] })
    },
    onError: (e: Error) => toast.error(e.message),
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

  let changeRecords: AssetChangeRecord[] = []
  if (detailAlert?.changes_json) {
    try {
      changeRecords = JSON.parse(detailAlert.changes_json)
    } catch {
      changeRecords = []
    }
  }

  return (
    <div className="vl-page">
      {canEdit && view !== 'alerts' && (
        <div className="vl-actions justify-end">
          {view === 'channels' ? (
            <Button size="md" renderIcon={Add} onClick={() => setChannelOpen(true)}>
              添加渠道
            </Button>
          ) : (
            <Button size="md" renderIcon={NotificationNew} onClick={() => setCreateOpen(true)}>
              新建监控
            </Button>
          )}
        </div>
      )}

      {view === 'channels' && (
        <section className="vl-panel">
          <div className="vl-panel-header">
            <h2 className="vl-heading">通知渠道 ({channels?.length ?? 0})</h2>
          </div>
          <SimpleTable
            label="通知渠道"
            size="sm"
            headers={['名称', '类型', 'Webhook', '操作']}
            isEmpty={!channels || channels.length === 0}
            empty="暂无通知渠道，添加后监控任务可直接复用"
          >
            {channels?.map((ch) => (
              <TableRow key={ch.id}>
                <TableCell>{ch.name}</TableCell>
                <TableCell>
                  <Tag type="gray" size="sm">{ch.type}</Tag>
                </TableCell>
                <TableCell className="max-w-md truncate font-mono" title={ch.webhook_url}>
                  {ch.webhook_url}
                </TableCell>
                <TableCell>
                  {canEdit && (
                    <div className="flex">
                      <Button
                        kind="ghost"
                        size="sm"
                        hasIconOnly
                        renderIcon={SendAlt}
                        iconDescription="发送测试通知"
                        disabled={testChannelMutation.isPending}
                        onClick={() => testChannelMutation.mutate(ch.id)}
                      />
                      <Button
                        kind="danger--ghost"
                        size="sm"
                        hasIconOnly
                        renderIcon={TrashCan}
                        iconDescription="删除渠道"
                        onClick={() => delChannelMutation.mutate(ch.id)}
                      />
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </SimpleTable>
        </section>
      )}

      {view === 'monitors' && (
        <section className="vl-panel">
          <div className="vl-panel-header">
            <h2 className="vl-heading">巡检监控列表 ({tasks?.length ?? 0})</h2>
          </div>
          <SimpleTable
            label="巡检监控列表"
            headers={['任务名称', '引擎与语法', '周期 / 通知', '上次巡检', '状态', '操作']}
            isEmpty={!tasks || tasks.length === 0}
            empty="暂无定时监控任务"
          >
            {tasks?.map((t) => (
              <TableRow key={t.id}>
                <TableCell>{t.name}</TableCell>
                <TableCell className="max-w-xs">
                  <div className="flex items-center gap-1">
                    <ProviderTag provider={t.provider} />
                    {providersLoaded &&
                      (t.provider === 'quake' || t.provider === 'zoomeye' || t.provider === 'fofa') &&
                      !enabledMap[t.provider] && <Tag type="warm-gray" size="sm">已关闭</Tag>}
                    <span className="truncate font-mono" title={t.query}>{t.query}</span>
                  </div>
                </TableCell>
                <TableCell>
                  <div>每 {t.interval_minutes} 分钟</div>
                  {t.channel_id ? (
                    <div className="text-xs text-secondary">
                      {channels?.find((c) => c.id === t.channel_id)?.name || `渠道 #${t.channel_id}`}
                    </div>
                  ) : t.webhook_url ? (
                    <div className="text-xs text-secondary">{t.webhook_type}</div>
                  ) : null}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <div>{formatDateTime(t.last_run_at)}</div>
                  {t.last_status && (
                    <Tag type={t.last_status === 'ok' ? 'green' : 'red'} size="sm">
                      {t.last_status === 'ok' ? `命中 ${t.last_total}` : '执行异常'}
                    </Tag>
                  )}
                </TableCell>
                <TableCell>
                  <Toggle
                    id={`monitor-${t.id}`}
                    size="sm"
                    aria-label={`启用监控 ${t.name}`}
                    hideLabel
                    labelA="停用"
                    labelB="启用"
                    toggled={t.enabled}
                    disabled={!canEdit}
                    onToggle={(v: boolean) => {
                      if (v !== t.enabled) toggleMutation.mutate({ id: t.id, enabled: v })
                    }}
                  />
                </TableCell>
                <TableCell>
                  {canEdit && (
                    <div className="flex whitespace-nowrap">
                      <Button
                        kind="ghost"
                        size="sm"
                        renderIcon={PlayFilledAlt}
                        disabled={runMutation.isPending}
                        onClick={() => runMutation.mutate(t.id)}
                      >
                        立即巡检
                      </Button>
                      <Button
                        kind="danger--ghost"
                        size="sm"
                        hasIconOnly
                        renderIcon={TrashCan}
                        iconDescription="删除监控"
                        onClick={() => delMutation.mutate(t.id)}
                      />
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </SimpleTable>
        </section>
      )}

      {view === 'alerts' && (
        <section className="vl-panel">
          <div className="vl-panel-header">
            <h2 className="vl-heading">变更告警历史 ({alerts?.length ?? 0})</h2>
          </div>
          <SimpleTable
            label="变更告警历史"
            headers={['告警时间', '监控任务', '引擎', '新增 / 字段变更', 'Webhook 推送', '处理']}
            isEmpty={!alerts || alerts.length === 0}
            empty="暂无增量变更告警记录"
          >
            {alerts?.map((al) => (
              <TableRow key={al.id}>
                <TableCell className="whitespace-nowrap">{formatDateTime(al.created_at)}</TableCell>
                <TableCell>{al.monitor_name}</TableCell>
                <TableCell>
                  <ProviderTag provider={al.provider} />
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    {al.new_count > 0 && <Tag type="red" size="sm">+{al.new_count} 新增</Tag>}
                    {al.changed_count > 0 && <Tag type="warm-gray" size="sm">~{al.changed_count} 字段变更</Tag>}
                    <span className="text-xs text-secondary">总 {al.total_count}</span>
                  </div>
                </TableCell>
                <TableCell>
                  {al.notified ? (
                    <Tag type="green" size="sm">已推送</Tag>
                  ) : al.notify_error ? (
                    <Tag type="red" size="sm" title={al.notify_error}>推送失败</Tag>
                  ) : (
                    <span className="text-helper">未配置 Webhook</span>
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex whitespace-nowrap">
                    {al.changed_count > 0 && (
                      <Button kind="ghost" size="sm" renderIcon={View} onClick={() => setDetailAlert(al)}>
                        查看变更
                      </Button>
                    )}
                    {canEdit && al.new_count > 0 && (
                      <Button kind="ghost" size="sm" renderIcon={FolderAdd} onClick={() => openAdopt(al)}>
                        新增资产加入台账
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </SimpleTable>
        </section>
      )}

      <FormModal
        open={Boolean(adopting)}
        onClose={() => setAdopting(null)}
        title={`将 ${adopting?.length ?? 0} 条新增资产加入台账`}
        onSubmit={() => adoptMutation.mutate()}
        submitText="加入台账"
        submitDisabled={adoptMutation.isPending}
      >
        <Select
          id="adopt-project"
          labelText="目标项目"
          value={adoptProjectId}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setAdoptProjectId(Number(e.target.value))}
        >
          {writableProjects.map((p) => (
            <SelectItem key={p.id} value={p.id} text={`${p.name} (${p.asset_count} 条)`} />
          ))}
        </Select>
      </FormModal>

      <FormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建定时资产监控"
        size="md"
        onSubmit={() => createMutation.mutate()}
        submitText="创建监控"
        submitDisabled={createMutation.isPending}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextInput
            id="mon-name"
            labelText="监控名称 *"
            required
            placeholder="如：官网主域名暴露面巡检"
            value={form.name}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, name: e.target.value })}
          />
          <Select
            id="mon-provider"
            labelText="测绘引擎 *"
            value={form.provider}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setForm({ ...form, provider: e.target.value })}
          >
            {ENGINE_META.map((eng) => {
              const isDisabled = providersLoaded && !enabledMap[eng.id]
              return (
                <SelectItem
                  key={eng.id}
                  value={eng.id}
                  disabled={isDisabled}
                  text={isDisabled ? `${eng.label}（已关闭）` : eng.label}
                />
              )
            })}
          </Select>
        </div>

        <TextInput
          id="mon-query"
          labelText="测绘语法 *"
          required
          className="font-mono"
          placeholder='如：domain:"example.com"'
          value={form.query}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, query: e.target.value })}
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            id="mon-interval"
            labelText="巡检周期（分钟）"
            value={form.interval_minutes}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
              setForm({ ...form, interval_minutes: Number(e.target.value) })
            }
          >
            <SelectItem value={60} text="每 1 小时" />
            <SelectItem value={360} text="每 6 小时" />
            <SelectItem value={720} text="每 12 小时" />
            <SelectItem value={1440} text="每天 1 次" />
            <SelectItem value={10080} text="每周 1 次" />
          </Select>
          <TextInput
            id="mon-size"
            labelText="单次巡检条数上限"
            type="number"
            min={10}
            max={100}
            value={form.page_size}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, page_size: Number(e.target.value) })}
          />
        </div>

        {channels && channels.length > 0 && (
          <Select
            id="mon-channel"
            labelText="复用通知渠道（可选）"
            value={form.channel_id}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setForm({ ...form, channel_id: e.target.value })}
          >
            <SelectItem value="" text="不使用复用渠道（下方自定义或留空）" />
            {channels.filter((c) => c.enabled).map((c) => (
              <SelectItem key={c.id} value={c.id} text={`${c.name} (${c.type})`} />
            ))}
          </Select>
        )}

        {!form.channel_id && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Select
              id="mon-hook-type"
              labelText="通知类型"
              value={form.webhook_type}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setForm({ ...form, webhook_type: e.target.value })}
            >
              {CHANNEL_TYPES.map(([value, text]) => (
                <SelectItem key={value} value={value} text={text} />
              ))}
            </Select>
            <div className="sm:col-span-2">
              <TextInput
                id="mon-hook-url"
                labelText="Webhook URL（可选）"
                placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                value={form.webhook_url}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, webhook_url: e.target.value })}
              />
            </div>
          </div>
        )}
      </FormModal>

      <FormModal
        open={channelOpen}
        onClose={() => setChannelOpen(false)}
        title="添加通知渠道"
        onSubmit={() => createChannelMutation.mutate()}
        submitText="保存渠道"
        submitDisabled={createChannelMutation.isPending}
      >
        <TextInput
          id="ch-name"
          labelText="渠道名称 *"
          required
          placeholder="如：安全运营飞书群"
          value={chForm.name}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setChForm({ ...chForm, name: e.target.value })}
        />
        <Select
          id="ch-type"
          labelText="渠道类型"
          value={chForm.type}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setChForm({ ...chForm, type: e.target.value })}
        >
          {CHANNEL_TYPES.map(([value, text]) => (
            <SelectItem key={value} value={value} text={text} />
          ))}
        </Select>
        <TextInput
          id="ch-url"
          labelText="Webhook URL *"
          required
          placeholder="https://..."
          value={chForm.webhook_url}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setChForm({ ...chForm, webhook_url: e.target.value })}
        />
      </FormModal>

      <FormModal
        open={Boolean(detailAlert)}
        onClose={() => setDetailAlert(null)}
        title={`${detailAlert?.monitor_name} — 字段级变更明细`}
        cancelText="关闭"
        size="md"
      >
        {changeRecords.length === 0 ? (
          <div className="vl-empty">暂无字段变更详情</div>
        ) : (
          changeRecords.map((rec) => (
            <div key={rec.asset_key} className="text-xs">
              <div className="font-mono">
                {rec.ip}:{rec.port} {rec.domain ? `(${rec.domain})` : ''}
              </div>
              {rec.changes.map((ch) => (
                <div key={ch.field} className="flex flex-wrap items-center gap-2">
                  <Tag type="outline" size="sm">{ch.label}</Tag>
                  <span className="text-helper line-through">{ch.before}</span>
                  <span>→</span>
                  <span>{ch.after}</span>
                </div>
              ))}
            </div>
          ))
        )}
      </FormModal>
    </div>
  )
}
