import { useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ErrorBox, Loading, TabBar, useToast } from '../components/ui'
import { api, rpc } from '../lib/api'
import { daysAgo, daysUntil, given, md, toNum, yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'
import type { Req, Role } from '../lib/types'

const TABS = [['queue', '承認'], ['cash', '現金・精算'], ['funds', '残高'], ['recon', '照合'], ['members', '名簿']] as const
type Tab = (typeof TABS)[number][0]

export default function Admin() {
  const me = useMe()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) || 'queue'
  if (!me.isOfficer) return <><div className="scr top"><p className="empty">幹部だけが見られる画面です</p></div><TabBar /></>
  return (
    <>
      <div className="scr top">
        <div className="ttl"><h1>管理</h1></div>
        <div className="seg">
          {TABS.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setParams({ tab: k }, { replace: true })}>{l}</button>)}
        </div>
        {tab === 'queue' && <Queue />}
        {tab === 'cash' && <Cash />}
        {tab === 'funds' && <Funds />}
        {tab === 'recon' && <Recon />}
        {tab === 'members' && <Members />}
      </div>
      <TabBar />
    </>
  )
}

function Row({ r, to, right, sub }: { r: Req; to: string; right?: string; sub?: ReactNode }) {
  return (
    <Link className="li" to={to}>
      <span><span className="chip">{r.type === 'advance' ? '補助' : '立替'}</span>{r.title}</span>
      <b>{yen(given(r))}</b>
      <small>{r.applicant?.name}{sub}</small>
      <small className="stale">{right}</small>
    </Link>
  )
}

function Queue() {
  const me = useMe()
  const list = useAsync(() => api.requestsByStatus(['pending', 'returned']), [])
  if (list.error) return <ErrorBox message={list.error} onRetry={list.reload} />
  if (!list.data) return <Loading />
  const pending = list.data.filter((r) => r.status === 'pending')
  const returned = list.data.filter((r) => r.status === 'returned')
  return (
    <>
      <h3>確認待ち（古い順）</h3>
      {pending.length === 0 && <p className="empty">確認待ちの申請はありません</p>}
      {pending.map((r) => {
        const d = daysAgo(r.created_at)
        return (
          <Link key={r.id} className="li" to={me.canApprove ? `/admin/review/${r.id}` : `/r/${r.id}`}>
            <span><span className="chip">{r.type === 'advance' ? '補助' : '立替'}</span>{r.title}</span>
            <b>{yen(r.amount_requested)}</b>
            <small>{r.applicant?.name}
              {r.applicant_id === me.id && <> <span className="chip w">自分の申請</span></>}
              {r.type === 'reimburse' && r.receipts.length === 0 && <> <span className="chip w">領収書なし</span></>}</small>
            <small className={`stale ${d >= 3 ? 'w' : ''}`}>{d ? `${d}日待ち` : '今日'}</small>
          </Link>
        )
      })}
      {returned.length > 0 && <><h3>差し戻し中</h3>{returned.map((r) => <Row key={r.id} r={r} to={`/r/${r.id}`} sub={`・${r.decision_reason ?? ''}`} />)}</>}
    </>
  )
}

