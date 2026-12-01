import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ErrorBox, Header, Loading, ReceiptThumb, useToast } from '../components/ui'
import { api, rpc } from '../lib/api'
import { daysAgo, toNum, yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'
import type { Category, FundBalance, Req } from '../lib/types'

type Alloc = { fund_id: string; amount: number }

/** 資金の提案: 援助金の対象なら援助金から（足りなければ残りを部費）、対象外なら部費 */
function suggest(r: Req, cat: Category | undefined, funds: FundBalance[]): { al: Alloc[]; why: string } {
  const amount = r.amount_requested
  const active = funds.filter((f) => f.active)
  const subsidy = active.filter((f) => f.kind === 'subsidy').sort((a, b) => b.available - a.available)[0]
  const club = active.filter((f) => f.kind === 'club_fee').sort((a, b) => b.available - a.available)[0]
  const ok = cat?.subsidy_eligible ?? false
  if (ok && subsidy && subsidy.available >= amount) return { al: [{ fund_id: subsidy.id, amount }], why: `援助金で出せます。残高${yen(subsidy.available)}` }
  if (ok && subsidy && subsidy.available > 0 && club) {
    return { al: [{ fund_id: subsidy.id, amount: subsidy.available }, { fund_id: club.id, amount: amount - subsidy.available }], why: `援助金の残り${yen(subsidy.available)}を使い、残りを部費で出します` }
  }
  if (!club) return { al: [], why: '部費の資金が登録されていません。「変更・分割する」から選んでください' }
  return { al: [{ fund_id: club.id, amount }], why: ok ? '援助金の残高がないため部費です' : `${cat?.name ?? 'このカテゴリ'}は援助金の対象外のため部費です` }
}

export default function Review() {
  const { id = '' } = useParams()
  const me = useMe()
  const nav = useNavigate()
  const toast = useToast()
  const req = useAsync(() => api.request(id), [id])
  const cats = useAsync(() => api.categories(), [])
  const funds = useAsync(() => api.balances(), [])
  const [catId, setCatId] = useState<string | null>(null)
  const [split, setSplit] = useState<Record<string, string> | null>(null)
  const [reason, setReason] = useState('')
  const [ask, setAsk] = useState<'returned' | 'rejected' | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  if (req.error) return <><Header title="申請の確認" /><div className="scr"><ErrorBox message={req.error} onRetry={req.reload} /></div></>
  if (!req.data || !cats.data || !funds.data) return <><Header title="申請の確認" /><Loading /></>
  const r = req.data
  const category = cats.data.find((c) => c.id === (catId ?? r.category_id))
  const sg = suggest(r, category, funds.data)
  const allocs: Alloc[] = split ? Object.entries(split).map(([fund_id, v]) => ({ fund_id, amount: toNum(v) })).filter((a) => a.amount > 0) : sg.al
  const sum = allocs.reduce((s, a) => s + a.amount, 0)
  const ocrAmount = r.receipts[0]?.amount

  const approve = async () => {
    setBusy(true); setErr('')
    try {
      await rpc('approve_request', { p_id: r.id, p_allocations: allocs, p_category_id: category?.id ?? null, p_reason: reason || null })
      toast(`承認しました（${yen(r.amount_requested)}）`, async () => {
        try { await rpc('undo_approval', { p_id: r.id }); toast('承認を取り消しました') } catch (e) { toast((e as Error).message) }
      })
      nav('/kaikei/approvals', { replace: true })
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const decide = async () => {
    setBusy(true); setErr('')
    try {
      await rpc('decide_request', { p_id: r.id, p_status: ask, p_reason: reason })
      toast(ask === 'returned' ? '差し戻しました' : '却下しました')
      nav('/kaikei/approvals', { replace: true })
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  const top = (
    <div className="chk">
      <div className="th"><ReceiptThumb receipt={r.receipts[0]} estimate={r.type === 'advance'} /></div>
      <div>
        <p className="kind">{r.applicant?.name}・{daysAgo(r.created_at) ? `${daysAgo(r.created_at)}日待ち` : '今日'}</p>
        <p className="amt">{yen(r.amount_requested)}</p>
        {ocrAmount != null && ocrAmount !== r.amount_requested && <p className="err">読み取りは{yen(ocrAmount)}</p>}
        <p style={{ margin: '4px 0 0' }}>{r.title}</p>
        {r.store && <p className="mute" style={{ margin: 0 }}>{r.store}</p>}
      </div>
    </div>
  )
  if (r.applicant_id === me.id) {
    return <><Header title="申請の確認" /><div className="scr flow">{top}<div className="dup">自分の申請は承認できません。部長が承認します。</div></div></>
  }
  if (r.status !== 'pending') {
    return <><Header title="申請の確認" /><div className="scr flow">{top}<p className="note">この申請はすでに処理されています。</p></div></>
  }
  const reasonField = <label className="fld"><span>理由{ask ? '（部員に届きます）' : '（例外のとき）'}</span><textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></label>

  return (
    <>
      <Header title="申請の確認" />
      <div className="scr flow">
        {top}
        {r.type === 'reimburse' && r.receipts.length === 0 && <div className="dup">領収書がまだ添付されていません。添付されるまで承認できません。</div>}
        {ask ? (
          <>
            {reasonField}
            {err && <p className="err">{err}</p>}
            <button className="big" disabled={busy || !reason.trim()} onClick={decide}>{ask === 'returned' ? '理由を添えて差し戻す' : '理由を添えて却下する'}</button>
            <button className="ghost" onClick={() => setAsk(null)}>やめる</button>
          </>
        ) : (
          <>
            <div className="sug">
              {split ? (
                <>
                  <label className="fld" style={{ marginTop: 0 }}><span>支出カテゴリ</span>
                    <select value={category?.id ?? ''} onChange={(e) => setCatId(e.target.value)}>
                      <option value="">未設定</option>
                      {cats.data.map((c) => <option key={c.id} value={c.id}>{c.name}（援助金{c.subsidy_eligible ? '○' : '×'}）</option>)}
                    </select></label>
                  {funds.data.filter((f) => f.active).map((f) => (
                    <label className="fld" key={f.id}><span>{f.name}（使える {yen(f.available)}）</span>
                      <input inputMode="numeric" value={split[f.id] ?? ''} onChange={(e) => setSplit({ ...split, [f.id]: e.target.value })} /></label>
                  ))}
                  <p className="note" style={{ color: sum === r.amount_requested ? 'var(--ok)' : 'var(--warn)' }}>
                    {sum === r.amount_requested ? '合計が申請額と一致しています' : `合計 ${yen(sum)}／申請額 ${yen(r.amount_requested)}`}</p>
                  {reasonField}
                  <button className="lnk" onClick={() => setSplit(null)}>提案に戻す</button>
                </>
              ) : (
                <>
                  <p>{sg.why}</p>
                  <button className="lnk" onClick={() => setSplit(Object.fromEntries(sg.al.map((a) => [a.fund_id, String(a.amount)])))}>変更・分割する</button>
                </>
              )}
            </div>
            {err && <p className="err">{err}</p>}
            <button className="big" disabled={busy || allocs.length === 0} onClick={approve}>承認する</button>
            <div className="two">
              <button className="ghost" onClick={() => setAsk('returned')}>差し戻す</button>
              <button className="ghost dang" onClick={() => setAsk('rejected')}>却下する</button>
            </div>
          </>
        )}
      </div>
    </>
  )
}
