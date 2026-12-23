import { useState, type FormEvent } from 'react'
import type { User } from '../shared/api'
import { api } from './api'

export function Auth({ onDone }: { onDone: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const label = mode === 'login' ? '登入' : '註冊'

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true)
    setError('')
    try {
      onDone(await api<User>('POST', `/${mode}`, form))
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  return (
    <main className="auth">
      <img src="/icon.svg" alt="" width="72" height="72" />
      <h1>搭橋</h1>
      <p className="muted">和搭檔練叫牌，不必同時在線</p>
      <form onSubmit={submit}>
        <label>帳號名稱<input name="username" required maxLength={20} autoComplete="username" autoCapitalize="none" /></label>
        <label>密碼
          <input name="password" type="password" required maxLength={128} minLength={mode === 'register' ? 8 : undefined}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
        </label>
        {mode === 'register' && <p className="muted small">密碼至少8個字元</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{label}</button>
      </form>
      <button className="link" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError('') }}>
        {mode === 'login' ? '還沒有帳號？註冊' : '已經有帳號？登入'}
      </button>
    </main>
  )
}
