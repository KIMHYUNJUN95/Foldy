# 56a. 연결 부록 — 서비스별 권한 · 범위 조사

> 상태: **조사 2026-12-08 · 구현 전.** 문서 56 §11 「서비스마다 최대 범위로 연동」 원칙의 바탕 자료다. 공식 문서만 읽었고, 공식 페이지로 확인 못 한 것은 「확인 필요」로 적었다(추측하지 않음).
> 일부 칸(Claude · ChatGPT 플랜, freee 토큰 수명 · 호출 제한, 카카오 심사 기준)은 공식 페이지 검색 요약에서 가져왔다 — 원문 직접 확인 전이니 구현 전에 다시 본다.
> 공식 문서는 바뀐다 — **각 서비스를 구현하기 전에 그 절을 다시 확인**한다(진행표 22 「0-I」 · 19 B-16).
> 원칙(56 §11): 허락되는 가장 넓은 범위(읽기 · 쓰기 · 지우기 · 받기)로 연결하고, 되돌릴 수 없는 쓰기 · 지우기는 회사 스위치 뒤 기본 꺼짐. 서비스가 열지 않는 것은 「제공 안 됨」으로 적는다. 비밀은 Vault 에만(문서 17 I4).

## 0. 한눈에 — Foldy 가 요청할 범위 · 기본 꺼둘 위험한 쓰기

| 서비스 | 쓰임(56 §13 순서) | 인증 | Foldy 가 요청할 「최대 범위」 | 회사 스위치 뒤 · 기본 꺼짐 |
| --- | --- | --- | --- | --- |
| Beds24 v2 | 예약 · 가격(있음) | 초대 코드 → refresh token | `all:` × bookings · bookings-personal · bookings-financial · inventory · properties · accounts (+ channels 확인 필요) | 예약 취소 · 지우기, 가격 · 재고 덮어쓰기, 숙소 지우기 |
| PriceLabs | 가격(있음 · 준비 중) | API 키(`X-API-Key`) | 범위 개념 없음 — 계정주 키 | 날짜별 덮어쓰기 지우기 · 가격 sync(리스팅당 월 요금) |
| Slack | 알림(있음) | OAuth 봇 토큰 | §3 의 「최대 범위」 줄 | 메시지 지우기(확인 필요) |
| Telegram | 알림 2 | 봇 토큰 | 범위 개념 없음(프라이버시 모드 · 관리자 권한) | 메시지 지우기 |
| LINE WORKS | 알림 2 | OAuth 2.0 | `bot user calendar` (+ `bot.read`) | 일정 지우기 |
| Microsoft Teams | 알림 2 | Entra ID OAuth · 봇 | 위임 `ChannelMessage.Send Chat.ReadWrite` + 봇 RSC | — |
| LINE 공식 계정 | 손님 3 | 채널 액세스 토큰 | 범위 개념 없음 | broadcast · 대량 push(건당 요금) |
| WhatsApp | 손님 3 | 시스템 사용자 토큰 | `whatsapp_business_messaging` · `whatsapp_business_management` | 템플릿 만들기 · 지우기, 마케팅 템플릿 보내기 |
| 카카오 알림톡 | 손님 · 알림 4 | 딜러사 API | 범위 개념 없음 | — (정보성 템플릿만 보낼 수 있음) |
| Google Calendar | 후보 | OAuth 2.0 | 원칙상 `calendar`(전체), 단 구글 검증 부담 — 구현 때 `calendar.events` 와 비교해 결정 | 일정 지우기 · 캘린더 공유 바꾸기 |
| freee | 후보(회계) | OAuth 2.0 | 앱 등록 때 범위 정의 — 이름 확인 필요 | 거래 · 증빙 지우기 |
| RemoteLOCK | 후보(잠금) | OAuth 2.0 | 범위 개념 없음 — 로그인 사용자 권한 | 잠금 열기 · 출입 인원 지우기 · 접근 회수 |
| 원격 MCP(회사 AI → Foldy) | AI ② | OAuth 2.1(MCP 스펙) | Foldy 쪽 도구 = 그 사람 역할 범위 | 쓰기 · 지우기 도구 전부(56 §12-1) |

