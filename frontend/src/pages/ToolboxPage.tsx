import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { Button, FileUploaderButton, Tag, TextInput } from '@carbon/react'
import { Copy, PlayFilledAlt } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { useEnabledProviders, type ProviderId } from '@/components/common/EngineSelector'
import { PageHeader } from '@/components/common/PageHeader'
import type { FaviconHashResult } from '@/types'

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

  const off = (id: ProviderId) => providersLoaded && !enabledMap[id]

  // A generated query with its "run it" button.
  const queryRow = (provider: ProviderId, label: string, query: string, withCopy = false) => (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 text-secondary">{label}</span>
        {off(provider) && <Tag type="warm-gray" size="sm">已关闭</Tag>}
        <span className="break-all font-mono">{query}</span>
      </div>
      <div className="flex shrink-0">
        {withCopy && (
          <Button kind="ghost" size="sm" renderIcon={Copy} onClick={() => copy(query)}>
            复制
          </Button>
        )}
        <Button
          kind="ghost"
          size="sm"
          renderIcon={PlayFilledAlt}
          disabled={off(provider)}
          onClick={() => jumpSearch(provider, query)}
        >
          一键测绘
        </Button>
      </div>
    </div>
  )

  return (
    <div className="vl-page">
      <PageHeader title="测绘工具箱" />

      <section className="vl-panel">
        <div className="vl-panel-header">
          <div>
            <h2 className="vl-heading">Favicon Hash 计算</h2>
            <p className="m-0 mt-1 text-xs text-secondary">
              输入目标 URL 或上传图标文件，生成 MMH3 与 MD5 指纹及各引擎检索语句。
            </p>
          </div>
        </div>
        <div className="vl-panel-body flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[260px] flex-1">
              <TextInput
                id="favicon-url"
                labelText="目标地址"
                value={targetURL}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTargetURL(e.target.value)}
                placeholder="如 https://example.com 或 https://example.com/static/logo.ico"
              />
            </div>
            <Button size="md" onClick={() => urlMutation.mutate()} disabled={urlMutation.isPending || !targetURL.trim()}>
              {urlMutation.isPending ? '抓取计算中...' : '抓取并计算'}
            </Button>
            <FileUploaderButton
              labelText="上传图标文件"
              buttonKind="tertiary"
              size="md"
              accept={['image/*', '.ico']}
              disableLabelChanges
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const f = e.target.files?.[0]
                if (f) fileMutation.mutate(f)
                e.target.value = ''
              }}
            />
          </div>

          {favResult && (
            <div className="flex flex-col gap-4">
              <dl className="m-0 grid gap-4 md:grid-cols-3">
                <div>
                  <dt className="vl-stat-label">MurmurHash3 (MMH3)</dt>
                  <dd className="vl-heading m-0 font-mono">{favResult.mmh3}</dd>
                </div>
                <div className="md:col-span-2">
                  <dt className="vl-stat-label">MD5 Hex</dt>
                  <dd className="vl-heading m-0 break-all font-mono">{favResult.md5}</dd>
                </div>
              </dl>
              <div className="flex flex-col gap-2 text-xs">
                {queryRow('fofa', 'FOFA v1', favResult.fofa_query, true)}
                {queryRow('quake', '360 Quake v3', favResult.quake_query, true)}
                {queryRow('zoomeye', 'ZoomEye v2', favResult.zoomeye_query, true)}
              </div>
            </div>
          )}
        </div>
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section className="vl-panel">
          <div className="vl-panel-header">
            <div>
              <h2 className="vl-heading">证书序列号转换</h2>
              <p className="m-0 mt-1 text-xs text-secondary">十六进制转十进制</p>
            </div>
          </div>
          <div className="vl-panel-body flex flex-col gap-4">
            <TextInput
              id="cert-hex"
              labelText="十六进制序列号"
              value={certHex}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCertHex(e.target.value)}
              placeholder="如 04:a1:b2:c3:d4:e5:f6"
              className="font-mono"
            />
            {certDec && (
              <div className="flex flex-col gap-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="break-all font-mono">十进制: {certDec}</span>
                  <Button
                    kind="ghost"
                    size="sm"
                    hasIconOnly
                    renderIcon={Copy}
                    iconDescription="复制十进制序列号"
                    onClick={() => copy(certDec)}
                  />
                </div>
                {queryRow('fofa', 'FOFA', `cert="${certDec}"`)}
                {queryRow('quake', 'Quake', `cert:"${certDec}"`)}
              </div>
            )}
          </div>
        </section>

        <section className="vl-panel">
          <div className="vl-panel-header">
            <div>
              <h2 className="vl-heading">IP / CIDR 语法生成</h2>
              <p className="m-0 mt-1 text-xs text-secondary">生成多引擎网段查询语句</p>
            </div>
          </div>
          <div className="vl-panel-body flex flex-col gap-4">
            <TextInput
              id="cidr"
              labelText="IP 或 CIDR 网段"
              value={cidrInput}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCidrInput(e.target.value)}
              placeholder="如 192.168.1.0/24"
              className="font-mono"
            />
            {cleanCidr && (
              <div className="flex flex-col gap-2 text-xs">
                {queryRow('quake', 'Quake', `ip:"${cleanCidr}"`)}
                {queryRow('zoomeye', 'ZoomEye', `cidr="${cleanCidr}"`)}
                {queryRow('fofa', 'FOFA', `ip="${cleanCidr}"`)}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
