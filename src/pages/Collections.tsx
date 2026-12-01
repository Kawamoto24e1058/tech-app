import { useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ActionMenu, ErrorBox, FEATURES, FormCard, Header, Loading, PageHead, TabBar, ZoneHead, useToast } from '../components/ui'
import { api, rpc } from '../lib/api'
import { downloadCsv, toCsv } from '../lib/csv'
import { daysUntil, md, toNum, todayISO, yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'
import { buildEntries, cleanPricing, guestAmount, memberAmount, type GuestInput } from '../lib/pricing'
import { copyText, paymentNotice, rsvpNotice } from '../lib/notice'
import type { Collection, CollectionMember, CollectionStatus, MemberRow } from '../lib/types'

export const COLLECT_LABEL: Record<CollectionStatus, string> = { unpaid: '未払い', reported: '確認待ち', paid: '受け取り済み', exempt: '免除' }
const METHOD: Record<string, string> = { cash: '現金', transfer: '送金' }

function summary(c: Collection) {
  const ms = c.collection_members
  const target = ms.filter((m) => m.status !== 'exempt')
  const paid = ms.filter((m) => m.status === 'paid')
  const collected = paid.reduce((s, m) => s + m.amount, 0)
  const expected = target.reduce((s, m) => s + m.amount, 0)
  return { target: target.length, paid: paid.length, reported: ms.filter((m) => m.status === 'reported').length, collected, expected }
}

/** 名前で探して複数選ぶ */
function MemberPicker({ members, selected, onChange, exclude = [] }: {
  members: MemberRow[]; selected: string[]; onChange: (ids: string[]) => void; exclude?: string[]
}) {
  const [q, setQ] = useState('')
  const list = members.filter((m) => m.active && !exclude.includes(m.id))
  const shown = list.filter((m) => !q.trim() || (m.name + m.email).replace(/\s/g, '').toLowerCase().includes(q.replace(/\s/g, '').toLowerCase()))
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])
  const grades = [...new Set(list.map((m) => m.grade).filter((g): g is string => Boolean(g)))].sort()
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'end' }}>
        <label className="fld" style={{ margin: 0, flex: 1 }}><span>対象の部員（{selected.length}人を選択中）</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前で探す" /></label>
      </div>
      <div className="two" style={{ marginTop: 8 }}>
        <button className="ghost" style={{ marginTop: 0 }} onClick={() => onChange([...new Set([...selected, ...shown.map((m) => m.id)])])}>{q ? '表示中を全員選ぶ' : '全員を選ぶ'}</button>
        <button className="ghost" style={{ marginTop: 0 }} onClick={() => onChange([])}>選択を外す</button>
      </div>
      {grades.length > 0 && (
        <div className="chips">
          {grades.map((g) => {
            const ids = list.filter((m) => m.grade === g).map((m) => m.id)
            const all = ids.every((id) => selected.includes(id))
            return <button key={g} className={all ? 'on' : ''} onClick={() => onChange(all ? selected.filter((x) => !ids.includes(x)) : [...new Set([...selected, ...ids])])}>{g}（{ids.length}）</button>
          })}
        </div>
      )}
      <div className="picker">
        {shown.map((m) => (
          <label key={m.id} className={selected.includes(m.id) ? 'on' : ''}>
            <input type="checkbox" checked={selected.includes(m.id)} onChange={() => toggle(m.id)} />
            <span>{m.name}{m.grade ? `（${m.grade}）` : ''}</span>
          </label>
        ))}
        {shown.length === 0 && <p className="empty">該当する部員がいません</p>}
      </div>
    </div>
  )
}

/** OB・ゲスト（名簿にいない人）を名前で加える */
function GuestAdder({ onAdd }: { onAdd: (g: GuestInput[]) => void }) {
  const [cat, setCat] = useState('OB')
  const [names, setNames] = useState('')
  const [amount, setAmount] = useState('')
  const list = names.split(/\r?\n|[,、，]/).map((n) => n.trim()).filter(Boolean)
  return (
    <div className="sug" style={{ marginTop: 10 }}>
      <div className="two">
        <label className="fld" style={{ marginTop: 0 }}><span>区分</span>
          <select value={cat} onChange={(e) => setCat(e.target.value)}><option>OB</option><option>OG</option><option>ゲスト</option><option>先生</option></select></label>
        <label className="fld" style={{ marginTop: 0 }}><span>金額（空欄なら下の設定）</span><input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      </div>
      <label className="fld"><span>名前（1行に1人）</span><textarea rows={3} value={names} onChange={(e) => setNames(e.target.value)} placeholder={'佐々木 先輩\n伊藤 さん'} /></label>
      <button className="ghost" disabled={list.length === 0} onClick={() => {
        onAdd(list.map((name) => ({ name, category: cat, amount: amount.trim() ? toNum(amount) : null }))); setNames(''); setAmount('')
      }}>{list.length ? `${cat}として${list.length}人を加える` : '名前を入れてください'}</button>
    </div>
  )
}

