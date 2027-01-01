# 57 · 활동 로그(「로그」)

> 상태: **1단계 바닥 · 2단계 화면(커밋 90359cb3) · 3단계 기능별 기록 — main 배포 · 운영 DB 0101 + 0501 적용 · 확인 끝** — 2026-12-07. 시안 캔버스 VXwffdA4…(추천 5개 사용자 확정).
> **손님 이름 보호(2026-12-07, 커밋 `2f5304e6` · 운영 DB 202612070601 적용 필요):** 손님 메시지 줄 `guest_messages.view` 필요 · 개인정보 삭제 요청 때 이름 가리기 함수(§8-1). 가리기 화면(버튼)은 **판매 시작 때로 미룸(2026-12-08 결정)** — 요청이 드물어 그전엔 개발자가 함수를 직접 실행.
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
| 보기 권한 | 새 권한 `activity_log.view` — 어드민 기본, 그 밖은 개인 부여로만(0-G G1: 운영자도 회사 멤버 역할 + 개인 부여로만) |
| 민감 줄 | 그 기능 권한도 있어야 보임(근태 `attendance.manage` · 시급 `wages.manage` · 급여 `payroll.view` · 직원 서류 `staff_documents.view`). 서버 · RLS 둘 다 |
| IP · 기기 | 어드민(owner)만(0-G G1 에서 개발자 갈래 없앰) |
| 보관 | 돈 7년(`money`) · 직원 2년(`staff`) · 시스템 1년(`system`). 돈 기능(판매 캘린더 · 예약 · 근태 · 시급 · 급여)은 사람 · 시스템 모두 7년 |
| 수정 · 삭제 | 불가(정리 함수 · 회사 삭제만 예외) |
| 묶기 | 같은 사람 + 같은 행동 + 같은 대상 종류가 1분 안이면 한 묶음, 또는 같은 `group_key` |
| 열 | 시각 · 누가 · 기능 · 행동 · 대상 · 바뀐 값 |
| 필터 | 기간 · 누가 · 기능 · 결과(성공/실패) · 검색 |
| 정렬 · 넘기기 | 최신 순, keyset 커서(`created_at` + `id`) |
| 내보내기 | 서버에서만, Excel + PDF 함께(`<AdminExportButtons>`) |
| 메뉴 위치 | 왼쪽 메뉴 하단 고정 · 시스템 줄 기본 표시 |
| 손님 메시지 줄(2026-12-07) | 손님 이름이 들어 있어 `guest_messages.view` 도 있어야 보임(민감 줄 목록에 추가, 쌓인 줄도 채움 — `202612070601`) |
| 개인정보 삭제 요청(2026-12-07) | 로그 속 그 손님 이름을 `[redacted]` 표시로 가림 — 회사 대표만, 좁은 DB 예외 하나 + 가린 일 한 줄(이름 없이 줄 수만). 화면(버튼)은 판매 시작 때로 미룸(2026-12-08) — 그전엔 개발자가 함수 실행 |

## 3. 데이터(요약 — 전문은 04 §audit_logs)

기존 `audit_logs` 를 넓혔다(마이그레이션 `202612070101_activity_log_foundation.sql`).

- 새 칸: `actor_kind`(user/system) · `actor_name` · `system_source` · `feature` · `target_label` · `changes`(jsonb 배열
  `{field, subject?, before, after}`) · `summary` · `result`(succeeded/failed) · `error_code` · `required_capability` ·
  `retention_class` · `expires_at` · `ip` · `user_agent` · `group_key`.
- 정책 표 `activity_log_feature_policies` — 앱 목록 `src/config/activity-log-features.ts` 의 DB 사본. 테스트가 둘을 비교한다.
- 넣기 전 트리거 `audit_logs_fill_defaults` — 기능 · 민감 키 · 보관 등급 · 만료 · 시각 · 이름을 **DB 가 정한다**(SQL 함수가 쓰는
  옛 기록도 채워짐, 쓰는 쪽이 보관을 늘리거나 민감 표시를 빼지 못함).
- 고칠 수 없음: 트리거로 UPDATE · DELETE · TRUNCATE 막음 + anon · authenticated · service_role 쓰기 권한 회수. 예외 넷 — 매일 정리 함수
  (만료 줄만) · 회사 삭제 cascade · 사람 삭제 때 `actor_user_id` 만 null(이름은 `actor_name` 에 남음) · **이름 가리기**
  (`redact_activity_log_subject` 가 켜는 트랜잭션 한정 설정일 때 글자 칸 넷만, `202612070601` — §8-1).
- 정리: pg_cron `activity-log-retention` 매일 `50 19 * * *`(UTC = 도쿄 04:50) → `purge_expired_activity_logs(50000)`.

## 4. 기능 목록

`src/config/activity-log-features.ts` — 26개: users · staff_documents · attendance · wages · payroll · linen · daily_report ·
sales_calendar · reservations · guest_messages · tasks · cleaning · checkin · complaints · lost_found · maintenance · orders ·
announcements · board · suggestions · bug_reports · hiring · settings · integrations · account · other.
시스템 출처: beds24 · auto_guide · cron · reservation_job · price_job.

- 보관: **돈 기록(7년)** = attendance · wages · payroll · sales_calendar · **reservations**(수기 예약 · 예약 수정에 금액이 있어서 —
  Beds24 가 남긴 줄도 7년, 2026-12-07 3단계). 그 밖은 사람 2년 · 시스템 1년.
- 민감(따로 권한): staff_documents(`staff_documents.view`) · attendance(`attendance.manage`) · wages(`wages.manage`) ·
  payroll(`payroll.view`) · checkin(`checkin.view`) · hiring(`job_application.read`) · **guest_messages(`guest_messages.view`, 2026-12-07 0601)**.
