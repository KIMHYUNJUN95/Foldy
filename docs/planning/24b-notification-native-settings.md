# 24b. 알림 B — 「네이티브 급」 알림 설정 (2026-12-15 확정)

> 상태: **결정 B-1~B-13 모두 추천안대로 확정(2026-12-15 사용자 「추천안대로 확정하고 시작하자」).** B1 진행 중 — 시안 → 컨펌 → 구현. B2 는 RN R3 와 한 묶음.
> 기준 코드: `main f57c78d6`.
> 바탕: `docs/planning/24-notification-batch-plan.md`(N0~N6) · `24a` 카탈로그 · `docs/product/14-notification-design.md` ·
> `docs/planning/23-mobile-native-rn-decision.md`(R2 API · R3 푸시) · Apple HIG `notifications.md` · `managing-notifications.md`.
> 사용자 요구: 「모바일에서든 대시보드에서든 네이티브 급으로 알림 설정이 가능해야 한다.」

---

## 0. 한눈에

- **지금 있는 것(N4 까지):** 사건별 푸시 / 끔 / 아침 요약, 개인 조용한 시간, 받는 방식 3개(전부 · 근무 중만 · 중요한 것만), 따라가기,
  회사 기본값 · 잠금, 급한 알림 확인 → 다음 사람(단계 넘기기), 아침 요약 시각, 근무 외 급한 알림(회사), 3개 언어.
  배달은 웹 푸시(VAPID) 하나. `public/sw.js` 는 제목 · 본문 · 같은 사건 바꾸기(tag) · 누르면 이동만 한다.
- **이번 B 의 원칙**
  1. **「판단은 서버, 울리는 법은 기기」** — 누가 받을지 · 언제 받을지는 지금 엔진 그대로. B 는 「어떻게 울릴지(소리 · 진동 · 단계 · 배지 · 버튼 · 묶음)」를 더한다.
  2. **같은 설정을 웹과 앱이 공유** — 설정 값은 DB 한 곳. 웹에서 못 하는 것(예: 종류별 소리)은 웹 화면에서 「앱에서 적용돼요」로 보이고, RN 앱이 나오면 그대로 적용.
  3. **기본은 단순, 자세히 열면 세부** — 첫 화면은 큰 선택 몇 개. 세부는 「자세히」 안.
  4. **OS 가 이미 잘하는 것은 OS 로 보낸다** — iOS 「집중 모드」 · Android 채널 설정과 싸우지 않고, 우리 단계를 OS 단계에 정확히 맞춘다(HIG: 「급함을 정직하게」).

---

## 1. 항목별 설계

표기: **단위** = 개인 / 회사 기본 / 회사 잠금 / 사건 종류별 / 기기별. **웹** = 지금 PWA · 대시보드에서 되는 범위. **RN** = 앱에서만 되는 범위.
저장 위치의 표 이름은 지금 표(`202612200101_n1_notification_engine.sql` · `202612250101_n4_...sql`) 기준. 칸 이름은 가칭.

### 1-1. 울림 단계(OS 단계) — 이번 B 의 뼈대

| 항목 | 내용 |
| --- | --- |
| 무엇 | 사건마다 「조용히 쌓임 / 보통 / 급함 / 아주 급함」 4단계를 정하고, iOS 끼어들기 단계 · Android 채널로 그대로 옮긴다 |
| 왜 | 체크인 직원 호출이 「주문 처리됨」과 똑같이 울리면 현장 직원은 둘 다 무시하게 된다. 집중 모드(운전 · 업무) 중에도 손님 호출은 뚫고, 주문 결과는 조용히 쌓여야 한다 |
| 단위 | **사건 종류별(카탈로그 기본)** → 회사가 사건마다 한 단계 내리기만 가능(올리기는 막음 — 급하지 않은 알림이 집중 모드를 뚫지 않게) |
| 저장 | 카탈로그 코드에 `osLevel` 기본값(`urgent` 급함 / `immediate` 바로 / `normal` 보통 / `quiet` 조용히 — 2-1 표) 추가. 회사 바꾼 값 = `notification_org_settings.os_level text`(사건 줄에만, `immediate` · `normal` · `quiet` 만, null = 카탈로그) |
| 웹 | 웹 푸시에는 단계가 없다. 대신 `urgent` 는 데스크톱 브라우저에서 **누를 때까지 안 사라짐**(`requireInteraction`, Chrome · Edge 데스크톱 — Safari · Firefox 는 무시), `quiet` 는 **소리 · 진동 없이**(`silent: true`) 보냄. iOS `interruptionLevel` 로 옮길 때: urgent → `timeSensitive` · immediate/normal → `active` · quiet → `passive`(RN B2) |
| RN | iOS `interruptionLevel` · Android 채널 id 로 정확히 적용(2절 표) |
| 기본값 | 2절 매핑표 그대로 |

### 1-2. 종류별 소리 · 진동

| 항목 | 내용 |
| --- | --- |
| 무엇 | 「급한 알림 소리」 · 「보통 알림 소리」 · 「조용히(소리 없음)」를 단계 묶음별로 고름. 진동 켜기 / 끄기 |
| 왜 | 청소 중 이어폰 · 주머니 속 폰 — 소리만 듣고 「직원 호출이다」를 바로 알아야 한다. 프런트 근처 태블릿은 진동 의미 없음 |
| 단위 | **개인 + 단계 묶음별**(사건 50개마다 소리 고르기는 너무 복잡 → 「급함 / 보통」 2묶음만). Android 는 OS 채널 설정이 최종(앱은 처음 값만 정함) |
| 저장 | `notification_preferences` `'*'` 줄에 `sound_urgent text`(`'foldy_alert'` / `'default'` / `'none'`), `sound_normal text`, `vibrate boolean`. null = 기본 |
| 웹 | **소리 고르기 불가**(웹 알림 `sound` 옵션은 브라우저가 지원 안 함). 진동은 Android Chrome 만(`vibrate`), iOS · 데스크톱 무시. → 웹 화면은 이 칸을 「앱에서 적용돼요」 안내와 함께 보여 주고 값은 저장. **열린 대시보드 탭 안에서는** 급한 알림 도착 시 짧은 소리 재생 가능(3절) |
| RN | 소리 파일을 앱에 넣고(`expo-notifications` 설정 플러그인 `sounds`) iOS 는 보낼 때 `sound` 이름 지정, Android 는 **채널마다 소리가 고정** → 「급함 · 소리 A」, 「급함 · 소리 B」 식으로 채널을 미리 여러 개 만들고 고른 값에 맞는 채널로 보냄(채널은 만든 뒤 앱이 소리 · 중요도를 바꿀 수 없음 — 사용자만 OS 설정에서 바꿈) |
| 기본값 | 급함 = Foldy 전용 알림음(짧고 또렷한 것, 디자인 결정 필요) · 보통 = 기기 기본음 · 진동 켬 |

### 1-3. 아주 급함(Critical — 무음 뚫기)

