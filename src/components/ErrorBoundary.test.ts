import { describe, expect, it } from 'vitest'
import { isStaleChunk } from './ErrorBoundary'

describe('isStaleChunk', () => {
  it('更新直後に画面のファイルを読めなかったエラーを見分ける', () => {
    expect(isStaleChunk(new TypeError('Failed to fetch dynamically imported module: https://x/assets/Admin-abc.js'))).toBe(true)
    expect(isStaleChunk(new TypeError('Importing a module script failed.'))).toBe(true) // iPhone の Safari
    expect(isStaleChunk(new Error('error loading dynamically imported module'))).toBe(true) // Firefox
  })
  it('ふつうのエラーは対象外', () => {
    expect(isStaleChunk(new TypeError('balances.data is not iterable'))).toBe(false)
    expect(isStaleChunk(undefined)).toBe(false)
  })
})
