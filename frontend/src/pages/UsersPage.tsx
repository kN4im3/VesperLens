import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  PasswordInput,
  Select,
  SelectItem,
  TableCell,
  TableRow,
  Tag,
  TextInput,
  Tile,
  Toggle,
} from '@carbon/react'
import { Add, Password, TrashCan } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime, roleLabel } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { Role, User } from '@/types'
import { FormModal } from '@/components/common/FormModal'
import { PageHeader } from '@/components/common/PageHeader'
import { SimpleTable } from '@/components/common/SimpleTable'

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
    <div className="vl-page">
      <PageHeader title="用户与权限" description="管理平台账号、角色和每日实时查询限额。">
        <Button size="md" renderIcon={Add} onClick={() => setCreateOpen(true)}>
          新增账号
        </Button>
      </PageHeader>

      <div className="grid gap-4 md:grid-cols-3">
        <RoleCard title="管理员 (admin)" desc="引擎配置、系统设置、用户管理、全量查询导出与审计日志。" tag="blue" />
        <RoleCard title="分析员 (analyst)" desc="测绘查询、批量导出、项目管理、定时监控与书签共享。" tag="green" />
        <RoleCard title="只读 (viewer)" desc="常规查询（受单次条数限制）、查看台账与历史记录，不可批量导出。" tag="gray" />
      </div>

      <section className="vl-panel">
        <SimpleTable
          label="账号列表"
          headers={['账号', '姓名 / 邮箱', '角色权限', '每日实时限额', '状态', '最近登录', '操作']}
          isEmpty={!users || users.length === 0}
        >
          {users?.map((u) => {
            const isSelf = u.id === currentUser?.id
            const locked = Boolean(u.locked_until && new Date(u.locked_until).getTime() > Date.now())
            return (
              <TableRow key={u.id}>
                <TableCell>
                  <span className="mr-2 font-mono">{u.username}</span>
                  {isSelf && <Tag type="outline" size="sm">当前账号</Tag>}
                  {u.must_change_password && (
                    <Tag type="warm-gray" size="sm" title="该账号使用初始/临时密码，登录后须先修改">
                      待改密
                    </Tag>
                  )}
                  {locked && <Tag type="red" size="sm">已锁定至 {formatDateTime(u.locked_until)}</Tag>}
                </TableCell>
                <TableCell>
                  <div>{u.display_name || '-'}</div>
                  <div className="text-xs text-secondary">{u.email || '-'}</div>
                </TableCell>
                <TableCell>
                  <div className="min-w-44">
                    <Select
                      id={`role-${u.id}`}
                      size="sm"
                      labelText={`${u.username} 的角色`}
                      hideLabel
                      value={u.role}
                      disabled={isSelf}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        updateMutation.mutate({ id: u.id, payload: { role: e.target.value as Role } })
                      }
                    >
                      {(['admin', 'analyst', 'viewer'] as const).map((r) => (
                        <SelectItem key={r} value={r} text={`${roleLabel(r)} (${r})`} />
                      ))}
                    </Select>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="w-24">
                    <TextInput
                      id={`limit-${u.id}`}
                      size="sm"
                      labelText={`${u.username} 的每日实时限额`}
                      hideLabel
                      type="number"
                      min={0}
                      defaultValue={u.daily_query_limit ?? 0}
                      disabled={u.role === 'admin'}
                      title="0 表示不限制；仅限制非缓存实时查询次数"
                      onBlur={(e: React.FocusEvent<HTMLInputElement>) => {
                        const val = Number(e.target.value)
                        if (!Number.isNaN(val) && val !== u.daily_query_limit) {
                          updateMutation.mutate({ id: u.id, payload: { daily_query_limit: val } })
                        }
                      }}
                    />
                  </div>
                </TableCell>
                <TableCell>
                  <Toggle
                    id={`active-${u.id}`}
                    size="sm"
                    aria-label={`启用账号 ${u.username}`}
                    hideLabel
                    labelA="禁用"
                    labelB="启用"
                    toggled={u.active}
                    disabled={isSelf}
                    onToggle={(checked: boolean) => {
                      if (checked !== u.active) updateMutation.mutate({ id: u.id, payload: { active: checked } })
                    }}
                  />
                </TableCell>
                <TableCell className="whitespace-nowrap">{formatDateTime(u.last_login_at)}</TableCell>
                <TableCell>
                  <div className="flex items-center whitespace-nowrap">
                    {locked && (
                      <Button
                        kind="ghost"
                        size="sm"
                        onClick={() => updateMutation.mutate({ id: u.id, payload: { unlock: true } })}
                      >
                        解锁
                      </Button>
                    )}
                    <Button kind="ghost" size="sm" renderIcon={Password} onClick={() => setResetTarget(u)}>
                      重置密码
                    </Button>
                    {!isSelf && (
                      <Button
                        kind="danger--ghost"
                        size="sm"
                        hasIconOnly
                        renderIcon={TrashCan}
                        iconDescription={`删除账号 ${u.username}`}
                        onClick={() => {
                          if (confirm(`确认删除账号 ${u.username} 吗？`)) {
                            deleteMutation.mutate(u.id)
                          }
                        }}
                      />
                    )}
                  </div>
                </TableCell>
              </TableRow>
            )
          })}
        </SimpleTable>
      </section>

      <FormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="创建平台账号"
        onSubmit={() => createMutation.mutate()}
        submitText="创建账号"
        submitDisabled={createMutation.isPending}
      >
          <TextInput
            id="new-username"
            labelText="登录账号 *"
            required
            minLength={3}
            value={form.username}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, username: e.target.value })}
          />
          <TextInput
            id="new-display"
            labelText="显示名称"
            value={form.display_name}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, display_name: e.target.value })}
          />
          <TextInput
            id="new-email"
            labelText="邮箱"
            type="email"
            value={form.email}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, email: e.target.value })}
          />
          <PasswordInput
            id="new-password"
            labelText="初始密码（≥8位）*"
            required
            minLength={8}
            autoComplete="new-password"
            value={form.password}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, password: e.target.value })}
          />
        <Select
          id="new-role"
          labelText="分配角色 *"
          value={form.role}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setForm({ ...form, role: e.target.value as Role })}
        >
          <SelectItem value="analyst" text="安全分析员 (analyst)" />
          <SelectItem value="viewer" text="只读审计员 (viewer)" />
          <SelectItem value="admin" text="超级管理员 (admin)" />
        </Select>
        <TextInput
          id="new-limit"
          labelText="每日实时查询限额（0 = 不限制，防止刷光积分）"
          type="number"
          min={0}
          value={form.daily_query_limit}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            setForm({ ...form, daily_query_limit: Number(e.target.value) })
          }
        />
      </FormModal>

      <FormModal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={`重置密码：${resetTarget?.username ?? ''}`}
        onSubmit={() => resetMutation.mutate()}
        submitText="确认重置"
        submitDisabled={resetMutation.isPending}
      >
        <PasswordInput
          id="reset-password"
          labelText="新密码（不少于 8 位）"
          autoComplete="new-password"
          required
          minLength={8}
          value={resetPwd}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setResetPwd(e.target.value)}
        />
      </FormModal>
    </div>
  )
}

function RoleCard({ title, desc, tag }: { title: string; desc: string; tag: 'blue' | 'green' | 'gray' }) {
  return (
    <Tile>
      <Tag type={tag} size="sm">{title}</Tag>
      <p className="mt-2 mb-0 text-xs text-secondary">{desc}</p>
    </Tile>
  )
}
