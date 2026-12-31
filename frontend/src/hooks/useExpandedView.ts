import { useEffect, useRef } from 'react'

/**
 * A part of the page blown up to fill the window, using the page itself rather than the Fullscreen
 * API: iPhone Safari lacks that, and in real fullscreen the dialogs (portalled to <body>) would not
 * show. While open, Escape leaves it, Tab stays inside, and the page behind does not scroll.
 */
export function useExpandedView(expanded: boolean, onClose: () => void) {
  const ref = useRef<HTMLElement>(null)
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    if (!expanded) return
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const onKey = (e: KeyboardEvent) => {
      // a drawer or dialog on top has the keyboard first
      if (document.querySelector('.cds--modal.is-visible')) return
      if (e.key === 'Escape') {
        e.preventDefault()
        close.current()
        ref.current?.querySelector<HTMLElement>('.vl-graph-expand')?.focus()
      }
      if (e.key !== 'Tab' || !ref.current) return
      const stops = [...ref.current.querySelectorAll<HTMLElement>('button, select, input, a[href], [tabindex="0"]')].filter(
        (el) => !el.matches(':disabled') && el.getClientRects().length > 0
      )
      const edge = e.shiftKey ? stops[0] : stops[stops.length - 1]
      if (document.activeElement === edge || !ref.current.contains(document.activeElement)) {
        e.preventDefault()
        ;(e.shiftKey ? stops[stops.length - 1] : stops[0])?.focus()
      }
    }
    // capture, so a tooltip on the focused button does not swallow the first Escape
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.body.style.overflow = overflow
    }
  }, [expanded])

  return ref
}
