export type ThemeMode = 'light' | 'dark' | 'system'
export type SurfaceTone = 'zinc' | 'slate' | 'neutral' | 'stone'

export interface ThemeConfig {
  mode: ThemeMode
  preset: string // preset id or 'custom'
  customPrimary: string // #rrggbb
  surface: SurfaceTone
  radius: string // e.g. '0.5rem'
}

export interface ColorPreset {
  id: string
  name: string
  desc: string
  light: string // hex primary for light mode
  dark: string // hex primary for dark mode
}

export const COLOR_PRESETS: ColorPreset[] = [
  { id: 'indigo', name: '靛蓝经典', desc: '现代专业中台', light: '#4f46e5', dark: '#6366f1' },
  { id: 'blue', name: '海蔚蓝', desc: '清爽科技感', light: '#2563eb', dark: '#3b82f6' },
  { id: 'teal', name: '深海青', desc: '冷静测绘风', light: '#0d9488', dark: '#14b8a6' },
  { id: 'emerald', name: '翡翠绿', desc: '安全终端风', light: '#059669', dark: '#10b981' },
  { id: 'violet', name: '星云紫', desc: '暗夜灵感色', light: '#7c3aed', dark: '#8b5cf6' },
  { id: 'rose', name: '绯红警戒', desc: '红队攻防风', light: '#e11d48', dark: '#f43f5e' },
  { id: 'amber', name: '琥珀黑金', desc: '高级暖金调', light: '#d97706', dark: '#f59e0b' },
  { id: 'monochrome', name: '极简石墨', desc: '高对比黑白', light: '#18181b', dark: '#f4f4f5' },
]

export const SURFACE_TONES: { id: SurfaceTone; name: string; swatchLight: string; swatchDark: string }[] = [
  { id: 'zinc', name: '深炭灰 (Zinc)', swatchLight: '#f4f4f5', swatchDark: '#09090b' },
  { id: 'neutral', name: '纯净灰 (Neutral)', swatchLight: '#f5f5f5', swatchDark: '#0a0a0a' },
  { id: 'slate', name: '冷石板 (Slate)', swatchLight: '#f1f5f9', swatchDark: '#0b1120' },
  { id: 'stone', name: '暖岩灰 (Stone)', swatchLight: '#f5f5f4', swatchDark: '#0c0a09' },
]

export const RADIUS_OPTIONS = [
  { value: '0rem', label: '直角' },
  { value: '0.375rem', label: '紧凑' },
  { value: '0.625rem', label: '标准' },
  { value: '0.9rem', label: '圆润' },
]

export const DEFAULT_THEME_CONFIG: ThemeConfig = {
  mode: 'dark',
  preset: 'indigo',
  customPrimary: '#6366f1',
  surface: 'zinc',
  radius: '0.625rem',
}

