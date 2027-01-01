# Mobile Navigation

## Esc 와 입력기 (2026-12-24)

입력기 변환 중 Esc(변환 취소)는 `src/lib/ime-escape-guard.ts` 가 공용으로 막는다 — 새 시트 · 창은 `isComposing` 을 따로 보지 않아도 된다. 뒤로 가기가 코드로 보내는 Esc 는 그대로 전달된다.

## 직원 앱(React Native) 안 웹 화면 (2026-12-23 · R2-2 · 커밋 전)

새 직원 앱은 아직 옮기지 않은 화면을 앱 안 웹 화면(WebView)으로 보여 준다. 앱이 붙이는 `FoldyStaff/x.y.z` UA 가 있을 때만 아래가 적용되고, **브라우저 · PWA · 지금 Capacitor 앱(`StayOpsApp`)은 전과 완전히 같다.** UA 는 모양에만 쓰고 권한 · 로그인 판정에는 쓰지 않는다. 신호 계약은 `src/lib/app-api/contract/web-bridge.ts`, 설계는 `docs/planning/23a-rn-r2-design.md` §6.

- **판정:** 루트 레이아웃이 요청 UA 를 읽어 `<html data-staff-app>` 과 `StaffAppProvider`(`src/components/native/staff-app-bridge.tsx`)에 넣는다. 서버와 첫 화면이 같은 값을 써서 웹 탭이 잠깐 보이거나 hydration 이 어긋나지 않는다. `isMobileUserAgent()` 도 이 UA 를 모바일로 본다(아이패드가 Mac UA 를 보내도 `/admin` 으로 가지 않는다).
- **그리지 않는 것:** 하단 탭 바(가운데 FAB · 탭 편집 포함), 메뉴 서랍과 가장자리 끌어 열기, 폴드 왼쪽 레일 · 태블릿 사이드바. 로딩 자리 셸(`MobileShellPlaceholder`)도 `MobileShell` 을 거치므로 같다.
- **남는 것(폰 폭):** 위 머리줄과 햄버거. 햄버거는 서랍을 열지 않고 `open-menu` 신호를 보낸다(메뉴는 앱이 그린다).
- **넓은 폭(`fold:` 이상) — 웹은 본문만:** 앱이 기기 폭 600 이상에서 레일(78), 1000 이상에서 사이드바(248)를 **웹 화면 밖 왼쪽**에 그린다. 그래서 웹은 머리줄도 레일도 그리지 않고 본문만 그린다(메뉴 · 알림 · 내 정보는 앱 레일). 웹에 따로 그리던 `StaffAppRail` 은 없앴다(두 겹 방지).
- **앱 배치 규칙(확정 2026-12-23):** 앱은 기기 폭 **600 미만 = 하단 탭**, **600~1247 = 레일 78**, **1248 이상(높이 600 이상) = 사이드바 248**. 이유: 웹의 `fold:` · `tablet:` 은 웹 화면 폭(= 기기 폭 − 앱 레일)으로 판정하고, 2분할(SplitList)은 웹 폭 1000 이상에서만 켜진다 — 1248 미만에서 사이드바 248 을 쓰면 지금 웹에서 되던 2분할이 사라진다(레일 78 이면 기기 1078 이상에서 2분할).
- **폰 배치로 떨어지는 폭(기기 600~677 → 웹 522~599):** 머리줄이 다시 나온다. 앱이 레일 · 사이드바를 그리는 동안 `<html data-staff-app-nav="rail">` 을 달면 머리줄의 햄버거 · 알림 · 내 정보를 숨긴다(`globals.css` — 앱 레일이 맡음). 화면 제목(스크롤 때 뜨는 작은 제목)은 남는다. 표시는 언제든 달고 뗄 수 있다(회전 · 화면 나누기). 표시가 없으면 셋 다 보이고 햄버거는 `open-menu` 다. 실제로 본 웹 폭: 562 · 642 · 776 · 932 · 1118 — 가로 넘침 · 겹침 없음.
- **아래 여백:** `html[data-staff-app] { --tabbar-h: 0px }`, 본문 아래 여백은 폰 `pb-8` · 넓은 폭 `fold:pb-10`. 웹 화면은 앱 탭 바 **위**에 놓이므로 아래 안전 영역은 앱이 맡는다(웹 화면의 아래 inset 은 0 이어야 겹치지 않는다).
- **겹친 탭 바(2026-12-25):** 새 앱은 탭 바를 웹 화면 **위에 겹쳐** 그리고 `<html data-staff-app-tabbar="overlay">` + `--staff-app-tabbar-h`(px, 안전 영역 포함)를 단다. 그동안 폰 폭의 하단 탭 화면은 브라우저에서 웹 탭 바가 있을 때와 같은 자리를 쓴다. 표시가 없으면(1.0.0) 바로 위 「아래 여백」 그대로다. 새 앱에 지금 탭 바가 없으면 `off`.
  - **여백 · `--tabbar-h`:** `globals.css` 한 곳. 셸이 하단 탭 화면의 스크롤 칸에 `data-staff-app-tabs` 를 달고, 이 표식이 있을 때만 `--tabbar-h` = 앱 값, 본문 아래 = 124px(탭 바가 더 높으면 그만큼 더). 탭을 숨기는 화면(`hideBottomNav`)은 표식이 없어 0 이다. 뒤로가기 밑그림은 지금 화면이 아니라 그 화면의 값을 쓴다.
  - **`nav.tabbar` 를 재는 화면:** 판매 캘린더 격자 · 자동화 저장 줄 · 드롭다운 · 유라 · 연결 토스트는 탭 바의 실제 상자를 찾는다. 셸이 투명하고 눌리지 않는 같은 크기의 상자(`StaffTabBarSlot`)를 둬 화면 코드를 고치지 않는다. 옛 앱에서는 이름(`tabbar`)을 달지 않아 찾지 못한다.
  - **숫자로 박은 단추 · 토스트(96 · 104px):** 원래 값을 지키고, Android 처럼 웹이 안전 영역을 못 받아 앱 탭 바가 더 높을 때만 그 위로 올린다.
  - **탭 자리를 덮는 막대:** 알림 선택 · 투두 선택 · 판매 캘린더 선택 도구줄이 떠 있으면 `chrome.scrolled` 로 앱 탭 바를 치운다(`STAFF_APP_TABBAR_COVER_SELECTOR`). 폰에서 탭 바를 덮는 새 막대를 만들면 이 목록에 더한다. 시트 · 창은 `modal` 신호가 맡는다.
- **탭 바 숨김 `chrome.scrolled`(2026-12-25):** 위 줄이 숨는 것과 같은 값(`headerVisible`)으로 정한다. 셸이 새로 붙을 때 · 주소가 바뀔 때 · 값이 바뀔 때만 보낸다(`createStaffChromeSender` — 스크롤마다가 아니다). 탭이 없는 화면에서는 늘 false. 새 화면과 로딩 자리 셸은 늘 보이는 채로 시작하므로 화면을 옮기면 탭 바도 돌아온다. 뒤로 가기로 되살아난 문서(bfcache)는 값을 한 번 다시 보낸다. 필드가 없으면 false 로 본다.
- **신호:** 화면이 바뀔 때마다 `chrome { tabBar }` — `tabBar` 는 `!hideBottomNav` 와 같은 판정이다. 햄버거는 `open-menu`. `window.ReactNativeWebView` 가 없으면 조용히 건너뛴다. 맨 위 창에서만 보낸다(SplitList 오른쪽 칸 iframe · `html[data-pane]` 은 보내지 않는다). 배지는 `badges { notifications, items }` — 메뉴 서랍과 같은 값(합친 메뉴의 합산, 서랍에서만 쓰는 `messages` · `complaints` 포함)과 알림 수를 **처음 한 번과 값이 바뀔 때만** 보낸다(화면을 옮겨도 같은 값이면 다시 보내지 않는다). 0 이상 정수만, 키는 정렬, 최대 60개(`staffBadgesMessage`). 로딩 자리 셸은 배지를 보내지 않아 빈 값으로 지우지 않는다.
- **배지 다시 보내기:** 「같은 값인가」는 사용자 + 회사까지 함께 본다 — 로그아웃 뒤 다른 사람이 들어오거나 회사를 바꾸면 숫자가 같아도 다시 보낸다(누구인지는 신호에 싣지 않는다, `sendStaffBadges`).
- **시트 · 창 `modal { open }`:** 웹 바텀시트 · 확인 창 · 전체 화면 창(`role="dialog"` · `role="alertdialog"` · `aria-modal` · `data-native-back-overlay` · `<dialog open>`)이 하나라도 열려 있으면 `true`, 다 닫히면 `false`. 화면마다 붙이지 않고 `StaffAppProvider` 안 한 곳(`StaffModalWatcher`)이 본다 — 판정은 `hasOpenStaffOverlay`(`src/lib/staff-app.ts`) 하나. 표식이 있어도 닫힌 것(숨김 · `inert` · `aria-hidden` · 투명 · 화면 밖으로 밀어 둔 패널 · 뒤로가기 밑그림)은 세지 않는다. 바뀔 때만 보내되, 문서를 새로 읽으면 지금 값을 한 번 꼭 보내고(앱에 남은 `true` 지우기), 화면이 바뀌거나 문서를 떠날 때도 다시 본다. 앱 모드가 아니거나 받을 앱이 없으면 관찰 자체가 붙지 않는다. **2분할 오른쪽 칸(같은 출처 iframe) 안 시트도 센다(2026-12-23):** 칸 안 문서는 앱에 직접 보내지 않고 자기 `<iframe>` 요소에 `data-staff-pane-modal="open"` 만 달고 뗀다(`staffModalRole` · `reportStaffPaneModal`). 맨 위 창의 관찰이 그 표시를 다른 시트와 똑같이 세어 합쳐 보낸다. 칸이 닫히면(요소가 사라짐) · 칸이 다른 화면으로 바뀌면(안쪽 문서가 떠나며 표시를 뗌) 풀린다. 한 겹 칸만 본다.
- **셸 없는 화면:** `/mobile` 오류 · 없음 화면(`mobile/error.tsx` · `mobile/not-found.tsx`)과 없는 주소가 닿는 루트 `not-found.tsx` 는 셸을 쓰지 않으므로 `StaffAppTabBarReset` 이 `chrome { tabBar: true }` 를 보낸다 — 앞 화면이 꺼 둔 앱 탭 바가 숨은 채 남지 않는다.
- **탭 다시 누르기 · 맨 위로(2026-12-25):** 앱에서 보고 있는 탭을 다시 누르면 웹 탭 바와 같은 규칙을 앱이 웹 문서에 넣는다 — 주소가 탭 기본 주소와 다르면 그 주소로, 같으면 `[data-shell-column]` 의 부모를 맨 위로 올리고 `foldy:tab-retap`(detail = 탭 id)을 알린다. iOS 상태 줄 누르기도 같은 칸을 올린다(알림은 없음, 대화 화면 · 시트가 열린 화면은 그대로). 셸의 스크롤 칸 구조나 이 신호를 바꾸면 `apps/staff/src/core/openPage.ts` 도 바꾼다.
- **첫 자리 표시(2026-12-25):** 탭을 처음 열 때 앱이 스켈레톤을 덮고, `[data-shell-column]` 에 본문이 들어오고 그 안에 로더(`.fldr`)가 없으면 걷는다(본문이 온 뒤로는 로더가 남아도 1.5초까지만). 머리 줄 높이 · 본문 여백(폰 84 · 20, 넓은 폭 24 · 28 · 가운데 760)이나 로더 클래스를 바꾸면 `apps/staff/src/web/PagePlaceholder.tsx` · `core/pagePainted.ts` 도 바꾼다.
- **웹 로고 화면 없음(2026-12-25):** 로고는 앱이 직접 그린다. `html[data-staff-app]` 이면 모바일 스플래시(`app-splash.tsx` · `.css`)와 셸 밖 화면의 아이콘 스플래시(`[data-splash]`, `globals.css`)를 띄우지 않는다. 브라우저 · PWA · 기존 앱은 그대로다.
- **네이티브 홈(2026-12-28):** 직원 앱은 `/me` 의 `nativeScreens` 에 `home` 이 있으면 홈을 네이티브로 그리고 `/mobile/app-companion` 이 배지 · 안내 · 통화를 맡는다(23a §7-19).
- **네이티브 화면의 이동(2026-12-25):** 앱이 직접 그리는 화면은 OS 스택으로 밀려 들어오고 돌아간다(메시지: 목록 → 대화 → 손님 정보, 태블릿 두 칸에서는 손님 정보가 시트). 밀어서 뒤로는 iOS 만 — iOS 26 부터 화면 어디서나, 그 전은 왼쪽 가장자리. Android 뒤로 순서는 시트 → 메뉴 → 손님 정보 → 대화 → 웹 → 홈. 하단 탭은 목록 화면의 일부처럼 목록과 함께 밀려 나가고 함께 돌아온다(대화 · 손님 정보에는 없다). 웹 화면 안의 이동은 그대로다. 규칙은 `apps/staff/README.md` 「화면 쌓기」.
- **서비스 워커 · 웹 푸시 없음(2026-12-23):** 새 앱에서는 서비스 워커를 등록하지 않고, 이미 있으면 해제 + 캐시를 지운다 — 지금 Capacitor 앱과 같은 길(`service-worker-register.tsx`). 서비스 워커가 내준 옛 HTML 에는 `<html data-staff-app>` 이 없어 웹 탭 바가 앱 탭 바와 겹쳤기 때문이다. 그래서 이 판정만은 표시가 아니라 기기 UA(`isStaffAppClient`)로 하고, 지금 문서가 그런 옛 HTML 이면 지운 뒤 한 번만 다시 읽는다. 웹 푸시(`web-push-client.ts`)도 새 앱에서는 시도하지 않는다(알림은 앱이 맡는다).
- **네이티브 화면의 시트 · 확인 창(2026-12-27):** 웹의 공용 `BottomSheet` 모양 대신 OS 기본 시트와 확인 창을 쓴다 — 손잡이 · 모서리 · 글꼴 · 움직임은 OS 값, X 단추 없음(iPhone 가로만 예외 — OS 가 전체 화면으로 띄워 끌어내릴 수 없어 왼쪽 위에 닫기 단추), 탭 바와 레일까지 덮는다. iPad 넓은 창은 OS 가운데 카드, Android 태블릿은 폭 640 아래 시트. 앱 안 웹 화면의 시트는 그대로다. 규칙은 `apps/staff/README.md` 「시트는 OS 것」.
- **네이티브 화면의 고르기 메뉴(2026-12-27):** 단추에 붙는 짧은 고르기(메시지의 더 보기 · 번역 언어 · 사진 넣기 · 목록 거르기)는 시트 대신 OS 메뉴로 펼쳐진다 — iPhone · iPad 는 누른 단추에서 펼쳐지는 메뉴, Android 는 드롭다운. 고른 것에 체크, 바깥 누르기 · Android 뒤로는 메뉴만 닫는다. 안내 글 · 입력이 있는 것은 시트다. 앱 안 웹 화면은 그대로다. 규칙은 `apps/staff/README.md` 「단추에 붙는 고르기는 OS 메뉴」.
- **메뉴 판의 계정 줄(2026-12-27):** 누르면 직접 그린 상자 대신 OS 메뉴가 펼쳐진다. 항목은 그대로다 — 프로필 · 계정 설정 · 다른 회사로 이동(회사가 둘 이상일 때) · 로그아웃(빨강). 고르면 메뉴가 사라진 뒤 메뉴 판이 닫힌다. 펼친 사이드바도 같다. 레일의 내 정보는 전처럼 계정 화면을 바로 연다.
- **바깥 링크(2026-12-27):** 앱 안 브라우저로 열리고 닫으면 보던 화면 그대로다. 지도 · Airbnb · Booking.com · 스토어는 휴대폰에 앱이 있으면 앱으로, 없으면 기기 브라우저로 연다. 가입 · 비밀번호 찾기와 PC 화면(`/admin` · `/ops`)은 기기 브라우저다. 규칙은 `apps/staff/README.md` 「바깥 주소는 한 곳에서」.
- **내려받기 · 새 창:** 앱이 파일 내려받기(blob)와 빈 새 창을 막고 OS 안내 창을 띄운다(`apps/staff/README.md`). 웹은 그 자리에서 「저장됨」 · 「열었어요」 · 「팝업이 막혔어요」를 띄우지 않는다 — 거짓 성공도 겹친 안내도 없다. `/mobile` 에서 해당하는 곳은 급여 파일(`payroll-files.tsx` 의 `XlsButton` · `PdfButton`, 사람별 화면도 같은 단추) 하나다.
- **「나중에」 기억(이름 정보 · 카드 등록 안내):** 앱은 탭마다 웹 화면이 따로라 `sessionStorage` 가 나뉜다. 새 앱에서만 `localStorage` 에 사람 + 회사를 붙인 키로 적는다(`staffPromptDismissSlot`) — 다른 탭에서는 안 뜨고, 사람 · 회사가 바뀌면 다시 뜬다. 앱은 로그아웃 · 회사 바꾸기 때 웹 저장소를 지운다. 브라우저 · PWA · 지금 앱은 전과 같이 켜 둔 동안만(`sessionStorage`). 새 앱도 켤 때마다 다시 안내한다 — 앱이 켜진 뒤 첫 웹 문서에서 이 두 접두사의 키만 한 번 지운다.
- **보안 문자 화면 `/auth/app-captcha`:** 앱 로그인이 보안 문자를 요구받았을 때 여는 공개 화면(`?lang=ko|ja|en`). 기존 `TurnstileWidget` 과 사이트 키 판정을 그대로 쓴다. 통과 → `captcha { token }`, 실패 · 만료 · 스크립트 못 불러옴 · 키 없음 → `captcha-error`. **한 화면에서 결과는 한 번** — 토큰을 넘긴 뒤에는 만료 · 다시 통과가 와도 아무것도 보내지 않는다. 통과 전 실패는 한 번만 알리고, 그 뒤 다시 시도해 통과하면 토큰을 보낸다. 토큰은 신호로만 나가고 폼 · 숨은 입력칸 · 저장소 · 주소에 남기지 않는다. 로그인한 상태 · 서비스 점검 중에도 열린다(`/auth` 는 점검 예외).
- **아직 남은 것:** 탭 바 높이를 숫자로 박아 둔 토스트 · 떠 있는 버튼(`96px + safe-area` 등 8곳)은 **옛 앱(1.0.0)** 안에서 아래가 조금 더 뜬다 — 해당 화면을 옮기거나 `--tabbar-h` 로 바꿀 때 정리한다. Capacitor 전용 기능(카메라 · QR · 푸시 등)이 앱 안 웹 화면에서 어떻게 되는지는 23a 조사 표.

## 모바일 반응 속도 점검 (2026-12-22)

- 게스트 메시지는 대화 전체를 화면에 남겨 검색과 스크롤 위치를 유지한다. 게스트 메시지·직원 답장·내부 메모별로 렌더링 결과를 재사용한다. 게스트만 300개인 대화와 세 종류가 100개씩 섞인 대화에서 번역 표시와 선택을 바꿨을 때 바뀐 본문만 다시 읽는지 `scripts/dev/mobile-thread-render-check.mjs`로 검사한다.
- iOS에서 키보드 위치 전송이 끊겨 마지막 알림으로 복구한 뒤에는 그 높이를 다음 전환에 재사용하지 않는다. 키보드를 닫고 다시 열다가 위치 전송이 끊기면 이번 전환에서 확인한 높이만 사용한다.
- 키보드 전환 중에는 Web Animations의 재생 시각과 같은 키프레임으로 입력창 위치를 계산한다. 방향 전환 시에는 현재 위치를 직접 읽는다. 일반 프레임에서는 미리 계산한 위치를 재사용한다. ResizeObserver로 스크롤 영역 크기 변경을 감지하며, 탭 상태나 화면 크기가 달라지면 하단 경계를 다시 읽는다. `mobile-gestures-check.mjs`는 화면과 키보드 위쪽 경계를 기준으로 입력창 아래 틈을 측정한다. 키보드가 닫히면 가려졌던 영역도 다시 검사한다.
- 사이드바는 메뉴 목록 안에서만 배치와 그리기를 처리한다. 안쪽 링크는 본래 높이를 유지하고 바깥 영역이 펼쳐진다. 동작 줄이기에서도 열린 그룹을 메뉴 안으로 스크롤한다.
- 뒤로가기 미리보기는 최근 5개를 메모리에 보관하고 유휴 시간에 최대 10개를 세션에 저장한다. 한 번의 유휴 작업에서 한 장씩 HTML로 바꾸고 준비된 묶음을 한 번에 기록한다. 대기 중에는 같은 기록 번호의 최신 복제본을 먼저 사용한다. 캡처 실패 시 이전 복제본을 무효화하며 계정이 바뀌면 대기 중인 저장도 폐기한다.
- 화면이 숨겨진 뒤 뒤로 가기 캐시에서 돌아오면 `pageshow`와 `visibilitychange` 중 화면이 보이는 첫 신호에서만 복귀 처리를 한다. 연결이 돌아왔을 때 미뤄 둔 갱신과 5분 이상 자리를 비운 뒤의 배포 확인에 같은 기준을 적용한다. 작성 중인 초안은 유지한다.
- 기기 글자 크기는 앱을 처음 열 때 바로 읽고, 복귀할 때는 첫 화면을 표시한 뒤 연속 요청을 합쳐 읽는다. 이전 요청의 늦은 응답은 무시한다. 서버 데이터와 새 배포 확인, 초안 보호 기준은 그대로 유지한다.

## iOS 키보드 전환 (2026-12-22)

- 독립 비교용으로 Mac에서 `bash scripts/dev/ios-composer-lab/run.sh`를 실행하면 임시 iPhone 17 시뮬레이터(iOS 27.0)에서 UIKit 입력창이 닫힐 때의 위치를 기록한다. 기준 레이어도 같은 `keyboardLayoutGuide`에 붙어 있으므로 실제 키보드 픽셀과의 차이나 실기기 주사율을 보증하지 않는다. 운영 앱에 연결되지 않으며 메시지를 보내지 않는다.
- 손님 메시지 상세 대화와 로딩 화면에서는 하단 탭을 빼고, 목록과 응대 후보 화면에서는 그대로 둔다. 닫히는 입력창이 탭 높이에서 갑자기 멈추지 않도록 대화에서는 하단 안전 영역까지만 비운다. 대화 조회 오류 시에는 기존 탐색을 유지한다.
- iPhone 앱의 대화 입력창은 포커스 해제 뒤에도 키보드 닫기 신호에서 이동을 시작한다. 같은 목표의 중복 신호는 무시하고 첫 위치가 140ms 안에 도착하지 않으면 직전 높이로 복구한다. 동작 줄이기 설정과 폴드·태블릿의 기존 처리 방식은 유지한다.

- iPhone 앱에서는 답장 영역만 미리 이동할 준비를 한다. 대화 목록 전체를 별도 레이어에 고정하지 않는다. 답장 입력칸에 포커스가 있고 키보드가 닫혀 있으면 UIKit의 열기 신호에서 바로 애니메이션을 시작한다. 첫 위치가 오면 같은 애니메이션을 이어 간다. 위치 신호 없이 140ms가 지나거나 그 전에 포커스를 잃거나 앱이 숨겨지면 이동을 취소한다. 키보드를 강제로 열거나 포커스를 바꾸지 않는다.

- iOS 1.0 빌드 4부터. iPhone에서 아래에 붙은 키보드가 움직이기 시작하면 UIKit이 목표 높이, 시간(ms), 시작 시각을 `foldy:keyboard-motion`으로 보낸다. 게스트 답장창과 마지막 메시지는 Web Animations의 transform 키프레임으로 움직인다. 한 번 반대로 들어온 위치와 중복 값은 건너뛴다. 방향 전환 알림이 빠져도 두 번 연속 반대로 총 12px 이상 움직이면 실제 위치를 따른다. 같은 방향으로 24px 이상 차이가 두 번 연속 날 때만 재생 속도를 한 번에 최대 4%p씩 0.88~1.12배 범위에서 조절한다. 오차가 줄면 1배로 돌아간다. 재생 시각을 직접 바꾸지 않는다. 속도 조절을 지원하지 않으면 원래 속도로 재생한다. 도중에 반대로 움직이면 현재 위치에서 다시 시작하고 완료 시 실제 높이를 적용한다. 탭 높이가 달라지거나 시작 정보가 없으면 기존 프레임 방식으로 이어간다. 빌드 3, 동작 줄이기, 일반 웹과 태블릿은 기존 동작을 유지한다.

- iPhone 너비(600px 미만)에서 게스트 답장을 쓸 때는 전환 중 대화 목록 높이를 고정하고 입력창을 transform으로 옮긴다. 마지막 말을 보고 있으면 본문 아래 여백을 넘는 만큼만 본문도 옮긴다. 키보드가 멈추면 이동값을 지우고 실제 높이와 스크롤을 맞춘다. 하단 탭이 움직이는 동안에는 스크롤 영역 아래쪽을 기준으로 계산한다.

- 새 iOS 앱은 `AppDelegate.swift`의 `KeyboardProbe`가 UIKit의 `keyboardLayoutGuide`에 투명한 측정 뷰를 붙이고, 전환 중에만 `CADisplayLink`로 화면에 그려진 높이를 읽는다. 터치를 받지 않으며 웹뷰 크기를 바꾸지 않는다. 하단에 붙지 않은 키보드와 홈 표시줄은 키보드 여백에서 제외한다.
- 설정된 서버와 같은 출처의 메인 문서가 `foldyKeyboard.postMessage("sync")`로 연결하면 `foldy:keyboard-frame`으로 높이와 이동 여부만 전달한다. WebKit 처리 중에는 다음 위치 하나만 남긴다. 방향을 바꾸면 이전 완료 신호가 새 움직임을 멈추지 않도록 다음 화면에서 실제 위치를 확인한다.
- 웹은 첫 유효 위치가 도착하면 Capacitor 추정 이동을 중단한다. 움직이던 중 위치가 150ms 이상 끊기면 다시 요청하고 100ms 내 응답이 없으면 기존 경로로 복원한다. 이 기능은 웹 배포와 새 iOS 앱 빌드가 모두 필요하다.
- 구버전 iOS 앱에서 키보드가 열리고 닫히기 시작하면 현재 높이에서 목표 높이까지 프레임별로 이동한다. Capacitor가 실제 곡선과 시간을 넘기지 않아 거리에 따라 최대 250ms 동안 가속·감속한다. 완료 알림을 받으면 실제 높이에 맞춘다. 동작 줄이기 설정과 완료 알림만 받은 경우에는 즉시 반영한다.
- 도중에 방향이 바뀌면 현재 표시 위치에서 이어간다. 전환 중에만 고주사율을 요청한다. 웹과 안드로이드는 브라우저가 보고한 화면 높이를 그대로 따른다.
- 부모 창이 한 번만 계산한 높이와 이동 상태를 분할 상세 창에 전달한다. 이동 중에는 입력칸과 시트의 자동 스크롤을 프레임마다 예약하지 않는다. 대화의 마지막 말을 읽고 있을 때만 하단을 따라간다.
- `scripts/dev/mobile-gestures-check.mjs`에서 중간 위치·방향 반전·동작 줄이기·입력창 아래 틈을 검사한다. 실기기 키보드 자체의 지연은 Instruments로 다시 측정한다.

## 입력창 전환과 스크롤 (2026-12-21)

바텀시트의 입력칸 이동은 맨 위 시트에서만 처리한다. iOS 키보드 높이 변경과 화면 크기 변경, 입력칸 선택이 겹치면 예약한 이동을 하나로 합친다. 입력칸을 떠나거나 시트를 닫으면 취소한다.

iOS 키보드 표시·숨김 전후 알림은 직전과 높이가 같으면 한 번만 전달한다. 표시 도중 높이가 바뀌거나 닫은 뒤 같은 높이로 다시 열리면 즉시 전달한다. 화면 높이가 그대로일 때는 CSS 변수 쓰기만 건너뛰고 새로 선택한 입력칸이 가리지 않는지 확인한다.

키보드와 하단바의 전환이 겹칠 때는 입력창 아래 노출을 프레임마다 확인한다. `scripts/dev/mobile-gestures-check.mjs`에서 여섯 차례 연달아 열고 닫은 뒤 초안 유지, 포커스 해제, 하단 위치 복원도 검사한다. iOS 시스템 키보드가 뜨는 시간은 별도로 실기기에서 측정한다.

- 2026-12-18 · 홈 [모형 단지](../product/building-map-motion.md) 배포 완료(ba69b45e). [예약 캘린더](../product/15-reservation-calendar.md) 건물 선택·변경에 모형과 목록 적용, 로컬 검증 단계.

## 2026-12-18 · 폰 하단바 05A

