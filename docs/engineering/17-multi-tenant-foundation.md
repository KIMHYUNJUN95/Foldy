# 17. 여러 회사가 쓰는 바탕 (PMS 제품화 0단계) — 통합 설계

> 상태: **설계(2026-11-30, 2026-12-01 조사 반영 §9 · 0-G 추가) — 설계 컨펌 끝 · 구현 진행 — 0-A `98c569f0` · 0-C `7c1ef967` `d4c27eb7` `989b3d60` · 0-E `64bcf7de` · 0-B `f3e4eef4` `4907939e` · 0-F `1186f8ba`(운영 반영 끝 `d00de268`) · 0-D `c2bc51c2` · 0-G G1 `814e4998` · G2 `e112f114`(둘 다 운영 반영 끝). 진행표는 22번 문서.**
> 기준: 제품 `docs/product/50-pms-productization.md`(결정 D1~D6 · §4 구조 원칙 · §9 단계), 진행표 `docs/planning/22-pms-productization-workflow.md`.
> 확정된 결정: D1~D6, K1(Beds24 토큰 = Supabase Vault), K2(연결마다 웹훅 주소), K3(화면용 건물 정보만 데이터, Beds24 이름 풀이 정규식은 우리 조직 규칙), K4(0단계 전체 설계부터).
>
> 이 문서는 묶음별 초안 세 개를 **하나의 설계로 맞춘 것**이다. 묶음 안쪽의 자세한 내용(코드 위치 · 표 정의 전문 · 함수 목록)은 부록을 본다:
>
> - 부록 [17a — 0-A · 0-E · 0-B](17-appendix/17a-0ABE.md)
> - 부록 [17b — 0-C 조직별 Beds24 연결](17-appendix/17b-0C.md)
> - 부록 [17c — 0-D 건물 정보를 데이터로](17-appendix/17c-0D.md)
> - 부록 [17d — 조직 범위 목록(0-F)](17-appendix/17d-org-scope-inventory.md)
> - 부록 [17e — 0-G 플랫폼 운영자 분리](17-appendix/17e-0G.md)
> - 부록 [17f — 0-J 역할 구조 제품화](17-appendix/17f-0J-roles.md)
> - 부록 [17g — J6c 옛 역할 구조 지우기 계획](17-appendix/17g-J6c-role-removal.md)
>
> 부록과 이 문서가 다르면 **이 문서가 맞다**(§2 에서 고친 결정이 부록보다 앞선다). 구현할 때 부록의 해당 줄을 함께 고친다.

---

## 1. 요약 · 목표 · 하지 않는 것 · 지킬 것

### 1-1. 한 장 요약

두 번째 회사를 받으려면 「한 회사 전용」으로 박혀 있는 다섯 가지를 풀어야 한다. 묶음은 일곱 개다(2026-12-01 0-G 추가).

| 묶음 | 무엇을 | 핵심 | 크기 |
| --- | --- | --- | --- |
| **0-A** | 작은 정리 세 가지 | ① 최소 숙박 덮어쓰기 버그(조직 지정 필수) ② 크론 주소를 설정으로 ③ 한 회사용 env → `organization_settings` + 비밀 참조. **0-A-1(설정 표 · 두 겹 한도 · env 스위치 3개 · AI 사업 설명) 구현됨 — 202612020007/8, 운영 적용 완료(2026-12-02).** 비밀 참조 · Slack · Vault 는 0-A-2 — **0-A-2 서버 · DB 구현됨(202612020011, 운영 적용 전 · 화면 없음, 2026-12-02)** | 소~중 |
| **0-E** | 시간대 · 통화 · 나라 · 기본 언어 | `organizations` 에 칸 4개(not null · **DB 기본값 없음** — 기존 2곳만 지금 값으로 채움). 나라 프리셋 표 + 「출시됨」 스위치(가입은 출시 나라만, 지금 JP) · 시간대 · 통화 · 나라 바꾸기 잠금(2026-12-07 고침). 도쿄 코드는 **지금 안 바꾸고**, 새 코드부터 이 칸을 읽는다 | 소 |
| **0-B** | 조직 고르기 · 바꾸기 | 세션이 `profiles.last_used_organization_id` 를 읽는다. 바꾸기 = 서버 액션 → 화면 전체 새로 불러오기. **2026-12-07 서버 쪽 구현 · 화면은 작게(소속 2곳 이상일 때 프로필 메뉴 한 줄) · 0-F · 0-G 뒤** — 17a 0-B 상태 줄 | 중 |
| **0-F** (새) | 조직 분리 점검 | RLS 는 「소속 조직 전부」를 연다 → 모든 쿼리 · 서버 액션이 **선택한 조직**으로 거르는지 전수 점검 + 막는 장치 | 중~대 |
| **0-G** (새, 12-01) | 플랫폼 운영자 분리 | `is_platform_admin()` 이 모든 회사의 개인 데이터(여권 · 재류카드 · 급여 · 손님 메시지)를 연다 → 운영자 역할을 회사 역할과 떼고, 비상 접근은 동의 · 시간 제한 · 감사 기록으로 (§9-3) | 중~대 |
| **0-C** | 조직별 Beds24 연결 | 연결 표 · Vault 비밀 · 연결별 잠금/커서/크레딧 · 연결별 웹훅 · 어댑터. `env → shadow → db` 로 왕복 가능한 이전 | 대 |
| **0-D** | 건물 정보를 데이터로 | `buildings` 표 · 별칭 · 카탈로그(요청마다 한 번) · 이름 글자로 이어진 표를 id 로 | 대 |

순서: **0-A → 0-E → 0-B → 0-F → 0-G → 0-C ∥ 0-D** (0-C 와 0-D 는 파일이 거의 겹치지 않아 나란히, 마이그레이션 번호만 §4 순서대로). 0-G 는 0-F 의 RLS 정리와 같은 정책 파일을 만지므로 0-F 바로 뒤에 둔다 — 마이그레이션 번호는 0-G 상세 설계 때 §4 표에 더한다.

### 1-2. 목표

1. 로컬에 두 번째 조직 + 두 번째 Beds24 시험 계정을 붙였을 때 동기화 · 웹훅 · 화면 · 크론이 **섞이지 않는다**.
2. 새 회사는 **코드 변경 · 배포 없이** 데이터(연결 · 건물 · 설정)만으로 시작할 수 있다.
3. 모든 이전은 단계마다 되돌릴 수 있다.

### 1-3. 0단계에서 하지 않는 것

- 객실 마스터 편집 · 예약 칸 정리 · 청구/영수증 · 설정 화면(문서 50 §9 4차 번호로 2 · 7 · 8단계).
- 가입 흐름 · 테넌트 관리 콘솔 · 대리 보기(6 · 9단계).
- 기존 도쿄(`Asia/Tokyo`) · 엔화 코드 바꾸기 — 목록만 만들고 바꾸지 않는다(부록 17a 「도쿄 도우미 목록」).
- 방 키(`아라키초A_201` 모양) → `room_id` 완전 전환, 근무지(`attendance_sites`) ↔ 건물 연결(§7 Q11).
- env 토큰 제거 · 옛 전역 상태 은퇴(0-C 의 「마지막 정리」는 별도 허락 단계).

### 1-4. 지킬 것 (모든 묶음 · 테스트로 고정)

| # | 지킬 것 | 어떻게 확인 |
| --- | --- | --- |
| I1 | **우리 조직(Haru) 동작이 바이트 단위로 같다** — 화면 출력 · 동기화 결과 · 급여 내보내기 · 크론 일정 | Haru 스냅샷(§5-2)이 묶음 전후 같음 |
| I2 | **도메인 표에 Beds24 모양을 박지 않는다**(D2) | 새 칸은 `external_*` · 연결 표 · 매핑 표에만. `buildings` · `organization_settings` 에 Beds24 id 없음 |
| I3 | **새 코드에 `Asia/Tokyo` · JPY · `+09:00` 을 더 박지 않는다**(D3) | `no-new-tokyo-literal.test.ts`(지금 파일 목록을 얼려 두고 늘면 실패) |
| I4 | **비밀값은 Vault 에만** — 표에는 참조 id · 해시 · 지문(12자)만 | `secret-refs-no-plaintext.test.ts` + 마이그레이션 검사(비밀 칸 이름 금지 목록) |
| I5 | **조직 id 는 확인된 세션 · 연결에서만** 온다 — 요청 몸통 · 쿼리 문자열의 조직 id 를 믿지 않는다 | 0-F 가드 |
| I6 | 마이그레이션은 새 파일로만, 번호는 §4 하나의 순서 | 번호 겹침 검사(§4-3) |

---

## 2. 묶음 사이 맞추기 — 초안끼리 다른 곳과 정한 답

초안 셋을 코드와 대조해 다른 곳 여섯 군데를 정했다. **부록과 다르면 이 절이 맞다.**

### 2-1. 비밀 참조 표 — 「표 하나 + 한 가지 Vault 길」 (2026-12-02 PMS (a) 에서 바꿈 — 구현 `202612020009`)

- 초안: 0-A 는 `organization_secret_refs(organization_id, purpose)`(Slack 주소 등)에 「0-C 도 Beds24 용도를 여기에 더한다」고 적었고,
  0-C 는 따로 `integration_connection_secrets(connection_id, kind)` 를 만들었다. 한때 「두 표」로 정했으나 공용 연동 표를 지으며 **하나로 합쳤다.**
- **정한 답(구현됨):** 비밀 참조는 **`organization_secret_refs` 하나**. `integration_connection_secrets` 는 만들지 않는다.
  - 키 `(organization_id, purpose)`. `purpose` 는 공용 규칙 `^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$`(≤ 100자) — 예 `slack.bot_token` ·
    `slack.webhook.daily_report` · `beds24.refresh_token` · `beds24.webhook_secret` · `pricelabs.api_key`. 연결은
    `organization_integrations`(회사 × 공급자 × 용도, 끊긴 것 빼고 한 줄)라 「회사 + purpose」 로 연결 비밀도 가리킨다.
  - Vault 에 닿는 길은 `write_org_secret` · `read_org_secret` · `delete_org_secret` 셋뿐(security definer · `search_path=''` · service_role 만).
    `private.vault_*` 내부 함수 층은 두지 않았다.
  - Vault 이름 규칙: `org:<조직 id>:<purpose>`. 플랫폼 비밀(파트너 토큰 등)은 `platform:<purpose>` — 0-C 파트너 방식에서 정한다.
  - **고아 정리 = 트리거.** `organization_secret_refs` 의 AFTER DELETE 트리거(`organization_secret_refs_delete_vault`, security definer ·
    `search_path=''` · 실행 회수)가 지워진 참조의 Vault 줄을 지운다 — 직접 delete · `delete_org_secret` · 조직 삭제 cascade 모두.
    덮어쓰기(update)는 같은 Vault 줄을 `vault.update_secret` 으로 고치므로 트리거를 타지 않는다. **매일 정리 작업은 두지 않는다.**
    `delete_org_secret` 은 참조 없이 남은 같은 이름 Vault 줄도 지운다.
  - 토큰 버전 비교(CAS) · 갱신 잠금처럼 연결 비밀에만 필요한 것은 0-C-1(Beds24)에서 따로 정한다 — 0009 에는 `version` 칸이 없다.
    → 0-C-1 결정(2026-12-02): Beds24 갱신(`GET /authentication/token`)은 refresh token 을 바꾸지 않고 access token 만 주므로 **CAS · 갱신 잠금을 두지 않는다**
      (서버 여러 대가 같이 갱신해도 각자 access token 을 받을 뿐). access token 은 저장하지 않고 서버 메모리에만. 17b-0C 「0-C-1 구현(202612020012)」.
- **이유:** 연결 표가 「회사 × 공급자 × 용도」 한 줄이 되어 연결 id 없이도 비밀을 가리킬 수 있고, 조직 FK + 트리거로 끊김 · 조직 삭제 때
  참조와 Vault 줄이 같이 사라진다. Vault 를 만지는 코드가 함수 셋으로 모여 감사 · 권한을 한 번만 맞춘다.

### 2-2. 「우리 조직」 개념 하나 — `PLATFORM_HOME_ORGANIZATION_ID`

- 지금 코드: `BEDS24_DEFAULT_ORGANIZATION_ID` 를 6개 파일이 읽는다(`src/app/api/beds24/webhook/route.ts` · `src/lib/beds24/webhook-organization.ts` ·
  `src/lib/guest-messages/{webhook-ingest,reconcile,backfill,org-resolve}.ts`). 0-A 초안은 새 env `PLATFORM_HOME_ORGANIZATION_ID`, 0-C 초안은 「기본 조직 개념을 없앤다」.
