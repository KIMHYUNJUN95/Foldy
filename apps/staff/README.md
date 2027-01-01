# Foldy 직원 앱 (React Native · Expo)

R2-2 「앱 틀」까지 들어 있다: 로그인(비밀번호 · Google) → 앱 메뉴 · 탭 → 화면은 웹 화면을 앱 안에 띄움. 설계 기준은 `docs/planning/23a-rn-r2-design.md`.
화면을 하나씩 네이티브로 바꿀 때 고칠 곳은 `src/shell/nativeScreens.ts` 한 곳이다 — 화면마다 한 줄(id · 여는 주소 · 컴포넌트)을 더한다. 지금은 둘이다: 서버가 켜는 홈(아래 「네이티브 홈」)과 빌드 때 시험용 스위치로 켜는 손님 메시지. 둘 다 안 켜면 모든 메뉴가 웹 화면으로 열린다.

## 설정 (빌드 때 넣는 값)

| 이름 | 내용 |
| --- | --- |
| `EXPO_PUBLIC_FOLDY_SERVER_URL` | Foldy 서버 주소. 출시 빌드는 `https://` 만 받는다(`http://` 는 개발 빌드에서만) |
| `EXPO_PUBLIC_SUPABASE_URL` · `EXPO_PUBLIC_SUPABASE_KEY` | 토큰 갱신에 쓰는 Supabase 주소와 공개 키(서비스 키는 절대 넣지 않는다) |
| `EXPO_PUBLIC_FOLDY_STORE_URL` | (선택) 「업데이트 필요」 화면의 스토어 버튼 주소. 없으면 버튼을 그리지 않는다 |
| `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` · `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` | (선택) Google 로그인용 OAuth 클라이언트 id. 없거나 모양이 틀리면 Google 단추를 그리지 않는다 — 아래 「Google 로그인」 |

값이 빠지거나 틀리면 앱은 설정 오류 화면만 보여 준다(어느 값이 틀렸는지는 개발 빌드에서만 보인다). 스토어 주소는 `https://` 만 받는다. 회사 이름 · 주소는 코드에 없다.

로컬 서버로 볼 때는 `127.0.0.1` 이 아니라 **`localhost`** 를 쓴다(예: `http://localhost:3107`). `127.0.0.1` 이면 Next 개발 서버가 보는 주소와 달라 웹 로그아웃이
403 으로 막힌다. Android 가상 기기는 `adb reverse tcp:<포트> tcp:<포트>` 를 서버 · Supabase · Metro 포트마다 해 둔다.

## Google 로그인

로그인 화면의 「Google로 계속하기」. 누를 때마다 새 nonce 를 만들고(32바이트 난수 → URL-safe 43자), 그 SHA-256 16진수를 Google 에 넘긴 뒤,
받은 id 토큰과 **원본** nonce 를 `POST /api/app/v1/auth/google` 로 보낸다. 그 뒤는 비밀번호 로그인과 같은 코드다(`src/core/session.ts` `enter`).
앱은 Supabase 를 직접 부르지 않는다. 라이브러리는 `react-native-nitro-google-signin` 2.3.1 + `react-native-nitro-modules` 0.37.2(버전 고정).

- **값이 없으면 단추가 없다.** iOS 는 두 값이 모두, Android 는 웹 클라이언트 id 가 `<숫자>-<영숫자>.apps.googleusercontent.com` 모양이어야 한다(`src/core/google.ts` `readGoogleConfig`).
- **값을 넣거나 바꾸면 네이티브부터 다시 빌드한다**(`npx expo prebuild` → `pod install` → 빌드). iOS 는 뒤집은 iOS 클라이언트 id 가 URL scheme 으로 들어가야 하고(`app.config.ts`),
  JS 만 다시 묶으면 단추는 보이지만 누를 때 실패 안내가 나온다. Podfile 의 `modular_headers` 세 줄은 값이 없어도 `app.config.ts` 가 항상 넣는다(없으면 `pod install` 이 멈춘다).
- 취소는 조용히 돌아온다. 로그아웃 · 기기 지우기 때 Google 쪽 로그인 상태도 지운다(3초 안에 안 끝나도 로그아웃은 끝난다).
- **계정 창을 기다리는 동안에는 Google 단추만 잠긴다.** 이메일 · 비밀번호 로그인은 그대로 쓸 수 있고, 비밀번호 로그인을 시작하면 기다리던 Google 시도는 무효가 된다(`core/google` `abandon`).
  계정 창이 5분 안에 답하지 않으면 실패 안내와 함께 단추가 풀리고, 그 뒤에 온 결과는 버린다. 입력칸까지 잠기는 것은 토큰을 서버에 보내는 구간뿐이고, 그 요청은 다른 API 와 같이 20초에 끊긴다(`core/api`).
- **늦게 온 로그인 응답은 들어가지 않는다**(비밀번호 · Google 공통, `core/session` 시도 번호). 응답을 기다리는 사이 다른 로그인으로 들어갔거나 로그아웃했으면, 그 응답으로는 들어가지 않고 서버가 연 세션(앱 · 웹)만 로그아웃 API 로 닫는다(닿지 못하면 한 번 더).
  응답 자체를 잃으면(20초 넘김 · 끊김) 앱이 토큰을 모르므로 닫을 수 없다 — 그 세션은 서버에 남는다.
- 「다시 시도」로 풀리지 않는 두 경우는 따로 안내한다: Google 계정의 이메일 확인이 안 끝남(`email_not_confirmed`) · 새 가입을 받지 않음(`forbidden` — 웹 사전 `auth.errors.signup_disabled`).
- 토큰 · 이메일은 로그에 남기지 않는다. Android 라이브러리는 계정 정보를 암호화한 앱 저장소에 두는데, 토큰을 받은 직후 · 로그아웃 때 · **앱을 켤 때** 마지막 계정의 id 토큰을 지운다.
  라이브러리의 `signOut` 은 이메일 · 이름 · 사진 주소는 지우지 않는다(`revokeAccess` 만 지우는데, 그러면 Google 연결 자체가 끊겨 매번 다시 동의해야 한다) — 앱 데이터를 지우거나 앱을 삭제할 때까지 남는다.
  켤 때 지우기는 기다리지 않아 시작이 늦어지지 않고, 지우는 중에 누른 Google 로그인은 지우기가 끝난 뒤(길어도 3초)에 계정 창을 띄운다.

### Google Cloud 에 등록할 클라이언트

세 종류를 한 Google Cloud 프로젝트 안에 만든다. 클라이언트 id 는 비밀값이 아니지만 코드 · 문서에 적지 않고 빌드 환경변수로만 넣는다.

| 종류 | 개수 | 등록에 필요한 값 | 쓰는 곳 |
| --- | --- | --- | --- |
| 웹 애플리케이션 | 1 | (없음) | `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` — id 토큰의 대상(aud). 서버 · Supabase 가 이 id 를 받아들이도록 설정돼 있어야 한다 |
| iOS | 앱 id 마다 1 | 번들 id — 정식 `app.foldy.staff`, 개발용 `app.foldy.staff.pilot` | `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` |
| Android | 앱 id · 서명 키마다 1 | 패키지 이름(정식 `app.foldy.staff`, 개발용 `app.foldy.staff.pilot`) + 그 키의 SHA-1 | 앱에 넣는 값은 없다(Google 이 패키지 · 서명으로 확인) |

Android 는 **서명 키가 다르면 클라이언트도 따로**다: 개발 빌드 키, 스토어 올리기 키, Play 앱 서명 키(Play Console › 앱 무결성에서 SHA-1 확인). 개발용 번들 id · 패키지 이름은 `app.json`, 정식은 `app.config.ts` 에 있다. 정식용 클라이언트는 따로 등록한다.

개발 빌드가 쓰는 키의 SHA-1 뽑기(`android/app/build.gradle` `signingConfigs.debug` → `android/app/debug.keystore`. `android/` 는 prebuild 가 만드는 git 무시 폴더라, 지우고 다시 만들어도 Expo 틀의 같은 키가 들어간다):

```sh
keytool -list -v -keystore android/app/debug.keystore -alias androiddebugkey -storepass android | grep SHA1
```

개발용 앱은 release 빌드도 이 개발 키로 서명한다(Expo 기본 틀). 정식 앱은 올리기 키로만 서명된다 — 아래 「정식 앱 만들기」.

### Google 로그인 문제 해결

**Android: 계정을 고른 뒤 아무 안내 없이 로그인 화면으로 돌아온다.** 서명 키(SHA-1)나 패키지 이름이 Google Cloud 의 Android 클라이언트와 맞지 않을 때 이렇게 된다.
라이브러리(Credential Manager)가 이 경우를 사람이 창을 닫은 것과 같은 「취소」로 돌려주고 구분할 단서를 주지 않아, 앱은 추측하지 않고 조용히 돌아온다
(오류 글이 설정 오류처럼 보일 때만 `DEVELOPER_ERROR` 로 와서 실패 안내가 나온다). 확인 순서:

1. 지금 설치한 빌드의 서명 SHA-1 이 Android 클라이언트에 등록돼 있는지 — 개발 키는 위 `keytool` 명령, Play 로 받은 빌드는 Play Console › 앱 무결성의 앱 서명 키.
2. Android 클라이언트의 패키지 이름이 `app.json` 의 `android.package` 와 같은지.
3. `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` 가 **웹** 클라이언트 id 인지(Android 클라이언트 id 를 넣으면 안 된다), 세 클라이언트가 같은 프로젝트에 있는지.
4. `adb logcat -s GoogleSignInController` — 라이브러리가 `Credential Manager cancellation after getCredential` 경고를 남긴다. 개발 빌드는 Metro 에도 확인할 곳을 알리는 경고가 한 줄 나온다(토큰 · 이메일 없음, `core/google` `googleCancelHint`).

