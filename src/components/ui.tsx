import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { receiptUrl } from '../lib/api'
import { stepIndex, turnOf, type Turn } from '../lib/format'
import { useMe } from '../lib/hooks'
import { readReceipt, type OcrProgress, type OcrResult } from '../lib/ocr'
import type { Receipt, Req } from '../lib/types'
import { prepareImage } from '../lib/upload'

export function Header({ title, back = -1, right }: { title: string; back?: string | number; right?: ReactNode }) {
  const nav = useNavigate()
  return (
    <div className="hd">
      <button className="bk" onClick={() => (typeof back === 'number' ? nav(back) : nav(back))}>‹ 戻る</button>
      <b>{title}</b>
      {right ?? <span />}
    </div>
  )
}

/** 機能ごとのアイコン（線で描く。色は currentColor） */
export const icons = {
  home: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  request: <><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5M9 12h6M9 16h4" /></>,
  collect: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8" /><circle cx="17.5" cy="10" r="2.6" /><path d="M16 14.6c2.5-.2 4.3 1.3 4.8 4" /></>,
  loan: <path d="M4 8h14l-3-3M20 16H6l3 3" />,
  kaikei: <><path d="M3 9l9-5 9 5" /><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" /></>,
  approve: <><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.7 2.7L16 9.8" /></>,
  funds: <><rect x="3" y="6" width="18" height="13" rx="2.5" /><path d="M3 10h18" /><circle cx="16.5" cy="14.5" r="1.4" /></>,
  recon: <><rect x="4" y="4" width="16" height="16" rx="3" /><circle cx="12" cy="12" r="3.5" /><path d="M12 8.5V6M15.5 12H18" /></>,
  members: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.8-4 3.6-6 7-6s6.2 2 7 6" /></>,
  export: <><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" /><path d="M5 19h14" /></>,
  cart: <><path d="M3 4h2.2l2.2 10.2a1.5 1.5 0 0 0 1.5 1.2h8.3a1.5 1.5 0 0 0 1.5-1.1L20.5 8H6.3" /><circle cx="9.5" cy="19.5" r="1.3" /><circle cx="17" cy="19.5" r="1.3" /></>,
  receipt: <><path d="M6 3h12v18l-2-1.3-2 1.3-2-1.3-2 1.3-2-1.3L6 21z" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
  bag: <><path d="M5 8h14l-1 12H6z" /><path d="M9 8V6.5a3 3 0 0 1 6 0V8" /></>,
  camera: <><path d="M4 8h3l1.6-2.5h6.8L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.6" /></>,
  file: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  yen: <path d="M6 4l6 8 6-8M12 12v8M8 13h8M8 16.5h8" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  list: <><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></>,
  move: <><path d="M4 12h14M14 7l5 5-5 5" /></>,
  tune: <><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>,
  out: <><path d="M12 20V9M7.5 13.5 12 9l4.5 4.5" /><path d="M5 5h14" /></>,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  user: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.8-4 3.6-6 7-6s6.2 2 7 6" /></>,
  qr: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></>,
}
export type IconName = keyof typeof icons
export const Icon = ({ name, size = 24 }: { name: IconName; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[name]}</svg>
)