function Cash() {
  const me = useMe()
  const toast = useToast()
  const list = useAsync(() => api.requestsByStatus(['approved', 'handed', 'received', 'receipt_submitted', 'settled']), [])
  if (list.error) return <ErrorBox message={list.error} onRetry={list.reload} />
  if (!list.data) return <Loading />
  const by = (s: Req['status']) => list.data!.filter((r) => r.status === s)
  const noOriginal = list.data.filter((r) => r.status === 'settled' && r.receipts.some((x) => x.kind === 'paper' && !x.original_received_at))
  const groups: [string, Req[], (r: Req) => string, (r: Req) => string][] = [
    ['現金渡し待ち', by('approved'), (r) => (me.canApprove ? `/admin/hand/${r.id}` : `/r/${r.id}`), () => '渡す ›'],
    ['受け取り確認待ち', by('handed'), (r) => `/r/${r.id}`, () => '部員の操作待ち'],
    ['精算待ち（領収書提出済み）', by('receipt_submitted'), (r) => (me.canApprove ? `/admin/settle/${r.id}` : `/r/${r.id}`), (r) => `余り ${yen(given(r) - (r.used_amount ?? 0))}`],
    ['領収書待ち', by('received'), (r) => `/r/${r.id}`, (r) => (r.receipt_due ? (daysUntil(r.receipt_due) < 0 ? `${-daysUntil(r.receipt_due)}日超過` : `あと${daysUntil(r.receipt_due)}日`) : '')],
  ]
  const shown = groups.filter(([, rows]) => rows.length)
  return (
    <>
      {shown.length === 0 && noOriginal.length === 0 && <p className="empty" style={{ marginTop: 16 }}>対応が必要なものはありません</p>}
      {shown.map(([title, rows, to, right]) => (
        <div key={title}><h3>{title}</h3>{rows.map((r) => <Row key={r.id} r={r} to={to(r)} right={right(r)} />)}</div>
      ))}
      {noOriginal.length > 0 && (
        <>
          <h3>紙の原本が届いていない</h3>
          {noOriginal.map((r) => (
            <div key={r.id} className="li">
              <span>{r.title}</span><b>{yen(r.used_amount ?? given(r))}</b><small>{r.applicant?.name}</small>
              {me.canApprove && <button className="lnk" style={{ padding: 0 }} onClick={async () => {
                try {
                  for (const x of r.receipts.filter((x) => x.kind === 'paper' && !x.original_received_at)) await rpc('mark_original_received', { p_receipt_id: x.id })
                  toast('原本の受け取りを記録しました'); list.reload()
                } catch (e) { toast((e as Error).message) }
              }}>受け取った</button>}
            </div>
          ))}
        </>
      )}
    </>
  )
}

