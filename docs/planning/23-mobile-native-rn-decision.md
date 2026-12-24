# 23. 모바일 앱을 React Native(Expo)로 — 결정 · 시점 · 기술 · 바뀌는 일

> 상태: **결정 확정(2026-12-08 사용자) · 2026-12-22 CS 대화 화면 시험판(R1-CS) 시작 · 12-23 iPhone 합격, R2 는 사용자 확인 대기.** 시험판은 `apps/staff`, 가짜 대화만 쓴다.
> **2026-12-22 순서 변경(사용자 결정)**: ① 0단계 끝을 기다리지 않고 **CS(손님 메시지)부터** 네이티브로 옮긴다 ② 앱은 하나 — 아직 안 옮긴 화면은 새 앱 안에서 지금 웹 화면으로 보여 준다. 자세한 내용 §4-1. 아래 본문의 「0단계 끝 확인 직후」와 어긋나면 §4-1 이 우선한다.
> 이 문서는 2026-10-06 「앱 껍데기는 Capacitor — RN/Expo 로 다시 짓지 않는다」(01 결정 로그)를 **뒤집는** 결정의 기준 문서다.
> 진행은 진행표 `22-pms-productization-workflow.md` 「모바일 네이티브 갈래(RN)」에서 관리한다. 계획이 바뀌면 이 문서 · 22 · 50 §9 를 같은 작업에서 고친다.

## 0. 한 줄 요약

직원용 모바일 앱(`/mobile/*`)을 **React Native(Expo)** 로 다시 짓는다. **Swift · Kotlin 은 꼭 필요한 곳(위젯 · 백그라운드 위치 등)에만** 끼운다.
관리자 웹(`/admin`) · 손님 체크인 웹(`apps/checkin`) · 체크인 태블릿(`apps/checkin-kiosk`, Kotlin) · 서버(Next.js · Supabase)는 그대로다.
**시작은 PMS 제품화 「0단계 끝 확인」 직후**, 1 · 2단계 서버 작업과 나란히 간다. 그때까지는 지금 규칙(CLAUDE.md §3 웹 모바일 셸 등)이 그대로 유효하다.

---

## 1. 결정 (2026-12-08 사용자)

1. 모바일은 **체감(네이티브 느낌) + 기능(위젯 · 위치 · 백그라운드 위치 · 푸시)** 둘 다 때문에 네이티브가 필요하다.
2. 방식 = **React Native(Expo)**, 「정말 써야 할 때만 Swift · Kotlin」.
3. 시점 = **0단계 끝 확인 직후** 시작(§4). 0단계 안에 남은 웹 모바일 화면(0-B 회사 바꾸기 · 0-G G5 승인 화면 · 0-H · 0-I 연결 화면)은 **웹으로 그대로 만든다**(작아서 나중에 옮김).
4. `/mobile` 웹 = **RN 시작 때 동결(버그 · 보안 · 법적 필수만, 새 기능 없음) → RN 이 같은 기능을 갖추면 은퇴.** 웹과 앱 두 벌을 오래 같이 키우지 않는다(10-06 에 RN 을 거절한 이유가 「같은 화면 두 번」이었으므로 그 기간을 최소로).
5. 당시 커밋 전이던(지금은 모두 커밋됨) 웹 모바일 다듬기 묶음(06 맨 위 2026-12-01 unslop 줄들)은 **이미 만든 것만 검사 · 커밋해서 마무리**하고, 새 웹 모바일 다듬기는 시작하지 않는다.
6. 규칙 문서(CLAUDE.md 규칙 6 · §3 · `src/actions` 규칙, 05 · 21, 16 모바일 내비, 에이전트 정의)는 **RN 바닥(§4 R2)을 시작할 때** 한 번에 바꾼다. 그 전에 미리 바꾸면 0단계 웹 작업이 기준을 잃는다.

## 2. 왜 10-06 결정을 뒤집나

10-06 근거는 「RN 으로 다시 지으면 같은 화면을 두 번 만든다 · 웹 배포가 곧 앱 갱신」이었다. 그 사이 바뀐 것:

| 10-06 전제 | 지금 |
| --- | --- |
| 앱 = 웹을 띄우는 껍데기로 충분 | 사용자 요구: 위젯 · 백그라운드 위치 · 네이티브 체감. 위젯 · 백그라운드 위치는 Capacitor 로도 Swift/Kotlin 확장으로 되지만, **화면 체감**(스크롤 · 제스처 · 전환 · 시트 · 키보드)은 웹뷰 우회책(17 N1~N20, 스와이프 뒤로가기 직접 구현 등 약 6,600줄)으로 계속 메워야 한다 |
| 우리 회사 전용 | **판매 제품(규칙 11)** — 경쟁사 Guesty(웹 감싸기 → 하이브리드 → RN), Hostaway(RN)가 이미 네이티브. 「웹을 감싼 앱」 심사 거절(4.2) 위험도 판매 앱에선 더 큼 |
| 두 번 짓기 비용이 큼 | AI 개발 속도(최근 한 달 커밋 211개 · `src` 약 16.6만 줄 추가)로 전체 이식 3~5개월 추정, 첫 앱 4~6주. 순수 TS 로직 약 7.7만 줄은 그대로 공유 |
| 웹 배포 = 앱 갱신 | EAS Update(OTA)로 JS 는 스토어 없이 갱신 가능 |

