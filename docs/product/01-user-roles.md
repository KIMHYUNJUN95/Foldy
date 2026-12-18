# User Roles

## Role Model

> **0-J J3c (2026-12-10, 사용자 결정 · 커밋 전): 대표 역할 없음, 맨 위 = 어드민 단계, 마지막 어드민 보호는 단계 기준.** 권한은 멤버십 단계(어드민 · 매니저 · 스태프) 하나이고, 예전 「owner 만」 판정(급여 결재자 · 본인 계좌 확정 · 활동 로그 IP · 로그 가리기 · 권한 표 · 마지막 owner)은 모두 그 회사 어드민 단계로 바뀌었다. 아래 역할 설명은 J6 까지 표시용 이름 기록. 상세 `docs/engineering/17-appendix/17f-0J-roles.md` §5 「J3c 결과」.

Foldy should use role-based permissions from the beginning.

Roles are split into:

- Platform-level role
- Organization-level roles

Platform-level roles are stored separately from organization memberships.

Implementation note:

- Initial role constants and labels are implemented in `src/config/roles.ts`.
- These constants are UI/routing helpers only. Final security must still be enforced through server code and Supabase RLS.

## Platform-Level Role

### Developer / Super Admin

Used by the developer/operator of Foldy.

**0-G G1 (2026-12-08) — current rule:** being a platform operator (an active `platform_admins` row → session
`platformOperator`) no longer turns into a company role. Inside a company the operator works **only with their
membership role** (owner, office_admin, …). The role name `developer_super_admin` grants no company power any more.
The only operator paths left are `evaluateCapability`'s `platformOperator && platformBypass` pass (removed in G2),
company-settings screens, bug-report review, and choosing any company for invite codes. An operator with no membership
lands on `/ops` (empty until G5). Details: `docs/engineering/05-rls-permissions.md` 「2026-12-08 0-G G1」.

~~Can: access all organizations · manage global settings · bypass normal organization limits~~ (pre-0-G wording).

Important:

- This role should be limited to trusted developer/operator accounts.
- Actions should be audit logged.
- This role should be stored in a platform-level table, not as a normal organization role.

## Organization-Level Roles

### 0-G G1 새 권한 키 (2026-12-08)

| 키 | 하는 일 | 기본 |
| --- | --- | --- |
| `board.edit_any` | 게시판 남의 글 · 댓글 고치기 | 어드민 (+개인 부여) |
| `complaint.edit_any` | 접수 단계 지난 불만 · 남의 댓글 고치기 | 어드민 (+개인 부여) |
| `task.manage_any` | 남의 할 일 · 프로젝트 보기 · 고치기 · 완료 · 삭제 | 어드민 (+개인 부여) |
| `suggestion.manage_any` | 모든 제안 보기 · 상태 · 댓글 | 없음(개인 부여만, D1 2026-12-09) |
| `attendance.correction_takeover` | 다른 검토자가 잡은 근태 정정 넘겨받아 승인 · 반려(자기 요청은 누구도 못 함) | 어드민 (+개인 부여, D2 2026-12-09) |

같은 때 `automation.manage` · `cleaning.assign_swap` · `property_room_manage` 에 어드민 기본이 붙었다(예전엔 개발자만).

### 0-J J3 권한 = 단계 (2026-12-10 · 커밋 전)

- 권한은 **단계(어드민 · 매니저 · 스태프) 하나**로만 정해진다 — 키 목록은 `docs/engineering/17-appendix/17f-0J-roles.md` §3-1(어드민 = 모든 키 · 매니저 31개 · 스태프 = `cleaning.work`).
  역할(대표 · 사무 관리자 · 현장 관리자 …)은 J6 까지 화면에 보이는 이름일 뿐이고, 역할이 바뀌어도 단계는 따로 남는다.
- **사람별 권한 화면(대시보드 · 모바일)은 읽기 전용** — 「권한은 단계로 정해져요」 안내 하나(ko · ja · en), 켜기 · 끄기는 서버가 막는다. J5 ④(2026-12-13)부터 사람별 목록 자체가 없고 단계별 권한 표로 바뀜. 남아 있던 개인 부여 · 막기는 더 적용되지 않는다.
- 사람 관리: 어드민은 모두, **매니저는 스태프 단계 사람만** 바꾸고 스태프 · 아르바이트 역할만 줄 수 있다(초대 코드도 같음). 대표 · 전무는 맨 위 잠금 그대로.
- 운영자 지원 보기 = 어드민 키 − 지원 금지 키(이제 `suggestion.manage_any` 포함). 모바일 청소 화면은 `cleaning.work` 가 있으면 들어간다.

