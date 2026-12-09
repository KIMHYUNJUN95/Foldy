# 17f · 0-J 2차 역할 구조 제품화 — 상세 설계

> 상태: **설계 컨펌(2026-12-09) — 결정 7개 끝(방향 3 · J-D1~D4).** 구현은 G2 · G3 운영 반영 뒤 `pms-build`.
> 진행표: `docs/planning/22-pms-productization-workflow.md` 「0-J」 · 결정: `docs/planning/01-decision-log.md` 2026-12-09 「0-J 2차」.
> 권한 바닥: `src/config/capabilities.ts` · `docs/engineering/05-rls-permissions.md` · 0-G 설계 `17e-0G.md`(G-D8 어드민 규칙).

## 1. 한 장 요약

지금 회사 역할 7개(`owner` · `senior_managing_director` · `office_admin` · `cs_staff` · `field_manager` · `staff` · `part_time_staff`)는
**우리 회사 조직도**다. 다른 숙소 회사는 「CS 팀」이 없거나, 청소를 외주로 주거나, 정직원만 있다. 역할에 **세 가지가 섞여 있다**:

| 섞인 것 | 지금 | 바꾼 뒤 |
| --- | --- | --- |
| 단계(누가 누구를 관리하나) | 역할 이름 | **고정 3단계** 어드민 · 매니저 · 스태프 (제품 공통) |
| 일 구분(무엇을 하나) | 오피스 · CS · 현장 역할 | **회사가 이름 붙여 만드는 권한 묶음**(권한 키 템플릿) |
| 고용 형태(급여 · 근태 방식) | `part_time_staff` · `staff` = 시급 | **고용 형태**(정직원 · 아르바이트) — 이미 있는 `employment_type_history` 로 |

사용자 결정(2026-12-09): ① 고정 3단계 + 회사별 묶음 ② 아르바이트를 고용 형태로 분리 ③ G2 계속 · 설계 먼저 · 구현은 G2 · G3 뒤.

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

### 3-1. 단계 (제품 공통 · 고정)

| 단계 | 뜻 | 권한 기본 |
| --- | --- | --- |
| **어드민** | 회사 전체 책임 | 모든 키(G-D8 그대로 — 예외 `suggestion.manage_any`) · 막기 무시 · 사용자 관리 · 설정 · 급여 |
| **매니저** | 팀 · 업무 관리 | 관리자 웹 · 남의 것 처리 · 묶음이 정한 영역 |
| **스태프** | 현장 · 본인 업무 | 모바일 · 본인 것 · 묶음이 정한 영역 |

- 단계는 **관리 순서만** 정한다: 어드민만 어드민 · 매니저를 바꾸고, 매니저는 스태프까지(결정 J-D3).
- 「회사의 맨 위 한 명」(결제 · 회사 삭제 · 넘기기)이 따로 필요한지는 결정 J-D1.

### 3-2. 권한 묶음 (회사별 · 데이터)

- 새 표 `role_templates(id, organization_id, name, tier, description, sort_order, created_by, …)` + `role_template_capabilities(template_id, capability)`.
- 이름은 **회사가 쓴 데이터**(「청소 팀」「프런트」) — i18n 키가 아니다. 회사가 쓴 말 그대로 보이고, 회사 안에서만 보인다.
- `memberships.role_template_id`(선택). 한 사람 = 단계 1개 + 묶음 0~1개 + 개인 부여 · 막기.
- 판정 = `단계 기본값 ∪ 묶음 키 ∪ 개인 부여 − 개인 막기`(어드민은 막기 무시 — 지금 규칙 그대로). `capability_roles` 는 `capability_tiers(capability, tier)` 로.
- 묶음을 고치면 그 묶음 사람 모두에게 바로 적용된다. 고친 사람과 무엇이 바뀌었는지는 활동 로그에 남긴다.

### 3-3. 고용 형태

- 정답은 이미 있는 `employment_type_history`(hourly · salaried, 날짜별). 역할에서 「시급이냐」를 읽는 곳(`isHourlyRole` · 연차 기준 SQL)을
  모두 이것으로 바꾼다. 화면 이름: 정직원 / 正社員 / Full-time · 아르바이트 / アルバイト / Part-time.
- 초대 · 사람 추가 때 단계 · 묶음과 **따로** 고른다. 「아르바이트 매니저」가 가능해진다.
- 청소 배정 시작 시각(아르바이트 9:45 · 그 밖 9:00)은 우리 회사 규칙이다 → J-D4: **근무 조건은 지점(현장)마다 · 근무 유형(현장 출근 / 사무)마다
  다르므로 어드민 또는 매니저가 정한다.** 고용 형태에서 시각을 읽지 않는다 — §3-5.

### 3-4. 공지 대상 · 팀

- `announcements.target_roles` → 대상 = 단계 · 묶음 · 고용 형태 중 고름(지난 공지는 옮김 규칙으로 바꿔 둠).
- 팀 종류 기본값(`default_team_kind_for_role`)은 묶음에 「기본 팀」을 두고 거기서 가져온다.

### 3-5. 근무 조건 (J-D4, 사용자 2026-12-09)

- 사용자: 「현장마다 지점마다 달라서 어드민 또는 관리자가 정할 수 있도록 하자. 현장 출근이랑 사무직 직원은 근무 시간이랑 조건이 다르니까.」
- 근무 조건(시작 시각 · 근무 시간 등)은 **지점(현장) × 근무 유형(현장 출근 · 사무)** 으로 회사 데이터에 둔다. 근무 유형은 이미 있는 팀 종류
  (`teams` field · office)와 맞춘다 — 역할 · 고용 형태와 따로다.
