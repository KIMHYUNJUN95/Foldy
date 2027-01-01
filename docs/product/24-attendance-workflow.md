# Attendance / 근태 Workflow

## 출퇴근 QR 판독 (2026-12-22)

미리보기는 원본을 유지한다. 판독은 초당 최대 10번 한다. 먼저 전체 영상을 긴 변 최대 640px로 줄여 읽는다. 인식하지 못하면 다음 프레임에서 같은 크기의 중앙 영역을 원본 해상도로 읽는다. 이후에도 실패하면 두 방식을 번갈아 쓴다. 원본의 긴 변이 640px 이하이면 전체 화면만 읽는다. 영상 시각이 같거나 화면이 숨겨져 있으면 새 판독을 건너뛴다. Worker에 한 번에 한 장만 보내고 오류가 나거나 2초 동안 응답하지 않으면 같은 jsQR을 화면 쪽에서 불러와 처리한다. 닫은 뒤 도착한 결과는 제출하지 않는다. QR 토큰 확인과 출퇴근 기록 규칙은 그대로다.

`scripts/dev/mobile-qr-worker-check.mjs`는 1920×1080 영상 중앙에 96~420px 크기의 합성 QR 7종을 넣어 두 경로에서 두 프레임 이내에 인식하는지 확인한다. 실제 기기에서는 어두운 곳과 작은 인쇄물, 권한 거절 후 다시 시도, 앱 전환 후 복귀를 확인한다.

## 이른 출근 막기 (2026-12-17 확정 · 구현 · 운영 반영 끝)

시안: `https://claude.ai/artifact/DvMCaUMz1jhZTdT6Q4XmC3`. 정한 처음 출근 시각보다 이르면 출근을 찍지 못한다. **회사 설정이며 기본은 꺼짐** —
끈 회사(설정 줄이 없는 회사 포함)는 이 기능이 없던 때와 화면 · 서버 동작이 똑같다.

**기준 시각(그날 처음 출근 시각) — 판정은 `src/lib/attendance-first-start.ts` 한 곳**

| 순서 | 값 | 출처(`first_start_source`) | 화면 이름 |
| --- | --- | --- | --- |
| 1 | 그날 근무 신청 시각(취소 제외) | `application` | 근무 신청 기준 |
| 2 | 그날 배정 담당이 정한 그 사람의 시작 시각 | `assignment` | 배정 기준 / 割り当て基準 / From assignment |
| 3 | 근무 조건(소속 지점 → 회사, 팀 종류) | `work_conditions` | 근무 조건 기준 |
| 4 | 09:00 | `default` | 기본값 |

출근 늦음 알림 · 내 일정 · 출근 막기가 같은 판정을 쓴다. 취소한 신청의 시각은 셋 다 쓰지 않고, 배정 담당을 고르는 순서도 같다
(2026-12-17 결정 — 내 일정을 출근 기준에 맞춤. 늦음 알림 결과는 그대로). 「알리기 시작」(알림)과 「봐주는 시간」(늦음 표시)은 다른 값이다.

**설정** — 표 `attendance_org_settings`(회사마다 한 줄, 쓰기는 서버만, `attendance.settings`): 켜짐(꺼짐) · 몇 분 전부터(1) · 봐주는 시간(0).
근무 조건이 비어 있어도 켤 수 있고, 09:00(`default`)로 막히는 재직자 수와 이름을 노란 안내로 보여 준다.

**막는 규칙**
- 여는 시각 = 기준 시각 − 「몇 분 전」(그날 00:00 보다 앞으로 가지 않음). 회사 운영 시계(`attendanceOperatingClock`)의 **분**이 여는 시각 이상이면 허용.
- `submitAttendanceScan` 의 **출근만**. 로그인 없이 기억된 기기도 같다. 퇴근 · 휴게 · 관리자 수동 입력 · 정정 승인은 막지 않는다.
- **그날 첫 출근만** 막는다. 같은 날(운영일) 무효가 아닌 근무가 이미 있으면 다시 출근할 때는 막지 않는다(2026-12-17 결정).
- 신청 없는 날 · 쉬는 날도 같은 순서로 막는다. 어드민 예외 · 우회 버튼은 없다.
- 거절(`too_early`)은 지난 근무를 `abandoned` 로 넘기는 일과 위치 확인보다 먼저다. 거절된 시도는 아무 근무 기록도 바꾸지 않고 시도 기록만 남긴다.
- 기준 시각이나 설정을 읽지 못하면 출근을 **허용**하고 오류를 로그로 남긴다(장애로 일을 못 시작하는 쪽이 더 나쁘다).

**저장** — 켜진 회사의 출근은 `attendance_sessions.first_start_minutes` · `first_start_source` 를 함께 남긴다. 나중에 근무 조건을 바꿔도 지난 표시가
바뀌지 않는다. 꺼진 회사 · 수동 입력 · 읽기 실패는 null.

**늦음 표시** — 출근 분 − 기준 분이 1 이상이고 「봐주는 시간」보다 크면 「N분 늦음」(N 은 기준 시각부터 센 전체 분). 그날 그 사람의 첫 근무에만. 급여 계산은
바뀌지 않는다. 저장된 기준이 없으면 오늘은 지금 판정으로, 지난날은 비워 둔다(켜기 전 날을 늦음으로 만들지 않는다).

**정정 요청** — 기준보다 이른 시각도 보낼 수 있다. 요청한 출근 시각이 기준 시각보다 이르면 「기준보다 일찍 / 基準より早い / Earlier than start」 배지와 안내를
보여 준다(저장된 기준 → 없으면 그 날짜의 판정). 출근 시각을 바꾸지 않은 요청(퇴근만 정정)과 꺼진 회사는 배지가 없다.
현장이 없는 요청은 승인할 수 없고, 관리자에게 그 이유를 보여 준다(`correction_site_required`).

## 근무 기록·급여 월 이동 (2026-12-17)

이전 달·다음 달 버튼과 가운데 월 선택 버튼, 펼친 월 목록의 각 항목은 누르는 영역이 겹치지 않도록 44px 이상으로 맞춘다. 제목과 월 이동기가 한 줄에 들어가지 않으면 이동기를 다음 줄 오른쪽에 둔다. 좁은 화면에서 이전 연도의 긴 영어 월 이름을 표시해도 다음 달 버튼을 누를 수 있다. `scripts/dev/mobile-attendance-layout.mjs`에서 근무 기록·급여 두 화면의 한국어·일본어·영어를 320·390·600·1024px로 확인한다.

## 출퇴근 QR 재시도 (2026-12-16)

카메라 권한을 받은 뒤 영상 재생이 실패하면 스캔을 시작하지 않고 영상 트랙을 닫는다. 다시 찍기 버튼으로 카메라와 위치를 새로 요청할 수 있다.

화면 종료 후 카메라 권한이 허용돼도 받은 영상 트랙을 즉시 닫고 스캔을 시작하지 않는다. 다시 찍거나 QR 링크에서 재시도하면 위치를 새로 요청한다. 제출 시 그 시도의 위치 결과를 기다리며 이전 시도의 응답은 무시한다.

Status: live multi-slice attendance domain. The original 2026-06-17 design port is now backed by real
GPS + QR clock-in/out, breaks, self history, correction requests/status, self pay view, notifications,
transport-reimbursement backend, roster, and the admin attendance/payroll/transport dashboard slices.
The authoritative technical as-built log is
`docs/engineering/11-attendance-payroll-technical-design.md`. UI copy for the shipped surfaces is
dictionary-backed in ko/ja/en; new attendance UI must keep that contract.

Annual leave is implemented as a separate attendance-adjacent workflow for salary-based regular
employees. The source-of-truth contract is `docs/product/26-annual-leave-workflow.md`.

**출근자 명단(`/mobile/attendance/roster`) 구현 완료 (2026-06-24):** 관리자 역할이 당일(혹은 과거 날짜)의
실제 출근자를 실시간으로 조회할 수 있으며, 전화 연결 기능 포함.

**관리자 근태 대시보드 구현/하드닝 (2026-07-02):** `/admin/attendance` overview, review queue,
payroll, transport, wage management, and staff detail slices are wired to real server data. Overview KPI
counts are sourced from the same queue/payroll/transport helpers as the detail pages; the correction
card renders recent open requests instead of an empty state; correction approval preserves separate
clock-in and clock-out site values; future hourly-rate replacements keep the client history consistent
with server-side delete/replace behavior. The admin console now uses one shared top month picker in the
attendance subnav; overview, queue, payroll, transport, wage management, and staff detail share the same
`?ym=YYYY-MM` context instead of rendering separate page-level month controls.

**관리자 근태 정산 안전 하드닝 (2026-07-03):** manual session create/update, correction approval,
invalidate/restore now validate `clock_out_at > clock_in_at`, handle overnight sessions by anchoring
clock-out to the next Tokyo day when needed, and block edits against finalized user-months. Session-less
exception approvals now create the missing completed attendance session instead of only approving the
request. Correction approve/reject and transport review updates are guarded by current status to prevent
two-admin race conditions. Payroll/transport admin lists include active members plus inactive members who
have month sessions, snapshots, or transport reports, so resigned staff do not disappear from accounting
views. Review queue and date-picker labels are locale/Tokyo-timezone based.

**수기 근무 입력 UI (2026-07-10):** the review queue (`/admin/attendance/queue`) toolbar has a **"근무 추가"**
button opening a manual work-session modal (`ManualSessionModal`): staff · date · clock-in · optional
clock-out · **free-text work location** · reason. This covers off-site work and forgotten clock-ins —
`createManualAttendanceSession` now accepts a free-text `manual_location` instead of requiring a registered
site (a site is no longer mandatory; a location or a site is). The typed location is stored on the session
(`attendance_sessions.manual_location`) and shows in the "근무 위치" column of per-user payroll PDF/Excel
exports (falling back to the registered site name). Once the manual session exists, base pay and any
attendance allowances for that date apply automatically. A `daily_fixed` attendance allowance also applies
to an hourly worker even on a date with **no** session at all (off-site / unrecorded shift); `hourly_extra`
still needs recognized minutes, so it requires a session (clocked or manually entered).

**관리자 근태 배지/집계 경량화 (2026-07-03):** attendance subnav badges now use a dedicated lightweight
stats helper instead of calling the full overview aggregation from every attendance subpage. Overview
still loads detailed KPI/sample data, but queue/payroll/transport/wages/roster/staff-detail pages no
longer trigger the payroll/transport full fanout just to render badges. Correction request site labels are
batch-loaded once per request list instead of doing per-row site lookups.

**관리자 근태 상태/URL 정합성 보강 (2026-07-03):** overview → queue links now preserve the selected
`?ym=YYYY-MM`, including direct session deep links, so past-month rows open in the matching queue month.
The correction queue only loads open requests (`requested` / `in_review`) and removes a request from the
client list after approval/rejection. Transport submitted-total KPI excludes draft/rejected/
changes-requested reports and recalculates from the current client rows after review actions.
Transport `changes_requested` is treated as a worker-owned correction state: desktop admin panels no
longer expose approve/reject/request-fix buttons until the worker resubmits the report, while staff
detail labels show the same `보완 요청` status instead of falling back to `미제출`.
Follow-up hardening keeps the selected month context on overview → payroll/transport links, staff-day
→ queue links, and wage-panel → staff-detail links. The overview transport card now shows the real
missing-receipt count from reimbursement items instead of a placeholder `0`, and its note uses that
same count. Bulk queue actions run in parallel; if some rows fail, the toast stays open until dismissed
and lists the first failed staff/date targets. Payroll finalization uses the shared admin reason modal
with finalization-specific copy, while reopen keeps the required-reason flow.

**관리자 근태 패널 접근성 보강 (2026-07-03):** the attendance console side panels keep their existing
visual design, but now share an accessibility hook for behavior: `Esc` closes the open panel, body scroll
is locked while a panel is open, focus moves into the panel on open, and focus returns to the previously
focused element on close. Nested reason modals/lightboxes keep priority so pressing `Esc` does not close
the parent panel underneath them.
Close/previous/next aria labels in attendance admin panels and receipt focus view are dictionary-backed
in ko/ja/en; urgency chips use the dedicated localized `tagUrgent` label instead of parsing a KPI
sentence.

**관리자 출근자 명단 추가 (2026-07-02):** `/admin/attendance/roster`는 첨부된 desktop roster handoff의
상단 일자 선택기, 캘린더 팝오버, 요약 카운트, 상태별 그룹 테이블, 빈 상태 구조를 관리자 콘솔 안에 포팅한
일 단위 명단 화면이다. 데이터는 모바일 `/mobile/attendance/roster`와 같은 `getAttendanceRoster`
헬퍼를 사용하므로 모바일 출퇴근/휴게 기록과 100% 같은 출처를 본다. URL은
`/admin/attendance/roster?date=YYYY-MM-DD`이며 Tokyo 오늘, 미래 날짜, 90일 이전 날짜 clamp 규칙을
모바일과 맞춘다. 오늘 날짜 조회 중에는 클라이언트가 10초마다 조용히 재조회해 실시간 감지에 가깝게
현재 출근자/휴게자 변화를 반영하고, 상단 갱신 시각 표시는 1초 단위로 현재 Tokyo 시각을 갱신한다.
열린 휴게가 있는 직원은 휴게 컬럼에 `휴게 N분` 형태의 현재 휴게 경과 시간을 1초 tick 기준으로
재계산해 보여주며, 상태 컬럼의 `휴게 중` 칩은 별도로 유지한다.
정정·무효·급여 반영 변경은 여전히 검토 목록에서 처리하고,
명단은 조회 중심의 운영 표면이다. 날짜 선택은 근태 subnav 우측의 상단 일자 선택기 하나로
통합하고, 명단 본문 내부에는 별도 캘린더를 두지 않는다.
단, 전화 연결 버튼은 모바일 roster에서만 제공한다. PC 관리자 콘솔의 `/admin/attendance/roster`는
전화 컬럼/`tel:` 버튼을 노출하지 않는다.

**수당(시급) 화면 Excel/PDF 내보내기 구현 (2026-07-14):** `/admin/attendance/wages` 사이드 패널의
비활성(disabled) 스텁 내보내기 버튼을 제거하고, 툴바에 공용 `<AdminExportButtons>`
(`src/components/admin/shared/admin-export-buttons.tsx`)를 신설했다. 신규 서버 액션
`exportAttendanceWagesWorkbook()` / `exportAttendanceWagesReport()`(`src/app/admin/attendance/actions.ts`)는
기존 급여(payroll) export와 동일한 `attendance_payroll_admin`/`owner` 권한 게이트를 쓴다. 산출물은
2시트 구성: (1) 직원별 요약 — 직원/고용형태/현재 시급/적용 시작일/이력 단계 수, (2) 시급 이력 상세 —
직원/시급/적용 시작일/적용 종료일/사유. 어드민 콘솔 공용 그린 렛저 템플릿
(`src/lib/admin-table-workbook.ts` / `admin-table-report.ts`)을 통해 렌더링되며, 근태 급여·교통비
내보내기는 이번 변경 이전에 이미 같은 공용 톤을 쓰고 있어 변경 없음. i18n: `attendanceConsole.wageColTo`
신규 추가(ko/ja/en).

## Design source

Ported from `Attendance Module v2.html` (high-fidelity handoff). Same ivory + deep-ink-navy tokens as
the rest of the app, plus attendance status hues (open / done / warn / info / invalid / danger) and a
monospace face for the live timer.

## Implementation (2026-06-17)

The first implementation began as a frontend design port, but the current attendance product is no
longer frontend-only. Routes are gated like every mobile route (auth + org context), and the shipped
clock, break, correction, payroll, roster, transport, and admin-review flows use server-side
organization-scoped data.

- Scope under `.att` in `src/components/attendance/attendance.css` (1:1 CSS port); icons in
  `att-icons.tsx`; the live-timer ring gradients in `AttRingDefs`.
- Nav entry `attendance` (`근태` / `勤怠` / `Attendance`, `Clock` icon) added to
  `mobileSidebarNavigation` (side menu + bottom-bar editor pool), `routeAccess`, and the shell
  launcher (`NAV_GLYPHS.attendance`). Reached from the side menu / "추가" launcher / a pinned tab.
- **Integration choice:** the design's own 5-tab bottom bar (홈/이력/출퇴근/급여/내정보) is **not**
  rendered — it would clash with the app's global bottom nav. The home content's large clock button is
  the primary action instead, so no designed element is lost. **이력 is now built (Step 5, 2026-06-17)**
  as new UI in the existing `.att` token language (the v2 handoff had no 이력 frame). **급여 is now built
  (Step 10, 2026-06-18)** as new UI too (self monthly hourly expected-pay, `/mobile/attendance/pay`); 내정보
  remains unbuilt. The home shows **이력** + **급여** shortcut entry rows (`entryList`) in **all three
  states (idle / open / break)** — placed below the primary clock-in/out + break action buttons so the
  main action is always visually dominant. (2026-06-23)
  - **Transportation reimbursement entry (implemented 2026-06-26):** **교통비 제출** 백엔드 구현 완료. DB schema (3개 테이블), query layer, server actions, storage policy 적용됨. 진입 경로는 attendance-home quick-entry 목록 내 **`시급 급여` 바로 아래 행**으로 확정. 프론트엔드 UI 연결(transport-statement.tsx mock 제거 및 실데이터 props 주입)은 진행 중. 상세 구현: `docs/engineering/11-attendance-payroll-technical-design.md` "As-built — Transport Reimbursement Backend (2026-06-26)".
  - **Amount privacy toggle (eye icon):** the pay card amounts (예상 총 급여, 근무 인정 시간 / 근무일, and
    the daily 일급 column) can be hidden via the eye button. The hide effect uses **transparent text +
    `text-shadow` blur**, NOT `filter: blur()` — on iOS Safari a `filter: blur()` on text inside the
    `overflow: hidden` pay card clips its blur halo into a hard rectangle / white hairline (reported
    artifact). The text-shadow approach obscures cleanly with no edge box. Shadow color follows the card
    variant (ink on the light `--expected` card, white on the dark `--final` card). See
    `src/components/attendance/attendance.css` (`.entryrow__val.masked`, `.paycard.hide .pc__amt`,
    `.paycard.hide .pc__v`). (2026-06-22) **기본값은 가려진 상태(hidden)이며 사용자의 마지막 선택을
    `localStorage` (`stayops:attendance:pay-amount-visible`, `"1"` = shown / `"0"` = hidden) 에
    영속화한다 — 탭을 닫았다 다시 열어도 마지막 상태가 복원된다. `attendance-home`의 시급 급여 행과
    `/mobile/attendance/pay` 페이지가 같은 localStorage 키를 공유하므로, 한쪽에서 풀면 다른 쪽도 풀린
    채로 진입한다. SSR 안전: 첫 렌더는 항상 hidden으로 고정되고, `useEffect` 이후에 클라이언트에서
    저장된 값을 읽어 갱신한다 (hydration mismatch 없음). 구현 훅: `src/lib/use-persistent-toggle.ts`.
    (2026-06-23)

Screens:

- `/mobile/attendance` — **home (ring hero)** → `attendance-home.tsx`. 공통 로딩이 끝나면 별도 대기 없이 곧바로 본문을 표시한다.
  Renders the three
  states: **출근 전 (idle)** · **근무 중 (open)** · **휴게 중 (break)**. The live
  ring (navy = working, amber = break), info strip (장소/시각, 휴게 합계/횟수), clock-in/out + break
  buttons, and method chips (GPS+QR / Wi-Fi 준비중). User name + today's date are real (from the
  session); the live clock starts at the server render time. The clock button links to the capture flow. The **이력
  (history)** and **급여 (pay)** shortcut entry rows appear below the primary action buttons in **all
  three active states** (idle, open, break) so users can navigate to those screens without clocking
  out. **교통비 제출** 백엔드 구현 완료 (2026-06-26) — DB schema, query layer, server actions, storage policy. UI 연결 진행 중.
- `/mobile/attendance/history` — **own attendance history (Step 5, 2026-06-17)** → `attendance-history.tsx`.
  New self-view screen: today summary (세션/근무/휴게) + the user's own session list (date, 출근/퇴근
  time + site, status/검토/수동 chips, 근무·휴게 totals); a card opens a **detail bottom sheet** (shared
  drag-dismiss) with in/out detail, methods, break rows, and an abnormal/review marker. Data is
  strictly self-scoped server-side (`src/lib/attendance-history.ts`).
- `/mobile/attendance/capture` — **clock-in capture** → `attendance-capture.tsx`. QR scan view (corner
  frame, scan line, GPS chip) + the three **result sheets**: **성공 (출근 완료 + recap)**, **반경 밖
  (거리 게이지 138m)**, **위치 권한 거부** (`?result=`). Result sheets are portaled to `<body>` (the
  shell scroll container's `transform` traps `position: fixed`). **Scope (2026-06-22 fix):** because the
  sheet is portaled out of the page tree, its `BottomSheet` carries the `att` class (`className="att
  att__result-sheet"`) — all attendance result-sheet CSS is scoped under `.att`, so without it the
  portaled content rendered unstyled (giant intrinsic-size SVG icons, no recap layout). Tapping the
  scanner simulates a successful scan (prototype).
- `/mobile/attendance/correction` — **correction request form** → `attendance-correction-form.tsx`
  (reason chips · desired in/out time · site · memo · photos, fixed submit bar). From `Attendance
  Correction Request.html`. **Wired (Step 6, 2026-06-17):** controlled form → `createAttendanceCorrectionRequest`
  (self-only, current/previous Tokyo month only, ≤5 photos via `attendance-corrections/`); optional
  `?sessionId=` ties it to a session, else it's a session-less exception request (capture failures reach
  it). Desired-site uses a shared drag-dismiss picker.
- `/mobile/attendance/correction/status` — **request status** → `attendance-correction-status.tsx`,
  four states (**요청됨 / 검토 중 / 승인 / 반려**) with a 3-step timeline, request recap, reviewer
  comment, and 다시 요청. Data-driven from `?id=` (or latest), self-scoped; admin approve/reject now
  updates the request status and, for linked sessions, applies approved authoritative values to the
  session with an audit row.
