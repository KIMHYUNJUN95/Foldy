# 0-A · 0-E · 0-B 설계 초안 — 여러 회사가 쓰는 바탕 (작은 묶음 셋)

> 상태: **설계 초안(2026-11-30) — 구현 진행: 0-A `98c569f0` · 0-E `64bcf7de`(운영 반영 끝) · 0-B `f3e4eef4` `4907939e`.** **부록 17a** — 본문은 [`17-multi-tenant-foundation.md`](../17-multi-tenant-foundation.md). 본문 §2 와 다르면 본문이 맞다.
> 기준 문서: `docs/product/50-pms-productization.md` (D3 · §2-2 3 · 4 · 5 · 10), `docs/planning/22-pms-productization-workflow.md` (0단계 체크리스트).
> 순서: 0-A → 0-E → 0-B → (0-C Beds24 회사별 연결 · 0-D 는 따로 설계).
> 이 문서는 코드를 바꾸지 않는다. 줄 번호는 2026-11-30 `pms-plan` 작업 트리 기준.
> 참고한 스킬: `supabase-postgres-best-practices`(컬럼 타입 · 제약 · RLS · 인덱스), `vercel-react-best-practices`(세션 `cache()` · 서버 액션 인증 · 모듈 상태 · localStorage 규칙).

---

## 한눈에

| 묶음 | 무엇을 | 핵심 선택 | 새 마이그레이션 |
| --- | --- | --- | --- |
| 0-A ① | 최소숙박 덮어쓰기 버그 | 「어디서 온 값인지」를 달고, **방 기본값은 이미 있는 값을 절대 덮지 않는다**. 방 마스터 백필은 회사를 꼭 지정해야 돈다 | 없음(코드만) |
| 0-A ② | 크론 주소 하드코딩 | GitHub 저장소 변수 `APP_BASE_URL` (비밀 아님) + 지금 주소를 기본값으로 | 선택: `202612010004_cron_base_url_vault.sql` |
| 0-A ③ | 한 회사용 env → 회사별 설정 | **0-A-1 구현됨 — 202612020007/8, 운영 적용 완료(2026-12-02).** `organization_settings` 표 하나(비밀 아닌 값 · 칸 7개). env 는 「플랫폼 비상 스위치」. Slack 주소(비밀) · Vault · `organization_secret_refs` 는 **0-A-2** | `202612020007_organization_settings.sql` · `202612020008_org_usage_caps.sql` (0-A-2 는 따로) |
| 0-E | 시간대 · 통화 · 나라 · 기본 언어 | **2026-12-07 고침:** `organizations` 에 not null · **DB 기본값 없음**(기존 2곳만 도쿄 · JPY · JP · ko 로 채움), 나라 프리셋 표 + 「출시됨」 스위치(지금 JP), 시간대 · 통화 · 나라 바꾸기 잠금(플랫폼 운영자만). `properties` 칸 없음. 읽기 도우미 `src/lib/org-locale.ts`. 도쿄 코드는 **지금 안 바꾼다** | `202612070001_org_locale_columns.sql` |
| 0-B | 조직 선택 · 전환 | **2026-12-07 서버 쪽 구현. 화면은 작게(소속 2곳 이상일 때 프로필 메뉴 한 줄) · 0-F · 0-G 뒤.** 세션이 `profiles.last_used_organization_id` 를 **읽는다**(예전엔 안 읽음). 전환은 서버 액션 → **전체 새로 불러오기**(실시간 채널 · 모듈 캐시 · SW 화면 캐시를 한 번에 비움). 소속이 2개 이상일 때만 전환 단추 | 없음 — FK `on delete set null` 이미 있음(202606180004) · authenticated 쓰기 권한 없음(202611110003:33) 확인 |

---

# 0-A. 작은 정리 세 가지

## 0-A ① 방 마스터 백필 · 최소숙박 덮어쓰기 버그

### 지금 상태 (조사 결과)

배경: 2026-10-20 메모(`docs/engineering/01-beds24-integration.md:1280-1288`) — 「방 마스터 백필은 쓰지 않는다. `/properties` 의
`minStay`(기본값 1)를 그 건물 모든 방에 써서 … 아라키초A 는 11개 …」. 원인을 따라가 보니 **한 곳이 아니라 네 곳**이다.

| # | 위치 | 하는 일 | 왜 문제인가 |
| --- | --- | --- | --- |
| a | `src/lib/beds24/inventory-sync.ts:317-347` | 캘린더(`/inventory/rooms/calendar?includeMinStay`, 286-314)를 못 읽으면 `/properties` 의 **방 기본 minStay** 로 대신한다 | 기본값(보통 1)을 「진짜 값」처럼 돌려준다 |
| a' | `src/lib/beds24/inventory-sync.ts:360-384` `planInventoryRoomUpdates` | 받은 값이 저장값과 다르면 minStay · status 를 **그대로 덮는다** | a 와 합쳐지면 캘린더가 한 번 실패할 때 **판매 중지(50박 이상) 방이 다시 판매 중으로 뒤집힌다** — 남은 진짜 원인 |
| b | `src/lib/beds24/room-sync.ts:437-450` (새 방 insert), `:360-378` (외부 id 없는 방) | 새 행을 넣을 때 스냅숏의 기본 minStay 와 `classifyBeds24Room(minStay)` 상태를 쓴다 | 이미 판매 중지한 유닛(예: `601_2`)이 **판매 중 · 1박**으로 들어온다 |
| c | `src/lib/beds24/room-sync.ts:600-605` | 결과 보고의 판매 중 / 중지 개수를 **스냅숏 값**으로 센다 | 저장값은 안 바뀌어도 보고가 「11개 판매 중」이라고 말한다 — 10-20 메모가 겁먹은 숫자의 출처로 보인다 |
| d | `src/lib/beds24/properties-room-master-sync.ts:248-267`, `:303-321` | `organizationId` 를 안 주면 **활성 회사 전부**에 같은 Beds24 계정의 스냅숏을 쓴다 | 회사가 둘이 되는 순간 **다른 회사 방 표에 우리 건물이 생긴다**(회사 사이 데이터 섞임). 0-C 전에 반드시 막는다 |

이미 고쳐진 것: 기존 행 갱신 경로(`room-sync.ts:400-428`)는 2026-09-16(`fe11a0d9`) 부터 `buildRoomIdentityUpdate`
(`src/lib/beds24/room-identity.ts`)만 써서 minStay · status 를 건드리지 않는다. 테스트: `src/lib/__tests__/beds24-room-identity.test.ts`.

부르는 곳: 개발용 `src/app/api/dev/beds24/backfill-room-master/route.ts:59`, `scripts/dev/beds24-backfill-room-master.sh`.
최소숙박 동기화: `syncBeds24InventoryMinimumStay`(`inventory-sync.ts:422-514`, 예약 웹훅이 건물마다 간격을 두고 부름),
`backfillBeds24InventoryMinimumStay`(`:516~`).

### 설계

규칙 한 줄: **최소숙박의 진짜 값은 Beds24 캘린더뿐이다. `/properties` 방 기본값은 「값이 없을 때 채우는 용도」로만 쓴다.**

1. **값의 출처를 단다** — `fetchInventoryMinimumStays` 가 `Map<string, number>` 대신
   `{ source: "calendar" | "room_default", values: Map<string, number> }` 를 돌려준다(지금 있는 `endpointTried` 를 정식 값으로).
2. **계획 함수가 출처를 본다** — `planInventoryRoomUpdates(values, rows, source)`:
   - `calendar`: 지금과 같다(다르면 minStay · status 갱신).
   - `room_default`: 저장된 `external_minimum_stay` 가 **null 인 행만** 채운다. 값이 있는 행은 건드리지 않는다. status 도 null 이던 행만.
   - 결과에 `skippedBecauseDefault` 개수를 넣어 로그로 남긴다(조용한 실패 금지).
3. **새 방은 비워서 넣는다** — `room-sync.ts` 새 행 insert(437-450)와 외부 id 없는 경로(360-378)에서
   `external_minimum_stay: null`, `status: "active"` 로 넣고(지금 `classifyBeds24Room(null)` 도 active 이므로 화면 기본은 같다),
   **insert 가 한 건이라도 있었으면 그 건물만** 캘린더 최소숙박 동기화(`syncBeds24InventoryMinimumStay` 건물 지정)를 바로 한 번 부른다.
   캘린더가 그 순간 실패해도 null 로 남을 뿐 틀린 값이 들어가지 않는다.
   - 대안(덜 권장): insert 직전에 같은 함수로 캘린더를 먼저 읽기. 호출이 늘고 실패 처리가 두 벌이 되어 위 방식을 권한다.
4. **보고는 저장값으로 센다** — `room-sync.ts:600-605` 를 동기화 뒤 그 건물의 `rooms` 행(`status`)을 다시 읽어 세도록 바꾼다.
   이름도 `activeRoomsAfterSync` 로 바꿔 「스냅숏 값」과 헷갈리지 않게 한다.
5. **회사를 꼭 지정한다** — `backfillBeds24RoomMaster(supabase, { organizationId, … })` 에서 `organizationId` 를 **필수**로 바꾸고
   `getTargetOrganizationIds` 의 「전부」 분기를 지운다. 개발 라우트는 `organizationId` 없으면 400.
   0-C 에서 「이 Beds24 연결 = 이 회사」가 생기면 회사 id 는 연결에서 꺼낸다.
6. 문서 `01-beds24-integration.md:284`(「`/properties` 가 1차 출처」)는 낡았다 → 「최소숙박 = 캘린더, 방 이름 · 가격 연결 = `/properties`」 로 고치고
   1280-1288 메모에 「원인 4곳 고침 · 백필 다시 써도 됨(회사 지정 필수)」을 덧붙인다.

### 테스트 (실패하는 것부터)

| 순서 | 파일 | 내용 | 지금 코드에서 |
| --- | --- | --- | --- |
| 1 | `src/lib/__tests__/beds24-inventory-room-updates.test.ts` (기존 파일에 추가) | 저장 행 `{ external_minimum_stay: 50, status: "inactive" }` + 출처 `room_default` 값 1 → **갱신 0건** | 실패(지금은 1 · active 로 덮는 계획이 나옴) |
| 2 | 같은 파일 | 출처 `room_default`, 저장 null → 채움 1건 / 출처 `calendar`, 50 → 1 → 갱신 1건(정상 변경은 그대로) | 1번 고친 뒤 통과 확인용 |
| 3 | 새 `src/lib/__tests__/beds24-room-insert-shape.test.ts` | 새 방 insert 모양을 만드는 순수 함수(`buildNewRoomInsert` 로 꺼냄)가 minStay null · status active 를 돌려준다 | 실패(지금은 스냅숏 minStay) |
| 4 | 새 `src/lib/__tests__/beds24-room-master-target.test.ts` | `organizationId` 없이 부르면 오류 / 회사 조회를 **하지 않는다**(`supabase.from("organizations")` 호출 0) | 실패(지금은 전 회사 조회) |
| 5 | 같은 파일 | 보고 개수가 저장 행 기준인지(가짜 supabase 로 저장 행 50박 · 스냅숏 1 → inactive 로 셈) | 실패 |

이미 있는 `vi.mock("server-only")` 방식을 그대로 쓴다. 운영 Beds24 는 부르지 않는다.

### 되돌리기

코드만 바뀐다. 커밋 하나를 되돌리면 끝. 데이터는 바뀌지 않는다(오히려 덮어쓰기를 멈춘다).
이미 틀어진 방이 있을 수 있으니, 고친 뒤 **읽기만** 하는 점검 쿼리로 확인한다:
`external_minimum_stay < 50 and status = 'active'` 인데 Beds24 캘린더에선 50 이상인 방 — 개발 라우트 `backfill-inventory` 를 건물 지정 · 회사 지정으로 한 번 돌리면 캘린더 값으로 맞춰진다(운영 실행은 사용자 허락 뒤).

### 위험 · 열린 질문

- 캘린더가 오래 실패하면 새 방이 null 로 남는다 → 화면은 「판매 중」으로 보인다(지금과 같음). 자동화 관제실에 「최소숙박 모름 방 N개」 경고를 붙일지? (권장: 0-A 범위 밖, 메모만)
- `room_default` 로 null 을 채우는 것조차 막을지(완전 무시)? 권장은 「null 만 채움」 — 처음 들어온 건물에서 아무 값도 없는 것보다 낫다.

