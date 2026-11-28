import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Save, Trash2, ShieldCheck } from 'lucide-react'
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
    cache_ttl_minutes: '30',
    max_page_size: '100',
    viewer_max_size: '20',
    max_export_rows: '1000',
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
      setForm((prev) => ({ ...prev, ...settings }))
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
        <p className="text-sm text-muted-foreground">
          {isAdmin
            ? '管理界面外观主题、全局出站代理、查询缓存防烧积分风控以及安全审计日志。'
            : '自定义你的个人界面外观主题与视觉偏好。'}
        </p>
      </div>

      {/* Theme customizer available for all authenticated users */}
      <ThemeSettingsCard />

      {/* Admin-only global settings & security audit logs */}
      {isAdmin && (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">网络代理与积分风控策略</CardTitle>
              <CardDescription>
                支持 HTTP / HTTPS / SOCKS5 代理；启用本地缓存可大幅减少重复查询消耗。
              </CardDescription>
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
                  <Label className="text-xs">缓存过期时间（分钟）</Label>
                  <Input
                    type="number"
                    min={1}
                    max={1440}
                    value={form.cache_ttl_minutes || '30'}
                    onChange={(e) => setForm({ ...form, cache_ttl_minutes: e.target.value })}
                    className="font-mono text-xs"
                  />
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
