# 24a. 알림 카탈로그 — 사건 · 받는 사람 · 채널 (N0 확정안)

> 상태: **N0 카탈로그 초안(2026-12-10) — 문서만, 구현 전.** 기준 계획은 `24-notification-batch-plan.md`, 결정은 24 §9.
> 바탕: origin/main `f78436fe` 코드 조사(알림 · 크론 · Slack · Beds24 웹훅 · 활동 로그 키) + 0-J 단계 판정(`17f`, J3 까지 운영 반영).
> **J3c(작업 트리 `pms-0j3c`, 커밋 전)** 와 **J4(RLS)** 결과에 따라 바뀔 수 있는 줄은 「⚠ 0-J」로 표시했다 — 0-J 끝나면 다시 맞춘다.

## 1. 공통 규칙 (엔진 ② — 모든 줄에 적용)

- **받는 사람 = 그 회사 활성 멤버 ∩ 단계 표에 그 권한 키가 있는 사람(`tierCan`) ∩ 범위.** 역할 이름 · 사람 이름 · 건물 · 시각을 코드에 박지 않는다.
- **플랫폼 운영자 · 지원 보기 세션은 늘 뺀다.** 지금은 판정이 둘로 갈려 있다 — TS `memberIdsWithCapability`
  (`src/lib/capabilities-server.ts:96`, `attendance-review.ts:77` 도 이것을 부름)는 운영자를 **넣고**, SQL `checkin.member_can_receive`
  (`checkin.notify_staff` 가 씀, J3 `202612140101`)는 **뺀다** → 단계 N1 에서 하나로(뺌).
- 이 문서의 「N3 · N4 …」는 **24 §9 결정 번호**, 「단계 N1 · N2 …」는 **24 §8 묶음 번호**다.
- **민감 기능은 받는 사람도 그 키가 있어야 한다**(문서 57 §민감 기능): `attendance.manage` · `staff_documents.view` · `checkin.view` ·
  `guest_messages.view` · `payroll.view` · `wages.manage` · `job_application.read`. 푸시 · 잠금 화면 글자도 이 기준.
- **범위 「건물별 줄이기」**: 사람 ↔ 건물을 잇는 표가 지금 없다(`cleaning_fixed_staff` 는 청소 전용 · 글자 연결). 새 회사 데이터 표
  `notification_scopes`(가칭: 회사 · 사건 묶음 · 사람 · 건물 null) — **받는 사람을 줄이기만 하고 권한을 넓히지 않는다**(늘 권한 키와 교집합).
  줄이 없으면 「전체」 → 빈 회사도 그대로 동작.
- **근무 중(E2)** = 오늘 출근 찍고 퇴근 안 찍은 사람 → 없으면 오늘 근무 예정(청소 배정 · 근무 조건 `work_conditions`). 날짜는 회사 시간대.
- **조용한 시간(N4)** = 회사 기본값 없음, **개인 설정만**. 조용한 시간인 사람에게는 앱 안 알림만 쌓고 푸시는 보내지 않는다.
  잠금 알림(N3)은 근무 시간 안에서는 개인 조용한 시간에도 울린다. 근무 외 시간은 24 P1(회사 설정, 기본 푸시 안 함).
- **출처**: 활동 로그(`audit_logs`, 키 목록 `src/config/activity-log-features.ts:128` `ACTIVITY_ACTIONS`) 한 줄 → 엔진. 로그 줄에는
  대상 직원 · 건물 칸이 없다(`target_id` · `target_label` · `metadata` 로 풀어야 함) → **키별 「받는 사람 풀기」 매핑을 카탈로그 코드에 둔다.**
  로그에 없는 「상태 감지」 사건(넘김 · 만료 · 끊김 · 손님 메시지 도착)은 크론 · 웹훅에서 **새 시스템 로그 줄을 먼저 쓰고** 같은 길로 보낸다.
- **채널**: 앱 안(`notifications`) · 웹 푸시 · Expo 푸시(RN R3) · Slack(0-I 받는 곳, 회사 공용 소식만). **메일은 이번 일괄에서 뺀다(N8)** — 52 · 55 구현 때.

## 2. ★ 급한 알림 — 확인 → 다음 사람 (역할 이름 없이)

| 단계 | 누구 | 넘어가는 때 |
| --- | --- | --- |
| ① | 근무 중 ∩ 권한 ∩ 범위 | 0명이면 바로 ② |
| ② | 권한 ∩ 범위 전원 중 **①에서 아직 안 받은 사람만**(①에서 받은 사람은 다시 울리지 않음 · 줄 중복 없음). 조용한 시간인 사람은 앱 안만, 잠금 알림은 울림 | ①에서 E1 분 지나도 확인 없음 · 채널 계산(조용한 시간 · P2 · 개인 푸시 끔 · 근무 중만) 뒤 푸시로 닿을 사람이 0명이면 바로 ③ |
| ③ | 어드민 단계(운영자 아님) | ②에서 E1 분 |

- E1 기본(회사 설정): 직원 호출 1분 · 긴급 수리 10분 · **손님 메시지(답 없음 · AI 넘김)는 처음부터 5분에 ② · 15분에 ③**(2026-12-13 사용자 결정, 문서 51 §12-5 — 손님이 답을 기다리는 일이라 30분은 김). 손님 메시지 두 사건만 단계마다 분이 다르다(①→② 5분 · ②→③ 10분) — 엔진은 사건별 「단계별 분」을 받을 수 있어야 한다.
- **근무 외 시간(24 P1)**: 회사 설정 「근무 외 시간 급한 알림」 기본 = 푸시 안 함 · 앱 안 + 아침 요약. 「근무 외에도 푸시」로 켠 회사만 위 순서대로.
  근무 시간 = 회사 근무 조건 · 오늘 근무 예정 기준(회사 시간대).
- 한 명이 「확인」하면 끝 → 다른 사람 줄은 「OO님이 처리 중」. 열린 사건은 회사마다 키 하나(`notification_acks` 부분 고유) · 단계는 보낸 뒤에만 조건부로 넘김(한 번만, 보내기 실패면 다음 틱에 다시).
  **넘기기 실패 상한(2026-12-11)**: 같은 단계 보내기가 실패할 때마다 `step_attempts` +1 · 다음 시도를 1 · 2 · 3 · 4분 뒤로(`retry_at`, `notification_escalation_failed`). **5번**(대기열 다시 보내기 상한과 같은 수)이면 실패한 받는 사람은 건너뛰고 다음 단계로 넘긴다 — 보내기 자체가 계속 실패해도 단계 표대로(② 다음 ③) 넘겨 어드민 단계가 막히지 않는다. 그렇게 건너뛸 때 **이번 단계에서 실제로 받은 사람이 0명**이면 다음 단계를 기다리지 않고 다음 틱에 바로 넘긴다(「푸시 닿는 사람 0명이면 바로 ③」과 같은 규칙, `notification_advance_escalation` 의 `p_due_now`).
  **보내기 결과(2026-12-11)**: `enqueueNotification`(`src/lib/notifications/enqueue.ts`)은 `skipped`(`unknown_event` · `no_storage` · `suppressed` = 회사가 끔 · `duplicate_incident`) · `failed`(`insert_failed` — 아무에게도 안 들어갔고 이미 받은 사람도 없이 DB 쓰기 오류만) · `queued`(`created` · `failed` 일부 실패 · `pushQueued` · `pushFailed` 푸시 대기열 쓰기 실패)를 돌려준다. **DB 오류는 끔으로 보지 않는다** — 넘기기는 `failed` 를 실패 횟수 +1 로 다루고 사건을 닫지 않는다. 사용량은 들어간 줄만 센다. 예전 경로 `createNotification` 도 `failed`(중복 23505 와 구분)를 돌려주고, 퇴근 미등록 크론은 `remindersFailed` 로 따로 센다. 로그는 사건 키 · 오류 코드만(받는 사람 id · dedupe 키 · 내용 없음).
  **푸시 대기열 쓰기 실패(2026-12-11)**: 넘기기는 `pushFailed > 0` 도 실패로 센다(실패 횟수 +1 · 단계 유지 · 다시 시도). 다시 시도에서 알림 줄이 이미 있으면(23505) 그 줄 id 로 푸시 줄을 다시 넣는다 — `notification_deliveries` 는 `(notification_id, channel)` 고유라 upsert(`ignoreDuplicates`)로 이미 있는 줄은 건너뛰어 두 번 보내지 않는다. 사건 밖 중복은 건드리지 않는다. 한도(5번)에서 푸시 줄을 하나도 못 썼으면 「② 푸시 닿은 사람 0명」과 같이 다음 단계를 바로. 버그 신고 알림(`notifyBugReportCreated`)은 실패 결과를 키 · 수만 로그로 남기고, 재류카드 만료 크론은 응답에 `failed` 를 넣는다.
  **동시 틱(2026-12-11)**: `notification_due_escalations` 는 집는 순간 줄을 잠그고(`FOR UPDATE SKIP LOCKED`) `retry_at` 을 2분 뒤로 짧게 점유한다 — 크론 두 개가 겹쳐도 같은 사건은 한쪽만 받는다(실패 두 번 세기 · 두 번 보내기 없음). 성공이면 advance 가 점유를 풀고, 실패면 실패 기록이 다음 시도 시각을 다시 정한다. 앱이 도중에 죽으면 2분 뒤 다시 집힌다.
  사건 키 기본 = `<사건 키>:<원본 id>`(호출 · 수리 건 하나) — 같은 원본을 다시 보내면 같은 사건(일부만 들어간 뒤 다시 부르면 이어 씀). 확인(또는 시스템 닫기) 뒤 같은 키가 다시 오면 새 사건으로 처음부터.
  **사건 닫기(2026-12-11)**: ① 넘기기가 끝난(다음 단계 없음) 열린 사건에 같은 키의 새 급한 알림이 오면 — **단계와 상관없이**(③ 까지 갔든, ① 에서 끝난 근무 외 등이든) — 엔진이 그 사건을 시스템 닫기 하고 새 사건으로 다시 울린다(조용히 버리지 않음). 아직 넘기는 중(다음 단계 있음)인 사건만 중복으로 본다. ② 원인이 해결되면(수리 완료 · 호출 처리 등) 원본 코드가 `closeNotificationIncident(service, { organizationId, eventKey, sourceId })`(`src/lib/notifications/enqueue.ts`, 서비스 롤 · 그 회사 열린 사건만 · 확인한 사람 없음)를 부른다 — 넘기기가 멈춘다. 원본마다 부르는 곳은 그 원본을 붙이는 단계(N3 등)에서 단다. 같은 원본이 다시 오지 않으면 ② · 확인 · 보관 정리(N10, 90일)로 닫힌다.
