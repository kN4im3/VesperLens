import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  MenuButton,
  MenuItem,
  Search,
  Select,
  SelectItem,
  TableCell,
  TableRow,
  Tag,
  TextInput,
  Toggle,
} from '@carbon/react'
import { Copy, FolderAdd, Launch, PlayFilledAlt } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { EngineSelector, useSyncedEngineSelection } from '@/components/common/EngineSelector'
import { PaginationBar } from '@/components/common/PaginationBar'
import type { Asset, EnterpriseAsset } from '@/types'
import { useAuthStore } from '@/store/authStore'
import { AssetDetailSheet } from '@/components/search/AssetDetailSheet'
import { FormModal } from '@/components/common/FormModal'
import { PageHeader } from '@/components/common/PageHeader'
import { ProviderTag } from '@/components/common/ProviderTag'
import { SimpleTable } from '@/components/common/SimpleTable'

function toAsset(ea: EnterpriseAsset): Asset {
  return {
    id: `${ea.ip}:${ea.port}:${ea.domain}`,
    ip: ea.ip,
    port: ea.port,
    transport: '',
    domain: ea.domain,
    host: ea.domain || ea.ip,
    url: ea.url,
    service: ea.service,
    protocol: ea.service,
    title: ea.title,
    status_code: 0,
    product: ea.product,
    version: '',
    os: '',
    components: [],
    banner: '',
    headers: '',
    ssl: '',
    icp: ea.icp,
    country: ea.country,
    province: '',
    city: ea.city,
    isp: '',
    asn: '',
    org: ea.org,
    updated_at: ea.updated_at,
    sources: ea.sources ? ea.sources.split(',').filter(Boolean) : [],
  }
}

