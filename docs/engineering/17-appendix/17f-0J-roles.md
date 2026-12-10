# 17f · 0-J 2차 역할 구조 제품화 — 상세 설계

> 상태: **설계 컨펌(2026-12-09) — 결정 7개 끝(방향 3 · J-D1~D4) · 고침 J-D5~D9(같은 날) · 고침 J-D10(2026-12-10 — 3단계만, 묶음 · 개인 부여 없음, 아래 §3-0).** 구현 순서 G4 → **0-J 2차** → G5, `pms-build`.
> 진행표: `docs/planning/22-pms-productization-workflow.md` 「0-J」 · 결정: `docs/planning/01-decision-log.md` 2026-12-09 「0-J 2차」.
> 권한 바닥: `src/config/capabilities.ts` · `docs/engineering/05-rls-permissions.md` · 0-G 설계 `17e-0G.md`(G-D8 어드민 규칙).

## 1. 한 장 요약

지금 회사 역할 7개(`owner` · `senior_managing_director` · `office_admin` · `cs_staff` · `field_manager` · `staff` · `part_time_staff`)는
**우리 회사 조직도**다. 다른 숙소 회사는 「CS 팀」이 없거나, 청소를 외주로 주거나, 정직원만 있다. 역할에 **세 가지가 섞여 있다**:

| 섞인 것 | 지금 | 바꾼 뒤 |
| --- | --- | --- |
| 단계(누가 누구를 관리하나) | 역할 이름 | **고정 3단계** 어드민 · 매니저 · 스태프 (제품 공통) |
| 일 구분(무엇을 하나) | 오피스 · CS · 현장 역할 | ~~회사별 권한 묶음~~ → **없앰(J-D10)** — 같은 단계면 모두 같은 권한 |
| 고용 형태(급여 · 근태 방식) | `part_time_staff` · `staff` = 시급 | **고용 형태**(정직원 · 아르바이트) — 이미 있는 `employment_type_history` 로 |

사용자 결정(2026-12-09): ① 고정 3단계 + 회사별 묶음 ② 아르바이트를 고용 형태로 분리 ③ G2 계속 · 설계 먼저 · 구현은 G2 · G3 뒤.
**고침(2026-12-10, J-D10): ①의 「회사별 묶음」과 개인 부여 · 막기를 없앤다 — 권한은 단계 하나로만 정해진다.**

## 2. 지금 상태 (조사 2026-12-09, 살아 있는 정의 기준)

- DB: 역할은 enum `organization_role` — `memberships.role` · `invite_codes.default_role` · `announcements.target_roles[]` · `capability_roles.role`.
- 권한 기본값: `capability_roles(capability, role)` **전역 표**(회사 칸 없음 — 모든 회사가 같은 기본값). 개인 부여 · 막기는 `membership_permission_overrides`.
- `has_capability`: owner · 전무는 막기 무시 · owner 줄이 전무에도 적용 · 멤버십 없으면 `staff` 로 봄.
- RLS: 살아 있는 정책 약 200개 중 **역할을 직접 보는 것 30개(16표)** — 공지 4표 · 청소 세션 · 리넨 3표 · 숙소 운영 정보 · 분실물 · 유지보수 · 주문 ·
  `organizations`(owner 수정) · 버그 신고 · 개인 부여 표 · 근태 신뢰 기기. 2개는 역할 + 권한 키 섞임. 권한 키만 보는 정책 21개.
- 역할 함수 · 트리거: `has_org_role` · `enforce_last_active_owner`(owner 만 셈) · `default_team_kind_for_role` · `apply_membership_change`(역할 바뀌면 개인 부여 해제) ·
  `set_annual_leave_baseline_atomic`(`part_time_staff` · `staff` 제외 = 고용 형태 뜻).
- 앱 코드: 역할 글자 비교 52파일(대부분 `capabilities.ts` 기본값). 메뉴는 이미 권한 키로 가림(`canSeeNavItem`). 역할 고르기 화면 4곳 · 초대 코드 ·
  `officeAdminAssignableRoles` · 표시 순서 하드코딩 2곳 · `routes.ts routeAccess` 는 안 쓰이는 코드.
- **고용 형태로 쓰는 곳**: `isHourlyRole`(연차 기준 · 청소 배정 시작 시각 9:45/9:00 · 정렬) · 직원 목록 「파트」 묶음. **급여는 이미 역할을 안 쓴다**
  (`employment_type_history` hourly/salaried · `payroll_member_settings.withholding_class`).
- **권한으로 쓰는 곳**: `admin_web.access` 기본값 · 첫 화면(`fieldModeRoles`) · 「알바 빼고 공지 작성」 RLS · 청소 세션 본인 것만 · 요청 처리 폼 숨김 4곳.
- 순서 규칙: 마지막 owner 보호(DB 트리거 + 앱) · `guardProtectedTarget`(owner · 전무는 같은 단계만 수정) · office_admin 이상은 최상위만 줄 수 있음 ·
  은행 계좌 변경 본인 확정은 owner 만 · 팀 종류 기본값이 역할에서 나옴.

## 3. 새 구조

### 3-0. 고침 (사용자 2026-12-09 — J-D5 ~ J-D9)

