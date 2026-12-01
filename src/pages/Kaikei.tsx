import type { ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { FEATURES, Icon, PageHead, TabBar, type Feature } from '../components/ui'
import { api } from '../lib/api'
import { yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'
import type { Req } from '../lib/types'
import { Cash, ExportData, Funds, Members, Queue, Recon, Settings } from './Admin'
import { IncomeQueue } from './Income'
import { YearChange } from './YearChange'

/** 会計のトップ：機能ごとのカードを並べる */
export function KaikeiHub() {
  const me = useMe()
  const reqs = useAsync(() => api.requestsByStatus(['pending', 'approved', 'handed', 'received', 'receipt_submitted']), [])
  const incomes = useAsync(() => api.incomeReports(), [])
  const incomePending = (incomes.data ?? []).filter((r) => r.status === 'reported').length
  const funds = useAsync(() => api.balances(), [])
  const book = useAsync(() => api.cashBook(), [])
  const members = useAsync(() => api.members(), [])
  const list = reqs.data ?? []
  const count = (s: Req['status'][]) => list.filter((r) => s.includes(r.status)).length
  const pending = list.filter((r) => r.status === 'pending' && r.applicant_id !== me.id).length
  const todo = count(['approved', 'receipt_submitted'])
  const available = (funds.data ?? []).filter((f) => f.active).reduce((t, f) => t + f.available, 0)
  const cards: { f: Feature; value?: string; note?: string; alert?: boolean }[] = [
    { f: FEATURES.approvals, value: reqs.data ? `${pending}件` : undefined, note: reqs.data ? [todo ? `現金渡し・精算 ${todo}件` : '', incomePending ? `寄付・謝礼 ${incomePending}件` : ''].filter(Boolean).join('・') || '承認待ちの件数' : undefined, alert: pending > 0 || incomePending > 0 },
    { f: FEATURES.funds, value: funds.data ? yen(available) : undefined, note: '使える残高の合計' },
    { f: FEATURES.recon, value: book.data !== undefined ? yen(book.data) : undefined, note: '帳簿上の金庫残高' },
    { f: FEATURES.members, value: members.data ? `${members.data.filter((m) => m.active).length}人` : undefined, note: me.isPresident ? '追加・ロールの変更' : '見るだけ' },
    { f: FEATURES.export },
    { f: FEATURES.year, note: new Date().getMonth() === 3 ? '新年度です。上から順に進めてください' : '年に1回（4月）' , alert: new Date().getMonth() === 3 },
    { f: FEATURES.settings },
  ]
  return (
    <>
      <div className="scr top">
        <PageHead f={FEATURES.kaikei} sub="幹部向けの機能です。使いたいものを選んでください" />
        <div className="hub">
          {cards.map(({ f, value, note, alert }) => (
            <Link key={f.to} to={f.to} className={`hubcard a-${f.accent} ${alert ? 'alert' : ''}`}>
              <span className="ptile"><Icon name={f.icon} /></span>
              <b>{f.label}</b>
              <span className="hubdesc">{f.desc}</span>
              {value && <strong>{value}</strong>}
              {note && <small>{note}</small>}
            </Link>
          ))}
        </div>
        <Link to="/collect" className="row" style={{ marginTop: 16 }}>
          <span>集金（参加費）の管理は「集金」のページにあります</span><b>›</b>
        </Link>
      </div>
      <TabBar />
    </>
  )
}

function KaikeiPage({ f, sub, children }: { f: Feature; sub?: string; children: ReactNode }) {
  return (
    <>
      <div className="scr top">
        <PageHead f={f} sub={sub} back="/kaikei" />
        {children}
      </div>
      <TabBar />
    </>
  )
}

export function ApprovalsPage() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'cash' ? 'cash' : params.get('tab') === 'income' ? 'income' : 'queue'
  return (
    <KaikeiPage f={FEATURES.approvals}>
      <div className="seg">
        <button className={tab === 'queue' ? 'on' : ''} onClick={() => setParams({}, { replace: true })}>承認待ち</button>
        <button className={tab === 'cash' ? 'on' : ''} onClick={() => setParams({ tab: 'cash' }, { replace: true })}>現金渡し・精算</button>
        <button className={tab === 'income' ? 'on' : ''} onClick={() => setParams({ tab: 'income' }, { replace: true })}>寄付・謝礼</button>
      </div>
      {tab === 'queue' ? <Queue /> : tab === 'cash' ? <Cash /> : <IncomeQueue />}
    </KaikeiPage>
  )
}

export const FundsPage = () => <KaikeiPage f={FEATURES.funds}><Funds /></KaikeiPage>
export const ReconPage = () => <KaikeiPage f={FEATURES.recon}><Recon /></KaikeiPage>
export const MembersPage = () => <KaikeiPage f={FEATURES.members}><Members /></KaikeiPage>
export const ExportPage = () => <KaikeiPage f={FEATURES.export}><ExportData /></KaikeiPage>
export const YearPage = () => <KaikeiPage f={FEATURES.year}><YearChange /></KaikeiPage>
export const SettingsPage = () => <KaikeiPage f={FEATURES.settings}><Settings /></KaikeiPage>
