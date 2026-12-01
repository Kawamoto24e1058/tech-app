import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ErrorBox, FEATURES, Icon, Loading, PageHead, TabBar, useToast } from '../components/ui'
import { api, rpc } from '../lib/api'
import { daysAgo, toNum, yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'
import type { Loan } from '../lib/types'

const CLOSED: Loan['status'][] = ['settled', 'denied']

export default function Loans() {
  const me = useMe()
  const toast = useToast()
  const loans = useAsync(() => api.loans(), [])
  const names = useAsync(() => api.memberNames(), [])
  const nameOf = (id: string | null) => names.data?.find((n) => n.id === id)?.name ?? '—'
  const who = (l: Loan, id: string | null) => (id ? nameOf(id) : `${l.counterparty}（外部）`)
  const act = async (fn: string, l: Loan, extra: Record<string, unknown>, msg: string) => {
    try { await rpc(fn, { p_id: l.id, ...extra }); toast(msg); loans.reload() } catch (e) { toast((e as Error).message) }
  }
  const all = loans.data ?? []
  const mine = all.filter((l) => l.lender_id === me.id || l.borrower_id === me.id)
  const others = all.filter((l) => l.lender_id !== me.id && l.borrower_id !== me.id)

  const row = (l: Loan) => {
    const lend = l.lender_id === me.id
    const other = who(l, lend ? l.borrower_id : l.lender_id)
    const age = daysAgo(l.created_at)
    let state = ''
    let buttons = null
    if (l.counterparty && l.status === 'approved') {
      state = age > 14 ? `未精算・${age}日経過` : '未精算'
      buttons = <>
        <button className="b2" onClick={() => act('confirm_repaid', l, {}, '精算済みにしました')}>{lend ? '返してもらった' : '返した'}</button>
        <button className="lnk" onClick={() => act('cancel_external_loan', l, {}, '取り消しました')}>取り消す</button></>
    } else if (l.status === 'proposed') {
      state = lend ? '相手の確認待ち' : '確認してください'
      if (!lend) buttons = <>
        <button className="b1" onClick={() => act('respond_loan', l, { p_accept: true }, '記録しました')}>そうです</button>
        <button className="b2" onClick={() => act('respond_loan', l, { p_accept: false }, '「確認されていません」と相手に表示されます')}>違います</button></>
    } else if (l.status === 'approved') {
      state = age > 14 ? `未精算・${age}日経過` : '未精算'
      buttons = lend
        ? <button className="b2" onClick={() => act('confirm_repaid', l, {}, '精算済みにしました')}>返してもらった</button>
        : <button className="b2" onClick={() => act('claim_repaid', l, {}, '相手の確認を待っています')}>返した</button>
    } else if (l.status === 'repay_claimed') {
      state = lend ? '「返した」と入力されました' : '相手の確認待ち'
      if (lend) buttons = <button className="b1" onClick={() => act('confirm_repaid', l, {}, '精算済みにしました')}>受け取った</button>
    } else {
      state = l.status === 'denied' ? (lend ? '確認されていません' : '違うと回答') : '精算済み'
    }
    return (
      <div className="lo" key={l.id}>
        <div className="loh"><span>{lend ? '貸した' : '借りた'}：{other}</span><b>{yen(l.amount)}</b></div>
        <p>{l.note || 'メモなし'}・{age ? `${age}日前` : '今日'}・<span style={age > 14 && l.status === 'approved' ? { color: 'var(--warn)' } : undefined}>{state}</span></p>
        {buttons && <div className="btns">{buttons}</div>}
      </div>
    )
  }

  return (
    <>
      <div className="scr top">
        <PageHead f={FEATURES.loans} sub="立て替えたお金を記録します。部員どうしは相手が確認すると成立し、名簿にいない人との記録はすぐ成立します" />
        <Link className="big" to="/loans/new">貸し借りを記録する</Link>
        {loans.error && <ErrorBox message={loans.error} onRetry={loans.reload} />}
        {loans.loading && !loans.data && <Loading />}
        <h3>未精算</h3>
        {mine.filter((l) => !CLOSED.includes(l.status)).map(row)}
        {loans.data && mine.filter((l) => !CLOSED.includes(l.status)).length === 0 && <p className="empty">未精算はありません</p>}
        {mine.some((l) => CLOSED.includes(l.status)) && <details><summary>精算済み・取り消し</summary>{mine.filter((l) => CLOSED.includes(l.status)).map(row)}</details>}
        {me.isOfficer && others.length > 0 && (
          <>
            <h3>部員全体（幹部のみ閲覧）</h3>
            {others.map((l) => (
              <div className="lo" key={l.id}>
                <div className="loh"><span>{who(l, l.lender_id)} → {who(l, l.borrower_id)}</span><b>{yen(l.amount)}</b></div>
                <p>{daysAgo(l.created_at)}日前・{{ proposed: '確認待ち', approved: '未精算', repay_claimed: '返済確認待ち', settled: '精算済み', denied: '取り消し' }[l.status]}</p>
              </div>
            ))}
          </>
        )}
      </div>
      <TabBar />
    </>
  )
}

export function LoanNew() {
  const me = useMe()
  const nav = useNavigate()
  const toast = useToast()
  const names = useAsync(() => api.memberNames(), [])
  const loans = useAsync(() => api.loans(), [])
  const [step, setStep] = useState(1)
  const [to, setTo] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [ext, setExt] = useState(false)
  const [dir, setDir] = useState<'lend' | 'borrow'>('lend')
  const [extName, setExtName] = useState('')

  const recent = [...new Set((loans.data ?? []).filter((l) => l.lender_id === me.id || l.borrower_id === me.id)
    .map((l) => (l.lender_id === me.id ? l.borrower_id : l.lender_id)))]
  const people = (names.data ?? []).filter((n) => n.id !== me.id)
    .sort((a, b) => (recent.includes(b.id) ? 1 : 0) - (recent.includes(a.id) ? 1 : 0))
  const nameOf = (id: string | null) => (ext ? extName.trim() : people.find((n) => n.id === id)?.name ?? '')
  const key = (k: string) => setAmount((a) => (k === '⌫' ? a.slice(0, -1) : (a + k).replace(/^0+/, '').slice(0, 7)))
  const send = async () => {
    setBusy(true)
    try {
      if (ext) {
        await rpc('create_external_loan', { p_direction: dir, p_counterparty: extName.trim(), p_amount: toNum(amount), p_note: note, p_consent: consent })
        toast('記録しました')
      } else {
        await rpc('create_loan', { p_borrower_id: to, p_amount: toNum(amount), p_note: note, p_consent: consent })
        toast(`${nameOf(to)}さんに確認が届きます`)
      }
      nav('/loans', { replace: true })
    } catch (e) {
      toast((e as Error).message)
      setBusy(false)
    }
  }

  let body = null
  let foot = null
  if (step === 1) {
    body = <><p className="q">誰との貸し借りですか？</p>
      <button className="choice ic a-amber" onClick={() => { setExt(true); setStep(10) }}>
        <span className="ptile"><Icon name="loan" /></span>
        <span className="choice-t"><b>名簿にいない人</b><span>OB・他の団体・外部の人など</span></span><span className="chev">›</span>
      </button>
      <h3 style={{ marginTop: 18 }}>部員に貸した</h3>
      {!names.data && <Loading />}
      {people.length > 6 && <label className="fld" style={{ marginTop: 0, marginBottom: 12 }}><span>名前で探す</span>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="例：田中" /></label>}
      {people.filter((p) => !query.trim() || p.name.replace(/\s/g, '').includes(query.replace(/\s/g, ''))).slice(0, query.trim() ? 50 : 12).map((p) => (
        <button key={p.id} className="choice" onClick={() => { setExt(false); setDir('lend'); setTo(p.id); setStep(2) }}>
          <b>{p.name}</b>{recent.includes(p.id) && <span>最近の相手</span>}
        </button>
      ))}
      {!query.trim() && people.length > 12 && <p className="note">ほかの人は名前で探してください</p>}
      <p className="note">部の活動のための立替なら <Link to="/apply">立替精算を申請する ›</Link></p></>
  }
  if (step === 10) {
    body = <><p className="q">名簿にいない人との貸し借り</p>
      <div className="seg">
        <button className={dir === 'lend' ? 'on' : ''} onClick={() => setDir('lend')}>貸した</button>
        <button className={dir === 'borrow' ? 'on' : ''} onClick={() => setDir('borrow')}>借りた</button>
      </div>
      <label className="fld"><span>相手の名前</span><input value={extName} onChange={(e) => setExtName(e.target.value)} placeholder="例：OB 佐々木さん、軽音部 部長" maxLength={60} /></label>
      <p className="note">相手はアプリを使わないので、確認なしで記録されます。返済もあなたが記録します。</p></>
    foot = <button className="big" disabled={!extName.trim()} onClick={() => setStep(2)}>次へ</button>
  }
  if (step === 2) {
    body = <><p className="q">いくら{dir === 'borrow' ? '借りました' : '貸しました'}か？</p>
      <p className="shown">{yen(toNum(amount))}</p>
      <div className="keys">{['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '⌫'].map((k) => <button key={k} onClick={() => key(k)}>{k}</button>)}</div>
      <label className="fld"><span>メモ（任意）</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：昼ごはん" /></label></>
    foot = <button className="big" disabled={!(toNum(amount) > 0)} onClick={() => setStep(3)}>次へ</button>
  }
  if (step === 3) {
    body = <><p className="q">この内容で記録します</p>
      <p className="amt" style={{ fontSize: 44 }}>{yen(toNum(amount))}</p>
      <dl className="kv"><dt>{dir === 'borrow' ? '借りた相手' : '貸した相手'}</dt><dd>{nameOf(to)}{ext && '（外部）'}</dd><dt>メモ</dt><dd>{note || '—'}</dd></dl>
      <p className="note">{ext ? '確認なしでそのまま記録されます' : `${nameOf(to)}さんが「そうです」を押すと記録されます`}</p>
      <label className="consent"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span><b>この記録は幹部にも見えます</b>（トラブル時の確認用）。了解しました</span></label></>
    foot = <button className="big" disabled={!consent || busy} onClick={send}>記録する</button>
  }
  return (
    <>
      <div className="hd"><button className="bk" onClick={() => (step === 10 ? setStep(1) : step === 2 && ext ? setStep(10) : step > 1 ? setStep(step - 1) : nav(-1))}>‹ 戻る</button><b>{step === 10 ? 1 : step}/3</b><span /></div>
      <div className="scr flow">{body}</div>
      {foot && <div className="foot">{foot}</div>}
    </>
  )
}