- 서로 다른 점 두 가지: **Google Calendar** 문서는 범위를 좁게 쓰라고 권하고(민감 범위는 구글 검증), **Teams** 의 `ChannelMessage.Read.All` 은 보호 API 라 승인 절차가 있을 수 있다(확인 필요). 둘 다 「최대 범위」 원칙과 부딪히므로 구현 때 검증 · 승인 비용을 보고 사용자에게 묻는다.
- 「제공 안 됨」 대표: 메신저 봇(Telegram · LINE · WhatsApp · LINE WORKS)은 **봇이 들어오기 전 · 웹훅으로 받기 전 대화를 가져올 수 없다**(문서에서 조회 API 를 찾지 못함). Slack 은 상용 비마켓 앱의 지난 대화 읽기가 분당 1회로 막혀 대량 가져오기가 사실상 안 된다.

표기: 확인 필요 = 공식 페이지에서 확인 못 함. 공식 문서에서 못 찾은 것은 추측하지 않음.

## 1. Beds24 API v2
| | 내용 |
|---|---|
| 읽기 | `read:<범위>` — 범위: bookings, bookings-personal, bookings-financial, inventory, properties, accounts (channels 는 invite code 설명에 있음) |
| 쓰기 | `write:<범위>` |
| 삭제 | `delete:<범위>` (방식 read / write / delete, `all:` 은 전부) |
| 받기 | 예약 웹훅(설정 > 속성 > 접근 > Booking webhooks). 새 예약 · 날짜 변경 · 취소 등 큰 변경에 발송. 메시지는 별도 웹훅 없이 예약 웹훅에 포함. 재고 · 요금 변경은 inventory 웹훅. API 로 만든 예약은 `allowWebhooks=true` 가 있어야 발송. Swagger 에선 Alpha 표기 |
- 인증: 초대 코드(24시간) -> 리프레시 토큰(30일 미사용 시 만료) -> 토큰(24시간). 헤더 `token`. 장기 토큰은 읽기 전용(90일 미사용 만료). 범위는 코드 생성 뒤 변경 불가. 연결된(linked) 속성은 「Allow linked properties」 체크해야 접근.
- 제한: 기본 5분당 100 크레딧(계정 단위, 요청마다 비용), 헤더로 잔량 표시. 증량은 지원 티켓(위키에 200크레딧 월 10유로 언급).
- 최대 범위: `all:bookings`, `all:bookings-personal`, `all:bookings-financial`, `all:inventory`, `all:properties`, `all:accounts`, (channels 는 확인 필요: 메서드별 이름)
- 제공 안 되는 것: 별도 메시지 웹훅 없음. 범위 사후 변경 불가.
- 출처: https://beds24.com/api/v2/apiV2.yaml , https://wiki.beds24.com/index.php/API_V2.0

## 2. PriceLabs Customer API
| | 내용 |
|---|---|
| 읽기 | 리스팅, 가격, 이웃 데이터, 예약(매출 포함), 예약 리포트, 로그, 액션, 오버라이드, 커스터마이즈 조회 |
| 쓰기 | 리스팅 수정, 날짜별 오버라이드(DSO) 추가/수정, 커스터마이즈 저장, 가격 sync/refresh, 예약 생성/수정, 그룹 생성, 매핑 |
| 삭제 | DSO 삭제(리스팅/그룹). 그 외 삭제는 확인 필요 |
| 받기 | 고객 API 웹훅은 문서 목차에 없음(확인 필요). 별도 Integration API 에 Hook URL 있음(PMS 연동용) |
- 인증: 계정 설정 > API Details 에서 활성화한 API 키, 헤더 `X-API-Key`. 팀원은 계정주가 허용해야 하고 자기 키는 본인이 볼 수 있는 리스팅만 반환. OAuth 범위 개념 없음.
- 제한: 분당 60 · 시간당 1,000 (초과 429, 증량은 지원 문의). 가격 sync 되는 리스팅당 월 $1 부과. 
- 최대 범위: 범위 개념 없음 — 계정주 키 1개(전체).
- 제공 안 되는 것: 확인 필요
- 출처: https://developers.pricelabs.co/customer-api/api-reference/enable-the-api.md , https://developers.pricelabs.co/llms.txt

