# 17g — J6c 옛 역할 구조 지우기 계획

> 상태: **1단계(DB 준비) 운영 반영 끝 — `dff0cf26` · 2026-12-18.** 2단계(앱) 구현 · 지킴이 0 확인 끝(feat/j6c-app, 커밋 전 — 컨펌 대기, 2026-12-18) · 3단계는 시작 전.
> 결정 5개는 2026-12-17 모두 확정(사용자, 추천대로 · 시안 확정).
> 상위 기준: `17f-0J-roles.md` §3-1(단계 3개) · §5(J6c 줄). 이 문서는 그 줄을 실제 순서로 푼 것이다.
> 조사 근거: 코드는 `11ebddc4`, 운영 DB 는 2026-12-17 읽기 전용 조회. 구현 직전에 둘 다 다시 센다.

## 1. 목표와 제품 영향

- 권한은 이미 단계(어드민 · 매니저 · 스태프)로만 정한다. 남은 옛 역할(대표 · 전무 · 현장 관리자 등)을 화면 · 코드 · DB 에서 없앤다.
- **제품 영향:** 새로 가입한 회사가 고객 1번의 직함 구조를 물려받지 않는다. 사람을 나타내는 값은 단계 · 팀 · 고용 형태뿐이다.
  팀 · 고용 이력이 하나도 없는 빈 회사에서도 로그인 · 초대 · 목록이 동작해야 한다.
- **범위 밖:** 권한 내용 바꾸기 · 급여 계산 · 새 직함 기능.

## 2. 아직 옛 역할이 실제로 하는 일

| # | 하는 일 | 곳 | 바꿀 값 |
| --- | --- | --- | --- |
| 1 | 로그인 · 가입 · 회사 바꾸기 뒤 첫 화면 | `roles.ts` `defaultsToAdminSurface` · `onboarding-landing.ts` · `session.ts` · `onboarding/actions.ts` · `organization-switch.ts` | 단계 표(`TIER_CAPABILITIES`)에 `admin_web.access` 가 있는 단계만 대시보드 후보 → 사무 팀이면 관리자, 팀이 없으면 어드민만 관리자, 현장 팀 · 권한 없음 · 단계 모름 → 모바일(2026-12-18 2단계 검사에서 바로잡음 — 전엔 사무 팀 스태프도 대시보드로 보냄) |
| 2 | 고용 이력이 없을 때 시급 · 월급 추정 | `employment-type.ts` · DB `member_employment_type` · `cleaning-assign/data.ts` | 월급. 역할로 추정하지 않음 |
| 3 | 교육 담당 기본값(현장 관리자는 항상 켜짐) | `cleaning-assign/data.ts` `isTrainer` · `assign-settings.tsx` | `cleaning_staff_profiles.trainer` 만 |
| 4 | 초대 · 가입 때 역할 채우기 | `invite-codes-server.ts` · `auth-invite.ts` · `onboarding/actions.ts` · DB `join_organization_with_invite_code` · `invite_codes_tier_guard` | 단계 + 고용 형태 |
| 5 | 새 멤버의 기본 팀 | DB `memberships_default_team` → `default_team_kind_for_role` | 단계(어드민 → 사무, 나머지 → 현장) |
| 6 | 멤버 상태 바꾸기의 동시 수정 확인 | `actions/users.ts` → DB `apply_membership_change(p_expected_role)` | 단계 · 상태로 확인 |
| 7 | 운영자 콘솔의 회사 만들기 · 지원 보기 세션 | `console-actions.ts` · `session.ts` | 단계만 |
| 8 | 화면에 옛 역할 이름 보이기 | 멤버 목록 · 계정 · 멘션 · 제안 · 근태 · 급여 · 연차 · 공지 읽은 사람 · 청소 배정 | 결정 1 |

**지우기만 하면 되는 것:** `attendance_payroll_admin` · `leave_approver_role` · `approved_role`(항상 null 을 씀) · `target_roles`(항상 빈 값을 씀) ·
`has_org_role` · `capability_roles` · `membership_permission_overrides` · `permission.manage` 키 · `setMemberRole`(부르는 곳 없음) · 옛 역할 표.

## 3. 운영 DB 에서 확인한 것