- **밤 출동 담당을 따로 지정하지 않는다**(2026-12-10 사용자: 밤에는 CS 담당자가 OTA · 메시지 앱으로 출동 직원에게 직접 연락).
  근무 시간 안에서 근무 중 0명이면 ②로 바로 간다. 어드민은 마지막 어드민 보호(J3c)로 늘 1명 이상 ⚠ 0-J.

## 3. 카탈로그

열: **키** · **받는 사람(권한 키)** · **범위** · **근무 중 먼저** · **기본 채널** · **끌 수 있음**(🔒 = 잠금, N3) · **★ 급함** ·
**출처**(로그 키 / 크론 / 웹훅 — 「새 로그」 = 지금 활동 로그에 없음) · **문서** · 빈 회사 · 메모.

### 3-1. 1순위 — 기본 켜짐 · 푸시

| 키 | 받는 사람 | 범위 | 근무 중 | 채널 | 끄기 | ★ | 출처 | 문서 | 빈 회사 · 메모 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `checkin.staff_call` | `checkin.call` | 전체 → 건물별 줄이기 | O | 푸시 + 앱 안 | 🔒 | ★ 1분 | **새 로그** `checkin.call_created`(지금은 `call_accept` · `call_end` 만) · `checkin.notify_staff` | 43 · 46 · 54 | 기기 없으면 안 생김. 지금은 SQL `checkin.notify_staff`(셀프 체크인 앱)가 앱 안 알림 `checkin_staff_call` 을 직접 만든다 — **호출 순간 바로 푸시로 지금 연결 — 확정**(24 E7, 2026-12-15 · 크론 안 기다림). **연결 묶음 2 구현(2026-12-15, 커밋 전 · 운영 미적용)**: `notify_staff` 끝에서 DB 가 pg_net 으로 `/api/notifications/push-now` 를 부른다(`notification_push_now`, Vault 크론 토큰 — 커밋 뒤 보내 앱 안 줄이 먼저 있음). 라우트는 그 앱 안 줄을 **입양**해(새 줄 없음, `notification_adopt_row`) 같은 받는 사람(`member_can_receive` 결과)에게 푸시만 붙이고 바로 한 번 보낸다. 사건 키 `checkin.staff_call:<호출>`(두 번 불려도 한 사건) · 닫기 = 호출 상태가 ringing 을 벗어나면 DB 트리거(`staff_calls_close_notification_incident` — 받음 · 끝 · 놓침 모두), 넣기 전에 끝났으면 넣지 않고 넣는 사이 끝났으면 바로 닫음. 트리거는 닫기가 실패해도 호출 상태 바꾸기를 막지 않는다(sqlstate 만 경고). **넘기기(② · ③)도 처음 받은 사람 안에서** — 사건 줄 context 에 받는 사람을 남겨 카탈로그로 다시 계산하지 않는다(③ 은 엔진 규칙대로 회원 중 어드민 단계 전원이 더해짐). **pg_net · 라우트가 실패하면** 매분 보내기 라우트 첫 단계가 5분 안의 입양 안 된 줄을 다시 집는다(`notification_push_now_pending` — 사건 줄 없음 · 호출은 아직 울리는 중 · 키는 엄격한 uuid 형식만). 회사가 끔 등으로 넣을 게 없으면 원래 줄에 `pushNowSkipped` 표시를 남겨 매분 다시 집지 않는다. **근무 외 받는 사람 — 결정(2026-12-16 사용자 승인, 커밋 전 · 운영 미적용)**: 근무 외(출근자 0명 AND 회사 근무 시간 창 밖 — 엔진 `inWorkHours` 와 같은 판정)에는 회사 「근무 외 급한 알림」 설정(`offHoursUrgent`)과 상관없이 **회사가 고른 사람(0~N명)에게만 푸시**(카탈로그 `offHoursOnCall`). 비우면 `checkin.call` 권한이 있는 **어드민 단계 전원**. 고른 사람이 권한을 잃었거나 회사를 떠났으면 보낼 때 조용히 빠지고, 아무도 안 남으면 어드민 단계. ② 부터 시작(고른 사람 안에서) · 푸시가 아무에게도 안 닿으면 ③ 은 기존대로 어드민 단계를 더한다. 당번은 잠금 알림처럼 조용한 시간 · 잠깐 끄기를 뚫는다. 근무 시간 안의 동작 · 다른 급한 알림은 그대로. 목록 = 표 `notification_off_hours_recipients`(`202701060101`) · 고르기 = 대시보드 회사 알림 설정의 이 줄(`automation.manage`). 즉시 푸시 입양 · 매분 다시 집기 · 넘기기 모두 같은 `planRecipients` 를 거쳐 목록이 반영된다(SQL 은 그대로 — 고르지 않은 줄 주인의 앱 안 줄은 입양되지 않은 채 남음, 이전 근무 외 동작과 같음). `checkin.staff_check` 는 적용 안 함(서류 확인 — 손님이 문 앞에서 기다리지 않음). `checkin.call_missed`(앱 안만)는 이미 닫힌 뒤라 겹치지 않음. 글은 원래 payload(건물 키)만 — 손님 개인정보 없음 |
| `checkin.staff_check` | `checkin.view` | 같음 | O | 푸시 | 가능 | ★ 1분 | **새 로그** | 43 · 44 | 셀프 체크인 앱 `kiosk/complete` 가 `checkin.notify_staff` 로 앱 안 알림만 만든다 — **연결 묶음 2 구현(2026-12-15, 커밋 전 · 운영 미적용)**: staff_call 과 같은 길(사건 키 `checkin.staff_check:<체류>` — payload 에 `callId` 가 있어도 즉시 푸시 원본은 늘 체류라 앱이 넣는 키와 맞음). **받는 사람 = `checkin.view`(2026-12-15 독립 검사 뒤 카탈로그를 SQL · 앱 호출과 맞춤 — 예전 표기 `checkin.call`)**. **한계**: 닫는 원본이 없어 확인 버튼 · ③ 끝까지 넘어감 |
| `checkin.device_offline` | `checkin.manage` ∪ `checkin.call` | 전체 | O | 푸시 | 가능 | — | **새 크론**(기기 신호 끊김) + 새 로그 | 54 | 기기 0대면 안 생김. **연결 묶음 2 구현(2026-12-15, 커밋 전 · 운영 미적용)**: 매분 보내기 라우트 단계(틱 함수가 후보 · 되살아남이 있을 때만 부름) — 등록 산 기기 중 마지막 핑 15분~24시간 전 · 이번 끊김 미발송(`checkin.devices.offline_notified_at`)이면 한 번(키 `checkin_device_offline:<기기>:<마지막 핑 ms>`, 저장 `checkin_device_activity`), 넣은 뒤(끔 · 0명이어도) 표시, 실패면 다음 틱. 닫기는 기기 기준(`notification_device_offline_recover`, 후보보다 먼저): 마지막 핑보다 앞선 안 읽은 끊김 알림(7일 안)을 모두 닫고 지난 표시를 지움 — 되살아남 · 표시 찍기와 핑 엇갈림 · 또 끊김(예전 알림을 닫은 뒤 새 알림)이 같은 길, 등록 끊으면 전부 닫음. 글 = 기기 이름 · 건물. **한계**: 24시간 넘게 꺼진 채 배포된 기기는 울리지 않음 · 회사 단위 「셀프 체크인 끔」 칸이 없어(`organization_features` 에 키 없음) 기능을 안 쓰는 회사도 기기가 있으면 후보 — 지금 빼는 길은 회사 알림 설정 끔 · 등록 끊음 · 비활성 회사(새 기능 키는 사용자 결정 대기) |
| `guest_message.new` | `guest_messages.reply` ∩ `guest_messages.view` | 전체 | O(근무 중만 푸시, 나머지 앱 안) | 푸시 — **대화 하나에 한 번**(24 P3) | 가능 | — (답 없으면 아래로) | **새 로그**(웹훅 적재 `webhook-ingest`) — **연결 묶음 1 구현(2026-12-15, 운영 반영(9e223750, 마이그레이션 202701020101))**: `store.ts` 적용 RPC 뒤, 「답장 대기」로 **들어올 때** 한 번(키 `guest_message_new:<대화>:<받기 전 마지막 메시지 ms | initial>` — 같은 대기 창의 여러 메시지 · 동시 웹훅도 한 번) · 넘긴 일에 맡은 사람이 있으면 그 사람에게만 넘긴 일 하나에 한 번(E5, 키 `guest_message_new:handoff:<id>`, 맡은 사람이 후보가 아니면 원래 받는 사람) | 47 · 51 | 연동 없으면 안 생김 |
| `guest_message.stalled` | `guest_messages.reply` | 전체 | O | 푸시 | 가능 | ★ 5분 · 15분 | **새 크론**(1분마다) — 시작 기준 **손님 마지막 메시지 뒤 10분**(회사 설정, 24 E4). ※ `stall_hours` 는 「받는 통로 멈춤」이라 다른 값. **연결 묶음 1 구현(2026-12-15, 운영 반영(9e223750, 마이그레이션 202701020101))**: 매분 보내기 라우트 맨 앞 단계가 DB 후보 함수 `notification_guest_stalled_candidates`(답장 대기 또는 끝난 미룸 · 손님 뒤 답장 없음 · 회사 `trigger_minutes` 기본 10 · 보는 기간 기준 + 24시간)로 사건을 연다 — 사건 키 `guest_message.stalled:<대화>:<마지막 직원 답장 ms | initial>[:s<미룸 끝 ms>]` = 답장 창 하나에 한 사건. 대기 한 번에 한 번(P3): `guest_conversations.waiting_since`(대기 시작, 상태 트리거) 뒤에 만든 사건 줄(열림 · 확인 · 닫힘)이 있으면 후보에서 뺀다 — 손님이 더 보내도 · 확인만 누르고 답하지 않아도 · 끝난 미룸이 울린 뒤 손님이 써서 `:s` 가 빠져도 다시 안 울림, 처리 끝 뒤 다시 씀 · 미룸이 처음 끝남은 새 대기라 울림. 연 뒤 다시 읽어 그새 답했으면 바로 닫고, 지난 창 키로 남은 열린 사건은 새로 열기 전에 닫는다. 닫기: 직원 답장이 실제로 나감(발송 성공 `linkSentMessage`, 자동 안내 제외 — 큐에 넣기만 해서는 닫지 않음: 발송 실패 · 발송 꺼짐이면 대화가 그대로 대기라 다시 울려야 함) · 처리 끝 · 미룸 · 웹훅 · 과거 가져오기 답장으로 done 이 됨(받기 전 상태와 관계없이 — 끝난 미룸 · 외부 채널 답장 포함) · 웹훅 상태가 대기 밖으로. **회사 화면(4a, 2026-12-16, 커밋 전)**: 설정 › 알림 › 회사 설정 줄 「알리기 시작」 5 · 10(추천) · 15 · 30 · 60분 — 저장 `trigger_minutes`(추천 · 되돌리기 = null), 급한 단계(5 · 10분)는 사건이 열린 뒤부터라 그대로 | 47 | 같음 |
| `guest_message.ai_handoff` | `guest_messages.reply` | 전체 | O | 푸시 | 가능 | ★ 5분 · 15분 | **새 로그**(`ai_handoffs`, 22 손님 메시지 갈래) | 49 · 51 | AI 미사용 회사는 안 생김 |
| `guest_ai.paused_reminder` | 회사 전체 AI 끄기 권한자(매니저 단계 이상, 새 키 — 51 §12-5) | 전체 | — | 푸시 + 앱 안 | 가능 | — | **새 크론**(회사 전체 AI 가 꺼진 채 4시간 · 그 뒤 4시간마다, 회사 설정) + 끄기 · 켜기 감사 로그(F8) | 51 | AI 를 켠 적 없는 회사는 안 생김 · 다시 켜면 멈춤 |
| `reservation.same_day_new` · `reservation.same_day_cancel` · `reservation.checkin_date_changed` | `cleaning.assign` ∪ `ops_calendar.write` | 전체(건물 따라가기로 좁힘) | O | 푸시 | 가능 | — | `reservation.created/updated/cancelled`(Beds24) · `reservation.manual_create/edit/move/cancel` + 회사 시간대로 「당일」 계산 | 15 · 33 · 37 | 수기 예약만으로도 동작. Slack `same_day_alert` · `cancel_alert`(자동화 36)는 회사 채널용으로 따로 유지. **연결 묶음 2 구현(2026-12-15, 커밋 전 · 운영 미적용)**: `processBeds24WebhookBooking`(웹훅 · 수기 만들기 · 고치기 · 옮기기가 모두 지남)이 실제로 바뀐 배달 뒤 응답 다음에, 수기 취소는 `submitReservationCancel` 이 우리 표를 바꾼 뒤(뒤따르는 웹훅엔 바뀐 게 없어서) 부른다. 「당일」 = 회사 시간대 오늘: 새 · 취소 = 체크인 날짜가 오늘, 체크인 날짜 바뀜 = 전이나 뒤가 오늘. 키 `reservation_same_day_new:<예약>` · `reservation_same_day_cancel:<예약>` · `reservation_checkin_date_changed:<예약>:<전>:<뒤>`(같은 사람 두 번은 엔진이 막음) · 저장 `reservation_activity` · 건물 범위 = 예약 건물 · 수기 예약은 바꾼 사람 뺌 · 문의 · 요청 제외(**문의 · 요청 → 확정으로 바뀐 배달은 「새 예약」** — 저장돼 있던 Beds24 상태로 판정, 바뀐 칸이 없어도 울림 · 키가 예약마다 하나라 두 번 안 울림 · **확정된 적 없는 문의 · 요청이 거절 · 만료(취소)되면 당일 취소 알림 없음**, 활동 로그는 남음) · 글에 손님 이름 없음. 매일 정합의 「확인 못 함」 다시 읽기(`unverified-recheck.ts`)도 같은 함수를 지난다 — 실제로 바뀐 배달만. 폴링 · 백필은 부르지 않음 |
| `cleaning.assignment_changed` | 당사자(배정된 사람) + 방 취소면 `cleaning.assign` | 당사자 | — | 푸시 | 가능 | — | `cleaning_assign.assign/unassign/reassign/cancel_day/cancel_request_accept/cancel_request_reject` | 37 | 배정 0건이면 안 생김. **연결 묶음 2 구현(2026-12-15, 커밋 전 · 운영 미적용)**: 방 넣기 · 빼기(`cleaning-assign-room.ts`) · 하루 취소 · 취소 요청 수락(같은 함수) · 거절(`cleaning-assign-shift.ts`) · 옮기기(PC `reassignRoomsBody` — 받은 방이 있으면 「나에게 옮겨짐」, 빠지기만 했으면 「다른 사람에게」) 뒤 당사자 한 사람(건물로 줄이지 않음, 바꾼 사람 본인 뺌, 회사 시간대로 지난 날짜 뺌). 키는 바뀔 때마다 새로(`cleaning_assignment_changed:<종류>:<날짜>:<방|day>:<ms>`), 저장 `cleaning_activity`. **빈 곳 닫음(2026-12-16, 커밋 전 · 운영 미적용)**: ① 일괄 배정 — 제안대로 넣기 · 달 적용 · 방 추가(사람 함께)는 새로 들어간 줄만 **사람마다 하나**(`assignedNotices` — 방마다 · 날마다 보내지 않음, 달 적용은 첫날 ~ 마지막 날 `lastWorkDate` · 방 수는 서로 다른 방만(한 방 20일 = 1곳), 글은 기존 날짜 범위 문구). ② 예약 취소 — Beds24 웹훅(확정됐던 예약의 실제 취소 배달) · 수기 취소 뒤 `scheduleCleaningRoomCancelled` 가 그 예약의 퇴실 날(회사 시간대 오늘 이후) 그 방에 배정된 사람이 있고 그날 목록에서 방이 사라졌으면 배정된 사람마다 `room_cancelled`(+ 건물 범위 `cleaning.assign`) · 키 끝은 예약 id(웹훅 · 수기가 둘 다 와도 한 번 — 같은 예약을 취소 → 되살림 → 다시 취소해도 두 번째는 안 울림, **의도**: 같은 예약의 되풀이 취소로 같은 사람을 다시 울리지 않음). 방 키는 배정 화면과 같은 정규 이름 두 단계(`reservationRoomKey`). 배정은 지우지 않음(배정 화면 「취소된 방」). 사람별 실패 격리 · 로그만. **남은 한계**: 보류 · 보류 풀기(5초 되돌리기와 짝이라 안 붙임) · 예약 방/날짜 옮김으로 사라진 방 · 예약 없이 이어진 방은 안 부름 |
| `cleaning.overdue` | 당사자 + `cleaning.assign` | 당사자 · 그 건물 | — | 푸시 | 가능 | — | **새 크론**(회사 설정 기본 16:00 · 1회, N5) + 새 시스템 로그 | 07 | 설정 없으면 기본값. **연결 묶음 2 구현(2026-12-15, 커밋 전 · 운영 미적용)**: 매일 확인(`daily-checks.ts`, 매시) — 회사 기준 시각(설정 없으면 16:00)부터 그날 끝까지, 배정된 방 중 끝남 · 처리 끝 · 미룸 · 목록에서 빠짐 · 내 몫 완료 세션이 아닌 방이 남은 사람마다 하루 한 번(키 `cleaning_overdue:<날짜>:<사람>`, 저장 `cleaning_activity`) · 당사자 + `cleaning.assign`. 그날 배정 0건 회사는 방 목록도 안 읽음. **한계**: 건물 범위를 걸지 않음(배정 담당 모두) |
| `maintenance.urgent` | `maintenance_status_change` | 전체 → 건물별 줄이기(N6) | O | 푸시 | 🔒 | ★ 10분 | `maintenance.create` + 중요도 긴급 — **N2 연결(2026-12-11)**: `createMaintenanceRecord` 저장 뒤 `scheduleMaintenanceUrgentNotification`(enum `maintenance_urgent`), 상태 바뀜 · 강제 완료/무효 · 삭제 때 사건 닫기. 중요도는 만든 뒤 바꾸는 길이 없어 「긴급으로 올리기」는 없음 | 08 | 동작 |
| `integration.disconnected` · `integration.inventory_webhook_missing` | `integrations.manage` | 전체 | — | 푸시 | 가능 | — | **새 크론**(자동 감지). 사람 행동은 `integration.beds24_disconnect/fallback`. **연결 묶음 1 구현(2026-12-15, 운영 반영(9e223750, 마이그레이션 202701020101))**: 끊김 = 살아 있던 연결이 `needs_reconnect` 로 **바뀐 순간** 한 번 — Beds24 refresh 실패(어댑터 `onNeedsReconnect`, 크론 갱신도 같은 길) · Slack 봇 호출 실패(`recordSlackOutcome`). 어드민이 직접 하는 설치 실패 · 연결 시험(`testSlackBot` — needs_reconnect 로 바꿀 수 있음)은 화면이 보여 줘서 알리지 않음(범위). 키 `integration_disconnected:<연결>:<세대>` — Slack 세대 = 바꾼 순간의 `updated_at`(다시 설치 뒤 보내기 없이 또 끊겨도 다시 알림), Beds24 = 마지막 다시 연결 시각, 급함 아니라 사건 줄 없음 · 재고 웹훅 = 매시 매일 확인, Beds24 예약 연결이 산 회사만 `beds24_property_rates_state.last_webhook_at` 최근값이 회사 `trigger_minutes`(기본 720분)보다 오래면 회사 날짜 하루 한 번(기준이 짧아도 · 키 `inventory_webhook_missing:<회사>:<날짜>`), 다시 들어오면 그 회사의 안 읽은 알림을 읽음으로(E6 닫기), 받은 적 없으면 판단 안 함. 새 Beds24 호출 없음. **회사 화면(4a, 2026-12-16, 커밋 전)**: 재고 웹훅 줄 「알리기 시작」 6 · 12(추천) · 24 · 48시간(저장은 분, 추천 · 되돌리기 = null) | 33 · 56 · 17b | 연동 없으면 안 생김 |
| `attendance.missing_clock_out` | 당사자 → 다음 날 `attendance.manage` | 당사자 | — | 푸시 | 가능 | — | 크론 `/api/attendance/reminders`(N1 에서 pg_cron 등록 · 회사 기준 시각) — **N2(2026-12-11)부터 엔진으로**(`createAttendanceOpenSessionReminder` → `enqueueNotification`, 구독 기기에 웹 푸시). 다음 날 `attendance.manage` 넘기기는 같은 크론의 「지난 날짜 열린 근무」 관리자 알림(`attendance_stale:<근무>:<날짜>`, 아래 줄)이 맡는다(묶음 2 조사, 2026-12-15). **2026-12-16(커밋 전)**: 다음 날 당사자 본인도 아래 줄의 본인용 글로 받음 | 21 · 24 | 근태 안 쓰는 회사는 안 생김 |
| `attendance.abnormal_session` | `attendance.manage` + 당사자 | 전체 | — | 푸시 | 가능 | — | 같은 크론 — **연결돼 있음**(묶음 2 조사 2026-12-15: pg_cron `attendance-reminders` 30분마다는 202612200101 에서 등록, `attendance-reminders.ts` 가 지난 날짜 열린 근무를 `notifyAttendanceAdmins` 로 보냄). **차이 닫음(2026-12-16, 커밋 전 · 운영 미적용)**: 당사자 본인도 받음 — `createAttendanceStaleSessionSelfNotice`(엔진, 본인 한 사람, 키 `attendance_stale_self:<근무>:<날짜>`, payload `audience: "self"`) · 본인용 글(이름 없음, ko · ja · en `attendanceAbnormalSelf*` · `tAbnormalSelf` · `oMyOpenShift`) · 잠금 화면 safe 에서도 본문 보임(고정 문구) · 대시보드에선 펼침. 관리자 글은 그대로(당사자가 관리자면 관리자 글에서 빼 하나만). 같은 날 퇴근 미등록 안내(오늘 운영일)와 지난 날짜 근무는 겹치지 않음 | 24 | 근태 안 쓰는 회사는 안 생김 |

