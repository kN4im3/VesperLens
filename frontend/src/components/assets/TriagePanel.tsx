import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, InlineLoading, ProgressBar, TextArea } from '@carbon/react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { CheckmarkOutline } from '@carbon/icons-react'
import { EmptyState } from '@/components/common/EmptyState'
import type { Project, ProjectAsset } from '@/types'

// One filled button, for the usual answer; the others are quieter.
const VERDICTS = [
  { status: 'resolved', label: '已处置', kind: 'primary' as const },
  { status: 'critical', label: '高危', kind: 'danger--tertiary' as const },
  { status: 'ignored', label: '忽略', kind: 'tertiary' as const },
]

/** Review the pending assets of a project one at a time. */
export function TriagePanel({
  project,
  assets,
  onExit,
}: {
  project: Project
  assets: ProjectAsset[]
  onExit: () => void
}) {
  const qc = useQueryClient()
  const [done, setDone] = useState<number[]>([])
  const [skipped, setSkipped] = useState<number[]>([])
  const [note, setNote] = useState<{ id: number; text: string } | null>(null)

  const queue = assets.filter((a) => !done.includes(a.id) && !skipped.includes(a.id))
  const current = queue[0]
  const noteText = current && note?.id === current.id ? note.text : current?.notes ?? ''

  const decide = useMutation({
    mutationFn: ({ id, status, notes }: { id: number; status: string; notes: string }) =>
      api.updateProjectAsset(project.id, id, { status, notes }),
    onSuccess: (_, { id }) => {
      setDone((list) => [...list, id])
      qc.invalidateQueries({ queryKey: ['project-assets', project.id] })
      qc.invalidateQueries({ queryKey: ['dashboard-stats'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const handled = done.length + skipped.length
  // Not fixed at the start: with more pending assets than one reply holds, more arrive as these are decided.
  const total = handled + queue.length

  return (
    <div className="vl-project">
      <div className="vl-page-header">
        <div className="min-w-0 flex-1">
          <h2 className="vl-subtitle">逐条核查</h2>
          <p className="vl-description break-words">{project.name}</p>
        </div>
        <Button kind="ghost" size="md" onClick={onExit}>
          退出
        </Button>
      </div>

      <ProgressBar
        label="核查进度"
        helperText={`已处理 ${done.length} · 稍后再看 ${skipped.length} · 共 ${total}`}
        value={handled}
        max={Math.max(total, 1)}
      />

      {!current ? (
        <div className="vl-panel vl-blank">
          <EmptyState
            icon={CheckmarkOutline}
            title={skipped.length > 0 ? '本轮结束' : '待核查资产已全部处理完'}
            action={
              <div className="vl-actions mt-2 justify-center">
                {skipped.length > 0 && (
                  <Button kind="tertiary" size="md" onClick={() => setSkipped([])}>
                    再看一遍跳过的
                  </Button>
                )}
                <Button size="md" onClick={onExit}>
                  回到台账
                </Button>
              </div>
            }
          >
            {skipped.length > 0 ? `还有 ${skipped.length} 个留到以后。` : undefined}
          </EmptyState>
        </div>
      ) : (
        <section className="vl-panel vl-panel-body flex flex-col gap-4">
          <div>
            <h3 className="vl-subtitle break-all font-mono">
              {current.ip}:{current.port}
            </h3>
            {current.url && (
              <a className="cds--link break-all" href={current.url} target="_blank" rel="noreferrer">
                {current.url}
              </a>
            )}
          </div>
          <dl className="vl-facts m-0">
            {[
              ['网站标题', current.title],
              ['域名', current.domain],
              ['服务', current.service],
              ['产品', current.product],
              ['国家 / 地区', current.country],
              ['标签', current.tags],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="vl-stat-label">{label}</dt>
                <dd className="m-0 break-words">{value || '—'}</dd>
              </div>
            ))}
          </dl>
          <TextArea
            id="triage-note"
            labelText="处置备注"
            rows={3}
            value={noteText}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setNote({ id: current.id, text: e.target.value })}
            placeholder="记录复核结果、责任人或整改工单号"
          />
          <div className="vl-actions vl-verdicts">
            {VERDICTS.map((v) => (
              <Button
                key={v.status}
                kind={v.kind}
                size="md"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ id: current.id, status: v.status, notes: noteText })}
              >
                {v.label}
              </Button>
            ))}
            <Button
              className="vl-group-start"
              kind="ghost"
              size="md"
              disabled={decide.isPending}
              onClick={() => setSkipped((l) => [...l, current.id])}
            >
              稍后再看
            </Button>
            {decide.isPending && <InlineLoading className="w-auto" description="正在保存…" />}
          </div>
        </section>
      )}
    </div>
  )
}