**뒤집어도 남는 비용(받아들임):** 서버 액션을 부를 수 없어 HTTP API 약 280~330개가 필요(가장 큰 비용), 웹 → 앱 동결 기간 동안 두 벌, 스토어 심사 · 버전 관리.

## 3. 범위

| 무엇 | 결정 |
| --- | --- |
| 직원 모바일 `/mobile/*` (82화면) | **RN 으로 다시 짓기** |
| 관리자 웹 `/admin/*` · 관리자 PWA · Windows Store(17 W) | 그대로 (Next.js) — 데스크톱 · 다운로드 사이트는 §12 |
| 손님 체크인 사전 등록 웹 `apps/checkin` | 그대로 (손님은 앱을 깔지 않음) |
| 체크인 태블릿 `apps/checkin-kiosk` (Kotlin) | 그대로 — 이번 범위 밖 |
| 집주인 화면 `/portal`(2단계, 문서 52) | 반응형 웹 그대로 |
| 공개 페이지 `/legal/*` · `/support` · 계정 삭제 안내 | 그대로 (스토어 필수 링크) |
| 서버 · DB · RLS · 크론 · 웹훅 | 그대로 + **API 층 추가** |
| Capacitor 앱(`capacitor.config.ts` · `src/components/native/*` · `src/lib/native/*` · `@capacitor/*` 12 · `@capgo/*` 2) | RN 앱이 스토어에 나가면 은퇴. 그 전까지 지금처럼 동작 |

## 4. 시점 · 순서

```
[지금] 0-G(G1 검사 → G2 → G3 → G4 → G5) → 0-B · 0-C · 0-F 마무리 · 0-D · 0-H · 0-I → 0단계 끝 확인
                                                                              │
                                     ┌────────────────────────────────────────┴───────────────┐
                                     │ 1 · 2단계 서버 작업(기존 흐름)                         │ RN 갈래(새 작업 트리)
                                     │                                                        R1 → R2 → R3 → R4 → R5
```

| 단계 | 내용 | 끝나는 조건 | 추정 |
| --- | --- | --- | --- |
| **R0 준비(지금 ~ 0단계 끝)** | 코드 없음. 0-G · 0단계 설계에 §9 「API 가 쓸 수 있게」 원칙만 지킴. RN 상세 설계 문서(API 방식 · 인증 · 모노레포)는 0-G 가 운영에 나간 뒤 써도 됨 | 0단계 끝 확인 통과 | — |
| **R1 시험판** | 빈 Expo 앱에 ① iOS · Android 홈 위젯(오늘 청소 · 체크인 수) ② 백그라운드 위치 · 지오펜스(근무 시간만 · **개발자 기기 · 시험 계정만** — 직원 기기는 §6-2 법무 선행 뒤) ③ 판매 캘린더 한 화면 성능 ④ Supabase 로그인(이메일) | 세 가지가 실기기에서 됨 → 계속. 안 되면 이 문서를 다시 결정 | 1주 |
| **R2 바닥** | 모노레포 `packages/`(타입 · i18n · 순수 lib) · API 층 + Bearer 인증 · 네이티브 Google/Apple 로그인 · 앱 셸(탭 · FAB · 시트 · 폰/폴드/태블릿) · 규칙 문서 전환(§7) | 로그인 → 홈까지 RN, 두 회사 시험 통과 | 2~3주 |
| **R3 첫 앱** | 근태(위치) · 홈 · 위젯 · 푸시(알림 일괄과 함께) + 아직 안 옮긴 화면은 웹 임베드(Expo DOM 컴포넌트) | TestFlight · Play 내부 테스트로 우리 회사 직원 사용 | 2~3주 |
| **R4 화면 이식** | 남은 화면을 기능 묶음별로. **1단계 이후 새 모바일 화면(AI 넘긴 일 대기함 · KB 등)은 RN 에서만 만든다** | 웹 임베드 0 | 2~3개월 |
| **R5 웹 은퇴** | `/mobile` 웹을 안내 화면으로 바꾸고 Capacitor 앱 은퇴. 대체 수단 기간(앱 못 까는 직원 · 시범 고객)은 그때 정함 | `/mobile` 웹 코드 제거 | — |

- 스토어 공개 제출은 그대로 **9단계**. 비공개 배포(TestFlight · 내부 테스트)는 R3 부터.
- 1 · 2단계의 **서버** 작업은 RN 과 나란히 간다. 1단계 모바일 화면은 R3(RN 셸)이 나온 뒤 RN 으로 만든다 — 그 사이 그 화면이 꼭 필요하면 PC 화면으로 먼저.

### 4-1. CS 먼저 (2026-12-22 사용자 결정)

