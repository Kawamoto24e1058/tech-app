import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import jsQR from 'jsqr'
import { ErrorBox, Header, Loading, useToast } from '../components/ui'
import { api, rpc } from '../lib/api'
import { given, yen } from '../lib/format'
import { useAsync } from '../lib/hooks'

const RESULT: Record<string, string> = {
  invalid_code: 'コードが違います。部員の画面の6桁を確かめてください',
  expired: 'コードの期限が切れました。部員の画面に新しいコードが出るまで待ってください',
  locked: '失敗が続いたため止めました。部員に申請画面を開き直してもらってください',
}

export default function Handover() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const req = useAsync(() => api.request(id), [id])
  const [code, setCode] = useState('')
  const [scanning, setScanning] = useState(true)
  const [original, setOriginal] = useState(false)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  if (req.error) return <><Header title="現金を渡す" /><div className="scr"><ErrorBox message={req.error} onRetry={req.reload} /></div></>
  if (!req.data) return <><Header title="現金を渡す" /><Loading /></>
  const r = req.data
  const paper = r.type === 'reimburse' && r.receipts.some((x) => x.kind === 'paper' && !x.original_received_at)

  const onScan = (text: string) => {
    const m = /^TA1:([0-9a-f-]+):(\d{6})$/.exec(text)
    if (!m) return setMsg('このアプリのQRではありません')
    if (m[1] !== r.id) return setMsg('別の申請のQRです。部員に正しい申請を開いてもらってください')
    setCode(m[2]); setScanning(false); setMsg('')
  }
  const hand = async () => {
    setBusy(true); setMsg('')
    try {
      const res = await rpc<string>('hand_cash', { p_id: r.id, p_code: code, p_original_received: original })
      if (res === 'ok') { toast('渡した記録をしました。部員の受け取り確認を待っています'); nav('/kaikei/approvals?tab=cash', { replace: true }) }
      else { setMsg(RESULT[res] ?? res); setCode(''); setScanning(true) }
    } catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }

  if (r.status !== 'approved') {
    return <><Header title="現金を渡す" /><div className="scr flow"><p className="note">この申請は現金渡し待ちではありません。</p></div></>
  }
  return (
    <>
      <Header title="現金を渡す" />
      <div className="scr flow">
        {code.length !== 6 ? (
          <>
            <p className="kind center">{r.applicant?.name}さんのQRを読み取ってください</p>
            {scanning && <Scanner onCode={onScan} />}
            <label className="fld"><span>読めないときは部員の画面の6桁を入力</span>
              <input inputMode="numeric" maxLength={6} value={code} onChange={(e) => { setMsg(''); setCode(e.target.value.replace(/\D/g, '').slice(0, 6)) }} placeholder="000000" style={{ fontSize: 24, letterSpacing: '.2em', textAlign: 'center' }} /></label>
          </>
        ) : (
          <>
            <p className="okline">{r.applicant?.name}さんのコードを確認しました</p>
            <p className="huge">{yen(given(r))}</p>
            <p className="sub">{r.title}</p>
            {paper && <label className="consent"><input type="checkbox" checked={original} onChange={(e) => setOriginal(e.target.checked)} />紙の領収書の原本も受け取った</label>}
            <button className="big" disabled={busy} onClick={hand}>この金額を渡しました</button>
            <p className="note center">部員が「受け取りました」を押すと確定します</p>
            <button className="lnk" onClick={() => { setCode(''); setScanning(true) }}>読み取り直す</button>
          </>
        )}
        {msg && <p className="err">{msg}</p>}
      </div>
    </>
  )
}

function Scanner({ onCode }: { onCode: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [err, setErr] = useState('')
  const cb = useRef(onCode)
  cb.current = onCode
  useEffect(() => {
    let stream: MediaStream | null = null
    let raf = 0
    let last = ''
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const tick = () => {
      const v = video.current
      if (v && v.readyState >= 2) {
        const w = 480, h = Math.round((v.videoHeight / v.videoWidth) * 480) || 480
        canvas.width = w; canvas.height = h
        ctx.drawImage(v, 0, 0, w, h)
        const hit = jsQR(ctx.getImageData(0, 0, w, h).data, w, h)
        if (hit && hit.data !== last) { last = hit.data; cb.current(hit.data) }
      }
      raf = requestAnimationFrame(tick)
    }
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((s) => {
        stream = s
        if (video.current) { video.current.srcObject = s; video.current.play().catch(() => {}) }
        raf = requestAnimationFrame(tick)
      })
      .catch(() => setErr('カメラを使えません。下の欄に6桁のコードを入力してください'))
    return () => { cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()) }
  }, [])
  if (err) return <p className="note">{err}</p>
  return <div className="cam"><video ref={video} playsInline muted /><i /></div>
}
