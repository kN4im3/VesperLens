import { useEffect, useRef } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'
import { AppLayout } from '@/components/layout/AppLayout'
import { ForcePasswordChange } from '@/components/ForcePasswordChange'
import { LoginPage } from '@/pages/LoginPage'
import { lazyPage } from '@/lib/lazyPage'

// Route-level code splitting: each page is downloaded the first time it is visited.
const DashboardPage = lazyPage(() => import('@/pages/DashboardPage'), 'DashboardPage')
const SearchPage = lazyPage(() => import('@/pages/SearchPage'), 'SearchPage')
const BatchSearchPage = lazyPage(() => import('@/pages/BatchSearchPage'), 'BatchSearchPage')
const ProjectsPage = lazyPage(() => import('@/pages/ProjectsPage'), 'ProjectsPage')
const MonitorsPage = lazyPage(() => import('@/pages/MonitorsPage'), 'MonitorsPage')
const ToolboxPage = lazyPage(() => import('@/pages/ToolboxPage'), 'ToolboxPage')
const HistoryPage = lazyPage(() => import('@/pages/HistoryPage'), 'HistoryPage')
const CreditsPage = lazyPage(() => import('@/pages/CreditsPage'), 'CreditsPage')
const EnterprisesPage = lazyPage(() => import('@/pages/EnterprisesPage'), 'EnterprisesPage')
const ICPPage = lazyPage(() => import('@/pages/ICPPage'), 'ICPPage')
const EnterpriseAggregatePage = lazyPage(() => import('@/pages/EnterpriseAggregatePage'), 'EnterpriseAggregatePage')
const ProvidersPage = lazyPage(() => import('@/pages/ProvidersPage'), 'ProvidersPage')
const LLMProvidersPage = lazyPage(() => import('@/pages/LLMProvidersPage'), 'LLMProvidersPage')
const AIAssistantPage = lazyPage(() => import('@/pages/AIAssistantPage'), 'AIAssistantPage')
const UsersPage = lazyPage(() => import('@/pages/UsersPage'), 'UsersPage')
const SettingsPage = lazyPage(() => import('@/pages/SettingsPage'), 'SettingsPage')
const APITokensPage = lazyPage(() => import('@/pages/APITokensPage'), 'APITokensPage')

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

function ProtectedRoute({
  children,
  adminOnly = false,
}: {
  children: React.ReactNode
  adminOnly?: boolean
}) {
  const { token, user } = useAuthStore()
  if (!token) {
    return <Navigate to="/login" replace />
  }
  if (user?.must_change_password) {
    return <ForcePasswordChange />
  }
  if (adminOnly && user?.role !== 'admin') {
    return <Navigate to="/" replace />
  }
  return <>{children}</>
}

function SessionHydrator() {
  const { token, setUser, logout, themeConfig, setThemeConfig } = useAuthStore()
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
    if (themeConfig.mode !== 'system' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setThemeConfig({ mode: 'system' })
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [themeConfig.mode, setThemeConfig])

  return null
}

export default function App() {
  const theme = useAuthStore((s) => s.theme)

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
            <Route index element={<SearchPage />} />
            <Route path="ai" element={<AIAssistantPage />} />
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="batch" element={<BatchSearchPage />} />
            <Route path="projects" element={<ProjectsPage />} />
            <Route path="monitors" element={<MonitorsPage />} />
            <Route path="toolbox" element={<ToolboxPage />} />
            <Route path="history" element={<HistoryPage />} />
            <Route path="credits" element={<CreditsPage />} />
            <Route path="enterprises" element={<EnterprisesPage />} />
            <Route path="icp" element={<ICPPage />} />
            <Route path="enterprise-agg" element={<EnterpriseAggregatePage />} />
            <Route path="providers" element={<ProvidersPage />} />
            <Route path="llm" element={<LLMProvidersPage />} />
            <Route
              path="users"
              element={
                <ProtectedRoute adminOnly>
                  <UsersPage />
                </ProtectedRoute>
              }
            />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="api-tokens" element={<APITokensPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      <Toaster richColors position="top-right" theme={theme} />
    </QueryClientProvider>
  )
}
