-- 손님 메시지 내용 검색에서 링크 빼기 (2026-12-29) — docs/product/47-guest-messaging.md §5-10 · docs/engineering/04-data-model.md
--
-- 문제: 메시지 본문에 긴 링크(예약 확인 · 지도 · 체크인 안내 주소, 수백 글자)가 많다. 본문 trigram 색인
--   `guest_messages_body_trgm_idx`(202611180001)가 링크 글자까지 모두 trigram 으로 쪼개 담아 색인이 부풀었고, 메시지 저장(웹훅 ·
--   답장)과 내용 검색이 57014(statement timeout)로 끊겼다.
--
-- 이 파일:
--   1) 링크 뺀 글 함수 `guest_message_search_text(body)` — http:// · https:// 로 시작하는 주소를 공백 하나로 바꾼다(대소문자 무시).
--      주소 글자는 ASCII URL 글자만(A–Z a–z 0–9 - . _ ~ : / ? # @ ! $ & * + , ; = %) — 주소 바로 뒤에 붙은 한글 · 일본어 · 괄호 · 따옴표는 남는다.
--      immutable · strict · parallel safe · search_path '' · 표를 읽지 않는다. body 칸은 그대로다(미리보기 · 화면은 원문).
--      **주의: 이 정규식을 나중에 바꾸면(create or replace) 이미 만든 색인 · 식 통계는 옛 결과 그대로 남는다** — 바꾼 뒤 반드시
--      `reindex index concurrently public.guest_messages_search_text_trgm_idx;` 와 `analyze public.guest_messages;` 를 돌린다.
--      안 하면 검색이 조용히 틀린 결과를 낸다(immutable 이라 Postgres 가 다시 계산하지 않는다).
--   2) 새 색인 `guest_messages_search_text_trgm_idx` — gin (guest_message_search_text(body) gin_trgm_ops), 부분 조건은 예전과 같은
--      direction in ('guest', 'host'), fastupdate = off 도 예전과 같다(202612070301). 같은 식의 확장 통계 `guest_messages_search_text_stats`(플래너 줄 수 어림용 — 아래 2-1).
--   3) 검색 함수 `guest_conversation_search` — 202611200002 와 같은 이름 · 같은 인자 · 같은 돌려주는 열 · 같은 순서. 바뀐 것은 내용 검색
--      조건 두 줄뿐: `m.body ilike $2` → `guest_message_search_text(m.body) ilike $2`, 코드 가리기(`p_code_mask`)도 같은 링크 뺀 글에서.
--      **색인과 검색은 글자까지 같은 식**이어야 색인을 쓴다(테스트 guest-message-search-no-links). 맞은 말 미리보기는 원문 body.
--      2글자 검색어의 90일 제한(앱이 `p_body_since` 로 넘김) · 권한 · 조직 범위 · security invoker 는 그대로.
--   4) 옛 본문 색인 `guest_messages_body_trgm_idx` 를 지운다.
--
-- 바뀌는 결과: **링크 안에만 있는 글자로는 메시지 내용이 더 이상 맞지 않는다**(예: 「airbnb.com」 · 「maps.google」 · 주소 경로 낱말).
--   링크 밖 본문 · 이름 · 예약번호 · 건물 · 방 · 전화 · 이메일 검색은 같다.
--
-- 권한: 새 함수는 PUBLIC 실행을 거두고 service_role 에만 준다. 색인 식은 줄을 넣는 · 고치는 사람 권한으로 계산되는데
--   guest_messages 쓰기는 service_role(웹훅 · 서버 액션)만 한다(authenticated 는 select 만 — 202611120002). 읽기 · 실시간 구독은 식을 계산하지 않는다.
--
-- 운영 적용: **이 파일을 통째로 돌리지 않는다** — `create index` 가 표를 쓰기 잠금(SHARE)해 그동안 웹훅 저장이 멈춘다.
--   운영은 단계별 런북(색인 concurrently → 함수 바꾸기 → 옛 색인 concurrently 지우기)으로 하고, 이 파일은 로컬 · 새 환경용이다.
--   표를 다시 쓰지 않는다(칸 추가 없음).
--
-- 멱등: create or replace · if not exists · drop … if exists · revoke/grant — 다시 돌려도 안전하다.
--
-- 되돌리기(순서대로):
--   1) create index concurrently if not exists guest_messages_body_trgm_idx on public.guest_messages using gin (body extensions.gin_trgm_ops) with (fastupdate = off) where direction in ('guest', 'host');
--   2) 202611200002_guest_name_search.sql 의 `create or replace function public.guest_conversation_search(…)` 부분 + 그 아래 revoke/grant 두 줄을 다시 돌린다.
--   3) drop index concurrently if exists public.guest_messages_search_text_trgm_idx;
--      drop statistics if exists public.guest_messages_search_text_stats;
--   4) drop function if exists public.guest_message_search_text(text);

