import { Link } from 'react-router-dom'
import { ErrorBox, FEATURES, Loading, PageHead, Steps, TabBar } from '../components/ui'
import { api } from '../lib/api'
import { given, md, nextLine, STATUS_LABEL, yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'
import type { Req } from '../lib/types'

const DONE: Req['status'][] = ['settled', 'rejected', 'withdrawn']

/** 申請：自分の申請（進行中・完了）。幹部は全員分の完了も見られる */
export default function Requests() {
  const me = useMe()
  const mine = useAsync(() => api.myRequests(me.id), [me.id])
  const all = useAsync(() => (me.isOfficer ? api.finishedRequests() : Promise.resolve([] as Req[])), [me.isOfficer])
  const open = (mine.data ?? []).filter((r) => !DONE.includes(r.status))
  const done = me.isOfficer ? (all.data ?? []) : (mine.data ?? []).filter((r) => DONE.includes(r.status))
  return (
    <>
      <div className="scr top">
        <PageHead f={FEATURES.requests} />
        <Link className="big" to="/apply">お金を申請する</Link>
        {mine.error && <ErrorBox message={mine.error} onRetry={mine.reload} />}
        {mine.loading && !mine.data && <Loading />}
        <h3>進行中</h3>
        {mine.data && open.length === 0 && <p className="empty">進行中の申請はありません</p>}
        <div className="cardgrid">
          {open.map((r) => (
            <Link key={r.id} className="rq" to={`/r/${r.id}`}>
              <div className="rqh"><span>{r.title}</span><b>{yen(given(r))}</b></div>
              <Steps r={r} />
              <p className="nx" style={{ margin: 0 }}>{nextLine(r)}</p>
            </Link>
          ))}
        </div>
        <h3>{me.isOfficer ? '完了した申請（全員分）' : '完了した申請'}</h3>
        {mine.data && done.length === 0 && <p className="empty">まだ完了した申請はありません</p>}
        <div className="cgrid">
          {done.map((r) => (
            <Link key={r.id} className="li" to={`/r/${r.id}`}>
              <span>{r.title}</span><b>{yen(r.used_amount ?? given(r))}</b>
              <small>{me.isOfficer && r.applicant ? `${r.applicant.name}・` : ''}{md(r.purchase_date ?? r.created_at)}</small>
              <small className="stale">{STATUS_LABEL[r.status]}</small>
            </Link>
          ))}
        </div>
        {me.isOfficer && <Link className="row" style={{ marginTop: 16 }} to="/kaikei/approvals"><span>全員の申請の承認は「承認・精算」へ</span><b>›</b></Link>}
      </div>
      <TabBar />
    </>
  )
}
