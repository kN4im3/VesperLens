import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  RadioButton,
  RadioButtonGroup,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tag,
  TextInput,
  Toggle,
  SelectableTag,
} from '@carbon/react'
import { Save, TrashCan } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { ThemeMode } from '@/lib/theme'
import { PageHeader } from '@/components/common/PageHeader'

export function SettingsPage() {
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin'
  const { themeMode, setThemeMode } = useAuthStore()

  const [form, setForm] = useState<Record<string, string>>({
    proxy_url: '',
    enable_query_cache: 'true',
    cache_ttl_minutes: '1440',
    max_page_size: '100',
    viewer_max_size: '20',
    max_export_rows: '2000',
    icp_api_url: '',
    icp_api_header: 'Authorization',
    icp_api_token: '',
  })

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
    enabled: isAdmin,
  })

  const { data: auditLogs } = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => api.listAuditLogs(80),
    enabled: isAdmin,
  })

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
      toast.success(`已清理本地查询缓存 ${res.cleared} 条`)
      qc.invalidateQueries({ queryKey: ['audit-logs'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div className="vl-page">
      <PageHeader title="系统设置" />

      <section className="vl-panel">
        <div className="vl-panel-header">
          <h2 className="vl-heading">外观</h2>
        </div>
        <div className="vl-panel-body">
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
        </div>
      </section>

      {/* Admin-only global settings & security audit logs */}
      {isAdmin && (
        <>
          <section className="vl-panel">
            <div className="vl-panel-header">
              <div>
                <h2 className="vl-heading">代理与查询限制</h2>
                <p className="m-0 mt-1 text-xs text-secondary">支持 HTTP / HTTPS / SOCKS5 代理及本地查询缓存。</p>
              </div>
            </div>
            <div className="vl-panel-body flex flex-col gap-4">
              <div className="grid items-start gap-4 md:grid-cols-2">
              <TextInput
                id="set-proxy"
                labelText="全局代理地址（留空直连）"
                value={form.proxy_url || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, proxy_url: e.target.value })}
                placeholder="如 http://127.0.0.1:7890 或 socks5://127.0.0.1:1080"
              />
                <Toggle
                  id="set-cache"
                  labelText="启用查询缓存 (Cache-First)：相同语法与分页优先读取本地缓存"
                  labelA="已关闭"
                  labelB="已启用"
                  toggled={form.enable_query_cache === 'true'}
                  onToggle={(v: boolean) => setForm({ ...form, enable_query_cache: v ? 'true' : 'false' })}
                />
              </div>

              <div className="grid items-start gap-4 md:grid-cols-4">
                <div className="flex flex-col gap-2">
              <TextInput
                id="set-ttl"
                labelText="缓存过期时间（分钟）"
                value={form.cache_ttl_minutes || '1440'}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, cache_ttl_minutes: e.target.value })}
                type="number"
                min={1}
                max={10080}
                helperText="默认 1440 = 24h"
              />
                  <div className="flex flex-wrap" role="group" aria-label="常用缓存时长">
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

              <div className="flex flex-wrap justify-between gap-2">
                <Button
                  kind="danger--tertiary"
                  size="md"
                  renderIcon={TrashCan}
                  disabled={clearCacheMutation.isPending}
                  onClick={() => clearCacheMutation.mutate()}
                >
                  清空全部本地缓存
                </Button>
                <Button size="md" renderIcon={Save} disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
                  保存系统设置
                </Button>
              </div>
            </div>
          </section>

          <section className="vl-panel">
            <div className="vl-panel-header">
              <div>
                <h2 className="vl-heading">外部 ICP / 企业查询接口配置（可选）</h2>
                <p className="m-0 mt-1 text-xs text-secondary">
                  支持对接自建或商业 ICP 备案查询 HTTP JSON 接口（URL 中可用 {'{keyword}'} 作为查询占位符）。不配置时默认使用测绘引擎联动反查与表格导入。
                </p>
              </div>
            </div>
            <div className="vl-panel-body flex flex-col gap-4">
              <div className="grid items-start gap-4 md:grid-cols-3">
                <div className="md:col-span-2">
              <TextInput
                id="set-icp-url"
                labelText="外部 ICP 接口 URL 模板"
                value={form.icp_api_url || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, icp_api_url: e.target.value })}
                placeholder="如 https://api.example.com/icp?keyword={keyword}"
              />
                </div>
              <TextInput
                id="set-icp-header"
                labelText="鉴权请求头名称"
                value={form.icp_api_header || 'Authorization'}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, icp_api_header: e.target.value })}
                placeholder="Authorization / X-API-Key"
              />
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[260px] flex-1">
                  <TextInput
                    id="set-icp-token"
                    type="password"
                    labelText={`接口 Token / AppCode（留空保持不变${settings?.icp_api_token_set === 'true' ? `，当前已配置：${settings.icp_api_token_masked || '***'}` : ''}）`}
                    value={form.icp_api_token || ''}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, icp_api_token: e.target.value })}
                    placeholder="输入新 Token（加密存储）"
                  />
                </div>
                {settings?.icp_api_token_set === 'true' && (
                  <Button
                    kind="danger--tertiary"
                    size="md"
                    onClick={() => api.updateSettings({ icp_api_token: '__CLEAR__' }).then(() => {
                      toast.success('已清除 ICP 接口 Token')
                      qc.invalidateQueries({ queryKey: ['settings'] })
                    })}
                  >
                    清除 Token
                  </Button>
                )}
                <Button size="md" renderIcon={Save} disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
                  保存接口配置
                </Button>
              </div>
            </div>
          </section>

          <section className="vl-panel">
            <div className="vl-panel-header">
              <h2 className="vl-heading">安全审计日志</h2>
            </div>
            <div className="vl-table-wrap">
              <Table size="sm">
                <TableHead>
                  <TableRow>
                    {['时间', '操作人', '事件类型', '目标对象', '详情', '来源 IP'].map((h) => (
                      <TableHeader key={h}>{h}</TableHeader>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {auditLogs?.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className="whitespace-nowrap">{formatDateTime(log.created_at)}</TableCell>
                      <TableCell>{log.username || '-'}</TableCell>
                      <TableCell>
                        <Tag type="gray" size="sm" className="font-mono">
                          {log.action}
                        </Tag>
                      </TableCell>
                      <TableCell className="font-mono">{log.target || '-'}</TableCell>
                      <TableCell>{log.detail}</TableCell>
                      <TableCell className="font-mono">{log.ip}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
