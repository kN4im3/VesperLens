import type { ReactNode } from 'react'
import { Button, Tag } from '@carbon/react'
import { Edit } from '@carbon/icons-react'
import { SidePanel } from '@/components/common/SidePanel'
import { StatusField } from '@/components/assets/status'
import { formatDateTime } from '@/lib/utils'
import type { ProjectAsset } from '@/types'

export const tagsOf = (asset: ProjectAsset) =>
  (asset.tags || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)

function Facts({ title, facts }: { title: string; facts: [string, ReactNode][] }) {
  return (
    <section>
      <h3 className="vl-heading mb-2">{title}</h3>
      <dl className="vl-facts">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="vl-stat-label">{label}</dt>
            <dd className="m-0 break-words">{value || '—'}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** Everything the ledger holds about one asset; nothing is asked of the server that the row lacks. */
export function AssetDetail({
  asset,
  editable,
  pending,
  onStatus,
  onEdit,
  onClose,
}: {
  asset: ProjectAsset | null
  editable: boolean
  pending: boolean
  onStatus: (status: string) => void
  onEdit: () => void
  onClose: () => void
}) {
  return (
    <SidePanel
      open={Boolean(asset)}
      onClose={onClose}
      title={asset ? `${asset.ip}:${asset.port}` : ''}
      label="资产详情"
      className="vl-assets-surface"
      initialFocus="[data-autofocus]"
    >
      {asset && (
        <div data-autofocus tabIndex={-1} className="flex flex-col gap-6 break-words outline-none">
          <section>
            <h3 className="vl-heading mb-2">处置状态</h3>
            <StatusField asset={asset} id="detail-status" editable={editable} pending={pending} onChange={onStatus} />
          </section>
          <Facts
            title="基本信息"
            facts={[
              [
                '访问地址',
                asset.url && (
                  <a className="cds--link break-all" href={asset.url} target="_blank" rel="noreferrer">
                    {asset.url}
                  </a>
                ),
              ],
              ['域名', asset.domain && <span className="break-all font-mono">{asset.domain}</span>],
              ['国家 / 地区', asset.country],
              ['城市', asset.city],
              ['数据来源', asset.sources],
              ['添加人', asset.added_by],
              ['加入时间', formatDateTime(asset.created_at)],
              ['更新时间', formatDateTime(asset.updated_at)],
            ]}
          />
          <Facts
            title="服务信息"
            facts={[
              ['网站标题', asset.title],
              ['服务', asset.service],
              ['产品', asset.product],
            ]}
          />
          <section>
            <h3 className="vl-heading mb-2">标签与备注</h3>
            <div className="flex flex-wrap gap-1">
              {tagsOf(asset).length
                ? tagsOf(asset).map((t, i) => (
                    <Tag key={`${t}-${i}`} type="gray" size="sm">
                      {t}
                    </Tag>
                  ))
                : '—'}
            </div>
            <p className="m-0 mt-2 whitespace-pre-wrap break-words">{asset.notes || '暂无备注'}</p>
            {editable && (
              <Button className="mt-4" kind="tertiary" size="md" renderIcon={Edit} onClick={onEdit}>
                编辑标签与备注
              </Button>
            )}
          </section>
        </div>
      )}
    </SidePanel>
  )
}
