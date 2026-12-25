-- 자료가 있는 회사도 지워지게 — 운영자 콘솔(/ops)의 회사 삭제가 예약 또는 린넨 반납 기록이 있으면 23503 으로 실패했다.
--
-- 1. ops_stats_mark_range: 회사를 지우면 예약이 함께 지워지고, 그 트리거가 이미 없는 회사로 ops_stats_months 줄을 넣으려 했다.
--    → 회사가 남아 있을 때만 표시한다. 평소 예약 추가 · 수정 · 삭제의 표시는 그대로.
-- 2. ops_delete_empty_organization: linen_items 의 보호(ON DELETE RESTRICT)가 반납 상세 줄이 지워지기 전에 검사돼 막았다.
--    → 같은 거래에서 반납 기록을 먼저 지운다. 쓰고 있는 린넨 품목만 지우는 것은 전처럼 막힌다.
-- 3. 자료가 많으면 8초(authenticated statement_timeout)를 넘겨 57014 로 실패했다 — 예약 · 메시지 · 대화 한 줄을 지울 때마다 색인 없는
--    자식 표를 처음부터 끝까지 훑어서다. → 빠진 색인 8개, 이 함수만 제한 120초(PostgREST 가 함수의 statement_timeout 을 거래에 올려 준다).
--    운영 규모(예약 2.3만 · 메시지 13.7만) 로컬 측정: 색인 뒤 약 5초.
--
-- 본문은 최신 정의에서 시작했다: ops_stats_mark_range = 202610080002, ops_delete_empty_organization = 202701150101. 바뀐 곳만 다르다.
-- 앱과 순서가 상관없다(부르는 모양 · 반환값 그대로). 여러 번 돌려도 결과가 같다.
-- 되돌리기: 두 함수를 위에 적은 파일의 본문으로 되돌린다(alter function … reset statement_timeout 도). 색인은 남겨 두어도 된다.

begin;

set local lock_timeout = '5s';

create or replace function public.ops_stats_mark_range(p_org uuid, p_check_in date, p_check_out date)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.ops_stats_months (organization_id, month, dirty, dirty_at)
  select p_org, gs::date, true, now()
    from generate_series(
      date_trunc('month', p_check_in),
      date_trunc('month', greatest(p_check_out - 1, p_check_in)),
      interval '1 month'
    ) as gs
   where p_org is not null and p_check_in is not null and p_check_out is not null
     -- 회사를 지우는 중(CASCADE)이면 부모 줄이 이미 없다.
     and exists (select 1 from public.organizations o where o.id = p_org)
  on conflict (organization_id, month) do update set dirty = true, dirty_at = now();
$$;

create or replace function public.ops_delete_empty_organization(p_org uuid)
returns text
language plpgsql
security definer
set search_path = ''
set statement_timeout = '120s'
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_actor_id uuid;
  v_actor_name text;
  v_name text;
  v_slug text;
begin
  if not public.is_platform_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select o.name, o.slug into v_name, v_slug from public.organizations o where o.id = p_org for update;
  if not found then
    return 'not_found';
  end if;
  if exists (select 1 from public.memberships m where m.organization_id = p_org) then
    return 'org_not_empty';
  end if;
  select p.id, p.name into v_actor_id, v_actor_name from public.profiles p where p.id = v_actor;
  -- 린넨 품목은 반납 상세 줄이 가리키는 동안 지워지지 않는다(RESTRICT) — 반납 기록을 먼저 지운다.
  delete from public.linen_return_records l where l.organization_id = p_org;
  delete from public.organizations o where o.id = p_org;
  insert into public.platform_admin_events (action, actor_id, actor_name, organization_id, organization_name, organization_slug)
  values ('organization_delete', v_actor_id, v_actor_name, p_org, v_name, v_slug);
  return 'deleted';
end;
$function$;

-- 빈 값이 많은 칸은 값이 있는 줄만 담는다.
create index if not exists tasks_reservation_id_idx on public.tasks (reservation_id) where reservation_id is not null;
create index if not exists external_reviews_reservation_id_idx on public.external_reviews (reservation_id) where reservation_id is not null;
create index if not exists maintenance_reports_reservation_id_idx on public.maintenance_reports (reservation_id) where reservation_id is not null;
create index if not exists lost_items_reservation_id_idx on public.lost_items (reservation_id) where reservation_id is not null;
create index if not exists customer_complaints_reservation_id_idx on public.customer_complaints (reservation_id) where reservation_id is not null;
create index if not exists guest_reply_pairs_reply_message_id_idx on public.guest_reply_pairs (reply_message_id) where reply_message_id is not null;
create index if not exists guest_reply_assist_events_message_id_idx on public.guest_reply_assist_events (message_id) where message_id is not null;
create index if not exists guest_reply_assist_events_conversation_id_idx on public.guest_reply_assist_events (conversation_id);

commit;
