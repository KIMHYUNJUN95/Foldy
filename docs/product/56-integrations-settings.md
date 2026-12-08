# 56 · 설정 › 연결 (Slack · Beds24) — PMS 0-C-3 화면

> 상태: **1차 구현 2026-12-03(작업 트리 `pms-0c3-ui`, 커밋 전 · 운영 DB 0009~0012 적용 전).** 2차는 아래 「2차로 미룬 것」.
> 바탕: 서버 · DB 는 0-A-2 Slack(`docs/engineering/17-appendix/17a-0ABE.md` 「(나) (b)」) · 0-C-1 Beds24(`17b-0C.md` 「0-C-1 구현」).
> 확정 시안: Slack 연결 화면 · Beds24 연결 화면(R2 > R > 예전 줄). 결정 로그 2026-12-02 「연결 화면」.
> 「다른 회사가 오늘 가입해도 동작하나?」 — 회사 id · env 로 화면을 가르지 않는다. 회사는 세션에서만.
> **2026-12-08 기획 확정 · 구현 전 — 연결 넓히기**: 연결 ↔ 자동화 역할 나누기(§9) · 서비스와 상관없는 받는 곳(§10) · 최대 범위 원칙과 권한 표(§11) · AI 묶음(§12) · 넓히는 순서(§13) · 서비스별 권한 조사(부록 [56a](56a-integrations-provider-scopes.md)). 결정 로그 2026-12-08 「연결 넓히기」 · 진행표 22 「0-I」. 아래 §1~§8 은 **지금 구현된 모습**이고, §9~ 가 바뀔 모습이다.

## 1. 어디에 있나

| 화면 | 주소 | 모양 |
| --- | --- | --- |
| PC | `/admin/settings/integrations` (설정 탭 「연결」) | 왼쪽 목록 + 오른쪽 패널(`stw-split`), 고른 줄은 `?item=slack` · `?item=beds24` |
| 모바일 목록 | `/mobile/settings/integrations` (왼쪽 메뉴 「연결」, 아이콘 Plug) | 목록 한 화면, 태블릿은 `SplitList detail="integrations"` 로 오른쪽 상세 칸 |
| 모바일 상세 | `/mobile/settings/integrations/slack` · `/beds24` | PC 패널과 같은 컴포넌트(`variant="mobile"`) |

- Slack 설치가 끝나면 콜백이 `/admin/settings/integrations?slack=<결과 코드>` 로 돌려보낸다(`SLACK_SETTINGS_PATH`) → Slack 패널이 열리고 결과 한 줄(`integrations.slackFlash.*`, `install_conflict` 포함). 모바일에서 시작해도 PC 주소로 돌아온다(1차 한계 — 모바일 돌아오는 주소는 2차). 설치 링크는 `target="_top"` — 태블릿 칸(iframe) 안에서 눌러도 Slack 화면이 칸이 아니라 창 전체로 열린다.
- 설정 첫 화면(`/admin/settings`)은 현장 · 급여 권한이 없고 `integrations.read` 만 있으면 여기로 보낸다.

## 2. 권한

- 보기 = **`integrations.read`**(대표 · 전무 기본 + 개인 부여, 개발자 통과) **+ 회사 정보(`hasOrganizationContext`)**. PC 는 한 함수 `canOpenIntegrationsSettings()`(`src/lib/integrations/access.ts`)로 설정 탭 · 설정 첫 화면 넘김 · 이 화면 문을 모두 가른다. 없으면 PC 는 `/admin/settings?error=forbidden`, 모바일은 `/mobile`.
- 모바일 문 · 메뉴는 공용 `canSeeMobileNavItem()`(`src/config/navigation.ts`, `MOBILE_ADMIN_WEB_ONLY_IDS`)을 같이 쓴다 — `integrations.read` 가 있어도 **`admin_web.access` 가 없으면 막힌다**(의도: 공용 액션 가드 `getAdminSessionForApi()` 가 `admin_web.access` 를 요구하므로, 문을 열어 줘도 액션이 `forbidden` 이 되는 화면을 만들지 않는다).
- 모바일은 여기에 **관리자 웹 접근(`hasAdminWebAccess`)** 까지 — 왼쪽 메뉴 줄과 화면 문(`gate.ts`)이 같은 함수 `canSeeMobileNavItem()`(`src/config/navigation.ts`, `integrations` 는 `MOBILE_ADMIN_WEB_ONLY_IDS`)을 써서 메뉴에 안 보이는 사람은 주소로 들어와도 막힌다(시험 `integrations-mobile-gate.test.ts`).
- 바꾸기 = **`integrations.manage`**. 없으면 목록 · 상태는 보이고 **단추가 없다**(「연결을 볼 수 있어요 …」 한 줄). 서버 액션이 다시 막는다(`forbidden`, `redirect()` 없음 — `getAdminSessionForApi()`).
- 비밀값(토큰 · 웹훅 주소 · 초대 코드)은 화면으로 오지 않는다. 웹훅은 끝 4자리만.

