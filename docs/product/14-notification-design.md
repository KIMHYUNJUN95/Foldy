# Notification Design

## 알림 엔진 (단계 N1, 2026-12-10 — 커밋 전 · 화면 없음)

기획 `docs/planning/24-notification-batch-plan.md` · 카탈로그 `24a`. 화면(설정 › 알림 · 따라가기 버튼 · 확인 단추)은 N4.

- **카탈로그** `src/lib/notifications/catalog.ts` — 사건 키 · 우선순위(1~3) · 받는 사람(권한 키) · 기본 채널 · 잠금 · ★ 급함 · 건물별 · 따라가기.
- **받는 사람** `recipients.ts`(순수 함수 `planRecipients` · `canFollow`) — 후보는 `notification_member_candidates`(활성 · 정지 아님 · 운영자 아님) 하나.
  **근무 중인 사람이 아무도 없을 때(2026-12-17, main 반영)**: 회사 근무 시간 창 안인데 출근도 예정도 0명이면, 「근무 중만 푸시」 사건과 단계 기본 「근무 중에만」은
  받는 사람 모두에게 푸시한다(출근을 안 찍는 회사에서 아무도 못 받던 것). 본인이 직접 고른 「근무 중에만」 · 끔 · 조용한 시간 · 잠깐 끄기 · 요약 · 회사 채널 설정 ·
  근무 외 규칙은 그대로. 한 명이라도 출근하면 예전과 같다.
  회사 끔 · 개인 끔(잠금이면 무시) · 요약 · 조용한 시간(개인만) · 스태프는 근무 중에만 푸시 · 근무 외 급한 알림은 회사 설정(기본 앱 안 + 요약) ·
  ★ 급함 순서 ① 근무 중 ∩ 권한 → ② 권한 전원 → ③ 어드민 단계. 시각은 회사 시간대(`org-time.ts`).
  **근무 외 직원 호출 받는 사람(2026-12-16, 커밋 전)**: 직원 호출(`checkin.staff_call`, 카탈로그 `offHoursOnCall`)만은 근무 외(출근자 0명 AND 근무 시간 창 밖)에
  회사 「근무 외 급한 알림」 설정과 상관없이 회사가 고른 사람에게만 푸시 — 비우면 `checkin.call` 권한 어드민 단계 전원, 권한 잃음 · 떠난 사람은 조용히 빠짐
  (아무도 안 남으면 어드민 단계). ② 부터(고른 사람 안) · 닿는 사람이 없으면 ③ 은 어드민 단계를 더함 · 조용한 시간 · 잠깐 끄기를 뚫음. 고르기 = 대시보드
  설정 › 알림 › 회사 설정의 직원 호출 줄 「근무 외 받는 사람」(공용 `MultiSelectMenu`, `automation.manage`, 다른 칸과 같은 저장 막대로 저장 —
  문구 `dictionary.notificationSettings.onCall`). 모바일 회사 설정 화면에는 이 칸이 없다. 받을 수 없게 된 옛 줄은 「저장하면 빠져요」 안내 뒤 저장으로 정리.
- **보내기** `enqueue.ts` — 앱 안 알림(사람마다 dedupe) + 푸시 대기열(구독 · 토큰이 있는 사람만). `dispatch.ts` + `/api/notifications/dispatch`(1분 크론, 할 일 있을 때만) —
  보내는 쪽 — 웹 푸시(N2) · Slack(2026-12-15, 아래 「Slack 보내기」), Expo(R3)는 아직 없어 영구 실패로 닫는다. ★ 넘기기는 조건부 UPDATE 로 한 번만.
- **설정 액션** `src/actions/notification-settings.ts`(껍데기 — 판정 · 쓰기는 세션을 받는 `src/lib/notifications/settings-core.ts`, 문서 23 §6-1) — 개인 설정 · 조용한 시간 · 따라가기(등록할 때 볼 권한 + 이 회사 대상) · 회사 설정(`automation.manage`) · 급한 알림 확인(받은 사람만).
  오류 문구 `dictionary.mobile.notifications.settingsErrors`(ko · ja · en).
- **지금 알림과 이어 쓰기**: `createNotification` 이 `payload.eventKey` 를 붙인다(기존 `payload.event` 유지). 버그 신고 생성 알림은 엔진으로 보낸다.
- **근태 리마인더**: 회사 시간대 · 회사 기준 시각(`attendance.missing_clock_out` 의 `reference_time`, 기본 18:30) · pg_cron 30분마다.
- **받는 사람 변화(제품 영향)**: 근태 · 재류카드 · 버그 신고 알림에서 활성 플랫폼 운영자 · 정지 멤버가 빠진다(24a §1).

### 웹 푸시 (단계 N2, 2026-12-11 — 커밋 전)

- **켜기**: 「이 기기에서 알림 받기 [켜기]」 한 줄(`src/components/notifications/push-subscribe-row.tsx`) — PC 종 팝오버 아래쪽 · 알림 화면 머리 아래. 브라우저 권한을 묻고 구독을 공용 액션(`src/actions/push-subscriptions.ts`)으로 저장. 켜져 있으면 「이 기기에서 알림을 받고 있어요 [끄기]」, 브라우저에서 막았으면 안내만. Capacitor 앱 · 서비스 워커 없음(개발 서버) · VAPID 공개 키 없음이면 줄이 안 보인다. 글은 `mobile.notifications.w.push*`(ko · ja · en). 큰 설정 화면은 N4.
- **같이 쓰는 기기**: 다른 사람(또는 다른 회사)이 쓰던 기기 구독이면 「꺼짐」으로 보이고, 켜면 새 구독으로 바뀐다. 로그아웃하면 그 기기 구독이 지워진다(로그아웃 없이 세션만 끝나면 다음 사람이 켜기 전까지 앞 사람 알림이 올 수 있음 — 07 「알려진 한계」). 한 사람이 회사 여러 곳이면 기기 구독은 마지막으로 켠 회사 것. 한 사람(회사 안) 구독은 최근 10개까지.
- **받는 글**: 서버가 받는 사람 언어로 만든다. 잠금 화면에 보이므로 본문은 급한 수리 · 셀프 체크인 · 퇴근 미등록만, 나머지는 제목 + 「눌러서 보기」(사람 이름 · 손님 정보 없음). 같은 ★ 사건은 새 알림이 앞 알림을 바꾼다. 누르면 그 화면으로(이미 열린 Foldy 창이 있으면 그 창이 앞으로). 이동 주소는 `/mobile/...` 라 PC 에서도 모바일 화면이 열린다(N4 에서 PC 주소 나누기 검토).
- **보내는 알림(N2)**: `maintenance.urgent`(★) · `attendance.missing_clock_out` · 그리고 엔진을 거치는 기존 알림(버그 신고 생성 등) 중 카탈로그가 푸시인 것. 원본이 아직 없는 1순위와 셀프 체크인 호출은 24 기록(2026-12-11 N2).

### Slack 보내기 (2026-12-15 — 커밋 전)

> **2026-12-21 0-I ① 로 바뀐 것(`202701220101` ~ `0103`, 운영 적용 전)** — 아래의 고정 경로 표(`SLACK_NOTIFICATION_ROUTES`) · `queueSlackNotification()` 은 없어졌다. 어떤 사건이 어디로 가는지는 회사 데이터(채널 `notification_channels` × 사건 `notification_channel_subscriptions`)이고, 알림 엔진 입구(`enqueueNotification`)가 사건을 건 채널마다 한 줄을 넣는다(`fanOutToChannels`).
> **대기열 고유 키 = (회사, 채널, 사건, 키)** — `(organization_id, channel_id, event_key, dedupe_key)`, 채널마다 한 번. 이미 보낸 줄은 다시 가지 않는다. 같은 키가 다시 왔을 때 되살리는 것은 **출처가 닫혀서 건너뛴 줄(`slack_source_closed`)뿐** — 닫혔다 다시 열린 넘김. 보내기에 실패한 줄(`failed`) · 받는 곳이 없어 건너뛴 줄(`slack_not_configured`)은 되살리지 않는다. 대기열 쓰기가 실패하면 한 번 더 하고, 그래도 안 되면 로그만 남긴다(넘김은 다시 채우기가 이어 준다). 끝내기(`notification_slack_finish`)가 실패하면 한 번 더 하고, 그래도 안 되면 줄 id 를 남긴다.
> 당일 취소(`reservation.same_day_cancel`)는 채널에만 「방금 취소(24시간)」 규칙이 걸린다 — 직원 앱 알림은 예전 그대로. `reservation.cancelled` 는 엔진 앞에서 걸러 직원 · 채널 모두 같은 규칙.
> 예약 취소(`reservation.cancelled`): 직원 앱은 3순위 선택형이다 — 기본으로는 아무에게도 가지 않고, 그 건물을 따라가기한 사람 · 개인 설정에서 켠 사람만 받는다(`reservation.new` 와 같은 꼴, 권한 `ops_calendar.write` · 건물 범위).
> 서버 env 웹훅은 어느 회사에도 채널 알림 길이 아니다. 자세히 `docs/engineering/04-data-model.md` 「알림 채널 = 받는 사람」 · `docs/product/36-automation-control.md` 「알림 채널로 옮김」.
> **채널 설정 서버 규칙(2026-12-21 추가, `202701220104`)** — 같은 Slack 채널은 회사 안에서 알림 채널 하나(올리기 · 「채널 바꾸기」 모두 `already_added`). 사건 켜기는 건물 범위 · 언어와 한 번에(`enableChannelEvent`), 채널의 건물 · 언어 저장도 한 번에(`saveChannelOptions`) — 중간 실패로 반쯤 저장되지 않는다. 채널 이름은 적은 이름 → `#채널이름` → 고정 키(`presetKey`) 번역 순서이고 자리 키는 화면에 내지 않는다. 「채널 추가」를 그만두거나 채널을 지우면 그때 만든 빈 자리도 지운다(알림 설정이 걸린 채널 · 자동화가 쓰는 자리는 남김). 자세히: 04 · 05 「알림 채널」.