| 항목 | 내용 |
| --- | --- |
| 무엇 | 폰이 무음 · 방해 금지여도 소리가 나는 단계 |
| 왜 | 생각할 수 있는 곳: 셀프 체크인 직원 호출(손님이 문 앞에서 기다림) |
| 판단 | **Foldy 는 쓰지 않음 추천.** Apple 은 Critical 을 「건강 · 안전 · 공공 기관 · 집 관리」에 한해 **별도 신청 · 심사**로 허락한다(HIG: 「아주 드물다」). 숙소 운영 알림은 통과 가능성이 낮고, 심사 실패 시 앱 출시 일정에 걸린다. 또 결정 N4(밤 출동 담당 없음)와도 맞지 않는다. **대신 「시간 민감(Time Sensitive)」** 은 별도 심사 없이 앱 설정(capability)만으로 쓸 수 있고 집중 모드 · 예약 요약을 뚫는다(무음 스위치는 못 뚫음) |
| 직원 호출 | 「전화처럼 울리기」는 Critical 이 아니라 **CallKit · VoIP 푸시**로 가는 길(문서 23 §10-6 · 46 §7 에서 이미 열린 질문). B 에서는 다루지 않고 그 결정에 맡김 |
| Android | 채널 `bypassDnd`(방해 금지 뚫기)는 사용자가 「방해 금지 접근」을 따로 허락해야 함(확인 필요). 쓰지 않음 추천(iOS 와 맞춤) |
| 저장 | 없음(쓰지 않으면). 나중에 쓰면 카탈로그 `osLevel: 'critical'` + 회사 잠금 |

### 1-4. 앱 아이콘 배지 숫자

| 항목 | 내용 |
| --- | --- |
| 무엇 | 앱 아이콘에 안 읽은 알림 수 |
| 왜 | 현장 직원은 앱을 열지 않고 홈 화면만 본다 — 「뭔가 쌓였다」를 한눈에 |
| 단위 | **개인**(켜기 / 끄기 · 무엇을 셀지) — 회사 기본 없음(OS 에서도 사용자가 끔) |
| 셀 것 | HIG: 「안 읽은 알림 수만」. 추천: **안 읽은 알림 수**(지금 종 배지 숫자와 같은 값). 「처리 대기 일 수」(넘긴 일 등)는 배지에 섞지 않음 |
| 저장 | `notification_preferences` `'*'` 줄 `badge_count text`(`'unread'` / `'off'`), null = `'unread'` |
| 웹 | **설치한 PWA 만**: `navigator.setAppBadge(n)` — iOS 16.4+ 홈 화면 PWA · 데스크톱 Chrome · Edge 설치 앱. 서버 푸시 받을 때 SW 에서 숫자 갱신 가능(푸시 내용에 `badge: n` 실어 보냄). 일반 브라우저 탭은 **탭 제목 「(3) Foldy」 + 파비콘 점**으로 대신(3절) |
| RN | 푸시에 `badge` 숫자 실어 보냄(iOS 확실, Android 는 런처마다 점 · 숫자 다름 — 확인 필요) · 앱에서 읽음 처리할 때 `setBadgeCountAsync` |
| 주의 | 읽음 · 지우기(모바일 · PC 어디서든) 하면 **다른 기기 배지도 내려야 함** → 읽음 처리 때 조용한 갱신 푸시(iOS 는 배지만 바꾸는 푸시 가능, 웹은 확인 필요). 숫자가 틀리면 신뢰가 깨짐(HIG 「최신으로 유지」) |
| 기본값 | 켬 · 안 읽은 수 |

### 1-5. 잠깐 끄기(1시간 등)

| 항목 | 내용 |
| --- | --- |
| 무엇 | 「1시간 · 오늘 퇴근까지 · 내일 아침까지」 모든 푸시 멈춤(앱 안 알림은 그대로 쌓임) |
| 왜 | 면접 · 회의 · 손님 응대 중 · 병원. 조용한 시간을 매번 바꾸는 건 번거롭다 |
| 단위 | **개인** |
| 잠금 알림 | 잠금 알림(직원 호출 등 4종)은 **근무 중이면 잠깐 끄기도 뚫음**(지금 조용한 시간 규칙 N3 와 같게). 화면에 「직원 호출처럼 끌 수 없는 알림은 계속 와요」 한 줄 |
| 저장 | `notification_preferences` `'*'` 줄 `muted_until timestamptz`. 지나면 자동으로 무시(지우는 작업 불필요). 엔진 판정 함수(`recipients.ts` pushFor)에 조건 한 줄 |
| 웹 | **전부 됨**(서버 판정이라 웹 · 앱 공통). 모바일 알림 화면 맨 위 · PC 종 팝오버 맨 위에 「잠깐 끄기」 버튼 |
| RN | 같음 + 알림 버튼(1-6)에 「1시간 끄기」 넣을 수 있음(HIG watchOS 「Mute 1 Hour」 예) |
| 기본값 | 꺼짐(값 없음). 고르는 값 3개: 1시간 · 오늘 근무 끝까지(회사 근무 시간 `work_day_end` 기준) · 내일 아침(아침 요약 시각) |

### 1-6. 알림에서 바로 누르는 버튼

| 항목 | 내용 |
| --- | --- |
| 무엇 | 잠금 화면 · 알림 센터에서 앱을 안 열고 「확인」 「내가 할게요」 「읽음」 등 |
| 왜 | 급한 알림 확인 → 다음 사람(A5)의 핵심. 장갑 끼고 청소 중에 앱을 열고 찾아 누르는 사이 1분이 지나 다음 사람에게 넘어간다 |
| 단위 | **사건 종류별(카탈로그 고정)** — 설정 아님. 회사 · 개인이 고르지 않음 |
| 버튼 표 | ★ 급한 알림(직원 호출 · 손님 메시지 답 없음 · AI 넘김 · 긴급 수리): 「확인(내가 볼게요)」 · 「열기」 / 손님 새 메시지: 「열기」 · (RN) 「바로 답하기」(글 입력 — 확인 필요, 2단계) / 보통 알림: 「읽음」 / 공통 1개: 「1시간 끄기」(선택) |
| 안전 | 「확인」은 상태를 바꾸므로 **iOS 는 잠금 해제 필요(authenticationRequired)** 로. 서버는 지금 `acknowledgeNotificationIncidentForSession` 그대로 재사용(받은 사람만 가능) |
| 저장 | 카탈로그 `actions: ['ack','open']` 같은 코드 값. DB 칸 없음 |
| 웹 | 웹 알림 `actions`: **Chrome · Edge(데스크톱 · Android) 만 · 최대 2개 안팎**, iOS Safari 웹 푸시 · macOS Safari 는 버튼 안 나옴(확인 필요). SW `notificationclick` 에서 `event.action === 'ack'` 이면 **창 없이 서버 호출**이 필요 → 로그인 쿠키로 같은 출처 POST(확인 필요: SW fetch 에 쿠키 실림) |
| RN | `setNotificationCategoryAsync` 로 카테고리 등록, 푸시에 `categoryId` 실음. 버튼 응답은 앱이 백그라운드로 API(R2 Bearer) 호출 |
| 기본값 | 위 표 그대로 |

### 1-7. 같은 종류 묶어 보이기

