-- 알림 B1 — 네이티브 급 알림 설정(2026-12-15). 근거: docs/planning/24b-notification-native-settings.md §1 · §6 B1 · 결정 B-1~B-13.
--
-- 1) notification_preferences '*' 줄(개인, 회사 전체 줄에만):
--      muted_until   잠깐 끄기 끝 시각. 지나면 엔진이 무시(지우는 작업 없음). 잠금 알림은 근무 중이면 계속 푸시(조용한 시간 규칙과 같게).
--      badge_count   'unread' | 'off' — 앱 아이콘 숫자. null = 'unread'.
--      preview_level 'title_only' | 'safe' | 'full' — 회사 값보다 더 보이게는 못 함(서버가 더 숨기는 쪽을 씀). null = 회사 값.
--      sound_urgent · sound_normal  'foldy_alert' | 'default' | 'none' — 앱(RN)에서 적용. null = 제품 기본.
--      vibrate       null = 켬.
--      desktop_sound 'off' | 'urgent' | 'immediate' — 열린 대시보드 탭에서 소리. null = 'urgent'.
--      tab_badge     탭 제목 「(n)」 · 파비콘 점. null = 켬.
-- 2) notification_org_settings:
--      preview_level · preview_locked  '*' 줄 — 회사 기본 미리보기 + 잠금. null = 'safe' · 잠금 아님.
--      os_level      사건 줄 — 회사가 내린 울림 단계. DB 는 카탈로그를 모르니 'urgent' 만 막는다(가장 높은 단계는 내린 값이 아님).
--                    「카탈로그보다 낮게만」은 서버 액션이 막고, 엔진도 min(카탈로그, 회사) 로 다시 자른다.
-- 3) push_subscriptions · device_push_tokens(기기별):
--      enabled(기본 켬) · label(사용자 이름, 60자) · last_seen_at · level_filter('all' | 'urgent_only', null = 전부).
--
-- 권한은 바꾸지 않는다: 쓰기는 서비스 롤 액션만, authenticated 는 select 만(push 두 표는 N2 에서 insert · update 회수 그대로).
-- 적용 순서(권장): **이 마이그레이션 먼저 → 그다음 코드 푸시.** 코드가 먼저 나가도 알림 발송 · 설정 화면 · 기기 등록은
-- 「칸 없음」(42703 · PGRST204)이면 예전 칸으로 다시 읽어 돌아간다(src/lib/notifications/b1-schema-fallback.ts) —
-- 다만 그동안 B1 새 설정(잠깐 끄기 · 미리보기 · 기기 끄기 · 단계 내리기)은 저장 · 적용되지 않는다.

begin;

alter table public.notification_preferences
  add column if not exists muted_until timestamptz,
  add column if not exists badge_count text,
  add column if not exists preview_level text,
  add column if not exists sound_urgent text,
  add column if not exists sound_normal text,
  add column if not exists vibrate boolean,
  add column if not exists desktop_sound text,
  add column if not exists tab_badge boolean;

alter table public.notification_org_settings
  add column if not exists preview_level text,
  add column if not exists preview_locked boolean,
  add column if not exists os_level text;

alter table public.push_subscriptions
  add column if not exists enabled boolean not null default true,
  add column if not exists label text,
  add column if not exists last_seen_at timestamptz,
  add column if not exists level_filter text;