### 3-2. 2순위 — 기본 켜짐 · 앱 안 알림(푸시는 사람이 켬)

| 키 | 받는 사람 | 범위 | 끄기 | 출처 | 문서 | 메모 |
| --- | --- | --- | --- | --- | --- | --- |
| `leave.decided` | 요청자 | 당사자 | 가능 | `attendance_leave_approve/reject` | 26 | 새 알림 · **N3 구현** |
| `order.processed` · `order.delivery_changed` | 요청자 | 당사자 | 가능 | `order.status` · `order.delivery_date` | 10 | **지금 있음**(`order_processed`) |
| `order.rejected` | 요청자 | 당사자 | 가능 | `order.reject` | 10 | 새 알림(10 §미룸) · **N3 구현** |
| `attendance.correction_decided` | 요청자 | 당사자 | 가능 | `attendance_correction_approve/reject` | 24 | **지금 있음** |
| `staff_document.reviewed` | 당사자 | 당사자 | 가능 | `staff_document.review` | 41 | 새 알림 · **N3 구현** |
| `bug_report.status_changed` | 신고자 | 당사자 | 가능 | `bug_report.status` | 25 | **지금 있음** |
| `task.assigned` · `task.updated` · `task.comment` | 참여자 | 당사자 | 가능 | `task.participants/update/comment/complete` | 18 | **지금 있음**(자사 전용 기능, D11 기본 꺼짐) |
| `project.invited` | 멤버 | 당사자 | 가능 | `task_project.members` | 18 | **지금 있음** |
| `suggestion.activity` | 참여자 | 당사자 | 가능 | `suggestion.*` | 22 | **지금 있음**(자사 전용, D11) |
| `mention` · `board.comment_on_mine` | 당사자 | 당사자 | 가능 | `board.comment_create` · 멘션은 **활동 로그 키만 새로**(`mention.created`) | 23 | **알림은 지금 있음**(`board_activity`, `create.ts:132-173`) |
| `bug_report.created` | `bug.review` | 전체 | 가능 | `bug_report.create` | 25 | **지금 있음**(`create.ts:350-400`) |
| `checkin.call_missed` | `checkin.call` | 전체 | 가능 | `checkin.notify_staff`(`staff-call-server.ts:120`) — **새 로그**(`checkin.call_missed`) | 46 | **지금 있음**(`checkin_call_missed`) |
| `leave.requested` | `leave.approve` | 전체 | 가능 · 아침 요약 가능 | `attendance_leave_request` | 26 | ⚠ 0-J(어드민 1명 회사 본인 자동 승인, J3c) · **N3 구현(본인 자동 승인만 안 보냄 — 대시보드 본인 · 대신 신청도 보냄, 낸 사람 빠짐)** |
| `attendance.correction_requested` | `attendance.manage` | 전체 | 가능 | `attendance_correction_request` | 24 | **지금 있음** |
| `order.requested` | `order_processor` | 전체 | 가능 | `order.create` | 10 | 새 알림 · **N3 구현** |
| `board.reported` | `board.moderate` | 전체 | 가능 | `board.report` | 23 | 새 알림 · **N3 구현** |
| `residence_card.expiring` | 당사자 + `staff_documents.view` | 당사자 / 전체 | 가능 | 크론(지금 `/api/tasks/reminders` 안) | 41 | **지금 있음**(`id_document_expiring`) |
| `lost_item.dispose_soon` · `lost_item.disposed` | `lost_found.handle` | 전체 | 가능 | **새 크론 로그** · `lost_item.dispose` · `lost_item.purge` | 09 | ⚠ 0-J(J4 RLS) · **N3 구현(크론 `/api/notifications/daily-checks` · 자동 폐기 포함 · purge 는 안 보냄)** |
| `payroll.approval_overdue` | 급여 설정의 결재자(회사 데이터) ∩ `payroll.approve`, 없으면 `payroll.approve` 전원 | 전체 | 🔒 | **새 크론**(회사 설정, 기본 지급 3일 전) | 40 | ⚠ 0-J(결재자 예외 `isOrgAdminTier`) · **N3 구현(기본 3일 고정 — 회사 설정 칸 없음)** |
| `task.due_soon` · `task.overdue` | 참여자 | 당사자 | 가능 | 크론(지금 있음) | 18 | **지금 있음** |
| `announcement.important` | 공지 대상 ∩ 볼 수 있는 사람 | 대상 | 가능 | `announcement.create/status` + 중요도 | 11 | **지금 있음 — 대상이 역할 이름 필터**(`create.ts:271-280` `.in("role")`) → 단계 · 고용 형태 · 팀으로(J4) ⚠ 0-J |
| `integration.price_key_error` | `integrations.manage` | 전체 | 가능 | `price_job.failed/partial_failed` | 53 | 새 알림 · **N3 구현(회사 날짜 하루 한 번)** |
| `integration.translation_quota` | `guest_messages.manage` | 전체 | 가능 | 번역 예산(`createTranslationBudget.reserve` 가 막힘) — **연결 묶음 1 구현(2026-12-15, 운영 반영(9e223750, 마이그레이션 202701020101))**: 리뷰 · 손님 번역 · 답장 미리보기 모두, 예산과 같은 도쿄 달 한 번(키 `translation_quota:<회사>:<도쿄 YYYY-MM>`, 그 달 줄이 있으면 받는 사람을 다시 읽지 않고 건너뜀, 회사 한도 · 플랫폼 한도 글 다름). **회사 시간대 달(4a, 2026-12-16, 커밋 전)**: 알림 키에 한도 종류를 넣어 종류마다 자기 달에 한 번 — 회사 한도 = 회사 시간대 달(`orgMonthBounds`, 키 `translation_quota:<회사>:<회사 YYYY-MM>:organization`), 플랫폼 공용 바닥 = 플랫폼 달(도쿄, 키 `…:<도쿄 YYYY-MM>:platform`). 두 달이 몇 시간 어긋나도 한 알림이 다른 알림을 삼키지 않는다. 회사 시간대를 못 읽거나 이상하면 플랫폼 달 | 47 · 51 | 22 「번역 바닥선 경고」 |
| `integration.review_sync_failed` | `integrations.manage` | 전체 | 가능 | 리뷰 건강 확인(`/api/beds24/reviews-sync/health`) — **연결 묶음 1 구현(2026-12-15, 운영 반영(9e223750, 마이그레이션 202701020101))**: 멈춘 회사마다 회사 날짜 하루 한 번(키 `review_sync_failed:<회사>:<날짜>`), 운영 Slack 은 그대로 | 25-complaint | 전역 env Slack 은 운영용으로 남김 |
| `platform_access.requested` | 어드민 단계 · 운영자 아님 | 전체 | 🔒(어드민이 잠금 풀기 가능) | `platform_access.requested` | 17e | 새 키 안 만듦(승인이 단계 판정). 메일 사본은 N8 로 뺌 ⚠ 0-J · **연결 묶음 1(2026-12-15, 운영 반영(9e223750, 마이그레이션 202701020101)): `/ops` 콘솔 `requestOpsAccess` 가 RPC 성공 뒤 부른다(키 = 요청 id)** |

