// OCR・PDFから取り出した文字列から、合計金額・日付・店名を推定する。
// 誤読はありうるので、結果は必ず人が確認する前提の「下書き」として使う。
export type ParsedReceipt = { amount?: number; date?: string; store?: string }

const toHalfWidth = (s: string) =>
  s
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，、]/g, ',')
    .replace(/．/g, '.')
    .replace(/[￥\\]/g, '¥')
    .replace(/／/g, '/')
    .replace(/[：]/g, ':')
    .replace(/[－ー−]/g, (c) => (c === 'ー' ? c : '-'))

const toNumber = (s: string) => Number(s.replace(/[,\s]/g, ''))
const MAX = 10_000_000
const MIN = 10 // 10円未満の「合計」はOCRの誤りとみなす

const TOTAL_KEY = /(合\s*計|総\s*額|お?買\s*上\s*げ?|ご?請\s*求\s*額|領\s*収\s*金\s*額|お?支\s*払\s*い?\s*額|TOTAL)/i
const NOT_TOTAL = /(小\s*計|対\s*象|お?預\s*り|釣|点\s*数|ポイント|内\s*税|消費税|税\s*率)/
const NUM = /¥?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*円?/g

function numbersIn(line: string): number[] {
  return [...line.matchAll(NUM)].map((m) => toNumber(m[1])).filter((n) => n >= MIN && n < MAX)
}

function findAmount(lines: string[]): number | undefined {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!TOTAL_KEY.test(line) || NOT_TOTAL.test(line)) continue
    const own = numbersIn(line.replace(TOTAL_KEY, ' '))
    if (own.length) return own[own.length - 1]
    const next = lines[i + 1] ? numbersIn(lines[i + 1]) : []
    if (next.length) return next[next.length - 1]
  }
  // 合計の行が読めなかったときは、¥ か 円 の付いた最大の金額を候補にする
  let best = 0
  for (const line of lines) {
    if (NOT_TOTAL.test(line)) continue
    for (const m of line.matchAll(/¥\s*(\d{1,3}(?:,\d{3})+|\d+)|(\d{1,3}(?:,\d{3})+|\d+)\s*円/g)) {
      const n = toNumber(m[1] ?? m[2])
      if (n > best && n >= MIN && n < MAX) best = n
    }
  }
  return best || undefined
}

function validDate(y: number, m: number, d: number, today: Date): string | undefined {
  if (m < 1 || m > 12 || d < 1 || d > 31) return undefined
  const dt = new Date(y, m - 1, d)
  if (dt.getMonth() !== m - 1) return undefined
  const limit = new Date(today)
  limit.setDate(limit.getDate() + 1)
  const floor = new Date(today)
  floor.setFullYear(floor.getFullYear() - 2)
  if (dt > limit || dt < floor) return undefined
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function findDate(text: string, today: Date): string | undefined {
  const sep = '\\s*[年/.\\-]\\s*'
  const tail = '\\s*[月/.\\-]\\s*(\\d{1,2})'
  const patterns: [RegExp, (y: number) => number][] = [
    [new RegExp(`(20\\d{2})${sep}(\\d{1,2})${tail}`), (y) => y],
    [new RegExp(`(?:令和|R)\\s*(\\d{1,2})${sep}(\\d{1,2})${tail}`), (y) => 2018 + y],
    [/(?<!\d)(\d{2})[/.](\d{1,2})[/.](\d{1,2})(?!\d)/, (y) => 2000 + y],
  ]
  for (const [re, year] of patterns) {
    for (const m of text.matchAll(new RegExp(re.source, 'g'))) {
      const v = validDate(year(Number(m[1])), Number(m[2]), Number(m[3]), today)
      if (v) return v
    }
  }
  return undefined
}

const NOT_STORE = /(領\s*収\s*書|レシート|TEL|電話|〒|登録番号|http|www|No\.|伝票|担当|レジ|\d{2,4}[-/]\d{1,4}[-/]\d{1,4})/i

function findStore(lines: string[]): string | undefined {
  for (const line of lines.slice(0, 6)) {
    if (NOT_STORE.test(line)) continue
    const cjk = line.match(/[\u3040-\u30ff\u3400-\u9fff]/g)?.length ?? 0
    const latin = line.match(/[A-Za-z]/g)?.length ?? 0
    // 日本語2文字以上、または英字4文字以上で、記号ばかりでない行だけを店名とみなす
    if ((cjk >= 2 || latin >= 4) && (cjk + latin) / line.length > 0.5) return line.replace(/\s{2,}/g, ' ').slice(0, 40)
  }
  return undefined
}

export function parseReceipt(raw: string, today: Date = new Date()): ParsedReceipt {
  // OCRは日本語の文字の間に空白を入れることがあるので詰める
  const text = toHalfWidth(raw).replace(/(?<=[\u3040-\u30ff\u3400-\u9fff])[ \t]+(?=[\u3040-\u30ff\u3400-\u9fff])/g, '')
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  return { amount: findAmount(lines), date: findDate(text, today), store: findStore(lines) }
}
