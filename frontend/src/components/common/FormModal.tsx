import { useId, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button, ComposedModal, ModalBody, ModalFooter, ModalHeader } from '@carbon/react'
import { useReturnFocus } from '@/hooks/useReturnFocus'

/**
 * Carbon ComposedModal wrapping a real <form>, so native validation (required, minLength, ...) and
 * Enter-to-submit keep working. The content is only mounted while open.
 */
export function FormModal({
  open,
  onClose,
  title,
  description,
  onSubmit,
  submitText,
  cancelText = '取消',
  submitDisabled = false,
  danger = false,
  size = 'sm',
  className,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  description?: ReactNode
  onSubmit?: (e: FormEvent) => void
  /** Leave out for a read-only dialog with just a close button. */
  submitText?: ReactNode
  cancelText?: string
  submitDisabled?: boolean
  danger?: boolean
  size?: 'xs' | 'sm' | 'md' | 'lg'
  className?: string
  children?: ReactNode
}) {
  const formId = useId()
  useReturnFocus(open)
  if (!open) return null
  return createPortal(
    <ComposedModal
      open
      aria-label={title}
      size={size}
      className={className}
      danger={danger}
      // A stray click on the backdrop must not throw away typed input or a one-time secret.
      preventCloseOnClickOutside
      // the first field; a dialog with none starts on its cancel button, not on the close icon whose
      // tooltip would eat the first Escape
      selectorPrimaryFocus="input:not([type=hidden]), select, textarea, .cds--modal-footer .cds--btn--secondary"
      onClose={() => {
        onClose()
        return true
      }}
    >
      <ModalHeader title={title} iconDescription="关闭" />
      <ModalBody hasForm>
        {description && <div className="mb-4 text-secondary">{description}</div>}
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault()
            onSubmit?.(e)
          }}
          className="flex flex-col gap-4"
        >
          {children}
        </form>
      </ModalBody>
      <ModalFooter>
        <Button kind="secondary" type="button" onClick={onClose}>
          {cancelText}
        </Button>
        {submitText && (
          <Button kind={danger ? 'danger' : 'primary'} type="submit" form={formId} disabled={submitDisabled}>
            {submitText}
          </Button>
        )}
      </ModalFooter>
    </ComposedModal>,
    document.body
  )
}
