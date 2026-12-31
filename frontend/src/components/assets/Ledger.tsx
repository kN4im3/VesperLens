import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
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
  Tag,
  TextArea,
  TextInput,
} from '@carbon/react'
import {
  ChevronDown,
  ChevronUp,
  FolderAdd,
  FolderOpen,
  Launch,
  Radar,
  Search as SearchIcon,
  TaskView,
} from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import { useWidth } from '@/hooks/useWidth'
import type { Project, ProjectAsset } from '@/types'
import { EmptyState } from '@/components/common/EmptyState'
import { FormModal } from '@/components/common/FormModal'
import { LoadFailed, Loading } from '@/components/common/LoadStates'
import { AssetDetail, tagsOf } from '@/components/assets/AssetDetail'
import { ConfirmDelete } from '@/components/assets/ConfirmDelete'
import { DataList, type Column } from '@/components/assets/DataList'
import { RowMenu } from '@/components/assets/RowMenu'
import { STATUS_OPTIONS, StatusField } from '@/components/assets/status'
import { TriagePanel } from '@/components/assets/TriagePanel'

/** The server returns no more rows than this for one query. */
const ROW_LIMIT = 500
const STATUS_TABS = [{ value: 'all', label: '全部' }, ...STATUS_OPTIONS]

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
  const [detail, setDetail] = useState<ProjectAsset | null>(null)
  const [deletingProject, setDeletingProject] = useState<Project | null>(null)
  const [removing, setRemoving] = useState<ProjectAsset | null>(null)

  // Below Carbon's large breakpoint the project list folds away behind the current project's name.
  const [listOpen, setListOpen] = useState(false)
  const listToggle = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [toolbar, toolbarWidth] = useWidth<HTMLDivElement>()

  const {
    data: projects,
    error: projectsError,
    refetch: retryProjects,
  } = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  })

  const listed = projects?.filter((p) => showArchived || !p.archived) ?? []

  useEffect(() => {
    if (!selectedId && listed.length > 0) {
      setSelectedId(listed[0].id)
    }
  }, [listed, selectedId])

  const {
    data: assets,
    error: assetsError,
    refetch: retryAssets,
  } = useQuery({
    queryKey: ['project-assets', selectedId, statusFilter, keyword],
    queryFn: () => api.listProjectAssets(selectedId!, statusFilter, keyword),
    enabled: Boolean(selectedId),
    // While a filter is typed the previous rows stay put, but never another project's.
    placeholderData: (previous, query) => (query?.queryKey[1] === selectedId ? previous : undefined),
  })

  // Counts per status come from the unfiltered list, which is only complete below the row limit.
  const { data: everything } = useQuery({
    queryKey: ['project-assets', selectedId, 'all', ''],
    queryFn: () => api.listProjectAssets(selectedId!, 'all', ''),
    enabled: Boolean(selectedId),
  })
  const countsKnown = everything !== undefined && everything.length < ROW_LIMIT
  const countOf = (status: string) =>
    status === 'all' ? everything?.length ?? 0 : everything?.filter((a) => a.status === status).length ?? 0
  // Asked for by status so the server filters before its row limit: old unreviewed assets stay reachable.
  const {
    data: pendingAssets,
    error: pendingError,
    refetch: retryPending,
  } = useQuery({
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
      // in the list at once, so there is no moment with a selection and nothing to show for it
      qc.setQueryData<Project[]>(['projects'], (list) => (list ? [{ ...p, asset_count: 0 }, ...list] : list))
      setSelectedId(p.id)
      qc.invalidateQueries({ queryKey: ['projects'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteProj = useMutation({
    mutationFn: api.deleteProject,
    onSuccess: (_, id) => {
      toast.success('项目已删除')
      setDeletingProject(null)
      qc.setQueryData<Project[]>(['projects'], (list) => list?.filter((p) => p.id !== id))
      setSelectedId(null)
      qc.invalidateQueries({ queryKey: ['projects'] })
      // the menu that was used is gone: leave the focus on whichever project is now shown
      setTimeout(() => heading.current?.focus(), 50)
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
    onSuccess: (saved, { assetId }) => {
      toast.success('资产台账已更新')
      qc.invalidateQueries({ queryKey: ['dashboard-stats'] })
      setEditingAsset(null)
      setDetail((open) => (open?.id === assetId ? { ...open, ...saved } : open))
      qc.invalidateQueries({ queryKey: ['project-assets', selectedId] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteAsset = useMutation({
    mutationFn: (assetId: number) => api.deleteProjectAsset(selectedId!, assetId),
    onSuccess: async () => {
      toast.success('已从项目移除')
      qc.invalidateQueries({ queryKey: ['projects'] })
      // close only once the row is gone, so the focus is not handed back to it
      await qc.invalidateQueries({ queryKey: ['project-assets', selectedId] })
      setRemoving(null)
      setTimeout(() => heading.current?.focus(), 50)
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const currentProject = projects?.find((p) => p.id === selectedId)
  const readOnly = !canEdit || Boolean(currentProject?.archived)
  const canManage = canEdit && (user?.role === 'admin' || user?.id === currentProject?.owner_id)
  const filtered = statusFilter !== 'all' || keyword !== ''

  const clearFilters = () => {
    setStatusFilter('all')
    setKeyword('')
  }
  const choose = (id: number) => {
    setSelectedId(id)
    setTriage(false)
    setDetail(null)
    setListOpen(false)
    // only there on narrow screens; elsewhere the focus stays on the row
    listToggle.current?.focus()
  }
  const openEdit = (a: ProjectAsset) => {
    setEditingAsset(a)
    setEditTags(a.tags || '')
    setEditNotes(a.notes || '')
  }
  const setStatus = (assetId: number, status: string) => updateAsset.mutate({ assetId, payload: { status } })
  const updating = (assetId: number) => updateAsset.isPending && updateAsset.variables?.assetId === assetId

  const exportLedger = (format: 'xlsx' | 'csv' | 'ip_port') =>
    api
      .exportProjectAssets(currentProject!.id, format)
      .catch((e) => toast.error(e instanceof Error ? e.message : '导出失败'))

  const columns: Column<ProjectAsset>[] = [
    {
      key: 'address',
      header: '资产地址',
      width: '32%',
      place: 'title',
      cell: (a) => (
        <>
          <div className="flex items-start gap-1">
            <button type="button" className="vl-cell-link font-mono" onClick={() => setDetail(a)}>
              {a.ip}:{a.port}
              <span className="cds--visually-hidden"> 查看详情</span>
            </button>
            {a.url && (
              <a className="vl-cell-launch" href={a.url} target="_blank" rel="noreferrer" aria-label={`在新标签页打开 ${a.url}`}>
                <Launch size={16} aria-hidden />
              </a>
            )}
          </div>
          {/* two lines at most; the whole name is in the details */}
          <div className="vl-clamp vl-support break-all font-mono" title={a.domain || undefined}>
            {a.domain || a.country}
          </div>
        </>
      ),
    },
    {
      key: 'title',
      header: '标题 / 服务',
      place: 'plain',
      cell: (a) => (
        <>
          <div className="vl-clamp" title={a.title || undefined}>
            {a.title || '—'}
          </div>
          {(a.service || a.product) && (
            <div className="flex flex-wrap gap-1">
              {a.service && (
                <Tag type="outline" size="sm">
                  {a.service}
                </Tag>
              )}
              {a.product && (
                <Tag type="gray" size="sm">
                  {a.product}
                </Tag>
              )}
            </div>
          )}
        </>
      ),
    },
    {
      key: 'status',
      header: '处置状态',
      width: '9.5rem',
      place: 'plain',
      cell: (a, narrow) => (
        <StatusField
          asset={a}
          id={`asset-status-${a.id}${narrow ? '-n' : ''}`}
          editable={!readOnly}
          pending={updating(a.id)}
          onChange={(status) => setStatus(a.id, status)}
        />
      ),
    },
    {
      key: 'tags',
      header: '标签 / 备注',
      place: 'plain',
      cell: (a, narrow) => {
        const tags = tagsOf(a)
        if (!tags.length && !a.notes) return narrow ? null : '—'
        return (
          <>
            {tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {tags.slice(0, 3).map((t, i) => (
                  <Tag key={`${t}-${i}`} type="gray" size="sm">
                    {t}
                  </Tag>
                ))}
                {tags.length > 3 && <span className="vl-support">+{tags.length - 3}</span>}
              </div>
            )}
            {a.notes && (
              <div className="vl-clamp vl-support" title={a.notes}>
                {a.notes}
              </div>
            )}
          </>
        )
      },
    },
  ]

  const createButton = (
    <Button size="md" renderIcon={FolderAdd} onClick={() => setCreateOpen(true)}>
      新建项目
    </Button>
  )

  const renderAssets = () => {
    if (!assets) {
      return assetsError ? <LoadFailed title="资产加载失败" error={assetsError} retry={retryAssets} /> : <Loading />
    }
    if (assets.length === 0) {
      if (filtered) {
        return (
          <EmptyState
            icon={SearchIcon}
            title="未找到匹配的资产"
            action={
              <Button kind="tertiary" size="md" onClick={clearFilters}>
                清除筛选
              </Button>
            }
          >
            换一个关键词或处置状态试试。
          </EmptyState>
        )
      }
      return (
        <EmptyState
          icon={Radar}
          title="这个项目还没有资产"
          action={
            readOnly ? undefined : (
              <Button as={Link} to="/" kind="tertiary" size="md" renderIcon={Radar}>
                去测绘
              </Button>
            )
          }
        >
          {currentProject?.archived
            ? '项目已归档为只读，取消归档后才能添加资产。'
            : readOnly
              ? '具备编辑权限的成员加入资产后，会显示在这里。'
              : '在「测绘」中查询并勾选结果，点击「加入项目」即可写入台账。'}
        </EmptyState>
      )
    }
    return (
      <DataList
        label="项目资产"
        rows={assets}
        rowKey={(a) => a.id}
        columns={columns}
        menu={
          readOnly
            ? undefined
            : (a) => (
                <RowMenu
                  actions={[
                    { text: '查看详情', onClick: () => setDetail(a) },
                    { text: '编辑标签与备注', onClick: () => openEdit(a) },
                    { text: '从项目移除', danger: true, onClick: () => setRemoving(a) },
                  ]}
                />
              )
        }
      />
    )
  }

  const renderMain = () => {
    if (!currentProject) {
      return (
        <div className="vl-panel vl-blank">
          <EmptyState icon={FolderOpen} title="请选择一个项目">
            从项目列表中选择一个项目，查看它的资产台账。
          </EmptyState>
        </div>
      )
    }
    if (triage) {
      // Wait for the assets, so the panel starts with the whole queue.
      if (pendingAssets) {
        return (
          <TriagePanel key={currentProject.id} project={currentProject} assets={pendingAssets} onExit={() => setTriage(false)} />
        )
      }
      return pendingError ? (
        <LoadFailed title="待核查资产加载失败" error={pendingError} retry={retryPending} panel />
      ) : (
        <Loading panel />
      )
    }
    return (
      <div className="vl-project">
        <div className="vl-project-head">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 ref={heading} tabIndex={-1} className="vl-subtitle min-w-0 break-words">
                {currentProject.name}
              </h2>
              {currentProject.archived && (
                <Tag type="gray" size="sm">
                  已归档（只读）
                </Tag>
              )}
              {!canEdit && (
                <Tag type="outline" size="sm">
                  只读
                </Tag>
              )}
            </div>
            {currentProject.description && <p className="vl-description break-words">{currentProject.description}</p>}
          </div>
          {canEdit && (
            <div className="vl-actions">
              {!currentProject.archived && pendingCount > 0 && (
                <Button size="md" renderIcon={TaskView} onClick={() => setTriage(true)}>
                  逐条核查 {pendingCount}
                  {pendingCount >= ROW_LIMIT ? '+' : ''} 个
                </Button>
              )}
              <MenuButton kind="tertiary" size="md" label="导出台账" className="vl-menu-compact">
                <MenuItem label="Excel (.xlsx)" onClick={() => exportLedger('xlsx')} />
                <MenuItem label="CSV" onClick={() => exportLedger('csv')} />
                <MenuItem label="IP:Port" onClick={() => exportLedger('ip_port')} />
              </MenuButton>
              {canManage && (
                <RowMenu
                  label="更多项目操作"
                  actions={[
                    {
                      text: currentProject.archived ? '取消归档' : '归档项目',
                      onClick: () => {
                        if (!archiveProj.isPending) {
                          archiveProj.mutate({ id: currentProject.id, archived: !currentProject.archived })
                        }
                      },
                    },
                    { text: '删除项目', danger: true, onClick: () => setDeletingProject(currentProject) },
                  ]}
                />
              )}
            </div>
          )}
        </div>

        <section className="vl-panel" aria-label="项目资产台账">
          <div ref={toolbar} className="vl-toolbar">
            {toolbarWidth >= 38 ? (
              <div className="vl-status-switch">
                <ContentSwitcher
                  size="md"
                  selectedIndex={STATUS_TABS.findIndex((t) => t.value === statusFilter)}
                  onChange={({ name }: { name?: string | number }) => setStatusFilter(String(name))}
                >
                  {STATUS_TABS.map((t) => (
                    <Switch key={t.value} name={t.value} text={countsKnown ? `${t.label} ${countOf(t.value)}` : t.label} />
                  ))}
                </ContentSwitcher>
              </div>
            ) : (
              <div className="vl-status-select">
                <Select
                  id="status-filter"
                  size="md"
                  labelText="按处置状态筛选"
                  hideLabel
                  value={statusFilter}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(e.target.value)}
                >
                  {STATUS_TABS.map((t) => (
                    <SelectItem
                      key={t.value}
                      value={t.value}
                      text={countsKnown ? `${t.label}（${countOf(t.value)}）` : t.label}
                    />
                  ))}
                </Select>
              </div>
            )}
            <div className="vl-toolbar-search">
              <Search
                id="project-filter"
                size="md"
                labelText="筛选资产"
                closeButtonLabelText="清空关键词"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="按 IP / 域名 / 标题 / 标签 / 备注筛选"
              />
            </div>
            {filtered && (
              <Button kind="ghost" size="md" onClick={clearFilters}>
                清除筛选
              </Button>
            )}
          </div>
          {assets && assets.length >= ROW_LIMIT && (
            <p className="vl-limit vl-support" role="status">
              列表一次最多显示 {ROW_LIMIT} 条（最近更新的在前）
              {!filtered && currentProject.asset_count > ROW_LIMIT
                ? `，本项目共 ${currentProject.asset_count.toLocaleString()} 条`
                : ''}
              。用状态或关键词缩小范围{canEdit ? '；导出台账包含全部资产' : ''}。
            </p>
          )}
          {renderAssets()}
        </section>
      </div>
    )
  }

  const renderBody = () => {
    if (!projects) {
      return projectsError ? (
        <LoadFailed title="项目加载失败" error={projectsError} retry={retryProjects} panel />
      ) : (
        <Loading panel />
      )
    }
    if (projects.length === 0) {
      return (
        <div className="vl-panel vl-blank">
          <EmptyState
            icon={FolderOpen}
            title={canEdit ? '尚未创建资产项目' : '暂无资产项目'}
            action={canEdit ? <div className="mt-2">{createButton}</div> : undefined}
          >
            {canEdit ? '创建项目，集中管理资产、标签和处置记录。' : '管理员或安全分析员创建项目后，会显示在这里。'}
          </EmptyState>
        </div>
      )
    }
    if (listed.length === 0 && !currentProject) {
      return (
        <div className="vl-panel vl-blank">
          <EmptyState
            icon={FolderOpen}
            title="项目都已归档"
            action={
              <div className="vl-actions mt-2 justify-center">
                <Button kind="tertiary" size="md" onClick={() => setShowArchived(true)}>
                  显示已归档项目
                </Button>
                {canEdit && createButton}
              </div>
            }
          >
            共 {projects.length} 个已归档项目，归档后只读。
          </EmptyState>
        </div>
      )
    }
    return (
      <div className="vl-split">
        <aside
          className={cn('vl-split-side vl-ent-side vl-project-side', listOpen && 'vl-ent-side--open')}
          aria-label="资产项目"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && listOpen) {
              setListOpen(false)
              listToggle.current?.focus()
            }
          }}
        >
          <button
            ref={listToggle}
            type="button"
            className="vl-ent-toggle"
            aria-expanded={listOpen}
            aria-controls="project-list"
            onClick={() => setListOpen((open) => !open)}
          >
            <span className="min-w-0">
              <span className="vl-support block">切换项目 · 共 {listed.length} 个</span>
              <span className="vl-ent-name">{currentProject?.name ?? '未选择项目'}</span>
            </span>
            {listOpen ? <ChevronUp size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
          </button>

          <div id="project-list" className="vl-ent-list">
            <div className="vl-project-side-head">
              <h2 className="vl-heading">项目（{listed.length}）</h2>
              {canEdit && (
                <Button kind="ghost" size="sm" renderIcon={FolderAdd} onClick={() => setCreateOpen(true)}>
                  新建项目
                </Button>
              )}
            </div>
            {listed.length === 0 && <p className="vl-support px-4 py-3">没有进行中的项目</p>}
            <ul className="vl-pick-list">
              {listed.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={cn('vl-navitem', selectedId === p.id && 'vl-navitem--active')}
                    aria-current={selectedId === p.id ? 'true' : undefined}
                    title={p.name}
                    onClick={() => choose(p.id)}
                  >
                    <span className="min-w-0">
                      <span className="vl-ent-name">{p.name}</span>
                      <span className="vl-support block truncate">
                        {p.asset_count} 条资产 · {p.owner_name}
                      </span>
                    </span>
                    {p.archived && (
                      <Tag type="gray" size="sm">
                        已归档
                      </Tag>
                    )}
                  </button>
                </li>
              ))}
            </ul>
            <div className="vl-project-side-foot">
              <Toggle
                id="projects-archived"
                size="sm"
                labelText="显示已归档"
                hideLabel
                toggled={showArchived}
                onToggle={(v: boolean) => {
                  setShowArchived(v)
                  if (!v && currentProject?.archived) setSelectedId(null)
                }}
              />
            </div>
          </div>
        </aside>

        <div className="vl-split-main">{renderMain()}</div>
      </div>
    )
  }

  return (
    <>
      {renderBody()}

      <AssetDetail
        asset={detail}
        editable={!readOnly}
        pending={detail ? updating(detail.id) : false}
        onStatus={(status) => detail && setStatus(detail.id, status)}
        onEdit={() => detail && openEdit(detail)}
        onClose={() => setDetail(null)}
      />

      <FormModal
        className="vl-assets-surface"
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建资产台账项目"
        onSubmit={() => createProj.mutate()}
        submitText={createProj.isPending ? '正在创建…' : '创建'}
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
        className="vl-assets-surface"
        open={Boolean(editingAsset)}
        onClose={() => setEditingAsset(null)}
        title={`编辑资产标签与备注 (${editingAsset?.ip}:${editingAsset?.port})`}
        onSubmit={() =>
          updateAsset.mutate({ assetId: editingAsset!.id, payload: { tags: editTags, notes: editNotes } })
        }
        submitText={updateAsset.isPending ? '正在保存…' : '保存'}
        submitDisabled={updateAsset.isPending}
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

      <ConfirmDelete
        open={Boolean(deletingProject)}
        title="删除项目"
        question={`确定要删除项目「${deletingProject?.name}」吗？`}
        consequence={`项目中的 ${deletingProject?.asset_count ?? 0} 条资产记录（含处置状态、标签和备注）会一并删除，无法恢复。`}
        pending={deleteProj.isPending}
        onConfirm={() => deletingProject && deleteProj.mutate(deletingProject.id)}
        onClose={() => setDeletingProject(null)}
      />

      <ConfirmDelete
        open={Boolean(removing)}
        title="从项目移除"
        question={`确定要从项目「${currentProject?.name}」移除 ${removing?.ip}:${removing?.port} 吗？`}
        consequence="这条记录的处置状态、标签和备注会一并删除，无法恢复。"
        submitText="移除"
        pending={deleteAsset.isPending}
        onConfirm={() => removing && deleteAsset.mutate(removing.id)}
        onClose={() => setRemoving(null)}
      />
    </>
  )
}