- 기능을 더하면 **새 마이그레이션으로 정책 표도 맞춘다**(테스트가 0101 + 0501 + 0601 시드를 합쳐 레지스트리와 비교 — 다르면 실패).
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
- 직원 행동은 요청 헤더에서 IP · User-Agent 를 같이 남긴다(보기는 대표만 — 0-G G1). IP 는 `node:net` `isIP()` 로 검사, 아니면 IP 만 버리고 줄은 남긴다.
- 응답 길에 있는 곳(가격 · 최소 숙박 · 손님 답장)은 `logActivityAfterResponse()` — 헤더는 지금 읽고 넣기는 `after()` 로 응답 뒤.
- uuid 가 아닌 대상 id 는 `metadata.target_ref` 로. `changes` 500줄 넘으면 자르고 `metadata.changes_truncated`.
- 건물 이름은 원래(정규) 이름으로 넣고 화면이 번역한다.
- 손님 답장 **본문은 넣지 않는다**(개인정보 · 크기).
- **유라 확인 카드로 한 일(Y6-0, 2026-12-30 구현 · 커밋 전, `202702160102_audit_logs_via.sql`)**: 칸 `via`(`yura` · `yura_undo`, 비어 있으면 사람이 화면에서) ·
  `via_ref`(제안 번호 — 외래 키가 아니라 대화나 제안이 지워져도 남는다). 한 사람은 그 사람 그대로(`actor_kind = user`). 액션은 고치지 않는다 —
  `src/lib/ai-yura/actions/action-context.ts` 의 실행 맥락을 `insertRows` 가 읽어 붙인다(`after()` 안에서도 이어짐). **카드를 누른 회사 · 사람의 직원 줄에만** 붙고 시스템 줄에는 붙지 않는다. 그때만 두 칸과
  `metadata.yura_card`(문구 키 · 제안한 때 · 도구가 고른 칸만)를 보내므로, DB 에 칸이 없어도 보통 기록은 저장된다. 표시(「유라로」 · 필터 · 내보내기)는 §9 「유라로 한 일」.
- 한계: **DB 함수가 직접 넣는 기록에는 `via` 가 붙지 않는다**(앱의 맥락이 닿지 않음). 그런 조작을 유라 도구로 올릴 때 같이 푼다.
- 유라의 묶음 단계를 바꾸면 `guest_ai.yura_bundle_level` 한 줄(`changes`: 묶음마다 `yura_level` 전 → 후).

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
(RLS 와 같은 규칙을 두 번). `activity_log.view` 없으면 `{ ok: false, reason: "forbidden" }`. `ip` · `user_agent` 는 어드민(owner)일 때만 select(0-G G1).
`.or()` 는 한 번만 부른다 — 민감 거르기 · 찾기 · 커서를 `and(or(…),or(…))` 한 식으로(여러 `or=` 가 AND 로 합쳐진다는 동작에 기대지 않음).
커서는 엄격한 ISO 시각 + uuid 만 받는다(`Date.parse` 가 받는 괄호 · 따옴표 글은 null). 찾기 글은 대상 · 행동 키 · 이름에 더해
**보는 사람 언어의 행동 이름**과도 맞춘다(「가격」 → `action.in.("price.change")`).
찾기 성능(2026-12-08): `audit_logs_search_trgm_idx`(GIN trigram · 대상 · 이름 · 행동 키) — 드문 글은 색인으로 바로 찾고(로컬 5만 줄
43.6ms → 0.04ms), 흔한 글 · 1~2글자 글은 최신순 색인으로 50줄에서 멈춘다(1~2ms). 마이그레이션 `202612080101_activity_log_search_trgm.sql`.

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

### 8-1. 손님 이름 보호(2026-12-07, `202612070601_activity_log_guest_privacy.sql`)

- **손님 메시지 줄 = 민감.** 정책 표 · 레지스트리 `guest_messages.requiredCapability = "guest_messages.view"`. 쌓인 줄은 고칠 수 없음 트리거의
  **좁은 예외**로 채운다: 트랜잭션 설정 `foldy.activity_log_policy_fill = 'on'`(마이그레이션 DO 블록만 켜고 끔) + 비어 있던
  `required_capability` 에 값을 넣는 것만(다른 칸 그대로) — 민감 키를 빼거나 바꾸는 데는 못 쓴다. `disable trigger` 는 쓰지 않는다(표 잠금을
  커밋까지 잡아 앱 기록이 멈추므로, DB 감사 2026-12-07).
  읽기(RLS · 서버 `visibleSensitiveCapabilities` · 내보내기)는 정책 목록에서 민감 키를 뽑아 쓰므로 따로 바꾼 곳 없음. 기능 거르기 목록은
  모든 기능을 보이고, 권한 없는 기능을 고르면 빈 목록이다(지금과 같은 규칙).
- **이름 가리기:** `public.redact_activity_log_subject(회사, 이름, 실행한 사람)` — security definer · `search_path = ''` · service_role 만 실행.
  그 회사 줄에서만 이름(대소문자 무시 · 통째/부분)을 `[redacted]` 로 바꾼다: `target_label` · `summary.params` · `changes[].before/after/subject` ·
  `metadata` 글자 값. 바뀐 줄에 `metadata.redacted_at`. **기계 값 키는 건드리지 않는다**(`activity_log_is_machine_key` — `*_id` · `*_ids` ·
  `*_key` · `*_ref` · `*_at` · `*_code` · `id` · `backfill_ref` · `backfilled` · `job_key` · `ym` · `slot` · `trigger` · `source` · `adjust_mode` ·
  `decision`, 어느 깊이든): uuid · 표 이름 · 행동 키가 이름 조각을 품어도 깨지지 않고, 불러오기 키(§10)가 바뀌어 같은 줄 · 가린 이름이 다시
  들어오는 일이 없다. 2자 미만 · 200자 초과 · 제어 문자는 거절, 이미 있던 표시 안은 다시 바꾸지 않는다.
  실행한 사람이 있으면 그 회사 활성 대표여야 한다. 가린 일은 `settings` · `activity_log.redact` 한 줄(바뀐 줄 수만 — `changes[{field:"redacted_rows"}]`).
