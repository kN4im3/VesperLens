import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UserPlus, KeyRound, Trash2, Shield } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { formatDateTime, roleLabel } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { Role, User } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Card, CardContent } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export function UsersPage() {
  const currentUser = useAuthStore((s) => s.user)
  const qc = useQueryClient()

  const [createOpen, setCreateOpen] = useState(false)
  const [resetTarget, setResetTarget] = useState<User | null>(null)
  const [resetPwd, setResetPwd] = useState('')
  const [form, setForm] = useState({
    username: '',
    display_name: '',
    email: '',
    password: '',
    role: 'analyst' as Role,
    daily_query_limit: 0,
  })

  const { data: users } = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
  })

  const createMutation = useMutation({
    mutationFn: () => api.createUser(form),
    onSuccess: () => {
      toast.success('账号创建成功')
      setCreateOpen(false)
      setForm({ username: '', display_name: '', email: '', password: '', role: 'analyst', daily_query_limit: 0 })
      qc.invalidateQueries({ queryKey: ['users'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: number
      payload: { role?: Role; active?: boolean; daily_query_limit?: number; unlock?: boolean }
    }) => api.updateUser(id, payload),
    onSuccess: () => {
      toast.success('用户已更新')
      qc.invalidateQueries({ queryKey: ['users'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const resetMutation = useMutation({
    mutationFn: () => api.resetUserPassword(resetTarget!.id, resetPwd),
    onSuccess: () => {
      toast.success(`已重置 ${resetTarget?.username} 的密码（其会话已失效，下次登录须自行修改）`)
      setResetTarget(null)
      setResetPwd('')
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteMutation = useMutation({
    mutationFn: api.deleteUser,
    onSuccess: () => {
      toast.success('账号已删除')
      qc.invalidateQueries({ queryKey: ['users'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">用户与权限</h1>
        <Button onClick={() => setCreateOpen(true)}>
          <UserPlus className="h-4 w-4" /> 新增账号
        </Button>
      </div>

      {/* RBAC Matrix Legend */}
      <div className="grid gap-3 md:grid-cols-3">
        <RoleCard
          title="管理员 (admin)"
          desc="引擎配置、系统设置、用户管理、全量查询导出与审计日志。"
          badge="default"
        />
        <RoleCard
          title="分析员 (analyst)"
          desc="测绘查询、批量导出、项目管理、定时监控与书签共享。"
          badge="success"
        />
        <RoleCard
          title="只读 (viewer)"
          desc="常规查询（受单次条数限制）、查看台账与历史记录，不可批量导出。"
          badge="secondary"
        />
      </div>

      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>账号</TableHead>
              <TableHead>姓名 / 邮箱</TableHead>
              <TableHead>角色权限</TableHead>
              <TableHead>每日实时限额</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>最近登录</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users?.map((u) => {
              const isSelf = u.id === currentUser?.id
              return (
                <TableRow key={u.id}>
                  <TableCell className="font-mono text-xs font-semibold">
                    {u.username}
                    {isSelf && (
                      <Badge variant="outline" className="ml-2 text-[10px]">
                        当前账号
                      </Badge>
                    )}
                    {u.must_change_password && (
                      <Badge variant="outline" className="ml-2 text-[10px]" title="该账号使用初始/临时密码，登录后须先修改">
                        待改密
                      </Badge>
                    )}
                    {u.locked_until && new Date(u.locked_until).getTime() > Date.now() && (
                      <Badge variant="destructive" className="ml-2 text-[10px]">
                        已锁定至 {formatDateTime(u.locked_until)}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="text-xs font-medium">{u.display_name || '-'}</div>
                    <div className="text-[11px] text-muted-foreground">{u.email || '-'}</div>
                  </TableCell>
                  <TableCell>
                    <select
                      value={u.role}
                      disabled={isSelf}
                      onChange={(e) =>
                        updateMutation.mutate({
                          id: u.id,
                          payload: { role: e.target.value as Role },
                        })
                      }
                      className="h-7 rounded-md border bg-background px-2 text-xs disabled:opacity-60"
                    >
                      <option value="admin">{roleLabel('admin')} (admin)</option>
                      <option value="analyst">{roleLabel('analyst')} (analyst)</option>
                      <option value="viewer">{roleLabel('viewer')} (viewer)</option>
                    </select>
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      min={0}
                      defaultValue={u.daily_query_limit ?? 0}
                      disabled={u.role === 'admin'}
                      title="0 表示不限制；仅限制非缓存实时查询次数"
                      onBlur={(e) => {
                        const val = Number(e.target.value)
                        if (!Number.isNaN(val) && val !== u.daily_query_limit) {
                          updateMutation.mutate({ id: u.id, payload: { daily_query_limit: val } })
                        }
                      }}
                      className="h-7 w-24 font-mono text-xs"
                    />
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={u.active}
                        disabled={isSelf}
                        onCheckedChange={(checked) =>
                          updateMutation.mutate({ id: u.id, payload: { active: checked } })
                        }
                      />
                      <span className="text-xs text-muted-foreground">
                        {u.active ? '启用' : '禁用'}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {formatDateTime(u.last_login_at)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      {u.locked_until && new Date(u.locked_until).getTime() > Date.now() && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => updateMutation.mutate({ id: u.id, payload: { unlock: true } })}
                        >
                          解锁
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => setResetTarget(u)}
                      >
                        <KeyRound className="h-3.5 w-3.5" /> 重置密码
                      </Button>
                      {!isSelf && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          onClick={() => {
                            if (confirm(`确认删除账号 ${u.username} 吗？`)) {
                              deleteMutation.mutate(u.id)
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </Card>

      {/* Create User Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>创建平台账号</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              createMutation.mutate()
            }}
            className="space-y-3"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>登录账号 *</Label>
                <Input
                  required
                  minLength={3}
                  value={form.username}
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>显示名称</Label>
                <Input
                  value={form.display_name}
                  onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>邮箱</Label>
              <Input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>初始密码（≥8位）*</Label>
                <Input
                  type="password"
                  required
                  minLength={8}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>分配角色 *</Label>
                <select
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="analyst">安全分析员 (analyst)</option>
                  <option value="viewer">只读审计员 (viewer)</option>
                  <option value="admin">超级管理员 (admin)</option>
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <Label>每日实时查询限额（0 = 不限制，防止刷光积分）</Label>
              <Input
                type="number"
                min={0}
                value={form.daily_query_limit}
                onChange={(e) => setForm({ ...form, daily_query_limit: Number(e.target.value) })}
                className="font-mono text-xs"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                创建账号
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset Password Modal */}
      <Dialog open={Boolean(resetTarget)} onOpenChange={(o) => !o && setResetTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重置密码：{resetTarget?.username}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              resetMutation.mutate()
            }}
            className="space-y-3"
          >
            <div className="space-y-1">
              <Label>新密码（不少于 8 位）</Label>
              <Input
                type="password"
                required
                minLength={8}
                value={resetPwd}
                onChange={(e) => setResetPwd(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setResetTarget(null)}>
                取消
              </Button>
              <Button type="submit" disabled={resetMutation.isPending}>
                确认重置
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function RoleCard({
  title,
  desc,
  badge,
}: {
  title: string
  desc: string
  badge: 'default' | 'success' | 'secondary'
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-primary" />
          <Badge variant={badge}>{title}</Badge>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{desc}</p>
      </CardContent>
    </Card>
  )
}
