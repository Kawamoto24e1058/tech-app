import { Component, type ErrorInfo, type ReactNode } from 'react'

/** アプリを更新した直後、古い画面が新しいファイルを読めずに落ちたとき */
export const isStaleChunk = (e: unknown) =>
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk .* failed/i
    .test(String((e as Error)?.message ?? e))

const RELOAD_KEY = 'eb-reloaded-at'

/**
 * 画面の途中で想定外のエラーが起きたときの受け皿。
 * 真っ白にせず「読み込み直す」「ホームに戻る」を出す。エラーの内容は外部に送らない（画面に出すだけ）。
 * resetKey が変わる（別の画面に移る）と元に戻る。
 */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null; prevKey?: string }> {
  state: { error: Error | null; prevKey?: string } = { error: null, prevKey: this.props.resetKey }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  static getDerivedStateFromProps(props: { resetKey?: string }, state: { error: Error | null; prevKey?: string }) {
    if (props.resetKey !== state.prevKey) return { error: null, prevKey: props.resetKey }
    return null
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack)
    // 更新直後の読み込み失敗は、1分に1回まで自動で読み込み直す（直らなければ画面を出す）
    if (isStaleChunk(error)) {
      try {
        const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0)
        if (Date.now() - last > 60_000) {
          sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
          location.reload()
        }
      } catch { /* 保存できない環境では画面を出すだけ */ }
    }
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return <ErrorScreen error={error} />
  }
}

export function ErrorScreen({ error }: { error: Error }) {
  const stale = isStaleChunk(error)
  const detail = `${error.name}: ${error.message}\n画面：${location.pathname}\n時刻：${new Date().toLocaleString('ja-JP')}\n端末：${navigator.userAgent}`
  const copy = () => { navigator.clipboard?.writeText(detail).catch(() => undefined) }
  return (
    <div className="scr top crash" role="alert">
      <div className="crash-ic" aria-hidden="true">!</div>
      <h1>{stale ? 'アプリが新しくなりました' : '画面を表示できませんでした'}</h1>
      <p className="note">
        {stale
          ? '読み込み直すと、新しい版で使えます。'
          : '一時的な問題の可能性があります。読み込み直すか、ホームに戻ってください。記録済みのお金のデータは消えていません（入力の途中だった内容は消えている場合があります）。'}
      </p>
      <button className="big" onClick={() => location.reload()}>読み込み直す</button>
      <a className="ghost center crash-home" href="/">ホームに戻る</a>
      {!stale && (
        <details className="crash-detail">
          <summary>何度も起きるときは</summary>
          <p className="note">下の内容をコピーして、部長か会計担当に送ってください（どの画面で何をしたかも一言添えてください）。</p>
          <pre>{detail}</pre>
          <button className="ghost" onClick={copy}>内容をコピー</button>
        </details>
      )}
    </div>
  )
}
