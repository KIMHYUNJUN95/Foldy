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
  **고침(2026-12-11 J4 조사, 로컬 살아 있는 정의):** 위 30개는 2026-12-09 조사 때 마이그레이션 글을 센 값이다. 그 사이(0-G G2 · J1~J3e) 대부분이
  권한 키로 바뀌어 **J4 직전 살아 있는 정책 중 역할을 직접 보는 것은 9개(공지 6 · request-images 2 · `organizations` 수정 1)** — J4 가 0개로 만듦(§5 「J4 결과」).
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
| J-D7 | **개발자 계정은 어디서나 「개발자」로만 보인다**(직원 목록 · 프로필 · 계정 메뉴 · 활동 로그). 표시는 `platform_admins`(활성)에서 — 회사 데이터 역할이 아니다. 안쪽 단계는 어드민(G-D1 모든 키), 단 「맨 위 한 명」(J-D1) · 마지막 어드민 보호 계산에서 뺀다. 고객 회사 비상 접근 기록은 「Foldy 운영팀」 그대로. **구현 끝 2026-12-14**(작업 트리 service-pause · 커밋 전): 직원 목록 단계 칸 · PC/모바일 상세 머리 · 요약 · 단계 줄(바꾸기 못 하는 사람) · 계정 메뉴 · 프로필(`displayRoleOf`) · 회사 바꾸기 줄(`displaySwitchableOrganizations`) · 활동 로그 행위자(이 회사 멤버십 줄이 없어도 운영자면 「개발자」) · **모바일 직원 연락처(역할 글자 · 태그 글자) · 게시판 글쓴이 · @언급 후보 · 버그 신고 신고자 · 제안함 받는 사람(`getShareableUsers` `isDeveloper`)**(2026-12-14 독립 검사 반영). 정렬 · 묶음 · 거르기는 멤버십 역할 그대로. 표시는 **지금 기준**(여는 때의 운영자 여부 — 기록 당시 값이 아니다). **근태 · 연차 · 급여 · 청소 배정 · 할 일 공유까지 넓힘(2026-12-14 사용자 지시 「근태 · 연차 · 급여 · 청소 배정도 개발자로 전부 다」 · 커밋 전)**: 관리자 출근 현황 · 모바일 출근 현황(`attendance-roster` 서버 글자) · 수정 요청 큐 · 급여 · 시급 표 · 직원 상세 · 연차 결재 큐 · 신청 모달 · 잔여 · 서류 · 대장 · 연차 엑셀/PDF 역할 칸 · 청소 배정 하루 판 · 배정 설정 · 사람 근무표 · 할 일 공유 고르기(PC · 모바일, 예전엔 역할 코드 `u.role` 을 그대로 찍던 버그도 함께 고침 — 서버가 만든 `roleLabel`). 관리자 출근 현황 역할 칸이 이미 번역된 글자를 사전에 다시 넣어 늘 「—」로 보이던 버그도 고침(`roleCode` 로). 목록 로더마다 `readActiveOperatorIds` 한 번 — 화면엔 `isDeveloper` 만. **시급 · 고용 형태 판정 · 급여 계산 · 결재자 판정 · 「미신청」 판정은 그대로**(글자만). 그대로 둔 곳: `member-history`(기록 값) · 제안함 댓글 역할(글쓴이 · 받는 사람 · 참조 — 사람 단계가 아님) · 공지 대상(대상 단계) · 청소 배정 비교표(역할 칸 없음) · 모바일 청소 판(역할 글자 없음). 단계 거르기 · 단계 바꾸기 고르기 · 권한 보기 · 공지 대상은 멤버십 단계 그대로(표시만). 판정 `readActiveOperatorIds`(service role · user_id 목록) — 못 읽으면 단계 이름 |
| J-D9 | **첫 일 = 3단계 기본 권한 표 확정**(`capability_tiers` 의 내용). 권한 키 × 어드민 · 매니저 · 스태프 추천안(지금 7역할 기본값 바탕) → 사용자 칸마다 확정 → 그 뒤 J1. 발주 처리자 · 공지 작성 같이 |
| J-D8 | 「관리자 웹」 → **대시보드**(PC) · **앱**(휴대폰). 권한 이름 · 설명 문구도 바꾼다(`admin_web.access` 키 이름은 그대로) |
| **J-D10** | **(2026-12-10) 권한은 단계 하나로만.** 사용자: 「매니저면 매니저권한 어드민이면 어드민, 스태프면 스태프 … 매니저 안에서도 기능이나 권한이 나뉘게되면 회사별로 문제가 많이생겨」. **권한 묶음(§3-2) · 개인 부여 · 막기를 모두 없앤다** — 같은 단계면 어느 회사 누구든 권한이 같다. 직원마다 붙던 「근태 · 급여 담당」 표시 · 「연차 승인자」 설정도 단계로 대신한다. 단계 기본 표는 §3-1 확정본(J-D9 끝). J-D5 의 「개인 부여로 옮긴다」 · J-D2 시작용 묶음은 무효 |
| **J-D11** | **(2026-12-10) 대표 역할 없음 · 맨 위 = 어드민 단계 · 마지막 어드민 보호는 단계 기준.** 사용자: 「어드민이 최고 단계, 대표라는 역할은 이제 없다」. 예전 「대표만」 판정은 모두 어드민 단계로, 마지막 어드민 = 그 회사 활성 · 운영자 아닌 어드민 단계 멤버(J3c, §5 「J3c 결과」) |

### 3-1. 단계 (제품 공통 · 고정) — 권한 표 확정 (J-D9 · J-D10, 사용자 2026-12-10)

| 단계 | 뜻 | 권한 |
| --- | --- | --- |
| **어드민** | 회사 전체 책임 | 모든 키(아래 표 전부) |
| **매니저** | 현장 운영 전부 | 아래 「매니저」 칸 32개(핫픽스 2026-12-11 `ops_calendar.view` 포함) |
| **스태프** | 현장 · 본인 업무 | `cleaning.work` + 본인 것(키 없이 누구나 — 본인 근태 · 연차 · 급여명세 · 요청 쓰기 등) |

같은 단계면 회사 · 사람과 상관없이 권한이 완전히 같다. 사람마다 더 주거나 막는 방법은 없다(J-D10). 더 필요하면 단계를 올린다.

| 영역 | 매니저도 (어드민 · 매니저) | 어드민만 |
| --- | --- | --- |
| 화면 | `admin_web.access`(대시보드) · `can_generate_report` · `bug.review`(버그 신고 검토) | `activity_log.view` · `ops_admin.access`(매출 · 가동률) |
| 청소 · 리넨 | `cleaning.work` · `cleaning.read_all` · `cleaning.assign` · `cleaning.assign_swap` · `cleaning.force_complete` · `linen.manage` | — |
| 예약 · 방 | `ops_calendar.view`(판매 캘린더 보기 — 핫픽스 2026-12-11) · `ops_calendar.write`(예약 캘린더 수정) · `room_links.access` · `property_info.edit` | `property_room_manage` |
| 요청 · 처리 | `maintenance_status_change` · `lost_found.handle` · `order_processor`(발주 처리) · `request.delete_any` | `task.manage_any` |
| 공지 · 게시판 | `announcement.create` · `announcement.manage` · `board.manage` · `board.moderate` | `board.edit_any` · `suggestion.manage_any` |
| 손님 | `complaint.write` · `complaint.comment` · `complaint.manage` · `guest_messages.view` · `guest_messages.reply` · `checkin.view` · `checkin.call` | `complaint.edit_any` · `guest_messages.manage` · `checkin.documents` · `checkin.manage` |
| 사람 | `user.manage`(**스태프만** — J-D3) · `job_application.read` · `job_application.triage` | `job_application.delete` · `staff_documents.view`(재류카드) |
| 근태 · 급여 | `work_conditions.manage`(새 키, §3-5) | `attendance.manage` · `attendance.settings` · `attendance.correction_takeover` · `leave.approve` · `payroll.view` · `payroll.manage` · `payroll.approve` · `wages.manage` · `transport.manage` |
| 회사 설정 | — | `automation.manage` · `integrations.read` · `integrations.manage` |
| (없앰) | — | `permission.manage` — 개인 부여가 없어 쓸 데가 없다 → J6 에서 키 삭제(J6c 2단계에서 앱 키 목록에서 뺌 · DB 줄은 3단계) |

- 매니저 32개(핫픽스 2026-12-11 `ops_calendar.view` 더해 31 → 32 — J3 뒤 매니저 단계가 판매 캘린더를 못 보던 것을 되돌림, 매출 · 가동률 · 자동화는 그대로 어드민만) = 지금 운영 7역할 기본값에서 「매일 하는 현장 운영」 전부. 돈(급여 · 근태 고치기 · 연차) · 민감 개인정보(재류카드 · 체크인 서류) · 회사 설정 · 매출은 어드민.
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
  모두 이것으로 바꾼다(앱은 J3d 끝 — §5 「J3d 결과」, 연차 기준 SQL 함수는 앱이 안 불러 J6). 화면 이름: 정직원 / 正社員 / Full-time · 아르바이트 / アルバイト / Part-time.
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
- **J3e 에서 만듦(2026-12-10, §5 「J3e 결과」 · 사용자 방향 2026-12-10)**: 표 `work_conditions`(회사 × 지점 null 허용 × `team_kind` → `first_start_time`) +
  사람마다 **소속 지점**(`memberships.home_site_id`). 어드민 · 매니저가 회사 기본 · 지점마다 현장 · 사무 처음 출근 시각을 **직접** 넣는다 — **미리 채우기(백필) 없음**.
  읽는 순서: 사람별 값 → 소속 지점 × 팀 종류 → 회사 기본 × 팀 종류 → 09:00(팀이 없으면 09:00). 정하는 곳: 대시보드 청소 배정 설정 › 사람별 탭 위 「근무 조건」 표 ·
  사람별 줄 「소속 지점」(둘 다 `work_conditions.manage`).