600px 미만에서는 흰색 하단바 중앙의 연보라 원(54px, #f1ecfd)에 더하기(28px, #7652ce)와 ‘실행’을 표시한다. 탭은 1~4개여도 버튼 중심을 고정하고 알림이 있으면 해당 아이콘에 점을 붙인다.
홈과 같은 청소 시작·수리 요청·분실물 등록·비품 주문으로 연결한다. 시트의 청소 시작은 청소 작업 또는 배정 권한이 있을 때만 보인다. 하단바 편집은 마지막 줄에서 열고 계정 설정과 넓은 화면의 편집 버튼은 편집기로 바로 연결한다. 빠른 실행만 열고 닫으면 탭을 저장하지 않는다.

## 2026-12-18 · 왼쪽 메뉴 2A

[2A 메뉴 구성과 기기별 동작](sidebar-2a.md)이 기존 전체 화면 서랍과 자주 쓰는 메뉴 구역 설명을 대체한다. 폰과 폴드는 본문이 오른쪽으로 밀리며 어두워지고, 태블릿은 글자를 숨기고 아이콘만 남도록 접는다. 메뉴 버튼에서만 밀어 열어 기존 본문 뒤로가기와 구분한다. 로그 권한과 하단 탭 편집은 유지한다. 접힌 묶음과 태블릿 묶음 아이콘에는 볼 수 있는 하위 메뉴의 건수가 있을 때만 점이 붙는다.

## 홈 진입과 앱 복귀 (2026-12-17)

- 홈은 세션과 소속 회사를 확인한 뒤 업무별 메뉴 건수와 알림 배지, 본문 조회 6건을 함께 시작한다. 배지가 준비되면 상단과 하단 메뉴를 먼저 보여 주고 본문은 준비되는 대로 표시한다. 다른 요청이나 회사와 결과를 공유하지 않는다.
- 5분 이상 앱을 가렸다가 같은 화면에 돌아오면 배포 확인과 실시간 구독의 기본 화면 갱신 중 먼저 실행한 쪽이 한 번 읽는다. 새 배포가 있으면 기존 입력 보호 규칙을 따른다. 새 변경 신호, 재연결, 직접 데이터를 읽는 콜백은 별도로 처리한다.


## 화면 복원과 공통 로딩 (2026-12-17)

- 뒤로가기와 탭 이동 때 본문이 실제로 복원된 위치를 스크롤 기준으로 삼는다. 첫 스크롤 알림에 위쪽 메뉴가 갑자기 숨지 않도록 한다.
- 넘긴 일에서 보낸 답의 지식베이스 범위·주제 추천을 기다리는 동안 시트 안에 공통 `FoldyLoader`를 표시한다. 51a의 이전 회색 두 줄을 대체하며 보내기 잠금과 6초 제한은 그대로 둔다.

## 화면 복귀와 연결 설정 (2026-12-17)

- 손님 메시지 목록·대화 및 자동 안내의 실시간 신호를 묶는 동안 화면이 숨거나 연결이 끊기면 읽기를 미룬다. 숨은 동안 다시 연결되면 화면이 보이고 온라인일 때 한 번 따라잡는다.
- 설정의 연결 목록은 태블릿 분할 시 넓은 셸의 양쪽 여백 1.25rem만 상쇄해 안전 영역을 유지한다. `scripts/dev/mobile-integration-layout.mjs`로 폰·폴드·태블릿에서 가로 넘침과 좌우 여백을 확인한다.

## 첫 로딩 하단 메뉴 (2026-12-17)

첫 방문의 로딩 화면도 본문과 같은 하단 메뉴 표시 규칙을 쓴다. 출퇴근 촬영·정정, 휴가 완료·예외, 게시글 상세, 이용 불가 화면은 숨기며 할 일 작성·수정과 버그 신고는 유지한다. 다시 열 때는 저장된 화면 설정을 우선한다. 새 경로는 `mobile-placeholder-nav.test.ts`에서 실제 셸과 비교한다.

## 손님 대화 입력칸 (2026-12-17)

답장과 내부 메모를 쓸 때 양옆의 보라색 강조선이 잘리지 않도록 작성 영역의 스크롤 경계를 좌우 4px씩 넓힌다. 입력칸과 보내기 버튼의 위치는 유지한다.

## 아이폰 앱 키보드 높이 (2026-12-16)

- TestFlight 앱의 키보드가 답장 입력칸을 가린 사례가 있어, iOS에서 Keyboard 플러그인이 설치된 경우 `KeyboardInsetSync`가 창의 `keyboardWillShow`·`keyboardDidShow`와 닫기 이벤트를 함께 듣는다. `KeyboardResize.None`으로 웹 화면 크기가 그대로여도 적용한다.
- 앱과 웹이 모두 높이를 알려주면 더 크게 가린 쪽만 반영한다. 화면 밀림과 확대를 구분하고, 분할 상세 창은 부모 창에서 실제로 보이는 부분만 쓴다. 늦게 키보드 높이가 바뀌면 시트의 활성 입력칸도 다시 확인한다.
- 손님 대화는 열기 전 맨 아래 80px 안에 있을 때만 마지막 말까지 따라간다. 답장 후보 편집 버튼은 키보드 위에 두고, 초기 설정은 안쪽 목록과 문서의 가림을 함께 확인한다.
- 브라우저·PWA·안드로이드 및 플러그인이 없는 앱은 기존 VisualViewport를 사용한다. 로컬 모의 검사와 아이폰 실기기 검증은 구분한다.

## 10차 · 연결 복구와 작성 중인 설정 (2026-12-16)

- 같은 라우터의 실시간 기본 갱신은 연결이 끊겼거나 화면이 숨겨져 있으면 미룬다. 연결이 돌아오고 화면이 보이면 밀린 갱신을 처리한다.
- 자동화 설정에서 시각이나 숫자를 바꾼 뒤 입력칸을 떠나도 저장 전에는 설정 화면에 `data-unsaved-draft="true"`를 표시한다. 읽기 전용으로 바뀌어 저장 막대가 사라져도 초안이 있으면 표시를 유지한다. 5분 이상 앱을 떠났다가 돌아왔을 때 새 배포가 있어도 전체 화면을 다시 열지 않는다. 저장하거나 변경을 되돌리면 표시가 사라지고 다음 복귀부터 배포 확인을 다시 한다.

## 앱 복귀 시 실시간 갱신 (2026-12-16)

앱을 1분 넘게 가렸다가 열면 공용 알림과 현재 화면의 실시간 구독이 함께 갱신될 수 있다. 같은 라우터에서 600ms 대기가 끝난 뒤 16ms 안에 모인 기본 갱신은 한 번만 실행한다. 사라진 화면의 요청은 제외한다. 직접 데이터를 읽는 콜백과 5분 뒤 배포 버전 확인은 따로 유지한다.

## 당겨서 새로고침 복귀 검사 (2026-12-21)
- `scripts/dev/mobile-gestures-check.mjs`는 실제 셸에 터치 입력을 보내고 복귀 전환을 20구간으로 나눠 측정한다. 화면이 위로 튀거나 방향을 바꾸지 않고 원래 위치에 도착해야 한다. 복귀 도중 가로로 다시 밀어도 세로 위치가 유지돼야 한다.

## 공통 움직임 (2026-12-21)
- 화면 이동은 360ms, 상·하단바는 양방향 340ms, 메뉴 펼침은 300ms, 공통 팝업은 260ms다. 탭과 버튼의 누름 피드백은 짧게 유지한다.
- 메뉴와 하단 시트는 끌다가 멈춘 채 100ms 넘게 기다리면 정지 상태에서 출발한다. 그 외에는 남은 거리와 목적지 방향 속도로 시간과 첫 기울기를 정한다(`panelMotion`). 시트는 탭으로 열 때 480ms, 닫을 때 420ms다. 동작 줄이기를 켜면 공통 이동을 생략한다.

## 메뉴를 끌다가 화면 크기가 바뀌는 경우 (2026-12-21)
- 화면 폭이 바뀌면 끌기를 취소하고 시작 전의 열림·닫힘 상태로 돌아간다. 키보드 등으로 높이만 바뀌면 유지한다.
- 너비 1000px 이상이고 높이 600px 이상인 태블릿 배치로 넘어가면 서랍을 닫고 본문 조작을 복구한다. 폰으로 돌아와도 자동으로 열리지 않는다.

## 게스트 대화 하단 간격 (2026-12-21)
- 폰에서는 대화 스크롤 영역을 답장 칸 아래에서 끝낸다. 하단바가 보이면 하단바 높이, 숨으면 홈 표시줄 안전 영역만 남긴다. 키보드가 더 높으면 그 높이를 즉시 반영한다. 폴드·태블릿·분할 창에서는 기존 키보드 여백을 유지한다.
- 하단바의 표시 상태는 셸 본문의 `data-tabbar`로 전달한다. 대화 맨 끝에서 영역이 커질 때 브라우저가 줄인 스크롤 위치 때문에 막대가 다시 나타나지 않도록 한다.
- `scripts/dev/mobile-gestures-check.mjs`에서 실제 셸과 답장 입력창을 함께 띄우고 스크롤 방향 전환, 키보드 열기·닫기, 대화 맨 끝, 동작 줄이기를 확인한다. 전환 중에도 매 프레임 입력창 아래로 말풍선이 비칠 공간이 없는지 검사한다.
- `scripts/dev/mobile-keyboard-check.mjs`에서 답장·긴 초안·내부 메모·번역 미리보기의 키보드를 닫고 이전 대화로 스크롤해 작성 영역과 하단바 사이의 틈을 검사한다.

## 모바일 키보드 점검 (2026-12-16)

- 키보드 높이와 실제로 보이는 높이를 별도로 계산한다. 입력 직후 또는 화면 크기 변경이 멈춘 뒤 120ms 후 가려진 칸만 보정한다. 사용자가 직접 스크롤할 때에는 입력칸으로 되돌리지 않는다.
- 일반 폼은 기존 여백이 부족할 때만 본문 끝에 공간을 더하고, 키보드를 닫으면 제거한다. 바텀시트는 기존 자체 처리, 게스트 메시지는 작성기 안에서 처리한다. 로그인·가입은 문서 자체를 넘긴다.
- 태블릿 상세 칸은 같은 출처의 부모 창에서 키보드와 겹치는 높이를 계산한다. 키보드가 없는 확대 동작은 하단 여백을 만들지 않는다.

## 2026-12-16 모바일 청소 화면 재진입

진행 중인 청소는 서버가 그린 첫 화면과 클라이언트의 첫 화면에서 같은 시각을 기준으로 경과 시간과 링을 표시한다. 이후에는 기기 시계로 매초 갱신하고, 청소 세션이 바뀌면 이전 타이머와 입력 상태를 초기화한다. 청소할 방이나 완료한 방이 없을 때 표시하는 바구니는 SVG 세 겹으로 구성하며 별 장식만 주기적으로 사라졌다 나타난다.

## 2026-12-16 모바일 5차 점검

- 5분 이상 앱을 떠났다가 돌아오면 배포 확인에 최대 5초를 쓴다. 응답 대기 중 입력했거나 사진을 고르거나 압축 중이면 전체 새로고침을 피한다. 같은 화면에서 다시 숨겼다가 돌아오면 중단된 확인을 이어 간다. 다른 경로로 옮기면 늦은 결과를 버린다.
- 요청 사진 전송이 끝나야 실패한 사진을 다시 보낼 수 있다. 압축 중인 선택도 한도에 포함하며 취소 뒤 도착한 파일은 삭제를 요청한다.
- 로그인과 회사 확인 뒤 모바일 셸과 요청 목록에서 건물 조회를 다른 독립 조회와 함께 시작한다. 실기기 속도는 별도 측정한다.

## 2026-12-16 모바일 4차 점검

- 같은 경로의 하단 탭을 다시 누르면 다음 상세 화면에 탭 전환이 남지 않는다. 하위 경로에서 탭 첫 화면으로 돌아올 때는 탭 전환을 유지한다.
- 공용 시트는 화면 키보드가 늦게 열리거나 높이가 달라지면 크기 변경이 멈춘 뒤 120ms 후 맨 위 시트의 현재 입력칸만 확인한다.
- 공용 사진 확대창은 현재 사진이 로딩 중이거나 실패한 상태를 알려 준다. 실패 시 같은 주소로 다시 요청한다. 다른 사진 이동과 닫기는 유지하며 사진이 열리면 확대할 수 있다.

## 2026-12-16 홈과 할 일 로딩

홈은 건물 정보를 다른 본문 조회와 함께 한 번 읽고 이름과 정렬 순서에 같이 쓴다. 할 일은 회사와 기능 사용 여부를 확인한 뒤 건물 이름과 업무 목록을 동시에 조회한다.

## 2026-12-16 손짓 중단과 앱 복귀

- 화면을 당기거나 바텀시트·왼쪽 메뉴·뒤로가기를 조작하다가 두 번째 손가락이 닿거나 시스템에서 손짓을 취소하면 원위치로 되돌린다. 앱이 숨겨질 때에도 진행 중인 손짓을 정리한다. 취소만으로 창 닫기·새로고침·화면 이동을 실행하지 않는다.

## 2026-12-16 낮은 화면과 작은 폰

- 가로 화면 폭 560px 이상, 높이 560px 이하에서는 공용 날짜·휴가·입사일 선택창이 달력과 조작부를 나란히 표시한다. 긴 내용은 창 안에서 넘긴다. 공용 창은 입력칸으로 스크롤할 때 키보드 높이와 8px 여백을 고려하며 태블릿에서도 키보드 여백을 유지한다.

- 근태 정정 시각 선택 창은 가로 높이 560px 이하에서 3줄, 나머지 화면은 5줄로 표시한다. 높이 356px 이하 가로 화면에서는 제목과 시각을 한 줄에 둔다. 각 행은 44px로 유지하며 선택 행 위아래 여백을 함께 줄여 회전 전후에 같은 시각을 가리킨다.

- 일반 BottomSheet는 화면 높이의 94% 안에서 넘친 내용을 세로로 스크롤한다. 태블릿 가운데 카드와 자체 본문 스크롤을 갖춘 flex 창은 기존 배치를 따른다. 창을 아래로 읽은 상태에서 손가락을 아래로 움직이면 맨 위로 돌아가며, 맨 위에서 새로 당길 때 닫을 수 있다.
- 공용 날짜 선택은 요일과 날짜 모두 같은 너비의 7열로 둔다. 좁은 화면에서는 버튼 너비가 열 너비까지 줄어든다. 320px에서 토요일까지 보여야 한다.
- 예약표는 15번, 판매표는 33번을 참고한다. 근태 홈은 배지와 근무 정보를 함께 읽고, 청소는 현황판과 접근 권한을 먼저 판정한 뒤 직접 청소 목록에 필요한 건물 정보를 다른 읽기와 함께 가져온다. 알림은 목록·건물·시간대·배지를 병렬로 읽고, 후속 조회는 각자 필요한 값이 준비되면 시작한다.

## 2026-12-15 메시지함 대화 머리 「AI 켜짐」 줄 · 근거 시트 (AI 손님 메시지 묶음 D ① · 커밋 전)

- `/mobile/messages/[id]` 머리: 손님 이름 단추 **아래** 작은 줄 「● AI 켜짐 ▾」(보라 점 = 켜짐 · 회색 = 꺼짐). 이름 단추(예약 정보) 안에 넣지 않고 형제(`.gm-mthread__whocol`). 누르면 공용 `BottomSheet` — 「켜짐 / 이 대화 끄기」 + 아래 회색 「손님 답장 권한이 있는 사람이 켜고 끌 수 있어요」(실제 판정 = `guest_messages.reply` 하나 — 기본으로 매니저 · 어드민 · cs_staff, 끈 사람이 있으면 그 이름). 바꿀 권한이 없으면 같은 시트를 보기만.
- 답장 칸 위 상태 한 줄(하나만): 「이 대화는 AI가 꺼져 있어요 · 다시 켜기」 › 「○○ 님이 답장을 쓰고 있어요 · AI는 기다려요」 › 「지식베이스에 답이 없어 넘겼어요 · 넘긴 일로 가기」(`/mobile/handoffs/<id>`) › 빈 KB 유라 안내(매니저 · 어드민만). 업무 고르기 중엔 숨김.
- 말풍선 아래 출처 글(「12:04 · 보냄 · AI 자동」) 바로 **아래 자기 줄**에 근거 칩 — 좁은 폰 · 긴 일본어에서도 오른쪽 끝이 잘리지 않게 줄을 바꾸고, 긴 칩은 말줄임. 칩 이름 = 회사가 붙인 주제 이름 › 플랫폼 기본 주제 이름(i18n `aiState.topics`, 키 목록 `src/config/kb-default-topics.ts`) › 「참고 자료」 — 주제 키(`checkin_time`)는 그대로 보이지 않는다. 칩을 누르면 근거 글 `BottomSheet`(폰 · 폴드 · 태블릿 같음, 51 §6-2a) — 항목이 없으면 「지워진 항목이에요」, 남아 있지만 승인 상태가 아니면(초안 · 보관) 「지금은 쓰지 않는 항목이에요」. 운영자 지원 보기에선 근거 칩 · 근거 글을 싣지 않는다(KB RLS 에 지원 갈래 없음). 대시보드로 가는 링크 없음.

## 2026-12-14 「넘긴 일」 — AI 가 사람에게 넘긴 일 대기함 (AI 손님 메시지 1단계 묶음 C · 커밋 전)

- **메뉴**: 사이드 메뉴 · 서랍 · 레일 · 태블릿 사이드바 맨 앞 줄 「넘긴 일」(`id: "handoffs"`, ja 「引き継ぎ」 · en 「Handoffs」, 아이콘 `NAV_GLYPHS.handoffs` · 런처 색 265). 탭 편집 후보에도 있다(최대 4개 규칙 그대로). **`guest_messages.view` + `reply` 가 둘 다 있는 사람에게만** 보이고, 서버 페이지도 없으면 `/mobile` 로 보낸다. 숫자 = 아직 아무도 안 맡은 일(`status = 'open'`, `countUnclaimedHandoffs` — RLS 서버 클라이언트).
- **목록 `/mobile/handoffs`**: 큰 제목 + 필터 두 개(출처 · 건물 — 공용 `AdmDropdown` · `.dd-scope`) → 묶음 「안 맡음 · 내가 맡음 · 다른 사람」(묶음 머리 = 이름 + 수) → 접힌 「끝남 N · 최근 7일」. 줄 = 손님 · 건물/방(`usePlaceLabel`) · 넘긴 까닭 · 타이머(「12분 남음」 / 늦으면 빨강 #c4364b 「기한 지남 · 8분」 — 60분 넘으면 「기한 지남 · 1시간 45분」, 다른 사람 묶음은 「최지우 · 기한 지남 · 1시간 45분」, 띠 · 목록 같은 문구 · 같은 색) · 새 손님 말 보라 점. 60초마다 · 화면 돌아올 때 다시 읽는다. 빈 상태 = 유라(AI 켜짐: 「지금 넘긴 일이 없어요」 + 메시지함 링크, AI 꺼짐: 꺼짐 안내 — 모바일엔 설정 링크 없음). **태블릿 가로는 공용 `SplitList`**(`SPLIT_DETAIL_PATTERNS.handoffs`), 폰 · 폴드는 줄을 눌러 한 건 화면으로.
- **한 건 `/mobile/handoffs/[id]`**: 머리 = 손님 이름 · 채널 · 건물/방 · 예약 상태 · 손님 현지 시각(누르면 「예약 정보」 `BottomSheet`). 그 아래 회색 띠(넘긴 까닭 · 타이머 · 메모 · 「○○ 님이 방금 맡았어요」 · 새 메시지 수), 대화, 아래 고정 줄:
  - 안 맡음 · 다른 사람 → 버튼 줄 「더 보기」(시트: 예약 정보 · 닫기) · 「업무 만들기」(시트 `TaskCreateForm`) · 「맡기」 / 「내가 가져오기」(확인 시트). **밀어서 맡기 없음**(시안 ② 결정).
  - 내가 맡음 → 답장 칸(공용 `Composer`, 버튼 이름 「보내고 닫기」). 보내기 실패면 띠에 빨간 「보내지 못했어요 · 답장은 그대로예요」. **묶음 E0(2026-12-15, 커밋 전)**: 폰 · 폴드 · 태블릿은 「다음부터 AI 가 답하게」 스위치 대신, 닫힌 **뒤** 공용 `BottomSheet` 「보낸 답을 지식베이스에 넣을까요」(보낸 글 미리 보기 · 「승인 대기로 보내기 / 이번엔 안 넣기」 · 「승인 · 표 보기는 PC 지식베이스에서 해요」) → `createCandidateFromHandoff` → 토스트(햅틱 success 는 서버 확인 뒤). 보내는 동안 `dismissDisabled`, 닫기는 시트 안 `close` 로 미끄러져 나감. 시트가 열린 동안 「닫았어요 · 되돌리기」 토스트는 `TaskToast top`(`.toast-dock--top`, 안전 영역 아래 화면 위쪽 · z 95)으로 올라가 시트 버튼을 가리지 않고 되돌리기도 그대로 누를 수 있다. 사진만 보낸 답 · 지원 보기는 시트 없음. 모바일 지식베이스 화면 · PC 로 가는 링크 없음(51a §10-10).
  - 닫기 = 공용 `BottomSheet` 안 까닭 고르기(이미 답함 · 답 필요 없음 · 스팸 · 다른 곳에서 처리 · 기타 — 기타는 메모 필수). 닫히면 줄이 `.row-collapse` 로 접히고 「닫았어요 · 되돌리기」 토스트(`TaskToast`).
  - 맡기는 `useOptimistic` 으로 바로 바뀌고, 햅틱 success 는 서버가 확인한 뒤. 동시에 다른 사람이 맡았으면 띠에 그 이름.
- **메시지함에서 답해도 닫힌다**: `/mobile/messages/[id]` 답장이 열린 넘긴 일을 같이 닫으면 「넘긴 일도 닫았어요 · 되돌리기」 토스트(`useInboxAutoCloseSend`). **태블릿 2분할**: 오른쪽 칸에서 맡기 · 닫기 · 보내고 닫기가 끝나면 칸의 「바뀜」 신호로 `SplitList` 가 서버 렌더를 다시 받고, 큐는 그 새 값을 쓴다(한 번만 읽음 · 1분 기다리지 않음). 칸 안의 **읽기만 하는 액션**(넘긴 일 1분 다시 읽기 · 대화 다시 읽기 `useThread`)은 `withPaneQuiet()` 로 감싸 「바뀜」을 보내지 않는다(`src/lib/split-pane.ts` `PANE_QUIET_KEY` — 부트 스크립트가 이 수가 0 보다 크면 건너뜀, 손님 메시지 2분할에도 같이 적용). 조용한 읽기 도중 나간 쓰기의 신호가 빠지지 않게, 칸 안 쓰기 경로(맡기 · 가져오기 · 닫기 · 되돌리기 · 보내고 닫기 · 메시지함 답장 · 처리 끝 · 미루기 — `guestWrites` 한 곳)는 성공 뒤 `notifyPaneMutated()` 로 직접 한 번 더 알리고(칸 iframe 안일 때만), `SplitList` 는 250ms 안에 온 「바뀜」을 한 번으로 합쳐(`createPaneMutationBatcher`) 왼쪽이 두 번 읽지 않는다. 다시 읽기 실패는 목록 위 공용 오류 줄(`InboxError`). 한 건 화면은 다시 읽은 큐에서 빠지면 닫힌 것으로 보고 버튼을 숨긴다. **지원 보기(운영자) 세션은 읽기만** — 아래 버튼 줄 · 답장 칸 · 더 보기 대신 「지원 보기에서는 읽기만 할 수 있어요」, 1분 다시 읽기 · 새 말 점 끄기도 하지 않는다(서버도 쓰기 forbidden). 남이 맡은 일은 「가져오기」만(답장 · 닫기 없음), 대화가 없으면 「더 보기」도 숨김. 거절되면 「지금은 할 수 없어요. 답장 · 닫기는 맡은 사람만, 되돌리기는 닫은 사람만…」. 사진을 붙여도 「보내고 닫기」는 같은 액션 한 길(AI 초안 id `assistDraftId` 도 같이 — 되돌리기 토스트 · 「보냈어요」가 덮지 않음). 보내는 사이 남이 가져갔거나 이미 닫았으면 답장은 나가고 일은 안 닫힌다 — 되돌리기 없이 「보냈어요 · 다른 사람이 맡아서 닫지 않았어요」/「보냈어요 · 다른 사람이 이미 닫았어요」 뒤 큐 다시 읽기. 회사 보내기가 꺼져 있으면 같은 토스트 앞이 「저장했어요 · 보내기가 켜지면 나가요」. 검증에서 막힌 것(AI 초안 자리 표시 등)은 답장 칸 아래 안내만 — 띠 「보내기 실패」는 진짜 실패만. 새 말 점 끄기는 안 맡은 일 · 내가 맡은 일을 열 때(51a §9-3) 화면이 본 마지막 손님 말 시각(`seenAt`)을 보내고, 서버가 `cleared: true` 라고 할 때만 점을 끈다(그 뒤 새 말이 있으면 남김). 실패하면 5초 뒤 한 번 더(화면을 떠나면 취소), 그래도 안 되면 다음에 열 때 다시. 점 끄기 호출은 `withPaneQuiet` 로 감싸고 실제로 껐을 때만 `notifyPaneMutated()`. 「보내고 닫기」가 같은 대화의 다른 열린 일까지 닫으면(`closedHandoffIds`) 토스트는 「보내고 넘긴 일 N건을 닫았어요 · 되돌리기」, 되돌리기는 전부에. 되돌리기가 실패하면 접히던 줄을 바로 제자리로. 다시 보내기를 누르면 지난 「보내기 실패」 띠는 내린다. 접힘 타이머는 되돌리기 · 화면 떠남 때 정리. 폴드 · 태블릿 답장 칸 아래 여백 = 홈 막대(`max(12px, safe-area)`). 메시지함 답장이 넘긴 일 여러 건을 같이 닫으면 토스트 하나 「넘긴 일 N건도 함께 닫았어요 · 되돌리기」(되돌리기는 전부, 실패하면 오류 문구), 보내기 꺼짐이면 「저장했어요 · …」를 같은 토스트에. 메시지함 대화 머리(이름 단추 오른쪽)에 작은 보라 「넘긴 일」 표시 — 열린 넘긴 일이 있고 답할 권한이 있을 때만, 누르면 `/mobile/handoffs/<id>`(대시보드로 건너가지 않음). 닫히면 대화를 다시 읽어 사라진다.
- 대시보드로 가는 링크 없음(완전 분리). 문서 51a §9.

## 2026-12-07 메뉴 합치기 3/4 — 「요청」 = 요청 | 리넨 (0-H, 커밋 `e40abcdd`)

- **메뉴 한 줄**: 「린넨 반품」 줄(`id: "linen-return"`)을 사이드 메뉴 · 서랍 「업무」 묶음(`WORK_ORDER`) · 레일 · 태블릿 사이드바 · 탭 편집 후보에서 뺐다. 「요청」 줄(`id: "requests"`, 이름 그대로)이 요청 목록 · 리넨 두 화면을 품는다(`mobileNavSections.requests`). 서랍 검색은 「리넨」과 예전 이름 「린넨」 · 「반품」(ja 「リンネン」 · 「返却」, en 「linens」 · 「return」)으로도 찾는다(탭 정의 `searchAliases` → `mobileSectionTabLabels`).
- **탭 줄은 하나 — 요청 목록의 글자 탭 줄 끝에 「리넨」**: 공지 · 메시지처럼 `SectionTabs` 를 머리 아래에 따로 두면 요청 종류 탭(전체 · 수리 요청 · 분실물 · 비품 주문)과 두 줄이 겹쳐 시안과 다르다 → **요청 목록의 기존 탭 줄(`.rqw-tabs`)을 넓혔다.** 종류 탭은 그대로 버튼(주소 `?type=`), 끝의 「리넨」만 `/mobile/linen-return` 링크(`replace`). 종류 탭만 `role="tablist"`(안쪽 `.rqw-tabs__list`), 「리넨」은 그 밖의 보통 링크(역할 섞지 않음). 줄에 `data-section-tabs`(셸이 탭 이동 방향으로 그림) · `data-swipe-back="off"`(가로로 넘칠 수 있음). 리넨은 숫자 없음. **넘치면 오른쪽 끝 흐림**(`use-tab-row-fade.ts` 가 넘치고 끝까지 안 밀었을 때만 `data-fade-end` → `mask-image`, 정적이라 동작 줄이기에서도 같음) — 리넨 화면 탭 줄도 같다.
- **리넨 화면**(`/mobile/linen-return` 건물 고르기 · `/list` 건물 목록): 요청 목록과 같은 머리(큰 제목 「요청」 · 한 줄 · 바로가기 타일 셋, 공용 `RequestsSectionHead`) + 같은 모양 탭 줄(`RequestsLinenTabs` — 종류 탭은 `/mobile/requests?type=…` 링크, 「리넨」은 링크가 아닌 `aria-current` 글자라 다시 눌러도 새로 읽지 않음 · `<nav aria-label>` = `mobile.requestsTabsLabel` · 좁은 폭에서 가로 위치 맞춤). 그 아래 건물 고르기는 한 줄 안내만(`BuildingPicker embedded`), 건물 목록은 머리 위 줄(「린넨 반품」 작은 글자)을 빼고 건물 이름을 22px 로(`.lnw-head.is-embedded`). 리넨 화면의 종류 탭에는 숫자를 그리지 않는다(요청 전체를 다시 읽지 않으려고 — 시안과 다른 점). 셸 제목 「요청」.
- **주소 그대로**: `/mobile/linen-return` 과 하위(`new` · `list` · `ledger` · `record/[id]` · `record/[id]/edit`) 모두. 모두 `activeItem="requests"` — 서랍 · 레일 · 사이드바 · 하단 탭이 「요청」을 켠다. 로딩 자리 셸은 `mobileSectionMenuIdForPath` 로 같은 줄을 찾는다. 등록 · 장부 · 상세 · 수정에는 탭 줄 없음(다른 합친 메뉴의 상세와 같다).
- **권한**: 리넨은 권한 키 · 기능 스위치가 없어(누구나 기록, 남의 기록 고치기만 `linen.manage`) 알바 · 빈 새 회사도 탭이 보인다. 판정은 2/4 와 같은 `resolveMobileSection("requests")` — 나중에 리넨에 권한이 붙으면 탭만 숨는다. 서버 문은 그대로.
- **예전 하단 탭** `linen-return` → `requests`(`LEGACY_BOTTOM_TAB_IDS`, 읽을 때 바꿈 — DB 그대로).
- **메뉴 숫자**: 「요청」 = 처리할 요청(주문 · 수리 진행 · 오늘 분실물)만. 오늘 리넨 기록 수는 알림용이라 더하지 않는다(탭 정의 `excludeFromBadge` → `mergeSectionBadges` 가 건너뜀).
- **이름**: ko 「린넨」 → 「리넨」(화면 문구 전부). 요청 머리 한 줄 「수리/점검 · 분실물 · 주문 · 리넨을 한곳에서」(ja · en 같이).
- 테스트 `src/lib/__tests__/menu-merge-linen.test.ts`(예전 id · 탭 판정 ko/ja/en · 주소 → 메뉴 · 숫자 · PC 탭).

## 2026-12-07 메뉴 합치기 2/4 — 「손님 메시지」 = 메시지 | 피드백 (0-H, 4a321c36)

- **메뉴 한 줄**: 「손님 메시지」 줄(`id: "messages"`, 이름 그대로)이 손님 메시지 · 게스트 피드백 두 화면을 품는다. 따로 있던 「게스트 피드백」 줄(`id: "complaints"`)은 사이드 메뉴 · 서랍 「소통」 묶음(`COMMS_IDS`) · 레일 · 태블릿 사이드바 · 탭 편집 후보에서 뺐다. 서랍 자리는 예전 손님 메시지 줄 그대로(「업무」 끝). 서랍 검색은 합친 줄을 탭 이름으로도 찾는다(`mobileSectionTabLabels` — 「게시판」 · 「피드백」).
- **탭 줄**: `/mobile/messages` · `/mobile/complaints` 목록 머리 큰 제목 아래 「메시지 | 피드백」(`SectionTabs`, 1/4 와 같은 것 — 탭 이름은 `messagesShort` · `complaintsShort`). 두 화면 큰 제목 · 셸 제목 「손님 메시지」. 피드백 머리는 제목 + 탭 줄을 위로 올리고 기간 줄 · 「+ 컴플레인 등록」은 그 아래 줄(시안 m-fb). 주소 · 상세 · 알림 링크 그대로, 상세(`/mobile/messages/[id]` · `/mobile/complaints/**`)에는 탭 줄 없음.
- **활성 줄**: 피드백 화면 전부(목록 · 새로 쓰기 · 상세 · 리뷰 상세)가 `activeItem="messages"`. 태블릿 2분할 칸 패턴(`split-pane.ts`의 `messages` · `complaints`)은 그대로 — 목록 화면이 각자 `SplitList detail=…` 를 쓴다.
- **권한(사용자 결정) — 메뉴 줄은 품은 탭 하나라도 보이면 보인다.** 탭마다 권한 키: 메시지 = `guest_messages.view`, 피드백 = 없음(전원). 판정은 `navigation.ts` 한 곳:
  - `canSeeMobileNavItem` — 합친 메뉴 id 면 줄 자체 권한이 아니라 `mobileNavSections` 의 탭들로 판정(하나라도 보이면 보임).
  - `presentMobileNavItem(s)` — 첫 탭(자기 화면)을 못 보면 처음 보이는 탭 화면 모양(이름 · 아이콘 · 주소, `SECTION_SOLO_ITEMS`)으로 바꾼다. **id 는 그대로**(`messages` — 활성 표시 · 하단 탭 저장 · 숫자 키). 레일 · 사이드바 아이콘은 새 `NavigationItem.glyph`(없으면 id).
  - 서랍 · 레일 · 태블릿 사이드바 · 하단 탭 · 탭 편집 후보 · 로딩 자리 셸(`mobile-shell-placeholder.tsx`) · 계정 화면 「하단 탭」 줄이 모두 `presentMobileNavItems` 를 쓴다 — 서로 갈라지지 않는다.
  - 결과: `guest_messages.view` 없는 사람(알바 · 빈 새 회사) = 줄 이름 「게스트 피드백」(좁은 자리 「피드백」) · 피드백 아이콘 → `/mobile/complaints`, 탭 줄 없음, 큰 제목 · 셸 제목 「게스트 피드백」. 메시지 화면으로 가는 메뉴는 어디에도 없다. 서버 페이지 문은 그대로(`/mobile/messages` 는 권한 없으면 `/mobile`).
- **예전 하단 탭** `complaints` → `messages`(`LEGACY_BOTTOM_TAB_IDS`). 메시지를 못 보는 사람도 그 탭이 사라지지 않고 위 모양(피드백)으로 그려진다.
- **메뉴 숫자**: `mergeSectionBadges(badges, session)` 가 **보이는 탭의 숫자만** 더한다. 더할 게 없으면 그 줄 숫자를 지운다(메뉴 id 와 탭 id 가 같은 `messages` 포함). 피드백은 숫자가 없어 지금은 손님 메시지 「답장 기다림」 수 그대로.
- **큰 제목 크기 맞춤**: 메시지 목록 제목(`.gm-mlist-head h1`)을 28px · 700 에서 모바일 큰 제목 표준 **34/41 · 600**(공지 `.ntw-head` · 게시판 `.bdw-head` · 피드백 `.fbw-head` 와 같음)으로 — 탭을 바꿔도 제목이 튀지 않는다. 셸 큰 제목 감지(`[data-large-title], h1` 첫 요소)는 그대로 같은 h1 을 본다.
- **피드백 머리 빈 줄 없음**: 탭 줄이 제목을 가져간 상태에서 기간 칩도 「새로 쓰기」 단추도 없으면(수기 보기 · 등록 권한 없음) `.fbw-head__top` 줄을 그리지 않는다(빈 줄이 16px 간격만 더하던 것).
- **서랍 검색**: 합친 줄은 품은 탭 이름으로도 찾지만 **이 사람에게 보이는 탭 이름만**(`mobileSectionTabLabels(menuId, session)`) — 메시지를 못 보는 알바가 「메시지」로 찾으면 줄이 나오지 않는다.
- **하단 탭 다시 누르기**: 1/4 와 같다 — 합친 「손님 메시지」 탭이 활성일 때 다시 누르면 그 줄의 기본 화면(`item.href` — 보통 `/mobile/messages`, 메시지를 못 보는 사람은 `/mobile/complaints`)으로 간다. 피드백 화면에서 누르면 메시지 탭으로, 이미 기본 주소면 맨 위로 스크롤.
- 테스트 `src/lib/__tests__/mobile-nav-sections.test.ts`(전체 권한 · 알바 · 빈 새 회사 · 예전 id · 숫자 거르기).

## 2026-12-07 메뉴 합치기 1/4 — 「공지 · 게시판」 (0-H, 커밋 `87d573f3`)

- **메뉴 한 줄**: 모바일 「공지」 줄의 정식 이름이 「공지 · 게시판」(`localizedNavigationLabels.mobile.announcementsBoard` — ko 「공지 · 게시판」 · ja 「お知らせ・掲示板」 · en 「Notices & board」).
  따로 있던 「게시판」 줄(`id: "board"`)은 사이드 메뉴 · 서랍 「소통」 묶음(`COMMS_IDS`) · 레일 · 탭 편집 후보에서 뺐다. 좁은 자리(하단 탭 · 폴드 레일 · 서랍 자주 쓰는 칸 · 탭 편집)는 지금처럼 축약형 `announcementsShort`(공지 / お知らせ / Notices).
- **주소는 그대로**: `/mobile/announcements` · `/mobile/board`(+ 상세 · 글쓰기 · 고치기 · 신고) 모두 같은 주소, 넘겨주기 없음, 알림 링크 그대로. 게시판 화면들도 `activeItem="announcements"` 라 「공지 · 게시판」 줄이 켜진다. 로딩 자리 셸은 `mobileSectionMenuIdForPath()` 로 `/mobile/board/**` 를 같은 줄에 잇는다.
- **화면 탭 줄 `SectionTabs`**(`src/components/shell/section-tabs.tsx` · `section-tabs.css`): 두 화면 머리 바로 아래 「공지 | 게시판」. 탭은 주소 링크(`replace` — 기록을 쌓지 않음, 현재 탭 `aria-current="page"`), `<nav aria-label=합친 이름>` · `data-section-tabs`(셸이 탭 전환 = 밀어 넣지 않고 제자리 바꾸기로 본다 — 지금 탭을 다시 누를 때는 방향을 남기지 않음). 탭 둘은 가로로 넘치지 않아 스와이프 뒤로가기를 막지 않는다(넘치게 되면 `data-swipe-back="off"` 를 다시 단다).
  모양: 평평한 줄 · 간격 6px · 높이 36px · 안쪽 0 14px · 모서리 10px · 15px 글자, 안 고른 탭 투명 바탕 + `--muted-foreground`, 고른 탭 옅은 보라(`--primary` 10%) + `--primary-ink` · 600. 테두리 · 밑줄 · 왼쪽 막대 없음, 가로 넘김(스크롤바 숨김). 움직임은 고른 배경 200ms 하나(줄인 움직임이면 없음). 숫자는 안 붙였다(새 조회 없이).
  두 화면의 큰 제목 · 셸 제목은 모두 「공지 · 게시판」.
- **정의 한 곳** `mobileNavSections`(`src/config/navigation.ts`, 키 = 메뉴 id): 보일 탭은 서버가 `resolveMobileSection(menuId, session, locale)` 로 메뉴와 같은 판정(권한 · 회사별 기능 스위치)으로 거르고, **보이는 탭이 하나뿐이면 탭 줄을 숨기고 제목은 그 화면 이름**(공지 / 게시판). 공지 · 게시판은 지금 스위치 대상이 아니라 새 회사에서도 둘 다 보인다.
- **메뉴 숫자**: 합친 줄은 품은 화면 숫자의 합(공지 안 읽음 + 게시판 안 읽음 — `mergeSectionBadges`, 셸에서. 2/4 부터 보이는 탭만). 서버 숫자(`getMobileNavBadges`)는 그대로 키별.
- **저장된 하단 탭**: `profiles.bottom_nav_tabs` 에 `"board"` 가 남아 있어도 DB 는 고치지 않는다 — `LEGACY_BOTTOM_TAB_IDS`(`{ board: "announcements" }`)로 읽을 때(`resolveBottomNavItems`) · 저장 정리(`sanitizeBottomNavTabIds`) 때 바꾸고 중복을 뺀다(`normalizeBottomNavTabIds`). 다음 화면(손님 메시지 | 피드백 · 요청 | 리넨)도 이 표에 한 줄씩 더한다.
- 테스트 `src/lib/__tests__/mobile-nav-sections.test.ts`.

## 2026-12-07 회사별 기능 스위치(D11 · `organization_features`)

- 메뉴 항목에 `feature` 키(`NavigationItem.feature`)가 있으면 그 회사에서 기능이 켜져 있을 때만 보인다 — `canSeeMobileNavItem` 이 권한과 함께 본다.
  사이드 메뉴 · 하단 탭 · 탭 편집(FAB) 모두 같은 함수라, 꺼진 기능은 저장된 하단 탭에 있어도 안 그려진다(`profiles.bottom_nav_tabs` 값은 그대로).
- 지금 `feature` 가 붙은 항목: 할 일(`tasks`) · 제안함(`suggestions`). 계정 화면의 제안함 도움말 링크도 같이 숨고, 계정 화면 「하단 탭」 줄의 탭 이름도 탭 바와 같은 거르기(`canSeeMobileNavItem`)를 거친다. 스위치를 바꾼 직후 열린 화면의 메뉴는 새로고침 전까지 남는다(서버 문은 바로 막힘). 주소를 직접 열면 페이지가 `/mobile` 로 보낸다.
- 새 회사는 기본 꺼짐, 마이그레이션 `202612070006` 적용 때 있던 회사는 켬. 끄면 데이터는 그대로. 설계 `docs/engineering/17-multi-tenant-foundation.md` §2-7.

## 2026-08-06 accessibility copy contract

Shared mobile overlays and controls, including image-lightbox close actions, date-range previous/next month controls, toggles, overflow menus, and remove actions, receive localized accessible names from their owning `ko`/`ja`/`en` dictionary. Shared components must not provide an English-only default label.

## 2026-12-07 메뉴 서랍 — 「다른 회사로 이동」 (PMS 0-B UI)

- 보이는 조건: 서버가 세션에 실어 준 `session.switchableOrganizations`(active 소속 · active 회사만, `listSwitchableOrganizations`)가 **2곳 이상**일 때만. 1곳이면 서랍은 예전 그대로(줄 없음). 클라이언트가 직접 조회하지 않는다.
- 자리: 하단 프로필을 누르면 계정 설정 아래에 다른 회사로 이동이 나온다.
- 누르면 **서랍을 먼저 닫고** 공용 `BottomSheet` 「회사 고르기」를 연다(서랍 Esc · 끌어 닫기와 시트가 겹치지 않게). X 단추 없음 · 끌어 닫기 · 스크림 · Esc, `tablet:` 에서는 규칙대로 가운데 카드.
- 시트 줄 = PC 와 같은 `OrgSwitchList`(`src/components/shell/org-switch-list.tsx`): 회사 첫 글자 로고(id 로 정한 짙은 색) · 회사 이름 · 그 회사에서의 내 역할. 지금 회사 = 옅은 보라 `#f1ecfd` + 체크 + `aria-current`(왼쪽 막대 없음).
- 고르기: 지금 회사 → 닫기만. 다른 회사 → 그 줄에 진행 표시(`role=status`) · 나머지 줄 흐리게 · 두 번 누르기 막음 · 시트 닫기 막음(`dismissDisabled`) → 서버가 받아 주면 성공 햅틱 → 화면 흰색 120ms → `finishOrgSwitch`(회사별 저장값 · 화면 저장본 지우고 전체 새로 불러오기). 실패 → 줄 되살리고 빨간(`#c4364b`) `role=alert` 한 줄.
- 누름 반응은 globals.css 공용 규칙(`[data-sheet]`) 그대로. 줄임 동작 설정이면 투명도만.
- 태블릿도 같은 프로필 메뉴와 회사 전환 시트를 쓴다. 접힌 레일에서는 펼치기 버튼으로 연다.
- 줄 이름표는 1.35배 글자 · ja 좁은 폰에서 말줄임 없이 줄바꿈(줄 높이가 늘어남, ko 는 `keep-all` 로 어절 사이에서만), 「N곳 더」 · 〉는 줄지 않는다. 태블릿 사이드바 줄(`OrgSwitchRow compact`)은 「N곳 더」를 빼고 〉만 둔다 — 248px 에서 세 언어 모두 한 줄, 서랍 · 폰 줄은 그대로.
- 이동 직전 흰 덮개는 `data-native-back-overlay`(스와이프 뒤로가기가 시작하지 않음) · 줄임 동작 설정이면 바로 흰색. 뒤로 가기로 bfcache 에서 되살아나면 새로 불러온다(`pageshow` persisted).
- 서버가 `forbidden` · `invalid`(회사 정지 · 소속 빠짐 — 목록이 낡음)면 `router.refresh()` 로 목록을 다시 받고 「이 회사로 이동할 수 없어요. 목록을 새로 불러왔어요.」(`orgSwitch.unavailable`), 그 밖 오류는 「다시 눌러 주세요」. 실패 뒤 초점은 누른 줄로 돌아온다.

## Purpose

The mobile/PWA field interface should be optimized for fast daily work by on-site staff, field managers, regular staff, and part-time staff.

## Entry Routing Contract

The product must not show a public root-level version chooser such as:

- "Go to dashboard"
- "Go to mobile version"

Confirmed routing direction:

- **Desktop / PC** root access should enter the desktop auth flow first (`/auth/login`), then proceed to the dashboard/web side after authentication/onboarding resolution
- **Mobile / tablet** access should go directly to the mobile side (`/mobile`)
- **Mobile / tablet must never render `/admin*` dashboard pages.** If a mobile request arrives at
  `/admin*` directly (shared link, KakaoTalk/LINE in-app browser, stale `next=/admin`, or OAuth
  callback), the route is normalized to `/mobile` before the dashboard page renders.
- Auth, OAuth callback, password-reset, and onboarding completion must also normalize mobile
  `next=/admin*` to `/mobile`.
- If an authenticated mobile session has no organization/workspace context, `/mobile/*` routes must
  redirect to `/mobile/unavailable` instead of `/admin`. This keeps the field app and dashboard
  surfaces separated even for platform/admin-only accounts or stale sessions.
- If the dashboard later offers a way to open the mobile version, that belongs **inside the dashboard**
  after login, not on the root landing page

This means any temporary/manual entry chooser screen is a development artifact and must not remain in
the real product flow.

## Confirmed Bottom Tabs

The bottom bar uses a **center-action ("추가") button** design: four tabs split 2 / 2 around a raised central FAB.

```txt
Home   Calendar   [ ✎ 편집 (center FAB) ]   Requests   Announcements
```

- **The four side tabs are per-user customizable.** Each user picks which features sit in their bottom bar (all four slots are free to change). The chosen ids are persisted per user in `profiles.bottom_nav_tabs` (Supabase) and synced across devices. Defaults: Home, Calendar, Requests, Announcements.
- **Quick actions** opens from the center plus button. The last row opens the tab editor described below. Changes save on close via `updateBottomNavTabs`.
- **Cleaning** is not a default bottom tab but can be pinned via the editor. Since 2026-10-28 it is shown only to `cleaning.assign` holders (side menu and bottom tab both filtered) and opens the 청소 현황판; field staff start and finish rooms in 「오늘 내 방」 (`/mobile/shift/today`), whose 「목록에 없는 방 · 셋팅 청소」 link opens the old list (`/mobile/cleaning?work=1`). See `07-cleaning-workflow.md` 「2026-10-28 모바일 청소 현황판」.
- Profile and user directory remain accessible from the top-right profile button / side menu rather than the bottom bar (Directory may also be pinned).
- **Todoist** (`투두이스트` / `Todoist` / `Todoist`, id `tasks`, `/mobile/tasks`) is a side-menu entry + pinnable bottom-bar candidate. Internal chip-tab views (Today default · Tomorrow · Inbox(관리함) · **프로젝트** · **지시(받은/보낸)** · Completed(완료/기록) · Calendar); quick add + detailed create (`/new`), task detail (`/[id]`), core edit (`/[id]/edit`). Personal-by-default with shared participant tasks; task calendar is separate from the reservation calendar. 프로젝트 탭은 기능 구현 완료(2026-06-15, 첫 슬라이스); 마이그레이션 `202606150002_projects.sql` 적용 필요. User-facing naming is `Todoist`; route id remains `tasks`. See `docs/product/18-todo-task-workflow.md` and `docs/product/23-project-workflow.md`.
- **Suggestions / Feedback Box** (`제안함` / `提案箱` / `Suggestions`, id `suggestions`, `/mobile/suggestions`, `Inbox` icon) is a side-menu entry + pinnable bottom-bar candidate. Screens: list (`받은/보낸/참조` text tabs + one 「진행 중만 ⌄」 filter that opens a BottomSheet — white redesign 2026-10-15), compose (`/new`), and a **role-aware** detail (`/[id]`) — recipient gets an inline 4-button status control (hold / complete open a note BottomSheet), every participant gets the inline comment thread + composer; the old `/referenced` route now redirects to the list. **Fully wired and shippable as of 2026-06-16 (Steps 1–8):** schema + create + list + participant-only detail + comments + recipient-only status workflow + notifications, all localized ko/ja/en. Suggestion notifications use the `suggestion_activity` type, deep-link to the suggestion, and render in the live `/mobile/notifications` bell feed. See `docs/product/22-staff-suggestions-workflow.md`.
- **Attendance / 근태** (`근태` / `勤怠` / `Attendance`, id `attendance`, `/mobile/attendance`, `Clock` icon) is a side-menu entry + pinnable bottom-bar candidate. Screens: home ring-hero clock (`/mobile/attendance`, states 출근 전/근무 중/휴게 중), GPS+QR capture (`/mobile/attendance/capture?mode=in|out`), correction request + status (`/mobile/attendance/correction`), **own history (`/mobile/attendance/history`, Step 5)**, and **own monthly pay (`/mobile/attendance/pay`, Step 10)**. **Now functional (Steps 3–10, 2026-06-17/18):** real GPS+QR clock-in/out, break start/end (clock-out blocked while on break), self-scoped history, correction/exception requests, and a self hourly **expected-pay** screen. Admin review + correction approval + manual session management are already server-backed, and the active dashboard rebuild now treats their admin UI as a first-class module. The home shows 이력 + 급여 shortcut entry rows in all three states (idle / open / break), placed below the primary action buttons. (2026-06-23) Wi-Fi stays `준비중`. The design's own 5-tab bottom bar is intentionally dropped in favor of the app's global bottom nav. Finalization / dashboard / export remain dashboard work rather than mobile-primary work. See `docs/product/24-attendance-workflow.md`, `docs/product/21-attendance-payroll-workflow.md`, and `docs/product/05-admin-web-ia.md`.
- **Logs / 로그** (`로그` / `ログ` / `Logs`, id `activity-log`, `/mobile/activity-log`, `ScrollText` icon) — side-menu pinned row above 계정 설정 · 문의 · 버그 신고 + pinnable bottom-bar candidate, `activity_log.view` only. Phone: list + filter `BottomSheet` (period via `DatePickerSheet`) + detail sheet; fold (≥600): the admin table reused; tablet: list | own detail pane via `useIsTablet()` (`wide`). See `docs/product/57-activity-log.md` §9.
- **Linen Return** (`린넨 반품` / `リネン返却` / `Linen Return`, id `linen-return`, `/mobile/linen-return`) **Since 2026-12-07 (0-H 3/4) it is no longer its own menu row** — it is the 「리넨」 tab at the end of the 「요청」 tab row (see 「메뉴 합치기 3/4」 at the top); a saved `linen-return` bottom tab reads as `requests`. Building-first flow: building picker → building list → create / detail / ledger. See `docs/product/19-linen-defect-workflow.md`.
- **Guest Feedback** (nav label `피드백` / `ゲストの声` / `Feedback`; screen title `게스트 피드백` /
  `ゲストフィードバック` / `Guest Feedback`, `/mobile/complaints`). **Since 2026-12-07 (0-H 2/4) it is no longer its own
  menu row** — it is the 「피드백」 tab of the 「손님 메시지」 row (`id: "messages"`; see the top section). Before that it was a
  side-menu entry and a pinnable bottom-bar candidate, not a default tab. The existing mobile manual
  complaint flow is redesigned as one entry point with two distinct data views: **수동 컴플레인** and
  **외부 리뷰**. It does not add a feature-specific header, tab bar, or navigation shell.
  - **Renamed from `컴플레인` on 2026-08-11.** The screen collects Airbnb / Booking.com reviews —
    including good ones — plus the problem-room rollup, so "complaint" named only one of its three
    views. Route id, path, and the `customer_complaints` table are unchanged: this is a display-name
    change only, so bookmarks and persisted `profiles.bottom_nav_tabs` values keep working.
  - **The nav label is deliberately shorter than the screen title.** Bottom-tab labels render at
    10.5px in a ~72px column, so `게스트 피드백` / `ゲストフィードバック` would wrap and push the tab
    bar taller. The Japanese nav label stays within the 6-character ceiling set by the longest
    existing tab label (`スタッフ一覧`). "수동 컴플레인" and every other complaint-entity string
    (등록 / 삭제 / 전환) keeps the word complaint — the entity did not get renamed, the feature did.
  - **화이트 리디자인(2026-10-14)**: 목록 머리는 `FeedbackHead`(제목 · 기간 줄 · 「+ 컴플레인 등록」 · 보기 셋 세그 — 외부 리뷰 /
    수동 컴플레인 + 미처리 수 / 건물 · 객실별)로 바뀌었고 `ComplaintViewTabs` 와 떠 있는 + 버튼은 없어졌다. 리뷰 고르기는 쿼리
    (`provider` · `risk` · `building` · `rl` · `from` · `to` · `page`), 기본 기간은 최근 90일(도쿄). 상세: 25번 「화이트 리디자인」.
    아래 문단은 그 전 상태의 기록이다.
  - `/mobile/complaints`: the two views are separated before filtering via a `?view=manual|reviews`
    tab switch rendered above the list content (`ComplaintViewTabs`, plain `<Link>` tabs — no client
    state, so only the active view's data is fetched). Manual complaints keep their existing
    platform / open-resolved / building-room filters and create entry unchanged. External reviews
    (implemented 2026-08-05) apply client-side platform and problem-only chip filters plus a building
    chip derived from the fetched reviews themselves (no separate property lookup); a review-date range
    filter is implemented through `from`/`to` query parameters and shared range controls. Sort
    order (risk → lower source rating → newest) comes from `listExternalReviews` and is not
    re-sorted client-side.
  - `/mobile/complaints/new`: manual complaint registration remains available only to the existing
    write roles. The reservation-calendar `?reservationId=` prefill path remains valid.
  - `/mobile/complaints/[id]`: manual complaint detail retains status, comments and photos.
  - `/mobile/complaints/reviews/[id]` (implemented 2026-08-05): read-only external review detail
    shows the native rating and risk chip, the provider-supplied `rating_breakdown` (Airbnb
    `category_ratings[]` / Booking.com `scoring{...}`, never normalized into a common schema),
    building/room/reservation context, and linked-complaint state or a convert action. A missing room
    is shown as `객실 정보 없음` rather than hidden; Airbnb rows explicitly note the missing reservation
    id and reviewer name. Booking.com positive and negative text render as separate blocks; a
    valid score-only review shows a "score only" notice instead of an empty body and offers no
    translate button. Airbnb `private_feedback` renders in a visually distinct dashed block with a
    private badge, never mixed into the public review, and is explicitly noted as not affecting the
    rating. Booking.com's existing OTA reply shows read-only with no reply-compose UI. Translation is
    a single "view translation" toggle per review (not per paragraph) that reuses any already-cached
    parts and only calls `translateReviewPartAction` for the still-missing ones on demand; it never
    runs from the list. Converting a review into a manual complaint opens the canonical `BottomSheet`
    with a title/description form; the button is gated by the same write roles as manual complaint
    creation and the server re-checks the role and the review's organization.
  - The external-review view surfaces period rating summaries by building/room in the mobile
    `?view=rooms` board, using the same `summarizeReviewsByPlace` function as the admin console.
  - Any active organization member may read external reviews. Only existing complaint-write roles can
    create a linked manual complaint; this is not automatic even for risky ratings. The mobile screen
    uses the existing shared sheet/edge-swipe/scroll contracts — no new bottom-sheet shell.
  - Mobile is a field-oriented view of the **same organization data source** used by
    `/admin/complaints`; it does not maintain a mobile-only complaint/review list. Manual registration,
    comments, status changes, review-to-complaint links and cached translations created on either
    surface are visible on the other surface under the same permissions.
  - Full domain contract: `docs/product/25-complaint-workflow.md`.

Implementation note:

- The mobile navigation contract is implemented in `src/config/navigation.ts`.
- The initial mobile shell is implemented in `src/components/shell/mobile-shell.tsx`.
- Any future mobile screen should reuse this navigation contract instead of redefining tabs locally.
- Navigation labels are localized through `src/lib/i18n.ts` and `src/config/navigation.ts`.
- **뒤로가기 — 화면 스와이프 (2026-10-08, 사용자 지시 · 01번 결정 로그).** 모바일 화면은 좌상단 뒤로가기 버튼을
  그리지 않는다(2026-06-15 결정 유지). 뒤로 가기는 **화면 어디서든 오른쪽으로 미는 제스처**가 맡는다 — 인스타그램 · iOS 26 의
  화면 전체 뒤로 스와이프와 같은 방식. 가장자리에서만이 아니다.

  **동작.** 손가락을 따라 지금 화면이 밀리고(그림자), 아래에서 **이전 화면이 30% 뒤에서 따라 들어오며 어둠이 걷힌다**(iOS
  내비게이션 전환). 놓을 때 판 폭의 35%(**최대 220px** — 태블릿 가로에서 326px 를 끌어야 했다)를 넘겼거나 오른쪽으로 빠르게
  튕겼으면 이전 화면으로, 아니면 제자리로. 이동한 새 화면은 전환 애니메이션 없이 그 자리에 나타난다(두 번 미끄러지지 않게).
  **다듬기 (2026-10-20, 사용자 지시 「인스타처럼 자연스럽게」 · 점검 측정 후):**
  - **둥근 판** — 미는 동안 판 모서리를 화면 모서리처럼 둥글게(인스타그램). 반경은 `--screen-corner` 가 있으면 그 값, 없으면
    아이폰은 화면 크기 · 배율로 기종별 값(2026-10-22 `iphoneScreenCorner` — 홈 버튼 기종 0, X~17 39~62px, 모르는 기종 44) · 그 밖 28px
    (웹은 기기 곡률을 못 읽어 표로 둔다). 아래 이전 화면도 같은 반경으로 잘린다. 쉬는 동안엔 각진 판.
  - **놓은 뒤 손가락 속도 이어받기** — 전에는 140~320ms 에 시작이 가파른 곡선이라 놓는 첫 프레임에 화면이 손가락보다 약 25배
    빨리 튀었다(측정: 0.18px/ms → 77px). 이제 곡선 시작 기울기를 손가락 속도에 맞추고(멈춘 채 놓으면 0.3px/ms 로 출발) 220~380ms
    에 부드럽게 멈춘다(`settleMotion`). iOS · Ionic(`swipe-back.ts`)과 같은 원리.
  - **이동을 조금 일찍** — 넘어가는 움직임이 96% 진행됐을 때 이동을 시작한다. 끝난 뒤에 시작하면 새 화면을 그리는 동안(저가 폰
    300ms) 그림만 있는 화면이 눌리지 않았다.
  **이전 120Hz 점검 (2026-10-21, 사용자 「아이폰 홈 화면 추가에서 120Hz 보다 60Hz 보는 느낌」):**
  - **원인** — iOS Safari · 홈 화면 PWA(그리고 앱 WebView)는 기본값으로 JS 가 그리는 움직임을 60Hz 로 돌린다(스크롤은 시스템이 그려 120Hz).
    손가락을 따라가는 동안은 JS 가 매 프레임 그리므로 60Hz — **웹에서는 끌 수 없다.** 미는 동안 계산 자체는 가볍다(CPU 4배 감속 실측
    약 170프레임 중 늦은 프레임 1~3개).
  - **판은 `transform` 으로 민다**(전엔 `translate` 속성) — 놓은 뒤의 움직임은 CSS 전환이라 시스템 합성기가 돌릴 수 있는데, 합성기 가속이
    확실한 `transform` 으로 바꿨다. 도착 직전 새 화면을 그리느라 메인 스레드가 바빠도(실측 4배 감속 64~93ms) 움직임은 끊기지 않는다.
    뒤로가기는 가로 `transform`, 새로고침은 세로 `translate`로 나눈다. 손을 놓고 본문이 올라오는 도중에
    뒤로가기를 시작해도 원래 세로 복귀 동작을 끝까지 이어간다.
  - **미는 동안 다시 복제 안 함** — 엔진이 당겨서 새로고침 띠(`[data-ptr-indicator]`)를 숨기는 것을 「내용이 바뀜」으로 세어, 놓은 뒤 움직임
    한가운데서 복제가 메인 스레드를 잡았다. 이제 그 스타일 변경은 세지 않는다(`snapshot-store.ts`).
  - **앱(iOS)** — `Info.plist` 에 `CADisableMinimumFrameDurationOnPhone`(ProMotion 아이폰에서 앱 애니메이션 60Hz 제한 해제). 새 앱 빌드부터.
  - **고주사율 대응 (2026-12-20)** — 웹과 앱에서 이동 입력을 다음 프레임까지 기다리지 않고 바로 반영한다. 기존 가로 스크롤과 세로 스크롤 우선순위는 유지한다.
    iOS 앱은 새 빌드부터 방향을 확정하면 설정된 서버의 최상위 화면에서만 고주사율을 요청한다. CADisplayLink를 사용하고 디버그 빌드에서는 콜백 빈도를 기록한다.
    최대 120Hz로 기기 한도에 맞추고 저전력 모드와 60Hz 기기는 제외한다. 취소가 끝나거나 이동이 시작될 때, 비활성화, 전원 모드 변경, 6초 경과 시 해제한다.
    웹과 기존 앱은 네이티브 요청 없이 동작한다. 진단창 input Hz는 받은 입력 빈도다. 실제 화면 표시 속도는 실기기에서 Instruments로 별도 확인한다.
    회귀 검사 — scripts/dev/mobile-swipe-check.mjs, scripts/dev/ios-swipe-rate-test.swift.
  - **손가락에 붙기 (2026-12-20)** — 방향 판정 뒤 첫 이동 거리부터 실제 손가락 위치에 맞춘다. 이동 알림이 한 번이어도 시작점부터 거리와 속도를 잰다.
    미는 중과 놓은 뒤 전환 중에는 예약된 화면 복제를 미룬다. 이전 화면이 없는 바로가기에서는 내용 대신 옅은 로딩 윤곽을 보여 준다.
  - **모바일 손짓과 전환 (2026-12-20)** — 10px 이상 움직인 첫 방향으로 뒤로가기와 당겨서 새로고침을 구분한다.
    가로로 밀다 아래로 꺾어도 새로고침이 함께 실행되지 않는다. 사이드바·하단 시트는 처음 인식한 이동량부터 반영하고,
    16px 미만의 짧은 흔들림은 속도만으로 열거나 닫지 않는다. 시트와 당김은 매번 React 상태를 바꾸지 않고 위치를 바로 갱신한다.
    열리는 중인 사이드바와 시트를 다시 잡으면 그때 보이는 위치에서 시작한다. 닫는 거리 기준을 넘었더라도
    손을 떼기 직전 반대 방향으로 빠르게 되밀면 취소한다. 사이드바는 최소 16px 되밀고 0.4px/ms 이상일 때 취소한다.
    앱은 화면 진입·상하단 바 전환·당김·서랍·시트에도 같은 주사율 요청을 쓴다. 겹친 요청은 마지막 동작에서 해제하고,
    시스템 스크롤은 브라우저에 맡긴다. 운영 웹 변경만으로 이전 iOS 앱에 네이티브 연결이 생기지는 않는다.
    `npm run build` 후 `scripts/dev/mobile-gestures-check.mjs`로 방향 전환·취소·첫 이동·중복 실행을 확인한다.
  - 폰: 화면 전체(상단 바 · 탭 바 포함)가 움직인다.
  - 폴드 · 태블릿: 레일 · 사이드바는 제자리, **오른쪽 본문만** 움직이고 이전 화면도 그 칸 안에만 보인다(아이패드 앱처럼).
  - **예외 — 화면 전체를 덮는 위층 화면**(사진 뷰어 · 출근 QR 스캔, 2026-10-13): 셸 밖 `<body>` 에 떠서 스와이프가 닿지 않으므로 `data-native-back-overlay` 를 달고 **왼쪽 위 ×** · Esc · 안드로이드 뒤로가기로 닫는다.
    게스트 피드백 사진 크게 보기(`src/components/complaints/image-lightbox.tsx`, 2026-11-10)도 같은 표식 `data-native-back-overlay` + 넘기기 제스처 때문에 `data-swipe-back="off"` 를 단다.
  - 2분할 칸 안(`html[data-pane]`)과, 태블릿에서 오른쪽 칸이 열려 있는 동안은 받지 않는다(칸의 이동이 같은 history 에 섞인다).

  **어디서 받나.** 모든 `/mobile` 화면 — **메뉴 첫 화면(홈 · 청소 · 요청 …)도 받는다**(2026-10-09 사용자 결정 「돌아갈 곳이 있으면 다
  받기」). 처음엔 메뉴 첫 화면을 「뒤가 없는 화면」으로 막았는데(`SWIPE_BACK_ROOTS`, 삭제), 사용자가 머무는 화면 대부분이 메뉴 첫
  화면이라 아이폰에서 「안 되는 화면이 더 많다」가 됐고, Android 뒤로가기 버튼은 거기서도 이전 화면으로 가서 기기마다 달랐다.
  **모바일 셸로 그려지는 계정 화면(`/account?mode=mobile`)도 받는다**(2026-10-23 버그 수정 — 주소가 `/mobile` 밖이라 가운데에서 밀면
  반응이 없고 가장자리 OS 제스처만 됐다. 시작 판정 `canStartSwipeBack`, 셸 없는 `/account/id-card` 는 제외).
  돌아갈 곳이 `/mobile` 밖(로그인 · 온보딩 · 계정)이면 받지 않는다(`isSwipeBackScreen` 을 갈 곳에도 적용). 갈 곳은
  「pathname 이 다른 가장 가까운 이전 기록」이다 — 같은 화면 안의 쿼리 이동(`?tab=` · `?month=`)은 화면이 아니므로 건너뛴다.
  앱 안 이전 기록이 없으면(알림 · 새 탭으로 바로 들어온 경우) **위 화면으로 간다**(2026-10-20 — 뒤로 버튼이 없는 앱이라 전에는
  갇혔다): 주소를 한 칸씩 올라가 처음 만나는 실제 화면(`parentScreen` · `mobile-screens.ts`), 상세 → 목록 → 메뉴 첫 화면 → 홈.
  기록을 바꿔치기(`router.replace`)한다. 홈에서는 갈 곳이 없어 받지 않는다. Android 뒤로가기 버튼도 같은 규칙이다.

  **우선순위(iOS 26 과 같은 규칙).**
  1. 열린 시트 · 대화상자 · 사이드 메뉴 · 사진 뷰어가 있으면 받지 않는다(`hasOpenOverlay` — Android 뒤로가기 버튼과 같은 판정).
  2. `[data-swipe-back="off"]` 안, 입력칸 · 선택 · 편집 영역, 슬라이더 위에서는 받지 않는다.
  3. 가로 스크롤 영역이 **왼쪽으로 더 갈 수 있으면** 스크롤이 먼저, 왼쪽 끝에 닿아 있으면 뒤로가기.
  4. 첫 10px 이 세로이거나 왼쪽이면 그 터치는 끝까지 스크롤 몫(약 40° 안쪽의 오른쪽 이동만 뒤로가기).
  5. **입력을 시작한 화면(작성 · 수정 폼)은 받지 않는다** — 실수로 밀어 쓰던 내용을 잃지 않게. 그런 화면은 OS 뒤로가기만.
     검색칸(`type="search"` · `role="search"` 안) · 체크 · 라디오 · 선택은 쓰던 내용이 아니므로 세지 않는다(2026-10-20 — 투두 ·
     직원 목록 · 분실물 보관함 · 객실 링크 · 프로젝트 검색에 한 번 치면 그 화면 스와이프가 꺼졌다). 새 검색칸은 `type="search"` 로.
  6. iOS Safari **탭**에서는 왼쪽 24px 를 Safari 의 가장자리 뒤로가기에 비켜 준다. 설치한 PWA · 앱은 가장자리도 우리가 받는다.

  **새 화면 · 컴포넌트 규칙.** 자체 가로 제스처(밀어서 삭제 줄, 캐러셀, 끌어 고르는 격자, 순서 바꾸기 손잡이)를 만들면
  그 요소에 `data-swipe-back="off"` 를 단다 — 밀어서 여는 줄은 **열려 있을 때만**(닫힌 줄을 오른쪽으로 밀면 뒤로가기).
  지금 붙은 곳: 알림 밀어서 읽음 · 지우기 줄(열렸거나 미는 중일 때 — 2026-10-15) · 연차 초안 밀어서 삭제 줄(열렸을 때), 투두 카드(열렸을 때) · 순서 손잡이 · 섹션 손잡이, 예약 캘린더 ·
  판매 캘린더 격자. 몸통이 `<body>` 로 포털되는 시트 · 뷰어는 애초에 판 밖이라 표식이 필요 없다. 새 전체 화면 오버레이는
  Esc 로 닫히게 하고 `role="dialog"` 나 `data-native-back-overlay` 를 붙인다(위 1번 · Android 뒤로가기 버튼이 함께 쓴다).

  **구현** (`src/lib/swipe-back/*`, 셸 연결은 `MobileShell`):
  - `history-tracker.ts` — `pushState` · `replaceState` 를 감싸 **기록마다 번호(`history.state.__so`)** 를 붙이고, 번호 → 주소 표를
    sessionStorage 에 둔다. 뒤로 · 앞으로(popstate)는 번호로 방향을 정확히 안다. Next 가 매 렌더 state 를 갈아 써도 래퍼가 번호를
    다시 붙인다. 루트 레이아웃의 `HistoryTrackerBoot` 가 켠다.
  - `snapshot-store.ts` — 「아래에 깔리는 이전 화면」. Next 는 이동하면 이전 화면을 없애므로 **화면의 보이는 부분을 DOM 으로
    복제**해 기록 번호별로 둔다(메모리 최근 5개). 맡긴 복제본은 한가할 때 HTML 로 **sessionStorage 에도**(최근 10개 · 사용자별 ·
    한 화면 60만 자 이하) 두어, 새로고침 · 앱 재시작 뒤나 5단계보다 깊이 갔다 돌아와도 아래에 이전 화면이 깔린다(전에는 빈 회색 판).
    스크롤 위치는 복제본 요소의 `data-sb-scroll` 에 적어 HTML 로 되살려도 맞춘다. 이미지가 아니라 같은 DOM · CSS 라 선명하고 네이티브 빌드가 필요 없다. 화면 밖 요소는
    같은 크기의 빈 칸으로(연달아 밖인 형제는 칸 하나로) 바꿔 노드 1만 2천 개 화면도 350개 남짓이 된다. 복제는 **한가할 때 미리**
    (화면이 뜬 뒤 · 스크롤 종료 250ms 뒤 · 내용이 바뀐 뒤) 한다. 링크 클릭 중에는 복제하지 않고 다른 주소면 유휴 작업을 앞당긴다.
    떠나기 전에 준비되지 않았다면 최신 상태를 남기기 위해 그때만 동기로 복제한다. 떠나는 커밋 안에서 복제하면 반쯤 바뀐 DOM 을 통째로
    다시 배치해 긴 목록에서 200ms 가 들었다(CPU 4배 감속 측정, 미리 복제로 5~35ms). id 는 지운다.
    **개인정보 · 다시 찍기 (2026-10-26)**: 복제본엔 게스트 이름 · 연락처 같은 화면 내용이 그대로 들어 있다 — 로그아웃 버튼(사이드바 ·
    계정 화면 `<form action={signOut} onSubmit={clearSwipeSnapshots}>`)이 메모리 · sessionStorage(`stayops:swipe-snapshots`)를 비우고
    다음 화면을 잡을 때까지 새로 저장하지 않는다(떠나는 화면의 마지막 맡김 포함). 다른 사용자가 화면을 잡으면(`trackScreen` 의 사용자
    바뀜) 앞 사용자 것을 모두 버린다. **`data-no-snapshot`** 이 붙은 요소는 속 · 속성을 복제하지 않고 같은 크기 빈 칸으로 둔다(민감한 칸
    opt-out). **`data-snapshot-ignore`** 안의 변화는 「내용 바뀜」으로 세지 않는다 — 홈 경과 시계(1초마다)와 당겨서 새로고침 띠에
    붙였다. 전엔 시계가 바뀔 때마다 1.5초 간격으로 화면 전체를 다시 복제했다.
  - `controller.ts` — 제스처 엔진. React 밖에서 판(`[data-swipe-surface]`)에 `transform` 을 직접 써서(2026-10-21 전엔 `translate`) 미는 동안 렌더 0회. 밑그림
    층은 `body` 맨 끝 `position: fixed; z-index: -1; contain: strict` 로 **한가할 때 미리 깔아 두고**(보이지 않게) 밀 때 보이게만 한다
    (드래그 시작 1ms). 미는 동안만 `<main>` · `<body>` 바탕을 투명하게 해 판 뒤로 이 층이 보인다. 이동은 `history.go(-n)`, 옛 판이
    DOM 에서 빠지는 순간(MutationObserver — 그리기 전) 층을 걷는다. 4초 안에 이동이 안 되면 제자리로.
    **당기는 동안과 새로고침 요청 중에는** 판의 `data-ptr-active` 표시로 뒤로가기를 막는다. 안쪽 목록을 스크롤한 상태에서 시작하면
    그 손짓으로 바깥 화면을 새로고침하지 않는다. 세로로 더 넘길 수 있는 내부 목록은 맨 위에서도 같은 규칙을 적용한다.
    입력칸과 편집 영역 위에서 시작하거나 해당 칸에 포커스가 있는 동안에는 본문을 당겨도 새로고침하지 않는다.
    뒤로가기 도중 회전·폴드 펼침 등으로 너비가 달라지면 이동을 실행하기 전까지는 손짓을 취소하고 다음 손짓에서 새 너비를 잰다.
    키보드로 높이만 바뀌는 경우는 유지한다. 이미 시작된 기록 이동은 다시 실행하지 않는다.
    예약 격자는 `data-pull-refresh-at-top`을 달아 맨 위에서만 당겨서 새로고침할 수 있다. 복귀 중 다시 당기면 새로 당긴 거리만 기준에 넣는다.
  - **iOS(WebKit) 팬 선점 (2026-10-08 `c5cdf12`)**: iOS 는 방향 판정(10px) 전에 스크롤 팬을 시작해, 그 뒤 touchmove 를 막을 수 없어
    아이폰에서 제스처가 통째로 무시됐다(Chromium 은 `touch-action` 이 막아 재현 안 됨). 판정 전이라도 오른쪽으로 뚜렷이 가로인 움직임
    (dx > 1.5|dy|)이면 첫 touchmove 부터 막고, 막을 수 없는 touchmove 여도 가로로 잠갔으면 계속 간다.
  - **실기기 진단 표시 (2026-10-09, `src/lib/swipe-back/debug.ts`)**: 홈 화면 앱 · 앱 셸에는 주소창이 없어, **세 손가락으로 한 번
    탭**하면 켜고 끈다(그 기기 localStorage `stayops:swipe-debug`). 화면 위에 빌드(`NEXT_PUBLIC_BUILD_SHA` — Vercel 커밋 앞 7자리) ·
    standalone 여부 · 기록 번호 · 돌아갈 곳 · 최근 터치 8개를 왜 받았는지/안 받았는지(메뉴 첫 화면 · 열린 시트 · 막힌 대상 · 갈 곳 없음 · 앱 밖으로 나감 ·
    판정 전 놓음 · 세로로 거절 · 막을 수 없는 touchmove · 놓을 때 거리/속도)를 띄운다. 개발자용이라 번역하지 않는다. 꺼져 있으면 비용 0.
    **운영 빌드에서는 켤 수 없다(2026-10-31)** — 갤럭시 폴드를 펼쳐 잡다 손가락 세 개가 닿아 우연히 켜지고 저장돼 계속 떴다. 개발 빌드에서만 켜지고,
    운영에서 다시 필요하면 `NEXT_PUBLIC_SWIPE_DEBUG=1` 로 빌드한다. 운영에서는 예전에 저장된 `stayops:swipe-debug` 값도 지운다.
    홈 화면 앱은 SW 가 HTML 을 stale-while-revalidate 로 내준다. 2026-10-19 부터 옛 배포의 저장본은 그리지 않지만, 이름표 확인이 1.5초를 넘기면(느린 망) 옛 빌드가 뜰 수 있어 빌드 표시로 먼저 확인한다.
  - 순수 판정(`history-model.ts` — 갈 곳 · 위 화면 · 방향 잠금 · 이동 거리 · 놓을 때 판정 · 마무리 곡선)은
    `src/lib/__tests__/swipe-back.test.ts`. 화면 목록(`mobile-screens.ts`)이 `src/app/mobile` 과 다르면 테스트가 실패한다.
  - 셸: 스크롤 영역에 `touch-action: pan-y pinch-zoom`(가로 이동은 브라우저가 쓰지 않아 touchmove 를 언제나 막을 수 있다), 스크롤
    위치 복원을 `useLayoutEffect` 로(첫 프레임부터 밑그림과 같은 자리).

  **전환 방향(`src/lib/nav-direction.ts`) 고침.** 2026-10-08 전까지는 「뒤로」를 세우는 코드가 없어 **모든 뒤로가기가 앞으로 미는
  애니메이션**을 틀었다. 이제 popstate 를 기록 번호로 판정해 OS 뒤로가기 · Android 뒤로가기 버튼은 `screen-pop`, 화면 스와이프와
  브라우저가 이미 애니메이션한 경우(`PopStateEvent.hasUAVisualTransition` — Safari 가장자리 스와이프)는 애니메이션 없음. 전환 클래스는
  끝나면 뗀다(`animation-fill-mode: both` 가 남긴 transform 이 화면 내내 쌓임 맥락 · 고정 위치 기준이 되던 것). 템플릿은 `/mobile`
  아래 첫 구획이 바뀔 때만 다시 그려지므로 같은 구획 안 이동에는 원래 전환이 없다.

  **남긴 것:** 특정 출발점으로 돌아가는 워크플로 버튼(오류 상태의 유일한 탈출구이기도 하다 — 예: 수리 / 분실물의 「청소로
  돌아가기」 → `/mobile/cleaning`), 뒤로가기가 아닌 chevron(캘린더 월 이동, 사진 캐러셀, 날짜 선택기). 어드민 웹은 뒤로가기 버튼을
  유지한다(데스크톱에는 터치 스와이프가 없다).

  **앱(Capacitor) Android 하드웨어 뒤로가기 (2026-10-06):** `NativeShellBridge` 가 받는다. 열린 오버레이가 있으면(`hasOpenOverlay` —
  밑그림 복제본 속 표식은 세지 않는다) window 에 Esc 를 보내 닫고(BottomSheet · 사진 뷰어 · 사이드 메뉴가 이미 Esc 로 닫힌다), 없으면
  `history.back()`, 앱 안 이전 기록이 없으면 위 화면(`parentScreen`, 2026-10-20), 홈이면 앱 최소화. **2026-10-26**: **홈(`/mobile`)에서는** `history.back()` 을
  이전 기록이 앱 안 화면(`isSwipeBackScreen`)일 때만 — WebView 기록에 남은 로그인 · 온보딩 · 외부 페이지로 돌아가던 것을 막고 앱을 내린다.
  홈 밖의 `/mobile` 밖 앱 화면(계정 `/account/id-card` 등)은 예전처럼 기록 뒤로(막으면 재류카드 화면에서 뒤로 = 앱이 내려갔다). Esc 를 안 받는 대화상자에서 막히지 않게 1.2초 안에 다시 누르면 화면 이동. 셸 쪽 표식 —
  사이드 메뉴 `<aside>` 가 열려 있을 때 `data-native-back-overlay`, `ImageLightbox` 루트에 같은 표식.
  **사진 뷰어 접근성 · Esc (2026-10-26)**: `ImageLightbox` 루트는 `role="dialog"` · `aria-modal` · `aria-label`(`common.lightboxDialog`), 이전 · 다음 ·
  점 버튼은 `common.lightboxPrev` · `lightboxNext` · `lightboxGoTo`(「사진 {index} / {total}」, 지금 사진은 `aria-current`) — 전엔 「←」 「→」 「1」 그대로
  읽혔다. Esc 는 **맨 위 오버레이일 때만** 닫는다 — `BottomSheet` 의 열린 시트 쌓임을 `pushOverlay` · `isTopOverlay` 로 내보내 뷰어도 같이 쓴다.
  전엔 시트 안에서 연 뷰어에서 Esc(= Android 뒤로) 한 번에 뷰어와 시트가 함께 닫혔다.

  **Android 예측 뒤로가기 (2026-10-20, 17번 N12).** Android 는 화면 양쪽 가장자리 밀기를 OS 가 먼저 가져간다 — 구글 지침상 앱이
  가로채면 안 되고 가로챌 수 있는 길이도 한쪽 200dp 뿐이라, 가장자리를 우리 터치로 받지 않는다. 대신 OS 가 알려 주는 제스처의
  시작 · 진행(손가락 위치) · 취소 · 확정을 **같은 엔진에 손가락 대신 넣는다** — 가장자리에서 밀어도 지금 화면이 손가락을 따라
  밀리고 아래에 이전 화면이 보이며, 놓으면 같은 마무리(손가락 속도 이어받기 · 둥근 판)로 넘어간다. 오른쪽 가장자리에서 밀면 거울처럼
  판이 왼쪽으로. 화면 가운데에서 미는 것은 그대로 웹 터치.
  - 네이티브: `android/.../PredictiveBackPlugin.java`(MainActivity 가 등록) — `OnBackPressedCallback` 의 `handleOnBackStarted` ·
    `Progressed` · `Cancelled` · `Pressed` 를 웹 이벤트로. 매니페스트 `enableOnBackInvokedCallback="true"`.
  - 웹: `src/lib/swipe-back/native-predictive-back.ts` → `getExternalBackGesture()`(엔진의 begin · move · cancel · commit).
  - **켜고 끄기**: OS 는 제스처가 시작되기 전에 누가 받을지 정한다. 그래서 「뒤로 갈 곳이 있는가」(`wantsBack` — 열린 시트, 앱 안
    이전 화면, 위 화면)를 이동 · 시트 열림/닫힘마다 미리 알린다. 갈 곳이 없으면(홈) 꺼 두어 **OS 기본 — 홈 화면으로 나가는 미리보기**가
    나온다. 그래서 Capacitor App 플러그인의 뒤로 처리는 끈다(`capacitor.config.ts` `App.disableBackButtonHandler` — 늘 가로채서 OS
    미리보기를 막았다).
  - 미리보기 없이 확정되는 뒤로(3버튼 내비게이션 버튼, 열린 시트, 입력 중인 화면, 2분할 칸)는 위 하드웨어 뒤로가기와 같은 순서로 처리.
  - 옛 앱 빌드(플러그인 없음)는 설정도 옛것이라 `backButton` 으로 예전처럼 동작한다.

  **남은 일(앱 출시 계획 17번 N12).** iOS 앱 · Android 앱 · 설치한 PWA 실기기 손맛 확인.

  <details><summary>과거 서술 — 2026-09-11 「직접 구현하지 않는다」 결정과 그 전의 엣지 스와이프 (코드에 없음)</summary>

  2026-09-11: 「뒤로 가기는 OS·브라우저가 제공하는 엣지 스와이프가 담당한다. 네이티브 제스처 위에 자체 구현을 얹으면 두 번 뒤로
  가거나 가로 스크롤과 싸운다 — `mobile-calendar-view.tsx` 주석: 「왼쪽 가장자리에서 시작한 가로 스크롤이 `router.back()` 을
  발동시키곤 했다」.」 2026-10-08 에 사용자 지시로 뒤집었다 — 가장자리 · 가로 스크롤 충돌은 위 우선순위(가장자리 비켜 주기, 가로
  스크롤 먼저, 방향 잠금)로 막는다. 또 iOS 앱(WKWebView)은 `allowsBackForwardNavigationGestures` 가 꺼져 있어 **OS 가장자리
  제스처조차 없었다**.

  2026-06-15 ~ 2026-09-11 문서는 「`MobileShell` 이 `<main>` 에서 `handleSwipeStart` / `handleSwipeMove` / `handleSwipeEnd` /
  `handleSwipeCancel` 로 처리하고, 왼쪽 ~30px 에서 시작한 드래그가 좌측 그라데이션 그림자와 chevron 힌트를 띄우며, ~64px 을 넘겨
  놓으면 `router.back()`, 오른쪽 엣지는 `router.forward()`. 2026-06-22 에 `goBack()` 이 `window.history.length <= 1` 이면
  `router.push("/mobile")` 로 대신한다」고 적고 있었으나, 2026-09-11 전수 확인 결과 그 코드는 없었다. 아래 「Edge-back zero-render
  hint」 · 「PTR / edge-swipe mutual exclusion」 · 「navigatingRef」 · 「Springback animation fix」 · 「nav-direction TTL」 항목도 같은
  사라진 구현의 기록이다(이력으로 남긴다).

  </details>

  **Touch-gesture render throttle (2026-06-22):** the visual state updates from `touchmove` — the
  pull-to-refresh pull distance — are **coalesced to one `setState` per animation frame** (rAF),
  while the underlying ref (`pullDistanceRef`) still updates synchronously on every sample.
  (원문은 엣지 백의 `edgeDx` / `edgeRawDxRef` 도 함께 적었으나, 그 구현은 코드에 없다 — 위 참고.) This stops a full subtree re-render firing at the device's
  ~120Hz touch rate, keeping scroll / pull / edge-drag smooth on high-refresh-rate devices; thresholds
  and spring-back behavior are unchanged.
  **PTR start-at-top gate (2026-06-22):** pull-to-refresh only arms when the gesture **started at the
  top** of the scroll area (`scrollTop ≤ 0` on `touchstart`, tracked by `ptrEligibleRef`). A gesture
  that reaches the top via momentum decay or rubber-band rebound — or any touch that began while
  `scrollTop > 0` — does **not** activate PTR; the touch anchor is re-captured on those frames so a
  later coast back to 0 can't compute a huge stale `deltaY` and snap the content down. PTR becomes
  eligible again only after the user lifts and re-touches at the top. Clean top-of-page pulls behave
  exactly as before.
  **Edge-back zero-render hint (2026-06-22):** the left-edge back gradient + chevron intensity is no
  longer React state — `handleSwipeMove` writes a `--edge-progress` (0..1) CSS custom property straight
  to the hint DOM node (`edgeHintRef`), and the inline styles derive opacity + chevron translate from it
  via `calc()`. The drag therefore re-renders **nothing** mid-gesture (only the start/end `edgeDragging`
  flip, which toggles the spring transition, renders). Opacity ramp, ~64px commit threshold, spring-back,
  and right-edge forward fling are visually identical to before.
  **PTR / edge-swipe mutual exclusion (2026-06-23):** the two gesture systems now gate each other.
  If PTR (`isPullingRef.current`) is active when `handleSwipeStart` fires, `edgeCandidateRef` stays
  false — the edge-back gesture is not armed. Conversely, if `edgeLockedRef.current` is true,
  `handleTouchMove` (PTR) returns early — the horizontal edge drag owns the gesture. `handleSwipeMove`
  also bails when `isPullingRef.current` is true. This prevents a diagonal top-left touch from
  simultaneously activating both subsystems.
  **navigatingRef — post-goBack() stale event guard (2026-06-23):** `goBack()` sets
  `navigatingRef.current = true`; the next `handleSwipeStart` resets it to false. Any `handleSwipeMove`
  arriving after `goBack()` fires (but before the new page mounts) is dropped, preventing a stale
  `edgeLockedRef` state from processing phantom events after a fast fling.
  **Springback animation fix (2026-06-23):** `endEdgeDrag(false)` defers `writeEdgeProgress(0)`
  by one `requestAnimationFrame` when not committing, so React can paint the CSS transition change
  (`transition:none → opacity 380ms ease`) before the hint intensity is zeroed — the gradient fades
  out smoothly instead of snapping away.
  **nav-direction TTL 1200ms→400ms (2026-06-23):** the "back" flag in `nav-direction.ts` now expires
  after 400ms (was 1200ms). The mobile template mounts within ~100ms; the longer window allowed a
  stale "back" to mis-animate the next forward navigation as a pop when `goBack()` routed outside
  `/mobile/` (e.g. to `/account`).
  **Notifications page wrapped (2026-06-23):** `/mobile/notifications` now uses `MobileShell` so
  the left-edge swipe-back gesture is available on the notifications screen.
  **Option B — full-screen pull-to-refresh (2026-06-24):** The PTR indicator is now a `position:fixed`
  panel at the very top of the viewport (`z-[58]`, `bg-background`, height = `safe-area-inset-top +
  52px`). The outer shell wrapper div (header + content + bottom nav combined) carries a
  `translate: 0 ${contentOffset}px` so the entire chrome slides down together as the user pulls,
  gradually revealing the fixed indicator behind. The inner scroll div no longer holds a `translateY`
  or any inline PTR indicator/gradient curtain. Haptic feedback fires once at the pull threshold
  crossing and once when the refresh starts — both `haptic("light")` (2026-10-26: was a raw
  `navigator.vibrate(10)` + `medium`, which skipped the native haptics bridge and broke the shared haptics rule). On release, the outer shell returns without overshooting the bottom edge using
  `cubic-bezier(0.22,1,0.36,1)` while the indicator fades/scales out.
  **로고 막대 표시(2026-10-15, 시안 Motion-C-Pull-Phone — 모든 `/mobile/*` 공용):** 위 패널의 글자(「놓아서 새로고침」 ·
  「새로고침 중…」)를 로고 세 막대로 바꿨다. 당긴 거리 ÷ 72px 에 따라 위(연보라) → 가운데(보라) → 아래(진보라) 순서로
  하나씩 나타나고(흐림 + 가로로 펴짐), 72px 을 넘어 다 모이면 묶음이 살짝 커졌다 돌아오며(「딸깍」) 진동 10ms. 놓으면
  새로고침이 끝날 때까지 공용 로더(`FoldyLoader`)와 같은 엇갈린 숨 쉬기, 끝나면 흐려지며 사라진다. 막대 묶음은 로더의
  0.8배 크기로 벌어진 틈의 가운데에 놓인다. 글자는 화면 읽기 프로그램용(`sr-only`, aria-live)으로만 남김. 스타일
  `src/components/shell/pull-refresh.css`, 줄인 움직임이면 딸깍 · 숨 쉬기 없음.
  **iframe 안 마우스 당기기(2026-10-15 — PC 「모바일 보기」 미리보기용):** iframe 안(`window.self !== window.top`, 태블릿 칸 `data-pane` 제외)에서는
  마우스로 끌어내려도 당겨서 새로고침이 된다. PC 「모바일 보기」 미리보기는 **2026-12-11(N2.5)에 뺐다** — 이제 이 갈래를 타는 화면은 없다.
  코드(`mobile-shell.tsx` `inPreviewRef`)는 남아 있지만 iframe 이 아닌 진짜 폰 · 태블릿(터치) · 태블릿 칸에는 영향이 없다.
- **`hideBottomNav` (2026-06-15):** `MobileShell` accepts an opt-in `hideBottomNav` prop (default
  `false`) that hides the bottom tab bar for focused **registration / create-edit** flows, so the
  screen reads as a dedicated form (and a sticky submit bar can't overlap the tab bar). Applied to the
  Requests-feature create pages — maintenance (`/mobile/maintenance/new`), lost & found
  (`/mobile/lost-found/new`), order request (`/mobile/orders/new`, also `/mobile/requests/orders/new`)
  — and linen-return create/edit. When set, the content's bottom padding shrinks since there is no tab
  bar to clear; every feature is still reachable from the side menu. Use sparingly — the default
  tabbed shell remains the norm.
  **Create-page adaptation (2026-12-01, canvas https://claude.ai/artifact/6Zu1WapgxDVznJPz22sASm):** these
  three pages use `.ofw-page.is-split` + `.ofw.is-split` (two column wrappers `.ofw-col-l` / `.ofw-col-r`).
  Phone stacks them in one column; fold (≥ 600px) is a single 600px column; tablet is a two-column grid
  (`1.15fr | 1fr`, gap 56, max 980px, left aligned, sticky right column). The complaint create page
  shares the kit but does not opt in.

Bottom-bar labels (left 2 / center FAB / right 2):

```txt
ko:  홈    캘린더    [ ✎ 편집 ]    요청    공지
ja:  ホーム カレンダー [ ✎ 編集 ]   リクエスト お知らせ
en:  Home  Calendar  [ ✎ Edit ]    Requests  Announcements
```

Cleaning (청소 / 清掃 / Cleaning) is reached from the side menu, not the bottom bar.
## Tab Responsibilities

## Home

Purpose:

- Show today's most important operational information and quick actions.

### Design (Haru Ops home redesign, 2026-06-17)

The home screen was fully re-skinned to the "Haru Ops · 홈 (빠른 출근)" / v2 design.
All previous functionality is preserved; only the layout/visual style changed.

- Scoped styles live in `src/components/mobile/home-screen.css` (every selector is
  prefixed with `.hm` so it never leaks into other screens). The page markup is in
  `src/app/mobile/page.tsx` and still does all server-side data fetching.
- **홈 다듬기 (2026-11-13, 시안 승인):** 큰 제목은 인사말 대신 **도쿄 오늘 날짜**(ko 「11월 13일 금요일」 · ja 「11月13日(金)」 · en 「Friday, November 13」,
  `src/lib/home-date-title.ts`, 작은 날짜 줄 없음 · 인사말 `GreetingLine` 은 홈에서 안 씀). 큰 제목 · 「아직 출근 전이에요」 · 체크인/아웃 숫자는 굵기 600.
  「GPS+QR」 표시 제거. 체크인/아웃 구역 제목 「체크인 · 체크아웃」(위 큰 제목이 이미 오늘 날짜라 「오늘」 뺌 — ja 「チェックイン・アウト」 · en 「Check-ins · check-outs」), 칸 이름은 「체크인」 「체크아웃」 — 폴드 · 태블릿도 이름 아래 숫자.
  진행 중 작업 빈 상태는 왼쪽 정렬 한 줄 「진행 중인 청소 없음」. 빠른 실행은 홈 전용 짧은 라벨(`mobile.homeQuickLabels`, 한 줄 고정 · 폴드 12px)이고 비품 주문 아이콘은
  `Package`. 오늘 기록은 두 줄(위 무슨 일 `mobile.homeActivityWhat` · 아래 어디 13px 말줄임) + 종류 아이콘 18px 회색(`src/lib/home-activity.ts`), 행 60px.
  비품 주문 장소의 꼬리 「-」(방 없음)는 `joinBuildingRoom` 으로 건물만. 공지 알약의 홀로 남는 「·」 제거(폰 줄만 「공지 · 중요」). 태블릿(≥ 1000)은 **2칸** —
  왼쪽 5fr(근태 → 체크인/체크아웃 → 빠른 실행 → 진행 중 작업) · 오른쪽 6fr 오늘 기록, 폴드는 위 2칸 + 아래 오늘 기록 전체 폭 그대로. 테스트 `src/lib/__tests__/home-mobile.test.ts`.
- The warm ivory chrome contract is unchanged: cards/sheets stay cream/white, the
  brand accent stays deep ink navy. (→ 화이트 리디자인 뒤 지금은 바탕 · 카드 모두 흰색(`--background` · `--surface` `#ffffff`), 주색은 보라 `--primary` `#7a52e6` — `src/app/globals.css:233,244,252`.)

3D hero image:

- The design's top **3D hero image** (a wireframe orb/sphere) is **intentionally not
  used** on the live home for now. The asset is preserved at
  `src/assets/home-hero-3d.svg` (do not delete) so the 3D hero can be re-enabled later.
- The previous Lottie top hero (`HomeHeroAnimation` + `src/assets/home-hero-top-v2.json`)
  is no longer rendered on the home. The component, its Lottie assets and the `lottie-react` ·
  `@lottiefiles/dotlottie-react` packages were removed on 2026-11-25 (zero imports); recover from git history if needed.

Home includes (top → bottom):

1. **Greeting** — Tokyo-dated line + "{name} 님, 안녕하세요" + avatar initial.
2. **Last updated** — auto-refreshing JST `HH:MM` clock.
3. **Quick clock-in hero** — static "출근 전 / 대기" card with a 출근 button and
   `GPS+QR` / `Wi-Fi 준비중` method chips. The card now reflects the **real attendance state**
   (idle vs working vs on-break) from the current open session and still opens `/mobile/attendance`.
   (The shortcut reflects the real attendance state and opens the implemented QR/GPS attendance flow.)
4. **Important announcement** — only the latest important announcement, links to its detail.
5. **오늘 현황** — today check-in / check-out counts. **Each count card is tappable**:
   it opens a bottom sheet listing that day's reservations (guest name · localized
   building·room · channel/source), drag-to-dismiss like the app's other sheets.
   Data: `getHomeCheckInOutReservations` (`src/lib/home.ts`) — today's reservations
   (Tokyo operating day, cancelled/no-show excluded); the sheet UI is
   `src/components/mobile/home-checkinout.tsx`. Empty state per direction.
   **Room-label mapping (2026-06-18):** the building·room label is resolved through the
   **same canonical + display path as the reservation calendar** (room catalog +
   `resolveReservationCanonicalRoomLabel` + `getDisplayRoomLabel`), so 2-account rooms
   (e.g. `501`/`501_2`, `803#`/`K803`) collapse to one display label and unmapped/inactive
   rooms drop (authoritative). The count = the resolved list length, so it tracks the
   calendar's active-room axis. See `docs/product/15-reservation-calendar.md` → 2026-06-18.
   **건물별 묶음 (2026-10-22):** 시트 목록은 건물 머리줄(건물 이름 · 건수) 아래에 그 건물의 줄이
   이어진다 — 줄은 객실 번호 · 손님 · 채널. 건물 순서는 판매 캘린더와 같은 운영 순서
   (`CALENDAR_BUILDING_ORDER`), 건물 안은 객실 번호순. 묶는 규칙은 어드민 대시보드 홈과 공용
   (`groupByBuilding`, `src/lib/home-reservation-groups.ts`). 머리줄은 글자만 — 구분선 · 왼쪽 막대 없음.
   **방 목록을 못 읽으면 (2026-12-28, 커밋 전):** 목록 대신 오류 + 「다시 시도」. 저장된 옛 방 이름으로 그리면 손님이 다른 방에 붙는다. 방을 등록하지 않은 회사는 전처럼 저장된 이름으로 보인다. 출근 카드의 읽기 실패는 24번.
6. **진행 중 작업** — active cleaning task card (room/label + live elapsed timer), or a plain
   "진행 중인 작업 없음" empty card. (The empty-state "청소 시작하기" CTA was removed 2026-06-17 —
   the cleaning shortcut already lives in 빠른 실행, so the CTA was redundant.)
7. **빠른 실행** — quick-action grid. Four existing actions only: 청소, 정비, 분실물, 주문.
   (Clock-in is intentionally **not** duplicated here — it already lives in the hero above.)
8. **오늘 기록** — today's activity records, rendered as a log-style card. The empty state is a
   plain "오늘 기록이 없습니다" message (the cleaning-specific "첫 청소 시작하기" CTA was removed
   2026-06-17 — this feed is meant to log ANY user action, not just cleaning).
   **Currently recorded** (`getHomeTodayActivity`): cleaning completion (`cleaning_sessions`),
   maintenance report (`maintenance_reports`), lost-item report (`lost_items`), **비품 주문 / order
   request (`order_requests`)** and **린넨 반품 / linen return (`linen_return_records`)** — the last two
   added 2026-06-17.
   **Still not recorded** (by product choice for now): 제안함 (staff suggestions), 할일 (tasks),
   cleaning *start* (only completion logs today), attendance.

Quick actions (unchanged set):

- Start cleaning (`/mobile/cleaning`)
- Register maintenance issue (`/mobile/maintenance/new`)
- Register lost item (`/mobile/lost-found/new`)
- Create order request (`/mobile/orders/new`)

Today's activity records:

- Automatically created from user actions.
- Cleaning start records are added automatically.
- Cleaning completion records are added automatically.
- Other user-created records, such as maintenance/lost item/order request, can also appear if useful.
- This is not a separate manual todo list in the MVP.

Access to My Profile and the User Directory remains via the side menu (unchanged).

## Calendar

Purpose:

- Show reservation and availability information from Beds24.

Includes:

- Building picker entry screen before a property-specific calendar is opened
- Monthly reservation calendar
- Today check-in
- Today check-out
- Staying today
- Empty today
- Earliest empty availability list

Current entry behavior:

- Opening the Calendar tab without a `property` query shows a cute building picker grid first.
- Selecting a building navigates to `/mobile/calendar?month=YYYY-MM&property=<building>`.
- Okubo properties use a detached-house icon; all other properties use a hotel/building icon.
- The old horizontal building chip row is removed from the calendar screen. A compact selected-building card with `Change building` returns to the picker.

## Cleaning

Purpose:

- Manage cleaning execution.

Includes:

- Select room/property from today's check-out list
- Search room/property as secondary method
- Start cleaning
- Complete cleaning
- Active timer
- Cleaning history
- Report lost item from cleaning
- Report maintenance issue from cleaning

## Requests

Purpose:

- Central place for operational reports and requests.

Includes:

- Maintenance requests
- Lost and found
- Order/supply requests

List visibility:

- All users can create and view maintenance requests.
- All users can create and view lost item records.
- All users can create and view order requests.
- Users should also have a "My requests" view for records they created.
- The Requests mobile list exposes a dedicated **"내 요청" (mine) toggle switch** in the filter row (`role="switch"`, `scope` query `mine`/`all`). This replaces the old scope option inside the filter sheet.
  - `All` (default): all visible records in the organization scope
  - `My requests` (toggle on): records created by the current user only
- The mine toggle applies consistently across maintenance, lost and found, and order request list views.
- 「전체」 목록 행의 React 키는 `${kind}:${id}` — 종류가 다른 행끼리 id 가 겹쳐도 충돌하지 않는다.
- **Toggle label (2026-11-16)**: all three tabs (분실물 · 수리요청 · 비품주문) now show the same
  **"내 요청"** (`filterScopeMineRequest`, ko "내 요청" / ja "自分の依頼" / en "My requests"); the old
  lost-found-only "내 등록" (`filterScopeMine`) key is removed. Same `scope` behavior.

List layout (`src/components/requests/requests-filter-view.tsx`):

- **Filter row**: `[필터 버튼] · [내 요청 토글] · (비품주문 탭) [배송 캘린더 아이콘] · [총 N건 카운트(ml-auto)]`.
- **완료-목록 진입 행 (분실물 탭 전용, 2026-07-16)**: 필터 행 바로 아래 **별도 줄**에 `[반환완료 pill][폐기 내역 pill]`
  두 개를 나란히 둔다. 두 pill을 필터 행에 함께 넣으면 좁은 화면에서 오른쪽이 잘려서 별도 줄로 분리했다
  (`space-y-3` 형제 행, 가로 넘침 시 스크롤).
- **반환완료 진입 pill (2026-07-15)**: 분실물 탭에서만, "내 요청" 토글 옆에 네이비 아웃라인 pill
  (Undo2 아이콘 + `dictionary.lostFound.returned.entry`)이 뜬다. 탭 → **반환완료 전용 목록**
  `/mobile/requests/lost-found/returned` (`ReturnedLostFoundList`). 반환완료(`returned`) 항목만
  통계·검색·기간/건물 필터와 함께 월별 그룹으로 본다. 자세한 내용은 `docs/product/09-lost-found-workflow.md`
  → "반환완료 전용 목록".
- **폐기 내역 진입 pill (2026-07-16)**: 분실물 탭에서만, 반환완료 pill **바로 옆**에 슬레이트 아웃라인 pill
  (Trash2 아이콘 + `dictionary.lostFound.disposed.entry`)이 뜬다. 탭 → **폐기 내역 전용 목록**
  `/mobile/requests/lost-found/disposed` (`DisposedLostFoundList`). 폐기(`disposed`) 항목만 통계·검색·
  기간/건물 필터와 함께 월별 그룹으로 본다. 반환완료 목록의 1:1 미러(톤만 슬레이트), 읽기 전용,
  처리 라인은 자동/수동 구분, 90일 삭제시계는 미표시. 자세한 내용은
  `docs/product/09-lost-found-workflow.md` → "폐기 내역 전용 목록".
- **Delivery calendar icon (2026-06-15)**: a high-quality calendar icon button sits next to the scope
  toggle **on the 비품주문 (order) tab only — it does NOT appear on the 수리요청 or 분실물 tabs**
  (only order requests carry a delivery date). Tapping it opens a **popup (centered modal) with a large
  month calendar** (`OrderDeliveryCalendar`) of order deliveries, derived from
  `order_requests.delivery_date` (auto-shown when an admin sets it, auto-updated on edit; respects the
  전체/내 요청 scope). Day tap → that day's deliveries, each linking to the order detail. Full spec:
  Order Request Workflow doc → "Delivery Calendar (Implemented — 2026-06-15)".
- **Open count ("총 N건")**: counts only records in **active/open status** for the current tab + mine scope (lost-found active, maintenance `open`/`in_progress`, order `requested`/`approved`/`ordered`). Completed/closed records are excluded, so the number drops as work is closed. Completed records still appear as rows (under the 「끝남」 group since 2026-11-27).
- **Status groups (2026-11-27, 「전체」 · 수리 탭)**: visible records are split into **진행 중 / 끝남** (ja 未完了 / 終了 · en Active / Done) — 끝남 = the row's status tone is `done` (one decision: `lostRowTone` · `maintenanceRowTone` · `orderRowTone` in `src/lib/request-status-groups.ts`, then `splitRequestRowsByStatus`). Order inside each group stays newest first; empty groups are not rendered. Labels: `dictionary.mobile.requestGroupOpen/requestGroupDone`. 분실물 · 비품 주문 탭 keep their own groups. (The old Today / Yesterday / Earlier date groups and `groupToday/groupYesterday/groupEarlier` were removed.)

Status change permission:

- Part-time Staff cannot change request statuses.
- Staff and above can change request statuses according to module rules.
- Order request approval/rejection/ordered status is limited to office-level roles.

Edit/delete permission:

- Users can edit/delete records they created.
- Part-time Staff can only edit/delete their own records.
- Delete is a hard delete in MVP.
- Show confirmation popup before deleting.

Requests can be created from:

- Requests tab directly
- Home quick actions
- Active cleaning timer shortcuts

If a lost item or maintenance request is created from an active cleaning timer, it should still appear in the Requests tab lists.

## Announcements

Purpose:

- Read company notices and participate in comments.

Includes:

- Announcement list
- Important announcements
- Pinned announcements
- Comments
- Read tracking

## Global Mobile Shell (current contract)

All mobile screens share one shell rendered by `MobileShell`:

```txt
[three-line hamburger]  Foldy wordmark  [Notifications] [Profile]
```

Implementation: `src/components/shell/mobile-shell.tsx`.

Current rules:

- **Base surface**: the mobile shell, sidebar, bottom bar, and page background use a **white** `bg-background` base (`#ffffff`, 화이트 리디자인 2026-10-09); cards/sheets are also white (`bg-surface` `#ffffff`) and lift off the canvas by shadow, not by tint. The brand accent (`--primary`) is **violet `#7a52e6`** (teal/green retired; 이전 ivory · ink navy/indigo 는 화이트 리디자인으로 대체). The shell itself is not a full-screen glass surface.
- **Left**: a hamburger menu button (3-line SVG with a shorter middle line) opens the mobile side menu. `aria-label` uses `dictionary.common.menu`.
- **Layout**: the header is a 3-part `justify-between` row — left menu button / centered wordmark / right notification-and-profile group.
- **Center**: the `Foldy` wordmark (20px, `text-foreground`, `white-space: nowrap`) uses the shared `.wordmark` class (serif italic — Noto Serif, defined in `src/app/globals.css` and loaded in `src/app/layout.tsx`).
- **화이트 리디자인(2026-10-09)**: 워드마크는 세리프 이탤릭 대신 **Geist 700**(`.wordmark`), 세 줄 메뉴 바로 오른쪽에 **왼쪽 정렬**(가운데 정렬 아님),
  메뉴 버튼은 동그란 회색 바탕 없이 줄만, 오른쪽 프로필은 사람 아이콘 대신 **옅은 보라 동그라미 이니셜**. 레일(폴드)은 옅은 면(`#F7F7F9`) · 테두리 없음 ·
  선택 = 흰 칸 · 편집 버튼 = 흰 네모(테두리 1px), 사이드바(태블릿)는 테두리 없음 · 로고 마크 + 워드마크 · 선택 = 옅은 보라 면.
- **HIG 다듬기 2차(2026-10-19) — 큰 제목 · 작은 제목 · 채운 아이콘**: 폰 위 줄의 「Foldy」 글자를 뺐다(HIG 「Don't title windows with your app name」).
  화면의 큰 제목(`[data-large-title]` 또는 첫 `h1`)이 위 줄 아래로 스크롤돼 사라지면 위 줄 가운데에 그 제목(`data-compact-title` 이 있으면 그 값 — 홈은
  「홈」)이 17px 반굵게 떠오르고, 맨 위로 돌아오면 숨는다(`IntersectionObserver`, `.shell-title`). 큰 제목이 없는 화면은 위 줄 가운데가 비어 있다.
  목록 첫 화면 제목은 모두 **34/41 · 700**(iOS Large Title — 투두 · 알림 · 청소 · 요청 · 공지 · 게시판 · 직원 · 제안 · 버그 · 게스트 피드백 · 연차 · 근태 홈 ·
  가동률 · 매출 · 룸 링크 · 자동화 · 홈 인사말; 2026-11-13 근태 홈은 600 — `24-attendance-workflow.md` 「모바일 근태 다듬기」). 상세 · 작성 화면 제목은 그대로(20~24px).
  하단 탭 · 레일 · 사이드바는 같은 아이콘 모음(`src/components/shell/nav-glyphs.tsx`)을 쓰고, **고른 항목은 채운 아이콘**(`[data-fill]` 채움 ·
  `[data-knock]` 바탕색으로 비움 · `[data-on]` 고른 때만 — `globals.css`). 사이드바 줄은 44px · 15px.
- **Top chrome surface**: the header bar is flat/borderless — no capsule outline, ring, glass blur, or shadow. Menu, notification, profile controls and the centered wordmark sit over the shared white chrome (`--background`).
- **Buttons**: the menu button is a 38px muted circle; notification and profile controls use the same 38px touch target and muted icon color. The menu icon is a 3-line SVG with a shorter middle line; the profile icon is a person SVG.
- **Right**: the notification bell links to `/mobile/notifications` and can show the unread badge; the profile button links to `/account?mode=mobile`. Accessible labels use the shared dictionary.
- **알림 화면 N4(2026-12-14, 커밋 전)**: `/mobile/notifications` 머리에 탭 「전체 N · 긴급 N · 따라가는 것」 · 「모두 읽음」 글자 버튼 · 「이게 뭐예요?」 · 톱니(→ `/mobile/settings/notifications`). 급한 알림 줄을 누르면 긴급 시트 — 폰 · 폴드는 공용 `BottomSheet`(X 없음), 태블릿은 가운데 카드. 푸시 켜기 안내는 폰에서 시트(처음 한 번). 사람 · 수리 요청 상세 오른쪽 위에 따라가기 버튼. 규칙: `14-notification-design.md` 「N4 알림 보이기」.
- **설정 › 알림 B1(2026-12-15, 커밋 전)**: 맨 위 상태 카드 · 잠깐 끄기(공용 `BottomSheet`, X 없음) · 「자세히」 접기 → 하위 화면 `?sub=sound|preview|devices|company`.
  폰 · 폴드 = 다음 화면(`pushState`, 스와이프 뒤로 · 뒤로 버튼 없음), **태블릿(≥1000 · 높이 ≥600)만 왼쪽 목록 | 오른쪽 칸**(`replaceState`, 칸 비면 안내 글). 회사 알림 줄은 맨 끝(회사 알림을 바꿀 수 있는 사람 모두 — 서버 권한과 같음, 매니저 포함 · 2026-12-15 재확정). 24b §8.
- **설정 › 알림 N4(2026-12-14, 커밋 전)**: 왼쪽 메뉴 「알림 설정」(`navigation.ts` 항목 `notification-settings`, 회사 구성원 누구나) → `/mobile/settings/notifications`(문 `gate.ts` 가 메뉴와 같은 `canSeeMobileNavItem`). 위 「내 알림」(받는 방식 3개 큰 선택 · 알림마다 · 조용한 시간 · 따라가는 것 · 이 기기 — 푸시를 못 켜는 기기면 이 기기 줄을 숨김), 아래 「회사 알림」(`automation.manage` 만 — 묶음 줄을 누르면 공용 `BottomSheet`(X 없음)에서 편집, 「완료」에 저장 · 끌어내려 닫으면 버림). 폰 · 폴드 한 칸, 태블릿 두 칸(내 알림 | 회사 알림). 토스트 · 성공 햅틱은 서버 확인 뒤만. 밀어서 뒤로 = 앱 안 기록, 없으면 `/mobile`(`MOBILE_SCREENS` 등록). 기준: `docs/planning/24-notification-batch-plan.md` 기록 N4 A 갈래.
- **Scroll behavior**: the top chrome hides when users scroll down and returns when users scroll up — and it now **fully slides away**, mirroring the bottom tab bar. **Overlay model (2026-06-22):** the top bar is an **absolutely positioned overlay** (`absolute inset-x-0 top-[env(safe-area-inset-top)] z-30 h-16`) that slides up off-screen (`-translate-y-[calc(100%+env(safe-area-inset-top))]`) on scroll-down and back on scroll-up, exactly like the bottom bar's slide. Previously the bar was an **in-flow `h-16` block** whose inner content merely faded while the 64px slot stayed occupied, leaving a blank band at the top while scrolling (the reported bug). With the overlay model the content reclaims that space. The scroll container carries a **constant** `pt-[84px]` (64px header + ~20px breathing room) so content clears the overlay at rest and simply scrolls under where the header was — the padding never toggles, so there is no reflow/snap jump (an earlier `pt-5`/`pt-0` toggle shifted content 20px while `scrollTop` stayed put and was removed 2026-06-22). The pull-to-refresh indicator and gradient curtain are offset to `top-16` so they sit below the overlay header. Hide/show is **debounced via accumulated-delta thresholds** (`updateVisibility`): the header only hides after ≥**64px** of intentional downward scroll and only returns after ≥**36px** of upward scroll (raised from 28/12 on 2026-06-22 to stop touch-jitter flicker), with per-tick deltas of ≤4px filtered on **both** directions so iOS momentum micro-oscillation never feeds the accumulators. Scrolling to the very top (`scrollTop ≤ 8px`) always snaps the header visible.

- **전체폭(full-bleed) 화면이 셸 패딩을 취소할 때의 규칙 (2026-08-07).** 일부 상세/목록 화면은
  `-mx-5 -mb-* -mt-[84px] h-[100dvh]` 로 셸의 패딩을 상쇄해 화면 전체를 직접 그린다. 이때 **취소한
  만큼 스스로 되돌려 놓아야 한다.**
  - `pt-[84px]` 은 장식이 아니라 **떠 있는 상단 바(absolute, h-16)를 피하는 자리**다. `-mt-[84px]`
    로 취소하고 끝내면 첫 84px 이 상단 바 뒤로 들어간다. 게시판 상세가 그래서 **작성자 행과 「⋯」
    메뉴가 통째로 가려져** 글 수정·삭제에 닿을 수 없었다(2026-08-07 수정). 취소 뒤에는 반드시
    `<div className="h-[84px] shrink-0" />` 같은 스페이서로 같은 높이를 다시 확보한다.
  - 하단은 **바텀탭 유무에 따라 값이 다르다.** 셸은 `hideBottomNav` 면 `pb-8`(32px), 아니면
    `pb-[124px]` 을 쓴다. 화면이 `-mb-8` 로 고정해 두면 바텀탭을 띄우는 화면에서 92px 이 남아
    콘텐츠 아래로 빈 공간이 스크롤된다(버그 신고 목록·상세가 그랬다). **자기 화면의
    `hideBottomNav` 설정과 짝을 맞춘다.**
  - 이 화면들(버그 신고 목록 / 버그 신고 상세)은 자체 스크롤 영역을 가지므로
    **상단 바 자동 숨김이 동작하지 않는다** — 셸의 스크롤 컨테이너가 움직이지 않기 때문이다.
    즉 84px 은 상시 필요하다.
  - **게시판 상세는 2026-10-15 화이트 리디자인에서 이 방식을 그만뒀다.** 셸 스크롤 안에서 그리고, 댓글 입력은
    `position: sticky; bottom: 0`(`.bdw-cmp`)로 화면 바닥에 붙인다. 셸의 `hideBottomNav` 아래 여백(`pb-8`)만
    `.bdw-dwrap { margin-bottom: -32px }` 로 지운다. 폴드(`fold:px-7 fold:pt-6`) · 태블릿 칸에서도 음수 여백이 어긋나지 않고,
    상단 바 자동 숨김도 다시 동작한다. 글이 짧으면 입력칸이 댓글 바로 아래에 온다(시안과 같음).
- **Layout height**: the outer shell frame uses the live viewport height (`h-dvh`), while the centered max-width wrapper and inner safe-area column inherit that height with `h-full`. Earlier attempts that bound multiple nested containers to viewport units (`h-svh` everywhere, then mixed viewport units) caused real iPhone Safari / standalone gaps under the bottom bar and floating sidebar floors. New shell-height work should keep **one viewport-bound outer frame** and let nested shell boxes inherit from it.
- **Native standalone touch contract (2026-06-22)**: global rules in `src/app/globals.css` keep the installed PWA feeling native — `-webkit-tap-highlight-color: transparent` (no grey tap-flash), `-webkit-touch-callout: none` + `user-select: none` on UI chrome (buttons / links / labels / `.tabbar` / `.wordmark`; body text and inputs stay selectable), `html, body { overscroll-behavior: none }` (no document rubber-band), and `@media (pointer: coarse) { input/textarea/select { font-size: 16px } }` so iOS never zoom-snaps on focus (oversized fields opt out with `data-keep-font-size`). When adding chrome, don't reintroduce tap-highlight or callouts; new inputs need ≥16px on touch. Tappable controls also get `touch-action: manipulation` (instant taps, no double-tap zoom) and `html` gets `text-size-adjust: 100%` (no iOS landscape text inflation).
- **Native `<input type="date">` iOS fix (2026-07-17)**: on iOS Safari the native date field ignores the container box — it applies its own `-webkit-appearance` chrome and renders the value through `::-webkit-date-and-time-value` with an intrinsic width, centering, and margin, so the field stretched wide and the text sat off-baseline (reported on the account/profile 생년월일 field, `src/app/account/page.tsx`; onboarding shares the same input). Desktop was unaffected, so it only reproduced on real devices. Global rule in `src/app/globals.css` now resets `input[type="date"]` with `-webkit-appearance: none; appearance: none` (keeping `min-width: 0; max-width: 100%`) and forces `::-webkit-date-and-time-value { text-align: left; margin-inline: 0; margin-block: auto }` + `::-webkit-datetime-edit { padding: 0 }` so the field follows our `h-11 px-3` box and left-aligns the value. **Vertical-centering follow-up (2026-07-17):** the first cut used `margin: 0`, which also killed the UA's block-axis `auto` margin — that margin is what centers the value inside iOS's flex shadow container, so the digits sat high in the h-11 box (reported on 생년월일). Only the inline axis may be zeroed; `margin-block` must stay `auto`. This is the shared standard for any native date input — do not re-style date fields per-page. (2026-12-01: 이 생년월일 칸들은 이제 네이티브 입력이 아니라 공용 날짜 시트 단추다 — 아래 「Shared date-picker bottom sheet」 의 연도 바로 고르기. 전역 규칙은 남은 네이티브 입력용으로 그대로 둔다.)
- **Keyboard native correctness (2026-06-22)**: mobile inputs set the right keyboard hints — `enterKeyHint` on single-line fields (login `next`/`go`, search `search`, comment composers `send`, invite `done`), search bars use `type="search"`, onboarding name/phone carry `autoComplete="name"`/`"tel"`, invite-code fields disable `autoCorrect`/`spellCheck`/`autoComplete`. New inputs should pick the correct `type`/`inputMode`/`enterKeyHint`/`autoComplete` rather than a bare `type="text"`.
- **Route transitions — 화면 전환 (2026-06-22 → 2026-10-21 네이티브 점검으로 다시 짬)**: 전환은 이제 `MobileShell` 이 **본문 칸
  (`[data-shell-column]`)에만** 건다(예전 `src/app/mobile/template.tsx` 는 셸 통째로 — 탭바 · 위 줄까지 — 밀었고, 섹션이 바뀔 때만 돌아
  목록 → 상세에는 전환이 없었다. 지웠다). 셸은 화면마다 다시 그려지지만 탭바 · 위 줄은 같은 자리 같은 모양이라, 본문만 움직이면 네이티브
  탭바처럼 고정돼 보인다. 방향은 `src/lib/nav-direction.ts` `consumeScreenEntrance(path, placeholder)`(셸이 처음 그려질 때 한 번):
  - **앞으로**(링크 · 버튼) `.screen-push` — 오른쪽 14% 에서 반투명으로 밀려 들어옴(360ms). **뒤로**(브라우저 · Android 뒤로) `.screen-pop`.
  - **탭 전환**(아래 탭바 · 사이드 메뉴 · 레일의 링크 — 셸 틀이 `onClickCapture` 로 `"tab"`) `.screen-tab` — 밀지 않고 160ms 짧게 나타남.
  - **스와이프 뒤로가기** · Safari 가 이미 그린 뒤로 = 움직임 없음. **같은 경로 다시 그림** = 없음.
  - **로딩 자리 셸**(아래)이 먼저 민 경로의 진짜 화면은 `.screen-reveal`(200ms 나타남)만 — 방향은 이어받는다.
  - **그리다 버려진 셸 (2026-10-22 고침)**: React 가 그리던 화면을 버리고 다시 그리면(로딩 중 재시도) 셸의 `useState` 초기값이 한 번 더
    불린다. 판정은 화면에 붙을 때까지 같은 답을 돌려주고(`consumeScreenEntrance`), 셸이 붙으면 마운트 effect 가 `commitScreenEntrance` 로
    비운다. 전엔 버려진 쪽이 「reveal」을 써 버려 진짜 화면은 「same」(효과 없음) — 태블릿에서 요청 탭으로 갈 때 실측. 폴드(700) · 태블릿
    (1200) 레일 · 사이드바 전환 측정: 레일 · 사이드바 제자리, 본문만 나타남(탭) → 로더 → 나타남(reveal), 매번.
  - 끝나면 클래스를 뗀다(`animation-fill-mode: both` 의 transform 이 `position: fixed` 자손의 기준 상자가 되지 않게). 줄이기 모드는 전부 없음.
  - **서버 · 하이드레이션 (2026-10-26 고침)**: 판정은 브라우저 한 곳의 기록이라 모듈 변수에 두는데, 서버에서도 불려 요청 사이에 그 변수가
    공유됐다(다른 요청의 경로가 「same」 · 「reveal」 판정에 섞여 서버 HTML ≠ 클라이언트 첫 그림). 이제 서버에서는 아무것도 바꾸지 않고
    `none`, 클라이언트도 **하이드레이션 중에는**(`useSyncExternalStore` 서버 스냅샷) 같은 `none` 을 그린다 — 앱을 처음 열 때 첫 화면은
    밀려 들어오지 않는다(네이티브 앱 실행 첫 화면처럼). 하이드레이션 중에도 판정은 해서 모듈 상태 · 스크롤 복원 방향은 맞춘다. 그 뒤 이동의
    push · pop · tab · reveal 은 그대로.
- **로딩 자리 셸 (2026-10-21)**: `src/app/mobile/loading.tsx` = `MobileShellPlaceholder`(`src/components/shell/mobile-shell-placeholder.tsx`)
  — 같은 셸(탭바 · 위 줄 · 배지)을 `placeholder` 로 그리고 본문 칸에 공용 로더(`FoldyLoader`, 0.3초 뒤에만 보임). 예전 로딩은 화면 전체를
  덮어(`fill`) **탭바까지 사라졌고**, 섹션 안 이동(목록 → 상세 · 새로 쓰기)은 로딩 경계가 없어 서버 응답까지 **눌러도 멈춰** 있었다. 이제:
  - 누르자마자(미리 받아 둔 로딩 경계) 셸 자리 로딩이 그려지고 본문이 밀려 들어온다 → 데이터가 오면 본문만 나타남.
  - **하위 화면이 있는 폴더마다** `loading.tsx` 가 이 파일을 다시 내보낸다(orders · maintenance · requests(+ orders · maintenance · lost-found) ·
    tasks(+ projects · [id]) · bugs · complaints(+ reviews) · announcements · ops · lost-found · cleaning · linen-return(+ record · record/[id]) ·
    board(+ [id]) · attendance(+ leave · correction) · suggestions(+ [id]) · users · messages(+ [id])). Next 는 로딩 경계를 「그 폴더 레이아웃의 자식 칸」마다
    두고 **검색어(`?view=`)는 칸 키에서 뺀다** — 그래서 같은 화면의 필터 · 탭(`?view=`) 바꾸기는 로딩이 끼지 않는다.
    **새 규칙:** 모바일에 하위 화면이 있는 폴더를 새로 만들면 같은 한 줄 `loading.tsx` 를 둔다.
  - 탭바 모양은 그 경로를 지난번에 그린 셸 설정(`getShellHint` — 메뉴 · 탭바 숨김 · 제목 · 넓은 화면)과 마지막 배지를 따른다. 처음 가는
    경로면 주소로 메뉴를 찾고, `/new` · `/compose` · `/edit` 은 탭바를 숨긴다.
  - 자리 셸은 스와이프 뒤로가기 · 밑그림 · 스크롤 위치 저장을 하지 않는다(진짜 화면이 한다).
- **Scroll restoration (2026-06-22)**: the shell scrolls an inner div (not the window), so Next's built-in restoration can't help. `MobileShell` saves the scroll container's `scrollTop` per pathname (module-scoped `SCROLL_POSITIONS`, survives the per-route remount) and restores it on mount — back-nav lands where you left off in long lists. **2026-10-21:** 복원은 뒤로 · 스와이프 · 탭 전환 · 같은 화면일 때만 — **앞으로 새로 연 화면은 맨 위에서** 시작한다(네이티브). 예전에는 링크로 다시 들어와도 지난번 위치로 내려가 있었다.
- **메뉴 끌어 열고 닫기 (2026-12-18)**: 폰과 폴드에서 메뉴 버튼을 오른쪽으로 밀거나 열린 메뉴와 어두워진 본문을 왼쪽으로 민다. 메뉴 폭 30% 이상 또는 빠른 튕김으로 전환한다. 세로 이동과 입력칸은 제외한다. `useDrawerDragClose`가 `--menu-progress`로 이동, 축소, 어둡기를 함께 조절한다. 탭 열기 420ms, 닫기 400ms. 끌다가 놓으면 남은 거리와 속도를 적용한다. 취소하면 기존 상태로 돌아간다.
- **오프라인 표시 (2026-10-22 출시 점검 D2)**: 연결이 끊기면 셸 위쪽(폰: 위 줄 바로 아래 72px · 폴드/태블릿: 본문 위)에 작은 알약
  「오프라인 — 불러온 내용만 보여요」(`OfflinePill`, `common.offlineBanner` ko/ja/en)이 내려오고 돌아오면 걷힌다. 지금 화면은 그대로 둔다.
  앱에서는 OS 연결 상태(`@capacitor/network`, 2026-10-22)로 판정한다 — iOS WebView 의 `navigator.onLine` 은 늦거나 틀릴 때가 있다.
  다른 화면으로 가면 서비스 워커가 그 화면의 저장본(전에 연 화면) 또는 `/offline` 을 내보낸다. `/offline` 은 React 없이 도는 맨 스크립트로
  기기 언어 하나만 보이고 「다시 시도」 · `online` + 3초마다 `/api/build` 확인으로 돌아온다(전 `OfflineAutoReload` 는 React 가 안 살아나
  한 번도 안 돌았다 — N6).
- **Sidebar transition lock (2026-06-23)**: opening/closing the side menu locks the shared top and bottom chrome hidden until the sidebar transition completes. This prevents a closing-frame flash where the header/tab bar reappears while the menu panel is still sliding away.
- **Keyboard inset (2026-06-22)**: `KeyboardInsetSync` (mounted in `layout.tsx`) publishes the on-screen keyboard height as `--keyboard-inset` (VisualViewport). Genuinely `position:fixed` bottom submit bars use `bottom: var(--keyboard-inset, 0px)` so the keyboard never covers them (linen-return create; attendance `.att .submitbar`). New fixed bottom bars with inputs should do the same; flex-flow composers don't need it (the browser auto-scrolls them).
- **Known deferred**: the shell still renders per-page (no shared `mobile/layout.tsx`), so it remounts on navigation (header scroll state resets; bottom-tab active highlight updates on arrival, not instantly on tap). A true persistent shell needs a route-group restructure to exempt the no-shell screens (`/mobile/notifications`, attendance capture) — deferred.
- **Press feedback (2026-06-22)**: tappable controls give a native press response — the shared `Button` (`ui/button.tsx`) has `active:` states + `active:scale-[0.98]`, bottom tab items and notification rows depress on `:active`. Because Tailwind v4 only applies `hover:` on hover-capable devices, new touch controls must use `active:` (not hover) for tap feedback.
  - **누름 반응 — 공용 규칙 (2026-10-21 네이티브 점검)**: 점검 때 링크가 있는 모바일 화면 28곳 중 21곳에 누름 표시가 없었다. 이제
    `globals.css` 한 곳에서 **모바일 셸(`[data-shell-frame]`) · 시트(`[data-sheet]`) 안의 링크 · 버튼 · `role="button"` · `summary`** 가 누르는
    동안 `filter: opacity(0.6)` 로 옅어진다(터치 기기만 — `pointer: coarse`).
    - **50ms 늦게** 옅어진다 — 스크롤하려고 댄 손가락에 줄이 깜빡이지 않게(iOS 스크롤 뷰와 같은 원리). 떼면 바로 돌아온다.
    - 이 규칙은 모바일 전용이다. PC `/admin` 의 누름 반응은 따로 하나 있다(`admin-console.css` 맨 아래, 0.97 줄어듦 — `docs/product/05-admin-web-ia.md` 「PC 누름 반응」).
    - **가장 안쪽 것만** — 카드 링크 안의 버튼을 누르면 버튼만(`:has`).
    - **빼는 것**: 자기 `active:` 유틸리티가 있는 요소(두 번 반응 안 함) · 탭바 · `.add-tile` · 자기 가로 손짓이 있는 줄(`[data-swipe-back="off"]`
      안) · 화면을 밀거나 시트를 끄는 동안(`html[data-gesture]` — 스와이프 엔진 · `useSheetDragDismiss` 가 건다) · 개별로 `data-press="off"`.
    - `opacity` 가 아니라 `filter: opacity()` · `!important` 인 이유: 목록 줄 대부분의 등장 애니메이션(`ntw-in` 등)이 끝난 뒤에도 opacity 를
      쥐고 있어 지연이 안 걸렸고(바로 옅어짐), `transition-colors` 같은 유틸리티에 지연 transition 이 졌다. 누르는 동안만 걸린다.
    - 새 화면은 따로 넣을 필요 없다. 다른 반응(작아짐 · 배경색)을 원하면 그 요소에 `active:` 를 쓰면 공용 규칙이 빠진다.
    - **요소별 눌림 크기 변화 없앰 (2026-12-01)**: 모바일 화면 CSS · 컴포넌트의 `:active { transform: scale() }` 와 `active:scale-*` 유틸리티
      (약 200곳)를 걷어내 눌림은 위 옅어짐 하나로 맞춘다. **남긴 것**: 탭바 항목 · FAB(`.tkw-fab` `.lnw-fab`) · 더하기 타일 · 스위치(`.maf-switch` `.mat-switch`) ·
      손짓의 일부(셔터 `.idc-cam__shutter` · 체크 `.tkw-ck` · 밀어서 나오는 버튼 `.tkw-swipe`) · 줄 안쪽만 눌리는 카드(`.sgw-row` `.bgw-row` `.acw-row` `.nfw-row` 의 자식) ·
      날짜 숫자 · 체크 알맹이 같은 안쪽 조각 · 새 글 알약 · 공용 `ui/button.tsx`(청소로 돌아가기 버튼이 씀) · PC `/admin` · 로그인 · 인쇄 화면(공용 규칙 범위 밖).
      **범위 넓힘 (2026-12-01 검사 뒤)**: 셸 · 시트 밖의 body 포털 겹화면(`[role="dialog"]` · `[data-native-back-overlay]` — 출퇴근 QR 찍기 · 직원 통화 · 자동화 확인 모달)과
      셸 없는 화면(루트에 `data-press-scope` — 오류 · 404 · 예약 바로가기, 재류카드 `.idc`)도 같은 규칙에 들어온다. 로그인 `.aw-btn` 은 셸 밖이라 자기 눌림(scale)을 유지.
      자기 가로 손짓 영역 안이라 공용 규칙에서 빠지는 `.mops-bar-r` `.mops-blk` `.mrl-tab` `.lvw-offday` `.tkw-when__chip` `.gm-att__x` `.gm-att__add` 는 `filter: brightness` 로 직접 표시.
      `data-press="off"` 는 자체 scale 때문에 달았던 것만 걷었다(`sgw-pk__go` · `sgw-c__send`); `gm-newpill` 은 안쪽 scale 이 남아 유지.
- **줄 접힘 · 즉시 반영 — 공용 (2026-10-21 네이티브 점검)**: 목록에서 줄을 지우면 서버를 기다리지 않고 바로 높이가 접히며 흐려지고 아래 줄이
  부드럽게 올라온다 — 감싸는 요소에 `.row-collapse`(globals.css), 빠지는 동안 `data-leaving`, 실패하면 속성을 떼서 다시 편다. 알림 목록
  (`.nfw-item[data-gone]`) · 할 일(`is-leaving`)은 이미 같은 방식이었고, 이번에 연차 임시저장 밀어서 지우기에 붙였다. 상태 바꾸기는
  `useOptimistic` 으로 누르자마자 반영 — 이번에 불만 「해결 · 다시 열기」(할 일 · 게시판 반응 · 근무 신청 · 알림 읽음은 이미). 새로 쓰기 ·
  고치기 폼은 저장 뒤 화면을 옮기므로 대상이 아니다. 새 목록에서 줄을 지우는 동작은 `.row-collapse` 를 쓴다.
  2026-11-11: 교통비 명세 항목 삭제도 같은 방식(확인 창 → 바로 접힘 → 실패하면 다시 펴고 토스트 `toastDeleteFailed`).
- **드롭다운 — 공용 (2026-11-16)**: 목록 필터처럼 값 몇 개 중 하나를 고르는 칸은 **관리자 콘솔과 같은 `AdmDropdown`**
  (`src/components/admin/shared/adm-dropdown.tsx`, CSS `adm-dropdown.css`)을 쓴다 — iOS 네이티브 `<select>` 는 어두운 시스템 메뉴가 떠서 쓰지 않는다.
  감싸는 칸에 `className="dd-scope"` 를 붙이면 열린 메뉴는 콘솔과 같은 흰 카드(내용 폭 · 한 줄 · 체크)이고, 모바일에서만 옵션 44px · 15px,
  탭바 위까지 자리가 모자라면 위로 열리고 높이를 묶어 안에서 스크롤, 화면 좌우 8px 안으로 밀려 들어간다. 바깥 탭 · Esc 로 닫힘.
  트리거 모양(필터 칸 등)은 화면 CSS 가 `.xxx.dd-scope .dd__btn` 으로 덮어 쓴다. 고르면 `haptic("light")`(호출하는 화면에서).
  새 모바일 화면은 네이티브 `<select>` · 화면 전용 드롭다운을 새로 만들지 않는다(두 번째 드롭다운 금지). 예전 화면의 네이티브 select ·
  `fbw-dd`(게스트 피드백) · `ofw-dd`(주문 · 요청 양식) 같은 비슷한 손수 메뉴는 아직 남아 있다 — 손댈 때 옮긴다. 첫 사용: 손님 메시지 목록 필터(47).
- **햅틱 — 공용 규칙 (2026-10-22)**: 같은 일엔 어느 화면이든 같은 진동(`src/lib/haptics.ts` 머리 주석이 기준).
  `success` = 기록이 남는 일이 서버 확인 뒤 끝남(저장 · 제출 · 신청 · 완료 · 승인, 누르자마자 반영이면 그 순간) · `error` = 서버 거절 · 실패(오류
  문구와 같이) · `warning` = 일부만 됨 · 되돌릴 수 없는 꾹 확정 직전 · `light` = 고르기 · 토글 · 탭 전환 · 밀어 치움 · 삭제 완료 · 댓글 보냄 ·
  `medium` = 꾹 눌러 집기. 저장 뒤 서버가 다른 화면으로 보내는 폼(`redirect`)은 진동 없이 화면 이동이 피드백. 점검 때 서버에 저장 · 제출하면서
  진동이 전혀 없던 모바일 화면 22곳 중 결과를 받는 14곳에 맞춰 넣었다(버그 신고 · 근태 정정 · 연차 신청 · 연차 기준 · 교통비 · 판매 캘린더 차단 ·
  수기 예약 · 예약 취소/수정/옮기기 · 요청 삭제 · 건의 댓글/상태). 나머지는 `redirect` 폼(공지 · 분실물 · 수리 · 린넨 삭제 · 건의 작성 · 할 일 작성).
- **직원 통화 받기 — 레이아웃 호스트 (2026-11-06)**: `checkin.call` 이 있는 조직 세션이면 `src/app/mobile/layout.tsx` 에 `StaffCallHost`(`src/components/checkin-call/`)가 붙는다. 셸 밖 `<body>` 포털의 전체 화면 `role="dialog"` 라 스와이프 뒤로가기 · 당겨서 새로고침을 받지 않고, 화면을 옮겨도 통화가 이어지며, 칸 모드(`html[data-pane]`)에서는 띄우지 않는다. 바탕 잠금은 `html[data-staff-call-open]` 속성(BottomSheet 의 참조 수 잠금과 겹쳐도 어긋나지 않게 따로), 층은 `z-[200]`, 위에 뜨는 「예약 보기」 시트는 `z-[210]` 이다. 진동: 울리는 동안 2초마다 `warning`, 받기 성공 `success`, 실패 · 연결 끊김 `error`, 닫기 · 끊기 `light`. 앱을 연 사람에게만 울린다 — 숨은 탭 · 잠긴 화면은 다시 보일 때 읽는다(앱을 닫아 둔 폰 푸시는 다음 단계). 폭: 폰 · 폴드 `fold:`, 태블릿 `tablet:`. docs/product/46 §6.
- **사진 부드럽게 나타나기 — 공용 (2026-10-22)**: 모바일 셸 · 시트 안 `img` 는 다 받아질 때까지 숨겼다가 0.22초에 나타난다(전엔 줄줄이
  그려지거나 툭 떴다 — 부드럽게 나타나는 곳이 1곳뿐). `ImageFadeIn`(`src/components/shell/image-fade-in.tsx`, 모바일 레이아웃에 한 번) +
  globals.css. **안전장치 먼저**: 숨김은 `html[data-img-fade]` 일 때만이고, 이 속성은 이미 받아진 사진을 표시(`data-loaded`)한 뒤에 켠다 —
  스크립트가 안 돌면 평소처럼 보인다. 받기 실패도 표시(깨진 그림 · 대체 글이 보이게), 새로 붙은 사진은 문서 캡처 `load` · `error` +
  MutationObserver(이미 받아진 사진 · `src` 바뀜). 나타남은 `animation` — 사진의 `transition-*` 유틸리티를 덮지 않게. reduced-motion 이면 끈다.
  새 화면은 따로 할 것 없다. 로컬 확인: 느린 사진은 숨었다 나타남, 깨진 사진도 보임, 이미 받아진 사진은 바로 나타남.
- **앱으로 돌아오면 새로 고침 — 공용 (2026-10-22)**: 전엔 백그라운드에서 돌아와도 화면이 그대로라 아침에 앱을 열면 어젯밤 화면이 보였다.
  `ResumeRefresh`(`src/components/shell/resume-refresh.tsx`, 모바일 레이아웃에 한 번)가 **5분 넘게** 나가 있다 돌아오면(`visibilitychange` —
  앱 WebView · 홈 화면 PWA · 브라우저 모두) 새로 고친다. 그사이 **새 배포**가 나갔으면(`/api/build` ≠ 빌드에 굳은 `FOLDY_DEPLOY_ID`) 통째로
  다시 불러온다 — 앱은 배포된 웹을 띄우므로 이게 곧 앱 업데이트. 단 입력칸에 포커스 · 시트 · 메뉴가 열림 · 글이 든 입력칸이 있으면 통째로는
  안 하고(쓴 글 보호) `router.refresh()` 만 — 화면 · 스크롤 · 입력은 그대로, 서버 내용만 새로. 오프라인 복귀는 연결이 돌아오면 보이는 화면에서 서버 내용만 새로 읽는다. 앱의 OS 연결 신호와 브라우저 신호는 오프라인에서 온라인으로 바뀔 때만 처리한다. 로컬 확인: 1분
  자리 비움은 그대로, 6분은 새로 고침.
- **실시간 갱신 — 공용 (2026-10-29)**: 화면을 열어 둔 동안 다른 사람이 바꾼 것도 새로고침 없이 보인다. `LiveRefresh`
  (`src/components/shared/live-refresh.tsx`, PC · 모바일 공용)가 테이블 변경 **신호만** 받아 `router.refresh()` — 행 데이터는 소켓으로 쓰지
  않고, 구독도 각 테이블의 select RLS 를 통과해야 신호가 온다(볼 수 없는 행은 신호도 없음). 600ms 디바운스, 숨은 탭은 보일 때 한 번,
  60초 넘게 가려졌거나 소켓이 다시 붙거나 `online` 이면 한 번 따라잡기(`src/lib/live-refresh-schedule.ts`). 화면별 묶음은
  `src/lib/live-sources.ts`. 테이블은 `supabase_realtime` publication 에 있어야 한다(`202610290001_enable_ops_realtime.sql`).
  폴링이 아니다. 새 화면이 같이 쓰는 데이터를 보여 주면 서버 페이지에 `<LiveRefresh sources={…} />` 한 줄을 붙인다.
  - **그 자리 갱신 — `useLiveChanges` (2026-11-13, 손님 메시지)**: 같은 파일이 세 층으로 나뉜다. `useLiveChannel`(소켓 · 토큰 · 다시 붙음 ·
    `online` · 탭 보임/숨김 — **소켓 다루는 곳은 여기 하나**) 위에 `useLiveRefresh`(위 그대로, `router.refresh()`)와 `useLiveChanges` 가 있다.
    `useLiveChanges(sources, { toKeys, onFlush, onCatchUp })` 는 신호에서 **id 만** 열쇠로 꺼내(`toKeys`) 묶은 뒤(`createLiveChangeBatcher` —
    600ms 디바운스 · 최대 3초 · 열쇠 40개 넘으면 `onCatchUp` 한 번 · 숨은 탭은 보일 때 · 60초 넘게 숨음 · 다시 붙음은 `onCatchUp`) 화면이 그 항목만
    권한 검사하는 서버 액션으로 다시 읽어 합치게 한다(`onFlush`). 서버 렌더를 다시 받지 않아 입력 · 열린 시트 · 스크롤 · 포커스가 그대로다.
    소켓의 행 데이터는 그리지 않는다. 구독에 `event: "INSERT" | "UPDATE"` 를 줄 수 있다(손님 메시지 목록은 메시지 INSERT 만 — 사진 사본 갱신
    홍수를 거른다). 구독 묶음이 바뀌어 채널을 닫고 새로 붙어도 그 틈을 끊김으로 보고 따라잡는다(처음 붙을 때는 아님). 신호 행은 받자마자
    id 칸만 남긴다(`pickLiveIds`) — 화면에 행 내용이 들어가지 않는다. 쓰는 곳: 손님 메시지(47 §5-9).
  - **private broadcast 구독 줄 (2026-11-16, 손님 메시지)**: 구독 줄에 `topic` 을 주면 `postgres_changes` 대신 그 private 토픽으로 받는다 —
    DB 트리거가 id 칸만 든 신호를 보내고(이벤트 `change`), 구독 허가는 `realtime.messages` RLS, 거르기(표 · `event` · `칸=eq.값`)는 브라우저가
    `liveChangeMatches` 로 한다. 소켓에 행 내용이 아예 오르지 않는다. 같은 토픽은 화면 안에서 채널 하나를 나눠 쓴다(`createPrivateTopicHub` —
    supabase-js 가 같은 토픽 채널을 하나로 묶어, 한쪽이 닫으면 다른 쪽도 끊기기 때문). 개인정보가 든 표의 새 실시간은 이 길을 쓴다.

  | 화면 | 구독 |
  | --- | --- |
  | 모바일 레이아웃(모든 `/mobile`) | 내 알림 — 종 · 사이드 메뉴 배지. **레이아웃엔 알림만**(할 일 · 요청을 여기 두면 상관없는 화면까지 매번 다시 그림) |
  | 할 일 목록 · 프로젝트 · 상세(PC `/admin/tasks` 도) | `tasks` · `task_occurrence_state`(조직) · `task_participants`(나) · 상세는 + `task_updates`(그 할 일) |
  | 홈 | 요청(주문 · 수리 · 분실물) — Beds24 신호는 그대로 |
  | 요청 목록 · 주문/수리/분실물 상세 · 반환 · 폐기 목록 | `order_requests` · `maintenance_reports` · `lost_items` |
  | 정정 처리 상태 · 연차 신청 내역 | `attendance_sessions` · `attendance_correction_requests` · `transport_reimbursement_reports` · `annual_leave_requests` |
  | 손님 메시지 목록 · 대화(태블릿 칸 포함, PC `/admin/messages` 대화 · 자동 안내 탭도) — **그 자리 갱신**(`useLiveChanges`) | 조직 private 토픽 `guest-messages:<조직 id>`(2026-11-16 — `postgres_changes` 아님, id 칸만). 브라우저가 신호의 칸으로 거른다: 목록 `guest_conversations` · `guest_messages`(INSERT) · `guest_message_outbox`(조직), 대화 = 그 대화의 세 표 + `auto_message_runs`(조직), 자동 안내 탭 `auto_message_runs` |

  알려진 한계: **삭제 신호는 없다**(replica identity 기본값) — 할 일은 소프트 삭제라 바로 반영되지만, 주문 · 수리 · 분실물을 남이 지우면
  다음 갱신 때 빠진다. 반복 회차 완료 되돌리기 · 「건너뛴 날」 되살리기 · 참여자 빼기는 행을 지우지만 DB 트리거가 부모 할 일의 `updated_at` 을
  새로 써서 `tasks` UPDATE 신호로 대신 온다. 단 **빠진 그 사람**은 이제 그 할 일을 못 봐서(RLS) 신호가 없다 — 그 사람 목록에선 다음 갱신 때 빠진다.
- **접근성 — 공용 규칙 (2026-10-22 점검)**: axe(버튼 · 링크 이름 · 입력칸 이름 · 대비 · 누르는 크기 등)를 모바일 화면 54곳 × 폰 · 폴드 · 태블릿
  너비로 돌리고, 화면 밖에 있는데 화면 읽기(VoiceOver · TalkBack)가 닿는 요소 · 11px 미만 글자 · 28px 미만 누르는 자리를 따로 쟀다. 이름 없는
  버튼은 0곳이었다. 고친 것과 규칙:
  - **닫힌 메뉴(서랍)는 `inert`** — 화면 밖으로 밀려 있어도 화면 읽기가 메뉴 항목 20여 개를 본문보다 먼저 읽었다. 닫힌 동안 `inert`, 열리면
    `role="dialog"` + `aria-modal`. 화면 밖에 늘 붙어 있는 패널을 새로 만들면 닫힌 동안 `inert` 를 건다.
  - **숨긴 파일 입력칸은 `aria-hidden` + `tabIndex={-1}`** — 이름 붙은 보이는 버튼이 대신 연다(게시판 쓰기 · 고치기 · 댓글, 버그 신고, 공지 사진,
    교통비 영수증). 새 업로더도 같게.
  - **탭바 이름은 「주요 탭」**(`common.tabBarLabel`) — 화면 제목을 썼더니 같은 제목의 화면 안 탭 목록(사용자 · 게스트 피드백)과 이름이 겹쳤다.
  - **글자 대비 4.5:1** — 일요일 빨강 글자 `#d8455a`(4.3:1) → `#c4364b`(5.3:1, 모바일 달력 6곳), 연차 글자 수 `#b4b1bf` → `#77738a`. 점 · 고리 같은 비글자 표시는 3:1 이면 되므로 그대로. 지난 · 아직 안 온 날짜(비활성)는 기준 예외라 그대로.
  - **누르는 자리 44px** — 시프트 달 이동 화살표가 좁은 폰에서 22px 로 눌려 줄었다 → `flex: none`. 할 일 완료 동그라미는
    24px 지만 보이지 않는 44px 자리(`::before`)가 이미 있다. 탭바 글자 10.5px 는 iOS 기본 탭바(10pt)와 같아 그대로.
  - **큰 글씨 — 앱은 기기 글자 크기를 0.85~1.35 배로 따른다 (2026-10-22, 1.15 → 1.35)**. 1.35 = iOS 일반 글자 크기의 가장 큰 단계(본문
    17 → 23pt). 그보다 큰 「손쉬운 사용」 큰 글씨(최대 약 3배)는 1.35 에서 멈춘다 — Apple 권장(200%)까지는 화면마다 다시 점검이 필요하다.
    방식: 두 플랫폼 모두 `body` 의 `text-size-adjust` 로 키운다(`NativeShellBridge`, Android WebView 의 자체 textZoom 은 100% 로 되돌림 —
    그래야 아래 고정이 Android 에서도 먹는다). 모바일 화면 42곳을 1.35 배 × 폰 · 폴드 · 태블릿으로 점검(가로 넘침 · 잘림 · 글자 넘침 측정 +
    화면 캡처): 대부분 그대로 괜찮았고, 고친 것은 —
    - **원래 크기로 고정**(`.tabbar`, `[data-text-fixed]`, globals.css): 탭바(키우면 「Requests」 「Announcements」가 붙었다 — iOS 기본 탭바도
      글자 크기를 따르지 않는다) · 판매 캘린더 격자 · 범례(촘촘한 데이터 표, 칸 이름이 잘렸다) · 연차 신청 종류 나눔 버튼(「Bereavement」가 옆
      칸과 겹쳤다, `leave.css`). 본문 · 목록 · 버튼 · 입력칸에는 쓰지 않는다 — 큰 글씨가 필요한 사람이 읽는 곳이다.
    - **잘리던 이름은 줄바꿈**: 가동률 · 매출 숫자 이름(「Sold nig…」), 같은 줄 숫자는 아래로 맞춤.
    - **연차 날짜 칸 위 여백**: 날짜가 여러 줄이 되면 첫 줄이 이름표에 붙었다.
    브라우저 · PWA 의 손가락 확대는 막지 않았다.
- **앱 아이콘 꾹 누르기 메뉴 (2026-10-22, 앱 전용)**: 홈 화면에서 앱 아이콘을 꾹 누르면 **출퇴근**(`/mobile/attendance`) · **할 일 추가**
  (`/mobile/tasks/new`) · **오늘 내 방**(`/mobile/shift/today`). iOS `Info.plist` `UIApplicationShortcutItems`(제목은 `InfoPlist.strings` ko/ja/en,
  SF Symbol 아이콘) → `SceneDelegate` 가 `com.harutokyo.foldy://open/<id>` 로 바꿔 Capacitor App 플러그인에 넘긴다(앱이 꺼져 있었으면
  `getLaunchUrl`, 켜져 있었으면 `appUrlOpen`). Android `res/xml/shortcuts.xml`(같은 주소의 VIEW 인텐트, 문구 `values` · `values-ko` · `values-ja`,
  48dp 원 아이콘). 웹은 `NativeAuthBridge` 가 받아 `nativeShortcutToWebPath`(정해 둔 3개만 — 아무 주소나 열지 않는다)로 앱 안 이동. 권한 없는
  화면이면 그 화면이 평소처럼 막는다. **새 앱 빌드부터** 보인다(옛 빌드는 메뉴가 없을 뿐).
- **토스트 — 공용 움직임 (2026-10-21 네이티브 점검)**: 토스트 **모양은 화면마다**(시안으로 확정된 할 일 · 판매 캘린더 · 자동화 · 사용자 관리 ·
  게시판 알약) 두고, **움직임만** `useToastMotion`(`src/components/shell/use-toast-motion.ts`) 하나로 맞춘다. 화면에 고정된 토스트 바깥 요소에 `ref`.
  (점검 정정: 「등장 움직임 없음」은 틀렸다 — 셋 다 CSS 등장은 있었다. 빠진 건 아래 둘.)
  - **사라질 때** — 전엔 부모가 상태를 비우는 순간 한 프레임에 사라졌다. 이제 언마운트 직전 그 자리에 복제본을 두고 180ms 동안 살짝 내려가며
    흐려진다(`@keyframes toast-leave`). 복제본 안 등장 · 체크 · 남은 시간 줄 애니메이션은 끝난 모습으로 멈춘다(`[data-toast-leaving]`). 다음
    토스트가 바로 이어 뜨면(`key` 가 바뀜) 옛것은 빠지고 새것은 올라와 겹쳐 바뀐다.
  - **밀어서 치우기** — 옆이나 아래로 밀면 손가락을 따라오며 흐려지고, 가로 56px · 아래 28px 넘게 밀거나 빠르게 튕기면 치워진다(가벼운 햅틱,
    민 방향으로 이어서 나감). 아니면 제자리로. 6px 넘게 움직인 손짓 뒤의 클릭은 먹는다(몸통 탭 닫기 · 되돌리기가 잘못 눌리지 않게). 위로는
    안 끌린다. `onDismiss` 를 안 주면(판매 캘린더 진행 중) 사라짐만. `BoardToast` 는 2026-11-20 부터 `onDismiss` 를 받아 밀어서 치울 수 있고,
    `action` 을 주면 오른쪽에 글자 버튼(댓글 지우기 「되돌리기」, 4초)이 붙는다.
  - **콜백 ref (2026-10-26)**: 훅이 돌려주는 `ref` 는 콜백 ref 다 — 같은 컴포넌트 안에서 조건부로 나중에 그려지는 토스트(`{toast && <div ref={ref}>}`)도
    그려질 때 붙고 사라질 때 복제본을 남긴다. 전엔 처음 그릴 때의 `ref.current` 에만 붙어 내 시프트 저장 토스트는 움직임이 없었다. `ref.current` 는 읽지 않는다.
  - 쓰는 곳: `TaskToast`(되돌리기 · 건너뛰기 · 이동 거절) · `MobileOpsToast` · 자동화 `Toast` · `MobileUsersToast` · `BoardToast`(게시판 상세 · 신고) ·
    내 시프트 저장 토스트 · 급여 토스트 · 셸 오류 알약(하단 탭 저장 실패 — 아래).
- **하단 탭 저장 실패 (2026-10-26)**: 편집 시트를 닫으면 저장하는데, 오프라인 · 서버 오류로 액션이 던지면 오류 화면으로 튕겼고 실패해도
  탭은 바뀐 채였다. 이제 잡아서 탭을 저장 전으로 되돌리고 `haptic("error")` + 셸 알약(「탭을 저장하지 못했어요」, `common.bottomNavSaveFailed`,
  3.2초 · 밀어서 치움). 알약은 PTR 로 transform 이 걸리는 판 밖(`<main>` 바로 아래)에 둔다.
    근태 교통비 명세의 `trn-toast` 는 자체 나가는 움직임이 있어 그대로. 새 모바일 토스트는 이 훅을 쓴다.
  - **토스트는 모두 공용 도크 (2026-12-01)**: 내 시프트 · 사용자 관리(`MobileUsersToast`) · 급여 · 운영 캘린더(`MobileOpsToast`) · 자동화 `Toast` 의
    자체 토스트 CSS(`.shf-toast` `.muw-toast` `.mpp-toast` `.mops-toast` `.mat-toast`)를 없애고 `TaskToast` 하나로 옮겼다 — 같은 `.toast-dock` 자리 ·
    모양 · `useToastMotion` 움직임. `TaskToast` 확장(전부 선택): `action.icon`(null 이면 글자만) · `elevated`(z-95) · `under`(시트 아래 z-75 — 운영 캘린더 · 시프트 · 사용자 관리) · `low`(폴드 · 태블릿에서 바닥 24px, `raised` 면 96px — 위 5개가 예전 자리를 지키게; 그 밖의 `TaskToast` 는 모든 폭에서 탭바 위 도크 그대로) · `raised`(자동화 설정 아래 바 위로, 폰 +117px) ·
    `iconSpin`(처리 중) · `lifeMs`(남은 시간 줄 `.toast-life`) · `onBodyClick` · `role`(오류는 `alert`). 되돌리기 · 오류 톤 · 자동 닫힘 시간은 그대로.
- **Double-submit guard (2026-06-22)**: `<form action={serverAction}>` submit buttons use the shared `SubmitButton` (`ui/submit-button.tsx`, `useFormStatus`) which disables + shows a spinner while the action is in flight — prevents double-submit and the dead-button feel. New server-action forms should use it (or `disabled={isPending}` with `useTransition`).
- **Calendar gesture isolation (2026-06-22, 2026-10-08 갱신)**: the horizontal calendar grid `stopPropagation`s its touch events (pull-to-refresh) and carries `data-swipe-back="off"` so a horizontal scroll never triggers the screen swipe-back (React `stopPropagation` does not stop the swipe engine's native listener — the marker does). Any full-width horizontal scroller or drag grid inside the shell should carry the same marker; see 「뒤로가기 — 화면 스와이프」.
- **Tab re-tap scrolls to top (2026-06-22)**: tapping the already-active bottom tab `preventDefault`s the navigation and smooth-scrolls the content container to top (native behavior) instead of a no-op.
- **Double flash when opening a screen — fixed (2026-08-04)**: the SW paints a cached document
  instantly, then messaged the client to `router.refresh()` **on every cacheable navigation**, so
  returning to the app or re-opening the same screen rendered twice. Two changes: (1) a cached copy
  younger than `NAV_FRESH_MS` (30s) no longer triggers the refresh message — the cache still
  revalidates, so the next entry is current; (2) `notifyNavRevalidated` only treats a response as
  "redirected" when the **final URL differs from the requested one**. Middleware refreshes the
  Supabase session cookie and can 307 back to the same address; that was read as "you must go
  elsewhere" and triggered a full `window.location.reload()` — a second, harder flash. Cache
  entries now carry an `x-so-cached-at` header (`NAV_CACHE` bumped to `stayops-nav-v2`; entries
  without the header read as stale, which is the safe direction).
- **저장 직후 다시 열면 옛 화면 — 고침 (2026-12-28)**: 위 30초 규칙 때문에 저장 직후 앱을 다시 열면 30초 동안 저장 전 저장본이
  그려지고 새로고침 신호도 가지 않았다. 이제 SW 가 서버 액션 요청(같은 출처 POST + `Next-Action` 헤더)을 볼 때마다 출발 시각을
  적어 두고(요청은 가로채지 않는다 — `respondWith` 없음), 문서 이동에서 `navCopyMode()` 로 판정한다.
  - **사람이 조작한 뒤의 액션만 쓰기로 센다(방안 B).** 셸이 스스로 부르는 읽기 액션(알림 배지 · 울리는 호출 · 관리자 알림 ·
    메시지함 답장 도움)까지 세면 30초 안 다시 열기가 매번 기다리게 되어서다. 화면(`ServiceWorkerRegister`)이 누르기 · 키 ·
    클릭 · `change` · `input` · `drop` 때 SW 에 `{type:"sw-user-input", at}`(시각 숫자 하나뿐, 1초에 한 번까지)을 보내고,
    SW 는 액션 시각과 입력 시각을 따로 적어 문서를 열 때 맞춘다(`userActionAt()` — 도착 순서와 상관없이 「입력 ≤ 액션 ≤ 입력 +
    10초(`INPUT_WINDOW_MS`)」인 30초 안 마지막 액션). 스크립트가 만든 이벤트(`isTrusted` 아님)는 보내지 않고, 미래 시각
    (시계가 뒤로 간 기기)은 세지도 남기지도 않는다. 사진 · 파일 올리기(Supabase Storage `/storage/v1/object/` POST · PUT — 서명
    주소 만들기 `sign/` · 목록 `list/` · `move` · `copy` · `info` 는 빼고, 서명된 올리기 `upload/sign/` 은 넣는다)도 입력으로 쳐서, 저장 버튼 → 사진 여러 장 올리기 → 저장 액션처럼 늦게 출발하는 저장도 마지막 올리기 뒤 10초 안이면 센다.
  - 30초 안에 센 액션이 있었고 저장본 요청이 「액션 시작 + 10초(`ACTION_SETTLE_MS`)」보다 먼저 출발했다 → 저장본을 그리지 않고 이미
    출발한 새 문서를 기다린다(최대 4초 `NAV_WAIT_MS` — 앞선 옛 배포 확인 1.5초까지 더하면 가장 길게 5.5초, 넘기면 저장본 + 새 문서가 오면 새로고침 신호 `sw-nav-fresh` · 실패/오프라인이면 저장본).
  - 그 밖은 예전과 같다(30초 안 저장본은 바로 그림 · 신호 없음, 넘으면 그림 + 신호, 옛 배포 확인, 로그아웃 지우기).
  - `x-so-cached-at` 은 이제 문서를 **받은** 시각이 아니라 요청이 **출발한** 시각이다 — 받는 사이 끝난 쓰기를 놓치지 않게.
  - 액션 · 입력 시각은 SW 가 쉬다 다시 켜져도 남도록 `NAV_CACHE` 안 `/__sw/activity` 에 숫자 목록으로 둔다(각 32개까지, 회사 ·
    사람 정보 없음, 저장본과 함께 지워진다 — 로그아웃 지우기 뒤 SW 메모리에 남은 시각이 다시 적힐 수는 있지만 시각 숫자뿐이다).
    `/__sw/` 주소는 문서 이동으로 열어도 저장본으로 내주지 않는다. revalidate 호출 여부로는 판정하지 않는다 — 쓰기 액션 상당수가 revalidate 를 부르지 않는다.
  - 신호는 운영 빌드 · SW 가 있는 브라우저에서만 보낸다(개발 서버 · iOS/Android 앱 · 새 직원 앱은 SW 가 없어 아무것도 안 함).
    배포가 섞여도 오류 없이 예전 동작으로 돌아간다: 새 SW + 옛 화면은 입력 신호가 안 와서 어떤 액션도 안 셈(고치기 전과 같음),
    옛 SW + 새 화면은 신호를 무시한다.
  - 대가: 누른 뒤 10초 안에 셸이 스스로 부르는 읽기 액션도 「조작 뒤 액션」으로 센다(탭을 눌러 화면을 옮기면 그 화면의 읽기가
    뒤따르는 경우). 그래서 화면을 옮긴 뒤 30초 안에 다시 열면 저장본 대신 새 문서를 기다린다. 측정(2026-12-28, 로컬 운영 빌드):
    저장 없이 다시 열기는 저장본 그대로(새 판 91~139ms ↔ 고치기 전 95~509ms), 화면 이동 뒤 다시 열기는 새 문서(121~268ms ↔
    고치기 전 저장본 99~341ms). 기다려서 받은 새 문서도 받은 시각이 액션 + 10초보다 이르면 30초가 지날 때까지 다음 열기도 다시 기다린다.
  - 못 막는 경우: 액션 시작 10초 뒤에도 끝나지 않은 아주 느린 액션 도중 받은 저장본 · `/api` 로 저장하는 화면(액션이 아님) ·
    조작 없이 출발하는 쓰기(QR 감지로 바로 하는 출근 찍기 등) · 마지막 입력 · 올리기 뒤 10초 넘어 출발하는 저장(아주 느린 회선의
    큰 첨부 마무리 등). 이 경우는 고치기 전처럼 저장본이 먼저 그려지고, 30초가 지나면 다시 열 때 새로고침 신호로 바로잡힌다.
- **로그아웃 뒤 저장본 지우기 (2026-10-28 보안 점검)**: 화면 저장본(`stayops-nav-*`)은 로그인한 사람의 화면을 그대로 담아서,
  공용 기기에서 로그아웃한 뒤 다음 사람이 같은 주소를 열면 앞사람 화면이 먼저 그려질 수 있었다. 로그인 화면(`AuthFrame`)이 뜨면
  `NavCachePurge`(`src/components/shell/nav-cache-purge.tsx`)가 저장본을 모두 지운다 — 로그아웃은 어느 버튼이든 로그인 화면으로 끝난다.
- **No stale-build paint — fixed (2026-10-19)**: a cached document from an **older deployment** was painted first; the
  follow-up `router.refresh()` then hit Next's build-id check and did a full reload, so the entry motion (`admin-entry` ·
  `app-splash`) played twice (Edge-installed admin app). Every response now carries `x-foldy-build` (deployment id,
  `next.config.ts`) and static `/api/build` returns the same value. Before painting a cached copy the SW asks `/api/build`
  (1.5s cap); on mismatch — or a copy without the header — it waits for the network document instead. If the check fails
  (offline · slow) it paints the cached copy as before.
- **Shared date-picker bottom sheet (2026-08-04)**: `src/components/shell/date-picker-sheet.tsx` —
  the one mobile calendar. Arrow-only navigation can't reach a date weeks away, and the native
  `<input type="date">` used briefly rendered the OS calendar, which neither matches the app's visual
  language nor the "every slide-up sheet uses the canonical `BottomSheet`" contract above. It is
  month-paged (‹ / ›), marks today with a ring and the selection with a filled pill, and carries a
  full-width "go to today" action. All date arithmetic stays on Tokyo `YYYY-MM-DD` strings — round-
  tripping through `Date` shifts a day near midnight, a bug this repo has hit repeatedly.
  **White redesign (2026-10-15, draft DateSheet-Phone):** borderless ‹ › (44px) beside a left-aligned month name, 44px day
  circles, selection = filled #7a52e6 circle (pops in), today = purple text + dot, Sundays red, a full-width soft-purple
  「오늘 · 10월 15일」 button; horizontal swipe on the grid pages months (`data-swipe-back="off"`) and the new month slides in
  from that side (off under reduced motion).
  **Sheets don't leak pointer gestures (2026-10-15):** portals still bubble React pointer events up the React tree, so the PC
  「모바일 보기」 mouse pull-to-refresh read a sheet drag-down as a refresh too. `BottomSheet`'s root (and the automation confirm
  overlays) stop **`pointerdown` only** — the shell arms its drag on pointerdown, so that is enough. Do NOT stop pointermove/up:
  React's `stopPropagation` also stops the native event before `window`, which killed the sheet's own drag-to-dismiss
  (`useSheetDragDismiss` listens on window). Mobile automation preview / assignee date now use it instead of a native input. **The
  console is separate**: it keeps the `.calpop` `AdminDatePicker` per §4a, and the two are never
  mixed. First caller: the cleaning day switcher; other mobile screens should reuse this rather than
  hand-rolling a calendar.
  **연도 바로 고르기(2026-12-01, 시안 https://claude.ai/artifact/5E5WhXq61H4QejiP9twx7E):** 머리의 달 이름(「September 1999」)이
  단추가 됐다 — 옆에 보라(#7a52e6) 꺾쇠 ▾(열리면 180° 돌아감), `aria-expanded`, 선택 문구 `labels.chooseYear` 가 있으면 이름 =
  「달 이름 · 연도 고르기」. 누르면 몸통이 연도 칸(4열 · 48px · 고른 해 보라 알약 · 올해 보라 글자)으로 바뀌고 세로 스크롤(스크롤바 숨김,
  보던 해가 가운데), 그동안 ‹ › « » 는 숨긴다. 해를 고르면 같은 달의 날 칸으로 돌아온다. 범위는 새 선택 prop `min` · `max`(YYYY-MM-DD)
  — 주면 연도 칸 · 달 넘김 화살표 · 날 · 「오늘」 이 그 밖에서 막히고, 없으면 1940 ~ 올해 + 10(이미 저장된 값 · 보던 해는 범위 밖이어도
  포함, `src/lib/date-picker-years.ts`). 등장은 200ms ease-out `scale(.97)` + 투명도, 꺾쇠 회전 200ms, 움직임 줄이기면 둘 다 끔.
  다른 시트 위에 쌓을 때는 `zIndexClassName` 를 그대로 `BottomSheet` 에 넘긴다. 기존 소비처는 머리를 누를 수 있게 된 것 말고 그대로 —
  `labels.chooseYear` 를 안 넘기면 시트가 `common.datePickerChooseYear` 로 채워 단추 이름이 늘 「달 이름 · 연도 고르기」다.
  선택 prop `showToday={false}` 는 아래 「오늘」 단추를 뺀다(생년월일).
  **생년월일 칸(2026-12-01):** 계정(`/account` 모바일 셸 폼 · 모바일 내 계정 고치기 시트) · 온보딩 대체 프로필 폼 · 재류카드 확인 화면의
  네이티브 `<input type="date">` 를 없애고 공용 `DateSheetField`(`src/components/shell/date-sheet-field.tsx` — 「1999.09.11」 단추 +
  오른쪽 달력 아이콘 + 숨은 `name` 입력, 값은 그대로 YYYY-MM-DD) → `DatePickerSheet`(max = 도쿄 오늘, 「오늘」 단추 없음)로 바꿨다.
  서버 `isValidBirthDate` 도 도쿄 날짜 문자열 비교로 바꿔 「도쿄 오늘보다 앞」만 받는다(예전엔 UTC 자정과 견줘 같은 오늘이 도쿄 0~9시엔 거절 · 뒤엔 통과). 내 계정 고치기 시트 안에서는
  `z-[90]` 로 한 겹 더 쌓고, Esc · 스크림은 맨 위 시트만 닫는다. 문구 `common.datePickerPrevMonth` ·
  `datePickerNextMonth` · `datePickerToday` · `datePickerChooseYear` · `datePickerPlaceholder`, `idCard.upChooseYear`(ko/ja/en).
- **Fallback screens use the real app icon (2026-08-04)**: `error.tsx` and `/offline` were drawing a
  gradient box with an italic "S" — a mark that exists nowhere else in the product and is not the
  logo. Both now render `public/icons/icon-192.png`, the same PWA icon `not-found.tsx` and the splash
  screen already used, so cold-launch / error / 404 / offline read as one brand. `/offline` uses a
  plain `<img>` (not `next/image`) because the service worker serves it with no network, so
  `/_next/image` is unreachable; the icon is added to the SW precache list (`OFFLINE_ICON`) and the
  static cache name is bumped to `stayops-static-v2` so installed clients pick it up.
- **Fallback screens follow the viewer's language (2026-08-04)**: `/mobile` `error.tsx` and
  `not-found.tsx` used to stack ko + ja + en at once, justified as "renders without session locale
  context". That was wrong on both: the root layout writes the session language onto `<html lang>`
  (readable from the client error boundary), and `not-found.tsx` is a server component that can read
  the session directly. Both now render **one** language, `ko` when unknown. This also fixed a real
  layout break — the stacked labels wrapped mid-word and the `<Link>`'s fixed `leading-[44px]` pushed
  "Home" outside its pill on a phone. Copy lives in `src/lib/fallback-copy.ts`, deliberately separate
  from `src/lib/i18n.ts`: these screens must render when the rest of the app is broken, so they must
  not pull in the 11k-line dictionary chunk. **`/offline` stays trilingual** — the service worker
  serves it from cache with no network, no session, and no server render.
- **Root 404 (2026-10-23)**: `src/app/not-found.tsx` covers unknown URLs outside `/mobile` and `notFound()` from `/admin`
  detail pages (before, Next's English default 404 showed). Same copy table (`src/lib/fallback-copy.ts`) and look as the
  mobile 404; language = session → `stayops_locale` cookie → Accept-Language (same order as the root layout's `<html lang>`);
  「home」 goes to `/`, which re-routes by device. `/offline` now also sets the tab title in the device language.
- **Error / 404 / unavailable one shape (2026-11-26)**: `src/components/fallback-screen.tsx` (`FallbackScreen`, server-safe) is shared by `not-found.tsx` (root + `/mobile`), `/mobile/error.tsx`, `/admin/error.tsx` and `/mobile/unavailable` — centred 340px column on every width (fold / tablet too), 64px icon radius 16, title 20/600 balance, body 14/1.6 keep-all (ko), primary = full-width h-12 radius-14 button, secondary = 44px text link; own `active:scale-[0.97]` 160ms (opted out of the global press rule by its `active:` class). `AppErrorScreen` matches. Copy (`fallback-copy.ts`) equals `dictionary.appShell` (ko 문제가 생겼어요 / 다시 시도 / 홈으로 · ja 再試行 / ホームへ · en Try again / Go to home; guarded by `fallback-copy.test.ts`). 404 locale now comes from `resolveRequestLocale()` (`src/lib/request-locale.ts`), the same helper as `<html lang>`. Login blocked-account buttons stack vertically; the divider before the role label is gone.
- **Error / 404 / offline screens (2026-06-22)**: `/mobile` has branded trilingual `error.tsx` (retry/home) and `not-found.tsx` (deep-links to deleted records); `/offline` (SW fallback) auto-reloads when back online. The service worker reloads the client once on `controllerchange` after a deploy so users aren't stranded on the old shell. Keyboard focus uses a global `:focus-visible` outline (restored after the tap-highlight removal); `animate-spin` honors reduced-motion.
- **Scroll restoration keying (2026-06-22)**: restoration is keyed by the full URL (path + query) via `window.location`, since list screens vary content by query (`?view=`/`?month=`) on one pathname.
- **In-app photo viewing**: mobile photo attachments open in the shared `ImageLightbox` (`src/components/shell/image-lightbox.tsx`, via `LightboxThumbs`), **not** `target="_blank"` — a new tab ejects the installed standalone app into Safari. New image surfaces must reuse the lightbox. Genuine external destinations (maps, shopping links, mailto/tel) intentionally still leave the app.
- **Route loading**: ~~ivory skeleton~~ → 2026-10-14 공용 로더 → **2026-10-21 로딩 자리 셸**(위 「로딩 자리 셸」).
- **PWA install / icons / offline (2026-06-22)**: `public/manifest.webmanifest` has a full icon set (`/icons/icon-192`, `icon-512`, `maskable-512`), `id`/`scope` `/`, and `start_url: /mobile`; `layout.tsx` `metadata.icons` adds the iOS `apple-touch-icon` plus a `/favicon.ico` (Safari bookmark/tab icon). A conservative service worker (`public/sw.js`, registered prod-only by `ServiceWorkerRegister` in `layout.tsx`) makes the app installable on Android and serves an `/offline` fallback; navigations stay **network-first** (no stale HTML/RSC), only content-hashed static assets are cached. Bump `CACHE` in `sw.js` to invalidate static cache on deploy. **Dev kill switch (2026-09-28)**: under `next dev`, `next.config.ts` rewrites `/sw.js` (`beforeFiles`) to `public/sw-dev-reset.js`, which clears every cache, unregisters itself and reloads open tabs — so a prod SW left on `localhost:3000` from an earlier `npm start` can no longer serve stale chunks to the dev server (symptom: infinite loading after deleting `.next`, fine in incognito). Production still serves the real `public/sw.js`.
- **App icon (2026-10-09 — "folded linen" mark, replaces the 2026-06-23 grey "open door")**: lavender `#EFE7FF` square with three stacked rounded bars in violet tones. Defined as vector in `scripts/dev/generate-app-icons.mjs` (`BG` / `MARK`, also written to `public/brand/logo.svg`), which regenerates `icon-192` / `icon-512` (rounded, transparent corners), `maskable-512` (full bleed, mark in safe zone), `apple-touch-icon` (180, opaque), `favicon.ico` (16/32/48), the link-preview image `src/app/opengraph-image.png` (1200×630 — og:image for KakaoTalk/Slack cards, added 2026-10-16 after KakaoTalk kept showing the old grey door; `layout.tsx` also sets `openGraph` title/description) and the native app icons; then `node scripts/gen-splash.mjs` for the iOS PWA splash images. In-app uses (launch splash, offline / 404 / error screens, admin sidebar mark, login brand mark) all read `/icons/icon-192.png`. (The navy "S" `generate-pwa-icons.mjs` flow stays retired.)
- **Launch splash (2026-06-23, tuned 2026-07-17)**: `SplashScreen` (`src/components/pwa/splash-screen.tsx`, mounted in `layout.tsx`) shows the app icon centered on the white canvas (`#ffffff` — 2026-06-23 당시 ivory, 화이트 리디자인 뒤 흰색) — with the **"Foldy" wordmark** (shared `.wordmark` serif-italic) near the bottom center above the safe-area inset — only **briefly** on a real launch / refresh / standalone cold-start. The current timing is **~160ms hold + ~180ms fade** (previously ~850ms + ~420ms, which made cold launch feel sluggish on iPhone home-screen installs). It is server-rendered so it is visible at first paint with no blank flash, and it is now **non-interactive** (`pointer-events: none`) so it never blocks early touches while fading. `splash-pop` keyframe (icon scale-in) lives in `globals.css` and is neutralized under `prefers-reduced-motion`.
  - **Stuck-splash guard (2026-10-09)**: the splash only closes once React hydrates. Right after a deploy the service worker may serve the cached (stale) document whose `/_next/static` chunks no longer exist → no hydration → Safari stayed on the icon screen until a manual refresh. Two layers now: (1) `STALE_CHUNK_RECOVERY_SCRIPT` (`src/lib/stale-chunk-recovery.ts`, inline in `<head>`) catches a failed Next chunk load and reopens the page once with `?__fresh=` (misses the SW cache → fresh document), then strips the param before the app reads the URL; 10-second loop guard. (2) CSS `splash-failsafe` in `globals.css` hides `[data-splash]` after 2.5s even without JS.
- **Home cold-start query trimming (2026-07-17)**: `/mobile` no longer does an extra `getOnboardingState()` round-trip after middleware has already gated unauthenticated users; the page now relies on `getCurrentAppSession()` only and sends missing/incomplete sessions straight to `/onboarding`. The home also fetches only the **latest important announcement** instead of the full published-announcement list with author/comment metadata, and its initial shell badges are trimmed to the **notification count only** so the installed PWA's first home render does not wait on the full advisory badge fan-out.
- **Side menu**: [2A](sidebar-2a.md). The menu sits behind the page on a white surface. The header and tabs travel with the page. The dim layer covers only the page, keeping the top safe area white. Check the top seam in iOS Safari and standalone mode on a real device.
  - Open from the menu button. The drawer is `min(79%, 306px)` on phones and 306px on foldables. The page scales to 93% or 96% respectively. Tap the exposed page, swipe left or press Escape to close.
  - `MobileMenuPanel` shares one accordion layout with the expanded tablet sidebar. The search button reveals a 16px input. Results include authorized destinations, short labels and section tabs across ko, ja and en.
  - The profile button opens personal details, account settings, company switching when available and sign-out. The log requires `activity_log.view`. The bug report link stays in the footer.
- **Bottom navigation**: a bottom-attached `bg-surface` bar (`.tabbar` in `src/app/globals.css`) with rounded top corners (`border-radius: 22px 22px 0 0`) and a soft top shadow. Layout is four tabs split 2 / 2 around a raised central FAB. Active color `var(--primary)`, inactive `var(--muted-foreground)`. The bottom bar renders the user's customized tabs via `resolveBottomNavItems(session.user.bottomNavTabs)`, split left/right around the center FAB. The 54px lavender circle opens quick actions. **편집 시트 — 화이트 리디자인(2026-10-15, 시안 TabEdit-Phone)**: 본문은 `TabEditor`(`src/components/shell/tab-editor.tsx`, 스타일 `mobile-menu.css`). 머리(끌어내림 자리) = 제목 「하단 탭 편집」(`common.tabEditTitle`) + 「최대 4개 · 끌어서 순서를 바꾸고 「−」로 빼요」(`common.tabEditSub`). 위 **지금 탭** 줄(옅은 보라 #faf8ff 판, 4칸) — 타일을 **옆으로 끌면 순서가 바뀌고**(포인터, 6px 넘게 움직이면 시작 · 칸을 넘을 때마다 햅틱; 줄에 `data-swipe-back="off"` · `touch-action: none`), 오른쪽 위 **흰 「−」 동그라미**(흰 바탕 · 옅은 테두리 · 그림자 · 진한 빼기, 손가락 자리 44px)를 누르면 타일이 줄어들며 사라진다(180ms). 마지막 하나는 「−」가 없다. 아래 **더할 수 있는 기능**(`common.tabEditAddable`) 4열 격자 — 누르면 탭 끝에 들어가며 톡 튀어나온다(되돌아온 타일도 같다). 4개가 차면 격자가 흐려지고 안내가 `common.bottomBarFull` 로 바뀐다. 맨 아래 전폭 보라 「완료」(`common.tabEditDone`) = 시트 닫기. 아이콘은 사이드 메뉴와 같은 `item.icon`(lucide), 이름은 탭과 같은 짧은 이름. 예전 2열 체크 타일(`.add-tile`)은 이 시트에서 안 쓴다. Edits (추가 · 빼기 · **순서**) persist to `profiles.bottom_nav_tabs` on close (any close path — 완료 · 끌어내림 · 바깥 탭 · Esc), same as before. `env(safe-area-inset-bottom)` padding handles the iOS home indicator.
- **Accessibility**: the `title` prop on `MobileShell` is used as `aria-label` on `<main>`. It is not rendered visually in the header. Page content provides its own visual hierarchy.
- **Appearance prop**: `appearance` remains accepted for compatibility but currently does not change shell visuals. Do not rely on it for page tinting.
- `ModeSwitcher` (file removed 2026-11-25) is not part of the shell header. The notification `Bell` is part of the current header; there is no theme switcher because the app is light-mode-only.
- **Browser chrome tint (theme-color)**: iOS Safari status bar / URL toolbar are tinted via `viewport.themeColor` in `src/app/layout.tsx`. It is declared for **both** `light` and `dark` schemes with the **same ivory `#f7f4ee`** (→ 화이트 리디자인 뒤 지금은 둘 다 흰색 `#ffffff` — `layout.tsx:118-119`), so that the top status bar and bottom URL toolbar stay unified with the app's ivory (지금은 white) chrome even when iOS is in dark mode (a single themeColor is ignored in dark mode, falling back to black system chrome). This forces the light design in both schemes and is not a design change. safe-area handling in `mobile-shell.tsx` is unaffected. (In-app browsers like KakaoTalk/Instagram ignore theme-color and are out of scope.)
- **Color scheme lock (2026-06-22)**: `viewport.colorScheme = "light"` in `src/app/layout.tsx` (renders as `<meta name="color-scheme" content="light">`). Without this, iOS Safari in OS dark mode treats the page as dark-mode-capable and paints the canvas + system chrome dark — even when `themeColor` is set to ivory (지금은 흰색) — which became most visible after the sidebar opened (the dim scrim made Safari's chrome sampling commit to black for the status bar + URL toolbar). Locking the page to the light scheme suppresses the dark-mode fallback so the ivory chrome holds in both light and dark device modes, with or without the sidebar scrim. Not a design change — the app's surfaces remain identical.
- **PWA manifest chrome (2026-06-22)**: `public/manifest.webmanifest` `theme_color` / `background_color` were stale pre-rebrand values (`theme_color: #00796f` teal, `background_color: #fbfcfc` near-white). Both corrected to ivory `#f7f4ee` to match the `viewport.themeColor` and the ivory canvas (→ 화이트 리디자인 뒤 지금은 둘 다 `#ffffff` — `public/manifest.webmanifest:9-10`). In **installed / standalone** PWA mode (Add to Home Screen) the manifest — not the in-page meta — drives the OS status-bar tint and the launch splash background, so the stale teal would have surfaced there. The teal value also violated the "teal/green retired" brand rule. **Note:** in regular in-browser Safari (URL bar visible) the system chrome is governed by the in-page `themeColor` + `colorScheme` meta above, not the manifest; the manifest only takes effect once the app is installed to the home screen.
- **Root (`html`) background — standalone safe-area black bands (2026-06-22)**: `src/app/globals.css` now paints the ivory `--background` (→ 지금은 흰색 `#ffffff`, `globals.css:82-83`) on **both `html` and `body`** (previously only `body`). In an installed/standalone iOS PWA the region behind the status bar / notch — and any safe-area or overscroll band — exposes the **root `<html>` element's** background; with no background on `<html>` iOS painted those bands **black**, most visibly when the sidebar opened and the layout repainted (and on the attendance/standalone screens). Painting `<html>` ivory removes the black bands. `apple-mobile-web-app-status-bar-style` stays `"default"` (dark text on light) — correct for a light app; `black-translucent` is intentionally **not** used (it would force invisible white status-bar text on ivory). Not a design change; the visible canvas was already this ivory.

### Capability-gated menu items — 판매 캘린더 (2026-10-01)

- 사이드 메뉴 항목은 `capability` 를 가질 수 있다. `canSeeNavItem(item, session.capabilities)`
  (`src/config/navigation.ts`)가 **사이드 메뉴 · 하단 탭 · 하단 탭 편집 후보** 세 곳을 모두 거른다 — 권한이 없으면
  메뉴가 아예 안 보이고, 예전에 탭으로 골라 둔 항목도 탭 바에서 빠진다(접근 자체는 페이지가 서버에서 다시 막는다).
- **넓은 화면 — 레일 · 사이드바(2026-10-05, 01번 결정 로그 「태블릿 · 펼친 폴드 = 네이티브 적응형」, 시안 6b · 6c)**: 폭 구간은
  `globals.css` 의 두 변형 — `fold:`(≥ 600px: 펼친 폴드 · 태블릿 세로 · 가로 폰) · `tablet:`(≥ 1000px 이면서 높이 ≥ 600px:
  태블릿 가로). **CSS 로만** 바뀐다(처음 그릴 때 폭을 몰라도 깜빡이지 않게).
  **2026-10-06 `tablet:` 을 840 → 1000 으로 올렸다(갤럭시 폴드 실측).** 펼친 폴드 가로는 841 × 673 이라 840 을 겨우 넘어 248px 사이드바 +
  태블릿 배치가 켜졌고, 본문 590px 남짓에서 홈 출근 제목이 한 글자씩 세로로 서고 청소 · 근태 · 2분할 칸이 짓눌렸다. 이제 폴드 가로는
  레일 + 폴드 배치, 아이패드 가로(1133 · 1180 · 1366)만 태블릿 배치. JS 판정(`TABLET_QUERY`)과 화면 CSS 의 `@media` 도 같은 값.
  - 폰(< 600): 지금 그대로 — 430px 한 줄 · 위 머리(햄버거 · 워드마크 · 알림 · 내 정보, 스크롤하면 숨음) · 하단 탭 바 + 가운데 실행.
  - `fold:`: 셸이 폭 전부. **하단 탭 바 · 위 머리를 숨기고 왼쪽 레일**(`MobileSideNav`, 78px): 햄버거(전체 메뉴 서랍 —
    왼쪽 306px + 본문 이동) · 편집 버튼(하단 탭 편집 시트) · **하단 탭에서 고른 탭**(아이콘 + 짧은 이름 · 갯수) ·
    알림(갯수) · 내 정보(이름 첫 글자). 키 낮은 가로 폰에서는 레일이 세로로 넘어간다. 스크롤해도 크롬을 숨기지 않는다.
  - `tablet:`: 레일 대신 **펼칠 수 있는 사이드바**(248px): 워드마크 · 알림 · 접기 버튼, 전체 메뉴(갯수 — 알림 · 요청은 빨강) + 운영 관리자
    구역, 아래 로그 · 문의와 버그 신고 · 프로필. 첫 진입과 새로고침 시 접힌 레일로 시작한다. 이전 기기 설정은 읽지 않는다.
    레일 위 펼치기 버튼 또는 묶음 아이콘으로 되돌린다.
  - 본문: 아직 넓은 화면용으로 다듬지 않은 화면은 **가운데 760px 한 줄**(`fold:max-w-[760px]`) — 폰 화면이 끝없이 늘어나지
    않게. `wide` 를 켠 화면(판매 캘린더 · 홈)은 폭 전부를 쓰고 스스로 배치한다(홈 = 2열/3열 — `home-screen.css` `.hm__grid`).
    **홈 정렬(2026-10-06, 아이패드 실기기 지적 「수평이 안 맞는다」)**: 칸마다 제목이 같은 높이에서 시작하고 같은 줄 카드는 윗선 · 아랫선이
    같다. 태블릿 가로 = 공지(있을 때만) 한 줄 → 「근태(출근) · 오늘 체크인/아웃 · 오늘 기록」 → 「빠른 실행 · 진행 중 작업」. 출근 카드에도
    넓은 화면에서만 칸 제목(`.hm__wide-only` — 근태)을 단다. 같은 줄 카드는 늘려 높이를 맞추고(체크인/아웃 카드는 숫자 · 이름을 아래로),
    오늘 기록만 내용 높이. 폴드 2열도 같은 규칙.
  - 판매 캘린더는 탭 바가 숨으면(`getClientRects()` 가 비면) 창 바닥까지 격자를 늘린다.
  - 판매 캘린더 「예약 표시」(2026-11-26)는 `BottomSheet` 시트(`mobile-ops-status-filter-sheet.tsx`, 48px 줄 · 태블릿 가운데 카드), 예약 시트 숙박 칸 아래 「손님 메시지」 칸(16px 입력 · 48px 보내기). 33 「예약 표시 — 상태 필터」.
  - 문구 `common.collapseMenu` · `expandMenu`(ko/ja/en).
- **화면별 넓은 화면 대응 현황(2026-10-05 — 「모든 화면은 폴드 · 태블릿 대응」 결정, `01-decision-log.md`)**. 셸의 가운데 760px 는
  미적응 화면의 비상 처리이지 대응이 아니다. 새 화면은 이 표에 넣고 세 폭(폰 · 폴드 · 태블릿 가로)을 확인한다.

  | 상태 | 화면 |
  | --- | --- |
  | ✅ 전체 화면(셸 없음) | **직원 통화 받기**(레이아웃 호스트, 2026-11-06: 폰 · 폴드 받기 화면 여백이 `fold:` 로 넓어짐, 통화는 전체 영상 + 아래 조작, 태블릿은 `tablet:` 로 영상을 잘리지 않게 맞추고 예약은 가운데 카드 시트) |
  | ✅ 전체 화면(셸 없음) | **재류카드 · 마이넘버 카드 등록** `/account/id-card`(2026-10-23: 폰 한 단 · 폴드 확인 화면 사진 \| 칸 2열 · 태블릿 촬영 화면 오른쪽 단계 칸 — `41-residence-card-workflow.md` §10) |
  | ✅ 폭 전부(`wide`) | **청소 현황판** `/mobile/cleaning`(배정 담당, 2026-10-28: 폰 한 단 + 바닥 시트 · 폴드 건물 2열 + 시트 · 태블릿 가로 오른쪽 380px 칸에서 담당 넣기 — `07-cleaning-workflow.md`) · 홈 `/mobile` · 판매 캘린더 `/mobile/ops/calendar` · **예약 캘린더** `/mobile/calendar`(격자는 날짜 칸 고정 폭이라 넓을수록 더 많은 날, 목록 = 체크인 · 체크아웃 · 숙박 중 폴드 2열 · 태블릿 3열, 건물 정보 카드 2/3열) · **게시판 신고 처리** `/mobile/board/reports`(묶음 줄 폰 1 · 폴드 2 · 태블릿 3열, 2026-10-06 · 화이트 2026-10-15) · **내 시프트** `/mobile/shift` · **사람별 시프트**(관리자) `/mobile/users/[id]/shift`(폰 시트 · 폴드 달력 아래 · 태블릿 오른쪽 칸, 2026-10-23) · **오늘 내 방** `/mobile/shift/today`(2026-10-21: 폰 한 단 · 폴드 가운데 600px · 태블릿 가로는 달력/목록 + 오른쪽 380px 옅은 회색 칸(다가오는 일정 · 고른 날 · 고른 방), 칸 사이 세로줄 없음 · 2026-10-22 HIG 다듬기 — 폰은 「청소 시작」이 탭 바 위 sticky — `37-cleaning-shift-assignment.md`) |
  | ✅ 목록 → 상세 2분할(`split` + `SplitList`) | **손님 메시지** `/mobile/messages`(2026-11-13, 문서 47 §5-4: 폰 · 폴드 목록 → `/mobile/messages/[id]` 대화 · 탭바 유지 · 답장 칸은 아래에 붙음(이 화면만 셸 본문 아래 여백을 폰 `--tabbar-h + 12px` · 폴드 · 칸 0 으로 줄이고 sticky `bottom: 0`) · 예약 정보 `BottomSheet`(2026-11-24: 예약 줄 아래 「출입 번호」 — Q9 권한(`canSeeStaffCodes`)인 사람만, 누를 때 서버 액션으로 받고 시트를 닫으면 사라짐 · 대화 · 건물 · 방이 바뀌면 다시 숨김, 47 §5-14) · 태블릿 가로는 `SplitList` 칸 안 대화, 칸에서 처리 끝 · 나중에 → 왼쪽 줄 접힘 · 칸 고른 줄은 옅은 보라 바탕(공용 테두리 대신) — 화면 확인 폰 · 폴드 · 태블릿 × ko/ja/en 2026-11-13 로컬 QA. 3 · 4단계: 답장 칸 도구 줄 맨 앞 「정해 둔 문구」 · 「건물 정보」 → 공용 `BottomSheet`(누르면 커서 자리에 넣고 시트 닫힘, 도구 줄은 가로로 넘김) · 목록 머리 「받는 통로 멈춤」 줄(관리 권한, 멈췄을 때만) — 47 §5-5. 5단계: 예약 정보 시트 아래 「보낼 자동 안내」 목록(읽기만 — 규칙 · 멈추기는 PC) — 47 §5-6. **과거 답장 후보** `/mobile/messages/candidates`(2026-11-19, 49 §9-7): 폰 목록 → 상세(`?id=` · `?b=`), 폴드 · 태블릿은 `SplitList` 없이 스스로 목록 | 상세(`wide`, 첫 후보 자동 선택) — `split-pane.ts` 메시지 패턴에서 이 경로를 뺌, 폰 아래 버튼 줄은 탭 바 밑에 깔고 가운데 버튼 위에 섬 · 글 쓸 땐 숨김, 상세 바로 열기 뒤로 = 목록, 마지막 후보를 끝내면 `history.back()` 으로 목록(밑 칸이 목록일 때 — [목록, 목록] 안 남김), 결정을 기다리는 사이 뒤로 가면 확인 뒤에도 상세로 덮지 않음, 폴드 · 태블릿 상세 버튼 줄은 화면 아래에 붙음(sticky), 화면 확인 폰 390 · 폴드 720 · 태블릿 1180 × ko/ja(+ 폰 en)) · 할 일(+ 프로젝트 — **2026-10-15 화이트 리디자인**: 오늘 · 내일 · 관리함은 목록 \| 상세 칸, 고른 줄 옅은 보라 · 목록과 칸 사이 세로줄 없음. 완료 · 지시 · 프로젝트 · 캘린더는 칸이 비어 있으면 넓게(최대 720 · 캘린더는 달력 \| 고른 날 목록), 줄을 눌러 칸이 열리면 2분할로 — `18-todo-task-workflow.md` 「화이트 리디자인 — 모바일」. 할 일 상세 · 새 할 일 · 수정을 화면으로 열면(폴드 · 태블릿에서 칸 밖, 2026-10-29) 버그 · 제안함처럼 가운데 540px 한 줄) · 요청(+ 처리 끝난 분실물) · 컴플레인 · 공지 · 게시판 · **제안함**(2026-10-15 화이트 리디자인: 목록 400px \| 칸, 연 줄 옅은 보라 · 세로줄 없음, 폴드는 가운데 540px 한 줄 — `22-staff-suggestions-workflow.md` 「화이트 리디자인 — 모바일」) · **버그**(2026-10-15 화이트 리디자인: 같은 방식, 새 신고 폼은 셸 안 가운데 540px — `25-bug-report-workflow.md` 「화이트 리디자인 — 모바일」) · 린넨 반품 기록 · **린넨 장부**(기록 → 칸) · **사용자 관리**(2026-10-20: 멤버 목록 \| 멤버 상세 칸, 고른 줄 옅은 보라 · 초대코드 탭은 한 단 — `17-user-profile-directory.md` 「모바일 사용자 관리」. **J5 ②(2026-12-11 · 커밋 전)**: 목록 줄 · 거르기 시트는 역할 대신 단계, 상세 `/mobile/users/[id]` 는 역할 시트 없음 · 정보 줄에 단계 · 팀 · 고용 형태(보여 주기만, 대시보드 링크 없음 · 고용 형태 줄은 `payroll.view` 가 있을 때만) · 상태 고르기는 공용 `SegmentedControl`(내용 폭 · 셸 안 15px · `activation="manual"` · 저장 중 `aria-disabled`) — 폰 · 폴드 · 태블릿 같은 `SplitList` 칸. **J5 ③(2026-12-11 · 커밋 전)** (사용자 확인 끝 2026-12-13: 모바일 시트 안 확인 · 마지막 어드민 안내 `tierLastOther` 하나 · 되돌리기 없음 · `last_owner` 는 운영자 · 동시 변경 때만): 어드민이 보면 단계 줄이 버튼(오른쪽 꺾쇠) → 공용 `BottomSheet` 에 세 단계 줄(일반 버튼 목록 — 누르면 바로 확인으로 넘어가서 radio 대신, 지금 단계는 `aria-current` · 옅은 보라 바탕 + 체크 · 이름 + 한 줄 설명 `tierSum`) → 다른 단계를 누르면 **같은 시트가 확인으로 바뀜**(「{이름} 님을 {단계}로 바꿀까요?」 · 생기는/없어지는 기능 앞 3개 + 외 n개 · 「{단계}로 바꾸기」 보라 버튼 · 아래 「그대로 두기」). 시트가 다 닫힌 뒤 보낸다. 되돌리기 토스트 없음(결정 7) — 성공은 `done` 토스트 + success 햅틱(서버 ok 뒤에만). 단계 줄 버튼 이름은 「단계 + 지금 값」, 잠금이면 안내 문단을 `aria-describedby` 로. 충돌(stale)은 머리 아래 노란 알림 줄(`role=status` 자리는 늘 두고 글만 채움) 「다른 사람이 먼저 … 바꿨어요」 + 다시 읽기. 내 단계 · 마지막 어드민은 줄이 잠금(자물쇠 · 누르면 warning 햅틱) + 아래 안내(마지막 어드민 = 「다른 사람을」 → `/mobile/users`, 본인이 마지막 어드민 = 「멤버 초대」 → `/mobile/users/invites`). 매니저 · 스태프에게는 글자만. **J5 ④(2026-12-13 · 커밋 전)**: 상세의 사람별 권한 스위치 · 기한 시트를 빼고 활동 이력 위 「권한 보기 · {단계} 단계 ›」 링크 → 새 화면 `/mobile/users/[id]/permissions`(같은 문 `requireMobileUserManagement` · 같은 회사 사람 아니면 404 · `loading.tsx` 공용 셸) = 대시보드와 같은 공용 `TierPermissionTable`(단계 `SegmentedControl` 꽉 채움(`kind="tabs"` + 표 `tabpanel`) · 「쓸 수 있는 것만 보기」 · 묶음 숫자 · 「쓸 수 있음 / 쓸 수 없음」, 회사가 끈 기능 줄 숨김 — 05-admin 「J5 ④」). 폰 · 폴드는 새 화면(스와이프 뒤로 — `MOBILE_SCREENS` 에 추가), 태블릿(`TABLET_QUERY` = 폭 ≥1000 · 높이 ≥600)은 `SplitList` 칸 안에서 바뀜 — `split-pane.ts` users 패턴이 `/[id]/permissions` 도 상세로 본다(`invites` · `documents` 아래 주소 · `/shift` 는 아님). 칸 안에는 스와이프 뒤로가 없어 **칸 안(`html[data-pane]`)에서만** 위에 「‹ 사람 정보로 돌아가기」(`tpvBack`) 링크가 보이고 상세로 `replace` 이동한다 — 칸 밖에서는 CSS 로 숨김(뒤로 버튼 금지 규칙은 그대로, 고치기 1차 2026-12-13)) · **직원 서류**(2026-10-26: `/mobile/users/documents` 목록 \| 확인 칸 · 대신 올리기 폼, 패턴 `staffDocs`, 폰 탭 이름 「서류」 · 폴드는 화면 이동 + 올리기 폼 두 단 — `41-residence-card-workflow.md` 「R4 구현」) · **알림**(알림이 가리키는 상세를 칸에 — `SPLIT_DETAIL_PATTERNS.notifications` = 위 상세 주소 전부, `useSplitPush`. **2026-10-15 화이트 리디자인**: 목록 400px \| 칸, 연 줄 옅은 보라 · 세로줄 없음 · 태블릿에선 밀기 없음, 폴드는 가운데 540px 한 줄 — `14-notification-design.md` 「알림 화면 — 화이트 리디자인」) |
  | ✅ 칸 직접(`split` + `useIsTablet`) | **룸 링크**(2026-10-15 화이트 리디자인: 태블릿 가로 건물 목록 \| 객실 \| 상세 칸, 폴드는 폰과 같은 한 줄 540px) · **청소 기록**(기록 \| 상세 칸, 폴드는 날짜 묶음 2열) · **근무 기록**(2026-10-13 리디자인: 태블릿 가로 달력 \| 월 기록, 상세는 시트 · 폴드는 한 줄) · **직원 목록**(2026-10-14 리디자인: 태블릿 가로 목록 \| 프로필 칸, 폴드는 한 줄에 번호까지) · **예약 캘린더 리스트 · 지도**(2026-10-14 리디자인: 태블릿 가로 목록 \| 예약 상세 / 건물 \| 출입 정보) |
  | ✅ 두 칸 배치(`split` + 화면 CSS) | **가동률** `/mobile/ops/occupancy`(2026-10-15: 태블릿 링 · 앞으로 3달 \| 건물별 + 아래 월별 추이, 폴드 540px 한 줄) · **매출** `/mobile/ops/revenue`(2026-10-15: 태블릿 총매출 · 숫자 · 채널 \| 건물별 + 아래 월별 매출 15칸, 폴드 540px 한 줄 · 월별 9칸, 폰 7칸) · **자동화** `/mobile/ops/automation`(2026-10-15: 태블릿 오늘 발송 + 목록 330px \| 상세 직접 그림, 폴드 540px 한 줄 · 목록 → 상세 `?job=`) · **근태 홈**(2026-10-19: 태블릿 제목 아래 링 · 출퇴근 \| 바로가기 · 오늘 기록 두 칸 같은 폭, 폴드 520px) · **급여**(태블릿: 급여 카드 · 구간 \| 일별 표) · **급여 준비**(관리자) `/mobile/payroll`(2026-10-25, 알바 급여 P3: 폰 한 줄 목록 → 하단 시트 · 폴드 표(이름 · 시간 · 총지급 · 실수령) → 같은 시트 · 태블릿 가로 목록 \| 사람 칸(시트 없음) — `39-part-time-payroll-automation-plan.md` §5-A. P5(2026-10-26) 결재 · 지급: 폰 맨 위 「결재할 급여」 카드 → `?view=approve`, 폴드 표 + 아래 막대, 태블릿 확인표 \| 320px 결재 칸 · 지급 현금 \| 이체 두 단 — 39 「P5 구현」) · **휴가 달력**(태블릿: 달력 \| 휴가 목록) |
  | ✅ 카드 여러 열(`split`) | **청소**(줄 목록 — 폴드 = 청소 목록 \| 셋팅 목록 + 오늘 기록 2열 · 태블릿 = 3열, 진행 중 링은 태블릿에서 링 \| 버튼, 2026-10-13 화이트) · **린넨 반품 건물 고르기**(폰 2 · 폴드 3 · 태블릿 4열) · **출근자 명단**(출근 중 · 퇴근 완료 섹션 나란히) |
  | ✅ 한 칼럼이 맞는 화면 | 위 목록들의 상세 · 새로 만들기 · 수정 화면(태블릿에선 2분할 칸 안에 열림 — **게시판 글쓰기 · 수정**은 2026-10-15부터 셸 안 560px 가운데 폼), 근태 찍기 · 정정 · 휴가 신청 흐름(2026-11-11 근태 점검 2차: 정정 제출 · 18:30 안내의 연결 실패 문구 한 줄 추가 — 배치는 그대로, 폰 · 폴드 · 태블릿 같은 한 칼럼), **교통비**(청구서 한 장 — 문서형이라 가운데 문서 폭이 맞다) · **계정** `/account?mode=mobile`(2026-10-15 화이트 리디자인: 묶음 줄 한 칼럼, 폴드 · 태블릿 가운데 540px — `17-user-profile-directory.md` 「계정 화면 — 화이트 리디자인(모바일)」) |
  | ⬜ 적용 필요 | — (2026-10-05 기준 없음. 새 화면은 이 표에 넣는다) |

  **아이패드 실측 점검(2026-10-06)** — 24개 화면을 가로 1180×820 · 세로 820×1180 로 찍어 고친 것: 룸 링크 가로(사이드바 때문에 가운데
  칸이 좁아 객실 카드가 깨짐 → 세 칸 폭 176 · 1fr · 320–380, 객실은 칸 폭에 맞춰 1~2열, Booking 줄 줄바꿈) · 홈(한국어 어절 단위 줄바꿈
  `:lang(ko) word-break: keep-all`) · 예약 캘린더 건물 고르기(모형·목록, 선택기 폭에 따라 2~4열) · 청소 기록 · 근태 기록(상세 칸이 있을 때만
  두 칸 — 기록이 없는 달에 왼쪽이 반쪽이던 것). 스크린샷은 로그인한 전용 Chrome 프로필로 찍는다(개발 서버).

  **갤럭시 폴드 실측 점검(2026-10-06)** — 접은 커버 344×882 · 펼친 세로 673×841 · 펼친 가로 841×673. 펼친 가로가 태블릿 배치로 짓눌려
  `tablet:` 을 1000 으로 올렸고(위), 커버 화면의 알림 머리 버튼(「모두 읽음」 · 「삭제」)이 한 글자씩 서던 것을 줄바꿈 금지로 고쳤다.
  **윈도 헤드리스 Chrome 은 창 폭을 500px 아래로 못 줄이고 높이를 95px 남짓 먹는다** — 정확한 크기는 같은 출처 프레임(정해진 폭 · 높이의
  `<iframe>`)에 띄워 찍고 잘라 낸다.

- **목록 → 상세 2분할(2026-10-05, 시안 7a)**: `tablet:` 에서 목록 화면은 왼쪽 목록(400px, 따로 넘어감) · 오른쪽 상세 칸이다.
  `SplitList`(`src/components/shell/split-list.tsx`)로 목록을 감싸고 `MobileShell split` 을 켠다(그 폭에서 760px 제한을 푼다).
  - 오른쪽 칸 = **그 상세 화면을 그대로** 같은 출처 프레임(`name="stayops-pane"`, 주소에 `?pane=1`)으로 띄운다 — 상세 화면 코드는
    바꾸지 않는다. 프레임 안은 「칸 모드」(`html[data-pane]` — `<head>` 의 `beforeInteractive` 스크립트가 그리기 전에 붙인다):
    레일 · 사이드바 · 위 머리 · 탭 바 · 시작 화면(스플래시) 없이 본문만(최대 760px).
    앱 스플래시(`src/app/mobile/layout.tsx` 의 `AppSplash`, 새로고침 · 화면 껐다 켬마다)도 칸 안에선 나오지 않는다(`src/lib/entry-replay.ts`).
  - 목록 안 링크가 상세 주소면 넘어가지 않고 칸에 연다. 코드로 여는 곳은 `useSplitPush()`(할 일 카드 · 프로젝트 화면 · 발주 납품 달력).
    고른 줄은 옅은 보라 바탕만(`a[data-split-active]` — `background: var(--primary-tint)`, 테두리 · 왼쪽 막대 없음, 2026-12-29). 키보드 초점은
    `a[data-split-active]:focus-visible` 의 2px `--ring` 테두리로 늘 보인다(화면별 `outline: none` 보다 우선). 칸 위 얇은 줄에 닫기 버튼 · 불러오는 동안 가는 진행 줄.
  - 칸 안에서 **서버 액션이 끝나면**(POST + `next-action` 머리 — 부트 스크립트가 감지) 부모에 알려 왼쪽 목록을 새로 읽는다.
    칸이 **상세 밖으로** 가면(삭제 후 목록 · 예약 보기 같은 다른 화면) 칸을 닫고 부모가 그 주소로 간다. 폭이 줄어 태블릿 가로가
    아니게 되면(회전) 열려 있던 상세로 넘어간다.
  - 대상과 상세 주소(`SPLIT_DETAIL_PATTERNS`, `src/lib/split-pane.ts`, 테스트 `split-pane.test.ts`): 할 일(+ 프로젝트 화면) · 요청
    (수리 · 분실물 · 발주, 처리 끝난 분실물 목록 포함) · 컴플레인(+ 리뷰) · 공지 · 게시판 · 제안함 · 버그 신고 · 린넨 반품 기록 · 사용자 관리 멤버 상세(2026-10-20) · 직원 서류 한 사람(2026-10-26).
    새로 만들기 · 하위 목록은 칸에 열지 않는다. 폰 · 폴드에서는 아무것도 바뀌지 않는다.
  - **상세가 따로 주소가 없는 화면은 칸을 직접 그린다** — 룸 링크(`/mobile/ops/room-links`, 2026-10-05): `split` 을 켜고
    `useIsTablet()` 으로 시트 대신 오른쪽 상세 칸(대시보드 1b 와 같은 3열 — 건물 목록 · 객실 · 상세). `35-room-links.md` → 「모바일」.
  - 문구 `common.splitEmpty`(빈 칸 안내) · `common.close`(ko/ja/en).
- **아이패드 = 모바일 앱(2026-10-05)**: 아이패드 사파리는 Mac 으로 알려 서버가 PC 로 본다. `TouchTabletDetect`(루트 레이아웃)가
  「터치 되는 Mac」(`maxTouchPoints > 1`)을 알아보고 쿠키 `stayops_touch_tablet=1`(1년)을 심고, PC 쪽 화면(`/` · 로그인 · `/admin`)에
  있었으면 한 번 다시 부른다. `getDeviceSurface` 가 쿠키를 보고 모바일로 판정 — 미들웨어가 `/admin` 대신 `/mobile` 로 보낸다.
  진짜 Mac 은 `maxTouchPoints` 가 0. 테스트 `mobile-device.test.ts`.
- **BottomSheet — 키 낮은 화면(2026-10-02)**: 높이 560px 아래(가로 모드)면 폭 600px · 최대 높이 94dvh 로 넓힌다
  (`[@media(max-height:560px)]` — 시트마다 준 max-h 보다 우선).
- **BottomSheet — 넓은 화면(2026-10-05)**: `fold:` 폭 560px(바닥에서 올라옴). `tablet:` 은 **가운데 카드**(아이패드 양식 시트) —
  네 모서리 둥글게 · 그림자 · 최대 높이 86dvh, 아래에서 40px 만 올라오며 나타난다. 끌어 닫기 · 스크림 · Esc 는 그대로.
  - **예외 — 출근 QR 결과(화이트 리디자인 시안, 2026-10-09 사용자 결정, 구현 전)**: 카메라 화면 위의 「출근했어요」 결과는
    `tablet:` 에서도 가운데 카드가 아니라 **바닥에서 올라오는 시트**(폭 560px)로 띄운다 — 가운데 카드가 QR 틀을 가리기 때문.
  - **예외 — 약관 보기(2026-10-09 사용자 결정, 구현)**: 로그인 · 가입의 이용약관 · 개인정보 처리방침은 그 자리에서 시트로 열고, `tablet:` 에서도
    바닥 시트다. **PC(≥ 1200px)만 가운데 팝업**(닫기 X · 「새 창에서 보기」). `BottomSheet` 의 `tabletLayout="bottom"` 으로 켠다
    (`src/components/legal/legal-overlay.tsx`). 출근 QR 결과도 구현할 때 같은 옵션을 쓴다.
- **운영 관리자는 별도 구역이다**(2026-10-01 사용자 지시 — 「일반 사이드바에 넣으면 안 된다, 대시보드처럼 구분」).
  `mobileOpsAdminNavigation`(`src/config/navigation.ts`)은 `mobileSidebarNavigation` 과 **다른 목록**이고, 사이드 메뉴
  아래쪽에 구분선 + 제목(`admin.console.navGroupOpsAdmin` — 운영 관리자 / 運営管理者 / Revenue Ops)을 단 구역으로 그린다.
  데스크톱 사이드바가 「운영 관리자」 묶음을 맨 아래 따로 두는 것(`adminNavGroupOf` → `ops`)과 같은 규칙이다.
  **하단 탭 편집 후보에는 넣는다**(2026-10-02 사용자 지시로 변경 — 예전엔 뺐다): `customizableBottomNavItems` = 일반 메뉴
  + 운영 관리자 구역(후보 맨 뒤). 탭 라벨은 축약형 `opsCalendarShort`(판매 / 販売 / Sales). 셸의 `canSeeMobileNavItem` 이
  사이드 구역 · 하단 탭 · 편집 후보 세 곳을 같은 조건으로 거른다. 권한이 없으면 구역째 안 보인다.
  **관리자 웹 역할(`canAccessAdminWeb`)도 함께 본다**(2026-10-01) — 페이지가 `ops_admin.access` + 관리자 웹 역할을
  둘 다 요구하므로(쓰기 액션이 `requireAdminSession` 을 거친다), 키만 개별 부여받은 현장 역할에게 메뉴를 보여 주면
  눌러도 홈으로 튕겼다. 메뉴와 페이지가 같은 두 조건을 쓴다(`mobile-shell.tsx`). 이 추가 조건은 **판매 캘린더 · 가동률 · 매출 · 자동화에만** 건다
  (`isMobileOpsAdminNavItem` = `MOBILE_ADMIN_WEB_ONLY_IDS`) — 룸 링크는 보기 · 복사뿐이라 권한 키만 있으면 현장 역할도 연다.
- **가동률** `ops-occupancy` → `/mobile/ops/occupancy`(`ops_admin.access` + 관리자 웹 역할, 2026-10-15). 구역 맨 앞(가동률 · 판매
  캘린더 · 룸 링크 — 시안 순서), 아이콘 `ChartPie`, 라벨은 짧아 축약형 없음(가동률 / 稼働率 / Occupancy). 데스크톱 가동률 페이지가 관리자
  웹 역할을 요구하므로 `MOBILE_ADMIN_WEB_ONLY_IDS` 에도 넣었다. 화면 계약은 `34-metrics-and-automation.md` → 「모바일 가동률」.
- **급여 준비** `payroll` → `/mobile/payroll`(`payroll.view` 또는 `payroll.approve`(2026-10-26, 결재자도 찾게 — `orCapabilities`), 2026-10-25 알바 급여 P3). 사이드 메뉴 근태 바로 다음, 아이콘 `Wallet`, 탭 바 후보.
  기본 달은 도쿄 지난달(10월분보다 앞으로는 못 감). 손 입력 저장은 공용 액션 `src/actions/payroll-month-inputs.ts` 가 `payroll.manage` 를 다시 본다.
  화면 계약은 `39-part-time-payroll-automation-plan.md` → 「P3 구현」.
- **매출** `ops-revenue` → `/mobile/ops/revenue`(`ops_admin.access` + 관리자 웹 역할, 2026-10-15). 가동률 바로 다음(가동률 · 매출 ·
  판매 캘린더 · 룸 링크), 아이콘 `TrendingUp`(데스크톱 매출과 같다), 라벨 짧아 축약형 없음(매출 / 売上 / Revenue). 가동률과 같은 이유로
  `MOBILE_ADMIN_WEB_ONLY_IDS` 에 넣었다. 화면 계약은 `34-metrics-and-automation.md` → 「모바일 매출」.
- **자동화** `ops-automation` → `/mobile/ops/automation`(`ops_admin.access` + 관리자 웹 역할, 2026-10-15). 매출 바로 다음(가동률 · 매출 ·
  자동화 · 판매 캘린더 · 룸 링크), 아이콘 `Zap`(데스크톱 자동화와 같다), 라벨 짧아 축약형 없음(자동화 / 自動化 / Automation).
  `MOBILE_ADMIN_WEB_ONLY_IDS` 에 넣었다. 화면 계약은 `36-automation-control.md` → 「모바일 자동화」.
- 현재 항목: **판매 캘린더** `ops-calendar` → `/mobile/ops/calendar`(`ops_calendar.view` 또는 `ops_admin.access` — 2026-12-11 핫픽스, 어드민 · 매니저 단계). 데스크톱
  `/admin/ops/calendar` 의 모바일판이다 — 화면 · 입력 계약은 `33-calendar-write-features.md` → 「모바일 판매 캘린더」.
- **룸 링크** `ops-room-links` → `/mobile/ops/room-links`(`room_links.access`, 2026-10-05). 탭 라벨 축약형 `roomLinksShort`
  (룸 링크 / リンク / Links). 화면 계약은 `35-room-links.md` → 「모바일」.
- **영어 탭 축약형(2026-10-23)** — 탭 폭(~72px, 10.5px 글자)을 넘는 영어 이름만 탭 · 레일 · 서랍 자주 쓰는 칸 · 탭 편집에서 줄인다:
  `myRoomsShort`(en 「My Rooms」) · `announcementsShort`(en 「Notices」) · `directoryShort`(en 「Staff」). ko · ja 는 정식 이름과 같다
  (2026-12-07 0-H 뒤 `announcementsShort` 는 ko · ja 도 정식 이름 「공지 · 게시판」보다 짧은 「공지」 / 「お知らせ」).
  사이드 메뉴 · 화면 제목은 정식 이름 그대로(`getNavigationLabel`).
- 이 화면의 격자는 **자체 스크롤 상자**다(날짜 머리 · 객실 열 sticky). 셸 크롬은 `mobile-shell-scroll` 로 **다른 화면처럼 숨었다 나타나고**, 그 빈자리는 화면이
  채운다(탭 바의 `pointer-events-none` 을 지켜봐서 숨으면 64px 올리고 격자를 바닥까지 늘림 — 셸과 같은 곡선), 격자가 맨 위가 아닐 때는 셸의 당겨서 새로고침을 무장시키지 않는다. 칸을 고르는 동안에는 **선택 도구줄이 하단 탭 바 자리를 대신한다**(`body` 포털 z-70, 탭 바와 같은 표면 ·
  모서리 · 위치 — 사진 앱 선택 모드. X 없이 아래로 밀기 · 빈 곳 탭으로 닫는다. 셸의 탭 바 계약은 그대로이고, 선택을
  풀면 탭 바가 다시 보인다),
  편집 패널은 공용 `BottomSheet` 안에 연다(시트 계약 그대로 — X 없음 · 드래그/스크림/Esc 닫기).
- **「OTA 바로가기」(2026-12-03)** — 판매 캘린더 + 룸 링크 권한이 있고 **객실 하나만** 고르면 선택 도구줄 맨 아래에 전체 폭 48px 한 줄이 생기고,
  누르면 공용 `BottomSheet`(태블릿은 가운데 카드)로 그 객실의 Airbnb · Booking.com 링크를 연다(줄 56px, 손님 페이지는 `navigator.share`).
  객실 이름 탭은 폰 · 폴드 · 태블릿 모두 객실 축 선택이라 팝오버 대신 **세 폭 모두 같은 도구줄 + 시트**를 쓴다. 자세히는 35번.
  Booking.com 묶음은 숙소 ID 만 있어도 「관리 화면 열기」, 손님 페이지만 있으면 「관리 화면 연결」 줄 → 시트 안에서 관리 화면 주소 붙여 넣기(PC 팝오버와 같은 컴포넌트).
  예약 시트(`mobile-ops-reservation-sheet.tsx`)의 「예약」 묶음에는 채널 예약 번호 아래 「Airbnb에서 / Booking.com에서 이 예약 열기」 52px 한 줄
  (바깥 링크 아이콘, 새 탭) — 채널 예약 번호 + 권한 A + (Booking.com 은) 건물 숙소 ID 가 있을 때만, 수기 예약은 없음.

### Side-menu operational badge counts

The side-menu nav rows can show an unprocessed-work count badge. Counts are computed server-side by `getMobileNavBadges()` (`src/lib/nav-badges.ts`) and passed into `MobileShell` via the `badges` prop (keyed by nav id). Each mobile page **starts** them before its auth gate — `const navBadgesPromise = getMobileNavBadges()` right above the `getOnboardingState()` / `getCurrentAppSession()` batch — and awaits `navBadgesPromise` at the end, then renders `<MobileShell badges={navBadges} ...>` (2026-10-19 속도: the badge fan-out now overlaps the Auth-server `getUser()` round trip and the page's own data instead of running after them). The function is `cache()`d and never rejects (session errors fall back to `{}`). The announcement and board unread counts each run as **one** parallel batch: the read rows are joined to "published announcements of this org" / "non-deleted posts of this org" (`announcements!inner` / `board_posts!inner`) instead of waiting for the id list, and `getBoardHiddenFor` is request-cached (`board-moderation.ts`) so the board feed/detail and the badge share one read. Detail screens that mark an item read (announcement / board post) write the read row in `after()` and subtract that item from the badge they render, so the badge still drops the moment the screen opens.

Current count definitions (org-scoped, RLS-enforced; each fails closed to 0 so a missing table/migration never breaks the shell):

| Nav id | Counts |
|---|---|
| `cleaning` | today's (Tokyo operating date) `cleaning_sessions` with `status = in_progress` — the remaining-to-finish count; drops as each is completed |
| `requests` | unapproved `order_requests` (`status = requested`) + unprocessed `maintenance_reports` (`open`/`in_progress`) + `lost_items` (`status = registered`) registered today (Tokyo) |
| `linen-return` | today's (Tokyo) `linen_return_records` registered by anyone in the org (organization-wide shared count). 2026-12-07(0-H 3/4)부터 메뉴 줄이 없고, 「처리할 것」이 아니라 **「요청」 줄 숫자에 더하지 않는다**(`excludeFromBadge`) — 지금은 어디에도 보이지 않음 |
| `announcements` | published announcements the user has not read (`announcement_reads`); clears on read |
| `board` | org board posts not authored by the user, not hidden by report/block, without a `board_post_reads` row; clears on open. 2026-12-07(0-H)부터 메뉴 줄이 없어 셸이 「공지 · 게시판」 줄 숫자에 더한다(`mergeSectionBadges`) |
| `notifications` | unread notifications (`read_at is null`) — via `countUnreadNotifications` (placeholder, to be revisited) |
| `messages` | 손님 메시지 「답장 기다림」 대화(끝난 「나중에」 포함) — `countAwaitingConversations`, **`guest_messages.view` 가 있는 사람에게만**(없으면 0, RLS 서버 클라이언트). 2026-11-13, 47 §5-4 |

`home`, `calendar`, and `directory` intentionally show no badge.

Counts refresh on navigation and on pull-to-refresh (`router.refresh()`); these are advisory UI hints only — access control stays in RLS + server queries. Real-time updates (Supabase Realtime) are out of scope for this slice.

## Design Notes

- Bottom tabs should use clear, premium line icons from `src/config/navigation.ts`.
- Labels must fit Korean, Japanese, and English.
- Home quick actions should be large enough for field use.
- Avoid hiding maintenance/lost item/order request too deeply because these are high-frequency actions.
- Top bar, bottom tab bar, and bottom sheets are a single shared design contract. They must stay unified across features unless there is an explicit product/design decision to change them.
- The current top bar and bottom tab bar design are fixed shared surfaces and should be preserved as-is.
- Do not add per-page controls, titles, breadcrumbs, or secondary icons to the shared top chrome unless explicitly decided.
- Liquid Glass is selective: floating bottom navigation, bottom sheets, cards, chips, and overlays may use it; the global mobile background should remain solid and readable.

## 2026-06-15 Bottom Sheets — iOS-style Drag-to-Dismiss

All mobile **bottom sheets** (sheets that slide up from the bottom edge) share one drag-to-dismiss
contract so they behave like native iOS sheets.

- **Unified dismissal rule**: every bottom sheet closes either by dragging down from the sheet's upper touch area / grab-handle zone, or by tapping the empty scrim outside the sheet. Do not invent feature-specific close gestures for bottom sheets.
- **Drag zone**: the center grab handle (`mx-auto h-1 w-[38px] rounded-full`) and the sheet's top
  header area start the drag. ~~A gesture that begins inside the sheet's scrollable body does **not**
  trigger drag-dismiss~~ — **바뀜(2026-10-21, 네이티브 점검 5번):** iOS 시트처럼 **내용에서도** 끌어 닫는다.
  내용을 누른 손가락이 6px 넘게 **아래로**(가로보다 세로가 크게) 움직였고, 그 자리의 스크롤 칸이 **맨 위**(또는 스크롤 칸이 없음)이면
  시트가 손가락을 따라 내려간다(같은 문턱 · 같은 속도 판정 · 6px 만큼 튀지 않게 그 자리에서 시작). 스크롤이 내려가 있거나 위로 미는
  손짓은 그대로 내용 스크롤. 받지 않는 경우: 시트 안 입력칸에 포커스(키보드 열림 — 쓰던 내용 보호), 가로 손짓,
  `[data-sheet-drag="off"]` · `[data-swipe-back="off"]` · 슬라이더 · `touch-action: none` 요소(자기 제스처가 있는 것). 구현은
  `useSheetDragDismiss` 의 `sheetRef` 옵션(시트에 직접 붙인 touch 리스너 — 받은 뒤 `touchmove` 를 막아 목록 고무줄 · 스크롤이 같이
  움직이지 않게). `BottomSheet` 는 늘 켠다. **새 시트 규칙:** 시트 안에 세로로 끄는 자기 제스처를 만들면 `data-sheet-drag="off"`.
- **Touch target size**: the upper drag area must stay broad and easy to catch. Do not shrink it into a tiny, hard-to-grab strip.
- **Follow + dim**: while dragging, the sheet follows the finger downward (`translate3d`, clamped at 0
  — no upward drag), and the scrim dims in proportion to the drag distance.
- **Release**: dismiss when pulled past **max(80px, 25% of sheet height)** OR flicked down fast
  (at least 16px with release velocity ≥ **0.5 px/ms**). An upward flick of at least 0.5 px/ms cancels dismissal even after crossing the distance threshold. Dismiss reuses the
  sheet's existing slide-out + `onClose`, so drag, scrim tap, and Esc all share one exit path.
- **No header close (X) button**: now that drag-down (plus scrim tap / Esc) dismisses, bottom sheets
  do **not** show a top-right X close button — the slide gesture replaces it. (X icons that serve
  other roles stay: remove-member, chip clear, search clear, the long-press/select cancel, the photo
  lightbox close, and center-aligned confirm/reject dialogs.) The order action sheet keeps an X only
  on its centered confirm/reject variant, not the draggable bottom-sheet variant.
- **Touch isolation**: sheets portal to `<body>`, but React synthetic touch events still bubble
  through the React tree into the shell's pull-to-refresh / swipe-nav handlers, which would otherwise
  drag the background screen with the sheet. The hook stops touch propagation on the grab handle /
  header so only the sheet moves.
- **Reduced motion**: the drag still works, but the slide/scrim transitions follow each sheet's
  existing `motion-reduce:transition-none` opt-out.

Shared implementation: `useSheetDragDismiss` in `src/components/shell/use-sheet-drag-dismiss.ts`
(one place owns the pointer mechanics; each sheet keeps its own open/close lifecycle and just spreads
`handleProps` on the grab handle/header, tags the sheet `data-sheet`, and applies `sheetStyle` /
`scrimStyle`). Thresholds are defined as constants in that file.

Sheets covered: bottom-bar editor (`mobile-shell`), Tasks quick-add / calendar day sheet /
long-press menu (`tasks-workspace`), share picker, context picker, report sheet, project create
(`projects-board`), project members (`project-detail-view`), photo gallery (`photo-gallery`),
calendar reservation detail (`mobile-calendar-view`), and the order "처리" bottom sheet variant
(`order-action-bar`). **Excluded** (not bottom sheets): fixed action bars, the left side menu, the
photo lightbox carousel, and small anchored dropdown/popover menus. (As of 2026-06-17 the former
center-aligned confirm / delete / action / picker dialogs are NO LONGER excluded — they were all
converted to bottom sheets; see the canonical-standard section below.)

## 2026-07-31 BottomSheet — 스크림 탭 관통(ghost click) 가드

시트를 연 그 탭이 곧바로 시트를 닫아버려 **"잠깐 떴다 사라지는"** 버그가 있었다
(근태 QR 진입 화면에서 「출근 인증」 → 결과 시트가 순간 사라짐).

원인: 시트는 `<body>` 로 포털되어 화면 전체를 덮는다. 모바일의 한 번 탭은
`pointerdown → pointerup → click` 순으로 오는데, 그 사이에 시트가 마운트되면 **뒤따라오는
click 이 방금 생긴 스크림 위에 떨어진다.** 서버 응답이 빠를수록(예: 위치 검증 전에 즉시
반환되는 "이미 출근 중") 재현이 잘 된다.

수정: 스크림 탭으로 닫으려면 **포인터가 스크림 위에서 눌렸어야** 한다(`pointerdown` 타깃 확인).
시트가 열리기 전에 눌린 탭에는 스크림 `pointerdown` 이 없으므로 걸러진다. 드래그·Esc·스크림
탭이라는 문서상의 닫기 수단은 그대로다.

이 가드는 공용 `BottomSheet` 에 있으므로 앱의 모든 시트에 함께 적용된다.

## 2026-06-17 Bottom Sheet — Canonical Visual Standard + Shared `BottomSheet`

The drag-to-dismiss behavior above is now paired with **one canonical visual spec**, so every
bottom sheet looks identical. The reference design is the home check-in/out sheet; the spec is:

- **Scrim**: `bg-slate-950/45` (cool slate). It **fades toward transparent as you drag the sheet
  down** (the dim is proportional to drag distance — this is the look the team standardized on). No
  warm/tinted scrims.
- **Surface**: `bg-surface` (white), `rounded-t-[24px]`, `max-w-[460px]`, centered, bottom-anchored.
- **Padding**: `px-5 pt-3 pb-[max(20px,env(safe-area-inset-bottom))]`.
- **Grab handle**: `mx-auto mb-3 h-1 w-[38px] rounded-full bg-slate-200` (slate-200, 38×4).
- **Animation**: slide-in/out `translate-y-full → translate-y-0`, curve `cubic-bezier(0.25,0.48,0.3,1)`.
  **2026-10-02 (사용자 지시 「물 흐르듯이, 너무 빠르지 않게, 닫을 때도」)**: open **480ms**, close **420ms**, scrim fades on
  the same timing (`SHEET_OPEN_MS` / `SHEET_CLOSE_MS` in `bottom-sheet.tsx`, inline transition so drag stays `none`).
  **Content growth glides** — when content arrives late (loading → loaded) and the sheet gets taller, a `ResizeObserver`
  FLIPs the `translate` property (compositor-only, independent of the drag/slide `transform`) so the top edge slides up
  over 420ms instead of jumping. Shrinking is not animated (a lifted sheet would show the scrim below it).
  `prefers-reduced-motion` turns all of it off.
  **2026-10-05 fix (사용자 지적 「아래에서 위로 자연스럽게 열리고 위에서 아래로 닫히게」)**: the inline transition must list
  **both `transform` and `translate`**. Tailwind v4 compiles `translate-y-full` / `translate-y-0` to the CSS **`translate`
  property**, not `transform` — with only `transform` in the transition the sheet snapped open/closed (only the scrim faded).
  `transform` stays reserved for the drag (`drag.sheetStyle`). Any hand-written sheet that toggles `translate-*` classes with an
  inline `transition: transform …` has the same bug — use Tailwind's `transition-transform` (covers `translate` in v4) or list both.
- **Scroll lock & close are robust (2026-10-02)**: the body scroll lock is **reference-counted** across all open
  sheets (first sheet saves + locks, last sheet restores) — per-sheet save/restore could restore a *locked* state
  when sheets overlapped and leave the page unscrollable. `close` is a stable function (state-driven; the latest
  `onClose` is read from a ref in an effect), so an inline `onClose` no longer re-runs the lock effect on every
  parent render. If the parent unmounts a sheet while it is sliding out (e.g. swaps to another sheet), the pending
  `onClose` timer is cancelled and cannot close the new sheet.
- **Keyboard (2026-10-02)**: device keyboard only (no custom keypads). The sheet's bottom padding already absorbs
  `--keyboard-inset` inside its max height; on `focusin` of a field the sheet scrolls it into view after the keyboard
  settles (320ms). Fields inside sheets must be ≥16px (iOS zoom).
- **손으로 만든 시트 0곳(2026-10-19)**: 공용 부품을 흉내 내 따로 짠 시트 3곳을 `BottomSheet` 로 바꿨다 —
  할 일 「컨텍스트 연결」(`context-picker-sheet.tsx`, 단계 화면은 안쪽 `ContextPickerBody` 가 `useBottomSheetClose()` 로 닫음),
  사진 목록(`photo-gallery.tsx`, 전체 화면 라이트박스는 시트가 아니라 그대로 — Esc 는 캡처 단계에서 라이트박스만 닫음),
  모바일 예약 캘린더 예약 상세(`mobile-calendar-view.tsx`, `z-[200]` 유지). 이제 셋도 태블릿 가로에서 가운데 카드 · 같은 끌어 닫기 ·
  참조 수 바탕 잠금을 쓴다. 예약 캘린더는 따로 걸던 `useBodyScrollLock` 을 뺐다(공용 잠금과 두 겹이 되면 닫을 때 바탕이 잠긴 채 남을 수 있음).
  `rounded-t-[24px]` 를 `bottom-sheet.tsx` 밖에서 쓰는 곳이 생기면 손으로 만든 시트이니 공용으로 바꾼다.
- **Dismiss**: drag past threshold, scrim tap, or Esc. **No top-right X button.**
- **닫기 막기 `dismissDisabled` (2026-11-24)**: 저장 · 삭제 요청이 가는 중인 확인 시트처럼 닫히면 안 되는 동안 `dismissDisabled` 를
  켠다 — 스크림 탭 · Esc · 끌어내리기 · 안쪽 `close()` 모두 먹지 않고, 임계값을 넘겨 놓은 끌기는 제자리로 돌아온다. 나가는 도중에
  켜지면 다시 올라오고 `onClose` 는 부르지 않는다(판정 `decideSheetDismiss` · `src/lib/sheet-dismiss-gate.ts`). **`onClose` 안에서
  조건부로 무시하지 말 것** — 시트가 이미 미끄러져 나간 뒤라 안 보인 채 화면을 덮고 바탕 스크롤이 잠긴 채 남는다. 쓰는 곳: 주문 ·
  수리 · 분실물 · 게스트 피드백 확인 시트, 리넨 회수 · 요청 삭제 확인.
- **Lifecycle**: portals to `<body>`, locks body scroll, closes on Esc. **겹친 시트(2026-10-20):** 시트 위에 시트를 띄우면(`zIndexClassName="z-[90]"`, 예: 업무일지 → 보낼 시각) Esc 는 **맨 위 시트만** 닫는다(열린 순서를 쌓아 둔다).
- **Drag performance (2026-06-23)**: live drag distance updates are coalesced with `requestAnimationFrame`; refs still track every pointer sample for threshold/velocity accuracy, but React renders at most once per frame.
- **Sheet content must be self-contained (2026-07-22)**: because `BottomSheet` portals to `<body>`,
  a sheet's content leaves its page DOM subtree — so **page-scoped CSS does not reach it**. The
  attendance 미퇴근 리마인더 sheet was styled with `.att .rsheet*` / `.att .rbtn*` rules that never
  applied inside the portal (giant unstyled warning triangle + text-like buttons — a stale test look).
  Fixed by rebuilding it with self-contained Tailwind (`attendance-home.tsx` → `ReminderPrompt`):
  amber icon badge, white/violet hierarchy (2026-06 당시 ivory/navy), **full-width stacked buttons** (primary "근무 중" violet `bg-primary` fill +
  outline "이미 퇴근했어요" with edit icon) so longer `ja`/`en` labels never clip. Rule: never rely on
  a feature's page-scoped stylesheet for content rendered inside a `BottomSheet`.

**Mandatory going forward:** build any NEW bottom sheet with the shared
**`BottomSheet`** component (`src/components/shell/bottom-sheet.tsx`) — do not hand-roll a sheet
shell. It encapsulates the entire spec above (portal + slate scrim + drag-to-dismiss via
`useSheetDragDismiss` + handle + body-lock + Esc). It is mount-driven (the parent conditionally
renders it and unmounts in `onClose`); close programmatically with the render-prop
`children={({ close }) => …}` or `useBottomSheetClose()`, and make extra drag zones with
`useBottomSheetDragHandle()`.

**Every popup that anchors to / slides up from the bottom now uses `BottomSheet` or the same drag
contract** — including what used to be center-aligned confirm/delete/action/picker dialogs. They were
all converted so they slide up from the bottom and dim-on-drag exactly like the home sheet (a final
sweep confirmed zero bottom overlays lack the effect).

On the shared `BottomSheet` component: home check-in/out, report sheet, share picker, cleaning record
detail + filter picker, project create (`projects-board`), project members + delete/leave confirm
(`project-detail-view`), cleaning linked-confirmation, Tasks bulk-delete (`tasks-workspace`), task
delete/leave/remove confirms (`task-detail-view`), maintenance/lost-found/order confirms, generic
delete confirm, announcement popup + delete + read-status, linen-return success + detail delete,
cleaning completion + cancel confirms, cleaning targets sheet, the date-range and order-delivery
calendars, the requests filter + delete sheets, and the **bottom-bar editor** (`mobile-shell` — the
tab editor sheet; converted 2026-06-17 so it drag-dims like the rest).

Kept on their own markup but **normalized to the canonical values** (slate scrim, 24px radius,
slate-200 handle, drag-dim — visually/behaviorally identical, migrate to `BottomSheet`
opportunistically): the suggestions status/hold/complete/comment/like sheets + member picker
(`suggestions.css`), context picker, Tasks day/long-press/quick-add sheets, the calendar reservation
sheet, and the photo-gallery sheet. These were left on their own
shells because they use an always-mounted `.show`/transform toggle or a multi-step body with
body-level dismiss calls; a structural rewrite carries more regression risk than visual gain.

**Intentional exceptions** (NOT flattened): the order "처리" sheet (`order-action-bar`) keeps its
dual-mode **Liquid Glass** treatment (backdrop-blur, 28px, glass border) per the selective-glass
policy; center-aligned confirm/delete dialogs are modals, not bottom sheets; the photo lightbox is a
full-screen carousel. The attendance correction sheets follow the same shared contract, and the
attendance capture result sheet also uses the shared bottom-sheet / drag-dismiss path.

## 2026-05-22 Header Consistency Note

- Header visual style is shared across all `MobileShell` pages.
- Announcement pages (`/mobile/announcements`, `/mobile/announcements/[id]`) and popup modal follow the same top-header and surface hierarchy rule with no page-level header overrides.
- **J5 ⑥ (2026-12-13 · 커밋 전)**: 공지 목록 줄 meta 의 대상 글자는 서버가 만든 「단계 (고용 형태) · 팀」(지운 팀 「(삭제됨) 이름」) — 목록 줄은 **한 줄 말줄임**(`.ntw-row__m` nowrap · ellipsis, 폰 · 폴드 · 태블릿 같음), 상세 meta 는 전체. 고르기 화면은 모바일에 없음(작성은 대시보드만).

## 2026-05-28 Mobile Shell Interaction Update (historical, superseded)

- This section records the 2026-05-28 shell and is superseded by "Global Mobile Shell (current contract)" above.
- The current menu icon is three lines with a shorter middle line.
- The current menu follows the 2A contract above.
- The top header is scroll-aware: scroll down hides it, scroll up restores it.
- The current bottom tab bar is bottom-attached, solid white (`#ffffff`, `globals.css:555`), and rounded only at the top, with a raised circular quick-action button.
- The current mobile base is white (`--background` `#ffffff`) with white surfaces (`--surface` `#ffffff`). Liquid Glass remains selective.

## 2026-05-22 Calendar Slice Update

- `/mobile/calendar` route is now implemented as the Phase 10 baseline mobile calendar surface.
- Current behavior:
  - Reads `public.reservations` by the signed-in organization.
  - Excludes `cancelled` reservations.
  - Shows today summary counters and a month-overlap reservation list.
- The 14-day room timeline (Overview), lists mode, map tab, building picker, and month navigation are all fully implemented. See subsequent calendar update notes below.

## 2026-05-23 Calendar Tab UX Update

- Calendar tab interaction on `/mobile/calendar` now keeps a consistent three-mode selector:
  - `Calendar`: overview timeline
  - `Lists`: operational list view
  - `Map`: operational building access hub
- `Map` is now active and provides building cards, map links, and access-info entry points.
- This update does not change the global `MobileShell` contract.

## 2026-05-27 Calendar Tab Status Refresh

- `/mobile/calendar` Map tab is no longer placeholder behavior.
- Property filter chips are hidden in Map mode and shown only in Calendar/Lists modes.
- The global shell contract remains fixed: `[three-line hamburger] Foldy [Notifications + Profile]`, scroll-aware top chrome, full-screen slide-in menu, and bottom-attached rounded tabs.

## 2026-06-08 Side Menu Design Update — Teal Minimal

- Side menu nav items replaced from "dark slate pill + icon badge" to "teal tint + bare line icon + right teal dot":
  - Active: `bg-primary/10 text-primary`, right-side `size-1.5 rounded-full bg-primary` dot.
  - Inactive: `text-muted-foreground`, hover `bg-muted/60 text-foreground`.
  - Icons: bare `size-5` line icons; icon badge box removed.
  - Font: `font-semibold` (was `font-bold`).
  - `aria-current="page"` added to active item for accessibility.
- Account card, close button, footer link: border/background/text all converted to design tokens (`border-border`, `bg-surface`, `text-foreground`, `text-muted-foreground`).
- All remaining `text-slate-*` in the shell converted to tokens; `bg-slate-950/42` scrim overlay retained (intentional dark overlay).
- Wordmark color in all three locations (header, side-menu header, admin sidebar) unified to `text-foreground`.

## 2026-06-08 Side Menu — High-Quality List + Operational Counts

- Upgraded the teal-minimal side menu to a "high-quality list" layout:
  - **Account card**: avatar tile (`bg-primary/10`) + name + `account` label + **role chip** (`dictionary.roles[role]`) + trailing `ChevronRight`.
  - **Nav rows** (48px) under a `menu` section heading, with a **left teal active bar** (`absolute left-0 h-5 w-[3px] bg-primary`), `size-[22px]` line icon, label, and optional **count badge** (`bg-primary text-primary-foreground` active / `bg-muted text-muted-foreground` inactive, `99+` cap, `font-mono tabular-nums`).
  - **Footer row**: account-settings link + **logout** button (`<form action={signOut}>` → `dictionary.common.logout`).
- `MobileShell` gained a `badges?: Partial<Record<string, number>>` prop (nav id → unprocessed count).
- New server helper `getMobileNavBadges()` (`src/lib/nav-badges.ts`, `cache()`-wrapped) computes org-scoped counts: cleaning (`in_progress`), requests (maintenance open/in_progress + orders requested + lost registered), announcements (unread), notifications (unread). All counts fail closed to 0.
- All 14 mobile pages that render `MobileShell` now fetch and pass `badges={navBadges}`.
- Reuses existing i18n (`common.account`, `common.menu`, `common.logout`, `roles.*`) — no new strings.

## Post-MVP Feature Batch — Navigation (implemented)

The five approved batch features have mobile entry points in `src/config/navigation.ts` and are eligible for the customizable bottom bar where appropriate:

- **Linen Defect:** dedicated side-menu entry and customizable-bottom-bar candidate; building picker → building list → create/detail → ledger/statistics.
- **Personal Todo / Task Inbox:** dedicated side-menu entry and a candidate for the customizable bottom-tab pool (`customizableBottomNavItems`). Implemented (2026-06-10, hardened through 2026-06-13). Internal mobile IA: `Today / Tomorrow / Inbox(관리함) / 프로젝트 / 지시(받은·보낸) / Completed(완료/기록) / Calendar` (seven tabs). Completed tab groups finished tasks by Tokyo date and provides a daily report (업무일지) generator — free, template-based, no LLM. Task calendar stays visually distinct from the reservation Calendar tab.
- **Staff Suggestions:** side-menu entry and customizable-bottom-bar candidate.
- **Internal Board:** side-menu entry and customizable-bottom-bar candidate.
- **Attendance:** Home quick action, side-menu entry, and customizable-bottom-bar candidate; QR/GPS capture remains PWA-specific.
  - 출근 QR 링크 랜딩(2026-12-01): 카메라 없는 흰 화면 한 장(건물 · 도쿄 시각 · 위치 · 출근/퇴근), 폰은 위 시작, 폴드 · 태블릿은 세로 가운데. 상세는 `24-attendance-workflow.md`.

Future navigation additions must also update the side-menu badge table and `getMobileNavBadges()` when the feature carries an unprocessed count. New nav labels require ko/ja/en i18n keys.

## 2026-12-22 하단 탭 다시 누르기

1. 탭 기본 주소와 다르면 기본 주소로 이동한다. 기존처럼 주소의 필터를 지우고 스크롤 복원값도 비운다.
2. 이미 기본 주소면 맨 위로 스크롤한다. 화면과 입력창을 유지해 작성 중인 글과 첨부를 보존한다.
   검색어·필터·선택은 화면에서 따로 처리하지 않으면 유지한다. 보기만 초기화해야 하는 화면은
   `window`의 `foldy:tab-retap` 이벤트에서 `detail`의 탭 ID를 확인한다. 업무는 오늘 보기와 받은 지시로 돌아간다.
   이 동작은 다른 주소로 이동할 때의 임시 저장까지 보장하지 않는다.

## 모션 규칙 — 움직이는 것은 `transform` 으로 (2026-08-11)

**위치·크기를 애니메이션할 때 `left` / `top` / `width` / `height` 를 트랜지션 대상으로 두지
않는다.** 이들은 레이아웃 속성이라 매 프레임 리플로우가 걸린다. `transform` 은 컴포지터에서만
처리돼 저사양 안드로이드에서 차이가 크게 난다.

| 하려는 것 | 쓰는 것 |
| --- | --- |
| 토글 손잡이 좌우 이동 | `left` 고정 + `translate-x-*` |
| 세그먼트 컨트롤 thumb | `left-0` + `transform: translateX(측정값)` |
| 진행바 채우기 | `w-full` + `origin-left` + `scaleX(비율)` |

- 세그먼트 thumb 의 **폭은 트랜지션하지 않는다.** 항목이 `flex-1` 이라 폭은 애초에 변하지 않는다
  (2026-08-11까지 `transition-[left,width]` 로 폭까지 걸어 두고 있었는데 아무 일도 하지 않는
  트랜지션이었다). 폭이 실제로 다른 세그먼트를 만들게 되면 그때 다시 판단한다.
- `left-0` + `translateX(offsetLeft)` 는 기존 `left: offsetLeft` 와 **같은 자리**다 — 둘 다 위치
  기준 조상의 패딩 박스가 원점이다.
- 진행바를 `scaleX` 로 바꿀 때 `origin-left` 를 빠뜨리면 가운데에서 늘어난다.

2026-08-11 전환 대상이던 곳: 게시판 고정 토글 · 요청 범위 토글 · 프로젝트 공유 토글 · 업무 지시
토글 · 린넨 모드 스위치 · 성별/언어 세그먼트 · 온보딩 진행바. 전환 전후를 실제 CSS 로 렌더해
위치가 픽셀 단위로 같은 것을 확인했다.

## 이미지 — `next/image` 를 쓰는 곳과 쓰지 않는 곳 (2026-08-11)

`<img>` 41곳을 훑어 **24곳을 `next/image` 로 바꾸고 17곳은 그대로 뒀다.** 전부 바꾸는 것이
정답이 아니었다.

| 종류 | 처리 | 이유 |
| --- | --- | --- |
| 원격 썸네일·사진 그리드 | **`next/image`** | 반응형 srcset · WebP/AVIF · 자동 lazy |
| 라이트박스 / 전체보기 | `<img>` 유지 | **원본 해상도로 본다**(결정 로그 2026-06-22). 축소 사본을 내려받으면 «크게 봐서 확인한다»는 목적이 깨진다 |
| 업로드 전 blob 미리보기 | `<img>` 유지 | `blob:` URL 은 최적화 자체가 불가능하다 |
| 오프라인·스플래시 아이콘 | `<img>` 유지 | 서비스워커가 `/icons` 는 캐시하지만 **`/_next/image` 는 캐시하지 않는다** — 바꾸면 오프라인 화면에서 아이콘이 깨진다 |

- 컨테이너가 `position:relative` + 고정 비율이면 `fill` + `sizes`, 고정 px 이면 `width`/`height`
  를 넘기고 표시 크기는 기존 CSS 가 계속 잡는다.
- 버킷은 `request-images` / `announcement-images` **둘뿐**이고 `next.config.ts` 의
  `remotePatterns` 에 이미 등록돼 있다. 「허용 목록에 없어서 `<img>` 를 쓴다」는 취지의 옛 주석이
  두 군데 있었는데 **사실과 달랐다** — 바로잡았다.
- 업로드 시 클라이언트가 **최대 1600px 로 압축**하므로 `next/image` 의 이득은 용량보다
  반응형·포맷·lazy 쪽이다.
- **비용 주의:** Vercel Hobby 는 이미지 최적화에 월 할당량이 있다. 사진이 많은 화면을 추가로
  변환할 때는 이 점을 감안한다.
- 유지하기로 한 `<img>` 에는 **이유를 주석으로 남기고** `eslint-disable` 을 붙인다. 경고만 남겨
  두면 «아직 안 바꾼 것»과 «바꾸면 안 되는 것»이 구분되지 않는다.

## 2026-08-25 떠 있는 토스트 — 도크 높이와 공용 `TaskToast`

떠 있는 토스트(실행 취소 · 안내)는 **탭바 위 고정 도크**에 앉는다. 높이를 호출부에서 직접 쓰지 않는다.

- **`--tabbar-h` (globals.css)** = `calc(51px + max(16px, env(safe-area-inset-bottom, 0px)))`
  — 위 패딩 12 + 탭 항목(아이콘 22 + gap 4 + 라벨 13) + 아래 패딩 `max(16px, safe)`.
- **`.toast-dock`** = `bottom: calc(var(--tabbar-h) + 40px)`. 40px 은 중앙 스퀘어클이 탭바 위로
  솟는 26px + 숨 쉴 여백 14px 이다.

**왜 상수를 못 쓰나.** 투두의 토스트 네 곳이 각자 `bottom-[92px]` 를 하드코딩하고 있었는데, 그 값은
`env(safe-area-inset-bottom)` 을 모른다. 홈 인디케이터가 있는 기기에서는 탭바가 두꺼워져 92px 가
스퀘어클 버튼과 겹쳤다. **새 토스트를 만들 때 픽셀 값을 직접 쓰지 말고 `.toast-dock` 을 쓴다.**

### 시각 표준

`src/components/tasks/task-toast.tsx` 가 정본이다(모바일 투두). 다른 화면에 토스트를 새로 만들 때
이 형태를 따른다.

- 표면: `rounded-[20px]`, `bg-slate-900/95` + `backdrop-blur-xl`, `border-white/10` 1px,
  `shadow-[0_22px_50px_-20px_rgba(15,23,42,0.85)]`. 흰 캔버스와 대비되는 어두운 알약이다.
- 구성: **아이콘 칩(32px) · 메시지 · 행동 하나**. 칩은 무슨 일이 일어났는지 글자를 읽기 전에
  알려준다(완료=체크, 삭제·건너뛰기=`tone="danger"` 로즈 톤).
- 행동은 36px 알약(`bg-white/12`)이다. 예전의 rose-300 **글자** 버튼은 탭 타깃이 작고 붉은 글자가
  「오류」로 읽혔다.
- **닫기(X) 버튼은 두지 않는다.** 토스트는 스스로 사라지고(4~6초), 실행 취소라는 진짜 행동이 이미
  있다. BottomSheet 의 X 금지와 같은 판단이다.
- 등장은 아래에서 14px + 페이드(`.toast-pop`, `prefers-reduced-motion` 존중).

### 떠 있는 FAB 와의 관계

토스트는 우측 하단 FAB(`bottom-[calc(6rem+env(safe-area-inset-bottom))]`)와 같은 자리를 지난다.
겹쳐 그리면 FAB 가 잘린 채 비쳐 지저분하므로, **토스트가 떠 있는 동안 FAB 는 페이드·축소로 물러난다**
(`pointer-events-none scale-90 opacity-0`). 투두 워크스페이스의 `toastVisible` 참고.

## 스크롤바는 감춘다 (2026-09-11)

모바일 셸의 본문 스크롤러는 스크롤바를 그리지 않는다
(`[scrollbar-width:none] [&::-webkit-scrollbar]:hidden`).

실제 기기에서는 쉴 때 보이지 않는 오버레이 스크롤바지만, 데스크톱 브라우저와 어드민의 아이폰 모양
미리보기에서는 **항상 자리를 차지하는 막대**가 생긴다. 폭 390px 중 15px 을 먹고, 기기처럼 보이지도
않는다.

같은 파일의 **측면 메뉴 스크롤러는 원래부터 이렇게 하고 있었다** — 본문만 빠져 있던 것을 맞춘 것이다.
스크롤 동작(스크롤 인지 상단 크롬 · 당겨서 새로고침 · overscroll 격리)은 그대로다.

### 게스트 피드백 — 방 이름 현지화 (2026-11-10)

방 · 건물 이름은 데이터라 그릴 때만 현지화한다(CLAUDE.md 「Building names are data」). 게스트 피드백 모바일에서 그리는 곳:
`review-list` · `complaint-list` · `review-rooms-board` · `complaint-detail` · `review-detail`(`src/components/complaints/*`) — 클라이언트는
`useRoomPlaceLabel()` / `useBuildingName()`, 서버는 `localizeRoomPlaceLabel()`. PC 콘솔(건물 · 객실별 표 · 객실 고르기)도 같은 날 맞췄다.
서버로 보내는 값(필터 · 등록)은 정규 이름 그대로. 자세한 것은 `docs/product/25-complaint-workflow.md` → 「2026-11-10 점검 보강」.

## 손님 메시지 → 업무 (2026-11-13, 6단계 · 커밋 `fd7c9eae`)

- 대화 화면 「더 보기」 시트 → 「업무 만들기」 → 종류 목록 시트(만들 수 있는 것만 · 붙인 손님 말 미리 보기) → 만들기 칸 시트. 모두 공용 `BottomSheet`(X 없음). 만들기 칸 시트는 `flex max-h-[88dvh] flex-col` + 안쪽 스크롤 칸(`.gm-tform-scroll`) — 태블릿 가운데 카드(86dvh)에서 「만들기」가 카드 밖으로 밀리지 않게.
- 「손님 말 고르기」는 시트를 닫고 고르기 모드: 손님 말풍선이 단추가 되고(누름 = 옅은 보라 바탕 · `light` 햅틱), 답장 칸 자리에 「n개 붙임 · 취소 · 완료」. 답장 칸은 숨기기만(쓰던 글 유지).
- 만든 뒤 토스트 「만들었어요 · 종류」 + 「열기」(모바일 상세), 성공 햅틱은 서버 확인 뒤. 대화 안 업무 줄의 「열기」는 44px 누름 자리를 유지하고 음수 여백으로 줄 높이만 맞춘다.
- 업무 상세(수리 · 분실물 · 할 일 · 게스트 피드백)에 「손님 메시지에서 · 손님 이름」 링크(`guest_messages.view` 가 있을 때만). 화면 확인: 폰 390 · 폴드 720 · 태블릿 1180 × ko · ja · en. 상세: 문서 47 §5-7.

### 손님 메시지 — 셸 연결 (2026-11-13)

- 메뉴: `mobileNavMessages`(`src/config/navigation.ts`, id `messages` · 아이콘 lucide `MessagesSquare` 말풍선 둘 · 짧은 이름 `messagesShort`) — 사이드 메뉴 줄이고 **하단 탭 후보**(탭 편집 시트에서 고를 수 있음, 기본 탭은 그대로. 폰 대화 화면도 아래 탭을 둔다 — 47 Q1 확정 2026-11-12). `capability: "guest_messages.view"` 라 권한 없는 사람에게는 메뉴 · 탭 후보 모두 안 보인다(서버도 다시 막음).
- 배지: 위 「Side-menu operational badge counts」 표의 `messages`.
- 뒤로가기: `/mobile/messages` · `/mobile/messages/[id]` 를 `src/lib/swipe-back/mobile-screens.ts` 에 등록 — 대화 화면은 화면 스와이프로 목록으로. 고르기 모드의 말풍선 누르기는 가로 제스처가 아니라 따로 끄지 않는다.
- 넓은 화면: 목록 → 대화는 `SplitList` + `split`(태블릿 가로는 칸 안 대화, 폰 · 폴드는 화면 이동) — 「화면별 넓은 화면 대응 현황」 표의 손님 메시지 줄.
- 로딩: `messages/loading.tsx` · `messages/[id]/loading.tsx` 한 줄 재내보내기.
- 답장 사진(2026-11-30, 47 §5-18): 도구 줄 맨 앞 아이콘 칩 「사진 넣기」 → 답장 칸 위 넣은 사진 줄(폰 64px 가로로 넘김 · 스크롤바 없음 · `data-swipe-back="off"`, 폴드 이상 72px). 숨긴 파일 칸은 `aria-hidden` · `tabIndex={-1}`. 목록 줄은 얼굴 동그라미 없이 이름부터(구분선 8px 안쪽). 2026-12-02: 클립보드 사진 붙여넣기는 폰 · 폴드 · 태블릿 모두, 파일 끌어 놓기(보라 윤곽 `.gm-drop`)는 태블릿 폭(`useIsTablet`)만 — HTML 끌기 이벤트라 터치 뒤로 밀기와 겹치지 않음.
- AI 답장 도우미(2026-11-18, 47 §5-11 · 49): 답장 칸 바로 위 한 줄 · 「비슷한 대화」는 폰 · 폴드 · 태블릿 칸 모두 공용 `BottomSheet`(태블릿은 가운데 카드). 칩 줄은 가로로 넘겨 `data-swipe-back="off"`.

- **요청함 · 직원 목록 unslop (2026-11-27)** — `/mobile/requests`(`requests-filter-view.tsx` · `requests-list.css` · `page.tsx`):
  - 「전체」 · 수리 탭 묶음 = 날짜(오늘 · 어제 · 이전) 대신 **「진행 중 N」 위 · 「끝남 N」 아래**(끝남 = 상태 톤이 done — 분실물 처리 끝 · 수리 완료/무효 · 주문 입고/종료, 판정은 `lostRowTone` · `maintenanceRowTone` · `orderRowTone` 한 곳). 묶음 안 순서는 그대로(최신 순). 판정 `splitRequestRowsByStatus()`(`src/lib/request-status-groups.ts`, 시험 있음). 분실물 탭 · 비품 주문 탭의 자기 묶음은 그대로. i18n `mobile.requestGroupOpen` · `requestGroupDone`(ko 진행 중/끝남 · ja 未完了/終了 · en Active/Done — 묶음 이름이 상태 글자(수리 「対応中」 · 「完了」 · 「Open」)와 같지 않게), 안 쓰게 된 `mobile.groupToday` · `groupYesterday` · `groupEarlier` · `orderDetail.wReqOn` 삭제.
  - 줄 오른쪽 칸(`.rqw-row__r`): 위 상태(대기 = 빈 보라 고리 · 진행 중 = 채운 보라 점 + #5a30cf 600 · 끝남 = 회색 글자만 · 폐기 임박 = 빨간 점 그대로), 아래 도쿄 날짜 「M/D」(13px #8a8796 tabular-nums). 메타 줄은 「호실 · 건물 · 신고자」(+ 분실물 D-n · 「전체」 탭 주문 배송 기간 · 주문 탭 「도착」)만 — 시각은 뺐다.
  - 긴급은 제목 옆 「긴급」 글자 하나(#c4364b 13/500). 바로가기 셋은 아이콘(17px) 옆 글자 · 높이 44 이상 · 긴 말(en 「Report lost item」)은 칸 안 두 줄. 「전체 | 내 요청」은 배경 없는 글자 탭(고른 쪽 잉크 600, 누르는 자리 44).
  - 줄 휴지통은 **그대로** — 모바일 상세(수리 · 분실물 · 주문)에는 지금도 삭제가 없다(문서 10 「unslop 다듬기」와 같은 판단).
  - `/mobile/directory`: 얼굴 동그라미 회색(#f1f0f5 · #4b4858), 나만 옅은 보라. 이름 옆 작은 회색 글자는 단계 이름(어드민 · 매니저 · 개발자만, 스태프는 안 보임 — 2026-12-18 J6c 2단계, 옛 역할 코드는 안 씀), 묶음은 사무실 · 현장 · 아르바이트(시급) · 팀 없음, 태블릿 상세는 「단계 · 고용 형태 · 팀」(`directoryNameTag()` · `directoryGroupOf()` · `directoryDetailLabel()`, `src/lib/directory-role-tag.ts`), 둘째 줄은 번호만. 태블릿 고른 줄 #f4f4f6, 프로필 정보 줄은 「가입」만(`labelPhone` · `labelRole` 키 삭제), 안내는 칸 가운데. 문서 17 「직원 목록 unslop 2차」.
- **사용자 관리 unslop (2026-11-19)**: 탭 「멤버 · 초대 · 서류」 · 켠 탭 숫자 회색, 서류 칩 · 「확인 대기」 → 6px 점 + 잉크 글자, 굵기 600 상한, 누르는 자리 44px(작은 알약 · 도움말은 `::after` 로 넓힘), 휴지통 대신 상세 맨 아래 「멤버에서 빼기」(44px). 폴드 레일 · 태블릿 2분할 그대로. 문서 17 「직원 목록 unslop 다듬기」.
- **청소 현황판 목록 하나 (2026-12-15)**: 위 주황 묶음을 없애고 건물별 목록 하나로(폰 한 단 · 폴드/태블릿은 칸 폭 720px 이상이면 2열). 상세는 `07-cleaning-workflow.md` 「청소 현황판」.
- **청소 현황판 unslop (2026-11-16, 묶음은 2026-12-15 에 없앰)**: 「손이 필요한 방」 주황 카드 → 투명 + 6px 점, 「담당 없음」 회색 글자 + 점, 「넣기」 옅은 보라 알약, 필터 44px. 상세는 `37-cleaning-shift-assignment.md` 「2026-11-16 unslop 다듬기」.

### 시트 · 구분선 · 굵기 정리 (2026-12-01)
- 시트 안에 뒤로가기 단추를 두지 않는다(교통비 날짜 시트 · 판매 캘린더 빈 기간 선택 시트의 뒤로 단추 제거 — 닫기는 끌기 · 바깥 · Esc, 되돌아가기는 기존 칩).
- 구분선은 공용 하나(0.5px · `--separator`). 세로 구분선 · 카드 테두리 · 점선 테두리 없음.
- 모바일 글자 굵기 700 이상은 한 화면의 큰 제목(약 22px 이상)과 금액 · 큰 숫자만, 나머지는 600. 대문자 + 자간 라벨은 문장 표기로.

### 설정 › 연결 (2026-12-03, PMS 0-C-3 1차 · 커밋 `900637e3`)
- 왼쪽 메뉴 줄 「연결」(`navigation.ts` 항목 `integrations`, 아이콘 Plug) — `integrations.read` **+ 관리자 웹 접근**(`MOBILE_ADMIN_WEB_ONLY_IDS`)이 있을 때만 보인다. 메뉴 필터는 공용 `canSeeMobileNavItem(item, session)`(`navigation.ts`) 하나 — `mobile-shell.tsx` 메뉴와 화면 문(`gate.ts`)이 같은 함수라 메뉴에 없는 사람은 주소로도 못 들어온다. 주소 `/mobile/settings/integrations`(목록) · `/slack` · `/beds24`(상세). 알림 채널(0-I, 2026-12-21): `/mobile/settings/integrations/channels/[id]`(채널 상세 — 상태 · 테스트 발송 · 받을 알림 요약) · `/channels/[id]/events`(받을 알림 체크 목록 · 조건 시트) — 같은 `SplitList` 패턴, 태블릿은 목록 오른쪽 칸 · 폰 · 폴드는 이동 · 밀어서 뒤로.
- 목록은 `SplitList detail="integrations"`(`split-pane.ts` 패턴 `/mobile/settings/integrations/<slack|beds24>`) — 폰은 목록 → 상세 이동, 태블릿은 오른쪽 칸. 폴드는 세 화면 모두 `wide` + `integrations.css` 폴드 규칙(가운데 640px 읽기 칸 · 여백 28px — 셸 760px 대체 칸이 아니라 스스로 배치). 폰 토스트는 탭 바 위 공용 도크 높이(`--tabbar-h + 40px`).
- 상세는 PC 패널과 같은 컴포넌트(`variant="mobile"`). Slack 채널 고르기는 공용 `BottomSheet`(X 없음), 끊기는 가운데 확인 창. 뒤로 단추 없음(밀어서 뒤로).
- 권한 없는 사람은 `/mobile` 로, 바꾸기 권한(`integrations.manage`)이 없으면 단추 없이 읽기만. `loading.tsx` 는 `@/app/mobile/loading` 재수출. 자세한 내용 `docs/product/56-integrations-settings.md`.
- **연동 목록 개편(2026-12-25, 구현 끝 · 커밋 전)** — 위 줄의 `split-pane.ts` 패턴 · 화면 목록을 넓힘:
  - 목록은 서비스마다 한 줄(Slack · 웹훅 · Beds24), 채널 설정은 서비스 안. 새 경로: `/mobile/settings/integrations/slack/reports/[slot]`(Slack 리포트 채널 하나 — 채널 고르기는 공용 `BottomSheet`) · `/slack/backup`(예비 웹훅 URL, 바꿀 권한 없으면 `/slack` 으로) · `/webhooks`(웹훅 목록 → `/channels/[id]`, 「웹훅 추가」 = 공용 `BottomSheet` 2단계, 첫 단계 「취소」는 시트 닫기). 모르는 리포트 자리도 `/slack` 으로. Slack 세 화면은 같은 `MobileSlackScreen`(`slack/slack-screen.tsx`)이 `view` 만 달리 그린다.
  - 세 경로 모두 `loading.tsx`(공용 재수출) · `MOBILE_SCREENS`(`src/lib/swipe-back/mobile-screens.ts`) 등록 — 폰 · 폴드는 이동 + 밀어서 뒤로, 폴드는 `wide` + `integrations.css` 폴드 규칙.
  - **태블릿 칸**: `split-pane.ts` `integrations` 패턴 = `/mobile/settings/integrations/(slack(/backup|/reports/<자리>)?|beds24|webhooks|support-access|channels/<id>(/events|/log)?)` — 웹훅 목록 · Slack 리포트 채널 · 예비 웹훅도 오른쪽 칸 안에서 열리고 바뀐다.
  - **칸 안 뒤로 링크**: 실제 부모 이름 — 리포트 채널 · 예비 웹훅 · Slack 알림 채널 상세 위 「‹ Slack」, 웹훅 상세 위 「‹ 웹훅」(`.itg-paneback`, `replace`). 태블릿 칸에서만 보이고 폰 · 폴드에는 없다(밀어서 뒤로).
  - **칸 안 하위 화면 링크도 `replace`**: Slack 상세의 알림 채널 · 리포트 채널 · 예비 웹훅 줄과 웹훅 목록 줄(`PaneSubLink`, `shared.tsx`)은 태블릿 칸(`html[data-pane]`) 안에서만 history 를 바꿔 넣는다 — 들어갈 때 push · 「‹」 가 replace 면 같은 화면이 두 번 쌓이던 것. 누를 때 판정(`paneLinkReplaces()`, `split-pane.ts`)이라 서버 · 클라이언트 그림이 같고, 폰 · 폴드는 push 그대로(밀어서 뒤로).
  - **고른 줄**: 칸에 열린 목록 줄은 공용 보라 테두리 대신 옅은 배경(`#f3effd`) — 이 화면만(`integrations.css`), `globals.css` 공용 `SplitList` 표시는 그대로.

### 설정 › 연결 › Foldy 지원 접근 · 홈 띠 · 지원 보기 띠 (2026-12-14, PMS 0-G G5 · 커밋 전)
- 어드민 단계에게만: 설정 › 연결 목록 아래 「Foldy 지원 접근」 줄(승인 대기 숫자 배지) → `/mobile/settings/integrations/support-access`(`split-pane.ts` 패턴 · `MOBILE_SCREENS` 등록 — 태블릿은 목록 오른쪽 칸, 폰 · 폴드는 이동 · 밀어서 뒤로). 문 = `requireSupportAccessSession`(어드민 아니면 `/mobile`), 화면 조각은 PC 와 같은 `SupportAccessScreen variant="mobile"`.
- 구역: 승인 대기(승인 · 거절) · 열린 접근(「지금 닫기」 — 확인 없이 바로 + 토스트) · 기록. 거절은 공용 `BottomSheet`(X 없음)에서 이유(선택 500자). 시각은 회사 시간대 + 도시 이름.
- 홈(`/mobile`) 맨 위 한 줄 「Foldy 지원 접근 요청 · 이름 · 이유 (4시간)」(어드민만 · 링크는 이 설정 화면 — 대시보드로 가는 링크 없음). Foldy 안내 띠와 함께 서버가 첫 그림부터 그려 화면이 밀리지 않는다(`HomeNoticeBands`, 닫기 쿠키).
- 운영자가 지원 보기 중이면 위쪽 고정 띠 「비상 접근 중 · 회사 · 보기만 · 끝 시각 + 도시」 + 남은 시간 + 「보기 끝내기」 — 점검 운영자 띠와 같은 자리 · 같은 밀어내기(`html[data-sp-band]`), 둘이 겹치면 이 띠가 이긴다. 모바일 셸 본체는 안 바꿨다.

### 서비스 점검 덮개 · 운영자 띠와 셸 (2026-12-14, 커밋 전 · 문서 58)

- 덮개는 셸 밖에서 그린다: 루트 레이아웃의 `ServicePauseWatcher` 가 `document.body` 로 portal. 셸(상단 · 탭바 · 사이드바 · 시트)은 그대로 두고 그 위를 덮는다 — 셸에 점검 전용 헤더 · 상태를 넣지 않는다.
- 덮개 = `role="alertdialog"` · `aria-modal` · `data-native-back-overlay`(스와이프 뒤로 · 네이티브 뒤로 안 받음) · `data-swipe-back="off"` · Esc 무시. 뒤 화면에 `inert` 는 걸지 않는다(하이드레이션 불일치) — 포커스가 밖으로 나가면 제목으로 되돌린다.
- 운영자 띠는 맨 위 고정이고 위쪽 안전 영역까지 칠한다. 떠 있는 동안 `html[data-sp-band]` 로 `body` 를 「띠 높이 − 위쪽 안전 영역」만큼 내리고 셸 `main.h-dvh` 높이를
  그만큼 줄이며, 당겨서 새로고침 표시(`[data-ptr-indicator]`, fixed top-0)도 같은 양만큼 내린다 — 셸의 안전 영역 패딩(`pt-[env(safe-area-inset-top)]` 등)은 그대로 두고 두 번 들어가지 않게 빼는 방식.
  셸 파일은 고치지 않는다. 첫 그림은 서버가 `<html data-sp-band>` 로 잡는다(밀림 없음).
- 덮개가 떠 있는 동안 덮개 밖을 향한 키 입력은 막힌다(셸 전역 단축키 · 시트 Esc 포함).
- `/auth/*` · `/service-pause` 에서는 덮개가 없다.

### 떠 있는 유라 (2026-12-14, AI 손님 메시지 화면 층 · 커밋 전)
- 셸에 한 번만 붙인다(`mobile-shell.tsx` → `src/components/ai/yura-float.tsx`, `surface="mobile"`). 화면마다 따로 붙이지 않는다. 분할 칸 · 미리보기 iframe 안에서는 그리지 않는다.
- 보이는 사람: `guest_messages.view` 단계(어드민 · 매니저)만, 회사 AI 가 켜져 있을 때만 — 판정은 서버 `readYuraSnapshot()`(`src/lib/ai-yura/yura-server.ts`) 하나, 화면은 GET `/api/yura/snapshot`(no-store, 숨김이면 숨김 JSON — redirect 없음)으로 60초마다 묻는다. 스태프 · 회사 AI 꺼짐은 아예 그리지 않는다(스태프도 한 장은 묻는다 — 아래 「유라에게 묻기」 줄 때문, 2026-12-22 Y4b. 단 유라가 안 보이는 사람은 60초 주기 없이 첫 읽기와 창으로 돌아올 때만).
- 크기 폰 72px · 폴드/태블릿 88px(2026-12-15 64/68 에서 키움 — `yuraFloatSize()`). 88 은 폭 · 높이 모두 600 이상일 때만 — 가로로 눕힌 폰(844×390)은 72. 높이는 레이아웃 높이라 키보드로 바뀌지 않는다. 제자리에서 흔들리지 않는다(표정이 바뀐 뒤 4초만 살짝 움직임). 줄이기 설정이면 옅어지기만.
- 말풍선: 기본 「중요할 때만」(자주 · 중요할 때만 · 안 함), 사이 90초 이상 · 6초 보임 · 같은 말 다시 안 함 · 푸시로 이미 알린 건 안 함 · 초안은 중요하지 않음. 입력 칸이 열려 있거나 패널이 열려 있으면 말풍선 없음.
- 움직임: 짧게 다녀오기(해당 대화 줄 높이까지 위아래로만). 폰 · 폴드 · 태블릿은 0.25초 꾹 누른 뒤 끌기, PC 는 누르고 4px 움직이면 끌기(안 움직이고 누르면 판 열기). 숨기는 칸에 놓으면 오늘 숨김 + 5초 되돌리기 토스트 — 끄는 동안 보이는 표적 원(반지름 = 크기×7/16 반올림 — 폰 32 · 넓은 화면 39, `yuraHideZoneR`) 안에 손가락 · 커서가 들어갔을 때만 켜진다(원 밖의 아래 가운데는 평범한 자리, `inYuraHideZone`). 끄는 요소에 `data-swipe-back="off"`.
- **자유롭게 놓기(2026-12-14 사용자 결정):** 놓은 자리에 그대로 있다 — 옆으로 붙기 · 던지기 없음. 놓을 수 있는 칸 = 화면에서 안전 영역 · 머리 막대 · 폰 탭 바 · 폴드 레일 · 태블릿 사이드바(대시보드는 왼쪽 사이드바 · 위 머리)를 뺀 곳. 칸 밖으로 걸쳐 놓으면 0.2초(`cubic-bezier(0.23,1,0.32,1)`) 안으로 들어온다. 자리는 가까운 가로 끝 · 세로 끝에서의 거리로 들고 있어 창 크기 · 화면 방향이 바뀌면 같은 구석 기준으로 다시 맞춘다(작아진 창이면 칸 안으로).
- **자리는 저장하지 않는다(2026-12-14 사용자 결정):** 새로 들어올 때마다(새로 고침 · 새 탭 · 앱/PWA 다시 열기 · 다시 로그인) 오른쪽 아래 구석에서 시작하고, 그 뒤로는 사용자 마음대로. 옮긴 자리는 이 문서의 메모리(모듈 값)에만 — 화면 이동 · 셸 재마운트에는 그대로. **앱 · 탭이 뒤로 갔다가 새로 고침 없이 돌아오면 자리가 그대로다(2026-12-14 사용자 확인).** 예전 버전이 localStorage 에 남긴 자리(side · lift)는 읽지 않고 지운다. 판의 「처음 자리로」(오른쪽 아래가 아닐 때만 보임)로 구석에 돌려놓는다 — 예전 「자리 왼쪽/오른쪽」 고르기는 없앴다. 자리는 로그인 세션 단위: 사람 · 화면 종류가 다르면 첫 그림부터 구석, 로그인 화면이 뜨면(로그아웃 · 다시 로그인 — 페이지를 다시 불러오지 않는다) 비운다(`yura-home.ts`, `NavCachePurge`).
- **끌기 대신 쓰는 방법(WCAG 2.5.7):** 유라 버튼에 초점이 있으면 화살표 키로 16px(Shift 64px)씩 옮긴다(칸 안으로, 안내 문구 `float.keyHint`). 화살표 키 이동은 모션 없이 바로(자주 누르는 조작 — 움직임 줄이기와 상관없이). 판에 「왼쪽 아래로」(이미 그 자리면 숨김) · 「처음 자리로」(오른쪽 아래). 두 번째 손가락은 무시(첫 손가락만 끈다), 움직임 줄이기면 끄는 동안 늘어나기 · 기울기 없음.
- 스스로 움직인 뒤(대화 줄 다녀오기 · 답장 칸 비켜 서기 · 글자 위 비켜 앉기 · 시트/스크롤로 숨기) 늘 사용자가 놓은 자리로 돌아온다(구석 아님). 다녀오기 도중에 끌어 놓거나 키 · 판 버튼으로 옮기면 놓은 자리가 바로 이긴다(다녀오기 취소, 말풍선은 새 자리 기준으로 다시 붙음). 다녀오지 않았으면 말풍선이 끝나도 움직이지 않는다. 태블릿 사이드바를 접고 펼치면 본문 칸 폭이 바뀌므로 칸을 다시 재서 맞춘다(사이드바와 겹치지 않음).
- 말풍선 자리(`placeNearYura`): 유라가 아래쪽 절반이면 위, 위쪽 절반이면 아래. 가로는 더 넓은 쪽으로 펼치고 화면 가운데 근처면 유라 위 가운데. 늘 화면 안 · 유라를 가리지 않고 꼬리가 유라 가운데를 가리킨다. 등장은 꼬리 쪽에서 투명도 + 0.95→1, 0.18초. 위 · 아래 어디에도 다 안 들어가면(낮은 창) 몸통을 덮지 않게 유라 옆(꼬리도 옆). 대시보드 판도 같은 규칙(위 · 아래에 다 안 들어가면 유라 옆, 판 내용이 바뀌면 높이를 다시 잼), 폰 · 폴드 · 태블릿 판은 공용 `BottomSheet` 그대로. 움직임 줄이기면 커지지 않고 옅게만, 칸 밖에 걸쳐 놓으면 날지 않고 사라졌다 나타나기, 숨기기 표적에 놓으면 작아지지 않고 그 자리에서 옅게 사라짐.
- 처음 자리(구석)에서만 글자 · 배지 위에 앉으면 반 칸씩 위로 비켜 앉음 — 사용자가 놓은 자리는 그대로(답장 칸 · 탭 바는 원래 칸에서 빠져 있음). 일반 입력 칸에 커서가 있으면 숨고, 답장 입력 칸이면 작아져 옆으로 비킴. 시트 · 대화 상자가 열려 있으면 숨음. 폰은 스크롤 내릴 때 숨음.
- 누르면 공용 `BottomSheet`(X 없음): 「답을 기다리는 손님 N」 줄 · 유라 설정(말 거는 횟수) · 왼쪽 아래로 · 처음 자리로(그 자리가 아닐 때만) · 오늘은 숨기기. 말 거는 횟수 · 오늘 숨김은 사람마다 기기 localStorage(`foldy.yura.float.v1.mobile.<userId>`) — 자리는 저장 안 함.
- 폰 탭 바 가운데 실행 버튼(54px 원)도 장애물 — 아래 가운데에 놓으면 그 원 위에 선다(`YURA_OBSTACLES`). 숨기기 표적 높이는 탭 바 기준 그대로.
- 홈 빠른 실행은 유라 위치와 관계없이 네 칸을 같은 너비로 나누고 아이콘과 이름을 각 칸 가운데에 맞춘다. 제목은 왼쪽 정렬을 유지한다.
- 셸에는 얇은 입구(`yura-float.tsx`)만 들어가고, 그림 · 움직임 층(`yura-float-layer.tsx`)은 볼 수 있을 때만 `next/dynamic`(ssr 끔)으로 불러온다.
- 셸이 html 에 신호를 단다: `data-shell-chrome="shown|hidden"`(머리 막대가 숨을 때 유라도 숨음 — 따로 스크롤 기준 없음) · `data-shell-menu`(왼쪽 메뉴가 열려 있거나 닫히는 중). `[data-native-back-overlay]` · 대화 상자 · 시트가 화면 안에 보이면 숨음(화면 밖에 붙어만 있는 패널은 무시, 밀려 들어오는 움직임이 끝나면 다시 봄). 메뉴가 열리면 「오늘 숨김」 되돌리기 토스트는 닫힘 — 메뉴의 「유라 다시 보이기」 줄이 대신함.
- 숨어 있는 동안(오늘 숨김 · 스크롤 · 메뉴/시트 · 패널 · 입력 중)은 말을 걸지 않고 기록도 안 한다 — 가장 최근 사건 하나만 들고 있다가 다시 보일 때 말한다(`yuraMustDefer` · `createYuraDeferQueue`).
- 오늘 숨김은 이 기기 자정에 끝난다(사람별 기기 설정이라 — 읽을 때마다 시각 비교 + 자정 타이머 · 화면 다시 볼 때 재확인). 노치 · 가로 화면은 `env(safe-area-inset-*)` 를 재는 숨은 칸으로 피하고, 키보드가 올라오면 visualViewport 기준으로만 잰다.
- 「유라 다시 보이기」(2026-12-14 사용자 결정 · 2026-12-15 문구 · 태블릿 보강): 오늘 숨겼을 때만, 유라를 볼 수 있는 사람에게만 왼쪽 메뉴 고정 줄(`MobileMenuPanel` `actionItems`, `.mm__pinned` 안 `button.mm__row` — 폰 · 폴드 레일 햄버거)과 태블릿 사이드바 고정 줄 묶음(`MobileSideNav` `actionItems` — 서랍이 없어서)에 한 줄. 누르면 메뉴가 닫히고 유라가 바로 나온다(토스트 「되돌리기」와 같은 `showYuraAgain()`). 자정에 숨김이 풀리면 줄도 사라진다.
- 「유라에게 묻기」(2026-12-22 Y4b): 같은 고정 줄 자리(`actionItems` — 폰 · 폴드 서랍과 태블릿 사이드바가 같은 목록을 쓴다)에 한 줄, 「유라 다시 보이기」 위. **태블릿 접힌 레일에도 같은 목록이 아래 묶음의 아이콘 버튼(44px · `aria-label` · `title` = 줄 이름)으로 그려진다** — 사이드바를 펼치지 않고 누른다(「유라 다시 보이기」도 같이, `mobile-side-nav.tsx`). 레일 아래 묶음의 순서는 펼친 사이드바와 같다: 고정한 메뉴 → 유라 줄 → 버그 신고(2026-12-22 셸 감사). 서버 한 장 조회가 실패하면 마지막으로 받은 한 장을 그대로 두고 다음 주기에 다시 읽으므로 줄이 실패 한 번으로 사라지지 않는다. **손님 메시지 권한과 상관없이** 서버 한 장의 `chat` 이 참일 때만(그 회사 사람 AND 질문 문과 같은 회사 조건 — 모델 키 · 회사 AI 켜기 문 · 국외 처리 동의 · 회사 한도 0 아님 · 스태프 포함, `useYuraChatEntry` · `src/components/ai/yura-chat-entry.ts`). 회사 AI 가 꺼져 있거나 동의를 거뒀으면 줄이 없다. 셸은 한 장에서 불리언 하나만 구독한다(`useYuraSnapshotFlag` — 한 장을 다시 읽어도 셸 전체가 다시 그려지지 않는다). 누르면 메뉴가 닫히고 채팅 시트(공용 `BottomSheet` — 폰 92dvh · 폴드 760px · 태블릿 가운데 카드)가 열린다. 아이콘은 말풍선, 이름은 `dictionary.guestMessages.assist.yura.float.askYura`(ko · ja · en). 떠 있는 유라가 보이는 규칙은 그대로다 — 유라가 안 보이는 스태프에게는 진입(`yura-float.tsx`)이 채팅만 붙이는 조각(`yura-chat-only.tsx`)을 붙인다. 그래서 스태프도 GET `/api/yura/snapshot` 을 묻지만 **60초 주기는 없다 — 첫 읽기와 창으로 돌아올 때(`visibilitychange` · `focus`)만**(스태프의 한 장은 `visible:false` + `chat` 뿐 — 손님 숫자는 읽지 않는다). 분할 칸 · 미리보기 iframe 안에서는 줄이 없다. 자세한 내용 `docs/product/51b-yura-chat-design.md` §12-1.
- 「유라가 할 수 있는 일」(2026-12-30 Y6-0): `/mobile/settings/ai` 의 줄 → 자기 화면 `/mobile/settings/ai/yura`(밀어서 뒤로 가기 등록됨). 업무마다 단계를 시트에서 고른다. 보기는 AI 설정을 여는 사람, 바꾸기는 `guest_messages.manage` 만. PC 는 `/admin/settings/ai` 의 구역 — 서로 링크하지 않는다. 기준 51b §11-5.
- 움직임 값은 `src/components/ai/yura-motion.ts` 한 곳. 자세한 내용 `docs/product/51a-ai-guest-messaging-stage1-design.md` §8.
