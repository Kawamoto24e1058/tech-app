-- テック部アプリ 会計v1
-- 方針:
--   * 残高は列で持たず fund_ledger（追記のみ）から計算する
--   * 状態を変える書き込みはすべて security definer 関数（RPC）経由。テーブルへの直接書き込みは RLS で拒否
--   * 全変更を audit_log に残す
--   * 自己承認の禁止は関数と CHECK 制約の二重で守る

-- ============================================================
-- 型
-- ============================================================
create type public.request_type as enum ('advance', 'reimburse');           -- 補助申請（買う前）/ 立替精算（買った後）
create type public.request_status as enum (
  'pending',            -- 申請中（会計の確認待ち）
  'returned',           -- 差し戻し
  'rejected',           -- 却下
  'withdrawn',          -- 取り下げ
  'approved',           -- 承認・資金予約済み（現金渡し待ち）
  'handed',             -- 会計が現金を渡した（部員の受け取り確認待ち）
  'received',           -- 部員が受け取りを確認（補助申請: 領収書待ち）
  'receipt_submitted',  -- 領収書提出済み（精算待ち）
  'settled'             -- 精算完了
);
create type public.fund_kind as enum ('club_fee', 'subsidy');               -- 部費 / 援助金
create type public.ledger_kind as enum ('income', 'reserve', 'release', 'spend');
create type public.loan_status as enum ('proposed', 'approved', 'denied', 'repay_claimed', 'settled');
create type public.receipt_kind as enum ('paper', 'electronic');

create schema if not exists private;
revoke all on schema private from public;

-- ============================================================
-- テーブル
-- ============================================================
create table public.members (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid unique references auth.users (id) on delete set null,
  email       text not null,
  name        text not null check (length(trim(name)) > 0),
  grade       text,
  roles       text[] not null default '{}'
              check (roles <@ array['officer', 'treasurer', 'president']::text[]),
  active      boolean not null default true,
  card_hash   text,
  created_at  timestamptz not null default now()
);
create unique index members_email_key on public.members (lower(email));

create table public.app_settings (
  key    text primary key,
  value  jsonb not null
);
insert into public.app_settings (key, value) values
  ('receipt_due_days', '7'),       -- 補助申請: 現金受け取りから領収書提出までの日数
  ('undo_minutes', '10'),          -- 承認を取り消せる時間
  ('handover_code_seconds', '90'), -- 現金受け渡しコードの有効秒数
  ('stale_days', '3');             -- 承認待ちを滞留とみなす日数

create table public.funds (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  kind         public.fund_kind not null,
  fiscal_year  integer not null,
  note         text,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

create table public.categories (
  id                uuid primary key default gen_random_uuid(),
  name              text not null unique,
  subsidy_eligible  boolean not null default false,
  sort              integer not null default 0
);
insert into public.categories (name, subsidy_eligible, sort) values
  ('備品', true, 10), ('交通費', true, 20), ('消耗品', true, 30), ('会合費', false, 40), ('その他', false, 90);

create table public.projects (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  created_at  timestamptz not null default now()
);

create table public.requests (
  id                uuid primary key default gen_random_uuid(),
  applicant_id      uuid not null references public.members (id),
  type              public.request_type not null,
  title             text not null check (length(trim(title)) between 1 and 200),
  store             text,
  purchase_date     date,
  category_id       uuid references public.categories (id),
  project_id        uuid references public.projects (id),
  amount_requested  integer not null check (amount_requested > 0 and amount_requested <= 10000000),
  used_amount       integer check (used_amount >= 0),
  status            public.request_status not null default 'pending',
  decision_reason   text,
  approved_by       uuid references public.members (id),
  approved_at       timestamptz,
  receipt_due       date,
  school_due        date,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint no_self_approval check (approved_by is null or approved_by <> applicant_id)
);
create index requests_applicant_idx on public.requests (applicant_id);
create index requests_status_idx on public.requests (status);

create table public.request_allocations (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.requests (id) on delete cascade,
  fund_id     uuid not null references public.funds (id),
  amount      integer not null check (amount > 0),
  decided_by  uuid not null references public.members (id),
  reason      text,
  created_at  timestamptz not null default now()
);
create index request_allocations_request_idx on public.request_allocations (request_id);

create table public.receipts (
  id                    uuid primary key default gen_random_uuid(),
  request_id            uuid not null references public.requests (id) on delete cascade,
  kind                  public.receipt_kind not null,
  file_path             text,
  ocr_json              jsonb,
  amount                integer check (amount >= 0),
  store                 text,
  purchase_date         date,
  original_received_at  timestamptz,
  uploaded_by           uuid not null references public.members (id),
  created_at            timestamptz not null default now()
);
create index receipts_request_idx on public.receipts (request_id);

create table public.cash_payouts (
  id                     uuid primary key default gen_random_uuid(),
  request_id             uuid not null references public.requests (id),
  amount                 integer not null check (amount > 0),
  method                 text not null default 'code',
  paid_by                uuid not null references public.members (id),
  paid_at                timestamptz not null default now(),
  received_confirmed_at  timestamptz
);

create table public.settlements (
  request_id       uuid primary key references public.requests (id),
  used_amount      integer not null check (used_amount >= 0),
  returned_amount  integer not null,  -- 正: 部員から返却された余り / 負: 追加で渡した額
  settled_by       uuid references public.members (id),
  settled_at       timestamptz not null default now()
);

-- 資金ごとの台帳（追記のみ）。残高の唯一の元
create table public.fund_ledger (
  id          bigint generated always as identity primary key,
  fund_id     uuid not null references public.funds (id),
  request_id  uuid references public.requests (id),
  kind        public.ledger_kind not null,
  amount      integer not null check (amount > 0),
  note        text,
  created_by  uuid references public.members (id),
  created_at  timestamptz not null default now()
);
create index fund_ledger_fund_idx on public.fund_ledger (fund_id);

-- 金庫の現金出納（追記のみ）。月次照合に使う
create table public.cash_entries (
  id          bigint generated always as identity primary key,
  direction   text not null check (direction in ('in', 'out')),
  amount      integer not null check (amount > 0),
  note        text,
  request_id  uuid references public.requests (id),
  created_by  uuid references public.members (id),
  created_at  timestamptz not null default now()
);

create table public.reconciliations (
  id             uuid primary key default gen_random_uuid(),
  book_amount    integer not null,
  actual_amount  integer not null,
  note           text,
  recorded_by    uuid not null references public.members (id),
  created_at     timestamptz not null default now()
);

create table public.personal_debts (
  id                uuid primary key default gen_random_uuid(),
  lender_id         uuid not null references public.members (id),
  borrower_id       uuid not null references public.members (id),
  amount            integer not null check (amount > 0 and amount <= 1000000),
  note              text,
  status            public.loan_status not null default 'proposed',
  consented_at      timestamptz not null,  -- 「幹部にも見える」への同意日時
  created_at        timestamptz not null default now(),
  responded_at      timestamptz,
  repay_claimed_at  timestamptz,
  settled_at        timestamptz,
  constraint different_people check (lender_id <> borrower_id)
);

create table public.audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid,
  action      text not null,
  table_name  text not null,
  row_pk      text,
  before      jsonb,
  after       jsonb,
  at          timestamptz not null default now()
);