- 옛 칸에 기대는 RLS 정책과 실시간 발행은 없다(개인 부여 표 자기 정책은 표와 함께 지워진다).
- 첫 화면: 고객 1번 활성 멤버 13명 모두 팀 종류로 바꿔도 지금과 같다. 데모 회사는 7명이 팀이 없어 단계로 정해진다.
- 고용 이력: 고객 1번 13명 모두 있다. 이력 없는 12명은 전부 데모 회사이고, 추정이 시급 → 월급으로 바뀌는 사람은 1명이다.
- 교육 담당 칸을 옮겨야 하는 현장 관리자: 고객 1번 2명 · 데모 2명.
- 초대 코드 4개는 단계가 없는 옛 코드이고 모두 만료됐다.
- 옛 개인 부여 481줄(보관 표는 이미 있음) · 옛 근태 칸 2명 · 옛 연차 칸 3명 · `approved_role` 1건 · `target_roles` 0건.

## 4. 순서

한 번에 지우지 않는다. 각 단계는 따로 배포하고, 앞 단계가 운영에서 확인된 뒤에만 다음으로 간다.

### 1단계 — DB 준비 (아무것도 지우지 않음, 앱보다 먼저)

진행(2026-12-18, 로컬 확인 끝 · 운영 적용 전): 1 ✅ `202701180101_j6c_trainer_employment_data.sql` · 2 ✅ · 3 ✅ `202701180201_j6c_role_free_functions.sql`
· 되돌리기 `scripts/dev/j6c-1-rollback.sql` · 역할 시뮬레이션 `scripts/dev/j6c-1-role-sim.sql`(52칸 통과) · 모양 테스트 `src/lib/__tests__/j6c-1-migration.test.ts`.
적용 순서: 0101(데이터) → 0201(구조). 앱은 바꾸지 않았다 — 지금 앱이 보내는 인자 · 칸을 그대로 받는다.

1. **데이터 마이그레이션(따로):** 현장 관리자 4명의 교육 담당 켜기 · 데모 1명의 시급 이력 넣기. 같은 값을 두 번 넣어도 안전하게.
   - ✅ 사람은 이름 · id 가 아니라 조건으로 고른다(활성 현장 관리자 · 이력이 하나도 없는 활성 아르바이트).
   - ★ 조사 중 발견: 교육 담당 칸(`cleaning_staff_profiles`)은 사람 하나가 아니라 **(회사, 배정하는 사람, 직원)** 한 줄이다.
     그래서 「배정할 수 있는 사람(권한 `cleaning.assign`) + 이미 설정 줄이 있는 배정자」 × 현장 관리자마다 켠다(이미 켜져 있으면 그대로).
     2단계 앱 뒤에 새로 생긴 배정자에게는 현장 관리자가 자동으로 교육 담당이 아니다 — 결정 2(그 뒤로는 누구든 켜고 끔)와 맞다.
   - ✅ 시급 이력 시작일 = 그 사람의 합류일(없으면 만든 날), **회사 시간대** 날짜. 기록자 = 그 회사에서 고용 형태를 바꿀 수 있는 활성 멤버(운영자 아닌 사람 먼저).
     그런 사람이 없는 회사는 건너뛴다(알림만).
   - 파일 맨 위 주석에 적용 전 · 뒤 「확인 SQL」(현장 관리자 4 · 설정 줄 없는 3 · 이력 없는 아르바이트 1 → 뒤에는 꺼진 줄 0 · 이력 없는 아르바이트 0).
2. **구조 마이그레이션:** §2 의 DB 함수가 역할 없이 동작하게 다시 정의. 지금 앱이 보내는 인자는 계속 받는다.
   `approve_annual_leave_request_atomic` 의 `p_approved_role` 은 생략할 수 있게.
   - ✅ `member_employment_type`: 이력 없으면 월급(역할 짐작 없음). 급여 계산 함수는 건드리지 않음(결정 3).
   - ✅ 새 도우미 `default_role_for_tier(단계, 고용 형태)`(앱 `inviteRoleForTier` 와 같은 표) · `default_team_kind_for_tier(단계)` — 서비스 키만.
   - ✅ `invite_codes_tier_guard`: 역할 없이 만든 코드는 단계 + 고용 형태로 역할을 채움(둘 다 없으면 `invite_tier_required`). 판정 규칙은 J5 그대로.
   - ✅ `join_organization_with_invite_code`: 멤버 역할 = 코드 역할, 비면 단계 + 고용 형태에서. 서명 · 결과 그대로.
   - ✅ `memberships_default_team`: 기본 팀을 단계로(어드민 → 사무, 나머지 → 현장). **바뀌는 사람:** 매니저 단계의 옛 CS 담당 새 멤버(사무 → 현장).
   - ✅ `apply_membership_change`: `p_expected_tier` · `p_expected_status` 추가, `p_expected_role` 은 생략 가능(보내면 지금처럼 확인).
     인자가 늘어 옛 6인자 판은 지우고 8인자 판 하나만 남김(서비스 키만).
   - ✅ `approve_annual_leave_request_atomic`: `p_approved_role` · 뒤 두 인자 기본 null(인자 목록이 같아 판 하나 · 권한 그대로).