### 3-3. 3순위 — 기본 꺼짐 · 따라가기 🔔 또는 설정에서 켬

따라가기는 **등록할 때와 보낼 때 두 번** 볼 권한을 판정한다. 단계가 내려가면 저절로 빠진다(서버 · RLS).

**설정에서 고르기(2026-12-16, 커밋 전)**: 개인 설정 › 사건 목록 맨 아래 「따라가는 일 소식」 — 단계가 볼 수 있고 **보내는 곳이 연결된** 3순위만 줄로 나온다(지금 청소 시작 · 끝 · 새 공지 · 게시판 새 글 · 새 예약 · 체크인 완료(셀프 체크인) · 업무일지 Slack 실패(업무일지 기능)).
줄마다 「바로 / 따라갈 때만 / 받지 않기」: 바로 = 사건 줄 `mode = 'on'`(안 따라가도 받음) · 따라갈 때만 = 줄 비움(처음 상태, 따라가는 것만) · 받지 않기 = `off`(따라가기까지 막음).
엔진(`planRecipients` 3순위: 따라감 또는 사건 줄 `on` → 후보, `off` 면 뺌, 전체 줄 '*' 「on」은 안 봄)과 같은 뜻 — 코드 변경 없음. 아침 요약은 고를 수 없음.

**당사자 규칙(연결 묶음 3-c, 2026-12-16, 커밋 전)**: 받는 사람이 `subject` · `subject_and_capability` 인 3순위 줄은 **당사자에게 따라가기 · 볼 권한 판정 없이** 간다 — 걸리는 건 활성 멤버 · 처리한 사람 빠짐 · 건물 범위(`buildingScoped` 줄이면 범위 밖 당사자도 빠짐) · 개인 「받지 않기」뿐. 지금 해당 줄: `maintenance.resolved`(신고자) · `member.tier_changed`(본인). 개인 설정 줄에는 안내 한 줄 「내 일이면 따라가지 않아도 받아요」(`subjectAutoNote`) — 카탈로그 받는 사람 종류로 정함(`personalSubjectAuto`, 키를 박지 않음). **새 3순위 당사자 줄을 넣으면 이 규칙을 그대로 물려받는다**(`recipients.ts` 3순위 분기 주석).
아래 표에서 연결 안 된 줄은 `settings-model.ts` `SOURCE` 에 `pending` 으로 숨겨 두었다 — 원본을 연결하면 그 줄을 뺀다. 개인 저장도 같은 목록 밖이면 거절.
일반 공지(`inAppOnly`)의 회사 「급해요」 막기는 앞으로 대비(지금 회사 표엔 3순위가 없음).