- `/mobile/attendance/roster` — **출근자 명단 (Wired, 2026-06-24)** → `attendance-roster.tsx`. 관리자
  전용 실시간 출근자 현황 화면. 접근 권한: `cleaningRecordViewerRoles` (owner, office_admin, cs_staff,
  field_manager) — 일반 staff / part_time_staff는 접근 불가이며, 권한 없으면 `/mobile/attendance`로
  리다이렉트. 진입 경로: `attendance-home.tsx` 홈 바로가기 목록 하단(시급 급여 아래)에 `출근자 명단`
  버튼이 표시되며 권한 없는 역할에게는 미표시.
  - **화면 구성** ①주간 스트립(가로 스와이프, 출근 기록 있는 날 하단 점 표시, 미래 날짜 비활성)
    ②선택 날짜 + "오늘" 태그 + 출근/퇴근 카운트 메타 ③캘린더 BottomSheet 날짜 선택 버튼
    ④요약 카운트(근무 중 / 퇴근 완료 / 검토 필요 / 무효) ⑤직원 카드 리스트(출근 시각 순)
    ⑥빈 상태(해당 날짜 기록 없음).
  - **직원 카드**: 아바타 + 이름 + 역할, 상태 chip, 사이트명, 출근/퇴근/휴게 타임 스트립, 전화 버튼.
  - **URL**: `/mobile/attendance/roster?date=YYYY-MM-DD`. `date` 없으면 Tokyo 오늘 날짜.
    미래 및 90일 이전은 오늘로 clamp.
  - **데이터 소스**: `attendance_sessions` JOIN `profiles` JOIN `memberships` JOIN `attendance_sites`
    JOIN `attendance_breaks`. 서버 컴포넌트가 렌더 시 실시간 로드.
  - **세션 상태 정의**:
    | statusKey | 조건 | 표시 색상 |
    |---|---|---|
    | `working` | clock_in ✓, clock_out ✗, 오픈 브레이크 없음 | green |
    | `on_break` | clock_in ✓, clock_out ✗, 오픈 브레이크 ✓ | amber |
    | `done` | clock_in ✓, clock_out ✓ | slate |
    | `needs_review` | review_state = `needs_review` | orange |
    | `void` | invalidated_at not null | red |

### 전화 기능 (출근자 명단)

출근자 명단의 직원 카드에는 전화 연결 버튼이 포함된다.

- **데이터 소스**: `profiles.phone_number` (가입 시 등록한 번호).
- **링크 방식**: `<a href="tel:{phone_number}">` — 네이티브 전화 앱 연결 (PWA 포함).
- **표시 조건**: 세션 상태가 `working` 또는 `on_break` **이며** `profiles.phone_number` 가 존재하는
  경우에만 카드에 전화 버튼을 렌더링.
- **숨김 조건**: `done` / `needs_review` / `void` 상태이거나 phone_number 가 null / 빈 문자열인
  경우에는 전화 버튼을 표시하지 않음. 퇴근 후 직원에게 업무 목적으로 전화하는 혼선을 방지하기 위한
  의도적 설계.
- **권한**: 전화 버튼은 출근자 명단 접근 권한(`cleaningRecordViewerRoles`)을 가진 관리자만 볼 수 있음
  (화면 자체가 권한 게이트됨).

### 「주 28시간」 칩 (자격외활동, 2026-10-23)

재류카드의 자격외활동이 「주 28시간」인 사람(유학 · 가족체재 등)은 **어느 날부터 세어도 7일 동안 28시간**을 넘으면 안 된다.
규칙 · 대상 · 계산은 `docs/product/41-residence-card-workflow.md` → 「주 28시간 경고 구현」.

- **관리자 웹** — 「출근자」 표 · 「급여」 표 이름 옆, 급여 오른쪽 패널(설명 한 줄), 직원 상세(이름 옆 + 설명 한 줄).
  「28시간 초과」(빨강) · 「28시간 근접」(24시간 이상, 노랑). 마우스를 올리면 가장 많았던 7일과 시간(「10/14~10/20 · 29시간 30분」).
  출근자는 그날까지 최근 일주일 안에 끝나는 7일 창, 급여 · 직원 상세는 그달 안에 끝나는 7일 창으로 판정한다.
- **모바일 출근자 명단** — 이름 옆 같은 칩.
- **본인 근태 홈** — 최근 7일이 24시간 이상이면 안내 한 장(퇴근 미기록 배너와 같은 모양, 초과면 옅은 빨강).
- 칩은 **`staff_documents.view`** 가 있을 때만 보인다(체류 자격을 드러내므로). 근태 화면 권한만으로는 안 보인다.
- 알림은 없다(막바지 일괄). 학교 장기 방학(1일 8시간)은 판정하지 않는다 — 관리자가 판단.

**Back buttons were removed from all attendance screens** (the global shell owns navigation). A
design-phase preview index existed during review and was **removed on completion**. Any remaining
`?state=` / `?result=` affordances are development-preview compatibility only and must not be treated as
the source of operational state.

## 재류카드 만료 — 칩 · 본인 안내 (2026-10-23)

- 관리자: 근태 개요의 검토 목록 · 출근자 명단 · 직원 상세 이름 옆에 빨간 칩 「재류카드 만료」(올리면 특례기간 안내). 출근자 명단은 `attendance.manage` 일 때만,
  개요 · 직원 상세는 그 화면 특권 판정일 때만 싣는다. 사람 id 만 — 카드 내용 없음.
- 본인: `/mobile/attendance` 홈 오른쪽 칸 맨 위(폰 · 폴드는 버튼 아래)에 차분한 카드 — 만료 「재류카드 기간이 지났어요」, 30일 안 「재류카드 기간이 N일 남았어요」, 누르면 `/account/id-card`.
- 출근 · 퇴근 · 급여는 막지 않는다(경고만). 규칙: docs/product/41 「만료 표시 · 만료 알림」.

## Current Product Scope

Implemented scope: GPS + QR clock-in/out, break start/stop with clock-out blocked during an open break,
session review states, correction request lifecycle, self history, expected hourly pay, monthly
finalization/reopen/export foundations, notifications, roster, transportation reimbursement backend,
and admin dashboard review/payroll/transport/wage/staff slices.

Admin payroll export refinement (2026-07-03): the payroll side panel can export one staff member's
monthly Excel/PDF detail sheet. It combines daily attendance/pay, approved transport items, and completed
cleaning rooms for the same staff/date. Cleaning room labels currently use the user-confirmed summaries
AA/AB/KK/T2 while Okubo and Sky remain as stored labels. For Arakicho duplicate account room keys
such as `501` / `501_2`, the export now follows the same display-room rule as the cleaning UI and
collapses them to one visible room label (`AA501`, `AB501`).
The personal Excel/PDF totals row also carries the work-day count next to `합계`/`Total` and counts only
dates with recognized paid minutes, so transport-only dates do not inflate attendance days. The personal
export includes a cleaning memo column sourced from `cleaning_sessions.notes`; when multiple completed
cleaning sessions on the same date have notes, they are joined as room-summary-prefixed memo entries.
The staff monthly detail page no longer exposes a separate daily-ledger CSV button; accounting hand-off
exports are kept in the payroll panel's Excel/PDF actions to avoid duplicate document paths.
The monthly payroll toolbar also includes a `시급제만` export switch next to the PDF/Excel actions. When
enabled, both monthly PDF and Excel exports include only hourly/mixed payroll rows with an active hourly
rate, excluding salaried/staff rows whose hourly-rate cell is blank.
**2026-10-27:** the switch now filters the **on-screen table too** (not only exports) and is **on by default** —
the screen is for closing hourly pay. On-screen it keeps hourly / mixed rows plus anyone who worked with no
employment type set (`employmentMissing`, needs fixing); the "next person to close" jump follows the visible rows.
Payroll calculation consistency hardening (2026-07-03): admin payroll lists, staff detail, and monthly
Excel/PDF exports now prefer finalized snapshot amounts once a user-month is closed, so later hourly-rate
edits cannot alter locked payroll. Personal Excel/PDF daily rows are reconciled to the official monthly
payroll total, keeping the visible daily-pay sum and the finalized/expected monthly amount aligned to the
yen.
Payroll review document alignment (2026-07-03): monthly payroll Excel/PDF and personal staff Excel/PDF
exports keep the existing green ledger format, but all title/meta/table/total text is center-aligned for
visual consistency across the four document paths.

## 打刻 검증 순서 — 위치보다 세션 상태를 먼저 (2026-07-31)

`submitAttendanceScan` 의 검증 순서를 바꿨다.

```txt
1) QR 토큰 (활성 + 동일 조직)
2) 사이트 (동일 조직 + 활성)
3) 세션 상태  ← 여기로 앞당김
     출근: 열린 근무가 있으면 → open_session
     퇴근: 열린 근무가 없으면 → no_session / 휴게가 열려 있으면 → open_break
4) GPS 필수
5) 사이트 반경 이내
6) 기록
```

**이유.** 열린 근무의 유무는 위치와 무관한 사실이다. 예전 순서(GPS·반경 먼저)에서는 이미 출근한
사람이 **다른 현장 QR** 을 찍으면 "허용 범위 밖입니다" 가 떴다. 그 안내를 믿고 그 현장 안으로
걸어 들어가 다시 찍어도 결과는 같다 — 이미 출근 중이라 어차피 실패한다. 사용자를 헛걸음시키는
안내였다. 위치와 무관하게 이미 결정된 실패는 먼저 알려준다.

부수 효과로 `attendance_attempt_logs` 의 `outside_radius` 는 이제 "정말 위치 때문에 실패한 시도"만
담는다. 세션 상태 때문에 실패한 시도는 `open_session_exists` / `open_break_blocks_clock_out` 으로
분리돼 진단이 정확해진다.

## QR Deep Link — 휴대폰 기본 카메라로 바로 인증 (2026-07-31)

### 배경

QR 에는 토큰 문자열(`att_…`)만 들어 있었다. 휴대폰 기본 카메라로 찍으면 "열 수 있는 것"이 없어
아무 반응이 없었고, 직원은 반드시 앱을 열어 → 근태 → 출근/퇴근 → 스캔 순서를 밟아야 했다.

### 인코딩

QR 은 이제 **절대 URL** 을 담는다. **토큰 값 자체는 바뀌지 않았다.**

```txt
https://<앱주소>/mobile/attendance/capture?token=att_…
```

- 기준 주소는 **`NEXT_PUBLIC_APP_URL`** 이다(요청 호스트가 아니다). QR 은 인쇄물이라, 관리자가
  LAN IP 로 접속한 상태에서 뽑으면 현장에서 열리지 않는 QR 이 인쇄된다. 주소가 비어 있으면 예전처럼
  토큰만 담는다.
- **하위호환은 필수다.** 이미 붙어 있는 인쇄물은 토큰만 담고 있으므로 앱 내 스캐너는 두 형식을 모두
  받는다(`extractAttendanceToken`). 기존 QR 은 앱에서 계속 동작하지만, **카메라 기능을 쓰려면 건물별
  QR 을 새로 출력해 교체해야 한다.**

### 현장 정리 — 삭제 vs 비활성화 (2026-07-31)

출퇴근 현장을 목록에서 치울 수 있어야 한다는 요구가 있었지만, **삭제 범위는 스키마가 이미 정해
두었다.**

| 참조 | on delete |
| --- | --- |
| `attendance_qr_tokens.site_id` | `cascade` — QR 은 현장과 함께 사라진다 |
| `attendance_sessions.clock_in/out_site_id` | **`restrict`** — 출퇴근 기록이 있으면 삭제 거부 |
| `attendance_attempt_logs.resolved_site_id` | `set null` |
| `attendance_correction_requests.desired_*_site_id` | `set null` |

즉 **근태 기록이 한 건이라도 있는 현장은 삭제할 수 없다.** 급여 근거가 되는 기록을 지우지 않기
위한 설계이며 그대로 유지한다. 그래서 UI 는 두 갈래로 나눈다.

- **완전 삭제** — 기록이 한 번도 없는 현장만. 인라인 확인을 거치고, QR 토큰은 cascade 로 함께
  삭제된다. 그 현장에 붙여둔 인쇄 QR 은 즉시 죽는다(확인 문구에 명시).
- **비활성화** — 기록이 있는 현장은 `is_active = false` 로 운영에서만 뺀다. 기록은 보존되고,
  비활성 현장의 출퇴근은 이미 `submitAttendanceScan` 이 거부한다. 다시 활성화할 수 있다.

**비활성화해도 삭제할 수 있게 되지는 않는다.** 비활성화는 `is_active` 플래그만 끄고 근태 세션은
그대로 남으므로 FK restrict 가 계속 삭제를 막는다. 즉 실제로 사용된 현장의 최종 상태는 "비활성"이다.
삭제를 열어주려면 근태 기록을 지우거나 현장 연결을 끊어야 하는데, 둘 다 급여 근거를 훼손하므로
제공하지 않는다.

기록 유무는 `attendanceSiteHasHistory()` 로 미리 확인해, 삭제할 수 없는 현장에는 삭제 버튼 대신
안내를 띄운다(눌러도 실패만 하는 버튼을 두지 않는다). 이 판단은 `is_active` 를 보지 않고 세션 존재
여부만 본다.

목록에서 비활성 현장은 **기본으로 숨긴다.** 비활성 현장이 있으면 목록 상단에 「비활성 포함」 토글
(`?inactive=1`)이 개수와 함께 나타난다. 선택 중인 현장이 비활성이면 토글과 무관하게 항상 보인다
(상세 패널이 목록에 없는 현장을 가리키지 않도록).

**카운트·경고에서도 비활성 현장은 빠진다** — 설정 인덱스의 현장/QR 카운트, QR 화면 상단의
"QR 없는 현장" 경고 모두 활성 현장만 센다. 그러지 않으면 비활성화해도 경고가 남아 비활성화가
무의미해진다. 삭제·활성/비활성 전환은 `audit_logs` 에 남는다
(`attendance_site_delete` / `attendance_site_activate` / `attendance_site_deactivate`).

### QR 인쇄 (2026-07-31)

현장 벽에 붙일 물건을 뽑는 화면. `/admin/settings/attendance/print`.

- **카드 80×80mm 정사각**, QR 약 55mm. A4 한 장에 6장이 들어가고 점선 자르기 안내선이 있다.
  A4 한 장을 통째로 쓰는 안은 "현장에 붙이기엔 너무 크고 보기 안 좋다"는 이유로 채택하지 않았다.
- **담는 것은 QR 과 현장 이름뿐이다.** 설명 문구를 넣지 않는다 — 벽에 붙는 종이가 지저분해지고,
  어차피 찍으면 앱이 안내한다.
- 어드민 셸(사이드바·헤더)을 쓰지 않는 독립 라우트다. 인쇄물에 화면 요소가 섞이면 안 된다.
- **인쇄 미리보기가 빈 종이였던 문제(2026-10-28)**: `admin-console.css` 의 `@media print` 가 休暇届(`#docSheet`)용으로
  `body * { visibility: hidden }` 을 관리자 전체에 걸어 두어 QR 시트까지 숨겨졌다. `print.css` 가 `.qrsheet` 를
  다시 `visible` 로 돌린다. 새 인쇄 라우트를 만들 때도 같은 일이 생기니 자기 루트를 `visible` 로 되살릴 것.
- 범위: 목록 상단 「전체 인쇄」(활성 현장 전부) / QR 카드의 「이 현장 인쇄」(`?site=`).
- **카메라로 열리지 않는 QR 은 인쇄 대상에서 제외한다.** 붙여도 동작하지 않는 종이를 뽑는 것이
  이 화면의 최악의 실패다. 대신 화면 상단(인쇄에는 안 나감)에 어느 현장이 왜 빠졌는지 알린다.
- 자동으로 인쇄 대화상자를 띄우지 않는다. 몇 장이 나오는지·제외된 현장이 있는지 먼저 확인한 뒤
  사용자가 누른다.
- **화면 = 인쇄될 A4 종이 미리보기(2026-11-30, unslop 시안 승인).** 예전엔 화면이 한 줄 3장 · 인쇄가 한 줄 2장이라
  무엇이 나올지 예측이 안 됐다. 이제 화면도 흰 A4 종이(폭 210mm · 여백 8mm = `@page`) 위에 **한 줄 2장 · 왼쪽 위부터** 채운다
  (홀수일 때 마지막 카드가 가운데 혼자 뜨지 않음). 한 장(6칸) 중 **남은 칸은 옅은 점선 빈 칸**으로 화면에만 보이고 인쇄엔 안 나간다.
  바탕 #f6f5f9, 인쇄 단추는 단색 보라 · 높이 44 · 모서리 12 · 종이 오른쪽 위, 빠진 현장 안내는 흰 카드 + 주황 점 하나,
  카드 이름 굵기 600. 인쇄물 크기(카드 80mm · QR 55mm · 자르는 점선)는 그대로. 시안: https://claude.ai/artifact/Kayij26RpQMmQorPSFVG3p

#### 인쇄용 이름 — `attendance_sites.print_name`

인쇄물의 현장 이름은 영문이어야 하는데, `attendance_sites.name` 은 한글이고 이 조직의 현장은
전부 `property_id` 가 비어 있어 `properties.display_name_en` 을 끌어올 수도 없었다.

한글 이름을 영문으로 바꾸는 대신 **인쇄 전용 이름 컬럼을 따로 두었다**(마이그레이션
`202607310002`). 어드민 화면·근태 기록은 계속 한글 이름을 쓰고, 인쇄물만 이 값을 쓴다.
비어 있으면 `name` 으로 폴백하므로 채우지 않아도 인쇄는 된다. 현장 설정 폼의
「인쇄용 이름 (영문)」 칸에서 입력한다.

### 미가입자가 QR 을 찍으면 (2026-07-31)

벽에 붙은 인쇄물이라 **지나가던 사람도 찍을 수 있다.** 방어선은 네 겹이고 전부 서버에서 판정한다.

| 검증 | 위치 |
| --- | --- |
| 로그인 필요 | `/mobile/attendance/capture` 진입 |
| 조직 소속 필요 (초대코드) | 온보딩 |
| **동일 조직 토큰** | `submitAttendanceScan` / 진입 화면의 사이트 조회 |
| GPS 필수 + 사이트 반경 | `submitAttendanceScan` |

- **로그아웃 상태** → 로그인 화면. 계정을 만들어도 온보딩에서 초대코드를 요구하므로 조직에 들어갈 수 없다.
- **다른 조직 직원** → 화면은 열리지만 토큰의 `organization_id` 가 달라 「사용할 수 없는 QR」이 뜨고,
  제출해도 서버가 거부한다. **토큰을 알아도 다른 조직에서는 무의미하다.**

로그아웃 상태로 QR 을 찍고 들어오면 로그인 화면에 **「출퇴근 QR을 읽었어요 · 직원 전용」** 안내를
띄운다(`auth.entry.qrNotice*`). 아무 설명 없이 로그인 화면만 뜨면 지나가던 사람이 무엇을 찍었는지
알 수 없기 때문이다. 안내 언어는 `?lang=` → `stayops_locale` 쿠키 → **Accept-Language** 순으로
정해지므로, 처음 방문한 일본어 단말에는 일본어로 뜬다.

**함께 고친 것:** 로그인 페이지가 모바일에서 `next` 를 무조건 `/mobile` 로 덮어쓰고 있었다.
`/admin/...` 목적지를 앱으로 돌리려는 의도였는데 모바일 경로까지 함께 버려서, 로그아웃 상태로 QR 을
찍은 직원이 로그인 후 인증 화면이 아니라 홈으로 떨어졌다(토큰이 사라졌다). 이제 이미 모바일 경로인
`next` 는 그대로 지킨다.

### 인쇄 전 안전장치 (2026-07-31, 실제 사고 후 추가)

`NEXT_PUBLIC_APP_URL` 이 비어 있으면 QR 은 **조용히 예전 형식(토큰만)** 으로 그려진다. 화면상으로는
멀쩡해 보이지만 카메라로 찍으면 그냥 검색어로 읽힌다 — 실제로 이 상태로 확인하다 한 번 겪었다.
QR 은 인쇄물이라 잘못 뽑으면 전 건물을 다시 붙여야 하므로, 관리자 화면이 출력 전에 판정해서 알린다.

| 상태 | 화면 표시 | 조치 |
| --- | --- | --- |
| `ok` (공개 https 주소) | 초록 "휴대폰 카메라로 열립니다. 출력해도 됩니다." | 출력 진행 |
| `local` (localhost·사설망) | 노랑 경고 | 운영 사이트에서 다시 확인 후 출력 |
| `missing` (URL 아님 = 토큰만) | 노랑 경고 | `NEXT_PUBLIC_APP_URL` 설정 → 재배포 후 재확인 |

판정 로직은 `attendanceQrLinkState()` (`src/lib/attendance-qr.ts`), 테스트는
`src/lib/__tests__/attendance-qr.test.ts`. **QR 은 반드시 운영 사이트에서 뽑는다** — 로컬 개발 서버에서
뽑으면 `http://localhost:3000` 이 박혀 현장 휴대폰에서 열리지 않는다.

### 기기별 동작 (확인된 제약)

| 기기 | 카메라로 QR 촬영 시 |
| --- | --- |
| Android | 링크 배너 → URL 이 PWA scope(`/`) 안이라 **설치된 앱 창으로 열린다.** 의도한 동작. |
| iOS | **Safari 로만 열린다.** 홈 화면 PWA 로 넘기는 방법이 iOS 에 없다(Universal Links 는 네이티브 앱 필요). iOS 16.4+ 는 standalone PWA 와 Safari 의 저장소가 분리돼 있어 Safari 에서 재로그인이 필요할 수 있다. |

iOS 사용자는 기존처럼 앱에서 스캔하는 동선이 여전히 가장 빠르다. 두 동선 모두 유지한다.

### 진입 화면

건물 QR 에는 **방향(출근/퇴근) 정보가 없다.** 그래서 링크로 들어오면 카메라를 켜지 않고 진입
화면을 보여준다.

- 어느 건물의 QR 인지(토큰 → 사이트 이름 조회)와 GPS 상태를 먼저 보여준다.
- 직원이 **「출근 인증」 / 「퇴근 인증」** 을 고르면 그 토큰으로 바로 제출한다.
- 토큰이 더 이상 유효하지 않으면(재발급·폐기) "사용할 수 없는 QR" 안내와 앱 스캔 경로를 준다.
- 로그아웃 상태면 로그인으로 보내되 **토큰을 `next` 에 실어** 인증 후 같은 화면으로 돌아온다.

### 보안 — 바뀐 것 없음

토큰이 URL 로 노출돼도 판정은 전부 서버(`submitAttendanceScan`)가 그대로 한다: 동일 조직의 **활성**
토큰 + **활성** 사이트 + **GPS 필수** + **사이트 반경 이내**. 링크를 받아도 현장에 있지 않으면
인증되지 않으므로 대리 출근 위험은 이전과 동일하다. 진입 화면의 사이트 이름 조회는 **표시용**이며
인증이 아니다.