| 항목 | 내용 |
| --- | --- |
| 무엇 | 알림 센터에서 「손님 메시지 5개」처럼 한 묶음 |
| 왜 | 체크인 몰리는 오후 3~4시 알림 20개가 화면을 덮으면 진짜 급한 것이 묻힌다 |
| 단위 | **사건 종류별(코드 고정)** — 설정 아님 |
| 규칙 | 묶음 키 = 사건 종류(+ 대화 · 사건 id). 손님 메시지는 대화 하나 = 한 묶음(P3 와 같은 생각) |
| 저장 | 없음. 보낼 때 묶음 키를 실음 |
| 웹 | `tag` 로 **같은 사건 바꾸기**만 가능(지금 있음). 여러 개를 「묶음」으로 보이기는 OS(Android Chrome 은 자동 묶음, 확인 필요) |
| RN | iOS `threadIdentifier`(Expo 푸시에서 지정 가능 여부 확인 필요) · Android 그룹(같은 앱 4개 이상이면 OS 가 자동으로 묶음 — 사용자 정의 그룹은 확인 필요) |
| 앱 안 | 앱 안 알림 목록 묶음은 지금 `groupKey` 로 이미 함 — 그대로 |

### 1-8. 잠금 화면 미리보기 숨기기

| 항목 | 내용 |
| --- | --- |
| 무엇 | 잠금 화면에 본문(손님 이름 · 방 · 메시지 일부)을 보일지 |
| 왜 | 폰을 프런트 데스크에 놓아 두면 손님 · 다른 직원이 손님 정보를 본다. 회사마다 개인정보 기준이 다름(24 §7 「회사 설정으로 숨김」 이미 계획) |
| 단위 | **회사 기본 + 회사 잠금 가능 + 개인(더 숨기는 쪽으로만)** |
| 값 | `'title_only'`(제목 + 「눌러서 보기」) / `'safe'`(지금 기준 — 급한 수리 · 체크인 · 퇴근 미등록만 짧은 본문) / `'full'`(손님 메시지 첫 줄까지) |
| 저장 | 회사: `notification_org_settings` `'*'` 줄 `preview_level text`. 개인: `notification_preferences` `'*'` 줄 `preview_level text`(회사 값보다 더 많이 보이게는 못 함 — 서버가 둘 중 더 숨기는 쪽) |
| 웹 | **전부 됨**(서버가 글을 만들 때 덜어 냄 — 지금 구조 그대로) |
| RN | 같음 + iOS 카테고리 `hiddenPreviewsBodyPlaceholder`(사용자가 iOS 미리보기 끔 때 대신 보일 글) · Android 채널 잠금 화면 공개 수준(PRIVATE 추천) |
| 기본값 | `'safe'`(지금과 같음). 재류카드 번호 · 금액 상세는 어떤 값이어도 안 넣음(24 §7) |

### 1-9. 기기별 켜고 끄기

| 항목 | 내용 |
| --- | --- |
| 무엇 | 「내 iPhone · 사무실 PC Chrome · 집 iPad」 목록, 기기마다 켬 / 끔 · 이름 · 마지막 사용 |
| 왜 | 사무실 PC 와 폰에 같은 알림이 두 번 울림 · 퇴사 직원 폰 정리 · 공용 태블릿(프런트)은 급한 것만 |
| 단위 | **기기별(개인 소유)** |
| 저장 | `push_subscriptions` · `device_push_tokens` 에 `enabled boolean not null default true` · `label text` · `last_seen_at timestamptz` · `level_filter text`(`'all'` / `'urgent_only'`, null = 전부) 추가. 보내기 대기열이 기기 고를 때 거름 |
| 웹 | **전부 됨**(목록은 지금 `push-devices-core.ts` `readPushDeviceState` 확장). 기기 이름은 user_agent 로 추정 + 사용자 수정 |
| RN | 같음(같은 표 규칙) |
| 덤 | 「PC 를 보고 있으면 폰은 조용히」(지금 활동 중인 기기 우선)는 **2단계 아이디어**로만 — 판정이 어렵고 놓칠 위험 |
| 기본값 | 새 기기 = 켬 · 전부 |

### 1-10. 반복 알림(안 보면 다시 울림)

| 항목 | 내용 |
| --- | --- |
| 무엇 | 확인 안 한 ★ 급한 알림을 같은 사람에게 N분 뒤 한 번 더 |
| 왜 | 첫 울림을 못 들은 경우. 단, 지금은 「다음 사람으로 넘기기」가 이미 있다 |
| 판단 | **새 설정 만들지 않음 추천.** 다음 사람 단계(①→②→③)와 P6(확인 뒤 상태 안 바뀌면 한 번 더)가 같은 역할. 추가하면 같은 사람이 여러 번 + 다음 사람도 울려 시끄러움. 단 「다음 사람으로 넘어갈 때 ① 사람에게도 다시 울림(묶어 바꾸기)」은 엔진 기본 동작으로 검토(지금 동작 확인 필요) |

### 1-11. 테스트 알림 · 상태 점검(이미 P5 결정 — 화면만 다듬음)

| 항목 | 내용 |
| --- | --- |
| 무엇 | 「이 기기로 시험 보내기」 · 권한 상태(허용 / 거절 / 미정) · 「OS 설정 열기」 |
| 왜 | 「알림이 안 와요」 문의의 대부분은 OS 권한 · 집중 모드. 네이티브 앱 수준이면 원인을 화면이 알려 줘야 함 |
| 웹 | 권한 상태 · 시험 보내기 됨. iPhone 은 「홈 화면에 추가해야 와요」 안내(P5) |
| RN | 권한 상태 · iOS 시간 민감 허용 여부 · Android 채널별 꺼짐 여부를 읽어서 「급한 알림 채널이 꺼져 있어요 → 설정 열기」(읽기 가능 범위 확인 필요) |

### 1-12. (참고) 넣지 않을 것

| 항목 | 이유 |
| --- | --- |
| 사건 50개마다 소리 고르기 | 복잡도 대비 쓸모 없음 — 2묶음으로 충분 |
| 회사가 개인 소리 · 배지 강제 | OS 가 결국 사용자 손에 맡김. 회사는 「무엇을 보낼지」만 |
| 마케팅 알림 | Foldy 는 업무 앱. HIG 도 동의 없는 홍보 금지 |
| 조건 조립 규칙 화면 | 결정 A3 그대로 |

---

## 2. 사건 종류 → OS 단계 매핑(추천)

### 2-1. 단계 4개 정의

> 화면 이름(2026-12-15 사용자 확정, 회사 화면 「울림」 칸): ko **강하게 · 바로 · 살짝 · 조용히** / ja 強く · すぐ · 控えめ · 静かに / en Loud · Prompt · Gentle · Silent (`b1.osLevels`). 문서 본문의 급함 · 보통은 단계(코드 값 `urgent` · `normal`)를 가리키는 말로 그대로 둔다.

| Foldy 단계(코드 값) | iOS interruptionLevel | Android 채널(id · 이름 · 중요도) | 웹 푸시 | 쓰는 곳 |
| --- | --- | --- | --- | --- |
| **급함** `urgent`(ko 화면 이름 「강하게」) | `timeSensitive` | `urgent` · 「급한 알림」 · HIGH(화면 위로 뜸 · 소리) | 소리 · `requireInteraction`(데스크톱) · `renotify` | 카탈로그 ★(urgent 있는 것) · 잠금 알림 |
| **바로** `immediate`(ko 「바로」) | `active` | `important` · 「바로 알림」 · HIGH | 기본 | 그 밖의 1순위 |
| **보통** `normal`(ko 「살짝」) | `active` | `general` · 「일반 알림」 · DEFAULT(소리 · 위로 안 뜸) | 기본 | 2순위 중 푸시 켠 것 · 아침 요약 |
| **조용히** `quiet`(ko 「조용히」) | `passive` | `quiet` · 「조용한 알림」 · LOW(소리 없음) | `silent: true` | 3순위 중 푸시 켠 것(따라가기 출퇴근 · 청소 끝남 등) |
| (아주 급함) | `critical` | — | — | **안 씀 추천**(1-3) |

