import { parseReceipt, type ParsedReceipt } from './receiptParse'

export type OcrResult = ParsedReceipt & { ok: boolean; text: string }
export type OcrProgress = { label: string; percent: number | null }

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))])

/** これより自信の低い読み取りは、誤った値を入れないよう「読めなかった」として扱う */
const MIN_CONFIDENCE = 55

/** 領収書を読む。画像はブラウザ内のOCR（無料・外部送信なし）、PDFは中の文字を直接取り出す */
export async function readReceipt(file: Blob, onProgress?: (p: OcrProgress) => void): Promise<OcrResult> {
  try {
    const { text, confidence } = await withTimeout(
      file.type === 'application/pdf' ? pdfText(file) : imageText(file, onProgress), 90_000)
    if (confidence < MIN_CONFIDENCE) return { ok: false, text: text.slice(0, 2000) }
    const parsed = parseReceipt(text)
    return { ...parsed, ok: parsed.amount != null, text: text.slice(0, 2000) }
  } catch {
    return { ok: false, text: '' }
  }
}

async function pdfText(file: Blob) {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
  let out = ''
  for (let i = 1; i <= Math.min(doc.numPages, 3); i++) {
    const page = await doc.getPage(i)
    const content = await page.getTextContent()
    for (const item of content.items) {
      if ('str' in item) out += item.str + (item.hasEOL ? '\n' : ' ')
    }
    out += '\n'
  }
  return { text: out, confidence: 100 }
}

async function imageText(file: Blob, onProgress?: (p: OcrProgress) => void) {
  onProgress?.({ label: '読み取りの準備をしています', percent: null })
  const { createWorker } = await import('tesseract.js')
  // 1 = LSTMのみ。ファイルは scripts/copy-ocr-assets.mjs が public/ocr に置く
  const worker = await createWorker(['jpn', 'eng'], 1, {
    workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr/lang',
    logger: (m: { status: string; progress: number }) => {
      if (m.status === 'recognizing text') onProgress?.({ label: '文字を読み取っています', percent: Math.round(m.progress * 100) })
      else onProgress?.({ label: '読み取りの準備をしています（初回は少し時間がかかります）', percent: null })
    },
  })
  try {
    const { data } = await worker.recognize(file)
    return { text: data.text, confidence: data.confidence }
  } finally {
    await worker.terminate()
  }
}