3. 앱이 역할을 안 보내면 트리거가 단계에서 채운다(어드민 → `office_admin` · 매니저 → `field_manager` · 스태프 → `staff`, 시급 초대는 `part_time_staff`).
   `NOT NULL` 이 유지되고, 2단계 앱을 이전 버전으로 되돌려도 새 멤버가 깨지지 않는다.
   단계를 역할에서 채우는 기존 `memberships_fill_tier` 와 실행 순서를 테스트로 고정한다.
   - ✅ 트리거 `memberships_a_fill_role_tier`(BEFORE INSERT OR UPDATE). Postgres 는 같은 시점 BEFORE 트리거를 **이름 순**으로 부르므로
     「a」로 `memberships_default_team` · `memberships_fill_tier` 보다 먼저 돈다 — 기본 팀은 채워진 단계를 보고, `memberships_fill_tier` 는 할 일이 없다.
     한 함수가 두 방향(역할 비면 단계에서 · 단계 비면 역할에서)을 맡아 서로 덮어쓰지 않는다. 순서는 마이그레이션 끝 확인 블록 · 테스트 · 시뮬레이션 세 곳에서 본다.
   - 남은 옛 역할 사용(범위 밖, 3단계 전에 처리): `set_annual_leave_baseline_atomic`(앱이 부르지 않음) · `has_org_role` · `announcement_target_*_from_roles`.

### 2단계 — 앱

1. §2 를 새 값으로 바꾸고, 옛 칸을 읽기 · 쓰기 · 타입에서 모두 뺀다. 이 가운데 꼭 할 것(1단계 리뷰 2026-12-18):
   `defaultEmploymentTypeForRole`(`src/lib/employment-type.ts`) → 이력 없으면 **월급**(역할 안 봄 — DB `member_employment_type` 과 같게, 공지 미리보기
   `isAnnouncementTarget` 포함) · `isTrainer`(`cleaning-assign/data.ts`) → `cleaning_staff_profiles.trainer` 값만(현장 관리자 역할 기본값 지움).
   - **2단계 전 확인할 것(확인 끝 — `setMemberRole` 은 2단계에서 삭제됨, 단계 변경은 `change_member_tier` / `apply_membership_change` 만, 2026-12-18):** `setMemberRole`(부르는 곳 없음으로 적혀 있음)이나 다른 길로 사람을 아르바이트로 바꿀 때 고용 이력 줄이 생기는지.
     안 생기면 그 사람은 1단계 뒤 DB 에서 월급으로 보인다 — 부르는 곳이 정말 0 인지 확인하고, 남아 있으면 이력 줄을 같이 쓰게 하거나 지운다.
   - **2단계 배포 바로 전:** `202701180101` 의 「1) 교육 담당」 덩어리를 대시보드에서 한 번 더 돌린다(다시 돌려도 안전 — 켜기만). 1단계와 2단계 사이에
     새로 생긴 배정하는 사람 · 현장 관리자 짝을 덮는다(2단계 앱은 역할 기본값 없이 값만 읽으므로). 머리 주석의 확인 SQL 로 `fm_pairs_off` 0 확인.
