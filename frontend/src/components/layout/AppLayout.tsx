import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Radar,
  Search,
  History,
  Cpu,
  Users,
  Settings,
  LogOut,
  Moon,
  Sun,
  RefreshCw,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  FolderKanban,
  BellRing,
  Wrench,
  ChevronDown,
  ChevronRight,
  Palette,
  CheckCircle2,
  XCircle,
  ExternalLink,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn, formatDateTime, roleLabel } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

const ROUTE_BREADCRUMBS: Record<string, { group?: string; label: string }> = {
  '/': { group: '资产测绘', label: '测绘工作台' },
  '/dashboard': { group: '平台总览', label: '概览大盘' },
  '/batch': { group: '资产测绘', label: '批量测绘' },
  '/projects': { group: '资产运营', label: '资产台账' },
  '/monitors': { group: '资产运营', label: '监控告警' },
  '/toolbox': { group: '实用工具', label: '测绘工具箱' },
  '/history': { group: '数据留存', label: '导出与历史' },
  '/providers': { group: '系统管理', label: '测绘引擎' },
  '/users': { group: '系统管理', label: '用户与权限' },
  '/settings': { group: '系统管理', label: '系统设置' },
}

const SIDEBAR_KEY = 'cyberlens_sidebar_collapsed'

export function AppLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, logout, theme, toggleTheme } = useAuthStore()

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    return localStorage.getItem(SIDEBAR_KEY) === 'true'
  })

  const [pwdOpen, setPwdOpen] = useState(false)
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [savingPwd, setSavingPwd] = useState(false)

  // Inline popover below clicked engine quota pill
  const [openQuotaProvider, setOpenQuotaProvider] = useState<string | null>(null)
  const [refreshingSingle, setRefreshingSingle] = useState(false)
  const quotaAreaRef = useRef<HTMLDivElement | null>(null)

  // Top-right user menu dropdown
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const userMenuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (userMenuRef.current && !userMenuRef.current.contains(target)) {
        setUserMenuOpen(false)
      }
      if (quotaAreaRef.current && !quotaAreaRef.current.contains(target)) {
        setOpenQuotaProvider(null)
      }
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [])

  const toggleSidebar = () => {
    setCollapsed((prev) => {
      const next = !prev
      localStorage.setItem(SIDEBAR_KEY, String(next))
      return next
    })
  }

  const {
    data: quotas,
    isFetching: refreshingQuotas,
    refetch: refetchQuotas,
  } = useQuery({
    queryKey: ['provider-quotas'],
    queryFn: api.getQuotas,
    staleTime: 60_000,
    retry: false,
  })

  const navItems = [
    { to: '/dashboard', label: '概览大盘', icon: LayoutDashboard, roles: ['admin', 'analyst', 'viewer'] },
    { to: '/', label: '测绘工作台', icon: Search, roles: ['admin', 'analyst', 'viewer'] },
    { to: '/batch', label: '批量测绘', icon: ListChecks, roles: ['admin', 'analyst'] },
    { to: '/projects', label: '资产台账', icon: FolderKanban, roles: ['admin', 'analyst', 'viewer'] },
    { to: '/monitors', label: '监控告警', icon: BellRing, roles: ['admin', 'analyst', 'viewer'] },
    { to: '/toolbox', label: '测绘工具箱', icon: Wrench, roles: ['admin', 'analyst', 'viewer'] },
    { to: '/history', label: '导出与历史', icon: History, roles: ['admin', 'analyst', 'viewer'] },
    { to: '/providers', label: '测绘引擎', icon: Cpu, roles: ['admin', 'analyst', 'viewer'] },
    { to: '/users', label: '用户与权限', icon: Users, roles: ['admin'] },
    { to: '/settings', label: '系统设置', icon: Settings, roles: ['admin', 'analyst', 'viewer'] },
  ].filter((item) => !user || item.roles.includes(user.role))

  const handleLogout = () => {
    setUserMenuOpen(false)
    logout()
    toast.success('已安全退出登录')
    navigate('/login')
  }

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingPwd(true)
    try {
      await api.changePassword(oldPwd, newPwd)
      toast.success('密码修改成功，请妥善保管新密码')
      setPwdOpen(false)
      setOldPwd('')
      setNewPwd('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '修改密码失败')
    } finally {
      setSavingPwd(false)
    }
  }

  const handleRefreshSingle = async (displayName: string) => {
    setRefreshingSingle(true)
    try {
      await refetchQuotas()
      toast.success(`已刷新 ${displayName} 账号配额`)
    } finally {
      setRefreshingSingle(false)
    }
  }

  const initials = (user?.display_name || user?.username || 'U').slice(0, 1).toUpperCase()
  const crumb = ROUTE_BREADCRUMBS[location.pathname] || { label: '工作台' }

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      {/* Collapsible Sidebar */}
      <aside
        className={cn(
          'flex shrink-0 flex-col border-r bg-card/60 transition-all duration-200',
          collapsed ? 'w-16' : 'w-56'
        )}
      >
        <div
          className={cn(
            'flex h-14 items-center border-b',
            collapsed ? 'justify-center px-2' : 'gap-2.5 px-4'
          )}
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <Radar className="h-5 w-5" />
          </div>
          {!collapsed && (
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-bold tracking-wide">CyberLens</div>
              <div className="truncate text-[11px] text-muted-foreground">网瞳 · 空间测绘平台</div>
            </div>
          )}
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-2.5">
          {navItems.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                title={collapsed ? item.label : undefined}
                className={({ isActive }) =>
                  cn(
                    'flex items-center rounded-lg text-sm font-medium transition-colors',
                    collapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3 py-2',
                    isActive
                      ? 'bg-primary/15 text-primary'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  )
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </NavLink>
            )
          })}
        </nav>

        <div className={cn('border-t py-3 text-[11px] text-muted-foreground', collapsed ? 'px-2 text-center' : 'px-4')}>
          {collapsed ? (
            <div title="CyberLens 网瞳 v1.0 · 多源网络空间测绘平台" className="font-mono font-semibold opacity-80">
              v1.0
            </div>
          ) : (
            <div className="space-y-0.5">
              <div className="flex items-center justify-between font-medium text-foreground/80">
                <span>CyberLens 网瞳</span>
                <span className="font-mono text-[10px] text-muted-foreground">v1.0</span>
              </div>
              <div className="truncate text-[10px] text-muted-foreground/80">
                Quake · ZoomEye · FOFA
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Main area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Topbar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b bg-card/40 px-4">
          {/* Left: Sidebar Toggle + Breadcrumb */}
          <div className="flex min-w-0 items-center gap-2.5">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0"
              onClick={toggleSidebar}
              title={collapsed ? '展开侧边栏' : '收起侧边栏'}
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </Button>

            <div className="h-4 w-px bg-border" />

            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs">
              <Link
                to="/dashboard"
                className="shrink-0 font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                CyberLens
              </Link>
              {crumb.group && (
                <>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                  <span className="hidden shrink-0 text-muted-foreground sm:inline">{crumb.group}</span>
                </>
              )}
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
              <span className="truncate font-semibold text-foreground">{crumb.label}</span>
            </nav>
          </div>

          {/* Right: Clickable Quota Popovers + Dark/Light Icon + User Dropdown */}
          <div className="flex shrink-0 items-center gap-2">
            {/* Engine Quota Pills with inline dropdown popover directly underneath */}
            <div ref={quotaAreaRef} className="hidden items-center gap-1.5 md:flex">
              {quotas?.map((q) => {
                const isOpen = openQuotaProvider === q.provider
                return (
                  <div key={q.provider} className="relative">
                    <button
                      type="button"
                      onClick={() => setOpenQuotaProvider(isOpen ? null : q.provider)}
                      className={cn(
                        'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-all cursor-pointer',
                        isOpen
                          ? 'border-primary bg-primary/10 text-foreground ring-1 ring-primary/30'
                          : 'bg-background/70 hover:border-primary/50 hover:bg-accent'
                      )}
                    >
                      <span
                        className={cn(
                          'h-2 w-2 rounded-full',
                          q.connected
                            ? 'bg-emerald-400'
                            : q.configured
                            ? 'bg-amber-400'
                            : 'bg-zinc-500'
                        )}
                      />
                      <span className="font-medium">{q.display_name}</span>
                      <span className="font-mono text-muted-foreground">
                        {q.connected
                          ? `${q.remaining_credits.toLocaleString()} pts`
                          : q.configured
                          ? '异常'
                          : '未配置'}
                      </span>
                      <ChevronDown
                        className={cn(
                          'h-3 w-3 text-muted-foreground transition-transform',
                          isOpen && 'rotate-180 text-primary'
                        )}
                      />
                    </button>

                    {/* Floating Account Info Card directly below the clicked pill */}
                    {isOpen && (
                      <div className="absolute right-0 top-10 z-50 w-76 rounded-xl border bg-popover p-4 text-popover-foreground shadow-xl">
                        <div className="flex items-center justify-between gap-2 border-b pb-2.5">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold">{q.display_name}</span>
                            <Badge
                              variant={
                                q.provider === 'quake'
                                  ? 'quake'
                                  : q.provider === 'fofa'
                                  ? 'fofa'
                                  : 'zoomeye'
                              }
                            >
                              {q.provider === 'quake'
                                ? 'API v3'
                                : q.provider === 'fofa'
                                ? 'API v1'
                                : 'API v2'}
                            </Badge>
                          </div>
                          <span className="flex items-center gap-1 text-[11px] font-medium">
                            {q.connected ? (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                                <span className="text-emerald-400">已连通</span>
                              </>
                            ) : (
                              <>
                                <XCircle className="h-3.5 w-3.5 text-amber-400" />
                                <span className="text-amber-400">{q.configured ? '异常' : '未配置'}</span>
                              </>
                            )}
                          </span>
                        </div>

                        <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
                          <div>
                            <div className="text-[11px] text-muted-foreground">平台账号</div>
                            <div className="mt-0.5 truncate font-mono font-semibold" title={q.username || '-'}>
                              {q.username || '-'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-muted-foreground">会员等级</div>
                            <div className="mt-0.5 truncate font-medium">{q.plan || '-'}</div>
                          </div>
                          <div>
                            <div className="text-[11px] text-muted-foreground">总可用积分</div>
                            <div className="mt-0.5 font-mono text-sm font-bold text-primary">
                              {q.connected ? q.remaining_credits.toLocaleString() : '-'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-muted-foreground">到期时间</div>
                            <div className="mt-0.5 font-mono text-[11px]">{q.expire_date || '-'}</div>
                          </div>
                          <div>
                            <div className="text-[11px] text-muted-foreground">月度 / 常规</div>
                            <div className="mt-0.5 font-mono">
                              {q.connected ? q.monthly_credits.toLocaleString() : '-'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-muted-foreground">永久 / 扩展</div>
                            <div className="mt-0.5 font-mono">
                              {q.connected ? q.persistent_credits.toLocaleString() : '-'}
                            </div>
                          </div>
                        </div>

                        <div className="mt-3 rounded-lg bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                          <div className="truncate" title={q.message || ''}>
                            状态：{q.message || '-'}
                          </div>
                          <div className="mt-0.5 font-mono text-[10px] opacity-80">
                            更新：{formatDateTime(q.checked_at)}
                          </div>
                        </div>

                        <div className="mt-3 flex items-center justify-between gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 flex-1 text-xs"
                            disabled={refreshingSingle}
                            onClick={() => handleRefreshSingle(q.display_name)}
                          >
                            <RefreshCw className={cn('h-3 w-3', refreshingSingle && 'animate-spin')} />
                            刷新
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            className="h-7 flex-1 text-xs"
                            onClick={() => {
                              setOpenQuotaProvider(null)
                              navigate('/providers')
                            }}
                          >
                            <ExternalLink className="h-3 w-3" /> 引擎配置
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}

              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                title="刷新所有平台额度"
                onClick={() => refetchQuotas()}
                disabled={refreshingQuotas}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', refreshingQuotas && 'animate-spin')} />
              </Button>
            </div>

            <div className="hidden h-5 w-px bg-border md:block" />

            {/* Keep dark/light toggle icon right here */}
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8"
              onClick={toggleTheme}
              title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>

            {/* Top-Right User Avatar & Dropdown Menu */}
            <div className="relative" ref={userMenuRef}>
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                className="flex items-center gap-2 rounded-full border bg-background/80 py-1 pl-1.5 pr-2.5 text-left transition-colors hover:border-primary/50 hover:bg-accent cursor-pointer"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                  {initials}
                </span>
                <div className="hidden leading-tight sm:block">
                  <div className="text-xs font-semibold">{user?.display_name || user?.username}</div>
                </div>
                <Badge
                  variant={
                    user?.role === 'admin'
                      ? 'default'
                      : user?.role === 'analyst'
                      ? 'success'
                      : 'secondary'
                  }
                  className="hidden h-4 px-1.5 text-[10px] sm:inline-flex"
                >
                  {roleLabel(user?.role || '')}
                </Badge>
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 top-11 z-50 w-60 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-xl">
                  <div className="border-b px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold">
                        {user?.display_name || user?.username}
                      </span>
                      <Badge
                        variant={
                          user?.role === 'admin'
                            ? 'default'
                            : user?.role === 'analyst'
                            ? 'success'
                            : 'secondary'
                        }
                      >
                        {roleLabel(user?.role || '')}
                      </Badge>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                      @{user?.username}
                    </div>
                    {user?.email && (
                      <div className="truncate text-[11px] text-muted-foreground">{user.email}</div>
                    )}
                  </div>

                  <div className="space-y-0.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false)
                        navigate('/settings')
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium hover:bg-accent cursor-pointer"
                    >
                      <Palette className="h-3.5 w-3.5 text-primary" />
                      主题与系统设置
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false)
                        setPwdOpen(true)
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium hover:bg-accent cursor-pointer"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                      修改登录密码
                    </button>
                    <div className="my-1 h-px bg-border" />
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-destructive hover:bg-destructive/10 cursor-pointer"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      退出登录
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 overflow-auto p-5">
          <Outlet />
        </main>
      </div>

      {/* Change Password Modal */}
      <Dialog open={pwdOpen} onOpenChange={setPwdOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>修改账号密码</DialogTitle>
            <DialogDescription>请输入当前密码以及至少 8 位的新密码。</DialogDescription>
          </DialogHeader>
          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>当前密码</Label>
              <Input
                type="password"
                required
                value={oldPwd}
                onChange={(e) => setOldPwd(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>新密码（不少于 8 位）</Label>
              <Input
                type="password"
                required
                minLength={8}
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPwdOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={savingPwd}>
                {savingPwd ? '提交中...' : '确认修改'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