## 3. Slack
| | 내용 |
|---|---|
| 읽기 | `channels:read` `groups:read` (목록) · `channels:history` `groups:history` `im:history` (메시지) · `users:read` · `reactions:read` · `files:read` |
| 쓰기 | `chat:write` · `reactions:write` · `files:write` · `commands`(슬래시) |
| 삭제 | 확인 필요 (자기 메시지 삭제는 chat:write 로 가능한지 이 조사에서 못 확인) |
| 받기 | Events API(봇 이벤트 message.channels, reaction_added 등, `app_mentions:read`) + Interactivity Request URL(버튼 · 모달 · 단축키) |
- 인증: OAuth 2.0 봇 토큰(xoxb). 이벤트는 서명 비밀값으로 검증, 3초 안에 2xx 응답, 실패 시 최대 3회 재시도(즉시 · 1분 · 5분), 시간당 30,000건 초과 시 app_rate_limited. Interactivity 도 3초 ack, trigger_id 는 3초 안에 1회만. 공개 배포 앱은 HTTPS URL 필수.
- 제한: Marketplace 밖의 상용 배포 앱은 `conversations.history` / `replies` 가 분당 1회 · 한 번에 15개(2025-05-29 이후 신규 앱 · 신규 설치). 고객이 직접 만든 내부 앱 · Marketplace 앱은 영향 없음.
- 최대 범위: `chat:write channels:read channels:history groups:read groups:history im:history users:read reactions:read reactions:write files:read files:write commands app_mentions:read`
- 제공 안 되는 것: 봇이 초대되지 않은 채널 읽기 불가(공개 채널은 join 필요 — 확인 필요), 위 속도 제한으로 과거 대화 대량 조회 사실상 불가.
- 출처: https://docs.slack.dev/reference/scopes , https://docs.slack.dev/apis/events-api/ , https://docs.slack.dev/interactivity/handling-user-interaction.md , https://docs.slack.dev/changelog/2025/05/29/rate-limit-changes-for-non-marketplace-apps/

## 4. Telegram Bot API
| | 내용 |
|---|---|
| 읽기 | 봇이 받는 메시지만(아래 프라이버시 모드). 과거 대화 조회 API 는 문서에서 확인 못 함 |
| 쓰기 | sendMessage 등 (봇 토큰) |
| 삭제 | 확인 필요 (deleteMessage 존재는 알려져 있으나 이번 조사에서 페이지 본문 미확인) |
| 받기 | getUpdates 또는 setWebhook(공식 서버: HTTPS, 포트 443/80/88/8443, 연결 1~100) |
- 인증: BotFather 로 발급한 봇 토큰(OAuth 아님).
- 제한: 그룹에서 프라이버시 모드 기본 ON — 봇은 명령어(`/cmd@bot`), 봇 메시지에 대한 답장, 인라인 등만 받음. 관리자로 추가된 봇은 전체 수신. 모드를 끄려면 봇을 그룹에 다시 추가. 1:1 대화와 가입한 채널의 메시지는 항상 수신. 파일: 다운로드 20MB / 업로드 50MB. 속도 제한 수치는 문서에 없음(에러 재시도 권장).
- 최대 범위: 범위 개념 없음 — 프라이버시 모드 OFF 또는 그룹 관리자 권한.
- 제공 안 되는 것: 봇이 추가되기 전 대화 기록 — 문서에 조회 방법 없음(확인 필요 수준으로 보수적으로 「제공 안 됨」 취급).
- 출처: https://core.telegram.org/bots/features , https://core.telegram.org/bots/api

