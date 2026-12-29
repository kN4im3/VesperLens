import { useState } from 'react'
import { KeyRound, LogOut } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

/**
 * Full-screen gate shown while the server reports must_change_password: the account is using a
 * publicly known default or an administrator-chosen temporary password, so nothing else is usable
 * (the API refuses every other endpoint) until the user picks their own.
 */
export function ForcePasswordChange() {
  const { user, logout } = useAuthStore()
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [saving, setSaving] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newPwd !== confirmPwd) {
      toast.error('两次输入的新密码不一致')
      return
    }
    setSaving(true)
    // If the user logs out (or switches account) while this is in flight, don't install the token.
    const requestedWith = useAuthStore.getState().token
    try {
      const res = await api.changePassword(oldPwd, newPwd)
      useAuthStore.getState().replaceSession(requestedWith, res.token)
      toast.success('密码已修改')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '修改密码失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <KeyRound className="h-5 w-5" />
          </div>
          <CardTitle>请先修改密码</CardTitle>
          <CardDescription>
            账号 {user?.username} 正在使用初始或临时密码，为保证安全，修改后才能继续使用平台。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="fp-old">当前密码</Label>
              <Input
                id="fp-old"
                type="password"
                autoComplete="current-password"
                required
                value={oldPwd}
                onChange={(e) => setOldPwd(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fp-new">新密码（不少于 8 位，不能使用公开的默认密码）</Label>
              <Input
                id="fp-new"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fp-confirm">确认新密码</Label>
              <Input
                id="fp-confirm"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
              />
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <Button type="button" variant="ghost" size="sm" onClick={logout}>
                <LogOut className="h-4 w-4" /> 退出登录
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? '提交中...' : '修改并继续'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