**왜**: iOS 1.0 빌드 8의 손님 메시지에서 키보드를 닫을 때 끊긴다. 시뮬레이터 측정(빌드 8 소스 그대로)에서 닫기 17번 모두 네이티브 편집기가 키보드보다 먼저 사라지고 웹 답장창으로 바뀌었다. 맨 아래를 보던 14번은 대화가 한 프레임에 524pt 뛰었다. 실기기에서는 아직 재현하지 않았다. 웹 화면과 네이티브 입력창을 바꿔 끼우는 구조가 남는 한 비슷한 문제가 되풀이되므로, 대화와 입력창을 모두 네이티브로 만든다.

| 순서 | 내용 | 넘어가는 조건 |
| --- | --- | --- |
| **R1-CS 시험판** (iPhone 합격 2026-12-23) | `apps/staff` 에 대화 화면 하나, 가짜 대화. 서버 · 로그인 · 고객 데이터 없음. 시험용 앱 id 라 지금 Foldy 앱을 덮지 않는다 | 실기기에서 맨 아래 · 이전 대화 · 여러 줄 · 빠른 재열기 각 10번 — 입력창이 없는 프레임 0, 한 프레임에 대화가 튀는 일 0 |
| **R2 바닥** | 로그인 · 회사 선택 · 탭 · 웹 화면 넣기(앱 로그인 한 번으로 웹도 열림) · 메시지 API | 두 회사 시험 통과. **시작 전 사용자 확인** |
| **R3-CS** | 메시지 목록 · 대화 · 답장 · 메모 · 사진 · 번역 · AI 답장 도움 · 예약 정보 → 이어서 넘긴 일 · 답변 후보 | TestFlight · Play 내부 테스트 |
| 그 뒤 | 근태 · 홈 · 위젯 · 푸시, 나머지 화면(원래 R1 의 위젯 · 백그라운드 위치 시험도 여기로) | §4 의 R3 · R4 조건 |

- 기술: `react-native-keyboard-controller`(`KeyboardChatScrollView` · `KeyboardStickyView`) · Reanimated · FlashList. 버전은 Expo SDK 가 맞춰 주는 것을 쓴다.
- 손님 메시지 모바일 웹은 R3-CS 를 시작할 때 동결한다(버그 · 보안만). 그 전까지, 그리고 다른 `/mobile` 화면은 지금 규칙 그대로다.
- **시뮬레이터 결과(2026-12-22, iPhone 15 Pro Max · iOS 27.0)**: 맨 아래 · 이전 대화 · 네 줄 입력 · 닫히는 중 재열기 · 화면 갱신이 계속 겹치는 조건, 각 10번 — 입력창 없는 프레임 0, 대화가 튄 프레임 0. **실기기 합격(2026-12-23)**: 사용자가 iPhone 15 Pro Max(iOS 27.2.1)에서 직접 써 보고 「아주 잘돼」로 판정했다 — 손으로 써 본 판정이고 프레임을 잰 것은 아니다. Android · 폴드 폭 · 큰 글자 · 회전은 미확인.
- 시험 중 알게 된 것(R3-CS 가 이어받음): ① 키보드가 열리는 순간 React 갱신이 겹치면 입력창이 먼저 튄다 → Reanimated `DISABLE_COMMIT_PAUSING_MECHANISM` 필요 ② `KeyboardGestureArea` 에 offset 을 주면 끌어 닫을 때 입력창이 약 50pt 지나친다 → 주지 않는다 ③ 「맨 끝」 판정은 키보드 높이를 더해 직접 계산한다 ④ iOS 에 지원 언어(ko · ja · en)를 등록해야 기기 언어를 따른다. 자세한 내용은 `apps/staff/README.md`.
- R2 상세 설계 초안: [23a](./23a-rn-r2-design.md)(2026-12-23 확정). CS 다음 화면도 0단계 끝을 기다리지 않고 안정된 화면부터 한 화면씩 이어서 옮긴다(23a §8-7).
- 시험판이 불합격이면 R2 로 가지 않고 방법을 다시 정한다.
- **정식 앱 id = `app.foldy.staff` · 이름 「Foldy」(2026-12-24 사용자 확정).** 스토어에 등록한 뒤에는 바꿀 수 없다. `app.foldy.staff.pilot` 은 개발용으로 남긴다 — 한 휴대폰에 둘 다 깔 수 있다.

## 5. `/mobile` 웹 정책 (사용자 결정 4)

| 기간 | `/mobile` 웹 |
| --- | --- |
| 지금 ~ 0단계 끝 | 평소대로. 0단계 화면은 웹으로 만들고 규칙(§3 · 3폭 × 3언어) 그대로 |
| R2 시작 ~ RN 동등 | **동결**: 버그 · 보안 · 법적 필수 · 0-G 같은 권한 변화 반영만. 새 기능 · 다듬기 없음 |
| RN 동등 뒤 | **은퇴**: 안내 화면 + 앱 설치 링크. 근태 QR 링크(`/mobile/attendance`)는 앱 링크(Universal Links · App Links)로 앱을 열고, 앱이 없으면 안내 |

