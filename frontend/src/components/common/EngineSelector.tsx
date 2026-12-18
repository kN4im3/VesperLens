import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

export type ProviderId = 'quake' | 'zoomeye' | 'fofa'

export const ENGINE_META: {
  id: ProviderId
  label: string
  short: string
  dotClass: string
}[] = [
  { id: 'quake', label: '360 Quake v3', short: 'Quake', dotClass: 'bg-cyan-400' },
  { id: 'zoomeye', label: 'ZoomEye v2', short: 'ZoomEye', dotClass: 'bg-violet-400' },
  { id: 'fofa', label: 'FOFA v1', short: 'FOFA', dotClass: 'bg-indigo-400' },
]

export const ALL_PROVIDER_IDS: ProviderId[] = ENGINE_META.map((e) => e.id)

export function useEnabledProviders() {
  const { data: providers, isLoading } = useQuery({
    queryKey: ['providers'],
    queryFn: api.listProviders,
    staleTime: 30_000,
  })

  const enabledMap = useMemo<Record<ProviderId, boolean>>(() => {
    const map: Record<ProviderId, boolean> = {
      quake: true,
      zoomeye: true,
      fofa: true,
    }
    if (providers) {
      for (const p of providers) {
        if (p.name === 'quake' || p.name === 'zoomeye' || p.name === 'fofa') {
          map[p.name] = p.enabled
        }
      }
    }
    return map
  }, [providers])

  const enabledIds = useMemo<ProviderId[]>(() => {
    if (!providers) return ALL_PROVIDER_IDS
    return ALL_PROVIDER_IDS.filter((id) => enabledMap[id])
  }, [providers, enabledMap])

  const providersLoaded = Boolean(providers) && !isLoading
  const anyEnabled = providers ? enabledIds.length > 0 : true

  return {
    providers,
    providersLoaded,
    enabledMap,
    enabledIds,
    anyEnabled,
  }
}

export function useSyncedEngineSelection(defaultIds?: ProviderId[]) {
  const { providers, providersLoaded, enabledMap, enabledIds, anyEnabled } = useEnabledProviders()
  const [selected, setSelected] = useState<ProviderId[]>(defaultIds ?? ALL_PROVIDER_IDS)
  const initializedRef = useRef(false)

  useEffect(() => {
    if (!providersLoaded) return
    if (!initializedRef.current) {
      initializedRef.current = true
      if (defaultIds && defaultIds.length > 0) {
        const valid = defaultIds.filter((id) => enabledMap[id])
        setSelected(valid.length > 0 ? valid : enabledIds)
      } else {
        setSelected(enabledIds)
      }
      return
    }
    setSelected((prev) => {
      const next = prev.filter((id) => enabledMap[id])
      if (next.length === 0 && enabledIds.length > 0) {
        return enabledIds
      }
      if (next.length === prev.length && next.every((v, i) => v === prev[i])) {
        return prev
      }
      return next
    })
  }, [providersLoaded, enabledMap, enabledIds, defaultIds])

  const toggle = (id: ProviderId) => {
    if (providersLoaded && !enabledMap[id]) return
    setSelected((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) {
          toast.error('至少保留 1 个已启用的测绘引擎')
          return prev
        }
        return prev.filter((item) => item !== id)
      }
      return [...prev, id]
    })
  }

  const selectAllEnabled = () => {
    setSelected(enabledIds)
  }

  return {
    selected,
    setSelected,
    toggle,
    selectAllEnabled,
    providers,
    providersLoaded,
    enabledMap,
    enabledIds,
    anyEnabled,
  }
}

interface EngineSelectorProps {
  selected: ProviderId[]
  onToggle: (id: ProviderId) => void
  onSelectAll?: () => void
  enabledMap: Record<ProviderId, boolean>
  providersLoaded: boolean
  compact?: boolean
  showSelectAll?: boolean
}

export function EngineSelector({
  selected,
  onToggle,
  onSelectAll,
  enabledMap,
  providersLoaded,
  compact = false,
  showSelectAll = false,
}: EngineSelectorProps) {
  const enabledIds = ALL_PROVIDER_IDS.filter((id) => !providersLoaded || enabledMap[id])

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {ENGINE_META.map((p) => {
        const disabled = providersLoaded && !enabledMap[p.id]
        const checked = !disabled && selected.includes(p.id)
        const text = compact ? p.short : p.label

        if (disabled) {
          return (
            <button
              key={p.id}
              type="button"
              disabled
              title="该引擎已在「测绘引擎」中关闭，暂不参与查询"
              className={cn(
                'flex items-center gap-1.5 rounded-md border border-amber-500/45 bg-amber-500/12 text-xs font-medium text-amber-700 dark:text-amber-300 cursor-not-allowed',
                compact ? 'px-2 py-1' : 'px-2.5 py-1.5'
              )}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              <span>{text}</span>
              <span className="rounded bg-amber-500/20 px-1 py-0 text-[10px] leading-4">已关闭</span>
            </button>
          )
        }

        return (
          <button
            key={p.id}
            type="button"
            onClick={() => onToggle(p.id)}
            className={cn(
              'flex items-center gap-1.5 rounded-md border text-xs font-medium transition-colors cursor-pointer',
              compact ? 'px-2 py-1' : 'px-2.5 py-1.5',
              checked
                ? 'border-primary/60 bg-primary/10 text-foreground'
                : 'border-border bg-background text-muted-foreground hover:text-foreground'
            )}
          >
            <span
              className={cn(
                'flex h-3.5 w-3.5 items-center justify-center rounded border text-[10px]',
                checked ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40'
              )}
            >
              {checked && <Check className="h-2.5 w-2.5" />}
            </span>
            <span className={cn('h-1.5 w-1.5 rounded-full', p.dotClass)} />
            <span>{text}</span>
          </button>
        )
      })}

      {showSelectAll && onSelectAll && enabledIds.length > 1 && selected.length < enabledIds.length && (
        <button
          type="button"
          onClick={onSelectAll}
          className="rounded-md px-2 py-1 text-xs text-primary hover:bg-primary/10 cursor-pointer"
        >
          全选
        </button>
      )}
    </div>
  )
}
