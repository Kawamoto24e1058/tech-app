import { describe, expect, it } from 'vitest'
import { parseMemberLines } from './members'

describe('parseMemberLines', () => {
  it('カンマ・タブ・全角カンマを受け付け、メールは小文字にする', () => {
    const r = parseMemberLines('山田 葵, A@Example.ac.jp, 2年\n田中\tb@ex.jp\n鈴木，c@ex.jp，1年')
    expect(r.ok).toEqual([
      { name: '山田 葵', email: 'a@example.ac.jp', grade: '2年' },
      { name: '田中', email: 'b@ex.jp', grade: null },
      { name: '鈴木', email: 'c@ex.jp', grade: '1年' },
    ])
  })
  it('見出し行は飛ばし、登録済みと重複はまとめて報告する', () => {
    const r = parseMemberLines('氏名\tメールアドレス\t学年\n山田,a@ex.jp\n山田2,A@ex.jp\n部長,boss@ex.jp', ['boss@ex.jp'])
    expect(r.ok.map((m) => m.email)).toEqual(['a@ex.jp'])
    expect(r.duplicates).toEqual(['a@ex.jp', 'boss@ex.jp'])
  })
  it('メールの書き間違いや名前のない行はエラーとして返す', () => {
    const r = parseMemberLines('山田, a@ex\n, b@ex.jp')
    expect(r.errors.map((e) => e.reason)).toEqual(['メールアドレスが見つかりません', '名前がありません'])
  })
  it('名前とメールが逆順でもよい', () => {
    expect(parseMemberLines('x@ex.jp, 佐藤').ok[0]).toEqual({ name: '佐藤', email: 'x@ex.jp', grade: null })
  })
})
