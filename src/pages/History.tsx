import { Link } from 'react-router-dom'
import { ErrorBox, Loading, TabBar } from '../components/ui'
import { api } from '../lib/api'
import { given, md, STATUS_LABEL, yen } from '../lib/format'
import { useAsync, useMe } from '../lib/hooks'

export default function History() {
  const me = useMe()
  const list = useAsync(() => (me.isOfficer ? api.finishedRequests() : api.myRequests(me.id)), [me.id, me.isOfficer])
  const rows = (list.data ?? []).filter((r) => me.isOfficer || ['settled', 'rejected', 'withdrawn'].includes(r.status))
  return (
    <>
      <div className="scr top">
        <div className="ttl"><h1>履歴</h1></div>
        {me.isOfficer && <p className="mute">幹部は全員分の完了した申請を見られます</p>}
        {list.error && <ErrorBox message={list.error} onRetry={list.reload} />}
        {list.loading && !list.data && <Loading />}
        {list.data && rows.length === 0 && <p className="empty">まだ履歴はありません</p>}
        {rows.map((r) => (
          <Link key={r.id} className="li" to={`/r/${r.id}`}>
            <span>{r.title}</span><b>{yen(r.used_amount ?? given(r))}</b>
            <small>{me.isOfficer && r.applicant ? `${r.applicant.name}・` : ''}{md(r.purchase_date ?? r.created_at)}</small>
            <small className="stale">{STATUS_LABEL[r.status]}</small>
          </Link>
        ))}
      </div>
      <TabBar />
    </>
  )
}