## 3. 목록

묶음 두 개, 줄마다 상태 점 + 낱말(`integrations.tone.*`: 연결됨 · 못 보냄 · 다시 연결 필요 · 안 보냄 · 연결 안 됨).

- **알림 보내기** — Slack 업무일지(`daily_report`) · 자동화 알림(회사의 `automation_destinations.channel_key` 마다 `automation.<key>` 자리 — 한 줄, 가장 나쁜 상태) · 운영 알림(`ops_alert`). 세 줄 모두 Slack 상세로 — 누른 줄만 선택(줄마다 `?item=slack&focus=daily|automation|ops`, 모바일 `/slack?focus=`, `focus` 없으면 Slack 줄은 칠하지 않음) · 상세는 그 알림의 채널 줄로 스크롤 + 옅게 잠깐 강조(`slackFocusTarget`).
- **예약 · 가격** — Beds24(연결 여러 개 중 가장 나쁜 상태) · PriceLabs(회색 「준비 중」, 눌리지 않음).
- (2026-12-08 확정 · 구현 전) 「알림 보내기」 묶음은 공급자 중립 「받는 곳」 목록 + 「받는 곳 더하기」로 바뀌고(§9 · §10), 「AI」 묶음이 더해진다(§12). 자동화 줄이 이미 있어야 보이는 지금 방식은 새 회사 막힘의 한쪽 원인(§9-1).
- 상태 계산은 순수 규칙 `src/lib/integrations/status-rules.ts`(시험 `integrations-status-rules.test.ts`).
- **못 읽음**: Slack · Beds24 상태 중 한쪽만 못 읽으면 그쪽 줄만 「불러오지 못함」(`tone.load_failed`, 회색 빈 점 — `rowTone()`) + 위에 「일부를 불러오지 못했어요」(`loadPartial`). 둘 다 못 읽으면 `loadFailed`. 「연결 안 됨」으로 잘못 보이지 않게 — PC · 모바일 같음.
- PriceLabs 줄은 흐리게(opacity) 하지 않고 회색 글자 `#6b6878`(대비 4.5:1).

## 4. Slack 상세

- 연결 안 됨 → 「Slack 연결하기」(GET `/api/integrations/slack/install`). 서버에 OAuth 설정이 없으면 웹훅 안내 한 줄.
- 앱이 지워짐(`needs_reconnect` · `error`) → 빨간 안내 + 「Slack 다시 연결」, 고른 채널은 그대로 남는다고 알린다.
- 연결됨 → 워크스페이스 이름 · 연결한 날(도쿄 날짜).
- **알림마다 채널**(업무일지 · 자동화 자리들 · 운영 알림): 채널 이름 + 상태, 「채널 고르기/바꾸기」 · 「시험 보내기」.
  - 채널 고르기: 검색 · 더 보기(커서) · 「보내지 않음」(null) · 새 채널 만들기(이름 · 비공개) → 만든 채널로 바로 지정. PC 는 줄 아래 펼침, 모바일은 공용 `BottomSheet`(X 없음).
  - 비공개 채널에 앱이 없음(`not_in_channel`) → `/invite @Foldy` 복사 + 「초대했어요 · 다시 확인」 + 「다른 채널」.
  - 보관됨 · 없어짐 → 「다른 채널 고르기」. 오류 → 「다시 확인」.
- **웹훅**(업무일지 · 운영 알림): 끝 4자리만 보임, 새 주소 저장 · 지우기(빈 값 저장).
- **끊기** → 가운데 확인 창 → `disconnectSlack()`(토큰 폐기는 best effort).
- 확인 창 · 어두운 막 · 토스트는 `createPortal(…, document.body)` 로 그린다(상세 칸 등장 움직임의 transform 이 `position: fixed` 를 칸 안에 가두는 것을 피함 — 막이 화면 전체, 폰 탭 바 · 상단 바 위까지 덮음). 등장 움직임은 채움(`both`) 없이 끝낸다.
- 자동화 알림 자리 이름: 아는 채널 KEY(`cleaning` · `cancel` · `same_day` · `failure` · `daily_report`)는 `slackAutomationNames` 낱말, 모르는 KEY 는 「N번 채널」(`slackAutomationChannelN`) — 날 KEY 를 화면에 내지 않는다.
- 결과는 토스트 한 줄(`useToastMotion`), 햅틱 `success` 는 서버가 성공을 돌려준 뒤에만. 액션 호출이 네트워크 등으로 던지면 「잠시 안 돼요」(`resultUnavailable`) 토스트 + 오류 햅틱 — 넣던 코드 · 주소는 지우지 않는다(성공했을 때만 비움). 실패 코드는 `forbidden` 만 「권한 없음」, 나머지는 `resultUnavailable`. 폰은 토스트가 하단 탭 바 위(공용 도크 높이 `--tabbar-h + 40px`). 바꾼 뒤 `router.refresh()`(태블릿 칸 안에서도 부모가 새로 읽음).

