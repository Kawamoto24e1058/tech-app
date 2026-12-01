// LINE・Discord に貼るお知らせ文を作ってコピーする（アプリに通知がない分を補う）
export const APP_URL = 'https://tech-app-ivory.vercel.app'

export function paymentNotice(title: string, due: string | null, people: { name: string; amount: number }[]) {
  const lines = [`【${title}】参加費のお願い`]
  if (due) lines.push(`期限：${Number(due.slice(5, 7))}/${Number(due.slice(8, 10))}`)
  lines.push(`まだの人（${people.length}人）：`)
  for (const p of people) lines.push(`・${p.name}さん ${p.amount.toLocaleString('ja-JP')}円`)
  lines.push('', `払ったらアプリで「払った」を押してください → ${APP_URL}`)
  return lines.join('\n')
}

export function rsvpNotice(title: string, due: string | null, people: string[]) {
  const lines = [`【${title}】出欠のお願い`]
  if (due) lines.push(`期限：${Number(due.slice(5, 7))}/${Number(due.slice(8, 10))}`)
  lines.push(`まだ回答していない人（${people.length}人）：${people.map((n) => `${n}さん`).join('、')}`)
  lines.push('', `アプリのホームで「参加する／しない」を押してください → ${APP_URL}`)
  return lines.join('\n')
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