2. 지킴이 테스트: `src/` · `apps/` 에 옛 칸 · 함수 · 역할 이름이 다시 들어오면 실패. 지난 기록용 이름 사전만 예외.
3. 지난 전체 로그의 `member.role` 기록은 고치지 않는다. 옛 이름 사전으로 계속 읽힌다.
   - **업무 데이터 묶음 기록(slice B, 2026-12-18, 커밋 전):** 사람 이름표는 `src/lib/member-descriptor.ts`(단계 · 팀 종류 · 고용 형태 · 개발자) 하나,
     서버는 `loadMemberDescriptors`(`member-descriptor-server.ts` — memberships `tier, team_id` · teams kind · 고용 이력 · 운영자, 회사로 거름, 읽기 실패는 던짐).
     바뀐 곳: 고용 형태(`resolveEmployment*` 역할 인자 없음, 이력 없음 = 정직원) · 연차(신청 · 승인 · 잔여, `p_approved_role` 안 보냄) ·
     공지(`target_roles` 안 씀 — DB 기본값 `{}` · 대상은 단계 · 팀 · 고용 형태) · 청소 배정(교육 담당 = `cleaning_staff_profiles.trainer` 값만, 이름표 「단계 · 고용 형태」) ·
     근태 콘솔 · 명단 · 직원 서류 명단 · 할 일 관리 대상(role 고르기 제거).
     화면 표시 규칙(§7-1): 근태 = 「단계 · 고용 형태」(급여 · 시급 표는 단계만 + 그 달 고용 형태 칩), 연차 · 공지 읽음 = 「단계 · 팀」.
     시급 표 거르기에 「고용 형태 미정」 칸 추가. 급여 계산(`attendance-pay*.ts` · `payroll-settings-server.ts`)은 고치지 않았다 — 원래 역할을 읽지 않고
     `employment_type_history` 를 날짜별로(`resolveEffective`) 읽는다.
   - **pms-plan 판정 반영(2026-12-18, 커밋 전):**
     - **단계가 빈 옛 초대 코드 = 사용 불가**(어드민으로 보지 않음). 가입은 `inactive` 로 거절, 켜기 금지 · 끄기는 어드민만, 목록은 어드민에게만 「—」로 보임
       (`effectiveInviteTier` · `auth-invite.ts`). 운영에서 단계를 채우는 SQL(옛 ③)은 **하지 않는다** — 배포 전 SQL 은 ①(확인) · ②(교육 담당 다시 켜기) · ④(뒤 확인)만.
       운영 Haru 의 해당 코드 4개는 모두 만료 · 미사용이다(§9 표 5번, 3단계에서 삭제).
     - **`permission.manage` 키 삭제** — 근거: 17f §3-1 표 「(없앰) `permission.manage` — 개인 부여가 없어 쓸 데가 없다 → J6 에서 키 삭제」.
     - **주문 처리 권한:** `canProcessOrders` 판정은 그대로(안 쓰던 역할 인자만 뺌). 운영 Haru · Demo 활성 37명 변경 전 · 후 비교 — 바뀐 사람 0.
     - **급여:** Haru 2026-11 운영 입력(읽기 전용)으로 origin/main 과 이번 코드의 `computePayrollMonth` 결과 전체를 비교 — 13명 모두 엔 단위까지 같음
       (가상 시급 · 이력 없는 사람을 넣은 보강 시험도 같음). 실제 숫자 보강: Foldy Demo 2026-10(24명 · 세션 157 · 시급자 11명 급여 발생)도 결과 전체가 같음 — 합계 1,525,477엔 = 1,525,477엔.
4. 배포 뒤 안정 기간 7일(제안). 이 동안은 이전 앱 재배포만으로 되돌린다.

### 3단계 — 지우기 (되돌리기 어려움, 따로 허락)

