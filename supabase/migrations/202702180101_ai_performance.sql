-- AI 응대 관리 › 성과(docs/product/51e-ai-performance.md) — 집계만 돌려주는 읽기 함수 3개.
--
-- 1. ai_performance_outcomes(회사, 시작, 끝) — 기간의 자동 응답 기록을 상태 · 직원이 눌렀나 · 본문 유무 · 주제 · 이유 조합으로 묶은 수(jsonb 배열 한 칸).
--    칸 나누기(직원이 답할 내용 · 답하지 못함 …)는 앱의 한 곳(src/lib/ai/performance-model.ts)이 한다. 처리 중(new · picked)은 뺀다.
--    줄이 아니라 배열 한 칸으로 주는 까닭: API 의 1000줄 상한에 걸리면 합계가 조용히 줄어든다.
-- 2. ai_performance_reply_times(회사, 주 경계들) — 주마다 첫 답변 시간의 중간값(분)과 계산에 쓴 답변 수.
--    경계는 앱이 회사 시간대로 셈해 넘긴다(서머타임). 질문 = 5분 안에 앞선 고객 글이 바로 앞에 없는 고객 글,
--    답 = 그 뒤 12시간 안의 첫 직원 · AI 답(staff · ai_draft · ai_auto). 자동 안내(auto_rule)는 보지 않는다.
--    그 답보다 먼저 밖에서 보낸 글(origin 없음)이 있으면 첫 답은 Foldy 밖에서 나간 것이라 그 질문을 뺀다.
-- 3. ai_performance_facts(회사, 점수 시작) — 다른 점마다 수(점수에 들어가는 비교만), 첫 자동 발송 시각, 기록이 하나라도 있나.
--
-- 고객 글 · 답 글은 돌려주지 않는다. 권한: service_role 만(보기 권한 guest_messages.view 는 앱이 먼저 본다).
-- 앱보다 먼저 적용한다. 앱이 먼저면 성과 화면만 「다시 시도」로 보이고 다른 화면은 그대로다.
-- 적용 뒤 확인:
--   select proname, proacl from pg_proc where proname like 'ai\_performance\_%';  → 3줄, anon · authenticated 없음
-- 되돌리기(앱을 먼저 되돌린 뒤):
--   drop function if exists public.ai_performance_outcomes(uuid, timestamptz, timestamptz);
--   drop function if exists public.ai_performance_reply_times(uuid, timestamptz[]);
--   drop function if exists public.ai_performance_facts(uuid, timestamptz);

begin;

set local lock_timeout = '5s';

create or replace function public.ai_performance_outcomes(p_organization_id uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with picked as (
    select r.status,
           -- 직원이 확인 · 「지금 보내기」로 보낸 답. acted_by 는 그 직원 계정이 지워지면 비므로 acted_at 도 본다.
           (r.acted_by is not null or r.acted_at is not null) as by_staff,
           coalesce(pg_catalog.btrim(r.body) <> '', false) as has_body,
           r.topic_key,
           -- 본문이 있으면 이유를 보지 않는다. handoff:* · severity:* 는 대기함 표시라 뺀다.
           case when coalesce(pg_catalog.btrim(r.body) <> '', false) then '{}'::text[]
                else coalesce((select pg_catalog.array_agg(distinct c.code order by c.code)
                                 from pg_catalog.unnest(r.reason_codes) as c(code)
                                where c.code not like 'handoff:%' and c.code not like 'severity:%'), '{}'::text[]) end as reasons
      from public.ai_auto_replies r
     where r.organization_id = p_organization_id
       and r.guest_sent_at >= p_from
       and r.guest_sent_at < p_to
       and r.status not in ('new', 'picked')
  ), grouped as (
    select p.status, p.by_staff, p.has_body, p.topic_key, p.reasons, pg_catalog.count(*) as n
      from picked p
     group by p.status, p.by_staff, p.has_body, p.topic_key, p.reasons
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'status', g.status, 'by_staff', g.by_staff, 'has_body', g.has_body, 'topic_key', g.topic_key, 'reasons', g.reasons, 'n', g.n)), '[]'::jsonb)
    from grouped g;
$$;
comment on function public.ai_performance_outcomes(uuid, timestamptz, timestamptz) is
  'Counts of auto-reply rows in a period, grouped by status, body, topic and reasons. The app sorts them into the performance page parts.';
