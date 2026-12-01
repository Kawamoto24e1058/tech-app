import { useState, type ReactNode } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { ActionMenu, ErrorBox, FormCard, Icon, Loading, ReasonAction, useToast } from '../components/ui'
import { api, rpc } from '../lib/api'
import { daysAgo, daysUntil, given, md, settlementOf, STATUS_LABEL, toNum, todayISO, yen } from '../lib/format'
import { downloadCsv, toCsv } from '../lib/csv'
import { parseMemberLines } from '../lib/members'
import { useAsync, useMe } from '../lib/hooks'
import sheetScript from '../../sheets/sync.gs?raw'
import { copyText } from '../lib/notice'
import type { FundBalance, LedgerKind, MemberRow, MemberStatus, Req, Role } from '../lib/types'


/** 旧URL（/admin?tab=...）を新しいページへ案内する */
export default function Admin() {
  const [params] = useSearchParams()
  const map: Record<string, string> = {
    queue: '/kaikei/approvals', cash: '/kaikei/approvals?tab=cash', collect: '/collect', funds: '/kaikei/funds',
    recon: '/kaikei/recon', members: '/kaikei/members',
  }
  return <Navigate to={map[params.get('tab') ?? ''] ?? '/kaikei'} replace />
}

function Row({ r, to, right, sub }: { r: Req; to: string; right?: string; sub?: ReactNode }) {
  return (
    <Link className="li" to={to}>
      <span><span className="chip">{r.type === 'advance' ? '補助' : '立替'}</span>{r.title}</span>
      <b>{yen(given(r))}</b>
      <small>{r.applicant?.name}{sub}</small>
      <small className="stale">{right}</small>
    </Link>
  )
}

export function Queue() {
  const me = useMe()
  const list = useAsync(() => api.requestsByStatus(['pending', 'returned']), [])
  if (list.error) return <ErrorBox message={list.error} onRetry={list.reload} />
  if (!list.data) return <Loading />
  const pending = list.data.filter((r) => r.status === 'pending')
  const returned = list.data.filter((r) => r.status === 'returned')
  return (
    <>
      <h3>確認待ち（古い順）</h3>
      {pending.length === 0 && <p className="empty">確認待ちの申請はありません</p>}
      {pending.map((r) => {
        const d = daysAgo(r.created_at)
        return (
          <Link key={r.id} className="li" to={me.canApprove ? `/admin/review/${r.id}` : `/r/${r.id}`}>
            <span><span className="chip">{r.type === 'advance' ? '補助' : '立替'}</span>{r.title}</span>
            <b>{yen(r.amount_requested)}</b>
            <small>{r.applicant?.name}
              {r.applicant_id === me.id && <> <span className="chip w">自分の申請</span></>}
              {r.type === 'reimburse' && r.receipts.length === 0 && <> <span className="chip w">領収書なし</span></>}</small>
            <small className={`stale ${d >= 3 ? 'w' : ''}`}>{d ? `${d}日待ち` : '今日'}</small>
          </Link>
        )
      })}
      {returned.length > 0 && <><h3>差し戻し中</h3>{returned.map((r) => <Row key={r.id} r={r} to={`/r/${r.id}`} sub={`・${r.decision_reason ?? ''}`} />)}</>}
    </>
  )
}

export function Cash() {
  const me = useMe()
  const toast = useToast()
  const list = useAsync(() => api.requestsByStatus(['approved', 'handed', 'received', 'receipt_submitted', 'settled']), [])
  if (list.error) return <ErrorBox message={list.error} onRetry={list.reload} />
  if (!list.data) return <Loading />
  const by = (s: Req['status']) => list.data!.filter((r) => r.status === s)
  const noOriginal = list.data.filter((r) => r.status === 'settled' && r.receipts.some((x) => x.kind === 'paper' && !x.original_received_at))
  const groups: [string, Req[], (r: Req) => string, (r: Req) => string][] = [
    ['現金渡し待ち', by('approved'), (r) => (me.canApprove ? `/admin/hand/${r.id}` : `/r/${r.id}`), () => '渡す ›'],
    ['受け取り確認待ち', by('handed'), (r) => `/r/${r.id}`, () => '部員の操作待ち'],
    ['精算待ち（領収書提出済み）', by('receipt_submitted'), (r) => (me.canApprove ? `/admin/settle/${r.id}` : `/r/${r.id}`), (r) => `余り ${yen(given(r) - (r.used_amount ?? 0))}`],
    ['領収書待ち', by('received'), (r) => `/r/${r.id}`, (r) => (r.receipt_due ? (daysUntil(r.receipt_due) < 0 ? `${-daysUntil(r.receipt_due)}日超過` : `あと${daysUntil(r.receipt_due)}日`) : '')],
  ]
  const shown = groups.filter(([, rows]) => rows.length)
  return (
    <>
      {shown.length === 0 && noOriginal.length === 0 && <p className="empty" style={{ marginTop: 16 }}>対応が必要なものはありません</p>}
      {shown.map(([title, rows, to, right]) => (
        <div key={title}><h3>{title}</h3>{rows.map((r) => <Row key={r.id} r={r} to={to(r)} right={right(r)} />)}</div>
      ))}
      {noOriginal.length > 0 && (
        <>
          <h3>紙の原本が届いていない</h3>
          {noOriginal.map((r) => (
            <div key={r.id} className="li">
              <span>{r.title}</span><b>{yen(r.used_amount ?? given(r))}</b><small>{r.applicant?.name}</small>
              {me.canApprove && <button className="lnk" style={{ padding: 0 }} onClick={async () => {
                try {
                  for (const x of r.receipts.filter((x) => x.kind === 'paper' && !x.original_received_at)) await rpc('mark_original_received', { p_receipt_id: x.id })
                  toast('原本の受け取りを記録しました'); list.reload()
                } catch (e) { toast((e as Error).message) }
              }}>受け取った</button>}
            </div>
          ))}
        </>
      )}
    </>
  )
}