/** 機能の一覧。色（accent）で機能を見分けられるようにする */
export type Feature = { to: string; label: string; icon: IconName; accent: string; desc: string; officer?: boolean; approver?: boolean }
export const FEATURES: Record<string, Feature> = {
  home: { to: '/', label: 'ホーム', icon: 'home', accent: 'blue', desc: 'いまやることと、申請の入口' },
  requests: { to: '/requests', label: '申請', icon: 'request', accent: 'blue', desc: '部のお金を使う申請と、その進み具合' },
  collect: { to: '/collect', label: '集金', icon: 'collect', accent: 'green', desc: '打ち上げ・合宿・部費などの集金' },
  loans: { to: '/loans', label: '貸し借り', icon: 'loan', accent: 'amber', desc: '部員どうしで立て替えたお金の記録' },
  kaikei: { to: '/kaikei', label: '会計', icon: 'kaikei', accent: 'teal', desc: '幹部向けの会計の機能', officer: true },
  approvals: { to: '/kaikei/approvals', label: '承認・精算', icon: 'approve', accent: 'teal', desc: '申請の承認、現金渡し、精算', officer: true },
  funds: { to: '/kaikei/funds', label: '残高・入金', icon: 'funds', accent: 'teal', desc: '資金ごとの残高、入金、繰越', officer: true },
  recon: { to: '/kaikei/recon', label: '金庫の照合', icon: 'recon', accent: 'teal', desc: '帳簿と金庫の現金を月に1回合わせる', officer: true },
  members: { to: '/kaikei/members', label: '名簿', icon: 'members', accent: 'teal', desc: '部員の登録とロール', officer: true },
  export: { to: '/kaikei/export', label: '書き出し', icon: 'export', accent: 'teal', desc: 'CSVで記録を保存・報告', officer: true },
  year: { to: '/kaikei/year', label: '年度の切り替え', icon: 'clock', accent: 'teal', desc: '4月にやること（回生・OB・権限・繰越・部費）', officer: true },
  settings: { to: '/kaikei/settings', label: '設定', icon: 'settings', accent: 'teal', desc: '期限や取り消しできる時間', officer: true },
}

export function TabBar() {
  const me = useMe()
  const main = [FEATURES.home, FEATURES.requests, FEATURES.collect, FEATURES.loans]
  const kaikei = [FEATURES.approvals, FEATURES.funds, FEATURES.recon, FEATURES.members, FEATURES.export, FEATURES.year, FEATURES.settings]
  const link = (f: Feature, cls = '') => (
    <NavLink key={f.to + cls} to={f.to} end={f.to === '/' || f.to === '/kaikei'} className={({ isActive }) => `${cls} a-${f.accent} ${isActive ? 'active' : ''}`}>
      <Icon name={f.icon} /><span>{f.label}</span>
    </NavLink>
  )
  return (
    <nav className="tabs">
      <span className="brand"><img src="/icon.svg" alt="" />テック部 会計</span>
      <span className="group">みんな</span>
      {main.map((f) => link(f))}
      {me.isOfficer && link(FEATURES.kaikei, 'mob-only')}
      {me.isOfficer && <NavLink to="/kaikei" end className="group desk-only">会計（幹部）</NavLink>}
      {me.isOfficer && kaikei.map((f) => link(f, 'desk-only'))}
    </nav>
  )
}

/** ページの見出し：機能のアイコンと色、何ができるページかを1行で */
export function PageHead({ f, title, sub, back, right }: { f: Feature; title?: string; sub?: string; back?: string; right?: ReactNode }) {
  const nav = useNavigate()
  return (
    <header className={`phead a-${f.accent}`}>
      {back && <button className="bk" style={{ padding: '0 0 10px' }} onClick={() => nav(back)}>‹ {f.officer && back === '/kaikei' ? '会計' : '戻る'}</button>}
      <div className="phead-row">
        <span className="ptile"><Icon name={f.icon} size={26} /></span>
        <div style={{ flex: 1 }}>
          <h1>{title ?? f.label}</h1>
          <p>{sub ?? f.desc}</p>
        </div>
        {right}
      </div>
    </header>
  )
}

/** 点と線の進み具合（カード用） */
export function Steps({ r, light }: { r: Req; light?: boolean }) {
  const { names, i } = stepIndex(r)
  return (
    <ol className={`dots ${light ? 'light' : ''}`} aria-label={`進み具合：${names[Math.min(i, names.length - 1)]}`}>
      {names.map((n, k) => (
        <li key={n} className={k < i ? 'done' : k === i ? 'now' : ''}><i />{n}</li>
      ))}
    </ol>
  )
}

/** 「あなたの番」「会計の番」の札 */
export type Perspective = 'applicant' | 'kaikei' | 'other'
export function TurnBadge({ who, view = 'applicant' }: { who: Turn['who']; view?: Perspective }) {
  if (who === 'done') return <span className="turn done">完了</span>
  const mineTurn = (who === 'you' && view === 'applicant') || (who === 'kaikei' && view === 'kaikei')
  const label = mineTurn ? 'あなたの番' : who === 'you' ? '申請者の番' : '会計の番'
  return <span className={`turn ${mineTurn ? 'you' : 'wait'}`}>{label}</span>
}