## 5. LINE WORKS API 2.0
| | 내용 |
|---|---|
| 읽기 | `user.read`(구성원), `calendar.read`, `bot.read` |
| 쓰기 | `bot`(메시지 발송, 읽기/쓰기), `calendar`, `user`(user.read 포함) |
| 삭제 | 확인 필요 |
| 받기 | 봇 Callback URL 1개(봇당), Bot Secret 으로 서명 검증, HTTPS 승인 CA 인증서만 |
- 인증: OAuth 2.0. 메시지 발송은 `user` 가 아니라 `bot` 범위. 범위는 로그인 화면에 표시됨. 서비스 계정 / 사용자 계정 구분은 확인 필요. 아래 범위 표는 한국어 페이지(NAVER WORKS 표기) — LINE WORKS 일본어 페이지 동일 여부 확인 필요. 플랜별 사용 가능 범위 다름.
- 제한: 테넌트당 봇 300개, 봇은 개발자 콘솔 + 관리자 화면 양쪽에서 추가해야 사용자에게 보임, 상태가 「서비스 중」일 때만 발송. 외부 사용자(LINE 사용자 · 타 조직)가 있는 방엔 봇 불가. 500명 이상 방은 푸시 알림 안 감. 단체방은 「메시지방 참여」 정책 켜야 함.
- 최대 범위: `bot user calendar` (+ 필요 시 `bot.read`)
- 제공 안 되는 것: 대화 기록 조회 — 확인 필요
- 출처: https://developers.worksmobile.com/kr/docs/auth-scope , https://developers.worksmobile.com/kr/docs/bot

## 6. Microsoft Teams
| | 내용 |
|---|---|
| 읽기 | `ChannelMessage.Read.All`(위임 · 앱, 관리자 동의 필요) · `Chat.Read.All`(앱 전용, 관리자 동의) · 봇 RSC `ChannelMessage.Read.Group` / `ChatMessage.Read.Chat`(설치 시 팀/채팅 소유자 동의) |
| 쓰기 | `ChannelMessage.Send`(위임만, 관리자 동의 불필요) · `Chat.ReadWrite`(위임만) |
| 삭제 | 확인 필요 |
| 받기 | Bot Framework / Teams 봇 메시지. 기본은 @멘션된 메시지만, RSC 를 매니페스트에 넣으면 전체 수신. 다른 봇 · Workflows 봇이 쓴 메시지는 전달 안 됨 |
- 인증: Entra ID(Azure AD) OAuth. 메시지 보내기 API 는 개인 MS 계정 미지원, 앱 권한은 마이그레이션 용도(`Teamwork.Migrate.All`)만 — 즉 앱 단독으로 채널에 글쓰기 불가, 봇을 쓰거나 사용자 위임.
- 제한: Office 365 커넥터(Incoming Webhook)는 폐기 예정, 신규 생성 곧 차단 -> Workflows(Power Automate)의 「Teams webhook request 수신」 트리거로 대체. Workflows 는 소유자(사용자)에 묶여 소유자가 떠나면 고아 흐름. 보호 API(ChannelMessage.Read.All 등)의 승인 신청 · 종량 과금 여부는 확인 필요(해당 페이지 404). Teams 를 로그 저장소처럼 쓰면 약관 위반으로 명시.
- 최대 범위: 위임 `ChannelMessage.Send Chat.ReadWrite` + 봇 RSC `ChannelMessage.Read.Group ChatMessage.Read.Chat` (`ChannelMessage.Read.All` 은 보호 API라 피하는 쪽)
- 제공 안 되는 것: 앱 전용 권한으로 채널 글쓰기, 다른 봇 메시지 수신
- 출처: https://learn.microsoft.com/en-us/graph/permissions-reference , https://learn.microsoft.com/en-us/graph/api/chatmessage-post , https://learn.microsoft.com/en-us/microsoftteams/m365-custom-connectors , https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-messages-with-rsc