- **정한 답:** 「우리 조직」은 **이전 기간에만 쓰는 예비값 하나**다.
  - 읽는 곳은 `src/lib/platform-home.ts` 의 `getPlatformHomeOrganizationId()` 하나. 값은 `PLATFORM_HOME_ORGANIZATION_ID`(0-C-2a 에서 `BEDS24_DEFAULT_ORGANIZATION_ID` 대체를 뺌). 2026-12-03 env 하나로 합침 — 비었을 때만 옛 이름 `AUTOMATION_ENV_CHANNELS_ORG_ID`, 두 값이 다르면 null(닫힘).
  - 0-A: 조직 비밀 · 설정의 env 예비값은 이 조직에만 적용.
  - 0-C: Beds24 쪽은 이 함수를 쓰지 않는다. 옛 웹훅 주소는 우리 회사 연결(`organization_integrations` 의 Beds24 줄 — 옛 초안의 `integration_connections.is_legacy_default`, 표시 방법은 0-C-1 에서 정함)로 간다. `db` 모드가 14일 문제 없으면 Beds24 코드에서 이 함수 호출이 0 이 된다.
  - 마지막 정리(별도 허락): Slack 비밀을 Vault 로 옮긴 뒤 두 env 모두 지운다. **목표는 「우리 조직」 env 0개.**
- **이유:** 이름이 둘이면 둘 중 하나만 바꾸는 사고가 난다. 예비값은 한 곳에서 읽고, 쓰는 곳이 줄어드는 것을 테스트(`platform-home-callers.test.ts`, 허용 목록이 늘면 실패)로 본다.

### 2-3. 객실 마스터 다시 받기 — 0-A 는 「조직 필수」, 0-C 는 「연결이 조직을 준다」

- 0-A ① 은 `properties-room-master-sync.ts` 가 조직을 안 받으면 **활성 조직 전부**에 쓰는 문제(부록 17a 「0-A ①」 원인 d)를 `organizationId` 필수로 막는다.
  0-C 는 동기화를 연결 단위로 바꾼다.
- **정한 답:** 0-A 는 시그니처를 `syncRoomMaster({ organizationId })` 로(필수), 0-C 에서 `syncRoomMaster(ctx: ConnectionContext)` 로 바꾼다.
  `ConnectionContext` 는 `organizationId` 를 가지므로 0-A 의 테스트(`beds24-room-master-target.test.ts`)는 이름만 바꿔 그대로 통과해야 한다.
  0-C 에서는 「그 연결의 `properties.connection_id` 인 숙소만」 조건이 하나 더 붙는다.
- **이유:** 0-A 를 0-C 까지 미루면 그 사이 두 번째 조직이 생기는 순간 데이터가 섞인다. 0-A 의 변경은 0-C 의 부분 집합이라 버릴 일이 없다.

### 2-4. 시간대 · 통화가 사는 곳 — 조직에, 위치별 시간대는 `buildings` 에

- 0-E 초안은 `organizations` 에 4칸 + `properties` 에 비워 두면 물려받는 `timezone` · `currency_code` · `country_code`. 0-D 초안의 `buildings` 에는 시간대가 없다.
- **정한 답:**
  - `organizations`: `timezone` · `currency_code` · `country_code` · `default_locale` (0-E). **2026-12-07:** DB 기본값 없음 · 값은 나라 프리셋(`src/config/country-presets.ts`, 「출시됨」 스위치)에서 복사 · 시간대 · 통화 · 나라는 플랫폼 운영자만 바꿈(부록 17a 「0-E」).
  - **통화는 조직에만.** 숙소 · 건물별 통화는 두지 않는다(한 회사 장부는 한 통화. 필요해지면 8단계 청구 설계 때 다시).
  - **위치별 시간대 · 나라는 `buildings` 에**(비우면 조직 값). `properties` 에는 넣지 않는다. 칸은 0-D 의 `buildings` 생성 마이그레이션에 같이 넣는다.
  - 읽기: `getOrgLocale(orgId)`(0-E) · `getBuildingLocale(catalog, buildingId)`(0-D, 없으면 조직 값).
- **이유:** `properties` 는 Beds24 숙소를 비추는 표라 D2(도메인에 공급자 모양 금지)에 맞지 않고, 한 건물이 숙소 여럿일 수 있어 시간대가 어긋날 수 있다.
  손님 · 직원이 보는 「위치」는 건물이다. 0-E 마이그레이션도 `properties` 칸이 빠져 더 작아진다.

### 2-5. 조직 바꾸기 ↔ 요청 사이 캐시

- 0-B 는 바꾸기 = 전체 새로 불러오기 + SW 화면 캐시 삭제. 0-D 는 건물 카탈로그에 처음으로 요청 사이 캐시(`unstable_cache`)를 쓴다 — 지금 `src` 에 `unstable_cache` · `"use cache"` 사용은 **0곳**(확인함). (2026-12-17 추가: 「국가별 예약」의 예약 줄 보관 `src/lib/ops-countries-cache.ts` 도 쓴다 — 열쇠에 회사 id · 길어야 5분 · 예약이 바뀌면 버림.)
- **정한 답 (요청 사이 캐시 규칙, 0-F 가드에 포함):**
  1. 캐시 함수는 `organizationId` 를 **필수 인자**로 받고 캐시 키 첫 칸에 넣는다(`['buildings', orgId]`). 태그도 `buildings:<orgId>`.
  2. `organizationId` 는 확인된 세션(`getCurrentAppSession`) 또는 연결(`ConnectionContext`)에서만 넘긴다 — 캐시 함수가 스스로 세션을 읽지 않는다(캐시 안에서는 쿠키를 못 읽는다).
  3. 캐시 안 서비스 클라이언트 쿼리는 `orgScoped()`(§3-3)로만.
  4. 조직을 바꿔도 캐시를 지울 필요가 없다 — 키가 조직별이라 새 조직 키로 읽힌다. 지우는 것은 **건물을 고쳤을 때**의 `revalidateTag` 뿐.
- **이유:** 캐시 키에 조직이 없으면 바꾸기 직후 이전 조직 건물이 보이는 것이 아니라, **다른 회사 사용자에게** 보인다. 키 규칙을 가드로 묶는다.

### 2-6. 이름 맞추기 — 스위치 · 설정 칸

| 초안 이름 | 정한 이름 | 비고 |
| --- | --- | --- |
| `ORG_SWITCH_ENABLED`(코드 상수) | env `ORG_SELECTION_MODE` = `oldest` \| `last_used` | 기본 `oldest`(지금과 같음). 되돌리기가 배포 없이 됨 |
| `INTEGRATION_CONNECTIONS_MODE` = `env` \| `shadow` \| `db` | 그대로 | |
| 0-D 의 `organizations.settings->>'building_name_rules'` | `organization_settings.building_name_rules` (`'haru'` \| `'generic'`, 기본 `generic`) | **`organizations` 에는 `settings` 칸이 없다**(첫 마이그레이션 확인: id · name · slug · status · 시각뿐). 0-A 표에 칸을 넣고 Haru 줄만 `haru` |
| 0-D 초안 「처음 Beds24 연결(0-B) 때」 | 0-C | 부록 17c 오타 |
| `integration:platform:beds24_partner_token` | `platform:beds24_partner_token` | §2-1 이름 규칙 |

- 규칙: 이전 기간 스위치는 **env, 이름 끝 `_MODE`, 값은 글자 목록**. 모두 `src/lib/rollout-modes.ts` 한 곳에서 읽고(잘못된 값 = 가장 안전한 옛 값), 자동화 관제실에 지금 값을 보여 준다.
- 0-D 는 스위치를 두지 않는다 — 단계별 커밋 + 「출력이 같다」 스냅샷으로 넘어간다(부록 17c §6).

### 2-7. 회사별 기능 스위치 — `organization_features` (D11 · 0-H, 2026-12-07 · `202612070006`)

`entitlements` 의 첫 조각. 회사 × 기능 키 × 켜짐 한 줄. 이전 기간 env 스위치(`_MODE`, §2-6)와 다르다 — 이것은 **회사마다 다른 상품 범위**다.

| 키 | 덮는 것 | 서버 문 |
| --- | --- | --- |
| `recruit` | `/admin/recruit` · 지원서 받기 API · `/api/recruit/sync` cron · 개발 백필 | 페이지 → `/admin`, `src/app/admin/recruit/actions.ts` 세 문(`require*Session`) → null(거절), `resolveRecruitTargetResult()` — 꺼짐 확인 = `feature_off` 거부, 읽기 오류 = `feature_check_failed`(받기 API 503 · sync 503 으로 이번 실행만 건너뜀) |
| `tasks` | 할 일 · 프로젝트 · PC 할 일 콘솔(`/admin/tasks`, `/admin/recurring-work` 는 그리로 이동) · 할 일 알림 cron · 대시보드 「할 일」 카드 · 손님 메시지 「할 일 만들기」 | 페이지 → `/mobile` · `/admin`, 모바일 · 관리자 할 일 액션 거절, `runTaskReminders` 건너뜀 |
| `work_report` | 업무일지 만들기 · Slack 보내기 · 예약 보내기(`/api/tasks/report-tick`). **`tasks` 위에 얹힘(requires)** | `src/actions/task-report.ts` · `task-report-schedule.ts` `forbidden`, report-tick 은 **꺼짐이 확인된** 회사 예약만 `failed` · `forbidden` 으로 닫음(읽기 오류면 가져간 예약을 `scheduled` 로 되돌리고 503) |
| `suggestions` | 제안함(`/mobile/suggestions/*`) · 계정 화면 도움말 링크 | 페이지 → `/mobile`, 제안 액션 거절 |

- **행이 없으면 등록부 기본값(`src/config/features.ts` — 네 키 모두 꺼짐).** 새 회사는 처음부터 안 보인다. 마이그레이션 적용 시점에 있던 회사는 네 키 모두 켠 행을 받았다(지금 동작 그대로). 회사 이름 · id 는 코드에 없다.
- 판정 한 곳: `getCurrentAppSession()` 이 요청마다 한 번 `getOrganizationFeatures(orgId)`(`src/lib/features.ts`, React `cache`, 서비스 키)를 읽어 `session.enabledFeatures` 에 싣는다. 서버 문 · 클라이언트 메뉴가 모두 `sessionHasFeature(session, key)` 하나를 쓴다. 공용 액션(`src/actions`)은 `redirect()` 없이 `forbidden` 을 돌려준다.
- 메뉴: `NavigationItem.feature` → `canSeeFeatureNavItem` — 모바일 사이드 메뉴 · 하단 탭 · 탭 편집(`canSeeMobileNavItem`)과 관리자 사이드바가 같이 거른다.
- 알림: 꺼진 기능의 옛 알림(`source_type` task · project · staff_suggestion)은 목록 · 안 읽은 수에서 뺀다(`hiddenNotificationSourceTypes` → `NotificationScope.excludeSourceTypes`). 행은 그대로.
- cron · 받기 API: `filterOrganizationsWithFeature(db, key, orgIds)` · `tryReadOrganizationFeatures(db, orgId)` — **세 가지 결과**(켜짐 / 꺼짐 / 읽기 오류). 읽기 한 번(`in`), 오류면 한 번 더. **「꺼짐」이 확인될 때만** 행을 닫거나 거부한다. 읽기 오류면 이번 실행을 건너뛴다 — report-tick 은 가져간 예약을 `scheduled` 로 되돌리고 503, 할 일 알림은 이번 실행 건너뜀, 채용 받기 · sync 는 503(`feature_check_failed`, 「연결 안 됨」과 구분). 잠깐의 오류가 영구 상태(`failed` 등)로 남지 않는다.
- 읽기 실패 규칙(2026-12-07 리뷰): **이 스위치는 보안 경계가 아니라 이용 권한(entitlement)이다.** 표 없음(42P01 · PGRST205 — 앱이 마이그레이션보다 먼저 배포)은 「지금 동작 그대로」(모두 켬). 그 밖의 오류 · 예외는 **한 번 더 읽고**, 그래도 실패하면 회사가 있는 세션은 **네 기능 모두 켬**(`FEATURES_ON_READ_ERROR`) + `[features]` 로그(회사 id · 오류 코드만, 비밀 없음). 이유: 잠깐의 오류로 돈 내는 기능이 사라지거나 사용자가 쓰던 입력을 잃으면 안 된다. 새 회사에 잠깐 더 보이는 것은 받아들인다.
- 끄면 메뉴 · 화면 · 액션 · cron 만 닫는다. **데이터는 지우지 않는다** — 다시 켜면 그대로 보인다.
- 기능 사이 의존: 손님 메시지 「업무 만들기」는 할 일이 꺼지면 「할 일」 종류만 빠진다(`creatableKinds(caps, { tasksEnabled })`). 할 일 입력 칸의 건물 · 방 · 예약 고르기(`src/actions/task-context.ts`)는 읽기 전용 조회라 막지 않는다(할 일 화면 자체가 닫힘). 앱 바로가기 「새 할 일」(`src/lib/native-app.ts`)은 페이지 문이 `/mobile` 로 돌린다.
- 켜고 끄는 화면은 아직 없다 — 지금은 플랫폼 운영자가 SQL(`docs/engineering/07-environment-setup.md`), 나중 0-G 운영자 콘솔.
- 표 권한: 앱은 서비스 키로만 읽으므로 anon · authenticated GRANT 는 없다(select 정책은 이중 잠금으로 남김 — 05 문서).
- **한계(후속 0-G):** 문은 앱 · 서버 액션 단이다. 업무 표(할 일 · 제안 등)의 RLS 는 스위치를 모른다 — 꺼진 회사의 구성원이 자기 JWT 로 supabase-js 를 직접 부르면 **자기 회사** 행은 지금처럼 읽고 쓸 수 있다(다른 회사로 새지는 않는다). 이용 권한을 아는 RLS 는 0-G 후속.
- **한계:** 스위치를 바꾼 직후 이미 열린 화면의 메뉴는 새로고침 전까지 남는다(세션 목록을 클라이언트가 들고 있음). 서버 액션 · 페이지 문은 다음 요청부터 바로 막는다.
- 되돌리기: 표를 지우면 운영자가 바꿔 둔 켜고 끄기가 모두 사라지고, 앱은 표 없음으로 읽어 **새 회사까지 모든 회사가 네 기능 모두 켬**이 된다(마이그레이션 머리 주석).