### 0-J J5 단계 · 고용 형태 · 팀 (2026-12-11 · 결정 1~11 추천안 · DB 만 로컬 적용 · 화면은 다음 단계 · 커밋 전)

- 사람 화면은 **역할 대신 단계 · 고용 형태 · 팀**을 보여 주고 거른다(결정 1). 단계는 사람 화면에서 직접 고른다 — 서버 `change_member_tier`(로그인 사용자로만, 읽은 값과 다르면 「다른 사람이 먼저 바꿨어요」).
- 누가 누구를(J-D3): 어드민 = 누구든 무엇으로든 · **매니저 = 스태프 단계 사람을 스태프로만**(올리기 · 다른 매니저 · 어드민 건드리기 없음) · 스태프 = 없음 · 자기 단계는 못 바꿈 ·
  마지막 실제 어드민은 내릴 수 없음. 서버 키 경로(역할 · 상태 바꾸기 `apply_membership_change`)도 같은 규칙으로 막는다.
- 초대할 때 단계 고르기(결정 3) — **J5 ⑦(2026-12-14, 커밋 전)**: 초대코드는 역할 대신 **단계**(어드민 · 매니저 · 스태프)를 고르고, 고용 형태는 골라도 안 골라도 된다(기본 「나중에 정하기」).
  매니저는 스태프만, 고용 형태는 어드민만. 예전 코드는 그대로 쓰이고 역할 기본 단계로 합류, 다시 켤 때는 오늘 규칙으로 판정. 가입 화면은 그대로(코드가 정함, 사람이 고르지 않음).
- **고용 형태는 어드민만**(결정 5, DB 트리거 + 한 거래 RPC). 되돌리기 토스트 없음(결정 7) — 단계 바꾸기는 활동 로그 `member.tier`(「단계 바꿈」)에 남는다.
- 「맨 위 한 명」 칸은 미룸(결정 8) — 운영자로 켜서 어떤 회사의 실제 어드민이 0 이 되는 것(R-J21)만 막는다.
- 화면(J5 ①②, 2026-12-11 · 커밋 전): 사람 목록 · 상세는 역할 대신 **단계 · 고용 형태 · 팀**을 보여 준다 — 단계 바꾸기는 ③(아래). 권한 묶음 이름 「대시보드 · 사람 · 직원 서류」.
- 단계 바꾸기 화면(J5 ③, 2026-12-11 · 커밋 전) (사용자 확인 끝 2026-12-13: 모바일 시트 안 확인 · 마지막 어드민 안내 `tierLastOther` 하나 · 되돌리기 없음 · `last_owner` 는 운영자 · 동시 변경 때만): **어드민만** 남의 단계를 고른다(대시보드 = 고르기 버튼 + 가운데 확인 창, 모바일 = 단계 줄 → 시트 → 같은 시트 안 확인). 매니저 · 스태프에게는 글자만 — 매니저가 할 수 있는 「스태프 → 스태프」는 바뀌는 것이 없어서. 내 단계 · 마지막 어드민은 잠금 + 안내. 다른 사람이 먼저 바꿨으면(stale) 알림 줄 + 지금 값으로 다시 읽기. 되돌리기 없음 — `member.tier` 활동 로그가 남는다. 최종 판정은 DB `change_member_tier`(로그인 사용자로만).
- 권한 보기(J5 ④, 2026-12-13 · 커밋 전): 사람 상세의 「권한 보기 · {단계} 단계」 → **단계별 권한 표(읽기 전용)** — 세 단계를 고르기 버튼으로 비교, 줄마다 「쓸 수 있음 / 쓸 수 없음」. 사람마다 켜고 끄는 화면은 없다(같은 단계면 권한 같음). 회사가 끈 기능(채용 · 할 일 · 업무일지 · 제안함)의 권한 줄은 보이지 않는다. 데이터 = `buildTierPermissionView`(`capability_tiers` 와 같은 표).
- 기본 팀(현장 · 사무실)은 언어별 이름으로 보이고, 이름을 바꾼 팀은 그 이름(결정 4). 상세 `docs/engineering/17-appendix/17f-0J-roles.md` §5 「J5 결과(DB)」.