| # | 결정 |
| --- | --- |
| J-D5 | **Haru 도 묶음 없이** — 3단계 + 개인 부여로만 옮긴다(§4 고침). 대표 · 전무 · 오피스 · CS · 현장 관리 이름은 Haru 포함 전부 없앤다 |
| J-D6 | 화면에 보이는 사람 이름 4개: **개발자 · 어드민 · 매니저 · 스태프**. ja アドミン · マネージャー · スタッフ · en Admin · Manager · Staff. 「관리자」는 쓰지 않음(어드민과 같은 뜻). 아르바이트는 고용 형태 표시 |
| J-D7 | **개발자 계정은 어디서나 「개발자」로만 보인다**(직원 목록 · 프로필 · 계정 메뉴 · 활동 로그). 표시는 `platform_admins`(활성)에서 — 회사 데이터 역할이 아니다. 안쪽 단계는 어드민(G-D1 모든 키), 단 「맨 위 한 명」(J-D1) · 마지막 어드민 보호 계산에서 뺀다. 고객 회사 비상 접근 기록은 「Foldy 운영팀」 그대로 |
| J-D9 | **첫 일 = 3단계 기본 권한 표 확정**(`capability_tiers` 의 내용). 권한 키 × 어드민 · 매니저 · 스태프 추천안(지금 7역할 기본값 바탕) → 사용자 칸마다 확정 → 그 뒤 J1. 발주 처리자 · 공지 작성 같이 |
| J-D8 | 「관리자 웹」 → **대시보드**(PC) · **앱**(휴대폰). 권한 이름 · 설명 문구도 바꾼다(`admin_web.access` 키 이름은 그대로) |
| **J-D10** | **(2026-12-10) 권한은 단계 하나로만.** 사용자: 「매니저면 매니저권한 어드민이면 어드민, 스태프면 스태프 … 매니저 안에서도 기능이나 권한이 나뉘게되면 회사별로 문제가 많이생겨」. **권한 묶음(§3-2) · 개인 부여 · 막기를 모두 없앤다** — 같은 단계면 어느 회사 누구든 권한이 같다. 직원마다 붙던 「근태 · 급여 담당」 표시 · 「연차 승인자」 설정도 단계로 대신한다. 단계 기본 표는 §3-1 확정본(J-D9 끝). J-D5 의 「개인 부여로 옮긴다」 · J-D2 시작용 묶음은 무효 |

### 3-1. 단계 (제품 공통 · 고정) — 권한 표 확정 (J-D9 · J-D10, 사용자 2026-12-10)

| 단계 | 뜻 | 권한 |
| --- | --- | --- |
| **어드민** | 회사 전체 책임 | 모든 키(아래 표 전부) |
| **매니저** | 현장 운영 전부 | 아래 「매니저」 칸 31개 |
| **스태프** | 현장 · 본인 업무 | `cleaning.work` + 본인 것(키 없이 누구나 — 본인 근태 · 연차 · 급여명세 · 요청 쓰기 등) |

같은 단계면 회사 · 사람과 상관없이 권한이 완전히 같다. 사람마다 더 주거나 막는 방법은 없다(J-D10). 더 필요하면 단계를 올린다.

| 영역 | 매니저도 (어드민 · 매니저) | 어드민만 |
| --- | --- | --- |
| 화면 | `admin_web.access`(대시보드) · `can_generate_report` · `bug.review`(버그 신고 검토) | `activity_log.view` · `ops_admin.access`(매출 · 가동률) |
| 청소 · 리넨 | `cleaning.work` · `cleaning.read_all` · `cleaning.assign` · `cleaning.assign_swap` · `cleaning.force_complete` · `linen.manage` | — |
| 예약 · 방 | `ops_calendar.write`(예약 캘린더 수정) · `room_links.access` · `property_info.edit` | `property_room_manage` |
| 요청 · 처리 | `maintenance_status_change` · `lost_found.handle` · `order_processor`(발주 처리) · `request.delete_any` | `task.manage_any` |
| 공지 · 게시판 | `announcement.create` · `announcement.manage` · `board.manage` · `board.moderate` | `board.edit_any` · `suggestion.manage_any` |
| 손님 | `complaint.write` · `complaint.comment` · `complaint.manage` · `guest_messages.view` · `guest_messages.reply` · `checkin.view` · `checkin.call` | `complaint.edit_any` · `guest_messages.manage` · `checkin.documents` · `checkin.manage` |
| 사람 | `user.manage`(**스태프만** — J-D3) · `job_application.read` · `job_application.triage` | `job_application.delete` · `staff_documents.view`(재류카드) |
| 근태 · 급여 | `work_conditions.manage`(새 키, §3-5) | `attendance.manage` · `attendance.settings` · `attendance.correction_takeover` · `leave.approve` · `payroll.view` · `payroll.manage` · `payroll.approve` · `wages.manage` · `transport.manage` |
| 회사 설정 | — | `automation.manage` · `integrations.read` · `integrations.manage` |
| (없앰) | — | `permission.manage` — 개인 부여가 없어 쓸 데가 없다 → J6 에서 키 삭제 |

- 매니저 31개 = 지금 운영 7역할 기본값에서 「매일 하는 현장 운영」 전부. 돈(급여 · 근태 고치기 · 연차) · 민감 개인정보(재류카드 · 체크인 서류) · 회사 설정 · 매출은 어드민.
- `suggestion.manage_any`(제안함)는 예전 D1 에서 「대표 기본 없음 · 개인 부여로만」이었으나 개인 부여가 없어져 **어드민 기본으로**(제안함은 D11 자사 전용 기능, 기본 꺼짐).
- 단계는 **관리 순서**도 정한다: 어드민만 어드민 · 매니저를 바꾸고, 매니저는 스태프까지(J-D3).
- 「회사의 맨 위 한 명」(결제 · 회사 삭제 · 넘기기)은 어드민 중 한 명에 표시(J-D1).
- 개발자 계정: 안쪽 단계 어드민 + 「개발자」 표시(J-D7) — 회사 권한은 어드민과 같다.

