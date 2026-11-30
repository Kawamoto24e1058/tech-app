import { useState } from 'react'
import { supabase } from '../lib/supabase'

function authError() {
  const p = new URLSearchParams(window.location.hash.slice(1) || window.location.search)
  return p.get('error_description')
}

export function Login() {
  const [busy, setBusy] = useState(false)
  const err = authError()
  const login = async () => {
    setBusy(true)
    await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin, queryParams: { prompt: 'select_account' } },
    })
  }
  return (
    <div className="shell"><div className="login"><div>
      <img src="/icon.svg" alt="" />
      <h1>テック部 会計</h1>
      <p className="mute">部費・援助金の申請と精算</p>
      {err && <div className="dup" style={{ textAlign: 'left' }}>{err}</div>}
      <button className="gbtn" onClick={login} disabled={busy}>
        <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
        Googleでログイン
      </button>
      <p className="note">大学・部のGoogleアカウントを使います。名簿に登録されたメールだけがログインできます。</p>
    </div></div></div>
  )
}

export function NotRegistered({ email, message }: { email: string; message?: string }) {
  return (
    <div className="shell"><div className="login"><div>
      <h1>登録されていません</h1>
      <p>{email} は部の名簿にありません。</p>
      {message && <p className="err">{message}</p>}
      <p className="note">会計担当か部長に、このメールアドレスを名簿に追加してもらってください。</p>
      <button className="gbtn" onClick={() => supabase.auth.signOut()}>別のアカウントでログイン</button>
    </div></div></div>
  )
}

export function Setup() {
  return (
    <div className="shell"><div className="login"><div>
      <h1>設定が必要です</h1>
      <p className="note">環境変数 VITE_SUPABASE_URL と VITE_SUPABASE_ANON_KEY を設定してからビルドしてください。手順は README にあります。</p>
    </div></div></div>
  )
}