/** 管理 → 集金 タブ */
/** 部費（年1回）：現役の全員が対象。受け取ると部費の資金に入金される */
function ClubFeeCreator({ onDone }: { onDone: (id: string) => void }) {
  const toast = useToast()
  const funds = useAsync(() => api.funds(), [])
  const clubFunds = (funds.data ?? []).filter((f) => f.active && f.kind === 'club_fee')
  const [fund, setFund] = useState('')
  const [amount, setAmount] = useState('1000')
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  const fid = fund || clubFunds[0]?.id || ''
  const create = async () => {
    setBusy(true)
    try {
      const id = await rpc<string>('create_club_fee', { p_fund_id: fid, p_amount: toNum(amount), p_title: null, p_due: due || null })
      toast('部費の集金を作りました')
      onDone(id)
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <>
      <p className="note" style={{ marginTop: 8 }}>現役の部員全員が対象になります（OB・退部の人は対象外）。受け取ったお金は自動で部費の残高に入ります。あとから入部した人も自動で対象に加わります。</p>
      {funds.data && clubFunds.length === 0 && <p className="err">部費の資金がありません。先に「残高・入金」で部費の資金を作ってください。</p>}
      {clubFunds.length > 1 && (
        <label className="fld"><span>入金先</span><select value={fid} onChange={(e) => setFund(e.target.value)}>
          {clubFunds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      )}
      <div className="two">
        <label className="fld"><span>1人あたり（円）</span><input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="fld"><span>期限（任意）</span><input type="date" value={due} min={todayISO()} onChange={(e) => setDue(e.target.value)} /></label>
      </div>
      <button className="big" disabled={busy || !fid || !(toNum(amount) > 0)} onClick={create}>
        {clubFunds.length === 1 ? `「${clubFunds[0].name}」の部費を集める` : '部費の集金を作る'}</button>
    </>
  )
}

export function CollectionsTab() {
  const me = useMe()
  const toast = useToast()
  const nav = useNavigate()
  const list = useAsync(() => api.collections(), [])
  const members = useAsync(() => api.members(), [])
  const [f, setF] = useState({ title: '', amount: '', due: '', note: '', cash: true, rsvp: false })
  const [sel, setSel] = useState<string[]>([])
  const [grades, setGrades] = useState<Record<string, string>>({})
  const [guestPrice, setGuestPrice] = useState('')
  const [guests, setGuests] = useState<GuestInput[]>([])
  const [overrides, setOverrides] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  const [custom, setCustom] = useState(false)
  if (list.error) return <ErrorBox message={list.error} onRetry={list.reload} />
  if (!list.data) return <Loading />
  const base = toNum(f.amount)
  const pricing = cleanPricing(grades, guestPrice)
  const chosen = (members.data ?? []).filter((m) => sel.includes(m.id))
  const gradeList = [...new Set(chosen.map((m) => m.grade ?? '').filter(Boolean))].sort()
  const entries = buildEntries({ base, pricing, members: chosen, guests, overrides })
  const total = entries.reduce((t, e) => t + e.amount, 0)
  const create = async () => {
    setBusy(true)
    try {
      const id = await rpc<string>('create_collection', {
        p_title: f.title, p_amount: base, p_due: f.due || null, p_note: f.note, p_into_cash: f.cash, p_pricing: pricing, p_rsvp: f.rsvp,
        p_entries: entries.map((e) => ({ member_id: e.member_id, guest_name: e.guest_name, amount: e.amount, category: e.category })),
      })
      toast('集金を作りました')
      nav(`/collect/${id}`)
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  const open = list.data.filter((c) => !c.closed_at)
  const closed = list.data.filter((c) => c.closed_at)
  const card = (c: Collection) => {
    const s = summary(c)
    return (
      <Link key={c.id} className="rq" to={`/collect/${c.id}`}>
        <div className="rqh"><span>{c.club_fee && <em className="title-chip" style={{ marginLeft: 0, marginRight: 6 }}>部費</em>}{c.title}</span><b>{yen(s.collected)}／{yen(s.expected)}</b></div>
        <div className="bar" style={{ margin: '10px 0 6px' }}><i className="av" style={{ width: `${s.target ? (s.paid / s.target) * 100 : 0}%` }} /></div>
        <p className="nx" style={{ margin: 0 }}>{s.paid}/{s.target}人{s.reported ? `・確認待ち ${s.reported}人` : ''}{c.due && !c.closed_at ? `・期限 ${md(c.due)}` : ''}{c.closed_at ? '・締め済み' : ''}</p>
      </Link>
    )
  }
  const createForm = (
    <>
      <FormCard n={1} title="何の集金？" hint="部員の画面にもこの名前で表示されます">
        <label className="fld"><span>名前</span><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="例：12月の打ち上げ" /></label>
        <div className="two">
          <label className="fld"><span>期限（任意）</span><input type="date" value={f.due} min={todayISO()} onChange={(e) => setF({ ...f, due: e.target.value })} /></label>
          <label className="fld"><span>メモ（任意）</span><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="例：当日会場で集めます" /></label>
        </div>
      </FormCard>
      <FormCard n={2} title="誰から集める？" hint="部員はチェックで選びます。アプリを使わないOB・ゲストは名前で足します">
        {members.data ? <MemberPicker members={members.data} selected={sel} onChange={setSel} /> : <Loading />}
        <div className="fsub"><b>OB・ゲスト（任意）</b><small>名前を1行に1人ずつ書いて「追加」</small>
          <GuestAdder onAdd={(g) => setGuests([...guests, ...g])} /></div>
      </FormCard>
      <FormCard n={3} title="いくら？" hint="まず全員に同じ金額を入れます。人によって変える場合は下で設定します">
        <label className="fld"><span>基本の金額（円）</span><input inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="3000" /></label>
        <button type="button" className="toggle-row" aria-expanded={custom} onClick={() => setCustom(!custom)}>
          <span>人によって金額を変える<small>学年ごと・OBやゲスト・一人ずつ</small></span><em>{custom ? '閉じる' : '設定する ›'}</em>
        </button>
        {custom && (
          <>
            {gradeList.length > 0 && (
              <div className="fsub"><b>学年ごとの金額</b><small>空欄は基本の金額になります</small>
                <div className="grades">
                  {gradeList.map((g) => (
                    <label key={g} className="fld" style={{ margin: 0 }}><span>{g}（{chosen.filter((m) => m.grade === g).length}人）</span>
                      <input inputMode="numeric" value={grades[g] ?? ''} placeholder={base ? String(base) : ''} onChange={(e) => setGrades({ ...grades, [g]: e.target.value })} /></label>
                  ))}
                </div>
                {chosen.some((m) => !m.grade) && <p className="note">学年が未登録の人は基本の金額になります。</p>}
              </div>
            )}
            <div className="fsub"><b>OB・ゲストの金額</b>
              <label className="fld" style={{ marginTop: 4 }}><span>OB・ゲストの金額（空欄は基本の金額）</span>
                <input inputMode="numeric" value={guestPrice} placeholder={base ? String(base) : ''} onChange={(e) => setGuestPrice(e.target.value)} /></label>
            </div>
            {entries.length > 0 && (
              <div className="fsub"><b>一人ずつの金額</b><small>ここで変えた人は「個別」になります</small>
                <div className="cgrid">
                  {entries.map((e) => (
                    <div key={e.key} className="crow">
                      <div><b>{e.label}</b><small>{e.category ?? '区分なし'}{e.key in overrides ? '・個別' : ''}</small></div>
                      <div className="cbtns">
                        <input className="amt-in" inputMode="numeric" value={String(e.amount)} aria-label={`${e.label}の金額`}
                          onChange={(ev) => setOverrides({ ...overrides, [e.key]: toNum(ev.target.value) })} />
                        {e.guest_name && <button className="lnk" onClick={() => { const i = Number(e.key.slice(2)); setGuests(guests.filter((_, k) => k !== i)); setOverrides({}) }}>外す</button>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </FormCard>
      <FormCard n={4} title="集め方" hint="必要なものだけチェックしてください">
        <label className="opt"><input type="checkbox" checked={f.rsvp} onChange={(e) => setF({ ...f, rsvp: e.target.checked })} />
          <span><b>先に出欠を取る</b><small>部員がアプリで「参加する／しない」を答え、不参加の人は自動で対象外になります</small></span></label>
        <label className="opt"><input type="checkbox" checked={f.cash} onChange={(e) => setF({ ...f, cash: e.target.checked })} />
          <span><b>現金を金庫の記録に入れる</b><small>現金で受け取った分が、月1回の金庫の照合の対象になります</small></span></label>
      </FormCard>
      <div className="sumbar">
        <div><small>{entries.length ? `${entries.length}人が対象` : '対象の人を選んでください'}</small><b>合計 {yen(total)}</b></div>
        <button className="b1" disabled={busy || !f.title.trim() || entries.length === 0} onClick={create}
          aria-label={entries.length ? `${entries.length}人・合計 ${yen(total)} の集金を作る` : '集金を作る'}>集金を作る</button>
      </div>
    </>
  )
  return (
    <>
      {me.isOfficer && (
        <ActionMenu defaultOpen={list.data.length === 0 ? 'new' : undefined} items={[
          { key: 'new', icon: 'plus', tone: 'main', title: '新しい集金を作る', desc: '打ち上げ・合宿など。人ごとの金額や出欠も設定できます', body: createForm },
          { key: 'fee', icon: 'yen', title: '部費の集金を作る（年1回）', desc: '現役の全員から。受け取ると部費の残高に入ります', body: <ClubFeeCreator onDone={(id) => nav(`/collect/${id}`)} />, hidden: !me.canApprove || open.some((c) => c.club_fee) },
        ]} />
      )}
      <h3>集金中（{open.length}）</h3>
      {open.length === 0 && <p className="empty">集金中のものはありません</p>}
      <div className="cardgrid">{open.map(card)}</div>
      {closed.length > 0 && <details><summary>締めた集金（{closed.length}）</summary><div className="cardgrid">{closed.map(card)}</div></details>}
    </>
  )
}

/** 集金の詳細：受け取りを一覧でつけていく */
export function CollectionDetail() {
  const { id = '' } = useParams()
  const toast = useToast()
  const col = useAsync(() => api.collection(id), [id])
  const members = useAsync(() => api.members(), [])
  const [filter, setFilter] = useState<'todo' | 'paid' | 'all'>('todo')
  const [q, setQ] = useState('')
  const [add, setAdd] = useState<string[]>([])
  const [spend, setSpend] = useState({ amount: '', note: '' })
  const [busyId, setBusyId] = useState<string | null>(null)
  const [edit, setEdit] = useState<{ id: string; amount: string; category: string } | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const nameOf = (m: CollectionMember) => m.member?.name ?? m.guest_name ?? ''
  const sorted = useMemo(() => [...(col.data?.collection_members ?? [])]
    .sort((a, b) => Number(Boolean(a.guest_name)) - Number(Boolean(b.guest_name)) || nameOf(a).localeCompare(nameOf(b), 'ja')), [col.data])
  if (col.error) return <><Header title="集金" back="/collect" /><div className="scr"><ErrorBox message={col.error} onRetry={col.reload} /></div></>
  if (!col.data) return <><Header title="集金" back="/collect" /><Loading /></>
  const c = col.data
  const s = summary(c)
  const spent = (c.collection_spends ?? []).reduce((t, x) => t + x.amount, 0)
  const cashIn = c.collection_members.filter((m) => m.status === 'paid' && m.paid_method === 'cash').reduce((t, m) => t + m.amount, 0)
  const closed = Boolean(c.closed_at)
  const members_ = c.collection_members.filter((m) => m.member_id)
  const noAnswer = members_.filter((m) => m.attending == null && m.status === 'unpaid')
  const unpaid = c.collection_members.filter((m) => m.status === 'unpaid' && (!c.rsvp || !m.member_id || m.attending !== null))
  const copy = async (text: string) => {
    if (await copyText(text)) { setCopied(null); toast('コピーしました。LINEやDiscordに貼ってください') } else setCopied(text)
  }
  const run = async (fn: string, args: Record<string, unknown>, msg: string, key?: string) => {
    setBusyId(key ?? fn)
    try { await rpc(fn, args); toast(msg); col.reload(); return true } catch (e) { toast((e as Error).message); return false } finally { setBusyId(null) }
  }
  const rows = sorted.filter((m) => (filter === 'todo' ? m.status === 'unpaid' || m.status === 'reported' : filter === 'paid' ? m.status === 'paid' : true))
    .filter((m) => !q.trim() || nameOf(m).replace(/\s/g, '').includes(q.replace(/\s/g, '')))
  const priceRule = [
    `基本 ${yen(c.amount)}`,
    ...Object.entries(c.pricing?.grades ?? {}).map(([g, v]) => `${g} ${yen(v)}`),
    ...(c.pricing?.guest != null ? [`OB・ゲスト ${yen(c.pricing.guest)}`] : []),
  ].join('／')
  const row = (m: CollectionMember) => {
    const name = nameOf(m)
    const busy = busyId === m.id
    if (edit?.id === m.id) {
      return (
        <div key={m.id} className="crow">
          <div><b>{name}</b><small>金額と区分を変える</small></div>
          <div className="cbtns">
            <input className="amt-in" inputMode="numeric" value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} aria-label="金額" />
            <input className="amt-in" style={{ width: 110 }} value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} placeholder="区分" aria-label="区分" />
            <button className="b1" disabled={busy} onClick={async () => { if (await run('set_collection_amount', { p_entry_id: m.id, p_amount: toNum(edit.amount), p_category: edit.category }, '金額を変えました', m.id)) setEdit(null) }}>保存</button>
            <button className="lnk" onClick={() => setEdit(null)}>やめる</button>
          </div>
        </div>
      )
    }
    return (
      <div key={m.id} className="crow">
        <div>
          <b>{name}{m.guest_name && <span className="chip" style={{ marginLeft: 6 }}>{m.category ?? 'ゲスト'}</span>}　{yen(m.amount)}</b>
          <small className={m.status === 'reported' ? 'okc' : ''}>
            {COLLECT_LABEL[m.status]}
            {m.status === 'reported' && m.reported_method ? `（${METHOD[m.reported_method]}で払ったと報告）` : ''}
            {m.status === 'paid' && m.paid_method ? `（${METHOD[m.paid_method]}）` : ''}
            {m.status === 'exempt' && m.exempt_reason ? `（${m.exempt_reason}）` : ''}
            {!m.guest_name && m.category ? `・${m.category}` : ''}
            {c.rsvp && m.member_id && m.status === 'unpaid' ? (m.attending ? '・参加' : '・出欠未回答') : ''}
          </small>
          {!closed && m.status !== 'paid' && (
            <span className="minor">
              <button className="lnk" onClick={() => setEdit({ id: m.id, amount: String(m.amount), category: m.category ?? '' })}>金額を変える</button>
              {m.status !== 'exempt' && <button className="lnk" disabled={busy} onClick={() => run('set_collection_exempt', { p_entry_id: m.id, p_exempt: true, p_reason: '不参加' }, `${name}さんを免除にしました`, m.id)}>免除</button>}
              {m.status === 'exempt' && <button className="lnk" disabled={busy} onClick={() => run('set_collection_exempt', { p_entry_id: m.id, p_exempt: false }, '免除を戻しました', m.id)}>免除を戻す</button>}
              <button className="lnk" disabled={busy} onClick={() => run('remove_collection_entry', { p_entry_id: m.id }, `${name}さんを外しました`, m.id)}>外す</button>
            </span>
          )}
        </div>
        {!closed && (m.status === 'unpaid' || m.status === 'reported') && (
          <div className="cbtns">
            <button className="b1" disabled={busy} onClick={() => run('confirm_collection_paid', { p_entry_id: m.id, p_paid: true, p_method: m.reported_method ?? 'cash' }, `${name}さんの受け取りを記録しました`, m.id)}>
              {m.reported_method === 'transfer' ? '送金を確認' : '受け取った'}</button>
            {m.reported_method !== 'transfer' && <button className="lnk" disabled={busy} onClick={() => run('confirm_collection_paid', { p_entry_id: m.id, p_paid: true, p_method: 'transfer' }, `${name}さんの送金を記録しました`, m.id)}>送金だった</button>}
          </div>
        )}
        {!closed && m.status === 'paid' && <button className="lnk" disabled={busy} onClick={() => run('confirm_collection_paid', { p_entry_id: m.id, p_paid: false }, '受け取りを取り消しました', m.id)}>取り消す</button>}
      </div>
    )
  }
  const exportCsv = () => downloadCsv(`tech-kaikei_collection_${todayISO()}.csv`, toCsv(
    ['集金', '名前', '区分', '金額', '状態', '払い方', '受け取り日時', 'メモ'],
    sorted.map((m) => [c.title, nameOf(m), m.category ?? (m.guest_name ? 'ゲスト' : ''), m.amount, COLLECT_LABEL[m.status],
      m.paid_method ? METHOD[m.paid_method] : m.reported_method ? METHOD[m.reported_method] : '',
      m.paid_at ? m.paid_at.replace('T', ' ').slice(0, 16) : '', m.exempt_reason])))
  const addEntries = (entries: { member_id?: string; guest_name?: string; amount: number; category: string | null }[], msg: string) =>
    run('add_collection_entries', { p_id: c.id, p_entries: entries }, msg)
  return (
    <>
      <Header title="集金" back="/collect" />
      <div className="scr flow">
        <p className="kind">{priceRule}{c.due ? `・期限 ${md(c.due)}${!closed && daysUntil(c.due) < 0 ? '（過ぎています）' : ''}` : ''}{closed ? '・締め済み' : ''}</p>
        <h2 className="item">{c.title}</h2>
        {c.note && <p className="mute" style={{ margin: 0 }}>{c.note}</p>}
        <div className="stats">
          <div><small>集まった</small><b>{yen(s.collected)}</b><small>見込み {yen(s.expected)}</small></div>
          <div><small>払った人</small><b>{s.paid}/{s.target}人</b><small>{s.reported ? `確認待ち ${s.reported}人` : '　'}</small></div>
          <div><small>手元の残り</small><b>{yen(s.collected - spent)}</b><small>支払い {yen(spent)}</small></div>
        </div>
        <div className="bar"><i className="av" style={{ width: `${s.target ? (s.paid / s.target) * 100 : 0}%` }} /></div>
        {c.into_cash && <p className="note" style={{ marginTop: 0 }}>現金で受け取った {yen(cashIn)} は金庫の出納に記録されています。</p>}
        {c.rsvp && (
          <div className="sug" style={{ marginTop: 8 }}>
            <p style={{ margin: 0 }}>出欠：参加 {members_.filter((m) => m.attending === true).length}人・不参加 {members_.filter((m) => m.attending === false).length}人・未回答 {noAnswer.length}人</p>
          </div>
        )}
        <FormCard title="受け取りの記録" hint={closed ? '締めた集金です。変更するときは下の「締めを解除する」' : 'お金を受け取ったら、その人の「受け取った」を押します'}>
          <div className="seg" style={{ marginTop: 8 }}>
            <button className={filter === 'todo' ? 'on' : ''} onClick={() => setFilter('todo')}>まだ（{c.collection_members.filter((m) => m.status === 'unpaid' || m.status === 'reported').length}）</button>
            <button className={filter === 'paid' ? 'on' : ''} onClick={() => setFilter('paid')}>受け取り済み（{s.paid}）</button>
            <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>全員（{c.collection_members.length}）</button>
          </div>
          {c.collection_members.length > 8 && <label className="fld"><span>名前で探す</span><input value={q} onChange={(e) => setQ(e.target.value)} /></label>}
          <div className="cgrid">{rows.map(row)}</div>
          {rows.length === 0 && <p className="empty" style={{ marginTop: 12 }}>{filter === 'todo' ? '全員から受け取りました' : '該当する人がいません'}</p>}
        </FormCard>
        {(c.collection_spends ?? []).length > 0 && (
          <FormCard title="集めたお金からの支払い" hint={`合計 ${yen(spent)}`}>
            {(c.collection_spends ?? []).map((x) => <div className="lr" key={x.id}><span>{md(x.created_at)}</span><span>{x.note ?? '支払い'}</span><b>−{yen(x.amount)}</b></div>)}
          </FormCard>
        )}
        <ActionMenu title="そのほかの操作" items={[
          { key: 'notice', icon: 'file', title: '催促文をコピー', desc: 'まだの人の名前入りの文。LINEやDiscordに貼ります', hidden: closed, body: (
            <>
              <div className="two" style={{ marginTop: 8 }}>
                <button className="ghost" style={{ marginTop: 0 }} disabled={unpaid.length === 0} onClick={() => copy(paymentNotice(c.title, c.due, unpaid.map((m) => ({ name: nameOf(m), amount: m.amount }))))}>支払いの催促文</button>
                {c.rsvp && <button className="ghost" style={{ marginTop: 0 }} disabled={noAnswer.length === 0} onClick={() => copy(rsvpNotice(c.title, c.due, noAnswer.map(nameOf)))}>出欠の催促文</button>}
              </div>
              {copied && <textarea className="copied" readOnly rows={6} value={copied} onFocus={(e) => e.target.select()} />}
            </>
          ) },
          { key: 'spend', icon: 'out', title: '集めたお金から支払う', desc: 'お店への支払いなど。手元の残りから引きます', hidden: closed, body: (
            <>
              <div className="two">
                <label className="fld"><span>金額（円）</span><input inputMode="numeric" value={spend.amount} onChange={(e) => setSpend({ ...spend, amount: e.target.value })} /></label>
                <label className="fld"><span>内容</span><input value={spend.note} onChange={(e) => setSpend({ ...spend, note: e.target.value })} placeholder="例：お店への支払い" /></label>
              </div>
              <button className="big" disabled={!(toNum(spend.amount) > 0)} onClick={async () => {
                if (await run('record_collection_spend', { p_id: c.id, p_amount: toNum(spend.amount), p_note: spend.note }, '支払いを記録しました')) setSpend({ amount: '', note: '' })
              }}>支払いを記録する</button>
            </>
          ) },
          { key: 'member', icon: 'plus', title: '部員を追加', desc: 'あとから参加することになった部員', hidden: closed, body: (
            <>
              {members.data && <MemberPicker members={members.data} selected={add} onChange={setAdd} exclude={c.collection_members.map((m) => m.member_id ?? '')} />}
              <button className="big" disabled={add.length === 0} onClick={async () => {
                const ms = (members.data ?? []).filter((m) => add.includes(m.id))
                if (await addEntries(ms.map((m) => ({ member_id: m.id, amount: memberAmount(c.pricing ?? {}, c.amount, m.grade), category: m.grade })), `${ms.length}人を追加しました`)) setAdd([])
              }}>{add.length}人を追加する（金額は条件どおり）</button>
            </>
          ) },
          { key: 'guest', icon: 'user', title: 'OB・ゲストを追加', desc: 'アプリを使わない人を名前で追加', hidden: closed, body: (
            <GuestAdder onAdd={(gs) => addEntries(gs.map((g) => ({ guest_name: g.name, category: g.category, amount: guestAmount(c.pricing ?? {}, c.amount, g.amount) })), `${gs.length}人を追加しました`)} />
          ) },
          { key: 'csv', icon: 'export', tone: 'quiet', title: 'CSVで書き出す', desc: '一覧をExcelやスプレッドシートで開けます', body: <button className="big" onClick={exportCsv}>書き出す</button> },
          { key: 'close', icon: 'lock', tone: 'quiet', title: closed ? '締めを解除する' : '締める', desc: closed ? 'もう一度受け取りを記録できるようにします' : '集め終わったら。一覧から「締めた集金」に移ります', body: (
            <button className="big" onClick={() => run('close_collection', { p_id: c.id, p_close: !closed }, closed ? '締めを解除しました' : '締めました')}>{closed ? '締めを解除する' : '締める'}</button>
          ) },
        ]} />
      </div>
    </>
  )
}

/** 部員のホームに出す、自分の支払い */
export function MyCollections({ memberId, empty, heading = true }: { memberId: string; empty?: ReactNode; heading?: boolean }) {
  const toast = useToast()
  const mine = useAsync(() => api.myCollections(memberId), [memberId])
  const [busy, setBusy] = useState(false)
  const selfDeclined = (m: { status: string; exempt_reason: string | null }) => m.status === 'exempt' && m.exempt_reason === '不参加（本人の回答）'
  const items = (mine.data ?? []).filter((m) => m.collection && !m.collection.closed_at
    && (m.status === 'unpaid' || m.status === 'reported' || (m.collection.rsvp && selfDeclined(m))))
  if (items.length === 0) return <>{empty ?? null}</>
  const call = async (fn: string, args: Record<string, unknown>, msg: string) => {
    setBusy(true)
    try { await rpc(fn, args); toast(msg); mine.reload() } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <>
      {heading && <h3>集金</h3>}
      {items.map((m) => {
        const c = m.collection!
        const left = c.due ? daysUntil(c.due) : null
        const declined = selfDeclined(m)
        const ask = c.rsvp && m.status === 'unpaid' && m.attending == null
        const label = declined ? '不参加と回答済み' : ask ? '出欠を教えてください' : m.status === 'reported' ? '会計担当の確認待ち' : '払ってください'
        return (
          <section key={m.collection_id} className={`todo a-green ${m.status === 'reported' || declined ? 'calm' : left != null && left <= 2 ? 'warn' : 'feature'}`} style={{ marginBottom: 10 }}>
            <small>{label}</small>
            <h4>{c.title}　{yen(m.amount)}</h4>
            <p>{c.due ? (left! < 0 ? `期限を${-left!}日過ぎています` : `期限 ${md(c.due)}（あと${left}日）`) : '期限なし'}{c.note ? `・${c.note}` : ''}</p>
            {ask && (
              <div className="btns">
                <button className="b1" disabled={busy} onClick={() => call('respond_collection', { p_id: m.collection_id, p_attend: true }, '参加で回答しました')}>参加する</button>
                <button className="b2" disabled={busy} onClick={() => call('respond_collection', { p_id: m.collection_id, p_attend: false }, '不参加で回答しました')}>参加しない</button>
              </div>
            )}
            {!ask && m.status === 'unpaid' && (
              <div className="btns">
                <button className="b1" disabled={busy} onClick={() => call('report_collection_paid', { p_id: m.collection_id, p_method: 'cash' }, '伝えました。会計担当が確認すると完了です')}>現金で払った</button>
                <button className="b2" disabled={busy} onClick={() => call('report_collection_paid', { p_id: m.collection_id, p_method: 'transfer' }, '伝えました。会計担当が確認すると完了です')}>送金した</button>
                {c.rsvp && <button className="lnk" style={{ color: 'inherit' }} disabled={busy} onClick={() => call('respond_collection', { p_id: m.collection_id, p_attend: false }, '不参加に変えました')}>不参加に変える</button>}
              </div>
            )}
            {m.status === 'reported' && <p style={{ marginTop: 6 }}>{m.reported_method === 'transfer' ? '送金' : '現金'}で払ったと伝えました</p>}
            {declined && <div className="btns"><button className="b2" disabled={busy} onClick={() => call('respond_collection', { p_id: m.collection_id, p_attend: true }, '参加に変えました')}>やっぱり参加する</button></div>}
          </section>
        )
      })}
    </>
  )
}

/** 集金のページ：自分の支払い。幹部は集金の作成と管理も */
export function CollectPage() {
  const me = useMe()
  const mine = useAsync(() => api.myCollections(me.id), [me.id])
  const history = (mine.data ?? []).filter((m) => m.collection && (m.status === 'paid' || m.collection.closed_at))
  return (
    <>
      <div className="scr top">
        <PageHead f={FEATURES.collect} sub={me.isOfficer ? '参加費・部費を集めて、誰が払ったかを記録します' : 'あなたが払う参加費・部費が出ます'} />
        {me.isOfficer && <ZoneHead icon="user" title="あなたの支払い" sub="自分が払う参加費・部費" />}
        <MyCollections memberId={me.id} heading={false} empty={<p className="empty">いま払うものはありません</p>} />
        {me.isOfficer && <><ZoneHead icon="collect" title="集金の管理（幹部）" sub="集金を作る・受け取りを記録する" /><CollectionsTab /></>}
        {history.length > 0 && (
          <details style={{ marginTop: 16 }}>
            <summary>自分の支払いの履歴（{history.length}）</summary>
            {history.map((m) => (
              <div key={m.id} className="li"><span>{m.collection!.title}</span><b>{yen(m.amount)}</b>
                <small>{m.paid_at ? md(m.paid_at) : ''}</small><small className="stale">{COLLECT_LABEL[m.status]}</small></div>
            ))}
          </details>
        )}
      </div>
      <TabBar />
    </>
  )
}