const KAIKEI_ACTION: Partial<Record<Req['status'], string>> = {
  pending: '内容を確かめて、承認・差し戻しをする',
  approved: '申請者のQRを読み取って、現金を渡す',
  handed: '申請者が「受け取りました」を押すのを待っています',
  receipt_submitted: '領収書と余りを受け取って、精算する',
}

/** 縦のタイムライン（申請の詳細用）。今の段階に札と、やることを出す */
export function Timeline({ r, children, view = 'applicant' }: { r: Req; children?: ReactNode; view?: Perspective }) {
  const { names, i } = stepIndex(r)
  const turn = turnOf(r)
  const action = view === 'kaikei' ? (KAIKEI_ACTION[r.status] ?? turn.action) : turn.action
  const stopped = r.status === 'rejected' || r.status === 'withdrawn'
  return (
    <ol className="tl">
      {names.map((n, k) => {
        const state = stopped ? (k < i ? 'done' : 'off') : k < i ? 'done' : k === i ? 'now' : 'off'
        return (
          <li key={n} className={state}>
            <span className="tl-dot">{state === 'done' ? <Icon name="check" size={16} /> : k + 1}</span>
            <div className="tl-body">
              <div className="tl-head"><b>{n}</b>{state === 'now' && <TurnBadge who={turn.who} view={view} />}</div>
              {state === 'now' && <p>{action}</p>}
              {state === 'now' && children}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** 丸いアイコンの動作ボタン（銀行アプリの「振込」「支払い」のような） */
export function QuickActions({ items }: { items: { to: string; label: string; icon: IconName; accent: string; badge?: number }[] }) {
  return (
    <nav className="qa" aria-label="よく使う操作">
      {items.map((it) => (
        <Link key={it.to + it.label} to={it.to} className={`a-${it.accent}`}>
          <span className="qa-ic"><Icon name={it.icon} size={26} />{it.badge ? <em>{it.badge}</em> : null}</span>
          <span>{it.label}</span>
        </Link>
      ))}
    </nav>
  )
}

/** ホームの「次の一手」カード：やること1つ、ボタン、進み具合 */
export function Todo({ title, sub, children, tone, icon = 'check', r, eyebrow = 'いまやること', who }: {
  title: ReactNode; sub?: ReactNode; children?: ReactNode; tone?: 'warn' | 'calm'; icon?: IconName; r?: Req; eyebrow?: string; who?: Turn['who']
}) {
  return (
    <section className={`todo hero ${tone ?? ''}`}>
      <div className="hero-top">
        <span className="hero-ic"><Icon name={icon} size={24} /></span>
        <small>{eyebrow}</small>
        {who && <TurnBadge who={who} />}
      </div>
      <h4>{title}</h4>
      {sub && <p>{sub}</p>}
      {r && <Steps r={r} light={tone !== 'calm'} />}
      {children && <div className="btns">{children}</div>}
    </section>
  )
}

export const Loading = ({ label = '読み込んでいます…' }: { label?: string }) => (
  <div className="load"><div className="spin" />{label}</div>
)
export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="fail">
      <b>うまく読み込めませんでした。</b><br />{message}
      {onRetry && <button className="lnk" onClick={onRetry}>もう一度読み込む</button>}
    </div>
  )
}

export function ReceiptThumb({ receipt, estimate }: { receipt?: Receipt | null; estimate?: boolean }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (receipt?.file_path) receiptUrl(receipt.file_path).then(setUrl)
  }, [receipt?.file_path])
  if (!receipt) return <div className="norec">{estimate ? <>見積もり<br />購入後に<br />領収書</> : <>領収書<br />まだ</>}</div>
  if (!receipt.file_path) return <div className="norec">{receipt.kind === 'paper' ? '紙の領収書' : '電子領収書'}</div>
  if (!url) return <div className="norec">読み込み中</div>
  if (receipt.file_path.endsWith('.pdf')) return <a className="norec" href={url} target="_blank" rel="noreferrer">PDFを開く</a>
  return <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="領収書" /></a>
}

export type PickedReceipt = { blob: Blob; kind: 'paper' | 'electronic'; preview: string | null; ocr: OcrResult }

/** 撮影 / ファイル選択 → 縮小 → 読み取り */
export function ReceiptPicker({ onPicked, extra }: { onPicked: (p: PickedReceipt) => void; extra?: ReactNode }) {
  const [reading, setReading] = useState<OcrProgress | null>(null)
  const pick = async (file: File | undefined) => {
    if (!file) return
    setReading({ label: '画像を準備しています', percent: null })
    const pdf = file.type === 'application/pdf'
    const blob = pdf ? file : await prepareImage(file)
    const ocr = await readReceipt(blob, setReading)
    setReading(null)
    onPicked({ blob, kind: pdf ? 'electronic' : 'paper', preview: pdf ? null : URL.createObjectURL(blob), ocr })
  }
  if (reading) {
    return (
      <div className="load">
        <div className="spin" />
        <b style={{ color: 'var(--ink)' }}>{reading.label}{reading.percent != null ? `　${reading.percent}%` : '…'}</b>
        {reading.percent != null && <div className="bar" style={{ width: '70%', margin: 0 }}><i className="av" style={{ width: `${reading.percent}%` }} /></div>}
        <span style={{ fontSize: 14 }}>読み取れなかったときは、手で入力できます</span>
      </div>
    )
  }
  return (
    <>
      <label className="choice ic a-blue">
        <input type="file" hidden accept="image/*" capture="environment" onChange={(e) => pick(e.target.files?.[0])} />
        <span className="ptile"><Icon name="camera" /></span>
        <span className="choice-t"><b>撮影する</b><span>金額などを自動で読み取ります</span></span><span className="chev">›</span>
      </label>
      <label className="choice ic a-blue">
        <input type="file" hidden accept="image/*,application/pdf" onChange={(e) => pick(e.target.files?.[0])} />
        <span className="ptile"><Icon name="file" /></span>
        <span className="choice-t"><b>ファイルから選ぶ</b><span>PDF・画像</span></span><span className="chev">›</span>
      </label>
      {extra}
    </>
  )
}

type Toast = { msg: string; undo?: () => void }
const ToastCtx = createContext<(msg: string, undo?: () => void) => void>(() => {})
export const useToast = () => useContext(ToastCtx)
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const show = useCallback((msg: string, undo?: () => void) => {
    window.clearTimeout(timer.current)
    setToast({ msg, undo })
    timer.current = window.setTimeout(() => setToast(null), undo ? 10000 : 3500)
  }, [])
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {toast && (
        <div className="toast" role="status">
          <span>{toast.msg}</span>
          {toast.undo && <button onClick={() => { const u = toast.undo; setToast(null); u?.() }}>元に戻す</button>}
        </div>
      )}
    </ToastCtx.Provider>
  )
}

