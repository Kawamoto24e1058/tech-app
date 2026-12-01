-- 集金（打ち上げの参加費など）
-- 部費・援助金とは別に、誰がいくら払ったかを管理する。現金で受け取った分は金庫の出納にも記録する
-- 金額は人ごとに持つ（学年・OB・個別の事情で変わるため）。名簿にいない人（OB・ゲスト）は名前だけで加える

create table public.collections (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(trim(title)) between 1 and 100),
  amount      integer not null check (amount >= 0 and amount <= 1000000),  -- 基本の額（1人あたり）
  pricing     jsonb not null default '{}'::jsonb,                          -- 金額の条件 {"grades": {"1回生": 2000}, "guest": 4000}
  due         date,
  note        text,
  into_cash   boolean not null default true,  -- 現金で受け取った分を金庫の出納に入れる
  created_by  uuid not null references public.members (id),
  created_at  timestamptz not null default now(),
  closed_at   timestamptz
);

create table public.collection_members (
  id               uuid primary key default gen_random_uuid(),
  collection_id    uuid not null references public.collections (id) on delete cascade,
  member_id        uuid references public.members (id),        -- 名簿の部員
  guest_name       text,                                       -- 名簿にいない人（OB・ゲスト）
  category         text,                                       -- 区分（1回生、OB、ゲスト、幹事 など）
  amount           integer not null check (amount >= 0 and amount <= 1000000),
  status           text not null default 'unpaid' check (status in ('unpaid', 'reported', 'paid', 'exempt')),
  reported_method  text check (reported_method in ('cash', 'transfer')),
  reported_at      timestamptz,
  paid_method      text check (paid_method in ('cash', 'transfer')),
  paid_at          timestamptz,
  confirmed_by     uuid references public.members (id),
  exempt_reason    text,
  created_at       timestamptz not null default now(),
  constraint member_or_guest check ((member_id is not null) <> (nullif(trim(guest_name), '') is not null))
);
create unique index collection_members_once on public.collection_members (collection_id, member_id) where member_id is not null;
create index collection_members_member_idx on public.collection_members (member_id);

create table public.collection_spends (
  id             uuid primary key default gen_random_uuid(),
  collection_id  uuid not null references public.collections (id) on delete cascade,
  amount         integer not null check (amount > 0),
  note           text,
  created_by     uuid not null references public.members (id),
  created_at     timestamptz not null default now()
);

alter table public.cash_entries add column if not exists collection_id uuid references public.collections (id);

create trigger collections_audit after insert or update or delete on public.collections
  for each row execute function private.audit();
create trigger collection_members_audit after insert or update or delete on public.collection_members
  for each row execute function private.audit();
create trigger collection_spends_audit after insert or update or delete on public.collection_spends
  for each row execute function private.audit();

alter table public.collections enable row level security;
alter table public.collection_members enable row level security;
alter table public.collection_spends enable row level security;

-- 幹部はすべて、部員は自分が対象の集金と自分の行だけ
create policy collections_select on public.collections for select to authenticated
  using (public.is_officer() or exists (select 1 from public.collection_members cm
         where cm.collection_id = collections.id and cm.member_id = public.current_member_id()));
create policy collection_members_select on public.collection_members for select to authenticated
  using (public.is_officer() or member_id = public.current_member_id());
create policy collection_spends_select on public.collection_spends for select to authenticated
  using (public.is_officer());

revoke all on public.collections, public.collection_members, public.collection_spends from anon;
revoke insert, update, delete, truncate on public.collections, public.collection_members, public.collection_spends from authenticated;
grant select on public.collections, public.collection_members, public.collection_spends to authenticated;

create or replace function private.open_collection(p_id uuid) returns public.collections
language plpgsql security definer set search_path = public as $$
declare c public.collections;
begin
  select * into c from public.collections where id = p_id for update;
  perform private.require(found, '集金が見つかりません');
  perform private.require(c.closed_at is null, 'この集金は締められています');
  return c;
end $$;

