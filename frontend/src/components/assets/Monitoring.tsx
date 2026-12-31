import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, InlineLoading, Select, SelectItem, Tag, TextInput, Toggle } from '@carbon/react'
import {
  Add,
  Email,
  FolderAdd,
  Notification,
  NotificationNew,
  PlayFilledAlt,
  Radar,
  SendAlt,
  View,
} from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { ENGINE_META, useEnabledProviders, type ProviderId } from '@/components/common/EngineSelector'
import { useAuthStore } from '@/store/authStore'
import type { Asset, AssetChangeRecord, MonitorAlert, MonitorTask, NotificationChannel } from '@/types'
import { FormModal } from '@/components/common/FormModal'
import { ProviderTag } from '@/components/common/ProviderTag'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadFailed, Loading } from '@/components/common/LoadStates'
import { ConfirmDelete } from '@/components/assets/ConfirmDelete'
import { DataList, type Column } from '@/components/assets/DataList'
import { RowMenu } from '@/components/assets/RowMenu'

const CHANNEL_TYPES = [
  ['feishu', '飞书机器人'],
  ['dingtalk', '钉钉机器人'],
  ['wecom', '企业微信'],
  ['generic', '通用 Webhook'],
]

export type MonitorView = 'monitors' | 'alerts' | 'channels'

const typeLabel = (type: string) => CHANNEL_TYPES.find(([value]) => value === type)?.[1] ?? type

