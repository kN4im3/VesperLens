import { useId, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  Button,
  FileUploaderButton,
  Select,
  SelectItem,
  TableCell,
  TableRow,
  Tag,
  TextArea,
  TextInput,
} from '@carbon/react'
import { Copy, Download, FolderAdd, Launch, PlayFilledAlt, Search } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { EngineSelector, useSyncedEngineSelection } from '@/components/common/EngineSelector'
import type { Asset, BatchSearchResponse } from '@/types'
import { AssetDetailSheet } from '@/components/search/AssetDetailSheet'
import { EmptyState } from '@/components/common/EmptyState'
import { FormModal } from '@/components/common/FormModal'
import { ProviderTag } from '@/components/common/ProviderTag'
import { SimpleTable } from '@/components/common/SimpleTable'

/** Many targets at once: the batch mode of the query workspace. */
export function BatchPanel() {
  const uid = useId()
  const onPage = useLocation().pathname === '/'
  const {
    selected: selectedProviders,
    toggle: toggleProvider,
    enabledMap,
    providersLoaded,
  } = useSyncedEngineSelection(['quake'])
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

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    // Clear the input so picking the same file again re-imports it.
    e.target.value = ''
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
    <div className="vl-page">
      <section className="vl-panel">
        <div className="vl-panel-header">
          <div>
            <h2 className="vl-heading">目标清单</h2>
            <p className="vl-support mt-1">每行一个 IP、CIDR 或域名，单次最多 200 条</p>
          </div>
          <FileUploaderButton
            labelText="导入 TXT 清单"
            buttonKind="tertiary"
            size="sm"
            accept={['.txt', '.csv']}
            disableLabelChanges
            onChange={handleFileUpload}
          />
        </div>

        <div className="vl-panel-body flex flex-col gap-4">
          <EngineSelector
            selected={selectedProviders}
            onToggle={toggleProvider}
            enabledMap={enabledMap}
            providersLoaded={providersLoaded}
          />

          <TextArea
            id={`${uid}batch-targets`}
            labelText="测绘目标"
            value={rawTargets}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setRawTargets(e.target.value)}
            rows={6}
            placeholder={`每行输入一个 IP、CIDR 或域名，例如：\n1.1.1.1\n10.0.0.0/24\nexample.com`}
            className="font-mono"
          />

          <div className="grid items-start gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <TextInput
                id={`${uid}batch-filter`}
                labelText='可选附加过滤条件（拼接在每个分片后，如 port:443 或 protocol="https"）'
                value={extraFilter}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setExtraFilter(e.target.value)}
                placeholder="留空则查询目标全部开放服务"
                className="font-mono"
              />
            </div>
            <TextInput
              id={`${uid}batch-size`}
              labelText="每分片最大返回条数"
              type="number"
              min={10}
              max={100}
              value={pageSize}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPageSize(Number(e.target.value))}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="vl-support">
              当前已识别有效目标：<strong className="text-primary">{targetLinesCount}</strong> 个（预计分{' '}
              <strong className="text-primary">{Math.ceil(targetLinesCount / 10)}</strong> 个查询分片）
            </span>
            <Button
              size="md"
              renderIcon={PlayFilledAlt}
              onClick={handleRun}
              disabled={batchMutation.isPending || selectedProviders.length === 0}
            >
              {batchMutation.isPending ? '批量并发测绘中...' : '启动批量测绘'}
            </Button>
          </div>
        </div>
      </section>

      {result && (
        <section className="vl-panel">
          <div className="vl-panel-header">
            <span className="vl-support">
              扫描目标 <strong>{result.total_targets}</strong> 个，去重汇总资产 <strong>{result.total_assets}</strong> 条（耗时{' '}
              {result.duration_ms} ms）
            </span>
            <div className="vl-actions">
              <Button
                kind="ghost"
                size="sm"
                renderIcon={FolderAdd}
                onClick={() => {
                  if (!projects || projects.length === 0) {
                    toast.error('请先前往「资产台账」创建一个项目')
                    return
                  }
                  setTargetProjectId(projects[0].id)
                  setProjectOpen(true)
                }}
              >
                全部入库项目
              </Button>
              <Button kind="ghost" size="sm" renderIcon={Download} onClick={() => api.exportAssets('xlsx', result.assets)}>
                Excel (.xlsx)
              </Button>
              <Button kind="ghost" size="sm" onClick={() => api.exportAssets('csv', result.assets)}>
                CSV
              </Button>
              <Button kind="ghost" size="sm" onClick={() => api.exportAssets('ip_port', result.assets)}>
                IP:Port
              </Button>
            </div>
          </div>

          <SimpleTable
            label="批量测绘结果"
            headers={['IP:Port', '标题 / 域名', '服务 / 产品', '地区 / 归属', '来源引擎']}
            isEmpty={result.assets.length === 0}
            empty={
              <EmptyState icon={Search} title="没有匹配的资产">
                这批目标没有查到任何资产
              </EmptyState>
            }
          >
            {result.assets.map((asset) => (
              <TableRow
                key={asset.id}
                className="vl-clickable"
                tabIndex={0}
                onClick={() => setSelectedAsset(asset)}
                onKeyDown={(e: React.KeyboardEvent) => {
                  if (e.key !== 'Enter' || e.target !== e.currentTarget) return
                  // the drawer takes the focus at once; the same key press must not then close it
                  e.preventDefault()
                  setSelectedAsset(asset)
                }}
              >
                <TableCell>
                  <div className="flex items-center gap-1 whitespace-nowrap font-mono">
                    {asset.ip}:{asset.port}
                    <Button
                      kind="ghost"
                      size="sm"
                      hasIconOnly
                      renderIcon={Copy}
                      iconDescription="复制 IP:Port"
                      onClick={(e: React.MouseEvent) => {
                        e.stopPropagation()
                        navigator.clipboard.writeText(`${asset.ip}:${asset.port}`)
                        toast.success('已复制')
                      }}
                    />
                    {asset.url && (
                      <Button
                        kind="ghost"
                        size="sm"
                        hasIconOnly
                        renderIcon={Launch}
                        iconDescription="在新标签页打开"
                        href={asset.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e: React.MouseEvent) => e.stopPropagation()}
                      />
                    )}
                  </div>
                </TableCell>
                <TableCell className="max-w-[260px]">
                  <div className="truncate">{asset.title || '-'}</div>
                  <div className="vl-support truncate font-mono">{asset.domain}</div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {asset.service && <Tag type="outline" size="sm">{asset.service}</Tag>}
                    {asset.product && <Tag type="gray" size="sm">{asset.product}</Tag>}
                  </div>
                </TableCell>
                <TableCell>{[asset.country, asset.city].filter(Boolean).join(' · ') || '-'}</TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    {asset.sources.map((source) => (
                      <ProviderTag key={source} provider={source} />
                    ))}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </SimpleTable>
        </section>
      )}

      <AssetDetailSheet
        asset={selectedAsset}
        open={onPage && Boolean(selectedAsset)}
        onOpenChange={(o) => !o && setSelectedAsset(null)}
        className="vl-query-surface"
      />

      <FormModal
        className="vl-query-surface"
        open={onPage && projectOpen}
        onClose={() => setProjectOpen(false)}
        title="批量入库到资产项目"
        onSubmit={handleSaveToProject}
        submitText={`确认入库 (${result?.assets.length ?? 0} 条)`}
      >
        <Select
          id={`${uid}batch-project`}
          labelText="目标项目"
          value={targetProjectId}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setTargetProjectId(Number(e.target.value))}
        >
          {projects?.map((p) => (
            <SelectItem key={p.id} value={p.id} text={`${p.name} (${p.asset_count} 条)`} />
          ))}
        </Select>
        <TextInput
          id={`${uid}batch-tags`}
          labelText="统一标签"
          value={projectTags}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setProjectTags(e.target.value)}
        />
      </FormModal>
    </div>
  )
}