| 키 | 따라가기 대상 | 볼 권한(따라가기 · 받기) | 출처 | 메모 |
| --- | --- | --- | --- | --- |
| `attendance.clock_in` · `attendance.clock_out` · `attendance.late` | 사람 | `attendance.manage`(민감, 지금 어드민만) | `attendance_clock_in/out` · 지각 = **새 크론** | 매니저도 따라가려면 새 읽기 키(가칭 `attendance.view_team`) 필요 — **0-J 결정** ⚠. 지각은 근무 예정 데이터 없으면 안 생김 · **`clock_in` · `clock_out` 연결 묶음 3-d 구현(2026-12-16, 커밋 전 · 운영 미적용, 마이그레이션 없음)**: 직원이 QR 로 출근 · 퇴근을 **찍는 데 성공한 뒤에만**(`submitAttendanceScan` 의 성공 분기 — 성공 로그 · `attendance_clock_in/out` 활동 로그 다음, 응답 다음에 `scheduleAttendancePunch`, 실패해도 찍기는 그대로). 관리자 근태 수정 · 정정 승인 · 실패한 찍기 · 휴게는 안 울림. 받는 사람 = 그 직원 **사람 따라가기** + 개인 켬 중 `attendance.manage` 다시 판정(지금 어드민만 — **새 권한 키 없음 · 매니저는 0-J 에서**), 찍은 본인 빠짐 · 사업장(`attendance_sites.property_id` → `properties.building_id`)에 건물이 있으면 **건물 범위**(`buildingScoped`), 없으면 범위로 안 줄임(건물 모름 아님). 키 `attendance_clock_in:<근무>` · `attendance_clock_out:<근무>` — 근무마다 출근 · 퇴근 하나씩(**다시 연 근무의 두 번째 퇴근은 또 울리지 않음**). 사업장을 못 읽으면 건물 모름(`buildingUnknown`, 범위 줄인 사람 뺌) · 이름이 비면 일반 이름 「스태프」(`tierNames.staff`) · 회사 시간대 값이 이상해도 시각 없이 보냄. 저장 `attendance_activity`(payload.eventKey — `event` 가 없어 옛 근태 글 · 잠금 화면 본문으로 안 읽힘, 옛 정정 줄 판정은 그대로) · source_type `attendance_session` · 글 = 이름 · 회사 시간대(`organizations.timezone`, 도쿄를 박지 않음) 「HH:mm」(시간대를 못 읽으면 이름만) — 위치 · 기기 · 메모 없음 · 모바일 `/mobile/attendance/roster?date=<운영일>`(근무표 — 누구나 열림) · 대시보드 `/admin/attendance/staff/<직원>?ym=<운영일의 달>`. **지각(`attendance.late`)은 아직 `pending`**(E9) |
| `cleaning.started` · `cleaning.completed` | 건물 | `cleaning.read_all`(스태프는 자기 배정만 — 당사자) | `cleaning.start/complete` | **연결 묶음 3-a 구현(2026-12-16, 커밋 전 · 운영 미적용)**: `startSessionCore` · `completeSessionCore`(`src/lib/cleaning-session-ops.ts`) 활동 로그 뒤 응답 다음에(`scheduleCleaningProgress`, 실패해도 청소는 그대로). 세션 라벨에서 회사 건물을 공용 `catalog.lookup()`(기준 이름 · 키 · 세 언어 이름, 대소문자 무시)으로 찾아 그 건물 따라가기(`notification_follows` — 이 회사 · 이 건물 · 사건 키 비었거나 같음) + 개인 켬 → 엔진이 볼 권한 · 건물 범위 · 보낸 사람 빠짐을 다시 본다. 키 `cleaning_started:<세션>` · `cleaning_completed:<세션>`(끝내기 되돌린 뒤 다시 끝내도 안 울림) · 저장 `cleaning_activity` · 글 = 건물 · 방 · 날짜. 대시보드 주소 = `/admin/cleaning?date=`. **건물을 못 찾으면**(이름 안 맞음 · 건물 목록 읽기 실패) 건물 모름(`buildingUnknown`)으로 넣어 건물 범위로 줄인 사람은 빠진다(범위 없는 사람만). **관리자 대리 완료**(`forceCompleteCleaningSession`)도 그날(청소 운영 날짜) 처리한 것이면 같은 키로 `cleaning.completed`. **한계**: 2인 방 같이 배정된 사람(당사자) 자동 받기는 안 넣음 — 따라가기 · 켬만 · 지난 날 줄을 닫는 `closeStaleSessionCore`(`cleaned=true`) · 관리자가 지난 날을 대리 완료하는 것은 늦은 처리라 알리지 않음 · 대리 완료를 취소해 지운 기록을 다시 완료하면 새 세션이라 한 번 더 울림 |
| `reservation.new` (조건: 채널 · 숙박 수) | 건물 · 예약 | `ops_calendar.write`(예약 읽기 전용 키 없음 — 가칭 `reservations.view` 후보, 0-J 결정 ⚠) | `reservation.created` · `manual_create` | **연결 묶음 3-b 구현(2026-12-16, 커밋 전 · 운영 미적용)**: 당일 예약과 같은 자리(`processBeds24WebhookBooking` — Beds24 웹훅 · 수기 만들기 · 고치기 · 옮기기, 폴링 없음) 뒤 응답 다음에(`scheduleReservationNotice`). **확정된 새 예약 중 체크인이 회사 오늘(회사 시간대)보다 뒤인 것만** — 문의 · 요청 제외, 문의 · 요청 → 확정은 새 예약으로 봄, **오늘 체크인은 1순위 `reservation.same_day_new` 하나만**(그 받는 사람 = `cleaning.assign` ∪ `ops_calendar.write` 가 3순위 볼 권한을 다 품어 두 번 울리지 않게), 지난 날짜(늦게 들어온 기록)는 안 알림. **홍수 막기(SaaS)**: Beds24 배달로 우리 표에 처음 들어온 예약은 Beds24 `bookingTime` 이 지금부터 24시간 안(`RESERVATION_NEW_BOOKING_WINDOW_MS`)일 때만 — 회사가 막 연결했거나 놓친 웹훅이 나중 수정으로 와서 처음 저장되는 오래된 예약 · 예약 시각이 없거나 깨진 예약은 조용히 안 알림(`lateInsert`, 당일 예약 1순위 판정은 그대로). 수기 만들기는 늘 새 예약, 문의 · 요청 → 확정은 확정 시점으로 판단(예약 시각 안 봄). 그 건물 따라가기 + 개인 켬, 건물 범위 · 수기 예약은 만든 사람 빠짐(엔진). 건물을 못 찾으면 건물 모름(`buildingUnknown`). 키 `reservation_new:<예약>`(웹훅 다시 옴 · 두 길이어도 한 번) · 저장 `reservation_activity`(payload.eventKey) · 글 = 건물 · 방 · 체크인 날짜(손님 이름 없음) · 모바일 `/mobile/calendar?reservationId=<예약>` · 대시보드 `/admin/calendar`. **아직 없음**: 조건(채널 · 숙박 수) 고르기 — 지금은 모든 새 예약, 따라가기 · 설정에 조건 칸이 없어 결정 필요 · 예약 따라가기(예약이 막 생겨 따라갈 수 없음)는 건물만 |
| `checkin.completed` · `checkout.completed` | 예약 · 건물 | `checkin.view`(민감) | `checkin.stay_verified` · 체크아웃 = **새 로그** | **`checkin.completed` 연결 묶음 3-b 구현(2026-12-16, 커밋 전 · 운영 미적용)**: 직원 「확인함」(`markCheckinStayVerified`)이 **처음** 바뀐 뒤(이미 확인된 건 · 실패는 안 울림) 활동 로그 다음, 응답 다음에(`scheduleCheckinCompleted`, 실패해도 확인은 그대로). 그 숙박의 예약(`checkin.stay_rooms`)이나 건물(`property_key` → 공용 `catalog.lookup()`)을 따라가기한 사람 + 개인 켬, 확인한 사람 빠짐 · 건물 범위(엔진). 키 `checkin_completed:<숙박>` · 저장 `checkin_device_activity`(payload.eventKey 로 기기 끊김과 구분 — 기기 끊김 닫기는 `source_type = 'checkin_device'` 만 봐 안 섞임) · source_type `checkin_stay` · 글 = 건물 · 첫 방(+n) · 체크인 날짜(손님 이름 없음) · 모바일엔 셀프 체크인 화면이 없어 첫 예약을 연 캘린더 `/mobile/calendar?reservationId=<첫 예약>` · 대시보드 `/admin/checkin?date=<체크인 날짜>`. 따라가기 대상은 카탈로그상 예약이지만 이 줄대로 건물 따라가기(모든 사건 포함)도 받는다. 설정 목록은 셀프 체크인이 켜진 회사만. **`checkout.completed` 는 아직 `pending`** — 체크아웃을 기록하는 곳이 없음(숙박 상태에 체크아웃이 없고 · 체크인 앱에 체크아웃 동작이 없고 · Beds24 도 체크아웃 사건을 안 보냄). 연결하려면 손님 또는 직원 체크아웃 동작 + 활동 로그 `checkin.checkout_completed`(§4)가 먼저 필요(스키마 바뀔 수 있음 — 결정 대기) |
| `maintenance.resolved` | 수리 건 | 신고자는 자동 · 그 밖 `maintenance_status_change` | `maintenance.handle` · `force_close` | ⚠ 0-J(J4 수리 읽기 RLS) · **연결 묶음 3-c 구현(2026-12-16, 커밋 전 · 운영 미적용)**: 현장 처리로 `closed` 가 된 때 · 대시보드 강제 완료(`kind = force`, 무효는 안 울림) — 저장 · 활동 로그 다음, 응답 다음에(`scheduleMaintenanceResolved`, 응답 뒤 다시 읽어 완료가 아니면 안 보냄). **진행 중(open · in_progress)이던 건만** — 무효 → 완료는 안 울림. 받는 사람 = **신고자(당사자, 따라가기 없이 — 엔진 3순위 당사자 규칙)** + 그 수리 건 따라가기 + **그 건물 따라가기(2026-12-16 넓힘, 사용자 승인 — 건물을 알 때만, 겹치면 한 번)**(둘 다 `maintenance_status_change` 다시 판정) + 개인 켬, 처리한 사람 빠짐 · **건물 범위**(`buildingScoped`, 범위 밖에서 켠 · 따라간 사람 빠짐) · 건물 모름이면 수리 건 따라가기 · 신고자만(엔진 건물 모름 규칙) · 「받지 않기」면 신고자도 안 받음. 키 `maintenance_resolved:<수리 건>` — **다시 열었다가 다시 완료해도 또 안 울림**. 저장 `maintenance_urgent`(payload.eventKey 로 급한 수리와 구분 · 급한 수리 닫기는 사건 키 `maintenance.urgent:<id>` 라 안 섞임) · source_type `maintenance_report` · 글 = 건물 · 방(건물 전체면 건물만, 제목 · 메모 없음) · 모바일 `/mobile/requests/maintenance/<id>` · 대시보드 `/admin/maintenance?report=<id>`. 신고자에게 가는 다른 완료 알림은 없었다(겹침 없음) |
| `lost_item.registered` · `lost_item.returned` | 건물 | `lost_found.handle` | `lost_item.create/return` | ⚠ 0-J(J4) · **연결 묶음 3-c 구현(2026-12-16, 커밋 전 · 운영 미적용)**: 등록 = 공용 만들기 `createLostItemRecord`(모바일 폼 · 손님 메시지 「업무 만들기」) 저장 성공 뒤 · 반환 = 대시보드 `returnLostItem`(로그 다음) · 모바일 처리 `updateLostItemHandling` 의 반환으로 바뀔 때(로그 다음), 모두 응답 다음에(`scheduleLostItemRegistered` · `scheduleLostItemReturned`, 반환은 응답 뒤 다시 읽어 반환이 아니면 안 보냄). 받는 사람 = 그 건물 따라가기(`lost_found.handle` 다시 판정, 건물 범위) + 개인 켬, 등록 · 반환한 사람 빠짐 · 건물 모르면 건물 모름(범위 줄인 사람 뺌). 키 `lost_item_registered:<id>` · `lost_item_returned:<id>` — 분실물마다 한 번(되돌렸다 다시 반환해도 또 안 울림). 저장 `lost_item_activity`(payload.eventKey) · 글 = 품목 이름 · 건물 · 방(2순위 폐기와 같은 모양, 설명 · 메모 · 송장번호 · 손님 이름 없음) · 모바일 `/mobile/requests/lost-found/<id>` · 대시보드 `/admin/lost-found?item=<id>` |
| `announcement.published` | — | 공지 대상 | `announcement.create/status` | N7: 앱 안만, 푸시 안 함. **연결 묶음 3-a 구현(2026-12-16, 커밋 전 · 운영 미적용)**: 대시보드 공지 새로 · 수정 · 상태 바꾸기 세 곳이 같은 판정(`shouldNotifyAnnouncementPublished`) — **일반 공지가 처음 게시될 때만**(전에 게시된 적 없음 = `published_at` 비어 있음 · 이미 게시 중인 줄을 고치는 것은 `published_at` 이 빈 예전 줄이어도 아님). 중요 공지는 `announcement.important` 하나만 · 게시 중 일반 → 중요로 올리면 이 알림은 지움(`deleteAnnouncementPublishedNotifications`) · 수정 · 내렸다 다시 게시는 안 울림. 저장 액션 안에서 기다려 넣는다(바로 내리기와 순서가 꼬이지 않게, 실패는 로그만). 받는 사람 = 공지 대상(글쓴이 빠짐) 중 켠 사람. 푸시는 카탈로그 `inAppOnly` 로 엔진이 막음(개인 「모두 받기」 · 사건 푸시 켬이어도) · 설정도 막음(회사 「급해요」 저장 거절 · 예전 push 줄은 보통으로 보임 · 개인 푸시 켜기 저장 거절). 키 `announcement_published:<공지>` · 저장 `announcement_activity`(payload.eventKey 로 구분) · source_type `announcement` 라 공지를 내리거나 지우면 같이 지워짐 |
| `board.new_post` | — | 활성 멤버 | `board.post_create` | **연결 묶음 3-a 구현(2026-12-16, 커밋 전 · 운영 미적용)**: `createBoardPost` 저장 · 활동 로그 뒤 응답 다음에. 활성 멤버 중 켠 사람(글쓴이 빠짐). 키 `board_new_post:<글>` · 저장 `board_activity`(payload.eventKey 로 구분) · 글 = 제목만(본문 없음) · 대시보드엔 게시판 화면이 없어 줄 안에서 펼침. 글을 지우거나(`deleteBoardPost`) 신고로 내리면(`resolveBoardReport` remove) 그 글의 「새 글」 알림을 지운다(`deleteBoardNewPostNotifications`, 실패는 로그만) |
| `daily_report.slack_result` | — | `automation.manage` | `task_daily_report_slack_sent`(result=failed) | 업무일지 자사 전용(D11). **연결 묶음 3-b 구현(2026-12-16, 커밋 전 · 운영 미적용)**: **실패일 때만** — 직접 보내기(`sendDailyReportToSlack`) · 예약 보내기(`/api/tasks/report-tick`)의 Slack 올리기 실패 분기(받는 곳 없음 `not_configured` · Slack 거절 `error`, 권한 막힘 `forbidden` 은 안 알림). 둘 다 회사 `work_report` 기능이 켜진 경우에만 닿고, 설정 목록도 그 기능(`SOURCE = work_report`)일 때만. 보낸 사람을 따라가기(사람)한 사람 + 개인 켬, 직접 보낸 사람 본인은 화면에서 이미 봐서 빠짐. 실패 활동 로그는 지금 없어(성공만 `logDailyReportSent`) 실패 분기에서 바로 부름. 키 `daily_report_slack_failed:<사람>:<날짜>`(사람 · 날짜마다 한 번 — 같은 날 두 번째 실패는 알리지 않음) · 저장 `integration_activity`(payload.eventKey) · source_type `daily_report` · 글 = 날짜 · 실패 까닭(일지 본문 · 이름 없음) · 모바일 `/mobile/settings/integrations` · 대시보드 `/admin/settings/integrations` |
| `member.tier_changed` | — | 당사자 | 단계 바뀜 로그(J3c) | 옛 `member.permission_*`(개인 부여 폐지) 대신 ⚠ 0-J · **연결 묶음 3-c 구현(2026-12-16, 커밋 전 · 운영 미적용)**: 공용 액션 `changeMemberTier` 가 실제로 바꾼 뒤(`ok` · `changed`, no_change · stale · 거절은 안 울림), 응답 다음에(`scheduleMemberTierChanged`). 받는 사람 = **바뀐 본인만**(이 회사 `memberships` 에서 user_id, 엔진 3순위 당사자 규칙 — 따라가기 · 남의 켬 없음), 바꾼 사람은 빠짐(DB 가 자기 단계 바꾸기를 막음). 키 `member_tier_changed:<멤버십>:<바뀐 시각>` — 바뀔 때마다. 저장 `platform_access_activity`(payload.eventKey) · source_type `membership` · 글 = 이전 → 새 단계(이름 없음) · 모바일 `/account?mode=mobile` · 대시보드 `/account?mode=admin`(내 계정 — 틀을 주소로 못박아 대시보드에서 모바일 틀로 넘어가지 않음) |

