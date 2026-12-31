import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ComposedModal, ModalBody, ModalHeader } from '@carbon/react'
import { useReturnFocus } from '@/hooks/useReturnFocus'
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
  initialFocus,
  children,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  label?: ReactNode
  wide?: boolean
  className?: string
  /** Selector of what takes the focus on opening; the close button otherwise, whose tooltip eats the first Escape. */
  initialFocus?: string
  children: ReactNode
}) {
  useReturnFocus(open)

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
      selectorPrimaryFocus={initialFocus}
      // A dialog opened from the drawer sits outside it. Without this the drawer's focus trap pulls
      // the focus back, and a click in that dialog counts as a click outside and closes the drawer.
      selectorsFloatingMenus={['.cds--modal:not(.vl-side-panel)']}
    >
      <ModalHeader title={title as string} label={label as string} iconDescription="关闭" />
      <ModalBody hasScrollingContent aria-label="详情">
        {children}
      </ModalBody>
    </ComposedModal>,
    document.body
  )
}