**iOS: 단추는 보이는데 누르면 실패 안내가 나온다.** 값을 넣은 뒤 네이티브를 다시 빌드하지 않았다(뒤집은 클라이언트 id 의 URL scheme 이 없다) — 위 「값을 넣거나 바꾸면」 참고.

## 권한

`app.json` 에서 쓰지 않는 권한 문구를 꺼 둔다. 기능을 새로 쓰게 되면 여기서 먼저 켠다.

- 마이크: **직원 호출 통화에만** 쓴다(셀프 체크인 태블릿에서 손님이 건 전화 — 웹 화면의 통화). 녹음하지 않는다. iOS `NSMicrophoneUsageDescription`(본문은 영어, 번역은 `locales/*.json`), Android `RECORD_AUDIO` 와 통화 소리 길을 바꾸는 `MODIFY_AUDIO_SETTINGS`(물어보지 않는 권한). `expo-image-picker` 의 `microphonePermission` 은 iOS 본문과 **같은 글**이어야 한다 — `false` 로 두면 Android `RECORD_AUDIO` 를 막는다. 앱이 찍고 고르는 것은 사진뿐이다(`mediaTypes: ['images']`).
  - 웹 화면에 마이크를 주는 규칙은 `src/web/AppWebView.ts` `OWN_PAGE_MEDIA` 한 곳. iOS 는 묻는 곳과 맨 위 문서의 **호스트**가 같을 때만 주고 아니면 거절한다(라이브러리가 scheme · 포트는 안 본다). 맨 위 문서는 JS 의 답을 끝까지 기다려 우리 서버뿐이므로, 남는 틈은 우리 화면이 같은 호스트의 다른 포트를 틀로 여는 경우뿐이고 그런 화면은 없다.
  - Android 는 로컬 모듈 `modules/foldy-web-guard` 가 지킨다. 라이브러리(14.0.1)는 JS 가 250ms 안에 답하지 않으면 주소를 그냥 열고, 마이크 · 카메라 · 위치를 누가 묻는지 보지 않는다. 테두리(`src/native/webGuard.ts`)가 웹 화면을 감싸 ① 우리 서버가 아닌 주소는 맨 위에 열지 않고 ② 폼을 보낸 뒤 바깥으로 넘어가면 앞의 우리 화면으로 돌아가며(바깥 주소는 앱 안 브라우저로) ③ 묻는 곳과 맨 위 문서가 모두 우리 출처일 때만 권한을 넘긴다. 우리 출처는 빌드 설정 `EXPO_PUBLIC_FOLDY_SERVER_URL` 하나다(회사마다 다르지 않다).
  - 웹 화면은 모두 `AppWebView` 로 연다 — 라이브러리를 바로 쓰면 테두리가 빠진다. **라이브러리 판을 올릴 때**: 테두리는 `RNCWebViewClient` · `RNCWebChromeClient` 를 이어받는다. 두 클래스의 `shouldOverrideUrlLoading` · `onPageStarted` · `onPermissionRequest` 와 끼우는 때(`addEventEmitters`)를 다시 보고 `core/__tests__/web-frame.test.ts` 의 판을 고친다.
  - 같은 곳에서 소리에 누름이 필요하다는 규칙도 끈다 — 켜 두면 한 번도 안 누른 화면에서 호출 벨이 울리지 않는다.
- 카메라 · 위치: 사진 첨부와 **출퇴근 찍기**에 쓴다. 위치는 앞에 떠 있는 촬영 화면에서만 받는다. `expo-camera` · `expo-location` 의 문구는 `ios.infoPlist` 본문과 **같은 글**이어야 한다(다르면 플러그인 글이 덮는다). 백그라운드 위치 · 움직임 · 서비스는 모두 끄고 Android `ACCESS_BACKGROUND_LOCATION` 은 막아 둔다. `expo-camera` 의 `recordAudioAndroid` 는 `false`(마이크는 위 통화용뿐).
- Face ID: `expo-secure-store` `faceIDPermission: false` — 보안 저장소를 생체 인증 없이 쓴다(`requireAuthentication` 안 씀).

## 글꼴

웹과 같은 글꼴을 빌드 때 앱에 심는다(`app.json` 의 `expo-font`). 첫 화면부터 이 글꼴이라 바뀌며 깜빡이지 않는다. **글꼴 파일 · 설정을 바꾸면 네이티브 빌드를 다시 한다.**

| 파일 | 쓰는 곳 | 글자 순서(웹 `globals.css` 와 같다) |
| --- | --- | --- |
| `assets/fonts/FoldySansKR.ttf` | 한국어 · 영어 화면 | Geist(라틴 · 숫자) → Noto Sans KR → Noto Sans JP |
| `assets/fonts/FoldySansJP.ttf` | 일본어 화면 | Geist → Noto Sans JP → Noto Sans KR |
| `assets/fonts/FoldyMono.ttf` | 경과 시간 · 시각(`<AppText numbers>`) | Geist Mono 의 숫자 · 콜론 · 줄표만. 다른 글자가 섞인 글에는 쓰지 않는다 |

- 글자는 `AppText`, 입력칸은 `AppTextInput`(둘 다 `src/ui/AppText.tsx`) — 글꼴 · 커서 색 · Android 가로 전체 화면 입력창 끄기가 들어 있다. react-native 의 `Text` · `TextInput` 을 바로 쓰면 시험이 실패한다. `fontFamily` 를 직접 쓰지 않는다. 언어에 따른 고르기는 `src/app/_layout.tsx` 의 `FontProvider` 한 곳.
- 굵기는 지금처럼 `fontWeight` 400 · 500 · 600 · 700. 파일 하나가 가변 굵기라 굵기마다 파일을 두지 않는다. 다른 굵기를 쓰려면 스크립트의 축 범위와 `app.json` 을 함께 넓힌다.
- 한 언어의 글꼴들을 한 파일로 합친 까닭: iOS 는 글꼴에 없는 글자를 앱이 고른 다음 글꼴이 아니라 기기 글꼴로 넘긴다.
- 들어 있는 글자: 라틴 · 키릴 · 그리스 · 베트남어, 가나, 일본 한자(JIS 제1 · 2수준 + 이름용 확장), 기호. KR 은 한글 11,172자 전체와 한국 한자까지, JP 의 한글은 자주 쓰는 2,350자만(크기 때문). 이모지 · 중국어 간체 일부 · 태국어 · 아랍어 등은 기기 글꼴로 나온다.
- Android 7.1 이하는 가변 굵기를 못 그려 기기 글꼴을 쓴다. Android 글꼴은 압축하지 않고 담는다(`app.config.ts` `withUncompressedFonts` — 메모리를 아낀다).

다시 만들기(원본은 `google/fonts` 의 정해 둔 커밋에서만 받고 체크섬을 확인한다. 같은 입력이면 같은 파일이 나온다):

```bash
python3 -m venv <빈 폴더>/venv && <빈 폴더>/venv/bin/pip install fonttools==4.60.1
<빈 폴더>/venv/bin/python -I scripts/build-fonts.py <원본을 받을 새 폴더>
```

라이선스는 모두 SIL OFL 1.1 이고 원문은 `assets/fonts/OFL-*.txt`(Geist Mono 는 Geist 와 같은 파일). Noto 원본에 이름 예약(「Source」)이 있어 합친 글꼴은 「Foldy Sans」로 이름을 바꿨다.

## 구성

