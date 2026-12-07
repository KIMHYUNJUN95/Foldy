-- Beds24 연결 주소 웹훅 「마지막 신호」(PMS 0-C-2b · 설정 「연결」 실시간 받기, 2026-12-07).
--
-- organization_integrations.last_webhook_at — 연결 주소 `/api/beds24/webhook/[integrationId]` 가 인증을 통과한 배달을 받은 마지막 때.
--   · 쓰는 곳: 그 라우트(service_role)만, 응답 뒤(after) · 그 연결 줄 · 그 회사로 좁혀서.
--   · 매 배달마다 쓰지 않는다 — `last_webhook_at is null or last_webhook_at < now() - 1분` 인 줄만 바꾼다(UPDATE 의 WHERE).
--   · 쓰기 실패는 웹훅을 실패시키지 않는다(로그만).
--   · 읽는 곳: 설정 「연결」 Beds24 상세(서버 액션 getBeds24IntegrationStatus, service_role) — 「마지막 신호 n분 전」.
-- null 허용 · 기본값 없음 → 표를 다시 쓰지 않는 메타데이터 변경(잠금 짧음). RLS · GRANT 는 표 단위 그대로
--   (authenticated 는 integrations.read 회사 줄만 select, 쓰기는 service_role 만 — 202612020009).
--
-- 되돌리기:
--   alter table public.organization_integrations drop column if exists last_webhook_at;
--
-- 확인 SQL(읽기만):
--   select column_name, data_type, is_nullable from information_schema.columns
--    where table_schema = 'public' and table_name = 'organization_integrations' and column_name = 'last_webhook_at';
--   -- 기대: 한 줄 · timestamp with time zone · YES

begin;

-- 운영 적용: 표 잠금을 5초 넘게 기다리지 않는다(바쁜 쓰기와 겹치면 실패 → 다시 실행).
set local lock_timeout = '5s';

alter table public.organization_integrations
  add column if not exists last_webhook_at timestamptz null;

comment on column public.organization_integrations.last_webhook_at is
  'Beds24 연결 주소 웹훅이 인증을 통과한 배달을 받은 마지막 때(1분에 한 번까지만 갱신). 설정 「연결」 「마지막 신호」.';

commit;