- **무엇을**: 사건 하나를 **회사가 고른 Slack 채널 한 곳**에 한 번(사람마다 아님). 어떤 사건이 어느 자리로 가는지는 `src/lib/notifications/slack-sender.ts` 의 `SLACK_NOTIFICATION_ROUTES` 한 곳 —
  지금은 `guest_message.ai_handoff`(AI 가 넘긴 손님 메시지) → 자리 `ops_alert`(설정 › 연결 › Slack 「운영 알림」). 다른 사건은 이 표에 한 줄 더하면 같은 길로 간다.
- **받는 곳**: 회사가 직접 연결한 것만 — ① 봇(OAuth 연결 + 「운영 알림」 채널 고름 + 봇이 채널에 있음 + 봇 토큰 비밀) ② 회사 웹훅 비밀. 기본 회사 env 웹훅(`SLACK_OPS_ALERT_WEBHOOK_URL`)은 알림에 쓰지 않는다.
  고르는 순서 · 결과 기록은 `src/lib/slack/destination.ts` 그대로.
- **대기열 — 회사 단위(2026-12-15 리뷰 뒤 바꿈)**: 표 `notification_slack_queue`(마이그레이션 `202612310101_notif_slack_org_queue.sql`) — (회사, 사건, 출처) 고유 한 줄.
  사람 알림 줄(`notifications` · `notification_deliveries`)에 붙이지 않는다 → 알림 지움 · 계정 지움 · 보관 정리 · 받을 사람 0명 · 앱 안 알림 실패 · 급한 사건 늦은 단계와 상관없이 Slack 은 남는다.
  넘김이 새로 열리면(`src/lib/ai-handoffs/server.ts`) 앱 안 알림 결과와 상관없이 `queueSlackNotification()` — 길이 없는 사건 · 받는 곳이 없는 회사는 **줄을 만들지 않는다**(실패 · 다시 시도가 쌓이지 않음).
  줄에는 글 재료(id · 이유 코드만)와 앱 주소만 담는다. 읽기 · 쓰기 · 함수 실행은 service_role 만(RLS 켜짐 · 정책 없음).
- **처리**: 크론 라우트(`/api/notifications/dispatch`)가 푸시 다음 Slack 단계(`runSlackQueue`)를 같은 시간 예산(40초) 안에서 돈다 — 푸시는 Slack 몫 10초를 남긴다.
  두 단계는 따로 감싼다 — 한쪽이 던져도 다른 쪽은 돌고, 그 틱은 500.
  다시 채우기 → `notification_slack_claim`(5줄씩 · SKIP LOCKED · 10분 넘은 sending 다시 집기) → 보내기 → `notification_slack_finish`(sent · skipped · 다시 시도 · failed, 보낸 것만 사용량 `slack` 1).
  남은 시간이 호출 하나(10초)에 모자라면 더 집지 않고, 집었지만 못 보낸 줄은 `notification_slack_release` 로 queued 에 되돌린다(시도 수 1 되돌림 · 잠금 해제).
  `notification_dispatch_tick()` 은 기한 된 Slack 줄 · 다시 채울 넘김이 있어도 라우트를 부른다.
- **다시 채우기**: 넘김 열기 때 대기열 쓰기가 실패했으면, 크론이 1~15분 전에 열린 **아직 open** 인 넘김 중 Slack 줄이 없고 회사에 「운영 알림」 받는 곳이 있는 것을 다시 넣는다(판정은 SQL `notification_slack_handoff_refill` 한 곳 — 틱도 같은 함수, unique 라 멱등, 부분 색인 `ai_handoffs_open_created_idx`). 15분보다 오래된 넘김은 새로 올리지 않는다(연결 직후 옛 넘김이 쏟아지지 않게).
- **보낼 때 확인**: 넘김이 이미 맡김 · 닫힘이면 보내지 않고 `skipped`(`slack_source_closed`). 연결이 끊겼으면 `skipped`(`slack_not_configured`) — 다시 시도 없음.
- **실패**: `slackErrorEffect` 그대로 — 토큰 취소 · 권한 없음 → 연결 「다시 연결 필요」 + 영구 실패, 채널 없음 · 봇이 채널에 없음 · 보관됨 → 자리 상태 + 영구 실패,
  속도 제한 · 5xx · 시간 초과 · 연결 실패 → 다시 시도(2^시도 분 간격, 최대 5번), 웹훅 404 · 410 등 그 밖 → 영구 실패. 토큰 · 웹훅 주소는 로그 · 오류 칸에 넣지 않는다.
- **두 번 갈 수 있음(받아들임)**: 보내기가 시간 초과(10초)로 끝났는데 Slack 이 실제로는 받았으면 다시 시도에서 한 번 더 간다. 운영 채널 알림이라 빠지는 것보다 낫다고 본다.
- **글**: 회사 기본 언어(`organizations.default_locale`, ko · ja · en) — 제목(앱 안 알림과 같은 문구) + 이유 한 줄(`dictionary.notificationSlack.reason`) + 「Foldy 대시보드에서 열기」 링크(`/admin/handoffs?handoff=…`, `admin-href.ts`).
  공유 채널이라 손님 글 · 이름은 넣지 않는다. 모바일 주소는 넣지 않는다. 기준 주소는 `NEXT_PUBLIC_APP_URL` → `APP_BASE_URL` → Vercel 운영 주소(없으면 링크 없이).
- **알려진 한계**: 회사별 사건마다 Slack 켜고 끄기(`notification_org_settings.channels` 의 `slack`)는 아직 읽지 않는다 — 「운영 알림」 채널을 고르면 켜짐.
  다시 채우기는 넘김만(다른 사건이 Slack 길을 얻으면 같은 꼴로 더한다).
  크론이 15분 넘게 멈추면 그동안 쓰기가 실패한 넘김은 다시 채우지 못한다(넘김 자체 · 앱 안 알림은 그대로).
  큐 표의 끝난 줄(sent · skipped · failed) 정리는 아직 없다 — N10 보관 정리 때 함께 넣는다.
- **운영 반영 순서**: 마이그레이션 `202612310101` 을 **먼저** 적용한 뒤 앱을 배포한다(표 · 함수가 없으면 넣기 · 크론 Slack 단계가 실패한다).

### 「네이티브 급」 알림 B1 — 화면 (2026-12-15 — 운영 반영)

- 설정 › 알림: 맨 위 상태 카드(켬/끔 · 시험 보내기) · 잠깐 끄기(1시간 · 근무 끝까지 · 내일 아침) · 「자세히」(소리 · 진동 · 배지 / 미리 보기 / 내 기기 — 이름 · 끄기 · 급한 것만 · 지우기) ·
  회사 알림(바꿀 수 있는 사람 모두 — 서버 권한과 같음, 2026-12-15 재확정)은 맨 끝. 회사 표 「받는 때」 + 「울림」(추천보다 낮게만) · 회사 미리보기 + 잠금(어드민만).
- **3순위 「따라가는 일 소식」(2026-12-16, 커밋 전)**: 개인 사건 목록 맨 아래 묶음 — 내 단계가 볼 수 있고 보내는 곳이 연결된 3순위만(지금 청소 시작 · 끝(`cleaning.read_all`) ·
  새 공지(일반) · 게시판 새 글 · 새 예약(`ops_calendar.write`) · 체크인 완료(`checkin.view`, 셀프 체크인 켜진 회사) · 업무일지 Slack 실패(`automation.manage`, 업무일지 기능 켜진 회사) — 2026-12-16 묶음 3-b · 수리 끝(신고자 · `maintenance_status_change`) · 분실물 등록 · 반환(`lost_found.handle`) · 내 단계 바뀜(누구나, 본인만) — 2026-12-16 묶음 3-c · 직원 출근 · 퇴근(`attendance.manage`, 지금 어드민만) — 2026-12-16 묶음 3-d, 커밋 전). **당사자 사건(수리 끝의 신고자 · 단계 바뀐 본인)은 줄이 「따라갈 때만」이어도 받는다** — 「받지 않기」만 막는다. 이런 줄에는 이름 아래 안내 한 줄 「내 일이면 따라가지 않아도 받아요」(받는 사람 종류가 당사자인 3순위 줄 — 카탈로그로 정함). 수리 끝은 수리 건 · 그 건물 따라가기 둘 다로 받는다(2026-12-16). 줄마다 **「바로 / 따라갈 때만 / 받지 않기」** — 바로 = 사건 줄 `mode = 'on'`(따라가지 않는 일도 받음) · **따라갈 때만 = 줄 비움(처음 상태)** ·
  받지 않기 = `off`(따라가기 알림까지 막음, 1 · 2순위 「받지 않기」와 같은 뜻). 아침 요약 없음(엔진이 3순위에 쓰지 않음). 「바꿈 n」은 기본(따라갈 때만)과 비교.
  묶음 안내: 기본은 내가 따라가는 일만 오고 「모두 바로」로는 바뀌지 않음. 보내는 곳이 없는 3순위(지각 · 체크아웃 끝)는
  `eventSource = 'pending'` 으로 숨김(연결하면 그때 나타남). 회사 표는 그대로 1 · 2순위만(3순위는 따라가기 · 개인 켜기만이라 회사가 고를 칸이 없음).
  서버도 같은 목록으로 거름 — 개인 저장은 내 단계 · 켜진 기능 · 연결된 사건 목록(`personalEventEntries`) 밖이면 `invalid`.