---

## 3. 0-F 조직 분리 점검 (새 묶음)

> **상태 (2026-12-07): 1 · 2단계 구현(커밋 6ad79b82) · 3단계 「고침」 고치기 끝(커밋 99cde9e2) · 4단계 ESLint 오류 켬(작업 트리 `pms-0b` 브랜치 `pms-0f4` · 커밋 `84856f6b`).** 남은 조건 없음 187줄 = 연결 단위 68 · 부모로 확인 79 · 플랫폼 26 · 사람 단위 14, 고침 0(체인 1,575 · 조건 있음 1,388). 천장 310 → 170 → 169(clearDeferredRefresh 고침) → 190(4단계 리뷰: 조건부 `.eq` 를 약한 조건으로 — 아래) → 188(합류 막이 해제로 `isBlockedCrossOrgJoin` 2줄 삭제) → **187**(옛 주소 가격 웹훅 방 찾기를 기본 회사로 고정 — 12-07 감사). 다음은 두 회사 시험.
> - 4단계: ESLint 규칙이 가드 테스트와 **같은 검사기(`analyzeSource`) · 같은 허용 목록(`allowlist.ts`)** 을 jiti 로 읽어 오류로 — `npm run lint` 이 규칙 0건. 옛 얕은 규칙의 경고 104건 = 허용 목록 줄 85 + 검사기는 조건을 찾는데 얕은 규칙만 못 본 19(`.map` 콜백 · `rows.push` 리터럴 · `let q` 에 이어 붙인 `.eq` · 같은 파일 `guard()` 도우미) — 진짜 빈틈 0. 허용 목록이 **끝까지 원본**(면제 주석으로 옮기지 않음, §3-6).
> - 4단계 리뷰: `if (orgId) q = q.eq("organization_id", orgId)` · `orgId ? q.eq(…) : q` · `orgId && (q = q.eq(…))` 처럼 **조건부로만** 붙는 조직 조건은 `.in` 과 같은 약한 조건(값이 없으면 조직 전부). 삼항의 다른 쪽이 그 쿼리를 안 쓰면(`ok ? await q.eq(org) : { data: [] }`) 조건 있음. 새로 드러난 21줄 = 크론 · 연결 · 플랫폼 세션 길(Beds24 연결 단위 15 · 크론 알림 4 · 리뷰 번역 월 한도 1 · 플랫폼 세션 소속 목록 1) — 새 버그 아님, 허용 목록에 판정 · 이유. 규칙은 파일 경로를 실제 경로(`realpathSync.native`)로 맞춘다(`~/foldy` ↔ `~/Foldy` 대소문자 · 심볼릭 링크로 규칙이 조용히 꺼지지 않게). 규칙 테스트는 `createOrgScopeRule({ allowlist, exemptions })` 에 고정 목록을 넣는다(「고침」 줄 비허용 경우 포함).
> - 4단계 upsert 충돌 키(마이그레이션 `202612070201_org_conflict_keys.sql` · 로컬만 적용 · **운영 적용 대기 — 마이그레이션 → 앱 순서**): 서비스 롤 `on conflict do update` 가 키가 같은 다른 회사 행을 덮어 organization_id 까지 바꾸는 것을 막음. ① Beds24 건물 번호 키 두 표(`beds24_deferred_refreshes` · `beds24_property_rates_state`)는 `(organization_id, external_property_id)` 유니크 색인 + onConflict 바꿈(기본 키는 남김 — 다른 회사 같은 번호는 23505 로 실패) · `clearDeferredRefresh` 에 회사 조건(천장 170 → 169). ② 부모 uuid 키 여덟 표(`room_daily_rates` · `review_translations` · 공지 읽음 2 · 반복 할 일 2 · AI 답장 2)는 복합 외래키 `(부모 id, organization_id) → 부모 (id, organization_id)`(not valid → validate) — 남의 부모 id 로 upsert 하면 23503. 키 · 코드 그대로. ③ 이미 DB 증명: `beds24_integration_sync_state`(예약 백필 커서) · `auto_message_runs` · `job_application_deletions` · `ignoreDuplicates`. 정적 가드 `upsert-conflict-keys.ts` + `org-upsert-conflict-keys.test.ts`(예외는 표 × 키 고정 목록, DB 증명만). 가드는 값의 organization_id 는 보지 않는다(값은 대개 다른 함수가 만든 배열 — 빼먹으면 not null 23502 · set 에 없으면 회사 그대로라 빼앗기 없음). **Beds24 건물을 다른 회사로 옮길 때**는 상태 2표의 옛 회사 줄을 지워야 한다(기본 키가 건물 번호라 남으면 새 회사 upsert 가 매번 23505 — 정리 SQL 은 마이그레이션 머리말 「건물 회사 옮기기」).
> - 4단계 실시간: `postgres_changes` 조직 소유 표 구독은 모두 회사로 — 서버 필터 `organization_id=eq.<세션 회사>` · 회사 private 토픽(손님 메시지 · Beds24) · 알림만 예외: 서버 필터는 받는 사람 그대로(RLS 가 「받는 사람 = 나 또는 플랫폼 관리자」라 회사 필터로 바꾸면 플랫폼 관리자가 그 회사 알림 신호를 다 받음, realtime 필터는 칸 하나) + `LiveSource.organizationId` 로 브라우저가 다른 회사 신호를 버림(`liveChangeInOrganization`). 조직 칸 없는 `task_participants` · `task_updates` 는 나 · 그 할 일로. 가드 `live-sources.test.ts`.
> - 3단계 동작 변화(세션 조직만): 초대 코드 만들기 · 켜기/끄기 · 삭제는 세션 조직에만(`createInviteCodeAs` 등, 폼 조직 선택은 플랫폼 세션만) · 공지 읽음 · 팝업 닫기 조회는 호출부가 세션 조직을 넘김(`getAnnouncementReadAt` 등 필수 인자) · 버그 신고 상태 알림은 확인된 조직을 넘겨 id 로만 다시 찾지 않음 · 그 밖 영역별 수정은 17d 와 각 기능 문서.
> - 표 목록: `scripts/dev/org-owned-tables.ts` → `src/lib/org-scope/owned-tables.generated.ts`(조직 소유 136 · 자식 7, 도출 `derive-owned-tables.ts` — `checkin` 스키마는 `organization_id` 가 있어도 손 목록 `MANUAL_OWNED_TABLES`(`deletions` · `stay_tokens`, `claim_attempts` 는 칸이 없어 제외) · 리넨 자식 부모는 `CHILD_PARENT_OVERRIDES`)
> - 검사기: `src/lib/org-scope/analyze-org-scope.ts`(TS 컴파일러 API) → 목록 문서 [`17-appendix/17d-org-scope-inventory.md`](./17-appendix/17d-org-scope-inventory.md)(`scripts/dev/org-scope-inventory.ts` 로 생성)
> - 장치: `organization-id.ts`(`OrganizationId` · `sessionOrganizationId` · `trustOrganizationId`) · `org-scoped.ts`(`orgScoped`) · `for-each-organization.ts` · `allowlist.ts`(천장 170 — 처음 310 · 면제 주석 고정 목록 `ORG_SCOPE_EXEMPTIONS` 천장 0 · `.from(변수)` 수 고정 `ORG_SCOPE_DYNAMIC_FROM` 16) · 가드 `src/lib/__tests__/org-scoped-queries.test.ts` · ESLint `eslint-rules/org-scope.mjs`(오류 · 규칙 테스트 `src/lib/__tests__/org-scope-eslint-rule.test.ts`)

### 3-1. 문제

- RLS 도우미 `capability_organization_ids(key)` · `has_active_membership(org)` · `has_org_role(org, …)` 는 **사용자가 속한 조직 전부**를 연다.
  그래서 쿼리에 `organization_id = <선택한 조직>` 이 빠지면, 두 회사에 속한 사람에게 **두 회사 데이터가 섞여** 보이고, 쓰기도 다른 회사로 갈 수 있다.
- 더 큰 쪽은 서비스 롤이다. `@/lib/supabase/service` 를 가져오는 파일이 **202개**, 사용자 클라이언트(`server`)는 64개다. 서비스 롤에는 RLS 가 없으므로 조직 조건이 **유일한 방어선**이다.
- 규모: `src` 안 `.from("…")` 호출 1,636곳 · 231개 파일.
- 지금 문제가 안 드러나는 이유: 운영에서 두 조직에 속한 사람이 없다. 0-B 로 「바꾸기」가 생기고, 우리 직원이 시험 조직에 들어가는 순간 드러난다.

### 3-2. 목록 만들기 (구현 첫 PR, 읽기만)

1. **조직 소유 표 목록**을 `src/types/database.ts` 에서 뽑는다(`organization_id` 칸이 있는 표). 스크립트 `scripts/dev/org-owned-tables.ts` → `src/lib/org-scope/owned-tables.generated.ts`(커밋).
   `organization_id` 없이 부모를 따라가는 표(예: `stay_rooms` → `stays`)는 「부모 표」를 함께 적는다.
2. **호출 위치 목록**: `.from("<조직 소유 표>")` 체인마다 같은 체인에 **한 조직으로 좁히는** 조건(`.eq/.match/.filter(…, "eq", …)("organization_id")` · `organization_id` 키가 확실한 insert/upsert 리터럴 · `orgScoped()`)이 있는지 정적 검사. `.in/.or/.filter(≠eq)` · 키 뒤 펼침 · 리터럴 아닌 값은 「약한 조건」으로 조건 없음에 센다(TypeScript 컴파일러 API, 정규식 아님).
   결과를 [`17-appendix/17d-org-scope-inventory.md`](./17-appendix/17d-org-scope-inventory.md)(자동 생성 — 손으로 고치지 않음)에 「파일:줄 · 표 · 클라이언트 종류(service/user/unknown) · 판정」으로.
   2026-12-07 첫 결과: 체인 1,572 · 조건 있음 1,290 · 조건 없음 282 → 같은 날 독립 리뷰 뒤 엄격하게: 조건 있음 1,262 · **조건 없음 310**(약한 조건 51 포함 · 같은 파일 도우미 안 `.eq` 는 따라감). 검사기가 못 보는 것(조건 값의 출처 · 다른 파일 도우미 · 읽은 뒤 코드 비교 · `.from(변수)` 16곳)은 17d §1 끝 · §9.
3. 판정 네 가지: **고침**(조건 추가) · **연결 단위**(0-C 에서 연결 → 조직) · **사람 단위**(예: 알림 설정, 조직과 무관) · **플랫폼**(조직 전체를 일부러 도는 크론 — 이유 주석 필수).
   구현에서 둘을 더 씀: **고침(확인 필요)**(클라이언트 · 조건 위치를 검사기가 확정 못 함, `.in` 등 약한 조건 — 3단계에서 손으로) · **부모로 확인**(organization_id 없는 자식 표, 또는 입력 id 로 읽은 부모 행이 세션 조직인지 앞에서 확인 — 면제 주석이면 이유 8자 이상 필수). 판정 원본은 `src/lib/org-scope/allowlist.ts`(파일 · 표 · 둘러싼 함수별 수).
   출발점 목록은 부록 17a 「0-B 보안 — 서버 쪽 점검」 표.

### 3-3. 막는 장치 세 겹

1. **조직 범위 쿼리 도우미** `src/lib/org-scope/org-scoped.ts`
   ```ts
   export function orgScoped(client: SupabaseClient<Database>, organizationId: OrganizationId) {
     return {
       from<T extends OrgOwnedTable>(table: T) { /* select → .eq('organization_id', id) 자동,
         insert/upsert → 각 줄 organization_id 를 id 로 강제(다르면 throw), update/delete → .eq 자동 */ },
         // upsert 는 onConflict 에 organization_id 필수(없으면 throw — 다른 조직의 같은 id 행을 덮어 옮기는 길)
         // update 값의 organization_id 는 범위 조직과 같아야 함(다르면 throw — 행을 다른 조직으로 옮기지 못하게)
     };
   }
   ```
   - `OrganizationId` 는 브랜드 타입 — `getCurrentAppSession()` · `ConnectionContext` · 플랫폼 크론의 `forEachOrganization()` 에서만 만들어진다. 아무 문자열이나 못 넣는다.
     구현: 세션은 `sessionOrganizationId(session)`(실제 `AppSession` 타입만 받음 · 플랫폼 전용 세션은 null), `as OrganizationId` 캐스트는 `src/lib/org-scope/` 밖에서 가드 테스트가 막음, 크론은 `forEachOrganization()`, 연결(0-C `withBeds24Credential` — `ConnectionContext` 이름은 아직 없음)은 옮길 때 `trustOrganizationId`. `AppSession` 모양은 그대로.
   - 부모를 따라가는 표는 도우미가 부모 조인 조건을 붙이거나, 허용 목록에서 「부모로 확인」 표시.