## 7. LINE Messaging API
| | 내용 |
|---|---|
| 읽기 | 이용자가 보낸 이미지 · 영상 · 음성 · 파일을 웹훅의 메시지 ID 로 조회(일정 시간 뒤 자동 삭제). 대화 기록 조회 API 없음(문서에서 확인 못 함) |
| 쓰기 | reply / push / multicast / narrowcast / broadcast. 그룹 채팅 지원 |
| 삭제 | 확인 필요 |
| 받기 | 웹훅(HTTPS POST, 서명 검증): 메시지 · 수정 · 취소(unsend) · follow/unfollow · join/leave · 멤버 입퇴장 · postback · 영상 시청 완료 · beacon · 계정 연결 · membership |
- 인증: 채널 액세스 토큰(v2.1 단기 / 상태 없음 등 발급 · 검증 · 폐기 엔드포인트).
- 제한(요금): 답장(reply)은 메시지 수에 안 셈. push · multicast · broadcast · narrowcast 는 수신자 1명당 1건으로 집계. 일본 예시(세금 별도): Communication 무료 월 200건 · Light 5,000엔 5,000건 · Standard 15,000엔 30,000건(추가 건당 최대 3엔). Communication · Light 는 추가 발송 불가, 한도 초과 시 에러. 나라별로 다름. 한도 · 사용량 조회 API 있음.
- 최대 범위: 범위 개념 없음(채널 단위 토큰).
- 제공 안 되는 것: 과거 대화 내역(웹훅으로 받은 것만 보관 가능), 이용자 콘텐츠는 일정 시간 후 삭제.
- 출처: https://developers.line.biz/en/reference/messaging-api/ , https://developers.line.biz/en/docs/messaging-api/pricing/ , https://developers.line.biz/en/docs/messaging-api/overview/

## 8. WhatsApp Cloud API
| | 내용 |
|---|---|
| 읽기 | 웹훅으로 받는 수신 메시지 · 상태. 템플릿 상태는 Template API 로 조회 |
| 쓰기 | 24시간 고객 서비스 창 안: 자유 텍스트. 창 밖: 승인된 템플릿만 |
| 삭제 | 확인 필요 |
| 받기 | 웹훅(수신 메시지, 전달 상태, 에러, `message_template_status_update`) |
- 인증: OAuth 액세스 토큰. 시스템 사용자 영구 토큰에 `whatsapp_business_messaging` + `whatsapp_business_management` 권한 추가. 고객사 계정 연결은 Tech Provider / Embedded Signup(앱 심사 필요 여부는 확인 필요).
- 제한: 템플릿은 category(authentication / marketing / utility) 필요, 자동 심사(최대 24시간), 품질 낮으면 일시중지 · 비활성. 수신 동의(opt-in) 필요. 2025-07-01부터 전달된 메시지당 과금(템플릿 카테고리 · 수신 국가별). 서비스(자유 답변) 메시지는 2026-10-01부터 번호당 월 1,000건 무료 후 유료. 광고 진입점(FEP) 창 최대 7일 무료. 처리량 기본 초당 80건, 같은 수신자엔 약 6초에 1건. 사업자 인증 시 처리량 상향.
- 최대 범위: `whatsapp_business_messaging`, `whatsapp_business_management`
- 제공 안 되는 것: 24시간 밖 자유 텍스트, 과거 대화 조회(문서에 없음 — 확인 필요).
- 출처: https://developers.facebook.com/docs/whatsapp/cloud-api/overview , https://developers.facebook.com/docs/whatsapp/pricing , https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview , https://developers.facebook.com/docs/whatsapp/business-management-api/get-started