- Android 채널 이름은 **받는 사람 언어**로 앱이 만듦(채널 이름은 앱이 나중에 바꿀 수 있음, 중요도 · 소리는 못 바꿈 — 바꾸려면 새 채널 id).
- 소리 고르기(1-2)를 하면 Android 채널은 `urgent_foldy` · `urgent_default` · `urgent_silent` 식으로 늘어남(확인 필요: 채널 수 정리 방식).
- iOS 「시간 민감」은 Apple 앱 설정(Time Sensitive Notifications capability)만 켜면 됨, 별도 심사 없음. 사용자가 처음 받을 때 OS 가 끌지 물어봄 → **진짜 급한 것만** 써야 꺼지지 않음(HIG).

### 2-2. 카탈로그 사건별 배정(추천 기본값)

| 단계 | 사건(카탈로그 키) |
| --- | --- |
| 급함 | `checkin.staff_call`(잠금) · `checkin.staff_check` · `guest_message.stalled` · `guest_message.ai_handoff` · `maintenance.urgent`(잠금) |
| 바로 | `checkin.device_offline` · `guest_message.new` · `reservation.same_day_new` · `reservation.same_day_cancel` · `reservation.checkin_date_changed` · `cleaning.assignment_changed` · `cleaning.overdue` · `integration.disconnected` · `integration.inventory_webhook_missing` · `attendance.missing_clock_out` · `attendance.abnormal_session` |
| 보통 | 2순위 전부(`leave.*` · `order.*` · `task.*` · `mention` · `board.comment_on_mine` · `announcement.important` · `integration.*` 경고 · `residence_card.expiring` …) · `summary.morning` · 잠금 2순위 `payroll.approval_overdue` · `platform_access.requested` |
| 조용히 | 3순위 전부(`attendance.clock_in/out/late` · `cleaning.started/completed` · `reservation.new` · `checkin.completed` · `checkout.completed` · `maintenance.resolved` · `lost_item.*` · `announcement.published` · `board.new_post` · `daily_report.slack_result` · `member.tier_changed`) |

- 잠금이지만 2순위인 `payroll.approval_overdue` · `platform_access.requested` 는 **보통**(끌 수 없음 ≠ 집중 모드 뚫기 — 「한 시간 안에 일어나는 일」이 아님).
- 근무 외 시간(P1 = 앱 안 + 요약)이면 단계와 상관없이 푸시 안 함 — 지금 엔진 그대로. 단계는 「보낼 때 어떻게 울릴지」만 정함.
- 회사가 사건 단계를 **한 단계 내리기만** 가능(예: 고객사가 `cleaning.overdue` 를 보통으로). 올리기는 막음.

---

## 3. 대시보드(PC)의 「네이티브 급」

