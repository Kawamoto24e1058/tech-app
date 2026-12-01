-- Supabase の診断（advisors）で出た指摘への対応
-- 1) 関数の search_path を固定する
alter function private.grade_from_sid(text) set search_path = '';
-- 2) 名簿の閲覧ポリシーで auth.uid() を1回だけ評価する
drop policy if exists members_select on public.members;
create policy members_select on public.members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_officer());
