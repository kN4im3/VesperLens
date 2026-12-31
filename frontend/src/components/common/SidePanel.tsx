import { useLayoutEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ComposedModal, ModalBody, ModalHeader } from '@carbon/react'
import { cn } from '@/lib/utils'

/**
 * A right-hand detail drawer. Built on Carbon's ComposedModal so focus trapping, Escape and the overlay
 * behave like every other dialog in the app.
 */
export function SidePanel({
  open,
  onClose,
  title,
  label,
  wide = false,
  className,
  children,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  label?: ReactNode
  wide?: boolean
  className?: string
  children: ReactNode
}) {
  // Hand the focus back to whatever opened the drawer. A layout effect runs before the dialog takes it.
  useLayoutEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    return () => {
      setTimeout(() => opener?.isConnected && opener.focus())
    }
  }, [open])

  if (typeof document === 'undefined') return null
  return createPortal(
    <ComposedModal
      open={open}
      onClose={() => {
        onClose()
        return true
      }}
      className={cn('vl-side-panel', wide && 'vl-side-panel--wide', className)}
      size="lg"
    >
      <ModalHeader title={title as string} label={label as string} iconDescription="关闭" />
      <ModalBody hasScrollingContent aria-label="详情">
        {children}
      </ModalBody>
    </ComposedModal>,
    document.body
  )
}
