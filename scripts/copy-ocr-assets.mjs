// 領収書OCR（tesseract.js）の実行ファイルと言語データを public/ocr にコピーする。
// 外部CDNに頼らず自分のサイトから配信するため（オフライン・プライバシー・安定性）。
import { cpSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const out = new URL('../public/ocr/', import.meta.url).pathname
const pkg = (name) => dirname(require.resolve(`${name}/package.json`))
mkdirSync(join(out, 'lang'), { recursive: true })

cpSync(join(pkg('tesseract.js'), 'dist/worker.min.js'), join(out, 'worker.min.js'))
const core = pkg('tesseract.js-core')
for (const f of readdirSync(core).filter((f) => /^tesseract-core.*lstm\.wasm\.js$/.test(f))) cpSync(join(core, f), join(out, f))
for (const lang of ['jpn', 'eng']) {
  cpSync(join(pkg(`@tesseract.js-data/${lang}`), '4.0.0_best_int', `${lang}.traineddata.gz`), join(out, 'lang', `${lang}.traineddata.gz`))
}
console.log('OCR assets copied to public/ocr')
