import { Globe2, Hash, Layers, Cpu } from 'lucide-react'
import type { FacetBucket, Facets } from '@/types'
import { cn } from '@/lib/utils'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

interface FacetSidebarProps {
  facets?: Facets
  className?: string
  onSelectFacet: (field: 'country' | 'port' | 'service' | 'component', value: string) => void
}

export function FacetSidebar({ facets, className, onSelectFacet }: FacetSidebarProps) {
  const sections: {
    title: string
    field: 'country' | 'port' | 'service' | 'component'
    icon: typeof Globe2
    buckets?: FacetBucket[]
  }[] = [
    { title: '国家 / 地区', field: 'country', icon: Globe2, buckets: facets?.countries },
    { title: '开放端口', field: 'port', icon: Hash, buckets: facets?.ports },
    { title: '服务协议', field: 'service', icon: Layers, buckets: facets?.services },
    { title: '组件 / 产品', field: 'component', icon: Cpu, buckets: facets?.products },
  ]

  const hasAny = sections.some((s) => s.buckets && s.buckets.length > 0)
  if (!hasAny) return null

  return (
    <div className={cn('w-64 shrink-0 space-y-3', className)}>
      {sections.map((sec) => {
        if (!sec.buckets || sec.buckets.length === 0) return null
        const Icon = sec.icon
        const max = Math.max(...sec.buckets.map((b) => b.count), 1)
        return (
          <Card key={sec.field} className="overflow-hidden">
            <CardHeader className="px-3.5 py-2.5">
              <CardTitle className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                <Icon className="h-3.5 w-3.5 text-primary" />
                {sec.title}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 px-3.5 pb-3 pt-0">
              {sec.buckets.slice(0, 8).map((bucket) => {
                const pct = Math.max(8, Math.round((bucket.count / max) * 100))
                return (
                  <button
                    key={bucket.key}
                    type="button"
                    onClick={() => onSelectFacet(sec.field, bucket.key)}
                    className="group block w-full text-left cursor-pointer"
                    title={`点击追加筛选: ${bucket.key}`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="truncate font-mono text-foreground/90 group-hover:text-primary">
                        {bucket.key}
                      </span>
                      <span className="ml-2 shrink-0 text-xs tabular-nums text-muted-foreground">
                        {bucket.count.toLocaleString()}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary/70 transition-[width,background-color] duration-150 group-hover:bg-primary"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </button>
                )
              })}
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}
