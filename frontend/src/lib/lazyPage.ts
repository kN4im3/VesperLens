import { lazy, type ComponentType } from 'react'

const RELOAD_FLAG = 'vesperlens_chunk_reload'

/**
 * React.lazy for a named export, resilient to a redeploy: a tab opened before an upgrade still
 * references chunk files that no longer exist, so the dynamic import fails. Reload once to pick up
 * the new index.html (guarded by a session flag so a genuine outage cannot cause a reload loop);
 * if it fails again the error reaches the route error boundary.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<M extends Record<string, ComponentType<any>>, K extends keyof M>(
  loader: () => Promise<M>,
  exportName: K
) {
  return lazy(async () => {
    try {
      const mod = await loader()
      sessionStorage.removeItem(RELOAD_FLAG)
      return { default: mod[exportName] }
    } catch (err) {
      if (sessionStorage.getItem(RELOAD_FLAG) !== '1') {
        sessionStorage.setItem(RELOAD_FLAG, '1')
        window.location.reload()
        // Never resolves: the page is being replaced.
        return new Promise<never>(() => undefined)
      }
      throw err
    }
  })
}