관련 파일: `src/lib/attendance-qr.ts`(인코딩/파싱, 테스트
`src/lib/__tests__/attendance-qr.test.ts`), `src/lib/attendance-sites.ts`
(`getSiteNameByActiveQrToken`), `src/app/mobile/attendance/capture/page.tsx`,
`src/components/attendance/attendance-capture.tsx`, `src/app/admin/settings/attendance/page.tsx`.

## Trusted Device — 재로그인 없이 打刻 (2026-07-31)

### 왜 필요한가

위 QR 딥링크에서 아이폰은 **Safari 로만** 열린다. iOS 는 홈 화면 PWA 와 Safari 의 저장소가 분리돼
있어 로그인 세션을 공유하지 않는다. 그래서 QR 로 들어올 때마다 재로그인을 요구받는 상황이 생긴다.
로그인 수단(구글/이메일)을 바꿔도 이 구조는 그대로다.

### 방식

**한 번 로그인해 실제로 打刻에 성공한 기기**를 기억한다. 그 다음부터는 인증 세션이 없어도 그
기기에서 出退勤만 바로 된다.

- 발급 시점: 打刻 **성공 직후**(출근 또는 퇴근). 화면만 열어서는 발급되지 않는다 — 실제로 현장에서
  쓴 기기라는 증거가 있는 셈이다.
- 저장: `attendance_trusted_devices` (조직·사용자·**토큰 sha256 해시**·기기 라벨·최종 사용·만료·폐기).
  **원문 토큰은 DB 에 없다.** 쿠키에만 있다.
- 쿠키: `stayops_att_device` — HttpOnly · Secure · SameSite=Lax · **`Path=/mobile/attendance`**
  (근태 경로 요청에만 실린다).
- 만료: **180일 슬라이딩.** 쓸 때마다 다시 180일로 밀린다. 반년간 한 번도 안 쓰면 자동으로 죽는다.
- 기기 라벨은 UA 에서 "iPhone · Safari" 수준만 뽑아 저장한다. 원본 UA 는 보관하지 않는다.

### 권한 경계 (이 기능의 핵심 — 넓히지 말 것)

기억된 기기는 로그인하지 않은 경우에만 쓰며 회사와 직원 소속이 모두 활성 상태여야 한다.
로그인은 했지만 유효한 회사가 없거나 인증 확인에 실패하면 이전 직원의 기기 정보로 대체하지 않는다.

이 자격증명이 허용하는 것은 **출근/퇴근 打刻 두 가지뿐**이다.

- 근무 이력 · 급여 · 정정 요청 · 프로필 · 다른 모듈 · 어드민 = **전부 불가.** 그 화면들은 여전히
  정상 인증 세션을 요구한다.
- `middleware.ts` 의 보호 경로는 이 기능 때문에 넓히지 않는다.
- 신원 대체는 `submitAttendanceScan` 과 QR 진입 화면 렌더링에서만 일어난다
  (`resolveTrustedDevice()`). 다른 어떤 권한 판단에도 쓰지 않는다.
- **GPS 필수 + 사이트 반경 검증은 그대로다.** 쿠키만으로 현장 밖에서 打刻할 수 없다.
- 조직 멤버십이 `active` 가 아니면 즉시 무효 — 퇴사·정지 처리하면 그 기기도 같이 죽는다.
- 진입 화면에 **"○○○님으로 기록됩니다"** 를 명시해 다른 사람으로 잘못 찍히는 걸 막는다.

### 폐기 경로

- **로그아웃**: 쿠키 삭제 + DB 폐기. 명시적 로그아웃은 "이 기기에서 나가겠다"는 뜻이므로 기억도 함께 끊는다.
- **기기 주인 변경**: 같은 기기에서 다른 사람이 로그인해 打刻하면 이전 자격증명을 폐기하고 새로 발급한다.
  찾기 · 연장 · 폐기는 **그 회사(세션 조직)의 기기 줄에서만** 한다(PMS 0-F, 2026-12-07). 두 회사에 속한 사람이 B 회사에서
  打刻하면 A 회사의 기억은 끊지 않고 B 회사용으로 새로 발급한다(쿠키는 하나라 마지막 회사 것이 남고, A 회사 줄은 쓰이지 않다가
  180일 뒤 만료된다 — 그동안 A 회사 「기억된 기기」 목록에 남는다).
  회사마다 따로 기억하는 쿠키는 **나중에 설계**하기로 결정(2026-12-07 사용자 — 지금은 이대로, 보안 문제 아님).
- **관리자 해제**: 어드민 → 설정 → 근태의 **「기억된 기기」** 목록에서 해제. 휴대폰 분실·퇴사 시 사용한다.
  해지는 `audit_logs`(`attendance_trusted_device_revoke`)에 기록된다.
- **만료**: 180일 미사용 시 자동.

### 부수 효과

iOS 전용 대책이 아니다. 안드로이드·PWA 에서도 세션이 만료된 사람은 같은 혜택을 받는다.

관련 파일: `src/lib/attendance-trusted-device.ts`,
`supabase/migrations/202607310001_attendance_trusted_devices.sql`,
`src/app/mobile/attendance/actions.ts`(打刻 시 신원 대체 + 기억),
`src/app/mobile/attendance/capture/page.tsx`, `src/app/auth/actions.ts`(로그아웃 폐기),
`src/app/admin/settings/attendance/*`(목록·해지).

Remaining/explicitly limited scope: Wi-Fi attendance stays inactive; QR **scanning inside the app**
remains mobile-only due to physical device constraints (the camera deep link above does not change
that — it only removes the manual navigation before the scan); payroll premiums
(overtime/holiday/night) remain out of scope; broader automated midnight sweep and advanced
export/reporting refinements are handled in the technical roadmap.

## 2026-08-03 정정 요청 · 로스터 · 연차 승인 — 3건 수정

### 정정 요청 재제출은 기존 pending 을 갱신한다 (supersede)

예전에는 재제출이 무조건 INSERT 였다. 화면(`getCorrectionRequestView`)은 최신 1건만 보여주는데
마감 판정(`getFinalizationEligibility`)은 `requested|in_review` **전 건**을 세므로, 같은 날
재요청하면 **화면엔 1건인데 마감은 2건으로 막혔고** 관리자 큐에도 서로 모순되는 요청이 2건 떴다.

→ 같은 대상(같은 `session_id`, 세션 없는 예외 요청은 `session_id is null` + 같은 `target_month`)의
본인 pending 요청이 있으면 **그 행을 갱신**한다. 갱신 시 `status` 를 `requested` 로 되돌리고
`review_comment` / `reviewed_at` / `reviewed_by_user_id` 를 비운다 — 관리자가 보던 값이 이미
사라졌으므로 재검토가 맞다. UPDATE 에 상태 가드를 걸어 **읽기~쓰기 사이에 관리자가 처리해버린
레이스**에도 안전하고, 0행 갱신되면 새 INSERT 로 폴백한다.

- **미완**: 이미 쌓인 legacy 중복 pending 행은 이 변경으로 정리되지 않는다(관리자 큐에서 개별 처리).
### 정정 요청 철회 (2026-08-03, 마이그레이션 `202608030001`)

요청자가 **아직 처리되지 않은 요청(`requested` / `in_review`)을 스스로 거둘 수 있다.** 예전에는
잘못 낸 요청을 되돌릴 방법이 없어, 관리자가 반려해 줄 때까지 대기 큐에 남고
`getFinalizationEligibility` 가 그 요청을 세므로 **그 달의 근태 마감까지 막혔다.**

- 상태 `cancelled` + `cancelled_at` 추가. 하드 삭제가 아니라 상태인 이유: 관리자가 이미 검토를
  시작했을 수 있고, 마감 판정과 감사 흐름이 요청 이력을 근거로 삼는다. 연차 요청도 같은 이유로
  `cancelled` 상태를 쓴다 — 그 선례를 따랐다.
- 행위자는 항상 요청자 본인이라 `cancelled_by` 컬럼은 두지 않았다.
- **강제는 서버에서.** service-role 쓰기라 RLS 가 막지 않으므로 UPDATE 의
  `organization_id` / `requested_by_user_id` / `status in (requested, in_review)` 조건이 유일한
  경계다. 관리자가 그 사이에 승인/반려하면 0행이 갱신되고 `not_pending` 으로 떨어진다(레이스 안전).
- 대기 큐와 마감 판정은 `requested|in_review` 만 세므로 `cancelled` 는 두 곳에서 자동으로 빠진다.
- UI: 상태 화면의 철회 버튼 → 공용 `BottomSheet` 확인. 상태 칩은 반려와 달리 **중립색**
  (스스로 거둔 것이지 거절당한 게 아니다).

### 어드민 정정 큐에 증빙 사진 표시

모바일은 정정 요청에 사진을 첨부하는데(`image_urls`) 어드민 조회·패널이 그 필드를 아예 읽지 않아
**관리자가 사진 없이 승인/반려**하고 있었다. `AdminCorrectionRow.imageUrls` 를 추가하고, 교통비
패널과 **동일한 썸네일 + 공용 `ImageLightbox`** 를 재사용해 표시한다(사진 0장이면 누락 표시).

### 로스터 상태 판정 — DB enum 과 표시용 키를 구분

`deriveStatus()` 가 raw `review_state`(DB 값 `review_required`)를 **표시용 키**(`needs_review`)와
비교하고 있었다. 그래서 `needs_review` 가 절대 생성되지 않았고 어드민 로스터의 **danger dot · flag
행 · 카운트 타일이 전부 dead code** 였다. 타입에서 상수를 가져와 비교하도록 고쳐 **오타 시 컴파일
에러**가 나게 했고, `RosterStatusKey` 에 "DB enum 이 아니라 표시용 키" 주석을 남겼다.

### 연차 승인 잔여 계산 — 기사용분 차감

`poolRemainingFor()` 가 `computeAnnualLeaveSummary()` 를 호출하면서 `usedDays` /
`specialUsedDays` 를 넘기지 않았다. 두 파라미터의 기본값이 `0` 이라 **조용히 통과**했고, 그 결과
승인 모달의 "잔여 영향" 이 총 부여일수 기준으로 나오고 **잔여 초과 경고가 발화 자체를 하지
않았다**(`remaining - daysCount < 0` 이 성립 불가).

→ 모바일 잔여 화면이 쓰는 정본 `getMyAnnualLeaveSummary()` 에 **위임**한다. 승인 화면용 별도
계산을 만들지 않는다 — 같은 숫자를 두 화면이 보여줘야 한다.

- 부수: `balanceAfter` 가 음수가 될 수 있어 잔여 막대 `width` 를 0–100% 로 클램프했다.
- **경고만, 차단 없음** 이라는 기존 설계는 유지했다. 다만 **승인 모달 자체에는 초과 경고 UI 가
  없어** 승인자가 모달만 보고 초과를 알아채기 어렵다 — 설계 변경이라 별도 결정 사항.
- **확인 필요**: 경고가 그동안 발화하지 않았으므로 **잔여를 초과해 승인된 건이 남아 있을 수 있다.**
  계산 엔진이 초과분을 0 에서 클램프해 화면상 드러나지 않는다.

### 출근자 명단 권한 — 현황 기록 (변경 없음)

`canViewRoster()` 는 **무조건 `true`** 이고 모바일 로스터는 근무 중인 동료의 **전화번호 + `tel:`
통화 링크**를 전 조직원(파트타임 포함)에게 노출한다. 어드민 로스터는 콘솔 세션 게이트가 있고
전화번호를 표시하지 않는다. `src/config/roles.ts` 주석("roster is not a privileged view")상
**의도된 결정**으로 보이나, `src/app/mobile/attendance/roster/page.tsx` 최상단 주석은 아직
"매니저/오피스 역할만 접근 가능"이라 **코드와 모순**이다. 권한을 좁히기로 한다면 UI 숨김이 아니라
`getAttendanceRoster` 에서 **서버 측으로 `phoneNumber` 를 null 처리**해야 한다(CLAUDE.md §6).

**판정(2026-08-03): 개방은 의도된 것, 주석이 거짓이었다.** `roles.ts` 의
"roster is not a privileged view" 가 확정 결정이고, 페이지 주석이 말하던
"cleaningRecordViewerRoles 로 리다이렉트" 하는 코드는 **존재한 적이 없다**(청소 기록 열람 권한과
혼동한 서술). 권한은 그대로 두고 **주석만 실제 동작으로 정정**했다. 전화번호 + `tel:` 링크 노출도
"현장에서 서로 연락하라"는 이 화면의 목적에 부합하므로 유지한다.

## 교통비 출근지 — 캘린더 건물 + 사무실 + 기타 (2026-09-11)

### 왜 고쳤나

출근지가 **코드에 박힌 문자열 목록**이었다(`transport-statement.tsx` 의 `BUILDING_KEYS`).
두 가지가 동시에 틀어져 있었다.

1. **새로 연 건물이 목록에 없었다.** 2026-09 에 문을 연 STAY ARI Apartment Hotel 로 출근한
   알바생은 **고를 항목 자체가 없었다.** 목록에는 대신 `스카이` 가 있었는데, 그건 같은 건물의
   **오픈 전 이름**이었다.
2. **저장되는 값이 「번역된 라벨」이었다.** 일본어로 쓰는 직원이 고르면 `高田馬場`, 한국어면
   `다카다노바바` 가 저장된다 — 같은 건물이 언어별로 다른 값이 된다.

### 지금의 목록

| 종류 | 출처 | 키 |
| --- | --- | --- |
| 건물 | **캘린더와 같은 건물 집합**(Beds24 동기화, 사노 제외) | `property_id` |
| 사무실 | 고정 항목 | `"office"` |
| 기타 | 고정 항목 | `"other"` |

건물이 늘면 목록이 따라온다 — 코드를 고칠 필요가 없다. 사노가 빠지는 기준은 캘린더와 같다
(`isExcludedOperationalProperty`).

**이름도 캘린더와 같아야 한다.** `properties.name` 은 Beds24 원본(`Arakicho A`, `Okubo_A (B棟)`)
이라 그대로 보여주면 캘린더는 한국어인데 교통비만 영어가 된다. 반드시
`getCanonicalPropertyName()` 으로 정규화한 뒤 `localizePropertyName()` 에 넘긴다 — 정규화를
빼먹으면 매핑이 하나도 안 걸려 원본이 그대로 나온다. 회귀 테스트로 잠가 두었다.

매핑이 없는 건물(STAY ARI 등)은 원본 이름을 쓴다 — 이것도 캘린더와 같은 동작이다.

저장은 `property_id` + `work_context.destinationKey` 로 한다. 표시 라벨(`buildingLabel`)도 같이
남기지만 **키로 쓰지 않는다.**

표시 라벨은 **서버가 정한다**(2026-11-25). 직접 입력 항목은 화면이 보낸 이름을 믿지 않고, 건물이면 같은 조직
`properties.name` → `getCanonicalPropertyName()`(목록의 `canonicalLabel` 과 같은 값), 사무실 · 기타는 한국어 사전 값
(「사무실」 · 「기타」)을 저장한다. 출근지가 없으면 라벨도 비운다. 다른 조직 · 없는 건물은 지금처럼 `invalid_link`.
자동 연결 항목도 화면 값을 믿지 않고 서버가 **연결된 기록에서 직접** 정한다(2026-11-25) — 근태는 출근한 근무지의
`attendance_sites.name`, 청소는 청소 방 → 같은 조직 `rooms` → 같은 조직 `properties` 의 `display_name_ko ?? name`.
근무지 · 방 · 건물을 못 찾거나 다른 조직 것이면 이름을 비우고(우리 조직 방이 다른 조직 건물을 가리켜도 건물 없음),
읽기 오류는 `read_failed`(저장하지 않음). 다른 조직 · 남의 · 다른 날 기록은 지금처럼 `invalid_link`.
수정 액션은 건물 이름을 받지 않는다(출근지는 수정에서 못 바꾼다).

**2026-11-25 추가 — 연결 항목의 건물 정보는 한 판정으로.** 이름뿐 아니라 요약 · 건물 id 도 후보 목록과 저장이 **같은 함수**
(`linkedAttendancePlace` · `linkedCleaningPlace`, 저장은 `resolveLinkedTransportPlace` — `src/lib/transport-reimbursement.ts`)로 만든다.
- **요약(`work_context.contextSummary`)**: 근태 = 건물 이름, 청소 = 「건물 · 방」(방은 `getDisplaySessionRoomLabel`). 후보 목록과 글자까지 같다.
  화면 값은 버린다. 고치기에서도 연결 항목으로 남으면 요약을 바꾸지 않고, 화면은 연결 항목의 「방」 칸을 잠근다 — 직접 입력으로 바꾸면
  풀리고, 같은 저장에서 직접 입력으로 바꾸면 그때 적은 값을 받는다. 직접 입력 항목은 지금처럼 화면 값.
- **건물 id(`property_id` · 금액 기억 키 `destinationKey`)**: 연결 기록이 건물을 가리키면(근무지 FK · 청소 방의 같은 조직 건물) 그것을 쓴다.
  가리키지 않으면(근무지 FK 가 빈 경우 — 2026-09-11 기준 9곳 모두 비어 있었다) 지금처럼 화면이 이름으로 맞춘 출근지를 같은 조직인지
  확인해 쓴다. 후보가 주던 값과 같은 판정이라 지금까지 저장된 값 · 「이 건물에 넣었던 금액」 기억 키가 바뀌지 않는다
  (기억 키 = `property_id ?? destinationKey`). 근무지 FK 를 서버가 강제로 비우면 이름 맞춤이 끊기므로 그 경우만 화면 값을 남겼다.
- **고치기 시트(2026-11-25 추가)**: 연결 항목을 「직접」으로 바꿔 「방」을 고친 뒤 「자동」으로 되돌리면 「방」 칸이 원래 요약으로 돌아간다.
  저장 뒤 화면은 서버가 돌려준 저장된 요약을 보여 준다(새로 고치기 전까지 화면과 저장 값이 어긋나지 않음).
- **출근지 키(2026-11-25 추가)**: 금액 기억에 쓰는 출근지 키는 서버가 다시 만든다 — 확인된 건물이면 그 건물, 아니면 사무실 · 기타만.
  목록에 없는 키를 보내면 키 없이 저장된다(금액 기억에 안 잡힘). 기타 메모 필수도 이 키로 본다. 고치기는 출근지를 바꾸지 않는다.

### 기타는 메모가 필수다

건물 외 영수증은 **사유가 유일한 근거**다. 어디에 왜 썼는지가 없으면 나중에 정산할 수 없다.
그래서 「기타」를 고르면 메모가 없으면 저장 버튼이 잠기고, **서버도 같은 판정을 한 번 더 한다**
(`memo_required`). 화면만 막으면 다른 경로로 들어온 요청이 그대로 통과한다.

판정은 `transportDestinationRequiresMemo()` 한 곳에 있다
(`src/lib/transport-destinations.ts` — 순수 모듈이라 화면과 서버가 같은 함수를 본다).

### 금액을 기억한다

**같은 사람이 같은 곳으로 가면 운임은 그대로다.** 그래서 출근지를 고르면 그 사람이 **마지막에
그곳에 넣은 금액**을 입력칸에 미리 채운다. 하루 10~20명이 매일 왕복 금액을 손으로 치는 일이
대부분 사라진다.

지키는 규칙 세 가지:

- **이미 친 값은 덮지 않는다.** 오늘 금액을 먼저 입력한 사람의 값을 덮는 것이 더 나쁜 실수다.
- **언제 것인지 같이 보여준다** (「9/10과 같음」). 근거 없이 숫자만 들어가 있으면 확인 없이
  넘기게 되고, 운임이 바뀐 날에 틀린 값이 그대로 확정된다.
- **기타는 기억하지 않는다.** 매번 다른 목적의 지출이라 지난 금액이 근거가 못 된다.

「가장 최근 값」을 쓴다(가장 흔한 값이 아니라) — 운임이 오르면 다음부터 새 값이 따라와야 한다.

**영수증은 그대로 매일 첨부한다.** 자동 채움은 금액 입력을 덜어줄 뿐 증빙을 대신하지 않는다.

### 엑셀·PDF

두 내보내기 모두 **출근지와 메모**가 나간다(공용 계약 §4b — 엑셀과 PDF는 항상 같이).
컬럼: `No · 직원 · 날짜 · 출근지 · 메모 · 상태 · 금액`.

엑셀 합계 수식은 `AMOUNT_COL` 에서 열 글자를 만들어 쓴다. 예전에는 `F` 로 박혀 있었는데, 메모
열을 넣자 금액이 `G` 로 밀려 **합계가 엉뚱한 열을 더할 뻔했다.**

### 남은 것

수정 시트에서는 **출근지를 바꿀 수 없다**(금액·메모·객실만 수정 가능). 화살표 아이콘이 있어
누를 수 있어 보이지만 동작하지 않는다 — 기존 상태 그대로 두었다.


## 자동 연결 — 실제 근무 기록에 이어붙인다 (2026-09-11)

### 고치기 전에는 아무 일도 안 했다

입력 방식에 「자동 연결 / 직접 입력」 이 있었는데, **자동 연결은 표시만 바꿀 뿐이었다.**

- 후보 목록(`getLinkedTransportCandidates`)을 서버에서 읽어 prop 으로 넘기고는 있었지만
  **화면이 그것을 꺼내 쓰지 않았다**
- 버튼을 눌러도 날짜·건물이 채워지지 않고 근태와 이어지지도 않았다
- 저장되는 행에 `entry_mode: 'linked'` 라고 **적히기만** 했다 — 기존 29건 전부
  `attendance_session_id` 가 null 이다

즉 **기록이 사실과 달랐다.** 「자동 연결」을 골랐으니 연결됐겠거니 생각하게 되는데 연결된 것이
없다.

### 지금의 동작

자동 연결을 고르면 **그 달의 실제 근무 기록**이 목록으로 뜬다.

| 후보 | 출처 | 이어지는 것 |
| --- | --- | --- |
| 출퇴근 | `attendance_sessions` | `attendance_session_id` + 근무지의 `property_id` |
| 청소 | `cleaning_sessions` | 객실 → 건물의 `property_id` |

하나를 고르면 **날짜와 건물이 채워지고**, 그 건물의 지난 금액이 있으면 금액까지 미리 들어간다.
같은 날 이미 교통비를 넣었으면 「이미 등록됨」이 붙는다 — **막지는 않는다.** 하루에 두 번
이동하는 날이 있다.

`attendance_sites` 에 건물 FK 가 있어서 출퇴근 후보도 건물로 이어진다. 그래야 금액 기억이
자동 연결에서도 동작한다.

### 근무지에 건물을 연결한다 (설정 화면)

