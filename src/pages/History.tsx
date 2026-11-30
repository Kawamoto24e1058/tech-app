import { Link } from 'react-router-dom'
import { ErrorBox, Loading, TabBar } from '../components/ui'
import { api } from '../lib/api'
import { given, md, STATUS_LABEL, yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'
import type { Req } from '../lib/types'

const DONE: Req['status'][] = ['settled', 'rejected', 'withdrawn']

export default function History() {
  const me = useMe()
  const mine = useAsync(() => api.myRequests(me.id), [me.id])
  const all = useAsync(() => (me.isOfficer ? api.finishedRequests() : Promise.resolve([] as Req[])), [me.isOfficer])
  const open = (mine.data ?? []).filter((r) => !DONE.includes(r.status))
  const done = me.isOfficer ? (all.data ?? []) : (mine.data ?? []).filter((r) => DONE.includes(r.status))
  const row = (r: Req, showName: boolean) => (
    <Link key={r.id} className="li" to={`/r/${r.id}`}>
      <span>{r.title}</span><b>{yen(r.used_amount ?? given(r))}</b>
      <small>{showName && r.applicant ? `${r.applicant.name}・` : ''}{md(r.purchase_date ?? r.created_at)}</small>
      <small className={`stale ${r.status === 'returned' ? 'w' : ''}`}>{STATUS_LABEL[r.status]}</small>
    </Link>
  )
  return (
    <>
      <div className="scr top">
        <div className="ttl"><h1>履歴</h1></div>
        {mine.error && <ErrorBox message={mine.error} onRetry={mine.reload} />}
        {mine.loading && !mine.data && <Loading />}
        {open.length > 0 && <><h3>自分の進行中の申請</h3>{open.map((r) => row(r, false))}</>}
        <h3>{me.isOfficer ? '完了した申請（全員分）' : '完了した申請'}</h3>
        {mine.data && done.length === 0 && <p className="empty">まだ完了した申請はありません</p>}
        {done.map((r) => row(r, me.isOfficer))}
      </div>
      <TabBar />
    </>
  )
}
