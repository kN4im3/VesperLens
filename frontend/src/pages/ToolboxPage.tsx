import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { Copy, Image as ImageIcon, Play, Upload, Wrench } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import type { FaviconHashResult } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export function ToolboxPage() {
  const navigate = useNavigate()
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
        <p className="text-sm text-muted-foreground">
          提供安全测绘高频辅助工具：Favicon 图标 Hash（MMH3 / MD5）计算、SSL 证书序列号换算与快捷语法生成。
        </p>
      </div>

      {/* Favicon Hash Calculator */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ImageIcon className="h-4 w-4 text-primary" />
            Favicon Hash 指纹计算器（同源资产检索利器）
          </CardTitle>
          <CardDescription>
            输入目标网站地址（自动补全 `/favicon.ico` 并走全局代理）或直接上传本地图标文件，同时输出 FOFA `icon_hash`（MMH3）与 Quake `favicon`（MD5）。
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
                  { label: 'FOFA v1', provider: 'fofa', query: favResult.fofa_query },
                  { label: '360 Quake v3', provider: 'quake', query: favResult.quake_query },
                  { label: 'ZoomEye v2', provider: 'zoomeye', query: favResult.zoomeye_query },
                ].map((row) => (
                  <div
                    key={row.provider}
                    className="flex items-center justify-between gap-2 rounded-lg border bg-background/80 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="mr-2 font-semibold text-muted-foreground">{row.label}:</span>
                      <span className="font-mono">{row.query}</span>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => copy(row.query)}>
                        <Copy className="h-3 w-3" /> 复制
                      </Button>
                      <Button size="sm" className="h-7 text-xs" onClick={() => jumpSearch(row.provider, row.query)}>
                        <Play className="h-3 w-3" /> 一键测绘
                      </Button>
                    </div>
                  </div>
                ))}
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
              SSL 证书序列号转换（Hex → 十进制）
            </CardTitle>
            <CardDescription>将浏览器查看的冒号分隔十六进制证书序列号转换为测绘平台语法</CardDescription>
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
                <div className="flex items-center justify-between">
                  <span>FOFA: cert="{certDec}"</span>
                  <Button size="sm" className="h-6 text-xs" onClick={() => jumpSearch('fofa', `cert="${certDec}"`)}>
                    查询
                  </Button>
                </div>
                <div className="flex items-center justify-between">
                  <span>Quake: cert:"{certDec}"</span>
                  <Button size="sm" className="h-6 text-xs" onClick={() => jumpSearch('quake', `cert:"${certDec}"`)}>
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
              IP / C 段三引擎语法生成
            </CardTitle>
            <CardDescription>输入单个 IP 或 CIDR 网段，快速生成多平台查询语句</CardDescription>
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
                <div className="flex items-center justify-between">
                  <span>Quake: ip:"{cleanCidr}"</span>
                  <Button size="sm" className="h-6 text-xs" onClick={() => jumpSearch('quake', `ip:"${cleanCidr}"`)}>
                    查询
                  </Button>
                </div>
                <div className="flex items-center justify-between">
                  <span>ZoomEye: cidr="{cleanCidr}"</span>
                  <Button size="sm" className="h-6 text-xs" onClick={() => jumpSearch('zoomeye', `cidr="${cleanCidr}"`)}>
                    查询
                  </Button>
                </div>
                <div className="flex items-center justify-between">
                  <span>FOFA: ip="{cleanCidr}"</span>
                  <Button size="sm" className="h-6 text-xs" onClick={() => jumpSearch('fofa', `ip="${cleanCidr}"`)}>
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