2. **ESLint 규칙** (`eslint.config.mjs` → 작은 로컬 규칙 `foldy/org-scoped-service-query`, `eslint-rules/org-scope.mjs`): 조직 소유 표 `.from()` 체인에 조직 조건이 없고 허용 목록에도 없으면 **오류**(4단계, 2026-12-07 — 처음엔 경고).
   판정을 두 벌로 두지 않는다: 규칙이 가드 테스트와 같은 검사기 `analyzeSource`(`analyze-org-scope.ts`)와 같은 허용 목록(`allowlist.ts` — 파일 · 표 · 둘러싼 함수별 수 · 「고침」 판정 줄은 허용 아님) · 면제 고정 목록(`ORG_SCOPE_EXEMPTIONS`)을 jiti 로 읽는다(.mjs 에서 .ts 를 바로 못 가져와서 · `jiti` 개발 의존성). 그래서 「가드 테스트가 실패할 줄」이 편집기에서 바로 그 줄에 오류로 보인다 — 허용 목록 밖 새 줄은 `unscoped`, 목록 수보다 많으면 그 함수의 줄 모두 `overCount`, 모르는 판정 · 짧은 이유의 면제 주석은 `badExemption`, 고정 목록 밖 면제 주석은 `unpinnedExemption`. 대상은 가드와 같다(`src` · 테스트와 `src/lib/org-scope/` 제외, 클라이언트 종류 구분 없음 — 규칙 이름은 그대로).
   처음(1단계) 규칙은 수신자 · 체인만 보는 얕은 검사라 검사기와 어긋났다(2026-12-07 경고 104건 중 19건이 `.map` 콜백 · `rows.push` · `let q` 이어 붙이기 · 같은 파일 `guard()` 도우미를 못 따라간 것). 그 따라가기를 규칙에 다시 짜는 대신 검사기를 그대로 부른다. 허용 목록을 고치면 편집기 ESLint 서버를 다시 띄운다(설정을 읽을 때 한 번 불러옴). 규칙 테스트 `src/lib/__tests__/org-scope-eslint-rule.test.ts`(허용 목록 읽기 · 수 넘김 · 면제 주석 · 오류 심각도).
3. **가드 테스트** `src/lib/__tests__/org-scoped-queries.test.ts`(부록 17a 의 것을 정식으로): 위 정적 검사를 테스트로 돌림. 허용 목록은 줄 수가 **줄어들기만** 한다(늘면 실패).
   - 요청 사이 캐시 규칙(§2-5)도 여기서 검사: `unstable_cache` 의 키 배열에 조직 id 인자가 없으면 실패.
   - 구현: 허용 목록과 **파일 · 표 · 함수별 수까지 같아야** 통과 — 새 「조건 없음」은 실패, 고친 뒤 목록에 남은 줄(낡은 줄)도 실패, 합 = 천장(`ORG_SCOPE_ALLOWLIST_CEILING`, 내리기만). 면제 주석의 판정 값 · 면제 주석 수(고정 목록 `ORG_SCOPE_EXEMPTIONS` 와 같아야, 천장 `ORG_SCOPE_EXEMPTION_CEILING` 내리기만 — 주석으로 천장 우회 불가) · `.from(변수)` 파일별 수(`ORG_SCOPE_DYNAMIC_FROM`) · `src/lib/org-scope/` 밖 `as OrganizationId` 캐스트 0 · 생성 파일 최신 여부 · `trustOrganizationId` 를 가져오는 파일(신뢰 경로만)도 검사. `"use cache"` 함수는 `organizationId` 인자가 있어야 함(지금 쓰는 곳 0).
   - `orgScoped()` 타입 타협: 돌려주는 타입은 supabase-js 그 표의 쿼리 빌더 타입을 직접 적은 `OrgScopedQuery<T>`(열 · 행 타입 검사 유지 — `client.from()` 추론에 맡기면 조직 표 합집합을 펼쳐 `tsc` 가 메모리를 다 씀), 안에서 `.eq` 를 덧붙이려 한 번 넓힘. 대상은 `public` 스키마 조직 소유 표 — `checkin` 스키마 · 자식 표는 쓸 때 따로.

### 3-4. RLS 를 더 조일까 — 세 가지 안

| 안 | 내용 | 좋은 점 | 나쁜 점 |
| --- | --- | --- | --- |
| **A. 소속 RLS 유지 + 앱 필터 필수** | 지금 정책 그대로. 모든 쿼리를 `orgScoped()` 로, ESLint · 가드 · 두 조직 시험으로 막음 | 정책 수백 개를 다시 쓰지 않음. Haru 동작 변화 0. **서비스 롤 202개 파일까지 같은 장치로 막음** | DB 가 마지막 방어선이 아님 — 도우미를 건너뛴 코드는 테스트에만 의존 |
| **B. 선택 조직 RLS (프로필 기준)** | 도우미 `current_org_id()` = `profiles.last_used_organization_id`. 정책을 `organization_id = (select current_org_id())` 로 | DB 가 강제 | 정책 전부 다시 쓰기(대형 · 위험). 같은 사람이 PC · 폰에서 동시에 바꾸면 요청 도중 조직이 바뀜. 서비스 롤은 여전히 무방비. 플랫폼 관리자 · 여러 조직 보고서가 막힘 |
| **C. 요청 머리말 기준 (점진)** | 서버가 사용자 클라이언트를 만들 때 머리말 `x-foldy-org` 를 붙이고, 새 도우미 `selected_organization_ids()` 가 `current_setting('request.headers', true)` 에서 읽어 **소속이면 그 조직 하나, 머리말이 없으면 지금처럼 소속 전부**를 돌려줌. 위험 큰 표부터 정책에서 도우미를 이 함수로 교체 | 요청마다 조직이 고정(동시 바꾸기 문제 없음). 머리말 없는 옛 코드는 지금과 같아 하나씩 옮길 수 있음 | 실시간(Realtime) 구독 · 저장소 요청은 머리말이 다르게 감 → 그 경로는 A 에 의존. 머리말이 빠지면 조용히 「전부」로 열림(나중에 닫힌 쪽으로 뒤집어야 함) |

**추천: A 를 지금 필수로, C 를 0단계 끝에 위험 큰 표부터 덧대기. B 는 하지 않는다.**
- 이유: 쓰기 · 읽기의 대부분이 서비스 롤이라 어떤 RLS 안도 그 길을 못 막는다 — 앱 쪽 장치(A)는 어차피 필요하다.
  C 는 머리말 없는 코드를 깨지 않아 Haru 변화 0 으로 하나씩 들일 수 있고, 프로필 기준(B)의 「요청 도중 조직이 바뀌는」 문제가 없다.
- C 1차 대상(개인 정보 · 돈): `reservations` · `guests` · `stays` · `guest_message_*` · 급여 · 근태 표. 2차는 0-F 목록 끝난 뒤.
- C 를 「머리말 없으면 거부」로 뒤집는 것은 5단계(제품 운영) 때 따로 결정.
- **C 1차 구현됨(2026-12-08, 브랜치 `pms-0f4` · 커밋 `1186f8ba` · `202612080201` · `202612080202` 로컬만 — 운영 적용은 따로 허락, 앱 배포와 순서 무관(머리말 없으면 지금과 같음)).**
  기존 정책을 바꾸지 않고 1차 표 15개에 **RESTRICTIVE** 정책 `"org selected: <표>"`(for all · to authenticated · using = with check =
  `organization_id = any((select selected_organization_ids())) or ((select is_platform_admin()) and not (select selected_organization_header_present()))`)을 덧댐 — 넓히지 못하고 좁히기만.
  - **플랫폼 관리자도 머리말이 있으면 좁힌다**(2026-12-08 독립 검사 반영): 개발자 계정은 고객 회사 멤버이기도 해서 앱 버그가 가장 크게 섞이는 경우다.
    머리말이 있으면 소속 회사 · (플랫폼 관리자면) 있는 회사 하나만, 없는 uuid · 형식 오류 · 깨진 JSON 은 0줄. 머리말 없는 플랫폼 세션(`/platform`, `sessionOrganizationId` = null)은 지금처럼 전부.
    머리말 판정은 `selected_organization_header_raw()` 한 곳 — `selected_organization_ids()` 와 `selected_organization_header_present()` 가 같은 규칙.
  - 15표를 다른 표에 이어 붙여(embed) 읽는 곳은 `reservation-internal-notes.ts:37`(`reservations!inner`) 하나 — 메모와 예약이 같은 회사(저장 때 예약 회사 확인 · 바깥 `eq(organization_id)`)라 선택 회사에서 줄이 빠지지 않는다(로컬 확인).
  - 넣은 표: `reservations` · `reservation_internal_notes` · `guest_conversations` · `guest_messages` · `guest_message_outbox` · `customer_complaints` · `lost_items` · `staff_id_documents`(지금 사용자 권한 없음 — 다시 열릴 때 대비) · `job_applications` · 근태 6표(`attendance_sessions` · `_breaks` · `_correction_requests` · `_month_snapshots` · `_pay_allowances` · `hourly_rate_history`).
  - 뺀 표: 급여 · 계좌 8표 · `checkin` 스키마 — 사용자 역할 권한이 아예 없다(202612020101 회수, 서버 키만) → RLS 가 닿지 않음. 가드가 권한이 다시 생기면 실패. `guests` · `stays` 표는 없다.
  - 앱: 서버 사용자 클라이언트 `getSessionSupabaseClient(session)`(머리말 `x-foldy-org` = 세션 회사)으로 1차 표를 읽는 23개 파일을 옮김. 1차 표를 안 읽는 도우미 3곳은 표시 주석과 함께 머리말 없이.
  - **효과가 없는 길**: 브라우저 Supabase 클라이언트 · 실시간(Realtime) 구독 · 저장소(Storage) 요청 · 플랫폼 세션은 머리말을 싣지 않아 지금처럼 소속 전부 — A(앱 장치 · 실시간 회사 필터)에 의존. 서비스 롤도 무관. 가드 `selected-org-rls.test.ts`.
  - **다음 차례 표(2차 후보)** — 로컬 DB 에서 RLS 켜짐 · `organization_id` 있음 · authenticated 읽기 권한(표 또는 칸) 있는 표 66개 중(2026-12-08 뽑음):
    - 먼저(개인 정보 · 돈): `annual_leave_requests` · `annual_leave_baselines` · `transport_reimbursement_reports` · `transport_reimbursement_items` · `transport_reimbursement_item_images` · `complaint_comments` · `guest_message_links` · `guest_message_saved_replies` · `guest_message_channel_state` · `guest_message_backfill_state` · `attendance_session_audits` · `attendance_trusted_devices` · `attendance_attempt_logs` · `attendance_export_logs` · `employment_type_history` · `room_daily_rates` · `price_change_logs` · `external_reviews` · `review_translations` · `audit_logs` · `notifications` · `bug_reports`
    - 나머지: `announcement_*`(4) · `attendance_open_session_reminders` · `attendance_qr_tokens` · `attendance_sites` · `auto_message_rules` · `auto_message_runs` · `beds24_*`(4) · `board_comments` · `board_posts` · `building_listing_links` · `buildings` · `cleaning_sessions` · `linen_items` · `linen_return_records` · `maintenance_reports` · `membership_permission_overrides` · `memberships` · `order_requests` · `organization_integrations` · `organization_slack_targets` · `projects` · `properties` · `property_operation_infos` · `room_block_snapshots` · `room_blocks` · `room_link_buildings` · `room_link_rooms` · `room_listing_links` · `rooms` · `staff_suggestion_*`(4) · `task_occurrence_order` · `task_occurrence_state` · `task_report_schedules` · `tasks` · `teams`
    - **2차 첫 묶음 — 할 일 · 제안함 10표(2026-12-24, `202702020101_selected_org_tasks_suggestions`, `06aa8db4` · 운영 적용 · 배포 끝 2026-12-24).**
      - 회사 칸이 있는 8표(`tasks` · `task_occurrence_order` · `task_occurrence_state` · `task_report_schedules` · `staff_suggestions` · `staff_suggestion_comments` · `_events` · `_references`)는 1차와 같은 정책
        `"org selected: <표>"`(RESTRICTIVE · for all · to authenticated · using = with check = `organization_id = any((select selected_organization_ids()))`). 운영자 예외 갈래는 없다(0-G G2 뒤의 꼴).
      - 회사 칸이 없는 자식 2표(`task_participants` · `task_updates`)는 부모로: `exists (select 1 from tasks t where t.id = <표>.task_id and t.organization_id = any((select selected_organization_ids())))`.
      - 머리말 없는 요청 · 회사 1곳 사용자는 한 줄도 달라지지 않는다. 두 회사 소속자가 A 를 고르면 A 줄만, 소속이 아닌 회사 · 틀린 값은 0줄. 지운 할 일(`deleted_at`)은 RLS 가 가리지 않는 그대로.
      - 되풀이 없음: `tasks` 정책은 자기 칸과 SECURITY DEFINER 도우미(`is_task_participant` · `is_project_participant`)만 본다 — 도우미는 자식 표 RLS 를 다시 타지 않는다.
      - 이 10표에 사용자 역할은 SELECT 권한만 있다(쓰기는 서버 키) — `with check` 는 지금 닿지 않고, 쓰기 권한이 생기면 가드가 실패해 같이 검토한다.
      - 앱: 머리말 없이 읽던 다섯 곳을 옮김 — `tasks.ts` `loadTaskScope`(세션 회사 id 를 직접 실음) · `actions/task-report.ts` · `projects.ts` 2곳 · `suggestions-queries.ts` 2곳 · `api/request-images` 의 행 확인.
        효과가 없는 길은 1차와 같다(브라우저 · 실시간 구독 `live-sources.ts` · 저장소 · 서비스 롤).
      - 가드 `selected-org-rls-tasks.test.ts`: 마이그레이션 모양 · 이 표를 읽는 파일에 머리말 없는 사용자 클라이언트가 없는지 · PGlite 로 A 선택 / B 선택 / 머리말 없음(`FOLDY_PGLITE_DIR`).
      - `projects` · `project_participants` · `project_sections` 는 바로 아래 묶음.
    - **2차 둘째 묶음 — 프로젝트 3표(2026-12-24, `202702050101_selected_org_projects`, 운영 적용 끝 2026-12-24).**
      - `projects` 는 회사 칸으로 1차와 같은 정책 `"org selected: projects"`. 자식 2표(`project_participants` · `project_sections`)는 부모로:
        `exists (select 1 from projects p where p.id = <표>.project_id and p.organization_id = any((select selected_organization_ids())))`.
      - 부모 정책만으로도 자식 줄은 함께 좁혀진다(기존 자식 정책의 `exists` 가 `projects` 의 RLS 를 탄다). 그 정책이 바뀌어도 남도록 자식 표에 따로 두고, 가드가 부모 정책을 뗀 채로 자식 줄을 확인한다.
      - 머리말 없는 요청 · 회사 1곳 사용자는 한 줄도 달라지지 않는다. 사용자 역할은 SELECT 만 있고 실시간 발행에는 이 3표가 없다. 앱 변경 없음 — 적용 순서 무관.
      - 되풀이 없음: `projects` 정책은 자기 칸과 SECURITY DEFINER 도우미만, `tasks` 는 `is_project_participant` 로만 프로젝트를 본다.
      - 읽는 곳: `projects.ts` 2곳 · `tasks.ts` `loadTaskScope` = 머리말 실음, 모바일 할 일 상세 · 프로젝트 액션 · 관리자 할 일 액션 = 서비스 롤.
        `tasks.ts` `getProjectMembership` 만 머리말 없는 사용자 클라이언트다(정책 효과 없음, 지금과 같음). **그대로 둔다(2026-12-24 결정)** — 넘어오는 프로젝트 id 가 이미 세션 회사의 `tasks` 에서 나온 것이라 다른 회사 줄을 읽을 길이 없다. 가드가 이 한 곳을 이름으로 고정해 두어 새로 생기면 실패한다.
      - 가드 `selected-org-rls-projects.test.ts`(`FOLDY_PGLITE_DIR`).
    - 넣을 때마다: 그 표를 사용자 권한으로 읽는 서버 파일을 `getSessionSupabaseClient` 로 옮기고 가드 표 목록 · (c) 검사에 더한다. `memberships` 는 소속 판정 자체에 쓰이니 마지막에 따로 검토.