1. **0 증명:** 코드 지킴이 통과 + 운영 함수 본문(`pg_proc`) · 정책 · 트리거 · 뷰에서 옛 이름 검색.
   - **서버 · 권한 묶음 기록(slice A, 2026-12-18, 커밋 전):** 첫 화면은 §2 1번 규칙(단계 표에 `admin_web.access` 가 있을 때만, 그다음 팀 종류 · 팀 없으면 어드민 — 2026-12-18 바로잡음, `defaultModeForMembership` 한 곳) — 처음 기록: 팀 종류(office → `/admin`, field → `/mobile`), 팀이 없으면 단계(어드민 → `/admin`,
     그 밖 → `/mobile`) · `setMemberRole` 삭제 · `apply_membership_change` 는 8인자(`p_expected_tier` / `p_expected_status`, 역할 인자 없음) ·
     초대 만들기 · 켜기 · 목록은 `default_role` 을 쓰지도 읽지도 않음(DB 트리거가 채움) · 권한 판정은 단계 표 하나(`TIER_CAPABILITIES`),
     `capability_roles` · `membership_permission_overrides` 는 앱이 안 읽음(`permission-overrides*.ts` · `capability-seed.ts` 삭제) ·
     운영자 콘솔이 만든 회사의 첫 사람은 `tier: admin` 만 넣고 역할은 DB 트리거가 채움(`office_admin`, 표시만).
     옛 역할 이름은 `src/lib/legacy-role-names.ts` 하나 — 과거 기록(`member.role` 감사 줄)과 셸이 아직 읽는 세션 `role` 값(`legacyRoleForTier`, 표시 전용)에만.
   - **화면 글자 묶음 기록(2026-12-18, 커밋 전, §7-1):** 직원 목록(모바일) = 아르바이트 · 사무실 · 현장 정직원 · 팀 없음 묶음, 이름 옆은 어드민 · 매니저 · 개발자만(색 `#6b6878`),
     묶음 안 나 → 단계(개발자 표시는 순서에 안 섞음), 검색 = 이름 · 단계 · 팀 · 고용 형태 · 전화, 태블릿 상세 「단계 · 고용 형태 · 팀」(`directory-role-tag.ts`).
     계정 화면 · 셸 이름표(`dictionary.roles`) = 단계 이름(셸이 읽는 옛 키 → 단계 이름 표, 옛 역할 이름은 사전에서 뺌) · 온보딩 초대 미리보기 = 단계(+ 아르바이트) ·
     게시판 작성자 · 멘션 · 버그 신고 · 활동 로그 행위자 = 단계 · 할 일 공유 · 제안 받는 사람 = 「단계 · 팀」 · 「미지정」 → 「팀 없음」 · 「정규직」 → 「정직원」.
     없어진 표시: CS 담당 · 아르바이트 리더 · 이름 옆 「관리자」 · 「리더」 짧은 말.
   - **셸 파일 5개(2단계에서 손대지 않음 — 다른 세션 담당, 2026-12-18 grep 기준):** DB `memberships.role` 은 안 읽고, 세션이 **단계에서 만든 옛 키**를 읽는다.
     `mobile-shell`(`dictionary.roles[displayRoleOf(session)]` 952 · 984) · `admin-shell`(`displayRoleOf(session)` 239) · `admin-account-menu`(`roleLabels[role]` 202) ·
     `org-switch-list`(회사 줄 `roleLabels[org.role]` 157 — 회사 항목의 `role`) · `org-switch-sheet`(`Role` 타입 · `roleLabels` 넘기기). 그 옛 키는 `legacyRoleForTier` 가
     `src/lib/session.ts`(`SessionUser.role` · deprecated) · `src/lib/active-organization.ts`(회사 항목 `role`) · `src/lib/support-mode.ts`(`displayRoleOf`)에서 만든다.
     사전 `dictionary.roles` 는 옛 키를 단계 이름으로 보여서 화면엔 옛 역할 이름이 안 나온다. 이 줄들은 지킴이 패턴 밖이라 예외 목록에 없다 —
     지킴이 예외는 `legacy-role-names.ts` · `database.ts` · `owned-tables.generated.ts` 3개뿐. 3단계 전에 셸을 단계 · 이름표로 바꾸고 세션 `role` · `displayRoleOf` 를 지운다.
   ★ Postgres 는 함수 본문 속 참조를 추적하지 않아 enum · 칸은 그냥 지워지고 함수가 **실행할 때** 깨진다.
   17f R-J2 의 「지우면 드러난다」에 기대지 않는다. 마이그레이션 첫머리에서 남은 참조가 있으면 멈춘다.
2. 멤버 역할 · 옛 칸 2개 · 초대 코드 역할 · `approved_role` 을 서버 전용 보관 표로 복사하고 줄 수를 확인한다.
2-1. 가입 RPC `join_organization_with_invite_code` 도 단계 빈 코드를 거절한다(DB 쪽, `invite_inactive`). 2단계 앱은 RPC 앞에서 `validateInviteCode` 로
   먼저 막지만(가입 3곳 — `joinInviteCode` · `joinWithInviteCode` · `submitOnboardingProfile`, 2026-12-18), RPC 는 아직 옛 역할 기본 단계로 받는다.
