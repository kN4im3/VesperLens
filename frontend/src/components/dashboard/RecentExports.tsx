import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, IconButton, Tag } from '@carbon/react'
import { ChevronDown, ChevronRight, Download } from '@carbon/icons-react'
import { engineName } from '@/components/common/ProviderTag'
import { shortDateTime } from '@/components/dashboard/format'
import { api } from '@/lib/api'
import { describeQuery } from '@/lib/queryParser'
import { toast } from '@/lib/toast'
import { formatDateTime } from '@/lib/utils'
import type { ExportTask } from '@/types'

interface Props {
  tasks?: ExportTask[]
  failed: boolean
  retry: () => void
}

const fileType = (t: ExportTask) => (t.file_name.match(/\.([a-z0-9]+)$/i)?.[1] ?? t.format).toUpperCase()

export function RecentExports({ tasks, failed, retry }: Props) {
  const [open, setOpen] = useState<number | null>(null)
  const done = tasks?.filter((t) => t.status === 'completed').slice(0, 5) ?? []

  const download = (t: ExportTask) =>
    api.downloadExportTask(t.id, t.file_name).catch((e) => toast.error(e instanceof Error ? e.message : '下载失败'))

  return (
    <section className="vl-dash-panel" aria-labelledby="dash-exports">
      <div className="vl-dash-head">
        <h2 id="dash-exports" className="vl-heading">
          最近导出
        </h2>
        <Link to="/records/exports" className="cds--link">
          全部导出任务
        </Link>
      </div>

      {failed && !tasks ? (
        <div className="vl-dash-empty">
          导出记录加载失败
          <Button kind="ghost" size="sm" onClick={retry}>
            重试
          </Button>
        </div>
      ) : !done.length ? (
        <div className="vl-dash-empty">{tasks ? '还没有已完成的导出' : '加载中…'}</div>
      ) : (
        <ul className="vl-dash-list">
          {done.map((t) => {
            const expanded = open === t.id
            const label = describeQuery(t.query) || `导出任务 #${t.id}`
            return (
              <li key={t.id}>
                <div className="vl-dash-export">
                  <button
                    type="button"
                    className="vl-dash-disclosure"
                    aria-expanded={expanded}
                    aria-controls={`export-${t.id}`}
                    onClick={() => setOpen(expanded ? null : t.id)}
                  >
                    {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                    <span className="min-w-0 flex-1">
                      <span className="vl-dash-title">{label}</span>
                      <span className="vl-dash-support vl-dash-meta">
                        <span>{t.fetched_count.toLocaleString()} 条</span>
                        <span>{shortDateTime(t.finished_at ?? t.created_at)}</span>
                      </span>
                    </span>
                    <Tag type="gray" size="sm">
                      {fileType(t)}
                    </Tag>
                  </button>
                  <IconButton kind="ghost" size="sm" align="left" label={`下载 ${label}`} onClick={() => download(t)}>
                    <Download />
                  </IconButton>
                </div>
                <dl id={`export-${t.id}`} className="vl-dash-detail" hidden={!expanded}>
                  <dt>查询语句</dt>
                  <dd>{label}</dd>
                  <dt>文件名</dt>
                  <dd>{t.file_name || '-'}</dd>
                  <dt>引擎</dt>
                  <dd>{t.provider.split(',').map((p) => engineName(p.trim())).join('、') || '-'}</dd>
                  <dt>完成时间</dt>
                  <dd>{formatDateTime(t.finished_at ?? t.created_at)}</dd>
                </dl>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
