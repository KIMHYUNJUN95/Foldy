# Foldy 직원 앱 (React Native · Expo)

R2-2 「앱 틀」까지 들어 있다: 로그인 → 앱 메뉴 · 탭 → 화면은 웹 화면을 앱 안에 띄움. 설계 기준은 `docs/planning/23a-rn-r2-design.md`.
화면을 하나씩 네이티브로 바꿀 때 고칠 곳은 `src/shell/nativeScreens.ts` 한 곳이다(지금은 비어 있어 모든 메뉴가 웹 화면으로 열린다).

## 설정 (빌드 때 넣는 값)

| 이름 | 내용 |
| --- | --- |
| `EXPO_PUBLIC_FOLDY_SERVER_URL` | Foldy 서버 주소. 출시 빌드는 `https://` 만 받는다(`http://` 는 개발 빌드에서만) |
| `EXPO_PUBLIC_SUPABASE_URL` · `EXPO_PUBLIC_SUPABASE_KEY` | 토큰 갱신에 쓰는 Supabase 주소와 공개 키(서비스 키는 절대 넣지 않는다) |
| `EXPO_PUBLIC_FOLDY_STORE_URL` | (선택) 「업데이트 필요」 화면의 스토어 버튼 주소. 없으면 버튼을 그리지 않는다 |

값이 빠지거나 틀리면 앱은 설정 오류 화면만 보여 준다(어느 값이 틀렸는지는 개발 빌드에서만 보인다). 스토어 주소는 `https://` 만 받는다. 회사 이름 · 주소는 코드에 없다.

로컬 서버로 볼 때는 `127.0.0.1` 이 아니라 **`localhost`** 를 쓴다(예: `http://localhost:3107`). `127.0.0.1` 이면 Next 개발 서버가 보는 주소와 달라 웹 로그아웃이
403 으로 막힌다. Android 가상 기기는 `adb reverse tcp:<포트> tcp:<포트>` 를 서버 · Supabase · Metro 포트마다 해 둔다.

## 구성

| 위치 | 내용 |
| --- | --- |
| `src/app/` | Expo Router 화면: `index`(갈 곳 정하기) · `login` · `main`(앱 틀) · `dev/chat`(대화 시험판 — 개발 빌드에만 들어가고 정식 번들에는 코드가 없다) |
| `src/core/` | 순수 로직(테스트 있음). 판정은 여기 한 곳씩: `session` 로그인 흐름 전체 · `vault` 로그인 한 덩어리 저장과 세대 · `refresh` 토큰 갱신(한 번에 하나, 옛 세대 결과는 버림) · `api` 호출과 제한 시간 · `parse` 서버 응답 모양 · `login` 로그인 결과 · `handoff` 웹 화면 로그인 넘기기 · `urls` 주소 종류 · `pageGuard` 새 창 · 파일 가로채기 · `promptReset` 앱을 켤 때 한 번 이름 · 카드 안내의 「나중에」 지우기 · `back` Android 뒤로 키 · `pane` 웹 화면이 죽었을 때 · `config` · `version` · `menu` · `layout` |
| `src/session/SessionProvider.tsx` | `core/session` 을 네이티브 저장소 · API · 화면에 이어 붙이기만 한다. 흐름은 여기에 쓰지 않는다 |
| `src/native/` | `tokenStore` 보안 저장소(`foldy.session` 한 줄에 사용자 · 회사 · 앱 토큰 · 웹 상태) · `refreshExchange` Supabase 갱신 · `webData` 웹 쿠키와 저장소 지우기 |
| `modules/foldy-web-data/` | 위 `webData` 의 네이티브 모듈(Swift · Kotlin). 고치면 앱을 다시 빌드해야 한다 |
| `src/login/` | 비밀번호 로그인 화면 · 캡차 웹 화면 |
| `src/shell/` | 앱 틀: 아래 탭(넓이 600 미만) · 왼쪽 레일 78(600~1247) · 사이드바 248(넓이 1248 · 높이 600 이상) · 메뉴 · 회사 바꾸기 · 로그아웃 확인. 레일 · 사이드바를 그리는 동안 웹 문서에 `data-staff-app-nav="rail"` 을 달아 웹 머리의 메뉴 · 알림 · 내 정보 단추를 숨긴다. 웹이 `modal { open }` 을 보내면 탭 바 · 레일 · 사이드바를 웹 시트 바탕과 같은 색으로 덮고 못 누르게 한다(`Dim.tsx`, 탭 바 높이는 그대로 · 새로 읽기 · 읽기 실패 · 로그아웃 · 회사 바꾸기 때 풀림). 배지는 웹이 보낸 값을 통째로 바꿔 들고 있는다(없는 키 = 0) |
| `src/web/` | 앱 안 웹 화면(`WebPane`) · 로그인 넘기기 전용 숨은 웹 화면(`HandoffView`). UA 표시는 `userAgentTag()` 하나(`FoldyStaff/x.y.z` — 시험으로 지킴). 키보드가 올라오면 웹 화면 칸을 키보드만큼 줄인다(`useKeyboardOverlap` — 머리가 밀려 올라가지 않고 입력 줄이 키보드 바로 위), iOS 키보드 위 보조 줄은 숨긴다. iOS 뒤로 손짓: 화면 왼쪽 끝 24px 은 웹 화면 자체 손짓(`allowsBackForwardNavigationGestures`), 그 안쪽은 웹의 밀어서 뒤로가 맡는다 |
| `src/i18n/` | 앱 문구 ko · ja · en(`messages.ts`) + 웹 사전에서 뽑은 문구(`webCopy.generated.ts`) |
| `src/pilot/` | R1 대화 화면 시험판(가짜 데이터) — 아래 「대화 화면 시험판」 |

