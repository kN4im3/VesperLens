import type { ReactNode } from 'react'
import { FormModal } from '@/components/common/FormModal'

/** Asks before something is destroyed: what, and what goes with it. */
export function ConfirmDelete({
  open,
  title,
  question,
  consequence,
  submitText = '确认删除',
  pending,
  onConfirm,
  onClose,
}: {
  open: boolean
  title: string
  question: ReactNode
  consequence: ReactNode
  submitText?: string
  pending: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <FormModal
      className="vl-assets-surface"
      open={open}
      onClose={onClose}
      title={title}
      danger
      submitText={pending ? '正在处理…' : submitText}
      submitDisabled={pending}
      onSubmit={onConfirm}
    >
      <p className="m-0 break-words">{question}</p>
      <p className="m-0 text-secondary">{consequence}</p>
    </FormModal>
  )
}