const KIND_LABEL: Record<LedgerKind, string> = {
  income: '入金', reserve: '予約', release: '予約解除', spend: '支出', income_reversal: '入金取消',
  adjust_plus: '調整＋', adjust_minus: '調整−', transfer_in: '繰越受入', transfer_out: '繰越',
}
const PLUS: LedgerKind[] = ['income', 'release', 'adjust_plus', 'transfer_in']

export function Funds() {
  const me = useMe()
  const toast = useToast()
  const balances = useAsync(() => api.balances(), [])
  const ledger = useAsync(() => api.ledger(), [])
  const [fund, setFund] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [cash, setCash] = useState(true)
  const [nf, setNf] = useState({ name: '', kind: 'subsidy' as 'subsidy' | 'club_fee', year: String(new Date().getFullYear()) })
  const [adj, setAdj] = useState({ fund: '', dir: 'minus' as 'plus' | 'minus', amount: '', reason: '', cash: false })
  const [co, setCo] = useState({ from: '', to: '', amount: '', note: '', close: true })
  const [revCash, setRevCash] = useState(true)
  if (balances.error) return <ErrorBox message={balances.error} onRetry={balances.reload} />
  if (!balances.data) return <Loading />
  const reload = () => { balances.reload(); ledger.reload() }
  const run = async (fn: string, args: Record<string, unknown>, msg: string, after?: () => void) => {
    try { await rpc(fn, args); toast(msg); after?.(); reload() } catch (e) { toast((e as Error).message) }
  }
  const all = [...balances.data].sort((a, b) => b.fiscal_year - a.fiscal_year || (a.kind === 'subsidy' ? -1 : 1) - (b.kind === 'subsidy' ? -1 : 1) || a.name.localeCompare(b.name))
  const nameOf = (id: string) => all.find((f) => f.id === id)?.name ?? ''
  const active = all.filter((f) => f.active)
  const inactive = all.filter((f) => !f.active)
  const reversed = new Set((ledger.data ?? []).map((l) => l.corrects_id).filter(Boolean))
  const fromFund = all.find((f) => f.id === co.from)
  const card = (f: FundBalance) => {
    const total = Math.max(f.income + Math.max(0, f.adjusted), 1)
    return (
      <section className="fund" key={f.id} style={f.active ? undefined : { opacity: 0.6 }}>
        <div className="fh"><span>{f.name}</span><small>使える残高</small></div>
        <p className="amt">{yen(f.available)}</p>
        <div className="bar"><i className="sp" style={{ width: `${(f.spent / total) * 100}%` }} /><i className="rs" style={{ width: `${(f.reserved / total) * 100}%` }} /><i className="av" style={{ width: `${(Math.max(0, f.available) / total) * 100}%` }} /></div>
        <div className="lg">
          <div><i className="sp" />支出済み<b>{yen(f.spent)}</b></div>
          <div><i className="rs" />予約中<b>{yen(f.reserved)}</b></div>
          <div><i className="av" />使える残高<b>{yen(f.available)}</b></div>
        </div>
        <div className="lg" style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--line)' }}>
          <div><i />入金<b>{yen(f.income)}</b></div>
          {f.adjusted !== 0 && <div><i />調整・繰越<b>{f.adjusted > 0 ? '+' : '−'}{yen(Math.abs(f.adjusted))}</b></div>}
        </div>
      </section>
    )
  }
  return (
    <>
      {all.length === 0 && <p className="empty" style={{ marginTop: 16 }}>資金がまだ登録されていません。下の「資金を追加」から登録してください。</p>}
      <h3>資金の残高</h3>
      <div className="cardgrid">{active.map(card)}</div>
      {inactive.length > 0 && <details><summary>使わなくなった資金（{inactive.length}）</summary>{inactive.map(card)}</details>}
      <ActionMenu title="操作" items={[
        { key: 'income', icon: 'yen', tone: 'main', title: '入金を記録する', desc: '援助金が振り込まれた・部費を集めたなど、お金が入ったとき', hidden: !me.canApprove, body: (<>
          <label className="fld"><span>資金</span><select value={fund} onChange={(e) => setFund(e.target.value)}>
            <option value="">選んでください</option>{active.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
          <label className="fld"><span>金額（円）</span><input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label className="fld"><span>メモ</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：前期 部費集金" /></label>
          <label className="consent"><input type="checkbox" checked={cash} onChange={(e) => setCash(e.target.checked)} /><span>現金として金庫に入れた（照合の対象にする）</span></label>
          <button className="big" disabled={!fund || !(toNum(amount) > 0)} onClick={() =>
            run('record_income', { p_fund_id: fund, p_amount: toNum(amount), p_note: note, p_into_cash: cash }, '入金を記録しました', () => { setAmount(''); setNote('') })}>記録する</button>
        </>) },
        { key: 'ledger', icon: 'list', title: '台帳を見る・入金を取り消す', desc: '入金・支出のすべての記録。打ち間違えた入金はここで取り消します', body: (<>
        {me.canApprove && <label className="consent" style={{ marginTop: 4 }}><input type="checkbox" checked={revCash} onChange={(e) => setRevCash(e.target.checked)} /><span>入金を取り消すとき、金庫の現金からも差し引く</span></label>}
        {(ledger.data ?? []).slice(0, 60).map((l) => (
          <div key={l.id} style={{ borderBottom: '1px solid var(--line)', padding: '6px 0' }}>
            <div className="lr" style={{ borderBottom: 0, padding: 0 }}>
              <span>{KIND_LABEL[l.kind]}</span>
              <span>{nameOf(l.fund_id)}・{l.note}{l.reason ? `（${l.reason}）` : ''}</span>
              <b>{PLUS.includes(l.kind) ? '+' : '−'}{yen(l.amount)}</b>
            </div>
            {me.canApprove && l.kind === 'income' && !reversed.has(l.id) && (
              <ReasonAction label="この入金を取り消す" confirmLabel="取り消す" placeholder="例：金額の打ち間違い"
                onSubmit={(reason) => run('reverse_income', { p_ledger_id: l.id, p_reason: reason, p_from_cash: revCash }, '入金を取り消しました。正しい額で入金し直してください')} />
            )}
            {l.kind === 'income' && reversed.has(l.id) && <small className="mute">取り消し済み</small>}
          </div>
        ))}
        </>) },
        { key: 'carry', icon: 'move', title: '年度の繰越', desc: '前の年度の残りを新しい年度の資金に移す（年1回）', hidden: !me.canApprove, body: (<>
          <p className="note">先に新しい年度の資金を「資金を追加」で作ってから、残りを移します。援助金の余りは学校への返納が必要な場合があるので、繰り越す前に確認してください。</p>
          <label className="fld"><span>繰り越す元</span><select value={co.from} onChange={(e) => {
            const f = all.find((x) => x.id === e.target.value)
            setCo({ ...co, from: e.target.value, amount: f ? String(Math.max(0, f.available)) : '' })
          }}><option value="">選んでください</option>{active.map((f) => <option key={f.id} value={f.id}>{f.name}（使える {yen(f.available)}）</option>)}</select></label>
          <label className="fld"><span>繰り越す先</span><select value={co.to} onChange={(e) => setCo({ ...co, to: e.target.value })}>
            <option value="">選んでください</option>{active.filter((f) => f.id !== co.from).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
          <label className="fld"><span>金額（円）</span><input inputMode="numeric" value={co.amount} onChange={(e) => setCo({ ...co, amount: e.target.value })} /></label>
          {fromFund && fromFund.reserved > 0 && <p className="err">繰り越す元に、まだ精算していない予約が {yen(fromFund.reserved)} あります。精算が済んでから残りを繰り越すと確実です。</p>}
          <label className="fld"><span>メモ</span><input value={co.note} onChange={(e) => setCo({ ...co, note: e.target.value })} placeholder="例：2026年度の繰越" /></label>
          <label className="consent"><input type="checkbox" checked={co.close} onChange={(e) => setCo({ ...co, close: e.target.checked })} /><span>繰り越したあと、元の資金を使わなくする（承認の候補に出なくなる）</span></label>
          <button className="big" disabled={!co.from || !co.to || !(toNum(co.amount) > 0)} onClick={() =>
            run('carry_over', { p_from: co.from, p_to: co.to, p_amount: toNum(co.amount), p_note: co.note, p_close_from: co.close }, '繰り越しました',
              () => setCo({ from: '', to: '', amount: '', note: '', close: true }))}>繰り越す</button>
        </>) },
        { key: 'fund', icon: 'plus', title: '資金を追加', desc: '新しい年度や、新しい種類のお金の入れ物を作る', hidden: !me.canApprove, body: (<>
          <label className="fld"><span>名前</span><input value={nf.name} onChange={(e) => setNf({ ...nf, name: e.target.value })} placeholder="例：援助金 2026年度 前期" /></label>
          <label className="fld"><span>種類</span><select value={nf.kind} onChange={(e) => setNf({ ...nf, kind: e.target.value as 'subsidy' | 'club_fee' })}><option value="subsidy">援助金</option><option value="club_fee">部費</option></select></label>
          <label className="fld"><span>年度</span><input inputMode="numeric" value={nf.year} onChange={(e) => setNf({ ...nf, year: e.target.value })} /></label>
          <button className="big" disabled={!nf.name.trim()} onClick={async () => {
            try { await api.addFund({ name: nf.name.trim(), kind: nf.kind, fiscal_year: toNum(nf.year) }); toast('追加しました'); setNf({ ...nf, name: '' }); reload() } catch (e) { toast((e as Error).message) }
          }}>追加する</button>
        </>) },
        { key: 'adjust', icon: 'tune', tone: 'quiet', title: '調整を記録する', desc: 'ほかの方法で直せない誤り（端数・紛失など）だけに使います', hidden: !me.canApprove, body: (<>
          <p className="note">入金の打ち間違いは、下の「台帳を見る」から入金を取り消してください。承認や現金渡しの誤りは、その申請の画面から取り消せます。それ以外（精算の誤り、端数、紛失など）をここで直します。</p>
          <label className="fld"><span>資金</span><select value={adj.fund} onChange={(e) => setAdj({ ...adj, fund: e.target.value })}>
            <option value="">選んでください</option>{active.map((f) => <option key={f.id} value={f.id}>{f.name}（使える {yen(f.available)}）</option>)}</select></label>
          <div className="seg" style={{ marginTop: 12 }}>
            <button className={adj.dir === 'minus' ? 'on' : ''} onClick={() => setAdj({ ...adj, dir: 'minus' })}>減らす</button>
            <button className={adj.dir === 'plus' ? 'on' : ''} onClick={() => setAdj({ ...adj, dir: 'plus' })}>増やす</button>
          </div>
          <label className="fld"><span>金額（円）</span><input inputMode="numeric" value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} /></label>
          <label className="fld"><span>理由（記録に残ります）</span><input value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} placeholder="例：11月の精算で使った額を100円多く記録した" /></label>
          <label className="consent"><input type="checkbox" checked={adj.cash} onChange={(e) => setAdj({ ...adj, cash: e.target.checked })} /><span>金庫の現金も{adj.dir === 'plus' ? '増えた' : '減った'}（照合の対象にする）</span></label>
          <button className="big" disabled={!adj.fund || !(toNum(adj.amount) > 0) || !adj.reason.trim()} onClick={() =>
            run('record_adjustment', { p_fund_id: adj.fund, p_direction: adj.dir, p_amount: toNum(adj.amount), p_reason: adj.reason, p_cash: adj.cash }, '調整を記録しました',
              () => setAdj({ ...adj, amount: '', reason: '' }))}>調整を記録する</button>
        </>) },
      ]} />
    </>
  )
}

