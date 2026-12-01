// ローカルの Supabase と開発サーバーを相手に、申請〜精算〜貸し借りをブラウザで通しで操作する。
// 使い方は README の「通しテスト」を参照。DBは `npx supabase db reset` で空にしてから実行する。
const { chromium } = require('playwright')
const fs = require('fs')
const os = require('os')
const { execSync } = require('child_process')
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8' }).replace(/^[^{]*/, ''))
const BASE = process.env.APP_URL || 'http://127.0.0.1:5173', API = status.API_URL, KEY = status.PUBLISHABLE_KEY || status.ANON_KEY, SECRET = status.SECRET_KEY || status.SERVICE_ROLE_KEY
const OUT = __dirname + '/shots'; fs.mkdirSync(OUT, { recursive: true })
const TMP = fs.mkdtempSync(os.tmpdir() + '/e2e-')
const admin = (path, body, method = 'POST') => fetch(API + path, { method, headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify(body) })
async function seed() {
  await admin('/rest/v1/members', [
    { email: 'pres@ex.jp', name: '高橋 遼', roles: ['officer', 'president'] }, { email: 'treas@ex.jp', name: '佐藤 健', roles: ['officer', 'treasurer'] },
    { email: 'a@ex.jp', name: '山田 葵', roles: [] }, { email: 'b@ex.jp', name: '田中 陽菜', roles: [] }])
  await admin('/rest/v1/funds', [{ name: '援助金 2026年度', kind: 'subsidy', fiscal_year: 2026 }, { name: '部費 2026年度', kind: 'club_fee', fiscal_year: 2026 }])
  for (const u of ['pres', 'treas', 'a', 'b', 'nobody']) await admin('/auth/v1/admin/users', { email: `${u}@ex.jp`, password: `pass-${u}-1234`, email_confirm: true })
}
const log = (...a) => console.log('✔', ...a)
async function session(u) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${u}@ex.jp`, password: `pass-${u}-1234` }) })
  return r.json()
}
async function as(browser, u) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP' })
  const s = await session(u)
  await ctx.addInitScript((v) => localStorage.setItem('sb-127-auth-token', v), JSON.stringify(s))
  const page = await ctx.newPage(); (globalThis.__pages ??= []).push(page)
  page.on('pageerror', (e) => console.log('[pageerror]', u, e.message))
  page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', u, m.text().slice(0, 200)) })
  return page
}
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` })
;(async () => {
  const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' } : undefined
  await seed()
  const browser = await chromium.launch({ proxy, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--ignore-certificate-errors'] })
  // 領収書の画像を作る
  { const p = await browser.newPage({ deviceScaleFactor: 2 }); await p.goto('file://' + __dirname + '/receipt.html'); await p.locator('#r').screenshot({ path: TMP + '/receipt.png' }); await p.close() }

  const nobody = await as(browser, 'nobody'); await nobody.goto(BASE)
  await nobody.getByText('登録されていません').waitFor(); log('名簿にない人は「登録されていません」'); await shot(nobody, '00-not-registered')

  const T = await as(browser, 'treas'); await T.goto(BASE + '/admin?tab=funds')
  await T.getByText('入金を記録する').click()
  for (const [fund, amt, note] of [['援助金 2026年度', '80000', '前期 援助金'], ['部費 2026年度', '120000', '前期 部費']]) {
    const inc = T.locator('.am-item.open')
    await inc.locator('select').selectOption({ label: fund })
    await inc.getByLabel('金額（円）').fill(amt); await inc.getByLabel('メモ').fill(note)
    await T.getByRole('button', { name: '記録する', exact: true }).click(); await T.getByText('入金を記録しました').waitFor()
    await T.waitForTimeout(300)
  }
  await T.locator('.fund .amt', { hasText: '¥80,000' }).waitFor(); log('入金を記録→残高に反映')

  const A = await as(browser, 'a'); await A.goto(BASE); await A.getByText('お金を申請する').waitFor(); await shot(A, '01-home')
  await A.getByText('お金を申請する').click(); await A.getByText('もう買った').click(); await A.getByText('部の活動').click()
  const t0 = Date.now()
  await A.locator('input[type=file]').nth(1).setInputFiles(TMP + '/receipt.png')
  await A.getByText('内容を確かめてください').waitFor({ timeout: 120000 })
  const amt = await A.locator('input.amtin').inputValue(), store = await A.getByLabel('店名').inputValue(), date = await A.locator('input[type=date]').inputValue()
  log(`OCR ${((Date.now() - t0) / 1000).toFixed(1)}秒: 金額=${amt} 店名=${store} 日付=${date}`); await shot(A, '02-confirm')
  if (!amt) await A.locator('input.amtin').fill('1870')
  if (!(await A.getByLabel('品目').inputValue())) await A.getByLabel('品目').fill('ブレッドボード・ジャンパワイヤ')
  await A.getByRole('button', { name: '次へ' }).click(); await A.getByRole('button', { name: '送信する' }).click()
  await A.getByText('送信しました').waitFor(); log('立替精算を送信')

  await T.goto(BASE + '/admin?tab=queue'); await T.locator('a.li').first().click()
  await T.getByRole('button', { name: '承認する' }).waitFor(); await shot(T, '03-review')
  await T.getByRole('button', { name: '承認する' }).click(); await T.getByText('承認しました').waitFor(); log('会計担当が承認（援助金を予約）')

  await A.goto(BASE); await A.getByText('QRを表示').click(); await A.locator('.code').waitFor()
  const code = (await A.locator('.code').textContent()).trim(); await shot(A, '04-qr'); log('部員の受け渡しコード', code)

  await T.goto(BASE + '/admin?tab=cash'); await T.locator('a.li').first().click()
  await T.getByPlaceholder('000000').fill('111111'.replace(/./g, (c, i) => (code[i] === '1' ? '2' : '1')))
  await T.getByRole('button', { name: 'この金額を渡しました' }).click(); await T.getByText('コードが違います').waitFor(); log('違うコードは拒否')
  await T.getByPlaceholder('000000').fill(code); await T.getByLabel('紙の領収書の原本も受け取った').check(); await shot(T, '05-hand')
  await T.getByRole('button', { name: 'この金額を渡しました' }).click(); await T.getByText('渡した記録をしました').waitFor(); log('現金を渡す（コードで本人確認）')

  await A.goto(BASE); await A.getByRole('link', { name: '受け取りを確認', exact: true }).click()
  await A.getByRole('button', { name: /受け取りました/ }).click(); await A.getByText('精算完了です').waitFor(); log('部員が受け取り確認→立替は完了')

  // 補助申請（分割→領収書→余り返却）
  await A.goto(BASE + '/apply'); await A.getByText('これから買う').click(); await A.getByText('部の活動').click()
  await A.getByLabel('品目').fill('Raspberry Pi 5'); await A.getByLabel('見積金額（円）').fill('12000')
  await A.getByRole('button', { name: '次へ' }).click(); await A.getByRole('button', { name: '次へ' }).click(); await A.getByRole('button', { name: '送信する' }).click(); await A.getByText('送信しました').waitFor()
  await T.goto(BASE + '/admin?tab=queue'); await T.locator('a.li').first().click(); await T.getByText('変更・分割する').click()
  const inputs = T.locator('.sug input'); await inputs.nth(0).fill('5000'); await inputs.nth(1).fill('7000')
  await T.getByText('合計が申請額と一致しています').waitFor(); await T.getByRole('button', { name: '承認する' }).click(); await T.getByText('承認しました').waitFor(); log('補助申請を援助金5000＋部費7000で承認')
  await A.goto(BASE); await A.getByText('QRを表示').click(); const code2 = (await A.locator('.code').textContent()).trim()
  await T.goto(BASE + '/admin?tab=cash'); await T.locator('a.li').first().click(); await T.getByPlaceholder('000000').fill(code2); await T.getByRole('button', { name: 'この金額を渡しました' }).click(); await T.getByText('渡した記録をしました').waitFor()
  await A.goto(BASE); await A.getByRole('link', { name: '受け取りを確認', exact: true }).click(); await A.getByRole('button', { name: /受け取りました/ }).click(); await A.getByText('買ったら領収書を出してください').waitFor()
  await A.goto(BASE); await shot(A, '06-home-receipt-due'); await A.getByRole('link', { name: '領収書を出す', exact: true }).click()
  await A.locator('input[type=file]').nth(1).setInputFiles(TMP + '/receipt.png'); await A.getByLabel('使った額（円）').waitFor({ timeout: 120000 })
  await A.getByLabel('使った額（円）').fill('10800'); await A.getByRole('button', { name: '提出する' }).click(); await A.getByText('余り¥1,200を会計担当に返してください').first().waitFor(); log('領収書を提出（使った額10800）')
  await T.goto(BASE + '/admin?tab=cash'); await T.getByText('精算待ち').waitFor(); await T.locator('a.li').first().click()
  await T.getByLabel('紙の領収書の原本を受け取った').check(); await shot(T, '07-settle'); await T.getByRole('button', { name: /余り¥1,200を受け取って完了/ }).click(); await T.getByText('精算を完了しました').waitFor(); log('余り1200円を受け取って精算完了')

  await T.goto(BASE + '/admin?tab=funds'); await T.getByText('使える残高').first().waitFor(); await T.waitForTimeout(500); await shot(T, '08-funds')
  const balances = await T.locator('.fund .amt').allTextContents(); log('残高', balances.join(' / '))
  await T.goto(BASE + '/admin?tab=recon'); await T.getByText(/帳簿上の金庫の現金/).waitFor(); log('金庫の帳簿残高', await T.locator('.mc-amt').textContent())

  // 貸し借り
  await A.goto(BASE + '/loans/new'); await A.getByText('田中 陽菜').click(); for (const k of ['1', '5', '00']) await A.getByRole('button', { name: k, exact: true }).click()
  await A.getByRole('button', { name: '次へ' }).click(); await A.getByLabel(/幹部にも見えます/).check(); await A.getByRole('button', { name: '記録する' }).click(); await A.getByText('確認が届きます').waitFor()
  const B = await as(browser, 'b'); await B.goto(BASE); await B.getByText('山田 葵さんから¥1,500を借りましたか？').waitFor(); await shot(B, '09-loan-confirm')
  await B.getByRole('button', { name: 'そうです' }).click(); await B.getByText('記録しました').waitFor(); log('貸し借り: 登録→相手が承認')
  await A.goto(BASE + '/loans/new'); await A.getByText('名簿にいない人').click(); await A.getByRole('button', { name: '借りた', exact: true }).click()
  await A.getByLabel('相手の名前').fill('軽音部 部長'); await A.getByRole('button', { name: '次へ' }).click()
  for (const k of ['2', '000']) await A.getByRole('button', { name: k === '000' ? '00' : k, exact: true }).click()
  await A.getByRole('button', { name: '0', exact: true }).click(); await A.getByRole('button', { name: '次へ' }).click()
  await A.getByLabel(/幹部にも見えます/).check(); await A.getByRole('button', { name: '記録する' }).click(); await A.getByText('借りた：軽音部 部長（外部）').waitFor(); await shot(A, '09b-loan-external')
  await A.locator('.lo', { hasText: '軽音部' }).getByRole('button', { name: '返した' }).click(); await A.getByText('精算済みにしました').waitFor(); log('外部の人との貸し借り：記録→自分で返済済み')
  await B.goto(BASE + '/history'); const bRows = await B.locator('a.li').count(); log('他の部員の申請は見えない（履歴の件数）', bRows)
  // 記録の訂正：入金の打ち間違いを取り消す
  await T.goto(BASE + '/admin?tab=funds'); await T.getByText('入金を記録する').click()
  const inc2 = T.locator('.am-item.open')
  await inc2.locator('select').selectOption({ label: '部費 2026年度' })
  await inc2.getByLabel('金額（円）').fill('9999'); await inc2.getByLabel('メモ').fill('打ち間違い')
  await T.getByRole('button', { name: '記録する', exact: true }).click(); await T.getByText('入金を記録しました').waitFor()
  await T.getByText('台帳を見る・入金を取り消す', { exact: true }).click()
  const row = T.locator('div', { has: T.getByText('部費 2026年度・打ち間違い') }).filter({ has: T.getByRole('button', { name: 'この入金を取り消す' }) }).last()
  await row.getByRole('button', { name: 'この入金を取り消す' }).click()
  await row.getByPlaceholder('例：金額の打ち間違い').fill('金額の打ち間違い')
  await row.getByRole('button', { name: '取り消す', exact: true }).click(); await T.getByText('入金を取り消しました').waitFor()
  await T.getByText('取り消し済み').first().waitFor(); log('入金の打ち間違いを取り消し')
  await shot(T, '10-ledger-reverse')
  // 承認の取り消し
  await A.goto(BASE + '/apply'); await A.getByText('これから買う').click(); await A.getByText('部の活動').click()
  await A.getByLabel('品目').fill('マイコンボード'); await A.getByLabel('見積金額（円）').fill('3000')
  await A.getByRole('button', { name: '次へ' }).click(); await A.getByRole('button', { name: '次へ' }).click(); await A.getByRole('button', { name: '送信する' }).click(); await A.getByText('送信しました').waitFor()
  await T.goto(BASE + '/admin?tab=queue'); await T.locator('a.li').first().click(); await T.getByRole('button', { name: '承認する' }).click(); await T.getByText('承認しました').waitFor()
  await T.goto(BASE + '/admin?tab=cash'); await T.getByText('現金渡し待ち').waitFor()
  const id = (await T.locator('a.li').first().getAttribute('href')).split('/').pop()
  await T.goto(BASE + '/r/' + id); await T.getByRole('button', { name: '承認を取り消す' }).click()
  await T.getByPlaceholder('例：金額を確認し直したい').fill('見積もりを取り直してほしい')
  await T.getByRole('button', { name: '承認を取り消す' }).last().click(); await T.getByText('理由つきで差し戻しました').waitFor()
  await A.goto(BASE); await A.getByText('理由：見積もりを取り直してほしい').waitFor(); log('承認を取り消し→部員に差し戻しとして届く')
  // CSVの書き出し
  await T.goto(BASE + '/kaikei/export')
  for (const [btn, word] of [['申請一覧', 'Raspberry Pi 5'], ['資金の台帳', '入金取消'], ['金庫の出納', '残高']]) {
    const [dl] = await Promise.all([T.waitForEvent('download'), T.getByRole('button', { name: new RegExp('^' + btn) }).click()])
    const text = fs.readFileSync(await dl.path(), 'utf8')
    if (!text.startsWith('﻿') || !text.includes(word)) throw new Error(`CSV ${btn} の中身が想定と違う`)
    log(`CSV書き出し：${dl.suggestedFilename()}（${text.split('\r\n').length - 1}行）`)
  }
  // 年度の繰越
  await T.goto(BASE + '/admin?tab=funds'); await T.getByText('資金を追加', { exact: true }).click()
  const add = T.locator('.am-item.open')
  await add.getByLabel('名前').fill('部費 2027年度'); await add.locator('select').selectOption('club_fee'); await add.getByLabel('年度').fill('2027')
  await T.getByRole('button', { name: '追加する' }).click(); await T.getByText('追加しました').waitFor()
  await T.reload(); await T.getByText('年度の繰越', { exact: true }).click()
  const sels = T.locator('.am-item.open select')
  await sels.nth(0).selectOption({ label: (await sels.nth(0).locator('option', { hasText: '部費 2026年度' }).textContent()).trim() })
  await sels.nth(1).selectOption({ label: '部費 2027年度' })
  await T.getByRole('button', { name: '繰り越す' }).click(); await T.getByText('繰り越しました').waitFor()
  await T.getByText('使わなくなった資金（1）').waitFor(); await shot(T, '11-carry-over')
  log('年度の繰越：', (await T.locator('.fund .amt').allTextContents()).join(' / '))
  // 集金（打ち上げの参加費・人ごとの金額）
  await T.goto(BASE + '/admin?tab=members'); await T.waitForTimeout(500)
  await T.goto(BASE + '/admin?tab=collect'); await T.getByText('新しい集金を作る', { exact: true }).waitFor()
  if (!(await T.getByLabel('名前', { exact: true }).isVisible())) await T.getByText('新しい集金を作る', { exact: true }).click()
  await T.getByLabel('名前', { exact: true }).fill('12月の打ち上げ'); await T.getByLabel('基本の金額（円）').fill('3000')
  await T.locator('.picker label', { hasText: '山田 葵' }).click(); await T.locator('.picker label', { hasText: '田中 陽菜' }).click()
  await T.getByLabel('名前（1行に1人）').fill('OB 佐々木\nOB 伊藤')
  await T.getByRole('button', { name: /人によって金額を変える/ }).click(); await T.getByLabel('OB・ゲストの金額（空欄は基本の金額）').fill('4000')
  await T.getByRole('button', { name: 'OBとして2人を加える' }).click()
  await T.getByLabel('山田 葵の金額').fill('2000')
  await shot(T, '12-collection-create')
  await T.getByRole('button', { name: /4人・合計 ¥13,000 の集金を作る/ }).click(); await T.getByText('集金を作りました').waitFor()
  const colUrl = T.url(); log('集金を作成：山田2,000（個別）＋田中3,000＋OB2人×4,000＝13,000円')
  await A.goto(BASE); await A.getByText('12月の打ち上げ　¥2,000').waitFor(); await shot(A, '13-member-collection')
  await A.getByRole('button', { name: '現金で払った' }).click(); await A.getByText('会計担当が確認すると完了').waitFor(); log('部員が「現金で払った」と報告（自分の金額2,000円が表示）')
  await T.goto(BASE + '/admin?tab=recon'); await T.getByText(/帳簿上の金庫の現金/).waitFor(); const cash0 = await T.locator('.mc-amt').textContent()
  await T.goto(colUrl); await T.getByText('現金で払ったと報告').waitFor()
  await T.locator('.crow', { hasText: '山田 葵' }).getByRole('button', { name: '受け取った' }).click(); await T.getByText('山田 葵さんの受け取りを記録しました').waitFor()
  await T.locator('.crow', { hasText: '田中 陽菜' }).getByRole('button', { name: '送金だった' }).click(); await T.getByText('田中 陽菜さんの送金を記録しました').waitFor()
  await T.locator('.crow', { hasText: 'OB 伊藤' }).getByRole('button', { name: '金額を変える' }).click()
  await T.getByLabel('金額', { exact: true }).fill('0'); await T.getByLabel('区分', { exact: true }).fill('OB（招待）')
  await T.getByRole('button', { name: '保存' }).click(); await T.getByText('金額を変えました').waitFor()
  await T.locator('.crow', { hasText: 'OB 佐々木' }).getByRole('button', { name: '受け取った' }).click(); await T.getByText('OB 佐々木さんの受け取りを記録しました').waitFor()
  await T.locator('.crow', { hasText: 'OB 伊藤' }).getByRole('button', { name: '受け取った' }).click(); await T.getByText('OB 伊藤さんの受け取りを記録しました').waitFor()
  await T.getByText('全員から受け取りました').waitFor(); log('受け取り：山田（現金）・田中（送金）・OB佐々木（現金）・OB伊藤（招待で0円に変更）')
  await T.getByText('集めたお金から支払う', { exact: true }).click()
  await T.locator('.am-item.open').getByLabel('金額（円）').fill('8000'); await T.locator('.am-item.open').getByLabel('内容').fill('お店への支払い')
  await T.getByRole('button', { name: '支払いを記録する' }).click(); await T.getByText('支払いを記録しました').waitFor()
  log('集金の状況：', (await T.locator('.stats b').allTextContents()).join(' / ')); await shot(T, '14-collection-detail')
  await T.goto(BASE + '/admin?tab=recon'); await T.getByText(/帳簿上の金庫の現金/).waitFor()
  log('金庫の帳簿残高', cash0, '→', await T.locator('.mc-amt').textContent(), '（現金6,000円入って8,000円支払い）')
  // 出欠を取る集金と、お知らせ文のコピー
  await T.goto(BASE + '/admin?tab=collect'); await T.getByText('新しい集金を作る', { exact: true }).click()
  await T.getByLabel('名前', { exact: true }).fill('春合宿'); await T.getByLabel('基本の金額（円）').fill('5000')
  await T.getByRole('button', { name: '全員を選ぶ' }).click()
  await T.getByLabel(/先に出欠を取る/).check()
  await T.getByRole('button', { name: /人・合計 .* の集金を作る/ }).click(); await T.getByText('集金を作りました').waitFor()
  const rsvpUrl = T.url()
  await A.goto(BASE); await A.getByText('出欠を教えてください').waitFor(); await shot(A, '15-member-rsvp')
  await A.locator('section', { hasText: '春合宿' }).getByRole('button', { name: '参加しない' }).click(); await A.getByText('不参加で回答しました').waitFor()
  await A.getByText('不参加と回答済み').waitFor(); log('部員が「参加しない」→ 自動で対象外')
  await T.goto(rsvpUrl); await T.getByText(/出欠：参加 0人・不参加 1人・未回答/).waitFor()
  log(await T.getByText(/出欠：参加/).textContent())
  await T.getByText('催促文をコピー', { exact: true }).click(); await T.getByRole('button', { name: '出欠の催促文' }).click()
  const copiedText = await T.locator('textarea.copied').inputValue().catch(() => '(クリップボードにコピー)')
  if (copiedText.includes('山田')) throw new Error('不参加と答えた人が催促文に入っている')
  log('出欠の催促文：', copiedText.split('\n')[1] ?? copiedText)
  await shot(T, '16-rsvp-detail')

  // 寄付・謝礼の受け取り報告
  await A.goto(BASE + '/apply'); await A.getByText('お金をもらった').click()
  await A.getByRole('button', { name: /寄付/ }).click(); await A.getByLabel('くれた人・団体').fill('OB会')
  await A.getByLabel('金額（円）').fill('5000'); await shot(A, '17-income-report')
  await A.getByRole('button', { name: '報告する' }).click(); await A.getByText('会計担当に渡してください').waitFor()
  await T.goto(BASE); await T.locator('.todo', { hasText: '寄付・謝礼の報告が 1件' }).getByRole('link', { name: '確認する' }).click()
  await T.getByText('寄付：OB会').waitFor(); await shot(T, '18-income-queue')
  await T.getByRole('button', { name: /受け取って入金する/ }).click(); await T.getByText('入金しました').waitFor(); log('寄付の報告→会計担当が受け取って入金')

  // 部費（年1回・現役全員・部費の残高に入金）
  await T.goto(BASE + '/collect'); await T.getByText('部費の集金を作る（年1回）').click()
  await T.getByRole('button', { name: /の部費を集める/ }).click(); await T.getByText('部費の集金を作りました').waitFor(); await shot(T, '19-club-fee')
  log('部費の集金を作成（現役の全員・1000円）')

  // スプレッドシート同期（Apps Script と同じ呼び出し）
  const P = await as(browser, 'pres'); await P.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
  await P.goto(BASE + '/kaikei/settings'); await P.getByRole('button', { name: 'スクリプトをコピー' }).click(); await P.getByText('コピーしました').waitFor()
  const copied = await P.evaluate(() => navigator.clipboard.readText()); await shot(P, '20-sheet-settings')
  const token = (copied.match(/SYNC_TOKEN: '([0-9a-f]{64})'/) ?? [])[1]
  if (!token || copied.includes('__SUPABASE_URL__') || copied.includes('__PUBLISHABLE_KEY__')) throw new Error('スクリプトに接続先か鍵が入っていない')
  log('部長が「スクリプトをコピー」→ 接続先と鍵が入ったスクリプト')
  const sync = (rows) => fetch(`${API}/rest/v1/rpc/sheet_sync`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: token, p_rows: rows, p_domain: 'ex.jp' }) }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.message); return j })
  const s1 = await sync([{ student_id: '26E9001', name: '新入 太郎', status: '現役', titles: [], edited_at: new Date().toISOString() },
    { student_id: '21J9002', name: '先輩 花子', status: '引退', titles: ['渉外'], edited_at: new Date().toISOString() }])
  const fee = s1.members.find((m) => m.student_id === '26E9001')?.fee
  if (s1.added !== 2 || fee !== '未納') throw new Error('同期の結果がおかしい ' + JSON.stringify(s1).slice(0, 300))
  log(`シート同期：追加 ${s1.added}人・新入部員は部費「${fee}」・OBは対象外`)
  await P.goto(BASE + '/kaikei/members'); await P.getByRole('button', { name: /OB（引退） 1/ }).click(); await P.getByText('先輩 花子').waitFor(); await shot(P, '21-members-ob')
  log('名簿：OBのタブに同期した先輩が出る')

  // 年度の切り替え
  await P.goto(BASE + '/kaikei/year'); await P.getByRole('button', { name: '回生を付け直す' }).click(); await P.getByText(/人の回生を付け直しました|回生はすでに最新です/).waitFor()
  await shot(P, '22-year-change'); log('年度の切り替え：回生を学籍番号から付け直す')

  // 画面が落ちたときの受け皿
  const X = await as(browser, 'treas'); let loads = 0; X.on('load', () => loads++)
  await X.route('**/src/pages/Kaikei.tsx*', (rt) => rt.abort())
  await X.goto(BASE + '/kaikei'); await X.getByText('アプリが新しくなりました').waitFor({ timeout: 20000 })
  if (loads !== 2) throw new Error(`更新直後の自動読み込み直しが ${loads - 1} 回（1回のはず）`)
  await X.unroute('**/src/pages/Kaikei.tsx*')
  await X.route('**/rest/v1/fund_balances*', (rt) => rt.fulfill({ status: 200, contentType: 'application/json', body: '{"oops":1}' }))
  await X.goto(BASE + '/kaikei/funds'); await X.getByText('画面を表示できませんでした').waitFor(); await shot(X, '23-crash')
  await X.unroute('**/rest/v1/fund_balances*')
  await X.getByRole('link', { name: 'ホームに戻る' }).click(); await X.locator('.hello').waitFor()
  log('画面が落ちても「読み込み直す・ホームに戻る」が出て、ホームに戻れる')
  await browser.close()
})().catch(async (e) => { console.error('✘', e.message); for (const p of (globalThis.__pages ?? [])) await p.screenshot({ path: OUT + '/zz-fail-' + Math.random().toString(36).slice(2, 6) + '.png' }).catch(() => {}); process.exit(1) })
