/**
 * 조직 조건 허용 목록 (PMS 0-F, 문서 17 §3-3 3번 · 목록 문서 17d).
 *
 * 정적 검사기(`analyze-org-scope.ts`)가 「조직 조건 없음」으로 찾은 `.from("<조직 소유 표 · 자식 표>")` 체인을
 * **파일 · 표 · 둘러싼 함수** 별로 센 것이다. 가드 테스트(`src/lib/__tests__/org-scoped-queries.test.ts`)가
 *  - 여기 없는 새 「조건 없음」 체인이 생기면 실패하고(새 실수),
 *  - 적힌 수보다 실제가 적으면도 실패한다(고친 뒤 이 줄을 줄이거나 지운다 — 목록이 늘 정확하게),
 *  - 전체 합이 `ORG_SCOPE_ALLOWLIST_CEILING` 을 넘으면 실패한다(목록은 **줄기만** 한다 — 천장은 내리기만).
 *
 * 판정(문서 17 §3-2 3번):
 *  - 고침 · 고침(확인 필요): 3단계에서 조건을 붙인다(영역 순서: 청소 → 캘린더 → 예약 → 메시지 → 근태/급여 → 나머지).
 *  - 연결 단위: 0-C 에서 「연결 → 조직」으로 바뀌는 Beds24 · 외부 연동 길.
 *  - 사람 단위: 조직과 무관하게 한 사람(user_id)의 소속 전부를 일부러 보는 곳.
 *  - 플랫폼: 조직 전부를 일부러 도는 크론 · 개발자 화면(`forEachOrganization` 후보).
 *  - 부모로 확인: organization_id 없는 자식 표 — 부모 행이 세션 조직인지 앞에서 확인했는지 본다.
 * 4단계(2026-12-07, §3-6): 이 목록이 **영구 원본**이다 — 면제 주석으로 옮기지 않고, ESLint 규칙 `foldy/org-scoped-service-query`
 * (`eslint-rules/org-scope.mjs`, 오류)도 이 목록을 그대로 읽는다. 「고침」 판정 줄은 ESLint 가 허용으로 보지 않는다.
 * 「부모로 확인」 이유에는 어느 조직 조건 읽기로 부모 · id 를 확인했는지 적는다.
 *
 * 처음 목록은 2026-12-07 검사 결과를 규칙 + 손 판정으로 나눈 것이다 — 「고침」 줄의 이유는 짧은 출발점일 뿐.
 * 3단계(2026-12-07) 끝: 「고침」 줄 0 — 고친 줄은 지우고, 남은 줄은 연결 단위 · 사람 단위 · 플랫폼 · 부모로 확인으로 다시 판정했다(천장 310 → 172 → 170).
 * 4단계 리뷰(2026-12-07): `if (orgId) q = q.eq(organization_id)` 처럼 **조건부로만** 붙는 조직 조건을 약한 조건으로 바꿔 21줄이 새로 드러남 → 천장 +21(169 → 190, 새 버그 아님 — 원래 「값이 없으면 전체」였던 크론 · 연결 · 플랫폼 길).
 * 4단계(2026-12-07): clearDeferredRefresh 에 회사 조건(천장 170 → 169).
 * 4단계 마무리(2026-12-07): 감사 재분류 — 합류 막이 줄 2개 삭제(190 → 188) · 예전 주소 가격 웹훅 방 찾기를 기본 회사로 고정(188 → 187).
 */

export type OrgScopeVerdict = "고침" | "고침(확인 필요)" | "연결 단위" | "사람 단위" | "플랫폼" | "부모로 확인";

export type OrgScopeArea = "청소" | "캘린더" | "예약" | "메시지" | "근태/급여" | "나머지";

export type OrgScopeAllowlistEntry = {
  file: string;
  table: string;
  /** 둘러싼 함수 이름(없으면 null) — 줄 번호 대신 써서 위아래 수정에 흔들리지 않게. */
  fn: string | null;
  /** 이 파일 · 표 · 함수에서 조건 없는 체인 수. */
  count: number;
  verdict: OrgScopeVerdict;
  area: OrgScopeArea;
  reason: string;
};

/** 허용 목록 체인 수 합의 천장 — 내리기만 한다(올리면 리뷰에서 막는다). */
export const ORG_SCOPE_ALLOWLIST_CEILING = 187;

