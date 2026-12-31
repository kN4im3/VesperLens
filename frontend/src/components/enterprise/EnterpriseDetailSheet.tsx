import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Button,
  InlineLoading,
  InlineNotification,
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Tabs,
  Tag,
} from '@carbon/react'
import { ArrowDownRight, ArrowUpRight, Catalog, ChartNetwork, Link as LinkIcon, Radar, Unlink } from '@carbon/icons-react'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import type { EnterpriseRelationBrief, RelationRef } from '@/types'
import { SidePanel } from '@/components/common/SidePanel'
import { EmptyState } from '@/components/common/EmptyState'

const REL_LABELS: Record<string, string> = {
  investment: '对外投资',
  branch: '分支机构',
  affiliate: '关联企业',
}

const SOURCE_LABELS: Record<string, string> = {
  manual: '手工录入',
  import: '表格导入',
  cyberspace: '测绘反查',
  icp_api: '外部接口',
}

export interface EnterpriseDetailSheetProps {
  enterpriseId: number | null
  open: boolean
  canWrite?: boolean
  /** The enterprise the page is showing, and on which tab: the graph is centred on it. */
  currentId?: number
  currentTab: 'graph' | 'icp' | 'assets'
  onOpenChange: (open: boolean) => void
  onSelectEnterprise: (id: number) => void
  onSetGraphRoot: (id: number) => void
  onAddRelation: (targetId: number, direction: 'child' | 'parent') => void
  onDeleteRelation: (relation: RelationRef) => void
  onAggregate: (id: number) => void
}

