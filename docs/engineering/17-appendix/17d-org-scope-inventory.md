# 17d. 0-F 조직 조건 목록 (자동 생성)

> **생성 파일 — 손으로 고치지 않는다.** `npx tsx scripts/dev/org-scope-inventory.ts` 로 다시 만든다(마지막 2026-12-08).
> 본문: [`17-multi-tenant-foundation.md`](../17-multi-tenant-foundation.md) §3. 판정 원본: `src/lib/org-scope/allowlist.ts` ·
> 검사기: `src/lib/org-scope/analyze-org-scope.ts` · 가드 테스트: `src/lib/__tests__/org-scoped-queries.test.ts`.
> 줄 번호는 생성 시점 기준이다 — 허용 목록은 줄 번호 대신 **파일 · 표 · 둘러싼 함수**로 묶는다.

## 1. 요약

- 조직 소유 표 138개 · organization_id 없는 자식 표 7개(부모로 확인).
- `.from("<그 표>")` 체인 **1593개** — 조건 있음(확인됨) **1406** · 조건 없음 **187**(허용 목록 천장 187).
- 캐시 키 규칙(§2-5) 위반 0곳.
- 약한 조건(`.in/.or/.filter(≠eq)` · 키 뒤 펼침 · 리터럴 아닌 insert 값)으로 「조건 없음」에 센 체인 36개.
- 판정 주석 면제 0곳(고정 목록 0 · 천장 0) · 표 이름이 글자가 아닌 `.from(변수)` 15곳(고정 15).

| 판정 | 체인 수 |
| --- | --- |
| 확인됨 | 1406 |
| 고침 | 0 |
| 고침(확인 필요) | 0 |
| 부모로 확인 | 79 |
| 연결 단위 | 68 |
| 사람 단위 | 14 |
| 플랫폼 | 26 |

| 클라이언트 | 전체 | 조건 없음 |
| --- | --- | --- |
| service | 991 | 98 |
| unknown | 417 | 74 |
| user | 185 | 15 |

- 클라이언트 종류: `service`(RLS 없음 — 조직 조건이 유일한 방어선) · `user`(RLS 가 「내 소속 전부」를 엶) · `unknown`(인자로 받은 클라이언트 등).
  「(추정)」은 팩토리 호출을 직접 못 보고 변수 이름 · 파일이 가져온 팩토리로 정한 것.
- 「확인됨」이 찾은 조건: .eq(organization_id) 1223 · insert 105 · upsert 57 · guard() 2 · orgScoped() 19.

| 영역 | 청소 | 캘린더 | 예약 | 메시지 | 근태/급여 | 나머지 |
| --- | --- | --- | --- | --- | --- | --- |
| 고침 · 고침(확인 필요) | 0 | 0 | 0 | 0 | 0 | 0 |

### 검사기가 못 보는 것 (3단계에서 손으로 확인)

- `.eq("organization_id", x)` 가 있으면 x 가 어디서 왔는지 상관없이 「확인됨」 — x 가 몸통 · 주소에서 왔다면 여전히 위험(브랜드 타입 `OrganizationId` 로 옮기며 잡는다).
- 쿼리를 같은 파일의 도우미 함수에 넘겨 그 안에서 `.eq("organization_id", …)` 를 붙이는 모양은 따라간다 — 다른 파일 도우미는 「조건 없음」(「고침(확인 필요)」).
- `.from(변수)` 는 표를 몰라 검사하지 못한다 — 수를 고정해 늘면 가드 테스트가 깨진다(§9).
- 고정 목록은 수만 센다 — 한 줄을 고치고 같은 파일 · 표 · 함수에 새 줄을 더하면 수가 같아 통과한다(3단계 리뷰에서 diff 로 본다).
- 읽은 뒤 코드에서 organization_id 를 비교하는 모양도 「조건 없음」 — 동작은 안전할 수 있으나 3단계에서 쿼리 조건으로 옮긴다.
- `.rpc()` · 저장소(storage) · 실시간 구독은 대상이 아니다(RPC 안의 조건은 마이그레이션 쪽 점검).

## 2. 먼저 볼 줄 — 서비스 클라이언트 + 개인 정보 · 돈 표

| 파일:줄 | 표 | 동작 | 함수 | 이유 |
| --- | --- | --- | --- | --- |

## 3. 고침 — 영역별 (청소 → 캘린더 → 예약 → 메시지 → 근태/급여 → 나머지)

### 3-1. 청소 (0)

없음.

### 3-2. 캘린더 (0)

없음.

### 3-3. 예약 (0)

없음.

### 3-4. 메시지 (0)

없음.

### 3-5. 근태/급여 (0)

없음.

### 3-6. 나머지 (0)

없음.

## 4. 부모로 확인 — organization_id 없는 자식 표 (79)

자식 표: `board_post_reads` → `board_posts` · `board_reactions` → `board_posts` · `linen_return_record_items` → `linen_return_records` · `project_participants` → `projects` · `project_sections` → `projects` · `task_participants` → `tasks` · `task_updates` → `tasks`. 부모 행이 세션 조직인지 앞에서 확인하는지 3단계에서 본다.

