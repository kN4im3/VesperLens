import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ComposedModal, ModalBody, ModalHeader } from '@carbon/react'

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
  children,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  label?: ReactNode
  wide?: boolean
  children: ReactNode
}) {
  if (typeof document === 'undefined') return null
  return createPortal(
    <ComposedModal
      open={open}
      onClose={() => {
        onClose()
        return true
      }}
      className={wide ? 'vl-side-panel vl-side-panel--wide' : 'vl-side-panel'}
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
