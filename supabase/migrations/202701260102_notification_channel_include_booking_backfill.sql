-- 0-I ①-b 「예약 정보 포함」 — 예전에 카드를 받던 채널만 켜짐으로 옮긴다(데이터만, 2026-12-22 사용자 결정 「지금까지와 똑같이 받게」).
--
-- 켜는 채널 = 아래 둘을 모두 만족하는 Slack 알림 채널:
--   ① 예약 알림 세 사건(reservation.cancelled · reservation.same_day_cancel · reservation.same_day_new) 중 하나라도 구독한다.
--   ② 출처 확인 — 같은 회사에 예전 카드 자동화(cancel_alert · same_day_alert)의 받는 곳(automation_destinations)이 있고, 그 받는 곳이
--      (가) 이 채널의 자리 그대로('automation.<채널 키 소문자>' = provider_ref)이거나
--      (나) 이 채널과 같은 Slack 채널을 가리킨다(그 자리의 organization_slack_targets.channel_id = 채널의 external_id).
--          202701220103 이 같은 Slack 채널의 자리 여럿을 ops_alert · daily_report 채널 하나로 모은 경우를 덮는다.
--   「채널 추가」로 새로 만든 채널 · 화면에서 예약 사건을 새로 건 채널은 ②가 없어 꺼짐 그대로(손님 정보가 묻지 않고 나가지 않는다).
-- 회사 이름 · id 를 적지 않는다 — 규칙으로만 고른다. 표 모양 · 권한은 건드리지 않는다.
-- 다시 돌려도 같은 결과(이미 켜진 줄은 건드리지 않는다). 단, 배포 뒤 회사가 화면에서 끈 채널은 다시 돌리면 또 켜진다
--   → 202701220103 처럼 배포 뒤에는 다시 돌리지 않는다.
begin;
set local lock_timeout = '5s';

update public.notification_channels c
   set include_booking_details = true
 where c.provider = 'slack'
   and c.include_booking_details = false
   and exists (
     select 1
       from public.notification_channel_subscriptions s
      where s.organization_id = c.organization_id
        and s.channel_id = c.id
        and s.event_key in ('reservation.cancelled', 'reservation.same_day_cancel', 'reservation.same_day_new')
   )
   and exists (
     select 1
       from public.automation_destinations d
      where d.organization_id = c.organization_id
        and d.job_key in ('cancel_alert', 'same_day_alert')
        and (
          'automation.' || lower(d.channel_key) = c.provider_ref
          or exists (
            select 1
              from public.organization_slack_targets t
             where t.organization_id = d.organization_id
               and t.target = 'automation.' || lower(d.channel_key)
               and t.channel_id is not null
               and t.channel_id = c.external_id
          )
        )
   );

commit;
