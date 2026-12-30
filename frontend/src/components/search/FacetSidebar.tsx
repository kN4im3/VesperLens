import type { FacetBucket, Facets } from '@/types'
import { cn } from '@/lib/utils'

interface FacetSidebarProps {
  facets?: Facets
  className?: string
  onSelectFacet: (field: 'country' | 'port' | 'service' | 'component', value: string) => void
}

export function FacetSidebar({ facets, className, onSelectFacet }: FacetSidebarProps) {
  const sections: {
    title: string
    field: 'country' | 'port' | 'service' | 'component'
    buckets?: FacetBucket[]
  }[] = [
    { title: '国家 / 地区', field: 'country', buckets: facets?.countries },
    { title: '开放端口', field: 'port', buckets: facets?.ports },
    { title: '服务协议', field: 'service', buckets: facets?.services },
    { title: '组件 / 产品', field: 'component', buckets: facets?.products },
  ]

  const hasAny = sections.some((s) => s.buckets && s.buckets.length > 0)
  if (!hasAny) return null

  return (
    <div className={cn('flex w-60 shrink-0 flex-col gap-2', className)}>
      {sections.map((sec) => {
        if (!sec.buckets || sec.buckets.length === 0) return null
        const max = Math.max(...sec.buckets.map((b) => b.count), 1)
        return (
          <section key={sec.field} className="vl-panel vl-panel-body">
            <h3 className="vl-stat-label m-0 mb-2">{sec.title}</h3>
            {sec.buckets.slice(0, 8).map((bucket) => (
              <button
                key={bucket.key}
                type="button"
                onClick={() => onSelectFacet(sec.field, bucket.key)}
                className="vl-facet"
                title={`点击追加筛选: ${bucket.key}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono">{bucket.key}</span>
                  <span className="shrink-0 tabular-nums text-secondary">{bucket.count.toLocaleString()}</span>
                </span>
                <span
                  className="vl-facet-bar"
                  style={{ width: `${Math.max(8, Math.round((bucket.count / max) * 100))}%` }}
                />
              </button>
            ))}
          </section>
        )
      })}
    </div>
  )
}