### 3-5. 서비스 롤 길

- 서비스 클라이언트를 쓰는 함수는 **`organizationId: OrganizationId` 를 필수 인자**로 받는다(기본값 · 생략 금지).
- 조직 전부를 도는 크론은 `forEachOrganization(fn)`(활성 조직만 · 1000곳씩 나눠 끝까지 읽음, 하나 실패가 다른 조직을 멈추지 않음, 조직별 기록) 하나로. **`fn` 은 실패하면 throw** — `{ error }` 를 돌려주면 안전망으로 실패 처리하지만 throw 가 기본. 0-C 이후 Beds24 크론은 조직이 아니라 **연결**을 돈다(`integration_claim_due_jobs`).
- 웹훅 · 공개 주소(체크인 `/p/…`)는 조직을 **주소의 연결 id · 건물 키 → DB 조회**로만 정한다. 몸통의 조직 id 는 무시.
- **모든 회사를 한 번에 도는 읽기는 끝까지 나눠 읽는다(2027-01-02).** PostgREST 는 1,000행에서 오류 없이 자르므로, 회사를 가리지 않는 읽기(크론 · 안전망)는 `readAllPages`(`src/lib/supabase/read-all-pages.ts`)로 읽고 **유일한 정렬 키**(기본 키)까지 건다. 한 번에 읽으면 회사가 늘수록 뒤쪽 회사의 줄이 조용히 빠진다. 같이 지킬 것:
  - **읽기 실패를 「0건」으로 바꾸지 않는다.** 실패하면 던져서 크론이 실패로 끝나게 한다(다음 틱이 같은 dedupe 키로 다시). 일부 쪽만 읽힌 채로 일부 회사에만 처리하지 않는다. 오류 기록에는 코드만(DB 오류 글 · 오류 객체 통째로 금지).
  - 처리 대상이 될 수 없는 옛 줄은 읽지 않는다(범위 조건) — 쌓일수록 읽는 양이 끝없이 늘지 않게. 범위는 어느 회사 시간대에서도 판정이 달라지지 않게 넉넉히.
  - 한 회사의 예외가 다른 회사를 멈추지 않게 회사 단위로 막고, 회사 순서는 틱마다 시작점을 바꾼다(`rotateForTick`) — 시간이 모자라도 늘 같은 회사만 밀리지 않게(밀린 회사를 앞세우는 보장은 아님).
  - 지금 이렇게 읽는 곳: 근태 알림 크론(`runAttendanceReminders`) · 요금 안전망 순서(`listNetCandidates`). 가드: `src/lib/__tests__/all-company-reads-paging.test.ts`.

### 3-6. 순서 · 끝나는 조건

1. 목록(읽기만) → 2. `orgScoped` · 브랜드 타입 · `forEachOrganization` → 3. 「고침」 판정 영역별로 고치기(청소 → 캘린더 → 예약 → 메시지 → 근태/급여 → 나머지) → 4. ESLint 오류로 → 5. C 1차(선택 마이그레이션 0007).
- **두 번째 회사에 소속을 주기 전에 1~4 가 끝나야 한다.** 그 전까지 초대 코드 합류는 「이미 다른 조직에 활성 소속이 있으면 거부」(코드 한 줄, `ORG_SELECTION_MODE=oldest` 일 때만). → **2026-12-07 0-F 4단계 마무리로 이 임시 막이를 걷었다**(`isBlockedCrossOrgJoin` · `ALLOW_CROSS_ORG_JOIN` 제거, 합류는 다시 0-B 방식).
- 끝나는 조건: 허용 목록 = 「사람 단위 · 플랫폼 · 연결 단위 · 부모로 확인」만(**「고침」 · 「고침(확인 필요)」 0** — 가드가 검사), ESLint 오류(4단계), `.from(변수)` 16곳 손 확인, 두 조직 시험(§5-3) 통과.
  - 2026-12-07 4단계 결정: 남은 줄을 `.from` 줄 판정 주석으로 옮기지 **않는다** — 허용 목록(판정 · 이유 · 파일 · 표 · 함수별 수)이 영구 원본이고 ESLint · 가드가 둘 다 그것을 읽는다. 주석 ~100개 + `ORG_SCOPE_EXEMPTIONS` 로 옮기면 같은 판정이 두 곳(주석 · 고정 목록)에 생기고 목록 문서 17d 의 판정 열도 갈라진다. 면제 주석 장치는 남지만 고정 목록 0 · 천장 0 그대로라 쓰면 가드 · ESLint 가 막는다.
- 고정 목록은 **수만** 센다 — 한 줄 고치고 같은 파일 · 표 · 함수에 새 줄을 더하면 통과한다(3단계 리뷰에서 diff 로 확인).

---

## 4. 마이그레이션 — 하나의 번호 순서

### 4-1. 번호 · 순서

> **실제 번호(2026-12-02 기준 — 아래 옛 계획표보다 이것이 맞다).** 실제 파일은 `20261202` 뒤 네 자리로 세었다.
>
> | 번호 | 묶음 | 파일 | 상태 |
> | --- | --- | --- | --- |
> | 0007 | 0-A-1 | `202612020007_organization_settings.sql` | 운영 적용 완료 |
> | 0008 | 0-A-1 | `202612020008_org_usage_caps.sql` | 운영 적용 완료 |
> | 0009 | PMS (a) | `202612020009_organization_integrations.sql` — 공용 연동 표(`organization_integrations` · `organization_secret_refs` · `organization_slack_targets`) · 비밀 함수 3개 · Vault 정리 트리거 · `organization_settings.guest_messages_fallback_to_primary` | 작성 · 운영 적용 전 |
> | 0010 | PMS (a) | `202612020010_integration_capabilities.sql` — 권한 키 `integrations.read` · `integrations.manage` 시드(**0009 와 따로**). 대표 · 전무 기본 + 개인 부여, 개발자 통과(2026-12-02 Q2 답) | 작성 · 운영 적용 전 |
> | 0011 | 0-A-2 | `202612020011_slack_integration.sql` — 한 Slack 워크스페이스는 한 회사에만(부분 유니크 인덱스 하나, 표 · 함수 변화 없음). 앱: 받는 곳 고르기 · OAuth · 서버 액션 · 호출부(17a 「(나) (b)」) | 작성 · 운영 적용 전 · 화면 없음 |
> | 0012 | 0-C-1 | `202612020012_beds24_integration.sql` — 다른 회사 계정 가드 트리거 · 크레딧 기록 열쇠 check(`main` · `integration:<id>`) · `beds24_sync_locks.integration_id` · `beds24_integration_sync_state`(17b-0C 「0-C-1 구현」) | 작성 · 운영 적용 전 |
>
> 아래 표는 구현 전 계획이다. 0002(비밀 층) · 0008~0012(0-C 연결 표 · 함수 · 권한 키)는 위 0009~0012 로 바뀌었다.

지금 마지막 파일은 `202611300002_guest_message_reply_photo_gif.sql`. 0단계는 `20261201` 뒤 네 자리로 한 줄로 센다.

