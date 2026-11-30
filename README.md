# テック部アプリ（会計 v1）

部費・援助金の申請から精算までを、部員と会計担当がスマホで進めるためのWebアプリ（PWA）です。

- **部員**：5つの質問に答えて申請する → 承認されたら会計担当にQRを見せて現金を受け取る → 領収書を出す
- **会計担当・部長**：承認して資金を割り当てる → コードで本人確認して現金を渡す → 余りを受け取って精算する → 月次で金庫と照合する
- **個人間の貸し借り**：貸した側が記録し、借りた側が承認する（幹部にも見えることに同意したうえで記録）

設計の前提は `テック部アプリ 設計書（会計v1）` にあります。実装・公開の過程で決めたことは `docs/decisions.md` にまとめています。クリックで試せる試作は `mockup/index.html` です。

## 構成

| 層 | 使っているもの | 補足 |
|---|---|---|
| 画面 | Vite + React + TypeScript（PWA） | `src/` |
| DB・ログイン・画像保存 | Supabase（Postgres / Googleログイン / Storage） | `supabase/migrations/` |
| 配信 | Vercel（`vercel.json`）。Cloudflare でも公開できる（`wrangler.jsonc`） | 公開先にはデータを置かないので、後から移せる |
| 通知 | Discord Webhook（幹部の会計チャンネル） | DB の `pg_net` から送信 |
| 領収書の読み取り | 画像はブラウザ内のOCR（tesseract.js）、PDFは中の文字を直接取り出す | 無料・外部送信なし。結果は必ず人が確認する |

### 設計上の決めごと

- 残高は列で持たず、追記のみの台帳 `fund_ledger`（入金・予約・予約解除・支出）から毎回計算する
- 状態を変える操作は、すべてDBの関数（RPC）経由で行う。テーブルを直接書き換える操作は、行レベルセキュリティ（RLS）と権限設定で拒否する
- 承認時は資金の行をロックしてから残高を確かめる。同時に承認しても枠を超えない
- 自己承認は、関数とCHECK制約の二重で禁止する（会計担当の申請は部長が承認する）
- 1件の申請を援助金と部費に分けたときは、援助金から先に使った扱いにする（余りは部費に戻る）
- 全変更を `audit_log` に記録する。台帳と履歴は、管理者でも書き換え・削除できない
- 現金の受け渡しは、部員の画面に出る使い捨てコード（QRと6桁）で本人確認する。有効期限は90秒、5回失敗すると停止する

## ローカルで動かす

必要なもの：Node.js 22 以上、Docker（Supabase のローカル環境を動かすため）

```bash
npm install
```

```bash
npx supabase start
```

`npx supabase status` に出る `API_URL` と `PUBLISHABLE_KEY` を `.env.local` に書きます（`.env.example` を参照）。

```bash
npm run dev
```

ローカルではGoogleログインの設定がないため、名簿とテスト用ユーザーは `e2e/flow.cjs` の `seed()` と同じ手順で作るのが手軽です（下の「通しテスト」を一度実行すると作成されます）。

## テスト

| コマンド | 内容 |
|---|---|
| `npm test` | 領収書の文字列から金額・日付・店名を取り出す処理の単体テスト |
| `npm run test:db` | 使い捨てのPostgresにマイグレーションを適用し、権限・承認・精算・貸し借りなど60件以上を確認（PostgreSQL 15以上のサーバーが必要） |
| 通しテスト（下記） | ローカルのSupabaseと開発サーバーを相手に、ブラウザで申請から精算までを操作 |

通しテストの手順（Playwright が必要です）：

```bash
npx supabase db reset
```

```bash
npm run dev
```

```bash
node e2e/flow.cjs
```

画面のスクリーンショットは `e2e/shots/` に保存されます。

## 本番の準備（最初の1回）

> 引き継ぎのため、Supabase・Cloudflare・Google Cloud・GitHub は、個人ではなく**部の共有アカウント**で作ることをおすすめします。各サービスの画面の名前は変わることがあるので、見つからない場合は公式ドキュメントで確認してください。

### 1. Supabase のプロジェクト

1. 部のGoogleアカウントで Supabase にサインアップし、組織とプロジェクトを作る（リージョンは Tokyo を推奨）
2. マイグレーションを適用する

```bash
npx supabase login
```

```bash
npx supabase link --project-ref <プロジェクトのref>
```

```bash
npx supabase db push
```

3. SQL Editor で、最初の部長を名簿に登録する（以降の名簿の管理はアプリの「管理 → 名簿」で行えます）

```sql
insert into public.members (email, name, roles)
values ('部長のgoogleアカウント@example.com', '部長の名前', '{officer,president}');
```

4. 資金（例：「援助金 2026年度」「部費 2026年度」）は、アプリの「管理 → 残高 → 資金を追加」から登録します

### 2. Googleログイン

