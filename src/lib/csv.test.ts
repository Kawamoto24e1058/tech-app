import { describe, expect, it } from 'vitest'
import { toCsv } from './csv'

describe('toCsv', () => {
  it('カンマ・改行・引用符を囲み、空欄はそのまま', () => {
    expect(toCsv(['a', 'b'], [['x,y', 'He said "hi"'], [null, 'two\nlines']])).toBe('a,b\r\n"x,y","He said ""hi"""\r\n,"two\nlines"')
  })
  it('数式として実行されそうな文字列は無効化し、数値はそのまま', () => {
    expect(toCsv(['v'], [['=SUM(A1)'], [-500], ['@x']])).toBe("v\r\n'=SUM(A1)\r\n-500\r\n'@x")
  })
})
