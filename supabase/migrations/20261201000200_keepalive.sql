-- 無料プランの一時停止を防ぐための、データを何も返さない確認用の関数
-- GitHub Actions（.github/workflows/keepalive.yml）が定期的に呼ぶ
create or replace function public.ping() returns text
language sql stable security invoker set search_path = '' as $$ select 'ok'::text $$;
revoke execute on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;