## 9. 카카오 알림톡 / 카카오톡 채널
| | 내용 |
|---|---|
| 읽기 | 확인 필요 (발송 결과 조회 방식은 딜러사 API 별로 다름) |
| 쓰기 | 알림톡 발송(정보성 메시지만, 승인된 템플릿만) |
| 삭제 | 확인 필요 |
| 받기 | 확인 필요 (결과 수신은 딜러사 비즈메시지 API 에 따라 다름) |
- 인증: 카카오 공식 딜러사와 계약 후 딜러사의 비즈메시지 API 사용(딜러사 14곳 목록, 요금 · 서비스 범위는 딜러사마다 다름). OAuth 범위 없음.
- 제한: 카카오톡 채널 개설 + 비즈니스 채널 전환 + 홈공개 ON + 고객센터 연락처 입력. 템플릿은 카카오 내부 심사 필수, 광고성 내용 포함 시 발송 불가, 수신자 정보만 바뀌고 같은 조건에서 늘 같은 내용이어야 함(공지처럼 간헐적 안내 불가). 헤더 이미지 규격 어기면 반려. 수신자 번호는 합법적으로 수집한 것만. 요금은 문서에 없음.
- 최대 범위: 범위 개념 없음.
- 제공 안 되는 것: 광고 · 비정형 공지, 발송 도구 기본 제공 안 됨(직접 연동 개발).
- 출처: https://kakaobusiness.gitbook.io/main/ad/infotalk , https://kakaobusiness.gitbook.io/main/ad/infotalk/audit

## 10. Google Calendar API
| | 내용 |
|---|---|
| 읽기 | `calendar.readonly`(전체), `calendar.events.readonly`, `calendar.freebusy`, `calendar.events.owned.readonly`, `calendar.calendarlist.readonly` |
| 쓰기 | `calendar.events`(모든 캘린더 이벤트 읽기/수정), `calendar.events.owned`, `calendar.app.created`(앱이 만든 보조 캘린더만) |
| 삭제 | `calendar`(공유 · 영구 삭제까지 전체 제어), `calendar.events.owned`(소유 캘린더 이벤트 삭제) |
| 받기 | `events.watch` 푸시: 본문 없이 `X-Goog-*` 헤더만(sync / exists), 변경 내용은 다시 조회해야 함. HTTPS 유효 인증서 필수, 채널 자동 갱신 없음(만료 전 새 id 로 재등록), 100% 신뢰 불가 -> 자체 동기화 병행 |
- 인증: OAuth 2.0. 공개 앱이 민감 데이터 범위를 쓰면 구글 검증 필요(어느 범위가 해당하는지 이 페이지엔 없음 — 확인 필요). 쿼터 수치 확인 필요.
- 최대 범위: 권장은 좁게 — `calendar.events` (+ 필요 시 `calendar.calendarlist.readonly`). 전체 제어 `calendar` 는 피함.
- 제공 안 되는 것: 푸시에 변경 상세 없음.
- 출처: https://developers.google.com/calendar/api/auth , https://developers.google.com/calendar/api/guides/push