`attendance_sites.property_id` 는 처음부터 있었고 `createAttendanceSite` ·
`updateAttendanceSite` 도 그 값을 받도록 돼 있었다. 그런데 **설정 화면에 고를 칸이 없었다** —
폼이 보내는 값은 이름·인쇄명·좌표·반경뿐이었다. 그래서 근무지 9곳 전부 `property_id` 가 null
이었고, 교통비 자동 연결이 그 FK 를 따라가려 하자 아무것도 이어지지 않았다(「9/10 사무실」을
골라도 건물 칸이 그대로였다).

`/admin/settings/attendance` 근무지 편집에 **「건물」 선택 칸**을 추가했다. 목록은 캘린더·교통비와
같은 건물 집합이고, **「건물 아님 (사무실 등)」** 을 고르면 연결을 비운다.

2026-09-11 에 기존 9곳을 연결했다. 근무지 이름과 건물 이름이 달라도(`아라키초A` ↔ `Arakicho A`,
`스카이` ↔ `STAY ARI Apartment Hotel`) FK 로 묶여 정확히 이어진다. 출퇴근 기록 38건이 건물로
해석되고, 남은 9건은 사무실이라 정상이다.

> 「스카이」는 STAY ARI 의 **오픈 전 이름**이다. 출퇴근 기록이 `site_id` 로 묶여 있어 이름을
> 바꿔도 기록에는 영향이 없지만, 출퇴근 화면과 벽에 붙이는 QR 인쇄물(`Sky`)에 보이므로 현장과
> 함께 정하는 편이 낫다. 건물 연결만으로 기능은 이미 정상이다.

### 이름으로 맞추는 대비책

FK 를 채우는 것이 정답이지만 그건 운영 데이터 정리다. 그 사이에도 화면은 동작해야 하므로
**건물 이름으로 맞춰 본다**(`matchDestinationByLabel`). 표기가 갈려도
`getCanonicalPropertyName` 이 흡수하고, 못 찾으면 비워 둔다 — 엉뚱한 건물을 고르느니 낫다.

「사무실」처럼 **애초에 건물이 아닌 근무지**는 FK 를 채워도 여전히 이름으로만 이어지므로, 이
대비책은 데이터 정리 뒤에도 쓸모가 남는다.

**근무지 목록도 낡아 있다**: 「스카이」(STAY ARI 의 오픈 전 이름)가 남아 있고 STAY ARI 가 없다.
그 건물로 출근한 기록은 이름이 안 맞아 건물이 비워진다.

### 고르지 않으면 저장되지 않는다

자동 연결을 골라 놓고 근무 기록을 안 집으면 저장 버튼이 잠긴다. **서버도 같은 판정을 한 번 더
한다** — `entry_mode: 'linked'` 인데 근태 세션 id(`attendanceSessionId`)도 청소 세션 id(`cleaningSessionId`)도
없으면 `link_target_required` 로 거절한다. **건물(`property_id`)만으로는 통과하지 않는다**(2026-11-11 H2 — DB 검사 트리거가
연결 출처 `linkedSourceType` · `linkedSourceId` 를 요구하기 때문. 테스트 「건물만 있고 기록이 없으면 자동 연결로 저장하지 않는다」). 화면만 막으면 다른 경로로 들어온 요청이 그대로 통과해서,
고치기 전과 똑같은 「연결됐다고 적혔지만 연결된 것 없는」 행이 다시 쌓인다.

### 이 모드의 값어치

근태와 이어지면 **「출근하지 않은 날의 교통비」가 자연히 걸러진다.** 후보 목록 자체가 실제 근무
기록이라, 목록에 없는 날은 애초에 자동 연결로 넣을 수 없다.

**2026-11-25 추가 — 후보 = 저장할 수 있는 기록(한 조건).** 후보 목록과 저장 확인이 같은 상수를 쓴다
(`LINKABLE_ATTENDANCE_EXCLUDED_STATUS` · `LINKABLE_CLEANING_STATUS`). 둘이 달랐다 — 후보는 무효 근태도 보여 줬고,
저장은 취소 · 「못 했어요」로 닫은 청소도 받았다. 좁은 쪽으로 맞췄다:
- 근태: `invalid` 가 아닌 기록(DB 검사 트리거와 같은 조건). 무효 근태는 이제 후보에도 안 나온다.
- 청소: 「청소한 기록」 = `status = 'completed'` 이고 `closed_without_cleaning = false`(문서 45 표 3). 이제 저장에서도 확인한다 — 아니면 `invalid_link`.
DB 트리거는 더 넓은 조건 그대로다(적용된 마이그레이션은 고치지 않는다). 후보 목록의 읽기 오류는 삼키지 않고 던진다(화면은 오류 화면) —
근무지 · 방 · 건물을 못 읽은 것이 「건물 이름 없음」으로 보이지 않게.

## 정정 요청 — 자정을 넘는 퇴근은 다음 날로 (2026-10-01)

> **바뀜(2026-11-11):** 직원 정정 요청은 더 이상 다음 날로 넘기지 않는다 — 아래 「근태 점검 1차」 참고.
> 관리자 수기 입력 · 직접 수정은 지금도 이 규칙(`resolveClockOutAfterClockIn`)을 쓴다.

직원 정정 요청(`createAttendanceCorrectionRequest`)이 희망 퇴근 시각을 **항상 운영일과 같은 날**로 붙였다.
22:00 출근 · 06:00 퇴근 같은 야간 근무를 요청하면 퇴근이 출근보다 앞선 값으로 저장됐고, 관리자가 승인하는
순간 순서 검사(`validClockOrder`)에 걸려 `invalid` 로 떨어졌다. 관리자 수동 수정·수동 생성은 이미 다음 날로
넘기고 있어서 **같은 일을 두 경로가 다르게** 하고 있었다.

- 규칙: 같은 날로 붙인 퇴근이 출근 **이후가 아니면** 다음 날로 넘긴다. 비교 기준은 희망 출근, 없으면 그
  세션의 실제 출근. 비교할 출근이 없으면(세션 없는 예외 요청에 퇴근만 적은 경우) 같은 날 그대로.
- 두 경로가 한 함수를 쓴다: `resolveClockOutAfterClockIn` (`src/lib/attendance-clock.ts`). 회귀 테스트
  `src/lib/__tests__/attendance-clock.test.ts`.
- 자정을 넘는 값은 승인 시 기존 규칙대로 `review_required` 로 걸린다(바뀐 것 없음).

## 예외 정정 요청 — 근무 날짜를 고른다 (2026-10-01, 마이그레이션 `202610010002`)

세션 없는 예외 요청(QR·GPS 실패 등으로 기록 자체가 없는 날)은 날짜를 고를 수 없어 **늘 오늘로** 접수됐고, 날짜를
어디에도 저장하지 않았다. 어제 기록이 없다는 걸 오늘 알면 어제 근무가 오늘 날짜로 들어갔다.

- 폼(`attendance-correction-form.tsx`): 세션이 없을 때만 **「근무 날짜」** 칸(필수, 기본 오늘)을 보인다. 날짜 시트는
  입사일 시트(`hire-date-picker.tsx`)를 `title` · `minDate` 로 넓혀 재사용 — 오늘 이후와 전월 1일 이전은 막힌다.
  i18n `attendance.corrFieldWorkDate`(근무 날짜 / 勤務日 / Work date), `corrSessExceptionNote` 문구 교체(ko/ja/en).
- 서버(`createAttendanceCorrectionRequest`): `targetDate` 를 받아 형식 · 오늘 이후(`out_of_range`) · 당월/전월 창을
  다시 검사한다. 희망 시각은 그 날짜에 붙는다(자정 넘김 규칙은 위 절 그대로).
- 저장: `attendance_correction_requests.target_date date`(세션 없는 요청만, 세션 요청은 null — 세션 운영일이 날짜).
  기존 예외 요청은 희망 출근(없으면 퇴근)의 도쿄 날짜로 채웠다(당시 0건). 월 마감 판정은 계속 `target_month` 를 쓴다.
- **대기 중 요청 덮어쓰기(supersede) 짝**도 `target_month` → `target_date` 로 바꿨다. 날짜를 고를 수 있게 된 뒤로
  같은 달 다른 날 요청끼리 덮으면 앞 요청이 사라지기 때문이다.
- 표시: 직원 요청 상태 화면(`toRequestView`)과 관리자 정정 목록(`getAdminAttendanceCorrections`)이 세션이 없으면
  `target_date` 로 날짜를 보여 준다(예전에는 빈칸).

## 관리자 근태 — 큐 1,000행 · 방치 표시 (2026-10-01)

- **검토 목록 1,000행 잘림**: `getAttendanceReviewQueue` 가 `limit`(관리자 큐 5,000)을 걸어도 PostgREST 상한 1,000행에서
  조용히 잘렸다. `limit` 에 닿거나 마지막 쪽이 올 때까지 1,000행씩 읽는다(정렬 끝에 `id`). 휴게 합계 · 정정 상태 조회는
  세션 id 를 200개씩 나눠 `.in()` 한다(URL 길이). 당시 한 달 47건이라 화면 변화는 없다.
- **방치 세션을 관리자 수정으로 닫을 때** `abandoned_at` 을 지운다 — 정정 승인 경로는 이미 지우고 있었다.

## 휴게 차감 · 정정 승인 순서 (2026-10-05)

**급여에서 빼는 휴게는 근무 시간 안의 것만** — `breakSecondsBySession`(`src/lib/attendance-pay-calculation.ts`, 테스트
`attendance-break-window.test.ts`). 직원 월 급여 · 관리자 검토/급여 · 일별 장부가 같은 함수를 쓴다.

- 휴게를 세션의 [출근, 퇴근] 안으로 자른다. 관리자가 출퇴근 시각을 옮겨 휴게가 근무 밖으로 나가면 그 부분은 빼지 않는다
  (전에는 근무 밖 휴게도 그대로 차감).
- **닫힌 세션에 열린 휴게**가 남았으면 퇴근 시각에 끝난 것으로 본다. 모바일은 휴게 중 퇴근을 막지만 관리자 수정 · 정정
  승인으로 닫으면 휴게가 열린 채 남는다 — 전에는 그 휴게를 아예 빼지 않아 과지급이었다. 휴게 종료도 퇴근도 찍지 않고
  떠난 경우라 그 뒤는 일하지 않은 시간으로 본다. 아직 열린 세션의 열린 휴게는 세지 않는다.

**정정 승인은 「요청 승인 확정 → 세션 반영」 순서**(`approveCorrectionRequest`).

- 요청을 먼저 `approved` 로 바꾼다(내가 잡은 `in_review` 일 때만 — 동시에 누른 두 번째 승인은 여기서 떨어진다).
- 그다음 세션을 바꾸거나 만든다. **0행이면 실패**로 보고(`review_state` 조건에 걸린 경우) 요청을 `in_review` 로 되돌린다.
  전에는 0행이어도 성공으로 보고 「세션은 그대로인데 요청만 승인」이 될 수 있었다.
- 두 쓰기가 한 트랜잭션은 아니지만 어긋난 채 끝나는 길은 없다. 감사 로그는 반영이 성공한 뒤에 남긴다.

## 화이트 리디자인 — 근태 운영 개요 · 근태 홈 (2026-10-13)

시안 Att-PC · Att-Phone · Att-Fold · Att-Tablet 그대로. 규칙은 `docs/design/05-white-redesign.md`.

- **관리자 위 탭 줄(7개 탭 공용, `.subnav`)**: 상자 대신 글자 탭 + 밑줄, 아래 가는 줄. 아이콘은 감추고 개수는 탭 옆 작은 숫자(긴급 = 빨강). 오른쪽 달 선택은 그대로.
- **근태 운영 개요**: 숫자 줄 5칸(검토 필요 세션 — 긴급이 있으면 빨강 · 정정 요청 · 급여(예상) · 제외 기록 · 교통비 대기) → 즉시 검토(검토 필요 세션 | 정정 요청 두 칸,
  줄 = 이니셜 · 이름 · 날짜 · 시각 · 현장 · 오른쪽 글자 배지 — 긴급 빨강 / 검토 필요 주황 / 정정 항목 보라) → 급여 · 교통비 요약(숫자 셋 · 안내 줄). 카드 상자 없음.
  공용 흰 프리미티브(`.wkpis` · `.wsec` · `.wcols` · `.wrow` · `.wtag` · `.wstats`)를 `admin-console.css` 맨 아래에 새로 두었다 — 다음 화면들도 쓴다.
- **근태 홈(모바일)**: 인사말 대신 제목 「근태」 + 「날짜 · 이름 님」. 링(근무 중 보라, 시 · 분 · 초 같은 크기) → 방법 두 글자(GPS + QR 보라 · Wi-Fi 준비중 회색) →
  출근 장소 · 시각 옅은 칸 → **휴게 시작 | 퇴근하기 나란히**(출근 전은 「출근하기」 한 줄) → 바로가기 줄(옅은 보라 아이콘 칸, 상자 없이 가는 줄). 휴게 중 화면은 구조 그대로 색만.
- 고친 것: 근무 중 화면에 퇴근 미기록 배너가 **두 번** 그려지던 것, 바로가기 「교통비 제출」 오른쪽의 **가짜 금액 ¥13,160 · 「작성 중」**(실데이터가 아니었다) 제거.
- 넓은 화면: 폴드 = 가운데 560px 한 줄, 태블릿 가로 = 왼쪽 링 · 버튼 | 오른쪽 바로가기(기존 그대로).
- **근태 검토 목록(2026-10-13)**: 공용 표 · 배지 · 보기 탭을 흰 톤으로(디자인 05번). 보기 탭 · 열 · 일괄 선택 · 근무 추가 · 상세 패널 동작은 그대로. 긴급 줄의 왼쪽 빨간 막대는 없앴다(빨간 「긴급」 배지는 그대로).
- **디테일 다듬기(2026-10-13 시안 컨펌 → 구현)**:
  - 근태 개요 검토 필요 세션 줄의 배지가 사유를 말한다 — **퇴근 누락**(퇴근 기록 없음) · **장시간**(인정 12시간 초과) · **이상 감지**(시스템 표시), 긴급이면 「긴급 · 사유」. 위치(현장 밖) 같은 측정할 수 없는 사유는 쓰지 않는다.
  - 근태 홈 링 아래 「오늘 누적 근무 · **8시간 기준**」(링이 무엇을 기준으로 차는지).
  - 근태 홈 태블릿 가로에 **오늘 기록**(출근 · 현장 · 시각, 휴게 중이면 시작 시각, 끝난 휴게는 횟수 · 합계) — 왼쪽 아래 빈 곳. 휴게 시작 · 끝 각각의 시각은 지금 화면 데이터에 없어 합계로 보여 준다.
  - 바로가기 이름 · 순서를 시안대로: **근무 기록 · 급여 · 연차 · 출근자 명단 · 교통비 정산**. 연차의 오래된 「NEW」 배지 제거, 교통비의 고정 문구 「6월 정산 장부」 → 「이번 달 정산」.
- **HIG 다듬기 2차(2026-10-19, 시안 A2Att-Phone · Fold · Tablet)**:
  - 링 **240 · 두께 12**, 가운데 시간 **34**(초는 옅은 회색) — 숫자가 링에 닿지 않게(전 252 · 14 · 44). 상태 「근무 중」 15 + 옅은 고리 점.
  - 방법은 색 알약 대신 링 아래 **회색 글자 한 줄** 「GPS+QR · Wi-Fi 준비 중」.
  - 출근 현장 · 시각 칸 54 · 값 16/600, 버튼 높이 50.
  - 「바로가기」 구역 제목 17/600(위 구분선 없음). 줄 = 아이콘 36 · 이름 16/500 · 설명 13 · 최소 62 · 오른쪽 ›, 구분선은 공용 규칙(0.5px · 글자 시작점 48부터).
    급여 눈 버튼은 보이는 원 28 그대로, 누르는 자리 44.
  - 넓은 화면: 폴드 = 가운데 520px 한 줄. 태블릿 가로 = 제목 아래 **두 칸 같은 폭** — 왼쪽 링 · 현장/시각 · 버튼, 오른쪽 바로가기 + **오늘 기록**(근무 중일 때, 줄 16/13 · 52 · 구분선 20부터).
    오늘 기록은 왼쪽 아래 → 오른쪽 바로가기 아래로 옮겼다. 코드: 화면을 `.att-main` · `.att-side` 두 덩어리로 나눔(폰은 위아래 그대로).

## 화이트 리디자인 — 출근 QR (2026-10-13, 시안 AttQR-Phone · Fold · Tablet · AttQRFail-Phone · AttQRLand-Phone)

- `attendance-capture.tsx`: 스캔 화면을 **화면 전체 어두운 화면**으로(셸 위 `<body>` 포털 — 레일 · 사이드바까지 덮음). 카메라 영상 위 어두운 막에 사각 구멍, 위 「출근(퇴근) QR을 비춰 주세요」 + 안내, 아래 GPS 알약(확인됨 초록 · 확인 중 깜빡임 · 꺼짐 빨강), 카메라 실패면 「카메라 다시 시도」, 맨 아래 「QR을 못 찍나요? 정정 요청 ›」.
  방식 카드(GPS+QR · Wi-Fi 준비중) · 「1/2 · QR 스캔」 단계 표시는 뺐다. 위층이라 화면 스와이프 뒤로가기가 닿지 않아 **왼쪽 위 ×**(사진 뷰어와 같은 방식, `data-native-back-overlay`) · Esc · 안드로이드 뒤로가기로 나간다.
- **현장 QR 로 연 경우**(2026-12-01 다듬음, 시안 qr-unslop): 카메라 없는 **흰 화면 한 장** — 체크 원 · 「현장 QR을 읽었어요」 · 건물 이름(한 번만) · 「지금」 도쿄 HH:mm(분 경계마다 갱신) · 「위치」 점 + GPS 문구 · 아래 「출근할까요, 퇴근할까요?」 + 출근(보라) · 퇴근(회색) 두 단추 + 정정 요청 링크. 기억된 기기면 이름 · 안내 작은 글. 못 쓰는 QR이면 제목 「…」 + 「앱에서 직접 스캔하기」. 폰은 위에서 시작 · 단추 맨 아래, 폴드 · 태블릿은 세로 가운데. 스캔 화면은 안내 글 대비 · 스캔선 빛 번짐 제거 · 정정 요청 44px 알약 · 600px↑ 틀 280px.
- **결과 시트**: 아이콘 · 제목 · 한두 줄 · 버튼(성공 「확인」, 실패 「다시 시도」 또는 「홈으로」) · 필요하면 정정 요청 링크. 상자형 안내(failnote) · 칩 · 요약 표는 뺐다. 현장 밖이면 「○○ 반경 nm 밖이에요」 · 「지금 약 …떨어져 있어요」(1km 미만 m, 이상 km · 10km 미만 소수 한 자리 · 천 단위 구분, `src/lib/attendance-format-distance.ts`).
  실패 시트는 스캔 화면(`.att.capw`, z-index 90) 위에 떠야 하므로 `zIndexClassName="z-[100]"` 을 준다. 기본 `z-[80]` 이면 뒤에 깔려
  현장 밖 · 다른 건물 QR 을 찍었을 때 꺼진 카메라의 검은 화면에서 멈춘 것처럼 보였다(2026-10-28 수정).
- **움직임**: 코너가 천천히 숨쉬고 스캔선이 오르내림 → QR을 잡으면 코너가 보라로 조여지고 짧은 진동(`haptic("light")`) → 성공이면 체크가 그려지며 성공 진동, 실패면 아이콘이 짧게 흔들리며 오류 진동. 현장 QR 판은 아래에서 올라옴. `prefers-reduced-motion` 이면 모두 끔.
- **출근 · 퇴근 완료 화면(2026-10-14, 시안 Motion-B2-FirstWin-Phone · Motion-B2-ClockIn-Phone)**: 성공은 시트 대신 **흰 화면 한 장**(`ClockDone`, `clock-done.css`) — 초록 점 자리에서 흰 화면이 퍼지고 → 점이 스프링으로 자리 잡으며 체크 · 고리 → 「출근 완료」 → 얇은 큰 시각(자리마다 아래서 올라옴) → 「현장 · 날짜」 → 근무 시작 선(「09:02 출근 · 근무 시간 기록 중」, 퇴근이면 「퇴근 · 오늘 근무를 마쳤어요」) → 보라 「확인」. 실패는 지금 시트 그대로.
  **「첫 출근을 환영해요 / ○○님, 오늘부터 함께해요」는 첫 출근에만**(사용자 결정) — 서버(`submitAttendanceScan`)가 출근을 넣은 뒤 이 조직에서 내 근무 기록이 1건뿐이면 `firstEver: true` 를 준다(세기 실패면 평소 화면). 이름 밑줄이 그어지고 작은 빛 알갱이가 흩어짐. 이름은 캡처 페이지가 세션(또는 기억된 기기) 이름을 넘긴다.

## 화이트 리디자인 — 시급 관리 (2026-10-13, 시안 AttRate-PC)

- **표**(`attendance-wages-client.tsx`): 카드 · 고용형태 배지 · 「n구간」 대신 직원(역할 · 시급/정규직) · **현재 시급**(굵게, 없으면 회색 「시급 미적용」) · 적용 시작일 · **최근 변경**(「¥1,600 → ¥1,700」, 한 번뿐이면 「처음 설정」) · **변경 이력**(「n회」). 숫자 열 오른쪽 정렬. 탭 · 엑셀/PDF · 달 고르기 · 상세 패널은 그대로.
  - **고용 형태 미정 표시(2026-12-10, 0-J J3d).** `employment_type_history` 줄이 없는 사람(`employment = "unknown"`)은 이름 아래에 「시급」 대신 주황 글자
    **「고용 형태 미정」**(`wageTagUnknown` — ja 「雇用形態未設定」 · en 「Employment type not set」)을 띄운다. 예전에는 `salaried ? 정규직 : 시급` 이라 미정인 사람이
    시급으로 보였다. 위쪽 칩 개수(전체 · 시급 · 정규직 · 확인 필요)는 원래부터 `employment === "hourly" / "salaried"` 로만 세서 미정은 「전체」에만 든다(바뀜 없음,
    따로 「미정」 칩은 두지 않음). 사람을 눌러 상세 패널에서 고용 형태를 고르면 첫 이력 줄이 저장된다(`setEmploymentType` — 미정이면 늘 「바뀜」으로 본다).