-- 対象を加える。p_entries は [{"member_id": "...", "amount": 3000, "category": "1回生"} | {"guest_name": "OB 田中", "amount": 4000, "category": "OB"}]
create or replace function private.add_entries(p_id uuid, p_entries jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare e jsonb; v_n integer := 0; v_member uuid; v_guest text; v_amount integer;
begin
  for e in select value from jsonb_array_elements(coalesce(p_entries, '[]')) loop
    v_member := nullif(e ->> 'member_id', '')::uuid;
    v_guest := nullif(trim(e ->> 'guest_name'), '');
    v_amount := (e ->> 'amount')::integer;
    perform private.require(v_amount is not null and v_amount >= 0 and v_amount <= 1000000, '金額が不正です');
    if v_member is not null then
      continue when not exists (select 1 from public.members where id = v_member and active);
      continue when exists (select 1 from public.collection_members where collection_id = p_id and member_id = v_member);
      insert into public.collection_members (collection_id, member_id, category, amount)
      values (p_id, v_member, nullif(trim(e ->> 'category'), ''), v_amount);
    else
      perform private.require(v_guest is not null, '名前がありません');
      insert into public.collection_members (collection_id, guest_name, category, amount)
      values (p_id, v_guest, coalesce(nullif(trim(e ->> 'category'), ''), 'ゲスト'), v_amount);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create or replace function public.create_collection(
  p_title text, p_amount integer, p_due date, p_note text, p_entries jsonb,
  p_into_cash boolean default true, p_pricing jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); v_id uuid;
begin
  perform private.require(public.is_officer(), '集金を作れるのは幹部です');
  perform private.require(jsonb_array_length(coalesce(p_entries, '[]')) > 0, '対象の人を選んでください');
  insert into public.collections (title, amount, pricing, due, note, into_cash, created_by)
  values (trim(p_title), p_amount, coalesce(p_pricing, '{}'), p_due, nullif(trim(p_note), ''), coalesce(p_into_cash, true), v_me)
  returning id into v_id;
  perform private.add_entries(v_id, p_entries);
  return v_id;
end $$;

create or replace function public.add_collection_entries(p_id uuid, p_entries jsonb)
returns integer language plpgsql security definer set search_path = public as $$
begin
  perform private.me();
  perform private.require(public.is_officer(), '幹部だけが操作できます');
  perform private.open_collection(p_id);
  return private.add_entries(p_id, p_entries);
end $$;

-- 1人分の金額・区分を変える（受け取り前だけ）
create or replace function public.set_collection_amount(p_entry_id uuid, p_amount integer, p_category text default null)
returns void language plpgsql security definer set search_path = public as $$
declare cm public.collection_members;
begin
  perform private.me();
  perform private.require(public.is_officer(), '幹部だけが操作できます');
  perform private.require(p_amount is not null and p_amount >= 0 and p_amount <= 1000000, '金額が不正です');
  select * into cm from public.collection_members where id = p_entry_id for update;
  perform private.require(found, '対象が見つかりません');
  perform private.open_collection(cm.collection_id);
  perform private.require(cm.status in ('unpaid', 'reported', 'exempt'), '受け取り済みの人の金額は変えられません。先に受け取りを取り消してください');
  update public.collection_members set amount = p_amount, category = coalesce(nullif(trim(p_category), ''), category)
   where id = p_entry_id;
end $$;

-- 間違えて加えた人を外す（受け取り前だけ）
create or replace function public.remove_collection_entry(p_entry_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare cm public.collection_members;
begin
  perform private.me();
  perform private.require(public.is_officer(), '幹部だけが操作できます');
  select * into cm from public.collection_members where id = p_entry_id for update;
  perform private.require(found, '対象が見つかりません');
  perform private.open_collection(cm.collection_id);
  perform private.require(cm.status <> 'paid', '受け取り済みの人は外せません。先に受け取りを取り消してください');
  delete from public.collection_members where id = p_entry_id;
end $$;

-- 部員が「払った」と報告する（現金で渡した／送金した）
create or replace function public.report_collection_paid(p_id uuid, p_method text)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me();
begin
  perform private.require(p_method in ('cash', 'transfer'), '払い方を選んでください');
  perform private.open_collection(p_id);
  update public.collection_members set status = 'reported', reported_method = p_method, reported_at = now()
   where collection_id = p_id and member_id = v_me and status = 'unpaid';
  perform private.require(found, '払う対象になっていないか、すでに報告済みです');
end $$;

-- 幹部が受け取りを確認する（p_paid = false で取り消し）。現金なら金庫の出納にも記録する
create or replace function public.confirm_collection_paid(p_entry_id uuid, p_paid boolean default true, p_method text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); c public.collections; cm public.collection_members; v_name text; v_method text;
begin
  perform private.require(public.is_officer(), '幹部だけが操作できます');
  select * into cm from public.collection_members where id = p_entry_id for update;
  perform private.require(found, '対象が見つかりません');
  c := private.open_collection(cm.collection_id);
  v_name := coalesce(cm.guest_name, (select name from public.members where id = cm.member_id));
  if p_paid then
    perform private.require(cm.status in ('unpaid', 'reported'), 'すでに受け取り済みか、免除されています');
    v_method := coalesce(p_method, cm.reported_method, 'cash');
    perform private.require(v_method in ('cash', 'transfer'), '払い方が不正です');
    update public.collection_members
       set status = 'paid', paid_method = v_method, paid_at = now(), confirmed_by = v_me
     where id = p_entry_id;
    if c.into_cash and v_method = 'cash' and cm.amount > 0 then
      insert into public.cash_entries (direction, amount, note, collection_id, created_by)
      values ('in', cm.amount, c.title || '：' || v_name, c.id, v_me);
    end if;
  else
    perform private.require(cm.status = 'paid', '受け取り済みではありません');
    if c.into_cash and cm.paid_method = 'cash' and cm.amount > 0 then
      insert into public.cash_entries (direction, amount, note, collection_id, created_by)
      values ('out', cm.amount, c.title || '：' || v_name || '（受け取りの取り消し）', c.id, v_me);
    end if;
    update public.collection_members
       set status = 'unpaid', paid_method = null, paid_at = null, confirmed_by = null, reported_method = null, reported_at = null
     where id = p_entry_id;
  end if;
end $$;

-- 免除（不参加など）。p_exempt = false で元に戻す
create or replace function public.set_collection_exempt(p_entry_id uuid, p_exempt boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare cm public.collection_members;
begin
  perform private.me();
  perform private.require(public.is_officer(), '幹部だけが操作できます');
  select * into cm from public.collection_members where id = p_entry_id for update;
  perform private.require(found, '対象が見つかりません');
  perform private.open_collection(cm.collection_id);
  if p_exempt then
    perform private.require(cm.status in ('unpaid', 'reported'), '受け取り済みの人は免除にできません。先に受け取りを取り消してください');
    update public.collection_members set status = 'exempt', exempt_reason = nullif(trim(p_reason), '') where id = p_entry_id;
  else
    perform private.require(cm.status = 'exempt', '免除されていません');
    update public.collection_members set status = 'unpaid', exempt_reason = null where id = p_entry_id;
  end if;
end $$;

-- 集めたお金からの支払い（お店への支払いなど）
create or replace function public.record_collection_spend(p_id uuid, p_amount integer, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); c public.collections;
begin
  perform private.require(public.is_officer(), '幹部だけが操作できます');
  perform private.require(p_amount is not null and p_amount > 0, '金額を入れてください');
  c := private.open_collection(p_id);
  insert into public.collection_spends (collection_id, amount, note, created_by)
  values (p_id, p_amount, nullif(trim(p_note), ''), v_me);
  if c.into_cash then
    insert into public.cash_entries (direction, amount, note, collection_id, created_by)
    values ('out', p_amount, c.title || '：' || coalesce(nullif(trim(p_note), ''), '支払い'), p_id, v_me);
  end if;
end $$;

create or replace function public.close_collection(p_id uuid, p_close boolean default true)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform private.me();
  perform private.require(public.is_officer(), '幹部だけが操作できます');
  update public.collections set closed_at = case when p_close then now() else null end where id = p_id;
  perform private.require(found, '集金が見つかりません');
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.create_collection(text, integer, date, text, jsonb, boolean, jsonb)',
    'public.add_collection_entries(uuid, jsonb)',
    'public.set_collection_amount(uuid, integer, text)',
    'public.remove_collection_entry(uuid)',
    'public.report_collection_paid(uuid, text)',
    'public.confirm_collection_paid(uuid, boolean, text)',
    'public.set_collection_exempt(uuid, boolean, text)',
    'public.record_collection_spend(uuid, integer, text)',
    'public.close_collection(uuid, boolean)']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke execute on all functions in schema private from public, anon, authenticated;
