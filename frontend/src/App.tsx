import { useEffect, useRef } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api, ApiError } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'
import { useUiStore } from '@/store/uiStore'
import { Toaster } from '@/lib/toast'
import { AppLayout } from '@/components/layout/AppLayout'
import { ForcePasswordChange } from '@/components/ForcePasswordChange'
import { LoginPage } from '@/pages/LoginPage'
import { lazyPage } from '@/lib/lazyPage'

// Route-level code splitting: each page is downloaded the first time it is visited.
// The query workspace ("/") and the assistant panel are loaded by the shell, which keeps them mounted.
const DashboardPage = lazyPage(() => import('@/pages/DashboardPage'), 'DashboardPage')
const TargetsPage = lazyPage(() => import('@/pages/TargetsPage'), 'TargetsPage')
const IcpLibraryPage = lazyPage(() => import('@/pages/IcpLibraryPage'), 'IcpLibraryPage')
const AssetsPage = lazyPage(() => import('@/pages/AssetsPage'), 'AssetsPage')
const RecordsPage = lazyPage(() => import('@/pages/RecordsPage'), 'RecordsPage')
const SettingsPage = lazyPage(() => import('@/pages/SettingsPage'), 'SettingsPage')

/** Addresses of the previous layout, kept working for bookmarks and links in old messages. */
const MOVED: Record<string, string> = {
  batch: '/?mode=batch',
  toolbox: '/?tools=1',
  projects: '/assets',
  monitors: '/assets/monitors',
  history: '/records/history',
  credits: '/records/credits',
  enterprises: '/targets',
  icp: '/targets/icp',
  providers: '/settings/providers',
  llm: '/settings/llm',
  users: '/settings/users',
  'api-tokens': '/settings/tokens',
}

/** The assistant is a panel now: open it over the search page. */
function OpenAssistant() {
  const openAi = useUiStore((s) => s.openAi)
  const prompt = (useLocation().state as { prompt?: string } | null)?.prompt
  useEffect(() => openAi(prompt), [openAi, prompt])
  return <Navigate to="/" replace />
}

function OldAggregate() {
  const id = new URLSearchParams(useLocation().search).get('enterpriseId')
  return <Navigate to={id ? `/targets?id=${id}&aggregate=1` : '/targets'} replace />
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { token, user, signedOut } = useAuthStore()
  const location = useLocation()
  // Opening the site itself lands on the workbench. "/" reached from inside the app (it then has its
  // own history key) is the mapping page, and so are links into it that carry a query or an anchor.
  if (location.key === 'default' && location.pathname === '/' && !location.search && !location.hash) {
    return <Navigate to="/dashboard" replace />
  }
  if (!token) {
    return <Navigate to="/login" replace state={signedOut ? null : { from: location }} />
  }
  if (user?.must_change_password) {
    return <ForcePasswordChange />
  }
  return <>{children}</>
}

function SessionHydrator() {
  const { token, setUser, logout, themeMode, setThemeMode } = useAuthStore()
  const prevTokenRef = useRef<string | null>(token)

  useEffect(() => {
    if (prevTokenRef.current !== token) {
      prevTokenRef.current = token
      queryClient.clear()
    }
    if (!token) return
    const requestedWith = token
    api
      .me()
      .then((u) => {
        // Ignore a slow response that belongs to a session that has since been replaced.
        if (useAuthStore.getState().token === requestedWith) setUser(u)
      })
      .catch((err: unknown) => {
        // Only end the session when the server actually refused it (expired / revoked token, disabled
        // account). A network failure - an offline moment, or the request being aborted because the
        // page is reloading - says nothing about the session and must not log the user out.
        const refused = err instanceof ApiError && (err.status === 401 || err.status === 403)
        if (refused && useAuthStore.getState().token === requestedWith) logout()
      })
  }, [token, setUser, logout])

  useEffect(() => {
    if (themeMode !== 'system' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setThemeMode('system')
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [themeMode, setThemeMode])

  return null
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionHydrator />
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={null} />
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="targets" element={<TargetsPage />} />
            <Route path="targets/icp" element={<IcpLibraryPage />} />
            <Route path="assets/:view?" element={<AssetsPage />} />
            <Route path="records/:tab?" element={<RecordsPage />} />
            <Route path="settings/:section?" element={<SettingsPage />} />
            <Route path="ai" element={<OpenAssistant />} />
            <Route path="enterprise-agg" element={<OldAggregate />} />
            {Object.entries(MOVED).map(([path, to]) => (
              <Route key={path} path={path} element={<Navigate to={to} replace />} />
            ))}
          </Route>
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
      <Toaster />
    </QueryClientProvider>
  )
}
