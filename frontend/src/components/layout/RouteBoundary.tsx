import { Component, Suspense, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { Button, InlineLoading, InlineNotification } from '@carbon/react'
import { Renew } from '@carbon/icons-react'

function PageFallback() {
  return (
    <div className="flex h-64 items-center justify-center" role="status" aria-live="polite">
      <InlineLoading description="页面加载中..." className="w-auto" />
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
      <div className="flex max-w-2xl flex-col items-start gap-4">
        <InlineNotification
          kind="error"
          lowContrast
          hideCloseButton
          title="页面加载失败"
          subtitle="可能是网络中断，或平台刚刚完成升级。请刷新页面重试；如果问题持续，请联系管理员。"
        />
        <Button size="md" renderIcon={Renew} onClick={() => window.location.reload()}>
          刷新页面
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

/** The same guard for a page the shell keeps mounted: it must not be remounted when the path changes. */
export function KeptPageBoundary({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary>
      <Suspense fallback={<PageFallback />}>{children}</Suspense>
    </ErrorBoundary>
  )
}
