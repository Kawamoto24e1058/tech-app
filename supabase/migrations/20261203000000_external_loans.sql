-- 名簿にいない人（OB・他団体・外部の知人など）との貸し借り。
-- 相手はアプリを使えないので「相手の確認」はなく、記録した部員だけで成立・精算・取り消しをする。
alter table public.personal_debts
  alter column lender_id drop not null,
  alter column borrower_id drop not null,
  add column counterparty text check (counterparty is null or length(trim(counterparty)) between 1 and 60),
  add constraint one_side_member check (
    (counterparty is null and lender_id is not null and borrower_id is not null)
    or (counterparty is not null and ((lender_id is null) <> (borrower_id is null)))
  );

create or replace function public.create_external_loan(p_direction text, p_counterparty text, p_amount integer, p_note text, p_consent boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); v_id uuid;
begin
  perform private.require(p_consent, '幹部にも見えることへの同意が必要です');
  perform private.require(p_direction in ('lend', 'borrow'), '貸したか借りたかを選んでください');
  perform private.require(length(trim(coalesce(p_counterparty, ''))) > 0, '相手の名前を入れてください');
  insert into public.personal_debts (lender_id, borrower_id, counterparty, amount, note, status, consented_at, responded_at)
  values (case when p_direction = 'lend' then v_me end, case when p_direction = 'borrow' then v_me end,
          trim(p_counterparty), p_amount, nullif(trim(p_note), ''), 'approved', now(), now())
  returning id into v_id;
  return v_id;
end $$;

-- 外部の相手のときは、借りた側の部員も自分で「返した（精算済み）」にできる
create or replace function public.confirm_repaid(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); d public.personal_debts;
begin
  select * into d from public.personal_debts where id = p_id for update;
  perform private.require(found and d.status in ('approved', 'repay_claimed')
    and (d.lender_id = v_me or (d.counterparty is not null and d.borrower_id = v_me)), '対象の記録がありません');
  update public.personal_debts set status = 'settled', settled_at = now() where id = p_id;
end $$;

-- 外部の相手との記録は、記録した本人が取り消せる（打ち間違いなど）
create or replace function public.cancel_external_loan(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := private.me(); d public.personal_debts;
begin
  select * into d from public.personal_debts where id = p_id for update;
  perform private.require(found and d.counterparty is not null and v_me in (d.lender_id, d.borrower_id)
    and d.status = 'approved', '取り消せる記録がありません');
  update public.personal_debts set status = 'denied', responded_at = now() where id = p_id;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.create_external_loan(text, text, integer, text, boolean)',
    'public.confirm_repaid(uuid)',
    'public.cancel_external_loan(uuid)']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