## 6. 기술 선택

| 영역 | 선택 | 메모 |
| --- | --- | --- |
| 앱 틀 | **Expo SDK 58**(2026-10, RN 0.88 · New Architecture) + **Expo Router**(네이티브 탭) | 개발 빌드(dev client), Expo Go 아님 |
| 빌드 · 배포 | **EAS Build · EAS Update(OTA)** · EAS Submit | 요금: 무료(빌드 월 15+15 · OTA 1,000명) → Starter $19 → Production $199. 맥 로컬 빌드로 비용 줄이기 가능 |
| 네이티브 확장 | **Expo Modules API**(Swift · Kotlin) · config plugin | 「정말 필요할 때만」 |
| 위젯 · 라이브 액티비티 | **expo-widgets**(iOS 위젯 · Live Activities, SDK 58 부터 Android 홈 위젯) | 위젯은 따로 도는 런타임(훅 · import 없음) — 데이터는 App Group / 공유 저장소로 넘김. 모자라면 SwiftUI · Glance 직접 |
| 위치 | **expo-location + expo-task-manager**(백그라운드 · 지오펜스) | iOS 지오펜스 20개 · Android 100개, Android 는 앱 강제 종료 뒤 멈춤. 모자라면 유료 Transistorsoft(가격 확인 필요) |
| 푸시 | **expo-notifications**(APNs · FCM) | 기기 토큰 표 + RLS 새로. 알림 일괄 방침대로 R3 에서 한 번에 |
| 화면 · 움직임 | **React Native Reanimated** · **Gesture Handler** · **FlashList** · 네이티브 시트 | 모션 규칙(메모 · 문서 16)은 그대로, 구현만 RN |
| 웹 화면 임시로 넣기 | **Expo DOM 컴포넌트**(`"use dom"`) | R3 ~ R4 이식 기간만 |
| DB · 로그인 | **supabase-js** + 토큰은 **expo-secure-store** | 읽기 대부분이 서비스 롤 서버 코드라 **앱이 DB 에 직접 붙지 않고 API 로**(§6-1) |
| 소셜 로그인 | 네이티브 **Google · Apple** → `signInWithIdToken` | Apple 로그인은 iOS 심사 필수(17 C3). Turnstile 대신 **App Attest · Play Integrity** 또는 서버 로그인 대리 + 잠금(202612020005) |
| 오프라인 | **expo-sqlite** 먼저, 필요하면 **PowerSync**(Supabase 안내 있음) | 범위는 R2 설계에서(02 「MVP 완전 오프라인 아님」 다시 결정) |
| API | Next.js **Route Handler** + 타입 공유(tRPC 또는 oRPC 중 R2 설계에서), **Bearer JWT** | §6-1 |
| 공유 코드 | 모노레포 **`packages/`**: DB 타입 · zod 스키마 · i18n 사전(ko · ja · en) · 순수 lib(`tokyo-date` · `calendar-lanes` · 급여 계산 등) | `apps/checkin` 은 일부러 공유 안 하는 방침 그대로 |
| 입력 검증 | **Zod 4** | 웹 · API · 앱 같은 스키마 |
| AI 기능 | **Vercel AI SDK**(서버) + 앱은 스트리밍 응답 받기 | 자동 메시지 등은 서버에서 — 앱 종류와 무관 |
| 오류 수집 | 지금 `/api/client-errors` 를 앱판으로(또는 Sentry RN — 도입은 따로 결정) | 17 H11~H13 대체 |
| 화면 시험 | **Maestro**(흐름) + Jest/RNTL(컴포넌트) | 3폭 × 3언어 캡처 방식은 R2 에서 |
| 실시간 | Supabase Realtime(RLS 기반 채널) 또는 API 신호 — R2 설계 | 지금 웹과 같은 회사 거르기 규칙 |
| 통화(셀프 체크인 직원 호출) | LiveKit RN SDK, 앱을 닫아도 울리기는 CallKit · PushKit(VoIP) 여부를 R3 전에 결정 | 문서 46 §7 |

### 6-1. API 층 원칙 (0-G 와 겹치는 곳 — 지금부터 지킴)

