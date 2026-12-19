import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Building2,
  GitFork,
  Network,
  Radar,
  ArrowUpRight,
  ArrowDownRight,
  Link2,
  Unlink,
  Globe,
} from 'lucide-react'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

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
  registry_api: '工商接口',
}

export interface EnterpriseDetailSheetProps {
  enterpriseId: number | null
  open: boolean
  canWrite?: boolean
  onOpenChange: (open: boolean) => void
  onSelectEnterprise: (id: number) => void
  onSetGraphRoot: (id: number) => void
  onDiscover: (id: number, name: string) => void
  onAddRelation: (targetId: number, direction: 'child' | 'parent') => void
  onDeleteRelation: (relId: number) => void
}

export function EnterpriseDetailSheet({
  enterpriseId,
  open,
  canWrite,
  onOpenChange,
  onSelectEnterprise,
  onSetGraphRoot,
  onDiscover,
  onAddRelation,
  onDeleteRelation,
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

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex flex-col">
        <SheetHeader>
          <div className="flex flex-wrap items-center gap-2 pr-8">
            <Building2 className="h-4 w-4 text-primary" />
            <SheetTitle className="text-base leading-snug">
              {ent?.name ?? (isLoading ? '加载中...' : '企业详情')}
            </SheetTitle>
            {ent?.status && (
              <Badge variant="outline" className="text-[10px]">
                {ent.status}
              </Badge>
            )}
          </div>

          {ent && (
            <div className="space-y-2 pt-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {ent.credit_code && <span className="font-mono">{ent.credit_code}</span>}
                <span>
                  上游控股 <strong className="text-foreground">{parents.length}</strong> · 下游子/关联{' '}
                  <strong className="text-foreground">{children.length}</strong> · ICP{' '}
                  <strong className="text-foreground">{icps.length}</strong> · 资产{' '}
                  <strong className="text-foreground">{detail?.asset_count ?? 0}</strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => {
                    onSetGraphRoot(ent.id)
                    onOpenChange(false)
                  }}
                >
                  <GitFork className="h-3.5 w-3.5" /> 设为图谱中心
                </Button>
                {canWrite && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs text-primary"
                    onClick={() => onDiscover(ent.id, ent.name)}
                  >
                    <Radar className="h-3.5 w-3.5" /> 发现线索
                  </Button>
                )}
                <Button
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => navigate(`/enterprise-agg?enterpriseId=${ent.id}`)}
                >
                  <Network className="h-3.5 w-3.5" /> 聚合测绘
                </Button>
              </div>
            </div>
          )}
        </SheetHeader>

        <div className="flex-1 overflow-auto p-4 sm:p-6">
          {isLoading ? (
            <div className="py-12 text-center text-sm text-muted-foreground">正在加载企业详情...</div>
          ) : error || !ent ? (
            <div className="py-12 text-center text-sm text-destructive">
              {error instanceof Error ? error.message : '无法加载企业详情'}
            </div>
          ) : (
            <Tabs defaultValue="relations">
              <TabsList className="w-full justify-start">
                <TabsTrigger value="relations">
                  股权与关联 ({parents.length + children.length})
                </TabsTrigger>
                <TabsTrigger value="icp">ICP 备案 ({icps.length})</TabsTrigger>
                <TabsTrigger value="profile">企业档案</TabsTrigger>
              </TabsList>

              <TabsContent value="relations" className="mt-4 space-y-5">
                {/* Upstream holding companies / shareholders */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
                      <ArrowUpRight className="h-3.5 w-3.5" />
                      上级控股公司 / 股东 ({parents.length})
                    </div>
                    {canWrite && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => onAddRelation(ent.id, 'parent')}
                      >
                        <Link2 className="h-3 w-3" /> 添加上级控股
                      </Button>
                    )}
                  </div>

                  {parents.length === 0 ? (
                    <div className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                      暂无上级控股公司 / 股东记录
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {parents.map((r) => (
                        <div
                          key={r.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <button
                              type="button"
                              onClick={() => onSelectEnterprise(r.parent_id)}
                              className="truncate text-left font-medium text-foreground hover:text-primary cursor-pointer"
                            >
                              {r.parent_name || `企业 #${r.parent_id}`}
                            </button>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <Badge variant="secondary" className="text-[10px]">
                                {REL_LABELS[r.relation_type] || r.relation_type}
                                {r.holding_ratio > 0 ? ` ${r.holding_ratio}%` : ''}
                              </Badge>
                              {r.invest_amount && <span>出资 {r.invest_amount}</span>}
                              {r.notes && <span className="truncate">{r.notes}</span>}
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[11px] text-primary"
                              onClick={() => {
                                onSetGraphRoot(r.parent_id)
                                onOpenChange(false)
                              }}
                            >
                              设为中心
                            </Button>
                            {canWrite && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                title="解除该关联"
                                onClick={() => onDeleteRelation(r.id)}
                              >
                                <Unlink className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Downstream subsidiaries / investments / affiliates */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-600 dark:text-sky-400">
                      <ArrowDownRight className="h-3.5 w-3.5" />
                      下级子公司 / 对外投资 / 关联企业 ({children.length})
                    </div>
                    {canWrite && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => onAddRelation(ent.id, 'child')}
                      >
                        <Link2 className="h-3 w-3" /> 添加下级子公司
                      </Button>
                    )}
                  </div>

                  {children.length === 0 ? (
                    <div className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                      暂无下级子公司或对外投资记录
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {children.map((r) => (
                        <div
                          key={r.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <button
                              type="button"
                              onClick={() => onSelectEnterprise(r.child_id)}
                              className="truncate text-left font-medium text-foreground hover:text-primary cursor-pointer"
                            >
                              {r.child_name || `企业 #${r.child_id}`}
                            </button>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <Badge variant="secondary" className="text-[10px]">
                                {REL_LABELS[r.relation_type] || r.relation_type}
                                {r.holding_ratio > 0 ? ` ${r.holding_ratio}%` : ''}
                              </Badge>
                              {r.invest_amount && <span>出资 {r.invest_amount}</span>}
                              {r.notes && <span className="truncate">{r.notes}</span>}
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[11px] text-primary"
                              onClick={() => {
                                onSetGraphRoot(r.child_id)
                                onOpenChange(false)
                              }}
                            >
                              设为中心
                            </Button>
                            {canWrite && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                title="解除该关联"
                                onClick={() => onDeleteRelation(r.id)}
                              >
                                <Unlink className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="icp" className="mt-4 space-y-2">
                {icps.length === 0 ? (
                  <div className="rounded-lg border border-dashed py-10 text-center text-xs text-muted-foreground">
                    暂无关联的 ICP 备案记录，可点击上方「发现线索」反查备案信息
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {icps.map((r) => (
                      <div
                        key={r.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <Globe className="h-3.5 w-3.5 text-primary" />
                            <span className="font-mono font-semibold text-primary">{r.domain}</span>
                            <Badge variant="secondary" className="text-[10px]">
                              {SOURCE_LABELS[r.source] || r.source}
                            </Badge>
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {r.service_license || r.main_license || '-'}
                            {r.site_name ? ` · ${r.site_name}` : ''}
                            {r.audit_time ? ` · ${r.audit_time}` : ''}
                          </div>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-primary"
                          onClick={() =>
                            navigate('/', {
                              state: {
                                query: JSON.stringify({ domain: r.domain }),
                                provider: 'quake,zoomeye,fofa',
                              },
                            })
                          }
                        >
                          <Radar className="h-3.5 w-3.5" /> 测绘
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="profile" className="mt-4">
                <div className="grid grid-cols-1 gap-3 rounded-lg border bg-muted/20 p-4 text-xs sm:grid-cols-2">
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
              </TabsContent>
            </Tabs>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function ProfileItem({ label, value, mono }: { label: string; value?: string; mono?: boolean }) {
  return (
    <div className="space-y-0.5">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={mono ? 'font-mono text-foreground break-all' : 'text-foreground break-words'}>
        {value || '-'}
      </div>
    </div>
  )
}
