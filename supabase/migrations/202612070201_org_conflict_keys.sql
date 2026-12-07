-- PMS 0-F 4단계 — upsert 충돌 키가 다른 회사 행을 덮어 옮기지 못하게.
-- 설계: docs/engineering/17-multi-tenant-foundation.md §3 「4단계」 · 목록 docs/engineering/17-appendix/17d-org-scope-inventory.md.
--
-- 문제: 서비스 롤의 `insert … on conflict (<키>) do update` 는 키가 같은 **다른 회사 행**을 찾아 덮고, organization_id 까지 이 회사로
-- 바꿔 버린다(행을 빼앗음). 충돌 키에 organization_id 가 없는 upsert 를 키 종류별로 나눠 막는다
-- (정적 가드: src/lib/org-scope/upsert-conflict-keys.ts + src/lib/__tests__/org-upsert-conflict-keys.test.ts).
--
-- 1) Beds24 건물 번호(external_property_id, 숫자 글) 가 기본 키인 두 표 — beds24_deferred_refreshes · beds24_property_rates_state.
--    건물 번호는 Beds24 계정 값이라 uuid 처럼 회사마다 다르다는 보장이 없다(계정 가드 트리거는 DB 연결 줄만 보고, env 로 붙은 우리 회사는
--    연결 줄이 없을 수 있다). → (organization_id, external_property_id) 유니크 색인을 더하고 앱은 이 키로 upsert 한다.
--    기본 키(external_property_id)는 **그대로 둔다** — 다른 회사의 같은 번호가 오면 덮지 않고 기본 키 위반(23505)으로 실패한다(실패는 기록만,
--    다음 주기가 안전망). 행이 늘지 않으니 건물 번호만으로 읽는 기존 코드(readMissedContext · 틱 크론 SQL)는 그대로 맞다.
-- 2) 부모 uuid 가 키인 여덟 표 — room_daily_rates(room_id, stay_date) · review_translations(external_review_id, source_part, target_locale) ·
--    announcement_reads · announcement_popup_dismissals(announcement_id, user_id) · task_occurrence_state · task_occurrence_order(task_id, occurrence_date) ·
--    guest_reply_pairs(question_message_id) · guest_saved_reply_embeddings(saved_reply_id).
--    uuid 는 전역에서 하나라 부모(방 · 리뷰)는 한 회사뿐이지만, 지금은 자식 줄의 organization_id 가 부모 회사와 같다는 보장이 DB 에 없다.
--    → 복합 외래키 (자식 부모id, organization_id) → 부모 (id, organization_id). 다른 회사가 남의 방 · 리뷰 id 로 upsert 하면 충돌 줄을 찾더라도
--    organization_id 를 바꾸는 순간 외래키 위반(23503)으로 실패한다. 충돌 키 · 앱 코드는 그대로(upsert_room_daily_rates_if_newer 도 그대로).
--    부모 쪽 (id, organization_id) 유니크 색인이 필요하다(id 가 기본 키라 늘 참 — 202612020012 의 organization_integrations_id_org_uidx 와 같은 방식).
--    부모: rooms · external_reviews · announcements · tasks · guest_messages · guest_message_saved_replies.
-- 3) 이미 DB 가 증명해 이 파일에 없는 것: beds24_integration_sync_state(integration_id → 202612020012 복합 외래키) ·
--    auto_message_runs(rule_id, … → 202611130004 복합 외래키) · job_application_deletions(기본 키에 organization_id) ·
--    ignoreDuplicates(do nothing) upsert(줄을 바꾸지 않음).
--
-- RLS 새 정책 없음 · 칸 없음 · 데이터 옮김 없음.
--
-- 잠금: 한 거래라 잠금은 commit 까지 남는다 — create unique index(concurrently 아님) 는 부모 표 쓰기를, add foreign key 는 자식 · 부모 표
--   쓰기를 그동안 막는다(SHARE / SHARE ROW EXCLUSIVE, 읽기는 그대로). 표는 모두 작다(가장 큰 room_daily_rates · guest_messages 도 수만 줄 이하 —
--   색인 · validate 모두 1초 안쪽). 웹훅 · 크론 쓰기는 그동안 기다렸다 이어진다. lock_timeout 5s — 기다림이 길면 실패하고 다시 돌린다.
--
-- 적용 전 확인 SQL(읽기만) — 모두 0 이어야 한다. 0 이 아니면 validate 가 실패한다(그 줄은 이미 다른 회사로 섞인 것이니 먼저 조사):
--   select 'room_daily_rates', count(*) from public.room_daily_rates c join public.rooms p on p.id = c.room_id where p.organization_id <> c.organization_id
--   union all select 'review_translations', count(*) from public.review_translations c join public.external_reviews p on p.id = c.external_review_id where p.organization_id <> c.organization_id
--   union all select 'announcement_reads', count(*) from public.announcement_reads c join public.announcements p on p.id = c.announcement_id where p.organization_id <> c.organization_id
--   union all select 'announcement_popup_dismissals', count(*) from public.announcement_popup_dismissals c join public.announcements p on p.id = c.announcement_id where p.organization_id <> c.organization_id
--   union all select 'task_occurrence_state', count(*) from public.task_occurrence_state c join public.tasks p on p.id = c.task_id where p.organization_id <> c.organization_id
--   union all select 'task_occurrence_order', count(*) from public.task_occurrence_order c join public.tasks p on p.id = c.task_id where p.organization_id <> c.organization_id
--   union all select 'guest_reply_pairs', count(*) from public.guest_reply_pairs c join public.guest_messages p on p.id = c.question_message_id where p.organization_id <> c.organization_id
--   union all select 'guest_saved_reply_embeddings', count(*) from public.guest_saved_reply_embeddings c join public.guest_message_saved_replies p on p.id = c.saved_reply_id where p.organization_id <> c.organization_id
--   -- Beds24 건물 번호 상태 2표: 상태 줄 회사 ≠ 그 건물(properties) 회사 → 0 이 아니면 새 upsert 가 그 건물에서 매번 23505(기본 키) 로 실패한다.
--   --   (색인 · validate 는 통과하니 이 마이그레이션은 막지 않는다 — 아래 「건물 회사 옮기기」 정리 SQL 로 먼저 지운다.)
--   union all select 'beds24_deferred_refreshes', count(*) from public.beds24_deferred_refreshes s join public.properties p on p.external_property_id = s.external_property_id and p.external_provider = 'beds24' where p.organization_id <> s.organization_id
--   union all select 'beds24_property_rates_state', count(*) from public.beds24_property_rates_state s join public.properties p on p.external_property_id = s.external_property_id and p.external_provider = 'beds24' where p.organization_id <> s.organization_id;
--
-- 적용 전 표 크기 확인(읽기만) — 자식 8 + 부모 6 + Beds24 2:
--   select relname, n_live_tup from pg_stat_user_tables where schemaname = 'public' and relname in (
--     'room_daily_rates','review_translations','announcement_reads','announcement_popup_dismissals','task_occurrence_state',
--     'task_occurrence_order','guest_reply_pairs','guest_saved_reply_embeddings',
--     'rooms','external_reviews','announcements','tasks','guest_messages','guest_message_saved_replies',
--     'beds24_deferred_refreshes','beds24_property_rates_state') order by n_live_tup desc;
--   큰 표(대략 수십만 줄 이상)가 있으면 이 파일을 한 번에 돌리지 말고 나눈다: ① 거래 밖에서 그 표 색인을 `create unique index concurrently if not exists …`
--   (같은 이름 — 아래 `if not exists` 가 건너뛴다) → ② 이 파일에서 validate 줄을 빼고 not valid 로 걸기만 → ③ 거래 밖에서
--   `alter table … validate constraint …`(SHARE UPDATE EXCLUSIVE — 쓰기를 막지 않음). 2026-12-07 로컬 기준 모두 작다.
--
-- 건물 회사 옮기기(Beds24 건물을 다른 회사로 넘길 때) — 상태 2표는 기본 키가 건물 번호라 옛 회사 줄이 남으면 새 회사 upsert 가 23505 로
--   막힌다. 옮긴 직후 정리(재조회 · 안전망 상태라 지워도 다음 주기가 다시 만든다):
--   delete from public.beds24_deferred_refreshes where external_property_id = '<번호>' and organization_id <> '<새 회사>';
--   delete from public.beds24_property_rates_state where external_property_id = '<번호>' and organization_id <> '<새 회사>';
--
-- 적용 순서: **이 마이그레이션 → 앱 배포.** 새 앱은 onConflict "organization_id,external_property_id" 를 쓰는데, 맞는 유니크 색인이 없으면
--   upsert 가 42P10 으로 실패한다(미뤄 둔 재조회 기록 · 안전망 상태가 안 남음). 예전 앱은 이 파일 뒤에도 그대로 돈다(기존 키 · 제약을 지우지 않음).
--
-- 되돌리기(rollback) — 앱을 앞 버전(onConflict "external_property_id")으로 먼저 되돌린 뒤:
--   alter table public.guest_saved_reply_embeddings drop constraint if exists guest_saved_reply_embeddings_reply_org_fkey;
--   alter table public.guest_reply_pairs drop constraint if exists guest_reply_pairs_question_org_fkey;
--   alter table public.task_occurrence_order drop constraint if exists task_occurrence_order_task_org_fkey;
--   alter table public.task_occurrence_state drop constraint if exists task_occurrence_state_task_org_fkey;
--   alter table public.announcement_popup_dismissals drop constraint if exists announcement_popup_dismissals_announcement_org_fkey;
--   alter table public.announcement_reads drop constraint if exists announcement_reads_announcement_org_fkey;
--   alter table public.review_translations drop constraint if exists review_translations_review_org_fkey;
--   alter table public.room_daily_rates drop constraint if exists room_daily_rates_room_org_fkey;
--   drop index if exists public.guest_message_saved_replies_id_org_uidx;
--   drop index if exists public.guest_messages_id_org_uidx;
--   drop index if exists public.tasks_id_org_uidx;
--   drop index if exists public.announcements_id_org_uidx;
--   drop index if exists public.external_reviews_id_org_uidx;
--   drop index if exists public.rooms_id_org_uidx;
--   drop index if exists public.beds24_property_rates_state_org_property_uidx;
--   drop index if exists public.beds24_deferred_refreshes_org_property_uidx;
-- 재실행 안전: if not exists · drop constraint if exists 뒤 add.