revoke all on function public.ai_performance_outcomes(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_performance_outcomes(uuid, timestamptz, timestamptz) to service_role;

create or replace function public.ai_performance_reply_times(p_organization_id uuid, p_bounds timestamptz[])
returns table (week_no integer, median_minutes double precision, answers bigint)
language sql
stable
set search_path = ''
as $$
  with weeks as (
    select b.ord::integer as week_no, b.at as starts_at, p_bounds[b.ord + 1] as ends_at
      from pg_catalog.unnest(p_bounds) with ordinality as b(at, ord)
     where b.ord < pg_catalog.cardinality(p_bounds)
  ), questions as (
    select w.week_no, g.conversation_id, g.sent_at
      from weeks w
      join public.guest_messages g
        on g.organization_id = p_organization_id
       and g.direction = 'guest'
       and g.sent_at >= w.starts_at
       and g.sent_at < w.ends_at
     where not coalesce((
             -- 바로 앞 글(고객 글 · 위 세 가지 답만)이 5분 안의 고객 글이면 이어서 보낸 글이다. 5분보다 앞은 볼 것이 없다.
             select p.direction = 'guest'
               from public.guest_messages p
              where p.organization_id = p_organization_id
                and p.conversation_id = g.conversation_id
                and p.sent_at >= g.sent_at - interval '5 minutes'
                and p.sent_at <= g.sent_at
                and (p.sent_at, p.id) < (g.sent_at, g.id)
                and (p.direction = 'guest' or (p.direction = 'host' and p.origin in ('staff', 'ai_draft', 'ai_auto')))
              order by p.sent_at desc, p.id desc
              limit 1), false)
  ), answered as (
    select q.week_no, extract(epoch from (a.sent_at - q.sent_at)) / 60.0 as minutes
      from questions q
      cross join lateral (
        select h.sent_at, h.origin
          from public.guest_messages h
         where h.organization_id = p_organization_id
           and h.conversation_id = q.conversation_id
           and h.direction = 'host'
           and (h.origin in ('staff', 'ai_draft', 'ai_auto') or h.origin is null)
           and h.sent_at > q.sent_at
           and h.sent_at <= q.sent_at + interval '12 hours'
         order by h.sent_at
         limit 1) a
     where a.origin is not null
  )
  select a.week_no,
         percentile_cont(0.5) within group (order by a.minutes::double precision),
         pg_catalog.count(*)
    from answered a
   group by a.week_no
   order by a.week_no;
$$;
comment on function public.ai_performance_reply_times(uuid, timestamptz[]) is
  'Median minutes to the first staff or AI reply per week. Week edges come from the app in the company timezone.';
revoke all on function public.ai_performance_reply_times(uuid, timestamptz[]) from public, anon, authenticated;
grant execute on function public.ai_performance_reply_times(uuid, timestamptz[]) to service_role;

create or replace function public.ai_performance_facts(p_organization_id uuid, p_since timestamptz)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'differences', coalesce((
      select pg_catalog.jsonb_object_agg(d.code, d.n)
        from (select coalesce(s.difference, 'other') as code, pg_catalog.count(*) as n
                from public.ai_auto_samples s
               where s.organization_id = p_organization_id
                 and s.compared_at >= p_since
                 and s.counted
                 and s.verdict = 'different'
               group by 1) d), '{}'::jsonb),
    -- 직원이 누르지 않은 sent 만 AI 가 스스로 보낸 것이다.
    'first_auto_at', (
      select coalesce(m.sent_at, r.send_at, r.guest_sent_at)
        from public.ai_auto_replies r
        left join public.guest_messages m on m.outbox_id = r.outbox_id and m.organization_id = r.organization_id
       where r.organization_id = p_organization_id
         and r.status = 'sent'
         and r.acted_by is null
         and r.acted_at is null
       order by r.send_at
       limit 1),
    'has_rows', exists (select 1 from public.ai_auto_replies r where r.organization_id = p_organization_id)
  );
$$;
comment on function public.ai_performance_facts(uuid, timestamptz) is
  'How counted comparisons differed, when AI first sent a reply by itself, and whether any auto-reply row exists.';
revoke all on function public.ai_performance_facts(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_performance_facts(uuid, timestamptz) to service_role;

notify pgrst, 'reload schema';

commit;
