// 集金の金額の決め方：個別の上書き ＞ 学年（区分）ごとの金額 ＞ 基本の金額
// OB・ゲストは、その人の金額 ＞ OB・ゲストの金額 ＞ 基本の金額
import type { Pricing } from './types'

export type GuestInput = { name: string; category: string; amount: number | null }
export type Entry = {
  key: string; label: string; category: string | null; amount: number
  member_id?: string; guest_name?: string
}

export function memberAmount(pricing: Pricing, base: number, grade: string | null) {
  const g = grade ? pricing.grades?.[grade] : undefined
  return g ?? base
}

export function guestAmount(pricing: Pricing, base: number, own: number | null) {
  return own ?? pricing.guest ?? base
}

export function buildEntries(opts: {
  base: number
  pricing: Pricing
  members: { id: string; name: string; grade: string | null }[]
  guests: GuestInput[]
  overrides: Record<string, number>
}): Entry[] {
  const { base, pricing, members, guests, overrides } = opts
  const ms: Entry[] = members.map((m) => ({
    key: m.id, label: m.name, member_id: m.id, category: m.grade,
    amount: overrides[m.id] ?? memberAmount(pricing, base, m.grade),
  }))
  const gs: Entry[] = guests.map((g, i) => ({
    key: `g:${i}`, label: g.name, guest_name: g.name, category: g.category || 'ゲスト',
    amount: overrides[`g:${i}`] ?? guestAmount(pricing, base, g.amount),
  }))
  return [...ms, ...gs]
}

/** 空欄の学年は条件から外す */
export function cleanPricing(grades: Record<string, string>, guest: string): Pricing {
  const out: Pricing = {}
  const g = Object.fromEntries(Object.entries(grades).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, Number(v.replace(/[^\d]/g, '')) || 0]))
  if (Object.keys(g).length) out.grades = g
  if (guest.trim() !== '') out.guest = Number(guest.replace(/[^\d]/g, '')) || 0
  return out
}
