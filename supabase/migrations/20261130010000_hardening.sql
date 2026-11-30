-- Supabase のセキュリティ診断への対応
-- 1) search_path を固定していなかった補助関数を固定する
alter function private.require(boolean, text) set search_path = '';
alter function private.forbid_change() set search_path = '';
alter function private.touch_updated_at() set search_path = '';

-- 2) pg_net を public から extensions スキーマへ移す（関数は net スキーマのままなので呼び出し側は変更不要）
do $$
begin
  if exists (select 1 from pg_extension e join pg_namespace n on n.oid = e.extnamespace
             where e.extname = 'pg_net' and n.nspname = 'public')
     and exists (select 1 from pg_namespace where nspname = 'extensions') then
    drop extension pg_net;
    create extension pg_net with schema extensions;
  end if;
end $$;
