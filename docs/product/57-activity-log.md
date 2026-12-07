# 57 · 활동 로그(「로그」)

> 상태: **1단계 바닥 · 2단계 화면(커밋 90359cb3) · 3단계 기능별 기록 — main 배포 · 운영 DB 0101 + 0501 적용 · 확인 끝** — 2026-12-07. 시안 캔버스 VXwffdA4…(추천 5개 사용자 확정).
> 단계: 1단계 바닥(DB · 권한 · 기록 함수 · 조회 · 3곳 기록) → 2단계 화면(PC + 모바일, 폰 · 폴드 · 태블릿) → 3단계 기능별 기록 붙이기.
> 관련: `docs/planning/01-decision-log.md` 2026-12-07 「활동 로그」 · `docs/engineering/04-data-model.md` §audit_logs ·
> `docs/engineering/05-rls-permissions.md` 「활동 로그」 · PMS 0-G 「감사 로그 표」(`docs/planning/22-…`).

## 1. 무엇인가

회사 안에서 **누가(직원 · 시스템) · 언제 · 어느 기능에서 · 무엇을 · 어떻게 바꿨는지** 한 곳에서 보는 기록. 고칠 수 없고, 정해진 기간이
지나면 매일 밤 지워진다. 판매하는 제품 기준 — 회사별로 완전히 나뉘고, 새 회사(기록 0줄)에서도 그대로 동작하며, 시각은 **그 회사 시간대**
(`organizations.timezone`, 0-E)로 자른다.

## 2. 사용자 결정(2026-12-07)

| 항목 | 결정 |
| --- | --- |
| 기록 대상 | 직원 행동 + 시스템 행동(Beds24 · 자동 안내 · 크론 · 예약/가격 작업) 모두 |
| 보기 권한 | 새 권한 `activity_log.view` — 대표 · 전무 · 개발자 기본, 그 밖은 개인 부여로만 |
| 민감 줄 | 그 기능 권한도 있어야 보임(근태 `attendance.manage` · 시급 `wages.manage` · 급여 `payroll.view` · 직원 서류 `staff_documents.view`). 서버 · RLS 둘 다 |
| IP · 기기 | 대표(owner) · 개발자만 |
| 보관 | 돈 7년(`money`) · 직원 2년(`staff`) · 시스템 1년(`system`). 돈 기능(판매 캘린더 · 예약 · 근태 · 시급 · 급여)은 사람 · 시스템 모두 7년 |
| 수정 · 삭제 | 불가(정리 함수 · 회사 삭제만 예외) |
| 묶기 | 같은 사람 + 같은 행동 + 같은 대상 종류가 1분 안이면 한 묶음, 또는 같은 `group_key` |
| 열 | 시각 · 누가 · 기능 · 행동 · 대상 · 바뀐 값 |
| 필터 | 기간 · 누가 · 기능 · 결과(성공/실패) · 검색 |
| 정렬 · 넘기기 | 최신 순, keyset 커서(`created_at` + `id`) |
| 내보내기 | 서버에서만, Excel + PDF 함께(`<AdminExportButtons>`) |
| 메뉴 위치 | 설정 위(캔버스 추천 1) · 시스템 줄 기본 표시 |

## 3. 데이터(요약 — 전문은 04 §audit_logs)

기존 `audit_logs` 를 넓혔다(마이그레이션 `202612070101_activity_log_foundation.sql`).

- 새 칸: `actor_kind`(user/system) · `actor_name` · `system_source` · `feature` · `target_label` · `changes`(jsonb 배열
  `{field, subject?, before, after}`) · `summary` · `result`(succeeded/failed) · `error_code` · `required_capability` ·
  `retention_class` · `expires_at` · `ip` · `user_agent` · `group_key`.