- 고칠 수 없음 트리거: `foldy.activity_log_redact = 'on'`(트랜잭션 한정, 이 함수만 켬) **그리고** 위 글자 칸 넷 밖이 그대로 **그리고**
  `metadata.backfill_ref` · `backfilled` 가 그대로일 때만 UPDATE 통과.
  service_role · authenticated 는 UPDATE 권한이 없어 설정을 켜도 못 고친다.
- 앱: `src/lib/activity-log-redact.ts`(서버 전용, RPC 호출) · `src/actions/activity-log-redact.ts`(`redactActivityLogSubjectAction` —
  세션 역할 owner + DB 에서 그 회사 활성 대표 멤버십 다시 확인, 아니면 `forbidden`). **화면 없음** — 시안 승인 뒤.
- 그리기: `[redacted]` 는 언어 없는 표시 — `localizeActivityRedaction()` 이 `dictionary.activityLog.redacted`(ko 「(지운 이름)」 · ja
  「（削除済みの名前）」 · en 「(name removed)」)로 바꾼다(대상 · 바뀐 값 · subject · 내보내기).
- 주의: 부분 일치라 짧은 이름(예: 2글자)은 다른 낱말 속 글자도 가린다 — 화면을 만들 때 미리보기(맞는 줄 수 · 예시)를 먼저 보여 줄 것.
  이름이 JSON 안에서 이스케이프되는 글자(`"` · `\`)를 품으면 미리 거르기에서 빠질 수 있다(드묾).
- 다른 기능 줄에도 손님 이름이 있다(예약 · 불만 · 분실물 등) — 이번엔 민감으로 바꾸지 않았다. 가리기 함수는 기능과 상관없이 회사 전체 줄에 적용된다.

- 회사 FK 를 `on delete set null` → `cascade` 로 바꿈(고칠 수 없는 줄에 null 을 쓰지 않으려고). 회사를 지우면 기록도 사라진다.
- 회사 칸 필수는 **넣기 트리거**(`audit_logs_fill_defaults`)가 막는다 — CHECK(`not valid`)는 옛 null 줄을 UPDATE 할 때(사람 · 로그인 계정
  삭제의 FK set null) 다시 검사돼 삭제를 통째로 되돌려서 뺐다. 회사 없는 옛 줄은 그대로 남고 RLS 상 아무에게도 안 보인다.
- **운영 적용 전 확인(잠금):** 이 마이그레이션은 한 트랜잭션에서 표 전체 갱신 몇 번 + 일반(동시 아님) 인덱스를 만든다 → 적용 동안
  `audit_logs` 쓰기가 멈춘다. 먼저 `select count(*) from audit_logs;` · `select count(*) from audit_logs where organization_id is null;`
  로 줄 수를 보고, 많으면 한가한 시간(도쿄 새벽)에 적용한다.
- `created_at` 은 DB 가 `now()` 로 덮는다(옛 시각을 넣을 수 없음). **예외 하나**: 예전 기록 불러오기(§10, 202612070701)만 — 트랜잭션
  설정 `foldy.activity_log_backfill = 'on'` + `metadata.backfilled = true` + 과거 시각일 때 원래 시각을 둔다. 그 설정은
  `backfill_activity_log()`(service_role 전용) 안에서만 켰다 끈다. 앱 · 일반 넣기는 그대로 `now()`.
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

- 왼쪽 메뉴 아래 **문의 · 버그 신고 위**에 고정. `activity_log.view` 없으면 메뉴에 안 보이고, 주소로 들어오면 `AdminNoAccess`.
- 세로 스크롤은 하나(2026-12-08): 표가 따로 스크롤하지 않고 관리자 본문 스크롤(`.adm .content`, 상단 72px 막대 아래)이 맡는다 — 표 머리 ·
  날짜 줄은 그 스크롤에 붙고(top 0 · 34px), 열을 넓혀 표가 넓어지면 본문 스크롤이 가로도 맡는다(표 칸에 `overflow` 를 주면 머리가 안 붙음).
  이 화면에서만 본문 · 오른쪽 패널 스크롤바를 숨긴다(`.adm .content:has(.alg)` — 다른 관리자 화면은 그대로). 「더 보기」 · 끝 표시는 목록 끝.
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
  표 줄은 memo 로 감싸 ↑↓ 로 옮길 때 고른 줄이 바뀐 두 줄만 다시 그린다(`activity-log-table.tsx`, 2026-12-08).
- 오른쪽 패널: 행동 · 시각 · 누가 · 기능 · 대상 · 결과(실패면 오류 코드) · 바뀐 값(20개씩 더 보기) · 「관리 화면 열기」 링크 · IP/기기(대표만,
  조용한 안내 문구) · 「고칠 수 없는 기록」 안내.
- **자세히 더 보기(2026-12-08, 승인 시안)** — PC 패널 · 모바일 칸 · 시트가 같은 부품(`activity-log-detail.tsx`)이라 셋 다 같다.
  - 부제: 회사 시간대로 **초까지**(「2026년 12월 8일 (화) 14:32:07」). 묶음이면 「처음 ~ 마지막」(같은 날이면 끝은 시각만).
    직원 줄은 이름 뒤에 **지금 역할**(「김지우 (매니저)」 — `dictionary.roles`, 회사를 떠났으면 이름만).
  - **예약 묶음**(예약 줄 = `feature === "reservations"`, 대상 = `target_id ?? link_target_id` 중 uuid): 옅은 바탕(#F6F5FA) · 테두리 ·
    왼쪽 막대 없음. 채널 이름(Airbnb 빨강 · Booking 파랑 — 판매 캘린더와 같은 값) · 채널 번호(없으면 Beds24 번호) 크게 + 복사 버튼(44px
    누름 자리) · 「지금: 상태」(예약의 **지금** 상태, 취소는 빨강) · 손님(이름 · 성인 N · 어린이 N) · 객실(보는 사람 언어 건물 이름) ·
    숙박(체크인 → 체크아웃 · N박) · 금액(`last_known_amount`, 회사 통화) · Beds24 번호(채널 번호와 다를 때만, 흐리게). 예약을 못 찾으면
    「예약 정보를 찾을 수 없음」 한 줄. 예약·답장 정보를 읽는 동안 상세 영역 안에만 공통 FoldyLoader를 표시한다.
  - 「기록」 칸: 기능 · 대상 · **보낸 곳**(시스템 줄 — 「Beds24 웹훅 · 예약 상태 변경」, `detail.sourceDetail` + `detail.sourceEvents`) ·
    결과 · 오류 코드(실패) · **보관 기한**(「2033년 12월 8일까지 · 7년」 — `audit_logs.expires_at`, 없으면 만든 시각 + 등급 햇수).
  - 묶음(2줄 이상)이면 「묶인 기록 N줄」: 줄마다 초까지 시각 + 첫 바뀐 칸(또는 대상 · 행동), 5줄 뒤 「N줄 더 보기」.
  - 예약 줄이 판매 캘린더로 가면 링크 글은 「판매 캘린더에서 열기」.
  - **묶음에 서로 다른 예약이 섞이면**(줄마다 uuid 인 `target_id` · `link_target_id` 가 다름, `groupReservationId` = "mixed") 예약 묶음과
    관련 화면 링크를 그리지 않고 묶인 기록 목록만 보인다 — 첫 줄 예약이 묶음 전체를 대표하는 것처럼 보이지 않게.
  - **보낸 답장(2026-12-08)** — 손님 메시지 답장 줄(`feature = guest_messages` · `action = guest_message.reply` · 결과가 실패 아님)은
    예약 묶음과 같은 옅은 바탕 블록 「보낸 답장」을 보인다. **글은 활동 로그에 남기지 않는다** — 자세히를 열 때 메시지함에서 읽는다.
    - 서버(`readReply`, `src/lib/activity-log-detail.ts`): 보는 사람에게 `guest_messages.view` 가 없으면 **키째 빼고 읽지도 않는다**.
      `metadata.outbox_id` 의 발송 큐 줄(`guest_message_outbox`)을 `organization_id = 내 회사` · `conversation_id = 줄의 target_id` ·
      `id = outbox_id` 로 찾는다(다른 회사 · 다른 대화 줄이면 「메시지를 찾을 수 없음」). 글 + 사진이면 같은 `reply_group_id` 줄(최대 30)로
      사진 수 · 묶음 상태를 센다. 번역해 보냈으면(`metadata.translated`) `guest_messages.body_translated`(같은 회사 · 대화 · `outbox_id`)를
      원문으로. 보내는 칸은 받은 글(최대 4,000자, 넘으면 자르고 표시) · 원문(번역했을 때만) · 사진 수 · 상태(보냄 / 보내는 중 / 확인 필요 /
      보내기 실패 — 묶음에 실패 · 취소가 하나라도 있으면 보내기 실패, 그다음 `uncertain` 이 하나라도 있으면 확인 필요(채널 응답을 모름 —
      저절로 풀리지 않아 메시지함처럼 빨강), 모두 보냈으면 보냄, 나머지는 보내는 중) · 시각(다 보냈으면 보낸 시각, 아니면 넣은 시각) · 채널 · 대화 id 뿐 — 원본 응답 등 다른 칸은 없다.
    - 화면: 제목 「보낸 답장」 + 상태(보내는 중 보라 · 확인 필요 · 보내기 실패 빨강), 아래 채널(Airbnb · Booking 브랜드 색) · 시각. 글은 줄바꿈 그대로
      4줄까지, 넘으면 「더 보기 / 접기」. 번역이면 「손님 언어로 바꿔 보냄 · 원문 보기」로 직원이 쓴 원문을 펼친다. 사진만 보냈으면
      「사진만 보냄」, 사진 수 · 잘림 안내는 한 줄. 「대화 열기」 — 기능 설정 `ACTIVITY_FEATURES.guest_messages` 의 `href` 에 `?c=<id>`(PC),
      `mobileHref` 에 `/<id>`(모바일). 원문 칸은 늘 그려 두고 `hidden` 으로 접는다(단추의 `aria-controls` 가 실제 요소를 가리키게, 이름은 보이는
      「손님 언어로 바꿔 보냄」 글로 `aria-labelledby`).
    - 묶음에 답장 줄이 **딱 하나**일 때만 그린다(여러 답장이 묶이면 묶인 기록 목록만). 덧붙임은 그 답장 줄 id 로 묻는다 — 200ms
      기다림 · 50개 기억은 같다. 단 답장이 아직 바뀔 수 있는 결과(보낸 상태가 아님 · 못 찾음)는 기억하지 않는다(`shouldCacheDetailExtras`).
      같은 줄 안에서 묻는 id 가 바뀌면 기억이 있으면 그것을, 없으면 자리 표시부터 다시 그리고 묻는다. `needsDetailExtras` 는 답장 줄이면 시스템 줄이어도 참.
  - **패널 다듬기(2026-12-08)**: 「더 보기」 · 링크 · 복사 · 펼치기 단추는 누름 자리 약 44px(답장 블록의 두 펼치기 단추는 서로 겹치지 않게), 키보드 초점은 2px 보라 고리 하나(글자 단추만 둥글게, 복사 단추는 제 모양), 숫자는 고정폭,
    짧은 글은 `text-wrap: pretty`. 움직임은 원문 펼칠 때 옅게 나타나는 것 하나(움직임 줄이기 설정이면 없음), `transition: all` 없음.
  - **↑↓ 로 빨리 넘길 때**: 서버 액션은 200ms 기다렸다 부르고(그 사이 다른 줄로 가면 취소), 결과는 줄 id 별로 최근 50개 기억한다
    (`DetailExtrasCache`). 역할도 예약도 필요 없는 줄(시스템 줄이면서 예약 줄 아님 · 섞인 예약)은 부르지 않는다(`needsDetailExtras`).
  - 예약 상태 이름이 사전에 없으면 「알 수 없는 상태」(`detail.statusUnknown`). 숙박 날짜는 해가 다르거나 올해가 아니면 연도까지.
    묶인 기록이 회사 날짜로 여러 날에 걸치면 줄 시각 앞에 날짜도.
  - **서버(`loadActivityDetailExtrasAction` → `loadActivityDetailExtras`, `src/lib/activity-log-detail.ts`)**: 패널이 열릴 때 한 번
    부른다. 줄은 `getActivityLog` 로 다시 읽어 `activity_log.view` · 민감 키 · 회사를 같은 규칙으로 확인(못 읽으면 `not_found`, 권한
    없으면 `forbidden` — redirect 없음). 예약 · 멤버십 조회는 늘 `organization_id = 내 회사`. 옛 예약 줄의 예약 찾기는 판매 캘린더 권한이
    없어도 한다(링크는 여전히 권한으로 가린다). **칸 권한은 서버에서 뺀다**: 손님 이름 · 인원 = `ops_admin.access` 또는
    `guest_messages.view`, 금액 = `ops_admin.access`. 원본(`raw_payload`)은 밖으로 나가지 않는다. 순수 도우미는
    `src/lib/activity-log-detail-model.ts`(보관 기한 · 묶인 줄 · 박 수). 패널이 열려 있어도 ↑↓ 로 다음 줄로 넘어간다(입력 칸 · 표 · 패널 본문 안에
  초점이 있으면 가로채지 않음 — 패널 본문은 화살표로 스크롤).
- **값 그리기(화면 · 내보내기 같은 규칙, `activity-log-model.ts`)**: 날 값을 그대로 찍지 않는다 — 예약 상태는 사전
  (`admin.reservationStatusLabels`), 돈은 **회사 통화**(`organizations.currency_code`, `Intl` 통화 표기 — 못 읽으면 숫자만), 참/거짓은
  「예 / 아니요」, 숫자는 묶음 표기, 날짜(`YYYY-MM-DD`)는 보는 사람 언어 날짜. 대상 칸은 구조 정보(`metadata.rooms` · 방 · 손님 ·
  `building_name`)를 사전 · 건물 이름으로 그리고, 없으면 `target_label`(날짜는 바꿔서), 그것도 없으면 대상 종류 이름(`targetTypes`).
  시각은 24시간(`hourCycle: "h23"`).
- **「관리 화면 열기」 주소(`activityRowHref`, `src/config/activity-log-features.ts`, 2026-12-07)**: 기능마다 그 화면(`activityFeatureHref`).
  예약 줄만 다르다 — 보는 사람이 판매 캘린더 권한(`ops_admin.access`)이 있으면 **판매 캘린더**로, 대상 id 가 예약 uuid 면
  `?resv=<id>` 를 붙여 그 예약 옆 패널까지 연다(PC `/admin/ops/calendar` · 모바일 `/mobile/ops/calendar`). uuid 가 없으면(채널 번호만
  있는 Beds24 줄 등) 판매 캘린더만. 권한이 없으면 지금처럼 예약 캘린더(`/admin/calendar` · `/mobile/calendar`). 권한은 페이지 서버가
  `canAccessOpsAdmin(session)` 으로 정해 내려준다(화면에서 정하지 않음) — 패널을 여는 쪽(`loadOpsReservationPlacement`)도 다시 확인한다.
  - **Beds24 취소 줄(2026-12-08)**: 웹훅 취소 결과(`cancelled_existing_rows`)도 취소된 예약 행 id(`reservationId`)를 싣는다 — 그
    Beds24 예약 자기 번호가 맞는 행 먼저, 없으면 첫 행(`pickPrimaryReservationId`, `src/lib/beds24/reservation-lookup.ts`) — 방을 아는
    행이 「(unknown)」 행보다 먼저이고, 바로 뒤 정합성 점검(`finalizeCancelledBookingConsistency`)이 지운 행(`removedIds`)이면 점검이 남긴 행
    (`keptReservationId`)을 쓴다(지워진 id 가 바꿀 수 없는 `target_id` 로 남지 않게). 그래서 새 취소 줄은 `target_id` 가 있다. **그 전 취소 줄**(`target_id` 비고 `metadata.target_ref` · `booking_id` 만)은 저장된 줄을 고치지 않고
    (audit_logs 는 바꿀 수 없다) **읽을 때** 찾는다: 목록 한 페이지 · 한 줄 자세히에서 그런 예약 줄의 번호를 모아 같은 회사
    `reservations` 를 한 번에 조회(`original_reservation_id in (…)`)하고, Beds24 자기 번호 → 방(`metadata.room`)이 맞는 행 하나 순으로
    고른다(옛 줄 번호는 보통 채널 번호라 대개 방으로 가린다). 방 정보가 없으면 같은 번호 행이 하나뿐일 때만. 행이 하나만 남아도 방이 다르면
    (형제 방만 남은 그룹 예약) · 여럿이면 링크 없음 — 다른 방을 열지 않는다. 판매 캘린더 권한(`canAccessOpsAdmin`)이 없으면 찾지 않는다. 결과는 `ActivityLogRow.link_target_id`
    (id 만), `activityRowHref` 는 `target_id ?? link_target_id`. PC 페이지 · 모바일 「더 보기」(`listActivityLogsAction`) 모두
    `listActivityLogs` 를 거쳐 같다(`src/lib/activity-log-query.ts`). 내보내기는 주소가 없어 찾지 않는다.
- **예전 기록에서 불러온 줄(§10)**: 표 행동 칸 끝 · 자세히 부제(시각 · 누가 옆)에 흐린 글자 「예전 기록에서 불러옴」(`ui.backfilled`).
  칩 · 왼쪽 막대 없음. 모바일 자세히 시트도 같은 부품이라 같이 보인다.
- 빈 상태: 거르기 있음 → 「거르기 지우기」 / 첫날(기록 0줄) → 연결(Beds24) · 직원 초대 안내. 오류 → 「다시 시도」.
  회사 시간대를 못 읽으면 도쿄로 대신하지 않고 오류 상태를 보인다.

### 모바일 `/mobile/activity-log`

- 메뉴: 왼쪽 메뉴 아래쪽 고정 자리 — **문의 · 버그 신고 위**. 하단 탭 후보에도 들어간다. 권한 없으면 메뉴에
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

### 유라로 한 일(Y6-0 ③, 2026-12-30 구현 · 커밋 전)
- **배포 순서: `202702160102_audit_logs_via.sql` 을 앱보다 먼저 적용한다.** 목록 · 자세히 · 내보내기 · 유라의 활동 이력 조회가 같은 열 목록(`BASE_COLUMNS`)에서 `via` · `via_ref` 를 읽으므로,
  칸이 없으면 네 곳이 모두 실패한다. 칸 더하기는 옛 앱에 해가 없어 코드로 돌아가는 길은 두지 않았다.
- **표시**: 사람은 그대로 그 직원이고 옆에 흐린 글자 「· 유라로」(되돌리기는 「· 유라로 되돌림」). 폴드 표는 이름 아래 둘째 줄, 폰 · 태블릿 목록은 둘째 줄의 이름 다음.
  방법이 다른 기록은 한 줄로 묶지 않는다. PC 사람 열의 기본 너비는 176px(이 글자가 들어가게), 시각 112px · 바뀐 값 312px.
- **필터 「방법」**: 모든 방법 · 유라로(되돌리기 포함). PC 는 「모든 결과」 다음, 모바일 시트는 「누가」 다음. 주소는 `via=yura`.
  도구 줄이 좁으면(영어 1280 등) 보이는 수와 내보내기가 함께 다음 줄 오른쪽으로 간다.
- **자세히 「유라 확인 카드」**: 도구가 남긴 칸(칸 이름이 `dictionary.activityLog.fields` 에 있는 것만)과 카드가 나온 때(기록과 같은 날이면 시각만). 질문과 대화는 보이지 않고 그 까닭을 한 줄로 적는다.
- **내보내기**: Excel · PDF 모두 「사람 · 시스템」 다음에 「방법」 열.
- **유라 단계 변경 기록**: 기록에는 묶음 키만 남고 화면 · 내보내기가 보는 사람 언어로 그린다. 「대상」 = 바꾼 설정의 줄 이름(`changes` 의 묶음 키에서 셈한다 — 기록 모양은 그대로), 단계는 「사용 안 함 · 조회 · 조회 및 변경 · 중요 작업 포함」.
  한 줄에 든 묶음들이 똑같이 바뀌면 한 번만 보인다(`collapseYuraLevelChanges`). 잇달아 바꿔도 다른 줄이면 한 묶음으로 접지 않는다.
- **자리가 모자랄 때**: 행동 칸은 이름이 먼저 줄어들고 펼치기 · 실패 · 건수 표시는 늘 다 보인다.

## 10. 예전 기록 불러오기(2026-12-07, `202612070701_activity_log_backfill.sql`)

로그가 생기기 전(1~3단계 배포 전)의 직원 행동을 **원본 표에 남은 사람 · 시각**으로 한 번 채운다(사용자 결정 2026-12-07).

- 함수 `public.backfill_activity_log(p_organization_id uuid) returns integer` — SECURITY DEFINER · `search_path = ''` · **service_role 만**
  실행(public/anon/authenticated 회수). 마이그레이션 끝에서 모든 회사에 한 번씩 돈다. 회사마다 `pg_advisory_xact_lock`.
- 모든 줄 `metadata.backfilled = true` + `metadata.backfill_ref`(원본 표:id:행동) — 유일 색인 `audit_logs_backfill_ref_uidx`
  (`organization_id, metadata->>'backfill_ref'` where `metadata ? 'backfill_ref'`) + `insert … on conflict do nothing` 이라 **다시 돌려도 0줄**
  (줄이 많아도 색인으로 바로 찾음 — 예전 `not exists` 훑기는 10만 줄에서 261초였다). 이름 가리기(§8-1)는 이 키를 바꾸지 않아 **가린 뒤
  다시 돌려도 0줄**(가린 이름이 되살아나지 않음). 불러오기 밖의 넣기(앱 · 일반 SQL)는 넣기 트리거가 `backfilled` · `backfill_ref` 를 지운다 —
  불러온 줄 흉내 · 색인 키 선점을 막는다. 가격 줄 키 · 묶음 키는 작업 + 칸 + **바꾼 사람**.
  `created_at` = 원래 일이 일어난 시각(§8 예외). 보관 기한은 정책 그대로(그 시각 기준) — 이미 기한이 지난 일은 넣지 않는다.
- 지금 쓰는 기록과 **같은 행동 키 · 대상 · 바뀐 칸 모양**으로 넣는다(새 키 없음). 시각 값은 회사 시간대(`organizations.timezone`) 벽시계.
  사람(`profiles`)이 없는 원본 · 사람 칸이 빈 원본은 건너뛴다(연차 취소도 `cancelled_by_user_id` 가 있을 때만). 같은 사람 · 행동 · 대상이 ±5분
  안에 이미 실제 기록에 있으면 건너뛴다(겹침 방지). 대상 id 가 없는 일(청소 배정 · 급여 회차 · 자동 보내기)은 대상 종류 + 식별 칸(방 · 날짜 ·
  월 · 회차 · 작업 · 사람)이 모두 같아야 하고, 식별 칸이 작업 키뿐이면 바뀐 값까지 같아야 같은 일로 본다(같은 사람의 다른 방 배정은 건너뛰지 않음).
- 불러오는 원본: 근태 출퇴근(GPS · 고치지 않은 것) · 근태 기록 감사표(만들기 · 고치기 · 무효 · 되살리기 — 시각 전후) · 근태 정정 요청
  (요청 · 승인 · 반려 · 취소) · 연차(신청 · 승인 · 반려 · 취소) · 교통비(제출 · 검토) · 급여 회차 이벤트 · 청소 배정 · 자동화 설정 기록
  (저장 · 켜고 끄기 · 추가 방 · 담당) · 수리 · 발주 · 분실물 · 불만 · 공지 · 게시글(지운 글 제외) · 제안함(만들기 · 상태) · 가격/최소 숙박
  변경(작업 · 사람 · 칸 묶음, 방 · 날짜별 전후 값).
- 불러오지 않는 것(까닭): 할 일(지운 표시 · 묶음 규칙이 따로라 다음에) · 손님 메시지(원본에 행동 사람 기록이 없음) · 시스템(Beds24) 변경 · 발주 상태 변경(바뀐 시각 없음) · 관리자가 대신 낸 연차
  (누가 했는지 모름) · 청소 배정 설정 기록(지금 기록도 남기지 않는 행동) · 작업 · 사람이 없는 가격 기록. 연차 · 교통비는 마지막 상태만
  남아 있어 중간 단계는 없다. 바뀐 값 · IP · 기기는 원본에 없으면 비어 있다 — 화면은 「예전 기록에서 불러옴」 표시로 알린다(§9).
- 넣기 시각 예외: `audit_logs_fill_defaults` 를 다시 만들어(0501 본문 + 예외) 트랜잭션 설정 `foldy.activity_log_backfill = 'on'` 일 때만
  원래 시각을 둔다. 고칠 수 없음 트리거(0601)는 그대로 — 불러온 줄도 고치거나 지울 수 없다.
- **운영 적용 순서 · 잠금:** 0601 을 **먼저 따로 적용 · 커밋**한 뒤 0701(0601 은 표 잠금 없음). 0701 의 유일 색인 만들기는 SHARE 잠금을
  파일이 끝날 때까지 잡아 그동안 로그 넣기(= 앱 기록)가 기다린다 — 운영 줄 수가 작아 몇 초지만 한가한 시간(도쿄 새벽)에. 더 줄이려면 마지막
  `select backfill_activity_log(…)` 줄을 빼고 적용 · 커밋한 뒤 그 줄만 따로 돌린다.
- 되돌리기: 불러온 줄은 지울 수 없게 막혀 있다. 꼭 빼야 하면 트리거를 잠깐 끄고 `metadata->>'backfilled' = 'true'` 줄을 지우는 SQL
  (마이그레이션 머리 주석) — 운영에서는 허락 뒤에만.
- 로컬 확인(2026-12-07): Demo 회사 3줄 · Second Stay 0줄. 시험 데이터(트랜잭션 뒤 되돌림)로 28줄 → 다시 돌리기 0줄 · 다른 회사 1줄만 ·
  빈 회사 0줄, 시각 = 원본 시각, 보관 7년/2년, UPDATE 막힘, authenticated 실행 거부, 끝난 뒤 설정 off.
  DB 감사 반영 뒤 다시(2026-12-07, 되돌림): 첫 실행 27줄(같은 급여 회차 실제 기록이 있어 1줄 건너뜀 · 같은 사람의 다른 방 배정은 들어감) → 다시 0줄 →
  uuid 조각 · 방 이름 가리기 뒤 다시 0줄(backfill_ref 그대로) · 일반 넣기의 `backfilled` · `backfill_ref` 지워짐 · UPDATE · DELETE 막힘 · 가리기 길로
  `backfill_ref` 바꾸기 막힘 · 민감 키 채우기 예외는 null → 값만(빼기 · 다른 칸 같이 막힘).
- **알고 두는 낮은 문제 2개(2026-12-07 재감사, 그대로 두기로 결정):**
  1. 청소 배정 ±5분 겹침 거르기 — 불러오기는 방 이름을 `property_name || ' ' || room_label` 로, 실시간 기록은 `sessionRoomLabel` 로 만든다.
     형식이 다르면 적용 당일 같은 배정이 두 줄로 보일 수 있다(영향은 적용 당일 하루치뿐).
  2. 민감 키 채우기 예외(0601) 는 빈 `required_capability` 에 아무 값이나 넣을 수 있다 — 표 주인(postgres)만 가능하고 결과는 「덜 보임」 쪽.
     좁히려면 정책 표의 값만 허용하게 바꾼다.

## 0-G G1 — 운영자 해제 기록 (2026-12-08)

- 행동 `member.platform_operator_off`(기능 `users`) — 운영자 이전 ② SQL(`scripts/dev/0g-move-operators-2-deactivate.sql`)이 끈 운영자마다,
  그 사람이 활성 멤버인 회사에 한 줄. 누가 = 남길 운영자(SQL 의 `keep_user_id`), 대상 = 끈 사람. 앱 화면에서 쓰는 행동이 아니라 SQL 로만 생긴다.

## 0-G G3 — 지원 보기 화면 기록 (2026-12-09)

- 기능 `platform_access`(보관 등급 `staff`, 필요 권한 없음 — `src/config/activity-log-features.ts`) · 행동 `platform_access.view`.
  문구: ko 「Foldy 지원 접근」 · 「Foldy 지원 화면 보기」, ja · en 함께(`src/lib/i18n.ts`).
- 운영자가 지원 보기(읽기 전용 비상 접근)로 그 회사 `/admin` · `/mobile` 화면을 열 때마다 한 줄. 미들웨어가 `current_platform_access(org)` 로
  쿠키의 승인 id · 만료를 다시 확인한 뒤 `logSupportScreenView`(`src/lib/support-mode.ts`)가 **운영자 본인 사용자 클라이언트로** RPC
  `log_platform_access_view` 를 부른다(service 키로 `audit_logs` 에 직접 넣지 않음 — authenticated 직접 넣기는 42501). 미리 받기 요청은 뺌,
  실패해도 화면은 막지 않음(던지지 않고 false).
- 앱이 넘기는 값: 대상 종류 = 주소 첫 칸(없으면 `home`, `supportScreenTarget`), 주소 = 검색어 뺀 경로(300자까지), 표면(admin · mobile).
  묶음 키 `platform_access:<승인>:<UTC 분>` · metadata `{ grant_id, surface, path }` 는 DB 가 채운다 — 같은 분 안 새로고침은 한 묶음.
- 「누가」 표시(Q9): DB 는 `actor_name` 에 운영자 이름만 넣고 metadata 에 `actor_kind: "foldy_support"` 표시를 남긴다. 표 · 상세 · 모바일 · 내보내기는
  모두 `activityActorText`(`src/lib/activity-log-model.ts`) 하나로 그리고, 표시가 있으면 i18n `activityLog.foldySupportActor`
  (ko 「Foldy 운영팀 · {name}」 · ja 「Foldy 運営チーム · {name}」 · en 「Foldy support · {name}」, 이름이 없으면 `foldySupportTeam`)로 — 회사 직원으로 안 보이게.
  `audit_logs.actor_kind` 칸은 `user` 그대로라 반드시 metadata 키를 본다. 대상이 운영자인 줄(view 를 뺀 `platform_access.*`)은 `metadata.target_kind = "foldy_support"`
  → `activityTargetText` 가 같은 틀로 그린다(`ActivityTextContext.foldySupport`).
  테스트 `src/lib/__tests__/activity-log-actor.test.ts`.
- DB 정책 표 시드(`platform_access` 줄, staff · 필요 권한 없음)는 `202612100101_g3_platform_access_grants.sql` — 레지스트리 대조 테스트(`activity-log-model.test.ts`)의 MIGRATIONS 에 넣음.
- DB 가 쓰는 줄(운영 반영 끝 2026-12-09): 요청 · 결정 · 닫기 함수가 `platform_access.requested` · `approved` · `rejected` · `closed`(재요청 때 지난 줄은 `expired`) 한 줄씩
  (행동 키는 `platform_access.rejected`, grant 의 `status` 값은 `denied` — 둘은 다른 이름이다),
  화면 한 줄은 RPC `log_platform_access_view(target_organization_id, access_grant_id, screen_path, screen_kind, screen_surface)` → boolean
  (운영자 본인 세션 · grant 가 본인 · 그 회사 · 승인 · 만료 전 · 안 닫힘일 때만 넣고 true).
  DB 입력 확인(R3): 경로는 `/admin` · `/mobile` 아래 · 300자 이하(넘으면 거부) · 글자 `[A-Za-z0-9._~/-]` 만(검색어 · `#` · `%` 인코딩 없음), 표면 = 경로 첫 칸, 대상 종류는 허용 목록(`src/app/admin` · `src/app/mobile` 첫 폴더 + `home`
  — 새 화면 폴더를 만들면 `0106` 목록에도 더함, 가드 테스트가 대조)이 아니면 false · 기록 없음. **같은 grant + 경로는 10분에 한 줄**(DB 가 막음 — advisory 잠금 + 부분 색인,
  이미 있으면 넣지 않고 true). 앱의 서버 메모리 중복 막기(인스턴스마다)는 그 앞 단계로 그대로 둔다. 작성자 이름 `actor_name` = 운영자 이름(표시는 위 「누가」 표시 규칙),
  묶음 키 · 대상 칸 · metadata 는 DB 가 채운다(위 줄 모양과 같음). 보관은 정책 표 그대로(staff 2년) — 단 `expired` 줄은 작성자가 없어(`actor_user_id` null) 시스템 줄로 분류돼 1년(의도). 운영자는 자기 grant 의 기록만 읽는다(05 「0-G G3」).
