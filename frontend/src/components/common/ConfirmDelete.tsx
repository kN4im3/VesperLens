import { useEffect, useRef, type ReactNode } from 'react'
import { FormModal } from '@/components/common/FormModal'

/** Asks before something is destroyed: what, and what goes with it. */
export function ConfirmDelete({
  open,
  title,
  question,
  consequence,
  submitText = '确认删除',
  className = 'vl-assets-surface',
  pending,
  onConfirm,
  onClose,
}: {
  open: boolean
  title: string
  question: ReactNode
  consequence: ReactNode
  submitText?: string
  /** The page's surface class: dialogs are portalled to <body>. */
  className?: string
  pending: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  // the button is only disabled from the next render on: a fast second click would send it twice
  const sent = useRef(false)
  useEffect(() => {
    if (!pending) sent.current = false
  }, [open, pending])

  return (
    <FormModal
      className={className}
      open={open}
      onClose={onClose}
      title={title}
      danger
      submitText={pending ? '正在处理…' : submitText}
      submitDisabled={pending}
      onSubmit={() => {
        if (sent.current) return
        sent.current = true
        onConfirm()
      }}
    >
      <p className="m-0 break-words">{question}</p>
      <p className="m-0 text-secondary">{consequence}</p>
    </FormModal>
  )
}
