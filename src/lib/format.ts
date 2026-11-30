import type { Req } from './types'

export const yen = (n: number | null | undefined) => '¥' + Math.round(n ?? 0).toLocaleString('ja-JP')
export const toNum = (s: string | number | null | undefined) => Number(String(s ?? '').replace(/[^\d]/g, '')) || 0

export function todayISO(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export function md(iso: string | null | undefined) {
  if (!iso) return '—'
  const [, m, d] = iso.slice(0, 10).split('-')
  return `${Number(m)}/${Number(d)}`
}
/** 今日から見て何日後か（過去は負） */
export function daysUntil(iso: string) {
  const a = new Date(todayISO() + 'T00:00:00')
  const b = new Date(iso.slice(0, 10) + 'T00:00:00')
  return Math.round((b.getTime() - a.getTime()) / 86400000)
}
export function daysAgo(ts: string) {
  return -daysUntil(todayISO(new Date(ts)))
}
export const given = (r: Req) =>
  r.request_allocations.length ? r.request_allocations.reduce((s, a) => s + a.amount, 0) : r.amount_requested
export const settlementOf = (r: Req) => (Array.isArray(r.settlements) ? r.settlements[0] : r.settlements) ?? null

export const STATUS_LABEL: Record<Req['status'], string> = {
  pending: '確認待ち', returned: '差し戻し', rejected: '却下', withdrawn: '取り下げ', approved: '現金渡し待ち',
  handed: '受け取り確認待ち', received: '領収書待ち', receipt_submitted: '精算待ち', settled: '完了',
}

export function stepIndex(r: Req) {
  const names = r.type === 'advance' ? ['申請', '確認', '現金', '領収書', '完了'] : ['申請', '確認', '現金', '完了']
  const s = r.status
  const i = s === 'pending' || s === 'returned' ? 1
    : s === 'approved' || s === 'handed' ? 2
    : s === 'received' || s === 'receipt_submitted' ? 3
    : s === 'settled' ? names.length : 0
  return { names, i }
}

/** 部員に見せる「次に誰が何をするか」 */
export function nextLine(r: Req) {
  const rest = given(r) - (r.used_amount ?? 0)
  switch (r.status) {
    case 'pending': return '会計担当が確認しています'
    case 'returned': return `差し戻されました：${r.decision_reason ?? ''}`
    case 'rejected': return `却下：${r.decision_reason ?? ''}`
    case 'withdrawn': return '取り下げました'
    case 'approved': return '承認されました。会計担当から現金を受け取ってください'
    case 'handed': return '現金を受け取ったら「受け取りました」を押してください'
    case 'received': return r.receipt_due ? `領収書を出してください（あと${daysUntil(r.receipt_due)}日）` : '領収書を出してください'
    case 'receipt_submitted': return rest > 0 ? `余り${yen(rest)}を会計担当に返してください` : '会計担当が確認しています'
    case 'settled': {
      const st = settlementOf(r)
      return st && st.returned_amount > 0 ? `完了。余り${yen(st.returned_amount)}は返却済み` : '完了しました'
    }
  }
}
