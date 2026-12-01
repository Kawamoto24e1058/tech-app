import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { FEATURES, Icon, NavList, PageHead, TabBar, type Feature, type NavItem } from '../components/ui'
import { api } from '../lib/api'
import { yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'
import { Cash, ExportData, Funds, Members, Queue, Recon, Settings } from './Admin'
import { IncomeQueue } from './Income'
import { YearChange } from './YearChange'

/** 会計のトップ：上に「いまやること」、下に用途ごとの入口 */
export function KaikeiHub() {
  const me = useMe()
  const reqs = useAsync(() => api.requestsByStatus(['pending', 'approved', 'handed', 'received', 'receipt_submitted']), [])
  const incomes = useAsync(() => api.incomeReports(), [])
  const cols = useAsync(() => api.collections(), [])
  const funds = useAsync(() => api.balances(), [])
  const book = useAsync(() => api.cashBook(), [])
  const members = useAsync(() => api.members(), [])
  const list = reqs.data ?? []
  const pending = list.filter((r) => r.status === 'pending' && r.applicant_id !== me.id).length
  const handover = list.filter((r) => r.status === 'approved').length
  const settle = list.filter((r) => r.status === 'receipt_submitted').length
  const incomePending = (incomes.data ?? []).filter((r) => r.status === 'reported').length
  const colReported = (cols.data ?? []).filter((c) => !c.closed_at).reduce((t, c) => t + c.collection_members.filter((m) => m.status === 'reported').length, 0)
  const available = (funds.data ?? []).filter((f) => f.active).reduce((t, f) => t + f.available, 0)
  const loaded = reqs.data && incomes.data && cols.data
  const april = new Date().getMonth() === 3

  const todo: NavItem[] = ([
    { to: '/kaikei/approvals', icon: 'approve', title: '申請を承認する', desc: '内容と領収書を見て、承認か差し戻し', badge: pending },
    { to: '/kaikei/approvals?tab=cash', icon: 'yen', title: '現金を渡す・精算する', desc: `現金渡し ${handover}件・精算 ${settle}件`, badge: handover + settle },
    { to: '/kaikei/approvals?tab=income', icon: 'yen', title: '寄付・謝礼を入金する', desc: '部員が受け取ったお金を残高に入れる', badge: incomePending },
    { to: '/collect', icon: 'collect', title: '集金の受け取りを確認する', desc: '「払った」と伝えてきた部員がいます', badge: colReported },
    ...(april ? [{ to: '/kaikei/year', icon: 'clock' as const, title: '年度の切り替え', desc: '新年度です。上から順に進めてください', badge: 1 }] : []),
  ] as NavItem[]).filter((i) => i.badge).map((i) => ({ ...i, tone: 'main' as const }))

  return (
    <>
      <div className="scr top">
        <PageHead f={FEATURES.kaikei} sub="幹部向けの機能です" />
        {loaded && (todo.length ? <NavList title="いまやること" items={todo} /> : (
          <section className="amenu"><h3>いまやること</h3>
            <div className="syncstate ok hub-ok"><span className="am-ic"><Icon name="check" size={20} /></span><span><b>確認待ちはありません</b><small className="note" style={{ margin: 0 }}>申請や報告が来ると、ここに出ます</small></span></div>
          </section>
        ))}
        <NavList title="お金の管理" items={[
          { to: '/kaikei/funds', icon: 'funds', title: '残高・入金', desc: '資金ごとの残高を見る・入金を記録する', value: funds.data ? yen(available) : undefined },
          { to: '/collect', icon: 'collect', title: '集金', desc: '打ち上げ・合宿・部費の集金を作る', value: cols.data ? `${cols.data.filter((c) => !c.closed_at).length}件` : undefined },
          { to: '/kaikei/recon', icon: 'recon', title: '金庫の照合', desc: '月に1回、金庫の現金を数えて合わせる', value: book.data !== undefined ? yen(book.data) : undefined },
          { to: '/kaikei/approvals', icon: 'approve', title: '承認・精算', desc: '申請・現金渡し・寄付謝礼の一覧' },
        ]} />
        <NavList title="部員と記録" items={[
          { to: '/kaikei/members', icon: 'members', title: '名簿', desc: me.isPresident ? '部員の追加・状態・権限の変更' : '部員の一覧（変更は部長）', value: members.data ? `${members.data.filter((m) => m.status === '現役').length}人` : undefined },
          { to: '/kaikei/export', icon: 'export', title: '書き出し', desc: '記録をExcelで開ける形で保存する' },
        ]} />
        <NavList title="たまに使う" items={[
          { to: '/kaikei/year', icon: 'clock', title: '年度の切り替え', desc: '4月に1回（回生・OB・権限・繰越・部費）', tone: 'quiet' },
          { to: '/kaikei/settings', icon: 'settings', title: '設定', desc: '申請のルール・スプレッドシート連携', tone: 'quiet' },
        ]} />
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