- 정책 표 `activity_log_feature_policies` — 앱 목록 `src/config/activity-log-features.ts` 의 DB 사본. 테스트가 둘을 비교한다.
- 넣기 전 트리거 `audit_logs_fill_defaults` — 기능 · 민감 키 · 보관 등급 · 만료 · 시각 · 이름을 **DB 가 정한다**(SQL 함수가 쓰는
  옛 기록도 채워짐, 쓰는 쪽이 보관을 늘리거나 민감 표시를 빼지 못함).
- 고칠 수 없음: 트리거로 UPDATE · DELETE · TRUNCATE 막음 + anon · authenticated · service_role 쓰기 권한 회수. 예외 셋 — 매일 정리 함수
  (만료 줄만) · 회사 삭제 cascade · 사람 삭제 때 `actor_user_id` 만 null(이름은 `actor_name` 에 남음).
- 정리: pg_cron `activity-log-retention` 매일 `50 19 * * *`(UTC = 도쿄 04:50) → `purge_expired_activity_logs(50000)`.

## 4. 기능 목록

`src/config/activity-log-features.ts` — 26개: users · staff_documents · attendance · wages · payroll · linen · daily_report ·
sales_calendar · reservations · guest_messages · tasks · cleaning · checkin · complaints · lost_found · maintenance · orders ·
announcements · board · suggestions · bug_reports · hiring · settings · integrations · account · other.
시스템 출처: beds24 · auto_guide · cron · reservation_job · price_job.

- 보관: **돈 기록(7년)** = attendance · wages · payroll · sales_calendar · **reservations**(수기 예약 · 예약 수정에 금액이 있어서 —
  Beds24 가 남긴 줄도 7년, 2026-12-07 3단계). 그 밖은 사람 2년 · 시스템 1년.
- 민감(따로 권한): staff_documents(`staff_documents.view`) · attendance(`attendance.manage`) · wages(`wages.manage`) ·
  payroll(`payroll.view`) · checkin(`checkin.view`) · hiring(`job_application.read`).
- 기능을 더하면 **새 마이그레이션으로 정책 표도 맞춘다**(테스트가 0101 + 0501 시드를 합쳐 레지스트리와 비교 — 다르면 실패).
  3단계의 새 15개 · 예약 7년은 `202612070501_activity_log_stage3_features.sql`(0101 은 1단계 그대로 두고 덮어 씀).
- **모르면 막기(0501):** 정책 표에 없는 기능으로 넣으면 트리거가 넣기를 거절한다(예전엔 권한 없는 `other` 로 바꿔 넣었다 — 마이그레이션을
  빠뜨린 민감 기능 줄이 아무나 보는 줄로 영구히 남을 수 있었다). 쓰는 함수는 던지지 않고 경고만 남긴다.
- **action 으로 다시 확인:** 쓰는 쪽이 feature 를 잘못 적어도 action 접두사로 찾은 기능 정책과 더 엄한 쪽을 쓴다 — `member.` · `invite.` ·
  `organization.` → users, `hourly_rate_` · `employment_type_` → wages, `attendance_` → attendance, `payroll_` · `org_payroll_` → payroll,
  `linen_` → linen, `task_daily_report_` → daily_report, `staff_document.` → staff_documents, `checkin.` → checkin, `recruit.` → hiring
  (SQL `activity_log_feature_for_action` · TS `legacyFeatureForAction` 같은 규칙).

## 5. 기록 쓰기

`src/lib/activity-log.ts` — `logActivity(entry)`(직원) · `logSystemActivity` · `logSystemActivities`(시스템).

- 절대 던지지 않는다 — 실패는 경고 로그 + `false`. 본 작업을 막지 않는다.
- 직원 행동은 요청 헤더에서 IP · User-Agent 를 같이 남긴다(보기는 대표 · 개발자만). IP 는 `node:net` `isIP()` 로 검사, 아니면 IP 만 버리고 줄은 남긴다.
- 응답 길에 있는 곳(가격 · 최소 숙박 · 손님 답장)은 `logActivityAfterResponse()` — 헤더는 지금 읽고 넣기는 `after()` 로 응답 뒤.
- uuid 가 아닌 대상 id 는 `metadata.target_ref` 로. `changes` 500줄 넘으면 자르고 `metadata.changes_truncated`.
- 건물 이름은 원래(정규) 이름으로 넣고 화면이 번역한다.
- 손님 답장 **본문은 넣지 않는다**(개인정보 · 크기).

