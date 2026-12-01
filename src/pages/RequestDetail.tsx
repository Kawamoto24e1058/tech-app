import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { ErrorBox, Header, Loading, ReasonAction, ReceiptPicker, ReceiptThumb, Timeline, useToast, type PickedReceipt } from '../components/ui'
import { api, rpc } from '../lib/api'
import { daysAgo, given, md, settlementOf, toNum, yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'
import type { Req } from '../lib/types'
import { uploadReceipt } from '../lib/upload'

export default function RequestDetail() {
  const { id = '' } = useParams()
  const me = useMe()
  const nav = useNavigate()
  const toast = useToast()
  const req = useAsync(() => api.request(id), [id])
  const funds = useAsync(() => (me.isOfficer ? api.funds() : Promise.resolve([])), [me.isOfficer])
  const [busy, setBusy] = useState(false)
  const [confirmWithdraw, setConfirmWithdraw] = useState(false)

  // 現金渡しの最中は、会計担当の操作を数秒ごとに確認する
  const status = req.data?.status
  useEffect(() => {
    if (status !== 'approved') return
    const t = window.setInterval(req.reload, 4000)
    return () => window.clearInterval(t)
  }, [status, req.reload])

  if (req.error) return <><Header title="申請の詳細" /><div className="scr"><ErrorBox message={req.error} onRetry={req.reload} /></div></>
  if (!req.data) return <><Header title="申請の詳細" /><Loading /></>
  const r = req.data
  const mine = r.applicant_id === me.id
  const run = async (fn: string, args: Record<string, unknown>, msg: string, after?: () => void) => {
    setBusy(true)
    try {
      await rpc(fn, args)
      toast(msg)
      after ? after() : req.reload()
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const st = settlementOf(r)
  const fundName = (fid: string) => funds.data?.find((f) => f.id === fid)?.name ?? ''

  return (
    <>
      <Header title="申請の詳細" />
      <div className="scr flow">
        <section className="moneycard">
          <span className="mc-kind">{r.type === 'advance' ? 'これから買う（補助申請）' : 'もう買った（立替精算）'}{!mine && r.applicant ? `・${r.applicant.name}` : ''}</span>
          <h2>{r.title}</h2>
          <p className="mc-amt">{yen(given(r))}</p>
        </section>
        {['returned', 'rejected'].includes(r.status) && r.decision_reason && (
          <div className="dup"><b>{r.status === 'returned' ? '差し戻されました' : '却下されました'}</b><br />理由：{r.decision_reason}</div>
        )}
        <Timeline r={r} view={mine ? 'applicant' : me.canApprove ? 'kaikei' : 'other'}>
          {mine && r.status === 'approved' && <HandoverCode requestId={r.id} />}
          {mine && r.status === 'handed' && (
            <button className="big" disabled={busy} onClick={() => run('confirm_received', { p_id: r.id }, r.type === 'advance' ? '記録しました。買ったら領収書を出してください' : '受け取りを記録しました。精算完了です')}>
              {yen(given(r))} を受け取りました
            </button>
          )}
          {mine && r.status === 'received' && <SubmitReceipt r={r} onDone={req.reload} />}
          {mine && r.status === 'returned' && <Link className="big" to={`/apply?fix=${r.id}`}>直して送る</Link>}
          {me.canApprove && !mine && r.status === 'pending' && <Link className="big" to={`/admin/review/${r.id}`}>確認する</Link>}
          {me.canApprove && !mine && r.status === 'approved' && <Link className="big" to={`/admin/hand/${r.id}`}>現金を渡す</Link>}
          {me.canApprove && !mine && r.status === 'receipt_submitted' && <Link className="big" to={`/admin/settle/${r.id}`}>精算する</Link>}
        </Timeline>
        {mine && r.type === 'reimburse' && r.receipts.length === 0 && ['pending', 'returned'].includes(r.status) && <AttachReceipt r={r} onDone={req.reload} />}
        {me.canApprove && !mine && r.status === 'approved' && (
          <ReasonAction label="承認を取り消す" confirmLabel="承認を取り消す" placeholder="例：金額を確認し直したい"
            onSubmit={(reason) => run('cancel_approval', { p_id: r.id, p_reason: reason }, '承認を取り消し、理由つきで差し戻しました')} />
        )}
        {me.canApprove && !mine && r.status === 'handed' && (
          <ReasonAction label="渡した記録を取り消す" confirmLabel="取り消して金庫に戻す" placeholder="例：別の人に渡してしまった"
            onSubmit={(reason) => run('cancel_handover', { p_id: r.id, p_reason: reason }, '取り消しました。もう一度渡すことができます')} />
        )}

        <div className="chk" style={{ marginTop: 16 }}>
          <div className="th"><ReceiptThumb receipt={r.receipts[0]} estimate={r.type === 'advance'} /></div>
          <dl className="kv" style={{ margin: 0 }}>
            <dt>日付</dt><dd>{md(r.purchase_date)}</dd>
            {r.store && <><dt>店</dt><dd>{r.store}</dd></>}
            <dt>申請</dt><dd>{daysAgo(r.created_at) ? `${daysAgo(r.created_at)}日前` : '今日'}</dd>
            {r.used_amount != null && <><dt>使った額</dt><dd>{yen(r.used_amount)}</dd></>}
            {st && st.returned_amount > 0 && <><dt>返却</dt><dd>{yen(st.returned_amount)}</dd></>}
            {me.isOfficer && r.request_allocations.length > 0 && <><dt>資金</dt><dd>{r.request_allocations.map((a) => `${fundName(a.fund_id)} ${yen(a.amount)}`).join('＋')}</dd></>}
          </dl>
        </div>

        {me.canApprove && r.request_allocations.length > 0 && !['settled', 'rejected', 'withdrawn'].includes(r.status) && (
          <SchoolDue r={r} onDone={req.reload} />
        )}

        {mine && ['pending', 'returned'].includes(r.status) && (
          confirmWithdraw
            ? <button className="ghost dang" disabled={busy} onClick={() => run('withdraw_request', { p_id: r.id }, '取り下げました', () => nav('/', { replace: true }))}>本当に取り下げる</button>
            : <button className="ghost" onClick={() => setConfirmWithdraw(true)}>取り下げる</button>
        )}
      </div>
    </>
  )
}

/** 部員が会計担当に見せるQRと6桁コード。期限が切れたら自動で作り直す */
function HandoverCode({ requestId }: { requestId: string }) {
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null)
  const [qr, setQr] = useState('')
  const [left, setLeft] = useState(0)
  const [err, setErr] = useState('')
  useEffect(() => {
    let alive = true
    let expires = 0
    let issuing = false
    const issue = async () => {
      issuing = true
      try {
        const rows = await rpc<{ code: string; expires_at: string }[]>('issue_handover_code', { p_id: requestId })
        if (!alive) return
        expires = new Date(rows[0].expires_at).getTime()
        setLeft(Math.round((expires - Date.now()) / 1000))
        setQr(await QRCode.toDataURL(`TA1:${requestId}:${rows[0].code}`, { margin: 1, width: 400 }))
        setCode(rows[0])
        setErr('')
      } catch (e) {
        if (alive) setErr((e as Error).message)
      } finally {
        issuing = false
      }
    }
    issue()
    const timer = window.setInterval(() => {
      if (!expires) return
      const s = Math.round((expires - Date.now()) / 1000)
      setLeft(s)
      if (s <= 5 && !issuing) issue()
    }, 1000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [requestId])
  if (err) return <p className="err">{err}</p>
  if (!code) return <Loading label="QRを用意しています…" />
  return (
    <div className="qrbox">
      <img src={qr} alt="受け渡し用QR" />
      <div className="code">{code.code}</div>
      <p style={{ margin: '4px 0 0', fontWeight: 700 }}>会計担当にこの画面を見せてください</p>
      <small className="mute">あと{Math.max(0, left)}秒で新しいコードに変わります</small>
    </div>
  )
}

function SubmitReceipt({ r, onDone }: { r: Req; onDone: () => void }) {
  const me = useMe()
  const toast = useToast()
  const [picked, setPicked] = useState<PickedReceipt | null>(null)
  const [used, setUsed] = useState('')
  const [busy, setBusy] = useState(false)
  const rest = given(r) - toNum(used)
  if (!picked) {
    return <><h3>買ったものの領収書</h3><ReceiptPicker onPicked={(p) => { setPicked(p); setUsed(p.ocr.amount ? String(p.ocr.amount) : '') }} /></>
  }
  const submit = async () => {
    if (!(toNum(used) > 0)) return toast('使った額を入れてください')
    setBusy(true)
    try {
      const path = await uploadReceipt(me.id, picked.blob)
      await rpc('submit_receipt', {
        p_id: r.id, p_used_amount: toNum(used),
        p_receipt: { kind: picked.kind, file_path: path, amount: picked.ocr.amount ?? null, store: picked.ocr.store ?? null, purchase_date: picked.ocr.date ?? null, ocr: { text: picked.ocr.text } },
      })
      toast(rest > 0 ? `提出しました。余り${yen(rest)}を会計担当に返してください` : '提出しました')
      onDone()
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div style={{ marginTop: 14 }}>
      {!picked.ocr.ok && <div className="fail"><b>うまく読めませんでした。</b>使った額を手で入力してください。</div>}
      <div className="chk">
        <div className="th">{picked.preview ? <img src={picked.preview} alt="領収書" /> : <div className="norec">PDF</div>}</div>
        <div>
          <label className="fld" style={{ margin: 0 }}><span>使った額（円）</span><input className="amtin" inputMode="numeric" value={used} onChange={(e) => setUsed(e.target.value)} /></label>
          <p className="note">{rest > 0 ? `余り ${yen(rest)} は会計担当に返します` : rest < 0 ? `受け取った額を${yen(-rest)}超えています。会計担当が確認します` : '余りはありません'}</p>
        </div>
      </div>
      <button className="big" disabled={busy} onClick={submit}>{busy ? '送信しています…' : '提出する'}</button>
      <button className="lnk" onClick={() => setPicked(null)}>撮り直す</button>
    </div>
  )
}

function AttachReceipt({ r, onDone }: { r: Req; onDone: () => void }) {
  const me = useMe()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  if (!open) return <button className="big" onClick={() => setOpen(true)}>領収書を添付する</button>
  return (
    <>
      <h3>領収書を添付</h3>
      <ReceiptPicker onPicked={async (p) => {
        try {
          const path = await uploadReceipt(me.id, p.blob)
          await rpc('attach_receipt', { p_id: r.id, p_receipt: { kind: p.kind, file_path: path, amount: p.ocr.amount ?? null, store: p.ocr.store ?? null, purchase_date: p.ocr.date ?? null } })
          toast('添付しました')
          onDone()
        } catch (e) {
          toast((e as Error).message)
        }
      }} />
    </>
  )
}

function SchoolDue({ r, onDone }: { r: Req; onDone: () => void }) {
  const toast = useToast()
  const [v, setV] = useState(r.school_due ?? '')
  return (
    <details style={{ marginTop: 12 }}>
      <summary>援助金の学校への提出期限{r.school_due ? `（${md(r.school_due)}）` : ''}</summary>
      <label className="fld"><span>期限（7日前から幹部チャンネルに通知）</span><input type="date" value={v} onChange={(e) => setV(e.target.value)} /></label>
      <button className="ghost" onClick={async () => {
        try { await rpc('set_school_due', { p_id: r.id, p_due: v || null }); toast('記録しました'); onDone() } catch (e) { toast((e as Error).message) }
      }}>記録する</button>
    </details>
  )
}