## 5. Beds24 상세

### 5-1. 처음 연결 — ① 코드 넣기 → ② 확인 → ③ 끝
- ① 초대 코드 만드는 법 4줄 + 코드 칸 → `connectBeds24({ purpose: "reservations" })`.
- ② 확인(실패만 이 단계에 머문다):
  - 권한 모자람 → **빠진 권한 줄만 빨갛게**(`BEDS24_SCOPE_LINES` 중 빠진 것) + 「새 코드 넣기」.
  - 24시간 지난 코드 · 다른 회사가 쓰는 계정(다른 회사 이름은 말하지 않음 + 개인정보 한 줄) · 잘못된 코드 · 잠시 안 됨 등.
- ③ 끝 → 「숙소 N곳 · 방 N개를 받았어요」, 일부만 보이면 안내(「N곳 중 M곳만 보여요」), 보이는 숙소 번호(읽기만), 「숙소 짝짓기는 다음 단계에서」 안내.

### 5-2. 연결 뒤
- 연결 표: 용도(예약 받기 · 기본 계정 / 손님 메시지 · 보조 계정) · 상태 · 연결한 날 · 숙소 · 방 수.
- **다시 연결** = 코드만 다시 넣어 같은 줄에 이어 붙임(`reconnectBeds24`). 다른 Beds24 계정의 코드면 `account_mismatch` 안내.
- **끊기** → 확인 창 → `disconnectBeds24`. **예약 연결은 손님 메시지 연결이 살아 있으면 막는다**(`guest_messages_first` — 시안의 「함께 멈춤」 대신 먼저 손님 메시지를 끊게 함). 이때 화면 확인 창은 끊기 단추 없이 안내만(「손님 메시지 연결을 먼저 끊어 주세요」 + 「닫기」 하나) — 서버도 같은 코드로 막는다.
  - 줄은 **지우지 않고 `disconnected` 로 남는다**(다시 연결 · 기록용 — CLAUDE.md §9 「기본은 실제 삭제」의 예외, 사용자 결정 2026-12-03 · 결정 로그). 그 연결의 refresh token 비밀은 **완전히 지운다**(Vault · `organization_secret_refs`, 되살리기 없음). 비밀은 줄이 아니라 (회사, 용도) 하나에 묶이므로(같은 용도 산 줄은 하나) 「이 용도 비밀 지우기」가 더 새로운 연결의 비밀을 지우지 않게 짠다. 순서: ① 토큰 T1 읽기(읽기 오류면 아무것도 안 바꾸고 「잠시 안 돼요」, 비어 있으면 지울 것 없음) → ② T1 이 있으면 비밀 지움(**실패하면 아무것도 안 바꾸고 「잠시 안 돼요」 — 줄이 「연결됨」으로 그대로 보여 다시 누르면 처음부터**) → ③ 줄 `disconnected` 표시(조건부 — 이미 끊긴 줄이면 그대로 성공) · 토큰 캐시 비움 → ④ 비밀을 다시 읽어 T2 가 있으면(②와 ③ 사이에 다시 연결이 끼어든 것) **같은 용도의 산 줄이 없을 때만** 지움(실패는 로그만) → ⑤ T1 · (지운) T2 를 Beds24 에서 폐기(같은 값은 한 번, best effort). ③ 이 실패하면 「잠시 안 돼요」 — 비밀은 이미 지워졌으니 T1 만 폐기하고, 다시 누르면 끊김으로 끝난다.
  - **보장**: 비밀 지우기가 실패하면 연결은 화면에 그대로 남아 다시 시도할 수 있다. 같은 용도의 더 새로운 산 연결이 가진 비밀은 끊기 · 다시 연결 정리 어느 쪽도 **지우지도 폐기하지도 않는다**.
  - 회사 웹훅 비밀(`beds24.webhook_secret`)은 회사 몫이라 **그 회사의 마지막 산 연결을 끊을 때만 지운다**(0-C-2a, 2026-12-03) — 다른 산 연결이 있으면(예: 손님 메시지만 끊기) 남겨 예약 웹훅이 계속 받는다. 지우기는 연결이 「끊김」으로 바뀐 **뒤에만**, 직전에 산 연결이 없는지 다시 보고 한다. 실패해도 끊기는 끝나고 로그만 남는다(산 연결이 없어 그 비밀로는 아무 배달도 못 받음). 비밀 만들기 · 연결 주소 보여 주기는 아래 「실시간 받기」.
  - 누가 끊었는지는 **아직 적지 않는다**(1차 한계 — 감사 기록은 2차).
  - 끊는 사이 같은 줄을 다시 연결하던 요청이 끝나면, 다시 연결 쪽이 줄을 한 번 더 읽어 끊겨 있으면 자기가 받은 새 토큰은 늘 폐기하고, 비밀은 **같은 용도의 산 줄이 없고 · 지금 비밀이 자기가 쓴 값일 때만** 지운 뒤 `unavailable` 로 끝낸다(끊김이 이긴다 — 시험 `beds24-integration-adapter.test.ts`).