| 번호 | 묶음 | 파일 | 내용 | 먼저 있어야 | 되돌리기 | 운영 적용 |
| --- | --- | --- | --- | --- | --- | --- |
| 0001 | 0-A ③ | `202612010001_organization_settings.sql` | `organization_settings`(조직 PK · AI 월 한도 · 번역 월 한도 · `recruit_ingest_enabled` · `building_name_rules`), RLS(소속은 읽기만, 쓰기는 서비스), Haru 줄 시드(지금 env 값과 같은 값) | — | 표 drop | 허락 |
| 0002 | 0-A ③ | `202612010002_secret_vault_layer.sql` | §2-1 공통 Vault 함수 · `organization_secret_refs` · `read/write_org_secret` · 참조 없는 Vault 줄 정리 작업 | 0001 | 함수 · 표 drop(값은 아직 env 에도 있음) | 허락 |
| 0003 | 0-A ③ | `202612010003_org_usage_caps.sql` | `guest_reply_assist_reserve_v2`(조직별 advisory 잠금) · `translation_usage_since_org` | 0001 | 새 함수 drop(옛 함수는 그대로 남아 있음) | 허락 |
| 0004 | 0-A ② | `202612010004_cron_base_url_vault.sql` (선택) | `app_cron_base_url()` 이 Vault `app_cron_base_url` 을 읽고, pg_cron 4개를 다시 등록 | 0002 | 옛 주소로 다시 등록(파일 아래 주석에 옛 본문) | 허락 · **크론 다시 등록 확인** |
| 0005 | 0-E | `202612070001_org_locale_columns.sql`(2026-12-07 번호 고침 — 0-A · 0-C 가 12-02~03 번호를 썼다) | `organizations.timezone` · `currency_code` · `country_code` · `default_locale`(기존 행 채운 뒤 default 지움) + 시간대 검사 트리거 + 바꾸기 잠금 트리거. **`properties` 칸 없음**(§2-4) | — | 칸 drop | 허락 |
| 0006 | 0-B | ~~`202612010006_org_switch_guard.sql` (선택)~~ **만들지 않음(2026-12-07)** — FK `on delete set null` 은 202606180004 에 이미 있고, authenticated 의 profiles 쓰기 칸(202611110003:33)에 이 칸이 없음을 확인 | — | — | — |
| 0007 | 0-F | **`202612080201_selected_org_helper.sql` · `202612080202_selected_org_restrictive_1.sql`**(2026-12-08 번호 고침 · 로컬만) | `selected_organization_ids()` + 1차 15표 RESTRICTIVE 덧대기(기존 정책은 그대로 — 도우미 교체 대신) | — | 0202 정책 drop → 함수 drop(파일 머리 주석) | 허락 · 두 조직 시험 결과(로컬 psql · PostgREST) 있음 |
| 0008 | 0-C | `202612010008_integration_connections.sql` | 연결 · 연결 비밀 · 연결 기록 표, RLS · GRANT, 기록 90일 보관 작업 | 0002 | drop(아무도 안 씀) | 허락 |
| 0009 | 0-C | `202612010009_integration_connection_functions.sql` | 부록 17b §4 함수(틱 제외), 실행 권한 서비스 롤만 | 0008 | drop | 허락 |
| 0010 | 0-C | `202612010010_integration_per_connection_state.sql` | 커서 · 잠금 · 크레딧 묶음 · 작업 일정 표 | 0008 | drop | 허락 |
| 0011 | 0-C | `202612010011_beds24_connection_id_columns.sql` | 기존 표에 빈 값 허용 `connection_id` + 인덱스 + `beds24_webhook_events.dedupe_key` 부분 고유 | 0008 | 칸 drop(`env` 모드에선 읽는 코드 없음) | 허락 |
| 0012 | 0-C | ~~`202612010012_integration_capabilities.sql`~~ **바뀜** — 실제 `202612020010` 로 먼저 만듦(위 실제 번호 표) | 권한 키 `integrations.read` · `integrations.manage` 시드 | — | 시드 줄 삭제 | 허락 |
| — | 0-C | 데이터: `scripts/dev/integration-seed-legacy-connection.ts` | Haru 연결 한 줄(`is_legacy_default`) · env 토큰과 웹훅 비밀값을 Vault 로(출력은 지문 12자만) · `connection_id` 채우기 · 옛 커서/크레딧 복사 | 0009~0011 | `--undo`(연결 revoke + 칸 null) | **운영 데이터 변경 — 따로 허락** |
| 0013 | 0-C | `202612010013_beds24_tick_fanout.sql` | `beds24_tick_if_needed()` 새 정의(옛 큐 + 새 일정 둘 다 봄 — `env` 모드에서도 같은 동작) | 시드 | 옛 본문 재정의(`…_rollback.sql` 미리 준비) | 허락 · **Fable 검토 뒤** |
| 0014 | 0-D | **`202612080001_buildings.sql`** (2026-12-07 ① 구현 · 로컬 적용 · 커밋 `c2bc51c2`) | `buildings`(+ 비워 두면 회사 값인 `timezone` · `country_code`, 4차 `property_client_id`, 열쇠함 `guest_keybox_visible`) · `properties.building_id`(같은 회사 복합 FK, 지우면 null) · `rooms.property_client_id`, RLS 멤버 읽기만 · GRANT authenticated SELECT. 별칭 표는 결정 5로 뺌 — 부록 17c 「구현 확정판」 | 0005 | `properties.building_id` · `rooms.property_client_id` drop → `buildings` drop | 허락 |
| 0015 | 0-D | 마이그레이션 아님 — **`scripts/dev/generate-buildings-seed.ts --org-slug=…`** 가 만든 SQL(git 제외) | 지금 상수 그대로 건물 · 숙소 연결(비어 있는 숙소만), **출입 번호 없음**, 매처 동등성 검사 내장 · 여러 번 돌려도 같음 | 0014 | 시드 줄 삭제 | 허락 · 동등성 테스트 통과 |
| 0016 | 0-D ③ (미룸) | `202612010016_name_keyed_building_ids.sql` | 이름 글자로 이어진 표에 `building_id` · `property_id` 빈 칸 추가(넓히기) | 0014 | 칸 drop | 허락 |
| 0017 | 0-D ③ (미룸) | `202612010017_name_keyed_backfill.sql` | 1,000줄씩 조직 단위로 채우기 + 못 맞춘 줄 기록 표 | 0015 · 0016 | 칸을 null 로 | **운영 데이터 변경 — 따로 허락** |
| 0018 | 0-D ③ (미룸) | `202612010018_checkin_buildings_view.sql` | 체크인 앱이 읽는 건물 보기(view) | 0014 | view drop | 허락 |

**나중 번호(쓰는 날 날짜로 새 번호를 받는다)**

| 이름 | 묶음 | 언제 | 내용 | 운영 적용 |
| --- | --- | --- | --- | --- |
| L1 `…_beds24_deferred_refreshes_pk.sql` | 0-C | `db` 모드 14일 문제 없음 뒤 | `connection_id` not null + PK 교체 | 허락 |
| L2 `…_integration_connection_id_not_null.sql` | 0-C | 마지막 정리(별도 허락) | 나머지 not null · 옛 전역 이름 쓰기 중단 · env 4개 제거와 함께 | **별도 허락** |
| L3 `…_drop_name_keyed_columns.sql` | 0-D | 읽기가 모두 id 로 바뀌고 30일 뒤 | 이름 글자 칸 · `properties.display_name_*`(Q11 답대로) 삭제 | **별도 허락 · 되돌릴 수 없음(백업 먼저)** |
| L4 `…_selected_org_fail_closed.sql` | 0-F | 5단계 | 머리말 없으면 거부로 뒤집기 | 별도 결정 |

합계: 지금 번호 **18개**(그중 선택 3개: 0004 · 0006 · 0007) + 데이터 스크립트 1개 + 나중 번호 4개.

### 4-2. 규칙

- 이미 적용한 파일은 고치지 않는다. 함수 본문 교체도 새 파일로, 옛 본문은 파일 아래 주석에 통째로 둔다.
- **운영 적용은 번호 순서대로만.** 0-D 가 0-C 보다 먼저 끝나면 0-D 파일 번호를 그때 다시 매긴다(운영에 0014 가 0008 보다 먼저 들어가지 않게).
- 운영 적용은 모두 사용자 허락(CLAUDE.md Rule 10). 사용자가 대시보드에서 직접 넣는다. 「따로 허락」 표시 줄은 데이터가 바뀌므로 묶어서 허락받지 않는다.
- 파일마다 로컬에서 `supabase db advisors`(보안 · 성능) 0건, 두 조직 시험 통과 뒤에만 운영 적용을 요청한다.
- 스키마가 바뀌면 같은 작업에서 `src/types/database.ts` · 04 · 05 문서.

### 4-3. 번호 겹침 검사

`src/lib/__tests__/migration-numbering.test.ts`: `supabase/migrations` 파일 이름이 겹치지 않고, 0단계 표(§4-1)에 적힌 번호와 실제 파일이 같은 묶음을 가리키는지.

---

## 5. 구현 순서 · 묶음 나누기 · 시험 관문

### 5-1. 묶음 → 작업 트리 · 모델

각 묶음은 작업 트리 하나(`.claude/worktrees/pms-0x`), 구현 에이전트 하나. 검사는 다른 에이전트(쓴 에이전트가 자기 코드를 검사하지 않음).

| 순서 | 묶음 | 파일 담당(겹치지 않게) | 구현 모델 | 검사 | 관문(§5-2 기본 + 아래) |
| --- | --- | --- | --- | --- | --- |
| 1 | 0-A ① 최소 숙박 | `src/lib/beds24/{inventory-sync,room-sync,properties-room-master-sync}.ts` + 테스트 3개 | Opus (Beds24) | Beds24 안전 감사 · code-review | 실패 테스트 3개 먼저 → 통과 |
| 2 | 0-A ② 크론 주소 | `.github/workflows/*` · 0004 | Sonnet(워크플로) · 0004 는 Opus | 마이그레이션 영향 | `workflow-base-url.test.ts`, 로컬 pg_cron 다시 등록 확인 |
| 3 | 0-A ③ 조직 설정 · 비밀 | 0001~0003 · `src/lib/org-settings.ts` · `org-secrets.ts` · `platform-home.ts` · 채용 · Slack · AI/번역 한도 | Opus (마이그레이션 · RLS) | RLS 감사 · 마이그레이션 영향 | 한도 두 겹 경쟁 시험, env 예비값 = 지금 값 |
| 4 | 0-E 나라 칸 | 0005 · `src/config/country-presets.ts` · `src/lib/org-locale.ts` · `zoned-date.ts` · 가드 · 회사 insert 위치 | Opus (마이그레이션), 가드 테스트는 Sonnet 가능 | 도쿄 시간 · 마이그레이션 영향 | `no-new-tokyo-literal.test.ts` |
| 5 | 0-B 조직 고르기 | `src/lib/active-organization.ts` · `session.ts` · `onboarding.ts` · `src/actions/organization-switch.ts` · 스위처 UI · `org-storage.ts` · 0006 | Opus (로그인 · 권한), UI 는 같은 에이전트 | RLS 감사 · 모바일 셸 · i18n · 화면(폰/폴드/태블릿 × ko/ja/en, PC 1280/1440) | SW 켠 상태로 이전 조직 화면 0프레임 |
| 6 | 0-F 분리 점검 | `src/lib/org-scope/*` · `eslint.config.mjs` · 가드 · 「고침」 판정 파일들(영역별 하위 묶음) · 0007 | Opus (설계 · 도우미 · RLS), 영역별 기계적 교체는 Sonnet 여러 개(영역 = 파일 담당) | RLS 감사(diff 마다) | 허용 목록 감소만 · 두 조직 시험 |
| 7 | 0-C 연결 | `src/lib/integrations/**` · `src/lib/beds24/**`(0-A ① 머지 뒤) · `src/app/api/beds24/**` · 0008~0013 · 시드 스크립트 | Opus. **토큰 갱신 · 잠금 동시 실행(부록 17b §5 · §9-3)은 Fable 검토** | Beds24 안전 감사 · RLS · 마이그레이션 영향 · 경쟁 시험 | `env`→`shadow` 7일 불일치 0 → `db` 14일 `env_fallback_used` 0 |
| 8 | 0-D 건물 | `src/lib/buildings/**` · 0014~0018 · 호출 위치(부록 17c §6 단계 2~6, 영역별) · 체크인 앱 | Opus(스키마 · 카탈로그 · 이름 규칙), 단계 3~5 호출 위치 교체는 Sonnet 여러 개 | i18n · 마이그레이션 영향 · 화면 3폭 × 3언어 | `haru-parity.test.ts` 단계마다 |

- 7 과 8 은 나란히 가능. 겹치는 파일: `src/lib/room-label-normalization.ts`(0-D 만 고침, 0-C 는 읽기만), `src/types/database.ts`(마이그레이션 번호 순서로 머지).
- 6(0-F)의 3단계(영역별 고치기)는 7 · 8 과 나란히 가되, 같은 파일을 만지면 0-F 가 먼저 머지한다.
- 모델 규칙(CLAUDE.md): Opus · Sonnet · Fable 만. 에이전트를 부를 때 `model` 을 직접 적는다.

### 5-2. 모든 묶음 공통 관문

1. 바꾼 곳 테스트 + 전체 `npm test` · `npm run lint` · `npm run build`.
2. **Haru 스냅샷 일치** — `scripts/dev/haru-snapshot.ts` 가 로컬 DB(운영 모양 시드)에서 아래를 JSON 으로 떠서 묶음 전후 `diff` 0:
   예약 캘린더 건물 순서 · 3개 언어 건물/방 이름 · 청소 명단 순서 · 대시보드 숫자 · 판매 합계 · 임박 빈방 · 급여 엑셀 건물 코드 ·
   크론 목록(`cron.job` 이름 · 일정 · 대상 주소의 호스트) · Beds24 동기화 한 번의 쓰기 목록(가짜 Beds24 응답 고정).
   0-D 의 `haru-parity.test.ts` 는 이 중 이름 · 순서 부분을 단위 테스트로 고정한 것.
3. **두 조직 로컬 시험**(§5-3).
4. 운영 DB 에는 쓰지 않는다. 운영 적용은 §4-2.

### 5-3. 두 조직 로컬 시험 (0-B 부터 모든 묶음)

- 시드 `scripts/dev/seed-second-org.ts`: 조직 B(건물 2 · 숙소 2 · 방 4 · 예약 몇 개), 사용자 셋 — A 만 · B 만 · **A·B 둘 다(역할 다름)**.
- 확인: 각 사용자로 모든 목록 화면 · 서버 액션 · 내보내기에서 다른 조직 줄 0개. 둘 다인 사용자는 바꾸기 전후 각각 자기 조직 것만.
- 0-C 부터: 가짜 Beds24 두 계정(다른 `credit_pool_key`), 웹훅을 서로의 주소로 보내면 거부 · 기록만.
- 0-D 부터: 조직 B 화면에 Haru 건물 이름 · 순서 · 지도가 하나도 안 나오고, 건물 0개 상태 화면이 깨지지 않음.

---

## 6. 위험 목록 (합친 것)