### 0-J J1 새 권한 키 (2026-12-10 · 커밋 전)

| 키 | 하는 일 | 기본 |
| --- | --- | --- |
| `work_conditions.manage` | 근무 조건(지점 × 근무 유형별 시작 시각 등, 17f §3-5) 정하기 — J3 에서 씀, 지금 막는 곳 없음 | 어드민 · 오피스 · CS · 현장 관리자(단계로는 어드민 · 매니저). 개인 부여 · 막기 없음 |

사람별 권한 화면(대시보드 · 모바일)의 **「근태」 묶음에 이 키가 한 줄 새로 보인다**(`src/config/capability-groups.ts` · 이름 · 설명 ko · ja · en).
단계 표(`capability_tiers`)와 판정 `has_tier_capability` 는 DB 에 덧붙이기만 했다 — 지금 판정은 그대로 `has_capability`(`docs/engineering/05-rls-permissions.md` 「0-J J1」).

**G-D8(2026-12-09)**: 어드민(코드 owner · senior_managing_director)은 자기 회사에서 모든 권한 키를 기본으로 갖는다. 예외는 `suggestion.manage_any` 하나(개인 부여만). 새 키를 만들 때는 어드민 두 역할을 기본에 넣는다(`board.moderate` 도 전무를 명시).

### 화면 표시 이름 · 급여 구분 (2026-10-21 역할 정리 — 현재 기준)

내부 이름(slug) · 권한은 그대로 두고 **화면 표시 이름만** 바꿨다. 아래 섹션 제목(CS Staff · Staff · Part-Time Staff …)은 옛 이름이다.

> **0-J J6c 2단계(2026-12-18)부터 화면 표시는 단계 이름(어드민 · 매니저 · 스태프 · 개발자)이다**(17g §7-1). 아래 표는 DB 옛 값(`memberships.role`)과 옛 이름의 기록이다 — 과거 기록 표시는 `src/lib/legacy-role-names.ts` 만 쓴다. 칸은 3단계에서 지운다.

| 내부 이름 | ko | ja | en | 급여 | 비고 |
| --- | --- | --- | --- | --- | --- |
| `owner` | 어드민 | アドミン | Admin | 월급제 | ~~플랫폼 개발자는 「개발자」로 표시~~ — 0-G G1(2026-12-08)부터 멤버십 역할 그대로 표시 |
| `senior_managing_director` | 어드민 | アドミン | Admin | 월급제 | |
| `office_admin` | 오피스 관리자 | オフィス管理者 | Office Admin | 월급제 | |
| `cs_staff` | **CS 관리자** | CS管理者 | CS Manager | 월급제 | 옛 「CS 직원」 |
| `field_manager` | 현장 관리자 | 現場管理者 | Field Manager | 월급제 | 현장 책임자. 청소 전체 보기 · 강제 완료 · 린넨 관리 · 남의 요청 삭제 |
| `staff` | **아르바이트 리더** | アルバイトリーダー | Part-time Leader | **시급제** | 정직원이 아니라 오래 일해 정직원 대신 업무를 돕는 알바(사무실 · 현장). 역할 기본은 아르바이트와 같고(청소 작업), 돕는 일에 따라 사람마다 켠다 |
| `part_time_staff` | **아르바이트** | アルバイト | Part-timer | **시급제** | 모바일만 |

- **역할 = 기본 틀(2026-10-21):** 역할은 처음 켜진 권한만 정한다. 그 밖은 어드민가 사람마다 주고 뺀다(0-G G1 — 개발자 역할 이름은 권한 없음)(관리자 웹 진입 ·
  근태 관리 · 급여 · 연차 결재까지 전부 권한 키). 역할별 기본값 표: `docs/product/27-permission-override-workflow.md` 「역할 = 기본 틀」.
