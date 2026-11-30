import { useEffect, useState } from 'react'
import { Wand2 } from 'lucide-react'
import { api } from '@/lib/api'
import type { StructuredQuery } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

interface QueryBuilderModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onApply: (structured: StructuredQuery, previews: Record<string, string>) => void
}

const emptyForm: StructuredQuery = {
  ip: '',
  domain: '',
  port: '',
  title: '',
  service: '',
  component: '',
  country: '',
  city: '',
  asn: '',
  org: '',
}

export function QueryBuilderModal({ open, onOpenChange, onApply }: QueryBuilderModalProps) {
  const [form, setForm] = useState<StructuredQuery>(emptyForm)
  const [previews, setPreviews] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => {
      api
        .translateQuery(form)
        .then(setPreviews)
        .catch(() => {})
    }, 200)
    return () => clearTimeout(timer)
  }, [form, open])

  const updateField = (k: keyof StructuredQuery, v: string) => {
    setForm((prev) => ({ ...prev, [k]: v }))
  }

  const handleApply = () => {
    onApply(form, previews)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wand2 className="h-4 w-4 text-primary" />
            统一测绘语法构建器
          </DialogTitle>
          <DialogDescription>
            填写通用资产筛选条件，系统将自动翻译为 360 Quake v3、ZoomEye v2 与 FOFA v1 对应语法。
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="IP / CIDR" placeholder="如 1.1.1.1 或 10.0.0.0/24" value={form.ip || ''} onChange={(v) => updateField('ip', v)} />
          <Field label="域名 (Domain)" placeholder="如 example.com" value={form.domain || ''} onChange={(v) => updateField('domain', v)} />
          <Field label="端口 (Port)" placeholder="如 443" value={form.port || ''} onChange={(v) => updateField('port', v)} />
          <Field label="网站标题 (Title)" placeholder="如 后台管理" value={form.title || ''} onChange={(v) => updateField('title', v)} />
          <Field label="服务协议 (Service)" placeholder="如 http, ssh, redis" value={form.service || ''} onChange={(v) => updateField('service', v)} />
          <Field label="组件指纹 (App)" placeholder="如 Nginx, SpringBoot" value={form.component || ''} onChange={(v) => updateField('component', v)} />
          <Field label="国家 / 代码" placeholder="如 CN 或 中国" value={form.country || ''} onChange={(v) => updateField('country', v)} />
          <Field label="城市 (City)" placeholder="如 北京 或 Beijing" value={form.city || ''} onChange={(v) => updateField('city', v)} />
          <Field label="ASN" placeholder="如 4134" value={form.asn || ''} onChange={(v) => updateField('asn', v)} />
          <Field label="归属组织 (Org)" placeholder="如 Alibaba" value={form.org || ''} onChange={(v) => updateField('org', v)} />
        </div>

        <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-xs">
          <div className="font-semibold text-muted-foreground">实时语法翻译预览</div>
          <div className="space-y-1 font-mono">
            <div>
              <span className="text-cyan-400">Quake v3: </span>
              <span>{previews.quake || '（请输入至少一个筛选字段）'}</span>
            </div>
            <div>
              <span className="text-violet-400">ZoomEye v2: </span>
              <span>{previews.zoomeye || '（请输入至少一个筛选字段）'}</span>
            </div>
            <div>
              <span className="text-amber-400">FOFA v1: </span>
              <span>{previews.fofa || '（请输入至少一个筛选字段）'}</span>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setForm(emptyForm)}>
            清空条件
          </Button>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={handleApply} disabled={!previews.quake && !previews.zoomeye && !previews.fofa}>
            应用并执行查询
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Field({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string
  placeholder: string
  value: string
  onChange: (v: string) => void
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-8 text-xs font-mono"
      />
    </div>
  )
}
