// 名簿の一括登録用。1行に「名前, メール, 学年（任意）」。区切りはカンマ・タブ・全角カンマ
export type MemberLine = { name: string; email: string; grade: string | null }
export type ParseResult = { ok: MemberLine[]; errors: { line: number; text: string; reason: string }[]; duplicates: string[] }

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/

export function parseMemberLines(text: string, existingEmails: string[] = []): ParseResult {
  const existing = new Set(existingEmails.map((e) => e.toLowerCase()))
  const seen = new Set<string>()
  const res: ParseResult = { ok: [], errors: [], duplicates: [] }
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    if (!line) return
    const cols = line.split(/\s*[,\t，、]\s*/).map((c) => c.trim())
    // 名前とメールの順番が逆でも受け付ける
    if (/^(名前|氏名|name)$/i.test(cols[0])) return // 見出しの行は飛ばす
    const emailIdx = cols.findIndex((c) => EMAIL.test(c))
    if (emailIdx < 0) return res.errors.push({ line: i + 1, text: line, reason: 'メールアドレスが見つかりません' })
    const email = cols[emailIdx].toLowerCase()
    const rest = cols.filter((_, k) => k !== emailIdx)
    const name = rest[0] ?? ''
    if (!name) return res.errors.push({ line: i + 1, text: line, reason: '名前がありません' })
    if (existing.has(email) || seen.has(email)) return res.duplicates.push(email)
    seen.add(email)
    res.ok.push({ name, email, grade: rest[1] || null })
  })
  return res
}