- **시급이냐 = 고용 형태(0-J J3d, 2026-12-10)** — 역할이 아니라 `employment_type_history` 의 그날 줄(`src/lib/employment-type.ts`). 줄이 없으면 결정 6 기본값: 아르바이트(`part_time_staff`)만 시급(아르바이트 리더 `staff` 는 시급 아님 — 시급이면 이력 줄을 넣는다). 연차 제외 · 청소 비교표 「직원」 제외가 이것 하나를 쓴다. 권한 판단에는 쓰지 않는다. (예전 `isHourlyRole` = `part_time_staff` · `staff` 는 지웠다. 청소 처음 출근 시각 기본값만 아직 역할 — 17f §5 「J3d 결과」.)
- 급여 계산은 역할이 아니라 **고용형태 이력**(`employment_type_history`)으로 한다(기존 결정 그대로). 역할을 바꾸면 고용형태도 같이 맞춘다.
- 리더에게 더 맡길 일은 사람별 권한 추가(`docs/product/27-permission-override-workflow.md`)로 준다.
- 초대 코드 분류 표시도 맞췄다: `part_time_staff` 아르바이트 · `office_staff` 오피스 관리자 · `field_staff`(→`staff`) 아르바이트 리더 ·
  `part_time_manager`(→`field_manager`) 현장 관리자.
- 직원 목록 묶음: 관리 · 사무실 / 현장(`field_manager`) / 아르바이트(`staff` · `part_time_staff`).

### Admin Dashboard Access Direction (confirmed 2026-06-29)

The dashboard rebuild target is:

- `part_time_staff` cannot access the admin dashboard
- every non-part-time role can access the admin dashboard surface

Important:

- dashboard access does **not** mean every role gets the same admin powers
- detailed module permissions will be finalized feature by feature during dashboard implementation
- treat `can enter dashboard` and `can perform action X inside dashboard` as separate rules

## Signup / Invite Categories (2026-06-18 planning baseline)

Login/onboarding must expose the following business-facing role categories through team invite codes:

- Part-time Staff
- Office Staff
- Field Staff
- Part-time Staff (Manager)
- Owner

Important:

- These are the **invite/onboarding categories** visible to end users.
- Final internal role slugs and permission mapping still need to be reconciled with the existing role model during auth implementation.
- The signup flow should not ask the user to choose a role manually; the invite code determines it.

### Owner

The company representative or business owner.

Can:

- Manage organization settings
- Manage all staff — `/admin/users` · `/mobile/users` (list, detail, invites). **2026-10-20:** owner and 전무 get
  `user.manage` by role (before: developer default + delegation only, so an owner needed a developer to open it).
  Other roles still need an individual `user.manage` grant. Who may give or revoke that grant (`developerOnly` flag) is
  **the company's owner, or a platform operator who is an active member of that company** (Q4 2026-12-08; G1 item 9
  2026-12-09 — G2 replaces this with the operator + active-member rule in the DB) — not 전무, not a delegated staff member
  (no re-delegation, 2026-07-13). The pure check `canDelegateOwnerOnlyKeys` was removed in 0-J J3c (per-person grants
  no longer feed any decision after J3, so nothing called it; the `developerOnly` flag stays until J6).
  Protected-target rules (owner · 전무 accounts, last owner, self) are unchanged. **0-J J3c: protection is by tier — admin- · manager-tier targets are changed only by an admin-tier actor, and the last active non-operator admin-tier member cannot be removed.** See `docs/product/27-permission-override-workflow.md`.
  **2026-11-11:** the screens open only when the owner can manage users in the **session organization** (the roster shown), and the
  "last active owner" rule is also enforced by a DB trigger (`memberships_enforce_last_owner`) so two owners demoting each other at the
  same time cannot leave zero owners. The last active owner cannot delete their own account (`last_owner`).
- View all records
- Configure permissions
- Access admin web
- Use mobile operational workflows when needed
- View reports
- Manage subscription/billing later

Implementation note:

- `owner` is treated as a hybrid operations role in the app, which means owners can move between admin web and selected mobile field workflows without needing a separate staff account.

### Senior Managing Director (전무) (added 2026-07-13)

An organization role fully equivalent to `owner` in every organization-scoped permission check.

- Introduced via migrations `202607130002` (enum value) and `202607130003` (`has_org_role` redefined so
  every RLS policy that already checks for `owner` automatically also passes for 전무, with no per-policy
  changes needed).
- Has every capability listed under Owner above, including user management by role (2026-10-20).
- Is the **default 연차(annual leave) approver role** (`DEFAULT_APPROVER_ROLE`), replacing the earlier
  `department_head` default — see `docs/product/26-annual-leave-workflow.md` and
  `docs/planning/01-decision-log.md` → 2026-07-13.
- See `docs/planning/01-decision-log.md` → 2026-07-13 ("사용자/권한 모델 개편") for the full decision
  record.
