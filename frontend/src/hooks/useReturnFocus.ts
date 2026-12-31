import { useLayoutEffect } from 'react'

/**
 * Hands the focus back to whatever opened a drawer or dialog once it closes. A layout effect runs
 * before the dialog takes the focus.
 */
export function useReturnFocus(open: boolean) {
  useLayoutEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    return () => {
      setTimeout(() => opener?.isConnected && opener.focus())
    }
  }, [open])
}