| 파일:줄 | 표 | 클라이언트 | 동작 | 함수 | 이유 |
| --- | --- | --- | --- | --- | --- |
| `src/actions/task-report.ts:136` | task_updates | user | select | generateDailyReport | RLS 사용자 클라이언트 + 본인 created_by 행만, 일지에 나가는 제목은 tasks 를 세션 조직으로 거른 읽기에서만 나온다 |
| `src/actions/task-report.ts:149` | task_updates | user | select | generateDailyReport | RLS 사용자 클라이언트 + 본인 created_by 행만, 일지에 나가는 제목은 tasks 를 세션 조직으로 거른 읽기에서만 나온다 |
| `src/app/admin/attendance/actions.ts:2227` | hourly_rate_history | service | delete | setHourlyRate | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2231` | hourly_rate_history | service | delete | setHourlyRate | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2237` | hourly_rate_history | service | update | setHourlyRate | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2241` | hourly_rate_history | service | delete | setHourlyRate | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2385` | employment_type_history | service | delete | setEmploymentType | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2387` | employment_type_history | service | delete | setEmploymentType | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2393` | employment_type_history | service | update | setEmploymentType | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2397` | employment_type_history | service | delete | setEmploymentType | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/linen-return/actions.ts:183` | linen_return_record_items | user | select | updateAdminLinenRecord | guard() 가 linen_return_records 를 세션 조직으로 거른 읽기로 기록 id 를 확인한 뒤에만 품목 줄을 바꾼다 |
| `src/app/admin/linen-return/actions.ts:255` | linen_return_record_items | user | select | deleteAdminLinenRecord | guard() 가 linen_return_records 를 세션 조직으로 거른 읽기로 기록 id 를 확인한 뒤에만 품목 줄을 바꾼다 |
| `src/app/admin/tasks/actions.ts:362` | task_participants | service | insert | createConsoleTask | 같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 참여자 행을 넣는다, 공유 대상은 getShareableUsers(세션 조직) 안에서만 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/tasks/actions.ts:372` | task_updates | service | insert | createConsoleTask | 같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 기록을 남긴다 |
| `src/app/admin/tasks/actions.ts:474` | task_updates | service | insert | completeInternal | setConsoleTaskStatus 등에서 resolveTask → getTaskDetail(세션 조직 tasks 읽기)로 확인된 task 만 받아 기록한다 |
| `src/app/admin/tasks/actions.ts:536` | task_updates | service | insert | reopenInternal | setConsoleTaskStatus 등에서 resolveTask → getTaskDetail(세션 조직 tasks 읽기)로 확인된 task 만 받아 기록한다 |
| `src/app/admin/tasks/actions.ts:617` | task_updates | service | insert | setConsoleTaskStatus | resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 기록을 남긴다 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/tasks/actions.ts:860` | task_updates | service | insert | updateConsoleTaskCore | resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 기록을 남긴다 |
| `src/app/admin/tasks/actions.ts:1094` | task_participants | service(추정) | delete | rollbackAddedParticipants | shareConsoleTask 안에서만 불림 — task.id 는 resolveTask → getTaskDetail(세션 조직 tasks 읽기)로 확인된 작업 |
| `src/app/admin/tasks/actions.ts:1135` | task_participants | service | delete | shareConsoleTask | resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 참여자 행을 바꾼다 |
| `src/app/admin/tasks/actions.ts:1151` | task_participants | service | insert | shareConsoleTask | resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 참여자 행을 바꾼다 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/tasks/actions.ts:1155` | task_updates | service | insert | shareConsoleTask | resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 기록을 남긴다 |
| `src/app/admin/tasks/actions.ts:1253` | task_updates | service | insert | addConsoleNote | resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 기록을 남긴다 |
| `src/app/admin/tasks/actions.ts:1362` | task_participants | service | delete | leaveConsoleTask | resolveTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 참여자 행을 바꾼다 |
| `src/app/admin/tasks/actions.ts:1521` | task_participants | service | delete | bulkDeleteConsoleTasks | getTasksByIds(세션 조직 tasks 읽기)로 찾은 작업 id 만 참여자 행을 지운다 |
| `src/app/admin/tasks/actions.ts:1751` | project_participants | service | insert | createConsoleProject | 같은 함수가 방금 organization_id = 세션 조직으로 넣은 projects 행의 id 로만 참여자 행을 넣는다(실패면 그 프로젝트를 조직 조건으로 지움) · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/tasks/actions.ts:1853` | project_sections | service | insert | addConsoleProjectSection | resolveOwnedProject → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage, 섹션 id 는 그 프로젝트의 sections 안에 있는지 확인 |
| `src/app/admin/tasks/actions.ts:1875` | project_sections | service | update | renameConsoleProjectSection | resolveOwnedProject → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage, 섹션 id 는 그 프로젝트의 sections 안에 있는지 확인 |
| `src/app/admin/tasks/actions.ts:1926` | project_sections | service | delete | deleteConsoleProjectSection | resolveOwnedProject → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage, 섹션 id 는 그 프로젝트의 sections 안에 있는지 확인 |
| `src/app/admin/tasks/actions.ts:1961` | project_participants | service | insert | inviteConsoleProjectMembers | resolveOwnedProject → getProjectDetail(projects 를 세션 조직으로 거른 읽기) + viewerCanManage 확인 뒤에만 참여자 행을 쓴다 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/tasks/actions.ts:1998` | project_participants | service | delete | removeConsoleProjectMember | resolveOwnedProject → getProjectDetail(projects 를 세션 조직으로 거른 읽기) + viewerCanManage 확인 뒤에만 참여자 행을 쓴다 |
| `src/app/mobile/attendance/actions.ts:415` | attendance_sessions | service | update | submitAttendanceScan | 근무 id 는 위에서 organization_id 조건으로 읽은 열린 근무(openSession)에서 옴 |
| `src/app/mobile/board/[id]/actions.ts:111` | board_post_reads | service | upsert | markBoardPostRead | loadPostMeta(postId, 세션 조직)로 글이 이 회사 것임을 확인한 뒤에만 읽음 행을 쓴다 |
| `src/app/mobile/board/[id]/actions.ts:432` | board_reactions | service | select | toggleBoardReaction | loadPostMeta(postId, 세션 조직)로 글이 이 회사 것임을 확인한 뒤에만 반응을 읽고 쓴다 |
| `src/app/mobile/board/[id]/actions.ts:441` | board_reactions | service | delete | toggleBoardReaction | loadPostMeta(postId, 세션 조직)로 글이 이 회사 것임을 확인한 뒤에만 반응을 읽고 쓴다 |
| `src/app/mobile/board/[id]/actions.ts:450` | board_reactions | service | upsert | toggleBoardReaction | loadPostMeta(postId, 세션 조직)로 글이 이 회사 것임을 확인한 뒤에만 반응을 읽고 쓴다 |
| `src/app/mobile/tasks/[id]/actions.ts:432` | task_updates | service | insert | updateTaskCore | requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다 |
| `src/app/mobile/tasks/[id]/actions.ts:525` | project_sections | service | select | restoreTaskToProject | getTaskDetail(세션 조직 tasks 읽기)로 찾은 작업의 project_id 만 쓰고, 프로젝트도 organization_id 조건으로 다시 확인 |
| `src/app/mobile/tasks/[id]/actions.ts:699` | task_updates | service | insert | completeTask | requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다 |
| `src/app/mobile/tasks/[id]/actions.ts:744` | task_updates | service | insert | completeTask | requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다 |
| `src/app/mobile/tasks/[id]/actions.ts:790` | task_updates | service | insert | reopenTask | requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다 |
| `src/app/mobile/tasks/[id]/actions.ts:823` | task_updates | service | insert | reopenTask | requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다 |
| `src/app/mobile/tasks/[id]/actions.ts:885` | task_updates | service | insert | setTaskProgress | requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/mobile/tasks/[id]/actions.ts:936` | task_participants | service | insert | shareTaskWithUsers | requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/mobile/tasks/[id]/actions.ts:949` | task_participants | service | delete | shareTaskWithUsers | requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다 |
| `src/app/mobile/tasks/[id]/actions.ts:955` | task_updates | service | insert | shareTaskWithUsers | requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다 |
| `src/app/mobile/tasks/[id]/actions.ts:1018` | task_participants | service | delete | removeTaskParticipant | requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다 |
| `src/app/mobile/tasks/[id]/actions.ts:1362` | task_updates | service | insert | addTaskUpdate | requireSessionAndTask → getTaskDetail(tasks 를 세션 조직으로 거른 읽기)로 찾은 작업에만 쓴다 |
| `src/app/mobile/tasks/new/actions.ts:57` | task_participants | service | insert | quickCreateTask | 같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 작성자 행을 넣는다(실패면 그 작업을 조직 조건으로 지움) |
| `src/app/mobile/tasks/new/actions.ts:108` | task_participants | service | insert | quickCreateTodayTask | 같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 작성자 행을 넣는다(실패면 그 작업을 조직 조건으로 지움) |
| `src/app/mobile/tasks/new/actions.ts:161` | task_participants | service | insert | quickCreateTomorrowTask | 같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 작성자 행을 넣는다(실패면 그 작업을 조직 조건으로 지움) |
| `src/app/mobile/tasks/projects/actions.ts:128` | project_participants | service | insert | createProject | 같은 함수가 방금 organization_id = 세션 조직으로 넣은 projects 행 id 로만 참여자 행을 넣는다(실패면 조직 조건으로 지움) · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/mobile/tasks/projects/actions.ts:196` | project_sections | service | insert | addProjectSection | requireProject → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage, 섹션은 그 프로젝트 안의 것만 |
| `src/app/mobile/tasks/projects/actions.ts:223` | project_sections | service | update | renameProjectSection | requireProject → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage, 섹션은 그 프로젝트 안의 것만 |
| `src/app/mobile/tasks/projects/actions.ts:270` | project_sections | service | delete | deleteProjectSection | requireProject → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage, 섹션은 그 프로젝트 안의 것만 |
| `src/app/mobile/tasks/projects/actions.ts:317` | project_sections | service | update | reorderProjectSections | resolveProjectForResult → getProjectDetail(세션 조직 projects 읽기) + viewerCanManage 뒤에만 순서를 쓴다 |
| `src/app/mobile/tasks/projects/actions.ts:366` | project_participants | service | insert | inviteProjectMembers | resolveProjectForResult → getProjectDetail(projects 를 세션 조직으로 거른 읽기) + viewerCanManage 뒤에만 쓴다 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/mobile/tasks/projects/actions.ts:409` | project_participants | service | delete | removeProjectMember | requireProject → getProjectDetail(projects 를 세션 조직으로 거른 읽기)로 찾은 프로젝트에만 쓴다 |
| `src/app/mobile/tasks/projects/actions.ts:438` | project_participants | service | delete | leaveProject | requireProject → getProjectDetail(projects 를 세션 조직으로 거른 읽기)로 찾은 프로젝트에만 쓴다 |
| `src/lib/admin-linen-returns.ts:216` | linen_return_record_items | user | select | getAdminLinenReturns | recordIds 는 바로 위 linen_return_records 를 세션 조직으로 거른 읽기에서 온다 |
| `src/lib/attendance-review.ts:359` | attendance_breaks | service(추정) | select | loadBreakTotals | session_id 는 organization_id 조건으로 읽은 근무에서 옴 |
| `src/lib/board-moderation.ts:191` | board_reactions | service | select | listPendingBoardReports | postTargetIds 는 board_reports 를 세션 조직으로 거른 읽기에서 온다 |
| `src/lib/board-queries.ts:113` | board_post_reads | unknown | select | hydratePosts | postIds 는 board_posts 를 세션 조직으로 거른 목록 읽기에서 온다 · 본인 user_id 행만 |
| `src/lib/board-queries.ts:120` | board_reactions | unknown | select | hydratePosts | postIds 는 board_posts 를 세션 조직으로 거른 목록 읽기에서 온다 |
| `src/lib/board-queries.ts:407` | board_reactions | user | select | getBoardPost | 같은 함수가 board_posts 를 세션 조직으로 읽고 organization_id 를 다시 비교한 뒤에만 반응을 읽는다 |
| `src/lib/board-queries.ts:600` | board_post_reads | user | select | hasReadBoardPost | RLS 사용자 클라이언트 · 본인 user_id 행만, 결과는 getBoardPost(세션 조직 읽기)가 글을 찾았을 때만 쓰인다 |
| `src/lib/board-queries.ts:621` | board_post_reads | service | upsert | ensureBoardPostRead | 상세 화면이 getBoardPost(board_posts 를 세션 조직으로 거른 읽기)가 글을 찾은 뒤에만 after() 로 부른다 — 본인 user_id 행만 |
| `src/lib/guest-messages/task-link-server.ts:80` | task_participants | unknown | select | participantTaskIds | taskIds 는 guest_message_links 를 세션 조직으로 거른 읽기에서 오고, 결과는 loadTargets(조직 조건) 로 찾은 제목을 보일지만 정한다 |
| `src/lib/linen-returns.ts:180` | linen_return_record_items | user | select | hydrateRecords | RLS 사용자 클라이언트 + 호출하는 네 곳이 모두 linen_return_records 를 세션 조직으로 거른 행만 넘긴다 |
| `src/lib/projects.ts:141` | project_participants | user | select | getVisibleProjects | projectIds 는 바로 위 projects 를 세션 조직으로 거른 읽기에서 온다 |
| `src/lib/projects.ts:219` | project_participants | user | select | getProjectDetail | 같은 함수가 projects 를 세션 조직으로 거른 읽기로 프로젝트를 찾은 뒤 그 id 로만 읽는다 |
| `src/lib/projects.ts:223` | project_sections | user | select | getProjectDetail | 같은 함수가 projects 를 세션 조직으로 거른 읽기로 프로젝트를 찾은 뒤 그 id 로만 읽는다 |
| `src/lib/task-create.ts:209` | task_participants | service | insert | createTaskRecord | 같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 쓴다, 프로젝트는 getProjectDetail(세션 조직)로 확인 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/task-create.ts:219` | task_updates | service | insert | createTaskRecord | 같은 함수가 방금 organization_id = 세션 조직으로 넣은 tasks 행 id 로만 기록을 남긴다 |
| `src/lib/task-images.ts:214` | task_updates | service(추정) | select | collectProjectImageUrls | task id 는 바로 위 tasks 를 project_id + organization_id 로 거른 읽기에서 온다 |
| `src/lib/tasks.ts:328` | project_participants | user | select | getProjectMembership | 입력 projectIds 는 조직으로 걸러진 tasks 행에서 온다(hydrate 의 rows 는 모두 세션 조직 tasks 읽기 결과) |
| `src/lib/tasks.ts:424` | task_participants | user | select | hydrate | rows 는 호출하는 곳이 모두 tasks 를 세션 조직으로 거른 읽기 결과 — 그 task id 로만 읽는다 |
| `src/lib/tasks.ts:840` | task_updates | user | select | getTaskCompletions | RLS 사용자 클라이언트 + 결과는 getTaskScope(조직 조인으로 거른 범위)의 taskIds 안의 것만 쓴다 |
| `src/lib/tasks.ts:967` | task_updates | user | select | getTaskDetail | 같은 함수가 tasks 를 세션 조직으로 거른 읽기로 작업을 찾은 뒤 그 id 로만 읽는다 |

