import type { ReactNode } from 'react'
import { Button, InlineLoading } from '@carbon/react'
import { WarningAlt } from '@carbon/icons-react'
import { EmptyState } from '@/components/common/EmptyState'
import { cn } from '@/lib/utils'

export function Loading({ children = '正在加载…', panel = false }: { children?: string; panel?: boolean }) {
  return (
    <div className={cn('vl-state', panel && 'vl-state--panel')}>
      <InlineLoading description={children} />
    </div>
  )
}

/** A request that failed must not read as "there is nothing here". */
export function LoadFailed({
  title,
  error,
  retry,
  panel = false,
}: {
  title: string
  error: unknown
  retry: () => unknown
  panel?: boolean
}) {
  return (
    <EmptyState
      icon={WarningAlt}
      title={title}
      panel={panel}
      action={
        <Button kind="tertiary" size="sm" onClick={() => void retry()}>
          重试
        </Button>
      }
    >
      {error instanceof Error ? error.message : undefined}
    </EmptyState>
  )
}

/** A list while it loads, when it could not be read, when it has nothing, and with its rows. */
export function QueryBody<T>({
  query,
  failed,
  empty,
  children,
}: {
  query: { data?: T[]; error: unknown; refetch: () => unknown }
  failed: string
  empty: ReactNode
  children: (rows: T[]) => ReactNode
}) {
  // rows already read stay on the page when a later refresh fails
  if (!query.data) {
    return query.error ? <LoadFailed title={failed} error={query.error} retry={query.refetch} /> : <Loading />
  }
  return <>{query.data.length ? children(query.data) : empty}</>
}

/** After a row is deleted its own button is gone: leave the focus on the list it was in. */
export function focusList(id: string) {
  setTimeout(() => document.getElementById(id)?.focus(), 50)
}
