import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { RouteBoundary } from '@/components/layout/RouteBoundary'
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
  Menu,
  X,
  Coins,
  Building2,
  Globe,
  Network,
  Bot,
  BrainCircuit,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn, formatDateTime, roleLabel } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { QuotaInfo } from '@/types'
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
  '/': { group: '核心测绘', label: '资产测绘' },
  '/ai': { group: '核心测绘', label: 'AI 助手' },
  '/dashboard': { group: '核心测绘', label: '概览大盘' },
  '/batch': { group: '核心测绘', label: '批量测绘' },
  '/enterprises': { group: '企业情报', label: '企业清单与股权' },
  '/icp': { group: '企业情报', label: 'ICP 备案' },
  '/enterprise-agg': { group: '企业情报', label: '企业聚合' },
  '/projects': { group: '资产运营', label: '资产台账' },
  '/monitors': { group: '资产运营', label: '监控告警' },
  '/toolbox': { group: '效率工具', label: '测绘工具箱' },
  '/history': { group: '效率工具', label: '导出与历史' },
  '/credits': { group: '效率工具', label: '积分明细' },
  '/api-tokens': { group: '效率工具', label: 'API Token' },
  '/providers': { group: '平台管理', label: '测绘引擎' },
  '/llm': { group: '平台管理', label: '大模型配置' },
  '/users': { group: '平台管理', label: '用户与权限' },
  '/settings': { group: '平台管理', label: '系统设置' },
}

interface NavGroup {
  title: string
  items: {
    to: string
    label: string
    icon: typeof Search
    roles: string[]
  }[]
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: '核心测绘',
    items: [
      { to: '/dashboard', label: '概览大盘', icon: LayoutDashboard, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/', label: '资产测绘', icon: Search, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/ai', label: 'AI 助手', icon: Bot, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/batch', label: '批量测绘', icon: ListChecks, roles: ['admin', 'analyst'] },
    ],
  },
  {
    title: '企业情报',
    items: [
      { to: '/enterprises', label: '企业清单', icon: Building2, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/icp', label: 'ICP 备案', icon: Globe, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/enterprise-agg', label: '企业聚合', icon: Network, roles: ['admin', 'analyst', 'viewer'] },
    ],
  },
  {
    title: '资产运营',
    items: [
      { to: '/projects', label: '资产台账', icon: FolderKanban, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/monitors', label: '监控告警', icon: BellRing, roles: ['admin', 'analyst', 'viewer'] },
    ],
  },
  {
    title: '效率工具',
    items: [
      { to: '/toolbox', label: '测绘工具箱', icon: Wrench, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/history', label: '导出与历史', icon: History, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/credits', label: '积分明细', icon: Coins, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/api-tokens', label: 'API Token · MCP', icon: KeyRound, roles: ['admin', 'analyst', 'viewer'] },
    ],
  },
  {
    title: '平台管理',
    items: [
      { to: '/providers', label: '测绘引擎', icon: Cpu, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/llm', label: '大模型配置', icon: BrainCircuit, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/users', label: '用户与权限', icon: Users, roles: ['admin'] },
      { to: '/settings', label: '系统设置', icon: Settings, roles: ['admin', 'analyst', 'viewer'] },
    ],
  },
]

const SIDEBAR_KEY = 'vesperlens_sidebar_collapsed'

export function AppLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, logout, theme, toggleTheme } = useAuthStore()

