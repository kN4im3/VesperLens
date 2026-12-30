import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  Search,
  Select,
  SelectItem,
  TableCell,
  TableRow,
  Tag,
  TextArea,
  TextInput,
} from '@carbon/react'
import { Archive, Download, Edit, FolderAdd, Launch, TrashCan, Undo } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { ProjectAsset } from '@/types'
import { FormModal } from '@/components/common/FormModal'
import { PageHeader } from '@/components/common/PageHeader'
import { SimpleTable } from '@/components/common/SimpleTable'

const STATUS_OPTIONS = [
  { value: 'pending', label: '待核查' },
  { value: 'critical', label: '高危暴露' },
  { value: 'resolved', label: '已处置' },
  { value: 'ignored', label: '已加白' },
]

export function ProjectsPage() {
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const canEdit = user?.role === 'admin' || user?.role === 'analyst'

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [statusFilter, setStatusFilter] = useState('all')
  const [keyword, setKeyword] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [projName, setProjName] = useState('')
  const [projDesc, setProjDesc] = useState('')
  const [editingAsset, setEditingAsset] = useState<ProjectAsset | null>(null)
  const [editTags, setEditTags] = useState('')
  const [editNotes, setEditNotes] = useState('')

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  })

  useEffect(() => {
    if (!selectedId && projects && projects.length > 0) {
      setSelectedId(projects[0].id)
    }
  }, [projects, selectedId])

  const { data: assets } = useQuery({
    queryKey: ['project-assets', selectedId, statusFilter, keyword],
    queryFn: () => api.listProjectAssets(selectedId!, statusFilter, keyword),
    enabled: Boolean(selectedId),
  })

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
    onSuccess: () => {
      toast.success('项目已删除')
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

  return (
    <div className="vl-page">
      <PageHeader title="资产台账">
        {canEdit && (
          <Button size="md" renderIcon={FolderAdd} onClick={() => setCreateOpen(true)}>
            新建项目
          </Button>
        )}
      </PageHeader>

      <div className="grid items-start gap-4 lg:grid-cols-4">
        <section className="vl-panel lg:col-span-1">
          <div className="vl-panel-header">
            <h2 className="vl-heading">资产项目 ({projects?.length ?? 0})</h2>
          </div>
          {!projects || projects.length === 0 ? (
            <div className="vl-empty">暂无项目，点击右上角创建第一个资产项目</div>
          ) : (
            <ul className="m-0 list-none p-0">
              {projects.map((p) => (
                <li key={p.id} className={cn('vl-list-item', selectedId === p.id && 'vl-list-item--active')}>
                  <button
                    type="button"
                    className="vl-list-button"
                    aria-current={selectedId === p.id ? 'true' : undefined}
                    onClick={() => setSelectedId(p.id)}
                  >
                    <span className="flex items-center gap-2">
                      <span className="truncate">{p.name}</span>
                      {p.archived && <Tag type="gray" size="sm">已归档</Tag>}
                    </span>
                    <span className="block truncate text-xs text-secondary">
                      {p.asset_count} 条资产 · {p.owner_name}
                    </span>
                  </button>
                  {canEdit && (
                    <Button
                      kind="danger--ghost"
                      size="sm"
                      hasIconOnly
                      renderIcon={TrashCan}
                      iconDescription={`删除项目 ${p.name}`}
                      tooltipPosition="left"
                      onClick={() => {
                        if (confirm(`确认删除项目「${p.name}」及其中所有资产？`)) {
                          deleteProj.mutate(p.id)
                        }
                      }}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="vl-panel lg:col-span-3">
          {currentProject ? (
            <>
              <div className="vl-panel-header">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="vl-heading">{currentProject.name}</h2>
                    {currentProject.archived && <Tag type="gray" size="sm">已归档（只读）</Tag>}
                  </div>
                  {currentProject.description && (
                    <p className="m-0 mt-1 text-xs text-secondary">{currentProject.description}</p>
                  )}
                </div>
                {canEdit && (
                  <div className="vl-actions">
                    {(user?.role === 'admin' || user?.id === currentProject.owner_id) && (
                      <Button
                        kind="ghost"
                        size="sm"
                        renderIcon={currentProject.archived ? Undo : Archive}
                        disabled={archiveProj.isPending}
                        onClick={() => archiveProj.mutate({ id: currentProject.id, archived: !currentProject.archived })}
                      >
                        {currentProject.archived ? '取消归档' : '归档项目'}
                      </Button>
                    )}
                    <Button
                      kind="ghost"
                      size="sm"
                      renderIcon={Download}
                      onClick={() => api.exportProjectAssets(currentProject.id, 'xlsx')}
                    >
                      Excel (.xlsx)
                    </Button>
                    <Button kind="ghost" size="sm" onClick={() => api.exportProjectAssets(currentProject.id, 'csv')}>
                      CSV
                    </Button>
                    <Button kind="ghost" size="sm" onClick={() => api.exportProjectAssets(currentProject.id, 'ip_port')}>
                      IP:Port
                    </Button>
                  </div>
                )}
              </div>

              <div className="vl-panel-body flex flex-wrap items-end gap-2">
                <div className="min-w-[200px] flex-1">
                  <Search
                    id="project-filter"
                    size="md"
                    labelText="筛选资产"
                    closeButtonLabelText="清空筛选"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="按 IP / 域名 / 标题 / 标签 / 备注筛选..."
                  />
                </div>
                <div className="w-44">
                  <Select
                    id="project-status"
                    labelText="处置状态"
                    hideLabel
                    value={statusFilter}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(e.target.value)}
                  >
                    <SelectItem value="all" text="全部处置状态" />
                    {STATUS_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value} text={o.label} />
                    ))}
                  </Select>
                </div>
              </div>

              <SimpleTable
                label="项目资产"
                headers={['资产地址', '标题 / 服务', '处置状态', '标签 / 备注', '操作']}
                isEmpty={!assets || assets.length === 0}
                empty="该项目暂无匹配资产，可在「资产测绘」勾选资产点击「入库到项目」"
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
            </>
          ) : (
            <div className="vl-empty">请在左侧选择一个项目查看台账</div>
          )}
        </section>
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
