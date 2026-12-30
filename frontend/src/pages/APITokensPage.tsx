import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  Checkbox,
  CodeSnippet,
  InlineNotification,
  PasswordInput,
  Select,
  SelectItem,
  TableCell,
  TableRow,
  Tag,
  TextInput,
} from '@carbon/react'
import { Add, Copy, TrashCan } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { APIToken } from '@/types'
import { FormModal } from '@/components/common/FormModal'
import { PageHeader } from '@/components/common/PageHeader'
import { SimpleTable } from '@/components/common/SimpleTable'

const EXPIRY_OPTIONS = [
  { days: 30, label: '30 天' },
  { days: 90, label: '90 天（推荐）' },
  { days: 180, label: '180 天' },
  { days: 365, label: '365 天（最长）' },
]

function tokenStatus(t: APIToken): { label: string; tag: 'green' | 'gray' | 'red' } {
  if (t.revoked_at) return { label: '已吊销', tag: 'red' }
  if (new Date(t.expires_at).getTime() <= Date.now()) return { label: '已过期', tag: 'gray' }
  return { label: '有效', tag: 'green' }
}

function isActive(t: APIToken) {
  return !t.revoked_at && new Date(t.expires_at).getTime() > Date.now()
}

function TokenTable({
  tokens,
  showOwner,
  onRevoke,
  revoking,
}: {
  tokens: APIToken[]
  showOwner?: boolean
  onRevoke: (t: APIToken) => void
  revoking: boolean
}) {
  return (
    <SimpleTable
      label="API 令牌"
      headers={[...(showOwner ? ['用户'] : []), '名称', '令牌前缀', '权限', '状态', '到期时间', '最近使用', '操作']}
      isEmpty={tokens.length === 0}
      empty="暂无令牌"
    >
      {tokens.map((t) => {
        const st = tokenStatus(t)
        return (
          <TableRow key={t.id}>
            {showOwner && <TableCell className="font-mono">{t.username || `#${t.user_id}`}</TableCell>}
            <TableCell>{t.name}</TableCell>
            <TableCell className="font-mono">{t.prefix}…</TableCell>
            <TableCell>
              {t.allow_live ? (
                <Tag type="warm-gray" size="sm" title="可触发实时上游查询，消耗引擎积分">
                  允许实时查询
                </Tag>
              ) : (
                <Tag type="gray" size="sm" title="只读取平台本地缓存，不消耗积分">
                  仅缓存
                </Tag>
              )}
            </TableCell>
            <TableCell>
              <Tag type={st.tag} size="sm">{st.label}</Tag>
            </TableCell>
            <TableCell className="whitespace-nowrap">{formatDateTime(t.expires_at)}</TableCell>
            <TableCell className="whitespace-nowrap">
              {t.last_used_at ? (
                <>
                  {formatDateTime(t.last_used_at)}
                  {t.last_used_ip && <div className="text-xs text-secondary">{t.last_used_ip}</div>}
                </>
              ) : (
                '从未使用'
              )}
            </TableCell>
            <TableCell>
              {isActive(t) && (
                <Button kind="danger--ghost" size="sm" renderIcon={TrashCan} disabled={revoking} onClick={() => onRevoke(t)}>
                  吊销
                </Button>
              )}
            </TableCell>
          </TableRow>
        )
      })}
    </SimpleTable>
  )
}