1. Google Cloud Console で OAuth クライアント（種類は「ウェブアプリケーション」）を作る
   - 承認済みのリダイレクトURI：`https://<プロジェクトのref>.supabase.co/auth/v1/callback`
2. Supabase の Authentication → Sign In / Providers で Google を有効にし、クライアントIDとシークレットを入れる
3. 同じ画面で Email のログインを無効にする（Googleだけでログインさせるため）
4. Authentication → URL Configuration で、Site URL と Redirect URLs に本番のURL（例：`https://tech-app.<アカウント>.workers.dev`）を入れる
5. Authentication → Hooks で「Before User Created」に Postgres 関数 `public.hook_before_user_created` を設定する。名簿にないメールアドレスは、アカウント自体が作られなくなります

### 3. Discord 通知（任意）

幹部用の会計チャンネルで Webhook を作り、SQL Editor で登録します。この値は `private` スキーマにあり、アプリからは読めません。

```sql
insert into private.config (key, value) values
  ('discord_webhook_url', 'https://discord.com/api/webhooks/...'),
  ('discord_mention', '<@&会計担当ロールのID>');
```

通知されるのは次のときです：新しい申請、差し戻し後の再提出、領収書の提出、承認待ちの滞留（毎日9時、同じ件は2回まで）、援助金の学校への提出期限が7日以内になったとき。部員への通知はアプリのホーム画面（「いまやること」）で行います。

### 4. 公開（Vercel、または Cloudflare）

Vercel の場合：プロジェクトを GitHub のリポジトリにつなぎ、環境変数 `VITE_SUPABASE_URL` と `VITE_SUPABASE_ANON_KEY` を設定します（設定は `vercel.json` にあります）。

Cloudflare の場合：

GitHub のリポジトリを Cloudflare につなぐと、push のたびに自動でビルド・公開されます。

- **Workers の場合**：Workers & Pages → 作成 → リポジトリを選ぶ。ビルドコマンド `npm run build`、デプロイコマンド `npx wrangler deploy`（`wrangler.jsonc` を使用）
- **Pages の場合**：ビルドコマンド `npm run build`、出力ディレクトリ `dist`

どちらの場合も、ビルド時の環境変数に `VITE_SUPABASE_URL` と `VITE_SUPABASE_ANON_KEY`（公開して問題ない publishable / anon キー）を設定してください。Node.js のバージョンを指定する場合は `NODE_VERSION=22` にします。

## 運用メモ

- **Supabase の無料プラン**は、一定期間アクセスがないとプロジェクトが一時停止されることがあります。長期休み明けは、ダッシュボードから再開してください。条件は公式の最新情報で確認してください
- **月次照合**：「管理 → 照合」で金庫の実際の額を入れると、帳簿との差額が記録されます。学校の会計と突き合わせるのは会計担当と部長です
- **設定値**（領収書の期限7日、承認の取り消し10分、受け渡しコードの有効時間90秒、滞留通知3日）は「管理 → 名簿 → 設定」で変えられます
- **引き継ぎ**：新しい部長を名簿で `president` にしてから、旧部長のロールを外します。各サービスの共有アカウントのパスワードも引き継いでください

## 間違えたときの直し方

台帳と金庫の出納は書き換えられないので、逆向きの記録を足して直します（理由は記録に残ります）。

| 間違い | 直し方 |
|---|---|
| 入金の額を打ち間違えた | 管理 → 残高 → 台帳を見る → その入金の「この入金を取り消す」→ 正しい額で入金し直す |
| 承認した資金や金額が違った（現金を渡す前） | 申請の画面 →「承認を取り消す」（部員には理由つきで差し戻しが届く） |
| 現金を渡す相手や額を間違えた（部員が受け取りを確認する前） | 申請の画面 →「渡した記録を取り消す」 |
| それ以外（精算の誤り、端数、紛失など） | 管理 → 残高 →「調整を記録する」 |

## 年度の切り替え

1. 管理 → 残高 →「資金を追加」で新しい年度の資金を作る
2. 「年度の繰越」で古い資金の残りを移す（元の資金は「使わなくする」にできる）
3. 援助金の余りは、学校への返納が必要な場合があるので先に確認する

## データの書き出しと停止対策

- 管理 → 照合 →「データの書き出し（CSV）」で、申請一覧・資金の台帳・金庫の出納・貸し借りを書き出せます。月に1回、控えとして保存することをおすすめします
- `.github/workflows/keepalive.yml` が2日おきに Supabase へ軽くアクセスし、無料プランの一時停止を防ぎます。GitHub の Actions タブで実行結果を確認できます。リポジトリが公開設定の場合、60日間なにも更新がないと定期実行が止まることがあるので、そのときは Actions タブから有効にし直してください

## 未対応（v1.5 以降）

- 品目の自動入力（OCRで取り出すのは金額・日付・店名のみ）
- 部員へのPWAプッシュ通知とメール通知
- 学生証（カードリーダー）での本人確認
- 会計報告の自動出力、未払い・期限のダッシュボード