---

## 0-A ② 크론 주소를 설정으로

### 지금 상태

GitHub Actions 가 `https://stay-ops-two.vercel.app` 을 글자 그대로 부른다:

| 파일:줄 | 변수 |
| --- | --- |
| `.github/workflows/beds24-reviews-sync.yml:55` | `SYNC_URL` |
| `.github/workflows/beds24-reconcile.yml:46` · `:78` | `RECONCILE_URL` · `HEALTH_URL` |
| `.github/workflows/beds24-price-job-worker.yml:46` | `WORKER_URL` |
| `.github/workflows/beds24-rates-sync.yml:49` | `RATES_URL` |
| `.github/workflows/recruit-sync.yml:70` | `SYNC_URL` |

모두 `secrets.CRON_SECRET` 를 헤더로 보낸다(이건 그대로).

같은 주소가 박힌 다른 곳(이번 범위 밖 — 도메인 옮길 때 한 번에, 메모 「주소 이전 대기」):
`capacitor.config.ts:14`(`CAP_SERVER_URL ??` 기본값), `capacitor-www/index.html:42`, `src/lib/__tests__/native-app.test.ts:19`,
pg_cron 마이그레이션 4개(`202609300004_beds24_tick_cron.sql:40`, `202610060003_automation_control.sql:180`,
`202610080002_ops_room_month_stats.sql:191`, `202610200005_task_report_schedules.sql:111`).
`202611130006_guest_messages_cron.sql:46` 만 Vault 값 `guest_messages_cron_base_url` 을 읽는다 — 이 방식이 본보기다.

### 설계

- 저장소 **변수**(Variables, 비밀 아님) `APP_BASE_URL` 하나. 각 워크플로 `env:` 에
  `APP_BASE_URL: ${{ vars.APP_BASE_URL || 'https://stay-ops-two.vercel.app' }}` 를 두고, 주소는 `"$APP_BASE_URL/api/…"` 로 만든다.
  변수를 아직 안 만들어도 지금과 똑같이 돈다(동작 변화 0).
- 주소 끝 `/` 를 떼는 한 줄(`APP_BASE_URL="${APP_BASE_URL%/}"`)을 스크립트 맨 앞에 둔다.
- 비밀이 아니라 `secrets` 가 아닌 `vars` 로 둔다(로그에서 가려지지 않아 디버깅이 쉽다). 주소 자체는 공개 정보다.
- 선택 — pg_cron 4개도 같은 길로: `202612010004_cron_base_url_vault.sql` 에서 Vault 비밀 `app_cron_base_url` 을 읽는 함수
  `public.app_cron_base_url()`(service 전용, `security definer`, `search_path` 고정)를 만들고 4개 작업을 `cron.unschedule` → 같은 이름으로
  다시 `cron.schedule`(본문에서 그 함수를 부름). **Vault 값이 없으면 지금 주소로** 돌아가게 해서 동작 변화 0.
  기존 적용된 마이그레이션 파일은 고치지 않는다(새 파일로만).

### 테스트

- 워크플로는 단위 테스트가 없다. `actionlint`(있으면) + 수동 `workflow_dispatch` 한 번씩(사용자 허락 뒤) — 응답 코드가 지금과 같은지.
- 새 테스트 `src/lib/__tests__/workflow-base-url.test.ts`: `.github/workflows/*.yml` 을 읽어 `stay-ops-two.vercel.app` 이
  **`vars.APP_BASE_URL ||` 기본값 자리 말고는** 나오지 않는지 검사 — 다음 사람이 다시 박아 넣는 것을 막는 가드. 지금은 실패한다.

### 되돌리기 · 위험

- 워크플로 커밋 되돌리기. 변수는 지워도 기본값으로 돈다.
- 위험: 오타 난 변수 값 → 모든 크론이 404. 대응: reconcile 워크플로의 `HEALTH_URL` 단계가 이미 실패를 알린다.
- pg_cron 쪽은 **운영 DB 변경**이라 사용자 허락 · 대시보드 적용(메모 「운영 마이그레이션은 대시보드로」).

---

## 0-A ③ 한 회사용 env 를 회사별 설정으로

> **상태: 0-A-1 구현됨 — 202612020007/8, 운영 적용 완료(2026-12-02, main 98c569f0).** 아래 설계 중 (가) · (다) · (라)와 env 스위치 3개 · AI 사업 설명이 0-A-1 이다.
> (나) Slack 주소 · Vault · `organization_secret_refs` 는 **0-A-2** 로 넘겼다. 건물 이름 규칙 같은 회사별 데이터 규칙은 **0-D**.
> 실제 구현과 이 설계가 다른 곳은 「0-A-1 구현 기준」(바로 아래)이 맞다.
>
> **0-A-1 구현 기준**
> - 칸 7개: `guest_ai_monthly_cap_micro_usd` · `translation_monthly_char_cap` · `recruit_ingest_enabled` · `guest_messages_send_enabled` ·
>   `beds24_webhook_capture_messages` · `checkin_kiosk_require_mrz` · `ai_business_description`(+ `created_at` · `updated_at`).
> - 실제 동작: 발송 · 원문 기록 = **env AND 회사 칸**, 여권 띠(MRZ) = **env OR 회사 칸**(안전한 쪽). env 는 플랫폼 비상 스위치.
> - 이미 있는 회사는 마이그레이션이 「env 를 따른다」 값 + 지금 지시문 구절로 백필(동작 변화 0). **새 회사 설정 줄은 자동으로 만들지 않고, 줄 없음 = 새 회사 기본값**
>   (발송 · 원문 기록 꺼짐, MRZ 필수, 설명 없음). **새 회사는 Beds24 연결 뒤 원문 기록 · 보내기를 직접 켬.**
> - 권한: service_role 만. RLS 는 켜고 「같은 회사 활성 멤버 select」 정책은 두되 `authenticated` 에 표 권한을 주지 않는다 — 설정 화면 생길 때 관리자 읽기로 다시 연다.
> - 한도 두 겹: 회사 한도 ≤ 플랫폼 한도. 잠금은 기존 전체 잠금 하나(회사별 잠금 없음). v2 함수가 없으면(PGRST202 · 42883) v1 + 플랫폼 한도로 돈다.
> - 「이번 달」 = `tokyoMonthBounds` — AI 한도 · 번역 장부(플랫폼 합 · 회사 합) 모두.
> - 되돌리기 순서: **코드 먼저 → 0008 → 0007**.

### 지금 상태

| env | 읽는 곳 (파일:줄) | 지금 뜻 |
| --- | --- | --- |
| `RECRUIT_ORGANIZATION_ID` | `src/lib/recruit/ingest.ts:35-51` (없으면 활성 회사를 `.limit(2)` 로 보고 **하나뿐일 때만** 그 회사, :44) · `src/app/api/recruit/sync/route.ts` | Firestore 채용 지원서를 어느 회사에 넣을지 |
| `SLACK_DAILY_REPORT_WEBHOOK_URL` | `src/lib/daily-report-slack.ts:20` · 호출 `src/actions/task-report.ts:235` | 업무일지 Slack |
| `SLACK_OPS_ALERT_WEBHOOK_URL` | `src/lib/slack-notify.ts:25` | 운영 경고 Slack |
| `SLACK_AUTOMATION_<KEY>_WEBHOOK_URL` | `src/lib/automation/channels.ts:19,52` · `runner.ts:374` · `console-data.ts:177` | 자동화 작업별 Slack. 받는 사람 설정은 이미 `automation_destinations`(organization_id · job_key · channel_key · locales) 표에 있다 |
| (화면 문구) | `src/lib/i18n.ts:1905-1906` · `:12089-12090` · `:22089-22090` | 「env 에 넣으세요」 안내 — 회사 관리자가 할 수 없는 일이라 바꿔야 한다 |
| `GUEST_AI_MONTHLY_CAP_USD` | `src/lib/guest-messages/ai-config.ts:45-51` `guestAiMonthlyCapMicroUsd()`(기본 30달러) · `ai-assist-server.ts:362-375`(`guest_reply_assist_cost_since` 로 **모든 회사 합계**) · `:821` (`p_cap_micro_usd`) · `reply-candidates-server.ts:293` | AI 답장 도우미 한 달 한도 |
| (SQL) | `supabase/migrations/202611180002_guest_reply_assist.sql:221-255` `guest_reply_assist_reserve(p_organization_id, …, p_cap_micro_usd)` | 예약 시 **전체** 사용액으로 한도 검사. `guest_reply_assist_events` 에는 이미 organization_id 가 있다 |
| 번역 장부 | `src/lib/review-translate.ts:24` `MONTHLY_CHAR_BUDGET = 450_000`(전체 하나) · `:67-100` `monthlyCharsUsed`(`translation_usage_since` rpc, 모든 회사 합) · DeepL 호출 `src/actions/guest-messages.ts:654-770` | DeepL 무료 한도 보호 |
| (표) | `202611130001` 의 `translation_usage`(13-45줄) — organization_id · `(organization_id, created_at)` 인덱스 있음 · service_role 전용 | |

그대로 env 로 둘 것(플랫폼 열쇠 — 회사가 바꿀 일이 아님): `ANTHROPIC_API_KEY`(`src/lib/staff-documents/ocr.ts:115` 등), `VOYAGE_API_KEY`,
`DEEPL_API_KEY` · `DEEPL_API_URL`(`review-translate.ts:51-55`), `CRON_SECRET`, Supabase 키, VAPID. Beds24 열쇠는 0-C.

### 설계 — 두 갈래로 나눈다

**(가) 비밀 아닌 설정 → `public.organization_settings` (회사당 한 줄)**

| 컬럼 | 타입 | 기본 | 뜻 |
| --- | --- | --- | --- |
| `organization_id` | uuid PK · FK organizations on delete cascade | | |
| `guest_ai_monthly_cap_micro_usd` | bigint null, check ≥ 0 | null | null = 플랫폼 기본(env) 사용 |
| `translation_monthly_char_cap` | integer null, check ≥ 0 | null | null = 플랫폼 기본 사용 → **2026-12-07 부터 새 회사 몫 100,000자**(기존 회사는 `202612070005` 가 450,000 적음, 05-rls 「보안 점검 「낮음」 5개 수정」) |
| `recruit_ingest_enabled` | boolean not null | false | 채용 지원서 받기 켜기 |
| `guest_messages_send_enabled` | boolean not null | false | 손님 메시지 실제 발송(env AND) |
| `beds24_webhook_capture_messages` | boolean not null | false | 웹훅 메시지 원문 기록(env AND) |
| `checkin_kiosk_require_mrz` | boolean not null | true | 태블릿 여권 띠 필수(env OR) |
| `ai_business_description` | text null, ≤ 500자 | null | AI 지시문 「어떤 숙소인가」 구절(데이터) |
| `created_at` · `updated_at` | timestamptz | now() | 기존 `set_updated_at` 트리거 |

- 왜 표 하나: 이미 `org_payroll_settings` · `property_settings` · `cleaning_assign_settings` · `guest_message_save_settings` 처럼
  **기능별 표**가 있지만, 이 셋은 「플랫폼 한도 · 연동 켜기」라 회사 설정 화면 한 곳에 모인다. 앞으로 0-E 값과 헷갈리지 않게
  시간대 · 통화는 `organizations` 행에 둔다(0-E).
- RLS(구현): 켜고, 정책은 「같은 회사 활성 멤버 select」(`current_user_active_organization_ids()`) 하나만 미리 둔다. 다만 **지금은 `authenticated` 에 표 권한을 주지 않아**
  service_role 만 읽고 쓴다 — 설정 화면 생길 때 관리자 읽기로 다시 연다(grant 추가 · 필요하면 정책을 관리자 권한으로 좁힘). insert · update · delete 정책 없음.
  한도 칸은 **플랫폼 운영자만** 바꾼다(회사가 자기 한도를 올리면 안 됨) — 서버 액션에서 `platform_admins` 확인.
- 행이 없으면 **새 회사 기본값**으로 읽는다(도우미가 처리). 이미 있는 회사만 마이그레이션이 「env 를 따른다」 값으로 한 줄씩 백필한다(`on conflict do nothing`, 조직 id 하드코딩 없음).
  새 회사 줄은 자동으로 만들지 않는다.

**(나) Slack 주소(비밀) → 비밀 보관 자리** — **0-A-2 로 넘김(0-A-1 범위 아님)**

