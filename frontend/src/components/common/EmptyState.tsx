import type { ComponentType, ReactNode } from 'react'

/** Where content would be: an outline icon, what this is, and what to do about it. */
export function EmptyState({
  icon: Icon,
  title,
  panel = false,
  children,
}: {
  icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>
  title: string
  /** stands on its own surface, in place of a whole section */
  panel?: boolean
  children?: ReactNode
}) {
  return (
    <div className={panel ? 'vl-state vl-state--panel' : 'vl-state'}>
      <Icon size={32} aria-hidden />
      <p className="vl-heading">{title}</p>
      {children && <p className="vl-support">{children}</p>}
    </div>
  )
}