### 3-2. 권한 묶음 — 없앰 (J-D10)

- 2026-12-09 설계의 `role_templates` · `role_template_capabilities` · `memberships.role_template_id` 는 **만들지 않는다**.
- 개인 부여 · 막기(`membership_permission_overrides`)도 없앤다 — 판정 = **단계 기본값만**. `capability_roles` → `capability_tiers(capability, tier)` 로 바꾼 뒤 그것만 본다.
- 직원마다 붙던 `memberships.attendance_payroll_admin` · `memberships.leave_approver_role` 도 단계(어드민 = 근태 · 급여 · 연차 승인)로 대신 → J1 에서 쓰는 곳 조사 · J6 에서 칸 삭제.

### 3-3. 고용 형태

- 정답은 이미 있는 `employment_type_history`(hourly · salaried, 날짜별). 역할에서 「시급이냐」를 읽는 곳(`isHourlyRole` · 연차 기준 SQL)을
  모두 이것으로 바꾼다. 화면 이름: 정직원 / 正社員 / Full-time · 아르바이트 / アルバイト / Part-time.
- 초대 · 사람 추가 때 단계와 **따로** 고른다. 「아르바이트 매니저」가 가능해진다.
- 청소 배정 시작 시각(아르바이트 9:45 · 그 밖 9:00)은 우리 회사 규칙이다 → J-D4: **근무 조건은 지점(현장)마다 · 근무 유형(현장 출근 / 사무)마다
  다르므로 어드민 또는 매니저가 정한다.** 고용 형태에서 시각을 읽지 않는다 — §3-5.

### 3-4. 공지 대상 · 팀

- `announcements.target_roles` → 대상 = 단계 · 고용 형태 · 팀 중 고름(지난 공지는 옮김 규칙으로 바꿔 둠).
- 팀 종류 기본값(`default_team_kind_for_role`)은 역할에서 읽지 않는다 — 사람 추가 때 팀(현장 · 사무)을 고른다.

### 3-5. 근무 조건 (J-D4, 사용자 2026-12-09)

- 사용자: 「현장마다 지점마다 달라서 어드민 또는 관리자가 정할 수 있도록 하자. 현장 출근이랑 사무직 직원은 근무 시간이랑 조건이 다르니까.」
- 근무 조건(시작 시각 · 근무 시간 등)은 **지점(현장) × 근무 유형(현장 출근 · 사무)** 으로 회사 데이터에 둔다. 근무 유형은 이미 있는 팀 종류
  (`teams` field · office)와 맞춘다 — 역할 · 고용 형태와 따로다.
- 정하는 사람: 어드민 · 매니저(새 권한 키 `work_conditions.manage` — 어드민 · 매니저 단계에 있음, §3-1).
- 청소 배정 시작 시각은 이 값을 읽는다. Haru 는 지금 값(아르바이트 9:45 · 그 밖 9:00)을 같은 결과가 나오게 지점 · 근무 유형 값으로 옮긴다.
- 지점이 무엇인지(건물 묶음 · 근태 사이트 `attendance_sites` · 새 표)는 J1 조사에서 정해 이 절에 적는다.
- **J1 조사 결과(2026-12-10, 로컬 스키마 · 코드 기준) — 추천: 지점 = `attendance_sites`, 근무 조건은 새 표 하나(J3 에서 만듦).**
  - 건물 묶음: **그런 표가 없다.** `buildings` 는 손님 숙소 단위(회사당 여러 개 · 판매 · 청소 기준)이고 직원이 「어디로 출근하는지」와 이어진 칸이 없다.
    `room_link_buildings` 는 방 링크 공유용이라 상관없다. 묶음을 새로 만들면 표가 하나 더 생긴다.
  - `attendance_sites`(회사 칸 · 이름 · 선택 `property_id` · 위치 · 반경 · Wi-Fi · `is_active`): 이미 「직원이 출근하는 곳」이고 회사마다 대시보드에서
    만들고 고친다(`src/lib/attendance-sites.ts`). 출퇴근 기록이 이미 이것을 가리킨다(`attendance_sessions.clock_in_site_id` · `clock_out_site_id` ·
    `attendance_qr_tokens.site_id` · `attendance_correction_requests.desired_clock_*_site_id`). 회사 데이터라 하드코딩이 없고 RLS 도 이미 회사별이다.
  - 새 지점 표: `attendance_sites` 와 같은 뜻의 두 번째 목록이 생겨 둘이 갈라진다 — 추천 안 함.
  - 그래서: **근무 조건 표**(예: `work_conditions(organization_id, site_id → attendance_sites null 허용, team_kind field|office, start_time …)`)를 J3 에서
    새로 만든다. `site_id` 가 null 인 줄 = 회사 기본값 → **지점이 하나도 없는 빈 회사도 동작**한다. 근무 유형은 `team_kind`(field · office) 그대로.
  - 남은 빈 곳(J3 설계 때 결정): 사람에게 「소속 지점」 칸이 없다. 청소 배정 시작 시각은 지금 사람 → 역할(`defaultStartMinutes(role)` ·
    `src/lib/cleaning-assign/day-state.ts:97`)이고 사람별 바꾸기(`default_start_time`)가 이미 있다 → 사람 바꾸기 → (소속 지점 × 팀 종류) → (회사 기본 × 팀 종류)
    순서로 읽게 한다. 소속 지점 칸을 둘지, 회사 기본만으로 시작할지는 J3 에서 정한다. 로컬 시드에는 `attendance_sites` 가 0줄이라 실제 값 확인은 Haru 운영 읽기로.

## 4. Haru(고객 1번) 옮기기 — 단계로만 (J-D10, 2026-12-10)

