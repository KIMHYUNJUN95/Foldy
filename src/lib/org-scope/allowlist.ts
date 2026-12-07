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
 * 끝나는 조건(§3-6): 이 목록이 비고, 남는 길은 모두 `.from` 줄(또는 바로 윗줄)의
 * `// org-scope: <연결 단위|사람 단위|플랫폼|부모로 확인> — <이유>` 주석 + 아래 `ORG_SCOPE_EXEMPTIONS` 고정 목록으로 옮겨 간다.
 * 「부모로 확인」 주석은 어느 조직 조건 읽기로 부모 · id 를 확인했는지 이유에 적는다(8자 이상).
 *
 * 처음 목록은 2026-12-07 검사 결과를 규칙 + 손 판정으로 나눈 것이다 — 「고침」 줄의 이유는 짧은 출발점일 뿐.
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
export const ORG_SCOPE_ALLOWLIST_CEILING = 310;

export const ORG_SCOPE_ALLOWLIST: readonly OrgScopeAllowlistEntry[] = [
  { file: "src/actions/board-moderation.ts", table: "board_comments", fn: "loadTarget", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/actions/board-moderation.ts", table: "board_posts", fn: "loadTarget", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/actions/board-moderation.ts", table: "board_reports", fn: "withdrawBoardReport", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/actions/checkin/settings.ts", table: "property_settings", fn: "saveCheckinPropertySettings", count: 1, verdict: "고침(확인 필요)", area: "나머지", reason: "insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/actions/payroll-settings.ts", table: "org_payroll_settings", fn: "saveOrgPayrollSettings", count: 1, verdict: "고침(확인 필요)", area: "근태/급여", reason: "upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/actions/payroll-settings.ts", table: "payroll_member_settings", fn: "saveMemberPayrollSetting", count: 1, verdict: "고침(확인 필요)", area: "근태/급여", reason: "upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/actions/slack-integration.ts", table: "organization_slack_targets", fn: "setSlackTargetChannel", count: 1, verdict: "고침(확인 필요)", area: "나머지", reason: "upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/actions/task-report.ts", table: "task_updates", fn: "generateDailyReport", count: 2, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/actions/users.ts", table: "annual_leave_requests", fn: "deleteMember", count: 1, verdict: "고침", area: "근태/급여", reason: "다른 조직 이력까지 세어 「이력 있음」 — 다른 회사 존재가 드러남. 3단계에서 고침: 이 조직 이력만 세고 계정 삭제는 따로 판단" },
  { file: "src/actions/users.ts", table: "attendance_sessions", fn: "deleteMember", count: 1, verdict: "고침", area: "근태/급여", reason: "다른 조직 이력까지 세어 「이력 있음」 — 다른 회사 존재가 드러남. 3단계에서 고침: 이 조직 이력만 세고 계정 삭제는 따로 판단" },
  { file: "src/actions/users.ts", table: "cleaning_sessions", fn: "deleteMember", count: 1, verdict: "고침", area: "청소", reason: "다른 조직 이력까지 세어 「이력 있음」 — 다른 회사 존재가 드러남. 3단계에서 고침: 이 조직 이력만 세고 계정 삭제는 따로 판단" },
  { file: "src/actions/users.ts", table: "memberships", fn: "countOtherOrgMemberships", count: 1, verdict: "사람 단위", area: "나머지", reason: "다른 조직 소속 수를 일부러 센다(계정 차단 · 삭제 판단)" },
  { file: "src/actions/users.ts", table: "memberships", fn: "getCurrentRole", count: 1, verdict: "고침(확인 필요)", area: "나머지", reason: "역할을 아무 조직 소속에서 1개 집음 — 세션 조직으로" },
  { file: "src/actions/users.ts", table: "memberships", fn: "getMembership", count: 1, verdict: "고침(확인 필요)", area: "나머지", reason: "소속 id 로 읽고 뒤에서 조직 확인 — 조건으로 옮김" },
  { file: "src/app/account/actions.ts", table: "memberships", fn: "deleteAccount", count: 1, verdict: "사람 단위", area: "나머지", reason: "내 계정 삭제 — 내 모든 조직 소속" },
  { file: "src/app/account/actions.ts", table: "memberships", fn: "isLastActiveOwnerSomewhere", count: 1, verdict: "사람 단위", area: "나머지", reason: "내 계정 삭제 — 내 모든 조직 소속" },
  { file: "src/app/account/id-card/actions.ts", table: "staff_id_documents", fn: "reviewIdDocument", count: 1, verdict: "고침", area: "근태/급여", reason: "입력 id 로 읽고 코드에서 row.organization_id 비교 — 쿼리 조건으로 옮김" },
  { file: "src/app/admin/announcements/actions.ts", table: "announcements", fn: "announcementExists", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/announcements/actions.ts", table: "announcements", fn: "deleteAnnouncement", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/announcements/actions.ts", table: "announcements", fn: "deleteAnnouncementConsole", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/announcements/actions.ts", table: "announcements", fn: "getAnnouncement", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/announcements/actions.ts", table: "announcements", fn: "saveAnnouncementConsole", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/announcements/actions.ts", table: "announcements", fn: "setAnnouncementStatusConsole", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/announcements/actions.ts", table: "announcements", fn: "updateAnnouncementStatus", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/announcements/orphan-cleanup-actions.ts", table: "announcements", fn: "getReferencedPaths", count: 1, verdict: "고침(확인 필요)", area: "나머지", reason: "고아 이미지 정리 — 참조 경로를 모든 조직에서 모음(의도 확인)" },
  { file: "src/app/admin/attendance/actions.ts", table: "attendance_sites", fn: "buildUserPayrollExportData", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/attendance/actions.ts", table: "employment_type_history", fn: "setEmploymentType", count: 4, verdict: "부모로 확인", area: "근태/급여", reason: "id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘" },
  { file: "src/app/admin/attendance/actions.ts", table: "hourly_rate_history", fn: "setHourlyRate", count: 4, verdict: "부모로 확인", area: "근태/급여", reason: "id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘" },
  { file: "src/app/admin/attendance/actions.ts", table: "transport_reimbursement_reports", fn: "setTransportReportReview", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/cleaning-assign/actions.ts", table: "cleaning_room_holds", fn: "holdRoomBody", count: 2, verdict: "고침", area: "청소", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/cleaning-assign/actions.ts", table: "cleaning_staff_profiles", fn: "answerTraineeCheckBody", count: 1, verdict: "고침(확인 필요)", area: "청소", reason: "upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/app/admin/cleaning-assign/actions.ts", table: "cleaning_staff_profiles", fn: "saveStaffProfileBody", count: 1, verdict: "고침(확인 필요)", area: "청소", reason: "upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/app/admin/linen-return/actions.ts", table: "linen_return_record_items", fn: "deleteAdminLinenRecord", count: 1, verdict: "부모로 확인", area: "청소", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/linen-return/actions.ts", table: "linen_return_record_items", fn: "updateAdminLinenRecord", count: 1, verdict: "부모로 확인", area: "청소", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/settings/organization/page.tsx", table: "memberships", fn: "AdminOrganizationSettingsPage", count: 1, verdict: "플랫폼", area: "나머지", reason: "개발자용 전체 조직 목록 · 조직별 인원" },
  { file: "src/app/admin/tasks/actions.ts", table: "project_participants", fn: "createConsoleProject", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "project_participants", fn: "inviteConsoleProjectMembers", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "project_participants", fn: "removeConsoleProjectMember", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "project_sections", fn: "addConsoleProjectSection", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "project_sections", fn: "deleteConsoleProjectSection", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "project_sections", fn: "renameConsoleProjectSection", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "projects", fn: "createConsoleProject", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/tasks/actions.ts", table: "projects", fn: "inviteConsoleProjectMembers", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/tasks/actions.ts", table: "projects", fn: "removeConsoleProjectMember", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_participants", fn: "bulkDeleteConsoleTasks", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_participants", fn: "createConsoleTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_participants", fn: "leaveConsoleTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_participants", fn: "rollbackAddedParticipants", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_participants", fn: "shareConsoleTask", count: 2, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "addConsoleNote", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "completeInternal", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "createConsoleTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "reopenInternal", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "setConsoleTaskStatus", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "shareConsoleTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "task_updates", fn: "updateConsoleTaskCore", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/admin/tasks/actions.ts", table: "tasks", fn: "createConsoleTask", count: 2, verdict: "고침", area: "나머지", reason: "1개: 서비스 롤 — 조직 조건 추가(id 로만 찾음) · 1개: insert 값이 리터럴이 아님 — organization_id 확인 불가" },
  { file: "src/app/admin/tasks/actions.ts", table: "tasks", fn: "deleteConsoleProjectSection", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/admin/users/invites/page.tsx", table: "invite_codes", fn: "AdminUsersInvitesPage", count: 1, verdict: "고침(확인 필요)", area: "나머지", reason: ".in(organization_id) — 여러 조직을 열 수 있음" },
  { file: "src/app/api/beds24/tick/route.ts", table: "beds24_deferred_refreshes", fn: "handle", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 틱 — 계정 단위 대기열" },
  { file: "src/app/api/ops/calendar/reads.ts", table: "beds24_price_jobs", fn: "readPriceJobStatus", count: 1, verdict: "고침", area: "캘린더", reason: "읽은 뒤 코드에서 조직 비교 — 쿼리 조건으로 옮김" },
  { file: "src/app/api/tasks/report-tick/route.ts", table: "task_report_schedules", fn: "finish", count: 1, verdict: "플랫폼", area: "나머지", reason: "업무일지 보내기 크론 — 행 id 로 마무리" },
  { file: "src/app/mobile/attendance/actions.ts", table: "attendance_breaks", fn: "endBreak", count: 2, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/attendance/actions.ts", table: "attendance_breaks", fn: "startBreak", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/attendance/actions.ts", table: "attendance_breaks", fn: "submitAttendanceScan", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/attendance/actions.ts", table: "attendance_correction_requests", fn: "createAttendanceCorrectionRequest", count: 1, verdict: "고침(확인 필요)", area: "근태/급여", reason: "insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/app/mobile/attendance/actions.ts", table: "attendance_qr_tokens", fn: "submitAttendanceScan", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/attendance/actions.ts", table: "attendance_sessions", fn: "submitAttendanceScan", count: 2, verdict: "부모로 확인", area: "근태/급여", reason: "근무 id 는 위에서 organization_id 조건으로 읽은 열린 근무(openSession)에서 옴" },
  { file: "src/app/mobile/attendance/transport/actions.ts", table: "transport_reimbursement_item_images", fn: "deleteTransportItemImageAction", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/attendance/transport/actions.ts", table: "transport_reimbursement_items", fn: "loadOwnItem", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/board/[id]/actions.ts", table: "board_comments", fn: "deleteBoardComment", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/board/[id]/actions.ts", table: "board_comments", fn: "restoreBoardComment", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/board/[id]/actions.ts", table: "board_post_reads", fn: "markBoardPostRead", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/board/[id]/actions.ts", table: "board_posts", fn: "getBoardAttachmentDownloadUrl", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/board/[id]/actions.ts", table: "board_posts", fn: "loadPostMeta", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/board/[id]/actions.ts", table: "board_posts", fn: "updateBoardPost", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/board/[id]/actions.ts", table: "board_reactions", fn: "toggleBoardReaction", count: 3, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/suggestions/actions.ts", table: "staff_suggestion_comments", fn: "deleteStaffSuggestionComment", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/suggestions/actions.ts", table: "staff_suggestion_comments", fn: "updateStaffSuggestionComment", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "project_sections", fn: "restoreTaskToProject", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_participants", fn: "removeTaskParticipant", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_participants", fn: "shareTaskWithUsers", count: 2, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_updates", fn: "addTaskUpdate", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_updates", fn: "completeTask", count: 2, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_updates", fn: "reopenTask", count: 2, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_updates", fn: "setTaskProgress", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_updates", fn: "shareTaskWithUsers", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "task_updates", fn: "updateTaskCore", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "tasks", fn: "removeTaskParticipant", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/tasks/[id]/actions.ts", table: "tasks", fn: "shareTaskWithUsers", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/tasks/new/actions.ts", table: "task_participants", fn: "quickCreateTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/new/actions.ts", table: "task_participants", fn: "quickCreateTodayTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/new/actions.ts", table: "task_participants", fn: "quickCreateTomorrowTask", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/new/actions.ts", table: "tasks", fn: "quickCreateTask", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/tasks/new/actions.ts", table: "tasks", fn: "quickCreateTodayTask", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/tasks/new/actions.ts", table: "tasks", fn: "quickCreateTomorrowTask", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_participants", fn: "createProject", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_participants", fn: "inviteProjectMembers", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_participants", fn: "leaveProject", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_participants", fn: "removeProjectMember", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_sections", fn: "addProjectSection", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_sections", fn: "deleteProjectSection", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_sections", fn: "renameProjectSection", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "project_sections", fn: "reorderProjectSections", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "projects", fn: "createProject", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "projects", fn: "inviteProjectMembers", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "projects", fn: "leaveProject", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "projects", fn: "removeProjectMember", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/tasks/projects/actions.ts", table: "tasks", fn: "deleteProjectSection", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/app/mobile/users/invites/page.tsx", table: "invite_codes", fn: "MobileInvitesPage", count: 1, verdict: "고침(확인 필요)", area: "나머지", reason: ".in(organization_id) — 여러 조직을 열 수 있음" },
  { file: "src/lib/admin-announcements.ts", table: "announcement_popup_dismissals", fn: "getAdminAnnouncements", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/admin-announcements.ts", table: "announcement_reads", fn: "getAdminAnnouncements", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/admin-announcements.ts", table: "announcements", fn: "getAdminAnnouncements", count: 1, verdict: "고침(확인 필요)", area: "나머지", reason: ".in(organization_id) — 여러 조직을 열 수 있음" },
  { file: "src/lib/admin-announcements.ts", table: "memberships", fn: "getAdminAnnouncements", count: 2, verdict: "고침(확인 필요)", area: "나머지", reason: "1개: 내 소속 조직 목록(user_id) · 1개: .in(organization_id) — 여러 조직을 열 수 있음" },
  { file: "src/lib/admin-attendance.ts", table: "attendance_breaks", fn: "loadPayrollMonthLinks", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/admin-linen-returns.ts", table: "linen_items", fn: "getAdminLinenReturns", count: 1, verdict: "고침", area: "청소", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/admin-linen-returns.ts", table: "linen_return_record_items", fn: "getAdminLinenReturns", count: 1, verdict: "부모로 확인", area: "청소", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/admin-lost-found.ts", table: "reservations", fn: "collectReservations", count: 1, verdict: "고침", area: "예약", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/admin-maintenance.ts", table: "cleaning_sessions", fn: "loadSessions", count: 1, verdict: "고침", area: "청소", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/admin-maintenance.ts", table: "reservations", fn: "loadReservations", count: 1, verdict: "고침", area: "예약", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/announcements.ts", table: "announcement_comments", fn: "getAnnouncementCommentCounts", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/announcements.ts", table: "announcement_popup_dismissals", fn: "getPopupDismissals", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/announcements.ts", table: "announcement_reads", fn: "getAnnouncementReadAt", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/announcements.ts", table: "announcement_reads", fn: "getAnnouncementReadSummary", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/announcements.ts", table: "announcement_reads", fn: "getReadAnnouncementIds", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/annual-leave-requests-server.ts", table: "annual_leave_requests", fn: "createLeaveRequest", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/attendance-history.ts", table: "attendance_breaks", fn: "loadBreaks", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/attendance-pay.ts", table: "attendance_breaks", fn: "loadClosedBreakSeconds", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/attendance-review.ts", table: "attendance_breaks", fn: "loadBreakTotals", count: 1, verdict: "부모로 확인", area: "근태/급여", reason: "session_id 는 organization_id 조건으로 읽은 근무에서 옴" },
  { file: "src/lib/attendance-roster.ts", table: "attendance_breaks", fn: "getAttendanceRoster", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/attendance-roster.ts", table: "attendance_sites", fn: "getAttendanceRoster", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/attendance-sessions.ts", table: "attendance_breaks", fn: "getCurrentOpenSession", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/attendance-sites.ts", table: "attendance_qr_tokens", fn: "getSiteNameByActiveQrToken", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/attendance-trusted-device.ts", table: "attendance_trusted_devices", fn: "forgetTrustedDevice", count: 1, verdict: "고침(확인 필요)", area: "근태/급여", reason: "기기 토큰 해시로 찾음(전역 유일) — 세션 조직과 같은지 조건 추가" },
  { file: "src/lib/attendance-trusted-device.ts", table: "attendance_trusted_devices", fn: "rememberTrustedDevice", count: 3, verdict: "고침", area: "근태/급여", reason: "토큰 해시로만 찾아 다른 조직의 기기 신뢰까지 끊을 수 있음(revoke) — 3단계에서 고침: organization_id 조건 추가" },
  { file: "src/lib/attendance-trusted-device.ts", table: "attendance_trusted_devices", fn: "resolveTrustedDevice", count: 1, verdict: "고침(확인 필요)", area: "근태/급여", reason: "기기 토큰 해시로 찾음(전역 유일) — 세션 조직과 같은지 조건 추가" },
  { file: "src/lib/auth-invite.ts", table: "invite_codes", fn: "validateInviteCode", count: 1, verdict: "플랫폼", area: "나머지", reason: "초대 코드로 조직을 찾는 입구 — 코드가 조직을 정함" },
  { file: "src/lib/automation/health.ts", table: "beds24_webhook_events", fn: "collectHealthAlerts", count: 3, verdict: "연결 단위", area: "나머지", reason: "Beds24 수신 기록은 조직 없이 쌓임 — 0-C 연결 단위로" },
  { file: "src/lib/automation/runner.ts", table: "automation_jobs", fn: "runAutomationTick", count: 1, verdict: "플랫폼", area: "나머지", reason: "자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보)" },
  { file: "src/lib/automation/runner.ts", table: "automation_runs", fn: "deliver", count: 2, verdict: "고침(확인 필요)", area: "나머지", reason: "1개: 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) · 1개: insert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가" },
  { file: "src/lib/automation/runner.ts", table: "automation_runs", fn: "releaseStuckClaims", count: 2, verdict: "플랫폼", area: "나머지", reason: "자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보)" },
  { file: "src/lib/automation/runner.ts", table: "automation_runs", fn: "retryFailedEventDeliveries", count: 1, verdict: "플랫폼", area: "나머지", reason: "자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보)" },
  { file: "src/lib/automation/runner.ts", table: "automation_runs", fn: "sendOpsFallback", count: 1, verdict: "플랫폼", area: "나머지", reason: "자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보)" },
  { file: "src/lib/beds24/block-log.ts", table: "beds24_block_logs", fn: "recordBlockLog", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/block-write.ts", table: "room_block_snapshots", fn: "clearRoomBlock", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/block-write.ts", table: "room_blocks", fn: "clearRoomBlock", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/credit-ledger.ts", table: "beds24_credit_usage", fn: "insert", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/credit-usage-read.ts", table: "beds24_credit_usage", fn: "readCallPage", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/integration-store.ts", table: "organization_integrations", fn: "isAccountActiveInOtherOrg", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/price-job-targets.ts", table: "beds24_price_jobs", fn: "queuedPriceJobOrganizations", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/price-job-worker.ts", table: "beds24_price_jobs", fn: "absorbSiblingJobs", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/price-job-worker.ts", table: "beds24_price_jobs", fn: "claimNextJob", count: 2, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/price-job-worker.ts", table: "beds24_price_jobs", fn: "runNextPriceJobInScope", count: 5, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/price-job-worker.ts", table: "price_change_logs", fn: "writeChangeLogs", count: 1, verdict: "고침(확인 필요)", area: "캘린더", reason: "insert 값이 리터럴이 아님 — organization_id 확인 불가" },
  { file: "src/lib/beds24/price-job-worker.ts", table: "room_daily_rates", fn: "patchLocalRates", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/price-job-worker.ts", table: "room_daily_rates", fn: "refreshLinkedLocalRates", count: 1, verdict: "고침(확인 필요)", area: "캘린더", reason: "upsert 값이 리터럴이 아님 — organization_id 확인 불가" },
  { file: "src/lib/beds24/price-webhook.ts", table: "beds24_deferred_refreshes", fn: "clearDeferredRefresh", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/price-webhook.ts", table: "beds24_deferred_refreshes", fn: "recordDeferredRefresh", count: 1, verdict: "고침(확인 필요)", area: "캘린더", reason: "upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/lib/beds24/process-webhook-booking.ts", table: "properties", fn: "processBeds24WebhookBooking", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/process-webhook-booking.ts", table: "reservations", fn: "deleteStaleRowsForSameBooking", count: 2, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/process-webhook-booking.ts", table: "reservations", fn: "upsertReservationByBookingIdentity", count: 2, verdict: "고침(확인 필요)", area: "예약", reason: "1개: Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 1개: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/lib/beds24/property-rates-state.ts", table: "beds24_deferred_refreshes", fn: "readMissedContext", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/property-rates-state.ts", table: "beds24_property_rates_state", fn: "listNetCandidates", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/property-rates-state.ts", table: "beds24_property_rates_state", fn: "readMissedContext", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/property-rates-state.ts", table: "beds24_property_rates_state", fn: "upsertState", count: 1, verdict: "연결 단위", area: "캘린더", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/property-rates-state.ts", table: "properties", fn: "listNetCandidates", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservation-lookup.ts", table: "reservations", fn: "cancelReservationRowsByOriginalBookingId", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservation-lookup.ts", table: "reservations", fn: "cleanupActiveRowsForCancelledBooking", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservation-lookup.ts", table: "reservations", fn: "finalizeCancelledBookingConsistency", count: 3, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "beds24_integration_sync_state", fn: "writeBeds24ModifiedCursor", count: 1, verdict: "고침(확인 필요)", area: "예약", reason: "upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "external_reviews", fn: "recoverReservationsRoomLabels", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "reservations", fn: "backfillBeds24Reservations", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "reservations", fn: "recoverReservationRoomLabelById", count: 2, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "reservations", fn: "recoverReservationsRoomLabels", count: 3, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reservations-backfill.ts", table: "rooms", fn: "backfillBeds24Reservations", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/review-room-relink.ts", table: "external_reviews", fn: "relinkReviewRooms", count: 1, verdict: "연결 단위", area: "메시지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/reviews-sync.ts", table: "external_reviews", fn: "syncOrganizationReviewsInScope", count: 2, verdict: "고침(확인 필요)", area: "메시지", reason: "1개: Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 1개: upsert 값이 리터럴이 아님 — organization_id 확인 불가" },
  { file: "src/lib/beds24/room-sync.ts", table: "properties", fn: "upsertPropertyByExternalId", count: 2, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/room-sync.ts", table: "rooms", fn: "syncBeds24PropertyRoomSnapshotForOrganization", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/room-sync.ts", table: "rooms", fn: "upsertRoom", count: 3, verdict: "고침(확인 필요)", area: "예약", reason: "1개: Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 2개: upsert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 · insert 값이 리터럴이 아님 — organization_id 확인 불가" },
  { file: "src/lib/beds24/sync-targets-server.ts", table: "organization_settings", fn: "readFallbackByOrganization", count: 1, verdict: "고침(확인 필요)", area: "예약", reason: ".in(organization_id) — 여러 조직을 열 수 있음" },
  { file: "src/lib/beds24/unverified-recheck.ts", table: "properties", fn: "loadMarkedBookings", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/webhook-events.ts", table: "beds24_webhook_events", fn: "recordBeds24WebhookRejection", count: 1, verdict: "고침(확인 필요)", area: "예약", reason: "insert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가" },
  { file: "src/lib/beds24/webhook-integration-auth.ts", table: "organization_integrations", fn: "loadIntegration", count: 1, verdict: "연결 단위", area: "나머지", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/webhook-organization.ts", table: "properties", fn: "readMappedOrganizationIds", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/webhook-organization.ts", table: "rooms", fn: "readMappedOrganizationIds", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/beds24/webhook-organization.ts", table: "rooms", fn: "readRoomOrganizationIds", count: 1, verdict: "연결 단위", area: "예약", reason: "Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직" },
  { file: "src/lib/board-moderation.ts", table: "board_comments", fn: "listMyBoardReports", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/board-moderation.ts", table: "board_comments", fn: "listPendingBoardReports", count: 2, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/board-moderation.ts", table: "board_posts", fn: "listMyBoardReports", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/board-moderation.ts", table: "board_posts", fn: "listPendingBoardReports", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/board-moderation.ts", table: "board_reactions", fn: "listPendingBoardReports", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/board-queries.ts", table: "board_comments", fn: "getBoardPost", count: 1, verdict: "고침", area: "나머지", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/board-queries.ts", table: "board_comments", fn: "hydratePosts", count: 1, verdict: "고침(확인 필요)", area: "나머지", reason: "클라이언트 · 조직 출처를 정적으로 못 따라감" },
  { file: "src/lib/board-queries.ts", table: "board_post_reads", fn: "ensureBoardPostRead", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/board-queries.ts", table: "board_post_reads", fn: "hasReadBoardPost", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/board-queries.ts", table: "board_post_reads", fn: "hydratePosts", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/board-queries.ts", table: "board_posts", fn: "getBoardPost", count: 1, verdict: "고침", area: "나머지", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/board-queries.ts", table: "board_reactions", fn: "getBoardPost", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/board-queries.ts", table: "board_reactions", fn: "hydratePosts", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/cleaning-session-ops.ts", table: "cleaning_sessions", fn: "completeSessionCore", count: 1, verdict: "고침", area: "청소", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/external-reviews.ts", table: "external_reviews", fn: "convertReviewToComplaint", count: 1, verdict: "고침(확인 필요)", area: "메시지", reason: "클라이언트 · 조직 출처를 정적으로 못 따라감" },
  { file: "src/lib/guest-messages/ai-assist-server.ts", table: "guest_reply_assist_events", fn: "insertEvent", count: 1, verdict: "고침(확인 필요)", area: "메시지", reason: "클라이언트 · 조직 출처를 정적으로 못 따라감" },
  { file: "src/lib/guest-messages/auto-rules-server.ts", table: "auto_message_rules", fn: "createAutoRule", count: 1, verdict: "고침(확인 필요)", area: "메시지", reason: "insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/lib/guest-messages/auto-scheduler.ts", table: "auto_message_rules", fn: "loadOrgsWithEnabledRules", count: 1, verdict: "플랫폼", area: "메시지", reason: "자동 안내 켠 조직 목록 — 크론 입구" },
  { file: "src/lib/guest-messages/auto-scheduler.ts", table: "auto_message_runs", fn: "runAutoMessagePlanner", count: 1, verdict: "고침(확인 필요)", area: "메시지", reason: "조직별 계획 줄 upsert — 줄에 조직이 담기는지 확인" },
  { file: "src/lib/guest-messages/auto-scheduler.ts", table: "reservations", fn: "planAutoMessagesAfterWebhook", count: 3, verdict: "연결 단위", area: "예약", reason: "웹훅 예약 id → 조직 찾기 — 0-C 연결 단위" },
  { file: "src/lib/guest-messages/backfill.ts", table: "guest_conversations", fn: "ingestPage", count: 1, verdict: "연결 단위", area: "메시지", reason: "Beds24 예약 번호 → 대화 주인 조직 찾기 — 0-C 연결 단위" },
  { file: "src/lib/guest-messages/reconcile.ts", table: "guest_conversations", fn: "reconcileGuestMessages", count: 1, verdict: "연결 단위", area: "메시지", reason: "Beds24 예약 번호 → 대화 주인 조직 찾기 — 0-C 연결 단위" },
  { file: "src/lib/guest-messages/store.ts", table: "guest_conversations", fn: "ensureConversation", count: 1, verdict: "고침(확인 필요)", area: "메시지", reason: "insert 값이 리터럴이 아님 — organization_id 확인 불가" },
  { file: "src/lib/guest-messages/store.ts", table: "guest_message_channel_state", fn: "recordChannelState", count: 1, verdict: "고침(확인 필요)", area: "메시지", reason: "upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/lib/guest-messages/store.ts", table: "guest_messages", fn: "mergeEcho", count: 1, verdict: "고침(확인 필요)", area: "메시지", reason: "클라이언트 · 조직 출처를 정적으로 못 따라감" },
  { file: "src/lib/guest-messages/task-link-server.ts", table: "task_participants", fn: "participantTaskIds", count: 1, verdict: "부모로 확인", area: "메시지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/identity-rows.ts", table: "membership_permission_overrides", fn: null, count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/identity-rows.ts", table: "memberships", fn: null, count: 1, verdict: "사람 단위", area: "나머지", reason: "세션 만들기 — 내 소속 전부에서 조직을 고른다" },
  { file: "src/lib/invite-codes-server.ts", table: "memberships", fn: "listManageableOrganizations", count: 1, verdict: "사람 단위", area: "나머지", reason: "내가 관리할 수 있는 조직 목록(user_id)" },
  { file: "src/lib/linen-returns.ts", table: "linen_items", fn: "hydrateRecords", count: 1, verdict: "고침", area: "청소", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/linen-returns.ts", table: "linen_return_record_items", fn: "hydrateRecords", count: 1, verdict: "부모로 확인", area: "청소", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/lost-found-purge.ts", table: "lost_items", fn: "purgeDisposedLostItems", count: 1, verdict: "플랫폼", area: "나머지", reason: "폐기 분실물 정리 크론 — 모든 조직(행의 organization_id 로 경로 확인)" },
  { file: "src/lib/notifications/create.ts", table: "bug_reports", fn: "notifyBugReportStatusChanged", count: 1, verdict: "고침(확인 필요)", area: "나머지", reason: "organizationId 안 넘어오면 보고 id 로 조직을 찾음 — 호출부가 넘기게" },
  { file: "src/lib/notifications/task-reminders.ts", table: "task_occurrence_state", fn: "runTaskReminders", count: 1, verdict: "플랫폼", area: "나머지", reason: "할 일 알림 크론 — 모든 조직 task id 묶음" },
  { file: "src/lib/notifications/task-reminders.ts", table: "task_participants", fn: "runTaskReminders", count: 1, verdict: "플랫폼", area: "나머지", reason: "할 일 알림 크론 — 모든 조직 task id 묶음" },
  { file: "src/lib/ops-stats.ts", table: "ops_room_month_stats", fn: "buildOpsStatsMonths", count: 1, verdict: "고침(확인 필요)", area: "캘린더", reason: "upsert 값이 리터럴이 아님 — organization_id 확인 불가" },
  { file: "src/lib/ops-stats.ts", table: "ops_stats_months", fn: "processDirtyOpsStats", count: 1, verdict: "플랫폼", area: "캘린더", reason: "1분 틱 — dirty 달을 조직 구분 없이 처리(행의 organization_id 사용)" },
  { file: "src/lib/organization-switch-server.ts", table: "invite_codes", fn: "isBlockedCrossOrgJoin", count: 1, verdict: "플랫폼", area: "나머지", reason: "초대 코드로 대상 조직을 찾는 입구 — 코드가 조직을 정함(0-F 끝나면 지움)" },
  { file: "src/lib/organization-switch-server.ts", table: "memberships", fn: "hasActiveMembership", count: 1, verdict: "사람 단위", area: "나머지", reason: "초대 가입 전 active 소속이 있는지(user_id)" },
  { file: "src/lib/organization-switch-server.ts", table: "memberships", fn: "isBlockedCrossOrgJoin", count: 1, verdict: "사람 단위", area: "나머지", reason: "초대 가입 전 내 active 소속 전부(user_id) — 다른 회사 가입 막기(0-F 끝나면 지움)" },
  { file: "src/lib/projects.ts", table: "project_participants", fn: "getProjectDetail", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/projects.ts", table: "project_participants", fn: "getVisibleProjects", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/projects.ts", table: "project_sections", fn: "getProjectDetail", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/projects.ts", table: "tasks", fn: "getVisibleProjects", count: 1, verdict: "고침", area: "나머지", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/recruit/ingest.ts", table: "job_applications", fn: "ingestJobApplication", count: 1, verdict: "고침(확인 필요)", area: "나머지", reason: "insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/lib/recruit/ingest.ts", table: "organization_settings", fn: "resolveRecruitTargetResult", count: 1, verdict: "연결 단위", area: "나머지", reason: "채용 연동 대상 조직 찾기(설정 하나) — 연결 단위" },
  { file: "src/lib/review-translate.ts", table: "external_reviews", fn: "currentSourceHashes", count: 1, verdict: "고침", area: "메시지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/review-translate.ts", table: "external_reviews", fn: "translateReviewPart", count: 1, verdict: "고침", area: "메시지", reason: "읽은 뒤 코드에서 조직 비교 — 쿼리 조건으로 옮김" },
  { file: "src/lib/review-translate.ts", table: "review_translations", fn: "getStoredTranslationsForReviews", count: 1, verdict: "고침", area: "메시지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/review-translate.ts", table: "review_translations", fn: "translateReviewPart", count: 2, verdict: "고침", area: "메시지", reason: "1개: 서비스 롤 — 조직 조건 추가(id 로만 찾음) · 1개: upsert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가" },
  { file: "src/lib/slack/integration.ts", table: "organization_integrations", fn: "completeSlackInstall", count: 1, verdict: "고침(확인 필요)", area: "나머지", reason: "insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)" },
  { file: "src/lib/slack/integration.ts", table: "organization_integrations", fn: "teamUsedByOtherOrganization", count: 1, verdict: "플랫폼", area: "나머지", reason: "같은 Slack 팀을 다른 조직이 쓰는지 일부러 전체 확인" },
  { file: "src/lib/staff-documents/insert-retry.ts", table: "staff_id_documents", fn: "alreadySavedCurrent", count: 1, verdict: "고침", area: "근태/급여", reason: "읽은 뒤 코드에서 조직 비교 — 쿼리 조건으로 옮김" },
  { file: "src/lib/staff-documents/retention.ts", table: "memberships", fn: "cleanupExpiredIdDocuments", count: 1, verdict: "플랫폼", area: "나머지", reason: "보관 기한 지난 서류 정리 크론 — 모든 조직" },
  { file: "src/lib/suggestions-queries.ts", table: "staff_suggestion_comments", fn: "getSuggestionListData", count: 1, verdict: "고침", area: "나머지", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/suggestions-queries.ts", table: "staff_suggestion_references", fn: "getSuggestionListData", count: 1, verdict: "고침", area: "나머지", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/task-create.ts", table: "task_participants", fn: "createTaskRecord", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/task-create.ts", table: "task_updates", fn: "createTaskRecord", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/task-images.ts", table: "task_updates", fn: "collectProjectImageUrls", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/task-occurrences.ts", table: "task_occurrence_state", fn: "clearOccurrenceState", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/task-occurrences.ts", table: "task_occurrence_state", fn: "clearSkippedOccurrenceState", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/task-occurrences.ts", table: "task_occurrence_state", fn: "occurrenceStatesForTask", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/task-occurrences.ts", table: "task_occurrence_state", fn: "releaseAbsorbedOccurrences", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/task-occurrences.ts", table: "task_occurrence_state", fn: "resolvedOccurrenceDates", count: 1, verdict: "고침", area: "나머지", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/tasks.ts", table: "project_participants", fn: null, count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/tasks.ts", table: "project_participants", fn: "getProjectMembership", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/tasks.ts", table: "properties", fn: "hydrate", count: 1, verdict: "고침", area: "예약", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/tasks.ts", table: "reservations", fn: "hydrate", count: 1, verdict: "고침", area: "예약", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/tasks.ts", table: "rooms", fn: "hydrate", count: 1, verdict: "고침", area: "예약", reason: "사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가" },
  { file: "src/lib/tasks.ts", table: "task_participants", fn: null, count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/tasks.ts", table: "task_participants", fn: "hydrate", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/tasks.ts", table: "task_updates", fn: "getTaskCompletions", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/tasks.ts", table: "task_updates", fn: "getTaskDetail", count: 1, verdict: "부모로 확인", area: "나머지", reason: "자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지" },
  { file: "src/lib/transport-reimbursement.ts", table: "transport_reimbursement_item_images", fn: "getTransportItems", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/transport-reimbursement.ts", table: "transport_reimbursement_items", fn: "getTransportItems", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/transport-reimbursement.ts", table: "transport_reimbursement_items", fn: "syncReportTotalAmount", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/transport-reimbursement.ts", table: "transport_reimbursement_reports", fn: "syncReportTotalAmount", count: 1, verdict: "고침", area: "근태/급여", reason: "서비스 롤 — 조직 조건 추가(id 로만 찾음)" },
  { file: "src/lib/user-management-access.ts", table: "memberships", fn: "actorCanOpenUserManagement", count: 1, verdict: "사람 단위", area: "나머지", reason: "내 소속 중 관리 가능한 곳이 있는지(user_id)" },
  { file: "src/lib/user-management-data.ts", table: "memberships", fn: "loadMemberPanel", count: 1, verdict: "사람 단위", area: "나머지", reason: "이 사람이 다른 조직에도 있는지 표시(일부러 다른 조직)" },
];

/**
 * 면제 주석(`// org-scope: <판정> — <이유>`)이 붙은 체인 — **고정 목록**(파일 · 표 · 함수별 수).
 * 주석은 천장을 우회하지 못한다: 가드 테스트가 이 목록과 실제 면제 수가 똑같은지 보고, 합은 `ORG_SCOPE_EXEMPTION_CEILING` 이하.
 * 면제를 새로 다는 일은 리뷰에서 이 목록 · 천장 변경으로 드러난다(4단계에서 허용 목록 줄을 옮겨 올 때 천장을 함께 올린다).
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
  "src/lib/room-links-write.ts": 5, // 방 연결 표(rooms · room_link_rooms)
  "src/lib/task-linked-context.ts": 1, // 연결 대상 확인
};
