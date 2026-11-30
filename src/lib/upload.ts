import { supabase } from './supabase'

/** 写真を長辺1600pxのJPEGに縮める（通信量とOCR時間を減らす）。変換できない形式はそのまま返す */
export async function prepareImage(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/heic') return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('変換失敗'))), 'image/jpeg', 0.85))
  } catch {
    return file
  }
}

export async function uploadReceipt(memberId: string, blob: Blob): Promise<string> {
  const ext = blob.type === 'application/pdf' ? 'pdf' : blob.type === 'image/png' ? 'png' : blob.type === 'image/heic' ? 'heic' : 'jpg'
  const path = `${memberId}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('receipts').upload(path, blob, { contentType: blob.type || 'image/jpeg' })
  if (error) throw new Error('領収書の保存に失敗しました：' + error.message)
  return path
}