3. 트리거 `memberships_enforce_last_owner` 를 `role` 없이 다시 만든다(`UPDATE OF role` 이라 그대로는 칸 지우기가 막힌다).
4. 1단계의 호환 트리거 · 옛 함수 → 옛 칸 → `capability_roles` · 개인 부여 표 → `organization_role` enum 순서로 지운다. `CASCADE` 는 쓰지 않는다.
5. DB 타입 다시 만들기 · 04 · 05 · 17f · 22 문서 갱신.

## 5. 되돌리기

| 시점 | 방법 |
| --- | --- |
| 1단계 뒤 | `scripts/dev/j6c-1-rollback.sql`(마이그레이션 아님 — 허락 뒤 대시보드에서): 바뀐 함수 6개를 바로 앞 정의로 · 새 트리거 · 도우미 지우기. 로컬에서 되돌린 뒤 정의 · 권한 · 설명이 적용 전과 같음을 확인. 데이터(교육 담당 켬 · 시급 이력)는 두고, 앱은 그대로. 되돌린 뒤 다시 올릴 때는 0101 → 0201 순서(0201 이 처음에 확인한다) |
| 2단계 배포 바로 전 | 되돌리기가 아니라 다시 맞추기: `202701180101` 「1) 교육 담당」 덩어리를 한 번 더(§4 2단계 1번) |
| 2단계 뒤 | 이전 앱 다시 배포. DB 는 그대로 |
| 3단계 뒤 | 미리 만들어 로컬에서 시험한 복구 SQL(enum · 칸 · 표 · 함수를 다시 만들고 보관 표에서 채움, 그 뒤 들어온 멤버는 단계에서 채움) → 이전 앱 배포 |

## 6. 검증

- 실제 DB 역할로(RLS 포함): 초대 → 가입 · 단계 바꾸기 · 정지 · 내보내기 · 마지막 어드민 보호 · 연차 승인 · 공지 · 회사 만들기.
- 이전 앱 + 1단계 DB, 새 앱 + 1단계 DB, 새 앱 + 3단계 DB 세 조합.
- 고객 1번 13명의 첫 화면 · 고용 형태 · 교육 담당 · 권한 키 · **급여 결과**가 전과 같은지 비교. 급여가 1엔이라도 다르면 멈춘다.
- 빈 회사(팀 · 고용 이력 없음)와 화면 폰 · 폴드 · 태블릿 · PC × ko · ja · en.
- 3단계와 복구 SQL 을 로컬에서 왕복.
- **1단계 결과(2026-12-18, 로컬):** 역할 시험 62/62 통과(옛 앱 모양 · 역할 생략 둘 다 · 리뷰 뒤 더한 것: 0201 을 먼저 올리면 멈춤 · 초대됨 · 정지 아르바이트도
  시급 줄 · 단계만 바꾸면 역할 맞춤 — 아르바이트 → 매니저 = field_manager, 어드민 단계 owner 는 그대로 · BEFORE ROW 트리거 실제 순서). 적용 전후 비교(로컬 회사 활성 13명 + 빈 회사 2곳):
  첫 화면 팀 종류 · 단계 · 고용 형태 · 권한 키 모두 같고, 다른 것은 현장 관리자 교육 담당 켜짐 하나(의도). 이력 없던 아르바이트 2명은 데이터 마이그레이션이 시급 줄을 먼저 넣어 그대로 시급.
  DB 에서 `member_employment_type` 을 쓰는 곳은 공지 대상(`announcement_target_member_matches`) 하나 — 급여 DB 함수는 쓰지 않는다(급여 결과 비교는 2단계 앱 때).
  되돌리기 파일 적용 뒤 함수 정의 · 권한 · 설명이 적용 전 DB 와 글자 그대로 같음, 다시 적용 · 데이터 두 번 적용도 안전.
- **2단계 업무 데이터 묶음(2026-12-18, 로컬 단위 시험):** 새 시험 `j6c-member-descriptor`(이름표 ko · ja · en · 빈 회사 · 다른 회사 거름 · 교육 담당 값만) ·
  `j3d-employment-type`(이력 없음 = 정직원 · 옛 역할 기본값 함수 없음) · `annual-leave-approve-hardening`(이력으로 시급 거절 · 이력 없음 승인) ·
  `j4-announcement-target-parity`(DB `member_employment_type` 과 같은 판정) 등 통과. 실제 DB 역할로 돌려 보기 · 급여 결과 비교는 아직.
