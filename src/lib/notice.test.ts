import { describe, expect, it } from 'vitest'
import { paymentNotice, rsvpNotice } from './notice'

describe('お知らせ文', () => {
  it('未払いの人と金額、期限、アプリへのリンクが入る', () => {
    const t = paymentNotice('12月の打ち上げ', '2026-12-20', [{ name: '山田', amount: 2000 }, { name: 'OB 佐々木', amount: 4000 }])
    expect(t).toContain('【12月の打ち上げ】参加費のお願い')
    expect(t).toContain('期限：12/20')
    expect(t).toContain('・山田さん 2,000円')
    expect(t).toContain('まだの人（2人）')
    expect(t).toContain('https://tech-app-ivory.vercel.app')
  })
  it('出欠の未回答者を並べる', () => {
    expect(rsvpNotice('合宿', null, ['山田', '田中'])).toContain('まだ回答していない人（2人）：山田さん、田中さん')
  })
})
