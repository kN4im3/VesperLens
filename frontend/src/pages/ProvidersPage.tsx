import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, InlineNotification, Tag, TextArea, TextInput, Toggle } from '@carbon/react'
import { ConnectionSignal, Save } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { ProviderConfig, QuotaInfo } from '@/types'
import { PageHeader } from '@/components/common/PageHeader'

export function ProvidersPage() {
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin'
  const qc = useQueryClient()

  const { data: providers } = useQuery({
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

      <div className="vl-card-grid">
        {providers?.map((p) => (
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
      </div>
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
    <section className="vl-panel">
      <div className="vl-panel-header">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="vl-heading">{provider.display_name}</h2>
            <Tag type="outline" size="sm">
              {provider.name === 'quake' ? 'API v3' : provider.name === 'fofa' ? 'API v1' : 'API v2'}
            </Tag>
            {!enabled && <Tag type="warm-gray" size="sm">已关闭</Tag>}
            {provider.key_count > 1 && <Tag type="green" size="sm">{provider.key_count} Key 轮询池</Tag>}
          </div>
          <p className="m-0 mt-1 text-xs text-secondary">{provider.description}</p>
        </div>
        <Toggle
          id={`enable-${provider.name}`}
          size="sm"
          aria-label={`启用 ${provider.display_name}`}
          hideLabel
          labelA="已关闭"
          labelB="已启用"
          toggled={enabled}
          disabled={!isAdmin}
          onToggle={setEnabled}
        />
      </div>

      <div className="vl-panel-body flex flex-col gap-4">
        <div className="text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <span className={cn('vl-dot', !enabled ? 'vl-dot--warning' : quota?.connected && 'vl-dot--success')} />
              {!enabled
                ? '当前引擎已关闭，资产测绘、ICP 反查与企业聚合中将自动跳过该引擎'
                : quota?.connected
                ? 'API 连通正常'
                : quota?.message || '未配置或未测试'}
            </span>
            {quota?.plan && <Tag type="gray" size="sm">{quota.plan}</Tag>}
          </div>

          {quota?.connected && (
            <dl className="m-0 mt-4 grid grid-cols-3 gap-2">
              {[
                ['总可用积分', quota.remaining_credits],
                ['月度 / 常规', quota.monthly_credits],
                ['永久 / 扩展', quota.persistent_credits],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="vl-stat-label">{label}</dt>
                  <dd className="vl-heading m-0 tabular-nums">{value.toLocaleString()}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        <TextInput
          id={`base-${provider.name}`}
          labelText="API Base URL"
          value={baseURL}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setBaseURL(e.target.value)}
          disabled={!isAdmin}
          className="font-mono"
        />

        <TextArea
          id={`key-${provider.name}`}
          labelText={
            provider.name === 'quake'
              ? 'X-QuakeToken（支持每行一个多 Key 轮询）'
              : provider.name === 'fofa'
              ? 'FOFA Key 或 email:key（支持每行一个多 Key 轮询）'
              : 'ZoomEye API-KEY（支持每行一个多 Key 轮询）'
          }
          helperText={provider.has_key ? `已配置: ${provider.api_key_masked}` : undefined}
          // One line like the fields around it; grows as more keys are pasted.
          rows={Math.min(6, apiKey.split('\n').length)}
          value={apiKey}
          onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setApiKey(e.target.value)}
          disabled={!isAdmin}
          placeholder={
            provider.has_key ? '留空不变；填写则覆盖现有 Key' : provider.name === 'fofa' ? 'Key 或 email:key' : '粘贴 API Key'
          }
        />

        <div>
          <TextInput
            id={`timeout-${provider.name}`}
            labelText="请求超时时间（秒）"
            type="number"
            min={5}
            max={120}
            value={timeoutSec}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTimeoutSec(Number(e.target.value))}
            disabled={!isAdmin}
          />
        </div>

        {isAdmin && (
          <div className="mt-auto flex justify-end gap-2">
            <Button
              kind="tertiary"
              size="md"
              renderIcon={ConnectionSignal}
              disabled={testMutation.isPending || !provider.has_key}
              onClick={() => testMutation.mutate()}
            >
              {testMutation.isPending ? '测试中...' : '测试连通性'}
            </Button>
            <Button size="md" renderIcon={Save} disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              {saveMutation.isPending ? '保存中...' : '保存配置'}
            </Button>
          </div>
        )}
      </div>
    </section>
  )
}
