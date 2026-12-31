import { LogoMark, Wordmark } from '@/components/common/Logo'
import { lazy, Suspense, useEffect, useRef, useState, type ComponentProps, type ComponentType, useSyncExternalStore } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Header,
  HeaderGlobalAction,
  HeaderGlobalBar,
  HeaderMenuButton,
  HeaderMenuItem,
  HeaderName,
  HeaderNavigation,
  HeaderPanel,
  HeaderSideNavItems,
  PasswordInput,
  SideNav,
  SideNavItems,
  SideNavLink,
  SkipToContent,
  Switcher,
  SwitcherDivider,
  SwitcherItem,
  Tag,
} from '@carbon/react'
import { Asleep, Light, Notification, Search, UserAvatar, Watson } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { cn, formatDateTime, roleLabel } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import { useUiStore } from '@/store/uiStore'
import { FormModal } from '@/components/common/FormModal'
import { KeptPageBoundary, RouteBoundary } from '@/components/layout/RouteBoundary'
import { CommandPalette } from '@/components/layout/CommandPalette'
import { isNavActive, PRIMARY_NAV } from '@/components/layout/nav'

const SearchPage = lazy(() => import('@/pages/SearchPage').then((m) => ({ default: m.SearchPage })))
const AssistantPanel = lazy(() =>
  import('@/components/assistant/AssistantPanel').then((m) => ({ default: m.AssistantPanel }))
)

// Carbon forwards `as` to the rendered element (router link / real button), but its types omit it.
const NavItem = SwitcherItem as unknown as ComponentType<Record<string, unknown>>
// Same for the badge, which the header action hands on to the underlying icon button.
const BadgedAction = HeaderGlobalAction as unknown as ComponentType<
  ComponentProps<typeof HeaderGlobalAction> & { badgeCount?: number }
>

/** Alerts newer than this id have not been looked at in this browser. */
const SEEN_ALERT_KEY = 'vesperlens_seen_alert'

/** Phones where the wordmark and five 44px header actions do not both fit. */
const CROWDED_HEADER = '(min-width: 344.5px) and (max-width: 389.98px)'

function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches
  )
}