| 위치 | 내용 |
| --- | --- |
| `src/app/` | Expo Router 화면: `index`(갈 곳 정하기) · `login` · `main`(앱 틀) · `dev/chat`(대화 시험판 — 개발 빌드에만 들어가고 정식 번들에는 코드가 없다) |
| `src/core/` | 순수 로직(테스트 있음). 판정은 여기 한 곳씩: `session` 로그인 흐름 전체 · `vault` 로그인 한 덩어리 저장과 세대 · `refresh` 토큰 갱신(한 번에 하나, 옛 세대 결과는 버림) · `api` 호출과 제한 시간 · `parse` 서버 응답 모양 · `login` 로그인 결과 · `handoff` 웹 화면 로그인 넘기기 · `urls` 주소 종류 · `nativeRoutes` 주소 → 네이티브 · 웹 · `scrollTop` 상태 줄을 누르면 무엇이 올라가나 · `openPage` 웹 화면 보내기 · 맨 위로 · `pagePainted` 웹 첫 문서가 그려졌나 · `pageGuard` 새 창 · 파일 가로채기 · `promptReset` 앱을 켤 때 한 번 이름 · 카드 안내의 「나중에」 지우기 · `home` 첫 화면은 늘 홈 · 홈 자리를 웹 ↔ 네이티브로 바꾸기 · `companion` 동반 웹 화면이 앞에 나오는 때와 다시 띄우는 때 · `splash` 로고 화면의 시간 · 자리 · 언제 트는가 · `back` Android 뒤로 키 · `pane` 웹 화면이 죽었을 때 · `config` · `version` · `menu` · `menuSearch` 메뉴 찾기와 새 소식 점 · `reveal` 메뉴를 놓았을 때 여닫기 판정 · `askGate` 확인 창의 답 한 번 · 한 번에 하나 · 대상 비교 · `sheetLife` OS 시트의 여닫기 순서와 크기 · `menuPick` OS 메뉴에서 고른 것을 누구에게 언제 하나 · `menuHold` 메뉴가 사라지는 동안 앱의 누름 막기 · `keyboard` 자판 신호와 높이 · `tabEdit` 하단 탭 편집 · `layout` |
| `src/session/SessionProvider.tsx` | `core/session` 을 네이티브 저장소 · API · 화면에 이어 붙이기만 한다. 흐름은 여기에 쓰지 않는다 |
| `src/native/` | `tokenStore` 보안 저장소(`foldy.session` 한 줄에 사용자 · 회사 · 앱 토큰 · 웹 상태) · `refreshExchange` Supabase 갱신 · `webData` 웹 쿠키와 저장소 지우기 · `scrollTop` iOS 상태 줄 누르기 |
| `modules/foldy-web-data/` | 위 `webData` 의 네이티브 모듈(Swift · Kotlin). 고치면 앱을 다시 빌드해야 한다 |
| `modules/foldy-web-guard/` | Android 웹 화면의 맨 위 문서 · 권한을 우리 서버로 묶는 테두리(Kotlin, 위 「권한」). iOS 에는 없다. 고치면 앱을 다시 빌드해야 한다 |
| `modules/foldy-scroll-top/` | 위 `scrollTop` 과 물러난 웹 화면의 초점 놓기(`src/native/webFocus.ts`)의 iOS 네이티브 모듈(Swift). Android 에는 없다. 고치면 앱을 다시 빌드해야 한다 |
| `src/login/` | 로그인 화면 · 캡차 웹 화면. 웹 로그인의 모바일 모양과 같은 두 단계 — ① Google → 「또는」 → 이메일 ② 이메일 + 비밀번호(두 칸이 함께 있어 자동 채우기 · 저장이 된다). ①은 형식만 보고 서버를 부르지 않는다. 약관 · 도움말은 앱 안 브라우저, 가입 · 비밀번호 찾기는 기기 브라우저로 연다(아래 「바깥 주소」). 판단(형식 · 인사말 · 링크 · Android 뒤로)은 `core/loginForm` |
| `src/yura/` | 떠 있는 유라(네이티브 화면 위): `YuraFloat`(그림 · 누르기 · 꾹 눌러 옮기기) · `YuraUndoToast`(오늘 숨김 되돌리기) · `yuraArt.generated.ts`(웹 그림에서 만든 것 — `npm run gen:yura`, 손으로 고치지 않는다). 판정 · 자리 계산은 `src/core/yura.ts` |
| `src/splash/` | 로고 화면: `SplashGate`(언제 띄우고 걷나) · `SplashLogo`(그림) · `signals`(첫 화면이 열렸다 · 로그인 단추 자리 · 다시 틀어도 되나) |
| `src/shell/` | 앱 틀: 아래 탭(넓이 600 미만) · 왼쪽 레일 78(600~1247) · 사이드바 248(넓이 1248 · 높이 600 이상) · 메뉴 · 회사 바꾸기 · 로그아웃 확인. 레일 · 사이드바를 그리는 동안 웹 문서에 `data-staff-app-nav="rail"` 을 달아 웹 머리의 메뉴 · 알림 · 내 정보 단추를 숨긴다. 하단 탭은 웹 화면 위에 **겹쳐** 그리고, 웹 문서에 `data-staff-app-tabbar="overlay"` 와 `--staff-app-tabbar-h`(덮는 높이)를 달아 웹이 본문 아래를 비우게 한다(레일 · 사이드바 · 자판이면 `off`). 웹이 `chrome { scrolled: true }` 를 보내면 탭 바가 아래로 미끄러져 숨는다 — 웹 화면 크기는 그대로다. 이 값은 화면마다 따로 들고 있어 다른 탭에 다녀와도 남고(`core/paneState`), 새 문서가 열리면 풀린다. 네이티브 화면은 탭 바 높이만큼 아래를 비우고 스크롤로 숨기지 않는다. 웹이 `modal { open }` 을 보내면 탭 바를 치우고 레일 · 사이드바를 웹 시트 바탕과 같은 색으로 덮어 못 누르게 한다(`Dim.tsx`, 새로 읽기 · 읽기 실패 · 로그아웃 · 회사 바꾸기 때 풀림). 배지는 웹이 보낸 값을 통째로 바꿔 들고 있는다(없는 키 = 0) |
| `src/web/` | 앱 안 웹 화면(`WebPane`) · 로그인 넘기기 전용 숨은 웹 화면(`HandoffView`). UA 표시는 `userAgentTag()` 하나(`FoldyStaff/x.y.z` — 시험으로 지킴). 키보드가 올라오면 웹 화면 칸을 키보드만큼 줄인다(`useKeyboardOverlap` — 머리가 밀려 올라가지 않고 입력 줄이 키보드 바로 위), iOS 키보드 위 보조 줄은 숨긴다. iOS 뒤로 손짓: 화면 왼쪽 끝 24px 은 웹 화면 자체 손짓(`allowsBackForwardNavigationGestures`), 그 안쪽은 웹의 밀어서 뒤로가 맡는다 |
| `src/home/` | 네이티브 홈: `HomeScreen`(머리 · 날짜 · 구역의 자리) · `ui/` 구역(띠 · 출근 · 체크인/아웃과 손님 시트 · 공지 · 청소 · 빠른 실행 · 기록) · `view` 배치와 글(순수) · `noticeDismiss` Foldy 안내 닫기 · `store` `GET /home` 읽기와 다시 읽기 · `parse` 구역별 읽기 · `live` 실시간. 아래 「네이티브 홈」 |
| `src/attendance/` | 네이티브 근태 홈(`/mobile/attendance` 만, 서버 스위치 `attendance`): `AttendanceScreen` · `ui/`(고리 · 상태별 단추 · 안내 · 바로가기 · 퇴근 안내 시트) · `view` 상태표와 글(순수) · `gate` 이른 출근 막기 계산 · `store` `GET /attendance` 읽기와 휴게 · 안내 쓰기 · `parse` 구역별 읽기 · `look` · `icons` 웹과 같은 색 · 모양 · `payMask` 급여 가리기. 출근 · 퇴근은 `capture/`(QR + 위치)가 앱 안에서 찍는다. 자리 · 스위치 · QR 토큰 규칙은 `core/attendance`. 문서 `docs/planning/23a` §7-23 · §7-24 |
| `src/i18n/` | 앱 문구 ko · ja · en(`messages.ts`) + 웹 사전에서 뽑은 문구(`webCopy.generated.ts`) |
| `src/pilot/` | R1 대화 화면 시험판(가짜 데이터) — 아래 「대화 화면 시험판」 |

- 메뉴 · 탭 · 회사 이름 · 권한은 서버 `/api/app/v1/me` 가 준 것만 그린다. 앱은 권한을 계산하지 않는다. 모르는 메뉴 id 는 기본 아이콘으로 그린다.
- 메뉴 이름과 로그인 문구는 웹 사전(`src/lib/i18n.ts`)에서 뽑는다. 웹 사전을 고치면 `npm run gen:copy` 로 다시 만든다 — 어긋나면 `npm test` 가 실패한다.
- 토큰은 로그 · 오류 글에 넣지 않는다. 웹 토큰은 웹 화면에 쿠키가 심기면 바로 지운다.
- 로그인 · 로그아웃 · 앱을 새로 깐 뒤 첫 실행에는 웹 쿠키 · 저장소 · 캐시 · 서비스 워커를 모두 지운다. 지우지 못하거나 8초 안에 끝나지 않으면 다음 사람을 들이지 않는다(다시 로그인하면 새로 지운다). 회사 바꾸기는 쿠키만 남기고, 지우지 못하면 새 회사 화면을 열지 않고 모두 지운 뒤 다시 로그인으로 간다
  (Android 는 쿠키를 속성째 들고 있다가 모두 지운 뒤 되돌린다 — `WebStorage.deleteAllData()` 는 서비스 워커와 그 캐시를 남긴다).
- 로그아웃은 서버 쪽 닫기(웹 3초 포함)를 6초로 묶고, 그 뒤 기기 것을 꼭 지운다.
- **확인 · 안내 창은 OS 것**: `src/ui/confirm.ts` 의 `useConfirm(대상)` · `notice()` 만 쓴다(`Alert` 를 직접 부르면 시험이 막는다). 답은 한 번만 오고 둘이 겹쳐 뜨지 않으며, 떠 있는 사이 대상(대화 · 회사)이 바뀌거나 화면이 사라지면 「예」여도 false 다. 앱이 뒤에 있으면 확인은 바로 false, 안내는 돌아온 뒤에 뜨고, 다른 창이 떠 있으면 안내는 줄을 선다. 누르면 창은 바로 닫히므로 하는 중 · 실패는 원래 화면이 보여 준다(로그아웃은 `shell/BusyCover.tsx`). Android 는 바깥 누르기 · 뒤로가 취소.
- **시트는 OS 것**: `src/ui/NativeSheet.tsx` 하나만 쓴다(react-native-screens 의 `FormSheet`, iOS `UISheetPresentationController` · Android Material BottomSheet). 앱 창 맨 위에 떠서 어디서 불러도 탭 바 · 레일까지 덮는다. X 단추는 없다 — iPhone 가로만 예외다(OS 가 전체 화면으로 띄워 끌어내릴 수 없으므로 `NativeSheet` 가 스스로 그린다).
  - `onClose` 는 어떻게 닫든 한 번, `onClosed` 는 다 내려간 뒤 한 번. **다음 시트나 OS 화면(사진 고르기)은 `onClosed` 에서 연다** — 내려가는 중에 열면 iOS 가 무시한다. 내용은 떠 있는 동안만 있으니 지키고 싶은 글은 시트 밖에 둔다.
  - `locked` 는 iOS 만 막는다. Android 는 하는 중에도 내려가므로 결과를 따로 알려야 한다(`OrgSwitchSheet`).
  - 다른 탭으로 옮기면 그 화면의 시트를 닫는다(`SheetScope`). `useScrollTopLayer` 는 안에서 부른다.
  - 라이브러리가 「시험용」으로 표시한 API 라 판을 올릴 때 이 파일을 다시 본다. iOS 는 `RNS_GAMMA_ENABLED=1` 로 지은 앱에만 들어 있다 — expo-router 의 플러그인이 Podfile 에 넣어 prebuild 뒤에도 남는다.