### 1단계에서 기록을 붙인 곳

| 곳 | 행동 | 비고 |
| --- | --- | --- |
| 판매 캘린더 가격(`submitPriceChange`) | `price.change` | 칸마다 `price` before → after, `group_key` = 가격 작업 id, 성공 · 실패 모두 |
| 판매 캘린더 최소 숙박(`submitMinStayChange`) | `min_stay.change` | 이전 값은 아직 남기지 않음(before null) |
| 손님 답장(`sendGuestReply`) | `guest_message.reply` | 성공 · 실패, 중복 보내기는 기록 안 함 |
| 자동 안내(`syncAutoRuns`) | `guest_message.auto_guide` | 시스템(auto_guide), 한 번 돌 때 결과마다 한 줄 |
| Beds24 웹훅 예약 | `reservation.created/updated/cancelled` | 시스템(beds24), `after()` 로 응답 뒤 기록, `group_key` = 한 배달. 변경은 저장된 값과 실제로 다른 칸(방 · 손님 · 체크인 · 체크아웃 · 상태)이 있을 때만 그 칸을 `changes` 로, 취소는 상태가 실제로 바뀐 배달만(재배달 중복 없음). 웹훅 HTTP 응답에는 활동 정보를 싣지 않는다 |
| 기존 `audit_logs` 쓰던 곳 | 그대로(사용자 관리 · 근태 · 급여 · 리넨 · 업무일지 · 회사 바꾸기) | `logActivity` 로 옮김 |

### 3단계에서 기록을 붙인 곳(2026-12-07)

행동 키 전체는 `ACTIVITY_ACTIONS`(세 언어 사전과 테스트로 맞춤). 기능별로:

| 기능 | 행동(접두사) | 비고 |
| --- | --- | --- |
| 판매 캘린더 | `price.revert` · `min_stay.revert` · `block.*` · `reservation.manual_create/edit/move/cancel` · `room_link.*` · `settings.sales_*` · `price_job.failed/partial_failed`(시스템) | 수기 예약 · 예약 수정은 `reservations` 기능(7년) |
| 예약(웹훅) | `reservation.created/updated/cancelled` | 대상 방은 「건물 방」 정규 이름(`activityPlaceLabel`) |
| 손님 메시지 | `guest_message.*`(메모 · 끝냄 · 미루기 · 다시 보내기 · 할 일 만들기 · 채우기) · `reply_candidate.*` · `saved_reply.*` · `auto_rule.*` · `auto_run.*` · `automation.*` · `guest_message_settings.save` | 메모 · 답장 본문은 넣지 않음 |
| 근태 · 휴가 · 교통비 | `attendance_*`(출퇴근 · 휴식 · 정정 · 세션 · 휴가 · 교통비 · 수당) | 시각은 회사 시간대(`activity-log-time.ts`), 교통비 `amount` 는 회사 통화 |
| 급여 | `payroll_*` · `hourly_rate_set` · `employment_type_set` | 계좌는 바뀌었다는 사실만(번호 없음) |
| 직원 서류 | `staff_document.upload/submit/review/print` | 민감(`staff_documents.view`) |
| 계정 | `account.login/logout/password_change/profile_update/delete` · `member.join` · `organization.switch` | 로그인 실패는 회사를 안전하게 알 수 없어 남기지 않음(`activity-log-login.ts`) |
| 할 일 · 프로젝트 · 업무일지 | `task.*` · `task_project.*` · `daily_report.schedule*` | 삭제는 소프트 삭제라 `task.restore` 도 남김 |
| 청소 | `cleaning.*` · `cleaning_assign.*` · `cleaning_list.*` | |
| 체크인 | `checkin.*`(설정 · 직원 호출 · 기기 코드) | 민감(`checkin.view`) |
| 리넨 | `linen_return.create`(모바일) · `linen_return_console_update/delete`(PC) | 메모 본문 대신 `has_note` |
| 요청 | `complaint.*` · `lost_item.*` · `maintenance.*` · `order.*` | 상태 이름은 기능별 사전(`activityLog.statusValues`) |
| 소통 | `announcement.*` · `board.*` · `suggestion.*` · `bug_report.*` | 글 · 댓글 본문은 넣지 않음 |
| 채용 | `recruit.status/note/delete/sync` | 민감(`job_application.read`) |
| 설정 · 연결 | `invite.*` · `member.*` · `integration.slack_*` · `integration.beds24_*`(연결 · 다시 연결 · 끊기 · 대체 · 웹훅 비밀) | |