- 메뉴 · 탭 · 회사 이름 · 권한은 서버 `/api/app/v1/me` 가 준 것만 그린다. 앱은 권한을 계산하지 않는다. 모르는 메뉴 id 는 기본 아이콘으로 그린다.
- 메뉴 이름과 로그인 문구는 웹 사전(`src/lib/i18n.ts`)에서 뽑는다. 웹 사전을 고치면 `npm run gen:copy` 로 다시 만든다 — 어긋나면 `npm test` 가 실패한다.
- 토큰은 로그 · 오류 글에 넣지 않는다. 웹 토큰은 웹 화면에 쿠키가 심기면 바로 지운다.
- 로그인 · 로그아웃 · 앱을 새로 깐 뒤 첫 실행에는 웹 쿠키 · 저장소 · 캐시 · 서비스 워커를 모두 지운다. 지우지 못하거나 8초 안에 끝나지 않으면 다음 사람을 들이지 않는다(다시 로그인하면 새로 지운다). 회사 바꾸기는 쿠키만 남기고, 지우지 못하면 새 회사 화면을 열지 않고 모두 지운 뒤 다시 로그인으로 간다
  (Android 는 쿠키를 속성째 들고 있다가 모두 지운 뒤 되돌린다 — `WebStorage.deleteAllData()` 는 서비스 워커와 그 캐시를 남긴다).
- 로그아웃은 서버 쪽 닫기(웹 3초 포함)를 6초로 묶고, 그 뒤 기기 것을 꼭 지운다.
- 안내 창은 `Alert` 대신 `src/ui/NoticeDialog.tsx`(알림) · `src/shell/ConfirmDialog.tsx`(확인)를 쓴다. 글자는 `src/ui/AppText.tsx`(기기 글자 크기 1.35배까지).
- 웹 화면은 우리 서버 주소만 앱 안에서 열고, 다른 주소와 PC 화면(`/admin` · `/ops`)은 기기 브라우저로 넘긴다. 웹이 보내는 신호는 `parseStaffWebMessage` 를 통과한 것만 쓴다.
- 아래 탭 가운데 단추는 메뉴 모양이고 메뉴를 연다(탭 편집은 저장 API 가 생긴 뒤).

## 손님 메시지 읽기 (R2-3) — 네이티브 화면, 시험용 스위치

`src/messages/` 가 손님 메시지 **읽기** 화면이다(목록 · 검색 · 대화 · 사진 · 예약 요약 · 자동 안내 기록 · 내부 메모 · 넘긴 일 표시 · 실시간). 답장 · 메모 쓰기 · 처리 끝 · 나중에 · 번역은 R2-4 이고,
그 전까지 화면에 누를 수 있는 쓰기 단추를 두지 않는다.

