# 17d. 0-F 조직 조건 목록 (자동 생성)

> **생성 파일 — 손으로 고치지 않는다.** `npx tsx scripts/dev/org-scope-inventory.ts` 로 다시 만든다(마지막 2026-12-07).
> 본문: [`17-multi-tenant-foundation.md`](../17-multi-tenant-foundation.md) §3. 판정 원본: `src/lib/org-scope/allowlist.ts` ·
> 검사기: `src/lib/org-scope/analyze-org-scope.ts` · 가드 테스트: `src/lib/__tests__/org-scoped-queries.test.ts`.
> 줄 번호는 생성 시점 기준이다 — 허용 목록은 줄 번호 대신 **파일 · 표 · 둘러싼 함수**로 묶는다.

## 1. 요약

- 조직 소유 표 136개 · organization_id 없는 자식 표 7개(부모로 확인).
- `.from("<그 표>")` 체인 **1572개** — 조건 있음(확인됨) **1262** · 조건 없음 **310**(허용 목록 천장 310).
- 캐시 키 규칙(§2-5) 위반 0곳.
- 약한 조건(`.in/.or/.filter(≠eq)` · 키 뒤 펼침 · 리터럴 아닌 insert 값)으로 「조건 없음」에 센 체인 51개.
- 판정 주석 면제 0곳(고정 목록 0 · 천장 0) · 표 이름이 글자가 아닌 `.from(변수)` 16곳(고정 16).

| 판정 | 체인 수 |
| --- | --- |
| 확인됨 | 1262 |
| 고침 | 102 |
| 고침(확인 필요) | 44 |
| 부모로 확인 | 82 |
| 연결 단위 | 57 |
| 사람 단위 | 9 |
| 플랫폼 | 16 |

| 클라이언트 | 전체 | 조건 없음 |
| --- | --- | --- |
| service | 970 | 198 |
| unknown | 417 | 81 |
| user | 185 | 31 |

- 클라이언트 종류: `service`(RLS 없음 — 조직 조건이 유일한 방어선) · `user`(RLS 가 「내 소속 전부」를 엶) · `unknown`(인자로 받은 클라이언트 등).
  「(추정)」은 팩토리 호출을 직접 못 보고 변수 이름 · 파일이 가져온 팩토리로 정한 것.
- 「확인됨」이 찾은 조건: insert 108 · .eq(organization_id) 1113 · upsert 39 · guard() 2.

| 영역 | 청소 | 캘린더 | 예약 | 메시지 | 근태/급여 | 나머지 |
| --- | --- | --- | --- | --- | --- | --- |
| 고침 · 고침(확인 필요) | 9 | 5 | 13 | 14 | 33 | 72 |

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
| `src/actions/payroll-settings.ts:124` | payroll_member_settings | upsert | saveMemberPayrollSetting | upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/app/admin/announcements/actions.ts:410` | announcements | update | updateAnnouncementStatus | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/actions.ts:470` | announcements | delete | deleteAnnouncement | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/actions.ts:645` | announcements | update | saveAnnouncementConsole | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/actions.ts:786` | announcements | update | setAnnouncementStatusConsole | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/actions.ts:838` | announcements | delete | deleteAnnouncementConsole | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/attendance/actions.ts:529` | attendance_breaks | update | endBreak | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/attendance/actions.ts:817` | attendance_correction_requests | insert | createAttendanceCorrectionRequest | insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/lib/attendance-trusted-device.ts:154` | attendance_trusted_devices | update | rememberTrustedDevice | 토큰 해시로만 찾아 다른 조직의 기기 신뢰까지 끊을 수 있음(revoke) — 3단계에서 고침: organization_id 조건 추가 |
| `src/lib/attendance-trusted-device.ts:167` | attendance_trusted_devices | update | rememberTrustedDevice | 토큰 해시로만 찾아 다른 조직의 기기 신뢰까지 끊을 수 있음(revoke) — 3단계에서 고침: organization_id 조건 추가 |
| `src/lib/attendance-trusted-device.ts:207` | attendance_trusted_devices | update | forgetTrustedDevice | 기기 토큰 해시로 찾음(전역 유일) — 세션 조직과 같은지 조건 추가 |
| `src/lib/transport-reimbursement.ts:582` | transport_reimbursement_reports | update | syncReportTotalAmount | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/actions/users.ts:64` | memberships | select | getCurrentRole | 역할을 아무 조직 소속에서 1개 집음 — 세션 조직으로 |
| `src/actions/users.ts:77` | memberships | select | getMembership | 소속 id 로 읽고 뒤에서 조직 확인 — 조건으로 옮김 |
| `src/actions/users.ts:562` | attendance_sessions | select | deleteMember | 다른 조직 이력까지 세어 「이력 있음」 — 다른 회사 존재가 드러남. 3단계에서 고침: 이 조직 이력만 세고 계정 삭제는 따로 판단 |
| `src/actions/users.ts:563` | cleaning_sessions | select | deleteMember | 다른 조직 이력까지 세어 「이력 있음」 — 다른 회사 존재가 드러남. 3단계에서 고침: 이 조직 이력만 세고 계정 삭제는 따로 판단 |
| `src/app/account/id-card/actions.ts:242` | staff_id_documents | select | reviewIdDocument | 입력 id 로 읽고 코드에서 row.organization_id 비교 — 쿼리 조건으로 옮김 |
| `src/app/admin/announcements/actions.ts:96` | announcements | select | getAnnouncement | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/actions.ts:108` | announcements | select | announcementExists | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/orphan-cleanup-actions.ts:82` | announcements | select | getReferencedPaths | 고아 이미지 정리 — 참조 경로를 모든 조직에서 모음(의도 확인) |
| `src/app/admin/attendance/actions.ts:1517` | attendance_sites | select | buildUserPayrollExportData | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/attendance/actions.ts:1768` | transport_reimbursement_reports | select | setTransportReportReview | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/attendance/actions.ts:186` | attendance_qr_tokens | select | submitAttendanceScan | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/attendance/actions.ts:274` | attendance_breaks | select | submitAttendanceScan | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/attendance/actions.ts:474` | attendance_breaks | select | startBreak | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |

## 3. 고침 — 영역별 (청소 → 캘린더 → 예약 → 메시지 → 근태/급여 → 나머지)

### 3-1. 청소 (9)

| 파일:줄 | 표 | 클라이언트 | 동작 | 판정 | 함수 | 메모 |
| --- | --- | --- | --- | --- | --- | --- |
| `src/actions/users.ts:563` | cleaning_sessions | service | select | 고침 | deleteMember | 다른 조직 이력까지 세어 「이력 있음」 — 다른 회사 존재가 드러남. 3단계에서 고침: 이 조직 이력만 세고 계정 삭제는 따로 판단 |
| `src/app/admin/cleaning-assign/actions.ts:379` | cleaning_room_holds | service | upsert | 고침 | holdRoomBody | 서비스 롤 — 조직 조건 추가(id 로만 찾음) · 약한 조건: upsert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/cleaning-assign/actions.ts:389` | cleaning_room_holds | service | upsert | 고침 | holdRoomBody | 서비스 롤 — 조직 조건 추가(id 로만 찾음) · 약한 조건: upsert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 |
| `src/app/admin/cleaning-assign/actions.ts:693` | cleaning_staff_profiles | service | upsert | 고침(확인 필요) | saveStaffProfileBody | upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/app/admin/cleaning-assign/actions.ts:716` | cleaning_staff_profiles | service | upsert | 고침(확인 필요) | answerTraineeCheckBody | upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/lib/admin-linen-returns.ts:234` | linen_items | user | select | 고침 | getAdminLinenReturns | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |
| `src/lib/admin-maintenance.ts:145` | cleaning_sessions | user | select | 고침 | loadSessions | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |
| `src/lib/cleaning-session-ops.ts:211` | cleaning_sessions | user | update | 고침 | completeSessionCore | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |
| `src/lib/linen-returns.ts:191` | linen_items | user | select | 고침 | hydrateRecords | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |

