import { Component, Suspense, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

function PageFallback() {
  return (
    <div className="flex h-64 items-center justify-center text-muted-foreground" role="status" aria-live="polite">
      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      <span className="text-sm">页面加载中...</span>
    </div>
  )
}

interface BoundaryState {
  error: Error | null
}

/** Catches render errors and failed page-chunk loads so one broken page doesn't blank the whole app shell. */
class ErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="mx-auto mt-16 max-w-md rounded-xl border bg-card p-6 text-center">
        <h2 className="text-base font-semibold">页面加载失败</h2>
        <p className="mt-2 text-xs text-muted-foreground">
          可能是网络中断，或平台刚刚完成升级。请刷新页面重试；如果问题持续，请联系管理员。
        </p>
        <Button className="mt-4" size="sm" onClick={() => window.location.reload()}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新页面
        </Button>
      </div>
    )
  }
}

/**
 * Wraps the routed page: shows a spinner while a lazily loaded page downloads (the sidebar and header
 * stay put) and an error card if it fails. Keyed by pathname so navigating away clears an error.
 */
export function RouteBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <ErrorBoundary key={pathname}>
      <Suspense fallback={<PageFallback />}>{children}</Suspense>
    </ErrorBoundary>
  )
}
