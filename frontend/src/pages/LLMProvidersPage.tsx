import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  InlineNotification,
  PasswordInput,
  Select,
  SelectItem,
  SelectableTag,
  Tag,
  TextInput,
  Toggle,
} from '@carbon/react'
import { Add, Connect, Edit, Star, TrashCan } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type {
  LLMProvider,
  LLMProviderInput,
  LLMTestResult,
  LLMVendorPreset,
} from '@/types'
import { FormModal } from '@/components/common/FormModal'
import { PageHeader } from '@/components/common/PageHeader'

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
    <div className="vl-page">
      <PageHeader
        title="大模型配置"
        description={
          <>
            统一管理 AI 助手可用的大模型接口，API Key 经 AES-256-GCM 加密存储，兼容 OpenAI 协议与 Anthropic 原生协议。
            对接本地 Ollama 或内网 vLLM 时，请在服务端环境变量中设置 <code className="font-mono">VESPERLENS_ALLOW_PRIVATE_LLM=true</code>。
          </>
        }
      >
        {isAdmin && (
          <Button size="md" renderIcon={Add} onClick={() => openCreateFromPreset()}>
            添加模型
          </Button>
        )}
      </PageHeader>

      {!isAdmin && (
        <InlineNotification
          kind="info"
          lowContrast
          hideCloseButton
          title="只读"
          subtitle="仅管理员可增删改大模型配置，当前展示已配置模型状态。"
          className="!max-w-full"
        />
      )}

      {isAdmin && vendors.length > 0 && (
        <section className="vl-panel">
          <div className="vl-panel-header">
            <div>
              <h2 className="vl-heading">快速添加主流厂商</h2>
              <p className="m-0 mt-1 text-xs text-secondary">点击下方厂商模板可自动填充协议、默认 Base URL 与推荐模型名</p>
            </div>
          </div>
          <div className="vl-panel-body flex flex-wrap gap-2">
            {vendors.map((v) => (
              <Button
                key={v.vendor}
                kind="tertiary"
                size="sm"
                renderIcon={Add}
                title={v.description}
                onClick={() => openCreateFromPreset(v)}
              >
                {v.display_name}
                {v.is_local ? '（本地）' : ''}
              </Button>
            ))}
          </div>
        </section>
      )}

      {isLoading ? (
        <div className="vl-panel vl-empty">正在加载大模型配置...</div>
      ) : providers.length === 0 ? (
        <div className="vl-panel vl-empty">
          <p className="m-0">尚未配置任何大模型</p>
          <p className="m-0 text-xs">
            {isAdmin
              ? '请点击上方「快速添加主流厂商」或「添加模型」开始配置，启用后即可使用 AI 助手。'
              : '请联系管理员前往「大模型配置」添加并启用模型。'}
          </p>
        </div>
      ) : (
        <div className="vl-card-grid">
          {providers.map((p) => {
            const preset = vendorMap.get(p.vendor)
            const testRes = testResults[p.id]
            return (
              <section key={p.id} className="vl-panel">
                <div className="vl-panel-header">
                  <div className="flex min-w-0 flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="vl-heading">{p.name}</h2>
                      {p.is_default && <Tag type="blue" size="sm">默认</Tag>}
                      <Tag type={p.enabled ? 'green' : 'gray'} size="sm">{p.enabled ? '已启用' : '已停用'}</Tag>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-secondary">
                      <span>{preset?.display_name || p.vendor}</span>
                      <Tag type="outline" size="sm">{p.protocol === 'anthropic' ? 'Anthropic 原生' : 'OpenAI 兼容'}</Tag>
                    </div>
                  </div>
                </div>

                <div className="vl-panel-body flex flex-col gap-3 text-xs">
                  <dl className="m-0 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="min-w-0">
                      <dt className="vl-stat-label">模型名 (Model)</dt>
                      <dd className="m-0 truncate font-mono text-sm">{p.model}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="vl-stat-label">API Key</dt>
                      <dd className="m-0 truncate font-mono text-sm">
                        {p.has_key ? p.api_key_masked || '已配置' : '未配置（免 Key 本地/网关）'}
                      </dd>
                    </div>
                    <div className="min-w-0 sm:col-span-2">
                      <dt className="vl-stat-label">Base URL</dt>
                      <dd className="m-0 truncate font-mono text-sm">{p.base_url}</dd>
                    </div>
                  </dl>
                  <div className="flex flex-wrap items-center gap-4 text-helper">
                    <span>Temperature: {p.temperature}</span>
                    <span>Max Tokens: {p.max_tokens}</span>
                    <span>超时: {p.timeout_sec}s</span>
                  </div>

                  {p.description && <p className="m-0 text-secondary">{p.description}</p>}

                  {testRes && (
                    <InlineNotification
                      kind={testRes.connected ? 'success' : 'error'}
                      lowContrast
                      hideCloseButton
                      title={`${testRes.message}（${testRes.latency_ms} ms）`}
                      subtitle={testRes.reply ? `模型返回: ${testRes.reply}` : ''}
                      className="!max-w-full"
                    />
                  )}

                  {isAdmin && (
                    <div className="mt-auto flex flex-wrap items-center gap-1">
                      <Button
                        kind="tertiary"
                        size="sm"
                        renderIcon={Connect}
                        disabled={testingId === p.id}
                        onClick={() => handleTest(p.id)}
                      >
                        {testingId === p.id ? '测试中...' : '测试连通性'}
                      </Button>
                      {p.enabled && !p.is_default && (
                        <Button
                          kind="ghost"
                          size="sm"
                          renderIcon={Star}
                          disabled={setDefaultMutation.isPending}
                          onClick={() => setDefaultMutation.mutate(p.id)}
                        >
                          设为默认
                        </Button>
                      )}
                      <Button kind="ghost" size="sm" renderIcon={Edit} onClick={() => openEdit(p)}>
                        编辑
                      </Button>
                      <Button
                        kind="danger--ghost"
                        size="sm"
                        renderIcon={TrashCan}
                        className="ml-auto"
                        disabled={deleteMutation.isPending}
                        onClick={() => {
                          if (window.confirm(`确认删除模型配置「${p.name}」吗？`)) {
                            deleteMutation.mutate(p.id)
                          }
                        }}
                      >
                        删除
                      </Button>
                    </div>
                  )}
                </div>
              </section>
            )
          })}
        </div>
      )}

      <FormModal
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editing ? '编辑大模型配置' : '添加大模型配置'}
        description={currentPreset?.description || '支持 OpenAI 兼容协议与 Anthropic 原生 /v1/messages 协议'}
        size="md"
        onSubmit={() => saveMutation.mutate()}
        submitText={saveMutation.isPending ? '保存中...' : '保存配置'}
        submitDisabled={saveMutation.isPending}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            id="llm-vendor"
            labelText="厂商模板"
            value={form.vendor}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => handleVendorChange(e.target.value)}
          >
            {vendors.map((v) => (
              <SelectItem key={v.vendor} value={v.vendor} text={v.display_name} />
            ))}
            {!vendors.some((v) => v.vendor === form.vendor) && <SelectItem value={form.vendor} text={form.vendor} />}
          </Select>
          <Select
            id="llm-protocol"
            labelText="接口协议"
            value={form.protocol}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
              setForm((prev) => ({ ...prev, protocol: e.target.value === 'anthropic' ? 'anthropic' : 'openai' }))
            }
          >
            <SelectItem value="openai" text="OpenAI 兼容 (/chat/completions)" />
            <SelectItem value="anthropic" text="Anthropic 原生 (/v1/messages)" />
          </Select>
          <TextInput
            id="llm-name"
            labelText="显示名称"
            required
            placeholder="例如：DeepSeek 生产"
            value={form.name}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setForm((prev) => ({ ...prev, name: e.target.value }))
            }
          />
          <TextInput
            id="llm-model"
            labelText="模型名 (Model ID)"
            required
            placeholder="例如：deepseek-chat / gpt-4o-mini"
            value={form.model}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setForm((prev) => ({ ...prev, model: e.target.value }))
            }
          />
        </div>

        {currentPreset && currentPreset.suggested_models.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-secondary">推荐模型：</span>
            {currentPreset.suggested_models.map((m) => (
              <SelectableTag
                key={m}
                size="sm"
                text={m}
                selected={form.model === m}
                onChange={() => setForm((prev) => ({ ...prev, model: m }))}
              />
            ))}
          </div>
        )}

        <div className="grid items-start gap-4 sm:grid-cols-2">
          <TextInput
            id="llm-url"
            labelText="Base URL"
            required
            placeholder="https://api.openai.com/v1"
            value={form.base_url}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setForm((prev) => ({ ...prev, base_url: e.target.value }))
            }
          />

        <PasswordInput
          id="llm-key"
          labelText="API Key"
          autoComplete="off"
          showPasswordLabel="显示"
          hidePasswordLabel="隐藏"
          value={form.api_key}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm((prev) => ({ ...prev, api_key: e.target.value }))}
          placeholder={
            editing
              ? '留空保持现有 Key，输入 __CLEAR__ 清空'
              : currentPreset?.requires_key === false
              ? '本地模型或免密网关可留空'
              : 'sk-...'
          }
          warn={Boolean(
            editing?.has_key && form.api_key.trim() === '' && !sameBaseURL(form.base_url, editing.base_url)
          )}
          warnText="已修改接口地址：为避免旧 Key 被发送到新地址，请重新输入 API Key（或输入 __CLEAR__ 清空）。"
        />
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <TextInput
            id="llm-temp"
            labelText="Temperature"
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={form.temperature}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setForm((prev) => ({ ...prev, temperature: Number(e.target.value) }))
            }
          />
          <TextInput
            id="llm-max-tokens"
            labelText="Max Tokens"
            type="number"
            min={128}
            max={32768}
            step={128}
            value={form.max_tokens}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setForm((prev) => ({ ...prev, max_tokens: Number(e.target.value) }))
            }
          />
          <TextInput
            id="llm-timeout"
            labelText="超时（秒）"
            type="number"
            min={5}
            max={180}
            value={form.timeout_sec}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setForm((prev) => ({ ...prev, timeout_sec: Number(e.target.value) }))
            }
          />
        </div>

          <TextInput
            id="llm-desc"
            labelText="备注（可选）"
            placeholder="例如：内网推理节点 / 团队主力模型"
            value={form.description}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setForm((prev) => ({ ...prev, description: e.target.value }))
            }
          />

        <div className="flex flex-wrap items-center gap-8">
          <Toggle
            id="llm-enabled"
            size="sm"
            labelText="启用该模型"
            labelA="否"
            labelB="是"
            toggled={form.enabled}
            onToggle={(checked: boolean) =>
              setForm((prev) => ({ ...prev, enabled: checked, is_default: checked ? prev.is_default : false }))
            }
          />
          <Toggle
            id="llm-default"
            size="sm"
            labelText="设为默认模型"
            labelA="否"
            labelB="是"
            disabled={!form.enabled}
            toggled={form.is_default}
            onToggle={(checked: boolean) => setForm((prev) => ({ ...prev, is_default: checked }))}
          />
        </div>
      </FormModal>
    </div>
  )
}
