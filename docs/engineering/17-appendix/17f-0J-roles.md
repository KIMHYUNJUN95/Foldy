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

## 4. Haru(고객 1번) 옮기기 — 단계로만 (J-D10, 2026-12-10)

**예전 「권한이 하나도 바뀌지 않게」(J-D5)는 무효.** Haru 도 새 회사와 똑같이 단계 하나로 옮기고, 지금 있는 개인 부여 · 막기는 모두 지운다.

| 지금 역할 | 단계 | 고용 형태 |
| --- | --- | --- |
| owner · senior_managing_director · **office_admin** | 어드민 | 그대로(employment_type_history) |
| cs_staff · field_manager | 매니저 | 그대로 |
| staff · part_time_staff | 스태프 | 그대로(아르바이트 = hourly) |
| (운영자 계정) | 어드민 + 「개발자」 표시(J-D7) | 그대로 |

- 오피스는 지금 개인 부여로 사실상 모든 키를 가지고 있어 어드민이 실제 모습과 맞다(운영 조회 2026-12-10).
- **권한이 바뀌는 사람이 생긴다** — J2 는 사람마다 「전 → 후」 키 차이 목록을 먼저 뽑아 사용자에게 보여 주고, 확인 뒤 적용한다(guard 는 「키 집합 같음」 대신 「차이 목록 = 사용자가 확인한 목록」).
  - 현장 관리자: 매출 · 가동률 · 급여 보기 · 직원 서류(일부) · 자동화(일부)가 사라진다 — 계속 필요한 사람은 어드민으로 올린다(사용자 판단).
  - CS: 사라지는 키 없음(개인 부여였던 운영 캘린더 · 방 링크 · 청소 맞바꾸기가 매니저 기본에 들어감).
  - 스태프 · 아르바이트 중 개인 부여로 많은 키를 받은 계정은 스태프 기본으로 줄어든다 — 목록에서 확인.
- 「오피스」「CS」 같은 이름은 Haru 데이터에도 남지 않는다.
- 새 회사는 처음부터 3단계만 쓴다(시작용 묶음 없음).

## 5. 조각 (확장 → 바꾸기 → 정리)

| 조각 | 내용 | 모델 | 운영 위험 |
| --- | --- | --- | --- |
| **J1 DB 확장** | `tier` 칸 · `capability_tiers`(§3-1 표) · `work_conditions.manage` 키 · `has_capability` 새 판정(단계만 — 어드민 · 매니저 · 스태프별 결과 테스트) · `attendance_payroll_admin` · `leave_approver_role` 쓰는 곳 조사 | Opus | 없음(덧붙이기만) |
| **J2 Haru 옮기기 SQL** | 사람마다 「전 → 후」 키 차이 목록(읽기 전용) → 사용자 확인 → 멤버마다 tier 넣기 · 개인 부여 · 막기 모두 지우기 | Opus | 사용자 대시보드 |
| **J3 앱 판정** | 세션 · `isOrgTopAdmin` → 단계 · `isHourlyRole` → 고용 형태 · 청소 시작 시각 → 근무 조건(§3-5) · 순서 규칙(마지막 어드민 · 보호 대상 · 줄 수 있는 단계) · 초대 코드 | Opus | Haru 확인 |
| **J4 RLS 30개** | 역할 직접 보기 → 권한 키(필요하면 새 키) · 공지 대상 | Opus | Haru 확인 |
| **J5 화면(시안 먼저)** | 사람 화면: 단계 · 고용 형태 · 팀 고르기 · 사람별 「권한」 화면 없애기 · 단계별 권한 보기(읽기 전용, 「매니저는 이것을 할 수 있어요」) · 공지 대상 고르기 (PC + 모바일 3폭) | Sonnet · Opus 리드 | 새 캔버스 시안 → 컨펌 |
| **J6 정리** | `organization_role` enum · `capability_roles` · `has_org_role` · `membership_permission_overrides` · `permission.manage` 키 · `attendance_payroll_admin` · `leave_approver_role` · 역할 i18n 키 삭제 | Opus | 마지막 |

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
