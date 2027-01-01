# RLS Permissions

## Purpose

This document defines the initial Supabase Row Level Security direction for Foldy.

RLS policies must protect organization data and enforce key permission rules.

> **권한 모델 재구성 진행 중 (2026-09-10).** 「누가 이 기능을 쓸 수 있는가」의 정의를 역할 배열에서
> **권한 키(capability)** 로 옮기는 설계가 확정 대기 중이다. 정책이 역할 배열을 직접 들지 않고
> `has_capability(org, user, '<key>')` 를 부르는 형태가 된다. 이 문서의 역할 기반 서술은 전환이
> 끝날 때까지 유효하며, 기능별로 하나씩 옮긴다.
> 설계: `docs/engineering/14-permission-architecture.md`.
>
> 실측(2026-09-10): 정책 145개 중 31개가 `has_org_role` 로 역할 배열을 직접 들고 있고, 개인 예외를
> 반영하는 정책은 4개다.

## Core Rules

Implementation note:

- Initial RLS helper functions and starter policies are drafted in `supabase/migrations/202605090001_initial_foundation.sql`.
- This document covers the foundation and the implemented feature-specific policies.
- Feature-specific authorization belongs in migrations/RLS plus server actions where applicable, never only in UI visibility.
- **새 표 권한 규칙(2026-12-24)**: 새 표를 만드는 마이그레이션은 먼저 `revoke all on table … from public, anon, authenticated` 를 하고, 그다음 필요한 권한만 직접 `grant` 한다.
  기본 권한에는 SELECT · INSERT · UPDATE · DELETE 가 환경마다 다르게 남아 있어(로컬은 브라우저 역할에 붙고 다른 환경은 아닐 수 있다) 먼저 비우지 않으면 환경마다 결과가 달라진다.
  브라우저 역할(`anon` · `authenticated`)에는 정책이 받쳐 주는 권한만 주고, TRUNCATE · REFERENCES · TRIGGER · MAINTAIN 은 주지 않는다. 자세히: 맨 아래 「쓰지 않는 표 권한 정리(2026-12-24)」.

## 1. Organization Isolation

Users can access only records that belong to organizations where they have an active membership.

Core condition:

```txt
exists active membership for auth.uid() and row.organization_id
```

Policy form (2026-10-16, migration `202610160003`): write the condition as
`organization_id = ANY ((( SELECT current_user_active_organization_ids() ))::uuid[])`, not
`has_active_membership(organization_id)`. Both answer the same question, but the SECURITY DEFINER helper is not
inlined, so the old form ran a memberships lookup **per row** (a month of room rates = thousands of calls). The array
form becomes an InitPlan evaluated once per query. Likewise always wrap `is_platform_admin()` and `auth.uid()` in
`( SELECT … )`. `has_active_membership(x)` is still fine inside a correlated sub-select on another table
(e.g. `has_active_membership(a.organization_id)`). Existing policies were rewritten in place by that migration; the
visible row counts for four role-different accounts across 84 tables were identical before and after.

## 2. Platform Admin Access

Developer/Super Admin users are stored in `platform_admins`.

~~Active platform admins can access all organizations for support/debugging.~~ → **0-G G1 (2026-12-08) 부터 앱 판정은 바뀌었다**
(설계 `docs/engineering/17-appendix/17e-0G.md`):

- **세션 역할 = 늘 그 회사 멤버십 역할.** 운영자 여부는 새 칸 `session.user.platformOperator`(활성 `platform_admins`)로 따로 받는다.
  예전처럼 운영자를 `developer_super_admin` 역할로 덮어쓰지 않는다 — `role === "developer_super_admin"` 갈래는 이제 늘 거짓.
- **활성 멤버십이 없으면 회사 세션이 없다.** 가짜 회사 `"platform"` 을 없앴다 — 멤버십 없는 운영자는 `/ops` 빈 자리로만(미들웨어 보호 경로에 `/ops` 추가).
- **회사 안 힘 = 멤버십 역할 + 개인 부여 · 차단.** 예전 「개발자만」 문은 회사 권한 키로 옮겼다(§ 0-G G1 문 옮김 표, 아래). 회사 밖 일
  (회사 설정 화면 · 버그 신고 검토 · 공지 Foldy 안내 · `/api/dev/**`)만 `platformOperator` 로 본다(초대 코드 「모든 회사」 갈래는 G1 재검토 3 에서 없앰 — 활성 멤버 회사만).
- TS `evaluateCapability` 는 `platformOperator && platformBypass` 를 맨 앞에서 통과시킨다 — DB `has_capability` 의 운영자 갈래와 같은 답을
  내려고 **G2 까지만** 둔다(G2 에서 DB 갈래 · RLS `is_platform_admin()` 와 함께 정리).
- 자기 승인 없음: 직원 서류를 자기 것을 확인 · 다시 요청 · 대신 올리기 못 한다(예외 없음, 문서 41 R-G8).

Important:

- Platform admin actions should be audit logged.

## 3. UI Is Not Security

Buttons can be hidden in the UI, but permissions must also be enforced server-side/database-side.

**Permission-denied feedback (as-built, 2026-07-09).** When a server action rejects a call with
`unauthorized`/`forbidden`, the client should tell the user why, not just show a generic failure
message. Two shared components exist for this: `PermissionDeniedSheet`
(`src/components/shell/permission-denied-sheet.tsx`, canonical `BottomSheet`) for `/mobile/*`, and
`AdminToast`/`useAdminToast` (`src/components/admin/shared/admin-toast.tsx`, bottom-center toast) for
`/admin/*`. Copy lives in `dictionary.common.permissionDeniedTitle`/`permissionDeniedBody` (ko/ja/en).
Not every forbidden-returning action is wired to these yet — `OrderActionBar` is (see decision log 2026-07-09;
`DeleteConfirmButton` was wired then but the file was removed 2026-11-25 as unused — admin lost-found/maintenance deletes now live in their console detail panels); other screens (daily report, attendance approval
queue, attendance correction form) already had their own equivalent messaging before this pass and
were left as-is.

## Role Groups

## Platform

```txt
developer_super_admin
```

## Organization Roles

```txt
owner
senior_managing_director
office_admin
cs_staff
field_manager
staff
part_time_staff
```

`senior_managing_director`(전무, added 2026-07-13, migrations `202607130002`/`202607130003`) is fully
`owner`-equivalent: `has_org_role(org, roles[])` was redefined so that whenever `'owner'` is one of the
checked roles, an active 전무 membership also passes — automatically, with no per-policy edits needed,
since every RLS policy that gates on owner already calls `has_org_role`. See
"2026-07-13 User/Permission Model Rework" below.

## Office-Level Roles

Used for order request processing and office/admin actions.

```txt
owner
office_admin
cs_staff
```

## Field/Staff-Level Roles

Used for field operations.

```txt
field_manager
staff
part_time_staff
```

## Status-Changing Roles

Can change maintenance/lost item statuses.

```txt
owner
office_admin
cs_staff
field_manager
staff
```

Part-time staff cannot change statuses.

## Table Policy Direction

## organizations

Read:

- Active organization members can read their own organization.
- Platform admins can read all.

Create:

- The final product rule is no longer "platform admins only during MVP".
- Future organization creation should be allowed only through a validated organization-creation path/code.
- Until that flow is implemented, initial organization bootstrap remains manual / privileged.

Update:

- Owner
- Platform admins

Delete:

- Platform admins only, if ever needed.

## profiles

Read (2026-11-11 사용자 관리 점검 — `202611110003_user_management_hardening.sql`):

- 행 범위(RLS 「users can read own profile」)는 그대로: 본인 · 같은 조직 활성 멤버 · 플랫폼 개발자.
- **칸 범위는 `id` · `name` · `phone_number` 만**(`authenticated` 칸 권한, 표 SELECT 회수). 동료가 보는 것은 이름 · 전화뿐이다
  (사용자 결정). 생년월일 · 성별 · 국적 · 입사일 · 가타카나 · 영문 이름 · 삭제 시각 등은 사용자 세션으로 읽을 수 없다.
  `select *` 도 거부된다. 칸 권한은 본인 읽기에도 걸린다 — 본인(또는 플랫폼 개발자)의 전체 행은
  `public.read_profile(target_user_id default null)`(security definer)로만 읽는다.
- 앱은 이 변경으로 바뀌지 않는다: 사용자 세션 읽기는 전부 `id, name` · `id, name, phone_number` · 임베드 `profiles(name)` 이고
  (2026-11-11 전수 grep), 본인 프로필 · 세션 · 온보딩 · 계정 · 사용자 관리 · 서류 · 급여 · 연차 읽기는 service role 이다.
  **새 코드가 사용자 세션으로 profiles 의 다른 칸을 읽으면 `permission denied` 가 난다** — service role 로 읽거나 칸을 추가하는 마이그레이션이 필요하다.
- `anon` 은 아무것도 못 읽는다.

Update:

- **본인은 화면 설정 칸만**: `preferred_language` · `theme_preference` · `bottom_nav_tabs` · `ops_calendar_mode`(칸 권한). `ops_calendar_status_filter`(2026-11-26)는 칸 권한에 넣지 않았다 — 서버가 본인 행만 service-role 로 쓴다.
  전에는 정책에 칸 제한이 없어 본인이 `hire_date`(연차 부풀리기) · `deleted_at` · `can_generate_report` 등을 PATCH 로 바꿀 수 있었다.
- 이름 · 전화 · 성별 · 생년월일 · 국적/이름 세 가지는 검증을 거쳐야 해서 서버 액션(service role)만 쓴다(`src/app/account/actions.ts` ·
  `src/app/onboarding/actions.ts`). 입사일 · 리포트 권한 등 관리 칸은 service role 서버 액션 · RPC 만.
- `authenticated` 의 insert · delete · truncate 도 회수(프로필 만들기는 온보딩 서버 액션의 service role upsert).
- **`last_used_organization_id`(「지금 회사」, PMS 0-B 2026-12-07)** 는 칸 권한에 없다 — 사용자가 PATCH 로 바꿀 수 없다. 쓰는 곳은 service role 의
  `setLastUsedOrganization`(`src/lib/onboarding.ts`) 하나 — `commitActiveOrganization`(`src/lib/organization-switch-server.ts`)을 거쳐 가입 · 초대 흐름(`src/app/onboarding/actions.ts`)과 회사 바꾸기
  `switchOrganization`(`src/actions/organization-switch.ts`, 공용)이 부른다. 초대 코드 가입은 가입 「전」 active 소속이 있었으면(`hasActiveMembership`, service — `user_id` 로만)
  바꾸기와 같은 `audit_logs` 한 줄(metadata 비움)을 새 회사에 남기고 `orgChanged: true` 를 돌려 화면이 `finishOrgSwitch()` 로 이전 회사 저장값 · 화면 저장본을 지운다. FK 는 `organizations(id) on delete cascade`(202612070101 부터 — 그 전엔 202606180004 의 `set null`).
  바꾸기 가드: uuid 형식 → `getOnboardingState()` ready(계정 정지 포함) + `getCurrentAppSession()` → 그 회사 **active 소속 · 회사 status active**
  (`getIdentityRows`, service — `user_id` 로만 거름) 아니면 `forbidden`. 플랫폼 운영자도 소속 없는 회사는 `forbidden`(대리 보기는 0-G).
  성공하면 `audit_logs`(action `organization.switch`) + `revalidatePath("/", "layout")`. 세션은 다음 요청부터 `resolveActiveMembership`
  (`src/lib/active-organization.ts`)으로 그 회사를 고르고, 소속이 무효가 되면 가장 오래된 active 소속으로 떨어진다(읽기 경로에서 고쳐 쓰지 않음).
  **RLS 는 소속 회사 전부를 연다** — 회사를 고르는 것은 세션뿐이라 모든 쿼리는 `session.organization.id` 조건을 명시해야 한다(§1).

## memberships — 마지막 대표 트리거 (2026-11-11)

- `memberships_enforce_last_owner`(**AFTER** UPDATE OF role, status, organization_id OR DELETE, FOR EACH ROW) — 활성 owner 행을 강등 ·
  비활성 · 삭제 · 조직 이동할 때 그 조직 행을 `FOR NO KEY UPDATE` 로 잠근 뒤 남은 활성 owner 를 센다. 0 이면 `raise 'last_owner'`(P0001).
  AFTER 라 문장이 끝난 뒤 돌아 **한 문장이 owner 여러 줄을 바꾸는 경우**(한 UPDATE 로 owner 둘 정지)도 본다 — BEFORE ROW 는 같은 문장의
  다른 줄 변경을 못 봐 놓쳤다. 두 owner 가 서로를 동시에 강등 · 정지하는 경합도 조직 행 잠금으로 막는다(앱 확인 `guardLastOwner` 는
  친절한 오류용으로 남는다).
- 조직 자체가 지워질 때(organizations → memberships cascade)는 조직 행이 이미 없어 통과한다. 회원 탈퇴(`deleteAccount`)의
  「모든 멤버십 removed」도 마지막 대표면 막힌다 — 앱이 먼저 확인해 `{ error: "last_owner" }` 를 돌려준다.
- 앱은 DB 오류 메시지 `last_owner` 를 같은 오류 키로 바꾼다(`setMemberRole` · `setMemberStatus` · `deleteMember` · `deleteAccount`).
- **0-J J3c(2026-12-10, `202612150101`): 대표 역할 없음 — 마지막 어드민 보호는 단계 기준.** 트리거가 세는 것 = 그 조직의 활성 · **어드민 단계**
  멤버 가운데 활성 플랫폼 운영자(`platform_admins.is_active`)가 아닌 사람. 0 이 되는 단계 내림 · 정지 · 제외 · 삭제 · 조직 옮김은 `last_owner`(역할 owner 라도 단계가
  매니저면 세지 않는다). 트리거 열 = `update of role, status, tier, organization_id or delete`. 함수는 security definer · `search_path = ''` · anon/authenticated 실행 없음.
  앱은 같은 규칙의 순수 함수 `removesLastOwner`(`user-management-guard.ts` — 입력 `readLastAdminInput`, 읽기 실패면 막음)를 역할 바꾸기 · 상태 · 빼기 · 패널 · 회원 탈퇴가 같이 쓴다.
  같은 마이그레이션이 비상 접근 승인자 `is_organization_owner(uuid)` · 로그 가리기 `redact_activity_log_subject` 실행자 검사도 `m.tier = 'admin'` 으로 바꾼다.
  트리거는 `platform_admins` 가 바뀔 때는 다시 세지 않는다(R-J21). 적용 전 실제 어드민 없는 회사 0 확인(07 「0-J J3c」 `orgs_without_real_admin`).

### 멤버십 변경 · 삭제는 한 거래 함수로 (2026-11-11, service role 전용)

- `apply_membership_change(p_membership_id, p_actor_user_id, p_expected_role, p_role, p_status)` → `{result: ok|stale|not_found|last_owner, revoked}`:
  멤버십 줄 잠금 → 기대 역할 확인(다르면 `stale`) → 역할 · 상태 저장(역할이 바뀌면 급여 담당 · 결재자 끄기) → 역할 변경이거나 비활성 상태면
  이 조직의 개인 부여 · 차단 전부 회수. 함께 되거나 함께 안 된다 — 전에는 앱이 회수 → 저장을 따로 해, 뒤 단계가 실패하면 활성인데 차단(deny)만
  사라졌다. 마지막 대표 트리거 오류는 거래 안에서 잡아 `last_owner` 로 돌려준다(아무것도 안 바뀜).
- `delete_membership_atomic(p_membership_id, p_actor_user_id, p_delete_profile)` → `{result, revoked, profile_deleted}`: 회수 → 멤버십 삭제 →
  (다른 조직 멤버십이 없고 요청했으면) 프로필 삭제.
- 로그인(auth) 잠금 · 삭제는 거래에 넣을 수 없다. 순서:
  - **정지 · 제외**: 거래 → 로그인 잠금. 잠금이 실패하면 `save_failed` 지만 DB 는 「정지 + 회수」로 맞다 — 로그인은 돼도 세션
    (`getCurrentAppSession`: 활성 멤버십 없으면 세션 없음)과 온보딩(`suspended` 화면)이 막는다.
  - **활성화**: 잠금 풀기 → 거래. 거래가 실패하면 원래 잠겨 있던 사람만 다시 잠근다.
  - **완전 삭제**: 거래 → auth 삭제. auth 삭제가 실패하면 프로필 · 멤버십 없는 빈 로그인을 잠가 두고 성공으로 돌려준다
    (전에는 auth 를 먼저 지워 로그인 없는 멤버십 · 프로필이 남을 수 있었다).
- `join_organization_with_invite_code` 실행 권한은 service role 만(로그인 사용자 · anon 회수) — 앱은 service role 로만 부르고, 사유별 오류로
  코드 존재를 맞혀 보는 길을 막는다. 앱도 `invite_expired` · `invite_inactive` · `invite_maxed` 를 `invalid_invite` 로 합친다(`resolveInviteRpcError`).
- 세션 행 읽기(`getIdentityRows`)는 개인 권한 · 멤버십 · 플랫폼 관리자 중 하나라도 못 읽으면 예외(fail closed). 첫 개발자 가능 여부 개수를 못 읽으면 「불가」.

## memberships

Read:

- Active organization members can read memberships in their organization.
- Platform admins can read all.

Create / Update / Delete (2026-10-28 보안 점검):

- **로그인 사용자의 직접 쓰기 없음.** 정책 「owner office admin can manage memberships」를 지우고
  `authenticated` · `anon` 의 insert · update · delete 를 회수했다(`202610280002_security_hardening.sql`).
  그 정책은 바뀌는 행 · role 값을 보지 않아 office_admin 이 PostgREST 로 자기 role 을 owner 로 올릴 수 있었다.
- 쓰기는 service role 서버 액션(`src/actions/users.ts` 등)과 초대 가입 RPC(security definer)만.

Important:

- Users cannot promote themselves.
- Part-time Staff cannot change roles/statuses.
- **(2026-07-13)** In practice, real writes to this table go through **service-role server actions**
  only, additionally gated by **developer default + `manage_users` delegation**
  (`actorCanManageUsersInOrg`, `src/lib/user-management-access.ts`) — an `owner` or `office_admin`
  without a delegation cannot actually change roles/statuses at `/admin/users`, even though the RLS
  policies above still named them (those write policies were removed on 2026-10-28). See
  "2026-07-13 User/Permission Model Rework" below and `docs/product/27-permission-override-workflow.md`.

## invite_codes

Read / Create / Update / Delete (2026-11-11 사용자 관리 점검):

- **로그인 사용자의 직접 읽기 · 쓰기 없음.** 정책 「owner office admin can manage invite codes」(FOR ALL)를 지우고 `authenticated` · `anon`
  의 표 권한을 전부 회수했다(`202611110003_user_management_hardening.sql`). 그 정책은 `default_role` 을 보지 않아 office_admin 이
  PostgREST 로 `default_role = 'owner'` 초대를 넣어 대표 계정을 만들 수 있었다.
- 만들기 · 끄기 · 켜기 · 삭제는 service role 서버 함수(`src/lib/invite-codes-server.ts`), 목록 · 개수 읽기도 service role
  (`/admin/users/invites` · `/mobile/users/invites` · `user-management-data.ts`). 코드는 가입 비밀값이라 읽기 정책도 두지 않는다.
- 다시 켜기도 만들기와 같은 역할 확인(그 조직에서 줄 수 있는 기본 역할인가)을 거친다. 바뀐 줄이 없으면(없는 코드 · 다른 조직) 기록하지 않는다.
- **0-J J5 ⑦ (2026-12-14, `202612220103_j5_invite_tier.sql`) — 단계로 판정:** 코드는 `tier`(+ 선택 `employment_type`)를 갖는다. 어드민 단계 = 세 단계 + 고용 형태,
  매니저 단계 = 스태프만 · 고용 형태 없음, 스태프 = 못 만듦. 앱(`selectableInviteTiers` · `canSetInviteEmployment`, 그 회사 멤버십 단계)이 먼저 거르고,
  DB 트리거 `invite_codes_tier_guard`(SECURITY DEFINER · `search_path = ''`, 실행 권한 회수)가 만들기 · 다시 켜기 · 단계/고용/역할 바꾸기를 하는 사람
  (`foldy.invite_actor` → `auth.uid()` → 만들기만 `created_by_user_id`)으로 다시 본다 — 42501 `invite_tier_forbidden` · `invite_employment_admin_only` · `invite_actor_required`.
  **고치기 1(2026-12-14)**: 만들기 · 고치기 · 지우기 **모두** 판정(끄기 · 횟수 · 기한 · 회사 옮기기 · 지우기도 줄 수 있는 단계의 코드만 — 바꾸기 전 · 뒤 둘 다), `used_count` 만 바뀌는 합류는 판정 안 함.
  켜진 채로 남는 고용 형태 코드는 어드민만, 고용 형태를 넣기 · 바꾸기 · 빼기는 켜짐 · 꺼짐 상관없이 어드민만, 회사 옮기기 포함(고치기 4). 켜기 · 끄기 RPC `set_invite_code_active` · 지우기 RPC `delete_invite_code` — **service_role 만**(anon · authenticated 회수),
  `{result: ok | forbidden | employment_admin_only | not_found | invalid}`. 목록은 서버가 단계로 거른다(`listInvitesForActor`, 코드 글자 안 나감).
  **책임자 `issued_by_user_id`**: 트리거가 만들기 · 다시 켜기 · 회사 옮기기 때 하는 사람으로 채우고 다른 값은 무시(`created_by_user_id` 도 덮어쓰기 무시). 합류는 책임자가 지금도 그 단계(+ 고용 형태면 어드민)를
  줄 수 있어야 한다(i35 ②, 예전 역할 코드 포함) — 아니면 `invite_inactive`. 가입 화면에는 i35 로 멈춘 코드도 다른 쓸 수 없는 코드와 같은 `invalid_invite` 문구로 보인다(2026-11-11 합치기 그대로). 고용 이력은 책임자 이름으로, 좁은 길 `foldy.employment_join` 으로만. 예전 코드(tier null)는 역할 기본 단계(결정 B). **J6c 2단계(2026-12-18, 커밋 전):** 앱은 단계가 빈 예전 코드를 **사용 불가**로 다룬다 — 가입 확인(`auth-invite.ts`)이 RPC 전에 `inactive` 로 거절, 켜기 금지 · 끄기는 어드민만, 목록은 어드민에게만 「—」. 어드민으로 보지 않는다. DB RPC 의 역할 기본 단계 경로는 3단계에서 코드와 함께 지운다(운영 Haru 해당 코드 4개는 모두 만료 · 미사용).

Use:

- Unauthenticated/signup flow can validate active code through a safe server function.

Planning note (2026-06-18):

- Invite-code validation must be the membership gate after authentication.
- A successful validation resolves `organization + signup role category` before final join.
- Initial invite-code creation/rotation is still manual bootstrap until the later dashboard tooling exists.

As-built note (2026-06-18):

- `validateInviteCode` (`src/lib/auth-invite.ts`) and the onboarding `previewInviteCode` server action read `invite_codes` (and the target `organizations.name`) via the **service role, server-side only**, and require an authenticated user — so the preview is not an open invite-probing endpoint. Preview is read-only; it does **not** consume the code.
- Final join still goes through the atomic `join_organization_with_invite_code` RPC (increments `used_count` + creates the membership) — the preview never grants access on its own.
- (2026-11-11) The preview returns one generic `invalid_invite` for missing / expired / inactive / exhausted / suspended-org codes
  (no rate limit on this action, so distinct reasons would let someone probe which codes exist). The join RPC now also rejects codes
  of a non-`active` organization, and an `invited` membership activated through it takes the code's `default_role`, honours
  `max_uses` and increments `used_count` (it used to keep the pre-set role and skip both checks).
- (2026-11-11) First platform-admin claim is the atomic `claim_first_platform_admin(p_user_id)` RPC (service role only; table lock →
  count → insert), replacing the count-then-insert race in `claimFirstPlatformAdmin`.

## audit_logs — 활동 로그(「로그」) (2026-12-07, `202612070101` · `202612070501` 운영 적용 끝 · `202612070601` 커밋 `2f5304e6` · 적용 필요)

설계: `docs/product/57-activity-log.md`.

- 읽기 정책 `activity log readers`(authenticated, SELECT 만):
  `organization_id = any(capability_organization_ids('activity_log.view'))` 그리고
  (`required_capability is null` 또는 `has_capability(organization_id, auth.uid(), required_capability)`).
  권한 키 `activity_log.view` — 대표 · 전무 기본, 개인 부여 가능, 개발자 통과(`capability_policies` 시드 202609100001 다시 만듦).
- 민감 줄: 근태 `attendance.manage` · 시급 `wages.manage` · 급여 `payroll.view` · 직원 서류 `staff_documents.view` · 체크인 `checkin.view` ·
  채용 `job_application.read` · **손님 메시지 `guest_messages.view`(2026-12-07, 0601 — 쌓인 줄도 채움)**. `required_capability` 는
  넣기 전 트리거가 정책 표로 정한다(쓰는 쪽이 못 뺌). 정책은 그대로 — 키만 더해져도 RLS · 서버 거르기 모두 따라온다.
- 열 권한: authenticated 는 `ip` · `user_agent` 를 뺀 칸만 SELECT. 앱 서버가 service_role 로 읽고 대표(owner) · 개발자일 때만 두 칸을 select.
- 쓰기: anon · authenticated 권한 없음. service_role 은 SELECT · INSERT 만(UPDATE · DELETE · TRUNCATE 회수 + 트리거로 다시 막음).
  예외: `purge_expired_activity_logs`(만료 줄만, 세션 설정 `foldy.activity_log_purge`) · 회사 삭제 cascade · 사람 삭제 때 `actor_user_id` null ·
  **이름 가리기 `redact_activity_log_subject`(0601)** — security definer, EXECUTE 는 service_role 만(public · anon · authenticated 회수),
  트랜잭션 한정 설정 `foldy.activity_log_redact` 를 켜고 그 회사 줄의 `target_label` · `summary` · `changes` · `metadata` 만 고친다(다른 칸이
  바뀌면 트리거가 막음 · `metadata.backfill_ref` · `backfilled` 도 그대로여야 함, 기계 값 키는 가리지 않음). **민감 키 채우기**(0601 마이그레이션만,
  설정 `foldy.activity_log_policy_fill`) — 비어 있던 `required_capability` 에 값을 넣는 것만(빼기 · 바꾸기 · 다른 칸 같이 바꾸기 막힘, 표 잠금 없음).
  예전 기록 불러오기(0701)는 넣기만 — 불러오기 밖의 넣기는 `backfilled` · `backfill_ref` 가 지워진다. 앱 문은 `src/actions/activity-log-redact.ts` — 세션 역할 owner + DB 의 그 회사 활성 대표 멤버십(전무 · 개발자 불가),
  함수도 실행한 사람이 활성 대표인지 다시 본다 **(0-J J3c `202612150101` 부터: 앱 · 함수 모두 「그 회사 활성 어드민 단계」 — 대표 역할 없음)**. 로컬 DB 로 확인(2026-12-07): 설정 없이 UPDATE 거절 · 설정 켜도 `required_capability` 바꾸기 거절 ·
  service_role 직접 UPDATE 권한 없음 · authenticated 실행 거절 · 대표 아닌 실행자 거절 · 다른 회사 줄 그대로 · 손님 메시지 권한 없는 보기에서 그 줄 0.
- 앱 조회(`src/lib/activity-log-query.ts`)는 service 클라이언트라 RLS 를 타지 않으므로 같은 규칙을 직접 건다: 회사 eq + 세션의
  `activity_log.view` 확인 + 민감 키 `.or(required_capability.is.null, required_capability.in.(가진 권한))`.
- 정책 표 `activity_log_feature_policies`: RLS 켬, anon · authenticated 권한 없음, service_role 읽기만.
- **옛 정책 지움(2026-12-07 검토):** `platform admins can read audit logs`(202605090001, `is_platform_admin()`)는 새 정책과 OR 로 합쳐져
  회원이 아닌 플랫폼 관리자가 모든 회사의 급여 줄까지 읽었다(로컬 재현) → `drop policy`. 개발자는 회원 + `platform_bypass` 로만 통과.
  쓸모없던 `service role writes audit logs` insert 정책도 지움. service_role 은 `references` · `trigger` 권한도 회수.
- 민감 키는 쓰는 쪽 `feature` 와 `action` 둘 다로 정한다(`activity_log_feature_for_action(action)` — 둘 중 민감한 쪽). `actor_kind` 는
  넣을 때 `actor_user_id` 로 강제(null → system).
- 회사 칸 필수는 CHECK 가 아니라 넣기 트리거에서 막는다(CHECK `not valid` 는 옛 null 줄을 UPDATE 할 때 다시 검사돼 사람 삭제 FK set null 을 되돌렸다).
- 앱 조회의 `.or()` 는 **한 번만** — 민감 · 찾기 · 커서가 여럿이면 `and(or(…),or(…))` 한 식. 로컬 PostgREST 로 확인(2026-12-07): 시급 키 없는
  보기에서 시급 줄 0, 급여 키만 있으면 급여 줄만 더해짐, 커서 같은 시각 id 비교 · 번역된 행동 이름 찾기 동작.

## properties / rooms

Read:

- Active organization members.

Create/update:

- Owner
- Office Admin
- Field Manager
- Platform admins

Delete:

- Admin-capable roles only, with confirmation.

## reservations

Read:

- Active organization members.
- **칸 단위 (2026-11-20, `202611200003` — 운영 적용 완료 2026-11-20).** `authenticated` 는 표 전체가 아니라 아래 13칸만 읽는다:
  `id · organization_id · source · source_reservation_id · original_reservation_id · property_name · room_label · guest_name ·
  check_in_date · check_out_date · status · created_at · updated_at`. **`raw_payload`(Beds24 원본 — 손님 연락처 · 금액 · 메모)와
  `last_known_amount` 는 service_role 만** 읽는다. 손님 나라 두 칸(`guest_country` · `guest_country_source`, `202701160101` — 운영 적용 2026-12-17)도 서버 전용이다. 예전엔 알바를 포함한 조직 구성원 누구나 브라우저에서 원본을 통째로 꺼낼 수 있었다.
  - `raw_payload` 를 고르거나(`raw_payload->키`) 거르는(`excludePendingInquiries`) 조회는 모두 **서버 키 + `organization_id` 조건**
    으로 읽는다: `src/lib/ops-calendar.ts`(캘린더 · 가격 전환 · 최근 예약) · `ops-sales-summary-server.ts` · `src/app/mobile/calendar/page.tsx`
    · `admin-building-map.ts` · `admin-calendar-dashboard.ts` · `cleaning-targets.ts`(클라이언트를 안 넘기면 서버 키) · `home.ts`.
    로그인 사용자 클라이언트로는 위 13칸만 고른다(분실물 · 수리 등록, 할 일 예약 연결, 내부 메모 등).
  - **규칙: 이 표에 칸을 더하면 grant 마이그레이션을 같이 넣어야 테스트가 통과한다.** 사용자 클라이언트가 읽을 칸이면 같은 작업에서
    `grant select (새칸) on public.reservations to authenticated;` 를 새 마이그레이션으로 주고, 서버 전용이면 시험의 `SERVER_ONLY_COLUMNS` 에
    더한다. 회귀 테스트 `src/lib/__tests__/reservations-notifications-privileges.test.ts` 가 타입의 칸 = 준 칸 + 서버 전용 칸인지,
    사용자 클라이언트 예약 조회가 준 칸만 쓰는지(`select("*")` · 상수 select · 문의 거르기 금지), 그리고 클라이언트를 인자로 받아 예약을
    읽는 helper(자동으로 찾는다 — `readOpsSalesInputs` · `readOpsMoveTargets` · `readOpsRoomUnavailableNights` · `getCleaningTargets` ·
    cleaning-assign 로더 등)에 사용자 클라이언트를 넘기지 않는지 본다. 남은 칸만 읽는 helper 는 시험의 `USER_CLIENT_OK_HELPERS` 에 이유와 함께 적는다.
  - Realtime(postgres_changes)은 구독자마다 `has_column_privilege` 로 칸을 걸러 보낸다(supabase/walrus `apply_rls`). 기본 키 `id` 가
    남아 있어 구독이 끊기지 않는다. 앱은 이 표를 postgres_changes 로 구독하지 않는다(`beds24-live:<org>` private broadcast).
  - `anon` 은 아무 권한 없음. `authenticated` 의 쓰기 · TRUNCATE · REFERENCES · TRIGGER 도 거뒀다 — 「platform admins can manage
    reservations」 정책은 남아 있지만 권한이 없어 쓰이지 않는다(쓰기는 처음부터 서버 키만).
  - 되돌리기: `grant select on public.reservations to authenticated;`(마이그레이션 머리말에 전체 되돌리기 · 확인 SQL).

Create/update:

- Beds24 webhook server function.
- CS Staff can update manual expected check-out time.
- Office Admin/Owner can update if needed.
- Platform admins.

Delete:

- Server function for cancelled reservations or admin/debug only.

Important:

- Price/revenue fields are not stored in MVP.

## beds24_webhook_events

Platform/operational observability log (not org business data).

Read:

- Platform admins only (`is_platform_admin()`).

Create/update/delete:

- Service role only (webhook + reconciliation cron paths). Platform admins also have full access via the `for all` policy.

Important:

- Not readable by regular organization members, including office-level roles. This is intentional: it is a Beds24 ingestion diagnostic surface, not an operational business table.
- `authenticated` has a `select` grant but the only `select` policy is platform-admin-gated, so non-platform users see nothing.

## cleaning_records

Read:

- Active organization members.

Create:

- Field Manager
- Staff
- Part-time Staff
- Office/admin roles if needed

Update:

- Creator can update active/completion state.
- Field Manager and office-level roles can update/review.
- Platform admins.

Export:

- Owner
- Office Admin
- CS Staff if permitted
- Field Manager
- Platform admins

## maintenance_reports

> 테이블 이름은 `maintenance_reports`다. 이 문서의 예전 판은 `maintenance_requests`로 적혀 있었으나
> 코드·마이그레이션 어디에도 그런 테이블은 없다. (2026-07-14 정정)

Read:

- Active organization members.

Create:

- All active organization members.

Update content:

- RLS UPDATE 정책은 컬럼을 구분하지 않지만, **앱이 실제로 쓰는 UPDATE 경로는 세 개뿐이다**:
  `updateMaintenanceStatus`(상태), `updateMaintenanceHandling`(상태 + `resolution_memo` +
  `resolution_image_urls` + `completed_*`), `applyMaintenanceException`(강제 완료/무효).
- **접수 후 본문(제목·설명·카테고리·우선순위·사진) 수정 경로는 없다** — 의도된 설계다
  (2026-07-14 확정). 잘못 올린 신고는 수정이 아니라 삭제 또는 무효 처리로 정리한다.

Change status:

- Owner
- Office Admin
- CS Staff
- Field Manager
- Staff
- Platform admins

Delete:

- **Admin roles** (developer_super_admin, owner, office_admin, cs_staff): can delete any record.
- **Non-admin roles** (field_manager, staff, part_time_staff): can delete only their own records (`reported_by_user_id = auth.uid()`).
- Entry point: request list view (icon button per card) and request detail page.
- Requires confirmation modal before executing.
- Hard delete.

RLS pattern:
```sql
-- DELETE policy
USING (
  organization_id IN (select org from active_membership)
  AND (
    reported_by_user_id = auth.uid()          -- own record
    OR role IN ('owner','office_admin','cs_staff')  -- admin
    OR is_platform_admin(auth.uid())
  )
)
```

Additional implementation note (2026-07-09):
- Reservation-linked maintenance creation may also set `reservation_id` / `guest_name`, but the
  create path must first verify server-side that the linked reservation belongs to the same
  organization and matches the submitted property / room context.
- These extra context columns do not broaden who can read or mutate maintenance rows.

### 2026-07-14 백엔드 연동 — UPDATE 정책 정정 + 예외 개입

마이그레이션 `202607160001_maintenance_backend.sql`.

- **`staff`가 UPDATE 정책에서 빠져 있었다.** 위 "Change status" 목록은 Staff를 포함하는데, 실제 RLS
  정책은 `owner / office_admin / cs_staff / field_manager`만 허용했다. **문서가 정답**이므로 정책에
  `staff`를 추가했다. `part_time_staff`는 계속 제외된다. `has_org_role`이
  `senior_managing_director`를 owner-equivalent로 처리하므로(마이그레이션 `202607130003`) 전무도
  자동 포함된다. `maintenance_status_change` 권한 예외(override)도 그대로 유지된다.
- **`with check` 절이 없었다.** USING만 있던 기존 UPDATE 정책은 업데이트로 행을 **다른 조직으로 옮기는
  것**을 DB 레벨에서 막지 못했다(앱 코드가 항상 `organization_id`를 고정해 실제 사고는 없었다).
  `with check (has_active_membership(organization_id))`를 추가했다.
- **RLS-필터된 0행 업데이트를 성공으로 착각하면 안 된다.** RLS가 행을 걸러내면 Supabase는 **에러 없이
  0행**을 돌려준다. 구 `updateMaintenanceStatus`는 영향 행 수를 확인하지 않아, 권한 없는 사용자에게도
  "상태 변경됨"이라고 응답했다. 모든 maintenance 쓰기 경로가 이제 `.select("id")`로 영향 행 수를 확인하고
  0행이면 `forbidden`으로 처리한다.
- **관리자 예외 개입**(강제 완료 / 무효 처리)은 RLS가 아니라 **서버 액션의 역할 게이트**로 막는다:
  `requireAdminSession()` + `canForceCompleteCleaning(role)` (= developer_super_admin / owner /
  senior_managing_director / office_admin / field_manager). 청소 강제완료와 같은 게이트다.
  `completed_by_admin = true`로 기록되어 현장 처리와 구분된다.
- **청소 대리 완료 취소(2026-11-25)** `undoForceCompleteCleaningSession`(`src/app/admin/cleaning/actions.ts`)도
  같은 게이트(`requireAdminSession()` + `canForceCompleteCleaning` · `cleaning.force_complete`)이고 service-role 로 쓴다.
  RLS · GRANT 변경 없음. `202611250003` 는 `admin_complete_snapshot` 칸과 **위조 막는 트리거**
  `cleaning_sessions_admin_complete_guard`(BEFORE INSERT · UPDATE)를 더한다 — **허용 목록**: `current_user` 가 `service_role` ·
  `postgres` · `supabase_admin` 이면 통과, 그 밖의 모든 역할(authenticated · anon · 앞으로 생길 역할)은 검사(2차 점검 8).
  **이 표에 쓰는 SECURITY DEFINER 함수를 만들면 트리거를 다시 볼 것** — 함수 안에선 current_user 가 주인(postgres)이라 통과한다
  (2026-11-25 기준 그런 함수 없음). 같은 허용 목록으로 시각 칸도 막는다(2026-11-26, 아래 「청소 시각 서버 고정」).
  작업자가 RLS 로 허용된 자기 줄 완료 쓰기에 `completed_by_admin` · `admin_complete_snapshot` 을 null 아닌 값으로 넣으면 42501
  (비우기는 허용, service-role 은 그대로). 함수는 `search_path = ''`, 실행 권한은 public · anon · authenticated 에서 뺐다.
  서버는 스냅샷 모양(진행 중 · 끝난 시각 모름 완료 두 가지만)과 속 사람(**활성** 조직 구성원 · 관리자는 `cleaning.force_complete`)도 다시 본다.
  **읽기**: 자기 줄의 스냅샷은 작업자도 읽힌다(`src/lib/cleaning.ts` 의 `select("*")`) — 담기는 값이 그 줄의 이전 담당 · 시각 ·
  메모 · 관리자 id 라 새로 드러나는 정보가 없어 그대로 둔다. 쓰기 조건 = id + 조직 + `status = completed` +
  `completed_by_admin is not null` + **화면이 본** `updated_at`(`expectedUpdatedAt`, 0행 · 다름 → `changed`). **삭제 예외**: 관리자가 없던 자리에 만든 대리 완료 기록은
  취소 때 하드 삭제한다(사용자 허용 2026-11-25) — 직원이 만든 기록 · 지난 날 · 처리 끝은 지우지 않는다.
- **완료 사진 storage 정책**: `request-images` 버킷의 폴더 화이트리스트에
  `maintenance-resolutions`를 추가했다. 나머지 조건(4세그먼트, orgId/reportId UUID 형태,
  `part_time_staff` 제외)은 신고 사진과 동일하다.

## lost_items

Read:

- Active organization members.

Create:

- All active organization members.

Update / 현장 처리 (상태 변경 · 처리 메모 · 증빙 사진):

- 앱이 실제로 쓰는 UPDATE 경로는 `updateLostItemHandling`(모바일 현장 처리 — 상태 +
  `handling_memo` + `handling_image_urls` + `handled_*`)과 기존 어드민 상태 변경뿐이다.
- 반환은 등록자와 무관하게 **누구나(파트타임 제외) 처리 가능** — 요구사항.

Change status / 처리 (모바일·어드민 동일 게이트):

- Owner
- Office Admin
- CS Staff
- Field Manager
- Staff
- Platform admins
- (part_time_staff 제외)

> RLS 보강 (2026-07-15): 기존 lost_items UPDATE 정책은 `owner/office_admin/cs_staff/field_manager`만
> 허용해 **`staff`가 빠져 있었다**(수리·점검에서 고친 것과 동일한 누락). `staff`를 추가하고, USING만
> 있던 정책에 `with check (has_active_membership(organization_id))`를 붙여 업데이트로 행을 다른 조직에
> 옮기는 것을 막았다 — 마이그레이션 `202607170001_lostfound_return.sql`.
> 스토리지: 처리 증빙 사진은 `request-images` 버킷의 `{org}/lost-found-handling/{itemId}/` 폴더이며,
> 같은 마이그레이션이 storage 정책 화이트리스트에 `lost-found-handling`을 추가했다(part_time 제외).

> **어드민 콘솔 컬럼 추가 (2026-07-16, 마이그레이션 `202607180001_lostfound_console.sql`):**
> `category`/`return_method`/`return_tracking_no`/`hold_until`/`hold_reason` 5개 컬럼은 **RLS 정책을
> 바꾸지 않는다** — 직전(`202607170001`)에서 정의된 `lost_items` UPDATE/DELETE 정책이 그대로 적용된다
> (콘솔의 능동 처리 액션도 이 정책 아래에서 동작하며, 역할 게이트는 서버 액션의
> `canForceCompleteCleaning()`이 추가로 좁힌다). 단, 같은 마이그레이션이 추가하는 **자동 생애주기
> 함수 2종(`lostfound_auto_dispose()` / `lostfound_auto_purge()`)은 `SECURITY DEFINER`라 RLS를
> 우회하는 전역 배치 작업**이다 — pg_cron 실행에는 조직/세션 컨텍스트가 없으므로, 대상 행은
> `status`와 도쿄 기준 날짜 계산만으로 좁힌다(조직 스코프 없음, 의도된 설계). 원격 DB에 적용
> 완료(2026-07-16, MCP) — pg_cron 확장 활성화 + 두 배치 잡 등록 확인됨. **2026-11-26: `lostfound_auto_purge()` 와 그 잡은
> `202611260004` 에서 제거 — 자동 삭제는 Vercel Cron `/api/lost-found/purge` 가 service role 로 돈다(모든 조직, 행마다
> `id` + `organization_id` + `status = 'disposed'` 조건으로 지우고, 사진은 그 행의 조직 · 기록 폴더 아래 경로만).**

Delete:

- **Admin roles** (developer_super_admin, owner, office_admin, cs_staff): can delete any record.
- **Non-admin roles** (field_manager, staff, part_time_staff): can delete only their own records (`reported_by_user_id = auth.uid()`).
- Entry point: request list view (icon button per card) and request detail page.
- Requires confirmation modal before executing.
- Hard delete.

RLS pattern: same structure as the `maintenance_reports` delete policy above.

Additional implementation note (2026-07-09):
- Reservation-linked lost-found creation may set `property_name` / `reservation_id` / `guest_name`
  after the same organization-scoped reservation validation.
- These snapshot columns are descriptive only and do not change lost-item access control.

## reservation_internal_notes

Platform override:

- Platform admins

Read:

- All active organization members

Create / update / delete (예약 내부 메모 — 쓰기 권한, 2026-11-12):

- **관리자 웹 권한 키 `admin_web.access` 가 있는 사람 모두** (역할 기본 + 개인 부여 · 차단). 2026-11-12 사용자 결정 — 앱은 관리자 웹에 들어오는
  사람에게 메모 칸을 보여 주는데 DB 는 역할 목록(owner · office_admin · cs_staff · field_manager)이라, 권한을 개인으로 받은 사람은 저장이 DB 에서
  막히고 개인 차단된 사람은 직접 요청으로 쓸 수 있었다.

Notes:
- `reservation_internal_notes` is the admin reservation-calendar inspector memo table.
- Read policy is `is_platform_admin()` OR `has_active_membership(organization_id)` (모바일 상세가 읽는다 — 그대로).
- Write policies (`202611120001_reservation_notes_capability.sql`, 이름은 그대로 drop → create):
  `admin members can insert/update/delete reservation internal notes` =
  `is_platform_admin()` OR `has_capability(organization_id, auth.uid(), 'admin_web.access')`; insert · update 는 `updated_by_user_id = auth.uid()` 도.
- 앱(`saveReservationInternalNoteAction`)은 `getAdminSessionForApi()`(같은 `admin_web.access`)로 막고 redirect 대신 `forbidden` 을 돌려준다. 쓰기는
  사용자 세션(RLS 를 거친다). 조건부 저장(`updated_at` 일치)은 앱 쪽 규칙 — RLS 에 막힌 update · delete 는 오류 없이 0줄이라, 버전이 그대로인데
  0줄이면 충돌이 아니라 `forbidden` 으로 본다. insert 거절(42501)도 `forbidden`.
- Notes are organization-scoped operational metadata and are never exposed as public reservation
  data.

## order_requests

Read:

- Active organization members.

Create:

- All active organization members (reporter = auth.uid()).

Update content:

- Creator can edit their own record.
- Field Manager, Owner, Office Admin, CS Staff, Platform admins can update any record.
- Staff and Part-time Staff can only edit their own records.

Process status (approve / reject / mark as ordered):

- Developer / Super Admin (platform)
- Owner
- Office Admin
- CS Staff
- (`order_processor` permission override)

Enforced by trigger `order_requests_processing_guard` (migration `202610190006`, 2026-10-19): the UPDATE policy is
row-level, so it lets the creator and Field Manager write any column. The BEFORE UPDATE trigger rejects (42501)
changes to `status` · `delivery_date` · `delivery_start_date` · `delivery_end_date` · `admin_memo` unless the caller is a
platform admin, owner / senior_managing_director, office_admin, cs_staff, or holds `order_processor`, and rejects any
change to `organization_id` / `reported_by_user_id`. Service-role paths (no `auth.uid()`) pass.

Cannot process status:

- Field Manager — **Note**: the RLS UPDATE policy includes `field_manager` for content edits, but the server action (`updateOrderRequestStatus`) gates status mutation on `adminWebRoles` only, which excludes field_manager. Field Manager can edit record content but cannot change status through the app.
- Staff
- Part-time Staff

Delete:

- **Admin roles** (developer_super_admin, owner, office_admin, cs_staff): can delete any record regardless of status.
- **Non-admin roles** (field_manager, staff, part_time_staff): can delete only their own records.
- Additional constraint: orders in `ordered` or `received` status should only be deleted by admin roles (the order may already be placed externally).
- Entry point: request list view (icon button per card) and request detail page.
- Requires confirmation modal before executing.
- Hard delete.

RLS pattern: same structure as the `maintenance_reports` delete policy above.

## announcements

Read (2026-11-12, `202611120003_announcements_hardening.sql`):

- Platform admins — 전부.
- 같은 조직 활성 멤버 —
  - 게시 중(`published`) 공지: 대상(`everyone` 또는 내 역할 ∈ `target_roles`)일 때만 — 예전과 같다.
    **2026-12-11 0-J J4 부터:** 「내 역할 ∈ `target_roles`」 → `public.is_announcement_target(…)`(단계 · 고용 형태 · 팀 — 맨 아래 「0-J J4」 절). 댓글 · 팝업 · 읽음 정책도 같다.
  - 초안 · 보관 공지: 작성자 본인, 또는 `announcement.manage` 가 있으면 그 조직 것 전부. 예전 정책은 상태를 보지 않아
    대상 직원이 초안 · 보관 공지를 PostgREST 로 직접 읽을 수 있었다.
- 앱의 사용자 세션 읽기(모바일 목록 · 상세 · 홈 · 안 읽음 수)는 모두 `status = 'published'` 로 거르므로 화면 동작은 그대로다.
  관리자 콘솔은 service role 로 읽고 같은 규칙을 코드로 건다(`canSeeConsoleAnnouncement` — 게시 중은 콘솔 조직 전체, 초안 · 보관은
  관리 권한자 · 작성자).

Create / Update / Delete:

- **로그인 사용자(`authenticated`) · `anon` 의 직접 insert · update · delete 권한을 거뒀다**(2026-11-12). INSERT 정책은
  `created_by_user_id = auth.uid()` 를 보지 않아 남의 이름으로 공지를 넣고 서버 검증(길이 · 사진 경로 · 대상 · 알림)을 건너뛸 수 있었다.
  쓰기는 전부 service role 서버 액션(`src/app/admin/announcements/actions.ts`)이고, 정책은 남아 있지만 표 권한이 없어 쓰이지 않는다.
  **truncate 도 같이 거뒀다**(2026-11-24 추가) — RLS 를 타지 않아 권한만 있으면 표 전체를 비울 수 있다. PostgREST 로는 부를 길이
  없지만 남겨 둘 이유가 없다. SELECT 는 그대로(읽기는 사용자 세션 + 위 읽기 정책).
- 서버 액션 권한: 작성 = `announcement.create`, 수정 · 게시 · 보관 · 삭제 = `announcement.manage` 또는 작성자(작성 권한이
  남아 있을 때) 또는 플랫폼 관리자(2026-11-12 결정 — 작성자의 자기 공지 운영 유지).

Comments:

- 읽기: 지워지지 않은 댓글 중 부모 공지를 읽을 수 있는 사람(위 읽기 규칙 — 상태 포함, 2026-11-12).
- 쓰기는 service role 서버 액션(`src/app/announcements/actions.ts`). 댓글 화면은 현재 없다(doc 11).

announcement_reads:

- 읽기: 본인 · 플랫폼 관리자 · `announcement.manage`.
- 고치기: 본인 행만, **신원 칸(`user_id` · `announcement_id` · `organization_id`)은 못 바꾼다** — 트리거
  `announcement_reads_immutable_identity`(2026-11-12). 앱은 service role upsert(ignoreDuplicates)라 기존 행을 고치지 않는다.

Notifications:

- 공지를 지우거나 게시 중 공지를 내리면(보관 · 초안으로) 서버가 service role 로 그 공지의 알림(`source_type = 'announcement'`, `source_id`)을 지운다(2026-11-12).

## notifications

Read:

- User can read own notifications.

Update:

- User can mark own notifications as read.
- 칸 권한으로 `read_at` 만 바꿀 수 있다(`202611060001`, 운영 적용 2026-11-10). `type` · `payload` · `href` · `recipient_user_id` 등은 `service_role` 만.

Create:

- Server functions/system.
- **서버 키만 (2026-11-20, `202611200003` — 운영 적용 완료 2026-11-20).** 일반 사용자 INSERT 정책 「org members can create notifications for
  org recipients」 를 없애고 `authenticated` 의 INSERT 권한도 거뒀다(TRUNCATE · REFERENCES · TRIGGER 도, `anon` 은 전부).
  예전엔 조직 구성원이 PostgREST 로 다른 직원에게 아무 제목 · 링크의 알림을 넣을 수 있었다. 앱은 `createNotification`
  (`src/lib/notifications/create.ts`) 에 **service-role 클라이언트**를 넘기고, 체크인 호출은 `checkin.notify_staff`(SECURITY DEFINER)다.
  같은 날 발주 처리 · 배송일 변경 알림(`src/actions/orders.ts`)이 로그인 사용자 클라이언트로 만들던 것을 서버 키로 바꿨다 —
  그 경로는 `insert … returning`(`.select("id")`) 이 받는 사람 본인만 읽는 SELECT 정책에 걸려 **처리한 사람이 받는 사람이 아니면
  조용히 실패**했을 가능성이 높다(PGlite 에서 같은 모양 확인). 예전 INSERT 정책이 보던 「받는 사람이 같은 조직의 active 멤버」 조건은
  `orders.ts` 가 서버 키로 `memberships`(organization_id · user_id · status = 'active')를 먼저 확인해 지킨다 — 아니거나 조회가 실패하면 알림만
  건너뛰고 처리는 성공한다(시험 `order-notification-recipient.test.ts`). 공용 `createNotification` 은 호출자가 많아 이번엔 바꾸지 않았다. 남는 권한: SELECT · DELETE(정책: 받는 사람 본인) · UPDATE(read_at).
  회귀 테스트: `src/lib/__tests__/reservations-notifications-privileges.test.ts`(사용자 클라이언트로 알림을 만드는 코드가 없는지).

## 알림 엔진 표 (단계 N1, 2026-12-10 — 커밋 전 · 운영 미적용)

마이그레이션 `202612200101_n1_notification_engine.sql`. 모든 표 RLS 켬 + 「선택한 회사」 RESTRICTIVE 한 겹(`x-foldy-org`).

- **설정 · 따라가기 · 줄이기 4표는 `authenticated` 에게 읽기만(SELECT 권한 · `for select` 정책만, 2026-12-10 검사 M4).** 쓰기는 모두 서버 액션
  (`src/actions/notification-settings.ts` 껍데기 → `src/lib/notifications/settings-core.ts` — 권한 · 회사 · 본인 확인) → 서비스 롤. 클라이언트가 RLS 만 믿고 직접 쓰는 길은 없다.
  - `notification_scheduled_runs`(N3): RLS 켬 · 정책 없음 · `public` · `anon` · `authenticated` 권한 회수, `service_role` 만 읽기 · 쓰기(크론 라우트 `/api/tasks/reminders` 만 씀). 쓰기는 `onConflict: organization_id,job,run_day`.
  - `notification_sent_marks`(묶음 4-b, `202701100101`): RLS 켬 · 정책 없음 · `public` · `anon` · `authenticated` 권한 회수, `service_role` 만 select · insert · delete. 회사 id 를 늘 넣고 읽을 때도 회사로 거름(`src/lib/notifications/sent-marks.ts`) · 회사 삭제 시 cascade.
  - `notification_off_hours_recipients`(`202701060101`, 2026-12-16 — 커밋 전): RLS 켬 · 정책 없음 · public / anon / authenticated 권한 없음, service_role 은 select · insert · update · delete 만(TRUNCATE · REFERENCES · TRIGGER 회수). 쓰기 함수 `notification_set_off_hours_recipients` 는 service_role 만 실행. 저장 액션 `saveNotificationOffHoursRecipients` = `automation.manage`(없으면 `forbidden`, 지원 보기 막힘) · 회사는 세션에서만 · 고른 사람은 모두 `notification_member_candidates`(이 회사 받을 수 있는 멤버)이면서 단계가 `checkin.call` 을 가져야 함(아니면 `invalid`, 아무것도 안 씀) · 복합 외래키가 다른 회사 사람을 다시 막는다. 읽기 = 설정 화면(서버, canManage 일 때만) · 엔진(서버).
  - `notification_org_settings`: 읽기 = 그 회사 활성 멤버. 저장 = `saveNotificationOrgWideSettings`('*' 줄, 예전 한 건 저장 `saveNotificationOrgSetting` 은 N4 에서 지움) — `automation.manage`. N4(2026-12-14, 커밋 전): 설정 화면 한 번에 저장 `saveNotificationCompanySettings`(되돌리기 포함)도 `automation.manage` — **잠금(`locked`) 바꾸기 · 잠긴 알림 끄기 · 잠긴 알림 되돌리기는 어드민 단계만**(`orgTier = admin`, 아니면 `forbidden` — 잠김 판정은 회사 줄 잠금이 카탈로그보다 먼저, 되돌리기도 같음). 회사는 세션에서만. RLS · 권한(GRANT)은 그대로(`202612250101` 은 칸 두 개 + 체크만). B1(2026-12-15, `202612300101` 칸 + 체크만 · GRANT/RLS 그대로): 사건 단계 `os_level` 은 `automation.manage` + 카탈로그보다 낮을 때만(DB 체크도 urgent 막음), 미리보기 `preview_level` 은 `automation.manage`, **미리보기 잠금 `preview_locked` 는 어드민 단계만**.
  - `notification_preferences` · `notification_follows`: 본인 줄(`user_id = auth.uid()`) + 활성 멤버십 읽기만. 「새 예약」 개인 조건(`filters`, 묶음 4-b)은 `saveNotificationReservationFilter` → 서비스 롤, 본인 · 세션 회사 · 내 단계 목록에 「새 예약」이 있을 때만. 회사 보관 기간(`retention_days`)은 회사 표 저장 액션과 같은 `automation.manage` 게이트. B1 개인 칸(잠깐 끄기 · 소리 · 배지 · 미리보기 · 탭)은 `native-settings-core.ts` → 서비스 롤, 본인 `'*'` 줄 · 세션 회사만, 지원 보기 `forbidden`, 회사가 미리보기를 잠갔으면 개인 미리보기 `locked`.
    N4: 받는 방식 `saveNotificationDeliveryStyle` · 알림마다 `saveNotificationPreference`(잠긴 알림은 `locked`, 손님 · 급한 · 잠긴 알림의 아침 요약은 `invalid`) · 조용한 시간 — 모두 본인 줄만, 세션 없음 · 지원 보기면 `forbidden`.
    따라가기의 「볼 권한」은 RLS 가 아니라 서버 액션(`followNotificationTarget` → `canFollow` + 대상이 세션 회사 것인지)이 등록할 때, 엔진(`planRecipients`)이 보낼 때 다시 본다(24a §3-3).
  - `notification_scopes`: 읽기 = 본인 줄 또는 `automation.manage`. 건물 · 사람이 같은 회사인지 트리거 `notification_scopes_same_org`(L1)가 모든 쓰기에서 확인(23514).
- `push_subscriptions` · `device_push_tokens`: 본인 줄 읽기 · 지우기(정책은 using · with check 둘 다). **N2 검사(2026-12-11, `202612210102`): authenticated 의 insert · update 권한 회수** — 브라우저가 직접 써서 주소 · 키 검사 · 10개 상한을 건너뛰지 못하게(앱에 직접 쓰는 곳 없음 확인, device_push_tokens 는 RN R3 에서 서버 API 로). N2(2026-12-11) 실제 쓰기는 공용 액션 `src/actions/push-subscriptions.ts`(세션 · 회사 · 지원 보기 아님 확인 → `forbidden`, 회사 · 사람은 세션에서만) → 서비스 롤 — 저장은 `do nothing` 충돌이라 다른 회사 줄을 옮기지 않는다. 로그아웃 정리(`src/lib/push-subscription-device.ts`)는 쿠키의 회사 id + 로그인한 사람 줄만 지운다. B1 기기 목록 · 바꾸기 · 지우기(`listPushDevices` · `updatePushDevice` · `removePushDevice`)도 서비스 롤 + `organization_id` · `user_id` = 세션 조건(남의 기기 id 면 `not_found`), 목록은 `endpoint` 를 돌려주지 않는다.
- B1 알림 버튼 route `POST /api/notifications/action`(서비스 워커가 부름): 쿠키 세션 · Origin = 이 사이트 · `Sec-Fetch-Site` 있으면 same-origin · JSON 본문만. 「확인」 = `acknowledgeNotificationIncidentForSession`(그 사건 알림을 받은 사람만), 「읽음」 = 내 알림만(쿠키 클라이언트 + RLS). 지원 보기 · 회사 없는 세션은 두 버튼 모두 route 가 403(`notificationMemberGate`). 미리보기 설정을 못 읽으면 보내기는 `title_only`(fail-closed).
- `notification_deliveries` · `notification_acks` · `notification_usage_daily`: 정책 없음 — 서비스 롤만.
- `notification_slack_queue`(2026-12-15 `202612310101`): RLS 켬 · 정책 없음 · `public` · `anon` · `authenticated` 권한 회수, `service_role` 만 읽기 · 쓰기.
  함수 `notification_slack_claim(limit)` · `notification_slack_finish(id, result, error, permanent)` · `notification_slack_release(ids)`(마감으로 못 보낸 줄 되돌리기) · `notification_slack_handoff_refill(limit)`(다시 채울 넘김 — 여러 회사를 도는 크론 판정, 틱과 라우트가 같이 씀) — security definer · `search_path ''` · `service_role` 만 실행. 넣기는 서버 코드(`queueSlackNotification`)가 회사 id 를 서버가 정한 값으로만, 보낼 때 출처(넘김)도 그 줄의 회사로만 읽는다.
  `notification_dispatch_tick` 을 같은 마이그레이션에서 다시 정의(기한 된 Slack 줄 · 다시 채울 넘김도 할 일로 봄, 권한 그대로). 역할 시험 `scripts/dev/notif-slack-queue-role-sim.sql`(로컬, 41 · 0).
  `notification_acks` 열린 사건은 `(organization_id, incident_key) where acked_at is null` 부분 고유 — 회사끼리 키가 겹쳐도 되고, 확인(또는 시스템 닫기) 뒤 같은 키로 새 사건(M5).
- 함수 15개(모두 `search_path ''`):
  - `notification_event_key_ok` — 표 제약식이 쓰므로 `authenticated` · `service_role` 실행(D2, 읽기만 하는 immutable 모양 확인).
  - `notification_touch_updated` · `notification_scopes_same_org` — 트리거, 직접 실행 권한 없음.
  - security definer · `service_role` 만 실행 12개: `notification_member_candidates` · `_claim_deliveries` · `_finish_delivery` · `_record_usage` ·
    `_advance_escalation(org, id, from, to, next, due_now)` · `_due_escalations`(집는 순간 SKIP LOCKED + `retry_at` 2분 점유 — 동시 틱은 한쪽만) · `_escalation_failed(org, id, from)`(넘기기 실패 횟수 +1 · 다음 시도 뒤로) · `_ack(org, key, user)` · `_retention_cleanup` · `_dispatch_cron_token_ok` ·
    `_dispatch_tick` · `attendance_reminders_tick`.
  - `notification_ack` · `_advance_escalation` · `_escalation_failed` 는 회사를 인자로 받아 그 회사 줄만 바꾼다. 시스템 닫기(`notification_ack` 의 user null)는 서버 도우미 `closeNotificationIncident` 만 부른다. `notification_ack` 는 받는 사람을 보지 않는다 — 서버 액션
    `acknowledgeNotificationIncident` 가 「세션 회사의 열린 사건 · 이 사람이 그 사건 알림(`payload->>incidentId`)을 받았음」을 먼저 확인한다.
- N3(`202612230101`, 커밋 전): `notification_step_wait_minutes`(immutable, 단계별 기다릴 분) · `notification_cron_call(이름)`(security definer — 정해진 이름 4개만 앱 주소로 부름: `task-reminders` · `daily-maintenance` · `morning-summary` · `daily-checks`, 그 밖은 오류) 모두 public · anon · authenticated 회수, `service_role` 만 실행. 표 권한 · 정책 변경 없음(칸 `escalation_minutes_final` 추가뿐).
- 받는 사람 후보는 한 곳: `notification_member_candidates(org)` = 활성 멤버 · Auth 정지 아님 · 활성 플랫폼 운영자 아님(지원 보기는 멤버십이 없어 원래 빠짐) + 단계.
  권한 키는 엔진이 단계 표(`tierCan`)로 거른다. 근태 알림 · 재류카드 · 버그 신고 받는 사람도 이것을 쓴다(2026-12-10부터 운영자는 이 알림을 받지 않음).
- 공용 액션 `src/actions/notification-settings.ts` · `push-subscriptions.ts`: 세션 없음 · 지원 보기 → `forbidden`(redirect 없음). 판정은 세션 객체를 받는 core 한 곳(`src/lib/notifications/session-gate.ts` `notificationMemberGate` → `settings-core.ts` · `push-devices-core.ts`) — 나중의 앱 API(Bearer)도 같은 함수를 부른다(문서 23 §6-1). 서비스 롤로 쓰므로 모든 쿼리에 `organization_id = 세션 회사` · 본인 `user_id`.

## recurring_work_templates / recurring_work_occurrences

Read:

- Active organization members.

Create/update templates:

- Owner
- Office Admin
- Field Manager
- Platform admins

Complete occurrences:

- Field Manager
- Staff
- Part-time Staff if assigned/allowed
- Office-level roles if needed

## attachments

Read:

- Users who can read the target record.

Create:

- Users who can create or edit the target record.

Delete:

- Users who can delete or edit the target record.

Important:

- Storage path should include organization ID.
- Storage policies must match database permissions.

# Post-MVP Feature Batch RLS (approved 2026-06-09)

All tables below follow the standard org-isolation base: a row is accessible only when the user has an active membership in `row.organization_id`, with platform-admin bypass. Linen, tasks/projects, suggestions, board, and attendance/payroll are implemented. Full detail lives in `docs/engineering/08`–`12` and later migrations.

## linen_items

Implemented.

- Read: all active org members (platform-admin bypass).
- Create / update / delete: `linen.manage` (role defaults: owner, senior_managing_director, office_admin, cs_staff, field_manager) plus platform admin — manage the item master. (Admin UI deferred; RLS is ready.)

## linen_return_records

- Read: all active org members.
- Create: all active org members, `registered_by_user_id = auth.uid()`.
- Update / delete: the author **while an active member** (2026-11-10), plus `linen.manage` and platform admin.
- Evidence columns (`registered_at`, `registered_by_user_id`): trigger forces `now()` / the caller on insert and blocks changes on update (service_role passes). 2026-11-10, `202611100002`.
- Writes from the app go through `linen_submit_return` (same-day merge, submission-id idempotent) and `linen_update_return` (edit, `updated_at` check). Both are SECURITY INVOKER, so the policies above apply unchanged.

## linen_return_record_items

- Read: follows parent `linen_return_records` visibility.
- Create / update / delete: same mutation rule as the parent record (author while an active member, `linen.manage`, platform admin). UPDATE has the same WITH CHECK (2026-11-10).
- `linen_item_id` must belong to the record's organization (trigger, 2026-11-10).
  - 2026-10-19: 초기 마이그레이션(202606100002)의 INSERT 정책만 「작성자 본인」으로 좁아 문서와 달랐다 —
    관리자가 남의 기록 품목을 고치면 DELETE 만 되고 INSERT 가 막혀 품목이 사라졌다. `202610190014` 가
    INSERT 를 UPDATE · DELETE 와 같은 범위(작성자 + 관리 역할 + 플랫폼 관리자)로 맞춘다.

## tasks

Implemented (migration `202606100003_todo_tasks.sql`). RLS uses a `security definer` helper
`is_task_participant(task_id)` to avoid tasks↔participants policy recursion. Reads (lib/tasks.ts)
use the RLS-scoped client; **all writes go through service-role server actions** with explicit
permission checks (author-only core edits, participant workflow, author-leave = full delete,
non-author-all-removed → private). Direct authenticated writes to `task_participants` are denied.

**사용자 쓰기 권한 회수 (2026-10-28, `202610280001_task_write_grants.sql`).** 위 「쓰기는 모두 service-role 서버
액션」은 앱 코드만의 약속이었고 DB 는 막지 않았다 — `authenticated` 에 `tasks` · `task_participants` · `task_updates` ·
`projects` · `project_participants` · `project_sections` 의 INSERT · UPDATE · DELETE(운영 DB 는 TRUNCATE 까지)가 있었고,
쓰기 RLS 정책은 「만든 사람 = 본인 + 같은 조직」만 봐서 project_id · image_urls · deleted_at 을 거르지 않았다. 그래서 직원
누구나(알바 포함) 자기 토큰 + anon 키로 PostgREST 를 바로 불러 다른 팀 프로젝트에 할 일을 넣고, 사진 5장 / 20장 제한 ·
저장 경로 검사를 건너뛰고, 소프트 삭제 대신 아예 지우고, `task_updates` 에 `update_type = 'completed'` · 아무 `created_at`
을 넣어 업무일지 완료 기록을 꾸밀 수 있었다.

- 이 마이그레이션이 위 6개 + `task_occurrence_state` · `task_occurrence_order` · `task_report_schedules` 에서 `anon` ·
  `authenticated` 의 INSERT · UPDATE · DELETE · TRUNCATE 를 회수한다. **SELECT 는 그대로** — 읽기는 사용자 클라이언트 + RLS.
- 앱의 쓰기는 이미 전부 service role(`src/app/mobile/tasks/**` · `src/app/admin/tasks/actions.ts` · `src/lib/task-occurrences.ts` ·
  `src/actions/task-report-schedule.ts`)이라 동작은 바뀌지 않는다. 2026-10-28 코드 확인 — 사용자 세션 클라이언트
  (`src/lib/tasks.ts` · `src/lib/projects.ts` · `src/actions/task-report.ts`)는 읽기만 한다.
- 쓰기 RLS 정책은 지우지 않았다(권한이 없으면 정책까지 가지 않음). 사용자 쓰기를 다시 열려면 정책부터 다시 볼 것 —
  지금 정책으로는 위 구멍이 그대로 열린다.
- 새 할 일 · 프로젝트 계열 표는 `grant select … to authenticated` + `grant all … to service_role` 만 준다.

**Soft delete (2026-07-29):** user task deletion sets `deleted_at` (not a row DELETE). This is
enforced in the **query lib** (`.is("deleted_at", null)` on every list/detail read), **not in RLS** —
RLS intentionally still returns soft-deleted rows so the author's `restoreTask` / `restoreConsoleTask`
(service-role, checked by `canDeleteOrRestoreTask` since 2026-11-25 — author · project owner · developer, and for project
tasks only while the task is in the viewer's `getTaskScope`) can clear `deleted_at`. Owner-approved exception to the hard-delete
policy (CLAUDE.md §9).

- Read: active participants only.
- Create: any active org member when creating a task where they are the original author.
- Update: original author edits core task content; current participants can mutate only shared workflow-state fields through controlled actions.
- **Participant set — add: author OR any current participant (2026-07-31).** Re-sharing is allowed on
  **both** surfaces (`shareTaskWithUsers` mobile / `shareConsoleTask` console); the console had been
  author-only and was opened to match the documented rule. **Removal of others stays author-only**
  (`removeTaskParticipant`; self-removal open to everyone), and flipping `is_directive` stays
  author-only. The console action reconciles the whole set from the picker, so for a non-author it
  drops the removal delta and applies additions only — otherwise a participant could evict others.
  Note: a participant adding someone to a directive makes the new person see it as a directive from
  the ORIGINAL author; the real inviter is recorded in `task_participants.added_by_user_id`.
- Delete: original author only for the canonical task row. Participant self-removal is a separate controlled action.
- **Completion (re-introduced 2026-06-13):** complete/reopen are controlled service-role server
  actions (`completeTask` / `reopenTask`) like every other task write — they stamp/clear
  `status` + `completed_at` + `completed_by_user_id`, write an update-log row, and (on complete) fan
  out a `task_completed` notification. No direct authenticated table write.

### Daily report generation (staff-only) — as-built (2026-06-13)

The Todo **daily report** (업무일지; free, template-based — no LLM) generator is permission-gated
server-side in
`generateDailyReport(date)` via `canGenerateDailyReport(role, can_generate_report)` in
`src/config/roles.ts`:

```txt
role != 'part_time_staff'  OR  profiles.can_generate_report = true
```

- It gathers only the **caller's own** completed tasks for the given Tokyo date.
- A forbidden caller (part-time staff without the flag) is rejected by the server action and shown a
  "권한 없음" popup — UI gating alone is not relied on.
- The per-user `profiles.can_generate_report` flag is toggled by **owner / office_admin** in admin
  user management (`updateMemberReportAccess`). Regular staff are covered by the role check and never
  need the flag.

## task_participants

- Read: active participants on the parent task.
- Create: controlled server action only (service role — `authenticated` 쓰기 권한은 2026-10-28 회수).
- Delete: original author may remove non-author participants; any participant may remove self (서버 액션이 판정).

## task_updates

- Read: active participants on the parent task.
- Create: active participants on the parent task — **서버 액션(service role)으로만** 넣는다. 2026-10-28 전에는 INSERT 정책이
  참여자에게 직접 쓰기를 열어 둬서 `update_type = 'completed'` · 아무 `created_at` 을 꾸밀 수 있었다 → 권한 회수(`202610280001`).
- Update / delete: not required in the first slice unless product rules change later.

## task_occurrence_state

Per-occurrence state for recurring tasks (migration `202607300001_task_occurrence_state.sql`,
2026-07-30). Same participant model as `task_updates`.

- Read: participants only — `is_platform_admin()` OR `is_task_participant(task_id)`.
- Write: **server actions only (service-role).** `authenticated` has SELECT-only; all
  completed/skipped/moved writes go through the task server actions, which enforce
  org-scoping + participant checks. No direct client insert/update.

## 투두 계열의 `is_platform_admin()` 예외 — 앱에서 다시 좁힌다 (2026-09-09)

`tasks` / `task_participants` / `task_updates` / `task_occurrence_*` / `projects` 계열의 select
정책은 모두 `is_platform_admin()` 를 OR 로 달고 있다. 조직 간 운영·복구를 위해 **유지한다.**

다만 투두는 **개인 업무 공간**이다(`docs/product/18-todo-task-workflow.md` → "2026-09-09 투두
가시 범위"). 2026-09-09, 이 예외 때문에 플랫폼 관리자 계정 하나가 조직 전원의 개인 투두를 자기
「오늘」 목록에서 보고 있었다 — 앱 쿼리가 참여자 조건을 RLS 에만 맡기고 있었기 때문이다.

**정책은 바꾸지 않았다.** 대신 투두 화면이 쓰는 읽기 경로를 `src/lib/tasks.ts` 의
`getTaskScope(session)` 로 다시 좁혔다(조직 격리와 같은 원칙 — 서버에서 강제, UI 필터에 의존하지
않음). 적용 함수 표는 `docs/engineering/09-todo-task-technical-design.md` → "가시 범위 게이트".

> 새 투두 읽기 경로를 추가할 때는 그 게이트를 함께 통과시킨다. RLS 만으로는 관리자 계정에서
> 막히지 않는다.

## 할 일 · 프로젝트 직접 읽기 보강 (2026-11-25)

`supabase/migrations/202611250001_task_project_read_hardening.sql` — **운영 적용 · 확인 완료(2026-11-25 — 9개 표 anon 권한 없음 · authenticated 는 SELECT 만 · 읽기 정책 5개 조직 조건 확인).** 앱을 거치지 않고 PostgREST ·
Realtime 으로 직접 읽을 때의 빈틈만 닫는다. 누가 무엇을 볼 수 있는지(권한 규칙)는 그대로고, 활성 멤버에게 보이는 행도 그대로다.

| 표 | 빈틈(앞 정책) | 닫은 방법 |
| --- | --- | --- |
| `task_participants` · `task_updates` | `is_task_participant(task_id)` 만 봐서(202609040001) 조직에서 나간 사람도 참여자 행이 남아 있으면 명단 · 메모 · 완료 기록을 읽었다(이 표엔 `organization_id` 가 없어 조직 조건이 안 닿았다) | 참여자 조건 + **부모 할 일 조직의 활성 멤버**(`exists tasks … organization_id = any(current_user_active_organization_ids())`) |
| `project_participants` · `project_sections` | `is_project_participant(project_id)` 만(202609080001) — 같은 빈틈 | 참여자 조건 + **프로젝트 조직의 활성 멤버** |
| `task_report_schedules` | 본인만 봤고 조직 소속은 안 봤다(202610200005) | 본인 + 그 조직 활성 멤버 |
| 9개 표 모두 | `anon` 에 기본 권한이 붙어 있을 수 있었다 | `anon` 은 모두 회수, `authenticated` 는 쓰기 · truncate · references · trigger 회수 후 select 만 |

- `anon` 표 권한 회수는 `202611130100`(anon 이 읽어도 되는 표의 헬퍼 함수 EXECUTE 를 남김)과 다르다 — 이 9개 표는 anon 으로 읽는 곳이
  없고(grep), 토큰 없이 붙은 실시간 구독은 원래 거절된다(`live-refresh.tsx` 72-74줄). 선례: `202611200003` 의 reservations. 파일 전체는
  `begin; … commit;` 한 거래.
- 사용자 세션 쓰기는 없다(2026-11-25 전수 grep — 쓰기 · 되살리기 모두 service role). 사용자 세션 읽기: `src/lib/tasks.ts` ·
  `src/lib/projects.ts` · `src/actions/task-report.ts`, 실시간: `src/lib/live-sources.ts` → `live-refresh.tsx`(로그인 토큰).
- **`tasks` 읽기 정책의 `deleted_at` 은 일부러 그대로.** 실시간 삭제 신호(소프트 삭제 UPDATE)가 다른 사람 화면에 가려면 지운 행이
  RLS 를 통과해야 하고, `loadTaskScope` 도 지운 행을 포함해 읽는다. 위 「Soft delete」 와 같은 판단.
- 프로젝트 멤버가 남의 할 일 기록 · 참여자 명단을 못 보는 것(예전과 같음), 남의 할 일을 완료 · 다시 열기 · 건너뛰기 하는 문제(서버 액션
  권한 — 미결정)는 바꾸지 않았다.
- 검사: `src/lib/__tests__/task-project-read-hardening.test.ts`(정적 + `FOLDY_PGLITE_DIR` 로 anon · authenticated · service_role 실제 읽기 · 쓰기,
  적용 전후 표마다 보이는 행 수 비교).
- **할 일 점검 묶음 2(2026-11-25, 마이그레이션 없음).** 회차 건너뛰기(`skipOccurrenceIfOpen`) · 반복 완료(`completeOccurrence`,
  `src/lib/task-occurrences.ts`)는 서비스 키로 `task_occurrence_state` 에 `organization_id` 를 넣어 «없으면 넣기»(`ignoreDuplicates`)로 쓴다.
  이미 행이 있을 때 조직 · 할 일 · 날짜 조건 UPDATE(`state <> 'completed'` 일 때만)는 완료 쪽만 하고, 건너뛰기는 그 행을 읽기만 한다.
  권한 판정(`requireSessionAndTask` · `resolveTask`)은 그대로.

## board_posts

- Read: all active org members.
- Create: **all active roles including part_time_staff** (confirmed 2026-06-09).
- Update / delete: author own posts; admin-capable roles moderate all (pin, archive, delete).
- **Reports · blocks (2026-10-06):** `board_reports` · `user_blocks` are service-role only (RLS on, no policies). Any active member may
  report others' posts/comments and block other same-org members; only holders of capability **`board.moderate`** (default owner · office_admin, individually grantable/deniable) see the queue and
  resolve (`canModerateBoard`); reporters may withdraw their own pending/dismissed reports. All checks live in `src/actions/board-moderation.ts`. See `docs/product/23-board-workflow.md` §12-C.

## staff_suggestions

**As-built (Step 1 — schema, migration `202606160001_staff_suggestions.sql`, 2026-06-16):**

- RLS enabled on `staff_suggestions`, `staff_suggestion_references`, `staff_suggestion_comments`.
- **Read** (SELECT policy on all three): `is_platform_admin()` OR `can_view_staff_suggestion(id)` —
  a `SECURITY DEFINER` helper that returns true for the author, the recipient, or a referenced user
  (references checked via the join table; definer-rights so it never recurses through these policies).
- **Writes**: no INSERT / UPDATE / DELETE policies exist, so direct authenticated writes are denied.
  All mutations are routed through **service-role server actions** (added in later steps), which carry
  the business rules below. `grant select, insert, update, delete ... to authenticated` is present but
  inert for writes without a policy; `grant all ... to service_role` lets the service role bypass RLS.

Business rules enforced by the implemented server actions:

- Create: any active org member; recipient required, same org, `<> author` (DB also checks this).
- Update / delete main suggestion by author: own row only while `status = 'submitted'`.
- Update status fields (`status`, `hold_reason`, `completion_note`): recipient only (DB CHECKs already
  require a hold reason for `on_hold` and a completion note for `completed`).
- Referenced-user rows: managed by the author only while parent suggestion is `submitted`; referenced
  user must be same-org and not the author/recipient.
- Comments: visible participants can insert; only the comment author can update/delete.

## customer_complaints / complaint_comments / external_reviews / review_translations

`customer_complaints` 및 `complaint_comments`의 현재 구현은 조직 활성 멤버 SELECT와 service-role 서버
액션 쓰기 경계를 사용한다. 수동 컴플레인 작성·상태·댓글 권한은
`docs/product/25-complaint-workflow.md`의 역할 계약을 따른다.

구현된 `external_reviews` / `review_translations` 정책은 다음과 같다.

- SELECT: `is_platform_admin()` 또는 `has_active_membership(organization_id)`.
- INSERT / UPDATE / DELETE: authenticated 직접 정책을 만들지 않는다. Beds24 동기화 서버 경로만
  service role로 UPSERT하며, 같은 조직 안에서만 예약·객실·컴플레인 연결을 검증한다.
- **칸 단위 읽기 권한(2026-11-10, `202611100003`)**: `authenticated` 에는 표 전체 `select` 가 없고 `private_feedback` ·
  `raw_payload` 를 **뺀** 칸에만 `select` 가 있다(`anon` 은 권한 없음). 예전 표 전체 grant(`202608050001`)로는 조직 구성원
  누구나 PostgREST 로 Beds24 원본과 비공개 피드백을 직접 꺼낼 수 있었다. 사용자 연결의 `select *` · 두 칸 select 는
  `permission denied` 다. **이 표에 칸을 더하면 `authenticated` 에 그 칸 select 를 따로 줘야 한다.**
- `raw_payload`는 서버(service_role) 전용 — 수집 · 재연결 · 진단만 읽는다.
- `private_feedback`(Airbnb 비공개 피드백)은 보이는 사람은 그대로(조직 활성 멤버, **상세에서만**)이지만 읽는 길은
  서버다: `getExternalReview` 가 보통 칸을 사용자 연결로 읽어 RLS 로 접근을 판정한 뒤, 통과하면 이 칸만 service_role 로
  같은 조직 · 같은 id 로 읽는다. 목록·집계 · 내보내기에는 넣지 않고 위험도·평점 집계에 반영하지 않는다.
- 외부 리뷰에서 수동 컴플레인을 만드는 서버 액션은 `canWriteComplaint` 역할을 재검증하고,
  review와 새 complaint의 `organization_id`가 일치하는지 확인한다. 동일 리뷰의 중복 전환은 만들지 않고 이미 연결된
  컴플레인 id 를 돌려준다(부분 유니크 인덱스 + 연결이 비어 있을 때만 연결, 실패하면 넣은 컴플레인을 지운다, 2026-11-10).
- 수기 컴플레인 수정 · 삭제 · 상태 변경 서버 가드는 `complaintRights()` 하나(상태 = `complaint.manage`, 수정 · 삭제 =
  작성자 + `complaint.write` 또는 `complaint.manage`). 등록 시 건물 · 객실 · 예약 id 가 세션 조직 것인지 확인한다.
  `customer_complaints` · `complaint_comments` 의 `submission_id` 는 조직별 부분 유니크(중복 등록 막기).
- `review_translations` SELECT는 부모 `external_reviews`와 동일하게 조직 활성 멤버 및 platform admin으로
  한정한다. **단 `source_part = 'private'`(비공개 피드백 번역) 줄은 일반 사용자 select 에서 뺀다**(2026-11-10,
  `202611100003` 정책 `review translations: members read non-private` 로 교체 — 원문 칸 권한 회수와 맞춤). 앱은 번역을
  서버(service_role)로만 읽고 쓰며, 상세는 사용자 연결로 리뷰를 읽어 볼 수 있는지 판정한 뒤에만 부른다. INSERT / UPDATE / DELETE는 authenticated에 직접 허용하지 않고, 서버의 DeepL 요청·캐시 경로만
  service role로 처리한다. 부모 리뷰와 translation의 조직 ID 일치, 목표 locale(`ko`/`ja`/`en`),
  `source_part`(`review`/`positive`/`negative`/`headline`/`private`), 원문 hash를 서버에서 검증한다.
- Beds24 리뷰 수집 경로는 `rooms.external_room_id` / `properties.external_property_id`가 요청 조직에
  속하는지 확인한 뒤에만 호출 대상에 넣는다. Booking.com 리뷰의 `reservation_id` 역조회도 같은 조직의
  `reservations`로 한정하며, 조직이 다르면 예약·객실을 연결하지 않고 null로 남긴다.

위 정책은 `202608050001`(표 · RLS) 과 `202611100003`(칸 권한 · 중복 막기) 로 구현돼 있다. 기존 적용 migration 은 수정하지 않는다.

## Attendance / Payroll tables

**As-built (Step 1 — schema, migration `202606170001_attendance_payroll.sql`, 2026-06-17).** This is the
session-first model (supersedes the earlier `attendance_events` / `employment_profiles` draft). 11
tables, all with **read-only RLS** (no write policies → direct authenticated writes are denied; all
authoritative writes go through **service-role server actions** in later steps). `grant select, insert,
update, delete ... to authenticated` is present but inert for writes without a policy; `grant all ... to
service_role` lets the service role bypass RLS.

Permission foundation:

- `memberships.attendance_payroll_admin boolean not null default false` — explicit per-membership
  attendance/payroll privilege.
- `can_manage_attendance_payroll(org)` SECURITY DEFINER helper = `is_platform_admin()` OR an active
  member who is the org `owner` or carries `attendance_payroll_admin`. **Site master / QR issuance stays
  owner-only** (app-enforced via `has_org_role(org, ['owner'])`); not broadened by this helper.

Read (SELECT) policies — "own rows, or org-wide for privileged admins" unless noted:

- `attendance_sites`: any **active member** may read (the clock UI needs site name/coords/radius;
  coordinates aren't secret).
- `attendance_qr_tokens`: **attendance settings only** — 2026-11-11 (`202611110001`) policy 「attendance settings can read qr tokens」:
  `is_platform_admin()` or `has_capability(org, auth.uid(), 'attendance.settings')`; payroll viewers no longer read tokens
  (tokens authorize attendance; clock-in resolves the token server-side via service role).
- `attendance_trusted_devices` (2026-07-31): own rows, or `owner`/`senior_managing_director`/
  `office_admin` (분실·퇴사 시 해지해야 하므로). UPDATE 정책은 **해지(revoke) 용도로만** 열려 있고,
  발급/갱신은 쿠키 원문을 다루므로 service-role 서버 액션에서만 수행한다(INSERT 정책 없음).
  ⚠ 이 테이블의 자격증명은 **출근/퇴근 打刻 두 가지만** 허용한다. 다른 어떤 권한 판단에도 쓰지 않으며
  `middleware.ts` 의 보호 경로를 넓히지 않는다. GPS 필수 + 사이트 반경 검증은 그대로다.
- `attendance_sessions`: own (`user_id = auth.uid()`) or privileged admin (review queue / dashboard).
- `attendance_breaks`: session owner (resolved via the parent session) or privileged admin.
- `attendance_attempt_logs`: **privileged admins only** (diagnostics; no payroll effect).
- `attendance_org_settings` (2026-12-17, `202701170101`, 운영 적용): select = 그 회사 활성 구성원 또는 승인된 지원 접근, 고른 회사 제한
  (restrictive). `authenticated` 는 select 만, `anon` 은 권한 없음 — 쓰기는 `service_role` 서버 액션(`attendance.settings`)만.
  검증: `scripts/dev/early-clock-in-role-sim.sql`.
- `attendance_correction_requests`: requester (`requested_by_user_id`) or privileged admin.
- `attendance_session_audits`: **privileged admins only** (manager-side trail).
- `employment_type_history` / `hourly_rate_history`: own rows (the monthly pay view shows the user their
  own type/rate segments) or privileged admin. Other users' wage figures never leak to non-admins.
- `attendance_pay_allowances` (implemented 2026-07-10, migration `202607100001`): read-only RLS —
  `has_active_membership(org) AND (target_user_id = auth.uid() OR can_view_payroll(org))` (권한 키로 바뀜 —
  `202610210005_capability_per_person`; 문서 정정 2026-12-02).
  Org-wide (`target_user_id IS NULL`) rows reach a worker only through the service-role monthly pay view,
  never a direct client read. No write policies; `createAttendanceAllowance` / `cancelAttendanceAllowance`
  (service-role, `isAttendancePayrollAdmin`-gated) perform all writes and reject changes to a finalized
  user-month until it is reopened.
- `attendance_month_snapshots`: own pay rows or privileged admin (finalization queue / dashboard).
- `attendance_export_logs`: **privileged admins only**.

**Transport reimbursement (2026-06-26, migration `202606260001`).** `transport_reimbursement_reports`
/ `transport_reimbursement_items` / `transport_reimbursement_item_images` are **read-only RLS, no write
policies** (same pattern as the attendance foundation — all authoritative writes go through service-role
server actions; `service_role` bypasses RLS). SELECT policy on all three: `has_active_membership(org)`
**AND** (`user_id = auth.uid()` OR `can_manage_transport(org)`) — i.e. own rows for any active
member, org-wide for holders of the `transport` capability (`202610210005_capability_per_person` replaced the
original `can_manage_attendance_payroll`; 문서 정정 2026-12-02). This is the **same
privilege helper as payroll, but a fully separate dataset** from `attendance_month_snapshots`. Reuses
the shared `set_updated_at()` trigger.

**Annual leave — Phase 1 historical slice (2026-07-06, migration `202607060001`; later phases implemented).** `annual_leave_baselines`
is **read-only RLS, no write policies** — identical shape to transport reimbursement above: own row
for any active member, org-wide for org owner / `attendance_payroll_admin` / platform admin. All
writes go through `setAnnualLeaveBaselineAction` (`src/app/mobile/attendance/leave/actions.ts`,
service-role), which also sets `profiles.hire_date`. This migration deliberately does NOT add a leave
request/approval table — that workflow is still a planning draft (see
`docs/product/26-annual-leave-workflow.md`).

**Annual leave — Phase 2, stage 1 historical slice (2026-07-06, migration `202607060002`; approval/doc stages implemented later).** `annual_leave_requests` is
**read-only RLS, no write policies** — own row for any active member, org-wide for a NEW privilege
helper `is_leave_approver(org)` (checks `memberships.leave_approver_role is not null`, same shape as
`can_manage_attendance_payroll` but keyed off a role-enum column instead of a boolean, since the
future printed document needs to know which stamp box — 부서장/대표 vs 전무 — an approval fills).
Initial writes went through `submitLeaveRequestAction` / `cancelLeaveRequestAction`
(`src/app/mobile/attendance/leave/actions.ts`, service-role). Later admin actions added approve,
reject, revoke, proxy/self creation, balance management, documents, and exports while preserving the
same service-role and approver gates. Storage policies mirror the transport-reimbursement
5-part-path pattern, scaled to this table's 4-part path
(`{org}/annual-leave-requests/{request_id}/{file}`), open to all active members including
`part_time_staff` (same precedent as attendance-corrections/transport uploads) even though this
feature itself targets salary-based regular employees only.

**Annual leave — team calendar visibility (2026-07-06, migration `202607060003`).** A second, additive
SELECT policy `annual_leave_requests_org_approved_select` grants any active org member read access to
rows where `status = 'approved'`, org-wide — confirmed policy: the mobile leave calendar shows every
employee's approved leave (including the viewer's own), but pending/rejected/draft/cancelled stay
private (visible only via the existing self-or-approver policy). Combined with that policy, the net
effect is: own rows (any status) + approver/admin rows (any status) + everyone's approved rows.

**2026-11-11 (`202611110002`) — 위 정책을 뺐다.** 조직 전원이 승인된 휴가의 사유 · 긴급 연락처까지 읽을 수 있었다. 팀 캘린더는
`listApprovedLeaveForMonth`(service_role, 필요한 칸만)로 읽으므로 영향 없다. 남는 읽기: 본인 행 + 결재자/관리자 행.
`approve_annual_leave_request_atomic` · `annual_leave_half_day_span` 실행은 service_role 만(authenticated · anon 회수). 0-J J3c `approve_annual_leave_request_sole_admin`(어드민 혼자인 회사의 본인 승인 — 함수 안에서 잠그고 세기)도 service_role 만.
Storage `request-images` 삭제: 교통비 경로는 본인 또는 `transport.manage`, 휴가 사진 경로는 본인 또는 `leave.approve` 만
(예전엔 같은 조직 구성원 누구나 지울 수 있었다). 서버 규칙: 연차 자기 승인 금지(`self_approval`), 교통비 자기 정산서 처리 금지(`self_review`),
기준 잔여 본인 확인 금지(`self_confirm`).

**2026-11-25 (`202611250002`, 운영 적용 · 확인 완료 2026-11-25) — 교통비 영수증 비공개 버킷.** 예전엔 공개 버킷 `request-images` 라 주소만 알면
누구나 영수증을 볼 수 있었고, 올리기 정책은 경로 모양 · 조직 구성원만 봐서 남의 정산서 폴더 · 제출된 정산서 폴더에도 올릴 수 있었다.
- 새 버킷 `transport-receipts`(**public = false**). `authenticated` 에는 **올리기(INSERT) 정책만** 있다 — 경로 5단계 · 안전한 파일 이름 ·
  활성 구성원 · 그 보고서와 항목이 **본인 것 · 같은 조직 · 짝이 맞고 · 고칠 수 있는 상태**(draft · rejected · changes_requested)일 때만.
  읽기 · 지우기 정책은 없다 → 보기는 서버(service_role)가 만든 10분 서명 주소로만, 지우기는 서버만.
- `request-images` 의 교통비 올리기 정책(「org members can upload transport reimbursement images」)도 같은 조건으로 좁혔다(배포 직후 예전 화면이
  예전 버킷으로 올려도 남의 폴더 · 잠긴 정산서에는 못 올리게). platform admin 가지는 뺐다.
- `request-images` 의 교통비 **지우기** 정책(「org members can delete transport reimbursement images」, 202611110002)은 **버렸다**(다시 만들지 않음).
  올린 사람 · `transport.manage` 가 정산서 상태와 상관없이 지울 수 있어, 제출 · 승인된 정산서의 영수증 파일을 브라우저에서 바로 지울 수 있었다.
  앱은 브라우저에서 교통비 파일을 지우지 않는다 — 지우기는 서버(service_role, `removeTransportReceiptFiles`)만. 연차 증빙 지우기 정책 ·
  다른 기능의 `request-images` 지우기 정책(4칸 경로)은 그대로다.
- 트리거 함수 3개(`guard_transport_item_image_insert` · `guard_transport_item_image_delete` · `guard_transport_item_delete`)는 security invoker,
  `public` · `anon` · `authenticated` 실행 회수. 잠금 순서는 셋 다 항목 → 정산서(교착 방지). 사진 행 `(item_id, storage_path)` 유일 색인.
  시험 `transport-receipts-private-bucket.test.ts`(PGlite, 실제 역할로 — 예전 지우기 정책을 넣어 두고 지우기가 막히는지 · 겹친 행 정리 · 다시 돌리기까지).

**Membership permission overrides — implemented (schema 2026-07-09; UI/actions/enforcement 2026-07-13).**
`membership_permission_overrides` is **read-only RLS, no write policies** (same service-role write
boundary as attendance/transport/annual-leave above). Single SELECT policy
`membership_permission_overrides_owner_admin_select`: `has_org_role(org, ['owner'])` OR
`is_platform_admin()` — i.e. `owner`, owner-equivalent `senior_managing_director`, and
`developer_super_admin` may read overrides.
`office_admin` cannot (unlike role changes, where it has partial authority). A self-view policy is an
open question in `docs/product/27-permission-override-workflow.md` and is deliberately NOT added yet.
INSERT/UPDATE/DELETE have no policies, so all grant/revoke goes through the implemented service-role server
actions (`service_role` bypasses RLS). A DB CHECK `granted_by_user_id <> user_id` blocks self-grant at
the DB level (double defense).

A new SECURITY DEFINER helper `has_permission_override(org, user, key)` (same shape as `has_org_role` /
`is_leave_approver`) returns true iff an active grant exists (`revoked_at is null AND expires_at >
now()`). Migration `202607130004_permission_override_enforcement.sql` references it from order,
maintenance, and property/room policies. The report-generation override is enforced in application
code. Grant/revoke/list UI is live on `/admin/users/[id]`.

**Step 2 (2026-06-17) — site/QR write path (later admin UI implemented).** Site master + QR lifecycle writes go through the
service-role helpers in `src/lib/attendance-sites.ts` (create/update/activate site, issue/reissue/revoke
QR; QR issuance is atomic via `issue_attendance_qr`, migration `202606170002`). These helpers are
caller-agnostic and do not check the caller; the live admin settings actions enforce owner-equivalent/
platform-admin authorization before calling them. The dev-only `GET /api/dev/attendance/temp-qr`
tool remains separately gated to local development (`NODE_ENV=development`,
`ENABLE_LOCAL_DEV_TOOLS=true`, and local/LAN host).

**Step 3 (2026-06-17) — worker clock-in/out write path.** `submitAttendanceScan`
(`src/app/mobile/attendance/actions.ts`, service-role) is the first authoritative session writer: it
authenticates the user + org, validates the QR token / site / GPS-radius server-side, enforces
one-open-session-per-user, and writes `attendance_sessions` + `attendance_attempt_logs`. RLS stays
read-only (no write policies); the action holds the rules. Workers read their own sessions via the
read policy; `getCurrentOpenSession` uses the service client but is org+user scoped.

**Step 4 (2026-06-17) — break write path.** `startBreak` / `endBreak`
(`src/app/mobile/attendance/actions.ts`, service-role) write `attendance_breaks` after re-checking the
caller owns an open session server-side (auth + org). One open break at a time; clock-out is blocked
while a break is open. RLS for `attendance_breaks` stays read-only (session owner or admin); workers
read their own break rows through the parent-session policy.

**Step 5 (2026-06-17) — self-view reads.** `src/lib/attendance-history.ts`
(`getAttendanceHistory` / `getAttendanceTodaySummary`) reads sessions + breaks + site names for the
**history screen**. It uses the service client but is **strictly self-scoped**: every query pins
`user_id` to the authenticated session user (+ org) and never accepts a target user id from the client,
so a user cannot reach another user's attendance by tampering with params/query strings. (The
participant RLS read policies are the backstop; the self-scoping is enforced in the query layer.) No
org-wide reads here — the admin review queue is a later step.

**Step 6 (2026-06-17) — correction request write/read path.** `createAttendanceCorrectionRequest`
(`src/app/mobile/attendance/actions.ts`, service-role) writes `attendance_correction_requests` after
**self-only** checks (a linked session must be the caller's own → else `forbidden`) and a **current/
previous Tokyo month** range check (→ else `out_of_range`). It only suggests values; it never mutates the
session (no auto-apply). Reads (`src/lib/attendance-corrections.ts`) pin `requested_by_user_id` to the
authenticated user. Correction photos upload to `request-images/<org>/attendance-corrections/...`;
storage RLS migration `202606170003` whitelists that folder (part-time members included, since
attendance is open to all active members). The participant RLS read policy on
`attendance_correction_requests` (requester or admin) is the backstop; admin approve/reject is Step 7.

**Step 7 (2026-06-17) — admin review (org-wide).** First org-wide attendance surface. The privilege gate
`isAttendancePayrollAdmin(service, org, userId)` (`src/lib/attendance-review.ts`) = platform admin OR
active `owner` / `attendance_payroll_admin` member; **site-master management stays owner-only** (not
broadened). The review-queue read (`getAttendanceReviewQueue`) is caller-agnostic (the web-dashboard
caller must gate it; the `can_manage_attendance_payroll` SELECT RLS policies from Step 1 are the
backstop). The write actions (`src/app/admin/attendance/actions.ts`: approve / reject / in-review)
**enforce the gate themselves** before any write. Approve mutates the linked session (service-role) +
writes `attendance_session_audits`; reject never touches the session. Workers still only read their own
rows; admins read org-wide via the privileged SELECT policies. No org-wide UI yet (web dashboard).

**Step 8 (2026-06-17) — manual admin management.** `createManualAttendanceSession` /
`updateAttendanceSessionAdmin` / `invalidateAttendanceSession` (`src/app/admin/attendance/actions.ts`,
service-role) all **enforce `isAttendancePayrollAdmin` server-side** before any write, require a
mandatory reason, and write `attendance_session_audits`. Create validates the target is an active org
member + sites belong to the org. Invalidate sets `status='invalid'` (no hard delete) — preserving the
"invalidate / supersede, never erase" rule. Site-master management stays owner-equivalent/platform-admin
only. The admin review and manual-management UI is live under `/admin/attendance/*`.

**Step 10 (2026-06-18) — hourly pay self-view.** `src/lib/attendance-pay.ts` (`getMonthlyPayView`) reads
sessions + breaks + the user's own `hourly_rate_history` / `employment_type_history` and is **strictly
self-scoped** (pins `user_id` to the authenticated user + org; no client target). It produces EXPECTED
pay only (no writes, no finalization). Org-wide compensation visibility remains restricted; other
users' rate/history/pay never load for ordinary workers. Employment/rate management is implemented in
the privileged admin wages console; the dev-only seed route remains for local testing.

**Implemented — attendance allowances (2026-07-10, migration `202607100001`).**
`attendance_pay_allowances` follows the same payroll-sensitive boundary: no direct authenticated writes,
service-role server actions only (`createAttendanceAllowance` / `cancelAttendanceAllowance`), and
server-side `isAttendancePayrollAdmin` enforcement for create/cancel. Self pay reads include only
allowances applicable to the authenticated user's own monthly pay view (surfaced through the service-role
`getMonthlyPayView`). Org-wide allowance management and payroll-panel visibility are limited to `owner` /
`attendance_payroll_admin`. The server actions check finalized snapshots and reject allowance changes for
a closed user-month (per-user for a targeted row, any-finalized for an org-wide row) unless that month is
reopened first.

**Step 11 (2026-06-18) — monthly finalization.** `finalizeAttendanceMonth` / `reopenAttendanceMonth`
(`src/app/admin/attendance/actions.ts`, service-role) **enforce `isAttendancePayrollAdmin` server-side**;
reopen requires a reason. They write `attendance_month_snapshots` and an `audit_logs` row each. The
worker pay self-view reads the current `finalized` snapshot via `getMonthlyPayView` (still self-scoped to
the authenticated user). `attendance_month_snapshots` RLS stays read-only (own pay rows or privileged
admin, from Step 1); writes go through the privileged actions only. The admin payroll UI exposes
finalize/reopen with these same gates.

**Step 12 (2026-06-18) — org-wide payroll totals (deleted 2026-11-11, unused).** `getPayrollTotals(org, ym)`
(`src/lib/attendance-payroll-totals.ts`) reads ORG-WIDE compensation (finalized snapshots + every hourly
worker's expected pay + site rollup). It is **caller-agnostic and the caller MUST gate it with
`isAttendancePayrollAdmin`** (owner / `attendance_payroll_admin`) — same pattern as the review queue; the
`can_manage_attendance_payroll` SELECT RLS on `attendance_month_snapshots` is the backstop. Regular users
and hourly workers never reach org-wide totals (they only see their own pay). Read-only; no writes;
the totals are surfaced in the privileged admin attendance/payroll console.

**Step 13 (2026-06-18) — finalized-only export.** `runPayrollExport` (`src/lib/attendance-export.ts`,
service-role) **enforces `isAttendancePayrollAdmin` itself** before reading any finalized snapshot, then
writes an `attendance_export_logs` audit row. Export is **finalized data only**; regular users / hourly
workers can never export. The server actions (`exportMonthlyPayroll` / `exportUserPayroll`, deleted 2026-11-11) and the
dev-only route (`/api/dev/attendance/export`, dev-gated AND privilege-gated) both go through it. The
admin console additionally exposes localized Excel and print-to-PDF exports.

**Step 14 (2026-06-18) — notifications + reminder.** Admin attendance alerts (`attendance_activity`) target
**owner / `attendance_payroll_admin` only** — `getAttendancePayrollAdminUserIds` resolves the recipients
server-side and `notifyAttendanceAdmins` never broadens visibility; regular workers never receive org-wide
attendance/payroll alerts. The 18:30 reminder targets the worker themselves. `attendance_open_session_reminders`
RLS is **own read** (owner of the row or platform admin); writes go through the self-only
`respondOpenSessionReminder` action (service-role). Unique constraint is
`(organization_id, user_id, operating_date)` — org-scoped (migration `202606180003`; prior constraint
was missing `organization_id`). The scan `/api/attendance/reminders` is
CRON_SECRET-gated (header only since 2026-11-11; no anonymous trigger; not registered as a cron). In-app delivery only.

**근태 쓰기 함수 (2026-11-11, `202611110001`).** 근무 넣기 · 바꾸기 · 마감 DB 함수와 마감 가드 트리거는 service_role 만 실행한다 —
권한 확인(`attendanceCan`)은 부르는 서버 액션이 먼저 한다. `authenticated` 는 실행할 수 없다(PGlite 로 확인).

Business rules already enforced (Step 3) / to enforce later in server actions: one open session per user
(done); sites required (done); GPS mandatory + within radius (done); PWA active method `gps_qr` (done;
`gps_wifi` modeled but inactive); midnight-crossing flagged `review_required` (baseline done);
sites required (no free-text locations); GPS mandatory; PWA active method `gps_qr` (`gps_wifi` modeled
but inactive); clock-out blocked while a break is open; correction window = current + previous month;
reject comment required on correction reject; finalization (owner / `attendance_payroll_admin`) blocked
while review-required / pending-correction / open / reopened items remain; export covers finalized data
only. See `docs/engineering/11-attendance-payroll-technical-design.md`.

## audit_logs

Read (2026-12-07 부터 — 위 「audit_logs — 활동 로그」 절이 기준):

- `activity_log.view` 를 가진 회원(대표 · 전무 기본, 개발자는 회원 + platform_bypass). 플랫폼 관리자 전용 정책은 지웠다.

Create:

- Server functions/system only.

Update/delete:

- No normal user updates/deletes.

## Auth / Identity Linking Contract

"**Same email = same account**" is a confirmed product policy. Its enforcement currently depends on **Supabase Auth configuration**, not application code:

- **Automatic identity linking must be enabled**, and **email confirmations must be required**. Under these settings, when a Google sign-in's email matches an existing user's *confirmed* email, Supabase links the Google identity to that user instead of creating a duplicate (verified in this project: the owner account carries both `email` and `google` identities).
- The **email-signup** path additionally handles the reverse collision in app code: `supabase.auth.signUp` returning a user with `identities.length === 0` means the email already exists, and the user is redirected to log in (`resume_existing_account`) — `src/app/auth/actions.ts`.
- **Google sign-in** (`signInWithGoogle`) does **not** add explicit linking/collision handling; it relies on the Supabase behavior above. A manual `linkIdentity` flow (the designed "계정 연결" screen) is intentionally **not** wired yet, because Supabase enforces email uniqueness today.
- **Risk if the config drifts:** if email confirmation or automatic linking is turned off, a same-email Google sign-in could diverge into a separate account. If that policy is ever needed independent of the Supabase setting, wire the manual link-identity flow.

> **Action item:** confirm in the Supabase dashboard (Auth settings) that automatic account linking is on and email confirmations are required.

## 게시판 (board_posts / board_post_reads / board_comments / board_reactions)

마이그레이션 `202606250001_board.sql` (2026-06-25 적용).

> **2026-11-25 `202611250004_board_bug_direct_write_revoke.sql` (운영 적용 2026-11-26): 쓰기는 서버 키만.**
> 네 표와 `bug_reports` 에서 `authenticated` 의 INSERT · UPDATE · DELETE · TRUNCATE · REFERENCES · TRIGGER 를 거두고(`grant select` 만 남김),
> `anon` 은 전부 거뒀다. 아래 INSERT · UPDATE · DELETE 정책 13개는 `drop policy if exists` 로 버렸다 — **SELECT 정책 5개만 남는다.**
> 앱은 이미 모든 쓰기를 서버 액션 + service role 로 하므로(사용자 키로 쓰는 곳 없음) 앱 동작은 그대로다. 예전엔 공개 키로 바로 쓰면
> 서버 액션 검사(`board.write` · 고정 · `bug_reports` 상태 제한 등)를 건너뛸 수 있었다.
> 아래 INSERT · UPDATE · DELETE 줄은 **그 전 상태 기록**이다. 회귀 테스트: `src/lib/__tests__/board-bug-write-revoke.test.ts`(PGlite, 역할별 쓰기 42501).
> 서버 액션의 쓰기 조건(조직 · `deleted_at is null` · 상태 · 0줄 처리)은 `docs/product/23-board-workflow.md` §4 · §12-C, `25-bug-report-workflow.md` 「Server Write Rules」.

**board_posts**
- SELECT: `deleted_at is null AND has_active_membership(organization_id)`
- INSERT: `created_by_user_id = auth.uid() AND has_active_membership(organization_id)` — part_time_staff 포함 전체 활성 멤버
- UPDATE: `deleted_at is null AND (created_by_user_id = auth.uid() OR has_capability(org_id, auth.uid(), 'board.manage'))`(`202610210007`)
- DELETE: `created_by_user_id = auth.uid() OR has_capability(org_id, auth.uid(), 'board.manage')`(`202610210007`)

**board_post_reads** — 자기 row 만 read/insert/update (user_id = auth.uid())

**board_comments**
- SELECT: `deleted_at is null AND has_active_membership(organization_id)`
- INSERT: `created_by_user_id = auth.uid() AND has_active_membership(organization_id)` — `allow_comments` 체크는 서버 액션 레벨에서 수행 (RLS 정책에 포함되지 않음)
- UPDATE: **정책 없음(서버 키만)** — 표 단위 grant 는 있지만 UPDATE 정책이 없어 authenticated 는 어떤 줄도 바꿀 수 없다(`202606250001_board.sql:156-177`).
- DELETE: `created_by_user_id = auth.uid() OR has_capability(org_id, auth.uid(), 'board.manage')`(`202610210007` 에서 역할 목록 → 권한 키로 바뀜)
- 앱의 댓글 지우기 · 되돌리기는 서버 액션(service role)이 `deleted_at` · `deleted_by_user_id`(202611200004) 를 쓰고 비운다 —
  `deleteBoardComment`(같은 조직 + 쓴 사람 또는 `board.manage`) · 신고 처리 `resolveBoardReport(remove)` 가 지운 사람을 남긴다.
  **`restoreBoardComment`(2026-11-20): 지운 사람만(`deleted_by_user_id = 나`) · 60초 안** · 같은 조직 · 글이 살아 있을 때 · 그 댓글에
  `board_reports.status='removed'` 가 없을 때만(`checkBoardCommentRestore`, `src/lib/board-comment-restore.ts`). 지운 사람이 비어 있으면 못 되돌린다.
  지우기 UPDATE 는 `deleted_at is null` + 조직 조건(동시에 지우면 나중 쪽은 0줄 → `not_found`, 덮어쓰지 않음), 되돌리기 UPDATE 는 읽은 `deleted_at` · 지운 사람 조건을 같이 걸어 0줄이면 `not_found`.
  신고 처리 remove 에서 신고 닫기가 실패하면 그 댓글의 지운 사람을 비운다(지움은 그대로 — 아무도 되돌리지 못함). 새 RLS 정책 없음 — authenticated 는 `board_comments` UPDATE 정책이
  없어 이 칸을 쓸 수 없다(서버 키만).

> **@멘션 보안**: `mentioned_user_ids`의 각 UUID가 같은 org 활성 멤버인지는 **서버 액션 레벨**에서 검증 (RLS만으로 배열 원소 단위 검증 불가). 클라이언트가 임의 UUID를 삽입해도 서버에서 거부.

**board_reactions**
- SELECT/INSERT: `has_active_membership(게시글의 organization_id 서브쿼리)` + user_id = auth.uid()
- DELETE: user_id = auth.uid()

**스토리지 RLS**
- `request-images`: `board-posts` / `board-comments` 폴더 추가 (part_time_staff 허용). `202606250001_board.sql`에서 "org members can upload/delete request images" 정책 재생성.
- `board-attachments` (새 버킷, private): org 멤버 SELECT·INSERT; 업로드한 본인만 DELETE (owner = auth.uid()).
- `request-images`: 교통비 증빙용 **5단계 경로** 정책 추가 (`202606260001_transport_reimbursement.sql`). 경로 `{org}/transport-reimbursements/{report_id}/{item_id}/{file}`. 기존 정책은 4단계 경로를 강제하므로, "org members can upload/delete transport reimbursement images" 정책을 별도로 추가 (permissive 정책은 OR 결합 → 4단계·5단계 공존). org_id·report_id·item_id 모두 UUID 형식 검증, 활성 org 멤버(part_time_staff 포함) 또는 platform admin 허용. **(2026-11-25 `202611250002`: 올리기는 본인 · 고칠 수 있는 정산서로 좁히고, 지우기 정책은 버림 — 위 「교통비 영수증 비공개 버킷」.)**

## bug_reports

**1차 구현 (2026-06-25).** Foldy 앱/시스템 버그 신고 테이블. Migration: `supabase/migrations/<timestamp>_bug_reports.sql` (DB engineer 결과 확인 후 파일명 갱신 필요). 모든 쓰기는 **서비스롤 서버 액션** 경유; RLS 는 코드 게이트와 이중으로 적용.

> **2026-11-25 `202611250004` (운영 적용 2026-11-26): `authenticated` 는 SELECT 만.** 아래 INSERT · UPDATE · DELETE 정책은 버렸다(그 전 기록으로 남김).
> 작성자 수정 · 삭제의 「`submitted` 만」 제한은 이제 서버 쿼리가 직접 건다 — `updateBugReport` · `deleteBugReport` 는 개발자가 아니면
> `.eq("status","submitted")` 를 붙여 쓰고, 0줄이면 `not_editable`(개발자는 `not_found`). 읽은 뒤 리뷰어가 상태를 바꿔도 덮지 않는다.

### 리뷰어 정의 (1차 확정)

```txt
owner, office_admin
```

`cs_staff` / `developer_super_admin` 리뷰어 확장: open question, deferred.

### SELECT

```txt
reported_by_user_id = auth.uid()                              -- 작성자 본인
OR has_org_role(organization_id, ['owner', 'office_admin'])   -- 리뷰어
```

### INSERT

```txt
has_active_membership(organization_id)
AND reported_by_user_id = auth.uid()
```

모든 활성 org 멤버 (part_time_staff 포함) 신고 가능.

### UPDATE

두 가지 별도 정책:

```txt
-- 작성자 본인 수정 (submitted 상태만)
reported_by_user_id = auth.uid()
AND status = 'submitted'

-- 리뷰어 상태 변경
has_org_role(organization_id, ['owner', 'office_admin'])
```

1차에서 수정 페이지는 UI 숨김 (deferred). `updateBugReportStatus` 서버 액션이 리뷰어 상태 변경을 처리.

### DELETE

```txt
reported_by_user_id = auth.uid()
AND status = 'submitted'
```

작성자만 `submitted` 상태일 때 hard delete 가능. **리뷰어 hard delete는 1차 불허** — 별도 관리 정책 승인 시 추가.

## Open Questions

- ~~Should Staff be allowed to status-change lost items and maintenance forever, or only certain
  statuses?~~ → **해결 (2026-07-14):** 수리·점검은 `staff`를 UPDATE 정책에 명시적으로 포함하고
  상태 제한은 두지 않는다 (마이그레이션 `202607160001_maintenance_backend.sql` §5). 현장이 처리하는
  것이 이 기능의 전제이기 때문이다. `part_time_staff`만 앱 레벨에서 읽기 전용.
- Should CS Staff be allowed to export cleaning records by default?
- Should Field Manager be able to delete other users' records?
- Should hard delete be blocked if a record has attachments?
- Should some actions require server functions instead of direct table updates?
## 2026-07-10 Property Operation Info Permissions

`public.property_operation_infos`

- `SELECT`: active organization members in the same org, plus platform/developer super admins
- `INSERT / UPDATE / DELETE`: `owner`, `office_admin`, `cs_staff`, plus platform/developer super admins
- purpose: shared calendar building metadata consumed by both admin and mobile reservation calendar
- app-level write gate (2026-10-19): the only write path is `savePropertyOperationInfoAction`
  (`src/app/admin/calendar/actions.ts`), which writes with the **service-role** client (RLS bypassed). It now
  rejects any role outside `canEditPropertyOperationInfo` (`src/lib/admin-calendar-dashboard.ts` —
  developer_super_admin · owner · senior_managing_director · office_admin · cs_staff, the same set as the RLS
  policy above). Before this, `requireAdminSession` alone let `field_manager` / `staff` overwrite door codes.

## 2026-07-14 teams (소속: 현장/사무실)

**Phase 1 implemented (2026-07-14), migration `supabase/migrations/202607140001_teams.sql` — written,
not yet applied.** See `docs/planning/01-decision-log.md` → 2026-07-14 and
`docs/engineering/04-data-model.md` → `teams`.

- `teams`:
  - SELECT: `organization_id in (select organization_id from active memberships for auth.uid())` —
    any active org member (assignment dropdowns / filters need to read team names).
  - No INSERT/UPDATE/DELETE policies — writes go only through service-role server actions
    (`setMemberTeam`, `src/actions/users.ts`), gated by the same
    `actorCanManageUsersInOrg` check as `memberships.manage_users` (developer default or an explicit
    `manage_users` delegation).
- `memberships.team_id`: no separate RLS — covered by the existing `memberships` SELECT/write policies
  above. Writes to this column go through `setMemberTeam`, which additionally validates the target
  team belongs to the same org as the membership before saving.
- **표 권한(2026-12-13, `202612220102_teams_grants.sql` — 운영은 같은 날 대시보드로 먼저 적용):** `authenticated` = SELECT 만
  (위 SELECT 정책으로 자기 회사 활성 멤버의 팀만) · `service_role` = SELECT/INSERT/UPDATE/DELETE · `anon` = 없음.
  authenticated 의 INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER 는 회수 — 쓰기 정책이 없으니 표 권한에서도 한 번 더 막는다.
  팀 쓰기 길은 서버 키(`service_role`)와 SECURITY DEFINER 트리거 `memberships_default_team`(소유자 postgres)뿐. 그 전 운영에는 SELECT 가 빠져
  `permission denied for table teams` 가 났다. 시험: `scripts/dev/0j-j5-role-sim.sql` `a7b`~`a7e`(자기 회사만 · anon 42501 · 직접 insert 42501 · 서버 읽기).

## 2026-07-13 User/Permission Model Rework

Full decision record: `docs/planning/01-decision-log.md` → 2026-07-13 ("사용자/권한 모델 개편"). Summary
of the RLS/permission-relevant pieces:

- **`senior_managing_director`(전무) = owner-equivalent.** Migrations `202607130002` (enum value) then
  `202607130003` (`has_org_role` redefinition — the only place this needed to change; every policy that
  gates on `'owner'` via `has_org_role` now also passes for an active 전무 membership, with zero
  per-policy edits). App-side helper `isOrgTopAdmin(role)` mirrors this in `src/config/roles.ts` (removed in 0-J J3c — top = admin tier, `isOrgAdminTier`).
- **`/admin/users` (+ actions + `/admin/users/invites`) access is developer-default +
  `manage_users`-delegation gated**, not role-gated. Migration `202607130001` adds
  `memberships.manage_users boolean default false`. `owner`/`office_admin` get **no automatic access**
  to the user-management screen without an explicit delegation; only `developer_super_admin` (platform
  role) can grant/revoke `manage_users` and cannot be locked out of its own developer status. The RLS
  Create/Update policies on `memberships` above are a backstop only — real enforcement is in
  `src/lib/user-management-access.ts` + service-role server actions.
- **Status model stays `invited`/`active`/`suspended`/`removed`(unchanged enum, no migration)**, but the
  user-facing UI now only exposes **활성(active) / 비활성(maps to `suspended`)**. Setting 비활성 now also
  bans the Supabase auth user (`ban_duration: "876000h"`), so it blocks login itself, not just
  org-scoped session access. Setting 활성 unbans.
- **Guard-railed hard delete (`deleteMember`, no migration):** blocked if the target has any
  `attendance_sessions` / `cleaning_sessions` / `annual_leave_requests` rows (`has_activity`) — must be
  deactivated instead. If no activity exists, deletes memberships → profile → the Supabase auth account.
  Self-delete is blocked server-side.
  **PMS 0-F (2026-12-07):** the activity guard counts only **this organization's** rows (other companies'
  history no longer yields `has_activity`, which leaked that the person works elsewhere). The membership is
  always deleted; the profile + auth account are deleted only when the person has **no other membership and
  no attendance / cleaning / leave history in any organization** (a person-level check whose result is never
  shown). With zero memberships but such history elsewhere, only this membership goes and the login stays —
  it can enter no company's screens and can rejoin via an invite code. **Limit:** only those three tables are
  checked; if another org's records exist only in other profile-cascading tables (transport reimbursement,
  payroll settings, board, …) the whole account is still deleted and those records cascade away (unchanged
  from before 0-F). The target membership is looked up inside
  the session organization only (platform-only developer sessions excepted), and the actor role is the
  session role, not "any active membership".
- **Permission-override enforcement (migration `202607130004`):** `has_permission_override(org, user,
  key)` is now actually wired into RLS for `order_processor` (`order_requests` UPDATE),
  `maintenance_status_change` (`maintenance_reports` UPDATE), and `property_room_manage` (new `for all`
  policies on `properties`/`rooms`, plus authenticated DML grants so RLS can allow an override-holder);
  `can_generate_report` is enforced in app code (`hasPermissionOverride()` in the mobile report action),
  not RLS. See `docs/product/27-permission-override-workflow.md`.
- **Migrations to apply for full effect:** `202607130001` (manage_users), `202607130002` +
  `202607130003` (전무, apply in that order), `202607130004` (override enforcement).

## 2026-08-03 연차 baseline — 검증을 유일한 쓰기 지점으로 이동

**문제.** `setAnnualLeaveBaselineForUser()`(`src/lib/annual-leave-server.ts`)는 service-role
클라이언트로 쓰므로 **RLS 가 아무것도 막지 않는다.** 그런데 상한·자격 검사가 관리자 경로
(`saveEmployeeLeaveBaseline`)에만 있었고, 모바일 자가 설정 액션
(`src/app/mobile/attendance/leave/actions.ts`)에는 형식 검사(날짜 포맷, 음수 아님)뿐이었다.
→ **직원이 모바일에서 자기 연차 부여일수와 입사일을 무제한으로 자기부여**할 수 있었다. 급여와
직결되는 값이다.

**수정.** 검증을 **공용 writer 안**으로 옮겼다. baseline 쓰기 지점이 이 함수 하나뿐이므로,
호출자가 늘어나도 자동으로 같은 규칙을 받는다.

| 규칙 | 값 |
| --- | --- |
| 입사일 형식 | `YYYY-MM-DD` |
| 부여일수 | `0 ≤ grant ≤ MAX_LEAVE_GRANT`(40) |
| 가산일수 | `0 ≤ bonus ≤ MAX_LEAVE_BONUS`(8) |
| 멤버십 | 해당 조직에서 `status = active` |
| 역할 | `LEAVE_HOURLY_ROLE`(`part_time_staff`) **제외** |

값과 규칙은 전부 관리자 경로에 있던 것을 그대로 옮겨온 것이라 **동작 변화는 없다** — 막혀 있어야
했는데 안 막히던 경로가 이제 막힐 뿐이다. 관리자 경로의 하드코딩(`40`/`8`)과 로컬 `HOURLY_ROLE`
상수도 공용 상수를 참조하도록 바꿔 정의가 갈라지지 않게 했다.

**호출자별 검사 금지.** 이 값은 급여 계산에 들어가므로, 새 호출 지점을 만들 때 **자체 검증을
추가하지 말고** 이 함수를 통해서만 써야 한다.

## 2026-08-03 쓰기 RPC 의 PUBLIC EXECUTE 회수

마이그레이션 `202608030002_revoke_public_execute_write_rpcs.sql` (원격 적용 완료).

**문제.** Postgres 는 함수를 만들면 **기본으로 PUBLIC 에 EXECUTE 를 준다.** Supabase 의 `anon` /
`authenticated` 도 PUBLIC 의 일원이라, `SECURITY DEFINER` 쓰기 함수가 PostgREST 의
`/rest/v1/rpc/<fn>` 로 **로그인 없이 호출 가능**했다.

가장 위험했던 것은 `issue_attendance_qr` 이다. 함수 본문에 **권한 검사가 전혀 없고** 인자를 그대로
믿는다:

```
1. 그 사이트의 활성 QR 을 전부 폐기(revoked_at)
2. 호출자가 준 토큰 문자열로 새 QR 발급
```

즉 org/site UUID 만 알면 로그인 없이 ① 인쇄된 근태 QR 을 먹통으로 만들고(출근 체크 불가)
② **자기가 정한 토큰**으로 새 QR 을 발급해 현장에 있지 않아도 유효한 토큰을 쥘 수 있었다.

**조치.** 아래 4개에서 `public` / `anon` / `authenticated` 의 EXECUTE 를 회수하고 `service_role`
만 남겼다. 네 함수 모두 앱에서는 service-role 클라이언트로만 호출하므로 동작 변화는 없다.

| 함수 | 앱 호출 지점 |
| --- | --- |
| `issue_attendance_qr` | `src/lib/attendance-sites.ts` |
| `update_staff_suggestion` | `src/app/mobile/suggestions/actions.ts` |
| `lostfound_auto_dispose` / `lostfound_auto_purge` | 앱 호출 없음(운영 자동화) — `lostfound_auto_purge` 는 2026-11-26 `202611260004` 에서 제거(자동 삭제는 `/api/lost-found/purge`) |

**RLS 판정 헬퍼는 건드리지 않는다.** `is_task_participant` / `has_org_role` / `is_platform_admin`
등은 RLS 정책 안에서 **호출자 역할로 실행**되므로 `authenticated` 에서 회수하면 정책 평가가 통째로
깨진다. advisor 가 계속 경고하지만 이들은 판정 전용이고 `auth.uid()` 없이 부르면 아무것도
돌려주지 않는다 — **의도된 노출**이다.

**새 RPC 를 만들 때**: 쓰기 함수는 생성 직후 반드시
`revoke execute … from public, anon, authenticated` + `grant execute … to service_role` 을 함께
넣을 것. 기본값이 PUBLIC 이라 아무것도 안 하면 열린 채로 배포된다.

## 2026-09-30 Beds24 락·요금 upsert RPC 2종 — 처음부터 service_role 전용

마이그레이션 `202609300001_beds24_lock_rpc.sql` · `202609300002_room_daily_rates_upsert_if_newer.sql`
(운영 적용 완료). 위 2026-08-03 규칙을 지켜 **생성 시점부터** `revoke all … from public, anon,
authenticated` + `grant execute … to service_role` 을 함께 넣었다 — 나중에 회수한 것이 아니다.

| 함수 | 앱 호출 지점 |
| --- | --- |
| `beds24_try_lock` / `beds24_release_lock` | `src/lib/beds24/sync-locks.ts` (`acquireBeds24Lock`/`releaseBeds24Lock`) |
| `upsert_room_daily_rates_if_newer` | `src/lib/beds24/room-rates-sync.ts` |

둘 다 `language sql` · `SECURITY INVOKER` — `SECURITY DEFINER` 가 아니므로 「§2. `SECURITY DEFINER` 판정
헬퍼는 «`auth.uid()` 로 잠근다» 를 지켜야 한다」 규칙과는 무관하다. 데이터 모델 상세:
`docs/engineering/04-data-model.md` → 해당 함수명 섹션.


## 2026-09-04 RLS 작성 규칙 두 가지 (실측으로 확인된 함정)

### 1. 정책 안의 `auth.uid()` 는 `(select auth.uid())` 로 감싼다

그냥 쓰면 Postgres 가 **행마다** 재평가한다. 서브쿼리로 감싸면 InitPlan 이 되어 쿼리당 한 번이다.
결과는 같으므로 권한은 바뀌지 않는다. 인자가 없어 행에 무관한 헬퍼(`is_platform_admin()`)도 같다.

**행 값을 인자로 받는 헬퍼는 감싸지 않는다** — `has_active_membership(organization_id)`,
`is_task_participant(id)` 등은 감싸면 상관 서브쿼리가 되어 오히려 손해다.

**2026-09-08 기준 DB 전체에 적용 완료**(132개 중 127개 — 나머지 5개는 `auth.uid()` 를 쓰지 않는다).
`supabase/migrations/202609080002_rls_initplan_sweep.sql` 이 자기 정의를 읽어 재작성하는 DO 블록이라
여러 번 실행해도 안전하다. **새 정책을 만들 때는 처음부터 감싸서 쓸 것** — 그러지 않으면 다음 스윕
때까지 행별 재평가가 남는다.

### 2. `SECURITY DEFINER` 판정 헬퍼는 «`auth.uid()` 로 잠근다» 를 지켜야 한다

이 헬퍼들은 PostgREST 의 `/rest/v1/rpc/<fn>` 로 **로그인 없이도 호출 가능**하다. 그래도 괜찮은
이유는 내부에서 `auth.uid()` 를 읽어 비로그인 호출에 아무것도 돌려주지 않기 때문이다
(`202608030002` 의 판단).

**그 규약을 깨는 헬퍼를 만들면 안 된다.** `has_permission_override` 는 대상 사용자를 `auth.uid()`
가 아니라 **인자로** 받아서, 비로그인 호출자가 임의 사용자의 권한 설정을 조회할 수 있었다
(2026-09-04 수정, `202609040002`).

새 판정 헬퍼를 추가할 때 확인할 것:
- 「누구에 대한 판정인가」를 인자로 받는가? 받는다면 `auth.uid()` 검사와 조직 멤버십 검사를 함께 넣어라.
- ALL/SELECT 정책에서 쓰이는가? 그렇다면 **EXECUTE 회수는 답이 아니다** — 정책 평가가 false 가
  아니라 권한 에러로 끝난다. 함수 안에서 막아라.

## job_applications (2026-09-09)

채용 지원서. 마이그레이션 `202609090001_job_applications.sql`.

> **2026-09-10 부터 SELECT 는 역할이 아니라 `has_capability(organization_id, uid, 'job_application.read')`**(`202609100002`) —
> 아래 「owner/전무/office_admin」 문구는 처음 판이다. **2026-12-03 부터 표 권한도 바뀌었다** — 맨 아래 「채용 점검 수정(2026-12-03)」.

- SELECT: `has_org_role(organization_id, ['owner','senior_managing_director','office_admin'])`
  또는 활성 platform admin. **어드민 웹 접근 가능 전 역할에 열지 않는다** — `field_manager`·`staff`
  는 제외다. 지원서는 이름·연락처·주소·비자 정보가 함께 담긴 민감 개인정보다.
- INSERT / UPDATE / DELETE 정책 **없음**. 수신 웹훅과 심사 서버 액션이 service-role 로 조직을
  재확인한 뒤 쓴다(`external_reviews` 와 같은 방식). ~~`authenticated` 에는 `select` grant 만 있다.~~
  **정정(2026-12-03 `202612030101`)**: 이제 표 단위 select 가 아니라 **칸 단위 select** — `id · organization_id · status · updated_at` 만
  (실시간 신호용). 나머지 칸(이름 · 연락처 · 메모 · 원문 등)은 `authenticated` 로 못 읽는다. 맨 아래 「채용 점검 수정(2026-12-03)」.
- `auth.uid()` 와 `platform_admins` 조회는 `(select ...)` 로 감싸 InitPlan 으로 만든다
  (`auth_rls_initplan`). `has_org_role(organization_id, ...)` 는 행 값을 인자로 받으므로 감싸지 않는다.

스토리지 버킷 `recruit-resumes` 는 `public = false` 이고 `storage.objects` 에 authenticated 정책을
두지 않는다. 업로드는 서버가 service-role 로만 하고(RLS 우회), 열람은 서버가 만든 서명 URL 로만
한다.


## 2026-09-29 `beds24_block_logs`

> 2026-09-30 이후 읽기는 `ops_admin.access` 보유자로 좁혀졌다 — 아래 「판매 캘린더 작업·이력 표」 참고.

`beds24_price_jobs` 와 같은 규칙이다 — 조직 구성원(`has_active_membership`) · 플랫폼 관리자는 **읽기**,
쓰기는 **서비스 롤만**(서버 액션이 운영 관리자 권한 `canAccessOpsAdmin` 을 확인한 뒤 남긴다).
판매 캘린더 「이력」 패널의 서버 액션(`loadOpsChangeHistory` · `loadOpsSendLog` · `sendPendingPriceJobs`)은
service-role 로 읽으므로 **조직을 쿼리에 직접 건다**(`organization_id = session.organization.id`).

## 2026-10-21 `beds24_property_rates_state` — service_role 전용

마이그레이션 `202610210001_beds24_property_rates_state.sql`.

- RLS 켜고 **정책 없음** + `revoke all … from anon, authenticated` + `grant all … to service_role` —
  `beds24_deferred_refreshes` 와 같은 방식. 건물별 요금 읽기 시각 · 웹훅 도착 시각 · 놓친 변경 기록만 담는 시스템 표다.
- 쓰는 곳: 재고 웹훅(`price-webhook.ts`) · 틱 · `/api/beds24/rates-sync`(전부 서비스 롤). 안전망이 건물을 읽을 때는
  행에 적힌 `organization_id` 로 `syncBeds24RoomRates` 를 부르고, 그 함수가 모든 쿼리에 그 조직을 직접 건다.

## 2026-12-02 `app_cron_base_url()` — 크론 앱 주소, service_role 전용

마이그레이션 `202612020002_cron_base_url_vault.sql` (PMS 0-A ②, 2026-12-02 운영 적용).

- `public.app_cron_base_url()`: `SECURITY DEFINER`(Vault `app_cron_base_url` 읽기) · `search_path = ''` ·
  `revoke all … from public, anon, authenticated` + `grant execute … to service_role`. 돌려주는 값은 공개 정보(앱 origin)뿐이고,
  없거나 비면 null. 부르는 곳은 1분 틱 함수 4개(`beds24_tick_if_needed` · `automation_tick_if_needed` · `ops_stats_tick_if_needed` ·
  `task_report_tick_if_needed`, 모두 같은 마이그레이션에서 같은 권한으로 다시 정의)뿐이다. 조직 데이터를 읽지 않는다.

## 2026-09-30 `beds24_deferred_refreshes` · Beds24 틱 함수 — service_role 전용

마이그레이션 `202609300003_beds24_deferred_refreshes.sql` · `202609300004_beds24_tick_cron.sql` (운영 미적용).

- `beds24_deferred_refreshes`: RLS 켜고 **정책 없음** + `revoke all … from anon, authenticated` +
  `grant all … to service_role`. `beds24_sync_state` 와 같은 방식이다 — 사용자 클라이언트가 읽을 이유가
  없다. 조직 경계를 넘는 시스템 표라(건물 하나 = 조직 하나) 틱이 행에 적힌 `organization_id` 로 재조회를
  돌린다. 그 재조회(`syncBeds24RoomRates` · `syncBeds24RoomBlocks`)는 모든 쿼리에 그 조직을 직접 건다.
- `beds24_tick_token_ok(text)` · `beds24_tick_if_needed()`: `SECURITY DEFINER`(Vault 읽기) ·
  `search_path = ''` · `revoke all … from public, anon, authenticated` + `grant execute … to service_role`.
  토큰 대조 함수는 **값을 돌려주지 않고** 일치 여부만 돌려준다.
- `/api/beds24/tick` 은 사람 세션이 아니라 토큰으로 연다 — Vault 토큰(pg_net 호출), 또는 `CRON_SECRET`.
  `Authorization: Bearer` 로만 받는다(쿼리 문자열은 접근 로그에 남는다). `BEDS24_WEBHOOK_SECRET` 은 2026-11-13 부터
  받지 않는다 — Beds24 웹훅 설정 화면에 보이는 값이라(라우트별 표: `docs/engineering/07-environment-setup.md` 「API 라우트별 비밀값」).
- 예약 보정 정기 실행 `202612020001`(2026-12-02, 운영 적용 완료): `beds24_reconcile_cron_token_ok(text)` ·
  `beds24_reconcile_cron_fire()` 도 같은 방식 — `SECURITY DEFINER` · `search_path = ''` · `revoke all … from public, anon,
  authenticated` + `grant execute … to service_role`. `/api/beds24/reconcile` 은 `CRON_SECRET` 또는 Vault 토큰
  (`beds24_reconcile_cron_token`) Bearer 만 받는다(공용 `src/lib/cron-token-auth.ts`, 손님 메시지 라우트와 같은 규칙). `CRON_SECRET` 이 서버에 없으면 틀린 토큰도 404(닫힌 채), 있으면 틀린 값은 403.

## 2026-12-11 핫픽스 — 판매 캘린더 기록 표 읽기에 `ops_calendar.view` 더함

- 새 키 `ops_calendar.view`(판매 캘린더 보기) — `capability_tiers` 어드민 · 매니저, 옛 레지스트리(`capability_policies` 개인 부여 · 막기 없음 · 운영자 통과,
  `capability_roles` 다섯 역할)에도 등록. `has_capability` · `has_tier_capability` 는 그대로.
- `beds24_price_jobs` · `price_change_logs` · `beds24_block_logs` 에 PERMISSIVE SELECT 정책 하나씩 더함(`to authenticated`):
  `"sales calendar viewers can read organization price jobs|price logs|block logs"` —
  `organization_id = any ((select public.capability_organization_ids('ops_calendar.view'))::uuid[])`. 예전 `ops admins can read …` 정책은 그대로(OR).
  쓰기 정책 · GRANT 바꾸지 않음. 자동화 · 청소 리스트 · Beds24 크레딧 표는 `ops_admin.access` 그대로(매니저 0줄).
- 마이그레이션 `202612161101_hotfix_ops_calendar_view.sql`(덧붙이기만 · 다시 돌려도 같음). 확인 `scripts/dev/hotfix-calview-apply-check.sql`,
  로컬 역할 시험 `scripts/dev/hotfix-calview-role-sim.sql`(매니저 = 자기 회사 줄만 · 다른 회사 0 · 스태프 0), 되돌리기 `scripts/dev/hotfix-calview-rollback.sql`.

## 2026-09-30 판매 캘린더 작업·이력 표 — 읽기도 `ops_admin.access`

마이그레이션 `202609300007_ops_logs_capability_read.sql` (운영 미적용).

대상: `beds24_price_jobs` · `price_change_logs` · `beds24_block_logs`.

- **SELECT 전**: `has_active_membership(organization_id) OR is_platform_admin()` — 조직 구성원이면 누구나.
  화면(`/admin/ops/*`)은 `ops_admin.access` 로만 열리는데 RLS 는 전원에게 열려 있어, 현장 직원 세션으로
  REST 를 직접 치면 가격 작업 본문·변경자·차단 요청자가 읽혔다.
- **SELECT 후**: `to authenticated using (organization_id = any ((select public.capability_organization_ids('ops_admin.access'))::uuid[])`.
  정책 이름 `ops admins can read organization price jobs` / `… price logs` / `… block logs`.
- **판정식은 `has_capability`** 그대로다(차단 우선 · `capability_roles` · 개인 부여/차단 · 만료/회수 ·
  플랫폼 관리자 통과 · 전무 = 대표). 앱의 `canAccessOpsAdmin`(= `session.capabilities` 에 키가 있는가)과
  같은 답이다. 역할 배열을 정책에 적지 않는다.
- 새 헬퍼 `capability_organization_ids(text) returns uuid[]` — `SECURITY DEFINER` · `search_path = public` ·
  `stable` · EXECUTE 는 `authenticated` 만. **대상자를 인자로 받지 않고 `auth.uid()` 만 본다**(RLS 작성 규칙 2).
  호출자의 active 멤버십 중 `has_capability` 가 참인 조직만 돌려준다. 비로그인은 빈 배열.
  - 두는 이유: `has_capability(organization_id, …)` 를 정책에 바로 쓰면 **행마다** 평가된다(SECURITY DEFINER
    는 인라인되지 않는다). 판매 캘린더가 `price_change_logs` 를 창 전체로 읽으므로, 조직 목록을 InitPlan 으로
    쿼리당 한 번 구한다(RLS 작성 규칙 1).
  - 정책을 `to authenticated` 로 한정한 이유: EXECUTE 를 anon 에 주지 않았으므로 anon 에게 정책이 평가되면
    false 가 아니라 권한 에러가 난다. 한정하면 anon 에는 적용되지 않는다.
- 플랫폼 관리자: 멤버십이 있으면 헬퍼 목록에 들고(bypass), 없어도 기존 `platform admins can manage …` FOR ALL
  정책으로 읽는다 — 이전과 같다.
- INSERT / UPDATE / DELETE 정책은 **바꾸지 않았다**. 쓰기는 service-role.
- 사용자 세션(RLS)으로 이 표를 읽는 곳은 `getOpsCalendarData`(`/admin/ops/calendar`, `requireOpsAdminPage`)와
  `getOpsPriceConversions`(`loadOpsPriceConversions`, `requireOpsWriter`) 두 곳뿐이고 둘 다 이미
  `canAccessOpsAdmin` 뒤에 있다. 나머지(이력 패널 · 작업 상태 · 워커 · 틱 · 웹훅)는 service-role. 세 표를
  `postgres_changes` 로 구독하는 화면은 없다. 따라서 정당한 사용자의 동작은 바뀌지 않는다.
- 검증 SQL 은 마이그레이션 파일 끝의 주석(정책 목록 · 사용자 시뮬레이션 · 실행 계획)을 쓴다.

## 2026-09-30 Realtime `beds24-live:<조직>` — private 채널 (`realtime.messages`)

- 마이그레이션: `supabase/migrations/202609300006_beds24_live_private_channel.sql`.
- 정책 `beds24_live_members_receive` — `realtime.messages` **SELECT**, `to authenticated`:
  `extension = 'broadcast'` 이고 `(select realtime.topic())` 가 `'beds24-live:' || <그 사용자가
  `memberships.status = 'active'` 인 조직 id>` 와 같을 때만. `auth.uid()` 는 `(select auth.uid())` 로 감쌌다.
- **INSERT 정책 없음** — 브라우저는 이 토픽으로 보낼 수 없다. 송신은 `signalBeds24Change`
  (`src/lib/beds24/live-signal.ts`)가 service role JWT 로 `httpSend`(private) 해 RLS 를 우회한다.
- 토픽을 uuid 로 캐스팅하지 않고 문자열로 비교한다 — 다른 private 토픽이 생겨도 캐스팅 에러로 그 구독까지
  막지 않게.
- 이 마이그레이션 전에는 `realtime.messages` 에 정책이 하나도 없었다(다른 정책을 건드리지 않음).
  `calendar-reservations:*` · `recruit-applications:*` 는 public `postgres_changes` 구독이라 이 정책과 무관하고,
  프로젝트 Realtime 「Allow public access」 설정도 바꾸지 않았다.
- 배포 순서: 마이그레이션 **먼저**, 클라이언트(private 구독) 배포는 그 다음.

## 2026-09-30 판매 캘린더 · Beds24 웹훅 — 조직 격리 보강 (감사 저위험 3건)

- **행 키는 서버가 다시 계산한다.** `submitManualBooking` · `submitReservationEdit`
  (`src/actions/ops-calendar.ts`)는 화면이 보낸 `roomKey` 를 믿지 않는다. 넘어온 `rooms.id` 를
  세션 조직으로 읽고 `resolveOpsRowRoomKey`(`src/lib/ops-room-key.ts`, 격자 `mapRoomUnits` 와 같은
  `opsUnitRoomKey`)로 키를 다시 만든다. 조직 밖 id 가 하나라도 있거나, 유닛이 한 행으로 모이지 않거나,
  화면 키와 다르면 거절(수동 예약 `unknown_room`, 예약 수정 `not_found`). 겹침 검사는 서버 키만 쓴다.
- **「지금 보내기」는 호출 조직의 가격 작업만.** `runNextPriceJob(supabase, { organizationId })` →
  `claimNextJob` 이 `organization_id` 로 거른다. 크론 · 틱 · 킥 경로는 인자 없이 전역(Beds24 계정 하나).
- **웹훅 예약의 조직은 DB 매핑이 정한다.** `processBeds24WebhookBooking` 은 페이로드의
  `organizationId`/`orgId` 등을 더 이상 읽지 않는다. `properties.external_property_id`(없으면
  `rooms.external_room_id`, 둘 다 `external_provider = 'beds24'`) → `organization_id` 로 정하고
  (`src/lib/beds24/webhook-organization.ts`), 매핑이 없거나 여러 조직으로 갈릴 때만 서버 기본값
  (세션 조직 · `BEDS24_DEFAULT_ORGANIZATION_ID`)으로 떨어진다. 매핑에 세션 조직이 있으면 세션 조직.

## 2026-09-30 `has_capability` 는 자기 자신만 (마이그레이션 `202609300008_has_capability_self_only.sql`)

`has_capability(org, user, key)` 는 SECURITY DEFINER 이고 `authenticated` 에 EXECUTE 가 있다. 대상 사용자를
인자로 받아서, 로그인한 누구나 RPC 로 **다른 직원의 권한 보유 여부**를 조회할 수 있었다(위 RLS 작성 규칙 2 가
경고하는 형태 — 데이터는 아니지만 권한 지도가 샌다).

- 판정 본문은 그대로 두고 첫 조건만 더했다: `auth.uid() is null or target_user_id = auth.uid()`.
  JWT 가 있는 호출에서 대상이 본인이 아니면 `false`. 서비스 롤(JWT 에 sub 없음)과 SQL 직접 실행은 예전과 같다.
- 호출처는 전부 `auth.uid()` 를 넘기므로 동작 변화 없음: `job_applications` 읽기 정책,
  `capability_organization_ids()`(판매 캘린더 로그 3표 읽기 정책). anon 은 원래 EXECUTE 가 없다.
- 운영 검증(2026-09-30): 이수현 계정으로 본인 `ops_admin.access` = true, 대표 계정 대상 조회 = false,
  `price_change_logs` 읽기 유지.
- `src/types/database.ts` Functions 에 `has_capability` 타입이 빠져 있던 것을 추가했다.

## 2026-10-02 `room_listing_links` — 읽기는 `room_links.access`

마이그레이션 `202610020001_room_listing_links.sql`(운영 적용).

- SELECT: `to authenticated using (organization_id = any ((select public.capability_organization_ids('room_links.access'))::uuid[]))`
  — 정책 `room links readers can read`. 판매 캘린더 로그 3표와 같은 판정식(`has_capability`).
- 플랫폼 관리자 FOR ALL. 일반 사용자 INSERT/UPDATE/DELETE 정책 없음 — 쓰기는 서버 액션(service-role)이 권한 · 조직을 다시 보고 한다.
- 권한: `select` → `authenticated`, `all` → `service_role`, `anon` 회수.
- `building_listing_links`(`202610020003`, Booking.com 건물 단위 링크)도 같은 모양 — 정책 `room links readers can read building links`
  (SELECT, 같은 판정식) · `platform admins can manage building links`(FOR ALL) · 같은 grant/revoke.
- 새 권한 키 `room_links.access` 의 `capability_roles` · `capability_policies` 행도 같은 마이그레이션에서 넣는다
  (레지스트리 시드 `202609100001` 의 생성 구역도 갱신 — 새 DB 용).

## 2026-10-15 룸 링크 직접 추가 — `room_link_buildings` · `room_link_rooms`

마이그레이션 `202610150002_room_link_manual_entries.sql`(운영 적용 — 2026-12-03 점검에서 운영 DB 에 표 · 정책이 있는 것을 확인).

- 두 표 모두 기존 룸 링크 표와 같은 모양: SELECT `to authenticated using (organization_id = any ((select public.capability_organization_ids('room_links.access'))::uuid[]))`
  (정책 `room links readers can read manual buildings` / `… manual rooms`) · 플랫폼 관리자 FOR ALL(`platform admins can manage manual buildings` / `… rooms`).
- 일반 사용자 INSERT/UPDATE/DELETE 정책 없음 — 추가 · 이름 바꾸기 · 지우기는 서버 액션(`src/app/admin/ops/room-links/actions.ts`)이
  `room_links.access` 와 대상의 조직을 다시 확인한 뒤 service-role 로 한다. Beds24 객실(`rooms`)은 이 액션들이 건드리지 않는다.
- 권한: `select` → `authenticated`, `all` → `service_role`, `anon` 회수.
- `room_listing_links.manual_room_id` · `building_listing_links.manual_building_id` 는 새 열일 뿐 — 두 표의 기존 정책이 그대로 덮는다(조직 · 권한 판정 같음).
- 이 표들의 쓰기 · TRUNCATE 표 권한은 2026-12-03 에 회수했다 — 아래 「룸 링크 점검 수정(2026-12-03)」.

## 2026-10-06 자동화 — 보기 `ops_admin.access` / 쓰기 `automation.manage`

마이그레이션 `202610060003_automation_control.sql`(운영 적용).

- `automation_jobs` · `automation_destinations` · `automation_runs` · `automation_setting_logs` · `cleaning_list_assignees` · `cleaning_list_extra_rooms`(2026-10-07):
  SELECT 정책 `ops admins can read` — `organization_id = any ((select public.capability_organization_ids('ops_admin.access'))::uuid[])`.
  INSERT/UPDATE/DELETE 정책 없음 — 쓰기는 서버 액션(service-role)이 **`automation.manage` 와 조직을 다시 확인한 뒤**만 한다
  (`src/actions/ops-automation.ts`). 틱 라우트도 service-role.
- 새 권한 키 **`automation.manage`** — 역할 기본 부여 **없음**(`roles: []`), 개인 부여만, 차단 없음, 기한 없음, 개발자 통과.
  설정 저장 · 발송 토글 · 지금 보내기 · 정정본 · 담당자 이름 입력. 정책 행만 넣는다(역할 행 없음).
- 틱 함수 · 토큰 대조 함수는 `service_role` 만 실행.

## 2026-10-05 `ops_manual_booking_requests` — service-role 전용

마이그레이션 `202610050002`. RLS 를 켜고 정책을 두지 않는다 — `anon` · `authenticated` 는 권한도 회수. 수기 예약 서버 액션
(`submitManualBooking`, `ops_admin.access` 확인 뒤)만 service-role 로 읽고 쓴다.

## 2026-10-08 `ops_stats_months` · `ops_room_month_stats` — service-role 전용

마이그레이션 `202610080002`. RLS 를 켜고 정책을 두지 않는다 — `anon` · `authenticated` 권한 회수, `service_role` 에 명시 grant(이 프로젝트는 새 표에
service_role 권한이 기본으로 붙지 않는다 — 적용 때 `permission denied` 로 확인). 매출 · 가동률 · 비교 서버 읽기(`ops-revenue-server.ts`)는 화면 게이트
(`requireOpsAdminPage`) 뒤에서만 service role 로 읽고 쓴다(조직 필터 명시). 트리거 함수는 `security definer`, `search_path = ''`.

## task_report_schedules (2026-10-20)

- SELECT: 본인 행만(`(select auth.uid()) = user_id`). INSERT · UPDATE · DELETE 정책 없음 — 서버 액션 · 틱 라우트가 service role 로 쓴다.
  `anon` · `authenticated` 의 쓰기 권한은 `202610280001` 이 한 번 더 회수한다(원래 SELECT 만 줌).
- 「살아 있는 예약 하나」 유니크 인덱스는 2026-10-28 부터 조직별 — `task_report_schedules_one_active_per_org`
  `(organization_id, user_id, report_date) where status in ('scheduled','sending')`. 옛 `(user_id, report_date)` 는 두 조직에
  속한 사람이 같은 날짜를 두 조직에서 각각 예약하지 못하게 막았다.
- 예약 · 보내기 모두 업무일지 권한(`canGenerateDailyReport` 또는 `can_generate_report` 개인 지정)을 다시 본다 — 보낼 때도(퇴사 · 비활성 대비).

## 2026-10-21 시프트 신청 · 청소 배정 — service-role 전용 + `cleaning.assign`

마이그레이션 `202610200007_cleaning_shift_assignment.sql`(운영 적용). 계약 `docs/product/37-cleaning-shift-assignment.md` 「5」.

- `cleaning_shift_applications` · `cleaning_assignments` · `cleaning_room_holds` · `cleaning_assign_settings` · `cleaning_assign_setting_logs` ·
  `cleaning_fixed_staff` · `cleaning_staff_profiles` · `cleaning_room_settings`: RLS 를 켜고 **정책 없음**, `anon` · `authenticated` 권한 회수.
  읽기 · 쓰기는 모두 서버(service-role)가 권한 키와 조직을 다시 확인한 뒤.
- 새 권한 키 **`cleaning.assign`** — 역할 기본 대표 · 전무 · 현장 매니저(+ 개발자 통과), **개인 부여 · 차단 열림**(배정 담당이 건물마다 2명 정도).
  배정 · 방 추가 · 미루기/처리 끝 · 대신 넣기 · 그날 일정 취소 · 취소 요청 처리 · 출근 시각 · 배정 설정(`src/app/admin/cleaning-assign/actions.ts`).
- 알바 쪽(`src/app/mobile/shift/actions.ts`)은 `cleaning.work` + **본인 것만**. 오늘~92일 뒤만 신청 · 취소, 배정된 날은 스스로 못 지움(취소 요청),
  **관리자가 취소한 날도 스스로 다시 신청 못 함**(지우면 관리자 취소가 풀리므로 — 다시 넣기는 관리자).
- 동료 배정은 **내가 배정된 날 중 오늘 · 내일만** 서버가 내려 준다(`loadMyShift` · `loadTodayRooms`) — 화면에서 숨기는 게 아니라 데이터를 안 준다.
- 월 비교표 · 그 Excel/PDF 는 `cleaning.assign` **그리고** 급여 열람(`isAttendancePayrollAdmin`)이 둘 다 있어야 한다.

## 2026-10-21 `has_capability` — 개인 부여 · 차단은 키 정책과 무관하게 든다 (마이그레이션 `202610210004_has_capability_overrides_always.sql`, 운영 적용)

- 판정에서 `capability_policies.individual_grant` · `individual_deny` 조건을 뺐다. 활성 부여 행 → 열림, 활성 차단 행 → 막힘(차단 면역 owner · 전무 ·
  플랫폼 개발자는 그대로). 앱 `evaluateCapability` 도 같은 규칙.
- 두 플래그는 이제 「대표 · 전무가 걸 수 있는가」만 정한다(`grantMemberOverride` — 개발자는 플래그와 무관). `systemOnly` 키(권한 관리 자체)는 개발자도 못 건다.
- 플래그에 어긋나는 행은 이전엔 만들 수 없었으므로 적용 시점의 판정 결과는 바뀌지 않는다.
- 주의: 일부 기능은 아직 `has_capability` 가 아니라 역할 직접 비교(`has_org_role` · 앱의 `role === …`)로 막는다. 그런 곳은 개인 차단이 앱 판정
  (`evaluateCapability` 를 쓰는 화면 · 서버 액션)에만 걸린다.

## 2026-10-21 근태 · 급여 · 연차 · 분실물 RLS 를 권한 키로 (마이그레이션 `202610210005_capability_per_person.sql`, 운영 적용)

- `can_manage_attendance_payroll(org)` = 플랫폼 ∨ `attendance.manage` ∨ `payroll.view` — 근태 표(출퇴근 · 휴게 · 정정 · 변경 기록 · QR · 시도 기록).
- 새 `can_view_payroll(org)` = 플랫폼 ∨ `payroll.view` ∨ `payroll.manage` ∨ `wages.manage` — `hourly_rate_history` · `employment_type_history` ·
  `attendance_month_snapshots` · `attendance_pay_allowances` 읽기. 근태 관리만으로는 금액 표가 안 열린다.
- 새 `can_manage_transport(org)` = 플랫폼 ∨ `transport.manage` — 교통비 3표.
- `is_leave_approver(org)` = 플랫폼 ∨ `leave.approve`(예전 `leave_approver_role is not null`). `annual_leave_baselines` 는 결재자 ∨ 근태 표 권한.
- `lost_items` UPDATE = 작성자 ∨ 플랫폼 ∨ `lost_found.handle`(예전 역할 목록).
- 예전 표시 컬럼(`attendance_payroll_admin` · `leave_approver_role`)은 남지만 어떤 판정도 보지 않는다.
- 검증: 운영에서 트랜잭션 안에 리더에게 `attendance.manage` 부여 + `lost_found.handle` 차단 → `request.jwt.claims` 로 그 사람을 흉내 →
  근태 true · 급여 false · 교통비 false · 분실물 false 확인 후 rollback.

## 2026-10-21 역할 목록 → 권한 키 (마이그레이션 `202610210007_rls_role_lists_to_capabilities.sql`, 운영 적용)

- `has_org_role(org, ARRAY[역할…])` 로 판단하던 정책을 같은 기능의 권한 키 `has_capability(org, auth.uid(), 키)` 로 바꿨다 — 사람마다 켠 권한이
  DB 에서도 열리고, 끈 권한이 DB 에서도 닫힌다. 키의 역할 기본값이 예전 역할 목록과 같도록 골랐다.

  | 표 | 키 |
  | --- | --- |
  | `announcements` 작성 / 수정 · 삭제, `announcement_reads` 관리자 읽기 | `announcement.create` / `announcement.manage`(작성자는 작성 권한이 남아 있을 때) |
  | `attendance_trusted_devices` 관리자 읽기 · 해제 | 새 키 `attendance.settings`(대표 · 전무) |
  | `board_posts` · `board_comments` 남의 글 | `board.manage` |
  | `bug_reports` 읽기 · 상태 | `bug.review` |
  | `cleaning_sessions` 시작 · 완료 / 남의 기록 읽기 | `cleaning.work` / `cleaning.read_all` |
  | `linen_items` · `linen_return_records` · `linen_return_record_items` | `linen.manage` |
  | `lost_items` · `maintenance_reports` · `order_requests` 남의 것 삭제 | `request.delete_any` |
  | `maintenance_reports` 수정 | `maintenance_status_change`(예전 역할 + 부여 표시) — 처리 칸 보호 트리거는 2026-11-10 (`202611100001`) |
  | `order_requests` 수정 / 처리 칸 트리거 `enforce_order_request_processing` | `order_processor` ∨ `request.delete_any` / `order_processor` |
  | `property_operation_infos` | `property_info.edit` |

- `set_annual_leave_baseline_atomic` 은 `20260811012820_attendance_integrity_hardening.sql`(2026-08-11 운영 적용, 2026-10-23 저장소 복원)에서 처음 만들어진
  service_role 전용 RPC 다. 같은 파일의 나머지 근태 RPC 6개도 `security invoker` · service_role 전용(`PUBLIC` · `anon` · `authenticated`
  실행 권한 없음)이라 클라이언트 쓰기 권한을 넓히지 않는다.
- `set_annual_leave_baseline_atomic` 은 시급제 역할(`part_time_staff` · `staff`)을 연차 대상에서 뺀다 — 앱은 이 함수를 부르지 않는다(타입만). 앱의 시급 판정은 0-J J3d(2026-12-10)부터 고용 형태 이력(`isLeaveHourlyOn`, `employment_type_history` 를 service-role 로 회사 범위 읽기)이고, 이 함수의 역할 제외는 J6 정리 때 지운다.
- **그대로 둔 것:** `memberships` · `organizations` · `invite_codes` · `membership_permission_overrides`(보안 뼈대 — 역할로만), `reservation_internal_notes`
  (권한 키 없음 — 2026-11-12 에 `admin_web.access` 로 옮김, 위 「reservation_internal_notes」), 저장소(`storage.objects`) 업로드 규칙.
- 검증: 운영에서 리더에게 `board.manage` · `attendance.settings` 부여 + `cleaning.work` 차단 → 그 사람 흉내로 true · true · false 확인 후 rollback.

## 2026-12-10 `work_conditions` — 근무 조건 RLS (0-J J3e, `202612160101_j3e_work_conditions.sql`)

- 읽기(select, authenticated): 그 회사 활성 멤버(`current_user_active_organization_ids()`) ∨ 플랫폼 접근(`platform_access_organization_ids()`, G3).
- 넣기 · 고치기 · 지우기: `has_capability(organization_id, auth.uid(), 'work_conditions.manage')` — 어드민 · 매니저 단계. 정책 4개.
- 권한: `public` · `anon` 없음, `authenticated` 는 select · insert · update · delete 만(TRUNCATE · REFERENCES · TRIGGER 없음). `service_role` 은 기본 권한(default privileges)으로
  TRUNCATE · REFERENCES · TRIGGER 까지 모두 가진다(로컬 조회 2026-12-10) — 마이그레이션에서 거두지 않는다. 브라우저 역할에 남아 있던 같은 권한(후보 「표 TRUNCATE 회수」)은
  `202702070101` 로 정리했다(맨 아래 「쓰지 않는 표 권한 정리(2026-12-24)」 — 운영 적용 끝 2026-12-24). `service_role` 의 기본 권한은 그 묶음에서도 바꾸지 않는다.
- 지점(`site_id`)은 같은 회사 것만 — 복합 외래 키라 다른 회사 지점 id 를 넣으면 DB 가 막는다(RLS 와 따로).
- 앱 쓰기는 서버 액션(service-role, `src/app/admin/cleaning-assign/work-condition-actions.ts`) `saveWorkCondition` · `deleteSiteWorkConditions` — `session.capabilities` 에
  `work_conditions.manage` 가 없으면 `forbidden`. 표는 같은 키가 있을 때만 보인다. 지점은 같은 회사 · 사용 중인 것만(서버 확인 + 외래 키).
- **소속 지점 `memberships.home_site_id`**: 복합 외래 키로 같은 회사 지점만(지점 지우면 그 칸만 null). 바꾸기는 서버 액션 `saveMemberHomeSite`(`work_conditions.manage`)뿐.
  지킴 트리거 `memberships_guard_home_site`(SECURITY DEFINER 아님 · search_path '' · 함수 실행 권한 public/anon/authenticated 회수): `authenticated` · `anon` 이 이 칸을
  바꾸려면 `has_capability(organization_id, auth.uid(), 'work_conditions.manage')` 가 있어야 하고 아니면 42501. service_role · postgres · 외래 키 동작은 통과.
- memberships 쓰기 길 점검(2026-12-10): RLS 정책은 읽기만, `anon` · `authenticated` 는 SELECT 권한만. 앱 쓰기는 서비스 키 두 곳(`src/app/admin/settings/actions.ts` 대표 멤버십 upsert ·
  `src/app/account/actions.ts` 탈퇴)과 SECURITY DEFINER RPC(`apply_membership_change` · `join_organization_with_invite_code`, service_role 만 실행) — 넷 다 `home_site_id` 를 건드리지 않음.
  트리거는 권한이 나중에 열려도 막는 이중 잠금.
- 로컬 시험 `scripts/dev/0j-j3e-guard-sim.sql`(rollback): 다른 회사 지점 23503(두 표) · 로그인 스태프 · 매니저가 memberships 직접 고치기 42501 · 권한을 잠깐 열어도 스태프는 트리거 42501 ·
  어드민 1줄 · 근무 조건 스태프 읽기 2 · 넣기 막힘 · 고치기 0줄, 매니저 고치기 1, 다른 회사 멤버 읽기 0, anon `permission denied`.

## 2026-10-22 저장소 사진 규칙 — 아르바이트 제외 없앰 (마이그레이션 `202610220001_storage_images_per_person.sql`, 운영 적용)

- **버그:** 수리 · 분실물 · 주문 요청 사진(`request-images` 의 `lost-items` · `lost-found-handling` · `maintenance-reports` · `maintenance-resolutions` ·
  `order-images`) 업로드가 `m.role <> 'part_time_staff'` 로 막혀 **아르바이트는 요청에 사진을 못 올렸다**(리더는 됨).
- 업로드 = 그 조직 활성 멤버 누구나. 지우기 = 내가 올린 사진(`owner_id`) 또는 `request.delete_any`(남의 사진까지 지우는 건 아르바이트에게 열지 않음).
- 공지 사진(`announcement-images`) 업로드 = 역할 비교 대신 `announcement.create`(사람마다 켠 작성 권한으로 사진도).
- 경로 첫 칸(조직 id)은 정규식이 맞을 때만 uuid 로 바꿔 `has_capability` 에 넘긴다(틀리면 null → 권한 없음).
- 검증: 운영에서 트랜잭션 안에 데모 계정을 아르바이트로 바꿔 흉내 → 요청 사진 업로드 성공, 공지 사진 업로드 거절 → rollback.
- **2026-11-10 보강(`202611100002`, 운영 미적용):** 이 마이그레이션이 폴더 목록에서 `linen-returns` 를 빠뜨려 린넨 반품 사진 올리기 · 지우기가
  막혀 있었다. 같은 정책 이름 · 같은 다른 조건으로 다시 만들고 `linen-returns` 만 더했다. 지우기는 그 폴더에서 「내가 올린 것 또는 `linen.manage`」,
  다른 폴더는 그대로(내 것 또는 `request.delete_any`).
- **2026-11-20 — 실제로는 6개 폴더가 더 빠져 있었다.** 아래 「2026-11-20 request-images 폴더 되살리기」.

## 2026-11-20 request-images 폴더 되살리기 — 폴더 목록은 함수 하나 (`202611200005_request_images_folder_policies.sql`, 운영 적용 2026-11-20)

- **버그:** 올리기 · 지우기 정책을 다시 만드는 마이그레이션마다 폴더 목록을 통째로 다시 적었다. `202606290001` 까지 12개였던 목록을
  `202607160001_maintenance_backend.sql:123-125`(올리기) · `:156-158`(지우기)가 4개로 덮어썼고, `202607170001` · `202610220001` · `202611100002:29` · `:51`
  이 짧은 목록을 이어받았다. 그래서 **브라우저(사용자 키)로 올리는 `task-images` · `task-update-images` · `suggestion-images` · `attendance-corrections` ·
  `board-posts` · `board-comments` 사진이 2026-07-16 부터 막혀 있었다.**
- **구조:** `public.request_image_folder_allows(폴더 text, 역할 organization_role) → boolean`(immutable, `search_path = ''`) 이 폴더 목록 · 폴더별 역할 조건을
  든다. 두 정책은 이 함수만 부른다(멤버는 자기 `m.role`, 플랫폼 관리자는 `null`). **폴더를 더할 때는 이 함수만 `create or replace`** — 정책을 다시 만들지 않는다.
  코드 기준 목록은 `src/lib/request-image-folders.ts`, 둘이 어긋나면 `src/lib/__tests__/request-image-folders-policy.test.ts` 가 실패한다
  (마이그레이션 폴더 전체를 시간순으로 읽어 마지막 정의를 본다).

| 폴더 | 올리는 쪽 | 올리기(정책) | 지우기(정책) |
| --- | --- | --- | --- |
| `lost-items` · `lost-found-handling` · `maintenance-reports` · `maintenance-resolutions` · `order-images` | 브라우저 | 그 조직 활성 멤버(아르바이트 포함) | 내 것 또는 `request.delete_any` |
| `linen-returns` | 브라우저 | 활성 멤버(아르바이트 포함) | 내 것 또는 `linen.manage` |
| `suggestion-images` · `attendance-corrections` · `board-posts` · `board-comments` (되살림) | 브라우저 | 활성 멤버(아르바이트 포함 — 06-29 정의) | 내 것 또는 `request.delete_any` |
| `task-images` · `task-update-images` (되살림) | 브라우저 | 활성 멤버 중 **아르바이트 제외**(06-29 정의) → **2026-11-24 `202611240001` 부터 아르바이트 포함**(운영 적용 2026-11-24) | 같은 조건 + 내 것 또는 `request.delete_any` |
| `bug-reports` · `complaint-images` · `complaint-comment-images` | 서버 service role | 정책 목록에 없음(서버만 — 정책을 거치지 않음) | 서버 |
| `transport-reimbursements` · `annual-leave-requests` (5칸 · 별도 정책) | 브라우저 / 서버 지우기 | 별도 정책(그대로) | 별도 정책(그대로) |

- 경로 검사(4칸 · 조직 id · 기록 id uuid · 파일 이름 3~160자 · 글자)는 그대로. 플랫폼 관리자도 예전처럼 목록 안 폴더만.
- 지우기는 06-29 의 「조직 멤버 누구나 남의 사진 지우기」로 되돌리지 않고 지금 규칙(내 것 또는 권한 키)을 되살린 폴더에도 적용했다.
- **알려진 별개 문제(2026-11-24 `202611240001` 로 「내가 1시간 안에 올린 사진만」 보이게 정함 — 운영 적용 2026-11-24, 아래 절):** `request-images` 에는 SELECT 정책이 처음부터 없다(공개 버킷이라 공개 주소 읽기는 정책을 안 거침). Supabase `remove()` 는
  select + delete 둘 다 필요해서, 브라우저에서 부르는 지우기(`removeRequestImages` · `removeBoardUploads` — 실패 시 방금 올린 사진 되지우기)는 **오류 없이 아무것도
  지우지 않는다.** 서버(service role) 정리는 정상. 2026-11-24 에 「내가 1시간 안에 올린 사진만」 보이는 SELECT 정책으로 정했다(아래 절).
- 함수 실행 권한: `public` 회수 + `anon` 따로 회수(Supabase 기본 권한이 anon 에 따로 준다) — authenticated · service_role 만.
- 로컬 검증(2026-11-20, 로컬 Supabase 에서 `set role authenticated` + jwt sub 흉내, 시도마다 트랜잭션 롤백). 운영에서는 올리기를 재현하지 않았다(적용 뒤 정책 2개가 함수를 부르는 것 · 함수 실행 권한 · 폴더별 결과는 읽기로 확인) —
  운영 정책 폴더 목록이 로컬과 같은 6개인 것만 읽기로 확인. 2026-11-20 로컬에서 적용 전 재현: 위 6개 폴더 올리기 모두 거절. 적용 뒤(로컬 DB 에는 최종본이 적용돼 있음): 직원 허용,
  아르바이트는 할 일 두 폴더만 거절, 남의 조직 · 목록 밖 폴더 · `bug-reports` · 3칸/5칸 · uuid 아닌 기록 id · 잘못된 파일 이름 · 비활성 멤버 거절.
  지우기 논리(임시 SELECT 정책으로 롤백 안에서): 내 것 허용 · 아르바이트가 남의 것 거절. 두 번 돌려도 같은 결과.

## 2026-11-24 request-images 읽기 정책 · 할 일 사진 아르바이트 허용 (`202611240001_request_images_select_and_task_photos.sql`, **운영 적용 2026-11-24 · 앱 코드 먼저 배포함**)

- **읽기(SELECT) 정책 `"uploaders can read own recent request images"`** — `to authenticated`, 조건은 다섯 개를 모두 만족(and):
  버킷 `request-images` · 4칸 경로 · 1칸이 uuid · **`owner_id = auth.uid()`(내가 올린 것)** · **`created_at > now() - interval '1 hour'`(올린 지 1시간 안)**.
  함수 없이 정책 하나로 둔다. 올리기 · 지우기 정책은 `202611200005` 그대로 다시 만들지 않는다.
- **왜 이렇게 좁혔나:** SELECT 정책이 없어서 지우기 정책은 브라우저에서 **한 번도 작동한 적이 없다**(언제나 0행 — `remove()` 는 지울 행이 보여야 지운다).
  「지우기와 같은 조건」으로 읽기를 열면 지우기 정책 전체가 처음으로 실제 권한이 된다:
  ① 직원 · 아르바이트가 이미 제출한 근태 정정 증빙 · 분실물 · 수리 · 주문 사진을 개발자 도구로 지울 수 있고
  ② `request.delete_any` 가진 사람(cs_staff 포함)이 모든 폴더의 남의 사진을 지우고 `list()` 로 남의 제안 · 근태 정정 사진 경로를 받고
  ③ 플랫폼 관리자가 모든 조직 사진을 지운다.
  앱이 브라우저 `remove()` 를 쓰는 곳은 「방금 올리고 아직 저장 안 한 내 사진 되지우기」뿐이다(`removeRequestImages` · `removeBoardUploads` ·
  `uploadRequestImages` 실패 되지우기 · 사진 시트 그만두기). 그래서 그 쓰임에 맞게만 열었다.
- **브라우저에서 실제로 지울 수 있는 행 = 지우기 정책 ∩ 읽기 정책** = 그 조직 활성 멤버 · 목록 안 폴더 · 내가 1시간 안에 올린 사진.
  남의 사진 지우기(`request.delete_any` · `linen.manage` · 플랫폼 관리자 갈래)는 브라우저에서 계속 0행(오늘 운영과 같음)이고, 서버(service role) 정리가 맡는다.
  그래서 `request.delete_any` 설명 문구는 바꾸지 않는다.
- 칼럼 근거: `storage.objects.owner_id` 는 text(Supabase storage 스키마, `202610220001` 정책도 `owner_id = (auth.uid())::text` 로 비교),
  `created_at` 은 storage 기본 칼럼 `timestamptz default now()`(올릴 때 서버가 채움, 덮어쓰기에도 그대로). 운영 DB 로는 확인하지 않았다(쓰기 금지, 읽기도 안 함).
- **할 일 두 폴더(`task-images` · `task-update-images`) 아르바이트 제외 없앰**(사용자 승인 2026-11-24, 권한을 넓히는 변경) — 폴더 함수 갈래가 하나가 됐다(목록 안 = 활성 멤버 누구나).
  `p_role` 인자는 정책 호출 모양을 바꾸지 않으려고 남겼다(지금은 안 씀). 그 밖의 폴더 · 역할 조건, 5칸 경로(교통비 · 휴가) 정책은 그대로.
- 앱 호출 점검(grep): 브라우저 쪽은 `upload(…, { upsert: false })` 와 `remove()` 뿐. `list` · `createSignedUrls` 는 모두 서버 service role
  (`bug-reports.ts:145` · `admin-attendance.ts:1602` · `admin/attendance/actions.ts:2462`)이라 정책과 상관없다.
- **배포 순서 — 앱 코드가 먼저:** 발주 등록 · 청소 중 수리 신고 시트가 저장 중 닫기(그만두기)를 막는 수정(`order-create-form.tsx` · `maintenance-linked-form.tsx` ·
  `maintenance-confirm-modal.tsx`)이 운영에 배포된 **뒤에** 이 SQL 을 적용한다. 이 정책이 들어가면 그만두기의 `remove()` 가 실제로 지워서, 저장 중에 시트를 닫으면
  막 저장되는 기록의 사진이 지워질 수 있기 때문이다. 되돌리기 · 확인 SQL 은 파일 머리말.
- 로컬 검증(2026-11-24): 로컬 Supabase(56422)가 꺼져 있어서(다른 세션 임시 폴더 정리로 데이터 폴더 손상) **버리는 로컬 postgres** 에 흉내 스키마(`auth.uid()` · memberships ·
  platform_admins · has_capability 흉내 · `storage.objects` 의 owner_id text · created_at · RLS · anon/authenticated 표 권한)를 만들고 실제 마이그레이션 파일 두 개를 돌렸다
  (시도마다 롤백, 최종본은 그 DB 에만 영구 적용). 사람 7명(직원 · 아르바이트 · `request.delete_any`+`linen.manage` 사무 · `request.delete_any` cs · 남의 조직 직원 ·
  플랫폼 관리자 · 정지 멤버) × 8개 폴더 × 방금 / 2시간 전, 모두 114행:
  - 적용 전(오늘 운영 모양): 모든 사람 · anon 보임 0 · 지움 0.
  - 적용 뒤: 활성 멤버 6명은 각자 **자기 방금 올린 것만** 보임 8(목록 밖 폴더 2개 포함) · 지움 6(목록 안 폴더만), 남의 것 지움 0, 1시간 지난 것 보임 0 —
    권한 있는 사무 · cs · 플랫폼 관리자도 같다. 정지 멤버는 자기 방금 올린 것 보임 8 · 지움 0. anon 보임 0 · 지움 0. 다른 버킷 · 5칸 경로는 안 보임.
  - 올리기: 적용 전과 같고 아르바이트 할 일 두 폴더만 거절 → 허용. 두 번 실행해도 같은 결과. SELECT/ALL 정책은 새 정책 하나(버킷 조건 있음), anon 함수 실행 false.
  운영에서는 돌리지 않았다.

## 2026-10-22 청소 배정 담당 바꾸기 — `cleaning.assign_swap`

- 새 권한 키 **`cleaning.assign_swap`** — 배정된 사람끼리 방 · 건물을 서로 바꾸기, 방 없는 신청자에게 넘기기. **역할 기본값 없음**(`roles: []`,
  사용자 지시 「따로 권한이 있는 사람만」) — 사용자 관리에서 사람마다 부여(개인 차단은 닫음 — 기본이 없으니 의미 없음), 개발자 통과.
- 서버 액션 `reassignRooms`(`src/app/admin/cleaning-assign/actions.ts`)는 `cleaning.assign` **그리고** `cleaning.assign_swap` 을 둘 다 본다.
  화면의 「다른 사람과 바꾸기」 · 방 ⋯ 「담당 바꾸기…」 · 「바꾸기/넘기기」 버튼도 이 키가 있을 때만 그린다(`canSwap`).
- DB 함수 `cleaning_reassign_rooms(org, date, moves jsonb, actor)` — `security definer`, **service_role 만 실행**(public · anon · authenticated 회수).
  권한 판정은 앱이 하고, 함수는 한 트랜잭션으로 옮기기만 한다. 마이그레이션 `202610220004_cleaning_assign_swap.sql`(운영 적용).

## 2026-10-23 직원 신분 서류 — `staff_id_documents` · 버킷 `staff-documents` (`202610230001`)

- 새 권한 키 **`staff_documents.view`**(직원 서류 — 보기): 역할 기본 대표 · 전무, 개인 부여 · 차단 가능, 개발자 통과. 사용자 화면 묶음 「채용 · 직원 서류」.
- `staff_id_documents` RLS: **읽기만** — 본인 행 · 플랫폼 관리자 · 같은 조직 `has_capability(…, 'staff_documents.view')`. 쓰기 정책 없음(서버 액션 service role).
  > **2026-12-03 부터**: authenticated 표 권한 자체가 없고, 정책에서 플랫폼 관리자 갈래도 빠졌다 — 맨 아래 「직원 서류 점검 수정(2026-12-03)」.
  서버 액션은 본인 경로 · 같은 조직 · 지금 카드인지 다시 확인한다(`reviewIdDocument` 는 세션의 `staff_documents.view` 필수).
- 버킷 `staff-documents`(비공개, 8MB, jpeg/png/webp): **올리기만** 본인 — 경로 `{조직}/{auth.uid()}/{uuid}/{front|back}-{임의}.jpg` · 그 조직 활성 멤버.
  읽기 · 지우기 정책 없음 — 보기는 서버의 10분 서명 URL, 지우기는 서버(쓰지 않은 사진 · 개인번호가 보인 사진).
- 관리자 사용자 패널은 `staff_documents.view` 가 없으면 서류 데이터를 싣지 않는다(UI 숨김만이 아님).
- **관리자 대신 올리기(2026-10-26)**: 버킷 올리기 정책은 그대로(본인 경로만). 남의 경로에 올리는 길은 서버 액션 `prepareStaffIdUpload` 하나 —
  사용자 관리 문(`actorCanOpenUserManagement`) + `staff_documents.view` + 대상이 같은 조직 활성 멤버(개발자 계정 · 자기 자신 제외, 개발자 예외)를 본 뒤
  service role 로 **그 경로 하나에 묶인 일회용 서명 업로드 주소**를 만든다. 저장(`saveStaffIdDocumentByAdmin`)은 경로 모양 · 폴더 실제 파일을 다시 대조하고,
  모든 service role 쓰기에 `organization_id` 조건. 그만둔 사진은 `discardStaffIdUpload` 가 지운다(행이 있으면 안 지움). `/admin/users/documents` · `/mobile/users/documents` 화면도 같은 문.

## 2026-10-23 재류카드 「만료됨」 한 비트는 운영 화면 권한으로 본다

- 청소 배정(`cleaning.assign`) · 출근자 명단(`attendance.manage`) · 근태 개요 · 직원 상세(그 화면의 특권 판정)는 이름 옆 「재류카드 만료」 칩을 그린다.
  서버는 **사람 id 목록만** 싣는다(`loadExpiredResidenceCardUserIds` — service role, `organization_id` 로 거름) — 카드 번호 · 만료일 · 재류자격 · 사진은 싣지 않는다.
  그래서 `staff_documents.view` 가 없어도 보인다. 카드 자세한 내용 · 사진은 그대로 `staff_documents.view` 만.
- 만료 알림 `id_document_expiring` 의 관리자 받는 사람은 `staff_documents.view` 활성 멤버(개인 부여 · 차단 반영), 글에는 이름 · 남은 날만. docs/product/41 「만료 표시 · 만료 알림」.

## 2026-10-23 신분 서류 동의 기록 `staff_id_ocr_reads` (`202610230003`)

- RLS 켜짐 · **정책 없음** — authenticated 는 읽기 · 쓰기 모두 막힘. GRANT 는 `service_role` 만(`all`).
- 쓰기는 `readIdCard`(세션 · 조직 · 본인 경로 확인 뒤) · 지우기는 보관 기한 정리 작업(`cleanupExpiredIdDocuments`, 크론) — 둘 다 service role, 조직 · 사람으로 직접 거른다.
- 보관 기한 정리는 저장소 사진을 Storage API(service role)로 지운다(`storage.objects` 에 SQL 로 손대지 않는다).

## 2026-10-23 신분 서류 인쇄 기록 `staff_document_print_logs` (`202610230006`)

- RLS 켜짐 · **정책 없음** — authenticated 는 읽기 · 쓰기 모두 막힘. GRANT 는 `service_role` 만(`all`).
- 인쇄 화면 `/account/id-card/print` · 서버 액션 `recordIdDocumentPrint`: 세션의 `staff_documents.view` + 조직 세션(플랫폼 제외)이 없으면 아무것도 읽지 · 쓰지 않는다.
  주소 · 액션으로 받은 사람 id 는 **이 조직** `staff_id_documents`(지금 카드) · **이 조직** `memberships` 로만 걸러 읽고 기록한다 — 다른 조직 id 는 조회 대상이 아니다.
- 사진은 서버의 10분 서명 URL(Storage 정책 그대로). 지우기는 보관 기한 정리 작업(service role).

## 개발자 예외(2026-10-23)

사용자(설계자) 지시: 「난 개발자이고 … 무엇이든지 할 수 있는 게 없으면 안 돼, 전부 가능해야 해」. 플랫폼 개발자
(`session.user.role === "developer_super_admin"` — 세션 역할이 조직 역할을 덮으므로 `isOrgTopAdmin()` 은 false)는
**「주인만」 게이트를 통과한다.** 헬퍼는 `src/config/roles.ts` 의 `isPlatformDeveloper(role)` ·
`isOwnerOrPlatformDeveloper(viewer, ownerUserId)` · (기존) `isOrgTopAdminOrPlatform(role)`. 서버와 UI(단추 노출) 둘 다 같은 규칙.

| 곳 | 원래 규칙 | 개발자 |
| --- | --- | --- |
| 게시판 상단 고정(글쓰기 · 글 수정 · 고정 버튼) | owner/전무/office_admin — 작성자 본인도 관리자가 아니면 불가(2026-11-25 결정) | 가능 (`canPinBoardPosts`) |
| 게시판 글 수정 | 작성자만 | 남의 글도(액션 시트 「글 수정」 노출) |
| 컴플레인 본문 · 댓글 수정 | 작성자 + open | 작성자 · 상태 무관 (편집 UI 는 원래 없음, 서버만) |
| 버그 제보 수정 · 삭제 · 상세 열기 | 제보자 + submitted | 제보자 · 상태 무관(상세에 삭제 노출) |
| 투두 코어 편집 · 일정 · 삭제 · 되살리기 · 참여자 빼기 · 지시 전환 · 일괄 삭제 | 작성자 · 프로젝트 할 일은 그 프로젝트 주인도(2026-10-28) | 가능 (`canEditTaskCore`) — **열 수 있는 작업(getTaskScope)만** |
| 프로젝트 섹션(추가 · 이름 · 순서 · 삭제) · 멤버 · 프로젝트 삭제 | 소유자만 | 가능 (`viewerCanManage`). 「소유자는 못 나감」은 진짜 소유자(`viewerIsOwner`)만 |
| 근태 정정 승인 · 반려 | 잡은 검토자만(in_review 잠금) | 넘겨받아 처리(비교-교체 `takeOverCorrectionReview`) |
| 건의 보기 · 상태 변경 · 댓글 | 작성자 · 받는 사람 · 참조 / 상태는 받는 사람만 | 조직 전부 보기(「받은」 목록) · 상태 변경 · 댓글 (RLS 는 `is_platform_admin()` 으로 이미 통과) |
| 청소 진행 취소 | 담당자 본인만 | 남의 것도 — RLS 쓰기 정책이 `staff_user_id = auth.uid()` 라 이 경우만 서비스 키(관리자 강제완료 202607150001 과 같은 방식, 조직 · 상태 조건) |
| 사용자 관리 — 자기 줄 | 읽기 전용 | 읽기 전용(예전엔 소속 팀만 열었다 — 2026-10-28 소속을 화면에서 빼면서 `setMemberTeam` 도 지움) |

**그대로 두는 것(잠금 방지 가드 — 개발자도 막힌다):** 자기 역할 · 상태 변경(`self_update_blocked`), 자기 권한 부여 · 차단,
자기 개발자 플래그 끄기, 자기 계정 삭제, 마지막 대표 보호(`guardLastOwner`). 개발자는 플랫폼 역할로 이미 모든 권한을 갖고
있어서 이 가드들은 «스스로를 잠그는 사고»만 막는다. **조직 격리도 그대로** — 모든 예외는 `session.organization` 안에서만.

## 2026-10-25 알바 급여 설정 `payroll_member_settings` · `org_payroll_settings` (`202610250001`)

- RLS 켜짐 · **정책 없음** — authenticated 는 읽기 · 쓰기 모두 막힘. GRANT 는 `service_role` 만(`all`).
- 사람별 설정: 읽기(근태 › 시급 · 모바일 멤버 상세) · 쓰기(`saveMemberPayrollSetting`, `src/actions/payroll-settings.ts`) 모두 **`wages.manage`**(시급과 같은 키).
  대상은 **이 조직** `memberships` 에 있는 사람만(퇴사 · 정지 포함 — 그 달 근무가 남을 수 있다). 모바일 구역은 키가 없으면 그리지 않는다.
- 회사 설정: 설정 › 급여 화면 · `saveOrgPayrollSettings` 모두 **`payroll.manage`**. 결재자는 이 조직 활성 멤버만, 専務 ≠ 社長(서버 + DB check).
- 막히면 redirect 대신 `forbidden` 결과(모바일 · 대시보드 공용 액션 규칙). 모든 변경은 `audit_logs` 에 전 · 후 값.


## 2026-10-26 알바 급여 결재 · 지급 확인 `payroll_month_approvals` · `payroll_month_approval_events` · `payroll_payment_checks` (`202610260001`)

- 세 표 모두 RLS 켜짐 · **정책 없음** — authenticated 는 막힘, GRANT 는 `service_role` 만. 화면 · 액션은 서버가 권한 키를 확인하고 service role 로 읽고 쓴다.
- 새 권한 키 **`payroll.approve`**(급여 결재, 역할 기본 대표 · 전무, 개인 부여 · 차단 가능, 플랫폼 우회). 이 키만 있어도 급여 화면(PC 급여 탭 · `/mobile/payroll`)을 볼 수 있다(`canView = payroll.view || payroll.approve`).
- 결재 · 내 결재 취소 · 돌려보내기 = `payroll.approve` **그리고** 그 칸의 결재자 본인(회차에 적힌 `senmu_approver_id` / `president_approver_id`). 키만 있고 결재자가 아니면 `forbidden`.
- **급여 계좌(2026-10-26, `member_bank_accounts` · `member_bank_account_changes`)**: RLS 켜짐 · 정책 없음, 서버 액션(`src/actions/payroll-bank.ts`)만.
  보기 = 본인 또는 `payroll.view`. 고치기 = 본인(확인 전 상태가 됨) 또는 `payroll.manage`(바로 확인됨). 「확인함」 = `payroll.manage`. 다른 조직 사람은 못 봄(조직 키로 거름).
  급여 준비 데이터의 `banks` 는 `payroll.view` 일 때만 실린다. 「지난달 값 가져오기」 = `payroll.manage` + 잠기지 않은 달.
- 결재 요청 · 요청 취소 · 지급 확인 체크 · 세무사 「보냄」 = `payroll.manage`. 결재 되돌리기(지급 중 · 체크 0) = `payroll.manage` 또는 그 회차 결재자.
- 액션은 `src/actions/payroll-approval.ts`(모바일 · 대시보드 공용) — 막히면 redirect 대신 `forbidden`. 모든 대상은 `session.organization` 범위, 체크는 그 회차 스냅샷에 있는 사람만.
- 잠금: 회차가 `preparing` 이 아니면 `savePayrollMonthInput` → `locked`, `reopenAttendanceMonth` → `payroll_locked`.

## 2026-10-28 청소 현황판 · 「오늘 내 방」 시작 · 끝내기 (RLS 변경 없음)

- 메뉴 「청소」(`/mobile/cleaning`)는 `cleaning.assign` 키가 있을 때만 보인다(UX 거르기). 현황판의 담당 넣기 · 빼기는 `src/actions/cleaning-assign-room.ts` 가
  `cleaning.assign` 을 다시 보고(없으면 `forbidden` 결과, redirect 없음) service-role 로 쓴다 — PC 배정과 같은 함수.
- 「오늘 내 방」 `startMyRoom` · `finishMyRoom` 은 `cleaning.work` 확인 뒤 사용자 클라이언트로 `cleaning_sessions` 를 쓴다(기존 정책 그대로).
- **예외 하나**: `undoFinishMyRoom` 은 끝난 기록을 진행 중으로 되돌린다. RLS 는 진행 중 → 끝남만 허용하므로 service-role 을 쓰되,
  서버가 **같은 조직 · 본인 기록 · 오늘 날짜 · 끝낸 지 2분 안**을 모두 확인한다(`reopenSessionCore`, `src/lib/cleaning-session-ops.ts`).
- 현황판 읽기(`loadDayBoard` + 오늘 `cleaning_sessions`)는 service-role · 조직 id 필터 — 페이지가 먼저 `cleaning.assign` 을 확인한다.

## 2026-10-28 할 일 서버 액션 권한 점검 반영

- **복구 범위**: `restoreTask` · `restoreTasksInList` · `restoreConsoleTask(s)` — 쓴 사람이 아니면(대표 · 플랫폼 개발자) 그 사람이 열 수 있는 할 일(`getTaskScope`, 지운 행 포함)만 되살린다. 전엔 조직 안 아무 지운 할 일이나 되살릴 수 있었다. (2026-11-25부터 쓴 사람도 프로젝트 할 일은 범위 안일 때만 — 나간 프로젝트 것은 못 되살린다, 아래 「할 일 점검」 절.)
- **상태 바꾸기(PC)**: `setConsoleTaskStatus` 는 `open` · `in_progress` · `completed` 만 받고, 반복 할 일의 진행 중은 막는다(모바일과 같다). 쓰기 실패는 `ok:false`.
- **나가기 · 일괄 삭제**: 내 참여 행이 없는 남의 프로젝트 할 일은 `forbidden`/실패로 돌려주고 그 할 일을 바꾸지 않는다.
- **연결 항목**: `property_id` · `room_id` · `reservation_id` 는 저장 전에 같은 조직인지 확인한다(`src/lib/task-linked-context.ts`).

## 2026-10-28 프로젝트를 나간 · 빠진 사람의 할 일

- **보기**: 프로젝트를 나가거나(`leaveProject`) 주인이 빼면(`removeProjectMember` · `removeConsoleProjectMember`) 그 사람은
  그 프로젝트 할 일을 **하나도 못 본다 — 자기가 쓴 것도.** 할 일은 프로젝트에 남는다. 예외는 직접 초대받은 할 일
  (`task_participants.role` 이 `author` 가 아닌 행). 앱 경계 `getTaskScope` → `buildTaskScope()` 가 멤버가 아닌 프로젝트의
  author 행을 버려서 막는다 — 목록 · 상세 · 회차 상태 · 완료 기록 · 순서 · 콘솔이 모두 이 범위를 쓴다.
- **쓰기**: `canEditTaskCore` = 작성자 · 플랫폼 개발자 · **그 할 일 프로젝트의 주인**(`canEditTaskAsOwnerOrAuthor`). 주인은 나간
  멤버가 쓴 할 일까지 고치고 · 완료하고 · 지우고 · 되살린다(`restoreTask` · `restorableIds`). 「작성자가 나가면 = 삭제」
  규칙(`removeTaskParticipant` · `leaveConsoleTask`)은 진짜 작성자에게만 그대로다.
- **주인 권한이 닿지 않는 곳**: 「관리함으로 옮기기」(`moveTaskToInbox` · `restoreTaskToProject` · `moveConsoleToInbox`)는 작성자(또는 개발자)만 —
  주인이 남의 할 일을 프로젝트 밖으로 빼면 다시 작성자에게만 보이게 되기 때문이다. 목록 일괄 삭제 · 되돌리기(`deleteTasksInList` ·
  `restoreTasksInList`)는 `manageableListTaskIds` 로 「내 할 일 + 내가 주인인 프로젝트의 할 일(개발자는 열 수 있는 할 일)」만 건드린다
  (2026-11-25부터 프로젝트 할 일은 범위 안일 때만 — 아래 「할 일 점검」 절).
- **RLS 는 바꾸지 않았다(마이그레이션 없음).** 읽기는 RLS 가 더 넓다 — `tasks` select 정책은 `is_task_participant(id)` 를 보므로
  나간 작성자도 사용자 JWT 로 PostgREST 를 직접 부르면 자기 행을 읽을 수 있고, `author can update/delete task` 정책도 작성자에게
  열려 있다. 앱 화면 · 서버 액션은 모두 `getTaskScope` · service-role 경로라 닫혀 있다. DB 에서도 막으려면 정책에
  「프로젝트 작업이면 `is_project_participant(project_id)` 또는 author 가 아닌 참여자 행」 조건을 더하는 새 마이그레이션이 필요하다(보류 — **2026-10-29 사용자 결정: 보류 유지**, 쓰기는 `202610280001` 로 이미 막힘).
- 쓰기 권한 회수(`202610280001_task_write_grants.sql`)는 위 「tasks」 절 참고 — **운영 DB 적용함 2026-10-29**.

## 2026-11-25 할 일 점검 — 옮기기 · 나간 작성자 · 사진 주소

- **오늘로 · 내일로 옮기기**(모바일 `moveTaskToToday` · `moveTaskToTomorrow`, 관리자 `moveConsoleToToday` · `moveConsoleToTomorrow`)는
  `canEditTaskCore`(작성자 · 프로젝트 주인 · 개발자)만. 마감을 다시 쓰는 일이라 일정 변경(`rescheduleConsoleTask`)과 같은 사람이다.
  예전엔 공유받은 사람 · 프로젝트 멤버도 옮겼다. 모바일은 `?moveError=forbidden`(문구 `tasks.errors.forbidden`), 관리자는 `forbidden`.
  모바일 쓰기에 `organization_id` 조건을 더했고, 바뀐 행이 없으면 실패다. 화면도 밀기 · 메뉴를 같은 사람에게만 보인다.
- **나간 작성자**: 지우기 · 되살리기 판정을 `canDeleteOrRestoreTask`(`src/lib/tasks.ts`) 하나로 모았다 — 작성자 · 주인 · 개발자이면서
  `getTaskScope` 안(소프트 삭제된 행도 담는다)이어야 한다. 예외는 프로젝트가 없는 개인 할 일의 작성자뿐. 모바일 `restoreTask` ·
  `deleteTasksInList` · `restoreTasksInList`(`manageableRows`), 관리자 `restorableIds`(`restoreConsoleTask` · `restoreConsoleTasks`)가 쓴다.
  예전엔 작성자면 범위를 건너뛰어, 프로젝트를 나간 사람이 그 프로젝트에 남긴 할 일을 지우고 되살렸다.
- **사진 주소**: `isOrgTaskImageUrl` 은 표준 모양(`canonicalRequestImageUrl(path)` 와 글자 그대로 같은 주소)만 받는다 — `?` · `#` ·
  사용자 정보 · 포트 · 다른 퍼센트 인코딩 · 대문자 호스트 · 겹 빗금은 거절. 지울 때(`cleanupRemovedTaskImages` ·
  `cleanupRemovedTaskUpdateImages`)는 같은 조직의 다른 행이 **저장소 경로**로 같은 파일을 쓰는지 본다. 참조는 id 순서로
  마지막으로 읽은 id 다음부터 1,000줄씩 빈 쪽까지 읽는다(건너뛸 줄 수로 넘기지 않는다). 참조 확인이 한 쪽이라도 실패하면 아무것도
  지우지 않는다. 예전엔 주소 문자열 전체로 비교해, 동료 사진 주소에 `?x=1` 을 붙여 저장했다가 떼면 동료 파일이 지워졌다.


## 보안 점검 후속 (2026-10-28)

저장소 전체 보안 점검에서 나온 문제를 고쳤다. DB 는 마이그레이션 `202610280002_security_hardening.sql`(**운영 적용함 2026-10-29** — 대시보드 방화벽이 함수 · 트리거 부분 요청을 끊어서 base64 로 감싼 `do` 블록으로 실행, 적용 후 정책 · 권한 · 함수 · 트리거 읽기 조회로 확인).

| 문제 | 고친 곳 |
| --- | --- |
| office_admin 이 memberships 를 직접 고쳐 owner 로 승격 | memberships 쓰기 정책 삭제 + 쓰기 권한 회수(위 「memberships」) |
| 정지 · 제외된 사람의 개인 부여 권한이 계속 통함(재류카드 열람 등) | `has_capability` — 개인 부여는 활성 멤버(또는 플랫폼 개발자)일 때만 |
| 출퇴근 등록 기기의 `token_hash` · 만료 · 해지를 직접 바꿈 | `attendance_trusted_devices` UPDATE 정책 삭제 + 쓰기 권한 회수(등록 · 해지는 service role) |
| 작성자가 글 · 기록의 `organization_id` 를 바꿔 다른 조직에 넣음 | `board_posts` · `bug_reports` · `linen_return_records` 에 `forbid_organization_id_change` 트리거 (2026-11-26 표 7개 더함 — 아래 「청소 시각 서버 고정 · organization_id 잠금」) |
| 로그인 후 주소 `next` 에 탭 · 줄바꿈을 넣어 외부로 보냄 | `sanitizeNextPath` 제어 문자 거부 + 해석 후 origin 확인(테스트 `safe-redirect.test.ts`) |
| 아무 직원이나 동료 입사일 · 연차 잔여 조회 | `getApplicantLeaveSummary` — 본인 또는 연차 결재자만 |
| `src/lib/auth-invite.ts` 가 `"use server"` 라 service role 가입 함수가 공개 액션 | `"use server"` → `server-only` |
| 로그아웃 뒤 PWA 화면 저장본에 앞사람 화면이 남음 | 로그인 화면(`AuthFrame`)이 뜨면 `stayops-nav-*` 캐시 삭제(`NavCachePurge`) |
| 로그아웃이 그 사람의 모든 기기를 끊음(2026-12-07) | 로그아웃 버튼(`signOut` 서버 액션)은 `signOut({ scope: "local" })` — 이 기기 세션만 닫는다. 예전 인자 없는 호출은 기본 global 이라 PC 로그아웃 뒤 휴대폰 앱이 `refresh_token_not_found` 로 로그인 화면으로 튕겼다 |

남은 것 없음: Beds24 웹훅의 fail-open(`BEDS24_WEBHOOK_SECRET` 미설정 시 통과)은 2026-11-13 닫았다 — 미설정이면 503 `not_configured`.

## 2026-10-29 Realtime `postgres_changes` — 할 일 · 요청 · 알림 · 근태 대기열

- 마이그레이션 `202610290001_enable_ops_realtime.sql` 이 `tasks` · `task_occurrence_state` · `task_participants` · `task_updates` · `order_requests` ·
  `maintenance_reports` · `lost_items` · `notifications` · `attendance_correction_requests` · `transport_reimbursement_reports` · `attendance_sessions` 를
  `supabase_realtime` publication 에 넣는다. 정책은 새로 만들지 않았다 — Realtime 이 구독자마다 각 테이블의 **기존 select 정책**으로 거른다
  (2026-10-29 운영 `pg_policies` 확인: 11개 모두 select 정책 있음; `attendance_sessions` 는 본인 또는 `can_manage_attendance_payroll`).
- 함수 `touch_task_after_child_delete()` — `security definer`, `search_path = ''`, public · anon · authenticated 실행 권한 회수. `task_occurrence_state` ·
  `task_participants` 의 문장 단위 AFTER DELETE 트리거로만 불려 지운 행의 할 일 `updated_at` 만 새로 쓴다(삭제 신호 대신). 예: 알바는 참여하지 않은 할 일 · 남의 정정 요청 신호를 받지 않는다.
- 남이 나를 새 할 일에 넣으면 `tasks` INSERT 는 그 순간 내가 아직 참여자가 아니라 RLS 에 걸려 안 오고, `task_participants`(`user_id=eq.나`) INSERT 가 온다.
- 클라이언트는 신호만 쓴다(행 값을 화면에 쓰지 않음). 구독 전에 사용자 JWT 를 `realtime.setAuth()` 로 싣는다 — anon 으로 붙으면 org 필터가 거절된다.

## 2026-11-04 셀프 체크인 직원 — `checkin.view` · `checkin.documents` · `checkin.manage` (`202611040001`, 운영 적용 2026-11-10)

- 기본 대표 · 전무, 개발자는 통과(`platformBypass`), 그 밖은 개인 부여만. 기한 · 차단 없음(`ops_admin.access` 와 같은 정책, 43 §8-16).
- `checkin.view`: 도착 목록 · 명부 · 체크인 코드 보기 · 「체크아웃 확인함」(묶음 4-b, 2026-12-16 — 파일을 보지 않는 운영 표시라 `checkin.documents` 를 요구하지 않음, 서비스 롤 · 세션 회사 · `checked_in` 줄만). **결정: 보기 권한(`checkin.view`), 서류 확인(「확인함」 = `checkin.documents`)과 다름 — 2026-12-16.** `checkin.documents`: 여권 사진 · 얼굴 영상 · 「확인함」. `checkin.manage`: 기기 · 건물 설정.
- 서버 액션(`src/actions/checkin/*`)은 service_role 로 읽고 쓴다 — 세션의 키를 먼저 보고(`checkinGate`), 모든 쿼리에 세션의 `organization_id` 를 건다. 거부는 redirect 없이 `forbidden`. 다른 조직 줄은 `not_found`.
- **`checkin` 스키마에는 authenticated · anon 권한도 RLS 정책도 없다**(RLS 만 켜짐 = service_role 외 전부 거부, 2026-11-04 독립 검사로 제거). 스키마를 API 에 노출해도 직원 JWT 로 읽거나 `audit_log` 를 쓸 수 없다. 권한 판정은 서버의 `checkinGate` 한 곳뿐이라 두 번째 벽이 없다 — service 클라이언트를 쓰는 새 액션은 반드시 이 문을 먼저 지난다. `checkin.*` 키는 `has_capability` 로 판정 가능하게 등록돼 있지만 이 표들의 정책에는 쓰이지 않는다.
- 등록 코드: 화면 「새 코드」는 코드 값 + 조직 + 발급자 + 미사용 조건으로 그 코드 하나만 끝내고 기록한다(값 없음). 다른 사람 코드 값을 넘겨도 끝나지 않는다. 발급이나 패널 닫기로는 앞 코드가 끝나지 않아, 한 사람이 살아 있는 코드를 여러 개 가질 수 있다(각각 최대 10분, 연달아 등록하는 흐름). 태블릿 등록이 코드의 `created_by` 를 `devices.registered_by` 로 옮기고 `device_enrolled` 기록을 남긴다.
- 민감 응답: 파일은 서명 URL 3분 · 볼 때마다 기록, `checkin.documents` 없으면 파일 줄 없음. 체크인 코드는 별도 액션 · 볼 때마다 기록(값 없음). `storage_path` · `mrz_raw` · `token_hash` · `staff_pin_hash` 는 화면으로 보내지 않는다.
- 확인: 로컬 PGlite 에 마이그레이션을 돌려 표 13 · 정책 0 · RLS 전부 켜짐, authenticated · anon 의 SELECT · `audit_log` INSERT 거부(42501), service_role 쓰기 통과를 봤다(Supabase 역할 · `auth` · `storage` 는 흉내, 2026-11-04). 서버 액션 테스트는 가짜 DB 이고 Supabase 실제 프로젝트에서는 아직 안 돌려 봤다. 적용 전 할 일: 마이그레이션 2 + 1개 적용(사용자 컨펌) · API 노출 스키마에 `checkin` 추가.

## 2026-11-06 셀프 체크인 직원 통화 — `checkin.call` · `checkin.notify_staff` (`202611060001`, 운영 적용 2026-11-10)

- 권한 키 `checkin.call`(전화 받기): 기본 대표 · 전무, 개인 부여 가능, 기한 · 차단 없음. 명부 열람(`checkin.view`)과 나눈 키다.
- 직원 액션의 문은 `checkinCallGate`(`src/lib/checkin/staff-call-server.ts`)다: 온보딩 상태 `ready`(정지 · 비활성 거부) + 세션 + 조직 + 그 키(`checkin.call`, `getStaffCallStay` 만 `checkin.view`). `checkinGate` 와 달리 `admin_web.access` 를 요구하지 않는다 — 관리자 웹 없는 야간 직원이 받는 키라서다. 끊기 · 상태 읽기는 그 위에서 받은 본인 또는 `checkin.manage` 만. 다른 체크인 액션은 `checkinGate` 그대로다.
- `checkin.staff_calls`: RLS 켬 · 정책 없음 · service_role 만(다른 `checkin` 표와 같음). 직원은 이 표를 JWT 로 읽지 못하고, 신호는 `public.notifications` 실시간으로 받는다.
- 태블릿 라우트(`/api/kiosk/call/**`)는 기기 토큰을 확인하고 모든 쿼리를 그 기기의 `organization_id` · `device_id` 로 거른다. 다른 기기 · 다른 조직의 통화는 404. `stay_id` 는 기기 입력이 아니라 `openProvenKioskStay` 를 통과한 세션의 stay 만 넣는다.
- `checkin.member_can_receive` · `checkin.notify_staff` · `checkin.can_take_call`: `security definer`(`auth.users.banned_until` 을 읽으려고) · `search_path=''` · 실행 권한 service_role 만. 받는 사람은 앱의 `memberIdsWithCapability` 에 계정 정지 제외를 더한 것이다 — 활성 멤버 중 (활성 개인 부여 또는 역할 기본값, 전무는 owner 를 물려받음)에서 활성 개인 차단(대표 · 전무는 면역)과 Auth 정지 계정을 뺀다. 기한 지난 · 회수된 부여와 차단은 보지 않는다. 플랫폼 개발자 통과는 받는 사람에 넣지 않는다(`has_capability` 를 쓰지 않는 이유). `can_take_call` 만 활성 멤버십이 있는 활성 플랫폼 개발자도 통과시킨다 — `checkinGate` 를 지나 받을 수 있기 때문이다.
- `public.notifications` INSERT 정책 「org members can create notifications for org recipients」: 본문은 그대로이고 `type::text not in ('checkin_staff_call','checkin_call_missed','checkin_staff_check')` 를 더했다. 조직 멤버가 가짜 전화 알림을 넣지 못한다. 이 세 종류는 service_role 함수로만 들어간다. (2026-11-20 `202611200003` 에서 이 INSERT 정책 자체를 없앴다 — 모든 알림을 서버 키로만 만든다. 위 notifications 절 참고.)
- `public.notifications` UPDATE 칸 권한: `revoke update ... from public, anon, authenticated` + `grant update (read_at) ... to authenticated`. 정책은 수신자만 보기 때문에, 칸 권한이 없으면 수신자가 자기 알림의 `type` 을 전화 알림으로 바꿀 수 있었다. 모든 알림 종류에 적용되고, `service_role` 은 그대로다.
- 확인(칸 권한): 2026-11-06 로컬 Postgres 17 + PostgREST 로 전체 마이그레이션 213개를 새 DB 에 적용한 뒤 실제 JWT 로 확인했다. authenticated 는 `read_at` 만 update 가능(204), `type` · `payload` · `href` · `recipient_user_id` · `organization_id` · `source_type` · `source_id` · `dedupe_key` · `created_at` · `id` 와 묶음은 403 42501, 남의 알림은 0행, anon 은 401, service_role 은 모든 칸 200. 운영: 2026-12-07 대시보드 적용 뒤 Haru · Foldy Demo 모두 Asia/Tokyo · JPY · JP · ko 확인(읽기만).
- 통화 중 권한 회수 · 정지: `GET /api/kiosk/call/[id]` 가 `can_take_call` 이 거짓이면 `ended`(`system`) + 방 삭제 + 기록. 판정 실패(DB 오류)는 통화를 끊지 않는다. 태블릿이 30초마다 부르므로 최대 약 30초 안에 닫힌다.
- LiveKit 태블릿 토큰: identity `kiosk-<deviceId>`, 방 하나, camera · microphone 만 올리기, 데이터 올리기 · 녹화 · 관리 권한 없음, 30분. 비밀값은 서버 환경 변수만.
- 확인: 로컬 PGlite 에 실제 마이그레이션을 돌려 받는 사람 상황표(역할 · 기한 · 회수 · 차단 · 정지 · 다른 조직 · 다른 키 · 개발자), 중복 키, anon · authenticated 실행 · 표 읽기 거부, service_role 쓰기, 제약, 조건부 받기(한 명만), `can_take_call` 상황표, 계정 정지, 알림 위조 거부를 봤다(`auth` · `storage` · `memberships` 등은 흉내, 2026-11-06). Supabase 실제 프로젝트에서는 아직 안 돌려 봤다.

## 2026-11-10 요청(수리 · 분실물 · 주문) 처리 칸 보호 · 남의 것 삭제 (`202611100001`, 운영 미적용)

- **`request.delete_any` 에서 `field_manager` 를 뺐다** — `capability_roles` 행 삭제 + `src/config/capabilities.ts`. 세 표 DELETE 정책
  (202610210007)과 요청 사진 Storage 삭제 정책(202610220001)이 모두 `has_capability(..., 'request.delete_any')` 로 읽어 같이 닫힌다. 본인 것 삭제는 그대로.
  문서 08 · 09 · 10 의 삭제 표(현장 관리자 = 남의 것 ❌)가 맞았고 코드 · DB 가 틀렸다.
- **INSERT 보호**: 세 표 INSERT 정책은 「신고자 본인 + 멤버」만 본다. 이제 BEFORE INSERT 트리거가 처리 권한 없는 사람의 등록을 시작 상태 ·
  빈 처리 칸으로만 받는다 — 주문 `enforce_order_request_insert`(`order_processor`; `requested`, 배송일 · `admin_memo` 비움),
  수리 `enforce_maintenance_report_processing`(`maintenance_status_change`; `open`, 완료 칸 · 처리 메모 · 완료 사진 비움),
  분실물 `enforce_lost_item_processing`(`lost_found.handle`; `registered`, 처리 칸 · 반환 방식 · 보관 기한 비움).
- **UPDATE 보호(수리 · 분실물)**: UPDATE 정책이 신고자 본인에게 행 전체를 열어 두므로, 같은 두 함수가 BEFORE UPDATE 에서 처리 권한이 없으면
  `updated_at` 말고 아무 칸도 못 바꾸게 한다(앱에 신고자 수정 화면은 없다). 소속(`organization_id` · `reported_by_user_id`)은 누구도 못 바꾼다.
  외래 키 `on delete set null`(`cleaning_session_id` · `reservation_id` · `completed_by` / `handled_by` 가 null 로)은 지운 사람의 권한으로
  돌기 때문에 비교에서 뺀다. 주문 UPDATE 는 기존 `enforce_order_request_processing` 그대로.
- 공통: `security definer`, `search_path = ''`, public · anon · authenticated 실행 권한 회수, `auth.uid()` 가 없으면(service_role · cron — 밤 자동
  폐기 포함) 통과, 판정은 `is_platform_admin()` ∨ `has_capability`(앱 세션 권한과 같은 결론). 실패는 42501.
- 확인: SQL 정적 검사(`src/lib/__tests__/requests-processing-guard-sql.test.ts` — 트리거 부착 · 키 · 시작 상태 · 쓰는 열 · set null 예외)와
  로컬 PGlite 에 이 마이그레이션을 그대로 적용해 `SET ROLE` 로 21가지(권한 없는 등록 거절 · 시작 상태 통과 · 신고자 수정 거절 · 처리자 ·
  service_role 통과 · 청소 기록 삭제 set null 통과)를 봤다(2026-11-10, `has_capability` · `auth` 는 흉내). 운영 미적용 — 적용은 사용자 컨펌.

## 2026-11-12 손님 메시지 — `guest_messages.view` · `.reply` · `.manage` (`202611120002`, 운영 적용 2026-11-12)

- 권한 키 셋(`src/config/capabilities.ts`, 묶음 「게스트 · 건물」): 기본 역할 **확정 (2026-11-12 사용자)**(47 Q2) — `view` · `reply` = owner · 전무 · cs_staff, **`manage` = owner · 전무만**. 알바는 역할로 안 받는다.
  개인 부여 · 차단 가능(`individual_grant` · `individual_deny` true), 기한 안 물음, 개발자 통과. 시드는 새 마이그레이션 + `202609100001` 생성 구간(레지스트리 사본, `capability-registry.test.ts`).
- 표 네 개 모두 RLS 켬. `anon` · `authenticated` 의 표 권한을 먼저 모두 거두고 필요한 것만 준다. `service_role` 은 전부(웹훅 수신 · 보정 조회 · 발송 큐 · 2단계 서버 액션).

| 표 | authenticated SELECT | authenticated UPDATE | INSERT · DELETE |
| --- | --- | --- | --- |
| `guest_conversations` | `guest_messages.view` | ~~`guest_messages.view` **와** `guest_messages.reply`, 칸 권한 `status` · `snooze_until` 만~~ **2026-12-03 회수 — 쓰기는 서버 액션만**(`202612030501`, 칸 권한 · 정책 「guest conversations: repliers can update status」 drop) | 권한 없음(서버만) |
| `guest_messages` | `guest_messages.view` | 권한 없음 | 권한 없음 |
| `guest_message_outbox` | `guest_messages.view` | 권한 없음 | 권한 없음 |
| `guest_message_channel_state` | `guest_messages.manage` | ~~`guest_messages.manage`, 칸 권한 `settings` · `night_pause` · `credit_reserve` · `stall_hours` 만~~ **2026-12-03 회수 — 쓰기는 서버 액션만**(`202612030501`, 칸 권한 · 정책 「guest message channel state: managers can update settings」 drop) | 권한 없음 |

- **2026-12-03 손님 메시지 점검 수정(`202612030501_guest_messages_hardening`, **운영 적용 · 확인 완료 2026-12-03** — 두 표 authenticated UPDATE 0줄):** 위 표의 authenticated UPDATE 두 줄을 회수했다.
  앱은 두 표를 서버 액션(service_role)으로만 쓴다 — 처리 끝 · 나중에 = `src/actions/guest-messages.ts`(`view` **와** `reply` 확인), 설정 = `src/app/admin/messages/actions.ts`(`manage` 확인 · 값 검사).
  브라우저 · 사용자 세션 클라이언트에서 이 표를 update 하는 코드는 없었다(grep 확인). 칸 권한이 남아 있으면 브라우저에서 PostgREST 로 바로 PATCH 해 서버 검사(값 범위 등)를 건너뛸 수 있었다.
  `revoke update (…) … from authenticated` + 표 전체 UPDATE 도 public · anon · authenticated 에서 회수 + UPDATE 정책 둘 `drop policy if exists`. SELECT 권한 · 정책은 그대로. 다시 돌려도 안전.
  확인: 로컬 Supabase 에 두 번 적용 → authenticated · anon 의 두 표 칸 UPDATE 권한 0줄 · UPDATE 정책 0개 · SELECT 정책 2개(viewers can read · managers can read) 그대로 · 표 권한은 authenticated SELECT 만.
  시험 `src/lib/__tests__/guest-messages-hardening-migration.test.ts`(파일 정적 검사 + PGlite 실제 역할: 적용 전 authenticated UPDATE 통과(빈틈 재현) → 적용 뒤 42501, SELECT · service_role 통과).
  아래 2026-11-12 확인 줄의 「상태 고치기 통과 · 설정 고치기 통과」는 그때 기록이다.
- 판정은 모두 `(select is_platform_admin()) or has_capability(organization_id, (select auth.uid()), '<키>')` — 활성 멤버 · 역할 기본값(전무 = owner) · 개인 부여 · 차단(대표 · 전무 면역)을 같이 본다. `auth.uid()` 만 보는 정책은 없다.
- 크레딧 기록 칸(`last_credit_*` · `last_*_at`)은 일반 사용자가 못 쓴다 — 서버가 받은 응답 헤더만 쓴다. 대화의 조직 · 예약 · 손님 칸도 못 바꾼다.
- 하위 표는 `(conversation_id, organization_id)` 복합 외래 키라 다른 조직 대화에 메시지 · 큐 줄을 붙일 수 없다(service_role 이라도). 메시지 중복 막기도 조직마다(`(organization_id, provider, external_id)`).
- 함수 `guest_conversation_apply_messages`: `security definer` · `search_path=''`, public · anon · authenticated 실행 권한 회수, service_role 만. 대화 id 와 조직 id 가 함께 맞아야 바뀐다.
- (2026-11-20 `202611200002`, 운영 적용 완료 2026-11-20) 이름 검색 도우미 `guest_search_normalize` · `guest_name_search_key` · `guest_name_search_patterns` · `guest_name_search_match`: 표를 읽지 않는 `immutable` 글 함수, public · anon 실행 권한 회수. `guest_name_search_patterns` · `guest_name_search_match` 는 service_role 만. **`guest_search_normalize` · `guest_name_search_key` 는 authenticated 에도 실행 권한** — 대화 표에 BEFORE UPDATE 트리거(`guest_conversations_set_updated_at`)가 있으면 Postgres 는 어느 칸을 고치든 저장 칸 `guest_name_key` 를 **고치는 사용자 권한으로** 다시 계산한다. 권한이 없으면 직원의 `status` · `snooze_until` 바꾸기(「처리 끝」 · 「나중에」)가 `permission denied for function guest_name_search_key` 로 실패한다(운영과 같은 트리거를 넣은 PGlite 실제 역할 테스트 `guest-message-search-sql.test.ts` 로 확인). 두 함수는 순수 글 함수라 새로 보이는 데이터가 없다.
- 서버 쪽 조직 확인: 웹훅 · 보정 조회 모두 매핑(건물 · 객실 → 조직)으로 정하고, 모든 메시지 · 큐 조회에 `organization_id` 를 건다. 보정 조회는 매핑 조직과 기존 대화 조직이 다르면 넣지 않는다. 기본값(`BEDS24_DEFAULT_ORGANIZATION_ID`)으로만 정해지면 경고 로그.
- 보정 조회 라우트 `/api/beds24/messages-reconcile` 은 `CRON_SECRET` 또는 pg_cron 토큰(Vault `guest_messages_cron_token` — 라우트는 `guest_messages_cron_token_ok()` 로 맞는지만 묻는다, `src/lib/guest-messages/cron-auth.ts`) Bearer 만 받는다(2026-11-13). 둘 다 없으면 404.
- 확인: 로컬 PGlite 에 이 마이그레이션을 그대로 적용(두 번 돌려도 됨)하고 `SET ROLE` 로 50가지를 봤다(2026-11-12 검토 반영 뒤, `has_capability` 는 `202610280002` 의 실제 본문, `auth` · 멤버십 등은 흉내) —
  cs_staff 읽기 · 상태 고치기 통과 · 연결 상태 0행 · 설정 고치기 0행, owner 읽기 · 설정 고치기 통과, 다른 칸 · 조직 바꾸기 42501, 알바 0행, 알바 + 개인 부여 view 는 대화만 · 상태 고치기 0행,
  개인 부여 reply 만(view 없음) 상태 고치기 0행, cs_staff + 개인 차단 0행, 다른 조직 0행, authenticated 의 메시지 · 큐 쓰기 · 크레딧 칸 · 상태 함수 실행 42501, anon 42501,
  같은 번호 조직 안 중복 무시 · 다른 조직은 따로, 발송 큐 한 줄 = 메시지 한 줄, `uncertain` 상태, 다른 조직 대화 FK 거부, 멱등 키 고유, 대화 삭제 cascade,
  상태 함수(새 손님 말 → awaiting · 같은 말 다시 와도 직원 done 유지 · 시각 뒤로 안 감 · 더 새 말이면 다시 엶 · 답장 → done · 「나중에」 유지/해제 · 다른 조직 id 면 0행), `raw_payload` 칸 설명.
  Supabase 실제 프로젝트에서는 아직 안 돌려 봤다. 운영 미적용 — 적용은 사용자 컨펌.

## 2026-11-13 손님 메시지 2단계 — 서버 액션 권한 · 새 표 · 함수 (`202611130001_guest_messages_stage2`, 운영 적용 2026-11-13)

- 화면 쓰기는 모두 서버 액션 `src/actions/guest-messages.ts`(service_role + `organization_id` 조건). 읽기 · 번역 = `guest_messages.view`, 답장 · 내부 메모 · 처리 끝 · 나중에 · 큐 고치기/취소/다시 보내기 = `view` **와** `reply`. 관리자 웹 권한은 따로 요구하지 않는다(알바 개인 부여 — 47 §8). 다른 조직 대화 id 는 `not_found`. 읽기(목록 · 대화)는 발송 작업을 걸지 않는다(부작용 없음).
- **판매 캘린더 예약 패널 — 손님 메시지(2026-11-26):** `src/actions/reservation-messages.ts`(PC · 모바일 공용). `loadReservationMessages` = `guest_messages.view`, `sendReservationMessage` = `view` **와** `reply` 를 서버가 확인한 뒤 service_role 로 읽고 쓴다(모든 조회에 `organization_id` 조건, 다른 조직 예약은 `not_found`). 권한이 없으면 redirect 대신 `forbidden` 결과. **출입 코드 가림(2026-12-03):** 최근 메시지도 메시지함 목록과 같은 판정(`canSeeStaffCodes` — `guest_messages.manage` 또는 `property_info.edit`)이 거짓이면 우리 쪽 글(`body` · `body_translated`)의 그 건물 코드를 같은 함수(`maskHostText`, `src/lib/guest-messages/inbox-server.ts`)로 가린다 — 건물 정보를 못 읽거나, 대화의 건물이 코드 건물 목록(`buildingBaseFor`)에 없거나 그 건물 정보가 없으면 코드처럼 보이는 숫자를 모두 가림(메시지함 목록 `maskHostLines` 도 같은 함수라 같이 바뀜, 2026-12-03 점검 — 그전엔 목록에 없는 건물이면 가리지 않았다). 손님 말은 그대로(47 Q10, 시험 `reservation-messages-code-mask.test.ts`). 남은 일: 건물 찾기를 회사 DB(`property_operation_infos`) 기준으로. 대화가 없으면 첫 메시지 때 예약 · 채널에 묶인 대화를 만든다 — 멱등 키 · 글 길이 · 직접 예약 검사를 통과한 뒤에만. 발송은 메시지함과 같은 `guest_message_enqueue_reply` 함수.
- 대화의 작성자 이름은 그 조직 `memberships` 에 있는 사람만 profiles 에서 읽는다.
- 번역 캐시 `guest_message_translations` 는 없는 언어만 채운다 — 보기 권한만 가진 사람이 다른 사람이 본 번역을 바꿀 수 없다.
- `translation_usage` · `guest_message_translations`: RLS 켬 · 정책 없음 · `anon` · `authenticated` 권한 회수, `service_role` 만.
- 함수 `translation_usage_since` · `guest_message_enqueue_reply` · `guest_conversation_last_lines` · (다시 정의한) `guest_conversation_apply_messages`: `security definer` · `search_path = ''` · public/anon/authenticated 실행 권한 회수, `service_role` 만.
- 메뉴 숫자(`countAwaitingConversations`)는 RLS 서버 클라이언트로 센다 — 볼 권한이 없으면 0.
- 발송 작업 경로 `/api/guest-messages/outbox` 는 `CRON_SECRET` 또는 pg_cron 토큰(Vault `guest_messages_cron_token` — 라우트는 `guest_messages_cron_token_ok()` 로 맞는지만 묻는다, `src/lib/guest-messages/cron-auth.ts`) Bearer 만(둘 다 없으면 404).

## 2026-11-13 손님 메시지 3 · 4단계 — 정해 둔 문구 · 건물 손님용 정보 · 설정 (`202611130003_guest_messages_stage3_4`, 운영 적용 2026-11-13)

- `guest_message_saved_replies`: RLS 켬. `anon` · `authenticated` 권한을 모두 거두고 `authenticated` 에 SELECT 만. 정책은 읽기 하나 「guest saved replies: viewers can read」 — `(select is_platform_admin()) or has_capability(organization_id, (select auth.uid()), 'guest_messages.view')`. 넣기 · 고치기 · 지우기 정책 없음 — 서버(service_role)만.
- `property_operation_infos.guest_info` · `guest_info_updated_at`: 표의 기존 RLS · 권한 그대로(읽기 · 쓰기 규칙 바뀌지 않음). 화면 저장은 서버 액션 `saveBuildingGuestInfoAction`(`src/app/admin/calendar/actions.ts`, `property_info.edit`) → service_role + `organization_id` 조건 + 본 버전(`guest_info_updated_at`) 조건.
- 서버 액션 권한: 설정 저장 · 문구 만들기/고치기/지우기/순서(`src/app/admin/messages/actions.ts`) = 관리자 웹(`getAdminSessionForApi`) + `guest_messages.manage`. 「지금 확인하기」(`src/actions/guest-messages-settings.ts`) = `guest_messages.manage`(PC · 모바일 공용, 관리자 웹 권한은 안 봄). 답장 칸 넣기 목록(`src/actions/guest-messages-compose.ts`) = `view + reply`(출입 코드 묶음은 아래 별도 조건). 모두 아니면 `forbidden`(redirect 없음), 조직 id 는 세션에서만.
- 함수 `guest_message_claim_manual_check` · `guest_message_save_settings` · `guest_message_saved_replies_reorder`: public · anon · authenticated 실행 권한 회수, service_role 만(로컬 확인: authenticated 실행 42501). 순서 함수는 `organization_id` 조건이라 다른 조직 id 로 부르면 0줄.
- 답장 칸 넣기 목록의 **출입 코드**는 `guest_messages.manage` 또는 `property_info.edit` 만(확정 2026-11-12 — 47 §6-3 · Q9). 예약 패널 「출입 번호」(`src/actions/guest-messages-access-codes.ts` `getConversationAccessCodes`, PC · 모바일 공용, 2026-11-24)도 같은 조건 + `guest_messages.view` — 화면 처음 데이터엔 참/거짓만, 번호는 누를 때 이 액션으로(대화는 세션 조직 것만, 다른 조직 id = `not_found`, 아니면 `forbidden`). 이 액션의 권한 판단은 `getCurrentAppSession()`(앱 세션 + `capabilities`)이다 — `src/actions` 공용 규칙대로 `requireAdminSession()` 의 redirect 를 쓰지 않고, 관리자 웹 권한도 요구하지 않아 모바일에서 CS 를 맡은 직원(관리 · 건물 정보 고치기 권한만 받은 사람)도 통과하며, 조건이 안 맞으면 `forbidden` 을 돌려준다(화면은 「권한 없음」 안내만). 건물 손님용 정보 패널 액션(읽기 · 저장 · 충돌)은 코드 값을 돌려주지 않고 개수만.
- 확인(로컬 Postgres, 2026-11-13): owner · cs · pt 세 계정 모두 `authenticated` 로 넣기 거부(42501), 본문 없는 줄 거부(23514), pt(보기 권한 없음) 읽기 0행. 트리거: 손님 칸만 바꾸면 `updated_at` 그대로 · 직원 칸만 바꾸면 `guest_info_updated_at` 그대로. 운영 미적용.

## 2026-11-13 손님 메시지 5단계 자동 안내 — `auto_message_rules` · `auto_message_runs` (`202611130004_guest_messages_auto`, 운영 적용 2026-11-13)

- 두 표 모두 RLS 켬. `anon` · `authenticated` 권한을 거두고 `authenticated` 에 SELECT 만. 넣기 · 고치기 · 지우기 정책 없음 — 서버(service_role)만.
  - `auto_message_rules` 읽기: `(select is_platform_admin()) or has_capability(organization_id, (select auth.uid()), 'guest_messages.manage')`(규칙 글에 출입 코드 변수가 들어가므로 관리만).
  - `auto_message_runs` 읽기: `... 'guest_messages.view'`(대화 패널 「보낼 자동 안내」).
- 함수 `guest_message_enqueue_auto`: public · anon · authenticated 실행 권한 회수, service_role 만. `organization_id` 조건이라 다른 조직 id 로 부르면 넣지 않는다.
- 서버 액션(`src/app/admin/messages/auto-actions.ts`): 규칙 만들기 · 고치기 · 켜기 · 지우기 · 미리 보기 · 보낼 예정 목록 = 관리자 웹(`getAdminSessionForApi`) + `guest_messages.manage`. 예약 하나 멈추기 · 다시 보내기 = 관리자 웹 + (`manage` 또는 `view + reply`). 아니면 `forbidden`(redirect 없음). 조직은 세션에서만, 실행 줄은 `organization_id` 조건(다른 조직 → `not_found`).
- 라우트 `/api/guest-messages/auto`: 위와 같은 인가(`CRON_SECRET` 또는 pg_cron 토큰).
- 정기 실행 `202611130006`(미적용): 함수 `guest_messages_cron_token_ok(text)` · `guest_messages_cron_fire(text)` 는 `security definer` · `search_path=''` · 실행 service_role 만(anon · authenticated 회수 — 로컬에서 확인). 토큰은 SQL 안에서 난수로 만들어 Vault 에만 있다.
- 대화 · 목록의 자동 안내 출입 코드(확정 2026-11-12 — 47 Q10): `guest_messages.manage` 또는 `property_info.edit` 가 없으면 서버가 「••••」로 가려서 싣는다. 자동 안내 큐 줄 고치기 · 취소 · 다시 보내기(`src/actions/guest-messages.ts`)는 `guest_messages.manage` 만, 아니면 `forbidden`.
- 확인(로컬 Postgres, 2026-11-13): owner = 규칙 · 실행 줄 읽음, cs(보기 · 답장) = 실행 줄만(규칙 0행), pt = 둘 다 0행. 세 계정 모두 `authenticated` 로 넣기 · 고치기 · 함수 실행 거부(42501). 함수 두 번 = 큐 한 줄, 다른 조직 id = false, 고유 키 23505, 트리거별 날 수 검사 23514. 운영 미적용.

## 2026-11-13 손님 메시지 과거 가져오기 — `guest_message_backfill_state` (`202611130002_guest_messages_backfill`, 운영 적용 2026-11-13)

- RLS 켬. `anon` · `authenticated` 권한을 모두 거두고 `authenticated` 에 SELECT 만 준다. 정책은 읽기 하나:
  `(select is_platform_admin()) or has_capability(organization_id, (select auth.uid()), 'guest_messages.manage')`. 넣기 · 고치기 · 지우기 정책 · 권한 없음 — 서버(service_role)만 쓴다.
- 함수 `guest_message_backfill_claim`: `security definer` · `search_path = ''`, public · anon · authenticated 실행 권한 회수, service_role 만.
- 서버 액션 `src/actions/guest-messages-backfill.ts`(`startGuestMessageBackfill` · `getGuestMessageBackfillStatus`): `guest_messages.manage` 만, 아니면 `forbidden`(redirect 없음). 조직 id 는 세션에서만.
- 라우트 `/api/beds24/messages-backfill`: `CRON_SECRET` 또는 pg_cron Vault 토큰(Bearer, `authorizeGuestMessagesCron`, 2026-11-13), `organizationId` 필수(실수로 모든 조직을 훑지 않게). 정기 실행 없음.
- 조직 섞임 막기: 예약마다 매핑 · 기존 대화로만 조직을 정하고(**`BEDS24_DEFAULT_ORGANIZATION_ID` 기본값은 쓰지 않음**), 실행한 조직이 아니면 넣지 않는다(세기만). 로그 · `failed_booking_ids` 에는 예약 번호만(손님 이름 · 본문 없음).
- 실행 소유: claim 이 준 `run_id` 로만 상태를 쓴다(`status = 'running' and run_id = ...`) — lease 가 지난 앞 실행이 뒤 실행의 커서를 덮지 못한다.
- 라우트는 인가를 먼저 본다(인가 없이 동기화 멈춤 여부를 알려 주지 않음). `pages` 상한 20.
- 확인: 로컬 PGlite 에 `202611120002` + 이 파일을 적용(두 번 돌려도 됨)하고 `SET ROLE` 로 26가지 — service_role 잡기 · `run_id` 받기 · lease 300초 상한 · lease 중 다시 잡기 빈 결과 · lease 지난 뒤 잡기(새 `run_id`) · 앞 실행 `run_id` 쓰기 0행 · done 은 restart 만 · restart 커서 · 실패 기록 초기화,
  owner 자기 조직 줄만 읽기, cs_staff(관리 없음) 0행, 다른 조직 owner 는 자기 줄만, authenticated 의 넣기 · 고치기 · 지우기 · 함수 실행 거부, anon 읽기 · 함수 거부, status 체크. 운영 미적용.

## 2026-11-13 손님 메시지 6단계 — `guest_message_links` (`202611130005_guest_message_links`, 운영 적용 2026-11-13)

- RLS 켬. 읽기 정책 하나: `is_platform_admin()` 또는 `has_capability(organization_id, auth.uid(), 'guest_messages.view')`. 넣기 · 고치기 · 지우기 정책 없음 — `authenticated` 는 `select` 만 GRANT, 쓰기는 service_role(서버 액션 `createTaskFromGuestMessage`)만. 로컬 Postgres 확인: 대표 · CS 읽기 4줄, 알바 0줄, 셋 다 넣기 42501.
- 트리거 `guest_message_links_check`(security invoker, `search_path = ''`, 실행 권한 회수)가 대화 · 메시지 · 업무(종류마다 그 표)의 조직을 다시 본다 — 서비스 키 경로의 실수로 다른 조직 대화 · 업무에 붙지 않게(23514).
- 함수 `guest_message_set_resolved_reply` — `service_role` 만 실행(일반 사용자 42501). 링크를 넣기 전 서버가 업무가 이 사람이 10분 안에 만든 것인지 본다(`isOwnFreshTarget`, 같은 요청 id 로 남의 업무를 끌어오지 않게).
- 서버 액션 `src/actions/guest-message-tasks.ts`(PC · 모바일 공용): 모두 `guest_messages.view` 먼저, 거부는 redirect 없이 `forbidden`. 업무 종류는 **기존 권한 그대로**(`creatableKinds` — 수리 · 분실물 · 할 일 = 조직 구성원, 게스트 피드백 = `complaint.write`). 저장은 각 기능의 공용 만들기 함수(수리 · 분실물 = 그 사람의 RLS 클라이언트, 할 일 = 기존처럼 서비스 키 + 연결 id 조직 확인, 피드백 = `createComplaint` 의 `complaint.write` 확인). 대화 · 메시지 · 예약 · 링크 읽기는 모두 `organization_id` 로 거른다. 고른 메시지가 이 대화의 손님 말이 아니면 `invalid`.
- 업무 상세의 「손님 메시지에서」(`getGuestMessageLinkForTarget`)는 `guest_messages.view` 가 없으면 아무것도 돌려주지 않는다. 할 일 제목은 대화 줄에서 참여자에게만(할 일 가시 범위 — 18 「각자의 개인 공간」).

## 2026-11-13 손님 메시지 사진 사본 — 버킷 `guest-message-media` (`202611130007_guest_message_media`, **운영 적용 2026-11-13**)

기준 문서: `docs/product/47-guest-messaging.md` §5-8.

- `storage.objects` 읽기 정책 `guest message media: viewers can read`: `bucket_id = 'guest-message-media'` 이고 `is_platform_admin()` 또는 `has_capability(<경로 첫 칸 — uuid 일 때만, 아니면 null>, auth.uid(), 'guest_messages.view')`. 넣기 · 고치기 · 지우기 정책 없음 — 쓰기는 service_role(서버 복사 작업)만. 로컬 Postgres 확인: 대표 · CS = 자기 조직 경로만, 알바 · anon = 0줄, 다른 조직 · uuid 아닌 경로는 안 보임, 일반 사용자 넣기 42501.
- 화면은 이 정책을 직접 쓰지 않는다 — 대화 읽기(`loadInboxThread`, 서버 액션이 `guest_messages.view` 확인 뒤)가 service_role 로 **이 조직 폴더 경로만**(`isOrgMediaPath`, 큰 사진 · 작은 사진) 30분 서명 URL 을 만든다.
- 링크 글에 실제 호스트가 없으면 화면이 호스트를 옆에 같이 보인다(손님 · 채널 글의 피싱 링크, 47 §5-8).
- `guest_messages.media_*`(`media_claim_id` 포함) 칸은 기존 GRANT 그대로(`authenticated` 는 표 읽기만, 쓰기는 service_role). 트리거 함수 `guest_messages_mark_media` 실행 권한 회수.
- 따라잡기 라우트 `/api/guest-messages/media-backfill`: `authorizeGuestMessagesCron`(CRON_SECRET 또는 pg_cron Vault 토큰, 둘 다 없으면 404 · 틀리면 403), `organizationId` 필수. 받아 오기는 `a0.muscache.com` 사진 경로만(SSRF 허용 목록 · 넘김 거절 · 15초 · 10MB · 이미지 mime).

## 2026-11-13 SECURITY DEFINER 함수 익명 실행 권한 회수 (`202611130100_security_function_grants`, **운영 적용 전**)

Supabase advisor `anon_security_definer_function_executable` 정리. 운영 `pg_policies` 확인 기준.

- 회수(public · anon, authenticated · service_role 유지): `can_manage_transport` · `has_permission_override` · `is_leave_approver` — PUBLIC/anon 정책에서 안 쓰임.
  (`has_permission_override` 는 202609040002 때 properties/rooms 정책 때문에 회수 대신 가드로 막았으나 지금은 PUBLIC 정책에서 안 쓰여 회수.)
- 트리거 함수 `ops_stats_mark_property` · `_reservation` · `_room`: public · anon · authenticated 모두 회수(트리거는 발동 때 EXECUTE 검사 안 함).
- `default_team_kind_for_role(text)`: `search_path = ''` 고정.
- **일부러 남긴 9개**(anon EXECUTE 유지): `can_manage_attendance_payroll` · `can_view_payroll` · `can_view_staff_suggestion` ·
  `current_user_active_organization_ids` · `has_active_membership` · `has_org_role` · `is_platform_admin` · `is_project_participant` · `is_task_participant`.
  역할 미지정(PUBLIC) 정책에서 쓰이며, 익명은 `auth.uid()` 가 null 이라 false/빈 값뿐이라 피해가 없다. 회수하면 anon 이 그 표를 읽을 때 42501 로 깨진다.

## 2026-11-13 손님 메시지 실시간 — publication (`202611130008_guest_messages_realtime`, **운영 적용 2026-11-14**)

기준 문서: `docs/product/47-guest-messaging.md` §5-9.

- `guest_conversations` · `guest_messages` · `guest_message_outbox` · `auto_message_runs` 를 `supabase_realtime` publication 에 넣는다(멱등, 발행이 없으면 건너뜀). 정책은 새로 만들지 않았다 — Realtime 이 구독자마다 **기존 select 정책**으로 거른다. 네 표 모두 `is_platform_admin()` 또는 `has_capability(organization_id, auth.uid(), 'guest_messages.view')`(authenticated, select 만 GRANT). 로컬 Postgres 확인(2026-11-13): 대표 · CS = 그 조직 줄 전부, 알바(view 없음) = 네 표 모두 0줄.
- 넣지 않은 것: `guest_message_translations`(authenticated 정책 없음 — 서버만 읽음) · `guest_message_links` · `auto_message_rules` · 설정 · 과거 가져오기 상태(화면이 실시간으로 볼 필요 없음).
- **2026-11-16 `202611160001` 이 이 네 표를 publication 에서 다시 뺐다(아래 절) — 이 절은 기록용.**
- **신호에 행 전체가 실린다(알고 둔 노출 — 2026-11-16 `202611160001` 로 고침, 아래 절).** Realtime `postgres_changes` 의 `payload.new` 에는 그 행의 **모든 칸**이 온다 — `guest_messages.body` · `attachments`, `guest_message_outbox.body`(자동 안내의 **채워진 출입 코드** 포함), `guest_conversations.guest_name` 등. 받는 사람은 그 행의 select RLS 를 통과한 사람(그 조직 `guest_messages.view`)뿐이고, 그 사람은 지금도 같은 칸을 REST select 로 읽을 수 있다(authenticated 에 표 select GRANT) — **새 권한이 아니라 기존 노출과 같은 범위**다. 다만 47 Q10(출입 코드 가리기, `guest_messages.manage` · `property_info.edit` 없는 사람)은 **서버 액션에서만** 가리므로, 브라우저 개발자 도구로 웹소켓을 보면 가려지기 전 글이 보인다(REST select 도 마찬가지).
  - 코드 쪽: `useLiveChannel` 이 `payload.new` 를 받자마자 `pickLiveIds()`(`id` · `conversation_id` · `provider_booking_id` · `organization_id` 만)로 줄이고 나머지는 버린다 — 상태 · 그리기 · 저장에 행 내용이 들어가지 않는다(시험 `guest-messages-live.test.ts`).
  - 줄이는 방법 두 가지 — 2026-11-16 ② 로 정함(사용자 승인 B, 아래 절): ① publication **칸 목록**(`alter publication … add table t (id, organization_id, conversation_id, …)`, PG15+) — Supabase Realtime 이 칸 목록 publication 을 지원하는지 · RLS 판정에 필요한 칸이 빠져도 되는지 **먼저 확인**해야 한다. ② DB 트리거가 id 만 **broadcast**(`realtime.send`, private 채널)하고 `realtime.messages` 에 RLS 를 걸기 — 행 내용이 아예 소켓에 오르지 않는다. 함께 authenticated 의 표 select GRANT 를 칸 단위로 줄이는 것도 검토 대상(REST 노출).
- 화면은 신호의 **id 만** 쓰고 그 항목을 서버 액션으로 다시 읽는다: `getGuestConversationRows`(`guest_messages.view`, 조직은 세션 — 다른 조직 id 는 `missing`) · `getGuestConversation` · `getAutoRunsByIdsAction` · `listAutoRuleSummariesAction`(관리자 웹 + `guest_messages.manage`). 모두 거부는 `forbidden` 결과(redirect 없음).

## 2026-11-16 손님 메시지 실시간 — private broadcast (`202611160001_guest_messages_realtime_private`, **운영 적용 확인 2026-11-17**)

기준 문서: `docs/product/47-guest-messaging.md` §5-9. 위 절의 「행 전체가 실린다」를 없앤다.

- **publication 에서 빼기**: 네 표(`guest_conversations` · `guest_messages` · `guest_message_outbox` · `auto_message_runs`)를 `supabase_realtime` 에서 뺀다(멱등, 발행이 없으면 건너뜀). `postgres_changes` 로는 더 이상 아무것도 안 나간다. publication 칸 목록은 Supabase Realtime 이 지킨다고 믿기 어려워 쓰지 않았다.
- **트리거** `public.guest_messages_live_signal()`(SECURITY DEFINER, `search_path = ''`, public · anon · authenticated EXECUTE 회수 — 트리거는 발동 때 EXECUTE 를 보지 않는다): 네 표마다 `<표>_live_insert`(AFTER INSERT) · `<표>_live_update`(AFTER UPDATE, `when ((to_jsonb(old) - 'updated_at') is distinct from (to_jsonb(new) - 'updated_at'))` — `set_updated_at()` 이 매번 바꾸는 `updated_at` 만 빼고 비교하므로 같은 값 다시 쓰기는 신호 없음. 칸 읽기 · 신호 만들기 · 보내기 모두 예외 처리 안). `realtime.send(payload, 'change', 'guest-messages:' || organization_id, private => true)`. payload = `table` · `eventType` · `id` · `organization_id` + 그 표에 있으면 `conversation_id` · `provider_booking_id`(문자열, null 은 뺌) — 본문 · 이름 · 첨부 · 오류 글은 싣지 않는다. SECURITY DEFINER 인 까닭: 대화 상태를 바꾸는 직원(authenticated)에게 `realtime.messages` INSERT 정책이 없다. `realtime.send` 가 없으면(로컬 시험 DB) 아무것도 안 하고, 실패하면 경고만 — 원래 쓰기를 막지 않는다.
- **받기 정책** `guest_messages_live_viewers_receive` on `realtime.messages`(for select to authenticated): `extension = 'broadcast'` 이고 토픽이 `guest-messages:%` 이며 `is_platform_admin()` 이거나, 내 active 멤버십 중 `'guest-messages:' || organization_id = realtime.topic()` 인 조직에서 `has_capability(…, 'guest_messages.view')`. 네 표의 select 정책과 같은 판정이다. 토픽을 uuid 로 캐스팅하지 않는다(beds24-live 와 같은 이유). 보내기(INSERT) 정책은 없다 — 브라우저는 이 토픽에 보낼 수 없다. 다른 토픽(`beds24-live:%`)의 정책과 겹치지 않는다(정책은 OR 이고 각자 자기 접두만 연다).
- 로컬 Postgres 확인(2026-11-16, 운영과 분리된 임시 DB · 전체 마이그레이션 + realtime 흉내): 그 조직 CS = 구독 허가 · 같은 조직 알바(view 없음) = 거절 · 다른 조직 CS = 거절 · 플랫폼 개발자 = 허가 · presence = 거절 · uuid 아닌 토픽 = 에러 없이 거절 · beds24-live 정책 그대로 · authenticated 직접 INSERT = RLS 거부 · payload 에 본문 · 이름 · 코드 없음 · `realtime.send` 가 실패 · 예외 · 없음이어도 INSERT/UPDATE 성공 · authenticated 상태 변경에도 신호 1건 · 같은 값 UPDATE(`updated_at` 만 바뀜, 대화 · 메시지 · 자동 안내 줄) 는 신호 0건 · 진짜 바뀐 UPDATE 는 1건. **실제 Realtime 서버로 받기는 아직 확인 못 함**(로컬에 Realtime 없음).
- 배포 순서: 이 마이그레이션 먼저 → 바로 앱 배포. 앱을 먼저 내면 private 구독이 거절되고(정책 없음) 옛 누수도 남는다. Realtime 「Allow public access」 설정은 바꾸지 않는다(private 채널은 그 설정과 상관없이 RLS 를 본다).
- **알고 둔 한계**:
  - RLS 는 **구독할 때와 토큰이 새로 고쳐질 때만** 본다. `guest_messages.view` 를 잃은 사람은 다시 붙거나 토큰이 바뀔 때까지(최대 약 1시간) id 만 든 신호를 계속 받는다 — 내용은 서버 액션이 권한을 다시 보므로 새지 않는다.
  - 프로젝트 Realtime 「Allow public access」 가 켜져 있으면, anon 키와 조직 uuid 를 아는 사람이 같은 이름의 **public** 채널에 가짜 신호를 보낼 수 있다(그 신호가 우리 구독까지 오는지는 운영에서 확인 못 함). 와도 받는 쪽이 하는 일은 권한 검사하는 다시 읽기뿐이라 데이터는 안 샌다 — beds24-live 와 같다. 끌지는 사용자 결정 대기.
  - 대화 화면도 이제 조직 전체 UPDATE 신호를 받아 브라우저에서 거른다 — 예전(서버 필터)보다 받는 신호가 많다(id 만이라 작다).
- **남은 노출**: authenticated 의 네 표 select GRANT 는 그대로다 — `guest_messages.view` 가진 사람은 REST select 로 가려지기 전 큐 글(채워진 출입 코드)을 읽을 수 있다. 칸 단위 GRANT 줄이기는 따로 결정.

## 2026-11-17 손님 메시지 검색 (`202611180001_guest_message_search`, **운영 적용 전**)

- 함수 `guest_conversation_search`: **security invoker** · `search_path = ''`. 실행 권한은 **`service_role` 만** — public · anon · authenticated 모두 회수(브라우저에서 직접 RPC 로 불러 코드 가림을 건너뛸 수 없게). 조직 id 는 언제나 인자로 받아 조건에 건다.
- 화면은 서버 액션 `searchGuestConversations`(`src/actions/guest-messages.ts`, `guest_messages.view`, 못 하면 `forbidden` 결과)이 service_role + **세션 조직** 으로 부른다 — 클라이언트가 조직 id 를 넘기지 않는다.
- 출입 코드 가림(47 §5-6 · §5-10): 코드를 볼 수 없는 사람(`guest_messages.manage` · `property_info.edit` 없음)이면 서버가 그 조직 모든 건물 코드 정규식(`p_code_mask`)을 넘겨 메시지 내용(손님 말 · 우리 답장 모두)을 가린 글에서만 맞춘다 — 코드 숫자로 찾아 코드를 알아낼 수 없다. 미리보기 글도 방향과 상관없이 서버에서 가려 보낸다. 대화 화면의 손님 말은 그대로다.
- 로컬 확인(2026-11-17, gm-stack 게이트웨이): service_role 이름 · 채널 번호 · Beds24 번호 · 전화 · 이메일 · 건물(ja/en → ko) · 내용 맞음, 코드 가림 정규식 · 숫자 묶음 가림이면 코드 숫자 0행 · 다른 말은 그대로 맞음, 다른 조직 id 로 그 조직 말 0행 · 손님 말 속 코드도 가림이면 0행 · authenticated(owner · `guest_messages.view` 없는 사람) 403(42501) · anon 401(42501).

## 2026-11-18 손님 메시지 AI 답장 도우미 (`202611180002_guest_reply_assist`, 운영 미적용)

- `guest_reply_pairs` · `guest_saved_reply_embeddings` · `guest_reply_assist_events`: RLS 켬 · **정책 없음** · public · anon · authenticated 권한 회수, `service_role` 만 SELECT/INSERT/UPDATE/DELETE. 브라우저는 직접 못 읽는다.
- 함수 `guest_reply_similar` · `guest_reply_assist_cost_since` · `guest_reply_assist_reserve`(한도 잡기 — 잠금 안에서 합 확인 + `pending` 줄): security invoker, 실행 권한 public · anon · authenticated 회수, `service_role` 만. `guest_reply_similar` 는 조직 id 를 인자로 받아 걸고(다른 조직 id 면 0줄), 앱은 늘 세션 조직을 넘긴다.
- 서버 액션 `src/actions/guest-messages-assist.ts`: `guest_messages.view` **와** `guest_messages.reply`(답장 쓸 수 있는 사람만). 거부는 redirect 없이 `forbidden`(개요는 `unavailable`). 초안에 출입 코드를 채우는 것은 `guest_messages.manage` 또는 `property_info.edit`(답장 칸 넣기 목록과 같은 기준) — 그 밖에는 자리 표시만. 답장을 받지 않는 채널(`replyBlockReason`)의 대화는 Voyage · Claude 를 부르기 전에 초안 `forbidden` · 개요 `unavailable`. 「틀렸어요」 · 「버림」은 이 조직의 초안 기록이 있어야(다른 조직 `draft_id` 는 `not_found`).
- `sendGuestReply`: 채우지 않은 자리 표시(세 언어 + 날것 토큰)가 원문 · 보낼 글에 남아 있으면 `assistDraftId` 유무와 관계없이 `assist_placeholder`. `assistDraftId` 가 있으면 그 초안 기록은 세션 조직으로만 찾는다.
- 확인(로컬 Postgres 17, 2026-11-18 — 로컬에 pgvector 가 없어 `vector` 를 `float8[]` + `<=>` 대역으로 바꿔 한 트랜잭션 안에서 적용 뒤 되돌림): 두 번 적용(멱등) · RLS 3표 · service_role 쓰기 · 같은 건물 보정 · 다른 조직 id 0줄 · 처음/끝 기록 중복 23505 · 잘못된 이유 23514 · 비용 합, authenticated · anon 의 세 표 읽기 · 두 함수 실행 모두 42501. 다시 확인(같은 날, 로컬에 pgvector 0.8.1 설치 뒤 **진짜 `vector` · HNSW** 로, 한 트랜잭션 안 적용 뒤 되돌림): 위 항목 전부 + `guest_reply_assist_reserve` 한도 안 `true`(pending 줄) · 넘으면 `false` · pending → failed 정산 · authenticated · anon 실행 42501, `guest_reply_similar` 정확 계산 길 · 색인 길(`iterative_scan = relaxed_order`) 둘 다 실행.

## 2026-11-18 과거 답장 후보 (`202611180005_guest_reply_candidates`, 운영 미적용)

- `guest_reply_candidate_runs` · `guest_reply_candidates`: RLS 켬 · **정책 없음** · public · anon · authenticated 권한 회수, `service_role` 만 SELECT/INSERT/UPDATE/DELETE.
- 함수 6개(`guest_reply_candidate_run_start` · `guest_reply_cluster_stats` · `guest_reply_cluster_recent` · `guest_reply_assist_cost_since` · `guest_reply_assist_reserve` 포함): 실행 public · anon · authenticated 회수, service_role 만. 조직 id 는 언제나 인자 + 서버 세션에서.
- 서버 액션 `src/actions/guest-message-candidates.ts`: 모두 `guest_messages.view` 필요. 문구 후보(보기 · 추가 · 빼기 · 되돌리기)와 「다시 찾기」는 `guest_messages.manage`(정해 둔 문구 관리와 같은 기준), 건물 안내 후보는 `property_info.edit`(`saveBuildingGuestInfoAction` 과 같은 기준). 둘 다 없으면 `forbidden`(redirect 없음). 다른 조직 후보 id 는 `not_found`.
- 확인(로컬 작업 트리 전용 스택, 2026-11-18): authenticated · anon 두 표 모두 permission denied · 함수 실행 service_role 만 · `run_start` started → busy.

## 2026-11-18 `beds24_credit_usage` · `beds24_credit_usage_windows`

마이그레이션 `202611180003_beds24_credit_usage.sql` (**운영 적용 2026-11-18**) · `202611180004_beds24_credit_usage_fixes.sql`(**운영 적용 2026-11-18**).

- RLS 켬. 읽기 정책 하나(`to authenticated`): `organization_id = any((select capability_organization_ids('ops_admin.access'))::uuid[])`
  **and** `organization_id = any((select capability_organization_ids('admin_web.access'))::uuid[])` — 202609300007 과 같은 InitPlan 방식.
  서버 판정 `canViewBeds24Credit`(`ops_admin.access` + `admin_web.access`)과 같다. 0003 은 `ops_admin.access` 만 봐서 서버보다 넓었다 → 0004 에서 drop + create 로 맞춤
  (0004 적용 전 운영은 아직 0003 조건).
  `organization_id` 가 null 인 줄(계정 전체 작업)은 이 정책으로 안 보인다.
- 쓰기 정책 없음 — 쓰기는 service role(기록 함수 `credit-ledger.ts`)만. GRANT: public · anon · authenticated 모두 회수 → authenticated 에 select 만, service_role all.
- 함수 `beds24_credit_usage_windows`: security invoker, 실행 권한 **service_role 만**(public · anon · authenticated 회수). 조직 id 는 항상 인자로 받아 조건에 건다. 결과 순서는 묶음 키 전부(전체 순서, 0004) — 앱이 `.range()` 로 나눠 읽어도 겹치거나 빠지지 않는다.
- 함수 `beds24_record_account_credit`: security invoker, 실행 권한 **service_role 만**. 계정 전체 줄 하나(`account_credit`)만 쓴다 — 조직 데이터 없음. 덮을지 말지는 함수 안 판정표(01 「크레딧 사용 기록」)가 정한다.
- 읽기 액션 · PC 상단 게이지는 같은 판정 `canViewBeds24Credit`(조직 있음 · `ops_admin.access` · `admin_web.access`). 플랫폼 계정은 `forbidden`.
- 화면은 서버 액션 `loadBeds24CreditSummary` · `loadBeds24CreditDetail`(`src/actions/beds24-credit.ts`, `ops_admin.access`, 못 하면 `forbidden` 결과)이
  service_role + **세션 조직**으로 읽는다 — 「이 조직 줄 + 조직 없는 줄」만. 다른 조직 사용량은 줄로는 안 보이고 「Foldy 밖」 합으로만 보인다.

## 2026-11-26 서버 코드 보안 점검 묶음 (마이그레이션 없음)

- **급여 계좌 확인**: 본인 계좌(`isSelf`)는 대표 · 전무 · 개발자(`isOrgTopAdminOrPlatform`)만 확인한다 **(0-J J3c: 그 회사 어드민 단계 `isOrgAdminTier`)**. 남의 계좌는 그대로 `payroll.manage`. 판정 `canConfirmBank`(`src/lib/payroll-bank.ts`) 한 곳을 서버 액션과 화면(`canConfirm`)이 같이 쓴다.
- **재류카드 확인 · 다시 요청 · 대신 올리기**: `staff_documents.view` + 사용자 관리 한 판정 `canReviewStaffDocuments`.
- **`/api/tasks/reminders`**: `?secret=` 쿼리 인증 제거 — `Authorization: Bearer` 만. (호출하는 곳은 vercel.json 크론뿐이라 영향 없음.)
- **`canHandleMaintenance`**: `"use server"` 파일에서 `src/lib/maintenance-access.ts` 로 이동(내보낸 함수는 누구나 부르는 액션이 된다).
- **게시판 태그**: 서버가 정리 — 개수 10 · 길이 30(`normalizeBoardTags`, `src/lib/board.ts`).
- **ops 내보내기 3곳**(가동률 · 매출 · 두 기간 비교): 줄 20000 · 칸 60 상한(`src/lib/admin-export-limits.ts`), 넘으면 `error`. 손님 메시지 `propertyName` 200자 상한.
- **`/api/recruit/sync`** 최신분 스로틀: 조건부 update 로 `last_run_at` 을 먼저 잡은 요청만 실행(동시 요청 중 하나).
- **초대 코드 시도 제한**: 사용자당 10분 10번 + IP 당 10분 30번(미리보기 + 가입 합산) + 6자 미만 즉시 invalid(`src/lib/invite-attempt-limiter.ts`). 2026-12-02 부터 DB(`take_rate_limit`, `202612020005`)로 센다 — 인스턴스를 넘어 맞는다. 아래 「로그인 계정 잠금 · 보안 문자 · 공개 입구 IP 제한(2026-12-02)」.

## 청소 시각 서버 고정 · organization_id 잠금(2026-11-26) (`202611260003_cleaning_timing_guard_and_org_id_locks`, **운영 적용 완료 2026-11-26** — 트리거 8개 확인)

보안 점검 1 · 13. RLS 정책 · GRANT 는 바꾸지 않았다(트리거만). 테스트: `src/lib/__tests__/cleaning-timing-org-guard.test.ts`
(파일 정적 확인 + `FOLDY_PGLITE_DIR` 있을 때 PGlite 로 authenticated · service_role 실제 쓰기).

- **빈틈**: `cleaning_sessions` 의 작업자 insert/update 정책은 담당자 · 상태 · 칸이 비었는지/찼는지만 본다. 그래서 `cleaning.work` 작업자가
  PostgREST 로 바로 `started_at` 을 앞당기거나 끝낼 때 `duration_seconds` 를 부풀릴 수 있었다(청소 기록 · 사람별 달력 · 급여 내보내기 근거).
- **정상 흐름이 쓰는 길**(`src/lib/cleaning-session-ops.ts`): 시작 · 끝내기 · 지난 기록 닫기 · 본인 취소는 **사용자 클라이언트**(RLS),
  2분 되돌리기 · 개발자의 남의 청소 취소 · 관리자 강제 완료 · 완료 취소 · 처리 끝은 **service-role**. 사용자 클라이언트가 이 칸을 쓰므로
  막지 않고 **서버(트리거)가 값을 정한다**: 트리거 `cleaning_sessions_timing_guard`(BEFORE INSERT · UPDATE, `enforce_cleaning_session_timing()`,
  SECURITY INVOKER · `search_path = ''` · public/anon/authenticated 실행 권한 회수).
  - 허용 목록은 `202611250003` 와 같다 — `current_user` 가 `service_role` · `postgres` · `supabase_admin` 이면 통과(관리자 경로 그대로).
  - 그 밖 역할 insert: `started_at := now()`(보낸 값 무시 — 앱은 원래 안 보냄), 끝 시각 · 소요가 있으면 42501.
  - 그 밖 역할 진행 중 → 완료/취소: 보낸 끝 시각 · 소요를 버리고 `sessionCloseFields` 와 같은 규칙으로 다시 계산(도쿄 날짜 기준,
    지난 날 = 0초). 앱 `completeSessionCore` 는 화면 소요를 저장된 값으로 돌려받는다.
  - 그 밖 update 로 `started_at` · `completed_at` · `duration_seconds` 변경 → 42501.
  - 그 밖 역할 update 로 기록 주인 · 날짜 · 방 · 종류(`staff_user_id` · `cleaning_date` · `room_label` · `room_key` · `task_label` ·
    `closed_without_cleaning`) 변경 → 42501(독립 감사 2026-11-26). 정상 흐름(끝내기 · 닫기 · 취소)은 이 칸을 보내지 않는다.
  - 이 표에 쓰는 SECURITY DEFINER 함수를 만들면 이 트리거도 다시 볼 것(함수 안에선 current_user 가 주인이라 통과).
- **organization_id 잠금**: `forbid_organization_id_change()`(202610280002, 다시 만들지 않음)를 `before update of organization_id` 로
  `announcements` · `cleaning_sessions` · `tasks` · `guest_conversations` · `guest_message_channel_state` · `property_operation_infos` ·
  `reservation_internal_notes` 에 붙였다(트리거 이름 `<표>_forbid_org_change`, 모든 역할 · 42501). 7개 모두 `organization_id` 칸이 있고
  (`guest_message_channel_state` 는 기본 키) 전에 붙은 잠금은 없었다.
- **배포 순서**: 마이그레이션 먼저 적용해도 지금 코드와 맞는다(앱은 시작 시각을 안 보내고, 끝 값은 트리거가 덮음). 코드만 먼저 나가도 문제없다.

## 로그인 · 메일 보내기 시도 제한(2026-11-26) (`202611260005_auth_attempt_limits`, **운영 적용 완료 2026-11-26**)

- **빈틈**: `src/app/auth/actions.ts` 는 서버에서 Supabase Auth 를 부른다. Supabase 의 IP 별 제한은 Vercel 서버 IP 를 보므로, 손님마다 막히지
  않거나(무작위 대입 · 아무 주소로 가입 · 재설정 · 다시 보내기 메일 폭탄 → 프로젝트 메일 한도 소진) 한 사람이 모든 직원 로그인을 429 로 막을 수 있었다.
- **앱 제한**: 네 액션이 Supabase 를 부르기 전에 `takeAuthAttempt()`(`src/lib/auth-attempt-limit.ts`)를 거친다. 한도면 `error=too_many_attempts`
  (ko · ja · en `auth.errors.too_many_attempts`)로 같은 화면에 돌려보낸다.
  - 로그인: 이메일당 15분 10번 · IP 당 15분 30번. 가입 · 확인 메일 다시 보내기 · 비밀번호 재설정: 동작마다 이메일당 1시간 3번 · IP 당 1시간 10번.
  - IP = `x-forwarded-for` 첫 값(Vercel 이 넣음) → `x-real-ip`. 없으면 IP 한도는 건너뛴다(모두를 한 통에 몰지 않도록).
  - **fail open**: 함수 오류 · 네트워크 오류면 `console.error("[auth-attempt-limit]")` 만 남기고 진행 — 제한기 장애로 로그인이 막히지 않는다.
  - 가입 여부를 드러내지 않음: 한도 판정은 계정이 있든 없든 같다. 재설정 · 다시 보내기는 한도 안에선 늘 같은 「보냈어요」 화면 그대로.
- **표 · 함수 권한**: `public.auth_attempts` RLS 켬 · 정책 없음 · public/anon/authenticated 전부 회수 · service_role 만. 함수
  `public.take_auth_attempt(...)` 는 SECURITY INVOKER · `search_path = ''` · service_role 만 실행(같은 키는 advisory lock 으로 줄 세움).
- **Supabase 쪽 IP 전달(`Sb-Forwarded-For`)은 아직 안 씀**: Supabase 문서상 비밀 키(`sb_secret_…`)로 부르고 대시보드에서
  「IP Address Forwarding」을 켜야 한다. 쿠키 세션 클라이언트는 공개 키라 맞지 않고, 비밀 키를 세션 클라이언트에 넣으면 실수 한 번에
  RLS 를 건너뛰는 위험이 커서 결정 대기. 앱 제한이 먼저 막는다.
- **알려진 남은 점**: 가입의 `email_already_exists` · `resume_existing_account` 는 「이미 가입된 이메일」을 알려 주므로 가입 여부 확인에 쓸 수 있다
  (제품 결정으로 유지 — 이제 이메일당 1시간 3번 · IP 당 10번으로 묶임). 이메일 한도는 남의 이메일로도 채울 수 있어 특정 직원을 15분 · 1시간
  막을 수 있다(무작위 대입 차단과 맞바꾼 것).
- **알려진 남은 점 2**: 공개 anon 키로 Supabase Auth 엔드포인트를 바로 부르면 이 앱 제한을 건너뛴다 — 그쪽은 Supabase 자체 IP 별 제한만 걸리고
  이메일별 제한은 없다.
- **알려진 남은 점 3**: `x-forwarded-for` 첫 값을 믿는 건 Vercel 이 그 헤더를 덮어쓰기 때문이다. 앞에 Cloudflare 같은 프록시를 두게 되면
  (예: 도메인 이전 때) `clientIpFromHeaders`(2026-12-02 부터 `src/lib/client-ip.ts`)를 다시 볼 것.
- 테스트: `src/lib/__tests__/auth-attempt-limit.test.ts` · `auth-actions-attempt-limit.test.ts`.

## 로그인 계정 잠금 · 보안 문자 · 공개 입구 IP 제한(2026-12-02) (`202612020005_auth_attempts_lockout`, 운영 적용 2026-12-02 · Custom Access Token 훅 대시보드에서 켬 2026-12-02)

위 2026-11-26 제한을 넓혔다. 판정 · 기록은 DB 함수가 한 거래 안에서(같은 키는 advisory lock), 앱은 `src/lib/auth-attempt-limit.ts` 하나로만 부른다.

- **직원 앱 Google 로그인(2026-12-24, `202702090201_app_google_login_limit`)** — 종류 `app_google_login`, **IP 당 10분 30번**(비밀번호 로그인의 IP 한도와 같음 · 성공도 셈 · 계정 키 없음). `POST /api/app/v1/auth/google` 이 인증 서버를 부르기 **전에** `take_rate_limit` 으로 센다. 권한은 그대로(`take_rate_limit` 은 service_role 만). 아래 「앱 Bearer API」.

- **로그인(계정 = 이메일 기준)** — `signInWithEmailPassword`(`src/app/auth/actions.ts`)가 Supabase 를 부르기 **전에** `auth_login_begin` 으로 판정:
  1. 잠긴 계정 → **맞는 비밀번호라도** Supabase 를 부르지 않고 `/auth/login?view=locked`. 시간이 지나도 저절로 안 풀린다.
  2. 같은 IP 가 10분 안 30번(계정 상관없이) → `error=login_ip_limited&retry=분`.
  3. 1시간 안 3번 틀림 → 보안 문자(Cloudflare Turnstile) 필요. 토큰은 **우리 서버가** siteverify 로 확인(`src/lib/turnstile.ts`, 5초 넘으면 실패). 없으면
     `captcha_required`, 틀리면 `captcha_failed` + `captcha=1` 로 같은 화면.
  4. 통과면 먼저 「실패」로 적고 Supabase 를 부른다 → 성공이면 `success`(실패 세기 처음부터), `invalid_credentials` 만 `failure`, 그 밖 오류는
     `void`(지움 — 비밀번호를 확인 못 했으니 세지 않음). 24시간 안 실패가 10번에 닿으면 그때 잠근다. 성공 반영이 실패하면 한 번 더 부른다.
  5. 성공이어도 begin 과 finish 사이에 다른 요청이 잠갔으면 `auth_login_finish` 가 `locked = true`(그 줄은 지움) → 방금 열린 **이 기기 세션만**
     `signOut({ scope: "local" })` 하고 잠김 화면으로(주인의 다른 기기 세션은 건드리지 않음).
  - 잠금이 새로 생기면 **계정 주인에게 비밀번호 재설정 메일**을 보낸다 — **같은 이메일에 하루 한 번**(`take_rate_limit('lock_notice')`, 풀고 다시 잠겨도).
    메일 문구는 Supabase 재설정 템플릿 그대로(「잠겼다」는 말은 없음).
  - **모든 재설정 메일**(잠금 안내 · 「비밀번호를 잊었어요」 `requestPasswordReset`)은 서비스 클라이언트 `resetPasswordForEmail`(implicit 흐름 — 요청한
    브라우저에 묶이지 않음)로 보낸다. 링크는 `/auth/callback?flow=recovery&next=…&lang=…` → 콜백이 코드 없이 `flow=recovery` 면 바로
    `/auth/login?view=email&mode=new_password` 로 보내고(조각 `#access_token…&type=recovery` 는 리디렉트를 따라간다), 로그인 화면의 `RecoveryHashBridge`
    (`src/app/auth/login/recovery-hash-bridge.tsx`)가 세션으로 바꾼다. 다리는 **새 비밀번호 화면에서만** 움직이고(다른 주소에 조각을 붙여 남의 세션을 심는
    login CSRF 방지), **이 브라우저에 다른 사람 세션이 열려 있으면 덮어쓰지 않는다**(`error=recovery_other_session`). 새 비밀번호 화면은 바꿀 계정의
    가린 이메일(`k***@example.com`)을 보여 준다. 한도는 그대로(이메일 1시간 3번 · IP 1시간 10번).
  - **풀기**: ① 메일 링크로 연 세션에서 새 비밀번호 정하기 — `updatePassword` 가 접근 토큰 `amr` 에 **1시간 안의** `recovery` 또는 `otp`
    (`{method, timestamp}`, 시각이 없으면 아니라고 봄)가 있을 때만 `unlockAccount(method: password_reset)`. 그냥 로그인한 세션(잠기기 전에 열려 있던 것 포함) ·
    오래된 메일 링크 세션은 비밀번호만 바뀌고 잠금은 그대로. 새 비밀번호를 정하면 **이 기기 세션을 닫고**(`signOut({ scope: "local" })`) 로그인 화면
    (`sent=password_updated` — 「새 비밀번호로 로그인해 주세요」, `next` · `lang` 유지)으로 보낸다 — 남의 재설정 링크로 심어진 세션(login CSRF)을 비밀번호
    화면 너머로 쓸 수 없다.
    ② 사용자 관리 권한이 있는 관리자가 「잠금 풀기」(`unlockMemberLogin`, `src/actions/users.ts` — `resolveActor` · `actorCanManageUsersInOrg` ·
    `guardProtectedTarget` 로 **같은 조직** 멤버만, 대상은 **활성 · 정지** 멤버만(제외면 `invalid_member`). 잠금은 계정 하나라 다른 조직에도 걸리므로
    **다른 조직에도 속한 사람은 이 조직 대표급(owner · 전무) 또는 플랫폼 관리자만** — 아니면 `protected_member`. 감사 기록 `member.login_unlock`).
    풀린 시각 뒤의 실패만 다시 센다.
  - 잠김 표시: PC 사용자 관리 목록 · 패널, 모바일 직원 목록 · 상세에 「로그인 잠김」(`findLockedEmails` — 해시 50개씩 나눠 묻는다(GET 주소 길이),
    읽기 실패면 표시 없음).
  - 없는 주소도 똑같이 세고 잠근다(가입 여부를 드러내지 않음). 메일은 Supabase 가 없는 주소엔 보내지 않는다.
- **그 밖 한도(`take_rate_limit`, 막힌 시도는 남기지 않음)**:
  - 가입: 이메일 1시간 3번 · IP 1시간 5번. 확인 메일 다시 보내기 · 비밀번호 재설정: 이메일 1시간 3번 · IP 1시간 10번 → `too_many_attempts&retry=분`.
    재설정은 한도 안이면 Supabase 오류가 나도 화면은 「보냈어요」(Supabase 자체 한도만 `rate_limit`).
  - 초대 코드: 사용자 10분 10번 · IP 10분 30번(예전 인스턴스 메모리 → DB).
  - `POST /api/recruit/applications`: **시크릿을 먼저 본다** — 맞으면 절대 막지 않는다(정상 전송 · 백필). 틀리면 그 IP 의 「틀림」을 한 번에 세고 판정
    (`record:true`, 보기만 하는 단계 없음) → 1시간 10번을 넘으면 429 + `Retry-After`, 그 안이면 403. **이 한도는 틀린 요청의 소음 · 로그를
    줄이는 것뿐이다** — IP 는 바꿔 가며 보낼 수 있으므로 맞혀 보기를 실제로 막는 건 시크릿 길이다. 맞는 시크릿은 IP 가 한도를 넘어도 받는다(가짜 IP 로
    진짜 보내는 쪽을 막지 못하게). 그래서 운영 `RECRUIT_WEBHOOK_SECRET` 은 **32바이트 이상 무작위 값**이어야 한다(`07-environment-setup.md`).
  - `POST /api/client-errors`: IP 당 10분 60번 → 429 + `Retry-After`.
- **IP**: `src/lib/client-ip.ts` — Vercel 위(`VERCEL=1`)에선 `x-vercel-forwarded-for` → `x-forwarded-for` 첫 값 → `x-real-ip`. 없으면 IP 한도는 건너뛴다.
  Vercel 밖(로컬 · 앞에 다른 프록시)에서는 손님이 헤더를 마음대로 넣을 수 있다 — 프록시를 더 두면 다시 볼 것.
- **원문 없음**: 이메일 · IP · 사용자 id 는 HMAC-SHA256(키 = `SUPABASE_SERVICE_ROLE_KEY` 에서 고정 이름표 `foldy/auth-attempt-key/v1` 로 파생) 64자만 DB 로.
  키를 바꾸면(서비스 키 교체) 지난 기록 · 잠금이 새 해시와 안 맞는다 — 잠금이 사실상 풀린다.
- **정리 크론**: `auth-attempts-cleanup`(매시, 하루 지난 `auth_attempts`) · `auth-account-locks-cleanup`(매일 03:41 UTC, 풀린 지 이틀 지난 잠금 —
  풀리지 않은 잠금은 그대로). 잠금 창(`LOGIN_RULES.lockWindowSeconds` 24시간)은 하루 지우기 크론과 묶여 있다 — 늘리면 크론도 같이.
- **Supabase Auth 직접 호출도 막기 — Access Token 훅(⑥ `public.auth_lock_access_token_hook`, Pro 플랜이라 비밀번호 확인 훅은 못 씀)**:
  - 잠글 때 서버가 소문자 이메일을 넘기면 DB 가 `auth.users.id` 를 찾아 잠금 줄 `user_id` 에 넣는다(`auth_lock_user_id` — 이메일 원문은 저장하지 않음,
    없는 주소면 비움). `(user_id) where unlocked_at is null` 인덱스.
  - Supabase 가 접근 토큰을 만들 때마다(로그인 · 토큰 갱신) 훅을 부른다. 그 사용자에게 안 풀린 잠금이 있으면
    `{"error":{"http_code":403,"message":"account_locked"}}` → 토큰이 안 나온다. **anon 키로 `/token?grant_type=password` 를 바로 불러 맞는 비밀번호를
    넣어도, Google 로그인도** 잠긴 계정은 세션을 못 받는다.
  - **예외(통과)**: 메일 링크 로그인(`recovery` · `otp` · `magiclink` · `email/signup` · `invite`) — 잠긴 주인이 재설정 메일로 들어와 비밀번호를 정해야
    하므로. `token_refresh` 는 접근 토큰 `amr` 에 **1시간 안의** `recovery` · `otp`(시각이 숫자일 때만)가 있을 때만 통과.
  - **잠길 때 이미 열려 있던 세션은 다음 갱신 때 죽는다 — 길어도 접근 토큰 수명(약 1시간) 안.** 갱신이 403 이면 auth-js 가 세션을 지우고
    (`_callRefreshToken` → `_removeSession`) 미들웨어 `getClaims()` 가 사용자 없음 → 로그인 화면으로 보낸다.
  - 앱 쪽: 비밀번호 로그인이 `account_locked` 로 거절되면(앱 잠금과 훅 사이 경합 등) 시도는 `void`(세지 않음) → 잠김 화면. 콜백(`/auth/callback`)
    코드 교환이 `account_locked` 면 `?view=locked`. 그 밖 화면은 `auth.errors.account_locked` 문구(ko · ja · en).
  - 권한: SECURITY DEFINER **없음**(Supabase 문서 권장) · `search_path = ''` · 실행은 `supabase_auth_admin` 만(public · anon · authenticated 회수).
    `supabase_auth_admin` 에 `auth_account_locks` 의 `user_id` · `unlocked_at` **두 칸만** select + 그 역할 전용 select 정책
    `auth_account_locks_auth_admin_read`. 다른 역할은 여전히 정책 없음.
  - **fail open**: 훅 안에서 어떤 오류가 나도(`exception when others`) event 를 그대로 돌려준다 — 훅 고장으로 모두가 로그인 못 하는 일은 없다.
  - **켜기는 대시보드에서**(마이그레이션만으로는 안 켜진다): `07-environment-setup.md` 「로그인 잠금 Access Token 훅 켜기」. 끄면 바로 원래대로.
  - 풀기(`unlockAccount`)는 이메일 해시 **또는 같은 `user_id`**(uuid 일 때만) 의 안 풀린 잠금을 함께 푼다 — 잠긴 뒤 이메일을 바꾼 계정도 훅에서 풀리게.
- **표 · 함수 권한**: `auth_attempts` · `auth_account_locks` RLS 켬 · anon/authenticated 권한 없음 · service_role 만(예외: 위 훅용 `supabase_auth_admin`
  두 칸 읽기 정책). 함수 5개(`auth_login_failure_count` · `auth_lock_user_id` · `take_rate_limit` · `auth_login_begin` · `auth_login_finish`)
  SECURITY DEFINER · `search_path = ''` · service_role 만 실행.
- **fail open**: DB 함수 오류 · 네트워크 오류면 `[auth-attempt-limit]` 로그만 남기고 통과(잠금 판정도 건너뜀). 보안 문자는 반대로 **닫힘** —
  운영에서 `TURNSTILE_SECRET_KEY` 가 없거나 Cloudflare 에 못 닿으면 보안 문자 단계에서 로그인이 막힌다(그 전 단계는 그대로).
- **알려진 남은 점**:
  - 이메일만 알면 남의 계정을 10번 틀려 잠글 수 있다 — 보안 문자는 3번째 실패 **뒤**부터라 4~10번째 시도, 곧 **보안 문자 7번**을 통과해야 하지만
    사람이면 된다. 주인은 메일로 풀 수 있고(안내 메일은 하루 한 번) 관리자도 풀 수 있다.
    **2026-12-02 사용자 결정: 받아들임(A)** — 손으로 해야 하고 · 풀기가 쉽고 · 데이터가 새지 않음. 「같은 사람」 판정을 더하는 안(B)은 IP · 기기로만 가를 수 있어
    공격은 못 막고 진짜 맞혀 보기를 놓칠 수 있어 하지 않는다. 실제 일부러 잠그기가 생기면 `auth_attempts` · `auth_account_locks` 기록을 보고 다시 판단.
  - **공개 anon 키로 Supabase Auth 를 바로 부르는 비밀번호 맞혀 보기는 세지 않는다** — 훅은 잠긴 계정의 토큰만 막고, 틀린 비밀번호는 Supabase 가
    훅 전에 거절하므로 우리 실패 세기 · 보안 문자에 안 잡힌다. 그쪽은 **Supabase 자체 IP 별 한도로만** 묶인다. Supabase 내장 CAPTCHA(모든 Auth 호출에
    보안 문자 요구 — 가입 · 재설정 · 앱 흐름 전부 바뀜)는 **나중 결정**.
  - 훅은 `user_id` 가 있는 잠금만 본다 — 계정이 생기기 **전에** 그 이메일로 잠긴 줄은 `user_id` 가 비어 있어 훅은 안 막고 앱 잠금만 막는다.
  - 훅이 켜져 있지 않으면(대시보드 단계 전 · 끈 뒤) 앱 잠금만 동작한다.
  - **`SUPABASE_SERVICE_ROLE_KEY` 를 바꾸면 모든 잠금 · 시도 세기가 초기화된다** — 해시 키가 그 값에서 나오므로 지난 줄이 새 해시와 안 맞는다
    (`07-environment-setup.md` 에도 적음). 따로 해시 비밀값 환경 변수는 두지 않았다.
  - Google 로그인도 잠긴 계정이면 훅이 거절한다(앱 잠금 화면으로) — 주인은 재설정 메일 또는 관리자 풀기로만 다시 들어온다.
  - Turnstile 은 Cloudflare 대시보드에 허용 도메인(운영 · 미리보기 주소)을 넣어야 하고, Capacitor 앱(WebView)에서도 한 번 확인할 것.
- **배포 순서**: 마이그레이션 먼저 → 코드. 코드만 먼저 나가면 함수가 없어 fail open(제한 없이 동작). 예전 `take_auth_attempt` 는 남겨 둠(다음 정리 때 지움).
- 테스트: `src/lib/__tests__/auth-attempt-limit.test.ts` · `auth-actions-attempt-limit.test.ts` · `turnstile-client-ip.test.ts` ·
  `auth-attempt-limit-pglite.test.ts`(`FOLDY_PGLITE_DIR` — 훅 판정 · 권한 · fail open 포함) · `auth-errors-account-locked.test.ts` · `invite-attempt-limiter.test.ts` · `users-hardening.test.ts`(`unlockMemberLogin`) · `member-history.test.ts` ·
  `recruit-route-rate-limit.test.ts`.

## 2026-11-27 request-images 비공개 버킷 (`202611270001_request_images_private.sql` · `202611270002_request_image_owners.sql`, **운영 적용 완료 2026-11-29 — 0002 → 앱 코드 → 0001 순서대로**)

- 버킷 `request-images` 를 `public = false` 로. 예전엔 공개 주소만 알면 로그인 없이 누구나 사진을 열었다(분실물 · 수리 · 근태 정정 · 게스트 피드백 등).
  올리기 · 지우기 · 읽기(1시간 안 내 업로드) 정책은 그대로 — 바꾸는 것은 `buckets.public` 하나. `202605210008` 의 upsert(`public = excluded.public`)는 다시 돌리지 않는다(되돌아가 공개가 됨).
- **DB 에 저장하는 주소 모양은 그대로** — `.../storage/v1/object/public/request-images/{경로}`. `getPublicUrl()` 은 비공개 버킷에서도 같은 문자열을 만들므로
  업로더(`src/components/requests/request-image-upload.ts` · `src/lib/board.ts` · `complaints.ts` · `bug-reports.ts`)와 서버 주소 검사(`storage-url-guard.ts` · `task-images.ts`)는 바꾸지 않는다.
  (2026-12-08 PMS 0-F: 업로더의 `getPublicUrl()` 은 공용 `storagePublicObjectUrl()` 로 바꿨다 — 같은 문자열, 아래 「2026-12-08 저장소 정리」.)
- **화면은 `requestImageSrc()`(`src/lib/request-image-src.ts`, 클라이언트 · 서버 공용)로 그린다.** 우리 프로젝트의 이 버킷 공개 · 서명 주소나 버킷 안 경로면
  `/api/request-images/{경로}` 로 바꾸고, 다른 버킷 · 다른 프로젝트 · 외부 주소 · `blob:` 은 그대로 둔다.
- **라우트 `GET /api/request-images/[...path]`** (`src/app/api/request-images/[...path]/route.ts`):
  - 경로 검사: 칸마다 `[A-Za-z0-9._-]+`(`.` · `..` · 빈 칸 · 인코딩된 `/` · `\` 거절), 1칸 uuid, 알려진 폴더만 · 폴더별 칸 수
    (`request-image-folders.ts` 목록 + `annual-leave-requests` · `bug-reports` · `complaint-images` = 4칸, `complaint-comment-images` = 5칸). 어긋나면 400.
    교통비(`transport-reimbursements`)는 받지 않는다 — 자기 서명 경로(`transport-receipt-storage.ts`)가 따로 있다.
  - 로그인 안 함 → 401. **1칸 조직 = 세션의 선택 회사가 아니면 → 403**(2026-12-08 PMS 0-F 좁히기 — 예전엔 세션 회사가 아니어도 그 회사 활성 멤버면 `memberships` 한 번 보고 열었다.
    그 길을 쓰는 화면은 없었다: 모든 화면 · 알림은 선택 회사 것만 그리고, 회사 바꾸기는 화면을 통째로 다시 읽는다). 플랫폼 전용 세션(`platform`)도 403.
  - **결정 A(2026-11-27):** 활성 멤버 누구나 열 수 있다. 단 `attendance-corrections` 는 `attendance.manage`, `annual-leave-requests` 는 `leave.approve`(관리 큐와 같은 권한)가 있거나
    **그 파일을 올린 본인**(`storage.objects.owner_id`)만. 예전 안(「내 기록의 `image_urls` 에 그 주소가 있는가」)은 정정 저장 검사가 조직 · 폴더 모양만 봐서
    남의 사진 주소를 내 요청에 넣고 열 수 있었다(2026-11-27 독립 검사). 주인은 service role 전용 SECURITY DEFINER 함수
    `public.request_image_owners(text[])`(`202611270002_request_image_owners.sql`, 한 번에 20개까지, anon · authenticated 실행 회수)로 읽는다 —
    storage 스키마는 PostgREST 로 노출되지 않는다. 도우미: `src/lib/request-image-owners.ts`. 못 읽으면 403.
  - **정정 저장도 같은 확인**(`createAttendanceCorrectionRequest`): 붙인 사진이 모두 그 사용자가 올린 파일이어야 한다 — 아니면 `invalid`, 주인을 못 읽으면 `error`.
  - 통과하면 service role 로 `createSignedUrl`(300초) → 302, `Referrer-Policy: no-referrer`. 캐시: **모든 폴더 `private, no-store`**(2026-12-08 PMS 0-F — 예전엔 두 제한 폴더 · 행 폴더 · 버그만
    `no-store`, 그 밖은 `private, max-age=240` 이라 회사 바꾸기 · 로그아웃 뒤 최대 4분 남은 302 로 열렸다. 사진은 서명 주소마다 따로 캐시되므로 늘어나는 건 화면마다 라우트 한 번 왕복뿐).
    회사 비교는 양쪽 소문자(경로 정규식이 대문자 uuid 도 받으므로). 서명 실패 → 404. 파일이 있는지는 권한 확인 전에 보지 않는다. 오류 응답은 모두 `no-store`.
  - **`?as=json`**(앱용): 같은 검사 뒤 302 대신 `200 {"url": "<서명 주소>"}` · `no-store`. 오류는 같은 상태 코드에
    `{"error": "bad_request" | "unauthorized" | "forbidden" | "not_found"}`. Capacitor WebView 가 302 를 따라 Supabase 로 나가 시스템 브라우저로 튕기는 것을 막으려고,
    앱 다리가 이 주소를 읽어 서명 주소를 앱 안 브라우저로 연다.
  - **할 일 · 제안 · 버그 사진은 표 RLS 범위로 좁힌다(사용자 결정 「셋 다 좁히기」 2026-11-27, 캐시 `no-store`):**
    - `task-images` · `task-update-images` · `suggestion-images` — 칸 3 은 업로드 때 만든 무작위 id 라(할 일 상세 PC 업로더만 할 일 id) 행 id 로 찾지 않는다.
      **사용자 세션(`getSupabaseServerClient`, RLS)** 으로 그 사진 주소(`…/object/public/…` · `…/object/…` 두 모양, `overlaps`)를 가진 행이 경로 조직에 하나라도 보이면 통과:
      `tasks`(`deleted_at is null`) · `task_updates`(`tasks!inner` 로 조직 · `deleted_at is null`) · `staff_suggestions` + `staff_suggestion_comments`(병렬, `can_view_staff_suggestion`).
      할 일 RLS 는 지운 할 일도 참여자에게 보여 주므로(실시간 삭제 신호 — 202611250001) 지운 것은 라우트가 막는다.
      아니면 **올린 사람**(`request_image_owners`)이면 통과 — 저장 전 미리 보기. 둘 다 아니면 403. 쿼리 1번(제안은 병렬 2개) + 없을 때만 주인 1번.
    - `bug-reports` — 서버(service role)가 올려 owner 가 없다. 칸 3 = 신고 id(`validateImages` 가 그 폴더만 받음). service role 로 그 신고(경로 조직)를 읽어
      **신고한 사람 · `bug.review`(세션 권한 — 2026-12-08 부터 세션 회사만이라 `memberCapabilities` 는 안 씀) · 플랫폼 개발자** 면 통과 — `getBugReportDetail` 과 같은 규칙. 신고가 없으면 403.
      참고: `bug_reports` 읽기 RLS 도 같은 기준이다 — `202610210007` 이 「신고한 사람 OR `has_capability(…, 'bug.review')`」로 바꿨다(기본 역할 대표 · 전무 ·
      사무 관리자 + 개인 부여 · 차단, 플랫폼 개발자는 `platform_bypass`). 2026-12-07 운영 정책 확인 — 앱 · 라우트 · RLS 가 같은 규칙(예전 「owner · office_admin 만」 메모는 낡은 것).
    - **저장도 같은 확인(주소 끼워 넣기 막기):** 할 일 만들기 · 수정(`createTaskRecord` · `createConsoleTask` · `updateTask` · `updateConsoleTaskCore`) · 메모(`addTaskUpdate` ·
      `addConsoleNote`) · 제안 · 댓글 만들기 · 수정은 **그 기록에 없던 새 주소**가 모두 그 사용자가 올린 파일이어야 저장한다
      (`newRequestImagesOwnedBy` — `src/lib/request-image-owners.ts`). 아니거나 주인을 못 읽으면 기존 `save_failed`. 이미 있던 사진(남이 올린 것 포함)은 묻지 않으므로
      그대로 두는 수정은 통과한다. 반복 할 일은 행을 복사하지 않아(시리즈 한 행) 이 검사를 거치지 않는다.
    - 읽기 오류(RLS 행 확인 · 버그 신고 · 주인 함수)는 403 / `save_failed` 로 닫되 `console.error("[request-images] … failed", { folder, code })` ·
      `[request-image-owners] rpc failed` 를 남긴다 — 경로 · 주소 · 사용자는 적지 않는다.
- 업로드 RLS 변경 없음 — 브라우저 올리기는 INSERT 정책 그대로. 올린 직후 미리보기는 `blob:` 이거나 라우트(조직 멤버 · 위 폴더는 올린 사람이면 열림)다.
- 테스트: `src/lib/__tests__/request-image-src.test.ts` · `request-images-route.test.ts`(할 일 · 메모 · 제안 참여자 302 · 비참여자 403 · 지운 할 일 403 · 올린 사람 302 ·
  버그 신고자 · 검토자 · 개발자 302) · `attendance-correction-request.test.ts`(사진 주인).

## 2026-11-30 손님 답장 사진 — 올림 자리 · 경로 확인 (`202611300001_guest_message_reply_photos.sql`, 운영 적용 전)

기준 문서: `docs/product/47-guest-messaging.md` §4-1 「사진 답장」.

- 버킷 `guest-message-media` 정책은 그대로(읽기 = 경로 첫 칸 조직의 `guest_messages.view`, 넣기 정책 없음). 직원 화면은 **서명된 올림 주소**(service_role 이 만든 `createSignedUploadUrl` 토큰)로만 올린다.
- `prepareGuestReplyPhotoUpload`(`src/actions/guest-messages.ts`, 공용): `getCurrentAppSession` + 조직 + `guest_messages.view` · `guest_messages.reply`(답장과 같은 문), 아니면 `forbidden`(redirect 없음).
  대화는 `organization_id` 조건으로 읽고, 채널(Airbnb · Booking.com) · 예약 취소(예약 줄은 `organization_id` 조건)를 본 뒤 `<내 조직>/<그 대화>/out/<새 uuid>/<n>.jpg|png` 자리만 만든다.
- `sendGuestReply({ photos })`: 경로를 `isOrgOutgoingMediaPath`(조직 **과** 대화가 맞아야 — 받은 사진 사본용 `isOrgMediaPath` 는 넓히지 않음)로 보고, 저장소에 실제로 있는지 · 크기 · 형식 · 채널 · 취소를 다시 본다. DB 함수도 경로 접두어를 한 번 더 본다.
- 발송 작업은 사진을 받기 전에 경로를 다시 보고(`loadOutboxPhoto`), 앞 바이트로 형식을 확인한다. 로그에는 큐 줄 id 만.
- 대화 읽기의 서명(`signGuestMessageMedia`)은 `outgoing_photo` 도 **이 조직 경로만** 서명한다.
- `guest_message_enqueue_reply` 새 판: anon · authenticated · PUBLIC 실행 회수, service_role 만(PGlite 확인).


## 제안함 직접 쓰기 회수 · 수정 잠금(2026-12-02) (`202612020006_staff_suggestions_lock_and_revoke`, **운영 적용 완료 2026-12-02 · 함수 13인자 · anon 권한 없음 · authenticated SELECT 만 확인**)

- **왜:** 2026-12-02 운영 확인 — 제안함 네 표에 anon 이 TRUNCATE 포함 모든 권한, authenticated 가 INSERT · UPDATE · DELETE 를 갖고 있었다.
  쓰기 RLS 정책이 없어 줄 단위 쓰기는 막혀 있었지만 TRUNCATE 는 RLS 를 타지 않는다. 게시판 · 버그 신고(`202611250004`)와 같은 방식으로
  anon 은 전부, authenticated 는 select 만 남긴다. 읽기는 지금처럼 사용자 클라이언트 + SELECT 정책(`can_view_staff_suggestion`).
- **수정 경쟁:** `update_staff_suggestion` 이 작성자 · 접수 상태를 UPDATE 안에서 다시 본다(`p_author` 인자) — 서버 액션이 먼저 읽은 뒤
  받는 사람이 상태를 바꿔도 덮어쓰지 않는다(`suggestion_locked` → 화면 `?error=locked`). 삭제도 DELETE 에 같은 조건.
- **서버 액션 쪽(같은 날):** 댓글 수정 · 삭제는 지금도 참여자인지 다시 확인, 건물 · 객실 id 는 `linkedContextBelongsToOrg` 로 회사 확인,
  글자 수 상한(`too_long`), 상태 같은 값 다시 누름은 아무것도 안 씀.
- 시험: `src/lib/__tests__/staff-suggestions-lock-revoke.test.ts`(PGlite — 잠금 · 다른 작성자 · 참조 되돌림 · 권한 표).
- 배포 순서: 앱 배포 직전에 적용. 새 앱이 먼저 나가면 13인자 함수가 없어 수정 저장이 `save_failed`, 마이그레이션이 먼저면 옛 앱의 수정 저장이 「저장 실패」 — 두 경우 모두 데이터는 바뀌지 않는다. 그래서 마이그레이션 적용 직후 바로 앱 배포.

## 할 일 · 제안함 — 「선택한 회사」 제한 정책(2026-12-24) (`202702020101_selected_org_tasks_suggestions`, **운영 적용 완료 2026-12-24**)

- 회사 칸이 있는 8표(`tasks` · `task_occurrence_order` · `task_occurrence_state` · `task_report_schedules` · `staff_suggestions` · `staff_suggestion_comments` · `staff_suggestion_events` · `staff_suggestion_references`): `"org selected: <표>"` RESTRICTIVE · for all · to authenticated · `organization_id = any((select selected_organization_ids()))`.
- 회사 칸이 없는 2표(`task_participants` · `task_updates`): 부모 `tasks` 의 회사로 같은 조건.
- 머리말 `x-foldy-org` 가 없는 요청은 전과 같다. 사용자 역할은 이 10표에 SELECT 만 있다(쓰기는 서버 키). 비상 접근은 도우미가 처리하므로 운영자 예외 갈래를 두지 않는다.
- 운영 확인: 정책 10개 · 기존 정책 수 그대로 · 적용 기록 있음. 가드 `selected-org-rls-tasks.test.ts`. 설계는 문서 17 §3-4. `projects` 계열 3표는 바로 아래 절.

## 프로젝트 3표 — 「선택한 회사」 제한 정책(2026-12-24) (`202702050101_selected_org_projects`, **운영 적용 끝 2026-12-24**)

- `projects`: `"org selected: projects"` RESTRICTIVE · for all · to authenticated · using = with check = `organization_id = any((select selected_organization_ids()))`.
- 회사 칸이 없는 2표(`project_participants` · `project_sections`): 부모 `projects` 의 회사로 같은 조건(`exists (select 1 from projects p where p.id = <표>.project_id and p.organization_id = any(…))`).
  지금은 부모 정책만으로도 자식 줄이 함께 좁혀지지만(기존 자식 정책의 `exists` 가 `projects` 의 RLS 를 탄다), 그 정책이 바뀌어도 남도록 자식 표에 따로 둔다.
- 기존 정책 · 권한 · 함수는 그대로. 머리말 `x-foldy-org` 가 없는 요청 · 회사 1곳 사용자는 한 줄도 달라지지 않는다. 소속이 아닌 회사 · 형식이 틀린 값은 0줄. 비상 접근은 도우미가 처리한다.
- 사용자 역할은 이 3표에 SELECT 만 있다(쓰기는 서버 키) — `with check` 는 지금 닿지 않는다. 실시간 발행에는 이 3표가 없다.
- 되풀이 없음: `projects` 정책은 자기 칸과 SECURITY DEFINER 도우미만 보고, `tasks` 는 `is_project_participant` 로만 프로젝트를 본다(PGlite 에서 네 표를 엮어 읽어 확인).
- 읽는 곳: `src/lib/projects.ts` 2곳 · `src/lib/tasks.ts` `loadTaskScope` 는 머리말을 싣는다. 모바일 할 일 상세 · 프로젝트 액션 · 관리자 할 일 액션은 서비스 롤(코드가 `organization_id` 조건).
  **남은 한 곳**: `src/lib/tasks.ts` `getProjectMembership` 은 머리말 없는 사용자 클라이언트로 `project_participants` 를 읽는다 — 정책이 걸려도 지금과 같다(소속 전부). **그대로 둔다(2026-12-24 결정)** — 넘어오는 프로젝트 id 가 이미 세션 회사의 `tasks` 에서 나온 것이라 다른 회사 줄을 읽을 길이 없다. 가드가 이 한 곳을 이름으로 고정해, 머리말 없는 읽기가 새로 생기면 실패한다.
- 가드 `selected-org-rls-projects.test.ts`(마이그레이션 모양 · 읽는 파일과 클라이언트 종류 고정 · PGlite 실제 역할 — A 선택 / B 선택 / 머리말 없음 / 회사 1곳 / 비참여자 / 업무 관리자 / 속하지 않은 회사 / 비상 접근 / 쓰기 거절 / 시험 안에서만 insert 권한을 주어 `with check` 가 고르지 않은 회사 줄을 실제로 막는지).
- 적용 순서: 앱 배포와 무관(앱 변경 없음). 설계는 문서 17 §3-4.

## 회사별 설정 `organization_settings` · 한도 두 겹 함수(2026-12-02) (`202612020007` · `202612020008`, **운영 적용 완료 2026-12-02**, PMS 0-A-1)

- `organization_settings`: RLS 켬. 정책은 **select 하나** — `organization_id = any ((select public.current_user_active_organization_ids())::uuid[])`(같은 회사 활성 멤버). insert · update · delete 정책 없음. **GRANT: authenticated = 없음(2026-12-02 검토 L6 — 정책은 남겨 둠), anon = 없음, service_role = 전부** → 지금은 서버가 service 클라이언트로만 읽는다. **설정 화면 생길 때 관리자 읽기로 다시 연다**(authenticated select grant 추가 · 필요하면 정책을 관리자 권한으로 좁힘). 지금 바꾸는 화면은 없다(운영 SQL 로만 — 한도 칸은 앞으로도 플랫폼 운영자만).
- 0008 함수 4개는 `revoke all … from public, anon, authenticated` 뒤 `grant execute … to service_role` 만. 서버 코드(`ai-assist-server.ts` · `reply-candidates-server.ts` · `review-translate.ts`)가 service 클라이언트로 부르고, 회사 id 는 서버 세션에서 온 값만 넘긴다.
- 스위치 판정은 서버에서만: 발송(`isGuestMessageSendEnabledForOrg`) · 원문 기록(`isWebhookCaptureEnabledForOrg`, 한 배달에 든 회사 **모두** 켜야 기록 — 예약 하나라도 회사를 못 찾으면 기록 안 함 · 회사 칸 확인이 3초 넘으면 기록 안 함) · MRZ(태블릿 `/api/kiosk/find`, 기기의 회사로).
## 알바 급여 점검 수정(2026-12-02) (`202612020101_payroll_hardening`, **운영 적용 완료 2026-12-03** — 함수 7개 service_role 만 · 트리거 · 표 권한 0 확인)

- **표 권한 회수.** 급여 표 8개(`payroll_month_approvals` · `payroll_month_approval_events` · `payroll_payment_checks` · `payroll_month_inputs` ·
  `payroll_member_settings` · `org_payroll_settings` · `member_bank_accounts` · `member_bank_account_changes`)는 RLS 켜짐 · 정책 없음이라 행은 원래 못 읽었지만
  기본 권한으로 남은 TRUNCATE · REFERENCES · TRIGGER 를 anon · authenticated 에서 모두 회수. 예전 근태 표 11개(`202606170001`)는 anon 전부,
  authenticated 는 insert · update · delete · truncate · references · trigger 회수 — select(본인 · `can_view_payroll` 정책 · 실시간)는 그대로.
- **새 함수 7개**(`payroll_write_month_inputs` · `payroll_set_payment_check` · `payroll_round_rollback` · `payroll_month_inputs_version` · `payroll_request_approval` ·
  `payroll_bank_save` · `payroll_bank_confirm`)는 SECURITY DEFINER · `search_path = public`,
  `public` · anon · authenticated 실행 회수, `service_role` 만 실행. 누가 부를 수 있는지는 서버 액션이 먼저 본다(`payroll.manage` · 결재자 본인 등).
  상태 확인과 쓰기를 회차 줄 잠금(FOR SHARE / FOR UPDATE) 한 거래로 묶어, 잠긴 달 손 입력 · 지급 체크 뒤 되돌리기 같은 경쟁을 DB 에서 막는다.
- **서버 권한 규칙(앱).** 결재자 칸 저장은 조직 대표(`owner`)만 — 전무 · 플랫폼 개발자도 불가(`canChangePayrollApprovers`). 계좌 확인은 바꾼 사람 본인이 못 함(`same_person`,
  예외는 대표 `owner` 뿐). 결재 요청자는 사장 칸 결재 불가(`requester_cannot_approve`, 예외는 대표 `owner` 뿐 — 화면은 단추 대신 안내).
  계좌 저장 · 확인과 바뀐 기록은 한 거래(`payroll_bank_*`), 결재 요청은 손 입력 · 사람별 설정 · 시급 이력 지문이 다르면 `stale`.
  트리거 함수 `member_bank_accounts_fill_pending_changed_by`(search_path=public, 실행 권한 public · anon · authenticated 회수).
- **실시간 없음 → 폴링.** 급여 표에 SELECT 정책이 없어 Supabase realtime 신호가 오지 않는다. 결재 · 지급 화면은 30초 · 탭 복귀 때 `router.refresh()`(`src/lib/use-polling-refresh.ts`).
  읽기 정책을 열어 실시간을 쓰지 않는다 — 금액 · 계좌가 웹소켓으로 흐르게 된다.

## 채용 점검 수정(2026-12-03) (`202612030101_recruit_hardening`, **운영 미적용**)

- **표 권한** — `job_applications` · `job_application_deletions` · `recruit_sync_state` 에서 `anon` · `authenticated` 의 모든 표 권한을
  회수(운영에 TRUNCATE 까지 남아 있었다). 앱은 service_role 로만 읽고 쓴다(`grant all … to service_role`).
- **칸 단위 select** — `authenticated` 에 `job_applications` 의 **실시간 신호 칸 select 만** 다시 준다: `id · organization_id · status ·
  updated_at`. 읽기 정책 식(`has_capability(organization_id, auth.uid(), 'job_application.read')`)이 보는 칸은 `organization_id` 하나라
  이것으로 충분하다. 이름 · 연락처 · 메모 · 원문 · 이력서 원본 주소 등은 모두 빠진다(앱은 service_role 로 읽는다). 이유: 콘솔 실시간 신호(Realtime)가 select 정책 「job applications: capability can read」를 통과해야 하고,
  Realtime 은 칸 권한이 없는 칸을 신호에서 지운다 — 이 grant 가 실제 방어선이다. publication 칸 목록(id · organization_id · status ·
  updated_at)은 덧댄 방어.
- **서버 쪽 조직 확인** — service_role 은 RLS 를 넘으므로 모든 읽기 · 쓰기가 `.eq("organization_id", session.organization.id)` 를 건다.
  상태 변경은 `.eq("status", from)` 까지 걸고 실제 바뀐 줄 수를 센다(0건 · 일부만 = `stale`, 바뀐 `ids` 를 돌려준다). 메모는 `review_note` 가
  처음 받은 값일 때만 — DB 함수 `recruit_save_review_note(p_organization_id, …)`(service_role 만 실행, `security invoker`)가 조직 · id · 본 메모를
  한 문장으로 비교한다. 이력서 다시 서명(`openApplicationResume`)도 `job_application.read` + 조직 범위 줄의 `resume_path` 만, 그리고
  경로가 `${org}/${id}/` 로 시작할 때만 서명한다. 받기(ingest)가 기존 줄을 고칠 때도 `organization_id` 조건을 건다.
- **권한 키** — 읽기 `job_application.read`, 상태 · 메모 `job_application.triage`, 삭제 `job_application.delete`(변경 없음).
- **받는 회사** — `recruit_ingest_enabled` 가 켜진 회사 정확히 하나 + 그 회사의 `recruit_firestore_project_id`. env 는 있으면 같아야 한다
  (다르면 멈춤). env · 「유일한 조직」 대체 없음.

## 직원 서류 점검 수정(2026-12-03) (`202612030102_staff_documents_hardening`, **운영 적용 완료(2026-12-03)**)

- **표 권한**: `staff_id_documents` · `staff_document_print_logs` · `staff_id_ocr_reads` 에서 anon · authenticated 의 **모든** 권한 회수
  (운영에 TRUNCATE · TRIGGER 가 남아 있었다. `202610230002` 가 준 authenticated select 도 회수 — 본인 · 확인 화면 모두 서버가 service role 로 읽고 Realtime 없음).
  service_role 은 `grant all` 유지.
- **읽기 정책** 「own or staff_documents.view can read id documents」를 `is_platform_admin()` 없이 다시 만듦(결정 B, `docs/planning/01`) —
  본인 행 · 같은 조직 `has_capability(…, 'staff_documents.view')` 만. 표 권한이 없어 지금은 쓰이지 않는 안전망.
  앱의 개발자 판정(platformBypass)은 유지: 개발자 세션 조직은 자기 활성 멤버십(없으면 `platform`)이라 다른 회사 서류로 건너가지 못한다.
- **함수** `record_staff_id_ocr_read(…)` — service_role 만 실행(public · anon · authenticated 회수), security invoker.
- **버킷** `staff-documents`: 4MB · jpeg 만. 저장소 insert 정책(본인 경로 · 활성 멤버)은 그대로, 읽기 정책 없음(서명 URL 만).
- **앱 문(같은 작업)**: 인쇄 · 확인 대기 수 · 확인/다시 요청 대상은 **이 조직 활성 멤버 · 개발자 계정 제외**. 확인/다시 요청은 화면이 본 상태와 다르면 쓰지 않음(stale).
  올리고 버린 사진 지우기는 본인 폴더 또는 (관리자) 이 조직 활성 대상 폴더만. 인쇄 화면 열람도 `staff_document_print_logs`(`action='view'`)에 남긴다.
- 권한 화면 묶음: `staff_documents.view` 는 「관리자 웹 · 사용자 · 직원 서류」(access) 묶음으로 옮김(결정 A, UI 묶음만 — DB 데이터 변경 없음).
- 테스트: `src/lib/__tests__/staff-documents-hardening-migration.test.ts`(PGlite, 실제 역할로 42501 · 정책 식 · 함수 한도 · 버킷).

## 판매 캘린더 OTA 바로가기(2026-12-03) — 권한 A = `ops_admin.access` **그리고** `room_links.access`

마이그레이션 없음(룸 링크 표 · RLS 그대로). 세 겹으로 막는다:

1. **페이지 값** — `loadOpsOtaCalendarPayload(session)`(`src/lib/room-links.ts`)는 `ops_admin.access` · `room_links.access` 중 하나라도 없으면 `null`
   (판매 캘린더 페이지가 이미 `ops_admin.access` 로 막혀 있어도 다시 본다). 보내는 것은 건물 → Booking.com 숙소 ID 뿐(링크 주소 · 메모 없음).
2. **공용 액션** `src/actions/ops-ota-links.ts` — `getAdminSessionForApi()` + `canAccessOpsAdmin` + `canAccessRoomLinks` 를 부를 때마다 확인,
   없으면 `forbidden`(redirect 아님). 읽기 · 연결 모두 `loadRoomOtaRowSource(session, roomKey)`(`src/lib/room-links.ts`, service role)가 **세션 조직 조건을 건** 그 객실 한 줄 ·
   그 줄 유닛의 30일 최소숙박 · 그 건물 Booking.com 줄만 읽어 행을 서버가 다시 찾는다(없는 키 · 다른 회사 키 → `not_found`) — 화면이 보낸 유닛 id 를 믿지 않는다.
3. **저장 본체** `src/lib/room-links-write.ts` — 룸 링크 화면 액션과 같이 쓰는 본체가 `canAccessRoomLinks` 를 다시 보고, 조직 확인 ·
   `expectedUpdatedAt`(줄이 없으면 `null` = 새로 만듦, 메모만 남은 빈 줄이면 그 줄의 `updated_at` — 실제 주소가 있으면 `conflict`) · https/도메인 검사를 그대로 거친다.

**Booking.com 「관리 화면 연결」 쓰기 경로(2026-12-03 추가)** — 공용 액션 `connectBookingHostLink`(같은 파일). 위 세 겹을 그대로 거친다:
권한 A 재확인(없으면 `forbidden`) → 붙인 글을 서버에서 다시 읽어 **숙소 ID(`hotel_id`)가 있는 Booking.com 관리 화면 주소**인지 확인(`detectBookingHostPaste`, 아니면
`not_booking_host`) → `loadRoomOtaRowSource` 로 세션 조직의 그 건물 Booking.com 줄을 다시 읽고, 관리 화면 주소가 이미 있으면(저장된 주소 · `listing_id` 로 만든 주소)
`conflict` → `saveBuildingListingLinkFor` 에 **저장돼 있던 손님 주소 · 메모를 그대로** 넣고 host 만 숙소 ID 로 채워, 그 줄의 `updated_at`(`expectedUpdatedAt`)일 때만 쓴다
(그 사이 바뀌었으면 `conflict`). 이 경로에서 손님 주소 검사 오류(`guest_*`)는 옛 저장 값 문제라 `stored_guest_invalid`(「저장된 손님 페이지 주소에 문제가 있어요…」)로 알린다.
일반 연결(`connectRoomOtaLink`)은 이제 **`listing_id` 만 있는 Booking.com 줄(주소 둘 다 빔)도 「연결된 것」으로 본다** — 숙소 ID 로 관리 화면 주소를 만들 수 있으므로
`conflict` 를 돌려 그 줄을 덮어쓰지 않는다(예전엔 빈 줄로 보고 주소를 채웠다). 표 · RLS · 마이그레이션 변경 없음.
읽기에서 `building_listing_links.listing_id` 를 함께 읽어(조직 조건 그대로) host 가 비었을 때 엑스트라넷 주소를 만든다 — 브라우저로는 만든 주소만 간다.

## 룸 링크 점검 수정(2026-12-03) (`202612030201_room_links_hardening`, **운영 적용 완료 2026-12-03**)

- **표 권한**: `room_listing_links` · `building_listing_links` · `room_link_buildings` · `room_link_rooms` 에서 anon · authenticated 의
  insert · update · delete · **truncate** · references · trigger 회수(Supabase 기본 grant 가 남아 있었다 — TRUNCATE 는 RLS 를 거치지 않아
  로그인만 한 사람이 표를 비울 수 있었다). authenticated `select` 와 읽기 정책(`room_links.access`)은 그대로. 쓰기는 서버 액션(service role)만.
- **이름 유일(대소문자 무시)**: `room_link_buildings_org_name_ci_key (organization_id, lower(name))` ·
  `room_link_rooms_manual_building_name_ci_key (manual_building_id, lower(name))` · `room_link_rooms_canonical_name_ci_key
  (organization_id, canonical_name, lower(name))`. 겹친 줄이 있으면 마이그레이션이 멈춘다(사전 확인 SQL 은 파일 머리).
- **주소 길이**: `room_listing_links_url_length` · `building_listing_links_url_length` — `host_url` · `guest_url` 2048자 이하(not valid → validate).
- **앱 문(같은 작업)**: 링크 저장 · 지우기는 `expectedUpdatedAt` 로 먼저 고친 사람을 덮지 않는다(충돌 = `conflict`). 롤백 delete 도
  `organization_id` 를 건다. Booking 건물 저장은 그 회사 Beds24 건물 목록으로 검사(우리 회사 상수 제거).
- 테스트: `src/lib/__tests__/room-links-hardening-migration.test.ts`(PGlite — 적용 전 TRUNCATE 빈틈 재현 → 적용 뒤 42501 · 대소문자 23505 · 길이 23514 · 다시 적용).

## 자동화 관제실 점검 수정(2026-12-03) (`202612030401_automation_hardening`, **운영 적용 완료 2026-12-03** — anon · authenticated 권한 0줄 확인)

- **표 권한**: `automation_jobs` · `automation_destinations` · `automation_runs` · `automation_setting_logs` · `cleaning_list_assignees` ·
  `cleaning_list_extra_rooms` 에서 anon · authenticated 의 insert · update · delete · truncate · references · trigger **와 select** 회수.
  관제실 · 모바일 화면 · 틱은 모두 서버(service role)에서 읽고 쓰므로 브라우저 직접 읽기가 필요 없다. RLS 정책은 그대로(되돌리기 = select 다시 grant, 파일 머리말).
- **앱 문(같은 작업)**: 환경변수 Slack 채널 · 운영 경보 채널은 기본 회사만(`PLATFORM_HOME_ORGANIZATION_ID` — 비었을 때만 옛 이름 `AUTOMATION_ENV_CHANNELS_ORG_ID`, 두 값이 다르면 아무도 · 2026-12-03 합침) · 틱은 활성 회사만 ·
  건물 목록은 그 회사 활성 객실 카탈로그. 36 「점검 수정(2026-12-03)」.
- 테스트: `src/lib/__tests__/automation-hardening-migration.test.ts`(PGlite).

## 공용 연동 표 · 회사 비밀 함수(2026-12-02) (`202612020009_organization_integrations`, **운영 적용 전**, PMS (a))

- `organization_integrations` · `organization_slack_targets`: RLS 켬. 정책은 **select 하나** — `organization_id = any ((select public.capability_organization_ids('integrations.read'))::uuid[])`(같은 회사 **활성 멤버** + 권한 키 `integrations.read`). insert · update · delete 정책 없음. **GRANT: public · anon = 없음, authenticated = select 만, service_role = 전부.** 쓰기는 서버가 service 클라이언트로만.
  - 권한 키 `integrations.read` · `integrations.manage`(`202612020010_integration_capabilities.sql`, **운영 적용 전**, 2026-12-02 사용자 결정): 역할 기본 = **대표(owner) · 전무(senior_managing_director)**, 개발자는 `platform_bypass` 로 통과, 그 밖의 사람은 대표 · 전무가 **개인 부여**로만(차단 없음 · 기한 없음). 레지스트리 `src/config/capabilities.ts` · 생성 시드 `202609100001` 구간 · 사용자 관리 「운영」 묶음 · i18n ko/ja/en. `integrations.manage` 는 RLS 가 아니라 서버 액션이 확인(쓰기는 service_role 뿐). 비밀값은 어느 키로도 안 보이고 끝 4자리(`last4`)만. 정책은 0009 그대로 — 0010 은 키만 넣는다. 0010 적용 전에는 같은 회사 활성 멤버인 플랫폼 관리자만 보인다.
  - `capability_organization_ids` 는 **활성 멤버**만 센다 — 정지된 멤버는 개인 부여가 있어도 0줄, 멤버가 아닌 개발자도 이 표는 RLS 로 못 읽는다(서버는 service_role).
- `organization_secret_refs`: RLS 켬 · **정책 없음** · `revoke all … from public, anon, authenticated` → service_role 만. 비밀값은 Vault(`vault.secrets`)에만 있고 이 표는 참조(id · 끝 4글자)만.
- `write_org_secret` · `read_org_secret` · `delete_org_secret`: `security definer` · `set search_path = ''` · `revoke all … from public, anon, authenticated` 뒤 `grant execute … to service_role` 만. 함수 안에서 회사 · 이름 규칙 · 빈 비밀을 다시 검사한다(호출자를 믿지 않음). `read_org_secret` 결과는 서버 안에서만 쓰고 로그 · 응답에 싣지 않는다.
- Vault 정리 트리거 함수 `organization_secret_refs_delete_vault()`: security definer · `search_path=''` · `revoke all … from public, anon, authenticated`(누구에게도 grant 없음 — 트리거로만 돈다). 참조 줄이 지워지면(조직 삭제 cascade 포함) Vault 줄을 지워 고아를 남기지 않는다.
- 실제 Postgres(PGlite) 시험 `src/lib/__tests__/organization-integrations-sql.test.ts`: 권한 있는 같은 회사만 보임 · 다른 회사 · 권한 없는 멤버 0줄 · anon 표 권한 거절 · authenticated 쓰기 거절 · 비밀 표 · 함수 authenticated/anon 거절 · service_role 쓰기 → 읽기 → 덮어쓰기(Vault 줄 하나) → 지우기(둘 다 사라짐) · 트리거(참조 직접 지움 · 조직 삭제 → Vault 줄 0, update 는 안 지움). 0010 은 진짜 `has_capability` · `capability_organization_ids`(기존 마이그레이션에서 잘라 옴)로: 대표 · 전무 참 · 사무직 거짓 · 사무직 + 개인 부여 참 · 정지된 멤버 + 개인 부여 거짓 · 개발자 참, 연결 표 select 도 같은 결과, read 부여가 manage 를 열지 않음.
- **0-A-2 Slack(`202612020011_slack_integration`, 운영 적용 전, 2026-12-02)** — 정책 · GRANT 변화 없음. 부분 유니크 인덱스
  `organization_integrations_slack_team_uidx (external_account_id) where provider='slack' and purpose='workspace' and status<>'disconnected' and external_account_id is not null`
  — **한 Slack 워크스페이스(팀)는 한 회사에만** 살아 있게 연결(다른 회사 채널로 새는 것 막기). 앱은 먼저 검사하고, 동시에 들어오면 23505 를 `workspace_in_use` 로 바꾼다 — 단 살아 있는 줄이 **같은 회사** 것이면(같은 회사 동시 설치) 되돌리지 않고 그 줄을 고친다. 같은 회사 경합은 **닫힌 쪽으로**: 쓰기 뒤 Vault 토큰 · 줄 팀이 내 것과 다르거나 다시 고치기가 실패하면 줄 `needs_reconnect`(`install_conflict`) + 우리 Vault 토큰 삭제(다른 회사 토큰 · Slack 은 건드리지 않음). 팀이 바뀔 때 옛 토큰 `auth.revoke` 는 하지 않는다(같은 워크스페이스 = 같은 토큰이라 다른 회사가 끊길 수 있음) — revoke 는 끊기 때만. **Slack 워크스페이스 하나 = 회사 하나 — 봇 토큰을 나눠 쓰면 한쪽이 끊을 때 다른 회사도 끊긴다.** 잠금 풀기는 플랫폼 관리자가 옛 회사 줄을 `disconnected` 로.
  - 서버 액션 `src/actions/slack-integration.ts`(관리 웹 · `getAdminSessionForApi` · `forbidden` 반환): 상태 보기 = `integrations.read`, 웹훅 저장 · 시험 · 채널 목록 · 채널 만들기 · 자리 채널 고르기 · 다시 확인 · 끊기 = `integrations.manage`. OAuth 라우트 `/api/integrations/slack/install` · `callback` 도 `integrations.manage` + 조직 세션, 상태값 HMAC + httpOnly 쿠키 둘 다 확인. 쓰기 · 비밀 읽기는 service 클라이언트(서버)만, 응답에는 끝 4자리 · 채널 이름만.
  - **다른 회사로 env 가 새지 않게**: 한 회사용 env 웹훅은 `PLATFORM_HOME_ORGANIZATION_ID` 회사만 탄다(`src/lib/slack/destination.ts`, 판정 `src/lib/platform-home.ts`). `BEDS24_DEFAULT_ORGANIZATION_ID` 대체는 0-C-2a 에서 뺐고, 비었을 때만 옛 이름 `AUTOMATION_ENV_CHANNELS_ORG_ID` 를 대신 쓴다. 둘 다 비거나 두 값이 다르면 아무 회사도 못 탄다.
  - 시험: `src/lib/__tests__/slack-integration-sql.test.ts`(PGlite — 같은 팀 다른 회사 거절 · 끊긴 줄은 안 막음 · 웹훅 줄 팀 없음 여럿 가능 · 다시 켜기 update 도 막음) · `slack-integration-actions.test.ts`(권한 키별 forbidden) · `slack-oauth.test.ts`(상태값 위조 · 쿠키 없음 · 다른 회사) · `slack-callsites.test.ts`(다른 회사 env 안 탐) · `slack-failure-paths.test.ts`(동시 설치 · 끊기 비밀 실패 · 옛 토큰 · 캐시 · 경보 고리 없음 · timeout).

## Beds24 회사별 연결(2026-12-02) (`202612020012_beds24_integration`, **운영 적용 전**, PMS 0-C-1)

- 서버 액션 `src/actions/beds24-connection.ts`(공용 — 거절은 redirect 없이 `forbidden`, `getAdminSessionForApi`):
  - `connectBeds24WithInviteCode` — 세션 `capabilities` 에 **`integrations.manage`** + 조직 세션(플랫폼 계정 X). 회사는 세션에서만. 손님 메시지 연결은 env `BEDS24_GUEST_MESSAGES_CONNECT_ENABLED=1` 일 때만(`disabled`).
  - `reconnectBeds24WithInviteCode` — `integrations.manage` + 조직 세션. 회사는 세션에서만, 연결 id 는 uuid 모양만 받고 **그 회사 줄에서만** 찾는다(다른 회사 줄 id → `not_found`, Beds24 안 부름). 새 토큰의 계정이 줄의 계정과 다르면 `account_mismatch`(받은 토큰은 Beds24 에서 지움).
  - `setGuestMessagesFallbackToPrimary` — **`integrations.manage`**(역할 기본 대표 · 전무 + 개별 부여, 개발자 통과) + 조직 세션, 아니면 `forbidden`(2026-12-02 foldy-04 판정 — 예전 「대표 · 전무 · 개발자만(`isOrgTopAdminOrPlatform`)」에서 **바뀜**). `organization_settings` 쓰기는 service_role, 이 칸만 바꾼다.
  - 저장소 함수(`getById` · `deleteConnection` · `markRefreshSuccess` · `markRefreshFailure` · `markReconnected`)는 연결 id 와 **회사 id 둘 다로** 거른다. `refresh` 도 `{organizationId, integrationId}` 로만 부른다.
  - 손님 메시지 대체 판정(`decideGuestMessagesConnection`)은 회사가 다른 줄을 받으면 `none`(`organization_mismatch`).
  - **0-C-3 화면 액션 `src/actions/beds24-integration.ts`(2026-12-03, 모바일 · 관리 웹 공용 → `getAdminSessionForApi` · `forbidden` 반환, `redirect()` 없음):** 상태 보기 `getBeds24IntegrationStatus` = `integrations.read`(응답 `canManage` 는 `integrations.manage` 여부, 비밀 · 계정 번호 없음 — 숙소 번호만) · `connectBeds24` · `reconnectBeds24` · `setBeds24GuestMessagesFallback` · `disconnectBeds24Connection` = `integrations.manage` + 조직 세션. 회사는 세션에서만, 연결 id 는 uuid 모양 + 그 회사 줄에서만. 끊기는 예약 연결 위에 손님 메시지 연결이 살아 있으면 `guest_messages_first`. 화면 페이지도 `integrations.read` + 조직 세션이 없으면 돌려보낸다(PC `/admin/settings?error=forbidden` — `canOpenIntegrationsSettings()` 한 함수 · 모바일 `/mobile` — 여기에 관리자 웹 접근까지, 메뉴와 같은 `canSeeMobileNavItem()`), `manage` 없으면 단추를 그리지 않는다(액션이 다시 막음). 화면 읽기 `loadIntegrationsScreen()` 의 자동화 자리 이름 읽기는 service 클라이언트라 이 문이 유일한 막(파일 머리 주석). 끊기는 줄을 `disconnected` 로 남기고(조건부 표시) 그 연결 refresh token 비밀만 지운다 — 회사 `beds24.webhook_secret` 은 남김, 끊은 사람은 활동 로그 `integration.beds24_disconnect` 로 남는다(문서 57). 비밀은 (회사, 용도) 하나라 끊기 · 다시 연결 정리 모두 같은 용도의 더 새로운 산 연결 비밀은 지우지 않는다(끊기: 비밀 지우기 → 표시 순 — 지우기 실패면 아무것도 안 바꿈, 표시 뒤 다시 읽은 비밀은 같은 용도 산 줄이 없을 때만 지움 · 다시 연결 정리: 산 줄 없음 + 지금 비밀이 자기 값일 때만 지움). `docs/product/56-integrations-settings.md`.
  - 다른 회사 계정(`other_org`) 결과에는 다른 회사 id · 이름 · 계정 번호가 응답 · 로그 · 저장 어디에도 없다(시험으로 고정).
  - 쓰기는 모두 service 클라이언트(`src/lib/beds24/integration-store.ts`, `server-only`). refresh token 은 `write_org_secret` 로만 — 응답 · 로그 · `metadata` 에 없음.
- 다른 회사 계정 가드 트리거 함수 `organization_integrations_beds24_account_guard()`: security definer · `search_path=''` · `revoke all … from public, anon, authenticated`. 오류 문구는 어느 회사인지 말하지 않는다.
- `beds24_integration_sync_state`: RLS 켬 · 정책 없음 · `revoke all … from public, anon, authenticated` → service_role 만.
- **0-C-2b-1 (2026-12-03, `202612030301`):** 새 함수 `beds24_try_integration_lock` · `beds24_record_account_credit_for` · `beds24_adopt_env_state` — `security invoker` · `search_path ''` · `revoke execute … from public, anon, authenticated` → **service_role 만**(PGlite 시험 `beds24-per-connection-sync-sql.test.ts` 가 anon · authenticated 거절 고정). 이름 · 연결 id 짝이 안 맞으면 raise, `beds24_adopt_env_state` 는 그 회사에 살아 있는 Beds24 예약 연결이 없으면 raise. 서버 쪽 회사 고정: 연결 대상의 모든 쓰기는 그 연결 회사(`organization_id`)로만, 커서 읽기 · 쓰기는 연결 id + 회사 둘 다로 거른다. `POST /api/beds24/adopt-env` 는 CRON_SECRET(Bearer)만 · 회사는 env `PLATFORM_HOME_ORGANIZATION_ID` 에서만(요청 값 안 받음). 0-C-2b-1 에서는 코드 스위치로 꺼 둠(409 `not_ready`). env 경로는 기본 회사 하나로만 회사 범위(다른 회사 「확인 못 함」 예약을 env 토큰으로 다시 읽지 않음). 기본 회사 + env 토큰이면 초대 코드 연결은 옮긴 줄 전까지 `use_env_adopt`(서버 판정, `integrations.manage` 확인 뒤).
- `beds24_sync_locks.integration_id` · `beds24_credit_usage.credential_key` check: 권한 변화 없음(기존 정책 그대로).
- **0-C-2b-2 (2026-12-03, 마이그레이션 없음 · 서버 코드만):** 회사 격리를 서버 쪽에서 더 조였다.
  - 모든 Beds24 진입점(크론 · 웹훅 두 주소 · 판매 캘린더 쓰기 · 손님 메시지 · 후기 · 가격 작업)이 그 회사 연결 범위에서 돈다(`resolveBeds24OrganizationScope` — 살아 있는 예약 연결 → 그 연결, 연결 줄 없는 기본 회사 + env → env, 그 밖 → 돌지 않음). 가격 작업 잠금 · 멈춘 작업 되살리기는 그 회사 작업만.
  - **마지막 문(검토 뒤 수정 B 로 엄격하게):** `beds24Fetch` 는 범위 밖 env 토큰 호출을 **기본 회사 이름일 때만** 내보낸다 — 다른 회사 · 회사를 모름 · `PLATFORM_HOME_ORGANIZATION_ID` 비어 있음 · 막음 범위 모두 Beds24 를 부르지 않고 403 `beds24_org_not_scoped`(머리글 `x-foldy-beds24-refused`). 다른 회사가 기본 회사 env 토큰(남의 Beds24 계정)으로 읽고 쓰지 못한다. `inBeds24OrganizationScope` 는 범위가 없으면 `fn` 을 부르지 않는다. env 분기는 `runAsBeds24Env` — 바깥 연결 범위를 비우고 기본 회사 이름으로. 예외는 개발용 `src/app/api/dev/beds24/*` 뿐.
  - **웹훅 옛 주소:** 범위가 없으면 202 로 받고 미룸(처리 안 함), 연결 줄 읽기가 DB 오류면 503 — 조용히 env 로 내려가지 않는다. 서비스 클라이언트 설정 오류는 202 `service_not_configured`(마지막 수정).
  - **마지막 수정(2026-12-03, 마이그레이션 `202612030402` 는 틱 판단 함수만 — 권한 · RLS 변화 없음, service_role 만 실행 그대로):** env 토큰은 **env 범위(`runAsBeds24Env`) 안에서만** 나간다 — 회사는 hint 가 아니라 범위로 판정, 범위 없이 기본 회사 이름만 있으면 403. 기본 회사에 끊기지 않은 Beds24 예약 연결이 있으면(adopt 됨) env 토큰도 거절(`env-adopt-guard.ts`, 60초 기억 · 확인 실패는 닫힘). 개발 백필 라우트 · 최소숙박 동기화도 회사 범위로만. 웹훅 뒤 이모지 되살리기는 그 회사 손님 메시지 자격 범위 안에서. 「확인 못 함」 다시 읽기의 방 매핑 조회는 같은 회사로 거른다(다른 회사의 같은 방 번호와 섞이지 않게).
  - **세 번째 수정(2026-12-03, 권한 · RLS 변화 없음):** 마지막 문을 범위 밖에서 통과시키는 건 `integration-adapter` 안의 내보내지 않은 심볼 표시뿐 — hint 의 열쇠 글자(`integration:<id>` · `messages`)만으로는 403. 다시 연결 때 묵은 가격 작업 끝내기는 service 클라이언트 · 그 회사(`organization_id`) 조건으로만. adopt-env 성공 뒤 그 인스턴스의 adopt 확인 기억을 바로 지움(확인 도중 지우기가 끼면 옛 결과를 기억하지 않음 — 세대 번호).
  - **후기 수집:** 이미 다른 회사 연결 범위 안에서 불리면 던진다(`reviews_sync_scope_mismatch`). **「확인 못 함」 다시 읽기:** 연결이 보는 숙소의 예약만 — 못 보는 숙소 예약을 「없음」으로 취소하지 않는다.
  - **refresh 잠금:** `beds24_refresh:<연결 id>` 는 같은 `beds24_try_integration_lock`(service_role 만) — 새 함수 · 권한 없음.
  - **크레딧 사용 화면 · 게이지:** service-role 읽기라 그 회사 연결 열쇠(`integration:<id>`) · 그 연결의 계정 크레딧 줄만 읽는다. 연결이 없는 회사는 아무것도 읽지 않는다 — 기본 회사 계정의 조직 없는 줄(`'main'`)이 다른 회사에 보이지 않게(`credit-usage-read.ts`).
  - 자동화 예약 관문은 그 회사 연결 커서만 본다(연결 없는 회사는 관문 닫힘 — 남의 커서로 통과하지 않음).
- 시험: `src/lib/__tests__/beds24-integration-sql.test.ts`(PGlite — 가드 · check · 복합 FK · GRANT) · `beds24-integration-connect.test.ts`(권한 · 스위치 · 다시 연결 · 비밀 안 새는지) · `beds24-integration-adapter.test.ts`.

## 회사 시간대 · 통화 · 나라 잠금(2026-12-07) (`202612070001_org_locale_columns`, **운영 적용 2026-12-07**, PMS 0-E)

- **왜**: 기존 정책 「owners can update organization」(202605090001)이 대표에게 `organizations` 의 모든 칸 update 를 연다. 시간대 · 통화 · 나라는
  날짜 · 급여 · 돈 계산의 기준이라 처음 저장한 뒤에는 플랫폼 운영자만 바꾼다. 정책 · 컬럼 grant 는 건드리지 않고 트리거로 막는다.
- **`public.guard_org_locale_change()`** (before update of `timezone` · `currency_code` · `country_code`): 세 칸이 `is distinct from` 으로 실제 바뀔 때만 검사 —
  `current_user` 가 `service_role` · `postgres` · `supabase_admin` 이거나 `public.is_platform_admin()` 이면 통과, 아니면
  `org_locale_locked`(errcode 42501). 같은 값으로 update · `name` · `default_locale` 은 대표도 그대로 바꾼다.
- **`public.assert_valid_timezone()`** (before insert or update of `timezone`): `pg_catalog.pg_timezone_names` 에 없는 이름은 `invalid_timezone`(22023) — 서비스 역할도 막힌다.
- **주의 — SECURITY DEFINER**: 그런 함수 안에서는 `current_user` 가 함수 주인(보통 `postgres`)이라 잠금을 그냥 통과한다. 앞으로 `organizations` 를 쓰는
  SECURITY DEFINER 함수를 만들면 **그 함수가 `public.is_platform_admin()` 을 직접 확인**해야 한다(지금은 그런 함수 없음).
- 두 함수 모두 `security invoker` · `set search_path = ''` · public/anon/authenticated 실행 권한 회수. 새 RLS 정책 · grant 없음.
- 테스트: `src/lib/__tests__/org-locale-migration.test.ts`(정적 + PGlite 실제 역할 — 대표 거부 · 운영자 · 서비스 역할 통과). 로컬 DB 확인 SQL: `scripts/dev/sql/0e-org-locale-checks.sql`(begin … rollback, 운영 DB 금지).
- 확인(로컬 Supabase · Postgres 17, 2026-12-07 — 컨테이너 `supabase_db_local-sb` 에 그때까지의 마이그레이션 + 202612020101~202612030501 8개 + 이 파일을 psql 로 적용, 확인은 한 거래 안에서 하고 되돌림):
  기존 회사가 Asia/Tokyo · JPY · JP · ko 로 채워짐 · 네 칸 기본값 0 · 네 칸 없이 insert → 23502 · `Mars/Base` → `invalid_timezone` · `yen` → check 위반 ·
  대표(authenticated + 진짜 RLS)가 시간대 / 통화 / 나라 각각 바꾸면 `org_locale_locked` · 대표의 이름 · `default_locale` 변경과 같은 값 update 는 1줄 ·
  회원 아닌 사람은 RLS 로 0줄 · 플랫폼 운영자 · `service_role` 은 세 칸 변경 통과. 운영: 2026-12-07 대시보드 적용 뒤 Haru · Foldy Demo 모두 Asia/Tokyo · JPY · JP · ko 확인(읽기만).

## 회사별 건물 · 방 규칙(2026-12-07) (`202612070002_org_building_rules`, **운영 적용 · 우리 회사 시드 완료 2026-12-07**)

- 새 칸 셋: `properties.exclude_from_urgent_vacant` · `properties.exclude_from_sales_total` · `rooms.is_large`(boolean not null default false). **새 RLS 정책 · grant 없음.**
- **읽기**: 기존 정책대로 조직 구성원이 로그인 사용자 클라이언트로 읽는다(`readOrgBuildingRules` · 설정 화면 — 둘 다 `organization_id` 로 거름).
- **쓰기 — 세 길**: ① 플랫폼 운영자(기존 정책) ② `property_room_manage` 덮어쓰기 권한자 — 기존 정책 `override can manage properties` ·
  `override can manage rooms`(`202607130004_permission_override_enforcement.sql:55-65`, `for all`)가 칸을 가리지 않아 **이 세 칸도 직접 바꿀 수 있다**
  (자기 회사 안에서만) ③ 설정 › 판매 캘린더 서버 액션(`src/app/admin/settings/sales-calendar/actions.ts` `setPropertyRule` · `setRoomsLarge`) — 앱 화면의 길.
  액션은 매번 `getAdminSessionForApi()` → `hasOrganizationContext` → `canWriteOpsCalendar`(`ops_calendar.write`) — 없으면 `forbidden`(redirect 아님).
  `setPropertyRule`: UUID · boolean · 규칙 이름 두 개만, 서비스 키로 `update(칸 하나).eq("id").eq("organization_id", 세션 회사).neq("status","archived")` —
  0줄이면 `not_found`(다른 회사 · 보관한 건물). `setRoomsLarge`: 캘린더 한 행 뒤 유닛 id 배열(1~20개, 중복 제거, 모두 UUID) — 먼저
  `select id .in(ids).eq(organization_id)` 로 **전부 이 회사 것인지** 보고, 하나라도 아니면 아무것도 안 바꾸고 `not_found`, 맞으면 같은 거름으로 한 번에 update.
  `properties` · `rooms` 의 기존 update 정책(Beds24 동기화 등)은 그대로다.
- 테스트: `src/lib/__tests__/sales-calendar-rules-actions.test.ts`(권한 없음 · 로그인 없음 · 플랫폼 문맥 → forbidden, 이상한 입력 · 빈 배열 → invalid, 다른 회사 · 보관한 건물 · 배열 중 하나라도 다른 회사 → not_found,
  행 유닛 전부 같이 바뀜, 저장 실패 → save_failed).
- 읽기(`readOrgBuildingRules`)도 보관한(archived) 건물의 표시는 무시한다.

## 보안 점검 「낮음」 5개 수정(2026-12-07) (`202612070003` · `202612070004` · `202612070005`, **운영 적용 완료 2026-12-07**)

2026-11-26 보안 점검의 「낮음」 다섯 개. 기준: 다른 회사가 오늘 가입해도 안전한가(회사 분리 · 회사별 한도).

1. **지운 게시글 첨부(`202612070003_board_attachments_live_posts_only`)** — 게시글 지우기는 소프트 삭제(`deleted_at`)라 파일이 남는다.
   앱의 서명 주소(`getBoardAttachmentDownloadUrl`, service role)는 지운 글을 이미 거절했지만, `board-attachments` 읽기 정책(202606250001)이
   「그 조직 활성 멤버」만 봐서 같은 조직 사람이 사용자 키로 storage API(createSignedUrl · download · list)를 직접 부르면 받을 수 있었다.
   새 읽기 정책 `board attachments: members can read live post files` = 활성 멤버 **AND** ( 지우지 않은 같은 조직 글의 폴더 **OR** 내가 1시간 안에 올린 파일 ).
   두 번째 갈래는 글 저장 실패 때 `removeBoardUploads` 가 방금 올린 내 파일을 지우려면 행이 보여야 해서다(202611240001 request-images 와 같은 1시간).
   올리기 · 지우기 정책은 그대로. 로컬(local-sb) 확인: 같은 조직 다른 사람 = 살아 있는 글 첨부만, 올린 사람 = 그것 + 1시간 안 내 파일, 지운 글 · 2시간 전 고아 파일 = 안 보임.
2. **Beds24 수신 기록 보관(`202612070004_beds24_webhook_events_retention`)** — 정리 없이 쌓이던 `beds24_webhook_events` 를 매일(도쿄 04:40) 정리:
   30일 지난 원문(`raw_payload` · `content_type`) 비우기 · 180일 지난 줄 지우기 · 한 번에 각 50,000줄. 함수 `prune_beds24_webhook_events` 는 service_role 만.
   Beds24 를 부르지 않는다(폴링 없음). 저장 원문 20,000자 상한은 2026-11-26 부터 이미 있다(`capRejectedBody`).
3. **`/api/client-errors`** — 횟수 제한(IP 당 10분 60번, `RATE_LIMITS.client_error`)은 2026-12-02 부터 있었다. 이번에 본문 크기를 **읽기 전에** 막는다:
   content-length 가 16KB 를 넘으면 413, 길이를 안 밝힌 본문도 16KB(바이트)를 넘는 순간 읽기를 멈추고 413. 클라이언트(`client-error-report.ts`)는 message 1,000자 · stack 4,000자로 잘라 보낸다.
4. **번역 한도(`202612070005_translation_cap_keep_existing_orgs`)** — 회사별 한도 칸(`organization_settings.translation_monthly_char_cap`)은 2026-12-02 부터 있었지만
   비면 플랫폼 전체(450,000자)라 새 회사 하나가 공용 DeepL 몫을 다 쓸 수 있었다. 이제 비면 회사 몫 100,000자(`DEFAULT_ORG_TRANSLATION_MONTHLY_CHARS`).
   기존 회사는 마이그레이션이 450,000 을 적어 예전 그대로 — **처음 한 번만 · 기준 시각 이전 회사만**(`organizations.created_at < 2026-12-08 00:00 도쿄`,
   회사 id 를 박지 않음). 배포 뒤 다시 돌려도 그 뒤 가입한 회사는 채우지 않는다. 되돌리기 SQL(450000 → null)은 관리자가 일부러 450000 을 적은 회사도 null 로 만든다.
   읽기 실패는 닫힌 쪽: 회사 설정을 못 읽으면 칸이 빈 것으로 봐 100,000자, 회사 사용량을 못 읽으면 플랫폼 전체 사용량을 그 회사 사용량으로 센다(`createTranslationBudget`).
5. **`/admin` 홈** — 회사 없는 세션(플랫폼 관리자, `organization.id = "platform"`)에서 운영 요약(`getDashboardOpsSummary`)을 부르고 실시간 구독을 `"platform"` 으로 열던 것을
   `hasOrganizationContext` 로 막았다(데이터 노출은 없었다 — 쿼리가 uuid 오류로 실패). `/onboarding` 으로 보내지 않는다(플랫폼 관리자 도착 화면이 /admin → 되돌이 고리).

- **운영 반영 순서**: ① `202612070005`(앱 배포 **전** — 새 앱이 먼저 나가면 그 사이 기존 회사가 100,000자로 묶인다. 이 파일만 먼저여도 예전 앱 동작 그대로)
  ② `202612070003` · `202612070004`(아무 때나, 앱과 무관) ③ 앱 배포.
- 테스트: `src/lib/__tests__/security-low-2026-12-07-migrations.test.ts` · `client-errors-route.test.ts` · `admin-home-org-context.test.ts` · `org-settings.test.ts` · `review-translate-hardening.test.ts`.

## 회사별 기능 스위치 `organization_features` (2026-12-07, `202612070006`, D11 · 0-H, 운영 적용 대기)

- RLS 켬. 정책 **select 하나** — `organization_features_select_members`: `organization_id = any ((select public.current_user_active_organization_ids())::uuid[])`(같은 회사 활성 멤버, 자기 회사 행만). insert · update · delete 정책 없음.
- GRANT: **anon · authenticated = 없음**(public 도 revoke) · service_role = 전부. 앱은 서비스 키로만 읽는다 — `organization_settings` L6 과 같은 결정(2026-12-07 리뷰로 authenticated select 회수). select 정책은 나중에 GRANT 를 되돌려도 다른 회사 행이 안 보이게 하는 이중 잠금으로 남긴다. `organization_id` 는 서비스 키로도 못 바꾼다(트리거).
- 앱의 판정은 서버가 서비스 키로 읽어(세션 계산 · cron, 회사 id 로 거름) `session.enabledFeatures` 에 싣는다. **꺼진 기능은 UI 만이 아니라 서버가 막는다** — 페이지 문(redirect), 서버 액션(`forbidden` · 거절, 공용 `src/actions` 는 redirect 없음), cron(`filterOrganizationsWithFeature`), 채용 받기(`resolveRecruitTarget` 거부). 기능 · 경로 목록은 17 §2-7.
- 로컬 확인(2026-12-07, `begin … rollback`): 첫 적용(GRANT 회수 전) — 멤버 = 자기 회사 4줄 · 다른 회사 0줄 / 멤버 update · insert · delete · truncate = permission denied / `organization_id` 바꾸기 = `organization_id cannot be changed` / 모르는 키 = check 위반. 리뷰 반영 뒤 다시 적용(표 지우고 다시 실행) — GRANT 는 postgres · service_role 만 / **authenticated(qa1org) select = permission denied** / anon select = permission denied / service_role select 8줄 · update 됨 / 다시 실행 = INSERT 0 / 한 회사 행을 지운 뒤(그 사이 생긴 새 회사 흉내) 백필 다시 실행 = INSERT 0(표가 비어 있지 않으면 백필 안 함).
- **한계(0-G 후속):** 스위치는 앱 · 서버 액션 단의 문이다. 할 일 · 제안 등 업무 표의 RLS 는 스위치를 모른다 — 꺼진 회사의 구성원이 자기 JWT 로 supabase-js 를 직접 부르면 **자기 회사** 행은 지금처럼 읽고 쓸 수 있다(다른 회사 누출은 없다). 이용 권한을 아는 RLS 는 0-G 에서. 또 스위치를 바꾼 직후 열린 화면의 메뉴는 새로고침 전까지 남는다(서버 액션은 바로 막힘).
- 읽기 오류 규칙: 이용 권한이지 보안 경계가 아니므로 세션은 한 번 더 읽고도 실패하면 네 기능 모두 켬, cron · 받기 API 는 꺼짐이 확인될 때만 닫는다(17 §2-7).
- 켜고 끄기는 지금 플랫폼 운영자 SQL(`07-environment-setup.md`), 화면은 0-G 운영자 콘솔.

## 회사별 건물 `buildings` (2026-12-07) (`202612080001_buildings`, **로컬만 적용 · 운영 적용 대기**, PMS 0-D ①)

- RLS 켬. 정책 `buildings_select_members`(select · authenticated): `organization_id = any ((select public.current_user_active_organization_ids())::uuid[])` — 활성 멤버(알바 포함)는 자기 회사 건물만 읽음.
- GRANT: anon 없음 · authenticated **SELECT 만**(쓰기 정책 없음) · service_role 전부. 고치기는 서버 액션(서비스 역할) + 권한 키 `property_info.edit`(0-D ②·④).
- `properties.building_id` 는 같은 회사 복합 FK — 다른 회사 건물을 가리키면 23503.
- 로컬 확인: 다른 회사 사용자 0줄 · 소속 없음 0줄 · anon 권한 없음 · authenticated insert/update/delete 권한 없음.

- **2026-12-21 새 칸 6개(`202701210101`, 0-D ⑤ S2, 운영 적용 대기)**: `operational_excluded` · `checkin_enabled` · `room_code_style` · `room_code_prefix` · `payroll_summary_code` · `name_aliases`. 정책 · GRANT 변화 없음 — 표 단위 GRANT 만 있어(칸 단위 GRANT 없음) 새 칸도 조직 멤버 읽기 · 서비스 키 쓰기 그대로. 설정 화면 저장은 `property_info.edit`(서버 액션에서 다시 확인) + 조직 범위.
- **2026-12-21 체크인 칸 4개(`202701230101`, 0-D ⑤ S3-1, 운영 적용 대기)**: `guest_link_id` · `whole_unit` · `room_label_aliases` · `extra_names`. 정책 · GRANT 변화 없음(표 단위 GRANT 만 — 조직 멤버 읽기 · 서비스 키 쓰기 그대로, anon 은 못 읽음). `guest_link_id` 는 모든 회사를 통틀어 unique — 주소 `/p/<id>` 만으로 회사 · 건물을 정하려는 것이고, 체크인 앱은 서비스 키로 읽은 뒤 그 줄의 `organization_id` 로만 범위를 정한다(S3-2 · S3-3). 남의 id 를 넣으면 23505 로 쓰이고 있다는 것만 드러난다(공개 값). 로컬 역할 확인: 멤버는 자기 회사 줄만 읽음 · 멤버/anon UPDATE 42501 · anon SELECT 42501(`scripts/dev/0d5-s3-apply-check.sql`).
- **2026-12-21 버린 손님 링크 id(`202701240101`, 0-D ⑤ S3-3, 운영 적용 대기)**: 새 표 `buildings_retired_guest_links` — RLS 켬 · **정책 없음** · anon · authenticated 는 아무 권한도 없음(SELECT · 쓰기 · TRUNCATE 모두 42501) · **service_role 은 SELECT 만**(INSERT · UPDATE · DELETE · TRUNCATE 42501). 줄은 `buildings` 의 security definer 트리거(`buildings_guard_guest_link`, 빈 search_path, 실행 권한 public · anon · authenticated 회수)만 넣는다 → 앱 코드 · 서비스 키로도 기록을 지우거나 고칠 수 없다. 표가 회사에 걸쳐 있지만(버린 id 는 모든 회사가 못 쓴다) 읽는 쪽은 체크인 앱 서버 하나이고 「이 id 가 버린 것인가」만 본다 — 회사 · 건물 칸은 화면에 내보내지 않는다.
  - 링크 다시 만들기 액션(`regenerateGuestLinkAction`): `property_info.edit` **그리고 어드민 단계**(`isOrgAdminTier` — 플랫폼 운영자 · 지원 보기 세션 제외). 매니저는 건물을 고칠 수 있어도 링크는 다시 못 만든다(인쇄한 QR 이 끊기는 일). 서비스 키 + `orgScoped()` — 다른 회사 건물 id 는 `not_found`.
  - 체크인 앱: 주소 · 예약 찾기 요청은 회사를 고르지 못한다 — 링크 id 한 줄(`buildings.guest_link_id`)이 정한 `organization_id` 로 `stays` · `stay_rooms` · `reservations` · `stay_tokens` 읽기 · 쓰기를 모두 좁히고, 잠금 · 횟수 키(HMAC)에도 회사 id 가 들어간다(같은 건물 키를 쓰는 두 회사가 잠금을 같이 쓰지 않는다). 문서 16.
  - 확인(PGlite, 실제 역할): `src/lib/__tests__/buildings-guest-link-retired.test.ts`.

## 2026-12-08 저장소 정리 · announcement-images 비공개 버킷 (`202612080301_announcement_images_private.sql`, **로컬만 적용 · 운영 적용 대기**, PMS 0-F)

버킷 표(2026-12-08 기준, 모두 비공개):

| 버킷 | 공개 | 화면에서 여는 길 | 읽기 범위 |
| --- | --- | --- | --- |
| `request-images` | 아님(2026-11-27) | `/api/request-images/[...path]` | 세션의 선택 회사 = 경로 1칸 + 폴더별 규칙(위 「request-images 비공개 버킷」) |
| `announcement-images` | **아님(2026-12-08)** | `/api/announcement-images/[...path]` | 세션의 선택 회사 = 경로 1칸 + 그 공지(경로 2칸)를 읽을 수 있는 사람 |
| `board-attachments` · `checkin-documents` · `guest-message-media` · `recruit-resumes` · `staff-documents` · `transport-receipts` | 아님 | 각 기능의 서버 서명 주소 | 각 기능 문서 |

- **버킷**: `announcement-images` 를 `public = false` 로(`buckets.public` 한 칸만). 예전엔 공지 사진 공개 주소만 알면 로그인 없이 누구나 열었다.
  `202605100003` 의 upsert(`public = true`)는 다시 돌리지 않는다. 올리기 INSERT 정책 그대로, **읽기(SELECT) 정책은 더하지 않는다** — 브라우저는 올리기만 하고
  고아 정리 · 서명은 service role 이 한다(공개 시절에도 SELECT 정책은 없었다).
- **저장 주소 그대로**: `announcements.image_urls` = `…/storage/v1/object/public/announcement-images/{조직}/{공지}/{파일}`. 서버 검사(`parseAnnouncementImagePath` ·
  `extractStoragePath`) · 고아 정리가 이 모양을 문자열로 본다.
- **화면**: `requestImageSrc()` 가 이 버킷의 공개 · 서명 · authenticated 주소를 `/api/announcement-images/{경로}` 로 바꾼다(버킷 안 경로만 받은 값은 지금처럼 request-images).
  `RequestImage` 는 두 라우트 모두 `unoptimized`(`isPrivateImageRoute`). 공지 사진을 그리는 곳: 모바일 공지 상세 · 팝업(`AnnouncementImageGrid`) · PC 공지 목록 썸네일 ·
  사진 보기 · 작성기 기존 사진 미리 보기 · 사진 크게 보기(`image-lightbox`). 앱 다리(`isRequestImageLink`)도 두 라우트를 `?as=json` 으로 연다.
- **라우트 `GET /api/announcement-images/[...path]`**: 경로 3칸 = uuid · uuid · 파일 이름(공지 저장 검사와 같은 `^[A-Za-z0-9][A-Za-z0-9_.-]*[A-Za-z0-9]$` 3~160자) —
  `.` · `..` · 인코딩된 `/` · 칸 수가 다르면 400. 로그인 안 함 401 · 경로 1칸 ≠ 세션의 선택 회사 403(플랫폼 전용 세션 포함) · 서명 실패 404.
  **공지 읽기 판정**(독립 검사 2026-12-08 — 같은 회사 알바가 대상 밖 · 임시 저장 · 보관 공지 사진을 열던 것 막음): 경로 2칸 공지를 **그 회사 안에서** service role 로 읽어
  기존 규칙을 그대로 쓴다(새 규칙 없음, RLS `members can read announcements` 와 같은 결과) — 게시 중 = `filterAnnouncementsByTargetVisibility`(`src/lib/announcements.ts`, 모바일 목록 · 상세)
  통과 또는 `announcement.create` · `announcement.manage`(관리 콘솔은 게시 중 공지를 모두 보여 줌) · 임시 저장 · 보관 = `canSeeConsoleAnnouncement`(`src/lib/admin-announcements.ts` —
  작성자 · `announcement.manage` · 플랫폼 관리자) · 줄이 아직 없음(작성 중 미리 보기 — 다른 회사 공지 id 도 이쪽) = `announcement.create` 또는 플랫폼 관리자. 공지 조회 실패 403(모르면 막기).
  통과하면 service role `createSignedUrl`(300초) → 302 · `private, no-store`(회사 바꾸기 · 로그아웃 · 대상 바뀜 뒤 남은 302 로 열리지 않게) · `Referrer-Policy: no-referrer`. `?as=json` 은 request-images 와 같다. 오류는 `no-store`.
- **앱 밖으로 나가는 주소 없음**(2026-12-08 확인): 공지 알림(푸시 · 인앱) 내용은 id · 제목 · 보낸 사람 · 종류뿐, Slack 공지 줄 · 활동 로그도 제목만. 메일에 공지 사진 없음.
- **`getPublicUrl()` 정리**: 저장 주소 만들기를 `src/lib/storage-public-url.ts`(`storagePublicObjectUrl` · `requireStoragePublicObjectUrl`) 하나로 —
  `complaints.ts` 두 곳 · `bug-reports.ts` · `board.ts` · `request-image-upload.ts` · 공지 작성기. `task-images.ts` 의 `canonicalRequestImageUrl` 도 같은 함수.
  supabase-js `getPublicUrl()` 과 글자까지 같다(`encodeURI` · 앞 `/` 제거 — `svg+xml` 의 `+` 그대로), 실제 supabase-js 와 비교하는 테스트가 고정한다.
  올리는 곳은 모두 **주소를 먼저 만들고 올린다**(기준 주소 env 가 없으면 올리기 전에 실패 — 주인 없는 파일이 남지 않게).
  `task-images.ts` 기준 주소는 예전 origin 만 → 경로 포함 전체 주소로 바뀌었다 — 업로드가 저장하는 주소와 글자까지 맞추려는 것(의도).
- **운영 적용 순서**: ① 앱 코드 배포(공개 버킷인 동안에도 라우트로 그대로 보인다) → ② 대시보드 SQL 편집기에서 `202612080301` 실행 →
  ③ 예전 공개 주소가 막히는지 확인(`…/object/public/announcement-images/…` → 400 「Bucket not found」, 앱 공지 사진은 그대로). SQL 이 먼저 가면 그 사이 사진이 안 보인다.
  로컬 확인(2026-12-08): 적용 전 공개 주소 200 → 적용 후 400, 서명 주소 200.
- 테스트: `storage-public-url.test.ts`(supabase-js 와 문자열 비교 · 서버 검사 통과) · `announcement-images-route.test.ts`(401 · 다른 회사 403 · `platform` 403 · `..` 400 · 404 · JSON) ·
  `request-image-src.test.ts` · `request-images-route.test.ts`(세션 회사 아니면 멤버여도 403 · 버그 사진 다른 회사 `bug.review` 403) · `native/__tests__/request-image-link.test.ts`.

## 2026-12-08 선택한 회사 덧대기 (`202612080201_selected_org_helper.sql` · `202612080202_selected_org_restrictive_1.sql`, **로컬만 적용 · 운영 적용 대기**, PMS 0-F 안 C)

- **왜**: 소속 RLS(`current_user_active_organization_ids()`)는 내가 속한 회사 전부를 연다. 두 회사에 속한 사람의 요청에서 앱이 조직 조건을 빠뜨리면 섞인다 —
  DB 에서 한 겹 더 「지금 고른 회사 하나」로 좁힌다. 악의적 사용자 방어가 아니라 **앱 버그 방어**(머리말을 빼면 지금처럼 소속 전부, 소속 밖은 절대 못 엶).
- **도우미 `selected_organization_ids()`**(SECURITY DEFINER · `search_path = ''` · stable, 실행 권한 authenticated · service_role — anon · public 회수):
  PostgREST `current_setting('request.headers', true)` 의 `x-foldy-org` 를 읽어 ① 없음 · 빈 값 → 소속 전부 ② 내 활성 소속 uuid → 그 회사 하나
  ③ 플랫폼 관리자 + `organizations` 에 있는 uuid → 그 회사 하나 ④ 그 밖(소속 아님 · 없는 회사 · uuid 아님 · JSON 깨짐) → 빈 배열.
  머리말 읽기는 `selected_organization_header_raw()` 한 곳, 「머리말 있음」 판정은 `selected_organization_header_present()`(값이 있거나 JSON 이 깨지면 참) — 둘 다 `search_path = ''`, 같은 실행 권한.
- **정책**: 1차 15표마다 `"org selected: <표>"` — `as restrictive for all to authenticated`, using · with check 같은 조건
  `organization_id = any((select public.selected_organization_ids())::uuid[]) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present()))`.
  기존 permissive 정책과 AND — 넓히지 못한다. **플랫폼 관리자도 머리말이 있으면 그 회사 하나**(개발자 계정은 고객 회사 멤버이기도 함 — 2026-12-08 독립 검사), 머리말 없는 플랫폼 세션은 지금처럼 전부.
  `(select …)` 로 감싸 쿼리당 한 번(EXPLAIN InitPlan loops=1).
  - 표: `reservations` · `reservation_internal_notes` · `guest_conversations` · `guest_messages` · `guest_message_outbox` · `customer_complaints` · `lost_items` ·
    `staff_id_documents` · `job_applications` · `attendance_sessions` · `attendance_breaks` · `attendance_correction_requests` · `attendance_month_snapshots` ·
    `attendance_pay_allowances` · `hourly_rate_history`.
  - 뺀 것: 급여 · 계좌 8표 · `checkin` 스키마 — 사용자 역할 권한 자체가 없다(서버 키만, RLS 가 닿지 않음). 가드가 뒤 마이그레이션에서 권한이 다시 생기면 실패.
- **앱**: `getSessionSupabaseClient(session)`(`src/lib/supabase/server.ts`) 이 세션 회사를 머리말로 싣는다. 1차 표를 사용자 권한으로 읽는 서버 코드는 이것만(가드
  `selected-org-rls.test.ts`). 플랫폼 전용 세션 · 브라우저 클라이언트 · 실시간 · 저장소 요청은 머리말이 없어 지금 동작 그대로. 서비스 롤은 RLS 를 건너뛰므로 무관(0-F 앱 장치가 막음).
- **로컬 시험(2026-12-08)**: 두 회사 사용자 — 머리말 없음 A+B · A → A 만 · B → B 만 · 다른 uuid · `x` → 0줄. 머리말 A 로 B 줄 update/delete 0줄 · A 줄을 B 로 옮기기 · B 에 insert 는 42501.
  한 회사 사용자 B 머리말 → 0줄. PostgREST 실제 요청(`/rest/v1/reservations`)도 같은 결과.
  플랫폼 관리자(두 회사 멤버 · 한 회사 멤버 둘 다): 머리말 없음 → 전부 · A → A 만 · 소속 아닌 있는 회사 B → B 만 · 없는 uuid · `x` · 깨진 JSON → 0줄,
  머리말 A 로 B 줄 update · delete 0줄 · B 에 insert 거부 · 머리말 없으면 B update · insert 됨(지금 그대로).
- **효과가 없는 길**: 브라우저 클라이언트 · 실시간 · 저장소 요청은 머리말이 없어 이 덧대기가 아무것도 좁히지 않는다(앱 장치에 의존). 다음 차례 표 목록은 문서 17 §3-4.
- **되돌리기**: 0202 정책 drop → 0201 함수 drop(파일 머리 주석). 「머리말 없으면 거부」로 뒤집기는 L4(별도 결정).

## 2026-12-08 0-G G1 — 회사 권한 키 · 운영자 분리 (`202612080401_g1_company_capabilities.sql`, 로컬만 적용 · 운영 적용 대기)

- **새 키 5개**(개인 부여 가능 · 개인 차단 불가 · `platform_bypass` true, 기본 대표 · 전무 — `suggestion.manage_any` 만 **기본 역할 없음(개인 부여만, D1 2026-12-09)**): `board.edit_any`(게시판 남의 글 · 댓글 고치기) ·
  `complaint.edit_any`(접수 단계 지난 불만 · 남의 댓글 고치기) · `task.manage_any`(남의 할 일 · 프로젝트 보기 · 고치기 · 완료 · 삭제) ·
  `suggestion.manage_any`(모든 제안 보기 · 상태 · 댓글) · `attendance.correction_takeover`(남이 잡은 근태 정정 넘겨받기, D2 2026-12-09). 키 재사용 규칙: 기본 역할이 {대표, 전무} 안인 키만 재사용(`attendance.manage` · `cleaning.assign_swap`).
- **G-D8 규칙(2026-12-09)**: 어드민(대표 · 전무) = 자기 회사에서 **모든 키 기본**, 예외는 `suggestion.manage_any` 하나(개인 부여만). 새 키는 레지스트리 `roles` 에 owner · senior_managing_director 를 둘 다 적는다 — 가드 테스트 `capability-registry.test.ts` 「G-D8」(예외 목록도 고정). 이 규칙으로 `board.moderate` 에 전무를 명시(판정기는 원래 owner 를 물려줌, 운영 줄은 0401 이 넣음).
- **G-D1(운영자)**: 운영자는 **활성 멤버인 회사 안에서만** 모든 키를 갖는다(다른 회사는 비상 접근). G1 은 아직 TS 판정 `platformOperator && platformBypass` 를 그대로 두고, G2 에서 `has_capability` 와 함께 「운영자 + 활성 멤버」로 바꾼다(이번엔 구현 안 함).
- **대표 · 전무 기본 추가**: `automation.manage` · `cleaning.assign_swap` · `property_room_manage` (예전엔 개발자만이었다).
- 시드: `capability_policies` 5줄 upsert · `capability_roles` 7키 × owner/SMD(`on conflict do nothing`, `suggestion.manage_any` 빼고 `attendance.correction_takeover` 넣음 — 예전 판이 넣은 `suggestion.manage_any` 역할 줄 · tasks UPDATE/DELETE 정책은 지운다). 기반 마이그레이션 202609100001 의 생성 블록도 같이 갱신(레지스트리 테스트가 비교).
- **RLS(허용 정책 추가만, 지우는 것 없음)** — 앱이 세션 클라이언트로 **읽는** 곳만. 쓰기는 모두 service role 이라 정책이 필요 없다(§4-4 표):
  - `suggestion.manage_any` → `staff_suggestions` · `staff_suggestion_comments` · `staff_suggestion_events` · `staff_suggestion_references` SELECT.
  - `task.manage_any` → `tasks` SELECT, `task_occurrence_state` · `task_occurrence_order` · `projects` SELECT,
    `task_participants` · `task_updates`(tasks 를 거쳐) · `project_participants` · `project_sections`(projects 를 거쳐) SELECT.
  - 모두 `organization_id = any ((select public.capability_organization_ids('키'))::uuid[])` — InitPlan 한 번.
  - 불만(`complaint.edit_any`) · 게시판(`board.edit_any`)은 읽기가 이미 멤버 전체, 쓰기는 service role — RLS 변경 없음.
- **§4-4 세션 클라이언트로 쓰는 곳**: `reservation_internal_notes` 하나뿐(이번 키와 무관, 새 정책 필요 없음).
- 운영자 이전 SQL 두 개(`scripts/dev/0g-move-operators-{1-grant,2-deactivate}.sql`) — 순서 · 확인은 문서 07 「플랫폼 운영자」.
  로컬 확인: 운영자 3명(대표 · 사무 · 알바, Demo Stay)에 ① → ② 뒤 `has_capability` 54키 × 3명 전후 차이 0. RLS 로 보이는 행 수(143표) 차이는
  다른 회사 줄(`organizations` · `memberships` · `profiles` 각 1)과 운영자 전용 표(`platform_admins` · `beds24_sync_locks`)뿐, 사무 · 알바 운영자는
  `membership_permission_overrides` 를 못 읽게 된다(앱은 이 표를 모두 service role 로 읽어 영향 없음).
- **앱 게이트 옮긴 표(17e §5-1)** — 예전 `developer_super_admin` 역할 갈래가 간 곳:

  | 자리 | 이제 |
  | --- | --- |
  | 회사 설정 화면 · 액션(`admin/settings` · `organization`, 각 화면의 `showOrganization`) | 세션 `platformOperator`(G5 에서 `/ops` 로) |
  | 정정 요청 검토 · 승인 · 반려 | `attendance.manage` |
  | 정정 요청 넘겨받기(남이 잡은 `in_review` 승인 · 반려) | `attendance.correction_takeover`(대표 · 전무 기본, D2 2026-12-09) — 없으면 forbidden |
  | 자기 정정 요청 승인 · 반려 · 넘겨받기 | 키와 상관없이 거절(`forbidden`, 자기 승인 없앰) |
  | 수동 정정 · 수기 입력이 대기 정정 요청 자동 닫기 | 같은 판정(`decideCorrectionReview`, `lib/attendance-correction-close.ts`) — 자기 요청 · 남이 잡은 요청(넘겨받기 키 없음)은 닫지 않고 열어 둠, 근무 저장은 그대로 |
  | 게시판 남의 글 · 댓글 고치기 | `board.edit_any` |
  | 할 일 · 프로젝트 남의 것(`lib/tasks.ts` `TaskViewer.canManageAny`) | `task.manage_any` |
  | 남이 시작한 청소 취소 | `cleaning.assign_swap` |
  | 불만 접수 지난 건 · 남의 댓글 고치기 | `complaint.edit_any` |
  | 제안 전체 보기 · 상태 · 댓글 | `suggestion.manage_any`(기본 역할 없음 — 개인 부여만) |
  | 버그 신고 검토 · 사진 경로 · 공지 운영자 표시 | 세션 `platformOperator` |
  | 초대 코드 회사 목록(`listManageableOrganizations`) | 운영자도 「모든 회사」 없음 — 활성 멤버 회사 중 `canManageUsersInOrg` 가 참인 곳만(G1 재검토 3, 2026-12-09). 멤버십 없는 운영자는 빈 목록 |
  | 연차 승인 | `leave.approve`(운영자라도 키가 없으면 forbidden) |
  | 직원 서류 검토 · 인쇄 | 검토 권한 + **본인 제외**(`canReviewStaffDocumentOf`, 41 R-G8) |
  | 급여 계좌 확인 | ~~`isOrgTopAdmin`(대표 · 전무)~~ → 본인 계좌는 그 회사 어드민 단계(`isOrgAdminTier`, 0-J J3c) |
  | 활동 로그 IP · 기기 | ~~대표만~~ → 그 회사 어드민 단계(`canSeeActivityNetworkDetails`, 0-J J3c — 지원 보기는 단계가 없어 못 봄) |
  | `user.manage` 개인 위임(`developerOnly`) | **대표 또는 그 회사 활성 멤버인 운영자(G1; G2 가 운영자+활성 멤버 규칙으로 바꿈)** — 세션 회사 기준 `canDelegateOwnerOnlyKeys`(0-J J3c 에서 지움 — 부르는 곳 없음)(`actorCanDelegateOwnerOnlyKeysInOrg`), 부여 · 회수 둘 다. 전무 · 위임받은 사람 불가 |

  지운 도우미: `isPlatformDeveloper` · `isOrgTopAdminOrPlatform` · `isOwnerOrPlatformDeveloper` · `src/lib/platform-developers.ts`(목록에서 개발자 바꿔 그리기).
  가드 테스트: `no-platform-organization-id.test.ts`(코드에 회사 id 「platform」 비교가 다시 생기지 않게).

## 2026-12-09 0-G G2 — DB 차단: 운영자 통과 끄기 (`202612090101` ~ `202612090108`, **운영 적용 2026-12-09** · 코드 `e112f114`)

설계: `docs/engineering/17-appendix/17e-0G.md` §G2 · 표 묶음 · 결정 G-D1.

- **`has_capability(org, user, key)`** (`0101`, `security definer` · `search_path ''`): 판정 순서 ① 그 회사 활성 멤버십이 없으면 거짓 ② **활성 운영자(`platform_admins.is_active`) + 그 회사 활성 멤버 → 모든 키 참**(G-D1) ③ 개인 차단 && 역할이 `owner` · `senior_managing_director` 가 아니면 거짓 ④ 개인 부여 → 참 ⑤ 역할 기본(`capability_roles`, 전무 → 대표 몫 포함). **멤버가 아닌 회사에서 운영자는 아무 키도 없다**(예전 `platform_bypass` 통과 삭제 — 남의 회사 비상 열람은 G3 `has_platform_access`). 차단이 안 듣는 역할(DB) = `owner` · `senior_managing_director` 둘뿐, DB 역할 목록에 `developer_super_admin` 은 없다.
- `capability_policies.platform_bypass` 전부 `false` · 칼럼 기본값 `false`. 판정에 더는 쓰지 않는다(칼럼은 다음 정리 때 삭제, 17e §5). TS 레지스트리 `platformBypass` 값은 시드 생성 대조(`202609100001` 생성 구간) 때문에 그대로 두었다 — DB 최종 값은 `0101` 의 update 가 정한다.
- 도우미 4(`can_view_payroll` · `can_manage_attendance_payroll` · `is_leave_approver` · `can_manage_transport`) · 트리거 함수 4(`enforce_lost_item_processing` · `enforce_maintenance_report_processing` · `enforce_order_request_insert` · `enforce_order_request_processing`)에서 `is_platform_admin()` 갈래 삭제. `read_profile` = **본인만**(`202612090108` 고침 — 0101 의 「같은 회사 멤버」 갈래는 동료 전체 프로필 회귀였다). `selected_organization_ids()` = 운영자 갈래 없음 — 머리말 `x-foldy-org` 가 멤버가 아닌 회사를 가리키면 빈 배열(0-F 안 C RESTRICTIVE 15표가 그 회사 줄을 하나도 안 보여 줌, R-G7).
- 정책: 플랫폼 갈래가 있던 정책 125개 중 **110개 갈래 삭제**(없앨 것 80 · G3 비상 열람으로 넘길 것 30 — 지금은 갈래만 빠짐). 다시 만듦 85 · 통째 삭제 10(R-G2 — 「platform admins can manage …」 ALL 정책만 있던 숙소 · 판매 · 방 연결 표; 앱 쓰기는 모두 service role 이라 세션 쓰기 길이 없어 회사 권한 정책을 더하지 않음) · RESTRICTIVE 「org selected」 15개는 `organization_id = any(selected_organization_ids())` 만으로 다시 만듦. 정책 이름의 「platform admins」 글자는 그대로 둠.
- **`202612090108` 독립 검사 고침**: `membership_permission_overrides` 읽기 = `has_capability(organization_id, auth.uid(), 'permission.manage')`(어드민 · 멤버인 운영자) · `organizations` UPDATE 운영자 갈래 삭제(USING · WITH CHECK — 남의 회사 이름 · 상태 바꾸기 막음). 운영자 회사 간 통과 제거 — KEEP(organizations SELECT 등) · REPLACE 8개는 G3 에서.
- **남은 플랫폼 갈래 14개(의도)**: KEEP 6 — `organizations` 2(읽기 · 만들기) · `platform_admins` 2 · `beds24_sync_locks` 2 (2026-12-14 `202612240201` 이 `platform_admins` 쓰기 정책을 지워 **KEEP 5 · `platform_admins` 1(읽기)**) / REPLACE 8(G3 에서 `has_platform_access` 로) — `auto_message_runs` · `beds24_block_logs` · `beds24_price_jobs` · `beds24_webhook_events` 2 · `guest_message_backfill_state` · `guest_message_channel_state` · `price_change_logs`.
- 사진 저장소 「org members can upload/delete request images」는 `0107` 이 운영자 갈래만 빼고 다시 만듦(`public.request_image_folder_allows(` 그대로) — 가드 `request-image-folders-policy.test.ts` 의 「마지막 정의 파일」을 `0107` 로 옮김.
- **알려진 한계**: 공지 `target_roles` 는 역할 이름 판정이라 G-D1 로 넓어지지 않는다 — 0-J 2차 J4 로 넘김(`request_image_folder_allows` 는 `p_role` 을 안 써 영향 없음). 플랫폼 일(설정 `updateOrganization` · `deleteOrganization` · 모든 회사 목록)은 service role + `platformOperator` 문 예외 — G5 `/ops` 로 옮김. `bug_reports` · `audit_logs` 의 운영자 회사 밖 읽기는 G3 까지 없음.
- 확인: `scripts/dev/0g-g2-apply-check.sql`(읽기 전용, 적용 전 `before` · 뒤 `after` — 남은 갈래 14 · public 함수 운영자 참조는 허용 4개뿐 · `platform_bypass` 기본값 false · `has_capability` 가 읽지 않음. 시드를 다시 만들어 값이 true 로 돌아와도 판정 미사용이면 통과, Q1) · `scripts/dev/g2-parity-check.sql`(DB ↔ TS 256칸, rollback — 로컬 0 어긋남, 예전 함수는 64 어긋남 = 멤버 아닌 회사의 운영자).

## 2026-12-09 0-G G3 — 비상 접근(읽기만) · 운영용 함수 (`202612100101` ~ `0107`, **운영 반영 끝 2026-12-09 · 코드 `99e3ce09`**)

설계: `docs/engineering/17-appendix/17e-0G.md` §4 · §6 · 「G3 DB」.

- **표 `platform_access_grants`**: RLS 켜짐 · `authenticated`/`anon` 에 INSERT · UPDATE · DELETE · TRUNCATE 없음(쓰기는 함수만). 읽기 = 요청한 운영자 본인 ·
  그 회사 owner(`is_organization_owner` — 활성 `owner` 역할만, 전무 아님 · G-D2). owner 는 **자기가 owner 인 회사의 줄만** 본다(두 회사 owner 면 두 회사 줄). 함수(모두 `security definer` · `search_path ''` · public/anon 실행 회수):
  `request_platform_access(target_organization_id, access_reason)`(활성 운영자, 열린 줄 하나 — 겹치면 23505) · `decide_platform_access(grant_id, approve)`(그 회사 owner 만 — 전무 42501,
  운영자 본인 승인 42501) · `revoke_platform_access(grant_id)`(그 회사 owner · 요청 운영자 본인, 전무 42501) · `is_organization_owner(target_organization_id)` · `has_platform_access(target_organization_id)` · `platform_access_organization_ids()` ·
  `current_platform_access(org)` → `(grant_id, expires_at)` · `log_platform_access_view(…)` → boolean.
- **판정 `has_platform_access`**: `is_platform_admin()` AND 본인 grant 가 그 회사 · `approved` · `revoked_at is null` · `now() < expires_at`. 만료는 시각 비교로 바로 닫힘.
- **갈래는 SELECT 에만**: SELECT 정책 81개 = `0102` 28(public 26표 26 + storage `guest-message-media` 읽기 + `realtime.messages` 손님 메시지 라이브) + `0103` 53(REMOVE 41표) — public 79 · 표 67(26 + 41)에
  `or organization_id = any ((select public.platform_access_organization_ids())::uuid[])` — initplan 한 번(줄마다 함수 부르지 않음, 2026-12-09 Q10).
  부모 EXISTS 표 · storage(경로 첫 칸) · realtime(topic) 도 같은 꼴. `has_platform_access` 는 함수로만 남는다(정책 식엔 없음). 쓰기 정책 · 쓰기 함수에는 없다 → 승인 중에도 UPDATE 0줄 · INSERT/DELETE 42501(로컬 시험).
- **비밀 칸 표는 갈래 없음(R2)**: `attendance_qr_tokens`(QR 토큰 원문) · `attendance_trusted_devices`(`token_hash`) · `property_operation_infos`(건물 공용 출입 번호 · 와이파이 — 방 번호 `room_access` 는 E0g 부터 늘 `[]`, 저장소 `access_codes` + Vault)는
  원래 정책 그대로 — 승인 중 운영자도 0줄(로컬 시험). 판단 · 남긴 표 목록은 17e §4-5. 확인 항목 `secret_tables_with_branch = ''`.
- **스팸 막기(R3)**: `request_platform_access` 는 운영자 × 회사 24시간 안 5번까지(넘으면 errcode `PA429` · `platform_access: daily request limit reached`).
  `log_platform_access_view` 는 경로가 `^/(admin|mobile)(/[A-Za-z0-9._~/-]*)?$`(`%` 없음 — 인코딩으로 중복 막기 피하기 차단, 3차) · 300자 이하(넘으면 거부) · surface = 경로 첫 칸 · 화면 종류가 허용 목록(`src/app/admin` · `src/app/mobile`
  첫 폴더 + `home`, 가드 테스트로 대조)일 때만, 같은 grant + 경로는 10분에 한 줄(`pg_advisory_xact_lock` + 부분 색인 `audit_logs_platform_access_view_dedupe_idx`,
  이미 있으면 넣지 않고 true). 아니면 false · 기록 없음.
- **표 권한(R5)**: `platform_access_grants` 는 authenticated · anon 에 INSERT · UPDATE · DELETE · TRUNCATE · TRIGGER · REFERENCES 없음(SELECT 만, RLS 로 거름).
- **머리말 회사**: `selected_organization_ids()` 가 `platform_access_organization_ids()` 를 포함 — 0-F 선택 restrictive 15표에서 머리말을 비상 회사로 두면 읽힘,
  승인 없는 회사를 머리말에 넣어도 0줄.
- **DB 에 한국어 없음(Q9)**: `platform_access` 기록의 `actor_name` · `target_label` = 운영자 이름만, `metadata.target_kind = 'foldy_support'`,
  운영자가 한 줄(요청 · 운영자 닫기 · 화면 보기)은 `metadata.actor_kind = 'foldy_support'`(칸 `audit_logs.actor_kind` 는 `'user'` 그대로). 「Foldy 운영팀 · 이름」은 화면 i18n.
- **`audit_logs`**: 운영자는 새 읽기 갈래 「본인 grant 의 `platform_access` 기록만」. 회사 쪽은 기존 `activity_log.view`(기능 `platform_access` · staff 2년 · 민감 아님).
  화면 기록은 `log_platform_access_view` 로만(운영자 INSERT 정책 없음 · 직접 INSERT 42501).
- **REPLACE**: `beds24_block_logs` · `beds24_price_jobs` · `price_change_logs` 운영자 정책 삭제, `beds24_webhook_events` 정책 0(RLS 켜짐 → service role 만 ·
  anon · 회사 owner 0줄 확인), `auto_message_runs` · `guest_message_backfill_state` · `guest_message_channel_state` 읽기 = 회사 권한만.
  **표 권한(`0107`, Q7)**: 이 네 beds24 · 가격 표는 anon 권한 0, authenticated 는 INSERT · UPDATE · DELETE · TRUNCATE · REFERENCES · TRIGGER 0(쓰기는 모두 service role —
  `webhook-events.ts` · `price-job-*` · `block-log.ts` ← `src/actions/ops-calendar.ts` service client · `room-rates-sync.ts`). SELECT 는 읽기 정책이 있는
  `beds24_price_jobs` · `beds24_block_logs` · `price_change_logs` 만, `beds24_webhook_events` 는 authenticated SELECT 도 없음(세션 읽기 42501). RLS 는 TRUNCATE 를 거르지 않아서
  (전엔 로그인만 하면 표를 비울 수 있었다).
  운영자에겐 `ops_organizations_overview()` · `ops_integration_health(org)` · `ops_job_health(org)` · `ops_usage_counts(org)` — 칸 고정(이름 · 연락처 · 본문 · 토큰 없음),
  운영자 아니면 42501.
- **`bug_reports`**: /ops(G5) service role 로 읽음, RLS 운영자 갈래 없음(Q1 = B). 사진 라우트(`src/app/api/request-images/[...path]/route.ts`)의 운영자 문은
  `bug-reports` 폴더 · 같은 회사 신고 줄이 있을 때만.
- **남은 운영자 갈래 = KEEP 5**(`organizations` 2 · `platform_admins` 1(읽기) · `beds24_sync_locks` 2 — 2026-12-14 `202612240201` 이 쓰기 정책 「platform admins can manage platform admins」를 지움). 가드 `src/lib/__tests__/g3-platform-access-migrations.test.ts` ·
  확인 `scripts/dev/0g-g3-apply-check.sql`.
- **SELECT 때 DB 쓰기 없음**: SELECT · ALL 정책 식에 volatile 함수 0개(로컬 조회) — 화면 GET 의 부수 쓰기는 앱(TS) 쪽 문제.

## 2026-12-09 0-G G4 — Foldy 안내 `platform_notices` (`202612110101`, 운영 반영 끝 2026-12-10 · 코드 `4f24df65`)

설계: `docs/engineering/17-appendix/17e-0G.md` §7 · 「G4 DB」.

- RLS 켜짐. `anon` 권한 전부 회수 · `authenticated` 의 TRUNCATE · REFERENCES · TRIGGER 회수. 표 단위는 SELECT · INSERT · DELETE 만이고 **UPDATE 는 칸 단위**(`title_*` · `body_*` · `severity` · `starts_at` · `ends_at` — `created_by` · `created_at` · `updated_*` 는 못 바꿈, 시도하면 42501). 트리거 `platform_notices_set_audit` 가 INSERT/UPDATE 때 `updated_at` · `updated_by` 를 채우고 UPDATE 에서 `created_*` 를 원래 값으로 되돌린다.
- **읽기(SELECT)**: 로그인한 누구나 **기간 안**(`starts_at <= now() and now() < ends_at`)인 줄만, 플랫폼 운영자(`is_platform_admin()`)는 전부(예약 · 지난 안내 포함). `(select is_platform_admin())` initplan.
- **쓰기 3개(INSERT · UPDATE · DELETE)**: `is_platform_admin()` 만. INSERT 는 `created_by = auth.uid()` 도 요구(남의 이름으로 못 씀). 회사 멤버 역할 · 권한 키 · 비상 접근(break-glass)과 무관 — 회사 데이터가 아니다.
- 서버 액션(`src/app/ops/notice-actions.ts` — 만들기 · 고치기 · 지우기)은 로그인한 사람이 활성 운영자인지 먼저 확인(아니면 `forbidden`)하고 **사용자 클라이언트**로 써서 위 정책이 한 번 더 막는다(service role 안 씀).
- 회사 화면 띠 읽기는 사용자 클라이언트(RLS) — 닫기는 브라우저 `localStorage`(키 `foldy.platformNotice.dismissed.<id>.<updated_at>` — 고치면 다시 보임 · 지금 없는 안내의 예전 키는 청소), 사람별 DB 표 없음.
- 확인: `scripts/dev/0g-g4-apply-check.sql`(읽기 전용 · 임시 표 · 정책 4개 `qual`/`with_check` 와 CHECK 정의를 기대 문자열과 **정확히** 비교 · 칸 단위 UPDATE 목록) · `scripts/dev/0g-g4-role-sim.sql`(로컬 · begin…rollback · 31단계: 직원/멤버/멤버십 있는 운영자/멤버십 없는 운영자/anon · `created_by` 바꾸기 42501 · CHECK 23514).
- 지킴이: `src/lib/__tests__/g4-platform-notices-migration.test.ts` 가 마이그레이션 문장 30개를 공백만 정리해 정확히 비교(`or true` · `grant all` · 길이 100000 · `disable row level security` 등 넓히기 11가지를 일부러 넣어 모두 깨짐을 확인).

## 2026-12-10 0-J J1 — `capability_tiers` · `has_tier_capability` (`202612120101`, 커밋 전 · 로컬만 적용)

설계: `docs/engineering/17-appendix/17f-0J-roles.md` §3-1 · §5 J1. **아무 RLS 정책도 아직 새 함수를 부르지 않는다**(J4 에서 30개를 옮김) — 지금 판정은 `has_capability` 그대로.

- **`capability_tiers`**: RLS 켜짐. 정책 하나 「capability tiers: readable by signed-in users」 = `for select to authenticated using (true)`(제품 공통 자료 — `capability_roles` 와 같은 성격).
  `anon` 권한 전부 회수 · `authenticated` 는 SELECT 만(INSERT · UPDATE · DELETE · TRUNCATE · REFERENCES · TRIGGER 회수) · `service_role` 전부. 쓰기는 마이그레이션만.
- **`has_tier_capability(p_org, p_user, p_key)`**: `stable` · `security definer` · `set search_path = ''` · EXECUTE 는 `authenticated` · `service_role` 만(`public` · `anon` 회수).
  로그인 사용자는 **자기 자신만** 물을 수 있다(`auth.uid() is null or p_user = auth.uid()` — `has_capability` 와 같음, 남의 단계를 물으면 거짓).
  판정: (활성 운영자 **그리고** 그 회사 활성 멤버) 또는 (그 회사 **활성** 멤버십의 `tier` 가 `capability_tiers` 에 그 키를 가짐). 단계 null = 거짓.
- `has_capability` · 기존 정책 · `capability_roles` 기존 줄 · `membership_permission_overrides` 는 바뀌지 않음(apply-check 가 함수 · 정책 지문으로 확인).
- 참고(바꾸지 않음): 지금 `has_capability` 는 `anon` 에도 EXECUTE 가 있다(옛날부터). auth.uid() 가 null 이라 「자기 자신만」 조건을 그냥 통과하지만, anon 은 회사 멤버가 아니라
  역할 줄로는 열리지 않는다. 다만 회사 · 사람 uuid 를 알면 로그인 없이 **그 사람이 그 회사 멤버인지 · 키가 있는지를 물어볼 수 있다**(정보 노출) —
  보안 남은 작업 후보, J6 에서 anon EXECUTE 회수 검토(17f §7 R-J5). 새 `has_tier_capability` 는 처음부터 anon · public 실행 없음.
- 확인: `scripts/dev/0j-j1-apply-check.sql`(쓰기 없음 · 세션 임시 표만 · 적용 전 · 뒤 두 번 돌려 지문이 같은지 비교 — 적힌 md5 는 로컬 값) ·
  `scripts/dev/0j-j1-role-sim.sql`(로컬 · begin…rollback · 31칸 — 단계별 대표 키 19 · 비활성 · 다른 회사 · 단계 null · 없는 키 ·
  운영자 56키가 `has_capability` 와 같음 · 운영자 비멤버 거짓 · 운영자 + 비활성(suspended) 멤버십 = 두 함수 모두 거짓 · 로그인 사용자 본인만 · anon 실행 거부).
- 지킴이: `src/lib/__tests__/j1-capability-tiers.test.ts`(시드 = `TIER_CAPABILITIES` 정확히 · 마이그레이션 모양 · 함수 본문(개인 부여 표 안 봄 · 활성 멤버십 · 활성 운영자) · 시드 구간 밖 넣기 없음 · 쓰기 grant 없음 · 주석 밖 한글 없음(Q9) —
  변형 16가지를 일부러 넣어 모두 깨짐 확인) ·
  `capability-registry.test.ts` 「뒤 마이그레이션 시드 키」(옛 생성 구간 `202609100001` 은 고치지 않고, 그 뒤 키는 자기 마이그레이션에 정책 · 역할 줄이 레지스트리와 같은지 비교).
- **새 키 `work_conditions.manage`(근무 조건 관리)**: 레지스트리 · `capability_policies` · `capability_roles`(어드민 2 · 오피스 · CS · 현장 관리자)에 등록. 아직 이 키로 막는 곳은 없다(J3 근무 조건에서 씀).
  `src/config/capability-groups.ts` 근태 그룹에 넣어서 **사람별 권한 화면(대시보드 · 모바일)의 「근태」 묶음에 한 줄이 새로 보인다**(이름 · 설명 ko · ja · en).
  개인 부여 · 막기는 꺼 둠(`individual_grant` · `individual_deny` = false — J-D10 이라 앞으로도 단계로만).

## 2026-12-10 0-J J2 — 단계 채우기 · `memberships` 쓰기 권한 (`202612130101`, 커밋 전 · 로컬만 적용)

설계: `docs/engineering/17-appendix/17f-0J-roles.md` §4 · §5 J2. **정책 · `has_capability` · `capability_roles` · 개인 부여 · 막기는 바뀌지 않는다** — apply-check 가 모든 멤버 × 모든 키의
`has_capability` 결과 해시 · 정책 지문 · 개인 부여 표 지문을 적용 전 · 뒤로 비교(로컬: 448칸 · 참 386칸 같음).

- **`default_tier_for_role`**: immutable · invoker · `search_path ''` · EXECUTE 는 `authenticated` · `service_role`(`public` · `anon` 회수). 비밀 정보 없는 고정 표.
- **트리거 함수 `memberships_fill_tier`**: security **invoker** · `search_path ''` · 직접 실행 권한 없음(`public` · `anon` · `authenticated` 회수). 쓰는 쪽 권한으로 돈다 —
  멤버십을 쓰는 길은 모두 service role 또는 security definer 함수라 막히는 곳 없음.
- **`memberships` 쓰기**: `anon` · `authenticated` 에 INSERT · UPDATE(표 · `tier` 칸 모두)는 원래 없었다(확인). 남아 있던 TRUNCATE · REFERENCES · TRIGGER 를 이번에 회수 —
  브라우저 역할은 SELECT(RLS 정책 하나)만. ~~참고: 같은 TRUNCATE 허용이 다른 공개 표 36개에 남아 있다(보안 남은 작업 후보, 이번 범위 밖).~~ → 2026-12-24 `202702070101` 로 정리
  (맨 아래 「쓰지 않는 표 권한 정리(2026-12-24)」 — 운영 적용 끝 2026-12-24).
- `join_organization_with_invite_code` · `apply_membership_change` 는 security definer · `search_path = public` 그대로(기존 설정 — `''` 로 바꾸는 건 범위 밖), 실행 권한 service role 만 다시 못 박음.
- 확인: `scripts/dev/0j-j2-apply-check.sql`(적용 전 · 뒤) · `scripts/dev/0j-j2-role-sim.sql`(로컬 · rollback · 22칸) · 지킴이 `src/lib/__tests__/j2-tier-backfill.test.ts`(규칙 = 17f §4 = TS ·
  비어 있는 줄만 채움 · 트리거 모양 · not null 없음 · 개인 부여 지우기 없음 · has_capability · 정책 · capability_roles 안 건드림 · 쓰기 권한 회수 · 주석 밖 한글 없음 · 회사 만들기가 tier 씀; 로컬 변형 시험 18가지, 2026-12-10).

## 2026-12-10 0-J J3 — `has_capability` = 단계 판정 (`202612140101`, 커밋 전 · 로컬만 적용)

설계: `docs/engineering/17-appendix/17f-0J-roles.md` §5 J3. **정책 본문은 (아래 2개 삭제 말고) 바뀌지 않는다** — 정책이 부르는 `has_capability` 의 결과가 바뀐다(J4 에서 역할 직접 보기 30곳 · 공지 대상).

- **판정**: `has_capability` → `has_tier_capability`(단계 표 `capability_tiers`, 운영자 G-D1 포함). 개인 부여 · 막기는 무시 — 남은 막기도 더는 막지 않는다(J-D10).
  **`properties` · `rooms` 의 「override can manage properties/rooms」(FOR ALL, `has_permission_override(…'property_room_manage')`) 삭제** — 판정에서 빠지고 회수 문도 닫힌
  개인 부여가 끊을 수 없는 쓰기 길로 남지 않게. 권한 키 정책으로 바꾸지 않는다(숙소 · 방 쓰기는 서버 액션이 키 확인 뒤 서비스 키 — 브라우저 직접 쓰기 길 없음; 남는 정책 = 멤버 읽기).
  이제 `has_permission_override` 를 부르는 정책은 0개(마이그레이션 끝 확인 + 지킴이 테스트). 함수 자체와 `delete_membership_atomic` 의 회수 쓰기는 J6 정리(접근을 열지 않음).
  `checkin.member_can_receive`(셀프 체크인 직원 호출 · 알림 받는 사람 · `can_take_call`) 도 개인 부여 표 · 역할 기본값 대신 `has_tier_capability` + 정지 계정 빼기 + **활성 플랫폼 운영자 빼기**(운영자 통과는 받는 사람이 아님 — 예전과 같음, `can_take_call` 만 운영자 허락).
  실행 권한 service_role 만 그대로 — `has_tier_capability` 의 자기 자신 검사를 물려받아 로그인 사용자로 부르면 결과가 줄어든다(17f R-J19).
- **실행 권한**: `has_capability` 는 그대로(anon · authenticated · service_role — R-J5 는 J6). `apply_membership_change`(6인자) 는 service role 만. 보관 표는 RLS 켬 · `public` · `anon` · `authenticated` 권한 없음.
- **서버 문(앱)**: `computeCapabilities` = 단계 키(운영자 = 모든 키, 운영자 지원 보기 = 어드민 키 − `SUPPORT_MODE_DENIED_CAPABILITIES` — 금지 키에 `suggestion.manage_any` 를 더해 지원 보기에 들어가지 않음, R-J12).
  사람별 권한 부여 · 회수 문은 `forbidden`(화면은 읽기 전용 안내 하나 — ko · ja · en). 모바일 청소 들어가기 = `cleaning.work`. 게시판 글 고정 = `board.manage`(`canPinBoardPosts(session.capabilities)`, 예전 역할 판정).
- **사람 관리 임시 문(J-D3, J5 화면 전)**: 대표 · 전무 대상은 「맨 위」 잠금, 어드민 · 매니저 단계(또는 단계 모름) 대상은 어드민 단계만 바꿈, 스태프 단계 대상은 매니저도 바꿈.
  매니저가 줄 수 있는 역할 = 스태프 · 아르바이트(스태프 단계 기본). 초대 코드도 같은 규칙.
- **바뀌는 사람(로컬 dry-run)**: 사무 관리자 `attendance.correction_takeover` 얻음 · 대표 `suggestion.manage_any` 얻음(둘 다 2026-12-10 승인) · 개인 부여로 넓어졌던 계정은 단계 키로 줄어듦.
- 확인: `scripts/dev/0j-j3-apply-check.sql`(dry-run 차이 · md5 지문 · 적용 뒤 0) · `scripts/dev/0j-j3-role-sim.sql`(로컬 · rollback) · `scripts/dev/g2-parity-check.sql`(256칸 · 어긋남 0) ·
  지킴이 `src/lib/__tests__/j3-tier-capability-switch.test.ts`(마이그레이션 모양 · 앱 판정 = 단계 표; 로컬 변형 4가지 각각 1개 실패 확인).

## 2026-12-11 0-J J4 — 살아 있는 정책이 역할을 보지 않는다 (`202612170101`, 커밋 전 · 로컬만 적용)

설계 · 전체 규칙: `docs/engineering/17-appendix/17f-0J-roles.md` §5 「J4 결과」. 운영 순서: `07-environment-setup.md` 「0-J J4」.

- **전 → 후**: 역할(`memberships.role` · `target_roles` · `has_org_role` · `request_image_folder_allows`)을 보는 살아 있는 정책 **9 → 0**(apply-check `role_ref_policies`).
  - 공지 6개(`announcements` select · `announcement_comments` select · insert · `announcement_popup_dismissals` insert · update · `announcement_reads` insert):
    역할 비교 → `public.is_announcement_target(organization_id, target_scope, target_tiers, target_employment_types, target_team_ids)`. 나머지 조건 그대로.
  - `storage.objects` request-images 올리기 · 지우기: `request_image_folder_allows(폴더, m.role)` → `request_image_folder_open(폴더)`(역할 인자 원래 안 쓰임 — 차이 0).
  - `organizations` 「owners can update organization」 **지움** — 회사 정보는 서비스 키 서버 액션으로만 고친다(01 결정 2026-12-11).
- **새 함수**(모두 `set search_path = ''`): `is_announcement_target`(SECURITY DEFINER · stable — 지금 사용자 `auth.uid()` 의 활성 멤버십만 봄, 실행 authenticated · service_role —
  anon 실행 없음: 공지 정책은 J4 전에도 anon 이 못 부르는 함수를 불러 anon 의 공지 읽기는 42501, 그대로) · `member_employment_type`(INVOKER — 부른 쪽 권한으로 실행 · API 역할 실행 없음 — DEFINER 정책 함수 안에서만, 2026-12-18 문서 바로잡음) · `announcement_target_tiers_from_roles` ·
  `announcement_target_employment_from_roles`(immutable, 옛 공지 옮김 · 호환 트리거용 — 실행 authenticated · service_role, public · anon 회수) · `request_image_folder_open`(immutable, authenticated · service_role).
  `public` · `anon` 기본 실행은 회수. 새 TRUNCATE 권한 없음.
- **호환 트리거** `announcements_sync_target`: 예전 앱이 `target_roles` 만 쓰면 새 칸을 채움 · 다른 회사 팀 · 잘못된 고용 형태 · 빈 대상은 23514.
- 확인: `scripts/dev/0j-j4-apply-check.sql`(before · after) · `scripts/dev/0j-j4-guard-sim.sql`(로컬 · rollback) · 되돌리기 `scripts/dev/0j-j4-rollback.sql` ·
  지킴이 `src/lib/__tests__/j4-rls-capabilities.test.ts`.

## 2026-12-13 0-J J5 ⑤⑥ (화면) — 공지 대상 고르기 · 받는 사람 수 (커밋 전 · 정책 · 마이그레이션 변경 없음)

- 숫자 세기: 서버 액션 `countAnnouncementRecipients`(`src/app/admin/announcements/actions.ts`)가 **로그인 사용자 클라이언트**로 RPC `count_announcement_recipients` 를 부른다. 권한은 RPC 안 판정(작성 권한 · 같은 회사, 아니면 42501 → `forbidden`)에 맡기고, 액션은 세션 회사와 다른 회사면 RPC 전에 `forbidden`, 세 칸 모두 비면 `invalid_target`. 고칠 때 빼는 사람은 처음 쓴 사람 — 액션은 그 공지를 고칠 수 있을 때만 공지 id 를 넘기고, 빼는 사람 id 는 넘기지 않는다.
- 저장: 공지 쓰기는 지금처럼 서버 키만(API 역할엔 쓰기 권한 없음). 팀 id 는 세션 회사 `teams` 를 읽어 확인(지운 팀은 그 공지에 원래 있던 것만), 다른 회사 팀 = `invalid_target`, DB 트리거 23514 도 같은 코드.
- 팀 목록(작성 창)은 서버 전용 `getOrgTeams`(서비스 키)로 세션 회사만 — 다른 회사를 골라도 팀 메뉴는 잠김.
- 시뮬레이션 `scripts/dev/0j-j5-targets-sim.sql`(로컬 · rollback): `cases 19 | pass 19 | fail 0` — 다른 회사 팀 거부(넣기 · 고치기), 앱 열쇠 직접 쓰기 막힘(어드민 · 스태프), 스냅숏 이름, 어드민 · 매니저 · 스태프 · 다른 회사가 보는 공지, 대상 밖 공지 id 직접 읽기 0행, RPC 숫자 = 실제로 보이는 사람 수(공지 6개).

## 2026-12-11 0-J J5 (DB) — 단계 바꾸기 · 기본 팀 · 고용 형태 · 받는 사람 수 · 팀 스냅샷 (`202612220101`, 커밋 전 · 로컬만 적용)

설계 · 결과표: `docs/engineering/17-appendix/17f-0J-roles.md` §5 「J5 결과(DB)」. 정책은 새로 만들거나 바꾸지 않았다(함수 · 트리거 · 칸만).

- **`change_member_tier(p_organization_id, p_membership_id, p_new_tier, p_expected_tier) → jsonb`** — SECURITY DEFINER · `search_path = ''` · **실행 authenticated 만**
  (public · anon · service_role 회수 — 행위자는 언제나 `auth.uid()`, 인자로 받지 않음). 결과 `result`: `ok` · `no_change` · `unauthenticated` · `invalid` · `forbidden` ·
  `not_found` · `self` · `stale`(+ 지금 `tier`, R-J18) · `last_owner`(J-D11). 순서(J-D3, `tier_change_allowed`): 어드민(운영자 멤버 포함) = 누구든 무엇으로든,
  매니저 = 스태프 → 스태프만(올리기 · 다른 매니저 내리기 없음), 스태프 · 정지 · 비멤버(회사 밖 운영자 포함) = 없음. `user.manage` 단계 권한도 함께 본다.
  **잠금(경합 방지)**: 행위자 자기 멤버십 줄 `FOR SHARE` + 대상 줄 `FOR UPDATE` 를 **멤버십 id 순서로** 잡고(서로를 바꾸는 두 사람이 교착하지 않게),
  행위자 단계는 **두 잠금 뒤에** 다시 읽는다 — 행위자를 내리는 거래가 진행 중이면 그 커밋을 기다렸다가 새 단계로 판정한다(`scripts/dev/0j-j5-race-check.sh`).
  그다음 J3c 트리거가 회사 행을 잠근다. 마지막 실제 어드민 판정은 J3c `enforce_last_active_owner` 하나 — 함수는 그 오류를 `last_owner` 로 바꿀 뿐. 역할은 안 건드림.
  **기록**: `ok` 이면 같은 거래 안에서 `audit_logs` 한 줄(action `member.tier` · feature `users` · target membership · metadata `{tier_from, tier_to, user_id}`).
- **`apply_membership_change`(J3, service_role 전용) 다시 정의** — 같은 서명 · 같은 권한, `search_path = ''`. 단계가 바뀌면(`p_tier` 또는 역할이 바뀌어 역할 기본 단계로
  다시 정해질 때) `tier_change_allowed(member_management_rank(org, p_actor_user_id), 지금, 새)` 를 보고 어긋나면 `forbidden` — J5 전에는 서버 키 호출이면 아무 단계나 됐다.
  **상태 바꾸기**(정지 · 내보내기 · 다시 켜기): 대상 단계가 스태프가 아니면 행위자가 어드민이어야 한다(아니면 `forbidden`) — 매니저가 어드민 · 매니저를 정지 · 내보내거나
  정지된 어드민을 다시 켜 어드민 단계를 되살리는 길을 막는다. 스태프 대상 상태 변경은 앱 문 `actorCanManageUsersInOrg` 가 본다. 잠금은 change_member_tier 와 같은 id 순서. 단계 기록은 앱의 `member.role`
  (metadata `tier_from` · `tier_to`) · `member.status`(`tier`)가 남긴다. 앱 `applyMembershipChange` 는 `forbidden` 을 그대로 돌려준다.
- **초대 수락 길**: `join_organization_with_invite_code`(202611110003)는 `default_tier_for_role(초대 코드의 역할)` 로 단계를 정한다 — 행위자 판정은 초대를 **만들 때**
  (`selectableInviteRolesInOrg` = `rolesAssignableBy(actorRankInOrg)`, 매니저는 기본 단계가 스태프인 역할만)와 다시 켤 때 한다. 초대 코드는 서버 키로만 쓰인다
  (API 역할 쓰기 권한 없음). **알려진 한계**: 초대 코드 경로는 단계를 DB 가 아니라 앱에서 정한다(코드를 만들 때 고른 역할 → 수락 때 그 기본 단계, DB 는 행위자를 다시 보지 않음).
  초대를 만든 사람이 나중에 내려가도 이미 만든 코드는 그대로 쓸 수 있다 — 결정 B(추천안 진행): 그대로 두고 코드 목록에서 끌 수 있게, 끄기는 ⑦ 초대 화면 단계에서 확인.
- **R-J21** 트리거 `platform_admins_keep_real_admin`(AFTER insert · update of is_active, user_id): 운영자로 켜는 사람이 어떤 회사의 마지막 실제 어드민이면 `last_owner`(P0001).
  J3c 와 같은 회사 행 잠금 · 같은 오류 이름. 끄기 · 비활성 줄 · 이미 다른 활성 줄이 있는 사람은 검사 안 함.
- **고용 형태(결정 5)**: `employment_type_history` 는 그대로 API 역할 쓰기 권한 없음(다시 회수) + 트리거 `employment_type_history_admin_only`
  (**BEFORE INSERT OR UPDATE OR DELETE**). 행위자 = 거래 설정 `foldy.employment_actor`(아래 RPC 만 넣음) → 없으면 `auth.uid()`.
  - 넣기: 행위자가 있으면 `created_by_user_id` = 행위자여야 함. 행위자가 없으면(서버 키 직접 insert) **`created_by_user_id` 를 믿는다** — 알려진 한계: 서버 키를 가진 코드는
    아무 어드민 이름으로나 넣을 수 있다. 서버 키는 서버에만 있고, 앱의 쓰기는 모두 아래 RPC 를 거친다.
  - 고치기 · 지우기: 행위자가 꼭 있어야 함(없으면 42501 `employment_type_actor_required` — 기간만 닫는 update 도). 줄의 기록자는 지금 바꾸는 사람이 아니라서 믿지 않는다.
  - 행위자는 그 회사의 활성 어드민 단계 또는 활성 운영자 멤버(`can_change_employment_type`, 앱 `wages.manage` 와 같은 사람). 아니면 42501 `employment_type_admin_only`.
  - FK cascade(회사 지우기)는 검사하지 않는다(`pg_trigger_depth() > 1`) — 이 표에 쓰는 트리거가 새로 생기면 그 쓰기도 이 검사를 우회한다.
- **`apply_employment_type_change(actor, org, user, type?, from?, to?, delete_ids[], close_ids[], close_to?) → jsonb`** — DEFINER · `search_path = ''` · **service_role 만**.
  `can_change_employment_type` 를 먼저 보고(아니면 `forbidden`) 행위자를 거래 설정에 넣은 뒤 지우기 → 닫기 → 넣기를 **한 거래**로(그 회사 · 그 사람 줄만). 결과
  `{result: ok | forbidden | invalid, id, deleted, closed}`. **왜 RPC 인가**: supabase-js 호출은 호출마다 따로 HTTP 요청 · 따로 거래라 앱에서 `set_config(…, true)` 를 해도
  다음 호출에 남지 않는다. 덤으로 예전 「넣기 → 지우기 → 닫기 세 요청 + 실패 때 손으로 되돌리기」가 원자적인 한 번이 됐다. 쓰는 곳: `setEmploymentType`
  (`src/app/admin/attendance/actions.ts`) · 개발 `seed-pay` · 시드 스크립트(`scripts/dev/employment-type-admin.js`).
- **`count_announcement_recipients(org, scope, tiers, employment_types, team_ids, announcement_id default null) → integer`** — DEFINER · 실행 authenticated · service_role. announcement_id null = 부른 사람 빼기(서비스 키는 아무도 안 뺌), 있으면 같은 회사 공지여야 하고(없거나 다른 회사 22023 `invalid_announcement`) 그 작성자 빼기 — 남의 공지는 `announcement.manage` 또는 서비스 키만(아니면 22023).
  로그인 호출은 그 회사 `announcement.create` 또는 `announcement.manage` 필요(아니면 42501 — 다른 회사 · 스태프). service_role(auth.uid() null)은 믿는 길(`has_tier_capability` 관례).
- **판정 한 곳**: 내부 함수 `announcement_target_member_matches(org, user, …)`(API 역할 실행 없음) — J4 `is_announcement_target` 본문과 글자 그대로 같고 사용자만 인자.
  `is_announcement_target`(실행 · 정책 그대로) 와 받는 사람 수가 둘 다 이것을 부른다. 지킴이 `src/lib/__tests__/j5-tier-teams-targets-migration.test.ts`.
- **기본 팀 · `memberships_default_team()`** — `search_path = ''` 로 다시 정의(J5 전 `public`). 새 멤버에게 팀을 고르는 순서:
  ① 역할에 맞는 종류의 **기본 팀**(`default_kind` = 그 종류) → ② 없으면 그 종류의 가장 오래된 팀 → ③ 그것도 없으면(빈 회사의 첫 멤버) 기본 팀을 만든다
  (`insert … on conflict do nothing` — 유일 인덱스 `teams_org_default_kind_key`) → ④ 동시 가입으로 부딪혔으면 다시 읽는다. 팀을 직접 준 insert 는 건드리지 않는다.
- 다른 새 함수: `team_default_name`(immutable) · `member_management_rank` · `tier_change_allowed` · `can_change_employment_type` · `announcement_team_snapshot` — **모두 service_role 만**
  (authenticated 회수: 화면의 팀 이름은 `name_is_default` + i18n 사전으로 만들고 이 함수들을 부르지 않는다. `announcement_team_snapshot` 은 호출자 권한 트리거가 부르는데
  공지는 서버 키로만 쓰인다 — API 역할은 공지 쓰기 권한이 없다. `team_default_name` 은 생성 칸 `name_is_default` 식 안에서도 쓰인다 — 팀 · 공지에 API 역할 쓰기 길이 생기면 그 역할에 EXECUTE 를 다시 줄 것). 모두 `search_path = ''`, public · anon 기본 실행 회수.
- 시험: `scripts/dev/0j-j5-role-sim.sql`(로컬 · rollback, `cases 107 | pass 107 | fail 0` — 오류 기대값은 sqlstate + 메시지 그대로) ·
  `scripts/dev/0j-j5-race-check.sh`(로컬 · 세션 셋 · 끝에 지움, `cases 4 | pass 4`) · 되돌리기 `scripts/dev/0j-j5-rollback.sql`(로컬에서 거래 안 시험).

## 0-J J6a 앱 정리 (2026-12-14, DB 변경 없음)

- 앱의 TS 판정 `isAnnouncementTarget` · `issuerCanStillIssue` · 가입 미리보기(`auth-invite.ts`)는 **표시 전용** — 실제 허용/거절은 DB. 쓰기 길은 모두 DB 가 막는다: 초대 만들기 = 서비스 키 insert + 트리거(`invite_tier_forbidden` · `invite_actor_required`, `invite-codes-server.ts:203`), 끄기 · 지우기 = RPC `set_invite_code_active` · `delete_invite_code`(`:254` · `:290`), 단계 바꾸기 = `change_member_tier`(`src/actions/member-tier.ts:27`), 고용 형태 = `apply_employment_type_change`(`src/app/admin/attendance/actions.ts:2398`), 공지 받는 사람 수 = `count_announcement_recipients`(`announcements/actions.ts:434` · `:948`), 가입 = 가입 RPC(`invite_inactive`).
- 옛 개인 부여 · 회수 서버 액션 2개 삭제(부르는 곳 0). 공지 수정은 `expectedUpdatedAt` 없으면 거절.
- TS↔SQL 같은 답 표 시험: `src/lib/__tests__/j6-ts-sql-parity-table.test.ts`(사례 번호는 `scripts/dev/0j-j5-role-sim.sql`).

## 0-J J6b DB 정리 (2026-12-14, `202612220104_j6b_cleanup.sql`, 커밋 전 · 로컬만 적용)

- **고용 형태 바꾸기 잠금** — `apply_employment_type_change`(서명 · service_role 전용 · 결과 값 그대로 + 새 결과 `stale`)가 맨 먼저
  `pg_advisory_xact_lock(hashtextextended('foldy.invite_join:' || org || ':' || user, 0))` 를 잡는다 — 0103 합류(`join_organization_with_invite_code`)와 **글자 그대로 같은 열쇠**.
  같은 사람 · 같은 회사의 합류 · 바꾸기 · 바꾸기끼리가 한 줄로 선다. 권한 확인(`can_change_employment_type`)은 잠금 뒤.
- **열린 줄은 RPC 가 정한다** — 앱(`setEmploymentType`, `src/app/admin/attendance/actions.ts` — 함수 시작 :2313 근처 ~ RPC 부르기 :2398 근처)은 열린 줄을 거래 밖에서 미리 읽어 지울 줄 · 닫을 줄 id 를 넘긴다.
  잠금 아래에서 다시 본다: 열린 줄을 새로 넣는 호출(`p_employment_type` 있음 + `p_effective_to` null)은 그 사람의 열린 줄이 모두 지울 줄 · 닫을 줄에 있어야 하고,
  닫을 줄은 모두 아직 열려 있어야 한다 — 아니면 **아무것도 쓰지 않고** `{result: 'stale'}`(앱은 `error` 로 알림 · 다시 하면 새로 읽음). 닫기는 언제나 아직 열린 줄만
  (먼저 끝난 바꾸기의 끝 날짜를 덮어쓰지 않음). 빈 날 채우기(닫힌 줄) · 지우기만(시드) 호출은 열린 줄 판정을 하지 않는다.
- **회사 밖 사람에게 쓰지 않음** — 권한 확인 뒤 · 낡음 판정 앞에서, 대상이 그 회사에 멤버십 줄이 아예 없으면 아무것도 쓰지 않고 `{result: 'invalid'}`
  (상태는 보지 않는다 — 정지 · 그만둔 사람의 이력 채우기는 정상). 권한 없는 사람은 그 전에 `forbidden` 이라 멤버 여부를 떠볼 수 없다. 앱은 `ok` 아님 → `error`
  (`actions.ts:2414` 근처). 앱은 원래 그 회사 멤버만 고르지만 서비스 키 RPC 자체도 지킨다(J6b 리뷰).
- **한 사람 열린 줄 하나** — 부분 unique 인덱스 `employment_type_history_one_open_idx (organization_id, user_id) where effective_to is null`. 서비스 키 직접 쓰기까지 막는
  마지막 벽(23505). 적용 전 겹침이 있으면 마이그레이션이 `j6b_open_rows_overlap` 으로 멈춘다(데이터를 고치지 않음, 확인 쿼리 07 「0-J J6b」).
- **`has_capability` anon 실행 회수**(R-J5) — authenticated · service_role 은 그대로. 확인한 것: 앱 · 스크립트에서 `rpc("has_capability")` 0곳 · 로그인 전 길(가입 ·
  초대 미리보기 `src/lib/auth-invite.ts` = 서비스 키, 합류 = DEFINER RPC)은 이 함수를 anon 으로 부르지 않는다 · `/admin` · `/mobile` 은 middleware 가 로그인을 먼저 요구 · `has_capability` 를 부르는 정책 52개 가운데 `{public}` 대상 정책은 모두 로그인 업무 표(공지 · 청소 ·
  수리 · 분실 · 발주 · 린넨 · 근태 QR 등)라 anon 으로 읽을 길이 없다 · storage 정책 중 anon 대상 0개. 이것을 부르는 INVOKER 함수(`can_manage_attendance_payroll` ·
  `can_view_payroll` 등)도 로그인 전용. 운영은 2026-12-10 에 이미 anon 실행 없음 — 0104 는 로컬 · 기록을 운영과 맞춘다.
- **`organizations` authenticated UPDATE 회수** — 확인한 것: 앱의 `organizations` 고치기는 `updateOrganization`(`src/app/admin/settings/actions.ts:120`, 서비스 키) 한 곳뿐 ·
  `organizations` 를 고치는 SECURITY INVOKER 함수 0개(본문에 `update … organizations` 가 보이는 함수 4개는 모두 DEFINER — `platform_admins_keep_real_admin` ·
  `join_organization_with_invite_code` · `enforce_last_active_owner` · `approve_annual_leave_request_sole_admin`, 그것도 읽기만). J4 에서 UPDATE 정책을 지워 이미 0행이었지만
  이제 권한까지 없다(42501) — 나중에 정책을 다시 열어도 막힌다. authenticated SELECT · service_role 은 그대로. anon 의 표 권한은 이번 범위 밖(정책 없음 → 0행).
- **초대코드 겹침 문구**(DB 변경 없음) — 직접 넣은 코드가 겹치면(`invite_codes.code` 전역 unique, 23505) 「이 코드는 쓸 수 없어요. 다른 코드를 정해 주세요.」 한 문장(ko · ja · en,
  `admin.settings.errors.duplicate_code`). 「이미 있다 · 다른 회사가 쓴다」를 말하지 않는다. 우리 회사 · 다른 회사 겹침을 가리지 않고 같은 응답(리뷰 LOW-5).
- 시험: `scripts/dev/0j-j6b-role-sim.sql`(로컬 · rollback, `cases 29 | pass 29 | fail 0`) · `scripts/dev/0j-j6b-race-check.sh`(세션 셋, `cases 12 | pass 12`) ·
  글자 지킴이 `src/lib/__tests__/j6b-cleanup-migration.test.ts` · 되돌리기 `scripts/dev/0j-j6b-rollback.sql`. j2 role-sim 낡은 기대값 2건도 J3 근거로 고침(17f §5 「J6b 결과」).

## 2026-12-14 운영자 관리 RPC · `platform_admin_events` (`202612240201`, 운영 반영 끝 2026-12-14)

- `platform_admins` **직접 쓰기 막기**(2026-12-14 독립 검사 반영): 옛 정책 「platform admins can manage platform admins」(FOR ALL, `202605090001:274-278`) drop ·
  `revoke insert, update, delete, truncate on public.platform_admins from public, anon, authenticated`. 읽기 정책 · SELECT 는 그대로(신원 줄 · 운영자 확인이 씀).
  이전엔 운영자가 PostgREST 로 바로 PATCH/DELETE 해 마지막 운영자 보호 · 기록을 건너뛸 수 있었다. 앱의 다른 쓰기는 계정 삭제(`src/app/account/actions.ts`, service role)뿐이라 영향 없다.
  화면 쓰기는 아래 RPC 4개로만(모두 `security definer` · `search_path = ''` · 첫 줄에서 `is_platform_admin()` 아니면 `forbidden` 42501 ·
  실행 권한 public · anon 회수, authenticated · service_role 부여):
  - `ops_list_operators()` — 활성 운영자(user_id · 이름 · 이메일 · 추가한 때 · `is_self`).
  - `ops_list_operator_events(p_limit)` — 기록 최근 순(1~200, 기본 50).
  - `ops_add_operator(p_email)` — `auth.users` × `profiles` 에서 이메일(소문자 · 앞뒤 공백 뺌) + **이메일 확인한 계정**(`email_confirmed_at is not null`)으로 찾기 → 정확히 1명이 아니면 `not_found` · 활성 줄 잠금(FOR UPDATE) 뒤 운영자 다시 확인 → 이미면 `already` →
    `on conflict (user_id, role) do update set is_active = true`(다시 추가는 같은 줄). 그 사람이 어느 회사의 하나뿐인 실제 어드민이면 R-J21 트리거가 `last_owner` 를 낸다(액션이 문구로 바꿈).
  - `ops_remove_operator(p_user_id)` — 같은 잠금 → 활성 운영자 아니면 `not_operator` → 남는 사람이 1명 이하이면 `last_operator` → `is_active = false`(지우지 않음).
- `platform_admin_events`: RLS 켬 · 정책 없음 · public · anon · authenticated 권한 모두 회수(읽기는 `ops_list_operator_events` 만). 쓰기는 `platform_admins` AFTER INSERT · UPDATE OF is_active, user_id · DELETE
  트리거(definer, 실행 권한 회수)만 — 활성 여부가 실제로 바뀔 때만 한 줄(활성 줄 DELETE 는 `remove`). 그래서 계정 삭제(`src/app/account/actions.ts` 의 service role 끄기)와 SQL 편집기로 바꾼 것도 남는다(행위자 없음 = 「시스템」).
- **2026-12-17**(`202701150101_g5b_access_autoclose_delete_log.sql`, **운영 반영 끝 2026-12-17 · 코드 `11ebddc4`**): `platform_admin_events` 는 **service_role 의 INSERT · UPDATE · DELETE · TRUNCATE 도 회수** — 쓰는 길은 definer 트리거와 `ops_delete_empty_organization` 뿐, 고치거나 지우는 길 없음.
  `ops_list_operator_events` 는 끝에 `organization_id · organization_name · organization_slug` 를 붙여 다시 만듦(실행 권한 같음 — 활성 운영자만).
- 계정 삭제의 운영자 끄기는 RPC 를 거치지 않는다(의도) — 마지막 운영자라도 본인 탈퇴는 막지 않는다. 그때는 07 의 SQL(첫 운영자) 절차로 다시 세운다.
- 서버 두 겹: `src/app/ops/operators/actions.ts` 가 활성 운영자인지 확인(아니면 `forbidden`, redirect 없음) → 사용자 클라이언트로 RPC(service role 안 씀).
- J-D7 「개발자」 표시용 읽기(`src/lib/platform-operator-flags.ts` `readActiveOperatorIds` · `activity-log-detail.ts`)는 서버 service role 로 **보이는 사람들의 user_id 목록만** 읽어 boolean 만 내린다. 못 읽으면 false(단계 이름).
- 로컬 확인(2026-12-14, `supabase_db_local-sb` · 거래 안에서 되돌림): 마지막 운영자 해제 `last_operator` · 모르는 이메일 `not_found` · 대문자 이메일 추가 · 다시 `already` · 해제 → 다시 추가 · 기록 add/remove/add + 행위자 ·
  하나뿐인 어드민 추가 `last_owner` · 운영자 아님 `forbidden` · anon 실행 권한 없음 · 기록 표 직접 읽기 42501. 같은 판정을 PGlite 테스트(`ops-operators-migration.test.ts`)가 돈다.

## 2026-12-14 서비스 점검 `platform_service_pause` · `platform_service_pause_events` (`202612240101`, 커밋 전 · 로컬만 적용)

- `platform_service_pause`: RLS 켬. **anon · authenticated 모두 SELECT**(정책 `anyone can read service pause`, `using (true)` — 로그인 전 화면 · 상태 API · 앱 · 실시간 구독).
  표 권한은 둘 다 SELECT 만, authenticated 에 **칸 단위 UPDATE**(`active` · `message_ko/ja/en` · `ends_at`). INSERT · DELETE 권한 없음(단일 행은 마이그레이션이 넣음).
  UPDATE 정책 `platform admins can update service pause` = `is_platform_admin()`(using · with check). 운영자가 아니면 0줄, anon 은 42501.
- `platform_service_pause_events`: RLS 켬. authenticated SELECT 만 · 정책 `platform admins can read service pause events` = `is_platform_admin()`. anon 권한 없음(42501).
  쓰기는 트리거 함수(definer, 실행 권한 public · anon · authenticated 회수)만.
- 실시간: `platform_service_pause` 만 `supabase_realtime` 에 넣음(기록 표는 안 넣음). 신호의 행에는 공개 칸만 있다.
- 서버 쪽 두 겹: `/ops` 액션(`src/app/ops/service-pause/actions.ts`)이 활성 운영자인지 확인(아니면 `forbidden`) → 사용자 클라이언트로 써서 정책이 다시 확인(service role 안 씀).
  미들웨어(`middleware.ts` `servicePauseGate`)는 켜져 있을 때만 토큰 확인 + `is_platform_admin()` RPC(사용자별 30초 캐시)로 운영자를 통과시킨다.
  RPC 오류면 `/ops/*` 만 통과(그 화면 · 액션이 운영자를 다시 보고 쓰기는 RLS 가 막음), 나머지는 막는다. 막힌 화면은 rewrite(화면은 200 · no-store, API · 서버 액션은 503 JSON).
- 로컬 확인(2026-12-14, `supabase_db_local-sb` · 거래 안에서 되돌림 + supabase-js 실제 구독): anon 읽기 1줄 · anon UPDATE 42501 · anon 기록 42501 ·
  일반 사용자 UPDATE 0줄 · 기록 0줄 · INSERT · DELETE 42501 · 운영자 켜기 → `started_at` 서버 값 · `started_at` 직접 UPDATE 42501 · 과거 `ends_at` 22023 ·
  기록 start/update/end + actor 이름 · postgres 비상 끄기 동작 · anon · authenticated 구독자 모두 켜짐 · 꺼짐 UPDATE 신호 받음(칸은 공개 8칸뿐).

## 2026-12-14 AI 손님 메시지 1단계 묶음 B (`202612260101` ~ `0103`, 로컬만 · 운영 미적용 · 커밋 전)

- 새 표 13개 모두 RLS 켬 · `revoke all` 뒤 `service_role` 만 SELECT/INSERT/UPDATE/DELETE(TRUNCATE 등 없음, `ai_consents` 는 DELETE 도 없음).
- 사람이 보는 표(`ai_org_settings` · `knowledge_items` · `knowledge_item_texts`(`embedding` 칸 빼고 칸 단위) · `knowledge_topics_custom` · `knowledge_candidates` · `ai_auto_policies` · `ai_handoffs` · `ai_consents` · `ai_import_jobs`): authenticated SELECT + 정책 `has_capability(org, auth.uid(), 'guest_messages.view')` + 선택 조직 restrictive. 운영자 지원 접근 갈래 없음(새 표는 운영자 0행) — 단 `ai_handoffs` 는 묶음 C(2026-12-14 사용자 결정)에서 읽기 갈래 `platform_access_organization_ids()` 를 더했다(아래 묶음 C). 나머지 새 표는 그대로.
- 기계 표(`ai_runs` · `ai_draft_outcomes` · `ai_eval_sets` · `ai_eval_results`): 브라우저 권한 없음.
- 쓰기는 모두 서버(service role) — 서버 액션이 키를 본다(설정 쓰기 = `guest_messages.manage`). DB 가 직접 지키는 쓰기는 하나: RPC **`ai_org_set_paused(p_organization_id, p_paused)`**(SECURITY DEFINER · search_path '' · 선택 조직이어야 함 · 끄기 = `guest_messages.reply` · 다시 켜기 = `guest_messages.manage` · 처음 끈 사람 유지 · authenticated · service_role 만 실행).
- **조직 확인을 쓰기 액션이 해야 하는 칸(묶음 C 필수)**: `ai_handoffs.source_id`(대화 · 메시지 · 체크인 등 여러 표 — 외래 키 불가) · `ai_import_jobs.building_ids`(배열 — 외래 키 불가) ·
  `ai_runs.kb_item_ids`(배열). 이 칸을 쓰는 서버 액션은 넣기 전에 그 id 가 같은 `organization_id` 인지 읽어 확인한다. DB 가 지키는 것: `eval_set_id`(트리거 —
  공용 세트이거나 같은 회사) · `linked_task`(tasks 복합 외래 키) · 대화 · 메시지 · 건물 · 방(복합 외래 키).
- 출처 트리거 함수(`guest_messages_fill_origin` · `guest_message_origin_for`)는 service_role 만 실행 — guest_messages 쓰기는 service_role · definer 함수뿐(authenticated 는 SELECT 만).
- 시험 `scripts/dev/ai-msg-b-role-sim.sql`(로컬 · rollback, 2026-12-14 고치기 뒤 다시 돌림): service_role 실제 insert · update 의 출처 트리거 ai_auto · authenticated 의 출처 함수 거부 · 남의 회사 시험 세트 · 할 일 연결 거부, 어드민 · 매니저 = 자기 회사 1 · 남 0, 스태프 · 집주인(비소속) · 운영자 0, 기계 표 모두 거부, 매니저 끄기 O · 다시 켜기 X(51a §6 시험 6), 빈 회사 0행 · 끄기 때 기본 설정 줄(시험 9), 0-F `guest_reply_similar` 다른 회사 0.

## 2026-12-14 0-G G5 — 지원 접근 승인 · 운영자 콘솔 함수 · R6 (`202612270101_g5_ops_console.sql`, **운영 반영 끝 2026-12-14 `40fa0204`**)

모든 새 · 바뀐 함수: `security definer` · `search_path = ''` · 실행 권한 public · anon 회수, **authenticated 만**(판정은 함수 안). `platform_access_log` 는 아무 역할도 실행 못 함(그대로).

- `request_platform_access(target_organization_id, access_reason, p_duration_hours default 4)` — 활성 운영자만(42501) · 이유 1~500 · 기간 1~24(22023) · 회사 없음 P0002 · 하루 5번 PA429(같은 운영자 × 회사는 거래 잠금 `pg_advisory_xact_lock` 으로 줄 세워 동시 요청이 세기를 함께 지나가지 않음) · 열린 줄 하나 23505. 예전 `(uuid, text)` 는 지움(같은 이름 둘이면 PostgREST 가 못 고름) — 인자 둘 호출은 그대로 동작.
- `decide_platform_access(grant_id, approve, p_note default null)` — 승인자 판정 그대로: `is_organization_owner(org)`(그 회사 **활성 어드민 단계 · 활성 운영자 아님**, J3c) AND 요청 운영자 본인 아님. 없는 줄 · 남의 회사 줄 · 매니저 · 스태프 모두 42501(구분하지 않음). 요청 중이 아니면 22023 · 메모 500자 넘으면 22023.
- `ops_list_my_access_grants()` → `grant_id · organization_id · organization_name · status · display_status · reason · duration_hours · requested_at · decided_at · expires_at · revoked_at · decision_note` — 활성 운영자만(42501), **부른 운영자 본인 요청만**(최근 200줄).
- `org_support_access_grants(p_org)` → `grant_id · operator_name · status · display_status · reason · duration_hours · requested_at · decided_at · decided_by_name · expires_at · revoked_at · decision_note` — `is_organization_owner(p_org)` 만(아니면 42501). 운영자는 **이름만**(이메일 · 연락처 없음). 표 읽기 정책(Q11 — 운영자 본인 · 그 회사 어드민)은 그대로 — 이 함수는 이름을 붙이려고 둔다.
- `ops_set_organization_feature(p_org, p_feature, p_enabled) → 'updated' | 'unchanged'` — 활성 운영자만(42501). `organization_features` upsert(`updated_by` = 운영자) + 그 회사 `audit_logs` 한 줄(`settings` · `foldy_support`). 모르는 키 23514(표 CHECK) · 회사 없음 P0002. 표 자체는 여전히 anon · authenticated 권한 없음(서비스 키 · 이 함수만 씀).
- `ops_set_organization_locale(p_org, p_timezone, p_currency) → 'updated' | 'unchanged'` — 활성 운영자만(42501). `guard_org_locale_change` 트리거는 definer 안에서 `current_user` = 함수 주인이라 통과하므로(트리거 주석의 약속대로) **함수가 `is_platform_admin()` 을 직접 본다**. 시간대 `pg_timezone_names` · 통화 `^[A-Z]{3}$`(대문자로 바꿈) 아니면 22023. `assert_valid_timezone` 트리거도 그대로 지난다. 회사 사용자가 JWT 로 `organizations.timezone` 을 바꾸면 여전히 `org_locale_locked`(42501).
- `ops_delete_empty_organization(p_org) → 'deleted' | 'org_not_empty' | 'not_found'` — 활성 운영자만(42501). 회사 줄 `FOR UPDATE` 잠금 → 멤버십(상태 무관) 0 일 때만 삭제 — 진행 중 멤버십 추가는 잠금을 기다리고, 뒤에 오는 추가는 FK 에서 실패하므로 CASCADE 로 직원 줄이 사라지는 틈이 없다. 회사 로그는 남지 않으므로(`audit_logs` 가 회사와 같이 지워짐) `platform_admin_events` 에 `organization_delete` 한 줄을 같은 거래에서 남긴다(`202701150101` — 기록 실패 = 삭제 실패, `not_found` · `org_not_empty` 는 기록 없음). `202702110102`(운영 적용 2026-12-25)부터 예약 · 린넨 반납 기록이 있는 회사도 지워진다 — 반납 기록을 같은 거래에서 먼저 지운다(린넨 품목이 RESTRICT). 이 함수만 `statement_timeout` 120초(평소 authenticated 8초)이고, 예약 · 메시지 · 대화를 가리키는 외래 키 색인 8개를 더했다. 시험 `scripts/dev/organization-delete-role-sim.sql`. **회사 자료에 RESTRICT 외래 키나 삭제 트리거를 새로 붙이면 이 시험에 그 자료를 넣는다.**
- **2026-12-17 답 없는 요청 자동 닫기**(`202701150101_g5b_access_autoclose_delete_log.sql`, **운영 반영 끝 2026-12-17 · 코드 `11ebddc4`**): `decide_platform_access` · `revoke_platform_access` 는 권한 확인과 줄 잠금 뒤, 24시간 지난 요청(또는 정리 작업이 이미 닫은 요청)이면 **`PA410`**. 권한 없으면 42501 이 먼저 · 그 밖의 이미 처리된 줄은 22023 그대로.
  **잠금 순서**: 요청 · 결정 · 닫기는 회사 줄 `FOR KEY SHARE` → (요청만) 거래 잠금 → 요청 줄. `ops_delete_empty_organization` 이 회사 줄 → CASCADE 로 요청 줄 순서라 반대로 잡으면 교착(40P01)이 난다. 이 표를 잠그고 `audit_logs` 에 쓰는 새 함수도 같은 순서로. 정리 작업은 두 줄 모두 `SKIP LOCKED`.
  도우미 `platform_access_request_ttl` · `platform_access_request_lapsed` 는 public · anon · authenticated 실행 불가, 정리 `platform_access_close_lapsed_requests` 는 service_role(과 크론)만.
  역할 시험 `scripts/dev/0g-g5b-role-sim.sql`(로컬 · rollback) 75/75.
- 회사 만들기 · 이름 바꾸기는 DB 함수가 아니다 — `/ops` 서버 액션(service role · `platformOperator` 확인 · 지원 보기 중이면 forbidden).
- **R6 처리 — `beds24_sync_locks`**: 「platform admins can manage sync locks」(ALL) · 「platform admins can read sync locks」(SELECT) **둘 다 삭제** + anon · authenticated 표 권한 회수 → 정책 0 · RLS 켜짐 = service role 만(`beds24_webhook_events` 와 같음).
  근거: 읽기 정책도 grant 없이 모든 회사의 잠금 · 쿨다운 · 크레딧 줄(연결 id · `metadata`)을 보여 주는 회사 간 통과였다. 앱은 모두 service role(`sync-locks.ts` · `account-credit.ts` · `reviews-sync-manual.ts` · `price-job-worker.ts` · `credit-usage-read.ts` — 부르는 곳 모두 `getSupabaseServiceClient`, 2026-12-14 grep). 잠금 RPC(`beds24_try_lock` 등)는 원래 service_role 만 실행.
  이로써 남은 운영자 갈래 = KEEP 3(`organizations` 2 · `platform_admins` 1 읽기) + G4 이후 운영자 전용 표(`platform_notices` · `platform_service_pause*`).
- 로컬 시험 `scripts/dev/0g-g5-role-sim.sql`(begin … rollback, 가짜 회사 X · Y · Z · 가짜 사용자 6): **67/67 통과**(2026-12-14) — 요청(기간 4) · 기간 0/25/null 22023 · 스태프 요청 42501 · 매니저 · 스태프 · 다른 회사 어드민 · 운영자 본인 · 운영자인 같은 회사 어드민 승인 42501 · 어드민 승인 `expires_at = decided_at + 4h` · 메모 저장 · 기록 한 줄(duration · has_note, 메모 글 없음) · 목록 두 함수 권한 · 닫기 · 인자 둘 호출 기본 4 · 거절 + 이유 · 표시 상태 expired · 기능 · 시간대 함수 비운영자 42501 · 기록 한 줄 · 회사 사용자 직접 시간대 42501 · 운영자 JWT `beds24_sync_locks` 읽기 · 쓰기 · 지우기 42501 · service role 쓰기 ok · 빈 회사 지우기(어드민 42501 · 직원 있음 org_not_empty · 없음 not_found · 빈 회사 deleted) · anon 실행 42501.
- 가드 `src/lib/__tests__/g5-ops-console-migration.test.ts`. `scripts/dev/0g-g3-apply-check.sql` 은 G4 이후 이미 `before`(운영자 전용 새 표 때문) — G5 기준은 role-sim.

## 2026-12-14 AI 손님 메시지 1단계 묶음 C — 넘긴 일 (`202612280101`, 로컬만 · 운영 미적용 · 커밋 전)

- RLS: `ai_handoffs` 읽기 정책 `ai_handoffs: viewers can read` 를 다시 만들어 = `has_capability(org, auth.uid(), 'guest_messages.view')` **또는** `organization_id = any(platform_access_organization_ids())`(지원 접근 운영자 읽기 — 손님 메시지 표 202612100102 와 같은 갈래) + 선택 조직 restrictive. 사람 쓰기 정책 없음 — 쓰기는 모두 service_role + 조직 조건.
- **결정 1(2026-12-14) 지원 접근은 읽기만**: 액션 `listHandoffs` · `getHandoff` 는 지원 세션에서도 같은 결과, 쓰기 6개(`claimHandoff` · `takeOverHandoff` · `closeHandoff` · `undoCloseHandoff` · `markHandoffSeen` · `sendAndCloseHandoff`)는 `session.supportMode` 면 `forbidden` — 미들웨어 POST 막기에만 기대지 않는다.
- **결정 2 남이 맡은 일**: 닫기 · 보내고 닫기는 `claimed` 이고 `assigned_to` 가 내가 아니면 `forbidden`(먼저 「내가 가져오기」). 닫기 UPDATE 조건 `status = 'open' or assigned_to = 나` 로 맡기와 겹쳐도 지켜진다. 메시지함 답장 자동 닫기(`closeOpenHandoffForConversation`)도 같은 규칙이라 남이 맡은 일은 건너뛴다(맡은 사람이 직접 닫는다).
- **결정 3 되돌리기**: 닫은 사람(`resolved_by`)만 — 아니면 `forbidden`, UPDATE 에도 `resolved_by = 나` 조건.
- 지원 접근 화면 기록 `log_platform_access_view` 의 화면 종류에 `handoffs` 를 더했다(본문은 202612100106 그대로 다시 만듦 — security definer · search_path '' · authenticated 실행).
- 새 함수 `ai_handoff_open_or_merge` 는 **security invoker**(sql · search_path ''), `public` · `anon` · `authenticated` 실행 회수, `service_role` 만.
- 서버 액션 `src/actions/ai-handoffs.ts`(PC · 모바일 공용): 세션 회사 + `guest_messages.view` **와** `guest_messages.reply` 둘 다 — 없으면 `{ ok: false, error: "forbidden" }`(redirect 없음). 스태프 · 알바는 reply 없음 → 메뉴 없음 · 모두 forbidden.
- 맡기 = 조건부 UPDATE(`status = 'open'`)로 한 사람만 — 진 사람은 `already_claimed` + 맡은 사람 이름(같은 회사 멤버 이름만 읽음). 맡기 · 가져오기는 알림 사건 확인을 서버가 직접 RPC `notification_ack`(맡은 사람 id) 로 — 그 사람이 알림을 받았는지 묻지 않는다.
- `source_id` 조직 확인(묶음 B 에서 「묶음 C 필수」로 남긴 것): `openOrMergeHandoff` 가 `guest_conversations` · `guest_messages` 에서 같은 `organization_id` 를 읽어 확인, 없거나 모르는 대상이면 던진다. `conversation_id` · `building_id` 는 복합 외래 키.
- 메시지함 대화 머리 「넘긴 일」 표시: `getGuestConversation` 이 `guest_messages.reply` 가 있을 때만 `ai_handoffs` 를 **RLS 세션 클라이언트**(`getSessionSupabaseClient`)로 읽어 `thread.openHandoff`(open · claimed 1건, 조직 조건 같이)를 채운다 — `guest_messages.view` 정책이 다시 걸린다. 실패하면 표시만 빠진다.
- 보내고 닫기의 KB 후보(`knowledge_candidates`, source `handoff`, source_ref `handoff:<id>`)도 service_role + 세션 회사 — 바로 KB 가 되지 않는다(승인 대기).
- 시험 `scripts/dev/ai-msg-c-role-sim.sql`(로컬 · rollback): 묶기 · 다른 회사 따로 · 닫힌 뒤 새 줄 · 닫기 이유 제약 4개 거부 · 어드민 · 매니저 = 자기 회사만, 스태프 · 알바 · 빈 회사 0줄, reply 키(어드민 · 매니저 O · 스태프 · 알바 X) · authenticated 직접 insert · update · delete · 함수 실행 42501 · 지원 접근 운영자 읽기 O · 직접 쓰기 42501 · 남이 맡은 일 닫기 0줄 · 남이 닫은 일 되돌리기 0줄(서버 조건부 UPDATE 와 같은 조건) — **27 통과 · 0 실패**.

## 2026-12-15 AI 손님 메시지 1단계 묶음 D — 판정 · 근거 · 대화 끄기 (`202612290101`, 운영 적용 · `4f5d8f4b`)

- **`ai_kb_search`**: `revoke execute from public, anon, authenticated` · `grant execute to service_role` 만. 첫 인자 `p_organization_id` 필수 — 호출하는 서버(`searchKnowledge`)가 세션 회사 / 판정 대상 대화의 회사를 넣는다. 함수 안에서 회사 조건 · 승인 상태 · 직원 전용 제외를 지킨다(service_role 은 RLS 를 건너뛰므로).
- **`ai_runs`** 새 칸 3개(판정 · 이유 · 근거 스냅샷): 사람 읽기 · 쓰기 GRANT 없음 그대로(실행 기록은 서버만). 근거 · 출처는 서버 액션 `getConversationProvenance`(`guest_messages.view`)가 service_role + 회사 조건으로 읽어 돌려준다.
- **대화 하나 AI 끄기 · 켜기**(`pauseConversationAi` · `resumeConversationAi`, `src/actions/guest-conversation-ai.ts`): **매니저 · 어드민 = 끄기 O · 켜기 O, 스태프 · 집주인 · 운영자 = X**(2026-12-15 사용자 판정). 판정 한 곳 `CONVERSATION_AI_TOGGLE_CAPABILITY`(`src/config/ai-guest-policy.ts`) — 둘 다 `guest_messages.reply`. 운영자 지원 접근(supportMode)은 쓰기 거부. 쓰기는 service_role + `.eq("organization_id", 세션 회사)` — `guest_conversations` 에 사람 쓰기 정책 · GRANT 가 없어 DB 직접 쓰기는 모든 사람 역할에서 거부. 회사 전체 멈춤 `ai_org_set_paused` 는 바뀌지 않음(다시 켜기 = manage).
- `linkMessageToRun`: 같은 회사 · 같은 대화 run 만 · `direction = host` · `ai_run_id` 가 빈 메시지만 — DB 도 `(ai_run_id, organization_id)` 복합 외래 키로 남의 회사 run 을 거부.
- 시험 `scripts/dev/ai-msg-d-role-sim.sql`(로컬 · rollback, 40/0): 어드민 · 매니저 · 스태프 · 운영자 · 집주인 모두 검색 함수 실행 거부 · anon 거부 · 검색 범위 순서 · 기간 · 거르기 · 두 조직 · 빈 회사 · `ai_runs` 사람 읽기 거부 · 대화 끄기 칸 사람 직접 쓰기 거부 · 판정 키 역할별(어드민 · 매니저 O, 스태프 · 알바 · 운영자 · 집주인 X) · 남의 회사 run 잇기 거부.

## 2026-12-15 AI 손님 메시지 묶음 E0 — 지식베이스 화면 (`202701010101`, 로컬만 · 운영 미적용 · 커밋 전)

- **KB 표 4개(`knowledge_items` · `knowledge_item_texts` · `knowledge_topics_custom` · `knowledge_candidates`) 읽기 정책 「<표>: viewers can read」** = `has_capability(org, auth.uid(), 'guest_messages.view') or organization_id = any(platform_access_organization_ids())` — 승인된 지원 접근 운영자는 읽기만(51a §9-2a · §10-4). 선택 조직 RESTRICTIVE 정책 · 사람 쓰기 정책 없음은 그대로(위 묶음 B 줄의 「운영자 0행」은 이 4개 표에선 바뀜).
- **`ai_kb_usage_counts`**: `revoke execute from public, anon, authenticated` · service_role 만 · 첫 인자 `p_organization_id` 필수(호출 서버가 세션 회사).
- **`ai_kb_undo_approve`**(E0f, `202701080101`): security definer · `search_path ''` · `revoke all from public, anon, authenticated` · service_role 만 실행. 조직 id · 사람은 서버가 세션에서 넘기고, 함수가 모든 줄을 그 조직 조건으로 고른다(다른 회사 id 면 `not_found`). 로컬 시험 `scripts/dev/ai-msg-e0f-role-sim.sql`.
- 서버 액션 `src/actions/knowledge-base.ts`(공용 — PC · 모바일): 판정 한 곳 `KB_ACTION_CAPABILITY` / `canDoKbAction()` — **읽기 = `guest_messages.view` · 쓰기(만들기 · 고치기 · 날짜로 끝내기 · 승인 · 합쳐 승인 · 거절 · 넘긴 일 후보 · 주제 더하기) = `guest_messages.reply`(매니저 · 어드민) · 항목 지우기 = `guest_messages.manage`(어드민)**. 지원 보기(supportMode)는 쓰기 · 지우기 `forbidden`. 거부는 redirect 없이 결과로. 쓰기는 service_role + `.eq("organization_id", 세션 회사)` — 건물 · 방 · 후보 · 넘긴 일 · 대화 모두 세션 회사 조건으로 다시 읽어 확인.
- 시험 `scripts/dev/ai-msg-e0-role-sim.sql`(로컬 · rollback, 50/0 — 아래 비밀번호 저장소 22개 포함): 어드민 · 매니저 · 지원 운영자 = A 읽기 O · 스태프 · 알바 · 집주인 0줄 · 모두 B 0줄 · 승인 없는 B 를 고른 운영자 0줄 · 운영자 · 매니저 직접 쓰기 막힘 · 쓰인 횟수 함수 사람 역할 · anon 거부 · 기본 언어 갈래 · B 후보에 A 방 외래 키 거부 · 정책 4개 지원 갈래.
- **지원 보기 읽기(E0 결정 4)**: `src/actions/guest-conversation-ai.ts` 의 출처 · 근거 칩 · 근거 글(`getEvidenceText`) · KB 개수를 지원 보기에도 연다(읽기 정책 지원 갈래와 같은 범위). 쓰기(대화 AI 끄기 · 켜기)는 그대로 `forbidden`.
- 알아 둘 것: KB 읽기 정책의 지원 갈래로 승인된 지원 운영자는 `knowledge_candidates.draft_body` 원문(가리기 전 손님 · 직원 글)을 읽을 수 있다 — `guest_messages` 지원 읽기와 같은 노출 수준(화면 액션은 저장소 값을 가려서 보냄).

## 2026-12-16 AI 손님 메시지 E0g — 옛 `room_access` 비우기 · 직원 화면 꺼내기 이유 3개 (`202701090101`, 로컬만 · 커밋 전)

- `property_operation_infos.room_access` 는 늘 `[]`(check) — 옛 RLS(활성 멤버 읽기)로 평문 방 번호가 나가던 길이 닫혔다. 직원 화면은 서버(service_role)가 `reveal_access_codes` 로만 꺼낸다(화면 한 번에 한 번 · 200개씩 · 꺼낼 때마다 기록). 함수 GRANT 그대로(service_role 만 · SECURITY DEFINER · `search_path = ''`).
- 새 이유 셋은 actor 필수 · 받은 id **전부**가 그 회사의 손님용 방 출입 번호 줄(방 줄 또는 확인 필요 줄)이어야 하고, 하나라도 안 맞으면 전체 42501(값 · 기록 없음):
  - `staff_duty` — `cleaning.work` + 오늘(Asia/Tokyo) 그 사람 `cleaning_assignments` 의 같은 건물 · 방(방 이름이 건물의 방 하나에만 맞음) 또는 같은 이름 확인 필요 줄. 앱 `/mobile/shift/today` 입장 권한 · 배정 조회와 같음.
  - `staff_calendar` — 그 회사 활성 멤버(옛 칸 RLS `current_user_active_organization_ids` 와 같음 — 모든 역할). 지원 보기 운영자는 멤버가 아니라 거절(앱도 지원 보기면 부르지 않음).
  - `staff_conversation` — `guest_messages.view` + (`manage` 또는 `property_info.edit`)(앱 `canSeeStaffCodes` 와 같음) + 그 회사 대화 + **서버가 확인한 건물 id `p_building_id`(필수 — 함수 인자 6개, 옛 5개짜리는 drop)**: DB 가 그 건물이 같은 회사인지, 대화의 `room_id` 건물 · 없으면 `property_id` → `properties.building_id` 를 알면 그와 같은지, 받은 줄 모두 그 건물인지 다시 본다(별칭 이름 대화도 통과 · 다른 건물 id 는 42501). 위조해도 얻는 것 없음 — staff_conversation 이 되는 사람은 모두 `staff_view` 도 되는 사람. + 그 대화 방(`room_id`, 없으면 이름이 하나에만 맞는 방) 또는 대화 방 이름과 같은 확인 필요 줄.
- **매니저도 방 비밀번호 관리(2026-12-16 사용자 결정)**: `write_access_code` 와 `reveal_access_codes(staff_view)` 의 DB 권한 확인이 `guest_messages.manage` → **`guest_messages.view` + (`guest_messages.manage` 또는 `property_info.edit`)**(매니저 `cs_staff` 포함). 앱 `ACCESS_CODE_ACTION_CAPABILITY.manage` 같은 규칙(넣기/바꾸기 · 방 고르기 · 지우기 · 보기). 방 번호뿐 아니라 건물 공용 출입 번호 · 와이파이 이름 · 비밀번호 줄에도 같은 권한(지금 캘린더 편집 창의 매니저 범위와 같음). 지원 보기는 그대로 읽기만(앱 `forbidden`, 운영자는 멤버 아님). 직원 · 알바 · 다른 회사는 42501.
- 방 이름 맞추기는 `public.access_code_label_key(text)`(immutable · `search_path ''` · service_role 만) — 공백 · NBSP · 전각 공백 묶음 → 공백 하나 · 앞뒤 자르기 · 소문자. 앱 `cleanLabel` 과 같음.
- 마이그레이션 옮기기는 지식베이스에서 지운 번호를 되살리지 않는다 — 방 entry 줄(방 줄 · 확인 필요 줄)이 있던 건물에서 방에 정확히 맞는데 줄이 없으면 아무것도 안 넣고(확인 필요 줄도 — 직원 화면에 보이므로), 방에 안 맞는 값만 `needs_review` 줄로(같은 값이 이미 있으면 안 넣음). 공용 줄만 있던 건물은 E0 규칙대로 방 줄로 옮긴다. 비우는 update 동안만 `property_operation_infos_touch` 트리거를 끈다(`updated_at` 보존). 배포 순서 = 앱 먼저 → 마이그레이션. 운영 적용 전 「옮기지 못하고 비워질 줄」 개수 확인 쿼리(값은 안 꺼냄, 0 이어야 함)는 51a §10-9a.
- `ai_fill` 은 여전히 DB 권한 확인이 없다(서버가 세션 권한을 본 뒤 부름 — E0 그대로). 자동 안내는 사람 없이 돌아 actor · 대화 null 로 기록된다.
- 시험 `scripts/dev/ai-msg-e0g-role-sim.sql`(로컬 rollback · 마이그레이션 두 번): 비우기 · 값 보존 · check · GRANT · 어드민/매니저/직원/알바/다른 회사/지원 보기 × 이유 셋 · staff_view · 쓰기 · 별칭/다른 건물 대화 · 되살리지 않기 · 중복 방지 · updated_at 보존 · 공백 키 — 80개 PASS.

## 2026-12-15 AI 손님 메시지 묶음 E0 — 방별 손님용 비밀번호 저장소 (`202701010102`, 로컬만 · 운영 미적용 · 커밋 전)

- **`access_codes` · `access_code_reveals`**: RLS 켬 · 정책 0개 · `revoke all from public, anon, authenticated, service_role` 뒤 service_role 에 `access_codes` = `select, insert, update, delete`(truncate 없음) · `access_code_reveals` = `select, insert` 만(보기 기록 고치기 · 지우기 불가). 화면 JWT 로는 표를 못 읽는다(값은 Vault, 표에도 끝 2자리뿐).
- **함수 3개**(`write_access_code` · `reveal_access_codes` · `mask_access_codes`): SECURITY DEFINER · `search_path = ''` · `revoke execute from public, anon, authenticated` · service_role 만. 첫 인자 조직(서버가 세션 회사). `write_access_code` 와 `reveal_access_codes(reason = staff_view)` 는 **actor 의 `guest_messages.manage` 를 DB 가 다시 본다**(`has_capability`, 아니면 42501). 건물 · 방이 그 조직 것인지도 DB 가 본다(22023). 값을 꺼내는 길은 `reveal_access_codes` 하나 — 기록을 먼저 쓰고 이 조직 id 의 값만 돌려준다.
- 서버 액션 `src/actions/room-access-codes.ts`: 판정 한 곳 `ACCESS_CODE_ACTION_CAPABILITY` / `canDoAccessCodeAction()` — **상태 목록 = `guest_messages.view`(지원 보기도, 끝 2자리는 null) · 저장 · 방 고르기 · 지우기 · 값 보기 = `guest_messages.manage`(어드민)**. 지원 보기 · 매니저는 `forbidden`. 모든 쿼리 `.eq("organization_id", 세션 회사)`.
- 답장 채우기(`ai-assist-server.ts`)는 초안 만들 때만 `ai_fill` 이유로 꺼낸다(보는 사람 id 기록) — **채울 줄만**, 출입 번호 줄은 코드를 볼 수 있는 사람(`guest_messages.manage` 또는 `property_info.edit` — 매니저까지, 2026-12-15 확정)일 때만, 와이파이 줄은 답장 권한자 모두(확정). 값 「보기」(`staff_view`)는 어드민만. `reveal_access_codes(reason = ai_fill)` 은 actor 권한을 DB 가 다시 보지 않는다 — **`p_actor` 를 세션 사용자로 넘기는 것은 부르는 서버 코드 책임**(`loadGuestAccessValues` 한 곳).
- 저장소 값 가리기는 `mask_access_codes`(값 반환 없음): 답장 도우미(임베딩 · `guest_reply_pairs.question_text` · 모델 입력 · 출력) · 메시지함 코드 못 보는 사람의 마지막 줄 · 대화 전체 보기의 우리 쪽 글(자동 안내 · 직원 · AI 초안, 2026-12-15 확정) · 검색 조각 · 검색어 · KB 항목 · 후보 화면 글 · 예약 패널 최근 메시지 · 넘긴 일 후보 저장(답 · 질문). 실패하면 도우미 · 후보 저장은 멈추고(보내고 닫기 자체는 성공) 메시지함은 숫자 묶음 전체를 가린다(영문 와이파이 비밀번호는 그 장애 동안 남는 한계). 검색은 코드 못 보는 사람에게 가린 본문에 검색어가 남은 본문 맞음만 돌려준다(앞부분 조각으로 값 알아내기 막기).
- `createCandidateFromHandoff` 는 클라이언트 `answer` 를, 「보내고 닫기」(`saveAsKbCandidate`)는 `original` · `body` 를 서버가 읽은 그 대화의 보낸 글(넘긴 뒤 · 같은 회사)과 맞춰 본 뒤에만 쓴다(앞쪽은 아니면 `invalid`, 뒤쪽은 후보 없이 성공).
- 시험(역할 시험 19개): 쓰기 · 끝 2자리 · 표에 값 없음 · 다시 저장 = 같은 줄 · 매니저 · 다른 건물 · 다른 회사 쓰기 거부 · JWT 역할 표 읽기 · 함수 실행 거부 · 어드민 보기 · `ai_fill` · 다른 회사 0줄 · 기록 줄 · 매니저 보기 거부(기록 없음) · 가리기 자리 표시 · 경계 · B 회사 가리기 변화 없음 · 지우면 Vault 도 지움 · 기록은 남음 · `/admin/ai-replies` 지원 기록 · service_role 보기 기록 고치기 · 지우기 막힘 · 코드 표 truncate 막힘.



## 2026-12-15 AI 손님 메시지 묶음 E1 — Beds24 가져오기 (`202701040101`, 로컬만 · 운영 미적용 · 커밋 전)

- 새 표 3개(`ai_import_job_items` · `ai_import_text_hashes` · `knowledge_source_dismissals`): RLS 켬 · `revoke all from public, anon, authenticated, service_role` 뒤 service_role 에 `select, insert, update, delete`(truncate 없음). 사람 쓰기 정책 없음 — 쓰기는 서버 액션 · 틱의 service_role + 세션 회사(틱은 판정 함수가 준 회사).
- 읽기: `ai_import_jobs` · `ai_import_job_items` · `knowledge_source_dismissals` = authenticated SELECT + 「<표>: viewers can read」(`has_capability(org, auth.uid(), 'guest_messages.view') or organization_id = any(platform_access_organization_ids())`) + 「org selected: <표>」 RESTRICTIVE. `ai_import_jobs` 는 이번에 지원 보기 갈래가 더해졌다(위 묶음 B 줄의 「운영자 0행」은 이 표에선 바뀜). **`ai_import_text_hashes` 는 사람이 못 읽는다**(authenticated 권한 없음).
- 모든 새 외래 키는 조직 포함 복합 키(다른 회사 실행 · 건물 · 후보 · 항목에 못 붙음).
- `ai_kb_import_due_organizations` = service_role 만(authenticated · anon 실행 회수).
- 액션 판정 한 곳 `KB_IMPORT_ACTION_CAPABILITY`(`src/config/ai-guest-policy.ts`): 보기 = `guest_messages.view`(지원 보기 포함) · 「지금 가져오기」 = `guest_messages.manage`(결정 6 — 어드민만) · 「자료가 틀림」 = `guest_messages.reply`(매니저도). 지원 보기는 보기만. 공용 액션이라 거부 = `forbidden`.
- 가져온 글은 저장 전 `mask_access_codes`(Vault) + 회사 와이파이 · 출입 번호 바꾸기 + 비밀 문장 지우기. Vault 실패면 저장하지 않는다(대체 가리기로 저장 없음).
- 회사별 AI 켜기: 판정 함수 · 실행기 모두 `ai_org_settings.enabled = true` 회사만(꺼지면 매일 실행 대상 아님 · 「지금 가져오기」 `ai_disabled` — 단 묶음 F 부터 세팅을 끝낸 적 없고 · 안 멈췄고 · 동의 둘 다 있는 새 회사의 「지금 가져오기」는 됨). 하루 매일 실행 상한 3번은 DB(`attempt` check + 고유 인덱스)가 보장.
- 시험: `scripts/dev/ai-msg-e1-role-sim.sql` 45개(어드민 · 매니저 · 지원 운영자 읽기 · 스태프 · 알바 0줄 · 다른 회사 0줄 · 해시 표 못 읽음 · 사람 쓰기 거부 · 고유 인덱스 · 시도 번호 상한 · skipped 결과 · 조직 외래 키 · 판정 함수 권한 · 06:00 전후 · 오늘 줄 · 도는 줄 · AI 꺼진 회사 · 일시 실패 30분 전/후 · 시도 3번 · 다시 못 하는 실패 · start_failed 다시 · 하트비트 멈춤 · 수동 성공/일시 실패 · Beds24 없는 회사).

## 2026-12-16 AI 손님 메시지 묶음 E2 — 참고 자료 (`202701050101`, 로컬만 · 운영 미적용 · 커밋 전)

- 새 표 3개(`knowledge_sources` · `knowledge_source_chunks` · `knowledge_mask_reports`): RLS 켬 · `revoke all from public, anon, authenticated, service_role` 뒤 service_role 에 `select, insert, update, delete`(truncate 없음). 사람 쓰기 정책 없음 — 쓰기는 서버 액션의 service_role + 세션 회사.
- 읽기: `knowledge_sources` · `knowledge_mask_reports` = authenticated SELECT + 「<표>: viewers can read」(`has_capability(org, auth.uid(), 'guest_messages.view') or organization_id = any(platform_access_organization_ids())`) + 「org selected: <표>」 RESTRICTIVE. **`knowledge_source_chunks` 는 사람이 못 읽는다**(authenticated 권한 · 정책 없음 — 임베딩 표와 같음). 가린 대목은 상세 액션(`getReferenceSourceDetail`, `src/actions/knowledge-reference-detail.ts`)으로 보기 권한자(`referenceList` — 지원 보기 포함)에게 **최대 20개**만 서버가 회사 조건으로 골라 준다(이미 가린 글 · 읽기 전용).
- 모든 새 외래 키는 조직 포함 복합 키(다른 회사 건물 · 방 · 자료 · 대목에 못 붙음).
- 함수 5개(`ai_reference_search` · `ai_reference_usage_counts` · `ai_reference_refresh_due_organizations` · `ai_reference_replace_chunks` · `ai_reference_sweep_due_organizations`) = service_role 만(authenticated · anon · public 실행 회수). `ai_reference_replace_chunks` 는 자료가 첫 인자 회사 것인지 잠금으로 확인하고 아니면 거절(P0002). `ai_reference_refresh_due_organizations` · `ai_reference_sweep_due_organizations`(버킷 `storage.objects` 를 읽음) 만 security definer(`search_path ''`), 나머지는 호출자 권한.
- 트리거 함수 2개(`knowledge_sources_enforce_limits` · `ai_import_job_items_drop_missing_source`) = 실행 권한 public · anon · authenticated 회수(트리거로만 돈다). **회사 한도는 DB 가 지킨다** — `knowledge_sources` 넣기 · 회사/종류/쪽/바이트 고치기마다 회사 advisory xact lock 안에서 파일 수 · 회사 쪽 · 회사 바이트 · 파일당 쪽/바이트 · 링크 수를 세고 넘으면 P0001(51a §10-13). 서버의 미리 세기는 안내용일 뿐 동시 요청은 이 트리거가 차례로 판정.
- 새 표 `knowledge_source_sweeps`(하루 정리 잡기): RLS 켬 · 정책 없음 · service_role 만 select/insert/update/delete.
- 버킷 `knowledge-sources` storage 정책 — **사람(authenticated) 정책은 읽기 하나뿐**(2026-12-16 독립 검사 반영):

  | 동작 | 정책 | 누가 |
  | --- | --- | --- |
  | 읽기(SELECT) | 「knowledge sources: viewers can read」 | 경로 첫 칸 회사의 `guest_messages.view` 또는 지원 보기 운영자. uuid 가 아닌 경로는 오류 없이 거부 |
  | 올리기(INSERT) | **없음** | 서버가 회사 한도 · 자료 줄을 먼저 만든 뒤 발급한 서명 올림 주소(`createSignedUploadUrl`, 경로 하나)로만 |
  | 지우기(DELETE) | **없음** | service_role(서버)만 |
  | 고치기(UPDATE) | **없음** | 덮어쓰기 없음 |

  예전 판의 「managers can upload」 · 「managers can delete」 는 마이그레이션이 이름으로 `drop policy if exists` 한다. 읽기 정책의 범위는 사용자 판정 대기(지금은 그대로).
- 액션 권한(서버 코드 몫, 51a §10-4): 보기 = view · 「가리기가 틀림」 신고 = reply · 자료 추가/삭제 · 다시 읽기 · 한도 = manage.
- AI 예산 합 함수 2개(`guest_reply_assist_cost_since_org` · `guest_reply_assist_cost_since`)는 본문만 바뀜(문서 읽기 비용 `kb_extract` 더함) — 호출자 권한 · `search_path ''` · service_role 만 그대로.
- 시험: `scripts/dev/ai-msg-e2-role-sim.sql` 158개(원본 해시 칸, 회사 한도 — 파일 수 · 처리 중 줄 · 바이트 · 파일당 쪽 · 쪽 예약 순서 · replace_chunks 최종 쪽 · 링크 수 · 설정 줄 없는 회사 기본값 · 거절 코드, 실행 항목 — 지워진 · 다른 회사 자료 null, 정리 대상 — 파일만 · 버킷만 · 오늘 잡음 · 틱, 사람은 어드민도 버킷 직접 올리기 · 지우기 거절 · service_role 은 지움, 예산 합 — kb_extract 셈 · 시험 실행 · 다른 회사 제외 포함, 대목 바꾸기 RPC — 다른 회사 거절 · 권한 · 전체 취소 · 상한 포함, 어드민 · 매니저 · 지원 운영자 읽기 · 스태프 · 알바 · anon 0줄 · 다른 회사 0줄 · 대목 표 못 읽음 · 사람 쓰기 거부 · 버킷 올리기/읽기/지우기/고치기 역할별 · 잘못된 경로 · check · cascade · 함수 권한 · 검색 순서 · 7일 판정 · 사용 수 · 판정 함수).

## 2026-12-16 AI 손님 메시지 E2 판정 반영 (`202701070101`, 로컬만 · 운영 미적용 · 커밋 전)

- **판정 ① 원본 파일은 서버만**: 버킷 `knowledge-sources` 의 「knowledge sources: viewers can read」 drop → **사람(authenticated) storage 정책 0개**. 읽기 · 지우기 = service_role, 올리기 = 서버가 발급한 서명 올림 주소(스토리지가 토큰을 확인하고 슈퍼유저로 넣음 — 정책 필요 없음). 화면은 원본을 내려받지 않고 가린 대목만 본다. `src` 확인: 버킷 접근은 모두 service 클라이언트(`src/actions/knowledge-reference.ts:203,227,237,370` · `src/lib/ai/reference-server.ts:477,847,852,859,862`), 사람 클라이언트는 `kb-reference.tsx:1027` 의 `uploadToSignedUrl` 뿐.
- **판정 ③ 다시 가리기**: 새 칸 `mask_fingerprint` · `remask_requested_at` — 사람 쓰기 없음(authenticated 는 표 SELECT 만, 정책도 SELECT 뿐), 읽기는 기존 「viewers can read」 정책으로 보여도 됨(해시 · 시각, 비밀 아님).
- 트리거 함수 `knowledge_sources_request_remask()` = security definer · `search_path ''` · 실행 권한 public · anon · authenticated 회수. 바뀐 원천 줄(`access_codes` · `property_operation_infos`)의 `organization_id` 회사만 찍는다 — 다른 회사 줄은 건드리지 않음(시험). 비밀값 재료 칸이 바뀔 때만(출입 코드는 값 · 회사, 건물 정보는 출입 칸 · 와이파이 키 · 건물 이름 · 회사) 찍고, 요청 시각은 뒤로 가지 않는다(`greatest(…, clock_timestamp())`).
- 새 함수 `ai_reference_remask_due_organizations` · `ai_reference_finish_remask` · 바뀐 `ai_reference_replace_chunks`(10인자) = service_role 만, 호출자 권한(`search_path ''`). finish · replace 는 자료가 첫 인자 회사 것이 아니면 P0002.
- 시험: `scripts/dev/ai-msg-e2-role-sim.sql` 189개(늦은 요청 안 덮음 · 먼저 본 시각으로 finish 하면 안 비움 · 와이파이 아닌 손님 키 · 출입 코드 값과 상관없는 칸은 안 찍힘 · 찍기는 updated_at 그대로 · 사람 원본 읽기 0 · 버킷 사람 정책 0 · service_role 은 봄 · 어드민/매니저 새 칸 쓰기 거절 · 메모만 바뀌면 안 찍힘 · 와이파이 · 출입 코드 넣기/고치기/지우기 → 그 회사만 · 다른 회사 안 찍힘 · 대상 판정(바로 · 30분 · 06:00 규칙 없음) · 틱 · replace/finish 비우기 규칙 · 함수 권한 · 한도 트리거 칸 목록).

## 2026-12-16 AI 손님 메시지 묶음 F — 세팅 마법사 · 시험 채팅 (`202701110101`, 운영 적용 2026-12-17 · 커밋함 · 푸시 전)

- 새 표 · 새 정책 없음. `ai_org_settings` · `ai_consents` · `ai_import_jobs` 쓰기는 그대로 service_role 만(사람 INSERT · UPDATE · DELETE · TRUNCATE 없음), 읽기는 기존 「viewers can read」.
- 새 · 바뀐 함수 `ai_run_reserve` · `ai_past_conversation_counts` · `ai_kb_import_due_organizations` · `ai_reference_refresh_due_organizations` · `guest_reply_assist_cost_since(_org)` 는 public · anon · authenticated 실행 회수, service_role 만.
- 서버 액션 `src/actions/ai-setup.ts`: 회사는 세션에서만. 보기 = `guest_messages.view` · 시험 채팅과 멈추기 = `guest_messages.reply` · 나머지와 **다시 켜기** = `guest_messages.manage`. 지원 보기(운영자)는 읽기만. 멈추기는 세션 클라이언트로 `ai_org_set_paused` 를 불러 DB 가 한 번 더 막는다.
- **켜기 문** 한 곳 `readOrgAiSwitch` · `isOrgAiOn`(`src/lib/ai/org-settings-server.ts`): `enabled` 이고 멈추지 않음. 읽기 실패는 한 번 더 읽고 그래도 실패면 꺼짐으로 본다. 저장해 둔 문구 고르기(모델 안 부름)는 이 문과 상관없이 된다.
- 동의: 매일 Beds24 가져오기 = 해외 처리 동의(`202701120101` 부터), 지난 대화 가져오기 · 켜기 전 회사의 「지금 가져오기」 = 지금 판 동의 두 가지(`aiImportBlock` 한 함수), 매일 참고 자료 다시 읽기 · 시험 채팅 = 국외 처리 동의. 가져오기 · 다시 읽기는 도는 중에도 다시 본다 — 지난 대화는 묶음마다, 참고 자료는 링크마다, Beds24(사람 · 매일 모두 시작할 때와 같은 문)는 읽기 전 · 뒤와 저장 전마다. 글 판 비교는 서버 상수.
- 시험 `scripts/dev/ai-msg-f-role-sim.sql`(로컬 · rollback, 91/0 — 2026-12-17 매일 고르기 조건 바뀐 뒤): 새 빈 회사의 어드민 · 매니저 · 스태프 · 파트타임 + 다른 회사 어드민 — 읽기 범위 · 직접 쓰기 거절 · 함수 실행 거절 · 멈추기/다시 켜기, 한도 예약, 매일 · 이어 하기 · 참고 자료 고르기, 백필 두 번 · 대상 기준.

## 2026-12-17 AI 동의 거두기 · 멈추기 (`202701120101`, 로컬만 · 운영 미적용 · 커밋 전)

- 권한: 거두기 · 다시 동의 · 다시 켜기 = `guest_messages.manage`, 멈추기 = `guest_messages.reply`. 서버 액션(`AI_SETUP_ACTION_CAPABILITY`)과 RPC 가 각각 본다. 지원 보기(운영자)는 읽기만.
- `ai_consent_revoke` = security definer · `search_path ''`, public · anon 실행 회수, authenticated · service_role 만. 본문에서 그 회사 멤버이고 manage 인지 확인(`42501`) — 다른 회사 어드민 · 매니저 · 스태프 거절. 액션은 세션 클라이언트로 불러 DB 가 한 번 더 막는다.
- `ai_consent_withdrawn` 은 service_role 만. 트리거 함수는 사람이 직접 못 부른다.
- `ai_org_set_paused(…, false)` 는 해외 처리를 거둔 채면 어드민이어도 `consent_required`. ~~동의 기록이 한 번도 없는 회사는 예전처럼 멈추고 다시 켠다.~~ → 2026-12-24 부터 동의 기록이 없는 회사도 다시 켜지 못한다(멈추기는 된다). DB 함수(`202702050102`)와 서버 액션이 같은 규칙이다.
  - **2026-12-24 바뀜(`202702050102_ai_unpause_requires_consent`, 운영 적용 끝 2026-12-24)**: 다시 켜기는 **살아 있는 해외 처리 동의**(`ai_consents` · `kind = 'overseas_processing'` · `revoked_at is null`, 옛 판도 됨)가 있어야 한다 — `ai_setup_finish` 와 같은 판정, 없으면 `consent_required`(`55000`).
    동의 기록이 한 번도 없는 회사도 이제 거절된다(앱의 `consentAllows(…, "live")` · `setAiPaused` 와 같은 결과). 권한 검사 · 잠금 · 멈추기 갈래 · 반환 · `search_path` · 실행 권한은 그대로이고, 멈추기는 동의와 무관하게 된다. 데이터는 바꾸지 않는다(지금 멈춘 · 켜진 상태 그대로).
    시험 `ai-unpause-consent-db.test.ts`(PGlite — 동의 없음 · 거둠 · 지금 판 · 옛 판 · 거둔 뒤 다시 서명 · 다른 종류만 · 다른 회사만 × 켜기 · 멈추기 · 권한 없는 사람, 바뀐 곳이 판정 한 군데뿐인지).
- `ai_consents` 사람 쓰기 정책은 여전히 없음(새 칸 `revoked_by` 포함).
- 동의 판정은 `consentAllows`(`src/lib/ai/setup-model.ts`) 한 곳: 매일 Beds24 가져오기 = 해외 처리(지금 판) · 지난 대화 가져오기 = 두 가지(지금 판) · 짝 · 후보 만들기 = 지난 대화를 거둔 채가 아님 · Claude · Voyage 로 보내는 모든 길 = ~~해외 처리를 거둔 채가 아님~~ → 2026-12-24 부터 살아 있는 해외 처리 동의가 있음(`live` — 옛 판도 됨, 기록이 없으면 안 보냄 · `canSendOverseas`, 부르기 직전). 번역(DeepL)만 「거둔 채가 아님」(`translationBlock`).
- `ai_setup_finish` = security definer · `search_path ''`, authenticated · service_role 만, 본문에서 그 회사 manage 확인(`42501`). `ai_reference_remask_due_organizations` 는 여전히 service_role 만.
- 지난 대화를 거둔 뒤의 승인 취소 · 되돌리기는 service_role 이어도 트리거가 거절한다(`55000`).
- 시험 `scripts/dev/ai-consent-revoke-role-sim.sql`(로컬 · rollback, 63/0). 2026-12-24: 「기록 없음: 어드민 다시 켜기」 기대값을 `55000` 으로 바꿈 — `202702050102` 가 적용된 DB 에서 63/0, 적용 전 DB 에서는 그 두 줄이 FAIL 이다.

## 2026-12-18 0-J J6c 1단계 — 옛 역할 없이 동작 (`202701180101` · `202701180201`, 운영 반영 끝 `dff0cf26` · 2026-12-18)

- 권한 내용은 바뀌지 않는다 — 판정은 이미 단계(`has_capability` → `has_tier_capability`). 적용 전후 로컬 회사의 활성 멤버 전원 권한 키가 같음을 확인.
- 새 함수 `default_role_for_tier` · `default_team_kind_for_tier` = `search_path ''`, public · anon · authenticated 실행 회수, service_role 만. 트리거 함수 `memberships_fill_role_tier` = security definer · `search_path ''`, 사람이 직접 못 부름.
- 다시 정의한 `member_employment_type` · `memberships_default_team` · `invite_codes_tier_guard` · `join_organization_with_invite_code` · `apply_membership_change` · `approve_annual_leave_request_atomic` 은 security · `search_path` · 실행 권한이 이전과 같다(가입 · 연차 승인은 `public`, 나머지 `''` · 서비스 키만). 마이그레이션 끝 확인 블록이 어긋나면 멈춘다.
- `apply_membership_change` 동시 수정 확인 = 단계 · 상태(`p_expected_tier` · `p_expected_status`), 옛 `p_expected_role` 은 보내면 그대로 확인. 판정(J-D3 단계 규칙 · 스태프 아닌 사람 상태는 어드민만 · 마지막 어드민 `last_owner`)은 그대로.
- 초대 코드 판정(하는 사람 · 단계 순서 · 고용 형태는 어드민만 · 책임자)은 J5 그대로, 역할이 비면 채우기만 더함.
- 호환 트리거는 단계만 바뀐 고치기에서 맞지 않는 역할을 새 단계에 맞춘다(권한 판정은 단계라 권한은 그대로). 마지막 어드민 보호(`memberships_enforce_last_owner`, AFTER · 단계 기준)는 영향 없음 — 시험 `m10`.
- 시험 `scripts/dev/j6c-1-role-sim.sql`(실제 DB 역할 · JWT · 로컬 · rollback, 62/62 통과): 초대(단계만 · 옛 모양) → 가입 · 단계 바꾸기 · 정지 · 되살리기 · 매니저 거절 · 마지막 어드민 · 연차 승인(역할 있음 · 없음 · 옛 6인자) · 빈 회사 만들기(옛 모양 · 역할 생략) · 로그인 사용자 직접 호출 42501.

## 2026-12-18 0-J J6c 2단계 — 업무 데이터 서버 판정 (커밋 전)

- 연차 · 공지 · 청소 배정 · 근태 서버 코드는 `memberships.role` 을 읽지 않는다. 시급 판정 = `employment_type_history`(없으면 정직원), 교육 담당 = `cleaning_staff_profiles.trainer`, 사람 이름표 = `loadMemberDescriptors`(service role · `organization_id` 로 거름 · 읽기 실패는 던져 화면이 「빈 사람」으로 잘못 보이지 않게).
- 연차 승인 RPC 에 `p_approved_role` 을 넘기지 않는다(DB 기본 null). 공지 저장은 `target_roles` 를 쓰지 않는다 — 대상 판정은 J4 의 `is_announcement_target` 그대로.
- 앱 권한 판정은 단계 표 하나(`TIER_CAPABILITIES` · `capabilityAllowed`) — `capability_roles` · `membership_permission_overrides` 는 앱이 읽지 않는다(`permission-overrides*.ts` 삭제). `permission.manage` 는 앱 키 목록에서 빠짐(DB 줄은 3단계에서 지움).
- 주문 처리 판정 `canProcessOrders(orgId, userId)` 는 단계로(역할 인자 없음). 멤버 바꾸기 RPC `apply_membership_change` 는 8인자(`p_expected_tier` · `p_expected_status`), `setMemberRole` 삭제.
- 사람 이름표(게시판 작성자 · 멘션 · 버그 신고 · 할 일 공유 · 직원 목록 · 활동 로그)는 service role 로 `organization_id` 를 직접 걸어 `tier` · 팀 종류만 읽는다 — `role` 은 고르지 않는다(지킴이 `j6c-2-role-guard`).

## 2026-12-21 알림 채널 (0-I ①) — `notification_channels` · `notification_channel_subscriptions` (`202701220101` · 저장 함수 `202701220104`, **운영 적용 전**)

| 표 | authenticated | service_role | 정책 |
| --- | --- | --- | --- |
| `notification_channels` | SELECT 만 | SELECT · INSERT · UPDATE · DELETE | `notification_channels_select` — `organization_id = any(capability_organization_ids('integrations.read'))` |
| `notification_channel_subscriptions` | SELECT 만 | SELECT · INSERT · UPDATE · DELETE | `notification_channel_subscriptions_select` — 같은 조건 |

- 두 표 모두 RLS 켬 · `public` · `anon` 권한 없음. **쓰기 정책 없음 + authenticated 에 쓰기 GRANT 없음** — 쓰기는 서버 액션(`src/actions/notification-channels.ts`)이 `integrations.manage` 를 확인한 뒤 service role 로 하고, 모든 쿼리에 `organization_id` 를 직접 건다. 읽기 액션은 `integrations.read`. 공용 액션이라 권한이 없으면 `redirect()` 가 아니라 `forbidden` 을 돌려준다(`getAdminSessionForApi`).
- 채널 한 곳의 건물 범위 · 언어 저장은 `saveChannelOptions(channelId, { buildingIds, locale })` — 같은 권한(`integrations.manage`) · 같은 회사 조건으로 그 채널의 구독 전부를 **DB 함수 한 번(거래 하나)**으로 고친다: `notification_channel_save_options(p_organization_id, p_channel_id, p_building_ids, p_scoped_event_keys, p_locale)`(`202701220104`). 중간 실패로 일부만 바뀌지 않는다. 건물 id 는 그 회사 건물과 대조하고, 건물이 없는 사건의 구독에는 건물 범위를 넣지 않는다. 조건은 건드리지 않는다.
- 사건 켜기는 `enableChannelEvent({ channelId, eventKey, buildingIds, locale })` — 켜기와 건물 범위 · 언어를 한 번에 넣는 DB 함수 `notification_channel_enable_event(p_organization_id, p_channel_id, p_event_key, p_building_ids, p_locale)`. 「켜진 뒤 범위 저장이 실패해 전체 건물로 남는」 일이 없다.
- **두 저장 함수의 권한**: `security invoker` · `set search_path = ''` · EXECUTE 는 `service_role` 만(`public` · `anon` · `authenticated` 회수) — 로그인한 사용자는 자기 회사 채널이어도 직접 부를 수 없다. 권한(`integrations.manage`) · 회사 확인은 서버 액션이 하고, 함수는 넘겨받은 `p_organization_id` 안에서만 움직인다: 채널이 그 회사 것이 아니면 `channel_not_found`(P0002), 건물 id 하나라도 그 회사 건물이 아니면 `invalid_buildings`(22023), 고치는 문장은 `organization_id` + `channel_id` 로 건다. definer 가 아니라서 권한을 올려 주지 않는다. 확인: PGlite 시험 「저장 함수(0104)」 · 역할 시험 `rpc save` · `rpc enable` 줄.
- **같은 바깥 채널은 회사 안에서 하나.** `notification_channels.external_id`(그 자리가 가리키는 Slack 채널 id) 에 부분 고유 색인 `notification_channels_external_key` (`organization_id`, `provider`, `external_id`). 값은 서버가 넣지 않고 트리거가 따라오게 한다 — 채널을 올릴 때 `notification_channels_bind_slot`(BEFORE INSERT, 자리 줄을 `for share` 로 잠금), 자리의 채널이 바뀌거나 지워질 때 `organization_slack_targets_sync_channel`(AFTER INSERT · UPDATE OF `channel_id`, `channel_name` · DELETE). 둘 다 `security invoker` — 쓰는 역할(service role)의 권한으로 돌고, 로그인한 사용자는 두 표 모두 쓰기 GRANT 가 없어 트리거를 건드릴 길이 없다. 「채널 바꾸기」로 이미 다른 알림 채널이 쓰는 Slack 채널을 고르면 자리 쓰기 전체가 23505 로 되돌아간다 → `setSlackTargetChannel` 이 `already_added`, 올리기(`registerNotificationChannel`)도 `already_added`.
- **남는 자리 지우기**: 「채널 추가」가 만든 자리(`automation.ch_<Slack 채널 id>`, `isSlackChannelSlot`)만 지운다 — 그만둘 때 `discardChannelSlot(providerRef)`, 채널을 지울 때 `removeNotificationChannel`. 그 자리로 올린 알림 채널이 있거나(알림 설정이 걸린 채널) 자동화 받는 곳이 쓰면 지우지 않는다(`in_use`). 모든 쿼리에 `organization_id`. 제품이 정한 자리(`ops_alert` · `daily_report`) · 자동화 받는 곳 자리는 손대지 않는다.
- **「예약 정보 포함」(`notification_channels.include_booking_details`, `202701260101`, 운영 적용 전)**: 칸만 더했고 권한은 바꾸지 않았다 — 확인한 사실: `authenticated` 는 이 표에 SELECT 만 있고(표 단위 · 칸 단위 쓰기 GRANT 없음, 쓰기 정책 없음) 직접 켜고 끌 수 없다(PGlite 시험: `integrations.manage` 가 있는 사용자도 `permission denied`). 켜고 끄기는 `setNotificationChannelIncludeBooking(channelId, value)` — `integrations.manage` 확인 → service role 로 `id` + `organization_id` 를 같이 걸어 고친다(다른 회사 채널 = `not_found`, 권한 없음 = `forbidden`, 리다이렉트 없음). 손님 이름 · 금액이 채널로 나가는 설정이라 기록을 남긴다(`integration.channel_event_update`, `metadata.setting = "include_booking_details"`). 켜진 채널의 카드가 읽는 예약도 대기열 줄의 `organization_id` 를 직접 걸어 읽는다 — 줄에 다른 회사 예약 id 가 실려 와도 읽히지 않고 짧은 글로 나간다. `202701260102`(데이터만)는 권한을 건드리지 않고, 켜는 채널을 같은 회사의 구독 · 예전 자동화 받는 곳 · 자리로만 판정한다(다른 회사의 받는 곳이 같은 Slack 채널 id 를 가리켜도 켜지지 않는다 — PGlite 시험).
- **자동화 받는 곳 목록(`listOrgAutomationChannels`)**: 그 회사의 `notification_channels` · `automation_destinations` 를 `organization_id` 로 읽어 알림 채널로만 쓰는 자리를 뺀다(다른 회사 줄은 판정에 들어가지 않는다). 읽기가 실패하면 빼지 않는다.
- **채널 시험 발송(`testSlackTarget`)**: 권한은 그대로(`integrations.manage`). 그 채널의 설정(예약 정보 포함 · 구독 · 언어)과 회사 통화 · 기본 언어를 모두 `organization_id` 로 읽어 실제 글 모양으로 보낸다 — 값은 코드에 있는 견본이고 실제 예약은 읽지 않는다.
- 구독 · 대기열 줄은 (`channel_id`, `organization_id`) 외래 키라 다른 회사의 채널 id 를 넣을 수 없다(DB 가 막음).
- 건물 범위(`building_ids`)는 서버 액션이 그 회사의 건물 목록과 대조한 것만 저장한다. 조건 키는 DB 체크(`notification_channel_conditions_ok`)와 앱 검사가 같이 막는다.
- 함수 실행 권한: `notification_channel_conditions_ok(jsonb)`(조건 체크 — immutable · 표를 읽지 않음)는 `authenticated` · `service_role` 에 EXECUTE(`public` · `anon` 회수). 체크 제약이 부르는 함수라 표를 읽는 역할에 필요하고, 데이터는 돌려주지 않는다.
- `202701220103` 은 `automation_tick_if_needed()` 를 다시 만든다 — `security definer` · `set search_path = ''` 그대로, 실행 권한도 그대로(크론 전용 · `public` · `anon` · `authenticated` 회수). 바뀐 것은 깨우는 조건뿐이다(정시 발송 두 가지 + 10분 점검).
- 보내기 쪽 회사 분리: 서버 env 웹훅은 채널 알림에 쓰지 않는다(기본 회사 포함, `sendSlackMessage(..., { allowEnv: false })`) — 한 회사의 env 받는 곳으로 다른 사건이 새는 길이 없다. 퍼뜨리기(`fanOutToChannels`)의 연결 확인 · 기능 켬 확인 · 줄 되살리기도 모두 `organization_id` 를 직접 건다.
- `notification_slack_queue`(`202701220102`): 권한은 그대로 service role 만. `notification_slack_handoff_refill(integer)` 은 돌려주는 모양이 바뀌어 다시 만들었고 실행 권한은 service role 만(`public` · `anon` · `authenticated` 회수).
- 보내기(`runSlackQueue`)는 대기열 줄의 `organization_id` · `channel_id` 만 쓴다 — 채널 · 구독 · 출처(넘김 상태)를 모두 그 회사 조건으로 다시 읽고, 구독이 사라졌으면 보내지 않는다.
- 채널로 가는 글에는 손님 글 · 손님 이름 · 직원 개인 정보를 넣지 않는다(고정 문구 + 건물 · 방 코드 · 날짜). 그래서 채널에는 따로 「볼 권한」 검사가 없다 — 채널에 누가 있는지는 회사가 메신저에서 정한다. 링크는 대시보드(`/admin`)만이고 열 때 권한을 다시 본다.
- 실제 DB 시험: `src/lib/__tests__/notification-channels-sql.test.ts`(PGlite — 권한 있는 구성원은 자기 회사만, 권한 없는 구성원 0줄, authenticated 쓰기 거부, anon 읽기 거부, 다시 채우기 함수 authenticated 거부). 서버 액션: `notification-channel-actions.test.ts`(권한 없음 forbidden · 다른 회사 채널 id not_found · env 웹훅만으로는 연결 아님). 역할 시험 SQL `scripts/dev/notif-slack-queue-role-sim.sql` 도 새 키 모양으로 고쳤다(로컬 Supabase 전용 · rollback).

## 2026-12-30 유라 확인 카드 `yura_action_proposals` · `audit_logs.via` (`202702160101` · `202702160102`, Y6-0, **운영 적용 끝 2027-01-02**)

- `yura_action_proposals`: authenticated 는 본인 + 고른 회사 줄의 select 만(열 단위 — `input` · `before` · `undo_data` · `input_hash` · `reviewed_hash` 는 권한 없음). anon 없음.
- service_role 은 select · insert + 정해진 칸 update(주인 · 회사 · 만료 · 삭제 · TRUNCATE 불가). 함수는 security invoker 이고 service_role 만, `yura_proposal_purge` 와 그 도우미 `yura_proposal_trim` 은 cron 만.
- `audit_logs.via` · `via_ref`: authenticated 에 열 select 추가(줄 정책은 그대로).
- 카드의 실행은 누를 때마다 세션 · 권한 · 회사 · 회사 스위치를 서버가 다시 판정하고, 이미 있는 서버 액션을 그 사람 권한으로 부른다(51c §3).

## 2026-12-22 유라 도구 묶음 스위치 `yura_bundle_settings` (`202701290101`, Y5-0, **운영 적용 전**)

- 회사마다 유라의 도구 묶음을 어디까지 쓸지(`off` · `read` · `write` · `high`). 줄이 없으면 앱 등록부 기본값. 설계 [51c](../product/51c-yura-actions-plan.md) §6-2.
- GRANT: **public · anon · authenticated = 없음** · service_role = select · insert · update · delete 만(TRUNCATE 없음). `organization_features` 와 같은 방식 — 앱은 서비스 키로만 읽고 `organization_id` 를 직접 건다(`src/lib/ai-yura/tools/bundle-settings.ts`, 회사 id 는 세션 값).
- RLS 켬. 정책 select 하나 `yura_bundle_settings_select_members`(활성 구성원 · 자기 회사) — GRANT 가 되돌아가도 다른 회사 줄이 보이지 않게 하는 이중 잠금. 쓰기 정책 없음.
- `organization_id` 는 서비스 키로도 못 바꾼다(`forbid_organization_id_change` 트리거, 42501).
- 읽기 오류(표 없음 포함): 읽기 도구는 기본값, **쓰기 도구는 닫힘** — `organization_features`(못 읽으면 켬)와 반대다.
- 쓰는 화면 · 서버 액션은 아직 없다(Y6-0). 만들 때 `guest_messages.manage` 를 서버에서 확인하고 지원 보기는 막는다.
- 실제 DB 시험(PGlite): `src/lib/__tests__/yura-actions/yura-bundle-settings-sql.test.ts` — 두 역할의 읽기 · 쓰기 · TRUNCATE 거부, 정지된 구성원 0줄, 회사 바꾸기 거부, 모르는 값 거부.

## 2026-12-23 앱 Bearer API (R2-1 서버 바탕, DB · 정책 변경 없음)

직원 앱(React Native)이 부르는 `/api/app/v1/**` 의 인증 길. **새 권한 규칙은 없다** — 회사 · 단계 · 권한 키는 웹과 같은 코드가 정한다. 설계: `docs/planning/23a-rn-r2-design.md` §3 · §4.

**누구인지**
- `Authorization: Bearer <접근 토큰>` 만 본다(`src/lib/app-api/auth.ts`). 쿠키로 사용자를 정하지 않는다 — 쿠키만 보낸 요청은 401.
- 요청이 준 회사 id · `x-foldy-org` 는 쓰지 않는다. 회사는 서버가 고른다(`resolveActiveMembership`, 웹과 같은 함수).
- 지원 보기(운영자 읽기 전용)는 쿠키 쪽에만 있다. Bearer 세션은 늘 `supportMode: null` 이고 토큰 사용자의 회사다.

**세션 조립은 한 곳** — `src/lib/app-api/session-core.ts` 의 `assembleAppSession()`.
- 웹 `getCurrentAppSession()`(쿠키 · 지원 보기 · 요청 캐시)과 앱 `buildAppSessionForUser({userId, email})` 가 같은 함수를 부른다.
- 온보딩 판정도 같다: `onboardingStateForUser(user)` 를 웹 `getOnboardingState()` 와 앱 로그인이 같이 쓴다.
- 시험 `app-api-session-parity.test.ts` 가 어드민 · 매니저 · 스태프 · 운영자 · 두 회사 소속에서 두 결과가 같은지 비교하고, 경우마다 **고정한 기대값**(고른 회사 · 단계 · 권한 키 · 도착 화면)과도 맞춘다.

**확인 단계 두 가지**

| 단계 | 하는 일 | 쓰는 곳 |
| --- | --- | --- |
| 읽기(`read`) | `getClaims(jwt)` 로 서명 · 만료 확인 → 공용 세션 조립 | `GET /me` 등 읽기 |
| 엄격(`strict`) | 위 + Auth 서버 `getUser(jwt)` + 잠금 표 `auth_account_locks`(사용자 id **와** 이메일) | 쓰기 · 회사 바꾸기 · 출입 코드 보기 · 웹 화면 세션 넘기기 |

- 소속 정지 · 탈퇴 · 단계 변경은 두 단계 모두 다음 요청부터 반영된다(요청마다 DB 에서 읽음).
- 계정 정지와 잠금은 토큰만 봐서는 모른다. 엄격 단계가 본다: `getUser` 의 403 `user_banned` 또는 돌려받은 사용자의 정지 기한(`banned_until`)이 아직 남음 → `disabled`, 잠금 표에 풀리지 않은 줄 → `locked`.
- **만료와 장애를 나눈다**: 만료된 토큰 · 만료 시각이 없는 토큰은 401 `unauthorized`(앱이 갱신한다). 인증 서버에 닿지 못했거나 모르는 오류는 503 `unavailable`.
- **닫힌 쪽**: `getUser` 나 잠금 표 확인을 못 하면 통과가 아니라 503 `unavailable`(`readAccountLock` 이 `unknown` 을 돌려줌). 권한 표를 못 읽어도 503.
- 익명 키 · 서비스 키 · 익명 로그인 토큰은 사람이 아니므로 401.

**Supabase 클라이언트** — `src/lib/app-api/supabase.ts`. 쿠키를 읽거나 쓰지 않고 세션을 저장하지 않는다. 사용자 권한 클라이언트(`createAppUserClient`)는 앱 토큰 + 서버가 정한 회사(`x-foldy-org`)로 RLS 를 지난다.

**응답 약속** — 오류는 `{ok:false, errorKey}`(문장 없음), 모든 응답 `Cache-Control: no-store`. 401 로그인 · 403 권한/상태 · 409 · 429 한도 · 503 점검/확인 실패. 표는 `src/lib/app-api/contract/errors.ts`.

**로그인** (`POST /auth/login` · Google 은 `POST /auth/google`, 아래)
- 비밀번호 로그인은 웹과 같은 본체 `runPasswordLogin`(보안 문자 · 잠금 · IP 한도 · 잠금 안내 메일 · 시도 한 번)을 쓴다. 세션만 두 개(앱용 · 앱 안 웹 화면용) 연다. 둘 다 평소 로그인이라 Access Token 훅(`202612020005`)이 그대로 걸린다.
- 토큰은 `ready` · `needs_profile` · `needs_membership` 에만 준다. 정지 · 탈퇴 · 계정 정지 · 운영자 전용은 방금 연 두 세션을 닫고 상태만 돌려준다.
- 세션을 연 뒤 잠금 표(사용자 id · 이메일)를 다시 본다(훅은 확인에 실패하면 통과시키므로). 잠겼으면 연 세션을 모두 닫고 `locked`, 확인하지 못하면 닫고 503. 두 번째 로그인이 실패해도 모두 닫고 토큰을 주지 않는다.
- 없는 계정 · 틀린 비밀번호 · 비밀번호 확인 전에 거절된 정지 계정은 모두 같은 답(`invalid`)이다.
- 인증 서버 장애 · 모르는 오류는 `invalid` 가 아니라 503 `unavailable`. 로그인 호출이 예외로 끝나면 그 시도는 실패 횟수에 세지 않는다(웹 로그인도 같은 본체).

**Google 로그인** (`POST /auth/google`, 2026-12-24) — 몸통 `{ idToken, nonce }`, 응답은 비밀번호 로그인과 같다. 설계 · 오류 표: `23a` §4-2.
- 순서: 모양 확인 → IP 한도(`app_google_login`, IP 당 10분 30번 — 넘으면 인증 서버를 부르지 않고 429 `ip_limited` + `Retry-After`) → Supabase `signInWithIdToken` 두 번(세션 두 개) → 비밀번호 로그인과 같은 `finishAppLogin`(잠금 표 다시 보기 · 상태 판정 · 정지/탈퇴/운영자 전용이면 두 세션 닫기 · 로그인 기록 `method: "google"`).
- `nonce` 는 앱이 만든 원본이다(Google 에는 SHA-256 을 넘김). 인증 서버가 맞춰 보므로 가로챈 id 토큰은 다시 쓸 수 없다. Supabase 의 「Skip nonce check」는 켜지 않는다.
- 이메일 잠금 세기 · 보안 문자는 없다(틀릴 비밀번호가 없음). 잠긴 계정은 Access Token 훅과 잠금 표 확인이 막는다(`locked`).
- 정지 계정은 `disabled`(Google 이 본인임을 확인했으므로 숨기지 않음), 거절된 토큰은 `invalid`, 제공자 설정 · 인증 서버 장애는 503 `unavailable`.
- 토큰 · nonce · 이메일 · 인증 서버 오류 원문은 기록하지 않는다. IP 를 알 수 없는 환경(Vercel 밖)에서는 비밀번호 로그인처럼 IP 한도가 세지지 않는다.

**로그아웃** — 그 토큰의 세션만 닫는다(`scope: local`). 같이 보낸 웹 화면용 토큰은 같은 사람 것일 때만 닫는다. 이미 끝났거나 이미 닫힌 세션이면 성공으로 답한다(두 번 불러도 200). 앱 토큰이 끝났어도 웹 화면용 토큰이 진짜이면 그 세션은 닫는다. 로그아웃 기록(`account.logout`)은 이번 요청이 앱 세션을 실제로 닫았을 때만 남긴다.

**웹 화면 세션 넘기기** (`GET /auth/app-session`)
- 전용 헤더 `X-Foldy-Web-Session: v1 <access_token> <refresh_token>` 이 있어야 한다. 없으면 403(다른 사이트의 링크 · 폼은 이 헤더를 붙일 수 없다).
- 헤더를 읽자마자 이전 로그인 쿠키와 지원 보기 쿠키를 지운다 — 뒤에서 403 · 503 으로 끝나도 앞사람이 로그인된 채 남지 않는다. 사람이 바뀌면 웹 로그아웃처럼 이 기기의 푸시 구독 · 기기 기억도 지운다(같은 사람이면 그대로). 그 뒤 엄격 확인을 지나야 새 쿠키를 심는다. 응답은 스크립트 없는 빈 화면 200(넘기기 아님) · `no-store`.
- 헤더와 토큰은 기록하지 않는다.

**미들웨어는 그대로** — 건드리지 않았다. 그래서 두 가지가 위 약속과 모양이 다르다: 서비스 점검 중 503 몸통은 `{error: ...}`, 지원 보기 쿠키가 섞인 쓰기의 403 도 미들웨어 모양이다. 앱은 상태 코드로 판단한다.

## 2026-12-23 앱 손님 메시지 읽기 API (R2-3 서버, DB · 정책 변경 없음)

직원 앱이 손님 메시지를 읽는 길. **새 권한 규칙은 없다** — 웹 액션과 앱 API 가 같은 본체를 부른다. 설계: `docs/planning/23a-rn-r2-design.md` §5 · §7-1.

**주소 5개** (`/api/app/v1/guest-messages/…`, Bearer 만 · 읽기 단계 확인)

| 주소 | 하는 일 | 웹 액션 |
| --- | --- | --- |
| `GET conversations` | 목록(대기 + 처리 끝 첫 묶음) · 개수 | `listGuestConversations` |
| `GET conversations/more` | 처리 끝 다음 묶음(커서) | `loadMoreGuestConversations` |
| `POST search` | 이름 · 예약 · 본문 검색(몸통 `{q, building, channel}`) | `searchGuestConversations` |
| `POST rows` | 실시간 신호 뒤 줄 다시 읽기(id 최대 50개) | `refreshGuestRows` |
| `GET conversations/:id` | 대화 하나(메시지 · 예약 · 넘긴 일) | `getGuestConversation` |

**판정은 한 곳** — `src/lib/guest-messages/read-core.ts`.
- 본체 5개는 세션과 DB 클라이언트를 받는다. 웹 액션(`src/actions/guest-messages.ts`)은 쿠키 세션으로, 앱(`src/lib/app-api/guest-messages.ts`)은 Bearer 세션으로 같은 본체를 부른다.
- 문은 `guestReadGate(session)` 하나: 회사 맥락 + `guest_messages.view`. 어드민 · 매니저는 읽고 스태프는 403 `forbidden`. 운영자 전용 계정은 403 `operator_only`.
- 순서: 인증(401) → 권한(403) → 입력 확인(400) → 읽기. 권한 없는 사람은 입력이 틀려도 403 만 본다.
- 회사 id 는 요청에서 받지 않는다(주소 · 몸통 · `x-foldy-org` 모두 무시). 모든 조회가 세션의 `organization_id` 로 거른다.
- **다른 회사 대화 id 는 「없음」** — 없는 id 와 같은 404 `not_found`(몸통도 같음). `POST rows` 에서는 `missing` 에 들어간다.
- 읽기는 웹과 같이 서버 키 클라이언트 + 회사 조건이다. **넘긴 일(`openHandoff`)만** 앱 토큰 + 서버가 정한 회사로 만든 사용자 권한 클라이언트(`createAppUserClient`)가 읽어 RLS 를 지난다(웹은 쿠키 클라이언트 — 같은 정책).
- 소속 정지 · 탈퇴 · 회사 정지 · 단계 내림은 받아 둔 토큰으로도 다음 요청부터 403. 회사를 바꾸면 이전 회사 대화는 404.
- 지원 보기 쿠키가 섞여 와도 Bearer 세션은 토큰 사용자의 회사만 본다.

**입력 확인** — 순수 파서(`src/lib/app-api/contract/guest-messages.ts`)가 길이 · 개수 · 모양을 본다: 대화 id 는 UUID, 검색어 길이 한도, `rows` 의 id 1~50개, 필터는 정해진 값만, 커서는 서버가 준 모양만. 틀리면 400 `invalid_request`. 몸통(`search` · `rows`)의 **모르는 칸은 무시**한다 — 계약에 칸이 늘어도 옛 서버가 깨지지 않게 하고, 값은 어디에도 쓰지 않는다(회사 id 를 넣어도 세션의 회사). 한도 숫자가 서버 상수와 같은지는 시험이 비교한다.

**응답** — 오류는 `{ok:false, errorKey}`, 모두 `no-store`. 성공 응답은 웹 액션의 반환값 그대로에 `live`(실시간 구독 값)만 붙는다. 대화 응답에는 `mediaExpiresAt`(저장된 사진 `stored: true` 의 서명 주소가 끝나는 시각, 30분)도 붙는다 — 그 밖의 사진 주소는 더 일찍 끝날 수 있어 앱은 사진 읽기가 실패하면 대화를 다시 읽는다. 계약 타입과 서버 타입이 어긋나면 컴파일이 실패한다(`CONTRACT_MATCHES_SERVER` — 깊게 펼친 뒤 엄밀히 비교해 안쪽 타입의 선택 칸 추가 · `any` 도 잡는다).

**기록** — route 는 메시지 본문 · 손님 이름 · 토큰을 `console` 에 찍지 않는다(시험이 확인). 검색어(손님 이름 · 전화번호일 수 있음)는 주소에 싣지 않는다 — 검색은 `POST` 몸통만 받고 `GET search` 는 없다(405). 접속 기록에는 주소만 남는다. 검색이 DB 에서 실패하면 오류 **이름 · 코드만** 남긴다(오류 문장에 검색어가 섞여 올 수 있다). 다른 갈래의 실패 기록은 오류 문장 그대로다.

**출입 코드 · 인증 단계**
- 우리 쪽 글(자동 안내 · 답장)의 출입 코드는 `guest_messages.manage` 또는 `property_info.edit` 가 없으면 목록 미리보기 · 줄 다시 읽기 · 검색 · 대화에서 가린다(웹과 같은 `guestVisibilityOf`). 못 보는 사람이 코드 값으로 검색하면 결과가 없다. 지금 단계 표에서는 어드민 · 매니저 모두 볼 수 있고, 시험은 보기만 가진 세션으로 가려지는 갈래를 고정한다.
- 대화 읽기는 `read` 단계다(웹 세션과 같은 수준). `strict` 는 쓰기 · 회사 바꾸기 · 전용 「출입 코드 값 보기」 API(아직 없음)에 쓴다. `strict` 로 올리지 않은 까닭: 남이 비밀번호를 틀려 잠근 계정의 직원이 일을 못 하게 된다.
- **한계**: 계정 정지 · 잠금은 받아 둔 접근 토큰이 끝날 때까지 반영이 늦는다 — 그동안 그 계정은 대화 속 코드를 읽을 수 있다. 소속 정지 · 단계 변경은 요청마다 DB 에서 읽어 바로 반영된다.

**실시간 — 앱이 직접 구독한다. 정책 변경 없음.**
- 값은 응답의 `live` 로 서버가 준다: 토픽 `guest-messages:<organization_id>` · 이벤트 `change` · private broadcast. 앱이 회사 id 로 토픽을 짓지 않는다.
- 신호에는 본문이 없다: `{table, eventType, id, organization_id, conversation_id?, provider_booking_id?}`. 앱은 신호를 받으면 `POST rows` · `GET conversations/:id` 로 다시 읽는다(권한은 그때 다시 확인된다).
- 허용 판정은 기존 `realtime.messages` 정책 `guest_messages_live_viewers_receive` 그대로다: 활성 소속의 회사 토픽이고 `has_capability(org, auth.uid(), 'guest_messages.view')`, 또는 승인된 지원 보기 회사.
- 로컬 확인(실제 로그인 토큰, supabase-js `accessToken` 옵션 · `private: true`): 어드민 · 매니저 구독됨 → 메시지 한 줄 넣으니 신호 1개(내 회사 것만, 본문 없음). 스태프 · 다른 회사 사람 · 정지된 소속 · 만료 토큰은 채널 오류로 거절되고 신호 0개.
- 한계: 이미 붙어 있는 채널은 권한이 바뀌어도 다음에 다시 붙을 때(토큰 갱신 포함)까지 신호를 받을 수 있다. 신호에는 id 만 있고, 내용을 읽는 API 는 요청마다 권한을 다시 본다.

**시험** — `app-api-guest-messages.test.ts`(단계별 웹 액션 ↔ API 결과 표 비교 · 다른 회사 404 · 만료 · 위조 토큰 · 쿠키만 · 지원 보기 쿠키 · 소속 정지 · 회사 바꾸기 · 입력 한도 · 모르는 칸 무시 · 기록 없음(검색 실패 기록에 검색어 없음) · 출입 코드 가리기 — 보기만 가진 세션으로 목록 · 처리 끝 더 보기 · 줄 다시 읽기 · 검색 · 대화), `guest-messages-read-core.test.ts`, `app-api-contract.test.ts`. 로컬 Supabase + 개발 서버로 실제 토큰 호출 51개 확인 통과.
- 로컬 확인(넘긴 일 · 저장된 사진, 실제 로그인 토큰): 넘긴 일이 있는 대화의 `openHandoff` 가 어드민 · 매니저에게 보이고, 넘긴 일이 없는 대화는 null, 다른 회사 대화는 404 로 넘긴 일도 안 보인다. 같은 토큰으로 `ai_handoffs` 를 직접 읽어도 내 회사 1줄뿐(스태프 0줄). 저장된 사진은 `stored: true` 와 서명 주소가 오고, 그 주소가 200 으로 같은 내용을 돌려준다(서명을 떼면 400).

## 2026-12-24 앱 `/me` 건물 이름 표 (`buildingNames`, DB · 정책 변경 없음)

- `GET /api/app/v1/me` 가 선택 칸 `buildingNames` 를 준다 — 앱이 건물 이름을 보는 사람 언어로 그리는 데 쓴다(「건물 이름은 데이터」). 출처 · 규칙은 웹 `/mobile` 레이아웃과 같다: `getSessionBuildingCatalog(session)`(세션의 회사만, 쿠키에 기대지 않음) → `buildingNamesFor(catalog.all, 사용자 언어)`.
- **실리는 것은 이름뿐**: `names`(기준 이름 · 건물 키 · 세 언어 이름 → 보는 사람 언어 이름)와, 이 회사가 가진 건물이 걸릴 때만 `aliases`(웹 `getCanonicalPropertyName` 매처와 같은 순서 · 같은 판정을 데이터로 — 매처 파일 `room-label-normalization.ts` 의 `PROPERTY_MATCHER_RULES` 하나가 출처이고 판정 함수와 같은 글자 상수를 쓴다. 앱 · 앱 API 코드에는 건물 이름을 심지 않는다). 주소 · 출입 코드 · 지도 · 좌표 · 건물 id 는 싣지 않는다. 다른 회사 건물은 표에도 규칙에도 나오지 않는다.
- 회사는 토큰 사용자의 세션이 고른 회사 하나다(요청이 회사를 고를 수 없음). 회사 바꾸기 뒤 `/me` 를 다시 읽으면 새 회사 이름만 온다. 빈 회사는 `{ names: {} }`.
- 표를 만들다 실패해도 로그인 · 메뉴를 막지 않는다 — 칸을 빼고 200(기록은 오류 이름만). 카탈로그 읽기 실패는 웹과 같이 빈 카탈로그로 읽혀 빈 표가 간다(둘 다 앱은 받은 이름 그대로 그린다).
- 앱은 계약 폴더의 순수 함수 `localizeAppBuildingName(raw, buildingNames)` 로 **그릴 때만** 바꾼다. 필터 · 서버로 보내는 값은 기준 이름 그대로다.
- 시험: `app-api-building-names.test.ts`(웹 `localizeBuildingName()` 과 표 비교 — 회사 4종 × ko · ja · en × 입력 60여 개: 별칭 · 대소문자 · 모르는 건물 · 번역 없는 건물 · 빈 회사 · `__proto__` 같은 이름 · 깨진 표) · `app-api-me-building-names.test.ts`(언어별 · 회사별 · 읽기 실패 때 칸만 빠짐). 로컬 실제 토큰 확인 17개 통과(ko · ja · en, 회사 바꾸기 A → B → 빈 회사 → A, 주소 · 지도 · 좌표 없음). `/me` 응답 시간은 로컬에서 혼자 중앙값 7ms · 다른 읽기 2개와 동시에 13ms(건물 줄은 회사별 캐시).
- 한계(웹도 같음): 건물 이름이 글자 그대로 `__proto__` 면 표에 들어가지 않아 받은 이름 그대로 그린다.

## 2026-12-23 설비 체크표 (`202701300101_ai_kb_equipment`, 51a §10-18, **로컬만 적용 · 운영 적용 전 · 커밋 전**)

- 새 표 4개(`equipment_kinds_custom` · `equipment_values` · `equipment_findings` · `equipment_fill_runs`): RLS 켬 · `revoke all from public, anon, authenticated, service_role` 뒤 service_role = select/insert/update/delete, authenticated = **select 만**(TRUNCATE · REFERENCES · TRIGGER 없음), anon = 없음.
- 읽기 정책 「<표>: viewers can read」 = 다른 `knowledge_*` 표와 같은 모양(`has_capability(org, auth.uid(), 'guest_messages.view')` 또는 승인된 지원 보기 갈래) + RESTRICTIVE 「org selected: <표>」(`organization_id = any(selected_organization_ids())`).
- **사람 쓰기 정책 없음.** 쓰기는 서버 액션(`src/actions/knowledge-equipment.ts`)이 세션 회사 · 권한을 확인한 뒤 service_role 로만 한다 — 판정은 KB 화면과 같은 `canDoKbAction`(값 고치기 = `write`, 설비 더하기 · 지우기 · 링크 · 다시 읽기 = `referenceAdd`), 지원 보기는 읽기만. 가드는 `forbidden` 을 돌려준다(redirect 없음).
- 함수 5개 = `search_path ''` · 실행 권한 public · anon · authenticated 회수, service_role 만. `ai_kb_search`(9 인자)는 security invoker(예전 그대로), `ai_kb_approve_rooms` · `ai_kb_undo_approve_many` · `ai_equipment_set` · `ai_equipment_store_findings` 는 security definer. `ai_equipment_set` · `ai_equipment_store_findings` 는 받은 건물 · 객실 · 자료 id 가 `p_organization_id` 회사 것인지 안에서 다시 본다(다른 회사 id 가 하나라도 섞이면 아무것도 쓰지 않는다). `ai_kb_undo_approve_many` 는 승인한 본인 · 시간 안 · 같은 승인 묶음만.
- 자동 채우기는 **가린 대목**(`knowledge_source_chunks.body`)만 모델에 보낸다. 보내기 직전과 저장 직전에 출입 번호 · 비밀 값을 다시 가리고, 다시 가리기를 기다리는 자료(`remask_requested_at`)는 건너뛴다. 해외 처리 동의가 없거나 회사 AI 가 꺼짐 · 멈춤이면 **모든 길**(올리기 직후 · 다시 채우기 · 리스팅 · 매일)이 멈춘다(`consent_required` · `ai_disabled`). 회사 한도(`kb_extract`)에 든다.
- 리스팅 링크: 에어비앤비 · 부킹닷컴 페이지는 서버가 읽지 않는다(주소에서 번호만 꺼냄 · 번호를 못 꺼내면 거절). 막기는 공용 `safe-fetch`(`isChannelHost`)에 있어 참고 자료 링크 · 단축 주소가 옮겨 가는 곳 · 매일 다시 읽기에도 같이 적용된다. 번호가 `room_listing_links` 로 이 회사 객실에 이어진 것만, 이 회사 Beds24 자격으로 Beds24 API 만 부른다.
- 자동 보내기: 사람이 정한 설비 값만 근거가 된다. 모델이 답과 함께 돌려준 설비 키(손님이 물었거나 답이 기댄 것) 중 사람이 정하지 않은 것이 있거나 키 · 설비를 못 읽으면 `equipment_unconfirmed` 확인 항목이 붙어 자동으로 보내지 않고 초안으로 남는다.
- 로컬 확인(되돌리는 트랜잭션 · 실제 역할): 권한 있는 사람 읽기 됨 · 쓰기 · TRUNCATE 거절 · 함수 실행 거절 · 알바 / 다른 회사 0줄 · anon 거절.

## 2026-12-24 쓰지 않는 표 권한 정리 (`202702070101_revoke_unused_table_grants`, **운영 적용 끝 2026-12-24**)

예방으로 거두는 정리다. 화면 · 기능 동작은 바뀌지 않는다 — 읽기(SELECT)와 정책이 받쳐 주는 쓰기 권한 · 칸 단위 권한 · `service_role` 은 그대로다.

- **왜**: Supabase 는 `public` 에 새 표가 생기면 기본 권한(default privileges)으로 브라우저 역할(`anon` · `authenticated`)에도 표 권한을 붙인다. 그중 TRUNCATE · REFERENCES ·
  TRIGGER · MAINTAIN(PG17)은 앱이 쓰지 않는 권한이고, RLS 는 줄 단위 읽기 · 쓰기만 거른다. 그동안 표를 만들 때마다 따로 거뒀지만 빠진 표가 남았고 새 표에는 다시 붙었다
  (2026-12-10 후보 「표 TRUNCATE 회수」). 남은 것과 원인을 한 번에 정리한다.
- **1단계 — 모든 표**: `public` 의 일반 · 파티션 표 전부에서 `public` · `anon` · `authenticated` 의 TRUNCATE · REFERENCES · TRIGGER · MAINTAIN 회수. 표 이름을 적지 않고 카탈로그를
  돈다 — 환경마다 표가 다르고(저장소 마이그레이션에 없는 표 포함), 예전 회수 문장이 놓친 MAINTAIN 까지 잡고, 해당 권한이 있는 표만 고쳐 두 번 돌려도 같다. 실행 역할이 소유하지 않은
  표는 건너뛰고 NOTICE 로 알린다. 끝에 남은 것이 있으면 예외를 내고 전체를 되돌린다.
- **2단계 — 쓰기 정책이 없는 표**: `annual_leave_baselines` · `annual_leave_requests` · `attendance_open_session_reminders` · `complaint_comments` · `customer_complaints` ·
  `membership_permission_overrides` · `properties` · `rooms` · `transport_reimbursement_item_images` · `transport_reimbursement_items` · `transport_reimbursement_reports` 의
  INSERT · UPDATE · DELETE, `organizations` 의 DELETE 를 `anon` · `authenticated` 에서 회수. 쓰기 PERMISSIVE 정책이 없어 RLS 가 이미 막던 것을 권한에서도 막는다.
  **대상 기준**: 이 12개는 「운영에서 쓰기 권한이 있는데 쓰기 정책이 없는 표」다(운영 조회 2026-12-24). 로컬에는 기본 권한 차이로 `attendance_pay_allowances` · `beds24_sync_state` ·
  `capability_policies` · `capability_roles` · `review_translations` · `room_block_snapshots` · `room_blocks` · `room_daily_rates` 에도 쓰기 권한이 보이지만, 운영 조회에는 없어 뺐다.
  브라우저 역할은 이 표들에서 SELECT 만 남는다. `organizations`: 운영 `authenticated` 는 표 단위 SELECT · INSERT 만 남고(INSERT 는 정책 있음), UPDATE 는 원래 없다(`202612220104` 에서 회수).
  운영 `anon` 에는 `organizations` 의 INSERT · UPDATE · DELETE 가 이미 없다(운영 조회로 확인) — `anon` 을 같이 적은 것은 로컬을 운영과 같게 만들기 위해서다. 쓰는 길은 모두 service role 서버 코드 또는 security definer 함수다
  (표마다 확인 — 사용자 클라이언트 쓰기 없음 · 이 표에 쓰거나 `FOR UPDATE` 를 거는 invoker 함수는 `authenticated` 실행 권한이 없거나 그 표 자신의 트리거 함수).
  회수 전에 마이그레이션이 스스로 확인한다: 쓰기 정책이나 칸 단위 INSERT · UPDATE 권한이 하나라도 있으면 예외 · 전체 되돌림(표 단위 revoke 는 칸 권한까지 지우므로).
  알아 둘 것: `SELECT … FOR UPDATE` 는 UPDATE 권한이 필요하다 — 앞으로 이 표들을 사용자 권한으로 잠그려면 definer 함수나 service role 로 한다.
- **3단계 — 원인(기본 권한)**: `alter default privileges for role postgres in schema public` 으로 `anon` · `authenticated` 의 같은 네 권한을 회수. 마이그레이션 · SQL Editor 가
  만드는 표는 `postgres` 소유라 새 표에 더는 붙지 않는다. SELECT · INSERT · UPDATE · DELETE 의 기본값과 `service_role` 은 바꾸지 않는다. `supabase_admin` 의 기본 권한은
  `postgres` 가 바꿀 수 없어(`permission denied to change default privileges`, 로컬 확인) 건드리지 않는다 — 그 역할이 `public` 에 표를 만들면 그 표는 따로 본다.
- **새 표 규칙**: `revoke all on table … from public, anon, authenticated` 먼저 → 필요한 권한만 마이그레이션에서 직접 `grant`(위 Core Rules). 기본 권한의 SELECT · INSERT · UPDATE ·
  DELETE 는 이 마이그레이션이 바꾸지 않아 환경마다 다르게 남는다 — 로컬 Supabase 는 브라우저 역할에 붙지만 다른 환경은 그렇지 않을 수 있으므로, 로컬에서 읽힌다고 권한이 있는 것이 아니다.
- **로컬 확인(되돌리는 트랜잭션, 2026-12-24)**: 권한 줄 5,186 → 4,777. 빠진 409줄은 모두 의도한 것(표의 네 권한 333줄 · 2단계 68줄 · 기본 권한 8줄), 새로 생긴 줄 0, 칸 권한 · 함수 실행 권한 ·
  정책 변화 0, `service_role` 변화 0, 다시 돌려도 차이 0. 실제 역할로: 적용 전 TRUNCATE 됨 → 적용 뒤 42501, 점검 모드의 `anon` SELECT · 칸 단위 UPDATE 권한 유지.
- **시험** `src/lib/__tests__/table-grants-cleanup-migration.test.ts`(36개 — 모양 · 코드 훑기 13개 + PGlite 실제 역할 23개): 적용 전 → 뒤 TRUNCATE 거절 · 읽기 · 정책 있는 쓰기 · 칸 단위 UPDATE ·
  점검 모드 anon SELECT 유지 · 빠진 권한이 의도한 것뿐 · 칸 단위 REFERENCES 만 있는 표도 거둠 · 새 표에 안 붙음 · `service_role` 그대로 · 저장소에 없는 표가 있을 때 / 없을 때 · 두 번 실행 ·
  쓰기 정책 / 칸 권한이 있으면 멈춤 · 소유하지 않은 표 건너뛰기. 코드 훑기는 `src` · `apps` · `scripts`(서비스 키로 도는 개발용 시드 5개만 허용)와 직원 앱 API 의 사용자 클라이언트까지 본다.
  회수 문장 · 회수 전 확인 · 감지 조건을 하나씩 뺀 변형은 시험이 실패로 잡는다. 1 · 3단계 끝의 「남았으면 예외」는 이중 확인이라, 그것만 빼면 시험은 그대로 통과한다(정상).
- **적용**: 운영 적용 끝 2026-12-24(대시보드). 적용 뒤 읽기 조회로 확인: 네 권한 0줄 · 대상 12개 표는 읽기만(`organizations` 는 INSERT 도) · 정책 수와 `service_role` 권한 그대로 · 기본 권한에서 브라우저 역할 빠짐. 다른 환경에 적용할 때는 머리 주석의 「적용 전 확인 · 저장」 쿼리를 먼저 돌린다. 앱 배포와 순서 무관 · 데이터 변경 없음.
- **제품 영향**: 회사 값 · 표 이름에 기대지 않아 어느 환경에서도 같은 결과다. 새 회사 · 빈 회사에 차이 없음.

## 2026-12-24 앱 손님 메시지 쓰기 API (R2-4 서버, DB · 정책 변경 없음)

직원 앱의 대화 화면이 모바일 웹과 같은 일을 하는 길. **새 권한 규칙은 없다** — 웹 액션은 껍데기가 되고, 웹 액션과 앱 API 가 「세션과 클라이언트를 받는 본체」 하나를 부른다. 설계: `docs/planning/23a-rn-r2-design.md` §3 · §4-3 · §5 · §7-1 · §7-5 · §7-6. 모바일 웹에 없는 것(과거 답장 후보 · 설정)은 만들지 않았다.

**1차 — 주소 7개** (`/api/app/v1/guest-messages/…`, Bearer 만 · 모두 `strict`)

| 주소 | 하는 일 | 웹 액션(실제 export) |
| --- | --- | --- |
| `POST conversations/:id/replies` | 답장(`idempotencyKey` 필수) | `sendGuestReply` |
| `POST outbox/:id/retry` | 다시 보내기(`confirmUncertain` — 결과 모름 확인) | `retryGuestOutbox` |
| `POST conversations/:id/notes` | 내부 메모 | `addGuestInternalNote` |
| `PUT conversations/:id/state` | 처리 끝 · 되돌리기 · 나중에 · 풀기 | `setGuestConversationDone`(끝 · 되돌리기) · `snoozeGuestConversation` · `unsnoozeGuestConversation` |
| `POST conversations/:id/photo-uploads` | 사진 올릴 자리(서명된 올리기 토큰) | `prepareGuestReplyPhotoUpload` |
| `POST messages/:id/translation` | 손님 말 번역 | `translateGuestMessage` |
| `POST conversations/:id/reply-preview` | 답장 번역 미리 보기 | `previewReplyTranslation` |

**2차 — 주소 12개**

| 주소 | 단계 | 하는 일 | 웹 액션 |
| --- | --- | --- | --- |
| `GET conversations/:id/assist` | strict | AI 추천 · 근거 | `getReplyAssist` |
| `POST conversations/:id/assist/draft` | strict | AI 초안 | `draftGuestReply` |
| `POST assist-drafts/:id/feedback` | strict | 초안 평가 | `markAssistWrong` · `markAssistDiscarded` |
| `GET conversations/:id/inserts` | strict | 정해 둔 문구 · 건물 정보 넣기 | `getComposerInserts` |
| `POST conversations/:id/access-codes` | strict | 출입 번호 보기 | `getConversationAccessCodes` |
| `GET conversations/:id/ai` | read | 대화의 AI 상태 | `getConversationAiView` |
| `PUT conversations/:id/ai` | strict | AI 멈추기 · 다시 켜기 | `pauseConversationAi` · `resumeConversationAi` |
| `GET kb-evidence/:id` | strict | 근거 글 | `getEvidenceText` |
| `GET conversations/:id/task-form` | read | 업무 양식(만들 수 있는 종류 · 건물 · 방) | `getTaskFormContext` |
| `POST conversations/:id/tasks` | strict | 대화에서 업무 만들기 | `createTaskFromGuestMessage` |
| `GET stall` | read | 「받는 통로 멈춤」 경고 | 없음 — 웹은 페이지가 서버에서 바로 읽는다(`stall-core.ts` 의 같은 함수) |
| `POST check-now` | strict | 지금 확인하기 | `checkGuestMessagesNow` |

웹 액션 이름은 `src/actions/guest-messages.ts` · `guest-messages-assist.ts` · `guest-messages-compose.ts` · `guest-messages-access-codes.ts` · `guest-conversation-ai.ts` · `guest-messages-settings.ts` · `guest-message-tasks.ts` 의 export 와 대조했다(2026-12-24). 웹에만 있고 앱 주소가 없는 것: `getConversationProvenance`(앱은 `GET conversations/:id/ai` 응답에 같이 온다) · `getGuestMessageLinkForTarget`.

**판정은 한 곳** — 본체는 `src/lib/guest-messages/` 의 `write-core.ts` · `assist-core.ts` · `compose-core.ts` · `access-codes-core.ts` · `conversation-ai-core.ts` · `manual-check-core.ts` · `task-core.ts` · `stall-core.ts`. 앱 쪽 어댑터(`src/lib/app-api/guest-write.ts` · `guest-assist.ts`)는 인증 단계와 「운영자 전용 계정」(403 `operator_only`)만 보고, 권한 키 · 회사 조건 · 부작용은 본체가 웹과 똑같이 정한다.
- 권한 키는 웹 그대로다: 답장 · 메모 · 상태 · 사진 · 초안 · 평가 · 넣기 · AI 멈추기 = 답장 권한, 번역 · AI 상태 · 근거 글 · 업무 양식 = 보기 권한, 출입 번호 = 보기 + (`guest_messages.manage` 또는 `property_info.edit`), 지금 확인하기 = `guest_messages.manage`, 업무 만들기 = 보기 + 그 업무 종류의 만들기 권한. 스태프는 모두 403.
- **쓰기와 출입 번호 보기는 모두 `strict`** — 호출마다 계정 정지(403 `disabled`) · 잠금(403 `locked`) · 확인 못 함(503 `unavailable`)을 본다. 번역 두 개는 보기 권한이지만 사용량이 쌓이므로 `strict` 다. 근거 글(`GET kb-evidence/:id`)도 회사의 지식 글 본문이 나가므로 `strict` 다(2026-12-24 검사 뒤 바꿈).
- 회사 id 는 요청에서 받지 않는다. 대화 · 손님 말 · 발송 줄 · 초안 · 사진 · 넘긴 일 · 근거 글 id 는 모두 세션의 회사 안에서 다시 찾고, 다른 회사 것은 없는 id 와 같은 404 `not_found`.
- 순서는 본체가 정한다: 인증(401) → 권한(403) → 입력(400). 몸통이 틀려도 권한 없는 사람은 403 만 본다.
- 몸통 크기 한도는 **바이트**(UTF-8)로 센다(`readJsonBody` — 기본 16KB, 답장 · 업무는 주소마다 따로). `Content-Length` 가 한도를 넘으면 읽기 전에 400 이고, 헤더가 없거나 실제와 달라도 흘려 읽다가 한도에서 멈춘다. 로그인 · 회사 바꾸기 등 다른 앱 API 도 같은 함수를 쓴다. 계약의 `replyBodyMaxChars` · `taskBodyMaxChars` 는 이름만 글자 수이고 값은 바이트다(이름은 앱이 쓰고 있어 그대로 둠).
- 부작용은 웹과 같다: 활동 로그 · 알림 · 넘긴 일 자동 닫기 · 발송 큐 실행 · 번역 사용량 · 동의 · 한도 검사. 업무 만들기는 앱 토큰으로 만든 사용자 권한 클라이언트(`createAppUserClient`)로 써서 웹(쿠키 클라이언트)과 같은 RLS 를 지난다 — 그래서 `maintenance-create.ts` · `lost-item-create.ts` 에 선택 인자 `deps.supabase` 가 생겼다(안 주면 예전과 같음).
- 활동 로그의 기기 칸에는 앱이 보낸 `X-Foldy-Client` 가 `[Foldy ios/1.0.0] …` 로 남는다(R2-1 방식).

**중복 발송 0** — 답장은 `idempotencyKey`(영문 · 숫자 · `-` 8~80자)가 없으면 400. 같은 키로 다시 오면 같은 발송 줄 하나를 돌려주고(`duplicate: true`), 같은 키에 다른 글이면 409(`reason: "stale"`). 동시에 여러 번 와도, 응답을 잃은 뒤 다시 와도 같다 — 판정은 예전 그대로 DB 함수 `guest_message_enqueue_reply` 하나가 한다.
- **키는 답장 하나의 것**이다. DB 함수는 회사 + 키만 보므로(대화는 안 봄), 본체가 `duplicate` 일 때 기존 발송 줄의 대화를 회사 조건과 함께 다시 읽어 요청한 대화와 다르면 **넘긴 일을 닫기 전에** 409(`stale`)로 답한다 — 그 대화에는 아무것도 나가지 않고 닫히는 것도 없다. 줄을 확인하지 못하면 성공이라 하지 않고 500 `failed`. 같은 대화로 온 정상 재전송(웹 포함)은 예전처럼 `duplicate: true` 다. DB 변경 없음.
- 계약의 `newGuestIdempotencyKey(randomBytes?)` 는 안전한 난수로만 만든다 — 전역 `crypto` 가 없으면 `Math.random` 으로 넘어가지 않고 던진다(`secure_random_unavailable`). 앱은 기기의 난수 함수(16바이트)를 인자로 넣는다.
- **자동 재시도 금지(계약에 적음)**: 내부 메모 · AI 초안 · 초안 평가 · 다시 보내기 · 지금 확인하기.
- **업무 만들기 재전송(로컬 실제 DB 로 네 종류 모두 두 번 보내 확인, 2026-12-24)** — 수리 · 분실물 · 컴플레인 · 할 일 모두 `submissionId` 가 만드는 줄의 id 가 된다(`task` 도 `createTaskRecord` 에 `id: submissionId`). 같은 사람 · 같은 대화 · 같은 `submissionId` 로 다시 보내면 200 에 같은 `targetId` 이고 업무 줄 하나 · 대화 연결 하나다(「방금 내가 만든 것」 판정은 10분 안). 같은 사람이 **다른 대화**에서 같은 id 를 보내면 200 + `linkFailed: true` — 새 줄은 없고 그 대화에는 연결되지 않는다. **다른 사람**의 같은 id 는 컴플레인만 409 `task_conflict` 이고 수리 · 분실물 · 할 일은 500 `failed` 다(웹과 같은 동작이라 그대로 둠). 앞선 기록의 「할 일은 두 건」은 틀렸다.

**오류** — `{ok:false, errorKey, reason?}`, 모두 `no-store`. 웹이 구분하는 까닭은 `reason` 으로 그대로 간다.
- 409 `conflict`: `stale` · `direct_booking` · `unknown_channel` · `photo_channel` · `booking_not_sendable` · `translation_consent` · `task_conflict`
- 400 `invalid_request`: `too_long` · `too_many_photos` · `photo_missing` · `photo_too_large` · `photo_type` · `assist_placeholder`(빈칸 남음) · `missing_title` · `missing_building` · `invalid_room`
- 429 `rate_limited`: `translation_budget` · `cap`(이번 달 초안 한도) · `too_soon`(지금 확인하기 — 회사마다 1분에 한 번, `Retry-After: 60`)
- 503 `unavailable`: `translation_unavailable` · `assist_unavailable` · `consent_required`(AI 초안 — 회사의 해외 처리 동의 없음, 다시 시도로 안 풀림). 까닭 없는 503 은 계정 확인 실패다.
- AI 추천(`GET assist`)은 웹처럼 항상 200 이고 못 쓰는 경우는 `kind: "unavailable"` 로 온다.
- 웹과 다른 점 둘: 운영자 전용 계정은 API 에서 `operator_only`(웹은 `forbidden`), 아는 칸의 모양이 틀리면 API 는 400(웹은 조용히 버림).

**기록** — 본문 · 손님 정보 · 출입 번호 · 토큰은 `console` · 활동 로그 · 주소에 남기지 않는다. 출입 번호는 `POST`(주소에 값 없음)이고 응답은 번호 줄만이며, 권한 없는 사람에게는 직원용 번호를 비워 보낸다. 본체의 실패 기록은 `safe-log.ts` 의 `logGuestFailure` **하나**로 **오류 이름 · 코드만** 남는다(오류 문장에 본문 · 전화번호가 섞여 올 수 있다) — 쓰기 본체 · 읽기 본체(`read-core.ts`) 모두 이 함수를 쓰고, 웹 액션도 같은 본체라 같이 바뀌었다. 코드는 `error.code` → 문장 끝의 `failed: <코드>` 꼬리 → 고정된 단계 이름(`step_photo_verify` · `step_signed_upload` · `step_no_row` · `step_outbox_lookup`) 차례로 찾고, 본문은 남기지 않는다.

**지원 보기** — 미들웨어는 그대로다. 지원 보기 쿠키가 섞인 쓰기는 미들웨어가 403(`support_mode_read_only`, 미들웨어 모양)으로 막고, 읽기는 토큰 사용자의 회사만 본다.

**시험** — `app-api-guest-write.test.ts`(59) · `app-api-guest-assist.test.ts`(21): 단계별 웹 액션 ↔ API 결과 · 바깥 호출 표, 권한 묶음별 표, 다른 회사 id 전부, 정지 · 잠김 · 확인 못 함, 같은 키 · 동시 요청, 부작용 같음, 기록에 본문 · 번호 없음. 계약 ↔ 서버 타입은 `CONTRACT_MATCHES_SERVER` 가 컴파일에서 비교한다.
- 로컬 확인(로컬 Supabase + 개발 서버, 실제 로그인 토큰, 발송 스위치 꺼짐 · 바깥 키 없음) 49개 통과: 같은 키 2번 · 동시 6번 → 발송 줄 하나, 다른 글 409, 발송 줄은 모두 `queued`(보낸 시각 · 바깥 id 없음), 다른 회사 id 404, 스태프 403, 정지된 계정은 받아 둔 토큰으로도 쓰기 · 번호 보기 403 `disabled`, 지금 확인하기 동시 2번 중 하나만, 활동 로그 기기 칸 · 서버 기록에 본문 없음.
- 로컬 확인(빌드한 서버): 살아 있는 지원 보기 쿠키가 섞인 쓰기 13개 주소 모두 미들웨어 403 `support_mode_read_only`, 읽기와 지난 쿠키는 미들웨어를 지나 API 의 판정(토큰 없음 401)으로 간다. 개발 서버(`next dev`)는 이 작업 트리에서 미들웨어를 돌리지 않아 이 확인은 빌드한 서버로만 했다.
- 검사 뒤 더한 시험(2026-12-24): 같은 키 다른 대화 409 · 줄 확인 실패 500 · `duplicate` 때 넘긴 일 닫기의 기준 시각, 다시 보내기가 겹칠 때(읽은 뒤 다른 요청이 먼저 큐에 돌려놓음) 409, 발송 스위치 꺼짐이면 발송 작업 없음, 회사 맥락 없는 세션 403 `operator_only`, 메모 길이 한도, 몸통 바이트 한도(헤더 있음 · 없음 · 거짓), 실패 기록의 코드, 난수 없으면 던짐, 근거 글 `strict`, 컴플레인 `task_conflict`. 각각 해당 줄을 고장 내면 시험이 실패하는 것을 확인했다(14가지).

**나중에 정할 것(웹과 같아 이번에 바꾸지 않음)**
- 내부 메모에는 중복 방지 키가 없다 — 다시 보내면 메모가 두 줄이 된다(그래서 자동 재시도 금지).
- 업무 만들기를 같은 `submissionId` 로 다시 보내면 업무 줄은 하나지만 활동 로그(`guest_message.task_create`)는 보낸 만큼(두 번이면 두 줄) 남는다.
- 번역 · AI 초안은 회사 한도만 있고 사람별 횟수 제한이 없다.
- 사진 올릴 자리 발급에 횟수 제한이 없다(장수 · 크기 · 형식 검사만).

## 2026-12-24 시급 바꾸기 함수 · 이력 기간 겹침 금지 (`202702100101` · `202702100102`, **운영 적용 끝 2026-12-24**)

- **`apply_hourly_rate_change(actor, org, user, rate, from, gap_fill, to?, check_open, expected_open_id?) → jsonb`** — DEFINER · `search_path = ''` · **service_role 만**(anon · authenticated 실행 없음).
- 함수는 행위자가 그 회사의 활성 멤버인지, 대상이 그 회사 사람인지만 본다. **`wages.manage` 확인은 앱(`setHourlyRate`)이 한다** — 이 함수를 부르는 새 서버 코드는 먼저 그 권한을 확인해야 한다. (고용 형태 함수는 DB 에서도 어드민을 확인한다.)
- 고용 형태 바꾸기 · 초대 합류와 같은 회사 · 사람 잠금을 잡고, 잠금 안에서 줄을 직접 읽는다. 화면이 본 열린 줄과 다르면 쓰지 않고 `stale`.
- 두 이력 표의 RLS 정책과 표 권한은 바꾸지 않았다. 겹침 제약은 서비스 키의 직접 쓰기에도 걸린다(23P01).

## 2026-12-24 웹훅 채널 (0-I D) — `notification_webhooks` · `notification_webhook_deliveries` · `notification_webhook_daily_counts` (`202702060101`, **운영 적용 끝 2026-12-24 · 코드 `72713456` main 배포**)

설계 [56b](../product/56b-webhooks.md). 채널 · 구독 표의 권한은 바꾸지 않았다(위 「알림 채널」).

| 표 | `authenticated` | `service_role` | 정책 |
| --- | --- | --- | --- |
| `notification_webhooks` | SELECT 만 | SELECT · INSERT · UPDATE · DELETE | `notification_webhooks_select` — `organization_id = any(capability_organization_ids('integrations.read'))` |
| `notification_webhook_deliveries` | 없음 | SELECT · INSERT · UPDATE · DELETE | 없음(RLS 는 켬) |
| `notification_webhook_daily_counts` | 없음 | SELECT · INSERT · UPDATE · DELETE | 없음(RLS 는 켬) |

- 세 표 모두 `public` · `anon` · `authenticated` · `service_role` 의 권한을 비운 뒤 위의 것만 다시 준다.
- 발송 기록에는 예약 정보가 들 수 있어 브라우저 역할은 읽지 못한다. 화면은 서버 액션(`integrations.read` 확인)이 고른 칸만 받는다. 바꾸는 액션은 `integrations.manage` 를 확인한다.
- URL 과 서명 키는 Vault 에만 있고, 표에는 호스트와 끝 4자리만 둔다.
- `notification_webhook_*` 함수는 `service_role` 만 실행한다. `security definer` 는 `notification_webhook_tick`(Vault 토큰 읽기)과 채널 삭제 트리거 `notification_channels_webhook_cleanup`(비밀값 참조 삭제)이다. 다시 만든 `notification_slack_handoff_refill` 은 전부터 `security definer` 였고, Slack 채널만 돌려주게 조건을 더했다.

## 2026-12-24 AI 자동 응답 (`202702080101` · `202702080102`, 51d, 운영 적용 끝 2026-12-24)

| 표 | 읽기(authenticated) | 쓰기 |
| --- | --- | --- |
| `ai_auto_building_settings` | `guest_messages.view` + 고른 회사 | service_role |
| `ai_auto_replies` | `guest_messages.view` + 고른 회사, `mode` 가 auto · confirm 인 줄만 | service_role |
| `ai_auto_samples` | 없음(정책 · 권한 모두 없음). 「비교 보기」는 서버 액션이 `guest_messages.view` 를 확인한 뒤 세션 회사 것만 읽어 준다 — 두 답의 출입 번호 · 와이파이는 누구에게나 가림(고객이 쓴 글은 그대로)(51d §5-9). `staff_message_ids`(`202702190101`)도 같은 규칙 — 표 · 함수 모두 service_role 만, 비교 보기는 그 id 를 회사 · 대화 조건으로 다시 읽는다(51d §5-16) | service_role |

- 서버 액션 `src/actions/ai-auto-reply.ts`: 설정 · 주제 끄기 = `guest_messages.manage`, 지금 보내기 · 보내지 않기 · 모두 멈추기 = `guest_messages.reply`, 보기 = `guest_messages.view`. 지원 모드는 읽기만.
- 함수는 모두 anon · authenticated 실행 권한이 없다. 역할 시험: `scripts/dev/ai-auto-reply-role-sim.sql` · `ai-auto-reply-run-role-sim.sql` · `ai-auto-reply-run-concurrency.sh`.

## 2026-12-25 AI 자동 발송 동의 (`202702110101`, 51d §5-7, **운영 적용 2026-12-25**)

- 새 표 · 새 정책 없음. 다시 정의한 함수의 권한은 그대로: `ai_auto_set_topic_mode` · `ai_auto_set_staff_only` · `ai_auto_reply_enqueue` · `ai_auto_reply_drop_stale` 은 service_role 만, `ai_consent_revoke` 는 authenticated · service_role.
- 거두기는 세 종류 모두 본문에서 고른 회사 + `guest_messages.manage` 를 확인한다(`42501`). 매니저 · 스태프 · 다른 회사 어드민 · 익명 거절을 역할별로 확인했다(`scripts/dev/ai-auto-send-consent-role-sim.sql`).

## 2026-12-30 AI 성과 집계 (`202702180101`)

- `ai_performance_*` 3개: security invoker · service_role 만 실행(anon · authenticated · public 회수), 회사 id 인자 필수. 보기 · 내보내기 권한 `guest_messages.view` 는 페이지와 `src/actions/ai-performance.ts` 가 확인한다.

## 2026-12-29 지식베이스 「답변 필요」 (`202702150101`, 51a §10-19, **운영 적용 끝 2026-12-30**)

- 새 표 · 정책 · 권한 변경 없음. 더한 칸은 `ai_auto_replies` · `ai_org_settings` 의 기존 정책을 따르고 쓰기는 service_role 만.
- 서버 액션 `src/actions/knowledge-gaps.ts`: 보기 · 번역 = `guest_messages.view`, 승인 · 제외 · 되돌리기 = `guest_messages.reply`, 알림 설정 = `guest_messages.manage`. 모두 세션 회사 것만. 지원 모드는 읽기만.
- 답이 없는 글은 RLS 로 브라우저에서 읽히지 않는다(`mode` 가 auto · confirm 인 줄만). 화면에는 서버가 출입 번호 · 와이파이를 가린 글만 준다.
- 알림 `guest_ai.kb_gap` 은 `guest_messages.reply` 가 있는 사람에게만 가고 고객 글을 싣지 않는다.

## 2026-12-25 지운 회사의 파일 정리 (`202702130101`, **운영 적용 끝 2027-01-02**)

- `organization_file_purge_jobs`: RLS 켬 · 정책 없음 · anon · authenticated 권한 없음. service_role 은 **SELECT · UPDATE 만** — 넣기는 definer 함수 `ops_delete_empty_organization` 뿐이라 서버 코드 실수로 살아 있는 회사가 예약되지 않는다.
- `organization_file_purge_pending(integer)`: service_role 만 실행(public · anon · authenticated 회수) · security invoker · `search_path` 비움. 모든 회사를 도는 플랫폼 크론용이라 회사 조건이 없고 회사 id 만 돌려준다. 앱이 이 표를 직접 읽고 쓰는 나머지 쿼리는 모두 `organization_id` 조건이 있다.
- `ops_delete_empty_organization`: 작업 한 줄 넣기만 더했다. 권한(authenticated 실행 · 본문에서 활성 운영자 확인) · `search_path` · 제한 120초는 그대로.
- 파일 지우기는 service_role 로 하므로 `src/lib/organization-files/purge.ts` 가 직접 확인한다: 소문자 UUID 만 · 작업 줄이 있을 때만 · 지우기 묶음마다 `organizations` 에 그 회사가 없는지 다시 조회(조회 오류면 멈춤) · 모든 경로가 `{회사 id}/` 로 시작. 이름이 이상한 파일(빈 폴더 칸 · `.` · `..`)은 지우지 않고 건너뛴다.
