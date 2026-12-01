import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ErrorBox, Loading, useToast } from '../components/ui'
import { api, rpc } from '../lib/api'
import { useAsync, useMe } from '../lib/hooks'
import { supabase } from '../lib/supabase'

/** 年度の切り替え：4月に部長が上から順にやる */
export function YearChange() {
  const me = useMe()
  const toast = useToast()
  const members = useAsync(() => api.members(), [])
  const funds = useAsync(() => api.funds(), [])
  const [grads, setGrads] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  if (members.error) return <ErrorBox message={members.error} onRetry={members.reload} />
  if (!members.data || !funds.data) return <Loading />
  const active = members.data.filter((m) => m.status === '現役')
  // 4回生以上（休学などで5回生以上も）を卒業候補にする
  const seniors = active.filter((m) => /^([4-8])回生$/.test(m.grade ?? ''))
  const chosen = grads ?? seniors.map((m) => m.id)
  const officers = members.data.filter((m) => m.roles.length > 0)
  const fy = new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1
  const hasNewFunds = funds.data.some((f) => f.fiscal_year === fy && f.kind === 'club_fee') && funds.data.some((f) => f.fiscal_year === fy && f.kind === 'subsidy')
  const run = async (fn: () => Promise<string>) => {
    setBusy(true)
    try { toast(await fn()); members.reload() } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  const president = me.isPresident

  return (
    <>
      <p className="note" style={{ marginTop: 0 }}>新しい年度（4月）になったら、上から順に進めてください。どの手順もあとからやり直せます。</p>
      {!president && <p className="dup">回生の付け直し・OBへの変更・権限の変更は部長だけができます。</p>}
      <ol className="tl setup">
        <li><span className="tl-dot">1</span><div className="tl-body"><b>回生を付け直す</b>
          <p className="note">学籍番号の入学年から、今の年度の回生を付け直します（例：1回生 → 2回生）。学籍番号のない人は変わりません。</p>
          <button className="ghost" disabled={!president || busy} onClick={() => run(async () => { const n = await rpc<number>('recompute_grades'); return n ? `${n}人の回生を付け直しました` : '回生はすでに最新です' })}>回生を付け直す</button>
        </div></li>

        <li><span className="tl-dot">2</span><div className="tl-body"><b>卒業した人をOBにする</b>
          <p className="note">OBは部費の対象外になります。ログインはできるので、打ち上げの集金などには参加できます。手順1のあとに行ってください。</p>
          {seniors.length === 0 ? <p className="note">4回生以上の現役の部員はいません。</p> : (
            <>
              <div className="pick">
                {seniors.map((m) => (
                  <label key={m.id} className="pickrow">
                    <input type="checkbox" checked={chosen.includes(m.id)} disabled={!president}
                      onChange={(e) => setGrads(e.target.checked ? [...chosen, m.id] : chosen.filter((x) => x !== m.id))} />
                    <span>{m.name}<small>（{m.grade}）</small></span>
                  </label>
                ))}
              </div>
              <button className="ghost" disabled={!president || busy || chosen.length === 0} onClick={() => run(async () => {
                const { error } = await supabase.from('members').update({ status: '引退' }).in('id', chosen)
                if (error) throw new Error(error.message)
                setGrads(null)
                return `${chosen.length}人をOBにしました`
              })}>選んだ{chosen.length}人をOBにする</button>
            </>
          )}
        </div></li>

        <li><span className="tl-dot">3</span><div className="tl-body"><b>新しい幹部に権限を渡す</b>
          <p className="note">今の権限：{officers.map((m) => `${m.name}（${m.roles.includes('president') ? '部長' : m.roles.includes('treasurer') ? '会計担当' : '幹部'}）`).join('、') || 'なし'}</p>
          <p className="note">名簿で新しい部長・会計担当にチェックを入れ、前の代のチェックを外します。<b>部長の権限は、新しい部長に付けてから最後に自分のものを外してください</b>（先に外すと誰も名簿を変えられなくなります）。</p>
          <Link className="ghost center" style={{ lineHeight: '46px', textDecoration: 'none' }} to="/kaikei/members">名簿を開く</Link>
        </div></li>

        <li><span className="tl-dot">4</span><div className="tl-body"><b>残高を新しい年度に繰り越す</b>
          <p className="note">{hasNewFunds ? `${fy}年度の資金はできています。` : `「残高・入金」で${fy}年度の援助金と部費の資金を作ってから、前の年度の残りを繰り越します。`}学校に返す援助金があるときは、繰り越さずに会計担当と相談してください。</p>
          <Link className="ghost center" style={{ lineHeight: '46px', textDecoration: 'none' }} to="/kaikei/funds">残高・入金を開く</Link>
        </div></li>

        <li><span className="tl-dot">5</span><div className="tl-body"><b>新しい年度の部費を集める</b>
          <p className="note">前の年度の部費の集金は「締める」を押して終わらせ、新しい年度の部費を作ります（現役の全員が対象）。</p>
          <Link className="ghost center" style={{ lineHeight: '46px', textDecoration: 'none' }} to="/collect">集金を開く</Link>
        </div></li>

        <li><span className="tl-dot">6</span><div className="tl-body"><b>前の年度の記録を保存する</b>
          <p className="note">申請一覧・資金の台帳・金庫の出納・寄付謝礼をCSVで書き出し、部の共有ドライブに保存します。学校への報告にも使えます。</p>
          <Link className="ghost center" style={{ lineHeight: '46px', textDecoration: 'none' }} to="/kaikei/export">書き出しを開く</Link>
        </div></li>
      </ol>
      <p className="note">スプレッドシートと同期している場合、手順1・2で変えた状態はシートの「状態」にも反映されます（回生はアプリだけで管理しています）。</p>
    </>
  )
}