/** 理由を書いてから実行する、取り消し系の操作 */
export function ReasonAction({ label, confirmLabel, placeholder, extra, onSubmit }: {
  label: string; confirmLabel: string; placeholder?: string; extra?: ReactNode
  onSubmit: (reason: string) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  if (!open) return <button className="ghost dang" onClick={() => setOpen(true)}>{label}</button>
  return (
    <div className="sug" style={{ marginTop: 10 }}>
      <label className="fld" style={{ marginTop: 0 }}><span>理由（記録に残ります）</span>
        <textarea rows={2} value={reason} placeholder={placeholder} onChange={(e) => setReason(e.target.value)} /></label>
      {extra}
      <div className="two" style={{ marginTop: 10 }}>
        <button className="ghost" onClick={() => { setOpen(false); setReason('') }}>やめる</button>
        <button className="ghost dang" disabled={busy || !reason.trim()} onClick={async () => {
          setBusy(true)
          try { await onSubmit(reason.trim()); setOpen(false); setReason('') } finally { setBusy(false) }
        }}>{confirmLabel}</button>
      </div>
    </div>
  )
}

/** ホーム画面に追加していない人に、一度だけ追加の手順を出す */
export function InstallHint() {
  const KEY = 'install-hint-dismissed'
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true)
  const [hidden, setHidden] = useState(() => {
    try { return standalone || localStorage.getItem(KEY) === '1' } catch { return standalone }
  })
  if (hidden) return null
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
  const android = /Android/.test(navigator.userAgent)
  if (!ios && !android) return null
  const close = () => { try { localStorage.setItem(KEY, '1') } catch { /* 保存できなくても閉じる */ } setHidden(true) }
  return (
    <section className="todo calm install" style={{ marginTop: 10 }}>
      <div>
        <small>おすすめ</small>
        <h4 style={{ fontSize: 17 }}>ホーム画面に追加すると、アプリのように開けます</h4>
        <p>{ios ? 'Safariの下の共有ボタン（□に↑）→「ホーム画面に追加」' : 'Chromeの右上の︙ →「アプリをインストール」または「ホーム画面に追加」'}</p>
      </div>
      <button className="lnk" style={{ padding: 0, flex: 'none' }} onClick={close}>閉じる</button>
    </section>
  )
}

