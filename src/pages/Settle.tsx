import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ErrorBox, Header, Loading, ReceiptThumb, useToast } from '../components/ui'
import { api, rpc } from '../lib/api'
import { given, yen } from '../lib/format'
import { useAsync } from '../lib/hooks'

export default function Settle() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const req = useAsync(() => api.request(id), [id])
  const [original, setOriginal] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (req.error) return <><Header title="精算する" /><div className="scr"><ErrorBox message={req.error} onRetry={req.reload} /></div></>
  if (!req.data) return <><Header title="精算する" /><Loading /></>
  const r = req.data
  if (r.status !== 'receipt_submitted') return <><Header title="精算する" /><div className="scr flow"><p className="note">この申請は精算待ちではありません。</p></div></>
  const g = given(r)
  const used = r.used_amount ?? 0
  const rest = g - used
  const rc = r.receipts[r.receipts.length - 1]
  const needOriginal = r.receipts.some((x) => x.kind === 'paper' && !x.original_received_at)
  const settle = async () => {
    setBusy(true); setErr('')
    try {
      await rpc('settle_request', { p_id: r.id, p_original_received: original })
      toast('精算を完了しました')
      nav('/kaikei/approvals?tab=cash', { replace: true })
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <>
      <Header title="精算する" />
      <div className="scr flow">
        <div className="chk">
          <div className="th"><ReceiptThumb receipt={rc} /></div>
          <div>
            <p className="kind">{r.applicant?.name}・{r.title}</p>
            <dl className="kv" style={{ margin: '8px 0' }}><dt>渡した額</dt><dd>{yen(g)}</dd><dt>使った額</dt><dd>{yen(used)}</dd></dl>
          </div>
        </div>
        {rc?.amount != null && rc.amount !== used && <p className="err">領収書の読み取り {yen(rc.amount)} と使った額が違います。画像で確かめてください</p>}
        <p className="kind center" style={{ marginTop: 16 }}>{rest >= 0 ? '返してもらう余り' : '追加で渡す額'}</p>
        <p className="huge" style={{ marginTop: 4 }}>{yen(Math.abs(rest))}</p>
        {needOriginal && <label className="consent"><input type="checkbox" checked={original} onChange={(e) => setOriginal(e.target.checked)} />紙の領収書の原本を受け取った</label>}
        {err && <p className="err">{err}</p>}
        <button className="big" disabled={busy || (needOriginal && !original)} onClick={settle}>
          {rest > 0 ? `余り${yen(rest)}を受け取って完了` : rest < 0 ? `${yen(-rest)}を渡して完了` : '精算を完了する'}
        </button>
      </div>
    </>
  )
}