- **단추에 붙는 고르기는 OS 메뉴**: `src/ui/NativeMenu.tsx` 하나만 쓴다(`@react-native-menu/menu` 2.4.1 고정 — iOS UIMenu · Android PopupMenu, 다른 파일이 직접 부르면 시험이 실패한다). 대화 「더 보기」 · 번역 언어 · 사진 넣기 · 목록 거르기 셋 · 메뉴 판의 계정 줄이 쓴다. 안내 글이나 입력이 있으면 메뉴가 아니라 시트다(AI 켜고 끄기).
  - 단추 모양은 `children` · `contentStyle` 로 그대로 그린다. 안에 `Press` 를 넣지 않는다. 누르는 반응(줄어들기 · `pressedStyle`)은 부품이 공용 `Press` 로 준다. 메뉴를 여는 것은 iOS 는 네이티브 단추, Android 는 `Press` 다(라이브러리가 짧은 탭만 받아 길게 누르면 안 열려서). 누르는 자리는 `contentStyle` 크기다 — `hitSlop` 은 Android 에서 듣지 않아 받지 않는다.
  - `target`(대화 · 회사)을 꼭 준다. 떠 있는 사이 대상이 바뀌거나 다른 탭으로 가면 메뉴를 닫고, 늦게 온 고르기는 버린다.
  - 시트 · 화면 · 사진 고르기를 여는 줄은 `opens: true` — 메뉴가 다 사라진 뒤에 부른다(iOS 는 닫히기 시작한 신호 뒤 0.45초, `MENU_LEAVE_MS`). 그사이에는 앱 틀의 `MenuShield` 가 누름을 막아 두 화면이 겹치지 않는다.
  - 고른 것은 `on` 하나만. 자판은 내리지 않는다. 덧붙이는 짧은 말은 `note` — iOS 는 부제, 부제가 없는 Android 는 줄 끝에 「 · 」로 붙는다. Android 메뉴에는 제목도 없으니 뜻은 단추 이름과 줄 글자로 전한다.
  - 네이티브 코드가 있어 판을 바꾸면 앱을 다시 빌드한다.
- **Android 강조 색**: `app.json` 의 `primaryColor` 하나(브랜드 보라). `app.config.ts` 가 앱 테마의 `colorAccent` 로도 넣어 확인 창 단추 · 메뉴 체크 · 커서가 이 색이 된다. 바꾸면 `npx expo prebuild` 부터.
- 글자는 `src/ui/AppText.tsx`(기기 글자 크기 1.35배까지).
- **바깥 주소는 한 곳에서**: `src/native/openOutside.ts` 의 `useOpenOutside()(주소, 어디서)` 만 쓴다(다른 파일이 `expo-web-browser` 나 `openURL` 을 부르면 시험이 실패한다). 무엇으로 열지는 `core/outsideLink.ts`.
  - 웹 주소는 앱 안 브라우저(iOS SFSafariViewController · Android Custom Tabs). 주소가 보이고, 쿠키가 앱 안 웹 화면과 따로라 우리 로그인 · 토큰은 실리지 않는다. 머리말(`additionalHeaderFields`)은 쓰지 않는다.
  - OS 로 여는 것: 지도(Google · Apple) · Airbnb · Booking.com · 스토어 — 휴대폰에 앱이 있으면 앱으로, 없으면 기기 브라우저로. Google · Airbnb 의 국가 도메인은 앱 연결을 확인한 것만 적어 두었고, 목록 밖은 앱 안 브라우저로 연다. 전화 · 메일 · 문자(우리 화면 안의 링크만).
  - 어디서: `message` 손님 글(웹 주소만) · `web` 우리 화면 · `device` 늘 기기 브라우저(가입 · 비밀번호 찾기 · PC 화면 · 스토어). **가입 · 비밀번호 찾기를 앱 안 브라우저로 바꾸지 않는다** — 확인 메일의 링크는 가입을 시작한 브라우저에서만 이어지고, 비밀번호 찾기 화면에서 가입 탭으로 넘어갈 수 있다.
  - 그 밖의 주소(`javascript:` · `file:` · `intent:` · 사용자 정보가 든 주소)는 열지 않는다. 앱 안 브라우저를 못 띄우면 OS 로, 그것도 안 되면 안내 창.
- 웹 화면은 우리 서버 주소만 앱 안에서 열고, 다른 주소와 PC 화면(`/admin` · `/ops`)은 위 규칙으로 넘긴다. 웹이 보내는 신호는 `parseStaffWebMessage` 를 통과한 것만 쓴다.
- 메뉴 · 하단 탭 · 레일의 모양과 움직임은 웹 셸(`src/components/shell/*`)과 같은 값이다. 웹에서 바꾸면 여기도 같이 바꾼다. 하나만 일부러 다르다: 메뉴의 고른 줄은 왼쪽 막대 없이 옅은 배경만.
- 켤 때 · 로그인 직후 · 회사를 바꾼 뒤에는 하단 탭 순서와 상관없이 **항상 홈**(`/mobile`)이다. 홈을 하단 탭에서 뺀 사람은 메뉴 자리에서 홈이 열리고 고른 탭이 없다. Android 뒤로의 마지막도 홈 → 나가기.
- 주소를 여는 길(메뉴 · 탭 · 웹 화면 안의 링크 · 네이티브 화면이 여는 링크)은 모두 `core/nativeRoutes` 의 `resolveHref` 로 정한다. 네이티브 화면이 「열 수 있다」고 한 주소만 네이티브로 가고, 모르는 하위 주소 · 스위치가 꺼진 화면 · 이 사람 메뉴에 없는 화면은 웹이다.
- **화면 쌓기**: 네이티브 화면의 「목록 → 상세」는 공용 `src/ui/NativeStack.tsx` 하나로 만든다(react-native-screens — iOS UINavigationController · Android Fragment). 밀기 · 가장자리 끌기를 손으로 만들지 않는다. 머리는 화면이 그리고 OS 내비게이션 막대는 숨긴다.
  밀어서 뒤로는 iOS 만: iOS 26 부터 화면 어디서나(OS 기본), 그 전은 왼쪽 가장자리(레일이 있으면 칸의 왼쪽 끝 50). Android 는 뒤로 키이고, `predictiveBackGestureEnabled` 가 꺼져 있고 이 스택도 지원하지 않아 예측 뒤로 미리보기는 없다.
  화면을 닫는 정리는 실제로 사라진 뒤에만 한다(`onDismissed` 밀어서 · `onAppear` 단추로 — 아래 화면이 다 나타났을 때. 신호가 1초 안에 안 오면 그냥 정리한다). 무엇이 쌓이는지는 화면마다 순수 규칙으로 둔다 — 메시지는 `messages/stack.ts`. 두 칸의 오른쪽도 같은 스택(움직임 없음)이라 폭이 바뀌어도 대화의 읽던 자리 · 쓰던 글이 남고, 목록은 보던 줄에서 다시 시작한다.
  밖에서 비운 대화(회사 바꾸기 · 권한 · 목록 주소)는 스택을 새로 만들어 움직임 없이 끊는다 — 앞 회사 글이 비치지 않게.
  스택은 늘 화면 끝까지 차고, 하단 탭은 첫 화면이 안고 있다(`TabRoot` · 화면이 받는 `tabBar`) — iOS 의 `hidesBottomBarWhenPushed` 처럼 목록과 함께 밀려 나가고 함께 돌아온다. 네이티브 화면을 보는 동안 앱 틀은 탭을 그리지 않는다(보이는 탭은 늘 하나).
  자판에 붙는 줄은 `KeyboardStickyView` 대신 `src/ui/keyboardDock.ts` 를 쓴다 — 밀어서 뒤로 가는 동안 줄이 자판 뒤로 내려앉지 않는다.