set lock_timeout = '3s';

-- 1) 링크 뺀 글 — 색인 식과 검색 조건이 함께 쓴다.
create or replace function public.guest_message_search_text(p_body text)
returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $fn$
  select pg_catalog.regexp_replace(p_body, 'https?://[A-Za-z0-9._~:/?#@!$&*+,;=%-]+', ' ', 'gi')
$fn$;

revoke all on function public.guest_message_search_text(text) from public, anon, authenticated;
grant execute on function public.guest_message_search_text(text) to service_role;

-- 2) 새 색인 — 검색 함수 v_body_hit 의 식 · 부분 조건과 같다.
--    fastupdate = off — 옛 색인과 같다(202612070301: GIN 대기 목록을 몰아 합치는 한 건이 8초 한도에 걸려 메시지 저장이 가끔 실패했다).
create index if not exists guest_messages_search_text_trgm_idx
  on public.guest_messages using gin (public.guest_message_search_text(body) extensions.gin_trgm_ops)
  with (fastupdate = off)
  where direction in ('guest', 'host');

-- 2-1) 식 통계 — 플래너는 **부분 색인의 통계는 쓰지 않는다**(selfuncs examine_variable). 이것이 없으면 식 ilike 의 줄 수를 기본값(수십 줄)으로
--      잘못 어림해, 흔한 낱말(맞는 메시지 수만 줄)에서도 trigram 색인으로 다 훑고 줄마다 링크 빼기를 다시 계산한다(로컬 14만 줄: 7ms → 1.7초).
--      표 전체에 대한 식 통계를 두면 예전처럼 「최근 대화마다 메시지 색인」 길을 고른다(11ms). 표 잠금은 짧다(ShareUpdateExclusive).
create statistics if not exists public.guest_messages_search_text_stats
  on (public.guest_message_search_text(body)) from public.guest_messages;