> **(a) 공용 표 구현됨 — 202612020009, 운영 적용 전**(2026-12-02). 아래 설계에서 바뀐 점: `purpose` 는 Slack 전용이 아니라
> 공용 규칙 `^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$`(≤ 100자, 예 `slack.webhook.daily_report` · `slack.bot_token` · `beds24.refresh_token`),
> `last4` · `updated_by` 칸 추가, 지우기 함수 `delete_org_secret` 추가, 연결 표 `organization_integrations` · Slack 자리 표
> `organization_slack_targets` 를 같은 파일에서 만든다. 참조 줄을 지우면 AFTER DELETE 트리거가 Vault 줄도 지운다(매일 정리 작업 없음).
> Slack 자리 이름은 `daily_report` · `ops_alert` · 자동화는 `'automation.' || lower(channel_key)`(`automationSlackTarget()`).
> 번호: 0009 = 공용 표 · 0010 = 권한 키 시드(따로, 대표 · 전무 + 개인 부여 · 개발자 통과 — 2026-12-02) · **0011 = 0-A-2 Slack** · 0012 = 0-C-1 Beds24. 자세한 칸 · 권한은 `docs/engineering/04-data-model.md` · `05-rls-permissions.md`
> 「공용 연동 표」. 앱 도우미(`src/lib/org-secrets.ts`)와 호출부는 0-A-2 몫.
>
> **(b) 0-A-2 Slack 서버 · DB 구현됨 — 202612020011, 운영 적용 전 · 화면 없음**(2026-12-02). 아래 옛 설계(웹훅만)에서 바뀐 점:
> - **받는 곳 고르기 한 곳** `src/lib/slack/destination.ts` `resolveSlackDestination(org, target)`: ① 봇 채널(OAuth 연결 `connected`
>   + 그 자리 `organization_slack_targets` 가 켜져 있고 상태가 `not_in_channel` · `channel_not_found` · `archived` 아님) →
>   ② 회사 웹훅 비밀(`slack.webhook.<target>`, Vault) → ③ **기본 회사만** env(`SLACK_DAILY_REPORT_WEBHOOK_URL` ·
>   `SLACK_OPS_ALERT_WEBHOOK_URL` · `SLACK_AUTOMATION_<KEY>_WEBHOOK_URL`) → 없음(`not_configured`, 보내지 않음).
>   한 번에 한 곳만 — 봇이 실패해도 웹훅으로 다시 보내지 않는다. DB 읽기 실패는 「없음」으로 본다.
>   기본 회사 = `PLATFORM_HOME_ORGANIZATION_ID`, 둘 다 비면 env 를 아무도 못 탄다(`src/lib/platform-home.ts`). `BEDS24_DEFAULT_ORGANIZATION_ID` 대체는 0-C-2a 에서 뺐다.
>   **2026-12-03 env 하나로 합침:** 옛 이름 `AUTOMATION_ENV_CHANNELS_ORG_ID`(자동화 점검이 만든 같은 뜻의 값)는 `PLATFORM_HOME_ORGANIZATION_ID` 가 비었을 때만 대신 쓴다(경고 한 번).
>   두 값이 다르면 닫힘(null, 경고 한 번). 자동화 호출부(`channels` · `runner` · `console-data` · `data`)는 이 함수만 쓴다 — 옛 이름을 직접 읽는 곳은 없다.
> - **호출부 바꿈**(Haru 는 env 그대로라 주소 · 본문 같음): 자동화 `postToAutomationChannel(org, key, …)`(`channels.ts`) ·
>   실행기 카드 거절 → 글 다시 보내기는 웹훅 `http_400` + 봇 `invalid_blocks(_format)`(`isCardRejection`) · 실패 알림 / 시스템 경보
>   `postOpsAlert` · `hasOpsAlertRoute`(`runner.ts`) · 관제실 채널 목록 · 「경보 갈 곳 있음」 회사별(`console-data.ts`) · 저장 / 켜기 검사
>   (`ops-automation.ts`) · 업무일지 `postDailyReportToSlack(org, text)`(지금 보내기 · 예약 틱). 바꾸지 않음: Beds24 리뷰 동기화
>   건강 경보(`src/app/api/beds24/reviews-sync/health/route.ts` → `slack-notify.ts`, 플랫폼 경보라 env 그대로).
> - **OAuth(봇)**: `GET /api/integrations/slack/install` → Slack 동의 → `GET /api/integrations/slack/callback` → `/admin/ops/automation?slack=<코드>`
>   로 돌아감(있는 화면 — 연결 화면이 생기면 `SLACK_SETTINGS_PATH` 상수 하나만 바꾼다. 설치 시작도 `integrations.manage` 없으면 `?slack=forbidden`). 상태값은 HMAC 서명(`SLACK_STATE_SECRET`) + httpOnly 쿠키(10분, 경로 `/api/integrations/slack`) 둘 다 맞아야 한다.
>   봇 권한 6개 `chat:write` · `chat:write.public` · `channels:read` · `groups:read` · `channels:manage` · `groups:write`.
>   토큰은 Vault `slack.bot_token`. 다시 연결은 같은 줄을 고친다 · 다른 워크스페이스면 자리 채널 · 채널 목록 캐시를 비운다. **옛 토큰은 `auth.revoke`
>   하지 않고 우리 Vault 에서만 새 토큰으로 덮어쓴다**(2026-12-02 재리뷰 — 같은 앱 · 같은 워크스페이스는 같은 봇 토큰이라, 확인 뒤 다른 회사가 옛 팀을
>   잡으면 무효화가 그 회사를 끊는다). **옛 워크스페이스의 앱 제거는 그 워크스페이스 관리자가 Slack 에서.** 끊기(`disconnectSlackIntegration`)의
>   revoke 는 남긴다 — 우리 줄이 살아 있는 동안 0011 부분 유니크 인덱스가 다른 회사의 같은 팀 연결을 막는다.
>   같은 회사가 동시에 설치해 23505 가 나면 이긴 줄이 우리 회사 것인지 다시 읽어 되돌리지 않고(이긴 토큰을 지우지 않음) 그 줄을 고친다 — 다른 회사
>   것일 때만 `workspace_in_use`. **경합은 닫힌 쪽으로(fail-closed)**: 비밀 → 줄 순서는 두고(줄을 먼저 바꾸면 connected 줄이 옛 토큰을 가리키는 틈이
>   생긴다), 모든 쓰기 뒤 Vault 토큰 = 내가 쓴 토큰 · 살아 있는 줄 팀 = 내 팀인지 다시 읽어 맞춰 본다. 어긋나거나, 23505 뒤 다시 쓰기 · 줄 고치기가
>   실패하면(줄 고치기 23505 = 그 사이 다른 회사가 팀을 잡음 포함) 우리 줄을 `needs_reconnect`(`last_error_code = install_conflict`)로 내리고
>   **우리 Vault 토큰을 지운 뒤** `install_conflict` 를 돌려준다(콜백 `?slack=install_conflict`). 토큰 팀 ≠ 줄 팀으로 남으면 나중 끊기의 revoke 가
>   다른 회사를 끊을 수 있어서다. 내려갈 때 **운영 경보 한 번**: 플랫폼 기본 회사(`PLATFORM_HOME_ORGANIZATION_ID`)의 `ops_alert` 로
>   `postOpsAlert` 재사용, 내용은 회사 id · 이유 코드만(토큰 없음). 줄을 내리고 토큰을 지운 뒤 보내므로 끊긴 회사 봇은 타지 않고, 경보 실패도 결과는
>   `install_conflict` 그대로(다시 보내지 않음). 같은 회사 · 같은 팀(= 같은 토큰) 동시 연결은 다시 확인이 통과해 둘 다 `ok`. 화면 문구(예정, 화면 단계에서
>   i18n ko · ja · en): 「동시에 연결을 시도해서 다시 연결이 필요해요」. 시험 `slack-failure-paths.test.ts` B6 · B7(끼어든 순서 A 비밀 → B 비밀 → B 줄
>   → A 줄 포함) · 「install_conflict 운영 경보 · 같은 팀 동시 연결」.
>   **남은 틈:** 23505 가 아닌 줄 쓰기 실패는 옛 토큰으로 되돌리고 needs_reconnect 표시를 안 함. 같은 회사 요청이 겹치면 어긋날 수 있음. 0-C-2 이후에
>   다룸(로그는 회사 id · 오류 코드만).
>   **한 Slack 워크스페이스는 한 회사에만**(0011 부분 유니크 인덱스 + 앱 사전 검사). **Slack 워크스페이스 하나 = 회사 하나 — 봇 토큰을 나눠 쓰면
>   한쪽이 끊을 때 다른 회사도 끊긴다**(같은 앱 · 같은 워크스페이스는 같은 토큰). 운영에서 잠금을 풀 때(회사가 옮겨 가는데 옛 회사가 안 끊음)는
>   **플랫폼 관리자가 옛 회사 줄을 `disconnected` 로 바꾸는** 것이 절차다(0011 잠금 코드는 그대로). `workspace_in_use` 화면 안내는 화면 단계 몫.
>   끊기는 토큰 지움 + `disconnected`, 자리 채널은 남김 · 채널 목록 캐시 비움. **토큰 지우기가 실패하면 `secret_failed` 로 돌려주고 `disconnected` 로 바꾸지 않는다.**
> - **서버 액션** `src/actions/slack-integration.ts`(관리 웹 전용, `forbidden` 반환): 보기 `getSlackIntegrationStatus`(`integrations.read`) ·
>   나머지 `integrations.manage` — `saveSlackWebhook` · `testSlackConnection` · `testSlackTarget` · `listSlackChannels` ·
>   `createSlackChannel` · `setSlackTargetChannel` · `recheckSlackTarget` · `disconnectSlack`. 화면에는 끝 4자리 · 채널 이름만.
> - **오류 → 상태**(`src/lib/slack/errors.ts`): `not_in_channel` · `channel_not_found` → 자리 상태 그대로 · `is_archived` → `archived` ·
>   `token_revoked` · `account_inactive` · `invalid_auth` → 연결 `needs_reconnect` · `ratelimited`(429) · `fetch_failed` · `timeout` · `http_5xx` 는
>   「다시 시도 가능」 표시만(실제로 다시 보내지 않는다). 보내기 결과는 연결 / 자리 줄 `last_error_code` · `last_error_at` 에 기록하되 기록 실패가 보내기를 막지 않는다.
>   업무일지 웹훅에 10초 제한이 새로 붙었다 — 넘으면 던지지 않고 `timeout`, `sendDailyReportToSlack` 은 `{ reason: 'error', code: 'timeout' }`.
>   env 주소 모양이 틀린 것(`bad_host` · `invalid_url`)은 예전처럼 `not_configured`.
> - **봇 실패 → 운영 경보(고리 없음)**: 자동화 보내기 실패 → `notifyAutomationFailure(send_failed)` → 실패 알림 받는 곳 또는 `ops_alert` 로 **한 번**.
>   그 경보 보내기가 또 실패해도 새 알림을 만들지 않는다. 토큰이 끊긴(`needs_reconnect`) 회사는 경보도 봇을 타지 않는다
>   (`src/lib/__tests__/slack-failure-paths.test.ts`). 업무일지 실패는 경보로 가지 않고 지금 보내기는 결과로, 예약 틱은 예약 줄 오류로 남는다.
> - **운영 적용 전 체크리스트**: ① Vercel 에 `PLATFORM_HOME_ORGANIZATION_ID`(= Haru 조직 id) 넣기(필수 — `BEDS24_DEFAULT_ORGANIZATION_ID` 대체는 0-C-2a 에서 지움. 운영에 옛 이름 `AUTOMATION_ENV_CHANNELS_ORG_ID` 가 있으면 같은 값으로 옮긴 뒤 옛 값을 지운다 — 두 값이 다르면 닫힘)
>   ② 0009 → 0010 → 0011 순서 적용 ③ OAuth 를 켤 때만 `SLACK_CLIENT_ID` · `SLACK_CLIENT_SECRET` · `SLACK_STATE_SECRET` · `SLACK_OAUTH_REDIRECT_URI`.
> - **남은 것**: 설정 화면(`/admin/settings/integrations`)과 문구 · 관제실 「채널이 없어요」 안내 문구(i18n `noChannels` · `channelHint`,
>   아직 env 안내)를 새 연결 방식으로 바꾸기 — 화면 작업 몫.