- **앱 안에서만인 알림(`inAppOnly`, 일반 공지)**: 개인 줄 이름 아래 「앱 안에서만 보여요 · 푸시 없음」(서버도 개인 푸시 저장을 거절). 회사 표 「급해요」 막기는
  **앞으로 대비** — 지금 `inAppOnly` 사건은 3순위라 회사 표에 없고, 1 · 2순위에 생기면 「급해요」 단추를 누를 수 없고 안내 끝에 같은 글(서버도 거절).
- **선택 버튼 글자**: 알림 설정 안 사건 줄은 단어 중간에서 끊지 않음 — 넓으면 이름 옆 한 줄, 목록 폭 480px 이하는 이름 아래 버튼 줄을 꽉 채움(컨테이너 쿼리,
  `notification-settings.css` 안에서만 — 공용 `SegmentedControl` 은 그대로). 「따라가는 알림」 값은 말줄임 없이 줄바꿈.
  문구 `dictionary.notificationSettings.followRowsTitle` · `followRowsHint` · `modes.follow` · `modes.followShort` · `inAppOnlyNote` · 사건 이름 4개(ko · ja · en).
  모델 `settings-model.ts` `personalFollowDefault` · `personalDefaultMode` · `CompanyEventView.urgentAllowed`.
- PC 탭 제목 「(3) Foldy」 · 급한 것 「(!) (3) Foldy」 · 설치 앱 아이콘 숫자 · 열린 탭 소리. 자세한 기록 = `docs/planning/24b` §8 「B1 화면 구현 기록」.

### 「네이티브 급」 알림 B1 — 서버 (2026-12-15 — 운영 반영, 마이그레이션 202612300101 적용 끝)

설계 · 결정: `docs/planning/24b-notification-native-settings.md`(B-1~B-13, 구현 기록 §8).

- **울림 단계 4개**: 급함(`urgent`, ★) · 바로(`immediate`, 그 밖 1순위) · 보통(`normal`, 2순위) · 조용히(`quiet`, 3순위). ko 화면 이름은 **강하게 · 바로 · 살짝 · 조용히**(2026-12-15). 회사는 사건마다 **낮추기만**(설정 › 알림 회사 표).
  웹 푸시: 급함 = 누를 때까지 남김(Chrome · Edge 데스크톱) · 조용히 = 소리 · 진동 없음. 단계는 「어떻게 울릴지」만 — 누가 받을지는 그대로.
- **알림 버튼**(Chrome · Edge — iOS/macOS Safari 는 버튼 없이 보임): 급함 = 「확인」만(다음 사람 넘기기 멈춤 — 열기는 알림 누르기, B1 결정 ①), 보통 = 「읽음」, 손님 메시지 = 「열기」. 회사 미리보기가 잠겨 있으면 회사 값도 어드민만 바꾼다(결정 ⑦).
  「확인」 · 「읽음」은 창을 열지 않고 처리, 「확인」이 안 되면(이미 확인됨 · 로그아웃) 그 화면을 연다.
- **앱 아이콘 숫자**: 종 배지와 같은 안 읽은 수, 개인이 끌 수 있음(끄면 숫자 지움). 설치한 PWA(iOS 16.4+ 홈 화면 · 데스크톱 Chrome/Edge 앱)만. 다른 닫힌 기기는 다음 알림 · 앱 열 때 맞춰짐.
- **잠깐 끄기**: 1시간 · 근무 끝까지(회사 근무 시간 안에서만) · 내일 아침(아침 요약 시각), 회사 시간대 기준. 앱 안 알림은 계속 쌓이고 푸시만 멈춤. 잠긴 알림은 근무 시간 안이면 그래도 온다.
  끈 사람은 급한 알림 ②단계에서 「닿지 않는 사람」으로 세어져 ③(어드민)으로 넘어간다.
- **잠금 화면 미리보기**: 회사 기본 「안전한 것만」(지금과 같음) · 회사 잠금 가능(어드민) · 개인은 더 숨기기만(「제목만」). 「전부」여도 급여 · 재류카드 · 직원 서류 알림은 본문 숨김.
- **기기별**: 켜기/끄기 · 이름 · 「급한 것만」. **소리 · 진동**(급함/보통 × Foldy 알림음 · 기기 기본 · 없음)은 저장만 — 앱(RN B2)에서 적용. **PC 탭**(탭 제목 숫자 · 소리 급함만 기본)은 저장 칸만, 화면은 7번.
- 서버 함수 · 액션 이름 · 돌려주는 모양: 24b §8.

## 알림 화면 — 화이트 리디자인 (2026-10-15 구현)

시안: Notif-Phone · NotifSelect-Phone · NotifClear-Phone · Notif-Fold · Notif-Tablet · NotifPop-PC(`docs/design/05-white-redesign.md`).
코드: 모바일 `src/app/mobile/notifications/page.tsx` → `src/components/notifications/notification-list.tsx`, 줄 모양
`notification-row.tsx` · `notification-icons.tsx` · `notification-white.css`, PC `src/components/admin/notification-bell.tsx`.

### 줄 모양 — 무엇이 · 어느 것 · 언제 · 어디서

저장된 알림(`notifications`)에는 문장이 없고 `type` + `payload` 만 있다. 서버에서 `src/lib/notifications/brief.ts`
(`buildNotificationViews`)가 종류 · 사건마다 **짧은 제목**과 **대상 줄**을 만들어 넘긴다(클라이언트에는 사전을 싣지 않는다 —
글자는 `dictionary.mobile.notifications.w`, ko/ja/en, 함수 값 없음 · `{n}` 자리표시자).

| 종류 · 사건 | 짧은 제목(ko) | 대상 줄 | 아이콘 · 어디서 |
| --- | --- | --- | --- |
| `task_overdue` | 마감이 지났어요 | ‘작업 이름’ | 깃발 · 투두이스트 |
| `task_due_soon` | 마감이 오늘이에요(리마인더는 **마감 당일**에 간다 — 시안의 「내일」이 아님) | ‘작업 이름’ | 시계 |
| `task_shared` | 작업을 맡겼어요 | 「보낸 사람 님 · ‘작업’」(이름은 같은 조직 프로필에서 읽음, 못 읽으면 작업만) | 사람 |
| `task_completed` / `task_updated`(note · edited · reopened) | 작업이 끝났어요 / 업데이트가 올라왔어요 · 작업 내용이 바뀌었어요 · 작업이 다시 열렸어요 | ‘작업’ | 체크 · 말풍선 |
| `project_shared` | 프로젝트에 초대됐어요 | 「보낸 사람 님 · ‘프로젝트’」 | 폴더 · 투두이스트 |
| `order_processed`(processed · delivery_updated) | 주문이 처리됐어요 · 배송일이 바뀌었어요 | ‘주문’ · 건물 객실 | 상자 · 요청 |
| `suggestion_activity` | 새 의견이 왔어요 · 참조로 추가됐어요 · 의견이 보류됐어요 · 의견이 완료됐어요 · 의견 상태가 바뀌었어요 · 의견에 댓글이 달렸어요 | ‘의견’ | 전구 · 제안함 |
| `announcement_activity` | 중요 공지가 올라왔어요 | ‘공지’ | 확성기 · 공지 |
| `board_activity` | 내 글에 댓글이 달렸어요 · 나를 언급했어요 · 모두를 언급했어요 | 「쓴 사람 님 · ‘글’」 | 말풍선 · @ · 게시판 |
| `bug_report_activity` | 새 버그 신고가 왔어요 · 버그 신고 상태가 바뀌었어요 | ‘신고’ | 벌레 · 버그 신고 |
| `id_document_expiring`(2026-10-23) | 재류카드 기간이 N일 남았어요 · 재류카드 기간이 지났어요 / 관리자 「OOO님 재류카드 …」 | 본인 「새 카드를 등록해 주세요」 · 관리자 「갱신 신청 여부를 확인해 주세요」 | 시계(만료는 깃발) · 재류카드 · **근태 탭** — 규칙은 docs/product/41 「만료 표시 · 만료 알림」 |
| `checkin_staff_call` · `checkin_call_missed` · `checkin_staff_check`(2026-11-06) | 손님이 직원을 부르고 있어요 · 받지 못한 호출이 있어요 · 직원 확인이 필요한 체크인이 있어요 | 건물 이름(보는 사람 언어) | 종(직원 확인은 깃발) · 셀프 체크인 · 업무 탭. 저장된 href 는 `/admin/checkin` 이지만 **관리자 콘솔 + `checkin.view` 일 때만 이동**하고 모바일 · 권한 없는 사람은 줄을 눌러도 이동하지 않는다(`resolveCheckinNotificationLink`). 호출 알림은 그 호출이 아직 울리는 중이면 닫아 둔 받기 화면을 다시 띄운다. docs/product/46 §4 · §6 |
| `checkin_device_activity`(2026-12-15 묶음 2) | 체크인 태블릿 연결이 끊겼어요 | 「기기 이름 · 15분 넘게 신호가 없어요」 | 셀프 체크인 · `/admin/checkin/devices` |
| `reservation_activity`(2026-12-15 묶음 2) | 오늘 체크인하는 새 예약 · 오늘 체크인 예약이 취소됐어요 · 체크인 날짜가 바뀌었어요 | 건물 · 방(보는 사람 언어) · 날짜 바뀜은 「전 → 뒤」. 손님 이름 없음 | 예약 · `/mobile/calendar` |
| `cleaning_activity`(2026-12-15 묶음 2) | 청소가 배정됐어요 · 배정된 청소가 빠졌어요 · 나에게/다른 사람에게 옮겨졌어요 · 청소 근무가 취소됐어요 · 취소 요청이 거절됐어요 · 아직 끝나지 않은 청소가 있어요 | 「방 외 N곳」 · 「남은 방 N곳」 | 청소 |
| `attendance_activity` | 정정 요청이 왔어요 · 정정 요청이 승인됐어요 · 반려됐어요 · 확인이 필요한 근무가 있어요 · 아직 근무 중인가요? | 직원 이름 · 「내 근태 정정 요청」 · 「퇴근 기록을 남겨 주세요」 | 시계 · 근태 |
| 모르는 종류 · 깨진 payload | 예전 긴 제목(`getNotificationDisplay`) | 예전 본문 | 종 |