값 그리기: 상태는 **기능별 사전**(`activityLog.statusValues[feature]` → 없으면 예약 상태 사전), 중요도는 `activityLog.priorityValues`,
돈 칸은 `price` · `amount`(`MONEY_FIELDS`). 같은 `closed` 라도 기능마다 이름이 달라 하나로 합치지 않는다.

## 6. 읽기

`src/lib/activity-log-query.ts` — 서버 전용. service 클라이언트로 읽되 **회사 eq + 민감 줄 `.or()` 필터**를 앱이 직접 건다
(RLS 와 같은 규칙을 두 번). `activity_log.view` 없으면 `{ ok: false, reason: "forbidden" }`. `ip` · `user_agent` 는 대표 · 개발자일 때만 select.
`.or()` 는 한 번만 부른다 — 민감 거르기 · 찾기 · 커서를 `and(or(…),or(…))` 한 식으로(여러 `or=` 가 AND 로 합쳐진다는 동작에 기대지 않음).
커서는 엄격한 ISO 시각 + uuid 만 받는다(`Date.parse` 가 받는 괄호 · 따옴표 글은 null). 찾기 글은 대상 · 행동 키 · 이름에 더해
**보는 사람 언어의 행동 이름**과도 맞춘다(「가격」 → `action.in.("price.change")`).

방 · 건물 이름: 정규 이름으로 **구조로** 저장한다 — 가격 · 최소 숙박은 `changes[].subject = {room, date}` + `metadata.rooms[]`, 예약은
`metadata.guest_name` · `metadata.room`, 방 바뀜은 `changes[{field:"room"}]`. 화면 · 내보내기가 `localizeRoomPlaceLabel()` 로 번역한다
(`activityTargetText` · `activitySubjectText` · `activityValueText`). `target_label` 은 찾기용으로만 남긴다.
기간은 회사 시간대(`getOrgLocale().timezone` + `zonedDayStart` / `zonedDayEndExclusive`). 묶기는 `groupActivityRows()` 가 한 페이지
안에서 한다. 내보내기는 `loadActivityExport()` → `buildAdminTableWorkbookBase64()` · `buildAdminTableReportHtml()`.

화면 문구: `dictionary.activityLog`(ko · ja · en, 함수 값 없음) — 행동 이름 `actions` · 바뀐 칸 이름 `fields`. 목록은
`ACTIVITY_ACTIONS` · `ACTIVITY_CHANGE_FIELDS`(`src/config/activity-log-features.ts`)이고, 테스트가 세 언어 사전과 정확히 같은지 본다
(옛 행동 member.* · invite.* · 근태 · 급여 · 리넨 · 업무일지 포함). 새 행동을 쓰면 목록과 세 언어에 같이 더한다. 화면은 §9.

## 7. 아직 기록하지 않는 곳(3단계 끝, 2026-12-07)

