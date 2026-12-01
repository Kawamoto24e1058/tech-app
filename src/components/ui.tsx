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

const icons = {
  home: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  hist: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 3" /></>,
  loan: <path d="M4 8h14l-3-3M20 16H6l3 3" />,
  admin: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M8 14h4" /></>,
}
export function TabBar() {
  const me = useMe()
  const tabs: [string, string, keyof typeof icons][] = [['/', 'ホーム', 'home'], ['/history', '履歴', 'hist'], ['/loans', '貸し借り', 'loan']]
  if (me.isOfficer) tabs.push(['/admin', '管理', 'admin'])
  return (
    <nav className="tabs">
      <span className="brand"><img src="/icon.svg" alt="" />テック部 会計</span>
      {tabs.map(([to, label, ic]) => (
        <NavLink key={to} to={to} end={to === '/'}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{icons[ic]}</svg>
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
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