-- 3) 검색 함수 — 202611200002 와 같고 내용 검색 조건만 링크 뺀 글로.
create or replace function public.guest_conversation_search(
  p_organization_id uuid,
  -- 검색어 전체를 `%…%` 로 감싼 ilike 패턴(\ · % · _ 는 앱이 \ 로 막아 보낸다). 이름 단어도 여기서 꺼낸다.
  p_like text,
  -- 예전 앱이 보내는 이름 조각 — `p_like` 가 없을 때만 이름 단어로 쓴다.
  p_name_fragments text[] default '{}',
  p_reference text default null,
  p_phone_pattern text default null,
  p_email text default null,
  p_place_names text[] default '{}',
  p_body boolean default false,
  p_body_since timestamptz default null,
  p_code_mask text default null,
  p_status text default 'all',
  p_building text default null,
  p_channel text default 'all',
  p_now timestamptz default now(),
  p_limit integer default 80
)
returns table (
  conversation_id uuid,
  last_message_at timestamptz,
  guest_name text,
  reservation_guest_name text,
  name_hit boolean,
  reference_hit boolean,
  place_hit boolean,
  phone text,
  mobile text,
  email_hit boolean,
  body_message_id uuid,
  body_direction text,
  body text
)
language plpgsql
stable
security invoker
set search_path = ''
as $fn$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 80), 1), 200);
  -- B 단계에서 먼저 볼 최근 대화 수(202611200001 과 같다).
  v_recent constant integer := 400;
  v_query text;
  v_patterns text[];
  -- 붙인 검색어 — like 조각(막음 처리 · % … %)과 날것(글자 거름용).
  v_compact_like text;
  v_compact text;
  v_name_cond text;
  v_name_ids uuid[] := '{}';
  v_rest_ids uuid[] := '{}';
  v_need integer;
  v_seen integer := 0;
  v_ids uuid[];
  -- 대화 필터(상태 · 건물 · 채널) — 202611200001 과 같다. 별칭 c.
  v_filter constant text := $f$
    c.organization_id = $1
    and (
      $11 = 'all'
      or ($11 = 'done' and c.status = 'done')
      or ($11 = 'snoozed' and c.status = 'snoozed' and c.snooze_until > $14)
      or ($11 = 'awaiting' and (c.status = 'awaiting' or (c.status = 'snoozed' and (c.snooze_until is null or c.snooze_until <= $14))))
    )
    and ($12 is null or c.property_name = $12)
    and (
      $13 = 'all'
      or ($13 in ('airbnb', 'booking', 'direct') and c.channel = $13)
      or ($13 = 'other' and (c.channel is null or c.channel not in ('airbnb', 'booking', 'direct')))
    )
  $f$;
  -- 예약 이름이 대화 이름과 다를 때만 — A 와 같은 판정(조각 $17 · 붙인 검색어 $19). 별칭 c · r.
  --   열쇠(모든 순서)를 만들기 전에 필요조건을 먼저 본다: 붙인 검색어($20)의 글자가 정리한 예약 이름에 모두 있어야 ① · ② 어느 쪽도
  --   맞을 수 있다(① 단어들이 이름 안에 · ② 붙인 검색어가 이름 단어들을 이은 글 안에). 대부분의 줄이 여기서 열쇠 계산 없이 빠진다.
  v_reservation_name constant text := $f$
    (cardinality($17) > 0 and r.guest_name is not null and r.guest_name is distinct from c.guest_name
      and (
        select not exists (select 1 from regexp_split_to_table($20, '') as ch(c) where strpos(z.n, ch.c) = 0)
        from (select public.guest_search_normalize(r.guest_name) as n) z
      )
      and (
        select k.key like all ($17) and (split_part(k.key, ' ', 1) like all ($17) or k.key like $19)
        from (select public.guest_name_search_key(r.guest_name) as key) k
      ))
  $f$;
  -- 이름 밖 찾는 곳 — 예약번호 · 건물 · 방 · 전화 · 이메일(202611200001 의 v_field_hit 에서 대화 이름 조각만 뺐다 — A 가 정확히 본다).
  v_field_hit constant text := $f$
    (
      ($4 is not null and (
        c.provider_booking_id ilike $4 || '%'
        or r.source_reservation_id ilike $4 || '%'
        or r.original_reservation_id ilike '%' || $4 || '%'
        or (r.raw_payload ->> 'apiReference') ilike '%' || $4 || '%'
      ))
      or ($2 is not null and (c.property_name ilike $2 or c.room_label ilike $2))
      or c.property_name = any ($7)
      or ($5 is not null and ((r.raw_payload ->> 'phone') ilike $5 or (r.raw_payload ->> 'mobile') ilike $5))
      or ($2 is not null and (
        ($6 = 'full' and (r.raw_payload ->> 'email') ilike $2)
        or ($6 = 'local' and split_part(r.raw_payload ->> 'email', '@', 1) ilike $2)
      ))
    )
  $f$;
  -- 검색 대상 메시지(손님 말 · 우리 답장) — 202611200001 과 같고, 내용은 링크 뺀 글(색인과 같은 식)에서 본다. 별칭 m.
  -- (2글자 검색어일 때만 아래 begin 에서 한 줄을 바꾼다 — 그래서 constant 가 아니다.)
  v_body_hit text := $f$
    $8
    and $2 is not null
    and m.organization_id = $1
    and m.direction in ('guest', 'host')
    and public.guest_message_search_text(m.body) ilike $2
    and ($9 is null or m.sent_at >= $9)
    and ($10 is null or public.guest_message_search_text(m.body) !~ $10 or regexp_replace(public.guest_message_search_text(m.body), $10, '••••', 'g') ilike $2)
  $f$;