- **하단 탭 다시 누르기**(iOS · Android 같음, 레일의 탭도): 지금 보고 있는 탭을 누르면 하위 화면에서는 그 탭의 첫 화면으로, 첫 화면이면 맨 위로. 웹 탭은 웹 탭 바처럼 첫 화면에서 `foldy:tab-retap` 도 알린다. 네이티브 화면은 `registerRetap` 으로 맡긴다 — 메시지는 대화 · 손님 정보가 목록을 덮고 있으면 목록으로(쓰던 답장은 남음), 목록이 보이면 맨 위로. 메뉴로 연 화면 때문에 불만 켜진 다른 탭은 옮기기만 한다(그 탭에서 쓰던 글이 남게 — `core/paneState.ts` `tabPress`). 목록 주소(메뉴 「메시지」 · 웹 링크)로 열면 대화가 아니라 목록이 나오고, 탭으로 돌아올 때는 보던 대화 그대로다.
- **iOS 상태 줄 누르기 → 맨 위로**: OS 의 `scrollsToTop` 을 쓴다. iPhone 은 켜진 스크롤이 둘 이상이면 아무것도 하지 않으므로 많아야 하나만 켠다(`core/scrollTop`). 메뉴 · 시트가 열리면 맨 위의 것 안 목록만(`useScrollTopLayer`), 네이티브 목록은 그 목록, 대화 화면(웹 · 네이티브)과 웹 시트가 열린 화면은 없음, 태블릿 두 칸은 목록 쪽.
  새 `ScrollView` · `FlashList` 는 `scrollsToTop` 을 꼭 적는다(시험이 막는다). `NativeSheet` 는 스스로 부른다 — 직접 그리는 메뉴 · 창만 `useScrollTopLayer(open)` 을 부른다.
  - 웹 화면은 웹뷰를 모두 끄고, 화면 뒤에 깔린 감시용 스크롤(`ScrollTopWatcher`)이 신호를 받아 웹 셸의 스크롤 칸을 올린다. 웹 안쪽 `UIScrollView` 를 직접 켜는 길은 버렸다: WebKit 이 그 뷰를 화면마다 새로 만들고 만들 때마다 `scrollsToTop = NO` 로 되돌리며(`ScrollingTreeScrollingNodeDelegateIOS.mm`), 새로 생겼다는 공개 신호가 없다.
- **웹 화면 첫 자리 표시**(`web/PagePlaceholder`): 로그인 넘기기부터 그 탭의 첫 문서에 본문이 들어올 때까지. 200ms 안에 열리면 보이지 않는다. 머리 줄 · 여백은 웹 셸과 같은 자리라 웹 셸을 바꾸면 여기도 바꾼다. 이미 열린 탭으로 돌아올 때는 나오지 않고, 웹 화면이 죽어 새로 읽을 때 · 연결 실패 뒤 다시 시도할 때는 나온다. 본문 안쪽에 로더가 남은 화면(홈)은 로더가 끝날 때까지, 길어도 본문이 온 뒤 1.5초까지 기다린다. 첫 주소가 앱에서 못 여는 곳으로 넘어가면 실패 화면으로 끝낸다.
- 로고 화면은 웹 `app-splash.css` 와 같은 값이다(시험이 비교한다). 하루 첫 실행 · 로그인 직후는 전체 모션, 그 외 켤 때와 30초 넘게 떠났다 돌아올 때는 막대 모션 없이 모인 로고(떠난 사이 날짜가 바뀌었으면 그날 첫 실행이라 전체 모션). **어느 쪽이든 로고 아래 「Foldy」와 한 줄 소개가 나오고 마지막 모양은 같다** — 켤 때 짧은 쪽은 시스템 시작 화면의 가운데 로고가 그대로 올라가며 글자가 뒤따르고(0.3초, 머무는 시간 0.52초), 움직임 줄이기는 진하기만 바뀌며, 돌아올 때는 처음부터 제 모양이다(23a §7-29). 하루는 **기기 날짜**. 홈의 첫 문서가 열릴 때까지 이어지고, 3.5초에 걷기 시작해 4초엔 무조건 치운다. 떠났다 돌아온 재생은 시트 · 메뉴 · 자판이 없고 탭 바가 보이는 웹 탭 화면에서만 튼다.
- 시스템 시작 화면(`expo-splash-screen`)의 그림 `assets/splash.png` 은 앱의 첫 로고와 자리 · 색이 같아야 한다. 저장소 루트의 `scripts/dev/generate-app-icons.mjs` 가 만든다. 그림이나 `app.json` 설정을 바꾸면 `npx expo prebuild` 부터 다시 한다.
- 다른 탭을 보는 동안에도 화면은 그 자리 그 크기로 살아 있다. 숨기는 규칙은 `core/paneVisibility` 한 곳이다 — display none 으로 숨기면 iOS 가 웹 화면을 없애 돌아올 때 처음부터 다시 열린다(시험이 막는다). 숨은 웹 화면에는 `document.visibilityState` 를 `hidden` 으로 보여 주기 조회 · 실시간 다시 읽기를 쉬게 한다.
- 메뉴는 뒤에 있고 본문 전체가 카드처럼 밀린다(`Reveal.tsx`). 본문의 부모를 바꾸거나 `key` 를 달지 않는다 — 웹 화면이 다시 읽힌다.
- 가운데 단추 「실행」은 빠른 실행(`/me` 의 `quickActions`) → 하단바 편집 시트다. 편집은 시트를 닫을 때 `PUT /api/app/v1/bottom-tabs` 로 저장하고, 먼저 화면에 반영한 뒤 실패하면 되돌린다(`core/session` `saveBottomTabs`).

## 손님 메시지 읽기 (R2-3) — 네이티브 화면, 시험용 스위치

`src/messages/` 가 손님 메시지 **읽기** 화면이다(목록 · 검색 · 대화 · 사진 · 예약 요약 · 자동 안내 기록 · 내부 메모 · 넘긴 일 표시 · 실시간). 답장 · 메모 쓰기 · 처리 끝 · 나중에 · 번역은 아래 「손님 메시지 쓰기 (R2-4)」에 있다.

- **기본은 웹 화면이다.** `EXPO_PUBLIC_NATIVE_MESSAGES=1` 을 빌드(Metro) 때 넣어야만 메시지 탭 · 알림 · 링크가 네이티브 화면으로 열린다(스위치는 `src/shell/nativeScreens.ts`, 여는 주소는 `src/messages/switch.ts` — 목록과 대화뿐이고 과거 답장 후보 등은 웹).
  스위치가 꺼진 정식 번들에는 화면 코드가 들어가지 않고, `npm run check:bundle` 이 표식(`native-messages-screen`)으로 확인한다. R2-4 가 끝나기 전에는 출시 빌드에 이 값을 넣지 않는다.
- 서버: `/api/app/v1/guest-messages`(목록 · `rows` · `search`(POST — 검색어를 주소 · 로그에 싣지 않는다) · 대화). 계약은 `src/core/contract.ts` 가 다시 내보낸다.
- 순수 로직(시험 있음): `inbox.ts`(목록 합치기 · 처리 끝 더 보기) · `thread.ts` · `body.ts`(본문 조각 — 웹과 같이, 링크 글이 실제 주소 하나뿐일 때만 실제 주소를 숨기고, 글자 차례를 뒤집는 문자를 뺀다. 번역문은 그대로) · `live.ts`(신호 묶기 · `liveMaxKeys` 넘으면 전체 다시 읽기) · `realtime.ts`(구독 수명) ·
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
- 건물 이름: `/me` 의 `buildingNames` 와 계약의 `localizeAppBuildingName()` 으로 **그릴 때만** 바꾼다(`places.ts` — 목록 줄 · 대화 머리 · 손님 정보 · 건물 고르기 · 검색 결과). 거르기로 보내는 값은 기준 이름 그대로다.
- 대화 머리: 처리 끝 표시는 AI 칩과 같은 높이 · 모서리(`headChip`), 좁은 폭에서는 넘긴 일을 둘째 줄에 적는다(`handoffInSub`).
- 폰 머리: 메뉴 · 알림(숫자는 웹 화면이 알려 준 값) · 내 정보 — 웹 머리와 같은 자리. 알림 · 내 정보는 앱 안 웹 화면으로 연다. 레일 · 사이드바가 있으면 거기에 있어 숨긴다.
- 「메시지 | 피드백」 탭 줄: 서버가 `/me` 메뉴의 `tabs` 로 둘 이상 줄 때만 보인다(웹과 같은 권한). 피드백은 웹 화면으로 열고, 거기서 「메시지」를 누르면 네이티브 화면으로 돌아온다(`resolveHref`).
- **「받는 통로 멈춤」 경고**는 웹과 같이 찾기 칸 위에 보인다(찾는 중에도 그대로)(`ui/StallNotice.tsx`, 아래 「R2-4 2차」).
- 시각은 웹 손님 메시지와 같이 도쿄 기준으로 고정이다(`format.ts`). 웹이 회사 시간대로 바뀌면 같이 바꾼다.
- **메시지 본문 · 손님 정보는 메모리에만 둔다**(기기 저장소 · 로그에 남기지 않는다).
- 사진은 `expo-image` 의 **메모리 전용 캐시**로 그린다(`src/native/photoCache.ts` — 작게 보기 · 크게 보기 모두, 기기 디스크에 남기지 않는다). 스토어가 비워질 때마다(로그아웃 · 회사 바꾸기 · 401 · 403) 메모리 캐시도 버린다.
- 사진 크게 보기(`ui/PhotoViewer.tsx`, 셈은 `core/photoZoom.ts`): 좌우 넘기기 · 두 손가락 확대(4배까지) · 두 번 두드려 확대 · 아래로 밀어 닫기. 확대한 동안에는 넘기지 않는다. 손짓은 `react-native-gesture-handler`(직접 의존성)로 받는다. 확대하면 선명한 사진을 위에 겹치고, 그 사진을 못 읽으면 보이던 사진 그대로 둔다. 다른 쪽으로 넘어가면 겹친 사진을 놓는다. 쪽 번호와 닫기 단추는 밝은 사진 위에서도 보이게 어두운 바탕을 깐다. Android 의 `Modal` 안에는 `GestureHandlerRootView` 가 따로 있어야 한다.
- 시트는 끌어내리기 · 바탕 누르기 · Android 뒤로 · 화면 읽기의 닫기 동작으로 닫는다.
- 사진: `mediaExpiresAt` 이 지나면 대화를 다시 읽고, 그림을 못 불러오면 한 번만 다시 읽은 뒤 웹과 같은 대체 모양(「사진을 불러오지 못했어요」 + 원본 열기)을 보여 준다.
- 폰 · 폴드는 목록 → 대화 → 손님 정보가 OS 스택으로 밀려 들어오고(위 「화면 쌓기」), 태블릿(기기 넓이 1000 · 높이 600 이상 — 웹의 태블릿 기준과 같다. 앱 틀이 레일인 1000~1247 도 든다)은 목록 | 대화 두 칸이다(`splitAt`). 두 칸에서 손님 정보는 시트다.

