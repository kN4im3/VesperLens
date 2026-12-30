import type { ReactNode } from 'react'

export function PageHeader({
  title,
  description,
  children,
}: {
  title: ReactNode
  description?: ReactNode
  /** Page-level actions, shown on the right. */
  children?: ReactNode
}) {
  return (
    <header className="vl-page-header">
      <div className="min-w-0">
        <h1 className="vl-title">{title}</h1>
        {description && <p className="vl-description">{description}</p>}
      </div>
      {children && <div className="vl-actions">{children}</div>}
    </header>
  )
}
