// 名簿の一括登録用。1行に1人。
// ・「名前, メール, 学年（任意）」（区切りはカンマ・タブ・全角カンマ）
// ・大学の名簿をそのまま貼る形（番号・役職・氏名・フリガナ・学籍番号・電話番号）。
//   メールがなければ「学籍番号@大学のドメイン」にし、学年は学籍番号の入学年から「n回生」を出す。
//   電話番号やフリガナは読み飛ばし、保存しない。
export type MemberLine = { name: string; email: string; grade: string | null }
export type ParseResult = { ok: MemberLine[]; errors: { line: number; text: string; reason: string }[]; duplicates: string[] }

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/
const EMAIL_IN = /[^\s@,]+@[^\s@,]+\.[^\s@,]+/
const SID = /(?<![0-9A-Za-z])(\d{2})[A-Za-z]{1,2}\d{3,4}(?![0-9A-Za-z])/
const PHONE = /\d{2,4}-\d{2,4}-\d{3,4}/g
const KANA = /^[゠-ヿ\s・ー]+$/
const ROLE = /^(部長|副部長|会計|文サ|渉外|顧問|副顧問|幹部|主将|副主将|書記)+$/
const GRADE = /^(\d)\s*(回生|年生?)$/
export const DEFAULT_DOMAIN = 'andrew.ac.jp'

/** 全角の英数字・記号と全角スペースだけを半角にする（﨑などの漢字は変えない） */
const halfwidth = (s: string) => s.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/g, ' ')

/** 学籍番号の先頭2桁（入学年）から、その年度の「n回生」を返す。年度は4月始まり */
export function gradeFromId(id: string, now = new Date()): string | null {
  const m = halfwidth(id).match(SID)
  if (!m) return null
  const fy = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
  const g = (fy % 100) - Number(m[1]) + 1
  return g >= 1 && g <= 8 ? `${g}回生` : null
}

function pickName(parts: string[]): string {
  const cands = parts.map((c) => c.replace(/\s+/g, ' ').trim()).filter((c) => c && !/^\d+$/.test(c) && !KANA.test(c) && !GRADE.test(c))
  return cands.find((c) => !ROLE.test(c)) ?? cands[0] ?? ''
}

export function parseMemberLines(text: string, existingEmails: string[] = [], opts: { domain?: string; now?: Date } = {}): ParseResult {
  const domain = opts.domain ?? DEFAULT_DOMAIN
  const existing = new Set(existingEmails.map((e) => e.toLowerCase()))
  const seen = new Set<string>()
  const res: ParseResult = { ok: [], errors: [], duplicates: [] }
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = halfwidth(raw).trim()
    if (!line) return
    const cols = line.split(/\s*[,\t，、]\s*/).map((c) => c.trim())
    if (cols.some((c) => /^(名前|氏名|name)$/i.test(c))) return // 見出しの行は飛ばす
    const emailCol = cols.find((c) => EMAIL.test(c))
    const sid = line.match(SID)?.[0]
    const email = (emailCol ?? (sid ? `${sid}@${domain}` : '')).toLowerCase()
    if (!email) return res.errors.push({ line: i + 1, text: line, reason: 'メールアドレスか学籍番号が見つかりません' })
    const strip = (c: string) => c.replace(EMAIL_IN, '').replace(PHONE, '').replace(SID, '').trim()
    let name: string
    if (cols.length > 1) {
      name = pickName(cols.map(strip))
    } else {
      // スペース区切り：「12 浦上 剛 ウラカミ ゴウ 23B1031 070-…」→ 漢字の部分だけ残す
      const tokens = strip(line).replace(/^\d+\s+/, '').split(/\s+/).filter((t) => !KANA.test(t) && !ROLE.test(t) && !GRADE.test(t))
      name = tokens.join(' ')
    }
    if (!name) return res.errors.push({ line: i + 1, text: line, reason: '名前がありません' })
    if (existing.has(email) || seen.has(email)) return res.duplicates.push(email)
    seen.add(email)
    // 学年：「2回生」「1年」などの列があればそれ。「名前, メール, 学年」形式なら3つ目の列。なければ学籍番号から
    const restCols = emailCol ? cols.filter((c) => c !== emailCol && c.replace(/\s+/g, ' ') !== name) : []
    const explicit = cols.find((c) => GRADE.test(c)) ?? (emailCol && !sid ? restCols.find((c) => c && !KANA.test(c) && !/^\d+$/.test(c)) : undefined)
    res.ok.push({ name, email, grade: explicit || (sid ? gradeFromId(sid, opts.now) : null) })
  })
  return res
}