- **이른 출근 막기는 2026-12-17 구현됨** — 근태가 근무 조건 표를 읽는다. 기준 문서는 `docs/product/24-attendance-workflow.md` 「이른 출근 막기」. 아래 줄은 당시 기획 기록.
- **다음 기획(이번 범위 밖, 사용자 2026-12-10)**: 정한 처음 출근 시각보다 이른 출근 막기 — 시각 1분 전부터만 출근 버튼(근태). 근무 조건 표를 근태가 읽게 하는 일이라
  근태 · 급여 영향(지각 · 조기 출근 판정)과 같이 기획한다. `docs/planning/19-open-tasks.md` 「다음 기획」.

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
| **J4 RLS (살아 있는 것 9개 — §2 고침)** | 역할 직접 보기 → 권한 키 · 역할 없는 함수 · 공지 대상(단계 · 고용 형태 · 팀). **결과: 9 → 0(2026-12-11, 아래 「J4 결과」)** | Opus | Haru 확인 |
| **J5 화면(시안 먼저)** | 사람 화면: 단계 · 고용 형태 · 팀 고르기 · 사람별 「권한」 화면 없애기 · 단계별 권한 보기(읽기 전용, 「매니저는 이것을 할 수 있어요」) · 공지 대상 고르기 (PC + 모바일 3폭) | Sonnet · Opus 리드 | 새 캔버스 시안 → 컨펌 |
| **J6a · J6b (이번 묶음)** | **J6a = 앱 정리(DB 변경 없음, 2026-12-14 구현)**: 안 쓰는 역할 i18n 키 98개 · 옛 개인 부여 키 삭제 · 옛 폼 액션 `createAnnouncement` · `updateAnnouncementStatus` · `announcementPickerRecipientCounts` · `announcementPickerTargets` 삭제 · `grantPermissionOverrideAction` · `revokePermissionOverrideAction` 삭제 · `selectableInviteRoles` · `INVITE_DEFAULT_ROLES` 삭제 · 공지 수정에 `expectedUpdatedAt` 없으면 `invalid_announcement` 로 거절 · 영어 「1 uses」 고침(모바일 초대 줄만) · 초대 목록 책임자 이름 잘림 · 모바일 사람 목록 단계 문구 · 대시보드 「모바일 보기」 버튼 · 미리보기 · 모바일로 가는 링크 삭제 · 앱의 TS 판정 3개를 「표시 전용 — 실제 허용/거절은 DB」로 표시 + TS↔SQL 표 시험 1개(`j6-ts-sql-parity-table.test.ts`). **J6b = DB 쪽 작은 정리(2026-12-14 구현 · 로컬만 적용, `202612220104_j6b_cleanup.sql`)**: 고용 형태 바꾸기 RPC 에 합류와 같은 advisory lock · 잠금 아래 열린 줄 다시 보기(`stale`) · 한 사람 열린 줄 하나 인덱스 · `has_capability` anon 실행 회수 · `organizations` authenticated UPDATE 회수 · 초대코드 겹침 문구 하나 · j2 role-sim 낡은 기대값 2건(아래 「J6b 결과」). | Sonnet · Opus | 이번 |
| **J6c (다음 단계 — a · b 가 운영에 들어간 뒤)** | `organization_role` enum · `capability_roles` · `has_org_role` · `membership_permission_overrides` · `permission.manage` 키(DB) · `attendance_payroll_admin` · `leave_approver_role` · `target_roles` · `approved_role` · 옛 함수 · 옛 역할 표 삭제 · 급여 기본값 맞추기(이력 줄만 → 결정 6 기본값 함수) · 교육 담당 데이터 옮기기(`cleaning_staff_profiles.trainer`) · staff(리더) 정리(기존 리더는 매니저 단계). 순서: 쓰는 곳 0 증명 → 앱 → 삭제. **사용자 확인 필요.** 실제 순서 · 결정은 [17g](17g-J6c-role-removal.md)(2026-12-17 확정 — 급여 기본값 맞추기는 하지 않음) · 1단계 DB 준비 운영 반영 끝(`dff0cf26`, 2026-12-18) · 2단계 앱 구현 중(커밋 전 — 업무 데이터 묶음: 사람 이름표 `member-descriptor` · 고용 형태 이력 없음 = 정직원 · 교육 담당 값만 · 공지 `target_roles` 안 씀). | Opus | 마지막 |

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
- **결정 6: 고용 형태 기본값은 이 문서에만 적는다** — `employment_type_history` 에 줄이 없는 사람은 역할 아르바이트(`part_time_staff`) → 시급(hourly), 그 밖 → 시급 아님. **(0-J J6c 에서 바뀜 — 17g §2 #2: 이력 줄이 없으면 누구든 월급(salaried), 역할로 짐작하지 않는다. DB 는 1단계 `202701180201`, 앱은 2단계에서 `defaultEmploymentTypeForRole` 을 지우고 `resolveEmployment*` 가 이력 없으면 `salaried`(2026-12-18, 커밋 전). 이력 없던 아르바이트는 `202701180101` 이 시급 줄을 먼저 넣는다.)** `isHourlyRole` 를 고용 형태로 바꾼 J3d 에서 `defaultEmploymentTypeForRole`(`src/lib/employment-type.ts`) 한 곳에 썼다.
  - **급여 계산은 이력 줄만 본다. 줄이 없으면 단가 없음(unpriced). 기본값 함수와 맞추는 일은 J6.** (휴가 · 비교표는 기본값 함수로 「시급 아님」이 되는데 급여는 같은 사람을 단가 없음으로 본다 — 지금은 의도적으로 다르다.)
- 앱: 세션 · `computeCapabilities` = 단계 키(운영자 = 모든 키 · 지원 보기 = 어드민 − 지원 금지 키) · `.in("role")` → `.in("tier")`(청소 직원 목록 · 알림 대상 · 급여 일괄 등 — 이제 어드민 · 매니저 단계도 청소 목록에 나옴) ·
  모바일 청소 들어가기 = `cleaning.work` · 사람별 권한 화면 읽기 전용(안내 하나 ko · ja · en · 부여 · 회수 `forbidden`) · 숙소 설정 안내에 단계 이름.
- **J-D3 임시 문(J5 화면 전)**: 대상 잠금 = 대표 · 전무 「맨 위」 / 어드민 · 매니저 단계 또는 단계 모름 「단계」(어드민 단계만) / 스태프 단계 없음(매니저도). 매니저가 줄 수 있는 역할 = 스태프 · 아르바이트. 초대 코드도 같은 문.
  J-D1 「맨 위 한 명」은 J5 까지 대표 역할 그대로. 초대 때 단계 고르기는 J5. **→ J3c 에서 바뀜: 대표 역할 없음, 「맨 위」 잠금 없이 어드민 단계가 맨 위(J-D11).**
- **게시판 글 고정 = `board.manage` 키**(`canPinBoardPosts(session.capabilities)` — 글쓰기 · 글 수정 · 고정 · 고정 해제 · 화면 표시 한 판정, 예전엔 대표 · 전무 · 사무 관리자 역할). §3-1 「공지 · 게시판」 = 어드민 · 매니저 단계. 지킴이 `board-bug-write-guards.test.ts` · `platform-developer-exception.test.ts`.
- **지원 보기 금지 키에 `suggestion.manage_any` 추가**(R-J12 해소) — 지킴이 `support-mode.test.ts`.
- 정책 본문 · 공지 대상은 J4. 역할은 J6 까지 표시용 이름. `has_permission_override` 를 부르는 정책은 J3 에서 0개(지킴이: 마이그레이션 전체를 순서대로 따라가 남은 정책을 세는 테스트). 남는 것(J6 에서 정리, 접근을 열지 않음):
  함수 `has_permission_override` 자체(부르는 정책 · 앱 없음) · `delete_membership_atomic` 의 개인 부여 회수(지우기 정리용 쓰기 — 그래서 원래 표와 보관 표가 시간이 지나며 달라질 수 있다, J6 은 보관 표를 기준으로 이 차이를 감안).
- **셀프 체크인 받는 사람은 DB 한 곳**(`notify_staff` → `member_can_receive`) — 앱 `memberIdsWithCapability` 는 근태 · 직원 서류 알림 전용이고 G2(e112f114)부터 운영자를 넣는 게 의도라 바꾸지 않았다. 지킴이: 체크인 코드가 `memberIdsWithCapability` 를 쓰지 않음 · 부르는 곳 목록 고정 · `member_can_receive` 운영자 빼기(`j3-tier-capability-switch.test.ts`).
- 확인: `scripts/dev/0j-j3-apply-check.sql`(dry-run 차이 · md5 · 뒤 0) · `0j-j3-role-sim.sql`(로컬 rollback — 현장 관리자+급여 부여 12→31 · 사무 17→56 · 대표 55→56) · `0j-j3-haru-field-managers.sql`(운영 전용, **앱 배포 전** · J3a 전 — 바꾸기 전 대상 정확히 2줄 · 바뀐 줄 2줄 · 뒤에 어드민 아닌 줄 0) · `0j-j3-rollback.sql`(되돌리기, 로컬 begin … rollback 으로 확인) ·
  `g2-parity-check.sql`(256칸 어긋남 0) · 지킴이 `src/lib/__tests__/j3-tier-capability-switch.test.ts`. 로컬 dry-run 차이: 사무 관리자 `attendance.correction_takeover` 얻음 · 대표 `suggestion.manage_any` 얻음 · 로컬 시험 계정 하나 개인 부여 53개 잃음(승인 범위).
- 운영 순서 · 되돌리기: `docs/engineering/07-environment-setup.md` 「0-J J3」.

**J3c 결과(2026-12-10 구현 · 커밋 `dfbdda16` · 운영 반영 끝)** — 역할 이름 비교를 키 · 단계로. **고침(사용자 2026-12-10): 「대표라는 역할은 이제 없다 — 맨 위 = 어드민 단계」.**
마이그레이션 `202612150101_j3c_last_owner_excludes_operators.sql`(파일 이름은 처음 설계 그대로, 본문은 아래 단계 기준):

- **순서 = 단계 하나**(`actorRankInOrg` → 어드민 | 매니저 | 스태프 | null, `src/lib/user-management-gate.ts`). 그 회사 활성 멤버인 운영자 = 어드민, 멤버십이 없으면
  (지원 보기 세션 포함) null. 역할 이름(owner · 전무 …)은 보지 않는다. 서버는 멤버십 · `platform_admins` 를 다시 읽는다(`readActorRankInOrg`).
  - 줄 수 있는 역할 `rolesAssignableBy(rank)` = 어드민은 전부 · 매니저는 기본 단계가 스태프인 역할 · 스태프 · 없음은 `[]`.
  - 바꿀 수 있는 대상 `targetLock` · `canChangeTarget` = 어드민 · 매니저 단계(또는 단계 모름) 대상은 **어드민 단계만** 바꾼다(어드민이 다른 어드민도 바꿈).
    역할 바꾸기(`canAssignRole`) · 보호 대상(`guardProtectedTarget`) · 사용자 패널 · 초대 코드(R-J16 해소)가 모두 이 판정 하나. 결과표 시험 `j3c-tier-order.test.ts`.
  - 예전 「대표만」 판정은 모두 `isOrgAdminTier`(그 회사 어드민 단계 · 지원 보기는 늘 false)로: 권한 표 보기 · 다른 회사 멤버 잠금 풀기 · 급여 설정 결재자 바꾸기 ·
    급여 결재 요청자 예외 · 본인 계좌 확정 · 활동 로그 IP 보기 · 로그 이름 가리기 · 회원 탈퇴의 마지막 어드민 확인. `isOrgTopAdmin` · `officeAdminAssignableRoles` 는 지움.
  - ★ **급여 본인 예외는 어드민 단계에 유지(사용자 결정 2026-12-10).** 어드민 단계는 급여 결재 요청자 예외 · 결재자 바꾸기 · 본인 계좌 확정을 혼자 한다(같은 단계면 권한 같음, §3-1) — 두 사람 확인은 어드민 아닌 단계에만, 운영자는 예외 없음(`isOrgAdminTier`). 연차는 승인 도장 서류라 다르게(2명 이상 = 다른 어드민 승인, 혼자 = 본인 승인). 코드 리뷰 MEDIUM 3 「두 사람 확인 사라짐」은 이 결정으로 의도된 동작.
  - **운영자 멤버에게 닫히는 것(J3c부터, 의도된 동작):** 「다른 회사에도 속한 사람 잠금 풀기」(`actions/users.ts:262`) · 「권한 표 보기」(`user-management-data.ts:199`). 사용자 결정(운영자는 회사 밖 사람이라 어드민 전용 권한 없음)에 따른 것이며, 지원이 필요하면 G3 지원 보기나 고객 어드민을 통한다.
  - ★ **순서 ≠ 권한, 운영자는 어드민 전용 권한 없음**(수정 1차 2026-12-10). `actorRankInOrg` 은 사람 관리 「순서」라 그 회사 멤버인 운영자를 어드민으로 보지만,
    어드민 전용 권한(위 목록 전부)은 `isOrgAdminTier = 단계 admin && !platformOperator` — 운영자는 어드민 단계 멤버십이어도 못 쓴다. DB 도 같은 기준:
    `is_organization_owner` · `redact_activity_log_subject` 실행자 검사 · 마지막 어드민 트리거가 모두 활성 `platform_admins` 를 뺀다(apply-check
    `approver_excludes_operators` · `redact_excludes_operators` · `last_admin_excludes_operators`). 로그 가리기 액션은 세션 표시가 없어도 DB 에서 운영자면 막는다.
- **마지막 어드민 보호 = 단계 기준** — 그 회사에 **활성 · 운영자 아닌 어드민 단계 멤버가 0** 이 되는 변경(단계 내림 · 정지 · 제외 · 삭제 · 다른 회사로 옮김)을 막는다(오류 이름 `last_owner` 그대로).
  - DB: `enforce_last_active_owner()` 본문을 단계로(`search_path = ''`), 트리거 열에 `tier` 더함(`after update of role, status, tier, organization_id or delete` —
    `role` 은 남김: 역할 바꾸기는 `memberships_fill_tier` 가 tier 를 채우므로 SET 목록에 role 만 있을 수 있다). 역할 owner 라도 단계가 매니저면 세지 않는다.
  - 앱: 순수 함수 `removesLastOwner({ target: { tier, status, platformOperator }, change, activeNonOperatorAdminCount })` 하나를 역할 바꾸기 · 상태 · 빼기(`guardLastOwner`) ·
    패널 · 탈퇴(`isLastActiveOwnerSomewhere`)가 같이 쓴다(읽기 실패면 막음).
  - 같은 마이그레이션이 비상 접근 승인자 `is_organization_owner` · 로그 가리기 `redact_activity_log_subject` 의 실행자 검사도 `m.tier = 'admin'` + **활성 운영자 아님**으로
    바꾼다(앱 `isOrgAdminTier` 와 같은 사람 — 운영자가 자기 비상 접근을 그 회사 어드민 자격으로 승인하지 못하게, G-D2).
  - 시험 `scripts/dev/0j-j3c-last-owner-sim.sql`(로컬 rollback 14칸): 적용 전 d1~d4 ok · e ok · f1~f3 ok · f4 막힘 · g ok → 적용 뒤 **d1~d4 막힘**(운영자 어드민만 남는 경우) ·
    e ok · f1 · f2 ok · **f3 막힘**(운영자 어드민뿐인 회사) · f4 막힘 · g1 ok(역할만 바꿈) · **g2 막힘**(owner 역할 · 매니저 단계는 세지 않음). 되돌리기 `0j-j3c-rollback.sql` 로 전 상태 다시 확인.
  - **적용 전 확인 필수**: apply-check `orgs_without_real_admin` = 0(실제 어드민이 없는 회사가 있으면 그 회사는 적용 뒤 어떤 어드민 변경도 막힌다 → 먼저 실제 어드민을 세운다).
- **청소 「미신청」 = 신청 안 한 현장 팀 사람**(R-J14 해소 — 팀 종류 방식이라 고용 형태(J3d)는 필요 없음). 정하는 곳은 서버 한 곳
  `isNotApplied`(`src/lib/cleaning-assign/data.ts`) — 팀이 없거나 현장 팀이 아니면 빠진다. 화면(`assign-day-board.tsx`)은 서버 값 `notApplied` 만 본다(수 · 목록이 같음).
  지킴이 `j3c-cleaning-not-applied.test.ts`. 운영 차이는 apply-check `rj14_no_team_active` · `rj14_not_applied_pool`(회사별 예전 · 새 · 예전만 · 새만).
- **휴가계 「承認」 도장 = 실제 승인자 본인 글자**(`approved_by` 사람 이름 첫 글자, 本人 칸과 같은 함수 `leaveStampChar` — `src/lib/leave-document-stamp.ts`).
  이름이 없으면(계정 삭제 등) 빈칸 대신 일반 도장 글자 「印」. 예전엔 승인자 역할이 전무일 때만 한 사람의 글자를 찍었다(`LEAVE_STAMP_ROLE` · 글자 하드코딩 — 지움).
  ★ `annual_leave_requests.approved_role` 열은 **남기고 앞으로는 null 만 쓴다**(읽는 곳 없음 · 열 지우기는 파괴 마이그레이션이라 J6 정리 때). DB 변경 없음.
  지난 서류도 다시 그릴 때 새 규칙(승인자 글자)으로 나온다 — 회사별 수 apply-check `leave_docs_per_org`(서류 · 승인자 없음 · 도장이 바뀌는 수). 시험 `leave-documents-stamp.test.ts`.
- 지운 죽은 코드: `canDelegateOwnerOnlyKeys` · `actorCanDelegateOwnerOnlyKeysInOrg` · `actorIsAdminTierInOrg` · `isOrgTopAdmin` · `officeAdminAssignableRoles`.
- **역할 이름 비교 고정 목록**(지킴이 `j3c-role-literal-guard.test.ts` — 파일별 **정확한** 개수, owner 역할로 「맨 위」를 보는 곳 0). 남긴 곳과 이유:

  | 남긴 곳 | 이유 | 언제 |
  | --- | --- | --- |
  | 청소 배정 역할 이름표 · 직원 목록 짧은 이름표 · 모바일 멤버 상세 역할 고르기 | 표시만(권한 아님) | J6 이름 정리 |
  | ★ 교육 담당 기본값(현장 관리자) — `isHourlyRole` 은 J3d 에서 지움(고용 형태로) · 청소 처음 출근 시각(`LATE_START_ROLES`)은 **J3e 에서 지움**(근무 조건으로) | 깨끗한 짝 없음(§5 「J3d 결과」) | J6 |
  | 결정 6 기본값(`defaultEmploymentTypeForRole` — 이력 줄 없을 때 아르바이트 → 시급) → **J6c: 이력 없으면 월급(17g §2 #2)** | 기본값 한 곳 | J6(역할이 사라질 때) |
  | ~~공지 대상 역할(`target_roles` · 알림 만들기 · 공지 사진 읽기 — 세 곳에 「읽기 권한 — J4」 주석) · 관리자 공지 대상 값 검사 · 작성기 칩~~ → **J4 에서 판정은 단계 · 고용 형태 · 팀으로**. 남은 것: 옛 역할 → 새 대상 옮김 규칙(`announcement-target.ts`, SQL 짝) · 작성기 역할 칩(모양 그대로) | 대상 모델 · 작성 창 | J5 · J6 |
  | ~~DB: `organizations` 수정 정책 owner 역할 전용(202612090108)~~ → **J4 에서 지움**. ~~발주 처리 트리거의 `has_org_role`~~ → 잘못 적은 줄(2026-12-11 확인): `enforce_order_request_processing` · `enforce_order_request_insert` 는 이미 `has_capability` 만 본다 | 역할 직접 보는 RLS · 트리거 | 끝 |
  | 역할 묶음 표(현장 모드 · 현장 업무 역할 · `DENY_IMMUNE_ROLES`) · `hasAnyRole`(정의만, 부르는 곳 0) — `hourlyRoles` 는 J3d 에서 지움 | 근무 유형 · 옛 역할 표 | J6 |
  | 옛 역할 표(`roleHasCapability` · 전무 owner 키 상속 · `DENY_IMMUNE_ROLES`) | 판정에 안 쓰임 | J6 |
  | 도착 화면(`defaultsToAdminSurface` — J6c 2단계에서 `defaultModeForMembership` 로: 단계 표에 `admin_web.access` 가 있을 때만 대시보드 후보, 사무 팀 또는 팀 없는 어드민 → 대시보드, 2026-12-18 바로잡음, 17g §2) · 개발용 가짜 세션 · 지원 보기 세션 역할 owner | 화면 고르기 · 개발 · 지원(어드민 전용 읽기는 단계로 보므로 안 열림 — R-J23) | J5 · 그대로 |
  | 프로젝트 · 할 일 owner/member · 제안함 · Beds24 리뷰어 | 조직 역할이 아님 | 해당 없음 |
  | 값 검사(`organizationRoles.includes` · 초대 기본 역할 후보) · 회사 만들 때 첫 멤버 역할 | 입력 검사 · 첫 어드민(기본 단계 어드민) | 그대로 |

  지킴이는 수정 1차부터 `Roles…includes(` · `hasAnyRole(` · 홑따옴표 비교도 센다.
  | `annual_leave_requests.approved_role` 열 | 쓰기는 null · 읽지 않음 | J6 |
- **어드민 혼자인 회사의 연차 본인 승인**(사용자 2026-12-10 추천안 채택 — 같은 마이그레이션 4번). 연차 승인 = `leave.approve`(어드민 단계) 한 번, 자기 승인 금지는 그대로 두고
  「신청자가 `leave.approve` 를 갖고 그 회사에 신청자 말고 `leave.approve` 를 가진 활성 · 운영자 아닌 멤버가 0 명」일 때만 본인 신청을 낼 때 본인 승인으로 끝낸다.
  - DB 함수 `approve_annual_leave_request_sole_admin(org, request, 낸 사람, 사유, 기대 사용일수)` — security definer · `search_path = ''` · service_role 전용. 잠금 순서
    신청 줄 FOR UPDATE → 그 회사 멤버십 줄 FOR SHARE(진행 중인 단계 올림 · 정지 기다림) → 조직 줄 FOR UPDATE(새 멤버십 INSERT 의 FK 확인 기다림) → 센다.
    결과 `ok | not_found | not_requested | not_self | not_approver | not_sole | overlap | stale`. 세기는 단계(`capability_tiers`)로 — 역할 이름을 보지 않는다.
  - ★ **본인이 낸 본인 신청만**(수정 1차): 낸 · 누른 사람(`p_actor_user_id`, 서버가 세션에서)이 신청자와 다르면 `not_self`(앱 오류 `forbidden`) · 대기 그대로.
    앱도 `shouldTrySoleAdminSelfApproval`(낸 사람 = 신청자 · 운영자 아님)일 때만 제출 뒤 시도 — **관리자 대리 신청은 신청자가 혼자인 어드민이어도 대기**로 남는다
    (본인이 직접 승인 단추를 누르면 그때 판정). 활동 로그의 대리 갈래(`admin_proxy`)는 없앴다.
  - ★ **조직 줄 잠금은 FOR UPDATE 그대로**(수정 1차 시험): FOR NO KEY UPDATE 로 바꾸면 새 멤버십 INSERT 의 FK 확인(KEY SHARE)과 겹치지 않아 동시성 insert · commit 이
    `ok`(막기 실패)가 됐다 → 되돌리고 이유를 함수 주석에 남김. 마지막 어드민 트리거는 지울 때만 잠그므로 NO KEY 로 충분(서로 다른 게 맞다).
  - ★ **정지(auth `banned_until`) 계정은 「다른 결재자」 수에서 빼지 않는다**(수정 1차 결정): 기준은 멤버십 상태 하나(마지막 어드민 판정과 같음). 정지는 활성 멤버십이
    하나도 없을 때만 걸리므로 「활성 멤버십 + 정지」는 고칠 상태이고, 세면 `not_sole` = 대기라 닫힌 쪽이다. 규칙은 이 함수 주석 한 곳.
  - ★ **표시 칸 `approval_kind`**(null | `sole_admin_self`, 값 제약). `approved_role` 을 다시 쓰지 않은 이유: 역할 이름 칸(값 제약이 역할 이름)이고 J5 · J6 에서 지울 칸이라
    「어떻게 승인됐나」를 섞지 않는다.
  - 앱: 순수 함수 `src/lib/leave-sole-admin.ts`(`leaveApprovalRoute` · `soleAdminResultToError` — `not_sole` · `not_approver` = `self_approval`). 제출(모바일 · 관리자 대리 신청)
    뒤 `trySoleAdminSelfApproval` — 시급직 · 기준 잔여 · 잔여 초과 등 다른 승인 규칙에 걸리면 대기로 남는다. 승인 단추도 본인 신청이면 이 함수로(예전 길로 가지 않음 —
    함수가 없으면 대기, 닫힌 쪽). 활동 로그 `attendance_leave_self_approve`. 서류 「承認」 칸 = 신청자 도장 + 「本人承認」(ko · ja · en), 머리글 그대로.
  - ★ **이미 대기 중인 신청:** 일괄 바꾸기 없음. 어드민이 혼자가 된 뒤 본인 신청의 「승인」을 누르거나 다시 내면 위 함수가 판정한다.
  - 결과표(로컬 `scripts/dev/0j-j3c-sole-admin-sim.sql`, begin … rollback):

    | 회사 | 신청 | 결과 |
    | --- | --- | --- |
    | 어드민 1명 | 본인 | `ok` → 승인 · `sole_admin_self` |
    | 어드민 1명 | 남(스태프) | 본인 승인 함수 `not_approver` → 보통 승인 `ok` |
    | 어드민 2명 | 본인 | `not_sole`(대기) → 다른 어드민이 보통 승인 `ok` |
    | 어드민 2명 | 남 | `not_approver` → 보통 승인 `ok` |
    | 운영자만 어드민 | 운영자 본인 | `not_approver`(운영자는 신청자로 보지 않음 · 대기) |
    | 운영자만 어드민 | 스태프 | `not_approver` → 운영자 보통 승인 `ok` |
    | 실제 어드민 1 + 운영자 어드민 | 실제 어드민 본인 | `ok`(운영자는 세지 않음) |
    | 같은 회사 · 운영자 꺼짐(실제 어드민 2명이 됨) | 본인 | `not_sole` |
    | 어드민 1명 | 본인 신청을 남이 낸 것(낸 사람 ≠ 신청자) | `not_self`(대기) |

    앱 결과표(시급직 · 기준 잔여 없음 · 잔여 초과면 대기, `not_sole` 은 `self_approval`)는 `annual-leave-approve-hardening.test.ts`.
  - 동시성(로컬 `scripts/dev/0j-j3c-sole-admin-concurrency.sh`, 두 세션): A 가 두 번째 어드민 추가(insert) · 단계 올림(promote)을 잡고 있는 동안 B 의 본인 승인은 약 2초 기다렸다가
    A 커밋 → `not_sole`(대기) · A 되돌림 → `ok`(`sole_admin_self`). 4칸 모두 기대대로, 시험 회사 남김 0.
  - apply-check `leave_approvers_per_org`(회사마다 실제 승인 가능 수:운영자 수) · `leave_sole_approver_orgs` — 여러 어드민 회사는 바뀌지 않는다.
  - 나중 후보(만들지 않음): 회사 설정 「매니저 1차 확인」.
- 운영 순서 · 되돌리기: `docs/engineering/07-environment-setup.md` 「0-J J3c」(apply-check → 마이그레이션 → apply-check, 되돌리기 `scripts/dev/0j-j3c-rollback.sql` — 세 함수 · 트리거 열은 예전으로, 본인 승인 함수는 지움 · `approval_kind` 칸은 기록이라 남김).
- **운영 반영 끝(2026-12-10)**: 코드 `dfbdda16` main · Vercel READY, 마이그레이션 `202612150101` 운영 적용. 적용 뒤 apply-check 통과 — 실제(운영자 아닌) 어드민 없는 회사 0 ·
  예전 4인자 본인 승인 함수 지워짐 · 새 함수 실행 service_role 만 · `approval_kind` 값 제약 있음. R-J14: 한 회사 「미신청」 16 → 13명(빠진 3명 = 팀 없음 · 현장 팀 아님).
  휴가계 도장: 승인된 서류 중 문서 번호가 있는 것이 0 이라 바뀌는 도장 0.

**J3d 결과(2026-12-10 구현, 커밋 전)** — 「시급이냐」를 역할이 아니라 **고용 형태 이력의 그날 줄**로(§3-3 · 결정 6). DB 변경 없음(마이그레이션 0).

- **판정 한 곳**: 순수 모듈 `src/lib/employment-type.ts` — `resolveEmploymentType(이력 줄, 역할, 날짜)`(그날 유효한 줄 · 시작일 · 끝일 포함 · 겹치면 가장 최근에 시작한 줄,
  급여와 같은 `resolveEffective`) · `isHourlyOn` · `isHourlyOnAllDates` · `groupEmploymentHistoryByUser`. **줄이 없을 때 기본값은 `defaultEmploymentTypeForRole` 한 곳**
  (아르바이트 → 시급, 그 밖 → 시급 아님 — 빈 회사도 이것으로 동작). 쿠키 · 세션 없이 평범한 데이터만 받아 앞으로 RN API 가 그대로 쓴다.
- **읽기**: `src/lib/employment-type-server.ts` `loadEmploymentHistoryByUser(client, 회사, 사람들?)` — 회사당 한 번(1,000행씩, 사람마다 읽지 않음). 읽기 실패는 던진다.
- **어느 날짜로 보나**:

  | 곳 | 날짜 | 읽기 실패 |
  | --- | --- | --- |
  | 연차 신청(모바일) · 관리자 대리 신청(유급 · 특별) | 휴가 **시작일** | `read_failed` |
  | 연차 승인 다시 확인 | 그 신청의 시작일 | `approve_failed`(예전 catch) |
  | 기준 잔여 저장(본인 · 관리자) | 오늘(도쿄) — 날짜가 없는 곳 | `read_failed` |
  | 관리자 연차 잔여 목록 | 오늘 · 회사 이력 한 번 | 던짐(화면 오류, H5) |
  | 청소 월 비교표 「직원」 제외 | 그달 **일한 날 모두** 시급이면 시급(`CompareRow.hourly`, 서버가 계산 — 화면 · Excel · PDF 같은 값) | 던짐 |
  | (의도) 여러 날 휴가 | 여러 날 휴가는 시작일 기준. 기간 중간의 계약 변경은 나누지 않음(의도) | — |

- **전 → 후로 바뀌는 사람**: 이력 줄이 없는 **아르바이트 리더(`staff` 역할)** — 예전 시급(연차 대상 아님 · 비교표에 듦) → 이제 시급 아님(연차는 기준 잔여가 있어야 신청 ·
  비교표에서 「직원」으로 빠짐). 이력 줄이 있는 사람은 역할과 상관없이 그 줄대로(예: 역할 아르바이트인데 정직원 줄 → 연차 대상). 달 중간에 계약이 바뀌면 그 휴가 시작일 ·
  일한 날로 갈린다. ★ 운영(고객 1번)에서 「리더인데 이력 줄 없는 사람」 수를 적용 전에 세고, 시급이 맞으면 이력 줄을 넣는다(데이터 변경 — 사용자 허락).
- **남긴 것(★ 깨끗한 짝 없음)**:
  - ~~★ **처음 출근 시각 기본값**(9:45 / 9:00, `LATE_START_ROLES`)~~ → **J3e 에서 해결**(근무 조건 표, 아래 「J3e 결과」). 사람별 바꾸기는 그대로.
  - ★ **교육 담당 기본값**(`data.ts` `isTrainer` · `assign-settings.tsx` 스위치 2곳 — 현장 관리자 역할은 늘 교육 담당) — 고용 형태 · 팀 종류와 짝이 없고, 「매니저 단계 ∧ 현장 팀」은
    고객 1번 현장 관리자가 어드민 단계로 옮겨져 맞지 않는다. 제안: 역할 기본값을 지우고 그 사람들의 `cleaning_staff_profiles.trainer` 를 켜 두는 데이터 옮기기(사용자 허락) — J6 과 같이.
  - DB 함수 `set_annual_leave_baseline_atomic` 안의 역할 제외(`part_time_staff` · `staff`)는 앱이 부르지 않는다(타입만) — J6 정리 때 지운다.
  - 직원 목록 「파트」 묶음(`directory-view.tsx`)은 표시만 — J5 · J6.
- 지운 것: `hourlyRoles` · `isHourlyRole`(`src/config/roles.ts`) · `isLeaveHourlyRole`. 지킴이 `j3d-employment-type.test.ts`(src 에 세 이름 0 · 기본값 한 곳) ·
  `j3c-role-literal-guard.test.ts` 개수: `roles.ts` 3 → 2 · `day-state.ts` +1(★ 출근 시각) · `employment-type.ts` +1(결정 6 기본값) · `assign-settings.tsx` 2 · `data.ts` 1 그대로(★ 교육 담당).

### J3e 결과 (2026-12-10) — 처음 출근 시각 기본값을 역할에서 근무 조건으로

- **사용자 결정(2026-12-10, 처음 안에서 바꿈)**: ① 어드민 · 매니저가 지점마다 직접 정한다 ② 사람마다 소속 지점 ③ **미리 채우기 없음** — 회사 기본 · 사람별 값을
  마이그레이션이 넣지 않는다. 배포 직후엔 모두 9:00 이고 Haru 어드민이 배포 뒤 넣는다 ④ 사람별 칸에 「회사 값 따르기」(사람별 값 비우기) · 「… 따르는 중」 표시
  ⑤ 정한 시각보다 이른 출근 막기는 다음 기획(§3-5).
- **표** `work_conditions`(마이그레이션 `202612160101_j3e_work_conditions.sql`): `organization_id` · `site_id`(null = 회사 기본) · `team_kind`(field · office) ·
  `first_start_time` · `updated_at` · `updated_by`. 유일: 회사 기본 줄 (회사, 팀 종류) where 지점 없음 · 지점 줄 (회사, 지점, 팀 종류) where 지점 있음.
  지점은 **같은 회사 것만** — `attendance_sites` 에 unique (organization_id, id) 를 더하고 복합 외래 키(지점 지우면 그 줄도 지움).
  RLS: 읽기 = 그 회사 활성 멤버 · 플랫폼 접근(G3), 넣기 · 고치기 · 지우기 = `has_capability(…, 'work_conditions.manage')`. 권한: anon 없음 · authenticated 는
  select · insert · update · delete 만(TRUNCATE 없음).
- **소속 지점** `memberships.home_site_id`(빈 칸 허용): 복합 외래 키 `(organization_id, home_site_id)` → `attendance_sites (organization_id, id)` — 같은 회사 지점만,
  지점을 지우면 **그 칸만** 비운다(`on delete set null (home_site_id)`, 멤버십은 남음). 바꾸기는 서버 액션 `saveMemberHomeSite`(서비스 키)뿐.
  **지킴 트리거** `memberships_guard_home_site`(before insert · update of home_site_id): 로그인 사용자(`authenticated` · `anon`)는 `work_conditions.manage` 가 있어야
  바꿀 수 있고 아니면 42501. 서비스 키 · 마이그레이션(`postgres`) · 외래 키 동작은 통과.
  - memberships 쓰기 길 점검(2026-12-10): RLS 정책은 읽기만, `anon` · `authenticated` 는 SELECT 권한만 — 화면 · 브라우저에서 직접 못 고친다. 앱 쓰기는 서비스 키
    두 곳(`src/app/admin/settings/actions.ts` 대표 멤버십 upsert · `src/app/account/actions.ts` 탈퇴 `status`)과 SECURITY DEFINER RPC(`apply_membership_change` ·
    `join_organization_with_invite_code`, service_role 만 실행)뿐이고 셋 다 `home_site_id` 를 건드리지 않는다. 트리거는 나중에 권한이 열려도 막는 이중 잠금.
- **읽는 순서(한 곳 `src/lib/work-conditions.ts` `resolveFirstStart`)**: ① 사람별 값(`cleaning_staff_profiles.default_start_time`, 배정 담당마다) →
  ② 소속 지점 × 그 사람 팀 종류 → ③ 회사 기본 × 팀 종류 → ④ 09:00. 팀 없음 → 09:00. 어디서 온 값인지(`person` · `site` · `company` · `default`)도 돌려준다.
  근무 조건은 회사당 한 번 읽고(`loadWorkConditions`) 사람의 팀 종류 · 소속 지점은 `loadMemberWorkContexts` — **읽기 실패는 던진다**(09:00 으로 조용히 내려가지 않는다).
  빈 새 회사(줄 0) → 누구든 09:00. 쓰는 곳: 하루 판 · 월 제안 · 설정 사람별 탭 · 사람 패널 · 내 시프트 · 오늘 화면.
  배정 담당이 없는 자리(내 시프트 · 오늘 화면에서 그날 배정이 없을 때)는 ① 이 없어 ② 부터. 하루 판의 「목록 밖 사람」(현장 목록에 없는데 신청 · 배정이 있는 사람)은 보는
  사람이 배정 담당이라 ① 부터 — 팀 종류 · 소속 지점은 그 사람 멤버십(상태 무관)에서 읽는다(예전엔 역할을 아르바이트로 가정해 9:45).
- **정하는 곳**: 대시보드 청소 배정 설정 › 사람별 탭 위 「근무 조건 — 처음 출근 시각」 표 — 회사 기본 한 줄 + 지점마다 한 줄(활성 지점 · 값이 남은 비활성 지점),
  현장 · 사무 칸(공용 `AdminTimePicker`) · 칸마다 지우기(×) · 지점 줄 지우기. 사용 안 하는 지점 줄은 시각을 못 고치고 지우기만, 저장 중에는 표 · 사람별 줄의 선택기 · 버튼이 모두 막힌다. 사람별 줄: 「소속 지점」(공용 `AdmDropdown`) · 처음 출근 시각 아래 작은 줄에 「사람별」 +
  「회사 값 따르기」(사람별 값 null) 또는 「지점 / 회사 / 기본 9:00 따르는 중」. 표 · 소속 지점은 `work_conditions.manage` 가 있을 때만 보이고 고칠 수 있으며
  서버 액션(`src/app/admin/cleaning-assign/work-condition-actions.ts` `saveWorkCondition` · `deleteSiteWorkConditions` · `saveMemberHomeSite`)이 다시 보고 없으면
  `forbidden`. 사람별 시각은 그대로 배정 권한(`saveStaffProfile`). 분이 60 이상인 시각은 어디서나 거절(`timeToMinutes`). 바꾸면 설정 기록
  (`cleaning_assign_setting_logs` 의 `changes` jsonb 안 `area` 키 = `work_conditions` · `home_site`)을 남긴다.
- **전 → 후(배포 직후, 어드민이 넣기 전)**: 예전 = 사람별 값 ?? 역할(아르바이트 · 스태프 9:45, 그 밖 9:00 · 목록 밖 9:45). 새 = 사람별 값 ?? 지점 ?? 회사 ?? 9:00
  → 표가 비어 있으므로 **사람별 값이 없는 아르바이트 · 스태프 · 목록 밖 사람은 9:45 → 9:00**. 사람별 값이 있는 사람은 그대로. 수와 멤버 id(나간 사람 · 목록 밖 포함)는
  `scripts/dev/0j-j3e-apply-check.sql` 의 `to_nine_list` · `to_nine_off_list` · `to_nine_self` 로 적용 전에 본다 — 로컬 2 · 0 · 2.
  ★ Haru 어드민이 배포 직후 근무 조건(예: 현장 9:45) · 소속 지점 · 필요한 사람별 시각을 넣는다(사용자 할 일, 19).
- ★ 「팀 없음」은 드물다 — `memberships_default_team` 트리거가 멤버를 넣을 때 팀을 채운다(시뮬레이션은 넣은 뒤 비워서 시험).
- **시험**: `j3e-work-conditions.test.ts`(4단계 + 어디서 온 값 · 빈 회사 09:00 · 분 60 이상 거절 · 읽기 실패 던짐 · 역할 출근 시각 지킴이 · 마이그레이션 —
  소속 지점 외래 키 · 지킴 트리거 · 미리 채우기 없음 · 권한 · 거래) · `j3e-work-conditions-action.test.ts`(세 액션 권한 없음 `forbidden` · 분 60 이상 · 다른 회사 지점 ·
  사용 안 하는 지점 invalid · 넣기 / 고치기 / 지우기 · 설정 기록 · 소속 지점 · 「회사 값 따르기」 = null 저장). `j3c-role-literal-guard.test.ts` 에서 `day-state.ts` 줄을 지움.
- **로컬 시뮬레이션** `scripts/dev/0j-j3e-guard-sim.sql`(끝에 rollback, 결과 2026-12-10 모두 기대대로): 다른 회사 지점 → 23503(근무 조건 · 소속 지점 둘 다) ·
  중복 → 23505 · 지점 지우면 근무 조건 줄 지움 · 소속 지점 빈 칸 · 멤버십은 남음 · 로그인 스태프 · 매니저가 memberships 직접 고치기 → 42501(권한 없음) ·
  권한을 잠깐 열어도 스태프가 자기 · 남의 소속 지점 → 트리거 42501 · 어드민 → 1줄 · 근무 조건 RLS(스태프 읽기만 · 매니저 고치기 · 다른 회사 0 · anon 거부).
  되돌리기 `0j-j3e-rollback.sql`(앱 먼저 되돌림 → 트리거 · 함수 · 소속 지점 칸 · 표 지움 — 어드민이 넣은 근무 조건 · 소속 지점은 사라짐, 사람별 시각은 남음).
- **운영 순서**(07 「0-J J3e」): 확인(before — `to_nine_*` 수 · 멤버 id 를 사용자에게) → 마이그레이션 → 확인(after — 표 · 칸 · RLS · 권한 · 외래 키 · 트리거) → 배포 →
  Haru 어드민이 근무 조건 · 소속 지점 · 사람별 시각 입력(그 전까지는 모두 9:00).
- 그대로 둔 것: 교육 담당 기본값(J6) · 현장 모드 · 현장 업무 역할 표 · 근태 출근 판정(이른 출근 막기는 다음 기획).

### J4 결과 (2026-12-11) — 살아 있는 RLS 가 역할을 보지 않는다 · 공지 대상 = 단계 · 고용 형태 · 팀

- **정책 전 → 후**: 역할(`memberships.role` · `target_roles` · `has_org_role` · `request_image_folder_allows`)을 보는 살아 있는 정책 **9 → 0**.
  - 공지 6개(`announcements` 읽기 · `announcement_comments` 읽기 · 넣기 · `announcement_popup_dismissals` 넣기 · 고치기 · `announcement_reads` 넣기):
    「내 역할 ∈ `target_roles`」 → `public.is_announcement_target(공지 회사, 범위, 단계, 고용 형태, 팀)`. 다른 조건(회사 · 발행 · 권한 키 · 본인)은 그대로.
  - request-images 올리기 · 지우기: `request_image_folder_allows(폴더, m.role)` → `request_image_folder_open(폴더)`(역할 인자는 원래 안 쓰였다 → 차이 0).
    옛 함수는 J6 까지 남김.
  - `organizations` 「owners can update organization」 → **지움**(01 결정). 앱은 회사 정보를 서비스 키(플랫폼 운영자 서버 액션 `src/app/admin/settings/actions.ts`)로만
    고친다 → 클라이언트 길 잃는 것 없음. 그 회사 owner · 전무가 REST 로 직접 UPDATE 하던 길만 닫힘(의도).
  - 새 권한 키: **없음**. 대신 새 함수 4개(아래) — 모두 `set search_path = ''`.
- **새 칸**(`announcements`): `target_tiers org_tier[]` · `target_employment_types text[]`(hourly · salaried 만 — 체크) · `target_team_ids uuid[]`, 모두 not null 기본 `{}`.
  대상 체크(`announcements_target_check`) = 범위 everyone, 또는 roles 이면서 세 칸 중 하나 이상. `target_roles` 는 남김(확장 — J6 에서 지움).
- **판정 규칙(한 곳 — SQL `is_announcement_target` ↔ TS `src/lib/announcement-target.ts` `isAnnouncementTarget`)**: 범위 everyone → 참 · 세 칸 모두 비면 거짓 ·
  비어 있지 않은 칸끼리 AND, 칸 안은 OR. 단계 = `memberships.tier` · 팀 = `memberships.team_id` · 고용 형태 = `member_employment_type`(회사 시간대의 오늘에 맞는
  `employment_type_history` 줄 — 없으면 아르바이트 → hourly, 그 밖 salaried = 결정 6 기본값). 활성 멤버만. `is_announcement_target` 은 SECURITY DEFINER
  (authenticated · service_role 실행 — anon 실행 없음, anon 의 공지 읽기는 J4 전과 같이 42501) · `member_employment_type` 은 API 역할 실행 없음.
  SQL ↔ TS 같은 답은 `j4-announcement-target-parity.test.ts` 가 PGlite 에 마이그레이션 글자 그대로의 함수를 올려 확인(멤버 10명 × 대상 62개 · 옮김 128조합,
  `FOLDY_PGLITE_DIR` 없으면 건너뜀).
- **옛 공지 옮김 규칙**(`announcement_target_tiers_from_roles` · `announcement_target_employment_from_roles` ↔ TS `announcementTargetFromRoles`, 지문 md5
  `748a75387b063122968cbccf9a02af1a` — 시험이 둘을 맞춤): 단계 = 고른 역할의 기본 단계 모음(owner · 전무 · 사무 관리자 → 어드민, CS · 현장 관리자 → 매니저,
  스태프 · 아르바이트 → 스태프) · 고용 형태 = 고른 역할이 **모두 스태프 단계일 때만** 아르바이트만 → hourly, 스태프만 → salaried(섞이면 비움) · 팀 = 비움.
  - 백필: 대상 지정 공지를 이 규칙으로 채움(`updated_at` 안 건드림 — `announcements_set_updated_at` 트리거는 있을 때만 잠시 끈다). **차이 검사**: 발행 · 초안
    공지마다(보관 제외, 「전체」 포함) 예전 받는 사람(범위 everyone 또는 역할 ∈ target_roles)과 새 받는 사람을 비교 — 한 명이라도 다르면 마이그레이션이 멈춘다
    (`foldy.j4_accept_announcement_diffs = 'on'` 일 때만 통과, 알림 · 오류 글에 초안 몇 줄인지 같이).
  - **빈 `target_roles`(리뷰 ★, 2026-12-11)**: J4 전 체크(`announcements_check1`) = 「범위 everyone」 또는 「범위 roles 이면서 `target_roles` 1개 이상」 → 빈
    `target_roles` 는 「전체」 공지에만 있을 수 있고, 뜻 = **회사 활성 멤버 모두**(옛 정책 `target_scope = 'everyone' or …`). J4 뒤에도 everyone → 참이라 받는 사람
    그대로. 운영 Demo 공지 7개(발행 6 · 초안 1)가 모두 이 모양 · Haru 0개 → 차이 0. 대상 지정인데 빈 공지(옛 체크로는 생길 수 없음 · 옛 뜻 = 아무도 아님)가
    있으면 마이그레이션이 멈춘다(apply-check `empty_roles_targeted`). 옛 체크는 이름과 상관없이 정의에 `target_roles` 가 들어간 것을 모두 지운다.
  - **정확히 옮겨지지 않는 묶음(unmappable)**: 예 `{owner}` 만(→ 어드민 단계 전체로 넓어짐) · `{cs_staff}` 만(→ 매니저 단계 전체) · `{staff, field_manager}` 처럼 단계가
    섞여 고용 형태를 못 거는 묶음. 지금 멤버로 차이가 없으면 통과하고 수만 센다(`unmappable_announcements`). **로컬 실제 데이터: 대상 지정 공지 0 · unmappable 0 ·
    차이 0** · 시뮬레이션 씨앗: unmappable 2 · 차이 0. 운영 수는 적용 전 확인에서 사용자에게.
  - **호환 트리거** `announcements_sync_target`(before insert · update): 예전 앱이 `target_roles` 만 쓰면 새 칸을 규칙으로 채우고, 팀이 같은 회사 것인지 ·
    고용 형태 값을 확인(23514).
- **앱**: 작성 창 모양 그대로(역할 칩) — 저장할 때 `announcementTargetFromPicker` 로 새 칸을 같이 쓴다(`announcementTargetColumns`, `target_roles` 도 J6 까지 같이).
  받는 사람 수 · 읽음 집계(`admin-announcements.ts`) · 중요 공지 알림(`notifications/create.ts`) · 모바일 공지(`announcements.ts`) · 공지 사진 읽기 라우트는
  모두 `isAnnouncementTarget` 하나로 — 멤버는 `src/lib/announcement-audience-server.ts` `loadAnnouncementAudienceMembers`(단계 · 팀 · 오늘의 고용 형태, 회사
  시간대 `zonedToday` — 시간대 없으면 던진다 · 멤버십은 1,000행씩 · 사람 목록은 200명씩 끝까지 읽는다). 작성기 「받는 사람 N명」은 **서버가 센 숫자 표**
  (`announcementPickerRecipientCounts` — 작성 창에서 고를 수 있는 대상마다, 쓴 사람 뺌, 열쇠 `announcementTargetKey`)만 받는다: 새 공지 = 조직별 표(나 뺌),
  수정 = 공지마다 표(그 공지 쓴 사람 뺌, 고칠 수 있는 공지만). 멤버마다의 단계 · 고용 형태 · 팀은 화면으로 가지 않는다(리뷰 M2 · 지킴이
  `admin-announcements-no-member-leak.test.ts`). 숫자 차이로 「쓴 사람이 대상인가」는 짐작할 수 있다 — 쓴 사람 빼기 규칙(2026-11-20)과 같은 정도, 예전 패널 분모와 같음.
  ★ 모바일 공지 목록 · 상세의 대상 글자는 아직 `target_roles` 이름표(J5 작성 창과 함께 바꿈).
- **지킴이**: `j4-rls-capabilities.test.ts`(TS 판정 · 옮김 규칙 지문 · 마이그레이션 — 9개 정책 교체 · 새 함수 `search_path` · 권한 · 거래 · TRUNCATE 없음 ·
  살아 있는 정책에서 역할 참조 0) · `request-image-folders-policy.test.ts`(마지막 정의 = J4 · `request_image_folder_open`) · `j3c-role-literal-guard.test.ts`
  (공지 받는 사람 판정 파일에 역할 비교 없음). SQL: apply-check `role_ref_policies = 0`.
- **로컬 시뮬레이션** `scripts/dev/0j-j4-guard-sim.sql`(빈 새 회사 · 끝에 rollback, 2026-12-11 모두 기대대로): 보이는 공지 어드민 3 · 매니저 3 · 스태프 2 · 아르바이트 4 ·
  이력 시급 스태프 4 · 이력 월급 아르바이트 2 · 다른 회사 0 · 남의 읽음 · 댓글 · 팝업 쓰기 42501 · 다른 회사 팀 · 빈 대상 · 잘못된 고용 형태 23514 · `organizations`
  직접 고치기 0행 · request-images 올리기(목록 폴더 1행 · 목록 밖 · 다른 회사 · anon 42501). 되돌리기 `0j-j4-rollback.sql` 뒤 `pg_policies` md5 가 적용 전과 같음.
- **운영 순서**(07 「0-J J4」): 확인(before — 대상 공지 · unmappable · diff_rows 를 사용자에게) → 마이그레이션 → 확인(after) → 배포.
- ★ 위험: ① `{owner}` 만 고른 지난 공지는 어드민 단계 전체로 넓어질 수 있음 — 차이가 있으면 마이그레이션이 멈춘다 ② 운영의 대상 체크 제약 이름이 다르면 새
  체크와 옛 체크가 같이 남을 수 있음 — after 확인 `target_check` 로 본다 ③ 단계가 역할 기본값과 다른 사람(Haru 예외 어드민 등)은 받는 공지가 달라질 수 있음 —
  차이 검사가 잡는다 ④ anon 의 공지 읽기는 J4 전과 같이 42501.
- 남은 것: `target_roles` 칸 · 옛 함수 `request_image_folder_allows` · 옮김 규칙 함수 2개 · 호환 트리거는 J6 에서 지움. 대상 고르기 화면(단계 · 고용 형태 · 팀)은 J5.
- ~~**J6 후보(리뷰 a, 2026-12-11)**~~ → **J6b 에서 끝(2026-12-14, 0104)**: `organizations` 표에서 authenticated 의 UPDATE 권한 자체를 회수 — J4 에서 정책을 지워 지금도 0행이지만, 권한까지 거두면
  나중에 누가 정책을 다시 열어도 막힌다(앱은 서비스 키로만 고친다).

### J5 결과(DB) (2026-12-11) — 단계 바꾸기 · 기본 팀 · 고용 형태 · 받는 사람 수 · 팀 스냅샷 (`202612220101_j5_tier_teams_targets.sql`, 커밋 전 · 로컬만 적용)

결정마다 따로 되돌릴 수 있는 경계(함수 · 트리거 · 칸)로 지었다. 결정 1~11 은 추천안 그대로(pms-plan 지시).

- **결정 4 — 기본 팀**: `teams.kind` 는 이미 근무 유형(not null, 사용자 팀 「하우스키핑」도 field)이라 null 로 「사용자 팀」을 나타낼 수 없다 → 새 칸 `default_kind`
  (field | office = 회사의 기본 팀, null = 사용자 팀 · 회사 × 종류마다 하나 · kind 와 같아야). 이름 표시는 생성 칸 `name_is_default`(= default_kind 있음 AND
  name = `team_default_name(default_kind)`) — 참이면 언어별 기본 이름, 거짓이면 사용자가 쓴 이름. 생성 칸이라 이름을 바꾸면 저절로 거짓(깃발을 잊을 일 없음 · name 은 그대로라 읽는 코드 안 깨짐).
  backfill: 회사 × 종류마다 기본 이름 그대로인 가장 오래된 팀만(로컬: 현장 14 · 사무실 15 → 기본 · 하우스키핑 1 → null). 새 회사: 첫 멤버십 트리거
  `memberships_default_team()`(이제 `search_path = ''`)가 기본 팀 → 그 종류의 가장 오래된 팀 → `default_kind` 와 함께 새로 만들기(`on conflict`).
- **결정 5 — 고용 형태는 어드민 단계만**: 서버 `setEmploymentType` = `wages.manage`(그대로) → 한 거래 RPC `apply_employment_type_change`(service_role 만).
  DB = 트리거 `employment_type_history_admin_only`(**넣기 · 고치기 · 지우기 모두**) + `can_change_employment_type()`(활성 어드민 단계 또는 활성 운영자 멤버 = 앱과 같은 사람).
  행위자는 RPC 가 같은 거래에 넣는 설정 `foldy.employment_actor` → 없으면 `auth.uid()`. 고치기 · 지우기(기간만 닫기 포함)는 행위자가 꼭 있어야 한다.
  **왜 RPC**: supabase-js 는 호출마다 따로 거래라 앱에서 설정을 넣어도 다음 호출에 남지 않는다(덤: 지우기 · 닫기 · 넣기가 원자적).
  **알려진 한계**: 서버 키로 직접 insert 하면(행위자 없음) `created_by_user_id` 를 믿는다 — 서버 키를 가진 코드는 아무 어드민 이름으로 넣을 수 있다. 앱 · 시드는 모두 RPC 를 쓴다.
  회사 지우기 cascade 는 검사 밖(`pg_trigger_depth() > 1`).
- **결정 8 — R-J21 만**: 「맨 위 한 명」 칸은 만들지 않음. 트리거 `platform_admins_keep_real_admin` — 운영자 켜기가 실제 어드민 0 을 만들면 `last_owner`.
  멤버십 쪽은 J3c `enforce_last_active_owner` 그대로(겹치지 않음 — 이쪽은 `platform_admins` 쓰기만 봄, 같은 회사 행 잠금 · 같은 오류 이름).
- **단계 바꾸기 RPC** `change_member_tier`(J-D3 · R-J18 · J-D11): 05 「0-J J5」 절. 자기 자신 `self` · 읽은 값과 다르면 `stale`(+ 지금 단계) · 마지막 실제 어드민 `last_owner`.
  행위자 줄 FOR SHARE · 대상 줄 FOR UPDATE 를 멤버십 id 순서로 잡은 뒤 행위자 단계를 읽는다(내려가는 중인 행위자는 그 커밋 뒤 판정). `ok` 이면 같은 거래에서 `audit_logs` `member.tier`.
- **`apply_membership_change` 도 J-D3**(J5 에서 다시 정의, 같은 서명): 단계가 바뀌면 `tier_change_allowed(행위자 단계, 지금, 새)` — 어긋나면 `forbidden`(서버 키 경로도).
  상태 바꾸기(정지 · 내보내기 · 다시 켜기)는 대상이 스태프가 아니면 어드민 행위자만(매니저가 어드민을 정지하거나 정지된 어드민을 다시 켜 어드민 단계를 되살리는 길을 막음).
  초대 수락(`join_organization_with_invite_code`)은 코드의 역할 기본 단계를 그대로 쓴다 — 판정은 코드를 만들 · 다시 켤 때(매니저는 스태프 단계 역할만). **→ J5 ⑦ 에서 바뀜: 코드가 단계를 갖는다(아래 「J5 ⑦ 결과」).**
  **R-J18 은 `apply_membership_change` 에 인자를 더하지 않고 새 RPC 로 풀었다**(역할 바꾸기 시그니처 · 서비스 키 경로 그대로). 역할을 바꾸면 단계는 여전히 역할 기본값으로 돌아간다(R-J10).
- **결정 6 — 받는 사람 수**: `count_announcement_recipients` · 판정은 `announcement_target_member_matches` 하나(`is_announcement_target` 도 이것을 부름).
- **결정 9 — 팀 스냅샷**: `announcements.target_team_snapshot` jsonb `[{id, name, kind, default_kind, name_is_default}]`. 지운 팀 id 는 남고(R-J9) 마지막 이름도 남는다 →
  화면 「(삭제됨) 이름」. 지운 팀 id 가 든 공지도 다시 저장된다(같은 회사 검사는 새로 더한 id 만). 기존 공지는 살아 있는 팀만 채움.
- **로컬 결과표**(`scripts/dev/0j-j5-role-sim.sql`, 새 회사 4개 · 실제 JWT · rollback — `cases 107 | pass 107 | fail 0`, 오류는 sqlstate + 메시지까지 맞춤) + 경합 `scripts/dev/0j-j5-race-check.sh`(`cases 4 | pass 4`):

  | 칸 | 어드민 | 매니저 | 스태프 | 다른 회사 · anon · 서비스 키 |
  | --- | --- | --- | --- | --- |
  | 단계 바꾸기 | 스태프 → 매니저 `ok` · 다른 어드민 내리기 `ok` · 자기 `self` · 읽은 값 다름 `stale` · 마지막 실제 어드민 `last_owner`(운영자가 시도) | 스태프 올리기 `forbidden` · 스태프 → 스태프 `no_change` · 어드민 건드리기 · 다른 매니저 내리기 `forbidden` | `forbidden` · 정지된 행위자 `forbidden` | 다른 회사 사람 `forbidden` · 내 회사 id + 남의 멤버십 `not_found` · 빈 회사 `forbidden` · 회사 밖 운영자 `forbidden` · anon / service_role 42501 · 서버 키 `apply_membership_change` 로 J-D3 어기기 · 매니저가 어드민 정지 / 정지된 어드민 다시 켜기 `forbidden`(어드민의 매니저 정지 · 매니저의 스태프 정지 `ok`) |
  | 고용 형태 | RPC `ok`(지우기 · 닫기 · 넣기 한 번) · 직접 쓰기 42501 | RPC `forbidden` · 42501 | 본인 42501 | 다른 회사 어드민 이름 42501 · 운영자 멤버 `ok` · 행위자 없는 지우기 · 기간만 닫기 42501 `employment_type_actor_required` |
  | 받는 사람 수 | 새 공지 = 나 빼고 5 · 팀 3 · 단계 AND 팀 0 · 빈 대상 0 · 없는 공지 id 22023 `invalid_announcement` | 스태프 2 · 시급 2 · 그 회사 공지 id = 작성자 빼기(공지 id 없으면 나 빼기) | 42501 | 다른 회사 42501 · anon 42501 · 서비스 키 6(빼는 사람 없음) · 공지 id 면 작성자 빼기 · 빈 회사 0 · 다른 회사 공지 id 22023(양쪽 방향) · 없는 id 22023(서비스 키도) |
  | 팀 · 스냅샷 | 기본 팀 2 + 사용자 팀 · 이름 바꾸면 `name_is_default` 거짓 · 지운 팀 공지 다시 저장 OK · 보낸 스냅샷은 덮어씀 | — | 대상 공지 · 스냅샷 읽음 | 다른 회사 팀 · 공지 0행 · 다른 회사 팀 / 새 공지의 지운 팀 23514 |

  + 판정 같은 답: J4 식 ↔ 공용 판정, 대상 조합 96개 × X 회사 멤버 6명 차이 0. 운영자 켜기 R-J21 `last_owner`(insert · 비활성 → 활성 둘 다).
- **운영 순서: 앱 먼저 배포 → 마이그레이션.** 예전 앱 + J5 DB 는 고용 형태 지우기 · 닫기(와 보상 delete)가 `employment_type_actor_required` 로 실패해 기간이 겹치는 열린 줄 2개가 남는다. J5 앱 + 예전 DB 는 RPC 가 없어 오류만(쓰기 없음). 07 「0-J J5」.
- 되돌리기: `scripts/dev/0j-j5-rollback.sql`(**DB 먼저 → 앱**, 같은 이유) — 로컬에서 거래 안에 돌려 확인. 지킴이: `src/lib/__tests__/j5-tier-teams-targets-migration.test.ts`.
- ★ 앱이 할 일(J5 화면 단계): 단계 바꾸기는 **로그인 사용자 Supabase 클라이언트**로 `change_member_tier` 호출(서비스 키는 실행 권한 없음) · 받는 사람 수 표시 ·
  팀 이름 표시 규칙(`name_is_default` · 스냅샷 「(삭제됨)」). 고용 형태 쓰기(`setEmploymentType` · 개발 `seed-pay` · 시드 `scripts/dev/employment-type-admin.js`)는 이미 RPC 로 바꿈(J5 DB 고침).
  `team_default_name` · `announcement_team_snapshot` 은 authenticated 실행 없음 — 화면에서 부르지 말 것. `member.tier` 활동 로그 표시(`member-history.ts`)는 J5 화면 단계.
  ★ 공지 대상 TS 짝 `isAnnouncementTarget`(`src/lib/announcement-target.ts`)은 그대로 있다 — 받는 사람 수를 TS 로 다시 세지 말 것(J6 정리 후보).
### J5 ④ 결과(화면) (2026-12-13, 커밋 전) — 단계별 권한 보기 · 사람별 권한 목록 없앰

- §3-1 「같은 단계면 권한 같음」 그대로 화면에: 사람 상세(PC 패널 · 모바일)의 사람별 켜기 · 끄기 · 기한 목록을 지우고 「권한 보기」 → 단계별 권한 표(읽기 전용). DB · 정책 변경 없음.
- 셀렉터 하나 `buildTierPermissionView(enabledFeatures)`(`src/lib/tier-permission-view.ts`): `TIER_CAPABILITIES`(= `capability_tiers`) × `CAPABILITY_GROUPS`. 회사가 끈 기능(D11) 키는 줄째 숨김 — 회사별 서버 판정(`session.enabledFeatures`, 빈 회사 = `DEFAULT_ENABLED_FEATURES`). 시험 `tier-permission-view.test.ts`.
- 옛 개인 부여 · 회수 액션(`grantPermissionOverrideAction` · `revokePermissionOverrideAction`, `src/actions/users.ts`)은 이제 화면에서 부르는 곳이 없고 서버가 이미 막는다(`forbidden`) — 표 · 액션 정리는 J6.

### J5 ⑤⑥ 결과(화면) (2026-12-13, 커밋 전) — 공지 대상 고르기 · 대상 표시

- ⑤ 작성 창: 「전체 / 골라서」(`SegmentedControl`) → 단계 · 고용 형태 · 팀(공용 `MultiSelectMenu`) → 규칙 문장 → 「N명에게 보내요」(서버 액션 `countAnnouncementRecipients` → RPC, 250ms · 마지막 요청만). 0명 · 세 칸 모두 빔 · 수 세는 중 · 세기 실패 = 게시 막힘(서버도 게시 때 다시 셈). 지운 팀 = 「(삭제됨) 이름」 + 빼기 + 경고. 팀 없음 · 다른 회사 = 「아직 팀이 없어요」.
- ⑥ 대상 글자 하나(`announcementTargetText`, 서버가 보는 사람 언어로): 「매니저, 스태프 (아르바이트) · 팀」, 지운 팀 「(삭제됨) 이름」. PC 목록 2줄 · PC 패널 전체 · 모바일 목록 1줄 말줄임 · 모바일 상세 전체. 캔버스 설명 글의 예와 다르고 그림을 따름.
- 새 저장은 `target_roles = []` — 옛 앱 · 되돌리기 스크립트는 새 공지의 역할 정보를 잃는다(§7 위험에 이어서). 옛 FormData `createAnnouncement` 는 그대로. `announcementPickerRecipientCounts`(`src/lib/announcement-target.ts`)와 그 시험은 이제 부르는 곳이 없음 — J6 정리.
- **고치기 1차(독립 검사 뒤, 2026-12-13)**:
  - RPC `count_announcement_recipients` 는 빼는 사람 id 를 받지 않는다(고치기 2차 — 사람 id 로 회사 사람 존재 · 단계를 캐는 길 막음). 마지막 인자 `p_announcement_id uuid default null`: null(새 공지) = 부른 사람(`auth.uid()`, 서비스 키는 아무도 안 뺌), id 가 있으면 그 공지가 `p_organization_id` 회사 것이어야 하고(없거나 다른 회사 = 22023 `invalid_announcement`) 작성자를 뺀다 — 남의 공지는 관리 권한(`announcement.manage`) 또는 서비스 키만(수정 권한과 같음, 아니면 22023). 마이그레이션 202612220101 을 제자리에서 고침(운영 전). `countAnnouncementRecipients` 는 그 공지를 고칠 수 있을 때만 id 를 넘기고, 아니면 새 공지처럼 센다.
  - 게시 중 → 게시 중 이고 대상(범위 · 단계 · 고용 형태 · 팀, 순서 무관 — `announcementTargetsEqual`)이 **DB 에 저장된 행**과 같으면 서버가 다시 세지 않는다(본문만 고치기는 그 사이 0명이 됐어도 저장). 새 게시 · 초안/보관 → 게시(패널 「다시 게시」 포함) · 대상 바꾸기는 세고 0명 · 세기 실패면 거절. 화면이 보내는 표시는 믿지 않는다.
  - 서버가 게시로 끝나는 길(`saveAnnouncementConsole` · `setAnnouncementStatusConsole`)마다 받는 사람을 다시 세어 0명 `no_recipients` · 세기 실패 `count_failed` 면 쓰지 않는다(초안 · 보관은 세지 않음). 작성 창도 수가 최신이 아니거나 세기 실패면 게시를 막는다.
  - 수정 저장에서 원래 팀 id 가 사용자가 빼지 않았는데 사라지면 `invalid_target`(`removedTargetTeamIds` · `announcementTeamsKept`). 팀 표 읽기 오류는 `save_failed`. 대상 입력은 모양(배열 · 글자 · 200개)부터 확인.
  - 화면: 이름 없는 지운 팀은 버리지 않고 「(삭제된 팀)」(새 키 `tgtDeletedTeamNoName`), 꼬리표 없앰(「(삭제됨) 이름」과 같은 말 반복 금지), 메뉴에서 뺀 지운 팀은 목록에서도 사라짐, 경고는 팀 칸 위(열린 메뉴에 안 가림), en 「Tier」 · 「No recipients」 · 팀만 고르면 「People in …」.
- 확인: `scripts/dev/0j-j5-targets-sim.sql` `cases 19 | pass 19 | fail 0`, role-sim `cases 114 | pass 114 | fail 0`. 시험 `announcement-console-actions.test.ts`(팀 저장 · 숫자 세기 갈래), `j5-announcement-target-label.test.ts`(글자 · 규칙 · 세 언어 · 메뉴 칸 이름), `admin-announcements-no-member-leak.test.ts`(팀 목록 · 대상 글자, 다른 회사 · 숫자 표 새지 않음). 캡처 PC 1280 · 1440 · 모바일 390 · 700 · 1100 × ko/ja/en + 1.35배.

### J5 ⑦ 결과 (2026-12-14, 커밋 전 · 로컬만 적용) — 초대는 단계를 고른다 (`202612220103_j5_invite_tier.sql`)

- **칸**: `invite_codes.tier`(null 가능) · `employment_type`(null 가능, `hourly` | `salaried`) · **`issued_by_user_id`(책임자 — 지금 이 코드를 내주는 사람, 고치기 1)**. 만들 때 = 만든 사람, 다시 켤 때 = 다시 켠 사람, 회사를 옮길 때 = 옮긴 사람(고치기 4, i77), `created_by_user_id` 는 처음 만든 사람 기록이라 덮어쓰지 않는다(트리거가 둘 다 지킨다 — 다른 값을 넣으면 무시). 기존 줄은 `created_by_user_id` 로 채움, 프로필이 지워지면 null(= 멈춤). `default_role` 은 그대로 not null — 서버가 단계에서 표시 역할을 넣는다(`inviteRoleForTier`: 어드민 → 오피스 관리자 · 매니저 → 현장 관리자 · 스태프 → 시급이면 아르바이트, 아니면 스태프).
- **결정 B(예전 코드)**: tier 가 빈 코드는 그대로 쓰이고 합류 단계 = 역할 기본 단계(`effectiveInviteTier` = SQL `coalesce(tier, default_tier_for_role(default_role))`). ~~끄기는 예전처럼 아무나~~ → 고치기 1 A: 켜기 · 끄기 · 횟수 · 기한 · 지우기 모두 **줄 수 있는 단계의 코드만**, 다시 켜기는 오늘 규칙(효과 단계 + 고용 형태).
- **i35 = ② 책임자 다시 확인(결정 B 옆 한 줄)**: 합류 때 책임자가 지금도 그 회사 활성 멤버이고 `tier_change_allowed(책임자 순위, 'staff', 효과 단계)`이며 고용 형태가 있으면 어드민이어야 한다 — 아니면 `invite_inactive`. **예전 역할 코드도 똑같이.** 목록은 서버가 계산한 「멈춤」(책임자 권한 없음)으로 보이고, 다시 켜면 켠 사람이 책임자가 된다(매니저가 고용 형태 코드를 켜면 `employment_admin_only`).
- **목록 · 쓰기(고치기 1 A)**: 목록은 서버(`listInvitesForActor`)가 효과 단계가 `selectableInviteTiers(순위)` 안인 코드만 내려준다(코드 글자까지 안 나감 — 매니저에게 어드민 · 매니저 코드는 없음). 켜기 · 끄기(`set_invite_code_active`) · 지우기(`delete_invite_code`, service_role RPC)는 앱 + DB 두 겹으로 같은 판정. 액션 응답은 `{ok}` / `{ok:false, error}` 뿐(코드 글자 없음). 상태 = 꺼 둠 > 멈춤 > 다 씀 > 지남 > 쓰는 중.
- **누가**: 어드민 = 세 단계 + 고용 형태 · 매니저 = 스태프만, 고용 형태 없음(E3 · J-D3 · 결정 5) · 스태프 = 못 만듦. 앱(`selectableInviteTiers` · `canSetInviteEmployment` — 그 회사 멤버십 단계 `readActorRankInOrg`)과 DB 트리거 `invite_codes_tier_guard`(만들기 · 다시 켜기 · 단계/고용/역할 바꾸기, 하는 사람 = `foldy.invite_actor` → `auth.uid()` → 만들기만 `created_by_user_id`, 없으면 `invite_actor_required`) 두 겹. **고용 형태를 넣거나 바꾸거나 빼는 일은 코드가 켜졌든 꺼졌든 어드민만, 고용 형태 코드의 회사 옮기기 포함**(고치기 4 — 트리거 `invite_employment_admin_only`, i72~i74 거절 · i75 매니저가 꺼진 고용 코드의 횟수만 바꾸기는 통과 · i76 어드민 통과 · i78 두 회사 매니저가 고용 코드 회사 옮기기 거절 · i78b 두 회사 어드민 통과. 앱에는 고용 형태를 고치는 길이 없다 — 만들기 `createInviteCodeAs` 가 어드민 아니면 막고, 켜기는 `employment_admin_only`). 다시 켜기 감사 기록 `invite.active` 에 `{to:true, issuer}`(새 책임자). 가입 미리보기 `validateInviteCode` 의 확인 순서 = SQL(회사 → 꺼짐 → 책임자 → 기한 → 횟수). 다시 켜기는 RPC `set_invite_code_active`(service_role 만) — 한 거래에서 하는 사람을 정한다.
- **합류**: 코드 단계가 있으면 그 단계. ② 책임자 확인(책임자 멤버십 줄 `FOR SHARE` — 그 사이 단계 내리기는 합류가 끝날 때까지 기다림) 뒤 같은 사람 · 같은 회사 advisory lock. 고용 형태가 있으면 **책임자 이름으로** 고용 이력 한 줄 — 좁은 길 `foldy.employment_join`(= 코드 id, 거래 안 설정이라 PostgREST 로는 못 넣음)으로만, 이미 그 회사 이력이 있으면 건너뜀. 그래도 이력 판정이 거절하면 `invite_inactive` 로 합류 전체를 되돌린다.
- **화면**: PC 폼 · 모바일 모두 단계 `SegmentedControl`(고를 수 있는 단계가 하나면 글자만) + 고용 형태(어드민만, 기본 「나중에 정하기」 — PC `AdmDropdown` · 모바일 시트). 모바일은 단계 줄을 이름 위 · 고르기 아래 꽉 찬 폭(en · ja 세 칸이 폰 한 줄에 안 들어감). 목록 열 「역할」 → 「단계」(+ 고용 형태 작게), 모바일 줄 · ⋯ 시트도 「스태프 · 아르바이트」. 자동 이름은 단계 이름(「스태프 초대 12-14」).
- **i18n**: `wInvColRole` → `wInvColTier` · `mInvRoleSheet` 지움(`mInvTierSheet` 도 안 써서 지움, 고치기 1 D) · 새 `wInvStopped` · `wInvStoppedHint` · `wInvIssuer` · `errors.employment_admin_only` · 가입 문구는 합친 채 둔다(2026-11-11 결정, 고치기 4 판정): `invalid_invite` 하나가 틀림 · 지남 · 꺼짐 · 다 씀 · **i35 로 멈춘 코드**를 모두 덮는다 — 「코드가 맞지 않거나 더 이상 쓸 수 없어요. 관리자에게 새 코드를 받으세요」(ja · en 같은 뜻). `invite_inactive` 문구는 원래대로 · 새 `wEmpLater` · `mInvNewHint` 문구, `settings.inviteRole` 지움(ko · ja · en).
- **확인**: role-sim 「I」 `cases 206 | pass 206 | fail 0`(i72~i78b 고치기 4 포함 · I2 매니저 × 어드민 코드 끄기 · 횟수 · 기한 · 지우기 · I3 회사 옮기기 · 책임자 위조 · i35 책임자 내려감 · 정지 · 삭제 · 다시 켜기) · targets-sim `19 | 19 | 0` · race-check `10 | 10 | 0`(같은 사람 두 코드 동시 합류 → 멤버십 1 · 이력 1 · 책임자 내리기 중 합류 → 기다린 뒤 `invite_inactive`). 배포 창 시험(로컬, J5 앱 함수 + 0103 없는 DB) 아래 07 표. 시험 `j5-invite-tier.test.ts`(규칙 · 마이그레이션 글자) · `users-hardening.test.ts`(매니저 단계 · 고용 형태 거절 · 다시 켜기 오늘 규칙 · 예전 코드). 캡처 `r7-*`(폰 · 폴드 · 태블릿 · PC 1280 · 1440 × ko/ja/en, 어드민 · 매니저).
- **J6a 끝(2026-12-14, 커밋 전)**: 영어 복수형 「1 uses」(모바일 초대 줄 `mInvMeta` 만 — 단어 앞 표기 「Uses 1 / 5」. PC 초대 목록은 숫자만 보이고 `wInvTimes` 가 이미 단수 · 복수를 처리) · `selectableInviteRoles` · `INVITE_DEFAULT_ROLES` 삭제(g1 시험은 `selectableInviteTiers` 로) · 모두 끝. 전역 「{n} rooms / nights / photos」 복수형 패턴은 이번 범위 밖이라 그대로.
- ~~**남김(J6)**: 직접 입력한 코드가 겹치면 겹침 오류로 다른 회사 코드가 있는지 떠볼 수 있음(⑦ 전부터, 리뷰 LOW-5) · `apply_employment_type_change` 가 합류 advisory lock 을 잡지 않음. j2 role-sim 의 `has_capability_ignores_tier` · `role_change_resets_override` 2건 실패는 ⑦ 와 무관(J4 · J5 에서 바뀐 규칙 — 시험 기대값이 낡음).~~ → **세 가지 모두 J6b 에서 끝(2026-12-14)** — 아래 「J6b 결과」.

### J6b 결과 (2026-12-14, 커밋 전 · 로컬만 적용) — DB 작은 정리 (`202612220104_j6b_cleanup.sql`)

- **고용 형태 바꾸기 잠금**: `apply_employment_type_change`(서명 그대로)가 0103 합류와 글자 그대로 같은 열쇠 `hashtextextended('foldy.invite_join:' || org || ':' || user, 0)` 로 advisory xact lock 을 먼저 잡고, 권한 확인은 그 뒤. 같은 사람의 합류 · 바꾸기 · 바꾸기끼리 한 줄로 선다.
- **열린 줄은 RPC 가 정한다**: 앱이 거래 밖에서 미리 읽은 지울 줄 · 닫을 줄 id 를 잠금 아래에서 다시 본다 — 열린 줄을 새로 넣는 호출은 그 사람의 열린 줄이 모두 지울 줄 · 닫을 줄에 있어야 하고, 닫을 줄은 아직 열려 있어야 한다. 아니면 아무것도 쓰지 않고 `{result:'stale'}`. 닫기는 아직 열린 줄만(먼저 끝난 바꾸기의 끝 날짜를 덮지 않음). 고치기 전 로컬 실측: 같은 미리 읽기로 두 번 바꾸면 열린 줄 2개가 생겼다(j6b role-sim 13/25 → 25/25).
- **회사 밖 사람 거절**: 권한 확인 뒤 · 낡음 판정 앞, 대상이 그 회사 멤버십 줄이 아예 없으면 아무것도 쓰지 않고 `{result:'invalid'}`(상태 무관 — 그만둔 사람 이력 채우기는 정상, J6b 리뷰).
- **한 사람 열린 줄 하나**: 부분 unique 인덱스 `employment_type_history_one_open_idx (organization_id, user_id) where effective_to is null` — 서비스 키 직접 쓰기까지 막는다. 적용 전 겹침이 있으면 `j6b_open_rows_overlap` 으로 멈추고 아무것도 안 바꾼다(확인 쿼리 07 「0-J J6b」).
- **R-J5 · 리뷰 a**: `has_capability` anon 실행 회수 · `organizations` authenticated UPDATE 회수(앱은 `updateOrganization` 서비스 키 한 곳 · INVOKER 함수 0개 확인).
- **리뷰 LOW-5**: 직접 넣은 초대코드가 겹치면 「이 코드는 쓸 수 없어요. 다른 코드를 정해 주세요.」(ja · en 같은 뜻) 한 문장 — 우리 회사 · 다른 회사 겹침을 가리지 않는다(`admin.settings.errors.duplicate_code`, PC · 모바일 같은 키).
- **j2 role-sim 낡은 기대값**(경우 이름도 새 뜻으로): `role_change_resets_override` → `role_change_keeps_tier` = `part_time_staff:admin`(J3 뒤 역할 바꾸기가 단계를 건드리지 않음, §5 :213 · R-J4) · `has_capability_ignores_tier` → `has_capability_follows_tier` = `true|true`(J3 판정 = 단계, :208 · :214). 22/22.
- **앱**: 바뀐 서명 없음 · `src/types/database.ts` 그대로. `setEmploymentType` 은 `stale` 을 「ok 아님 → `error`」로 받는다(다시 누르면 새로 읽어 성공) — 전용 안내 문구는 다음 후보. 앱 · DB 배포 순서 상관없음, DB 는 0103 뒤(07 「0-J J6b」).
- **확인(로컬)**: j6b role-sim `29 | 29 | 0` · race-check `12 | 12 | 0`(같은 미리 읽기 두 바꾸기 · 합류→바꾸기 · 멤버 아닌 사람 바꾸기(invalid, 잠금은 쥠)→합류, pg_locks 로 기다림 확인) · 되돌리기(`has_capability` anon 실행은 되돌리지 않음 — R-J5) → 다시 적용 확인 · 글자 지킴이 `j6b-cleanup-migration.test.ts`.
- **남김**: 빈 날 채우기(닫힌 줄)끼리 겹치는 경우는 이번 판정 밖 · `hourly_rate_history` 도 같은 모양(미리 읽기 → RPC) — 다음 후보. 로컬 anon 의 `organizations` 표 권한(UPDATE · TRUNCATE)은 범위 밖으로 그대로(정책 없음 → 0행, 2026-12-10 TRUNCATE 회수 후보와 같이).

## 6. 남은 결정 (사용자)

| # | 질문 | 추천 |
| --- | --- | --- |
| J-D1 | 결제 · 회사 삭제 · 맨 위 넘기기를 할 「맨 위 한 명」을 어드민 안에 따로 둘까 | **결정: 둔다** — 어드민 중 한 명에 표시, 넘기기 가능. **고침(2026-12-10): 대표 역할 없음 · 맨 위 = 어드민 단계 · 마지막 어드민 보호는 단계 기준(J3c).** 「한 명」 칸 자체는 J5 |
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
| R-J9 | 공지 `target_team_ids` 는 배열이라 외래 키가 없다 — 팀을 지워도 공지에 id 가 남고, 같은 회사 팀인지는 호환 트리거(`announcements_sync_target`)만 넣고 고칠 때 본다 | 지운 팀 id 는 어느 멤버와도 안 맞아 대상이 줄 뿐(넓어지지 않음) · 팀 삭제 때 공지 정리는 J5 대상 고르기 화면과 함께 |
| R-J8 | Haru 예외 스크립트를 다른 회사 · 다른 데이터에서 돌림 | 회사 id 앞자리 정확히 1개 · 대상 3줄 · 활성 · 역할 조건이 아니면 예외로 멈춤(바뀐 것 없음) — 운영 전용, 앱 · 마이그레이션에서 부르지 않음 |
| R-J9 | 같은 문장이 역할과 tier 를 함께 바꾸는데 tier 가 옛 값과 같으면 트리거가 「tier 안 바꿈」으로 보고 새 역할 규칙을 넣는다(알려진 한계) | **J3 에서 해소** — 트리거가 tier 가 null 일 때만 규칙을 넣는다(역할 변경이 단계를 바꾸지 않음) |
| R-J10 | 정지 · 탈퇴(suspended · removed)였다가 다시 활성이 된 사람은 역할이 그대로면 **예전 tier 를 그대로 가진다**(예: Haru 예외 어드민은 어드민으로 돌아옴) | **결정(2026-12-10): 그대로 둔다** — `apply_membership_change` 가 단계를 돌려주고 활동 로그에 남긴다(J3) |
| R-J11 | J3 로 남은 개인 막기가 더는 막지 않는다 · 개인 부여로 넓었던 사람이 키를 잃는다 | dry-run 차이 목록을 사용자가 확인 · md5 가 같을 때만 실제 실행 · 필요한 사람은 어드민 단계로(고객 1번 현장 관리자 스크립트) |
| R-J12 | 운영자 지원 보기에 `suggestion.manage_any` 가 새로 들어감(어드민 단계 = 모든 키) | **해소(J3 리뷰 1차)** — `SUPPORT_MODE_DENIED_CAPABILITIES` 에 넣음 |
| R-J13 | J-D3 임시 문에서 단계를 모르는(null) 대상은 「단계」 잠금 — J3 뒤 not null 이라 생기지 않지만 앱이 먼저 배포된 사이엔 어드민만 바꿈 | 의도(닫힌 쪽으로 실패) |
| R-J14 | 청소 직원 목록은 이제 어드민 · 매니저 단계도 들어가지만 「미신청」 거르기는 아직 역할(아르바이트) 기준 | **해소(J3c)** — 소속 팀 종류(현장)로 서버 한 곳에서 거른다(팀 없음 = 빠짐, 고용 형태 필요 없음). apply-check `rj14_no_team_active` · `rj14_not_applied_pool` |
| R-J15 | 운영자 · 단계 null 판정이 앱과 DB 에서 조금 다르다(앱은 단계 null 이면 키 없음, DB 는 운영자 + 활성 멤버면 모든 키) | 닫힌 쪽(앱이 더 좁음). J3 뒤 `tier not null` 이라 단계 null 은 생기지 않는다 |
| R-J16 | 초대 코드와 `setMemberRole` 의 운영자 처리 차이(J-D3 임시 문) | **해소(J3c)** — 초대 코드 · 역할 바꾸기가 같은 `rolesAssignableBy(actorRankInOrg)` (운영자 포함). 단계 고르기 화면은 J5 |
| R-J17 | 운영 순서상 앱 배포와 J3a 실행 사이 몇 분은 앱(단계) · DB(역할 + 개인 부여) 판정이 다르다 | 몇 분 · 화면이 열리거나 닫히는 정도(DB 쓰기는 DB 판정). Haru 현장 관리자 스크립트를 **앱 배포 전에** 돌려 그 2명이 그 사이 급여 화면을 잃지 않게 했다(07 순서) |
| R-J19 | 새 `member_can_receive` 는 `has_tier_capability` 의 「자기 자신만」 검사(`auth.uid()` 가 null 이거나 본인)를 물려받는다 — 로그인 사용자로 부르면 받는 사람이 부른 사람 하나로 줄어든다 | 실행 권한 service_role 만 그대로 유지 · 서비스 키로만 부른다(`notify_staff` · `can_take_call` 모두 service role) — 권한을 넓히지 않는다 |
| R-J20 | 정책 삭제로 숙소 · 방을 개인 부여로 직접 쓰던 사람이 그 길을 잃는다 | 07 「0-J J3」 실제 실행 전 확인 쿼리(살아 있는 `property_room_manage` 부여 수만) — 0 이 아니면 사용자 확인 |
| R-J18 | J5 에서 단계를 직접 바꾸는 화면이 생기면 「읽은 뒤 다른 사람이 단계를 바꿈」 을 막을 값이 필요 | **해소(J5 DB, 2026-12-11)** — 새 RPC `change_member_tier(…, p_expected_tier)` 가 다르면 `stale`. `apply_membership_change` 는 역할 바꾸기용으로 그대로 |
| R-J21 | 마지막 어드민 트리거는 `memberships` 가 바뀔 때만 센다 — 유일한 실제 어드민을 나중에 운영자로 켜면(`platform_admins.is_active`) 실제 어드민 0 인 회사가 생긴다 | **해소(J5 DB, 2026-12-11)** — 트리거 `platform_admins_keep_real_admin` 이 운영자 켜기를 `last_owner` 로 막음(「맨 위 한 명」 칸은 만들지 않음, 결정 8) |
| R-J22 | 어드민 단계가 운영자뿐인 회사에서는 어떤 어드민 변경도 막힌다(실제 어드민 0 → `last_owner`) | 의도(어드민 없는 회사를 만들지 않음) — 실제 어드민을 먼저 세운다. **적용 전** apply-check `orgs_without_real_admin` = 0 이어야 한다(목록 `orgs_without_real_admin_list`) |
| R-J23 | 지원 보기 세션은 역할이 owner 라(세션 · `session.ts`) 세션 역할로 owner 만 보는 곳(활동 로그 IP 보기 · 급여 승인자 바꾸기 화면)이 지원 보는 사람을 대표처럼 본다 | **해소(J3c)** — 어드민 전용 읽기는 멤버십 단계(`isOrgAdminTier`)로 보고 지원 보기는 단계가 없어 늘 false. 예전 설명: **J3c 전부터** 있던 것 — 쓰기는 미들웨어가 막지만 IP 보기가 열릴 수 있다. 사용자 확인 뒤 별도 조각(지원 보기 금지 · 세션 역할 대신 DB 역할) |
| R-J24 | 청소 「미신청」이 소속 팀 종류를 따른다 — 현장 역할인데 사무 팀에 있는 사람 · 팀 없는 사람은 빠지고, 사무 역할인데 현장 팀에 있는 사람은 들어간다 | 근무 유형의 뜻(§3-5) 그대로. 운영 반영 전 `rj14_no_team_active` · `rj14_not_applied_pool` 의 예전만 · 새만이 0 이 아니면 사용자 확인 |
| R-J5 | **(기존 문제 · 보안 남은 작업 후보 · 2026-12-10 확인: 운영은 이미 anon EXECUTE 없음 — 로컬 · 마이그레이션 기록에만 남음)** `has_capability` 에 anon EXECUTE 가 있고 anon 은 `auth.uid()` 가 null 이라 「자기 자신만」 검사를 건너뛴다 — 회사 · 사람 uuid 를 알면 로그인 없이 그 사람의 멤버십 · 권한 여부를 물어볼 수 있다(J1 이 만든 것 아님 · J1 은 바꾸지 않음) | **J6b 에서 회수(2026-12-14, 0104 — 로컬 적용, 운영은 원래 없음)**. 확인: 앱 · 스크립트 `rpc("has_capability")` 0곳 · 부르는 정책은 로그인 업무 표뿐(05 「0-J J6b」). 새 `has_tier_capability` 는 처음부터 anon · public 실행 없음 |
