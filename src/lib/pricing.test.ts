import { describe, expect, it } from 'vitest'
import { buildEntries, cleanPricing } from './pricing'

describe('集金の金額', () => {
  const members = [
    { id: 'a', name: '山田', grade: '1回生' },
    { id: 'b', name: '田中', grade: '3回生' },
    { id: 'c', name: '鈴木', grade: null },
  ]
  it('学年の金額 ＞ 基本の金額。個別の上書きが最優先', () => {
    const e = buildEntries({ base: 3000, pricing: { grades: { '1回生': 2000 } }, members, guests: [], overrides: { b: 0 } })
    expect(e.map((x) => [x.label, x.amount])).toEqual([['山田', 2000], ['田中', 0], ['鈴木', 3000]])
  })
  it('OB・ゲストは本人の金額 ＞ OBの金額 ＞ 基本の金額', () => {
    const e = buildEntries({ base: 3000, pricing: { guest: 4000 }, members: [], overrides: {},
      guests: [{ name: 'OB 佐々木', category: 'OB', amount: null }, { name: '来賓', category: 'ゲスト', amount: 0 }] })
    expect(e.map((x) => [x.guest_name, x.category, x.amount])).toEqual([['OB 佐々木', 'OB', 4000], ['来賓', 'ゲスト', 0]])
  })
  it('空欄の条件は使わない', () => {
    expect(cleanPricing({ '1回生': '2,000', '2回生': ' ' }, '')).toEqual({ grades: { '1回生': 2000 } })
    expect(cleanPricing({}, '4000')).toEqual({ guest: 4000 })
  })
})