- **기본은 웹 화면이다.** `EXPO_PUBLIC_NATIVE_MESSAGES=1` 을 빌드(Metro) 때 넣어야만 메시지 탭 · 알림 · 링크가 네이티브 화면으로 열린다(`src/messages/switch.ts` → `src/shell/nativeScreens.ts`).
  스위치가 꺼진 정식 번들에는 화면 코드가 들어가지 않고, `npm run check:bundle` 이 표식(`native-messages-screen`)으로 확인한다. R2-4 가 끝나기 전에는 출시 빌드에 이 값을 넣지 않는다.
- 서버: `/api/app/v1/guest-messages`(목록 · `rows` · `search`(POST — 검색어를 주소 · 로그에 싣지 않는다) · 대화). 계약은 `src/core/contract.ts` 가 다시 내보낸다.
- 순수 로직(시험 있음): `inbox.ts`(목록 합치기 · 처리 끝 더 보기) · `thread.ts` · `body.ts`(본문 조각) · `live.ts`(신호 묶기 · `liveMaxKeys` 넘으면 전체 다시 읽기) · `realtime.ts`(구독 수명) ·
  `store.ts`(세대 규칙 — 늦게 온 응답 · 다른 회사 응답을 버린다) · `rows.ts` · `format.ts` · `switch.ts`. 화면은 `ui/`.
- 실시간: 응답의 `live` 만으로 비공개 채널을 구독하고(`src/native/realtimeClient.ts`, 앱 접근 토큰 `setAuth`), 토큰이 바뀌면 다시 `setAuth`, 붙을 때마다(처음 포함) · 앱이 앞으로 오면 따라잡는다.
  접근 토큰은 끝나기 90초 전에 세션의 갱신 한 줄(`ensureFresh`)로 미리 바꾸고, 채널이 끊기면 갱신을 확인한 뒤 1초 → 최대 30초 간격으로 다시 붙는다. 앱이 뒤에 있으면 돌지 않는다. 구독을 끝내면 소켓의 토큰도 지운다.
  회사 바꾸기 · 로그아웃 · 401 · 다시 읽기 403 은 **구독을 먼저 끊고** 메모리의 메시지를 비운다.
  갱신이 성공한 직후의 다음 예약은 60초 뒤부터다(`LIVE_REFRESH_MIN_GAP_MS`) — 기기 시계가 앞서 있거나 토큰 수명이 짧아도 1초마다 되풀이하지 않는다. 같은 막음이 `ensureFresh` 한 곳에도 있다
  (`ENSURE_MIN_GAP_MS` — 같은 토큰 세대를 60초 안에 다시 바꾸지 않는다). API 호출은 만료가 가까워도 미리 바꾸지 않고 401 을 받았을 때만 바로 갱신한다.
- 스스로 다시 읽기(`store.ts` `syncHeal`): **연결이 끊겨** 목록 · 대화를 못 읽었으면 2초 → 최대 30초 간격으로 다시 읽고, 닿으면 멈춘다(소켓은 살아 있는데 읽기만 실패한 경우 다음 신호가 올 때까지 멈춰 있던 문제).
  서버 오류는 자동으로 되풀이하지 않는다. 앱이 뒤에 있거나 화면을 나가면 돌지 않는다. 줄 다시 읽기가 성공했는데 목록이 「못 읽음」 상태면 목록 전체를 한 번 다시 읽는다.
- 대화 목록은 뒤집은 FlashList 이고 `maintainVisibleContentPosition`(`autoscrollToTopThreshold: 80`)으로 **위로 올려 읽는 중 새 메시지가 와도 자리를 지킨다**. 맨 아래에 있으면 새 메시지를 따라간다. R2-4 에서 입력 바 · 키보드를 붙일 때 이 설정과 함께 다시 본다.
- 다시 들어가기(`gate.ts`): 스토어가 비워졌는데 세션이 그대로 준비 상태면(회사 바꾸기가 거절 · 응답을 잃음, 401 뒤 조용한 갱신, 연결 문제) 화면이 보이는 동안 다시 채운다. 세션 결과별 상황표는 `__tests__/gate.test.ts`.
  로그아웃이 끝나기를 기다리는 동안(`session.ending`)과 회사 바꾸는 중에는 들어가지 않는다. 로그아웃이 중간에 실패해 세션이 남으면 다시 채운다. 알림 · 링크로 온 대화도 같은 문지기(`gate.open`)를 거친다.
