-- 会計v1 のDBテスト。scripts/test-db.sh から実行する
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;

-- ---------- テスト用ヘルパー ----------
create schema tst;
grant usage on schema tst to authenticated;
create table tst.ids (k text primary key, v uuid);
grant all on tst.ids to authenticated;

create function tst.login(p_email text) returns void language plpgsql as $$
declare v uuid;
begin
  select id into v from auth.users where email = p_email;
  perform set_config('request.jwt.claim.sub', coalesce(v::text, ''), false);
  perform set_config('request.jwt.claims', json_build_object('sub', v, 'email', p_email)::text, false);
end $$;

create function tst.ok(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'NG: %', p_label; end if;
  raise notice 'OK: %', p_label;
end $$;

create function tst.err(p_sql text, p_like text, p_label text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm like p_like then raise notice 'OK: % (%)', p_label, sqlerrm; return; end if;
    raise exception 'NG: % → 想定外のエラー: %', p_label, sqlerrm;
  end;
  raise exception 'NG: % → エラーになるはずが成功した', p_label;
end $$;

create function tst.id(p_k text) returns uuid language sql as $$ select v from tst.ids where k = p_k $$;
create function tst.put(p_k text, p_v uuid) returns void language sql as $$
  insert into tst.ids values (p_k, p_v) on conflict (k) do update set v = excluded.v
$$;
grant execute on all functions in schema tst to authenticated;

\set as_president   'reset role; select tst.login(''pres@ex.jp''); set role authenticated;'
\set as_treasurer   'reset role; select tst.login(''treas@ex.jp''); set role authenticated;'
\set as_officer     'reset role; select tst.login(''officer@ex.jp''); set role authenticated;'
\set as_a           'reset role; select tst.login(''a@ex.jp''); set role authenticated;'
\set as_b           'reset role; select tst.login(''b@ex.jp''); set role authenticated;'
\set as_stranger    'reset role; select tst.login(''stranger@ex.jp''); set role authenticated;'
\set as_admin       'reset role;'

\o /dev/null

-- ---------- 準備（管理者） ----------
insert into auth.users values
  ('00000000-0000-0000-0000-000000000001', 'pres@ex.jp'),
  ('00000000-0000-0000-0000-000000000002', 'treas@ex.jp'),
  ('00000000-0000-0000-0000-000000000003', 'officer@ex.jp'),
  ('00000000-0000-0000-0000-000000000004', 'a@ex.jp'),
  ('00000000-0000-0000-0000-000000000005', 'b@ex.jp'),
  ('00000000-0000-0000-0000-000000000006', 'stranger@ex.jp');
insert into public.members (user_id, email, name, roles) values
  ('00000000-0000-0000-0000-000000000001', 'pres@ex.jp', '高橋', '{officer,president}'),
  ('00000000-0000-0000-0000-000000000002', 'treas@ex.jp', '佐藤', '{officer,treasurer}'),
  ('00000000-0000-0000-0000-000000000003', 'officer@ex.jp', '伊藤', '{officer}'),
  (null, 'A@ex.jp', '山田', '{}'),
  ('00000000-0000-0000-0000-000000000005', 'b@ex.jp', '田中', '{}');
with f as (insert into public.funds (name, kind, fiscal_year) values ('援助金 2026', 'subsidy', 2026) returning id)
select tst.put('subsidy', id) from f;
with f as (insert into public.funds (name, kind, fiscal_year) values ('部費 2026', 'club_fee', 2026) returning id)
select tst.put('club', id) from f;
select tst.put('cat_equip', id) from public.categories where name = '備品';
select tst.put('cat_travel', id) from public.categories where name = '交通費';
select tst.put('cat_meeting', id) from public.categories where name = '会合費';

\echo '--- ログインと名簿'
:as_a
select tst.ok((select count(*) from public.link_member()) = 1, '大文字小文字が違うメールでも名簿と紐づく');
select tst.ok(public.current_member_id() is not null, '紐づけ後は部員として扱われる');
select tst.ok((select count(*) from public.members) = 1, '部員は名簿の自分の行だけ見える');
select tst.ok((select count(*) from public.list_member_names()) = 5, '部員同士の名前一覧は取れる');
:as_stranger
select tst.ok((select count(*) from public.link_member()) = 0, '名簿にない人は紐づかない');
select tst.err($$select public.submit_request('reimburse', 'x', 100)$$, '%名簿に登録%', '名簿にない人は申請できない');
:as_admin
select tst.ok(public.hook_before_user_created('{"user":{"email":"nobody@ex.jp"}}') ? 'error', '登録フック: 名簿にないメールは拒否');
select tst.ok(public.hook_before_user_created('{"user":{"email":"b@ex.jp"}}') = '{}'::jsonb, '登録フック: 名簿のメールは許可');

\echo '--- 入金と残高'
:as_treasurer
select public.record_income(tst.id('subsidy'), 80000, '前期 援助金');
select public.record_income(tst.id('club'), 120000, '前期 部費');
select tst.ok((select available from public.fund_balances where id = tst.id('subsidy')) = 80000, '援助金の使える残高 80000');
:as_a
select tst.ok((select count(*) from public.fund_balances) = 0, '部員は残高を見られない');
select tst.ok((select count(*) from public.fund_ledger) = 0, '部員は台帳を見られない');
select tst.err($$select public.record_income(tst.id('club'), 100, 'x')$$, '%会計担当か部長%', '部員は入金を記録できない');

\echo '--- 立替精算: 申請→承認→現金→受け取り'
:as_a
select tst.put('r1', public.submit_request('reimburse', '大会の電車代', 1280, 'JR', current_date, tst.id('cat_travel'),
  jsonb_build_object('kind', 'paper', 'amount', 1280, 'file_path', public.current_member_id()::text || '/r1.jpg')));
select tst.err($$insert into public.requests (applicant_id, type, title, amount_requested) values (public.current_member_id(), 'reimburse', 'x', 1)$$,
  '%permission denied%', 'テーブルへの直接書き込みは拒否');
select tst.err($$update public.requests set status = 'approved'$$, '%permission denied%', '状態の直接変更は拒否');
select tst.err($$select public.approve_request(tst.id('r1'), '[]')$$, '%会計担当か部長%', '部員は承認できない');
select tst.err($$select public.submit_request('reimburse', 'x', 100, null, null, null, '{"kind":"paper","file_path":"someone/x.jpg"}')$$,
  '%保存先が不正%', '他人のフォルダの画像は添付できない');
:as_b
select tst.ok((select count(*) from public.requests where id = tst.id('r1')) = 0, '他の部員の申請は見えない');
:as_officer
select tst.ok((select count(*) from public.requests where id = tst.id('r1')) = 1, '幹部は全員の申請が見える');
select tst.err($$select public.approve_request(tst.id('r1'), '[]')$$, '%会計担当か部長%', '会計担当でない幹部は承認できない');
:as_treasurer
select tst.err(format($$select public.approve_request(%L, %L)$$, tst.id('r1'),
  jsonb_build_array(jsonb_build_object('fund_id', tst.id('subsidy'), 'amount', 1000))), '%一致しません%', '割り当ての合計が申請額と違うと承認できない');
select public.approve_request(tst.id('r1'), jsonb_build_array(jsonb_build_object('fund_id', tst.id('subsidy'), 'amount', 1280)));
select tst.ok((select reserved from public.fund_balances where id = tst.id('subsidy')) = 1280, '承認すると援助金に1280円の予約');
select tst.ok((select available from public.fund_balances where id = tst.id('subsidy')) = 78720, '使える残高 = 入金 - 支出 - 予約');
select tst.ok(public.hand_cash(tst.id('r1'), '000000') = 'expired', 'コードが未発行なら渡せない');
:as_a
create temp table c1 as select * from public.issue_handover_code(tst.id('r1'));
select tst.ok((select code from public.issue_handover_code(tst.id('r1'))) = (select code from c1), '期限内なら同じコードが返る');
:as_treasurer
select tst.ok(public.hand_cash(tst.id('r1'), 'xxxxxx') = 'invalid_code', '違うコードでは渡せない');
reset role;
select tst.ok((select attempts from private.handover_codes where request_id = tst.id('r1')) = 1, '失敗した試行回数が記録される');
:as_treasurer
select tst.ok(public.hand_cash(tst.id('r1'), (select code from c1), true) = 'ok', '正しいコードで現金を渡せる');
:as_a
select public.confirm_received(tst.id('r1'));
select tst.ok((select status from public.requests where id = tst.id('r1')) = 'settled', '立替は受け取り確認で精算完了');
:as_treasurer
select tst.ok((select spent from public.fund_balances where id = tst.id('subsidy')) = 1280
          and (select reserved from public.fund_balances where id = tst.id('subsidy')) = 0, '予約が支出に変わる');
select tst.ok((select original_received_at is not null from public.receipts where request_id = tst.id('r1')), '現金渡しの時に原本の受領を記録');

\echo '--- 自己承認の禁止'
:as_treasurer
select tst.put('r_own', public.submit_request('reimburse', '新歓の飲み物', 2160, 'コンビニ', current_date, tst.id('cat_meeting'),
  '{"kind":"paper","amount":2160}'));
select tst.err(format($$select public.approve_request(%L, %L)$$, tst.id('r_own'),
  jsonb_build_array(jsonb_build_object('fund_id', tst.id('club'), 'amount', 2160))), '%自分の申請%', '会計担当は自分の申請を承認できない');
reset role;
select tst.err(format($$update public.requests set approved_by = applicant_id where id = %L$$, tst.id('r_own')),
  '%no_self_approval%', 'CHECK制約でも自己承認を防ぐ');
:as_president
select tst.err(format($$select public.approve_request(%L, %L)$$, tst.id('r_own'),
  jsonb_build_array(jsonb_build_object('fund_id', tst.id('subsidy'), 'amount', 2160))), '%対象外%', '会合費を援助金で出すには理由が必要');
select public.approve_request(tst.id('r_own'), jsonb_build_array(jsonb_build_object('fund_id', tst.id('club'), 'amount', 2160)));
select tst.ok((select approved_by from public.requests where id = tst.id('r_own')) = public.current_member_id(), '部長が代わりに承認できる');

\echo '--- 承認の取り消し・差し戻し・残高不足'
:as_a
select tst.put('r_big', public.submit_request('advance', '3Dプリンタ', 100000, null, null, tst.id('cat_equip')));
select tst.put('r_back', public.submit_request('reimburse', '領収書なし', 500, null, null, tst.id('cat_equip')));
:as_treasurer
select tst.err(format($$select public.approve_request(%L, %L)$$, tst.id('r_big'),
  jsonb_build_array(jsonb_build_object('fund_id', tst.id('subsidy'), 'amount', 100000))), '%残高%足りません%', '残高を超える承認はできない');
select tst.err(format($$select public.approve_request(%L, %L)$$, tst.id('r_back'),
  jsonb_build_array(jsonb_build_object('fund_id', tst.id('club'), 'amount', 500))), '%領収書の添付%', '立替は領収書がないと承認できない');
select tst.err(format($$select public.decide_request(%L, 'returned', '  ')$$, tst.id('r_back')), '%理由%', '差し戻しには理由が必要');
select public.decide_request(tst.id('r_back'), 'returned', '領収書を添付してください');
select public.approve_request(tst.id('r_big'), jsonb_build_array(
  jsonb_build_object('fund_id', tst.id('subsidy'), 'amount', 50000), jsonb_build_object('fund_id', tst.id('club'), 'amount', 50000)));
select public.undo_approval(tst.id('r_big'));
select tst.ok((select status from public.requests where id = tst.id('r_big')) = 'pending', '取り消すと確認待ちに戻る');
select tst.ok((select reserved from public.fund_balances where id = tst.id('subsidy')) = 0, '取り消すと予約が解除される');
:as_a
select public.attach_receipt(tst.id('r_back'), '{"kind":"electronic","amount":500}');
select public.resubmit_request(tst.id('r_back'), '領収書なし', 500);
select tst.ok((select status from public.requests where id = tst.id('r_back')) = 'pending', '差し戻し後に直して再提出できる');
select public.withdraw_request(tst.id('r_big'));
select tst.ok((select status from public.requests where id = tst.id('r_big')) = 'withdrawn', '承認前は取り下げできる');

\echo '--- 補助申請: 分割→現金→領収書→余りを返却して精算'
:as_a
select tst.put('r_adv', public.submit_request('advance', 'Raspberry Pi 5', 12000, null, null, tst.id('cat_equip')));
:as_treasurer
select public.approve_request(tst.id('r_adv'), jsonb_build_array(
  jsonb_build_object('fund_id', tst.id('club'), 'amount', 7000), jsonb_build_object('fund_id', tst.id('subsidy'), 'amount', 5000)));
:as_a
select tst.err(format($$select public.submit_receipt(%L, 10800, '{}')$$, tst.id('r_adv')), '%提出待ちではありません%', '現金を受け取る前は領収書を出せない');
create temp table c2 as select * from public.issue_handover_code(tst.id('r_adv'));
:as_treasurer
select tst.ok(public.hand_cash(tst.id('r_adv'), (select code from c2)) = 'ok', '補助申請の現金を渡す');
:as_a
select public.confirm_received(tst.id('r_adv'));
select tst.ok((select status = 'received' and receipt_due = current_date + 7 from public.requests where id = tst.id('r_adv')),
  '受け取り確認で領収書待ちになり、期限は7日後');
select public.submit_receipt(tst.id('r_adv'), 10800, '{"kind":"paper","amount":10800}');
:as_treasurer
select tst.err(format($$select public.settle_request(%L)$$, tst.id('r_adv')), '%原本%', '紙の原本を受け取るまで完了できない');
select public.settle_request(tst.id('r_adv'), true);
select tst.ok((select returned_amount from public.settlements where request_id = tst.id('r_adv')) = 1200, '余り1200円を返却');
select tst.ok((select sum(amount) from public.fund_ledger where request_id = tst.id('r_adv') and kind = 'spend' and fund_id = tst.id('subsidy')) = 5000,
  '分割時は援助金から先に使った扱い（援助金5000円）');
select tst.ok((select sum(amount) from public.fund_ledger where request_id = tst.id('r_adv') and kind = 'spend' and fund_id = tst.id('club')) = 5800,
  '残りは部費から（5800円）');
select tst.ok((select reserved from public.fund_balances where id = tst.id('club')) = 2160, '精算後に部費の予約は他の承認分（2160円）だけ残る');
select tst.ok((select balance from public.cash_book) = 200000 - 1280 - 12000 + 1200, '金庫の帳簿残高 = 入金 - 渡した額 + 返却');
select tst.ok(public.record_reconciliation(187920) = 0, '月次照合で差額0');
select public.set_school_due(tst.id('r_adv'), current_date + 5);
:as_a
select tst.err(format($$select public.set_school_due(%L, current_date)$$, tst.id('r_adv')), '%会計担当か部長%', '部員は学校への提出期限を変えられない');

\echo '--- 個人間の貸し借り'
:as_a
select tst.err(format($$select public.create_loan(%L, 1500, 'お昼', false)$$, (select id from public.list_member_names() where name = '田中')),
  '%同意%', '幹部に見えることへの同意がないと記録できない');
select tst.put('loan', public.create_loan((select id from public.list_member_names() where name = '田中'), 1500, 'お昼', true));
:as_b
select public.respond_loan(tst.id('loan'), true);
select public.claim_repaid(tst.id('loan'));
:as_a
select public.confirm_repaid(tst.id('loan'));
select tst.ok((select status from public.personal_debts where id = tst.id('loan')) = 'settled', '登録→承認→返済→確認で精算済み');
:as_officer
select tst.ok((select count(*) from public.personal_debts) = 1, '幹部は他人の貸し借りも見られる');
:as_treasurer
select tst.ok((select count(*) from public.personal_debts) = 1, '会計担当も見られる');
reset role;
insert into auth.users values ('00000000-0000-0000-0000-000000000007', 'c@ex.jp');
insert into public.members (user_id, email, name) values ('00000000-0000-0000-0000-000000000007', 'c@ex.jp', '鈴木');
reset role; select tst.login('c@ex.jp'); set role authenticated;
select tst.ok((select count(*) from public.personal_debts) = 0, '関係ない部員には見えない');

\echo '--- 名簿にいない人との貸し借り'
:as_a
select tst.err($$select public.create_external_loan('lend', '  ', 1000, null, true)$$, '%相手の名前%', '外部の相手は名前が必要');
select tst.put('ext_lend', public.create_external_loan('lend', 'OB 佐々木さん', 3000, '機材代', true));
select tst.ok((select status from public.personal_debts where id = tst.id('ext_lend')) = 'approved', '外部への貸しは確認なしで成立');
select tst.put('ext_borrow', public.create_external_loan('borrow', '軽音部 部長', 2000, null, true));
select public.confirm_repaid(tst.id('ext_borrow'));
select tst.ok((select status from public.personal_debts where id = tst.id('ext_borrow')) = 'settled', '外部から借りた分は自分で返済済みにできる');
select public.cancel_external_loan(tst.id('ext_lend'));
select tst.ok((select status from public.personal_debts where id = tst.id('ext_lend')) = 'denied', '外部との記録は本人が取り消せる');
select tst.err(format($$select public.cancel_external_loan(%L)$$, tst.id('loan')), '%取り消せる%', '部員どうしの記録は片方だけで取り消せない');
:as_b
select tst.ok((select count(*) from public.personal_debts where counterparty is not null) = 0, '他の部員には外部との記録も見えない');
reset role;
select tst.err($$insert into public.personal_debts (lender_id, amount, consented_at) select id, 100, now() from public.members limit 1$$, '%one_side_member%', '相手のない記録は作れない');

\echo '--- 記録の訂正・調整'
:as_treasurer
create temp table bal0 as select id, available, income from public.fund_balances;
create temp table cash0 as select balance from public.cash_book;
select public.record_income(tst.id('club'), 3000, 'うち間違い');
select tst.put('wrong_income', null);
create temp table wrong as select max(id) as id from public.fund_ledger where kind = 'income' and note = 'うち間違い';
select tst.err(format($$select public.reverse_income(%s, '  ')$$, (select id from wrong)), '%理由%', '入金の取り消しには理由が必要');
select public.reverse_income((select id from wrong), '金額の打ち間違い');
select tst.ok((select available from public.fund_balances where id = tst.id('club')) = (select available from bal0 where id = tst.id('club')),
  '入金を取り消すと使える残高が元に戻る');
select tst.ok((select income from public.fund_balances where id = tst.id('club')) = (select income from bal0 where id = tst.id('club')),
  '入金の合計からも差し引かれる');
select tst.ok((select balance from public.cash_book) = (select balance from cash0), '金庫の帳簿残高も元に戻る');
select tst.err(format($$select public.reverse_income(%s, '二回目')$$, (select id from wrong)), '%すでに取り消され%', '同じ入金は二回取り消せない');
select tst.err($$select public.reverse_income((select max(id) from public.fund_ledger where kind = 'spend'), 'x')$$, '%取り消せる入金%', '入金以外は取り消せない');
:as_a
select tst.err($$select public.reverse_income(1, 'x')$$, '%会計担当か部長%', '部員は入金を取り消せない');
:as_treasurer
select tst.err(format($$select public.record_adjustment(%L, 'minus', 99999999, '多すぎ')$$, tst.id('subsidy')), '%超えて減らす%', '残高を超える減額の調整はできない');
select public.record_adjustment(tst.id('subsidy'), 'minus', 20, '端数の調整');
select tst.ok((select available from public.fund_balances where id = tst.id('subsidy')) = (select available from bal0 where id = tst.id('subsidy')) - 20,
  '調整で残高を減らせる');
select tst.ok((select adjusted from public.fund_balances where id = tst.id('subsidy')) = -20, '調整の合計が見える');
select tst.ok((select reason from public.fund_ledger where kind = 'adjust_minus' order by id desc limit 1) = '端数の調整', '調整の理由が台帳に残る');

\echo '--- 承認・現金渡しの取り消し'
select tst.err(format($$select public.cancel_approval(%L, '確認')$$, tst.id('r_own')), '%自分の申請%', '会計担当は自分の申請の承認を取り消せない');
:as_president
select public.cancel_approval(tst.id('r_own'), '金額を確認したい');
select tst.ok((select status = 'returned' and decision_reason = '金額を確認したい' from public.requests where id = tst.id('r_own')),
  '承認を取り消すと理由つきで差し戻しになる');
select tst.ok((select reserved from public.fund_balances where id = tst.id('club')) = 0, '承認を取り消すと予約が解除される');
:as_a
select tst.put('r_c', public.submit_request('reimburse', 'USBハブ', 700, 'Amazon', current_date, tst.id('cat_equip'), '{"kind":"electronic","amount":700}'));
:as_treasurer
select public.approve_request(tst.id('r_c'), jsonb_build_array(jsonb_build_object('fund_id', tst.id('club'), 'amount', 700)));
create temp table cash1 as select balance from public.cash_book;
:as_a
create temp table c3 as select * from public.issue_handover_code(tst.id('r_c'));
select tst.err(format($$select public.cancel_handover(%L, 'x')$$, tst.id('r_c')), '%会計担当か部長%', '（準備）部員は取り消せない');
:as_treasurer
select tst.ok(public.hand_cash(tst.id('r_c'), (select code from c3)) = 'ok', '現金を渡す');
select tst.err(format($$select public.cancel_handover(%L, ' ')$$, tst.id('r_c')), '%理由%', '現金渡しの取り消しには理由が必要');
select public.cancel_handover(tst.id('r_c'), '別の人に渡してしまった');
select tst.ok((select status from public.requests where id = tst.id('r_c')) = 'approved', '取り消すと現金渡し待ちに戻る');
select tst.ok((select balance from public.cash_book) = (select balance from cash1), '金庫の帳簿残高も元に戻る');
:as_a
create temp table c4 as select * from public.issue_handover_code(tst.id('r_c'));
:as_treasurer
select tst.ok(public.hand_cash(tst.id('r_c'), (select code from c4)) = 'ok', '取り消し後にもう一度渡せる');
:as_a
select public.confirm_received(tst.id('r_c'));
:as_treasurer
select tst.err(format($$select public.cancel_handover(%L, '遅い')$$, tst.id('r_c')), '%受け取りを確認する前%', '受け取り確認の後は取り消せない');
select tst.ok((select count(*) from public.cash_payouts where request_id = tst.id('r_c') and cancelled_at is not null) = 1, '取り消した現金渡しは記録に残る');

\echo '--- 年度の繰越'
with f as (insert into public.funds (name, kind, fiscal_year) values ('部費 2027', 'club_fee', 2027) returning id)
select tst.put('club27', id) from f;
create temp table before_carry as select available from public.fund_balances where id = tst.id('club');
select tst.err(format($$select public.carry_over(%L, %L, %s)$$, tst.id('club'), tst.id('club27'), (select available + 1 from before_carry)),
  '%超えています%', '残高を超えて繰り越せない');
select public.carry_over(tst.id('club'), tst.id('club27'), (select available from before_carry), '2026年度の繰越', true);
select tst.ok((select available from public.fund_balances where id = tst.id('club')) = 0, '繰り越すと元の資金は0円');
select tst.ok((select available from public.fund_balances where id = tst.id('club27')) = (select available from before_carry), '新しい資金に同じ額が入る');
select tst.ok(not (select active from public.funds where id = tst.id('club')), '元の資金を使わなくできる');
:as_a
select tst.err(format($$select public.carry_over(%L, %L, 1)$$, tst.id('club27'), tst.id('club')), '%会計担当か部長%', '部員は繰り越せない');

\echo '--- 集金（打ち上げの参加費・人ごとの金額）'
reset role;
select tst.put('m_a', (select id from public.members where email = 'A@ex.jp'));
select tst.put('m_b', (select id from public.members where email = 'b@ex.jp'));
select tst.put('m_c', (select id from public.members where email = 'c@ex.jp'));
create function tst.entry(p_col uuid, p_member uuid) returns uuid language sql as $$
  select id from public.collection_members where collection_id = p_col and member_id = p_member $$;
create function tst.guest(p_col uuid, p_name text) returns uuid language sql as $$
  select id from public.collection_members where collection_id = p_col and guest_name = p_name $$;
grant execute on all functions in schema tst to authenticated;
:as_a
select tst.err(format($$select public.create_collection('x', 100, null, null, %L)$$, jsonb_build_array(jsonb_build_object('member_id', tst.id('m_a'), 'amount', 100))), '%幹部%', '部員は集金を作れない');
:as_officer
select tst.err($$select public.create_collection('空', 100, null, null, '[]')$$, '%対象の人%', '対象が空の集金は作れない');
select tst.put('col', public.create_collection('打ち上げ', 3000, current_date + 7, '駅前の店', jsonb_build_array(
  jsonb_build_object('member_id', tst.id('m_a'), 'amount', 2000, 'category', '1回生'),
  jsonb_build_object('member_id', tst.id('m_b'), 'amount', 3000),
  jsonb_build_object('member_id', tst.id('m_b'), 'amount', 9999),
  jsonb_build_object('guest_name', 'OB 佐々木', 'amount', 4000, 'category', 'OB')),
  true, '{"grades": {"1回生": 2000}, "guest": 4000}'));
select tst.ok((select count(*) from public.collection_members where collection_id = tst.id('col')) = 3, '同じ部員は二重に入らない／OBは名前だけで加えられる');
select tst.ok((select amount from public.collection_members where id = tst.entry(tst.id('col'), tst.id('m_a'))) = 2000, '1回生は区分の金額（2000円）');
select tst.ok((select amount from public.collection_members where id = tst.guest(tst.id('col'), 'OB 佐々木')) = 4000, 'OBは4000円');
:as_a
select tst.ok((select count(*) from public.collections) = 1, '部員は自分が対象の集金を見られる');
select tst.ok((select count(*) from public.collection_members) = 1, '部員はほかの人の支払い状況を見られない');
select tst.ok((select amount from public.collection_members) = 2000, '部員には自分の金額が見える');
select public.report_collection_paid(tst.id('col'), 'cash');
select tst.err(format($$select public.report_collection_paid(%L, 'cash')$$, tst.id('col')), '%報告済み%', '二重に報告できない');
select tst.err(format($$select public.confirm_collection_paid(%L)$$, tst.entry(tst.id('col'), tst.id('m_a'))), '%幹部%', '部員は自分で受け取り済みにできない');
reset role; select tst.login('c@ex.jp'); set role authenticated;
select tst.ok((select count(*) from public.collections) = 0, '対象でない部員には集金が見えない');
select tst.err(format($$select public.report_collection_paid(%L, 'cash')$$, tst.id('col')), '%対象になっていない%', '対象でない部員は報告できない');
:as_b
select public.report_collection_paid(tst.id('col'), 'transfer');
:as_officer
create temp table colcash as select balance from public.cash_book;
select public.confirm_collection_paid(tst.entry(tst.id('col'), tst.id('m_a')));
select tst.ok((select balance from public.cash_book) = (select balance from colcash) + 2000, '現金で受け取ると、その人の金額が金庫の帳簿に入る');
select public.confirm_collection_paid(tst.entry(tst.id('col'), tst.id('m_b')));
select tst.ok((select balance from public.cash_book) = (select balance from colcash) + 2000, '送金で受け取った分は金庫に入れない');
select tst.err(format($$select public.set_collection_amount(%L, 100)$$, tst.entry(tst.id('col'), tst.id('m_a'))), '%受け取り済み%', '受け取り済みの人の金額は変えられない');
select public.set_collection_amount(tst.guest(tst.id('col'), 'OB 佐々木'), 5000, 'OB（幹事補助）');
select tst.ok((select amount = 5000 and category = 'OB（幹事補助）' from public.collection_members where id = tst.guest(tst.id('col'), 'OB 佐々木')), '個別に金額と区分を変えられる');
select public.confirm_collection_paid(tst.guest(tst.id('col'), 'OB 佐々木'), true, 'cash');
select tst.ok((select balance from public.cash_book) = (select balance from colcash) + 7000, 'OBの現金も金庫に入る');
select public.confirm_collection_paid(tst.entry(tst.id('col'), tst.id('m_a')), false);
select tst.ok((select balance from public.cash_book) = (select balance from colcash) + 5000, '受け取りを取り消すと金庫からも戻す');
select public.confirm_collection_paid(tst.entry(tst.id('col'), tst.id('m_a')), true, 'cash');
select tst.ok(public.add_collection_entries(tst.id('col'), jsonb_build_array(
  jsonb_build_object('member_id', tst.id('m_c'), 'amount', 3000), jsonb_build_object('member_id', tst.id('m_a'), 'amount', 1))) = 1, '対象をあとから追加できる（重複は無視）');
select public.set_collection_exempt(tst.entry(tst.id('col'), tst.id('m_c')), true, '不参加');
select tst.err(format($$select public.set_collection_exempt(%L, true)$$, tst.entry(tst.id('col'), tst.id('m_a'))), '%受け取り済み%', '受け取り済みの人は免除にできない');
select public.add_collection_entries(tst.id('col'), '[{"guest_name": "まちがい", "amount": 100}]');
select public.remove_collection_entry(tst.guest(tst.id('col'), 'まちがい'));
select tst.ok(tst.guest(tst.id('col'), 'まちがい') is null, '間違えて加えた人を外せる');
select tst.err(format($$select public.remove_collection_entry(%L)$$, tst.entry(tst.id('col'), tst.id('m_a'))), '%受け取り済み%', '受け取り済みの人は外せない');
select public.record_collection_spend(tst.id('col'), 6000, '居酒屋の支払い');
select tst.ok((select balance from public.cash_book) = (select balance from colcash) + 7000 - 6000, 'お店への支払いを金庫から出す');
:as_a
select tst.ok((select count(*) from public.collection_spends) = 0, '部員には支払いの記録は見えない');
:as_officer
select public.close_collection(tst.id('col'));
select tst.err(format($$select public.record_collection_spend(%L, 100, 'x')$$, tst.id('col')), '%締められて%', '締めた集金には記録できない');
select public.close_collection(tst.id('col'), false);
select tst.ok((select closed_at is null from public.collections where id = tst.id('col')), '締めを解除できる');

\echo '--- 集金の出欠'
:as_officer
select tst.put('rsvp', public.create_collection('合宿', 5000, null, null, jsonb_build_array(
  jsonb_build_object('member_id', tst.id('m_a'), 'amount', 5000), jsonb_build_object('member_id', tst.id('m_b'), 'amount', 5000)), true, '{}', true));
select tst.ok((select rsvp from public.collections where id = tst.id('rsvp')), '出欠を取る集金を作れる');
:as_a
select public.respond_collection(tst.id('rsvp'), false);
select tst.ok((select status = 'exempt' and attending = false from public.collection_members where collection_id = tst.id('rsvp')), '不参加と答えると自動で免除');
select public.respond_collection(tst.id('rsvp'), true);
select tst.ok((select status = 'unpaid' and attending from public.collection_members where collection_id = tst.id('rsvp')), '参加に変えると支払い対象に戻る');
select public.report_collection_paid(tst.id('rsvp'), 'cash');
select tst.err(format($$select public.respond_collection(%L, false)$$, tst.id('rsvp')), '%幹部に連絡%', '払ったあとは自分で不参加にできない');
reset role; select tst.login('c@ex.jp'); set role authenticated;
select tst.err(format($$select public.respond_collection(%L, true)$$, tst.id('rsvp')), '%対象になっていません%', '対象でない部員は答えられない');
:as_officer
select public.set_collection_exempt(tst.entry(tst.id('rsvp'), tst.id('m_b')), true, '幹部が免除');
:as_b
select public.respond_collection(tst.id('rsvp'), true);
select tst.ok((select status from public.collection_members where collection_id = tst.id('rsvp')) = 'exempt', '幹部が決めた免除は本人の回答で外れない');

\echo '--- 部員の状態と部費'
reset role;
update public.members set status = '引退' where email = 'c@ex.jp';
select tst.ok((select active from public.members where email = 'c@ex.jp'), '引退（OB）でもログインはできる');
update public.members set status = '退部' where email = 'c@ex.jp';
select tst.ok(not (select active from public.members where email = 'c@ex.jp'), '退部にするとログインできなくなる');
update public.members set active = true where email = 'c@ex.jp';
select tst.ok((select status from public.members where email = 'c@ex.jp') = '現役', 'ログインを戻すと現役に戻る');
update public.members set status = '引退' where email = 'c@ex.jp';
:as_a
select tst.err(format($$select public.create_club_fee(%L, 1000, null)$$, tst.id('club27')), '%会計担当か部長%', '部員は部費の集金を作れない');
:as_treasurer
select tst.put('fee', public.create_club_fee(tst.id('club27'), 1000, null));
select tst.ok((select count(*) from public.collection_members where collection_id = tst.id('fee'))
  = (select count(*) from public.members where status = '現役'), '部費は現役の全員が対象');
select tst.ok(not exists (select 1 from public.collection_members cm join public.members m on m.id = cm.member_id
  where cm.collection_id = tst.id('fee') and m.status <> '現役'), '引退（OB）は部費の対象外');
select tst.err(format($$select public.create_club_fee(%L, 1000, null)$$, tst.id('club27')), '%すでにあります%', '同じ資金の部費を二重に作れない');
create temp table fee_before as select available from public.fund_balances where id = tst.id('club27');
select public.confirm_collection_paid((select cm.id from public.collection_members cm join public.members m on m.id = cm.member_id
  where cm.collection_id = tst.id('fee') and m.name = '田中'), true, 'cash');
select tst.ok((select available from public.fund_balances where id = tst.id('club27')) = (select available + 1000 from fee_before), '部費を受け取ると部費の残高に入る');
select public.confirm_collection_paid((select cm.id from public.collection_members cm join public.members m on m.id = cm.member_id
  where cm.collection_id = tst.id('fee') and m.name = '田中'), false);
select tst.ok((select available from public.fund_balances where id = tst.id('club27')) = (select available from fee_before), '受け取りを取り消すと残高も戻る');

\echo '--- 寄付・謝礼の受け取り報告'
:as_b
select tst.err($$select public.report_income('寄付', ' ', 5000, current_date, null)$$, '%名前%', 'くれた人の名前が必要');
select tst.put('gift', public.report_income('寄付', 'OB会', 5000, current_date, '機材のため'));
select tst.err(format($$select public.accept_income_report(%L, %L)$$, tst.id('gift'), tst.id('club27')), '%会計担当か部長%', '部員は自分で受け付けられない');
:as_a
select tst.ok((select count(*) from public.income_reports) = 0, '他の部員の報告は見えない');
:as_treasurer
create temp table cash_before as select balance from public.cash_book;
select public.accept_income_report(tst.id('gift'), tst.id('club27'));
select tst.ok((select available from public.fund_balances where id = tst.id('club27')) = (select available + 5000 from fee_before), '受け付けると資金に入金');
select tst.ok((select balance from public.cash_book) = (select balance + 5000 from cash_before), '現金なら金庫にも入る');
select tst.err(format($$select public.accept_income_report(%L, %L)$$, tst.id('gift'), tst.id('club27')), '%受け付け待ち%', '二重に受け付けられない');
:as_b
select tst.put('gift2', public.report_income('謝礼', '〇〇高校', 3000, current_date, '出前授業', 'transfer'));
:as_treasurer
select tst.err(format($$select public.reject_income_report(%L, '')$$, tst.id('gift2')), '%理由%', '差し戻しには理由が必要');
select public.reject_income_report(tst.id('gift2'), '部ではなく個人への謝礼のため');
select tst.ok((select status from public.income_reports where id = tst.id('gift2')) = 'rejected', '報告を差し戻せる');

\echo '--- スプレッドシートとの同期'
:as_treasurer
select tst.err($$select public.issue_sheet_token()$$, '%部長%', '鍵は部長だけが発行できる');
:as_president
create temp table tok as select public.issue_sheet_token() as t;
reset role;
grant usage on schema tst to anon; grant execute on all functions in schema tst to anon; grant select on tok to anon;
reset role; set role anon;
select tst.err($$select public.sheet_sync('wrong', '[]')$$, '%鍵が正しくありません%', '違う鍵では同期できない');
create temp table r1 as select public.sheet_sync((select t from tok), jsonb_build_array(
  jsonb_build_object('student_id', '26e0001', 'name', '新入 太郎', 'status', '現役', 'titles', '[]'::jsonb, 'edited_at', now()),
  jsonb_build_object('student_id', '21J0002', 'name', '先輩  花子', 'status', '引退', 'titles', '["渉外"]'::jsonb, 'edited_at', now()),
  jsonb_build_object('student_id', 'abc', 'name', 'だめ')), 'ex.jp') as r;
reset role;
select tst.ok((select (r->>'added')::int = 2 and (r->>'skipped')::int = 1 from r1), 'シートの新しい部員を追加、学籍番号がない行は読み飛ばす');
select tst.ok((select email = '26e0001@ex.jp' and grade is not null and active from public.members where student_id = '26E0001'), '学籍番号からメール・回生を作る');
select tst.ok((select status = '引退' and titles = '{渉外}' and name = '先輩 花子' from public.members where student_id = '21J0002'), '状態・役職・名前がシートから入る');
select tst.ok(exists (select 1 from public.collection_members cm join public.members m on m.id = cm.member_id
  where cm.collection_id = tst.id('fee') and m.student_id = '26E0001'), '新しい現役部員は部費の対象に自動で入る');
:as_president
update public.members set status = '退部' where student_id = '26E0001';
reset role; set role anon;
create temp table r2 as select public.sheet_sync((select t from tok), jsonb_build_array(
  jsonb_build_object('student_id', '26E0001', 'name', '新入 太郎', 'status', '現役', 'edited_at', now() - interval '1 day')), 'ex.jp') as r;
reset role;
select tst.ok((select status from public.members where student_id = '26E0001') = '退部', 'アプリの方が新しければアプリの状態を残す');
select tst.ok((select m->>'status' = '退部' from r2, jsonb_array_elements(r->'members') m where m->>'student_id' = '26E0001'), 'アプリの状態がシートに返る');
select tst.ok((select m->>'fee' is not null from r2, jsonb_array_elements(r->'members') m where m->>'student_id' = '21J0002') is not true, 'OBには部費の欄がない');
set role anon;
create temp table r3 as select public.sheet_sync((select t from tok), jsonb_build_array(
  jsonb_build_object('student_id', '26E0001', 'name', '新入 太郎', 'status', '現役', 'edited_at', now() + interval '1 minute')), 'ex.jp') as r;
reset role;
select tst.ok((select status from public.members where student_id = '26E0001') = '現役', 'シートの方が新しければシートの状態を採用');
set role anon;
create temp table r4 as select public.sheet_sync((select t from tok), jsonb_build_array(
  jsonb_build_object('student_id', '99E9999', 'name', '顧問 先生', 'status', '現役', 'titles', '["顧問"]'::jsonb, 'edited_at', now())), 'ex.jp') as r;
reset role;
select tst.ok((select (r->>'skipped')::int = 1 from r4) and not exists (select 1 from public.members where student_id = '99E9999'), '顧問・副顧問の行は部員として入れない');
set role anon;
create temp table r5 as select public.sheet_sync((select t from tok), jsonb_build_array(
  jsonb_build_object('student_id', '22J0005', 'name', '辞めた 人', 'status', '退部', 'edited_at', now())), 'ex.jp') as r;
reset role;
select tst.ok(not exists (select 1 from public.members where student_id = '22J0005'), 'アプリにいない退部者は取り込まない');
reset role;
update public.members set grade = '9年' where student_id = '26E0001';
:as_treasurer
select tst.err($$select public.recompute_grades()$$, '%部長%', '回生の付け直しは部長だけ');
:as_president
select tst.ok(public.recompute_grades() >= 1, '学籍番号から回生を付け直せる');
reset role;
select tst.ok((select grade from public.members where student_id = '26E0001') = private.grade_from_sid('26E0001'), '付け直した回生が学籍番号と合う');
set role anon;
select tst.err($$select count(*) from public.members$$, '%permission denied%', '鍵があってもテーブルは直接読めない');
reset role;

\echo '--- 名簿の管理と履歴'
:as_treasurer
update public.members set roles = '{officer,treasurer,president}' where email = 'treas@ex.jp';
:as_admin
select tst.ok((select roles from public.members where email = 'treas@ex.jp') = '{officer,treasurer}', '会計担当は自分のロールを変えられない');
:as_president
update public.members set roles = '{officer}' where email = 'b@ex.jp';
:as_admin
select tst.ok((select roles from public.members where email = 'b@ex.jp') = '{officer}', '部長はロールを変更できる');
select tst.err($$update public.fund_ledger set amount = 1$$, '%追記のみ%', '台帳は管理者でも書き換えられない');
select tst.err($$delete from public.audit_log$$, '%追記のみ%', '操作履歴は消せない');
select tst.ok((select count(*) from public.audit_log where table_name = 'requests') > 10, '申請の変更が履歴に残る');
select tst.ok((select count(*) from public.audit_log where table_name = 'members' and action = 'UPDATE' and actor_id is not null) >= 1,
  '名簿の変更者が履歴に残る');
\echo 'ALL TESTS PASSED'
