import { ToastNotification } from '@carbon/react'
import { create } from 'zustand'

/** Minimal toast queue rendered with Carbon's ToastNotification. */
type Kind = 'success' | 'error' | 'info' | 'warning'

interface ToastItem {
  id: number
  kind: Kind
  message: string
}

const useToasts = create<{ items: ToastItem[] }>(() => ({ items: [] }))
let nextId = 1

const dismiss = (id: number) => useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) }))

function push(kind: Kind, message: string) {
  const id = nextId++
  // Keep the newest few: a burst of failures must not cover the page.
  useToasts.setState((s) => ({ items: [...s.items, { id, kind, message }].slice(-4) }))
}

export const toast = {
  success: (message: string) => push('success', message),
  error: (message: string) => push('error', message),
  info: (message: string) => push('info', message),
  warning: (message: string) => push('warning', message),
}

const TITLES: Record<Kind, string> = { success: '成功', error: '出错了', info: '提示', warning: '注意' }

export function Toaster() {
  const items = useToasts((s) => s.items)
  return (
    <div className="vl-toasts" aria-live="polite">
      {items.map((t) => (
        <ToastNotification
          key={t.id}
          kind={t.kind}
          title={TITLES[t.kind]}
          subtitle={t.message}
          timeout={t.kind === 'error' ? 8000 : 4000}
          onClose={() => {
            dismiss(t.id)
            return false
          }}
          lowContrast
          statusIconDescription={TITLES[t.kind]}
          aria-label="关闭提示"
        />
      ))}
    </div>
  )
}