**예전 「권한이 하나도 바뀌지 않게」(J-D5)는 무효.** Haru 도 새 회사와 똑같이 단계 하나로 옮긴다. 지금 있는 개인 부여 · 막기는 **J2 에서 지우지 않는다** —
지금 판정(`has_capability` · RLS)이 아직 「역할 기본 ∪ 부여 − 막기」라 J3 전환 전에 지우면 사람들이 권한을 잃는다. 지우기는 J3 전환 때(또는 J6, §5).

| 지금 역할 | 단계 | 고용 형태 |
| --- | --- | --- |
| owner · senior_managing_director · **office_admin** | 어드민 | 그대로(employment_type_history) |
| cs_staff · field_manager | 매니저 | 그대로 |
| staff · part_time_staff | 스태프 | 그대로(아르바이트 = hourly) |
| (운영자 계정) | 어드민 + 「개발자」 표시(J-D7) | 그대로 |

- 이 표는 **모든 회사의 기본 규칙**이다 — DB 함수 `default_tier_for_role` · TS `DEFAULT_TIER_FOR_ROLE`(`src/config/capabilities.ts`)와 같다(J2, 시험 `j2-tier-backfill.test.ts`).
- **Haru 예외(사용자 2026-12-10):** 개인 부여로 어드민처럼 쓰던 스태프 · 아르바이트 계정은 어드민으로 — 역할은 그대로 두고 단계만 어드민.
  운영 전용 스크립트 `scripts/dev/0j-j2-haru-overrides.sql` 이 한다(대상은 스크립트 안에만 — 문서에는 사람을 적지 않는다).

- 오피스는 지금 개인 부여로 사실상 모든 키를 가지고 있어 어드민이 실제 모습과 맞다(운영 조회 2026-12-10).
- **권한이 바뀌는 사람이 생긴다** — J3 전환 때 사람마다 「전 → 후」 키 차이 목록을 먼저 뽑아 사용자에게 보여 주고, 확인 뒤 적용한다(guard 는 「키 집합 같음」 대신 「차이 목록 = 사용자가 확인한 목록」).
  - 현장 관리자: 매출 · 가동률 · 급여 보기 · 직원 서류(일부) · 자동화(일부)가 사라진다 — 계속 필요한 사람은 어드민으로 올린다(사용자 판단).
  - CS: 사라지는 키 없음(개인 부여였던 운영 캘린더 · 방 링크 · 청소 맞바꾸기가 매니저 기본에 들어감).
  - 스태프 · 아르바이트 중 개인 부여로 많은 키를 받은 계정은 스태프 기본으로 줄어든다 — 목록에서 확인.
- 「오피스」「CS」 같은 이름은 Haru 데이터에도 남지 않는다.
- 새 회사는 처음부터 3단계만 쓴다(시작용 묶음 없음).

## 5. 조각 (확장 → 바꾸기 → 정리)

| 조각 | 내용 | 모델 | 운영 위험 |
| --- | --- | --- | --- |
| **J1 DB 확장** | `tier` 칸 · `capability_tiers`(§3-1 표) · `work_conditions.manage` 키 · `has_capability` 새 판정(단계만 — 어드민 · 매니저 · 스태프별 결과 테스트) · `attendance_payroll_admin` · `leave_approver_role` 쓰는 곳 조사 | Opus | 없음(덧붙이기만) |
| **J2 단계 채우기 · 비지 않게** | 역할 → 단계 규칙 함수 · 비어 있는 tier 채우기(모든 회사) · 트리거로 계속 채움 · 앱 만드는 길에서 tier 넣기 · Haru 예외(스태프 · 아르바이트 중 어드민) 스크립트. **개인 부여 · 막기는 그대로 · tier not null 은 J3** — 지금 판정 바뀌지 않음 | Opus | 사용자 대시보드 |
| **J3 앱 판정** | 전환 전 「활성 멤버 tier null = 0」 확인 · 「전 → 후」 키 차이 목록 → 사용자 확인 · `tier set not null` · 개인 부여 · 막기 지우기(전환과 같이, 또는 J6) · 세션 · `isOrgTopAdmin` → 단계 · `isHourlyRole` → 고용 형태 · 청소 시작 시각 → 근무 조건(§3-5) · 순서 규칙(마지막 어드민 · 보호 대상 · 줄 수 있는 단계) · 초대 코드 | Opus | Haru 확인 |
| **J4 RLS 30개** | 역할 직접 보기 → 권한 키(필요하면 새 키) · 공지 대상 | Opus | Haru 확인 |
| **J5 화면(시안 먼저)** | 사람 화면: 단계 · 고용 형태 · 팀 고르기 · 사람별 「권한」 화면 없애기 · 단계별 권한 보기(읽기 전용, 「매니저는 이것을 할 수 있어요」) · 공지 대상 고르기 (PC + 모바일 3폭) | Sonnet · Opus 리드 | 새 캔버스 시안 → 컨펌 |
| **J6 정리** | `organization_role` enum · `capability_roles` · `has_org_role` · `membership_permission_overrides` · `permission.manage` 키 · `attendance_payroll_admin` · `leave_approver_role` · 역할 i18n 키 삭제 | Opus | 마지막 |