export function EnterpriseDetailSheet({
  enterpriseId,
  open,
  canWrite,
  currentId,
  currentTab,
  onOpenChange,
  onSelectEnterprise,
  onSetGraphRoot,
  onAddRelation,
  onDeleteRelation,
  onAggregate,
}: EnterpriseDetailSheetProps) {
  const navigate = useNavigate()

  const { data: detail, isLoading, error } = useQuery({
    queryKey: ['enterprise-detail', enterpriseId],
    queryFn: () => api.getEnterprise(enterpriseId!),
    enabled: open && enterpriseId !== null && enterpriseId > 0,
  })

  const ent = detail?.enterprise
  const parents = (detail?.relations ?? []).filter((r) => ent && r.child_id === ent.id)
  const children = (detail?.relations ?? []).filter((r) => ent && r.parent_id === ent.id)
  const icps = detail?.icp_records ?? []

  // Centring on the enterprise the graph is already centred on does nothing while that graph is on
  // screen. From another tab the same button is the way back to it.
  const centre = (targetId: number, label: string) =>
    targetId !== currentId ? label : currentTab === 'graph' ? null : '查看股权关系'
  const goToCentre = (targetId: number) => {
    onSetGraphRoot(targetId)
    onOpenChange(false)
  }
  const ownCentreLabel = ent ? centre(ent.id, '设为图谱中心') : null

  const relationList = (items: EnterpriseRelationBrief[], direction: 'parent' | 'child', empty: string) => {
    if (items.length === 0) return <p className="vl-support vl-row">{empty}</p>
    return (
      <ul className="m-0 list-none p-0">
        {items.map((r) => {
          const otherId = direction === 'parent' ? r.parent_id : r.child_id
          const otherName = direction === 'parent' ? r.parent_name : r.child_name
          return (
            <li key={r.id} className="vl-row flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <button type="button" className="vl-text-button" onClick={() => onSelectEnterprise(otherId)}>
                  {otherName || `企业 #${otherId}`}
                </button>
                <div className="vl-support flex flex-wrap items-center gap-1">
                  <Tag type="gray" size="sm">
                    {REL_LABELS[r.relation_type] || r.relation_type}
                    {r.holding_ratio > 0 ? ` ${r.holding_ratio}%` : ''}
                  </Tag>
                  {r.invest_amount && <span>出资 {r.invest_amount}</span>}
                  {r.notes && <span className="truncate">{r.notes}</span>}
                </div>
              </div>
              <div className="flex items-center">
                {centre(otherId, '设为中心') && (
                  <Button kind="ghost" size="sm" onClick={() => goToCentre(otherId)}>
                    {centre(otherId, '设为中心')}
                  </Button>
                )}
                {canWrite && (
                  <Button
                    kind="danger--ghost"
                    size="sm"
                    hasIconOnly
                    renderIcon={Unlink}
                    iconDescription="解除该关联"
                    tooltipPosition="left"
                    onClick={() => onDeleteRelation({ id: r.id, parent: r.parent_name, child: r.child_name })}
                  />
                )}
              </div>
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <SidePanel
      open={open}
      onClose={() => onOpenChange(false)}
      title={ent?.name ?? (isLoading ? '加载中...' : '企业详情')}
      label="企业详情"
      wide
      className="vl-targets-surface"
    >
      {isLoading ? (
        <InlineLoading description="正在加载企业详情..." />
      ) : error || !ent ? (
        <InlineNotification
          kind="error"
          lowContrast
          hideCloseButton
          title="无法加载企业详情"
          subtitle={error instanceof Error ? error.message : ''}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="vl-support flex flex-wrap items-center gap-2">
            {ent.status && <Tag type="outline" size="sm">{ent.status}</Tag>}
            {ent.credit_code && <span className="font-mono">{ent.credit_code}</span>}
            <span>
              上游控股 {parents.length} · 下游子/关联 {children.length} · ICP {icps.length} · 资产{' '}
              {detail?.asset_count ?? 0}
            </span>
          </div>

          {(canWrite || ownCentreLabel) && (
            <div className="flex flex-wrap gap-2">
              {canWrite && (
                <Button size="sm" onClick={() => onAggregate(ent.id)}>
                  聚合资产
                </Button>
              )}
              {ownCentreLabel && (
                <Button kind="tertiary" size="sm" renderIcon={ChartNetwork} onClick={() => goToCentre(ent.id)}>
                  {ownCentreLabel}
                </Button>
              )}
            </div>
          )}

          <Tabs>
            <TabList aria-label="企业详情">
              <Tab>股权与关联 ({parents.length + children.length})</Tab>
              <Tab>ICP 备案 ({icps.length})</Tab>
              <Tab>企业档案</Tab>
            </TabList>
            <TabPanels>
              <TabPanel className="!px-0">
                <div className="flex flex-col gap-6">
                  <section>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="vl-heading flex items-center gap-1">
                        <ArrowUpRight size={16} />
                        上级控股公司 / 股东 ({parents.length})
                      </h3>
                      {canWrite && (
                        <Button kind="ghost" size="sm" renderIcon={LinkIcon} onClick={() => onAddRelation(ent.id, 'parent')}>
                          添加上级控股
                        </Button>
                      )}
                    </div>
                    {relationList(parents, 'parent', '暂无上级控股公司 / 股东记录')}
                  </section>

                  <section>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="vl-heading flex items-center gap-1">
                        <ArrowDownRight size={16} />
                        下级子公司 / 对外投资 / 关联企业 ({children.length})
                      </h3>
                      {canWrite && (
                        <Button kind="ghost" size="sm" renderIcon={LinkIcon} onClick={() => onAddRelation(ent.id, 'child')}>
                          添加下级子公司
                        </Button>
                      )}
                    </div>
                    {relationList(children, 'child', '暂无下级子公司或对外投资记录')}
                  </section>
                </div>
              </TabPanel>

              <TabPanel className="!px-0">
                {icps.length === 0 ? (
                  <EmptyState icon={Catalog} title="暂无关联的 ICP 备案记录">
                    可在「备案域名」标签反查或导入
                  </EmptyState>
                ) : (
                  <ul className="m-0 list-none p-0">
                    {icps.map((r) => (
                      <li key={r.id} className="vl-row flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="break-all font-mono text-sm">{r.domain}</span>
                            <Tag type="gray" size="sm">{SOURCE_LABELS[r.source] || r.source}</Tag>
                          </div>
                          <div className="vl-support">
                            {r.service_license || r.main_license || '-'}
                            {r.site_name ? ` · ${r.site_name}` : ''}
                            {r.audit_time ? ` · ${r.audit_time}` : ''}
                          </div>
                        </div>
                        <Button
                          kind="ghost"
                          size="sm"
                          renderIcon={Radar}
                          onClick={() =>
                            navigate('/', {
                              state: {
                                query: JSON.stringify({ domain: r.domain }),
                                provider: 'quake,zoomeye,fofa',
                              },
                            })
                          }
                        >
                          测绘
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </TabPanel>

              <TabPanel className="!px-0">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <ProfileItem label="企业名称" value={ent.name} />
                  <ProfileItem label="统一社会信用代码" value={ent.credit_code} mono />
                  <ProfileItem label="法定代表人" value={ent.legal_person} />
                  <ProfileItem label="注册资本" value={ent.reg_capital} />
                  <ProfileItem label="经营状态" value={ent.status || '存续'} />
                  <ProfileItem label="所属行业" value={ent.industry} />
                  <ProfileItem label="所属地区" value={ent.region} />
                  <ProfileItem label="官网域名" value={ent.website} mono />
                  <ProfileItem label="数据来源" value={SOURCE_LABELS[ent.source] || ent.source} />
                  <ProfileItem label="聚合资产数" value={String(detail?.asset_count ?? 0)} mono />
                  <ProfileItem label="标签" value={ent.tags} />
                  <ProfileItem label="更新时间" value={formatDateTime(ent.updated_at)} mono />
                  <div className="sm:col-span-2">
                    <ProfileItem label="备注" value={ent.notes} />
                  </div>
                </div>
              </TabPanel>
            </TabPanels>
          </Tabs>
        </div>
      )}
    </SidePanel>
  )
}

function ProfileItem({ label, value, mono }: { label: string; value?: string; mono?: boolean }) {
  return (
    <div>
      <div className="vl-stat-label">{label}</div>
      <div className={mono ? 'font-mono text-sm break-all' : 'text-sm break-words'}>{value || '-'}</div>
    </div>
  )
}
