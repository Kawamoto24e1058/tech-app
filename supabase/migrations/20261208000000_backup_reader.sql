-- 週1回の自動バックアップ（.github/workflows/backup.yml）専用の、読み取りしかできないロール。
-- GitHub に管理者（postgres）のパスワードを預けないために使う。
-- パスワードはここでは付けない。部長が Supabase の SQL Editor で次を実行して付ける（docs/backup.md）:
--   alter role backup_reader with password '英数字だけの長いパスワード';
-- 付けるまではログインできない。
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'backup_reader') then
    create role backup_reader with login bypassrls noinherit nocreatedb nocreaterole;
  end if;
end $$;

-- 書き込みは一切できない（既定で読み取り専用のトランザクションにする）
alter role backup_reader set default_transaction_read_only = on;

grant usage on schema public, private to backup_reader;
grant select on all tables in schema public, private to backup_reader;
grant select on all sequences in schema public, private to backup_reader;
-- これから増える表も読めるようにする
alter default privileges in schema public grant select on tables to backup_reader;
alter default privileges in schema private grant select on tables to backup_reader;
alter default privileges in schema public grant select on sequences to backup_reader;
alter default privileges in schema private grant select on sequences to backup_reader;
