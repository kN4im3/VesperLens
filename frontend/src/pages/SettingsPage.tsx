import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Save, Trash2, ShieldCheck, Globe } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ThemeSettingsCard } from '@/components/settings/ThemeSettingsCard'

export function SettingsPage() {
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin'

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
    reg_api_invest_url: '',
    reg_api_branch_url: '',
    reg_api_header: 'Authorization',
    reg_api_token: '',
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
        reg_api_token: '',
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
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">系统设置</h1>
      </div>

      {/* Theme customizer available for all authenticated users */}
      <ThemeSettingsCard />

      {/* Admin-only global settings & security audit logs */}
      {isAdmin && (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">代理与查询限制</CardTitle>
              <CardDescription>支持 HTTP / HTTPS / SOCKS5 代理及本地查询缓存。</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">全局代理地址（留空直连）</Label>
                  <Input
                    value={form.proxy_url || ''}
                    onChange={(e) => setForm({ ...form, proxy_url: e.target.value })}
                    placeholder="如 http://127.0.0.1:7890 或 socks5://127.0.0.1:1080"
                    className="font-mono text-xs"
                  />
                </div>
                <div className="flex items-center justify-between rounded-lg border px-4 py-2.5">
                  <div>
                    <div className="text-sm font-medium">启用查询缓存 (Cache-First)</div>
                    <div className="text-xs text-muted-foreground">相同语法与分页优先读取本地缓存</div>
                  </div>
                  <Switch
                    checked={form.enable_query_cache === 'true'}
                    onCheckedChange={(v) => setForm({ ...form, enable_query_cache: v ? 'true' : 'false' })}
                  />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-4">
                <div className="space-y-1.5">
                  <Label className="text-xs">缓存过期时间（分钟，默认 1440 = 24h）</Label>
                  <Input
                    type="number"
                    min={1}
                    max={10080}
                    value={form.cache_ttl_minutes || '1440'}
                    onChange={(e) => setForm({ ...form, cache_ttl_minutes: e.target.value })}
                    className="font-mono text-xs"
                  />
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {[
                      { label: '1h', val: '60' },
                      { label: '6h', val: '360' },
                      { label: '12h', val: '720' },
                      { label: '24h', val: '1440' },
                      { label: '72h', val: '4320' },
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        type="button"
                        onClick={() => setForm({ ...form, cache_ttl_minutes: opt.val })}
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] cursor-pointer ${
                          form.cache_ttl_minutes === opt.val
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">单次最大拉取条数</Label>
                  <Input
                    type="number"
                    min={10}
                    max={500}
                    value={form.max_page_size || '100'}
                    onChange={(e) => setForm({ ...form, max_page_size: e.target.value })}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">只读角色单次最大条数</Label>
                  <Input
                    type="number"
                    min={5}
                    max={100}
                    value={form.viewer_max_size || '20'}
                    onChange={(e) => setForm({ ...form, viewer_max_size: e.target.value })}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">异步导出最大条数上限</Label>
                  <Input
                    type="number"
                    min={50}
                    max={10000}
                    value={form.max_export_rows || '1000'}
                    onChange={(e) => setForm({ ...form, max_export_rows: e.target.value })}
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-between pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={clearCacheMutation.isPending}
                  onClick={() => clearCacheMutation.mutate()}
                >
                  <Trash2 className="h-3.5 w-3.5" /> 清空全部本地缓存
                </Button>
                <Button size="sm" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
                  <Save className="h-3.5 w-3.5" /> 保存系统设置
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Globe className="h-4 w-4 text-primary" /> 外部 ICP / 企业查询接口配置（可选）
              </CardTitle>
              <CardDescription>
                支持对接自建或商业 ICP 备案查询 HTTP JSON 接口（URL 中可用 {'{keyword}'} 作为查询占位符）。不配置时默认使用测绘引擎联动反查与表格导入。
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-3">
                <div className="space-y-1.5 md:col-span-2">
                  <Label className="text-xs">外部 ICP 接口 URL 模板</Label>
                  <Input
                    value={form.icp_api_url || ''}
                    onChange={(e) => setForm({ ...form, icp_api_url: e.target.value })}
                    placeholder="如 https://api.example.com/icp?keyword={keyword}"
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">鉴权请求头名称</Label>
                  <Input
                    value={form.icp_api_header || 'Authorization'}
                    onChange={(e) => setForm({ ...form, icp_api_header: e.target.value })}
                    placeholder="Authorization / X-API-Key"
                    className="font-mono text-xs"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[260px] flex-1 space-y-1.5">
                  <Label className="text-xs">
                    接口 Token / AppCode（留空保持不变{settings?.icp_api_token_set === 'true' ? `，当前已配置：${settings.icp_api_token_masked || '***'}` : ''}）
                  </Label>
                  <Input
                    type="password"
                    value={form.icp_api_token || ''}
                    onChange={(e) => setForm({ ...form, icp_api_token: e.target.value })}
                    placeholder="输入新 Token（加密存储）"
                    className="font-mono text-xs"
                  />
                </div>
                {settings?.icp_api_token_set === 'true' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => api.updateSettings({ icp_api_token: '__CLEAR__' }).then(() => {
                      toast.success('已清除 ICP 接口 Token')
                      qc.invalidateQueries({ queryKey: ['settings'] })
                    })}
                  >
                    清除 Token
                  </Button>
                )}
                <Button size="sm" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
                  <Save className="h-3.5 w-3.5" /> 保存接口配置
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Globe className="h-4 w-4 text-primary" /> 工商数据接口 · 子公司 / 分支机构穿透（可选）
              </CardTitle>
              <CardDescription>
                对接天眼查 / 企查查 / 爱企查等商业或自建的 HTTP JSON 接口，按「对外投资」「分支机构」递归查询并写入股权图谱，这是找全子公司与二级单位的可靠来源（测绘引擎只能发现有备案/证书的资产）。URL 中可用 {'{keyword}'}（企业名称）与 {'{page}'}（页码，可选）占位符；响应格式自动识别常见字段（企业名称 / 持股比例 / 状态 等）。
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">对外投资接口 URL 模板</Label>
                  <Input
                    value={form.reg_api_invest_url || ''}
                    onChange={(e) => setForm({ ...form, reg_api_invest_url: e.target.value })}
                    placeholder="https://api.example.com/invest?keyword={keyword}&page={page}"
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">分支机构接口 URL 模板</Label>
                  <Input
                    value={form.reg_api_branch_url || ''}
                    onChange={(e) => setForm({ ...form, reg_api_branch_url: e.target.value })}
                    placeholder="https://api.example.com/branch?keyword={keyword}&page={page}"
                    className="font-mono text-xs"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-48 space-y-1.5">
                  <Label className="text-xs">鉴权请求头名称</Label>
                  <Input
                    value={form.reg_api_header || 'Authorization'}
                    onChange={(e) => setForm({ ...form, reg_api_header: e.target.value })}
                    placeholder="Authorization / X-API-Key"
                    className="font-mono text-xs"
                  />
                </div>
                <div className="min-w-[260px] flex-1 space-y-1.5">
                  <Label className="text-xs">
                    接口 Token / AppCode（留空保持不变{settings?.reg_api_token_set === 'true' ? `，当前已配置：${settings.reg_api_token_masked || '***'}` : ''}）
                  </Label>
                  <Input
                    type="password"
                    value={form.reg_api_token || ''}
                    onChange={(e) => setForm({ ...form, reg_api_token: e.target.value })}
                    placeholder="输入新 Token（加密存储）"
                    className="font-mono text-xs"
                  />
                </div>
                {settings?.reg_api_token_set === 'true' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => api.updateSettings({ reg_api_token: '__CLEAR__' }).then(() => {
                      toast.success('已清除工商接口 Token')
                      qc.invalidateQueries({ queryKey: ['settings'] })
                    })}
                  >
                    清除 Token
                  </Button>
                )}
                <Button size="sm" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
                  <Save className="h-3.5 w-3.5" /> 保存接口配置
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card className="overflow-hidden">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="h-4 w-4 text-primary" /> 安全审计日志
              </CardTitle>
            </CardHeader>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>时间</TableHead>
                  <TableHead>操作人</TableHead>
                  <TableHead>事件类型</TableHead>
                  <TableHead>目标对象</TableHead>
                  <TableHead>详情</TableHead>
                  <TableHead>来源 IP</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {auditLogs?.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {formatDateTime(log.created_at)}
                    </TableCell>
                    <TableCell className="text-xs font-medium">{log.username || '-'}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-mono text-[11px]">
                        {log.action}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{log.target || '-'}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{log.detail}</TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">{log.ip}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </>
      )}
    </div>
  )
}