- **App-code role lists follow the same rule (2026-10-20).** DB helpers already treat 전무 as owner, but six
  features kept hand-written role lists without 전무 — 공지 작성, 청소(모바일 사용 · 남의 기록 보기), 컴플레인 작성 · 관리,
  린넨 반품 관리, 버그 신고 검토 · 알림, 게시판 남의 글 · 댓글 삭제, 요청 목록의 「남의 것 삭제」 버튼. All now include
  `senior_managing_director`. Wherever a feature doc says "owner/office_admin", read it as "owner · 전무 · office_admin".
  Regression test `src/lib/__tests__/senior-director-parity.test.ts` fails if any role list in `src/` names `owner` without 전무.
- **Since 2026-10-20 those feature gates are registry keys** (`src/config/capabilities.ts` → 「권한 정리 ③」, e.g. `announcement.create`,
  `cleaning.read_all`, `complaint.manage`, `request.delete_any`), checked with `roleCan`. The full role × feature table lives in
  `docs/engineering/14-permission-architecture.md` §3-1-1 and is pinned by `src/lib/__tests__/role-matrix.test.ts`.

### Office Admin

Office or back-office manager.

Can:

- Use admin web
- View operational records
- Create and manage announcements
- Manage staff invitations — `/admin/users/invites` · `/mobile/users/invites`, same gate as `/admin/users`
  (owner · 전무 by role since 2026-10-20; office_admin only with an individual `user.manage` grant)
- Assign or update tasks
- Manage inventory and order requests
- View calendar and reservation data
- Search and filter records

### CS Staff

Customer support staff who receive guest communication and update guest-related operational information.

Can:

- View guest information
- View all rooms/properties needed for guest support
- View reservation and stay schedule data
- Use admin web
- Manually update early check-out information
- Add guest-related operational notes
- Create tasks related to guest requests
- Update relevant calendar/schedule details
- Create announcements
- Approve, reject, and mark as ordered (주문 처리) for order/supply requests

### Field Manager

On-site manager responsible for field operations.

Can:

- Use mobile app
- Use admin web
- View field tasks
- Manage maintenance-related work
- Register and update maintenance issues
- Register and update lost items
- Review cleaning execution records
- Create order/supply requests
- Comment on operational records
- Create announcements

Cannot:

- Approve, reject, or mark as ordered for order/supply requests (office-level action only)

Maintenance responsibility belongs under this role for the first version.

### Staff

Regular employee.

Can:

- Use mobile app
- Use admin web
- View guest/reservation information except price/revenue data
- View all rooms/properties needed for work
- Register lost items
- Register maintenance issues
- Start and complete cleaning records
- Create order/supply requests
- Read announcements
- Comment on permitted records

### Part-Time Staff

Part-time worker.

Can:

- Use mobile app
- Register lost items
- Register maintenance issues
- Start and complete cleaning records
- Create order/supply requests if permitted
- Read announcements
- Comment on announcements if permitted

Permissions may be more limited than regular staff depending on company policy, but guest and room/property visibility is required for work.

Part-time staff should not see:

- Price
- Revenue
- Payment amount
- Financial performance data

Part-time staff also do **not** access the admin dashboard surface in the confirmed 2026-06-29
dashboard direction.

## 손님 메시지 권한 (2026-11-12 등록 · 기본 역할 확정 2026-11-12 사용자, 47 Q2)

| 권한 | 할 수 있는 것 | 기본으로 받는 역할 |
| --- | --- | --- |
| `guest_messages.view` | 메시지함 보기 · 메시지에서 업무 만들기(각 기능 권한 위에) | 어드민 · CS 직원 |
| `guest_messages.reply` | 답장 · 내부 메모 · 처리 끝 · 나중에 | 어드민 · CS 직원 |
| `guest_messages.manage` | 자동 안내 규칙 · 정해 둔 문구 · 건물 손님용 정보 · 응답 목표 · 사용량 · 과거 가져오기 | 어드민 |

- 알바(아르바이트 · 리더)는 역할로 받지 않는다 — 필요하면 나중에 개인 부여. 서버 액션과 RLS 가 다시 본다. 상세: `docs/product/47-guest-messaging.md` §8 · `docs/engineering/05-rls-permissions.md` 「손님 메시지」.

## Post-MVP Feature Batch Permissions (confirmed 2026-06-09)

These supplement the role definitions above for the approved feature batch. See `docs/planning/01-decision-log.md` (2026-06-09).