Slack incoming webhook 주소는 그 자체가 쓰기 권한이라 비밀이다. **0-C 의 K1(회사별 Beds24 열쇠를 어디에 두나)과 같은 방식**을 쓴다.
K1 권장안이 「Supabase Vault + service 전용 연결 표」이므로 여기도 같게 설계한다:

- 표 `public.organization_secret_refs` (service_role 만, RLS 켜고 정책 없음 · `revoke all from anon, authenticated`):
  `organization_id uuid`, `purpose text`, `vault_secret_id uuid`, `updated_at`, PK `(organization_id, purpose)`.
  `purpose` 는 check: `'slack.daily_report' | 'slack.ops_alert' | 'slack.automation.<job_key>'`(정규식 `^slack\.(daily_report|ops_alert|automation\.[a-z0-9_]+)$`).
  0-C 가 같은 표에 `'beds24.refresh_token'` 등을 더한다 — 표를 두 번 만들지 않는다.
- 읽기 함수 `public.read_org_secret(p_org uuid, p_purpose text) returns text` — `security definer`, `set search_path = ''`,
  `grant execute to service_role` 만. 쓰기 함수 `public.write_org_secret(...)` 도 같다(Vault `vault.create_secret` / `update_secret`).
- 앱 쪽 `src/lib/org-secrets.ts`(server-only): `getOrgSlackWebhook(orgId, purpose)` →
  ① 표에 있으면 그 값 → ② 없고 **이 회사가 「env 기본 회사」면** 지금 env 값 → ③ 없으면 null(보내지 않음 · 화면에 「연결 안 됨」).
  「env 기본 회사」 = 새 env `PLATFORM_HOME_ORGANIZATION_ID`(값은 운영 Haru 조직 id). 이 env 하나만 남기고 나머지 한 회사용 env 는
  모두 이 회사의 기본값 역할로만 쓴다 → **지금 회사는 아무것도 안 바꿔도 같은 Slack 으로 간다.** 두 번째 회사는 env 를 절대 못 탄다.
- 화면: 자동화 관제실 · 업무일지 설정에 「Slack 주소 넣기」 칸(쓰기 전용, 저장 뒤엔 `•••• 끝 4자리`만 보여줌). 문구 3곳(i18n 1905 등)을
  「설정 > 연결에서 Slack 주소를 넣으세요」 로 ko · ja · en 함께 바꾼다. 비밀 값은 클라이언트로 내려보내지 않는다.

**(다) AI 한도 · 번역 장부를 회사별로**

- 한도는 **두 겹**: 회사 한도(`organization_settings`, null 이면 env 기본) **그리고** 플랫폼 전체 한도(env, 지금 값). 둘 중 하나라도 넘으면 막는다.
  지금 회사 하나뿐일 때 「회사 합계 = 전체 합계」라 동작이 같다.
- SQL: 새 마이그레이션에서 `guest_reply_assist_reserve_v2(p_organization_id, …, p_org_cap_micro_usd, p_platform_cap_micro_usd)` 를 만든다.
  잠금은 **기존 전체 잠금 `hashtext('guest_reply_assist_cap')` 하나만**(구현 — 회사별 잠금은 두지 않음, 교착 없음 · v1 과 같은 줄), 회사 합계는 `where organization_id = p_organization_id and created_at >= 이번 달 시작`
  (기존 `(organization_id, created_at)` 성격의 인덱스 확인 — 없으면 같은 마이그레이션에서 추가). 옛 함수는 **남겨 두고** 코드가 v2 로 옮긴 뒤 다음 정리 때 지운다(되돌리기 쉬움).
- 번역: `translation_usage_since(p_since, p_organization_id default null)` 로 인자를 더한 새 함수(기존 이름 유지 시 시그니처가 달라 새 함수가 된다 →
  `translation_usage_since_org` 로 따로 만드는 것을 권장). `monthlyCharsUsed(orgId)` 가 회사 합 · 전체 합 둘 다 보고 둘 다 검사.
- 「이번 달」 경계: `tokyoMonthBounds`(`src/lib/guest-messages/ai-assist-model.ts:435`)를 쓴다 — 번역 장부도 같은 경계로 맞췄다(예전엔 UTC 1일 0시). 0-E 뒤에는 회사 시간대를 쓰는 게 맞지만
  **이번엔 바꾸지 않는다**(돈 한도의 경계가 바뀌면 이번 달 계산이 흔들림). 0-E 목록에 올려 둔다.

**(라) 채용 지원서**

- 지금 Firestore 원본은 하나(우리 회사 채용 사이트)다. 회사별 원본은 아직 없다.
- 설계: `RECRUIT_ORGANIZATION_ID` 를 지우고 `organization_settings.recruit_ingest_enabled = true` 인 회사로 넣는다. **켜진 회사가 정확히 하나가 아니면 멈추고 경고**
  (지금 `.limit(2)` 규칙과 같은 안전 장치). 백필은 마이그레이션이 아니라 배포 뒤 한 번 — 「지금 env 값의 회사」를 true 로(운영 DB 쓰기라 사용자 허락).
  배포 순서: 코드는 「표에 켜진 회사가 없으면 env 를 본다」로 먼저 나가고 → 표 백필 → 다음 정리 때 env 읽기 제거.
- 원본을 회사별로 나눌지(회사마다 Firestore 프로젝트?)는 열린 질문 — 채용 기능을 다른 회사에 팔지부터 정해야 한다.

### 마이그레이션 (이름 · 순서)

구현된 이름(0-A-1):

1. `202612020007_organization_settings.sql` — 표(칸 7개) · RLS · grant(service_role 만) · 이미 있는 회사 백필(`on conflict do nothing`).
2. `202612020008_org_usage_caps.sql` — `guest_reply_assist_cost_since_org` · `guest_reply_assist_reserve_v2` · `guest_reply_candidate_run_start_v2` · `translation_usage_since_org`(인덱스는 이미 있음).

0-A-2 로 넘긴 것: `organization_secret_refs` · read/write 함수(Vault) — 0-C 와 같이 설계. (선택) 크론 주소 Vault — 0-A ②.

모두 **새로 더하기만** 한다. 기존 표 · 함수를 지우지 않는다. `src/types/database.ts` 는 같은 작업에서 갱신.

### 테스트

- `src/lib/__tests__/org-secrets.test.ts`: 표 값 있음 → 그 값 / 없음 + 기본 회사 → env / 없음 + **다른 회사 → null(env 안 탐)** ← 핵심. 지금은 함수가 없어 실패.
- `src/lib/__tests__/guest-ai-cap.test.ts`: 회사 한도 null → env 기본 · 회사 한도 · 전체 한도 각각 넘을 때 막힘.
- `src/lib/__tests__/review-translate-budget.test.ts`: `monthlyCharsUsed` 가 회사 · 전체 둘 다 검사.
- `src/lib/__tests__/recruit-target-org.test.ts`: 켜진 회사 0 · 1 · 2개 → env 대체 / 그 회사 / 멈춤.
- DB(로컬 스택만): `authenticated` 로 `organization_secret_refs` select → 0행/거부, `read_org_secret` 실행 → 권한 없음. `organization_settings` 는 authenticated 표 권한 없음 → 거부(L6, 설정 화면 생길 때 다시 연다).
- 운영 DB 에는 쓰지 않는다.

### 되돌리기

- 코드: 도우미가 env 대체를 품고 있어 코드만 되돌려도 지금처럼 돈다.
- DB: 새 표 · 함수만 더했으므로 남겨 둬도 해가 없다. 꼭 지워야 하면 `drop function … ; drop table …` 되돌리기 SQL 을 마이그레이션 머리 주석에 같이 적어 둔다.

### 위험 · 열린 질문

- **K1 이 Vault 가 아니게 정해지면** (나)를 같이 바꾼다 — 그래서 앱은 `org-secrets.ts` 한 곳만 거친다.
- `PLATFORM_HOME_ORGANIZATION_ID` 를 잘못 넣으면 Slack 이 끊긴다(조용히) → 서버 시작 로그 · 자동화 관제실에 「Slack 연결 안 됨」 표시. 옛 이름 `AUTOMATION_ENV_CHANNELS_ORG_ID` 와 값이 다르면 닫힘 + 로그 한 번(2026-12-03).
- 회사 기본 한도(30달러 · 45만 자)를 두 번째 회사에도 그대로 줄지, 요금제별로 다르게 할지 — **사용자 결정**.

---

# 0-E. 시간대 · 통화 · 나라 · 기본 언어

> **상태: 운영 반영 끝 — 2026-12-07 `64bcf7de` main 푸시 · 배포, 운영 마이그레이션 202612070001 적용 · 확인.** 차이: 회사 만들기 서버 코드는 나라를 안 받으면 「출시된 나라가 하나뿐일 때만」 그 나라로 채운다(`resolveOrgLocaleForNewOrganization`, 둘 이상 출시되면 `country_required`). 데모 시드(JS)는 JP 값을 직접 적는다. 시간대 트리거는 null 을 not null 제약에 넘긴다(23502).

> **2026-12-07 고침(사용자 결정 — 다른 나라 출시 대비).** 처음 초안(11-30)은 DB 기본값을 도쿄 · JPY · JP · ja 로 두고 `properties` 에 물려받는 칸을 두었다.
> 바뀐 점: ① **DB 기본값 없음** — 새 회사는 나라를 꼭 고른다 ② **나라 프리셋 표 + 「출시됨」 스위치** — 가입은 출시된 나라만(지금 일본 하나)
> ③ `properties` 칸 없음(본문 §2-4, 위치별 시간대는 0-D `buildings`) ④ **바꾸기 잠금** 트리거 — 대표(owner) RLS 가 `organizations` 모든 칸을 열어 두었기 때문.

### 지금 상태

- `organizations` 는 id · name · slug · status · created_at · updated_at 뿐. 시간대 · 통화 · 나라 칸이 없다.
- RLS: 「owners can update organization」(`202605090001_initial_foundation.sql:192`)이 대표 · 플랫폼 관리자에게 **모든 칸** update 를 연다. 칸만 더하면 대표가 시간대 · 통화를 바로 바꿀 수 있다 → 아래 잠금 트리거.
- `Asia/Tokyo` 글자가 `src` 151개 파일, `+09:00` 68개, 엔(¥ · JPY) 44개(i18n · 테스트 제외, 2026-12-07 다시 셈). 마이그레이션 10개(`Asia/Tokyo` 또는 `+09:00`).
- 나라 코드 규칙은 이미 있다: `profiles.nationality` check `^[A-Z]{2}$`(`202610220006_profile_identity_names.sql:15`). 같은 모양을 따른다.
- 언어 타입은 `public.app_language`(ko · ja · en, `202605090001_initial_foundation.sql:32`). 새 나라 언어는 이 타입에 값을 더하는 일 — 0-E 범위 밖.

### 설계 — 원칙 다섯

1. **회사마다 나라 · 시간대 · 통화 · 기본 언어를 저장한다.** 반드시 값이 있고(not null), **DB 기본값은 두지 않는다** — 새 회사가 모르는 사이 일본으로 들어가는 일을 막는다.
2. **나라별 값은 코드의 표 한 곳**(`src/config/country-presets.ts`)에 모은다. 회사를 만들 때 나라를 고르면 나머지를 채워 **회사 행에 복사해 저장**한다 — 나중에 프리셋을 고쳐도 이미 있는 회사 값은 흔들리지 않는다.
3. **「출시됨」 스위치** — 가입 · 회사 만들기는 `launched: true` 인 나라만 고를 수 있다(지금 JP 하나). 급여 세금 · 숙박자 명부 같은 나라별 법 기능이 준비되지 않은 나라로 팔지 않는다. 서버 액션에서 막는다(화면만 아님).
4. **시간대는 프리셋 값을 고칠 수 있다**(미국처럼 시간대가 여럿인 나라). 프리셋에 `timezones: string[]`(첫 값이 기본).
5. **바꾸기 잠금** — 처음 저장한 뒤 `timezone` · `currency_code` · `country_code` 는 플랫폼 운영자만 바꾼다(과거 영업일 · 급여 날짜 어긋남 방지). `default_locale` 은 대표도 바꿀 수 있다(계산에 안 쓰임).

### 설계 — 컬럼 (`organizations`)