| # | 위험 | 영향 | 막는 법 | 묶음 |
| --- | --- | --- | --- | --- |
| R1 | 쿼리에 조직 조건이 빠져 두 회사 데이터가 섞임(RLS 는 소속 전부를 엶, 서비스 롤은 RLS 없음) | 치명(개인 정보) | 0-F 전부 · 다른 조직 소속 합류 막기 | 0-F |
| R2 | 토큰 갱신이 여러 서버에서 겹쳐 refresh token 이 무효 → Haru 동기화 멈춤 | 치명 | 3겹(프로세스 · DB 임대 잠금 · 버전 비교), Fable 검토, 경쟁 시험 | 0-C |
| R3 | 배포가 겹치는 몇 분 동안 옛 코드 · 새 코드가 같은 가격 작업을 두 번 | 높음(Beds24 크레딧 · 잘못된 가격) | 옛 잠금 → 새 잠금 같은 순서로 둘 다 잡기(부록 17b §9-3) | 0-C |
| R4 | 웹훅이 다른 조직 숙소를 들고 옴(설정 실수 · 위조) | 높음 | 주소의 연결 → 조직, 몸통 숙소가 그 연결 것이 아니면 기록만 | 0-C |
| R5 | 요청 사이 캐시 키에 조직이 빠짐 | 높음 | §2-5 규칙 + 가드 | 0-D · 0-F |
| R6 | 출입 번호가 코드 · Git 이력에 남아 있음 | 높음(보안) | 코드에서 빼기(0-D), 실제 번호 교체(Q1) | 0-D |
| R7 | 조직 바꾸기 직후 SW 화면 캐시 · 브라우저 저장 초안이 이전 조직 것을 보여 줌 | 중간 | SW 캐시 삭제 + 전체 새로 불러오기 + 조직 키 저장 + 다른 탭 알림 | 0-B |
| R8 | 이름 글자 → id 채우기에서 못 맞춘 줄 | 중간 | 못 맞춘 줄 기록 표 · 0건일 때만 읽기 전환 | 0-D |
| R9 | 최소 숙박 버그 수정이 다른 쓰기 경로를 바꿈 | 중간 | 실패 테스트 먼저 · 스냅샷의 동기화 쓰기 목록 | 0-A |
| R10 | `PLATFORM_HOME_ORGANIZATION_ID` 오입력으로 Slack · 채용이 조용히 끊김 | 중간 | 서버 시작 검사 · 자동화 관제실 표시 | 0-A |
| R11 | 마이그레이션 운영 적용 순서가 어긋남(나란히 개발) | 중간 | §4-2 번호 순서 · §4-3 검사 | 전체 |
| R12 | 크론 주소를 바꾸다 pg_cron 이 빈 주소로 돎 | 중간 | 0004 선택 · Vault 값 없으면 옛 주소 · 다시 등록 뒤 목록 확인 | 0-A |
| R13 | 새 코드가 도쿄 · 엔화를 계속 박음 | 낮음(나중 비용) | `no-new-tokyo-literal.test.ts` | 0-E |
| R14 | Vault 줄이 참조 없이 남음(연결을 그냥 지움) | 낮음 | 지우기는 함수로만 · 매일 정리 | 0-A · 0-C |
| R15 (12-01) | 플랫폼 관리자가 모든 회사의 개인 데이터를 읽음(정책 239곳 · `has_capability` 기본 통과) — 판매 뒤 고객 신뢰 · 위탁 계약 위반 | 치명(개인 정보 · 계약) | 0-G | 0-G |
| R16 (12-01) | Beds24 웹훅에 서명이 없어 주소만 알면 가짜 예약 알림을 보낼 수 있음 | 높음 | 연결별 비밀 헤더 + 주소 id, 알림은 「다시 읽기 신호」로만 쓰고 내용은 API 로 다시 받음(§9-1) | 0-C |
| R17 (12-01) | 크레딧 한도가 계정 단위(5분 100) — 한 조직 대량 동기화가 같은 계정의 다른 작업을 굶김 | 중간 | 연결별 크레딧 장부 · 헤더 두 이름 다 읽기 · 남은 양 아래면 미룸 | 0-C |
| R18 (12-01) | 파트너 방식에서 고객이 연동을 꺼도 우리가 모름 | 중간 | 연결 목록 30분 확인 + 403 = 끊김 상태(§9-1) | 0-C |

---

## 7. 사용자에게 물을 것 (영향 큰 순서 · 12개)

이미 정한 것(D1~D4 · K1~K4)과 이 문서가 정한 것(§2 · §3 추천)은 뺐다. 각 줄 「추천 — 이유」.

1. **Q1 출입 번호 교체** — `property-map-links.ts` 의 건물 출입 번호가 Git 이력에 남아 있다. 코드에서 빼는 것과 별도로 실제 번호를 바꿀까요? → **추천: 바꾼다** — 제품이 되면 저장소를 볼 사람이 늘고, 이력은 지울 수 없다.
2. **Q2 연동 권한 키** — ~~새 권한 `integrations.read`(owner · manager) · `integrations.manage`(owner 만)로 시작할까요?~~ **바뀜.** → **답: 대표 · 전무 + 개인 부여, 개발자 통과(2026-12-02)** — 두 키 모두 대표 · 전무가 기본, 그 밖은 대표 · 전무가 개인 부여(키마다 따로), 개발자는 platform_bypass. Beds24 연결은 회사 전체 예약을 바꾸는 열쇠라 좁게 시작한다. 비밀값은 끝 4자리만. 구현: `202612020010` · `src/config/capabilities.ts`.
3. **Q3 0-F 끝나기 전 다른 조직 소속 막기** — 0-F 전수 점검이 끝날 때까지 「이미 다른 조직에 소속된 사람」의 합류를 막을까요? → **추천: 막는다** — 섞임은 두 조직 소속자에게서만 생기므로 가장 싼 안전장치다.
4. **Q4 연결을 끊을 때 데이터** — 가져온 예약 · 손님 메시지 · 리뷰를 그대로 둘까요? → **추천: 둔다(「연결 끊김」 표시)** — 다시 연결하거나 보관 기록으로 써야 하고, 지우기는 되돌릴 수 없다.
5. **Q5 대리 보기** — 우리(플랫폼)가 소속 없이 고객 회사 화면을 보는 기능이 0단계에 필요한가요? → **추천: 0단계엔 없음, 9단계(유료 판매, 문서 50 §9 4차 번호)에 고객 동의 + 읽기 전용 + 감사 기록으로** — 지금 만들면 0-F 점검 범위가 두 배가 된다. 0단계에서는 0-G 가 지금 있는 플랫폼 관리자 통로를 오히려 닫는다.
6. **Q6 한 조직 여러 Beds24 계정 · 한 계정 여러 조직** — 둘 다 막는 설계로 시작할까요? → **추천: 막는다** — 크레딧 · 웹훅 · 숙소 소유가 단순해지고, 필요하면 고유 제약만 풀면 된다.
7. **Q7 파트너 토큰 주인** — Foldy 파트너 토큰 하나로 고객 계정에 붙는 구조로 갈까요? → **추천(2026-12-01 고침): 두 방식 다 첫날부터** — Beds24 마켓플레이스 심사가 진행 중이라(D4) 통과 전에는 고객이 만든 초대 코드(→ 고객 계정 토큰)로 붙고, 통과 뒤 파트너 토큰으로 옮긴다. 연결 표는 `auth_kind`(초대 코드 / 파트너) 칸으로 둘을 같이 담는다. 파트너 쪽 세부(헤더 · 크레딧 · 연결 목록)는 심사 답(문서 22 §5) 뒤 확정.
8. **Q8 체크인 공개 주소** — 다른 조직용 `/p/<조직>/<건물키>` 를 새로 두고, 이미 인쇄된 `/p/<건물키>` QR 은 우리 조직 주소로 그대로 둘까요? → **추천: 예** — 붙어 있는 QR 을 다시 인쇄하지 않아도 된다. **문서 54 보탬(12-01):** 새 조직 주소에 조직 · 건물 키를 그대로 쓰면 공개 주소에서 어느 회사 어느 건물인지 드러나므로, 새 조직은 **무작위 링크 id**(`/p/<무작위>`)를 쓰고 이미 붙인 우리 QR 주소만 그대로 둔다(54-Q 참고). **2026-12-21 확정(planning/22 ◆1 — 위 `/p/<조직>/<건물키>` 추천은 버림):** 주소는 하나 `/p/<guest_link_id>`. `buildings.guest_link_id` 가 모든 회사를 통틀어 겹치지 않아 주소만으로 회사 · 건물이 정해지고, 우리 회사 건물은 링크 id 에 지금 건물 키를 넣어 옛 QR 이 장치 없이 열린다(마이그레이션 `202701230101`, 문서 04).
9. **Q9 새 조직 기본 언어** — ~~`organizations.default_locale` 기본값을 `ja` 로 할까요?~~ **바뀜(2026-12-07, 사용자 — 다른 나라 출시 예정).** → **답: DB 기본값 없음, 나라 프리셋 값**(일본 = ja). 기존 2곳은 `ko`. 가입은 「출시됨」 나라만(지금 일본), 시간대 · 통화 · 나라는 처음 저장 뒤 플랫폼 운영자만 바꿈.
10. **Q10 웹훅 비밀값 다시 보기** — 처음 한 번만 보여 주고 이후엔 「바꾸기」만 둘까요? → **추천: 한 번만** — 화면에서 다시 꺼낼 길이 없으면 새어 나갈 길도 준다.
11. **Q11 0-D 범위 정리** — ① 방 키 → `room_id` 와 근무지 ↔ 건물 연결은 다음 묶음으로 미루고 ② 「빼는 규칙」 4개(운영 화면 · 판매 합계 · 임박 빈방 · 체크인)는 따로 켜고 끄며 ③ 안 쓰는 `properties.display_name_*` 는 마지막 정리 때 지울까요? → **추천: 셋 다 예** — 0-D 를 「화면 출력이 같다」로 검증 가능한 크기로 묶고, 오쿠보B 처럼 하나만 빠지는 경우가 이미 있다.
12. **Q12 옛 V1 가격 웹훅** — Beds24 V1 가격 GET 웹훅(`?secret=` 붙은 주소)을 아직 쓰나요? → **추천: 안 쓰면 없앤다** — 주소에 비밀이 실리는 유일한 예외라 로그에 남을 수 있다.

구현 중 사용자 손이 필요한 것(질문 아님, 그때 하나씩 요청): refresh token 이 갱신 때 바뀌는지 지문만 비교하는 스크립트를 운영 토큰으로 한 번 돌리기(부록 17b Q6), 파트너 크레딧이 어느 계정 것인지 Beds24 에 확인(파트너 계정 준비 뒤 — 문서 50 Q3).

---

## 8. 함께 바뀔 문서 (구현 때, 각 묶음 같은 작업에서)

- 엔지니어링: `01-beds24-integration.md`(최소 숙박 출처 · 토큰 · 웹훅 · 크레딧 · 잠금) · `04-data-model.md` · `05-rls-permissions.md`(조직 조건 원칙 · `orgScoped` · 머리말 도우미) ·
  `07-environment-setup.md`(`APP_BASE_URL` · `PLATFORM_HOME_ORGANIZATION_ID` · `_MODE` 스위치 · Vault 이름 규칙 · 지워지는 env) · `14-permission-architecture.md`(권한 키) · `16-self-checkin-technical-design.md`(건물 보기 · 공개 주소).
- 제품: `05-admin-web-ia.md`(조직 바꾸기 · 설정 → 연동) · `16-mobile-navigation.md`(메뉴의 조직 줄 · 시트) · `50-pms-productization.md` §9.
- 계획: `01-decision-log.md` · `06-current-status.md` · `22-pms-productization-workflow.md`(0단계 체크).
- CLAUDE.md · `21-claude-rules-detail.md`: 없는 `src/lib/dev-auth.ts` 이름 정리(부록 17a 확인), 0-F 규칙(조직 소유 표는 `orgScoped()` 로) 한 줄 추가.
- (12-01) 0-G: `05-rls-permissions.md`(플랫폼 운영자 원칙 · 비상 접근) · `14-permission-architecture.md`(`has_capability` 기본 통과 제거).

---

## 9. 2026-12-01 조사 반영 (설계에 영향 있는 것만)

근거: 문서 50 §3(Beds24 API v2 yaml 전체 · wiki 대조) · §2-2(코드 감사). 부록 17b 와 다르면 **이 절이 맞다** — 0-C 구현 때 부록 해당 줄을 같이 고친다.

### 9-1. 0-C 에 더할 것