- **실시간 받기(웹훅 설정, 2026-12-07)** — 연결 표 바로 아래 칸. 산 예약용 연결이 있을 때만 보인다(상태 `webhook`, 없으면 칸 없음). 비밀은 회사당 하나(`beds24.webhook_secret`), 주소는 예약용 연결 줄의 연결 주소(`/api/beds24/webhook/<연결 id>`, 앞부분은 설정값 `NEXT_PUBLIC_APP_URL` → `APP_BASE_URL` → Vercel 운영 주소, 없으면 경로만).
  - ① **설정 안 함**(「꺼짐」) — 한 줄 설명 + 「비밀값 만들기」(관리 권한 `integrations.manage` 없으면 「관리 권한이 있는 사람이 설정해요」 한 줄만).
  - ② **한 번만 보여 주기** — 만들기 성공(서버 확인 뒤 햅틱 success) 직후에만: 「지금 한 번만 보여요」 경고 · Beds24 칸 이름 그대로 세 줄(Booking Webhook URL · 헤더 이름 · 비밀값) 각각 복사(복사됨 체크 1.8초 · 화면 읽기 알림) · 「다 넣었어요」. 비밀값은 화면 상태에만 있고 저장 · 로그 · 상태 응답에 없다 — 떠나면 다시 볼 수 없다.
  - ③ **켜짐** — 「마지막 신호 n분 전」(없으면 「아직 신호 없음」) 요약 줄 → 「자세히」 펼치면 주소(줄여 보여 주고 복사) · 비밀값 `••••끝4자리` · 만든 날 · 만든 사람 · 요금 알림 안내 · 「비밀값 다시 만들기」(관리 권한만) → 가운데 확인 창(위험) → ②로.
  - 마지막 신호 = `organization_integrations.last_webhook_at`(마이그레이션 `202612070401`) — 연결 주소 웹훅이 인증을 통과한 배달마다 응답 뒤(`after`) 1분에 한 번까지 적는다. 적기가 실패해도 웹훅은 200 그대로. 비밀값을 다시 만든 때보다 앞선 신호는 예전 값으로 받은 것이라 버린다 → 「아직 신호 없음」(새 값이 Beds24 에 들어가 신호가 와야 다시 「n분 전」). 만들기 성공 직후 포커스는 ② 경고 문단으로(누른 버튼 · 확인 창이 사라지므로).
  - 오류(권한 · 없음 · 잠시 안 됨 · 복사 실패)는 토스트.
- 보이는 숙소 번호 목록(읽기만) + 「다음 단계에서 숙소 짝짓기」. 가짜 단추 없음.
- **연결 더하기** — 서버 스위치 `guestMessagesConnectEnabled`(env `BEDS24_GUEST_MESSAGES_CONNECT_ENABLED`) 가 켜졌고 손님 메시지 연결이 없을 때만. 선택 카드 둘(손님 메시지 · 예약 받기 「연결됨」 막힘, 글자는 세로로 꺾이지 않게) + 만드는 법 3줄 + 필요한 권한 3줄 + 코드 칸.
- **잠깐 기본 연결로 받기** — 손님 메시지 연결이 고장 나면 빨간 안내 + 켜기, 켜져 있으면 안내 + 끄기(`setBeds24GuestMessagesFallback`).
- 파트너 연결(토큰 방식)은 「준비 중」 한 줄.

## 6. 코드 위치

