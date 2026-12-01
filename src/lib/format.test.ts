import { describe, expect, it } from 'vitest'
import { stepIndex, turnOf } from './format'
import type { Req } from './types'

const base = { request_allocations: [{ fund_id: 'f', amount: 12000 }], receipts: [], settlements: null, applicant: null, used_amount: null } as unknown as Req
const r = (status: Req['status'], extra: Partial<Req> = {}) => ({ ...base, type: 'advance', amount_requested: 12000, status, ...extra }) as Req

describe('誰の番か', () => {
  it('確認待ちは会計の番、差し戻しと受け取りはあなたの番', () => {
    expect(turnOf(r('pending')).who).toBe('kaikei')
    expect(turnOf(r('returned')).who).toBe('you')
    expect(turnOf(r('handed')).who).toBe('you')
  })
  it('領収書提出後は、余りがあれば返すのがあなたの番', () => {
    expect(turnOf(r('receipt_submitted', { used_amount: 10800 })).action).toContain('¥1,200')
    expect(turnOf(r('receipt_submitted', { used_amount: 12000 })).who).toBe('kaikei')
  })
  it('補助申請は5段階、立替は4段階', () => {
    expect(stepIndex(r('received')).names).toHaveLength(5)
    expect(stepIndex({ ...r('pending'), type: 'reimburse' } as Req).names).toHaveLength(4)
  })
})
