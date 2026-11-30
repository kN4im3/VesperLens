import { Copy, ExternalLink, Globe, Server, Shield, Terminal } from 'lucide-react'
import { toast } from 'sonner'
import type { Asset } from '@/types'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

interface AssetDetailSheetProps {
  asset: Asset | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function AssetDetailSheet({ asset, open, onOpenChange }: AssetDetailSheetProps) {
  if (!asset) return null

  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text)
    toast.success(`已复制 ${label}`)
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <div className="flex flex-wrap items-center gap-2 pr-8">
            <SheetTitle className="font-mono text-base">
              {asset.ip}:{asset.port}
            </SheetTitle>
            {asset.sources.map((src) => (
              <Badge
                key={src}
                variant={src === 'quake' ? 'quake' : src === 'fofa' ? 'fofa' : 'zoomeye'}
              >
                {src === 'quake' ? '360 Quake' : src === 'fofa' ? 'FOFA' : 'ZoomEye'}
              </Badge>
            ))}
            {asset.status_code > 0 && (
              <Badge variant={asset.status_code < 400 ? 'success' : 'warning'}>
                HTTP {asset.status_code}
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
            {asset.title && <span className="font-medium text-foreground">{asset.title}</span>}
            {asset.url && (
              <a
                href={asset.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                {asset.url}
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => copyText(`${asset.ip}:${asset.port}`, 'IP:Port')}
            >
              <Copy className="h-3 w-3" /> 复制地址
            </Button>
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-auto p-4 sm:p-6">
          <Tabs defaultValue="overview">
            <TabsList className="w-full justify-start overflow-x-auto">
              <TabsTrigger value="overview">资产概览</TabsTrigger>
              <TabsTrigger value="banner">Banner / Header</TabsTrigger>
              <TabsTrigger value="ssl">SSL 证书</TabsTrigger>
              <TabsTrigger value="raw">原始 JSON</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="space-y-5">
              <div className="grid grid-cols-1 gap-3 rounded-lg border bg-muted/20 p-4 text-sm sm:grid-cols-2">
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
                <InfoItem label="测绘更新时间" value={asset.updated_at || '-'} mono />
              </div>

              {asset.components && asset.components.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold uppercase text-muted-foreground">
                    <Server className="h-3.5 w-3.5" /> 识别组件与指纹 ({asset.components.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {asset.components.map((comp) => (
                      <Badge key={comp} variant="secondary">
                        {comp}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </TabsContent>

            <TabsContent value="banner" className="space-y-4">
              {asset.headers && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                      <Globe className="h-3.5 w-3.5" /> HTTP 响应头
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 text-xs"
                      onClick={() => copyText(asset.headers, 'HTTP Headers')}
                    >
                      <Copy className="h-3 w-3" /> 复制
                    </Button>
                  </div>
                  <pre className="max-h-60 overflow-auto rounded-lg border bg-background/80 p-3 font-mono text-xs whitespace-pre-wrap break-all">
                    {asset.headers}
                  </pre>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                    <Terminal className="h-3.5 w-3.5" /> 服务 Banner / 响应内容
                  </span>
                  {asset.banner && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 text-xs"
                      onClick={() => copyText(asset.banner, 'Banner')}
                    >
                      <Copy className="h-3 w-3" /> 复制
                    </Button>
                  )}
                </div>
                <pre className="max-h-96 overflow-auto rounded-lg border bg-background/80 p-3 font-mono text-xs whitespace-pre-wrap break-all">
                  {asset.banner || '无 Banner 数据'}
                </pre>
              </div>
            </TabsContent>

            <TabsContent value="ssl" className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <Shield className="h-3.5 w-3.5" /> SSL / TLS 证书信息
                </span>
                {asset.ssl && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 text-xs"
                    onClick={() => copyText(asset.ssl, 'SSL 信息')}
                  >
                    <Copy className="h-3 w-3" /> 复制
                  </Button>
                )}
              </div>
              <pre className="max-h-[520px] overflow-auto rounded-lg border bg-background/80 p-3 font-mono text-xs whitespace-pre-wrap break-all">
                {asset.ssl || '该资产未采集到 SSL/TLS 证书信息'}
              </pre>
            </TabsContent>

            <TabsContent value="raw" className="space-y-2">
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => copyText(JSON.stringify(asset.raw_data ?? asset, null, 2), '原始 JSON')}
                >
                  <Copy className="h-3 w-3" /> 复制 JSON
                </Button>
              </div>
              <pre className="max-h-[520px] overflow-auto rounded-lg border bg-background/80 p-3 font-mono text-xs whitespace-pre-wrap break-all">
                {JSON.stringify(asset.raw_data ?? asset, null, 2)}
              </pre>
            </TabsContent>
          </Tabs>
        </div>
      </SheetContent>
    </Sheet>
  )
}

function InfoItem({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="space-y-0.5">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={mono ? 'font-mono text-xs break-all' : 'text-xs break-all font-medium'}>
        {value}
      </div>
    </div>
  )
}