export const ORG_SCOPE_ALLOWLIST: readonly OrgScopeAllowlistEntry[] = [
  { file: "src/actions/task-report.ts", table: "task_updates", fn: "generateDailyReport", count: 2, verdict: "부모로 확인", area: "나머지", reason: "RLS 사용자 클라이언트 + 본인 created_by 행만, 일지에 나가는 제목은 tasks 를 세션 조직으로 거른 읽기에서만 나온다" },
  { file: "src/actions/users.ts", table: "annual_leave_requests", fn: "deleteMember", count: 1, verdict: "사람 단위", area: "근태/급여", reason: "그 사람이 다른 회사에도 이력이 있는지만 셈 — 결과는 화면에 안 보이고 멤버십만 지울지 판단에만 씀" },
  { file: "src/actions/users.ts", table: "attendance_sessions", fn: "deleteMember", count: 1, verdict: "사람 단위", area: "근태/급여", reason: "그 사람이 다른 회사에도 이력이 있는지만 셈 — 결과는 화면에 안 보이고 멤버십만 지울지 판단에만 씀" },
  { file: "src/actions/users.ts", table: "cleaning_sessions", fn: "deleteMember", count: 1, verdict: "사람 단위", area: "청소", reason: "그 사람이 다른 회사에도 이력이 있는지만 셈 — 결과는 화면에 안 보이고 멤버십만 지울지 판단에만 씀" },
  { file: "src/actions/users.ts", table: "memberships", fn: "countOtherOrgMemberships", count: 1, verdict: "사람 단위", area: "나머지", reason: "다른 조직 소속 수를 일부러 센다(계정 차단 · 삭제 판단)" },
  { file: "src/actions/users.ts", table: "memberships", fn: "getMembership", count: 1, verdict: "플랫폼", area: "나머지", reason: "조직 없는 플랫폼 세션만 조건 없이 찾음 — 뒤에서 actorCanManageUsersInOrg 가 그 조직 권한을 다시 확인" },
  { file: "src/app/account/actions.ts", table: "memberships", fn: "deleteAccount", count: 1, verdict: "사람 단위", area: "나머지", reason: "내 계정 삭제 — 내 모든 조직 소속" },
  { file: "src/app/account/actions.ts", table: "memberships", fn: "isLastActiveOwnerSomewhere", count: 1, verdict: "사람 단위", area: "나머지", reason: "내 계정 삭제 — 내 모든 조직 소속" },
  { file: "src/app/admin/announcements/orphan-cleanup-actions.ts", table: "announcements", fn: "getReferencedPaths", count: 1, verdict: "플랫폼", area: "나머지", reason: "개발자 전용 버킷 정리 — 다른 회사 이미지를 지우지 않으려고 참조 경로를 모든 조직에서 일부러 모음" },
  { file: "src/app/admin/attendance/actions.ts", table: "employment_type_history", fn: "setEmploymentType", count: 4, verdict: "부모로 확인", area: "근태/급여", reason: "id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘" },
  { file: "src/app/admin/attendance/actions.ts", table: "hourly_rate_history", fn: "setHourlyRate", count: 4, verdict: "부모로 확인", area: "근태/급여", reason: "id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘" },
  { file: "src/app/admin/linen-return/actions.ts", table: "linen_return_record_items", fn: "deleteAdminLinenRecord", count: 1, verdict: "부모로 확인", area: "청소", reason: "guard() 가 linen_return_records 를 세션 조직으로 거른 읽기로 기록 id 를 확인한 뒤에만 품목 줄을 바꾼다" },
  { file: "src/app/admin/linen-return/actions.ts", table: "linen_return_record_items", fn: "updateAdminLinenRecord", count: 1, verdict: "부모로 확인", area: "청소", reason: "guard() 가 linen_return_records 를 세션 조직으로 거른 읽기로 기록 id 를 확인한 뒤에만 품목 줄을 바꾼다" },
  { file: "src/app/admin/settings/organization/page.tsx", table: "memberships", fn: "AdminOrganizationSettingsPage", count: 1, verdict: "플랫폼", area: "나머지", reason: "개발자용 전체 조직 목록 · 조직별 인원" },
  { file: "src/app/admin/tasks/actions.ts", table: "project_participants", fn: "createConsoleProject", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 방금 organization_id = 세션 조직으로 넣은 projects 행의 id 로만 참여자 행을 넣는다(실패면 그 프로젝트를 조직 조건으로 지움)" },
  { file: "src/app/admin/tasks/actions.ts", table: "project_participants", fn: "inviteConsoleProjectMembers", count: 1, verdict: "부모로 확인", area: "나머지", reason: "resolveOwnedProject → getProjectDetail(projects 를 세션 조직으로 거른 읽기) + viewerCanManage 확인 뒤에만 참여자 행을 쓴다" },
  { file: "src/app/admin/tasks/actions.ts", table: "project_participants", fn: "removeConsoleProjectMember", count: 1, verdict: "부모로 확인", area: "나머지", reason: "resolveOwnedProject → getProjectDetail(projects 를 세션 조직으로 거른 읽기) + viewerCanManage 확인 뒤에만 참여자 행을 쓴다" },
  { file: "src/app/admin/tasks/actions.ts", table: "project_sections", fn: "addConsoleProjectSection", count: 1, verdict: "부모로 확인", area: "나머지", reason: "resolveOwnedProject → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage, 섹션 id 는 그 프로젝트의 sections 안에 있는지 확인" },
  { file: "src/app/admin/tasks/actions.ts", table: "project_sections", fn: "deleteConsoleProjectSection", count: 1, verdict: "부모로 확인", area: "나머지", reason: "resolveOwnedProject → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage, 섹션 id 는 그 프로젝트의 sections 안에 있는지 확인" },
  { file: "src/app/admin/tasks/actions.ts", table: "project_sections", fn: "renameConsoleProjectSection", count: 1, verdict: "부모로 확인", area: "나머지", reason: "resolveOwnedProject → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage, 섹션 id 는 그 프로젝트의 sections 안에 있는지 확인" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_participants", fn: "bulkDeleteConsoleTasks", count: 1, verdict: "부모로 확인", area: "나머지", reason: "getTasksByIds(세션 조직 tasks 읽기)로 찾은 작업 id 만 참여자 행을 지운다" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_participants", fn: "createConsoleTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 참여자 행을 넣는다, 공유 대상은 getShareableUsers(세션 조직) 안에서만" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_participants", fn: "leaveConsoleTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 참여자 행을 바꾼다" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_participants", fn: "rollbackAddedParticipants", count: 1, verdict: "부모로 확인", area: "나머지", reason: "shareConsoleTask 안에서만 불림 — task.id 는 resolveTask → getTaskDetail(세션 조직 tasks 읽기)로 확인된 작업" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_participants", fn: "shareConsoleTask", count: 2, verdict: "부모로 확인", area: "나머지", reason: "resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 참여자 행을 바꾼다" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "addConsoleNote", count: 1, verdict: "부모로 확인", area: "나머지", reason: "resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 기록을 남긴다" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "completeInternal", count: 1, verdict: "부모로 확인", area: "나머지", reason: "setConsoleTaskStatus 등에서 resolveTask → getTaskDetail(세션 조직 tasks 읽기)로 확인된 task 만 받아 기록한다" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "createConsoleTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 기록을 남긴다" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "reopenInternal", count: 1, verdict: "부모로 확인", area: "나머지", reason: "setConsoleTaskStatus 등에서 resolveTask → getTaskDetail(세션 조직 tasks 읽기)로 확인된 task 만 받아 기록한다" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "setConsoleTaskStatus", count: 1, verdict: "부모로 확인", area: "나머지", reason: "resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 기록을 남긴다" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "shareConsoleTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 기록을 남긴다" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "updateConsoleTaskCore", count: 1, verdict: "부모로 확인", area: "나머지", reason: "resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 기록을 남긴다" },
  { file: "src/app/api/beds24/tick/route.ts", table: "beds24_deferred_refreshes", fn: "handle", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 틱 — 계정 단위 대기열" },
  { file: "src/app/api/tasks/report-tick/route.ts", table: "task_report_schedules", fn: "finish", count: 1, verdict: "플랫폼", area: "나머지", reason: "업무일지 보내기 크론 — 행 id 로 마무리" },
  { file: "src/app/mobile/attendance/actions.ts", table: "attendance_sessions", fn: "submitAttendanceScan", count: 1, verdict: "부모로 확인", area: "근태/급여", reason: "근무 id 는 위에서 organization_id 조건으로 읽은 열린 근무(openSession)에서 옴" },
  { file: "src/app/mobile/board/[id]/actions.ts", table: "board_post_reads", fn: "markBoardPostRead", count: 1, verdict: "부모로 확인", area: "나머지", reason: "loadPostMeta(postId, 세션 조직)로 글이 이 회사 것임을 확인한 뒤에만 읽음 행을 쓴다" },
  { file: "src/app/mobile/board/[id]/actions.ts", table: "board_reactions", fn: "toggleBoardReaction", count: 3, verdict: "부모로 확인", area: "나머지", reason: "loadPostMeta(postId, 세션 조직)로 글이 이 회사 것임을 확인한 뒤에만 반응을 읽고 쓴다" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "project_sections", fn: "restoreTaskToProject", count: 1, verdict: "부모로 확인", area: "나머지", reason: "getTaskDetail(세션 조직 tasks 읽기)로 찾은 작업의 project_id 만 쓰고, 프로젝트도 organization_id 조건으로 다시 확인" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_participants", fn: "removeTaskParticipant", count: 1, verdict: "부모로 확인", area: "나머지", reason: "requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_participants", fn: "shareTaskWithUsers", count: 2, verdict: "부모로 확인", area: "나머지", reason: "requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_updates", fn: "addTaskUpdate", count: 1, verdict: "부모로 확인", area: "나머지", reason: "requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_updates", fn: "completeTask", count: 2, verdict: "부모로 확인", area: "나머지", reason: "requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_updates", fn: "reopenTask", count: 2, verdict: "부모로 확인", area: "나머지", reason: "requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_updates", fn: "setTaskProgress", count: 1, verdict: "부모로 확인", area: "나머지", reason: "requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_updates", fn: "shareTaskWithUsers", count: 1, verdict: "부모로 확인", area: "나머지", reason: "requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_updates", fn: "updateTaskCore", count: 1, verdict: "부모로 확인", area: "나머지", reason: "requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다" },
  { file: "src/app/mobile/tasks/new/actions.ts", table: "task_participants", fn: "quickCreateTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 작성자 행을 넣는다(실패면 그 작업을 조직 조건으로 지움)" },
  { file: "src/app/mobile/tasks/new/actions.ts", table: "task_participants", fn: "quickCreateTodayTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 작성자 행을 넣는다(실패면 그 작업을 조직 조건으로 지움)" },
  { file: "src/app/mobile/tasks/new/actions.ts", table: "task_participants", fn: "quickCreateTomorrowTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 작성자 행을 넣는다(실패면 그 작업을 조직 조건으로 지움)" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_participants", fn: "createProject", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 방금 organization_id = 세션 조직으로 넣은 projects 행 id 로만 참여자 행을 넣는다(실패면 조직 조건으로 지움)" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_participants", fn: "inviteProjectMembers", count: 1, verdict: "부모로 확인", area: "나머지", reason: "resolveProjectForResult → getProjectDetail(projects 를 세션 조직으로 거른 읽기) + viewerCanManage 뒤에만 쓴다" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_participants", fn: "leaveProject", count: 1, verdict: "부모로 확인", area: "나머지", reason: "requireProject → getProjectDetail(projects 를 세션 조직으로 거른 읽기)로 찾은 프로젝트에만 쓴다" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_participants", fn: "removeProjectMember", count: 1, verdict: "부모로 확인", area: "나머지", reason: "requireProject → getProjectDetail(projects 를 세션 조직으로 거른 읽기)로 찾은 프로젝트에만 쓴다" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_sections", fn: "addProjectSection", count: 1, verdict: "부모로 확인", area: "나머지", reason: "requireProject → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage, 섹션은 그 프로젝트 안의 것만" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_sections", fn: "deleteProjectSection", count: 1, verdict: "부모로 확인", area: "나머지", reason: "requireProject → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage, 섹션은 그 프로젝트 안의 것만" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_sections", fn: "renameProjectSection", count: 1, verdict: "부모로 확인", area: "나머지", reason: "requireProject → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage, 섹션은 그 프로젝트 안의 것만" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_sections", fn: "reorderProjectSections", count: 1, verdict: "부모로 확인", area: "나머지", reason: "resolveProjectForResult → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage 뒤에만 순서를 쓴다" },
  { file: "src/lib/admin-linen-returns.ts", table: "linen_return_record_items", fn: "getAdminLinenReturns", count: 1, verdict: "부모로 확인", area: "청소", reason: "recordIds 는 바로 위 linen_return_records 를 세션 조직으로 거른 읽기에서 온다" },
  { file: "src/lib/attendance-review.ts", table: "attendance_breaks", fn: "loadBreakTotals", count: 1, verdict: "부모로 확인", area: "근태/급여", reason: "session_id 는 organization_id 조건으로 읽은 근무에서 옴" },
  { file: "src/lib/attendance-trusted-device.ts", table: "attendance_trusted_devices", fn: "forgetTrustedDevice", count: 1, verdict: "사람 단위", area: "근태/급여", reason: "기기 토큰 해시(전역 유일)로 그 사람 기기를 지움 — 회사 확인은 찾은 행의 조직으로 함" },
  { file: "src/lib/attendance-trusted-device.ts", table: "attendance_trusted_devices", fn: "resolveTrustedDevice", count: 1, verdict: "사람 단위", area: "근태/급여", reason: "기기 토큰 해시(전역 유일)로 그 사람 기기를 찾음 — 회사 확인은 찾은 행의 조직으로 함" },
  { file: "src/lib/auth-invite.ts", table: "invite_codes", fn: "validateInviteCode", count: 1, verdict: "플랫폼", area: "나머지", reason: "초대 코드로 조직을 찾는 입구 — 코드가 조직을 정함" },
  { file: "src/lib/automation/health.ts", table: "beds24_webhook_events", fn: "collectHealthAlerts", count: 3, verdict: "연결 단위", area: "나머지", reason: "Beds24 수신 기록은 조직 없이 쌓임 — 0-C 연결 단위로" },
  { file: "src/lib/automation/runner.ts", table: "automation_jobs", fn: "runAutomationTick", count: 1, verdict: "플랫폼", area: "나머지", reason: "자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보)" },
  { file: "src/lib/automation/runner.ts", table: "automation_runs", fn: "releaseStuckClaims", count: 2, verdict: "플랫폼", area: "나머지", reason: "자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보)" },
  { file: "src/lib/automation/runner.ts", table: "automation_runs", fn: "retryFailedEventDeliveries", count: 1, verdict: "플랫폼", area: "나머지", reason: "자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보)" },
  { file: "src/lib/automation/runner.ts", table: "automation_runs", fn: "sendOpsFallback", count: 1, verdict: "플랫폼", area: "나머지", reason: "자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보)" },
  { file: "src/lib/beds24/block-log.ts", table: "beds24_block_logs", fn: "recordBlockLog", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/block-write.ts", table: "room_block_snapshots", fn: "clearRoomBlock", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/block-write.ts", table: "room_blocks", fn: "clearRoomBlock", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/credit-ledger.ts", table: "beds24_credit_usage", fn: "insert", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/credit-usage-read.ts", table: "beds24_credit_usage", fn: "readCallPage", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/integration-store.ts", table: "organization_integrations", fn: "isAccountActiveInOtherOrg", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/inventory-sync.ts", table: "properties", fn: "backfillBeds24InventoryMinimumStay", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(개발자 백필) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/beds24/price-job-queue.ts", table: "beds24_price_jobs", fn: "hasPendingPriceJobs", count: 1, verdict: "플랫폼", area: "캘린더", reason: "Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(달력 열기 after() 는 대기 작업 있음/없음 한 비트만 보고 워커를 깨움) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/beds24/price-job-stale.ts", table: "beds24_price_jobs", fn: "expireStalePriceJobs", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(전역 가격 작업 대기열) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/beds24/price-job-targets.ts", table: "beds24_price_jobs", fn: "queuedPriceJobOrganizations", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/price-job-worker.ts", table: "beds24_price_jobs", fn: "absorbSiblingJobs", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/price-job-worker.ts", table: "beds24_price_jobs", fn: "breakOrphanedWorkerLock", count: 1, verdict: "플랫폼", area: "캘린더", reason: "Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(전역 가격 작업 워커) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/beds24/price-job-worker.ts", table: "beds24_price_jobs", fn: "claimNextJob", count: 3, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/price-job-worker.ts", table: "beds24_price_jobs", fn: "recoverStuckJobs", count: 1, verdict: "플랫폼", area: "캘린더", reason: "Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(전역 가격 작업 워커) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/beds24/price-job-worker.ts", table: "beds24_price_jobs", fn: "runNextPriceJobInScope", count: 5, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/price-job-worker.ts", table: "room_daily_rates", fn: "patchLocalRates", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/process-webhook-booking.ts", table: "properties", fn: "processBeds24WebhookBooking", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/process-webhook-booking.ts", table: "reservations", fn: "deleteStaleRowsForSameBooking", count: 2, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/property-rates-state.ts", table: "beds24_deferred_refreshes", fn: "readMissedContext", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/property-rates-state.ts", table: "beds24_property_rates_state", fn: "listNetCandidates", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/property-rates-state.ts", table: "beds24_property_rates_state", fn: "readMissedContext", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/property-rates-state.ts", table: "beds24_property_rates_state", fn: "upsertState", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/property-rates-state.ts", table: "properties", fn: "listNetCandidates", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservation-lookup.ts", table: "reservations", fn: "cancelReservationRowsByOriginalBookingId", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservation-lookup.ts", table: "reservations", fn: "cleanupActiveRowsForCancelledBooking", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservation-lookup.ts", table: "reservations", fn: "finalizeCancelledBookingConsistency", count: 3, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "external_reviews", fn: "recoverReservationsRoomLabels", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "properties", fn: "backfillBeds24Reservations", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(정합성 크론 · 개발자 백필) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "reservations", fn: "backfillBeds24Reservations", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "reservations", fn: "recoverReservationRoomLabelById", count: 2, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "reservations", fn: "recoverReservationsRoomLabels", count: 4, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "rooms", fn: "backfillBeds24Reservations", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "rooms", fn: "recoverReservationsRoomLabels", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(정합성 크론 · 개발자 백필) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/beds24/review-room-relink.ts", table: "external_reviews", fn: "relinkReviewRooms", count: 1, verdict: "연결 단위", area: "메시지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/room-blocks-sync.ts", table: "room_blocks", fn: "syncBeds24RoomBlocks", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(호출부 정합성 크론 · 가격 웹훅은 대상 조직을 넘김) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/beds24/room-blocks-sync.ts", table: "rooms", fn: "syncBeds24RoomBlocks", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(호출부 정합성 크론 · 가격 웹훅은 대상 조직을 넘김) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/beds24/room-sync.ts", table: "properties", fn: "upsertPropertyByExternalId", count: 2, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/room-sync.ts", table: "rooms", fn: "syncBeds24PropertyRoomSnapshotForOrganization", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/sync-targets-server.ts", table: "organization_integrations", fn: "listBeds24Connections", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(크론 대상 목록 만들기) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/beds24/sync-targets-server.ts", table: "organization_settings", fn: "readFallbackByOrganization", count: 1, verdict: "연결 단위", area: "예약", reason: "연결 행에서 나온 조직 목록을 한 번에 읽어 조직별로 나눔(.in 은 그 목록만)" },
  { file: "src/lib/beds24/unverified-recheck.ts", table: "properties", fn: "loadMarkedBookings", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/unverified-recheck.ts", table: "reservations", fn: "loadMarkedBookings", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 재확인 — 조직 id 면 그 조직, 아니면 연결에서 나온 조직 목록(.in) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/beds24/webhook-events.ts", table: "beds24_webhook_events", fn: "countReconcileTimeBudgetStreak", count: 1, verdict: "연결 단위", area: "나머지", reason: "정합성 크론 기록 — 조직 id 면 그 조직, 아니면 organization_id is null 행(조직 없는 수신 기록) · 조건부 .eq(organization_id)" },
  { file: "src/lib/beds24/webhook-integration-auth.ts", table: "organization_integrations", fn: "loadIntegration", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/webhook-organization.ts", table: "properties", fn: "readMappedOrganizationIds", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/webhook-organization.ts", table: "rooms", fn: "readMappedOrganizationIds", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/webhook-organization.ts", table: "rooms", fn: "readRoomOrganizationIds", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/board-moderation.ts", table: "board_reactions", fn: "listPendingBoardReports", count: 1, verdict: "부모로 확인", area: "나머지", reason: "postTargetIds 는 board_reports 를 세션 조직으로 거른 읽기에서 온다" },
  { file: "src/lib/board-queries.ts", table: "board_post_reads", fn: "ensureBoardPostRead", count: 1, verdict: "부모로 확인", area: "나머지", reason: "상세 화면이 getBoardPost(board_posts 를 세션 조직으로 거른 읽기)가 글을 찾은 뒤에만 after() 로 부른다 — 본인 user_id 행만" },
  { file: "src/lib/board-queries.ts", table: "board_post_reads", fn: "hasReadBoardPost", count: 1, verdict: "부모로 확인", area: "나머지", reason: "RLS 사용자 클라이언트 · 본인 user_id 행만, 결과는 getBoardPost(세션 조직 읽기)가 글을 찾았을 때만 쓰인다" },
  { file: "src/lib/board-queries.ts", table: "board_post_reads", fn: "hydratePosts", count: 1, verdict: "부모로 확인", area: "나머지", reason: "postIds 는 board_posts 를 세션 조직으로 거른 목록 읽기에서 온다 · 본인 user_id 행만" },
  { file: "src/lib/board-queries.ts", table: "board_reactions", fn: "getBoardPost", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 board_posts 를 세션 조직으로 읽고 organization_id 를 다시 비교한 뒤에만 반응을 읽는다" },
  { file: "src/lib/board-queries.ts", table: "board_reactions", fn: "hydratePosts", count: 1, verdict: "부모로 확인", area: "나머지", reason: "postIds 는 board_posts 를 세션 조직으로 거른 목록 읽기에서 온다" },
  { file: "src/lib/guest-messages/auto-scheduler.ts", table: "auto_message_rules", fn: "loadOrgsWithEnabledRules", count: 1, verdict: "플랫폼", area: "메시지", reason: "자동 안내 켠 조직 목록 — 크론 입구" },
  { file: "src/lib/guest-messages/auto-scheduler.ts", table: "reservations", fn: "planAutoMessagesAfterWebhook", count: 3, verdict: "연결 단위", area: "예약", reason: "웹훅 예약 id → 조직 찾기 — 0-C 연결 단위" },
  { file: "src/lib/guest-messages/backfill.ts", table: "guest_conversations", fn: "ingestPage", count: 1, verdict: "연결 단위", area: "메시지", reason: "Beds24 예약 번호 → 대화 주인 조직 찾기 — 0-C 연결 단위" },
  { file: "src/lib/guest-messages/reconcile.ts", table: "guest_conversations", fn: "reconcileGuestMessages", count: 1, verdict: "연결 단위", area: "메시지", reason: "Beds24 예약 번호 → 대화 주인 조직 찾기 — 0-C 연결 단위" },
  { file: "src/lib/guest-messages/task-link-server.ts", table: "task_participants", fn: "participantTaskIds", count: 1, verdict: "부모로 확인", area: "메시지", reason: "taskIds 는 guest_message_links 를 세션 조직으로 거른 읽기에서 오고, 결과는 loadTargets(조직 조건) 로 찾은 제목을 보일지만 정한다" },
  { file: "src/lib/identity-rows.ts", table: "membership_permission_overrides", fn: null, count: 1, verdict: "사람 단위", area: "나머지", reason: "한 사람의 신원 행 정리 — 그 사람(user_id)의 모든 소속 개인 권한을 함께 다룸" },
  { file: "src/lib/identity-rows.ts", table: "memberships", fn: null, count: 1, verdict: "사람 단위", area: "나머지", reason: "세션 만들기 — 내 소속 전부에서 조직을 고른다" },
  { file: "src/lib/invite-codes-server.ts", table: "memberships", fn: "listManageableOrganizations", count: 1, verdict: "사람 단위", area: "나머지", reason: "내가 관리할 수 있는 조직 목록(user_id)" },
  { file: "src/lib/linen-returns.ts", table: "linen_return_record_items", fn: "hydrateRecords", count: 1, verdict: "부모로 확인", area: "청소", reason: "RLS 사용자 클라이언트 + 호출하는 네 곳이 모두 linen_return_records 를 세션 조직으로 거른 행만 넘긴다" },
  { file: "src/lib/lost-found-purge.ts", table: "lost_items", fn: "purgeDisposedLostItems", count: 1, verdict: "플랫폼", area: "나머지", reason: "폐기 분실물 정리 크론 — 모든 조직(행의 organization_id 로 경로 확인)" },
  { file: "src/lib/notifications/attendance-reminders.ts", table: "attendance_sessions", fn: "runAttendanceReminders", count: 1, verdict: "플랫폼", area: "근태/급여", reason: "근태 알림 크론 전용(CRON_SECRET) — 조직 id 를 안 주면 모든 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/notifications/id-document-reminders.ts", table: "staff_id_documents", fn: "runIdDocumentExpiryReminders", count: 1, verdict: "플랫폼", area: "나머지", reason: "재류카드 만료 알림 크론 전용(CRON_SECRET) — 조직 id 를 안 주면 모든 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/notifications/task-reminders.ts", table: "task_occurrence_state", fn: "runTaskReminders", count: 1, verdict: "플랫폼", area: "나머지", reason: "할 일 알림 크론 — 모든 조직 task id 묶음" },
  { file: "src/lib/notifications/task-reminders.ts", table: "task_participants", fn: "runTaskReminders", count: 1, verdict: "플랫폼", area: "나머지", reason: "할 일 알림 크론 — 모든 조직 task id 묶음" },
  { file: "src/lib/notifications/task-reminders.ts", table: "tasks", fn: "runTaskReminders", count: 2, verdict: "플랫폼", area: "나머지", reason: "할 일 알림 크론 전용(CRON_SECRET) — 조직 id 를 안 주면 모든 조직 · 조건부 .eq(organization_id)" },
  { file: "src/lib/ops-stats.ts", table: "ops_stats_months", fn: "processDirtyOpsStats", count: 1, verdict: "플랫폼", area: "캘린더", reason: "1분 틱 — dirty 달을 조직 구분 없이 처리(행의 organization_id 사용)" },
  { file: "src/lib/organization-switch-server.ts", table: "memberships", fn: "hasActiveMembership", count: 1, verdict: "사람 단위", area: "나머지", reason: "초대 가입 전 active 소속이 있는지(user_id)" },
  { file: "src/lib/projects.ts", table: "project_participants", fn: "getProjectDetail", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 projects 를 세션 조직으로 거른 읽기로 프로젝트를 찾은 뒤 그 id 로만 읽는다" },
  { file: "src/lib/projects.ts", table: "project_participants", fn: "getVisibleProjects", count: 1, verdict: "부모로 확인", area: "나머지", reason: "projectIds 는 바로 위 projects 를 세션 조직으로 거른 읽기에서 온다" },
  { file: "src/lib/projects.ts", table: "project_sections", fn: "getProjectDetail", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 projects 를 세션 조직으로 거른 읽기로 프로젝트를 찾은 뒤 그 id 로만 읽는다" },
  { file: "src/lib/recruit/ingest.ts", table: "organization_settings", fn: "resolveRecruitTargetResult", count: 1, verdict: "연결 단위", area: "나머지", reason: "채용 연동 대상 조직 찾기(설정 하나) — 연결 단위" },
  { file: "src/lib/review-translate.ts", table: "review_translations", fn: "sumMonthlyChars", count: 1, verdict: "플랫폼", area: "메시지", reason: "리뷰 번역 월 사용량 — 조직 id 없으면 전역 월 한도 합(글자 수만) · 조건부 .eq(organization_id)" },
  { file: "src/lib/slack/integration.ts", table: "organization_integrations", fn: "teamUsedByOtherOrganization", count: 1, verdict: "플랫폼", area: "나머지", reason: "같은 Slack 팀을 다른 조직이 쓰는지 일부러 전체 확인" },
  { file: "src/lib/staff-documents/retention.ts", table: "memberships", fn: "cleanupExpiredIdDocuments", count: 1, verdict: "플랫폼", area: "나머지", reason: "보관 기한 지난 서류 정리 크론 — 모든 조직" },
  { file: "src/lib/task-create.ts", table: "task_participants", fn: "createTaskRecord", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 쓴다, 프로젝트는 getProjectDetail(세션 조직)로 확인" },
  { file: "src/lib/task-create.ts", table: "task_updates", fn: "createTaskRecord", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 기록을 남긴다" },
  { file: "src/lib/task-images.ts", table: "task_updates", fn: "collectProjectImageUrls", count: 1, verdict: "부모로 확인", area: "나머지", reason: "task id 는 바로 위 tasks 를 project_id + organization_id 로 거른 읽기에서 온다" },
  { file: "src/lib/tasks.ts", table: "project_participants", fn: "getProjectMembership", count: 1, verdict: "부모로 확인", area: "나머지", reason: "입력 projectIds 는 조직으로 걸러진 tasks 행에서 온다(hydrate 의 rows 는 모두 세션 조직 tasks 읽기 결과)" },
  { file: "src/lib/tasks.ts", table: "task_participants", fn: "hydrate", count: 1, verdict: "부모로 확인", area: "나머지", reason: "rows 는 호출하는 곳이 모두 tasks 를 세션 조직으로 거른 읽기 결과 — 그 task id 로만 읽는다" },
  { file: "src/lib/tasks.ts", table: "task_updates", fn: "getTaskCompletions", count: 1, verdict: "부모로 확인", area: "나머지", reason: "RLS 사용자 클라이언트 + 결과는 getTaskScope(조직 조인으로 거른 범위)의 taskIds 안의 것만 쓴다" },
  { file: "src/lib/tasks.ts", table: "task_updates", fn: "getTaskDetail", count: 1, verdict: "부모로 확인", area: "나머지", reason: "같은 함수가 tasks 를 세션 조직으로 거른 읽기로 작업을 찾은 뒤 그 id 로만 읽는다" },
  { file: "src/lib/user-management-access.ts", table: "memberships", fn: "actorCanOpenUserManagement", count: 1, verdict: "사람 단위", area: "나머지", reason: "내 소속 중 관리 가능한 곳이 있는지(user_id)" },
  { file: "src/lib/user-management-data.ts", table: "memberships", fn: "loadMemberPanel", count: 1, verdict: "사람 단위", area: "나머지", reason: "이 사람이 다른 조직에도 있는지 표시(일부러 다른 조직)" },
  { file: "src/lib/user-management-data.ts", table: "memberships", fn: "loadUserDirectory", count: 1, verdict: "플랫폼", area: "나머지", reason: "조직 없는 플랫폼 세션(organization.id = platform)만 전체 소속 목록, 그 밖은 세션 조직 .eq · 조건부 .eq(organization_id)" },
];

/**
 * 면제 주석(`// org-scope: <판정> — <이유>`)이 붙은 체인 — **고정 목록**(파일 · 표 · 함수별 수).
 * 주석은 천장을 우회하지 못한다: 가드 테스트가 이 목록과 실제 면제 수가 똑같은지 보고, 합은 `ORG_SCOPE_EXEMPTION_CEILING` 이하.
 * 4단계 결정으로 허용 목록이 원본이라 이 목록은 0 · 천장 0 그대로 — 면제 주석을 달면 가드 · ESLint 가 막는다.
 */
export type OrgScopeExemptionEntry = { file: string; table: string; fn: string | null; count: number; verdict: string };

export const ORG_SCOPE_EXEMPTIONS: readonly OrgScopeExemptionEntry[] = [];

export const ORG_SCOPE_EXEMPTION_CEILING = 0;

/**
 * 표 이름이 문자열이 아닌 `.from(x)`(저장소 · `Array.from` 제외) — 검사기가 표를 모르니 조건을 볼 수 없다. 파일별 수를 고정한다.
 * 대부분 표 이름을 인자로 받는 공용 도우미다 — 3단계에서 호출부 표 · 조건을 손으로 확인한다.
 */
export const ORG_SCOPE_DYNAMIC_FROM: Readonly<Record<string, number>> = {
  "src/actions/request-delete.ts": 2, // deleteRequestRow — 요청 표 이름을 받음
  "src/app/admin/attendance/actions.ts": 1, // planPastGapFill — 시급 · 고용형태 이력 표
  "src/lib/complaints.ts": 4, // 연결 대상 표(assertLinksInOrg · findBySubmission · insertOnce)
  "src/lib/guest-messages/task-link-server.ts": 2, // 할 일 연결 대상 표
  "src/lib/request-resend.ts": 1, // isOwnResentRequest
  "src/lib/room-links-write.ts": 4, // 링크 표(room_listing_links · building_listing_links) 쓰기 4곳
  "src/lib/task-linked-context.ts": 1, // 연결 대상 확인
};