## 5. 연결 단위 (68)

Beds24 · 외부 연동 — 0-C 이후 「연결 → 조직」으로 조직을 정한다. 옮길 때 `// org-scope: 연결 단위 — <이유>` 주석으로 바꾼다.

| 파일:줄 | 표 | 클라이언트 | 동작 | 함수 | 이유 |
| --- | --- | --- | --- | --- | --- |
| `src/app/api/beds24/tick/route.ts:86` | beds24_deferred_refreshes | service | select | handle | Beds24 틱 — 계정 단위 대기열 |
| `src/lib/automation/health.ts:70` | beds24_webhook_events | unknown | select | collectHealthAlerts | Beds24 수신 기록은 조직 없이 쌓임 — 0-C 연결 단위로 |
| `src/lib/automation/health.ts:78` | beds24_webhook_events | unknown | select | collectHealthAlerts | Beds24 수신 기록은 조직 없이 쌓임 — 0-C 연결 단위로 |
| `src/lib/automation/health.ts:87` | beds24_webhook_events | unknown | select | collectHealthAlerts | Beds24 수신 기록은 조직 없이 쌓임 — 0-C 연결 단위로 |
| `src/lib/beds24/block-log.ts:17` | beds24_block_logs | unknown | insert | recordBlockLog | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/beds24/block-write.ts:563` | room_block_snapshots | unknown | delete | clearRoomBlock | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/block-write.ts:589` | room_blocks | unknown | delete | clearRoomBlock | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/credit-ledger.ts:237` | beds24_credit_usage | unknown | insert | insert | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/beds24/credit-usage-read.ts:234` | beds24_credit_usage | service(추정) | select | readCallPage | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/integration-store.ts:127` | organization_integrations | service | select | isAccountActiveInOtherOrg | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/inventory-sync.ts:587` | properties | unknown | select | backfillBeds24InventoryMinimumStay | Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(개발자 백필) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/price-job-stale.ts:22` | beds24_price_jobs | unknown | update | expireStalePriceJobs | Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(전역 가격 작업 대기열) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/price-job-targets.ts:60` | beds24_price_jobs | service(추정) | select | queuedPriceJobOrganizations | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:263` | beds24_price_jobs | unknown | select | claimNextJob | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/price-job-worker.ts:272` | beds24_price_jobs | unknown | update | claimNextJob | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:285` | beds24_price_jobs | unknown | update | claimNextJob | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:377` | beds24_price_jobs | unknown | update | absorbSiblingJobs | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:551` | room_daily_rates | unknown | upsert | patchLocalRates | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 약한 조건: upsert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/beds24/price-job-worker.ts:636` | beds24_price_jobs | unknown | update | runNextPriceJobInScope | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:713` | beds24_price_jobs | unknown | update | runNextPriceJobInScope | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:734` | beds24_price_jobs | unknown | update | runNextPriceJobInScope | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:868` | beds24_price_jobs | unknown | update | runNextPriceJobInScope | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:915` | beds24_price_jobs | unknown | update | runNextPriceJobInScope | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/process-webhook-booking.ts:193` | reservations | unknown | select | deleteStaleRowsForSameBooking | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/process-webhook-booking.ts:228` | reservations | unknown | delete | deleteStaleRowsForSameBooking | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/process-webhook-booking.ts:654` | properties | unknown | select | processBeds24WebhookBooking | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/property-rates-state.ts:74` | properties | unknown | select | listNetCandidates | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/property-rates-state.ts:75` | beds24_property_rates_state | unknown | select | listNetCandidates | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/property-rates-state.ts:106` | beds24_property_rates_state | unknown | upsert | upsertState | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 약한 조건: upsert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 |
| `src/lib/beds24/property-rates-state.ts:176` | beds24_property_rates_state | unknown | select | readMissedContext | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/property-rates-state.ts:181` | beds24_deferred_refreshes | unknown | select | readMissedContext | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservation-lookup.ts:113` | reservations | unknown | update | cancelReservationRowsByOriginalBookingId | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservation-lookup.ts:188` | reservations | unknown | update | cleanupActiveRowsForCancelledBooking | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservation-lookup.ts:259` | reservations | unknown | update | finalizeCancelledBookingConsistency | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservation-lookup.ts:309` | reservations | unknown | delete | finalizeCancelledBookingConsistency | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservation-lookup.ts:322` | reservations | unknown | delete | finalizeCancelledBookingConsistency | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:729` | properties | unknown | select | backfillBeds24Reservations | Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(정합성 크론 · 개발자 백필) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/reservations-backfill.ts:869` | rooms | unknown | select | backfillBeds24Reservations | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:1022` | reservations | unknown | upsert | backfillBeds24Reservations | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 약한 조건: upsert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/beds24/reservations-backfill.ts:1172` | rooms | unknown | select | recoverReservationsRoomLabels | Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(정합성 크론 · 개발자 백필) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/reservations-backfill.ts:1223` | reservations | unknown | select | recoverReservationsRoomLabels | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/reservations-backfill.ts:1285` | reservations | unknown | select | recoverReservationsRoomLabels | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:1326` | external_reviews | unknown | update | recoverReservationsRoomLabels | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:1338` | reservations | unknown | delete | recoverReservationsRoomLabels | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:1349` | reservations | unknown | update | recoverReservationsRoomLabels | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:1428` | reservations | unknown | delete | recoverReservationRoomLabelById | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:1436` | reservations | unknown | update | recoverReservationRoomLabelById | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/review-room-relink.ts:340` | external_reviews | service(추정) | update | relinkReviewRooms | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/room-blocks-sync.ts:353` | rooms | unknown | select | syncBeds24RoomBlocks | Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(호출부 정합성 크론 · 가격 웹훅은 대상 조직을 넘김) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/room-blocks-sync.ts:428` | room_blocks | unknown | delete | syncBeds24RoomBlocks | Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(호출부 정합성 크론 · 가격 웹훅은 대상 조직을 넘김) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/room-sync.ts:122` | properties | unknown | update | upsertPropertyByExternalId | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/room-sync.ts:156` | properties | unknown | update | upsertPropertyByExternalId | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/room-sync.ts:668` | rooms | unknown | select | syncBeds24PropertyRoomSnapshotForOrganization | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/sync-targets-server.ts:42` | organization_integrations | service(추정) | select | listBeds24Connections | Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(크론 대상 목록 만들기) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/sync-targets-server.ts:61` | organization_settings | service(추정) | select | readFallbackByOrganization | 연결 행에서 나온 조직 목록을 한 번에 읽어 조직별로 나눔(.in 은 그 목록만) · 약한 조건: .in(organization_id) — 여러 조직을 열 수 있음 |
| `src/lib/beds24/unverified-recheck.ts:108` | properties | unknown | select | loadMarkedBookings | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/unverified-recheck.ts:121` | reservations | unknown | select | loadMarkedBookings | Beds24 재확인 — 조직 id 면 그 조직, 아니면 연결에서 나온 조직 목록(.in) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/webhook-events.ts:173` | beds24_webhook_events | unknown | select | countReconcileTimeBudgetStreak | 정합성 크론 기록 — 조직 id 면 그 조직, 아니면 organization_id is null 행(조직 없는 수신 기록) · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/webhook-integration-auth.ts:52` | organization_integrations | service | select | loadIntegration | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/webhook-organization.ts:48` | rooms | unknown | select | readRoomOrganizationIds | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/webhook-organization.ts:68` | properties | unknown | select | readMappedOrganizationIds | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/webhook-organization.ts:78` | rooms | unknown | select | readMappedOrganizationIds | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/guest-messages/auto-scheduler.ts:874` | reservations | unknown | select | planAutoMessagesAfterWebhook | 웹훅 예약 id → 조직 찾기 — 0-C 연결 단위 |
| `src/lib/guest-messages/auto-scheduler.ts:879` | reservations | unknown | select | planAutoMessagesAfterWebhook | 웹훅 예약 id → 조직 찾기 — 0-C 연결 단위 |
| `src/lib/guest-messages/auto-scheduler.ts:887` | reservations | unknown | select | planAutoMessagesAfterWebhook | 웹훅 예약 id → 조직 찾기 — 0-C 연결 단위 |
| `src/lib/guest-messages/backfill.ts:343` | guest_conversations | service(추정) | select | ingestPage | Beds24 예약 번호 → 대화 주인 조직 찾기 — 0-C 연결 단위 |
| `src/lib/guest-messages/reconcile.ts:248` | guest_conversations | service(추정) | select | reconcileGuestMessages | Beds24 예약 번호 → 대화 주인 조직 찾기 — 0-C 연결 단위 |
| `src/lib/recruit/ingest.ts:59` | organization_settings | service | select | resolveRecruitTargetResult | 채용 연동 대상 조직 찾기(설정 하나) — 연결 단위 |

