#!/usr/bin/env bash
# データベースを書き出して暗号化する（.github/workflows/backup.yml から呼ぶ。手元でも動く）
#   必要な環境変数:
#     BACKUP_DB_URL     … backup_reader で接続する URL（docs/backup.md）
#     BACKUP_PASSPHRASE … 暗号化の合言葉。なくすとバックアップを開けない
#     PG_BIN            … pg_dump のある場所（省略時は PATH から探す）
#   出力: ./backup-YYYYMMDD-HHMM.tar.gz.gpg（中身は暗号化されている）
# リポジトリが公開なので、ログには件数以外の中身を出さない。
set -euo pipefail
: "${BACKUP_DB_URL:?BACKUP_DB_URL が設定されていません（docs/backup.md）}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE が設定されていません（docs/backup.md）}"
PG_DUMP="${PG_BIN:+$PG_BIN/}pg_dump"
PSQL="${PG_BIN:+$PG_BIN/}psql"
umask 077
NAME="backup-$(date -u +%Y%m%d-%H%M)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/$NAME"
SCHEMAS=(--schema=public --schema=private)

# 1) 表の作り（参考用。戻すときは supabase/migrations を使う）
"$PG_DUMP" "$BACKUP_DB_URL" "${SCHEMAS[@]}" --schema-only --no-owner --no-privileges -f "$WORK/$NAME/schema.sql"
# 2) 中身（psql で流し込める形）
"$PG_DUMP" "$BACKUP_DB_URL" "${SCHEMAS[@]}" --data-only --no-owner --no-privileges -f "$WORK/$NAME/data.sql"
# 3) 表ごとの件数（戻したあとに数が合うかを確かめる用）
"$PSQL" "$BACKUP_DB_URL" -X -q -A -t -F $'\t' -v ON_ERROR_STOP=1 > "$WORK/$NAME/counts.tsv" <<'SQL'
select format('select %L, count(*) from %I.%I', n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname in ('public', 'private')
order by 1
\gexec
SQL

lines=$(grep -c '' "$WORK/$NAME/data.sql")
if [ "$lines" -lt 20 ]; then echo "::error::書き出した中身が少なすぎます（${lines}行）"; exit 1; fi

tar -C "$WORK" -czf "$WORK/$NAME.tar.gz" "$NAME"
gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 \
  --symmetric --cipher-algo AES256 -o "$NAME.tar.gz.gpg" "$WORK/$NAME.tar.gz" 3<<<"$BACKUP_PASSPHRASE"

echo "書き出しました: $NAME.tar.gz.gpg（$(du -h "$NAME.tar.gz.gpg" | cut -f1)・暗号化済み）"
echo "表ごとの件数:"
sed 's/^/  /' "$WORK/$NAME/counts.tsv"
echo "name=$NAME" >> "${GITHUB_OUTPUT:-/dev/null}"
