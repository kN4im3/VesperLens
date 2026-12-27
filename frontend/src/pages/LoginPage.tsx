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
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [themeOpen, setThemeOpen] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const res = await api.login(username, password)
      setAuth(res.token, res.user)
      toast.success('登录成功')
      navigate('/', { replace: true })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '登录失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-background p-4">
      {/* Architectural coordinate grid & subtle radial focus */}
      <div className="bg-coord-grid pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_center,black_25%,transparent_78%)]" />
      <div
        className="pointer-events-none absolute inset-0 opacity-15"
        style={{
          background: 'radial-gradient(ellipse 60% 45% at 50% 0%, var(--primary), transparent 70%)',
        }}
      />

      <div className="absolute right-5 top-5 z-20">
        <Button variant="outline" size="sm" className="gap-1.5 text-xs" onClick={() => setThemeOpen(true)}>
          <Palette className="h-3.5 w-3.5 text-primary" />
          主题
        </Button>
      </div>

      <Card className="relative z-10 w-full max-w-[400px] border-border/80 bg-card/95 shadow-2xl backdrop-blur-sm">
        <CardHeader className="space-y-3 pb-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/25">
            <Radar className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <CardTitle className="text-2xl font-semibold tracking-tight">VesperLens</CardTitle>
            <CardDescription className="text-xs">账号登录</CardDescription>
          </div>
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
              {loading ? '登录中...' : '登录'}
            </Button>
          </form>
        </CardContent>
      </Card>
      <ThemeCustomizerSheet open={themeOpen} onOpenChange={setThemeOpen} />
    </div>
  )
}