- 건물 이름: `/me` 의 `buildingNames` 와 계약의 `localizeAppBuildingName()` 으로 **그릴 때만** 바꾼다(`places.ts` — 목록 줄 · 대화 머리 · 예약 시트 · 건물 고르기 · 검색 결과). 거르기로 보내는 값은 기준 이름 그대로다.
- 폰 머리: 메뉴 · 알림(숫자는 웹 화면이 알려 준 값) · 내 정보 — 웹 머리와 같은 자리. 알림 · 내 정보는 앱 안 웹 화면으로 연다. 레일 · 사이드바가 있으면 거기에 있어 숨긴다.
- 「메시지 | 피드백」 탭 줄: 서버가 `/me` 메뉴의 `tabs` 로 둘 이상 줄 때만 보인다(웹과 같은 권한). 피드백은 웹 화면으로 열고, 거기서 「메시지」를 누르면 네이티브 화면으로 돌아온다(`nativeInboxFor`).
- **「받는 통로 멈춤」 경고는 R2-4 로 미룬다** — 쓰기 단추(다시 연결)가 딸려 있어 읽기 화면에는 두지 않는다.
- 시각은 웹 손님 메시지와 같이 도쿄 기준으로 고정이다(`format.ts`). 웹이 회사 시간대로 바뀌면 같이 바꾼다.
- **메시지 본문 · 손님 정보는 메모리에만 둔다**(기기 저장소 · 로그에 남기지 않는다).
- 사진은 `expo-image` 의 **메모리 전용 캐시**로 그린다(`src/native/photoCache.ts` — 작게 보기 · 크게 보기 모두, 기기 디스크에 남기지 않는다). 스토어가 비워질 때마다(로그아웃 · 회사 바꾸기 · 401 · 403) 메모리 캐시도 버린다.
- 사진 크게 보기는 좌우 넘기기만 있다(웹과 같다 — 두 손가락 확대는 없다). 예약 시트는 바탕 누르기 · 뒤로 · 화면 읽기의 닫기 동작으로 닫는다(끌어 내려 닫기는 공용 `Overlay` 에 아직 없다).
- 사진: `mediaExpiresAt` 이 지나면 대화를 다시 읽고, 그림을 못 불러오면 한 번만 다시 읽은 뒤 웹과 같은 대체 모양(「사진을 불러오지 못했어요」 + 원본 열기)을 보여 준다.
- 폰 · 폴드는 목록 위에 대화가 밀려 들어오고(iOS 왼쪽 가장자리 쓸기 · Android 뒤로), 태블릿(기기 넓이 1000 · 높이 600 이상 — 웹의 태블릿 기준과 같다. 앱 틀이 레일인 1000~1247 도 든다)은 목록 | 대화 두 칸이다(`splitAt`).

## 아직 안 되는 것 (R2-5 전에 할 일)

- **파일 저장(엑셀 등 blob 내려받기)과 빈 창에 그리는 PDF(급여).** 지금은 가로채서 「앱에서는 아직 열 수 없어요」 안내를 띄운다. 웹이 파일을 앱에 넘기는 신호와 앱의 저장 · 공유가 필요하다.
- **옛 Android WebView 의 서비스 워커.** `DELETE_BROWSING_DATA` 를 지원하지 않는 WebView 에서는 쿠키 · localStorage · IndexedDB · HTTP 캐시만 지워지고 서비스 워커와 그 캐시는
  남는다(지우는 공개 API 가 없다). 웹이 새 앱에서 서비스 워커를 등록하지 않는 것에 기댄다.
- **신호를 보낸 틀 구분.** react-native-webview 14.0.1 은 맨 위 문서인지 알려 주지 않는다. 다른 출처의 틀은 막지만, 같은 출처 iframe 은 웹(`src/lib/staff-app.ts` `isTopFrame`)이 보내지 않는 것에 기댄다.

## 실행

```bash
cd apps/staff
EXPO_PUBLIC_FOLDY_SERVER_URL=... EXPO_PUBLIC_SUPABASE_URL=... EXPO_PUBLIC_SUPABASE_KEY=... npx expo start --dev-client
```