- **추가수당**(`attendance-allowances-section.tsx`): 카드 · 아이콘 배지 · 배지 묶음 대신 제목 · 설명 · 「추가수당 추가」 → 표(날짜 · 직원 · 메모 · 구분 · 방식 · 금액 · 빨간 글자 「취소」, 취소된 줄은 회색 취소선 + 「취소됨」).
  **입력은 오른쪽 패널**(시안 AttAllowAdd-PC — 화면 폭 전체 폼이 길쭉하다는 지적): 날짜 · 대상(전체 시급직 / 특정 직원 → 직원 고르기) · 구분(추가수당 / 특별수당) · 방식(일 고정 / 시간당 추가) 토글 · 금액 · 메모 이름표 칸 · 안내 · 빨간 오류 한 줄 · 저장. 닫기는 패널 위 × 하나(중복 닫기 제거). 취소 확인 창 버튼은 「그대로 두기 · 추가수당 취소」(둘 다 「취소」라 헷갈리던 것).
- **연차 대리 신청 창**(`leave-request-modal.tsx`): 신청 대상은 브라우저 기본 목록 대신 공용 `AdmDropdown`(9명 이상이면 검색), 창 안 두 칸 날짜의 왼쪽 달력은 왼쪽 기준으로 펼쳐 창 밖으로 잘리지 않게.

## 화이트 리디자인 — 연차 (2026-10-13, 시안 AttLeave-PC · AttLeaveHomeM · AttLeaveNewM · AttLeaveHistM · AttLeaveCalM)

- **PC**(`leave-queue-client.tsx`): 보기 탭(승인 심사 · 팀 캘린더 · 직원 잔여·부여 · 문서 · 이력)은 아이콘 · 보라 채움 없는 글자 세그, 오른쪽에 **내 연차 신청 · 대리 신청**(모든 보기에서).
  숫자 카드 3장(승인 대기 · 이번 주 휴가자 · 잔여 이상)은 뺐다 — 상태 세그 건수로 충분. 상태 세그 · 검색 · 종류 · 정렬 · 표 · 상세 패널 · 다른 보기 내용은 그대로.
- **모바일 연차 홈**(`leave-home.tsx`): 「연차 · 2026년」 → 큰 「사용 가능 n일」 → 「부여 · 사용 · 승인 대기 n건」 + 막대(사용 | 남음) → 다음 자동 부여 · 특별휴가(4년 보너스) 줄 → 연차 신청하기 · 연차 캘린더 › · 신청 내역 › → 최근 신청 줄(종류 · 일수 / 기간 · 신청일 / 상태).
  태블릿 가로는 오른쪽에 최근 신청 · 부여 규칙. 셸은 `wide`, 하단 탭 다시 보임(아래 고정 버튼 없앰).
- **신청서**(`leave-form.tsx`): 신청일 · 신청자 회색 칸 → 제목 아래 「이름 · 10/13 신청」. 시작 · 종료(반차면 날짜 하나)는 테두리 이름표 칸(누르면 기존 기간 시트), 종류 · 단위(종일 · 오전 반차 · 오후 반차 — 경조 휴가면 숨김)는 칩, 사용 일수 한 줄, 사유(300자) · 비상 연락처 이름표 칸, 안내, 임시 저장 · 신청 제출(제자리).
  태블릿 가로 오른쪽은 유급 휴가면 「신청 후 남는 연차」(지금 − 이번), 다른 종류면 「지금 남은 연차」 + 「유급 연차에서 빠지지 않아요」. 페이지가 `getMyAnnualLeaveSummary` 로 남은 연차를 넘긴다.
- **신청 내역**(`leave-history.tsx`): 「신청 내역 · 2026년 · n건」 + 「+ 신청」, 글자 탭(건수), 줄(종류 · 일수 / M/D 기간 · 신청일 / 상태 색 글자). 카드 · 종류 아이콘 · LV 코드 · 아래 고정 버튼 제거. 상세 · 취소 시트와 임시 저장 줄 밀어서 삭제는 그대로(빨간 삭제 바탕은 열릴 때만).
- **연차 캘린더**(`leave-calendar.tsx`): 「연차 캘린더 · 2026년 10월 · 승인된 휴가만」 + 월 알약, 월요일 시작 달력에 휴가 있는 날 점(지난 날 회색), 「이번 달 휴가」 줄(이름 · 종류 / 기간 · 일수 / 오늘 휴가 · 지난 휴가). 예전 색 리본 · 아바타 색 · 종류 칩은 뺐다. 내 휴가 / 팀 휴가 구분은 데이터에 신청자 id 가 없어 쓰지 않는다.

### HIG 다듬기 2차 — 연차 홈 (2026-10-20, 시안 A2Leave-* · 지금 A2LeaveNow-* 나란히)

기능 · 배치는 그대로. 처음엔 홈만(`.lvw--home`) 바꿨고, 같은 날 신청서 · 내역 · 캘린더 시안이 승인되면서 아래 규칙을 연차 화면 공용(`.lvw`)으로 올렸다:
- 줄 사이 선: 모든 줄 **위**에 긋던 것 → **줄 사이에만**(앞 아이콘 없는 줄이라 끝까지, 묶음 첫 줄 위 선 없음 — 공용 구분선 규칙).
- 묶음 제목 「최근 신청 · 연차 부여 규칙」 15/700 → **17/600 · 높이 44**, 「전체 ›」 15 · 누르는 자리 44.
- 줄 제목 15 → 16, 아래 줄 12 → 13, 오른쪽 「+n일」 14 → 15. 상태 글자 13/600 그대로.
- 「2026년」 · 「사용 가능 연차」 · 「부여 · 사용 · 승인 대기」 13 → 15, 범례 12 → 13. 큰 숫자 40 그대로.
- 「연차 캘린더 › · 신청 내역 ›」 14 → 15 · 누르는 자리 높이 44. 부여 규칙 줄 16 · 빈 화면 15.

### HIG 다듬기 2차 — 연차 신청서 · 신청 내역 · 캘린더 (2026-10-20, 시안 A2LeaveForm-* · A2LeaveHist-* · A2LeaveCal-* · 지금 *Now-* 나란히)

기능 · 배치는 그대로(`leave.css` 끝 블록 + 위 공용 블록):
- **신청서**: 입력칸 글자 15 → **16**(16 미만이면 iOS 가 누르는 순간 화면을 확대한다) · 칸 높이 48 → 50 · 칸 이름 12 → 13 · 「0 / 300」 11 → 12.
  종류 · 단위는 보라 알약 칩(38 · 14) → **나눔 버튼**(회색 판 위 흰 칸 하나 = 고른 것, 요청 「전체 | 내 요청」과 같은 모양 · 보이는 36 · 누르는 자리 44 · 15, 칸 폭은 글자에 맞추고 남는 폭을 나눔 — en 「Bereavement」도 한 줄).
  묻는 줄 · 「사용 일수」 15 · 「총 n일」 17 · 오류 · 안내 13 · 태블릿 「신청 후 남는 연차」 17 · 계산 줄 15. 마크업 · 동작(aria-pressed) 그대로.
- **신청 내역**: 탭 40 → 44 · 14 → 15, **탭 아래 끝까지 긋던 선 없음**(고른 탭 밑줄만 — 사용자 지시), 「+ 신청」 15 · 누르는 자리 44, 줄 16 / 13, 위 줄 · 빈 화면 15.
- **캘린더**: 「‹ 10월 ›」 동그라미 32 → 36 · 누르는 자리 44 · 달 글자 15, 날짜 14 → 16 · 요일 · 범례 13, 「이번 달 휴가」 17 · 「n건」 15 · 줄 16 / 13 · 줄 사이에만 선.

## 화이트 리디자인 — 출근자 명단 (2026-10-13, 시안 AttRoster-PC · AttRosterM-Phone · Fold · Tablet)

- **PC**(`attendance-roster-client.tsx`): 날짜 고르기는 근태 탭 줄 오른쪽의 공용 피커 그대로. 본문 위 한 줄 = 날짜 제목 + 「● 실시간 · 15:40 갱신」(지난 날짜는 「과거 날짜 · 읽기 전용」) + **근무지 · 상태 고르기**(공용 `AdmDropdown`, 화면 안 필터).
  숫자 넷 — 근무 중(휴게 포함, 「휴게 n명 포함」) · 퇴근 완료 · 검토 필요(빨강) · 무효 세션. 표: 직원(역할) · 근무지(퇴근지가 다르면 「A → B」) · 출근 · 퇴근 · 휴게 · 상태(색 글자) · 전화(근무 · 휴게 중이고 번호가 있을 때).
  **휴게 칸**은 휴게 중이면 「11:30 –」(시작 시각), 끝난 휴게만 있으면 합계 「30분」 — 휴게마다의 시작 · 끝 시각은 명단 데이터에 없다. 상태별 묶음 머리 · 세션 코드 · 맨 아래 읽기 전용 안내는 뺐다. 10초 자동 갱신은 그대로.
- **모바일**(`attendance-roster.tsx`): 주간 스트립 대신 제목 · 「오늘 n명 출근 · ● 실시간」 → ‹ 날짜 ▾ ›(누르면 달력 시트) · 오늘 → 상태 막대 + 범례(근무 중 · 퇴근 · 검토 필요 · 무효) → 줄(이름 · 역할 · 현장 · 출근 → 퇴근 · 상태 · 전화), 근무 중 먼저.
  **태블릿 가로**는 왼쪽 달력(월요일 시작, 오늘 이후 못 고름, 「오늘」) + 그날 요약(막대 · 세로 범례) | 오른쪽 「오늘 출근자 · n명」 줄. 셸은 `wide`(이전 `split` 대신 — 상세 칸이 없는 화면).

### HIG 다듬기 2차 — 출근자 명단 (2026-10-20, 시안 A2Roster-* · 지금 A2RosterNow-* 나란히)

기능 · 배치는 그대로(`attendance.css` 의 `.att--rosterw` HIG 블록):
- 제목 「출근자 명단」 24/900 → **34/700**(다른 화면과 같은 큰 제목), 「오늘 n명 출근 · 실시간」 12/700 → 15 보통 굵기.
- 날짜 줄 ‹ › 36 → 44 · 날짜 17/600 · 「오늘」 34/13 → 44/15.
- 줄 사이 선: 모든 줄 위 · 화면 끝부터 긋던 것 → **줄 사이에만, 글자 시작점 50부터**(이니셜 38 + 간격 12, 공용 구분선 규칙).
- 이름 15/600 → 16/500 · 역할 · 「현장 · 출근 → 퇴근」 12 → 13 · 전화 40 → 44. 상태 글자 13/600 그대로.
- 태블릿 가로: 달력 ‹ › 32 → 44 · 달 17/600 · 요일 13 · 날짜 16 · 「오늘」 44/15 · 상태 요약 줄 40 → 44 · 오른쪽 제목 17/600 · 높이 44 · 「근무 중 먼저」 13.

## 화이트 리디자인 — 교통비 (2026-10-13, 시안 AttTransport-PC · AttTransportM-Phone · Fold · Tablet)

- **PC 교통비 검토**(`attendance-transport-client.tsx`): 숫자 줄 3칸 · 비활성 상태 필터 칩 대신 **상태 탭** — 검토 대기(제출 · 검토 중) · 보완 요청 · 승인 · 반려 · 제출 전(미제출 · 작성 중).
  첫 탭은 검토 대기, 비어 있으면 정산서가 있는 첫 탭. 표 열: 직원(아래 상태) · 건수 · 제출 금액(굵게) · 증빙(「영수증 n」 / 빨강 「누락 n」) · **제출일**.
  제출일을 위해 관리자 요약(`getTransportReportSummaryForAdmin`)과 `AdminTransportRow` 에 `submittedAt` 을 더했다.
  상세 패널: 위 한 줄(증빙 누락 n · 상태) · 이름 · 「달 · n건」 · 날짜 줄(9/11 · 출근지 · 영수증 작은 사진 / 「증빙 누락」 · 금액) · 합계, 아래 버튼 **반려(글자) · 보완 요청 · 승인**. 승인 · 반려 · 보완 요청 · 다시 열기 동작과 사유 입력은 그대로.
- **모바일 교통비 정산**(`transport-statement.tsx`): 정산서 카드 대신 제목 「교통비 정산」 · 「9월 · 아직 제출 전」(보완 요청 · 반려는 빨강) · 「+ 추가」, 보완 요청 · 반려면 **관리자 메모**,
  「9월 합계 · n건」 + 큰 금액, 날짜 줄(출근지 · 맥락 · 「영수증 n장」 / 빨강 「증빙 누락」), 영수증 없는 건 안내 한 줄, 「9월 교통비 제출」(보완 요청 · 반려면 「고쳐서 다시 제출」). 제출 후에는 「확인할 때까지 고칠 수 없어요」.
  태블릿 가로는 왼쪽 제목 · 합계 · 제출 · 「+ 교통비 추가」 | 오른쪽 「9월 내역」. 줄을 누르면 상세 · 고치기 · 삭제 시트(기존 그대로).
  **눌러도 아무 일 없던 「엑셀」 버튼은 뺐다**(직원용 엑셀 내보내기는 아직 없음).

### HIG 다듬기 2차 — 교통비 정산 (2026-10-20, 시안 A2Trn-* · 지금 A2TrnNow-* 나란히)

기능 · 배치는 그대로(`transport.css` 의 `.trnw` HIG 블록):
- 제목 「교통비 정산」 24 → **34/700**(다른 화면과 같은 큰 제목), 「10월 · 아직 제출 전」 13 → 15. 「+ 추가」 36/14 → 44/15.
- 줄 사이 선: 모든 줄 위(첫 줄 위 포함) → **줄 사이에만**(날짜 글자가 왼쪽 끝이라 끝까지 — 공용 구분선 규칙).
- 건물 15 → 16 · 「현장 · 영수증 n장 / 증빙 누락」 12 → 13 · 금액 15 → 16. 날짜 13 그대로.
- 「n월 합계 · n건」 · 영수증 안내 · 잠금 안내 · 빈 화면 15. 반려 메모 이름 13 · 본문 15. 합계 숫자 30 / 40 그대로.
- 태블릿 가로: 「+ 교통비 추가」 46 → 50 · 오른쪽 「n월 내역」 17/600 · 높이 44 · 「줄을 눌러 고치기」 13.

## 화이트 리디자인 — 정정 요청 · 정정 요청 상태 (2026-10-13, 시안 AttCorr · AttCorrStatus)

- **정정 요청**(`attendance-correction-form.tsx`): 제목 아래 한 줄(기록에서 왔으면 「날짜 · 현장」, 기록 없는 날이면 「기록 없는 날 · 이번 달 · 지난달만」).
  출처 기록 카드는 뺐다. 기록 없는 날이면 맨 위 **근무 날짜** 칸. 「무엇이 잘못됐나요?」 사유 6가지(출근 누락 · 퇴근 누락 · 시각 오류 · 장소 오류 · 인증 실패 · 기타 — 실제 값 그대로),
  출근 · 퇴근 · 현장 · 「메모 · 선택」은 **테두리 이름표 칸**(로그인 칸 모양), 사진(선택 · n/5), 보내기 버튼은 맨 아래 제자리(화면 아래 고정 막대 아님) + 안내 한 줄. 보내는 값 · 검사 · 사진 올리기는 그대로.
- **태블릿 가로**: 오른쪽에 **내 정정 요청(최근 30일)** — 날짜 · 사유 · 요청 시각 · 상태(대기 · 검토 중 보라, 반려 빨강). 누르면 그 요청의 상태 화면.
  새 조회 `listMyCorrectionRequests()`(`src/lib/attendance-corrections.ts`, 본인 것만 · 도쿄 기준 30일 · 최대 20건).