- 읽기만 하는 함수(목록 · 내보내기 미리보기)는 남기지 않는다. 내보내기는 급여(`payroll_export`)만.
- 손님 사전 등록(셀프 체크인 손님 웹)은 서버 코드가 아직 없다 — 생기면 `checkin` 으로.
- 플랫폼 운영자의 회사 만들기 · 지우기는 0-G(운영자 분리)에서.
- 로그인 실패(회사를 모름). Beds24 연결 · 끊기 · 웹훅 비밀은 기록한다(§5 설정 · 연결).

## 8. 남은 위험 · 할 일

- 회사 FK 를 `on delete set null` → `cascade` 로 바꿈(고칠 수 없는 줄에 null 을 쓰지 않으려고). 회사를 지우면 기록도 사라진다.
- 회사 칸 필수는 **넣기 트리거**(`audit_logs_fill_defaults`)가 막는다 — CHECK(`not valid`)는 옛 null 줄을 UPDATE 할 때(사람 · 로그인 계정
  삭제의 FK set null) 다시 검사돼 삭제를 통째로 되돌려서 뺐다. 회사 없는 옛 줄은 그대로 남고 RLS 상 아무에게도 안 보인다.
- **운영 적용 전 확인(잠금):** 이 마이그레이션은 한 트랜잭션에서 표 전체 갱신 몇 번 + 일반(동시 아님) 인덱스를 만든다 → 적용 동안
  `audit_logs` 쓰기가 멈춘다. 먼저 `select count(*) from audit_logs;` · `select count(*) from audit_logs where organization_id is null;`
  로 줄 수를 보고, 많으면 한가한 시간(도쿄 새벽)에 적용한다.
- `created_at` 은 DB 가 `now()` 로 덮는다(옛 시각을 넣을 수 없음).
- 묶기: 서버는 한 페이지 안에서 묶고, 화면은 받은 줄 전체로 다시 묶는다(「더 보기」로 이어 받아도 경계에서 둘로 갈리지 않음). 내보내기는 서버 묶기 그대로.
- 체크인 기록의 숙소 이름은 아직 코드에 박힌 `CHECKIN_PROPERTIES` 에서 온다(제품 문제 — 셀프 체크인 회사 설정으로 옮길 때 같이).
- 바뀐 칸 키 `enabled` · `notes` · `assignee` 는 여러 기능이 같이 쓴다 — 이름이 같은 뜻이라 하나의 사전 이름으로 둔다.
- 최소 숙박 이전 값 미기록. 예약 가격은 예약 표에 칸이 없어 비교하지 않는다.
- 쓰기는 한 번에 8줄까지 동시에 보낸다(일괄 삭제 · 크론이 수백 줄이어도 요청이 몰리지 않게).
- 계정 탈퇴는 소속된 회사마다 한 줄(이미 나간 회사 제외). 채용 동기화 줄은 `metadata.trigger` 로 예약 실행(`scheduler`) · 콘솔 열기(`console`)를 나눈다.
- 미룬 것(속도, 작음): 근태 정정 · 수당 기록이 응답 전에 회사 시각을 한 번 더 읽고 기다린다 · 청소 배정 기록이 이름 · 시작 시각을 한 번 더 읽는다.
  응답 뒤(`after`)로 옮길 수 있지만 세션 읽기가 응답 뒤에도 되는지 확인이 필요해 이번엔 두었다.
- 청소 배정 기록의 직원 이름은 그 회사 구성원에서만 찾는다. 취소 요청 거절은 실제로 바뀐 줄이 있을 때만 남긴다.
- PostgREST `.or()` 한 식 · 커서 · 번역 찾기는 로컬 PostgREST 로 확인(2026-12-07, 임시 anon 정책으로 — 확인 뒤 지움).

## 9. 화면(2단계, 2026-12-07)

