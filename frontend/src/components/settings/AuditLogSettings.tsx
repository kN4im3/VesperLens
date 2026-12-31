import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Search, Select, SelectItem } from '@carbon/react'
import { Catalog, SearchLocate } from '@carbon/icons-react'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { DataList, type Column } from '@/components/common/DataList'
import { EmptyState } from '@/components/common/EmptyState'
import { QueryBody } from '@/components/common/LoadStates'
import { PageHeader } from '@/components/common/PageHeader'
import type { AuditLog } from '@/types'

const LIMIT = 80

// What the server records, in words; an action not listed here shows as its code.
const ACTIONS: Record<string, string> = {
  'auth.login': '登录',
  'auth.login_failed': '登录失败',
  'auth.login_locked': '锁定期内登录被拒',
  'auth.reauth.locked': '密码复核被锁定',
  'auth.change_password': '修改密码',
  'auth.token.create': '创建 API 令牌',
  'auth.token.revoke': '吊销 API 令牌',
  'admin.token.revoke': '管理员吊销令牌',
  'user.create': '创建账号',
  'user.update': '修改账号',
  'user.reset_password': '重置密码',
  'user.delete': '删除账号',
  'provider.update': '修改测绘引擎',
  'llm.create': '添加大模型',
  'llm.update': '修改大模型',
  'llm.default': '设置默认模型',
  'llm.delete': '删除大模型',
  'settings.update': '修改系统设置',
  'cache.clear': '清空缓存',
  'search.batch': '批量查询',
  'search.export': '导出查询结果',
  'export.task.create': '发起导出任务',
  'project.create': '创建资产项目',
  'project.add_assets': '资产加入项目',
  'project.archive': '归档项目',
  'project.unarchive': '取消归档',
  'project.delete': '删除项目',
  'channel.create': '添加通知渠道',
  'channel.delete': '删除通知渠道',
  'monitor.create': '创建监控任务',
  'monitor.run': '执行监控任务',
  'enterprise.create': '添加企业',
  'enterprise.update': '修改企业',
  'enterprise.delete': '删除企业',
  'enterprise.import': '导入企业',
  'enterprise.aggregate': '企业资产聚合',
  'enterprise.assets.export': '导出企业资产',
  'enterprise.relation.create': '添加企业关系',
  'icp.lookup': '备案查询',
  'icp.export': '导出备案记录',
}

const GROUPS = [
  { id: 'all', label: '全部事件', prefixes: [''] },
  { id: 'account', label: '登录、账号与令牌', prefixes: ['auth.', 'user.', 'admin.'] },
  { id: 'config', label: '引擎、模型与系统配置', prefixes: ['provider.', 'llm.', 'settings.', 'cache.'] },
  { id: 'data', label: '查询、导出与资产', prefixes: ['search.', 'export.', 'project.', 'monitor.', 'channel.', 'enterprise.', 'icp.'] },
]

export function AuditLogSettings() {
  const query = useQuery({ queryKey: ['audit-logs'], queryFn: () => api.listAuditLogs(LIMIT) })
  const [filter, setFilter] = useState('')
  const [group, setGroup] = useState('all')

  const prefixes = GROUPS.find((g) => g.id === group)!.prefixes
  const term = filter.trim().toLowerCase()
  const total = query.data?.length ?? 0
  const shown =
    query.data?.filter(
      (log) =>
        prefixes.some((p) => log.action.startsWith(p)) &&
        (!term ||
          [log.username, log.action, ACTIONS[log.action], log.target, log.detail, log.ip].some((v) =>
            v?.toLowerCase().includes(term)
          ))
    ) ?? []
  const narrowed = group !== 'all' || Boolean(term)

  const columns: Column<AuditLog>[] = [
    {
      key: 'action',
      header: '事件',
      width: '12rem',
      place: 'title',
      cell: (log) => (
        <>
          <div className="vl-cell-name">{ACTIONS[log.action] ?? log.action}</div>
          {ACTIONS[log.action] && <div className="vl-support font-mono">{log.action}</div>}
        </>
      ),
    },
    { key: 'detail', header: '详情', place: 'plain', cell: (log) => log.detail },
    { key: 'target', header: '目标对象', width: '11rem', place: 'labelled', cell: (log) => log.target || '-' },
    { key: 'user', header: '操作人', width: '8rem', place: 'labelled', cell: (log) => log.username || '-' },
    { key: 'ip', header: '来源 IP', width: '9rem', place: 'labelled', cell: (log) => <span className="font-mono">{log.ip}</span> },
    {
      key: 'time',
      header: '时间',
      width: '11rem',
      place: 'labelled',
      cell: (log) => <span className="vl-time">{formatDateTime(log.created_at)}</span>,
    },
  ]

  return (
    <div className="vl-page">
      <PageHeader title="审计日志" description={`最近 ${LIMIT} 条安全相关操作记录，搜索和筛选只在这些记录中进行。`} />
      <section className="vl-panel">
        {total > 0 && (
          <div className="vl-toolbar">
            <div className="vl-toolbar-search">
              <Search
                id="audit-filter"
                size="md"
                labelText="搜索审计日志"
                closeButtonLabelText="清空搜索"
                placeholder="按操作人、对象、详情或 IP 搜索"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </div>
            <div className="vl-filter">
              <Select
                id="audit-group"
                labelText="事件类型"
                hideLabel
                value={group}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setGroup(e.target.value)}
              >
                {GROUPS.map((g) => (
                  <SelectItem key={g.id} value={g.id} text={g.label} />
                ))}
              </Select>
            </div>
            <p className="vl-support" role="status">
              {narrowed ? `匹配 ${shown.length} / ${total} 条` : `共 ${total} 条`}
            </p>
          </div>
        )}
        <QueryBody
          query={query}
          failed="审计日志读取失败"
          empty={<EmptyState icon={Catalog} title="暂无审计记录" />}
        >
          {() =>
            shown.length ? (
              <DataList label="审计日志" rows={shown} rowKey={(log) => log.id} columns={columns} wideAt={62} />
            ) : (
              <EmptyState
                icon={SearchLocate}
                title="未找到匹配的记录"
                action={
                  <Button
                    kind="tertiary"
                    size="sm"
                    onClick={() => {
                      setFilter('')
                      setGroup('all')
                    }}
                  >
                    清除筛选
                  </Button>
                }
              />
            )
          }
        </QueryBody>
      </section>
    </div>
  )
}
