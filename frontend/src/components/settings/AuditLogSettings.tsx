import { useQuery } from '@tanstack/react-query'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag } from '@carbon/react'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { PageHeader } from '@/components/common/PageHeader'

export function AuditLogSettings() {
  const { data: auditLogs } = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => api.listAuditLogs(80),
  })

  return (
    <div className="vl-page">
      <PageHeader title="审计日志" description="最近 80 条安全相关操作记录" />
      <section className="vl-panel">
            <div className="vl-table-wrap">
              <Table size="sm" aria-label="审计日志">
                <TableHead>
                  <TableRow>
                    {['时间', '操作人', '事件类型', '目标对象', '详情', '来源 IP'].map((h) => (
                      <TableHeader key={h}>{h}</TableHeader>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {auditLogs?.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className="whitespace-nowrap">{formatDateTime(log.created_at)}</TableCell>
                      <TableCell>{log.username || '-'}</TableCell>
                      <TableCell>
                        <Tag type="gray" size="sm" className="font-mono">
                          {log.action}
                        </Tag>
                      </TableCell>
                      <TableCell className="font-mono">{log.target || '-'}</TableCell>
                      <TableCell>{log.detail}</TableCell>
                      <TableCell className="font-mono">{log.ip}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
      </section>
    </div>
  )
}
