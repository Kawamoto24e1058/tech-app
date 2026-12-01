import { lazy, Suspense, useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { ToastProvider, Loading } from './components/ui'
import { ErrorBoundary } from './components/ErrorBoundary'
import { rpc } from './lib/api'
import { MeContext, type MeCtx } from './lib/hooks'
import { configured, supabase } from './lib/supabase'
import type { Me } from './lib/types'
import { Login, NotRegistered, Setup } from './pages/Auth'
import Home from './pages/Home'
import Apply from './pages/Apply'
import RequestDetail from './pages/RequestDetail'
import Requests from './pages/History'
import Loans, { LoanNew } from './pages/Loans'
import { IncomeNew } from './pages/Income'
// 会計担当・幹部だけが使う画面は、開いたときに読み込む
const Admin = lazy(() => import('./pages/Admin'))
const Review = lazy(() => import('./pages/Review'))
const Handover = lazy(() => import('./pages/Handover'))
const Settle = lazy(() => import('./pages/Settle'))
const CollectionDetail = lazy(() => import('./pages/Collections').then((m) => ({ default: m.CollectionDetail })))
const CollectPage = lazy(() => import('./pages/Collections').then((m) => ({ default: m.CollectPage })))
const kaikei = (name: 'KaikeiHub' | 'ApprovalsPage' | 'FundsPage' | 'ReconPage' | 'MembersPage' | 'ExportPage' | 'SettingsPage' | 'YearPage') =>
  lazy(() => import('./pages/Kaikei').then((m) => ({ default: m[name] })))
const KaikeiHub = kaikei('KaikeiHub')
const ApprovalsPage = kaikei('ApprovalsPage')
const FundsPage = kaikei('FundsPage')
const ReconPage = kaikei('ReconPage')
const MembersPage = kaikei('MembersPage')
const ExportPage = kaikei('ExportPage')
const SettingsPage = kaikei('SettingsPage')
const YearPage = kaikei('YearPage')

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  const [error, setError] = useState('')
  const { pathname } = useLocation()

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
          <ErrorBoundary resetKey={pathname}>
          <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/apply" element={<Apply />} />
            <Route path="/r/:id" element={<RequestDetail />} />
            <Route path="/requests" element={<Requests />} />
            <Route path="/history" element={<Navigate to="/requests" replace />} />
            <Route path="/collect" element={<CollectPage />} />
            <Route path="/loans" element={<Loans />} />
            <Route path="/loans/new" element={<LoanNew />} />
            <Route path="/income/new" element={<IncomeNew />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/admin/review/:id" element={<Review />} />
            <Route path="/admin/hand/:id" element={<Handover />} />
            <Route path="/admin/settle/:id" element={<Settle />} />
            <Route path="/collect/:id" element={<CollectionDetail />} />
            <Route path="/admin/collect/:id" element={<CollectionDetail />} />
            <Route path="/kaikei" element={<KaikeiHub />} />
            <Route path="/kaikei/approvals" element={<ApprovalsPage />} />
            <Route path="/kaikei/funds" element={<FundsPage />} />
            <Route path="/kaikei/recon" element={<ReconPage />} />
            <Route path="/kaikei/members" element={<MembersPage />} />
            <Route path="/kaikei/export" element={<ExportPage />} />
            <Route path="/kaikei/settings" element={<SettingsPage />} />
            <Route path="/kaikei/year" element={<YearPage />} />
            <Route path="*" element={<Home />} />
          </Routes>
          </Suspense>
          </ErrorBoundary>
        </div>
      </ToastProvider>
    </MeContext.Provider>
  )
}