-- 関数経由でしか触らない内部テーブル
create table private.config (key text primary key, value text);          -- discord_webhook_url, discord_mention
create table private.handover_codes (
  request_id  uuid primary key references public.requests (id) on delete cascade,
  code        text not null,
  expires_at  timestamptz not null,
  attempts    integer not null default 0
);
create table private.reminder_log (
  id          bigint generated always as identity primary key,
  kind        text not null,
  request_id  uuid,
  sent_at     timestamptz not null default now()
);

-- ============================================================
-- 権限ヘルパー
-- ============================================================
create or replace function public.current_member_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.members where user_id = auth.uid() and active
$$;

create or replace function public.has_role(p_role text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid() and active and p_role = any (roles))
$$;

create or replace function public.is_officer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid() and active
                 and roles && array['officer', 'treasurer', 'president'])
$$;

create or replace function public.can_approve() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid() and active
                 and roles && array['treasurer', 'president'])
$$;

create or replace function private.require(p_ok boolean, p_message text) returns void
language plpgsql immutable as $$
begin
  if p_ok is not true then
    raise exception using message = p_message, errcode = 'P0001';
  end if;
end $$;

create or replace function private.me() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v uuid := public.current_member_id();
begin
  perform private.require(v is not null, '名簿に登録された部員だけが使えます');
  return v;
end $$;