- 아이콘 칸 36px: 안 읽음 · 읽음 모두 회색 칸(2026-11-25부터 안 읽음도 회색 — 보라 칸 뺌). 안 읽음은 굵은 제목 + 보라 점(화면 읽기 「안 읽음」)으로만 구분, 읽음은 보통 굵기. PC 종 팝오버도 같음.
- 시각(도쿄): 오늘 「오전 8:02」 · 어제 「어제 18:20」 · 그 전 「10/13」. 오전/오후는 사전 틀로 만든다(Node ICU 와 브라우저가 달라서).
- 줄 전체가 버튼(늘어난 `nfw-hit`), 「N개 더」는 그 위에 따로 뜬 버튼(버튼 안에 버튼 없음). 누름 = 줄 내용 .98.

### 묶음 · 구간 · 탭

- **묶음**: 같은 날짜(회사 시간대) + 같은 종류(`type` + 사건)가 **이어지면** 한 줄 — 「‘가장 최근 것’ 외」 + 「N개 더 ⌄」, 누르면 그 자리에서
  펼쳐진다(작은 아이콘 줄, 다시 「접기」). 사이에 다른 종류가 끼면 끊는다(시간 순서 유지). 순수 함수 `src/lib/notifications/grouping.ts`
  (`groupNotificationViews`), 테스트 `src/lib/__tests__/notification-grouping.test.ts`.
  **「외」는 이름이 있을 때만(2026-12-17, main 반영)** — 같은 대화로 합친 줄과, 둘째 줄이 이름이 아닌 문장 · 고정 글인 알림(손님 메시지 · 연동 오류 · 본인
  근무 안내 · 아직 출근 전 · 업무일지 Slack 결과 등, `NotificationView.unnamed`)은 글을 그대로 두고 개수는 「N개 더」만 말한다(`groupObjectText`, 모바일 · PC 종 공용).
  끝이 이름 · 장소 · 날짜 · 시각이면 「외」를 붙인다. 내용에 따라 갈리는 것: 체크인 기기 신호 없음 · 청소 늦음은 건물이 있을 때만, 새 게시글은 제목이
  있을 때만, 출근은 사람 이름이 있을 때만. 모든 N3 사건의 판정표는 `notification-group-object.test.ts` — 사건을 새로 넣으면 여기서 골라야 컴파일된다.
- **손님 새 메시지는 대화별로 하루 한 줄(2026-12-17, main 반영)**: `guest_message.new` 는 사이에 다른 알림이 있어도 같은 날 · 같은 대화면 합친다
  (`mergeKey`, 자리는 가장 최근 것의 자리). 다른 대화끼리는 안 합친다. 답 없음(`stalled`) · AI 넘김(`ai_handoff`) 줄은 그대로 따로. 위로 합쳐진 줄은
  화면에서 사라지므로, 그 줄만 사이에 있던 같은 종류 두 줄은 이어진 것으로 본다. 줄을 누르면 같은 대화를 여는 것이라 그 묶음 모두 읽음. DB 줄은 그대로 —
  모바일 알림 화면 · PC 종이 함께 쓴다(대시보드 알림 화면은 원래 묶지 않는 표).
- 묶음 줄을 누르면 대표(가장 최근) 알림을 연다. 밀어서 읽음 · 지우기 · 선택은 **묶음 전부**(펼친 상태에선 각 줄 따로).
- **구간**: 오늘 · 이번 주(오늘 뺀 최근 6일 — 오늘 포함 7일) · 이전. 도쿄 날짜 기준, 빈 구간은 안 보인다.
- **종류 탭**: 전체 · 업무(작업 · 프로젝트 · 비품 주문 · 제안 · 버그) · 공지 · 게시판 · 근태. 탭 이름 옆 회색 숫자 = 그 탭의 안 읽은 수
  (고른 탭이면 보라 · 불러온 줄 기준).
- **더 보기(2026-12-17, main 반영)**: 첫 쪽 최근 50건, 목록 아래 「더 보기」로 50건씩 더 옛 것(`loadOlderNotifications` — 내 알림 · 세션 회사 · 회사가 끈 기능
  제외, 커서 = 마지막 줄의 `(created_at, id)`, 시각은 DB 글자 그대로). 남은 줄이 없거나 「따라가는」 탭이면 안 보인다. 탭이 비어 있어도 남은 줄이 있으면 보인다.
  불러오는 중 · 실패(같은 버튼으로 다시) 표시. 첫 쪽이 새로 고쳐지면 그 범위 안은 새 첫 쪽만 믿고
  (다른 곳에서 지운 줄은 빠짐), 새 첫 쪽의 커서보다 오래된 줄만 남긴다 — 남는 줄이 없으면 커서도 새 것. 중복은 없다.
  불러오는 사이에 새로 고쳐져도 목록이 이어져 있으면 붙인다(기준 줄이 지워졌어도). 새 첫 쪽이 예전 맨 윗줄까지 내려오지 못하면
  첫 쪽부터 다시(`src/lib/notifications/inbox-pages.ts`). 묶음 · 구간은 합친 목록으로 다시 계산한다.
- 머리: 「알림」 + 「안 읽은 알림 N개」(다 읽었으면 「모두 읽었어요」), 글자 버튼 「모두 읽음」(안 읽은 게 있을 때) · 「지우기」(선택 모드).
- 「모두 읽음」 → 점이 위에서부터 빠르게 차례로 사라지고(30ms 간격) 아이콘 칸이 회색으로, 그 뒤 서버 반영(실패하면 되돌림). 지우기 · 모두 읽음은 실패가 움직임보다
  먼저 와도 줄이 남는다(`runOptimisticChange` 가 굳히기 예약을 취소, 2026-12-17).
  「더 보기」를 기다리는 중에 눌렀으면 늦게 온 줄도 읽음으로 보이고, 실패하면 그 줄도 같이 안 읽음으로 돌아간다(`createReadAllRuns`).

### 알림 지우기

