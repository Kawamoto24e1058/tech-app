export type Role = 'officer' | 'treasurer' | 'president'
export type Me = { id: string; name: string; roles: Role[] }
export type RequestType = 'advance' | 'reimburse'
export type RequestStatus =
  | 'pending' | 'returned' | 'rejected' | 'withdrawn' | 'approved'
  | 'handed' | 'received' | 'receipt_submitted' | 'settled'

export type Receipt = {
  id: string
  kind: 'paper' | 'electronic'
  file_path: string | null
  amount: number | null
  store: string | null
  purchase_date: string | null
  original_received_at: string | null
}

export type Req = {
  id: string
  applicant_id: string
  type: RequestType
  title: string
  store: string | null
  purchase_date: string | null
  category_id: string | null
  amount_requested: number
  used_amount: number | null
  status: RequestStatus
  decision_reason: string | null
  approved_by: string | null
  approved_at: string | null
  receipt_due: string | null
  school_due: string | null
  created_at: string
  request_allocations: { fund_id: string; amount: number }[]
  receipts: Receipt[]
  settlements: { used_amount: number; returned_amount: number } | { used_amount: number; returned_amount: number }[] | null
  applicant: { name: string } | null
}

export type FundBalance = {
  id: string; name: string; kind: 'club_fee' | 'subsidy'; fiscal_year: number; active: boolean
  income: number; spent: number; reserved: number; available: number; adjusted: number
}
export type Fund = { id: string; name: string; kind: 'club_fee' | 'subsidy'; fiscal_year: number; active: boolean }
export type Category = { id: string; name: string; subsidy_eligible: boolean; sort: number }
export type LoanStatus = 'proposed' | 'approved' | 'denied' | 'repay_claimed' | 'settled'
export type Loan = {
  id: string; lender_id: string | null; borrower_id: string | null; counterparty: string | null; amount: number
  note: string | null; status: LoanStatus; created_at: string
}
export type MemberStatus = '現役' | '引退' | '退部'
export type MemberRow = {
  id: string; email: string; name: string; grade: string | null; roles: Role[]; active: boolean; user_id: string | null
  student_id: string | null; status: MemberStatus; titles: string[]; updated_at: string
}
export type IncomeKind = '寄付' | '謝礼' | '協賛' | 'その他'
export type IncomeReport = {
  id: string; kind: IncomeKind; payer: string; amount: number; received_on: string; purpose: string | null
  method: 'cash' | 'transfer'; reporter_id: string; status: 'reported' | 'accepted' | 'rejected'
  fund_id: string | null; decided_at: string | null; reason: string | null; created_at: string
  reporter?: { name: string } | null
}
export type LedgerKind = 'income' | 'reserve' | 'release' | 'spend' | 'income_reversal' | 'adjust_plus' | 'adjust_minus' | 'transfer_in' | 'transfer_out'
export type LedgerRow = {
  id: number; fund_id: string; request_id: string | null; kind: LedgerKind; amount: number
  note: string | null; reason: string | null; corrects_id: number | null; created_at: string
}
export type CashRow = { id: number; direction: 'in' | 'out'; amount: number; note: string | null; created_at: string }

export type CollectionStatus = 'unpaid' | 'reported' | 'paid' | 'exempt'
export type CollectionMember = {
  id: string; collection_id: string; member_id: string | null; guest_name: string | null; category: string | null
  amount: number; status: CollectionStatus
  reported_method: 'cash' | 'transfer' | null; paid_method: 'cash' | 'transfer' | null
  paid_at: string | null; exempt_reason: string | null; attending: boolean | null
  member?: { name: string; grade: string | null } | null
}
export type Pricing = { grades?: Record<string, number>; guest?: number }
export type Collection = {
  id: string; title: string; amount: number; pricing: Pricing; due: string | null; note: string | null
  into_cash: boolean; rsvp: boolean; created_at: string; closed_at: string | null
  fund_id: string | null; club_fee: boolean
  collection_members: CollectionMember[]
  collection_spends?: { id: string; amount: number; note: string | null; created_at: string }[]
}
export type MyCollection = CollectionMember & { collection: Omit<Collection, 'collection_members'> | null }
