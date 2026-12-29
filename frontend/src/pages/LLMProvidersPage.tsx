import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BrainCircuit,
  CheckCircle2,
  Pencil,
  PlugZap,
  Plus,
  ShieldAlert,
  Star,
  Trash2,
  XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type {
  LLMProvider,
  LLMProviderInput,
  LLMTestResult,
  LLMVendorPreset,
} from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

interface FormState {
  name: string
  vendor: string
  protocol: 'openai' | 'anthropic'
  base_url: string
  api_key: string
  model: string
  temperature: number
  max_tokens: number
  timeout_sec: number
  enabled: boolean
  is_default: boolean
  description: string
}

// Mirrors the backend check: scheme/host are case-insensitive, path/query are case-sensitive.
function sameBaseURL(a: string, b: string): boolean {
  const norm = (raw: string): string | null => {
    try {
      const u = new URL(raw.trim())
      return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}?${u.search.replace(/^\?/, '')}`
    } catch {
      return null
    }
  }
  const na = norm(a)
  const nb = norm(b)
  return na !== null && na === nb
}

const DEFAULT_FORM: FormState = {
  name: '',
  vendor: 'openai',
  protocol: 'openai',
  base_url: 'https://api.openai.com/v1',
  api_key: '',
  model: 'gpt-4o-mini',
  temperature: 0.3,
  max_tokens: 2048,
  timeout_sec: 60,
  enabled: true,
  is_default: false,
  description: '',
}

export function LLMProvidersPage() {
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin'
  const qc = useQueryClient()

  const { data: vendors = [] } = useQuery({
    queryKey: ['llm-vendors'],
    queryFn: api.listLLMVendors,
  })

  const { data: providers = [], isLoading } = useQuery({
    queryKey: ['llm-providers'],
    queryFn: api.listLLMProviders,
  })

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<LLMProvider | null>(null)
  const [form, setForm] = useState<FormState>(DEFAULT_FORM)
  const [testingId, setTestingId] = useState<number | null>(null)
  const [testResults, setTestResults] = useState<Record<number, LLMTestResult>>({})

  const vendorMap = new Map<string, LLMVendorPreset>()
  vendors.forEach((v) => vendorMap.set(v.vendor, v))

  const currentPreset = vendorMap.get(form.vendor)

  const openCreateFromPreset = (preset?: LLMVendorPreset) => {
    setEditing(null)
    if (preset) {
      setForm({
        name: preset.display_name,
        vendor: preset.vendor,
        protocol: preset.protocol === 'anthropic' ? 'anthropic' : 'openai',
        base_url: preset.default_base_url,
        api_key: '',
        model: preset.suggested_models[0] || '',
        temperature: 0.3,
        max_tokens: 2048,
        timeout_sec: 60,
        enabled: true,
        is_default: providers.filter((p) => p.enabled).length === 0,
        description: '',
      })
    } else {
      setForm({
        ...DEFAULT_FORM,
        is_default: providers.filter((p) => p.enabled).length === 0,
      })
    }
    setDialogOpen(true)
  }

  const openEdit = (p: LLMProvider) => {
    setEditing(p)
    setForm({
      name: p.name,
      vendor: p.vendor,
      protocol: p.protocol === 'anthropic' ? 'anthropic' : 'openai',
      base_url: p.base_url,
      api_key: '',
      model: p.model,
      temperature: p.temperature,
      max_tokens: p.max_tokens,
      timeout_sec: p.timeout_sec,
      enabled: p.enabled,
      is_default: p.is_default,
      description: p.description || '',
    })
    setDialogOpen(true)
  }

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['llm-providers'] })
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: LLMProviderInput = {
        name: form.name.trim(),
        vendor: form.vendor,
        protocol: form.protocol,
        base_url: form.base_url.trim(),
        model: form.model.trim(),
        temperature: Number(form.temperature),
        max_tokens: Number(form.max_tokens),
        timeout_sec: Number(form.timeout_sec),
        enabled: form.enabled,
        is_default: form.enabled ? form.is_default : false,
        description: form.description.trim(),
      }
      if (form.api_key.trim() !== '') {
        payload.api_key = form.api_key.trim()
      }
      if (editing) {
        return api.updateLLMProvider(editing.id, payload)
      }
      return api.createLLMProvider(payload)
    },
    onSuccess: () => {
      toast.success(editing ? '模型配置已更新' : '模型配置已添加')
      setDialogOpen(false)
      invalidate()
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '保存失败')
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.deleteLLMProvider(id),
    onSuccess: () => {
      toast.success('已删除模型配置')
      invalidate()
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '删除失败')
    },
  })

  const setDefaultMutation = useMutation({
    mutationFn: (id: number) => api.setDefaultLLMProvider(id),
    onSuccess: () => {
      toast.success('已设为默认模型')
      invalidate()
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '设置默认失败')
    },
  })

  const handleTest = async (id: number) => {
    setTestingId(id)
    try {
      const res = await api.testLLMProvider(id)
      setTestResults((prev) => ({ ...prev, [id]: res }))
      if (res.connected) {
        toast.success(`连通性测试成功（${res.latency_ms} ms）`)
      } else {
        toast.error(res.message || '连通性测试失败')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '测试请求失败')
    } finally {
      setTestingId(null)
    }
  }

  const handleVendorChange = (nextVendor: string) => {
    const preset = vendorMap.get(nextVendor)
    if (!editing && preset) {
      setForm((prev) => ({
        ...prev,
        vendor: nextVendor,
        name: prev.name || preset.display_name,
        protocol: preset.protocol === 'anthropic' ? 'anthropic' : 'openai',
        base_url: preset.default_base_url,
        model: preset.suggested_models[0] || prev.model,
      }))
      return
    }
    setForm((prev) => ({ ...prev, vendor: nextVendor }))
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">大模型配置</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            统一管理 AI 助手可用的大模型接口，API Key 经 AES-256-GCM 加密存储，兼容 OpenAI 协议与 Anthropic 原生协议。
            对接本地 Ollama 或内网 vLLM 时，请在服务端环境变量中设置{' '}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
              VESPERLENS_ALLOW_PRIVATE_LLM=true
            </code>
            。
          </p>
        </div>
        {isAdmin && (
          <Button onClick={() => openCreateFromPreset()} className="gap-1.5">
            <Plus className="h-4 w-4" />
            添加模型
          </Button>
        )}
      </div>

      {!isAdmin && (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
          <ShieldAlert className="h-4 w-4 text-primary" />
          仅管理员可增删改大模型配置，当前展示已配置模型状态。
        </div>
      )}

      {isAdmin && vendors.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">快速添加主流厂商</CardTitle>
            <CardDescription className="text-xs">
              点击下方厂商模板可自动填充协议、默认 Base URL 与推荐模型名
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {vendors.map((v) => (
              <Button
                key={v.vendor}
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => openCreateFromPreset(v)}
                title={v.description}
              >
                <Plus className="h-3 w-3 text-muted-foreground" />
                {v.display_name}
                {v.is_local && (
                  <Badge variant="outline" className="ml-0.5 h-4 px-1 text-[10px]">
                    本地
                  </Badge>
                )}
              </Button>
            ))}
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            正在加载大模型配置...
          </CardContent>
        </Card>
      ) : providers.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <BrainCircuit className="h-10 w-10 text-muted-foreground/50" />
            <div className="space-y-1">
              <p className="text-sm font-medium">尚未配置任何大模型</p>
              <p className="text-xs text-muted-foreground">
                {isAdmin
                  ? '请点击上方「快速添加主流厂商」或「添加模型」开始配置，启用后即可使用 AI 助手。'
                  : '请联系管理员前往「大模型配置」添加并启用模型。'}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {providers.map((p) => {
            const preset = vendorMap.get(p.vendor)
            const testRes = testResults[p.id]
            return (
              <Card key={p.id} className={cn(!p.enabled && 'opacity-80')}>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="text-base">{p.name}</CardTitle>
                        {p.is_default && (
                          <Badge variant="default" className="gap-1 text-[10px]">
                            <Star className="h-2.5 w-2.5" />
                            默认
                          </Badge>
                        )}
                        <Badge variant={p.enabled ? 'success' : 'warning'} className="text-[10px]">
                          {p.enabled ? '已启用' : '已停用'}
                        </Badge>
                      </div>
                      <CardDescription className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span>{preset?.display_name || p.vendor}</span>
                        <span>·</span>
                        <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                          {p.protocol === 'anthropic' ? 'Anthropic 原生' : 'OpenAI 兼容'}
                        </Badge>
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-3 text-xs">
                  <div className="grid grid-cols-1 gap-2 rounded-md border bg-muted/25 p-3 sm:grid-cols-2">
                    <div className="space-y-0.5">
                      <div className="text-[11px] text-muted-foreground">模型名 (Model)</div>
                      <div className="truncate font-mono font-medium">{p.model}</div>
                    </div>
                    <div className="space-y-0.5">
                      <div className="text-[11px] text-muted-foreground">API Key</div>
                      <div className="truncate font-mono">
                        {p.has_key ? p.api_key_masked || '已配置' : '未配置（免 Key 本地/网关）'}
                      </div>
                    </div>
                    <div className="space-y-0.5 sm:col-span-2">
                      <div className="text-[11px] text-muted-foreground">Base URL</div>
                      <div className="truncate font-mono text-muted-foreground">{p.base_url}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground sm:col-span-2">
                      <span>Temperature: {p.temperature}</span>
                      <span>Max Tokens: {p.max_tokens}</span>
                      <span>超时: {p.timeout_sec}s</span>
                    </div>
                  </div>

                  {p.description && (
                    <p className="text-xs text-muted-foreground">{p.description}</p>
                  )}

                  {testRes && (
                    <div
                      className={cn(
                        'flex items-start gap-2 rounded-md border px-3 py-2 text-xs',
                        testRes.connected
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-destructive/30 bg-destructive/10 text-destructive'
                      )}
                    >
                      {testRes.connected ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      )}
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-medium">
                          {testRes.message}（{testRes.latency_ms} ms）
                        </div>
                        {testRes.reply && (
                          <div className="truncate font-mono text-[11px] opacity-90">
                            模型返回: {testRes.reply}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-xs"
                        disabled={testingId === p.id}
                        onClick={() => handleTest(p.id)}
                      >
                        <PlugZap className="h-3.5 w-3.5" />
                        {testingId === p.id ? '测试中...' : '测试连通性'}
                      </Button>
                      {p.enabled && !p.is_default && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1 text-xs"
                          disabled={setDefaultMutation.isPending}
                          onClick={() => setDefaultMutation.mutate(p.id)}
                        >
                          <Star className="h-3.5 w-3.5" />
                          设为默认
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-xs"
                        onClick={() => openEdit(p)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        编辑
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ml-auto h-8 gap-1 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={deleteMutation.isPending}
                        onClick={() => {
                          if (window.confirm(`确认删除模型配置「${p.name}」吗？`)) {
                            deleteMutation.mutate(p.id)
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        删除
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑大模型配置' : '添加大模型配置'}</DialogTitle>
            <DialogDescription>
              {currentPreset?.description || '支持 OpenAI 兼容协议与 Anthropic 原生 /v1/messages 协议'}
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              saveMutation.mutate()
            }}
            className="space-y-4"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="llm-vendor">厂商模板</Label>
                <select
                  id="llm-vendor"
                  value={form.vendor}
                  onChange={(e) => handleVendorChange(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
                >
                  {vendors.map((v) => (
                    <option key={v.vendor} value={v.vendor}>
                      {v.display_name}
                    </option>
                  ))}
                  {!vendors.some((v) => v.vendor === form.vendor) && (
                    <option value={form.vendor}>{form.vendor}</option>
                  )}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="llm-protocol">接口协议</Label>
                <select
                  id="llm-protocol"
                  value={form.protocol}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      protocol: e.target.value === 'anthropic' ? 'anthropic' : 'openai',
                    }))
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
                >
                  <option value="openai">OpenAI 兼容 (/chat/completions)</option>
                  <option value="anthropic">Anthropic 原生 (/v1/messages)</option>
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="llm-name">显示名称</Label>
                <Input
                  id="llm-name"
                  required
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="例如：DeepSeek 生产"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="llm-model">模型名 (Model ID)</Label>
                <Input
                  id="llm-model"
                  required
                  value={form.model}
                  onChange={(e) => setForm((prev) => ({ ...prev, model: e.target.value }))}
                  placeholder="例如：deepseek-chat / gpt-4o-mini"
                  className="font-mono text-xs"
                />
              </div>
            </div>

            {currentPreset && currentPreset.suggested_models.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-muted-foreground">推荐模型：</span>
                {currentPreset.suggested_models.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, model: m }))}
                    className={cn(
                      'rounded border px-1.5 py-0.5 font-mono transition-colors cursor-pointer',
                      form.model === m
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="llm-url">Base URL</Label>
              <Input
                id="llm-url"
                required
                value={form.base_url}
                onChange={(e) => setForm((prev) => ({ ...prev, base_url: e.target.value }))}
                placeholder="https://api.openai.com/v1"
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="llm-key">API Key</Label>
              <Input
                id="llm-key"
                type="password"
                autoComplete="off"
                value={form.api_key}
                onChange={(e) => setForm((prev) => ({ ...prev, api_key: e.target.value }))}
                placeholder={
                  editing
                    ? '留空保持现有 Key，输入 __CLEAR__ 清空'
                    : currentPreset?.requires_key === false
                    ? '本地模型或免密网关可留空'
                    : 'sk-...'
                }
                className="font-mono text-xs"
              />
              {editing?.has_key &&
                form.api_key.trim() === '' &&
                !sameBaseURL(form.base_url, editing.base_url) && (
                  <p className="text-xs text-amber-600">
                    已修改接口地址：为避免旧 Key 被发送到新地址，请重新输入 API Key（或输入 __CLEAR__ 清空）。
                  </p>
                )}
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="llm-temp">Temperature</Label>
                <Input
                  id="llm-temp"
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={form.temperature}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, temperature: Number(e.target.value) }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="llm-max-tokens">Max Tokens</Label>
                <Input
                  id="llm-max-tokens"
                  type="number"
                  min={128}
                  max={32768}
                  step={128}
                  value={form.max_tokens}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, max_tokens: Number(e.target.value) }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="llm-timeout">超时（秒）</Label>
                <Input
                  id="llm-timeout"
                  type="number"
                  min={5}
                  max={180}
                  value={form.timeout_sec}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, timeout_sec: Number(e.target.value) }))
                  }
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="llm-desc">备注（可选）</Label>
              <Input
                id="llm-desc"
                value={form.description}
                onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                placeholder="例如：内网推理节点 / 团队主力模型"
              />
            </div>

            <div className="flex flex-wrap items-center gap-6 pt-1">
              <div className="flex items-center gap-2">
                <Switch
                  checked={form.enabled}
                  onCheckedChange={(checked) =>
                    setForm((prev) => ({
                      ...prev,
                      enabled: checked,
                      is_default: checked ? prev.is_default : false,
                    }))
                  }
                />
                <span className="text-xs">启用该模型</span>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  checked={form.is_default}
                  disabled={!form.enabled}
                  onCheckedChange={(checked) =>
                    setForm((prev) => ({ ...prev, is_default: checked }))
                  }
                />
                <span className="text-xs">设为默认模型</span>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? '保存中...' : '保存配置'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
