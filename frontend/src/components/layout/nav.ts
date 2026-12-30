import { Dashboard, DataBase, Enterprise, Radar, RecentlyViewed, Settings } from '@carbon/icons-react'

/** The product's primary navigation, shared by the header and the narrow-screen menu. */
export const PRIMARY_NAV = [
  { to: '/dashboard', label: '工作台', icon: Dashboard },
  { to: '/', label: '测绘', icon: Radar },
  { to: '/targets', label: '目标企业', icon: Enterprise },
  { to: '/assets', label: '资产', icon: DataBase },
  { to: '/records', label: '记录', icon: RecentlyViewed },
  { to: '/settings', label: '设置', icon: Settings },
]

export function isNavActive(to: string, pathname: string): boolean {
  return to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`)
}

/** Everything the command palette can jump to. */
export const DESTINATIONS: { to: string; label: string; group: string; admin?: boolean; write?: boolean }[] = [
  { group: '工作台', label: '工作台', to: '/dashboard' },
  { group: '测绘', label: '资产测绘', to: '/' },
  { group: '测绘', label: '批量测绘', to: '/?mode=batch', write: true },
  { group: '测绘', label: '测绘工具箱（Favicon / 证书 / CIDR）', to: '/?tools=1' },
  { group: '目标企业', label: '企业清单与股权', to: '/targets' },
  { group: '目标企业', label: 'ICP 备案库', to: '/targets/icp' },
  { group: '资产', label: '资产台账', to: '/assets' },
  { group: '资产', label: '监控任务', to: '/assets/monitors' },
  { group: '资产', label: '变更告警', to: '/assets/alerts' },
  { group: '资产', label: '通知渠道', to: '/assets/channels' },
  { group: '记录', label: '导出任务', to: '/records/exports' },
  { group: '记录', label: '查询历史', to: '/records/history' },
  { group: '记录', label: '收藏语法', to: '/records/saved' },
  { group: '记录', label: '积分流水', to: '/records/credits' },
  { group: '设置', label: 'API Token 与 MCP', to: '/settings/tokens' },
  { group: '设置', label: '偏好与缓存', to: '/settings/preferences' },
  { group: '设置', label: '测绘引擎', to: '/settings/providers' },
  { group: '设置', label: '大模型', to: '/settings/llm' },
  { group: '设置', label: '用户与权限', to: '/settings/users', admin: true },
  { group: '设置', label: '审计日志', to: '/settings/audit', admin: true },
]