- 화면: `src/components/integrations/{integrations-list,slack-panel,beds24-panel,shared}.tsx` · `integrations.css`(PC 는 `.adm` 안, 모바일은 `.itg-m`).
- 모바일 화면 제목: 목록은 화면 안 큰 제목 `h1.itg-title[data-large-title]`(「연결」), 상세는 머리의 서비스 이름 `h2[data-large-title]` — 셸이 스크롤하면 위 줄 작은 제목으로 띄운다. 폰 목록 줄은 상태 낱말을 설명 줄 아래에 둔다(영어 · 일본어 줄바꿈 방지).
- 모바일 폭: 폰 한 단 · **폴드(≥600)** 는 세 화면 모두 `wide` + `integrations.css` 폴드 규칙(가운데 640px 읽기 칸 · 여백 28px · 줄 키 72px · 상세 머리 52px 로고) · **태블릿** 목록은 `SplitList` 목록 | 상세 칸 — 폴드 규칙은 화면 폭 기준이라 목록 칸에도 걸리므로 `.split-list[data-split="on"] .split-list__list` 덮어쓰기로 목록 칸은 폰 여백 · 줄 키(64px)로 되돌린다(상세 칸은 iframe 안 폭으로 다시 판단). 단추 · 상태 낱말 · 단계 · 카드 제목은 en/ja 에서 줄바꿈(`white-space: normal` · `overflow-wrap: anywhere`).
- 페이지: `src/app/admin/settings/integrations/page.tsx` · `src/app/mobile/settings/integrations/{page,slack/page,beds24/page,gate}.ts(x)` + `loading.tsx` 셋.
- 읽기: `src/lib/integrations/screen-data.ts`(server-only, 상태 + 자동화 자리 이름).
- 액션: Slack `src/actions/slack-integration.ts`(0-A-2 그대로 + 끊기) · Beds24 화면용 `src/actions/beds24-integration.ts`(상태 · 연결 · 다시 연결 · 대체 스위치 · 끊기 · 웹훅 비밀 만들기(0-C-2a) — 응답에 절대 주소 `webhookUrl`, 시험 `beds24-integration-actions.test.ts`). 실시간 받기 칸 `src/components/integrations/beds24-webhook.tsx` · 주소 `src/lib/beds24/webhook-url.ts` · 마지막 신호 적기 `src/lib/beds24/webhook-last-received.ts`(시험 `beds24-webhook-integration-route.test.ts` · 문구 `integrations-webhook-copy.test.ts`). 연결 상태 보기 `src/lib/beds24/integration-status.ts`, 공용 의존성 `integration-deps.ts`.
- 문구: `dictionary.integrations`(ko · ja · en) · 설정 탭 `admin.settings.white.tabIntegrations`.

## 7. 2차로 미룬 것

- 숙소 → 건물 짝짓기(지금은 숙소 번호만 보임).
- 50박 규칙 미리 끄기 안내.
- 가져오기(예약 · 숙소 쓰기).
- ~~웹훅 설정 단계 · 첫 신호~~ → 2026-12-07 「실시간 받기」로 구현(§5-2).
- 연결별 사용량(크레딧).
- 운영자 콘솔 줄.
- LINE WORKS 줄 · Slack 연결한 사람 이름 · 모바일에서 시작한 Slack 설치를 모바일로 돌려보내기.

## 8. 알려진 차이(우리 회사)

- 우리 회사(Haru)는 아직 env 토큰으로 돈다 — 이 화면에는 연결 줄이 없어서 Beds24 는 「연결 안 됨」으로 보인다(동작은 그대로). 연결 줄로 옮기는 일은 0-C-2.

---

## 9. 연결 ↔ 자동화 역할 나누기 (2026-12-08 확정 · ①안 · 구현 전)

### 9-1. 지금 문제

- **겹침** — 설정 › 연결의 「알림 보내기」 묶음과 운영 › 자동화의 받는 곳 칸이 같은 일(어느 Slack 채널로 보낼지)을 두 군데서 한다. 이름도 겹친다: Slack 자리 `daily_report`(업무일지) ↔ 자동화 일 `daily_report`(일일 운영 리포트) ↔ 자동화 채널 KEY `DAILY_REPORT`(자리 `automation.daily_report`).
- **실패 알림이 둘** — 자동화 일 `failure_alert`(받는 곳 = 자동화 채널)와 Slack 자리 `ops_alert`(자동화 실패 · 시스템 경보의 대신 받는 곳, 36 「점검 수정(2026-12-03)」 · 17a 「(나) (b)」)가 사실상 같은 「운영 알림」이다.
- **새 회사가 첫 자동화 채널을 못 만든다(막힘)** — 연결 목록의 자동화 줄은 그 회사 `automation_destinations.channel_key` 가 **이미 있을 때만** 생기고(`src/lib/integrations/screen-data.ts`), 자동화의 받는 곳 고르기는 **이미 있는 Slack 자리**(`organization_slack_targets` 의 `automation.*` · 웹훅 비밀 `slack.webhook.automation.*`)만 보여 준다(`listOrgAutomationChannels`, `src/lib/slack/destination.ts`). 빈 회사는 두 쪽 다 비어 있어 시작할 곳이 없다. env 채널(`SLACK_AUTOMATION_<KEY>_WEBHOOK_URL`)은 기본 회사만 쓴다. **팔기 전에 반드시 고친다.**

### 9-2. 나누는 규칙

| 자리 | 맡는 일 | 하지 않는 일 |
| --- | --- | --- |
| **설정 › 연결** | 어떤 서비스가 연결됐나(Slack · LINE WORKS · Telegram · Teams … · Beds24 · PriceLabs · AI) + **받는 곳 만들기**(서비스 + 채널 · 방). 「**받는 곳 더하기**」 단추는 여기에만 | 무엇을 언제 보낼지 |
| **운영 › 자동화** | 무엇을 · 언제 · 어떤 언어로 보낼지. 받는 곳은 연결에서 만든 것 중에서 **고르기만** | 채널 만들기 · 서비스 연결 |