### 3-2. 캘린더 (5)

| 파일:줄 | 표 | 클라이언트 | 동작 | 판정 | 함수 | 메모 |
| --- | --- | --- | --- | --- | --- | --- |
| `src/app/api/ops/calendar/reads.ts:49` | beds24_price_jobs | service | select | 고침 | readPriceJobStatus | 읽은 뒤 코드에서 조직 비교 — 쿼리 조건으로 옮김 |
| `src/lib/beds24/price-job-worker.ts:1025` | price_change_logs | unknown | insert | 고침(확인 필요) | writeChangeLogs | insert 값이 리터럴이 아님 — organization_id 확인 불가 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/beds24/price-job-worker.ts:1165` | room_daily_rates | unknown | upsert | 고침(확인 필요) | refreshLinkedLocalRates | upsert 값이 리터럴이 아님 — organization_id 확인 불가 · 약한 조건: upsert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/beds24/price-webhook.ts:145` | beds24_deferred_refreshes | unknown | upsert | 고침(확인 필요) | recordDeferredRefresh | upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/lib/ops-stats.ts:117` | ops_room_month_stats | unknown | upsert | 고침(확인 필요) | buildOpsStatsMonths | upsert 값이 리터럴이 아님 — organization_id 확인 불가 · 약한 조건: upsert 값이 리터럴이 아님 — organization_id 확인 불가 |

### 3-3. 예약 (13)

| 파일:줄 | 표 | 클라이언트 | 동작 | 판정 | 함수 | 메모 |
| --- | --- | --- | --- | --- | --- | --- |
| `src/lib/admin-lost-found.ts:169` | reservations | user | select | 고침 | collectReservations | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |
| `src/lib/admin-maintenance.ts:137` | reservations | user | select | 고침 | loadReservations | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |
| `src/lib/beds24/process-webhook-booking.ts:380` | reservations | unknown | update | 고침(확인 필요) | upsertReservationByBookingIdentity | 1개: Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 1개: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/lib/beds24/process-webhook-booking.ts:395` | reservations | unknown | upsert | 고침(확인 필요) | upsertReservationByBookingIdentity | 1개: Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 1개: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/lib/beds24/reservations-backfill.ts:474` | beds24_integration_sync_state | unknown | upsert | 고침(확인 필요) | writeBeds24ModifiedCursor | upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/lib/beds24/room-sync.ts:345` | rooms | unknown | upsert | 고침(확인 필요) | upsertRoom | 1개: Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 2개: upsert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 · insert 값이 리터럴이 아님 — organization_id 확인 불가 · 약한 조건: upsert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 |
| `src/lib/beds24/room-sync.ts:399` | rooms | unknown | update | 고침(확인 필요) | upsertRoom | 1개: Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 2개: upsert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 · insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/beds24/room-sync.ts:423` | rooms | unknown | insert | 고침(확인 필요) | upsertRoom | 1개: Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 2개: upsert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 · insert 값이 리터럴이 아님 — organization_id 확인 불가 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/beds24/sync-targets-server.ts:61` | organization_settings | service(추정) | select | 고침(확인 필요) | readFallbackByOrganization | .in(organization_id) — 여러 조직을 열 수 있음 · 약한 조건: .in(organization_id) — 여러 조직을 열 수 있음 |
| `src/lib/beds24/webhook-events.ts:99` | beds24_webhook_events | unknown | insert | 고침(확인 필요) | recordBeds24WebhookRejection | insert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 · 약한 조건: insert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 |
| `src/lib/tasks.ts:463` | reservations | user | select | 고침 | hydrate | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |
| `src/lib/tasks.ts:469` | properties | user | select | 고침 | hydrate | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |
| `src/lib/tasks.ts:472` | rooms | user | select | 고침 | hydrate | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |

### 3-4. 메시지 (14)

| 파일:줄 | 표 | 클라이언트 | 동작 | 판정 | 함수 | 메모 |
| --- | --- | --- | --- | --- | --- | --- |
| `src/lib/beds24/reviews-sync.ts:745` | external_reviews | service(추정) | upsert | 고침(확인 필요) | syncOrganizationReviewsInScope | 1개: Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 1개: upsert 값이 리터럴이 아님 — organization_id 확인 불가 · 약한 조건: upsert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/beds24/reviews-sync.ts:754` | external_reviews | service(추정) | upsert | 고침(확인 필요) | syncOrganizationReviewsInScope | 1개: Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 1개: upsert 값이 리터럴이 아님 — organization_id 확인 불가 · 약한 조건: upsert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/external-reviews.ts:721` | external_reviews | unknown | select | 고침(확인 필요) | convertReviewToComplaint | 클라이언트 · 조직 출처를 정적으로 못 따라감 |
| `src/lib/guest-messages/ai-assist-server.ts:407` | guest_reply_assist_events | unknown | insert | 고침(확인 필요) | insertEvent | 클라이언트 · 조직 출처를 정적으로 못 따라감 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/guest-messages/auto-rules-server.ts:109` | auto_message_rules | unknown | insert | 고침(확인 필요) | createAutoRule | insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/lib/guest-messages/auto-scheduler.ts:668` | auto_message_runs | unknown | upsert | 고침(확인 필요) | runAutoMessagePlanner | 조직별 계획 줄 upsert — 줄에 조직이 담기는지 확인 · 약한 조건: upsert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/guest-messages/store.ts:75` | guest_message_channel_state | unknown | upsert | 고침(확인 필요) | recordChannelState | upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/lib/guest-messages/store.ts:243` | guest_conversations | unknown | insert | 고침(확인 필요) | ensureConversation | insert 값이 리터럴이 아님 — organization_id 확인 불가 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/guest-messages/store.ts:325` | guest_messages | unknown | update | 고침(확인 필요) | mergeEcho | 클라이언트 · 조직 출처를 정적으로 못 따라감 |
| `src/lib/review-translate.ts:280` | external_reviews | service(추정) | select | 고침 | translateReviewPart | 읽은 뒤 코드에서 조직 비교 — 쿼리 조건으로 옮김 |
| `src/lib/review-translate.ts:290` | review_translations | service(추정) | select | 고침 | translateReviewPart | 1개: 서비스 롤 — 조직 조건 추가(id 로만 찾음) · 1개: upsert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 |
| `src/lib/review-translate.ts:330` | review_translations | service(추정) | upsert | 고침 | translateReviewPart | 1개: 서비스 롤 — 조직 조건 추가(id 로만 찾음) · 1개: upsert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 · 약한 조건: upsert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 |
| `src/lib/review-translate.ts:376` | external_reviews | service(추정) | select | 고침 | currentSourceHashes | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/review-translate.ts:409` | review_translations | service(추정) | select | 고침 | getStoredTranslationsForReviews | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |

### 3-5. 근태/급여 (33)

