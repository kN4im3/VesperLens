import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Tag } from '@carbon/react'
import { CheckmarkFilled, Download, InProgress, PendingFilled, Renew, DocumentExport, WarningFilled } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { describeQuery } from '@/lib/queryParser'
import { useAuthStore } from '@/store/authStore'
import { DataList, type Column } from '@/components/common/DataList'
import { RowMenu } from '@/components/common/RowMenu'
import { Status } from '@/components/common/Status'
import { Engines, ListPanel, QueryLink, RecordDetail, matches, useRerun } from '@/components/records/shared'
import type { ExportTask } from '@/types'

const STATES = {
  completed: { label: '已完成', tone: 'success', icon: CheckmarkFilled },
  failed: { label: '失败', tone: 'error', icon: WarningFilled },
  running: { label: '拉取中', tone: 'info', icon: InProgress },
  pending: { label: '排队中', tone: 'muted', icon: PendingFilled },
} as const

function TaskStatus({ task }: { task: ExportTask }) {
  const s = STATES[task.status]
  return (
    <Status tone={s.tone} icon={s.icon}>
      {s.label}
    </Status>
  )
}

export function Exports() {
  const qc = useQueryClient()
  const rerun = useRerun()
  const canExport = useAuthStore((s) => s.user?.role !== 'viewer')
  const [openId, setOpenId] = useState<number | null>(null)
  const query = useQuery({ queryKey: ['export-tasks'], queryFn: api.listExportTasks, refetchInterval: 4000 })
  const open = query.data?.find((t) => t.id === openId)

  const retry = useMutation({
    mutationFn: (task: ExportTask) => api.retryExportTask(task.id),
    onSuccess: () => {
      toast.success('已重新发起导出任务')
      qc.invalidateQueries({ queryKey: ['export-tasks'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const mainAction = (t: ExportTask, close?: () => void) => {
    if (t.status === 'completed') {
      return (
        <Button
          kind="ghost"
          size="sm"
          renderIcon={Download}
          onClick={() => api.downloadExportTask(t.id, t.file_name).catch((e: Error) => toast.error(e.message))}
        >
          下载
        </Button>
      )
    }
    if (t.status === 'failed' && t.retryable && canExport) {
      return (
        <Button
          kind="ghost"
          size="sm"
          renderIcon={Renew}
          disabled={retry.isPending}
          onClick={() => {
            close?.()
            retry.mutate(t)
          }}
        >
          重新发起
        </Button>
      )
    }
    return null
  }

  const columns: Column<ExportTask>[] = [
    {
      key: 'query',
      header: '查询语法',
      place: 'title',
      cell: (t) => (
        <>
          <QueryLink query={t.query} onOpen={() => setOpenId(t.id)} />
          <Engines providers={t.provider} />
        </>
      ),
    },
    {
      key: 'progress',
      header: '格式与条数',
      width: '11rem',
      place: 'labelled',
      cell: (t) => (
        <span className="vl-inline">
          <Tag type="gray" size="sm" className="uppercase">
            {t.format}
          </Tag>
          <span className="vl-time">
            {t.fetched_count} / {t.target_count}
          </span>
        </span>
      ),
    },
    {
      key: 'status',
      header: '状态',
      width: '12rem',
      place: 'labelled',
      cell: (t) => (
        <div className="min-w-0">
          <TaskStatus task={t} />
          {t.status === 'failed' && t.error_msg && (
            <div className="vl-support vl-clamp" title={t.error_msg}>
              {t.error_msg}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'created',
      header: '创建时间',
      width: '11rem',
      place: 'labelled',
      cell: (t) => <span className="vl-time">{formatDateTime(t.created_at)}</span>,
    },
  ]

  return (
    <>
      <ListPanel
        query={query}
        match={(t, f) => matches(f, describeQuery(t.query), t.username, t.file_name)}
        failed="导出任务读取失败"
        limit={50}
        empty={{ icon: DocumentExport, title: '暂无导出任务', hint: '在测绘结果中使用「全量导出」，任务会出现在这里。' }}
      >
        {(rows) => (
          <DataList
            label="导出任务"
            rows={rows}
            rowKey={(t) => t.id}
            columns={columns}
            buttons={(t) => mainAction(t)}
            menu={(t) => (
              <RowMenu
                actions={[
                  { text: '查看详情', onClick: () => setOpenId(t.id) },
                  { text: '在测绘中打开', onClick: () => rerun(t.query, t.provider) },
                ]}
              />
            )}
            actionsWidth="12rem"
            wideAt={60}
          />
        )}
      </ListPanel>

      <RecordDetail
        open={Boolean(open)}
        onClose={() => setOpenId(null)}
        title="导出任务"
        query={open?.query ?? ''}
        error={open?.error_msg}
        facts={
          open
            ? [
                { label: '引擎', value: <Engines providers={open.provider} /> },
                { label: '状态', value: <TaskStatus task={open} /> },
                { label: '格式', value: open.format.toUpperCase() },
                { label: '已拉取 / 目标', value: `${open.fetched_count} / ${open.target_count}` },
                { label: '缓存复用', value: open.cached_count ?? 0 },
                { label: '新增计费', value: open.actual_cost ?? 0 },
                { label: '操作人', value: open.username },
                { label: '创建时间', value: formatDateTime(open.created_at) },
                { label: '完成时间', value: open.finished_at ? formatDateTime(open.finished_at) : '-' },
              ]
            : []
        }
        actions={
          open && (
            <>
              <Button size="md" onClick={() => rerun(open.query, open.provider)}>
                在测绘中打开
              </Button>
              {mainAction(open, () => setOpenId(null))}
            </>
          )
        }
      />
    </>
  )
}