**J1 결과(2026-12-10 구현 · 커밋 전 · 로컬만 적용)** — 마이그레이션 `202612120101_j1_org_tiers.sql`: enum `org_tier` · `memberships.tier`(비어 있음 허용 · 채우지 않음) ·
`capability_tiers`(어드민 56 = 모든 키 · 매니저 31 · 스태프 1, 원본 `TIER_CAPABILITIES`) · 새 키 `work_conditions.manage`(옛 레지스트리에도 등록) ·
DB 설명(`comment on`)은 영어 — 한국어는 `--` 주석에만(Q9) ·
판정 함수는 `has_capability` 를 바꾸지 않고 **새 함수 `has_tier_capability(p_org, p_user, p_key)`** 로 따로 둠(J3 · J4 에서 갈아탐). 확인 `scripts/dev/0j-j1-apply-check.sql` ·
`0j-j1-role-sim.sql`(31칸 통과) · J2 미리 보기 `0j-j2-diff-preview.sql`(읽기 전용).

**J1 조사 — `attendance_payroll_admin` · `leave_approver_role` (2026-12-10)**

- **앱 코드가 읽거나 쓰는 곳: 없다.** `src` 의 나머지는 주석(옛 이름 설명)뿐 — `src/app/admin/attendance/actions.ts:6 · 594 · 1300 · 1875 · 2067 · 2292 · 2450 · 2962` ·
  `src/app/mobile/attendance/actions.ts:882` · `src/app/api/dev/attendance/export/route.ts:9` · `src/lib/attendance-export.ts:3 · 155` · `src/lib/attendance-finalization.ts:3` ·
  `src/lib/admin-attendance.ts:1179 · 1229 · 1499` · `src/lib/transport-reimbursement.ts:636` · `src/lib/notifications/attendance-reminders.ts:9` · `src/lib/notifications/create.ts:205` ·
  `src/lib/attendance-review.ts:40` · `src/app/admin/attendance/leave/actions.ts:4` · `src/lib/annual-leave-approvals-server.ts:4 · 138` · `src/lib/annual-leave-admin-server.ts:414` ·
  `src/config/capabilities.ts:628`. 실제 판정은 2026-10-21 부터 권한 키(`attendance.*` · `payroll.*` · `leave.approve`). 테스트 자료 `src/lib/__tests__/admin-payroll-batch.test.ts:158-163`(값 false) ·
  타입 `src/types/database.ts`(memberships Row · Insert · Update).
- **DB 에서 살아 있는 곳: `apply_membership_change` 하나.** 역할이 바뀌면 두 칸을 `false` · `null` 로 되돌린다(정책 · 뷰 · 다른 함수는 안 봄 — `is_leave_approver` 도
  지금은 `has_capability(..., 'leave.approve')`). 옛 정의 · 한 번만 도는 옮김은 `202606170001` · `202606260001` · `202607060001` · `202607060002` · `202607090002` ·
  `202609100001` · `202610210005`(두 칸 → 개인 부여로 옮김, :63 · :65) · `202611110003`. `scripts/` 에는 없음. 로컬 값: 둘 다 켜진 사람 0명.
- **개인 부여 · 막기를 회수하는 곳**: `apply_membership_change` — `supabase/migrations/202611110003_user_management_hardening.sql:115`(정의) · `:149-150`(두 칸 되돌림) ·
  `:153-160`(역할 변경 또는 비활성 → `membership_permission_overrides.revoked_at = now()`). 같은 파일 `:206` 은 사람 삭제 함수의 회수. 앱은 `src/actions/users.ts:184` 에서 부른다.
- **J6 할 일**: 두 칸 삭제 = `apply_membership_change` 를 새 마이그레이션으로 다시 정의(두 줄 빼기)한 **뒤** 칸 삭제 · 타입 · 테스트 자료 · 위 주석 정리. 개인 부여 표가 없어지면 회수 부분도 함께 뺀다.

**J2 · J3 에 넘기는 것 (J1 범위 밖 — 기록만, 2026-12-10 검사)**

- `memberships.tier` 가 **null 이면 `has_tier_capability` 는 모든 키 거짓**이다(운영자 + 활성 멤버만 예외).
- 그래서 **J2 에서 멤버십을 만드는 모든 경로가 tier 를 쓰게** 한다 — **J2 에서 끝남**(아래 「J2 결과」): 회사 만들기는 `src/app/admin/settings/actions.ts`
  `createOrganization`(`src/app/account/actions.ts` 는 탈퇴 — 만들기 아님) · 초대 수락 · 역할 바꾸기 + 모든 쓰기에 트리거. 「사람 추가」는 초대 코드뿐.
- **J3 전환 전 apply-check 에 「활성 멤버 중 tier null = 0명」 확인을 넣는다**(0이 아니면 전환하지 않는다).

**J2 결과(2026-12-10 구현 · 커밋 전 · 로컬만 적용)** — 마이그레이션 `202612130101_j2_tier_backfill.sql`:

- `default_tier_for_role(organization_role) → org_tier` (immutable · `search_path ''` · anon · public 실행 없음) — §4 표. 역할 값이 늘었는데 규칙이 없으면 마이그레이션이 멈춘다.
- **채우기:** `tier is null` 인 멤버십만 규칙대로(모든 회사 · 상태 무관). 채우는 동안 `updated_at` · `left_at` 트리거를 꺼서 다른 칸은 그대로.
- **트리거 `memberships_fill_tier`** (BEFORE INSERT OR UPDATE · invoker · `search_path ''`):
  만들 때 tier 없음 → 규칙 / **역할이 바뀌고 같은 문장이 tier 를 바꾸지 않음 → 새 역할의 규칙** / 역할 그대로 → tier 그대로(회사가 따로 정한 단계 지킴) / tier 를 null 로 → 규칙.
  같은 문장이 역할과 tier 를 함께 바꾸면 그 tier 를 지킨다(단, 옛 tier 와 같은 값이면 「안 바꿈」으로 보여 규칙이 이긴다).
