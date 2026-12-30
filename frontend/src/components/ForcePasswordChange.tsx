import { useState } from 'react'
import { Button, PasswordInput, Tile } from '@carbon/react'
import { Logout } from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'

/**
 * Full-screen gate shown while the server reports must_change_password: the account is using a
 * publicly known default or an administrator-chosen temporary password, so nothing else is usable
 * (the API refuses every other endpoint) until the user picks their own.
 */
export function ForcePasswordChange() {
  const { user, signOut } = useAuthStore()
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
    <div className="flex min-h-[100dvh] items-center justify-center p-4">
      <Tile className="w-full max-w-md">
        <h1 className="vl-title">请先修改密码</h1>
        <p className="vl-description mb-6">
          账号 {user?.username} 正在使用初始或临时密码，为保证安全，修改后才能继续使用平台。
        </p>
        <form onSubmit={submit} className="vl-panel flex flex-col gap-4">
          <PasswordInput
            id="fp-old"
            labelText="当前密码"
            autoComplete="current-password"
            required
            value={oldPwd}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOldPwd(e.target.value)}
          />
          <PasswordInput
            id="fp-new"
            labelText="新密码（不少于 8 位，不能使用公开的默认密码）"
            autoComplete="new-password"
            required
            minLength={8}
            value={newPwd}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewPwd(e.target.value)}
          />
          <PasswordInput
            id="fp-confirm"
            labelText="确认新密码"
            autoComplete="new-password"
            required
            minLength={8}
            value={confirmPwd}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setConfirmPwd(e.target.value)}
          />
          <div className="flex items-center justify-between gap-2 pt-2">
            <Button type="button" kind="ghost" size="md" renderIcon={Logout} onClick={signOut}>
              退出登录
            </Button>
            <Button type="submit" size="md" disabled={saving}>
              {saving ? '提交中...' : '修改并继续'}
            </Button>
          </div>
        </form>
      </Tile>
    </div>
  )
}
