import { Fragment } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { Select, SelectItem, SelectItemGroup } from '@carbon/react'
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
  const navigate = useNavigate()
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin')
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => isAdmin || !i.admin) }))
  const current = groups.flatMap((g) => g.items).find((i) => i.id === section)
  if (!current) return <Navigate to="/settings/tokens" replace />

  return (
    <div className="vl-split vl-console vl-settings">
      <nav className="vl-split-side vl-settings-nav" aria-label="设置分区">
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
      {/* where there is no room for the column, one field holds every section in view */}
      <div className="vl-settings-picker">
        <Select
          id="settings-section"
          labelText="设置分区"
          hideLabel
          value={section}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => navigate(`/settings/${e.target.value}`)}
        >
          {groups.map((g) => (
            <SelectItemGroup key={g.title} label={g.title}>
              {g.items.map((item) => (
                <SelectItem key={item.id} value={item.id} text={item.label} />
              ))}
            </SelectItemGroup>
          ))}
        </Select>
      </div>
      <div className="vl-split-main">
        <current.Section />
      </div>
    </div>
  )
}