`app.json`(권한 문구 · 플러그인), 네이티브 패키지, `modules/` 를 바꾼 뒤에는 `npx expo prebuild` 와 앱 다시 빌드가 필요하다.
**`modules/foldy-web-data` 가 들어가기 전에 만든 개발용 앱은 켜자마자 `Cannot find native module 'FoldyWebData'` 로 멈춘다 — 개발용 앱을 다시 빌드한다**(`npm run ios` · `npm run android`).
개발 빌드에서 대화 시험판은 `foldy-staff-pilot://dev/chat` 으로 연다(출시 빌드에서는 첫 화면으로 돌아간다).

## 검사

```bash
npm run lint
npm run typecheck
npm test             # 순수 로직 + 웹 사전 · 웹 저장 키와 어긋남 검사
npm run check:bundle # 정식 번들(iOS · Android)에 대화 시험판 · 네이티브 메시지 화면이 없는지. 위 설정 값이 없어도 된다
npx expo export --platform ios --output-dir <임시 폴더>
npx expo export --platform android --output-dir <임시 폴더>
```

---

# 대화 화면 시험판 (R1)

## 무엇을 확인하나

질문은 하나다. **실제 iPhone 에서 키보드가 열릴 때와 닫힐 때, 키보드 · 입력 바 · 메시지가 한 덩어리로 움직이고 튀지 않는가?**

지금 앱(웹을 웹뷰에 띄운 것)은 키보드가 닫힐 때 네이티브 입력칸을 웹 입력 바로 바꿔 끼우느라 내용이 한 프레임 튀고, 입력 바가 없는 프레임이 생긴다.
이 시험판은 손님 메시지 대화 화면 **하나만** React Native 로 만들어 같은 장면을 잰다.

- 데이터는 전부 가짜다(실제 회사 · 숙소 · 손님 이름 없음). 네트워크를 쓰지 않는다. 「보내기」는 화면 안 목록에만 더한다.
- 입력 바는 **하나뿐이고 항상 떠 있으며**, 포커스 때문에 높이가 바뀌지 않는다(글 줄 수로만 바뀐다).
- 문제를 가리는 지연 · 타이머 · 손으로 맞춘 애니메이션 곡선은 없다. 타이머는 측정용 자동 조작(`src/pilot/selfDrive/`)에만 있다.
- 앱 식별자 `app.foldy.staff.pilot` 은 **시험판 전용**이다. 정식 앱의 중립 식별자는 아직 정하지 않았다.

## 구성

| 파일 | 내용 |
| --- | --- |
| `src/pilot/ui/ChatScreen.tsx` | 화면 조립: `KeyboardGestureArea` 안에 목록 · 「최신 메시지로」 · 입력 바(`KeyboardStickyView`) |
| `src/pilot/scroll/` | 순수 계산: 「맨 끝」 판정(`스크롤 + inset`) · 보낸 뒤 이동 시점 |
| `src/pilot/ui/MessageList.tsx` | 뒤집힌 `FlashList` — 왜 뒤집었는지 주석에 적음 |
| `src/pilot/ui/ChatScrollView.tsx` | `KeyboardChatScrollView` 를 감싼, 바뀌지 않는 `renderScrollComponent` |
| `src/pilot/ui/Composer.tsx` | 입력 바(내부 메모 켜기 · 1~6줄 입력 · 보내기) |
| `src/pilot/i18n/dictionary.ts` | 화면 문구 ko · ja · en (한 파일) |
| `src/pilot/data/` | 가짜 메시지 300개 · 날짜 구분 · 묶음 규칙 |
| `src/pilot/selfDrive/` | 측정용 실행 주소 해석 + 자동 조작(빌드 때 켠 경우에만, 그 주소로 열었을 때 동작) |
| `src/pilot/__tests__/` | 순수 로직 테스트(node 기본 테스트 러너) |

쓰는 라이브러리: react-native-keyboard-controller 1.22 · reanimated 4 · @shopify/flash-list 2 · safe-area-context · expo-haptics.

## 실행

```bash
cd apps/staff
npx expo start --dev-client      # 이미 깔린 시험판 앱이 이 서버에 붙는다
```

네이티브 프로젝트(`ios/` · `android/`)를 다시 만들거나 패키지를 더할 때는 담당자와 먼저 맞춘다.
앱 아이콘(`assets/icon.png`)은 Expo 기본 그림 그대로인 **임시 아이콘**이다. 정식 아이콘이 정해지면 바꾼다.