## 11. freee API
| | 내용 |
|---|---|
| 읽기 / 쓰기 / 삭제 | 앱별로 freee 앱스토어 관리 화면에서 범위(스코프) 정의. 회계 범위의 구체 이름(read / write 등)은 확인 필요 |
| 받기 | 회계 Webhook(β): 신청(accounting:approval_request) · 경비정산(accounting:expense_application) · 지급의뢰(payment_request), 동작 created / updated. 거래(deals) · 거래처는 문서에 없음. HTTPS URL 만, `x-freee-token` 검증 토큰 비교, 알림 id 로 중복 판별, 30초 타임아웃, 에러 로그 미제공, 재시도 설명 없음, 방화벽엔 `egw.freee.co.jp` 허용 |
- 인증: OAuth 2.0 인가 코드 방식. 액세스 토큰 6시간, 리프레시 토큰 90일(1회용, 매번 새로 저장). 운영에선 oob 대신 자사 https 리다이렉트.
- 제한: Private 앱은 사업소 5개까지, Public 앱은 기본 20개 -> 앱스토어 공개 심사 통과 시 무제한(15개 도달 후 증설 신청도 가능). 승인 후 권한 추가는 재심사. 증빙(파일박스) 업로드는 사업소당 분당 300회. 공통 API 호출 제한 수치(회계)는 확인 필요, 공수관리 API 는 시간당 5,000회. 토큰 발급 엔드포인트에 클라이언트별 속도 제한 도입(수치 비공개).
- 최대 범위: 앱 등록 시 필요한 최소 범위만(무제한 앱은 최소 권한 원칙 명시). 이름 확인 필요.
- 출처: https://developer.freee.co.jp/reference/application-types , https://developer.freee.co.jp/reference/accounting/webhook , https://developer.freee.co.jp/reference/faq/token_lifetime

## 12. RemoteLOCK API
| | 내용 |
|---|---|
| 읽기 | 출입 인원(access_user 영구 / access_guest 기간제), 디바이스(락), 이벤트(`GET /events` 는 2025-12-31 제거 예정으로 deprecated) |
| 쓰기 | 출입 인원 생성 · 수정 · 비활성화, 디바이스 접근 부여/회수, 락 잠금/해제 |
| 삭제 | 출입 인원 삭제 지원 |
| 받기 | 웹훅: `POST /notification_subscribers` 로 수신자 만들고 `POST /notification_subscriptions` 로 이벤트(예 access_person_synced) <-> 대상(락 · 위치 · 계정 전체) 연결. 재시도 동작은 확인 필요 |
- 인증: OAuth 2.0 Authorization Code(사용자 대신) · Client Credentials(앱 자기 계정만). 엔드포인트 connect.remotelock.com (`/oauth/authorize`, `/oauth/token`, `/oauth/revoke`). 액세스 토큰 2시간, 리프레시 90일(교체), 인가 코드 10분. 문서에 이름 있는 OAuth 범위(scope) 없음.
- 제한: 계정당 분당 120회(429, 헤더 `X-RateLimit-*`), 웹훅 권장. OAuth 앱 생성 전에 RemoteLock 지원팀이 API 접근을 켜줘야 한다는 안내가 파트너 도움말에 있음(공식 지원 페이지 기준).
- 최대 범위: 범위 개념 없음 — 로그인한 사용자 권한 그대로.
- 제공 안 되는 것: 확인 필요
- 출처: https://developer.remotelock.com/api/docs , https://support.remotelock.com/s/article/Beds24-RemoteLock-Integration

---

## 13. 원격 MCP 서버로 회사 AI 에 Foldy 연결
| AI | 지원 | 인증 | 읽기/쓰기 | 플랜 |
|---|---|---|---|---|
| Claude (커스텀 커넥터, 원격 MCP) | 예 | OAuth(CIMD · DCR · 직접 만든 OAuth 클라이언트 선택) 또는 API 키. 콜백 `https://claude.ai/api/mcp/auth_callback`(직접 클라이언트 등록 시) | 읽기+쓰기 도구 모두(문서에서 제한 문구 확인 못 함 — 세부 확인 필요) | Free(커넥터 1개) · Pro · Max · Ultra · Team · Enterprise. Team 은 Owner 만 추가, Enterprise 는 Owner 또는 Libraries 관리 권한 역할. 추가 뒤 사용자별로 연결 |
| ChatGPT (개발자 모드 · MCP 앱) | 예(웹) | OAuth. 리프레시 토큰을 발급하도록 설정 안 하면 만료 뒤 재인증 필요 | Business · Enterprise/Edu: 읽기+쓰기(쓰기는 대화마다 수동 확인). Pro: 읽기/fetch 만. Deep research: 읽기만 | Business(관리자 · 소유자가 게시), Enterprise/Edu(RBAC 로 생성 권한 부여), Pro(읽기만). Plus 등 그 밖 플랜은 확인 필요 |
| Gemini CLI | 예 | OAuth 2.0(SSE · HTTP, 401 감지 후 자동 발견 · 동적 등록), 로컬 브라우저와 localhost 콜백 필요(헤드리스 불가), `/mcp auth` | 도구 단위(읽기/쓰기 구분은 서버가 결정) | 개발자 도구(플랜 개념 없음) |
| Gemini API / ADK | 확인 필요 (이번 조사에서 공식 페이지 확인 못 함) | - | - | - |
| Gemini 앱(일반 사용자) | 확인 필요 (원격 MCP 커넥터 지원 공식 문서 못 찾음) | - | - | - |

