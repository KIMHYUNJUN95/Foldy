-- 0-I ①-b 알림 채널 「예약 정보 포함」 — 채널마다 켜고 끄는 칸(기본 꺼짐).
--
-- 문서: docs/product/56-integrations-settings.md §10 · docs/product/36-automation-control.md 「취소 · 당일예약 = Slack 카드」
--       docs/engineering/04-data-model.md 「알림 채널」
--
-- 켜면 그 채널로 가는 예약 알림(취소 · 당일 취소 · 당일 새 예약)이 카드 모양으로 가고 손님 이름 · 금액 · 채널 예약 번호가 들어간다.
-- 꺼져 있으면 지금처럼 짧은 글(건물 · 방 코드 · 날짜)만. 새 채널 · 새 회사는 꺼짐.
--
-- 권한은 바꾸지 않는다(202701220101): authenticated 는 이 표에 SELECT 만(읽기 RLS `integrations.read`), 쓰기 정책 · 쓰기 GRANT 없음
--   → 로그인한 사용자가 이 칸을 직접 바꿀 길이 없다. 쓰기는 service_role(서버 액션이 `integrations.manage` 를 확인).
--   새 칸은 표 단위 GRANT 를 그대로 따른다(칸 단위 GRANT 없음).
-- not null + 상수 기본값이라 표를 다시 쓰지 않는다(PG 11+). 다시 돌려도 같은 결과.
begin;
set local lock_timeout = '5s';

alter table public.notification_channels
  add column if not exists include_booking_details boolean not null default false;

comment on column public.notification_channels.include_booking_details is
  'When true, reservation alerts sent to this channel include booking details (guest name, amount, channel booking number). Default false. Written only by service-role server actions that check integrations.manage.';

commit;
