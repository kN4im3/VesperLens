import { Fragment, useEffect, useRef } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import { AuditLogSettings } from '@/components/settings/AuditLogSettings'
import { PreferenceSettings } from '@/components/settings/PreferenceSettings'
import { APITokensPage } from '@/pages/APITokensPage'
import { LLMProvidersPage } from '@/pages/LLMProvidersPage'
import { ProvidersPage } from '@/pages/ProvidersPage'
import { UsersPage } from '@/pages/UsersPage'

const GROUPS = [
  {
    title: '个人',
    items: [
      { id: 'tokens', label: 'API Token 与 MCP', Section: APITokensPage, admin: false },
      { id: 'preferences', label: '偏好与缓存', Section: PreferenceSettings, admin: false },
    ],
  },
  {
    title: '平台',
    items: [
      { id: 'providers', label: '测绘引擎', Section: ProvidersPage, admin: false },
      { id: 'llm', label: '大模型', Section: LLMProvidersPage, admin: false },
      { id: 'users', label: '用户与权限', Section: UsersPage, admin: true },
      { id: 'audit', label: '审计日志', Section: AuditLogSettings, admin: true },
    ],
  },
]

export function SettingsPage() {
  const { section = 'tokens' } = useParams()
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin')
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => isAdmin || !i.admin) }))
  const current = groups.flatMap((g) => g.items).find((i) => i.id === section)
  // On a narrow screen the menu is a sideways row; keep the open section inside it.
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [section])
  if (!current) return <Navigate to="/settings/tokens" replace />

  return (
    <div className="vl-split">
      <nav ref={navRef} className="vl-split-side vl-settings-nav" aria-label="设置分区">
        {groups.map((g) => (
          <Fragment key={g.title}>
            <span className="vl-nav-group">{g.title}</span>
            {g.items.map((item) => (
              <Link
                key={item.id}
                to={`/settings/${item.id}`}
                className={cn('vl-navitem', item.id === section && 'vl-navitem--active')}
                aria-current={item.id === section ? 'page' : undefined}
              >
                {item.label}
              </Link>
            ))}
          </Fragment>
        ))}
      </nav>
      <div className="vl-split-main">
        <current.Section />
      </div>
    </div>
  )
}
