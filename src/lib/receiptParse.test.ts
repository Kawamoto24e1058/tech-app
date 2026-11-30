import { describe, expect, it } from 'vitest'
import { parseReceipt } from './receiptParse'

const today = new Date(2026, 10, 30)

describe('parseReceipt', () => {
  it('コンビニのレシートから合計・日付・店名を読む', () => {
    const r = parseReceipt(
      `ファミリーマート 大学前店
TEL 03-1234-5678
2026年11月28日(土) 12:34
お茶 ¥150
パン ¥230
小計 ¥380
合計 ¥410
(内消費税等 ¥30)
お預り ¥1,000
お釣り ¥590`,
      today,
    )
    expect(r).toEqual({ amount: 410, date: '2026-11-28', store: 'ファミリーマート大学前店' })
  })

  it('全角数字と「円」、合計の金額が次の行にある場合', () => {
    const r = parseReceipt(
      `領収書
秋月電子通商
２０２６／１１／２０
合　計
１，８７０円`,
      today,
    )
    expect(r.amount).toBe(1870)
    expect(r.date).toBe('2026-11-20')
    expect(r.store).toBe('秋月電子通商')
  })

  it('令和表記と「お買上」', () => {
    const r = parseReceipt(`ヨドバシカメラ\n令和8年11月3日\nお買上 2,178円`, today)
    expect(r).toMatchObject({ amount: 2178, date: '2026-11-03' })
  })

  it('合計の行がないときは ¥ の付いた最大額（お預りは除く）', () => {
    const r = parseReceipt(`STORE\n26.11.01\nケーブル ¥1,200\nアダプタ ¥980\nお預り ¥5,000`, today)
    expect(r.amount).toBe(1200)
    expect(r.date).toBe('2026-11-01')
  })

  it('未来の日付やありえない日付は採用しない', () => {
    expect(parseReceipt('2027年5月1日 合計 500円', today).date).toBeUndefined()
    expect(parseReceipt('2026/02/30 合計 500円', today).date).toBeUndefined()
  })

  it('OCRが入れた日本語の間の空白を詰める', () => {
    expect(parseReceipt('秋月 電子 通商\n合 計 ¥1,870', today)).toMatchObject({ store: '秋月電子通商', amount: 1870 })
  })

  it('ゴミのような短い文字列や10円未満の額は採用しない', () => {
    expect(parseReceipt('mn\n¥4\n合計 7', today)).toEqual({ amount: undefined, date: undefined, store: undefined })
  })

  it('読めない文字列では何も返さない', () => {
    expect(parseReceipt('#### ---- ????', today)).toEqual({ amount: undefined, date: undefined, store: undefined })
  })
})
