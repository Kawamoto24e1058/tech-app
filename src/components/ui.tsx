import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { receiptUrl } from '../lib/api'
import { stepIndex } from '../lib/format'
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
  collect: { to: '/collect', label: '集金', icon: 'collect', accent: 'green', desc: '打ち上げや合宿などの参加費' },
  loans: { to: '/loans', label: '貸し借り', icon: 'loan', accent: 'amber', desc: '部員どうしで立て替えたお金の記録' },
  kaikei: { to: '/kaikei', label: '会計', icon: 'kaikei', accent: 'teal', desc: '幹部向けの会計の機能', officer: true },
  approvals: { to: '/kaikei/approvals', label: '承認・精算', icon: 'approve', accent: 'teal', desc: '申請の承認、現金渡し、精算', officer: true },
  funds: { to: '/kaikei/funds', label: '残高・入金', icon: 'funds', accent: 'teal', desc: '資金ごとの残高、入金、繰越', officer: true },
  recon: { to: '/kaikei/recon', label: '金庫の照合', icon: 'recon', accent: 'teal', desc: '帳簿と金庫の現金を月に1回合わせる', officer: true },
  members: { to: '/kaikei/members', label: '名簿', icon: 'members', accent: 'teal', desc: '部員の登録とロール', officer: true },
  export: { to: '/kaikei/export', label: '書き出し', icon: 'export', accent: 'teal', desc: 'CSVで記録を保存・報告', officer: true },
  settings: { to: '/kaikei/settings', label: '設定', icon: 'settings', accent: 'teal', desc: '期限や取り消しできる時間', officer: true },
}

export function TabBar() {
  const me = useMe()
  const main = [FEATURES.home, FEATURES.requests, FEATURES.collect, FEATURES.loans]
  const kaikei = [FEATURES.approvals, FEATURES.funds, FEATURES.recon, FEATURES.members, FEATURES.export, FEATURES.settings]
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

export function Steps({ r }: { r: Req }) {
  const { names, i } = stepIndex(r)
  return (
    <div className="steps">
      {names.map((n, k) => <i key={n} className={k < i ? 'done' : k === i ? 'now' : ''}>{n}</i>)}
    </div>
  )
}

export function Todo({ title, sub, children, tone }: { title: ReactNode; sub?: ReactNode; children?: ReactNode; tone?: 'warn' | 'calm' }) {
  return (
    <section className={`todo ${tone ?? ''}`}>
      <small>いまやること</small>
      <h4>{title}</h4>
      {sub && <p>{sub}</p>}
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
      <label className="choice">
        <input type="file" hidden accept="image/*" capture="environment" onChange={(e) => pick(e.target.files?.[0])} />
        <b>撮影する</b>
      </label>
      <label className="choice">
        <input type="file" hidden accept="image/*,application/pdf" onChange={(e) => pick(e.target.files?.[0])} />
        <b>ファイルから選ぶ</b><span>PDF・画像</span>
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
