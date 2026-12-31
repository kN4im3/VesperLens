import { useLayoutEffect, useState } from 'react'

/** How wide an element is, in rem: what fits depends on the sidebar, the docked assistant and zoom. */
export function useWidth<T extends HTMLElement>() {
  const [element, ref] = useState<T | null>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!element) return
    const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    setWidth(element.clientWidth / rem())
    if (!window.ResizeObserver) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width / rem()))
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return [ref, width] as const
}