- 자동화의 받는 곳 칸이 비어 있으면(빈 회사) 「연결에서 받는 곳 더하기」 바로 가기 한 줄(관리 권한 `integrations.manage` 가 없으면 「관리 권한이 있는 사람이 만들어요」 한 줄). 막힘은 이것으로 풀린다 — 받는 곳은 자동화 줄이 없어도 만들 수 있다.
- 연결 상세의 받는 곳 목록에는 「이 받는 곳을 쓰는 자동화」를 줄마다 보여 준다(읽기만, 누르면 자동화로).
- 받는 곳을 지우려 할 때 쓰는 자동화가 있으면 가운데 확인 창에 그 목록 + 「자동화에서 먼저 바꾸기」. 지우기는 실제 삭제(CLAUDE.md §9 기본).

### 9-3. 운영 알림 하나로 합치기

- 자동화 `failure_alert` 와 Slack 자리 `ops_alert` 를 **「운영 알림」 하나**로 합친다. 받는 곳은 하나의 받는 곳 고르기(§10), 보낼 일(자동화 실패 · 결과 모름 · 오늘 보내지 못함 · 시스템 경보)은 자동화 쪽 「운영 알림」 한 줄에서 켜고 끈다.
- 회사 운영 알림과 **플랫폼 경보**(Slack `install_conflict` · Beds24 연속 실패 3번 등 — 지금은 기본 회사 `ops_alert` 로 감, 17b)는 다르다. 플랫폼 경보는 0-G 운영자 콘솔이 생기면 그쪽으로 옮기고, 그때까지는 기본 회사의 운영 알림 받는 곳을 그대로 쓴다.
- 옮길 때: 이미 `failure_alert` 받는 곳이 있으면 그것, 없고 `ops_alert` 만 있으면 그것을 운영 알림 받는 곳으로(둘 다 있으면 `failure_alert` 우선 — 지금 실행기 순서와 같음, 36 「점검 수정」 「실패 알림 받는 곳 또는 `ops_alert`」).

### 9-4. `daily_report` 이름 나누기

- Slack 자리 `daily_report` = **업무일지 보내는 곳**(D11 자사 전용 기능, 새 회사 기본 꺼짐). 이름을 `work_journal`(예정)로 바꾸고 연결 화면에는 업무일지 기능이 켜진 회사에만 보인다.
- 자동화 일 `daily_report` = **일일 운영 리포트**. 화면 이름은 늘 「일일 운영 리포트」. 자동화 채널 KEY(`DAILY_REPORT` 등)는 공급자 중립 받는 곳(§10)으로 옮기면 없어진다. 일 키 자체(`automation_jobs.job_key` check)를 바꿀지는 구현 때 옮기기 비용을 보고 정한다(확인 필요).
- 비밀 이름(`slack.webhook.daily_report`)도 같이 옮긴다 — 옛 이름은 옮기기가 끝난 뒤 지운다.

### 9-5. 바꿀 옛 안내 (구현 때 할 일)

- 「채널은 Vercel 환경변수 `SLACK_AUTOMATION_<KEY>_WEBHOOK_URL` 로 늘린다」는 안내는 **바뀔 예정**이다. 받는 곳은 연결 화면에서 만든다.
  - 코드 문구: `src/lib/i18n.ts` 자동화 `settings.channelHint`(ko · ja · en 세 곳, 2026-12-08 기준 줄 1906 · 13198 · 24295) — **구현 할 일**(이번엔 문서만).
  - 문서: 36 「데이터」 표의 채널 줄 · 「구현」 · 「Slack 연결」 · 「시스템 경보」 · 「점검 수정」, 19 B-14.
- env 채널은 지금처럼 기본 회사 예비로만 남기고, 기본 회사가 연결 화면에서 받는 곳을 다 옮긴 뒤 지운다(따로 허락).

## 10. 받는 곳 = 서비스 + 채널 (공급자 중립, 2026-12-08 확정 · 구현 전)

- **받는 곳 하나 = 공급자(Slack · LINE WORKS · Telegram · Teams · Discord · 이메일 …) + 그 안의 채널 · 방 · 주소.** 같은 자동화를 Slack 에도, LINE WORKS 에도 보낼 수 있다(자동화 하나에 받는 곳 여러 개 — 지금 `automation_destinations` 가 이미 「자동화 × 받는 곳」 여러 줄).
- 보내는 쪽은 공급자를 모른다: 자동화 · 업무일지 · 운영 알림은 「받는 곳 id + 표준 메시지(제목 · 줄 · 링크 · 카드)」만 넘기고, 공급자 어댑터가 Slack Block Kit · LINE WORKS 카드 · Telegram 글 등으로 바꾼다. 카드를 못 그리는 곳은 글 모양(지금 `isCardRejection` 과 같은 원리).
- 언어는 지금처럼 받는 곳마다 ko · ja · en 체크(36 「메시지 언어」).
- 비밀(봇 토큰 · 웹훅 주소)은 **Vault 에만**, 표에는 참조만(문서 17 I4 · `organization_secret_refs`). 회사 id 는 세션에서만(I5).
- 표(**예정** — 이름 · 칸은 구현 때 `docs/engineering/04-data-model.md` · `05-rls-permissions.md` 에서 확정, 이번엔 데이터 모델 문서를 고치지 않음):
  - `notification_destinations`(예정) — 회사 · 공급자 · 연결 id(`organization_integrations`) · 보이는 이름 · 채널 id(또는 비밀 참조) · 상태(연결됨 · 못 보냄 · 다시 연결 필요 · 채널 없음 · 보관됨) · 마지막 보냄.
  - `automation_destinations` 은 `channel_key` 대신 받는 곳 id 를 가리키게(예정). `organization_slack_targets` 는 Slack 어댑터 안쪽 상세로 남거나 받는 곳 표로 합친다(구현 때 정함).
  - `organization_integrations.provider` 를 넓힌다(지금 slack · beds24 · pricelabs 3종, 0009) — line_works · telegram · teams · discord · email 등(예정).
