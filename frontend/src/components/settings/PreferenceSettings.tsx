import { useEffect, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  RadioButton,
  RadioButtonGroup,
  TextInput,
  Toggle,
  SelectableTag,
} from '@carbon/react'
import { Save, TrashCan } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'
import type { ThemeMode } from '@/lib/theme'
import { PageHeader } from '@/components/common/PageHeader'
import { ConfirmDelete } from '@/components/common/ConfirmDelete'
import { LoadFailed, Loading } from '@/components/common/LoadStates'

const DEFAULTS: Record<string, string> = {
  proxy_url: '',
  enable_query_cache: 'true',
  cache_ttl_minutes: '1440',
  max_page_size: '100',
  viewer_max_size: '20',
  max_export_rows: '2000',
  icp_api_url: '',
  icp_api_header: 'Authorization',
  icp_api_token: '',
}

/** A named group of fields, with what saving or undoing it does underneath. */
function Section({ title, hint, footer, children }: { title: string; hint?: ReactNode; footer?: ReactNode; children: ReactNode }) {
  return (
    <section className="vl-panel">
      <div className="vl-panel-header">
        <div className="min-w-0">
          <h2 className="vl-heading">{title}</h2>
          {hint && <p className="vl-support">{hint}</p>}
        </div>
      </div>
      <div className="vl-panel-body vl-form">{children}</div>
      {footer && <div className="vl-panel-footer">{footer}</div>}
    </section>
  )
}

