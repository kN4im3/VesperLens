import { LogoMark, Wordmark } from '@/components/common/Logo'
import { useState } from 'react'
import { useLocation, useNavigate, type Location } from 'react-router-dom'
import { Button, PasswordInput, TextInput, Tile } from '@carbon/react'
import { ArrowRight, Asleep, Light } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'

export function LoginPage() {
  const navigate = useNavigate()
  // Set when a protected page sent the visitor here, e.g. after the session expired.
  const from = (useLocation().state as { from?: Location } | null)?.from
  const setAuth = useAuthStore((s) => s.setAuth)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const { theme, toggleTheme } = useAuthStore()

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const res = await api.login(username, password)
      setAuth(res.token, res.user)
      toast.success('登录成功')
      navigate(from ? `${from.pathname}${from.search}${from.hash}` : '/dashboard', { replace: true })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '登录失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center p-4">
      <div className="absolute right-4 top-4">
        <Button
          kind="ghost"
          hasIconOnly
          renderIcon={theme === 'dark' ? Light : Asleep}
          iconDescription={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
          tooltipPosition="left"
          onClick={toggleTheme}
        />
      </div>

      <Tile className="w-full max-w-[24rem]">
        <h1 className="vl-title flex flex-col items-center gap-3">
          <LogoMark height={72} />
          <Wordmark height={32} />
        </h1>
        <p className="vl-description mb-6 text-center">网络空间资产测绘平台 · 账号登录</p>
        <form onSubmit={handleSubmit} className="vl-panel flex flex-col gap-4">
          <TextInput
            id="username"
            labelText="账号"
            placeholder="请输入用户名"
            autoComplete="username"
            required
            autoFocus
            value={username}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setUsername(e.target.value)}
          />
          <PasswordInput
            id="password"
            labelText="密码"
            placeholder="请输入密码"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)}
          />
          <Button type="submit" className="mt-2 w-full max-w-none" renderIcon={ArrowRight} disabled={loading}>
            {loading ? '登录中...' : '登录'}
          </Button>
        </form>
      </Tile>
    </div>
  )
}