create or replace function private.setting_int(p_key text) returns integer
language sql stable security definer set search_path = public as $$
  select (value #>> '{}')::integer from public.app_settings where key = p_key
$$;

create or replace function private.fund_available(p_fund uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(sum(case kind
    when 'income'  then amount
    when 'release' then amount
    else -amount end), 0)::integer
  from public.fund_ledger where fund_id = p_fund
$$;

-- ============================================================
-- トリガー: 監査ログ・追記のみ・updated_at
-- ============================================================
create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
begin
  insert into public.audit_log (actor_id, action, table_name, row_pk, before, after)
  values (public.current_member_id(), tg_op, tg_table_name,
          coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'request_id', v_old ->> 'request_id', v_new ->> 'key', v_old ->> 'key'),
          v_old, v_new);
  return coalesce(new, old);
end $$;

create or replace function private.forbid_change() returns trigger
language plpgsql as $$
begin
  raise exception '% は追記のみです。訂正は逆向きの記録を追加してください', tg_table_name;
end $$;

create or replace function private.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger requests_touch before update on public.requests
  for each row execute function private.touch_updated_at();

do $$
declare t text;
begin
  foreach t in array array['members', 'app_settings', 'funds', 'categories', 'projects', 'requests',
                           'request_allocations', 'receipts', 'cash_payouts', 'settlements',
                           'fund_ledger', 'cash_entries', 'reconciliations', 'personal_debts']
  loop
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function private.audit()', t || '_audit', t);
  end loop;
  foreach t in array array['fund_ledger', 'cash_entries', 'audit_log']
  loop
    execute format('create trigger %I before update or delete on public.%I
                    for each row execute function private.forbid_change()', t || '_append_only', t);
  end loop;
end $$;

-- ============================================================
-- 集計ビュー（幹部のみ値が見える）
-- ============================================================
create view public.fund_balances with (security_invoker = on) as
select f.id, f.name, f.kind, f.fiscal_year, f.active,
       coalesce(sum(l.amount) filter (where l.kind = 'income'), 0)::integer as income,
       coalesce(sum(l.amount) filter (where l.kind = 'spend'), 0)::integer as spent,
       (coalesce(sum(l.amount) filter (where l.kind = 'reserve'), 0)
        - coalesce(sum(l.amount) filter (where l.kind = 'release'), 0))::integer as reserved,
       (coalesce(sum(l.amount) filter (where l.kind in ('income', 'release')), 0)
        - coalesce(sum(l.amount) filter (where l.kind in ('spend', 'reserve')), 0))::integer as available
from public.funds f
left join public.fund_ledger l on l.fund_id = f.id
where public.is_officer()
group by f.id;

create view public.cash_book with (security_invoker = on) as
select coalesce(sum(case direction when 'in' then amount else -amount end), 0)::integer as balance
from public.cash_entries
where public.is_officer();

-- ============================================================
-- RPC: ログイン・名簿
-- ============================================================

-- ログイン後に呼ぶ。メールで名簿と紐づける
create or replace function public.link_member()
returns table (id uuid, name text, roles text[])
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(auth.jwt() ->> 'email');
begin
  perform private.require(auth.uid() is not null, 'ログインしていません');
  update public.members m set user_id = auth.uid()
   where lower(m.email) = v_email and m.user_id is null and m.active;
  return query select m.id, m.name, m.roles from public.members m where m.user_id = auth.uid() and m.active;
end $$;

-- 部員同士で名前だけを見る（メール・学年は出さない）
create or replace function public.list_member_names()
returns table (id uuid, name text)
language sql stable security definer set search_path = public as $$
  select m.id, m.name from public.members m
  where m.active and public.current_member_id() is not null
  order by m.name
$$;

-- Supabase Auth の "Before User Created" フック。名簿にないメールの登録を拒否する
create or replace function public.hook_before_user_created(event jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.members
             where lower(email) = lower(event -> 'user' ->> 'email') and active) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403, 'message', '名簿に登録されていないメールアドレスです。部の会計担当に連絡してください'));
end $$;