| 파일:줄 | 표 | 클라이언트 | 동작 | 판정 | 함수 | 메모 |
| --- | --- | --- | --- | --- | --- | --- |
| `src/actions/payroll-settings.ts:124` | payroll_member_settings | service | upsert | 고침(확인 필요) | saveMemberPayrollSetting | upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/actions/payroll-settings.ts:257` | org_payroll_settings | service | upsert | 고침(확인 필요) | saveOrgPayrollSettings | upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/actions/users.ts:562` | attendance_sessions | service | select | 고침 | deleteMember | 다른 조직 이력까지 세어 「이력 있음」 — 다른 회사 존재가 드러남. 3단계에서 고침: 이 조직 이력만 세고 계정 삭제는 따로 판단 |
| `src/actions/users.ts:564` | annual_leave_requests | service | select | 고침 | deleteMember | 다른 조직 이력까지 세어 「이력 있음」 — 다른 회사 존재가 드러남. 3단계에서 고침: 이 조직 이력만 세고 계정 삭제는 따로 판단 |
| `src/app/account/id-card/actions.ts:242` | staff_id_documents | service | select | 고침 | reviewIdDocument | 입력 id 로 읽고 코드에서 row.organization_id 비교 — 쿼리 조건으로 옮김 |
| `src/app/admin/attendance/actions.ts:1517` | attendance_sites | service | select | 고침 | buildUserPayrollExportData | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/attendance/actions.ts:1768` | transport_reimbursement_reports | service | select | 고침 | setTransportReportReview | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/attendance/actions.ts:186` | attendance_qr_tokens | service | select | 고침 | submitAttendanceScan | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/attendance/actions.ts:274` | attendance_breaks | service | select | 고침 | submitAttendanceScan | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/attendance/actions.ts:474` | attendance_breaks | service | select | 고침 | startBreak | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/attendance/actions.ts:513` | attendance_breaks | service | select | 고침 | endBreak | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/attendance/actions.ts:529` | attendance_breaks | service | update | 고침 | endBreak | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/attendance/actions.ts:817` | attendance_correction_requests | service | insert | 고침(확인 필요) | createAttendanceCorrectionRequest | insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/app/mobile/attendance/transport/actions.ts:339` | transport_reimbursement_items | service(추정) | select | 고침 | loadOwnItem | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/attendance/transport/actions.ts:590` | transport_reimbursement_item_images | service(추정) | select | 고침 | deleteTransportItemImageAction | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/admin-attendance.ts:855` | attendance_breaks | service(추정) | select | 고침 | loadPayrollMonthLinks | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/annual-leave-requests-server.ts:132` | annual_leave_requests | service(추정) | insert | 고침 | createLeaveRequest | 서비스 롤 — 조직 조건 추가(id 로만 찾음) · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/attendance-history.ts:192` | attendance_breaks | service(추정) | select | 고침 | loadBreaks | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/attendance-pay.ts:192` | attendance_breaks | service(추정) | select | 고침 | loadClosedBreakSeconds | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/attendance-roster.ts:137` | attendance_sites | service | select | 고침 | getAttendanceRoster | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/attendance-roster.ts:139` | attendance_breaks | service | select | 고침 | getAttendanceRoster | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/attendance-sessions.ts:141` | attendance_breaks | service | select | 고침 | getCurrentOpenSession | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/attendance-sites.ts:282` | attendance_qr_tokens | service | select | 고침 | getSiteNameByActiveQrToken | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/attendance-trusted-device.ts:89` | attendance_trusted_devices | service | select | 고침(확인 필요) | resolveTrustedDevice | 기기 토큰 해시로 찾음(전역 유일) — 세션 조직과 같은지 조건 추가 |
| `src/lib/attendance-trusted-device.ts:142` | attendance_trusted_devices | service | select | 고침 | rememberTrustedDevice | 토큰 해시로만 찾아 다른 조직의 기기 신뢰까지 끊을 수 있음(revoke) — 3단계에서 고침: organization_id 조건 추가 |
| `src/lib/attendance-trusted-device.ts:154` | attendance_trusted_devices | service | update | 고침 | rememberTrustedDevice | 토큰 해시로만 찾아 다른 조직의 기기 신뢰까지 끊을 수 있음(revoke) — 3단계에서 고침: organization_id 조건 추가 |
| `src/lib/attendance-trusted-device.ts:167` | attendance_trusted_devices | service | update | 고침 | rememberTrustedDevice | 토큰 해시로만 찾아 다른 조직의 기기 신뢰까지 끊을 수 있음(revoke) — 3단계에서 고침: organization_id 조건 추가 |
| `src/lib/attendance-trusted-device.ts:207` | attendance_trusted_devices | service | update | 고침(확인 필요) | forgetTrustedDevice | 기기 토큰 해시로 찾음(전역 유일) — 세션 조직과 같은지 조건 추가 |
| `src/lib/staff-documents/insert-retry.ts:19` | staff_id_documents | service(추정) | select | 고침 | alreadySavedCurrent | 읽은 뒤 코드에서 조직 비교 — 쿼리 조건으로 옮김 |
| `src/lib/transport-reimbursement.ts:242` | transport_reimbursement_items | service(추정) | select | 고침 | getTransportItems | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/transport-reimbursement.ts:257` | transport_reimbursement_item_images | service(추정) | select | 고침 | getTransportItems | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/transport-reimbursement.ts:574` | transport_reimbursement_items | service(추정) | select | 고침 | syncReportTotalAmount | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/transport-reimbursement.ts:582` | transport_reimbursement_reports | service(추정) | update | 고침 | syncReportTotalAmount | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |

### 3-6. 나머지 (72)

| 파일:줄 | 표 | 클라이언트 | 동작 | 판정 | 함수 | 메모 |
| --- | --- | --- | --- | --- | --- | --- |
| `src/actions/board-moderation.ts:26` | board_posts | service | select | 고침 | loadTarget | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/actions/board-moderation.ts:35` | board_comments | service | select | 고침 | loadTarget | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/actions/board-moderation.ts:124` | board_reports | service | select | 고침 | withdrawBoardReport | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/actions/checkin/settings.ts:154` | property_settings | service(추정) | insert | 고침(확인 필요) | saveCheckinPropertySettings | insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/actions/slack-integration.ts:181` | organization_slack_targets | service | upsert | 고침(확인 필요) | setSlackTargetChannel | upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: upsert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/actions/users.ts:64` | memberships | service | select | 고침(확인 필요) | getCurrentRole | 역할을 아무 조직 소속에서 1개 집음 — 세션 조직으로 |
| `src/actions/users.ts:77` | memberships | service | select | 고침(확인 필요) | getMembership | 소속 id 로 읽고 뒤에서 조직 확인 — 조건으로 옮김 |
| `src/app/admin/announcements/actions.ts:96` | announcements | service | select | 고침 | getAnnouncement | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/actions.ts:108` | announcements | service | select | 고침 | announcementExists | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/actions.ts:410` | announcements | service | update | 고침 | updateAnnouncementStatus | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/actions.ts:470` | announcements | service | delete | 고침 | deleteAnnouncement | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/actions.ts:645` | announcements | service | update | 고침 | saveAnnouncementConsole | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/actions.ts:786` | announcements | service | update | 고침 | setAnnouncementStatusConsole | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/actions.ts:838` | announcements | service | delete | 고침 | deleteAnnouncementConsole | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/announcements/orphan-cleanup-actions.ts:82` | announcements | service | select | 고침(확인 필요) | getReferencedPaths | 고아 이미지 정리 — 참조 경로를 모든 조직에서 모음(의도 확인) |
| `src/app/admin/tasks/actions.ts:329` | tasks | service | insert | 고침 | createConsoleTask | 1개: 서비스 롤 — 조직 조건 추가(id 로만 찾음) · 1개: insert 값이 리터럴이 아님 — organization_id 확인 불가 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/tasks/actions.ts:354` | tasks | service | delete | 고침 | createConsoleTask | 1개: 서비스 롤 — 조직 조건 추가(id 로만 찾음) · 1개: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/tasks/actions.ts:1614` | projects | service | delete | 고침 | createConsoleProject | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/tasks/actions.ts:1754` | tasks | service | update | 고침 | deleteConsoleProjectSection | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/tasks/actions.ts:1796` | projects | service | update | 고침 | inviteConsoleProjectMembers | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/tasks/actions.ts:1833` | projects | service | update | 고침 | removeConsoleProjectMember | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/admin/users/invites/page.tsx:65` | invite_codes | service | select | 고침(확인 필요) | AdminUsersInvitesPage | .in(organization_id) — 여러 조직을 열 수 있음 · 약한 조건: .in(organization_id) — 여러 조직을 열 수 있음 |
| `src/app/mobile/board/[id]/actions.ts:54` | board_posts | service | select | 고침 | loadPostMeta | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/board/[id]/actions.ts:246` | board_posts | service | select | 고침 | getBoardAttachmentDownloadUrl | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/board/[id]/actions.ts:285` | board_comments | service | select | 고침 | deleteBoardComment | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/board/[id]/actions.ts:329` | board_comments | service | select | 고침 | restoreBoardComment | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/board/[id]/actions.ts:502` | board_posts | service | select | 고침 | updateBoardPost | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/suggestions/actions.ts:574` | staff_suggestion_comments | service | select | 고침 | updateStaffSuggestionComment | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/suggestions/actions.ts:624` | staff_suggestion_comments | service | select | 고침 | deleteStaffSuggestionComment | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/tasks/[id]/actions.ts:876` | tasks | service | update | 고침 | shareTaskWithUsers | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/tasks/[id]/actions.ts:956` | tasks | service | update | 고침 | removeTaskParticipant | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/tasks/new/actions.ts:58` | tasks | service | delete | 고침 | quickCreateTask | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/tasks/new/actions.ts:105` | tasks | service | delete | 고침 | quickCreateTodayTask | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/tasks/new/actions.ts:154` | tasks | service | delete | 고침 | quickCreateTomorrowTask | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/tasks/projects/actions.ts:121` | projects | service | delete | 고침 | createProject | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/tasks/projects/actions.ts:224` | tasks | service | update | 고침 | deleteProjectSection | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/tasks/projects/actions.ts:334` | projects | service | update | 고침 | inviteProjectMembers | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/tasks/projects/actions.ts:376` | projects | service | update | 고침 | removeProjectMember | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/tasks/projects/actions.ts:402` | projects | service | update | 고침 | leaveProject | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/app/mobile/users/invites/page.tsx:39` | invite_codes | service | select | 고침(확인 필요) | MobileInvitesPage | .in(organization_id) — 여러 조직을 열 수 있음 · 약한 조건: .in(organization_id) — 여러 조직을 열 수 있음 |
| `src/lib/admin-announcements.ts:149` | memberships | service | select | 고침(확인 필요) | getAdminAnnouncements | 1개: 내 소속 조직 목록(user_id) · 1개: .in(organization_id) — 여러 조직을 열 수 있음 |
| `src/lib/admin-announcements.ts:206` | announcements | service | select | 고침(확인 필요) | getAdminAnnouncements | .in(organization_id) — 여러 조직을 열 수 있음 · 약한 조건: .in(organization_id) — 여러 조직을 열 수 있음 |
| `src/lib/admin-announcements.ts:225` | memberships | service | select | 고침(확인 필요) | getAdminAnnouncements | 1개: 내 소속 조직 목록(user_id) · 1개: .in(organization_id) — 여러 조직을 열 수 있음 · 약한 조건: .in(organization_id) — 여러 조직을 열 수 있음 |
| `src/lib/admin-announcements.ts:278` | announcement_reads | service | select | 고침 | getAdminAnnouncements | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/admin-announcements.ts:282` | announcement_popup_dismissals | service | select | 고침 | getAdminAnnouncements | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/announcements.ts:133` | announcement_comments | service | select | 고침 | getAnnouncementCommentCounts | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/announcements.ts:303` | announcement_reads | service | select | 고침 | getAnnouncementReadAt | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/announcements.ts:318` | announcement_reads | service | select | 고침 | getReadAnnouncementIds | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/announcements.ts:388` | announcement_reads | service | select | 고침 | getAnnouncementReadSummary | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/announcements.ts:437` | announcement_popup_dismissals | service | select | 고침 | getPopupDismissals | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/automation/runner.ts:146` | automation_runs | unknown | insert | 고침(확인 필요) | deliver | 1개: 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) · 1개: insert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 · 약한 조건: insert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 |
| `src/lib/automation/runner.ts:176` | automation_runs | unknown | update | 고침(확인 필요) | deliver | 1개: 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) · 1개: insert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 |
| `src/lib/board-moderation.ts:159` | board_posts | service | select | 고침 | listPendingBoardReports | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/board-moderation.ts:163` | board_comments | service | select | 고침 | listPendingBoardReports | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/board-moderation.ts:187` | board_comments | service | select | 고침 | listPendingBoardReports | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/board-moderation.ts:345` | board_posts | service | select | 고침 | listMyBoardReports | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/board-moderation.ts:347` | board_comments | service | select | 고침 | listMyBoardReports | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/board-queries.ts:115` | board_comments | unknown | select | 고침(확인 필요) | hydratePosts | 클라이언트 · 조직 출처를 정적으로 못 따라감 |
| `src/lib/board-queries.ts:384` | board_posts | user | select | 고침 | getBoardPost | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |
| `src/lib/board-queries.ts:399` | board_comments | user | select | 고침 | getBoardPost | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |
| `src/lib/identity-rows.ts:82` | membership_permission_overrides | service | select | 고침 |  | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/notifications/create.ts:425` | bug_reports | service | select | 고침(확인 필요) | notifyBugReportStatusChanged | organizationId 안 넘어오면 보고 id 로 조직을 찾음 — 호출부가 넘기게 |
| `src/lib/projects.ts:145` | tasks | user | select | 고침 | getVisibleProjects | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |
| `src/lib/recruit/ingest.ts:273` | job_applications | service | insert | 고침(확인 필요) | ingestJobApplication | insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/lib/slack/integration.ts:166` | organization_integrations | service | insert | 고침(확인 필요) | completeSlackInstall | insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) · 약한 조건: insert 값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로) |
| `src/lib/suggestions-queries.ts:141` | staff_suggestion_references | user | select | 고침 | getSuggestionListData | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |
| `src/lib/suggestions-queries.ts:144` | staff_suggestion_comments | user | select | 고침 | getSuggestionListData | 사용자 클라이언트 — RLS 가 소속 조직 전부를 연다, 조건 추가 |
| `src/lib/task-occurrences.ts:115` | task_occurrence_state | service | delete | 고침 | clearOccurrenceState | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/task-occurrences.ts:136` | task_occurrence_state | service | delete | 고침 | clearSkippedOccurrenceState | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/task-occurrences.ts:174` | task_occurrence_state | service | select | 고침 | resolvedOccurrenceDates | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/task-occurrences.ts:193` | task_occurrence_state | service | select | 고침 | occurrenceStatesForTask | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |
| `src/lib/task-occurrences.ts:241` | task_occurrence_state | service | delete | 고침 | releaseAbsorbedOccurrences | 서비스 롤 — 조직 조건 추가(id 로만 찾음) |

## 4. 부모로 확인 — organization_id 없는 자식 표 (82)

자식 표: `board_post_reads` → `board_posts` · `board_reactions` → `board_posts` · `linen_return_record_items` → `linen_return_records` · `project_participants` → `projects` · `project_sections` → `projects` · `task_participants` → `tasks` · `task_updates` → `tasks`. 부모 행이 세션 조직인지 앞에서 확인하는지 3단계에서 본다.

| 파일:줄 | 표 | 클라이언트 | 동작 | 함수 | 이유 |
| --- | --- | --- | --- | --- | --- |
| `src/actions/task-report.ts:135` | task_updates | user | select | generateDailyReport | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/actions/task-report.ts:148` | task_updates | user | select | generateDailyReport | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/attendance/actions.ts:2041` | hourly_rate_history | service | delete | setHourlyRate | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2045` | hourly_rate_history | service | delete | setHourlyRate | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2051` | hourly_rate_history | service | update | setHourlyRate | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2055` | hourly_rate_history | service | delete | setHourlyRate | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2201` | employment_type_history | service | delete | setEmploymentType | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2203` | employment_type_history | service | delete | setEmploymentType | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2209` | employment_type_history | service | update | setEmploymentType | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/attendance/actions.ts:2213` | employment_type_history | service | delete | setEmploymentType | id 는 위에서 organization_id 조건으로 읽은 행 · 방금 넣은 행에서 옴 — 조직 조건만 덧붙이면 닫힘 |
| `src/app/admin/linen-return/actions.ts:189` | linen_return_record_items | user | select | updateAdminLinenRecord | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/linen-return/actions.ts:261` | linen_return_record_items | user | select | deleteAdminLinenRecord | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:351` | task_participants | service | insert | createConsoleTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/tasks/actions.ts:361` | task_updates | service | insert | createConsoleTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:453` | task_updates | service | insert | completeInternal | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:514` | task_updates | service | insert | reopenInternal | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:594` | task_updates | service | insert | setConsoleTaskStatus | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/tasks/actions.ts:828` | task_updates | service | insert | updateConsoleTaskCore | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:1016` | task_participants | service(추정) | delete | rollbackAddedParticipants | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:1057` | task_participants | service | delete | shareConsoleTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:1073` | task_participants | service | insert | shareConsoleTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/tasks/actions.ts:1077` | task_updates | service | insert | shareConsoleTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:1158` | task_updates | service | insert | addConsoleNote | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:1255` | task_participants | service | delete | leaveConsoleTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:1411` | task_participants | service | delete | bulkDeleteConsoleTasks | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:1611` | project_participants | service | insert | createConsoleProject | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/tasks/actions.ts:1710` | project_sections | service | insert | addConsoleProjectSection | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:1729` | project_sections | service | update | renameConsoleProjectSection | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:1763` | project_sections | service | delete | deleteConsoleProjectSection | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/admin/tasks/actions.ts:1794` | project_participants | service | insert | inviteConsoleProjectMembers | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/admin/tasks/actions.ts:1824` | project_participants | service | delete | removeConsoleProjectMember | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/attendance/actions.ts:241` | attendance_sessions | service | update | submitAttendanceScan | 근무 id 는 위에서 organization_id 조건으로 읽은 열린 근무(openSession)에서 옴 |
| `src/app/mobile/attendance/actions.ts:396` | attendance_sessions | service | update | submitAttendanceScan | 근무 id 는 위에서 organization_id 조건으로 읽은 열린 근무(openSession)에서 옴 |
| `src/app/mobile/board/[id]/actions.ts:88` | board_post_reads | service | upsert | markBoardPostRead | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/board/[id]/actions.ts:393` | board_reactions | service | select | toggleBoardReaction | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/board/[id]/actions.ts:402` | board_reactions | service | delete | toggleBoardReaction | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/board/[id]/actions.ts:411` | board_reactions | service | upsert | toggleBoardReaction | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/[id]/actions.ts:408` | task_updates | service | insert | updateTaskCore | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/[id]/actions.ts:477` | project_sections | service | select | restoreTaskToProject | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/[id]/actions.ts:639` | task_updates | service | insert | completeTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/[id]/actions.ts:683` | task_updates | service | insert | completeTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/[id]/actions.ts:728` | task_updates | service | insert | reopenTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/[id]/actions.ts:760` | task_updates | service | insert | reopenTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/[id]/actions.ts:821` | task_updates | service | insert | setTaskProgress | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/mobile/tasks/[id]/actions.ts:869` | task_participants | service | insert | shareTaskWithUsers | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/mobile/tasks/[id]/actions.ts:882` | task_participants | service | delete | shareTaskWithUsers | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/[id]/actions.ts:888` | task_updates | service | insert | shareTaskWithUsers | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/[id]/actions.ts:943` | task_participants | service | delete | removeTaskParticipant | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/[id]/actions.ts:1258` | task_updates | service | insert | addTaskUpdate | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/new/actions.ts:52` | task_participants | service | insert | quickCreateTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/new/actions.ts:99` | task_participants | service | insert | quickCreateTodayTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/new/actions.ts:148` | task_participants | service | insert | quickCreateTomorrowTask | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/projects/actions.ts:118` | project_participants | service | insert | createProject | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/mobile/tasks/projects/actions.ts:179` | project_sections | service | insert | addProjectSection | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/projects/actions.ts:203` | project_sections | service | update | renameProjectSection | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/projects/actions.ts:235` | project_sections | service | delete | deleteProjectSection | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/projects/actions.ts:278` | project_sections | service | update | reorderProjectSections | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/projects/actions.ts:327` | project_participants | service | insert | inviteProjectMembers | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/app/mobile/tasks/projects/actions.ts:367` | project_participants | service | delete | removeProjectMember | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/app/mobile/tasks/projects/actions.ts:393` | project_participants | service | delete | leaveProject | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/admin-linen-returns.ts:216` | linen_return_record_items | user | select | getAdminLinenReturns | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/attendance-review.ts:357` | attendance_breaks | service(추정) | select | loadBreakTotals | session_id 는 organization_id 조건으로 읽은 근무에서 옴 |
| `src/lib/board-moderation.ts:186` | board_reactions | service | select | listPendingBoardReports | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/board-queries.ts:113` | board_post_reads | unknown | select | hydratePosts | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/board-queries.ts:119` | board_reactions | unknown | select | hydratePosts | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/board-queries.ts:404` | board_reactions | user | select | getBoardPost | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/board-queries.ts:597` | board_post_reads | user | select | hasReadBoardPost | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/board-queries.ts:618` | board_post_reads | service | upsert | ensureBoardPostRead | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/guest-messages/task-link-server.ts:79` | task_participants | unknown | select | participantTaskIds | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/linen-returns.ts:179` | linen_return_record_items | user | select | hydrateRecords | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/projects.ts:141` | project_participants | user | select | getVisibleProjects | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/projects.ts:218` | project_participants | user | select | getProjectDetail | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/projects.ts:222` | project_sections | user | select | getProjectDetail | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/task-create.ts:207` | task_participants | service | insert | createTaskRecord | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 · 약한 조건: insert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/task-create.ts:217` | task_updates | service | insert | createTaskRecord | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/task-images.ts:220` | task_updates | service(추정) | select | collectProjectImageUrls | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/tasks.ts:327` | project_participants | user | select | getProjectMembership | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/tasks.ts:422` | task_participants | user | select | hydrate | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/tasks.ts:587` | task_participants | user | select |  | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/tasks.ts:588` | project_participants | user | select |  | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/tasks.ts:826` | task_updates | user | select | getTaskCompletions | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |
| `src/lib/tasks.ts:953` | task_updates | user | select | getTaskDetail | 자식 표 — 부모 행이 세션 조직인지 먼저 확인했는지 |

## 5. 연결 단위 (57)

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
| `src/lib/beds24/price-job-targets.ts:60` | beds24_price_jobs | service(추정) | select | queuedPriceJobOrganizations | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:271` | beds24_price_jobs | unknown | update | claimNextJob | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:284` | beds24_price_jobs | unknown | update | claimNextJob | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:376` | beds24_price_jobs | unknown | update | absorbSiblingJobs | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:550` | room_daily_rates | unknown | upsert | patchLocalRates | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 약한 조건: upsert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/beds24/price-job-worker.ts:634` | beds24_price_jobs | unknown | update | runNextPriceJobInScope | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:711` | beds24_price_jobs | unknown | update | runNextPriceJobInScope | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:731` | beds24_price_jobs | unknown | update | runNextPriceJobInScope | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:865` | beds24_price_jobs | unknown | update | runNextPriceJobInScope | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-job-worker.ts:912` | beds24_price_jobs | unknown | update | runNextPriceJobInScope | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/price-webhook.ts:171` | beds24_deferred_refreshes | unknown | delete | clearDeferredRefresh | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/process-webhook-booking.ts:172` | reservations | unknown | select | deleteStaleRowsForSameBooking | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/process-webhook-booking.ts:207` | reservations | unknown | delete | deleteStaleRowsForSameBooking | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/process-webhook-booking.ts:597` | properties | unknown | select | processBeds24WebhookBooking | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/property-rates-state.ts:74` | properties | unknown | select | listNetCandidates | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/property-rates-state.ts:75` | beds24_property_rates_state | unknown | select | listNetCandidates | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/property-rates-state.ts:106` | beds24_property_rates_state | unknown | upsert | upsertState | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 약한 조건: upsert 값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가 |
| `src/lib/beds24/property-rates-state.ts:175` | beds24_property_rates_state | unknown | select | readMissedContext | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/property-rates-state.ts:180` | beds24_deferred_refreshes | unknown | select | readMissedContext | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservation-lookup.ts:104` | reservations | unknown | update | cancelReservationRowsByOriginalBookingId | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservation-lookup.ts:159` | reservations | unknown | update | cleanupActiveRowsForCancelledBooking | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservation-lookup.ts:230` | reservations | unknown | update | finalizeCancelledBookingConsistency | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservation-lookup.ts:279` | reservations | unknown | delete | finalizeCancelledBookingConsistency | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservation-lookup.ts:291` | reservations | unknown | delete | finalizeCancelledBookingConsistency | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:869` | rooms | unknown | select | backfillBeds24Reservations | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:1022` | reservations | unknown | upsert | backfillBeds24Reservations | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 · 약한 조건: upsert 값이 리터럴이 아님 — organization_id 확인 불가 |
| `src/lib/beds24/reservations-backfill.ts:1285` | reservations | unknown | select | recoverReservationsRoomLabels | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:1326` | external_reviews | unknown | update | recoverReservationsRoomLabels | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:1338` | reservations | unknown | delete | recoverReservationsRoomLabels | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:1349` | reservations | unknown | update | recoverReservationsRoomLabels | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:1428` | reservations | unknown | delete | recoverReservationRoomLabelById | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/reservations-backfill.ts:1436` | reservations | unknown | update | recoverReservationRoomLabelById | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/review-room-relink.ts:340` | external_reviews | service(추정) | update | relinkReviewRooms | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/room-sync.ts:122` | properties | unknown | update | upsertPropertyByExternalId | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/room-sync.ts:156` | properties | unknown | update | upsertPropertyByExternalId | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/room-sync.ts:667` | rooms | unknown | select | syncBeds24PropertyRoomSnapshotForOrganization | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/unverified-recheck.ts:108` | properties | unknown | select | loadMarkedBookings | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/webhook-integration-auth.ts:39` | organization_integrations | service | select | loadIntegration | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/webhook-organization.ts:48` | rooms | unknown | select | readRoomOrganizationIds | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/webhook-organization.ts:68` | properties | unknown | select | readMappedOrganizationIds | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/beds24/webhook-organization.ts:78` | rooms | unknown | select | readMappedOrganizationIds | Beds24 계정 단위 처리 — 0-C 에서 연결 → 조직 |
| `src/lib/guest-messages/auto-scheduler.ts:859` | reservations | unknown | select | planAutoMessagesAfterWebhook | 웹훅 예약 id → 조직 찾기 — 0-C 연결 단위 |
| `src/lib/guest-messages/auto-scheduler.ts:864` | reservations | unknown | select | planAutoMessagesAfterWebhook | 웹훅 예약 id → 조직 찾기 — 0-C 연결 단위 |
| `src/lib/guest-messages/auto-scheduler.ts:872` | reservations | unknown | select | planAutoMessagesAfterWebhook | 웹훅 예약 id → 조직 찾기 — 0-C 연결 단위 |
| `src/lib/guest-messages/backfill.ts:343` | guest_conversations | service(추정) | select | ingestPage | Beds24 예약 번호 → 대화 주인 조직 찾기 — 0-C 연결 단위 |
| `src/lib/guest-messages/reconcile.ts:248` | guest_conversations | service(추정) | select | reconcileGuestMessages | Beds24 예약 번호 → 대화 주인 조직 찾기 — 0-C 연결 단위 |
| `src/lib/recruit/ingest.ts:46` | organization_settings | service | select | resolveRecruitTarget | 채용 연동 대상 조직 찾기(설정 하나) — 연결 단위 |

## 6. 사람 단위 (9)

한 사람(user_id)의 소속 전부를 일부러 보는 곳 — 조직 조건을 붙이면 오히려 틀린다.

| 파일:줄 | 표 | 클라이언트 | 동작 | 함수 | 이유 |
| --- | --- | --- | --- | --- | --- |
| `src/actions/users.ts:155` | memberships | service | select | countOtherOrgMemberships | 다른 조직 소속 수를 일부러 센다(계정 차단 · 삭제 판단) |
| `src/app/account/actions.ts:23` | memberships | service | select | isLastActiveOwnerSomewhere | 내 계정 삭제 — 내 모든 조직 소속 |
| `src/app/account/actions.ts:89` | memberships | service | update | deleteAccount | 내 계정 삭제 — 내 모든 조직 소속 |
| `src/lib/identity-rows.ts:77` | memberships | service | select |  | 세션 만들기 — 내 소속 전부에서 조직을 고른다 |
| `src/lib/invite-codes-server.ts:257` | memberships | service | select | listManageableOrganizations | 내가 관리할 수 있는 조직 목록(user_id) |
| `src/lib/organization-switch-server.ts:13` | memberships | service | select | hasActiveMembership | 초대 가입 전 active 소속이 있는지(user_id) |
| `src/lib/organization-switch-server.ts:42` | memberships | service | select | isBlockedCrossOrgJoin | 초대 가입 전 내 active 소속 전부(user_id) — 다른 회사 가입 막기(0-F 끝나면 지움) |
| `src/lib/user-management-access.ts:31` | memberships | service | select | actorCanOpenUserManagement | 내 소속 중 관리 가능한 곳이 있는지(user_id) |
| `src/lib/user-management-data.ts:230` | memberships | service | select | loadMemberPanel | 이 사람이 다른 조직에도 있는지 표시(일부러 다른 조직) |

## 7. 플랫폼 (16)

조직 전부를 일부러 도는 크론 · 개발자 화면 · 입구(초대 코드) — 크론은 `forEachOrganization()` 으로 옮길 후보.

| 파일:줄 | 표 | 클라이언트 | 동작 | 함수 | 이유 |
| --- | --- | --- | --- | --- | --- |
| `src/app/admin/settings/organization/page.tsx:56` | memberships | service | select | AdminOrganizationSettingsPage | 개발자용 전체 조직 목록 · 조직별 인원 |
| `src/app/api/tasks/report-tick/route.ts:54` | task_report_schedules | service | update | finish | 업무일지 보내기 크론 — 행 id 로 마무리 |
| `src/lib/auth-invite.ts:32` | invite_codes | service | select | validateInviteCode | 초대 코드로 조직을 찾는 입구 — 코드가 조직을 정함 |
| `src/lib/automation/runner.ts:202` | automation_runs | unknown | select | releaseStuckClaims | 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) |
| `src/lib/automation/runner.ts:211` | automation_runs | unknown | update | releaseStuckClaims | 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) |
| `src/lib/automation/runner.ts:250` | automation_runs | unknown | update | retryFailedEventDeliveries | 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) |
| `src/lib/automation/runner.ts:326` | automation_runs | unknown | update | sendOpsFallback | 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) |
| `src/lib/automation/runner.ts:1041` | automation_jobs | unknown | select | runAutomationTick | 자동화 크론 — 활성 조직 전부를 돈다(forEachOrganization 후보) |
| `src/lib/guest-messages/auto-scheduler.ts:815` | auto_message_rules | unknown | select | loadOrgsWithEnabledRules | 자동 안내 켠 조직 목록 — 크론 입구 |
| `src/lib/lost-found-purge.ts:38` | lost_items | service(추정) | select | purgeDisposedLostItems | 폐기 분실물 정리 크론 — 모든 조직(행의 organization_id 로 경로 확인) |
| `src/lib/notifications/task-reminders.ts:139` | task_participants | unknown | select | runTaskReminders | 할 일 알림 크론 — 모든 조직 task id 묶음 |
| `src/lib/notifications/task-reminders.ts:159` | task_occurrence_state | unknown | select | runTaskReminders | 할 일 알림 크론 — 모든 조직 task id 묶음 |
| `src/lib/ops-stats.ts:250` | ops_stats_months | unknown | select | processDirtyOpsStats | 1분 틱 — dirty 달을 조직 구분 없이 처리(행의 organization_id 사용) |
| `src/lib/organization-switch-server.ts:54` | invite_codes | service | select | isBlockedCrossOrgJoin | 초대 코드로 대상 조직을 찾는 입구 — 코드가 조직을 정함(0-F 끝나면 지움) |
| `src/lib/slack/integration.ts:74` | organization_integrations | service | select | teamUsedByOtherOrganization | 같은 Slack 팀을 다른 조직이 쓰는지 일부러 전체 확인 |
| `src/lib/staff-documents/retention.ts:31` | memberships | service(추정) | select | cleanupExpiredIdDocuments | 보관 기한 지난 서류 정리 크론 — 모든 조직 |

## 9. 표 이름이 변수인 `.from()` (16)

검사기가 표를 모른다 — 3단계에서 손으로 본다. 수는 `ORG_SCOPE_DYNAMIC_FROM` 에 고정.

| 파일:줄 | 함수 | 인자 |
| --- | --- | --- |
| `src/actions/request-delete.ts:70` | deleteRequestRow | `table` |
| `src/actions/request-delete.ts:94` | deleteRequestRow | `table` |
| `src/app/admin/attendance/actions.ts:1893` | planPastGapFill | `table` |
| `src/lib/complaints.ts:275` | assertLinksInOrg | `table` |
| `src/lib/complaints.ts:301` | findBySubmission | `table` |
| `src/lib/complaints.ts:329` | insertOnce | `table` |
| `src/lib/complaints.ts:336` | insertOnce | `table` |
| `src/lib/guest-messages/task-link-server.ts:59` | loadTargets | `spec.table` |
| `src/lib/guest-messages/task-link-server.ts:155` | isOwnFreshTarget | `TARGET_TABLES[input.targetType].table` |
| `src/lib/request-resend.ts:28` | isOwnResentRequest | `table` |
| `src/lib/room-links-write.ts:60` | writeLinkRow | `args.table` |
| `src/lib/room-links-write.ts:64` | writeLinkRow | `args.table` |
| `src/lib/room-links-write.ts:72` | writeLinkRow | `args.table` |
| `src/lib/room-links-write.ts:80` | writeLinkRow | `args.table` |
| `src/lib/room-links-write.ts:131` | saveRoomListingLinkFor | `manual ? "room_link_rooms" : "rooms"` |
| `src/lib/task-linked-context.ts:22` | check | `table` |

## 10. 확인됨 — 파일별 수 (1262)

줄마다 적지 않는다(문서 크기). 파일 안 줄은 검사기를 돌려 본다.

| 파일 | 확인됨 |
| --- | --- |
| `src/actions/board-moderation.ts` | 11 |
| `src/actions/checkin/calls.ts` | 6 |
| `src/actions/checkin/devices.ts` | 6 |
| `src/actions/checkin/settings.ts` | 5 |
| `src/actions/checkin/stays.ts` | 5 |
| `src/actions/cleaning-assign-guards.ts` | 4 |
| `src/actions/cleaning-assign-room.ts` | 4 |
| `src/actions/cleaning-assign-shift.ts` | 7 |
| `src/actions/guest-message-tasks.ts` | 3 |
| `src/actions/guest-messages.ts` | 9 |
| `src/actions/ops-automation.ts` | 17 |
| `src/actions/ops-calendar-search.ts` | 5 |
| `src/actions/ops-calendar.ts` | 33 |
| `src/actions/orders.ts` | 5 |
| `src/actions/payroll-approval.ts` | 3 |
| `src/actions/payroll-bank.ts` | 2 |
| `src/actions/payroll-carry-over.ts` | 2 |
| `src/actions/payroll-month-inputs.ts` | 3 |
| `src/actions/payroll-settings.ts` | 6 |
| `src/actions/reservation-messages.ts` | 6 |
| `src/actions/slack-integration.ts` | 1 |
| `src/actions/staff-documents.ts` | 3 |
| `src/actions/task-context.ts` | 7 |
| `src/actions/task-report-schedule.ts` | 10 |
| `src/actions/task-report.ts` | 1 |
| `src/actions/users.ts` | 4 |
| `src/app/account/actions.ts` | 1 |
| `src/app/account/id-card/actions.ts` | 3 |
| `src/app/admin/announcements/actions.ts` | 2 |
| `src/app/admin/attendance/actions.ts` | 49 |
| `src/app/admin/cleaning-assign/actions.ts` | 33 |
| `src/app/admin/cleaning/actions.ts` | 10 |
| `src/app/admin/linen-return/actions.ts` | 4 |
| `src/app/admin/lost-found/actions.ts` | 10 |
| `src/app/admin/maintenance/actions.ts` | 2 |
| `src/app/admin/messages/actions.ts` | 1 |
| `src/app/admin/ops/room-links/actions.ts` | 14 |
| `src/app/admin/orders/actions.ts` | 8 |
| `src/app/admin/recruit/actions.ts` | 5 |
| `src/app/admin/recruit/page.tsx` | 1 |
| `src/app/admin/settings/actions.ts` | 2 |
| `src/app/admin/settings/attendance/actions.ts` | 2 |
| `src/app/admin/settings/payroll/page.tsx` | 1 |
| `src/app/admin/settings/sales-calendar/actions.ts` | 3 |
| `src/app/admin/settings/sales-calendar/page.tsx` | 1 |
| `src/app/admin/tasks/actions.ts` | 24 |
| `src/app/admin/users/documents/page.tsx` | 1 |
| `src/app/admin/users/invites/page.tsx` | 1 |
| `src/app/announcements/popup-actions.ts` | 1 |
| `src/app/api/beds24/reviews-sync/health/route.ts` | 1 |
| `src/app/api/dev/attendance/seed-pay/route.ts` | 4 |
| `src/app/api/dev/attendance/temp-qr/route.ts` | 1 |
| `src/app/api/guest-messages/media-backfill/route.ts` | 1 |
| `src/app/api/ops/calendar/reads.ts` | 3 |
| `src/app/api/request-images/[...path]/route.ts` | 6 |
| `src/app/mobile/attendance/actions.ts` | 15 |
| `src/app/mobile/attendance/transport/actions.ts` | 17 |
| `src/app/mobile/board/[id]/actions.ts` | 7 |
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
| `src/app/mobile/suggestions/actions.ts` | 15 |
| `src/app/mobile/tasks/[id]/actions.ts` | 16 |
| `src/app/mobile/tasks/[id]/page.tsx` | 1 |
| `src/app/mobile/tasks/new/actions.ts` | 3 |
| `src/app/mobile/tasks/projects/actions.ts` | 2 |
| `src/app/mobile/users/[id]/shift/page.tsx` | 1 |
| `src/app/mobile/users/documents/page.tsx` | 1 |
| `src/app/mobile/users/invites/page.tsx` | 1 |
| `src/lib/admin-attendance.ts` | 29 |
| `src/lib/admin-building-map.ts` | 3 |
| `src/lib/admin-calendar-dashboard.ts` | 2 |
| `src/lib/admin-cleaning.ts` | 3 |
| `src/lib/admin-linen-returns.ts` | 2 |
| `src/lib/announcements.ts` | 6 |
| `src/lib/annual-leave-admin-server.ts` | 12 |
| `src/lib/annual-leave-approvals-server.ts` | 17 |
| `src/lib/annual-leave-requests-server.ts` | 10 |
| `src/lib/annual-leave-server.ts` | 11 |
| `src/lib/attendance-corrections.ts` | 9 |
| `src/lib/attendance-export.ts` | 2 |
| `src/lib/attendance-finalization.ts` | 4 |
| `src/lib/attendance-history.ts` | 3 |
| `src/lib/attendance-overlap.ts` | 2 |
| `src/lib/attendance-pay.ts` | 6 |
| `src/lib/attendance-review.ts` | 4 |
| `src/lib/attendance-roster.ts` | 2 |
| `src/lib/attendance-sessions.ts` | 5 |
| `src/lib/attendance-sites.ts` | 14 |
| `src/lib/attendance-trusted-device.ts` | 4 |
| `src/lib/automation/console-data.ts` | 2 |
| `src/lib/automation/data.ts` | 9 |
| `src/lib/automation/health.ts` | 3 |
| `src/lib/automation/runner.ts` | 10 |
| `src/lib/beds24/block-write.ts` | 10 |
| `src/lib/beds24/env-adopt-guard.ts` | 1 |
| `src/lib/beds24/integration-status.ts` | 1 |
| `src/lib/beds24/integration-store.ts` | 9 |
| `src/lib/beds24/inventory-sync.ts` | 3 |
| `src/lib/beds24/ops-history-alerts.ts` | 3 |
| `src/lib/beds24/price-job-queue.ts` | 4 |
| `src/lib/beds24/price-job-stale.ts` | 1 |
| `src/lib/beds24/price-job-targets.ts` | 2 |
| `src/lib/beds24/price-job-worker.ts` | 8 |
| `src/lib/beds24/price-webhook.ts` | 3 |
| `src/lib/beds24/process-webhook-booking.ts` | 1 |
| `src/lib/beds24/property-rates-state.ts` | 2 |
| `src/lib/beds24/reservation-lookup.ts` | 1 |
| `src/lib/beds24/reservations-backfill.ts` | 8 |
| `src/lib/beds24/review-room-relink.ts` | 3 |
| `src/lib/beds24/reviews-sync.ts` | 5 |
| `src/lib/beds24/room-blocks-sync.ts` | 3 |
| `src/lib/beds24/room-rates-sync.ts` | 4 |
| `src/lib/beds24/room-sync.ts` | 6 |
| `src/lib/beds24/sync-targets-server.ts` | 1 |
| `src/lib/beds24/tick-deferred.ts` | 1 |
| `src/lib/beds24/unverified-recheck.ts` | 5 |
| `src/lib/beds24/webhook-booking-guard.ts` | 2 |
| `src/lib/beds24/webhook-events.ts` | 3 |
| `src/lib/board-moderation.ts` | 7 |
| `src/lib/board-queries.ts` | 9 |
| `src/lib/bug-reports.ts` | 9 |
| `src/lib/capabilities-server.ts` | 4 |
| `src/lib/checkin/server.ts` | 1 |
| `src/lib/checkin/staff-call-server.ts` | 4 |
| `src/lib/checkin/stays.ts` | 8 |
| `src/lib/cleaning-assign/data.ts` | 13 |
| `src/lib/cleaning-assign/extra-room.ts` | 2 |
| `src/lib/cleaning-assign/live-day.ts` | 1 |
| `src/lib/cleaning-assign/person-shift.ts` | 1 |
| `src/lib/cleaning-assign/rooms.ts` | 10 |
| `src/lib/cleaning-session-ops.ts` | 9 |
| `src/lib/cleaning-targets.ts` | 2 |
| `src/lib/cleaning.ts` | 8 |
| `src/lib/complaint-reservations.ts` | 1 |
| `src/lib/complaints.ts` | 12 |
| `src/lib/daily-report-slack.ts` | 1 |
| `src/lib/external-reviews.ts` | 15 |
| `src/lib/field-activity.ts` | 4 |
| `src/lib/guest-messages/ai-assist-server.ts` | 9 |
| `src/lib/guest-messages/auto-rules-server.ts` | 15 |
| `src/lib/guest-messages/auto-scheduler.ts` | 11 |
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
| `src/lib/guest-messages/store.ts` | 20 |
| `src/lib/guest-messages/task-link-server.ts` | 6 |
| `src/lib/home.ts` | 8 |
| `src/lib/integrations/screen-data.ts` | 1 |
| `src/lib/invite-codes-server.ts` | 5 |
| `src/lib/linen-returns.ts` | 6 |
| `src/lib/lost-found-purge.ts` | 1 |
| `src/lib/lost-found.ts` | 6 |
| `src/lib/lost-item-create.ts` | 3 |
| `src/lib/maintenance-create.ts` | 3 |
| `src/lib/maintenance-reports.ts` | 4 |
| `src/lib/nav-badges.ts` | 7 |
| `src/lib/notifications/attendance-reminders.ts` | 1 |
| `src/lib/notifications/create.ts` | 4 |
| `src/lib/notifications/id-document-reminders.ts` | 2 |
| `src/lib/notifications/queries.ts` | 6 |
| `src/lib/notifications/task-reminders.ts` | 2 |
| `src/lib/ops-calendar.ts` | 21 |
| `src/lib/ops-sales-summary-server.ts` | 2 |
| `src/lib/ops-stats.ts` | 8 |
| `src/lib/order-requests.ts` | 2 |
| `src/lib/org-building-rules.ts` | 2 |
| `src/lib/org-members.ts` | 1 |
| `src/lib/org-secrets.ts` | 1 |
| `src/lib/org-settings.ts` | 1 |
| `src/lib/organization-switch-server.ts` | 1 |
| `src/lib/payroll-approval-server.ts` | 4 |
| `src/lib/payroll-bank-server.ts` | 2 |
| `src/lib/payroll-prep-server.ts` | 5 |
| `src/lib/payroll-settings-server.ts` | 6 |
| `src/lib/permission-overrides-server.ts` | 6 |
| `src/lib/projects.ts` | 2 |
| `src/lib/property-operation-info.ts` | 5 |
| `src/lib/recruit/applications.ts` | 5 |
| `src/lib/recruit/ingest.ts` | 4 |
| `src/lib/reservation-internal-notes.ts` | 6 |
| `src/lib/review-translate.ts` | 2 |
| `src/lib/room-links-write.ts` | 1 |
| `src/lib/room-links.ts` | 15 |
| `src/lib/rooms.ts` | 1 |
| `src/lib/slack/destination.ts` | 5 |
| `src/lib/slack/integration.ts` | 11 |
| `src/lib/staff-documents/print-server.ts` | 3 |
| `src/lib/staff-documents/retention.ts` | 8 |
| `src/lib/staff-documents/roster-server.ts` | 3 |
| `src/lib/staff-documents/server.ts` | 7 |
| `src/lib/staff-documents/weekly-limit-server.ts` | 3 |
| `src/lib/suggestions-queries.ts` | 8 |
| `src/lib/task-create.ts` | 3 |
| `src/lib/task-images.ts` | 3 |
| `src/lib/task-occurrences.ts` | 9 |
| `src/lib/tasks.ts` | 8 |
| `src/lib/teams.ts` | 1 |
| `src/lib/transport-destinations-server.ts` | 2 |
| `src/lib/transport-reimbursement.ts` | 13 |
| `src/lib/user-audit.ts` | 2 |
| `src/lib/user-management-access.ts` | 1 |
| `src/lib/user-management-data.ts` | 3 |