### 3-4. 아침 요약 (E3 — 회사 설정 기본 08:00, 회사 시간대)

| 부분 | 볼 권한 |
| --- | --- |
| 오늘 체크인 · 체크아웃 수 | `ops_calendar.write` |
| 청소 수 | `cleaning.read_all`(스태프는 자기 배정 수) |
| 출근 예정 | 인원 수 `cleaning.assign` · 이름 `attendance.manage` |
| 밤사이 쌓인 2 · 3순위 알림 | 받는 사람 본인 것만 |

0건 부분은 숨기고, 전부 0이면 보내지 않는다. 개인 설정에서 끌 수 있다.

## 3-5. 기본값 보정 (24 §9-1)

- 스태프 단계 기본: 근무 중일 때만 푸시, 그 밖엔 앱 안(P2). 잠금 알림도 근무 외 시간에는 P1(회사 설정, 기본 푸시 안 함)을 따른다.
- `reservation.same_day_*`: 회사가 Slack 당일 · 취소 채널을 연결했으면 푸시 기본 끔(P4).
- `maintenance.urgent`: 확인 뒤 회사 설정 시간 안에 상태 안 바뀌면 확인한 사람에게 한 번 더(P6).

## 4. 활동 로그에 없는 사건 (단계 N1 · N3 에서 붙일 것)

