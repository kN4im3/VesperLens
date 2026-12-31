import { useEffect, useId, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, MenuButton, MenuItem, Select, SelectItem, TableCell, TableRow, Tag, TextInput, Search, Checkbox } from '@carbon/react'
import { Add, Catalog, Radar, Search as SearchIcon, TrashCan } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { EngineSelector, useSyncedEngineSelection } from '@/components/common/EngineSelector'
import { PaginationBar } from '@/components/common/PaginationBar'
import { useAuthStore } from '@/store/authStore'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadFailed, Loading } from '@/components/common/LoadStates'
import type { ICPLookupResponse, ICPRecord } from '@/types'
import { FormModal } from '@/components/common/FormModal'
import { ProviderTag } from '@/components/common/ProviderTag'
import { SimpleTable } from '@/components/common/SimpleTable'

const SOURCE_LABELS: Record<string, string> = {
  manual: '手工录入',
  import: '表格导入',
  cyberspace: '测绘反查',
  icp_api: '外部接口',
}

/** Filing records: the whole library, or those of one enterprise when `enterprise` is given. */
export function IcpRecords({ enterprise }: { enterprise?: { id: number; name: string } }) {
  const uid = useId()
  // on a phone the toolbar wraps to the left edge, so its menu has to open towards the right
  const phone = useMediaQuery('(max-width: 41.98rem)')
  const enterpriseId = enterprise?.id ?? 0
  const navigate = useNavigate()
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const canWrite = user?.role === 'admin' || user?.role === 'analyst'

  const [filterQ, setFilterQ] = useState('')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  // Lookup state
  const [lookupKeyword, setLookupKeyword] = useState(enterprise?.name ?? '')
  const [lookupMode, setLookupMode] = useState<'cyberspace' | 'api' | 'all'>('cyberspace')
  const [forceLive, setForceLive] = useState(false)
  const [lastLookup, setLastLookup] = useState<ICPLookupResponse | null>(null)
  const {
    selected: lookupProviders,
    toggle: toggleProv,
    enabledMap,
    providersLoaded,
    enabledIds,
  } = useSyncedEngineSelection()

  // Manual create modal
  const [addOpen, setAddOpen] = useState(false)
  const [form, setForm] = useState({
    company_name: enterprise?.name ?? '',
    domain: '',
    main_license: '',
    service_license: '',
    site_name: '',
    company_type: '企业',
    audit_time: '',
  })

  const {
    data: icpPage,
    isLoading,
    error: recordsError,
    refetch: retryRecords,
  } = useQuery({
    queryKey: ['icp-records', enterpriseId, filterQ, sourceFilter, page, pageSize],
    queryFn: () =>
      api.listICPRecords({
        enterprise_id: enterpriseId || undefined,
        q: filterQ,
        source: sourceFilter,
        page,
        page_size: pageSize,
      }),
  })
  const records = icpPage?.items ?? []
  const totalRecords = icpPage?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(totalRecords / (icpPage?.page_size || pageSize)))

  useEffect(() => {
    if (icpPage && page > totalPages) {
      setPage(totalPages)
    }
  }, [icpPage, page, totalPages])

  const lookupMutation = useMutation({
    mutationFn: () =>
      api.lookupICP({
        keyword: lookupKeyword.trim(),
        mode: lookupMode,
        providers: lookupProviders,
        force_live: forceLive,
      }),
    onSuccess: (res) => {
      setLastLookup(res)
      toast.success(`反查完成：新增 ${res.inserted} 条，更新 ${res.updated} 条备案`)
      if (res.warnings && res.warnings.length > 0) {
        toast.warning(res.warnings.join('；'))
      }
      qc.invalidateQueries({ queryKey: ['icp-records'] })
      qc.invalidateQueries({ queryKey: ['enterprises'] })
      qc.invalidateQueries({ queryKey: ['credit-summary'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const createMutation = useMutation({
    mutationFn: () => api.createICPRecord(form),
    onSuccess: () => {
      toast.success('已添加 ICP 备案记录')
      setAddOpen(false)
      setForm({
        company_name: enterprise?.name ?? '',
        domain: '',
        main_license: '',
        service_license: '',
        site_name: '',
        company_type: '企业',
        audit_time: '',
      })
      qc.invalidateQueries({ queryKey: ['icp-records'] })
      qc.invalidateQueries({ queryKey: ['enterprises'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const [deleting, setDeleting] = useState<ICPRecord | null>(null)

  const deleteMutation = useMutation({
    mutationFn: api.deleteICPRecord,
    onSuccess: async () => {
      toast.success('已删除备案记录')
      // close only once the row is gone, so the focus is not handed back to it
      await qc.invalidateQueries({ queryKey: ['icp-records'] })
      setDeleting(null)
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const canLookupSubmit =
    !lookupMutation.isPending &&
    (lookupMode === 'api' || lookupProviders.length > 0)

  // inside an enterprise the page already has its own primary action and type scale
  const embedded = Boolean(enterprise)
  const support = embedded ? 'vl-support' : 'text-xs text-secondary'

  const exportRecords = (format: 'xlsx' | 'csv') =>
    api.exportICP(format, filterQ, sourceFilter, enterpriseId).catch((e) => toast.error(e instanceof Error ? e.message : '导出失败'))

  return (
    <div className="vl-page">
      {canWrite && (
        <section className="vl-panel">
          <div className="vl-panel-header">
            <div>
              <h2 className="vl-heading">ICP 备案联动反查并入库</h2>
              <p className={`m-0 mt-1 ${support}`}>
                输入企业全称、域名或 ICP 备案号（如 京ICP备2024000001号），自动提取归属域名并关联至对应企业档案。
              </p>
            </div>
          </div>
          <div className="vl-panel-body flex flex-col gap-4">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!lookupKeyword.trim()) {
                  toast.error('请输入企业名称、域名或备案号')
                  return
                }
                lookupMutation.mutate()
              }}
              className="flex flex-wrap items-end gap-2"
            >
              <div className="min-w-[min(260px,100%)] flex-1">
                <TextInput
                  id={`${uid}icp-keyword`}
                  labelText="查询关键词"
                  value={lookupKeyword}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLookupKeyword(e.target.value)}
                  placeholder="企业全称 / 主域名 / ICP 备案号"
                />
              </div>
              <div className="w-56 max-w-full">
                <Select
                  id={`${uid}icp-mode`}
                  labelText="反查方式"
                  value={lookupMode}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                    setLookupMode(e.target.value as 'cyberspace' | 'api' | 'all')
                  }
                >
                  <SelectItem value="cyberspace" text="测绘引擎联动反查" />
                  <SelectItem value="api" text="外部 ICP 接口" />
                  <SelectItem value="all" text="全部联动（接口 + 测绘）" />
                </Select>
              </div>
              <Button type="submit" size="md" renderIcon={SearchIcon} disabled={!canLookupSubmit}>
                {lookupMutation.isPending ? '反查中...' : '反查并入库'}
              </Button>
            </form>

            {lookupMode !== 'api' && (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <EngineSelector
                  compact
                  selected={lookupProviders}
                  onToggle={toggleProv}
                  enabledMap={enabledMap}
                  providersLoaded={providersLoaded}
                />
                <div className="vl-engines">
                  <Checkbox
                    id={`${uid}icp-force-live`}
                    labelText="刷新最新（跳过缓存）"
                    checked={forceLive}
                    onChange={(_, { checked }) => setForceLive(checked)}
                  />
                </div>
              </div>
            )}

            {lastLookup && (
              <div className="flex flex-col gap-2 text-xs">
                {lastLookup.engine_reports && lastLookup.engine_reports.length > 0 && (
                  <div className="flex flex-wrap items-center gap-4">
                    {lastLookup.engine_reports.map((rep) => (
                      <div
                        key={rep.provider}
                        title={rep.query_used ? `查询语句: ${rep.query_used}` : undefined}
                        className="flex items-center gap-2"
                      >
                        <ProviderTag provider={rep.provider} />
                        {rep.error ? (
                          <span className="text-error">{rep.error}</span>
                        ) : (
                          <span>
                            命中 <strong>{rep.raw_hits}</strong> 条 · 提取域名 <strong>{rep.extracted}</strong> 个
                          </span>
                        )}
                        {rep.from_cache && <Tag type="green" size="sm">缓存</Tag>}
                      </div>
                    ))}
                  </div>
                )}

                {lastLookup.total === 0 && (
                  <div className={support}>
                    未从当前引擎提取到备案域名：测绘引擎仅覆盖已被扫描的在线 Web 资产；如需全量工信部 ICP 备案查询，可在「设置 → 偏好与缓存 → 外部 ICP 接口」配置专用备案 API 后选择「外部 ICP 接口」。
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      <section className="vl-panel">
        <div className="vl-panel-header">
          <h2 className="vl-heading">备案台账 ({totalRecords.toLocaleString()})</h2>
          {canWrite && (
            <div className="vl-actions">
              <MenuButton className="vl-menu-compact" label="导出" kind="ghost" size="sm" menuAlignment={phone ? 'bottom-start' : 'bottom-end'}>
                <MenuItem label="导出 Excel" onClick={() => exportRecords('xlsx')} />
                <MenuItem label="导出 CSV" onClick={() => exportRecords('csv')} />
              </MenuButton>
              <Button kind={embedded ? 'tertiary' : 'primary'} size="sm" renderIcon={Add} onClick={() => setAddOpen(true)}>
                新增备案
              </Button>
            </div>
          )}
        </div>
        <div className="vl-panel-body flex flex-wrap items-end gap-2">
          <div className="min-w-[min(260px,100%)] flex-1">
            <Search
              id={`${uid}icp-filter`}
              size="md"
              labelText="筛选本地台账"
              closeButtonLabelText="清空筛选"
              value={filterQ}
              onChange={(e) => {
                setFilterQ(e.target.value)
                setPage(1)
              }}
              placeholder="域名、单位或备案号"
            />
          </div>
          <div className="w-40">
            <Select
              id={`${uid}icp-source`}
              labelText="来源"
              hideLabel
              value={sourceFilter}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                setSourceFilter(e.target.value)
                setPage(1)
              }}
            >
              <SelectItem value="all" text="全部来源" />
              {Object.entries(SOURCE_LABELS).map(([value, text]) => (
                <SelectItem key={value} value={value} text={text} />
              ))}
            </Select>
          </div>
        </div>

        {isLoading ? (
          <Loading />
        ) : records.length === 0 ? (
          recordsError ? (
            <LoadFailed title="备案记录加载失败" error={recordsError} retry={retryRecords} />
          ) : filterQ || sourceFilter !== 'all' ? (
            <EmptyState icon={SearchIcon} title="没有匹配的备案记录">
              换个关键词或来源再试
            </EmptyState>
          ) : (
            <EmptyState icon={Catalog} title="暂无 ICP 备案记录">
              {canWrite ? '可使用上方「反查并入库」或在「目标企业」使用「导入数据」' : undefined}
            </EmptyState>
          )
        ) : (
          <SimpleTable
            label="ICP 备案台账"
            headers={['域名', '主办单位', '备案号', '网站名称', '来源 / 审核日期', '操作']}
          >
            {records.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="min-w-40 max-w-64 break-all font-mono">{r.domain}</TableCell>
                <TableCell>
                  {r.company_name || <span className="text-helper">-</span>}
                  {r.company_type && <Tag type="outline" size="sm">{r.company_type}</Tag>}
                </TableCell>
                <TableCell className="font-mono">
                  <div>{r.service_license || r.main_license || '-'}</div>
                  {r.main_license && r.service_license && r.main_license !== r.service_license && (
                    <div className={`whitespace-nowrap ${support}`}>主体: {r.main_license}</div>
                  )}
                </TableCell>
                <TableCell className="max-w-48 truncate" title={r.site_name}>
                  {r.site_name || '-'}
                </TableCell>
                <TableCell>
                  <Tag type="gray" size="sm">{SOURCE_LABELS[r.source] || r.source}</Tag>
                  <div className={`whitespace-nowrap ${support}`}>{r.audit_time || formatDateTime(r.updated_at).slice(0, 10)}</div>
                </TableCell>
                <TableCell>
                  <div className="flex whitespace-nowrap">
                    <Button
                      kind="ghost"
                      size="sm"
                      renderIcon={Radar}
                      title="跳转资产测绘查询该域名资产"
                      onClick={() =>
                        navigate('/', {
                          state: {
                            query: JSON.stringify({ domain: r.domain }),
                            provider: enabledIds.join(',') || 'quake,zoomeye,fofa',
                          },
                        })
                      }
                    >
                      测绘
                    </Button>
                    {canWrite && (
                      <Button
                        kind="danger--ghost"
                        size="sm"
                        hasIconOnly
                        renderIcon={TrashCan}
                        iconDescription="删除记录"
                        onClick={() => setDeleting(r)}
                      />
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </SimpleTable>
        )}

        <PaginationBar
          page={page}
          pageSize={icpPage?.page_size || pageSize}
          total={totalRecords}
          onPageChange={setPage}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize)
            setPage(1)
          }}
          disabled={isLoading}
        />
      </section>

      <FormModal
        className={embedded ? 'vl-targets-surface' : undefined}
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="删除备案记录"
        danger
        submitText={deleteMutation.isPending ? '正在删除…' : '删除'}
        submitDisabled={deleteMutation.isPending}
        onSubmit={() => deleting && deleteMutation.mutate(deleting.id)}
      >
        <p className="m-0 break-all">
          确认删除域名「{deleting?.domain}」的备案记录吗？
        </p>
        <p className="m-0 text-secondary">删除后无法恢复，需要时要重新反查或录入。</p>
      </FormModal>

      <FormModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="新增 ICP 备案记录"
        size="md"
        onSubmit={() => createMutation.mutate()}
        submitText="保存"
        submitDisabled={createMutation.isPending}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextInput
            id={`${uid}icp-domain`}
            labelText="域名 *"
            required
            placeholder="example.com"
            value={form.domain}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, domain: e.target.value })}
          />
          <TextInput
            id={`${uid}icp-company`}
            labelText="主办单位名称"
            placeholder="自动匹配企业清单"
            value={form.company_name}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, company_name: e.target.value })}
          />
          <TextInput
            id={`${uid}icp-main`}
            labelText="主体备案号"
            placeholder="京ICP备2024000001号"
            value={form.main_license}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, main_license: e.target.value })}
          />
          <TextInput
            id={`${uid}icp-service`}
            labelText="网站备案/许可证号"
            placeholder="京ICP备2024000001号-1"
            value={form.service_license}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, service_license: e.target.value })}
          />
          <TextInput
            id={`${uid}icp-site`}
            labelText="网站名称"
            value={form.site_name}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, site_name: e.target.value })}
          />
          <TextInput
            id={`${uid}icp-audit`}
            labelText="审核日期"
            placeholder="2025-01-01"
            value={form.audit_time}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, audit_time: e.target.value })}
          />
        </div>
      </FormModal>
    </div>
  )
}