const SURFACE_PALETTES: Record<SurfaceTone, { light: Record<string, string>; dark: Record<string, string> }> = {
  zinc: {
    light: {
      '--background': '#fafafa',
      '--foreground': '#09090b',
      '--card': '#ffffff',
      '--card-foreground': '#09090b',
      '--popover': '#ffffff',
      '--popover-foreground': '#09090b',
      '--secondary': '#f4f4f5',
      '--secondary-foreground': '#18181b',
      '--muted': '#f4f4f5',
      '--muted-foreground': '#71717a',
      '--accent': '#f4f4f5',
      '--accent-foreground': '#18181b',
      '--border': '#e4e4e7',
      '--input': '#e4e4e7',
    },
    dark: {
      '--background': '#09090b',
      '--foreground': '#fafafa',
      '--card': '#111114',
      '--card-foreground': '#fafafa',
      '--popover': '#111114',
      '--popover-foreground': '#fafafa',
      '--secondary': '#1e1e24',
      '--secondary-foreground': '#fafafa',
      '--muted': '#1a1a20',
      '--muted-foreground': '#a1a1aa',
      '--accent': '#23232b',
      '--accent-foreground': '#fafafa',
      '--border': '#27272f',
      '--input': '#27272f',
    },
  },
  neutral: {
    light: {
      '--background': '#fafafa',
      '--foreground': '#0a0a0a',
      '--card': '#ffffff',
      '--card-foreground': '#0a0a0a',
      '--popover': '#ffffff',
      '--popover-foreground': '#0a0a0a',
      '--secondary': '#f5f5f5',
      '--secondary-foreground': '#171717',
      '--muted': '#f5f5f5',
      '--muted-foreground': '#737373',
      '--accent': '#f5f5f5',
      '--accent-foreground': '#171717',
      '--border': '#e5e5e5',
      '--input': '#e5e5e5',
    },
    dark: {
      '--background': '#0a0a0a',
      '--foreground': '#fafafa',
      '--card': '#121212',
      '--card-foreground': '#fafafa',
      '--popover': '#121212',
      '--popover-foreground': '#fafafa',
      '--secondary': '#1f1f1f',
      '--secondary-foreground': '#fafafa',
      '--muted': '#1c1c1c',
      '--muted-foreground': '#a3a3a3',
      '--accent': '#262626',
      '--accent-foreground': '#fafafa',
      '--border': '#292929',
      '--input': '#292929',
    },
  },
  slate: {
    light: {
      '--background': '#f8fafc',
      '--foreground': '#0f172a',
      '--card': '#ffffff',
      '--card-foreground': '#0f172a',
      '--popover': '#ffffff',
      '--popover-foreground': '#0f172a',
      '--secondary': '#f1f5f9',
      '--secondary-foreground': '#1e293b',
      '--muted': '#f1f5f9',
      '--muted-foreground': '#64748b',
      '--accent': '#e2e8f0',
      '--accent-foreground': '#0f172a',
      '--border': '#e2e8f0',
      '--input': '#cbd5e1',
    },
    dark: {
      '--background': '#0b1120',
      '--foreground': '#f8fafc',
      '--card': '#111a2e',
      '--card-foreground': '#f8fafc',
      '--popover': '#111a2e',
      '--popover-foreground': '#f8fafc',
      '--secondary': '#1c2942',
      '--secondary-foreground': '#f8fafc',
      '--muted': '#18243b',
      '--muted-foreground': '#94a3b8',
      '--accent': '#22314e',
      '--accent-foreground': '#f8fafc',
      '--border': '#24344f',
      '--input': '#24344f',
    },
  },
  stone: {
    light: {
      '--background': '#fafaf9',
      '--foreground': '#1c1917',
      '--card': '#ffffff',
      '--card-foreground': '#1c1917',
      '--popover': '#ffffff',
      '--popover-foreground': '#1c1917',
      '--secondary': '#f5f5f4',
      '--secondary-foreground': '#292524',
      '--muted': '#f5f5f4',
      '--muted-foreground': '#78716c',
      '--accent': '#e7e5e4',
      '--accent-foreground': '#1c1917',
      '--border': '#e7e5e4',
      '--input': '#d6d3d1',
    },
    dark: {
      '--background': '#0c0a09',
      '--foreground': '#fafaf9',
      '--card': '#151210',
      '--card-foreground': '#fafaf9',
      '--popover': '#151210',
      '--popover-foreground': '#fafaf9',
      '--secondary': '#231f1c',
      '--secondary-foreground': '#fafaf9',
      '--muted': '#1e1b18',
      '--muted-foreground': '#a8a29e',
      '--accent': '#292524',
      '--accent-foreground': '#fafaf9',
      '--border': '#2e2926',
      '--input': '#2e2926',
    },
  },
}

export function resolveThemeMode(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'system') {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }
    return 'dark'
  }
  return mode
}

export function isValidHex(hex: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(hex.trim())
}

// Compute WCAG relative luminance to pick crisp light/dark text on top of any primary color
export function getContrastForeground(hex: string): string {
  if (!isValidHex(hex)) return '#ffffff'
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  const toLin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
  const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b)
  return lum > 0.45 ? '#09090b' : '#ffffff'
}

export function getActivePrimaryHex(cfg: ThemeConfig, resolved: 'light' | 'dark'): string {
  if (cfg.preset === 'custom' && isValidHex(cfg.customPrimary)) {
    return cfg.customPrimary
  }
  const found = COLOR_PRESETS.find((p) => p.id === cfg.preset) || COLOR_PRESETS[0]
  return resolved === 'dark' ? found.dark : found.light
}

export function applyThemeConfig(cfg: ThemeConfig): 'light' | 'dark' {
  const resolved = resolveThemeMode(cfg.mode)
  if (typeof document === 'undefined') return resolved

  const root = document.documentElement
  root.classList.toggle('dark', resolved === 'dark')

  const surfaceSet = SURFACE_PALETTES[cfg.surface] || SURFACE_PALETTES.zinc
  const vars = surfaceSet[resolved]
  Object.entries(vars).forEach(([k, v]) => {
    root.style.setProperty(k, v)
  })

  const primaryHex = getActivePrimaryHex(cfg, resolved)
  const primaryFg = getContrastForeground(primaryHex)
  root.style.setProperty('--primary', primaryHex)
  root.style.setProperty('--primary-foreground', primaryFg)
  root.style.setProperty('--ring', primaryHex)
  root.style.setProperty('--radius', cfg.radius || '0.625rem')

  return resolved
}