export function AppLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, signOut, theme, toggleTheme } = useAuthStore()
  const { aiOpen, openAi, closeAi } = useUiStore()

  const [menuOpen, setMenuOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  // The assistant keeps its conversation once opened, so it stays mounted after the first time.
  const [aiMounted, setAiMounted] = useState(false)
  // Likewise the query workspace, whose tabs and results should survive a visit elsewhere.
  const onSearch = location.pathname === '/'
  const [searchMounted, setSearchMounted] = useState(onSearch)

  const [pwdOpen, setPwdOpen] = useState(false)
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [savingPwd, setSavingPwd] = useState(false)

  // Header panels (notifications / account); at most one is open.
  const [panel, setPanel] = useState<'alerts' | 'user' | null>(null)
  const headerRef = useRef<HTMLDivElement | null>(null)
  // The button that opened the menu or a panel, so closing it can hand the focus back.
  const openerRef = useRef<HTMLElement | null>(null)
  // There the theme switch moves into the account menu.
  const themeInMenu = useMediaQuery(CROWDED_HEADER)
  const themeLabel = theme === 'dark' ? '切换浅色模式' : '切换深色模式'

  const { data: alerts } = useQuery({
    queryKey: ['monitor-alerts'],
    queryFn: api.listMonitorAlerts,
    refetchInterval: 60_000,
  })
  const [seenAlert, setSeenAlert] = useState(() => Number(localStorage.getItem(SEEN_ALERT_KEY) || 0))
  const unread = alerts?.filter((a) => a.id > seenAlert).length ?? 0

  useEffect(() => {
    if (aiOpen) setAiMounted(true)
  }, [aiOpen])

  useEffect(() => {
    if (onSearch) setSearchMounted(true)
  }, [onSearch])

  useEffect(() => {
    setMenuOpen(false)
    setPanel(null)
  }, [location.pathname])

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) setPanel(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (panel || menuOpen)) {
        setPanel(null)
        setMenuOpen(false)
        openerRef.current?.focus()
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        openerRef.current = document.activeElement as HTMLElement | null
        // Never open underneath another dialog; the same keys still close the palette itself.
        setPaletteOpen((v) => !v && !document.querySelector('.cds--modal.is-visible'))
      }
    }
    document.addEventListener('mousedown', onClickOutside)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClickOutside)
      document.removeEventListener('keydown', onKey)
    }
  }, [panel, menuOpen])

  const toggleAlerts = () => {
    setPanel((p) => (p === 'alerts' ? null : 'alerts'))
    const newest = Math.max(seenAlert, ...(alerts?.map((a) => a.id) ?? []))
    setSeenAlert(newest)
    localStorage.setItem(SEEN_ALERT_KEY, String(newest))
  }

  const handleLogout = () => {
    setPanel(null)
    signOut()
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


  const roleTag = user?.role === 'admin' ? 'blue' : user?.role === 'analyst' ? 'green' : 'gray'
  const navLinks = PRIMARY_NAV.map((item) => ({ ...item, active: isNavActive(item.to, location.pathname) }))

  return (
    <>
      <div
        ref={headerRef}
        onClickCapture={(e) => {
          const opener = (e.target as Element).closest<HTMLElement>('.cds--header__action')
          if (opener) openerRef.current = opener
        }}
      >
        <Header aria-label="VesperLens 资产测绘平台">
          <SkipToContent />
          <HeaderMenuButton
            aria-label={menuOpen ? '关闭导航菜单' : '打开导航菜单'}
            isActive={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          />
          <HeaderName as={Link} to="/dashboard" prefix="">
            <span className="vl-brand">
              <LogoMark />
              <Wordmark />
            </span>
          </HeaderName>
          <HeaderNavigation aria-label="主导航">
            {navLinks.map((item) => (
              <HeaderMenuItem
                key={item.to}
                as={Link}
                to={item.to}
                isActive={item.active}
                aria-current={item.active ? 'page' : undefined}
              >
                <span className="vl-nav-label">
                  <item.icon aria-hidden="true" />
                  {item.label}
                </span>
              </HeaderMenuItem>
            ))}
          </HeaderNavigation>

          <HeaderGlobalBar>
            <HeaderGlobalAction aria-label="跳转或查询 (Ctrl/⌘ K)" onClick={() => setPaletteOpen(true)}>
              <Search size={20} />
            </HeaderGlobalAction>
            <HeaderGlobalAction
              aria-label="AI 助手"
              isActive={aiOpen}
              aria-expanded={aiOpen}
              onClick={() => (aiOpen ? closeAi() : openAi())}
            >
              <Watson size={20} />
            </HeaderGlobalAction>
            <BadgedAction
              aria-label={unread > 0 ? `告警通知，${unread} 条未读` : '告警通知'}
              isActive={panel === 'alerts'}
              aria-expanded={panel === 'alerts'}
              badgeCount={unread > 0 ? unread : undefined}
              onClick={toggleAlerts}
            >
              <Notification size={20} />
            </BadgedAction>
            {!themeInMenu && (
              <HeaderGlobalAction aria-label={themeLabel} onClick={toggleTheme}>
                {theme === 'dark' ? <Light size={20} /> : <Asleep size={20} />}
              </HeaderGlobalAction>
            )}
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

          <HeaderPanel
            aria-label="账号菜单"
            expanded={panel === 'user'}
            addFocusListeners={false}
            className="vl-account-panel"
          >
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
                  {themeInMenu && (
                    <NavItem as="button" type="button" aria-label={themeLabel} onClick={toggleTheme}>
                      {themeLabel}
                    </NavItem>
                  )}
                  <NavItem as={Link} to="/settings/tokens" aria-label="API Token 与 MCP">
                    API Token 与 MCP
                  </NavItem>
                  <NavItem as={Link} to="/settings/preferences" aria-label="偏好设置">
                    偏好设置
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
                  <NavItem as="button" type="button" aria-label="退出登录" onClick={handleLogout}>
                    退出登录
                  </NavItem>
                </Switcher>
              </>
            )}
          </HeaderPanel>

          <HeaderPanel
            aria-label="告警通知"
            expanded={panel === 'alerts'}
            addFocusListeners={false}
            className={panel === 'alerts' ? 'vl-alerts-panel' : undefined}
          >
            {panel === 'alerts' && (
              <div>
                <h2 className="vl-heading p-4">最新变更告警</h2>
                {!alerts || alerts.length === 0 ? (
                  <div className="vl-empty">暂无告警</div>
                ) : (
                  alerts.slice(0, 8).map((a) => (
                    <Link key={a.id} to="/assets/alerts" className="vl-navitem" onClick={() => setPanel(null)}>
                      <span className="min-w-0">
                        <span className="block truncate">{a.monitor_name}</span>
                        <span className="block text-xs text-helper">{formatDateTime(a.created_at)}</span>
                      </span>
                      <Tag type="red" size="sm">+{a.new_count}</Tag>
                    </Link>
                  ))
                )}
                <Link to="/assets/alerts" className="vl-navitem" onClick={() => setPanel(null)}>
                  查看全部告警
                </Link>
              </div>
            )}
          </HeaderPanel>

          <SideNav
            className="vl-sidenav"
            aria-label="导航菜单"
            expanded={menuOpen}
            isPersistent={false}
            onOverlayClick={() => {
              setMenuOpen(false)
              openerRef.current?.focus()
            }}
          >
            <SideNavItems>
              <HeaderSideNavItems>
                {navLinks.map((item) => (
                  <SideNavLink key={item.to} as={Link} to={item.to} isActive={item.active} renderIcon={item.icon}>
                    {item.label}
                  </SideNavLink>
                ))}
              </HeaderSideNavItems>
            </SideNavItems>
          </SideNav>
        </Header>
      </div>

      <main id="main-content" className={cn('vl-content', aiOpen && 'vl-content--ai')}>
        {searchMounted && (
          <KeptPageBoundary>
            <SearchPage />
          </KeptPageBoundary>
        )}
        <RouteBoundary>
          <Outlet />
        </RouteBoundary>
      </main>

      {aiMounted && (
        <Suspense fallback={null}>
          <AssistantPanel />
        </Suspense>
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={(dismissed) => {
          setPaletteOpen(false)
          // once the dialog has let go of the focus
          if (dismissed) setTimeout(() => openerRef.current?.focus())
        }}
      />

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