공용 부품(`src/components/activity-log/`): 표 `activity-log-table.tsx`(PC · 폴드) · 자세히 본문 `activity-log-detail.tsx`(PC 패널 · 모바일
칸 · 시트) · 글 만들기 `activity-log-format.ts` · 이어 받기/묶음 펼침 `use-activity-feed.ts` · 스타일 `activity-log.css`.
순수 도우미는 `src/lib/activity-log-ui.ts`(주소 ↔ 거르기 · 열 너비 · 키보드 · 화면 줄 · 「누가」 값 — 테스트 `activity-log-ui.test.ts`).

### PC `/admin/activity-log`

- 메뉴 「정보」 묶음, **설정 바로 위**. `activity_log.view` 없으면 메뉴에 안 보이고, 주소로 들어오면 `AdminNoAccess`.
- 첫 페이지는 서버가 그린다(주소의 `from · to · who · person · feature · result · q`). 다음은 표 끝이 보이면 자동 · 또는 「더 보기」(keyset).
- 도구 줄: 기간 `AdminDateRangePicker`(비우면 「전체 기간」) · 누가(전체 / 직원만 / 시스템만 + 사람 이름 찾기 — 한 드롭다운) · 기능 ·
  결과 · 찾기(0.4초 뒤 반영) · 받은 줄 수(+ 실패 수) · `AdminExportButtons`(Excel + PDF, 서버가 최대 5,000줄 — 넘으면 알림).
  더 받을 줄이 남아 있으면 실패 수는 「불러온 것 중 실패 N건」(`ui.failedCountLoaded`) — 전체 수로 읽히지 않게.
- **거르기 · 찾기 동작(2026-12-07 고침)**: 도구 줄(찾기 입력 포함)은 목록을 새로 만드는 `key` **밖**에 있어, 거르기가 바뀌어 목록이
  새로 그려져도 입력 칸 포커스 · 글자가 남는다. 바꾸기는 서버가 마지막으로 그린 거르기가 아니라 **마지막으로 요청한 거르기** 위에
  합친다(`useActivityFilterNav` · `mergeActivityFilters`) — 기능을 고르고 곧바로 결과를 골라도 둘 다 남는다. PC · 모바일 공용.
- 표: 열 6개(시각 · 누가 · 기능 · 행동 · 대상 · 바뀐 값), 머리 고정, 숫자 고정폭, 날짜 줄. **열 너비만** 바꾼다 — 가장자리 끌기 ·
  두 번 눌러 글에 맞추기, 사람마다 브라우저에 저장(`foldy.activityLog.cols.v1.<userId>`). 세로 구분선 · 카드 테두리 없음, 줄 사이는 공용 0.5px 선.
- 묶음(1분 안 같은 사람 · 행동): 대표 줄에 「N건 바뀜」 + 펼치기 화살표, 접힌 상태의 「바뀐 값」은 묶음 전체를 센다.
- 키보드: ↑↓ 줄 이동 · Enter 열기 · Esc 닫기 · Space 묶음 펼치기. 마우스 올림 옅은 회색 · 고른 줄 옅은 보라 · 초점 2px 보라 테두리(왼쪽 막대 없음).
- 오른쪽 패널: 행동 · 시각 · 누가 · 기능 · 대상 · 결과(실패면 오류 코드) · 바뀐 값(20개씩 더 보기) · 「관련 기록」 링크 · IP/기기(대표 · 개발자만,
  조용한 안내 문구) · 「고칠 수 없는 기록」 안내. 패널이 열려 있어도 ↑↓ 로 다음 줄로 넘어간다(입력 칸 · 표 · 패널 본문 안에
  초점이 있으면 가로채지 않음 — 패널 본문은 화살표로 스크롤).
