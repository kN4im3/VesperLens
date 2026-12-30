import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Checkbox } from '@carbon/react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'

export type ProviderId = 'quake' | 'zoomeye' | 'fofa'

export const ENGINE_META: {
  id: ProviderId
  label: string
  short: string
}[] = [
  { id: 'quake', label: '360 Quake v3', short: 'Quake' },
  { id: 'zoomeye', label: 'ZoomEye v2', short: 'ZoomEye' },
  { id: 'fofa', label: 'FOFA v1', short: 'FOFA' },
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
  /** Remaining credits per engine, shown next to its name. */
  credits?: Partial<Record<ProviderId, string>>
}

export function EngineSelector({
  selected,
  onToggle,
  onSelectAll,
  enabledMap,
  providersLoaded,
  compact = false,
  showSelectAll = false,
  credits,
}: EngineSelectorProps) {
  const enabledIds = ALL_PROVIDER_IDS.filter((id) => !providersLoaded || enabledMap[id])
  const uid = useId()

  return (
    <div role="group" aria-label="测绘引擎" className="vl-engines flex flex-wrap items-center gap-x-4 gap-y-2">
      {ENGINE_META.map((p) => {
        const disabled = providersLoaded && !enabledMap[p.id]
        const name = compact ? p.short : p.label
        const text = credits?.[p.id] ? `${name} · ${credits[p.id]}` : name
        return (
          <Checkbox
            key={p.id}
            id={`${uid}-${p.id}`}
            labelText={disabled ? `${text}（已关闭）` : text}
            title={disabled ? '该引擎已在「测绘引擎」中关闭，暂不参与查询' : undefined}
            disabled={disabled}
            checked={!disabled && selected.includes(p.id)}
            onChange={() => onToggle(p.id)}
          />
        )
      })}

      {showSelectAll && onSelectAll && enabledIds.length > 1 && selected.length < enabledIds.length && (
        <Button kind="ghost" size="sm" onClick={onSelectAll}>
          全选
        </Button>
      )}
    </div>
  )
}