화면 넓이별 모습: 폰 = 한 열 · 600 이상 = 가운데 760 열 · 1000 이상(높이 600 이상) = 왼쪽 가짜 목록 + 대화.
머리줄의 `KO / JA / EN` 은 세 언어 레이아웃을 바로 바꿔 보기 위한 시험판 전용 전환이다(처음 값은 기기 언어).

## 검사

```bash
npm run lint         # eslint-config-expo(react-hooks 포함) — 이 폴더의 eslint.config.js
npm run typecheck    # 앱 코드(tsconfig.json, node 타입 없음) + 테스트(tsconfig.test.json, node 타입)
npm test             # 순수 로직 테스트
npx expo export --platform ios --output-dir <임시 폴더>      # 번들이 만들어지는지만 확인
```

## Reanimated 설정 하나 (`DISABLE_COMMIT_PAUSING_MECHANISM`)

`package.json` 의 `reanimated.staticFeatureFlags.DISABLE_COMMIT_PAUSING_MECHANISM` 을 `true` 로 켜 두었다.

- **이유**: 키보드가 열리는 바로 그 순간 React 화면 갱신이 겹치면, 입력 바가 키보드보다 먼저 한 프레임에 313pt 튀었다.
  시뮬레이터에서 측정 주소 `busy=1`(아래)로 재현: 설정을 끄면 10번 중 10번, 켜면 10번 중 0번.
- **무엇을 끄는가**: Reanimated 는 React Native 쪽 화면 갱신(commit)이 들어오면 자기 쪽 commit 을 잠시 멈춘다
  (`UpdatesRegistryManager::pauseReanimatedCommits`). 이 설정은 그 멈춤을 없앤다.
- **대가**(`node_modules/react-native-reanimated/Common/cpp/reanimated/Fabric/ReanimatedCommitHook.cpp` 101~110줄 주석):
  멈춤은 「Reanimated 가 올리려는 화면 트리에 React Native 의 새 변경이 아직 안 들어 있을 수 있어서」 넣은 것이고,
  멈추지 않으면 **React Native 쪽 commit 이 애니메이션이 끝날 때까지 밀릴 수 있다**고 적혀 있다(원문 "very bad").
  즉 이 설정을 켜면 애니메이션이 도는 동안 일반 화면 갱신(새 메시지 표시 등)이 늦게 보일 위험을 진다.
  이 시험판 화면에서 그런 지연이 실제로 생기는지는 아직 재지 않았다 — 화면이 늘어나면 다시 확인한다.
- **바꾸려면**: 빌드 때 정해지는 값이라 `package.json` 을 고친 뒤 `pod install` 과 앱 다시 빌드가 필요하다(JS 만 다시 불러서는 안 바뀐다).

## 측정용 자동 조작

자동 조작은 **빌드(번들) 때 켠 경우에만** 들어간다. 켜지 않은 빌드는 주소 리스너조차 돌지 않아 아래 주소가 아무 일도 하지 않는다.

```bash
EXPO_PUBLIC_PILOT_SELF_DRIVE=1 npx expo start --dev-client     # 개발 서버로 볼 때
EXPO_PUBLIC_PILOT_SELF_DRIVE=1 npx expo run:ios                 # 번들을 넣어 빌드할 때(담당자)
```

값은 번들을 만들 때 코드에 박히므로, 바꾼 뒤에는 개발 서버를 다시 켜야 한다(안 바뀌면 `--clear`).

켠 빌드의 앱이 **켜져 있는 상태에서** 아래 주소를 열면 입력칸을 `n` 번 열고 닫는다. 이 모드에서는 마지막 말풍선이 초록(`#00c800`)이라 녹화 프레임에서 위치를 따라가기 쉽다.

```bash
xcrun simctl openurl booted "foldy-staff-pilot://run?at=end&lines=1&n=10"
```

| 값 | 뜻 | 기본 |
| --- | --- | --- |
| `at` | `end` = 맨 아래에서 · `old` = 옛 메시지를 읽는 위치에서 | `end` |
| `lines` | 입력칸에 미리 넣을 줄 수(1 = 빈 칸, 최대 6) | `1` |
| `n` | 열고 닫기 반복 횟수(1~50) | `10` |
| `hold` | 열린 · 닫힌 상태를 유지하는 시간 ms(100~5000). 줄이면 「닫히는 중 다시 열기」 | `900` |
| `busy` | `1` 이면 측정하는 동안 16ms 마다 React 화면 갱신을 일으킨다(키보드 움직임과 갱신이 겹치는 상황 재현) | 꺼짐 |