- 상태 판정은 지금 `status-rules.ts` 처럼 순수 규칙 한 곳. 「연결 안 됨」과 「불러오지 못함」을 섞지 않는다(§3).

## 11. 서비스마다 최대 범위로 연동 (원칙, 2026-12-08 사용자)

> 사용자: 「연동 하나 할 수 있는 서드파티 만들 때마다 구조를 파악해서 최대한 넓은 범위로 연동 가능하도록 하자」.

1. **먼저 조사** — 연동을 짓기 전에 그 서비스의 공식 API 구조 · 권한(스코프) · 인증 방식 · 제한(심사 · 건당 요금 · 호출 한도)을 공식 문서로 읽고 부록 56a 에 표로 적는다. 확인 못 한 것은 「확인 필요」.
2. **허락되는 가장 넓은 범위로** — 읽기 · 쓰기 · 지우기 · 받기(웹훅 · 이벤트)를 서비스가 허락하는 만큼 모두 연결한다. 「지금 Foldy 기능이 쓰는 것만」으로 좁히지 않는다(나중에 기능을 붙일 때마다 고객에게 다시 연결해 달라고 하지 않으려고).
3. **위험한 쓰기 · 지우기는 회사 스위치 뒤에** — 예약 취소 · 지우기, 가격 · 재고 덮어쓰기, 메시지 지우기처럼 되돌릴 수 없는 쓰기는 회사별 설정으로 막고 **기본은 꺼짐**. 켜고 끄기는 `integrations.manage`, 서버에서 다시 확인.
4. **안 되는 것은 안 된다고 적는다** — 서비스가 열지 않는 것(예: 메신저 봇이 들어오기 전 대화 기록)은 부록 56a 와 화면 권한 표에 「서비스가 제공하지 않음」으로 적는다. 우회(화면 긁기 · 비공식 API)는 하지 않는다.
5. **권한 표 화면** — 연결 상세마다 **권한 표**(읽기 · 쓰기 · 지우기 · 받기) + 각 권한이 켜 주는 Foldy 기능. 회사 토큰에 권한이 빠졌으면(예: 쓰기 없이 만든 Beds24 초대 코드) 꺼진 기능과 고치는 법(「쓰기 권한을 켠 새 코드를 넣어 주세요」 + 만드는 법)을 보여 준다. 지금 Beds24 처음 연결의 「빠진 권한 줄만 빨갛게」(§5-1)를 연결 뒤에도 늘 보이게 넓힌 것.
6. 범위가 넓어도 **화면에 보이는 비밀은 끝 4자리까지**, 받은 개인정보는 기존 보관 · 가리기 규칙을 따른다(47 · 57).

## 12. AI 묶음 — A안 (2026-12-08 확정 · 구현 전)

- 결정 51-Q5 를 그대로 둔다: **Foldy 플랫폼 키가 기본**, 회사 키(BYOK)는 나중에 큰 고객용(9단계).
- 연결 목록에 「**AI**」 묶음 한 줄: 「Foldy 제공 · 설정 필요 없음」 + 이번 달 사용량 · 한도(51 §6-1 「사용량」 · 51-Q9 한도와 같은 숫자). 연결 · 끊기 단추 없음. 상세는 사용량 · 한도 · 「어떤 일에 AI 를 쓰나」(메시지 초안 · 번역 · 가격 등, 켜진 기능만).
- 모델은 **Foldy 가 일마다 고른다**(Claude · GPT · Gemini 중) — `src/lib/ai/providers/*` 어댑터 뒤(51 §5). 화면에 모델 고르기는 두지 않는다(회사가 모델을 고르게 할지는 플랜 값, 51 §5).
- BYOK 가 생기면 같은 줄에 「회사 키 쓰기」가 붙는다(그때 Vault · `ai_provider_credentials`, 51 §5).

### 12-1. AI 연동 두 방향 (2026-12-08 사용자 확정 · 순서 ② 먼저 → ①)