- **앱이 쓰는 길(멤버십을 만들거나 역할을 바꾸는 곳 전부):** 회사 만들기 `src/app/admin/settings/actions.ts` `createOrganization` → `tier: defaultTierForRole("owner")` ·
  초대 수락 `join_organization_with_invite_code`(새 줄 · 'invited' 줄 활성화) · 역할 바꾸기 `apply_membership_change` → DB 함수 안에서 규칙대로(함수 본문은 tier 한 줄씩만 더함).
  상태만 바꾸기 · 탈퇴(`src/app/account/actions.ts` `deleteAccount` — 회사 만들기 아님)는 역할 그대로라 tier 그대로. 「사람 추가」는 초대 코드 하나뿐. 개발 시드 스크립트는 트리거가 채운다.
- `memberships` 에 anon · authenticated 쓰기 권한 없음 확인(insert · update · tier 칸 모두) — 남아 있던 truncate · references · trigger 도 회수.
- 바뀌지 않음(확인): `has_capability` 결과(모든 멤버 × 모든 키 해시) · 개인 부여 · 막기 · 정책 · `capability_roles` · 멤버십 다른 칸.
- 확인 스크립트 `scripts/dev/0j-j2-apply-check.sql`(전 · 후 같이) · `0j-j2-role-sim.sql`(22칸, rollback) · Haru 예외 `0j-j2-haru-overrides.sql`(회사 1개 · 대상 3줄 · 활성 · 스태프/아르바이트 역할 아니면 멈춤).
- **Haru 예외 계정은 역할이 바뀌면 단계도 규칙으로 돌아간다**(지금 `apply_membership_change` 가 역할 변경 때 개인 부여를 회수하는 것과 같은 방향) — 계속 어드민이어야 하면 역할 변경 뒤 단계를 다시 정한다(J5 화면에서는 단계를 직접 고른다).

**J3 운영 반영 끝(2026-12-10)** — 코드 `40986e18` · 마이그레이션 `202612140101` 대시보드 적용(첫 실행은 anon 실행 확인에서 멈춰 되돌려짐 → authenticated 만 확인하게 고쳐 다시 실행). 읽기 전용 확인: schema_migrations `202612140101` 있음 · `tier` not null · 빈 tier 0 · 보관 표 359행 · 개인 부여 표 481행 그대로 · `has_capability` 가 `has_tier_capability` 로 넘김 · ACL postgres / authenticated / service_role(anon 없음) · `apply_membership_change` 6인자 · anon|authenticated 실행 = false|false · 숙소 · 방 개인 부여 정책 2개 없음 · 활성 2,072칸 `has_capability` = `has_tier_capability` 불일치 0.

**J3 결과(2026-12-10 구현, pms-plan 승인 결정 8개)** — 마이그레이션 `202612140101_j3_tier_capability_switch.sql`:

- 적용 전 「tier null 줄 = 0」 확인(아니면 멈춤) → 개인 부여 · 막기 **보관 표 `membership_permission_overrides_j3_archive` 에 복사만**(원래 표 그대로 · 지우기는 J6) →
  `memberships.tier set not null` → 트리거 `memberships_fill_tier` 는 **tier 가 null 일 때만** 규칙(R-J9 해소 — 역할 바꿔도 단계 안 바뀜) →
  `has_capability` 본문 = `has_tier_capability` 하나(실행 권한 그대로) → 숙소 · 방 「override can manage …」 정책 2개 삭제(개인 부여 줄을 직접 보던 쓰기 길 — 앱 쓰기는 서버 액션 + 서비스 키라 권한 키 정책으로 바꾸지 않음) →
  `checkin.member_can_receive`(셀프 체크인 받는 사람) = 활성 · 정지 아님 · **활성 플랫폼 운영자 아님**(문서 46 · 05 — 예전과 같이 운영자 통과는 받는 사람이 아님, 받은 뒤 이어 가기는 `can_take_call` 이 허락) · `has_tier_capability` → `apply_membership_change` 6인자(`p_tier`) · 회수 없음 · `{result, revoked: [], tier}` → 마지막 확인(모든 활성 멤버 × 키 결과 같음 · 권한 그대로 · not null · 개인 부여를 보는 정책 0(함수 호출 · 표 직접 읽기 둘 다) · 개인 부여를 보는 함수는 모든 스키마에서 public 의 `has_permission_override` · `delete_membership_atomic` 뿐 — 로컬에서 위반 정책 · 함수를 만들어 멈추는 것 확인).
- **R-J10 결정: 다시 활성이 되어도 단계 유지.** 역할 바꾸기는 단계를 돌려주고 활동 로그에 남긴다.
- **결정 6: 고용 형태 기본값은 이 문서에만 적는다** — `employment_type_history` 에 줄이 없는 사람은 역할 아르바이트(`part_time_staff`) → 시급(hourly), 그 밖 → 시급 아님. `isHourlyRole` 를 고용 형태로 바꾸는 J3d 에서 쓴다(이번 J3a · J3b 에서는 코드에 안 씀).
- 앱: 세션 · `computeCapabilities` = 단계 키(운영자 = 모든 키 · 지원 보기 = 어드민 − 지원 금지 키) · `.in("role")` → `.in("tier")`(청소 직원 목록 · 알림 대상 · 급여 일괄 등 — 이제 어드민 · 매니저 단계도 청소 목록에 나옴) ·
  모바일 청소 들어가기 = `cleaning.work` · 사람별 권한 화면 읽기 전용(안내 하나 ko · ja · en · 부여 · 회수 `forbidden`) · 숙소 설정 안내에 단계 이름.
