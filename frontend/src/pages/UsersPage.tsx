import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  PasswordInput,
  Select,
  SelectItem,
  Tag,
  TextInput,
  Toggle,
} from '@carbon/react'
import { Add, UserMultiple } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime, roleLabel } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { Role, User } from '@/types'
import { FormModal } from '@/components/common/FormModal'
import { PageHeader } from '@/components/common/PageHeader'
import { ConfirmDelete } from '@/components/common/ConfirmDelete'
import { DataList, type Column } from '@/components/common/DataList'
import { EmptyState } from '@/components/common/EmptyState'
import { QueryBody, focusList } from '@/components/common/LoadStates'
import { RowMenu } from '@/components/common/RowMenu'

const ROLES: [Role, string][] = [
  ['admin', '引擎配置、系统设置、用户管理、全量查询导出与审计日志。'],
  ['analyst', '测绘查询、批量导出、项目管理、定时监控与书签共享。'],
  ['viewer', '常规查询（受单次条数限制）、查看台账与历史记录，不可批量导出。'],
]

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

  const [deleting, setDeleting] = useState<User | null>(null)

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
  })

  const closeReset = () => {
    setResetTarget(null)
    setResetPwd('')
  }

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
      closeReset()
      qc.invalidateQueries({ queryKey: ['users'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteMutation = useMutation({
    mutationFn: api.deleteUser,
    onSuccess: async () => {
      toast.success('账号已删除')
      await qc.invalidateQueries({ queryKey: ['users'] })
      setDeleting(null)
      focusList('user-list')
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const locked = (u: User) => Boolean(u.locked_until && new Date(u.locked_until).getTime() > Date.now())

  const columns: Column<User>[] = [
    {
      key: 'account',
      header: '账号',
      place: 'title',
      cell: (u) => (
        <>
          <div className="vl-inline">
            <span className="vl-cell-name font-mono">{u.username}</span>
            {u.id === currentUser?.id && (
              <Tag type="outline" size="sm">
                当前账号
              </Tag>
            )}
            {u.must_change_password && (
              <Tag type="warm-gray" size="sm" title="该账号使用初始/临时密码，登录后须先修改">
                待改密
              </Tag>
            )}
            {locked(u) && (
              <Tag type="red" size="sm">
                已锁定至 {formatDateTime(u.locked_until)}
              </Tag>
            )}
          </div>
          {(u.display_name || u.email) && (
            <div className="vl-support">{[u.display_name, u.email].filter(Boolean).join(' · ')}</div>
          )}
        </>
      ),
    },
    {
      key: 'role',
      header: '角色',
      width: '14rem',
      place: 'labelled',
      cell: (u) => (
        <Select
          id={`role-${u.id}`}
          size="sm"
          labelText={`${u.username} 的角色`}
          hideLabel
          value={u.role}
          disabled={u.id === currentUser?.id}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
            updateMutation.mutate({ id: u.id, payload: { role: e.target.value as Role } })
          }
        >
          {(['admin', 'analyst', 'viewer'] as const).map((r) => (
            <SelectItem key={r} value={r} text={roleLabel(r)} />
          ))}
        </Select>
      ),
    },
    {
      key: 'limit',
      header: '每日实时限额',
      width: '8.5rem',
      place: 'labelled',
      cell: (u) => (
        <div className="vl-limit-input">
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
      ),
    },
    {
      key: 'active',
      header: '状态',
      width: '7.5rem',
      place: 'labelled',
      cell: (u) => (
        <Toggle
          id={`active-${u.id}`}
          size="sm"
          aria-label={`启用账号 ${u.username}`}
          hideLabel
          labelA="禁用"
          labelB="启用"
          toggled={u.active}
          disabled={u.id === currentUser?.id}
          onToggle={(checked: boolean) => {
            if (checked !== u.active) updateMutation.mutate({ id: u.id, payload: { active: checked } })
          }}
        />
      ),
    },
    {
      key: 'login',
      header: '最近登录',
      width: '11rem',
      place: 'labelled',
      cell: (u) => <span className="vl-time">{formatDateTime(u.last_login_at)}</span>,
    },
  ]

  return (
    <div className="vl-page">
      <PageHeader title="用户与权限" description="管理平台账号、角色和每日实时查询限额（0 表示不限制）。修改即时生效。">
        <Button size="md" renderIcon={Add} onClick={() => setCreateOpen(true)}>
          新增账号
        </Button>
      </PageHeader>

      <section id="user-list" tabIndex={-1} className="vl-panel">
        <QueryBody query={usersQuery} failed="账号列表读取失败" empty={<EmptyState icon={UserMultiple} title="暂无账号" />}>
          {(users) => (
            <DataList
              label="账号列表"
              rows={users}
              rowKey={(u) => u.id}
              columns={columns}
              buttons={(u) =>
                locked(u) && (
                  <Button
                    kind="ghost"
                    size="sm"
                    onClick={() => updateMutation.mutate({ id: u.id, payload: { unlock: true } })}
                  >
                    解锁
                  </Button>
                )
              }
              menu={(u) => (
                <RowMenu
                  label={`${u.username} 的更多操作`}
                  actions={[
                    { text: '重置密码', onClick: () => setResetTarget(u) },
                    ...(u.id !== currentUser?.id ? [{ text: '删除账号', danger: true, onClick: () => setDeleting(u) }] : []),
                  ]}
                />
              )}
              actionsWidth="7rem"
              wideAt={60}
            />
          )}
        </QueryBody>
      </section>

      <section className="vl-panel">
        <div className="vl-panel-header">
          <h2 className="vl-heading">角色权限</h2>
        </div>
        <dl className="vl-roles">
          {ROLES.map(([role, desc]) => (
            <div key={role}>
              <dt>
                {roleLabel(role)}（{role}）
              </dt>
              <dd>{desc}</dd>
            </div>
          ))}
        </dl>
      </section>

      <ConfirmDelete
        className="vl-console-surface"
        open={Boolean(deleting)}
        title="删除账号"
        question={<>删除账号「{deleting?.username}」吗？</>}
        consequence="该账号无法再登录，名下的 API 令牌一并失效。如果只是暂时停用，请改用状态开关。"
        pending={deleteMutation.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && deleteMutation.mutate(deleting.id)}
      />

      <FormModal
        open={createOpen}
        className="vl-console-surface"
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
        className="vl-console-surface"
        onClose={closeReset}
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