| 컬럼 | 타입 · 제약 | 기본 |
| --- | --- | --- |
| `timezone` | `text not null` · IANA 이름 검사(트리거) | **없음** |
| `currency_code` | `text not null` · check `currency_code ~ '^[A-Z]{3}$'` | **없음** |
| `country_code` | `text not null` · check `country_code ~ '^[A-Z]{2}$'` | **없음** |
| `default_locale` | `public.app_language not null` | **없음** |

- `char(3)` 대신 `text + check` — Postgres 권장(`char` 는 공백을 채워 비교가 헷갈린다).
- **기존 회사 채우기:** 컬럼을 `default` 와 함께 더해 기존 행(Haru · Foldy Demo)을 채운 뒤 **같은 마이그레이션에서 `alter column … drop default`**. 값: `Asia/Tokyo` · `JPY` · `JP` · 기존 회사 `default_locale` = `ko`(지금 직원 대부분 한국어 — 바꾸면 이 줄만).
  Postgres 11+ 는 default 로 컬럼을 더할 때 표를 다시 쓰지 않는다(잠금 짧음).
- **IANA 검사**: check 안에서는 다른 표(`pg_timezone_names`)를 볼 수 없고, `immutable` 함수로 속이면 덤프 복원 · 버전 업 때 깨질 수 있다.
  그래서 **트리거** `public.assert_valid_timezone()`(`before insert or update of timezone`) — `pg_catalog.pg_timezone_names` 에 없으면 예외. 이 표는 거의 쓰지 않으므로 느려도 괜찮다.
  앱 쪽에서도 `Intl.supportedValuesOf("timeZone")` 로 미리 거른다.
- 통화 · 나라: DB 는 정규식만. 허용 목록은 앱의 프리셋 표(출시 나라) + `Intl.supportedValuesOf("currency")`. DB 에 ISO 전체 목록 표를 만들지 않는다.
- **잠금 트리거** `public.guard_org_locale_change()`(`before update of timezone, currency_code, country_code`): 값이 실제로 바뀌고(`is distinct from`) 호출자가
  `public.is_platform_admin()` 이 아니며 서비스 역할도 아니면 예외(`org_locale_locked`). 컬럼 단위 grant 대신 트리거로 하는 이유 — 기존 owner 정책 · 다른 칸 update 를 건드리지 않는다.
- RLS: 새 정책 없음(기존 행 정책).

### 설계 — 나라 프리셋 `src/config/country-presets.ts`

```ts
export type CountryPreset = {
  countryCode: string;        // ISO 3166-1 alpha-2
  timezones: string[];        // IANA, 첫 값이 기본
  currencyCode: string;       // ISO 4217
  defaultLocale: Locale;      // app_language 안의 값만
  launched: boolean;          // 가입 · 회사 만들기에서 고를 수 있는가
};
export const COUNTRY_PRESETS: readonly CountryPreset[] = [
  { countryCode: "JP", timezones: ["Asia/Tokyo"], currencyCode: "JPY", defaultLocale: "ja", launched: true },
  // 예시(출시 안 함): { countryCode: "KR", timezones: ["Asia/Seoul"], currencyCode: "KRW", defaultLocale: "ko", launched: false },
];
export function getLaunchedCountries(): CountryPreset[];
export function resolveOrgLocaleFromCountry(countryCode: string, timezone?: string): OrgLocale; // 출시 안 된 나라 · 목록 밖 시간대 → 에러
```

- 나라 이름은 `Intl.DisplayNames([locale], { type: "region" })` 로 표시 — i18n 사전에 나라 이름을 넣지 않는다.
- 0-E 에는 회사 만들기 화면이 없다(지금 회사 만들기는 플랫폼 운영자 경로뿐). **회사를 만드는 서버 코드가 있으면 이 함수로 네 칸을 채운다** — 없으면 DB not null 이 막는다. 회사 만들기 화면(가입 마법사)은 나중 단계에서 이 표를 쓴다.

### 마이그레이션

`202612070001_org_locale_columns.sql`
1. `alter table organizations add column timezone text not null default 'Asia/Tokyo', add column currency_code text not null default 'JPY' check (...), add column country_code text not null default 'JP' check (...), add column default_locale public.app_language not null default 'ko'`.
2. `alter table organizations alter column timezone drop default, …` (네 칸 모두).
3. `public.assert_valid_timezone()` + 트리거 · `public.guard_org_locale_change()` + 트리거 (`security invoker`, `search_path` 고정).
4. `comment on column …` — 「새 코드는 `src/lib/org-locale.ts` 로 읽는다. 바꾸기는 플랫폼 운영자만. 도쿄 코드는 0-E 범위 밖」.
- 되돌리기(머리 주석): `drop trigger … · drop function … · alter table organizations drop column …`.

### 설계 — 읽기 도우미 `src/lib/org-locale.ts`

```ts
// server-only
export type OrgLocale = {
  timezone: string;      // IANA, 예: "Asia/Tokyo"
  currencyCode: string;  // ISO 4217, 예: "JPY"
  countryCode: string;   // ISO 3166-1 alpha-2, 예: "JP"
  defaultLocale: Locale; // "ko" | "ja" | "en"
};
export const getOrgLocale = cache(async (organizationId: string): Promise<OrgLocale> => …);   // 요청당 한 번
```

- **기본값 상수(`DEFAULT_ORG_LOCALE`)를 두지 않는다** — 행이 없거나 읽기 실패면 도쿄로 떨어지지 않고 에러(조용한 일본 기본값 금지, 원칙 1).
- 건물별 값은 0-D 의 `getBuildingLocale(catalog, buildingId)`(비면 회사 값) — 0-E 에는 없다.
- React `cache()` 로 요청 안에서 한 번만 읽는다. 요청을 넘는 캐시는 두지 않는다.
- 0-B 뒤에는 `AppSession.organization` 에 `locale: OrgLocale` 을 같이 실어 왕복을 줄인다.
- 클라이언트용: 필요한 값만 props 로(`timezone` · `currencyCode`). 클라이언트에서 DB 를 읽지 않는다.
- 짝 도우미(새 코드 전용) `src/lib/zoned-date.ts`: `zonedToday(tz)`, `zonedDateOf(iso, tz)`, `zonedDayStart(dateKey, tz)`,
  `zonedDayEndExclusive(dateKey, tz)`, `formatMoney(amount, currencyCode, locale)`(`Intl.NumberFormat`, 통화별 자릿수는 Intl 이 안다).
  **`+09:00` 같은 고정 오프셋 문자열은 못 쓴다**(일광절약 시간대). 그날 0시의 실제 오프셋을 `Intl.DateTimeFormat(…, { timeZone, timeZoneName: "longOffset" })` 로 구한다.
- 규칙(D3): 새 코드는 `Asia/Tokyo` · `"JPY"` · `¥` 를 직접 쓰지 않는다(예외: `country-presets.ts` · 테스트). 가드 테스트 `src/lib/__tests__/no-new-tokyo-literal.test.ts` —
  지금 있는 파일 목록(151 · 68 · 44)을 **허용 목록으로 얼려** 두고 새 파일에 나타나면 실패. 목록은 줄어들기만 한다.

### 도쿄 도우미 목록 — 지금은 손대지 않고, 나중에 이렇게 바꾼다

| 지금 (파일:줄) | 나중 모양 | 메모 |
| --- | --- | --- |
| `src/lib/tokyo-date.ts:20` `tokyoToday()` | `zonedToday(tz)` | `TZ` 상수(:1 근처)를 인자로 |
| `tokyo-date.ts:25` `tokyoDateOf(iso)` | `zonedDateOf(iso, tz)` | |
| `tokyo-date.ts:82` `tokyoDayRangeBounds(from, to)` | `zonedDayRangeBounds(from, to, tz)` | **`+09:00` 박힘** → 오프셋 계산 필요 |
| `tokyo-date.ts:90` `tokyoDayStart(dateKey)` | `zonedDayStart(dateKey, tz)` | 같은 이유 |
| `tokyo-date.ts:95` `tokyoDayEndExclusive(dateKey)` | `zonedDayEndExclusive(dateKey, tz)` | 같은 이유 |
| `tokyo-date.ts:105` `msUntilNextTokyoMidnight(now)` | `msUntilNextZonedMidnight(now, tz)` | |
| `tokyo-date.ts:47` `ymdShift` · `:53` `isYmd` · `:61` `isCalendarYmd` | 그대로 | 시간대와 무관(달력 계산) |
| `src/lib/ops-recent-bookings-range.ts:22,27,32,42` `tokyoDateOf(ms)` · `tokyoMs` · `tokyoParts` · `msUntilNextTokyoMidnight(nowMs)` | 위 `zoned*` 로 합침 | **이름이 겹치는 두 번째 벌** — 먼저 하나로 모은다 |
| `src/lib/home-date-title.ts:6` `formatTokyoDateTitle` | `formatZonedDateTitle(locale, tz, now)` | |
| `src/lib/request-status-groups.ts:41` `tokyoMonthDayLabel` | `zonedMonthDayLabel(value, tz)` | |
| `src/lib/dashboard-format.ts:48` `tokyoHm` | `zonedHm(iso, tz)` | |
| `src/lib/greetings.ts:112` `tokyoGreetingClock` | `zonedGreetingClock(now, tz)` | |
| `src/lib/external-review-pages.ts:60` `defaultReviewRange` | 기본 인자 `today = zonedToday(tz)` | |
| `src/lib/attendance-sessions.ts:52` `isPastReminderTimeTokyo` | `isPastReminderTime(tz)` | 됨(N1 검사 A1, 2026-12-10 커밋 전) — `shouldShowOpenSessionReminder` → `readMissingClockOutClock`(회사 시간대 · 회사 기준 시각) |
| `src/lib/attendance-operating-date.ts` `attendanceOperatingDate(orgId, now)` | 근태 운영일 한 곳 — 안을 `zonedToday(tz)` 로 | 2026-12-11 N1 3차: 출근 기록 · 답하기 · 지난 근무 · 알림 「근무 중」 · 크론이 모두 이것을 부름(지금 도쿄). 근태 전체를 회사 시간대로 옮길 때 여기 한 곳만(급여 · 마감 경로와 함께 — 위 `attendance-clock` 줄과 같은 때) |
| `src/lib/admin-linen-returns.ts:112,117` `todayKeyTokyo` · `defaultRangeTokyo` | `zonedToday` 로 대체 | |
| `src/lib/report-schedule-time.ts:14,27` `tokyoNowMinutes` · `tokyoHHMM` | `zonedNowMinutes(tz)` · `zonedHHMM(iso, tz)` | |
| `src/lib/linen-returns.ts:68,82` `getCurrentTokyoYearMonth` · `shiftTokyoMonth` | `currentZonedYearMonth(tz)` · 월 이동은 `shiftMonthKey` 하나로 | |
| `src/lib/attendance-clock.ts:10` `tokyoWallClockInstant` · `:43` `isMonthEnded` | `zonedWallClockInstant(baseDate, hhmm, tz)` | 급여 계산 경로 — **급여 규칙 고정**(메모)이라 가장 마지막, 결과 대조 테스트 필수 |
| `src/lib/tasks-date-label.ts:9,21,34` `formatMonthDayTokyo` · `formatClockTokyo` · `formatUpdateStampTokyo` | `…Zoned(…, tz)` | |
| `src/lib/invite-code-gen.ts:59` `defaultInviteExpiry` | 기본 인자만 | |
| `src/lib/admin-attendance.ts:669` `currentTokyoYm` | `currentZonedYm(tz)` | |
| `src/lib/guest-messages/ai-assist-model.ts:435` `tokyoMonthBounds` | `zonedMonthBounds(now, tz)` | 0-A ③ 한도 경계 |
| `src/components/admin/shared/admin-month-key.ts:27` `shiftMonthKey` | 그대로 | 이미 시간대 없는 키 계산 |
| 엔 표기: `src/lib/automation/messages.ts:68` `formatYen` · `src/lib/ops-price-format.ts` `formatGridPrice`(K 줄임) | `formatMoney(v, currency, locale)` · 그리드 줄임은 통화 자릿수 보고 | |
| SQL: 마이그레이션 10개의 `Asia/Tokyo` · `+09:00`(뷰 · 크론 · 함수) | 회사 시간대를 조인해 쓰는 새 버전 함수 | DB 쪽은 별도 묶음 |