  // Desktop / iPad sidebar collapse state (auto-collapse on iPad portrait 768-1023px if not explicitly saved)
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    const saved = localStorage.getItem(SIDEBAR_KEY)
    if (saved !== null) return saved === 'true'
    if (typeof window !== 'undefined') {
      return window.innerWidth >= 768 && window.innerWidth < 1024
    }
    return false
  })

  // Mobile (< 768px) slide-out drawer state
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  const [pwdOpen, setPwdOpen] = useState(false)
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [savingPwd, setSavingPwd] = useState(false)

  // Inline popover below clicked engine quota pill (desktop/tablet) or mobile summary popover
  const [openQuotaProvider, setOpenQuotaProvider] = useState<string | null>(null)
  const [mobileQuotaOpen, setMobileQuotaOpen] = useState(false)
  const [refreshingSingle, setRefreshingSingle] = useState(false)
  const quotaAreaRef = useRef<HTMLDivElement | null>(null)
  const mobileQuotaRef = useRef<HTMLDivElement | null>(null)

  // Top-right user menu dropdown
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const userMenuRef = useRef<HTMLDivElement | null>(null)

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileMenuOpen(false)
  }, [location.pathname])

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (userMenuRef.current && !userMenuRef.current.contains(target)) {
        setUserMenuOpen(false)
      }
      if (quotaAreaRef.current && !quotaAreaRef.current.contains(target)) {
        setOpenQuotaProvider(null)
      }
      if (mobileQuotaRef.current && !mobileQuotaRef.current.contains(target)) {
        setMobileQuotaOpen(false)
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

  const filteredGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !user || item.roles.includes(user.role)),
  })).filter((g) => g.items.length > 0)

  const handleLogout = () => {
    setUserMenuOpen(false)
    logout()
    toast.success('已退出登录')
    navigate('/login')
  }

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingPwd(true)
    // Remember which session is changing the password: if it is gone by the time the response
    // arrives (logout / another account), the new token must not be installed.
    const requestedWith = useAuthStore.getState().token
    try {
      const res = await api.changePassword(oldPwd, newPwd)
      // The server revoked every older session; the returned token keeps this one signed in.
      useAuthStore.getState().replaceSession(requestedWith, res.token)
      toast.success('密码已修改，其他设备上的登录和全部 API Token 已失效')
      setPwdOpen(false)
      setOldPwd('')
      setNewPwd('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '修改密码失败')
    } finally {
      setSavingPwd(false)
    }
  }

  const handleRefreshSingle = async (displayName?: string) => {
    setRefreshingSingle(true)
    try {
      await refetchQuotas()
      toast.success(displayName ? `已刷新 ${displayName} 账号配额` : '已刷新全部平台配额')
    } finally {
      setRefreshingSingle(false)
    }
  }

  const initials = (user?.display_name || user?.username || 'U').slice(0, 1).toUpperCase()
  const crumb = ROUTE_BREADCRUMBS[location.pathname] || { label: '工作台' }
  const onlineEngines = quotas?.filter((q) => q.enabled && q.connected).length ?? 0

  const renderSidebarNav = (isCompact: boolean) => (
    <nav className={cn('flex-1 overflow-y-auto', isCompact ? 'px-2 py-4 space-y-4' : 'px-3.5 py-4 space-y-5')}>
      {filteredGroups.map((group, gIdx) => (
        <div key={group.title} className="space-y-1">
          {!isCompact ? (
            <div className="px-3 pb-1 text-xs font-medium text-muted-foreground/75">
              {group.title}
            </div>
          ) : (
            gIdx > 0 && <div className="mx-2 my-2 h-px bg-border/60" />
          )}

          {group.items.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                title={isCompact ? item.label : undefined}
                className={({ isActive }) =>
                  cn(
                    'group relative flex items-center rounded-lg text-[13.5px] font-medium transition-colors duration-150',
                    isCompact ? 'justify-center px-2 py-2.5' : 'gap-3 px-3 py-2.5',
                    isActive
                      ? 'bg-primary/12 text-primary shadow-2xs'
                      : 'text-muted-foreground hover:bg-accent/80 hover:text-foreground'
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && !isCompact && (
                      <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-primary" />
                    )}
                    <Icon
                      className={cn(
                        'h-[17px] w-[17px] shrink-0 transition-transform duration-150',
                        isActive ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'
                      )}
                    />
                    {!isCompact && <span className="truncate">{item.label}</span>}
                  </>
                )}
              </NavLink>
            )
          })}
        </div>
      ))}
    </nav>
  )

  const renderSidebarFooter = (isCompact: boolean) => (
    <div className={cn('border-t border-border/70', isCompact ? 'p-2.5 text-center' : 'p-3.5')}>
      {isCompact ? (
        <div
          title={`VesperLens v1.0 · ${onlineEngines} 个引擎在线`}
          className="mx-auto flex flex-col items-center gap-1 font-mono text-[10px] font-semibold text-muted-foreground"
        >
          <span
            className={cn(
              'h-2 w-2 rounded-full',
              onlineEngines > 0 ? 'bg-emerald-400' : 'bg-zinc-500'
            )}
          />
          <span>v1.0</span>
        </div>
      ) : (
        <div className="rounded-xl bg-muted/40 px-3.5 py-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold tracking-tight text-foreground/90">
              VesperLens
            </span>
            <span className="rounded-md bg-background/70 px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">
              v1.0
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
            <span className="truncate">Quake · ZoomEye · FOFA</span>
            <span className="ml-2 flex shrink-0 items-center gap-1 tabular-nums text-xs">
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  onlineEngines > 0 ? 'bg-emerald-400' : 'bg-zinc-500'
                )}
              />
              {onlineEngines}/{quotas?.length ?? 3}
            </span>
          </div>
        </div>
      )}
    </div>
  )

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-background text-foreground">
      {/* Desktop & iPad Collapsible Sidebar (hidden on mobile < md) */}
      <aside
        className={cn(
          'hidden md:flex shrink-0 flex-col border-r border-border/80 bg-card/65 backdrop-blur-sm transition-[width] duration-200',
          collapsed ? 'w-[68px]' : 'w-60'
        )}
      >
        <div
          className={cn(
            'flex h-14 items-center border-b border-border/70',
            collapsed ? 'justify-center px-2' : 'gap-3 px-4'
          )}
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/25">
            <Radar className="h-5 w-5" />
          </div>
          {!collapsed && (
            <div className="min-w-0 leading-tight">
              <div className="truncate text-[15px] font-bold tracking-tight">VesperLens</div>
              <div className="truncate text-[11px] text-muted-foreground">资产测绘平台</div>
            </div>
          )}
        </div>

        {renderSidebarNav(collapsed)}
        {renderSidebarFooter(collapsed)}
      </aside>

      {/* Mobile Slide-Over Drawer (< md) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex h-full w-68 max-w-[82vw] flex-col border-r bg-card shadow-2xl">
            <div className="flex h-14 items-center justify-between border-b px-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/25">
                  <Radar className="h-4.5 w-4.5" />
                </div>
                <div className="leading-tight">
                  <div className="text-sm font-bold tracking-tight">VesperLens</div>
                  <div className="text-[11px] text-muted-foreground">资产测绘平台</div>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            {renderSidebarNav(false)}
            {renderSidebarFooter(false)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Topbar */}
        <header className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-card px-3 sm:px-5">
          {/* Left: Mobile Hamburger OR Tablet/Desktop Collapse Button + Breadcrumb */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            {/* Mobile Drawer Trigger */}
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 md:hidden"
              onClick={() => setMobileMenuOpen(true)}
              title="打开导航菜单"
            >
              <Menu className="h-4.5 w-4.5" />
            </Button>

            {/* Tablet / Desktop Sidebar Collapse Trigger */}
            <Button
              variant="ghost"
              size="icon"
              className="hidden h-8 w-8 shrink-0 md:inline-flex"
              onClick={toggleSidebar}
              title={collapsed ? '展开侧边栏' : '收起侧边栏'}
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </Button>

            <div className="hidden h-4 w-px bg-border sm:block" />

            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs">
              <Link
                to="/dashboard"
                className="hidden shrink-0 font-medium text-muted-foreground transition-colors hover:text-foreground sm:inline"
              >
                VesperLens
              </Link>
              {crumb.group && (
                <>
                  <ChevronRight className="hidden h-3.5 w-3.5 shrink-0 text-muted-foreground/60 lg:inline" />
                  <span className="hidden shrink-0 text-muted-foreground lg:inline">{crumb.group}</span>
                </>
              )}
              <ChevronRight className="hidden h-3.5 w-3.5 shrink-0 text-muted-foreground/60 sm:inline" />
              <span className="truncate text-sm font-semibold text-foreground sm:text-xs">
                {crumb.label}
              </span>
            </nav>
          </div>

          {/* Right: Quotas + Dark/Light Icon + User Avatar Dropdown */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Desktop & iPad Landscape/Portrait: Clickable Engine Quota Pills */}
            <div ref={quotaAreaRef} className="hidden items-center gap-1.5 md:flex">
              {quotas?.map((q) => {
                const isOpen = openQuotaProvider === q.provider
                return (
                  <div key={q.provider} className="relative">
                    <button
                      type="button"
                      onClick={() => setOpenQuotaProvider(isOpen ? null : q.provider)}
                      className={cn(
                        'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors duration-150 cursor-pointer',
                        !q.enabled
                          ? isOpen
                            ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/40'
                            : 'border-amber-500/45 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15'
                          : isOpen
                          ? 'border-primary bg-primary/10 text-foreground ring-1 ring-primary/30'
                          : 'bg-background/70 hover:border-primary/50 hover:bg-accent'
                      )}
                    >
                      <span
                        className={cn(
                          'h-2 w-2 shrink-0 rounded-full',
                          !q.enabled
                            ? 'bg-amber-400'
                            : q.connected
                            ? 'bg-emerald-400'
                            : q.configured
                            ? 'bg-rose-500'
                            : 'bg-zinc-500'
                        )}
                      />
                      <span className="font-medium">
                        {q.provider === 'quake' ? 'Quake' : q.display_name}
                      </span>
                      <span
                        className={cn(
                          'hidden tabular-nums lg:inline',
                          !q.enabled ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground'
                        )}
                      >
                        {!q.enabled
                          ? '已关闭'
                          : q.connected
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

                    {isOpen && (
                      <QuotaPopoverCard
                        q={q}
                        refreshing={refreshingSingle}
                        onRefresh={() => handleRefreshSingle(q.display_name)}
                        onManage={() => {
                          setOpenQuotaProvider(null)
                          navigate('/providers')
                        }}
                      />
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

            {/* Mobile (< md): Compact Quotas Summary Button + Dropdown */}
            <div ref={mobileQuotaRef} className="relative md:hidden">
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => setMobileQuotaOpen((v) => !v)}
                title="查看测绘引擎账号与积分"
              >
                <Coins className="h-4 w-4 text-primary" />
              </Button>

              {mobileQuotaOpen && (
                <div
                  style={{ backgroundColor: 'var(--popover)' }}
                  className="fixed right-3 top-14 z-50 w-[calc(100vw-1.5rem)] max-w-sm rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-2xl"
                >
                  <div className="mb-2.5 flex items-center justify-between border-b pb-2">
                    <span className="text-xs font-semibold">测绘引擎账号与剩余积分</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      disabled={refreshingSingle}
                      onClick={() => handleRefreshSingle()}
                    >
                      <RefreshCw className={cn('h-3 w-3', refreshingSingle && 'animate-spin')} /> 刷新
                    </Button>
                  </div>
                  <div className="space-y-2">
                    {quotas?.map((q) => (
                      <div
                        key={q.provider}
                        className={cn(
                          'rounded-lg border p-2.5 text-xs',
                          !q.enabled ? 'border-amber-500/45 bg-amber-500/10' : 'bg-background/60'
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 font-semibold">
                            <span
                              className={cn(
                                'h-2 w-2 rounded-full',
                                !q.enabled
                                  ? 'bg-amber-400'
                                  : q.connected
                                  ? 'bg-emerald-400'
                                  : q.configured
                                  ? 'bg-rose-500'
                                  : 'bg-zinc-500'
                              )}
                            />
                            {q.display_name}
                          </div>
                          <span
                            className={cn(
                              'font-semibold tabular-nums',
                              !q.enabled ? 'text-amber-700 dark:text-amber-300' : 'text-primary'
                            )}
                          >
                            {!q.enabled
                              ? '已关闭'
                              : q.connected
                              ? `${q.remaining_credits.toLocaleString()} pts`
                              : q.configured
                              ? '异常'
                              : '未配置'}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                          <span className="truncate font-mono">{q.username || '未登录'}</span>
                          <span>{q.plan || q.message || '-'}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="mt-3 h-8 w-full text-xs"
                    onClick={() => {
                      setMobileQuotaOpen(false)
                      navigate('/providers')
                    }}
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> 前往测绘引擎配置
                  </Button>
                </div>
              )}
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
                className="flex items-center gap-1.5 rounded-full border bg-background/80 py-1 pl-1 pr-2 sm:gap-2 sm:pl-1.5 sm:pr-2.5 text-left transition-colors hover:border-primary/50 hover:bg-accent cursor-pointer"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                  {initials}
                </span>
                <div className="hidden leading-tight sm:block">
                  <div className="max-w-24 truncate text-xs font-semibold">
                    {user?.display_name || user?.username}
                  </div>
                </div>
                <Badge
                  variant={
                    user?.role === 'admin'
                      ? 'default'
                      : user?.role === 'analyst'
                      ? 'success'
                      : 'secondary'
                  }
                  className="hidden h-4 px-1.5 text-[10px] lg:inline-flex"
                >
                  {roleLabel(user?.role || '')}
                </Badge>
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
              </button>

              {userMenuOpen && (
                <div
                  style={{ backgroundColor: 'var(--popover)' }}
                  className="absolute right-0 top-11 z-50 w-60 rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-2xl ring-1 ring-black/5 dark:ring-white/10"
                >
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
                      <div className="truncate text-xs text-muted-foreground">{user.email}</div>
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
                        navigate('/api-tokens')
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium hover:bg-accent cursor-pointer"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                      API Token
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

        {/* Page Content with responsive padding */}
        <main className="flex-1 overflow-auto p-3 sm:p-5 lg:p-6">
          <RouteBoundary>
            <Outlet />
          </RouteBoundary>
        </main>
      </div>

      {/* Change Password Modal */}
      <Dialog open={pwdOpen} onOpenChange={setPwdOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>修改账号密码</DialogTitle>
            <DialogDescription>
              请输入当前密码以及至少 8 位的新密码。修改后其他设备上的登录会失效，你名下的所有 API Token（MCP / Skill 使用的密钥）也会被吊销，需要重新创建。
            </DialogDescription>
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

function QuotaPopoverCard({
  q,
  refreshing,
  onRefresh,
  onManage,
}: {
  q: QuotaInfo
  refreshing: boolean
  onRefresh: () => void
  onManage: () => void
}) {
  return (
    <div
      style={{ backgroundColor: 'var(--popover)' }}
      className="absolute right-0 top-10 z-50 w-76 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-2xl ring-1 ring-black/5 dark:ring-white/10"
    >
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
            {q.provider === 'quake' ? 'API v3' : q.provider === 'fofa' ? 'API v1' : 'API v2'}
          </Badge>
        </div>
        <span className="flex items-center gap-1 text-xs font-medium">
          {!q.enabled ? (
            <>
              <XCircle className="h-3.5 w-3.5 text-amber-400" />
              <span className="text-amber-500 dark:text-amber-300">已关闭</span>
            </>
          ) : q.connected ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-emerald-400">已连通</span>
            </>
          ) : (
            <>
              <XCircle className={cn('h-3.5 w-3.5', q.configured ? 'text-rose-500' : 'text-zinc-400')} />
              <span className={q.configured ? 'text-rose-500' : 'text-muted-foreground'}>
                {q.configured ? '异常' : '未配置'}
              </span>
            </>
          )}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
        <div>
          <div className="text-xs text-muted-foreground">平台账号</div>
          <div className="mt-0.5 truncate font-mono font-semibold" title={q.username || '-'}>
            {q.username || '-'}
          </div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">会员等级</div>
          <div className="mt-0.5 truncate font-medium">{q.plan || '-'}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">总可用积分</div>
          <div className="mt-0.5 text-sm font-semibold tabular-nums text-primary">
            {q.connected ? q.remaining_credits.toLocaleString() : '-'}
          </div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">到期时间</div>
          <div className="mt-0.5 font-mono text-xs">{q.expire_date || '-'}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">月度 / 常规</div>
          <div className="mt-0.5 tabular-nums">
            {q.connected ? q.monthly_credits.toLocaleString() : '-'}
          </div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">永久 / 扩展</div>
          <div className="mt-0.5 tabular-nums">
            {q.connected ? q.persistent_credits.toLocaleString() : '-'}
          </div>
        </div>
      </div>

      <div className="mt-3 rounded-lg bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground">
        <div className="truncate" title={q.message || ''}>
          状态：{q.message || '-'}
        </div>
        <div className="mt-0.5 font-mono text-xs opacity-80">
          更新：{formatDateTime(q.checked_at)}
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2">
        <Button
          variant="outline"
          size="sm"
          className="h-7 flex-1 text-xs"
          disabled={refreshing}
          onClick={onRefresh}
        >
          <RefreshCw className={cn('h-3 w-3', refreshing && 'animate-spin')} />
          刷新
        </Button>
        <Button variant="secondary" size="sm" className="h-7 flex-1 text-xs" onClick={onManage}>
          <ExternalLink className="h-3 w-3" /> 引擎配置
        </Button>
      </div>
    </div>
  )
}