- **Internal Board:** all active roles **including Part-Time Staff** can create and read posts. Authors edit/delete their own; admin-capable roles (owner, office_admin, cs_staff, field_manager) moderate all (pin/archive/delete). Editing someone else's post/comment = `board.edit_any` (owner · 전무 by default, individual grant; 0-G G1). This is intentionally looser than Announcements, where Part-Time Staff cannot create.
- **Staff Suggestions:** any active member can submit, with one required recipient and optional referenced users from the same organization. Read access is limited to the author, recipient, and referenced users. Only the recipient can change status. Referenced users can read/comment only. Authors can edit/delete the main suggestion only while status is `submitted`. Comment edit/delete is always limited to the comment author.
- **Linen Defect:** all active members create/read all linen return records in the organization. Authors can edit/delete their own records; admin-capable roles can edit/delete all records and manage the linen item master.
- **Personal Todo:** tasks are private to the creator by default. Shared tasks are visible only to active participants. The original author alone edits core task content; any participant can update shared workflow state (status / complete / reopen / update-log). Original author can remove any participant; participants can remove themselves.
- **Attendance / Payroll:** workers clock in/out and read their own attendance/pay. Privileged payroll operations use `owner`, owner-equivalent `senior_managing_director`, or the per-membership `attendance_payroll_admin` flag; org-wide wage/rate data remains server-gated. Part-Time Staff never gain access to other users' pay/rate data through their base role.

## Permission Questions

TBD:

- Should front desk users see all lost items?
- Should housekeeping see all room maintenance requests or only assigned ones?
- Should order requests require approval?
- Who can delete records?
- Should deletion be disabled and replaced with archive?
- Should part-time staff create order requests directly?
- Should Staff and Part-Time Staff have different access by property?
- Which roles can see price/revenue information?

## Team (소속: 현장/사무실) Assignment (Phase 1 implemented 2026-07-14)

Separate from role. Every membership can be assigned to a **team** (`teams` table, `kind` = 현장(field)
/ 사무실(office)), a within-org grouping used for future view/filter purposes — not a permission
control. See `docs/planning/01-decision-log.md` → 2026-07-14 ("조직 모델 방향") for why this is a
same-org dimension rather than separate organizations, and `docs/engineering/04-data-model.md` → `teams`
for schema.

- Assignment is **independent of role**: a `field_manager` is not forced onto 현장, and an `office_admin`
  is not forced onto 사무실 — the default backfill maps role → team kind once, but an admin can
  re-assign any member to either team afterward.
- Migration `202607140001_teams.sql` seeds two default teams per org (현장/사무실) and backfills existing
  members: `field_manager`/`staff`/`part_time_staff` → 현장, everyone else → 사무실.
- Assignment/edit lives on `/admin/users/[id]` (a 소속 dropdown: 현장/사무실/미지정, save button) and the
  `/admin/users` directory shows a 소속 column + a 소속 filter (전체 소속/현장/사무실). Only shown when
  the org has teams.
- Server action `setMemberTeam` (`src/actions/users.ts`) uses the same
  `actorCanManageUsersInOrg` gate as role/status changes. `null` clears the assignment (미지정).
- **Phase 1 scope only.** Team CRUD (creating additional/sub-teams beyond the two defaults) and using
  team as a filter on 근태/청소/대시보드 screens are later phases, not built yet.
- Migration is written but **not yet applied** to the linked Supabase project as of 2026-07-14.
- **Default on join (2026-10-23, migration `202610230007_membership_default_team.sql`):** the 07-14 backfill only covered members
  who existed then — everyone who joined later had no team (12 of 13 members 미지정), so the 소속 filter (현장/사무실) showed
  nobody. The migration fills every empty `team_id` with the same role rule (`field_manager` · `staff` · `part_time_staff` → 현장,
  everyone else → 사무실; existing assignments untouched), seeds the two default teams for orgs created after 07-14, and adds a
  `before insert` trigger on `memberships` that sets the default team when `team_id` is empty. Admins can still change it any time.
  **Applied to production 2026-10-23** — Haru now 현장 5 · 사무실 8, no 미지정; trigger checked with a rolled-back insert.

## Auth / Onboarding Rules (2026-06-18 planning baseline)

- A user can belong to more than one organization.
- One account can hold multiple memberships; one active organization is selected at a time.
- Login should return the user to the last-used organization by default.
- Joining an additional organization should require only a new team invite code once the account profile is already complete.