- **2026-12-01 docs-corr unslop**(시안 https://claude.ai/artifact/VPYYG15XGCf3afgrdhV2HV): 기록 없는 날 한 줄 「이번 달 · 지난달 근무만 고칠 수 있어요」, 아래 안내 「관리자가 확인한 뒤에 기록에 반영돼요」(13px).
  사유는 같은 크기 칸 격자 — 폰 2열 · 600px↑ 3열, 44px · 12px, 고른 칸 옅은 보라 + 안쪽 1.5px 보라 선(긴 en 라벨은 칸 안 줄바꿈). en 「인증 실패」 = 「Verification failed」.
  **내 정정 요청은 폰 · 폴드에서도 폼 아래**(36px 띄움, 줄 사이 0.5px 선) — 태블릿 가로는 오른쪽 sticky 그대로. 테스트 `src/lib/__tests__/docs-corr-unslop-render.test.tsx`.
- **정정 요청 상태**(`attendance-correction-status.tsx`): 제목 「정정 요청 상태」, 아래 「날짜 · 사유」. 상태 한 마디 + 큰 문장(기다리는 중 · 확인 중 · 반영됨 · 반려됨 · 철회함),
  세로 진행(요청됨 시각 → 검토 중 → 승인/반려/철회 시각 · 처리한 사람), 요청 내용(요청한 시각 · 현장 · 메모 · **사진 미리보기**, 누르면 원본), **관리자 답변**(승인 · 반려에 답변이 있을 때),
  아래 「근무 기록에서 보기 ›」(승인) · 「다시 요청 ›」(대기 · 반려) · 요청 철회(대기 · 검토 중, 확인 시트 그대로). 원래 기록 줄은 상태 데이터에 없어 넣지 않았다.

## 화이트 리디자인 — 근무 기록 (2026-10-13, 시안 AttHist-Phone · Fold · Tablet)

- 화면 이름 「근태 이력」 → **「근무 기록」**(ko · ja 勤務記録 · en Work log). 제목 아래 「8월 · 2일 근무 · 32분」 — 합계는 **정상 기록만**(검토 필요 · 무효 · 진행 중 제외, 급여 인정 시간과 같은 기준).
- 노란 경고 박스 대신 제목 아래 빨간 글자 한 줄 **「검토 필요 n건 ›」**(1건이면 그 기록 상세, 여러 건이면 고르기 시트). 검토 필요 = 검토 대상 · 이상 감지 · 퇴근 누락.
- 위쪽 오늘 요약 카드(실시간 타이머)는 뺐다 — 근태 홈이 맡는다. 진행 중 기록 줄의 근무 시간은 1분마다 다시 센다.
- **달력**(월요일 시작): 근무한 날 보라 점, 검토 필요한 날 빨간 점, 오늘 이후 옅게. 기록 있는 날을 누르면 그 날짜 줄로 스크롤. 달 이동은 급여와 같은 월 알약.
- **날짜별 줄**: 「09:02 → 근무 중」 · 「17:35 → 09:20 **+1일**」(퇴근이 다음 날 이후면 며칠 뒤인지, 도쿄 기준), 아래 현장 · 방식 · 휴게 n분. 오른쪽 근무 시간과 한 마디 —
  근무 중 · 무효 · 정정 요청됨/검토 중 · 「퇴근 누락 · 정정 요청」 · 검토 필요 · 장시간(12시간 초과) · 정정 승인/반려. 줄을 누르면 상세 시트(태블릿은 가운데 카드) — 상세 내용 · 정정 요청 버튼은 그대로.
- 태블릿 가로: 왼쪽 제목 · 달력(따라 내려옴) | 오른쪽 「8월 기록」 줄. 이전의 오른쪽 상세 칸은 없앴다(상세는 시트).

### HIG 다듬기 2차 — 근무 기록 · 정정 요청 · 정정 요청 상태 (2026-10-20, 시안 A2AttHist-* · A2AttCorr-* · 지금 *Now-* 나란히)

기능 · 배치는 그대로(`attendance.css` HIG 블록):
- 세 화면 제목 24/900 → **34/700**(다른 화면과 같은 큰 제목), 아래 줄 12/700 → 15 보통 굵기.
- **달 넘기기(공용 `MonthSwitcher` — 급여 화면도 같이)**: 동그라미 30 → 36 · 누르는 자리 44 · 달 글자 13/800 → 15/600.
- **근무 기록**: 「검토 필요 n건 ›」 15 · 높이 44, 범례 · 요일 13, 날짜 16, 날짜 묶음 제목 15/700(태블릿 14) → **17/600 · 높이 44**, 줄 사이 선은 줄 사이에만(묶음 제목 아래 선 없음 — 시각 글자가 왼쪽 끝이라 끝까지), 시각 16 · 「현장 · 방법 · 휴게」 13 · 근무 시간 16 · 상태 13 · 「+1」 10 → 11, 빈 화면 15. 태블릿 오른쪽 제목 17/600 · 44 · 안내 13.
- **정정 요청**: 입력칸 글자 15 → **16**(메모 칸이 누르면 iOS 가 확대하던 자리) · 칸 48 → 50 · 칸 이름 13, 묻는 줄 15, 사유 칩 38/14 → 44/15 · 고른 칩은 꽉 찬 보라 → **옅은 보라 바탕 + 보라 글자**, 사진 ✕ 보이는 22 · 누르는 자리 44, 안내 13. 태블릿 「내 정정 요청」 제목 17/600 · 44, 줄 16/500 · 13, 줄 사이 선은 글자 시작점 12부터, 빈 화면 15.

## 화이트 리디자인 — 급여 (2026-10-13, 시안 AttPay-PC · Phone · Fold · Tablet)

- **PC 급여 검토**(`attendance-payroll-client.tsx`): 위 숫자 줄 5칸 — 시급 대상 · 예상 세전 총액(수당 포함) · 제외 기록 · **평균 시급**(직원별 시급을 인정 시간으로 가중 평균. 기본급 ÷ 시간으로 내면 월 10엔 올림이 섞여 없는 시급이 나와서 이렇게 정했다) · 확정 완료.
  그 아래 줄에 상태 글자(「예상 · 확정 전」, 전원 확정이면 「확정」)와 시급제만 토글 · 엑셀 · PDF. 쓰이지 않던 비활성 「고용형태」 필터 칩은 뺐다.
  표 열: 직원 · **근무일** · 인정 시간(「32분」 / 「8시간」 / 「8시간 12분」) · 시급 · **수당** · 예상 세전(굵게, 월급제는 —) · **제외 n건 ›**(검토 목록로) · 상태. 줄을 누르면 오른쪽 상세 패널은 그대로.
- **모바일 급여**(`attendance-pay.tsx`): 제목 「급여」 + 「8월 예상 · 확정 전」/「8월 확정」. 큰 예상 총액(눈 아이콘으로 가리기 — 근태 홈과 같은 설정) 아래 「시급 · 인정 시간 · 수당」 한 줄,
  숫자 셋(근무일 · 근무 인정 시간 · **제외 n건** — 누르면 제외 목록 시트), 시급 구간 · 수당(있을 때만), **날짜별 근무 시간 막대**(그 달 1일~말일 축, 근무 없는 날은 옅은 바닥선, 진행 중 진한 보라 · 급여 제외 빨강 짧은 막대, 근무일 8일 이하일 때만 막대 위 h:mm),
  날짜 줄(최근 날부터, 금액 또는 「검토 필요」 등 제외 사유), 맨 아래 월 합계. 막대 · 줄을 누르면 그날 상세 시트(기존).
  안내 문구에 「**월 합계는 10엔 단위로 올림**」을 붙였다 — 날짜 줄 합(예: ¥853)과 월 합계(¥860)가 다른 이유.
  태블릿 가로는 왼쪽(총액 · 숫자 · 구간 · 수당) | 오른쪽(막대 · 날짜 줄) 두 칸(기존 격자 그대로).

### HIG 다듬기 2차 — 급여 (2026-10-20, 시안 A2Pay-* · 지금 A2PayNow-* 나란히)

기능 · 배치는 그대로(`attendance.css` 의 `.att--payw` HIG 블록 + `attendance-pay.tsx` 막대 칸 폭):
- 제목 「급여」 24/900 → **34/700**, 「10월 예상 · 확정 전」 12/700 → 15 보통 굵기. 달 넘기기는 근무 기록과 같은 공용 44.
- 「예상 총 급여」 · 「시급 · 인정 시간」 13 → 15, 확정 안내 12 → 13, 눈 모양 가리기 32 → 44. 큰 금액 40 그대로. 요약 세 칸 이름 12 → 13.
- 「시급 구간 · 추가수당」 13/600 → **17/600 · 높이 44**, 건수 15. 시급 구간 · 날짜 줄 모두 줄 아래(마지막 포함) → **줄 사이에만** 선.
- 줄 제목 14 → 16 · 아래 줄 12 → 13 · 금액 · 시간 14 → 16 · 날짜 줄 48 → 50 · 합계 16 → 17.
- 차트: 제목 14 → 17/600 · 범례 11 → 13 · 아래 날짜 10 → **11**(HIG 바닥). 막대 위 시간은 지금처럼 근무일 8일 이하일 때만(11) — 한 달 막대 위 숫자는 겹친다(사용자 지적).
- **막대 굵기 · 간격**: 막대가 칸을 꽉 채우고(최대 28) 칸 폭이 소수점이라 막대마다 굵기가 1px씩 달라 보였다(사용자 지적). → 막대 굵기 정수 고정(폰 6 · 600px 이상 10) · 칸 사이 간격 0 · **칸 폭은 차트 폭 ÷ 그 달 날 수를 정수 px 로 내림**(`ResizeObserver` → `--col`). 막대는 칸 가운데.

## 퇴근 미기록 — 자정 기준 (2026-10-21)

- 날짜가 바뀐 뒤에도 열려 있는 근무는 **퇴근을 잊은 것**으로 본다(근무는 자정을 넘기지 않는다).
  근태 홈 · 앱 홈은 「근무 중」 대신 **출근 버튼 + 퇴근 미기록 배너**를 보여 준다.
- 그 근무의 퇴근을 찍으면 저장하지 않고 결과 시트가 「{날짜} 퇴근 기록이 없어요」 + 「{날짜} 정정 요청하기 ›」(그 근무에 묶인 정정 요청)로 안내한다.
  새 문구 `resultStale*` ko/ja/en.
- 휴게 · 18:30 리마인더는 오늘 근무에만. 상세 · 실데이터 사례(866시간) `docs/product/21-attendance-payroll-workflow.md` → 「퇴근 쪽 구멍」.

## 근무 상태를 못 읽었을 때 (2026-12-28, 커밋 전)

- 열린 근무나 그 휴게 기록을 못 읽으면 근태 홈은 「출근 전」 대신 「일시적으로 불러오지 못했습니다」 + **다시 시도**를 보여 준다. 바로 실패했을 때만 한 번 더 읽는다(오래 걸린 실패는 클라이언트가 이미 여러 번 시도한 것). 앱 홈 출근 카드도 같은 문구이고 누르면 근태 홈이다.
- 열린 근무는 읽었는데 출근 시각이 비어 있으면 앱 홈 출근 카드는 경과 시간 자리에 「지금 근무 중이에요」를 쓴다. 전에는 「근무 중」 아래에 「아직 출근 전이에요」가 나왔다(2026-12-29, 웹 · 네이티브 홈 함께, 커밋 전).
- **출퇴근할 길은 남는다**: 그 아래에 「출근하기」 · 「퇴근하기」를 같은 무게의 보조 단추로 둔다(어느 쪽인지 모른다). 휴게 중인지도 모르므로 휴게 안내는 적지 않는다. 바로가기도 그대로다. 이미 출근한 사람의 출근은 서버가 거절한다.
- 판정은 `readCurrentOpenSession`(`src/lib/attendance-sessions.ts`) 한 곳이다. 앱 API 와 같은 실패 신호(`getCurrentOpenSession` 의 `onReadError`)를 쓴다. 출퇴근 저장과 급여 계산은 그대로다.

### 읽기 실패는 저장하지 않는다 — 서버 액션 (2026-12-30)

- `src/app/mobile/attendance/actions.ts` 는 저장 전에 보는 표를 못 읽으면 「없음」으로 보지 않는다. 저장하지 않고 `reason: "error"` 로
  돌려주며, 화면은 이미 있는 일반 오류 문구로 다시 시도하게 한다(새 문구 없음).
- **출퇴근**: QR · 현장 · 열린 근무 · (퇴근) 열린 휴게. 전에는 휴게를 못 읽으면 휴게 중에도 퇴근됐고, 열린 근무를 못 읽으면 「출근 기록 없음」이라고 안내했다.
  시도 기록은 남긴다. QR · 현장을 못 읽은 시도의 `failure_reason` 은 예전처럼 `qr_invalid`, 나머지는 null.
- **휴게 시작 · 끝 · 퇴근 안내 응답**: 열린 근무나 열린 휴게를 못 읽으면 오류.
- **정정 요청**: 근무 · 희망 근무지 · 이미 낸 대기 요청을 못 읽으면 받지 않는다(근무지가 빠지거나 대기 요청이 둘이 되지 않게).
- **정정 요청 화면**(`?sessionId=`): 고칠 근무를 못 읽으면 폼 대신 근태 홈과 같은 「일시적으로 불러오지 못했습니다」 + **다시 시도**. 전에는 근무 없이
  오늘 날짜로 열려 다른 날의 요청이 저장될 수 있었다. 없는 근무 · 남의 근무는 지금처럼 근무 없는 폼이다(`getSessionCorrectionContext`).
- 예외: 「이른 출근 막기」의 기준 시각 · 설정을 못 읽으면 지금처럼 출근을 허용한다. 마감 여부를 못 읽으면 출근을 허용한다 — 마감된 달은 DB 트리거가 막는다(그 거절도 `month_finalized` 로 안내).
- 시험: `src/lib/__tests__/attendance-read-failure.test.ts`.

### 규칙이 있는 곳 — 웹과 앱이 같은 본체 (2026-12-30)

- 출퇴근 `src/lib/attendance/punch-core.ts` · 휴게 `break-core.ts` · 퇴근 안내 답 `reminder-core.ts`. 웹 액션(`actions.ts`)은 세션 · 기억된 기기 · 화면
  갱신만 하고, 앱은 `/api/app/v1/attendance/…` 로 같은 본체를 부른다. 판정을 바꿀 때는 본체 한 곳만 고친다. 정정 요청은 아직 `actions.ts` 에 있다.
- 앱에만 있는 답 둘: `already_recorded`(오늘 직접 찍어 이미 기록됨 — 실제 시각) · `state_changed`(그 사이 근무가 바뀜). 자세한 것은 `planning/23a` §7-22.
- 직원 앱의 근태 홈은 네이티브 화면이 따로 있다(`apps/staff/src/attendance`, 서버 스위치 `attendance` 를 켤 때만). 규칙 · 모습은 웹 홈과 같고, 기록 · 급여 ·
  정정 · 연차 · 명단 · 교통비는 웹 화면을 연다. 웹 홈의 상태 · 안내 · 색을 바꾸면 앱도 같이 바꾼다(시험이 문구 · 색 · 이른 출근 계산을 견준다). `planning/23a` §7-23.
- 그 근태 홈의 출근 · 퇴근은 앱 안의 촬영 화면으로 찍는다(2026-12-30, 커밋 전). 판정은 같은 서버 규칙이고, 답을 못 받으면 다시 보내지 않고 기록을 읽어 확인한다. `?token=` 주소 · 기억된 기기는 웹이 맡는다. 웹 촬영 · 완료 화면의 색 · 치수 · 문구를 바꾸면 앱도 같이 바꾼다. `planning/23a` §7-24.

## 급여 · 마감 버그 수정 (2026-10-19)

- **무효 처리한 「검토 필요」 세션이 마감을 막던 것** — 마감 판정(`countBlockingSessions`, 자기 · 관리자 두 길 공용)이
  무효 세션을 세지 않는다. 검토 목록 「검토」 탭 · 근태 배지 · 개요 「검토 필요」 · 직원 상세 이상 표시도 무효를 뺀다(전체 탭엔 「무효」로 남는다).
  전에는 무효로 바꿔도 `review_state` 가 그대로라 마감이 영원히 막혔고, 화면에서 풀려면 복구(다시 유효)밖에 없었다.
- **같은 사람의 근무 시간 겹침 거절** — 수동 추가 · 직접 수정(시각을 바꿀 때) · 복구 · 정정 승인이 저장 전에
  같은 직원의 다른 유효 세션과 [출근, 퇴근) 이 겹치면 「같은 직원의 다른 근무와 시간이 겹칩니다」로 거절한다(이중 지급 방지).
  맞닿는 것(앞 퇴근 = 뒤 출근)은 괜찮다. 근무 중 세션은 끝이 열린 것으로, 퇴근 없이 넘어간 세션은 출근 시각 한 점으로 본다.
  직원 본인의 출퇴근(모바일)과 DB 제약은 아직 아니다.
- **10엔 과지급** — 분 단위 금액을 부동소수로 더하면 정확히 100엔이 100.00000000000001 이 돼 10엔 올림이 110엔을 냈다
  (시급 1,000엔 · 1분 × 6일로 재현). 올림 전에 소수점 아래 6자리에서 맞춘다(`settleYen`). 규칙(월 합계 10엔 올림)은 그대로.
  **마감된 달은 스냅샷 금액을 쓰므로 바뀌지 않는다.** 무작위 1,500개 달 비교에서 바뀐 것은 8개, 전부 정확히 −10엔(부동소수 잡음 경우)이었다.
- **급여 계산 한 곳으로** — `calculateMonthlyPay`(`src/lib/attendance-pay-calculation.ts`)를 자기 급여 화면 · 마감 스냅샷 · 내보내기
  (`getMonthlyPayView`)와 관리자 급여 · 개요 · 직원 상세(`computePayrollMonth`)가 같이 쓴다.

## 근태 · 교통비 버그 수정 (2026-10-26)

- **출근 전 화면에도 퇴근 미기록 배너.** 지난 운영일의 열린 근무는 출근 전 상태로 오는데(`getCurrentOpenSession`), 출근 전 화면은 「주 28시간」 배너만
  그려 퇴근 미기록 배너가 빠졌다 → 근무 중 · 휴게 중과 같은 `notices`(퇴근 미기록 + 주 28시간)를 그린다.
- **휴게 시작 · 끝 햅틱.** 성공 `success`, 실패 `error` + 문구. 액션이 던져도(네트워크) 「처리 중」에 멈추지 않는다.
- **출퇴근 QR 전송 실패.** 액션이 던지면 「보내는 중」에 영원히 멈추고 다시 시도도 막혔다 → 일반 실패 결과(다시 시도)로 보내고 잠금(`submittedRef`)을 푼다.
- **정정 요청 사진 주소 검사.** 화면이 보낸 주소를 그대로 저장했다 → 우리 Storage `request-images` 의
  `{조직}/attendance-corrections/{요청 id}/{파일}` 만(한 요청의 사진은 같은 요청 id), 아니면 `invalid`. 공용 `storagePathFromPublicUrl`(`src/lib/storage-url-guard.ts`).
- **교통비**
  - 사용일은 **정산서의 달 안**만(서버 `date_outside_month`, 실제 날짜 검사). 기본 사용일은 이번 달이면 오늘, 지난달이면 그 달 말일, 다음 달이면 1일.
    날짜 시트(`CalendarPanel` `monthKey`)는 그 달만 — 달 이동 · 다른 달 칸 · (그 달이 아니면) 「오늘」 잠금.
  - 연결 대상 검사 — `attendanceSessionId` 는 내 것 · 우리 조직, `propertyId` 는 우리 조직 건물만(`invalid_link`).
  - 영수증 사진 — 항목마다 **5장 상한을 서버가 다시 건다**(`too_many_images`). 경로는 정확히 `{조직}/transport-reimbursements/{보고서 id}/{항목 id}/{파일}`
    (그 항목의 폴더, 한 칸짜리 안전한 파일 이름)만. 사진 · 항목 삭제 때도 같은 검사를 통과한 경로만 Storage 에서 지운다(남의 파일 삭제 방지).
  - **2026-11-25 영수증 비공개** (마이그레이션 `202611250002`, 운영 적용 · 확인 완료 2026-11-25 · 기술 11 「교통비 영수증 저장소」) — 영수증은
    비공개 버킷에 올리고, 근무자 · 관리자 모두 서버가 준 10분 주소로만 본다(지나면 다시 받기). 실제로 올라간 파일만 등록(`file_missing`),
    제출 · 승인 뒤엔 DB 도 사진 · 항목 추가 · 삭제를 막는다(`report_not_editable`), 5장 상한도 DB 가 한 번 더(동시에 올릴 때). 삭제는 기록 먼저 → 파일.
    읽기 실패는 「없음」으로 보이지 않고 실패로 보인다. 자동 연결 항목은 직접 입력으로 바꿀 수 있다(반대는 지우고 다시 만들기).
    영수증 파일은 브라우저에서 직접 지울 수 없다(예전 버킷 지우기 정책도 버림 — 지우기는 서버만). 같은 사진을 두 번 보내도 한 장만 남는다.
  - **2026-11-25 영수증 화면** — 순수 판정은 `src/lib/transport-receipt-ui.ts`(테스트 `transport-receipt-ui.test.ts`).
    - **모바일 명세서**(`transport-statement.tsx`): 상세 · 수정 시트에 실제 작은 사진 + 크게 보기(공용 `ImageLightbox`). 주소는 10분이라 8분이 지났으면
      열기 전에 다시 받고, 불러오지 못한 사진은 「불러오지 못했어요」 + 다시 받기. 수정 시트에서 올린 사진 지우기(바로 접힘 · 가벼운 진동, 실패하면 되돌리고 토스트).
      새로 고른 파일은 미리보기 · 하나씩 빼기 · 5장이 차면 추가 버튼 숨김 · 넘치면 안내(고르기 칸 값은 비움). **입력 방식은 자동 연결 → 직접 입력만**
      바꿀 수 있고(직접 → 자동 연결 버튼은 잠그고 이유 표시), 서버가 `invalid_entry_mode` 로 거절하면 원래 값으로 되돌린다. 건물 이름은 `useBuildingName()`,
      영어 「1 receipt」 단수 키, 서버 오류 코드는 종류별 문구로(잠김 · 권한 · 금액 · 날짜 · 입력 방식 · 로그인 · 그 밖), 두 번 눌러도 한 번만 보낸다.
    - **PC**: 「증빙 누락」은 붙은 사진이 **0장일 때만**. 사진은 있는데 주소를 못 받았거나 그림이 깨진 항목은 「사진을 불러오지 못했어요」 + 다시 받기
      (`refreshAdminTransportReceiptUrlsAction`) — 오른쪽 패널 · 영수증 모아보기 둘 다 같은 규칙(`receiptEvidenceState`). 영수증 모아보기 큰 사진 겹침은
      `role="dialog"` · `aria-modal` · 날짜+금액 이름 · 열면 닫기 버튼으로 포커스 · Tab 가두기 · 닫으면 눌렀던 사진으로 포커스 · 본문 스크롤 잠금.
      썸네일 · 큰 사진에 대체 글, 「+N」 버튼에 이름. 빈 상태는 셋으로 나눈다(보고서 없음 · 항목 0건 · 항목에 사진 없음). 머리줄은 긴 이름 · ja/en 에서 줄바꿈.
      직원 상세의 교통비는 읽기에 실패하면 0엔이 아니라 「불러오지 못함」. 오른쪽 패널 읽기 실패는 `invalid_month` 와 그 밖을 문구로 나눈다.
    - **재점검 보강(2026-11-25)**: `next.config.ts` 에 `transport-receipts` 서명 주소(`sign`) 패턴 추가(비공개 버킷이라 `public` 은 없음). 모바일 —
      사진을 연달아 지워도 부모가 **현재 목록**에서 빼서(`removeReceiptImage`) 되살아나지 않고, 상세 · 수정 시트가 열릴 때 주소가 묵었으면(`isReceiptUrlStale`)
      한 번 새로 받고, 크게 보기 열기는 진행 중 중복을 막고 못 받으면 만료된 주소로 열지 않는다. 새로 고른 사진 미리보기 주소는 파일마다 한 번만 만든다
      (`ChosenPreview`). 지우는 사진은 폭 · 흐림으로 접힌다. 새 항목의 건물 이름은 서버로 **한국어 기준 이름**(`TransportDestination.canonicalLabel`)을
      보내고 화면에서만 로케일로 바꾼다. PC — 영수증 모아보기 큰 사진은 사진이 줄면 마지막 사진으로 당기고 하나도 없으면 닫으며 포커스를 돌려준다,
      다시 받기 실패는 토스트(`trReceiptRefreshFailed`), 다시 받은 항목의 깨짐 표시만 지운다, 「불러오지 못함 + 다시 받기」는 ja/en 에서 줄바꿈
      (`.trp-row__miss--wrap`), 「+N」 이름은 영어 단수 키(`trPanelMoreAriaOne`).
  - `?ym` 은 실제 달(01~12)이고 지금 달 기준 3년 전 ~ 다음 달일 때만, 아니면 지금 달. **화면을 열기만 해서는 보고서 행을 만들지 않는다** —
    읽기만 하고, 없으면 빈 「작성 중」으로 그린다. 첫 항목을 넣을 때 `createTransportItemAction` 이 만들고 `reportId` 를 돌려준다(영수증 경로에 씀).
  - 실패 표시 — 제출 실패(이미 제출됨 `submitErrorLocked` · 그 외 `submitErrorFailed`)도 토스트, 항목 추가 · 수정 실패는 시트 안 `saveFailed`,
    수정에서 금액이 비면 `amountRequired`(예전에는 0 으로 보내져 조용히 거절). 영수증 일부만 올라가면 햅틱 `warning` + `receiptUploadPartial` 토스트.

## 버그 수정 — 관리자 근태 (2026-10-26)

- **교통비 월 내보내기는 승인된 청구만.** 엑셀 · PDF 가 작성 중 · 제출 · 반려 · 보완 요청 청구까지 합계에 넣어 급여와 금액이 달랐다 →
  `buildTransportExportItems` 가 `status === "approved"` 인 보고서만 쓴다(상태 열은 그대로 「승인」).
- **끝나지 않은 달은 마감 불가.** `finalizeAttendanceMonth` 가 도쿄 이번 달 · 미래 달이면 `not_ended`(`payActionNotEnded`)로 거절
  (`isMonthEnded`, `src/lib/attendance-clock.ts`).
  - **개발 서버 테스트 스위치(2026-10-27).** 데모에서 이번 달(안 끝난 달)로 마감 → 급여 준비 → 결재 → 지급 → 세무사 송부를 끝까지
    눌러 보려고 `FOLDY_DEV_ALLOW_OPEN_MONTH_CLOSE=1` 을 두면 `canCloseMonth` 가 안 끝난 달도 허락한다. **운영 빌드(`NODE_ENV=production`)
    나 Vercel(`VERCEL` 있음)에서는 켜도 무시** — 운영은 늘 끝난 달만. 서버 검사 한 곳(`finalizeAttendanceMonth`)만 바뀌고 화면은 그대로.
    테스트: `src/lib/__tests__/attendance-clock.test.ts`.
- **마감된 달에는 打刻 불가.** `submitAttendanceScan` 이 오늘(도쿄) 달에 `finalized` 스냅숏이 있으면 GPS 검사 전에 `month_finalized` 로
  거절하고, 출근 화면이 「이번 달은 이미 마감됐어요」(`resultMonthFinalizedTitle/Sub`)를 띄운다. 관리자가 마감을 풀어야 기록된다.
- **정정 승인 뒤 세션 목록 갱신.** 승인 · 무효 · 복구 · 직접 수정 · 일괄 처리 뒤 `router.refresh()` 하고, 큐 클라이언트가 새 `initialItems`
  · `initialCorrections` 로 상태를 맞춘다(렌더 중 조정).
- **관리자 직접 수정 — 낙관적 동시성.** `ReviewQueueItem.updatedAt`(세션 `updated_at`)을 화면이 `expectedUpdatedAt` 으로 보내고, 서버는 읽은
  값과 다르면 `stale`, 쓰기도 `.eq("updated_at", 읽은 값)` 으로 걸어 0행이면 `stale`(`actionStale` + 목록 다시 받기). 성공하면 새 `updatedAt` 을 돌려준다.
- **정정 요청 「가져가기」 0행.** (2026-10-27 「검토 시작」 버튼 · `setCorrectionInReview` 삭제 — 이 항목은 기록용.)
- **시급 · 고용형태 변경 순서.** `setHourlyRate` · `setEmploymentType` 이 새 행을 **먼저** 넣고, 그 뒤 옛 행을 닫거나(예약분은) 지운다.
  넣기가 실패하면 옛 행은 그대로, 닫기 · 지우기가 실패하면 넣은 행을 지워 되돌린다.
  → **2026-12-24 바뀜**: 시급도 고용 형태처럼 DB 함수 하나로 한 거래에 저장한다(`apply_hourly_rate_change`, 지우기 · 닫기 → 넣기). 같은 회사 · 같은 사람의 기간 겹침은 DB 제약이 막고(`202702100102`), 화면을 본 뒤 남이 먼저 바꿨으면 `stale` 로 저장하지 않는다. 결정 `docs/planning/01-decision-log.md` 2026-12-24.
- **수당 목록.** `listAttendanceAllowances` 가 유효(active) 수당은 `readAllPages` 로 전부, 취소된 것만 최근 80개 — 전에는 합쳐 80행에서 잘려
  오래된 유효 수당이 안 보였다.
- **`?ym` 검사.** 관리자 근태 화면(개요 · 큐 · 급여 · 시급 · 교통비 · 사람별)과 근태 액션이 `isValidYm`(월 01~12)으로 거르고, 틀리면 도쿄 이번 달.

## 수동 정정과 정정 요청 — 같이 처리 (2026-10-27)

관리자가 **수동 정정**(검토 목록 패널 · `updateAttendanceSessionAdmin`)으로 출퇴근 시각을 고치거나 **수기 입력**(`createManualAttendanceSession`)으로
근무를 넣으면, 그 근무에 걸린 **대기 중 정정 요청**(`requested` · `in_review`)도 같이 닫는다. 전에는 기록은 고쳐졌는데 요청이 「정정 대기」로 남아
근태 마감(`pendingCorrections`)을 막고, 직원은 답을 받지 못해 「정정 요청」 탭에서 한 번 더 처리해야 했다.

- 대상: 수동 정정은 그 세션의 요청, 수기 입력은 그 사람 · 그 날짜의 **세션 없는** 요청. 검토 표시만 바꾸는 수정(「검토 완료 처리」)과 무효 세션 수정은 건드리지 않는다.
- 닫는 방법: 직원이 바란 시각(적은 것만)이 고친 결과와 모두 같으면 **승인**, 다르거나 바란 시각이 없으면 **반려**
  (`correctionMatchesFix`, `src/lib/attendance-correction-close.ts`). 새 상태는 만들지 않고 기존 승인 · 반려를 쓴다.
  관리자가 적은 정정 사유가 검토 코멘트로 남아 직원 「정정 요청 상태」 화면에 보이고, 직원에게 승인 · 반려 알림이 간다.
  세션은 이미 고쳐졌으므로 요청의 희망 값을 다시 적용하지 않는다.
- ~~다른 검토자가 잡은(`in_review`) 요청도 닫는다~~ → **0-G G1(2026-12-09)부터 승인 · 반려와 같은 판정(`decideCorrectionReview`)**: **자기 요청**과 **다른 검토자가 잡은 요청(넘겨받기 키 `attendance.correction_takeover` 없음)**은 닫지 않고 열어 둔다 — 근무 수정 · 수기 입력 자체는 그대로 저장된다(자기 근무 직접 수정은 허용, 활동 로그 `attendance_session_update` · `attendance_session_create` 에 수정한 사람 · 근무 주인(`subject_user_id`)이 남는다). 읽은 상태 · 검토자 그대로일 때만 바꾸는 조건부 갱신이라 그 사이 처리되거나 남이 잡은 요청은 그대로.
- 화면: 정정 요청이 걸린 근무의 수동 정정 폼에 안내 한 줄(`panelEditCorrNote`), 저장 뒤 토스트에 「정정 요청 n건도 승인했어요」 /
  「요청과 시각이 달라 정정 요청 n건은 반려로 닫았어요」(`corrClosedApproved` · `corrClosedRejected`, ko · ja · en). 수기 입력 토스트도 같다.
- 테스트: `src/lib/__tests__/attendance-correction-close.test.ts`.

## 헷갈리는 버튼 정리 (2026-10-27)

관리자가 일할 때 고민하지 않게, 눌러도 결과가 같거나 늘 막혀 있던 버튼을 뺐다. 상태 · 데이터 · 권한은 그대로다.

- **정정 요청 패널 「검토 시작」 삭제.** 승인 · 반려가 서버에서 담당 표시(`in_review`)를 알아서 하므로 따로 누를 일이 없다.
  서버 액션 `setCorrectionInReview` 도 지웠다.
- **교통비 패널 「검토 시작」 삭제.** 승인 · 반려 · 보완 요청은 「제출됨」에서 바로 된다. 서버의 `reviewing` 액션도 뺐다
  (`setTransportReportReview`). 예전 기록의 「검토 중」 상태는 그대로 보이고 처리도 된다.
- **검토 목록 패널 아래 버튼.** 「검토 완료 처리」 / 「복구 및 완료 처리」는 할 일이 있을 때(검토 필요 · 무효)만 보인다 — 이미 정상인 근무엔
  아래 버튼 줄이 없다(전에는 회색 「검토 불필요」). 늘 막혀 있던 「메시지」 버튼도 뺐다.
- **처리 끝난 정정 요청.** 늘 막혀 있던 「처리 이력 · 재오픈」을 지워 아래 버튼 줄이 없다.
- 쓰지 않게 된 문구 키(ko · ja · en)도 같이 지웠다.

## 패널 하단 결정 줄 (2026-10-27)

교통비 · 정정 요청 · 검토 목록 패널 아래 버튼을 한 규칙으로 맞췄다(Apple HIG 버튼 · 색 기준, 사용자 승인 시안).

- 결정 버튼은 **같은 크기**(높이 40 · 모서리 10), 무게는 **모양으로만**: 반려 = 빨강 글자 버튼, 보완 요청 = 옅은 회색 칸, 승인 = 보라 칸. 색을 채운 버튼은 하나.
  누르면 살짝 작아짐(0.97). 공용 CSS `.panel__foot--decide` · `.btn--text-danger` · `.btn--text`(`admin-console.css`).
- 교통비: 「영수증 검토」는 결정이 아니라서 아래 줄에서 빼 「정산 항목 · n건」 줄 오른쪽 글자 링크로 옮겼다. 승인 직후엔 승인 칸이 「승인됨」 체크로 바뀌고 나머지는 흐려진다.
  처리 끝난 건은 오른쪽에 「재오픈」 글자 버튼 하나.
- 정정 요청: 반려(글자) · 승인 · 기록 반영(보라). 검토 목록: 「검토 완료 처리」 / 「복구 및 완료 처리」 보라 버튼 하나(할 일 있을 때만).

## 검토 목록 탭 합치기 — 「정정 대기」 없앰 (2026-10-29)

같은 정정 요청이 「정정 대기」(근무 기준)와 「정정 요청」(요청 기준) 두 탭에 다 떠서, 관리자가 어디서 처리해야 하는지 헷갈렸다.
정정은 **요청이 처리 단위**(승인 · 반려 · 기록 반영)라서 「정정 요청」 하나로 합쳤다.

- 보기 탭: **검토 필요 · 정정 요청 · 전체 세션** 세 개. 옛 주소 `?filter=pending` 은 「정정 요청」으로 연다(급여 막힘 카드 등 예전 링크 보호).
- 정정이 걸린 근무는 예전처럼 「검토 필요」에서 빠지고, 「전체 세션」에서는 상태 「정정 요청 중」(ja 修正申請中 · en Correction requested)으로 보인다.
  같은 뜻이 「정정 대기」 · 「정정 요청」 두 이름으로 나뉘어 보이지 않게 상태 · 이상 내역 · 활동 기록 · 직원 상세 문구를 이 이름으로 맞췄다.
- **근무 ↔ 정정 요청 오가기.** 근무 패널에 「들어온 정정 요청」 줄(바꿀 칸 · 지금 값 → 바꿀 값)이 생겨 누르면 그 정정 요청 패널이 열린다.
  한 근무에 열린 요청이 여러 건(예: 출근 · 퇴근 따로)이면 **한 줄씩 다** 보인다. 정정 요청 패널의 「연결된 세션」 줄과 짝이다.
  두 줄 모두 진짜 버튼이라 키보드(Tab · Enter)로도 연다. 모양은 테두리 없이 옅은 회색 바탕(`--adm-surface`), 올리면 한 단계 진하게 — 공용 CSS `.qrow--link`(`admin-console.css`).
- 정정이 걸린 근무는 「검토 필요」에 같이 두지 않는다(사용자 결정 2026-10-29) — 정정을 승인하면 대개 같이 풀리고, 같이 두면 같은 건이 다시 두 곳에 보인다.
- **숫자 맞춤.** 근태 탭 줄의 검토 목록 배지(`getAdminAttendanceBadgeStats().queueOpen`) = 「검토 필요」(열린 정정이 걸린 근무 뺌) + 「정정 요청」(목록 상한 200건과 같게).
  근태 개요의 「검토 필요」 · 정정 숫자도 같은 기준이다.
- 일괄 처리(검토 완료 · 무효)는 원래 「검토 필요」 근무에만 쓰여서 탭을 지워도 잃는 기능이 없다.

## 근태 점검 1차 (2026-11-11, 마이그레이션 `202611110001`)

기능별 점검에서 찾은 근태 서버 문제를 고쳤다. **급여 계산 방식은 그대로다**(할증 없음 · 정액 수당 · 말일 마감 · 10일 지급 ·
1엔 반올림) — 바뀐 것은 계산에 들어가는 근무 기록을 지키는 쪽이다.

### 동시에 들어온 요청 — 잠금 안에서 확인하고 쓴다
- 마감과 근무 수정 · 정정 승인이 동시에 오면 마감 금액은 옛 기록으로 굳고 기록만 바뀌었다. 세션 없는 정정 두 건을
  동시에 승인하면 둘 다 겹침 검사를 통과해 같은 시간이 두 번 지급될 수 있었다.
- 이제 한 사람 · 한 달마다 같은 잠금을 걸고 DB 함수 안에서 확인과 쓰기를 같이 한다(`src/lib/attendance-session-rpc.ts`).
  - 근무 넣기(수기 입력 · 세션 없는 정정 승인): `attendance_insert_session_checked` — 마감 · 겹침 · 열린 근무 충돌 확인.
  - 근무 바꾸기(직접 수정 · 무효 · 복구 · 정정 승인): `attendance_update_session_checked` — 읽은 `updated_at` 과 다르면
    `stale`(「그 사이 바뀌었어요」), 시각이 바뀌거나 무효에서 되살릴 때 겹침 확인.
  - 마감: 금액을 계산하기 **전에** 그 달 급여 입력의 지문(`attendance_month_fingerprint` — 근무 · 휴게 · 정정 · 수당 · 시급 ·
    고용 형태)을 받아 두고, `finalize_attendance_month_checked` 가 잠금 안에서 다시 떠 같을 때만 스냅샷 · 옛 행 대체 ·
    감사 기록을 한 번에 저장한다. 다르면 `stale`.
- 근무 행에는 트리거 `attendance_sessions_month_guard` 가 걸려 있어, 이 함수를 거치지 않는 쓰기도 **마감된 달이면 거절**된다
  (옛 달 · 새 달 모두 확인, 지우기는 막지 않음). 마감을 풀면 다시 쓸 수 있다.
- 겹침 규칙은 앱의 `findOverlappingSession` 과 같다. 20260811012820 의 `*_atomic` 함수들은 동작이 달라 쓰지 않는다.

### 마감된 달의 대기 정정 (H1)
- 마감 뒤 들어온 정정(`requested` · `in_review`)이 급여 화면에서 그 날을 빼서, 직원 급여 · 관리자 급여 · 급여 준비가 스냅샷과
  달라졌다. 이제 **마감된 달은 대기 정정을 무시하고 그 날을 그대로 센다**(`correctionStatusForPay`). 마감 전 규칙은 그대로
  (대기 정정 근무는 승인 · 반려될 때까지 뺀다).
- 직원은 마감됐거나 급여 결재가 시작된 달에는 정정 요청을 낼 수 없다(`month_locked` — 「관리자에게 마감을 풀어 달라고 하세요」).

### 지급 대상 판정은 한 곳 (M3)
- 「지급되는 근무」 = 검토 상태 `normal` · `approved_correction` 만(`isPayableReviewState`). 급여 계산과 마감 판정이 같은 함수를 쓴다.
  그래서 `rejected_correction` · `pending_correction` 근무도 **마감을 막는다**(전에는 급여에선 빠지는데 마감은 통과했다).
- 관리자 직접 수정으로 고를 수 있는 검토 상태는 `normal` · `review_required` 만이다. 정정 상태는 정정 승인 · 반려로만 바뀐다.

### 읽기 실패는 0건이 아니다 (H5)
- 급여 · 마감 · 급여 준비가 표 읽기에 실패하면 「0건」으로 보고 계산했다(휴게를 못 읽으면 과지급). 이제 던지고 저장하지 않는다
  (`requireRead`, `src/lib/attendance-read.ts`). 마감 · 결재 요청은 「오류」로 끝난다. 직원 화면 보기는 지금처럼 넘어간다(`strict` 만 던짐).

### 입력 검사
| 항목 | 규칙 | 상수 |
| --- | --- | --- |
| 수기 입력 날짜 | 오늘(도쿄) 이후 거절 `future_date`, 날짜 선택에서도 막음 | — |
| 한 근무 길이 | 16시간 넘으면 수기 입력 `too_long`, 승인 · 직접 수정은 `invalid` | `ATTENDANCE_MAX_SHIFT_MINUTES = 960` |
| GPS 오차 | 100m 넘으면 출퇴근 거절, 시도 기록 `gps_inaccurate`(오차 값이 없으면 통과) | `ATTENDANCE_GPS_MAX_ACCURACY_METERS = 100` |
| 근무지 반경 | 1~500m 정수 | `ATTENDANCE_MAX_SITE_RADIUS_METERS = 500` |
| 근무지 숙소 | 다른 조직 숙소를 고르면 `invalid_property` | `AttendanceSitePropertyError` |
| 정정 승인 | 무효 · 반려된 정정 근무에는 승인을 적용하지 않음 | — |

### 직원 정정 요청 — 같은 날만
- 희망 퇴근을 **다음 날로 넘기지 않는다**(2026-10-01 규칙을 직원 쪽은 바꿈). 현장 근무는 자정을 넘기지 않아서(가장 늦은 퇴근 23:30),
  넘기면 「출근 9:00 · 퇴근 8:30」 오타가 23.5시간 근무가 됐다. 퇴근이 출근보다 뒤가 아니면 `clock_order`, 16시간 넘으면 `too_long`
  (`staffCorrectionTimesProblem`). 관리자 수기 입력 · 직접 수정은 다음 날 넘김 그대로.

### 그 밖에
- QR 토큰 표 읽기는 근태 설정(`attendance.settings`) 권한만(전에는 급여 보기 권한으로도 읽혔다). 앱은 service role 로 읽어 동작은 그대로.
- `/api/attendance/reminders` 비밀값은 헤더로만 받는다(주소 뒤 `?secret=` 은 로그에 남아서 뺐다).
  이 경로는 알림 N1(2026-12-10) 부터 DB 예약 실행 `attendance-reminders`(pg_cron, **30분마다** · `attendance_reminders_tick()`,
  마이그레이션 `202612200101`)가 부른다 — **열린 근무가 있을 때만** 호출하고, 없으면 그냥 넘어간다. 퇴근 미등록 안내는 회사 시간대로
  회사 기준 시각(`notification_org_settings.reference_time`, 기본 18:30)이 지난 뒤 근무당 하루 한 번이다(`docs/planning/24a-notification-catalog.md` §5).
  안내 문구의 시각 = 회사 설정 시각(판정과 같은 `reference_time`, 기본 18:30 — 사전 `attendance.reminderBody` 의 `{time}` 자리, 2026-12-11).
- **근태 알림 크론은 열린 근무를 끝까지 읽는다(2027-01-02).** 모든 회사의 열린 근무를 한 번에 읽던 것을 1,000행씩 끝까지 나눠 읽는다
  (`readAllPages`, 정렬 = `id`). 한 번에 읽으면 1,001번째부터 오류 없이 잘려 뒤쪽 회사는 알림을 못 받는다.
  - **알림 대상이 될 수 있는 날짜만 읽는다** — 알림은 회사 「오늘」에서 0~6일 전 근무에만 가므로 UTC 날짜 − 8일부터(`openSessionReadFloor`,
    어느 시간대 UTC-12 ~ +14 에서도 판정은 그대로). 7일이 지난 열린 근무는 알림이 가지 않는데 계속 쌓여 자리를 차지하던 것이다.
    그래서 응답의 `openSessions` 는 **이번에 읽은 최근 열린 근무 수**다(전체 열린 근무 수가 아니다).
  - **읽기에 실패하면 500(`reminders_failed`)** — 예전엔 「정상, 0건」으로 끝났다. 둘째 쪽에서 실패해도 일부만 보내지 않는다. 다음 틱이
    같은 dedupe 키 · 보냄 표시로 다시 한다. 기록에는 오류 코드만 남긴다.
  - 한 회사에서 예외가 나도 다른 회사는 그대로 돌고, 근무 한 건의 예외도 같은 회사의 나머지 근무를 막지 않는다(그 회사는 `skippedOrgs` 에
    한 번). 45초가 지나면 새 회사를 시작하지 않는다(`deferredOrgs`). 회사 순서는 틱마다 시작점을 바꾼다(`rotateForTick`) — 늘 같은 회사만
    밀리지 않게 하는 것이고, **밀린 회사를 다음 틱에 앞세우는 보장은 아니다.** 그날 끝까지 못 받은 퇴근 미등록 안내는 다음 날 지난 근무
    알림(처음 단계)으로 넘어간다. 지난 근무 당사자 이름은 100명씩 나눠 읽는다.
  - 쪽은 offset 으로 나눠 읽는다 — 쪽 사이에 누가 퇴근하면 한 명이 그 틱에서 빠질 수 있고 다음 틱이 집는다.
  - 알림 시각 · 문구 · 받는 사람 · dedupe 키는 그대로다.
- **근태 운영일(2026-12-11)**: 근태 운영일은 `attendanceOperatingDate(organizationId, now)`(`src/lib/attendance-operating-date.ts`) 한 곳에서 정한다 — 출근 기록 · 퇴근 미등록 안내 답하기 · 지난 근무(`abandoned`) 판정 · 알림 「근무 중」 · 퇴근 미등록 크론이 모두 이것을 부른다. 지금은 도쿄 날짜를 돌려준다. 근태 전체를 회사 시간대로 옮기는 일은 따로 하고(급여 · 마감 경로와 함께), 그때 여기 한 곳만 바꾼다(2026-12-11 N1 3차, `docs/engineering/17-appendix/17a-0ABE.md`).
- 쓰이지 않던 CSV 내보내기 액션(`exportMonthlyPayroll` · `exportUserPayroll`)과 `getPayrollTotals`(`attendance-payroll-totals.ts`)를 지웠다.
  개발용 `/api/dev/attendance/export` 는 `attendance-export.ts` 를 그대로 쓴다.

### 이어서 고친 것 (같은 날)
- **급여 결재 잠금 읽기 실패 = 잠김(fail-closed).** `isPayrollMonthLocked` 는 결재 행을 못 읽으면 던진다. 정정 요청 · 마감 풀기 ·
  급여 준비 입력 · 지난달 값 가져오기 모두 그때 거절하고 「오류」로 끝낸다(`payrollMonthLockState` → `"error"`).
- **마감을 막는 근무 목록.** 마감 판정 · 관리자 급여가 `blockers.sessions`(근무 · 사람 · 날짜 · 이유 코드 `review_required` ·
  `pending_correction` · `rejected_correction` · `open`, `listBlockingSessions`)를 같이 돌려준다. 급여 패널의 「막힘 항목」 아래에
  「마감을 막는 근무」로 날짜 · 이유를 보이고(마감 시도가 「막힘」이면 받은 목록으로 바꿈), 검토 목록 줄의 상태 표시는
  `pending_correction` → 「정정 요청 중」, `rejected_correction` → 「정정 반려 · 마감 막음」. 탭 구성은 그대로(2차 화면 묶음에서).
- **그 사이 바뀜 문구.** 검토 목록에서 무효 처리가 `stale` 이면 전용 문구(「무효 처리하지 않았어요 · 새로 불러왔으니…」) + 목록 새로 불러오기.
  급여 패널 마감의 `stale` 은 새로 불러오지 않으므로 「화면을 새로 불러와 확인한 뒤 다시 마감해 주세요」(`payActionStale`).
- **관리자 교통비 읽기 실패.** `getAdminAttendanceTransport` 가 신청서 · 구성원 · 신청서 id · 이름 중 하나라도 못 읽으면 `loadError`
  (빈 목록 · 「모두 미제출」로 보이지 않게). 교통비 화면은 공용 `AdminLoadError`(「이 화면을 불러오지 못했어요」)를 보이고,
  교통비 내보내기는 「내보낼 것 없음」 대신 「오류」로 끝난다.

### 독립 리뷰 뒤 고친 것 (같은 날)
- **근무 쓰기 가드가 계정 · QR 토큰 삭제를 막던 것.** 트리거는 급여가 읽는 칸(사람 · 운영일 · 상태 · 검토 상태 · 출퇴근 시각 ·
  근무지 · 수기 여부)이 그대로인 바꾸기를 통과시킨다 — FK on delete set null(만든 사람 · 무효 처리한 사람 · QR 토큰 비우기)이
  마감된 달에서도 된다. 급여 칸을 바꾸는 쓰기는 지금처럼 거절.
- **잠금 순서.** `attendance_update_session_checked` 가 행(FOR UPDATE)을 먼저, 사람 · 달 잠금을 그다음에 잡는다 — 앱이 직접 하는
  퇴근 · 미퇴근 처리(행 → 트리거의 사람 · 달)와 같은 순서라 서로 기다리는 교착이 없다. 진짜 동시 실행은 PGlite 로 못 돌려 순서로만 확인.
- **정정 승인을 한 트랜잭션으로.** 요청을 「승인」으로 바꾸는 것도 근무 넣기 · 바꾸기 DB 함수 안에서 한다(`p_approve_request`,
  `attendance_approve_request_in_tx`). 그 사이 요청이 바뀌었으면 아무것도 쓰지 않고 `request_changed` → 화면은 「다시 확인」.
  앱의 「먼저 승인 → 실패하면 되돌리기」는 없앴다.
- **수당 추가 · 취소도 잠금 안에서.** 트리거 `attendance_pay_allowances_month_guard` — 대상이 있으면 그 사람 · 달, 조직 전체면
  조직 · 달(독점) 잠금 후 그 달 마감이 있으면 거절(앱 확인과 같은 규칙). 마감은 조직 · 달 잠금을 공유로 잡아 조직 전체 수당과 서로 기다린다.
  메모만 바꾸는 것은 통과. 앱은 트리거 거절을 「마감됨」(`finalized`)으로 보인다.
- PGlite 57개 통과(위 항목 추가분 포함).

### 아직 남은 것
- 퇴사(비활성) 직원에게 관리자 수기 입력이 서버에서는 막혀 있지 않다(화면 직원 목록은 활성만) — 그대로 둠.
- 근태 개요의 교통비 숫자는 읽기 실패 때 지금처럼 0 으로 보인다(경고 로그만).

### 운영 적용 순서
마이그레이션 `202611110001` 을 먼저 적용하고 코드를 배포한다(새 코드는 새 함수를 부르고, 옛 코드는 적용 뒤에도 그대로 동작).
시험: 임시 Postgres(PGlite) 40개 통과 — 겹침 · stale · 복구 겹침 · 지문 변화 · 마감 ok/중복 · 트리거 거절 · 지우기 허용 · 풀면 다시 허용 ·
QR 정책 · `authenticated` 실행 불가. 진짜 동시 실행은 PGlite 로 못 돌려 직렬 재현(같은 승인 두 번째 → `overlap`)으로 확인했다.

## 모바일 근태 다듬기 (2026-11-13, 시안 승인)

- **근태 첫 화면** — 큰 제목 「근태」 34/41 · **600**, 아래 줄은 도쿄 기준 「11월 13일 금요일」만(이름 · 연도 뺌, `formatTokyoDateTitle`).
  출근 전 링은 「출근 전」 한 줄만(전엔 「대기」 + 「출근 전」 같은 뜻 반복 — `ringIdle` 삭제). 근무 중 · 휴게 중은 상태 + 시간 + 설명이라 뜻이 달라 그대로.
  링 아래 「GPS + QR · Wi-Fi 준비중」 줄 삭제(`methodWifi` · `methodWifiSoon` 삭제, `methodGpsQr` 는 근무 기록에서 계속 씀).
  바로가기: 근무 기록 오른쪽 「00:00」은 이번 달 근무가 0 이면 숨김 · 설명 「내 출퇴근 기록」 · 연차 「신청 · 남은 연차 확인」 · en 「Attendance roster」.
- **연차 첫 설정(입사일 없음)** — 빨간 경고 삼각형 · 「신청 불가」 줄 대신 옅은 보라 타일 + 달력 아이콘(`exMissEy` 삭제), 입력 칸을 감싸던 상자 제거, 도움말 · 라벨 ko 문구 다듬기.
- **교통비 정산** — 「추가」는 제목 줄 오른쪽 옅은 보라 알약(36, Plus 아이콘, 터치 44+), 합계 28/600, 부제 굵기 통일, 항목 0건이면 제출 단추 회색 비활성(조건 로직 그대로).
- 폴드 · 태블릿 배치는 그대로, 같은 변경만 반영.
- 교통비 정산 큰 제목(`.trnw .ptitle`)도 굵기 600(크기 · 줄높이 그대로) — 근태 첫 화면과 같다. `.trnw` 안에서만 적용돼 다른 화면 영향 없음.
- en 문장형 통일: `rosterPageTitle` 「Attendance roster」.
- **2차(문구 · 굵기, 표시만)** — 근무 기록 · 정정 신청 · 정정 상태 · 급여 · 출근자 명단 큰 제목(`.att.att--payw/histw/corrw/corrst/rosterw .ptitle`) · en 한 문장 짧은 문구 마침표도 제거(3언어 맞춤)과
  연차 제목(`.lvw .lvw-title h1`) 600. en 근태 · 교통비 문구 Title Case → Sentence case 17개(`corrPageTitle` · `statementTitle` · `claimTotal` 등).
  직원 화면 「GPS + QR」 → ko 「위치 확인 + QR」 · ja 「位置確認 + QR」 · en 「Location + QR」(`methodGpsQr` · `methodGpsWifi` · `resultLine` · `resultGpsSub`).
  ko · ja 근태 · 연차 · 교통비의 한 문장 짧은 문구 끝 마침표 제거(두 문장 이상 · 이어붙여 쓰는 급여 안내 5개는 유지). PC 관리자 근태 설정의 GPS 용어는 그대로.

## 모바일 근태 다듬기 3차 — unslop (2026-11-26, 시안 승인)

캔버스 https://claude.ai/artifact/UozrriqvvKerwpCQCvjo4W (지금 vs 제안 27쌍, 폰 · 폴드 · 태블릿 + en · ja). 표시만 바뀌고 데이터 · 계산 · 권한 · i18n 키는 그대로.

- **근태 첫 화면 출근 장소 · 시각(`.infocell`)** — 입력칸처럼 보이던 테두리 상자를 없애고 이름(13/400 회색) 위 값(17/600, 자릿수 맞춤) 두 줄, 가운데 정렬.
- **급여 그래프 범례(`.payw-legend`)** — 「진한 보라 = 진행 중 · 빨강 = 급여 제외」 문장 대신 색 점(보라 #7a52e6 · 빨강 #e5484d) + 짧은 말. 기존 `payChartLegend` 문장을 「 · 」「 = 」로 나눠 쓴다(새 문구 없음).
- **교통비 0건(`transport-statement.tsx`)** — 편집 가능 · 항목 0건 · 제출 중 아님이면 회색 비활성 「제출」 대신 보라 주 단추 「+ 교통비 추가」(`.trnw-empty-cta`, 50 높이 · 모서리 14, 추가 시트를 연다, 문구 `addLong`). 1건 이상이면 예전처럼 제출 단추 + 넓은 추가 단추.
- **출근자 명단 전화 단추(`.ro-line__call`)** — 줄마다 반복되던 옅은 보라 원 바탕을 없애고 보라 아이콘 20만. 누르는 자리 크기 그대로, 누르면 0.94 + 옅은 보라 바탕.
- **공통** — `attendance.css` · `leave.css` · `transport.css` 의 굵기 700~900 → 600. 출근 · 휴게 · 정정 보내기 · 정정 칩 누름 0.97 · 160ms.
- 따로 남긴 제안(이번엔 안 함): 명단 「08:42 →」 퇴근 전 끝 화살표 정리 · 교통비 0건일 때 태블릿 오른쪽 「줄을 눌러 고치기」 숨김.
- PC 근태 콘솔은 이미 다듬어 배포됨(`cd0d25c9`) — 이번 묶음은 모바일만.

## 모바일 근태 하위 화면 다듬기 — unslop (2026-11-30, 시안 승인)

폴드 · 태블릿 배치 · 문구 · 동작은 그대로, 화면 표면만 손봄 (`attendance.css` · `leave.css` · 해당 tsx).

- 근무 기록: 진행 중인 오늘 줄은 오른쪽의 「진행 중」 을 뺌(왼쪽 「09:30 → 진행 중」 하나만). 진행 중이 아닌 줄의 오른쪽 꼬리표(검토 필요 · 정정 요청 등)는 그대로.
- 시각(`.atth-row__io` · 정정 요청 상태 `.corrst-dl__time`)은 모노 글꼴 대신 본문 글꼴 + `tabular-nums` · 자간 0. 공용 `.mono` 클래스는 건드리지 않음.
- 연차 홈: 「신청 내역 ›」 링크 삭제(아래 「최근 신청 · 전체 ›」 와 같은 곳). 연차 캘린더 링크는 그대로.
- 연차 신청서: 경조 · 무급 안내(`.lvw-hint--days`)는 사용 일수 바로 아래(위 8 · 아래 16). 비상 연락처 입력은 본문 글꼴 400, 예시는 세 언어 모두 `090-0000-0000`(ko 는 010 에서 변경 · en 은 080 에서 변경).
- 보라 번짐 그림자 제거: 신청서 하단 제출 단추 · 예외 화면 주 단추 · 취소 시트 위험 단추의 빨간 그림자.
- 예외 · 입사일 설정 화면(`/leave/exception`, 기준 없을 때 `/leave`): 작은 크럼 머리 → 다른 근태 화면과 같은 큰 제목(34/41 · 600), 아이콘 타일과 단추 안 아이콘 삭제, 내용 왼쪽 맞춤(`.exwrap--left`). 완료 · 취소 완료 화면의 중앙 정렬 머리는 그대로.

## 근태 점검 2차 — 화면 (2026-11-11)

1차(서버) 뒤 근태 화면(모바일 · PC)을 고쳤다. 계산 방식은 그대로.

- **1차 마무리(마이그레이션 `202611110001`):** 인자가 바뀐 `attendance_insert_session_checked` · `attendance_update_session_checked` 의
  옛 인자 버전을 먼저 `drop function if exists` — 두 버전이 함께 있으면 호출이 애매해진다. 수당 가드의 급여 칸에 `category`
  (추가수당 / 특별수당 열을 가른다) 추가. PC 급여 · 시급 화면 실시간 신호용으로 마감 스냅샷 · 수당 · 시급 · 고용 형태 표를
  `supabase_realtime` publication 에 넣는다(publication 이 없는 DB 는 건너뜀). PGlite 59개 통과.
- **주소 값 검사 한 곳(`src/lib/iso-date-param.ts`).** `isRealYm`(01~12) · `resolveYmParam`(범위) · `resolveDayParam`(실제 날짜 ·
  오늘 ~ N일 전). 모바일 급여 · 근무 기록 `?ym`(모양만 봐서 `2025-00` 이 RangeError), 모바일 교통비 `?ym`(3년 전 ~ 다음 달),
  PC · 모바일 출근자 명단 `?date`(오늘 ~ 90일 전, `2026-02-30` 거절)가 같이 쓴다. `isValidYm` 도 `isRealYm` 을 부른다.
- **연결 실패 처리(`settleAction`, `src/lib/settle-action.ts`).** 정정 요청 제출이 던지면 error 햅틱 + 「저장하지 못했어요…」
  (`actionNetworkError`). 18:30 안내 「아직 근무 중」은 결과를 보고 — 실패면 시트를 닫지 않고 같은 문구, 성공이면 success 햅틱.
  던져도 「바쁨」이 풀린다. 「이미 퇴근했어요」는 답 저장이 실패해도 정정 요청으로 보낸다.
- **PC 급여 · 시급 새로고침.** 두 화면이 서버가 새로 내려준 줄을 렌더 중 조정으로 받는다(큐 · 연차와 같은 방식). 페이지에
  `LiveRefresh`(`attendancePayrollLiveSources` · `attendanceWagesLiveSources`).
- **「검토 필요」 = 마감을 막는 근무.** 기준 하나 `needsReviewRow` · `ATTENDANCE_NEEDS_REVIEW_STATES`(`src/lib/attendance.ts`):
  지급 안 되는 검토 상태(`review_required` · `pending_correction` · `rejected_correction`)이고, 무효가 아니고, 열린 정정 요청이 걸리지
  않은 근무. 큐 「검토 필요」 탭 · 근태 탭 배지 · 개요 숫자가 같은 기준이다. 줄 상태: 반려 → 「정정 반려 · 마감 막음」, 요청 없이 남은
  정정 대기 → 「정정 대기(요청 없음) · 마감 막음」. 탭 구성은 그대로.
- **가짜 미리보기는 개발 환경만.** 근태 홈 `?state=open|break|idle` 은 운영에서 무시(`resolveAttendancePreviewState`).
- **설정 · 근태:** 신뢰 기기 해제는 공용 `SettingsConfirm` 으로 한 번 묻는다. 새 근무지 저장이 실패하면 `?site=new` 로 돌아가 친 값을
  되살린다(`siteFormErrorHref` · `readSiteDraft`) — 전에는 첫 근무지 폼이 열리며 입력이 사라졌다. 새 근무지의 인쇄용 이름(`print_name`)이
  저장되지 않던 것도 고쳤다.
- **키보드 · 화면 읽기:** PC 표의 「줄 누르면 열기」(큐 근무 · 정정 · 직원 묶음, 급여 표, 직원 상세 날짜 줄)가 Tab · Enter · Space 로도
  된다(공용 `rowActivateProps`, `src/components/admin/shared/row-activate.ts`, 초점 테두리 `[data-row-activate]:focus-visible`).
  근태 하위 탭 줄은 주소가 바뀌는 링크라 `role="tablist"` 대신 `<nav>` + `aria-current`.
- **수기 입력 창:** 친 내용이 있으면 Esc · 바깥 누르기로 바로 닫지 않고 아래 줄에서 「입력한 내용을 버릴까요?」를 묻는다
  (「취소」 단추는 그대로 닫음).
- 화면 확인: 로컬 DB(도커) 가 없어 실제 화면은 띄우지 못했다 — 통합 테스트 때 폰 · 폴드 · 태블릿 · PC 1280/1440 × ko/ja/en 으로 볼 것.

- PC 근태 › 급여 검토: 「시급제만」 때문에 대상이 없으면 「시급 직원이 없어요」(`payEmptyHourly*`, ko/ja/en) — 멤버가 아예 없을 때의 「활성 멤버가 없습니다」와 구분.


## PC 근태 콘솔 다듬기 (2026-11-13, 시안 승인)

- **이름:** 「검토 큐」 → 「검토 목록」(탭 · 제목 · 「검토 목록 전체 →」). 위 옛 절의 「검토 큐」는 같은 화면이다. ja 「レビュー一覧」 · en "Review list".
- **탭 숫자는 할 일만.** 「급여 검토」 탭의 숫자(시급 대상 인원)는 뺐다. 검토 · 교통비 · 출근자 명단 숫자는 유지.
- **검토 사유 한 곳.** `reviewReason()`(`src/lib/attendance-review-reason.ts`) — 퇴근 미기록 → 정정 요청 중 → 장시간(인정 12시간 초과) → 이상 감지 → 불완전 → 검토 필요. 개요 「즉시 검토」와 검토 목록이 같은 함수를 쓴다. 목록 행은 사유가 제목, 아래 줄은 사유별 할 일 한 줄(`todo*`).
- **판정 순서가 바뀐 점.** 정정 요청 중이 이상 감지 · 장시간보다 먼저, 검토 목록에도 「장시간」 사유가 생겼고, 퇴근 없는 완료 · 무효 건은 「불완전 세션」이다. 인증 방식을 모르는 값 · 비어 있음은 「기타」(수동은 `manual` 만).
- **코드값 대신 이름.** 인증 방식(`attendanceMethodLabel` — 위치 확인 + QR · 위치 확인 + Wi-Fi · 수동, 모르는 값은 수동) · 역할(`attendanceRoleLabel` — 사전 이름, 비면 「—」). 직원 줄 · 시급 · 급여 패널 · 직원 상세 · 출근자 명단 · 정정 요청 표 모두.
- **날짜 표기.** 검토 목록 「11월 10일 (화)」(개요와 같은 포매터) · 시급 적용 시작일 `formatAdminDate`(ko 「2026. 4. 1」 · ja 「2026/4/1」 · en 「Apr 1, 2026」) · 연차 기간 `formatLeaveRange`(같은 날이면 한 날짜, 아니면 「11/24 – 11/25」). 기간 · 일수 칸은 본문 글꼴 + tabular-nums.
- **개요 문구.** 급여 요약 문장은 「예상 급여에서 빠진 기록 {n}건 — 검토 · 정정이 끝나면 자동 반영」(n = 위 「제외 기록」 카드와 같은 `payExcluded`, 0이면 숨김). 합계 계산은 그대로. 긴급 = 전체이면 「모두 긴급」 · 「N건 · 모두 긴급」.
- **급여 검토 「시급만 보기」 스위치**(`.export-toggle`)는 평평한 스위치(켜짐 = 보라 트랙). 추가수당 빈 상태는 아이콘 없는 한 줄. 한 문장짜리 안내 · 빈 상태 끝 마침표 제거(여러 문장은 유지).
- 굵기 800~950 큰 숫자 · 제목 → 600, 연차 승인 목록 이름 동그라미 32px(`.qtbl .who .avatar` — 너비가 없어 찌그러졌었다), `.btn--pri` 단색, `admin-console.css` 미사용 규칙 61묶음 삭제(`rsum` `rtbl` `lvsubtab` `apbanner` … 쓰는 TSX 없음 확인).

## PC 근태 콘솔 남은 화면 다듬기 — unslop (2026-11-29, 시안 승인)

시안: 지금 vs 제안 캡처(`~/foldy-test-stack/att-unslop/shots`, 기준 CSS `prop.css`). 대상 10화면 — 출근자 명단 · 교통비 목록 · 교통비 패널 ·
교통비 영수증(`/admin/attendance/transport/receipt`) · 직원 상세 · 연차 팀 캘린더 · 직원 잔여 · 잔여 고치기 상자 · 문서 · 이력.
개요 · 검토 목록 · 급여 · 시급 · 연차 승인 심사는 그대로(공용 CSS 를 바꿔도 이 다섯 화면이 달라지지 않게 맞춤). 급여 · 연차 계산은 바뀌지 않는다.

- **시각 규칙** — 보라(`--primary`)만 강조색, 일요일 `#c4364b`, 구분선 0.5px `#E4E3E9`, 세로 구분선 · 카드 테두리 · 왼쪽 막대 없음,
  고른 줄은 옅은 보라 바탕(`#F4F1FD`), 글자 굵기 600 이하, 간격 4px 단위, 숫자 `tabular-nums`. 단추는 누르면 `scale(.97)` 160ms
  (`transition-property` 를 적어 둠). 모두 `admin-console.css` 제자리 수정(덮어쓰기 층 · `!important` 없음).
- **범위 클래스 `.att-rest` (2026-11-29 리뷰)** — 공용 클래스(`.btn` · `.qtbl` · `.pill` · `.fld` · `.typebadge` · `.psum` · `.uhead` · `.fseg` ·
  `.chipbtn` · `.qsearch` · `.lviews` 단추 등)는 origin/main 값 그대로 두고, 바뀐 값은 원래 규칙 바로 뒤에 `.att-rest <선택자>` 로만 씀.
  10화면의 맨 바깥 요소에 `att-rest` 를 붙인다(명단 `.aroster` · 교통비 목록 바깥 div · 영수증 `.rcv` · 직원 상세 바깥 div · 팀 캘린더 `.calcard` ·
  잔여 · 이력 바깥 div · 문서 `.dwrap`/빈 카드). 원래 규칙에 있고 새 값에서 뺀 속성은 초기값으로 되돌려 적는다(예: `.psum` `border:none`).
  연차 화면 위 탭 줄(`.lviews` · `.lvw-subbar`, `leave-queue-client.tsx`)은 승인 심사와 같은 것이라 바꾸지 않는다. 이 10화면 전용 클래스
  (`dlist` · `demp` · `ddoc` · `tt*` · `ttbar*` · `trp-*` · `ro-*` · `rcv__*` 등)만 범위 없이 고친다. 확인: 개요 · 검토 목록 · 급여 · 시급 · 연차 승인 ·
  수리 · 분실물 · 발주 · 캘린더 · 청소 10화면을 origin/main CSS 와 픽셀 비교 — 모두 같음.
- **출근자 명단** — 전화 단추는 아이콘만(20px, 누르는 칸 34px, `aria-label` i18n), 줄은 누를 수 없으니 손 모양 · 호버 없음.
  근무지는 건물 이름 번역(`useBuildingName`).
- **교통비 영수증** — 흰 머리줄(구분선 · 붙어 있음) + 회색 바탕 타일(모서리 12, 테두리 없음). 증빙 없음 · 실패 타일도 같은 모양에
  글자만 주의색. 장소는 건물 이름 번역.
- **연차 팀 캘린더** — 승인 완료만(대기 연차는 넣지 않음 — 사용자 결정 대기). 막대는 유형 색 대신 보라 하나(`.ttbar--approved`),
  유형 범례 없앰, 제목 옆에 「승인 완료만 표시」. 반차 꼬리표는 사전(`durationAmTag` · `durationPmTag`).
- **직원 잔여** — 잔여 상자 테두리 없음 · 이름 굵기 500, 표 사이 `minisep` 없앰, 안내 상자 위 간격은 `locknote--gap`(급여 · 시급의 안내 상자는 그대로).
- **내보내기** — 교통비 목록(이달 제출 전체) · 연차 잔여(직원 전체) · 이력(장부 전체)이 0건일 때만 Excel · PDF 짝을 숨김(예전엔 회색 비활성).
  탭 · 검색 결과가 0건인 것으로는 숨기지 않는다 — 짝이 사라져 검색칸이 옆으로 튀던 것 고침(2026-11-29 리뷰).
- **문서 목록 호버** — 목록 바탕이 `--card2` 라 호버는 한 단계 진한 `--adm-surface`. 팀 캘린더 막대의 반차 꼬리표(`.ttbar__h`)는 진한 보라
  `#5a30cf` 바탕 흰 글자(대비 4.5:1 이상).
- **이력 검색칸** 최소 폭 240px.

고친 버그(테스트 먼저):
- a. 교통비 패널 「처리한 사람」에 이름 대신 권한 이름이 나옴 → `loadAdminTransportDetail` 이 `reviewerName` 을 함께 돌려줌.
- b. 직원 상세 하루 줄에서 출근 없이 퇴근만 있으면 빈칸 → `sessionTimeLabels()` 가 「출근 기록 없음」(`missingIn`).
- c. 모르는 역할 코드가 코드 그대로 보임 → `attendanceRoleLabel()` 이 「—」.
- d. 팀 캘린더 반차 꼬리표가 한국어 고정 → 사전 키.
- e. 팀 캘린더 유형 색이 정의 안 된 `--violet` 을 씀 → 유형 색을 없애고 보라 하나.
- f. 이력 「전체 7」 인데 기본 기간에 5줄만 보임 — 탭 숫자가 장부 전체를 셌다 → `countLeaveLedgerByStatus()` 가 지금 기간 · 검색 기준으로 셈
  (상태 조건만 빼서 다른 탭 숫자는 그대로).
- g. 교통비 패널을 연 채 승인 · 반려되면 처리자가 역할 이름으로 남음 → `useTransportDetail()` 이 상태가 바뀌면 상세를 다시 읽음
  (`src/lib/__tests__/transport-detail-reload.test.tsx`).
- h. 직원 상세 날짜 패널 「출퇴근」 이 출근 없을 때 「—」 → 날짜 행과 같은 `sessionInOutText()`(「출근 기록 없음 → 18:00」).
- 건물 이름 점검(2026-11-29): 명단 근무지 필터 · 직원 상세 세션 근무지 · 확인 대기 퇴근 지점 · 교통비 항목 장소는 **서버가 이미 보는 사람 언어로 바꿔 내려 준다**(`localizeAttendanceSiteName()` · `localizeStoredPlaceText()`, `src/lib/attendance-site-display.ts`) — 화면에서 `useBuildingName()` 을 또 씌우지 않는다. 교통비 Excel · PDF 도 서버가 세션 언어로 바꾼다. 시험: `admin-building-name-localize.test.ts`.

## 2026-12-18 0-J J6c 2단계 — 옛 역할 정리 (커밋 전)

- 근태 콘솔(정정 대기 · 직원 상세 · 명단)의 사람 이름표는 「단계 · 고용 형태」, 급여 · 시급 표는 단계만(그 달 고용 형태 칩은 따로). 옛 역할 이름은 보이지 않는다.
- 시급 표 거르기에 「고용 형태 미정」 추가. 급여 계산은 바뀌지 않음(원래 고용 이력을 날짜별로 읽음).