- **J-D3 임시 문(J5 화면 전)**: 대상 잠금 = 대표 · 전무 「맨 위」 / 어드민 · 매니저 단계 또는 단계 모름 「단계」(어드민 단계만) / 스태프 단계 없음(매니저도). 매니저가 줄 수 있는 역할 = 스태프 · 아르바이트. 초대 코드도 같은 문.
  J-D1 「맨 위 한 명」은 J5 까지 대표 역할 그대로. 초대 때 단계 고르기는 J5.
- **게시판 글 고정 = `board.manage` 키**(`canPinBoardPosts(session.capabilities)` — 글쓰기 · 글 수정 · 고정 · 고정 해제 · 화면 표시 한 판정, 예전엔 대표 · 전무 · 사무 관리자 역할). §3-1 「공지 · 게시판」 = 어드민 · 매니저 단계. 지킴이 `board-bug-write-guards.test.ts` · `platform-developer-exception.test.ts`.
- **지원 보기 금지 키에 `suggestion.manage_any` 추가**(R-J12 해소) — 지킴이 `support-mode.test.ts`.
- 정책 본문 · 공지 대상은 J4. 역할은 J6 까지 표시용 이름. `has_permission_override` 를 부르는 정책은 J3 에서 0개(지킴이: 마이그레이션 전체를 순서대로 따라가 남은 정책을 세는 테스트). 남는 것(J6 에서 정리, 접근을 열지 않음):
  함수 `has_permission_override` 자체(부르는 정책 · 앱 없음) · `delete_membership_atomic` 의 개인 부여 회수(지우기 정리용 쓰기 — 그래서 원래 표와 보관 표가 시간이 지나며 달라질 수 있다, J6 은 보관 표를 기준으로 이 차이를 감안).
- **셀프 체크인 받는 사람은 DB 한 곳**(`notify_staff` → `member_can_receive`) — 앱 `memberIdsWithCapability` 는 근태 · 직원 서류 알림 전용이고 G2(e112f114)부터 운영자를 넣는 게 의도라 바꾸지 않았다. 지킴이: 체크인 코드가 `memberIdsWithCapability` 를 쓰지 않음 · 부르는 곳 목록 고정 · `member_can_receive` 운영자 빼기(`j3-tier-capability-switch.test.ts`).
- 확인: `scripts/dev/0j-j3-apply-check.sql`(dry-run 차이 · md5 · 뒤 0) · `0j-j3-role-sim.sql`(로컬 rollback — 현장 관리자+급여 부여 12→31 · 사무 17→56 · 대표 55→56) · `0j-j3-haru-field-managers.sql`(운영 전용, **앱 배포 전** · J3a 전 — 바꾸기 전 대상 정확히 2줄 · 바뀐 줄 2줄 · 뒤에 어드민 아닌 줄 0) · `0j-j3-rollback.sql`(되돌리기, 로컬 begin … rollback 으로 확인) ·
  `g2-parity-check.sql`(256칸 어긋남 0) · 지킴이 `src/lib/__tests__/j3-tier-capability-switch.test.ts`. 로컬 dry-run 차이: 사무 관리자 `attendance.correction_takeover` 얻음 · 대표 `suggestion.manage_any` 얻음 · 로컬 시험 계정 하나 개인 부여 53개 잃음(승인 범위).
- 운영 순서 · 되돌리기: `docs/engineering/07-environment-setup.md` 「0-J J3」.

## 6. 남은 결정 (사용자)

| # | 질문 | 추천 |
| --- | --- | --- |
| J-D1 | 결제 · 회사 삭제 · 맨 위 넘기기를 할 「맨 위 한 명」을 어드민 안에 따로 둘까 | **결정: 둔다** — 어드민 중 한 명에 표시, 넘기기 가능(마지막 owner 보호를 여기로) |
| J-D2 | 새 회사에 시작용 묶음을 미리 줄까 | ~~준다~~ → **무효(J-D10)** — 묶음 자체가 없다 |
| J-D3 | 매니저가 사람을 관리할 수 있나 | **결정:** 매니저는 스태프만 추가 · 수정 가능, 어드민 · 매니저는 어드민만 |
| J-D4 | 청소 배정 시작 시각(아르바이트 9:45 · 그 밖 9:00) | **결정(사용자 안):** 지점 × 근무 유형(현장 출근 · 사무)별 근무 조건, 어드민 · 매니저가 정함 — §3-5 |

## 7. 위험