- 시작 · 끝에 `[pilot-run] start …` · `[pilot-run] done` 로그가 남는다.
- 한 번 켠 초록 표시 · `busy` 는 앱을 다시 켤 때까지 남는다. 그 주소로 열지 않으면 자동 조작 · 초록 표시 · `busy` 는 전혀 동작하지 않는다.
- 실제 기기에서는 사파리 주소창이나 메모 앱 링크로 같은 주소를 연다.

## 통과 기준

아래 네 장면을 **각각 10번씩** 반복해, 녹화를 프레임 단위로 본다.

| 장면 | 주소 |
| --- | --- |
| 맨 아래에서 | `…://run?at=end&lines=1&n=10` |
| 옛 메시지를 읽는 중 | `…://run?at=old&lines=1&n=10` |
| 여러 줄 초안 | `…://run?at=end&lines=4&n=10` |
| 닫히는 중 다시 열기 | `…://run?at=end&lines=1&n=10&hold=250` |

1. **입력 바가 없는 프레임 0개.**
2. **내용이 한 프레임 튀는 일 0번**(초록 말풍선과 입력 바 윗선의 간격이 움직이는 내내 같아야 한다. 「옛 메시지」 장면에서는 내용이 제자리에 있어야 한다).

여기에 손으로 확인할 것:

- 메시지 영역을 누르면 닫힘
- 끌어내려 닫기: 손가락을 따라오고, 입력 바 · 「최신 메시지로」 단추가 닫힌 자리보다 아래로 내려가지 않음
- 끌어내려 닫은 직후 다시 열기
- 끌기는 손가락이 **키보드 윗선**에 닿을 때부터 따라오는 것이 정상(`KeyboardGestureArea` 에 offset 을 주면 닫을 때 입력 바가 약 50pt 내려갔다 돌아와서 뺐다)
- 키보드를 연 채 올려 읽으면 「최신 메시지로」 단추가 뜨고, 그 상태에서 보내면(한 줄 · 여러 줄 초안 모두) 보낸 말풍선이 입력 바 바로 위에 보임
- 닫아도 초안이 남음 · 6줄에서 입력칸이 더 커지지 않음 · 글자 크기 최대(1.35배에서 멈춤) · 세 언어

### 「맨 끝」 판정이 두 가지인 이유

- **화면의 판정**(단추 · 보낸 뒤 이동): `스크롤 + 위쪽 inset ≤ 20` (`src/pilot/scroll/atEnd.ts`). 키보드가 열려 있으면 끝은 `-inset` 이다.
- **라이브러리의 판정**(키보드 · 입력 바가 움직일 때 내용을 같이 옮길지, `whenAtEnd`): 뒤집힌 목록에서는 `스크롤 ≤ 20` 뿐이라
  키보드가 열린 채 약 300pt 올려 읽은 곳까지도 「끝」으로 본다. 소스(`useChatKeyboard/index.ios.ts` 의 `onStart`)로 따져 보면
  그 구간에서 키보드를 닫을 때 스크롤 위치가 키보드 높이만큼 같이 옮겨져(`스크롤 + 키보드 높이`) 읽던 줄이 입력 바와의 간격을 지킨 채
  함께 내려오고, 그보다 더 올려 읽던 중이면 스크롤 위치가 그대로라 읽던 줄이 화면에서 제자리에 있다. 어느 쪽도 읽던 줄이 화면 밖으로
  나가지 않아 고치지 않았다(기기에서 눈으로 확인할 항목).

## 시험판에 없는 것

- 옛 메시지를 읽는 중에 새 메시지가 **들어올 때** 보던 위치 지키기(목록의 `maintainVisibleContentPosition` 을 꺼 두었다 — 이유는 `MessageList.tsx` 주석). 실제 화면으로 옮길 때 따로 정한다.
- 서버 · 로그인 · 알림 · 사진 첨부 · 번역 · 답변 추천.
- Android 확인(구성은 공통이지만 이번 질문은 iPhone 이다).