export function Recon() {
  const me = useMe()
  const toast = useToast()
  const book = useAsync(() => api.cashBook(), [])
  const hist = useAsync(() => api.reconciliations(), [])
  const [actual, setActual] = useState('')
  if (book.error) return <ErrorBox message={book.error} onRetry={book.reload} />
  if (book.data === undefined) return <Loading />
  const diff = actual ? toNum(actual) - book.data : null
  const last = (hist.data ?? [])[0]
  return (
    <>
      <section className="moneycard" style={{ marginTop: 12 }}>
        <span className="mc-kind">帳簿上の金庫の現金（アプリの記録から計算）</span>
        <p className="mc-amt">{yen(book.data)}</p>
        <span className="mc-kind">{last ? `前回の照合：${md(last.created_at)}（${last.actual_amount - last.book_amount === 0 ? '差額なし' : '差額あり'}）` : 'まだ照合したことがありません'}</span>
      </section>
      {me.canApprove && (
        <FormCard n={1} title="金庫の現金を数えて入れる" hint="月に1回。お札と小銭を数え、合計を入れてください">
          <label className="fld"><span>数えた金額（円）</span><input inputMode="numeric" value={actual} onChange={(e) => setActual(e.target.value)} placeholder="例：190330" /></label>
          {diff !== null && (
            <div className={`syncstate ${diff === 0 ? 'ok' : 'warn'}`}>
              <b>{diff === 0 ? '✓ 帳簿と合っています' : `差額 ${diff > 0 ? '+' : '−'}${yen(Math.abs(diff))}（${diff > 0 ? '金庫の方が多い' : '金庫の方が少ない'}）`}</b>
              {diff !== 0 && <small>記録したあと、「残高・入金」の台帳で原因を探してください。見つからないときは「調整を記録する」で直します。</small>}
            </div>
          )}
          <button className="big" disabled={!actual} onClick={async () => {
            try { await rpc('record_reconciliation', { p_actual: toNum(actual) }); toast('照合を記録しました'); setActual(''); hist.reload() } catch (e) { toast((e as Error).message) }
          }}>照合を記録する</button>
        </FormCard>
      )}
      {(hist.data ?? []).length > 0 && (
        <FormCard title="これまでの照合">
          {(hist.data ?? []).map((h) => {
            const d = h.actual_amount - h.book_amount
            return <div className="lr" key={h.id}><span>{md(h.created_at)}</span><span>帳簿 {yen(h.book_amount)}</span><b style={{ color: d ? 'var(--warn)' : undefined }}>{d === 0 ? '差額なし' : `${d > 0 ? '+' : '−'}${yen(Math.abs(d))}`}</b></div>
          })}
        </FormCard>
      )}
    </>
  )
}