begin
  -- 동적 실행(EXECUTE … USING) — 부를 때마다 실제 값으로 계획을 세운다(202611180001 메모). 값은 모두 USING 으로 넘긴다.
  -- $1 … $14 = 인자 순서, $15 = 이번 단계 개수, $16 = v_recent(C 에서는 고른 대화), $17 = 이름 조각, $18 = A 에서 고른 대화,
  --   $19 = 붙인 검색어 like 조각, $20 = 붙인 검색어 날것(예약 이름 글자 거름).

  -- 이름 단어: 검색어 전체(`p_like` 의 % … % 를 벗기고 \ 막음을 푼 것). 없으면 예전 조각.
  if p_like is not null and char_length(p_like) >= 2 and p_like like '\%%\%' then
    v_query := regexp_replace(substr(p_like, 2, char_length(p_like) - 2), '\\(.)', '\1', 'g');
    -- 2글자 검색어(앱의 90일 규칙 대상)는 trigram 이 하나도 없어 색인이 범위를 못 줄인다. 그대로 두면 계획이 새 색인을
    -- 통째로 읽고 줄마다 정규식(색인 식)으로 다시 확인해서 느려진다(로컬 가짜 14만 줄: 드문 2글자 0.45초 → 2.4초).
    -- 그래서 짧을 때만 원문 ilike 로 먼저 거르고(싼 조건 — 링크 뺀 글에 있는 두 글자는 원문에도 있다. 공백이 낀 검색어가 링크 자리에 걸치는 경우만 예외), 걸린 줄만 링크 뺀 글로 본다.
    if char_length(v_query) < 3 then
      v_body_hit := replace(v_body_hit,
        'and public.guest_message_search_text(m.body) ilike $2',
        'and m.body ilike $2 and (strpos(m.body, ''://'') = 0 or public.guest_message_search_text(m.body) ilike $2)');
    end if;
  else
    v_query := array_to_string(p_name_fragments, ' ');
  end if;
  v_patterns := public.guest_name_search_patterns(v_query);
  -- 붙인 검색어 — 조각 가운데(막음 처리된 단어)를 이어 붙인다(guest_name_search_match 와 같다). 날것은 정리한 단어를 이어 붙인 것.
  select '%' || string_agg(substr(u.p, 2, char_length(u.p) - 2), '' order by u.i) || '%'
  into v_compact_like
  from unnest(v_patterns) with ordinality as u(p, i);
  v_compact := replace(public.guest_search_normalize(v_query), ' ', '');

  -- A) 이름 — 단어마다 저장 칸 `c.guest_name_key like $17[i]` 를 and 로 펼친다(GIN 색인은 like all(배열)을 못 쓴다). 숫자 i 만 끼운다.
  --    색인으로 고른 줄을 앱과 같은 판정으로 다시 확인한다: 첫 덩이(원래 순서)에 단어가 모두 있거나 열쇠에 붙인 검색어($19)가 있음.
  if cardinality(v_patterns) > 0 then
    select string_agg(format('c.guest_name_key like $17[%s]', g.i), ' and ' order by g.i)
      || ' and (split_part(c.guest_name_key, '' '', 1) like all ($17) or c.guest_name_key like $19)'
    into v_name_cond
    from generate_series(1, cardinality(v_patterns)) as g(i);

    execute format($q$
      select coalesce(array_agg(a.id order by a.last_message_at desc nulls last, a.id), '{}')
      from (
        select c.id, c.last_message_at
        from public.guest_conversations c
        where %s and %s
        order by c.last_message_at desc nulls last, c.id
        limit $15
      ) a
    $q$, v_filter, v_name_cond)
    into v_name_ids
    using p_organization_id, p_like, p_name_fragments, p_reference, p_phone_pattern, p_email, p_place_names, p_body,
      p_body_since, p_code_mask, p_status, p_building, p_channel, p_now, v_limit, v_recent, v_patterns, v_name_ids, v_compact_like, v_compact;
  end if;

  v_need := v_limit - cardinality(v_name_ids);

  -- B) 이름으로 칸이 다 차지 않았을 때만 — 남는 칸만큼 이름 밖 히트 · 메시지 내용. A 에서 고른 대화는 뺀다.
  if v_need > 0 then
    -- B-1) 최근 대화 앞 v_recent 개에서 — 남는 칸이 다 차면 그것이 답의 나머지다(그 뒤 대화는 모두 더 오래됐다).
    execute format($q$
      with top as materialized (
        select c.id, c.last_message_at, c.guest_name, c.provider_booking_id, c.property_name, c.room_label, c.reservation_id
        from public.guest_conversations c
        where %s
        order by c.last_message_at desc nulls last, c.id
        limit $16
      )
      select coalesce((
        select array_agg(h.id order by h.last_message_at desc nulls last, h.id)
        from (
          select c.id, c.last_message_at
          from top c
          left join lateral (
            select r.guest_name, r.source_reservation_id, r.original_reservation_id, r.raw_payload
            from public.reservations r
            where r.id = c.reservation_id and r.organization_id = $1
            limit 1
          ) r on true
          where c.id <> all ($18)
            and (
              %s
              or %s
              or exists (select 1 from public.guest_messages m where m.conversation_id = c.id and %s)
            )
          order by c.last_message_at desc nulls last, c.id
          limit $15
        ) h
      ), '{}'), (select count(*)::integer from top)
    $q$, v_filter, v_field_hit, v_reservation_name, v_body_hit)
    into v_rest_ids, v_seen
    using p_organization_id, p_like, p_name_fragments, p_reference, p_phone_pattern, p_email, p_place_names, p_body,
      p_body_since, p_code_mask, p_status, p_building, p_channel, p_now, v_need, v_recent, v_patterns, v_name_ids, v_compact_like, v_compact;

    -- B-2) 못 채웠고 앞에서 본 것이 필터 안 대화 전체가 아니었으면 전체에서 — 메시지는 대화 id 만 모은다.
    if cardinality(v_rest_ids) < v_need and v_seen >= v_recent then
      execute format($q$
        with base as (
          select c.id, c.last_message_at, c.guest_name, c.provider_booking_id, c.property_name, c.room_label, c.reservation_id
          from public.guest_conversations c
          where %s
        ),
        field_ids as (
          select c.id
          from base c
          left join public.reservations r on r.id = c.reservation_id and r.organization_id = $1
          where %s or %s
        ),
        body_ids as (
          select distinct m.conversation_id as id
          from public.guest_messages m
          where %s
        )
        select coalesce(array_agg(b.id order by b.last_message_at desc nulls last, b.id), '{}')
        from (
          select b.id, b.last_message_at
          from base b
          where b.id <> all ($18)
            and b.id in (select id from field_ids union select id from body_ids)
          order by b.last_message_at desc nulls last, b.id
          limit $15
        ) b
      $q$, v_filter, v_field_hit, v_reservation_name, v_body_hit)
      into v_rest_ids
      using p_organization_id, p_like, p_name_fragments, p_reference, p_phone_pattern, p_email, p_place_names, p_body,
        p_body_since, p_code_mask, p_status, p_building, p_channel, p_now, v_need, v_recent, v_patterns, v_name_ids, v_compact_like, v_compact;
    end if;
  end if;

  v_ids := v_name_ids || v_rest_ids;
  if cardinality(v_ids) = 0 then
    return;
  end if;

  -- C) 고른 대화에만 돌려줄 열 — A(이름) 다음 B 순서. 맞은 말은 예전과 같다(맞는 메시지 중 sent_at desc, id desc 첫 줄).
  return query execute format($q$
    select
      c.id, c.last_message_at, c.guest_name, r.guest_name,
      coalesce(c.id = any ($18) or %s, false),
      coalesce($4 is not null and (
        c.provider_booking_id ilike $4 || '%%'
        or r.source_reservation_id ilike $4 || '%%'
        or r.original_reservation_id ilike '%%' || $4 || '%%'
        or (r.raw_payload ->> 'apiReference') ilike '%%' || $4 || '%%'
      ), false),
      coalesce(($2 is not null and (c.property_name ilike $2 or c.room_label ilike $2)) or c.property_name = any ($7), false),
      case when $5 is not null and (r.raw_payload ->> 'phone') ilike $5 then r.raw_payload ->> 'phone' end,
      case when $5 is not null and (r.raw_payload ->> 'mobile') ilike $5 then r.raw_payload ->> 'mobile' end,
      coalesce($2 is not null and (
        ($6 = 'full' and (r.raw_payload ->> 'email') ilike $2)
        or ($6 = 'local' and split_part(r.raw_payload ->> 'email', '@', 1) ilike $2)
      ), false),
      h.id, h.direction, h.body
    from unnest($16::uuid[]) with ordinality as x(id, ord)
    join public.guest_conversations c on c.id = x.id and c.organization_id = $1
    left join public.reservations r on r.id = c.reservation_id and r.organization_id = $1
    left join lateral (
      select m.id, m.direction, m.body
      from public.guest_messages m
      where m.conversation_id = c.id and %s
      order by m.sent_at desc, m.id desc
      limit 1
    ) h on true
    order by x.ord
  $q$, v_reservation_name, v_body_hit)
  using p_organization_id, p_like, p_name_fragments, p_reference, p_phone_pattern, p_email, p_place_names, p_body,
    p_body_since, p_code_mask, p_status, p_building, p_channel, p_now, v_limit, v_ids, v_patterns, v_name_ids, v_compact_like, v_compact;
end;
$fn$;

revoke all on function public.guest_conversation_search(uuid, text, text[], text, text, text, text[], boolean, timestamptz, text, text, text, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.guest_conversation_search(uuid, text, text[], text, text, text, text[], boolean, timestamptz, text, text, text, text, timestamptz, integer) to service_role;

-- 4) 옛 본문 색인 — 새 함수는 더 이상 쓰지 않는다.
drop index if exists public.guest_messages_body_trgm_idx;

reset lock_timeout;

analyze public.guest_messages;