export function APITokensPage() {
  const qc = useQueryClient()
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin')

  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [days, setDays] = useState(90)
  const [allowLive, setAllowLive] = useState(false)
  const [password, setPassword] = useState('')
  // The plaintext secret lives only here, only while the "copy it now" dialog is open.
  const [secret, setSecret] = useState<string | null>(null)

  const { data: tokens = [] } = useQuery({ queryKey: ['api-tokens'], queryFn: api.listAPITokens })
  const { data: allTokens = [] } = useQuery({
    queryKey: ['api-tokens', 'all'],
    queryFn: api.adminListAPITokens,
    enabled: isAdmin,
  })

  const resetForm = () => {
    setName('')
    setDays(90)
    setAllowLive(false)
    setPassword('')
  }

  const createMutation = useMutation({
    mutationFn: () =>
      api.createAPIToken({ name, password, expires_in_days: days, allow_live: allowLive }),
    onSuccess: (res) => {
      setSecret(res.token)
      setCreateOpen(false)
      resetForm()
      qc.invalidateQueries({ queryKey: ['api-tokens'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const revokeMutation = useMutation({
    // Own tokens use the self-service endpoint; other users' tokens (admin table) the admin one.
    mutationFn: (t: APIToken) =>
      tokens.some((x) => x.id === t.id) ? api.revokeAPIToken(t.id) : api.adminRevokeAPIToken(t.id),
    onSuccess: () => {
      toast.success('令牌已吊销')
      qc.invalidateQueries({ queryKey: ['api-tokens'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const handleRevoke = (t: APIToken) => {
    if (confirm(`确认吊销令牌「${t.name}」吗？使用它的脚本或 Agent 将立即失效。`)) {
      revokeMutation.mutate(t)
    }
  }

  const copySecret = async () => {
    if (!secret) return
    try {
      await navigator.clipboard.writeText(secret)
      toast.success('已复制到剪贴板')
    } catch {
      toast.error('复制失败，请手动选中后复制')
    }
  }

  const otherTokens = allTokens.filter((t) => !tokens.some((x) => x.id === t.id))

  const claudeCommand = `claude mcp add vesperlens \\
  --env VESPERLENS_URL=${window.location.origin} \\
  --env VESPERLENS_TOKEN=$VESPERLENS_TOKEN \\
  -- vesperlens-mcp`
  const curlCommand = `curl -H "Authorization: Bearer $VESPERLENS_TOKEN" ${window.location.origin}/api/v1/search/presets`

  return (
    <div className="vl-page">
      <PageHeader
        title="API Token"
        description="个人访问令牌，供本地 Agent、MCP 服务或脚本以你的身份调用本平台。令牌只能访问查询类接口，无法管理账号、令牌或系统配置。"
      >
        <Button size="md" renderIcon={Add} onClick={() => setCreateOpen(true)}>
          新建令牌
        </Button>
      </PageHeader>

      <div className="vl-card-grid">
        <section className="vl-panel">
          <div className="vl-panel-header">
            <div>
              <h2 className="vl-heading">使用须知</h2>
              <p className="m-0 mt-1 text-xs text-secondary">令牌能做什么、什么时候失效，以及用 curl 调用的示例。</p>
            </div>
          </div>
          <div className="vl-panel-body flex flex-col gap-3 text-xs text-secondary">
            <p className="m-0">
              令牌与你的账号权限一致（角色、每日实时查询限额均适用），默认<b>仅读取平台缓存</b>
              ，不会消耗引擎积分；只有创建时勾选「允许实时查询」的令牌才能触发上游引擎查询。
            </p>
            <p className="m-0">
              令牌只在创建时显示一次，请妥善保管；泄露后请立即吊销。账号被禁用、删除、被管理员重置密码，或你自己修改密码时，名下全部令牌都会失效，需要重新创建并更新 MCP 配置。
            </p>
            <p className="m-0">调用示例：</p>
            <CodeSnippet type="multi" minCollapsedNumberOfRows={1} wrapText feedback="已复制" copyButtonDescription="复制调用示例">
              {curlCommand}
            </CodeSnippet>
          </div>
        </section>

        <section className="vl-panel">
          <div className="vl-panel-header">
            <div>
              <h2 className="vl-heading">接入本地 Agent（MCP 服务 + Skill）</h2>
              <p className="m-0 mt-1 text-xs text-secondary">
                这里创建的令牌就是 MCP / Skill 用的密钥。平台地址已按当前页面填好，把令牌换成你刚创建的那一个。
              </p>
            </div>
          </div>
          <div className="vl-panel-body flex flex-col gap-3 text-xs text-secondary">
            <p className="m-0">
              1. 点「新建令牌」，需要再输入一次登录密码；令牌只显示一次。除非要让 Agent 消耗引擎积分，否则不要勾选「允许实时查询」。
            </p>
            <p className="m-0">
              2. 在项目 Releases 页面下载 <code className="font-mono">vesperlens-mcp</code> 放进 PATH，然后在 Claude Code
              里注册（令牌建议先放进环境变量再引用，不要直接写在命令里留进历史记录）：
            </p>
            <CodeSnippet type="multi" minCollapsedNumberOfRows={1} feedback="已复制" copyButtonDescription="复制注册命令">
              {claudeCommand}
            </CodeSnippet>
            <p className="m-0">
              3. 把仓库里的 <code className="font-mono">skills/vesperlens</code> 目录复制到{' '}
              <code className="font-mono">~/.claude/skills/</code>，让 Agent 学会怎么用。装好后可运行{' '}
              <code className="font-mono">vesperlens-mcp --check</code> 自检。
            </p>
            <p className="m-0">
              没有 https 的内网部署：MCP 默认拒绝通过明文 http 连接非本机地址，需要另设{' '}
              <code className="font-mono">VESPERLENS_ALLOW_INSECURE_HTTP=true</code>。
            </p>
          </div>
        </section>
      </div>

      <section className="vl-panel">
        <div className="vl-panel-header">
          <div>
            <h2 className="vl-heading">我的令牌</h2>
            <p className="m-0 mt-1 text-xs text-secondary">最多同时保留 10 个有效令牌，已吊销/过期的令牌保留 30 天后自动清理。</p>
          </div>
        </div>
        <TokenTable tokens={tokens} onRevoke={handleRevoke} revoking={revokeMutation.isPending} />
      </section>

      {isAdmin && (
        <section className="vl-panel">
          <div className="vl-panel-header">
            <div>
              <h2 className="vl-heading">其他用户的令牌（管理员）</h2>
              <p className="m-0 mt-1 text-xs text-secondary">可吊销任意用户的令牌，不显示令牌内容。</p>
            </div>
          </div>
          <TokenTable tokens={otherTokens} showOwner onRevoke={handleRevoke} revoking={revokeMutation.isPending} />
        </section>
      )}

      <FormModal
        open={createOpen}
        onClose={() => {
          setCreateOpen(false)
          resetForm()
        }}
        title="新建 API Token"
        description="为安全起见，创建令牌需要再次输入你的登录密码。"
        onSubmit={() => createMutation.mutate()}
        submitText={createMutation.isPending ? '创建中...' : '创建令牌'}
        submitDisabled={createMutation.isPending}
      >
        <TextInput
          id="tk-name"
          labelText="名称（用于区分用途）"
          required
          maxLength={64}
          placeholder="例如：本地 Claude Agent"
          value={name}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
        />
        <Select
          id="tk-days"
          labelText="有效期"
          value={days}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setDays(Number(e.target.value))}
        >
          {EXPIRY_OPTIONS.map((o) => (
            <SelectItem key={o.days} value={o.days} text={o.label} />
          ))}
        </Select>
        <Checkbox
          id="tk-live"
          labelText="允许实时查询"
          helperText="勾选后，持有该令牌的 Agent 可触发上游引擎查询并消耗积分（受你的每日限额约束）。不勾选则只读取平台缓存，是更安全的默认值。"
          checked={allowLive}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setAllowLive(e.target.checked)}
        />
        <PasswordInput
          id="tk-pw"
          labelText="当前登录密码"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)}
        />
      </FormModal>

      <FormModal
        open={secret !== null}
        onClose={() => setSecret(null)}
        title="请立即复制你的令牌"
        cancelText="我已保存，关闭"
      >
        <InlineNotification
          kind="warning"
          lowContrast
          hideCloseButton
          title="只显示这一次"
          subtitle="关闭此窗口后将无法再次查看，丢失后只能吊销并重新创建。"
        />
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextInput
              id="tk-secret"
              labelText="令牌"
              readOnly
              value={secret ?? ''}
              className="font-mono"
              onFocus={(e: React.FocusEvent<HTMLInputElement>) => e.currentTarget.select()}
            />
          </div>
          <Button kind="tertiary" size="md" renderIcon={Copy} onClick={copySecret}>
            复制
          </Button>
        </div>
      </FormModal>
    </div>
  )
}
