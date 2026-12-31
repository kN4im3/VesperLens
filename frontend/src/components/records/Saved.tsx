import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Tag } from '@carbon/react'
import { Bookmark, PlayFilledAlt } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { describeQuery } from '@/lib/queryParser'
import { useAuthStore } from '@/store/authStore'
import { ConfirmDelete } from '@/components/common/ConfirmDelete'
import { DataList, type Column } from '@/components/common/DataList'
import { RowMenu } from '@/components/common/RowMenu'
import { focusList } from '@/components/common/LoadStates'
import { Engines, ListPanel, QueryLink, RecordDetail, matches, useRerun } from '@/components/records/shared'
import type { SavedQuery } from '@/types'

function Labels({ saved }: { saved: SavedQuery }) {
  const tags = (saved.tags ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
  if (!saved.is_shared && !tags.length) return null
  return (
    <span className="vl-tags">
      {saved.is_shared && (
        <Tag type="green" size="sm">
          团队共享
        </Tag>
      )}
      {tags.map((t, i) => (
        <Tag key={i} type="gray" size="sm">
          {t}
        </Tag>
      ))}
    </span>
  )
}

export function Saved() {
  const qc = useQueryClient()
  const rerun = useRerun()
  const user = useAuthStore((s) => s.user)
  const [openId, setOpenId] = useState<number | null>(null)
  const [deleting, setDeleting] = useState<SavedQuery | null>(null)
  const query = useQuery({ queryKey: ['saved-queries'], queryFn: api.listSavedQueries })
  const open = query.data?.find((q) => q.id === openId)
  // the server refuses anyone else
  const mayRemove = (q: SavedQuery) => user?.role === 'admin' || q.user_id === user?.id

  const remove = useMutation({
    mutationFn: api.deleteSavedQuery,
    onSuccess: async () => {
      toast.success('已移除语法书签')
      // close only once the row is gone, so the focus is not handed back to it
      await qc.invalidateQueries({ queryKey: ['saved-queries'] })
      setDeleting(null)
      focusList('record-list')
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const columns: Column<SavedQuery>[] = [
    {
      key: 'name',
      header: '名称与语法',
      place: 'title',
      cell: (q) => (
        <>
          <div className="vl-cell-name">{q.name}</div>
          <QueryLink query={q.query} onOpen={() => setOpenId(q.id)} />
        </>
      ),
    },
    { key: 'engine', header: '引擎', width: '8rem', place: 'labelled', cell: (q) => <Engines providers={q.provider} /> },
    {
      key: 'labels',
      header: '标签与共享',
      width: '15rem',
      place: 'plain',
      cell: (q) => <Labels saved={q} />,
    },
    { key: 'user', header: '创建人', width: '9rem', place: 'labelled', cell: (q) => q.username },
  ]

  return (
    <>
      <ListPanel
        query={query}
        match={(q, f) => matches(f, q.name, describeQuery(q.query), q.tags, q.username)}
        failed="收藏语法读取失败"
        empty={{ icon: Bookmark, title: '暂无收藏语法', hint: '在测绘中收藏常用查询，方便再次使用和团队共享。' }}
      >
        {(rows) => (
          <DataList
            label="收藏语法"
            rows={rows}
            rowKey={(q) => q.id}
            columns={columns}
            buttons={(q) => (
              <Button kind="ghost" size="sm" renderIcon={PlayFilledAlt} onClick={() => rerun(q.query, q.provider)}>
                使用
              </Button>
            )}
            menu={(q) => (
              <RowMenu
                actions={[
                  { text: '查看详情', onClick: () => setOpenId(q.id) },
                  ...(mayRemove(q) ? [{ text: '移除收藏', danger: true, onClick: () => setDeleting(q) }] : []),
                ]}
              />
            )}
            actionsWidth="11rem"
            wideAt={56}
          />
        )}
      </ListPanel>

      <RecordDetail
        open={Boolean(open)}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        query={open?.query ?? ''}
        facts={
          open
            ? [
                { label: '引擎', value: <Engines providers={open.provider} /> },
                { label: '说明', value: open.description || '-' },
                { label: '标签与共享', value: open.is_shared || open.tags ? <Labels saved={open} /> : '-' },
                { label: '创建人', value: open.username },
                { label: '创建时间', value: formatDateTime(open.created_at) },
              ]
            : []
        }
        actions={
          open && (
            <Button size="md" renderIcon={PlayFilledAlt} onClick={() => rerun(open.query, open.provider)}>
              使用
            </Button>
          )
        }
      />

      <ConfirmDelete
        className="vl-console-surface"
        open={Boolean(deleting)}
        title="移除收藏语法"
        question={<>移除「{deleting?.name}」吗？</>}
        consequence={deleting?.is_shared ? '它是团队共享的语法，移除后其他成员也看不到了。' : '移除后无法恢复。'}
        submitText="确认移除"
        pending={remove.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  )
}