function Funds() {
  const me = useMe()
  const toast = useToast()
  const balances = useAsync(() => api.balances(), [])
  const ledger = useAsync(() => api.ledger(), [])
  const [fund, setFund] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [cash, setCash] = useState(true)
  const [nf, setNf] = useState({ name: '', kind: 'subsidy' as 'subsidy' | 'club_fee', year: String(new Date().getFullYear()) })
  if (balances.error) return <ErrorBox message={balances.error} onRetry={balances.reload} />
  if (!balances.data) return <Loading />
  const reload = () => { balances.reload(); ledger.reload() }
  const nameOf = (id: string) => balances.data!.find((f) => f.id === id)?.name ?? ''
  return (
    <>
      {balances.data.length === 0 && <p className="empty" style={{ marginTop: 16 }}>資金がまだ登録されていません。下の「資金を追加」から登録してください。</p>}
      {balances.data.filter((f) => f.active).map((f) => {
        const total = f.income || 1
        return (
          <section className="fund" key={f.id}>
            <div className="fh"><span>{f.name}</span><small>使える残高</small></div>
            <p className="amt">{yen(f.available)}</p>
            <div className="bar"><i className="sp" style={{ width: `${(f.spent / total) * 100}%` }} /><i className="rs" style={{ width: `${(f.reserved / total) * 100}%` }} /><i className="av" style={{ width: `${(Math.max(0, f.available) / total) * 100}%` }} /></div>
            <div className="lg">
              <div><i className="sp" />支出済み<b>{yen(f.spent)}</b></div>
              <div><i className="rs" />予約中<b>{yen(f.reserved)}</b></div>
              <div><i className="av" />使える残高<b>{yen(f.available)}</b></div>
            </div>
            <p className="mute" style={{ margin: '8px 0 0' }}>入金 {yen(f.income)} − 支出済み − 予約中</p>
          </section>
        )
      })}
      {me.canApprove && (
        <details style={{ marginTop: 12 }}>
          <summary>入金を記録する</summary>
          <label className="fld"><span>資金</span><select value={fund} onChange={(e) => setFund(e.target.value)}>
            <option value="">選んでください</option>{balances.data.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
          <label className="fld"><span>金額（円）</span><input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label className="fld"><span>メモ</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：前期 部費集金" /></label>
          <label className="consent"><input type="checkbox" checked={cash} onChange={(e) => setCash(e.target.checked)} /><span>現金として金庫に入れた（照合の対象にする）</span></label>
          <button className="big" disabled={!fund || !(toNum(amount) > 0)} onClick={async () => {
            try { await rpc('record_income', { p_fund_id: fund, p_amount: toNum(amount), p_note: note, p_into_cash: cash }); toast('入金を記録しました'); setAmount(''); setNote(''); reload() } catch (e) { toast((e as Error).message) }
          }}>記録する</button>
        </details>
      )}
      {me.canApprove && (
        <details>
          <summary>資金を追加</summary>
          <label className="fld"><span>名前</span><input value={nf.name} onChange={(e) => setNf({ ...nf, name: e.target.value })} placeholder="例：援助金 2026年度 前期" /></label>
          <label className="fld"><span>種類</span><select value={nf.kind} onChange={(e) => setNf({ ...nf, kind: e.target.value as 'subsidy' | 'club_fee' })}><option value="subsidy">援助金</option><option value="club_fee">部費</option></select></label>
          <label className="fld"><span>年度</span><input inputMode="numeric" value={nf.year} onChange={(e) => setNf({ ...nf, year: e.target.value })} /></label>
          <button className="big" disabled={!nf.name.trim()} onClick={async () => {
            try { await api.addFund({ name: nf.name.trim(), kind: nf.kind, fiscal_year: toNum(nf.year) }); toast('追加しました'); setNf({ ...nf, name: '' }); reload() } catch (e) { toast((e as Error).message) }
          }}>追加する</button>
        </details>
      )}
      <details>
        <summary>台帳を見る</summary>
        {(ledger.data ?? []).map((l) => (
          <div className="lr" key={l.id}>
            <span>{{ income: '入金', reserve: '予約', release: '予約解除', spend: '支出' }[l.kind]}</span>
            <span>{nameOf(l.fund_id)}・{l.note}</span>
            <b>{l.kind === 'income' || l.kind === 'release' ? '+' : '−'}{yen(l.amount)}</b>
          </div>
        ))}
      </details>
    </>
  )
}

function Recon() {
  const me = useMe()
  const toast = useToast()
  const book = useAsync(() => api.cashBook(), [])
  const hist = useAsync(() => api.reconciliations(), [])
  const [actual, setActual] = useState('')
  if (book.error) return <ErrorBox message={book.error} onRetry={book.reload} />
  if (book.data === undefined) return <Loading />
  const diff = actual ? toNum(actual) - book.data : null
  return (
    <>
      <p className="mute" style={{ marginTop: 14 }}>帳簿上の金庫残高</p>
      <p className="amt">{yen(book.data)}</p>
      {me.canApprove && (
        <>
          <label className="fld"><span>金庫の実際の額</span><input inputMode="numeric" value={actual} onChange={(e) => setActual(e.target.value)} placeholder="数えた金額" /></label>
          {diff !== null && <p className="note" style={{ color: diff ? 'var(--warn)' : 'var(--ok)' }}>{diff === 0 ? '差額はありません' : `差額 ${diff > 0 ? '+' : '−'}${yen(Math.abs(diff))}（${diff > 0 ? '金庫が多い' : '金庫が少ない'}）`}</p>}
          <button className="big" disabled={!actual} onClick={async () => {
            try { await rpc('record_reconciliation', { p_actual: toNum(actual) }); toast('照合を記録しました'); setActual(''); hist.reload() } catch (e) { toast((e as Error).message) }
          }}>照合を記録する</button>
        </>
      )}
      {(hist.data ?? []).length > 0 && <h3>これまでの照合</h3>}
      {(hist.data ?? []).map((h) => {
        const d = h.actual_amount - h.book_amount
        return <div className="lr" key={h.id}><span>{md(h.created_at)}</span><span>帳簿 {yen(h.book_amount)}</span><b style={{ color: d ? 'var(--warn)' : undefined }}>{d === 0 ? '差額なし' : `${d > 0 ? '+' : '−'}${yen(Math.abs(d))}`}</b></div>
      })}
    </>
  )
}

const ROLE_LABEL: Record<Role, string> = { officer: '幹部', treasurer: '会計担当', president: '部長' }

function Members() {
  const me = useMe()
  const toast = useToast()
  const list = useAsync(() => api.members(), [])
  const settings = useAsync(() => api.settings(), [])
  const [nm, setNm] = useState({ name: '', email: '', grade: '' })
  const [edit, setEdit] = useState<{ id: string; name: string; grade: string } | null>(null)
  if (list.error) return <ErrorBox message={list.error} onRetry={list.reload} />
  if (!list.data) return <Loading />
  const save = async (fn: () => Promise<unknown>, msg: string) => {
    try { await fn(); toast(msg); list.reload() } catch (e) { toast((e as Error).message) }
  }
  return (
    <>
      {!me.isPresident && <p className="note">名簿とロールの変更は部長だけができます。</p>}
      {me.isPresident && (
        <details style={{ marginTop: 8 }}>
          <summary>部員を追加</summary>
          <label className="fld"><span>名前</span><input value={nm.name} onChange={(e) => setNm({ ...nm, name: e.target.value })} /></label>
          <label className="fld"><span>Googleアカウントのメール</span><input type="email" value={nm.email} onChange={(e) => setNm({ ...nm, email: e.target.value })} /></label>
          <label className="fld"><span>学年（任意）</span><input value={nm.grade} onChange={(e) => setNm({ ...nm, grade: e.target.value })} /></label>
          <button className="big" disabled={!nm.name.trim() || !/@/.test(nm.email)} onClick={() =>
            save(() => api.addMember({ name: nm.name.trim(), email: nm.email, grade: nm.grade.trim() || null, roles: [] }).then(() => setNm({ name: '', email: '', grade: '' })), '追加しました')}>追加する</button>
        </details>
      )}
      <h3>部員 {list.data.filter((m) => m.active).length}人</h3>
      {list.data.map((m) => (
        <div className="mrow" key={m.id} style={m.active ? undefined : { opacity: 0.5 }}>
          {edit?.id === m.id ? (
            <div style={{ gridColumn: '1/-1' }}>
              <label className="fld" style={{ marginTop: 0 }}><span>名前</span><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
              <label className="fld"><span>学年（任意）</span><input value={edit.grade} onChange={(e) => setEdit({ ...edit, grade: e.target.value })} /></label>
              <div className="two" style={{ marginTop: 8 }}>
                <button className="ghost" onClick={() => setEdit(null)}>やめる</button>
                <button className="ghost" disabled={!edit.name.trim()} onClick={() =>
                  save(() => api.updateMember(m.id, { name: edit.name.trim(), grade: edit.grade.trim() || null }).then(() => setEdit(null)), '保存しました')}>保存する</button>
              </div>
            </div>
          ) : (
            <span><b>{m.name}</b>{m.grade ? `（${m.grade}）` : ''}{!m.user_id && <small>　未ログイン</small>}
              {me.isPresident && <button className="lnk" style={{ display: 'inline', padding: '0 0 0 8px' }} onClick={() => setEdit({ id: m.id, name: m.name, grade: m.grade ?? '' })}>名前を直す</button>}</span>
          )}
          {me.isPresident && m.id !== me.id
            ? <button className="lnk" style={{ padding: 0 }} onClick={() => save(() => api.updateMember(m.id, { active: !m.active }), m.active ? '無効にしました' : '有効にしました')}>{m.active ? '無効にする' : '有効にする'}</button>
            : <span />}
          <small style={{ gridColumn: '1/-1' }}>{m.email}</small>
          <div className="roles">
            {(Object.keys(ROLE_LABEL) as Role[]).map((role) => (
              <label key={role}>
                <input type="checkbox" checked={m.roles.includes(role)} disabled={!me.isPresident || (m.id === me.id && role === 'president')}
                  onChange={(e) => save(() => api.updateMember(m.id, { roles: e.target.checked ? [...m.roles, role] : m.roles.filter((x) => x !== role) }), 'ロールを変更しました')} />
                {ROLE_LABEL[role]}
              </label>
            ))}
          </div>
        </div>
      ))}
      {settings.data && (
        <details style={{ marginTop: 12 }}>
          <summary>設定</summary>
          {([['receipt_due_days', '領収書の提出期限（現金を受け取ってから・日）'], ['undo_minutes', '承認を取り消せる時間（分）'], ['handover_code_seconds', '受け渡しコードの有効時間（秒）'], ['stale_days', '承認待ちを通知するまでの日数']] as const).map(([k, label]) => (
            <label className="fld" key={k}><span>{label}</span>
              <input inputMode="numeric" defaultValue={settings.data![k]} disabled={!me.canApprove}
                onBlur={async (e) => {
                  const v = toNum(e.target.value)
                  if (v > 0 && v !== settings.data![k]) { try { await api.saveSetting(k, v); toast('保存しました'); settings.reload() } catch (err) { toast((err as Error).message) } }
                }} /></label>
          ))}
        </details>
      )}
    </>
  )
}
