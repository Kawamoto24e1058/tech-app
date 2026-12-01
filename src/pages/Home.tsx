import { Link } from 'react-router-dom'
import { ErrorBox, FEATURES, Icon, InstallHint, Loading, Steps, TabBar, Todo, useToast, type Feature } from '../components/ui'
import { api, rpc } from '../lib/api'
import { supabase } from '../lib/supabase'
import { MyCollections } from './Collections'
import { daysAgo, daysUntil, given, nextLine, yen } from '../lib/format'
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
  const nameOf = (id: string) => names.data?.find((n) => n.id === id)?.name ?? ''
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
  const tiles: { f: Feature; value: string; hot: boolean }[] = [
    { f: FEATURES.requests, value: open.length ? `進行中 ${open.length}件` : '新しく申請する', hot: false },
    { f: FEATURES.collect, value: toPay ? `払うもの ${toPay}件` : '払うものはなし', hot: toPay > 0 },
    { f: FEATURES.loans, value: openLoans ? `未精算 ${openLoans}件` : '記録はなし', hot: false },
  ]
  if (me.isOfficer) tiles.push({ f: FEATURES.kaikei, value: me.canApprove ? (pendingApprovals ? `承認待ち ${pendingApprovals}件` : '承認待ちなし') : '残高・名簿など', hot: pendingApprovals > 0 })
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
        {me.canApprove && <TreasurerCards me={me.id} queue={queue.data ?? []} />}
        <MemberTodo reqs={reqs} loans={myLoans} me={me.id} nameOf={nameOf} loanAction={loanAction} quiet={me.canApprove} />
        <Link className="big" to="/apply">お金を申請する</Link>
        <nav className={`ftiles n${tiles.length}`} aria-label="機能">
          {tiles.map(({ f, value, hot }) => (
            <Link key={f.to} to={f.to} className={`ftile a-${f.accent} ${hot ? 'hot' : ''}`}>
              <span className="ptile"><Icon name={f.icon} /></span>
              <b>{f.label}</b>
              <small>{value}</small>
            </Link>
          ))}
        </nav>
        <MyCollections memberId={me.id} />
        <InstallHint />
        {open.length > 0 && (
          <>
            <h3>進行中の申請</h3>
            <div className="cardgrid">
              {open.slice(0, 4).map((r) => (
                <Link key={r.id} className="rq" to={`/r/${r.id}`}>
                  <div className="rqh"><span>{r.title}</span><b>{yen(given(r))}</b></div>
                  <Steps r={r} />
                </Link>
              ))}
            </div>
            {open.length > 4 && <Link className="lnk" to="/requests">すべて見る ›</Link>}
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

function TreasurerCards({ me, queue }: { me: string; queue: Req[] }) {
  const pending = queue.filter((r) => r.status === 'pending' && r.applicant_id !== me)
  const oldest = pending.length ? Math.max(...pending.map((r) => daysAgo(r.created_at))) : 0
  return (
    <div style={{ marginBottom: 10 }}>
      <section className={`todo ${oldest >= 3 ? 'warn' : ''}`}>
        <small>会計担当</small>
        <h4>承認待ち {pending.length}件</h4>
        <p>{pending.length ? `最も古いのが${oldest ? oldest + '日前' : '今日'}` : '確認待ちの申請はありません'}</p>
        {pending.length > 0 && <div className="btns"><Link className="b1" style={{ lineHeight: '44px', textDecoration: 'none' }} to="/kaikei/approvals">確認する</Link></div>}
      </section>
      <div className="mini">
        <Link to="/kaikei/approvals?tab=cash"><b>{queue.filter((r) => r.status === 'approved').length}</b>現金渡し待ち</Link>
        <Link to="/kaikei/approvals?tab=cash"><b>{queue.filter((r) => r.status === 'receipt_submitted').length}</b>精算待ち</Link>
      </div>
    </div>
  )
}

type LoanAction = (fn: string, l: Loan, extra: Record<string, unknown>, msg: string) => void

function MemberTodo({ reqs, loans, me, nameOf, loanAction, quiet }: {
  reqs: Req[]; loans: Loan[]; me: string; nameOf: (id: string) => string; loanAction: LoanAction; quiet: boolean
}) {
  const toConfirm = loans.find((l) => l.borrower_id === me && l.status === 'proposed')
  if (toConfirm) {
    return (
      <Todo title="確認してください" sub={`${nameOf(toConfirm.lender_id)}さんから${yen(toConfirm.amount)}を借りましたか？`}>
        <button className="b1" onClick={() => loanAction('respond_loan', toConfirm, { p_accept: true }, '記録しました')}>そうです</button>
        <button className="b2" onClick={() => loanAction('respond_loan', toConfirm, { p_accept: false }, '「確認されていません」と相手に表示されます')}>違います</button>
      </Todo>
    )
  }
  const by = (s: Req['status']) => reqs.find((r) => r.status === s)
  let r: Req | undefined
  if ((r = by('handed'))) {
    return <Todo title="現金を受け取ったら押してください" sub={`${r.title}　${yen(given(r))}`}><Link className="b1" style={btn} to={`/r/${r.id}`}>受け取りを確認</Link></Todo>
  }
  if ((r = by('received'))) {
    const left = r.receipt_due ? daysUntil(r.receipt_due) : 7
    return (
      <Todo tone={left <= 2 ? 'warn' : undefined} title={left < 0 ? `領収書の期限を${-left}日過ぎています` : `領収書を出してください（あと${left}日）`} sub={r.title}>
        <Link className="b1" style={btn} to={`/r/${r.id}`}>領収書を出す</Link>
      </Todo>
    )
  }
  if ((r = by('returned'))) {
    return <Todo title="差し戻されました" sub={`理由：${r.decision_reason ?? ''}`}><Link className="b1" style={btn} to={`/apply?fix=${r.id}`}>直して送る</Link></Todo>
  }
  if ((r = reqs.find((x) => x.status === 'receipt_submitted' && given(x) - (x.used_amount ?? 0) > 0))) {
    return <Todo title={`余り${yen(given(r) - (r.used_amount ?? 0))}を会計担当に返してください`} sub={r.title} />
  }
  if ((r = by('approved'))) {
    return <Todo title="承認されました。現金を受け取ってください" sub={`会計担当にQRを見せます　${yen(given(r))}`}><Link className="b1" style={btn} to={`/r/${r.id}`}>QRを表示</Link></Todo>
  }
  const repaid = loans.find((l) => l.lender_id === me && l.status === 'repay_claimed')
  if (repaid) {
    return (
      <Todo title="返してもらいましたか？" sub={`${nameOf(repaid.borrower_id)}さんが${yen(repaid.amount)}を「返した」と入力しました`}>
        <button className="b1" onClick={() => loanAction('confirm_repaid', repaid, {}, '精算済みにしました')}>受け取った</button>
      </Todo>
    )
  }
  if (quiet) return null
  const pending = reqs.find((x) => x.status === 'pending')
  return <Todo tone="calm" title="いまやることはありません" sub={pending ? nextLine(pending) : undefined} />
}

const btn = { lineHeight: '44px', textDecoration: 'none' } as const
