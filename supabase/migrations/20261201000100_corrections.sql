-- 記録の訂正・調整・年度の繰越
-- 台帳と金庫の出納は書き換えず、逆向きの記録を追加して直す

alter table public.fund_ledger add column if not exists corrects_id bigint references public.fund_ledger (id);
alter table public.fund_ledger add column if not exists reason text;
create unique index if not exists fund_ledger_corrects_once on public.fund_ledger (corrects_id) where corrects_id is not null;
alter table public.cash_payouts add column if not exists cancelled_at timestamptz;

-- 使える残高：入金・予約解除・調整（増）・繰越（受け入れ）は足し、それ以外は引く
create or replace function private.fund_available(p_fund uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(sum(case when kind in ('income', 'release', 'adjust_plus', 'transfer_in') then amount
                           else -amount end), 0)::integer
  from public.fund_ledger where fund_id = p_fund
$$;

create or replace view public.fund_balances with (security_invoker = on) as
select f.id, f.name, f.kind, f.fiscal_year, f.active,
       (coalesce(sum(l.amount) filter (where l.kind = 'income'), 0)
        - coalesce(sum(l.amount) filter (where l.kind = 'income_reversal'), 0))::integer as income,
       coalesce(sum(l.amount) filter (where l.kind = 'spend'), 0)::integer as spent,
       (coalesce(sum(l.amount) filter (where l.kind = 'reserve'), 0)
        - coalesce(sum(l.amount) filter (where l.kind = 'release'), 0))::integer as reserved,
       (coalesce(sum(l.amount) filter (where l.kind in ('income', 'release', 'adjust_plus', 'transfer_in')), 0)
        - coalesce(sum(l.amount) filter (where l.kind not in ('income', 'release', 'adjust_plus', 'transfer_in')), 0))::integer as available,
       (coalesce(sum(l.amount) filter (where l.kind in ('adjust_plus', 'transfer_in')), 0)
        - coalesce(sum(l.amount) filter (where l.kind in ('adjust_minus', 'transfer_out')), 0))::integer as adjusted
from public.funds f
left join public.fund_ledger l on l.fund_id = f.id
where public.is_officer()
group by f.id;

-- 入金の取り消し（打ち間違いなど）。正しい額は取り消したあとに入金し直す
create or replace function public.reverse_income(p_ledger_id bigint, p_reason text, p_from_cash boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); l public.fund_ledger;
begin
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  perform private.require(nullif(trim(p_reason), '') is not null, '取り消す理由を書いてください');
  select * into l from public.fund_ledger where id = p_ledger_id;
  perform private.require(found and l.kind = 'income', '取り消せる入金の記録ではありません');
  perform private.require(not exists (select 1 from public.fund_ledger where corrects_id = p_ledger_id),
                          'この入金はすでに取り消されています');
  perform 1 from public.funds where id = l.fund_id for update;
  perform private.require(private.fund_available(l.fund_id) >= l.amount,
    format('この資金の使える残高（%s円）が入金額より少ないため取り消せません。先に承認済みの申請を確認してください',
           private.fund_available(l.fund_id)));
  insert into public.fund_ledger (fund_id, kind, amount, note, reason, corrects_id, created_by)
  values (l.fund_id, 'income_reversal', l.amount, '入金の取り消し：' || coalesce(l.note, ''), trim(p_reason), l.id, v_me);
  if p_from_cash then
    insert into public.cash_entries (direction, amount, note, created_by)
    values ('out', l.amount, '入金の取り消し：' || coalesce(l.note, '') || '（' || trim(p_reason) || '）', v_me);
  end if;
end $$;

-- 調整の記録（精算の誤り、端数、紛失など、ほかの操作で直せないもの）
create or replace function public.record_adjustment(
  p_fund_id uuid, p_direction text, p_amount integer, p_reason text, p_cash boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me();
begin
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  perform private.require(p_direction in ('plus', 'minus'), '増やすか減らすかを選んでください');
  perform private.require(p_amount is not null and p_amount > 0, '金額を入れてください');
  perform private.require(nullif(trim(p_reason), '') is not null, '調整の理由を書いてください');
  perform 1 from public.funds where id = p_fund_id for update;
  perform private.require(found, '資金が見つかりません');
  if p_direction = 'minus' then
    perform private.require(private.fund_available(p_fund_id) >= p_amount,
      format('使える残高（%s円）を超えて減らすことはできません', private.fund_available(p_fund_id)));
  end if;
  insert into public.fund_ledger (fund_id, kind, amount, note, reason, created_by)
  values (p_fund_id, case p_direction when 'plus' then 'adjust_plus'::public.ledger_kind else 'adjust_minus'::public.ledger_kind end,
          p_amount, '調整', trim(p_reason), v_me);
  if p_cash then
    insert into public.cash_entries (direction, amount, note, created_by)
    values (case p_direction when 'plus' then 'in' else 'out' end, p_amount, '調整：' || trim(p_reason), v_me);
  end if;
end $$;

-- 承認の取り消し（現金を渡す前ならいつでも）。部員には差し戻しとして理由が届く
create or replace function public.cancel_approval(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.requests; al record;
begin
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  perform private.require(nullif(trim(p_reason), '') is not null, '取り消す理由を書いてください');
  select * into r from public.requests where id = p_id for update;
  perform private.require(found and r.status = 'approved', '現金を渡す前の承認済みの申請だけ取り消せます');
  perform private.require(r.applicant_id <> v_me, '自分の申請は操作できません');
  for al in select * from public.request_allocations where request_id = p_id loop
    insert into public.fund_ledger (fund_id, request_id, kind, amount, note, reason, created_by)
    values (al.fund_id, p_id, 'release', al.amount, '承認の取り消し', trim(p_reason), v_me);
  end loop;
  delete from public.request_allocations where request_id = p_id;
  delete from private.handover_codes where request_id = p_id;
  update public.requests
     set status = 'returned', approved_by = null, approved_at = null, decision_reason = trim(p_reason)
   where id = p_id;
end $$;

-- 現金渡しの取り消し（部員が受け取りを確認する前だけ）。金庫に戻した記録を足す
create or replace function public.cancel_handover(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); r public.requests; p public.cash_payouts;
begin
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  perform private.require(nullif(trim(p_reason), '') is not null, '取り消す理由を書いてください');
  select * into r from public.requests where id = p_id for update;
  perform private.require(found and r.status = 'handed', '部員が受け取りを確認する前だけ取り消せます');
  select * into p from public.cash_payouts
   where request_id = p_id and cancelled_at is null and received_confirmed_at is null
   order by paid_at desc limit 1;
  perform private.require(found, '取り消せる現金渡しの記録がありません');
  update public.cash_payouts set cancelled_at = now() where id = p.id;
  insert into public.cash_entries (direction, amount, note, request_id, created_by)
  values ('in', p.amount, r.title || '（渡した記録の取り消し：' || trim(p_reason) || '）', p_id, v_me);
  update public.requests set status = 'approved' where id = p_id;
end $$;

-- 年度の繰越。資金から資金へ残りを移す。必要なら元の資金を使わなくする
create or replace function public.carry_over(
  p_from uuid, p_to uuid, p_amount integer, p_note text default null, p_close_from boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); v_from public.funds; v_to public.funds; v_note text;
begin
  perform private.require(public.can_approve(), '会計担当か部長だけが操作できます');
  perform private.require(p_from <> p_to, '同じ資金には繰り越せません');
  perform private.require(p_amount is not null and p_amount > 0, '繰り越す金額を入れてください');
  perform 1 from public.funds where id in (p_from, p_to) order by id for update;
  select * into v_from from public.funds where id = p_from;
  select * into v_to from public.funds where id = p_to;
  perform private.require(v_from.id is not null and v_to.id is not null, '資金が見つかりません');
  perform private.require(private.fund_available(p_from) >= p_amount,
    format('%s の使える残高（%s円）を超えています', v_from.name, private.fund_available(p_from)));
  v_note := coalesce(nullif(trim(p_note), ''), '繰越');
  insert into public.fund_ledger (fund_id, kind, amount, note, created_by)
  values (p_from, 'transfer_out', p_amount, v_note || '：' || v_to.name || 'へ', v_me),
         (p_to, 'transfer_in', p_amount, v_note || '：' || v_from.name || 'から', v_me);
  if p_close_from then
    update public.funds set active = false where id = p_from;
  end if;
end $$;

revoke execute on function public.reverse_income(bigint, text, boolean) from public, anon;
revoke execute on function public.record_adjustment(uuid, text, integer, text, boolean) from public, anon;
revoke execute on function public.cancel_approval(uuid, text) from public, anon;
revoke execute on function public.cancel_handover(uuid, text) from public, anon;
revoke execute on function public.carry_over(uuid, uuid, integer, text, boolean) from public, anon;
grant execute on function public.reverse_income(bigint, text, boolean) to authenticated;
grant execute on function public.record_adjustment(uuid, text, integer, text, boolean) to authenticated;
grant execute on function public.cancel_approval(uuid, text) to authenticated;
grant execute on function public.cancel_handover(uuid, text) to authenticated;
grant execute on function public.carry_over(uuid, uuid, integer, text, boolean) to authenticated;
revoke all on public.fund_balances from anon;
grant select on public.fund_balances to authenticated;
