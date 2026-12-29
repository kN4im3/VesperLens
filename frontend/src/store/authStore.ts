import { create } from 'zustand'
import type { User } from '@/types'
import {
  applyThemeConfig,
  DEFAULT_THEME_CONFIG,
  type ThemeConfig,
} from '@/lib/theme'

interface AuthState {
  token: string | null
  user: User | null
  themeConfig: ThemeConfig
  theme: 'dark' | 'light' // resolved effective theme
  setAuth: (token: string, user: User) => void
  setUser: (user: User) => void
  /**
   * Swap in the token issued by a successful password change, but only if the session that made the
   * request is still the active one. If the user logged out (or signed in as someone else) while the
   * request was in flight, the late response must not resurrect or overwrite that session.
   * Returns whether the new token was installed.
   */
  replaceSession: (expectedToken: string | null, token: string) => boolean
  logout: () => void
  setThemeConfig: (patch: Partial<ThemeConfig>) => void
  resetThemeConfig: () => void
  toggleTheme: () => void
}

const TOKEN_KEY = 'vesperlens_token'
const USER_KEY = 'vesperlens_user'
const THEME_CONFIG_KEY = 'vesperlens_theme_config'

const LEGACY_TOKEN_KEY = 'cyberlens_token'
const LEGACY_USER_KEY = 'cyberlens_user'
const LEGACY_THEME_CONFIG_KEY = 'cyberlens_theme_config'

function readWithLegacy(key: string, legacyKey: string): string | null {
  return localStorage.getItem(key) ?? localStorage.getItem(legacyKey)
}

function loadInitialUser(): User | null {
  try {
    const raw = readWithLegacy(USER_KEY, LEGACY_USER_KEY)
    return raw ? (JSON.parse(raw) as User) : null
  } catch {
    return null
  }
}

function loadInitialThemeConfig(): ThemeConfig {
  try {
    const raw = readWithLegacy(THEME_CONFIG_KEY, LEGACY_THEME_CONFIG_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ThemeConfig>
      return { ...DEFAULT_THEME_CONFIG, ...parsed }
    }
  } catch {
    // ignore invalid storage
  }
  return DEFAULT_THEME_CONFIG
}

const initialThemeConfig = loadInitialThemeConfig()
const initialResolved = applyThemeConfig(initialThemeConfig)

export const useAuthStore = create<AuthState>((set, get) => ({
  token: readWithLegacy(TOKEN_KEY, LEGACY_TOKEN_KEY),
  user: loadInitialUser(),
  themeConfig: initialThemeConfig,
  theme: initialResolved,

  setAuth: (token, user) => {
    localStorage.setItem(TOKEN_KEY, token)
    localStorage.setItem(USER_KEY, JSON.stringify(user))
    localStorage.removeItem(LEGACY_TOKEN_KEY)
    localStorage.removeItem(LEGACY_USER_KEY)
    set({ token, user })
  },

  setUser: (user) => {
    localStorage.setItem(USER_KEY, JSON.stringify(user))
    localStorage.removeItem(LEGACY_USER_KEY)
    set({ user })
  },

  replaceSession: (expectedToken, token) => {
    const { token: current, user } = get()
    if (!current || current !== expectedToken || !user) return false
    const next: User = { ...user, must_change_password: false }
    localStorage.setItem(TOKEN_KEY, token)
    localStorage.setItem(USER_KEY, JSON.stringify(next))
    localStorage.removeItem(LEGACY_TOKEN_KEY)
    localStorage.removeItem(LEGACY_USER_KEY)
    set({ token, user: next })
    return true
  },

  logout: () => {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(USER_KEY)
    localStorage.removeItem(LEGACY_TOKEN_KEY)
    localStorage.removeItem(LEGACY_USER_KEY)
    set({ token: null, user: null })
  },

  setThemeConfig: (patch) =>
    set((state) => {
      const next: ThemeConfig = { ...state.themeConfig, ...patch }
      localStorage.setItem(THEME_CONFIG_KEY, JSON.stringify(next))
      const resolved = applyThemeConfig(next)
      return { themeConfig: next, theme: resolved }
    }),

  resetThemeConfig: () =>
    set(() => {
      localStorage.setItem(THEME_CONFIG_KEY, JSON.stringify(DEFAULT_THEME_CONFIG))
      const resolved = applyThemeConfig(DEFAULT_THEME_CONFIG)
      return { themeConfig: DEFAULT_THEME_CONFIG, theme: resolved }
    }),

  toggleTheme: () =>
    set((state) => {
      const nextMode = state.theme === 'dark' ? 'light' : 'dark'
      const next: ThemeConfig = { ...state.themeConfig, mode: nextMode }
      localStorage.setItem(THEME_CONFIG_KEY, JSON.stringify(next))
      const resolved = applyThemeConfig(next)
      return { themeConfig: next, theme: resolved }
    }),
}))
