-- 활동 로그 찾기 색인 (2026-12-08) — docs/product/57-activity-log.md · docs/engineering/04-data-model.md
--
-- 찾기(`src/lib/activity-log-query.ts` planActivityFilters)는 `target_label` · `action` · `actor_name` 를
-- `ilike '%글%'` 로 OR 해서 본다(+ 번역 이름이 맞으면 `action in (…)`). 색인이 없으면 조직의 줄을 다 읽고 정렬한다 —
-- 보관 7년/2년으로 줄이 쌓이면 느려진다(로컬 5만 줄: 드문 글 43.6ms → 0.04ms).
--
-- 색인 하나(GIN · 세 칸)로 충분하다: 플래너가 같은 색인을 칸마다 Bitmap Index Scan 으로 써서 BitmapOr 로 합친다.
-- 흔한 글 · 1~2글자 글(trigram 이 못 쓰는 길이)은 플래너가 지금처럼 `audit_logs_org_created_id_idx` 를 최신순으로
-- 읽다가 50줄에서 멈춘다 — 결과는 같다(로컬에서 1~2글자 · 한글 · 영문 결과 수를 색인 유무로 대조).
-- organization_id 는 btree_gin 없이 다시 거른다 — 확장을 하나 더 들이지 않으려고(지금 줄 수로는 차이 없음).
-- 쿼리는 바꾸지 않는다.
--
-- 운영 적용 메모: 색인 만들기는 표를 쓰기 잠금(SHARE)한다 — 그동안 활동 로그 쓰기가 잠깐 기다린다(지금 줄 수면 1초 미만).
-- 잠금이 걱정되면 이 파일 대신 SQL 편집기에서 `create index concurrently if not exists …`(트랜잭션 밖, 한 문장)를 돌린다.
--
-- 멱등: if not exists — 다시 돌려도 안전하다.
--
-- 되돌리기:
--   drop index if exists public.audit_logs_search_trgm_idx;

create extension if not exists pg_trgm with schema extensions;

create index if not exists audit_logs_search_trgm_idx
  on public.audit_logs using gin (
    target_label extensions.gin_trgm_ops,
    actor_name extensions.gin_trgm_ops,
    action extensions.gin_trgm_ops
  );