- 정하는 사람: 어드민 · 매니저(새 권한 키 하나, 예 `work_conditions.manage` — 어드민 기본 · 매니저 기본, 개인 부여 가능).
- 청소 배정 시작 시각은 이 값을 읽는다. Haru 는 지금 값(아르바이트 9:45 · 그 밖 9:00)을 같은 결과가 나오게 지점 · 근무 유형 값으로 옮긴다.
- 지점이 무엇인지(건물 묶음 · 근태 사이트 `attendance_sites` · 새 표)는 J1 조사에서 정해 이 절에 적는다.

## 4. Haru(고객 1번) 옮기기 — 권한이 하나도 바뀌지 않게

| 지금 역할 | 단계 | Haru 묶음 (회사 데이터로 만듦) | 고용 형태 |
| --- | --- | --- | --- |
| owner · senior_managing_director | 어드민 | 없음 | 그대로(employment_type_history) |
| office_admin | 매니저 | 「오피스」 = 지금 office_admin 기본 키 | 그대로 |
| cs_staff | 매니저 | 「CS」 = 지금 cs_staff 기본 키 | 그대로 |
| field_manager | 매니저 | 「현장 관리」 = 지금 field_manager 기본 키 | 그대로 |
| staff | 스태프 | 「스태프」 = 지금 staff 기본 키 | 그대로 |
| part_time_staff | 스태프 | 「아르바이트」 = 지금 part_time_staff 기본 키 | 그대로(hourly) |

- 묶음 이름은 Haru 데이터로만 들어간다(코드 · 시드에 없음). 다른 회사는 이 묶음을 보지 못한다.
- **같은지 확인**: 옮기기 SQL 이 Haru 멤버마다 「옮기기 전 키 집합 = 옮긴 뒤 키 집합」을 비교하고, 하나라도 다르면 멈춘다(0-G ② 와 같은 guard 방식).
- 새 회사는 빈 상태로 3단계만 쓴다. 시작용 묶음을 줄지는 결정 J-D2.

## 5. 조각 (확장 → 바꾸기 → 정리)

| 조각 | 내용 | 모델 | 운영 위험 |
| --- | --- | --- | --- |
| **J1 DB 확장** | `tier` 칸 · 묶음 표 2 · `capability_tiers` · RLS(회사 칸) · `has_capability` 새 판정(옛 역할과 결과가 같은지 테스트) | Opus | 없음(덧붙이기만) |
| **J2 Haru 옮기기 SQL** | 묶음 5개 만들기 · 멤버마다 tier · 묶음 넣기 · 키 집합 같은지 guard | Opus | 사용자 대시보드 |
| **J3 앱 판정** | 세션 · `isOrgTopAdmin` → 단계 · `isHourlyRole` → 고용 형태 · 청소 시작 시각 → 근무 조건(§3-5) · 순서 규칙(마지막 어드민 · 보호 대상 · 줄 수 있는 단계) · 초대 코드 | Opus | Haru 확인 |
| **J4 RLS 30개** | 역할 직접 보기 → 권한 키(필요하면 새 키) · 공지 대상 | Opus | Haru 확인 |
| **J5 화면(시안 먼저)** | 사람 화면: 단계 · 묶음 · 고용 형태 고르기 · 설정 › 권한 묶음 편집(PC + 모바일 3폭) · 공지 대상 고르기 | Sonnet · Opus 리드 | 새 캔버스 시안 → 컨펌 |
| **J6 정리** | `organization_role` enum · `capability_roles` · `has_org_role` · 역할 i18n 키 삭제 | Opus | 마지막 |

## 6. 남은 결정 (사용자)

| # | 질문 | 추천 |
| --- | --- | --- |
| J-D1 | 결제 · 회사 삭제 · 맨 위 넘기기를 할 「맨 위 한 명」을 어드민 안에 따로 둘까 | **결정: 둔다** — 어드민 중 한 명에 표시, 넘기기 가능(마지막 owner 보호를 여기로) |
| J-D2 | 새 회사에 시작용 묶음을 미리 줄까 | **결정: 준다** — 「청소」「프런트 · CS」「사무」 3개 예시, 지우고 고칠 수 있음 |
| J-D3 | 매니저가 사람을 관리할 수 있나 | **결정:** 스태프만 추가 · 수정 가능(사용자 관리 키가 있을 때), 어드민 · 매니저는 어드민만 |
| J-D4 | 청소 배정 시작 시각(아르바이트 9:45 · 그 밖 9:00) | **결정(사용자 안):** 지점 × 근무 유형(현장 출근 · 사무)별 근무 조건, 어드민 · 매니저가 정함 — §3-5 |

## 7. 위험

| # | 위험 | 막는 법 |
| --- | --- | --- |
| R-J1 | 옮긴 뒤 Haru 누군가의 권한이 바뀜 | J2 guard(키 집합 비교) · J3 · J4 마다 Haru 세 계정 확인 |
| R-J2 | 역할을 보는 곳을 빠뜨림 | J6 전에 enum 을 지우면 빌드 · 마이그레이션이 깨져 드러남 — 남은 사용처 0 확인 뒤 삭제 |
| R-J3 | 묶음 편집이 너무 많은 사람에게 한꺼번에 영향 | 편집 화면에 「이 묶음을 쓰는 사람 N명」 · 활동 로그 |
| R-J4 | 역할 바뀌면 개인 부여 해제(`apply_membership_change`) 규칙 | 단계 · 묶음 바꿀 때도 같은 규칙을 둘지 J1 에서 정함(추천: 단계 바뀔 때만 해제) |