alter table public.device_push_tokens
  add column if not exists enabled boolean not null default true,
  add column if not exists label text,
  add column if not exists last_seen_at timestamptz,
  add column if not exists level_filter text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'notification_preferences_b1_star_only_check') then
    alter table public.notification_preferences
      add constraint notification_preferences_b1_star_only_check
      check (
        event_key = '*'
        or (muted_until is null and badge_count is null and preview_level is null and sound_urgent is null
            and sound_normal is null and vibrate is null and desktop_sound is null and tab_badge is null)
      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'notification_preferences_b1_values_check') then
    alter table public.notification_preferences
      add constraint notification_preferences_b1_values_check
      check (
        (badge_count is null or badge_count in ('unread', 'off'))
        and (preview_level is null or preview_level in ('title_only', 'safe', 'full'))
        and (sound_urgent is null or sound_urgent in ('foldy_alert', 'default', 'none'))
        and (sound_normal is null or sound_normal in ('foldy_alert', 'default', 'none'))
        and (desktop_sound is null or desktop_sound in ('off', 'urgent', 'immediate'))
      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'notification_org_settings_preview_check') then
    alter table public.notification_org_settings
      add constraint notification_org_settings_preview_check
      check (
        (preview_level is null or (event_key = '*' and preview_level in ('title_only', 'safe', 'full')))
        and (preview_locked is null or event_key = '*')
      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'notification_org_settings_os_level_check') then
    alter table public.notification_org_settings
      add constraint notification_org_settings_os_level_check
      check (os_level is null or (event_key <> '*' and os_level in ('immediate', 'normal', 'quiet')));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'push_subscriptions_b1_check') then
    alter table public.push_subscriptions
      add constraint push_subscriptions_b1_check
      check (
        (label is null or char_length(label) between 1 and 60)
        and (level_filter is null or level_filter in ('all', 'urgent_only'))
      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'device_push_tokens_b1_check') then
    alter table public.device_push_tokens
      add constraint device_push_tokens_b1_check
      check (
        (label is null or char_length(label) between 1 and 60)
        and (level_filter is null or level_filter in ('all', 'urgent_only'))
      );
  end if;
end;
$$;

comment on column public.notification_preferences.muted_until is
  'B1: personal "mute for a while" end time (* row). Ignored once passed. Locked alerts still push during work hours.';
comment on column public.notification_preferences.badge_count is
  'B1: app icon badge (* row): unread (default) or off.';
comment on column public.notification_preferences.preview_level is
  'B1: personal lock-screen preview (* row): title_only, safe or full. The server uses the more hidden of company and personal.';
comment on column public.notification_preferences.sound_urgent is
  'B1: sound for urgent alerts (* row, applied by the native app): foldy_alert, default or none. null = product default.';
comment on column public.notification_preferences.sound_normal is
  'B1: sound for other alerts (* row, applied by the native app): foldy_alert, default or none. null = product default.';
comment on column public.notification_preferences.vibrate is
  'B1: vibration on/off (* row). null = on.';
comment on column public.notification_preferences.desktop_sound is
  'B1: sound inside an open dashboard tab (* row): off, urgent or immediate (and above). null = urgent.';
comment on column public.notification_preferences.tab_badge is
  'B1: unread count in the dashboard tab title and favicon dot (* row). null = on.';
comment on column public.notification_org_settings.preview_level is
  'B1: company default lock-screen preview (* row): title_only, safe or full. null = safe.';
comment on column public.notification_org_settings.preview_locked is
  'B1: when true, members cannot change their personal preview level (* row).';
comment on column public.notification_org_settings.os_level is
  'B1: company-lowered alert level for this event (event rows only): immediate, normal or quiet. Only lower than the catalog level is accepted by the server; the engine clamps again.';
comment on column public.push_subscriptions.enabled is 'B1: per-device on/off. Disabled devices get no pushes.';
comment on column public.push_subscriptions.label is 'B1: user-given device name (max 60 chars).';
comment on column public.push_subscriptions.last_seen_at is 'B1: last time this device registered or confirmed its subscription.';
comment on column public.push_subscriptions.level_filter is 'B1: all (or null) or urgent_only - only urgent-level alerts reach this device.';
comment on column public.device_push_tokens.enabled is 'B1: per-device on/off. Disabled devices get no pushes.';
comment on column public.device_push_tokens.label is 'B1: user-given device name (max 60 chars).';
comment on column public.device_push_tokens.last_seen_at is 'B1: last time this device registered its token.';
comment on column public.device_push_tokens.level_filter is 'B1: all (or null) or urgent_only - only urgent-level alerts reach this device.';

commit;