바꾸는 방법(나중): 각 함수에 **마지막 인자 `tz = "Asia/Tokyo"`** 를 먼저 더해(호출부 변화 0) → 호출부가 하나씩 `session.organization.locale.timezone` 을 넘김 →
다 넘긴 뒤 기본값 제거. `+09:00` 을 쓰는 68개 파일은 「도쿄 고정이라 맞다」와 「틀릴 수 있다」로 먼저 분류한다.

### 새 나라 출시 때 할 일 (0-E 범위 밖 — 문서 22 「나라 확장」)

0-E 는 「이 회사는 어느 나라인가」를 저장하는 바닥까지. 나라를 켜려면(`launched: true`) 먼저:
1. 화면 언어 — 필요하면 `app_language` 값 추가 + `src/lib/i18n.ts` 사전(지금 ko · ja · en).
2. 급여 세금 · 신고 — 원천세 갑/을/병은 일본 규칙. 나라별 규칙을 `country_code` 로 갈라 붙인다(급여 계산 방식 고정 규칙은 일본 회사에 그대로).
3. 숙박자 명부 · 여권 확인(체크인) — 일본 여관업법 기준. 나라별 필수 항목 · 보관 기간.
4. 위 도쿄 도우미 목록을 회사 시간대로 바꾸는 일(그 나라 회사가 쓰는 화면부터).
5. 결제 · 청구 통화(8단계), 법무 · 약관(문서 50).

### 테스트

- `src/config/__tests__/country-presets.test.ts`: 모든 프리셋의 시간대가 `Intl.supportedValuesOf("timeZone")` 안 · 통화가 `Intl.supportedValuesOf("currency")` 안 · `defaultLocale` 이 app 언어 안 ·
  `resolveOrgLocaleFromCountry("KR")`(출시 안 됨) → 에러 · 목록 밖 시간대 → 에러 · `getLaunchedCountries()` = 지금 JP 하나.
- `src/lib/__tests__/org-locale.test.ts`: 행 있음 → 값 · 행 없음/읽기 실패 → **에러**(도쿄로 떨어지지 않음).
- `src/lib/__tests__/zoned-date.test.ts`: `Asia/Tokyo` 에서 `zonedDayStart` = 지금 `tokyoDayStart` 와 **같은 순간** ·
  `America/New_York` 3월 · 11월 일광절약 전환일 · `Pacific/Kiritimati`(+14) · `Asia/Kolkata`(+05:30) · `formatMoney` JPY 0자리 · USD 2자리.
- `src/lib/__tests__/no-new-tokyo-literal.test.ts`: 위 가드.
- DB(로컬, 실제 역할): 기존 2곳 값 채워짐 · 새 회사 insert 에 네 칸 빠지면 not null 위반 · `timezone = 'Mars/Base'` → 예외 · `currency_code = 'yen'` → check 위반 ·
  **대표 계정으로 `timezone` update → `org_locale_locked`** · 대표가 `name` · `default_locale` update → 통과 · 플랫폼 관리자 · 서비스 역할 `timezone` update → 통과.

### 되돌리기 · 위험

- 되돌리기: 아직 읽는 코드가 `org-locale.ts` 뿐이라 칸 · 트리거를 지워도 화면 영향 없음. `drop trigger · drop function · alter table … drop column`.
- 위험: 회사를 만드는 서버 코드가 네 칸을 안 넣으면 not null 로 실패 → 구현 때 `organizations` insert 위치를 모두 찾아(`grep "from(\"organizations\").insert"` · 시드 · dev 스크립트 · 테스트 픽스처) 프리셋으로 채운다.
- 정한 것(2026-12-07): 기본 언어 — 새 회사는 나라 프리셋 값(일본 = ja), 기존 2곳은 `ko` · 바꾸기 잠금 — 예(시간대 · 통화 · 나라는 플랫폼 운영자만).

---

# 0-B. 조직(회사) 선택과 전환

> **상태: 서버 쪽 구현됨(2026-12-07, `pms-0b` 작업 트리) — 커밋 `4907939e`. 화면은 2026-12-07 사용자 결정으로 작게 — 소속 active 회사 2곳 이상인 사람에게만 프로필 메뉴 안 「다른 회사로 이동」 한 줄, 작은 시안 먼저 · 0-F · 0-G 뒤(결정 로그 0-B).**
> 만든 것: `src/lib/active-organization.ts`(`resolveActiveMembership` · `ORG_SWITCH_ENABLED`) — `session.ts` · `onboarding.ts` 가 함께 씀 ·
> `src/actions/organization-switch.ts`(`switchOrganization`) · `src/lib/org-storage.ts`(`orgKey` · `readOrgItem` · `writeOrgItem` · `clearOrgScopedStorage`) ·
> `src/lib/nav-cache.ts`(`purgeNavCaches` — `nav-cache-purge.tsx` 에서 꺼냄, 동작 같음) · `src/lib/organization-switch-server.ts`(`commitActiveOrganization` · `hasActiveMembership` — 바꾸기 · 초대 가입 공용) ·
> `src/lib/org-switch-client.ts`(`finishOrgSwitch(href)` — 저장값 지우기 → 화면 저장본 지우기 → 전체 이동, 온보딩 · 나중 스위처 공용). 테스트: `active-organization` · `session-onboarding-agree` · `organization-switch` · `org-storage` · `org-switch-client` · `onboarding/__tests__/invite-join-org-switch`.
> **설계와 다른 점** ① 마이그레이션 없음(FK · 권한이 이미 맞음) ② 감사 기록은 `audit_events` 가 아니라 기존 `audit_logs`(action `organization.switch`, target_type `organization`, metadata 비움 — 이전 회사 id 를 새 회사 기록에 남기지 않는다) — 실패해도 전환은 성공 ·
> 로그만 ③ 액션 가드는 `getAdminSessionForApi()` 가 아니라 `getOnboardingState()`(ready — 계정 정지 포함) + `getCurrentAppSession()` — 현장 역할도 회사를 바꾸므로 관리자 웹 권한을 요구하지 않는다 ·
> `ORG_SWITCH_ENABLED` 가 false 면 `forbidden` ④ 도착 화면은 세션과 같게 **플랫폼 역할이 이긴다**(`platformAdminRole ?? 소속 역할`) ⑤ **회사 status 는 ① · ② 둘 다 본다(2026-12-07 사용자 결정)** — 정지 · 보관 회사 소속은 건너뛴다. 소속이 전부 정지 · 보관 회사뿐이면 `null` → 세션 없음 → `/onboarding` 의 「팀 참여」(초대 코드, `needs_membership`) 단계(새 화면 없음). active 회사 하나뿐인 지금 사용자는 동작 변화 0 ·
> 멤버십 임베드에 `organizations.status` 를 더 읽지만 세션 `organization` 에는 id · name 만 싣는다 ⑥ 온보딩 도착: 예전엔 last_used 가 없으면 **가장 새** 소속 역할로 보냈다 → 이제 세션과 같은 **가장 오래된** 소속(소속 2개 이상인 사람만 차이)
> ⑦ 저장 키: 손님 메시지 초안(`foldy:gm-drafts:v1`)은 안쪽 키가 이미 `회사 id : 사용자 id : 대화 id`(`draftScope`) 라 **옮기지 않고 전환 때 지우지도 않는다**(돌아오면 이어 씀). 린넨 임시 저장(`linen-draft:*` · `foldy-linen-just-saved`, 1시간 · 탭 세션)과
> 스와이프 밑그림(`stayops:swipe-snapshots`)은 키를 그대로 두고 전환 때 지운다. 회사 키로 옮긴 것: 업무 초안(`taskDraft:*`), 기타 청소 마지막 건물, 매출 요약 「합계에서 뺀 건물」. 공지 팝업 기억은 공지 id(uuid)라 섞이지 않아 그대로.
> ⑧ **초대 코드로 다른 회사에 들어가면 = 회사 바꾸기(2026-12-07 사용자 결정)** — 새 회사로 넘어가는 건 그대로. 가입 「전에」 active 소속이 있었으면 바꾸기와 같은 `audit_logs` 한 줄(`commitActiveOrganization`, metadata 비움)을 남기고 결과에 `orgChanged: true` → 화면(`onboarding-wizard` · `desktop-onboarding`)이 `finishOrgSwitch()` 로 이동. 처음 가입은 감사 · 정리 없음. 서버 리디렉트 폼 경로(`completeProfile` · `joinOrganizationWithInviteCode`)는 감사만 — 화면 정리 자리가 없다(`completeProfile` 은 프로필 없는 사람, `JoinForm` 은 지금 안 씀).
> 대리 보기는 0-G. 하단 탭은 사람당 하나 — 지금 회사 권한(`capabilities`)으로 `mobile-shell.tsx:674` 가 걸러 숨긴다(확인). 회사 조회 가드 테스트(`org-scoped-queries.test.ts`)는 0-F.

### 지금 상태

| 위치 | 하는 일 | 문제 |
| --- | --- | --- |
| `src/lib/session.ts:117` `getCurrentAppSession = cache(...)` | 요청당 한 번 세션 계산 | 좋음 — 여기 한 곳만 고치면 서버 전체가 따라온다 |
| `src/lib/session.ts:154-156` | `sortMembershipsByJoinedAt(…, "asc").find(active)` — **가장 오래된 소속** | 마지막에 쓴 회사를 안 본다 |
| `src/lib/session.ts:178-179` | 개인 권한 부여 · 차단을 그 회사로 거른다 | 회사가 바뀌면 같이 바뀌어야 함(지금 구조로 자동) |
| `src/lib/onboarding.ts:184-188` | `last_used_organization_id` 를 **읽는다** — 하지만 도착 역할을 고를 때만 | session 과 **다른 회사**를 볼 수 있다(역할은 B 회사, 데이터는 A 회사) |
| `src/lib/onboarding.ts:216-224` `setLastUsedOrganization` (service) · 호출 `src/app/onboarding/actions.ts:220,240,304,383` | 가입 · 초대 때 기록 | 재사용 가능 |
| `src/lib/identity-rows.ts:25,61,63` | `last_used_organization_id` 를 이미 select | 읽기 추가 비용 없음 |
| `src/lib/admin-session.ts` | `getAdminSessionForApi` · `requireAdminSession` → 위 둘을 부름 | 바꿀 것 없음(세션을 따름) |
| `middleware.ts` (179줄, matcher :175) | Supabase 쿠키 갱신 · 로그인 여부만. 회사를 모름 | **바꿀 것 없음**(권장안 기준) |
| `src/lib/dev-auth.ts` | **없다**(CLAUDE.md 가 이름을 들지만 파일은 없음). 개발 라우트 `src/app/api/dev/**` 가 각자 `ENABLE_LOCAL_DEV_TOOLS` 로 막음 | 문서 정리 대상 |
| RLS `capability_organization_ids(key)` | **소속된 모든 회사** id 배열 | 사용자 클라이언트 쿼리에 `organization_id` 조건이 없으면 **두 회사 행이 섞여 보인다** |

화면 쪽:
- PC: `src/components/shell/admin-shell.tsx:77-85` — 사이드바 맨 위에 이미 `.orgsw` 자리가 있다(회사 이름 · 역할 · ▼). 지금은 `/admin/settings/organization` 으로 가는 링크이고
  `aria-label={c.orgSwitch}`(「조직 전환」 · i18n 3446 · 13609 · 23608)라 **이름과 하는 일이 다르다.** (작업 지시는 「상단 바」였지만 실제 자리는 사이드바 위 — 여기를 쓴다.)
- 모바일: `src/components/shell/mobile-menu-panel.tsx:133-142` — 왼쪽 메뉴 맨 위 「나」 줄(`mm__me`, 이름 · 부제 → `/account`).
- 실시간: `src/components/shared/live-refresh.tsx:100,154`, `beds24-live-refresh.tsx:113`(`beds24LiveTopic(organizationId)`),
  `admin/recruit/recruit-live-refresh.tsx:65`(`recruit-applications:${organizationId}`), `src/lib/beds24/live-signal.ts:59`, `src/lib/live-private-topic.ts`(같은 토픽이면 같은 채널 객체를 돌려줌).
