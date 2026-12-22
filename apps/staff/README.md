# Foldy 직원 앱 시험판 (React Native · Expo)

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
| `App.tsx` | `SafeAreaProvider` + `KeyboardProvider` + 화면 |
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
