import type { ComponentType, ReactNode } from 'react'

/** A state in a row: shape and colour, and always the words. */
export function Status({
  tone,
  icon: Icon,
  children,
}: {
  tone: 'info' | 'success' | 'error' | 'muted'
  icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>
  children: ReactNode
}) {
  return (
    <span className={`vl-status vl-status--${tone}`}>
      <Icon size={16} aria-hidden />
      <span>{children}</span>
    </span>
  )
}