- 브라우저 저장: 회사에 묶인 값이 회사 이름 없이 저장된다 — `src/lib/guest-messages/composer-draft.ts:9` `foldy:gm-drafts:v1`(손님 메시지 초안!),
  `task-create-form.tsx:160` `taskDraft:…`, `linen-return-create-form.tsx:75`, `manual-cleaning-form.tsx:45` `foldy.cleaning.manualBuilding`,
  `ops-sales-summary-modal.tsx:169` `stayops.ops-sales-excluded.v2`, `announcement-popup.tsx:38`, `building-picker` 등 약 20개 파일.
  회사와 상관없는 것: `mobile-side-nav` 접힘, `admin-entry` `foldy.entryDay.admin`, `use-persistent-toggle` 류.
- 모듈 안 캐시: `ops-sales-summary-modal.tsx:118` `salesCache`(WeakMap), Beds24 토큰 캐시(서버) 등 — 클라이언트 쪽은 페이지를 새로 불러오면 사라진다.
- 서비스 워커: `public/sw.js` 가 화면 HTML 을 `stayops-nav-v3` 캐시에 두고 **먼저 옛 것을 그린 뒤** 새로 받는다(stale-while-revalidate).
  전환 직후 **이전 회사 화면이 한 번 그려질 수 있다.** 지우는 코드는 이미 있다: `src/components/shell/nav-cache-purge.tsx:17`(로그인 화면에서 `stayops-nav*` 삭제), `service-worker-register.tsx:24`.
- 서버 캐시: `unstable_cache` · `use cache` · `revalidateTag` 사용 없음 → 서버는 요청마다 새로 계산. 요청을 넘는 서버 캐시 걱정은 없다.

### 설계 — 어느 회사인가 (결정 순서)

한 함수 `resolveActiveMembership(identity)` 를 `src/lib/identity-rows.ts` 옆(새 `src/lib/active-organization.ts`)에 두고
**session.ts 와 onboarding.ts 가 둘 다 이것만** 쓴다.

1. `profiles.last_used_organization_id` 가 있고, 그 회사 소속이 `status = 'active'` 이고, 회사 `status = 'active'` → 그 회사.
2. 아니면 가장 오래된 active 소속 — 회사 `status = 'active'` 인 것만(2026-12-07 사용자 결정, 정지 · 보관 회사 건너뜀).
3. 아니면 플랫폼 운영자면 `"platform"`(지금과 같음).
4. 아니면 세션 없음(지금과 같음).

- 1번이 무효(탈퇴 · 정지)면 2번으로 떨어지고, **그 결과를 고쳐 쓰지는 않는다**(읽기 경로에서 쓰기 금지 — 렌더 중 쓰기는 경합 · 느려짐). 다음 전환 때 덮어써진다.
- 지금 사용자는 모두 active 회사 하나라 1번 = 2번 → **동작 변화 0.** 소속 회사가 전부 정지 · 보관이면 4번(세션 없음 → 온보딩 「팀 참여」).
- 쿠키를 쓰지 않는 이유: ① 미들웨어 · 세션 · 서버 액션 세 군데에서 같은 쿠키를 검증해야 하고 ② Capacitor 앱 · PWA · 브라우저마다 따로 놀아
  「폰에선 A, PC 에선 B」가 오히려 헷갈린다(현장 직원은 한 회사만 다룸). 계정 하나에 「지금 회사」 하나 = 프로필 컬럼. 이미 있는 컬럼이라 마이그레이션도 거의 없다.
  대신 **같은 브라우저 다른 탭**은 전환 신호를 받아 새로 불러온다(아래).

### 설계 — 전환 서버 액션

파일: `src/actions/organization-switch.ts` (모바일 · PC 둘 다 부르므로 `src/actions`). 규칙대로 `getAdminSessionForApi()` 류 — 리다이렉트 대신 `forbidden` 반환.

```ts
"use server";
export async function switchOrganization(input: { organizationId: string }):
  Promise<{ ok: true; landing: "/admin" | "/mobile" } | { ok: false; error: "forbidden" | "invalid" | "failed" }>
```

1. `getClaims()` 로 사용자 확인(세션 함수 재사용). 입력은 uuid 형식 검사.
2. `getIdentityRows(user.id)` 에서 그 회사 **active 소속**인지 확인 — 아니면 `forbidden`. 회사 `status` 도 active.
   (플랫폼 운영자가 소속 없는 회사로 들어가는 「대리 보기」는 이번 범위 밖 — 열린 질문.)
3. service 로 `profiles.last_used_organization_id` 갱신(기존 `setLastUsedOrganization` 재사용). 감사 기록 `audit_events`(있는 표 확인 · 없으면 로그만).
4. `revalidatePath("/", "layout")` — 같은 배포의 RSC 캐시(라우터 캐시 포함)를 비운다.
5. 도착 화면: 새 회사에서의 역할로 `defaultsToAdminSurface(role)` → `/admin` 또는 `/mobile`. **지금 보던 URL 로 돌아가지 않는다**(상세 id 가 이전 회사 것이라 404 · 권한 오류).

클라이언트(`src/components/shell/org-switcher.tsx`, 공용 하나):
1. `useTransition` 으로 액션 호출 — 누르는 동안 줄에 작은 진행 표시, 단추 비활성.
2. 성공하면 **정리 → 전체 새로 불러오기**:
   - `caches.keys()` 중 `stayops-nav*` 삭제(이미 있는 `nav-cache-purge` 로직을 함수로 꺼내 재사용) — SW 가 옛 회사 HTML 을 먼저 그리는 것 차단.
   - 회사에 묶인 localStorage 정리(아래 「저장 키 규칙」).
   - `BroadcastChannel("foldy-org")` 로 `{ type: "org-switched", organizationId }` 보내기 → 같은 브라우저의 다른 탭이 받으면 같은 정리 후 `location.reload()`.
   - `window.location.replace(landing)` — **`router.refresh()` 가 아니라 전체 새로 불러오기.**
3. 실패하면 토스트(`useToastMotion`) + 햅틱 없음(햅틱 `success` 는 서버 확인 뒤에만 — 성공 시 새로 불러오기 직전 한 번).

왜 전체 새로 불러오기인가(`vercel-react-best-practices` 의 `server-no-shared-module-state` 와 같은 생각): 실시간 채널(`live-private-topic` 이 토픽별 채널 객체를 모듈에 쥠),
`salesCache` 같은 모듈 캐시, `useState` 로 들고 있는 목록, React 라우터 캐시, SW 캐시를 **하나하나 비우는 코드는 반드시 하나를 빠뜨린다.**
전환은 드문 일(하루 몇 번)이라 1초 남짓 새로 불러오는 값이 싸다. 그래도 나중을 위해 셸 루트에 `key={session.organization.id}` 를 달아
혹시 소프트 이동으로 회사가 바뀌어도 실시간 구독 컴포넌트가 다시 마운트되게 이중 안전장치를 둔다.

### 설계 — 저장 키 규칙

- 새 도우미 `src/lib/org-storage.ts`: `orgKey(orgId, key)` → `foldy:org:<orgId>:<key>`, `clearOrgScopedStorage()` → `foldy:org:` 로 시작하는 키 + 아래 옛 키 목록 삭제.
- 회사에 묶인 기존 키(초안 · 마지막 건물 · 매출 제외 목록 · 공지 팝업 본 표시 등)는 `orgKey` 로 옮긴다. 옛 키는 첫 실행 때 **현재 회사 키로 한 번 옮기고** 지운다(사용자의 쓰던 초안이 사라지지 않게).
- 손님 메시지 초안(`foldy:gm-drafts:v1`)이 가장 중요 — 다른 회사 손님에게 초안이 붙는 사고를 막는다.
- 모든 읽기 · 쓰기는 지금처럼 try/catch(사파리 비공개 창).

### 설계 — 미들웨어 · admin-session · 개발 로그인 · 앱

- `middleware.ts`: 바꾸지 않는다. 회사 판단은 서버 렌더 · 액션의 세션에서만.
- `admin-session.ts`: 바꾸지 않는다. `getOnboardingState` 가 새 결정 함수를 쓰게 되어 역할 · 회사가 일치한다.
- 개발 로그인: `dev-auth.ts` 는 없다 → CLAUDE.md · `21-claude-rules-detail.md` 의 파일 이름을 고치는 문서 작업만. 로컬 테스트 스택에 「두 회사 소속 사용자」 시드 하나 추가(전환 검증용).
- Capacitor · PWA: 앱은 배포된 웹을 불러오므로 같은 코드. `window.location.replace` 는 앱 웹뷰에서도 같은 출처 안 이동이라 문제없음.
  앱이 백그라운드에서 돌아올 때(`resume-refresh.tsx`) 새로 불러오면 그때 세션을 다시 읽으므로 다른 기기에서 바꾼 회사도 따라온다 — 의도된 동작으로 문서에 적는다.
  **웹 푸시 알림**: 알림을 눌러 연 주소가 다른 회사 것이면 → 0-B 범위에서는 「권한 없음」 화면. 알림 주소에 `?org=` 를 붙여 자동 전환할지는 알림 일괄 작업(메모 「알림은 막바지에」) 때.

### 화면 — 구현됨 (2026-12-07, `pms-0b` · 커밋 `4907939e`)

> 시안 https://claude.ai/artifact/N6fEat82kRweqeYqgM1m9k 컨펌 뒤 구현. 아래 「설계 — 화면」의 사이드바 `.orgsw` 목록안 대신 **아바타 내 메뉴**(PC) · **서랍 한 줄 + 시트**(모바일).
- 목록 싣기: `listSwitchableOrganizations(identity)`(`src/lib/active-organization.ts`) — 세션이 이미 읽은 **내 소속 줄**(`user_id` 로만 읽음)에서 active 소속 · active 회사만, 가입 순(`joined_at`). 2곳 미만이거나 `ORG_SWITCH_ENABLED` 가 꺼져 있으면 `[]`. `session.ts` 가 `AppSession.switchableOrganizations` 로 싣는다 — 클라이언트 조회 없음, 남의 회사 이름이 섞일 길 없음.
- 지키기: 보이는 건 UX 일 뿐, 실제 판정은 `switchOrganization`(소속 · 회사 status 다시 확인, `forbidden`). 화면 판정 함수는 `src/lib/org-switch-view.ts`(`shouldShowOrgSwitch` · `decideOrgPick` · `settleOrgSwitch`).
- 흐름: 지금 회사 → 닫기 · 다른 회사 → pending(진행 표시 · 나머지 흐리게 · 두 번 누르기 막음) → 성공이면 `haptic("success")` → 흰 화면 120ms → `finishOrgSwitch(landing)` · 실패면 줄 되살림 + `role=alert`.
- 실패 종류: `orgSwitchFailureKind` — `forbidden` · `invalid` = 낡은 목록 → `router.refresh()` + `orgSwitch.unavailable` 문구, 그 밖 = 다시 시도. bfcache 로 되살아나면(`pageshow` persisted) 새로 불러오기.
- 파일: `admin-account-menu.tsx` · `org-switch-list.tsx` · `org-switch-sheet.tsx`(모바일 줄 · 시트, 셸이 시트 하나) · `org-switch.css` · `mobile-menu-panel.tsx` · `mobile-side-nav.tsx`(태블릿 사이드바 줄) · `mobile-shell.tsx` · `admin-shell.tsx`(`.orgsw` 화살표 뺌). 테스트: `active-organization`(목록 6건) · `org-switch-view`(실패 종류 포함) · `shell/__tests__/org-switch-render`(서랍 · 태블릿 사이드바 줄).
- 남은 것: 실제 화면 캡처(폰 · 폴드 · 태블릿 × ko/ja/en, PC 1280 · 1440), 다른 탭 · 실시간 구독 확인.

### 설계 — 화면

> **2026-12-07 사용자 결정으로 바뀜 — 아래 PC `.orgsw` 목록 · 모바일 메뉴 회사 줄 + 시트 설계는 쓰지 않는다.** 소속 active 회사가 2곳 이상인 사람에게만 프로필 메뉴 안 「다른 회사로 이동」 한 줄(→ 회사 목록), 1곳이면 아무것도 안 보인다. 작은 시안을 다시 보여 준 뒤, 0-F · 0-G 다음에 만든다. 아래 키보드 · 저장 정리 · 도착 화면 규칙은 그대로 쓴다.

**보이는 조건**: active 소속 회사가 **2개 이상**일 때만 「바꾸기」가 된다. 1개면 지금 모양 그대로(PC 는 회사 설정 링크, 모바일은 아무것도 추가 안 함).
서버가 세션과 함께 `memberships: { id, name, role }[]`(active 만, 이름순)을 내려준다 — 클라이언트가 직접 조회하지 않는다.