-- ============================================================
-- RPC: 申請（部員）
-- ============================================================
create or replace function private.add_receipt(p_request uuid, p_member uuid, p_receipt jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_path text := nullif(p_receipt ->> 'file_path', '');
begin
  perform private.require(v_path is null or split_part(v_path, '/', 1) = p_member::text,
                          '領収書の保存先が不正です');
  insert into public.receipts (request_id, kind, file_path, ocr_json, amount, store, purchase_date, uploaded_by)
  values (p_request,
          coalesce((p_receipt ->> 'kind')::public.receipt_kind, 'paper'),
          v_path,
          p_receipt -> 'ocr',
          nullif(p_receipt ->> 'amount', '')::integer,
          nullif(trim(p_receipt ->> 'store'), ''),
          nullif(p_receipt ->> 'purchase_date', '')::date,
          p_member)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.submit_request(
  p_type public.request_type, p_title text, p_amount integer,
  p_store text default null, p_purchase_date date default null,
  p_category_id uuid default null, p_receipt jsonb default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); v_id uuid;
begin
  insert into public.requests (applicant_id, type, title, store, purchase_date, category_id, amount_requested)
  values (v_me, p_type, trim(p_title), nullif(trim(p_store), ''), p_purchase_date, p_category_id, p_amount)
  returning id into v_id;
  if p_receipt is not null then
    perform private.add_receipt(v_id, v_me, p_receipt);
  end if;
  return v_id;
end $$;

-- 差し戻し後、または承認前の修正
create or replace function public.resubmit_request(
  p_id uuid, p_title text, p_amount integer,
  p_store text default null, p_purchase_date date default null, p_receipt jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.requests;
begin
  select * into r from public.requests where id = p_id for update;
  perform private.require(found and r.applicant_id = v_me, '申請が見つかりません');
  perform private.require(r.status in ('pending', 'returned'), '承認後は直せません。会計担当に連絡してください');
  update public.requests
     set title = trim(p_title), amount_requested = p_amount, store = nullif(trim(p_store), ''),
         purchase_date = p_purchase_date, status = 'pending', decision_reason = null
   where id = p_id;
  if p_receipt is not null then
    perform private.add_receipt(p_id, v_me, p_receipt);
  end if;
end $$;

create or replace function public.withdraw_request(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.requests;
begin
  select * into r from public.requests where id = p_id for update;
  perform private.require(found and r.applicant_id = v_me, '申請が見つかりません');
  perform private.require(r.status in ('pending', 'returned'), '承認後は取り下げられません。会計担当に連絡してください');
  update public.requests set status = 'withdrawn' where id = p_id;
end $$;

-- 承認後、会計担当に見せる受け渡しコード（QRにも同じ値を入れる）
create or replace function public.issue_handover_code(p_id uuid)
returns table (code text, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.requests; v_code text; v_exp timestamptz;
begin
  -- 同時に呼ばれても1つのコードにまとまるよう、申請の行をロックして順番に処理する
  select * into r from public.requests where id = p_id for update;
  perform private.require(found and r.applicant_id = v_me, '申請が見つかりません');
  perform private.require(r.status = 'approved', '現金の受け渡し待ちではありません');
  -- 有効期限が十分残っていれば同じコードを返す（複数の画面・二重呼び出しでコードが食い違わないように）
  return query select h.code, h.expires_at from private.handover_codes h
    where h.request_id = p_id and h.expires_at > now() + interval '20 seconds' and h.attempts < 5;
  if found then return; end if;
  v_code := lpad((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % 1000000)::text, 6, '0');
  v_exp := now() + make_interval(secs => private.setting_int('handover_code_seconds'));
  insert into private.handover_codes (request_id, code, expires_at, attempts)
  values (p_id, v_code, v_exp, 0)
  on conflict (request_id) do update set code = excluded.code, expires_at = excluded.expires_at, attempts = 0;
  return query select v_code, v_exp;
end $$;

create or replace function public.confirm_received(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.requests;
begin
  select * into r from public.requests where id = p_id for update;
  perform private.require(found and r.applicant_id = v_me, '申請が見つかりません');
  perform private.require(r.status = 'handed', '受け取り確認の対象ではありません');
  update public.cash_payouts set received_confirmed_at = now()
   where request_id = p_id and received_confirmed_at is null;
  if r.type = 'advance' then
    update public.requests
       set status = 'received', receipt_due = current_date + private.setting_int('receipt_due_days')
     where id = p_id;
  else
    perform private.finalize(p_id, r.amount_requested, v_me);
  end if;
end $$;

create or replace function public.submit_receipt(p_id uuid, p_used_amount integer, p_receipt jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.requests;
begin
  select * into r from public.requests where id = p_id for update;
  perform private.require(found and r.applicant_id = v_me, '申請が見つかりません');
  perform private.require(r.type = 'advance' and r.status = 'received', '領収書の提出待ちではありません');
  perform private.require(p_used_amount is not null and p_used_amount >= 0, '使った額を入れてください');
  perform private.add_receipt(p_id, v_me, p_receipt);
  update public.requests set status = 'receipt_submitted', used_amount = p_used_amount where id = p_id;
end $$;

-- 立替精算で「あとで出す」を選んだ領収書を後から添付する
create or replace function public.attach_receipt(p_id uuid, p_receipt jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.requests;
begin
  select * into r from public.requests where id = p_id;
  perform private.require(found and r.applicant_id = v_me, '申請が見つかりません');
  perform private.require(r.status in ('pending', 'returned'), 'この段階では添付できません');
  perform private.add_receipt(p_id, v_me, p_receipt);
end $$;

-- ============================================================
-- RPC: 承認・現金・精算（会計担当・部長）
-- ============================================================
create or replace function public.approve_request(
  p_id uuid, p_allocations jsonb, p_category_id uuid default null, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := private.me(); r public.requests; v_fund public.funds;
  v_elig boolean; v_amt integer; v_sum integer := 0; a jsonb;
  v_reason text := nullif(trim(p_reason), '');
begin
  perform private.require(public.can_approve(), '承認できるのは会計担当か部長です');
  select * into r from public.requests where id = p_id for update;
  perform private.require(found, '申請が見つかりません');
  perform private.require(r.status = 'pending', '確認待ちの申請ではありません');
  perform private.require(r.applicant_id <> v_me, '自分の申請は承認できません');
  if r.type = 'reimburse' then
    perform private.require(exists (select 1 from public.receipts where request_id = p_id),
                            '立替精算は領収書の添付が必要です');
  end if;
  if p_category_id is not null then
    update public.requests set category_id = p_category_id where id = p_id;
    r.category_id := p_category_id;
  end if;
  select subsidy_eligible into v_elig from public.categories where id = r.category_id;

  -- 同じ資金を同時に承認して枠を超えないよう、資金の行をロックしてから残高を見る
  perform 1 from public.funds
   where id in (select (x ->> 'fund_id')::uuid from jsonb_array_elements(coalesce(p_allocations, '[]')) x)
   order by id for update;

  for a in select value from jsonb_array_elements(coalesce(p_allocations, '[]')) loop
    v_amt := nullif(a ->> 'amount', '')::integer;
    continue when coalesce(v_amt, 0) = 0;
    perform private.require(v_amt > 0, '割り当て額が不正です');
    select * into v_fund from public.funds where id = (a ->> 'fund_id')::uuid;
    perform private.require(found and v_fund.active, '資金が見つかりません');
    if v_fund.kind = 'subsidy' and coalesce(v_elig, false) = false then
      perform private.require(v_reason is not null,
        '援助金の対象外のカテゴリです。例外として出す場合は理由を書いてください');
    end if;
    perform private.require(private.fund_available(v_fund.id) >= v_amt,
      format('%s の使える残高（%s円）が足りません', v_fund.name, private.fund_available(v_fund.id)));
    insert into public.request_allocations (request_id, fund_id, amount, decided_by, reason)
    values (p_id, v_fund.id, v_amt, v_me, v_reason);
    insert into public.fund_ledger (fund_id, request_id, kind, amount, note, created_by)
    values (v_fund.id, p_id, 'reserve', v_amt, r.title, v_me);
    v_sum := v_sum + v_amt;
  end loop;

  perform private.require(v_sum = r.amount_requested,
    format('割り当ての合計（%s円）が申請額（%s円）と一致しません', v_sum, r.amount_requested));
  update public.requests
     set status = 'approved', approved_by = v_me, approved_at = now(), decision_reason = v_reason
   where id = p_id;
end $$;

-- 承認直後の取り消し（台帳は消さず、予約解除を追記する）
create or replace function public.undo_approval(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.requests; al record;
begin
  select * into r from public.requests where id = p_id for update;
  perform private.require(found and r.status = 'approved' and r.approved_by = v_me, '取り消せる承認がありません');
  perform private.require(r.approved_at > now() - make_interval(mins => private.setting_int('undo_minutes')),
                          '取り消せる時間を過ぎました');
  for al in select * from public.request_allocations where request_id = p_id loop
    insert into public.fund_ledger (fund_id, request_id, kind, amount, note, created_by)
    values (al.fund_id, p_id, 'release', al.amount, '承認の取り消し', v_me);
  end loop;
  delete from public.request_allocations where request_id = p_id;
  delete from private.handover_codes where request_id = p_id;
  update public.requests set status = 'pending', approved_by = null, approved_at = null, decision_reason = null
   where id = p_id;
end $$;

create or replace function public.decide_request(p_id uuid, p_status public.request_status, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.requests;
begin
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  perform private.require(p_status in ('returned', 'rejected'), '差し戻しか却下を指定してください');
  perform private.require(nullif(trim(p_reason), '') is not null, '理由を一言入れてください');
  select * into r from public.requests where id = p_id for update;
  perform private.require(found and r.status = 'pending', '確認待ちの申請ではありません');
  perform private.require(r.applicant_id <> v_me, '自分の申請は操作できません');
  update public.requests set status = p_status, decision_reason = trim(p_reason) where id = p_id;
end $$;

-- 現金を渡す。部員の受け渡しコードで本人を確かめる。
-- コード違いで例外を投げると試行回数の加算が巻き戻るため、結果は文字列で返す
create or replace function public.hand_cash(p_id uuid, p_code text, p_original_received boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.requests; c private.handover_codes; v_amt integer;
begin
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  select * into r from public.requests where id = p_id for update;
  perform private.require(found and r.status = 'approved', '現金渡し待ちの申請ではありません');
  perform private.require(r.applicant_id <> v_me, '自分の申請の現金は自分で渡せません');
  select * into c from private.handover_codes where request_id = p_id for update;
  if not found or c.expires_at < now() then return 'expired'; end if;
  if c.attempts >= 5 then return 'locked'; end if;
  if c.code <> trim(coalesce(p_code, '')) then
    update private.handover_codes set attempts = attempts + 1 where request_id = p_id;
    return 'invalid_code';
  end if;

  delete from private.handover_codes where request_id = p_id;
  select sum(amount) into v_amt from public.request_allocations where request_id = p_id;
  insert into public.cash_payouts (request_id, amount, method, paid_by) values (p_id, v_amt, 'code', v_me);
  insert into public.cash_entries (direction, amount, note, request_id, created_by)
  values ('out', v_amt, r.title || case r.type when 'advance' then '（前渡し）' else '（立替）' end, p_id, v_me);
  if p_original_received then
    update public.receipts set original_received_at = now()
     where request_id = p_id and kind = 'paper' and original_received_at is null;
  end if;
  update public.requests set status = 'handed' where id = p_id;
  return 'ok';
end $$;

-- 予約を解除して実際の支出を記録する。援助金から先に使ったものとして扱う
create or replace function private.finalize(p_id uuid, p_used integer, p_actor uuid)
returns void language plpgsql security definer set search_path = public as $$
declare al record; v_left integer := p_used; v_given integer; v_take integer; v_extra_fund uuid;
begin
  select coalesce(sum(amount), 0) into v_given from public.request_allocations where request_id = p_id;
  for al in
    select ra.fund_id, ra.amount from public.request_allocations ra
      join public.funds f on f.id = ra.fund_id
     where ra.request_id = p_id
     order by (f.kind = 'subsidy') desc, ra.created_at
  loop
    insert into public.fund_ledger (fund_id, request_id, kind, amount, note, created_by)
    values (al.fund_id, p_id, 'release', al.amount, '精算', p_actor);
    v_take := least(al.amount, v_left);
    if v_take > 0 then
      insert into public.fund_ledger (fund_id, request_id, kind, amount, note, created_by)
      values (al.fund_id, p_id, 'spend', v_take, (select title from public.requests where id = p_id), p_actor);
      v_left := v_left - v_take;
    end if;
  end loop;

  if v_left > 0 then  -- 渡した額を超えて使った分は部費から出す
    select ra.fund_id into v_extra_fund from public.request_allocations ra
      join public.funds f on f.id = ra.fund_id
     where ra.request_id = p_id and f.kind = 'club_fee' limit 1;
    if v_extra_fund is null then
      select id into v_extra_fund from public.funds where kind = 'club_fee' and active
       order by fiscal_year desc, created_at desc limit 1;
    end if;
    perform private.require(v_extra_fund is not null and private.fund_available(v_extra_fund) >= v_left,
                            '超過分を出せる部費の残高がありません');
    insert into public.fund_ledger (fund_id, request_id, kind, amount, note, created_by)
    values (v_extra_fund, p_id, 'spend', v_left, '超過分', p_actor);
  end if;

  insert into public.settlements (request_id, used_amount, returned_amount, settled_by)
  values (p_id, p_used, v_given - p_used, p_actor);
  update public.requests set status = 'settled', used_amount = p_used where id = p_id;
end $$;

create or replace function public.settle_request(p_id uuid, p_original_received boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.requests; v_given integer; v_rest integer;
begin
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  select * into r from public.requests where id = p_id for update;
  perform private.require(found and r.status = 'receipt_submitted', '精算待ちの申請ではありません');
  perform private.require(r.applicant_id <> v_me, '自分の申請は精算できません');
  if p_original_received then
    update public.receipts set original_received_at = now()
     where request_id = p_id and kind = 'paper' and original_received_at is null;
  end if;
  perform private.require(not exists (select 1 from public.receipts
                                      where request_id = p_id and kind = 'paper' and original_received_at is null),
                          '紙の領収書の原本を受け取ってから完了にしてください');
  select coalesce(sum(amount), 0) into v_given from public.request_allocations where request_id = p_id;
  v_rest := v_given - r.used_amount;
  if v_rest > 0 then
    insert into public.cash_entries (direction, amount, note, request_id, created_by)
    values ('in', v_rest, r.title || '（余りの返却）', p_id, v_me);
  elsif v_rest < 0 then
    insert into public.cash_entries (direction, amount, note, request_id, created_by)
    values ('out', -v_rest, r.title || '（追加の支払い）', p_id, v_me);
  end if;
  perform private.finalize(p_id, r.used_amount, v_me);
end $$;

create or replace function public.mark_original_received(p_receipt_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform private.me();
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  update public.receipts set original_received_at = now()
   where id = p_receipt_id and original_received_at is null;
end $$;

-- 援助金を含む申請に、学校への提出期限を記録する（期限前にリマインド）
create or replace function public.set_school_due(p_id uuid, p_due date)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform private.me();
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  update public.requests set school_due = p_due where id = p_id;
  perform private.require(found, '申請が見つかりません');
end $$;

create or replace function public.record_income(
  p_fund_id uuid, p_amount integer, p_note text, p_into_cash boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me();
begin
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  perform private.require(exists (select 1 from public.funds where id = p_fund_id), '資金が見つかりません');
  insert into public.fund_ledger (fund_id, kind, amount, note, created_by)
  values (p_fund_id, 'income', p_amount, nullif(trim(p_note), ''), v_me);
  if p_into_cash then
    insert into public.cash_entries (direction, amount, note, created_by)
    values ('in', p_amount, coalesce(nullif(trim(p_note), ''), '入金'), v_me);
  end if;
end $$;

create or replace function public.record_reconciliation(p_actual integer, p_note text default null)
returns integer language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); v_book integer;
begin
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  select coalesce(sum(case direction when 'in' then amount else -amount end), 0) into v_book from public.cash_entries;
  insert into public.reconciliations (book_amount, actual_amount, note, recorded_by)
  values (v_book, p_actual, nullif(trim(p_note), ''), v_me);
  return p_actual - v_book;
end $$;

-- ============================================================
-- RPC: 個人間の貸し借り
-- ============================================================
create or replace function public.create_loan(p_borrower_id uuid, p_amount integer, p_note text, p_consent boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); v_id uuid;
begin
  perform private.require(p_consent, '幹部にも見えることへの同意が必要です');
  perform private.require(p_borrower_id <> v_me, '自分自身には記録できません');
  perform private.require(exists (select 1 from public.members where id = p_borrower_id and active), '相手が見つかりません');
  insert into public.personal_debts (lender_id, borrower_id, amount, note, consented_at)
  values (v_me, p_borrower_id, p_amount, nullif(trim(p_note), ''), now())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.respond_loan(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); d public.personal_debts;
begin
  select * into d from public.personal_debts where id = p_id for update;
  perform private.require(found and d.borrower_id = v_me and d.status = 'proposed', '確認待ちの記録がありません');
  update public.personal_debts
     set status = case when p_accept then 'approved'::public.loan_status else 'denied'::public.loan_status end,
         responded_at = now()
   where id = p_id;
end $$;

create or replace function public.claim_repaid(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); d public.personal_debts;
begin
  select * into d from public.personal_debts where id = p_id for update;
  perform private.require(found and d.borrower_id = v_me and d.status = 'approved', '対象の記録がありません');
  update public.personal_debts set status = 'repay_claimed', repay_claimed_at = now() where id = p_id;
end $$;

create or replace function public.confirm_repaid(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); d public.personal_debts;
begin
  select * into d from public.personal_debts where id = p_id for update;
  perform private.require(found and d.lender_id = v_me and d.status in ('approved', 'repay_claimed'),
                          '対象の記録がありません');
  update public.personal_debts set status = 'settled', settled_at = now() where id = p_id;
end $$;

-- ============================================================
-- 通知（Discord Webhook。pg_net がない環境では何もしない）
-- ============================================================
create or replace function private.notify_discord(p_text text)
returns void language plpgsql security definer set search_path = public as $$
declare v_url text; v_mention text;
begin
  select value into v_url from private.config where key = 'discord_webhook_url';
  select value into v_mention from private.config where key = 'discord_mention';
  if v_url is null or not exists (select 1 from pg_extension where extname = 'pg_net') then
    return;
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using v_url,
          jsonb_build_object('username', '会計アプリ',
                             'content', concat_ws(' ', v_mention, p_text),
                             'allowed_mentions', jsonb_build_object('parse', jsonb_build_array('roles', 'users'))),
          '{"Content-Type": "application/json"}'::jsonb;
exception when others then
  raise warning 'Discord通知に失敗しました: %', sqlerrm;  -- 通知の失敗で申請を止めない
end $$;

create or replace function private.on_request_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  select name into v_name from public.members where id = new.applicant_id;
  if tg_op = 'INSERT' then
    perform private.notify_discord(format('新しい申請があります：%sさん「%s」%s円', v_name, new.title, new.amount_requested));
  elsif new.status is distinct from old.status then
    if new.status = 'pending' and old.status = 'returned' then
      perform private.notify_discord(format('差し戻した申請が再提出されました：%sさん「%s」', v_name, new.title));
    elsif new.status = 'receipt_submitted' then
      perform private.notify_discord(format('領収書が提出されました（精算待ち）：%sさん「%s」', v_name, new.title));
    end if;
  end if;
  return new;
end $$;

create trigger requests_notify after insert or update of status on public.requests
  for each row execute function private.on_request_change();

-- 毎日1回: 滞留している承認待ちと、学校への提出期限を幹部チャンネルに送る（同じ件は最大2回）
create or replace function private.daily_reminders()
returns void language plpgsql security definer set search_path = public as $$
declare v_count integer; v_oldest integer; r record;
begin
  select count(*), max(current_date - created_at::date) into v_count, v_oldest
    from public.requests r
   where r.status = 'pending' and r.created_at < now() - make_interval(days => private.setting_int('stale_days'))
     and (select count(*) from private.reminder_log l where l.kind = 'stale' and l.request_id = r.id) < 2;
  if v_count > 0 then
    perform private.notify_discord(format('確認待ちが%s件あります。最も古いのは%s日前です', v_count, v_oldest));
    insert into private.reminder_log (kind, request_id)
    select 'stale', id from public.requests
     where status = 'pending' and created_at < now() - make_interval(days => private.setting_int('stale_days'));
  end if;

  for r in
    select q.id, q.title, q.school_due from public.requests q
     where q.school_due is not null and q.school_due between current_date and current_date + 7
       and q.status not in ('rejected', 'withdrawn')
       and (select count(*) from private.reminder_log l where l.kind = 'school_due' and l.request_id = q.id) < 2
  loop
    perform private.notify_discord(format('援助金の学校への提出期限が近い件があります：「%s」（%s）', r.title, r.school_due));
    insert into private.reminder_log (kind, request_id) values ('school_due', r.id);
  end loop;
end $$;

-- ============================================================
-- RLS
-- ============================================================
alter table public.members enable row level security;
alter table public.app_settings enable row level security;
alter table public.funds enable row level security;
alter table public.categories enable row level security;
alter table public.projects enable row level security;
alter table public.requests enable row level security;
alter table public.request_allocations enable row level security;
alter table public.receipts enable row level security;
alter table public.cash_payouts enable row level security;
alter table public.settlements enable row level security;
alter table public.fund_ledger enable row level security;
alter table public.cash_entries enable row level security;
alter table public.reconciliations enable row level security;
alter table public.personal_debts enable row level security;
alter table public.audit_log enable row level security;

-- 名簿: 本人と幹部が閲覧、部長だけが追加・変更
create policy members_select on public.members for select to authenticated
  using (user_id = auth.uid() or public.is_officer());
create policy members_insert on public.members for insert to authenticated
  with check (public.has_role('president'));
create policy members_update on public.members for update to authenticated
  using (public.has_role('president')) with check (public.has_role('president'));

-- マスタ: 部員なら閲覧、会計担当・部長が編集
create policy app_settings_select on public.app_settings for select to authenticated
  using (public.current_member_id() is not null);
create policy app_settings_update on public.app_settings for update to authenticated
  using (public.can_approve()) with check (public.can_approve());
create policy funds_select on public.funds for select to authenticated
  using (public.current_member_id() is not null);
create policy funds_insert on public.funds for insert to authenticated with check (public.can_approve());
create policy funds_update on public.funds for update to authenticated
  using (public.can_approve()) with check (public.can_approve());
create policy categories_select on public.categories for select to authenticated
  using (public.current_member_id() is not null);
create policy categories_insert on public.categories for insert to authenticated with check (public.can_approve());
create policy categories_update on public.categories for update to authenticated
  using (public.can_approve()) with check (public.can_approve());
create policy projects_select on public.projects for select to authenticated
  using (public.current_member_id() is not null);
create policy projects_insert on public.projects for insert to authenticated with check (public.is_officer());

-- 申請まわり: 本人の分と、幹部は全件を閲覧。書き込みは RPC のみ
create policy requests_select on public.requests for select to authenticated
  using (applicant_id = public.current_member_id() or public.is_officer());
create policy allocations_select on public.request_allocations for select to authenticated
  using (public.is_officer() or exists (select 1 from public.requests q
         where q.id = request_id and q.applicant_id = public.current_member_id()));
create policy receipts_select on public.receipts for select to authenticated
  using (public.is_officer() or exists (select 1 from public.requests q
         where q.id = request_id and q.applicant_id = public.current_member_id()));
create policy payouts_select on public.cash_payouts for select to authenticated
  using (public.is_officer() or exists (select 1 from public.requests q
         where q.id = request_id and q.applicant_id = public.current_member_id()));
create policy settlements_select on public.settlements for select to authenticated
  using (public.is_officer() or exists (select 1 from public.requests q
         where q.id = request_id and q.applicant_id = public.current_member_id()));

-- 残高・現金・照合・履歴は幹部のみ
create policy ledger_select on public.fund_ledger for select to authenticated using (public.is_officer());
create policy cash_select on public.cash_entries for select to authenticated using (public.is_officer());
create policy recon_select on public.reconciliations for select to authenticated using (public.is_officer());
create policy audit_select on public.audit_log for select to authenticated using (public.is_officer());

-- 個人間の貸し借り: 当事者と幹部（登録時に同意を取る）
create policy debts_select on public.personal_debts for select to authenticated
  using (lender_id = public.current_member_id() or borrower_id = public.current_member_id() or public.is_officer());

-- ============================================================
-- 権限（Supabase の既定の付与を絞る）
-- ============================================================
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
grant insert, update on public.members, public.funds, public.categories to authenticated;
grant update on public.app_settings to authenticated;
grant insert on public.projects to authenticated;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.hook_before_user_created(jsonb) from authenticated;
revoke all on all tables in schema private from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
    grant usage on schema public to supabase_auth_admin;
    grant select on public.members to supabase_auth_admin;
    create policy members_auth_hook on public.members for select to supabase_auth_admin using (true);
  end if;
end $$;

-- ============================================================
-- Storage: 領収書（非公開バケット。自分のフォルダに保存、閲覧は本人と幹部）
-- ============================================================
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('receipts', 'receipts', false, 10485760,
            array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
    on conflict (id) do nothing;
    execute $p$create policy receipts_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = public.current_member_id()::text)$p$;
    execute $p$create policy receipts_read on storage.objects for select to authenticated
      using (bucket_id = 'receipts' and ((storage.foldername(name))[1] = public.current_member_id()::text
             or public.is_officer()))$p$;
  end if;
end $$;

-- ============================================================
-- 定期実行（pg_cron がある環境のみ）。毎日 9:00 JST
-- ============================================================
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('accounting-daily-reminders', '0 0 * * *', 'select private.daily_reminders()');
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end $$;