| 동작 | 규칙 |
| --- | --- |
| 진입 | 머리 오른쪽 글자 버튼 **「지우기」** → 선택 모드(종류 탭은 숨김) |
| 선택 모드 | 머리 「N개 선택 · 전체 선택 · 취소」 + 「지울 알림을 눌러 고르세요」, 줄마다 동그란 체크(체크 표시가 그려짐), 고른 줄은 옅은 보라 면(#f4f1fd, 왼쪽 막대 없음). 폰은 하단 탭 바를 내리고 그 자리에 「모두 지우기」(회색) · 「🗑 N개 지우기」(빨강) 막대, 폴드 · 태블릿은 목록 바닥에 붙은 같은 막대 |
| 골라서 지우기 | **확인 없이 바로 지운다.** N 은 지워질 알림 수(묶음 줄을 고르면 그 묶음 전부를 센다) |
| 모두 지우기 | 되돌릴 수 없으므로 확인을 거친다(CLAUDE.md §9). **공용 `BottomSheet`** — 휴지통 동그라미 · 「알림을 모두 지울까요?」(탭이 전체가 아니면 「‘업무’ 알림을 모두 지울까요?」) · 「알림 N개가 지워져요. 되돌릴 수 없어요. / 알림을 눌러 연 원래 글 · 업무는 그대로 남아요.」 · 빨간 「N개 모두 지우기」 · 「취소」 |
| 지우는 범위 | **내 알림 행만** 하드 삭제(`deleteNotifications` 서버 액션 → `recipient_user_id` · `organization_id` 를 다시 걸고, RLS 「Users can delete own notifications」(마이그레이션 `202606240004_notifications_delete_policy.sql`)가 본인 것만 허용). 원래 글 · 업무 · 주문은 그대로. 한 번에 1000건까지(서버가 200건씩, 더 많으면 화면이 나눠 보냄) |
| 종류 탭과의 관계 | 「모두 지우기」는 **지금 보고 있는 탭**의 알림만 지운다(지금 불러온 줄 안에서 — 「더 보기」로 부른 것 포함) |
| 움직임 | 지운 줄은 높이가 접히며(grid-template-rows) 흐려져 사라진다. 서버가 실패하면 줄이 돌아오고 「처리하지 못했어요」 |
| 되돌리기 | 없음(soft delete 아님 — 실행 취소 토스트를 넣으려면 §9 예외 승인이 필요) |

### 밀어서 읽음 · 지우기(폰 · 폴드)

- 줄을 **왼쪽으로** 밀면 줄 안쪽에 떠 있는 둥근 타일 둘이 미는 만큼 커지며 나타난다 — 「읽음」(옅은 보라 · 열린 봉투, **안 읽은 줄에만**)
  · 「지우기」(빨강 · 휴지통). 밀린 줄은 오른쪽 모서리가 둥글고 옅은 그림자가 생긴다. 놓으면 스프링으로 열린 자리 / 제자리에 선다.
- 「읽음」 = 그 줄(묶음 전부) 읽음 처리(`markNotificationsAsRead`, 내 것 · 안 읽은 것만), 「지우기」 = 위 지우기 규칙과 같음(확인 없음).
- **끝까지 밀기**: 줄 폭의 55%(또는 타일 + 72px) 넘게 밀면 「읽음」이 비키고 「지우기」가 커지며 가볍게 진동 — 그대로 놓으면 줄이 밖으로
  나가고 접히며 지워진다(진동). 그 전에 되돌리면 취소.
- 열린 줄은 하나만. 다른 줄을 밀거나 다른 곳을 누르면 닫힌다. 열린 줄 자체를 누르면 닫히기만 한다.
- 세로가 먼저 움직이면 스크롤. 닫힌 줄을 **오른쪽으로** 미는 건 화면 스와이프 뒤로가기 몫. 줄이 열렸거나 미는 중일 때만
  `data-swipe-back="off"`(`16-mobile-navigation.md` 「뒤로가기 — 화면 스와이프」). 미는 동안 셸의 당겨서 새로고침에 넘기지 않는다.
- 태블릿 가로 · 선택 모드에서는 밀기가 없다(선택 모드로 지운다). 키보드 · 화면 읽기 사용자도 선택 모드로 지운다.

### 넓은 화면

- 폴드(≥ 600): 같은 한 줄, 가운데 최대 540px.
- 태블릿 가로(≥ 1000): `SplitList` — 왼쪽 목록 400px(세로줄 없음) · 오른쪽 칸에 **그 알림이 가리키는 상세 화면**(투두 작업 · 공지 · 게시글 등,
  기존 `SPLIT_DETAIL_PATTERNS.notifications`). 연 줄은 옅은 보라. 상세가 아닌 주소(근태 등)는 그대로 넘어간다. 시안의 칸
  (「투두이스트에서 열기」 버튼이 있는 요약)은 따로 만들지 않고 실제 상세 화면을 칸에 연다.

### PC 종 팝오버

`05-admin-web-ia.md` 「Notification Center」 — 400px, 같은 줄 · 같은 묶음, 「알림 · 안 읽음 N · 모두 읽음」, 「알림 전체 보기」(대시보드 알림 화면 `/admin/notifications`, N2.5).

### 대시보드 알림 주소 (N2.5, 2026-12-11 — 커밋 전)

알림에 저장된 주소(`notifications.href`)는 그대로 두고(모바일이 쓴다), **대시보드가 읽을 때** 순수 함수
`resolveAdminNotificationHref(href, {type, payload})`(`src/lib/notifications/admin-href.ts`)로 대시보드 주소로 바꾼다.
`null` 이면 대시보드에 같은 화면이 없다는 뜻 — 종은 `/admin/notifications?id=<id>` 로 보내고, 알림 화면은 줄 안에서 펼친다.
줄 모양에 대시보드 주소를 얹는 건 `toAdminNotificationViews()`(`src/lib/notifications/admin-views.ts`). **대시보드 줄에는 `/mobile` 주소가 남지 않는다**(테스트 `src/lib/__tests__/admin-notification-href.test.ts`).

| 저장된 주소 | 대시보드 주소 | 「여는 곳」 |
| --- | --- | --- |
| `/admin/…` | 그대로 | 화면에 따라 |
| `/account/id-card` · `/account/…`(재류카드 주인 본인 만료 안내) | 없음 → 펼침 | 여기서 펼침 |
| `/mobile/attendance/correction/status?id=`(수정 요청한 본인에게 가는 승인 · 반려 결과) | 없음 → 펼침 | 여기서 펼침 |
| `/mobile/attendance` + 종류 `attendance_activity` · 수정 요청(`correction_created`, 관리자 받음) | `/admin/attendance/queue?filter=corr` | 근태 |
| `/mobile/attendance` + 종류 `attendance_activity` · 이상 근무(`abnormal_session`, 관리자 받음 — 본인용 `audience: "self"` 줄은 펼침) | `/admin/attendance/queue?filter=review(&sessionId=)` | 근태 |
| `/mobile/attendance` + 수정 결과(`correction_approved` · `correction_rejected`) · 퇴근 미등록 안내(`open_session_reminder`) · 종류 없음 | 없음 → 펼침 | 여기서 펼침 |
| `/mobile/tasks/projects/<id>` | `/admin/tasks` | 할 일 |
| `/mobile/tasks/<id>` | `/admin/tasks?task=<id>` | 할 일 |
| `/mobile/announcements/<id>` | 공지 패널 주소(`?id=<id>`) | 공지 |
| `/mobile/requests/maintenance/<id>` | `/admin/maintenance?report=<id>` | 수리 |
| `/mobile/requests/orders/<id>` | `/admin/orders?order=<id>` | 발주 |
| `/mobile/users/<id>`(관리자가 받는 직원 서류 만료 안내 포함) | `/admin/users?member=<id>` | 직원 |
| 그 밖(문의 · 버그 · 제안함 · 게시판 · 쿼리 붙은 모바일 주소 등) | 없음 → 줄 안에서 펼침 | 여기서 펼침 |

경로 끝 슬래시는 떼고 본다(`/mobile/attendance/` = `/mobile/attendance`). 직원 호출처럼 주소 없이 버튼으로만 다루는 줄은 빈 주소 그대로(종에서 호출 창을 다시 연다).

「모두 읽음」(대시보드 알림 화면)은 안 읽은 내 알림을 최근 순으로 **최대 1000건**(`MARK_ALL_UNDO_LIMIT`) 골라 읽음으로 바꾸고, 「실행 취소」는 바로 그 id 를 200건씩 나눠 되돌린다 — 토스트 숫자 = 읽음이 된 수 = 되돌리는 수. 넘는 나머지는 안 읽음으로 남는다.

### N4 알림 보이기 (2026-12-14 — 커밋 전, 4차 시안 · 캔버스 5bcs4uNaHscShDcXT9RNFX)

순수 규칙은 `src/lib/notifications/urgent.ts`(남은 시간 · 단계 · 맡기 상태 · 탭) · `admin-toasts.ts`(PC 토스트 쌓기) · `incident-state.ts`(서버에서 사건 상태 미리 읽기 — 받은 사람인지 다시 거름) · `follow-views.ts`. 글은 `mobile.notifications.w.n4`(ko · ja · en).

- **급한 알림 줄**: 두 줄 모양 그대로, 빨간 점 + 「긴급」(#c4364b). 둘째 줄에 지금 상태(열림 · 다음 사람에게 넘어감 · OO님이 맡음 · 해결됨).
- **긴급 시트**(`urgent-incident-sheet.tsx`, 폰 · 폴드 = 공용 `BottomSheet`, 태블릿 · 대시보드 = 가운데 카드): 무슨 일 → 큰 「내가 맡을게요」 → 작게 남은 시간(1초마다, 0 이면 5초 뒤 다시 읽음). 「자세히」 = 지금 · 다음 · 그다음 단계. 넘어간 뒤에도 맡을 수 있다. 맡기 = 공용 `acknowledgeNotificationIncident` — **서버 확인 뒤에만** 체크(0.35s) + success 햅틱, 그 전엔 「맡는 중」. 맡은 뒤 「Sato님이 맡음 · 15:42 / 다른 사람에게 가던 알림은 멈췄어요 / 여는 곳」. 맡는 사이 다른 사람이 먼저 맡으면 실패 대신 「OO님이 먼저 맡았어요」(맡기 상태 `lost`), 시스템이 닫았으면 조용히 처음 상태로. 맡은 사람 이름이 없으면(지운 직원 등) 「누군가 맡음」 — 「해결됨」으로 보이지 않는다. 시각은 **회사 시간대**(`organizations.timezone` → `getOrgLocale()`, 페이지가 시트에 넘김 · `formatIncidentClock(iso, timeZone)`, 시간대 값이 이상하면 시각만 뺌). 「N명에게 갔어요」는 1명이면 단수 문구(`escalatedOne` · `detailNowValueOne`). 남은 시간이 0 이 되면 5초 뒤 · 그 뒤 25초마다 최대 4번 다시 읽는다(끝없이 묻지 않음). 페이지가 새 상태를 내려 주면(다시 읽기) 열려 있는 시트 · 토스트도 그 상태로 맞춘다. 맡았거나 상태가 바뀐 뒤 시트를 닫으면 목록을 다시 읽어 줄 둘째 줄이 「내가 맡음」 등으로 바로 바뀐다.
- **목록**(모바일 · 대시보드): 탭 「전체 N · 긴급 N · 따라가는 것」(N = 안 읽음, 탭에만) · 「모두 읽음」은 조용한 글자 버튼 · 「이게 뭐예요?」 · 톱니 → 설정(모바일 `/mobile/settings/notifications`, 대시보드 `/admin/settings/notifications`). 대시보드는 오른쪽 칸 「기능별」(문서 05).
- **PC 토스트**(대시보드만): 문서 05 「PC 토스트」.
- **푸시 켜기 안내**: 폰 = 시트, PC = 종 아래 카드. 「나중에」를 누르면 다시 안 띄움(`localStorage` `foldy.push-intro.later.v1`). 브라우저에서 막혔으면 막힘 문구 + 「허용하는 방법 보기」. 대시보드는 대시보드 설정으로만 링크.
- **따라가기 버튼**(`follow-button.tsx`): 모바일 사람 상세 · 수리 요청 상세의 오른쪽 위(대시보드에는 아직 버튼 자리가 없다 — 「따라가는 것」 탭에서 그만만). 누르면 서버 확인 뒤 토스트(「OO이 바뀌면 알려 드려요」) + 「되돌리기」. 「따라가는 것」 탭 = 사람 · 건물 · 예약 · 수리 4종류, 줄마다 「그만」. 건물 · 예약은 상세 화면이 없어 버튼 자리가 아직 없다(설정 · 목록에서만). 「따라가는 것」 줄 링크: 사람 → 사람 상세, 수리 → 수리 상세, 건물 → 대시보드는 숙소 설정에서 그 건물(`/admin/settings/properties?b=<건물 키>`) · 모바일은 링크 없음.
- **움직임**: 누름 0.97 · 체크 0.35s · 「자세히」 화살표 90° 0.2s · 토스트 오른쪽 16px 0.18s — CSS 만, 움직임 줄이기면 투명도만.

### 움직임(전부 `prefers-reduced-motion` 이면 끔 · transform/opacity 위주)

「모두 읽음」 점 차례로 사라짐 · 묶음 펼침/접힘(높이 + 페이드, 화살표 돌기) · 줄 누름 .98 · 선택 체크 그리기 · 선택 막대 아래에서 올라옴 ·
밀기 스프링 · 지운 줄 접힘 · 팝오버 .96 → 1. 줄 목록에는 `LiveWash`(새 줄 내려옴)를 붙이지 않는다 — 밀기 손짓과 겹친다.

### HIG 다듬기 2차 (2026-10-19, 시안 A2Notif-Phone · Fold · Tablet — 지금 대지 A2NotifNow-* 와 나란히)

모바일 알림 화면(`.nfw`)만 — PC 종 팝오버(`.nfw-pop`)는 PC 글자 기준이라 그대로. 기능 · 배치는 그대로, 글자 · 크기만:
줄 제목 15 → 16 · 대상 13 → 15 · 시각 · 어디서 12 → 13 · 줄 위아래 14 → 12, 날짜 묶음 제목(오늘 · 이번 주 · 이전) 12 회색 → **17/600 검정 · 높이 44**,
「안 읽은 알림 N개」 · 「모두 읽음 · 지우기」 · 종류 탭 15, 「N개 더」 · 밀기 버튼 글자 13, 선택 체크 24, 선택 막대 · 모두 지우기 확인 버튼 50 · 「취소」 · 본문 15,
빈 화면 17 / 15. 구분선은 공용 규칙(0.5px · 글자 시작점 48부터) 그대로.

## Purpose

Notifications should make sure important operational events reach the right people at the right time.

The first version should avoid noisy notifications and focus on events that need action.

## Notification Channels

Initial channels:

- Push notification
- In-app notification center

Future channels:

- Email
- Slack

## Required Notification Events

## Order Requests

### Order Request Approved

Trigger:

- Office Admin approves an order request.

Recipient:

- Requester

Content:

- Request approved

### Order Request Rejected

Trigger:

- Office Admin rejects an order request.

Recipient:

- Requester

Content:

- Request rejected
- Rejection reason

### Order Request — Order Processed (주문 처리)

Trigger:

- Office Admin marks an order request as ordered (주문 처리 완료, status → `ordered`).
- Note: `delivery_date` is **required** at the time of this transition (captured in the action modal).

Recipient:

- Requester

Content:

- Order processing completed.
- Expected delivery date (from `delivery_date` field, stored as date-only `YYYY-MM-DD`).
- Date should be displayed in Asia/Tokyo operational timezone.

Implementation status (implemented 2026-06-03):

- `delivery_date` field is captured and stored at the time of order processing.
- `delivery_start_date` and `delivery_end_date` fields support delivery range mode.
- Notification dispatch to the requester is **implemented** via `createOrderProcessedNotification()` in `src/lib/notifications/create.ts`.
- The notification payload includes: `orderId`, `orderTitle`, `buildingName`, `roomLabel`, `status`, `deliveryDate`, `deliveryStartDate`, `deliveryEndDate`, `processedByUserId`.
- Self-notification is suppressed: if the processor and the requester are the same user, no notification is created.
- A dedupe key (`order_processed:{orderId}`) prevents duplicate notifications per order.
- The `schemaUnavailable` fallback is in place: if the `notifications` table does not yet exist, the action silently skips notification creation with a server-side warning log.
- i18n key for future notification message with date: `mobile.orderDetail.orderProcessedWithDeliveryDate` (ko/ja/en).

### Order Request — Delivery Date Updated (배송일 변경)

Trigger:

- An office role edits the delivery date of an already-`ordered` request (delivery calendar / order
  detail "배송일 수정"), implemented 2026-06-15.

Recipient: Requester (self-notification suppressed when editor = requester).

Implementation:

- `createOrderDeliveryUpdatedNotification()` (`src/lib/notifications/create.ts`) **reuses the
  `order_processed` notification type** (no enum migration) with a `kind: "delivery_updated"` payload
  flag. `getNotificationDisplay` branches on that flag to render the "배송예정일 변경" title/body
  (`mobile.notifications.orderDeliveryUpdatedTitle` / `orderDeliveryUpdatedBody`, ko/ja/en).
- Dedupe key `order_delivery_updated:{orderId}:{deliveryValue}` — each distinct new delivery value
  produces a fresh notification (re-saving the same date dedupes).

## Announcements

### New Announcement

Trigger:

- Announcement is published.

Recipient:

- Targeted users

### Important Announcement

Trigger:

- Announcement is marked important.
- The record is published (either created as `published` or later changed to `published`).

Recipient:

- Targeted users

Behavior:

- Stronger visual priority in notification center
- May also be shown as app-open popup if configured

Implementation status (implemented 2026-06-24):

- Important-announcement alerts are now **implemented** via
  `createImportantAnnouncementNotifications()` in `src/lib/notifications/create.ts`.
- Only `is_important = true` announcements notify, and only when they become `published`.
- Recipients are the announcement's targeted active members (`target_scope` / `target_roles`);
  the publishing actor is skipped.
- Dedupe key: `announcement_important:{announcementId}:{recipientUserId}`.
- Deep-link: `/mobile/announcements/{id}`.

## Maintenance

### Urgent Maintenance Request

Trigger:

- Maintenance request is created with urgent priority.

Recipient candidates:

- Field Manager
- Office Admin
- Owner if configured

## Lost and Found

### Disposal Scheduled

Trigger:

- Lost item automatically moves to disposal_scheduled.

Recipient candidates:

- Office Admin
- Field Manager

## Cleaning

### Cleaning Overdue

Trigger:

- A cleaning timer is still in progress after 16:00.

Reason:

- Cleaning normally starts around 10:00 and should be completed by 16:00 at the latest.

Recipient candidates:

- Staff member with active cleaning timer
- Field Manager
- Office Admin if configured

Frequency:

- Send once at/after 16:00.
- Do not repeat by default.

## Cleaning Time Rule

Default operational rule:

```txt
Cleaning starts around 10:00
Cleaning should be completed by 16:00
If cleaning is still in progress after 16:00 -> send overdue notification
```

## Todo / Shared Task

Implemented (2026-06-11). Todo / Shared Task has full in-app notification coverage for its first
slice. All are org-scoped, fan out only to a task's current participants (private personal tasks never
leak), and dedupe per recipient via the `notifications` `unique (recipient_user_id, dedupe_key)`
constraint. Each deep-links to `/mobile/tasks/{id}`.

| Event | `notification_type` | Trigger | Actor self-notify? |
|---|---|---|---|
| Shared with me | `task_shared` | `createTask` (with recipients), `shareTaskWithUsers` | No |
| Update-log activity (progress note) | `task_updated` (`event: note`) | `addTaskUpdate` | No |
| Shared task edited (core) | `task_updated` (`event: edited`) | `updateTaskCore` | No |
| Task completed | `task_completed` | `completeTask` (re-introduced 2026-06-13) | No |
| Due today (due soon) | `task_due_soon` | daily cron `/api/tasks/reminders` | n/a (system) |
| Overdue | `task_overdue` | daily cron `/api/tasks/reminders` | n/a (system) |

Notes:

- **Update-log activity reuses `task_updated`** but stays distinct via `payload.event = note` (its own
  title/body), rather than adding another enum value — the smallest coherent path.
- **`task_completed` is active (as-built 2026-06-13).** It is fired by `completeTask` to a task's other
  participants when a shared task is marked complete (the actor is excluded). It is no longer a
  deferred/unused enum value.
- **Due-soon / overdue are time-based system reminders** evaluated once daily (08:00 JST) by the
  CRON_SECRET-guarded `/api/tasks/reminders` endpoint. Due soon = active task due today (Tokyo);
  overdue = active task due before today (Tokyo). Exactly one reminder per task per recipient (ever),
  so there is no escalating-repeat spam. The reminder run first materializes recurring task
  instances for the active task window, then evaluates deadlines. Because there is no actor, the
  task's author is intentionally reminded about their own deadline.

> **2026-12-10:** 알림 일괄 구현 계획(엔진 · 웹 푸시 · Expo 푸시 · 따라가기 · 근무 중 먼저 · 확인 → 다음 사람 · 설정 · 아침 요약)은 `docs/planning/24-notification-batch-plan.md` 가 기준이다. 아래 상태표는 2026-06 기준 기록이며, 지금 나가는 앱 안 알림 16종 · 없는 것 목록은 24 §2 를 본다.

## Implementation Status Summary (as of 2026-06-24)

| Event | Status |
|---|---|
| Order processed (주문 처리) | Implemented -- in-app only |
| Order delivery date updated (배송일 변경) | Implemented (2026-06-15) -- in-app; reuses `order_processed` type with `kind: "delivery_updated"` |
| Task shared / update / completed / due-soon / overdue | Implemented -- in-app only |
| Important announcement published | Implemented (2026-06-24) -- in-app; `announcement_activity` with `payload.event = important_published` |
| Staff suggestion: created / referenced / status / comment | Implemented (2026-06-16) -- in-app; one `suggestion_activity` type discriminated by `payload.event` |
| Attendance: correction created / approved / rejected / abnormal session (admin) + 18:30 open-session reminder (worker) | Implemented (expanded 2026-06-24) -- in-app; one `attendance_activity` type discriminated by `payload.event` |
| Order approved | Planned -- not implemented |
| Order rejected | Planned -- not implemented |
| Urgent maintenance | Planned -- not implemented |
| Disposal scheduled (lost item) | Planned -- not implemented |
| Cleaning overdue | Planned -- not implemented |
| Web Push (push channel) | Post-MVP -- not implemented |

The in-app notification center (`/mobile/notifications`) and the `notifications` table are live. The
mobile bell now opens the real data-driven list (no longer the mock Suggestions frame). Active first
operational set: `announcement_activity`, `order_processed`, the Todo / Shared Task reminder/activity
types, `suggestion_activity`, and `attendance_activity`.

## Attendance — notifications (implemented 2026-06-18, expanded 2026-06-24)

One discriminated type `attendance_activity` (migration `202606180001`) via `payload.event`:

| Event | Trigger | Recipients |
|---|---|---|
| `correction_created` | a worker submits a correction/exception request | owner + `attendance_payroll_admin` (never the requester) |
| `correction_approved` | an attendance admin approves a correction request | the requester |
| `correction_rejected` | an attendance admin rejects a correction request | the requester |
| `abnormal_session` | a session crosses midnight (clock-out) or stays open from a prior Tokyo day (cron) | owner + `attendance_payroll_admin`; for the cron (prior-day open session) the worker also gets a self-worded row (`audience: "self"`, no name, `attendance_stale_self:<session>:<stage>`) and is dropped from the admin list. The cron alert fires **twice at most** per session (2026-12-17, main 반영): stage `first` when 1–3 calendar days lie between the shift's operating date and today's attendance operating date (`attendanceOperatingDate` — currently the Tokyo date for every company), `second` 4–6 days, none from day 7 (`staleSessionStage`; admin key `attendance_stale:<session>:<stage>`). Admin and self each keep a sent marker per session × stage in `notification_sent_marks`, written only when there was a recipient and every recipient's row exists — deleting the row from the inbox does not resend it, a failed insert is retried on the next tick; if the markers or the admin list cannot be read, only that company's stale alerts wait for the next tick |
| `open_session_reminder` | worker still has an open session after 18:30 Tokyo (cron, once/day) | the worker themselves |

`notifyAttendanceAdmins` / `createAttendanceOpenSessionReminder` (`src/lib/notifications/create.ts`);
admin ids via `getAttendancePayrollAdminUserIds`. Approval / rejection fan-out is written from
`src/app/admin/attendance/actions.ts` and deep-links to the worker correction-status page. The
interactive **18:30 prompt** (still working / already left — the latter routes to the correction flow,
never auto clock-out) is a once-per-Tokyo-day **home prompt** backed by
`attendance_open_session_reminders` (migration `202606180002`). Scheduled scan:
`GET /api/attendance/reminders` (CRON_SECRET, header only; **not registered as a cron** as of 2026-11-11). In-app only; **Web Push deferred**. Admin alerts
deep-link to `/mobile/attendance` (the privileged review UI is the deferred web dashboard).

## Staff Suggestions — notifications (implemented 2026-06-16)

One discriminated notification type `suggestion_activity` (migration `202606160003_suggestion_notifications.sql`) carries every Staff Suggestions event via `payload.event`, mirroring the `task_updated` pattern (no enum value per event). Payload: `{ suggestionId, suggestionTitle, actorUserId, event, status? }`; deep-links to `/mobile/suggestions/{id}`; fan-out via `notifySuggestionParticipants` (skips the actor, dedupes per recipient). Self-notifications suppressed; targets are always restricted to valid participants at creation time, so existence never leaks to non-participants.

| Event (`payload.event`) | Trigger | Recipients (actor skipped) |
|---|---|---|
| `created` | suggestion created, **or** the author changes the recipient on an edit (while `submitted`) | recipient (on edit: the **new** recipient only) |
| `referenced` | suggestion created with references, **or** the author adds new references on an edit | referenced users (on edit: only the **newly-added** ones) |
| `status` | recipient changes status (`payload.status` = new status; `on_hold` / `completed` get specific copy) | author + referenced users |
| `comment` | a participant adds a comment | the other participants (author + recipient + referenced) |

Display: `getNotificationDisplay` branches on `payload.event` for the title/body (`mobile.notifications.suggestion*`, ko/ja/en); kind label `suggestionKind`. The author edit flow (only while `submitted`) reuses the `created` / `referenced` events: it compares the recipient against the pre-edit value and the reference set against the previous set (returned by the atomic `update_staff_suggestion` function), so an unchanged recipient sends nothing and already-referenced users are not re-notified. Self-notifications are always suppressed.

## Guest messages · integrations — notifications (connection bundle 1, 2026-12-15, 운영 반영 — 9e223750, migration 202701020101)

Engine path (`enqueueNotification`, catalog `src/lib/notifications/catalog.ts`). Plan: `docs/planning/24` §9 E4–E6 · P3, catalog rows `24a`.

| Event | Fires when | Stored type | Dedupe / incident key | Closes |
| --- | --- | --- | --- | --- |
| `guest_message.new` | guest message stored and the conversation **enters** 「답장 대기」 (`src/lib/guest-messages/store.ts`) | `guest_message_activity` | `guest_message_new:<conversation>:<last message ms before this delivery | initial>` (one per waiting window, P3 — two simultaneous webhooks read the same old row and share the key); open handoff with an assignee → only that person (`restrictToUserIds`, falls back to all recipients when the assignee is not a candidate — E5) | — |
| `guest_message.stalled` ★ | dispatch route first stage (every minute) — DB `notification_guest_stalled_candidates`: awaiting (or a snooze that has ended — the inbox shows it as waiting; measured from the snooze end), no staff reply after the guest, older than company `trigger_minutes` (default 10), looked back `trigger_minutes` + 24h | `guest_message_activity` | incident `guest_message.stalled:<conversation>:<last staff reply ms | initial>[:s<snooze end ms>]` (one per reply window). Once per waiting episode (P3): the candidate skips a conversation that already has a stalled row (open · acked · closed) created after `guest_conversations.waiting_since` (episode start, set by a status trigger) — more guest messages, an ack without a reply, or the guest writing after an ended snooze rang (`:s` dropped) do not re-ring; done → guest writes again and a snooze ending for the first time start a new episode and ring. Escalation E1: ① → 5 min ② → 10 more min ③ (15 min) | a staff reply that was actually sent (outbox send success, not auto notices — queuing alone does not close, since a failed or disabled send leaves the conversation waiting) · status done / snoozed · a webhook or history-import reply that makes the conversation done whatever its previous state (awaiting or an ended snooze — external-channel replies included) · race: after opening, the route re-reads the conversation and closes at once if it was answered meanwhile; an open incident left from an older reply window is closed before the new one opens |
| `integration.disconnected` | a live connection flips to `needs_reconnect` — Beds24 token refresh (adapter `onNeedsReconnect`, also used by the cron refresh path) · Slack bot call with token_revoked / account_inactive / invalid_auth (`recordSlackOutcome`; generation = the flip's `updated_at`, so a reinstall followed by another disconnect notifies again even without a successful send). Admin-initiated install failures and the connection test (`testSlackBot`, which can also set needs_reconnect) are not notified (the admin sees the screen) | `integration_activity` | `integration_disconnected:<integration>:<generation>` | not an incident (non-urgent) — the generation key lets the next disconnect after a reconnect notify again |
| `integration.inventory_webhook_missing` | hourly daily-check, only companies with a live Beds24 reservations link; newest `beds24_property_rates_state.last_webhook_at` older than company `trigger_minutes` (default 720); never-received = no judgement; no new Beds24 calls | `integration_activity` | `inventory_webhook_missing:<org>:<company date>` (once a day — even with a short company threshold) | E6 「back in → close」: when the gap is normal again the daily check marks that company's unread notifications read (non-urgent → no incident row) |
| `integration.translation_quota` | translation budget blocks (reviews · guest translate · reply preview) | `integration_activity` | `translation_quota:<org>:<YYYY-MM>:<organization|platform>` — one alert per limit kind, each in its own month (2026-12-16): the company cap uses the company-timezone month (`orgMonthBounds` in `src/lib/notifications/org-month.ts`; unreadable or invalid timezone → platform month), the platform floor uses the platform month (Tokyo), so neither swallows the other when the two months differ for a few hours; a cheap check for that key's row (plus an in-memory memo) skips recipient reads on later requests | next month key |
| `guest_ai.auto_send_stopped` | the daily quality check moved auto-send topics to staff review (one per company day, first topic + count) | `guest_message_activity` | `auto_send_stopped:<org>:<company date>` + sent mark | next day key |
| `guest_ai.kb_gap` | unanswered guest questions on one topic and building reached the company threshold (default 3 in 7 days); several topics share one alert | `guest_message_activity` | `kb_gap:<org>:<topic>:<oldest open question time>` + `gap_notified_at` | after the topic is answered or its questions are excluded |
| `integration.review_sync_failed` | reviews health route finds a stale company (global ops Slack kept) | `integration_activity` | `review_sync_failed:<org>:<company date>` | next day key |
| `platform_access.requested` | `/ops` `requestOpsAccess` RPC success | (existing) | request id | — |

Company threshold: `notification_org_settings.trigger_minutes` (1–10080, only on `guest_message.stalled` · `integration.inventory_webhook_missing` rows; null = default). Companies without Beds24 or AI simply produce none of these.

**Company settings — 「알리기 시작」 (bundle 4a, 2026-12-16, 커밋 전 · 마이그레이션 없음)**: 설정 › 알림 › 회사 설정(모바일 · 대시보드 같은 `CompanySettings`)의
두 사건 줄에 고르기 칸 하나 — 손님 답 없음 5 · 10(추천) · 15 · 30 · 60분, 예약 받기 설정 빠짐 6 · 12(추천) · 24 · 48시간(저장은 늘 분). 사건이 회사에 보일 때만
(기능이 꺼진 회사는 줄 자체가 없음). 저장은 회사 표 저장 액션 하나(`saveNotificationCompanySettings` → `settings-core`, `automation.manage` · 세션 회사 줄만 ·
`forbidden` 은 redirect 없이) — 다른 사건 키 · 1~10080 밖 · 정수 아님은 `invalid`, 추천과 같은 값 · 「추천으로 되돌리기」는 null(제품 기본 따라감). 화면 칸 밖의
옛 값은 서버 범위 안이면 그대로 보이고 고르기 칸에 들어간다. 기본 · 상한 상수는 `settings-model.ts` `TRIGGER_MINUTE_EVENTS` 하나(보내는 쪽도 같은 값). 급한 알림
단계(손님 답 없음 5분 · 10분)는 사건이 열린 뒤부터 세므로 기준 분을 바꿔도 그대로다. 청소 늦음(`cleaning.overdue`) 기준 시각(기본 16:00)은 이미 같은 줄의
「보내는 시각」 칸으로 바꾼다. 문구 `dictionary.notificationSettings.trigger`(ko · ja · en).

**번역 예산 달(2026-12-16)**: 회사 한도(`organization_settings.translation_monthly_char_cap`)는 회사 시간대 달(`organizations.timezone`)로 센다. 플랫폼 공용 바닥은
DeepL 키 하나를 모든 회사가 같이 쓰므로 플랫폼 달 하나(도쿄, `PLATFORM_BUDGET_TIMEZONE`). 회사 시간대를 못 읽거나 Intl 이 모르는 이름이면 플랫폼 달(예전과 같은 값). 한도 알림도 같은 달로 센다 — 키에 한도 종류(`organization` · `platform`)가 들어가 종류마다 그 달 한 번.

## Field work — notifications (connection bundle 2, 2026-12-15, 커밋 전 · 운영 미적용)

Engine path, migration `202701030101_notif_bundle2.sql`. Plan `docs/planning/24` 기록 · catalog rows `24a` §3-1.

| Event | Fires when | Stored type | Dedupe / incident key | Closes / recipients |
| --- | --- | --- | --- | --- |
| `checkin.staff_call` ★ · `checkin.staff_check` ★ | E7 (candidate A): SQL `checkin.notify_staff` still writes the in-app rows; it then calls `notification_push_now` → pg_net POST `/api/notifications/push-now` (Vault cron token, sent after commit). The route **adopts** the existing rows (`notification_adopt_row` — adds eventKey/incidentKey/osLevel, no new row) and runs dispatch once | existing `checkin_staff_call` · `checkin_staff_check` | original keys `checkin_staff_call:<call>` · `checkin_staff_check:<stay>`; incident `checkin.staff_call:<call>` · `checkin.staff_check:<stay>` | staff_call: trigger closes when the call leaves `ringing`; route re-checks before/after enqueue. staff_check: no closing source (ack · final step). Recipients = the rows `notify_staff` already chose (`checkin.call` for calls, `checkin.view` for staff check — catalog matches); escalation steps ② · ③ stay inside those recipients (incident context keeps them). If pg_net / the route fails, the dispatch route's first stage re-picks un-adopted rows from the last 5 min (`notification_push_now_pending`). The closing trigger never blocks the call status change (warning only) |
| `checkin.device_offline` | dispatch route stage (every minute): registered device, last ping 15 min–24 h ago, not yet notified for this outage | `checkin_device_activity` | `checkin_device_offline:<device>:<last ping ms>` | device pings again (any unread offline row older than the last ping is closed per device — also covers a missed mark and a second outage) or is unregistered → unread rows read, flag cleared. `checkin.manage` ∪ `checkin.call` |
| `reservation.same_day_new` · `same_day_cancel` · `checkin_date_changed` | after `processBeds24WebhookBooking` stores a real change (webhook · manual create/edit/move) and after manual cancel; "today" = company timezone | `reservation_activity` | `reservation_same_day_new:<id>` · `reservation_same_day_cancel:<id>` · `reservation_checkin_date_changed:<id>:<from>:<to>` | `cleaning.assign` ∪ `ops_calendar.write`, building-scoped, actor excluded, inquiries skipped; an inquiry / request that becomes confirmed counts as a new booking (same key, rings once) |
| `cleaning.assignment_changed` | room assign · unassign · day cancel · cancel-request accept / reject · PC reassign · bulk assign (suggestions · month apply · add room with people — one per person, multi-day = date range) · booking cancel removing an assigned room (webhook · manual cancel) | `cleaning_activity` | `cleaning_assignment_changed:<kind>:<date>:<room|day>:<ms>`; room cancel ends with the reservation id instead of ms (intended: cancel → reactivate → cancel again of the same booking does not ring a second time) | the assigned person only (room cancel also building-scoped `cleaning.assign`), actor excluded, past dates skipped |
| `cleaning.overdue` | hourly daily-check from company reference time (default 16:00) — rooms still open per assignee | `cleaning_activity` | `cleaning_overdue:<date>:<user>` | next day key. assignee + `cleaning.assign` |

Not wired yet: hold · release hold (paired with 5-second undo) and rooms that disappear because a booking moved room / date. Attendance abnormal / missing clock-out next day reach `attendance.manage` and, since 2026-12-16, the worker themself (self wording).


## Bundle 4-b — check-out · late · new-booking filter · retention (2026-12-16, 커밋 `80596f48` · 운영 적용 2026-12-16, migration `202701100101_notif_bundle4b.sql`)

Plan `docs/planning/24` 기록 · catalog rows `24a` §3-3.

| Event / setting | Fires when / where | Stored type · key | Recipients |
| --- | --- | --- | --- |
| `checkout.completed` | staff press 「체크아웃 확인함」 in the admin check-in panel (checked-in stays only) **or** a Beds24 webhook moves an existing reservation to `checked_out` (no polling, self-checkin companies only) | `checkin_device_activity` (payload.eventKey) · `checkout_completed:<org>:<reservation group>` — first source wins | reservation + building followers and personal on, building scope, the confirmer excluded, no guest names |
| `attendance.late` | the morning-summary cron (every 15 min): a person with a cleaning assignment on the attendance operating date (`attendanceOperatingClock` — the same date clock-ins are stored under) has no clock-in by start + N min. Companies with no clock-in in the last 30 days (`ATTENDANCE_LATE_ACTIVE_LOOKBACK_DAYS`) are skipped — they don't use attendance. Start = application time → assigner's per-person start → work conditions → 09:00. N = company 「알리기 시작」 5/10/15/30/60 (default 10) | `attendance_activity` (payload.eventKey) · `attendance_late:<day>:<user>` | the person + `attendance.manage` holders who follow them or turn it on |
| New-booking filter | Settings › Notifications › per-event list, under 「새 예약」: channels (Airbnb · Booking.com · Direct · Other, multi) + minimum nights (2/3/5/7/14/30). Empty = everything | `notification_preferences.filters` (reservation.new row only) | engine drops non-matching people (`excludeUserIds`) — narrows only |
| Retention | Company settings › wide block: 30/90/180/365 days (default 90) | `notification_org_settings.retention_days` (`'*'` row) | `notification_retention_cleanup()` uses each company's value |

Gaps: no office / full-time schedule (cleaning assignments are the only "works today" record); the late check follows the attendance operating date (still Tokyo) — moving attendance to the company timezone is left in plan 24; mobile has no self-checkin screen, so the check-out button is admin-only.
- A start time near the end of the day (e.g. 23:55 + 10 min) never fires — the check only compares minutes within the same company day.
- If both check-out paths race (button and Beds24 webhook at the same moment), the Beds24 path may win the dedupe key and the person who pressed the button can receive the notification.
- Before migration `202701100101` is applied, saving 「알리기 시작」 for `attendance.late` fails (the old trigger_minutes check rejects the key). The check-in list / detail still load (missing `checked_out_*` columns fall back to the old columns and the check-out button is hidden).

Decisions (2026-12-16): late-check date = attendance operating date (assignment day, dedupe key and clock-in lookup all use it); check-out confirm permission — decision: view permission (`checkin.view`), different from document check (`checkin.documents`) — 2026-12-16; no late alerts for companies without recent clock-ins; stage notifications that re-scan daily (residence-card expiry stages, translation quota, unclosed shifts) keep a sent marker in `notification_sent_marks`, so retention cleanup cannot resend them — the "expired" stage stays sent until the card changes (a new card is a new document row, so a new id restarts the stages).

Gap: the residence-card stage marker is one per document × stage — an admin who gains `staff_documents.view` after the marker was written does not receive that stage (intended, 2026-12-16). The late check's "now (minutes)" also follows the attendance operating clock (Tokyo), so non-Tokyo companies are off by the time difference until attendance moves to the company timezone (plan 24).

Review fixes (same day): the morning-summary route gives the summary and the late check one shared deadline (45 s total); an assignment created at or after start + N min does not count as late; the Beds24 path skips when any stay of the reservation group is already confirmed.

## Open Questions

- Should overdue alert go to Office Admin immediately or only after extra delay?
- Should urgent maintenance notify all Field Managers or only selected managers?
- Should users be able to mute some notification types?
- Should announcements always send push notifications or only important ones?
