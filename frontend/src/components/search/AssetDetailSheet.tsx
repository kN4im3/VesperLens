import type { ReactNode } from 'react'
import { Button, CodeSnippet, Link, Tab, TabList, TabPanel, TabPanels, Tabs, Tag } from '@carbon/react'
import { Copy } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { formatDateTime } from '@/lib/utils'
import type { Asset } from '@/types'
import { ProviderTag } from '@/components/common/ProviderTag'
import { SidePanel } from '@/components/common/SidePanel'

interface AssetDetailSheetProps {
  asset: Asset | null
  open: boolean
  onOpenChange: (open: boolean) => void
  className?: string
}

export function AssetDetailSheet({ asset, open, onOpenChange, className }: AssetDetailSheetProps) {
  if (!asset) return null

  return (
    <SidePanel
      open={open}
      onClose={() => onOpenChange(false)}
      title={`${asset.ip}:${asset.port}`}
      label="资产详情"
      className={className}
    >
      <AssetDetail asset={asset} />
    </SidePanel>
  )
}

/** Everything known about one asset. `actions` sit next to the copy button. */
export function AssetDetail({ asset, actions }: { asset: Asset; actions?: ReactNode }) {
  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text)
    toast.success(`已复制 ${label}`)
  }
  const rawJSON = JSON.stringify(asset.raw_data ?? asset, null, 2)

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {asset.sources.map((src) => (
          <ProviderTag key={src} provider={src} />
        ))}
        {asset.status_code > 0 && (
          <Tag type={asset.status_code < 400 ? 'green' : 'warm-gray'} size="sm">
            HTTP {asset.status_code}
          </Tag>
        )}
      </div>
      {asset.title && <div className="break-words">{asset.title}</div>}
      {asset.url && (
        <Link href={asset.url} target="_blank" rel="noreferrer" className="break-all">
          {asset.url}
        </Link>
      )}
      <div className="flex flex-wrap gap-2">
        <Button kind="ghost" size="sm" renderIcon={Copy} onClick={() => copyText(`${asset.ip}:${asset.port}`, 'IP:Port')}>
          复制地址
        </Button>
        {actions}
      </div>

      <Tabs key={asset.id}>
        <TabList aria-label="资产详情">
          <Tab>概要</Tab>
          <Tab>响应头</Tab>
          <Tab>证书</Tab>
          <Tab>原始 JSON</Tab>
        </TabList>
        <TabPanels>
          <TabPanel className="!px-0">
            <dl className="vl-facts">
              <InfoItem label="IP 地址" value={asset.ip} mono />
              <InfoItem label="端口 / 传输层" value={`${asset.port} / ${asset.transport || 'tcp'}`} mono />
              <InfoItem label="域名 / Host" value={asset.domain || asset.host || '-'} mono />
              <InfoItem label="服务 / 协议" value={asset.service || asset.protocol || '-'} />
              <InfoItem label="主要产品" value={[asset.product, asset.version].filter(Boolean).join(' ') || '-'} />
              <InfoItem label="操作系统" value={asset.os || '-'} />
              <InfoItem
                label="地理位置"
                value={[asset.country, asset.province, asset.city].filter(Boolean).join(' / ') || '-'}
              />
              <InfoItem label="运营商 (ISP)" value={asset.isp || '-'} />
              <InfoItem label="ASN" value={asset.asn ? `AS${asset.asn.replace(/^AS/i, '')}` : '-'} mono />
              <InfoItem label="归属组织 (Org)" value={asset.org || '-'} />
              <InfoItem label="ICP 备案" value={asset.icp || '-'} />
              <InfoItem label="测绘更新时间" value={asset.updated_at ? formatDateTime(asset.updated_at) : '-'} />
            </dl>

            {asset.components && asset.components.length > 0 && (
              <div className="mt-6">
                <div className="vl-stat-label mb-2">识别组件与指纹 ({asset.components.length})</div>
                <div className="flex flex-wrap gap-1">
                  {asset.components.map((comp) => (
                    <Tag key={comp} type="gray" size="sm">
                      {comp}
                    </Tag>
                  ))}
                </div>
              </div>
            )}
          </TabPanel>

          <TabPanel className="!px-0">
            <div className="flex flex-col gap-4">
              {asset.headers && <Block label="HTTP 响应头" text={asset.headers} />}
              <Block label="服务 Banner / 响应内容" text={asset.banner} empty="无 Banner 数据" />
            </div>
          </TabPanel>

          <TabPanel className="!px-0">
            <Block label="SSL / TLS 证书信息" text={asset.ssl} empty="该资产未采集到 SSL/TLS 证书信息" />
          </TabPanel>

          <TabPanel className="!px-0">
            <Block label="原始 JSON" text={rawJSON} />
          </TabPanel>
        </TabPanels>
      </Tabs>
    </div>
  )
}

/** A captured text blob (banner, headers, certificate): remote content, rendered as plain text only. */
function Block({ label, text, empty }: { label: string; text?: string; empty?: string }) {
  if (!text) return <div className="text-secondary">{empty}</div>
  return (
    <div>
      <div className="vl-stat-label mb-2">{label}</div>
      <CodeSnippet
        type="multi"
        wrapText
        maxCollapsedNumberOfRows={20}
        feedback="已复制"
        copyButtonDescription={`复制${label}`}
        showMoreText="展开全部"
        showLessText="收起"
      >
        {text}
      </CodeSnippet>
    </div>
  )
}

function InfoItem({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="vl-stat-label">{label}</dt>
      <dd className={mono ? 'm-0 break-all font-mono' : 'm-0 break-all'}>{value}</dd>
    </div>
  )
}
