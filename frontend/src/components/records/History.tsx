import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@carbon/react'
import { CheckmarkFilled, PlayFilledAlt, RecentlyViewed, WarningFilled } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { describeQuery } from '@/lib/queryParser'
import { ConfirmDelete } from '@/components/common/ConfirmDelete'
import { DataList, type Column } from '@/components/common/DataList'
import { RowMenu } from '@/components/common/RowMenu'
import { focusList } from '@/components/common/LoadStates'
import { Status } from '@/components/common/Status'
import { CacheTag, Engines, ListPanel, QueryLink, RecordDetail, matches, useRerun } from '@/components/records/shared'
import type { QueryHistory } from '@/types'

const LIMIT = 80

function Outcome({ record }: { record: QueryHistory }) {
  return record.status === 'success' ? (
    <Status tone="success" icon={CheckmarkFilled}>
      成功 · {record.duration_ms} ms
    </Status>
  ) : (
    <Status tone="error" icon={WarningFilled}>
      失败
    </Status>
  )
}

export function History() {
  const qc = useQueryClient()
  const rerun = useRerun()
  const [openId, setOpenId] = useState<number | null>(null)
  const [deleting, setDeleting] = useState<QueryHistory | null>(null)
  const query = useQuery({ queryKey: ['query-history'], queryFn: () => api.listHistory(LIMIT) })
  const open = query.data?.find((h) => h.id === openId)

  const remove = useMutation({
    mutationFn: api.deleteHistory,
    onSuccess: async () => {
      toast.success('已删除历史记录')
      // close only once the row is gone, so the focus is not handed back to it
      await qc.invalidateQueries({ queryKey: ['query-history'] })
      setDeleting(null)
      focusList('record-list')
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const columns: Column<QueryHistory>[] = [
    {
      key: 'query',
      header: '查询语法',
      place: 'title',
      cell: (h) => (
        <>
          <QueryLink query={h.query} onOpen={() => setOpenId(h.id)} />
          <Engines providers={h.providers} />
        </>
      ),
    },
    {
      key: 'count',
      header: '命中 / 返回',
      width: '10rem',
      place: 'labelled',
      cell: (h) => (
        <span className="vl-inline">
          <span className="vl-time">
            {h.total.toLocaleString()} / {h.result_count}
          </span>
          {h.from_cache && <CacheTag />}
        </span>
      ),
    },
    { key: 'status', header: '结果', width: '10rem', place: 'labelled', cell: (h) => <Outcome record={h} /> },
    { key: 'user', header: '操作人', width: '9rem', place: 'labelled', cell: (h) => h.username },
    {
      key: 'time',
      header: '时间',
      width: '11rem',
      place: 'labelled',
      cell: (h) => <span className="vl-time">{formatDateTime(h.created_at)}</span>,
    },
  ]

  return (
    <>
      <ListPanel
        query={query}
        match={(h, f) => matches(f, describeQuery(h.query), h.username, h.providers)}
        failed="查询历史读取失败"
        limit={LIMIT}
        empty={{ icon: RecentlyViewed, title: '暂无查询历史', hint: '在测绘中执行过的查询会记录在这里。' }}
      >
        {(rows) => (
          <DataList
            label="查询历史"
            rows={rows}
            rowKey={(h) => h.id}
            columns={columns}
            buttons={(h) => (
              <Button kind="ghost" size="sm" renderIcon={PlayFilledAlt} onClick={() => rerun(h.query, h.providers)}>
                再次查询
              </Button>
            )}
            menu={(h) => (
              <RowMenu
                actions={[
                  { text: '查看详情', onClick: () => setOpenId(h.id) },
                  { text: '删除记录', danger: true, onClick: () => setDeleting(h) },
                ]}
              />
            )}
            actionsWidth="12rem"
            wideAt={66}
          />
        )}
      </ListPanel>

      <RecordDetail
        open={Boolean(open)}
        onClose={() => setOpenId(null)}
        title="查询记录"
        query={open?.query ?? ''}
        error={open?.error_msg}
        facts={
          open
            ? [
                { label: '引擎', value: <Engines providers={open.providers} /> },
                { label: '结果', value: <Outcome record={open} /> },
                { label: '命中总数', value: open.total.toLocaleString() },
                { label: '返回条数', value: open.result_count },
                { label: '数据来源', value: open.from_cache ? '本地缓存' : '实时查询' },
                { label: '操作人', value: open.username },
                { label: '时间', value: formatDateTime(open.created_at) },
              ]
            : []
        }
        actions={
          open && (
            <Button size="md" renderIcon={PlayFilledAlt} onClick={() => rerun(open.query, open.providers)}>
              再次查询
            </Button>
          )
        }
      />

      <ConfirmDelete
        className="vl-console-surface"
        open={Boolean(deleting)}
        title="删除查询记录"
        question={<>删除这条记录吗？<span className="vl-quote">{deleting && describeQuery(deleting.query)}</span></>}
        consequence="只删除历史记录，不影响缓存数据和积分流水。"
        pending={remove.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  )
}
