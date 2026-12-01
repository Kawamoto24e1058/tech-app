-- 部の運営まわり：部員の状態・役職名、部費（資金への入金つき集金）、寄付・謝礼の受け取り報告、
-- スプレッドシートとの同期（専用の鍵で名簿と部費だけを読み書きする）

-- ============================================================
-- 部員：学籍番号・状態（現役／引退＝OB／退部）・役職名
-- ============================================================
alter table public.members
  add column if not exists student_id text,
  add column if not exists status text not null default '現役' check (status in ('現役', '引退', '退部')),
  add column if not exists titles text[] not null default '{}',
  add column if not exists updated_at timestamptz not null default now();
create unique index if not exists members_student_id_key on public.members (upper(student_id));

-- 既存の部員：大学のメール（学籍番号@…）から学籍番号を埋める。退部扱いの人は状態も合わせる
update public.members
   set student_id = upper(split_part(email, '@', 1))
 where student_id is null and split_part(email, '@', 1) ~* '^\d{2}[a-z]{1,2}\d{3,4}$';
update public.members set status = '退部' where not active and status = '現役';

-- 状態と「ログインできるか（active）」を揃える。退部だけがログイン不可。
-- 名前・状態・役職が変わったら更新日時を付ける（同期中は同期側の時刻をそのまま使う）
create or replace function private.members_sync_fields() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.active := new.status <> '退部';
  elsif new.status is distinct from old.status then
    new.active := new.status <> '退部';
  elsif new.active is distinct from old.active then
    new.status := case when new.active then (case when old.status = '退部' then '現役' else old.status end) else '退部' end;
  end if;
  new.student_id := nullif(upper(trim(new.student_id)), '');
  if coalesce(current_setting('app.sheet_sync', true), '') <> '1'
     and (tg_op = 'INSERT' or new.name is distinct from old.name or new.status is distinct from old.status
          or new.titles is distinct from old.titles) then
    new.updated_at := now();
  end if;
  return new;
end $$;
drop trigger if exists members_sync_fields on public.members;
create trigger members_sync_fields before insert or update on public.members
  for each row execute function private.members_sync_fields();

-- 「n回生」を学籍番号の入学年から出す（年度は4月始まり）
create or replace function private.grade_from_sid(p_sid text) returns text
language sql stable as $$
  select case when g between 1 and 8 then g || '回生' end
    from (select (extract(year from (now() at time zone 'Asia/Tokyo') - interval '3 months')::int % 100)
                 - substring(p_sid from '^(\d{2})')::int + 1 as g) x
   where p_sid ~ '^\d{2}[A-Za-z]{1,2}\d{3,4}$'
$$;

-- ============================================================
-- 部費：集金を資金（部費）に結びつける。受け取ると資金に入金、取り消すと入金を取り消す
-- ============================================================
alter table public.collections
  add column if not exists fund_id uuid references public.funds (id),
  add column if not exists club_fee boolean not null default false;
alter table public.collection_members add column if not exists ledger_id bigint references public.fund_ledger (id);

create or replace function public.create_club_fee(p_fund_id uuid, p_amount integer, p_title text, p_due date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); v_id uuid; v_fund public.funds;
begin
  perform private.require(public.can_approve(), '部費の集金を作れるのは会計担当か部長です');
  select * into v_fund from public.funds where id = p_fund_id;
  perform private.require(found and v_fund.active, '資金が見つかりません');
  perform private.require(p_amount > 0 and p_amount <= 1000000, '金額が不正です');
  perform private.require(not exists (select 1 from public.collections where club_fee and fund_id = p_fund_id and closed_at is null),
                          'この資金の部費の集金はすでにあります');
  insert into public.collections (title, amount, due, note, into_cash, fund_id, club_fee, created_by)
  values (coalesce(nullif(trim(p_title), ''), '部費 ' || v_fund.fiscal_year || '年度'), p_amount, p_due,
          '現役の部員が対象。受け取ると「' || v_fund.name || '」に入金されます', true, p_fund_id, true, v_me)
  returning id into v_id;
  insert into public.collection_members (collection_id, member_id, category, amount)
  select v_id, id, grade, p_amount from public.members where status = '現役';
  return v_id;
end $$;