begin;

set local lock_timeout = '5s';

-- ── 1. 건물 번호 키 — (회사, 건물 번호) 유니크 ──
create unique index if not exists beds24_deferred_refreshes_org_property_uidx
  on public.beds24_deferred_refreshes (organization_id, external_property_id);

create unique index if not exists beds24_property_rates_state_org_property_uidx
  on public.beds24_property_rates_state (organization_id, external_property_id);

-- ── 2. 부모 uuid 키 — 자식 회사 = 부모 회사 ──
create unique index if not exists rooms_id_org_uidx on public.rooms (id, organization_id);
create unique index if not exists external_reviews_id_org_uidx on public.external_reviews (id, organization_id);
create unique index if not exists announcements_id_org_uidx on public.announcements (id, organization_id);
create unique index if not exists tasks_id_org_uidx on public.tasks (id, organization_id);
create unique index if not exists guest_messages_id_org_uidx on public.guest_messages (id, organization_id);
create unique index if not exists guest_message_saved_replies_id_org_uidx on public.guest_message_saved_replies (id, organization_id);

-- 외래키 하나씩: not valid 로 걸고(짧은 잠금) → 아래에서 validate.
do $$
declare
  fk record;
begin
  for fk in
    select * from (values
      ('room_daily_rates',             'room_daily_rates_room_org_fkey',                      'room_id',             'rooms'),
      ('review_translations',          'review_translations_review_org_fkey',                 'external_review_id',  'external_reviews'),
      ('announcement_reads',           'announcement_reads_announcement_org_fkey',            'announcement_id',     'announcements'),
      ('announcement_popup_dismissals','announcement_popup_dismissals_announcement_org_fkey', 'announcement_id',     'announcements'),
      ('task_occurrence_state',        'task_occurrence_state_task_org_fkey',                 'task_id',             'tasks'),
      ('task_occurrence_order',        'task_occurrence_order_task_org_fkey',                 'task_id',             'tasks'),
      ('guest_reply_pairs',            'guest_reply_pairs_question_org_fkey',                 'question_message_id', 'guest_messages'),
      ('guest_saved_reply_embeddings', 'guest_saved_reply_embeddings_reply_org_fkey',         'saved_reply_id',      'guest_message_saved_replies')
    ) as t(child, name, col, parent)
  loop
    execute format('alter table public.%I drop constraint if exists %I', fk.child, fk.name);
    execute format(
      'alter table public.%I add constraint %I foreign key (%I, organization_id) references public.%I (id, organization_id) on delete cascade not valid',
      fk.child, fk.name, fk.col, fk.parent);
    execute format('alter table public.%I validate constraint %I', fk.child, fk.name);
    execute format(
      'comment on constraint %I on public.%I is %L',
      fk.name, fk.child,
      '자식 줄의 회사 = 부모(' || fk.parent || ') 회사 (PMS 0-F 4단계, 202612070201). 다른 회사 부모 id 로 upsert 해도 줄을 빼앗지 못한다(23503).');
  end loop;
end;
$$;

commit;