| # | 사실 | 설계 |
| --- | --- | --- |
| C1 | **Beds24 웹훅에는 서명(HMAC)이 없다.** 보낼 때 붙는 건 우리가 넣은 주소 · 헤더뿐 | K2 의 연결별 주소 id + **연결별 비밀값을 사용자 정의 헤더로**(Beds24 웹훅 설정의 헤더 칸). 둘 다 맞아야 받음, 비밀값은 Vault(K1) · 처음 한 번만 보여 줌(Q10). 지금 dev 도구와 같은 비밀값을 나눠 쓰는 것도 끊는다. 알림 몸통은 믿지 않고 「이 예약 다시 읽기」 신호로만 쓴다 |
| C2 | 웹훅은 비동기 · 재시도가 적고, 모든 변경이 웹훅을 내지는 않는다(wiki) | 연결마다 `modifiedFrom` 커서로 주기 정합(지금 6시간)을 유지 — 웹훅 우선 원칙은 그대로, 폴링 주기는 늘리지 않음 |
| C3 | 초대 코드로 받은 토큰 만료는 응답 `expiresIn` 에 온다(문서마다 숫자가 다름). 초대 코드 자체는 24시간 유효(15분 아님) | 갱신 시각 = 받은 `expiresIn` 기준, 고정값 금지. refresh token 은 30일 안 쓰면 만료 → 상태 「다시 연결 필요」 + owner 알림 |
| C4 | 크레딧은 **계정 단위 5분 100**. 응답 헤더 이름이 문서마다 다르다 — yaml `X-FiveMinCreditLimit` · `X-FiveMinCreditLimit-Remaining` · `X-FiveMinCreditLimit-ResetsIn` · `X-RequestCost` / wiki `x-five-min-limit-remaining` · `x-five-min-limit-resets-in` · `x-request-cost`. 넘으면 429 · 「Usage limit exceeded」 | 크레딧 장부를 연결(=계정)별로, 두 이름 묶음을 대소문자 구분 없이 다 읽고 없으면 보수적으로 추정, 429 는 물러섰다 다시 + 화면에 상태 표시. 남은 양이 기준 아래면 낮은 우선순위 작업(가격 15분)부터 미룸 |
| C5 | `organization` 헤더 값이 yaml 은 「이름」, wiki 는 「토큰」 | 파트너 방식 호출부를 어댑터 한 곳에 모으고 값 종류를 설정으로. 심사 답(문서 22 §5-1) 뒤 확정 |
| C6 | 연결 고객 목록 `/organizations/users` 는 yaml 에 「Coming soon」 | 파트너 방식: 30분마다 확인 + 화면 「지금 확인」 단추, 어떤 호출이든 403 이면 그 연결을 「끊김」으로. 목록 엔드포인트가 열리기 전엔 403 신호만으로 |
| C7 | 연결 상태에 「Beds24 계정 막힘」이 필요(결제 미납 · 정지 시 401/403 이 계속) | 연결 상태 값(`organization_integrations.status`, 0009): `connected` · `needs_reconnect` · `error` · `disconnected`. 계정 막힘은 `status='error'` + `last_error_code='account_blocked'`. 막힘이면 크론이 그 연결을 건너뛰고 owner 에게 한 번만 알림 |
| C8 | `invoices` · `channels` 등은 Alpha, `properties` 쓰기는 Beta | 어댑터에서 기능별 스위치 뒤에 두고, 0단계에서는 부르지 않는다(7단계 객실 마스터 · 8단계 청구에서 다시 판단) |

### 9-2. 0-A 에 더할 것 — **0-A-1 구현됨(2026-12-02, 202612020007/8, 운영 적용 완료 2026-12-02 · main 98c569f0)**

- 전역 env 스위치 3개(`GUEST_MESSAGES_SEND_ENABLED` · `CHECKIN_KIOSK_REQUIRE_MRZ` · `BEDS24_WEBHOOK_CAPTURE_MESSAGES`)를 `organization_settings` 로. env 는 「플랫폼 전체 비상 정지」로만 남는다.
  - **발송 · 원문 기록 = env AND 회사 칸**(둘 다 켜져야 동작). **여권 띠(MRZ) = env OR 회사 칸**(안전한 쪽이 이김 — 끄려면 둘 다 꺼야).
  - **이미 있는 회사는 마이그레이션이 백필**(발송 · 원문 기록 켬 · MRZ 칸 끔 · 지금 지시문 구절) → 적용 전후 동작 같음.
  - **새 회사는 닫힌 채 시작** — 설정 줄을 자동으로 만들지 않고, 줄 없음 = 새 회사 기본값(발송 · 원문 기록 꺼짐 · MRZ 필수). 새 회사는 Beds24 연결 뒤 원문 기록 · 보내기를 직접 켠다.
  - 표가 아직 없을 때(42P01 · PGRST205)만 「env 를 따른다」, 그 밖의 읽기 오류는 닫힌 쪽.
  - 원문 기록 판정: 웹훅 예약 중 회사를 못 찾은 것이 하나라도 있으면 기록하지 않고, 회사 칸 확인이 3초 안에 안 끝나면 기록하지 않는다.
- AI 프롬프트에 박힌 「Tokyo 소규모 숙소」를 `organization_settings.ai_business_description`(없으면 회사 이름) 데이터로 — 이름표 + 따옴표로 감싸고 다듬는다(문서 47 §5-19).
- 한도 두 겹: 회사 한도 ≤ 플랫폼 한도. v2 함수가 없으면 v1 + 플랫폼 한도로 돈다. 자세한 것은 부록 17a 「0-A ③」.

### 9-3. 0-G 플랫폼 운영자 분리 (새 묶음 · 개요 — 상세 설계는 Opus 로 따로)

> **상세 설계: `17-appendix/17e-0G.md`**(2026-12-08 컨펌 · 결정 7개). 아래는 처음 개요 — 숫자 「72개 · 239곳」은 파일 기준, 살아 있는 정책은 84표 · 144개.

- **문제:** `is_platform_admin()` 이 마이그레이션 72개 · 239곳 정책에서 통과 조건이고, `has_capability` 도 플랫폼 관리자를 기본 통과시킨다(`202610280002_security_hardening.sql:16`). 회사 사용자 화면에서 플랫폼 권한을 줄 수 있고(`src/actions/users.ts:445`), 세션에 가짜 조직 id `"platform"` 이 있다(`src/lib/session.ts:198`). 판매 뒤에는 「Foldy 운영자가 모든 회사의 여권 · 급여를 본다」가 된다 — 위탁 계약(DPA) · 개인정보 보호법상 허용되지 않음.
- **목표:** 운영자 역할은 회사 데이터를 기본으로 못 본다. 운영에 꼭 필요한 것(조직 목록 · 연결 상태 · 사용량 · 오류)만 별도 함수로 열고, 개인 데이터는 「고객 동의 + 시간 제한 + 감사 기록」 비상 접근으로만.
- **순서(안):** ① 239곳 분류 표(유지 · 운영용 함수로 대체 · 제거) — 읽기만 ② 감사 로그 표 ③ `has_capability` 기본 통과 제거 + 회사 화면에서 플랫폼 권한 주기 막기 ④ 정책 교체 마이그레이션(표 묶음별) ⑤ 우리 조직 운영 확인(지금 플랫폼 관리자 계정이 Haru 일을 하고 있다면 Haru owner 멤버십으로 옮긴 뒤).
- **위험:** R15. 지금 개발자 계정이 플랫폼 권한으로 Haru 운영 화면을 쓰고 있으면 ③ 에서 막힐 수 있다 → ⑤ 를 ③ 보다 먼저 확인.
- **사용자에게 물을 것(상세 설계 때):** 비상 접근 동의를 누가(owner) · 얼마나(기본 24시간) · 기록을 고객이 볼 수 있게 할지.


### 9-4. AI · 지식베이스 · PriceLabs 데이터 설계 원칙 (2026-12-01 3차 — 개요, 상세 설계는 각 단계에서)

기획 원본은 문서 50 §8 · §11. 여기는 **0단계 바닥이 미리 지켜야 할 것**만 적는다.

- **조직 칸:** 지금 AI 표(`guest_reply_pairs` · `guest_saved_reply_embeddings` · `guest_reply_assist_events` · `guest_reply_candidates`)는 service_role 전용이라 RLS 대신 **서버 코드의 조직 조건**이 유일한 벽이다. 0-C 점검 목록에 「벡터 검색 함수 · 쿼리마다 `organization_id` 조건」을 넣고, 두 조직 로컬 시험(5-3)에 「B 조직 질문에 A 조직 과거 답이 안 나오는지」를 더한다.
- **지식베이스 표(1단계, 문서 51 §4):** 새 표 하나(이름 안: `knowledge_items`) — `organization_id` · 범위(조직/건물/방) · 주제 · 언어별 본문 · 출처 · 승인 상태 · 유효 기간 · 임베딩. RLS 는 「조직 멤버 읽기」가 아니라 **권한 키를 가진 직원만** 읽기 · 쓰기 — 집주인 사용자 · 알바는 뺀다(문서 51 §4-2). 건물은 문자열이 아니라 건물 id(0-D 이후)로 가리킨다.
- **개인정보 가리기 한 곳:** 모델 · 임베딩으로 보내는 모든 글은 공용 함수 하나를 거친다(지금은 저장용 `:225,469` 과 전송용 `hideSecrets` — 정의 `ai-assist-server.ts:110`, 쓰는 곳 `:643 · :664 · :686` — 가 따로). 이름 · 전화 · 이메일 · 예약번호 · 방 비밀번호 · 여권 번호.
- **키 · 한도 · 비용:** AI · 번역 공급자 키는 플랫폼 키 기본 + 조직 키(선택, Vault). 사용량 기록 표에 `organization_id` 를 넣고(문서 50 §4-7), 월 한도 판단을 조직별로. `GUEST_AI_MONTHLY_CAP_USD` 는 플랫폼 비상 상한으로만 남김. **지금 비용 합계 함수 `guest_reply_assist_cost_since`(`202611180002_guest_reply_assist.sql:206`)에 조직 인자가 없다** — 모든 회사 합으로 계산되므로 조직별로 바꾼다(문서 51).
- **지시문:** 코드 상수 → 조직 설정(이름 · 지역 · 언어 · 말투) + 건물 데이터로 조립. 우리 회사 문구는 Haru 조직 설정 값으로 옮겨 **우리 동작은 그대로**.
- **PriceLabs(3단계, 문서 53):** 연결은 공용 `organization_integrations` 에 `provider = 'pricelabs'` · `purpose = 'pricing'` 으로(0009 는 회사 × 공급자 × 용도 살아 있는 연결 하나 — 조직당 여러 연결이 필요하면 3단계에서 다시 정함) · 조직별 Customer API 키(Vault) · 리스팅 매핑 표(PriceLabs 리스팅 id ↔ 객실 id) · 조직별 호출 큐(분당 60 한도). 가격 주인 표시 · 잠금은 날짜 × 객실 단위로 판매 캘린더 쓰기 경로(`beds24_price_jobs`) 앞에서 막는다. `price_change_logs` 에 **출처 칸(`source`)** 을 더해 PriceLabs 가 쓴 값과 사람이 쓴 값을 나눈다 — 지금은 `changed_by_name="Beds24"` 로 섞여 가격 개입 판정(`ops-price-attribution.ts`)이 부풀어 오른다(문서 53 §2-4).
- **실시간 · 브랜딩 · 인덱스(12-01 감사 함께):** `postgres_changes` 구독 7곳 중 조직 필터는 3곳뿐 → 0-F 에 넣는다. 체크인 앱 4개 언어에 박힌 숙소 이름 · `kiosk/complete.ts:79` 열쇠함 규칙 → 0-D. 단 **0-D 는 건물별 공개 여부 칸으로 옮기기만** 한다 — 번호마다 「손님용/직원용」 표시는 출입 번호 비밀 칸(Vault)과 함께 4단계 일이다(문서 54 §5). 표 128개 중 조직 인덱스 약 37개 → 0-F 에서 실제 쿼리로 재고 더한다.

### 9-5. 운영 회사 → 집주인 → 숙소 3단 (2026-12-01 4차, 문서 50 D9 · §4-9 — 개요)

사업 방향이 운영대행(B) 먼저 · SaaS(A) 열어 둠으로 정해졌다(D8). 두 길 모두 「조직(운영 회사) 아래 여러 집주인, 집주인 아래 숙소」 구조라 **0단계 바닥이 지금 지킬 것**만 적는다. 상세 설계는 집주인 기능을 시작할 때 Opus 로 따로.

- **조직 = 운영 회사.** 지금의 `organizations` 그대로. 집주인을 조직으로 만들지 않는다(집주인은 조직 안의 데이터 + 조회 전용 사용자).
- **집주인 표(이름 안: `property_clients`):** `organization_id` · 이름 · 연락처 · 정산 설정(수수료 방식 — 문서 50 Q16) · 언어. 역할 `owner`(회사 소유자)와 이름이 겹치지 않게 한다.
- **숙소에 집주인 표시:** `buildings`(0-D 이후 건물 id) 에 집주인 FK(없으면 회사 직영). **같은 건물 안에서 방마다 집주인이 다를 수 있어(구분소유 맨션) `rooms.property_client_id` 예외 칸 자리도 함께 둔다**(문서 52 §5, 52-Q2). 객실 · 예약 · 매출 · 가격 기록은 건물을 거쳐 집주인을 안다 — 0-D 에서 건물 id 를 만들 때 이 칸 자리를 함께 둔다.
- **집주인 사용자:** 자기 집주인에 묶인 건물만 읽기. **문서 52 추천(52-Q1): 멤버 역할(`client_viewer`)이 아니라 `memberships` 밖의 따로 표(이름 안: `client_users`)** — 멤버 역할로 넣으면 `has_active_membership` 을 쓰는 RLS 정책 약 94곳이 회사 데이터를 집주인에게 열어 버린다. 집주인 화면은 따로 경로(`/portal`)와 전용 읽기 함수로. RLS 는 「조직 멤버」 위에 「집주인 범위」를 한 번 더 건다. 0-F 의 점검 목록에 「집주인 사용자가 멤버 정책으로 아무것도 못 읽는지 · 다른 집주인 건물이 안 보이는지」 시험을 더한다.
- **Beds24 연결은 조직 단위 그대로(§4-3).** 집주인이 자기 Beds24 계정을 가진 경우는 같은 조직에 연결 여러 개(연결마다 건물 묶음)로 받는다 — 0-C 의 연결 표가 조직당 여러 연결을 허용하도록.

