import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, InlineNotification, Tag, TextArea, TextInput, Toggle } from '@carbon/react'
import { CheckmarkFilled, ConnectionSignal, PendingFilled, Save, SubtractAlt, WarningFilled } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'
import type { ProviderConfig, QuotaInfo } from '@/types'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/EmptyState'
import { QueryBody } from '@/components/common/LoadStates'
import { Status } from '@/components/common/Status'

export function ProvidersPage() {
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin'
  const qc = useQueryClient()

  const providersQuery = useQuery({
    queryKey: ['providers'],
    queryFn: api.listProviders,
  })

  const { data: quotas } = useQuery({
    queryKey: ['provider-quotas'],
    queryFn: api.getQuotas,
  })

  const quotaMap = new Map<string, QuotaInfo>()
  quotas?.forEach((q) => quotaMap.set(q.provider, q))

  return (
    <div className="vl-page">
      <PageHeader title="测绘引擎" description="配置各测绘引擎的接口地址与 API Key，查看连通状态和剩余积分。" />

      {!isAdmin && (
        <InlineNotification kind="info" lowContrast hideCloseButton title="仅管理员可修改 API Key 配置。" />
      )}

      <QueryBody
        query={providersQuery}
        failed="引擎配置读取失败"
        empty={<EmptyState icon={ConnectionSignal} title="没有可配置的引擎" panel />}
      >
        {(providers) => (
          <>
            {providers.map((p) => (
              <ProviderCard
                key={p.name}
                provider={p}
                quota={quotaMap.get(p.name)}
                isAdmin={isAdmin}
                onUpdated={() => {
                  qc.invalidateQueries({ queryKey: ['providers'] })
                  qc.invalidateQueries({ queryKey: ['provider-quotas'] })
                  qc.invalidateQueries({ queryKey: ['dashboard-stats'] })
                }}
              />
            ))}
          </>
        )}
      </QueryBody>
    </div>
  )
}

