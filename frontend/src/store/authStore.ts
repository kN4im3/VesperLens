import { create } from 'zustand'
import type { User } from '@/types'
import { applyThemeMode, DEFAULT_THEME_MODE, isThemeMode, type ResolvedTheme, type ThemeMode } from '@/lib/theme'

interface AuthState {
  token: string | null
  user: User | null
  themeMode: ThemeMode
  theme: ResolvedTheme // resolved effective theme
  setAuth: (token: string, user: User) => void
  setUser: (user: User) => void
  /**
   * Swap in the token issued by a successful password change, but only if the session that made the
   * request is still the active one. If the user logged out (or signed in as someone else) while the
   * request was in flight, the late response must not resurrect or overwrite that session.
   * Returns whether the new token was installed.
   */
  replaceSession: (expectedToken: string | null, token: string) => boolean
  /** The session ended on its own (expired or refused): signing in again returns to the same page. */
  logout: () => void
  /** The user chose to leave: the next sign-in starts at the workbench. */
  signOut: () => void
  signedOut: boolean
  setThemeMode: (mode: ThemeMode) => void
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

// Earlier versions stored a whole theme object under the same key; only its mode is still meaningful.
function loadInitialThemeMode(): ThemeMode {
  try {
    const raw = readWithLegacy(THEME_CONFIG_KEY, LEGACY_THEME_CONFIG_KEY)
    const mode: unknown = raw ? (JSON.parse(raw) as { mode?: unknown }).mode : undefined
    if (isThemeMode(mode)) return mode
  } catch {
    // ignore invalid storage
  }
  return DEFAULT_THEME_MODE
}

function saveThemeMode(mode: ThemeMode) {
  localStorage.setItem(THEME_CONFIG_KEY, JSON.stringify({ mode }))
  return applyThemeMode(mode)
}

const initialThemeMode = loadInitialThemeMode()
const initialResolved = applyThemeMode(initialThemeMode)

export const useAuthStore = create<AuthState>((set, get) => ({
  token: readWithLegacy(TOKEN_KEY, LEGACY_TOKEN_KEY),
  user: loadInitialUser(),
  signedOut: false,
  themeMode: initialThemeMode,
  theme: initialResolved,

  setAuth: (token, user) => {
    localStorage.setItem(TOKEN_KEY, token)
    localStorage.setItem(USER_KEY, JSON.stringify(user))
    localStorage.removeItem(LEGACY_TOKEN_KEY)
    localStorage.removeItem(LEGACY_USER_KEY)
    set({ token, user, signedOut: false })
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

  signOut: () => {
    set({ signedOut: true })
    get().logout()
  },

  setThemeMode: (mode) => set({ themeMode: mode, theme: saveThemeMode(mode) }),

  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.theme === 'dark' ? 'light' : 'dark'
      return { themeMode: next, theme: saveThemeMode(next) }
    }),
}))