| # | 위험 | 막는 법 |
| --- | --- | --- |
| R-J1 | 옮긴 뒤 Haru 누군가가 예상하지 못한 권한을 잃거나 얻음 | J2 차이 목록을 사용자가 먼저 확인 · J3 · J4 마다 단계별 계정 확인 |
| R-J2 | 역할을 보는 곳을 빠뜨림 | J6 전에 enum 을 지우면 빌드 · 마이그레이션이 깨져 드러남 — 남은 사용처 0 확인 뒤 삭제 |
| R-J3 | 한 사람에게 키 하나가 필요해 어드민으로 올리면 권한이 너무 넓어짐 | 받아들임(J-D10) — 고객 요청이 쌓이면 그때 단계 표 자체를 다시 본다(사람별 예외는 만들지 않음) |
| R-J4 | 역할 바뀌면 개인 부여 해제(`apply_membership_change`) 규칙 | 개인 부여가 없어지므로 J6 에서 이 부분을 지운다 |
| R-J6 | J2 뒤 새로 생긴 멤버십 · 역할 변경에서 tier 가 비거나 규칙과 어긋남 | 트리거가 모든 쓰기에서 채움(만드는 길이 tier 를 빠뜨려도) · apply-check `tier_null_active` · `tier_off_rule`(예외 계정 수와 같아야 함) |
| R-J7 | J2 가 개인 부여 · 막기를 남겨 두어 J3 전까지 「단계」와 「지금 권한」이 다르다 | J3 에서 판정이 단계로 바뀌어 해소(개인 부여 · 막기는 판정에서 빠짐 · 보관 표 복사 · 원래 표 정리는 J6) |
| R-J8 | Haru 예외 스크립트를 다른 회사 · 다른 데이터에서 돌림 | 회사 id 앞자리 정확히 1개 · 대상 3줄 · 활성 · 역할 조건이 아니면 예외로 멈춤(바뀐 것 없음) — 운영 전용, 앱 · 마이그레이션에서 부르지 않음 |
| R-J9 | 같은 문장이 역할과 tier 를 함께 바꾸는데 tier 가 옛 값과 같으면 트리거가 「tier 안 바꿈」으로 보고 새 역할 규칙을 넣는다(알려진 한계) | **J3 에서 해소** — 트리거가 tier 가 null 일 때만 규칙을 넣는다(역할 변경이 단계를 바꾸지 않음) |
| R-J10 | 정지 · 탈퇴(suspended · removed)였다가 다시 활성이 된 사람은 역할이 그대로면 **예전 tier 를 그대로 가진다**(예: Haru 예외 어드민은 어드민으로 돌아옴) | **결정(2026-12-10): 그대로 둔다** — `apply_membership_change` 가 단계를 돌려주고 활동 로그에 남긴다(J3) |
| R-J11 | J3 로 남은 개인 막기가 더는 막지 않는다 · 개인 부여로 넓었던 사람이 키를 잃는다 | dry-run 차이 목록을 사용자가 확인 · md5 가 같을 때만 실제 실행 · 필요한 사람은 어드민 단계로(고객 1번 현장 관리자 스크립트) |
| R-J12 | 운영자 지원 보기에 `suggestion.manage_any` 가 새로 들어감(어드민 단계 = 모든 키) | **해소(J3 리뷰 1차)** — `SUPPORT_MODE_DENIED_CAPABILITIES` 에 넣음 |
| R-J13 | J-D3 임시 문에서 단계를 모르는(null) 대상은 「단계」 잠금 — J3 뒤 not null 이라 생기지 않지만 앱이 먼저 배포된 사이엔 어드민만 바꿈 | 의도(닫힌 쪽으로 실패) |
| R-J14 | 청소 직원 목록은 이제 어드민 · 매니저 단계도 들어가지만 「미신청」 거르기는 아직 역할(아르바이트) 기준 | J3c 에서 고용 형태 · 단계로 바꾼다(그 전엔 미신청 목록에 정직원이 안 나옴 — 지금과 같음) |
| R-J15 | 운영자 · 단계 null 판정이 앱과 DB 에서 조금 다르다(앱은 단계 null 이면 키 없음, DB 는 운영자 + 활성 멤버면 모든 키) | 닫힌 쪽(앱이 더 좁음). J3 뒤 `tier not null` 이라 단계 null 은 생기지 않는다 |
| R-J16 | 초대 코드와 `setMemberRole` 의 운영자 처리 차이(J-D3 임시 문) | 닫힌 쪽으로 실패 — J5 에서 단계 고르기 화면과 함께 한 판정으로 |
| R-J17 | 운영 순서상 앱 배포와 J3a 실행 사이 몇 분은 앱(단계) · DB(역할 + 개인 부여) 판정이 다르다 | 몇 분 · 화면이 열리거나 닫히는 정도(DB 쓰기는 DB 판정). Haru 현장 관리자 스크립트를 **앱 배포 전에** 돌려 그 2명이 그 사이 급여 화면을 잃지 않게 했다(07 순서) |
| R-J19 | 새 `member_can_receive` 는 `has_tier_capability` 의 「자기 자신만」 검사(`auth.uid()` 가 null 이거나 본인)를 물려받는다 — 로그인 사용자로 부르면 받는 사람이 부른 사람 하나로 줄어든다 | 실행 권한 service_role 만 그대로 유지 · 서비스 키로만 부른다(`notify_staff` · `can_take_call` 모두 service role) — 권한을 넓히지 않는다 |
| R-J20 | 정책 삭제로 숙소 · 방을 개인 부여로 직접 쓰던 사람이 그 길을 잃는다 | 07 「0-J J3」 실제 실행 전 확인 쿼리(살아 있는 `property_room_manage` 부여 수만) — 0 이 아니면 사용자 확인 |
| R-J18 | J5 에서 단계를 직접 바꾸는 화면이 생기면 「읽은 뒤 다른 사람이 단계를 바꿈」 을 막을 값이 필요 | J5 에서 `apply_membership_change` 에 `p_expected_tier` 를 더한다(지금은 `p_expected_role` 만) |
| R-J5 | **(기존 문제 · 보안 남은 작업 후보 · 2026-12-10 확인: 운영은 이미 anon EXECUTE 없음 — 로컬 · 마이그레이션 기록에만 남음)** `has_capability` 에 anon EXECUTE 가 있고 anon 은 `auth.uid()` 가 null 이라 「자기 자신만」 검사를 건너뛴다 — 회사 · 사람 uuid 를 알면 로그인 없이 그 사람의 멤버십 · 권한 여부를 물어볼 수 있다(J1 이 만든 것 아님 · J1 은 바꾸지 않음) | J6 에서 anon EXECUTE 회수 후보 — 회수 전 anon 으로 부르는 정책 · 함수가 없는지 확인. 새 `has_tier_capability` 는 처음부터 anon · public 실행 없음 |