function ProviderCard({
  provider,
  quota,
  isAdmin,
  onUpdated,
}: {
  provider: ProviderConfig
  quota?: QuotaInfo
  isAdmin: boolean
  onUpdated: () => void
}) {
  const [baseURL, setBaseURL] = useState(provider.base_url)
  const [apiKey, setApiKey] = useState('')
  const [timeoutSec, setTimeoutSec] = useState(provider.timeout_sec)
  const [enabled, setEnabled] = useState(provider.enabled)

  useEffect(() => {
    setBaseURL(provider.base_url)
    setTimeoutSec(provider.timeout_sec)
    setEnabled(provider.enabled)
  }, [provider.base_url, provider.timeout_sec, provider.enabled])

  const dirty =
    baseURL !== provider.base_url || apiKey !== '' || Number(timeoutSec) !== provider.timeout_sec || enabled !== provider.enabled
  const state = !provider.enabled
    ? { tone: 'muted', icon: SubtractAlt, text: '已关闭' } as const
    : quota?.connected
    ? { tone: 'success', icon: CheckmarkFilled, text: '连通正常' } as const
    : quota?.message
    ? { tone: 'error', icon: WarningFilled, text: '连接异常' } as const
    : { tone: 'muted', icon: PendingFilled, text: '未配置或未测试' } as const

  const saveMutation = useMutation({
    mutationFn: () =>
      api.updateProvider(provider.name, {
        base_url: baseURL,
        api_key: apiKey,
        timeout_sec: Number(timeoutSec),
        enabled,
      }),
    onSuccess: () => {
      toast.success(`${provider.display_name} 配置已加密保存`)
      setApiKey('')
      onUpdated()
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const testMutation = useMutation({
    mutationFn: () => api.testProvider(provider.name),
    onSuccess: (res) => {
      if (res.connected) {
        toast.success(`${provider.display_name} 连通测试成功，剩余积分 ${res.remaining_credits.toLocaleString()}`)
      } else {
        toast.error(`${provider.display_name} 连通失败: ${res.message}`)
      }
      onUpdated()
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <section className="vl-panel" aria-label={provider.display_name}>
      <div className="vl-panel-header">
        <div className="min-w-0 flex-1">
          <div className="vl-inline">
            <h2 className="vl-heading">{provider.display_name}</h2>
            <Tag type="outline" size="sm">
              {provider.name === 'quake' ? 'API v3' : provider.name === 'fofa' ? 'API v1' : 'API v2'}
            </Tag>
            {provider.key_count > 1 && <Tag type="green" size="sm">{provider.key_count} Key 轮询池</Tag>}
            <Status tone={state.tone} icon={state.icon}>
              {state.text}
            </Status>
          </div>
          <p className="vl-support">{provider.description}</p>
        </div>
        <Toggle
          id={`enable-${provider.name}`}
          size="sm"
          aria-label={`启用 ${provider.display_name}`}
          hideLabel
          labelA="停用"
          labelB="启用"
          toggled={enabled}
          disabled={!isAdmin}
          onToggle={setEnabled}
        />
      </div>

      <div className="vl-panel-body vl-form">
        {!provider.enabled ? (
          <p className="vl-support">当前引擎已关闭，资产测绘、ICP 反查与企业聚合中会自动跳过它。</p>
        ) : (
          !quota?.connected && quota?.message && <p className="vl-support text-error break-words">{quota.message}</p>
        )}

        {quota?.connected && (
          <dl className="vl-facts vl-facts--figures">
            {[
              ['总可用积分', quota.remaining_credits.toLocaleString()],
              ['月度 / 常规', quota.monthly_credits.toLocaleString()],
              ['永久 / 扩展', quota.persistent_credits.toLocaleString()],
              ...(quota.plan ? [['套餐', quota.plan]] : []),
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="vl-stat-label">{label}</dt>
                <dd className="vl-heading">{value}</dd>
              </div>
            ))}
          </dl>
        )}

        {!isAdmin ? (
          <dl className="vl-facts">
            <div>
              <dt className="vl-stat-label">API Base URL</dt>
              <dd className="font-mono">{provider.base_url}</dd>
            </div>
            <div>
              <dt className="vl-stat-label">API Key</dt>
              <dd className="font-mono">{provider.has_key ? provider.api_key_masked : '未配置'}</dd>
            </div>
            <div>
              <dt className="vl-stat-label">请求超时</dt>
              <dd>{provider.timeout_sec} 秒</dd>
            </div>
          </dl>
        ) : (
          <div className="vl-fields vl-fields--engine">
            <TextInput
              id={`base-${provider.name}`}
              labelText="API Base URL"
              value={baseURL}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setBaseURL(e.target.value)}
              className="font-mono"
            />
            <TextArea
              id={`key-${provider.name}`}
              labelText={
                provider.name === 'quake'
                  ? 'X-QuakeToken（每行一个，可多 Key 轮询）'
                  : provider.name === 'fofa'
                  ? 'FOFA Key 或 email:key（每行一个）'
                  : 'ZoomEye API-KEY（每行一个）'
              }
              helperText={provider.has_key ? `已配置: ${provider.api_key_masked}` : undefined}
              // One line like the fields around it; grows as more keys are pasted.
              rows={Math.min(6, apiKey.split('\n').length)}
              value={apiKey}
              onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setApiKey(e.target.value)}
              placeholder={
                provider.has_key ? '留空不变；填写则覆盖现有 Key' : provider.name === 'fofa' ? 'Key 或 email:key' : '粘贴 API Key'
              }
            />
            <TextInput
              id={`timeout-${provider.name}`}
              labelText="超时（秒）"
              type="number"
              min={5}
              max={120}
              value={timeoutSec}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTimeoutSec(Number(e.target.value))}
            />
          </div>
        )}
      </div>

      {isAdmin && (
        <div className="vl-panel-footer">
          {dirty && (
            <p className="vl-support" role="status">
              有未保存的修改，测试使用已保存的配置
            </p>
          )}
          <Button
            kind="ghost"
            size="md"
            renderIcon={ConnectionSignal}
            disabled={testMutation.isPending || !provider.has_key}
            onClick={() => testMutation.mutate()}
          >
            {testMutation.isPending ? '测试中...' : '测试连通性'}
          </Button>
          <Button
            kind={dirty ? 'primary' : 'tertiary'}
            size="md"
            renderIcon={Save}
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? '保存中...' : '保存配置'}
          </Button>
        </div>
      )}
    </section>
  )
}
