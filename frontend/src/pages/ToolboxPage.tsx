import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { Copy, Image as ImageIcon, Play, Upload, Wrench } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useEnabledProviders, type ProviderId } from '@/components/common/EngineSelector'
import type { FaviconHashResult } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export function ToolboxPage() {
  const navigate = useNavigate()
  const { providersLoaded, enabledMap } = useEnabledProviders()
  const [targetURL, setTargetURL] = useState('')
  const [favResult, setFavResult] = useState<FaviconHashResult | null>(null)

  const [certHex, setCertHex] = useState('')
  const [cidrInput, setCidrInput] = useState('')

  const urlMutation = useMutation({
    mutationFn: () => api.faviconByURL(targetURL),
    onSuccess: (res) => {
      setFavResult(res)
      toast.success('Favicon 指纹计算完成')
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const fileMutation = useMutation({
    mutationFn: api.faviconByFile,
    onSuccess: (res) => {
      setFavResult(res)
      toast.success('本地图标指纹计算完成')
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const jumpSearch = (provider: string, query: string) => {
    navigate('/', { state: { provider, query } })
  }

  const copy = (text: string) => {
    navigator.clipboard.writeText(text)
    toast.success('已复制到剪贴板')
  }

  // Convert hex cert serial to decimal string using BigInt
  let certDec = ''
  try {
    const cleanHex = certHex.replace(/[:\s-]/g, '')
    if (/^[0-9a-fA-F]+$/.test(cleanHex)) {
      certDec = BigInt('0x' + cleanHex).toString(10)
    }
  } catch {
    certDec = ''
  }

  const cleanCidr = cidrInput.trim()

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold">测绘工具箱</h1>
      </div>

      {/* Favicon Hash Calculator */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ImageIcon className="h-4 w-4 text-primary" />
            Favicon Hash 计算
          </CardTitle>
          <CardDescription>
            输入目标 URL 或上传图标文件，生成 MMH3 与 MD5 指纹及各引擎检索语句。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Input
              value={targetURL}
              onChange={(e) => setTargetURL(e.target.value)}
              placeholder="如 https://example.com 或 https://example.com/static/logo.ico"
              className="min-w-[260px] flex-1 font-mono text-xs"
            />
            <Button onClick={() => urlMutation.mutate()} disabled={urlMutation.isPending || !targetURL.trim()}>
              {urlMutation.isPending ? '抓取计算中...' : '抓取并计算'}
            </Button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border bg-background px-3 py-2 text-xs font-medium hover:bg-accent">
              <Upload className="h-3.5 w-3.5" />
              上传图标文件
              <input
                type="file"
                accept="image/*,.ico"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) fileMutation.mutate(f)
                }}
              />
            </label>
          </div>

          {favResult && (
            <div className="space-y-3 rounded-xl border bg-muted/25 p-4">
              <div className="grid gap-3 md:grid-cols-3 text-xs">
                <div className="rounded-lg border bg-background p-3">
                  <div className="text-muted-foreground">MurmurHash3 (MMH3)</div>
                  <div className="mt-1 font-mono text-base font-bold text-primary">{favResult.mmh3}</div>
                </div>
                <div className="rounded-lg border bg-background p-3 md:col-span-2">
                  <div className="text-muted-foreground">MD5 Hex</div>
                  <div className="mt-1 font-mono text-sm font-semibold break-all">{favResult.md5}</div>
                </div>
              </div>

              <div className="space-y-2">
                {[
                  { label: 'FOFA v1', provider: 'fofa' as ProviderId, query: favResult.fofa_query },
                  { label: '360 Quake v3', provider: 'quake' as ProviderId, query: favResult.quake_query },
                  { label: 'ZoomEye v2', provider: 'zoomeye' as ProviderId, query: favResult.zoomeye_query },
                ].map((row) => {
                  const isDisabled = providersLoaded && !enabledMap[row.provider]
                  return (
                    <div
                      key={row.provider}
                      className="flex items-center justify-between gap-2 rounded-lg border bg-background/80 px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="font-semibold text-muted-foreground shrink-0">{row.label}:</span>
                        {isDisabled && (
                          <Badge variant="warning" className="text-[10px] shrink-0">
                            已关闭
                          </Badge>
                        )}
                        <span className="truncate font-mono">{row.query}</span>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => copy(row.query)}>
                          <Copy className="h-3 w-3" /> 复制
                        </Button>
                        <Button
                          size="sm"
                          className="h-7 text-xs"
                          disabled={isDisabled}
                          onClick={() => jumpSearch(row.provider, row.query)}
                        >
                          <Play className="h-3 w-3" /> 一键测绘
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Other Quick Converters */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Wrench className="h-4 w-4 text-primary" />
              证书序列号转换
            </CardTitle>
            <CardDescription>十六进制转十进制</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">十六进制序列号</Label>
              <Input
                value={certHex}
                onChange={(e) => setCertHex(e.target.value)}
                placeholder="如 04:a1:b2:c3:d4:e5:f6"
                className="font-mono text-xs"
              />
            </div>
            {certDec && (
              <div className="space-y-2 rounded-lg border bg-muted/25 p-3 text-xs font-mono">
                <div className="flex items-center justify-between">
                  <span>十进制: {certDec}</span>
                  <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => copy(certDec)}>
                    <Copy className="h-3 w-3" />
                  </Button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span>FOFA: cert="{certDec}"</span>
                    {providersLoaded && !enabledMap.fofa && (
                      <Badge variant="warning" className="text-[10px]">
                        已关闭
                      </Badge>
                    )}
                  </div>
                  <Button
                    size="sm"
                    className="h-6 text-xs"
                    disabled={providersLoaded && !enabledMap.fofa}
                    onClick={() => jumpSearch('fofa', `cert="${certDec}"`)}
                  >
                    查询
                  </Button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span>Quake: cert:"{certDec}"</span>
                    {providersLoaded && !enabledMap.quake && (
                      <Badge variant="warning" className="text-[10px]">
                        已关闭
                      </Badge>
                    )}
                  </div>
                  <Button
                    size="sm"
                    className="h-6 text-xs"
                    disabled={providersLoaded && !enabledMap.quake}
                    onClick={() => jumpSearch('quake', `cert:"${certDec}"`)}
                  >
                    查询
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Wrench className="h-4 w-4 text-primary" />
              IP / CIDR 语法生成
            </CardTitle>
            <CardDescription>生成多引擎网段查询语句</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">IP 或 CIDR 网段</Label>
              <Input
                value={cidrInput}
                onChange={(e) => setCidrInput(e.target.value)}
                placeholder="如 192.168.1.0/24"
                className="font-mono text-xs"
              />
            </div>
            {cleanCidr && (
              <div className="space-y-2 rounded-lg border bg-muted/25 p-3 text-xs font-mono">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span>Quake: ip:"{cleanCidr}"</span>
                    {providersLoaded && !enabledMap.quake && (
                      <Badge variant="warning" className="text-[10px]">
                        已关闭
                      </Badge>
                    )}
                  </div>
                  <Button
                    size="sm"
                    className="h-6 text-xs"
                    disabled={providersLoaded && !enabledMap.quake}
                    onClick={() => jumpSearch('quake', `ip:"${cleanCidr}"`)}
                  >
                    查询
                  </Button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span>ZoomEye: cidr="{cleanCidr}"</span>
                    {providersLoaded && !enabledMap.zoomeye && (
                      <Badge variant="warning" className="text-[10px]">
                        已关闭
                      </Badge>
                    )}
                  </div>
                  <Button
                    size="sm"
                    className="h-6 text-xs"
                    disabled={providersLoaded && !enabledMap.zoomeye}
                    onClick={() => jumpSearch('zoomeye', `cidr="${cleanCidr}"`)}
                  >
                    查询
                  </Button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span>FOFA: ip="{cleanCidr}"</span>
                    {providersLoaded && !enabledMap.fofa && (
                      <Badge variant="warning" className="text-[10px]">
                        已关闭
                      </Badge>
                    )}
                  </div>
                  <Button
                    size="sm"
                    className="h-6 text-xs"
                    disabled={providersLoaded && !enabledMap.fofa}
                    onClick={() => jumpSearch('fofa', `ip="${cleanCidr}"`)}
                  >
                    查询
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