export function PreferenceSettings() {
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin'
  const { themeMode, setThemeMode } = useAuthStore()

  const [confirm, setConfirm] = useState<'cache' | 'token' | null>(null)
  const [form, setForm] = useState<Record<string, string>>(DEFAULTS)

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
    enabled: isAdmin,
  })
  const settings = settingsQuery.data

  useEffect(() => {
    if (settings) {
      setForm((prev) => ({
        ...prev,
        ...settings,
        icp_api_token: '',
      }))
    }
  }, [settings])

  const saveMutation = useMutation({
    mutationFn: () => api.updateSettings(form),
    onSuccess: () => {
      toast.success('全局系统配置已更新')
      qc.invalidateQueries({ queryKey: ['settings'] })
      qc.invalidateQueries({ queryKey: ['audit-logs'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const clearCacheMutation = useMutation({
    mutationFn: api.clearCache,
    onSuccess: (res) => {
      setConfirm(null)
      toast.success(`已清理本地查询缓存 ${res.cleared} 条`)
      qc.invalidateQueries({ queryKey: ['audit-logs'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const clearTokenMutation = useMutation({
    mutationFn: () => api.updateSettings({ icp_api_token: '__CLEAR__' }),
    onSuccess: () => {
      setConfirm(null)
      toast.success('已清除 ICP 接口 Token')
      qc.invalidateQueries({ queryKey: ['settings'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const saved: Record<string, string> = { ...DEFAULTS, ...settings, icp_api_token: '' }
  const dirty = Boolean(settings) && Object.keys(form).some((k) => form[k] !== saved[k])
  const save = (label: string) => (
    <>
      {dirty && (
        <p className="vl-support" role="status">
          有未保存的修改
        </p>
      )}
      <Button size="md" renderIcon={Save} disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
        {saveMutation.isPending ? '保存中…' : label}
      </Button>
    </>
  )

  return (
    <div className="vl-page">
      <PageHeader title="偏好与缓存" description="界面主题、网络代理、查询缓存与条数限制。" />

      <Section title="外观" hint="只影响当前浏览器。">
        <RadioButtonGroup
          legendText="主题（IBM Carbon 默认主题）"
          name="theme-mode"
          valueSelected={themeMode}
          onChange={(value) => setThemeMode(value as ThemeMode)}
        >
          <RadioButton id="theme-light" labelText="浅色" value="light" />
          <RadioButton id="theme-dark" labelText="深色" value="dark" />
          <RadioButton id="theme-system" labelText="跟随系统" value="system" />
        </RadioButtonGroup>
      </Section>

      {/* Platform-wide settings, administrators only. The fields wait for the saved values: saving the
          defaults over them would be a change nobody asked for. */}
      {isAdmin &&
        (!settings ? (
          <section className="vl-panel">
            {settingsQuery.error ? (
              <LoadFailed title="系统设置读取失败" error={settingsQuery.error} retry={settingsQuery.refetch} />
            ) : (
              <Loading />
            )}
          </section>
        ) : (
          <>
            <Section title="查询与缓存" hint="对整个平台生效。" footer={save('保存系统设置')}>
              <Toggle
                id="set-cache"
                labelText="启用查询缓存（相同语法与分页优先读取本地缓存）"
                labelA="已关闭"
                labelB="已启用"
                toggled={form.enable_query_cache === 'true'}
                onToggle={(v: boolean) => setForm({ ...form, enable_query_cache: v ? 'true' : 'false' })}
              />
              <div className="vl-ttl">
                <TextInput
                  id="set-ttl"
                  labelText="缓存过期时间（分钟）"
                  value={form.cache_ttl_minutes || '1440'}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, cache_ttl_minutes: e.target.value })}
                  type="number"
                  min={1}
                  max={10080}
                />
                <div className="vl-tags" role="group" aria-label="常用缓存时长">
                  {[
                    { label: '1h', val: '60' },
                    { label: '6h', val: '360' },
                    { label: '12h', val: '720' },
                    { label: '24h', val: '1440' },
                    { label: '72h', val: '4320' },
                  ].map((opt) => (
                    <SelectableTag
                      key={opt.val}
                      size="md"
                      text={opt.label}
                      selected={form.cache_ttl_minutes === opt.val}
                      onChange={() => setForm({ ...form, cache_ttl_minutes: opt.val })}
                    />
                  ))}
                </div>
              </div>
              <div className="vl-fields vl-fields--3">
                <TextInput
                  id="set-page"
                  labelText="单次最大拉取条数"
                  value={form.max_page_size || '100'}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, max_page_size: e.target.value })}
                  type="number"
                  min={10}
                  max={500}
                />
                <TextInput
                  id="set-viewer"
                  labelText="只读角色单次最大条数"
                  value={form.viewer_max_size || '20'}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, viewer_max_size: e.target.value })}
                  type="number"
                  min={5}
                  max={100}
                />
                <TextInput
                  id="set-export"
                  labelText="异步导出最大条数上限"
                  value={form.max_export_rows || '1000'}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, max_export_rows: e.target.value })}
                  type="number"
                  min={50}
                  max={10000}
                />
              </div>
              <TextInput
                id="set-proxy"
                labelText="全局代理地址（留空直连）"
                helperText="支持 HTTP / HTTPS / SOCKS5"
                value={form.proxy_url || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, proxy_url: e.target.value })}
                placeholder="如 http://127.0.0.1:7890"
              />
            </Section>

            <Section
              title="外部 ICP / 企业查询接口（可选）"
              hint="支持对接自建或商业 ICP 备案查询 HTTP JSON 接口，URL 中用 {keyword} 作为查询占位符。不配置时默认使用测绘引擎联动反查与表格导入。"
              footer={
                <>
                  {settings.icp_api_token_set === 'true' && (
                    <Button kind="danger--ghost" size="md" onClick={() => setConfirm('token')}>
                      清除 Token
                    </Button>
                  )}
                  {save('保存接口配置')}
                </>
              }
            >
              <TextInput
                id="set-icp-url"
                labelText="接口 URL 模板"
                value={form.icp_api_url || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, icp_api_url: e.target.value })}
                placeholder="https://…/icp?q={keyword}"
              />
              <div className="vl-fields vl-fields--2">
                <TextInput
                  id="set-icp-header"
                  labelText="鉴权请求头名称"
                  value={form.icp_api_header || 'Authorization'}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, icp_api_header: e.target.value })}
                  placeholder="Authorization / X-API-Key"
                />
                <TextInput
                  id="set-icp-token"
                  type="password"
                  labelText="接口 Token / AppCode"
                  helperText={
                    settings.icp_api_token_set === 'true'
                      ? `当前已配置：${settings.icp_api_token_masked || '***'}，留空保持不变`
                      : '留空保持不变'
                  }
                  value={form.icp_api_token || ''}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, icp_api_token: e.target.value })}
                  placeholder="输入新 Token（加密存储）"
                />
              </div>
            </Section>

            <Section title="清理缓存" hint="删除全部本地查询缓存。之后相同的查询会重新请求测绘引擎并消耗积分。">
              <div>
                <Button
                  kind="danger--tertiary"
                  size="md"
                  renderIcon={TrashCan}
                  disabled={clearCacheMutation.isPending}
                  onClick={() => setConfirm('cache')}
                >
                  清空全部本地缓存
                </Button>
              </div>
            </Section>
          </>
        ))}

      <ConfirmDelete
        className="vl-console-surface"
        open={confirm === 'cache'}
        title="清空本地缓存"
        question="清空全部本地查询缓存吗？"
        consequence="之后相同的查询会重新请求测绘引擎并消耗积分。"
        submitText="确认清空"
        pending={clearCacheMutation.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => clearCacheMutation.mutate()}
      />
      <ConfirmDelete
        className="vl-console-surface"
        open={confirm === 'token'}
        title="清除接口 Token"
        question="清除已保存的 ICP 接口 Token 吗？"
        consequence="依赖该 Token 的备案查询会失败，需要重新填写。"
        submitText="确认清除"
        pending={clearTokenMutation.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => clearTokenMutation.mutate()}
      />
    </div>
  )
}
