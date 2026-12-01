-- 年度の切り替えと、退部者の情報を持たないための変更

-- 同期：アプリにいない退部者は取り込まない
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
    -- 顧問・副顧問は部員ではない（ログインも部費もない）ので、名簿はシートだけで管理する
    if v_titles && array['顧問', '副顧問'] then v_skipped := v_skipped + 1; continue; end if;
    v_at := coalesce(nullif(e ->> 'edited_at', '')::timestamptz, 'epoch'::timestamptz);

    select * into m from public.members
     where upper(student_id) = v_sid or lower(email) = lower(v_sid) || '@' || p_domain
     order by (upper(student_id) = v_sid) desc nulls last limit 1 for update;
    if not found then
      -- 退部した人は、アプリにいなければ取り込まない（個人情報を必要以上に持たない）
      if v_status = '退部' then v_skipped := v_skipped + 1; continue; end if;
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

-- 年度の切り替え：学籍番号から回生を付け直す（部長のみ）。付け直した人数を返す
create or replace function public.recompute_grades() returns integer
language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  perform private.me();
  perform private.require(public.has_role('president'), '部長だけが操作できます');
  update public.members m
     set grade = private.grade_from_sid(m.student_id)
   where m.student_id is not null and m.status <> '退部'
     and private.grade_from_sid(m.student_id) is not null
     and m.grade is distinct from private.grade_from_sid(m.student_id);
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.recompute_grades() from public, anon;
grant execute on function public.recompute_grades() to authenticated;
