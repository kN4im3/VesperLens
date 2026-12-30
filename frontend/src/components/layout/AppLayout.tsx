import { Fragment, useEffect, useRef, useState, type ComponentType } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { RouteBoundary } from '@/components/layout/RouteBoundary'
import { useQuery } from '@tanstack/react-query'
import {
  Breadcrumb,
  BreadcrumbItem,
  Button,
  Header,
  HeaderGlobalAction,
  HeaderGlobalBar,
  HeaderMenuButton,
  HeaderName,
  HeaderPanel,
  PasswordInput,
  SideNav,
  SideNavDivider,
  SideNavItems,
  SideNavLink,
  SkipToContent,
  Switcher,
  SwitcherDivider,
  SwitcherItem,
  Tag,
} from '@carbon/react'
import {
  Api,
  Asleep,
  Bot,
  Catalog,
  Chat,
  Dashboard,
  Enterprise,
  Folder,
  Light,
  ListChecked,
  Meter,
  Network_3,
  Notification,
  Renew,
  Search,
  Settings,
  Tools,
  UserAvatar,
  UserMultiple,
  Wallet,
  Wikis,
  RecentlyViewed,
  Chip,
  type CarbonIconType,
} from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { cn, formatDateTime, roleLabel } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { QuotaInfo } from '@/types'
import { FormModal } from '@/components/common/FormModal'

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
    icon: CarbonIconType
    roles: string[]
  }[]
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: '核心测绘',
    items: [
      { to: '/dashboard', label: '概览大盘', icon: Dashboard, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/', label: '资产测绘', icon: Search, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/ai', label: 'AI 助手', icon: Chat, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/batch', label: '批量测绘', icon: ListChecked, roles: ['admin', 'analyst'] },
    ],
  },
  {
    title: '企业情报',
    items: [
      { to: '/enterprises', label: '企业清单', icon: Enterprise, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/icp', label: 'ICP 备案', icon: Wikis, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/enterprise-agg', label: '企业聚合', icon: Network_3, roles: ['admin', 'analyst', 'viewer'] },
    ],
  },
  {
    title: '资产运营',
    items: [
      { to: '/projects', label: '资产台账', icon: Folder, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/monitors', label: '监控告警', icon: Notification, roles: ['admin', 'analyst', 'viewer'] },
    ],
  },
  {
    title: '效率工具',
    items: [
      { to: '/toolbox', label: '测绘工具箱', icon: Tools, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/history', label: '导出与历史', icon: RecentlyViewed, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/credits', label: '积分明细', icon: Wallet, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/api-tokens', label: 'API Token · MCP', icon: Api, roles: ['admin', 'analyst', 'viewer'] },
    ],
  },
  {
    title: '平台管理',
    items: [
      { to: '/providers', label: '测绘引擎', icon: Chip, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/llm', label: '大模型配置', icon: Bot, roles: ['admin', 'analyst', 'viewer'] },
      { to: '/users', label: '用户与权限', icon: UserMultiple, roles: ['admin'] },
      { to: '/settings', label: '系统设置', icon: Settings, roles: ['admin', 'analyst', 'viewer'] },
    ],
  },
]

// Carbon forwards `as` to the rendered element (router link / real button), but its types omit it.
const NavItem = SwitcherItem as unknown as ComponentType<Record<string, unknown>>

const SIDEBAR_KEY = 'vesperlens_sidebar_collapsed'
/** Carbon's "lg" breakpoint: from here up the side navigation is persistent. */
const DESKTOP_QUERY = '(min-width: 66rem)'

function useIsDesktop() {
  const [desktop, setDesktop] = useState(() => window.matchMedia(DESKTOP_QUERY).matches)
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY)
    const onChange = () => setDesktop(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return desktop
}

function quotaStatus(q: QuotaInfo): { label: string; dot: string; tag: 'warm-gray' | 'green' | 'red' | 'gray' } {
  if (!q.enabled) return { label: '已关闭', dot: 'vl-dot--warning', tag: 'warm-gray' }
  if (q.connected) return { label: '已连通', dot: 'vl-dot--success', tag: 'green' }
  if (q.configured) return { label: '异常', dot: 'vl-dot--error', tag: 'red' }
  return { label: '未配置', dot: '', tag: 'gray' }
}

export function AppLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, logout, theme, toggleTheme } = useAuthStore()
  const isDesktop = useIsDesktop()

  // Desktop: the side navigation can be collapsed to Carbon's icon rail.
  const [collapsed, setCollapsed] = useState<boolean>(() => localStorage.getItem(SIDEBAR_KEY) === 'true')
  // Below the desktop breakpoint it is an overlay drawer.
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  const [pwdOpen, setPwdOpen] = useState(false)
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [savingPwd, setSavingPwd] = useState(false)

  // Header panels (engine quotas / user menu); at most one is open.
  const [panel, setPanel] = useState<'quota' | 'user' | null>(null)
  const [refreshingSingle, setRefreshingSingle] = useState(false)
  const headerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setMobileMenuOpen(false)
    setPanel(null)
  }, [location.pathname])

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) setPanel(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPanel(null)
    }
    document.addEventListener('mousedown', onClickOutside)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClickOutside)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  const toggleSidebar = () => {
    if (!isDesktop) {
      setMobileMenuOpen((v) => !v)
      return
    }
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
    setPanel(null)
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

  const crumb = ROUTE_BREADCRUMBS[location.pathname] || { label: '工作台' }
  const rail = isDesktop && collapsed
  const menuLabel = isDesktop ? (collapsed ? '展开侧边栏' : '收起侧边栏') : '打开导航菜单'
  const roleTag = user?.role === 'admin' ? 'blue' : user?.role === 'analyst' ? 'green' : 'gray'

  return (
    <>
      <div ref={headerRef}>
        <Header aria-label="VesperLens 资产测绘平台">
          <SkipToContent />
          <HeaderMenuButton
            aria-label={menuLabel}
            isCollapsible
            isActive={!isDesktop && mobileMenuOpen}
            onClick={toggleSidebar}
          />
          <HeaderName as={Link} to="/dashboard" prefix="">
            VesperLens
          </HeaderName>

          <HeaderGlobalBar>
            {/* At-a-glance engine balances; the details live in the panel. */}
            <div className="mr-2 hidden items-center lg:flex">
              {quotas?.map((q) => {
                const st = quotaStatus(q)
                return (
                  <Button
                    key={q.provider}
                    kind="ghost"
                    size="lg"
                    onClick={() => setPanel((p) => (p === 'quota' ? null : 'quota'))}
                  >
                    <span className={cn('vl-dot mr-2', st.dot)} />
                    {q.provider === 'quake' ? 'Quake' : q.display_name}
                    <span className="ml-2 tabular-nums text-secondary">
                      {q.enabled && q.connected ? q.remaining_credits.toLocaleString() : st.label}
                    </span>
                  </Button>
                )
              })}
            </div>
            <HeaderGlobalAction
              aria-label="测绘引擎账号与积分"
              isActive={panel === 'quota'}
              aria-expanded={panel === 'quota'}
              onClick={() => setPanel((p) => (p === 'quota' ? null : 'quota'))}
            >
              <Meter size={20} />
            </HeaderGlobalAction>
            <HeaderGlobalAction aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'} onClick={toggleTheme}>
              {theme === 'dark' ? <Light size={20} /> : <Asleep size={20} />}
            </HeaderGlobalAction>
            <HeaderGlobalAction
              aria-label="账号菜单"
              isActive={panel === 'user'}
              aria-expanded={panel === 'user'}
              onClick={() => setPanel((p) => (p === 'user' ? null : 'user'))}
              tooltipAlignment="end"
            >
              <UserAvatar size={20} />
            </HeaderGlobalAction>
          </HeaderGlobalBar>

          <HeaderPanel aria-label="账号菜单" expanded={panel === 'user'} addFocusListeners={false}>
            {panel === 'user' && (
              <>
                <div className="flex flex-col gap-1 p-4">
                  <span className="vl-heading truncate">{user?.display_name || user?.username}</span>
                  <span className="truncate font-mono text-xs text-secondary">@{user?.username}</span>
                  {user?.email && <span className="truncate text-xs text-secondary">{user.email}</span>}
                  <div>
                    <Tag type={roleTag} size="sm">
                      {roleLabel(user?.role || '')}
                    </Tag>
                  </div>
                </div>
                <Switcher aria-label="账号操作" expanded>
                  <SwitcherDivider />
                  <NavItem as={Link} to="/settings" aria-label="主题与系统设置">
                    主题与系统设置
                  </NavItem>
                  <NavItem as={Link} to="/api-tokens" aria-label="API Token">
                    API Token
                  </NavItem>
                  <NavItem
                    as="button"
                    type="button"
                    aria-label="修改登录密码"
                    onClick={() => {
                      setPanel(null)
                      setPwdOpen(true)
                    }}
                  >
                    修改登录密码
                  </NavItem>
                  <SwitcherDivider />
                  <NavItem as="button"
                    type="button" aria-label="退出登录" onClick={handleLogout}>
                    退出登录
                  </NavItem>
                </Switcher>
              </>
            )}
          </HeaderPanel>

          <HeaderPanel
            aria-label="测绘引擎账号与积分"
            expanded={panel === 'quota'}
            addFocusListeners={false}
            className={panel === 'quota' ? 'vl-quota-panel' : undefined}
          >
            {panel === 'quota' && (
              <div className="flex flex-col gap-4 p-4">
                <h2 className="vl-heading">测绘引擎账号与积分</h2>
                {quotas?.map((q) => (
                  <QuotaCard key={q.provider} q={q} />
                ))}
                <div className="flex gap-2">
                  <Button
                    kind="tertiary"
                    size="sm"
                    renderIcon={Renew}
                    disabled={refreshingSingle || refreshingQuotas}
                    onClick={() => handleRefreshSingle()}
                  >
                    {refreshingSingle || refreshingQuotas ? '刷新中...' : '刷新额度'}
                  </Button>
                  <Button
                    kind="ghost"
                    size="sm"
                    onClick={() => {
                      setPanel(null)
                      navigate('/providers')
                    }}
                  >
                    引擎配置
                  </Button>
                </div>
              </div>
            )}
          </HeaderPanel>
        </Header>
      </div>

      <SideNav
        aria-label="主导航"
        expanded={isDesktop ? !collapsed : mobileMenuOpen}
        isRail={rail}
        isPersistent={isDesktop}
        onOverlayClick={() => setMobileMenuOpen(false)}
        className={rail ? 'vl-nav-rail' : undefined}
      >
        <SideNavItems>
          {filteredGroups.map((group, index) => (
            <Fragment key={group.title}>
              {index > 0 && <SideNavDivider />}
              <li className="vl-nav-heading" aria-hidden="true">
                {group.title}
              </li>
              {group.items.map((item) => (
                <SideNavLink
                  key={item.to}
                  as={Link}
                  to={item.to}
                  renderIcon={item.icon}
                  isActive={location.pathname === item.to}
                  aria-current={location.pathname === item.to ? 'page' : undefined}
                >
                  {item.label}
                </SideNavLink>
              ))}
            </Fragment>
          ))}
        </SideNavItems>
      </SideNav>

      <main id="main-content" className={cn('vl-content', rail && 'vl-content--rail')}>
        <Breadcrumb noTrailingSlash className="mb-4">
          {crumb.group && (
            <BreadcrumbItem>
              <span>{crumb.group}</span>
            </BreadcrumbItem>
          )}
          <BreadcrumbItem isCurrentPage>
            <span>{crumb.label}</span>
          </BreadcrumbItem>
        </Breadcrumb>
        <RouteBoundary>
          <Outlet />
        </RouteBoundary>
      </main>

      <FormModal
        open={pwdOpen}
        onClose={() => setPwdOpen(false)}
        title="修改账号密码"
        description="请输入当前密码以及至少 8 位的新密码。修改后其他设备上的登录会失效，你名下的所有 API Token（MCP / Skill 使用的密钥）也会被吊销，需要重新创建。"
        onSubmit={handlePasswordSubmit}
        submitText={savingPwd ? '提交中...' : '确认修改'}
        submitDisabled={savingPwd}
      >
        <PasswordInput
          id="pwd-old"
          labelText="当前密码"
          autoComplete="current-password"
          required
          value={oldPwd}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOldPwd(e.target.value)}
        />
        <PasswordInput
          id="pwd-new"
          labelText="新密码（不少于 8 位）"
          autoComplete="new-password"
          required
          minLength={8}
          value={newPwd}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewPwd(e.target.value)}
        />
      </FormModal>
    </>
  )
}

function QuotaCard({ q }: { q: QuotaInfo }) {
  const st = quotaStatus(q)
  const n = (v: number) => (q.connected ? v.toLocaleString() : '-')
  const rows: [string, string][] = [
    ['平台账号', q.username || '-'],
    ['会员等级', q.plan || '-'],
    ['总可用积分', n(q.remaining_credits)],
    ['到期时间', q.expire_date || '-'],
    ['月度 / 常规', n(q.monthly_credits)],
    ['永久 / 扩展', n(q.persistent_credits)],
  ]
  return (
    <section className="vl-panel vl-panel-body text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="vl-heading">{q.display_name}</span>
        <Tag type={st.tag} size="sm">
          {st.label}
        </Tag>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-2">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-helper">{label}</dt>
            <dd className="m-0 truncate tabular-nums" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 text-secondary">状态：{q.message || '-'}</div>
      <div className="text-helper">更新：{formatDateTime(q.checked_at)}</div>
    </section>
  )
}
