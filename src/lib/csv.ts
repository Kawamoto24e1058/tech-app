// CSVを作って端末に保存する。Excelで文字化けしないよう先頭にBOMを付ける
type Cell = string | number | boolean | null | undefined

function cell(v: Cell) {
  if (v === null || v === undefined) return ''
  const s = String(v)
  // 数式として解釈されないよう、先頭が = + - @ の文字列は ' を付ける（数値はそのまま）
  const safe = typeof v === 'string' && /^[=+\-@]/.test(s) ? `'${s}` : s
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function toCsv(header: string[], rows: Cell[][]) {
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')
}

export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  // すぐに消すとブラウザによってはファイル名が使われないため、少し待ってから片付ける
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url) }, 2000)
}
