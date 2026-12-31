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
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Tabs,
  Tag,
  TextInput,
} from '@carbon/react'
import { Add, CheckmarkFilled, Copy, Misuse, Password, PendingFilled, TrashCan } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { APIToken } from '@/types'
import { FormModal } from '@/components/common/FormModal'
import { PageHeader } from '@/components/common/PageHeader'
import { ConfirmDelete } from '@/components/common/ConfirmDelete'
import { DataList, type Column } from '@/components/common/DataList'
import { EmptyState } from '@/components/common/EmptyState'
import { QueryBody, focusList } from '@/components/common/LoadStates'
import { Status } from '@/components/common/Status'

const EXPIRY_OPTIONS = [
  { days: 30, label: '30 天' },
  { days: 90, label: '90 天（推荐）' },
  { days: 180, label: '180 天' },
  { days: 365, label: '365 天（最长）' },
]

function tokenStatus(t: APIToken) {
  if (t.revoked_at) return { label: '已吊销', tone: 'error', icon: Misuse } as const
  if (new Date(t.expires_at).getTime() <= Date.now()) return { label: '已过期', tone: 'muted', icon: PendingFilled } as const
  return { label: '有效', tone: 'success', icon: CheckmarkFilled } as const
}

function isActive(t: APIToken) {
  return !t.revoked_at && new Date(t.expires_at).getTime() > Date.now()
}

