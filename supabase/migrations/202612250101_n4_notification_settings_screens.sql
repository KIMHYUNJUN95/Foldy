-- 알림 일괄 단계 N4 — 설정 화면(2026-12-14). 근거: docs/planning/24-notification-batch-plan.md §8 N4 · §9 결정 25개, 24a §3-5.
--
-- 1) notification_preferences.delivery_style — 개인 「알림 받는 방식」 큰 선택 3개(회사 전체 '*' 줄에만):
--      'all'       = 모두 바로(받는 알림은 언제든 푸시)
--      'on_duty'   = 근무 중에만(출근을 찍은 동안만 푸시 · 잠금 알림은 예외)
--      'important' = 중요한 것만(회사가 「급해요」로 둔 알림 · 잠금 알림 · 내가 당사자인 알림만 푸시, 시간 상관없음)
--    null = 단계 기본(스태프 'on_duty', 매니저 · 어드민 'important'). 예전 push_outside_duty = true 인 줄은 'important' 로 읽는다.
--    큰 선택 → 사건별 푸시 계산은 순수 함수 하나(`src/lib/notifications/recipients.ts` pushFor)가 한다.
-- 2) notification_org_settings.digest — 회사 「얼마나 급한가요」 = 「아침에 한 번에」(받는 사람 모두 앱 안 + 아침 요약, 푸시 없음).
--    사건 줄에만('*' 줄은 null). 잠금 · ★ 급한 사건은 화면 · 액션이 막고, 엔진도 무시한다.
--
-- 쓰기는 지금처럼 서비스 롤 액션만(authenticated 는 select 만 — 202612200101 그대로). RLS · 권한은 바꾸지 않는다.
-- 적용 순서: 이 마이그레이션 → 코드 배포. 코드가 먼저 나가면 설정 화면 읽기가 새 칸을 못 찾아 실패한다.
-- 마이그레이션이 먼저면 지금 코드는 새 칸을 모른 채 그대로 돈다(null = 지금과 같음).

begin;

alter table public.notification_preferences
  add column if not exists delivery_style text;
alter table public.notification_org_settings
  add column if not exists digest boolean;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'notification_preferences_delivery_style_check') then
    alter table public.notification_preferences
      add constraint notification_preferences_delivery_style_check
      check (delivery_style is null or (event_key = '*' and delivery_style in ('all', 'on_duty', 'important')));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'notification_org_settings_digest_check') then
    alter table public.notification_org_settings
      add constraint notification_org_settings_digest_check
      check (digest is null or event_key <> '*');
  end if;
end;
$$;

comment on column public.notification_preferences.delivery_style is
  'N4: personal delivery style on the * row — all (push anything received), on_duty (push only while clocked in; locked alerts exempt), important (push only company-urgent, locked or own alerts). null = tier default (staff on_duty, others important).';
comment on column public.notification_org_settings.digest is
  'N4: company urgency "morning summary" for this event — everyone gets it in-app and in the morning summary, no push. Ignored for locked or urgent events. null/false = off.';

commit;
