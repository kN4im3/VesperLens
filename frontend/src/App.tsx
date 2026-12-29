import { useEffect, useRef } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { api } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'
import { AppLayout } from '@/components/layout/AppLayout'
import { ForcePasswordChange } from '@/components/ForcePasswordChange'
import { LoginPage } from '@/pages/LoginPage'
import { DashboardPage } from '@/pages/DashboardPage'
import { SearchPage } from '@/pages/SearchPage'
import { BatchSearchPage } from '@/pages/BatchSearchPage'
import { ProjectsPage } from '@/pages/ProjectsPage'
import { MonitorsPage } from '@/pages/MonitorsPage'
import { ToolboxPage } from '@/pages/ToolboxPage'
import { HistoryPage } from '@/pages/HistoryPage'
import { CreditsPage } from '@/pages/CreditsPage'
import { EnterprisesPage } from '@/pages/EnterprisesPage'
import { ICPPage } from '@/pages/ICPPage'
import { EnterpriseAggregatePage } from '@/pages/EnterpriseAggregatePage'
import { ProvidersPage } from '@/pages/ProvidersPage'
import { LLMProvidersPage } from '@/pages/LLMProvidersPage'
import { AIAssistantPage } from '@/pages/AIAssistantPage'
import { UsersPage } from '@/pages/UsersPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { APITokensPage } from '@/pages/APITokensPage'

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
      .catch(() => {
        if (useAuthStore.getState().token === requestedWith) logout()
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