| 항목 | 지금 | B1 에서 할 것 | 나중(Electron, 문서 23 「2단계」) |
| --- | --- | --- | --- |
| OS 알림(브라우저 알림) | 웹 푸시 받음 · 누르면 창 앞으로 | 단계별: 급함 = 누를 때까지 남음(Chrome · Edge) · 조용히 = 소리 없음 · 버튼 「확인」(Chrome · Edge, B1 결정 ① — 열기는 알림 누르기) | macOS 알림 센터 · Windows 알림에 직접(버튼 · 소리 자유) |
| 소리 | 없음 | **열린 탭에서만** 급함 도착 시 짧은 소리(브라우저 자동 재생 규칙 — 사용자가 페이지를 한 번 누른 뒤부터 소리 남, 확인 필요). 개인 설정 「대시보드에서 소리」 켬/끔, 급함만 / 바로까지 | 앱이 소리 자유 |
| 탭 제목 배지 | 없음 | 안 읽은 수가 있으면 탭 제목 앞 「(3)」, 파비콘에 보라 점(브랜드 #7A52E6). 급한 미확인이 있으면 탭 제목이 「● 직원 호출」과 번갈아 깜빡이지 않음(산만) → 고정 「(!) 」 앞붙임 정도로 | 메뉴 막대 · 트레이 아이콘 숫자 |
| 설치 앱 배지 | 없음 | 데스크톱 Chrome · Edge 에 PWA 설치한 사람은 `setAppBadge` 로 작업 표시줄 · Dock 숫자 | 같음 |
| 화면 안 토스트 | 있음(N4 PC 토스트 · 급한 토스트) | 잠깐 끄기 중이면 토스트도 조용히(배지만 오름) | — |
| 잠깐 끄기 · 기기 목록 | 없음 | PC 종 팝오버 맨 위 「잠깐 끄기」, 설정에 기기 목록 | — |

PC 에서도 「PC 는 브라우저 탭이 닫히면 웹 푸시로만」은 그대로. 문서 정리: 대시보드 · 모바일 완전 분리 규칙(알림 이동 주소는 대시보드 주소, N2.5) 지킴.

---

## 4. 화면 배치(글로만 — 시안은 따로)

### 4-1. 구조: 기본은 단순, 자세히 열면 세부

```
설정 › 알림
 ┌ 상태 카드: 이 기기 알림 켜짐 / 꺼짐 · [시험 보내기] · (꺼졌으면) [켜기 · OS 설정 열기]
 ├ 잠깐 끄기: [1시간] [근무 끝까지] [내일 아침]   (켜져 있으면 「14:20 까지 꺼짐 · 다시 켜기」)
 ├ 받는 방식(지금 있음): 전부 · 근무 중만 · 중요한 것만
 ├ 조용한 시간(지금 있음)
 ├ ▸ 소리 · 진동 · 배지          ← 자세히(접힘)
 │    급한 알림 소리 / 보통 알림 소리 / 진동 / 앱 아이콘 숫자 / (PC) 대시보드에서 소리
 │    웹에선 각 줄에 「앱에서 적용돼요」 작은 글(값은 저장)
 ├ ▸ 잠금 화면 미리보기          ← 자세히(회사가 잠갔으면 회색 + 「회사 설정」)
 ├ ▸ 기능별 알림(지금 있음 — 사건별 푸시 / 끔 / 요약) · 사건 줄에 단계 아이콘(급함 ⚡ 등) 표시만
 ├ ▸ 내 기기 n대               ← 이름 · 마지막 사용 · 켬/끔 · 「급한 것만」 · 빼기
 └ ▸ 따라가기 목록(지금 있음)
```

- **모바일**: 지금 설정 › 알림 화면에 위 순서로. 접힘 줄은 눌러 들어가는 다음 화면(폰) · 오른쪽 칸(폴드 · 태블릿 `SplitList`). 시트는 공용 `BottomSheet`.
- **PC 설정 › 알림**: 같은 순서, 왼쪽 목차 + 오른쪽 내용. 「대시보드에서 소리」 · 「탭 제목 숫자」는 PC 에만.
- **회사 설정(어드민 — 지금 있는 회사 알림 화면)**에 더하는 것: 잠금 화면 미리보기(회사 기본 · 잠금) · 사건별 「단계 내리기」(사건 줄 펼침 안) · 「푸시 켜진 사람 n / 전체」(P5).
- 사건별 화면에서 사용자에게 「단계」 고르기는 주지 않음 — 보여 주기만(복잡도 방지). 끄기 · 요약은 지금처럼.

---

## 5. SaaS 규칙 점검

| 규칙 | 이번 설계 |
| --- | --- |
| 회사마다 다르게 | 미리보기 수준 · 사건 단계 내리기 = 회사 설정 줄(`notification_org_settings`). 회사 경계는 지금 RLS 그대로(쓰기는 서비스 롤 액션만) |
| 첫날 빈 회사 | 모든 새 칸 null = 카탈로그 · 제품 기본값. 줄이 하나도 없어도 동작(지금 N1 원칙과 같음) |
| 우리 회사 값 안 박기 | 알림음 · 채널 이름 · 단계는 제품 기본. 근무 끝 · 아침 시각은 회사 칸(`work_day_end` · 아침 요약 기준 시각)에서 읽음 · 도쿄 고정 아님(회사 시간대 헬퍼) |
| 개인정보 | 미리보기는 회사 · 개인 중 더 숨기는 쪽. 버튼 「확인」은 잠금 해제 필요 |
| 사용량 | 배지 갱신용 조용한 푸시는 사용량 셈에서 따로 칸(`channel = 'expo_silent'` 등) 또는 안 셈 — 결정 필요(아래 표 아님, 구현 때 정함) |
| 3개 언어 | 새 문구(잠깐 끄기 3값 · 소리 이름 · 채널 이름 4개 · 버튼 이름 · 미리보기 3값 · 기기 목록)는 ko · ja · en 함께. 버튼 이름은 짧게(HIG 「잘리지 않게」), Android 채널 이름도 받는 사람 언어 |

---

## 6. 단계 나누기

### B1 — 지금 웹에서 바로(RN 전, 서버 · 설정은 RN 이 그대로 재사용)

| # | 작업 | 담당 | 크기 |
| --- | --- | --- | --- |
| 1 | 마이그레이션 1개: `notification_preferences` `'*'` 줄 칸(`muted_until` · `badge_count` · `preview_level` · `sound_urgent` · `sound_normal` · `vibrate` · `desktop_sound`) · `notification_org_settings`(`preview_level` `'*'` 줄 · `os_level` 사건 줄) · `push_subscriptions` · `device_push_tokens`(`enabled` · `label` · `last_seen_at` · `level_filter`) + 체크 제약 | database-engineer | 소 |
| 2 | 카탈로그 `osLevel` · `actions` 추가 · 엔진 pushFor 에 잠깐 끄기 · 기기 거르기 · 미리보기 수준(글 만들기) | backend | 중 |
| 3 | 웹 푸시 내용에 단계 · 배지 숫자 · 버튼 실음, `sw.js`: `silent` · `requireInteraction` · `actions` · `setAppBadge` · 버튼 「확인」 서버 호출 | backend + frontend | 중 |
| 4 | 읽음 · 지우기 때 배지 숫자 맞추기(열린 탭은 실시간, 닫힌 기기는 확인 필요) | backend | 소~중 |
| 5 | 설정 core 함수 추가(`settings-core.ts` 세션 받는 함수 — RN API 준비, 23 §6-1) | backend | 소 |
| 6 | 모바일 설정 › 알림 재배치(4절) · 잠깐 끄기 버튼(알림 화면 · PC 종) · 기기 목록 · 「앱에서 적용돼요」 표시 | frontend + design | 중 |
| 7 | PC: 탭 제목 숫자 · 파비콘 점 · 열린 탭 소리 · 설치 앱 배지 · 회사 설정(미리보기 · 단계 내리기) | frontend | 중 |
| 8 | 문서: 14 · 24(B 절) · 24a(단계 열) · 04 · 05 · 16 · 01 · 06 | docs | 소 |

합계 **중(약 1.5~2주)**, 시안 먼저(새 캔버스, 지금 UI 나란히, 폰 · 폴드 · 태블릿 · PC × 3언어).

### B2 — RN R3 때(문서 23 R3 · 24 N6 와 한 묶음)

| # | 작업 | 크기 |
| --- | --- | --- |
| 1 | Expo 토큰 등록(이미 표 있음) · 앱 시작 때 Android 채널 4개(+ 소리별) 받는 사람 언어로 만들기 | 소 |
| 2 | 알림음 파일 넣기(설정 플러그인) · 보낼 때 iOS `sound` · Android 채널 id 고르기 | 소 |
| 3 | iOS Time Sensitive capability 켜기 · 푸시에 `interruptionLevel` 실음(Expo 푸시 지원 여부 확인 필요 — 안 되면 APNs 직접 보내기 검토) | 소~중 |
| 4 | 카테고리 · 버튼 등록, 버튼 응답 → R2 Bearer API(확인 · 읽음 · 1시간 끄기) | 중 |
| 5 | 배지 숫자(`badge`) · 앱 안 읽음 때 갱신 · 조용한 배지 갱신 푸시 | 소~중 |
| 6 | 묶음 키(iOS thread · Android group) | 소(확인 필요) |
| 7 | 미리보기 숨김 대체 글 · Android 잠금 화면 공개 수준 | 소 |
| 8 | 상태 점검 화면: 권한 · 시간 민감 허용 · 채널 꺼짐 읽고 「설정 열기」 | 소~중 |
| 9 | (별도 결정) 직원 호출 CallKit · VoIP | 23 §10-6 · 46 §7 몫 |

합계 **중(약 1.5주)**. 설정 값 · 엔진은 B1 것을 그대로 씀 — 두 번 일 없음.

---

## 7. 결정 표 (2026-12-15 확정 — 「확정안」 열대로)

| # | 질문 | 확정안 | 고르지 않은 안 |
| --- | --- | --- | --- |
| B-1 | 아주 급함(Critical — 무음 뚫기)을 쓸까 | **안 씀.** 급한 것도 「시간 민감」까지(심사 없음 · 집중 모드는 뚫음). 직원 호출 「전화처럼 울리기」는 CallKit 결정(23 · 46)에 맡김 | Apple 에 Critical 신청(직원 호출만) — 심사 실패 위험 · 출시 일정 영향 |
| B-2 | 단계 4개(급함 · 바로 · 보통 · 조용히)와 2-2 사건 배정 | **추천표 그대로** | 3개(급함 · 보통 · 조용히)로 줄이기 — 1순위가 모두 같은 소리 |
| B-3 | 회사가 사건 단계를 바꿀 수 있나 | **내리기만**(올리기 막음) | 올리기 · 내리기 모두 / 아예 못 바꿈(카탈로그 고정) |
| B-4 | 소리 고르기 범위 | **「급함 / 보통」 2묶음 × (Foldy 알림음 · 기기 기본 · 없음)** + 진동 켬/끔, 개인 | 사건마다 소리 / 소리 고르기 없음(기기 기본만) |
| B-5 | Foldy 전용 급한 알림음 만들까 | **만듦**(짧고 또렷한 1개, 디자인 결정 · 저작권 문제없는 자체 제작) | 기기 기본음만 |
| B-6 | 앱 아이콘 배지가 셀 것 | **안 읽은 알림 수**(종 배지와 같은 숫자), 개인 끔 가능 | 「처리 대기」(넘긴 일 · 승인 대기)까지 합산 / 급한 것만 |
| B-7 | 잠깐 끄기 선택지 · 잠금 알림 처리 | **1시간 · 근무 끝까지 · 내일 아침**, 잠금 알림은 근무 중이면 계속 옴(조용한 시간 규칙과 같게) | 30분 · 1시간 · 2시간 · 직접 입력 / 잠금 알림도 끔 |
| B-8 | 잠금 화면 미리보기 | **회사 기본 `safe`(지금과 같음) · 회사 잠금 가능 · 개인은 더 숨기기만** | 개인 설정만 / 회사 설정만 |
| B-9 | 알림 버튼 범위 | **급함 = 「확인」 「열기」(확인은 잠금 해제 필요) · 보통 = 「읽음」** → B1 결정 ①(2026-12-15)로 급함은 「확인」만, 「바로 답하기」(손님 메시지 글 입력)는 B2 뒤 별도 | 「1시간 끄기」도 모든 알림에 / 버튼 없음(열기만) |
| B-10 | 기기별 설정 범위 | **켬/끔 · 이름 · 「급한 것만」** | 켬/끔만 / 기기마다 사건별 설정(복잡) |
| B-11 | 반복 알림(같은 사람에게 다시 울림) | **안 만듦** — 다음 사람 넘기기 · P6 가 대신 | 급함만 2분 뒤 1회 다시 울림(회사 설정) |
| B-12 | PC 대시보드 소리 · 탭 제목 숫자 | **탭 제목 「(n)」 + 파비콘 점 기본 켬 · 소리는 급함만 기본 켬(개인 끔 가능)** | 소리 기본 끔 / 탭 표시 없음 |
| B-13 | 진행 순서 | **B1 을 지금 알림 갈래 안에서(시안 → 컨펌 → 구현), B2 는 RN R3 와 한 묶음** | B 전체를 RN R3 까지 미룸(웹 사용자는 그동안 못 씀) |


### B1 화면 · 서버 결정 (확정 2026-12-15 — 추천안대로)

| # | 질문 | 확정안 |
| --- | --- | --- |
| ① | 급한 알림 버튼 | **「확인」만.** 「열기」는 빼고 알림을 누르면 열린다(B-9 를 좁힘). 서버: urgent 기본 버튼 = `["ack"]`(`catalog.ts`), `sw.js` 의 `open` 은 손님 메시지(`guest_message.new`)용으로만 남음. 사건 키가 없으면 버튼 없음 |
| ② | 시험 보내기 자리 | **맨 위 상태 카드 안** |
| ③ | PC 탭 제목 | **「(3)」**, 급한 알림이 있으면 **「(!)」** 를 같이 |
| ④ | 폴드 · 태블릿 하위 화면 | **폴드 폭 = 다음 화면으로 넘겨서 열기**, 태블릿 폭에서만 오른쪽 칸 |
| ⑤ | 모바일 회사 알림 줄 | **목록 맨 끝 · 회사 알림을 바꿀 수 있는 사람(서버 권한과 같음 — `view.company`, 매니저 포함)** 에게 보임 · 2026-12-15 사용자 재확정(처음 적은 「어드민에게만」을 고침) |
| ⑥ | 회사 화면 칸 이름 | 기존 칸 = **「받는 때」**(급해요 / 보통 / 아침에 한 번에), 새 4단계 칸 = **「울림」** |
| ⑦ | 회사 미리보기 잠금 중 값 바꾸기 | **잠겨 있으면(`preview_locked = true`) 회사 `previewLevel` 도 어드민만** — 매니저(`automation.manage`)는 `forbidden`, 안 잠김이면 지금처럼 매니저도. 잠금 상태를 못 읽으면 `failed`(`settings-core.ts`) |
| ⑧ | 잠깐 끈 사람과 급한 알림 넘기기 | **지금 동작 유지** — 잠깐 끈 사람은 「급한 알림을 받을 수 없는 사람」으로 보고 ②단계에서 빠져 ③(어드민) 넘기기로 간다(코드 변경 없음) |

---

### 확인 필요 목록(구현 전 조사)

1. Expo 푸시 서비스가 `interruptionLevel` · `threadId`(묶음) · `categoryId` 를 그대로 넘기는지(아니면 APNs · FCM 직접).
2. 웹 알림 `actions` · `requireInteraction` · `silent` 의 브라우저별 지원(특히 iOS 홈 화면 PWA · macOS Safari).
3. SW 버튼 응답에서 로그인 쿠키로 같은 출처 POST 가 되는지(안 되면 짧은 서명 토큰을 푸시에 실음 — 보안 검토).
4. 웹 푸시로 「배지만 바꾸기」(알림 안 띄우고) 가 되는지 — 브라우저는 보통 푸시마다 알림을 띄우도록 강제(Chrome 의 userVisibleOnly).
5. Android 런처별 배지 숫자 표시 · 채널 `bypassDnd` 허락 흐름 · 앱에서 채널 꺼짐 여부 읽기.
6. 열린 탭 소리의 자동 재생 규칙(사용자가 한 번 누른 뒤부터인지).

---

## 8. B1 서버 구현 기록 (2026-12-15, 작업 트리 notif-n0 — 커밋 전)

B1 표 1~5번(서버). 화면(6 · 7번)은 시안 컨펌 뒤. 아래는 화면이 부를 액션 · 돌려주는 모양까지 준비된 상태.

- **마이그레이션** `202612300101_notif_b1_native_settings.sql`(로컬 적용 · 다시 적용해도 같음 확인, 운영 미적용):
  `notification_preferences` `'*'` 줄만 `muted_until` · `badge_count`(unread/off) · `preview_level` · `sound_urgent` · `sound_normal`(foldy_alert/default/none) · `vibrate` · `desktop_sound`(off/urgent/immediate) · `tab_badge` /
  `notification_org_settings` `'*'` 줄만 `preview_level` · `preview_locked`, 사건 줄만 `os_level`(immediate/normal/quiet — `urgent` 로 올리기는 DB 도 막음) /
  `push_subscriptions` · `device_push_tokens` `enabled`(기본 true) · `label`(1~60자) · `last_seen_at` · `level_filter`(all/urgent_only). GRANT · RLS 그대로.
- **카탈로그**(`catalog.ts`): `osLevel` · `actions` 필수 칸. ★ = urgent · 그 밖 1순위 = immediate · 2순위 = normal · 3순위 = quiet. 버튼: urgent = 확인(결정 ①), normal = 읽음,
  `guest_message.new` = 열기. 회사 값은 `effectiveOsLevel()` 로 낮추기만, 낮춘 단계의 버튼은 그 단계 기본(`actionsForLevel`).
- **엔진**: `planRecipients` 가 단계(`plan.osLevel`)를 정하고, 잠깐 끄기 중이면 푸시를 끈다(잠금 알림 + 근무 시간 안이면 예외 — 조용한 시간과 같은 규칙).
  끈 사람은 ② 「푸시가 닿는 사람」에서 빠져 ③(어드민)으로 넘어간다. 기기: `enabled = false` 는 빼고, `urgent_only` 기기는 urgent 만(`deviceAcceptsLevel`) — 닿는 사람 판정 · 대기열 · 보낼 때 모두.
- **웹 푸시 내용**: `level` · `badge`(종 배지와 같은 안 읽은 수, 숫자 끈 사람은 0 = 지우기) · `actions`(받는 사람 언어 「확인 · 열기 · 읽음」) · `notificationId` · `incidentKey`.
  urgency 헤더 = urgent/immediate high · normal normal · quiet low. 미리보기는 회사 기본(safe) · 회사 잠금 · 개인은 더 숨기기만(`effectivePreviewLevel`),
  `full` 이어도 급여 · 재류카드 · 직원 서류 알림은 본문 숨김. 단계 정보가 없는 B1 전 줄은 「바로」(예전과 같은 울림).
- **`public/sw.js`**: quiet = `silent` · urgent = `requireInteraction` · `actions` 는 지원 확인(`"actions" in Notification.prototype`, 최대 2개) · `setAppBadge`/`clearAppBadge` 지원 확인 ·
  열린 탭에 `postMessage({type:"foldy-push"|"foldy-badge"})`. 버튼 「확인」 · 「읽음」 = 창 없이 같은 출처 POST `/api/notifications/action`(쿠키 세션, Origin · Sec-Fetch-Site · JSON 확인),
  응답의 `badge` 로 아이콘 숫자를 바로 맞춤. 「확인」 실패면 그 화면을 연다.
- **배지 맞추기**: `getNotificationBadgeForSession`(inbox-core) · 공용 액션 `getNotificationBadge()` → `{ badge, badgeOn }`. 화면은 읽음 · 지우기 · 실시간 갱신 뒤 이 값으로 `setAppBadge`.
  웹 푸시는 「배지만 바꾸는」 조용한 푸시가 없어(Chrome userVisibleOnly) **닫힌 다른 기기는 다음 푸시 · 앱 열 때** 맞춰진다(B2 앱은 조용한 배지 푸시로 해결).
- **core(세션을 받는 함수, RN API 재사용)**: `native-settings-core.ts` — `readNativeNotificationSettingsForSession` · `saveNotificationMuteForSession`(1h · work_end · tomorrow_morning · null, 회사 시간대 ·
  회사 근무 시간 · 아침 요약 시각, 근무 밖 work_end = invalid) · `saveNotificationAlertStyleForSession`(보낸 칸만, 회사가 미리보기를 잠갔으면 개인 미리보기 = locked).
  `push-devices-core.ts` — `listPushDevicesForSession`(endpoint 는 안 돌려줌, `isThisDevice`) · `updatePushDeviceForSession` · `removePushDeviceByIdForSession`(내 줄만), 등록 때 `last_seen_at`.
  `settings-core.ts` — 회사 표에 `osLevel`(카탈로그보다 낮을 때만, 아니면 invalid) · `wide.previewLevel` · `wide.previewLocked`(어드민 단계만). 화면 데이터: `CompanyEventView.osLevel/recommendedOsLevel/lowerOsLevels` · `CompanyWideView.previewLevel/previewLocked`.
  웹 껍데기: `src/actions/notification-settings.ts`(`getNativeNotificationSettings` · `saveNotificationMute` · `saveNotificationAlertStyle`) · `src/actions/push-subscriptions.ts`(`listPushDevices` · `updatePushDevice` · `removePushDevice`).
- **확인 필요 목록 결과**: ② `actions` 는 Chrome · Edge(데스크톱 · Android)만, iOS · macOS Safari 는 `actions` · `requireInteraction` 무시, `silent` 는 Chrome 에서 됨,
  `setAppBadge` 는 iOS 16.4+ 홈 화면 PWA · 설치한 Chrome/Edge 앱. ③ SW 의 같은 출처 fetch 는 쿠키를 싣는다(SameSite=Lax 도 같은 사이트) → 서명 토큰 불필요(대안으로만 남김).
  ④ 배지만 바꾸기 불가(위). ⑥ 열린 탭 소리는 사용자가 그 탭을 한 번 누른 뒤부터(자동 재생 규칙) — 화면(7번)이 처리.
- **배포 순서**: **운영 마이그레이션 `202612300101` 먼저 → 그다음 코드 푸시.** 방어도 넣었다 — 코드가 먼저 나가도 B1 새 칸을 읽는 곳(엔진 받는 사람 · 대기열 채널 ·
  웹 푸시 보내기 · 설정 화면 데이터 · 기기 등록 · 이 기기 상태 · 배지)은 「칸 없음」(42703 · PGRST204)이면 예전 칸으로 한 번 다시 읽는다(`b1-schema-fallback.ts`,
  새 칸 = 비어 있음 = 예전 동작). 그동안 B1 새 설정 저장은 실패로 돌아온다.
- **검사 뒤 고침(2026-12-15)**: 미리보기 설정을 못 읽으면 `title_only`(가장 숨김, fail-closed) · 칸이 아직 없을 때만 safe. `getNotificationBadge` 는 안 읽은 수 · 개인 줄을 못 읽으면
  `{ ok:false, error:"failed" }`(throw 안 함), 보내기의 배지 셈도 기능 목록을 못 읽으면 null(이번 푸시는 배지 안 건드림). action route 는 두 버튼 모두 지원 보기 403.
  sw.js 단계 없음 기본 = immediate(서버와 같음) · 「읽음」 실패도 그 화면 열기. `getPushSubscriptionState` 가 `enabled` 를 싣는다(구독은 있는데 「받는 기기」에서 끈 상태 구분).
  「내일 아침」은 아침 시각까지 1시간 안 남았으면 그 다음 날 아침.
- **B-9 「잠금 해제 필요」**: 웹 알림 버튼은 잠금 해제를 강제할 수 없다 — RN 의 `authenticationRequired` 몫(B2).
- **B1 결정 ⑦ · ⑧ · ①(2026-12-15)**: 회사 미리보기 잠금 중 값 변경은 어드민만(매니저 forbidden) · 잠깐 끈 사람은 급한 알림 ③ 넘기기 대상(동작 그대로) · 급한 알림 버튼은 「확인」만.
- **단계를 내린 급함 사건**: 버튼이 그 단계 기본(확인 없음)이라 푸시에서 확인은 못 하고, 사건 넘기기(②→③)는 그대로 계속된다.
- **남은 것**: 화면(6 · 7번) · 단색 `badge` 아이콘 파일(상태 표시줄용, 없어서 안 넣음) · 서머타임 바뀌는 날 「근무 끝까지」 · 「내일 아침」 1시간 어긋날 수 있음(그날만) ·
  `device_push_tokens` 칸은 B2(RN) 때 씀 · 로컬 DB 에 N2 권한 회수(`202612210102`)가 빠져 있음(이번 작업과 무관 — 로컬 정리 필요).

### B1 화면 구현 기록 (2026-12-15, 작업 트리 notif-n0 — 커밋 전, 시안 CR1kVTAo… 기준)

- **모바일 `/mobile/settings/notifications`**: 맨 위 **상태 카드**(결정 ② — 켬 = 옅은 보라 · 끔/멈춤 = 회색 · 막힘 = 옅은 빨강, 켬이면 「시험 보내기」 · 「끄기」, 꺼져 있으면 「켜기」) →
  **잠깐 끄기 줄**(공용 `BottomSheet` — 1시간 · 근무 끝날 때까지(근무 밖이면 막고 안내) · 내일 아침까지, 끈 동안은 「14:20까지 꺼짐」 + 「다시 켜기」) → 기존 내 알림(울림 · 방해 금지 · 알림마다 · 따라가기) →
  **「자세히」 접기**(소리 · 진동 · 배지 / 미리 보기 / 내 기기) → 항상 받는 알림 → **회사 알림 줄은 맨 끝**(결정 ⑤, `view.company` 가 있을 때 = 서버 권한).
  하위 화면은 `?sub=sound|preview|devices|company`(얕은 주소 — 폰 · 폴드는 다음 화면(`pushState`, 스와이프 뒤로), **태블릿만 오른쪽 칸**(`replaceState`, 결정 ④)).
- **PC `/admin/settings/notifications`**: 왼쪽 200px 목차(이 기기 · 잠깐 끄기 · 내 알림 · 소리 · 진동 · 배지 · 미리 보기 · 내 기기 | 회사 알림) · 오른쪽 내용 최대 680px.
  목차는 스크롤 위치를 따라 옅은 보라 바탕(왼쪽 막대 없음). 회사 알림은 `?view=company`(같은 화면 안에서 바뀜).
- **회사 알림**: 사건 줄 칸 이름 「받는 때」(예전 칸) + 새 칸 **「울림」 4단계**(결정 ⑥ — 추천보다 높은 칸은 보이되 막음, `alertLevelOptions`) ·
  회사 미리보기 + **잠금**(잠금 스위치는 어드민만 보임 · 잠겨 있으면 매니저는 값도 못 바꿈, 서버가 forbidden — 결정 ⑦).
- **탭 제목 숫자**(결정 ③): `AdminTabBadge`(AdminShell 안, 그리는 것 없음) — 「(3) Foldy」, 급한 푸시가 탭을 안 보는 동안 오면 「(!) (3) Foldy」(탭을 다시 보면 「(!)」 지움).
  처음 · 탭으로 돌아올 때 `getNotificationBadge()`, sw.js `foldy-push` · `foldy-badge` 메시지로 바로 갱신. 숫자 끔(`badge_count=off`)이나 「탭 제목 숫자」 끔이면 0.
  설치한 앱이면 `setAppBadge`/`clearAppBadge`(있을 때만). 열린 탭 소리(`desktop_sound`) = 짧은 두 음(WebAudio, 브라우저가 막으면 조용히).
  `getNotificationBadgeForSession` 이 `tabBadge` · `desktopSound` 도 돌려준다(inbox-core).
- **순수 함수**: `src/lib/notifications/b1-screen.ts`(탭 제목 · 울림 칸 · 미리보기 잠금 · 기기 줄 · 잠깐 끄기 글 · 마지막 사용 날짜 · 저장 실패 되돌리기) — 테스트 `notification-b1-screen.test.ts` 25개.
- **시안과 다른 점**: 「시험 보내기」는 이 기기에서 바로 띄움(서버 왕복 없음) · 「푸시 켠 사람 N명」은 서버가 수를 안 줘서 뺌 · 이 기기 줄은 지우기 대신 상태 카드 「끄기」(구독 해제) ·
  ~~잠깐 끄기 시각은 기기 시간대로 표시~~(1차 고치기에서 회사 시간대로 바꿈 — 아래) · 설정을 못 읽으면 기본값을 지어내지 않고 오류 화면 · 페이지를 옮기면 「(!)」는 사라짐(숫자는 다시 읽음).
- **1차 고치기(2026-12-15, 리뷰 반영)**:
  - **회사 시간대**: `NativeNotificationSettings.timeZone`(`loadCompanyClock` 과 같은 값, 회사 설정) — 잠깐 끄기 끝 시각 · 「다른 날」 판단 · 기기 「마지막 사용」 날짜를 이 시간대로 그린다(도쿄를 코드에 박지 않음).
  - **앱 아이콘 숫자(모바일)**: `AppBadgeSync`(모바일 셸, 그리는 것 없음) — 처음 · 화면 복귀 · 실시간 갱신(`notificationLiveSources`) · sw.js 메시지 · 읽음/지우기 뒤 `getNotificationBadge()` → `setAppBadge`(있을 때만, `badge_count=off` 면 지움).
    읽음 · 지우기 쪽은 `requestBadgeSync()`(창 이벤트 `foldy:badge-sync`) 한 줄 — 모바일 알림 목록 · PC 종 · PC 알림 화면이 부르고, `AdminTabBadge`(PC 탭 제목 「(n)」)와 `AppBadgeSync` 가 같이 듣는다.
  - **초점**: 폰 · 폴드에서 하위 화면이 열리면 그 화면 제목(`tabIndex=-1`)으로, 돌아오면 눌렀던 줄로(태블릿은 줄과 칸이 나란히라 옮기지 않음).
  - **저장 실패**: 소리 · 배지 · 미리보기 저장이 실패하면 보낸 칸만 되돌린다(`styleRollback`) — 그사이 바꾼 다른 칸은 그대로.
  - **다시 구독했는데 「받는 기기」에서 꺼진 줄**: 실패 알림 없이 상태 카드(멈춤 안내)만.
  - **화면**: 태블릿 오른쪽 빈 칸 = 아이콘 · 제목 · 한 줄 안내(새 문구 `emptyPaneTitle` ko · ja · en) · 고르기 줄 회색 hover 는 마우스 기기에서만(`@media (hover: hover)`) ·
    소리 화면 진동 줄을 위 제목 · 안내와 같은 시작점으로. 쓰지 않던 문구 `deviceMenu` 삭제(ko · ja · en).
- **2차(2026-12-15, 사용자 결정 2개)**: 모바일 회사 알림 줄은 바꿀 수 있는 사람 모두(코드 `view.company` 그대로 — 결정 ⑤ 문구 고침) · ko 「울림」 4단계 이름 강하게 · 바로 · 살짝 · 조용히(`b1.osLevels`, ja · en 그대로).
- **3차(2026-12-15, 화면 검사 반영)**:
  - **잠깐 꺼짐은 상태 카드 안에서**: 이 기기가 켜져 있고 잠깐 끄기 중이면 상태 카드가 「잠깐 꺼짐」(아이콘 벨 꺼짐 · 「HH:MM까지 꺼짐」 · 「항상 받는 알림은 근무 시간에 그대로 와요」 · 「다시 켜기」)으로 바뀐다. 시험 보내기는 숨김, 카드 밖 「…까지 꺼짐 · 다시 켜기」 줄은 그리지 않는다(모바일은 잠깐 끄기 줄 자체를 숨김 — 다시 켠 뒤 새로 고른다, PC 는 잠깐 끄기 칸에 고르기 줄을 그대로 둬 시간을 바꿀 수 있음). 이 기기가 꺼져 있으면(꺼짐 · 잠시 꺼 둠 · 막힘) 켜기가 먼저라 기기 상태를 보여 준다 — 판정 `statusCardState()`(`b1-screen.ts`). 새 문구 `statusSnoozed` · `statusSnoozedHint`(ko · ja · en).
  - **잠시 꺼 둠 · 꺼짐 아이콘 구분**: 잠시 꺼 둠(받는 기기에서 끈 기기) = 멈춤 아이콘(`CirclePause`), 꺼짐 = 벨 꺼짐.
  - **줄 값 폭**: 공용 줄(`.ns-row`) 값은 한 줄 · 최대 `min(11rem, 38vw)` · 말줄임 — 긴 값(ja 「フォロー中の案件はありません」)이 제목을 밀지 않게. 제목은 단어 중간에서 끊지 않음(ko `keep-all`, ja 구 단위 `auto-phrase`).
  - **소리 고르기 짧은 이름**: 고르기 칸 전용 `b1.soundsShort`(en 「Default」, ko · ja 는 원래 이름) — 「소리 …」 요약 줄은 `b1.sounds` 그대로.
