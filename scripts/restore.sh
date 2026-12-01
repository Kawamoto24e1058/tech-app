#!/usr/bin/env bash
# バックアップから中身を戻す（めったに使わない。使う前に docs/backup.md を読む）
#   使い方: RESTORE_DB_URL='postgresql://postgres....' bash scripts/restore.sh backup-YYYYMMDD-HHMM.tar.gz.gpg
#   - 戻し先は、supabase/migrations を当て終わったデータベース（今の本番、または作り直した新しいプロジェクト）
#   - 戻し先の public / private の中身は、いったん全部消してからバックアップの中身に置き換わる
#   - 途中で失敗したら何も変わらない（1つのトランザクションで行う）
#   合言葉は実行中に聞かれる（BACKUP_PASSPHRASE を入れておけば聞かれない）
set -euo pipefail
FILE="${1:?戻すバックアップのファイル（.tar.gz.gpg）を指定してください}"
: "${RESTORE_DB_URL:?RESTORE_DB_URL（戻し先。postgres で接続する URL）を設定してください}"
PSQL="${PG_BIN:+$PG_BIN/}psql"
umask 077
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 -d "$FILE" 3<<<"$BACKUP_PASSPHRASE" > "$WORK/b.tar.gz"
else
  gpg --quiet -d "$FILE" > "$WORK/b.tar.gz"
fi
tar -C "$WORK" -xzf "$WORK/b.tar.gz"
DIR="$(find "$WORK" -mindepth 1 -maxdepth 1 -type d -name 'backup-*' | head -1)"
[ -f "$DIR/data.sql" ] || { echo "data.sql が見つかりません"; exit 1; }

echo "戻し先の public / private の中身を、$(basename "$DIR") の中身に置き換えます。"
if [ "${YES:-}" != "1" ]; then
  read -r -p "よろしければ「戻す」と入力してください: " ans
  [ "$ans" = "戻す" ] || { echo "やめました"; exit 1; }
fi

{
  echo '\set ON_ERROR_STOP on'
  echo 'begin;'
  # 追記専用・監査などのトリガーを止めて、元の行をそのまま入れる
  echo 'set local session_replication_role = replica;'
  cat <<'SQL'
select format('truncate table %s restart identity cascade',
  string_agg(format('%I.%I', n.nspname, c.relname), ', '))
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname in ('public', 'private')
\gexec
SQL
  cat "$DIR/data.sql"
  # 新しいプロジェクトに戻したときは、ログインのアカウントがまだない。
  # つながりを外しておけば、次に Google でログインしたときメールで自動的につながり直す
  echo 'update public.members m set user_id = null where user_id is not null and not exists (select 1 from auth.users u where u.id = m.user_id);'
  echo 'commit;'
} | "$PSQL" "$RESTORE_DB_URL" -X -q -v ON_ERROR_STOP=1 >/dev/null

echo "戻しました。件数を確かめます（左：バックアップ／右：戻した後）"
"$PSQL" "$RESTORE_DB_URL" -X -q -A -t -F $'\t' -v ON_ERROR_STOP=1 > "$WORK/after.tsv" <<'SQL'
select format('select %L, count(*) from %I.%I', n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname in ('public', 'private')
order by 1
\gexec
SQL
join -t $'\t' -a1 "$DIR/counts.tsv" "$WORK/after.tsv" | awk -F'\t' '{ m = ($2 == $3) ? "" : "  ← 違います"; printf "  %-32s %6s %6s%s\n", $1, $2, $3, m; if ($2 != $3) bad=1 } END { exit bad }' \
  && echo "すべての表で件数が一致しました" || { echo "件数が合わない表があります"; exit 1; }
