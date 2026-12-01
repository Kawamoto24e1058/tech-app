import { Link } from 'react-router-dom'
import { ErrorBox, InstallHint, Loading, QuickActions, Steps, TabBar, Todo, TurnBadge, useToast } from '../components/ui'
import { api, rpc } from '../lib/api'
import { supabase } from '../lib/supabase'
import { MyCollections } from './Collections'
import { daysAgo, daysUntil, given, turnOf, yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'
import type { Loan, Req } from '../lib/types'

const OPEN: Req['status'][] = ['pending', 'returned', 'approved', 'handed', 'received', 'receipt_submitted']

export default function Home() {
  const me = useMe()
  const toast = useToast()
  const mine = useAsync(() => api.myRequests(me.id), [me.id])
  const loans = useAsync(() => api.loans(), [])
  const names = useAsync(() => api.memberNames(), [])
  const queue = useAsync(
    () => (me.canApprove ? api.requestsByStatus(['pending', 'approved', 'receipt_submitted']) : Promise.resolve([] as Req[])),
    [me.canApprove],
  )
  const cols = useAsync(() => api.myCollections(me.id), [me.id])
  const incomes = useAsync(() => (me.canApprove ? api.incomeReports() : Promise.resolve([])), [me.canApprove])
  const incomePending = (incomes.data ?? []).filter((r) => r.status === 'reported').length
  const nameOf = (id: string | null) => names.data?.find((n) => n.id === id)?.name ?? ''
  const myLoans = (loans.data ?? []).filter((l) => l.lender_id === me.id || l.borrower_id === me.id)

  const loanAction = async (fn: string, l: Loan, extra: Record<string, unknown>, msg: string) => {
    try {
      await rpc(fn, { p_id: l.id, ...extra })
      toast(msg)
      loans.reload()
    } catch (e) {
      toast((e as Error).message)
    }
  }

  if (mine.loading && !mine.data) return <><Loading /><TabBar /></>
  const reqs = mine.data ?? []
  const open = reqs.filter((r) => OPEN.includes(r.status))

  const openLoans = myLoans.filter((l) => !['settled', 'denied'].includes(l.status)).length
  const toPay = (cols.data ?? []).filter((m) => m.collection && !m.collection.closed_at && m.status === 'unpaid').length
  const pendingApprovals = (queue.data ?? []).filter((r) => r.status === 'pending' && r.applicant_id !== me.id).length
  const today = new Date()
  const hour = today.getHours()
  const hello = hour < 11 ? 'おはようございます' : hour < 18 ? 'こんにちは' : 'おつかれさまです'

  return (
    <>
      <div className="scr top">
        <header className="hello">
          <div>
            <small>{today.getMonth() + 1}月{today.getDate()}日（{'日月火水木金土'[today.getDay()]}）</small>
            <h1>{hello}、<br className="mob-only" />{me.name.split(/\s/)[0]}さん</h1>
          </div>
          <span className="avatar" aria-hidden="true">{me.name.trim().slice(0, 1)}</span>
        </header>
        {mine.error && <ErrorBox message={mine.error} onRetry={mine.reload} />}
        {me.canApprove && <TreasurerCards me={me.id} queue={queue.data ?? []} incomes={incomePending} />}
        <MemberTodo reqs={reqs} loans={myLoans} me={me.id} nameOf={nameOf} loanAction={loanAction} collectTodo={toPay} quiet={me.canApprove && (incomePending > 0 || (queue.data ?? []).some((q) => (q.status === 'pending' && q.applicant_id !== me.id) || q.status === 'approved' || q.status === 'receipt_submitted'))} />
        <QuickActions items={[
          { to: '/apply', label: '申請する', icon: 'plus', accent: 'blue' },
          { to: '/collect', label: '集金', icon: 'collect', accent: 'green', badge: toPay },
          { to: '/loans', label: '貸し借り', icon: 'loan', accent: 'amber', badge: openLoans },
          ...(me.isOfficer
            ? [{ to: '/kaikei', label: '会計', icon: 'kaikei' as const, accent: 'teal', badge: pendingApprovals }]
            : [{ to: '/requests', label: '履歴', icon: 'clock' as const, accent: 'blue' }]),
        ]} />
        <MyCollections memberId={me.id} />
        <InstallHint />
        {open.length > 0 && (
          <>
            <div className="sec"><h3>進行中の申請</h3><Link to="/requests">すべて ›</Link></div>
            <div className="cardgrid">
              {open.slice(0, 4).map((r) => (
                <Link key={r.id} className="rq" to={`/r/${r.id}`}>
                  <div className="rqh"><span>{r.title}</span><b>{yen(given(r))}</b></div>
                  <div className="rq-turn"><TurnBadge who={turnOf(r).who} /><small>{turnOf(r).action}</small></div>
                  <Steps r={r} />
                </Link>
              ))}
            </div>
          </>
        )}
        <footer className="acct">
          <span>ログイン中：{me.email}</span>
          <button className="lnk" onClick={() => supabase.auth.signOut()}>ログアウト</button>
        </footer>
      </div>
      <TabBar />
    </>
  )
}

function TreasurerCards({ me, queue, incomes }: { me: string; queue: Req[]; incomes: number }) {
  const pending = queue.filter((r) => r.status === 'pending' && r.applicant_id !== me)
  const oldest = pending.length ? Math.max(...pending.map((r) => daysAgo(r.created_at))) : 0
  const handover = queue.filter((r) => r.status === 'approved').length
  const settle = queue.filter((r) => r.status === 'receipt_submitted').length
  if (!pending.length && !handover && !settle && !incomes) {
    return null
  }
  if (!pending.length && !handover && !settle) {
    return (
      <div style={{ marginBottom: 12 }}>
        <Todo icon="yen" eyebrow="会計担当のやること" who="you" title={`寄付・謝礼の報告が ${incomes}件 あります`} sub="お金を受け取って、部の残高に入金してください">
          <Link className="b1" style={btn} to="/kaikei/approvals?tab=income">確認する</Link>
        </Todo>
      </div>
    )
  }
  return (
    <div style={{ marginBottom: 12 }}>
      <Todo icon="approve" eyebrow="会計担当のやること" tone={oldest >= 3 ? 'warn' : undefined} who={pending.length ? 'you' : undefined}
        title={pending.length ? `承認待ちが ${pending.length}件 あります` : '現金渡し・精算が残っています'}
        sub={pending.length ? `最も古いのは${oldest ? oldest + '日前' : '今日'}の申請です` : undefined}>
        <Link className="b1" style={btn} to={pending.length ? '/kaikei/approvals' : '/kaikei/approvals?tab=cash'}>{pending.length ? '承認する' : '確認する'}</Link>
        {(handover > 0 || settle > 0) && <Link className="b2" style={btn} to="/kaikei/approvals?tab=cash">現金 {handover}・精算 {settle}</Link>}
        {incomes > 0 && <Link className="b2" style={btn} to="/kaikei/approvals?tab=income">寄付・謝礼 {incomes}</Link>}
      </Todo>
    </div>
  )
}

type LoanAction = (fn: string, l: Loan, extra: Record<string, unknown>, msg: string) => void

function MemberTodo({ reqs, loans, me, nameOf, loanAction, quiet, collectTodo }: {
  reqs: Req[]; loans: Loan[]; me: string; nameOf: (id: string | null) => string; loanAction: LoanAction; quiet: boolean; collectTodo: number
}) {
  const toConfirm = loans.find((l) => l.borrower_id === me && l.status === 'proposed')
  if (toConfirm) {
    return (
      <Todo icon="loan" who="you" eyebrow="貸し借りの確認" title={`${nameOf(toConfirm.lender_id)}さんから${yen(toConfirm.amount)}を借りましたか？`}>
        <button className="b1" onClick={() => loanAction('respond_loan', toConfirm, { p_accept: true }, '記録しました')}>そうです</button>
        <button className="b2" onClick={() => loanAction('respond_loan', toConfirm, { p_accept: false }, '「確認されていません」と相手に表示されます')}>違います</button>
      </Todo>
    )
  }
  const by = (s: Req['status']) => reqs.find((r) => r.status === s)
  let r: Req | undefined
  if ((r = by('handed'))) {
    return <Todo icon="yen" who="you" r={r} title="現金を受け取ったら押してください" sub={`${r.title}　${yen(given(r))}`}><Link className="b1" style={btn} to={`/r/${r.id}`}>受け取りを確認</Link></Todo>
  }
  if ((r = by('received'))) {
    const left = r.receipt_due ? daysUntil(r.receipt_due) : 7
    return (
      <Todo icon="receipt" who="you" r={r} tone={left <= 2 ? 'warn' : undefined} title={left < 0 ? `領収書の期限を${-left}日過ぎています` : `領収書を出してください（あと${left}日）`} sub={r.title}>
        <Link className="b1" style={btn} to={`/r/${r.id}`}>領収書を出す</Link>
      </Todo>
    )
  }
  if ((r = by('returned'))) {
    return <Todo icon="request" who="you" r={r} tone="warn" title="差し戻されました" sub={`理由：${r.decision_reason ?? ''}`}><Link className="b1" style={btn} to={`/apply?fix=${r.id}`}>直して送る</Link></Todo>
  }
  if ((r = reqs.find((x) => x.status === 'receipt_submitted' && given(x) - (x.used_amount ?? 0) > 0))) {
    return <Todo icon="yen" who="you" r={r} title={`余り${yen(given(r) - (r.used_amount ?? 0))}を会計担当に返してください`} sub={r.title} />
  }
  if ((r = by('approved'))) {
    return <Todo icon="qr" who="you" r={r} title="承認されました。現金を受け取りましょう" sub={`会計担当にQRを見せます　${yen(given(r))}`}><Link className="b1" style={btn} to={`/r/${r.id}`}>QRを表示</Link></Todo>
  }
  const repaid = loans.find((l) => l.lender_id === me && l.status === 'repay_claimed')
  if (repaid) {
    return (
      <Todo icon="loan" who="you" eyebrow="貸し借りの確認" title="返してもらいましたか？" sub={`${nameOf(repaid.borrower_id)}さんが${yen(repaid.amount)}を「返した」と入力しました`}>
        <button className="b1" onClick={() => loanAction('confirm_repaid', repaid, {}, '精算済みにしました')}>受け取った</button>
      </Todo>
    )
  }
  if (quiet) return null
  if (collectTodo > 0) {
    return <Todo icon="collect" who="you" eyebrow="いまやること" title={`集金のお願いが ${collectTodo}件 あります`} sub="すぐ下のカードで、出欠や支払ったことを伝えてください" />
  }
  const pending = reqs.find((x) => x.status === 'pending')
  if (pending) return <Todo icon="clock" tone="calm" who="kaikei" r={pending} eyebrow="待っています" title={pending.title} sub="会計担当が確認しています。承認されるとここに出ます" />
  return (
    <Todo icon="check" tone="calm" eyebrow="いまやること" title="いまやることはありません" sub="部のお金を使うときは、ここから申請します">
      <Link className="b1" style={btn} to="/apply">お金を申請する</Link>
    </Todo>
  )
}

const btn = { lineHeight: '44px', textDecoration: 'none' } as const
