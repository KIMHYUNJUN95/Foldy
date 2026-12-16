-- 알림 연결 묶음 2 — 알림 종류 3개 먼저 추가(2026-12-16).
-- 새 enum 값은 커밋된 뒤에야 쓸 수 있다(55P04). 202701030101 이 이 값을 함수 · 부분 인덱스에서 쓰므로
-- 따로 떼어 먼저 커밋한다. 근거: docs/planning/24-notification-batch-plan.md §9 E7 · 24a §3-1.
alter type public.notification_type add value if not exists 'checkin_device_activity';
alter type public.notification_type add value if not exists 'reservation_activity';
alter type public.notification_type add value if not exists 'cleaning_activity';
