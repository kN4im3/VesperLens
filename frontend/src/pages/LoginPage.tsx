import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Radar, Lock, User as UserIcon, Palette } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ThemeCustomizerSheet } from '@/components/layout/ThemeCustomizerSheet'

export function LoginPage() {
  const navigate = useNavigate()
  const setAuth = useAuthStore((s) => s.setAuth)
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [themeOpen, setThemeOpen] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const res = await api.login(username, password)
      setAuth(res.token, res.user)
      toast.success(`欢迎回来，${res.user.display_name || res.user.username}`)
      navigate('/', { replace: true })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '登录失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background p-4">
      <div className="absolute right-5 top-5 z-20">
        <Button variant="outline" size="sm" className="gap-1.5 text-xs" onClick={() => setThemeOpen(true)}>
          <Palette className="h-3.5 w-3.5 text-primary" />
          主题配色
        </Button>
      </div>
      {/* Subtle radial glow driven by active primary theme color */}
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          background: 'radial-gradient(ellipse at top, var(--primary), transparent 60%)',
        }}
      />

      <Card className="relative z-10 w-full max-w-md border-border/80 bg-card/90 backdrop-blur-md">
        <CardHeader className="space-y-2 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/30">
            <Radar className="h-6 w-6" />
          </div>
          <CardTitle className="text-2xl font-bold tracking-tight">CyberLens 网瞳</CardTitle>
          <CardDescription>
            多源网络空间测绘聚合查询平台 · 360 Quake v3 &amp; ZoomEye v2
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="username">账号</Label>
              <div className="relative">
                <UserIcon className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  id="username"
                  className="pl-9"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="请输入用户名"
                  required
                  autoFocus
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="password">密码</Label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  id="password"
                  type="password"
                  className="pl-9"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入密码"
                  required
                />
              </div>
            </div>

            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? '正在验证身份...' : '登录平台'}
            </Button>

            <div className="rounded-lg border border-dashed bg-muted/30 p-3 text-center text-xs text-muted-foreground">
              首次启动默认管理员：<span className="font-mono text-foreground">admin</span> /{' '}
              <span className="font-mono text-foreground">CyberLens@2026</span>
              <br />
              （登录后请在左下角及时修改密码并创建团队成员账号）
            </div>
          </form>
        </CardContent>
      </Card>
      <ThemeCustomizerSheet open={themeOpen} onOpenChange={setThemeOpen} />
    </div>
  )
}
