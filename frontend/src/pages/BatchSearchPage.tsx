import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Upload, Play, Download, FolderPlus, Layers, Copy, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import type { Asset, BatchSearchResponse } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
import { AssetDetailSheet } from '@/components/search/AssetDetailSheet'

export function BatchSearchPage() {
  const [selectedProviders, setSelectedProviders] = useState<string[]>(['quake'])
  const [rawTargets, setRawTargets] = useState('')
  const [extraFilter, setExtraFilter] = useState('')
  const [pageSize, setPageSize] = useState(50)
  const [result, setResult] = useState<BatchSearchResponse | null>(null)
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null)
  const [projectOpen, setProjectOpen] = useState(false)
  const [targetProjectId, setTargetProjectId] = useState<number>(0)
  const [projectTags, setProjectTags] = useState('批量测绘')

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  })

  const batchMutation = useMutation({
    mutationFn: api.batchSearch,
    onSuccess: (data) => {
      setResult(data)
      toast.success(`批量测绘完成：共扫描 ${data.total_targets} 个目标，去重命中 ${data.total_assets} 条资产`)
      if (data.warnings && data.warnings.length > 0) {
        toast.warning(data.warnings.slice(0, 2).join('；'))
      }
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const toggleProvider = (name: string) => {
    setSelectedProviders((prev) =>
      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]
    )
  }

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      setRawTargets(String(reader.result || ''))
      toast.success(`已导入目标清单: ${file.name}`)
    }
    reader.readAsText(file)
  }

  const handleRun = () => {
    const targets = rawTargets
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('#'))
    if (targets.length === 0) {
      toast.error('请先输入至少一个 IP / CIDR 或域名目标')
      return
    }
    if (selectedProviders.length === 0) {
      toast.error('请至少选择一个测绘引擎')
      return
    }
    batchMutation.mutate({
      providers: selectedProviders,
      targets,
      extra_filter: extraFilter,
      page_size: pageSize,
    })
  }

  const handleSaveToProject = async () => {
    if (!targetProjectId || !result?.assets.length) return
    try {
      const res = await api.addProjectAssets(targetProjectId, {
        assets: result.assets,
        tags: projectTags,
        status: 'pending',
      })
      toast.success(`成功入库 ${res.added} 条资产（去重跳过 ${res.skipped} 条）`)
      setProjectOpen(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '入库失败')
    }
  }

  const targetLinesCount = rawTargets
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#')).length

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold">批量目标测绘</h1>
        <p className="text-sm text-muted-foreground">
          批量输入 IP、C 段（CIDR）或域名清单，系统自动识别类型、每 10 个目标自动分片拼接语句并发查询并跨平台去重。
        </p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">目标清单配置</CardTitle>
              <CardDescription>每行一个目标，单批最多支持 200 个目标，支持 `#` 注释行</CardDescription>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border bg-background px-3 py-1.5 text-xs font-medium hover:bg-accent">
              <Upload className="h-3.5 w-3.5" />
              导入 TXT 清单
              <input type="file" accept=".txt,.csv" className="hidden" onChange={handleFileUpload} />
            </label>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-medium text-muted-foreground">选择测绘引擎：</span>
            {[
              { id: 'quake', label: '360 Quake v3', variant: 'quake' as const },
              { id: 'zoomeye', label: 'ZoomEye v2', variant: 'zoomeye' as const },
              { id: 'fofa', label: 'FOFA v1', variant: 'fofa' as const },
            ].map((eng) => {
              const active = selectedProviders.includes(eng.id)
              return (
                <button
                  key={eng.id}
                  type="button"
                  onClick={() => toggleProvider(eng.id)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                    active
                      ? 'border-primary bg-primary/15 text-primary ring-1 ring-primary/40'
                      : 'border-border bg-background/60 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {eng.label}
                </button>
              )
            })}
          </div>

          <textarea
            value={rawTargets}
            onChange={(e) => setRawTargets(e.target.value)}
            rows={6}
            placeholder={`每行输入一个 IP、CIDR 或域名，例如：\n1.1.1.1\n10.0.0.0/24\nexample.com`}
            className="w-full rounded-lg border border-input bg-background/70 p-3 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />

          <div className="grid gap-3 md:grid-cols-3">
            <div className="space-y-1 md:col-span-2">
              <Label className="text-xs">可选附加过滤条件（拼接在每个分片后，如 port:443 或 protocol="https"）</Label>
              <Input
                value={extraFilter}
                onChange={(e) => setExtraFilter(e.target.value)}
                placeholder="留空则查询目标全部开放服务"
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">每分片最大返回条数</Label>
              <Input
                type="number"
                min={10}
                max={100}
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="font-mono text-xs"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-muted-foreground">
              当前已识别有效目标：<strong className="font-mono text-foreground">{targetLinesCount}</strong> 个（预计分{' '}
              <strong className="font-mono text-foreground">{Math.ceil(targetLinesCount / 10)}</strong> 个查询分片）
            </span>
            <Button onClick={handleRun} disabled={batchMutation.isPending}>
              <Play className="h-4 w-4" />
              {batchMutation.isPending ? '批量并发测绘中...' : '启动批量测绘'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {result && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-2.5 text-xs">
            <div className="flex items-center gap-3">
              <Layers className="h-4 w-4 text-primary" />
              <span>
                扫描目标 <strong>{result.total_targets}</strong> 个，去重汇总资产{' '}
                <strong className="font-mono text-sm text-primary">{result.total_assets}</strong> 条（耗时 {result.duration_ms} ms）
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => {
                  if (!projects || projects.length === 0) {
                    toast.error('请先前往「资产台账」创建一个项目')
                    return
                  }
                  setTargetProjectId(projects[0].id)
                  setProjectOpen(true)
                }}
              >
                <FolderPlus className="h-3.5 w-3.5" /> 全部入库项目
              </Button>
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => api.exportAssets('xlsx', result.assets)}>
                <Download className="h-3 w-3" /> Excel (.xlsx)
              </Button>
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => api.exportAssets('csv', result.assets)}>
                CSV
              </Button>
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => api.exportAssets('ip_port', result.assets)}>
                IP:Port
              </Button>
            </div>
          </div>

          <Card className="overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>IP:Port</TableHead>
                  <TableHead>标题 / 域名</TableHead>
                  <TableHead>服务 / 产品</TableHead>
                  <TableHead>地区 / 归属</TableHead>
                  <TableHead>来源引擎</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.assets.map((asset) => (
                  <TableRow key={asset.id} className="cursor-pointer" onClick={() => setSelectedAsset(asset)}>
                    <TableCell>
                      <div className="flex items-center gap-1.5 font-mono text-xs font-semibold">
                        {asset.ip}:{asset.port}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            navigator.clipboard.writeText(`${asset.ip}:${asset.port}`)
                            toast.success('已复制')
                          }}
                          className="text-muted-foreground hover:text-primary"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        {asset.url && (
                          <a href={asset.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                            <ExternalLink className="h-3 w-3 text-muted-foreground hover:text-primary" />
                          </a>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[260px]">
                      <div className="truncate text-xs font-medium">{asset.title || '-'}</div>
                      <div className="truncate font-mono text-[11px] text-muted-foreground">{asset.domain}</div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {asset.service && <Badge variant="outline" className="text-[10px]">{asset.service}</Badge>}
                        {asset.product && <Badge variant="secondary" className="text-[10px]">{asset.product}</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">
                      {[asset.country, asset.city].filter(Boolean).join(' · ') || '-'}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        {asset.sources.map((s) => (
                          <Badge key={s} variant={s === 'quake' ? 'quake' : s === 'fofa' ? 'fofa' : 'zoomeye'}>
                            {s}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </div>
      )}

      <AssetDetailSheet asset={selectedAsset} open={Boolean(selectedAsset)} onOpenChange={(o) => !o && setSelectedAsset(null)} />

      <Dialog open={projectOpen} onOpenChange={setProjectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>批量入库到资产项目</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">目标项目</Label>
              <select
                value={targetProjectId}
                onChange={(e) => setTargetProjectId(Number(e.target.value))}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {projects?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.asset_count} 条)
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">统一标签</Label>
              <Input value={projectTags} onChange={(e) => setProjectTags(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setProjectOpen(false)}>取消</Button>
            <Button onClick={handleSaveToProject}>确认入库 ({result?.assets.length ?? 0} 条)</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
