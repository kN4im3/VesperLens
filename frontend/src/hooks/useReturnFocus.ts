import { useLayoutEffect } from 'react'

/**
 * Hands the focus back to whatever opened a drawer or dialog once it closes. A layout effect runs
 * before the dialog takes the focus.
 */
export function useReturnFocus(open: boolean) {
  useLayoutEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    // if the opener was the row that just got deleted, stay inside the drawer it was in
    const around = opener?.closest('[role="dialog"]')
    return () => {
      setTimeout(() => {
        if (opener?.isConnected) opener.focus()
        else if (around?.isConnected) around.querySelector<HTMLElement>('.cds--modal-close')?.focus()
      })
    }
  }, [open])
}