-- 現役に戻った人・新しく入った人を部費の対象に足す（同期や名簿の追加のあとに呼ぶ）
create or replace function private.add_to_open_club_fees() returns void
language sql security definer set search_path = public as $$
  insert into public.collection_members (collection_id, member_id, category, amount)
  select c.id, m.id, m.grade, c.amount
    from public.collections c cross join public.members m
   where c.club_fee and c.closed_at is null and m.status = '現役'
     and not exists (select 1 from public.collection_members x where x.collection_id = c.id and x.member_id = m.id)
$$;

create or replace function public.confirm_collection_paid(p_entry_id uuid, p_paid boolean default true, p_method text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); c public.collections; cm public.collection_members; v_name text; v_method text; v_ledger bigint;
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
    if c.fund_id is not null and cm.amount > 0 then
      insert into public.fund_ledger (fund_id, kind, amount, note, created_by)
      values (c.fund_id, 'income', cm.amount, c.title || '：' || v_name, v_me)
      returning id into v_ledger;
    end if;
    update public.collection_members
       set status = 'paid', paid_method = v_method, paid_at = now(), confirmed_by = v_me, ledger_id = v_ledger
     where id = p_entry_id;
    if c.into_cash and v_method = 'cash' and cm.amount > 0 then
      insert into public.cash_entries (direction, amount, note, collection_id, created_by)
      values ('in', cm.amount, c.title || '：' || v_name, c.id, v_me);
    end if;
  else
    perform private.require(cm.status = 'paid', '受け取り済みではありません');
    if cm.ledger_id is not null then
      perform 1 from public.funds where id = c.fund_id for update;
      perform private.require(private.fund_available(c.fund_id) >= cm.amount, '資金の使える残高が足りないため取り消せません');
      insert into public.fund_ledger (fund_id, kind, amount, note, reason, corrects_id, created_by)
      values (c.fund_id, 'income_reversal', cm.amount, c.title || '：' || v_name || '（受け取りの取り消し）', '受け取りの取り消し', cm.ledger_id, v_me);
    end if;
    if c.into_cash and cm.paid_method = 'cash' and cm.amount > 0 then
      insert into public.cash_entries (direction, amount, note, collection_id, created_by)
      values ('out', cm.amount, c.title || '：' || v_name || '（受け取りの取り消し）', c.id, v_me);
    end if;
    update public.collection_members
       set status = 'unpaid', paid_method = null, paid_at = null, confirmed_by = null, reported_method = null, reported_at = null, ledger_id = null
     where id = p_entry_id;
  end if;
end $$;

-- 名簿で現役になった人（新しく入った人・復帰した人）は、締めていない部費の集金に自動で入る
create or replace function private.members_fee_join() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = '現役' and (tg_op = 'INSERT' or old.status is distinct from '現役') then
    insert into public.collection_members (collection_id, member_id, category, amount)
    select c.id, new.id, new.grade, c.amount from public.collections c
     where c.club_fee and c.closed_at is null
       and not exists (select 1 from public.collection_members x where x.collection_id = c.id and x.member_id = new.id);
  end if;
  return null;
end $$;
drop trigger if exists members_fee_join on public.members;
create trigger members_fee_join after insert or update of status on public.members
  for each row execute function private.members_fee_join();

-- ============================================================
-- 寄付・謝礼などの受け取り報告：もらった部員が報告 → 会計担当が現金を受け取り、資金に入金
-- ============================================================
create table if not exists public.income_reports (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('寄付', '謝礼', '協賛', 'その他')),
  payer        text not null check (length(trim(payer)) between 1 and 100),
  amount       integer not null check (amount > 0 and amount <= 10000000),
  received_on  date not null,
  purpose      text,
  method       text not null default 'cash' check (method in ('cash', 'transfer')),
  reporter_id  uuid not null references public.members (id),
  status       text not null default 'reported' check (status in ('reported', 'accepted', 'rejected')),
  fund_id      uuid references public.funds (id),
  ledger_id    bigint references public.fund_ledger (id),
  decided_by   uuid references public.members (id),
  decided_at   timestamptz,
  reason       text,
  created_at   timestamptz not null default now()
);
alter table public.income_reports enable row level security;
drop policy if exists income_reports_select on public.income_reports;
create policy income_reports_select on public.income_reports for select to authenticated
  using (reporter_id = public.current_member_id() or public.is_officer());
revoke all on public.income_reports from anon;
revoke insert, update, delete, truncate on public.income_reports from authenticated;
grant select on public.income_reports to authenticated;
drop trigger if exists income_reports_audit on public.income_reports;
create trigger income_reports_audit after insert or update or delete on public.income_reports
  for each row execute function private.audit();

