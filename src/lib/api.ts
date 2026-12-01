import { supabase } from './supabase'
import type { CashRow, Category, Collection, MyCollection, Fund, FundBalance, IncomeReport, LedgerRow, Loan, MemberRow, Req, RequestStatus } from './types'

export async function rpc<T = void>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(friendly(error.message))
  return data as T
}

function friendly(msg: string) {
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return '通信できませんでした。電波の良いところでもう一度試してください'
  if (/JWT|not authenticated/i.test(msg)) return 'ログインの期限が切れました。ログインし直してください'
  return msg
}

async function q<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p
  if (error) throw new Error(friendly(error.message))
  return data as T
}

const REQ = '*, request_allocations(fund_id, amount), receipts(*), settlements(used_amount, returned_amount), applicant:members!requests_applicant_id_fkey(name)'

export const api = {
  myRequests: (memberId: string) =>
    q<Req[]>(supabase.from('requests').select(REQ).eq('applicant_id', memberId).order('created_at', { ascending: false })),
  request: (id: string) => q<Req>(supabase.from('requests').select(REQ).eq('id', id).single()),
  requestsByStatus: (statuses: RequestStatus[]) =>
    q<Req[]>(supabase.from('requests').select(REQ).in('status', statuses).order('created_at', { ascending: true })),
  finishedRequests: () =>
    q<Req[]>(supabase.from('requests').select(REQ).in('status', ['settled', 'rejected', 'withdrawn'])
      .order('updated_at', { ascending: false }).limit(100)),
  loans: () => q<Loan[]>(supabase.from('personal_debts').select('*').order('created_at', { ascending: false })),
  memberNames: () => rpc<{ id: string; name: string }[]>('list_member_names'),
  categories: () => q<Category[]>(supabase.from('categories').select('*').order('sort')),
  funds: () => q<Fund[]>(supabase.from('funds').select('*').order('fiscal_year', { ascending: false })),
  balances: () => q<FundBalance[]>(supabase.from('fund_balances').select('*')),
  ledger: () => q<LedgerRow[]>(supabase.from('fund_ledger').select('*').order('id', { ascending: false }).limit(1000)),
  cashEntries: () => q<CashRow[]>(supabase.from('cash_entries').select('*').order('id', { ascending: true }).limit(5000)),
  allRequests: () => q<Req[]>(supabase.from('requests').select(REQ).order('created_at', { ascending: true }).limit(5000)),
  cashBook: async () => (await q<{ balance: number }[]>(supabase.from('cash_book').select('balance')))[0]?.balance ?? 0,
  reconciliations: () =>
    q<{ id: string; book_amount: number; actual_amount: number; created_at: string }[]>(
      supabase.from('reconciliations').select('*').order('created_at', { ascending: false }).limit(6)),
  collections: () =>
    q<Collection[]>(supabase.from('collections').select('*, collection_members(id, member_id, amount, status, reported_method, paid_method, attending)')
      .order('created_at', { ascending: false }).limit(100)),
  collection: (id: string) =>
    q<Collection>(supabase.from('collections')
      .select('*, collection_members(*, member:members!collection_members_member_id_fkey(name, grade)), collection_spends(*)').eq('id', id).single()),
  myCollections: (memberId: string) =>
    q<MyCollection[]>(supabase.from('collection_members').select('*, collection:collections(*)').eq('member_id', memberId)),
  members: () => q<MemberRow[]>(supabase.from('members').select('*').order('name')),
  settings: async () => {
    const rows = await q<{ key: string; value: number }[]>(supabase.from('app_settings').select('*'))
    return Object.fromEntries(rows.map((r) => [r.key, Number(r.value)])) as Record<string, number>
  },
  saveSetting: (key: string, value: number) => q(supabase.from('app_settings').update({ value }).eq('key', key).select()),
  addMember: (m: { email: string; name: string; grade: string | null; roles: string[]; student_id?: string | null }) =>
    q(supabase.from('members').insert({ ...m, email: m.email.trim().toLowerCase(), student_id: m.student_id || sidOf(m.email) }).select()),
  addMembers: (rows: { email: string; name: string; grade: string | null }[]) =>
    q(supabase.from('members').insert(rows.map((r) => ({ ...r, email: r.email.trim().toLowerCase(), roles: [], student_id: sidOf(r.email) }))).select('id')),
  updateMember: (id: string, patch: Partial<Pick<MemberRow, 'roles' | 'active' | 'name' | 'grade' | 'status' | 'titles' | 'student_id'>>) =>
    q(supabase.from('members').update(patch).eq('id', id).select()),
  incomeReports: () => q<IncomeReport[]>(supabase.from('income_reports').select('*, reporter:members!income_reports_reporter_id_fkey(name)').order('created_at', { ascending: false })),
  sheetStatus: () => rpc<{ issued_at: string | null; last_sync_at: string | null; last_result: string | null }>('sheet_sync_status'),
  addFund: (f: { name: string; kind: Fund['kind']; fiscal_year: number }) => q(supabase.from('funds').insert(f).select()),
}

/** 大学のメール（学籍番号@…）なら学籍番号を返す */
export function sidOf(email: string): string | null {
  const local = email.trim().split('@')[0]
  return /^\d{2}[a-z]{1,2}\d{3,4}$/i.test(local) ? local.toUpperCase() : null
}

export function receiptUrl(path: string) {
  return supabase.storage.from('receipts').createSignedUrl(path, 600).then(({ data }) => data?.signedUrl ?? null)
}