/** 入力のまとまり：番号・見出し・ひとこと説明つきのカード */
export function FormCard({ n, title, hint, children, aside }: { n?: number | string; title: string; hint?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="fcard">
      <header className="fcard-h">
        {n != null && <span className="fcard-n">{n}</span>}
        <div className="fcard-t"><b>{title}</b>{hint && <small>{hint}</small>}</div>
        {aside}
      </header>
      <div className="fcard-b">{children}</div>
    </section>
  )
}

/** 画面の中の区切り：「あなたの支払い」「幹部の管理」など */
export function ZoneHead({ icon, title, sub }: { icon: IconName; title: string; sub?: string }) {
  return (
    <div className="zone">
      <span className="zone-ic"><Icon name={icon} size={18} /></span>
      <div><b>{title}</b>{sub && <small>{sub}</small>}</div>
    </div>
  )
}

export type ActionItem = { key: string; icon: IconName; title: string; desc: string; body: ReactNode; tone?: 'main' | 'quiet'; hidden?: boolean }
/** 操作メニュー：アイコン・名前・説明を並べ、押したものだけその場で開く */
export function ActionMenu({ title, items, defaultOpen }: { title?: string; items: ActionItem[]; defaultOpen?: string }) {
  const [open, setOpen] = useState<string | null>(defaultOpen ?? null)
  const shown = items.filter((i) => !i.hidden)
  if (shown.length === 0) return null
  return (
    <section className="amenu">
      {title && <h3>{title}</h3>}
      <div className="amenu-list">
        {shown.map((i) => (
          <div key={i.key} className={`am-item ${open === i.key ? 'open' : ''} ${i.tone ?? ''}`}>
            <button className="am-head" aria-expanded={open === i.key} onClick={() => setOpen(open === i.key ? null : i.key)}>
              <span className="am-ic"><Icon name={i.icon} size={20} /></span>
              <span className="am-t"><b>{i.title}</b><small>{i.desc}</small></span>
              <span className="am-chev" aria-hidden="true">›</span>
            </button>
            {open === i.key && <div className="am-body">{i.body}</div>}
          </div>
        ))}
      </div>
    </section>
  )
}

export type NavItem = { to: string; icon: IconName; title: string; desc?: string; value?: string; badge?: number; tone?: 'main' | 'quiet' }
/** 画面への入口の一覧：アイコン・名前・説明・右に数字。押すとその画面へ */
export function NavList({ title, items }: { title?: string; items: NavItem[] }) {
  if (items.length === 0) return null
  return (
    <section className="amenu">
      {title && <h3>{title}</h3>}
      <div className="amenu-list">
        {items.map((i) => (
          <div key={i.to + i.title} className={`am-item ${i.tone ?? ''}`}>
            <Link className="am-head navrow" to={i.to}>
              <span className="am-ic"><Icon name={i.icon} size={20} /></span>
              <span className="am-t"><b>{i.title}</b>{i.desc && <small>{i.desc}</small>}</span>
              {i.value && <span className="nv-val">{i.value}</span>}
              {i.badge ? <span className="nv-badge">{i.badge}</span> : null}
              <span className="am-chev" aria-hidden="true">›</span>
            </Link>
          </div>
        ))}
      </div>
    </section>
  )
}
