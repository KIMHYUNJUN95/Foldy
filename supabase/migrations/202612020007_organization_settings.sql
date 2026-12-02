-- PMS 0-A-1 ③ ④ ⑤ — 회사(조직)마다 한 줄인 설정 표 `organization_settings`.
-- 설계: docs/engineering/17-appendix/17a-0ABE.md 「0-A ③」 · docs/engineering/17-multi-tenant-foundation.md §9-2.
--
-- 담는 것(비밀 아닌 값만 — Slack 주소 같은 비밀은 0-A-2 의 비밀 보관 자리):
--   ③ guest_ai_monthly_cap_micro_usd · translation_monthly_char_cap(null = 플랫폼 기본) · recruit_ingest_enabled
--   ④ 한 회사용이던 env 스위치 3개를 회사 칸으로 — env 는 「플랫폼 비상 스위치」로만 남는다.
--      guest_messages_send_enabled     : 실제 동작 = env(GUEST_MESSAGES_SEND_ENABLED=1) **그리고** 이 칸
--      beds24_webhook_capture_messages : 실제 동작 = env(BEDS24_WEBHOOK_CAPTURE_MESSAGES=1) **그리고** 이 칸
--      checkin_kiosk_require_mrz       : 실제 동작 = env 가 요구(CHECKIN_KIOSK_REQUIRE_MRZ ≠ false) **또는** 이 칸(안전한 쪽이 이김)
--   ⑤ ai_business_description — AI 지시문의 「우리는 어떤 숙소인가」 한 구절(데이터, 지시 아님 — 앱이 한 줄 · 길이 제한으로 다듬어 넣는다).
--
-- 새 회사 기본값(칸 기본): 발송 꺼짐 · 원문 기록 꺼짐 · 여권 띠(MRZ) 필수 · 설명 없음(회사 이름만 쓰는 일반 문장).
-- 이미 있는 회사(이 마이그레이션 백필): 「env 를 따른다」 값 — 발송 true · 원문 기록 true · MRZ false
--   + 사업 설명 = 지금 AI 지시문 구절 그대로('a small group of short-stay accommodation buildings in Tokyo').
--   → env 와 AND/OR 로 합쳐지고 지시문 구절도 같으므로 **적용 전후 동작이 같다**(운영 조직 id 를 마이그레이션에 넣지 않음).
-- 새 회사 줄은 자동으로 만들지 않는다 — 줄 없음 = 새 회사 기본값(앱 도우미 src/lib/org-settings.ts 가 그렇게 읽는다).
-- 새 회사는 Beds24 연결 뒤 원문 기록 · 보내기를 직접 켠다(지금은 운영 SQL, 설정 화면이 생기면 그 화면).
--
-- 권한: 지금은 service_role 만(앱 서버가 service 클라이언트로 읽음). authenticated 에는 표 권한을 주지 않는다(2026-12-02 검토 L6).
--   RLS 는 켜고 「같은 회사 활성 멤버 select」 정책은 미리 둔다 — 설정 화면이 생길 때 관리자 읽기로 다시 연다(grant 추가).
-- 지금 이 값들을 바꾸는 화면은 없다(운영 SQL 로만). 한도 칸은 앞으로도 플랫폼 운영자만 바꾼다.
--
-- 되돌리기(rollback) — 순서: 코드 먼저(이 표를 읽지 않는 앞 버전으로) → 202612020008 되돌리기 → 이 파일 되돌리기.
--   (새 코드는 표가 없으면 env 를 따르지만, 회사별로 끈 칸 · 회사 한도가 사라지므로 코드를 먼저 되돌린다.)
--   drop table if exists public.organization_settings;

create table if not exists public.organization_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  guest_ai_monthly_cap_micro_usd bigint null check (guest_ai_monthly_cap_micro_usd is null or guest_ai_monthly_cap_micro_usd >= 0),
  translation_monthly_char_cap integer null check (translation_monthly_char_cap is null or translation_monthly_char_cap >= 0),
  recruit_ingest_enabled boolean not null default false,
  guest_messages_send_enabled boolean not null default false,
  beds24_webhook_capture_messages boolean not null default false,
  checkin_kiosk_require_mrz boolean not null default true,
  ai_business_description text null check (ai_business_description is null or char_length(ai_business_description) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.organization_settings is
  '회사마다 한 줄인 플랫폼 설정(한도 · 연동 켜기 · env 스위치의 회사 칸 · AI 사업 설명). 비밀 아님. 행이 없으면 앱이 새 회사 기본값으로 읽는다.';
comment on column public.organization_settings.guest_ai_monthly_cap_micro_usd is
  '이 회사 AI 답장 도우미 한 달 상한(micro USD). null = 플랫폼 기본(env GUEST_AI_MONTHLY_CAP_USD). 플랫폼 상한을 넘을 수 없다.';
comment on column public.organization_settings.translation_monthly_char_cap is
  '이 회사 번역 한 달 상한(글자). null = 플랫폼 기본(450,000). 플랫폼 상한을 넘을 수 없다.';
comment on column public.organization_settings.recruit_ingest_enabled is
  '채용 지원서 받기 대상 회사. 정확히 한 회사만 켜져야 한다(둘 이상이면 받기를 멈추고 경고).';
comment on column public.organization_settings.guest_messages_send_enabled is
  '손님 메시지 실제 발송. 실제 동작 = env GUEST_MESSAGES_SEND_ENABLED=1 그리고 이 칸.';
comment on column public.organization_settings.beds24_webhook_capture_messages is
  'Beds24 웹훅 메시지 원문 임시 기록. 실제 동작 = env BEDS24_WEBHOOK_CAPTURE_MESSAGES=1 그리고 이 칸.';
comment on column public.organization_settings.checkin_kiosk_require_mrz is
  '태블릿 여권 찾기에 여권 띠(MRZ) 필수. 실제 동작 = env 가 요구 또는 이 칸(안전한 쪽이 이김) — 끄려면 둘 다 꺼야 한다.';
comment on column public.organization_settings.ai_business_description is
  'AI 지시문에 들어가는 사업 설명 한 구절(데이터). null 이면 회사 이름만 쓴 일반 문장.';

drop trigger if exists organization_settings_set_updated_at on public.organization_settings;
create trigger organization_settings_set_updated_at
  before update on public.organization_settings
  for each row execute function public.set_updated_at();

alter table public.organization_settings enable row level security;

revoke all on table public.organization_settings from anon;
revoke all on table public.organization_settings from authenticated;
grant all on table public.organization_settings to service_role;

drop policy if exists "organization settings: members can read" on public.organization_settings;
create policy "organization settings: members can read"
  on public.organization_settings
  for select to authenticated
  using (organization_id = any ((select public.current_user_active_organization_ids())::uuid[]));

-- 이미 있는 회사: 「env 를 따른다」 값 + 지금 지시문 구절(동작 변화 0). 새 회사는 줄을 만들지 않는다(줄 없음 = 새 회사 기본값).
insert into public.organization_settings (
  organization_id,
  guest_messages_send_enabled,
  beds24_webhook_capture_messages,
  checkin_kiosk_require_mrz,
  ai_business_description
)
select o.id, true, true, false, 'a small group of short-stay accommodation buildings in Tokyo'
from public.organizations o
on conflict (organization_id) do nothing;
