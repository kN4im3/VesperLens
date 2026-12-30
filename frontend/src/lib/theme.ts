/**
 * The UI uses IBM Carbon's stock themes: "white" for light and "g100" for dark. Carbon applies a theme
 * to everything inside an element carrying its zone class, so switching theme is a class on <html>.
 */
export type ThemeMode = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

export const DEFAULT_THEME_MODE: ThemeMode = 'dark'

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system'
}

export function resolveThemeMode(mode: ThemeMode): ResolvedTheme {
  if (mode !== 'system') return mode
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return 'dark'
}

export function applyThemeMode(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveThemeMode(mode)
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    root.classList.toggle('cds--g100', resolved === 'dark')
    root.classList.toggle('cds--white', resolved === 'light')
  }
  return resolved
}
