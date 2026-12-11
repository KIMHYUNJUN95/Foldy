-- 단계 N2(알림 일괄, docs/planning/24 §8 · 24a §3-1) — ★ 급한 수리 알림을 담을 종류 하나.
--
-- 카탈로그 `maintenance.urgent`(1순위 · 급함 · 10분 넘기기)는 N1 에서 저장할 종류가 없어 `no_storage` 로 건너뛰었다.
-- 수리 신고를 「긴급」으로 만들면 이 종류로 알림 줄 + 웹 푸시 대기열이 들어간다(`src/lib/notifications/maintenance-urgent.ts`).
--
-- 적용 순서: 이 마이그레이션 → 코드 배포. 코드가 먼저 나가면 알림 줄 쓰기만 실패해 로그(오류 코드)로 남고 수리 신고 자체는 그대로 저장된다.
-- enum 값 추가는 되돌릴 수 없다(쓰는 줄이 없으면 그대로 두어도 무해).

alter type public.notification_type add value if not exists 'maintenance_urgent';
