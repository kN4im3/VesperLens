import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, XCircle, PlugZap, Save, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { ProviderConfig, QuotaInfo } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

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
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold">测绘引擎</h1>
      </div>

      {!isAdmin && (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
          <ShieldAlert className="h-4 w-4 text-primary" />
          仅管理员可修改 API Key 配置。
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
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
    <Card className={cn(!enabled && 'border-amber-500/45')}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <span>{provider.display_name}</span>
              <Badge
                variant={
                  provider.name === 'quake'
                    ? 'quake'
                    : provider.name === 'fofa'
                    ? 'fofa'
                    : 'zoomeye'
                }
              >
                {provider.name === 'quake' ? 'API v3' : provider.name === 'fofa' ? 'API v1' : 'API v2'}
              </Badge>
              {!enabled && <Badge variant="warning">已关闭</Badge>}
              {provider.key_count > 1 && (
                <Badge variant="success">{provider.key_count} Key 轮询池</Badge>
              )}
            </CardTitle>
            <CardDescription className="mt-1 text-xs">{provider.description}</CardDescription>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Label
              htmlFor={`enable-${provider.name}`}
              className={cn(
                'text-xs whitespace-nowrap',
                enabled ? 'text-muted-foreground' : 'font-medium text-amber-600 dark:text-amber-300'
              )}
            >
              {enabled ? '已启用' : '已关闭'}
            </Label>
            <Switch
              id={`enable-${provider.name}`}
              checked={enabled}
              disabled={!isAdmin}
              onCheckedChange={setEnabled}
            />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Quota Status Box */}
        <div
          className={cn(
            'rounded-lg p-3.5 text-xs',
            !enabled
              ? 'border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              : 'bg-muted/40'
          )}
        >
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-medium">
              {!enabled ? (
                <>
                  <XCircle className="h-4 w-4 text-amber-400" />
                  <span>当前引擎已关闭，资产测绘、ICP 反查与企业聚合中将自动跳过该引擎</span>
                </>
              ) : quota?.connected ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  <span className="text-emerald-400">API 连通正常</span>
                </>
              ) : (
                <>
                  <XCircle className="h-4 w-4 text-muted-foreground" />
                  <span className="text-muted-foreground">{quota?.message || '未配置或未测试'}</span>
                </>
              )}
            </span>
            {quota?.plan && <Badge variant="secondary">{quota.plan}</Badge>}
          </div>

          {quota?.connected && (
            <div className="mt-3 grid grid-cols-3 gap-2 border-t pt-2.5 tabular-nums">
              <div>
                <div className="text-xs text-muted-foreground">总可用积分</div>
                <div className="text-sm font-semibold text-primary">
                  {quota.remaining_credits.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">月度 / 常规</div>
                <div className="text-sm font-semibold">{quota.monthly_credits.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">永久 / 扩展</div>
                <div className="text-sm font-semibold">{quota.persistent_credits.toLocaleString()}</div>
              </div>
            </div>
          )}
        </div>

        {/* Config Form */}
        <div className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs">API Base URL</Label>
            <Input
              value={baseURL}
              onChange={(e) => setBaseURL(e.target.value)}
              disabled={!isAdmin}
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label className="text-xs">
                {provider.name === 'quake'
                  ? 'X-QuakeToken（支持每行一个多 Key 轮询）'
                  : provider.name === 'fofa'
                  ? 'FOFA Key 或 email:key（支持每行一个多 Key 轮询）'
                  : 'ZoomEye API-KEY（支持每行一个多 Key 轮询）'}
              </Label>
              {provider.has_key && (
                <span className="font-mono text-[11px] text-muted-foreground">
                  已配置: {provider.api_key_masked}
                </span>
              )}
            </div>
            <textarea
              rows={2}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              disabled={!isAdmin}
              placeholder={
                provider.has_key
                  ? '留空保持当前 Key 池不变；粘贴新 Key（每行一个）将覆盖保存'
                  : provider.name === 'fofa'
                  ? '粘贴 FOFA Key（或 email:key），可换行填写多个 Key 自动轮询'
                  : '粘贴第三方平台 API Key，可换行填写多个 Key 自动轮询'
              }
              className="w-full rounded-md border border-input bg-background/70 p-2 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs">请求超时时间（秒）</Label>
            <Input
              type="number"
              min={5}
              max={120}
              value={timeoutSec}
              onChange={(e) => setTimeoutSec(Number(e.target.value))}
              disabled={!isAdmin}
              className="w-32 font-mono text-xs"
            />
          </div>
        </div>

        {isAdmin && (
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              variant="outline"
              size="sm"
              disabled={testMutation.isPending || !provider.has_key}
              onClick={() => testMutation.mutate()}
            >
              <PlugZap className="h-3.5 w-3.5" />
              {testMutation.isPending ? '测试中...' : '测试连通性'}
            </Button>
            <Button size="sm" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              <Save className="h-3.5 w-3.5" />
              {saveMutation.isPending ? '保存中...' : '保存配置'}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