function TokenList({
  label,
  tokens,
  showOwner,
  onRevoke,
}: {
  label: string
  tokens: APIToken[]
  showOwner?: boolean
  onRevoke: (t: APIToken) => void
}) {
  const columns: Column<APIToken>[] = [
    {
      key: 'name',
      header: '名称',
      place: 'title',
      cell: (t) => (
        <>
          <div className="vl-cell-name">{t.name}</div>
          <div className="vl-support font-mono">
            {t.prefix}…{showOwner && ` · ${t.username || `#${t.user_id}`}`}
          </div>
        </>
      ),
    },
    {
      key: 'scope',
      header: '权限',
      width: '9rem',
      place: 'labelled',
      cell: (t) =>
        t.allow_live ? (
          <Tag type="warm-gray" size="sm" title="可触发实时上游查询，消耗引擎积分">
            允许实时查询
          </Tag>
        ) : (
          <Tag type="gray" size="sm" title="只读取平台本地缓存，不消耗积分">
            仅缓存
          </Tag>
        ),
    },
    {
      key: 'status',
      header: '状态',
      width: '7rem',
      place: 'labelled',
      cell: (t) => {
        const st = tokenStatus(t)
        return (
          <Status tone={st.tone} icon={st.icon}>
            {st.label}
          </Status>
        )
      },
    },
    {
      key: 'expires',
      header: '到期时间',
      width: '11rem',
      place: 'labelled',
      cell: (t) => <span className="vl-time">{formatDateTime(t.expires_at)}</span>,
    },
    {
      key: 'used',
      header: '最近使用',
      width: '11rem',
      place: 'labelled',
      cell: (t) =>
        t.last_used_at ? (
          <>
            <span className="vl-time">{formatDateTime(t.last_used_at)}</span>
            {t.last_used_ip && <div className="vl-support">{t.last_used_ip}</div>}
          </>
        ) : (
          <span className="text-helper">从未使用</span>
        ),
    },
  ]

  return (
    <DataList
      label={label}
      rows={tokens}
      rowKey={(t) => t.id}
      columns={columns}
      buttons={(t) =>
        isActive(t) && (
          <Button kind="danger--ghost" size="sm" renderIcon={TrashCan} onClick={() => onRevoke(t)}>
            吊销
          </Button>
        )
      }
      actionsWidth="7.5rem"
      wideAt={56}
    />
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

  const [revoking, setRevoking] = useState<APIToken | null>(null)

  const tokensQuery = useQuery({ queryKey: ['api-tokens'], queryFn: api.listAPITokens })
  const tokens = tokensQuery.data ?? []
  const allQuery = useQuery({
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
    onSuccess: async (_, t) => {
      toast.success('令牌已吊销')
      const list = tokens.some((x) => x.id === t.id) ? 'own-tokens' : 'other-tokens'
      await qc.invalidateQueries({ queryKey: ['api-tokens'] })
      setRevoking(null)
      focusList(list)
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const copySecret = async () => {
    if (!secret) return
    try {
      await navigator.clipboard.writeText(secret)
      toast.success('已复制到剪贴板')
    } catch {
      toast.error('复制失败，请手动选中后复制')
    }
  }

  // which of everyone's tokens are someone else's is only known once your own have been read
  const others = {
    data: tokensQuery.data && allQuery.data?.filter((t) => !tokens.some((x) => x.id === t.id)),
    error: allQuery.error ?? tokensQuery.error,
    refetch: () => Promise.all([tokensQuery.refetch(), allQuery.refetch()]),
  }

  const claudeCommand = `claude mcp add vesperlens \\
  --env VESPERLENS_URL=${window.location.origin} \\
  --env VESPERLENS_TOKEN=$VESPERLENS_TOKEN \\
  -- vesperlens-mcp`
  const curlCommand = `curl -H "Authorization: Bearer $VESPERLENS_TOKEN" ${window.location.origin}/api/v1/search/presets`

  const createButton = (
    <Button size="md" renderIcon={Add} onClick={() => setCreateOpen(true)}>
      新建令牌
    </Button>
  )

  return (
    <div className="vl-page">
      <PageHeader
        title="API Token 与 MCP"
        description="个人访问令牌，供本地 Agent、MCP 服务或脚本以你的身份调用本平台。令牌只能访问查询类接口，无法管理账号、令牌或系统配置。"
      >
        {createButton}
      </PageHeader>

      <section id="own-tokens" tabIndex={-1} className="vl-panel">
        <div className="vl-panel-header">
          <h2 className="vl-heading">我的令牌</h2>
          <p className="vl-support">最多同时保留 10 个有效令牌，已吊销或过期的保留 30 天后自动清理。</p>
        </div>
        <QueryBody
          query={tokensQuery}
          failed="令牌读取失败"
          empty={
            <EmptyState icon={Password} title="还没有令牌">
              点右上角「新建令牌」，再按下面的步骤接入本地 Agent。
            </EmptyState>
          }
        >
          {(rows) => <TokenList label="我的令牌" tokens={rows} onRevoke={setRevoking} />}
        </QueryBody>
      </section>

      {isAdmin && (
        <section id="other-tokens" tabIndex={-1} className="vl-panel">
          <div className="vl-panel-header">
            <h2 className="vl-heading">其他用户的令牌</h2>
            <p className="vl-support">管理员可吊销任意用户的令牌，看不到令牌内容。</p>
          </div>
          <QueryBody
            query={others}
            failed="其他用户的令牌读取失败"
            empty={<p className="vl-support vl-panel-body">其他用户没有令牌。</p>}
          >
            {(rows) => <TokenList label="其他用户的令牌" tokens={rows} showOwner onRevoke={setRevoking} />}
          </QueryBody>
        </section>
      )}

      <section className="vl-panel">
        <div className="vl-panel-header">
          <h2 className="vl-heading">使用指南</h2>
        </div>
        <Tabs>
          <TabList aria-label="使用指南">
            <Tab>接入本地 Agent</Tab>
            <Tab>令牌规则</Tab>
            <Tab>curl 调用</Tab>
          </TabList>
          <TabPanels>
            <TabPanel>
              <div className="vl-guide">
                <p>这里创建的令牌就是 MCP / Skill 用的密钥。平台地址已按当前页面填好，把令牌换成你刚创建的那一个。</p>
                <p>
                  1. 点「新建令牌」，需要再输入一次登录密码；令牌只显示一次。除非要让 Agent 消耗引擎积分，否则不要勾选「允许实时查询」。
                </p>
                <p>
                  2. 在项目 Releases 页面下载 <code className="font-mono">vesperlens-mcp</code> 放进 PATH，然后在 Claude Code
                  里注册（令牌建议先放进环境变量再引用，不要直接写在命令里留进历史记录）：
                </p>
                <CodeSnippet type="multi" minCollapsedNumberOfRows={1} feedback="已复制" copyButtonDescription="复制注册命令">
                  {claudeCommand}
                </CodeSnippet>
                <p>
                  3. 把仓库里的 <code className="font-mono">skills/vesperlens</code> 目录复制到{' '}
                  <code className="font-mono">~/.claude/skills/</code>，让 Agent 学会怎么用。装好后可运行{' '}
                  <code className="font-mono">vesperlens-mcp --check</code> 自检。
                </p>
                <p>
                  没有 https 的内网部署：MCP 默认拒绝通过明文 http 连接非本机地址，需要另设{' '}
                  <code className="font-mono">VESPERLENS_ALLOW_INSECURE_HTTP=true</code>。
                </p>
              </div>
            </TabPanel>
            <TabPanel>
              <div className="vl-guide">
                <p>
                  令牌与你的账号权限一致（角色、每日实时查询限额均适用），默认<b>仅读取平台缓存</b>
                  ，不会消耗引擎积分；只有创建时勾选「允许实时查询」的令牌才能触发上游引擎查询。
                </p>
                <p>
                  令牌只在创建时显示一次，请妥善保管；泄露后请立即吊销。账号被禁用、删除、被管理员重置密码，或你自己修改密码时，名下全部令牌都会失效，需要重新创建并更新 MCP 配置。
                </p>
              </div>
            </TabPanel>
            <TabPanel>
              <div className="vl-guide">
                <CodeSnippet type="multi" minCollapsedNumberOfRows={1} wrapText feedback="已复制" copyButtonDescription="复制调用示例">
                  {curlCommand}
                </CodeSnippet>
              </div>
            </TabPanel>
          </TabPanels>
        </Tabs>
      </section>

      <ConfirmDelete
        className="vl-console-surface"
        open={Boolean(revoking)}
        title="吊销令牌"
        question={
          <>
            吊销令牌「{revoking?.name}」吗？
            {revoking?.username && !tokens.some((x) => x.id === revoking.id) ? `它属于 ${revoking.username}。` : ''}
          </>
        }
        consequence="使用它的脚本或 Agent 将立即失效，吊销后无法恢复。"
        submitText="确认吊销"
        pending={revokeMutation.isPending}
        onClose={() => setRevoking(null)}
        onConfirm={() => revoking && revokeMutation.mutate(revoking)}
      />

      <FormModal
        open={createOpen}
        className="vl-console-surface"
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
        className="vl-console-surface"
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
