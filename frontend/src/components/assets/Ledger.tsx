import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  ContentSwitcher,
  MenuButton,
  MenuItem,
  Search,
  Switch,
  Toggle,
  Select,
  SelectItem,
  TableCell,
  TableRow,
  Tag,
  TextArea,
  TextInput,
} from '@carbon/react'
import { Archive, Edit, FolderAdd, Launch, TaskView, TrashCan, Undo } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { Project, ProjectAsset } from '@/types'
import { FormModal } from '@/components/common/FormModal'
import { TriagePanel } from '@/components/assets/TriagePanel'
import { SimpleTable } from '@/components/common/SimpleTable'

const STATUS_OPTIONS = [
  { value: 'pending', label: '待核查' },
  { value: 'critical', label: '高危暴露' },
  { value: 'resolved', label: '已处置' },
  { value: 'ignored', label: '已加白' },
]

/** The asset ledger: projects on the left, the selected project's assets on the right. */
export function Ledger() {
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const canEdit = user?.role === 'admin' || user?.role === 'analyst'

  const location = useLocation()
  const seed = location.state as { projectId?: number; triage?: boolean } | null
  const [selectedId, setSelectedId] = useState<number | null>(seed?.projectId ?? null)
  const [statusFilter, setStatusFilter] = useState('all')
  const [keyword, setKeyword] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [projName, setProjName] = useState('')
  const [projDesc, setProjDesc] = useState('')
  const [editingAsset, setEditingAsset] = useState<ProjectAsset | null>(null)
  const [editTags, setEditTags] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [triage, setTriage] = useState(Boolean(seed?.triage) && canEdit)

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  })

  const listed = projects?.filter((p) => showArchived || !p.archived) ?? []

  useEffect(() => {
    if (!selectedId && listed.length > 0) {
      setSelectedId(listed[0].id)
    }
  }, [listed, selectedId])

  const { data: assets } = useQuery({
    queryKey: ['project-assets', selectedId, statusFilter, keyword],
    queryFn: () => api.listProjectAssets(selectedId!, statusFilter, keyword),
    enabled: Boolean(selectedId),
  })

  // Counts per status come from the unfiltered list; the server returns at most 500 rows.
  const { data: everything } = useQuery({
    queryKey: ['project-assets', selectedId, 'all', ''],
    queryFn: () => api.listProjectAssets(selectedId!, 'all', ''),
    enabled: Boolean(selectedId),
  })
  const truncated = (everything?.length ?? 0) >= 500
  const countOf = (status: string) =>
    status === 'all' ? everything?.length ?? 0 : everything?.filter((a) => a.status === status).length ?? 0
  const statusTabs = [{ value: 'all', label: '全部' }, ...STATUS_OPTIONS]
  // Asked for by status so the server filters before its row limit: old unreviewed assets stay reachable.
  const { data: pendingAssets } = useQuery({
    queryKey: ['project-assets', selectedId, 'pending', ''],
    queryFn: () => api.listProjectAssets(selectedId!, 'pending', ''),
    enabled: Boolean(selectedId),
  })
  const pendingCount = pendingAssets?.length ?? 0

  const createProj = useMutation({
    mutationFn: () => api.createProject({ name: projName, description: projDesc }),
    onSuccess: (p) => {
      toast.success(`项目「${p.name}」已创建`)
      setCreateOpen(false)
      setProjName('')
      setProjDesc('')
      setSelectedId(p.id)
      qc.invalidateQueries({ queryKey: ['projects'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteProj = useMutation({
    mutationFn: api.deleteProject,
    onSuccess: (_, id) => {
      toast.success('项目已删除')
      qc.setQueryData<Project[]>(['projects'], (list) => list?.filter((p) => p.id !== id))
      setSelectedId(null)
      qc.invalidateQueries({ queryKey: ['projects'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const archiveProj = useMutation({
    mutationFn: ({ id, archived }: { id: number; archived: boolean }) => api.setProjectArchived(id, archived),
    onSuccess: (p) => {
      toast.success(p.archived ? '项目已归档（只读）' : '已取消项目归档')
      qc.invalidateQueries({ queryKey: ['projects'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const updateAsset = useMutation({
    mutationFn: ({ assetId, payload }: { assetId: number; payload: { status?: string; tags?: string; notes?: string } }) =>
      api.updateProjectAsset(selectedId!, assetId, payload),
    onSuccess: () => {
      toast.success('资产台账已更新')
      qc.invalidateQueries({ queryKey: ['dashboard-stats'] })
      setEditingAsset(null)
      qc.invalidateQueries({ queryKey: ['project-assets', selectedId] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteAsset = useMutation({
    mutationFn: (assetId: number) => api.deleteProjectAsset(selectedId!, assetId),
    onSuccess: () => {
      toast.success('已从项目移除')
      qc.invalidateQueries({ queryKey: ['project-assets', selectedId] })
      qc.invalidateQueries({ queryKey: ['projects'] })
    },
  })

  const currentProject = projects?.find((p) => p.id === selectedId)

  const exportLedger = (format: 'xlsx' | 'csv' | 'ip_port') =>
    api
      .exportProjectAssets(currentProject!.id, format)
      .catch((e) => toast.error(e instanceof Error ? e.message : '导出失败'))

  return (
    <div className="vl-split">
      <aside className="vl-split-side" aria-label="资产项目">
        <div className="flex items-center justify-between gap-2 py-2 pl-4 pr-2">
          <h2 className="vl-heading">项目 ({listed.length})</h2>
          {canEdit && (
            <Button kind="ghost" size="sm" renderIcon={FolderAdd} onClick={() => setCreateOpen(true)}>
              新建项目
            </Button>
          )}
        </div>
        {listed.length === 0 ? (
          <div className="vl-empty">暂无项目</div>
        ) : (
          <ul className="vl-pick-list">
            {listed.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={cn('vl-navitem', selectedId === p.id && 'vl-navitem--active')}
                  aria-current={selectedId === p.id ? 'true' : undefined}
                  onClick={() => {
                    setSelectedId(p.id)
                    setTriage(false)
                  }}
                >
                  <span className="min-w-0">
                    <span className="block truncate">{p.name}</span>
                    <span className="block truncate text-xs text-helper">
                      {p.asset_count} 条资产 · {p.owner_name}
                    </span>
                  </span>
                  {p.archived && <Tag type="gray" size="sm">已归档</Tag>}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="px-4 py-2">
          <Toggle
            id="projects-archived"
            size="sm"
            labelText="显示已归档"
            labelA="否"
            labelB="是"
            toggled={showArchived}
            onToggle={(v: boolean) => {
              setShowArchived(v)
              if (!v && currentProject?.archived) setSelectedId(null)
            }}
          />
        </div>
      </aside>

      <div className="vl-split-main">
        {!currentProject ? (
          <div className="vl-panel vl-empty">{canEdit ? '新建一个项目，或在左侧选择项目查看台账' : '暂无可查看的项目'}</div>
        ) : triage ? (
          // Wait for the assets, so the panel starts with the whole queue.
          pendingAssets ? (
          <TriagePanel
            key={currentProject.id}
            project={currentProject}
            assets={pendingAssets}
            onExit={() => setTriage(false)}
          />
          ) : (
            <div className="vl-panel vl-empty">加载中...</div>
          )
        ) : (
          <div className="vl-page">
            <div className="vl-page-header">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="vl-subtitle break-words">{currentProject.name}</h2>
                  {currentProject.archived && <Tag type="gray" size="sm">已归档（只读）</Tag>}
                </div>
                {currentProject.description && <p className="vl-description">{currentProject.description}</p>}
              </div>
              {canEdit && (
                <div className="vl-actions">
                  {(user?.role === 'admin' || user?.id === currentProject.owner_id) && (
                    <Button
                      kind="ghost"
                      size="md"
                      renderIcon={currentProject.archived ? Undo : Archive}
                      disabled={archiveProj.isPending}
                      onClick={() => archiveProj.mutate({ id: currentProject.id, archived: !currentProject.archived })}
                    >
                      {currentProject.archived ? '取消归档' : '归档项目'}
                    </Button>
                  )}
                  <Button
                    kind="danger--ghost"
                    size="md"
                    hasIconOnly
                    renderIcon={TrashCan}
                    iconDescription={`删除项目 ${currentProject.name}`}
                    onClick={() => {
                      if (confirm(`确认删除项目「${currentProject.name}」及其中所有资产？`)) {
                        deleteProj.mutate(currentProject.id)
                      }
                    }}
                  />
                  <MenuButton kind="tertiary" size="md" label="导出台账">
                    <MenuItem label="Excel (.xlsx)" onClick={() => exportLedger('xlsx')} />
                    <MenuItem label="CSV" onClick={() => exportLedger('csv')} />
                    <MenuItem label="IP:Port" onClick={() => exportLedger('ip_port')} />
                  </MenuButton>
                  {!currentProject.archived && pendingCount > 0 && (
                    <Button size="md" renderIcon={TaskView} onClick={() => setTriage(true)}>
                      逐条核查 {pendingCount}
                      {pendingCount >= 500 ? '+' : ''} 个
                    </Button>
                  )}
                </div>
              )}
            </div>

            <section className="vl-panel">
              <div className="vl-panel-body flex flex-wrap items-center gap-2">
                <div className="vl-table-wrap !w-auto max-w-full">
                  <div style={{ width: '34rem' }}>
                    <ContentSwitcher
                      size="md"
                      selectedIndex={statusTabs.findIndex((t) => t.value === statusFilter)}
                      onChange={({ name }: { name?: string | number }) => setStatusFilter(String(name))}
                    >
                      {statusTabs.map((t) => (
                        <Switch
                          key={t.value}
                          name={t.value}
                          text={truncated ? t.label : `${t.label} ${countOf(t.value)}`}
                        />
                      ))}
                    </ContentSwitcher>
                  </div>
                </div>
                <div className="min-w-[200px] flex-1">
                  <Search
                    id="project-filter"
                    size="md"
                    labelText="筛选资产"
                    closeButtonLabelText="清空筛选"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="按 IP / 域名 / 标题 / 标签 / 备注筛选"
                  />
                </div>
              </div>
              <SimpleTable
                label="项目资产"
                headers={['资产地址', '标题 / 服务', '处置状态', '标签 / 备注', '操作']}
                isEmpty={!assets || assets.length === 0}
                empty="该项目暂无匹配资产，可在「测绘」里勾选资产后点「加入项目」"
              >
                {assets?.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell>
                      <div className="flex items-center gap-1 whitespace-nowrap font-mono">
                        {a.ip}:{a.port}
                        {a.url && (
                          <Button
                            kind="ghost"
                            size="sm"
                            hasIconOnly
                            renderIcon={Launch}
                            iconDescription="在新标签页打开"
                            href={a.url}
                            target="_blank"
                            rel="noreferrer"
                          />
                        )}
                      </div>
                      <div className="font-mono text-xs text-secondary">{a.domain || a.country}</div>
                    </TableCell>
                    <TableCell className="max-w-[220px]">
                      <div className="truncate">{a.title || '-'}</div>
                      <div className="flex gap-1">
                        {a.service && <Tag type="outline" size="sm">{a.service}</Tag>}
                        {a.product && <Tag type="gray" size="sm">{a.product}</Tag>}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="min-w-32">
                        <Select
                          id={`asset-status-${a.id}`}
                          size="sm"
                          labelText={`${a.ip}:${a.port} 的处置状态`}
                          hideLabel
                          value={a.status}
                          disabled={!canEdit || currentProject.archived}
                          onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                            updateAsset.mutate({ assetId: a.id, payload: { status: e.target.value } })
                          }
                        >
                          {STATUS_OPTIONS.map((o) => (
                            <SelectItem key={o.value} value={o.value} text={o.label} />
                          ))}
                        </Select>
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[220px]">
                      <div className="flex flex-wrap gap-1">
                        {a.tags &&
                          a.tags.split(',').map((t) => (
                            <Tag key={t} type="blue" size="sm">{t.trim()}</Tag>
                          ))}
                      </div>
                      {a.notes && (
                        <div className="truncate text-xs text-secondary" title={a.notes}>{a.notes}</div>
                      )}
                    </TableCell>
                    <TableCell>
                      {canEdit && !currentProject.archived && (
                        <div className="flex">
                          <Button
                            kind="ghost"
                            size="sm"
                            hasIconOnly
                            renderIcon={Edit}
                            iconDescription="编辑标签与备注"
                            onClick={() => {
                              setEditingAsset(a)
                              setEditTags(a.tags || '')
                              setEditNotes(a.notes || '')
                            }}
                          />
                          <Button
                            kind="danger--ghost"
                            size="sm"
                            hasIconOnly
                            renderIcon={TrashCan}
                            iconDescription="从项目移除"
                            onClick={() => deleteAsset.mutate(a.id)}
                          />
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </SimpleTable>
            </section>
          </div>
        )}
      </div>

      <FormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建资产台账项目"
        onSubmit={() => createProj.mutate()}
        submitText="创建"
        submitDisabled={createProj.isPending}
      >
        <TextInput
          id="proj-name"
          labelText="项目名称 *"
          required
          placeholder="如：2026 Q4 暴露面专项排查"
          value={projName}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setProjName(e.target.value)}
        />
        <TextInput
          id="proj-desc"
          labelText="项目描述"
          placeholder="可选备注说明"
          value={projDesc}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setProjDesc(e.target.value)}
        />
      </FormModal>

      <FormModal
        open={Boolean(editingAsset)}
        onClose={() => setEditingAsset(null)}
        title={`编辑资产标签与备注 (${editingAsset?.ip}:${editingAsset?.port})`}
        onSubmit={() =>
          updateAsset.mutate({ assetId: editingAsset!.id, payload: { tags: editTags, notes: editNotes } })
        }
        submitText="保存"
      >
        <TextInput
          id="asset-tags"
          labelText="标签（逗号分隔）"
          value={editTags}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEditTags(e.target.value)}
          placeholder="如：核心业务, 需核查"
        />
        <TextArea
          id="asset-notes"
          labelText="处置备注"
          rows={4}
          value={editNotes}
          onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setEditNotes(e.target.value)}
          placeholder="记录复核结果、责任人或整改工单号..."
        />
      </FormModal>
    </div>
  )
}