## 6. 사람 단위 (14)

한 사람(user_id)의 소속 전부를 일부러 보는 곳 — 조직 조건을 붙이면 오히려 틀린다.

| 파일:줄 | 표 | 클라이언트 | 동작 | 함수 | 이유 |
| --- | --- | --- | --- | --- | --- |
| `src/actions/users.ts:139` | memberships | service | select | countOtherOrgMemberships | 다른 조직 소속 수를 일부러 센다(계정 차단 · 삭제 판단) |
| `src/actions/users.ts:586` | attendance_sessions | service | select | deleteMember | 그 사람이 다른 회사에도 이력이 있는지만 셈 — 결과는 화면에 안 보이고 멤버십만 지울지 판단에만 씀 |
| `src/actions/users.ts:587` | cleaning_sessions | service | select | deleteMember | 그 사람이 다른 회사에도 이력이 있는지만 셈 — 결과는 화면에 안 보이고 멤버십만 지울지 판단에만 씀 |
| `src/actions/users.ts:588` | annual_leave_requests | service | select | deleteMember | 그 사람이 다른 회사에도 이력이 있는지만 셈 — 결과는 화면에 안 보이고 멤버십만 지울지 판단에만 씀 |
| `src/app/account/actions.ts:26` | memberships | service | select | isLastActiveOwnerSomewhere | 내 계정 삭제 — 내 모든 조직 소속 |
| `src/app/account/actions.ts:100` | memberships | service | update | deleteAccount | 내 계정 삭제 — 내 모든 조직 소속 |
| `src/lib/attendance-trusted-device.ts:89` | attendance_trusted_devices | service | select | resolveTrustedDevice | 기기 토큰 해시(전역 유일)로 그 사람 기기를 찾음 — 회사 확인은 찾은 행의 조직으로 함 |
| `src/lib/attendance-trusted-device.ts:212` | attendance_trusted_devices | service | update | forgetTrustedDevice | 기기 토큰 해시(전역 유일)로 그 사람 기기를 지움 — 회사 확인은 찾은 행의 조직으로 함 |
| `src/lib/identity-rows.ts:77` | memberships | service | select |  | 세션 만들기 — 내 소속 전부에서 조직을 고른다 |
| `src/lib/identity-rows.ts:82` | membership_permission_overrides | service | select |  | 한 사람의 신원 행 정리 — 그 사람(user_id)의 모든 소속 개인 권한을 함께 다룸 |
| `src/lib/invite-codes-server.ts:274` | memberships | service | select | listManageableOrganizations | 내가 관리할 수 있는 조직 목록(user_id) |
| `src/lib/organization-switch-server.ts:14` | memberships | service | select | hasActiveMembership | 초대 가입 전 active 소속이 있는지(user_id) |
| `src/lib/user-management-access.ts:31` | memberships | service | select | actorCanOpenUserManagement | 내 소속 중 관리 가능한 곳이 있는지(user_id) |
| `src/lib/user-management-data.ts:230` | memberships | service | select | loadMemberPanel | 이 사람이 다른 조직에도 있는지 표시(일부러 다른 조직) |