**PC — 사이드바 위 `.orgsw` (admin-shell.tsx:77-85)**
- 2개 이상: `Link` → `button`(`aria-haspopup="listbox"`, `aria-expanded`). 누르면 바로 아래 떠 있는 목록(공용 팝오버 — `src/components/admin/shared` 에 있는 것 재사용, 없으면 거기에 추가).
- 목록 한 줄: 회사 첫 글자 동그라미 · 회사 이름 · 내 역할(`dictionary.roles[role]`) · 지금 회사엔 체크 표시. **선택은 옅은 배경만, 왼쪽 막대 없음.**
  맨 아래 구분선(공용 0.5px) + 「회사 설정」 줄(지금 링크가 하던 일).
- 키보드: ↑↓ 이동 · Enter 선택 · Esc 닫고 단추로 초점 복귀 · 열 때 지금 회사에 초점.
- 사이드바가 아이콘 레일로 접혀 있을 땐 첫 글자 동그라미만 보이고 누르면 같은 목록이 레일 오른쪽에 뜬다.
- 1280 · 1440 에서 ja · en 회사 이름 · 역할이 길면 한 줄 말줄임 + `title`.

**모바일 — 왼쪽 메뉴 (mobile-menu-panel.tsx:133 「나」 줄 바로 아래)**
- 2개 이상: 한 줄 추가 — 「회사」 작은 머리말 없이 `[첫 글자] 회사 이름 · 역할  〉`. 누르면 **공용 `BottomSheet`**(X 단추 없음 · 끌어 닫기)로 회사 목록.
  시트 안 줄은 44px 이상, 지금 회사 체크 표시, 옅은 배경.
- 폰: 메뉴 위에 시트. 폴드(`fold:` ≥600, 왼쪽 레일): 레일 맨 위 내 아바타를 누르면 나오는 메뉴에 같은 줄 → 같은 시트.
  태블릿(`tablet:` 248px 사이드바): 사이드바 맨 위에 PC 와 같은 줄, 시트는 규칙대로 **가운데 카드**.
- 고르면 시트 안 그 줄에 진행 표시 → 새로 불러오기. 실수 방지 확인 창은 두지 않는다(되돌리기 쉬움 — 다시 고르면 됨).
- 1.35배 글자 크기에서 줄이 두 줄로 늘어나도 깨지지 않게(회사 이름 줄바꿈 허용, 역할은 아래 줄).

**문구 키 (`dictionary.shell.orgSwitcher`, ko · ja · en 함께)** — 값은 구현 때 확정, 초안:

| 키 | ko | ja | en |
| --- | --- | --- | --- |
| `title` | 회사 바꾸기 | 会社を切り替え | Switch company |
| `listLabel` | 내가 속한 회사 | 所属している会社 | Your companies |
| `current` | 지금 회사 | 現在の会社 | Current |
| `roleIn` | {role} | {role} | {role} |
| `switching` | {name}(으)로 바꾸는 중… | {name}に切り替え中… | Switching to {name}… |
| `switched` | {name}(으)로 바꿨어요 | {name}に切り替えました | Switched to {name} |
| `failed` | 바꾸지 못했어요. 다시 해 주세요 | 切り替えできませんでした。もう一度お試しください | Couldn't switch. Please try again. |
| `forbidden` | 이 회사에 들어갈 수 없어요 | この会社には入れません | You no longer have access to this company. |
| `settings` | 회사 설정 | 会社の設定 | Company settings |
| `openList` (aria) | 회사 목록 열기, 지금: {name} | 会社一覧を開く(現在: {name}) | Open company list, current: {name} |

- `{name}` 자리표시 + `.replace()` 로(함수 값 금지 규칙). 회사 이름은 **데이터**라 번역하지 않는다.
- 기존 `admin.shell.orgSwitch`(「조직 전환」) 는 1개일 때 링크의 aria 로는 틀리므로 「회사 설정」 으로 바꾸거나 새 키로.
- 접근성: 목록 `role="listbox"` + 줄 `role="option"` `aria-selected`, 전환 중 `aria-busy`, 결과는 `aria-live="polite"` 로 읽어 줌, 대비 4.5:1, 숨은 메뉴는 `inert`.

### 보안 — 서버 쪽 점검 (「모든 서버 액션이 선택한 회사를 쓴다」)

원칙: 읽기 · 쓰기 모두 `session.organization.id` 를 **명시적으로** 조건에 넣는다. RLS 는 「소속 회사 전부」를 허락하므로 마지막 방어선일 뿐이다.
`hasOrganizationContext(session)` 가 false(플랫폼)면 회사 데이터 액션은 `forbidden`.

점검 목록(구현 전 RLS 감사 에이전트로 전수 — 여기 적은 것은 grep 으로 찾은 출발점):

| 분류 | 위치 | 할 일 |
| --- | --- | --- |
| 크론 · 웹훅이 **활성 회사 전부**를 돈다(한 Beds24 계정) | `src/app/api/beds24/reviews-sync/route.ts:93`, `messages-reconcile/route.ts:75`, `reviews-sync/health/route.ts:52`, `reviews-sync/relink/route.ts:71`, `src/app/api/guest-messages/outbox/route.ts:23`, `auto/route.ts:34`, `src/app/api/dev/beds24/backfill-rates/route.ts:77` | 0-C 에서 「연결 → 회사」로. 0-B 범위에서는 표시만(세션 아님) |
| 회사 직접 조회 | `src/app/admin/settings/actions.ts:65,116,161`, `src/app/admin/settings/organization/page.tsx:51`, `src/lib/admin-announcements.ts:143,165`, `src/lib/invite-codes-server.ts`, `src/lib/auth-invite.ts:63` | 세션 회사 id 와 같은지 확인 |
| 쿼리에 organization 조건이 안 보이는 파일 | `src/app/api/recruit/sync/route.ts`, `src/lib/beds24/sync-locks.ts`, `account-credit.ts`, `block-log.ts`, `src/app/admin/announcements/orphan-cleanup-actions.ts` | 하나씩 판정(계정 단위가 맞는 것 · 고칠 것). `ops-calendar-*-preference.ts` · `notifications/brief.ts` 는 사람 단위라 그대로 |
| 사용자 클라이언트로 목록을 읽는 곳 전부 | `rg "from\\(\"[a-z_]+\"\\)\\.select" src` 중 `.eq("organization_id"` 없는 것 | 자동 가드 테스트(아래) |

가드: `src/lib/__tests__/org-scoped-queries.test.ts` — 회사 소유 표 이름 목록(`organization_id` 컬럼이 있는 표, `database.ts` 에서 뽑음)에 대한 `.from("표")` 쿼리가
같은 체인에 `organization_id` 조건이 없으면 실패(허용 목록은 이유 주석과 함께). 정적 검사라 완벽하진 않지만 새 실수를 막는다.

DB 보강(선택) `202612010006_org_switch_guard.sql`:
- `profiles.last_used_organization_id` 에 FK(없으면) `on delete set null`.
- 사용자가 직접(authenticated) 이 컬럼을 못 쓰게 — 지금 `grant update (preferred_language, …)`(`202611110003_user_management_hardening.sql:33`)에 이 컬럼이 **없음을 확인**만 하면 된다(서버 액션이 service 로 씀). 없으면 이 마이그레이션은 생략.

### 테스트 (실패하는 것부터)

| 순서 | 파일 | 내용 | 지금 |
| --- | --- | --- | --- |
| 1 | `src/lib/__tests__/active-organization.test.ts` | 소속 A(오래됨) · B, last_used = B → **B** | 실패(지금 session 은 A) |
| 2 | 같은 파일 | last_used = 탈퇴한 C → A / 회사 status 정지 → A / 소속 없음 + 플랫폼 → platform / 아무것도 없음 → null | |
| 3 | `src/lib/__tests__/session-onboarding-agree.test.ts` | 같은 identity 로 세션 회사와 온보딩 도착 회사가 같다 | 실패(지금 갈림) |
| 4 | `src/actions/__tests__/organization-switch.test.ts` | 소속 아님 → `forbidden` · 정지 소속 → `forbidden` · uuid 아님 → `invalid` · 정상 → 프로필 갱신 + `revalidatePath` 호출 + landing | |
| 5 | `src/lib/__tests__/org-storage.test.ts` | `clearOrgScopedStorage` 가 회사 키만 지우고 화면 접힘 키는 남김 · 옛 초안 키 이전 | |
| 6 | `org-scoped-queries.test.ts` | 위 가드 | 처음엔 허용 목록으로 통과시키고 줄여 감 |
| 7 | 실제로 돌려 보기(로컬 스택, 두 회사 소속 시드) | PC 1280/1440 × ko/ja/en, 모바일 폰/폴드/태블릿 × ko/ja/en: 전환 → 이전 회사 화면이 **한 프레임도** 안 보이는지(SW 켠 상태), 다른 탭 따라오는지, 실시간 이벤트가 새 회사 것만 오는지, 손님 메시지 초안이 안 따라오는지 | |
| 8 | 실제 역할로 DB 읽기 | 두 회사 소속 사용자로 각 목록 화면 — 다른 회사 행 0개 | |

### 되돌리기

- 결정 함수 1번 단계(last_used 읽기)만 끄면 지금과 완전히 같다 → 상수 `ORG_SWITCH_ENABLED` 하나로 묶어 둔다(소속 2개 이상 사용자가 생기기 전까지는 어차피 차이 없음).
- 전환 UI 는 소속 2개 이상일 때만 보이므로 지금 운영에선 아무도 못 본다.
- DB: 선택 마이그레이션만 — FK 제거로 되돌림.

### 위험

1. **RLS 가 소속 회사 전부를 연다** → 쿼리에 회사 조건을 빠뜨린 화면은 전환과 상관없이 **두 회사 데이터를 섞어 보여준다.** 0-B 의 진짜 일은 스위처가 아니라 이 전수 점검이다. 두 번째 회사에 소속을 주기 전에 끝내야 한다.
2. **SW 화면 캐시**가 이전 회사 HTML 을 먼저 그림 → 전환 때 삭제 + 새로 불러오기로 막는다. 테스트 7 에서 반드시 SW 켜고 확인.
3. 세션 · 온보딩이 서로 다른 회사를 보는 지금의 어긋남 → 결정 함수 하나로.
4. 브라우저 저장의 초안이 회사를 넘어감(손님 메시지) → 회사 키 + 전환 때 정리.
5. 같은 사람이 PC 와 폰에서 동시에 다른 회사를 보려 하면 마지막 전환이 이긴다(계정당 하나) — 의도. 문서에 적는다.

### 열린 질문 (사용자)

- 플랫폼 운영자(우리)가 **소속 없이** 고객 회사 화면을 들여다보는 「대리 보기」가 필요한가? 필요하면 감사 기록 · 읽기 전용 · 표시 띠를 따로 설계.
- 한 사람이 회사마다 **다른 역할**(A 에선 관리자, B 에선 알바)인 경우 하단 탭 설정(`profiles.bottom_nav_tabs`)을 회사별로 나눌지 — 권장: 지금은 사람 하나에 하나.
- 전환을 기기별(쿠키)로 원하는 경우가 있는지 — 권장안은 계정당 하나.

---

## 문서 갱신 목록 (구현 때 같은 작업에서)

- `docs/engineering/17-multi-tenant-foundation.md`(새 — 이 초안을 합침) · `04-data-model.md`(새 표 · 컬럼) · `05-rls-permissions.md`(organization_settings · secret refs · 회사 조건 원칙) · `07-environment-setup.md`(`APP_BASE_URL` 변수 · `PLATFORM_HOME_ORGANIZATION_ID` · 지워지는 env)
- `docs/engineering/01-beds24-integration.md:284` · `:1280-1288`(최소숙박 출처 · 백필 다시 쓸 수 있음)
- `docs/product/16-mobile-navigation.md`(메뉴의 회사 줄 · 시트) · `05-admin-web-ia.md`(`.orgsw` 동작)
- `docs/planning/01-decision-log.md`(계정당 지금 회사 하나 · 전환 = 새로 불러오기 · 한도 두 겹 · Slack 비밀 자리) · `06-current-status.md` · `22-pms-productization-workflow.md` 체크
- CLAUDE.md · `21-claude-rules-detail.md`: 없는 `dev-auth.ts` 이름 정리
