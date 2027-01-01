# Data Model

## Purpose

This document defines the initial Supabase/PostgreSQL data model for Foldy.

The model must support:

- Multi-tenant organizations
- PWA mobile field app
- Admin web app
- Role-based permissions
- Korean/Japanese/English UI
- Beds24 reservation calendar
- Cleaning timer records
- Maintenance requests
- Lost and found
- Order requests
- Announcements
- User directory
- Notifications
- Recurring work scheduler
- Linen defect registration (approved post-MVP batch, 2026-06-09)
- Personal todo / shared task inbox (approved post-MVP batch)
- Internal board (approved post-MVP batch)
- Staff suggestions / feedback (approved post-MVP batch)
- Attendance / clock-in/out + hourly payroll (mobile and admin implementation live)

## Core Principles

## 1. Organization Isolation

Every business record must belong to an organization.

Core rule:

```txt
organization_id is required on every operational table.
```

## 2. Internal IDs + External IDs

Foldy should use internal UUID primary keys.

External systems such as Beds24 should be mapped through external ID fields.

Example:

```txt
external_provider = "beds24"
external_id = "..."
```

## 3. Role-Based Access

Permissions should be enforced with:

- Application-level checks
- Supabase Row Level Security

Do not rely only on hiding UI buttons.

## 4. Hard Delete Policy

User-triggered deletion is hard delete in MVP.

Important:

- Show confirmation popup before delete.
- Be careful with foreign keys and cascading behavior.

## 5. Attachments

Implementation note (updated): The actual MVP implementation stores image URLs directly on each feature table as `image_urls text[]` rather than using a shared `attachments` table. The shared table approach was the original design intent but was not used in practice. Each table (lost_items, maintenance_reports, order_requests, announcements) stores its own `image_urls text[]` column. The Supabase Storage bucket for request images is `request-images`; the bucket for announcement images is `announcement-images`.

## Core Tables

Implementation note:

- The first implementation migration is `supabase/migrations/202605090001_initial_foundation.sql`.
- The first migration intentionally covers only the foundation tables needed before authentication and onboarding:
  - organizations
  - profiles
  - memberships
  - invite_codes
  - platform_admins
  - audit_logs
- Feature tables such as properties, rooms, reservations, cleaning records, requests, announcements, notifications, and recurring work should be added in later migrations after the auth/invite foundation is connected and tested.

## organizations

Represents a company/workspace.

Fields:

```txt
id uuid primary key
name text not null
slug text unique
status text not null
timezone text not null        -- 0-E(202612070001): IANA 이름, 트리거가 pg_timezone_names 로 검사
currency_code text not null   -- 0-E: ISO 4217(예: JPY), check '^[A-Z]{3}$'
country_code text not null    -- 0-E: ISO 3166-1 alpha-2(예: JP), check '^[A-Z]{2}$'
default_locale app_language not null  -- 0-E: 회사 기본 화면 언어(ko · ja · en)
created_at timestamptz
updated_at timestamptz
```

- **0-E 나라 칸(2026-12-07, `202612070001_org_locale_columns`, 운영 적용 2026-12-07)**: 네 칸 모두 **DB 기본값 없음** — 기존 회사는
  `Asia/Tokyo` · `JPY` · `JP` · `ko` 로 채운 뒤 기본값을 지웠다. 새 회사는 서버가 나라 프리셋(`src/config/country-presets.ts`,
  `launched` 인 나라만 — 지금 JP)에서 값을 복사해 넣는다(`resolveOrgLocaleForNewOrganization`). 새 코드는 `getOrgLocale(orgId)`
  (`src/lib/org-locale.ts`, 도쿄 기본값으로 떨어지지 않음 — 못 읽으면 오류)와 `src/lib/zoned-date.ts` 로 읽는다. 기존 도쿄 코드는 그대로이고,
  `src/lib/__tests__/no-new-tokyo-literal.test.ts` 가 새 파일에 `Asia/Tokyo` · `+09:00` · 엔화 표기가 생기지 않게 막는다.
  시간대 · 통화 · 나라 바꾸기는 플랫폼 운영자 · 서비스 역할만(`05-rls-permissions.md` 「회사 시간대 · 통화 · 나라 잠금」).

## profiles

Extends Supabase auth users.

Fields:

```txt
id uuid primary key references auth.users(id)
name text not null
birth_date date                                   -- added migration 202606180004; replaces age
gender profile_gender                             -- added migration 202607030002; nullable for legacy accounts
hire_date date                                    -- added migration 202607060001; self-entered, annual-leave accrual basis
phone_number text                                 -- contact info, not unique (202702200101)
last_used_organization_id uuid references organizations(id) on delete set null  -- added 202606180004
profile_photo_url text
preferred_language text not null
theme_preference text not null default 'system'  -- schema only; NOT used by the app (light-mode-only since 2026-06-08)
bottom_nav_tabs text[] not null default '{home,calendar,requests,announcements}'
can_generate_report boolean not null default false
ops_calendar_mode text  -- 2026-10-05 (202610050001): 판매 캘린더 마지막 보기 rolling·monthly, null = 30일
ops_calendar_status_filter text[]  -- 2026-11-26 (202611260002): 판매 캘린더 「예약 표시」 confirmed·inquiry·request·cancelled 중 고른 것, null = 확정만, {} = 아무것도
nationality text      -- 2026-10-22 (202610220006): ISO 3166-1 alpha-2 (KR · JP …), check ^[A-Z]{2}$
name_ko text          -- 한국어 이름 — 국적 KR 필수 (규칙은 src/lib/identity-names.ts)
name_ja text          -- 일본어 이름(한자) — 국적 JP 필수
name_en text          -- 영문 이름(로마자 대문자, 재류카드 · 여권과 같게) — 필수
name_katakana text    -- 가타카나 이름(급여명세서 · 세무 서류 氏名) — 필수
created_at timestamptz
updated_at timestamptz
```

Auth/onboarding notes (updated 2026-06-18):

- `birth_date` is the active operational field. `age` is the legacy column from initial DB gen; kept for backward compat but not used in onboarding logic. Do not add new code that reads `age`.
- `gender` is collected during onboarding for payroll/employment-facing exports and records. Current allowed values are `female` and `male`. It is intentionally nullable so already-onboarded accounts are not forced back through onboarding.
- `phone_number` is stored in international format. **It is contact information only and is not unique** — two accounts, in the same company or in different ones, may hold the same number. Nothing uses `profiles.phone_number` as a key (no login, staff lookup or invite matching; no query filters on it, so there is no index). Recruiting links repeat applications by the phone number on the applications themselves, not by this column. The old partial unique index `profiles_phone_number_unique` (`202606180004`, rebuilt by `202606240006` as `where deleted_at is null`) is dropped by `202702200101_profiles_phone_not_unique.sql` (decided 2027-01-02, **운영 적용 끝 2027-01-02**): a cross-company rule let one mistyped number block another company's staff with no way for that company's admin to clear it, the duplicate error revealed which numbers were registered, and the text comparison was bypassed by a different hyphenation anyway.
- `last_used_organization_id` tracks the last organization the user actively signed into — used for multi-org routing so login returns to the right org. Nullable (NULL = first login or single-org user).
- Users may edit `name`, `birth_date`, `phone_number`, and `gender` later. The current `/account` UI surfaces `birth_date` and `gender` specifically so legacy accounts can fill missing profile fields without being forced back through onboarding.
- `preferred_language` is chosen during onboarding and becomes the user's top-priority locale after join.
- **Nationality + names (2026-10-22, `202610220006`, docs/product/41 §2):** onboarding's first screen collects
  `nationality` · `name_ko`(KR 필수) / `name_ja`(JP 필수) · `name_en` · `name_katakana`. `name` (shown in the app) is
  derived server-side: Korean → Japanese → English name. The DB only enforces format/length — the per-nationality
  rule lives in `validateIdentityNames()` and is re-checked in `submitOnboardingProfile` and `updateAccountProfile`.
  Existing rows stay null; the session flags `identityIncomplete` and `/mobile` shows a once-a-day fill sheet.
  **2026-11-11:** same-org members can no longer read these columns — colleagues read only `id` · `name` · `phone_number`
  (column grants, `202611110003`). Self / platform-admin full row: service role, or `read_profile()` from a user session.
- **Column privileges (2026-11-11, `202611110003_user_management_hardening.sql`):** `authenticated` may SELECT only `id, name, phone_number`
  and UPDATE only `preferred_language, theme_preference, bottom_nav_tabs, ops_calendar_mode`. Everything else (`hire_date`, `deleted_at`,
  `can_generate_report`, `birth_date`, identity names …) is server (service role) only. See 05-rls-permissions.md → profiles.
- `updateAccountProfile` saves and validates **only the fields that changed** (2026-11-11) — a language-only change no longer fails on a
  legacy-format phone or an empty gender.

`can_generate_report` (migration `supabase/migrations/202606130001_profile_report_access.sql`) is a
per-user override for the Todo **daily-report generator** (업무일지; free, template-based — no LLM).
Default `false`. The report
permission is `role != 'part_time_staff' OR can_generate_report = true`, so regular staff are covered
by the role check and never need the flag; it is toggled per-user by owner/office_admin in admin user
management for the few part-timers who work in a management capacity. See
`docs/engineering/05-rls-permissions.md` and `docs/product/18-todo-task-workflow.md` (2026-06-13).

`ops_calendar_mode` (2026-10-05, `202610050001_profile_ops_calendar_mode.sql`) remembers the user's last 판매 캘린더 view (`rolling` = 30일 / `monthly` = 월간), shared by `/admin/ops/calendar` and `/mobile/ops/calendar`. Written server-side (service-role, own row) when a calendar URL carries `mode`; read when it doesn't. See `docs/product/33-calendar-write-features.md` 「30일 · 월간 보기 기억」.

`ops_calendar_status_filter` (2026-11-26, `202611260002_profile_ops_calendar_status_filter.sql`, check: values ⊂ the four kinds) remembers the 판매 캘린더 「예약 표시」 filter, shared by PC and mobile. Same pattern as `ops_calendar_mode`: written server-side (service-role, own row) when the URL carries `show=`, read when it doesn't; not in the user's column UPDATE grant. See `docs/product/33-calendar-write-features.md` 「예약 표시 — 상태 필터」.

`bottom_nav_tabs` stores the user's customized mobile bottom-bar tabs (ordered ids, max 4 enforced in app logic). Added in `supabase/migrations/202606080001_profile_bottom_nav.sql`. The selectable pool is the current `mobileSidebarNavigation`: `home`, `calendar`, `cleaning`, `tasks`, `requests`, `attendance`, `announcements`, `board`, `suggestions`, `complaints`, `linen-return`, and `directory`. Unknown/stale ids are ignored by the resolver.

`hire_date` (migration `202607060001`) is self-entered by the employee from the "hire date missing"
screen (`src/components/attendance/leave-exception.tsx`, `missing` variant → `setAnnualLeaveBaselineAction`
in `src/app/mobile/attendance/leave/actions.ts`). It is the basis for annual-leave accrual — see
`annual_leave_baselines` below and `docs/product/26-annual-leave-workflow.md`. Admins can edit the
hire date and grant baseline from the leave balance drawer; salary-based targeting is additionally
enforced by the current leave workflow gates.

Language values:

```txt
ko
ja
en
```

Theme values (schema only — the app no longer reads or writes `theme_preference`; light-mode-only since 2026-06-08, dark mode deferred until post-launch):

```txt
system
light
dark
```

## memberships

Connects users to organizations.

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
user_id uuid not null references profiles(id)
role text not null              -- 0-J J6c 2단계부터 앱이 읽지도 쓰지도 않음(1단계 트리거가 단계에서 채움) · 3단계에서 지움
status text not null
team_id uuid references teams(id) on delete set null  -- added migration 202607140001; nullable = 미지정
-- 2026-10-23 (202610230007): trigger memberships_default_team fills an empty team_id on insert from the role
--   (field_manager · staff · part_time_staff → 현장, else 사무실); existing empty rows backfilled the same way.
joined_at timestamptz
left_at timestamptz  -- added 202610230004; 떠난(suspended · removed) 시각, active · invited 면 null (트리거)
created_at timestamptz
updated_at timestamptz
```

Last-owner guard (2026-11-11, `202611110003`; **0-J J3c `202612150101`: there is no owner role any more — it counts active admin-tier members (`tier = 'admin'`) that are not active platform operators; trigger columns `role, status, tier, organization_id`**; the text below describes the pre-J3c owner count): AFTER ROW trigger `memberships_enforce_last_owner` rejects (`last_owner`) any update/delete
that leaves an organization that still exists with zero active owners — including one statement changing several owner rows (it runs
after the statement and counts with the org row locked). Role/status changes and member deletes go through the service-role-only
transaction functions `apply_membership_change` / `delete_membership_atomic` (membership change + override revocation commit together). Manual status changes accept only `active` · `suspended` · `removed`
(`invited` is no longer settable by hand — it locked the login with no way to self-activate).

`team_id` (migration `202607140001`, **not yet applied**) links the membership to its 현장/사무실 team
(see `teams` above). Assigned/edited via `setMemberTeam` in `/admin/users/[id]`. `on delete set null`
so deleting a team un-assigns its members without deleting the people.

Role values:

```txt
owner
office_admin
cs_staff
field_manager
staff
part_time_staff
```

Developer/Super Admin is not stored as an organization membership role. It uses `platform_admins`.

Status values:

```txt
invited
active
suspended
removed
```

## teams

> **2026-10-28: 화면에서 안 쓴다.** 소속(현장 · 사무실)은 역할로 이미 정해져 사용자 관리 · 직원 목록에서 뺐고 바꾸는 액션
> (`setMemberTeam`)도 지웠다. 표 · `memberships.team_id` 값은 그대로 둔다(지난 이력 표시용, 되돌릴 수 있게).

**Phase 1 implemented (2026-07-14), migration `supabase/migrations/202607140001_teams.sql` — NOT yet
applied to the linked Supabase project.** Within-org 소속(현장/사무실) split. The org stays the tenant
boundary (see `docs/planning/01-decision-log.md` → 2026-07-14 "조직 모델 방향"); `teams` adds a
top-level field/office dimension per member, with room for named sub-teams later without another
migration.

```txt
id uuid primary key
organization_id uuid not null references organizations(id) on delete cascade
name text not null
kind team_kind not null        -- 'field' | 'office'
default_kind team_kind         -- 0-J J5: 회사의 기본 팀이면 field | office, 사용자가 만든 팀은 null. 회사 × 종류마다 하나(부분 유일 인덱스), kind 와 같아야(체크)
name_is_default boolean        -- 0-J J5: 생성 칸 = default_kind 있음 AND name = team_default_name(default_kind). 참이면 화면은 언어별 기본 이름, 거짓이면 name
created_at timestamptz not null default now()
updated_at timestamptz not null default now()
```

2026-12-11(`202612220101_j5_tier_teams_targets.sql`, 0-J J5): `kind` 는 근무 유형(현장 · 사무실) 뜻이라 사용자가 만든 팀도 가진다 — 그래서 「기본 팀」은
`default_kind` 칸으로 따로 둔다. 기존 팀은 회사 × 종류마다 기본 이름(`현장` · `사무실`, `team_default_name()`)과 같은 가장 오래된 팀만 채웠다(이름을 바꾼 팀 · 사용자 팀은 null).
`name_is_default` 는 생성 칸이라 이름을 바꾸면 저절로 거짓이 된다(쓰는 쪽이 깃발을 잊을 일 없음). 새 회사의 기본 팀은 첫 멤버십 때
`memberships_default_team()` 트리거가 `default_kind` 와 함께 만든다(기본 팀 → 그 종류의 가장 오래된 팀 → 새로 만들기 순, `on conflict` 로 동시에 들어와도 하나).

`team_kind` enum values:

```txt
field
office
```

Notes:
- Two default teams are seeded per existing org by the migration: `현장` (`kind='field'`) and `사무실`
  (`kind='office'`). Existing memberships are backfilled onto the default team matching their role
  (`field_manager`/`staff`/`part_time_staff` → 현장; everyone else → 사무실).
- Index: `teams_organization_id_idx (organization_id)`.
- RLS: SELECT for active org members; no write policies — writes go only through service-role server
  actions gated the same way as `memberships.manage_users` (`actorCanManageUsersInOrg`). See
  `docs/engineering/05-rls-permissions.md`.
- Phase 1 scope is schema + backfill + assignment/filter on the Users screen only. Team CRUD (creating
  sub-teams) and 근태/청소/대시보드 filters by team are later phases, not built yet.
- See `docs/product/01-user-roles.md` for how this relates to (and is independent of) role, and
  `docs/planning/06-current-status.md` / `01-decision-log.md` → 2026-07-14 for status.

## invite_codes

Invite codes for onboarding, especially part-time staff.

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
code text unique not null
name text not null
default_role text not null      -- 0-J J5 ⑦ 부터 서버가 tier 에서 고른 표시 역할 · J6c 2단계부터 앱이 안 씀(DB 트리거가 채움) · 3단계에서 지움
tier org_tier                    -- 0-J J5 ⑦ (null = 예전 코드 → DB 는 default_tier_for_role(default_role), J6c 2단계 앱은 사용 불가로 다룸)
employment_type text             -- 0-J J5 ⑦ hourly | salaried | null(나중에), 합류 때 책임자 이름으로 고용 이력
issued_by_user_id uuid references profiles(id) on delete set null  -- 0-J J5 ⑦ 책임자: 만든 사람 → 다시 켠 사람 · 회사 옮긴 사람(null = 멈춤)
expires_at timestamptz not null
max_uses integer not null
used_count integer not null default 0
is_active boolean not null default true
created_by_user_id uuid references profiles(id)
created_at timestamptz
updated_at timestamptz
```

Business rules (2026-06-18 planning baseline):

- Invite code resolves both `organization_id` and the signup-facing role category
- `owner` invite code: one-time use
- all other role categories: `expires_at = within 3 months`, `max_uses = 100` by default
- Invite-code management UI is deferred; initial org/owner/code bootstrap is manual DB/admin-script work
- **0-J J5 ⑦ (2026-12-14, `202612220103_j5_invite_tier.sql`)**: 초대는 역할 대신 단계(+ 고용 형태 선택). 쓰기 판정 트리거 `invite_codes_tier_guard`,
  켜기/끄기 · 지우기 RPC `set_invite_code_active` · `delete_invite_code`(service_role), 합류는 책임자 확인(i35 ②) 뒤 코드 단계 · 고용 이력 한 줄.
  `created_by_user_id` = 처음 만든 사람(안 바뀜), `issued_by_user_id` = 지금 책임자 — 17f §5 「J5 ⑦ 결과」.
- Additional organizations can be joined by reusing the same account and entering another valid invite code
- (2026-11-11) `expires_at` = the chosen day's **Tokyo** 23:59:59 (was UTC 23:59:59 → usable until 08:59 JST next day).
- (2026-11-11) A hand-typed code is normalized (upper-case, spaces → `-`) and must match `^[A-Z0-9][A-Z0-9-]{4,30}[A-Z0-9]$`
  (6–32 chars, same alphabet as auto codes); otherwise `invalid_code`.
- (2026-11-11) No direct `authenticated` / `anon` access at all (service role only). Join RPC rejects codes of a non-active organization.

## platform_admins

Platform-level admin access.

This is separate from organization memberships.

Fields:

```txt
id uuid primary key
user_id uuid not null references profiles(id)
role text not null
is_active boolean not null default true
created_at timestamptz
updated_at timestamptz
```

Role values:

```txt
developer_super_admin
```

Purpose:

- Create organizations during MVP
- Access all organizations for support/debugging
- Manage platform-level settings later

## audit_logs

Records important admin/platform actions.

**2026-12-07 — 활동 로그(「로그」) 바닥(`202612070101_activity_log_foundation.sql`, 2026-12-07 운영 적용 · 확인 끝).** 설계 · 결정:
`docs/product/57-activity-log.md`. 이 표가 회사 안 모든 기록(직원 · 시스템)을 담는다. 더한 칸:

```txt
actor_kind text not null ('user' | 'system')
actor_name text            -- 넣을 때 profiles.name (사람이 지워져도 남음)
system_source text         -- beds24 | auto_guide | cron | reservation_job | price_job
feature text not null      -- activity_log_feature_policies.feature
target_label text          -- 대상 이름(건물은 정규 이름)
changes jsonb not null default '[]' -- [{field, subject?, before, after}]
summary jsonb              -- {key, params}
result text not null default 'succeeded' ('succeeded' | 'failed')
error_code text
required_capability text   -- 민감 줄(그 기능 권한) — DB 가 정함
retention_class text not null ('money' | 'staff' | 'system') -- DB 가 정함
expires_at timestamptz not null  -- created_at + 7y / 2y / 1y — DB 가 정함
ip inet, user_agent text (≤512)  -- authenticated 에 열 권한 없음(대표 · 개발자만, 앱 서버가 거름)
group_key text             -- 1분을 넘어도 한 묶음(가격 작업 id · 웹훅 배달)
```

- 새 표 `activity_log_feature_policies(feature pk, retention_class, required_capability)` — `src/config/activity-log-features.ts` 의
  사본(service_role 읽기만).
- **`202612070501_activity_log_stage3_features.sql`(3단계, 2026-12-07 운영 적용 · 확인 끝):** 정책 표에 기능 15개 더함(26개) · `reservations` 를
  `money`(7년)로 · action 접두사 `staff_document.` · `checkin.` · `recruit.` 이중 확인 · 정책 없는 기능은 넣기 거절(예전 `other` 로 바꿔 넣기 → 모르면 막기).
- **`202612070601_activity_log_guest_privacy.sql`(손님 이름 보호, 2026-12-07, 커밋 `2f5304e6` · 운영 적용 필요):** 정책 표 `guest_messages` 의
  `required_capability = 'guest_messages.view'` + 쌓인 `guest_messages` 줄도 채움(고칠 수 없음 트리거의 좁은 예외 — 설정
  `foldy.activity_log_policy_fill` + 비어 있던 칸에 넣기만, 표 잠금 없음. 0701 보다 **먼저 따로** 적용).
  새 함수 `redact_activity_log_subject(p_organization_id uuid, p_subject text, p_actor_user_id uuid default null) returns integer`
  (security definer · `search_path = ''` · service_role 만 실행) — 그 회사 줄의 이름(대소문자 무시, 통째 · 부분)을 `[redacted]` 로:
  `target_label` · `summary.params` · `changes[].before/after/subject` · `metadata` 글자 값. 바뀐 줄 `metadata.redacted_at`. 2~200자 · 제어 문자 거절,
  실행한 사람은 그 회사 활성 대표여야 함. 가린 일은 `settings` · `activity_log.redact` 한 줄(`changes[{field:"redacted_rows", after:n}]`, 이름 없음).
  도우미 `activity_log_is_machine_key(text)`(id · 참조 · 키 · 시각 · 코드 키 — 가리지 않음, `backfill_ref` 포함) ·
  `activity_log_redact_text(text, text)` · `activity_log_redact_jsonb(jsonb, text)`(실행 권한 없음). 문서 57 §8-1.
- **`202612070701_activity_log_backfill.sql`(예전 기록 불러오기, 2026-12-07, 커밋 전 · 운영 적용 필요):** 새 함수
  `backfill_activity_log(p_organization_id uuid) returns integer`(security definer · `search_path = ''` · service_role 만 실행, 마이그레이션 끝에서
  모든 회사에 한 번) — 원본 표(근태 · 연차 · 교통비 · 급여 회차 · 청소 배정 · 자동화 설정 · 수리 · 발주 · 분실물 · 불만 · 공지 · 게시글 · 제안 ·
  가격 기록)의 사람 · 시각으로 지금과 같은 행동 키 줄을 넣는다. 모든 줄 `metadata.backfilled = true` · `metadata.backfill_ref` — 새 부분 유일 색인
  `audit_logs_backfill_ref_uidx (organization_id, (metadata->>'backfill_ref')) where metadata ? 'backfill_ref'` + `on conflict do nothing`(다시 돌려도 0줄),
  불러오기 밖의 넣기는 넣기 트리거가 두 키를 지움,
  `created_at` = 원래 시각. `audit_logs_fill_defaults` 를 다시 만들어 **트랜잭션 설정 `foldy.activity_log_backfill = 'on'` + `backfilled` +
  과거 시각**일 때만 `now()` 로 덮지 않는다(함수 안에서만 켜고 끔). 원본 매핑 · 건너뛴 것은 문서 57 §10.
- **`202612080101_activity_log_search_trgm.sql`(찾기 색인, 2026-12-08, 커밋 전 · 운영 적용 필요):** 새 GIN 색인
  `audit_logs_search_trgm_idx on audit_logs using gin (target_label, actor_name, action — extensions.gin_trgm_ops)`. 활동 로그 찾기의
  `ilike '%글%'` OR 세 칸을 같은 색인의 Bitmap Index Scan 3개 + BitmapOr 로 읽는다(쿼리 그대로). 흔한 글 · 1~2글자 글은 플래너가
  `audit_logs_org_created_id_idx` 최신순 읽기를 고른다(결과 같음). btree_gin 은 쓰지 않음(organization_id 는 다시 거름).
  로컬 5만 줄 드문 글 43.6ms → 0.04ms. 문서 57 §5.
- 트리거: `audit_logs_fill_defaults`(넣기 전, 기능 · 민감 키 · 보관 · 만료 · 시각(불러오기 예외, 0701) · 이름) · `audit_logs_immutable`(고치기 · 지우기 막음 —
  정리 함수 · 회사 삭제 · 사람 삭제 null · **이름 가리기(설정 `foldy.activity_log_redact` + 글자 칸 넷만 · `backfill_ref` 그대로, 0601)** ·
  **민감 키 채우기(설정 `foldy.activity_log_policy_fill` + null → 값만, 0601)** 만 통과) ·
  `audit_logs_no_truncate`. service_role 도 UPDATE · DELETE · TRUNCATE 권한 없음.
- FK `organization_id` → `organizations(id) on delete cascade`(이전 set null). 새 줄은 회사 필수 — CHECK 가 아니라 넣기 트리거(`audit_logs_fill_defaults`)가 막는다(옛 null 줄 UPDATE 가 FK set null 을 되돌리지 않게, 2026-12-07).
- 인덱스: `(organization_id, created_at desc, id desc)` · `(organization_id, feature, created_at desc)` ·
  `(organization_id, actor_user_id, created_at desc)` · `(expires_at)`. 옛 `(organization_id, created_at)` 는 지움.
- 정리: `purge_expired_activity_logs(p_batch)`(service_role) · pg_cron `activity-log-retention` `50 19 * * *`.
- 쓰기는 `src/lib/activity-log.ts`(`logActivity` · `logSystemActivities`) — 던지지 않음.

MVP does not need a full audit log UI, but important actions should be stored.

Fields:

```txt
id uuid primary key
organization_id uuid references organizations(id)
actor_user_id uuid references profiles(id)
action text not null
target_type text
target_id uuid
metadata jsonb
created_at timestamptz
```

Example actions:

```txt
organization.created
membership.role_changed
membership.deactivated
invite_code.created
request.deleted
reservation.manual_checkout_updated
platform_admin.used
attendance_month_finalize
attendance_month_reopen
linen_return_console_update
linen_return_console_delete
task_daily_report_slack_sent
```

Notes:

- `linen_return_console_update` / `linen_return_console_delete` (2026-07-30) come from the admin
  린넨 반품 console (`/admin/linen-return`). `target_type = linen_return_record`, `target_id` = the
  record id, and `metadata` holds the before/after (or pre-delete) snapshot — building, item lines +
  quantities, note, photo count — plus the original `registered_at` / `registered_by_user_id`
  evidence. There is no free-text reason field for these two actions; see
  `docs/product/19-linen-defect-workflow.md`.
- `task_daily_report_slack_sent` (2026-08-03) records a successful manual daily-report delivery to
  the configured single Slack channel. `target_type = daily_report`, `target_id = {user_id}:{Tokyo
  date}`, and metadata retains only `date` and `character_count`; it deliberately excludes the report
  body and Slack webhook URL.

- `organization_id` can be null for platform-level actions.
- Super Admin actions should be recorded.
- Important role and permission changes should be recorded.

## properties

Buildings, hotels, or standalone accommodations.

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
name text not null
display_name_ko text
display_name_ja text
display_name_en text
property_type text not null
address text
status text not null
external_provider text
external_property_id text
exclude_from_urgent_vacant boolean not null default false  -- 2026-12-07: 판매 캘린더 「임박 빈방」 기본 선택에서 뺌
exclude_from_sales_total boolean not null default false    -- 2026-12-07: 매출 합계에서 기본으로 뺌
created_at timestamptz
updated_at timestamptz
```

회사마다 건물 규칙(2026-12-07, `202612070002_org_building_rules.sql`): 위 두 칸은 예전 코드 상수(사노 · 오쿠보B)를 회사 데이터로 옮긴 것.
새 회사는 둘 다 false(규칙 없음). 바꾸는 곳은 설정 › 판매 캘린더(`ops_calendar.write`). 0-D 에서 `buildings` 로 옮긴다(17c §2-2).
규칙 전문: `docs/product/33-calendar-write-features.md` 「회사별 건물 · 방 규칙」.

## rooms

Rooms or units inside a property.

Migration: `supabase/migrations/202605240001_properties_rooms.sql`

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
property_id uuid not null references properties(id)
room_label text not null           -- canonical room label (e.g. "201", "A301")
status room_status not null        -- active | inactive
external_provider text             -- "beds24" for Beds24-synced rooms
external_room_id text              -- Beds24 unitId
external_minimum_stay integer      -- from Beds24 inventory API; null = unknown/unclassified
is_large boolean not null default false  -- 2026-12-07 (202612070002): 판매 캘린더 「큰방」(위로 정렬 · 강조선). 새 회사는 없음
created_at timestamptz
updated_at timestamptz
```

Status values (room_status enum):

```txt
active
inactive
```

Note: `external_minimum_stay` determines whether a Beds24 room is classified as active or inactive. Rooms with `external_minimum_stay < 50` are treated as active; `null` or `>= 50` are treated as inactive. This is used by `getActiveRoomLabels()` to decide which rooms render on the calendar.

## reservations

Beds24 reservation data used for calendar display.

Migration: `supabase/migrations/202605220001_reservations.sql`

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
property_name text not null        -- free text from Beds24 payload, not a FK to properties
room_label text not null           -- free text from Beds24 payload, not a FK to rooms
source text not null               -- channel name: "Booking.com", "Airbnb", "Direct", etc.
source_reservation_id text not null -- "{channelRef}::room::{label}" (+ "::bid::{beds24Id}" only on same-room group collision)
guest_name text not null
guest_count integer
check_in_date date not null        -- Beds24 firstNight date
check_out_date date not null       -- lastNight + 1 calendar day
status reservation_status not null
raw_payload jsonb                  -- original Beds24 webhook payload for recovery/debugging
                                   -- raw_payload.status keeps the Beds24 status. inquiry/request (3/5) are stored as status='confirmed'
                                   -- and excluded from operational reads by excludePendingInquiries() (2026-11-19, src/lib/beds24/reservation-status.ts)
guest_country text                 -- ISO 3166-1 alpha-2, upper-case. null = unknown (2026-12-17, 202701160101)
guest_country_source text          -- 'passport' > 'channel' > 'phone' > 'language' (guess). both null or both set
created_at timestamptz not null
updated_at timestamptz not null
unique (organization_id, source, source_reservation_id)
-- original_reservation_id text generated always as (split_part(source_reservation_id, '::room::', 1)) stored  (2026-10-16)
```

**칸 권한 (2026-11-20, `202611200003` — 운영 적용 완료 2026-11-20).** `authenticated` 는 칸 단위 select 만 갖는다 — `raw_payload` 와
`last_known_amount` 는 **서버 전용**(service_role)이다. `raw_payload` 를 고르거나 `excludePendingInquiries()` 로 거르는 조회는 서버 키 +
`organization_id` 조건으로 읽는다. **새 칸을 더하면** 사용자 클라이언트가 읽어야 할 때 `grant select (새칸) on public.reservations to authenticated;`
를 같은 마이그레이션에 넣는다(안 주면 그 칸을 고르는 사용자 조회가 permission denied). 칸 목록 · 경로: `docs/engineering/05-rls-permissions.md` → reservations.

**손님 나라 (2026-12-17, `202701160101` — 운영 적용 2026-12-17).** 판정은 `src/lib/guest-country.ts` 의 `guestCountryColumns(raw_payload)` 하나가 하고, 예약을
저장하는 두 길(웹훅 · 정합/백필)이 같이 쓴다. `BEFORE INSERT/UPDATE` 트리거 `reservations_zz_guest_country` 가 지킨다 — 약한 근거 · 빈 값은 저장된 나라를
못 바꾸고, 같은 근거의 새 값은 바꾼다. 방을 옮겨 줄이 새로 생기면 같은 Beds24 예약의 옛 줄에서 더 센 나라를 이어받는다. 같은 줄에 다른 Beds24 예약이
덮여 쓰이면 옛 나라를 버린다(나라 칸을 쓴 수정인지는 `reservations_zy_guest_country_named` 가 표시). 두 칸만 바뀌면 `updated_at` 은 그대로다.
CHECK 제약 셋: `reservations_guest_country_iso2`(대문자 두 글자) · `reservations_guest_country_source_known`(`passport` · `channel` · `phone` · `language` 만) ·
`reservations_guest_country_pair`(두 칸은 함께 비거나 함께 찬다).
`authenticated` 에는 주지 않은 **서버 전용** 칸이다. 과거 채우기: `scripts/dev/guest-country-backfill.ts`. 규칙: `docs/product/59-guest-country.md` §3.
같은 방식의 칸 권한: `job_applications`(2026-12-03 `202612030101` — `authenticated` 는 실시간 신호 칸 `id · organization_id · status · updated_at` 만,
아래 「2026-12-03 채용 점검 수정」).

Status values (reservation_status enum):

```txt
confirmed
checked_in
checked_out
cancelled
no_show
```

Notes:
- property_name and room_label are free text (not FKs) because Beds24 sends string labels. The `properties` and `rooms` tables are maintained in parallel for room master management but are not enforced as FKs here.
- check_out_date uses exclusive semantics: guest checks out on check_out_date morning, not the night before.
- Cancelled and no_show reservations are excluded from all calendar renders and counts.
- source_reservation_id may encode room assignment as "{originalId}::room::{label}" to support multi-room bookings under the same unique constraint.
- `{originalId}` is the channel reference (`apiReference` first), so a Beds24 **group** booking (one channel reference, one Beds24 booking per room linked by `masterId`) shares it across rooms. "Same booking" is decided only by the Beds24 own id in `raw_payload` (`bookId` → `id`), never by the key prefix. If two different Beds24 bookings of one group land on the same room label, the later one is stored as `"{originalId}::room::{label}::bid::{beds24Id}"` (2026-10-01). See `docs/engineering/01-beds24-integration.md` → "2026-10-01 Group (multi-room) bookings".
- Realtime is enabled on this table (migration `202605260002_enable_reservations_realtime.sql`).

## beds24_webhook_events

Observability log for Beds24 reservation ingestion. Records every inbound webhook batch and every reconciliation run with its processing result, so a dropped or never-delivered webhook is detectable instead of silently missing. See `docs/product/15-reservation-calendar.md` → "Webhook Reliability".

Migration: `supabase/migrations/202606100001_beds24_webhook_events.sql`

Fields:

```txt
id uuid primary key
organization_id uuid references organizations(id) on delete set null  -- nullable: webhook may fail to resolve org
trigger_source text not null            -- 'webhook' | 'reconciliation' (CHECK constrained)
http_status integer
processed_count integer not null        -- bookings in the batch / rows fetched by reconciliation
succeeded_count integer not null
failed_count integer not null
modes text[] not null                   -- per-result processing modes (upserted, missing_required_fields, ...)
booking_summary jsonb not null          -- compact [{bookId,status,mode}] (webhook) or window/skip summary (reconciliation)
error_message text
received_at timestamptz not null
created_at timestamptz not null
```

Notes:
- This is platform/operational data, not org business data: readable only by platform admins, writable only by the service role (webhook + cron paths).
- `booking_summary` is intentionally a compact summary, NOT the full raw payload — enough to trace a specific reservation without storing bulk PII. The full payload still lives in `reservations.raw_payload` for recovered rows.
- Written by `src/lib/beds24/webhook-events.ts` from the webhook route and the reconciliation route; logging failures are swallowed and never block the ingestion response.
- **보관 기간(2026-12-07, `202612070004_beds24_webhook_events_retention`, 운영 적용 완료 2026-12-07):** 매일 도쿄 04:40 pg_cron `beds24-webhook-events-retention` 이 `public.prune_beds24_webhook_events(30, 180, 50000)` 을 부른다 — 30일 지난 줄의 `raw_payload` · `content_type` 을 비우고(줄은 남김), 180일 지난 줄을 지운다. 한 번에 각 50,000줄까지(밀리면 다음 날). 회사 구분 없이 표 전체. 함수는 service_role 만(anon · authenticated 실행 권한 없음). 부분 인덱스 `beds24_webhook_events_raw_received_idx (received_at) where raw_payload is not null`. 저장 원문 상한(20,000자, `capRejectedBody`)은 2026-11-26 부터 앱이 건다.

## cleaning_sessions

Cleaning timer and completion records.

Migrations: `supabase/migrations/202605210001_cleaning_sessions.sql`,
`supabase/migrations/202607150001_cleaning_sessions_admin_force_complete.sql`,
`supabase/migrations/202610210005_cleaning_closed_without_cleaning.sql`,
`supabase/migrations/202611020010_cleaning_shared_rooms.sql`

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
staff_user_id uuid not null references profiles(id)
room_label text not null          -- canonical "PropertyName RoomLabel" string, not a FK
task_label text not null          -- task type key (checkout_cleaning, simple_cleaning, long_stay_cleaning)
status cleaning_status not null
cleaning_date date not null       -- JST operating date (Asia/Tokyo)
started_at timestamptz not null   -- 시작 시각. 작업자(authenticated) insert 는 트리거가 now() 로 덮는다(202611260003)
completed_at timestamptz          -- 작업자 진행 중 → 완료/취소 전이 때 트리거가 다시 계산(아래 「시각 서버 고정」)
duration_seconds integer          -- 〃. 작업자는 그 밖에 시작 · 끝 · 소요를 바꾸지 못한다(42501)
notes text
completed_by_admin uuid references profiles(id) on delete set null  -- admin id when force-completed on
                                                                     -- behalf of staff (202607150001); null
                                                                     -- for normal self-completion
admin_complete_snapshot jsonb  -- 강제 완료가 덮어쓰기 직전 값(202611250003, 대리 완료 취소용). null 이면 취소 불가.
                               -- applied = { staff_user_id, started_at, completed_at, notes } — 강제 완료가 쓴 값.
                               --   notes 도 비교한다(완료 뒤 메모가 바뀌면 취소 불가, notes 없는 예전 모양은 읽지 않음).
                               -- { v:1, created:true, applied } = 관리자가 새로 만든 기록(취소 = 삭제) ·
                               -- { v:1, created:false, status, staff_user_id, started_at, completed_at, duration_seconds,
                               --   notes, completed_by_admin, applied } = 기록을 덮어씀(취소 = 직전 상태로 복원 —
                               --   진행 중 또는 끝난 시각 모름 완료. 이 두 모양만 받는다).
                               -- 읽기 · 쓰기: src/lib/cleaning-force-complete-undo.ts. 취소 · 직원 다시 열기 때 null.
                               -- 트리거 cleaning_sessions_admin_complete_guard: authenticated 가 이 칸이나
                               --   completed_by_admin 을 null 아닌 값으로 넣거나 바꾸면 42501(비우기는 허용).
                               --   서버 액션(service-role)만 쓴다. 배포 = 운영 마이그레이션 먼저, 그다음 코드(대비 길 없음).
closed_without_cleaning boolean not null default false  -- 청소 배정 「처리 끝」이 남긴 기록(청소 안 함,
                                                         -- 202610210005). 담당자 = 누른 관리자, 소요 0
room_key text                     -- 실제 방 키(배정 cleaning_assignments.room_key 와 같은 모양, 202611020010).
                                  -- 앱이 넣는다. 비어 있으면(예전 기록) room_label 로 본다
created_at timestamptz not null
updated_at timestamptz not null
```

시각 서버 고정(2026-11-26, `202611260003_cleaning_timing_guard_and_org_id_locks.sql`) — 트리거
`cleaning_sessions_timing_guard`(BEFORE INSERT · UPDATE, 함수 `enforce_cleaning_session_timing()`). 허용 목록(`service_role` ·
`postgres` · `supabase_admin`)은 `202611250003` 가드와 같고 그대로 통과(관리자 강제 완료 · 완료 취소 · 처리 끝 · 2분 되돌리기). 그 밖 역할:

- insert: `started_at := now()`, `completed_at` · `duration_seconds` 가 있으면 42501.
- update 진행 중 → 완료/취소: 보낸 값 대신 `sessionCloseFields` 와 같은 규칙으로 덮는다 — 지난 날(`cleaning_date` < 도쿄 오늘)
  완료 = 끝 `started_at` · 0초, 지난 날 취소 = 끝 `now()` · 0초, 오늘 = 끝 `now()` · `round(now() - started_at)` 초.
- 그 밖 update: `started_at` · `completed_at` · `duration_seconds` 변경 42501. `started_at` 은 어떤 update 로도 못 바꾼다.
- update 로 `staff_user_id` · `cleaning_date` · `room_label` · `room_key` · `task_label` · `closed_without_cleaning` 변경 42501(같은 값은 허용).

`organization_id` 는 바꿀 수 없다 — 트리거 `cleaning_sessions_forbid_org_change`(202611260003, 모든 역할).

Status values (cleaning_status enum):

```txt
in_progress
completed
cancelled
```

2인 방 — 각자 기록 (`202611020010_cleaning_shared_rooms.sql`, 2026-11-02 청소 점검 C1):

- 부분 유니크 인덱스 `cleaning_sessions_one_per_user_room_day_idx` — (조직 · 운영일 · `coalesce(room_key, room_label)` · 직원),
  `status in (in_progress, completed)` 이고 처리 끝이 아닌 기록. 한 사람은 그날 한 방에 기록 하나.
- 트리거 `cleaning_sessions_room_capacity`(`cleaning_sessions_enforce_room_capacity`, security definer) — 진행 중 · 완료 기록을 넣거나
  담당 · 날짜 · 상태를 바꿀 때 방마다 advisory lock 을 잡고 본다: 「처리 끝」 방이면 누구든 `cleaning_room_full`(detail resolved).
  그날 그 방(`cleaning_assignments.room_key`)에 배정된 사람이면 통과(배정된 자리는 그 사람 몫). 배정 안 된 사람(배정 없는 방 포함)은
  그 방에 다른 사람 기록이 하나라도 있으면 `cleaning_room_full`(detail taken). 같은 방 묶기: `coalesce(room_key, room_label)` 이 같거나
  `room_label` 이 같으면 같은 방. 같은 사람이 상태만 바꾸는 경우(끝내기 · 되돌리기 · 시각 채우기)는 다시 보지 않는다. `room_label` ·
  `room_key` 만 바뀌는 UPDATE(라벨 정리 스크립트)도 보지 않는다. 앱 판정은 `roomRecordDecision`(`src/lib/cleaning-assign/room-key.ts`)
  하나 — 직원 시작(`startSessionCore`)과 관리자 강제 완료(`pickForceCompleteTarget`)가 같이 쓴다. 트리거 오류는 detail 로 구분한다:
  `resolved` → 화면 「처리 끝 방」(`room_resolved`), `taken` → 「이미 처리된 방」. 다른 유니크 위반은 「이미 처리됨」으로 감추지 않는다.
- 「처리 끝」 기록(`closed_without_cleaning`)은 검사 없이 같은 방 잠금만 잡는다 — 처리 끝 뒤의 시작은 막히고, 이미 청소 중인 방을 처리 끝으로
  두는 것은 막지 않는다(그 사람은 끝내기를 그대로 할 수 있다). 배정을 못 읽으면 청소 화면은 2인 방 내 몫을 숨긴다(안전한 쪽 — 오늘 내 방에서
  시작할 수 있다).
- `room_key` 는 앱이 객실 카탈로그로 만든다. **카탈로그 읽기 오류면 시작 · 강제 완료를 막는다**(틀린 키가 기록에 남지 않게). 객실 마스터가
  없는 조직(행 0개)은 예전처럼 라벨에서 만든다.
- 배포 순서(2026-11-02 결정): 이 마이그레이션을 **앱보다 먼저**, 둘 다 **청소가 없는 밤에** 적용 · 배포한다. 배포 전에 생긴 그날 기록
  (`room_key` 없음)이나 예전 앱 인스턴스가 넣는 기록은 키가 비어 들어가 — 트리거가 같은 라벨로는 묶지만 아라키초 쉬는 계정 라벨(`401_2_2`)은
  못 묶고, 2인 방 두 번째 배정자를 배정으로 못 알아본다. 밤에 하면 그날 기록이 없어 이 틈이 생기지 않는다. 지난 날 기록(키 없음)은 앱
  판정(`sameRoomRecords` 가 라벨에서 키를 만든다)이 묶는다.
- `cleaning_assignments` 트리거 `cleaning_assignments_cancelled_day` — 그날 일정을 관리자가 취소한 사람
  (`cleaning_shift_applications.cancelled_at`)에게 배정을 넣지 않는다(`cleaning_day_cancelled`). 살리는 길은 「다시 넣기」(취소를 먼저 푼다).

Note: room_label and property are stored as free text rather than FKs to properties/rooms tables because cleaning sessions predate the room master and must survive property data changes. The room master (properties/rooms tables) is used for display and filtering but is not enforced as a FK here.

Note: `cleaning_date`'s default expression (migration `202605210002`) computes the operating date via
`(now() at time zone 'Asia/Seoul')::date`. This is not a bug — Seoul and Tokyo share the same UTC+9
offset with no DST — but the label is inconsistent with the rest of the codebase's `Asia/Tokyo`
convention (`cleaningOperatingTimeZone` in `src/lib/cleaning.ts`, etc). Left as-is (an already-applied
migration; behavior is correct) — noted here so it isn't mistaken for a timezone bug during review.

Admin force-complete (`forceCompleteCleaningSession` in `src/app/admin/cleaning/actions.ts`) and the
cleaning-assignment 「처리 끝」 (`holdRoom` kind `resolved` in `src/app/admin/cleaning-assign/actions.ts`,
which also sets `closed_without_cleaning = true`) are the only write paths that set `completed_by_admin`.
Admin undo (`undoForceCompleteCleaningSession`, 2026-11-25) restores it to its previous value (usually null) — today's
force-completed rows with an `admin_complete_snapshot` are restored from it, or hard-deleted when the admin had
created the row. The undo writes only when the row's `updated_at` still equals the value the console saw
(`expectedUpdatedAt`, compared to the microsecond) — edits made after the panel opened are never overwritten. The staff 2-minute reopen (`reopenSessionCore` → `sessionReopenFields()`) also clears both columns (see docs/product/07-cleaning-workflow.md → 「대리 완료 취소」).
`closed_without_cleaning` rows are excluded from per-person numbers (transport reimbursement buildings,
field activity, payroll cleaning detail, monthly comparison, 「내 오늘 청소」, 청소 현황 직원별 요약) and
their duration is hidden (not averaged); `releaseHold` deletes them on undo. See `docs/product/07-cleaning-workflow.md` →
"2026-07-14 어드민 청소 대시보드 — 백엔드 연동".

## maintenance_reports

Maintenance/field issue records.

Migrations: `supabase/migrations/202605210007_maintenance_reports.sql`,
`supabase/migrations/202605210008_request_images.sql`,
`supabase/migrations/202607090003_reservation_calendar_linking_and_notes.sql`,
`supabase/migrations/202607160001_maintenance_backend.sql` (2026-07-14 백엔드 연동)

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
reported_by_user_id uuid not null references profiles(id)
room_label text not null           -- free text, matches cleaning_sessions.room_label pattern
is_building_only boolean not null default false  -- 객실 없는 건물 단위(공용부) 신고
property_name text                 -- 건물명 스냅샷
reservation_id uuid references reservations(id) on delete set null
guest_name text                    -- reservation-linked guest snapshot
issue_title text not null
description text
category maintenance_category not null default 'other'
priority maintenance_priority not null default 'normal'
status maintenance_status not null default 'open'
image_urls text[] not null default '{}'            -- 신고 사진 (≤5)
resolution_image_urls text[] not null default '{}' -- 완료(수리 후) 사진 (≤5, 선택)
resolution_memo text               -- 처리 메모 (신고 시 description과 별개)
completed_at timestamptz           -- closed/cancelled 로 갈 때 기록, 재오픈 시 null
completed_by uuid references profiles(id) on delete set null   -- 완료/무효를 처리한 사람
completed_by_admin boolean not null default false               -- 관리자 예외 개입으로 종료됐는지
cleaning_session_id uuid references cleaning_sessions(id)  -- set when created during active cleaning
created_at timestamptz not null
updated_at timestamptz not null
```

Status values (maintenance_status enum) — **4-state as of 2026-07-14**:

```txt
open
in_progress
closed
cancelled
```

> **`resolved`는 폐기됐다** (2026-07-14). 현장이 "해결"과 "완료"를 구분할 수 없었고 두 상태가 실질적으로
> 같게 쓰였다. 마이그레이션 `202607160001`이 기존 `resolved` 행을 `closed`로 옮긴 뒤 enum을 재생성한다
> (되돌릴 수 없음). 대신 `cancelled`(무효)가 추가됐다 — 잘못된·중복 신고를 하드 삭제하는 대신 감사 흔적을
> 남기기 위해서다.

Priority values (maintenance_priority enum): `low` / `normal` / `high` / `urgent`.

Category values (maintenance_category enum, 10종): `electric` / `water` / `air_conditioning_heating` /
`wifi` / `furniture` / `appliance` / `cleaning_condition` / `supplies` / `damage` / `other`.
모바일 폼의 기존 8종(hvac / lock / internet / amenities …)은 **UI에만 있었고 저장된 적이 없어서**
(서버 액션이 `formData`의 category를 읽지 않았다) 데이터 마이그레이션 없이 교체했다.

Notes:

- Room is stored as free text `room_label` (same pattern as cleaning_sessions). There is no
  property_id or room_id FK. When created from an active cleaning session, `cleaning_session_id` is
  set automatically. When created from the reservation calendar linked action, `reservation_id` and
  `guest_name` can be stored as optional context snapshots after the server re-validates that the
  reservation belongs to the same organization and matches the selected property / room.
- **`property_name`은 2026-07-14까지 마이그레이션 없이 원격 DB에만 존재했다** (대시보드 SQL로 직접 추가된
  것으로 보인다). `202607160001`이 `add column if not exists`로 따라잡는다 — 그 전에는
  `supabase db reset`을 하면 모바일 신청이 깨졌다.
- **파생 값은 저장하지 않는다.** "재실 중"(연동 예약이 오늘(Tokyo)을 덮는지)과 "오래된 미해결"
  (`open` + 접수 후 72h 초과, `MAINTENANCE_AGING_HOURS`)은 조회 시 계산한다 —
  `src/lib/admin-maintenance.ts`.
- **완료 사진은 별도 폴더**에 올라간다: `{orgId}/maintenance-resolutions/{reportId}/{file}`
  (신고 사진은 `{orgId}/maintenance-reports/…`). 같은 `request-images` 버킷이며, storage RLS 정책의
  폴더 화이트리스트에 추가돼 있다.

## lost_items

Lost and found records.

Migrations: `supabase/migrations/202605210006_lost_items.sql`,
`supabase/migrations/202607090003_reservation_calendar_linking_and_notes.sql`,
`supabase/migrations/202607170001_lostfound_return.sql` (반환 처리 백엔드),
`supabase/migrations/202607180001_lostfound_console.sql` (어드민 콘솔 스키마 + 자동 생애주기,
**적용 완료 2026-07-16, MCP**)

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
reported_by_user_id uuid not null references profiles(id)
room_label text not null           -- free text, matches cleaning_sessions.room_label pattern
property_name text                 -- optional building snapshot for reservation-linked create
reservation_id uuid references reservations(id) on delete set null
guest_name text                    -- reservation-linked guest snapshot
item_name text not null
found_at timestamptz not null
status lost_item_status not null
image_urls text[] not null default '{}' -- 등록 사진
memo text                          -- 등록 메모
cleaning_session_id uuid references cleaning_sessions(id)  -- set when created during active cleaning
handling_memo text                 -- 현장 처리 메모 (2026-07-15). 등록 memo와 별개
handling_image_urls text[] not null default '{}'  -- 처리 증빙 사진 ≤5 (2026-07-15)
handled_at timestamptz             -- 마지막 처리 시각 (2026-07-15)
handled_by uuid references profiles(id) on delete set null  -- 마지막 처리자 (2026-07-15)
handled_by_admin boolean not null default false  -- 어드민 예외 개입 여부 (2026-07-15)
category lost_item_category not null default 'other'      -- 품목 분류 (2026-07-16)
return_method lost_return_method                            -- 반환 방식: delivery/pickup (2026-07-16)
return_tracking_no text                                     -- 배송 송장번호 (2026-07-16)
hold_until date                                              -- 보관 연장 시 새 폐기 예정일 (2026-07-16)
hold_reason text                                             -- 보관 연장 사유 (2026-07-16)
created_at timestamptz not null
updated_at timestamptz not null
```

Status values (lost_item_status enum — `returned` added 2026-07-15):

```txt
registered
stored
disposal_scheduled
disposed
returned            -- 손님에게 전달 완료 (종결). enum ADD VALUE (제거 없음)
```

New enums (2026-07-16, migration `202607180001_lostfound_console.sql`):

```txt
lost_item_category: electronics | wallet | accessory | clothing | document | bag | umbrella
                   | toiletry | other                                              -- 9 values
lost_return_method: delivery | pickup                                              -- 2 values
```

반환은 별도 `retrieved_*` 컬럼이 아니라 `status = 'returned'` + `handled_*`로 남는다. 종결 상태는
`returned` 또는 `disposed` 둘이며, 이 상태에서 모바일 상세는 처리 이력을 보여준다. `property_name`,
`reservation_id`, `guest_name`은 예약 연동 create의 선택적 컨텍스트 스냅샷이고 `room_label`이 여전히
주 위치 필드다.

### Automated lifecycle functions (2026-07-16, applied remotely via MCP)

Migration `202607180001_lostfound_console.sql` also defines two `SECURITY DEFINER` functions, scheduled
daily via pg_cron (Tokyo-anchored, UTC `15:05`/`15:15`):

- `public.lostfound_auto_dispose()` — active (registered/stored/disposal_scheduled) rows whose due date
  (`hold_until` else `found_at + 14 days`, Tokyo date) has passed are set to `status = 'disposed'`
  (`handled_at = now()`, `handled_by = null` = system auto-dispose, `handled_by_admin = false`); rows
  within 3 days of the due date are bumped to `disposal_scheduled`.
- ~~`public.lostfound_auto_purge()`~~ — **removed 2026-11-26 (`202611260004`, function + `lostfound-auto-purge` job dropped).**
  It deleted rows but left their photos in storage. The purge now runs in the app: Vercel Cron
  `/api/lost-found/purge` (daily UTC `15:15`, `src/lib/lost-found-purge.ts`) hard-deletes `status = 'disposed'` rows whose
  disposal date (`handled_at`, Tokyo) + 90 days is before Tokyo today — photos first (`request-images`, only that
  record's `lost-items/{id}/` · `lost-found-handling/{id}/` folders), then the row (`status = 'disposed'` guard).
  A row whose photo removal fails stays for the next run. Max 200 rows per run.

Both bypass RLS by design (cron has no org/session context) and instead scope purely by `status` and
Tokyo date. See `docs/engineering/05-rls-permissions.md` → `lost_items` for the RLS-bypass note, and
`docs/product/09-lost-found-workflow.md` → "대시보드 분실물 관리 콘솔" for the full policy.

## reservation_internal_notes

> `organization_id` 는 바꿀 수 없다 — 트리거 `reservation_internal_notes_forbid_org_change`(`forbid_organization_id_change()`, 202611260003, 모든 역할 · 42501).

Per-reservation internal operator memo used by the admin reservation calendar inspector.

Migration: `supabase/migrations/202607090003_reservation_calendar_linking_and_notes.sql`

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id) on delete cascade
reservation_id uuid not null references reservations(id) on delete cascade
updated_by_user_id uuid references profiles(id) on delete set null
note text not null
created_at timestamptz not null default now()
updated_at timestamptz not null default now()
unique (organization_id, reservation_id)
```

Notes:
- One note row per reservation per organization.
- Empty save from the admin calendar deletes the row instead of storing blank text.
- **Conditional writes (2026-11-12):** the client sends the `updated_at` it last saw (`null` = no row). The server updates /
  deletes only `where updated_at = <seen>`, and inserts only when no row exists (unique violation → conflict). Zero rows →
  `conflict` + the current value; the UI never overwrites silently. Rules: `src/lib/reservation-note-sync.ts`.
- This table is operational metadata owned by Foldy, distinct from Beds24 reservation source data.
- Read access is intentionally broader than write access: all active organization members can read
  the note, while create / update / delete requires the `admin_web.access` capability (2026-11-12,
  `202611120001_reservation_notes_capability.sql`; before that a role list).

## order_requests

Free-text supply/amenity requests. Multiple items per request stored as JSONB.

Migrations: `202606010001_order_requests.sql`, `202606010002_order_requests_delivery_date.sql`, `202606020001_order_requests_delivery_range.sql`, `202607190001_orders_console.sql`

Fields:

```txt
id                    uuid primary key default gen_random_uuid()
organization_id       uuid not null references organizations(id) on delete cascade
reported_by_user_id   uuid not null references profiles(id) on delete restrict
building_name         text not null
room_label            text not null default '-'
title                 text not null
description           text
reason                text
urgency               order_request_urgency not null default 'normal'
status                order_request_status not null default 'requested'
items                 jsonb not null default '[]'    -- array of {id, name, quantity, link, memo, imageUrls?}
delivery_date         date                            -- single delivery date; populated at ordered transition
delivery_start_date   date                            -- range start (mutually exclusive with delivery_date)
delivery_end_date     date                            -- range end; constraint: start <= end, both null or both set
admin_memo            text                            -- admin exception-handling memo (e.g. reject reason,
                                                        -- status-correction memo); added by 202607190001;
                                                        -- distinct from the requester-facing reason/description
created_at            timestamptz not null default now()
updated_at            timestamptz not null default now()
```

Constraint: `order_requests_delivery_range_valid` ensures delivery_start_date and delivery_end_date are either both null or both set with start <= end.

Enums:

```txt
order_request_status:  requested | approved | ordered | received | closed
order_request_urgency: normal | high
```

Note: per-transition audit columns are not in the MVP schema. The `status` enum value tracks workflow state. Per-item photo URLs are stored inside `items[].imageUrls` within the JSONB column. `admin_memo` (added 2026-07-19, part of the `/admin/orders` operations-console rebuild) is nullable and RLS policies are unchanged by the migration; the admin console (`getAdminOrders`, `src/lib/admin-orders.ts`) displays the DB `received` status as `ordered` (an inactive step) and does not surface a distinct `received` state in the UI.

## announcements

> `organization_id` 는 바꿀 수 없다 — 트리거 `announcements_forbid_org_change`(`forbid_organization_id_change()`, 202611260003, 모든 역할 · 42501).

Internal notices.

Migrations: `202605100001_announcements.sql`, `202605100003_announcement_images.sql`, and related hardening migrations.
2026-11-12(`202611120003_announcements_hardening.sql`): 표 모양은 그대로, 로그인 사용자의 직접 쓰기 권한 회수 · 초안/보관 읽기 제한.
2026-12-11(`202612170101_j4_rls_capabilities.sql`, 0-J J4): 대상 = 단계 · 고용 형태 · 팀 세 칸(비어 있지 않은 칸끼리 AND, 칸 안은 OR — `is_announcement_target` ↔
`src/lib/announcement-target.ts`). 지난 공지는 `target_roles` 에서 옮김. 대상 지정(`target_scope = roles`)이면 세 칸 중 하나 이상(체크). 자세히 17f §5 「J4 결과」.
2026-12-11(`202612220101_j5_tier_teams_targets.sql`, 0-J J5): `target_team_snapshot` — 팀을 지워도 `target_team_ids` 에 id 가 남고(R-J9) 스냅샷에 마지막 이름이 남는다.
화면: 살아 있는 팀은 지금 이름(`name_is_default` 면 언어별 기본 이름), 없는 팀은 「(삭제됨) 스냅샷 이름」. 트리거 `announcements_sync_target` 가 저장마다 다시 계산
(살아 있는 팀 → 새 항목, 지운 팀 → 이전 항목). 기존 공지는 살아 있는 팀만 채움. 지운 팀 id 가 든 공지도 다시 저장된다(같은 회사 검사는 새로 더한 id 만).
받는 사람 수: `count_announcement_recipients(org, scope, tiers, employment_types, team_ids, announcement_id default null)` — 새 공지는 부른 사람, 고치는 공지는 같은 회사 공지의 작성자를 뺀다(판정은 `is_announcement_target` 과 같은 `announcement_target_member_matches` 하나). 자세히 17f §5 「J5 결과(DB)」.
2026-12-13(J5 ⑤⑥, 커밋 전 · 스키마 변경 없음): 새 작성 창 저장은 `target_tiers` · `target_employment_types` · `target_team_ids` 만 채우고 `target_roles = '{}'` — 옛 앱 · 되돌리기 스크립트는 새 공지의 역할 정보를 못 본다(되돌릴 때 새 공지는 「대상 지정 · 역할 없음」이 됨). 화면 대상 글자는 `target_team_snapshot` 으로 지운 팀 이름을 그린다.
공지를 지우거나 게시 중 공지를 내리면(보관 · 초안으로) `notifications`(source_type `announcement`)의 그 공지 행도 서버가 지운다.

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
title text not null
content text not null
created_by_user_id uuid not null references profiles(id)
target_scope text not null
target_property_ids uuid[]
target_roles text[]                    -- 0-J J4(2026-12-11)부터 판정에 안 씀 · J6c 2단계부터 앱이 읽지도 쓰지도 않음(기본값 '{}') · 3단계에서 지움
target_tiers org_tier[] not null default '{}'               -- 0-J J4: 대상 단계(칸 안은 OR)
target_employment_types text[] not null default '{}'        -- 0-J J4: hourly | salaried(회사 시간대 오늘의 고용 형태 이력)
target_team_ids uuid[] not null default '{}'                -- 0-J J4: 같은 회사 팀(트리거가 확인 — J5 부터 이번에 새로 더한 id 만)
target_team_snapshot jsonb not null default '[]'            -- 0-J J5: [{id, name, kind, default_kind, name_is_default}] 마지막 저장 때 팀(트리거만 씀)
is_important boolean not null default false
is_pinned boolean not null default false
show_popup_on_app_open boolean not null default false
popup_until timestamptz
allow_comments boolean not null default true
status text not null default 'draft'   -- draft | published | archived
image_urls text[] not null default '{}' -- up to 5 announcement images in announcement-images bucket
published_at timestamptz
archived_at timestamptz
created_at timestamptz
updated_at timestamptz
```

## attachments (not implemented)

Note: The shared `attachments` table design was planned but not implemented. All feature tables (lost_items, maintenance_reports, order_requests, announcements) store image URLs directly in an `image_urls text[]` column. This is the current production approach.

File limits per feature:

```txt
lost_item images: max 5
maintenance_report images: max 5
order request per-item images: max 5 per item
announcement images: max 5
```

Storage buckets:

```txt
request-images   -- shared image bucket; path: {org_id}/{request_type}/{request_id}/{filename}
                 -- folder whitelist (storage RLS, 2026-11-20 202611200005): one function
                 -- public.request_image_folder_allows(folder, role) holds the list; the upload policy calls it.
                 -- code source of truth: src/lib/request-image-folders.ts (test keeps them equal)
                 -- all active members (part_time_staff included): lost-items, lost-found-handling,
                 --   maintenance-reports, maintenance-resolutions, order-images, linen-returns,
                 --   suggestion-images, attendance-corrections, board-posts, board-comments,
                 --   task-images, task-update-images (part-time exclusion removed 2026-11-24 202611240001)
                 -- select (2026-11-24 202611240001, NOT yet applied to production — app code first): only my own
                 --   uploads (owner_id = auth.uid()) from the last hour (created_at), 4-part path. So a browser
                 --   remove() can delete = delete policy ∩ select = my fresh, unsaved photos only. Deleting other
                 --   people's photos stays server (service role). Public URL reads bypass RLS.
                 -- server (service role) only, not in the list: bug-reports, complaint-images,
                 --   complaint-comment-images. 5-part paths (transport, annual leave) have own policies.
                 -- details: docs/engineering/05-rls-permissions.md 「2026-11-20 request-images 폴더 되살리기」
                 -- PRIVATE from 2026-11-27 (202611270001, applied to production 2026-11-29). Stored values stay
                 --   public-URL-shaped; screens draw requestImageSrc() → /api/request-images/{path}, which checks
                 --   org membership (+ uploader = storage.objects.owner_id via service-role-only
                 --   public.request_image_owners(text[]) (202611270002) / attendance.manage / leave.approve for
                 --   attendance-corrections and annual-leave-requests; task / task-update / suggestion photos need a
                 --   row the user can read under RLS or the uploader; bug-reports need the reporter / bug.review) and 302s to a 5-minute signed URL
                 --   (?as=json → 200 {url} for the app). 05-rls 「request-images 비공개 버킷」
announcement-images -- announcement images (private since 2026-12-08, read via /api/announcement-images)
                 -- path: {org_id}/{announcement_id}/{filename}
```

## announcement_reads

Read tracking. 신원 칸(`user_id` · `announcement_id` · `organization_id`)은 UPDATE 로 바꿀 수 없다(트리거
`announcement_reads_immutable_identity`, `202611120003_announcements_hardening.sql`).

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
announcement_id uuid not null references announcements(id)
user_id uuid not null references profiles(id)
read_at timestamptz not null
```

## announcement_comments

Announcement comments.

> 2026-11-20 부터 이 표를 쓰는 화면 · 서버 액션은 없다(공지 댓글 화면 · 댓글 서버 액션을 지웠다). 표와 `announcements.allow_comments` 열은 그대로 둔다 — 마이그레이션 없음. `docs/product/11-announcement-workflow.md` 「공지 unslop」.

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
announcement_id uuid not null references announcements(id)
user_id uuid not null references profiles(id)
content text not null
created_at timestamptz
updated_at timestamptz
```

## notifications

In-app notification center records.

Base migration: `supabase/migrations/202606030001_notifications.sql`. Enum values were later extended
by `supabase/migrations/202606100003_todo_tasks.sql` (task activity) and
`supabase/migrations/202606110001_task_reminder_notifications.sql` (task reminders).

The notifications table now backs three dispatch surfaces:
- order processing notifications
- Todo / Shared Task activity (shared / update / completed)
- Todo / Shared Task time-based reminders (due-soon / overdue)

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
recipient_user_id uuid not null references profiles(id)
type notification_type not null    -- enum (see values below)
href text not null                 -- in-app navigation target on tap
source_type text not null          -- e.g. "order_request", "task"
source_id uuid not null            -- FK-equivalent to the source record
dedupe_key text not null           -- unique per (recipient, event) to prevent duplicates
payload jsonb not null default '{}' -- event-specific data (order/task title, delivery date, event, etc.)
read_at timestamptz                -- null = unread
created_at timestamptz not null
unique (recipient_user_id, dedupe_key)
```

Notification type values (notification_type enum, as implemented):

```txt
order_processed
task_shared
task_updated
task_completed
task_due_soon
task_overdue
project_shared
suggestion_activity
attendance_activity
board_activity
announcement_activity
bug_report_activity
id_document_expiring
maintenance_urgent
checkin_device_activity
reservation_activity
cleaning_activity
```

- `checkin_device_activity` · `reservation_activity` · `cleaning_activity` (migration `202701030100_notif_bundle2_types.sql` — 새 enum 값은 커밋 뒤에만 쓸 수 있어 따로 먼저, 나머지는 `202701030101_notif_bundle2.sql`, 2026-12-15 알림 연결 묶음 2, 커밋 전 · 운영 미적용) — 카탈로그 `checkin.device_offline` · `reservation.same_day_*` · `checkin_date_changed` · `cleaning.assignment_changed` · `cleaning.overdue` 저장 종류. payload 에 손님 이름 없음. 같은 마이그레이션: `checkin.devices.offline_notified_at timestamptz`(이번 끊김 알림을 넣은 시각 — 다시 핑하거나 등록 끊으면 지움) · `notification_device_offline_candidates(p_limit)` · `notification_device_offline_mark(p_organization_id, p_device_id, p_last_seen_at)`(그 끊김에만 표시) · `notification_device_offline_recover_targets(p_limit)`(닫을 기기 — 표시 뒤 핑 · 등록 끊음, 또는 마지막 핑보다 앞선 안 읽은 끊김 알림이 7일 안에 있음) · `notification_device_offline_recover(p_limit)`(그 기기들의 마지막 핑보다 앞선 안 읽은 끊김 알림을 읽음으로 닫고 지난 표시를 지움 — 등록 끊으면 전부, 돌려주는 값 = 기기 수) · `notification_push_now(p_organization_id, p_event_key, p_source_id)`(pg_net 으로 `/api/notifications/push-now`, Vault 크론 토큰 — `checkin.notify_staff` 가 끝에서 부름. 원본 id = 호출은 `callId`, 직원 확인은 늘 `stayId`) · `notification_push_now_pending(p_limit)`(5분 안 · 엔진 표시 없음 · 사건 줄 없음 · 호출은 아직 ringing 인 셀프 체크인 줄 → `(organization_id, event_key, source_id)`, 매분 보내기가 다시 처리) · `notification_adopt_row(p_organization_id, p_recipient_user_id, p_dedupe_key, p_patch)`(셀프 체크인 앱 안 줄에 엔진 표시 eventKey 등을 덧붙임 — 원래 칸이 이김, 이미 있으면 그대로) · 트리거 `staff_calls_close_notification_incident`(`checkin.staff_call_close_incident()` — 호출이 ringing 을 벗어나면 사건 닫기, 실패해도 호출 상태 바꾸기는 막지 않고 sqlstate 만 경고) · 부분 인덱스 `notifications_checkin_push_pending_idx`(created_at, 셀프 체크인 두 종류 · eventKey 없음) · `notifications_device_offline_unread_idx`(source_id, 안 읽은 끊김 알림) · `notification_dispatch_tick()` 은 기기 후보 · 닫을 기기 · 다시 집을 즉시 푸시가 있어도 라우트를 부름. 모두 security definer · `search_path=''` · service_role 만 실행.
- `maintenance_urgent` (migration `202612210101_n2_maintenance_urgent_notification.sql`, 2026-12-11 N2) — 카탈로그 `maintenance.urgent`(★ 급한 알림). 긴급 수리 신고 저장 뒤 엔진이 넣는다. payload `{ maintenanceId, buildingName, roomLabel, isBuildingOnly }`(손님 정보 없음) · source_type `maintenance_report` · dedupe `maintenance_urgent:<id>`. 상태 바뀜 · 강제 처리 · 삭제 때 사건을 닫는다(넘기기 멈춤).

Implementation notes:
- `order_processed` is dispatched when an order request status transitions to `ordered` (and reused,
  with a `kind: "delivery_updated"` payload flag, for a later delivery-date edit).
- `suggestion_activity` (migration `202606160003_suggestion_notifications.sql`) is one type for all
  Staff Suggestions events, distinguished by `payload.event` (`created` / `referenced` / `status` /
  `comment`); fan-out only to valid participants, deep-linking to `/mobile/suggestions/{id}`.
- `task_shared` / `task_updated` / `task_completed` are event-driven from the task server actions and
  fan out only to a task's current participants (org-scoped). `task_updated` is one type distinguished
  by `payload.event` — `edited` (author core edit), `note` (update-log activity), `reopened`.
- `task_due_soon` / `task_overdue` are time-based system reminders produced only by the daily
  `/api/tasks/reminders` cron (`src/lib/notifications/task-reminders.ts`): due-soon = active task due
  today (Tokyo), overdue = active task due before today. The `unique (recipient_user_id, dedupe_key)`
  constraint (key `task_due_soon|task_overdue:<taskId>`) limits each task to one reminder per recipient,
  so the cron never re-spams. See `docs/product/14-notification-design.md` for the full matrix.
- `id_document_expiring` (migration `202610230008_id_document_expiry_notification.sql`, 2026-10-23) is a
  time-based reminder from the same daily cron (`src/lib/notifications/id-document-reminders.ts`): current
  residence cards (not My Number cards; status pending/confirmed) at 90 days / 30 days / expired, sent "on or
  after crossing", only the most urgent stage. Dedupe key `id_doc_expiring:<documentId>:<stage>`. Recipients:
  the holder (`/account/id-card`) + active members with `staff_documents.view` (`/mobile/users/<membershipId>`).
  Payload `{ documentId, subjectUserId, subjectName, stage, daysLeft, audience: "holder" | "admin" }`.
  See `docs/product/41-residence-card-workflow.md` 「만료 표시 · 만료 알림」.
- Self-notifications are suppressed for event-driven types (the actor is excluded from recipients).
  Reminders have no actor, so a task's author is intentionally reminded about their own deadline.
- A `schemaUnavailable` graceful fallback is used if the migration has not yet been applied; the
  notifications UI shows an info card instead of crashing.
- Push notifications are not yet implemented; in-app only.

## 알림 엔진 표 (단계 N1, 2026-12-10 — 커밋 전 · 운영 미적용)

마이그레이션 `supabase/migrations/202612200101_n1_notification_engine.sql`. 기획 `docs/planning/24-notification-batch-plan.md` · 카탈로그 `24a`.
사건 키(`event_key`)는 `src/lib/notifications/catalog.ts` 의 키 또는 `'*'`(회사 · 개인 전체 줄) — `notification_event_key_ok()` 검사.
모든 표 `organization_id` + RLS + 「선택한 회사」 RESTRICTIVE(`x-foldy-org`). 권한은 `docs/engineering/05-rls-permissions.md` 「알림 엔진 표」.

| 표 | 무엇 | 주요 칸 · 제약 |
| --- | --- | --- |
| `notification_sent_marks` | 「단계마다 한 번」 알림의 이미 보냄 표시 (묶음 4-b `202701100101`, 2026-12-16 커밋 전) | PK (`organization_id`, `mark_key`) · `mark_key` 1~200자 · `created_at`. 알림 줄과 따로 남아 보관 기간(30~365일) 정리가 dedupe 기억을 지워도 다시 안 감. 키 `id_doc_expiring:<서류>:<만료일>:<단계>`(카드를 바꾸면 서류 id · 만료일이 바뀌어 다시 셈, 「만료」도 한 번) · `translation_quota:<회사>:<달>:<한도 종류>`. 표가 없으면(마이그레이션 전) 표시 없이 dedupe 만. service_role 만 · 회사 삭제 시 cascade |
| `notification_scheduled_runs` | 시간 정해 도는 알림의 「끝남」 표시 (N3 `202612230101`) | PK (`organization_id`, `job`, `run_day`) · `job` = `task_reminders` · `id_document_expiry` · `run_day`(회사 시간대 기준일) · `completed_at`. 매시 크론이 창(기준 시각부터 6시간) 안에서 이미 끝난 회사를 건너뛰는 데만 씀 — 시간이 모자라 밀린 · 실패한 회사는 줄이 없어 다음 틱이 다시. 두 번 보내기는 알림 dedupe 키가 막는다. 하루 정리가 14일 지난 줄을 지움. 회사 삭제 시 cascade |
| `notification_off_hours_recipients` | 근무 외 직원 호출 받는 사람(`202701060101`, 2026-12-16 — 커밋 전 · 운영 미적용) | `organization_id`(→ organizations cascade) · `event_key`(체크: 지금 `checkin.staff_call` 만) · `user_id` · `created_by`(→ profiles set null) · `created_at`. 고유 (org, event_key, user_id) · 복합 외래키 (org, user_id) → `memberships` cascade(다른 회사 사람 못 넣음 · 멤버 줄이 지워지면 같이 지워짐). 비활성 · 정지 · `checkin.call` 잃음은 엔진이 보낼 때 거른다. 빈 목록 = 어드민 단계 전원(엔진 `offHoursOnCallPool`). 쓰기 = `notification_set_off_hours_recipients(org, event_key, user_ids, actor)`(security definer · search_path '' · service_role 만, 지우고 넣기 한 트랜잭션 · 50명 상한 · 지원 안 하는 사건은 22023). 회사 「추천으로 되돌리기」(`notification_org_settings` 줄 지우기)와 따로 둔다 |
| `notification_org_settings` | 회사 설정(사건별) | `enabled` · `locked` · `channels text[]`(in_app/push/slack) · `escalation_minutes`(1~1440, ①→②) · `escalation_minutes_final`(1~1440, ②→③ — N3 `202612230101`. null = 카탈로그 final, 그것도 없으면 이 회사의 실제 ①→② 분. 엔진이 사건을 만들 때 회사 final ?? 카탈로그 final ?? 실제 ①→② 분(회사 escalation_minutes ?? 카탈로그) 로 정해 사건 줄에 적는다) · `reference_time`(근태 「퇴근 안 찍음」 · 할 일/재류카드 알림 · 아침 요약 기준 시각 — 회사 시간대, 없으면 08:00) · `'*'` 줄만 `off_hours_urgent`(digest/push) · `work_day_start/end` · `digest`(N4 `202612250101` — 회사 「아침 요약」: 모두 앱 안 + 아침 요약, 푸시 없음. `'*'` 줄엔 못 씀(체크) · 잠긴/급한 알림엔 엔진이 무시 · null/false = 꺼짐) · `updated_by` · B1(`202612300101`, 2026-12-15): 사건 줄만 `os_level`(immediate/normal/quiet — 카탈로그 단계보다 낮추기만, 엔진 `effectiveOsLevel`) · `'*'` 줄만 `preview_level`(title_only/safe/full, null = safe) · `preview_locked`(true = 개인이 못 바꿈) · 연결 묶음 1(`202701020101`, 2026-12-15 운영 반영 — 9e223750): `trigger_minutes`(1~10080, `guest_message.stalled` · `integration.inventory_webhook_missing` 줄만 — 체크. null = 서버 기본 10 · 720분). 같은 마이그레이션: 부분 인덱스 `guest_conversations_awaiting_guest_idx` · `guest_conversations_snoozed_until_idx` · `notification_acks_guest_stalled_key_idx`(org + `incident_key collate "C"` + created_at — 대화별 키 앞부분 범위 검색) · `guest_conversations.waiting_since`(이번 답장 대기 시작 — 트리거 `guest_conversations_track_waiting` 이 상태가 바뀔 때만: → done null · done → 대기 지금 · 끝난 미룸 → awaiting 그 미룸 끝 · 안 끝난 미룸 → awaiting 지금 · awaiting → snoozed 그대로. 기존 대기 줄은 last_guest_at 으로 채움, updated_at 안 건드림) · `notification_guest_stalled_candidates(p_limit)`(security definer, service_role 만 — 답장 대기 + 끝난 미룸, 답장 창 키, 보는 기간 기준 + 24시간, 대기 시작(미룸이면 미룸 끝) 뒤 사건 줄이 있으면 뺌 = 대기 한 번에 한 번) · `notification_dispatch_tick()` 이 후보가 있어도 보내기 라우트를 부름. 고유 (org, event_key). null = 카탈로그 기본 |
| `notification_preferences` | 개인 설정(본인 줄) | `mode`(on/off/digest) · `push` · `'*'` 줄만 `quiet_start/quiet_end`(N4 조용한 시간) · `push_outside_duty`(P2) · `'*'` 줄만 `delivery_style`(N4 `202612250101` — `all` 다 받기(회사 「급함」 · 「보통」 모두 언제든 푸시 — 개인 상향) · `on_duty` 「급함」만 근무 중에만(잠긴 알림 예외) · `important` 「급함」만 언제든 — 회사 설정이 기본값이자 상한, 개인이 직접 켠 것(`all` · 사건별 `push`)만 넘는다. 회사 「아침 요약」은 방식과 상관없이 푸시 없음. 방식 저장 때 `push_outside_duty` 는 null 로 지움. null = 단계 기본: 스태프 on_duty · 그 밖 important, 체크 제약) · B1(`202612300101`) `'*'` 줄만(체크): `muted_until`(잠깐 끄기 끝 — 지나면 무시) · `badge_count`(unread/off, null = unread) · `preview_level`(회사보다 더 숨기기만 쓰임) · `sound_urgent` · `sound_normal`(foldy_alert/default/none — 웹은 저장만, RN 이 적용) · `vibrate` · `desktop_sound`(off/urgent/immediate, null = urgent) · `tab_badge`(null = 켬). 고유 (org, user, event_key) |
| `notification_follows` | 따라가기 | `target_type`(person/building/reservation/maintenance) · `target_id`(1~120자) · `event_key`(null = 그 대상의 모든 사건). 고유 색인 (org, user, type, id, coalesce(event_key,'')) |
| `notification_scopes` | 건물별 줄이기(줄이기만) | (org, event_key, user, building) 고유 · `created_by` · 트리거 `notification_scopes_same_org` = 건물 · 사람이 같은 회사(아니면 23514) |
| `notification_deliveries` | 보내기 대기열 | `notification_id` → notifications(cascade) · `channel`(push/expo/slack) · `status`(queued/sending/sent/failed) · `attempts` · `next_attempt_at` · `locked_at` · `last_error`(≤500). 고유 (notification, channel) |
| `notification_slack_queue` | Slack 회사 단위 대기열(2026-12-15 `202612310101`, 문서 14 「Slack 보내기」) | 고유 (`organization_id`, `event_key`, `source_id`) — 사건 하나 = 회사 채널 한 번 · `source_type` · `target`(Slack 자리 꼴만) · `payload`(글 재료, id · 코드만) · `href`(앱 주소, `/` 시작 · `//` 금지) · `status`(queued/sending/sent/failed/skipped) · `attempts` · `next_attempt_at` · `locked_at` · `last_error`(≤500) · `sent_at`. 사람 알림 줄과 따로(알림 지움 · 보관 정리와 무관), 회사 삭제 시 cascade. 집기 `notification_slack_claim`(SKIP LOCKED · 10분 넘은 sending 다시) · 끝내기 `notification_slack_finish`(sent 만 사용량 `slack`) · 되돌리기 `notification_slack_release` · 다시 채울 넘김 `notification_slack_handoff_refill`(색인 `ai_handoffs_open_created_idx`). **2026-12-21 `202701220102`(운영 적용 전)부터 키가 바뀐다** — 고유 (`organization_id`, `channel_id`, `event_key`, `dedupe_key`), 아래 「알림 채널」 |
| `notification_acks` | ★ 급한 사건 상태 | 열린 사건 고유 = `(organization_id, incident_key) where acked_at is null`(부분 고유 색인 — 회사끼리 겹쳐도 되고 확인 · 시스템 닫기 뒤 같은 키로 새 사건) · `incident_key`(≤200) · `event_key` · `current_step`(1~3) · `next_step` · `step_started_at` · `escalation_minutes`(①→②) · `escalation_minutes_final`(②→③ — N3. 만들 때 정한 값 = 회사 final ?? 카탈로그 final ?? 실제 ①→② 분(회사 escalation_minutes ?? 카탈로그). null 은 N3 전 사건뿐 = ①→② 와 같음. 기다릴 분 = `notification_step_wait_minutes(current_step, …)` = 단계 ≥ 2 면 coalesce(final, escalation_minutes)) · `step_attempts`(같은 단계 넘기기 실패 수, 0~100, 단계가 오르면 0) · `retry_at`(다음 시도 시각 — `notification_due_escalations` 가 이 뒤에만 집고, 집을 때 2분 뒤로 점유해 동시 틱이 같은 줄을 못 집음) · `acked_by/acked_at` |
| `push_subscriptions` | 웹 푸시 구독(N2) | `endpoint` 고유(https, ≤2000, 앱은 푸시 서비스 호스트만 받음 — `src/lib/notifications/push-devices-core.ts`) · `p256dh`(65바이트) · `auth`(16바이트) · `user_agent`. 사람(회사 안)당 최근 10개(`updated_at` 기준, 저장 때 자름). authenticated 는 읽기 · 지우기만(`202612210102`). N2(2026-12-11): 쓰기는 공용 액션 `src/actions/push-subscriptions.ts` 가 서비스 롤로(`on conflict (endpoint) do nothing` — 남의 줄 회사를 옮기지 않음, 주소가 남의 것이면 브라우저가 새로 구독) · 404/410 이면 보내는 쪽이 줄을 지움 · 로그아웃 때 쿠키(`foldy_push_sub` = 줄 id · 회사 id)로 그 기기 줄을 지움 · B1(`202612300101`): `enabled`(기본 true — 끈 기기엔 안 보냄) · `label`(1~60자) · `last_seen_at`(등록 · 갱신 때) · `level_filter`(all/urgent_only, null = all — urgent_only 는 급함만) |
| `device_push_tokens` | Expo 토큰(RN R3, 표만) | `token` 고유 · `platform`(ios/android) · B1 칸(`enabled` · `label` · `last_seen_at` · `level_filter`, push_subscriptions 와 같은 규칙 — B2 에서 씀) |
| `notification_usage_daily` | 회사별 보낸 수(N11 세기만) | (org, day, channel) · `sent_count` |

`notifications.payload.eventKey` — 새 카탈로그 키(24a §6). `payload.event` 는 기존 세부 종류라 그대로 둔다.
엔진이 만든 알림은 `dedupe_key = <사건 dedupe>:<받는 사람 id>` 로 사람마다 한 번. ★ 급한 알림은 `dedupe_key = <사건 dedupe>:i<사건 id>:<받는 사람 id>`(사건마다 · 단계를 넘어도 한 사람 한 번) · `payload.incidentKey` · `payload.incidentId` · `payload.step`.
보관(N10): `notification_retention_cleanup()` 가 매일 90일 지난 알림 · 확인 기록을 지운다(대기열은 cascade). 묶음 4-b(`202701100101`, 2026-12-16 커밋 전): 회사마다 `notification_org_settings.retention_days`(`'*'` 줄만, 30 · 90 · 180 · 365 — 체크, null = 90)를 쓴다 · 바닥 30일 · 실행은 service_role 만.

묶음 4-b 같은 마이그레이션: `notification_preferences.filters jsonb`(`reservation.new` 줄만 — 체크, `{channels: ("airbnb"|"booking"|"direct"|"other")[], minNights: number|null}`, null = 모두 받음) · `notification_org_settings.trigger_minutes` 체크에 `attendance.late`(1~1440, null = 10분) 추가 · `checkin.stays.checked_out_at timestamptz` · `checked_out_by uuid`(직원 「체크아웃 확인함」, 알림 `checkout.completed`).
N3 알림 종류(enum 추가 9개, `202612230101`): `notification_summary`(아침 요약) · `leave_activity`(leave.requested/decided) · `order_activity`(order.requested/rejected) · `staff_document_activity` · `board_report` · `lost_item_activity`(dispose_soon/disposed) · `payroll_activity` · `integration_activity`(price_key_error) · `platform_access_activity` — 한 종류를 나눠 쓰는 사건은 `payload.eventKey` 로 구분(`eventKeyFromLegacy`). 아침 요약: 종류 `notification_summary` · `source_type = 'notification_summary'` · `source_id = 회사 id` · `dedupe_key = summary_morning:<회사 id>:<회사 날짜>:<사람>` · `payload = { eventKey: "summary.morning", dayKey, checkins?, checkouts?, cleanings?, scheduledStaff?, scheduledStaffNames?, digestCount? }`(0 인 칸은 없음).

N3 새 dedupe 키(유니크가 `(recipient_user_id, dedupe_key)` 라 여러 회사에 속한 사람이 있어서, 날짜 · 달처럼 회사끼리 겹칠 수 있는 키에는 **회사 id** 를 넣는다): `summary_morning:<회사>:<회사 날짜>:<사람>` · `payroll_overdue:<회사>:<근무 달>:<칸>:<회사 날짜>:<사람>` · `price_job_failed:<회사>:<회사 날짜>:<failed|partial>:<사람>`. 나머지 N3 키는 전역 고유 id(신청 · 주문 · 서류 · 분실물 · 게시글 · 지원 요청 id)를 쓴다 — `leave_requested:<신청>` · `leave_decided:<신청>:<결정>` · `order_requested:<주문>` · `order_rejected:<주문>:<반려 시각>` · `staff_document_reviewed:…` · `board_reported:<대상>…` · `lost_item_dispose_soon:<분실물>:<끝 날짜>` · `lost_item_disposed:<분실물>`(모두 `:<사람>` 이 붙음). 예전 키 `attendance_open_reminder:<날짜>`(N1)에는 회사 id 가 없다 — 이번에 바꾸지 않음(24 기록).

## recurring_work_templates

Recurring work definitions.

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
title text not null
description text
property_id uuid references properties(id)
room_id uuid references rooms(id)
frequency_type text not null
frequency_interval integer
created_by_user_id uuid references profiles(id)
is_active boolean not null default true
created_at timestamptz
updated_at timestamptz
```

## recurring_work_occurrences

Generated recurring work instances.

Fields:

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
template_id uuid references recurring_work_templates(id)
property_id uuid references properties(id)
room_id uuid references rooms(id)
due_date date not null
status text not null
completed_by_user_id uuid references profiles(id)
completed_at timestamptz
notes text
created_at timestamptz
updated_at timestamptz
```

# Post-MVP Feature Batch Tables (approved 2026-06-09)

The tables below back the implemented post-MVP batch. Full column types, enums, indexes, and RLS detail
live in the per-feature technical-design docs (`docs/engineering/08`–`12`) and migrations; the
definitions here are the canonical inventory. Linen, tasks/projects, suggestions, board, and
attendance/payroll tables are implemented.

## linen_items

Implemented. Selectable linen item catalog. Org-scoped with nullable `building_name`
(`NULL` = available for all buildings; a value scopes the item to one canonical building name).
Building is the canonical property name (text), not a `properties` FK — consistent with the rest
of the app. Current default global set per org is 7 items
(`duvet_single, duvet_double, mattress_single, mattress_double, pillow, towel, mat`); older
generic defaults are retired from the active picker but kept for historical rows. See
`docs/engineering/08-linen-defect-technical-design.md` → "As-Built".

```txt
id uuid primary key
organization_id uuid not null references organizations(id) on delete cascade
building_name text                 -- NULL = all buildings
code text
name text not null
category text
is_active boolean not null default true
display_order integer not null default 0
created_by_user_id uuid references profiles(id) on delete set null
created_at timestamptz not null default now()
updated_at timestamptz not null default now()
```

## linen_return_records

Implemented. Building-scoped linen return header. One row = one return registration event.
`building_name` is the canonical property name (text), matching `order_requests.building_name`.
No status column in the first slice.

```txt
id uuid primary key
organization_id uuid not null references organizations(id) on delete cascade
building_name text not null
note text
image_urls text[] not null default '{}'
registered_by_user_id uuid not null references profiles(id) on delete restrict
registered_at timestamptz not null default now()
submission_ids uuid[] not null default '{}'   -- 2026-11-10, processed submission ids (GIN index)
created_at timestamptz not null default now()
updated_at timestamptz not null default now()
```

2026-11-10 (`202611100002`):

- `registered_at` / `registered_by_user_id` are field evidence. Trigger `linen_return_records_evidence_guard`
  forces `registered_at = now()` on insert, requires `registered_by_user_id = auth.uid()`, and blocks changing
  either column on update. Calls without `auth.uid()` (service_role, cron) pass.
- Same-day merge goes through `linen_submit_return(p_organization_id, p_submission_id, p_building, p_note,
  p_image_urls, p_lines jsonb)` → `{record_id, merged, duplicate}`. SECURITY INVOKER (caller's RLS applies),
  advisory xact lock on (org, building, author, Tokyo day), `quantity = quantity + n` via `on conflict`,
  max 5 photos after merging. A submission id already in `submission_ids` (or equal to a record id) is a no-op.
  New records use the submission id as their id (same as the photo folder).
- Edits go through `linen_update_return(p_record_id, p_expected_updated_at, p_building, p_note, p_image_urls,
  p_lines jsonb)` → new `updated_at`. One transaction for header + lines; a different `updated_at` raises
  `linen:stale`. Errors are raised as `linen:<reason>` and read by `linenRpcErrorReason` (`src/lib/linen-return-rules.ts`).
- `building_name` is still checked against the room master only in server actions (`isKnownBuilding`).

## linen_return_record_items

Implemented. Child item lines under one `linen_return_records` row. `unique (return_record_id,
linen_item_id)` blocks the same item appearing twice in one record (quantities are summed into a
single line instead).

```txt
id uuid primary key
return_record_id uuid not null references linen_return_records(id) on delete cascade
linen_item_id uuid not null references linen_items(id) on delete restrict
quantity integer not null check (quantity > 0)
sort_order integer not null default 0
created_at timestamptz not null default now()
unique (return_record_id, linen_item_id)
```

Trigger `linen_return_record_items_same_org` (2026-11-10) rejects a line whose `linen_item_id` belongs to a
different organization than the record.

## tasks

> `organization_id` 는 바꿀 수 없다 — 트리거 `tasks_forbid_org_change`(`forbid_organization_id_change()`, 202611260003, 모든 역할 · 42501).

Implemented (migration `202606100003_todo_tasks.sql`). One canonical task + `task_participants`
(one set, author + participants) + `task_updates` (unified log). Private by default; sharing adds
participant rows. `priority`/`status` are text+check (not enums). Notification enum gained
`task_shared` / `task_updated` / `task_completed`; task photos reuse the `request-images` bucket
(`task-images` / `task-update-images` subfolders). All writes go through service-role server
actions with explicit permission checks; reads are RLS-scoped via `is_task_participant()`.
2026-10-28 (`202610280001_task_write_grants.sql`): 할 일 · 프로젝트 계열 9개 표(`tasks` · `task_participants` · `task_updates` ·
`task_occurrence_state` · `task_occurrence_order` · `task_report_schedules` · `projects` · `project_participants` · `project_sections`)
에서 `anon` · `authenticated` 의 INSERT · UPDATE · DELETE · TRUNCATE 를 회수 — 사용자 권한은 SELECT 만, 쓰기는 service role 만.
이유는 `docs/engineering/05-rls-permissions.md` → tasks.
2026-11-25 (`202611250001_task_project_read_hardening.sql`, 운영 적용 · 확인 완료 2026-11-25): 같은 9개 표에서 `anon` 권한을 모두 거두고, 칸이 없어 조직 조건이
안 닿던 `task_participants` · `task_updates` · `project_participants` · `project_sections` 읽기에 「부모 할 일 · 프로젝트 조직의 활성 멤버」,
`task_report_schedules` 에 「그 조직 활성 멤버」를 더함. 칸 변경 없음. → 05 「할 일 · 프로젝트 직접 읽기 보강(2026-11-25)」.

Personal todo / shared task inbox. Private by default, but expandable to one shared task with participant set and common status. See `docs/engineering/09-todo-task-technical-design.md`.

```txt
id uuid primary key
organization_id uuid not null references organizations(id)
created_by_user_id uuid not null references profiles(id)
title text not null
description text
property_id uuid references properties(id)
room_id uuid references rooms(id)
reservation_id uuid references reservations(id)
guest_name text
scheduled_date date
due_at timestamptz
all_day boolean not null default true
time_label text
duration_minutes integer                   -- 시간 블록 길이(분). NULL=기간 없음. time_label 있을 때만 유효 (202607240001)
priority text not null default 'normal'   -- 4단계(2026-07-30, 202607300002): urgent=우선순위1 · important=우선순위2 · medium=우선순위3 · normal=우선순위4(기본). 색: 빨/주/파/회
status text not null default 'open'        -- open | in_progress | completed | cancelled
is_inbox boolean not null default true
is_shared boolean not null default false
recurrence_rule text                       -- daily | weekly | monthly | weekdays | weekends | yearly | custom (yearly: 202607240001)
recurrence_instance_date date              -- 반복의 FIXED 앵커(2026-07-30~). 완료해도 롤포워드 안 함. 회차는 규칙으로 계산 → task_occurrence_state
tags text[]
image_urls text[]
completed_by_user_id uuid references profiles(id)
completed_at timestamptz
is_directive boolean not null default false -- 업무 지시(대상에게 부여). 대시보드 "지시" 탭 (202607270001)
deleted_at timestamptz                      -- SOFT delete. NULL=live. 되돌리기(Undo)용. 모든 조회가 deleted_at is null 필터 (202607290001)
created_at timestamptz
updated_at timestamptz
```

Note (2026-07-29): task deletion is **soft** (`deleted_at`) so the Undo toast can restore it. All task
list/detail reads (`getVisibleTasks` / `getProjectTasks` / `getTaskDetail`, project counts, reminders,
report) filter `deleted_at is null`; RLS still sees deleted rows so the author can restore via
`restoreTask` / `restoreConsoleTask`. Owner-approved exception to the hard-delete policy (CLAUDE.md §9).

Note (2026-06-13): `completed_at` / `completed_by_user_id` (and `status`) are **actively written
again** by the re-introduced complete/reopen actions (`completeTask` / `reopenTask` in
`src/app/mobile/tasks/[id]/actions.ts`). They are no longer dormant — completing a task stamps
`completed_at` (its Tokyo date drives the Completed/기록 tab grouping) and the completing user, and
reopening clears them.

Note (2026-07-30): the above `status`/`completed_at` semantics apply to **one-off tasks only**. For
**recurring** tasks, completion no longer touches the row (no roll-forward) — per-occurrence
completion lives in `task_occurrence_state` keyed by `occurrence_date`. A recurring row stays
`status='open'` with a fixed `recurrence_instance_date` anchor. See `docs/planning/01-decision-log.md`
→ "2026-07-30 롤포워드 폐지".

## task_participants

Current participant set for each task.

```txt
id uuid primary key
task_id uuid not null references tasks(id)
user_id uuid not null references profiles(id)
role text not null            -- author | participant
is_first_recipient boolean not null default false
added_by_user_id uuid references profiles(id)
created_at timestamptz
```

## task_updates

Unified task update-log. Covers participant notes plus small system entries such as edited/shared/completed/reopened.

```txt
id uuid primary key
task_id uuid not null references tasks(id)
created_by_user_id uuid references profiles(id)
update_type text not null     -- note | system_edited | system_shared | status_changed | completed | reopened
body text
image_urls text[]
created_at timestamptz
```

## task_occurrence_state

Per-occurrence state for **recurring** tasks (migration `202607300001_task_occurrence_state.sql`,
2026-07-30). Recurring tasks no longer roll forward on completion — the row is a fixed rule +
anchor, occurrences are virtual per scheduled date, and THIS table records whether a given
`(task_id, occurrence_date)` is completed / skipped / carried. The recurring row's
`status`/`completed_at` no longer mean "done" (that field is for one-off tasks). See
`docs/planning/01-decision-log.md` → "2026-07-30 롤포워드 폐지".

```txt
task_id uuid not null references tasks(id) on delete cascade
occurrence_date date not null            -- rule-computed occurrence (fixed anchor based)
organization_id uuid not null references organizations(id)
state text not null                      -- completed | skipped | moved
completed_by_user_id uuid references profiles(id)
moved_to_date date                       -- when state=moved ("오늘로 가져오기" carry target)
created_at timestamptz / updated_at timestamptz
primary key (task_id, occurrence_date)
```

- **completed** — that date's occurrence is done. `completed_by_user_id` set. Aggregated (완료탭 /
  업무일지 / "오늘 완료") by `occurrence_date`.
- **skipped** — overdue occurrence dismissed ("삭제"). Kept forever, never re-appears as overdue.
- **moved** — overdue occurrence carried to today ("오늘로 가져오기"); a carry-over one-off task is
  created separately for `moved_to_date`. Not counted as a completion.
- Overdue occurrence = scheduled date `< today` with **no row here** (still open).

## board_posts / board_post_reads / board_comments / board_reactions

> 쓰기 권한(2026-11-25 `202611250004`, 운영 적용 2026-11-26): `authenticated` 는 SELECT 만, 쓰기는 서버 키만 — `05-rls-permissions.md` 「게시판」.

자유 게시판 피드. **마이그레이션 `supabase/migrations/202606250001_board.sql` 적용 완료 (2026-06-25).**  
전체 기능 명세: `docs/product/23-board-workflow.md`.

```txt
-- board_posts
id uuid primary key default gen_random_uuid()
organization_id uuid not null references organizations(id) on delete cascade
created_by_user_id uuid not null references profiles(id) on delete restrict
title text                                 -- 선택 (nullable)
content text not null                      -- check: trim 길이 > 0
tags text[] not null default '{}'
image_urls text[] not null default '{}'    -- 최대 5개 (check constraint)
file_attachments jsonb not null default '[]'  -- FileAttachment[] (최대 5개)
is_pinned boolean not null default false
pinned_at timestamptz
pinned_by_user_id uuid references profiles(id) on delete set null
allow_comments boolean not null default true
created_at timestamptz not null default now()
updated_at timestamptz not null default now()  -- set_updated_at() trigger
deleted_at timestamptz                     -- soft delete

-- board_post_reads  (복합 PK: post_id + user_id)
post_id uuid not null references board_posts(id) on delete cascade
user_id uuid not null references profiles(id) on delete cascade
read_at timestamptz not null default now()

-- board_comments
id uuid primary key default gen_random_uuid()
post_id uuid not null references board_posts(id) on delete cascade
organization_id uuid not null references organizations(id) on delete cascade
created_by_user_id uuid not null references profiles(id) on delete restrict
content text not null                      -- 평문; @이름 / @ALL 토큰을 그대로 저장
image_urls text[] not null default '{}'    -- 최대 3개 (check constraint)
mentioned_user_ids uuid[] not null default '{}'  -- 멘션된 멤버 UUID 배열 (GIN 인덱스)
mention_all boolean not null default false       -- true = @ALL 전체 멘션
created_at timestamptz not null default now()
deleted_at timestamptz
deleted_by_user_id uuid references profiles(id) on delete set null  -- 지운 사람(202611200004). 되돌리기는 이 사람만 60초 안, 되돌리면 null

-- board_reactions  (복합 PK: post_id + user_id + emoji)
post_id uuid not null references board_posts(id) on delete cascade
user_id uuid not null references profiles(id) on delete cascade
emoji text not null
created_at timestamptz not null default now()
```

Indexes: `board_posts_feed_idx (organization_id, created_at desc) where deleted_at is null` · `board_posts_pinned_idx (organization_id, is_pinned, pinned_at desc) where deleted_at is null` · `board_comments_post_idx (post_id, created_at asc) where deleted_at is null` · `board_comments_mentions_idx USING gin (mentioned_user_ids) where deleted_at is null` (2026-06-25, @멘션 UUID 배열 포함 여부 검색용)

> 별도 mention 테이블 미사용: UUID 배열 컬럼 + GIN 인덱스로 충분, 알림은 시점에 발송하므로 영속 관계 불필요.

Storage: 이미지 → `request-images` 버킷 (`board-posts/` / `board-comments/` 서브폴더, part_time_staff 허용). 첨부 파일 → `board-attachments` 버킷 (private, 서명 URL 방향). 경로: `{org_id}/{post_id}/{filename}`. 읽기 정책(2026-12-07 `202612070003`, 운영 미적용)은 지우지 않은(`deleted_at is null`) 같은 조직 글의 폴더 + 내가 1시간 안에 올린 파일만 — 지운 글의 첨부는 사용자 키로 못 받는다(파일은 저장소에 남음).

Permissions: 전체 활성 멤버 (part_time_staff 포함) → SELECT·INSERT. 작성자 또는 owner/office_admin → UPDATE·DELETE.

## staff_suggestions

Structured feedback thread with one required recipient, optional referenced users, recipient-owned status, and participant comments. **Fully wired**: schema, server actions, participant-scoped queries, comments, status flow, images, and notifications are implemented. See `docs/engineering/12-staff-suggestions-technical-design.md`.

```txt
id uuid primary key default gen_random_uuid()
organization_id uuid not null references organizations(id) on delete cascade
created_by_user_id uuid not null references profiles(id) on delete restrict
recipient_user_id uuid not null references profiles(id) on delete restrict
title text not null
body text not null
category text
status text not null default 'submitted'   -- submitted | reviewing | on_hold | completed
hold_reason text
completion_note text
property_id uuid references properties(id) on delete set null
property_name text
room_id uuid references rooms(id) on delete set null
room_label text
image_urls text[] not null default '{}'
created_at timestamptz not null default now()
updated_at timestamptz not null default now()  -- maintained by set_updated_at() trigger
```

CHECK constraints (as built):
- `status in ('submitted','reviewing','on_hold','completed')`
- `char_length(trim(title)) > 0`, `char_length(trim(body)) > 0`
- `recipient_user_id <> created_by_user_id` (cannot address own author)
- `coalesce(array_length(image_urls,1),0) <= 5` (max 5 photos; re-applied server-side)
- `status <> 'on_hold' or trim(hold_reason) <> ''` (hold needs a reason)
- `status <> 'completed' or trim(completion_note) <> ''` (completion needs a note)

Indexes: `(organization_id, created_by_user_id, created_at desc)` Sent · `(organization_id, recipient_user_id, created_at desc)` Received · `(organization_id, status, created_at desc)` status · `(organization_id, property_id, created_at desc)` context.

```txt
staff_suggestion_references
  id uuid primary key default gen_random_uuid()
  organization_id uuid not null references organizations(id) on delete cascade
  suggestion_id uuid not null references staff_suggestions(id) on delete cascade
  user_id uuid not null references profiles(id) on delete cascade
  created_at timestamptz not null default now()
  unique (suggestion_id, user_id)
```

Indexes: `(suggestion_id)` join lookups · `(organization_id, user_id, created_at desc)` Referenced list. (Author/recipient duplication of a referenced user is excluded server-side at write time, not by a DB constraint.)

```txt
staff_suggestion_comments
  id uuid primary key default gen_random_uuid()
  organization_id uuid not null references organizations(id) on delete cascade
  suggestion_id uuid not null references staff_suggestions(id) on delete cascade
  created_by_user_id uuid not null references profiles(id) on delete restrict
  body text
  image_urls text[] not null default '{}'
  created_at timestamptz not null default now()
  updated_at timestamptz not null default now()  -- set_updated_at() trigger
```

CHECK constraints: `coalesce(array_length(image_urls,1),0) <= 5` (max 5 photos) · not fully empty (`trim(body) <> '' or array_length(image_urls,1) > 0`). Index: `(suggestion_id, created_at asc)` thread loading.

Visibility helper: `public.can_view_staff_suggestion(target_suggestion_id uuid)` — `SECURITY DEFINER`, returns true if `auth.uid()` is the author, the recipient, or a referenced user (used by the three SELECT policies; bypasses RLS to avoid recursion).

Permissions note: read access is limited to author + recipient + referenced users (+ platform admin). Only the recipient changes status. Referenced users can comment but cannot change status or edit the main suggestion. The author edits/deletes the main suggestion only while `submitted`; comment edit/delete is comment-author only. These rules are enforced by the implemented service-role server actions; participant reads remain RLS-scoped.

## customer_complaints / complaint_comments / external_reviews / review_translations

`customer_complaints`와 `complaint_comments`는 수동 컴플레인 도메인으로 구현되어 있다
(migration `202606290001_customer_complaints.sql`). `external_reviews`와 `review_translations`도
Beds24 수집·DeepL 온디맨드 번역용으로 구현되어 있다(migration `202608050001_external_reviews.sql`,
예약 식별자 보강 `202608060001_external_reviews_source_reservation.sql`). 외부 리뷰는 수동
컴플레인과 별도 레코드이며 사용자가 명시적으로 전환할 때만 연결된다.

```txt
external_reviews (implemented)
  id uuid primary key default gen_random_uuid()
  organization_id uuid not null references organizations(id) on delete cascade
  provider text not null                         -- airbnb | booking
  external_review_id text not null
  rating_value numeric
  rating_scale numeric
  risk_level text not null default 'unrated'     -- unrated | normal | risk | critical
  rating_breakdown jsonb not null default '{}'   -- provider-specific detailed scores; may be empty
  reviewed_at timestamptz
  imported_at timestamptz not null default now()
  source_updated_at timestamptz
  property_id uuid references properties(id) on delete set null
  property_name text
  room_id uuid references rooms(id) on delete set null
  room_label text
  reservation_id uuid references reservations(id) on delete set null   -- local link; never displayed
  source_reservation_id text                     -- provider's own reservation number; this is what the UI shows
  guest_display_name text                        -- Booking.com: reviewer.name. Airbnb: copied from the matched reservation
  headline text                                  -- Booking.com content.headline; Airbnb has none
  source_language_code text                      -- Booking.com content.language_code; null on Airbnb
  review_text text                               -- nullable: provider may submit score-only review
  positive_review_text text                      -- Booking.com, nullable
  negative_review_text text                      -- Booking.com, nullable
  private_feedback text                          -- Airbnb only; guest-to-host, never public
  ota_reply_text text                            -- Booking.com reply.text, read-only
  ota_replied_at timestamptz                     -- Booking.com reply.last_change_timestamp
  raw_payload jsonb not null default '{}'
  linked_complaint_id uuid references customer_complaints(id) on delete set null
  created_at timestamptz not null default now()
  updated_at timestamptz not null default now()
  unique (organization_id, provider, external_review_id)
```

Implemented indexes: `(organization_id, provider, reviewed_at desc)`,
`(organization_id, risk_level, rating_value asc, reviewed_at desc)`,
`(organization_id, property_id, room_id, reviewed_at desc)`, and a partial index for unlinked risky
reviews. `customer_complaints` will gain an optional one-to-one external review link/snapshot only
when a user explicitly converts a review; implementation must enforce that one review cannot create
duplicate linked complaints.

**Risk is server-calculated (revised 2026-08-04):** `risk_level` has exactly three values —
`unrated` / `normal` / `risk`. Airbnb `rating_value <= 3` = `risk`; Booking.com `rating_value <= 7.0`
= `risk`; anything above the boundary = `normal`; missing/unverifiable score = `unrated`. **Boundary
values belong to `risk`.** The earlier Booking `critical` (`< 7.0`) tier was dropped. Airbnb's
`overall_rating` arrives as an int32, so its `risk` band is effectively 1–3.

Reviews are stored **in full regardless of score** — `risk_level` is a classification, not an
ingestion filter. Building/room average ratings depend on the good reviews too, and the Airbnb
endpoint offers no score or date filter anyway.

`rating_breakdown` deliberately preserves provider-specific dimensions rather than fabricating a
cross-provider schema: Airbnb stores `category_ratings[]`, Booking.com stores
`scoring{clean, comfort, facilities, location, staff, value}` — measured 2026-08-07 across all 253
stored reviews. The planned `services` key **does not exist** in the payload (0/253) while `comfort`
does (245/253) and was being dropped; both were corrected and the stored breakdowns backfilled from
`raw_payload`. Booking.com positive/negative text is
independently nullable; both may be absent for a valid score-only review.

**Reservation linkage (corrected 2026-08-06, migration `202608060001_external_reviews_source_reservation.sql`).**
The original note "Airbnb exposes no reservation id" was wrong — measured against our own stored
`raw_payload`, all 2,214 Airbnb reviews carry `reservation_confirmation_code` (e.g. `HMRWNK5RQW`).
It is not a Beds24 bookingId, hence the miss, but the same code lives on our reservations at
`raw_payload->>apiReference` (indexed by `reservations_api_reference_idx`).
(Same-booking lookups in `reservation-lookup.ts` use the stored generated column
`reservations.original_reservation_id = split_part(source_reservation_id, '::room::', 1)` with index
`(organization_id, original_reservation_id)` — migration `202610160002`. The earlier
`LIKE '<id>::room::%'` + `text_pattern_ops` index still seq-scanned under PostgREST's parameterised plans.) `source_reservation_id`
stores the provider-native number for both providers and is what the detail screen displays;
`reservation_id` stays the internal uuid link. The Airbnb match also supplies `guest_display_name`,
since the review payload itself really does carry no reviewer name (numeric `reviewer_id` only).
Room is **not** taken from the matched reservation for Airbnb — the queried `roomId` is the stronger
signal. Unmatched reviews keep NULLs; nothing is inferred.

`private_feedback` is Airbnb's guest-to-host private note. It carries no score and must never feed
risk classification or rating aggregation; clients render it visually separated from the public
review. `ota_reply_text` surfaces a reply that already exists on the OTA — Foldy does not compose
or send replies in v1.

**Field availability is asymmetric between providers.** Airbnb returns no `reservation_id` and no
reviewer name, but the queried `roomId` pins the room exactly. Booking.com returns no room at all,
only a `reservation_id` (Beds24 bookingId) resolved against local `reservations.source_reservation_id`.
Where a payload omits a room or a safe reservation key, `room_id`/`room_label` stay null rather than
inferred. Airbnb reviews are bidirectional: only guest-authored, submitted, non-hidden reviews are
ingested. `raw_payload` is server-side troubleshooting data, not a client rendering contract — and it
matters more than usual because both Beds24 review endpoints are Beta/Alpha. Full workflow:
`docs/product/25-complaint-workflow.md`.

```txt
review_translations (implemented)
  id uuid primary key default gen_random_uuid()
  organization_id uuid not null references organizations(id) on delete cascade
  external_review_id uuid not null references external_reviews(id) on delete cascade
  source_part text not null                      -- review | positive | negative | headline | private
  target_locale text not null                    -- ko | ja | en
  source_locale text
  translated_text text not null
  provider text not null default 'deepl'
  translated_at timestamptz not null default now()
  source_text_hash text not null
  source_char_count integer                     -- 2026-11-10: characters of the source sent to DeepL
  created_at timestamptz not null default now()
  updated_at timestamptz not null default now()
  unique (external_review_id, source_part, target_locale)
```

The server verifies `organization_id` against the parent review on every read/write. Rows with `source_part = 'private'` are not readable by `authenticated` (select policy excludes them, 2026-11-10) — the app reads translations with service_role only. A translation is
reused only while `source_text_hash` equals the current source-review text hash; changed source text
requires a fresh on-demand translation — stored-translation reads (detail · export) also drop rows whose hash no
longer matches (2026-11-10). Monthly DeepL usage is the sum of `source_char_count` over the month, read in
1,000-row pages (rows written before the column fall back to `length(translated_text)`; the migration
backfilled them from the current source).

**2026-11-10 (`202611100003_complaints_hardening.sql`):**
- `customer_complaints.submission_id uuid` · `complaint_comments.submission_id uuid` — client-generated id per compose /
  send. Partial unique index `(organization_id, submission_id) where submission_id is not null` on each. Same id from
  the same org returns the existing row id instead of inserting.
- `external_reviews` column privileges: `authenticated` may select every column **except** `private_feedback` and
  `raw_payload` (table-level select revoked, `anon` revoked). New columns need their own column grant.

### Period rating summaries (implemented derived query contract)

Building/room rating summaries do **not** add a source-of-truth table in v1. The server aggregates
`external_reviews` directly by `organization_id`, `provider`, and `reviewed_at` range:

- building: `property_id` / property snapshot; average `rating_value`, review count, **risk count**
  (`risk_level = 'risk'`) and risk ratio;
- room: only reviews with a reliable `room_id`; same four measures;
- scores are never averaged across providers because Airbnb and Booking.com use different native scales;
- rows without `reviewed_at` are excluded from a selected-period summary;
- `unrated` rows count toward review count only — never toward the average or the risk count;
- reviews with a null `room_id` count toward their building's totals but not toward any room row, so
  the screen states the unmapped remainder explicitly instead of letting building and room sums drift;
- properties where `properties.property_type = 'standalone'` (the Okubo detached-house rule) return a
  building summary only and suppress all room summary rows, even if room mapping data exists. The rule
  keys off the enum, never off a property-name string.

The risk count exists because an average hides a handful of bad stays in a high-volume room. The
`문제 객실` admin view sorts on risk ratio and drills from a risk count straight into that building's
or room's filtered review list.

The range default/control is a design decision, not a schema default. Introduce a cache/materialized
aggregate only after measuring a real query-performance need; it must remain derived exclusively from
`external_reviews`.

## bug_reports

> 쓰기 권한(2026-11-25 `202611250004`, 운영 적용 2026-11-26): `authenticated` 는 SELECT 만, 쓰기는 서버 키만 — `05-rls-permissions.md` 「bug_reports」.

Foldy 앱/시스템 버그 및 제품 문제 신고. **1차 구현 (2026-06-25).** Migration: `supabase/migrations/<timestamp>_bug_reports.sql` (DB engineer 결과 확인 후 파일명 갱신 필요).

```txt
id                    uuid primary key default gen_random_uuid()
organization_id       uuid not null references organizations(id) on delete cascade
reported_by_user_id   uuid not null references profiles(id) on delete restrict
title                 text not null
description           text not null
image_urls            text[] not null default '{}'
status                text not null default 'submitted'
reviewed_by_user_id   uuid references profiles(id) on delete set null
closed_by_user_id     uuid references profiles(id) on delete set null
closed_at             timestamptz
created_at            timestamptz not null default now()
updated_at            timestamptz not null default now()
```

CHECK constraints:
- `char_length(trim(title)) > 0`
- `char_length(trim(description)) > 0`
- `coalesce(array_length(image_urls, 1), 0) <= 5`
- `status in ('submitted', 'reviewing', 'fixed', 'closed')`

Indexes:
- `bug_reports_org_created_idx (organization_id, created_at desc)`
- `bug_reports_reporter_idx (organization_id, reported_by_user_id, created_at desc)`
- `bug_reports_status_idx (organization_id, status, created_at desc)`

Storage: 이미지 → `request-images` 버킷, path: `{organization_id}/bug-reports/{report_id}/{filename}`, 최대 5장.

Permissions: 작성자 본인 SELECT/DELETE(submitted만) · 리뷰어(`owner`, `office_admin`) SELECT · 모든 활성 멤버 INSERT · 리뷰어 status UPDATE. 모든 쓰기는 서비스롤 서버 액션 경유. 자세한 RLS 명세: `docs/engineering/05-rls-permissions.md` → `bug_reports`.

## Attendance / Payroll tables

**As-built — Step 1 schema (2026-06-17), migration `202606170001_attendance_payroll.sql`.** The refined
attendance/payroll policy (decision-log 2026-06-17) is a **session-first** model, not loose event rows.
This supersedes the earlier `attendance_events` / `employment_profiles` draft. Full column-by-column
spec lives in `docs/engineering/11-attendance-payroll-technical-design.md`; this is the data-model
summary. All tables are organization-scoped, carry timestamps, and have **read-only RLS** (no write
policies — all writes go through service-role server actions in later steps; see
`docs/engineering/05-rls-permissions.md`).

Permission foundation:

- `memberships.attendance_payroll_admin boolean not null default false` — explicit per-membership
  attendance/payroll privilege (separate from the broad role names).
- `can_manage_attendance_payroll(org)` SECURITY DEFINER helper = platform admin, OR an active member
  who is the org `owner` or carries the `attendance_payroll_admin` flag. Site master / QR issuance stays
  **owner-only** (enforced in app logic via `has_org_role(org, ['owner'])`).

Tables (12):

| Table | Purpose / key columns |
|---|---|
| `attendance_sites` | registered sites; `print_name` (nullable, migration `202607310002`) = QR 인쇄물 표기용 이름(주로 영문); 비면 `name` 폴백, 화면/기록 표기에는 쓰지 않는다; `latitude`/`longitude`/`allowed_radius_meters` (default **100**), `wifi_ssids text[]` (modeled, PWA-inactive), `is_active`. Owner-managed. |
| `attendance_qr_tokens` | one **active token per site** (partial unique on `site_id where is_active`); reissue revokes + links `replaced_by_token_id`. |
| `attendance_trusted_devices` | **Implemented (2026-07-31, migration `202607310001`).** 근태 QR 딥링크용 "기억된 기기". 컬럼: `token_hash`(**원문 토큰은 저장하지 않는다 — sha256 해시만**), `device_label`("iPhone · Safari" 수준), `last_used_at`, `expires_at`(**180일 슬라이딩**), `revoked_at`. 打刻 **성공 직후**에만 발급/연장된다. **이 자격증명은 출근/퇴근 打刻 두 가지만 허용한다** — 이력·급여·정정·다른 모듈은 여전히 정상 세션이 필요하고, GPS 필수 + 사이트 반경 검증도 그대로다. 로그아웃·기기 주인 변경·관리자 해지·만료로 폐기. See `docs/product/24-attendance-workflow.md` → "Trusted Device". |
| `attendance_sessions` | the core work session; `status` (open/completed/reopened/invalid), `review_state` (normal/review_required/pending_correction/approved_correction/rejected_correction), separate clock-in/out `*_at/_site_id/_method/_qr_token_id/_lat/_long/_accuracy/_device_info`, `operating_date` (Tokyo), `manual_created*`, `manual_location` (free-text work location for off-site / manual entries, migration `202607100004`; overrides the site name in per-user payroll exports), `invalidated*`. **One `open` session per user** (partial unique on `user_id where status='open'`). Methods: `gps_qr`/`gps_wifi`/`manual`. |
| `attendance_breaks` | multiple breaks per session; `started_at`/`ended_at` (open while null). Clock-out-blocked-by-open-break is server-enforced. |
| `attendance_attempt_logs` | every attempt (success/failure) for admin diagnostics; `action_type`, `method`, `failure_reason` (gps_denied/outside_radius/qr_*/wifi_*/open_break_blocks_clock_out/midnight_crossing/open_session_exists). Admin-visible only; no payroll effect. |
| `attendance_correction_requests` | user-submitted corrections; `status` (requested/in_review/approved/rejected), `reason_type`, `target_month` (YYYY-MM-01, migration `202606180003`), `desired_clock_in/out_at/_site_id`, `memo`, `image_urls` (**max 5**), `review_comment`/`reviewed_*`, `target_date` (세션 없는 예외 요청의 근무 날짜, 세션 요청은 null — migration `202610010002`, 2026-10-01). |
| `attendance_session_audits` | append-only manager-action trail; `action_type` (manual_create/manual_update/invalidate/restore/correction_apply/reopen/finalize), mandatory `reason`, `before_json`/`after_json`. |
| `employment_type_history` | per-person `employment_type` (hourly/salaried) with `effective_from`/`effective_to`. Past never reinterpreted. 0-J J5: trigger `employment_type_history_admin_only` (BEFORE INSERT OR UPDATE OR DELETE) — actor = transaction setting `foldy.employment_actor` (set only by RPC `apply_employment_type_change`, service_role, one transaction: delete pending → close active → insert) or `auth.uid()`; the actor must be an active admin-tier member (or active operator member) of the org (42501 `employment_type_admin_only`). UPDATE/DELETE without an actor → 42501 `employment_type_actor_required`. Known limit: a direct service-key INSERT with no actor trusts `created_by_user_id`. FK cascade not checked. 2026-12-24: exclusion constraint `employment_type_history_no_overlap` — periods of one member in one org never overlap (`202702100102`). |
| `hourly_rate_history` | per-person `hourly_rate` with `effective_from`/`effective_to`. Past never changes. This remains the base contractual/default rate layer; one-off busy-day allowances must not be stored here. 2026-12-24: written only through RPC `apply_hourly_rate_change` (one transaction, service_role); exclusion constraint `hourly_rate_history_no_overlap`. |
| `attendance_pay_allowances` | **Implemented (2026-07-10, migration `202607100001`).** Date-based attendance allowance layer for busy/short-staffed days. Columns: `target_date`, nullable `target_user_id` (null = all hourly workers), `allowance_type` (`daily_fixed` / `hourly_extra` — calculation method), `amount_yen`, `category` (`regular` = 추가수당 / `special` = 특별수당, renamed from `reason_type` in migration `202607100003`; decides which payroll column the amount lands in), `memo`, `status` (`active` / `cancelled`), creator/canceller audit fields. Separate from `hourly_rate_history`; reflected into payroll calculation (`attendance-pay.ts`, split into 추가수당/특별수당 buckets) and preserved in the finalized snapshot's `allowance_breakdown jsonb` column. Read-only RLS (own targeted rows or payroll admin); create/cancel via service-role actions only, blocked for a finalized user-month. |
| `attendance_month_snapshots` | per-person per-month payroll snapshot; `status` (draft/finalized/superseded/reopened), `total_paid_minutes`, `gross_amount`, `rate_breakdown jsonb`, `supersedes_snapshot_id`. Migration `202607030003_attendance_finalized_snapshot_unique.sql` enforces at most one `finalized` row per `(organization_id, user_id, target_month)` while preserving historical reopened/superseded rows. |
| `attendance_export_logs` | export audit trail; `export_scope` (monthly_bulk/single_user), `target_month`, `snapshot_ids uuid[]`, `exported_by_user_id`. |
| `attendance_org_settings` | **2026-12-17, migration `202701170101`(운영 적용).** 회사마다 한 줄(PK `organization_id`): `early_clock_in_block_enabled`(false) · `early_clock_in_open_minutes`(1, 0~60) · `late_grace_minutes`(0, 0~120) · `updated_by`. 줄 없음 = 꺼짐. 같은 마이그레이션이 `attendance_sessions.first_start_minutes`(0~1439) · `first_start_source`(application/assignment/work_conditions/default, 둘 다 nullable — 켜진 회사의 QR 출근만, 급여는 읽지 않음)와 `attendance_attempt_logs.failure_reason` 의 `too_early` 를 더한다. 규칙: `docs/product/24-attendance-workflow.md` 「이른 출근 막기」. |
| `transport_reimbursement_reports` | per-user-month transport-cost ledger (migration `202606260001`), **separate from payroll** (`attendance_month_snapshots`). `target_month` (1st of Tokyo month), `status` (draft/submitted/reviewing/approved/rejected/**changes_requested** — the last added in migration `202607030001`; worker-editable like draft/rejected, i.e. "sent back for fixes, please resubmit"), `submitted_at`/`reviewed_at`/`reviewed_by_user_id`/`review_note`, `total_amount_cached` (convenience; items are source of truth). Unique `(organization_id, user_id, target_month)`. Admin review transitions: submitted/reviewing/changes_requested → approved \| rejected \| changes_requested; approved/rejected → **reopen** (back to submitted, drops out of the payroll total until re-approved). |
| `transport_reimbursement_items` | reimbursable transport entries (many per report); `usage_date`, `amount_yen` (>0), `entry_mode` (linked/manual), optional `attendance_session_id`/`property_id`/`room_id`, `work_context jsonb` (building/room/cleaning summary), `memo`, `sort_order`. FKs to session/property/room are `on delete set null`. |
| (2026-11-11, `202611110002`) | 트리거 `sync_transport_report_total`(항목 변경 → 보고서 합계 다시 계산) · `guard_transport_item_report_editable`(제출 · 검토 중 · 승인 보고서의 항목 추가와 amount_yen · usage_date · report_id · entry_mode 변경 금지, 표시 칸 · set null · 삭제는 막지 않음). `entry_mode='linked'` 는 `work_context.linkedSourceType`(attendance · cleaning) + `linkedSourceId` 필수(기존 검사 트리거), 앱이 확인 뒤 적는다. |
| `transport_reimbursement_item_images` | receipt/proof images per item; `storage_path`, `sort_order`. Storage path `{org}/transport-reimbursements/{report_id}/{item_id}/{file}` (5-part). **2026-11-25 (`202611250002`, 운영 적용 · 확인 완료 2026-11-25):** 새 업로드는 **비공개 버킷 `transport-receipts`**(8MB · jpeg/png/webp/gif — 화면 압축이 png · webp 는 그대로, 그 밖은 jpeg 로 바꾸고 gif 는 그대로 보낸다. 압축이 못 여는 heic 등은 원본 그대로 가서 버킷이 거절한다), 예전 파일은 공개 `request-images` 에 남아 있다가 `scripts/dev/move-transport-receipts.mjs` 로 옮긴다. 앱은 서명(10분) · 지우기를 새 버킷 → 예전 버킷 순으로 한다(`src/lib/transport-receipt-storage.ts`). 트리거: `transport_item_images_guard_insert`(항목 → 보고서 순으로 잠그고 항목 · 보고서 짝 · 고칠 수 있는 상태 · **5장 상한** 확인, `sort_order` = 마지막 + 1을 DB 가 매김) · `transport_item_images_guard_delete` · `transport_items_guard_delete`(제출 · 검토 중 · 승인 보고서의 사진 · 항목 삭제 금지 — 보고서를 지울 때의 cascade 는 통과. 잠금 순서는 넣기와 같이 항목 → 보고서). **유일 색인 `transport_item_images_item_path_key` `(item_id, storage_path)`** — 같은 경로를 동시에 두 번 넣어도 행은 하나(적용할 때 이미 겹친 행은 `sort_order` · `id` 가 가장 작은 것만 남긴다). 서버 액션은 이미 있는 경로 · `23505` 를 성공으로 본다. |

Attendance/payroll integrity hardening (2026-07-03):

- Admin manual session writes and correction approval validate chronological order; completed sessions must have `clock_out_at > clock_in_at`.
- Overnight manual clock-out times are resolved to the next Tokyo date when the same-day time would be earlier than clock-in, then flagged for review when crossing Tokyo midnight.
- Finalized user-months are locked against manual session edits, invalidation, restore, and correction approval that would change pay-affecting data.
- Session-less exception approvals create a completed manual attendance session with audit trail.
- Admin payroll/transport views include active members plus inactive members with month activity/snapshots/reports, preventing resigned staff from disappearing from accounting exports.
- Attendance allowances (implemented 2026-07-10) are locked by the same finalized-month rule: once a
  user-month has a finalized snapshot, allowance creation/cancellation for that user-month is blocked
  until reopen and
  re-finalize.

**Step 2 (2026-06-17):** site/QR **backend** — migration `202606170002_issue_attendance_qr_fn.sql` adds
the atomic `issue_attendance_qr(org, site, created_by, token)` function (deactivate old → insert new →
link `replaced_by_token_id`, preserving one-active-per-site). Helpers in `src/lib/attendance-sites.ts`
(create/update/activate site, issue/reissue/revoke QR, list/get/active-QR/history reads). The owner-only
**admin UI is deferred to the web dashboard**; a dev-only `GET /api/dev/attendance/temp-qr` provisions a
temp site + scannable QR for app testing.

**Step 3 (2026-06-17):** worker **GPS + QR clock-in/out** writes `attendance_sessions` (one `open` per
user; Tokyo `operating_date`; clock-in/out site, method `gps_qr`, QR token ref, lat/long/accuracy,
device info; since 2026-10-21 a prior-day open session is moved to `abandoned` and the clock-out is
refused — it no longer flags `review_required`) and logs every attempt to
`attendance_attempt_logs`. Via `submitAttendanceScan` (`src/app/mobile/attendance/actions.ts`,
service-role); the open session is read by `getCurrentOpenSession` (`src/lib/attendance-sessions.ts`).
In-app QR decode uses the `jsqr` dependency. `attendance_session_audits` are still untouched (manager
edits are a later step).

**Step 4 (2026-06-17):** **break tracking** writes `attendance_breaks` (`startBreak`/`endBreak` in
`src/app/mobile/attendance/actions.ts`): one open break at a time, multiple breaks per session, each row
kept individually (open break has `ended_at` null). Clock-out is blocked while a break is open
(`open_break_blocks_clock_out`). Break rows are not logged to `attendance_attempt_logs` (that table is
GPS/QR-oriented). `getCurrentOpenSession` derives the on-break flag + closed-break total + count for the
home.

**Step 5 (2026-06-17):** worker **self-view history** reads `attendance_sessions` + `attendance_breaks`
(+ `attendance_sites` for names) via `src/lib/attendance-history.ts` (`getAttendanceHistory`,
`getAttendanceTodaySummary`) — **strictly self-scoped** (`user_id` = authenticated user + org; no
client-supplied target). No writes, no pay calc; shapes leave room for later correction/pay indicators.
New screen `/mobile/attendance/history`.

**Step 6 (2026-06-17):** **correction / exception requests** write `attendance_correction_requests`
(`createAttendanceCorrectionRequest` in `src/app/mobile/attendance/actions.ts`) — self-only, current or
previous Tokyo month only, reason + desired in/out times + desired site + memo + image_urls (≤5). The
request **never mutates the session** (admin confirms later). Session-linked or session-less (exception).
Photos use the `request-images` bucket's new `attendance-corrections/` folder (storage migration
`202606170003_attendance_correction_storage.sql`). Reads via `src/lib/attendance-corrections.ts`
(self-scoped); the latest per-session status is surfaced on the history screen.

**Step 7 (2026-06-17):** **admin correction review** — `src/lib/attendance-review.ts` (org-wide review
queue + `isAttendancePayrollAdmin` gate) and `src/app/admin/attendance/actions.ts` (approve / reject /
in-review, owner+`attendance_payroll_admin` only). **Approve** updates the linked `attendance_sessions`
row with admin-confirmed final values (review_state → `approved_correction`, open→completed when both
ends present) and writes an `attendance_session_audits` row (`correction_apply`, before/after). **Reject**
(comment required) updates only the request row (no session change). The review-queue UI is live in the
web dashboard.

**Step 8 (2026-06-17):** **manual admin management** (`src/app/admin/attendance/actions.ts`:
`createManualAttendanceSession` / `updateAttendanceSessionAdmin` / `invalidateAttendanceSession` /
`restoreAttendanceSession` (added 2026-07-02), owner+`attendance_payroll_admin` only). Create sets
`manual_created` + `manual_created_by_user_id` + `manual_created_reason` (methods `manual`); update
edits clock-in/out times+sites+review_state; invalidate sets `status='invalid'` +
`invalidated_at/_by_user_id/_reason` (**never hard-deletes**); restore is invalidate's explicit reverse
(recomputes `status` from the session's own clock-in/out, clears the `invalidated_*` fields, resets
`review_state`, blocked on a conflicting open session). Every action requires a reason and writes an
`attendance_session_audits` row (`manual_create` / `manual_update` / `invalidate` / `restore`,
before/after). The admin queue and manual-management surfaces use these actions.

**Step 10 (2026-06-18):** **hourly expected-pay** reads `attendance_sessions` + `attendance_breaks` +
`hourly_rate_history` + `employment_type_history` (effective-date resolution) via `src/lib/attendance-pay.ts`
(`getMonthlyPayView`, self-scoped) — usable sessions only, 1-min paid units, breaks excluded, monthly gross
rounded to 10 yen; no writes, no finalization. `attendance_pay_allowances` (implemented 2026-07-10) adds
a separate date-based allowance layer (`daily_fixed` / `hourly_extra`) without changing base hourly-rate
history; `expectedGross` in the pay view now means base wage + allowance (rounded once at the monthly
layer).
New self screen `/mobile/attendance/pay`. Employment/rate management writes are implemented in the
admin wages console; a dev route `/api/dev/attendance/seed-pay` remains for local testing.

**Step 11 (2026-06-18):** **monthly finalization** writes `attendance_month_snapshots`
(`finalizeAttendanceMonth` / `reopenAttendanceMonth`, owner+`attendance_payroll_admin`). Eligibility
(`src/lib/attendance-finalization.ts`) blocks finalize while review-required / pending-correction / open
sessions or an existing finalized snapshot remain. Finalize inserts `status='finalized'`
(target_month=`YYYY-MM-01`, total_paid_minutes, gross_amount [10-yen rounded], rate_breakdown jsonb,
finalized_by/at, supersedes_snapshot_id); prior non-superseded rows → `superseded` (history preserved).
Reopen flips `finalized` → `reopened` (expected pay resumes). Finalize/reopen are audited in the generic
`audit_logs` table (`attendance_month_finalize` / `attendance_month_reopen`, reason in metadata) — no
schema change. The worker self pay view reflects the finalized snapshot; the admin payroll console
exposes finalize/reopen.

**Step 12 (2026-06-18, file deleted 2026-11-11 — unused):** **payroll-totals data layer** (`src/lib/attendance-payroll-totals.ts`,
`getPayrollTotals(org, ym)`) reads `attendance_month_snapshots` (finalized total) + recomputed expected
pay per hourly worker + `attendance_sessions`/`attendance_sites` (site rollup by clock-in site). Returns
finalized vs expected labor totals, unfinalized worker count, and per-site totals. The query is read-only
and surfaced in the privileged dashboard; owner/`attendance_payroll_admin` gate is enforced by the caller.

**Step 13 (2026-06-18):** **finalized-only export** (`src/lib/attendance-export.ts` `runPayrollExport` +
`exportMonthlyPayroll` / `exportUserPayroll`) reads `attendance_month_snapshots` (status='finalized'
only) + `profiles` (names), serializes a structured CSV (interim, until the operator Excel template), and
writes an `attendance_export_logs` row (organization_id, target_month, export_scope monthly_bulk/single_user,
user_id, snapshot_ids[], exported_by_user_id, meta). owner/`attendance_payroll_admin` only. The admin
console also offers localized Excel and print-to-PDF reports; a dev route streams the legacy CSV path.

**Step 14 (2026-06-18):** **notifications** use the shared `notifications` table + new `attendance_activity`
enum value (migration `202606180001`). New table `attendance_open_session_reminders` (migration
`202606180002`, unique per `(organization_id, user_id, operating_date)` — org-scoped per migration
`202606180003`) holds the once-per-Tokyo-day 18:30 reminder response (`still_working` / `left_work`).
Admin alerts (correction_created, abnormal_session) target owner / `attendance_payroll_admin`; the worker
reminder targets the worker. Scan `GET /api/attendance/reminders` (CRON_SECRET header only; not scheduled as of 2026-11-11). In-app only.

**Bug-fix pass (2026-06-18)** — migration `202606180003_attendance_session_fixes.sql`:
- Added `target_month date` column to `attendance_correction_requests` (enables per-month export and
  session-less corrections outside the current month).
- Changed `attendance_open_session_reminders` unique constraint from `(user_id, operating_date)` to
  `(organization_id, user_id, operating_date)` — organization isolation was missing.
- Added partial index on `attendance_correction_requests` for session-less corrections
  (`session_id IS NULL`).
- Fixed finalization order bug in `finalizeAttendanceMonth` (insert new row before superseding prior).

Wi-Fi attendance (`gps_wifi`) is modeled but **not active** in the PWA. Shared row types +
status/method/reason unions + constants live in `src/lib/attendance.ts`.

## annual_leave_baselines

**Phase 1 foundation (implemented 2026-07-06), migration
`202607060001_annual_leave_hire_date_baseline.sql`.** This table began as the hire-date/baseline slice;
the later request, approval, calendar, document, and export workflow is now implemented.

One row per user: the employee's self-entered "as of today" starting balance for the two pools
tracked by `src/lib/annual-leave.ts` (`computeAnnualLeaveSummary`) — 유급 휴가 (base) and 특별휴가
(one-time 4-year bonus). The accrual schedule itself (10/11/12/14/16/18/20d + 4-year +4d bonus, 2-year
lapse) is computed in app code from `hire_date`, not stored.

```txt
id uuid primary key default gen_random_uuid()
organization_id uuid not null references organizations(id) on delete cascade
user_id uuid not null references profiles(id) on delete cascade
base_amount numeric(5,1) not null default 0    -- 유급 휴가 pool, as of baseline_date
bonus_amount numeric(5,1) not null default 0   -- 특별휴가 pool, as of baseline_date (usually 0)
baseline_date date not null                    -- Tokyo date the baseline was recorded (auto, = today at save time)
created_at timestamptz not null default now()
updated_at timestamptz not null default now()  -- set_updated_at() trigger
unique (organization_id, user_id)
```

RLS: read-only (self row, or org owner/`attendance_payroll_admin`/platform admin org-wide) — same
shape as `transport_reimbursement_reports`. All writes go through the service-role server action
`setAnnualLeaveBaselineAction` (`src/app/mobile/attendance/leave/actions.ts`), which also sets
`profiles.hire_date`. Self-service upsert — one row per user, overwritten (not versioned) on
re-save. Reads: `getMyAnnualLeaveSummary` (`src/lib/annual-leave-server.ts`) returns null when either
`hire_date` or this row is missing, which routes the mobile screen to the "hire date missing"
self-entry form instead of the balance view.

Implemented follow-up: approved usage is deducted from the correct leave pools; admin hire-date/grant
editing is available in the leave balance view; and current workflow gates exclude hourly/part-time
membership paths according to the documented salary-based rule.

**2026-11-11 (`202611110002`):** `confirmed_at timestamptz` · `confirmed_by_user_id uuid` — 본인 첫 설정은 null(「확인 전」),
결재자 확인(`confirmEmployeeLeaveBaselineAction`) · 관리자 저장(본인 아닌 사람)이 채운다. 마이그레이션 뒤 기존 행은 전부 null.

## annual_leave_requests

**Phase 2 backend. Stage 1 (request submission/cancellation, implemented 2026-07-06) and stage 2
(admin approval review, implemented 2026-07-07) are both live** — migration
`202607060002_annual_leave_requests.sql` (no new migration was needed for stage 2; it reuses the
approval/reject columns already defined here). Document numbering, printable 休暇届 output, calendar,
ledger, and exports are also implemented; see `docs/product/26-annual-leave-workflow.md`.

Confirmed policy this schema encodes:

- approver = any member with `memberships.leave_approver_role` set — either one approving completes
  the request (no sequential chain)
- attachments are optional
- e-signature is an approval "stamp" (button click; name + timestamp recorded on approval), not a
  drawn signature
- 경조휴가(`annual`)/기타(`other`) requests never affect the accrual pools; 유급휴가(`paid`) draws
  the base pool; 특별휴가(`special`) draws the bonus pool only (see `src/lib/annual-leave.ts`)

```txt
id uuid primary key default gen_random_uuid()
organization_id uuid not null references organizations(id) on delete cascade
user_id uuid not null references profiles(id) on delete cascade
applicant_name text not null          -- snapshot at submit time, survives later profile name changes
leave_type text not null              -- annual(경조) | paid(유급) | special(특별휴가) | other(기타)
start_date date not null
end_date date not null                -- check: end_date >= start_date
duration_unit text not null default 'full'  -- full | am | pm
days_count numeric(4,1) not null      -- allows .5 for half-day
reason text not null
emergency_contact text not null
image_urls text[] not null default '{}'     -- optional, max 5
status text not null default 'requested'    -- draft | requested | approved | rejected | cancelled
submitted_at timestamptz              -- null while draft
approved_by_user_id uuid references profiles(id) on delete set null
approved_role text                    -- department_head | senior_managing_director; 0-J J3c: written as null, not read (stamp = approver's name, approved_by_user_id)
approval_kind text                    -- 0-J J3c (202612150101): null = approved by another approver | 'sole_admin_self' = the applicant was the org's only active non-operator member with leave.approve, approved at submit by approve_annual_leave_request_sole_admin (service_role only; locks request → org memberships FOR SHARE → organizations FOR UPDATE, then counts)
approved_at timestamptz
rejected_by_user_id uuid references profiles(id) on delete set null
rejected_reason text
rejected_at timestamptz
cancelled_at timestamptz
cancelled_by_user_id uuid references profiles(id) on delete set null  -- admin revoke or self-cancel (202607090001)
cancelled_reason text                 -- optional (202607090001)
document_number text                  -- 休暇届 no. AL-YYYY-MM-NNN, assigned on approval (202607080001)
created_at timestamptz not null default now()
updated_at timestamptz not null default now()  -- set_updated_at() trigger
```

**2026-11-11 (`202611110002`):** `excluded_dates date[] not null default '{}'`(안 A — 원래 휴무라 뺀 날, 일수 = 기간 − 이 수,
기간 60일 이하 check) · `submitted_via text`(mobile · admin · admin_proxy, check). 승인은 `approve_annual_leave_request_atomic`
(service_role 전용 — 행 · 사람 잠금, 반차 겹침(`annual_leave_half_day_span`), `stale` 확인, `balance_override_reason`, 문서 번호 숫자 최대 + 1).
설계: `docs/product/26-annual-leave-workflow.md` → 「점검 수정 1차」.

**Stage 3 — 休暇届 document (implemented 2026-07-08):** `document_number` (migration
`202607080001_annual_leave_document_number.sql`) holds the printable form number `AL-YYYY-MM-NNN`
(`YYYY-MM` = approval month, Asia/Tokyo; `NNN` = zero-padded per-org/month sequence), assigned on approval
(best-effort, never blocks the approval). A partial unique index `(organization_id, document_number)`
guards collisions; the migration backfills existing approved rows. No separate documents table — the A4
休暇届 is derived from the request row + approver name; the 문서 sub-tab reads it via `listLeaveDocuments`.

Permission foundation: `memberships.leave_approver_role text` (values `department_head` = 대표/CEO,
`senior_managing_director` = 전무, matching the two stamp boxes on the paper form's 결재란 — 부서장
column is filled by the company's 대표) + `is_leave_approver(org)` SECURITY DEFINER helper, same
shape as `attendance_payroll_admin`/`can_manage_attendance_payroll` but a role enum instead of a
boolean since the (not-yet-built) printed document needs to know which stamp box an approval fills.

**Stage 2 (implemented 2026-07-07):** `approved_by_user_id`/`approved_role`/`approved_at` and
`rejected_by_user_id`/`rejected_reason`/`rejected_at` are now actually written by the admin approval
queue at `/admin/attendance/leave`, via `approveLeaveRequestForApprover` /
`rejectLeaveRequestForApprover` (`src/lib/annual-leave-approvals-server.ts`, service-role,
organization-isolated, re-verifies `is_leave_approver`). Approve transitions `status: requested →
approved` only from `requested`; reject transitions to `rejected` with an optional (not required)
reason, per confirmed policy. Usage deduction into `computeAnnualLeaveSummary`'s `usedDays`/
`specialUsedDays` is still not wired — approval does not yet affect the balance calculation itself.

RLS: read-only (self row, or `is_leave_approver(org)`/platform admin org-wide) — no write policies;
all writes go through service-role server actions `submitLeaveRequestAction` /
`cancelLeaveRequestAction` / `deleteLeaveRequestDraftAction`
(`src/app/mobile/attendance/leave/actions.ts`). `submitLeaveRequestAction` takes an optional
`requestId`: omitted → insert a new row; present → `updateDraftLeaveRequest` overwrites that row in
place (only while it's still `status = 'draft'`) and, if not saving as a draft again, transitions it
to `requested` — this is how "임시저장" (save draft) is resumed and finished from
`/mobile/attendance/leave/new?id=<id>`. `deleteLeaveRequestDraft` (only callable while still `draft`)
hard-deletes a draft — surfaced as a swipe-to-delete row in `leave-history.tsx` (reuses the
`notification-list.tsx` `SwipeItem` interaction). Storage: optional evidence images reuse
`request-images` at `{org_id}/annual-leave-requests/{request_id}/{filename}` (max 5, same convention
as attendance-corrections/transport-reimbursements).

**Team calendar visibility (2026-07-06, migration `202607060003_annual_leave_approved_visibility.sql`).**
Confirmed: the mobile leave calendar (L5) shows every employee's **approved** leave, including the
viewer's own — an additive SELECT policy `annual_leave_requests_org_approved_select`
(`status = 'approved' AND has_active_membership(org)`) grants this on top of the existing
self-or-approver policy. Pending/rejected/draft/cancelled requests are never visible org-wide.
Query: `listApprovedLeaveForMonth` (`src/lib/annual-leave-requests-server.ts`), rendered by
`leave-calendar.tsx` with real month/year navigation (`?ym=` query) — replacing the earlier
hardcoded July-2026 mock calendar.

## membership_permission_overrides

**Implemented (schema 2026-07-09; UI/actions/enforcement completed 2026-07-13).** See
`docs/product/27-permission-override-workflow.md`.

Purpose: let `owner` / `senior_managing_director` / `developer_super_admin` grant one specific person a specific, named,
**time-bound** feature exception **without** changing their role and without a new migration per
exception type. This is additive to — not a replacement for — the seven-role model and the three
existing per-feature flags (`memberships.attendance_payroll_admin`, `memberships.leave_approver_role`,
`profiles.can_generate_report`), none of which this migration touches.

```txt
id uuid primary key default gen_random_uuid()
organization_id uuid not null references organizations(id) on delete cascade
user_id uuid not null references profiles(id) on delete cascade   -- the person receiving the exception
permission_key text not null           -- OPEN whitelist, no DB enum/CHECK (managed in app code, src/config/roles.ts style)
granted_by_user_id uuid references profiles(id) on delete set null
reason text not null                   -- mandatory reason (audit)
expires_at timestamptz not null        -- time-bound BY DESIGN; no permanent grants through this system
revoked_at timestamptz                 -- null = still active (if not expired)
revoked_by_user_id uuid references profiles(id) on delete set null
created_at timestamptz not null default now()
-- check: granted_by_user_id <> user_id   -- DB-level self-grant guard (double defense; server action also checks)
```

Design notes:
- `permission_key` is `text` at the DB layer, while the closed application whitelist lives in
  `src/config/permission-overrides.ts`: `order_processor`, `maintenance_status_change`,
  `property_room_manage`, and `can_generate_report`. It can never be `"role"`; role changes stay on the
  existing role-change flow (`updateMemberRole`).
- `expires_at` is `not null` — no permanent/indefinite grants through this system by policy.
- No `updated_at` (revoke is a one-shot write of `revoked_at`/`revoked_by_user_id`); no `set_updated_at`
  trigger.
- Actor columns (`granted_by_user_id`/`revoked_by_user_id`) use `on delete set null` so the audit row
  survives an actor's profile deletion — same convention as `reviewed_by_user_id`/`approved_by_user_id`
  elsewhere.

New SECURITY DEFINER helper `has_permission_override(org, user, key) → boolean` (same style as
`has_org_role`/`is_platform_admin`): true iff an **active** row exists (`revoked_at is null AND
expires_at > now()`). Migration `202607130004_permission_override_enforcement.sql` wires it into
orders, maintenance, and property/room RLS; `can_generate_report` is enforced in application code.

Indexes: partial `(organization_id, user_id, permission_key) where revoked_at is null` (helper hot
path) + `(organization_id, user_id)` (admin browse). RLS: read-only, owner/platform-admin only — see
`docs/engineering/05-rls-permissions.md`.

## Storage buckets — batch note

Linen/board/todo image uploads reuse the existing client-compressed pattern. Linen uses the existing
`request-images` bucket under the `linen-returns/` path; the earlier dedicated `linen-images` option was
not adopted. Board file attachments use their documented private attachment path/bucket contract.

## Initial RLS Direction

Basic rules:

- Users can only access rows for organizations where they have active membership.
- Developer/Super Admin can access all organizations.
- Part-time Staff can create/view requests but cannot change statuses.
- Order request processing is office-level only.
- Price/revenue data is not stored in Foldy MVP reservation tables.

## Resolved Decisions

- CS Staff is treated as office-level for order request processing (can approve/reject/process orders).
- Shared `attachments` table is not used. Each feature table stores `image_urls text[]` directly.
- Hard delete is the MVP policy. Cascades or blocks are handled per-table per FK.
- Reservation raw payloads are stored in `reservations.raw_payload jsonb` for recovery. A separate `beds24_webhook_events` table stores ingestion processing results (webhook + reconciliation) for observability — it is a result log, not raw-payload storage.

## Open Questions

- Which exact actions must be audit logged in MVP?
- Should hard delete cascade related records or be blocked when related records exist (currently varies by table)?
- Will age and profile photo be added to the profile editing screen?
## 2026-07-10 Reservation Calendar Metadata

### `public.property_operation_infos`

> `organization_id` 는 바꿀 수 없다 — 트리거 `property_operation_infos_forbid_org_change`(`forbid_organization_id_change()`, 202611260003, 모든 역할 · 42501).

Organization-scoped shared building-operation metadata used by both admin and mobile calendars.

- `organization_id`
- `canonical_name`
- `address_ko`
- `address_ja`
- `address_en`
- `shared_access jsonb`
- `room_access jsonb` — **비움(E0g, 2026-12-16)**: 늘 `[]`(check `property_operation_infos_room_access_empty`). 방 출입 번호는 `access_codes`(Vault)에 — 아래 E0 · E0g 절. 칸은 옛 앱 select 때문에 남김
- `note`
- timestamps

Constraints / behavior:

- unique on `(organization_id, canonical_name)`
- stores overrides on top of the static property seed metadata
- intended for shared address, access, and ops-note editing from admin calendar
- **2026-11-12:** a saved row is authoritative — an emptied `shared_access` / `room_access` (or blank codes) stays empty instead
  of falling back to the seed (`PROPERTY_MAP_META`); the seed is used only when there is no row, or when the table is missing
  (42P01 · PGRST205). Other read errors surface as `loadFailed` (no stale seed codes).
  **0-D ② (2026-12-07) 이후 바뀜:** 코드 시드의 출입 번호는 지워졌다 — 바탕은 회사 건물 카탈로그(주소 · 링크만, `propertyMapMetaBase`), 출입 번호는
  저장된 줄에서만 온다. 줄이 없으면 출입 번호는 비어 있다(`src/lib/property-operation-info.ts` `loadPropertyMapMeta`). 그래서 G3 지원 보기에서 이 표가
  0줄(§4-5 비밀 칸 제외)이어도 다른 회사 · 시드 번호가 나오지 않는다. Saves are conditional on the
  `updated_at` seen when editing started (`null` = insert only if absent); a mismatch returns `conflict` + the current row.
  Rules: `src/lib/property-operation-info-rules.ts`.
- **2026-11-13 (`202611130003`, 운영 적용 2026-11-13):** `guest_info jsonb` + `guest_info_updated_at` — guest-facing building info for guest messages (doc 47 §6-3). Separate version column so staff-field saves and guest-info saves never conflict with each other; see 「손님 메시지 3 · 4단계」 below.

## 2026-08-03 `attendance_correction_requests` — 철회 상태 추가

마이그레이션 `202608030001_attendance_correction_cancel.sql` (원격 적용 완료).

- `status` CHECK: `requested | in_review | approved | rejected` → **`cancelled` 추가**
- `cancelled_at timestamptz` 추가 — `status = 'cancelled'` 일 때만 채워진다. 행위자는 항상
  `requested_by_user_id`(본인만 철회 가능)라 별도 컬럼을 두지 않았다.

대기 큐(`getAdminAttendanceCorrections`)와 마감 판정(`getFinalizationEligibility`)은
`requested|in_review` 만 세므로 `cancelled` 는 두 곳에서 자동으로 빠진다 — 별도 인덱스 불필요.

## 2026-09-09 `job_applications` — 채용 지원서 수신

마이그레이션 `202609090001_job_applications.sql` (원격 적용 완료).

외부 채용 사이트(haru-recruit / Firebase)에서 넘어온 지원서를 보관·심사한다. 도메인 계약은
`docs/product/30-recruit-workflow.md`.

새 enum `job_application_status`: `pending | screening | interview`.
(최초에는 `hired`/`rejected` 가 있었으나 2026-09-09 제거 — `202609090003`.)

주요 컬럼:

- 원본 식별 — `source`(`applications` | `applicants`, Firestore 컬렉션 이름), `external_id`(문서 ID)
- 공고 — `job_external_id`, `job_title`, `employment_type`, `applied_position`
- 지원자 — `applicant_name`(NOT NULL), `age`, `gender`, `phone`, `kakao_id`, `address`,
  `commute_time`, `uniform_size`
- 체류 — `nationality`, `visa_type`, `visa_period`
- 조건 — `work_days text[]`, `days_per_week`, `duration`, `start_date`
- 경험 — `has_industry_exp`, `industry_tasks text[]`, `source_channel`(지원 경로), `motivation`
- 이력서 — `resume_file_name`, `resume_source_url`(**서버 전용**, 토큰 포함 Firebase URL),
  `resume_path`(비공개 버킷 `recruit-resumes` 경로)
- 심사 — `status`, `status_changed_at`, `status_changed_by_user_id`, `review_note`
- 시각 — `applied_at`(원본 접수 시각, 판독 불가 시 NULL), `imported_at`
- `raw_payload jsonb` — **서버 전용** 원문 사본 (2026-12-03 `202612030101`: ≤ 64KB 제약 · `authenticated` 는 신호 칸 4개만 읽음 · 메모 저장 함수
  `recruit_save_review_note` — 맨 아래 「2026-12-03 채용 점검 수정」)

Constraints / behavior:

- unique on `(organization_id, source, external_id)` — 재전송·백필 재실행이 중복을 만들지 않는다
- 수신 경로는 **지원자 정보 컬럼만** 갱신한다. 심사 상태·메모·합격 연결은 덮지 않는다
- `applied_at` 은 nullable — 접수 시각을 지어내지 않는다
- 인덱스: 최근 지원 순 / 상태별 / `pending` 부분 인덱스 / 이력서 미복사 부분 인덱스
- 새 스토리지 버킷 `recruit-resumes` 는 **비공개**(`public = false`). 다른 첨부 버킷과 다르다 —
  이력서는 개인정보 문서라 서명 URL 로만 연다

### 2026-09-09 후속 — 합격·불합격 제거

마이그레이션 `202609090003_job_application_status_triage_only.sql` (원격 적용 완료).

- enum 에서 `hired` / `rejected` 제거 → `pending | screening | interview`
- 컬럼 `invite_code_id` / `hired_user_id` / `hired_at` **삭제**. `hired` 가 없으면 채워질 수 없는
  자리다(194건 전부 null 이었다)
- enum 값은 제거가 불가능해 새 타입으로 갈아 끼운다. **부분 인덱스(`where status = 'pending'`)를
  먼저 내려야 한다** — 술어가 타입 변경 중 재해석되지 못해 실패한다

버킷 `recruit-resumes` 의 허용 형식은 `202609090002` 에서 넓혔다(.hwp/.heic/.xlsx 가 실제로 들어와
거부됐다). 목록에 없는 형식은 코드가 `application/octet-stream` 으로 낮춰 저장한다.

### 2026-09-09 후속 — Realtime 활성화

마이그레이션 `202609090004_enable_job_applications_realtime.sql` (원격 적용 완료).

- 이 테이블은 `supabase_realtime` publication 에 들어 있다(`reservations` 에 이은 두 번째).
- 콘솔은 **신호만** 받고 행 데이터는 쓰지 않는다 — 갱신은 서버 렌더를 다시 받는다
  (`src/components/admin/recruit/recruit-live-refresh.tsx`).
- select RLS 가 그대로 적용되므로 owner / 전무 / office_admin / platform_admin 이 아닌 세션은
  구독해도 아무 신호를 받지 못한다.
- **DELETE 는 배달되지 않는다.** RLS 가 걸린 테이블에서 realtime 이 DELETE 를 필터링하려면
  `replica identity full` 이 필요한데, 그러면 지워진 행 전체가 WAL 로 나간다. 삭제는 드물고
  수동이라 개인정보를 더 흘리는 쪽을 택하지 않았다.


### 2026-10-15 `annual_leave_requests` — Realtime 활성화

마이그레이션 `202610150001_enable_annual_leave_requests_realtime.sql` (원격 적용 완료 2026-10-15).

- `supabase_realtime` publication 세 번째 테이블. PC 연차 승인 화면(`/admin/attendance/leave`)이 공용
  `AdminLiveRefresh`(`src/components/admin/shared/admin-live-refresh.tsx`)로 **신호만** 받아 서버 렌더를 다시 받는다.
- select RLS(`annual_leave_requests_self_or_approver_select` 등)가 그대로 적용 — 승인자가 아니면 남의 신청 신호는 안 온다.
- DELETE 는 배달되지 않는다(replica identity 기본값). 지우는 건 승인 화면에 안 뜨는 임시저장(draft)뿐이라 문제없다.
- **구독 전에 로그인 토큰을 소켓에 싣는다**(`auth.getSession()` → `realtime.setAuth()`). 쿠키 세션이 읽히기 전에 붙으면
  anon 으로 들어가 `invalid column for filter organization_id` 로 거절되고 신호가 영영 오지 않는다 — anon 은 이 테이블들에
  열 권한이 없다(2026-10-15 실측). 같은 구조인 캘린더 · 채용 구독도 같은 경합에 걸릴 수 있다.

## 2026-09-29 `beds24_block_logs` — Beds24 차단 전송 로그

마이그레이션: `supabase/migrations/202609290001_beds24_block_logs.sql` (운영 적용 2026-09-29).
판매 캘린더 「이력 → Beds24 전송」 탭이 읽는다(`docs/product/33-calendar-write-features.md` → 「이력 · 전송 로그」).

가격·최소숙박은 `beds24_price_jobs` 가 작업마다 상태·객실별 결과를 남긴다. 차단은 큐 없이 바로 쓰고
성공하면 `room_block_snapshots` 만 남아 **실패 기록이 없었다.** 서버 액션(`runBlockChange`)이 Beds24 에
보낸 **구간 하나**(한 객실의 연속된 밤)마다 성공·실패를 한 줄 남긴다. 이력이라 고치지 않는다.

| 컬럼 | 뜻 |
| --- | --- |
| `action` | `block` · `unblock` |
| `status` | `succeeded` · `failed` |
| `property_name` · `room_label` · `external_room_ids` | 어느 방(같은 물리 방의 모든 Beds24 유닛) |
| `start_date` · `end_date` · `nights` | 막은 밤 범위(양끝 포함), 성공 시 밤 수 |
| `reason` · `detail` | 실패 사유 코드(`block-write.ts`)와 세부 |
| `requested_by` · `requested_by_name` | 누른 사람 |

인덱스 `(organization_id, created_at desc)`. 쓰기는 `recordBlockLog()`(`src/lib/beds24/block-log.ts`) —
던지지 않는다(로그 실패가 이미 반영된 차단을 실패로 만들면 안 된다).

## 2026-09-29 `price_change_logs.field` — `blackout` 추가

마이그레이션: `supabase/migrations/202609290002_price_change_logs_blackout.sql` (운영 적용 2026-09-29).
허용 값 `price1 · price2 · price3 · min_stay` 에 **`blackout`** 추가 — 판매 캘린더 「이력 → 변경 이력」이 가격·최소숙박·
차단을 한 이력으로 보여준다. 차단은 상태라 `old_value`/`new_value` 가 **1 = 차단, 0 = 열림**.

| `adjust_mode` | 누가 남기나 |
| --- | --- |
| `amount` · `percent` · `min_stay` | 우리 앱 가격·최소숙박 작업(워커, `job_id` 있음) |
| `block` | 우리 앱 차단·해제(서버 액션, `job_id` 없음 — 같은 시각으로 묶는다) |
| `beds24` | Beds24 에서 바뀐 것을 요금 동기화가 이전 값과 비교해 잡은 것(가격 `price1` · 최소숙박 · 차단) |

## 2026-09-30 `beds24_try_lock` / `beds24_release_lock` — 락을 DB 가 한 문장으로 판정

마이그레이션: `supabase/migrations/202609300001_beds24_lock_rpc.sql` (운영 적용 2026-09-30).
계약: `docs/product/33-calendar-write-features.md` → 「Beds24 락이 「읽고 → upsert」 경쟁을 지던 것」.

`beds24_sync_locks`(`202609240002_beds24_sync_locks.sql`)를 잡고 놓던 예전 방식은 **읽고 → upsert** 두
단계였다 — 두 인스턴스가 같은 순간 읽으면 둘 다 「비어 있다」로 보고 둘 다 락을 잡았다고 믿었다.

| 함수 | 시그니처 | 하는 일 |
| --- | --- | --- |
| `beds24_try_lock` | `(p_name text, p_locked_by text, p_ttl_ms integer, p_lock_id text) returns boolean` | `insert … on conflict (name) do update … where l.expires_at <= now()` — 만료된 행만 덮어쓴다. 시각은 전부 DB `now()` |
| `beds24_release_lock` | `(p_name text, p_lock_id text) returns boolean` | 그 `lock_id`(metadata 안)일 때만 `expires_at = now()` 로 만료시킨다. 지우지 않는다 — 진단에 쓸모 있다 |

둘 다 `language sql`, `SECURITY INVOKER`(정의자 권한이 필요 없다 — 호출자가 이미 service_role). **호출자는
service_role 뿐이다**: `revoke all … from public, anon, authenticated` 후 `grant execute … to service_role`.
호출부: `src/lib/beds24/sync-locks.ts` → `acquireBeds24Lock`/`releaseBeds24Lock`. 워커의 심장 박동
(`touchWorkerLock`)과 고아 잠금 회수(`breakOrphanedWorkerLock`)도 `beds24_release_lock` 을 그대로 쓴다.

## 2026-09-30 `upsert_room_daily_rates_if_newer` — 요금 동기화가 더 새 값을 못 덮게

마이그레이션: `supabase/migrations/202609300002_room_daily_rates_upsert_if_newer.sql` (운영 적용 2026-09-30).
대상 테이블: `room_daily_rates`(`202609170002_room_daily_rates.sql`). 계약:
`docs/product/33-calendar-write-features.md` → 「요금 upsert 가 DB 에서 한 번 더 「더 새 값」을 지킨다」.

`upsert_room_daily_rates_if_newer(p_rows jsonb) returns table (written_room_id uuid, written_stay_date date)`
— `p_rows` 는 `(organization_id, room_id, stay_date, price1, price2, price3, min_stay, max_stay, num_avail,
override_kind, synced_at)` 레코드 배열(jsonb). `on conflict (room_id, stay_date) do update … where
r.synced_at < excluded.synced_at and r.organization_id = excluded.organization_id` — 기존 행의
`synced_at` 이 이번 값보다 **크면**(그 사이 다른 쓰기가 더 나중에 반영됐으면) 그 칸은 건너뛴다. **실제로
쓴 `(room_id, stay_date)` 만 반환**한다 — 호출부가 건너뛴 칸을 「Beds24 가 바꿨다」로 잘못 남기지 않게.

호출자는 service_role 뿐(`revoke … from public, anon, authenticated` / `grant execute … to service_role`).
`language sql`, `SECURITY INVOKER`. 호출부: `src/lib/beds24/room-rates-sync.ts`(요금 동기화) ·
`src/lib/beds24/price-job-worker.ts` 의 `patchLocalRates`/`refreshLinkedLocalRates`(가격 작업 워커가 검증
통과 값을 즉시 로컬에 반영할 때)는 일반 `upsert()` 를 쓰되 자기 쓰기 시각을 `synced_at` 으로 찍어 같은
규약을 지킨다.

## 2026-10-21 `beds24_property_rates_state` — 건물별 요금 읽기 상태

마이그레이션: `supabase/migrations/202610210001_beds24_property_rates_state.sql`. 계약:
`docs/product/33-calendar-write-features.md` → 「안전망은 건물을 나눠 돈다 · 웹훅이 놓친 변경 감지」.

| 열 | 형 | 뜻 |
| --- | --- | --- |
| `external_property_id` | text PK | Beds24 건물 번호. 건물당 한 줄 |
| `organization_id` | uuid FK → organizations | 그 건물의 조직 |
| `last_full_read_at` | timestamptz null | 12개월을 오류 없이 다시 읽기 **시작한** 마지막 시각 — 안전망은 이 값이 오래된(null 먼저) 건물부터 돈다 |
| `last_full_read_source` | text null | `webhook` · `tick` · `net` |
| `last_webhook_at` | timestamptz null | 이 건물 재고(가격) 웹훅이 마지막으로 도착한 시각(디바운스로 미룬 배달 포함) |
| `last_missed_at` · `last_missed_changes` | timestamptz · int null | 안전망이 웹훅이 놓친 가격 변경을 찾은 마지막 시각과 칸 수 |
| `updated_at` | timestamptz | |

인덱스 `(last_full_read_at nulls first)`. 쓰기: `src/lib/beds24/property-rates-state.ts`. 서비스 롤 전용(05 문서).

## 2026-09-30 `beds24_deferred_refreshes` · Beds24 틱 함수 — 쿨다운이 풀리면 이어받기

마이그레이션: `supabase/migrations/202609300003_beds24_deferred_refreshes.sql`,
`supabase/migrations/202609300004_beds24_tick_cron.sql` (**운영 미적용** — 리드 검토 후 적용).
계약: `docs/product/33-calendar-write-features.md` → 「쿨다운이 풀리면 1분 안에 이어서 보낸다 · 미뤄 둔 웹훅 재조회」.

### `public.beds24_deferred_refreshes` — 미뤄 둔 건물 재조회

가격·재고 웹훅이 쿨다운·가격 작업 대기 때문에 물러났거나, 읽다가 실패했을 때 「이 건물은 다시 읽어야
한다」를 남긴다. **건물당 한 줄.**

| 컬럼 | 타입 | 비고 |
| --- | --- | --- |
| `external_property_id` | `text` PK | Beds24 propId |
| `organization_id` | `uuid` not null → `organizations(id)` on delete cascade | 재조회를 어느 조직으로 돌릴지 |
| `reason` | `text` not null, check `cooldown` · `price_job` · `failed` | 마지막으로 남은 이유 |
| `requested_at` | `timestamptz` not null default `now()` | 가장 최근 요청 시각. 읽기 **시작 시각 이하**일 때만 지운다 |
| `attempts` | `integer` not null default 0 | 틱의 실패 횟수. 5 이상이면 틱이 더 안 부른다. 새 웹훅이 0 으로 되돌린다 |
| `last_error` | `text` null | `room-rates:*` 실패 코드만(토큰·본문 없음) |
| `updated_at` | `timestamptz` not null default `now()` | |

인덱스: `(requested_at)` — 틱이 오래된 것부터 집는다. 쓰는 곳: `src/lib/beds24/price-webhook.ts`
`refreshBeds24Property`(upsert · 성공 시 delete), `src/app/api/beds24/tick/route.ts`(attempts 증가).

### 함수

| 함수 | 시그니처 | 하는 일 |
| --- | --- | --- |
| `beds24_tick_token_ok` | `(p_token text) returns boolean` | Vault `beds24_tick_token` 과 SHA-256 다이제스트끼리 비교. 값은 돌려주지 않는다. 32자 미만은 거부 |
| `beds24_tick_if_needed` | `() returns text` | 쿨다운(`beds24_sync_locks.api_cooldown`) · 틱 락(`beds24_tick`) · 대기 작업(`queued` 또는 15분 넘은 `processing`) · 재시도 한도 안의 미뤄 둔 재조회를 보고, 필요할 때만 `net.http_post` 로 `/api/beds24/tick` 호출. 반환 `cooldown`·`busy`·`idle`·`not_configured`·`fired` 가 `cron.job_run_details` 에 남는다 |

둘 다 `SECURITY DEFINER` · `search_path = ''` (Vault 를 읽어야 해서). `revoke all … from public, anon,
authenticated` + `grant execute … to service_role`. `auth.uid()` 판정 헬퍼가 아니다 — 호출자는 pg_cron
(postgres)과 틱 라우트(service_role)뿐이다.

pg_cron 잡 `beds24-tick` (`* * * * *`) → `select public.beds24_tick_if_needed()`. 확장: `pg_net`(이
마이그레이션에서 활성화), `pg_cron`·`supabase_vault`·`pgcrypto`(기존). Vault 시크릿 `beds24_tick_token`
(SQL 안에서 난수 생성) · `beds24_tick_url`. 판단 조건은 `src/lib/beds24/tick-plan.ts` `decideBeds24Tick`
과 같게 유지한다(`src/lib/__tests__/beds24-tick-plan.test.ts` 가 이름·한도 일치를 검사).

**예약 보정 정기 실행 (`202612020001_beds24_reconcile_cron.sql`, 2026-12-02 · 운영 적용 완료)** — 표 없음.

| 함수 | 시그니처 | 하는 일 |
| --- | --- | --- |
| `beds24_reconcile_cron_token_ok` | `(p_token text) returns boolean` | Vault `beds24_reconcile_cron_token` 과 SHA-256 다이제스트끼리 비교. 값은 돌려주지 않는다. 32자 미만은 거부 |
| `beds24_reconcile_cron_fire` | `() returns text` | 최근 5시간 안에 성공한 전체 보정(`beds24_webhook_events` 의 `trigger_source = 'reconciliation'` · `http_status < 400`(207 포함) · `organization_id is null`)이 있으면 `recent`, Vault 값이 없으면 `not_configured`, 아니면 `net.http_post` 로 `/api/beds24/reconcile` 호출 후 `fired` |

둘 다 `SECURITY DEFINER` · `search_path = ''` · service_role 만 실행. 주소는 Vault `guest_messages_cron_base_url`
(손님 메시지와 공용). pg_cron 잡 `beds24-reconcile` (`43 */6 * * *`) → `select public.beds24_reconcile_cron_fire()`.

**2026-12-02 `202612020002_cron_base_url_vault.sql` (PMS 0-A ②, 2026-12-02 운영 적용)** — `public.app_cron_base_url()`(`SECURITY DEFINER` · `search_path = ''` ·
service_role 만): Vault `app_cron_base_url` 을 앞뒤 공백 · 끝 `/` 떼고 돌려주고, 없거나 비면 null.
1분 틱 함수 4개(`beds24_tick_if_needed` · `automation_tick_if_needed` · `ops_stats_tick_if_needed` · `task_report_tick_if_needed`)는 같은 이름 ·
인자로 다시 정의되어 주소를 ① `app_cron_base_url() || '/api/…'` ② 없으면 작업별 `*_tick_url` 그대로 ③ 둘 다 없으면 `not_configured` 순으로 고른다.
pg_cron 작업은 그대로.
검사: `src/lib/__tests__/cron-base-url-sql.test.ts`(PGlite).

## 2026-10-01 `beds24_block_logs` 차단 사유 컬럼

- `purpose text` — `repair` · `cleaning` · `owner` · `other` 중 하나 또는 null(체크 제약). 차단을 **걸 때만**.
- `memo text` — 200자 이하(체크 제약).
- 기존 `reason` 은 전송 실패 코드 그대로. 마이그레이션 `202610010001_block_log_purpose.sql`. 화면 계약은
  `docs/product/33-calendar-write-features.md` → 「차단 사유」.
- `beds24_price_jobs.adjust_mode` 에 `revert`(수정 되돌리기)가 생겼다 — 제약 없는 text 라 스키마 변경 없음.

## 2026-10-02 `room_listing_links` 룸 링크

유닛(`rooms`) 하나 × 채널(`airbnb` / `booking`) 하나의 리스팅 링크. 마이그레이션 `202610020001_room_listing_links.sql`,
이관 데이터 `202610020002_room_listing_links_seed.sql`(저쪽 Firestore `roomLinks` → Airbnb 90줄).

- `id uuid pk` · `organization_id → organizations` · `room_id → rooms (on delete cascade)` · `channel text`(`airbnb`/`booking` 체크).
- `listing_id text` — Airbnb 리스팅 ID(링크에서 읽음). `host_url` · `guest_url text`. `memo text`(200자 체크).
- `updated_by → auth.users` · `created_at` · `updated_at`.
- 유일: `(room_id, channel)`. 인덱스: 조직 · 리스팅 ID.
- 쓰기는 서버 액션 `saveRoomListingLink`(service-role, 조직 · 권한 재검증)만. 화면 계약은 `docs/product/35-room-links.md`.
- `202610020003` 부터 `channel` 은 `airbnb` 만 — Booking.com 은 건물 단위라 아래 표로 옮겼다.

### `building_listing_links` (2026-10-02, `202610020003`)

건물 하나 × 채널(`booking`) 하나의 링크. Booking.com 은 숙소(건물) 단위로 엑스트라넷 · 손님용 페이지가 하나다.

- `id` · `organization_id → organizations` · `canonical_name text`(캘린더 · 건물 정보와 같은 건물 이름) · `channel`(`booking` 체크).
- `listing_id`(숙소 ID `hotel_id`) · `host_url`(엑스트라넷) · `guest_url`(손님용 페이지) · `memo`(200자) · `updated_by` · 시각들.
- 유일: `(organization_id, canonical_name, channel)`. 쓰기는 서버 액션 `saveBuildingListingLink` 만.

### 2026-10-15 룸 링크 직접 추가 — `room_link_buildings` · `room_link_rooms` (`202610150002`)

Beds24 에 없는 건물 · 객실을 룸 링크에서만 만든다. 캘린더 · 청소 · 가동률 · 매출은 이 표를 읽지 않는다(`properties` / `rooms` 에 넣지 않음).
화면 계약: `docs/product/35-room-links.md` → 「건물 · 객실 직접 추가」.

- `room_link_buildings`: `id` · `organization_id → organizations` · `name`(1~40자 체크) · `sort_order int`(기본 0, 새 건물은 최댓값+1) ·
  `created_by → auth.users` · `created_at` · `updated_at`. 유일 `(organization_id, name)`. Beds24 건물 이름과의 겹침은 서버 액션이 막는다.
- `room_link_rooms`: `id` · `organization_id` · `manual_building_id → room_link_buildings (on delete cascade)` · `canonical_name text`(Beds24 건물
  이름) — **정확히 하나**(체크 `room_link_rooms_one_building`) · `name`(1~40자) · `created_by` · 시각들. 유일(부분 인덱스):
  `(manual_building_id, name)` / `(organization_id, canonical_name, name)`.
- `room_listing_links.manual_room_id → room_link_rooms (on delete cascade)` 추가, `room_id` 는 null 허용으로 — 체크 `room_listing_links_one_room`
  (`num_nonnulls(room_id, manual_room_id) = 1`), 유일 `(manual_room_id, channel)`(upsert 용 제약, 기존 `(room_id, channel)` 유지).
- `building_listing_links.manual_building_id → room_link_buildings (on delete cascade)` 추가, `canonical_name` 은 null 허용으로 — 체크
  `building_listing_links_one_building`, 유일 `(manual_building_id, channel)`. 이름이 아니라 id 로 붙여 건물 이름을 바꿔도 링크가 따라간다.
- 직접 추가한 건물을 지우면 그 객실 → 링크까지 연쇄로 지워진다(hard delete). 쓰기는 서버 액션(service-role)만.
- **2026-12-03 `202612030201_room_links_hardening`(운영 적용 완료 2026-12-03)**: 이름 유일을 **대소문자 무시**로 더한다 —
  `room_link_buildings (organization_id, lower(name))` · `room_link_rooms (manual_building_id, lower(name))` /
  `(organization_id, canonical_name, lower(name))`(부분). `room_listing_links` · `building_listing_links` 의 `host_url` · `guest_url` 2048자
  체크(`*_url_length`). 네 표의 anon · authenticated 쓰기 · TRUNCATE 권한 회수. 열 변화 없음(`database.ts` 그대로).

## 2026-10-05 근태 마감 유일 인덱스 · 수기 예약 멱등 키

- `attendance_month_snapshots_one_finalized` — `(organization_id, user_id, target_month) where status = 'finalized'` 부분 유일
  인덱스(`202610050001`). 사람 · 달마다 마감본 하나. `docs/product/21-attendance-payroll-workflow.md`.
- `ops_manual_booking_requests` (`202610050002`) — 수기 예약 요청 키. `(organization_id, request_key)` PK, `booking_id` ·
  `reservation_id`(만든 뒤 채움) · `created_by` · `created_at`. service-role 전용(RLS 켜고 정책 없음).
  `docs/product/33-calendar-write-features.md` → 「서버 검증 보강」.

## 2026-10-06 자동화 관제실 — `automation_*` · `cleaning_list_assignees`

마이그레이션 `202610060003_automation_control.sql`(운영 적용). 계약: `docs/product/36-automation-control.md`.

| 표 | 한 줄 | 주요 컬럼 |
| --- | --- | --- |
| `automation_jobs` | 조직 × 자동화(`daily_report` · `cleaning_list` · `cancel_alert` · `same_day_alert` · `failure_alert`) | `enabled`(발송 토글) · `send_time` · `retry_until`(time, 도쿄) · `weekdays smallint[]`(ISO) · `settings jsonb`(제외 건물 · 채널 · 변동 재전송) · `next_wake_at` · `last_done_on` · `event_cursor` · 유일 (organization_id, job_key). 줄이 없으면 꺼짐 |
| `automation_destinations` | 자동화 × Slack 채널 키 | `channel_key`(`^[A-Z0-9_]{1,40}$`) · `locales text[]`(ko/ja/en, 1개 이상) — 언어마다 한 통 |
| `automation_runs` | 받는 곳 × 언어 × 실행 한 번 | `trigger`(scheduled/retry/manual/event/correction/resend) · `status`(sent/skipped/failed) · `reason` · `message` · `meta jsonb`(숫자 4개 · 이름 · 정정 지문) · `dedupe_key`(유일, 부분 인덱스) |
| `automation_setting_logs` | 설정 변경 한 번 | `changes jsonb` {필드: {before, after}} · `actor_id` |
| `cleaning_list_assignees` | 날짜 × 운영 객실 키 | `names`(1~120자) — 청소 명단 담당자 수기 입력(Hotelsmart 수집 안 함) |
| `reservations.last_known_amount` (2026-10-07, `202610070003`) | 예약 × 1 | 마지막으로 0 보다 컸던 `raw_payload.price`. 트리거 `reservations_keep_last_known_amount`(before insert/update)가 채운다 — 취소로 price 가 0 이 돼도 남아 취소 금액 표시에 쓴다. Beds24 동기화 코드는 이 컬럼을 쓰지 않는다 |
| `automation_jobs.enabled_at` (2026-10-07, `202610070002`) | 자동화 × 1 | 마지막으로 켠 시각(꺼짐 → 켜짐 때 서버 액션이 적음). 취소 · 당일예약 알림은 이 뒤의 취소 · 예약만 보낸다 |
| `cleaning_list_extra_rooms` (2026-10-07, `202610070001`) | 날짜(`target_date`) × 물리 객실 키 | `property_name` · `room_label` · `note`(1~60자, 선택) · `created_by` — 청소 명단에 사람이 직접 더한 청소 방(퇴실 없는 연박 청소 등, Hotelsmart 대신) |

- `reservations (organization_id, updated_at)` 인덱스 추가 — 이벤트형 자동화가 매 분 커서 뒤 변경을 본다.
- 함수 `automation_tick_if_needed()` · `automation_tick_token_ok()`, pg_cron `automation-tick`.
- **2026-12-03 `202612030401_automation_hardening`(운영 적용 완료 2026-12-03)**: 위 6표(`automation_*` 4 · `cleaning_list_assignees` ·
  `cleaning_list_extra_rooms`)에서 anon · authenticated 표 권한(select 포함)을 모두 거둔다 — 읽기 · 쓰기는 서버(service role)만. 열 · 정책 변화 없음.
  `automation_runs.reason` 에 `no_route`(운영 경보 대신 보내기 경로 없음) · 실패 알림 `meta.failure = result_unknown` 이 새로 쓰인다(36 「점검 수정(2026-12-03)」).

## 2026-10-06 `board_reports` · `user_blocks` — 게시판 신고 · 차단

마이그레이션 `202610060001_board_reports_user_blocks.sql` (원격 적용 2026-10-06, MCP). 둘 다 **RLS 켜고 정책 없음 — service-role 전용**
(서버 액션 · `src/lib/board-moderation.ts` 만 읽고 쓴다). 기능: `docs/product/23-board-workflow.md` §12-C.

`board_reports`: `id` · `organization_id` · `reporter_user_id` · `target_type`(`post` | `comment`) · `post_id`(댓글 신고면 댓글이 속한 글) ·
`comment_id`(댓글 신고만) · `target_author_user_id`(신고 당시 작성자) · `reason`(`spam` | `harassment` | `inappropriate` | `privacy` | `other`) ·
`note`(≤ 500) · `status`(`pending` | `removed` | `dismissed` | `withdrawn` — 신고자가 취소, `202610060002` 에서 추가) · `resolved_by_user_id` · `resolved_at` · `created_at`.
같은 신고자의 같은 대상 중복 금지(부분 유니크 인덱스 2개), 대기 목록 인덱스. 글 · 댓글이 하드 삭제되면 cascade.

`user_blocks`: PK (`organization_id`, `blocker_user_id`, `blocked_user_id`), `created_at`, 자기 자신 차단 금지 CHECK.

## 2026-10-08 `ops_stats_months` · `ops_room_month_stats` — 객실 × 월 집계 표

마이그레이션 `202610080002`. 매출 · 가동률 · 비교 화면이 예약을 매번 다시 읽지 않게 객실 행 × 달로 미리 계산해 둔다(도메인 규칙:
`docs/product/34-metrics-and-automation.md` 「객실 × 월 집계 표」).

`ops_room_month_stats`: PK (`organization_id`, `month` = 그 달 1일, `room_key` = 판매 캘린더 객실 행 키), `property_name` · `room_label` ·
`in_catalog`, `revenue` · `commission` · `occupied_nights` · `available_nights`(방 × 일수, 목록 방만 — 「문 열기 전」 규칙은 읽는 쪽) ·
`airbnb` · `booking` · `direct` · `other`(채널 몫), `first_check_in`(그 달 체크인한 확정 예약 중 가장 이른 날).

`ops_stats_months`: PK (`organization_id`, `month`), `version`(앱 `OPS_STATS_VERSION`), `dirty` · `dirty_at`, `built_at`. 트리거가 dirty 를 적는다 —
`reservations` 행의 전 · 후 날짜의 달(`ops_stats_mark_reservation`, 관련 칸이 실제로 바뀔 때만), `rooms` 의 목록 판정 칸 변경 · 추가 · 삭제와
`properties.name` 변경은 조직 전체(`ops_stats_mark_room` · `ops_stats_mark_property`).
회사를 지우는 중(CASCADE)이면 표시하지 않는다 — 없어진 회사로 줄을 넣으려다 삭제가 막혔다(`202702110102`, 운영 적용 2026-12-25). 같은 파일이 `reservations` · `guest_messages` · `guest_conversations` 를 가리키는 외래 키의 빠진 색인 8개도 만든다 — **이 세 표를 가리키는 외래 키를 새로 만들면 색인도 함께 만든다.**

## 2026-10-20 `task_report_schedules` — 업무일지 예약 보내기

`organization_id` · `user_id`(profiles) · `report_date`(도쿄 날짜) · `body`(예약 순간의 본문, 1~40,000자) · `send_at` · `status`(scheduled → sending → sent | failed, cancelled) ·
`error`(이유 코드만) · `claimed_at` · `sent_at`. 부분 유니크 `(organization_id, user_id, report_date) where status in ('scheduled','sending')`(2026-10-28 `202610280001` 에서 조직을 넣음 — 전엔 `(user_id, report_date)` 라 두 조직 소속이면 같은 날짜를 각 조직에서 예약하지 못했다), 보낼 것 찾기 부분 인덱스 `(send_at) where status = 'scheduled'`.
RLS: 본인 읽기만, 쓰기는 서버. 함수 `claim_due_task_report_schedules` · `task_report_tick_if_needed` · `task_report_tick_token_ok`(service role 만). 마이그레이션 `202610200005`.
상세 `docs/product/18-todo-task-workflow.md` 「업무일지 예약 보내기」.

## 2026-10-21 시프트 신청 · 청소 배정 — `cleaning_*` 8개

마이그레이션 `202610200007_cleaning_shift_assignment.sql`(운영 적용 2026-10-20). 계약: `docs/product/37-cleaning-shift-assignment.md`.
방 키는 모두 **물리 객실 키**(「건물_표시 객실」, 아라키초 `_2` 접음 — `cleaning_list_extra_rooms` 와 같음).

| 표 | 한 줄 | 주요 컬럼 |
| --- | --- | --- |
| `cleaning_shift_applications` | 사람 × 날짜(PK) | `source`(self/admin — 대신 넣음) · `start_time`(그날만 다른 출근) · `cancelled_at/by`(관리자가 그날 일정 취소 → 「배정 없음」) · `cancel_requested_at` · `cancel_request_note`(배정된 날 본인 취소 요청) |
| `cleaning_assignments` | 날짜 × 방 × 사람 한 줄 | 유일 `(organization_id, work_date, room_key, user_id)` — 같은 사람을 같은 방에 두 번 못 넣음(동시 수정 보호). `property_name` · `room_label` · `created_by/at`. 배정 = 확정 |
| `cleaning_room_holds` | 방 × 원래 날짜(PK) | `kind` defer(`until_date` 까지 숨김) / resolved(처리 끝) · `reason`(1~120) · `removed_user_ids uuid[]`(미룰 때 그날 배정에서 뺀 사람 — 되돌리기가 다시 넣음, 202610210003) · `closed_session_id`(처리 끝이 남긴 청소 기록 — 되돌리기가 지움, 202610210005) · `created_at`(미룸이 덮는 기준 날 = 관리자가 보고 있던 날 — 오늘 보기면 지금, 어제 보기면 그 날 0시, 다시 미루면 갱신, 2026-11-04 · `holdUpsertRow`) — 못 한 방은 다음 날 미배정 맨 위로 계속 뜨고, 이 줄이 있으면 숨김 |
| `cleaning_assign_settings` | 담당(owner) × 1, PK `(organization_id, owner_id)` | `rules jsonb`(제안 규칙 켜기 · 순서, 키는 `src/lib/cleaning-assign/rules.ts`) · `flag_threshold`(월 비교표 기준 %, 기본 25) |
| `cleaning_assign_setting_logs` | 설정 변경 한 번 | `changes jsonb`(area rules/fixed/staff/room) · `actor_id` |
| `cleaning_fixed_staff` | 담당 × 건물 × 사람(PK) | `tier`(1~9순위) · `position` |
| `cleaning_staff_profiles` | 담당 × 사람, PK `(organization_id, owner_id, user_id)` — 메인 건물은 owner = user = 본인 줄 | `priority`(우선 배정) · `trainee` · `trainee_check_at`(처음 6, 「계속 견습」이면 +2) · `trainer` · `default_start_time`(비면 근무 조건 `work_conditions` 의 소속 지점 → 회사 값, 팀 종류별 — 0-J J3e) · `memo`(비공개, ≤200) · `main_properties text[]`(하루 보기 기본 필터) |
| `cleaning_room_settings` | 담당 × 방 | `usual_headcount`(1~5, 큰 방 2). 1이면 줄을 지운다 |

- 삭제는 하드 삭제(신청 취소 · 배정 빼기). 권한 키 `cleaning.assign` 의 DB 사본도 같은 마이그레이션.
- **2026-10-22 설정은 담당마다(202610220005):** 설정 네 표(`cleaning_assign_settings` · `cleaning_fixed_staff` · `cleaning_staff_profiles` · `cleaning_room_settings`)에
  `owner_id uuid not null → auth.users`(설정한 배정 담당)를 넣고 PK 에 더했다. 읽기 · 쓰기는 모두 `owner_id = 로그인한 사람`.
  알바 화면은 배정 줄의 `created_by` 를 owner 로 쓴다. 배정 · 신청 · 미룸 표는 그대로 조직 공용. 기존 줄은 `updated_by`(없으면 본인) 것으로 옮김.

## 2026-12-10 `work_conditions` — 근무 조건(처음 출근 시각) (0-J J3e, `202612160101_j3e_work_conditions.sql`)

| 표 | 한 줄 | 칸 |
| --- | --- | --- |
| `work_conditions` | 회사 × 지점(null = 회사 기본) × 팀 종류 | `organization_id` → organizations(cascade) · `site_id` null 허용 → `attendance_sites`(같은 회사만 — 복합 외래 키 `(organization_id, site_id)` → `(organization_id, id)`, cascade) · `team_kind`(`field` · `office`) · `first_start_time time` · `updated_at` · `updated_by` → auth.users(set null) |

- 유일: `(organization_id, team_kind) where site_id is null` · `(organization_id, site_id, team_kind) where site_id is not null`(부분 유일 — 앱은 읽고 고치거나 넣는다).
- `attendance_sites` 에 unique `(organization_id, id)` 를 더했다(복합 외래 키용).
- `memberships.home_site_id`(빈 칸 허용, 새 칸): 사람 소속 지점 — 복합 외래 키 `(organization_id, home_site_id)` → `attendance_sites (organization_id, id)`
  `on delete set null (home_site_id)`(지점 지우면 그 칸만 비움) · 색인 `memberships_home_site_idx`. 지킴 트리거 `memberships_guard_home_site` — 로그인 사용자는 `work_conditions.manage` 가 있어야 바꿈.
- 청소 처음 출근 시각 = `cleaning_staff_profiles.default_start_time`(배정 담당마다) → 소속 지점 × 팀 종류(`memberships.team_id → teams.kind`) → 회사 기본 × 팀 종류 → 09:00
  (`src/lib/work-conditions.ts` `resolveFirstStart`, 어디서 온 값인지 함께). **미리 채우기 없음** — 어드민 · 매니저가 넣기 전까지 모두 09:00(17f §5 「J3e 결과」).
- 설정 기록 `cleaning_assign_setting_logs` 의 `changes`(jsonb) 안 `area` 키에 `work_conditions` · `home_site` 값이 더해진다(칸이 아니라 jsonb 키 — 스키마 변경 없음).

## 2026-10-22 `cleaning_reassign_rooms` — 배정 담당 한 번에 옮기기

- 함수 `public.cleaning_reassign_rooms(p_organization_id uuid, p_work_date date, p_moves jsonb, p_actor uuid) returns integer` — 이동 묶음
  `[{room_key, from_user_id, to_user_id}]`(1~80개)을 한 트랜잭션으로 `cleaning_assignments.user_id` 를 바꾼다. 옮길 줄이 없거나 받는 사람이 이미
  그 방에 있으면 `conflict` 예외로 전부 되돌린다. 옮긴 줄의 `created_by` · `created_at` 은 바꾼 사람 · 지금. 서로 바꾸기 = 양방향 이동, 실행 취소 = 거꾸로 이동.
- 표는 그대로(새 컬럼 없음). 권한 정책 `capability_policies` 에 `cleaning.assign_swap` 한 줄. 마이그레이션 `202610220004`.

## 2026-10-23 `staff_id_documents` — 재류카드 · 마이넘버 카드 앞면 (`202610230001`)

직원 신분 서류. 도메인 계약 `docs/product/41-residence-card-workflow.md` §10.

| 컬럼 | 뜻 |
| --- | --- |
| `organization_id` · `user_id` | 조직 · 본인 |
| `kind` | `residence_card`(앞 · 뒤) / `my_number_card`(앞면만, 개인번호 칸 없음) — 국적 JP 면 마이넘버 |
| `status` | `pending` 확인 대기 → `confirmed` 확인함 / `returned` 다시 요청 |
| `is_current` | 지금 카드(사람 · 조직마다 하나, 부분 유일 인덱스). 다시 등록하면 이전 행은 false 로 이력 |
| `front_path` · `back_path` | 비공개 버킷 `staff-documents` 경로. 마이넘버는 `back_path` null(제약) |
| `name_roman` · `birth_date` · `gender` · `nationality_text` · `address` · `expires_on` | 공통 칸(마이넘버의 `name_roman` 은 카드에 적힌 한자 이름) |
| `card_number`(`^[A-Z]{2}[0-9]{8}[A-Z]{2}$`) · `residence_status` · `work_restriction` · `extra_activity` | 재류카드 칸. 취로 제한 `none · status_based · designated_org · designated · not_allowed`, 자격외활동 `none · weekly_28h · per_certificate` |
| `ocr_used` · `ocr_values` · `edited_fields` | AI 로 읽었는지 · 읽은 값 그대로 · 본인이 고친 칸 |
| `confirmed_by` · `confirmed_at` · `return_reason` | 마지막으로 확인 / 다시 요청한 사람 · 시각 · 사유 |

쓰기는 서버 액션(service role)만 — `src/app/account/id-card/actions.ts`. 권한 키 `staff_documents.view` 시드도 같은 마이그레이션.
표 권한(GRANT): service_role 전부 · authenticated 읽기 — `202610230002`(첫 마이그레이션에서 빠져 등록이 42501 로 실패했었다. 새 표를 만들면 GRANT 를 같이 쓴다).

**2026-10-26 `uploaded_by`**(`202610260002`, 운영 적용): `uuid → profiles(id) on delete set null` — 관리자가 스캔본을 대신 올린 행이면 그 관리자, 본인이 올렸으면 null.
대신 올린 행은 처음부터 `status = confirmed` · `confirmed_by = uploaded_by` · `ocr_used = false`. 쓰기는 `src/actions/staff-documents.ts`(41 「R4 구현」).
지금 카드 바꾸기는 함수 `promote_staff_id_document(p_organization_id, p_user_id, p_document_id)`(`202610270001`, service role 만) — 사람 단위 잠금 안에서 이전 내리기 + 새로 올리기.

## 2026-10-23 `staff_id_ocr_reads` · `memberships.left_at` — 동의 기록 · 읽기 횟수 · 보관 기한 (`202610230003` · `202610230004`)

`staff_id_ocr_reads` — 자동 읽기로 사진을 해외(미국) 서버에 보내기 **직전**에 서버 액션 `readIdCard` 가 한 줄 남긴다.

| 컬럼 | 뜻 |
| --- | --- |
| `organization_id` · `user_id` | 조직 · 동의한 사람 |
| `document_id` | 서류 id(제출 전이라 FK 없음 — 제출되면 `staff_id_documents.id` 와 같다) |
| `consent_version` | 동의 문구 판 `ID_CARD_CONSENT_VERSION`(`src/lib/staff-documents/policy.ts`) — `idCard.consent` · `consentDetail` 을 고치면 바꾼다 |
| `locale` | 그때 화면 언어 `ko · ja · en` |
| `created_at` | 동의 · 보낸 시각. 하루 횟수 제한(사람 10 · 조직 200, 도쿄 날짜)도 이 칸으로 센다 |

RLS 켜짐 · 정책 없음 — service_role 만(GRANT `all to service_role`, authenticated 권한 없음).

`memberships.left_at` — 떠난 시각(트리거 `memberships_track_left_at`: active · invited 로 바뀌면 null, 그 밖 → suspended · removed 면 now(),
떠난 상태끼리 바뀌면 처음 값 유지). 기존 suspended · removed 행은 `updated_at` 으로 채웠다(근사 — 실제보다 늦을 수는 있어도 이르지 않다).
신분 서류 보관 기한(퇴사 3년 뒤 삭제)의 기준 — `docs/product/41` §6.

## 2026-10-26 `payroll_month_approvals` · `payroll_month_approval_events` · `payroll_payment_checks` — 알바 급여 P5 (`202610260001`)

알바 급여 P5(`docs/product/40` §4-3 ~ §6, `39` 「P5 구현」). 같은 마이그레이션이 권한 키 `payroll.approve`(대표 · 전무)를 `capability_policies` · `capability_roles` 에 넣는다.

**`payroll_month_approvals`** — 급여 회차(PK `organization_id, target_month`, 그 달 1일). 줄이 없으면 「급여 준비」.

| 컬럼 | 뜻 |
| --- | --- |
| `status` | `preparing` · `approval_senmu` · `approval_president` · `paying` · `paid` · `sent_to_accountant` |
| `snapshot` | 결재 요청 순간의 급여 준비 값 jsonb `{ v: 1, rows: PrepRow[], totals, payday, companyName, takenAt }`. `preparing` 이 아니면 꼭 있다(check). 돌려보내면 null |
| `requested_by` · `requested_at` | 결재 요청한 사람 · 시각 |
| `senmu_approver_id` · `president_approver_id` | 요청 순간 설정 › 급여의 결재자(専務 없으면 null → 社長 칸만, 같은 사람이면 社長 칸만) |
| `senmu_approved_by/at` · `president_approved_by/at` | 결재한 사람 · 시각 |
| `paid_at` | 지급 확인이 다 찬 시각(체크를 풀면 null) |
| `sent_by` · `sent_at` | 세무사 「보냄」 |
| `updated_at` | |

**`payroll_month_approval_events`** — 상태가 바뀔 때마다 한 줄(`id`, 조직 · 달 · `action` · `slot` senmu/president · `actor_user_id` · `reason` · `created_at`).
`action` = `request` · `cancel_request` · `approve` · `undo_approve` · `return`(결재 중 돌려보냄) · `revert`(지급 중 결재 되돌리기) · `paid` · `unpaid` · `sent` · `unsent`.

**`payroll_payment_checks`** — 사람 · 달마다 지급 확인(PK `organization_id, user_id, target_month`).
`envelope_by/at`(현금 봉투 넣음) · `received_by/at`(현금 본인 확인 — check: 봉투 없이 불가) · `transferred_by/at`(이체 완료) · `updated_at`.
풀면 칸을 비운다(지금 값만). 하나하나의 기록은 `audit_logs.action = 'payroll_payment_check'`(`metadata = { ym, kind, on, userIds }`).

쓰기 = `src/actions/payroll-approval.ts`(PC · 모바일 공용, 요청 · 체크 · 보냄 = `payroll.manage`, 결재 · 돌려보내기 = `payroll.approve` + 그 칸 결재자 본인, 지급 중 결재 되돌리기 = `payroll.manage` 또는 결재자),
읽기 = `loadPayrollRound`(`src/lib/payroll-approval-server.ts`) ← `getPayrollPrep`. 상태 바꾸기는 `.eq("status", 지금)` 조건부 update(0줄이면 `conflict`).
잠금: `preparing` 이 아니면 `payroll_month_inputs` 쓰기 · 근태 마감 풀기가 막힌다. 셋 다 RLS 켜짐 · 정책 없음 — service_role 만(GRANT `all to service_role`).

## 2026-12-02 알바 급여 점검 수정 (`202612020101_payroll_hardening`, **운영 적용 완료 2026-12-03**)

- **`member_bank_accounts.pending_changed_by`** uuid → `profiles(id)` on delete set null — 확인 대기를 만든 사람. 계좌를 바꾸면 본인 · 관리자 모두
  `pending=true` + 바꾼 사람을 적는다(예전 「관리자 저장 = 바로 확인」은 없어짐). 확인하면 null. 바꾼 사람은 확인하지 못한다(조직 대표 `owner` 만 예외 — 전무 · 플랫폼 개발자는 예외 없음, `bankConfirmBlock`).
  확인은 `pending=true` + 다섯 칸(은행 · 지점 · 종류 · 번호 · 가타카나) + `pending_changed_by` 가 연 화면과 같을 때만. 지급 · 명세서는 `confirmed_*` 만 쓴다(`usableAccount`).
  **백필**: 이미 `pending=true` 인 예전 줄(본인 변경만 대기였음)은 `pending_changed_by = user_id`. 트리거 `member_bank_accounts_fill_pending_changed_by`(BEFORE INSERT/UPDATE)가
  `pending` 인데 칸이 비면 `coalesce(updated_by, user_id)` 로 채운다(배포 틈에 옛 앱이 써도).
- 함수 7개(SECURITY DEFINER · `search_path=public` · 실행은 `service_role` 만):
  `payroll_write_month_inputs(org, month, actor, rows jsonb)` — 회차 줄 FOR SHARE, `preparing` 일 때만 `payroll_month_inputs` upsert(아니면 `payroll_locked` 예외) ·
  `payroll_set_payment_check(org, month, user, kind, on, actor)` → `ok` / `not_paying` / `order` ·
  `payroll_round_rollback(org, month, from, to, actor)` → `ok` / `conflict` / `has_checks`(회차 줄 FOR UPDATE 뒤 지급 체크 다시 봄) ·
  `payroll_month_inputs_version(org, month)` → text(md5 지문: 그 달 손 입력 사람별 `updated_at` + 조직 `payroll_member_settings` 사람별 `updated_at` + 조직 `hourly_rate_history` id · 시급 · 기간 — 줄을 지워도 바뀜) ·
  `payroll_request_approval(org, month, actor, inputs_version, status, snapshot, requested_at, senmu, president)` → `ok` / `conflict` / `stale`(회차 줄 FOR UPDATE 뒤 지문 다시 비교, 같으면 지급 체크 청소 + 전환) ·
  `payroll_bank_save(org, user, actor, account jsonb, pending, history jsonb)` → setof `member_bank_accounts`(계좌 upsert + 기록 한 줄) ·
  `payroll_bank_confirm(org, user, actor, expect jsonb)` → setof `member_bank_accounts`(조건이 다르면 빈 결과, 맞으면 확인 + `confirmed` 기록 한 줄).
- 표 권한: 급여 표 8개는 anon · authenticated 표 권한 모두 회수, 근태 표 11개는 anon 전부 · authenticated 쓰기만 회수(읽기 정책 · 실시간은 그대로). `docs/engineering/05-rls-permissions.md` 같은 날짜 절.
- 배포 순서: 마이그레이션 먼저 → 앱.

## 2026-10-26 `member_bank_accounts` · `member_bank_account_changes` · `payroll_month_inputs.payment_method_override` (`202610260003`)

알바 급여 — 급여 계좌 · 그 달만 지급 방식(`docs/product/39` 「지급 방식 · 지난달 값 · 급여 계좌 구현」).

**`member_bank_accounts`** — 사람마다 한 줄(PK `organization_id, user_id`).
`bank_name` · `branch_name` · `account_type`(`ordinary` / `current`) · `account_number`(check `^[0-9]{7}$`) · `holder_kana` — 지금 적힌 계좌.
`pending`(본인이 바꾸고 아직 확인 전) · `confirmed_bank_name` … `confirmed_holder_kana`(마지막으로 확인된 계좌 — 확인 전 이체는 이쪽) · `confirmed_by/at` · `updated_by/at` · `created_at`.
관리자가 저장하면 `confirmed_*` = 지금 값 · `pending=false`(→ 2026-12-02 부터 관리자 저장도 확인 대기, 위 절). 확인은 지금 번호 · 은행이 그대로일 때만(`.eq` 조건 — 그 사이 본인이 또 바꾸면 확인되지 않음).

**`member_bank_account_changes`** — 등록 · 변경 · 확인마다 한 줄(`id` identity, 조직 · 사람 · `kind` created/updated/confirmed · `by_self` · `changed_by` ·
`prev_bank_name` · `prev_last4` · `new_bank_name` · `new_last4` · `created_at`). 번호 전체는 남기지 않는다. 지우지 않음.

**`payroll_month_inputs.payment_method_override`** — `cash` / `transfer` / null. 그 달만 지급 방식(null = 사람별 기본). 지난달 값 가져오기로 넘어가지 않는다.

쓰기 = `src/actions/payroll-bank.ts`(본인 · `payroll.manage`), 읽기 = `src/lib/payroll-bank-server.ts`(본인 · `payroll.view`). 둘 다 RLS 켜짐 · 정책 없음 — service_role 만.

## 2026-10-25 `payroll_month_inputs` — 알바 급여 P3 급여 준비 손 입력 (`202610250002`)

알바 급여 P3(`docs/product/39` §3-B · §5-A · §9). 사람 · 달마다 **손으로 넣는 값만** 둔다 — 총지급 · 원천세 · 실수령은 저장하지 않고 화면을 그릴 때마다
P2 엔진(`calculatePayrollMonth`, `src/lib/payroll-prep.ts` `buildPrepRow`)으로 낸다. 결재 요청 때 굳히는 건 P5 스냅샷(`payroll_month_approvals.snapshot`).

PK `(organization_id, user_id, target_month)` — `target_month` 는 그 달 1일.

| 컬럼 | 뜻 |
| --- | --- |
| `overtime` · `weekend` · `special` | 잔업 · 주말 · 특별수당 칸에 **Foldy 추가수당(자동) 위에 더하는** 금액(±엔). 화면은 자동 + 손 = 합계를 보여 주고, 합계를 고치면 차이를 저장 |
| `prev_adjustment` · `prev_adjustment_kind` · `prev_adjustment_month` | 지난달 조정(前月調整額, ±엔) · 종류 `taxable`(급여 조정 → 과세 합계) / `commute`(교통비 조정 → 비과세) · 몇 월분(그 달 1일). 금액이 있는데 몇 월분이 없으면 확인 필요 |
| `year_end_adjustment` | 연말정산(±, 공제 쪽) |
| `withholding_override` · `withholding_override_reason` | 원천세 손 덮어쓰기(null = 계산값) · 사유(없으면 확인 필요) |
| `employment_insurance_override` | 고용보험 손 덮어쓰기(가입자만 쓰임, null = 계산값) |
| `memo` | 메모(備考) |
| `updated_by` · `created_at` · `updated_at` | 마지막으로 바꾼 사람 · 시각 |

통근 과세 칸은 없다(교통비 전부 비과세, 39 §11-4). 변경 기록: `audit_logs.action = 'payroll_month_input_update'`, `target_id` = 사람 id, `metadata = { ym, before, after }`.
쓰기 = 서버 액션 `savePayrollMonthInput`(`src/actions/payroll-month-inputs.ts`, `payroll.manage`), 읽기 = `getPayrollPrep`(`src/lib/payroll-prep-server.ts`, `payroll.view`).
RLS 켜짐 · 정책 없음 — service_role 만(GRANT `all to service_role`).

## 2026-10-25 `payroll_member_settings` · `org_payroll_settings` — 알바 급여 P1 (`202610250001`)

알바 급여 P1(`docs/product/39` §3-A · §3-C · §9). 둘 다 「지금 값」 한 줄 — 바꾼 기록은 `audit_logs`, 급여 회차에 굳히는 건 P5 마감 스냅샷.

**`payroll_member_settings`** — 사람별(PK `organization_id, user_id`)

| 컬럼 | 뜻 |
| --- | --- |
| `payment_method` | `cash` · `transfer` · null(아직 안 고름 → 확인 필요). 본인 희망, 기본값 없음 |
| `withholding_class` | `kou`(甲) · `otsu`(乙) · `hei`(丙) · null. 워홀 = 甲, 2개월 이내 고용 = 丙 |
| `dependents` | 부양 인원 0~7(기본 0). 받아만 둔다 — 원천세 반영은 세무사 답 뒤 P2 |
| `employment_insurance` · `employment_insurance_since` | 雇用保険 가입 · 가입일. 가입을 끄면 가입일도 비운다 |
| `updated_by` · `created_at` · `updated_at` | 마지막으로 바꾼 사람 · 시각 |

가타카나 이름 · 입사일은 여기 두지 않는다 — `profiles.name_katakana`(본인 입력) · `profiles.hire_date`(근태 › 연차 › 잔여에서 관리자가 고침).
변경 기록: `audit_logs.action = 'payroll_member_setting_update'`, `target_id` = 사람 id, `metadata = { before, after }`. 시급 화면 「변경 기록」 횟수에 쓰인다.

**`org_payroll_settings`** — 조직별(PK `organization_id`)

| 컬럼 | 뜻 |
| --- | --- |
| `company_name` | 会社名 — 명세서 · 사장 확인표 · 세무사용 명세 맨 위 |
| `pay_day` | 매월 지급일 1~28(기본 10). 토 · 일 · 일본 공휴일이면 **앞 평일 고정**(선택지 없음, 2026-10-25) |
| `senmu_approver_id` · `president_approver_id` | 専務 · 社長 결재자(profiles, 같은 사람 금지 — check 제약) |
| `employment_insurance_rates` | 雇用保険 근로자 부담률 `{"2025": 5.5}` — 연도 → 1,000분의 n. 없는 해는 키 없음 |

변경 기록: `audit_logs.action = 'org_payroll_settings_update'`(`metadata = { before, changes }`).
공휴일은 표로 넣지 않는다 — `src/lib/japan-holidays.ts` 가 법 규칙(춘분 · 추분 근사식 · 振替休日 · 国民の休日 · 2020/2021 올림픽 특례)으로 계산, 지급일은 `src/lib/payroll-settings-rules.ts` `paydayFor()`.
RLS 켜짐 · 정책 없음 — service_role 만(GRANT `all to service_role`).

## 2026-10-23 `staff_document_print_logs` — 신분 서류 A4 인쇄 기록 (`202610230006`)

재류카드 R3(`docs/product/41` §3-4 · §10 「R3 구현」). 인쇄 화면에서 인쇄할 때마다(버튼 · Ctrl+P) 서버 액션 `recordIdDocumentPrint` 가 대상 한 사람당 한 줄.

| 컬럼 | 뜻 |
| --- | --- |
| `organization_id` | 조직(FK, 조직 지우면 같이) |
| `printed_by` | 인쇄한 사람(FK profiles, 지워지면 null) |
| `user_id` | 대상(서류 주인, FK profiles) |
| `document_id` | 그때 뽑은 `staff_id_documents.id`(FK 없음 — 서류 행이 갱신 · 정리로 사라져도 남는다) |
| `printed_at` | 시각 |

인덱스 `(organization_id, user_id, printed_at)`. RLS 켜짐 · 정책 없음 — service_role 만(GRANT `all to service_role`, authenticated 권한 없음).
보관: 퇴사 3년 뒤 정리(`src/lib/staff-documents/retention.ts`)가 대상 기준으로 서류 · 사진 · 읽기 기록과 함께 하드 삭제.

## 2026-08-11 근태 · 연차 무결성 보강 (`20260811012820_attendance_integrity_hardening`) — 저장소 복원 2026-10-23

운영에는 2026-08-11 에 적용됐지만 파일이 브랜치 `codex/attendance-integrity-hardening` 에만 있어 `main` 이력에서 빠져 있었다.
2026-10-23 에 파일만 `main` 으로 가져와 운영 DB와 맞췄다(DB 변경 없음). 브랜치의 앱 코드는 합치지 않았다 — `main` 앱은 아래 RPC 를 아직 호출하지 않는다.

- `attendance_attempt_logs.failure_reason` check 에 `open_break_blocks_clock_out` · `midnight_crossing` · `open_session_exists` 포함.
- `annual_leave_requests.balance_override_reason text` (nullable).
- 트리거 `transport_reimbursement_items_validate` → `validate_transport_reimbursement_item()` (교통비 항목 불변식 검사).
- RPC 7개(`security invoker`, service_role 만 실행): `set_annual_leave_baseline_atomic`(뒤에 `202610210007` 이 다시 정의) ·
  `finalize_attendance_month_atomic` · `reopen_attendance_month_atomic` · `mutate_attendance_session_with_audit` ·
  `create_attendance_session_with_audit` · `approve_attendance_correction_atomic` · `set_attendance_history_atomic`.
- 운영 확인(2026-10-23): 이력 등록 · 컬럼 · 트리거 · 제약 · 함수 7개 존재, `authenticated` 실행 권한 없음.
- 2026-11-11: 앱은 이 `*_atomic` 함수들을 여전히 쓰지 않는다 — 대신 아래 `202611110001` 함수를 쓴다.

## 근태 점검 1차 — `202611110001_attendance_hardening.sql` (2026-11-11)

모두 `security invoker`, `public` · `anon` · `authenticated` 실행 권한 회수, `service_role` 만 실행. 설명: `docs/product/24-attendance-workflow.md` 「근태 점검 1차」.

- `attendance_lock_user_month(org, user, day)` — 한 사람 · 한 달 advisory xact lock(키는 20260811012820 함수들과 같다).
- `attendance_user_month_finalized(org, user, day)` — 그 달 `finalized` 스냅샷이 있는지.
- 트리거 `attendance_sessions_month_guard` (BEFORE INSERT OR UPDATE on `attendance_sessions`) — 잠금 후 옛 달 · 새 달이 마감이면
  `attendance_month_finalized`(P0001). DELETE 는 막지 않음.
- `attendance_month_fingerprint(org, user, month)` → text(md5) — 근무 · 휴게 · 정정 · 수당 · 시급 이력 · 고용 형태 이력.
- `finalize_attendance_month_checked(...)` → jsonb `ok{id}` · `already_finalized` · `stale` — 스냅샷 넣기 · 옛 행 `superseded` · `audit_logs`.
- `attendance_session_overlaps(...)` — 앱 `findOverlappingSession` 과 같은 규칙.
- `attendance_insert_session_checked(p_values jsonb)` → `ok{id}` · `finalized` · `overlap` · `open_conflict`.
- `attendance_update_session_checked(org, session, expected_updated_at, changes jsonb)` → `ok{updated_at}` · `not_found` · `stale` · `finalized` · `overlap`.
- 근무 가드 트리거는 급여 칸(사람 · 운영일 · 상태 · 검토 상태 · 출퇴근 시각 · 근무지 · 수기 여부)이 그대로인 UPDATE 는 통과(FK set null 허용).
- `attendance_insert_session_checked` · `attendance_update_session_checked` 의 마지막 인자 `p_approve_request jsonb`(기본 null) — 정정 승인 시
  요청을 같은 트랜잭션에서 `approved` 로(`attendance_approve_request_in_tx`, 내가 잡은 `in_review` 일 때만), 못 바꾸면 `request_changed`.
- 바꾸기 함수의 잠금 순서: 행 FOR UPDATE → 사람 · 달 잠금.
- `attendance_lock_org_month(org, day, shared)` — 조직 · 달 잠금. 마감은 공유, 조직 전체 수당은 독점.
- 트리거 `attendance_pay_allowances_month_guard`(BEFORE INSERT OR UPDATE on `attendance_pay_allowances`) — 급여 칸(대상 · 날짜 · 상태 · 금액 · 종류)이
  바뀌면 잠금 후 마감 확인, 마감이면 `attendance_month_finalized`.
- `attendance_qr_tokens` SELECT 정책을 「attendance settings can read qr tokens」(`is_platform_admin()` 또는 `has_capability(org, uid, 'attendance.settings')`)로 바꿈.
- `attendance_attempt_logs.failure_reason` 의 `gps_inaccurate` 는 20260811012820 부터 허용 — 2026-11-11 부터 실제로 기록한다(GPS 오차 > 100m).


## Realtime publication — 운영 화면 (2026-10-29)

`202610290001_enable_ops_realtime.sql` 로 `tasks` · `task_occurrence_state` · `task_participants` · `task_updates` · `order_requests` ·
`maintenance_reports` · `lost_items` · `notifications` · `attendance_correction_requests` · `transport_reimbursement_reports` · `attendance_sessions` 가
`supabase_realtime` publication 에 들어간다(기존: `reservations` · `annual_leave_requests` · `job_applications`). replica identity 는 기본값 그대로 —
INSERT · UPDATE 신호만, DELETE 는 오지 않는다. 대신 `task_occurrence_state` · `task_participants` 삭제는 트리거
`task_occurrence_state_touch_task` · `task_participants_touch_task`(함수 `touch_task_after_child_delete`)가 부모 `tasks.updated_at` 을 새로 써 UPDATE 신호를 낸다. 화면 쪽: `src/lib/live-sources.ts` · `src/components/shared/live-refresh.tsx`.

- 2026-11-13 `202611130008_guest_messages_realtime.sql`(**운영 적용 2026-11-14**): `guest_conversations` · `guest_messages` · `guest_message_outbox` · `auto_message_runs` 추가 — 손님 메시지 화면의 그 자리 갱신(`useLiveChanges`, 문서 47 §5-9 · 05).
- 2026-11-16 `202611160001_guest_messages_realtime_private.sql`(**운영 적용 확인 2026-11-17**): 위 네 표를 **다시 뺀다** — 신호에 행 전체(본문 · 이름 · 채워진 출입 코드)가 실렸기 때문. 대신 트리거 `guest_messages_live_signal()`(`<표>_live_insert` · `<표>_live_update` — `updated_at` 말고 바뀐 칸이 있을 때만)이 id 칸만 든 신호를 private 토픽 `guest-messages:<조직 id>` 로 보내고(`realtime.send`), `realtime.messages` 받기 정책이 그 조직 `guest_messages.view` 만 연다(05 · 47 §5-9).

## 2026-11-02 · 11-04 `checkin` 스키마 — 셀프 체크인 (`202611020001` · `202611020002`, 운영 적용 2026-11-10)

표 정의는 `docs/engineering/16-self-checkin-technical-design.md` §3. Foldy 직원 서버(2026-11-04)가 읽고 쓰는 범위만 적는다.

- 타입: `src/types/database.ts` 의 `checkin` 스키마(직원 화면이 쓰는 10개 표, `claim_attempts` · `stay_tokens` · `deletions` 는 체크인 앱 전용이라 없음).
- 읽기: `stays` · `stay_rooms` · `guests` · `guest_documents` · `consents` · `sessions` · `devices` · `property_settings`. `public.reservations`(예약자 이름 · 채널) · `public.profiles`(이름)도 함께.
- 쓰기: `stays.verified_at` · `verified_by` · `updated_at`, `stays.checked_out_at` · `checked_out_by`(묶음 4-b — `checked_in` 이고 아직 비어 있는 줄만, 조건부 update), `enrollment_codes` 추가 · 코드 하나의 `expires_at` 앞당기기, `devices.name` · `revoked_at`, `property_settings` 조건부 update · insert, `audit_log` 추가. 지우는 길은 없다. 태블릿 등록(`apps/checkin`)은 `devices.registered_by` 를 코드의 `created_by` 로 채운다.
- 접근: service_role 만. authenticated · anon 에는 스키마 usage · 표 권한 · RLS 정책이 없다(직원 JWT 로 직접 읽는 길 없음).
- check 제약: `property_settings.idle_seconds_input` 30~900 · `idle_seconds_done` 5~120(계약 스키마와 같음).
- 평문 칼럼: `enrollment_codes.code`(8자리) · `stays.checkin_code`(6자리). 해시: `devices.token_hash`(sha256) · `property_settings.staff_pin_hash`(pbkdf2).

## 2026-11-06 `checkin.staff_calls` — 셀프 체크인 직원 통화 (`202611060001`, 운영 적용 2026-11-10)

기준 문서: `docs/product/46-self-checkin-staff-call.md` §3 · §4. 통화 내용은 저장하지 않는다.

- 표 `checkin.staff_calls`: 칼럼은 `docs/engineering/16-self-checkin-technical-design.md` §3. `device_id` → `devices`(지우면 같이 지움), `stay_id` → `stays`(지우면 null), `accepted_by` 는 다른 `checkin` 표처럼 `public` 외래 키 없이 id 값만.
- check: status · step(`welcome` · `find` · `passport` · `face` · `address` · `done` · `other`) · language(`ja` · `en` · `zh-Hans` · `ko`) · ended_by 값 목록, `room_name` 모양, `accepted` 면 `accepted_at` · `accepted_by` 필수, 끝난 상태면 `ended_at` 필수.
- 인덱스: 기기당 진행 중 하나(`status in ('ringing','accepted')` 부분 고유) · 조직별 울리는 중 · 조직별 최근 · 기기별 최근 · stay.
- `checkin.property_settings.staff_call_enabled boolean not null default false`.
- `public.notification_type` 추가: `checkin_staff_call` · `checkin_call_missed` · `checkin_staff_check`. 알림 행의 `source_type` 은 `checkin_staff_call`(source_id = 통화) · `checkin_stay`(source_id = stay). payload: 호출 · 놓침은 `callId` · `propertyKey`, 직원 확인은 `stayId` · `propertyKey`.
- 함수 `checkin.notify_staff(p_organization_id, p_capability, p_type, p_dedupe_key, p_href, p_payload) returns integer`: 받는 사람을 계산해 알림을 넣고 받는 사람 수를 돌려준다. `callId` · `stayId` 가 둘 다 없으면 오류(`22023`).
- 함수 `checkin.member_can_receive(org, user, capability)`(받는 사람 규칙) · `checkin.can_take_call(org, user)`(통화를 이어 가도 되는가).
- `audit_log.action` 추가: `staff_call_started` · `staff_call_accepted` · `staff_call_no_answer` · `staff_call_canceled` · `staff_call_ended`. `meta` 는 `call_id` · `property_key` 만.

## 2026-11-12 손님 메시지 — `guest_conversations` · `guest_messages` · `guest_message_outbox` · `guest_message_channel_state` (`202611120002`, 운영 적용 2026-11-12)

> `guest_conversations` · `guest_message_channel_state` 의 `organization_id` 는 바꿀 수 없다 — 트리거 `guest_conversations_forbid_org_change` · `guest_message_channel_state_forbid_org_change`(`forbid_organization_id_change()`, 202611260003, 모든 역할 · 42501).

기준 문서: `docs/product/47-guest-messaging.md` §4 · §7. 메시지의 원본은 이 표들이고 Beds24 는 통로(`provider = 'beds24'`) 하나다. 모두 조직 범위 + RLS(05 「손님 메시지」). 하드 삭제 — 조직 · 대화가 지워지면 따라 지워지고, 보관 기간(Q7)이 정해지기 전에는 지우는 작업이 없다.

- `guest_conversations` — 예약(통로 예약 번호) 하나 = 대화 하나. 고유 `(organization_id, provider, provider_booking_id)`.
  칸: `provider_booking_id`(Beds24 자기 예약 번호 v2 `id`) · `reservation_id` → `reservations`(set null — 예약 행은 웹훅이 다시 만들 수 있다) ·
  `property_id` → `properties` · `room_id` → `rooms`(set null) · 표시용 `property_name` · `room_label`(정본 이름) · `channel`(airbnb · booking · expedia · agoda · vrbo · direct · other, check 없음) ·
  `booking_status`(통로 상태 원문) · `check_in_date` · `check_out_date` · `guest_name` · `guest_language` · `waiting_since`(알림 연결 묶음 1 `202701020101`, 운영 반영 — 이번 답장 대기 시작, 상태 트리거가 정함 · 「답 없음」 알림 대기 한 번에 한 번, 위 `notification_org_settings` 줄 참고) ·
  `status`(`awaiting` · `done` · `snoozed`, 기본 `done`) · `snooze_until`(`snoozed` 면 필수) · `last_guest_at` · `last_reply_at`(host 메시지만) · `last_message_at`(guest · host 메시지만 — system · internal 줄은 올리지 않음, 목록 정렬 기준).
  인덱스: (조직, status, last_guest_at desc) · (조직, last_message_at desc) · reservation · property · room(부분) · (조직, status, last_message_at desc nulls last, id) — 2026-11-19 `202611190001`(운영 적용 2026-11-19). `(id, organization_id)` 고유 — 하위 표 복합 외래 키 대상.
- `guest_messages` — 원본. `(conversation_id, organization_id)` → 대화(cascade, 조직 어긋남 막음). `provider` · `external_id`(내부 메모 · 번호 모르는 보낸 줄은 null) ·
  `provider_source`(통로 출처 원문) · `direction`(`guest` · `host` · `internal` · `system`) · `body`(기본 '') · `body_translated` · `translated_lang` · `sent_at` · `read_at` ·
  `author_user_id` → `auth.users`(set null) · `attachments` jsonb 배열(`[{ name, mimeType, url, inline }]`, base64 는 저장 안 함) · `outbox_id` → 발송 큐(set null).
  **고유 제약 `(organization_id, provider, external_id)`**(부분 인덱스가 아니라 제약 — PostgREST upsert 대상, null 끼리는 겹쳐도 됨) · **`outbox_id` 고유**(발송 큐 한 줄 = 메시지 한 줄).
  인덱스: (대화, sent_at) · (조직, sent_at desc) · author.
  - **발송 계약**: 2단계 발송 작업은 `sent` 를 저장할 때 메시지 줄을 `outbox_id` 로 upsert 한다 — 되돌아옴 합치기(웹훅이 먼저 옴)가 만든 줄에 잇고 새로 넣지 않는다.
- `guest_message_outbox` — 발송 큐. `(conversation_id, organization_id)` → 대화(cascade). `kind`(`reply` · `auto`) · `rule_id`(외래 키 → `auto_message_rules`, set null — `202611130004` 에서 걸었다) · `body`(빈 글 금지) ·
  `status`(`queued` · `sending` · `sent` · `uncertain` · `failed` · `cancelled` — `uncertain` = 요청은 나갔는데 결과를 모름, 다시 보내지 않고 되돌아옴으로 `sent` 확정) · `attempts` · `next_try_at` · `error_code` · `external_id` · `idempotency_key`(고유 `(organization_id, idempotency_key)`) ·
  `created_by` → `auth.users` · `sent_at`(`sent` 면 필수). 인덱스: 보낼 차례(`status in ('queued','sending')` 부분, next_try_at) · (대화, created_at desc) · external_id(부분) · (조직, status).
- `guest_message_channel_state` — 조직마다 한 줄(PK `organization_id`). `provider` · `last_webhook_at` · `last_message_webhook_at` · `last_reconcile_at`(한 페이지라도 읽었을 때만) · `last_reconcile_error` ·
  `last_credit_remaining` · `last_credit_reset_at` · `last_request_cost`(마지막 Beds24 응답 헤더 — **이 기능 화면용 사본**. 계정 전체 기준은 `beds24_sync_locks` 의 `account_credit` 줄: `expires_at` = 리셋 시각, `metadata` = `{ remaining, resetsAt, requestCost, recordedAt, source }`) · `settings` jsonb(기본 `{"responseTargetMinutes": {"inquiry": 30, "request": 30, "staying": 60, "other": 120}}`) ·
  `night_pause`(기본 false) · `credit_reserve`(기본 20, 0~1000) · `stall_hours`(기본 3, 1~72).
  **`settings.responseTargetMinutes` · `night_pause` 는 2026-11-17부터 앱에서 안 씀(값만 남음)** — 응답 목표 시간을 없애고 「기다린 시간」(1시간 이상이면 빨강)만 보인다(문서 47 §6-1). 앱은 `credit_reserve` · `stall_hours` 두 칸만 upsert 한다.
- 네 표 모두 `updated_at` 트리거(`set_updated_at`).
- 함수 `guest_conversation_apply_messages(p_conversation_id, p_organization_id, p_guest_at, p_unread_guest_at, p_reply_at, p_message_at, p_now)`: 대화 상태를 한 문장으로 바꾼다
  (시각은 `greatest` 로만 앞으로, 「답장 기다림」은 새 안 읽은 손님 말이 기존 손님 말 · 답장보다 모두 나중일 때만, 「나중에」 유지 · 해제, 답장 → done). `security definer` · `search_path=''` · 실행 service_role 만. 규칙 문서: 47 §4-0.
- `beds24_webhook_events.raw_payload` 칸 설명에 손님 메시지 임시 원문 기록(`messages_capture`) 예외를 적었다(47 §3-4).
- 권한 키 시드: 새 마이그레이션의 insert + `202609100001` 자동 생성 구간(레지스트리 사본, 기존 키 추가 때와 같은 방식).
- 1단계 뒤에 더한 것(`202611130001`~`0005` 운영 적용 2026-11-13, `202611130006` 운영 적용 2026-11-13, 아래 날짜 구역): 2단계 `202611130001` · 건물 손님 칸 · 정해 둔 문구 `202611130003` · 자동 안내 `auto_message_rules` · `auto_message_runs` `202611130004` · 메시지 → 업무 `guest_message_links` `202611130005` · 정기 실행 함수 · pg_cron 잡 `202611130006`(표 없음 — Vault 시크릿 2개 · 함수 `guest_messages_cron_token_ok` · `guest_messages_cron_fire` · 잡 `guest-messages-reconcile` 15분 · `guest-messages-outbox` 5분 · `guest-messages-auto` 5분, 07 「손님 메시지 정기 실행」).
- 타입: `src/types/database.ts` 손으로 맞춤(생성 명령은 `npx supabase gen types typescript --linked`, 운영 적용 뒤).
- (2026-12-03 `202612030501_guest_messages_hardening`, 운영 적용 완료 2026-12-03) 스키마는 그대로 — `guest_conversations` 의 `status` · `snooze_until`, `guest_message_channel_state` 의 설정 칸에 줬던 authenticated 칸 UPDATE 권한과 UPDATE 정책 둘을 회수했다. 두 표의 쓰기는 서버 액션(service_role)만(05 「손님 메시지」). 타입 변경 없음.

## 2026-11-13 손님 메시지 2단계 (`202611130001_guest_messages_stage2.sql`, 운영 적용 2026-11-13)

기준 문서: `docs/product/47-guest-messaging.md` §5-4 · §9. 202611120002(운영 적용됨)는 고치지 않고, 바뀌는 것은 모두 이 파일에 둔다.

- `translation_usage` — 손님 메시지 번역(손님 말 · 답장 미리 보기)이 쓴 DeepL 글자 수. 칸: `id` · `organization_id`(→ organizations, cascade) · `feature`(`guest_message` · `guest_reply`) · `char_count`(> 0) · `created_at`. 인덱스 `(created_at)` · `(organization_id, created_at)`. 글은 남기지 않는다. 월 합계는 함수 `translation_usage_since(p_since)`(DB 가 한 번에 더함) — `src/lib/review-translate.ts` 의 한도 = 리뷰 번역 글자 + 이 합.
- `guest_message_translations` — 손님 말 번역 캐시. PK `(message_id, lang)`, `message_id` → guest_messages(cascade) · `organization_id` · `lang`(`ko` · `ja` · `en`) · `body` · `created_at`. 있으면 덮지 않는다(`on conflict do nothing`). 옛 칸 `guest_messages.body_translated` 는 답장 줄의 「직원이 쓴 원문」에만 쓴다.
- `guest_message_outbox.claimed_at` — 발송 작업이 `sending` 으로 잡은 시각. 10분 넘게 `sending` 이면 `uncertain`(`error_code = 'stuck'`)으로 푼다(다시 보내지 않음).
- 함수 `guest_message_enqueue_reply(...)` — 답장 큐 줄 + 대기 메시지 줄을 한 번에. 같은 키면 `(outbox_id, duplicate = true, same_body)`.
  마지막 인자 `p_body_lang`(기본 null) = 번역해서 보낼 때 고른 언어 → `guest_messages.body_lang`(번역해서 보낸 답장만, 형식 `^[a-z]{2}(-[a-z]{2,4})?$` 체크).
- `guest_messages.body_lang text` — 우리 답장이 손님에게 나간 언어(직원이 고른 번역 대상). 원문 그대로 보낸 답장 · 손님 말은 null.
- 함수 `guest_conversation_last_lines(p_organization_id, p_conversation_ids)` — 대화마다 마지막 손님 말 · 답장 한 줄(`distinct on`). 2026-11-19 `202611190001` 이 LATERAL 판으로 다시 씀(아래 「손님 메시지 성능」).
- 함수 `guest_conversation_apply_messages` 다시 정의 — 끝난 「나중에」(`snoozed` · `snooze_until <= p_now`)에 답장이 오면 `awaiting` 처럼 `done` + `snooze_until` 비움.
- 새 표 · 함수는 모두 service_role 만(RLS 켬 · 정책 없음 · anon/authenticated 권한 없음, 05).

## 2026-11-13 손님 메시지 과거 가져오기 — `guest_message_backfill_state` (`202611130002_guest_messages_backfill.sql`, 운영 적용 2026-11-13)

기준 문서: `docs/product/47-guest-messaging.md` §4-0-2(2026-11-12 결정: 과거 메시지 999일 전부).

- `guest_message_backfill_state` — 조직마다 한 줄(PK `organization_id` → organizations, cascade). `provider`(`beds24`) · `status`(`idle` · `running` · `paused` · `done` · `failed`, 기본 `idle`) ·
  `max_age_days`(기본 999, 1~999) · `next_page`(다음에 읽을 페이지, ≥ 1) · `pages_done` · `fetched_count` · `imported_count` · `skipped_count`(이미 있던 메시지) · `unrouted_count`(조직 못 정함 · 다른 조직 · 엇갈림) · `failed_bookings` · `page_attempts`(지금 커서 페이지 실패 횟수 — 3번이면 넘어감) · `failed_booking_ids` text[](넘어간 예약 번호, 최대 500) ·
  `started_at` · `finished_at` · `last_run_at` · `last_error`(멈춘 이유 코드) · `resume_after`(429 · 저크레딧 때 Beds24 리셋 시각) · `last_measure` jsonb(재기 모드 `{ at, rows, requestCost, remaining, resetsIn, nextPageExists, order }`) · `lease_until` · `run_id` uuid(지금 실행 — 서버 쓰기는 `status = 'running' and run_id = 내 번호` 조건) · `created_at` · `updated_at`(트리거).
- 함수 `guest_message_backfill_claim(p_organization_id, p_restart = false, p_lease_seconds = 120, p_now = now())` → 줄(setof): 줄이 없으면 만들고, 도는 실행이 없거나 lease 가 지났을 때만 `running` 으로 잡고 새 `run_id`(`gen_random_uuid()`)를 붙인다. lease 는 30~300초로 자른다.
  `done` 은 `p_restart` 일 때만 다시 잡고, `p_restart` 면 커서 · 숫자 · 실패 기록을 처음으로 되돌린다. 못 잡으면 빈 결과. `security definer` · `search_path=''` · 실행 service_role 만.
- 메시지 자체는 기존 `guest_messages` · `guest_conversations` 에 들어간다(중복은 `(organization_id, provider, external_id)` 고유 제약으로 건너뜀). 과거 메시지는 「답장 기다림」을 만들지 않는다(47 §4-0-2).
- 하드 삭제 — 조직이 지워지면 따라 지워진다. 보관 기간(Q7)은 아직 열려 있다.
- 타입: `src/types/database.ts` 손으로 맞춤(표 + 함수).

## 2026-11-13 손님 메시지 3 · 4단계 (`202611130003_guest_messages_stage3_4.sql`, 운영 적용 2026-11-13)

기준 문서: `docs/product/47-guest-messaging.md` §5-5 · §6-3.

- `property_operation_infos.guest_info jsonb not null default '{}'` — 손님에게 보내도 되는 건물 안내. 모양 `{ wifiName, wifiPassword, checkIn, checkOut, luggage, parking, trash, directions, freeText }`, 와이파이 둘은 문자열 · 나머지는 `{ ko, ja, en }`. 체크: 객체 · 64KB 이하. 앱 검사 `validateGuestInfoInput()`(짧은 칸 120 · 글 500 · 그 밖 안내 2,000, 넘으면 거절).
- `property_operation_infos.guest_info_updated_at timestamptz` — 손님 칸 버전(처음 저장 전 null). 저장은 이 값 조건(null 이면 「아직 없음」 조건).
- 트리거 `property_operation_infos_touch()`(before insert/update, 옛 `set_updated_at` 트리거를 바꿈): 직원 칸(주소 · 출입 코드 · 메모)이 바뀌면 `updated_at`, `guest_info` 가 바뀌면 `guest_info_updated_at` 만 올린다 — 두 저장이 서로를 충돌로 막지 않게. 넣을 때 `guest_info` 가 비어 있지 않을 때만 `guest_info_updated_at` 을 채운다.
- `property_operation_infos.staff_info_saved boolean not null default true` — 직원 칸을 사람이 저장했나. 손님용 정보 저장이 줄을 처음 만들면 false → 그 뒤 「줄 없음」 화면의 출입 코드 저장이 23505 대신 이 줄을 고친다(`staff_info_saved = false` 조건). 직원 칸이 바뀌면 트리거가 true.
- 함수(모두 `security definer` · `search_path = ''` · 실행 service_role 만): `guest_message_claim_manual_check(org, now, interval_seconds)` → boolean(줄 잠금 안에서 `settings.lastManualCheckAt` 확인 + 기록) · `guest_message_save_settings(org, targets, night_pause, credit_reserve, stall_hours)`(`settings` 는 `responseTargetMinutes` 키만 바꿈 — **2026-11-17부터 앱이 안 부름**, 함수는 남김) · `guest_message_saved_replies_reorder(org, ids[])` → 바뀐 줄 수(unnest with ordinality, 10 간격).
- `guest_message_saved_replies` — 정해 둔 문구. `id` · `organization_id`(→ organizations, cascade) · `title`(1~80) · `body_ko` · `body_ja` · `body_en`(각 ≤ 2,000, 하나 이상 비어 있지 않음) · `sort_order`(0~100000) · `created_by`(→ auth.users, set null) · `created_at` · `updated_at`(트리거 `guest_message_saved_replies_touch` — 제목 · 본문이 바뀔 때만, 순서만 바뀌면 그대로; 앱은 고치기 저장을 이 값 조건으로). 인덱스 `(organization_id, sort_order)`. 조직마다 200개(앱). 하드 삭제.
- 타입: `src/types/database.ts` 손으로 맞춤.

## 2026-11-13 손님 메시지 5단계 자동 안내 — `auto_message_rules` · `auto_message_runs` (`202611130004_guest_messages_auto.sql`, 운영 적용 2026-11-13)

기준 문서: `docs/product/47-guest-messaging.md` §5-3 · §5-6. 적용 순서: `202611130001` → `0002` → `0003` → `0004`.

- `auto_message_rules` — 자동 안내 규칙. `id` · `organization_id`(→ organizations, cascade) · `name`(1~80) · `trigger`(`confirmed` · `before_checkin` · `day_of_checkin` · `before_checkout` · `after_checkout`) · `offset_days`(0~30, 트리거별 검사: 체크인 전 · 체크아웃 뒤 ≥ 1, 당일 · 확정 = 0, 체크아웃 전 ≥ 0) · `send_time`(`HH:MM` 도쿄, 확정 직후만 null) · `target_buildings`(건물 키, 비면 전부) · `target_channels`(airbnb/booking/expedia/agoda/vrbo, 비면 전부) · `target_statuses`(confirmed/request/inquiry, 1개 이상, 기본 `{confirmed}`) · `body_ko` · `body_ja` · `body_en`(각 ≤ 2,000, 하나 이상) · `enabled`(기본 false) · `enabled_at`(꺼짐 → 켜짐 때 트리거가 찍음) · `sort_order` · `created_by`(→ auth.users, set null) · `created_at` · `updated_at`(트리거 `auto_message_rules_touch` — 글 · 설정이 바뀔 때만; 앱은 고치기 저장을 이 값 조건으로). `unique(id, organization_id)`. 조직마다 50개(앱). 하드 삭제.
- `auto_message_runs` — 규칙 × 예약 한 줄(`UNIQUE(rule_id, provider, provider_booking_id)` — 같은 예약에 두 번 안 감). `rule_id`(+ `organization_id` 복합 외래 키 → 규칙, cascade) · `provider` · `provider_booking_id` · `reservation_id` · `conversation_id` · `outbox_id`(각 set null) · 예약 사본(건물 · 방 · 손님 이름 · 날짜 · 채널 — 다시 계획할 때마다 맞춤) · `rule_trigger`(계획할 때의 규칙 트리거 — 바뀌면 시각을 처음부터) · `scheduled_at` · `status`(scheduled/skipped/paused/queued/sent/failed/cancelled) · `skip_reason`(empty_variable/direct_booking/unknown_channel/cancelled/past_due/no_body/rule_disabled/not_target — skipped · cancelled 일 때만) · `missing_variables text[]` · `paused_at` · `paused_by` · `queued_at`(queued · sent · failed 면 필수 — `outbox_id` 가 아니라 이 값으로 본다: 큐 줄이 지워지면 `outbox_id` 가 비기 때문) · `created_at` · `updated_at`. 인덱스: 보낼 차례(`auto_message_runs_due_idx`) · 조직 + 예약 · 조직 + 시각 · 규칙 · 예약 · 대화 · 큐 · 멈춘 사람(외래 키마다).
- `guest_message_outbox.rule_id` → `auto_message_rules(id)` 외래 키(set null). 붙이기 전에 가리킬 곳 없는 값은 비운다.
- 함수 `guest_message_enqueue_auto(org, run_id, conversation_id, provider, body, now)` → `(outbox_id, enqueued)`: `security definer` · `search_path = ''` · 실행 service_role 만. 실행 줄을 잠그고 `scheduled` 이고 `paused_at` 이 비었을 때만 발송 큐(`kind = 'auto'`, 멱등 키 `auto:<run id>`) + 대기 메시지 줄을 넣고 실행 줄을 `queued` 로. 다른 조직 · 다른 상태면 `enqueued = false`.
- 타입: `src/types/database.ts` 손으로 맞춤.

## 2026-11-13 손님 메시지 6단계 — `guest_message_links` · `guest_message_saved_replies.purpose` (`202611130005_guest_message_links.sql`, 운영 적용 2026-11-13)

기준 문서: `docs/product/47-guest-messaging.md` §5-7 · §6-4.

- `guest_message_links` — 대화(와 고른 손님 말) ↔ 업무 한 줄. 칸: `id` · `organization_id`(→ organizations cascade) · `conversation_id`(→ guest_conversations cascade) · `message_id`(→ guest_messages set null, 여럿 골랐으면 가장 이른 손님 말) · `target_type`(`maintenance` · `lost_found` · `task` · `complaint`) · `target_id`(외래 키 없음 — 업무 표가 여럿. 업무가 지워지면 화면이 「지워짐」) · `created_by`(→ auth.users set null) · `created_at`. 고유 `(organization_id, target_type, target_id)` — 업무 하나에 링크 하나. 인덱스 `(conversation_id, created_at)` · `message_id` · `created_by`. 트리거 `guest_message_links_check`(넣기 · 대화 · 메시지 · 업무 바꾸기 때 대화가 그 조직 것인지, 메시지가 그 대화 · 조직 것인지, 업무가 종류마다 그 표의 같은 조직 줄인지 — 아니면 23514). 서버 전용 함수 `guest_message_set_resolved_reply(p_organization_id, p_id)` — 「해결됐어요」 표시를 한 트랜잭션에 옮긴다(고른 줄이 없으면 false, 아무것도 안 바꿈).
- `guest_message_saved_replies.purpose` text null — `'resolved'` 면 이어진 업무가 끝났을 때 답장 칸에 띄울 「해결됐어요」 초안(보내지 않음). check `purpose in ('resolved')`, 부분 고유 인덱스 `guest_message_saved_replies_resolved_unique (organization_id) where purpose = 'resolved'`(조직마다 하나).
- 업무 상태는 링크에 사본으로 두지 않는다 — 대화를 열 때 각 업무 표(`maintenance_reports.status/completed_at` · `lost_items.status/handled_at` · `tasks.status/completed_at/deleted_at` · `customer_complaints.status/resolved_at`)에서 읽는다.
- 같이 바뀐 코드: 할 일 만들기에 선택 요청 id(같은 id 로 다시 오면 내가 10분 안에 만든 줄만 돌려줌, 되돌리기 지우기는 조직 필터 추가). 수리 · 분실물 · 할 일 만들기 검사 · 저장을 공용 함수(`src/lib/maintenance-create.ts` · `lost-item-create.ts` · `task-create.ts`)로 옮김(내용 그대로). `src/types/database.ts` 에 표 · 칸 추가.

## 2026-11-13 손님 메시지 사진 사본 — `guest_messages.media_*` · 버킷 `guest-message-media` (`202611130007_guest_message_media.sql`, **운영 적용 2026-11-13**)

기준 문서: `docs/product/47-guest-messaging.md` §5-8. Airbnb 사진은 본문에 서명 주소(1시간) 앵커로 와서, 사진을 Foldy 저장소에 한 번 복사해 둔다.

- `guest_messages` 칸 4개: `media_state text null`(check `pending` · `done` · `failed`, null = 사진 없음) · `media_attempts smallint not null default 0`(check 0~100) · `media_next_try_at timestamptz null` · `media_claim_id uuid null`(복사 실행이 잡은 줄 — 저장은 이 번호일 때만). 검사 제약은 `not valid` → `validate constraint`(짧은 잠금, 운영 약 4.5만 줄). 부분 인덱스 `guest_messages_media_pending_idx (organization_id, media_next_try_at) where media_state = 'pending'`.
- 트리거 `guest_messages_mark_media`(before insert, 함수 `search_path = ''` · 실행 권한 회수): `media_state` 가 비어 있고 본문에 `a0.muscache.com/im/pictures` 가 있으면 `pending`. 마이그레이션이 이미 있는 줄도 한 번 표시(멱등 update).
- `guest_messages.attachments`(jsonb 배열) 안 사본 줄 모양(`StoredMediaAttachment`, `src/lib/guest-messages/message-media.ts`):
  `{ kind: "image_copy", source: "airbnb", sourceUrl: "<정본 — https://a0.muscache.com/im/…, 쿼리 없음>", path: "<org>/<conversation>/<message>/<index>.<ext>", thumbPath: "<…>/<index>-t.<ext>" | null, index, mime, bytes, width: 1200, copiedAt }`.
  예전 통로 첨부 줄 `{ name, mimeType, url, inline }`(kind 없음)과 섞일 수 있고 `kind` 로 가른다. 복사 작업만 덧붙인다(웹훅 다시 받기는 `ignoreDuplicates` 라 덮지 않음).
- 저장소: 비공개 버킷 `guest-message-media`(10MB, jpeg · png · webp · gif). 경로 `<organization_id>/<conversation_id>/<message_id>/<사진 번호>.<ext>`(1200 폭) + `<사진 번호>-t.<ext>`(480 폭 작은 사진). 지우기 작업 없음(보관 기준 Q7 과 함께 정한다 — 메시지 · 대화가 지워져도 파일은 남으므로 그때 같이).

## 2026-11-17 손님 메시지 검색 — `guest_conversation_search` · 메시지 내용 trigram 색인 (`202611180001_guest_message_search.sql`, 운영 적용)

기준 문서: `docs/product/47-guest-messaging.md` §5-10. 표 · 칸은 늘지 않는다.

- 확장 `pg_trgm`(schema `extensions`).
- 색인 `guest_messages_body_trgm_idx` — `gin (body extensions.gin_trgm_ops) where direction in ('guest', 'host')`(부분 색인 — 내부 메모 · 시스템 줄은 찾지 않는다). 3글자 이상 검색어만 쓰인다(2글자는 순차 읽기). 로컬 12만 줄 · 211MB 에서 만들기 2.4초 · 크기 23MB.
- 함수 `guest_conversation_search(p_organization_id, p_like, p_name_fragments, p_reference, p_phone_pattern, p_email, p_place_names, p_body, p_body_since, p_code_mask, p_status, p_building, p_channel, p_now, p_limit)` → 대화마다 한 줄 `(conversation_id, last_message_at, guest_name, reservation_guest_name, name_hit, reference_hit, place_hit, phone, mobile, email_hit, body_message_id, body_direction, body)`.
  - 그 조직 대화(상태 · 건물 · 채널 필터 — 상태 판정은 `effectiveRowState` 와 같게, 끝난 「나중에」 = 답장 기다림) ⟕ `reservations`(`reservation_id`, 같은 조직) 에서 이름 조각 · 예약번호(`provider_booking_id` · `source_reservation_id` 앞에서부터, `original_reservation_id` · `raw_payload.apiReference` 가운데) · 건물 · 방(ilike + 정본 이름 목록) · 전화(`raw_payload.phone` · `mobile` 넓은 거름 — 맞으면 값을 돌려줘 앱이 숫자로 다시 본다) · 이메일(`full` · `local`) · 메시지 내용(guest · host, 대화마다 가장 새 것 하나 `distinct on`)을 본다. 하나라도 맞은 대화를 `last_message_at desc` 로 `p_limit`(1~200, 기본 80)개.
  - `p_code_mask`(앱이 코드를 볼 수 없는 사람일 때 넘기는 코드 정규식) — 메시지 내용(guest · host 모두)은 `regexp_replace(body, p_code_mask, '••••', 'g')` 한 글에서도 맞아야 한다.
  - `p_body_since` 는 기간 제한 자리(지금 앱은 넘기지 않는다).
  - `language plpgsql` · `stable` · **security invoker** · `search_path = ''`. 본문은 `return query execute … using`(부를 때마다 실제 값으로 계획 — 인자를 모르는 일반 계획은 대화 수를 1로 잡아 대화마다 trigram 색인을 다시 읽어 로컬에서 2분 넘게 걸렸다).
  - 실행 권한: public · anon · authenticated 회수, `service_role` 만(05).
- 서버 쓰는 곳: `searchInbox`(`src/lib/guest-messages/inbox-server.ts`, service_role + 세션 조직). 타입은 `src/types/database.ts` 손으로 맞춤.
- **운영 적용 메모**: 이 파일의 `create index` 는 만드는 동안 `guest_messages` 에 쓰기 잠금(SHARE)을 건다 — 웹훅이 넣는 메시지가 기다린다(로컬 2.4초 · 운영 12만 줄 비슷한 크기라 몇 초 예상). 잠금 없이 하려면 SQL 편집기에서 먼저 한 문장만(트랜잭션 밖) `create index concurrently if not exists guest_messages_body_trgm_idx on public.guest_messages using gin (body extensions.gin_trgm_ops) where direction in ('guest', 'host');` 를 돌린 뒤 이 파일을 적용한다(`if not exists` 라 그 줄은 건너뛴다).
- **2026-12-07 `202612070301_guest_messages_trgm_fastupdate_off.sql`(**운영 적용 · 확인 2026-12-07** — reloptions `fastupdate=off`)**: `guest_messages_body_trgm_idx` 를 `fastupdate = off` 로. 원인 — GIN 대기 목록(4MB)이 차면 그때 넣던 한 건이 168MB 색인에 몰아 합치다 API 8초 한도에 걸려 `message insert failed: canceling statement due to statement timeout`(운영 24시간 3번 · 넣기 평균 9ms · 최대 7,973ms). 표가 13만 줄이라 넣기 기준 자동 청소(1000 + 20%)가 11-13 뒤로 안 돌았다. 실패한 메시지는 다음 웹훅 · 15분 보정이 다시 넣어 빠진 것은 없었다(예약 97022696 30초 뒤 저장 확인). 순서: 대기 목록 비우기(`gin_clean_pending_list`, 쓰기를 막는 잠금 없음) → 설정 바꾸기(색인 ACCESS EXCLUSIVE 를 커밋까지 — 맨 끝 · `lock_timeout 3s`). 되돌리기: `set (fastupdate = on)`.
- **2026-11-20 `202611200001_guest_message_search_perf.sql`(운영 적용 2026-11-20)**: 같은 이름 · 인자 · 돌려주는 열 · 권한(security invoker · `search_path ''` · service_role 만)으로 본문만 다시 만든다. 표 · 칸 · 색인 변화 없음(함수만 — 표 잠금 없음, 멱등). 순서: ① 필터에 드는 대화 마지막 메시지 최신순 앞 400개에서 맞는 것(대화마다 자기 메시지) — `p_limit` 개가 차면 끝 ② 못 채우고 400개가 전체가 아니면 전체에서 대화 id 만 모음(본문 정렬 없음) ③ 고른 id 에만 예약 붙이기 · 맞은 말(`sent_at desc, id desc` 첫 줄) · 맞은 곳 열. 코드 가림은 `body !~ 코드 or regexp_replace(…) ilike` 로 코드가 든 글에만 정규식을 돌린다. 결과는 예전과 같다(로컬 운영 규모에서 588가지 줄 단위 비교). 되돌리기: `202611180001` 의 함수 부분을 다시 돌린다. 예약 쪽 jsonb(`apiReference` · 전화 · 이메일) trigram 색인은 넣지 않았다(드문 말 검색이 예약 표를 통째로 읽는 비용은 남음 — 47 §5-10).

## 2026-11-18 손님 메시지 AI 답장 도우미 — `guest_reply_pairs` · `guest_saved_reply_embeddings` · `guest_reply_assist_events` (`202611180002_guest_reply_assist.sql`, **운영 미적용**)

기준 문서: `docs/product/49-guest-message-ai-reply-assist.md` §8.

- 확장 `vector`(pgvector, `extensions` 스키마). 뜻 숫자는 Voyage `voyage-4` 1024차원.
- `guest_reply_pairs` — 손님 질문 메시지 하나(+ 12시간 안 우리 첫 답). `id` · `organization_id`(→ organizations cascade) · `question_message_id`(→ guest_messages cascade, **유일**) · `conversation_id`(→ guest_conversations cascade) · `property_name`(정본 건물 이름) · `asked_at` · `question_text`(코드 · 와이파이 이름 · 비밀번호 · 손님 이름 · 연락처 가림) · `reply_message_id`(→ guest_messages set null) · `reply_text`(가리기 뒤, 없으면 null) · `embedding vector(1024)` null · `embed_model`(check: 숫자가 있으면 모델도) · `created_at` · `updated_at`. 색인 `(organization_id, asked_at desc)` · `(conversation_id, asked_at desc)` · HNSW `vector_cosine_ops`. 질문 줄은 대화를 열 때 생기고(답 null), 답은 보낼 때 · 백필이 채운다.
- `guest_saved_reply_embeddings` — 정해 둔 문구 하나의 뜻 숫자. `saved_reply_id` PK(→ guest_message_saved_replies cascade — 문구를 지우면 같이 하드 삭제) · `organization_id` · `body_hash`(모델 + 제목 + 세 언어 본문 sha256 — 다르면 다시 만듦) · `embedding vector(1024)` not null · `embed_model` · `updated_at`.
- `guest_reply_assist_events` — 도우미 기록. `id` · `organization_id` · `conversation_id`(cascade) · `user_id`(→ auth.users set null) · `kind`(check `pending` · `draft` · `direct` · `failed` · `wrong` · `sent_as_is` · `sent_edited` · `discarded` — `pending` 은 한도 잡기 줄, 부른 뒤 `draft` · `direct` · `failed` 로 정산) · `draft_id` uuid · `message_id`(→ guest_messages set null) · `model` · `input_tokens` · `output_tokens` · `cost_micro_usd` bigint(≥ 0) · `wrong_reason`(check `fact` · `tone` · `missing` · `other`) · `draft_hash`(채운 초안 sha256 — 초안 글 · 코드 값은 저장하지 않음) · `placeholders text[]`(남은 자리 표시 글) · `created_at`. 부분 고유 색인: 한 `draft_id` 에 처음 기록(`pending` · `draft` · `direct` · `failed`) 하나 · 끝 기록(`sent_*` · `discarded`) 하나. 비용 색인 `(created_at) where cost_micro_usd > 0`.
- 함수(security invoker · `search_path = ''` · 실행 service_role 만): `guest_reply_similar(org, embedding, property_name, since, before, limit)` → `(pair_id, conversation_id, property_name, asked_at, question_text, reply_text, distance)` — 같은 조직 · 답 있음 · 기간 안, 같은 건물 거리 −0.03, 1~10줄. `guest_reply_assist_cost_since(since)` → bigint(모든 조직 합 — 키 하나 공용 한도). `guest_reply_assist_reserve(org, conversation, user, draft_id, message_id, since, cap, reserve)` → boolean(잠금 `pg_advisory_xact_lock` 안에서 합 + 이번 몫 > 한도면 false, 아니면 `pending` 줄 넣고 true). `guest_reply_similar` 는 그 조직 줄이 5,000개 이하면 정확 계산, 넘으면 HNSW 60개(`ef_search = 100` · `iterative_scan = relaxed_order`) 뒤 순위.
- 보존: 따로 지우는 작업 없음(대화 · 메시지 · 문구를 지우면 cascade 로 같이).
- 타입: `src/types/database.ts` 손으로 맞춤(`embedding` 은 글 `"[…]"`).

## 2026-11-18 과거 답장 후보 — `guest_reply_candidate_runs` · `guest_reply_candidates` (`202611180005_guest_reply_candidates.sql`, **운영 미적용**)

기준 문서: `docs/product/49-guest-message-ai-reply-assist.md` §9.

- `guest_reply_candidate_runs` — 「다시 찾기」 한 번. `id` · `organization_id`(cascade) · `status`(`running` · `done` · `failed`, 끝나면 `finished_at` 필수) · `started_by`(→ auth.users set null) · `started_at` · `source_count` · `source_since` · `source_until` · `model` · `input_tokens` · `output_tokens` · `cost_micro_usd`(시작 때 미리 잡은 값 → 실제 값, 한 달 공용 한도에 포함) · `error_key`(`unavailable` · `cap` · `failed` · `stale`) · `skip_notes jsonb`(`[{property, field, reason: few|filled, count}]`). 부분 고유 색인: 조직마다 `running` 하나.
- `guest_reply_candidates` — 후보 하나. `kind`(`saved_reply` · `guest_info`) · `status`(`pending` · `added` · `dismissed`, `pending` 이면 `decided_at` null) · `title` · `question` · `bodies` · `note`(언어별 jsonb) · `ask_count` · `first_asked_at` · `last_asked_at` · `evidence jsonb`(가린 글 `[{at, property, lang, text}]`, 다른 손님 이름 · 연락처 가림) · `centroid vector(1024)`(빼기 · 넣기 기억 비교용, 화면에 안 보냄) · `similar_saved_reply_id` · `property_name` · `field`(6칸) · `options jsonb`(최신 순 최대 2개) · `value_hashes text[]` · `decided_by` · `decided_at` · `result_saved_reply_id` · `applied_previous jsonb`(되돌리기용) · `run_id`(set null). 모양 check: 문구 후보는 건물 · 칸 없음, 건물 후보는 둘 다 있음.
- 함수(security invoker · `search_path = ''` · 실행 service_role 만): `guest_reply_candidate_run_start` · `guest_reply_cluster_stats` · `guest_reply_cluster_recent`, 그리고 `guest_reply_assist_cost_since` · `guest_reply_assist_reserve` 가 후보 실행 비용도 더한다.
- 타입: `src/types/database.ts` 손으로 맞춤.

## 2026-11-18 `beds24_credit_usage` — Beds24 호출 한 번 = 한 줄 (크레딧 사용 기록)

마이그레이션 `202611180003_beds24_credit_usage.sql` (**운영 적용 2026-11-18**) · 고침 `202611180004_beds24_credit_usage_fixes.sql`(**운영 적용 2026-11-18**: 읽기 정책에 `admin_web.access` 추가 · 판정표 3번 줄 · 창 집계 전체 순서). 설계: 01 → 「2026-11-18 크레딧 사용 기록」.

- 열: `id` bigint identity · `called_at` · `organization_id`(null = 계정 전체 작업, 조직 지우면 같이 지움) · `credential_key` text not null default `'main'`(어느 Beds24 토큰) ·
  `feature`(check: `rates_write` · `rates_read` · `block_write` · `booking_write` · `bookings_sync` · `guest_messages` · `reviews_sync` · `rooms_sync` · `auth` · `other`) ·
  `action`(예: `calendar.post`) · `item_count` · `actor_kind`(`user` | `auto`, auto 면 `actor_job` 필수) · `actor_user_id`(profiles, 지워지면 null) · `actor_name`(사본) · `actor_job` ·
  `cost` · `remaining` · `resets_at`(헤더 없으면 null) · `http_status`(네트워크 오류면 null).
- 색인: `(called_at desc)` · `(actor_user_id) where not null`. 조직 색인은 두지 않는다(줄 대부분이 한 조직 + 조직 없음이라 거르지 못함).
- 함수 `beds24_credit_usage_windows(p_organization_id, p_from, p_to, p_credential_key default 'main')` — 5분 창 × 누가 × 어디에 묶음(이 조직 줄 + 조직 없는 줄). 결과 순서 = 묶음 키 전부(`window_resets_at nulls last` · `actor_kind` · `actor_user_id` · `actor_job` · `feature`, 0004) — 나눠 읽기용 전체 순서. 칸은 0003 그대로.
- 함수 `beds24_record_account_credit(p_expires_at, p_source, p_metadata)` — `beds24_sync_locks` 의 `account_credit` 줄 쓰기. plpgsql(줄 잠금 뒤 판정). 모든 조합이 한 판정 관계(I, E) = 옛 창 · 같은 창 · 새 창을 쓴다(`metadata.expiresEstimated = true` 인 추정 값의 호출 시각 = 만료 − 300초, 시계 여유 30초, 0004). 옛 창 · 이미 지난 값은 안 쓰고, 같은 창은 작은 남은 값(빈 값은 지우지 않음) · 진짜 쪽 만료(추정끼리면 남긴 값을 찍은 호출의 추정 만료) · I 에 없는 칸(limit 등)은 E 것 유지, 새 창은 통째로(판정표 · 남는 한계: 01 「크레딧 사용 기록」).
  `language sql` · `stable` · security invoker · `search_path = ''`. 계산은 `src/lib/beds24/credit-usage-model.ts`.
- 보관 30일: pg_cron `beds24-credit-usage-purge`(`35 15 * * *` UTC = 도쿄 0:35), 하드 삭제.
- 쓰는 곳: `src/lib/beds24/credit-ledger.ts`(service role). 읽는 곳: `src/lib/beds24/credit-usage-read.ts`. 타입은 `src/types/database.ts` 손으로 맞춤.

## 2026-11-20 손님 메시지 이름 검색 — 이름 정리 · 열쇠 함수 · 저장 칸 `guest_name_key` + trigram 색인 (`202611200002_guest_name_search.sql`, **운영 적용 완료 2026-11-20**)

- 함수(모두 `immutable` · `parallel safe` · `search_path ''`, 표를 읽지 않는 순수 글 함수):
  - `guest_search_normalize(text)` — 앱 `normalizeGuestText` 와 글자까지 같은 정리(앞 200글자만 → NFKC → `lower` → `ς`→`σ` → NFD → U+0300–036F 제거 → NFC → `. , · ・ ' ’ " ( ) - _ /` 공백 → JS `\s` 공백 목록을 공백 하나로 → 앞뒤 제거).
  - `guest_name_search_key(text)` — 이름 단어의 순서들을 붙여 쓴 글을 공백으로 이은 것(원래 순서 먼저). 단어 5개 · 붙인 글자 40자까지는 모든 순서, 넘으면 원래 · 거꾸로만 — `matchesGuestName` 과 같은 범위(`GUEST_PERMUTE_MAX_COMPACT_CHARS`). 상한은 열쇠 크기 때문(실측 최대 3,119자 · 평균 60자, 이론상 최대 약 4,900자).
  - `guest_name_search_patterns(text) → text[]` — 검색어 단어마다 `%단어%`(`\ % _` 막음), 붙인 글자 2자 미만이면 빈 배열(예: `J.` 은 이름 단계를 돌지 않는다).
  - `guest_name_search_match(query, name) → boolean` — 검사 · 점검용(검색 함수 A 단계와 같은 조건 = 앱 `matchesGuestName` 과 같은 판정: 열쇠 첫 덩이 `split_part(key,' ',1) like all(조각)` 또는 `key like '%붙인 검색어%'`).
  - 실행 권한: 4개 모두 `public` · `anon` 에서 회수. 조각 · 판정은 service_role 만, 정리 · 열쇠는 authenticated · service_role — BEFORE UPDATE 트리거 때문에 직원이 `status` · `snooze_until` 만 바꿔도 저장 칸이 그 사용자 권한으로 다시 계산된다(05 · PGlite 실제 역할 테스트).
- 칸 `guest_conversations.guest_name_key text generated always as (guest_name_search_key(guest_name)) stored` — 이름이 바뀌면 같이 다시 계산된다. 색인 `guest_conversations_name_key_trgm_idx` — `gin (guest_name_key extensions.gin_trgm_ops)`. 처음 만든 표현식 색인(`guest_conversations_name_search_trgm_idx`)은 drop — 표현식 색인은 짧은 검색어에서 플래너가 줄마다 열쇠를 다시 계산해 느려졌다(`sm` 16.8 → 418.9ms, 칸으로 바꾼 뒤 4.7ms).
- ⚠ **정리 · 열쇠 함수를 바꾸면(또는 Postgres 메이저 판 · glibc/ICU 판을 올리면) 저장 칸을 다시 계산해야 한다** — 한 트랜잭션에서 `set local lock_timeout = '3s'` → `drop column guest_name_key`(색인도 지워짐) → `add column … generated … stored` → 색인 다시 만들기(마이그레이션 머리에 그대로). `update … set guest_name = guest_name` 은 쓰지 않는다(모든 줄 updated_at · 실시간 트리거 202611160001 · 줄 잠금). 앱 `src/lib/guest-search.ts` 와 같이 바꾼다(사례표 `guest-name-cases.ts` 가 양쪽을 같이 검사).
- 잠금 · 시간(9,200줄 PGlite 실측 — 숫자는 예시, 환경마다 다름): 칸 추가는 표를 다시 쓴다(ACCESS EXCLUSIVE, 그 문장만 예 505ms). 파일 전체가 한 트랜잭션이라 이 잠금은 **커밋까지** 쥔 채 — 읽기 · 쓰기가 파일 전체 시간(예 0.6~0.8초)만큼 기다린다. 색인은 그 안에서 50ms(632~728kB). 맨 위 `set lock_timeout = '3s'`(못 얻으면 통째로 되돌려짐 — 대시보드가 한 트랜잭션으로 돌린다는 것은 가정) · 끝에 `reset lock_timeout`(그 세션에서 먼저 손으로 set 한 값도 지움 — 트랜잭션 밖이면 `set local` 은 효과가 없어 쓰지 않음) 다음 `analyze`.
- `guest_conversation_search` 다시 정의 — 같은 이름 · 15개 인자 · 13개 열 · security invoker · service_role 만. 이름 단어는 `p_like` 에서 꺼낸다(없으면 `p_name_fragments`). A 이름(`c.guest_name_key like`, 최신순 `p_limit`) → 다 차면 끝(메시지 내용 안 찾음) → B 남는 칸만 예약번호 · 건물 · 방 · 전화 · 이메일 · 메시지 내용(최근 400 → 전체) → C 열 만들기(A 먼저). `name_hit` = A 에 들었거나 예약 이름(대화 이름과 다를 때만)이 같은 판정에 맞음 — 예약 이름으로만 맞는 대화는 B 에서 나와 이름 히트 뒤에 붙는다(80칸이 차면 빠짐). 예약 이름은 열쇠 전에 글자 거름(붙인 검색어 글자가 모두 있나)을 먼저 본다. 동적 SQL 인자 `$19` 붙인 검색어 like 조각 · `$20` 붙인 검색어 날것.
- 앱은 검색 때 `p_status` 를 늘 `'all'` 로 보낸다(상태 탭 무관, 앱은 상태를 받지도 않는다 — 47 §5-10).
- 순서: **DB 먼저, 그다음 앱 배포**(새 앱은 새 함수의 이름 우선 순서를 기대한다). 멱등(다시 돌려도 오류 없음 — 실측).
- 되돌리기(실측): ① 202611200001 을 다시 돌린다 ② `drop index if exists guest_conversations_name_key_trgm_idx` · `alter table guest_conversations drop column if exists guest_name_key` ③ 함수 4개 drop(**이 순서 · CASCADE 없이** — 정리 함수를 칸보다 먼저 지우면 오류 없이 지워지고 그 뒤 대화 표 쓰기가 모두 실패한다). 칸 drop 은 표를 다시 쓰지 않는다.

## 2026-11-19 손님 메시지 성능 — 인덱스 4개 · 마지막 한 줄 함수 (`202611190001_guest_messages_perf.sql`, 운영 적용 2026-11-19)

기준 문서: `docs/product/47-guest-messaging.md` §5-13. 표 · 칸 · 권한은 바뀌지 않는다(`src/types/database.ts` 그대로).

- `guest_conversations_org_status_last_message_idx` on `guest_conversations (organization_id, status, last_message_at desc nulls last, id)` — 메시지함 창(열린 대화 · 처리 끝)과 실시간 줄 다시 읽기의 처리 끝 경계 한 줄. 앱 순서 `last_message_at desc nulls last, id asc` 와 같다. 예전 `guest_conversations_org_last_message_idx (organization_id, last_message_at desc)` 는 지우지 않았다(NULLS 위치가 달라 이 정렬에는 못 씀).
- jsonb 식 인덱스 — `reservations_org_raw_id_idx` on `reservations (organization_id, (raw_payload ->> 'id'))` · `reservations_org_raw_book_id_idx` (`->> 'bookId'`) · `reservations_org_raw_master_id_idx` (`->> 'masterId'`). 웹훅 대화 seed 의 예약 찾기 · 자동 안내 묶음 예약 찾기.
- 함수 `guest_conversation_last_lines(uuid, uuid[])` 다시 정의 — 서명 · `stable` · `security definer` · `search_path = ''` · service_role 만 실행(public · anon · authenticated 회수)은 같다. `distinct on` 대신 대화마다 `cross join lateral (… order by sent_at desc, id desc limit 1)` — `guest_messages_conversation_sent_idx` 를 거꾸로 훑는다. 같은 입력에 같은 결과(로컬 시험 DB 대화 500개 · 462줄 일치).
- CONCURRENTLY 없이 트랜잭션 안에서(표가 작음). 다시 돌려도 안전(`if not exists` · `create or replace`).
- `set local lock_timeout = '5s'` — 긴 트랜잭션 뒤에 줄 서서 웹훅 쓰기를 막지 않게, 잠금을 5초 안에 못 잡으면 실패(다시 돌리면 됨).

## 2026-11-25 `capability_policies` 타입 보강

- `src/types/database.ts` 에 `capability_policies`(`202609100001` — `capability` text PK · `individual_grant` · `individual_deny` · `platform_bypass` boolean, 모두 not null · 기본값 없음)를 손으로 넣었다. 마이그레이션 표 중 타입에서 빠진 유일한 표였다. 표 · 정책은 그대로.

## 2026-11-26 `auth_attempts` · `take_auth_attempt` — 로그인 · 메일 보내기 시도 제한 (`202611260005_auth_attempt_limits.sql`, **운영 적용 완료 2026-11-26**)

- `public.auth_attempts`: `id` bigint identity PK · `action` text(`sign_in` · `sign_up` · `resend_signup` · `password_reset`) · `key_kind` text
  (`email` · `ip`) · `key_hash` text(sha256 hex 64자 — 이메일(소문자) · IP 원문은 두지 않음) · `attempted_at` timestamptz 기본 `now()`.
  색인 `(action, key_kind, key_hash, attempted_at desc)` · `(attempted_at)`. 조직 범위가 아닌 전역 표(로그인 전이라 조직이 없다).
- `public.take_auth_attempt(p_action, p_email_hash, p_ip_hash, p_window_seconds, p_email_limit, p_ip_limit) → boolean`: 창 안 횟수가 한도 이상이면
  false(남기지 않음), 아니면 키마다 한 줄 남기고 true. null 해시는 세지 않는다. 한도 값은 앱(`AUTH_ATTEMPT_LIMITS`, `src/lib/auth-attempt-limit.ts`)이 넘긴다.
- 정리: pg_cron `auth-attempts-cleanup`(매시 23분)이 하루 지난 줄을 지운다.
- 권한 · 이유: `05-rls-permissions.md` 「로그인 · 메일 보내기 시도 제한」. 타입: `src/types/database.ts` 에 표 · 함수 추가.
- 배포 순서: 마이그레이션 먼저. 코드만 먼저 나가면 함수가 없어 오류 → fail open(제한 없이 지금처럼 동작, 로그만 남음).

## 2026-12-24 `auth_attempts.action` 에 `app_google_login` (`202702090201_app_google_login_limit.sql`, 운영 적용 2026-12-24)

- 직원 앱 Google 로그인(`POST /api/app/v1/auth/google`)의 IP 한도용 종류. `key_kind` 는 `ip` 줄만 생긴다(IP 당 10분 30번). 표 · 함수 · 권한 · 타입(`src/types/database.ts`)은 그대로 — check 제약만 바뀐다.
- 제약은 **지금 들어 있는 종류 + 기본 8개 + 새 종류**로 다시 만든다(다른 마이그레이션이 더한 `webhook_test` 등을 지우지 않음 · 다시 돌려도 같음). 지금 종류: `sign_in` · `sign_up` · `resend_signup` · `password_reset` · `invite` · `recruit` · `client_error` · `lock_notice` · `app_google_login`(+ 적용된 DB 에는 `webhook_test`).
- 배포 순서: 마이그레이션 먼저. 코드만 먼저 나가면 제약에 걸려 함수가 오류 → fail open(로그인은 되고 한도만 없음). 웹훅 마이그레이션(`202702060101`)은 이 파일보다 먼저 — 뒤집히면 줄이 있을 때 웹훅이 실패한다. 절차: `07-environment-setup.md` 「직원 앱 Google 로그인」.

## 2026-12-02 `auth_attempts` 넓히기 · `auth_account_locks` — 로그인 계정 잠금 · 보안 문자 · 공개 입구 제한 (`202612020005_auth_attempts_lockout.sql`, 운영 적용 2026-12-02)

- `public.auth_attempts`: `action` 에 `invite` · `recruit` · `client_error` · `lock_notice`(잠금 안내 메일, 이메일당 하루 한 번) 추가, `key_kind` 에 `user` 추가(제약을 지우고 다시). 새 칸 `succeeded` boolean —
  `sign_in` 이메일 줄만(먼저 false, 성공하면 true). 해시는 이제 sha256 이 아니라 HMAC-SHA256(서버 비밀값) 64자.
- `public.auth_account_locks`: `id` bigint identity PK · `email_hash` text(64자) · `user_id` uuid → `auth.users` on delete set null(잠글 때 그 이메일의 계정 id — 없는 주소면 비움, 풀 때도 채움 · `(user_id) where unlocked_at is null` 색인) ·
  `reason` text(`too_many_failures`) · `locked_at` timestamptz 기본 `now()` · `unlocked_at` · `unlocked_by` uuid → `auth.users` · `unlock_method` text
  (`password_reset` · `admin`), 조건 `unlocked_at` 과 `unlock_method` 는 같이 비거나 같이 참. 풀리지 않은 잠금은 이메일당 하나(부분 유일 색인). 전역 표(조직 없음).
  풀리지 않은 잠금은 지우지 않는다. 풀린 줄은 이틀 뒤 크론이 지운다(아래).
- 함수(모두 SECURITY DEFINER · `search_path=''` · service_role 만): `auth_login_failure_count(email_hash, window) → integer` ·
  `take_rate_limit(action, key_kind, key_hash, ip_hash, window, key_limit, ip_limit, record=true) → integer`(0 = 통과, 그 밖 = 기다릴 초) ·
  `auth_login_begin(...) → (status, retry_after_seconds, attempt_id, locked_now)` · `auth_login_finish(attempt_id, outcome, ...) → (locked_now, failures, locked)`
  (`locked` = 지금 풀리지 않은 잠금이 있다 — 성공인데 잠겨 있으면 그 줄을 지우고 true).
  `auth_login_begin` · `auth_login_finish` 는 끝 인자 `p_email`(소문자 이메일, 저장 안 함)로 `auth_lock_user_id(p_email) → uuid` 를 불러 잠금 줄 `user_id` 를 채운다.
  한도 숫자는 앱(`LOGIN_RULES` · `RATE_LIMITS`, `src/lib/auth-attempt-limit.ts`)이 넘긴다.
- Access Token 훅 `auth_lock_access_token_hook(event jsonb) → jsonb`(SECURITY DEFINER 없음 · `supabase_auth_admin` 만 실행): 안 풀린 잠금이 있는 `user_id`
  면 403 `account_locked`. `supabase_auth_admin` 에 `user_id` · `unlocked_at` 칸 select + 정책 `auth_account_locks_auth_admin_read`. 대시보드에서 켜야 동작.
- 정리: 기존 크론 `auth-attempts-cleanup` 이 하루 지난 `auth_attempts` 줄을 지운다(잠금 창 24시간과 같다 — `LOGIN_RULES.lockWindowSeconds` 를 늘리면 크론도).
  새 크론 `auth-account-locks-cleanup`(매일 `41 3 * * *` UTC)이 `unlocked_at < now() - interval '2 days'` 인 잠금 줄을 지운다(202611260005 와 같은 모양).
- 권한 · 흐름: `05-rls-permissions.md` 「로그인 계정 잠금 · 보안 문자 · 공개 입구 IP 제한(2026-12-02)」. 타입: `src/types/database.ts`.
- 배포 순서: 마이그레이션 먼저. `take_auth_attempt` 는 남겨 둠.

## 2026-11-30 손님 답장 사진 — `guest_message_outbox` 사진 칸 · 넣기 함수 `p_photos` (`202611300001_guest_message_reply_photos.sql`, **로컬만 — 운영 적용 전**)

기준 문서: `docs/product/47-guest-messaging.md` §4-1 「사진 답장」.

- `guest_message_outbox.attachments` jsonb not null default `'[]'` — 사진 줄이면 사진 하나 `[{ path, mime, bytes, name }]`(**base64 없음** — 보낼 때 저장소에서 읽는다). 조건: 배열 · 5개까지.
- `guest_message_outbox.reply_group_id` uuid(null = 예전 · 글만 답장) — 같은 답장의 글 줄 · 사진 줄 묶음, 첫 줄 id. 부분 색인 `guest_message_outbox_reply_group_idx`.
- `guest_message_outbox.group_index` smallint not null default 0(0 = 글, 1~5 = 사진 차례, 조건 0..5).
- 글 칸 조건 `guest_message_outbox_body_check` 를 `length(btrim(body)) > 0 or jsonb_array_length(attachments) > 0` 로 바꿈(사진 줄은 빈 글).
- 대기 메시지 줄(`guest_messages`)의 사진: `attachments` 에 `{ kind: "outgoing_photo", path, mime, bytes, name }`(칸 추가 없음). 받은 사진 사본(`media_*`)과 다른 모양.
- `guest_message_enqueue_reply(…, p_body_lang, p_photos jsonb default '[]')` — 예전 10인자 판은 지우고 11인자 하나. 처음에 대화가 `p_organization_id` 것인지 본다(아니면 22023).
  **DB 는 경로 머리(`<조직>/<대화>/out/`) · `..` · jpeg/png · 5장 · 빈 답장만 본다(22023) — 경로 전체 모양(올림 uuid · `<n>.jpg|png`) · 저장소에 있음 · 3MB · 앞 바이트는 앱(`parseReplyPhotoPath` · `verifyReplyPhotoObjects`)이 본다.**
  글 줄(있으면, `created_at` = `p_now`) → 사진 줄 차례로, 사진 줄 `created_at` = `p_now` + n ms, 키 `<키>:p<n>`. 넣다가 고유 키가 부딪쳤는데 받은 키 줄이 없으면(사진 줄 키만) 23505 로 다시 던진다. 같은 키 다시 → 글 + 사진 경로 목록이 같아야 `same_body`. `security definer` · `search_path = ''` · 실행은 service_role 만.
- `guest_message_claim_outbox(p_organization_id, p_ids uuid[], p_now)` returns setof `guest_message_outbox` — 발송 작업의 잡기(예전 앱의 조건부 update 대신). `queued` → `sending` + `claimed_at`, 단 답장 줄은 같은 대화에 먼저 만든(`(created_at, id)`) 끝나지 않은 답장 줄 — `sending`, 또는 이번에 같이 잡지 않는 `queued`(시도 시각 전 · 목록 밖) — 이 있으면 잡지 않는다(자동 안내 줄은 무관). 조직마다 `pg_advisory_xact_lock` 로 잡기를 한 줄로. `security definer` · `search_path = ''` · 실행은 service_role 만.
- 배포 순서: **마이그레이션 먼저, 그다음 앱.** 앱만 먼저 나가면 `p_photos` 인자 · 새 칸이 없어 답장 넣기 · 받기 웹훅의 되돌아옴 읽기(`attachments, group_index, claimed_at`) · 발송 잡기가 모두 실패한다. 되돌리기는 앱보다 먼저 queued 사진 줄을 `cancelled` 로(47 「운영 반영」).
- **GIF (2026-11-30, `202611300002_guest_message_reply_photo_gif.sql`, 운영 적용 전)**: `guest_message_enqueue_reply` 를 같은 11인자로 create or replace(drop 없음 · 권한 다시 service_role 만). 대화 줄의 `channel` 을 함께 읽어 **'airbnb' 이면 jpeg · png · gif, 아니면 jpeg · png** 만 받고(`p_provider` 는 늘 'beds24' 라 채널은 대화에서), 경로 끝이 형식과 맞아야 한다(`.jpg` · `.png` · `.gif`, 아니면 22023 `bad photo`). `guest_message_outbox.attachments` 설명에 `.gif`(Airbnb 만). 표 · 조건 · 색인 · `guest_message_claim_outbox` 는 그대로, 버킷은 이미 gif 를 받는다. 앱 규칙은 `replyPhotoMimesFor(channel)`(`src/lib/guest-messages/reply-photos.ts`) 하나. 적용 순서는 어느 쪽이 먼저여도 깨지지 않는다(앱만 먼저면 Airbnb GIF 답장만 넣기 실패). 되돌리기 = `202611300001` 의 함수 정의를 다시 돌림(queued GIF 줄은 먼저 cancelled). 시험: `src/lib/__tests__/guest-message-reply-photo-gif-sql.test.ts`(PGlite — Airbnb GIF 넣기 · Booking GIF 거절 · 확장자 다름 · webp 거절 · 권한 · 설명).
- 시험: `src/lib/__tests__/guest-message-reply-photos-sql.test.ts`(PGlite 로 두 번 적용 · 권한 · 줄 모양 · 거절 · 조직 확인 · 글 줄 시각 · 키 부딪침 · 잡기 — 앞 줄 sending / 미뤄진 queued 면 안 잡음 · 같이 받으면 잡음 · 끝난 줄은 안 막음 · 다른 대화 · 자동 안내 · 다른 조직). PGlite 는 저장소 의존성이 아니라 `FOLDY_PGLITE_DIR` 이 있을 때만 DB 칸을 돈다 — 보통 `npm test` 에서는 파일 내용 확인만(DB 칸은 건너뜀). 진짜 동시 두 번 누름은 한 연결 PGlite 로 재현할 수 없어, 부딪침은 키를 미리 넣어 흉내 낸다. 타입: `src/types/database.ts`.


## 2026-12-02 제안함 직접 쓰기 회수 · 수정 잠금(2026-12-02) (`202612020006_staff_suggestions_lock_and_revoke.sql`, **운영 적용 완료 2026-12-02 · 함수 13인자 · anon 권한 없음 · authenticated SELECT 만 확인**)

- 표 모양은 그대로. `update_staff_suggestion` 을 12개 → **13개 인자**(`p_author uuid` 를 셋째로)로 다시 만든다(예전 함수 drop). UPDATE 에
  `created_by_user_id = p_author and status = 'submitted'` 조건, 고친 줄이 없으면 `suggestion_locked`(P0001). `security definer` ·
  `search_path = public` · 실행은 service_role 만. 타입: `src/types/database.ts`(`p_author`).
- 권한: `staff_suggestions` · `staff_suggestion_references` · `staff_suggestion_comments` · `staff_suggestion_events` — anon 모든 권한 회수,
  authenticated 는 insert · update · delete · truncate · references · trigger 회수하고 **select 만**. 쓰기는 서버 액션의 service role 만.
- 배포 순서: **앱 배포 직전에 적용.** 새 앱이 먼저 나가면 13인자 함수가 없어 수정 저장이 `save_failed`, 마이그레이션이 먼저면 옛 앱의 수정 저장이 「저장 실패」 — 두 경우 모두 데이터는 바뀌지 않는다. 그래서 마이그레이션 적용 직후 바로 앱 배포. 자세한 것은 `05-rls-permissions.md` 같은 이름 절.

## 2026-12-02 `organization_settings` — 회사마다 한 줄인 플랫폼 설정 + 한도 두 겹 함수 (`202612020007_organization_settings.sql` · `202612020008_org_usage_caps.sql`, **운영 적용 완료 2026-12-02**, PMS 0-A-1 ③④⑤)

- 표 `organization_settings`(PK `organization_id` → `organizations` on delete cascade). 비밀 아닌 값만(Slack 주소 같은 비밀은 0-A-2).
  | 칸 | 기본 | 뜻 |
  | --- | --- | --- |
  | `guest_ai_monthly_cap_micro_usd` bigint null | null | 이 회사 AI 답장 도우미 한 달 상한. null = 플랫폼 기본(env `GUEST_AI_MONTHLY_CAP_USD`). 플랫폼 상한을 넘을 수 없다 |
  | `translation_monthly_char_cap` int null | null | 이 회사 번역 한 달 글자 상한. null = **새 회사 몫 100,000**(`DEFAULT_ORG_TRANSLATION_MONTHLY_CHARS`, 2026-12-07 — 예전엔 450,000 = 플랫폼 전체). 2026-12-07 이전에 있던 회사는 `202612070005`(운영 미적용)가 450,000 을 적어 예전 그대로 |
  | `recruit_ingest_enabled` bool | false | 채용 지원서를 이 회사로 받는다(정확히 한 회사만 켤 것) |
  | `recruit_firestore_project_id` text null | null | (2026-12-03 `202612030101`) 이 회사 지원서를 읽어 올 Firebase 프로젝트 id. 없으면 받지 않음. `recruit_ingest_enabled = true` 면 꼭 있어야 함(제약) |
  | `recruit_site_url` text null (https, ≤ 300자) | null | (2026-12-03) 채용 콘솔 「채용 사이트」 링크. 없으면 「연결 안 됨」 |
  | `guest_messages_send_enabled` bool | **false** | 손님 메시지 실제 발송 = env `GUEST_MESSAGES_SEND_ENABLED=1` **AND** 이 칸 |
  | `beds24_webhook_capture_messages` bool | **false** | 웹훅 메시지 원문 기록 = env `BEDS24_WEBHOOK_CAPTURE_MESSAGES=1` **AND** 이 칸 |
  | `checkin_kiosk_require_mrz` bool | **true** | 태블릿 여권 찾기 띠 필수 = env 필수(`≠ false`) **OR** 이 칸 |
  | `ai_business_description` text null (≤ 500자) | null | AI 지시문의 「어떤 숙소인가」 한 구절(데이터 — 앱이 한 줄 · 200자로 다듬어 넣음) |
- 칸 기본 = **새 회사 기본값**(발송 · 원문 기록 꺼짐, MRZ 필수). 마이그레이션은 이미 있는 회사 모두를 「env 를 따른다」 값(발송 true · 원문 기록 true · MRZ false) + 지금 AI 지시문 구절(`ai_business_description` = 'a small group of short-stay accommodation buildings in Tokyo')로 백필 — env 와 AND/OR 로 합쳐지고 지시문도 같아 적용 전후 동작이 같다(운영 조직 id 를 마이그레이션에 넣지 않음).
- **새 회사 설정 줄은 자동으로 만들지 않고, 줄 없음 = 새 회사 기본값.** **새 회사는 Beds24 연결 뒤 원문 기록 · 보내기를 직접 켬.**
- 앱 읽기: `src/lib/org-settings.ts`(server-only) · 순수 판정 `src/lib/org-settings-model.ts`. **행이 없으면 새 회사 기본값**, **표가 아직 없으면(42P01 · PGRST205) 「env 를 따른다」**(코드가 마이그레이션보다 먼저 나가도 운영 회사가 멈추지 않게), **그 밖의 읽기 오류는 닫힌 쪽**(새 회사 기본값). 태블릿 앱은 `apps/checkin/src/lib/kiosk/org-settings.ts`(같은 규칙, MRZ 칸만).
- 함수(0008, 모두 `set search_path = ''`, 실행은 service_role 만):
  - `guest_reply_assist_cost_since_org(org, since)` — 그 회사 AI 비용 합(초안 줄 + 후보 실행 + **2026-12-16 E2 부터 참고 자료 읽기 `ai_runs` kind `kb_extract`**(시험 실행 제외) — `202701050101`). 플랫폼 합 `guest_reply_assist_cost_since(since)` 도 같음.
  - `guest_reply_assist_reserve_v2(org, conv, user, draft, message, since, org_cap, platform_cap, reserve)` · `guest_reply_candidate_run_start_v2(org, user, since, org_cap, platform_cap, reserve)` — 회사 합 · 플랫폼 합 **둘 다** 검사. 잠금은 기존 전체 잠금(`hashtext('guest_reply_assist_cap')`) 하나만(회사별 잠금 없음 — v1 과 같은 줄, 교착 없음). 회사 한도는 플랫폼 한도보다 클 수 없다(앱이 작은 쪽으로 자름). v2 가 없으면(PGRST202 · 42883) 앱이 v1 + 플랫폼 한도로 돌아간다.
  - `translation_usage_since_org(org, since)` — 그 회사 번역 글자 합.
  - 옛 함수(v1 · `translation_usage_since`)는 남긴다 — 코드만 되돌려도 돈다.
- 「이번 달」 = 도쿄 달(`tokyoMonthBounds`) — AI 한도 · 번역 장부(플랫폼 합 · 회사 합) 모두.
- 되돌리기 SQL 은 두 파일 머리에 있다 — 순서 **코드 먼저 → 0008 → 0007**. 타입: `src/types/database.ts`(FK `organization_settings_organization_id_fkey` 포함).

## 2026-12-03 채용 점검 수정 (`202612030101_recruit_hardening.sql`, **운영 적용 · 확인 2026-12-03**)

- `organization_settings` 새 칸 `recruit_firestore_project_id` · `recruit_site_url` + 제약 3개(프로젝트 id 형식 · 사이트 주소 https 형식 ·
  `organization_settings_recruit_ingest_needs_project` = 켰으면 프로젝트 id 필수). 앱은 이 두 칸을 `SETTINGS_COLUMNS` 에 넣지 않고 따로 읽는다
  (마이그레이션 전 운영에서 설정 읽기 전체가 깨지지 않게). 판정 `pickRecruitTarget` · `safeRecruitSiteUrl`(`src/lib/org-settings-model.ts`).
- `job_applications` 제약 `job_applications_raw_payload_size`(원문 ≤ 64KB, `not valid` — 기존 줄 검사 안 함).
- `supabase_realtime` publication 의 `job_applications` 칸 목록을 `id · organization_id · status · updated_at` 로(PG15+).
- 제약 `organization_settings_recruit_ingest_needs_project` 는 **`not valid`**(이미 켠 회사가 있어도 적용 실패 없음) — 운영자 SQL 로 프로젝트 id 를 넣고
  사전 확인 0건이면 `validate constraint` 를 돌린다(문서 30 배포 순서).
- 원문 크기는 앱이 DB 와 같은 방식으로 잰다(`jsonbTextBytes` = `octet_length(raw_payload::text)`, `src/lib/recruit/payload.ts`).
- 함수 `public.recruit_save_review_note(p_organization_id uuid, p_id uuid, p_note text, p_expected text) returns text` — `security invoker`,
  `search_path = ''`, **service_role 만 실행**(public · anon · authenticated 회수). 메모가 `p_expected` 와 같을 때(`is not distinct from`)만 바꾸고
  `'ok'` · `'stale'` · `'not_found'` 를 돌려준다. 비교를 요청 본문 안에서 해 긴 메모가 주소(URL)에 실리지 않는다. 다듬기는 앱(`normalizeReviewNote`).
- 표 권한 · 칸 권한(`authenticated` 는 `job_applications` 의 `id · organization_id · status · updated_at` select 만)은
  `05-rls-permissions.md` 「채용 점검 수정(2026-12-03)」.
- 코드 기본값(사이트 주소 · `haru-recruit` 프로젝트) · env 대체(`RECRUIT_ORGANIZATION_ID` → 유일한 조직)는 없어졌다. 도메인 규칙 · 배포 순서 ·
  운영자 SQL: `docs/product/30-recruit-workflow.md` 「2026-12-03 채용 점검 수정」.

## 2026-12-03 직원 서류 점검 수정 (`202612030102_staff_documents_hardening.sql`, **운영 적용 완료(2026-12-03)**)

`docs/product/41` 「점검 수정(2026-12-03)」. 순서: 마이그레이션 → 앱.

- `staff_document_print_logs.action text not null default 'print'` + check `('view','print')` — `view` = 인쇄 화면을 서버가 그릴 때(열람), `print` = 인쇄 직전. 기존 줄은 `print`.
- 함수 `record_staff_id_ocr_read(p_organization_id, p_user_id, p_document_id, p_consent_version, p_locale, p_since, p_user_limit, p_org_limit) → boolean`
  — 조직 단위 `pg_advisory_xact_lock` 안에서 `staff_id_ocr_reads` 를 조직 단위 · (그 조직 안) 사람 단위로 세고 한도 안이면 한 줄 넣고 true(넘으면 넣지 않고 false).
  security invoker · `search_path=''` · service_role 만 실행. `readIdCard` 가 도쿄 오늘 0시(`tokyoDayStart`)를 `p_since` 로 넘긴다.
- 버킷 `staff-documents`: `file_size_limit` 8MB → **4MB(4194304)**, `allowed_mime_types` = `image/jpeg` 만.
- 표 권한 · 정책 변화는 `05-rls-permissions.md` 「직원 서류 점검 수정(2026-12-03)」.

## 2026-12-02 공용 연동 표 — `organization_integrations` · `organization_secret_refs` · `organization_slack_targets` (`202612020009_organization_integrations.sql`, **운영 적용 전**, PMS (a) — 0-A-2 Slack · 0-C-1 Beds24 의 바탕)

- 앱 코드: Slack 은 0-A-2(아래, 0011 과 같이 적용해야 함) · Beds24 는 0-C-1. 0009 만 적용하면 동작 변화 없음. 값 규칙 상수는 `src/lib/org-integration-rules.ts`(SQL check 와 글자까지 같게 — 시험 `src/lib/__tests__/organization-integrations-sql.test.ts`).
- 표 `organization_integrations`(PK `id` uuid · `organization_id` → `organizations` on delete cascade) — 회사 · 공급자 · 용도마다 연결 한 줄. **비밀 없음.**
  | 칸 | 규칙 |
  | --- | --- |
  | `provider` | `slack` · `beds24` · `pricelabs` |
  | `purpose` | slack `workspace` · beds24 `reservations` \| `guest_messages` · pricelabs `pricing` (공급자 × 용도 check) |
  | `method` | slack `oauth` \| `webhook` · beds24 `invite_code` \| `partner` · pricelabs `api_key` (공급자 × 방식 check) |
  | `status` | `connected`(기본) · `needs_reconnect` · `error` · `disconnected` |
  | `display_label` (≤ 120) · `external_account_id` (≤ 200) | 표시 이름 · 상대 쪽 계정 id |
  | `scopes text[]` 기본 `{}` · `metadata jsonb` 기본 `{}`(객체만) | metadata 에 **비밀 금지**(토큰 · 웹훅 주소 · 비밀번호) |
  | `last_success_at` · `last_error_at` · `last_error_code` | 오류 코드는 짧은 코드만 `^[A-Za-z0-9_.:-]{1,64}$`(원문 · 응답 본문 금지) |
  | `created_by` → `auth.users` on delete set null · `created_at` · `updated_at`(트리거 `set_updated_at`) | |
  - 부분 유니크 `organization_integrations_active_uidx (organization_id, provider, purpose) where status <> 'disconnected'` — 살아 있는 연결은 하나, 끊긴 줄은 기록으로 여러 개. 일반 색인 `organization_integrations_organization_id_idx (organization_id)` 따로(RLS 조회 · 조직 삭제 cascade 용 — 부분 색인은 `status <> 'disconnected'` 조건이 붙은 조회에만 쓰임).
- 표 `organization_secret_refs`(PK `(organization_id, purpose)` · org cascade) — 회사 비밀의 **Vault 참조만**. `vault_secret_id uuid not null` · `last4 text null (≤ 4)` · `updated_by` → `auth.users` set null · `updated_at`.
  - `purpose` = `<공급자>.<이름>[.<이름>…]`, 소문자 · 숫자 · `_`, ≤ 100자 — 정규식 `^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$` (예: `beds24.refresh_token` · `beds24.webhook_secret` · `slack.bot_token` · `slack.webhook.daily_report`). 대문자 · 빈칸 · 빈 값 · `-` · 빈 마디는 거절.
  - Vault 이름 = `org:<조직 id>:<purpose>`(비밀값 없음), 설명 = `Foldy organization secret: <purpose>`.
- 표 `organization_slack_targets`(PK `(organization_id, target)` · org cascade) — Slack 알림 자리마다 채널 · 상태.
  - `target` 정규식 `^(daily_report|ops_alert|automation\.[a-z0-9_]{1,40})$`. 자동화는 `automation_destinations.channel_key` 단위 — `target = 'automation.' || lower(channel_key)`(channel_key check `^[A-Z0-9_]{1,40}$` 와 같은 40자 한도, 앱 `automationSlackTarget()`).
  - `channel_id`(null 가능 — 웹훅 방식은 채널이 주소에 묶여 있음, 값은 `^[A-Z0-9]{1,32}$`) · `channel_name`(≤ 100) · `is_private` 기본 false · `enabled` 기본 true.
  - `status`: `unchecked`(기본) · `ok` · `not_in_channel` · `channel_not_found` · `archived` · `error`. `last_success_at` · `last_error_at` · `last_error_code`(위와 같은 짧은 코드) · `updated_by` → `auth.users` · `updated_at`(트리거).
- 함수(모두 `security definer` · `set search_path = ''` · 실행은 service_role 만):
  - `write_org_secret(p_organization_id uuid, p_purpose text, p_secret text, p_last4 text, p_actor uuid) returns uuid` — 참조가 있으면 `vault.update_secret`, 없으면(같은 이름 고아 Vault 줄이 있으면 그 줄을 이어 쓰고) `vault.create_secret` + 참조 upsert. **Vault id 만 돌려줌(비밀값 안 돌려줌).** 검사: 없는 조직 `invalid_organization` · 이름 규칙 `invalid_purpose` · 빈 비밀(null · 공백만) `empty_secret` · last4 5자 이상 `invalid_last4`. 동시 쓰기: `(회사, 이름)` 마다 `pg_advisory_xact_lock` — 처음 쓰기엔 잠글 참조 줄이 없으므로 줄 잠금 대신 advisory 잠금, Vault 이름 유일이 두 번째 안전망.
  - `read_org_secret(p_organization_id uuid, p_purpose text) returns text` — `vault.decrypted_secrets` 평문, 없으면 null.
  - `delete_org_secret(p_organization_id uuid, p_purpose text) returns boolean` — 같은 잠금 뒤 참조 줄을 지운다(→ 트리거가 그 Vault 줄을 지움) + 참조 없이 남은 같은 이름 고아 Vault 줄도 지움. 지운 것이 있으면 true.
  - 트리거 `organization_secret_refs_delete_vault`(AFTER DELETE, 줄마다) — 지워진 참조의 Vault 줄을 지운다. 직접 delete · `delete_org_secret` · 조직 삭제 cascade 모두 탄다. update(덮어쓰기)는 타지 않음. 함수는 security definer · `search_path=''` · 실행 회수(grant 없음). **매일 정리 작업 없음.**
- `organization_settings.guest_messages_fallback_to_primary boolean not null default false` — Beds24 손님 메시지 전용 연결(`guest_messages`)이 없을 때 예약용 연결(`reservations`)로 대신 읽고 보낼지. 이미 있는 줄도 false.
- 되돌리기 SQL 은 파일 머리에 있다 — 순서 **코드 먼저 → 0009**(참조 줄을 먼저 지워 트리거가 Vault 줄을 지우게 한 뒤 트리거 · 함수 · 표 drop). 타입: `src/types/database.ts`(세 표 · 새 칸 · 함수 3개).
- 권한 키 시드 `202612020010_integration_capabilities.sql`(**운영 적용 전**, 표 · 칸 변화 없음 — `capability_policies` 2줄 · `capability_roles` 4줄): `integrations.read` · `integrations.manage` = 대표 · 전무 기본 + 개인 부여, 개발자 통과(2026-12-02 사용자 결정). 0009 의 select 정책이 이 키를 본다. 자세히는 `05-rls-permissions.md` 「공용 연동 표」.
- **0-A-2 Slack `202612020011_slack_integration.sql`**(**운영 적용 전**, 표 · 칸 · 함수 변화 없음 — 타입 그대로): 부분 유니크 인덱스 `organization_integrations_slack_team_uidx` — `(external_account_id)` where `provider='slack' and purpose='workspace' and status<>'disconnected' and external_account_id is not null`. 한 Slack 팀(`T…`)은 살아 있는 연결 한 회사에만. 적용 전 중복 확인 SQL · 되돌리기(`drop index`)는 파일 머리.
  - 이 표들을 쓰는 앱(0-A-2): OAuth 봇 연결 = `provider='slack' · purpose='workspace' · method='oauth'` · `external_account_id` = 팀 id · `scopes` · 토큰은 비밀 `slack.bot_token`. 웹훅만 쓰는 회사 = `method='webhook'`(팀 없음) + 비밀 `slack.webhook.<target>`. 자리 채널 = `organization_slack_targets`(봇 방식만 `channel_id`), 보내기 결과로 `status` · `last_success_at` · `last_error_*` 를 고친다. 받는 곳 순서 · 호출부는 `docs/engineering/17-appendix/17a-0ABE.md` 「(나) (b)」.

## 2026-12-02 Beds24 회사별 연결 — `202612020012_beds24_integration.sql` (**운영 적용 전**, PMS 0-C-1)

설계 · 흐름: `docs/engineering/17-appendix/17b-0C.md` 「0-C-1 구현(202612020012)」. 지금 env 토큰 동기화 · 웹훅 · 크론은 이 칸들을 쓰지 않는다(0-C-2).

- `organization_integrations` Beds24 줄 쓰임: purpose `reservations`(먼저) · `guest_messages`, method `invite_code`, `external_account_id` = Beds24 `ownerId`(문자열),
  `metadata` = `{ property_ids: string[], visible_property_count, total_property_count|null, room_count, only_property_id|null, partial_view, partial_view_acknowledged?, truncated?, last_reconnected_at?, last_reconnected_by?, refresh_rejected_unknown_streak? }` — `refresh_rejected_unknown_streak` = 판단 안 되는 refresh 거절 연속 횟수(성공 시 0, 3번째에 운영 경보 한 번). 갱신 쓰기는 `status` · `last_reconnected_at` · 이 칸을 조건으로 건 조건부 update(17b-0C)
  (`truncated: true` = 숙소 목록이 쪽 상한 20쪽에 걸림 — 센 수로 일부 여부를 정하지 않음 · `last_reconnected_*` = 다시 연결한 사람 · 시각, 표에 `updated_by` 칸이 없어서 여기).
  `status` 쓰임: 연결 · 다시 연결 = `connected` · 갱신 토큰이 분명히 무효 = `needs_reconnect`(`refresh_token_invalid` · `missing_refresh_token`) · 비밀 저장과 되돌리기 둘 다 실패 = `error`(`secret_write_failed`).
  refresh token 은 `organization_secret_refs` purpose `beds24.reservations.refresh_token` · `beds24.guest_messages.refresh_token`(웹훅 비밀 이름 `beds24.webhook_secret` 은 0-C-2).
- 색인 `organization_integrations_external_account_idx (provider, external_account_id) where status <> 'disconnected' and external_account_id is not null` ·
  유니크 색인 `organization_integrations_id_org_uidx (id, organization_id)`(연결별 표가 회사까지 묶어 참조).
- 트리거 `organization_integrations_beds24_account_guard`(BEFORE INSERT · UPDATE OF provider · status · external_account_id · organization_id, security definer · `search_path=''`) —
  같은 Beds24 계정을 다른 회사가 살아 있는 연결로 가지면 `external_account_in_other_org` 오류. 계정 단위 `pg_advisory_xact_lock` 으로 동시 저장도 줄 세움.
- `beds24_credit_usage.credential_key` check(한 번에 거는 `add constraint` — 운영 적용 전 `select distinct credential_key from public.beds24_credit_usage;` 가 `'main'` 한 줄인지 확인): `'main'` 또는 `^integration:<uuid 소문자>$`(FK 없음 — 실패한 연결 시도 · 지운 연결 기록 유지) + 부분 색인 `beds24_credit_usage_integration_key_idx (credential_key, called_at desc) where credential_key <> 'main'`.
- `beds24_sync_locks.integration_id uuid null` → `organization_integrations(id)` on delete cascade · check `integration_id is null or right(name, 37) = ':' || integration_id` · 부분 색인. null = 지금 env 잠금.
- 표 `beds24_integration_sync_state` — PK `integration_id` · `organization_id` · `bookings_modified_cursor` · `last_full_sweep_at` · `messages_cursor` · `reviews_cursor`(timestamptz null) · `updated_at`(트리거).
  복합 FK `(integration_id, organization_id)` → `organization_integrations(id, organization_id)` on delete cascade. RLS 켬 · 정책 없음 · service_role 만. 0-C-1 은 표만(읽고 쓰기 0-C-2).
- 되돌리기 SQL 은 파일 머리(코드 먼저). 타입: `src/types/database.ts`(`beds24_sync_locks.integration_id` · `beds24_integration_sync_state`).
- **0-C-2b-1 (2026-12-03, 마이그레이션 `202612030301`, 운영 미적용 · 표 · 칸 변화 없음):** 함수 3개 — `beds24_try_integration_lock(p_integration_id uuid, p_name text, p_locked_by text, p_ttl_ms integer, p_lock_id text) returns boolean`(회사 인자 없음 — 연결 id 로만)(줄 이름 `<이름>:<연결 id>` + `integration_id`) · `beds24_record_account_credit_for(이름, 연결 id, 만료, 출처, metadata)`(옛 3인자 `beds24_record_account_credit` 는 `('account_credit', null)` 로 위임 — env 동작 같음) · `beds24_adopt_env_state(회사, 연결) returns jsonb {cursorCopied, locksCopied}`(env 커서 · `api_cooldown` · `account_credit` 줄을 연결 이름으로 **복사**, `organization_settings.guest_messages_fallback_to_primary = true` — 처음 옮길 때 · 설정 줄이 없을 때만, 다시 불러도 사람이 끈 값을 덮지 않음). 연결 줄 `metadata.imported_from_env = true` = env 토큰을 옮겨 만든 줄(`POST /api/beds24/adopt-env`). 커서는 연결 범위 안에서 `beds24_integration_sync_state.bookings_modified_cursor` · `last_full_sweep_at` 을 쓴다. 문서 17b 「0-C-2b-1 구현」.
- **0-C-2b-2 (2026-12-03, 표 · 칸 · 마이그레이션 변화 없음):** `organization_integrations.metadata` 에 Beds24 연결 키 두 개 — `missing_property_ids`(연결 때 본 숙소 중 지금 토큰이 못 보는 숙소 id 목록, 없으면 키 없음) · `property_ids_checked_at`(못 보는 숙소 목록이 바뀐 때의 확인 시각 — 보정 크론(6시간)마다 다시 보지만 바뀔 때만 씀). 연결 때 목록 `property_ids` 는 그대로. 잠금 이름 `beds24_reconnect:<연결 id>`(`beds24_sync_locks`, 다시 연결 260초 — 검토 뒤 늘림) · `beds24_refresh:<연결 id>`(프로세스 사이 refresh 하나만, 30초 — 검토 뒤 수정 F). 연결이 없는(`no_connection`) 회사의 대기 가격 작업은 `beds24_price_jobs.status='failed'` · `error='no_connection'` 으로 내린다(수정 A). 크레딧 사용 화면은 연결 열쇠 `integration:<id>` · 계정 크레딧 줄 `account_credit:<id>` 로 읽고, `'main'` · `account_credit` 은 연결 줄 없는 기본 회사(env)만. 보정 실행 기록(`beds24_webhook_events`)에 건너뛴 대상 `target_skipped`(이유 `time_budget` · `cooldown`).
- **0-C-2b-2 마지막 수정 (2026-12-03, 마이그레이션 `202612030402` 운영 미적용 — 표 · 칸 변화 없음):** `beds24_tick_if_needed()` 만 바꿈 — 가격 작업은 돌 수 있는 회사(살아 있는 Beds24 예약 연결이 `connected` · `error`, 또는 살아 있는 연결 없음)의 것만 세고, 쿨다운은 연결별 `beds24_sync_locks.name = 'api_cooldown:<연결 id>'`(연결 없으면 `api_cooldown`), 미룬 재조회(attempts < 5)는 쿨다운이어도 부름. 「다시 연결 필요」로 7일 넘게 기다린 가격 작업은 `status='failed'` · `error='stale:<이유>'`. 예약 백필 건너뜀 이름 `reservations:partial-time-budget` · 정합 기록 모드 `time_budget`(이어진 횟수는 그 기록에서 셈). 기본 회사 env 토큰은 그 회사에 끊기지 않은 Beds24 예약 연결 줄이 있으면 쓰지 않는다(adopt 가드 — `organization_integrations` 읽기만).
- **0-C-2b-2 세 번째 수정 (2026-12-03, 새 마이그레이션 없음 — 표 · 칸 변화 없음):** `beds24_price_jobs` 의 7일 넘은 `queued` 작업은 보내는 순간(워커가 집기 전) `status='failed'` · `error='stale:max_age'`, 예약 연결 다시 연결 성공 직전 그 회사 것은 `error='stale:reconnected'`(service 클라이언트 · `organization_id` 조건). 집는 조건에 `created_at >= now - 7일`.
- **0-C-3 연결 화면 1차(2026-12-03, 표 · 칸 · 마이그레이션 변화 없음):** 끊기 = `organization_integrations.status='disconnected'` 로 줄은 남기고 `organization_secret_refs` 의 refresh token 은 지운다(`disconnectBeds24Integration` — 비밀 지우기 실패면 상태를 바꾸지 않음). 끊긴 줄은 화면 · 「연결 더하기」 판정에서 빠지고, 같은 용도로 새로 연결하면 새 줄. 화면 `docs/product/56-integrations-settings.md`.
- **실시간 받기 · 마지막 신호(2026-12-07, `202612070401_organization_integrations_last_webhook_at.sql`, 운영 적용 · 확인 2026-12-07):** `organization_integrations.last_webhook_at timestamptz null` — 그 연결 주소 웹훅이 인증을 통과한 마지막 때. 쓰기는 service_role 만(웹훅 경로 `after()`, `last_webhook_at is null or < now()-60s` 조건부 — 1분에 한 번까지), 읽기는 설정 「연결」 상태(service_role). **`last_webhook_at` 기록도 `updated_at` 을 바꾼다**(`set_updated_at` 트리거 — 1분에 한 번까지라 그대로 둠, `updated_at` 을 「설정을 바꾼 때」로 읽지 말 것). 화면은 비밀값을 다시 만든 때(`organization_secret_refs.updated_at`)보다 앞선 신호를 버린다(「아직 받은 신호 없음」, `signalAfterSecret`). 색인 없음(id 로만 씀). 파일은 `begin` · `set local lock_timeout = '5s'` · `commit`. 되돌리기 `alter table … drop column last_webhook_at`(파일 머리). 화면 문서 56 §5-2.

## 2026-12-07 `organization_features` — 회사별 기능 스위치 (`202612070006_organization_features.sql`, D11 · 0-H, 로컬만 적용 · 운영 적용 대기)

- 표 `organization_features(organization_id uuid → organizations on delete cascade, feature_key text, enabled boolean not null default false, updated_at, updated_by → auth.users on delete set null)`, PK `(organization_id, feature_key)`.
- `feature_key` check: `recruit` · `tasks` · `work_report` · `suggestions` — 앱 등록부 `src/config/features.ts` 와 같다(키를 더할 때 둘 다).
- **행이 없으면 등록부 기본값 = 꺼짐**(새 회사). 마이그레이션 적용 때 있던 회사는 네 키 모두 `enabled = true` 행(백필은 **표가 비어 있을 때만** — `where not exists (select 1 from public.organization_features)` · `on conflict do nothing`. 다시 붙여 넣어도 그 사이 생긴 회사나 끈 회사를 켜지 않음).
- 권한: anon · authenticated GRANT 없음(서비스 키로만 읽음), select 정책은 이중 잠금으로 남김(05 문서).
- `work_report` 는 `tasks` 위에 얹힌다 — 앱이 판정 때 `tasks` 가 꺼져 있으면 같이 끈다(DB 제약은 아님).
- 트리거: `set_updated_at` · `forbid_organization_id_change`(before update of organization_id).
- 끄면 데이터(할 일 · 지원서 · 제안 · 일지 · 알림 행)는 그대로 — 화면 · 액션 · cron 만 닫힌다. 설계 `docs/engineering/17-multi-tenant-foundation.md` §2-7. 타입: `src/types/database.ts`.

## 2026-12-07 upsert 충돌 키 회사 묶기 (`202612070201_org_conflict_keys.sql`, PMS 0-F 4단계, 로컬만 적용 · 운영 적용 대기)

칸 · 정책 변화 없음, 색인 · 제약만. 설계 `docs/engineering/17-multi-tenant-foundation.md` §3.

- 유니크 색인 `beds24_deferred_refreshes_org_property_uidx` · `beds24_property_rates_state_org_property_uidx` = `(organization_id, external_property_id)` — 앱 upsert 키. 기본 키 `external_property_id` 는 그대로(다른 회사 같은 번호 = 23505).
- 부모 `(id, organization_id)` 유니크 색인: `rooms` · `external_reviews` · `announcements` · `tasks` · `guest_messages` · `guest_message_saved_replies`(`*_id_org_uidx`).
- 복합 외래키(on delete cascade, validate 끝): `room_daily_rates_room_org_fkey` · `review_translations_review_org_fkey` · `announcement_reads_announcement_org_fkey` · `announcement_popup_dismissals_announcement_org_fkey` · `task_occurrence_state_task_org_fkey` · `task_occurrence_order_task_org_fkey` · `guest_reply_pairs_question_org_fkey` · `guest_saved_reply_embeddings_reply_org_fkey` — 자식 회사 = 부모 회사.
- 타입(`src/types/database.ts`) 변화 없음(칸 그대로).

## 2026-12-07 `buildings` — 회사별 건물 + `properties.building_id` (`202612080001_buildings.sql`, PMS 0-D ①, **로컬만 적용 · 커밋 전 · 운영 적용은 허락 뒤**)

- 새 표 `public.buildings`: `building_key`(만든 뒤 못 바꿈 · `^[a-z0-9_]{1,40}$`) · `canonical_name` · `name_ko/ja/en`(비면 기준 이름) · `sort_order` · `kind`(hotel/house) · `status`(active/archived) · `address_ko/ja/en` · `map_url`(https) · `lat`/`lng`(둘 다 또는 둘 다 null) · `map_style` jsonb(`labelNudge` · `floors` · `size` · `mapLabel` · `area` · `adjoin`) · `timezone` · `country_code`(null = 회사 값) · `guest_keybox_visible` · `property_client_id`(4차 자리) · 시각.
- 유일 `(organization_id, building_key)` · `(organization_id, canonical_name)` · `(id, organization_id)`. 트리거: `set_updated_at` · 조직 못 바꿈 · 키 못 바꿈 · 시간대 검사.
- `properties.building_id` — 같은 회사 복합 FK `(building_id, organization_id) → buildings(id, organization_id) on delete set null (building_id)`. null = 「가상 건물」(설정에서 묶기, 0-D ④).
- `rooms.property_client_id` — 4차 자리(null, 안 씀).
- 출입 번호 · 비밀번호 칸 없음. 회사 값은 마이그레이션에 없고 시드 스크립트(`scripts/dev/generate-buildings-seed.ts`)가 만든 SQL 로만 채운다.
- 읽기: `src/lib/buildings/catalog.ts` `getBuildingCatalog(orgId)`(요청 안 한 번 + 태그 `buildings:<orgId>` 캐시). 타입 `src/types/database.ts` 갱신.
- 상세: `docs/engineering/17-appendix/17c-0D.md` 「구현 확정판」.


## 2026-12-21 `buildings` 새 칸 6개 — 회사 규칙을 건물 데이터로 (`202701210101_buildings_generalization_columns.sql`, PMS 0-D ⑤ S2, **운영 적용 대기 · 허락 뒤**)

코드에 박혀 있던 고객 1번 규칙(방 코드 AA · AB · K · T, 「사노」 운영 제외, 셀프 체크인 건물 목록, 급여 코드 AA · AB · KK · T2)을 옮길 자리. **이 묶음은 칸 · 읽기 · 설정 화면만** — 자동 알림 · 급여 · 체크인이 실제로 이 칸을 쓰는 것은 S3 · S4 다.

| 칸 | 타입 · 기본 | 뜻 |
| --- | --- | --- |
| `operational_excluded` | boolean not null default false | 현장 운영에서 빼는 건물 — 청소 · 세팅 명단, 현장 화면, 캘린더, 체크인 · 리뷰 동기화에서 빠진다. 예약 · 매출은 그대로다(지금 `isExcludedOperationalProperty` 범위) |
| `checkin_enabled` | boolean not null default false | 셀프 체크인을 쓰는 건물(새 회사는 건물마다 켠다) |
| `room_code_style` | text not null default 'raw', check `raw` · `digits` · `first_digit` | 자동 알림 방 코드 방식 — 방 이름 그대로 / 앞 글자 + 숫자 전부 / 앞 글자 + 첫 숫자 |
| `room_code_prefix` | text null, check `^[A-Za-z0-9]{1,8}$` | 방 코드 앞 글자. null = 앞 글자 없음(`digits` + null = 숫자만). `raw` 면 안 쓴다 |
| `payroll_summary_code` | text null, check `^[A-Za-z0-9]{1,8}$` | 급여 내보내기의 건물 코드(건물당 하나 — 결정 ◆3). null = 방 이름 그대로 |
| `name_aliases` | text[] not null default '{}', 50개까지 · null/빈 글자 없음 | 이 건물을 가리키는 다른 표기(이름 맞추기 — S5 가 채운다) |

- 더하지 않은 것: 알림용 짧은 이름 칸(◆4 — 지금 알림 이름은 알림 종류 · 언어마다 달라 칸 하나로 못 바꾼다, S4 가 정한다) · 순서 칸(◆5 — `sort_order` 그대로) · 중국어 이름 칸(◆6).
- 권한 · RLS 는 그대로: 표 단위 GRANT(authenticated SELECT · service_role)만 있고 칸 단위 GRANT 가 없어 새 칸도 같은 권한을 따른다. 정책 `buildings_select_members` 그대로. 쓰기는 서버 액션(`property_info.edit` + 서비스 키 + 조직 범위).
- 회사 값은 마이그레이션에 없다. 고객 1번 값은 `npx tsx scripts/dev/generate-buildings-seed.ts --org-slug=<slug>` 가 만드는 `scripts/dev/out/buildings-generalization-seed-<slug>.sql`(조직 조건으로 찾기 · 한 곳이 아니면 멈춤 · `organization_id + building_key` UPDATE · 새 칸이 기본값인 줄만) 로 채운다. `--with-automation-order` 를 주면 `sort_order` 도 자동 알림 순서로 바꾼다(캘린더 순서가 같이 바뀌니 확인 뒤에만).
- 읽기: `catalog-model.ts` `BuildingRecord` 에 `operationalExcluded` · `checkinEnabled` · `roomCodeStyle` · `roomCodePrefix` · `payrollSummaryCode` · `nameAliases`. 마이그레이션 전 배포에서도 죽지 않게 `catalog.ts` 는 칸 없음(42703)이면 옛 칸 목록으로 다시 읽는다(새 칸 = 기본값). **설정 › 숙소 정보 화면 · 저장은 마이그레이션이 먼저다.**
- 클라이언트 페이로드(`toClientBuildingCatalog`)에는 `operationalExcluded` · `roomCode*` · `payrollSummaryCode` · `nameAliases` 를 싣지 않는다(`ClientBuildingRecord`, 받은 쪽 색인이 기본값으로 채움) — 화면이 필요해질 때 되살린다.
- 설정 화면의 「운영 설정」 묶음은 `OPERATIONS_SETTINGS_VISIBLE = false`(`properties-model.ts`)로 **숨겨 둔다** — 읽는 곳이 붙는 S3 · S4 에서 켠다. 서버 액션의 `operations` 처리는 그대로.
- 타입 `src/types/database.ts` 갱신(수동). 시험 `src/lib/__tests__/buildings-generalization-columns.test.ts`.

## 2026-12-21 `buildings_retired_guest_links` — 버린 손님 링크 id 기록 (`202701240101_buildings_guest_link_retired.sql`, PMS 0-D ⑤ S3-3, **운영 적용 대기 · 허락 뒤**)

손님 링크 id(`buildings.guest_link_id`)는 모든 회사를 통틀어 하나이고 인쇄한 QR · 보낸 메시지에 남는다. 버린 id 를 다른 건물 · 다른 회사가 받으면 옛 QR 을 찍은 손님이 엉뚱한 숙소 화면에 들어가므로, **버린 id 는 기록하고 어떤 건물도 다시 쓰지 못하게 DB 가 막는다**(결정 2026-12-21, 문서 planning/01).

| 칸 | 타입 · 제약 | 뜻 |
| --- | --- | --- |
| `guest_link_id` | text, primary key | 버린 id(주소에 있던 값 그대로) |
| `organization_id` | uuid null → `organizations(id)` on delete set null | 버린 회사. 회사가 지워지면 null — 줄은 남는다(id 는 여전히 못 쓴다) |
| `building_id` | uuid null → `buildings(id)` on delete set null | 그 id 를 쓰던 건물. 건물이 지워지면 null |
| `retired_at` | timestamptz not null default now() | 버린 때 |

- **줄은 트리거만 넣는다.** `public.buildings` 의 트리거 3개(함수 `buildings_guard_guest_link`, security definer · 빈 search_path):
  - `buildings_guest_link_retire`(AFTER UPDATE, 값이 바뀔 때만): 옛 id 를 기록한다.
  - `buildings_guest_link_check`(AFTER INSERT) + 위 UPDATE 트리거: 새 값이 버린 목록에 있으면 **23505(unique_violation)** 로 거절 — 쓰는 쪽은 유일 인덱스 충돌과 똑같이 「다른 id 로 다시」. AFTER 인 이유: 한쪽이 id 를 버리는 중에 다른 쪽이 그 id 를 가져가려 하면 유일 인덱스에서 기다린 뒤 트리거가 방금 커밋된 기록을 본다. **전제: READ COMMITTED**(Postgres · PostgREST 기본 — 문장마다 새 스냅샷). REPEATABLE READ / SERIALIZABLE 로 `guest_link_id` 를 쓰는 코드는 만들지 않는다(그사이 커밋된 기록을 못 볼 수 있다).
  - `buildings_guest_link_retire_deleted`(AFTER DELETE): 지워진 건물의 id 를 기록한다(회사가 통째로 지워지는 중이면 회사 칸은 null).
- 권한: RLS 켬 · 정책 없음. anon · authenticated 권한 없음(TRUNCATE 포함), **service_role 은 SELECT 만**(체크인 앱 서버가 「버린 id 인가」 한 줄을 읽는다). 고치기 · 지우기 · 비우기는 누구에게도 없다. 함수 실행 권한은 public · anon · authenticated 에서 회수. (문서 05)
- 다시 만들기(쓰는 곳 하나): 메인 앱 서버 액션 `regenerateGuestLinkAction`(`src/app/admin/settings/properties/actions.ts`) — 어드민 단계만, 서비스 키 + `orgScoped()`, `guest_link_id` UPDATE 하나(화면이 본 id 와 같을 때만 — 그사이 바뀌었으면 `stale`), 23505 면 새 무작위 id 로 3번까지. RPC 는 두지 않았다(다른 건물 액션과 같은 방식).
- 읽기: 체크인 앱 `apps/checkin/src/lib/buildings/link.ts` — `buildings` 에 없는 id 일 때만 이 표를 본다(있으면 「더 이상 쓸 수 없는 링크」 안내, 없으면 404). **회사 조건을 걸지 않는다** — 회사에 걸친 표이고 `organization_id` 가 null 일 수 있어, `orgScoped()` 류로 읽으면 버린 id 가 「없는 주소」로 보인다. `owned-tables.generated.ts` 에는 `organization_id` 칸 때문에 자동으로 올라가지만(생성물), 0-F 정적 검사기는 `src/` 만 훑고 메인 앱은 이 표를 읽지 않아 예외 등록은 없다 — 메인 앱에서 읽을 일이 생기면 그때 `// org-scope: 플랫폼` 사유를 단다.
- 적용 때 잠금: 새 표의 외래 키 때문에 `organizations` · `buildings` 에 SHARE ROW EXCLUSIVE 가 잠깐 걸린다(읽기는 안 막음, `lock_timeout` 5초).
- **적용 순서(운영): `202701230101` → 체크인 칸 시드 → `202701240101`(이 표) → S3-3 배포(체크인 앱 + 메인 앱).** 표가 없는데 체크인 앱이 먼저 나가면 없는 주소(오타)에서 오류 화면이 난다(맞는 주소는 열린다). 메인 앱이 먼저 나가면 다시 만든 옛 id 가 기록되지 않는다.
- 타입 `src/types/database.ts` 갱신(수동). 시험 `src/lib/__tests__/buildings-guest-link-retired.test.ts`(PGlite — 실제 역할로 기록 · 거절 · 건물/회사 지우기 · 권한) · `settings-properties-actions.test.ts`(액션 권한 · 회사 범위).

## 2026-12-21 `buildings` 체크인 칸 4개 — 손님 링크 id · 독채 · 방 이름 예외 · 추가 언어 이름 (`202701230101_buildings_checkin_columns.sql`, PMS 0-D ⑤ S3-1, **운영 적용 대기 · 허락 뒤**)

체크인 앱(`apps/checkin`)에 박혀 있는 고객 1번 규칙(주소의 건물 키, 독채 건물, 방 이름 예외 하나, 중국어 건물 이름)을 옮길 자리. **이 묶음은 칸 · 메인 앱 읽기 · 시드만** — 체크인 앱이 실제로 읽는 것은 S3-2 · S3-3 이다(그 전까지 체크인 동작은 그대로). **2026-12-21 S3-2: 체크인 앱이 이 칸들과 `name_aliases` · `guest_keybox_visible` · `checkin_enabled` · `operational_excluded` · 이름 칸을 서비스 키 + 회사 필터로 읽는다**(`apps/checkin/src/lib/buildings/`, 회사 하나 60초 캐시 — 문서 16). `guest_link_id` 만 아직 안 읽는다(S3-3).

| 칸 | 타입 · 기본 | 뜻 |
| --- | --- | --- |
| `guest_link_id` | text not null, 기본 = 무작위 16진수 10자(`gen_random_uuid()` 앞부분), check `^[a-z0-9][a-z0-9_-]{2,39}$`, **모든 회사를 통틀어 unique**(`buildings_guest_link_id_key`) | 손님 체크인 주소 `/p/<id>` 의 id(결정 ◆1). 주소만으로 회사 · 건물이 정해진다. 새 건물은 무작위 id, 값을 UPDATE 하면 다시 만들기(옛 주소는 그때부터 안 열린다) |
| `whole_unit` | boolean not null default false | 건물 하나를 통째로 빌려 주는 숙소(독채) — 손님에게 방 번호 대신 건물 이름을 보여 준다 |
| `room_label_aliases` | jsonb not null default '{}', 객체 · 200개까지 · 키 1~80자 · 값 글자 1~40자 · 키 · 값 앞뒤 공백 안 됨 | 방 이름 예외: 예약의 방 이름(원래 글자) → 손님에게 보일 방 번호 |
| `extra_names` | jsonb not null default '{}', 객체 · 20개까지 · 키 = 언어 태그(`zh-Hans` 모양, `ko` · `ja` · `en` 과 그 지역 갈래 `en-US` · `ja-JP` … 는 못 넣음 — 전용 칸이 있다) · 값 1~120자 · 앞뒤 공백 안 됨 | ko · ja · en 밖 언어의 건물 이름(결정 ◆6). 그 언어가 없으면 영어 이름. 손님 언어가 늘어도 마이그레이션이 필요 없다 |

- 이미 있는 줄: 칸을 더할 때 표를 다시 쓰면서 줄마다 무작위 id 가 들어간다(UPDATE 가 아니라 `updated_at` · 트리거는 안 움직인다). 표가 작아(회사당 건물 수십 줄) 잠금은 순간이고 `lock_timeout 5s` 를 건다.
- 다시 돌려도 안전: `add column if not exists` · `create unique index if not exists` · 제약은 지우고 다시 건다. 두 번째 실행에서 링크 id 는 안 바뀐다(로컬 확인).
- 권한 · RLS 는 그대로: 표 단위 GRANT(authenticated SELECT · service_role)만 있어 새 칸도 같은 권한. 정책 `buildings_select_members` 그대로, anon 은 못 읽는다(체크인 앱은 서비스 키로 읽는다 — S3-2).
- 링크 id 가 전체에서 unique 라, 남의 회사가 쓰는 id 를 넣으면 23505 로 「누가 쓰고 있다」는 것만 알 수 있다. 손님에게 공개하는 주소 값이라 받아들인다(쓰기는 서비스 키 · 서버 액션뿐).
- 회사 값은 마이그레이션에 없다. 고객 1번 값은 같은 시드 명령이 만드는 `scripts/dev/out/buildings-checkin-seed-<slug>.sql` 로 채운다 — 링크 id = 지금 건물 키(붙여 둔 QR `/p/<건물 키>` 가 그대로 열림) · 독채 3곳 · 방 이름 예외 하나 · 중국어(간체) 이름 9개 · `name_aliases`(체크인 앱 이름 후보). 자세히 17c §F.
- **적용 순서(운영): 마이그레이션 `202701230101` → 체크인 칸 시드 → (그 뒤) S3-3 배포.** S3-3 = 체크인 앱이 `/p/<링크 id>` 로 건물을 찾는 배포. 시드 전에 나가면 옛 주소가 끊긴다. 시드는 끝 상태를 검사해 기대와 다르면 전체를 되돌린다(17c §F).
- **링크 id 다시 만들기 규칙(2026-12-21 결정 · S3-3 구현):** 다시 만들기는 무작위만(서버가 16진수 10자를 만든다) · 직접 입력 없음 · **버린 id 는 기록하고 다시 쓰지 않는다**(아래 「`buildings_retired_guest_links`」 — DB 트리거가 막는다). 사람이 읽는 id 는 고객 1번 시드처럼 스크립트로만 들어간다.
- 읽기: `catalog-model.ts` `BuildingRecord` 에 `guestLinkId` · `wholeUnit` · `roomLabelAliases` · `extraNames`. `catalog.ts` 는 칸 없음(42703)이면 한 단계씩 옛 목록으로 다시 읽는다(전체 `BUILDING_COLUMNS_ALL` → `BUILDING_COLUMNS` → `BUILDING_COLUMNS_BASE`). 칸을 안 읽었으면(대체 읽기 · `BUILDING_COLUMNS`) `guestLinkId` 는 **null(모름)** — 건물 키로 대신하지 않는다(옛 주소 호환은 체크인 앱 S3-3 이 드러내 놓고 정한다). 나머지는 기본값. 줄 타입 `BuildingRow` 도 체크인 칸을 선택 칸으로 둔다. 설정 › 숙소 정보는 `BUILDING_COLUMNS` 그대로라 이 마이그레이션 전에도 돈다(설정 화면에 새 칸은 아직 없다).
- 클라이언트 페이로드에는 `wholeUnit` · `roomLabelAliases` · `extraNames` 를 싣지 않는다(`guestLinkId` 는 싣는다 — 공개 주소 값).
- 타입 `src/types/database.ts` 갱신(수동). 시험 `src/lib/__tests__/buildings-checkin-columns.test.ts`, 로컬 DB 확인 `scripts/dev/0d5-s3-apply-check.sql`(끝에서 rollback).

## 2026-12-08 `selected_organization_ids()` — 선택한 회사 도우미 (`202612080201` · `202612080202`, PMS 0-F 안 C, 로컬만 적용 · 운영 적용 대기)

- 표 · 칸 변화 없음. 함수 `public.selected_organization_ids() returns uuid[]` — 요청 머리말 `x-foldy-org` 가 내 활성 소속(또는 플랫폼 관리자면 있는 회사)이면 그 회사 하나, 없으면 소속 전부, 그 밖 빈 배열. 도우미 `selected_organization_header_raw()` · `selected_organization_header_present()`(정책의 플랫폼 관리자 예외는 머리말이 없을 때만).
- 1차 15표(예약 · 손님 메시지 3 · 예약 메모 · 고객 불만 · 분실물 · 직원 서류 · 지원서 · 근태 6)에 RESTRICTIVE 정책. 자세히 문서 05 「선택한 회사 덧대기」 · 17 §3-4.

## 2026-12-08 0-G G1 — 권한 키 시드 · 운영자 이전 (`202612080401_g1_company_capabilities.sql`, 로컬만 적용 · 운영 적용 대기)

- 표 · 칸 변경 없음. `capability_policies` 새 5줄(`board.edit_any` · `complaint.edit_any` · `task.manage_any` · `suggestion.manage_any` · `attendance.correction_takeover`) ·
  `capability_roles` 대표 · 전무 기본 14줄(`board.edit_any` · `complaint.edit_any` · `task.manage_any` · `attendance.correction_takeover` + `automation.manage` · `cleaning.assign_swap` · `property_room_manage`).
  `suggestion.manage_any` 는 기본 역할 없음(개인 부여만, D1 2026-12-09). RLS 허용 정책 추가는 문서 05 같은 날짜.
- 가짜 회사 `"platform"` 없앰 — 앱 어디서도 회사 id 로 문자열 `"platform"` 을 쓰지 않는다(가드 테스트). `platform_admins` 는 그대로(G2 · G3 에서 다시 봄).
- 운영자 이전: ① 개인 부여(`membership_permission_overrides`, `reason` = 「0-G 운영자 분리 …」, 부여자 = 남길 운영자) → ② `platform_admins.is_active = false`
  + `audit_logs` `member.platform_operator_off`(회사마다 한 줄). 문서 07 「플랫폼 운영자」.

## 2026-12-09 0-G G2 — `capability_policies.platform_bypass` 끔 (`202612090101` ~ `0108`, **운영 적용 2026-12-09**)

- `capability_policies.platform_bypass`: 모든 줄 `false` · 기본값 `false`(예전 기본값 없음). `has_capability` 가 더는 읽지 않는다 — 칼럼은 다음 정리 때 삭제(17e §5). 표 · 칼럼 모양은 그대로라 `src/types/database.ts` 변경 없음.
- 함수 동작 변경(모양 그대로): `has_capability` · `read_profile` · `selected_organization_ids` · 도우미 4 · 트리거 함수 4 에서 운영자 통과 삭제. `read_profile` 은 본인만(`0108`). 정책 111개의 운영자 갈래 삭제(`0108` 의 `organizations` UPDATE 포함) — 자세한 것은 `05-rls-permissions.md` 「0-G G2」.

## 2026-12-09 0-G G3 — 비상 접근 표 · 운영용 함수 (`202612100101` ~ `0107`, 운영 반영 끝 2026-12-09 · 코드 `99e3ce09`)

- 새 표 **`platform_access_grants`**: `id` · `organization_id`(→ organizations, cascade) · `operator_user_id`(→ profiles) · `reason`(필수 · 500자) ·
  `status`(`requested` · `approved` · `denied` · `revoked` · `expired`) · `requested_at` · `decided_at` · `decided_by` · `expires_at`(결정 + 24시간 이하 CHECK) ·
  `revoked_at` · `revoked_by`. 열린(요청 · 승인) 줄은 운영자 × 회사 하나(부분 유일 색인). 직접 쓰기 없음 — 함수로만.
- 새 함수: `has_platform_access` · `is_organization_owner`(승인자 = 그 회사 활성 owner 만) · `platform_access_organization_ids` · `request/decide/revoke_platform_access` · `current_platform_access` · `log_platform_access_view` ·
  `ops_organizations_overview` · `ops_integration_health` · `ops_job_health` · `ops_usage_counts`(반환 칸은 `src/types/database.ts`). `selected_organization_ids` 는 승인 회사 포함.
- `activity_log_feature_policies` 에 `platform_access`(staff) 줄. `audit_logs` 행동: `platform_access.requested` · `approved` · `rejected` · `closed` · `expired` · `view`
  (행동 키 `rejected` ≠ grant `status` 값 `denied` — 거절 결정은 status `denied` 로 저장하고 기록 행동은 `platform_access.rejected`). `expired` 줄은 작성자 null → 시스템 줄 · 1년 보관.
- `platform_access` 기록 줄: `actor_name` · `target_label` = 운영자 이름만(DB 에 한국어 없음), `metadata.target_kind = 'foldy_support'`,
  운영자가 한 줄은 `metadata.actor_kind = 'foldy_support'` — 화면이 「Foldy 운영팀 · 이름」(i18n).
- `0107`: beds24 · 가격 표 4개(`beds24_webhook_events` · `beds24_price_jobs` · `beds24_block_logs` · `price_change_logs`) 표 권한 줄임 — 쓰기는 service role 만.
- 독립 검사 2차(R2 · R3 · R5, 파일 그 자리에서 고침): 비밀 칸 표 3개(`attendance_qr_tokens` · `attendance_trusted_devices` · `property_operation_infos`)는 비상 갈래 없음(17e §4-5) ·
  `request_platform_access` 운영자 × 회사 24시간 5번(넘으면 errcode `PA429`) · `log_platform_access_view` 입력 확인(경로 · 화면 종류 허용 목록 · surface) +
  같은 grant + 경로 10분에 한 줄 — 새 색인 `audit_logs_platform_access_view_dedupe_idx`(`organization_id, metadata->>'grant_id', target_label, created_at desc`,
  `feature = 'platform_access' and action = 'platform_access.view'` 부분 색인) · `platform_access_grants` TRIGGER · REFERENCES 회수.
- 자세한 권한 · 정책은 `05-rls-permissions.md` 「0-G G3」.

## 2026-12-09 0-G G4 — Foldy 안내 표 (`202612110101`, 운영 반영 끝 2026-12-10 · 코드 `4f24df65`)

- 새 표 **`platform_notices`**: `id` · `title_ko/ja/en` · `body_ko/ja/en`(세 언어 모두 NOT NULL · 앞뒤 공백 · 줄바꿈 · 전각 공백(U+3000) · 폭 없는 공백(U+200B) · BOM(U+FEFF)을 뺀 길이 제목 1~120 · 본문 1~1000 · 원문 길이는 그 2배까지 — 함수 `platform_notice_text_ok(text, max)` 한 곳) · `severity`(`info` · `warning` · `critical`, CHECK) ·
  `starts_at` · `ends_at`(`ends_at > starts_at` CHECK) · `created_by`(→ profiles, on delete set null) · `created_at`(INSERT 때 트리거가 now() 로 채움 — 보낸 값 무시) · `updated_by`(→ profiles, on delete set null) · `updated_at`(고칠 때 트리거가 now() · 고친 사람으로 채우고 `created_*` 는 원래대로 고정 — 닫은 안내도 고치면 다시 보이게 하는 키). **회사 칸 없음** — 모든 회사가 같은 안내를 본다. 색인 `(ends_at desc, starts_at)`.
- **언어 저장 = 세 칸씩(jsonb 아님)**: 지원 언어가 ko · ja · en 고정이라 세 언어가 다 있다는 보장을 DB 가 NOT NULL · 빈 글 CHECK 로 하고, `database.ts` 에 칸마다 타입이 생기며 JSON 모양이 어긋날 일이 없다. 언어를 늘리면 마이그레이션 한 번.
- 회사 공지(`announcements`)는 그대로 — 「모든 회사」 갈래는 코드 · DB 어디에도 남아 있지 않다(G2 에서 정리됨, 17e G4 DB).
- 자세한 권한은 `05-rls-permissions.md` 「0-G G4」.

## 2026-12-10 0-J J1 — 단계(어드민 · 매니저 · 스태프) DB 확장 (`202612120101`, 커밋 전 · 로컬만 적용)

설계: `docs/engineering/17-appendix/17f-0J-roles.md` §3-1 · §3-2 · §5 J1(J-D10 — 권한은 단계 하나로만, 묶음 · 개인 부여 · 막기 없음). **덧붙이기만 — 지금 판정은 그대로.**

- 새 enum **`org_tier`** = `admin` · `manager` · `staff`(제품 공통 고정 3단계).
- **`memberships.tier`**(`org_tier`, **null 허용 · 기본값 없음 · 채우지 않음**) — Haru 채우기는 J2(사람마다 전 → 후 차이 목록 확인 뒤), 판정 전환은 J3 · J4.
- 새 표 **`capability_tiers(capability text, tier org_tier)`** — 기본 키 (capability, tier), **회사 칸 없음**(같은 단계면 어느 회사든 권한이 같다).
  시드 = `src/config/capabilities.ts` `TIER_CAPABILITIES`: 어드민 56(모든 키) · 매니저 31 · 스태프 1(`cleaning.work`), 88줄. 시드는 표를 비우고 다시 넣는다.
- 새 권한 키 **`work_conditions.manage`**(근무 조건 정하기 — 17f §3-5): `capability_policies`(개인 부여 · 막기 false) · `capability_roles`(대표 · 전무 · 오피스 · CS · 현장 관리자)에도
  등록 — 옛 판정과 새 판정의 키 목록이 같게. 아직 쓰는 화면 · 정책은 없다.
- 새 함수 **`has_tier_capability(p_org uuid, p_user uuid, p_key text) → boolean`** — 활성 멤버십의 단계 → `capability_tiers` 만 본다(개인 부여 · 막기 무시).
  단계 null · 비활성 · 다른 회사 = 거짓, 활성 운영자 + 그 회사 활성 멤버 = 모든 키(G-D1, `has_capability` 와 같음). `has_capability` 는 바꾸지 않았다.
- `attendance_payroll_admin` · `leave_approver_role` 은 그대로(J6 삭제 — 쓰는 곳 조사는 17f §5).
- 자세한 권한은 `05-rls-permissions.md` 「0-J J1」.

## 2026-12-10 0-J J2 — 단계 채우기 · 비지 않게 (`202612130101`, 커밋 전 · 로컬만 적용)

설계: `docs/engineering/17-appendix/17f-0J-roles.md` §4 · §5 J2. **지금 판정은 그대로** — 개인 부여 · 막기 지우기와 `tier not null` 은 J3.

- 새 함수 **`default_tier_for_role(organization_role) → org_tier`**(immutable) — 대표 · 전무 · 오피스 → `admin`, CS · 현장 관리자 → `manager`, 스태프 · 아르바이트 → `staff`.
  TS 원본 `DEFAULT_TIER_FOR_ROLE` · `defaultTierForRole()`(`src/config/capabilities.ts`)와 같다.
- **`memberships.tier` 채움**: 비어 있던 줄(모든 회사 · 상태 무관)을 규칙대로. `updated_at` · `left_at` 은 그대로(채우는 동안 두 트리거를 끔). 칸은 여전히 null 허용.
- 새 트리거 **`memberships_fill_tier`**(BEFORE INSERT OR UPDATE): 만들 때 tier 없음 → 규칙 · 역할이 바뀌고 같은 문장이 tier 를 바꾸지 않음 → 새 역할 규칙 ·
  역할 그대로 → tier 그대로(회사가 따로 정한 단계 지킴) · tier 를 null 로 → 규칙.
- `join_organization_with_invite_code` · `apply_membership_change` 가 역할을 정할 때 tier 도 규칙대로 쓴다(본문은 tier 한 줄씩만 더함 · 실행 권한 그대로 service role).
  회사 만들기(`createOrganization`)는 대표 멤버십에 `tier: "admin"` 을 넣는다.
- Haru 예외(역할 스태프 · 아르바이트인데 단계 어드민인 계정)는 운영 전용 스크립트 `scripts/dev/0j-j2-haru-overrides.sql` — 마이그레이션 아님.
- 자세한 권한은 `05-rls-permissions.md` 「0-J J2」.

## 2026-12-10 0-J J3 — 권한 판정을 단계로 (`202612140101`, 커밋 전 · 로컬만 적용)

설계: `docs/engineering/17-appendix/17f-0J-roles.md` §5 J3. **권한 = 멤버십 단계(`tier`) 하나** — 개인 부여 · 막기는 판정에서 빠진다(J-D10).

- **`memberships.tier` not null** — 적용 전 「tier null 인 줄 = 0」 확인(아니면 예외로 멈춤). 트리거 `memberships_fill_tier` 는 이제 **tier 가 null 일 때만** 규칙을 넣는다
  (역할이 바뀌어도 단계를 다시 정하지 않음 — 역할은 J6 까지 화면 표시용 이름).
- **`has_capability(p_org, p_user, p_key)`** 본문 = `has_tier_capability` 호출 하나(서명 · 실행 권한 그대로). 운영자 규칙 G-D1 은 `has_tier_capability` 안에 그대로.
- 새 표 **`membership_permission_overrides_j3_archive`** — 적용 때 살아 있던 개인 부여 · 막기를 복사만(원래 표는 지우지 · 회수하지 않음, J6 에서 정리). RLS 켬 · 브라우저 권한 없음 · service role 읽기만.
- **`apply_membership_change`** 인자 6개(`p_tier org_tier default null` 추가 · 5개짜리 삭제): 단계 = `p_tier` → 없으면 역할이 바뀐 경우 새 역할 규칙 → 아니면 지금 단계.
  개인 부여 회수를 하지 않고 `{result, revoked: [], tier}` 를 돌려준다. 다시 활성이 되어도 단계는 그대로(R-J10).
- 앱: 세션 · 사람 관리 · 청소 · 알림 · 초대가 역할 대신 단계로 고른다(`.in("role")` → `.in("tier")`, `src/types/database.ts` 의 `tier` not null).
- 자세한 권한은 `05-rls-permissions.md` 「0-J J3」, 운영 순서는 `07-environment-setup.md` 「0-J J3」.

## 2026-12-14 운영자 관리 기록 — `platform_admin_events` (`202612240201`, 운영 반영 끝 2026-12-14)

- 새 표 **`platform_admin_events`**(플랫폼 감사 기록 — 활동 로그 `audit_logs` 는 회사 단위라 따로 둠): `id bigint identity` · `action`(`add` · `remove` CHECK) ·
  `target_user_id`(→ profiles, set null) · `target_name` · `target_email`(그때 값) · `actor_id`(→ profiles, set null — 없으면 시스템 · SQL) · `actor_name` · `created_at`. 인덱스 `created_at desc` · `(target_user_id, created_at desc)`.
- `platform_admins` AFTER INSERT · UPDATE OF is_active, user_id · DELETE 트리거(`platform_admins_log_event`)만 쓴다 — 활성 여부가 실제로 바뀔 때만(활성 줄 DELETE = `remove`). 행위자는 `auth.uid()` 에 프로필이 있을 때만, 없으면 비움(화면에 「시스템에서 … 추가/해제」).
- `platform_admins` 자체는 2026-12-14 같은 마이그레이션에서 authenticated · anon 쓰기 권한 · 쓰기 정책을 걷었다(쓰기는 `ops_*` RPC · service role 만, 05 참고).
- `platform_admins` 칸은 그대로. 해제는 `is_active = false`(지우지 않음), 다시 추가는 같은 줄(`unique (user_id, role)`)을 되살린다.
- 화면 `/ops/operators` · RPC 는 05 「운영자 관리 RPC」.
- **2026-12-17 삭제된 회사 기록**(`202701150101_g5b_access_autoclose_delete_log.sql`, **운영 반영 끝 2026-12-17 · 코드 `11ebddc4`**): `action` CHECK 에 `organization_delete` 추가 · 칸 `organization_id uuid` · `organization_name text` · `organization_slug text`
  (모두 null 허용, **외래 키 없음** — 회사가 지워진 뒤에도 남아야 한다). CHECK `platform_admin_events_organization_check`: `organization_delete` 면 id · 이름 필수. 이 줄은 `ops_delete_empty_organization` 만 쓴다(삭제와 같은 거래).

## 2026-12-14 서비스 점검 — Foldy 전체 스위치 (`202612240101`, 커밋 전 · 로컬만 적용)

- 새 표 **`platform_service_pause`**(공개 단일 행, `id smallint = 1` CHECK): `active` · `message_ko/ja/en`(null 허용 · 1~500자 CHECK — 비면 화면 기본 문구) ·
  `ends_at`(예상 끝, null 허용) · `started_at`(트리거가 정함) · `updated_at`. 회사 칸 없음(회사별 점검 없음). 누가 켰는지는 이 표에 두지 않는다(anon 이 읽는 표).
- 새 표 **`platform_service_pause_events`**(감사 기록): `action`(`start` · `update` · `end`) · `actor_id`(→ profiles, set null) · `actor_name`(그때 이름) ·
  `active` · `message_*` · `ends_at` · `created_at`. AFTER UPDATE 트리거(definer)만 쓴다.
- 트리거 `platform_service_pause_before_update`: 꺼짐 → 켜짐이면 `started_at = now()`, 켜진 채면 그대로, 끄면 `started_at` · `ends_at` · 문구를 비운다.
  바뀐 `ends_at` 이 지금 이전이면 22023. `updated_at = now()`. 클라이언트가 보낸 `started_at` · `id` 는 무시(칸 권한도 없음).
- 막힌 요청: 화면은 `/service-pause` rewrite(화면은 200 · no-store, API · 서버 액션은 503 JSON `service_paused`) — 상세 17e §7-1.
- 이름: `maintenance` 는 수리 요청 기능이라 쓰지 않는다. 코드 `src/lib/service-pause/*`, 화면 말 「서비스 점검」. 설계 `17-appendix/17e-0G.md` §7-1.

## 2026-12-14 AI 손님 메시지 1단계 묶음 B — 출처 칸 · AI 표 11 + 지식 표 (`202612260101` ~ `0103`, **로컬만 적용 · 운영 미적용 · 커밋 전**)

설계: `docs/product/51a-ai-guest-messaging-stage1-design.md` §3. 모든 표 `organization_id`(→ organizations cascade), 빈 회사도 동작(설정 줄이 없으면 기본값).

- **`guest_messages`** + `origin text null`(check `auto_rule` · `staff` · `ai_draft` · `ai_auto` · `guest` · `system`) · `ai_run_id uuid null`(→ `ai_runs` set null).
  `before insert or update of outbox_id, direction` 트리거 `guest_messages_fill_origin` 이 비어 있을 때만 채운다(`guest_message_origin_for(direction, outbox.kind)`: guest → guest · system → system · internal → staff · host + 큐 `reply` → staff · `auto` → auto_rule · `ai` → ai_auto · 큐 없는 host → null).
  AI 초안으로 보낸 답은 `recordAssistSent` 가 같은 `outbox_id` 줄을 `staff` → `ai_draft` 로 바꾼다(그 초안의 「보냄」 기록을 처음 쓸 때만 — 같은 초안을 두 번 보내면 두 번째는 staff).
  옛 줄은 마이그레이션이 아니라 운영 절차(`scripts/ops/ai-msg-b-origin-backfill.sql`, 1만 줄씩 — 07 「AI 손님 메시지 묶음 B」)로 채운다.
- 큰 표 쪽 체크 · 외래 키는 마이그레이션에선 `not valid`, validate 와 `guest_messages_ai_run_idx`(concurrently)는 적용 뒤 `scripts/ops/ai-msg-b-after-apply.sql`.
- 복합 외래 키는 이미 있는 고유 인덱스(`guest_messages_id_org_uidx` · `rooms_id_org_uidx` · `tasks_id_org_uidx`, 202612070201)를 쓴다 — 새 유일 제약 없음.
- **outbox `kind = 'ai'`(2026-12-14)**: 체크 · 타입만 넓혔다(받은함은 `ai` 를 그대로 넘김). **보내기 실행(`outbox-runner`)은 아직 `ai` 줄을 읽지 않는다** —
  묶음 짜기(`outbox.ts` 는 reply · auto 만), 같은 대화 순서 조건(`202611300001` 잡기 함수는 reply 에만), 보내기 · 표시는 **묶음 D**. 지금 `ai` 줄을 만드는 코드는 없다.
  묶음 D 주의: 크론 깨우기 `guest_messages_cron_fire('outbox')`(202611130006)는 kind 와 상관없이 queued 줄을 세므로, 보내지 못하는 `ai` 줄이 생기면 매 분 깨운다 —
  러너가 `ai` 를 읽는 것과 같은 커밋에서 열 것. 손님 답 표시(`p_reply_at`)는 auto 만 비우므로 AI 답은 답한 것으로 센다. 크레딧 주체는 직원 답만 사람.
- **외래 키 대신 확인**: `ai_eval_results` · `ai_runs` 의 `eval_set_id` 는 트리거 `ai_check_eval_set_org`(세트가 공용이거나 같은 회사), `ai_handoffs.linked_task` 는
  `tasks (id, organization_id)` 복합 외래 키(set null). `ai_handoffs.source_id`(여러 표 가리킴) · `ai_import_jobs.building_ids`(배열)는 DB 가 못 지킨다 — 05 참고.
- TODO: 운영 적용 뒤 `supabase gen types` 로 `src/types/database.ts` 정리(지금은 손으로 — 표 · 함수 이름순 자리만 맞춤).
- **`guest_message_outbox.kind`** check 에 `ai` 추가.
- **`guest_conversations`** + `ai_paused_until` · `ai_paused_by`(→ auth.users set null) · `ai_disclosed_at`.
- **`ai_org_settings`**(회사 pk) — `enabled`(기본 false) · `paused_at` · `paused_by` · `guest_display_name` · `signature jsonb` · `tone`(기본 polite) · `emoji` · `languages`(기본 ko · ja · en) · `disclosure_text jsonb null`(null = 제품 기본 문구, 있으면 빈 값 아닌 언어별 글) · `access_info_days_before`(1) · `human_active_minutes`(30) · `max_consecutive_auto`(3) · `retention_days`(365)(쓰이지 않던 `monthly_budget_micro_usd` 는 `202701190102` 에서 지움) · `schedule jsonb`.
- **`knowledge_items`**(scope org · building · room, 모양 check `knowledge_items_scope_shape`, 건물 · 방 복합 외래키) · **`knowledge_item_texts`**(언어별 본문 · `embedding vector(1024)` HNSW) · **`knowledge_topics_custom`** · **`knowledge_candidates`**(유일 `(organization_id, source, source_ref)`).
- **`ai_auto_policies`**(주제 × 건물 × 채널, nulls not distinct 유일) · **`ai_runs`**(대화 · 메시지 복합 외래키 set null(칸)) · **`ai_draft_outcomes`** · **`ai_handoffs`**(열린 · 맡은 것 부분 유일) · **`ai_consents`** · **`ai_import_jobs`** · **`ai_eval_sets`** · **`ai_eval_results`**(회사 null = 제품 공통 세트).
- `202612260103`: `guest_reply_candidates` → `knowledge_candidates` 복사만(운영 0줄 — `draft_body.evidence` 는 원래 표에 저장된 가린 글(이름 · 연락처 · 숫자 · 비밀 문장 가림, 200자)이고 새로 가리지 않는다)(source `past_conversation` · source_ref `guest_reply_candidates:<id>` · 건물 칸 → `building.<snake>` · `added` → `approved` · `value_hashes` · `centroid` 는 옮기지 않음 · 다시 돌려도 같음). 코드는 아직 옛 표를 쓴다(묶음 E 에서 바꿈).

## 2026-12-14 0-G G5 — 지원 접근 기간 · 거절 메모 · 운영자 콘솔 함수 (`202612270101_g5_ops_console.sql`, **운영 반영 끝 2026-12-14 `40fa0204`**)

- **`platform_access_grants`** 칸 두 개:
  - `duration_hours smallint not null default 4` · check `platform_access_grants_duration_range`(1~24) — 운영자가 요청할 때 고르는 기간. **승인 시각부터** 센다(`expires_at = decided_at + duration_hours`). 기존 줄은 4 로 채워진다(예전 24시간 승인 줄의 `expires_at` 은 그대로 — 판정은 `expires_at`).
  - `decision_note text null` · check `platform_access_grants_decision_note_len`(500자 이하) — 회사 어드민이 승인 · 거절할 때 남기는 한 줄(거절 이유). 앞뒤 공백을 지우고 빈 글은 null.
  - 기존 CHECK `platform_access_grants_expiry_max`(최대 24시간)는 그대로.
- 함수(바뀐 시그니처 — 같은 이름의 예전 것은 지움):
  - `request_platform_access(target_organization_id uuid, access_reason text, p_duration_hours integer default 4) → uuid` — 기간 null · 1~24 밖이면 22023. 인자 둘로 부르는 예전 호출은 기본 4.
  - `decide_platform_access(grant_id uuid, approve boolean, p_note text default null) → text`('approved' · 'denied') — 승인 = `expires_at = now() + duration_hours 시간`.
- 새 함수: `ops_list_my_access_grants()` · `org_support_access_grants(p_org)` · `ops_set_organization_feature(p_org, p_feature, p_enabled)` · `ops_set_organization_locale(p_org, p_timezone, p_currency)` · `ops_delete_empty_organization(p_org)` — 반환 칸 · 권한은 05 「0-G G5」.
  `display_status` = `status`, 단 `approved` 인데 `expires_at <= now()` 면 `'expired'`(표시만 — 표 값은 다음 요청 때 바뀐다).
- 활동 로그(`audit_logs`): `platform_access.*` 줄의 `metadata` 에 `duration_hours` · `has_note`(유무만 — 메모 글은 넣지 않음). 운영자 쓰기 두 함수는 그 회사에
  `feature = 'settings'` 한 줄 — action `organization_feature.update`(target_type `organization_feature` · target_label = 기능 키 · changes `enabled` · metadata `feature_key` · `before` · `after`) ·
  `organization_locale.update`(target_type `organization` · changes `timezone` · `currency_code` · metadata 이전/새 값). 둘 다 `metadata.actor_kind = 'foldy_support'`, DB 에 한국어 없음.
  화면 이름(i18n `dictionary.activityLog.actions` · `ACTIVITY_ACTIONS`)은 화면 갈래가 더한다.
- `beds24_sync_locks`: 칸 변화 없음. 정책 0 · anon/authenticated 표 권한 없음(service role 만 — 05 「0-G G5」 R6).
- 타입: `src/types/database.ts`(칸 두 개 · 함수 일곱).
- **2026-12-17 답 없는 요청 자동 닫기**(`202701150101_g5b_access_autoclose_delete_log.sql`, **운영 반영 끝 2026-12-17 · 코드 `11ebddc4`**): 칸 변화 없음. `requested` 가 `requested_at + 24시간` 을 지나면 `expired`(이때 `decided_at` 은 비어 있다 — 끝난 승인 `expired` 는 `decided_at` 이 있다).
  `display_status` 는 지난 요청에도 `'expired'`. 도우미 `platform_access_request_ttl()` · `platform_access_request_lapsed(status, requested_at)` · 정리 `platform_access_close_lapsed_requests() → integer`(닫은 줄 수) · pg_cron `platform-access-close-lapsed`(`4-59/10 * * * *`). 규칙은 17e §6-1.

## 2026-12-14 AI 손님 메시지 1단계 묶음 C — 넘긴 일 대기함 (`202612280101_ai_msg_c_handoffs`, **로컬만 적용 · 운영 미적용 · 커밋 전**)

- **`notification_type`** enum + `guest_message_activity`(손님 메시지 사건이 알림함에 저장될 종류 — 카탈로그 `guest_message.ai_handoff` 의 `legacyType`). 거래 밖 한 줄.
- **`ai_handoffs`** + `close_reason text`(check: `already_replied` · `no_reply_needed` · `spam` · `handled_elsewhere` · `other` · `inbox_reply`) · `claimed_at timestamptz` ·
  `has_new_guest_message boolean not null default false` · `last_guest_message_at timestamptz`.
  - check `ai_handoffs_close_reason_state_check`: 이유는 `resolved` · `dismissed` 일 때만, `other` 는 빈 값 아닌 `note` 필수 · `ai_handoffs_note_length_check`(≤ 1000).
  - 상태 = `spam` · `no_reply_needed` → `dismissed`, 나머지 → `resolved`(서버 `closeStatusFor`). `inbox_reply` = 메시지함 답장이 자동으로 닫음(사람이 고르는 이유 아님).
  - 인덱스: `ai_handoffs_org_done_idx`(org, resolved_at desc — 끝난 일 7일) · `assigned_to` · `resolved_by`.
- **`ai_org_settings`** + `handoff_due_minutes_urgent`(15) · `handoff_due_minutes_normal`(120) — 기한 = 넘긴 시각 + 분(회사 설정, 1~1440 / 1~10080).
- 함수 **`ai_handoff_open_or_merge(org, source_product, source_type, source_id, reason_code, severity, building_id, conversation_id, due_at)`** → `(id, created, count, notification_incident_key)`.
  열린 · 맡은 줄 부분 유일 인덱스에 `on conflict` 로 원자적으로 열기 · 묶기: 묶이면 `count + 1`, 급함이 오면 급함으로 올리고 기한을 당김(내려가지 않음). security invoker · service_role 만 실행.
- **읽기 정책** `ai_handoffs: viewers can read` 다시 만듦 — `guest_messages.view` **또는** 지원 접근 회사(`platform_access_organization_ids()`, 읽기만 · 결정 1). 쓰기 정책 없음 그대로.
- **`log_platform_access_view`** 다시 만듦 — 지원 접근 화면 기록 종류에 `handoffs` 추가(나머지 본문 202612100106 그대로).
- 서버 규칙(칸 변화 없음): 남이 맡은(`claimed` · 다른 `assigned_to`) 일은 닫기 · 보내고 닫기 · 메시지함 자동 닫기 안 됨(결정 2) · 되돌리기는 `resolved_by` 본인만(결정 3). 봤음(새 메시지 점 끄기)은 안 맡았거나 내가 맡은 일 + `last_guest_message_at <= seenAt` 일 때만. 한 대화에 대화 단위 · 메시지 단위 열린 줄이 같이 있을 수 있어(유일 키가 source 단위) 답장 자동 닫기는 여러 줄을 닫을 수 있다.
- 서버 코드: `src/lib/ai-handoffs/{types,model,server,store}.ts` · 액션 `src/actions/ai-handoffs.ts`. `source_id` 는 외래 키가 없어 `openOrMergeHandoff` 가 같은 회사 대화 · 메시지인지 읽어 확인한다(모르는 `source_type` 거부).
- 로컬 시험 데이터 `scripts/dev/ai-msg-c-seed.sql`(Demo Stay — 11줄, 모든 상태) · 역할 시험 `scripts/dev/ai-msg-c-role-sim.sql`(27/0).

## 2026-12-15 AI 손님 메시지 1단계 묶음 D — 판정 · 근거 · 출처 (`202612290101_ai_msg_d_kb_search`, 운영 적용 · `4f5d8f4b`)

- **`ai_runs`** + `decision text null`(check `draft` · `auto` · `handoff` — 예전 줄은 null) · `decision_reasons text[] not null default '{}'`(판정 이유 코드, 51a §11-2) ·
  `kb_evidence jsonb not null default '[]'`(근거 스냅샷 `[{id, topicKey, scope, buildingId, roomId, …}]` — 항목이 나중에 바뀌거나 지워져도 그때 쓴 근거가 남음, check `ai_runs_kb_evidence_array` = 배열만). 근거 id 는 기존 `kb_item_ids` 에도 그대로.
- 인덱스 **`knowledge_items_org_status_scope_idx`**(검색용 — 회사 · 상태 · 범위).
- 함수 **`ai_kb_search(p_organization_id, p_building_id, p_room_id, p_audience='booked', p_lang, p_topic_keys, p_now=now(), p_limit=20)`** → `(item_id, topic_key, scope, building_id, room_id, audience, valid_from, valid_until, lang, body, machine_translated, …)`.
  sql stable · search_path '' · 승인만 · 직원 전용 빼기 · 문의 손님은 inquiry 만 · 기간 안(오늘 = `organizations.timezone` 날짜) · 주제마다 방 › 건물 › 회사 한 줄 · limit 1~100. service_role 만 실행.
- 칸 변화 없음(쓰기 규칙): 대화 하나 AI 끄기 = `guest_conversations.ai_paused_until`(`infinity` = 기한 없이, null = 회사 설정) · `ai_paused_by` — 서버 액션 `src/actions/guest-conversation-ai.ts` 만 씀. 메시지 ↔ 실행 = `guest_messages.ai_run_id`(복합 외래 키로 같은 회사만).
- 서버 코드: `src/lib/ai/{decide,decide-server,kb-search,provenance-server}.ts` · 정책 `src/config/ai-guest-policy.ts`. 타입: `src/types/database.ts`(칸 셋 · 함수 하나). 역할 시험 `scripts/dev/ai-msg-d-role-sim.sql`(40/0).

## 2026-12-16 AI 손님 메시지 묶음 E0f — 후보 승인 되돌리기 (`202701080101_ai_msg_e0f_kb_undo`, **로컬 시험만 · 운영 미적용 · 커밋 전**)

- **`knowledge_items`** + `replaced_item_id uuid null` · `replaced_valid_until date null` — 이 항목이 `replacesItemId` 로 끝낸 옛 항목과 끝내기 전 끝날(null = 끝없음). 외래 키 `knowledge_items_replaced_fkey` `(replaced_item_id, organization_id) → knowledge_items(id, organization_id) on delete set null (replaced_item_id)` · 부분 인덱스 `knowledge_items_replaced_idx`. 승인 되돌리기가 새 항목을 하드 삭제하고 옛 항목 끝날을 이 값으로 되살린다. 표 권한 · RLS 변화 없음.
- 새 함수 **`ai_kb_undo_approve(p_organization_id, p_actor, p_item_id, p_candidate_ids uuid[], p_window_seconds int = 600)`** → `(status text, restored_item_id uuid)` — security definer · `search_path ''` · service_role 만 실행. 후보 → 옛 항목 → 새 항목 순서로 `for update` 로 잡고(명시 잠금은 이 함수만) 판정(사람 · 10분 · 버전 1 · 안 씀 · 옛 항목 그대로 · 겹침 없음) 뒤 대기 후보 `differs_from_item_id` 를 옛 항목으로 다시 잇기(옛 항목 있을 때만) · 삭제 · 후보 대기 · 옛 끝날 되살림을 한 트랜잭션에서. status: `ok` · `not_found` · `already_decided` · `forbidden` · `invalid` · `expired` · `edited` · `used` · `overlap`. 51a §10-10a.
- 새 칸 없이: 기본 주제 한 번에 만들기는 `knowledge_topics_custom` 에 기본 키(`KB_DEFAULT_TOPIC_KEYS`) 줄을 넣는다 — 기본 키 줄이 있으면 표의 `defaultTopicsStarted`. 기본 키 줄의 `name` 은 읽지 않는다(이름은 늘 사전).

## 2026-12-15 AI 손님 메시지 묶음 E0 — 지식베이스 화면 서버 (`202701010101_ai_msg_e0_kb_screen`, **로컬만 적용 · 운영 미적용 · 커밋 전**)

- **`knowledge_candidates`** + `room_id uuid null` — 방 단위 후보(넘긴 일 대화의 방). 외래 키 `knowledge_candidates_room_fkey` `(room_id, organization_id) → rooms(id, organization_id) on delete set null (room_id)` · 부분 인덱스 `knowledge_candidates_room_idx`.
- 함수 **`ai_kb_search`** 같은 서명으로 다시 — 글 고르는 순서만 바뀜: 고른 언어 › **회사 기본 언어(`organizations.default_locale`)** › 사람이 쓴 글 › 언어 이름(전에는 고른 언어 다음이 알파벳 순이라 en 이 먼저 나왔다 · 51a 결정 4). 범위 순서 · 기간 · 거르기는 그대로. service_role 만.
- 새 함수 **`ai_kb_usage_counts(p_organization_id, p_since, p_item_ids uuid[] = null)`** → `(item_id, uses bigint)` — `ai_runs.kb_item_ids` 를 펼쳐 셈(회사 조건 · `created_at >= p_since` · 시험 실행(`eval_set_id`) 제외). sql stable · search_path '' · service_role 만. 「지난 30일 N번 쓰임」(51a §10-8).
- 서버 코드: `src/actions/knowledge-base.ts` · `src/lib/ai/{kb-types,kb-model,kb-server}.ts` · 권한 표 `KB_ACTION_CAPABILITY`(`src/config/ai-guest-policy.ts`). 타입 `src/types/database.ts`(칸 하나 · 함수 하나). 시험 `scripts/dev/ai-msg-e0-role-sim.sql`(28/0) · `src/lib/__tests__/knowledge-base-actions.test.ts`.
- 쓰기 규칙(칸 변화 없음): 항목 정책이 바뀌면 옛 줄 `valid_until` = 새 `valid_from` 전날 · 새 줄 추가(결정 8) · 고칠 때마다 `version` +1(조건부 UPDATE 로 동시 고치기 막음). 글은 저장 전에 회사 비밀 값을 `{wifi}` · `{entry_code_room}` 으로 바꿈 — 값은 KB 에 남지 않는다.

## 2026-12-15 AI 손님 메시지 묶음 E0 — 방별 손님용 비밀번호 저장소 (`202701010102_ai_msg_e0_access_codes`, **로컬만 적용 · 운영 미적용 · 커밋 전**)

51a 결정 11 · 문서 54 §5-1 · §5-2 와 같은 구조(셀프 체크인 공용). 설명 51a §10-9.

- **`access_codes`** (새 표): `id` · `organization_id`(→ organizations, cascade) · `building_id not null`(`(building_id, organization_id)` → buildings, cascade) · `room_id null`(null = 건물 공용, `(room_id, organization_id)` → rooms, cascade) · `kind` check(`entry` · `wifi_name` · `wifi_password`) · `audience` check(`guest` · `staff`, 기본 guest) · `vault_secret_id uuid`(Vault 참조 — 값은 표에 없음) · `last2 text`(≤ 2자, 값이 4자 이상일 때만) · `needs_review bool` · `source_label text`(확인 필요 줄에만 · 그때 `room_id` null · ≤ 120자) · `updated_by`(→ auth.users, set null) · `created_at` · `updated_at`(트리거).
  - 유일 인덱스 3개: 방 줄 `(org, room_id, kind, audience)` · 건물 공용 `(org, building_id, kind, audience) where room_id is null and not needs_review` · 확인 필요 `(org, building_id, source_label, kind, audience) where needs_review`. 건물 · 방 인덱스.
  - AFTER DELETE 트리거 `access_codes_delete_vault()` — Vault 값도 지움(하드 삭제).
- **`access_code_reveals`** (새 표): `id` · `organization_id`(cascade) · `code_id`(→ access_codes, **set null** — 코드를 지워도 기록 남음) · `building_id` · `room_id` · `kind` · `reason` check(`staff_view` · `ai_fill` · `checkin_complete` · `guest_web`) · `viewer_user_id` · `conversation_id` · `created_at`. 값은 적지 않는다.
- 권한: 표 둘 다 RLS 켬 · 정책 없음 · service_role 만 — `access_codes` 는 `select, insert, update, delete`, `access_code_reveals` 는 `select, insert`(감사 기록 고치기 · 지우기 불가).
- 함수(모두 SECURITY DEFINER · `search_path = ''` · service_role 만): `write_access_code(org, building, room, kind, secret, actor) → uuid` · `reveal_access_codes(org, ids[], reason, actor, conversation = null) → (code_id, secret)` · `mask_access_codes(org, texts[]) → text[]`.
- 옮기기(마이그레이션 안 DO 블록): `property_operation_infos.room_access` → 방이 하나로 맞으면 방 줄, 아니면 확인 필요 줄 · 다시 돌려도 같은 결과. 옛 jsonb 는 E0 에서는 비우지 않았고 **E0g(`202701090101`)에서 다시 옮긴 뒤 비움**.
- **E0g (`202701090101`, 2026-12-16 · 커밋 전)**: ① 같은 규칙으로 다시 옮김(이미 있는 줄은 `updated_by` null 일 때만 옛 칸 값으로 Vault 값 · `last2` 바꿈) ② `room_access = '[]'` + check `property_operation_infos_room_access_empty`(칸은 지우지 않음 — 옛 앱이 select) ③ `access_code_reveals.reason` check 에 `staff_duty` · `staff_calendar` · `staff_conversation` 추가, `reveal_access_codes` 가 이 셋의 권한을 DB 에서 다시 확인(51a §10-9a 표). 함수 이름 · 인자 · 반환 그대로(`src/types/database.ts` 는 `p_reason` 합에 셋 추가). 지식 자료 다시 가리기 트리거는 그대로.
- `log_platform_access_view` 다시 만듦 — 화면 종류에 `ai-replies` 추가(본문은 `202612280101` 그대로).
- 서버 코드: `src/lib/ai/access-codes-server.ts` · `src/actions/room-access-codes.ts` · 타입 `src/lib/ai/kb-types.ts`(`AccessCode*`) · `src/types/database.ts`(표 2 · 함수 3) · 조직 소유 표 목록 다시 만듦(`owned-tables.generated.ts`, 167개).


## 2026-12-15 AI 손님 메시지 묶음 E1 — Beds24 가져오기 (`202701040101_ai_msg_e1_beds24_import`, **로컬만 적용 · 운영 미적용 · 커밋 전**)

설명 · 흐름 51a §10-11.

- **`knowledge_candidates`**: source check 에 `beds24_import` 추가. 새 칸 `differs_from_item_id uuid null`(「자료와 다름」 — `(differs_from_item_id, organization_id) → knowledge_items(id, organization_id) on delete set null (differs_from_item_id)`) · `content_hash text null`(sha256 hex 64자 check) · `import_job_id uuid null`(`(import_job_id, organization_id) → ai_import_jobs on delete set null (import_job_id)`). 부분 인덱스 2개.
- **`ai_import_jobs`**: kind check 에 `beds24_import` 추가. 새 칸 `trigger`(`daily|manual`) · `run_date date`(회사 날짜) · `attempt int not null default 1`(check 1~3 — 매일 실행의 그날 시도 번호) · `started_at` · `skipped_count` · `failed_count` · `deferred_count`(≥ 0). check: `beds24_import` 이면 trigger · run_date 필수. 고유 부분 인덱스 `ai_import_jobs_beds24_active_key`(회사마다 queued/running 하나) · `ai_import_jobs_beds24_daily_key`(회사 · run_date · attempt 마다 daily 하나 — attempt check 와 함께 하루 매일 실행 최대 3번). `updated_at` 은 실행 중 하트비트(기존 `set_updated_at` 트리거 + 앱이 쪽마다 · 단계마다 갱신). 만든 후보 수는 기존 `imported_count`.
- **`ai_import_job_items`** (새 표): `organization_id` · `job_id`(`(job_id, org) → ai_import_jobs`, cascade) · `source_kind`(`beds24_property_texts|beds24_airbnb_listing|past_conversations`) · `item_key` · `building_id`(복합 외래 키, set null 칸) · `field` · `lang` · `outcome`(`imported|matches_kb|dismissed_before|skipped|failed|deferred`, 이름 붙은 check `ai_import_job_items_outcome_check` — `skipped` = 건물에 안 이어진 숙소 실행당 요약) · `reason_key` · `alt_key`(i18n 키 꼴 check, imported · matches_kb 가 아니면 reason 필수) · `candidate_id`(복합 외래 키, set null 칸) · `content_hash` · `created_at`.
- **`ai_import_text_hashes`** (새 표): PK `(organization_id, item_key)` · `content_hash` · `seen_at` — 숙소 · 칸 · 언어별 지난번 해시(`beds24:<숙소>:<칸>:<언어>`).
- **`knowledge_source_dismissals`** (새 표): `organization_id` · `item_id`(`(item_id, org) → knowledge_items`, cascade) · `content_hash` · `dismissed_by`(→ auth.users, set null) · 유일 `(organization_id, item_id, content_hash)` — 「자료가 틀림」 뒤 같은 내용 다시 묻지 않기.
- **`ai_org_settings`**: `import_max_candidates_per_run int not null default 30`(0~200) · `import_max_pending int not null default 100`(0~1000).
- 함수 **`ai_kb_import_due_organizations(p_limit int default 5)`** → `(organization_id, run_date, timezone)` — security definer · `search_path ''` · service_role 만. 활성 회사 · AI 켜짐(`ai_org_settings.enabled` — 묶음 F `202701110101` 부터 멈추지 않음 · 동의도 — `202701120101` 부터 해외 처리 동의만) · Beds24 숙소 있음 · 회사 시간 ≥ 06:00 · 15분 안 하트비트 있는 도는 줄 없음 · 오늘 수동 실행 성공(done · error_code null) 없음 · 오늘 daily 줄이 없거나 모든 줄이 일시 실패(`beds24_unavailable|mask_unavailable|stale|start_failed` 또는 하트비트 멈춘 running)이고 마지막이 30분 지났고 attempt < 3, limit 1~50. 반환 칸은 그대로지만 본문을 바꿔 `drop function` 뒤 다시 만든다(앱 `planDailyAttempt` 와 같은 판정).
- **`beds24_tick_if_needed()`** 다시 정의: 위 함수에 대상이 있으면 할 일로 본다(나머지는 `202612030402` 그대로).
- 서버 코드: `src/lib/ai/{kb-import-model,kb-import-server}.ts` · `src/actions/knowledge-import.ts` · 타입 `src/types/database.ts`. 역할 시험 `scripts/dev/ai-msg-e1-role-sim.sql`(45개).

## 2026-12-16 AI 손님 메시지 묶음 E2 — 참고 자료 (`202701050101_ai_msg_e2_reference_sources`, **로컬만 적용 · 운영 미적용 · 커밋 전**)

설명 · 규칙 51a §10-13.

- **`knowledge_sources`** (새 표): `organization_id` · `kind`(`file|link`) · `title` · `url` · `storage_path` · `mime` · `pages` · `bytes` · `scope`(`org|building|room`) · `building_id` · `room_id`(조직 포함 외래 키, cascade) · `refresh_mode`(`daily|manual`) · `status`(`processing|active|warning|stale|failed`) · `last_ok_at` · `last_tried_at` · `fail_since` · `last_error_key` · `content_hash` · `language`(check `knowledge_sources_language_check` — `^([a-z]{2,3}|other)$`) · `content_changed_at` · `raw_sha256`(받은 원본 바이트 sha256 hex64 · check `knowledge_sources_raw_sha256_check` — 매일 다시 읽기에서 원본이 같으면 꺼내기 · Claude 읽기 건너뜀, 한도 트리거 대상 아님) · `created_by`(→ auth.users, set null) · `created_at` · `updated_at`(트리거). check: 링크 모양(https 만) · 파일 모양(mime 5개 · manual 만) · 경로가 회사 id 로 시작 · warning/stale 이면 `fail_since`. 고유: `(id, organization_id)` · `storage_path` · 링크 `(org, url, scope, 건물, 방)`.
- **`knowledge_source_chunks`** (새 표, service_role 전용): `organization_id` · `source_id`(`(source_id, org)` cascade) · `ord` · `page` · `body`(가린 본) · `content_hash` · `embedding extensions.vector(1024)` · `embed_model` · `created_at`. 고유 `(source_id, ord)`, 인덱스 `(org, content_hash)` · hnsw(cosine).
- **`knowledge_mask_reports`** (새 표): `organization_id` · `source_id`(cascade) · `chunk_id`(set null) · `page` · `reported_by` · `status`(`open|fixed|dismissed`) · `note` · `resolved_by` · `resolved_at` · `created_at` · `updated_at`.
- **`ai_org_settings`**: `reference_max_files` 20 · `reference_max_pages` 500 · `reference_max_bytes` 209715200 · `reference_file_max_pages` 50 · `reference_file_max_bytes` 20971520 · `reference_auto_send` false (check `ai_org_settings_reference_caps_check`) · `reference_max_links` 100 (check `ai_org_settings_reference_max_links_check`, 1~10000).
- **`ai_import_jobs`**: kind 에 `file` · `link` · `reference_refresh`. check `ai_import_jobs_reference_refresh_check`, 고유 부분 인덱스 `ai_import_jobs_reference_active_key` · `ai_import_jobs_reference_daily_key`.
- **`ai_import_job_items`**: `source_kind` 에 `reference_file` · `reference_link`, 새 칸 `source_id`(→ knowledge_sources, set null).
- **`knowledge_candidates`**: source 에 `reference_frequent`, 새 칸 `reference_source_id`(set null), check `knowledge_candidates_reference_frequent_check`(`source_ref = 'ref:'||content_hash`).
- **`ai_runs`**: `reference_chunk_ids uuid[]` · `reference_chunk_hashes text[]`(기본 빈 배열, 각 ≤ 50 · 해시 hex64).
- 함수: `ai_reference_search(...)` · `ai_reference_usage_counts(...)` · `ai_reference_refresh_due_organizations(p_limit)`(일시 실패에 `deferred` 포함) · `ai_reference_replace_chunks(p_organization_id, p_source_id, p_chunks jsonb, p_content_hash, p_pages, p_bytes, p_language, p_now)` → `(chunk_count, content_changed)`(대목 지우기 · 넣기 · 자료 줄 고치기 한 트랜잭션, 대목 ≤ 2000) — 모두 service_role 만. `beds24_tick_if_needed()` 다시 정의(참고 자료 다시 읽기 대상도 할 일로 봄, 나머지는 E1 본문 그대로).
- 버킷 `knowledge-sources`(비공개 · 20MB · pdf/docx/txt/jpg/png). 사람 정책은 읽기만 — 올리기는 서버의 서명 올림 주소, 지우기는 service_role. 타입 `src/types/database.ts` · 조직 소유 표 목록 `src/lib/org-scope/owned-tables.generated.ts`(4개 추가). 역할 시험 `scripts/dev/ai-msg-e2-role-sim.sql`(158개).
- **회사 한도 트리거** `knowledge_sources_limits`(BEFORE INSERT · UPDATE OF organization_id, kind, pages, bytes → `knowledge_sources_enforce_limits()`): 회사 advisory xact lock(`hashtextextended('ai_reference_limits:'||org, 0)`) 안에서 다른 줄을 세어 파일 수 · 회사 쪽 · 회사 바이트 · 파일당 쪽/바이트 · 링크 수 판정. 늘어나는 값만 본다(줄이기 · 상태 고치기는 통과). 거절 = P0001 · message 한도 키(`file_too_large|file_too_many_pages|files_full|bytes_full|pages_full|links_full`) · detail `ai_reference_limit`. 설정 줄이 없으면 칸 기본값.
- **실행 항목 트리거** `ai_import_job_items_missing_source`(BEFORE INSERT · UPDATE OF source_id → `ai_import_job_items_drop_missing_source()`): 그 회사에 없는(지워진 · 다른 회사) 자료 id 는 `source_id` 를 null 로 — 묶음 넣기가 외래 키로 통째로 실패하지 않게.
- **`knowledge_source_sweeps`** (새 표, service_role 전용): `organization_id`(cascade) · `run_date`(회사 날짜) · `started_at` · `finished_at` · `removed_count`. PK `(organization_id, run_date)` — 하루 정리 잡기. 판정 함수 `ai_reference_sweep_due_organizations(p_limit default 5)` → `(organization_id, run_date)`: 파일 자료 줄이나 버킷 파일이 있는 회사 · 회사 시간 06:00 지남 · 오늘 줄 없음(AI 꺼짐과 무관). `beds24_tick_if_needed()` 도 이 대상을 할 일로 본다.
- **AI 예산 합**: `guest_reply_assist_cost_since_org` · `guest_reply_assist_cost_since` 를 다시 정의 — 기존 두 합에 `ai_runs` 의 `kind = 'kb_extract'` · `eval_set_id is null` · `cost_micro_usd > 0` · 기간 안 줄을 더한다(인자 · 권한 · 보안 설정 그대로). 부분 인덱스 `ai_runs_kb_extract_cost_idx (created_at)`. `ai_runs.kind` check 는 이미 `kb_extract` 를 허용.

## 2026-12-16 AI 손님 메시지 E2 판정 반영 (`202701070101_ai_msg_e2_decisions`, **로컬만 적용 · 운영 미적용 · 커밋 전**)

설명 · 규칙 51a §10-13 「판정 반영」.

- **`knowledge_sources`** 새 칸: `mask_fingerprint text`(대목을 가릴 때 쓴 회사 비밀값 묶음의 sha256, check `knowledge_sources_mask_fingerprint_check` hex64) · `remask_requested_at timestamptz`(비밀값 원천이 바뀐 시각 — 트리거가 찍고 서버가 비움). 부분 인덱스 `knowledge_sources_remask_idx (organization_id) where remask_requested_at is not null`. 한도 트리거 대상 칸이 아니다.
- **트리거** `access_codes_request_remask`(AFTER INSERT · DELETE — 값(`vault_secret_id`) 있는 줄만 · UPDATE OF `vault_secret_id`, `organization_id`) · `property_operation_infos_request_remask`(AFTER INSERT · UPDATE · DELETE — UPDATE 는 `shared_access` · `room_access` · `guest_info` 의 `wifiName` · `wifiPassword` · `canonical_name` · 회사가 바뀔 때만) → `knowledge_sources_request_remask()`(security definer · `search_path ''`): 바뀐 줄의 회사(고치기에서 회사가 바뀌면 둘 다) `knowledge_sources` 모든 줄에 `remask_requested_at = greatest(기존 + 1µs, clock_timestamp())` — **뒤로 가지 않음**(서버의 「요청 ≤ 본 시각이면 비움」이 새 요청을 지우지 않게). 같은 트랜잭션이 이미 찍은 줄은 다시 쓰지 않음.
- **`knowledge_sources_set_updated_at` 다시 만듦**: WHEN 조건 — `remask_requested_at` · `mask_fingerprint` · `updated_at` 밖의 칸이 바뀔 때만 `updated_at` 을 바꿈(찍기 · 지문 저장은 「방금 고침」이 아님).
- **함수**: `ai_reference_remask_due_organizations(p_limit default 5)` → `(organization_id)` · `ai_reference_finish_remask(p_organization_id, p_source_id, p_mask_fingerprint, p_remask_requested_at)` → boolean · `ai_reference_replace_chunks` 에 `p_mask_fingerprint` · `p_remask_requested_at`(기본 null, 옛 8인자 판 drop) · `beds24_tick_if_needed()` 다시 정의(다시 가리기 대상 포함). 모두 service_role 만.
- **인덱스** `ai_runs_org_prompt_hash_idx (organization_id, prompt_hash) where prompt_hash is not null` — 「자료와 다름」 비교 결과 캐시(`prompt_version = 'reference_compare_v1'`)를 회사 · 프롬프트 해시로 찾기.
- 버킷 `knowledge-sources` 의 사람 읽기 정책 drop — 사람 정책 0개. 역할 시험 `scripts/dev/ai-msg-e2-role-sim.sql` 189개.

## 2026-12-16 AI 손님 메시지 묶음 F — 세팅 마법사 · 시험 채팅 (`202701110101_ai_setup`, **운영 적용 2026-12-17 · 커밋함 · 푸시 전**)

설명 · 액션 계약은 51a §12. **순서: 마이그레이션 먼저, 앱 배포는 그다음** — 코드가 먼저 나가면 새 칸 · 켜짐 줄이 없어 이미 쓰던 회사의 초안이 멈춘다.

- **`ai_org_settings`** + `setup_step smallint not null default 0`(check 0~6) · `setup_completed_at` · `profile_saved_at`(null = 회사가 말투 · 서명을 정한 적 없음 → 초안 지시문에 아무 줄도 넣지 않는다. `tone` 기본값 polite 와 「골라서 polite」를 이 칸으로 가른다).
- **백필**: 실제 모델 비용 · 토큰이 남은 초안 기록(`guest_reply_assist_events`) · 후보 추출 실행 · `ai_runs`(초안 · 자동 · 분류 · 번역, 평가 · `fake` 제외)가 있는 회사 → `enabled = true` · `setup_step = 6` · `setup_completed_at = now()`(세팅을 시작한 적 없는 줄만, `paused_at` · `profile_saved_at` 은 그대로). 동의 줄은 만들지 않는다. 지식 항목만 있는 회사는 빼고, 적용 전 대상 보기 SQL · 되돌리기 8단계는 마이그레이션 머리에 있다.
- **`ai_consents`** 유일 `ai_consents_active_key (organization_id, kind, text_version) where revoked_at is null`.
- **`ai_import_jobs`** + `total_count` · `processed_count` · `cursor_at`(최근 → 옛날로 읽는 자리). 지난 대화는 기간 필수(check `ai_import_jobs_past_range_check`), 지난 대화 · Beds24 가져오기를 합쳐 회사마다 도는 것 하나(유일 `ai_import_jobs_import_active_key`). 지난 대화 줄의 `failed_count` 는 진행 없이 잇따라 이은 횟수(새 칸 없음): 이을 때 +1, 묶음이나 구간이 나아가면 0, 5번을 쓰고도 못 나아가면 `failed`.
- **`ai_runs.kind`** + `test_chat`. 부분 인덱스 `ai_runs_reserved_cost_idx`(옛 `ai_runs_kb_extract_cost_idx` 대신). AI 비용 합 두 함수가 `kb_extract` · `test_chat` 을 센다.
- **함수**(모두 service_role 만): `ai_run_reserve(org, kind, since, org_cap, platform_cap, reserve)` → 예약 줄 id, 한도를 넘으면 null(초안 예약과 같은 잠금) · `ai_past_conversation_counts(org, from, to)` → `(conversations, staff_replies)`(직원 답 부분 색인 `guest_messages_org_staff_host_sent_idx` 로 색인만 읽기, `202701190101`) · `ai_kb_import_due_organizations` 다시 정의(켜짐 · 안 멈춤 · 동의 둘 다 · `consent_required` · `ai_disabled` 다시 하기 + 2분 넘게 끊긴 지난 대화 이어 하기 — 이 줄은 `run_date` 가 null 이고 매일 가져오기로 넘어가지 않는다. 하루 넘은 줄도 돌려줘 앱이 닫는다) · `ai_reference_refresh_due_organizations` 다시 정의(안 멈춤 · 국외 처리 동의 추가, `ai_disabled` · `consent_required` 다시 하기).
- `log_platform_access_view` 화면 종류 목록에 `ai`(`/admin/ai/…`).

## 2026-12-17 AI 동의 거두기 · 멈추기 (`202701120101_ai_consent_revoke`, **운영 적용 2026-12-17**)

규칙은 51a §12-4. **순서: 마이그레이션 먼저, 앱 배포는 그다음**(먼저 들어가도 지금 앱은 그대로 돈다).

- **`ai_consents`** + `revoked_by uuid`(거둔 사람). 동의 줄은 지우지 않고 `revoked_at` · `revoked_by` 만 적는다.
- **`ai_consent_withdrawn(p_organization_id, p_kind)`** → boolean: 거둔 줄이 있고 유효한 줄이 없음. 동의 기록이 한 번도 없는 회사는 false.
- **`ai_consent_revoke(p_organization_id, p_kind)`** → `(changed, revoked_at, deleted_pairs, deleted_candidates)`. 회사별 advisory 잠금 안에서 거두기 + 해외 처리면 `paused_at` + 지난 대화면 `guest_reply_pairs` 전부와 승인 전 `knowledge_candidates`(`source = 'past_conversation'`) · 추가 전 `guest_reply_candidates`(출처 칸 없음) 지우기, 이미 승인 · 추가한 후보의 지난 대화 흔적 비우기(칸 목록은 51a §12-4) + 돌던 `ai_import_jobs` 닫기(`consent_required`).
- **지난 답장 정리(2026-12-22 · `202701280101`, 운영 적용 2026-12-22)**: 새 칸 없이 `knowledge_candidates.draft_body` 에 `review_state` · `review` · `review_keep` · `review_attempts` · `building_hint`(모양은 51a §10-17). AI 가 제외한 줄 = `status dismissed` · `decided_by null` · `review_state excluded`. `ai_consent_revoke` 는 승인된 지난 대화 후보에서 이 다섯 칸도 비운다.
- **트리거** `ai_past_material_guard_insert()` · `ai_past_material_guard_reopen()`(위 세 표): 거둔 회사의 새 지난 대화 줄은 말없이 버린다(예외가 없어 옛 앱의 묶음 쓰기가 통째로 실패하지 않는다). 승인 · 추가를 되돌리는 것은 `55000 consent_required` 로 거절해 승인한 답을 지킨다.
- **`ai_setup_finish(p_organization_id)`** → boolean: 동의 확인과 켜기를 거두기와 같은 advisory 잠금(shared) 안에서 한 번에.
- **`ai_reference_remask_due_organizations`** 다시 정의: 해외 처리를 거둔 회사는 뺀다.
- **`ai_org_set_paused`** 다시 정의: 해외 처리를 거둔 채면 다시 켜기를 `55000 consent_required` 로 거절. → 2026-12-24 `202702050102`(운영 적용 끝): 거둔 채뿐 아니라 동의 기록이 없는 회사도 거절 — 살아 있는 해외 처리 동의(`revoked_at is null`, 옛 판도 됨)가 있어야 켠다.
- **`ai_kb_import_due_organizations`** 다시 정의: 매일 가져오기는 해외 처리 동의만 본다(위 묶음 F 의 「동의 둘 다」를 대신함).

## 2026-12-18 0-J J6c 1단계 — 옛 역할 없이 동작 (`202701180101_j6c_trainer_employment_data` · `202701180201_j6c_role_free_functions`, **운영 반영 끝 `dff0cf26` · 2026-12-18**)

계획 · 진행은 `17-appendix/17g-J6c-role-removal.md` §4 1단계. **아무것도 지우지 않는다** — 표 · 칸 · enum 그대로(`memberships.role` · `invite_codes.default_role` 은 NOT NULL 그대로, 지우기는 3단계). 적용 순서 0101 → 0201, 앱보다 먼저.

- **데이터(0101):** 활성 현장 관리자(`field_manager`)를 교육 담당으로 — `cleaning_staff_profiles` 는 (회사, 배정하는 사람 `owner_id`, 직원) 한 줄이라
  배정할 수 있는 사람(`cleaning.assign`) + 이미 설정 줄이 있는 배정자마다 `trainer = true`(`on conflict … do update … where trainer is distinct from true`).
  이력이 하나도 없는 아르바이트(활성 · 초대됨 · 정지)에게 `employment_type_history` 시급 열린 줄 하나(시작 = 합류일, 회사 시간대 날짜 · 기록자 = 그 회사에서 고용 형태를 바꿀 수 있는 활성 멤버).
  끝에서 세 상태의 아르바이트 중 「회사 날짜 오늘을 덮는 이력 줄」이 없는 사람이 남으면 멈춘다(raise exception — 기록자가 없는 회사 등).
- **0201 처음 확인:** 같은 조건을 먼저 보고 남은 사람이 있으면 멈춘다(`apply 202701180101_… first`) — 0101 없이 0201 만 올라가지 않는다.
- **`default_role_for_tier(org_tier, text)`** → `organization_role`(새, immutable): 어드민 → `office_admin` · 매니저 → `field_manager` · 스태프 → 시급이면 `part_time_staff`, 아니면 `staff`.
- **`default_team_kind_for_tier(org_tier)`** → `team_kind`(새): 어드민 → 사무, 나머지 → 현장. 옛 `default_team_kind_for_role` 은 남김(부르는 곳 없음).
- **트리거 `memberships_a_fill_role_tier`**(BEFORE INSERT OR UPDATE, `memberships_fill_role_tier()`): 역할이 비면 단계 + 그 사람의 가장 최근 고용 이력에서,
  단계가 비면 역할에서 채운다. 고치기(UPDATE)에서 단계만 바뀌고 역할이 그대로인데 그 역할의 기본 단계(`default_tier_for_role`)가 새 단계와 다르면
  역할을 새 단계 + 고용 이력에 맞춘다(아르바이트 → 매니저 단계 = `field_manager`). 새 단계와 이미 맞는 역할(어드민 단계 `owner` 등)은 그대로. 이름 순으로 `memberships_default_team` · `memberships_fill_tier` 보다 먼저 돈다(Postgres 는 같은 시점 BEFORE 트리거를 이름 순으로 부른다 — 마이그레이션 끝 확인이 켜진 BEFORE ROW 트리거를 실제 순서로 늘어놓고 세 트리거의 앞뒤를 본다).
- **`memberships_default_team()`**: 기본 팀 종류 = 단계(위 도우미). 매니저 단계의 옛 CS 담당 새 멤버는 사무 → 현장.
- **`member_employment_type`**: 그날 유효한 이력이 없으면 `salaried`(역할로 짐작하지 않음).
- **`invite_codes_tier_guard`** · **`join_organization_with_invite_code`**: 역할 없이 만든 코드는 단계 + 고용 형태로 `default_role` 을 채운다(단계도 없으면 `invite_tier_required`). 합류 역할 = 코드 역할, 비면 단계에서.
- **`apply_membership_change`** 인자 8개: `p_expected_role` 생략 가능(기본 null) · `p_expected_tier` · `p_expected_status` 추가(다르면 `stale`). 옛 6인자 판 삭제.
- **`approve_annual_leave_request_atomic`**: `p_approved_role` · `p_override_reason` · `p_expected_used_days` 기본 null(인자 목록 · 판 그대로).
- 되돌리기 `scripts/dev/j6c-1-rollback.sql`(데이터는 그대로) · 시험 `scripts/dev/j6c-1-role-sim.sql`(로컬 · rollback). `src/types/database.ts` 는 2단계에서 다시 만든다(지금 앱이 쓰는 인자는 그대로라 타입 영향 없음).

## 2026-12-18 0-J J6c 2단계 — 앱이 옛 역할을 읽지 않음 (업무 데이터 묶음, 스키마 변경 없음 · 커밋 전)

- 사람 이름표 · 판정은 `memberships.tier` · `team_id → teams.kind` · `employment_type_history`(날짜별) · `platform_admins`(개발자 표시)만 읽는다 — `src/lib/member-descriptor-server.ts` `loadMemberDescriptors`. `memberships.role` 은 앱이 고르지 않는다(값은 1단계 호환 트리거가 단계에서 채움).
- 고용 형태: 이력 줄이 없으면 `salaried`(DB `member_employment_type` 과 같음). 연차 · 공지 대상 · 청소 배정 비교표 모두 같은 규칙.
- `cleaning_staff_profiles.trainer` 값만이 교육 담당(현장 관리자 역할 기본값 없음).
- `announcements.target_roles` 는 앱이 쓰지 않는다(DB 기본값 `'{}'`). `annual_leave_requests.approved_role` 은 승인 RPC 에 `p_approved_role` 을 넘기지 않아 null.
- 서버 · 권한(slice A): `memberships.role` · `invite_codes.default_role` 은 앱이 고르지도 쓰지도 않는다(트리거가 채움). `capability_roles` · `membership_permission_overrides` 는 앱이 읽지 않는다 — 3단계에서 지움.

## 2026-12-21 알림 채널 = 받는 사람 (0-I ①) — `202701220101` · `202701220102` · `202701220103` · `202701220104` (**운영 적용 전**)

채널(회사가 연결한 받는 곳)마다 받을 사건을 고른다. 코드에 박힌 「이 사건은 이 자리로」 표는 없다 — 전부 회사 데이터. 설계: 문서 56 §9 · §10, 보내기: `src/lib/notification-channels/*` · `src/lib/notifications/slack-sender.ts`.

| 표 | 무엇 | 칸 · 규칙 |
| --- | --- | --- |
| `notification_channels` | 회사의 받는 곳 한 줄(메신저 중립) | `organization_id`(cascade) · `provider`(지금 `slack` 만 — 새 메신저는 체크에 값 추가) · `provider_ref`(그 연결 안의 자리 이름, 비밀 아님. Slack = `organization_slack_targets.target` 과 같은 값: `ops_alert` · `daily_report` · `automation.<키>`) · `display_name`(null 가능, ≤80) · `include_booking_details`(boolean not null default false — 「예약 정보 포함」, `202701260101`) · `created_at` · `updated_at`. 고유 (`organization_id`, `provider`, `provider_ref`) · (`id`, `organization_id`). 토큰 · 웹훅 주소는 여기 없다(`organization_secret_refs`). |
| `notification_channel_subscriptions` | 채널 × 사건 한 줄 = 그 채널이 그 사건을 받는다 | `organization_id` · `channel_id`(외래 키 (`channel_id`, `organization_id`) → 채널, cascade — 다른 회사 채널을 가리킬 수 없다) · `event_key`(카탈로그 키 꼴 `notification_event_key_ok`) · `building_ids uuid[]`(빈 배열 = 모든 건물, ≤200. 값이 있으면 그 건물 사건만 — 건물을 모르는 사건은 안 간다) · `locale`(`ko`/`ja`/`en`, null = 회사 기본 언어) · `conditions jsonb`(아래) · `created_at` · `updated_at`. 고유 (`organization_id`, `channel_id`, `event_key`). 색인 (`organization_id`, `event_key`). |

- **조건(`conditions`)** — AND 만, 아는 키만: `channels`(예약 경로 묶음 `airbnb`/`booking`/`direct`/`other`, 1~4개) · `minNights`/`maxNights`(정수 1~365) · `minAmount`/`maxAmount`(0 이상, 회사 통화). 빈 객체 = 항상. DB 함수 `notification_channel_conditions_ok(jsonb)` 와 앱 `validateChannelConditions`(`src/lib/notification-channels/model.ts`)가 같은 규칙 — 한쪽을 바꾸면 다른 쪽도(시험 `notification-channels-sql.test.ts` 가 대조). 조건은 예약 사건(`reservation.*`)에만 저장할 수 있다. 조건이 걸렸는데 예약 사실을 못 읽으면 보내지 않는다.
- **어떤 사건을 걸 수 있나** — 카탈로그 `channelEligible`(`src/lib/notifications/catalog.ts`). 본인 · 개인에게만 가는 사건(연차 결과 · 내 주문 처리 · 할 일 · 멘션 · 아침 요약 · 공지 등 24개, `CHANNEL_EXCLUDED_KEYS`)은 걸 수 없다. DB 는 키 꼴만 보고, 걸 수 있는지는 서버 액션 · 퍼뜨리기 · 보내기 세 곳이 다시 본다.
- **대기열 키 바꿈(`202701220102`)** — `notification_slack_queue` 에 `channel_id`(not null, 외래 키 (`channel_id`, `organization_id`) cascade) · `dedupe_key`(1~200자) 추가. 고유 키가 (`organization_id`, `event_key`, `source_id`) → **(`organization_id`, `channel_id`, `event_key`, `dedupe_key`)** = 채널마다 한 번. `target` 은 더 쓰지 않아 null 허용(옛 줄 보존), `source_id` 도 null 허용(원본 id 가 없는 회사 단위 사건). 있던 줄은 그 회사의 (`slack`, `target`) 채널 줄을 만들어 옮기고 키는 넘김 = `ai_handoff:<id>`. 표 · RPC 이름(`notification_slack_*`)은 이미 적용된 이름이라 그대로.
- **넘김 다시 채우기** `notification_slack_handoff_refill` — 돌려주는 줄에 `channel_id` 추가. 판정이 「운영 알림 자리가 연결됐나」에서 「그 사건을 건 채널(건물 범위가 맞는 것) 중 줄이 없는 짝」으로 바뀜. 조건(`conditions`)이 걸린 구독은 채우지 않는다(퍼뜨리기와 같은 규칙 — 넘김에는 볼 예약 사실이 없다). 줄이 있어도 `skipped` 이고 이유가 `slack_source_closed`(닫혀서 건너뜀)면 다시 후보다(다시 열린 넘김) — 받는 곳 없음(`slack_not_configured`) · 구독 끔 · `sent` · `failed` · 가는 중인 줄은 아니다.
- **줄 되살리기** — 고유 키는 영구라 같은 키가 다시 오면 새 줄이 생기지 않는다. 퍼뜨리기(`fanOutToChannels`)는 그때 **출처가 닫혀서 건너뛴 줄**(`status = skipped` · `last_error = slack_source_closed`)만 `queued` · 시도 0 으로 되돌린다 — 닫혔다 다시 열린 사건. **보내기에 실패한 줄(`failed`) · 받는 곳이 없어 건너뛴 줄 · 구독이 없어 건너뛴 줄 · `sent` · `sending` 은 되살리지 않는다**: 상태 점검 경보는 10분마다 같은 키로 다시 들어오고(정합 실패 · 가격 실패 · 가격 멈춤은 키에 알림 칸이 없어 끝없이), 되살리면 고장 난 받는 곳을 계속 두드린다. 다시 보내야 할 때는 새 알림 칸이 새 키 = 새 줄을 만든다. 표시 값은 `QUEUE_SKIP_SOURCE_CLOSED`(`src/lib/notification-channels/model.ts`) 한 곳 — 보내기 판정 · 퍼뜨리기 · 다시 채우기 · SQL 글자가 같고 시험이 대조한다.
- **키 접기** — `cleaning.overdue` · `attendance.late` 는 사람마다 한 번씩 들어오지만 채널 키는 `<사건>:<날짜>[:<건물 id>]` 하나(`channelDedupeKey`, `CHANNEL_DAILY_FOLD_EVENTS`). 본인 사본(`payload.audience = "self"`)은 퍼뜨리지 않는다. 원본이 `skipChannels` 를 넘기면 채널에만 넣지 않는다(직원 알림은 그대로) — 지금 쓰는 곳은 당일 취소의 「방금 취소(24시간)」 판정 하나.
- **퍼뜨리기 전 확인** — 그 사건의 회사 기능이 꺼져 있으면 넣지 않는다(설정 화면의 `eventAvailable` 과 같은 출처 표). 채널에 보낼 길(봇 토큰 비밀 · 그 자리의 회사 웹훅 비밀)이 하나도 없으면 줄을 만들지 않고 `skipped_not_connected` 로그. 읽기 오류는 「보낸다」 쪽으로 본다.
- **있던 설정 옮기기(`202701220103`, 데이터만 · on conflict do nothing)** — **같은 Slack 채널을 가리키던 자리 여럿은 알림 채널 하나로 모은다**(남길 자리 순서: ① 이미 그 Slack 채널의 알림 채널이 된 자리 → ② 제품이 정한 자리 `ops_alert` → `daily_report`(켜져 있고 죽은 상태가 아닌 것만) → ③ 자리 이름 순서. 구독은 합쳐지고, 같은 사건이 겹치면 회사 기본 언어 쪽 한 줄. 바뀌는 것은 구독이 달리는 알림 채널뿐 — 자리 줄 · 자동화 작업 · 자동화 받는 곳 · 업무일지 설정은 읽기만 하고 건드리지 않아, 모인 쪽 자리를 쓰던 정시 발송 · 업무일지는 그대로 간다. 웹훅만 있는 자리는 Slack 채널 id 를 몰라 모으지도 막지도 않는다). ① 켜져 있는 이벤트형 자동화의 받는 곳 → 채널 `automation.<채널 키 소문자>` + 구독(`cancel_alert` → `reservation.cancelled` · `reservation.same_day_cancel`, `same_day_alert` → `reservation.same_day_new`, `failure_alert` → `system.automation_failed` · `system.health_alert`). 언어: 받는 곳 언어에 회사 기본 언어가 있으면 null, 없으면 첫 언어(한 채널 여러 언어는 한 언어가 된다). ② 실패 알림 받는 곳이 없던 회사(자동화를 하나라도 켠 회사)의 운영 알림 자리 → 시스템 사건 두 개. ③ 회사가 연결한 운영 알림 자리 → `guest_message.ai_handoff`. 서버 환경변수로만 있는 받는 곳은 DB 에 흔적이 없어 옮기지 못한다. `automation_jobs` · `automation_destinations` 줄은 지우지 않는다. **뺀 건물 이어 주기**: `cancel_alert` · `same_day_alert` 의 `settings.excludedProperties`(건물 정규 이름 · 키 · id 어느 것이든)가 있으면 구독의 `building_ids` = 그 회사의 지금 건물 − 뺀 건물. 뺀 건물이 없으면 `{}`(전체), 전부 뺐으면 그 구독을 만들지 않고, 남은 건물이 200개를 넘으면 `{}`. **다시 돌리기 막기**: 구독 표에 줄이 하나라도 있으면 데이터 옮기기를 통째로 건너뛴다 — 회사가 지운 채널 · 구독이 되살아나지 않는다(틱 함수 다시 만들기는 몇 번 돌려도 같다).
- **바깥 채널 id(`notification_channels.external_id`) — 같은 Slack 채널은 회사 안에서 알림 채널 하나.** 그 자리(`provider_ref`)가 가리키는 바깥 채널 id 의 사본(null 가능, `^[A-Za-z0-9_.:-]{1,64}$`). 부분 고유 색인 `notification_channels_external_key` (`organization_id`, `provider`, `external_id`) where not null. 「연결」 칸을 따로 두지 않은 이유: 회사마다 메신저 연결은 하나라(`organization_integrations` 의 Slack 워크스페이스 하나) 연결 = `provider`. 자리 표(`organization_slack_targets`)에 유니크를 걸지 않은 이유: 자리는 알림 채널이 아닌 기능(업무일지 · 자동화 받는 곳)도 쓰고 그쪽은 여러 자리가 같은 Slack 채널을 가리키는 것이 정상이며, 이미 적용된 표다. 값은 트리거가 맞춘다 — `notification_channels_bind_slot`(올릴 때 자리에서 id 를 가져오고, 이름이 비었으면 `#채널이름` 으로 채움 — `notification_channel_auto_name`) · `organization_slack_targets_sync_channel`(자리의 채널이 바뀌면 같은 문장 안에서 따라옴. 자동으로 붙였던 이름만 새 이름으로 바꾸고 사람이 적은 이름은 그대로. 자리가 지워지면 id 만 비움). 겹치면 23505 → 액션 코드 `already_added`.
- **예약 정보 포함(`include_booking_details`, `202701260101` · `202701260102`, 운영 적용 전)** — 채널마다 켜고 끄는 칸. **기본 꺼짐**(새 채널 · 새 회사는 손님 정보가 채널로 나가지 않는다). 켜진 채널이 예약 알림 세 사건(`reservation.cancelled` · `reservation.same_day_cancel` · `reservation.same_day_new`, `RESERVATION_ALERT_EVENTS`)을 받을 때만 예약 카드(건물 · 방 · 손님 이름 · 숙박 날짜 · 인원 · 금액 · 예약 경로 · 채널 예약 번호 · 예약 바로가기)로 나가고, 그 밖의 사건과 꺼진 채널은 짧은 글(고정 제목 + 방 코드 · 날짜 + 대시보드 링크) 그대로다. 전화번호 · 손님 글은 켜도 나가지 않는다. 금액은 회사 통화(`organizations.currency_code`), 취소 시각은 회사 시간대, 언어는 구독의 발송 언어 → 회사 기본 언어. 쓰기는 `setNotificationChannelIncludeBooking`(service role)만 — 로그인한 사용자는 이 표에 SELECT 만 있다(05). **예전 카드 채널 켜기(`202701260102`, 데이터만 · 한 번)**: 아래 둘을 모두 만족하는 Slack 알림 채널만 켠다 — ① 예약 알림 세 사건(`reservation.cancelled` · `reservation.same_day_cancel` · `reservation.same_day_new`) 중 하나라도 구독한다(`reservation.new` 같은 다른 예약 사건만 건 채널은 아님). ② 출처 확인: 같은 회사에 예전 카드 자동화(`automation_destinations.job_key` = `cancel_alert` · `same_day_alert`)의 받는 곳이 있고, 그 받는 곳이 이 채널의 자리 그대로(`'automation.' || lower(channel_key)` = `provider_ref`)이거나 이 채널과 같은 Slack 채널을 가리킨다(그 자리의 `organization_slack_targets.channel_id` = 채널의 `external_id` — `202701220103` 이 같은 Slack 채널의 자리 여럿을 `ops_alert` · `daily_report` 채널 하나로 모은 경우). 「채널 추가」로 만든 채널 · 화면에서 예약 사건을 새로 건 채널은 ②가 없어 꺼짐 그대로다. 회사 id · 이름은 쓰지 않고 규칙으로만 고른다. 다시 돌려도 같은 결과지만, 배포 뒤 회사가 직접 끈 채널을 다시 켤 수 있으니 한 번만 적용한다. **배포 순서: `202701260101`(칸)을 운영 DB 에 먼저 적용한 뒤 코드를 배포한다** — 보내기 · 설정 화면의 채널 읽기가 새 칸을 select 하므로 칸이 없으면 채널 알림 · 설정 화면이 읽기 오류가 난다. `202701260102` 는 `0101` 뒤, 코드 배포 앞뒤 어느 쪽이든(배포 전이 카드가 끊기지 않는다). 방 이름은 회사 데이터의 방 이름 그대로(건물 부분만 보내는 언어로) — 청소 명단의 방 코드 접두어는 채널 카드에 쓰지 않는다. 화면 데이터는 `NotificationChannelView.includeBookingDetails`.
- **이름** — 화면에 자리 키(`ops_alert` · `automation.xxx` · `CH_C0123…`)를 내지 않는다. `loadNotificationChannelSettings` 는 `displayName`(적은 이름 → `#채널이름` → 빈 글) + `presetKey`(`"ops_alert"` · `"daily_report"` · null — 화면이 번역하는 고정 키)를 준다. 자동화 받는 곳 목록(`listOrgAutomationChannels`)은 「채널 추가」가 만든 자리(`automation.ch_<id>`)를 내지 않는다.
- **저장 함수(`202701220104`)** — `notification_channel_save_options(p_organization_id, p_channel_id, p_building_ids, p_scoped_event_keys, p_locale) returns integer`(그 채널의 구독 전부: 건물은 `p_scoped_event_keys` 에 든 사건에만 · 나머지는 빈 배열, 언어는 전부, 조건은 그대로 — 바뀐 줄 수) · `notification_channel_enable_event(p_organization_id, p_channel_id, p_event_key, p_building_ids, p_locale) returns boolean`(구독을 만들거나 같은 줄의 건물 · 언어를 고침 — 새로 만들었으면 true). 둘 다 한 거래 · 그 회사 안에서만(05 「알림 채널」).
- **자동화 틱** `automation_tick_if_needed` — 깨우는 조건이 정시 발송 두 가지(`daily_report` · `cleaning_list`)의 `next_wake_at` + 10분마다(상태 점검)로 줄었다. 취소 · 당일예약 때문에 매 분 깨우지 않는다.
- **새 카탈로그 사건** — `system.automation_failed` · `system.health_alert`(P2 · 잠금 · `automation.manage`) · `reservation.cancelled`(P3). 모두 묶음 「기타」.
- **코드와 같이 나가야 한다** — 새 코드는 `channel_id` · `dedupe_key` 를 쓰고, 옛 코드는 `target` not null 을 기대한다. 마이그레이션 3개 적용과 배포를 같은 창에서.

## 2026-12-23 설비 체크표 · 겹쳐 읽기 (`202701300101_ai_kb_equipment`, 51a §10-18, **로컬만 적용 · 운영 적용 전 · 커밋 전**)

배포 순서: **마이그레이션 먼저, 코드 나중.** `ai_kb_search` 의 새 인자는 기본값이 꺼짐이라 지금 배포된 코드는 그대로 동작한다. 모든 표는 `organization_id`(→ organizations, cascade)를 갖고 건물 · 객실 · 자료는 `(id, organization_id)` 묶음 외래 키(cascade)라 다른 회사 줄을 가리킬 수 없다.

- **`equipment_kinds_custom`** (새 표): 회사가 더한 설비. `key`(`custom_[a-z0-9]{6,24}`, 회사 안 유일) · `level`(`building|room`) · `name jsonb`(언어별 이름) · `created_by`. 기본 설비 5개(elevator = 건물 · safe · washer · dryer · netflix = 객실)는 표에 없고 코드(`equipment-model.ts`)에, 이름은 `src/lib/kb-equipment-i18n.ts` 에 있다.
- **`equipment_values`** (새 표): 사람이 정한 값. `kind_key` · `building_id` 또는 `room_id`(둘 중 정확히 하나) · `value`(`present|absent`) · `updated_by` · `updated_at`. 유일: `(org, kind_key, building_id)` · `(org, kind_key, room_id)`. 줄이 없으면 「확인 안 됨」.
- **`equipment_findings`** (새 표): AI 가 자료 · 리스팅에서 읽은 값. `source_kind`(`reference|listing`) · `source_id`(→ knowledge_sources, cascade — 자료를 지우면 같이 사라짐) 또는 `listing_id`(숫자 4~24자리) · `kind_key` · 건물 / 객실 · `value` · `quote`(자료 글에 그대로 있는 대목, 500자) · `title`. 사람 값을 덮지 않는다.
- **`equipment_fill_runs`** (새 표): 자료 / 리스팅 하나의 마지막 자동 채우기. `status`(`running|done|failed`) · `fill_key`(자료 내용 해시 + 설비 목록 + 닿는 건물 · 객실 + 지시문 판 — 같으면 모델을 다시 부르지 않는다. 설비나 객실이 늘면 키가 달라져 다시 읽는다) · `filled` · `conflicts` · `error_code` · `started_at` · `finished_at`. 자료마다 · 리스팅마다 한 줄(부분 유일 색인). 리스팅 링크 목록도 이 표의 `listing` 줄이다.
- **값 정하는 순서(코드 `resolveEquipmentCell`)**: 사람 값 › AI 값(자료끼리 다르면 「엇갈림」으로 비움) › 확인 안 됨. 한 실제 객실(같은 `opsUnitRoomKey`)의 방 번호들은 한 칸으로 읽고, 쓸 때는 모든 방 번호에 같이 쓴다.
- 함수 **`ai_kb_search(…, p_limit, p_layered boolean default false)`** — 9번째 인자 추가(8 인자 함수는 지우고 다시 만듦 · 권한 다시 줌). `false` = 지금처럼 주제마다 가장 좁은 범위 한 줄. `true` = 같은 주제의 회사 · 건물 · 객실 줄을 함께 돌려준다(한도는 주제 단위로 잘라 층이 갈라지지 않는다. 초안 · 자동 판단 · AI 테스트가 씀. 프롬프트가 「좁은 쪽이 이긴다」를 적는다).
- 새 함수 **`ai_kb_undo_approve_many(p_organization_id, p_actor, p_item_ids uuid[], p_candidate_ids uuid[], p_window_seconds int = 600)`** → `(status, item_ids, room_ids)` — 여러 객실에 한 번에 승인한 것을 한 트랜잭션으로 되돌린다(항목 지우기 + 후보 `pending` 으로). 묶음은 함수가 찾는다(같은 `source_ref` + `approved_at`) — 일부 id 만 받아도 전부 되돌린다. `invalid`(객실 범위가 아니거나 같은 승인 묶음이 아님) · `not_found` · `already_decided` · `forbidden`(승인한 사람이 아님) · `expired` · `ok`.
- 새 함수 **`ai_equipment_set(p_organization_id, p_actor, p_kind_key, p_level, p_value, p_building_ids uuid[], p_room_ids uuid[])`** — 사람 값 여러 칸을 한 트랜잭션으로 쓰기 · 지우기(`p_value` null = 지우기). 모든 id 가 이 회사 것인지 · 설비 단위(건물 / 객실)와 칸이 맞는지 함수 안에서 다시 본다.
- 새 함수 **`ai_equipment_store_findings(p_organization_id, p_source_kind, p_source_id, p_listing_id, p_findings jsonb, p_fill_key, p_filled, p_conflicts, p_content_hash)`** → 저장한 줄 수 — 자료 하나가 말한 값을 통째로 바꾸고 실행 줄을 `done` 으로 닫는다. 읽는 사이 자료가 바뀌었으면 -2(저장 안 함).
- 새 함수 **`ai_kb_approve_rooms(…)`** → `(status, item_ids, conflict_item_id)` — 후보 잡기 · 겹침 검사 · 객실마다 항목 + 글을 한 트랜잭션으로. 하나라도 안 되면 아무것도 안 바뀐다.
- 승인 여러 객실(51a §10-18 결정 9): 새 표 없음. `knowledge_items` 가 객실마다 한 줄, 같은 `source_ref`(`candidate:<ids>`)를 갖는다. 후보의 `item_id` 는 첫 항목.
- `src/types/database.ts`: 표 4개 · `p_layered?` · 함수 4개 반영.

## 2026-12-24 편의시설 — Beds24 설정 · 기본 항목 숨기기 (`202702010101_equipment_beds24_amenities`, 51a §10-18, **운영 적용 끝 2026-12-24**)

배포 순서: **마이그레이션 먼저, 코드 나중.** 표 · 칸 · RLS · 권한은 그대로이고 제약만 넓힌다.

- `equipment_findings` · `equipment_fill_runs`: `source_kind` 에 `beds24` 추가(`source_id` · `listing_id` 둘 다 없음). 실행 줄은 회사에 하나(부분 유일 색인 `equipment_fill_runs_beds24_key`).
- `equipment_kinds_custom`: `key` 가 기본 항목 키이고 `name` 이 `{}` 인 줄 = **회사가 숨긴 기본 항목**. 회사가 추가한 항목(`custom_…`)은 그대로. 기본 항목은 이제 38개이고 코드(`equipment-model.ts`)에 있다.
- `ai_equipment_store_findings`: `beds24` 를 받으면 그 회사의 Beds24 자료를 통째로 바꾼다. 서명 · 실행 권한(service_role)은 그대로.
- `equipment_fill_runs.fill_key`: 리스팅 줄은 `l3:` 로 시작한다. 그 앞머리가 없으면 다시 읽을 리스팅으로 센다.
- `src/types/database.ts` 변경 없음(`source_kind` 의 `beds24` 는 다음 타입 갱신 때).

## 2026-12-24 할 일 · 제안함 — 「선택한 회사」 정책 (`202702020101_selected_org_tasks_suggestions`, PMS 0-F 안 C 2차, **운영 적용 끝 2026-12-24**)

- 표 · 칸 · 권한 · 함수 변화 없음. RESTRICTIVE 정책 `"org selected: <표>"` 10개를 더한다(기존 정책은 그대로 — 좁히기만 한다).
- 회사 칸이 있는 표 8개: `tasks` · `task_occurrence_order` · `task_occurrence_state` · `task_report_schedules` · `staff_suggestions` · `staff_suggestion_comments` · `staff_suggestion_events` · `staff_suggestion_references` — `organization_id = any((select selected_organization_ids()))`.
- 회사 칸이 없는 자식 표 2개: `task_participants` · `task_updates` — 부모 `tasks` 의 회사로 같은 조건(`exists`).
- 머리말 `x-foldy-org` 가 없는 요청은 지금과 같다. 설계 · 확인한 것 · 남은 표는 문서 17 §3-4.
- 적용 · 되돌리기 · 읽기 전용 확인 SQL 은 마이그레이션 머리말에 있다. 앱 배포와 순서 무관.
- `src/types/database.ts` 변경 없음.

## 2026-12-24 편의시설 실시간 신호 (`202702030101_equipment_live_signal`, 51a §10-18, 운영 적용 끝 2026-12-24)

- 함수 `equipment_live_signal()`(SECURITY DEFINER, 실행 권한 모두 회수) + 문장 단위 트리거 12개: `equipment_kinds_custom` · `equipment_values` · `equipment_findings` · `equipment_fill_runs` × INSERT / UPDATE / DELETE.
- 신호는 회사마다 하나 `{ table: <바뀐 표>, eventType: "UPDATE", organization_id }`, private 토픽 `guest-messages:<회사 id>`. 받기 정책은 `202612100102` 의 것을 그대로 쓴다(볼 권한이 `guest_messages.view` 로 같음). publication 에는 넣지 않는다 — 「미확인」으로 되돌리기가 줄 삭제인데 DELETE 는 배달되지 않기 때문.
- 표 · 칸 · RLS · 권한은 그대로. 앱과 적용 순서는 상관없다. 신호가 실패해도 쓰기는 끝난다.

## 2026-12-24 프로젝트 3표 정책 · AI 다시 켜기 · 표 권한 정리 (`202702050101` · `202702050102` · `202702070101`, **운영 적용 끝 2026-12-24**)

- 표 · 칸 변화 없음, `src/types/database.ts` 변경 없음.
- `202702050101_selected_org_projects`: `projects` · `project_participants` · `project_sections` 에 「선택한 회사」 RESTRICTIVE 정책 `"org selected: <표>"`. 자식 2표는 부모 프로젝트의 회사로. 자세히 문서 17 §3-4.
- `202702050102_ai_unpause_requires_consent`: `ai_org_set_paused(…, false)` 는 살아 있는 해외 처리 동의가 있어야 켠다. 멈추기 · 권한 · 반환은 그대로.
- `202702070101_revoke_unused_table_grants`: 브라우저 역할의 쓰지 않는 표 권한 회수 + `postgres` 기본 권한 정리. 새 표는 `revoke all` 먼저 → 필요한 권한만 직접 grant(05 「쓰지 않는 표 권한 정리(2026-12-24)」).

## 2026-12-24 시급 · 고용 형태 이력 보호 (`202702100101` · `202702100102`, **운영 적용 끝 2026-12-24**)

- 표 · 칸 변화 없음. 확장 `btree_gist`(스키마 `extensions`)와 함수 하나, 제약 둘이 늘었다.
- `202702100101_apply_hourly_rate_change`: 시급 바꾸기를 한 거래로 저장하는 `apply_hourly_rate_change(…) → jsonb`. 시작일 이후 줄 지우기 → 걸친 줄을 전날로 닫기 → 새 줄 넣기. 결과 `ok` · `forbidden` · `invalid` · `stale`.
- `202702100102_wage_history_no_overlap`: 두 이력 표에 `*_no_overlap` — 같은 회사 · 같은 사람의 기간(`effective_from` ~ `effective_to`, 양 끝 포함 · 끝이 비면 계속)이 겹치면 23P01. `apply_employment_type_change` 도 새 시작일 이후 닫힌 줄을 정리하고, 빈 날 채우기가 겹치면 `stale`.
- 이력 표에 직접 쓰는 새 코드는 만들지 않는다. 권한은 05, 적용 순서 · 되돌리기는 07.

## 2026-12-24 웹훅 채널 (0-I D) — `202702060101_notification_webhooks` (**운영 적용 끝 2026-12-24 · 코드 `72713456` main 배포**)

설계 [56b](../product/56b-webhooks.md), 권한은 [05](05-rls-permissions.md) 「웹훅 채널」. 채널 · 구독 · 조건 · 건물 범위는 위 「알림 채널」 표를 그대로 쓴다.

- `notification_channels.provider` 는 `slack` · `webhook`. 웹훅 줄은 `external_id` 가 비어 있고 `provider_ref` 는 비밀이 아닌 자리 이름(`wh_` + 소문자 · 숫자 8~32자)이다. 예약 정보 포함은 같은 표의 `include_booking_details`.
- URL 과 서명 키는 Vault 에만 있다. `organization_secret_refs.purpose` = `webhook.url.<자리>` · `webhook.secret.<자리>` · `webhook.secret_prev.<자리>`(재발급 뒤 24시간).
- `auth_attempts.action` 에 `webhook_test` 추가 — 테스트 발송의 분당 제한(회사 단위).

| 표 | 무엇 | 주요 칸 |
| --- | --- | --- |
| `notification_webhooks` | 웹훅 채널 하나의 상태(채널과 1 : 1) | `status`(`draft` · `active` · `paused` · `paused_auto`) · `url_host` · `url_last4` · `secret_last4` · `service`(`zapier` · `make` · null) · `paused_reason`(`manual` · `gone_410` · `failing_3d`) · `paused_at` · `failing_since` · `last_success_at` · `secret_rotated_at` · `activated_at`(처음 켜진 때) · `pause_notified_at`(자동 중지를 앱 알림으로 알린 때) |
| `notification_webhook_deliveries` | 발송 대기열이자 기록 | `event_key` · `dedupe_key` · `webhook_id`(재시도 · 재발송에도 같음) · `payload`(20KB 까지) · `status`(`pending` · `retry_wait` · `sent` · `failed` · `not_sent`) · `attempts`(최대 10) · `next_attempt_at` · `last_attempt_at` · `last_response_code` · `last_error`(짧은 코드) · `sent_at` · `lease_token` · `lease_expires_at` · `is_resend` · `resend_of` |
| `notification_webhook_daily_counts` | 회사 × 회사 시간대의 하루 | `local_day` · `delivery_count` · `rejected_count`(한도를 넘어 줄을 만들지 않은 수) |

- **한도**: 회사당 웹훅 5개(`notification_webhook_max_per_org()` — `activated_at` 이 있는 것만 센다), 회사당 하루 10,000건(`notification_webhook_daily_limit()`).
- **보관**: 받는 쪽 응답 본문은 저장하지 않는다. 기록은 30일, 하루 건수는 40일 뒤 지운다. 한 번도 켜지 않은 초안은 30분이 지나면 다음 정리 때 지운다.
- 웹훅 채널이나 회사를 지우면 상태 · 기록 · 비밀값 참조 · Vault 줄이 같이 지워진다.

## 2026-12-24 AI 자동 응답 (`202702080101_ai_auto_reply` · `202702080102_ai_auto_reply_run`, 51d, 운영 적용 끝 2026-12-24)

- 새 표 `ai_auto_building_settings`(회사 · 건물당 한 줄): 켜기 · 뺄 주제 · 운영 시간 · 채널 · 기다리는 시간 · 예약 단계. null = 회사 기본, 줄이 없으면 꺼짐.
- 새 표 `ai_auto_samples`(고객 글당 한 줄): AI 답과 직원 답 비교 결과(`verdict` same · different · null = AI 가 보낸 답) · `reasked`(답을 받은 뒤 24시간 안에 같은 주제를 또 물음) · `difference`(다를 때만: time · allow · price · place · step · other, 이전 줄은 null — `202702120101`, 함수 `ai_auto_reply_record_sample` 에 `p_difference` 추가) · `counted`(점수에 들어가나 — 자동 발송될 수 있었던 답만 true, `202702120102`, 판정 함수 `ai_auto_reply_counts`, 51d §5-10, 2026-12-25 운영 적용) · `staff_message_ids uuid[]`(비교에 쓴 직원 글 id 1~20개, 판정이 있을 때만. null = 예전 줄 · 그대로 보낸 확인 답 · AI 가 보낸 답 — `202702190101`, 함수에 `p_staff_message_ids` 추가 · 그 회사 그 대화의 host 글인지 DB 가 확인, 51d §5-16). 글 원문은 없다.
- 새 표 `ai_auto_replies`(고객 글당 한 줄, `guest_message_id` 유일): 답 본문 · 방식 · 상태 · 보낼 시각 · 이유 · 근거 지문 · 발송 큐 연결. 본문에는 비밀값 대신 자리표시만 둔다.
- `ai_org_settings`: 시작 · 멈춤 시각, 기다리는 시간, 채널, 단계, 넘길 단어, 켤 때 기준, `auto_quality_checked_at`. `ai_auto_policies.mode` 값 추가 + `auto_off_at`(끈 지 10분 안 실행 취소).
- 함수 `ai_auto_*` 는 모두 회사 인자를 받고 service_role 만 실행한다(`ai_auto_reply_started_orgs` 만 cron 이 회사 목록을 읽는 플랫폼 함수). `ai_run_reserve` 와 비용 합 함수는 `auto_send` 도 회사 월 한도에 넣는다.
- 정기 실행 `guest-messages-ai`(1분) = `guest_messages_cron_fire('ai')`.

## 2026-12-25 AI 자동 발송 동의 · 멈춘 이유 (`202702110101_ai_auto_send_consent`, 51d §5-7, **운영 적용 2026-12-25**)

- `ai_auto_policies` + `auto_stopped_at` · `auto_stopped_reason`(`low_match` · `high_reask`): 품질 확인이 자동 발송을 내린 때 · 이유. 둘 다 있거나 둘 다 없다(CHECK). 사람이 다시 정하면 비운다.
- `ai_consents.kind = 'auto_send_terms'` 를 쓰기 시작한다(CHECK 에는 이미 있었다). 살아 있는 줄이 없으면 `ai_auto_set_topic_mode('auto')` · `ai_auto_reply_enqueue('auto')` 는 `consent_required`, `ai_auto_reply_drop_stale` 은 큐 줄을 `ai_consent_required` 로 닫는다.
- `ai_consent_revoke(org, 'auto_send_terms')`: 자동 발송 정책 → `confirm`, 기다리던 자동 답 → 직원 확인. 자료 · 회사 AI · 가져오기는 그대로.
- 잠금 순서: `ai_consent:<회사>`(보내는 쪽 shared · 거두기 exclusive) → `ai_auto:<회사>` → 줄.

## 2026-12-30 유라 확인 카드 (`202702160101_yura_action_proposals` · `202702160102_audit_logs_via`, 51c §3, **운영 적용 끝 2027-01-02**)

- 새 표 `yura_action_proposals` — 유라가 바꾸기 전에 만든 제안 하나가 한 줄. 회사 · 사람 · 대화 · 답(`message_id`) · 도구 · 위험 · 입력값과 지문 · 바꾸기 전 값 · 카드(키와 값) · 상태 10개 · 까닭 9개 · 만료 · 둘째 확인 지문 · 결과 · 되돌릴 자료와 마감 · 대신한 카드.
- 대화마다 `pending` 1건(부분 유일 색인). 대화 · 계정 · 회사를 지우면 같이 지워진다.
- **보관**: 입력값 · 바꾸기 전 값 · 되돌릴 자료 · 카드와 결과 안의 이름 · 글은 24시간 뒤 비우고(`card.trimmed = true` — 제목 키 · 상태 · 시각 · 건수만 남음), 줄은 30일 뒤 지운다(cron `yura-proposal-purge`, 매시 27분).
- `audit_logs` 에 칸 둘: `via`(null = 화면에서 · `yura` · `yura_undo`) · `via_ref`(제안 번호, 외래 키 아님). 옛 줄은 그대로 null.

## 2026-12-30 AI 성과 집계 (`202702180101_ai_performance`, 51e, **운영 적용 끝 2026-12-30**)

- 집계 함수 3개: `ai_performance_outcomes`(기간의 상태 · 직원이 눌렀나 · 본문 유무 · 주제 · 이유 묶음 수, jsonb) · `ai_performance_reply_times`(주별 첫 답변 중간값) · `ai_performance_facts`(다른 점 수 · 첫 자동 발송 · 기록 유무).
- 표 · 색인은 바뀌지 않는다. **앱보다 먼저 적용한다**(확인 · 되돌리기는 파일 머리 주석). 숫자의 뜻은 `docs/product/51e-ai-performance.md`.

## 2026-12-29 지식베이스 「답변 필요」 (`202702150101_kb_gap_marks`, 51a §10-19, **운영 적용 끝 2026-12-30**)

- 새 표 없음. `ai_auto_replies` + `gap_dismissed_at` · `gap_dismissed_by`(→ `profiles`, 사람이 지워지면 null): 직원이 질문을 제외한 때 · 사람, 되돌리면 null. `gap_notified_at`: 이 질문까지 알림을 보낸 때.
- `ai_org_settings` + `kb_gap_alert`(기본 true) · `kb_gap_alert_days`(7) · `kb_gap_alert_count`(3): 회사 알림 기준. CHECK `ai_org_settings_kb_gap_alert_check` — 기간 1~30일 · 건수 1~50.
- 부분 색인 `ai_auto_replies_gap_idx`(회사 · 질문 시각) · `ai_auto_replies_gap_dismissed_by_idx`.
- `ai_auto_replies.topic_key` 는 답이 없는 글에도 적힌다(답 · 판정과 무관한 기록). 승인된 건물 · 회사 공통 답의 글이 바뀌면 `knowledge_items.approved_at` 을 새로 적는다.
- `knowledge_candidates.source = 'gap'`(기존 값)을 쓰기 시작한다. **적용 순서: 마이그레이션 → 앱.**

## 2026-12-25 지운 회사의 파일 정리 작업 — `organization_file_purge_jobs` (`202702130101_organization_file_purge`, **운영 적용 끝 2027-01-02**)

- 한 줄 = 지운 회사 하나. `organization_id`(PK, **외래 키 없음** — 회사가 이미 없다) · `requested_at` · `last_attempt_at` · `attempts` · `completed_at` · `last_error_code`(소문자 코드만, CHECK). 회사 이름 · 파일 경로는 넣지 않는다.
- 줄은 `ops_delete_empty_organization` 이 삭제와 같은 거래에서만 만든다. 같은 id 를 다시 지우면 처음부터 다시 센다.
- 끝남(`completed_at`) = 요청 뒤 24시간이 지나 다시 봤을 때 대상 버킷이 모두 처음부터 비어 있음. 삭제 직전에 발급된 올림 주소나 돌고 있던 사진 복사가 늦게 넣은 파일까지 지우기 위해서다.
- 대상 버킷 목록은 `src/lib/organization-files/buckets.ts` 한 곳. **새 버킷은 첫 폴더를 회사 id 로 하고 이 목록에 넣는다** — 빠지면 `organization-files-purge.test.ts` 가 실패한다.
- 함수 `organization_file_purge_pending(p_limit default 50)`: 끝나지 않은 작업의 `organization_id` 만, 손대지 않은 것 · 오래된 것부터. 상한은 DB 에서도 1~50 으로 자른다. 매일 크론이 이어서 할 회사를 고를 때 쓴다.
- 한 번 시도할 때마다 시작 버킷을 돌린다(`attempts`) — 큰 버킷 하나가 시간을 다 써도 다른 버킷이 밀리지 않는다.
- `checkin-documents` 는 대상이 아니다. 숙박자 명부의 여권 · 얼굴 파일이라 보관 기한이 있고, `checkin` 표는 `organizations` 외래 키가 없어 회사를 지워도 줄이 남는다.