| 사건 | 붙일 곳 | 새 로그 키(가칭) |
| --- | --- | --- |
| 직원 호출 생김 · 직원 확인 필요 | `src/lib/checkin/*` · `checkin.notify_staff` | `checkin.call_created` · `checkin.staff_check_requested` |
| 체크인 기기 오프라인 | 새 크론(기기 신호) | `checkin.device_offline` |
| 체크아웃 완료 | 체크인 기능 | `checkin.checkout_completed` |
| 손님 새 메시지 | `webhook-ingest` | `guest_message.received`(본문은 기록 안 함) |
| 손님 답 없음 · AI 넘김 | 새 크론 · `ai_handoffs` | `guest_message.stalled` · `guest_message.ai_handoff` |
| 청소 넘김 | 새 크론 | `cleaning.overdue` |
| 지각 · 퇴근 안 찍음 · 비정상 세션 | 근태 크론(등록부터) | `attendance_late` · `attendance_missing_clock_out` · `attendance_abnormal_session` |
| 재류카드 만료 임박 | 지금 크론 | `staff_document.expiring` |
| 분실물 폐기 임박 | 새 크론 | `lost_item.dispose_soon` |
| 급여 최종 승인 지연 | 새 크론 | `payroll_round_overdue` |
| 멘션 | 할 일 · 게시판 액션 | `mention.created` |
| 연동 자동 끊김 · 재고 웹훅 빠짐 | 새 크론(Beds24 health) | `integration.disconnected_detected` · `integration.inventory_webhook_missing` |
| 번역 한도 · 리뷰 동기화 실패 | 번역 예산 · 리뷰 health | `integration.translation_quota` · `integration.review_sync_failed` |

새 로그 키는 `ACTIVITY_ACTIONS` · 사전 ko/ja/en · 문서 57 을 같이 고친다(N1).

## 5. 바꿀 곳 (지금 코드가 판매 제품 규칙에 어긋남)

| 문제 | 위치 | 고치는 법 | 시기(24 §8 단계) |
| --- | --- | --- | --- |
| 공지 대상이 역할 이름 | `src/lib/notifications/create.ts:271-280` · `src/lib/announcements.ts:32 · 375` · `src/lib/admin-announcements.ts:286 · 307` · `src/app/api/announcement-images/[...path]/route.ts` · `announcements.target_roles` | 단계 · 고용 형태 · 팀(17f §3-4) | J4 |
| 근태 리마인더 18:30 하드코딩 · 크론 미등록 | `src/lib/notifications/attendance-reminders.ts:45 · 63` · `src/app/api/attendance/reminders/route.ts:10` | 근무 조건 값 · 회사 시간대 · 보내기 대기열 크론 | N1 — **됨(2026-12-10, 커밋 전)**: 회사 시간대(`readOrgLocale`) · 기준 시각 = 회사 설정 `attendance.missing_clock_out` 의 `reference_time`(없으면 18:30) · pg_cron `attendance-reminders` 30분마다(열린 근무 있을 때만) · Vault 토큰. 모바일 근태 화면의 「퇴근 찍으세요」 안내도 같은 판정 한 곳(`readMissingClockOutClock` → `shouldShowOpenSessionReminder`, 답 기록은 그 근무의 운영일) — 2026-12-10 검사 A1. **2026-12-11 3차**: 「근무 중」 판정(엔진) · 안내 날짜(크론 · 화면) · 답하기 · 출근 기록 · 지난 근무 판정이 모두 근태 운영일 한 곳(`src/lib/attendance-operating-date.ts` `attendanceOperatingDate`)을 쓴다 — 지금 도쿄 날짜. 회사 시간대는 「언제 안내할지」(기준 시각)만. **남음(근태 영역)**: 근태 운영일을 회사 시간대로 옮기기(그 함수 한 곳) |
| 받는 사람 함수 3개 · 운영자 처리 다름 | `capabilities-server.ts:96` · `attendance-review` · `checkin.notify_staff` | 공용 하나(운영자 · 지원 보기 뺌) | N1 — **됨(2026-12-10, 커밋 전)**: `notification_member_candidates` + `recipients-server.ts` 하나. `checkin.notify_staff` 는 SQL 안에서 같은 규칙(`checkin.member_can_receive`)이라 그대로 |
| 전역 Slack env(운영 경보 · 업무일지) | `src/lib/slack-notify.ts:24` · `src/lib/daily-report-slack.ts:21-28` | 0-I 회사별 받는 곳 | 0-I |
| 알림 문구 한국어 고정(운영 경보) | `slack-notify.ts` 호출처 `api/beds24/reviews-sync/health/route.ts:86` | 받는 사람 언어 사전 | 0-I · N2 |
| ~~`checkin_staff_call` · `checkin_staff_check` enum 만들고 안 씀~~ — **틀린 줄(2026-12-11 N2 확인)**: 셋 다(`checkin_call_missed` 포함) 셀프 체크인 앱이 SQL `checkin.notify_staff` 로 앱 안 알림을 만든다 | `202611060001_checkin_staff_calls.sql` · `apps/checkin` | 호출 순간 바로 푸시(크론 안 기다림)로 연결 — 24 E7 | 확정 2026-12-15 · **연결 묶음 2 구현(커밋 전 · 운영 미적용)** — §3-1 `checkin.staff_call` 줄 |

## 6. 지금 알림 → 새 키 대응 (이어 쓰기)

`notifications.type` enum 은 값 삭제가 안 된다. 지금 값은 그대로 두고 새 키를 payload 에 넣는다(24 §4).

> **N1 구현(2026-12-10):** 새 키는 `payload.eventKey` 에 넣는다 — `payload.event` 는 이미 화면 · 기존 알림이 「세부 종류」로 쓰고 있어(예 `bug_report_activity` 의 `event: "created"`) 덮어쓰지 않는다. `createNotification` 이 `eventKeyFromLegacy(type, payload)` 로 자동으로 붙이고(`src/lib/notifications/create.ts`), 엔진(`enqueueNotification`)으로 만든 알림은 처음부터 붙는다.

| 지금 type / event | 새 키 |
| --- | --- |
| `order_processed` | `order.processed` · `order.delivery_changed` |
| `task_shared/updated/completed` · `task_due_soon/overdue` · `project_shared` | `task.*` · `project.invited` |
| `suggestion_activity` | `suggestion.activity` |
| `board_activity` | `board.comment_on_mine` · `mention` · `board.new_post`(payload.eventKey, 2026-12-16) |
| `attendance_activity` | `attendance.correction_requested/decided` · `attendance.abnormal_session` · `attendance.missing_clock_out` |
| `id_document_expiring` | `residence_card.expiring` |
| `announcement_activity` | `announcement.important` · `announcement.published`(payload.eventKey, 2026-12-16) |
| `bug_report_activity` | `bug_report.created`(받는 사람 `bug.review`) · `bug_report.status_changed` |
| `checkin_call_missed` · `checkin_staff_call` · `checkin_staff_check` | `checkin.call_missed` · `checkin.staff_call` · `checkin.staff_check` |
| `maintenance_urgent`(새 값, N2 2026-12-11) | `maintenance.urgent` |

## 기록

