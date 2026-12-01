import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Icon, Loading, ReceiptPicker, ReceiptThumb, type IconName, type PickedReceipt } from '../components/ui'
import { api, rpc } from '../lib/api'
import { md, toNum, todayISO, yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'
import type { Category, Receipt, RequestType } from '../lib/types'
import { uploadReceipt } from '../lib/upload'

type Step = 1 | 2 | 3 | 4 | 5 | 'done' | 'personal'
type Draft = {
  type: RequestType | null
  title: string
  amount: string
  store: string
  date: string
  picked: PickedReceipt | null
  existing: Receipt | null
}
const empty = (): Draft => ({ type: null, title: '', amount: '', store: '', date: todayISO(), picked: null, existing: null })
const DRAFT_KEY = 'apply-draft-v1'

function loadDraft(): Draft {
  try {
    const s = localStorage.getItem(DRAFT_KEY)
    if (s) return { ...empty(), ...JSON.parse(s), picked: null, existing: null }
  } catch { /* 下書きが読めなくても新規で始める */ }
  return empty()
}

function guessCategory(cats: Category[], title: string) {
  const name = /電車|バス|運賃|交通|タクシー|切符/.test(title) ? '交通費'
    : /飲|食|懇親|ピザ|弁当|会費/.test(title) ? '会合費' : '備品'
  return cats.find((c) => c.name === name)?.id ?? null
}

export default function Apply() {
  const me = useMe()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const fixId = params.get('fix')
  const [step, setStep] = useState<Step>(fixId ? 4 : 1)
  const [d, setD] = useState<Draft>(() => (fixId ? empty() : loadDraft()))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadingFix, setLoadingFix] = useState(Boolean(fixId))
  const cats = useAsync(() => api.categories(), [])
  const mine = useAsync(() => api.myRequests(me.id), [me.id])

  useEffect(() => {
    if (!fixId) return
    api.request(fixId).then((r) => {
      setD({ type: r.type, title: r.title, amount: String(r.amount_requested), store: r.store ?? '', date: r.purchase_date ?? todayISO(), picked: null, existing: r.receipts[0] ?? null })
      setLoadingFix(false)
    }, (e: Error) => { setErr(e.message); setLoadingFix(false) })
  }, [fixId])

  useEffect(() => {
    if (fixId) return
    try {
      const { picked: _p, existing: _e, ...rest } = d
      localStorage.setItem(DRAFT_KEY, JSON.stringify(rest))
    } catch { /* 保存できない環境では下書きを残さない */ }
  }, [d, fixId])

  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }))
  const go = (s: Step) => { setErr(''); setStep(s); window.scrollTo(0, 0) }
  const back = () => {
    if (step === 'personal') return go(2)
    if (step === 1 || (fixId && step === 4) || typeof step !== 'number') return nav(-1)
    go((step - 1) as Step)
  }
  const next = () => {
    if (!(toNum(d.amount) > 0) || !d.title.trim()) return setErr('品目と金額を入れてください')
    go(((step as number) + 1) as Step)
  }
  const onPicked = (p: PickedReceipt) => {
    set({
      picked: p,
      amount: p.ocr.amount ? String(p.ocr.amount) : d.amount,
      store: p.ocr.store ?? d.store,
      date: p.ocr.date ?? d.date,
    })
    go(4)
  }

  const submit = async () => {
    setBusy(true)
    setErr('')
    try {
      let receipt: Record<string, unknown> | null = null
      if (d.picked) {
        const path = await uploadReceipt(me.id, d.picked.blob)
        receipt = {
          kind: d.picked.kind, file_path: path, amount: d.picked.ocr.amount ?? null,
          store: d.picked.ocr.store ?? null, purchase_date: d.picked.ocr.date ?? null, ocr: { text: d.picked.ocr.text },
        }
      }
      const common = { p_title: d.title.trim(), p_amount: toNum(d.amount), p_store: d.store.trim() || null, p_purchase_date: d.date || null, p_receipt: receipt }
      if (fixId) await rpc('resubmit_request', { p_id: fixId, ...common })
      else await rpc('submit_request', { p_type: d.type, p_category_id: guessCategory(cats.data ?? [], d.title), ...common })
      try { localStorage.removeItem(DRAFT_KEY) } catch { /* 無視 */ }
      go('done')
    } catch (e) {
      setErr((e as Error).message + '（入力内容はこの端末に残っています）')
    } finally {
      setBusy(false)
    }
  }

  if (loadingFix) return <Loading />

  if (step === 'done') {
    return (
      <div className="scr flow center top">
        <div className="okmark">✓</div>
        <p className="q">送信しました</p>
        <p>承認されると、ホームでお知らせします。</p>
        <Link className="big" to="/" replace>ホームへ</Link>
      </div>
    )
  }
  if (step === 'personal') {
    return (
      <>
        <div className="hd"><button className="bk" onClick={back}>‹ 戻る</button><b /><span /></div>
        <div className="scr flow">
          <p className="q">個人の買い物は、部のお金では精算できません</p>
          <p>部員同士で立て替えたお金なら、貸し借りとして記録できます。</p>
          <Link className="big" to="/loans/new" replace>貸し借りを記録する</Link>
          <Link className="ghost center" style={{ lineHeight: '46px', textDecoration: 'none' }} to="/" replace>ホームへ戻る</Link>
        </div>
      </>
    )
  }

  const adv = d.type === 'advance'
  const dup = (mine.data ?? []).some((r) => r.id !== fixId && r.status !== 'withdrawn' && r.amount_requested === toNum(d.amount)
    && (r.store ?? '') === d.store.trim() && (r.purchase_date ?? '') === d.date)
  const option = (label: string, onClick: () => void, sub?: string, icon?: IconName, accent = 'blue') => (
    <button className={`choice ${icon ? 'ic' : ''} a-${accent}`} onClick={onClick}>
      {icon && <span className="ptile"><Icon name={icon} /></span>}
      <span className="choice-t"><b>{label}</b>{sub && <span>{sub}</span>}</span>
      <span className="chev">›</span>
    </button>
  )
  let body = null
  let foot = null
  if (step === 1) {
    body = <><p className="q">いつのお金ですか？</p>
      {option('これから買う', () => { set({ type: 'advance' }); go(2) }, '先にお金を受け取る', 'cart')}
      {option('もう買った', () => { set({ type: 'reimburse' }); go(2) }, '立て替えた分を返してもらう', 'receipt')}
      <p className="note" style={{ margin: '18px 0 8px' }}>使うのではなく、受け取ったとき</p>
      {option('お金をもらった', () => nav('/income/new'), '寄付・謝礼・協賛などを報告する', 'yen', 'green')}</>
  }
  if (step === 2) {
    body = <><p className="q">何のために使いますか？</p>
      {option('部の活動', () => go(3), '備品・交通費など', 'collect')}
      {option('個人の買い物', () => go('personal'), undefined, 'bag', 'amber')}
      {option('部員との貸し借り', () => nav('/loans/new', { replace: true }), undefined, 'loan', 'amber')}</>
  }
  if (step === 3 && adv) {
    body = <><p className="q">何をいくらで買いますか？</p>
      <label className="fld"><span>品目</span><input value={d.title} onChange={(e) => set({ title: e.target.value })} placeholder="例：はんだごてセット" /></label>
      <label className="fld"><span>見積金額（円）</span><input className="amtin" inputMode="numeric" value={d.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="0" /></label>
      <label className="fld"><span>買う予定の店（任意）</span><input value={d.store} onChange={(e) => set({ store: e.target.value })} /></label></>
    foot = <button className="big" onClick={next}>次へ</button>
  }
  if (step === 3 && !adv) {
    body = <><p className="q">領収書を出してください</p>
      <ReceiptPicker onPicked={onPicked} extra={option('あとで出す', () => { set({ picked: null }); go(4) }, '承認の前に添付してください', 'clock')} /></>
  }
  if (step === 4) {
    const ocr = d.picked?.ocr
    body = <><p className="q">内容を確かめてください</p>
      {d.picked && !ocr?.ok && <div className="fail"><b>うまく読めませんでした。</b>手で入力してください。<br />明るい場所で真上から撮ると読めます。</div>}
      {ocr?.ok && <p className="note" style={{ margin: '0 0 10px' }}>違うところだけ直してください</p>}
      <div className="chk">
        <div className="th">
          {d.picked?.preview ? <img src={d.picked.preview} alt="領収書" /> : d.picked ? <div className="norec">PDF</div> : <ReceiptThumb receipt={d.existing} estimate={adv} />}
        </div>
        <div>
          <label className="fld" style={{ margin: 0 }}><span>{adv ? '見積金額' : '金額'}（円）</span>
            <input className="amtin" inputMode="numeric" value={d.amount} onChange={(e) => set({ amount: e.target.value })} /></label>
          <label className="fld"><span>日付</span><input type="date" value={d.date} onChange={(e) => set({ date: e.target.value })} /></label>
        </div>
      </div>
      <label className="fld"><span>品目</span><input value={d.title} onChange={(e) => set({ title: e.target.value })} placeholder="何を買ったか" /></label>
      <label className="fld"><span>店名</span><input value={d.store} onChange={(e) => set({ store: e.target.value })} /></label>
      {fixId && !adv && !d.picked && <ReceiptPicker onPicked={onPicked} />}</>
    foot = <button className="big" onClick={next}>次へ</button>
  }
  if (step === 5) {
    body = <><p className="q">この内容で送ります</p>
      <p className="amt" style={{ fontSize: 48 }}>{yen(toNum(d.amount))}</p>
      <dl className="kv">
        <dt>品目</dt><dd>{d.title}</dd>
        <dt>日付</dt><dd>{md(d.date)}</dd>
        {!adv && !d.picked && !d.existing && <><dt>領収書</dt><dd>あとで添付</dd></>}
      </dl>
      {dup && <div className="dup">同じ日付・金額・店名の申請がすでにあります。二重に送っていないか確かめてください。</div>}</>
    foot = <button className="big" onClick={submit} disabled={busy}>{busy ? '送信しています…' : '送信する'}</button>
  }
  const n = step as number
  return (
    <>
      <div className="hd"><button className="bk" onClick={back}>‹ 戻る</button><b>{n}/5</b><button className="bk r" onClick={() => nav('/', { replace: true })}>やめる</button></div>
      <ol className="stepper" aria-label={`${n}/5`}>
        {['いつ', '何のため', d.type === 'advance' ? '見積もり' : '領収書', '確認', '送信'].map((l, k) => (
          <li key={l} className={k + 1 < n ? 'done' : k + 1 === n ? 'now' : ''}><i>{k + 1 < n ? '✓' : k + 1}</i><span>{l}</span></li>
        ))}
      </ol>
      <div className="scr flow">{body}{err && <p className="err">{err}</p>}</div>
      {foot && <div className="foot">{foot}</div>}
    </>
  )
}