- 서버 쪽 필수(MCP 스펙 2025-06-18): HTTP 전송은 인증이 선택이지만 쓰면 OAuth 2.1 초안 기반. MCP 서버는 Protected Resource Metadata(RFC 9728)에 `authorization_servers` 를 넣고 401 에 `WWW-Authenticate` 로 위치를 알려야 함. 인증 서버는 Authorization Server Metadata(RFC 8414) 필수, 동적 클라이언트 등록(RFC 7591) 권장. 클라이언트는 PKCE 와 `resource` 파라미터(RFC 8707) 필수, 서버는 토큰의 audience 가 자기인지 검증(토큰 패스스루 금지). 토큰은 `Authorization: Bearer` 헤더만(쿼리스트링 금지), 모든 요청에 포함. 모든 인증 서버 엔드포인트 HTTPS, 리다이렉트 URI 는 localhost 또는 HTTPS 정확 일치. 공개 클라이언트는 리프레시 토큰 회전.
- 제품 영향 메모(사실만): Claude 연결은 Anthropic 클라우드에서 들어오므로 서버가 공개 접근 가능 + 443 포트여야 함. Team/Enterprise 에서 API 키 방식은 조직 전원이 같은 자격으로 접근하므로 OAuth 가 사용자별 권한 구분에 적합.
- 출처: https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp , https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt , https://geminicli.com/docs/tools/mcp-server/ , https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization

---

## 확인 필요 목록
- Beds24: channels 범위의 정확한 메서드 이름, 메시지(게스트 메시지) 읽기/쓰기에 필요한 범위, 예약 웹훅이 Alpha 인 점의 실제 안정성
- PriceLabs: 고객 API 웹훅 유무, 삭제 가능 리소스 전체, 제공 안 되는 항목
- Slack: 삭제 권한, 공개 채널 history 에 join 필요 여부, 앱 심사(Marketplace) 요건
- Telegram: 삭제 · 속도 제한 수치, 과거 대화 조회 불가의 공식 명시
- LINE WORKS: 삭제, 서비스/사용자 계정 구분, 일본어 사이트와 범위 표 동일 여부, 대화 기록 조회
- Teams: 보호 API 승인 신청 · 종량 과금(해당 페이지 404), 삭제
- LINE Messaging: 삭제, 속도 제한 수치
- WhatsApp: 삭제, 서드파티 SaaS 의 앱 심사/Tech Provider 요건, 과거 대화 조회
- 카카오 알림톡: 읽기 · 삭제 · 받기(딜러사별), 요금
- Google Calendar: 검증 대상 범위 구분, 쿼터
- freee: 회계 범위 이름, 회계 API 공통 호출 제한, 웹훅 재시도, 거래(deals) 웹훅
- RemoteLOCK: 웹훅 재시도, 전체 이벤트 목록, 전용 제한 사항
- MCP: Claude 커넥터의 읽기/쓰기 제한 세부, ChatGPT Plus 등 기타 플랜, Gemini API/ADK 원격 MCP, Gemini 앱 원격 MCP 커넥터