export function EnterpriseAggregatePage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const canWrite = user?.role === 'admin' || user?.role === 'analyst'

  const paramId = Number(searchParams.get('enterpriseId') || 0)
  const [enterpriseId, setEnterpriseId] = useState<number>(paramId)
  const [maxDepth, setMaxDepth] = useState(2)
  const [minRatio, setMinRatio] = useState(0)
  const {
    selected: providers,
    toggle: toggleProv,
    enabledMap,
    providersLoaded,
  } = useSyncedEngineSelection()
  const [includeICP, setIncludeICP] = useState(true)
  const [includeOrg, setIncludeOrg] = useState(false)
  const [forceLive, setForceLive] = useState(false)
  const [assetFilter, setAssetFilter] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [savingToProject, setSavingToProject] = useState(false)
  const [lastSummary, setLastSummary] = useState<{
    company_count: number
    domain_count: number
    icp_count: number
    total_assets: number
    cached_hits: number
  } | null>(null)

  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null)
  const [projectOpen, setProjectOpen] = useState(false)
  const [targetProjectId, setTargetProjectId] = useState<number>(0)
  const [projectTags, setProjectTags] = useState('企业聚合')

  const { data: enterprises } = useQuery({
    queryKey: ['enterprises', ''],
    queryFn: () => api.listEnterprises(''),
  })

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  })

  useEffect(() => {
    if (paramId > 0) {
      setEnterpriseId(paramId)
    } else if (!enterpriseId && enterprises && enterprises.length > 0) {
      setEnterpriseId(enterprises[0].id)
    }
  }, [paramId, enterpriseId, enterprises])

  const { data: assetsPage, isFetching: assetsLoading } = useQuery({
    queryKey: ['enterprise-assets', enterpriseId, assetFilter, page, pageSize],
    queryFn: () =>
      api.listEnterpriseAssetsPaged(enterpriseId, {
        q: assetFilter,
        page,
        page_size: pageSize,
      }),
    enabled: enterpriseId > 0,
  })
  const savedAssets = assetsPage?.items ?? []
  const totalAssets = assetsPage?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(totalAssets / (assetsPage?.page_size || pageSize)))

  useEffect(() => {
    if (assetsPage && page > totalPages) {
      setPage(totalPages)
    }
  }, [assetsPage, page, totalPages])

  const selectedEnterprise = useMemo(
    () => enterprises?.find((e) => e.id === enterpriseId),
    [enterprises, enterpriseId]
  )

  const aggregateMutation = useMutation({
    mutationFn: () =>
      api.aggregateEnterpriseAssets(enterpriseId, {
        max_depth: maxDepth,
        min_ratio: minRatio,
        providers,
        include_icp: includeICP,
        include_org: includeOrg,
        force_live: forceLive,
      }),
    onSuccess: (res) => {
      setLastSummary({
        company_count: res.company_count,
        domain_count: res.domain_count,
        icp_count: res.icp_count,
        total_assets: res.total_assets,
        cached_hits: res.cached_hits,
      })
      toast.success(`聚合完成：覆盖 ${res.company_count} 家企业，共去重 ${res.total_assets} 条资产`)
      if (res.warnings && res.warnings.length > 0) {
        toast.warning(res.warnings.join('；'))
      }
      qc.invalidateQueries({ queryKey: ['enterprise-assets', enterpriseId] })
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['credit-summary'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const handleSaveToProject = async () => {
    if (!targetProjectId || totalAssets === 0) return
    setSavingToProject(true)
    try {
      const fullList = await api.listEnterpriseAssets(enterpriseId, assetFilter)
      if (fullList.length === 0) {
        toast.error('当前筛选下没有可入库的资产')
        return
      }
      const res = await api.addProjectAssets(targetProjectId, {
        assets: fullList.map(toAsset),
        tags: projectTags || selectedEnterprise?.name || '企业聚合',
        status: 'pending',
      })
      toast.success(`已入库 ${res.added} 条资产（去重跳过 ${res.skipped} 条）`)
      setProjectOpen(false)
      qc.invalidateQueries({ queryKey: ['projects'] })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '入库失败')
    } finally {
      setSavingToProject(false)
    }
  }

  const exportAggregated = (format: 'xlsx' | 'csv' | 'ip_port' | 'urls') =>
    api
      .exportEnterpriseAssets(enterpriseId, format, assetFilter)
      .catch((e) => toast.error(e instanceof Error ? e.message : '导出失败'))

  return (
    <div className="vl-page">
      <PageHeader
        title="企业数据聚合"
        description="自动串联「母公司 → 控股子公司 → ICP 备案域名/备案号 → 多引擎测绘去重」，形成完整企业暴露面台账"
      />

      <section className="vl-panel">
        <div className="vl-panel-header">
          <div>
            <h2 className="vl-heading">聚合参数配置</h2>
            <p className="m-0 mt-1 text-xs text-secondary">优先复用本地缓存池减少积分消耗；支持按股权层级与最低持股比例收窄聚合边界。</p>
          </div>
        </div>
        <div className="vl-panel-body flex flex-col gap-4">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="md:col-span-2">
              <Select
                id="agg-enterprise"
                labelText="目标主企业"
                value={enterpriseId}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                  const id = Number(e.target.value)
                  setEnterpriseId(id)
                  setPage(1)
                  setSearchParams(id ? { enterpriseId: String(id) } : {})
                  setLastSummary(null)
                }}
              >
                <SelectItem value={0} text="请选择目标企业..." />
                {enterprises?.map((e) => (
                  <SelectItem
                    key={e.id}
                    value={e.id}
                    text={`${e.name} (子公司 ${e.subsidiary_count} · ICP ${e.icp_count} · 资产 ${e.asset_count})`}
                  />
                ))}
              </Select>
            </div>
            <Select
              id="agg-depth"
              labelText="股权穿透层级"
              value={maxDepth}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setMaxDepth(Number(e.target.value))}
            >
              <SelectItem value={1} text="仅本企业 (0~1 级)" />
              <SelectItem value={2} text="穿透 2 级子公司" />
              <SelectItem value={3} text="穿透 3 级子公司" />
            </Select>
            <Select
              id="agg-ratio"
              labelText="子公司最低持股比例"
              value={minRatio}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setMinRatio(Number(e.target.value))}
            >
              <SelectItem value={0} text="不限制比例" />
              <SelectItem value={20} text="≥ 20%" />
              <SelectItem value={50} text="≥ 50% (绝对控股)" />
              <SelectItem value={100} text="100% (全资子公司)" />
            </Select>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-6">
              <EngineSelector
                compact
                selected={providers}
                onToggle={toggleProv}
                enabledMap={enabledMap}
                providersLoaded={providersLoaded}
              />
              <Toggle
                id="agg-icp"
                size="sm"
                labelText="包含 ICP 备案号"
                labelA="否"
                labelB="是"
                toggled={includeICP}
                onToggle={setIncludeICP}
              />
              <Toggle
                id="agg-org"
                size="sm"
                labelText="按企业名称检索 (org)"
                labelA="否"
                labelB="是"
                toggled={includeOrg}
                onToggle={setIncludeOrg}
              />
              <Toggle
                id="agg-live"
                size="sm"
                labelText="忽略缓存强制刷新"
                labelA="否"
                labelB="是"
                toggled={forceLive}
                onToggle={setForceLive}
              />
            </div>

            {canWrite && (
              <Button
                size="md"
                renderIcon={PlayFilledAlt}
                disabled={!enterpriseId || providers.length === 0 || aggregateMutation.isPending}
                onClick={() => aggregateMutation.mutate()}
              >
                {aggregateMutation.isPending ? '聚合测绘中...' : '一键聚合测绘'}
              </Button>
            )}
          </div>
        </div>
      </section>

      <section className="vl-panel">
        <div className="vl-panel-header">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {lastSummary ? (
              <>
                <span>
                  覆盖企业 <strong>{lastSummary.company_count}</strong> 家 · 域名 <strong>{lastSummary.domain_count}</strong>{' '}
                  个 · 去重资产 <strong>{lastSummary.total_assets}</strong> 条
                </span>
                {lastSummary.cached_hits > 0 && (
                  <Tag type="green" size="sm">命中本地缓存 {lastSummary.cached_hits} 批</Tag>
                )}
              </>
            ) : (
              <span>
                当前台账已沉淀 <strong>{totalAssets.toLocaleString()}</strong> 条聚合资产
              </span>
            )}
          </div>

          <div className="vl-actions">
            <div className="w-64">
              <Search
                id="agg-filter"
                size="sm"
                labelText="筛选聚合资产"
                closeButtonLabelText="清空筛选"
                value={assetFilter}
                onChange={(e) => {
                  setAssetFilter(e.target.value)
                  setPage(1)
                }}
                placeholder="筛 IP / 域名 / 标题 / 命中来源..."
              />
            </div>
            {canWrite && totalAssets > 0 && (
              <>
                <Button
                  kind="ghost"
                  size="sm"
                  renderIcon={FolderAdd}
                  onClick={() => {
                    const writable = projects?.filter((p) => !p.archived) ?? []
                    if (writable.length === 0) {
                      toast.error('请先在左侧「资产台账」创建一个未归档项目')
                      return
                    }
                    setTargetProjectId(writable[0].id)
                    setProjectTags(selectedEnterprise?.name || '企业聚合')
                    setProjectOpen(true)
                  }}
                >
                  入库台账
                </Button>
                <MenuButton kind="tertiary" size="sm" label="导出">
                  <MenuItem label="Excel (.xlsx)" onClick={() => exportAggregated('xlsx')} />
                  <MenuItem label="CSV" onClick={() => exportAggregated('csv')} />
                  <MenuItem label="IP:Port" onClick={() => exportAggregated('ip_port')} />
                  <MenuItem label="URLs" onClick={() => exportAggregated('urls')} />
                </MenuButton>
              </>
            )}
          </div>
        </div>

        <SimpleTable
          label="聚合资产"
          headers={['资产地址 (IP:Port)', '网站标题 / 域名', '服务与组件', '命中来源 (关联路径)', '来源引擎']}
          isEmpty={assetsLoading || savedAssets.length === 0}
          empty={assetsLoading ? '加载中...' : '当前企业暂无聚合资产，选择企业后点击「一键聚合测绘」开始收集'}
        >
          {savedAssets.map((a) => (
            <TableRow
              key={a.id}
              className="vl-clickable"
              tabIndex={0}
              onClick={() => setSelectedAsset(toAsset(a))}
              onKeyDown={(e: React.KeyboardEvent) => {
                if (e.key === 'Enter' && e.target === e.currentTarget) setSelectedAsset(toAsset(a))
              }}
            >
              <TableCell>
                <div className="flex items-center gap-1 whitespace-nowrap">
                  <span className="font-mono">
                    {a.ip}:{a.port}
                  </span>
                  <Button
                    kind="ghost"
                    size="sm"
                    hasIconOnly
                    renderIcon={Copy}
                    iconDescription="复制 IP:Port"
                    onClick={(e: React.MouseEvent) => {
                      e.stopPropagation()
                      navigator.clipboard.writeText(`${a.ip}:${a.port}`)
                      toast.success(`已复制 ${a.ip}:${a.port}`)
                    }}
                  />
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
                      onClick={(e: React.MouseEvent) => e.stopPropagation()}
                    />
                  )}
                </div>
              </TableCell>
              <TableCell className="max-w-[260px]">
                <div className="truncate">{a.title || '-'}</div>
                {a.domain && <div className="truncate font-mono text-xs text-secondary">{a.domain}</div>}
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-1">
                  {a.service && <Tag type="outline" size="sm">{a.service}</Tag>}
                  {a.product && <Tag type="gray" size="sm">{a.product}</Tag>}
                </div>
              </TableCell>
              <TableCell className="max-w-[260px] truncate" title={a.matched_via}>
                {a.matched_via || '-'}
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-1">
                  {a.sources.split(',').filter(Boolean).map((src) => (
                    <ProviderTag key={src} provider={src} />
                  ))}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </SimpleTable>
        <PaginationBar
          page={page}
          pageSize={assetsPage?.page_size || pageSize}
          total={totalAssets}
          onPageChange={setPage}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize)
            setPage(1)
          }}
          disabled={assetsLoading}
        />
      </section>

      <AssetDetailSheet
        asset={selectedAsset}
        open={Boolean(selectedAsset)}
        onOpenChange={(open) => !open && setSelectedAsset(null)}
      />

      <FormModal
        open={projectOpen}
        onClose={() => setProjectOpen(false)}
        title="将企业聚合资产收藏到项目台账"
        onSubmit={handleSaveToProject}
        submitText={savingToProject ? '入库中...' : `确认入库 (${totalAssets.toLocaleString()} 条)`}
        submitDisabled={savingToProject}
      >
        <Select
          id="agg-project"
          labelText="目标项目"
          value={targetProjectId}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setTargetProjectId(Number(e.target.value))}
        >
          {projects?.filter((p) => !p.archived).map((p) => (
            <SelectItem key={p.id} value={p.id} text={`${p.name} (${p.asset_count} 条)`} />
          ))}
        </Select>
        <TextInput
          id="agg-tags"
          labelText="资产标签"
          value={projectTags}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setProjectTags(e.target.value)}
        />
      </FormModal>
    </div>
  )
}