| 날짜 | 내용 |
| --- | --- |
| 2026-12-16 | 연결 묶음 3-d 구현(커밋 전 · 운영 미적용, 마이그레이션 없음): `attendance.clock_in` · `attendance.clock_out`(저장 `attendance_activity`, payload.eventKey) 원본 연결 — QR 찍기 성공 뒤에만 · 사람 따라가기 + 개인 켬 · `attendance.manage`(어드민만, 새 키 없음) · 찍은 사람 빠짐 · 사업장 건물이 있으면 건물 범위 · 근무마다 한 번씩 · 이름 + 회사 시간대 시각. 개인 목록 `pending` 에서 뺌(`attendance.late` · `checkout.completed` 는 그대로). 시험 `notif-bundle3d.test.ts`(+ 기존 2개 맞춤). §3-3 |
| 2026-12-16 | 연결 묶음 3-c 뒤이음(커밋 전 · 운영 미적용, 사용자 승인): `maintenance.resolved` 받는 사람에 **건물 따라가기** 추가(수리 건 따라가기와 합쳐 한 번 · 건물 범위 · 처리한 사람 빠짐). 개인 설정 3순위 당사자 줄(지금 수리 끝 · 단계 바뀜)에 「내 일이면 따라가지 않아도 받아요」 안내 한 줄(`personalSubjectAuto` → 보기 `subjectAuto`, 모바일 · 대시보드 공용 화면). §3-3 |
| 2026-12-16 | 연결 묶음 3-c 구현(커밋 전 · 운영 미적용, 마이그레이션 없음): `maintenance.resolved`(저장 `maintenance_urgent`) · `lost_item.registered` · `lost_item.returned`(`lost_item_activity`) · `member.tier_changed`(`platform_access_activity`) 원본 연결 · 개인 목록 `pending` 에서 뺌(수리 · 분실물은 기능 스위치 없음 — 늘 있음). **엔진: 3순위 당사자 사건(`subject` · `subject_and_capability`)은 당사자가 따라가기 없이 받음**(「받지 않기」는 그대로 막음) — `maintenance.resolved` 받는 사람을 `subjectAnd(["maintenance_status_change"])` 로. 수리 건 따라가기 읽기 첫 연결(`loadTargetFollowers` 에 `maintenance`). 시험 `notif-bundle3c.test.ts`(+ 기존 3개 맞춤). §3-3 각 줄 |
| 2026-12-16 | 연결 묶음 3-b 구현(커밋 전 · 운영 미적용, 마이그레이션 없음): `reservation.new`(저장 `reservation_activity`, 앞으로 체크인하는 새 확정 예약만 · 오늘 체크인은 1순위 하나) · `checkin.completed`(`checkin_device_activity`, 「확인함」 처음 한 번) · `daily_report.slack_result`(`integration_activity`, 실패만) 원본 연결 · 개인 목록 `pending` 에서 뺌. `checkout.completed` 는 보내는 곳이 없어 `pending` 그대로. 예약 · 사람 따라가기 읽기 첫 연결(`loadTargetFollowers`). 시험 `notif-bundle3b.test.ts`. §3-3 각 줄 |
| 2026-12-16 | 묶음 2 빈 곳 2개 닫음(커밋 전 · 운영 미적용, 마이그레이션 없음): `cleaning.assignment_changed` 를 일괄 배정 3곳(사람마다 하나 · 여러 날은 범위) · 예약 취소로 사라진 배정 방(웹훅 · 수기 취소, 키 = 예약 id)에 연결. `attendance.abnormal_session` · 다음 날 `attendance.missing_clock_out` 을 당사자 본인에게도(본인용 글 · 이름 없음). 시험 `notif-bundle2-gaps.test.ts` |
| 2026-12-16 | 3순위 개인 설정 줄(커밋 전): 개인 목록에 연결된 3순위(청소 시작 · 끝 · 일반 공지 · 게시판 새 글)를 「바로(on) / 따라갈 때만(비움, 기본) / 받지 않기(off)」 줄로 · 아침 요약 없음. 연결 안 된 3순위는 `eventSource = 'pending'`(목록에서 숨김) · 개인 저장도 단계 목록 밖이면 거절. 일반 공지 회사 「급해요」 막기는 앞으로 대비. §3-3 머리 |
| 2026-12-16 | 연결 묶음 3-a 점검 고침(커밋 전): 건물 찾기를 공용 `catalog.lookup()` 으로 · 건물 모름이면 범위 줄인 사람 뺌(엔진 `buildingUnknown`) · **3순위는 전체 줄('*') 「on」으로 켜지지 않음**(그 사건을 켠 것만, 1 · 2순위 그대로) · 일반 공지 알림은 저장 안에서 기다려 넣음 · 일반 → 중요로 올리면 일반 알림 지움 · `published_at` 빈 예전 게시 줄 수정은 처음 게시 아님 · `inAppOnly` 사건은 회사 · 개인 설정이 푸시 저장 거절 · 게시글 지움 · 신고로 내림 → 새 글 알림 지움 · 관리자 대리 완료(그날)도 `cleaning.completed`. §3-3 각 줄 |
| 2026-12-16 | 연결 묶음 3-a 구현(커밋 전 · 운영 미적용): `cleaning.started` · `cleaning.completed`(저장 `cleaning_activity`) · `announcement.published`(`announcement_activity`, 처음 게시되는 일반 공지만 · 앱 안만 — 카탈로그 `inAppOnly`) · `board.new_post`(`board_activity`) 원본 연결. 마이그레이션 없음(기존 종류 + payload.eventKey). 건물 따라가기 읽기 첫 연결(`loadBuildingFollowers`). 자세한 것 §3-3 각 줄 |
| 2026-12-16 | 근무 외 직원 호출 받는 사람(커밋 전 · 운영 미적용): §3-1 `checkin.staff_call` 의 판정 대기를 결정으로 — 근무 외엔 회사가 고른 사람만 푸시(비우면 어드민 단계 전원), 마이그레이션 `202701060101_notif_off_hours_call_recipients.sql` · 카탈로그 `offHoursOnCall` |
| 2026-12-15 | 연결 묶음 2 구현(커밋 전 · 운영 미적용): `checkin.staff_call` · `checkin.staff_check` 호출 순간 푸시(E7 — DB pg_net → `/api/notifications/push-now`, 앱 안 줄 입양) · `checkin.device_offline`(저장 `checkin_device_activity`) · 당일 예약 3종(`reservation_activity`) · `cleaning.assignment_changed` · `cleaning.overdue`(`cleaning_activity`) 원본 연결. 근태 두 줄은 이미 연결됨을 확인(코드 변경 없음). 마이그레이션 `202701030101_notif_bundle2.sql`. 한계는 §3-1 각 줄. 독립 검사 뒤 고침: staff_check 받는 사람 `checkin.view` 로 맞춤 · 넘기기는 처음 받은 사람 안에서 · 즉시 푸시 매분 다시 집기 · 트리거 예외 처리 · 기기 기준 끊김 알림 닫기 · 문의/요청 → 확정 = 새 예약 · 청소 배정 알림 사람별 실패 격리. 재검토 뒤 고침: 확정된 적 없는 문의 · 요청의 취소는 당일 취소 알림 없음 · 즉시 푸시 다시 집기 키 엄격 uuid · 넣을 게 없는 줄 표시(`pushNowSkipped`) |
| 2026-12-15 | 연결 묶음 1 구현(운영 반영(9e223750, 마이그레이션 202701020101)): `guest_message.new` · `guest_message.stalled`(저장 `guest_message_activity`) · `integration.disconnected` · `inventory_webhook_missing` · `translation_quota` · `review_sync_failed`(저장 `integration_activity`) · `platform_access.requested` 원본 연결. 회사 기준 분 `notification_org_settings.trigger_minutes`(답 없음 · 재고 웹훅만, 마이그레이션 `202701020101`). 받는 사람 좁히기 `restrictToUserIds`(E5 — 후보와 겹치지 않으면 원래 받는 사람) |
| 2026-12-14 | N4 화면 A 갈래(커밋 전): 개인 「받는 방식」 3개(`notification_preferences.delivery_style` — 다 받기 · 근무 중에만(잠긴 알림은 예외) · 중요할 때만(회사 급함만), null = 단계 기본 — **회사 설정이 기본값이자 상한, 개인이 직접 켠 것만 넘는다**(리드 판정 2026-12-14): 다 받기 = 회사 「급함」 · 「보통」 모두 언제든 푸시 · 근무 중에만 = 「급함」만 근무 중에 · 중요할 때만 = 「급함」만 언제든 · 회사 「아침 요약」은 방식과 상관없이 요약에만 · 사건별 개인 「푸시 켬」도 통함) · 회사 「아침 요약」(`notification_org_settings.digest` — 모두 앱 안 + 아침 요약, 푸시 없음 · 잠긴/급한 알림엔 무시). 잠금은 어드민만 바꾼다. 출처 없는 `cleaning.overdue` · `translation_quota` · `review_sync_failed` 와 꺼진 기능 줄은 설정 화면에 안 보임 |
| 2026-12-14 | N4 화면 B 갈래(커밋 전): ★ 급한 알림(§2)의 사건 상태를 화면이 읽는다 — 시트 · 목록 둘째 줄 · PC 토스트에 지금 단계 · 남은 시간(단계 시작 + 단계 분) · 맡은 사람. 맡기는 받은 사람만(서버가 다시 거름). 3순위 따라가기(§3-3)는 사람 · 수리 상세에 버튼, 건물 · 예약은 상세 화면이 없어 버튼 없음 |
| 2026-12-13 | N3 검사 고침(커밋 전): 예전 종류 그대로 저장(`task_completed` 가 `task_updated` 로 바뀌던 것) · `order.rejected` 모바일 반려도 · `leave.requested` 대시보드 신청도 · 날짜 · 달 dedupe 키에 회사 id · ②→③ 분 규칙 「회사 final ?? 카탈로그 final ?? 실제 ①→② 분」 · 매일 확인 창(기준 시각부터 그날 끝, 자정 넘긴 창은 기준 날짜 키). 자세한 것은 24 기록 |
| 2026-12-11 | N2 구현(커밋 전): `maintenance.urgent` 저장 종류 `maintenance_urgent` 추가(마이그레이션 `202612210101`, 예전 `no_storage` 해소) · 급한 수리 · 퇴근 미등록이 엔진으로 · §3-1 셀프 체크인 줄 · §5 「enum 안 씀」 줄 바로잡음. 연결 안 한 1순위 목록은 24 기록 |
| 2026-12-10 | N1 구현(커밋 전): §1 「운영자 · 지원 보기 늘 뺌」 하나로 — 근태 알림 · 재류카드 · 버그 신고 받는 사람이 `notification_member_candidates`(활성 · 정지 아님 · 운영자 아님) 한 곳을 쓴다(`src/lib/notifications/recipients-server.ts`, 예전 `memberIdsWithCapability` 없앰). §5 근태 리마인더 크론 등록 · 회사 시간대. §6 새 키는 `payload.eventKey`. 버그 신고 생성 알림은 엔진으로 보낸다 |
| 2026-12-10 | 처음 작성(N0). 코드 조사(앱 안 알림 · 크론 · Slack · 웹훅 · 활동 로그 키) + 받는 사람 설계(권한 키 · 단계 · 범위) · 24 §9 결정 반영(N3 잠금 4종 · N4 개인만 · 밤 출동 담당 없음 · N8 메일 뺌 · E1 · E2) |
