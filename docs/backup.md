# データのバックアップ

部のお金の記録（申請・台帳・金庫・集金・名簿など）を、**毎週日曜 3:41 に自動で書き出し**、暗号化して GitHub に **90日分**保存します。

- 仕組み：`.github/workflows/backup.yml` → `scripts/backup.sh`
- 中身：`public`・`private` の表すべて（表の作り・中身・表ごとの件数）
- 保存場所：GitHub の Actions →「Weekly backup」→ 各回の「Artifacts」
- リポジトリは公開なので、ファイルは**合言葉で暗号化**しています。合言葉がないと誰も（自分たちも）開けません
- データベースへは**読み取りしかできない専用のロール `backup_reader`** で入ります（管理者のパスワードは GitHub に預けない）

> **含まれないもの**：領収書の画像（Supabase の Storage）と、ログインのアカウント。
> アカウントは、戻したあと各自が Google でログインし直せば、メールで自動的に名簿とつながり直します。

---

## はじめに1回だけ（部長）

パスワードと合言葉は**チャットやLINEに貼らず**、各サービスの画面にだけ入力してください。

### 1. 専用ロールにパスワードを付ける（Supabase）

1. パスワードを1つ作る（**英字と数字だけ・32文字以上**。記号があると接続URLが壊れます）。パスワード管理アプリの生成機能を使うのが確実です
2. Supabase の管理画面 → 左の「SQL Editor」で、次を実行する（`ここにパスワード` を置き換える）

   ```sql
   alter role backup_reader with password 'ここにパスワード';
   ```

### 2. 接続URLを作る

1. Supabase の管理画面の上部「**Connect**」→「**Session pooler**」の URL をコピーする
   （`postgresql://postgres.nwqyvkdmvkzswtcovner:[YOUR-PASSWORD]@aws-…pooler.supabase.com:5432/postgres` のような形）
2. その URL の
   - `postgres.nwqyvkdmvkzswtcovner` → `backup_reader.nwqyvkdmvkzswtcovner`
   - `[YOUR-PASSWORD]` → 1 で作ったパスワード

   に置き換える

### 3. GitHub に登録する

GitHub のリポジトリ → 「Settings」→「Secrets and variables」→「Actions」→「New repository secret」で2つ登録します。

| Name | Secret |
|---|---|
| `BACKUP_DB_URL` | 2 で作った URL |
| `BACKUP_PASSPHRASE` | 暗号化の合言葉（新しく作る。長い文章でもよい） |

> ⚠ **合言葉をなくすとバックアップを開けません。** 部のパスワード管理（または引き継ぎ資料）に必ず残してください。

### 4. 動くか確かめる

GitHub の「Actions」→ 左の「Weekly backup」→「Run workflow」。1〜2分で緑の ✓ になり、下の「Artifacts」に `backup-日付` が出れば完了です。
ログには「表ごとの件数」だけが出ます（中身は出ません）。

---

## ふだん

- 何もしなくてよいです。失敗すると、GitHub からメールが届きます（そのときは「Actions」で赤い ✕ の回を開き、エラーを確認）
- リポジトリが公開のため、**60日間なにも更新がないと定期実行が止まる**ことがあります。GitHub から予告メールが来たら、「Actions」で有効にし直してください（keepalive も同じ）
- 学校への報告や長期保存には、これまでどおりアプリの「書き出し」で CSV も保存してください（こちらは期限なし）

---

## 戻すとき（めったにない。可能なら詳しい人と一緒に）

**戻すと、今のデータはバックアップの時点に置き換わります**（その後に記録した分は消える）。一部だけ直したいときは、全体を戻さず、アプリの取り消し・調整で直す方が安全です。

### 必要なもの

- パソコンに `gpg` と `psql`（PostgreSQL 17）。Mac なら `brew install gnupg libpq`
- 戻し先の接続URL：「Connect」→「Session pooler」の URL（**こちらは `postgres.` のまま**、パスワードは Supabase の Database のパスワード）
- 合言葉

### 手順

1. GitHub の「Actions」→「Weekly backup」→ 戻したい日の回 → 「Artifacts」からダウンロードし、zip を展開する（中に `.tar.gz.gpg` がある）
2. 新しいプロジェクトに戻すときは、先に `supabase/migrations` を当てておく（README の「本番の準備」）
3. リポジトリのフォルダで実行する（合言葉を聞かれ、最後に「戻す」と入力すると実行）

   ```bash
   RESTORE_DB_URL='postgresql://postgres.xxxx:パスワード@….pooler.supabase.com:5432/postgres' bash scripts/restore.sh backup-YYYYMMDD-HHMM.tar.gz.gpg
   ```

4. 最後に「すべての表で件数が一致しました」と出れば完了。途中で失敗したときは何も変わっていません

### 中身を見るだけのとき

```bash
gpg -d backup-YYYYMMDD-HHMM.tar.gz.gpg | tar xz
```

`data.sql`（中身）・`schema.sql`（表の作り）・`counts.tsv`（件数）が出てきます。**名簿などの個人情報が入っているので、見終わったら消してください。**