- 권한 판정은 **서버 함수 한 곳**에서 하고, 쿠키 세션(웹 서버 액션)과 Bearer 토큰(앱 API)이 **같은 함수**를 부른다. 두 곳에 권한 검사를 두지 않는다.
- 0-G 가 만드는 회사 권한(`has_capability` · `platformOperator` 분리 · 비상 접근 읽기 전용), 0-B 회사 바꾸기, 0-F 선택 회사(`x-foldy-org` · `selected_organization_ids()`)를 API 가 그대로 따른다 — **새 규칙을 만들지 않는다.**
- 그래서 0-G · 0단계 구현에서 권한 · 회사 판정을 `cookies()` · `redirect()` 같은 웹 전용 API 에 묶지 않고, 세션 객체를 받는 순수 함수로 두는 쪽을 고른다(이미 `getAdminSessionForApi()` 가 그 모양).
- 따른 곳: **알림 설정 · 푸시 기기 · 알림함**(2026-12-15) — `src/lib/notifications/session-gate.ts` · `settings-core.ts` · `push-devices-core.ts` · `inbox-core.ts`, 서버 액션은 껍데기(기록: 24 「기록」).
- core 는 **받은 세션을 그대로 믿는다** → 앱 API(Bearer)는 세션을 `getCurrentAppSession` 과 같은 규칙(활성 멤버십으로 회사 결정, `supportMode` · `capabilities` · `orgTier` 채움)으로 만들고, 입력값으로 회사 id 를 받아 조립하지 않는다. 회사 판정 순수 헬퍼는 `src/lib/session-context.ts`(`hasOrganizationContext`, next/* 없음).
- 전체 로그(57)에 남는 「누가 · 어디서」는 API 호출도 똑같이 남긴다(앱 · 버전 표시).
- 회사별 기능 스위치(D11 · `organization_settings`) · 요금제 한도는 API 응답에 실어 앱 메뉴가 서버를 따른다.

### 6-2. 빈틈 확인에서 나온 것 (2026-12-08, origin/main 기준 — R2 설계가 꼭 다룸)

| # | 지금 | RN 에서 할 일 |
| --- | --- | --- |
| 1 | **실시간** = 신호를 받으면 `router.refresh()`(`src/components/shared/live-refresh.tsx`, `/mobile` 21파일). 회사 거르기는 Realtime 필터 `organization_id=eq.` + 브라우저 거르기(`src/lib/live-sources.ts`), `x-foldy-org` 는 Realtime · Storage 에 안 실림(engineering 17:229). 손님 메시지는 private broadcast + `realtime.messages` RLS | Realtime 은 **신호 전용 직접 구독 + API 다시 읽기**. `live-sources` 거르기는 `packages/` 로 |
| 2 | **사진 올리기**는 브라우저가 Storage 에 직접(`org/type/id/uuid` 경로 · Storage RLS · 실패 시 지우기, `request-image-upload.ts`), 압축은 DOM canvas(컴포넌트 안), 보기는 `/api/request-images/*` 등이 **쿠키 세션만** 보고 서명 주소로 302 | 압축 `expo-image-manipulator`(HEIC 포함). 보기 라우트는 Bearer 도 받거나 서명 주소 JSON API. 5장 한도 · 경로 규칙은 `packages/` 공용(CLAUDE.md §8 그대로) |
| 3 | **전체 로그(57)** IP 는 `x-forwarded-for` 첫 값(`activity-log.ts`), 로그인 잠금은 `x-vercel-forwarded-for` 먼저(`client-ip.ts`) — 서로 다름. 기기 칸은 User-Agent(앱이면 `okhttp` · `CFNetwork`). 로그 남기기가 `app/mobile` 액션 15곳에 흩어짐 | 로그를 도메인 함수 쪽으로 내리거나 API 층에서 반드시 남김. 머리말 `X-Foldy-Client: ios/1.2.3` 로 기기 칸. IP 도우미 하나로 |
| 4 | **로그인 잠금 · Turnstile** 은 우리 서버 액션(`auth/actions.ts`, `auth-attempt-limit.ts`). 회사 선택은 사람마다(`profiles.last_used_organization_id`), `x-foldy-org` 없으면 「소속 회사 전부」 | **앱은 anon 키로 `signInWithPassword` 를 직접 부르지 않는다** — 우리 API 로 로그인(잠금 · 기기 확인) 뒤 토큰. **앱은 PostgREST 를 직접 쓰지 않고 API 만**(Realtime 신호 · Storage 올리기만 예외, RLS 전제). 2단계 인증(TOTP · aal2)도 앱 로그인이 지원 |
| 5 | **메뉴 가리기 · 회사 기능 스위치**가 웹 설정 파일(`src/config/navigation.ts` `canSeeMobileNavItem` · `MOBILE_ADMIN_WEB_ONLY_IDS` · `LEGACY_BOTTOM_TAB_IDS`, `src/lib/features.ts`) | 서버가 **메뉴 목록을 API 로** 내려줌(앱이 판정을 따로 만들지 않음). 하단 탭 id 는 같은 값(`profiles.bottom_nav_tabs`) |
| 6 | **알림 · Slack 링크**가 웹 주소로 저장(`notifications.href` = `/mobile/tasks/…` 등, Slack 「Foldy 에서 열기」 = `/go/reservation/[id]` → 폰이면 `/mobile`, `surface-routing.ts`). 푸시 패키지 없음 | 웹 주소 → 앱 화면 표를 `packages/` 에. `/mobile` 은퇴 뒤 예전 줄 · 폰 브라우저 행선지 결정. Universal Links · `assetlinks.json`(`public/.well-known` 없음) 새로 |
| 7 | **시험 · CI**: vitest 563개 중 32개가 모바일 · 셸 참조, e2e 없음. CI = vitest + Capacitor `ios-build-check.yml` · `ios-testflight.yml`(`cap sync ios`) | jest/RNTL + Maestro + EAS 작업 흐름. TestFlight 작업 흐름 갈아타는 시점 = R3 |
| 8 | **82화면 밖의 직원 웹 화면**: `/onboarding` · `/auth` · `/account`(신분증 포함) · `/notifications` · `/announcements` · `/go` · `/support` · `/offline` | R2 ~ R4 이식 범위에 넣음(`/support` · `/legal/*` 공개 페이지는 웹 유지) |
| 9 | PC 콘솔 **모바일 미리보기**가 `/mobile` 을 iframe 으로(`mobile-preview.tsx`, `admin-shell.tsx`) · `appendUserAgent: "StayOpsApp"` 로 앱 판정 13곳 | ~~미리보기~~ 는 0-J J6a(2026-12-14)에서 삭제 끝(`mobile-preview.tsx` · 버튼). `admin/calendar/page.tsx` 의 모바일 주소 만들기(`buildMobileCalendarHref`)도 같이 삭제 — 그 페이지에 `/mobile` 코드는 남지 않았다. 앱 판정(`appendUserAgent`) 13곳은 R5 은퇴 때 정리 |
| 10 | **서버 액션 모양**: `src/app/mobile` 액션 10파일이 `redirect()`, 12파일이 FormData | API 로 낼 때 결과를 돌려주는 순수 함수로(§6-1 과 같은 방향) |
| 11 | **사전** `src/lib/i18n.ts` 1.7MB 한 덩어리 · 함수 항목 약 366개 · `useBuildingName` 은 React 컨텍스트 훅 | 언어별 · 영역별로 쪼개 `packages/`, 함수 항목은 `{name}` 자리표시로, 건물 이름 현지화는 순수 함수로 |
| 12 | **앱 id** `com.harutokyo.foldy`(회사 이름 — 규칙 11 위반, 22 Q8 「바꾼다」 확정) | RN 앱은 **R2 에서 처음부터 중립 id** 로 등록(스토어 등록 전 마지막 기회). Capacitor 앱과 다른 앱이 되므로 R5 이행 안내 필요 |

**법무 · 개인정보 — R1 백그라운드 위치 시험 전 선행 조건:** 지금 처리방침 3개 언어(`src/lib/legal-content.ts` 78 · 189 · 300 줄 근처)와 iOS 권한 문구(`ios/App/App/Info.plist`)가 「백그라운드에서 위치를 추적하지 않습니다」라고 약속한다. 실제 직원 기기에서 백그라운드 위치를 켜기 전에 ① 방침 개정 · APPI 이용 목적 통지 · 다시 동의 ② 회사 설정(기본 꺼짐) · 근무 시간만 · 보관 기간 ③ Google Play 백그라운드 위치 신고(영상) · iOS PrivacyInfo · 데이터 보안 양식 다시 제출. R1 시험판은 **개발자 기기 · 시험 계정만**으로 한다. 계정 삭제(`src/app/account/actions.ts` · `/legal/account-deletion`)는 앱 안에서 닿게만 하면 5.1.1(v) 그대로 충족.

**결제:** 구독 결제(50 · 9단계 Stripe)는 웹에서만 — 앱 안에는 가입 · 가격 · 결제 화면을 두지 않는다(Apple 3.1.1).

## 7. RN 시작(R2) 때 바꿀 규칙 · 문서

| 대상 | 바뀌는 것 |
| --- | --- |
| `CLAUDE.md` 규칙 6 · 「Ask before changing」 · 스택 줄 · §3 · `src/actions` 규칙 · 고위험 영역 · 파이프라인 「화면 3폭」 | PWA-first → 「직원 앱 = RN, 관리자 = 웹」. §3 은 「무엇」(흰 크롬 · 보라 #7A52E6 · 탭 + FAB · 시트 · 접근성 1.35×)과 「어떻게」(RN 컴포넌트)로 나눠 다시 씀. 공유 로직 = API + `packages/` |
| `docs/planning/21-claude-rules-detail.md` · `05-ai-collaboration-rules.md` | 위와 같이. 화면 확인 = 시뮬레이터 · 에뮬레이터 + Maestro |
| `docs/product/16-mobile-navigation.md` | RN 셸 명세로 다시 씀(웹 판은 은퇴 때 보관) |
| `docs/engineering/02` · `03` · `07` | 아키텍처(모노레포 · API) · 배포(EAS) · 환경(앱 env · 서명) |
| `.claude/agents/mobile-shell-and-ios-pwa-reviewer.md` 외 mobile 을 말하는 에이전트 | RN 셸 리뷰어 새로(웹 판은 동결 기간만 유지) |
| 메모리 노트 | `simulator-app-port-3000` · `mobile-no-scrollbar` · `pwa-status-bar-keep-default` · `mobile-preview-in-simulator` · `app-release-goal` · `domain-migration-pending` · `checkin-staff-call-no-interim` 고치기. 규칙(구분선 · 모션 · 선택 표시 등)은 그대로 |

## 8. 앱 출시 계획(17)에 미치는 영향

| 17 항목 | 처리 |
| --- | --- |
| 방향 「앱 껍데기 = Capacitor」 | 이 문서로 바뀜(17 맨 위에 표시) |
| B1 · B2 · B3(Capacitor 빌드 · 로그인 다리 · 웹뷰 보정) | RN 에서 새로 — R2 |
| N1 ~ N20(웹뷰 우회책) | 대부분 **필요 없어짐**. N12 뒤로 스와이프 = RN 내비게이션, N19 아이콘 바로가기 = 유지(RN), N20 사전 나누기 = `packages/` i18n |
| H1 · H2 · H4 · H8 | 필요 없어짐. **H3**(최소 빌드) = EAS Update + 스토어 최소 버전 강제로 다시 |
| H10 서명 | 유지(EAS credentials) · H11 ~ H13 오류 수집 = 앱판으로 · **H15** 문서 스캐너 · 화면 가리기 = RN 에서 새로(VisionKit · ML Kit), 19 E 심사 위험 다시 평가 |
| C1 주소 교체 | `capacitor.config` 대신 앱 API 기본 주소 |
| C2 앱 링크 · C3 Apple 로그인 · C4 서명 · C6 권한 문구 · 개인정보 신고 · C7 ~ C9 | 유지(RN 에서). C6 신고는 SDK 목록 · 위치(백그라운드) 포함해 다시 씀 |
| C5 네이티브 푸시 | 유지 — expo-notifications, 알림 일괄과 R3 에서 |
| D2 「웹 감싼 앱」(4.2) 대비 | 대부분 필요 없어짐 |
| W1 ~ W6 관리자 Windows Store | 그대로 |
| A2 Apple · A3 Google 계정 | **시점 다시 정함** — 시험판(R1)에서 위젯(App Group)을 실기기로 보려면 Apple 유료 계정이 필요할 수 있음. 시뮬레이터만이면 R3(TestFlight) 직전 |

## 9. 0단계를 진행하는 세션(pms-plan · pms-build)에 주는 것

- **지금 일은 바뀌지 않는다.** 0-G G1 검사 → G2 → G3 → G4 → G5, 0단계 나머지, 0단계 끝 확인 순서 그대로.
- G5 승인 화면 · 0-B · 0-H · 0-I 연결 화면의 **모바일 판은 웹으로** 만든다(지금 규칙 그대로).
- 권한 · 회사 판정은 §6-1 원칙대로 — 웹 전용 API 에 묶지 않는 쪽. 새로 만드는 일은 아니고, 고를 때의 기준이다.
- 0단계 끝 확인 체크에 「RN 갈래 시작 준비(planning/23 R1)」 한 줄이 생겼다(22).
- **1 ~ 4단계 설계 문서에 잡힌 새 `/mobile` 웹 화면**은 그 단계를 열 때 RN 으로 바꿔 적는다(지금 문서는 고치지 않음 — 각 단계 「시작 전 상세 설계」에서): `/mobile/handoffs`(51 §9 근처) · `/mobile/ops/calendar` AI 가격(53) · `/mobile/checkin`(54) · `/mobile/settings/integrations`(56). RN 셸(R3)이 아직이면 PC 화면 먼저.
- 집주인 포털 `/portal`(52)은 **RN 범위 아님** — 폰까지 덮는 반응형 웹 그대로. Slack 설치처럼 바깥 사이트를 거치는 흐름은 RN 에서 인앱 브라우저 → 앱으로 돌아오기(56).
- 동결에 걸리는 지금 작업 트리: `ko-unify`(`/mobile` 45파일 · 안 푸시 커밋 9) · `pms-0g1`(모바일 18파일, 0-G 본작업) · `pms-0c3-ui`(모바일 · 셸 8파일). **모두 RN 시작 전이라 평소대로 마무리** — 동결은 R2 부터다.

## 10. 열린 질문 (R2 설계 때 정함)

1. API 방식: Route Handler 직접 vs tRPC · oRPC, 버전 관리 · 호환 기간(앱은 옛 버전이 남음)
2. 앱이 Supabase 에 직접 붙는 곳(실시간 · 저장소 업로드)을 어디까지 허용할지 — RLS 전제
3. 근태 「기억된 기기」(`attendance_trusted_devices`, 웹 쿠키)와 앱 기기 토큰의 관계 · Wi-Fi 확인 다시 열지
4. 백그라운드 위치: 회사별 스위치(기본 꺼짐) · 근무 시간만 · 보관 기간 · 동의 화면 · APPI · 노동 문제 · 스토어 설명 영상
5. 오프라인 범위
6. 직원 호출 VoIP(CallKit) 여부
7. 폴드 · 태블릿: RN 태블릿 화면 vs 관리자 웹(H8 「앱이 관리 콘솔을 열지 않음」 유지?)
8. 대체 수단(`/mobile` 웹) 은퇴 날짜
9. 비용: EAS 요금제, Apple · Google 계정 시점, 실기기(iPhone 1 · Android 1 — 사용자 준비)
10. 회사 선택을 기기마다 따로 둘지(지금은 사람마다 `profiles.last_used_organization_id` — 앱에서 바꾸면 웹도 바뀜)
11. ~~중립 앱 id · 앱 이름~~ — 2026-12-24 확정: `app.foldy.staff` · Foldy
12. `/mobile` 은퇴 뒤 예전 알림 주소 · Slack 「Foldy 에서 열기」 · PC 모바일 미리보기 처리

## 12. 대시보드 · 다운로드 사이트 (2026-12-09 사용자 결정)

- **대시보드(`/admin/*`)는 웹(Next.js)으로 유지한다.** RN 데스크톱(react-native-windows · macos) · Flutter · Swift 로 다시 짓지 않는다. 큰 표 · 판매 캘린더 · 엑셀/PDF 내보내기 · 여러 창은 웹이 가장 잘 맞고, 웹 배포 한 번이 모든 고객 갱신이다. 대시보드 기능 추가는 지금처럼 계속 웹으로.
- **순서: 모바일(RN) 완료 뒤.** 다운로드 사이트 · 데스크톱 앱 일은 RN 직원 앱이 스토어에 나간 뒤(R4 끝 · 22 9단계 스토어 공개 무렵) 시작한다 — 사이트에 올릴 App Store · Google Play 링크가 그때 생긴다. 0단계 · RN 갈래를 막지 않는다.
- **1단계 — 다운로드 사이트 + 설치형 웹(PWA):** 공개 사이트의 다운로드 화면에 ① 직원 앱 App Store · Google Play ② Windows 대시보드 Microsoft Store(17 W, 이미 게시) ③ 「브라우저에 설치」 버튼(Mac · Windows — Chrome · Edge 설치, Mac Safari 「Dock에 추가」 안내). 비용 0 · 서명 없음 · 갱신 자동.
- **2단계 — 필요가 생기면 Electron:** 설치 파일(.dmg · .exe)을 요구하는 고객, 메뉴 막대 · 트레이 알림 배지, 여러 창, 오프라인 같은 요구가 실제로 나오면 Electron 으로 지금 웹을 감싼 앱을 만들어 사이트에서 직접 내려받게 한다(Mac 서명 · 공증은 Apple 개발자 계정 — RN 앱과 같은 계정). 화면은 다시 짓지 않는다.
  - **Tauri 대신 Electron 인 이유:** Tauri 는 Mac 에서 Safari 엔진(WebKit)이라 Chrome 기준으로 확인하는 대시보드(판매 캘린더 · 공용 날짜 피커 3종 · 내보내기)가 Mac 에서만 어긋날 수 있다. Electron 은 모든 컴퓨터가 같은 Chrome 엔진이고, 이미 게시된 Windows Store 앱(Edge)과도 같다. 앱 크기(약 100~200MB)는 사무실 PC 에서 문제가 아니라고 봤다. 2026-10-15 「맥은 Tauri」 · 05 「Electron 은 쓰지 않는다」를 이 결정으로 바꾼다.
- **같이 할 일(시점 무관 — 5단계 중립 앱 id 와 함께):** Microsoft Store 게시자가 개인 계정(표시 이름 Haru_95 · 패키지 이름 `Haru95.FoldyAdmin`) → 판매 제품이면 중립 회사 계정으로 옮김 · 새 도메인 뒤 패키지 다시 제출(17 W6) · 결제는 사이트(웹)에서만, 앱 안에는 없음(Apple 3.1.1).
- **iPad · 태블릿에서 대시보드:** 열린 질문(§10)으로 — 웹(Safari)으로 쓸지, RN 앱에 태블릿 관리자 화면을 넣을지 R2 설계 때 정한다.

## 11. 근거 (2026-12-08 조사)

- 모바일 화면 82개(`src/app/mobile` 18,838줄), 모바일 전용 컴포넌트 142파일 46,753줄 + 관리자와 공유 58파일 18,235줄 → 다시 그릴 화면 코드 약 6.5만 줄
- 모바일이 부르는 서버 액션 281개(61파일), 서버에서 읽는 화면 80개 → API 약 280 ~ 330개
- 순수 TS lib 약 299파일 7.7만 줄 공유 가능 · 서버 전용 lib 210파일 5.86만 줄
- 웹이 네이티브를 흉내 내는 코드: 스와이프 뒤로 7파일 1,675줄 + 셸 등 약 6,653줄 · `BottomSheet` 105파일에서 사용
- 개발 맥: M5 Pro 48GB · Xcode 27.2 · Android SDK 있음 — 충분. 실기기 2대 필요
- 사용자가 직접 할 일: Apple · Google 결제 · 2단계 인증, APNs 키 · 서명, 실기기 시험, Play 백그라운드 위치 영상, 스토어 제출 승인, 디자인 · 정책 확인