## 손님 메시지 쓰기 (R2-4 1차)

답장 · 내부 메모 · 다시 보내기 · 처리 끝/되돌리기 · 나중에 · 번역 보기 · 답장 번역 미리보기 · 사진. 계약은 `src/lib/app-api/contract/guest-write.ts`.
2차(AI 도움 · 문구/건물 정보 넣기 · 출입 번호 · AI 상태 · 업무 만들기 · 받는 통로 멈춤)는 아래 절에 있다.

- **구성**: `messages/write.ts`(보내기 규칙 — 화면 없이 시험), `messages/compose.ts`(입력 상태 · 글자 수 · 나중에 시각), `messages/photos.ts`(사진 줄 상태),
  `native/replyPhotos.ts`(고르기 · 찍기 · 줄이기 · 임시 파일 지우기), `messages/ui/{Composer,SnoozeSheet,Toast}.tsx`. `store.writer` 로 화면에 준다.
- **중복 보내기 0**: 보내기를 누를 때 키를 한 번 만들고(`expo-crypto` 의 `randomUUID` — `SessionProvider` 가 넣는다), 응답을 못 받으면 **같은 키 · 같은 글 · 같은 사진**으로만 다시 보낸다.
  글이나 사진을 고치면 새 키다. 키는 대화마다 · 보내기마다 새것이고 다른 대화로 따라가지 않는다(같은 키를 다른 대화에 쓰면 서버가 409 `stale`). 보내는 중에는 단추가 잠긴다.
- **상태는 서버가 준 것만 말한다**: 보낸 글은 서버가 받았다고 답한 뒤에만 말풍선이 된다(그 전에는 입력칸에 남는다). 응답을 잃으면 대화를 다시 읽어 확인하고, 그래도 모르면 「결과 모름」으로 두고 글을 지킨다.
  409 `stale` 은 대화를 다시 읽고 글을 지킨다. 발송이 꺼진 회사(`sendEnabled:false`)는 웹과 같은 안내가 붙는다.
- **입력 상태의 주인은 화면이 아니라 writer(대화별)다**: 글 · 사진 · 보내는 중 · 결과 모름 · 번역 대상 언어 · 고친 번역문을 writer 가 대화마다 들고, 입력 바는 그것을 구독해 그린다.
  보내는 중에 대화를 나갔다 와도 「보내는 중」으로 잠겨 있고, 성공하면 비워지며(보내는 동안 새로 쓴 글은 지우지 않는다), 결과 모름인 대화는 글 · 사진 · 키 · 안내를 지키고 돌아오면 그 대화를 다시 읽는다.
  결과 모름 뒤 글이나 사진을 고쳐 보내면 새 키가 되므로 보내기 전에 한 번 묻는다(앞의 글이 이미 갔을 수 있다). 원문이 바뀌면 옛 번역 미리보기 · 번역문은 버린다.
- **메모 · 다시 보내기는 자동 재시도하지 않는다.** 결과 모름인 메시지를 다시 보낼 때는 확인을 받는다.
- **쓰던 글은 메모리에만** 대화마다 둔다(기기 저장소에 남기지 않는다). 회사 바꾸기 · 로그아웃 · 401 때 버리고, 그때 진행 중이던 보내기는 세대 규칙으로 버려져 다른 사람 · 회사로 가지 않는다.
- **사진**: 5장 · 장당 3MB. 고르거나 찍은 사진은 항상 JPEG 로 다시 그려 위치 같은 사진 속 정보를 지우고 올린다. 실패한 장만 다시 올릴 수 있고, 임시 파일은 올린 뒤 · 뺀 뒤 · 버릴 때 지운다. 작은 사진은 키우지 않는다.
  임시 파일은 앱 전용 폴더(`reply-photos`)에만 두고, 앱을 시작할 때 이 폴더만 비운다(`clearReplyPhotoTemp()`).
  올릴 때 받는 `token` 은 로그에 남기지 않는다.
- **권한**: 답장 권한(`canReply`)이 없으면 입력 바와 쓰기 단추가 없다. 햅틱 성공은 서버 확인 뒤에만.
- **키보드**: 시험판(`src/pilot`)과 같은 방식(`KeyboardChatScrollView` + `KeyboardStickyView` + 뒤집은 FlashList). 「맨 끝」 판정에 쓰는 inset 은 `offsetInset()` 을 거친다 —
  Android 에는 contentInset 이 없어 자판이 열려도 맨 끝의 스크롤 위치가 0 이다(iOS 는 `-inset`). 여러 줄 초안이 있는 대화를 열면 처음 0.8초 안의 inset 신호에 맨 끝으로 맞춘다.
  목록으로 돌아갈 때는 자판을 먼저 닫는다.
- 더 보기에서 다음 시트 · 화면을 열 때는 메뉴가 사라진 뒤 연다(`NativeMenu` 의 `opens`). OS 시트끼리는 `onClosed` 를 쓴다. iOS 는 닫히는 중인 창 위에 새 창을 못 띄운다.
- 나중에의 「날짜와 시각」은 10분 단위다. 번역 언어 이름은 앱에 든 표에서 온다(Hermes 에 `Intl.DisplayNames` 가 없다).

## 손님 메시지 쓰기 (R2-4 2차)

AI 도움 · 넣기 · 출입 번호 · 대화의 AI 상태 · 업무 만들기 · 「받는 통로 멈춤」 경고. 계약은 `src/lib/app-api/contract/guest-assist.ts`.

- **구성**: `messages/assist.ts`(화면 없이 시험하는 판정 — 초안 결과 · 빈칸 남은 초안 막기 · 넣기 · 업무 양식 · 멈춤 문구), `messages/write.ts`(부르는 규칙), `ui/AssistRow.tsx`(AI 추천 · 초안 · 평가), `ui/Composer.tsx`(정해 둔 문구 · 건물 정보를 커서 자리에 넣기), `ui/AccessCodes.tsx`, `ui/AiState.tsx`(AI 칩 · 켜고 끄기 · 근거 글), `ui/TaskSheet.tsx`, `ui/StallNotice.tsx`.
- **스스로 다시 부르지 않는 것**: 초안 만들기(부를 때마다 AI 한도를 쓴다) · 초안 평가 · 지금 확인하기. 실패하면 문구만 보이고 사람이 다시 누른다.
- **AI 줄**: 서버가 `overview.kind: "unavailable"` 을 주면 줄을 숨긴다. 초안을 답장으로 보내면 `assistDraftId` 로 잇고, 빈칸(`[…]`)이 남은 초안은 보내지 못한다(서버의 `assist_placeholder` 도 같은 안내로 보인다).
  초안을 받은 뒤 글을 모두 지우면 초안을 버린다(자기 글에 `assistDraftId` 가 실리지 않는다). 초안 만들기 · 「다시 시도」는 쓰던 글이 있으면 덮어쓰기 전에 묻는다. 늦게 온 초안 결과는 `draft` 일 때만 버림 평가를 보낸다.
  한도가 다시 열리는 날은 웹과 같이 도쿄 기준으로 고정이다 — 웹이 회사 시간대로 바뀌면 같이 바꾼다.
- **넣기 자료**: 넣기 시트를 닫으면 직원용 번호를 메모리에서 지우고 다시 열 때 다시 읽는다. 추천 문구 때문에 미리 읽을 때는 필요한 문구만 남기고 직원용 번호는 들고 있지 않는다.
- **출입 번호**: 「번호 보기」를 누를 때만 받는다. 손님 정보를 닫거나 다른 탭으로 가거나 대화 · 회사가 바뀌거나 앱이 뒤로 가면 메모리에서 지운다. 기기에 저장하지 않고 로그에 찍지 않으며, 복사 단추는 없다(웹에는 있다).
- **업무 만들기**: 종류를 고를 때 `submissionId` 를 한 번 만든다(`expo-crypto`). 응답을 잃거나 500 · 503 이면 적은 내용과 같은 id 를 지킨 채 「다시 시도」를 보인다 — 새 id 로 바꾸면 두 건이 될 수 있다. 결과를 모르는 동안에는 종류 바꾸기와 내용 고치기를 막는다(분명한 거절은 고칠 수 있다). 처음 보낸 지 10분이 넘었거나(누르는 순간에도 다시 판정) `task_conflict` 이면 같은 id 로 다시 보내지 않고, 「이미 만들어졌는지 업무 목록에서 확인」 안내와 「새 양식으로」 단추를 보인다 — 새 id 는 이 단추를 눌렀을 때만 만들고 적은 내용은 남긴다(`messages/taskForm.ts`). `linkFailed: true` 는 성공으로 보이되 대화에 연결되지 않았다고 알린다. 손님 말은 시트 안 목록에서 고른다(웹은 대화에서 눌러 고른다).
  양식(id · 적은 내용 · 단계 · 처음 보낸 시각)의 주인은 화면이 아니라 writer 의 대화별 자리다(`taskDesk` · `taskSubmit` …) — 대화를 나갔다 와도 같은 id 의 같은 양식이고, 보내는 중에 돌아오면 「만드는 중」이었다가 응답이 오면 풀리며, 떠난 사이에 만들어졌으면 돌아왔을 때 알린다. 성공하면 비우고, 회사 바꾸기 · 로그아웃 때 모두 버린다.