- **값 그리기(화면 · 내보내기 같은 규칙, `activity-log-model.ts`)**: 날 값을 그대로 찍지 않는다 — 예약 상태는 사전
  (`admin.reservationStatusLabels`), 돈은 **회사 통화**(`organizations.currency_code`, `Intl` 통화 표기 — 못 읽으면 숫자만), 참/거짓은
  「예 / 아니요」, 숫자는 묶음 표기, 날짜(`YYYY-MM-DD`)는 보는 사람 언어 날짜. 대상 칸은 구조 정보(`metadata.rooms` · 방 · 손님 ·
  `building_name`)를 사전 · 건물 이름으로 그리고, 없으면 `target_label`(날짜는 바꿔서), 그것도 없으면 대상 종류 이름(`targetTypes`).
  시각은 24시간(`hourCycle: "h23"`).
- 빈 상태: 거르기 있음 → 「거르기 지우기」 / 첫날(기록 0줄) → 연결(Beds24) · 직원 초대 안내. 오류 → 「다시 시도」.
  회사 시간대를 못 읽으면 도쿄로 대신하지 않고 오류 상태를 보인다.

### 모바일 `/mobile/activity-log`

- 메뉴: 왼쪽 메뉴 아래쪽 고정 자리 — **계정 설정 · 버그 신고 위**, 구분선(사용자 확인 대기). 하단 탭 후보에도 들어간다. 권한 없으면 메뉴에
  안 보이고, 주소로 들어오면 안내 문구.
- 폰(< 600px): 찾기 칸 + 「거르기」 단추(켜진 수) → 날짜 줄 아래 2~3줄 목록(행동 · 시각 / 누가 · 기능 · 대상 / 바뀐 값). 묶음은 한 줄로 보이고
  누르면 자세히 시트에 묶음 전체가 나온다. 거르기는 공용 `BottomSheet`(기간 = 공용 `DatePickerSheet` · 누가 · 사람 · 기능 · 결과, 「적용」으로 반영).
- 폴드(≥ 600px): PC 표 부품을 쓰되 **열은 4개**(시각 · 누가 · 행동 · 바뀐 값, `ACTIVITY_FOLD_COLUMNS`) · 비율 너비 · 끌어 바꾸기
  손잡이 없음. 대상은 행동 칸 둘째 줄(회색), 실패 표시는 행동 이름 **앞**이라 잘리지 않는다. 표 감싸개는 `data-swipe-back="off"` ·
  스크롤바 자리 없음. 묶음 펼치기는 그대로, 자세히는 시트. 폰 목록 / 폴드 표는 한 번 그린 뒤엔 맞는 하나만 만든다(서버 첫 그림은 둘 다,
  CSS 가 숨김).
- 목록 접근성: 날짜마다 구역 — 날짜 제목(h2)은 `role="list"` 밖, 그날 줄만 목록 안. 표는 `aria-rowcount` 를 쓰지 않는다(받은 줄만 있어서).
- 기간 글(찾기 칸 아래)은 보는 사람 언어 날짜, 한쪽만 정했으면 「처음부터 / 지금까지」(`ui.openStart` · `ui.openEnd`). 시트의 날짜
  단추도 같은 표기. 시트 「지우기」는 시트 안 값만 비우고(찾기 글은 그대로), 「적용」은 찾기 칸의 지금 글을 지켜 보낸다.
- 태블릿(≥ 1000px · 높이 ≥ 600px): 왼쪽 목록 | 오른쪽 자세히 칸(상세 주소가 없어 `useIsTablet()` 으로 직접). 고르기 전엔 안내 문구.
  오른쪽 칸 최대 높이 `calc(100dvh - 84px - env(safe-area-inset-bottom))`(셸 머리 · 홈 표시줄 빼고), 칸 나눔에 최소 높이 없음. 첫 그림에서
  폰 목록 · 폴드 표가 잠깐 보이지 않게 태블릿 폭에서는 CSS 로 둘 다 숨긴다.
- 뒤로 단추 없음(밀어서 뒤로). 로딩은 공용 `loading.tsx` 재내보내기.

