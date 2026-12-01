import { lazy, Suspense, useEffect, useState } from 'react'
import { Route, Routes } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { ToastProvider, Loading } from './components/ui'
import { rpc } from './lib/api'
import { MeContext, type MeCtx } from './lib/hooks'
import { configured, supabase } from './lib/supabase'
import type { Me } from './lib/types'
import { Login, NotRegistered, Setup } from './pages/Auth'
import Home from './pages/Home'
import Apply from './pages/Apply'
import RequestDetail from './pages/RequestDetail'
import History from './pages/History'
import Loans, { LoanNew } from './pages/Loans'
// 会計担当・幹部だけが使う画面は、開いたときに読み込む
const Admin = lazy(() => import('./pages/Admin'))
const Review = lazy(() => import('./pages/Review'))
const Handover = lazy(() => import('./pages/Handover'))
const Settle = lazy(() => import('./pages/Settle'))
const CollectionDetail = lazy(() => import('./pages/Collections').then((m) => ({ default: m.CollectionDetail })))

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  const [error, setError] = useState('')

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  const uid = session?.user.id
  useEffect(() => {
    if (!uid) { setMe(session === null ? null : undefined); return }
    let alive = true
    setError('')
    rpc<Me[]>('link_member').then(
      (rows) => alive && setMe(rows[0] ?? null),
      (e: Error) => alive && setError(e.message),
    )
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid])

  if (!configured) return <Setup />
  if (session === undefined) return <Loading />
  if (!session) return <Login />
  if (error) return <NotRegistered email={session.user.email ?? ''} message={error} />
  if (me === undefined) return <Loading />
  if (!me) return <NotRegistered email={session.user.email ?? ''} />

  const ctx: MeCtx = {
    ...me,
    email: session.user.email ?? '',
    isOfficer: me.roles.length > 0,
    canApprove: me.roles.includes('treasurer') || me.roles.includes('president'),
    isPresident: me.roles.includes('president'),
  }
  return (
    <MeContext.Provider value={ctx}>
      <ToastProvider>
        <div className="shell">
          <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/apply" element={<Apply />} />
            <Route path="/r/:id" element={<RequestDetail />} />
            <Route path="/history" element={<History />} />
            <Route path="/loans" element={<Loans />} />
            <Route path="/loans/new" element={<LoanNew />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/admin/review/:id" element={<Review />} />
            <Route path="/admin/hand/:id" element={<Handover />} />
            <Route path="/admin/settle/:id" element={<Settle />} />
            <Route path="/admin/collect/:id" element={<CollectionDetail />} />
            <Route path="*" element={<Home />} />
          </Routes>
          </Suspense>
        </div>
      </ToastProvider>
    </MeContext.Provider>
  )
}