export function ExportData() {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const stamp = todayISO()
  const exportCsv = async (kind: 'requests' | 'ledger' | 'cash' | 'loans' | 'income') => {
    setBusy(true)
    try {
      if (kind === 'requests') {
        const [rows, funds] = await Promise.all([api.allRequests(), api.funds()])
        const fname = (id: string) => funds.find((f) => f.id === id)?.name ?? ''
        downloadCsv(`tech-kaikei_requests_${stamp}.csv`, toCsv(
          ['申請日', '申請者', '種類', '品目', '店名', '購入日', '申請額', '渡した額', '使った額', '余りの返却', '資金', '状態', '理由', '学校への提出期限'],
          rows.map((r) => {
            const st = settlementOf(r)
            return [r.created_at.slice(0, 10), r.applicant?.name ?? '', r.type === 'advance' ? '補助申請' : '立替精算', r.title, r.store, r.purchase_date,
              r.amount_requested, r.request_allocations.length ? given(r) : null, r.used_amount, st ? st.returned_amount : null,
              r.request_allocations.map((a) => `${fname(a.fund_id)} ${a.amount}`).join(' / '), STATUS_LABEL[r.status], r.decision_reason, r.school_due]
          })))
      }
      if (kind === 'ledger') {
        const [rows, funds] = await Promise.all([api.ledger(), api.funds()])
        const fname = (id: string) => funds.find((f) => f.id === id)?.name ?? ''
        downloadCsv(`tech-kaikei_ledger_${stamp}.csv`, toCsv(['日時', '資金', '種類', '金額（増減）', 'メモ', '理由'],
          [...rows].reverse().map((l) => [l.created_at.replace('T', ' ').slice(0, 19), fname(l.fund_id), KIND_LABEL[l.kind],
            PLUS.includes(l.kind) ? l.amount : -l.amount, l.note, l.reason])))
      }
      if (kind === 'cash') {
        const rows = await api.cashEntries()
        let bal = 0
        downloadCsv(`tech-kaikei_cash_${stamp}.csv`, toCsv(['日時', '入出', '金額', '残高', 'メモ'],
          rows.map((c) => { bal += c.direction === 'in' ? c.amount : -c.amount; return [c.created_at.replace('T', ' ').slice(0, 19), c.direction === 'in' ? '入' : '出', c.amount, bal, c.note] })))
      }
      if (kind === 'loans') {
        const [rows, names] = await Promise.all([api.loans(), api.memberNames()])
        const n = (id: string | null, ext: string | null) => (id ? names.find((x) => x.id === id)?.name ?? '' : `${ext ?? ''}（外部）`)
        downloadCsv(`tech-kaikei_loans_${stamp}.csv`, toCsv(['登録日', '貸した人', '借りた人', '金額', 'メモ', '状態'],
          rows.map((l) => [l.created_at.slice(0, 10), n(l.lender_id, l.counterparty), n(l.borrower_id, l.counterparty), l.amount, l.note,
            ({ proposed: '確認待ち', approved: '未精算', denied: '取り消し', repay_claimed: '返済確認待ち', settled: '精算済み' } as const)[l.status]])))
      }
      if (kind === 'income') {
        const [rows, funds] = await Promise.all([api.incomeReports(), api.funds()])
        const fname = (id: string | null) => funds.find((f) => f.id === id)?.name ?? ''
        downloadCsv(`tech-kaikei_income_${stamp}.csv`, toCsv(['受け取った日', '種類', 'くれた人・団体', '金額', '受け取り方', '何のお金か', '報告した部員', '状態', '入金先', '差し戻しの理由'],
          rows.map((r) => [r.received_on, r.kind, r.payer, r.amount, r.method === 'cash' ? '現金' : '口座振込', r.purpose, r.reporter?.name ?? '',
            ({ reported: '確認待ち', accepted: '入金済み', rejected: '差し戻し' } as const)[r.status], fname(r.fund_id), r.reason])))
      }
      toast('書き出しました')
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <p className="note" style={{ marginTop: 0 }}>押すとCSVファイルが保存され、Excelやスプレッドシートで開けます。月に1回の控えや、学校への報告に使ってください。</p>
      <section className="amenu"><div className="amenu-list">
          <div className="am-item"><button className="am-head" disabled={busy} onClick={() => exportCsv('requests')}>
            <span className="am-ic"><Icon name="export" size={20} /></span><span className="am-t"><b>申請一覧</b><small>全員の申請と精算の結果</small></span><span className="nv-val">保存</span>
          </button></div>
          <div className="am-item"><button className="am-head" disabled={busy} onClick={() => exportCsv('ledger')}>
            <span className="am-ic"><Icon name="export" size={20} /></span><span className="am-t"><b>資金の台帳</b><small>入金・支出・繰越のすべての記録</small></span><span className="nv-val">保存</span>
          </button></div>
          <div className="am-item"><button className="am-head" disabled={busy} onClick={() => exportCsv('cash')}>
            <span className="am-ic"><Icon name="export" size={20} /></span><span className="am-t"><b>金庫の出納</b><small>金庫の現金の出入りと残高</small></span><span className="nv-val">保存</span>
          </button></div>
          <div className="am-item"><button className="am-head" disabled={busy} onClick={() => exportCsv('loans')}>
            <span className="am-ic"><Icon name="export" size={20} /></span><span className="am-t"><b>貸し借り</b><small>部員どうし・外部との貸し借り</small></span><span className="nv-val">保存</span>
          </button></div>
          <div className="am-item"><button className="am-head" disabled={busy} onClick={() => exportCsv('income')}>
            <span className="am-ic"><Icon name="export" size={20} /></span><span className="am-t"><b>寄付・謝礼</b><small>受け取りの報告と入金先</small></span><span className="nv-val">保存</span>
          </button></div>
      </div></section>
    </>
  )
}

const ROLE_LABEL: Record<Role, string> = { officer: '幹部', treasurer: '会計担当', president: '部長' }

const MEMBER_STATUS: Record<MemberStatus, string> = { 現役: '現役', 引退: 'OB（引退）', 退部: '退部' }

export function Members() {
  const me = useMe()
  const toast = useToast()
  const list = useAsync(() => api.members(), [])
  const [nm, setNm] = useState({ name: '', email: '', grade: '' })
  const [openId, setOpenId] = useState<string | null>(null)
  const [tab, setTab] = useState<MemberStatus>('現役')
  const [bulk, setBulk] = useState('')
  const [mq, setMq] = useState('')
  if (list.error) return <ErrorBox message={list.error} onRetry={list.reload} />
  if (!list.data) return <Loading />
  const save = async (fn: () => Promise<unknown>, msg: string) => {
    try { await fn(); toast(msg); list.reload() } catch (e) { toast((e as Error).message) }
  }
  const k = mq.replace(/\s/g, '').toLowerCase()
  const shown = list.data.filter((m) => (k ? (m.name + m.email + (m.student_id ?? '')).replace(/\s/g, '').toLowerCase().includes(k) : m.status === tab))
  return (
    <>
      {!me.isPresident && <p className="note">名簿と権限の変更は部長だけができます。</p>}
      {me.isPresident && (() => {
        const parsed = parseMemberLines(bulk, list.data!.map((m) => m.email))
        return (
          <ActionMenu items={[
            { key: 'bulk', icon: 'members', tone: 'main', title: 'まとめて追加', desc: '大学に出す名簿（Excel）の行をそのまま貼ると、メールと回生を自動で作ります', body: (<>
              <p className="note">電話番号・フリガナは読み飛ばし、保存しません。大学以外のGoogleアカウントでログインする人は「名前, メール, 学年」の形で書いてください。</p>
              <label className="fld"><span>名簿</span>
                <textarea rows={6} value={bulk} onChange={(e) => setBulk(e.target.value)} placeholder={'1\t部長\t山田 葵\tヤマダ アオイ\t25J0001\t090-…\n田中 陽菜 25J0002\n佐藤 健, sato@gmail.com, 2回生'} /></label>
              {bulk.trim() && (
                <div className="note">
                  <b>{parsed.ok.length}人</b>を追加します。
                  {parsed.duplicates.length > 0 && <>登録済み・重複の {parsed.duplicates.length}件は飛ばします。</>}
                  {parsed.errors.map((e) => <div key={e.line} className="err">{e.line}行目：{e.reason}（{e.text}）</div>)}
                </div>
              )}
              {parsed.ok.length > 0 && (
                <div className="preview">
                  <table>
                    <thead><tr><th>名前</th><th>メール</th><th>学年</th></tr></thead>
                    <tbody>{parsed.ok.map((m) => <tr key={m.email}><td>{m.name}</td><td>{m.email}</td><td>{m.grade ?? '—'}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
              <button className="big" disabled={parsed.ok.length === 0 || parsed.errors.length > 0} onClick={() =>
                save(() => api.addMembers(parsed.ok).then(() => setBulk('')), `${parsed.ok.length}人を追加しました`)}>
                {parsed.errors.length > 0 ? 'エラーの行を直してください' : `${parsed.ok.length}人を追加する`}</button>
            </>) },
            { key: 'one', icon: 'plus', title: '1人だけ追加', desc: '名前とGoogleアカウントのメールを入れて追加', body: (<>
              <label className="fld"><span>名前</span><input value={nm.name} onChange={(e) => setNm({ ...nm, name: e.target.value })} /></label>
              <label className="fld"><span>Googleアカウントのメール</span><input type="email" value={nm.email} onChange={(e) => setNm({ ...nm, email: e.target.value })} placeholder="例：25j0001@andrew.ac.jp" /></label>
              <label className="fld"><span>学年（任意）</span><input value={nm.grade} onChange={(e) => setNm({ ...nm, grade: e.target.value })} placeholder="例：1回生" /></label>
              <button className="big" disabled={!nm.name.trim() || !/@/.test(nm.email)} onClick={() =>
                save(() => api.addMember({ name: nm.name.trim(), email: nm.email, grade: nm.grade.trim() || null, roles: [] }).then(() => setNm({ name: '', email: '', grade: '' })), '追加しました')}>追加する</button>
            </>) },
          ]} />
        )
      })()}
      <h3>部員の一覧</h3>
      <div className="seg">
        {(['現役', '引退', '退部'] as const).map((st) => (
          <button key={st} className={tab === st ? 'on' : ''} onClick={() => { setTab(st); setOpenId(null) }}>{MEMBER_STATUS[st]} {list.data!.filter((m) => m.status === st).length}</button>
        ))}
      </div>
      {list.data.length > 8 && <label className="fld search"><span>名前・メール・学籍番号で探す</span>
        <input value={mq} onChange={(e) => setMq(e.target.value)} placeholder="例：山田、25j" /></label>}
      <div className="mlist">
        {shown.map((m) => (
          <div key={m.id} className={`mitem ${openId === m.id ? 'open' : ''} ${m.status === '退部' ? 'gone' : ''}`}>
            <button className="mhead" aria-expanded={openId === m.id} onClick={() => setOpenId(openId === m.id ? null : m.id)}>
              <span className="mav" aria-hidden="true">{m.name.trim().slice(0, 1)}</span>
              <span className="mtxt">
                <b>{m.name}</b>
                <small>{[m.status === '引退' ? 'OB' : null, m.grade, ...m.titles].filter(Boolean).join('・') || m.email}{!m.user_id ? '・未ログイン' : ''}</small>
              </span>
              {m.roles.length > 0 && <span className="mroles">{(['president', 'treasurer', 'officer'] as Role[]).filter((r) => m.roles.includes(r)).slice(0, 1).map((r) => <em key={r}>{ROLE_LABEL[r]}</em>)}</span>}
              <span className="am-chev" aria-hidden="true">›</span>
            </button>
            {openId === m.id && <MemberEditor m={m} canEdit={me.isPresident} isMe={m.id === me.id} save={save} />}
          </div>
        ))}
      </div>
      {shown.length === 0 && <p className="empty">該当する人はいません</p>}
    </>
  )
}

const ROLE_HELP: Record<Role, string> = {
  officer: '会計のページを見られる。集金を作り、受け取りを記録できる',
  treasurer: '申請の承認・現金渡し・精算・入金ができる',
  president: '名簿と権限を変えられる。会計担当がいないときは代わりに承認できる',
}

/** 名簿の1人分：基本情報・状態・アプリの権限 */
function MemberEditor({ m, canEdit, isMe, save }: { m: MemberRow; canEdit: boolean; isMe: boolean; save: (fn: () => Promise<unknown>, msg: string) => Promise<void> }) {
  const [f, setF] = useState({ name: m.name, grade: m.grade ?? '', sid: m.student_id ?? '', titles: m.titles.join('、') })
  const dirty = f.name !== m.name || f.grade !== (m.grade ?? '') || f.sid !== (m.student_id ?? '') || f.titles !== m.titles.join('、')
  return (
    <div className="medit">
      <p className="note" style={{ margin: '0 0 4px' }}>{m.email}{m.student_id ? `・学籍番号 ${m.student_id}` : ''}・{m.user_id ? 'ログイン済み' : 'まだログインしていません'}</p>
      <FormCard title="基本情報" hint="スプレッドシートと同期している場合、名前はシートの内容で上書きされます">
        <label className="fld"><span>名前</span><input value={f.name} disabled={!canEdit} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="two">
          <label className="fld"><span>学年</span><input value={f.grade} disabled={!canEdit} onChange={(e) => setF({ ...f, grade: e.target.value })} placeholder="例：2回生" /></label>
          <label className="fld"><span>学籍番号</span><input value={f.sid} disabled={!canEdit} onChange={(e) => setF({ ...f, sid: e.target.value })} placeholder="例：25J1151" /></label>
        </div>
        <label className="fld"><span>役職（「、」で区切る）</span><input value={f.titles} disabled={!canEdit} onChange={(e) => setF({ ...f, titles: e.target.value })} placeholder="例：副部長、渉外" /></label>
        {canEdit && <button className="big" disabled={!dirty || !f.name.trim()} onClick={() =>
          save(() => api.updateMember(m.id, { name: f.name.trim(), grade: f.grade.trim() || null, student_id: f.sid.trim().toUpperCase() || null, titles: f.titles.split(/[、,，\s]+/).map((t) => t.trim()).filter(Boolean) }), '保存しました')}>
          {dirty ? '基本情報を保存する' : '変更はありません'}</button>}
      </FormCard>
      <FormCard title="状態" hint="押すとすぐに変わります">
        <div className="seg" style={{ marginTop: 8 }}>
          {(['現役', '引退', '退部'] as const).map((st) => (
            <button key={st} className={m.status === st ? 'on' : ''} disabled={!canEdit || isMe || m.status === st}
              onClick={() => save(() => api.updateMember(m.id, { status: st }), `${MEMBER_STATUS[st]}にしました`)}>{MEMBER_STATUS[st]}</button>
          ))}
        </div>
        <p className="note">{m.status === '現役' ? '部費の対象です。' : m.status === '引退' ? 'OBです。ログインはできますが、部費の対象外です。' : 'ログインできません。過去の記録は残ります。'}{isMe ? '（自分の状態は変えられません）' : ''}</p>
      </FormCard>
      <FormCard title="アプリの権限" hint="役職名とは別です。必要な人にだけ付けてください">
        {(['officer', 'treasurer', 'president'] as Role[]).map((role) => (
          <label key={role} className="opt">
            <input type="checkbox" checked={m.roles.includes(role)} disabled={!canEdit || (isMe && role === 'president')}
              onChange={(e) => save(() => api.updateMember(m.id, { roles: e.target.checked ? [...m.roles, role] : m.roles.filter((x) => x !== role) }), '権限を変更しました')} />
            <span><b>{ROLE_LABEL[role]}</b><small>{ROLE_HELP[role]}</small></span>
          </label>
        ))}
      </FormCard>
    </div>
  )
}

const RULES: { k: string; label: string; unit: string; help: string }[] = [
  { k: 'receipt_due_days', label: '領収書の提出期限', unit: '日', help: '補助申請で現金を受け取ってから、領収書を出すまでの日数' },
  { k: 'undo_minutes', label: '承認を取り消せる時間', unit: '分', help: '承認を押したあと、すぐ取り消せる時間（それ以降は理由つきで取り消し）' },
  { k: 'handover_code_seconds', label: '受け渡しコードの有効時間', unit: '秒', help: '現金を渡すときのQR・6桁コードが切り替わるまでの時間' },
  { k: 'stale_days', label: '承認待ちを知らせるまでの日数', unit: '日', help: 'この日数を過ぎた申請は、ホームや通知で目立たせます' },
]

export function Settings() {
  const me = useMe()
  const toast = useToast()
  const settings = useAsync(() => api.settings(), [])
  return (
    <>
      {settings.error && <ErrorBox message={settings.error} onRetry={settings.reload} />}
      <FormCard n={1} title="申請と精算のルール" hint={me.canApprove ? '入力欄から離れると自動で保存されます' : '変更は会計担当と部長だけができます'}>
        {!settings.data ? <Loading /> : RULES.map(({ k, label, unit, help }) => (
          <label className="fld rule" key={k}><span>{label}</span>
            <div className="unit-in">
              <input inputMode="numeric" defaultValue={settings.data![k]} disabled={!me.canApprove}
                onBlur={async (e) => {
                  const v = toNum(e.target.value)
                  if (v > 0 && v !== settings.data![k]) { try { await api.saveSetting(k, v); toast(`${label}を${v}${unit}にしました`); settings.reload() } catch (err) { toast((err as Error).message) } }
                }} />
              <em>{unit}</em>
            </div>
            <small className="help">{help}</small>
          </label>
        ))}
      </FormCard>
      <SheetSync />
    </>
  )
}

/** スプレッドシート「部員計算」との同期の設定 */
function SheetSync() {
  const me = useMe()
  const toast = useToast()
  const status = useAsync(() => api.sheetStatus(), [])
  const [script, setScript] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const copy = async (text: string) => {
    if (await copyText(text)) { toast('コピーしました。Apps Script に貼ってください'); return true }
    return false
  }
  // 部長が押すと鍵を発行し、接続先と鍵が入ったスクリプトを作ってコピーする
  const makeScript = async () => {
    setBusy(true)
    try {
      const token = await rpc<string>('issue_sheet_token')
      const filled = sheetScript
        .replace('__SUPABASE_URL__', import.meta.env.VITE_SUPABASE_URL ?? '')
        .replace('__PUBLISHABLE_KEY__', import.meta.env.VITE_SUPABASE_ANON_KEY ?? '')
        .replace('__SYNC_TOKEN__', token)
      setScript(filled)
      setConfirm(false)
      status.reload()
      if (!(await copy(filled))) toast('下の「コピーする」を押してください')
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  const s = status.data
  const when = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : null)
  return (
    <FormCard n={2} title="スプレッドシート連携" hint="「テック管理」の「部員計算」と15分ごとに自動で同期します（名前・状態・役職・部費）">
      <div className={`syncstate ${s?.last_sync_at ? 'ok' : ''}`}>
        <b>{s?.last_sync_at ? '✓ 同期しています' : s?.issued_at ? 'まだ同期されていません' : 'まだ設定されていません'}</b>
        <small>{s?.last_sync_at ? `最後の同期：${when(s.last_sync_at)}（${s.last_result ?? ''}）` : '下の手順で設定してください'}</small>
      </div>
      <details className="steps-d" open={!s?.last_sync_at}>
      <summary>{s?.last_sync_at ? '設置の手順を見る（貼り替えるとき）' : '設置の手順'}</summary>
      <ol className="tl setup">
        <li><span className="tl-dot">1</span><div className="tl-body"><b>スクリプトをコピーする（部長）</b>
          <p className="note">接続先と同期の鍵が入った状態でコピーされます。鍵を貼る作業はありません。</p>
          {!me.isPresident ? <p className="note">部長のアカウントで開いてください。</p>
            : script ? <button className="ghost" onClick={() => copy(script)}>もう一度コピーする</button>
            : s?.issued_at && !confirm ? <button className="ghost" onClick={() => setConfirm(true)}>スクリプトをコピー（作り直す）</button>
            : <>
                {s?.issued_at && <p className="dup">作り直すと、前に貼ったスクリプトは使えなくなります。新しいものに貼り替えてください。</p>}
                <button className="big" disabled={busy} onClick={makeScript}>{busy ? '用意しています…' : 'スクリプトをコピー'}</button>
              </>}
        </div></li>
        <li><span className="tl-dot">2</span><div className="tl-body"><b>シートに貼る</b>
          <p className="note">「テック管理」を部（tech）のアカウントで開き、「拡張機能」→「Apps Script」。最初からある文字をすべて消して貼り付け、保存（💾）します。チャットなどには貼らないでください。</p></div></li>
        <li><span className="tl-dot">3</span><div className="tl-body"><b>setup を実行する</b>
          <p className="note">Apps Script の画面上の「▷ 実行」の右の欄で「setup」を選び、「▷ 実行」。Googleの確認画面では「詳細」→「安全ではないページに移動」→「許可」。下の実行ログに「アプリと同期しました」と出れば完了です。以後は15分ごとに自動で同期されます。</p></div></li>
      </ol>
      <p className="note">うまくいかないとき：「ファイル」→「変更履歴」で設置前に戻せます。</p>
      </details>
      <p className="note">元のシートで書き換えるのは「状態」「役職」のセルだけです。部費の状況は「アプリ同期」タブに出ます。電話番号などはアプリに送りません。</p>
    </FormCard>
  )
}
