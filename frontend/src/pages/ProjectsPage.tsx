import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FolderPlus, Trash2, Download, Pencil, ExternalLink, FolderKanban, Search, Archive, ArchiveRestore } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { ProjectAsset } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

const STATUS_OPTIONS = [
  { value: 'pending', label: '待核查', variant: 'warning' as const },
  { value: 'critical', label: '高危暴露', variant: 'destructive' as const },
  { value: 'resolved', label: '已处置', variant: 'success' as const },
  { value: 'ignored', label: '已加白', variant: 'secondary' as const },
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">资产台账</h1>
        {canEdit && (
          <Button onClick={() => setCreateOpen(true)}>
            <FolderPlus className="h-4 w-4" /> 新建项目
          </Button>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-4">
        {/* Left Project List */}
        <Card className="lg:col-span-1">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">资产项目 ({projects?.length ?? 0})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {!projects || projects.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                暂无项目，点击右上角创建第一个资产项目
              </div>
            ) : (
              projects.map((p) => (
                <div
                  key={p.id}
                  onClick={() => setSelectedId(p.id)}
                  className={cn(
                    'group flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2.5 text-xs transition-colors',
                    selectedId === p.id
                      ? 'border-primary bg-primary/10 text-foreground'
                      : 'border-transparent hover:bg-accent'
                  )}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-semibold truncate">
                      <FolderKanban className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span className="truncate">{p.name}</span>
                      {p.archived && <Badge variant="secondary" className="text-[10px]">已归档</Badge>}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {p.asset_count} 条资产 · {p.owner_name}
                    </div>
                  </div>
                  {canEdit && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 opacity-0 group-hover:opacity-100 hover:text-destructive"
                      onClick={(e) => {
                        e.stopPropagation()
                        if (confirm(`确认删除项目「${p.name}」及其中所有资产？`)) {
                          deleteProj.mutate(p.id)
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Right Assets Table */}
        <Card className="lg:col-span-3 overflow-hidden">
          {currentProject ? (
            <>
              <CardHeader className="border-b pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <CardTitle className="text-base">{currentProject.name}</CardTitle>
                      {currentProject.archived && <Badge variant="secondary">已归档（只读）</Badge>}
                    </div>
                    {currentProject.description && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{currentProject.description}</p>
                    )}
                  </div>
                  {canEdit && (
                    <div className="flex flex-wrap gap-1.5">
                      {(user?.role === 'admin' || user?.id === currentProject.owner_id) && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          disabled={archiveProj.isPending}
                          onClick={() =>
                            archiveProj.mutate({ id: currentProject.id, archived: !currentProject.archived })
                          }
                        >
                          {currentProject.archived ? (
                            <>
                              <ArchiveRestore className="h-3 w-3" /> 取消归档
                            </>
                          ) : (
                            <>
                              <Archive className="h-3 w-3" /> 归档项目
                            </>
                          )}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => api.exportProjectAssets(currentProject.id, 'xlsx')}
                      >
                        <Download className="h-3 w-3" /> Excel (.xlsx)
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => api.exportProjectAssets(currentProject.id, 'csv')}
                      >
                        CSV
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => api.exportProjectAssets(currentProject.id, 'ip_port')}
                      >
                        IP:Port
                      </Button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      value={keyword}
                      onChange={(e) => setKeyword(e.target.value)}
                      placeholder="按 IP / 域名 / 标题 / 标签 / 备注筛选..."
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="h-8 rounded-md border bg-background px-2.5 text-xs"
                  >
                    <option value="all">全部处置状态</option>
                    {STATUS_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </CardHeader>

              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>资产地址</TableHead>
                    <TableHead>标题 / 服务</TableHead>
                    <TableHead>处置状态</TableHead>
                    <TableHead>标签 / 备注</TableHead>
                    <TableHead className="w-24 text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!assets || assets.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="py-12 text-center text-xs text-muted-foreground">
                        该项目暂无匹配资产，可在「测绘工作台」勾选资产点击「入库到项目」
                      </TableCell>
                    </TableRow>
                  ) : (
                    assets.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell>
                          <div className="flex items-center gap-1.5 font-mono text-xs font-semibold">
                            {a.ip}:{a.port}
                            {a.url && (
                              <a href={a.url} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-primary">
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">{a.domain || a.country}</div>
                        </TableCell>
                        <TableCell className="max-w-[220px]">
                          <div className="truncate text-xs font-medium">{a.title || '-'}</div>
                          <div className="mt-0.5 flex gap-1">
                            {a.service && <Badge variant="outline" className="text-[10px]">{a.service}</Badge>}
                            {a.product && <Badge variant="secondary" className="text-[10px]">{a.product}</Badge>}
                          </div>
                        </TableCell>
                        <TableCell>
                          <select
                            value={a.status}
                            disabled={!canEdit || currentProject.archived}
                            onChange={(e) =>
                              updateAsset.mutate({ assetId: a.id, payload: { status: e.target.value } })
                            }
                            className="h-7 rounded-md border bg-background px-2 text-xs disabled:opacity-60"
                          >
                            {STATUS_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>{o.label}</option>
                            ))}
                          </select>
                        </TableCell>
                        <TableCell className="max-w-[220px]">
                          <div className="flex flex-wrap gap-1">
                            {a.tags &&
                              a.tags.split(',').map((t) => (
                                <Badge key={t} variant="default" className="text-[10px]">{t.trim()}</Badge>
                              ))}
                          </div>
                          {a.notes && <div className="mt-1 truncate text-[11px] text-muted-foreground" title={a.notes}>{a.notes}</div>}
                        </TableCell>
                        <TableCell className="text-right">
                          {canEdit && !currentProject.archived && (
                            <div className="flex justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                onClick={() => {
                                  setEditingAsset(a)
                                  setEditTags(a.tags || '')
                                  setEditNotes(a.notes || '')
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                onClick={() => deleteAsset.mutate(a.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </>
          ) : (
            <div className="py-16 text-center text-sm text-muted-foreground">请在左侧选择一个项目查看台账</div>
          )}
        </Card>
      </div>

      {/* Create Project Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建资产台账项目</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              createProj.mutate()
            }}
            className="space-y-3"
          >
            <div className="space-y-1">
              <Label>项目名称 *</Label>
              <Input required placeholder="如：2026 Q4 暴露面专项排查" value={projName} onChange={(e) => setProjName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>项目描述</Label>
              <Input placeholder="可选备注说明" value={projDesc} onChange={(e) => setProjDesc(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>取消</Button>
              <Button type="submit" disabled={createProj.isPending}>创建</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Asset Tags/Notes Dialog */}
      <Dialog open={Boolean(editingAsset)} onOpenChange={(o) => !o && setEditingAsset(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑资产标签与备注 ({editingAsset?.ip}:{editingAsset?.port})</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">标签（逗号分隔）</Label>
              <Input value={editTags} onChange={(e) => setEditTags(e.target.value)} placeholder="如：核心业务, 需核查" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">处置备注</Label>
              <textarea
                rows={4}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="记录复核结果、责任人或整改工单号..."
                className="w-full rounded-md border border-input bg-background p-2.5 text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingAsset(null)}>取消</Button>
            <Button
              onClick={() =>
                updateAsset.mutate({
                  assetId: editingAsset!.id,
                  payload: { tags: editTags, notes: editNotes },
                })
              }
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