// A webhook address is a credential: only say where it points.
const maskUrl = (url: string) => {
  try {
    const parsed = new URL(url)
    return `${parsed.protocol}//${parsed.host}/••••`
  } catch {
    return '••••'
  }
}
// Delivery errors quote the address they failed to reach.
const redact = (text: string) => text.replace(/https?:\/\/[^\s"'<>]+/g, maskUrl)

const intervalLabel = (minutes: number) => {
  if (minutes === 10080) return '每周 1 次'
  if (minutes === 1440) return '每天 1 次'
  return minutes % 60 === 0 ? `每 ${minutes / 60} 小时` : `每 ${minutes} 分钟`
}

const time = (value?: string | null) => <span className="vl-time">{formatDateTime(value)}</span>

/** Loading, failed and empty are three different things; the rows are a fourth. */
function Body<T>({
  query,
  failed,
  empty,
  children,
}: {
  query: { data?: T[]; error: unknown; refetch: () => unknown }
  failed: string
  empty: ReactNode
  children: (rows: T[]) => ReactNode
}) {
  if (!query.data) {
    return query.error ? <LoadFailed title={failed} error={query.error} retry={query.refetch} /> : <Loading />
  }
  return <>{query.data.length ? children(query.data) : empty}</>
}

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

  const channelsQuery = useQuery({
    queryKey: ['channels'],
    queryFn: api.listChannels,
  })
  const channels = channelsQuery.data

  const tasksQuery = useQuery({
    queryKey: ['monitors'],
    queryFn: api.listMonitors,
  })
  const tasks = tasksQuery.data

  const alertsQuery = useQuery({
    queryKey: ['monitor-alerts'],
    queryFn: api.listMonitorAlerts,
  })
  const alerts = alertsQuery.data

  const [deletingTask, setDeletingTask] = useState<MonitorTask | null>(null)
  const [deletingChannel, setDeletingChannel] = useState<NotificationChannel | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  // the row that was asked about is gone: leave the focus on the list's heading
  const focusHeading = () => setTimeout(() => heading.current?.focus(), 50)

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
    onError: (e: Error) => toast.error(redact(e.message)),
  })

  const testChannelMutation = useMutation({
    mutationFn: api.testChannel,
    onSuccess: () => toast.success('测试通知发送成功'),
    onError: (e: Error) => toast.error(redact(e.message)),
  })

  const delChannelMutation = useMutation({
    mutationFn: api.deleteChannel,
    onSuccess: async () => {
      toast.success('通知渠道已删除')
      qc.invalidateQueries({ queryKey: ['monitors'] })
      // close only once the row is gone, so the focus is not handed back to it
      await qc.invalidateQueries({ queryKey: ['channels'] })
      setDeletingChannel(null)
      focusHeading()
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
    onError: (e: Error) => toast.error(e.message),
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
    onSuccess: async () => {
      toast.success('监控任务已删除')
      qc.invalidateQueries({ queryKey: ['monitor-alerts'] })
      await qc.invalidateQueries({ queryKey: ['monitors'] })
      setDeletingTask(null)
      focusHeading()
    },
    onError: (e: Error) => toast.error(e.message),
  })

  let changeRecords: AssetChangeRecord[] = []
  if (detailAlert?.changes_json) {
    try {
      changeRecords = JSON.parse(detailAlert.changes_json)
    } catch {
      changeRecords = []
    }
  }

  const channelColumns: Column<NotificationChannel>[] = [
    {
      key: 'name',
      header: '名称',
      width: '30%',
      place: 'title',
      cell: (ch) => (
        <div className="flex flex-wrap items-center gap-2">
          <span className="vl-cell-name">{ch.name}</span>
          {!ch.enabled && (
            <Tag type="gray" size="sm">
              已停用
            </Tag>
          )}
        </div>
      ),
    },
    { key: 'type', header: '类型', width: '10rem', place: 'labelled', cell: (ch) => typeLabel(ch.type) },
    {
      key: 'webhook',
      header: 'Webhook',
      place: 'labelled',
      cell: (ch) => <span className="break-all font-mono">{maskUrl(ch.webhook_url)}</span>,
    },
  ]

  const taskColumns: Column<MonitorTask>[] = [
    {
      key: 'name',
      header: '任务名称',
      width: '18%',
      place: 'title',
      cell: (t) => <span className="vl-cell-name">{t.name}</span>,
    },
    {
      key: 'query',
      header: '引擎与语法',
      place: 'plain',
      cell: (t) => (
        <>
          <div className="flex flex-wrap items-center gap-1">
            <ProviderTag provider={t.provider} />
            {providersLoaded &&
              (t.provider === 'quake' || t.provider === 'zoomeye' || t.provider === 'fofa') &&
              !enabledMap[t.provider] && (
                <Tag type="warm-gray" size="sm">
                  引擎已关闭
                </Tag>
              )}
          </div>
          <div className="break-all font-mono">{t.query}</div>
        </>
      ),
    },
    {
      key: 'schedule',
      header: '周期 / 通知',
      width: '16%',
      place: 'labelled',
      cell: (t) => (
        <>
          <div>{intervalLabel(t.interval_minutes)}</div>
          {t.channel_id ? (
            <div className="vl-support">{channels?.find((c) => c.id === t.channel_id)?.name || `渠道 #${t.channel_id}`}</div>
          ) : t.webhook_url ? (
            <div className="vl-support">自定义{typeLabel(t.webhook_type)}</div>
          ) : (
            <div className="vl-support">未设置通知</div>
          )}
        </>
      ),
    },
    {
      key: 'last',
      header: '上次巡检',
      width: '11.5rem',
      place: 'labelled',
      cell: (t) => (
        <>
          <div>{time(t.last_run_at)}</div>
          {t.last_status && (
            <Tag type={t.last_status === 'ok' ? 'green' : 'red'} size="sm">
              {t.last_status === 'ok' ? `命中 ${t.last_total}` : '执行异常'}
            </Tag>
          )}
        </>
      ),
    },
    {
      key: 'enabled',
      header: '状态',
      width: '7rem',
      place: 'labelled',
      cell: (t, narrow) => (
        <Toggle
          id={`monitor-${t.id}${narrow ? '-n' : ''}`}
          size="sm"
          aria-label={`启用监控 ${t.name}`}
          labelA="停用"
          labelB="启用"
          toggled={t.enabled}
          disabled={!canEdit || (toggleMutation.isPending && toggleMutation.variables?.id === t.id)}
          onToggle={(v: boolean) => {
            if (v !== t.enabled) toggleMutation.mutate({ id: t.id, enabled: v })
          }}
        />
      ),
    },
  ]

  const alertColumns: Column<MonitorAlert>[] = [
    { key: 'time', header: '告警时间', width: '11.5rem', place: 'labelled', cell: (al) => time(al.created_at) },
    {
      key: 'monitor',
      header: '监控任务',
      place: 'title',
      cell: (al) => <span className="vl-cell-name">{al.monitor_name}</span>,
    },
    { key: 'engine', header: '引擎', width: '7rem', place: 'plain', cell: (al) => <ProviderTag provider={al.provider} /> },
    {
      key: 'changes',
      header: '新增 / 字段变更',
      width: '20%',
      place: 'plain',
      cell: (al) => (
        <div className="flex flex-wrap items-center gap-1">
          {al.new_count > 0 && (
            <Tag type="blue" size="sm">
              新增 {al.new_count}
            </Tag>
          )}
          {al.changed_count > 0 && (
            <Tag type="warm-gray" size="sm">
              字段变更 {al.changed_count}
            </Tag>
          )}
          <span className="vl-support">共 {al.total_count} 条</span>
        </div>
      ),
    },
    {
      key: 'push',
      header: 'Webhook 推送',
      width: '8rem',
      place: 'labelled',
      cell: (al, narrow) =>
        al.notified ? (
          <Tag type="green" size="sm">
            已推送
          </Tag>
        ) : al.notify_error ? (
          <>
            <Tag type="red" size="sm">
              推送失败
            </Tag>
            {/* in words on the page: a tooltip cannot be reached by touch */}
            <div className={narrow ? 'vl-support break-all' : 'vl-support vl-clamp'} title={redact(al.notify_error)}>
              {redact(al.notify_error)}
            </div>
          </>
        ) : (
          <span className="vl-support">未配置</span>
        ),
    },
  ]

  return (
    <div className="vl-page">
      {view === 'channels' && (
        <section className="vl-panel">
          <div className="vl-panel-header">
            <h2 ref={heading} tabIndex={-1} className="vl-heading">
              通知渠道{channels ? `（${channels.length}）` : ''}
            </h2>
            {canEdit && (
              <Button size="sm" renderIcon={Add} onClick={() => setChannelOpen(true)}>
                添加渠道
              </Button>
            )}
          </div>
          <Body
            query={channelsQuery}
            failed="通知渠道加载失败"
            empty={
              <EmptyState icon={Email} title="暂无通知渠道">
                {canEdit ? '添加渠道后，监控任务可以直接复用。' : '当前账号为只读，暂时没有可查看的渠道。'}
              </EmptyState>
            }
          >
            {(rows) => (
              <DataList
                label="通知渠道"
                rows={rows}
                rowKey={(ch) => ch.id}
                columns={channelColumns}
                wideAt={44}
                actionsWidth="12rem"
                buttons={
                  canEdit
                    ? (ch) =>
                        testChannelMutation.isPending && testChannelMutation.variables === ch.id ? (
                          <InlineLoading className="w-auto" description="正在发送…" />
                        ) : (
                          <Button
                            kind="ghost"
                            size="sm"
                            renderIcon={SendAlt}
                            disabled={testChannelMutation.isPending}
                            onClick={() => testChannelMutation.mutate(ch.id)}
                          >
                            发送测试
                          </Button>
                        )
                    : undefined
                }
                menu={
                  canEdit
                    ? (ch) => <RowMenu actions={[{ text: '删除渠道', danger: true, onClick: () => setDeletingChannel(ch) }]} />
                    : undefined
                }
              />
            )}
          </Body>
        </section>
      )}

      {view === 'monitors' && (
        <section className="vl-panel">
          <div className="vl-panel-header">
            <h2 ref={heading} tabIndex={-1} className="vl-heading">
              巡检监控列表{tasks ? `（${tasks.length}）` : ''}
            </h2>
            {canEdit && (
              <Button size="sm" renderIcon={NotificationNew} onClick={() => setCreateOpen(true)}>
                新建监控
              </Button>
            )}
          </div>
          <Body
            query={tasksQuery}
            failed="监控任务加载失败"
            empty={
              <EmptyState icon={Radar} title="暂无定时监控任务">
                {canEdit ? '新建监控后，会按周期巡检并记录变更。' : '当前账号为只读，暂时没有可查看的任务。'}
              </EmptyState>
            }
          >
            {(rows) => (
              <DataList
                label="巡检监控列表"
                rows={rows}
                rowKey={(t) => t.id}
                columns={taskColumns}
                wideAt={60}
                actionsWidth="11.5rem"
                buttons={
                  canEdit
                    ? (t) =>
                        runMutation.isPending && runMutation.variables === t.id ? (
                          <InlineLoading className="w-auto" description="巡检中…" />
                        ) : (
                          <Button
                            kind="ghost"
                            size="sm"
                            renderIcon={PlayFilledAlt}
                            disabled={runMutation.isPending}
                            onClick={() => runMutation.mutate(t.id)}
                          >
                            立即巡检
                          </Button>
                        )
                    : undefined
                }
                menu={
                  canEdit
                    ? (t) => <RowMenu actions={[{ text: '删除监控', danger: true, onClick: () => setDeletingTask(t) }]} />
                    : undefined
                }
              />
            )}
          </Body>
        </section>
      )}

      {view === 'alerts' && (
        <section className="vl-panel">
          <div className="vl-panel-header">
            <h2 className="vl-heading">变更告警历史{alerts ? `（${alerts.length >= 50 ? '最近 50 条' : alerts.length}）` : ''}</h2>
          </div>
          <Body
            query={alertsQuery}
            failed="告警记录加载失败"
            empty={
              <EmptyState icon={Notification} title="暂无增量变更告警">
                监控任务发现新增资产或字段变化时，会记录在这里。
              </EmptyState>
            }
          >
            {(rows) => (
              <DataList
                label="变更告警历史"
                rows={rows}
                rowKey={(al) => al.id}
                columns={alertColumns}
                wideAt={60}
                actionsWidth="12.5rem"
                buttons={(al) => (
                  <>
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
                  </>
                )}
              />
            )}
          </Body>
        </section>
      )}

      <FormModal
        className="vl-assets-surface"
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
        className="vl-assets-surface"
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
        className="vl-assets-surface"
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
        className="vl-assets-surface"
        open={Boolean(detailAlert)}
        onClose={() => setDetailAlert(null)}
        title={`${detailAlert?.monitor_name} — 字段级变更明细`}
        cancelText="关闭"
        size="md"
      >
        {changeRecords.length === 0 ? (
          <p className="vl-support">暂无字段变更详情</p>
        ) : (
          changeRecords.map((rec) => (
            <section key={rec.asset_key} className="vl-change">
              <h3 className="vl-change-asset break-all font-mono">
                {rec.ip}:{rec.port} {rec.domain ? `(${rec.domain})` : ''}
              </h3>
              {rec.changes.map((ch) => (
                <div key={ch.field} className="vl-change-field">
                  <div className="vl-stat-label">{ch.label}</div>
                  <dl className="vl-change-values">
                    <dt>原值</dt>
                    <dd className="text-secondary">{ch.before || '—'}</dd>
                    <dt>新值</dt>
                    <dd>{ch.after || '—'}</dd>
                  </dl>
                </div>
              ))}
            </section>
          ))
        )}
      </FormModal>

      <ConfirmDelete
        open={Boolean(deletingTask)}
        title="删除监控"
        question={`确定要删除监控「${deletingTask?.name}」吗？`}
        consequence="它的基线快照和历史告警会一并删除，已加入台账的资产不受影响。删除后无法恢复。"
        pending={delMutation.isPending}
        onConfirm={() => deletingTask && delMutation.mutate(deletingTask.id)}
        onClose={() => setDeletingTask(null)}
      />

      <ConfirmDelete
        open={Boolean(deletingChannel)}
        title="删除通知渠道"
        question={`确定要删除通知渠道「${deletingChannel?.name}」吗？`}
        consequence={
          tasks
            ? `使用它的 ${tasks.filter((t) => t.channel_id === deletingChannel?.id).length} 个监控任务会保留，但不再经该渠道推送。删除后无法恢复。`
            : '使用它的监控任务会保留，但不再经该渠道推送。删除后无法恢复。'
        }
        pending={delChannelMutation.isPending}
        onConfirm={() => deletingChannel && delChannelMutation.mutate(deletingChannel.id)}
        onClose={() => setDeletingChannel(null)}
      />
    </div>
  )
}