- **2단계 지킴이(2026-12-18):** `src/lib/__tests__/j6c-2-role-guard.test.ts` — `src/` · `apps/` 에 옛 역할 키 · 세션 `user.role` 읽기 · `default_role` ·
  `OrganizationRole` · RPC 역할 인자 · memberships 에서 `role` 고르기 · `permission.manage` 가 다시 들어오면 실패. 예외는 `legacy-role-names.ts` · `database.ts` ·
  `owned-tables.generated.ts` 뿐, **남은 목록(PENDING) 0**. 셸 5개 파일의 세션 `role` 읽기(`dictionary.roles[displayRoleOf(...)]` 등)는 패턴 밖 — 3단계 전에 단계로 옮긴다.

## 7. 결정 (확정 2026-12-17)

| # | 질문 | 결정 |
| --- | --- | --- |
| 1 | 옛 역할 이름 자리에 무엇을 보일까 | 화면에 따라 단계 · 고용 형태 · 팀. 자세한 규칙은 §7-1, 시안은 https://claude.ai/artifact/WQ8sJe9gdJwsb9u9DEWiwi |
| 2 | 현장 관리자의 교육 담당 | 지금 4명은 켠 채로 옮기고, 그 뒤로는 누구든 켜고 끌 수 있게 |
| 3 | 17f 에 적힌 「급여 기본값 맞추기」 | 하지 않음. 고용 이력이 없으면 지금처럼 단가 없음 — 계산 방식 고정 원칙을 지킴 |
| 4 | 지운 값의 보관 기간 | 90일 뒤 삭제(삭제도 따로 허락) |
| 5 | 만료된 옛 초대 코드 4개 | 3단계에서 삭제. 새 코드는 단계로 만듦 |

### 7-1. 결정 1 시안의 이름 규칙 (확정 2026-12-17)

- **직원 목록(모바일)**: 아르바이트는 팀과 상관없이 「아르바이트」, 정직원은 「사무실」 · 「현장 정직원」(ja 現場 正社員 · en Field full-time). 이름 옆 표시는 어드민 · 매니저 · 개발자만, 색 `#6b6878`(지금 `#8a8796` 은 3.5:1 로 미달). 묶음 안은 나 → 단계 순. 검색은 이름 · 팀 · 전화번호 · 단계 · 고용 형태, 안내 문구는 「이름 · 팀 · 전화번호」. 태블릿 상세는 「매니저 · 정직원 · 현장」.
- **시급 관리 · 배정 설정 사람별**: 「단계 · 고용 형태」. 사람별 칸 너비는 `132px 124px 140px 150px 76px 88px 76px 124px minmax(120px,1fr)`(최소 1126 유지). 제목 「현장 13명」은 「직원 13명」.
- **청소 배정 신청자**: 고용 형태만. **연차 잔여**: 「단계 · 팀」, 「정규직」은 「정직원」, 「시급 직원은」은 「아르바이트는」.
- **계정 · 회사 바꾸기**: 단계. **공지 읽은 사람 · 제안 · 공유**: 「단계 · 팀」. 이 화면들은 캡처 없이 규칙만 정했다.
- **빈 회사 · 다른 회사**: 고용 이력이 없으면 아르바이트로 짐작하지 않고 팀으로 묶는다. 팀도 없으면 「팀 없음」. 회사가 만든 팀은 팀 종류로 묶고 실제 이름은 상세에 보인다.
- **없어지는 표시**: CS 담당(필요하면 회사가 「CS」 팀을 만든다) · 아르바이트 리더.
- **구현 때 함께**: 시급 필터에 「미정」 추가 · 고용 형태 읽는 곳 하나로 · 시급/연차 표 열 너비 고정 · 이름과 표시 사이 띄어 읽기 · 「메모 (관리자만)」 「운영 관리자」 와 남은 「정규직」 문구 정리 · 글자 1.35배 확인 · 태블릿 선택 줄 구분선 확인.

## 8. 시작 조건

- `early-clock-in` 작업이 main 에 합쳐진 뒤 시작한다 — 근태 화면 · `cleaning-assign/data.ts` · 17f 를 그 작업이 맡고 있다.
- 사용자의 구현 시작 허락(시안은 2026-12-17 확정).
- 이 문서의 링크(`docs/INDEX.md` · `17-multi-tenant-foundation.md` · 17f §5) — 추가함(2026-12-18, 1단계 작업).