- **받는 통로 멈춤**: 회사가 정해져야 읽을 수 있어 `key={organizationId}` 로 다시 붙는다(회사를 바꾸면 앞 회사의 경고가 남지 않는다). 앱으로 돌아올 때 다시 읽는다. 「지금 확인하기」 결과(확인함 · 건너뜀 · `too_soon`)는 경고 줄 안에 적고, 성공 햅틱은 서버가 실제로 새로 읽었을 때만.
- **답장 · 메모의 5xx**: 서버가 500(`failed`)을 주면 저장됐는지 알 수 없어 「결과 모름」으로 다룬다(글 · 키를 지키고, 고쳐 보내면 먼저 묻는다). 저장 전에 멈춘 것이 분명한 답(로그인 확인 불가 503 `unavailable` 등)만 보통 실패다. 실패 안내는 답장용과 메모용이 따로다. 글과 사진을 모두 비우면 결과 모름 안내 글은 숨긴다(새로 쓸 때 묻는 규칙은 그대로).
- **초안 정보**: 글을 지키는 동안 초안 id 와 채울 자리 정보도 writer 가 대화별로 지킨다. 대화를 떠날 때 버림을 보내지 않고, 결과 모름으로 남은 답장의 글을 지울 때도 버림을 보내지 않는다. 회사 바꾸기 · 로그아웃 때는 버린다. 출입 번호는 지키지 않는다.
- **`photo_missing`**: 서버가 사진이 없다고 거절하면 그 대화의 사진을 실패로 표시해 다시 올릴 수 있게 한다(어느 장인지 모르면 모두).
- **누르는 자리**: 도구 단추 · 번역 고르기는 보이는 상자 자체가 44 높이다. AI 칩은 34 로 보이고 `hitSlop` 으로 44 — 줄 높이를 44 로 두고 위아래 여백을 −5 로 당겨 `ScrollView` 에 잘리지 않게 했다. 이름표 「AI 답장 도우미」는 AI 칩에만 붙는다.
- **시트와 키보드**: iOS 는 OS 가 시트를 자판 위로 올리므로 높이 한도만 줄이고, Android 시트는 자판을 몰라 자판만큼 아래를 비운다(`core/sheetLife` `sheetFrame`). iPad 넓은 창의 카드는 OS 가 조금만 올려, 자판과 겹친 만큼 아래를 비운다. 떠 있는 작은 자판과 하드웨어 자판은 0 으로 친다. `footer` 를 주면 스크롤과 따로 늘 보이는 아래 자리에 그린다(업무 양식의 안내 · 주 단추) — 자판이 열린 동안에는 입력 칸을 가리지 않게 스크롤 끝에 붙는다. Android 는 자판 높이에 아래 시스템 줄이 빠져 와서 자판 윗선(`screenY`)부터 화면 아래까지를 잰다.
- **입력 바**(웹 `.gm-composer--phone` 과 같은 자리): AI 줄(초안 만들기 · 추천, 옆으로 민다) → 도구 줄(사진 → 정해 둔 문구 → 건물 정보 → 내부 메모, 배경 없는 글자 단추, 모자라면 묶음째 다음 줄) → 입력칸(두 줄에서 시작) → 번역 고르기와 「Airbnb 메시지로 나가요」 한 줄.
  순서 · 여백 · 높이 규칙은 `messages/layout.ts`(시험 있음) 한 곳이다. `baseHeight` 는 목록의 고정 아래 여백이라 자판 · 포커스로 바뀌면 안 된다. 높이 560 이하(가로 폰)는 입력칸이 한 줄에서 시작한다. 입력칸 · 보내기는 스크롤 밖이라 늘 보이고, 자리가 모자라면 위쪽 줄(AI 상태 · 칩 · 도구)만 스크롤한다(`composerRoom`). 한도는 대화 머리 아래의 잰 높이에서 자판을 뺀 값이다. 가로 폰에서 자판이 떠 있는 동안에는 **지금 모드(「답장」 / 자물쇠와 「내부 메모」)를 입력칸 왼쪽에 고정**하고(누르면 바뀐다) 번역 줄은 접으며, 도구 한 줄이 다 안 들어가면(Android 가로) 위쪽 줄을 숨긴다. 번역 미리 보기는 이때 번역문 칸 · 돌아가기 · 보내기 한 줄만 남긴다. 사진이 올라가는 중이면 보내기가 막힌 까닭도 그 줄에 적는다. 답장과 메모는 **입력칸이 따로**이고(안 쓰는 칸은 겹쳐 숨김) 글은 받은 칸의 초안으로만 간다 — 한글 · 일본어 조합 중에 모드를 바꿔도 섞이지 않는다. 자판 높이는 낮은 화면에서만 듣는다.
  「초안 만들기」 글자와 검색 결과의 맞은 곳 글자는 웹(#7A52E6)보다 진한 보라(`ui.active`)다 — 작은 글자 대비 4.5:1 을 지키려고.
- **좌우 여백**(`sideGap`): 폰 20 · 폴드 28 · 태블릿 목록 20(칸 폭 400) · 태블릿 대화 24. 가운데 기둥 760 은 여백을 뺀 폭이다.
- **보낸 말풍선 아래**: 상태가 먼저, 보낸 사람은 그 뒤(`hostFootParts`). 상태가 길면 말풍선 왼쪽부터 줄을 바꾸고 이름은 그 아래 오른쪽 끝에 온다. 이 이름은 **위 말풍선**의 것이다.
- **「나중에」 시각 줄**: 처음 열 때와 고른 값이 바뀔 때 골라진 칸이 보이도록 줄 너비를 잰 뒤 옮긴다(iOS 는 `contentOffset` 을 내용 너비를 알기 전에 적용해 먹지 않았다). 오늘 · 지난 시각을 고르면 보내지 않고 안내가 나온다.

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
`modules/foldy-web-guard` 가 들어가기 전에 만든 Android 개발용 앱은 경고만 하고 테두리 없이 열린다 — 다시 빌드한다. 정식 앱은 모듈이 없으면 멈춘다.
**`modules/foldy-web-data` 가 들어가기 전에 만든 개발용 앱은 켜자마자 `Cannot find native module 'FoldyWebData'` 로 멈춘다 — 개발용 앱을 다시 빌드한다**(`npm run ios` · `npm run android`).
`expo-camera` · `expo-location` 이 들어가기 전에 만든 개발용 앱은 근태 홈까지는 열리지만 **출근 · 퇴근을 누르면 오류가 난다** — 다시 빌드한다. 카메라가 없는 시뮬레이터에서는 「카메라 다시 시도」 화면이 뜨고, 개발 빌드에만 있는 입력칸(`dev-scan-input`)에 QR 글을 넣어 찍기를 이어 볼 수 있다.
개발 빌드에서 대화 시험판은 `foldy-staff-pilot://dev/chat` 으로 연다(출시 빌드에서는 첫 화면으로 돌아간다).

## 네이티브 홈 (서버 스위치)

- **켜는 법**: 서버 환경변수 `STAFF_NATIVE_SCREENS=home`. `/me` 의 `nativeScreens` 에 `home` 이 온 사람만 네이티브 홈을 본다. 값이 없거나 앱이 모르는 값이면 웹 홈이다. 단계와 상관없이 온다. 건물 지도가 없는 옛 앱에도 가므로, **지도가 든 앱이 나간 뒤에 켠다**(`docs/planning/23a-rn-r2-design.md` §7-21).
- 쓰는 중에 값이 바뀌면(앱이 `/me` 를 다시 읽을 때) 하던 일이 없을 때 바꾼다 — 홈 탭의 하위 화면 · 열린 시트 · 통화 · 자판이 있으면 끝날 때까지 미룬다(`core/home` `homeCanSwitch`).
- **겹치는 순서**(아래 → 위): 화면과 하단 탭 · 레일 → 메뉴 → 빠른 실행 · 회사 바꾸기 → **동반 웹 화면**(`shell/Companion`) → 로그아웃 막. 동반 웹 화면은 `/mobile/app-companion` 을 투명하게 열어 배지 · 팝업 공지 · 이름/카드 안내 · 직원 통화 · 웹 로그인 끝맺음을 맡는다. 평소에는 터치도 화면 읽기도 받지 않고, 시트 · 통화가 열리면 앞에 나온다.
- 네이티브 화면은 웹 로그인을 기다리지 않는다. 웹이 안 되면 웹 탭을 볼 때만 「다시 시도」가 보이고, 뒤에서는 2 · 5 · 15 · 30 · 60초, 그 뒤로는 60초마다 스스로 다시 한다(앱이 앞에 있을 때만. 앱이나 네이티브 화면으로 돌아오면 처음부터). 연결 때문에 쉬던 것은 홈 읽기가 되면 기다리지 않고 다시 한다(실패한 지 5초는 띄운다).
- 웹 탭을 보는 동안 동반 화면은 쉰다(그 탭이 같은 안내 · 통화를 맡는다). 네이티브 메시지 화면을 보는 동안에는 깨어 있다.
- 홈의 모습 · 순서는 웹 홈을 따른다. 문구는 웹 사전에서 뽑은 것뿐이라(`homeCopyFor`) 웹 문구를 고치면 `npm run gen:copy` 를 돌린다.
- **건물 지도**(`home/map`)는 `admin_web.access` 가 있는 사람만 읽고 본다. 건물 모형 · 색 · 배지 규칙은 웹 `dashboard-building-map` · `village-model` 을 따라 옮긴 것이고 시험이 웹 원본과 견준다 — 웹을 고쳐 `home/map/__tests__` 가 깨지면 앱도 같이 고친다.
- 구역이 `error` 면 「없음 · 0 · 출근 전」이 아니라 못 읽었다고 그린다. 경과 시간은 서버 시계 기준이다(`home/serverClock`).
- 닫은 Foldy 안내만 기기에 남는다(`foldy.noticesDismissed` — 안내 번호와 고친 때).
- 홈 자료(손님 이름 포함)는 메모리에만 있다. 실시간 소켓은 메시지와 하나를 같이 쓰고, 토큰은 둘 다 끝났을 때만 지운다(`native/realtimeClient`).

## 업무 요청 읽기 (서버 스위치 `requests`)

- **켜는 법**: 서버 환경변수 `STAFF_NATIVE_SCREENS` 에 `requests`. 켜진 사람은 목록(`/mobile/requests`)과 상세 셋(수리 · 분실물 · 주문)을 네이티브로 본다. 꺼져 있으면 전부 웹이다. 설계는 `docs/planning/23a-rn-r2-design.md` §7-32.
- **읽기만** 한다. 새로 쓰기 · 처리 · 삭제 · 리넨 · 배송 달력 · 반환/폐기 내역은 웹 화면으로 이어진다. 상세의 「처리」 · 삭제는 주소에 `?app=web` 을 붙여 웹 화면을 연다 — 이 표시가 있는 요청 주소는 네이티브가 받지 않는다(`core/requests` `matchRequests`).
- 구성: `core/requests`(주소 · 필터 · 스위치 바뀜) · `requests/store`(읽기 · 실시간 · 사진 주소) · `parse`(응답 검증) · `view`(거르기 · 묶기 · 달 격자) · `stack`(목록 ↔ 상세) · `look`(색) · `webDelete`(삭제 알림) · `ui/`(`RequestsScreen` · `ListPane` · `Detail` · `FilterSheet` · `Photos`).
- 상세 머리 줄 오른쪽의 「웹에서 열기」는 누구에게나 있다(따라가기 · 손님 메시지 링크는 웹 상세에 있다). 삭제(목록 줄 휴지통 · 상세)는 확인 창으로 알린 뒤 웹 목록을 연다(`requests/webDelete` — 창은 `ui/confirm` 으로만). `?created=1` 주소도 웹이 받는다.
- 다시 읽기: 사진 주소 실패는 5초부터 60초까지 늘려 다시 묻는다. 상세도 끊김이면 스스로 다시 읽는다. 모르는 색 · 묶음 · 주문 상태는 그 줄만 기본 모양으로 그린다.
- 종류 · 내 요청 · 상태 · 건물은 화면에서 거르고 기간만 서버에 묻는다. 글자 · 차례 · 권한은 서버 값 그대로다.
- 사진 주소는 5분짜리다 — 메모리에만 두고 만료 전에 다시 받는다. 저장 · 기록하지 않는다.
- 문구는 웹 사전에서 뽑는다(`requestsCopyFor`) — 웹 문구를 고치면 `npm run gen:copy`. 웹에 없는 것만 앱 사전(`appOnly`)에 세 언어로 있다.
- 웹 화면이 알리는 주소에는 쿼리도 온다(`WebPane` `onPath(path, search)`) — 네이티브가 받을 주소인지는 쿼리까지 보고 정한다.

## 정식 앱 만들기 (스토어용)

`FOLDY_APP_VARIANT=store` 를 주면 앱 id 가 `app.foldy.staff`, 이름이 「Foldy」인 정식 앱이 된다. 주지 않으면 개발용(`app.foldy.staff.pilot`)이다.

- **필요한 값**: 위 「설정」의 서버 · Supabase · Google 값 + `FOLDY_BUILD_NUMBER`(1부터. 스토어에 올릴 때마다 1씩 올린다 — 같은 번호는 다시 못 올린다).
  JS 는 빌드할 때 다시 묶이므로 **prebuild 와 빌드에 같은 값**을 준다. iOS 는 prebuild 가 `ios/.xcode.env` 에 적어 두어 Xcode 를 바로 열어도 되고, Android 는 `FOLDY_APP_VARIANT` 없이 빌드하면 멈춘다.
  하나라도 없거나 서버 · Supabase 주소가 `https://` 가 아니면 만들기를 멈추고 이름만 알린다.
- 네이티브 메시지 화면을 넣을 때만 `EXPO_PUBLIC_NATIVE_MESSAGES=1`(직원 시험용).
- **값을 바꾸면 `npx expo prebuild --clean` 부터** 다시 한다. 네이티브 폴더(`ios/` · `android/`)는 개발용과 같이 못 쓴다 — 정식은 저장소를 복사한 폴더에서 만드는 편이 낫다.
- **Android 서명**: `~/.gradle/gradle.properties` 의 `FOLDY_UPLOAD_STORE_FILE` · `FOLDY_UPLOAD_STORE_PASSWORD` · `FOLDY_UPLOAD_KEY_ALIAS` · `FOLDY_UPLOAD_KEY_PASSWORD`. 없으면 개발 키로 서명하지 않고 멈춘다. 키 파일과 비밀번호는 저장소에 넣지 않는다.
- 개인정보 신고 항목(`app.json` `ios.privacyManifests`)은 예전 앱의 `ios/App/App/PrivacyInfo.xcprivacy` 와 같다 — 수집 항목이 바뀌면 `src/lib/legal-content.ts` 와 함께 셋을 고친다.
- iOS 권한 문구 번역(`locales/*.json`)은 `ios` 아래에만 둔다 — 밖에 두면 Android 글에도 들어가 정식 빌드의 lint 가 멈춘다.
- Android 빌드는 Android Studio 의 Java 를 쓴다(`JAVA_HOME`). 더 새 Java 면 Gradle 이 「Unsupported class file」로 멈춘다.
- 앱 아이콘 `assets/icon.png`(스토어 원본과 같은 그림) · Android 아이콘 전경 `assets/icon-adaptive.png` 는 루트의 `scripts/dev/generate-app-icons.mjs` 가 만든다.

```bash
npx expo prebuild --clean
# iOS: Xcode 에서 ios/*.xcworkspace → Product › Archive
cd android && ./gradlew :app:bundleRelease   # app/build/outputs/bundle/release/app-release.aab
```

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
- 앱 식별자 `app.foldy.staff.pilot` 은 **개발용**이다. 정식 앱은 `app.foldy.staff`(위 「정식 앱 만들기」).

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

- **화면의 판정**(단추 · 보낸 뒤 이동): `스크롤 + 위쪽 inset ≤ 20` (`src/pilot/scroll/atEnd.ts`). 키보드가 열려 있으면 끝은 `-inset` 이다. Android 는 contentInset 이 없어 끝이 0 이라 `offsetInset()` 이 inset 을 0 으로 본다(R2-4 에서 Android 에뮬레이터로 찾음).
- **라이브러리의 판정**(키보드 · 입력 바가 움직일 때 내용을 같이 옮길지, `whenAtEnd`): 뒤집힌 목록에서는 `스크롤 ≤ 20` 뿐이라
  키보드가 열린 채 약 300pt 올려 읽은 곳까지도 「끝」으로 본다. 소스(`useChatKeyboard/index.ios.ts` 의 `onStart`)로 따져 보면
  그 구간에서 키보드를 닫을 때 스크롤 위치가 키보드 높이만큼 같이 옮겨져(`스크롤 + 키보드 높이`) 읽던 줄이 입력 바와의 간격을 지킨 채
  함께 내려오고, 그보다 더 올려 읽던 중이면 스크롤 위치가 그대로라 읽던 줄이 화면에서 제자리에 있다. 어느 쪽도 읽던 줄이 화면 밖으로
  나가지 않아 고치지 않았다(기기에서 눈으로 확인할 항목).

## 시험판에 없는 것

- 옛 메시지를 읽는 중에 새 메시지가 **들어올 때** 보던 위치 지키기(목록의 `maintainVisibleContentPosition` 을 꺼 두었다 — 이유는 `MessageList.tsx` 주석). 실제 화면으로 옮길 때 따로 정한다.
- 서버 · 로그인 · 알림 · 사진 첨부 · 번역 · 답변 추천.
- Android 확인(구성은 공통이지만 이번 질문은 iPhone 이다).
