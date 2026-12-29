import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, KeyRound, Plus, ShieldAlert, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { APIToken } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

const EXPIRY_OPTIONS = [
  { days: 30, label: '30 天' },
  { days: 90, label: '90 天（推荐）' },
  { days: 180, label: '180 天' },
  { days: 365, label: '365 天（最长）' },
]

function tokenStatus(t: APIToken): { label: string; variant: 'success' | 'secondary' | 'destructive' } {
  if (t.revoked_at) return { label: '已吊销', variant: 'destructive' }
  if (new Date(t.expires_at).getTime() <= Date.now()) return { label: '已过期', variant: 'secondary' }
  return { label: '有效', variant: 'success' }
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
    <Table>
      <TableHeader>
        <TableRow>
          {showOwner && <TableHead>用户</TableHead>}
          <TableHead>名称</TableHead>
          <TableHead>令牌前缀</TableHead>
          <TableHead>权限</TableHead>
          <TableHead>状态</TableHead>
          <TableHead>到期时间</TableHead>
          <TableHead>最近使用</TableHead>
          <TableHead className="text-right">操作</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tokens.length === 0 && (
          <TableRow>
            <TableCell colSpan={showOwner ? 8 : 7} className="py-8 text-center text-sm text-muted-foreground">
              暂无令牌
            </TableCell>
          </TableRow>
        )}
        {tokens.map((t) => {
          const st = tokenStatus(t)
          return (
            <TableRow key={t.id}>
              {showOwner && <TableCell className="font-mono text-xs">{t.username || `#${t.user_id}`}</TableCell>}
              <TableCell className="text-sm font-medium">{t.name}</TableCell>
              <TableCell className="font-mono text-xs text-muted-foreground">{t.prefix}…</TableCell>
              <TableCell>
                {t.allow_live ? (
                  <Badge variant="warning" title="可触发实时上游查询，消耗引擎积分">
                    允许实时查询
                  </Badge>
                ) : (
                  <Badge variant="secondary" title="只读取平台本地缓存，不消耗积分">
                    仅缓存
                  </Badge>
                )}
              </TableCell>
              <TableCell>
                <Badge variant={st.variant}>{st.label}</Badge>
              </TableCell>
              <TableCell className="font-mono text-xs text-muted-foreground">
                {formatDateTime(t.expires_at)}
              </TableCell>
              <TableCell className="font-mono text-xs text-muted-foreground">
                {t.last_used_at ? (
                  <>
                    {formatDateTime(t.last_used_at)}
                    {t.last_used_ip && <div className="text-[11px]">{t.last_used_ip}</div>}
                  </>
                ) : (
                  '从未使用'
                )}
              </TableCell>
              <TableCell className="text-right">
                {isActive(t) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs text-muted-foreground hover:text-destructive"
                    disabled={revoking}
                    onClick={() => onRevoke(t)}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> 吊销
                  </Button>
                )}
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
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

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">API Token</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            个人访问令牌，供本地 Agent、MCP 服务或脚本以你的身份调用本平台。令牌只能访问查询类接口，无法管理账号、令牌或系统配置。
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" /> 新建令牌
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <ShieldAlert className="h-4 w-4 text-primary" /> 使用须知
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs leading-relaxed text-muted-foreground">
          <p>
            · 令牌与你的账号权限一致（角色、每日实时查询限额均适用），默认<b>仅读取平台缓存</b>
            ，不会消耗引擎积分；只有创建时勾选「允许实时查询」的令牌才能触发上游引擎查询。
          </p>
          <p>· 令牌只在创建时显示一次，请妥善保管；泄露后请立即吊销。账号被禁用、删除、被管理员重置密码，或你自己修改密码时，名下全部令牌都会失效，需要重新创建并更新 MCP 配置。</p>
          <p>
            · 调用示例：
            <code className="ml-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
              curl -H "Authorization: Bearer $VESPERLENS_TOKEN" {window.location.origin}/api/v1/search/presets
            </code>
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <KeyRound className="h-4 w-4 text-primary" /> 接入本地 Agent（MCP 服务 + Skill）
          </CardTitle>
          <CardDescription className="text-xs">
            这里创建的令牌就是 MCP / Skill 用的密钥。平台地址已按当前页面填好，把令牌换成你刚创建的那一个。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-xs leading-relaxed text-muted-foreground">
          <p>
            1. 点右上角「新建令牌」，需要再输入一次登录密码；令牌只显示一次。除非要让 Agent 消耗引擎积分，否则不要勾选「允许实时查询」。
          </p>
          <p>
            2. 在项目 Releases 页面下载 <code className="rounded bg-muted px-1 font-mono text-[11px]">vesperlens-mcp</code>{' '}
            放进 PATH，然后在 Claude Code 里注册（令牌建议先放进环境变量再引用，不要直接写在命令里留进历史记录）：
          </p>
          <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-[11px] leading-relaxed text-foreground">
            {`claude mcp add vesperlens \\
  --env VESPERLENS_URL=${window.location.origin} \\
  --env VESPERLENS_TOKEN=$VESPERLENS_TOKEN \\
  -- vesperlens-mcp`}
          </pre>
          <p>
            3. 把仓库里的 <code className="rounded bg-muted px-1 font-mono text-[11px]">skills/vesperlens</code>{' '}
            目录复制到 <code className="rounded bg-muted px-1 font-mono text-[11px]">~/.claude/skills/</code>
            ，让 Agent 学会怎么用。装好后可运行 <code className="rounded bg-muted px-1 font-mono text-[11px]">vesperlens-mcp --check</code>{' '}
            自检。
          </p>
          <p>
            没有 https 的内网部署：MCP 默认拒绝通过明文 http 连接非本机地址，需要另设{' '}
            <code className="rounded bg-muted px-1 font-mono text-[11px]">VESPERLENS_ALLOW_INSECURE_HTTP=true</code>。
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">我的令牌</CardTitle>
          <CardDescription className="text-xs">最多同时保留 10 个有效令牌，已吊销/过期的令牌保留 30 天后自动清理。</CardDescription>
        </CardHeader>
        <CardContent>
          <TokenTable tokens={tokens} onRevoke={handleRevoke} revoking={revokeMutation.isPending} />
        </CardContent>
      </Card>

      {isAdmin && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">其他用户的令牌（管理员）</CardTitle>
            <CardDescription className="text-xs">可吊销任意用户的令牌，不显示令牌内容。</CardDescription>
          </CardHeader>
          <CardContent>
            <TokenTable
              tokens={otherTokens}
              showOwner
              onRevoke={handleRevoke}
              revoking={revokeMutation.isPending}
            />
          </CardContent>
        </Card>
      )}

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open)
          if (!open) resetForm()
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建 API Token</DialogTitle>
            <DialogDescription>为安全起见，创建令牌需要再次输入你的登录密码。</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              createMutation.mutate()
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="tk-name">名称（用于区分用途）</Label>
              <Input
                id="tk-name"
                required
                maxLength={64}
                placeholder="例如：本地 Claude Agent"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tk-days">有效期</Label>
              <select
                id="tk-days"
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              >
                {EXPIRY_OPTIONS.map((o) => (
                  <option key={o.days} value={o.days}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-xs">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={allowLive}
                onChange={(e) => setAllowLive(e.target.checked)}
              />
              <span>
                <b>允许实时查询</b>
                <span className="block text-muted-foreground">
                  勾选后，持有该令牌的 Agent 可触发上游引擎查询并消耗积分（受你的每日限额约束）。不勾选则只读取平台缓存，是更安全的默认值。
                </span>
              </span>
            </label>
            <div className="space-y-1.5">
              <Label htmlFor="tk-pw">当前登录密码</Label>
              <Input
                id="tk-pw"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                <KeyRound className="h-4 w-4" /> {createMutation.isPending ? '创建中...' : '创建令牌'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={secret !== null} onOpenChange={(open) => !open && setSecret(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>请立即复制你的令牌</DialogTitle>
            <DialogDescription>关闭此窗口后将无法再次查看，丢失后只能吊销并重新创建。</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <Input
              readOnly
              value={secret ?? ''}
              className="font-mono text-xs"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button type="button" variant="outline" onClick={copySecret}>
              <Copy className="h-4 w-4" /> 复制
            </Button>
          </div>
          <DialogFooter>
            <Button onClick={() => setSecret(null)}>我已保存，关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