**② 회사의 AI 가 Foldy 를 부른다 — 원격 MCP 서버 (먼저, 읽기만부터)**
- Foldy 가 원격 MCP 서버를 연다. 회사가 쓰는 Claude(사용자 지정 커넥터) · ChatGPT(MCP 커넥터)가 Foldy 데이터를 읽고, 허락되면 일을 한다. Gemini 는 개발자 도구(Gemini CLI)만 원격 MCP 지원이 공식 문서로 확인됐고, Gemini API · ADK 와 일반 Gemini 앱은 확인 필요(근거 링크는 부록 56a 「원격 MCP」).
- 인증은 **그 사람의 Foldy 로그인으로 OAuth**. AI 가 닿는 범위 = 그 사람의 Foldy 역할 · 권한(알바는 알바 범위만). 서버 · RLS 에서 지키고 회사끼리 섞이지 않는다(문서 17 I5 — 회사 id 는 확인된 세션에서만).
- 최대 범위 원칙(§11) 그대로 — 읽기 · 쓰기 · 지우기 도구를 다 두되:
  - 회사별 스위치, **쓰기 · 지우기는 기본 꺼짐**;
  - AI 가 한 일은 모두 **전체 로그**(문서 57)에 누가 · 어느 AI 로 했는지 남김;
  - 되돌릴 수 없는 일(예약 취소 등)은 사람이 확인해야 실행;
  - 회사별 호출 한도.
- 화면: 연결 › AI 묶음에 줄 「Claude · ChatGPT 에 Foldy 연결하기」(연결 주소 · 켜진 도구 · 스위치 · 최근 호출).
- 51 의 `ExternalAgent` 자리(51-Q6) · 원칙 7 「머리는 외부, 지식은 Foldy 안」을 채우는 길. 모델 비용은 회사 AI 쪽이 내므로 **Foldy 의 모델 비용이 거의 없다** — 파는 데 내세울 점.
- 첫 도구(읽기만): 오늘 체크인 · 청소 배정 현황 · 예약 찾기 · 매출 요약. 쓰기 도구는 그 뒤.

**① Foldy 가 AI 를 부른다 — 「AI 에게 묻기 · 분석」 (그다음)**
- 질문 예: 이번 달 매출이 왜 줄었나 · 청소가 늦는 건물은 어디 · 다음 주 사람이 모자란 날은. 그리고 월간 자동 리포트 · 가격 제안.
- 플랫폼 키(A안), 회사별로 세고 한도. 회사 데이터는 그 회사 안에서만, 보내기 전 개인정보 가리기는 한 곳에서(진행표 22 §1-2 「(12-01 3차)」). 회사끼리 섞어 배우지 않는다(D10).

## 13. 넓히는 순서 (2026-12-08 확정 · 구현 전)

| 순서 | 무엇 | 쓰임 | 비고 |
| --- | --- | --- | --- |
| 1 | 공급자 중립 받는 곳(§10) + 연결 ↔ 자동화 겹침 정리(§9) · 막힘 고치기 | 바닥 | 팔기 전 필수 |
| 2 | Telegram · LINE WORKS · Microsoft Teams (+ 후보 Discord · 이메일) | 직원 · 운영 알림 | 같은 받는 곳 모델에 어댑터만 더함 |
| 3 | LINE 공식 계정 · WhatsApp | 손님 메시지 | 기존 `GuestMessageChannelAdapter`(`src/lib/guest-messages/types.ts`, 47)로. 템플릿 심사 · 건당 요금 있음(56a) |
| 4 | 카카오톡(알림톡 · 채널) | 손님 메시지 · 알림 | 비즈니스 채널 · 딜러사(공식 대행사) 계약 · 템플릿 심사가 필요(56a) |
| AI ② · ① | 원격 MCP 서버(읽기만 → 쓰기 도구) · 「AI 에게 묻기 · 분석」 | 회사 AI 에서 Foldy 쓰기 · Foldy 안 분석 | §12-1, 순서는 ② 먼저 |
| 후보 | freee · Money Forward(회계) · RemoteLOCK 같은 스마트 잠금(셀프 체크인 54 과 묶음) · Google Calendar | 데이터를 가진 서비스 | 순서 미정 |

- 이미 있는 Beds24 · Slack · PriceLabs 도 §11 원칙으로 다시 본다(빠진 권한 · 안 쓰는 받기 이벤트) — 56a 표 기준.
- Airbnb · Booking.com 직접 연동은 계획에 없다(D5 — Beds24 를 거쳐서만).

## 14. 남은 확인 · 결정 대기

- [?] **연결 로고 시안**(캔버스 DEMqix7P…) — 1안 · 2안 중 아직 안 고름. 시안은 지금 그대로 둔다.
- 서비스별 스코프 · 제한은 부록 56a 의 「확인 필요」 줄을 구현 전에 다시 확인(공식 문서가 바뀔 수 있음 — 조사일 2026-12-08).
- `automation_jobs.job_key` 의 `daily_report` 이름을 바꿀지(§9-4).