## 7. 플랫폼 (26)

조직 전부를 일부러 도는 크론 · 개발자 화면 · 입구(초대 코드) — 크론은 `forEachOrganization()` 으로 옮길 후보.

| 파일:줄 | 표 | 클라이언트 | 동작 | 함수 | 이유 |
| --- | --- | --- | --- | --- | --- |
| `src/actions/users.ts:61` | memberships | service | select | getMembership | 조직 없는 플랫폼 세션만 조건 없이 찾음 — 뒤에서 actorCanManageUsersInOrg 가 그 조직 권한을 다시 확인 |
| `src/app/admin/announcements/orphan-cleanup-actions.ts:82` | announcements | service | select | getReferencedPaths | 개발자 전용 버킷 정리 — 다른 회사 이미지를 지우지 않으려고 참조 경로를 모든 조직에서 일부러 모음 |
| `src/app/admin/settings/organization/page.tsx:56` | memberships | service | select | AdminOrganizationSettingsPage | 개발자용 전체 조직 목록 · 조직별 인원 |
| `src/app/api/tasks/report-tick/route.ts:76` | task_report_schedules | service | update | finish | 업무일지 보내기 크론 — 행 id 로 마무리 |
| `src/lib/auth-invite.ts:32` | invite_codes | service | select | validateInviteCode | 초대 코드로 조직을 찾는 입구 — 코드가 조직을 정함 |
| `src/lib/automation/runner.ts:203` | automation_runs | unknown | select | releaseStuckClaims | 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) |
| `src/lib/automation/runner.ts:212` | automation_runs | unknown | update | releaseStuckClaims | 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) |
| `src/lib/automation/runner.ts:251` | automation_runs | unknown | update | retryFailedEventDeliveries | 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) |
| `src/lib/automation/runner.ts:327` | automation_runs | unknown | update | sendOpsFallback | 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) |
| `src/lib/automation/runner.ts:1042` | automation_jobs | unknown | select | runAutomationTick | 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) |
| `src/lib/beds24/price-job-queue.ts:240` | beds24_price_jobs | unknown | select | hasPendingPriceJobs | Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(달력 열기 after() 는 대기 작업 있음/없음 한 비트만 보고 워커를 깨움) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/price-job-worker.ts:176` | beds24_price_jobs | unknown | update | recoverStuckJobs | Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(전역 가격 작업 워커) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/beds24/price-job-worker.ts:237` | beds24_price_jobs | unknown | select | breakOrphanedWorkerLock | Beds24 계정 단위 처리 — 조직 id 를 받으면 그 조직만, 없으면 전체(전역 가격 작업 워커) · 0-C 에서 연결 → 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/guest-messages/auto-scheduler.ts:830` | auto_message_rules | unknown | select | loadOrgsWithEnabledRules | 자동 안내 켠 조직 목록 — 크론 입구 |
| `src/lib/lost-found-purge.ts:48` | lost_items | service(추정) | select | purgeDisposedLostItems | 폐기 분실물 정리 크론 — 모든 조직(행의 organization_id 로 경로 확인) |
| `src/lib/notifications/attendance-reminders.ts:31` | attendance_sessions | service(추정) | select | runAttendanceReminders | 근태 알림 크론 전용(CRON_SECRET) — 조직 id 를 안 주면 모든 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/notifications/id-document-reminders.ts:48` | staff_id_documents | service(추정) | select | runIdDocumentExpiryReminders | 재류카드 만료 알림 크론 전용(CRON_SECRET) — 조직 id 를 안 주면 모든 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/notifications/task-reminders.ts:105` | tasks | unknown | select | runTaskReminders | 할 일 알림 크론 전용(CRON_SECRET) — 조직 id 를 안 주면 모든 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/notifications/task-reminders.ts:117` | tasks | unknown | select | runTaskReminders | 할 일 알림 크론 전용(CRON_SECRET) — 조직 id 를 안 주면 모든 조직 · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/notifications/task-reminders.ts:150` | task_participants | unknown | select | runTaskReminders | 할 일 알림 크론 — 모든 조직 task id 묶음 |
| `src/lib/notifications/task-reminders.ts:170` | task_occurrence_state | unknown | select | runTaskReminders | 할 일 알림 크론 — 모든 조직 task id 묶음 |
| `src/lib/ops-stats.ts:251` | ops_stats_months | unknown | select | processDirtyOpsStats | 1분 틱 — dirty 달을 조직 구분 없이 처리(행의 organization_id 사용) |
| `src/lib/review-translate.ts:139` | review_translations | service(추정) | select | sumMonthlyChars | 리뷰 번역 월 사용량 — 조직 id 없으면 전역 월 한도 합(글자 수만) · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |
| `src/lib/slack/integration.ts:74` | organization_integrations | service | select | teamUsedByOtherOrganization | 같은 Slack 팀을 다른 조직이 쓰는지 일부러 전체 확인 |
| `src/lib/staff-documents/retention.ts:31` | memberships | service(추정) | select | cleanupExpiredIdDocuments | 보관 기한 지난 서류 정리 크론 — 모든 조직 |
| `src/lib/user-management-data.ts:136` | memberships | service | select | loadUserDirectory | 조직 없는 플랫폼 세션(organization.id = platform)만 전체 소속 목록, 그 밖은 세션 조직 .eq · 조건부 .eq(organization_id) · 약한 조건: 조건부 .eq(organization_id) — 조건이 거짓이면 조직 전부 |

## 9. 표 이름이 변수인 `.from()` (15)

검사기가 표를 모른다 — 3단계에서 손으로 본다. 수는 `ORG_SCOPE_DYNAMIC_FROM` 에 고정.

| 파일:줄 | 함수 | 인자 |
| --- | --- | --- |
| `src/actions/request-delete.ts:79` | deleteRequestRow | `table` |
| `src/actions/request-delete.ts:121` | deleteRequestRow | `table` |
| `src/app/admin/attendance/actions.ts:2079` | planPastGapFill | `table` |
| `src/lib/complaints.ts:276` | assertLinksInOrg | `table` |
| `src/lib/complaints.ts:302` | findBySubmission | `table` |
| `src/lib/complaints.ts:330` | insertOnce | `table` |
| `src/lib/complaints.ts:337` | insertOnce | `table` |
| `src/lib/guest-messages/task-link-server.ts:60` | loadTargets | `spec.table` |
| `src/lib/guest-messages/task-link-server.ts:156` | isOwnFreshTarget | `TARGET_TABLES[input.targetType].table` |
| `src/lib/request-resend.ts:28` | isOwnResentRequest | `table` |
| `src/lib/room-links-write.ts:61` | writeLinkRow | `args.table` |
| `src/lib/room-links-write.ts:65` | writeLinkRow | `args.table` |
| `src/lib/room-links-write.ts:73` | writeLinkRow | `args.table` |
| `src/lib/room-links-write.ts:81` | writeLinkRow | `args.table` |
| `src/lib/task-linked-context.ts:22` | check | `table` |

## 10. 확인됨 — 파일별 수 (1406)

줄마다 적지 않는다(문서 크기). 파일 안 줄은 검사기를 돌려 본다.

| 파일 | 확인됨 |
| --- | --- |
| `src/actions/activity-log-redact.ts` | 1 |
| `src/actions/board-moderation.ts` | 14 |
| `src/actions/checkin/calls.ts` | 6 |
| `src/actions/checkin/devices.ts` | 6 |
| `src/actions/checkin/settings.ts` | 6 |
| `src/actions/checkin/stays.ts` | 5 |
| `src/actions/cleaning-assign-guards.ts` | 4 |
| `src/actions/cleaning-assign-room.ts` | 4 |
| `src/actions/cleaning-assign-shift.ts` | 7 |
| `src/actions/guest-message-tasks.ts` | 3 |
| `src/actions/guest-messages.ts` | 9 |
| `src/actions/ops-automation.ts` | 17 |
| `src/actions/ops-calendar-search.ts` | 5 |
| `src/actions/ops-calendar.ts` | 34 |
| `src/actions/orders.ts` | 5 |
| `src/actions/payroll-approval.ts` | 2 |
| `src/actions/payroll-bank.ts` | 2 |
| `src/actions/payroll-carry-over.ts` | 1 |
| `src/actions/payroll-month-inputs.ts` | 2 |
| `src/actions/payroll-settings.ts` | 6 |
| `src/actions/reservation-messages.ts` | 6 |
| `src/actions/slack-integration.ts` | 2 |
| `src/actions/staff-documents.ts` | 3 |
| `src/actions/task-context.ts` | 7 |
| `src/actions/task-report-schedule.ts` | 10 |
| `src/actions/task-report.ts` | 1 |
| `src/actions/users.ts` | 8 |
| `src/app/account/actions.ts` | 1 |
| `src/app/account/id-card/actions.ts` | 4 |
| `src/app/admin/announcements/actions.ts` | 9 |
| `src/app/admin/attendance/actions.ts` | 46 |
| `src/app/admin/cleaning-assign/actions.ts` | 38 |
| `src/app/admin/cleaning/actions.ts` | 10 |
| `src/app/admin/linen-return/actions.ts` | 3 |
| `src/app/admin/lost-found/actions.ts` | 10 |
| `src/app/admin/maintenance/actions.ts` | 2 |
| `src/app/admin/messages/actions.ts` | 1 |
| `src/app/admin/ops/room-links/actions.ts` | 12 |
| `src/app/admin/orders/actions.ts` | 8 |
| `src/app/admin/recruit/actions.ts` | 5 |
| `src/app/admin/recruit/page.tsx` | 1 |
| `src/app/admin/settings/actions.ts` | 2 |
| `src/app/admin/settings/payroll/page.tsx` | 1 |
| `src/app/admin/settings/properties/actions.ts` | 16 |
| `src/app/admin/settings/properties/page.tsx` | 3 |
| `src/app/admin/settings/sales-calendar/actions.ts` | 3 |
| `src/app/admin/settings/sales-calendar/page.tsx` | 1 |
| `src/app/admin/tasks/actions.ts` | 30 |
| `src/app/admin/users/documents/page.tsx` | 1 |
| `src/app/admin/users/invites/page.tsx` | 2 |
| `src/app/announcements/popup-actions.ts` | 1 |
| `src/app/api/beds24/reviews-sync/health/route.ts` | 1 |
| `src/app/api/dev/attendance/seed-pay/route.ts` | 4 |
| `src/app/api/dev/attendance/temp-qr/route.ts` | 1 |
| `src/app/api/guest-messages/media-backfill/route.ts` | 1 |
| `src/app/api/ops/calendar/reads.ts` | 4 |
| `src/app/api/request-images/[...path]/route.ts` | 5 |
| `src/app/api/tasks/report-tick/route.ts` | 1 |
| `src/app/mobile/attendance/actions.ts` | 22 |
| `src/app/mobile/attendance/transport/actions.ts` | 19 |
| `src/app/mobile/board/[id]/actions.ts` | 12 |
| `src/app/mobile/board/compose/actions.ts` | 1 |
| `src/app/mobile/calendar/page.tsx` | 3 |
| `src/app/mobile/cleaning/actions.ts` | 2 |
| `src/app/mobile/cleaning/cleaning-board-screen.tsx` | 1 |
| `src/app/mobile/complaints/page.tsx` | 1 |
| `src/app/mobile/directory/page.tsx` | 1 |
| `src/app/mobile/linen-return/record/[id]/actions.ts` | 1 |
| `src/app/mobile/lost-found/new/page.tsx` | 2 |
| `src/app/mobile/maintenance/new/page.tsx` | 2 |
| `src/app/mobile/orders/new/actions.ts` | 1 |
| `src/app/mobile/requests/lost-found/actions.ts` | 3 |
| `src/app/mobile/requests/maintenance/actions.ts` | 3 |
| `src/app/mobile/shift/actions.ts` | 4 |
| `src/app/mobile/shift/today/page.tsx` | 2 |
| `src/app/mobile/suggestions/actions.ts` | 17 |
| `src/app/mobile/tasks/[id]/actions.ts` | 19 |
| `src/app/mobile/tasks/[id]/page.tsx` | 1 |
| `src/app/mobile/tasks/new/actions.ts` | 6 |
| `src/app/mobile/tasks/projects/actions.ts` | 7 |
| `src/app/mobile/users/[id]/shift/page.tsx` | 1 |
| `src/app/mobile/users/documents/page.tsx` | 1 |
| `src/app/mobile/users/invites/page.tsx` | 2 |
| `src/lib/activity-log-detail.ts` | 5 |
| `src/lib/activity-log-query.ts` | 3 |
| `src/lib/activity-log.ts` | 1 |
| `src/lib/admin-announcements.ts` | 5 |
| `src/lib/admin-attendance.ts` | 30 |
| `src/lib/admin-building-map.ts` | 3 |
| `src/lib/admin-calendar-dashboard.ts` | 2 |
| `src/lib/admin-cleaning.ts` | 3 |
| `src/lib/admin-linen-returns.ts` | 3 |
| `src/lib/admin-lost-found.ts` | 1 |
| `src/lib/admin-maintenance.ts` | 2 |
| `src/lib/announcements.ts` | 11 |
| `src/lib/annual-leave-admin-server.ts` | 12 |
| `src/lib/annual-leave-approvals-server.ts` | 17 |
| `src/lib/annual-leave-requests-server.ts` | 11 |
| `src/lib/annual-leave-server.ts` | 11 |
| `src/lib/attendance-corrections.ts` | 9 |
| `src/lib/attendance-export.ts` | 2 |
| `src/lib/attendance-finalization.ts` | 4 |
| `src/lib/attendance-history.ts` | 4 |
| `src/lib/attendance-overlap.ts` | 2 |
| `src/lib/attendance-pay.ts` | 7 |
| `src/lib/attendance-review.ts` | 4 |
| `src/lib/attendance-roster.ts` | 4 |
| `src/lib/attendance-sessions.ts` | 6 |
| `src/lib/attendance-sites.ts` | 15 |
| `src/lib/attendance-trusted-device.ts` | 7 |
| `src/lib/automation/console-data.ts` | 2 |
| `src/lib/automation/data.ts` | 9 |
| `src/lib/automation/health.ts` | 3 |
| `src/lib/automation/runner.ts` | 12 |
| `src/lib/beds24/block-write.ts` | 10 |
| `src/lib/beds24/env-adopt-guard.ts` | 1 |
| `src/lib/beds24/integration-status.ts` | 2 |
| `src/lib/beds24/integration-store.ts` | 9 |
| `src/lib/beds24/inventory-sync.ts` | 2 |
| `src/lib/beds24/ops-history-alerts.ts` | 3 |
| `src/lib/beds24/price-job-queue.ts` | 3 |
| `src/lib/beds24/price-job-targets.ts` | 2 |
| `src/lib/beds24/price-job-worker.ts` | 7 |
| `src/lib/beds24/price-webhook.ts` | 5 |
| `src/lib/beds24/process-webhook-booking.ts` | 3 |
| `src/lib/beds24/property-rates-state.ts` | 2 |
| `src/lib/beds24/reservation-lookup.ts` | 1 |
| `src/lib/beds24/reservations-backfill.ts` | 6 |
| `src/lib/beds24/review-room-relink.ts` | 3 |
| `src/lib/beds24/reviews-sync.ts` | 7 |
| `src/lib/beds24/room-blocks-sync.ts` | 1 |
| `src/lib/beds24/room-rates-sync.ts` | 4 |
| `src/lib/beds24/room-sync.ts` | 9 |
| `src/lib/beds24/tick-deferred.ts` | 1 |
| `src/lib/beds24/unverified-recheck.ts` | 4 |
| `src/lib/beds24/webhook-booking-guard.ts` | 2 |
| `src/lib/beds24/webhook-events.ts` | 3 |
| `src/lib/beds24/webhook-last-received.ts` | 1 |
| `src/lib/board-moderation.ts` | 12 |
| `src/lib/board-queries.ts` | 12 |
| `src/lib/bug-reports.ts` | 9 |
| `src/lib/buildings/catalog.ts` | 1 |
| `src/lib/capabilities-server.ts` | 4 |
| `src/lib/checkin/server.ts` | 1 |
| `src/lib/checkin/staff-call-server.ts` | 4 |
| `src/lib/checkin/stays.ts` | 8 |
| `src/lib/cleaning-activity.ts` | 1 |
| `src/lib/cleaning-assign/data.ts` | 13 |
| `src/lib/cleaning-assign/extra-room.ts` | 2 |
| `src/lib/cleaning-assign/live-day.ts` | 1 |
| `src/lib/cleaning-assign/person-shift.ts` | 1 |
| `src/lib/cleaning-assign/rooms.ts` | 10 |
| `src/lib/cleaning-session-ops.ts` | 10 |
| `src/lib/cleaning-targets.ts` | 2 |
| `src/lib/cleaning.ts` | 8 |
| `src/lib/complaint-reservations.ts` | 1 |
| `src/lib/complaints.ts` | 12 |
| `src/lib/external-reviews.ts` | 16 |
| `src/lib/features.ts` | 1 |
| `src/lib/field-activity.ts` | 4 |
| `src/lib/guest-messages/ai-assist-server.ts` | 10 |
| `src/lib/guest-messages/auto-rules-server.ts` | 16 |
| `src/lib/guest-messages/auto-scheduler.ts` | 12 |
| `src/lib/guest-messages/backfill.ts` | 4 |
| `src/lib/guest-messages/channel-overview-server.ts` | 3 |
| `src/lib/guest-messages/emoji-repair.ts` | 7 |
| `src/lib/guest-messages/guest-info-server.ts` | 5 |
| `src/lib/guest-messages/inbox-server.ts` | 15 |
| `src/lib/guest-messages/media-copy-server.ts` | 4 |
| `src/lib/guest-messages/outbox-runner.ts` | 21 |
| `src/lib/guest-messages/reconcile.ts` | 1 |
| `src/lib/guest-messages/reply-candidates-server.ts` | 25 |
| `src/lib/guest-messages/reply-photos-server.ts` | 1 |
| `src/lib/guest-messages/saved-replies-server.ts` | 6 |
| `src/lib/guest-messages/store.ts` | 23 |
| `src/lib/guest-messages/task-link-server.ts` | 6 |
| `src/lib/home.ts` | 8 |
| `src/lib/integrations/screen-data.ts` | 1 |
| `src/lib/invite-codes-server.ts` | 5 |
| `src/lib/linen-returns.ts` | 7 |
| `src/lib/lost-found-purge.ts` | 1 |
| `src/lib/lost-found.ts` | 6 |
| `src/lib/lost-item-create.ts` | 3 |
| `src/lib/maintenance-create.ts` | 3 |
| `src/lib/maintenance-reports.ts` | 4 |
| `src/lib/nav-badges.ts` | 7 |
| `src/lib/notifications/create.ts` | 4 |
| `src/lib/notifications/id-document-reminders.ts` | 1 |
| `src/lib/notifications/queries.ts` | 6 |
| `src/lib/ops-calendar.ts` | 21 |
| `src/lib/ops-sales-summary-server.ts` | 2 |
| `src/lib/ops-stats.ts` | 9 |
| `src/lib/order-requests.ts` | 2 |
| `src/lib/org-building-rules.ts` | 2 |
| `src/lib/org-members.ts` | 1 |
| `src/lib/org-secrets.ts` | 1 |
| `src/lib/org-settings.ts` | 1 |
| `src/lib/payroll-approval-server.ts` | 4 |
| `src/lib/payroll-bank-server.ts` | 2 |
| `src/lib/payroll-prep-server.ts` | 5 |
| `src/lib/payroll-settings-server.ts` | 6 |
| `src/lib/permission-overrides-server.ts` | 6 |
| `src/lib/projects.ts` | 3 |
| `src/lib/property-operation-info.ts` | 5 |
| `src/lib/recruit/applications.ts` | 5 |
| `src/lib/recruit/ingest.ts` | 5 |
| `src/lib/reservation-internal-notes.ts` | 6 |
| `src/lib/review-translate.ts` | 6 |
| `src/lib/room-links-write.ts` | 3 |
| `src/lib/room-links.ts` | 15 |
| `src/lib/rooms.ts` | 1 |
| `src/lib/slack/destination.ts` | 5 |
| `src/lib/slack/integration.ts` | 12 |
| `src/lib/staff-documents/insert-retry.ts` | 1 |
| `src/lib/staff-documents/print-server.ts` | 3 |
| `src/lib/staff-documents/retention.ts` | 8 |
| `src/lib/staff-documents/roster-server.ts` | 3 |
| `src/lib/staff-documents/server.ts` | 7 |
| `src/lib/staff-documents/weekly-limit-server.ts` | 3 |
| `src/lib/suggestions-queries.ts` | 10 |
| `src/lib/task-create.ts` | 3 |
| `src/lib/task-images.ts` | 3 |
| `src/lib/task-occurrences.ts` | 14 |
| `src/lib/tasks.ts` | 13 |
| `src/lib/teams.ts` | 1 |
| `src/lib/transport-destinations-server.ts` | 2 |
| `src/lib/transport-reimbursement.ts` | 17 |
| `src/lib/user-audit.ts` | 1 |
| `src/lib/user-management-access.ts` | 1 |
| `src/lib/user-management-data.ts` | 2 |
