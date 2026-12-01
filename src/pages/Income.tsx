import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ErrorBox, FormCard, Loading, ReasonAction, useToast } from '../components/ui'
import { api, rpc } from '../lib/api'
import { md, toNum, todayISO, yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'
import type { IncomeKind, IncomeReport } from '../lib/types'

const KINDS: { k: IncomeKind; sub: string }[] = [
  { k: '寄付', sub: 'OB・保護者・企業などからの寄付' },
  { k: '謝礼', sub: '講師・出前授業・手伝いのお礼' },
  { k: '協賛', sub: 'イベントのスポンサー料' },
  { k: 'その他', sub: '上にあてはまらないもの' },
]
export const INCOME_STATUS: Record<IncomeReport['status'], string> = { reported: '会計の確認待ち', accepted: '入金済み', rejected: '差し戻し' }

/** 部員：寄付・謝礼などを受け取ったことを報告する */
export function IncomeNew() {
  const me = useMe()
  const nav = useNavigate()
  const toast = useToast()
  const mine = useAsync(() => api.incomeReports(), [])
  const [f, setF] = useState({ kind: '' as IncomeKind | '', payer: '', amount: '', date: todayISO(), purpose: '', method: 'cash' as 'cash' | 'transfer' })
  const [busy, setBusy] = useState(false)
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }))
  const send = async () => {
    setBusy(true)
    try {
      await rpc('report_income', { p_kind: f.kind, p_payer: f.payer, p_amount: toNum(f.amount), p_received_on: f.date, p_purpose: f.purpose, p_method: f.method })
      toast(f.method === 'cash' ? '報告しました。現金を会計担当に渡してください' : '報告しました')
      nav('/', { replace: true })
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  const ok = f.kind && f.payer.trim() && toNum(f.amount) > 0 && f.date
  const myList = (mine.data ?? []).filter((r) => r.reporter_id === me.id)
  return (
    <>
      <div className="hd"><button className="bk" onClick={() => nav(-1)}>‹ 戻る</button><b>受け取りの報告</b><span /></div>
      <div className="scr flow">
        <p className="q">部としてお金を受け取りましたか？</p>
        <p className="note" style={{ marginTop: 0 }}>寄付や謝礼は部のお金です。報告して会計担当に渡すと、部の残高に入ります。</p>
        <FormCard n={1} title="何のお金？">
          <div className="kgrid">
            {KINDS.map(({ k, sub }) => (
              <button key={k} className={`kopt ${f.kind === k ? 'on' : ''}`} onClick={() => set({ kind: k })} aria-pressed={f.kind === k}>
                <b>{f.kind === k ? '✓ ' : ''}{k}</b><span>{sub}</span>
              </button>
            ))}
          </div>
        </FormCard>
        <FormCard n={2} title="誰から・いくら？">
          <label className="fld"><span>くれた人・団体</span><input value={f.payer} onChange={(e) => set({ payer: e.target.value })} placeholder="例：OB会、〇〇高校" maxLength={100} /></label>
          <div className="two">
            <label className="fld"><span>金額（円）</span><input className="amtin" inputMode="numeric" value={f.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="0" /></label>
            <label className="fld"><span>受け取った日</span><input type="date" value={f.date} max={todayISO()} onChange={(e) => set({ date: e.target.value })} /></label>
          </div>
          <label className="fld"><span>何のお金か（なくてもよい）</span><input value={f.purpose} onChange={(e) => set({ purpose: e.target.value })} placeholder="例：文化祭の展示へのお礼" /></label>
        </FormCard>
        <FormCard n={3} title="どう受け取った？" hint={f.method === 'cash' ? '報告したら、現金を会計担当に渡してください' : '会計担当が口座の入金を確かめます'}>
          <div className="seg" style={{ marginTop: 8 }}>
            <button className={f.method === 'cash' ? 'on' : ''} onClick={() => set({ method: 'cash' })}>現金で受け取った</button>
            <button className={f.method === 'transfer' ? 'on' : ''} onClick={() => set({ method: 'transfer' })}>口座に振り込まれた</button>
          </div>
        </FormCard>
        {myList.length > 0 && (
          <>
            <h3>あなたのこれまでの報告</h3>
            {myList.slice(0, 5).map((r) => (
              <div className="lo" key={r.id}>
                <div className="loh"><span>{r.kind}：{r.payer}</span><b>{yen(r.amount)}</b></div>
                <p>{md(r.received_on)}・{INCOME_STATUS[r.status]}{r.reason ? `（${r.reason}）` : ''}</p>
              </div>
            ))}
          </>
        )}
      </div>
      <div className="foot"><button className="big" disabled={!ok || busy} onClick={send}>{busy ? '送信しています…' : '報告する'}</button></div>
    </>
  )
}

/** 会計担当：受け取り報告を確認して入金する */
export function IncomeQueue() {
  const toast = useToast()
  const list = useAsync(() => api.incomeReports(), [])
  const funds = useAsync(() => api.funds(), [])
  const [fundFor, setFundFor] = useState<Record<string, string>>({})
  const me = useMe()
  if (list.error) return <ErrorBox message={list.error} onRetry={list.reload} />
  if (!list.data || !funds.data) return <Loading />
  const active = funds.data.filter((f) => f.active)
  const defaultFund = active.find((f) => f.kind === 'club_fee')?.id ?? active[0]?.id ?? ''
  const pending = list.data.filter((r) => r.status === 'reported')
  const done = list.data.filter((r) => r.status !== 'reported')
  const fname = (id: string | null) => funds.data!.find((f) => f.id === id)?.name ?? ''
  const run = async (fn: string, args: Record<string, unknown>, msg: string) => {
    try { await rpc(fn, args); toast(msg); list.reload() } catch (e) { toast((e as Error).message) }
  }
  return (
    <>
      <p className="note">部員が受け取った寄付・謝礼などの報告です。お金を受け取ったら、入れる資金を選んで「入金する」を押してください。</p>
      {pending.length === 0 && <p className="empty">確認待ちの報告はありません</p>}
      {pending.map((r) => (
        <div className="rq" key={r.id} style={{ display: 'block' }}>
          <div className="rqh"><span>{r.kind}：{r.payer}</span><b>{yen(r.amount)}</b></div>
          <p className="nx" style={{ margin: '4px 0 8px' }}>{r.reporter?.name ?? ''}さんが報告・{md(r.received_on)}に受け取り・{r.method === 'cash' ? '現金' : '口座振込'}{r.purpose ? `・${r.purpose}` : ''}</p>
          {me.canApprove ? (
            <>
              <label className="fld" style={{ margin: 0 }}><span>入れる資金</span>
                <select value={fundFor[r.id] ?? defaultFund} onChange={(e) => setFundFor({ ...fundFor, [r.id]: e.target.value })}>
                  {active.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select></label>
              <button className="big" onClick={() => run('accept_income_report', { p_id: r.id, p_fund_id: fundFor[r.id] ?? defaultFund },
                r.method === 'cash' ? '入金しました（金庫にも入れました）' : '入金しました')}>
                {r.method === 'cash' ? `${yen(r.amount)} を受け取って入金する` : `${yen(r.amount)} を入金する`}</button>
              <ReasonAction label="差し戻す" confirmLabel="差し戻す" placeholder="例：個人へのお礼なので部のお金ではない"
                onSubmit={(reason) => run('reject_income_report', { p_id: r.id, p_reason: reason }, '差し戻しました')} />
            </>
          ) : <p className="note">入金は会計担当か部長が行います。</p>}
        </div>
      ))}
      {done.length > 0 && (
        <details style={{ marginTop: 16 }}>
          <summary>これまでの報告（{done.length}件）</summary>
          {done.map((r) => (
            <div className="lo" key={r.id}>
              <div className="loh"><span>{r.kind}：{r.payer}</span><b>{yen(r.amount)}</b></div>
              <p>{md(r.received_on)}・{r.reporter?.name ?? ''}・{INCOME_STATUS[r.status]}{r.fund_id ? `（${fname(r.fund_id)}）` : ''}{r.reason ? `・${r.reason}` : ''}</p>
            </div>
          ))}
        </details>
      )}
      <p className="note"><Link to="/income/new">自分が受け取った分を報告する ›</Link></p>
    </>
  )
}
