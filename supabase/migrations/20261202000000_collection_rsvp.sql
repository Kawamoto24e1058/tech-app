-- 集金の出欠：部員が「参加する／しない」を答え、不参加は自動で免除にする
alter table public.collections add column if not exists rsvp boolean not null default false;
alter table public.collection_members add column if not exists attending boolean;
alter table public.collection_members add column if not exists responded_at timestamptz;

-- 出欠を取るかどうかを作成時に渡せるよう作り直す（引数が増えるので古いものは消す）
drop function if exists public.create_collection(text, integer, date, text, jsonb, boolean, jsonb);
create or replace function public.create_collection(
  p_title text, p_amount integer, p_due date, p_note text, p_entries jsonb,
  p_into_cash boolean default true, p_pricing jsonb default '{}'::jsonb, p_rsvp boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); v_id uuid;
begin
  perform private.require(public.is_officer(), '集金を作れるのは幹部です');
  perform private.require(jsonb_array_length(coalesce(p_entries, '[]')) > 0, '対象の人を選んでください');
  insert into public.collections (title, amount, pricing, due, note, into_cash, rsvp, created_by)
  values (trim(p_title), p_amount, coalesce(p_pricing, '{}'), p_due, nullif(trim(p_note), ''), coalesce(p_into_cash, true),
          coalesce(p_rsvp, false), v_me)
  returning id into v_id;
  perform private.add_entries(v_id, p_entries);
  return v_id;
end $$;

-- 部員が出欠を答える。不参加なら免除、参加に変えたら元に戻す（払った後は幹部に連絡）
create or replace function public.respond_collection(p_id uuid, p_attend boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); cm public.collection_members;
begin
  perform private.open_collection(p_id);
  select * into cm from public.collection_members where collection_id = p_id and member_id = v_me for update;
  perform private.require(found, 'この集金の対象になっていません');
  perform private.require(cm.status not in ('reported', 'paid'), '払ったあとに出欠を変える場合は、幹部に連絡してください');
  if p_attend then
    update public.collection_members
       set attending = true, responded_at = now(),
           status = case when status = 'exempt' and exempt_reason = '不参加（本人の回答）' then 'unpaid' else status end,
           exempt_reason = case when status = 'exempt' and exempt_reason = '不参加（本人の回答）' then null else exempt_reason end
     where id = cm.id;
  else
    update public.collection_members
       set attending = false, responded_at = now(), status = 'exempt', exempt_reason = '不参加（本人の回答）'
     where id = cm.id;
  end if;
end $$;

-- 幹部があとから出欠の受付を切り替える
create or replace function public.set_collection_rsvp(p_id uuid, p_rsvp boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform private.me();
  perform private.require(public.is_officer(), '幹部だけが操作できます');
  perform private.open_collection(p_id);
  update public.collections set rsvp = p_rsvp where id = p_id;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.create_collection(text, integer, date, text, jsonb, boolean, jsonb, boolean)',
    'public.respond_collection(uuid, boolean)',
    'public.set_collection_rsvp(uuid, boolean)']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