create or replace function public.report_income(
  p_kind text, p_payer text, p_amount integer, p_received_on date, p_purpose text, p_method text default 'cash')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); v_id uuid;
begin
  perform private.require(p_kind in ('寄付', '謝礼', '協賛', 'その他'), '種類を選んでください');
  perform private.require(length(trim(coalesce(p_payer, ''))) > 0, 'くれた人・団体の名前を入れてください');
  perform private.require(p_amount is not null and p_amount > 0, '金額を入れてください');
  perform private.require(p_received_on is not null and p_received_on <= current_date, '受け取った日を入れてください');
  insert into public.income_reports (kind, payer, amount, received_on, purpose, method, reporter_id)
  values (p_kind, trim(p_payer), p_amount, p_received_on, nullif(trim(p_purpose), ''), coalesce(p_method, 'cash'), v_me)
  returning id into v_id;
  perform private.notify_discord(format('💴 %s の受け取り報告：%s から %s円（%s）', p_kind, trim(p_payer), p_amount,
    (select name from public.members where id = v_me)));
  return v_id;
end $$;

-- 会計担当が受け付ける：資金に入金し、現金なら金庫に入れる
create or replace function public.accept_income_report(p_id uuid, p_fund_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.income_reports; v_ledger bigint; v_note text;
begin
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  select * into r from public.income_reports where id = p_id for update;
  perform private.require(found and r.status = 'reported', '受け付け待ちの報告がありません');
  perform private.require(exists (select 1 from public.funds where id = p_fund_id and active), '資金が見つかりません');
  v_note := r.kind || '：' || r.payer;
  insert into public.fund_ledger (fund_id, kind, amount, note, created_by)
  values (p_fund_id, 'income', r.amount, v_note, v_me) returning id into v_ledger;
  if r.method = 'cash' then
    insert into public.cash_entries (direction, amount, note, created_by) values ('in', r.amount, v_note, v_me);
  end if;
  update public.income_reports
     set status = 'accepted', fund_id = p_fund_id, ledger_id = v_ledger, decided_by = v_me, decided_at = now()
   where id = p_id;
end $$;

create or replace function public.reject_income_report(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.income_reports;
begin
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  perform private.require(length(trim(coalesce(p_reason, ''))) > 0, '理由を書いてください');
  select * into r from public.income_reports where id = p_id for update;
  perform private.require(found and r.status = 'reported', '受け付け待ちの報告がありません');
  update public.income_reports set status = 'rejected', reason = trim(p_reason), decided_by = v_me, decided_at = now() where id = p_id;
end $$;

-- ============================================================
-- スプレッドシートとの同期（Google Apps Script から呼ぶ）
-- 部長が発行した鍵でだけ動き、名簿（名前・状態・役職）と部費の状況だけを扱う
-- ============================================================
create or replace function public.issue_sheet_token() returns text
language plpgsql security definer set search_path = public as $$
declare v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  perform private.me();
  perform private.require(public.has_role('president'), '鍵を発行できるのは部長です');
  insert into private.config (key, value) values ('sheet_token_hash', encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
  on conflict (key) do update set value = excluded.value;
  insert into private.config (key, value) values ('sheet_token_issued_at', now()::text)
  on conflict (key) do update set value = excluded.value;
  return v_token;
end $$;

create or replace function public.sheet_sync_status() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform private.me();
  perform private.require(public.is_officer(), '幹部だけが見られます');
  return jsonb_build_object(
    'issued_at', (select value from private.config where key = 'sheet_token_issued_at'),
    'last_sync_at', (select value from private.config where key = 'sheet_last_sync_at'),
    'last_result', (select value from private.config where key = 'sheet_last_result'));
end $$;

-- p_rows: [{student_id, name, status, titles: [..], edited_at}]
-- 名前はシートが正本。状態・役職は「後から変えた方」を採用。シートにない学籍番号の部員はシートへ追加してもらう
create or replace function public.sheet_sync(p_token text, p_rows jsonb, p_domain text default 'andrew.ac.jp')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  e jsonb; m public.members; v_sid text; v_name text; v_status text; v_titles text[]; v_at timestamptz;
  v_added int := 0; v_updated int := 0; v_skipped int := 0; v_fee public.collections;
begin
  perform private.require(p_token is not null and exists (
    select 1 from private.config where key = 'sheet_token_hash' and value = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')),
    '同期の鍵が正しくありません。アプリの「設定」で鍵を発行し直してください');
  perform private.require(p_domain ~ '^[a-z0-9.-]+\.[a-z]+$', 'ドメインが不正です');
  perform set_config('app.sheet_sync', '1', true);

  for e in select value from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    v_sid := upper(trim(coalesce(e ->> 'student_id', '')));
    v_name := regexp_replace(trim(coalesce(e ->> 'name', '')), '\s+', ' ', 'g');
    if v_sid !~ '^\d{2}[A-Z]{1,2}\d{3,4}$' or v_name = '' then v_skipped := v_skipped + 1; continue; end if;
    v_status := coalesce(nullif(trim(e ->> 'status'), ''), '現役');
    if v_status not in ('現役', '引退', '退部') then v_status := '現役'; end if;
    v_titles := coalesce((select array_agg(trim(t)) from jsonb_array_elements_text(coalesce(e -> 'titles', '[]')) t
                          where trim(t) <> ''), '{}');
    v_at := coalesce(nullif(e ->> 'edited_at', '')::timestamptz, 'epoch'::timestamptz);

    select * into m from public.members
     where upper(student_id) = v_sid or lower(email) = lower(v_sid) || '@' || p_domain
     order by (upper(student_id) = v_sid) desc nulls last limit 1 for update;
    if not found then
      insert into public.members (name, email, student_id, grade, status, titles, updated_at)
      values (v_name, lower(v_sid) || '@' || p_domain, v_sid, private.grade_from_sid(v_sid), v_status, v_titles,
              case when v_at = 'epoch' then now() else v_at end);
      v_added := v_added + 1;
    else
      update public.members
         set name = v_name,
             student_id = coalesce(student_id, v_sid),
             grade = coalesce(grade, private.grade_from_sid(v_sid)),
             status = case when v_at > updated_at then v_status else status end,
             titles = case when v_at > updated_at then v_titles else titles end,
             updated_at = greatest(updated_at, case when v_at > updated_at then v_at else updated_at end)
       where id = m.id
         and (name is distinct from v_name or student_id is null or grade is null
              or (v_at > updated_at and (status is distinct from v_status or titles is distinct from v_titles)));
      if found then v_updated := v_updated + 1; end if;
    end if;
  end loop;

  perform private.add_to_open_club_fees();
  select * into v_fee from public.collections where club_fee order by created_at desc limit 1;

  insert into private.config (key, value) values ('sheet_last_sync_at', now()::text)
  on conflict (key) do update set value = excluded.value;
  insert into private.config (key, value) values ('sheet_last_result', format('追加 %s・更新 %s・読み飛ばし %s', v_added, v_updated, v_skipped))
  on conflict (key) do update set value = excluded.value;

  return jsonb_build_object(
    'added', v_added, 'updated', v_updated, 'skipped', v_skipped,
    'fee_title', v_fee.title,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'student_id', mm.student_id, 'name', mm.name, 'status', mm.status, 'titles', to_jsonb(mm.titles),
        'grade', mm.grade, 'updated_at', mm.updated_at,
        'fee', (select case cm.status when 'paid' then '済 ' || to_char(cm.paid_at at time zone 'Asia/Tokyo', 'MM/DD')
                                         || case cm.paid_method when 'transfer' then '（送金）' else '' end
                                      when 'exempt' then '免除' when 'reported' then '払った報告あり' else '未納' end
                  from public.collection_members cm where cm.collection_id = v_fee.id and cm.member_id = mm.id)) order by mm.student_id)
      from public.members mm where mm.student_id is not null), '[]'::jsonb));
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.create_club_fee(uuid, integer, text, date)',
    'public.confirm_collection_paid(uuid, boolean, text)',
    'public.report_income(text, text, integer, date, text, text)',
    'public.accept_income_report(uuid, uuid)',
    'public.reject_income_report(uuid, text)',
    'public.issue_sheet_token()',
    'public.sheet_sync_status()']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
-- 同期はログインしていない Apps Script から呼ぶので anon にも許可する（鍵で守る）
revoke execute on function public.sheet_sync(text, jsonb, text) from public;
grant execute on function public.sheet_sync(text, jsonb, text) to anon, authenticated;
revoke execute on function private.members_sync_fields() from public, anon, authenticated;
revoke execute on function private.grade_from_sid(text) from public, anon, authenticated;
revoke execute on function private.add_to_open_club_fees() from public, anon, authenticated;
revoke execute on function private.members_fee_join() from public, anon, authenticated;
