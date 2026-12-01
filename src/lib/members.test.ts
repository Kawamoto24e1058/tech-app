import { describe, expect, it } from 'vitest'
import { gradeFromId, parseMemberLines } from './members'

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
    expect(r.errors.map((e) => e.reason)).toEqual(['メールアドレスか学籍番号が見つかりません', '名前がありません'])
  })
  it('名前とメールが逆順でもよい', () => {
    expect(parseMemberLines('x@ex.jp, 佐藤').ok[0]).toEqual({ name: '佐藤', email: 'x@ex.jp', grade: null })
  })
})

describe('学籍番号からの登録', () => {
  const now = new Date('2026-12-01')
  it('大学の名簿をタブ区切りで貼ると、電話番号とフリガナは捨ててメールと回生を作る', () => {
    const r = parseMemberLines('1\t部長\t川本 晴春\tカワモト　ハル\t24E1058\t090-0000-0000\n3\t会計\t峰松 駿企\tミネマツ　トシキ\t２５Ｊ１１５１\t080-0000-0000', [], { now })
    expect(r.ok).toEqual([
      { name: '川本 晴春', email: '24e1058@andrew.ac.jp', grade: '3回生' },
      { name: '峰松 駿企', email: '25j1151@andrew.ac.jp', grade: '2回生' },
    ])
  })
  it('スペース区切りの行や、英字2文字の学籍番号も読める', () => {
    const r = parseMemberLines('12 浦上 剛 ウラカミ　ゴウ 23B1031 070-0000-0000\n金　尚奇 26EN014\n宮﨑 七海, 24P1191', [], { now })
    expect(r.ok).toEqual([
      { name: '浦上 剛', email: '23b1031@andrew.ac.jp', grade: '4回生' },
      { name: '金 尚奇', email: '26en014@andrew.ac.jp', grade: '1回生' },
      { name: '宮﨑 七海', email: '24p1191@andrew.ac.jp', grade: '3回生' },
    ])
  })
  it('年度は4月始まり', () => {
    expect(gradeFromId('26E1142', new Date('2027-03-31'))).toBe('1回生')
    expect(gradeFromId('26E1142', new Date('2027-04-01'))).toBe('2回生')
  })
})
