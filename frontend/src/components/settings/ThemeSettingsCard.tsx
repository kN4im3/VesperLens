import { useState } from 'react'
import { Check, Monitor, Moon, Palette, RotateCcw, Sun } from 'lucide-react'
import { toast } from 'sonner'
import {
  COLOR_PRESETS,
  getActivePrimaryHex,
  isValidHex,
  RADIUS_OPTIONS,
  SURFACE_TONES,
  type ThemeMode,
} from '@/lib/theme'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export function ThemeSettingsCard() {
  const { themeConfig, theme, setThemeConfig, resetThemeConfig } = useAuthStore()
  const [hexDraft, setHexDraft] = useState(
    themeConfig.preset === 'custom'
      ? themeConfig.customPrimary
      : getActivePrimaryHex(themeConfig, theme)
  )

  const handleCustomHexChange = (val: string) => {
    setHexDraft(val)
    const normalized = val.startsWith('#') ? val : `#${val}`
    if (isValidHex(normalized)) {
      setThemeConfig({ preset: 'custom', customPrimary: normalized })
    }
  }

  const handleColorPicker = (hex: string) => {
    setHexDraft(hex)
    setThemeConfig({ preset: 'custom', customPrimary: hex })
  }

  const modes: { id: ThemeMode; label: string; icon: typeof Sun }[] = [
    { id: 'light', label: '浅色模式', icon: Sun },
    { id: 'dark', label: '深色模式', icon: Moon },
    { id: 'system', label: '跟随系统', icon: Monitor },
  ]

  const currentPrimary = getActivePrimaryHex(themeConfig, theme)

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Palette className="h-4 w-4 text-primary" />
            外观与主题配色设置
          </CardTitle>
          <CardDescription className="mt-1">
            自定义界面明暗模式、主强调色、背景基调与组件圆角，修改实时生效并自动保存在当前浏览器。
          </CardDescription>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 text-xs"
          onClick={() => {
            resetThemeConfig()
            setHexDraft('#6366f1')
            toast.success('已恢复默认主题配色')
          }}
        >
          <RotateCcw className="h-3.5 w-3.5" /> 恢复默认
        </Button>
      </CardHeader>

      <CardContent className="space-y-6">
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Left column: Mode + Presets */}
          <div className="space-y-5">
            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                显示模式
              </Label>
              <div className="grid grid-cols-3 gap-2">
                {modes.map((m) => {
                  const Icon = m.icon
                  const active = themeConfig.mode === m.id
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setThemeConfig({ mode: m.id })}
                      className={cn(
                        'flex items-center justify-center gap-1.5 rounded-lg border py-2.5 text-xs font-medium transition-all cursor-pointer',
                        active
                          ? 'border-primary bg-primary/10 text-primary ring-1 ring-primary/40'
                          : 'border-border bg-background/60 text-muted-foreground hover:bg-accent hover:text-foreground'
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {m.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                精选主题强调色
              </Label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2">
                {COLOR_PRESETS.map((preset) => {
                  const swatch = theme === 'dark' ? preset.dark : preset.light
                  const active = themeConfig.preset === preset.id
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setThemeConfig({ preset: preset.id })
                        setHexDraft(swatch)
                      }}
                      className={cn(
                        'flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-all cursor-pointer',
                        active
                          ? 'border-primary bg-primary/10 ring-1 ring-primary/40'
                          : 'border-border bg-background/60 hover:bg-accent'
                      )}
                    >
                      <span
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-black/15 shadow-xs"
                        style={{ backgroundColor: swatch }}
                      >
                        {active && <Check className="h-3 w-3 text-white drop-shadow" />}
                      </span>
                      <div className="min-w-0 leading-tight">
                        <div className="truncate text-xs font-semibold text-foreground">{preset.name}</div>
                        <div className="truncate text-[10px] text-muted-foreground">{preset.desc}</div>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Right column: Custom Color + Surface + Radius + Preview */}
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  自由取色器（任意主色调）
                </Label>
                {themeConfig.preset === 'custom' && <Badge variant="default">已启用自定义色</Badge>}
              </div>
              <div className="flex items-center gap-2.5 rounded-lg border bg-muted/25 p-2">
                <input
                  type="color"
                  value={isValidHex(currentPrimary) ? currentPrimary : '#6366f1'}
                  onChange={(e) => handleColorPicker(e.target.value)}
                  className="h-9 w-12 shrink-0 cursor-pointer rounded-md border bg-transparent p-0.5"
                  title="点击打开调色板"
                />
                <Input
                  value={hexDraft}
                  onChange={(e) => handleCustomHexChange(e.target.value)}
                  placeholder="#6366f1"
                  className="h-9 font-mono text-xs uppercase"
                  maxLength={7}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                界面背景基调
              </Label>
              <div className="grid grid-cols-2 gap-2">
                {SURFACE_TONES.map((tone) => {
                  const active = themeConfig.surface === tone.id
                  return (
                    <button
                      key={tone.id}
                      type="button"
                      onClick={() => setThemeConfig({ surface: tone.id })}
                      className={cn(
                        'flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs font-medium transition-all cursor-pointer',
                        active
                          ? 'border-primary bg-primary/10 text-foreground ring-1 ring-primary/40'
                          : 'border-border bg-background/60 text-muted-foreground hover:bg-accent hover:text-foreground'
                      )}
                    >
                      <span className="flex overflow-hidden rounded-full border">
                        <span className="h-4 w-2" style={{ backgroundColor: tone.swatchLight }} />
                        <span className="h-4 w-2" style={{ backgroundColor: tone.swatchDark }} />
                      </span>
                      <span className="truncate">{tone.name}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                组件圆角风格
              </Label>
              <div className="grid grid-cols-4 gap-2">
                {RADIUS_OPTIONS.map((r) => {
                  const active = themeConfig.radius === r.value
                  return (
                    <button
                      key={r.value}
                      type="button"
                      onClick={() => setThemeConfig({ radius: r.value })}
                      className={cn(
                        'rounded-lg border py-2 text-xs font-medium transition-all cursor-pointer',
                        active
                          ? 'border-primary bg-primary/10 text-primary ring-1 ring-primary/40'
                          : 'border-border bg-background/60 text-muted-foreground hover:bg-accent hover:text-foreground'
                      )}
                    >
                      {r.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background/70 px-3.5 py-2.5">
              <span className="text-xs text-muted-foreground">实时组件预览</span>
              <div className="flex items-center gap-2">
                <Button size="sm" className="h-7 text-xs">主色按钮</Button>
                <Button size="sm" variant="outline" className="h-7 text-xs">边框按钮</Button>
                <Badge>高亮标签</Badge>
              </div>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
