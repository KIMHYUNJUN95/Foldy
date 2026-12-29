# 56b · 웹훅 — 회사가 지정한 주소로 알림 사건 보내기 (0-I D 묶음)

> 상태: **결정 W1~W6 확정(2026-12-24, 모두 추천대로) · 시안 확정(2026-12-24, [캔버스](https://claude.ai/artifact/Y9ySg2EYPfm2PspsWAse7M)) · 운영 배포 끝(2026-12-24 — 마이그레이션 `202702060101` · 코드 `72713456`). 실제 Zapier 발송 확인 2026-12-25.** 부모 문서 56 §10 · §13, 진행표 22 「0-I」 ①.
> Zapier · Make · n8n 은 모두 「아무 웹훅이나 받는 주소」를 주므로, 표준 웹훅 하나로 셋 다 연결된다.

## 1. 무엇을 만드나

설정 › 외부 서비스 연동에서 회사가 https 주소를 넣으면, 고른 알림이 생길 때마다 그 주소로 JSON 을 보낸다.
알림 채널의 새 제공자 `webhook` 으로 더한다 — 받을 알림 고르기 · 건물 범위 · 조건은 Slack 채널과 같은 화면 · 같은 표를 쓴다.

첫 범위에 없는 것: 받는 쪽 웹훅(밖 → Foldy), 공개 API, Zapier 앱 목록에 Foldy 올리기, 내용 틀 바꾸기(C 묶음).

## 2. 결정 (2026-12-24 사용자 확정)

| # | 결정 | 확정 | 까닭 |
| --- | --- | --- | --- |
| W1 | Zapier 연결 방법 | 이번엔 Zapier 의 「Webhooks by Zapier」 주소를 붙여 넣는 방식. Zapier 공식 앱은 나중에 따로 | 공식 앱은 회사별 인증 · 구독 API 와 공개 심사가 필요. 단 붙여 넣기는 Zapier 유료 요금제에서만 됨(화면에 안내) |
| W2 | 손님 정보 | 기본은 넣지 않음. 웹훅마다 「예약 정보 포함」을 켜면 손님 이름 · 금액 · 인원 · 예약번호까지. 전화번호 · 메시지 본문은 켜도 안 보냄 | Slack 채널(56 §10-1)과 같은 규칙 |
| W3 | 다시 보내기 | 실패하면 간격을 늘려 가며 약 3일(1분 · 5분 · 30분 · 2시간 · 5시간 · 10시간 · 14시간 · 20시간 · 24시간) | 표준 규격 예시 · Stripe 와 비슷 |
| W4 | 계속 실패하는 주소 | 3일 동안 한 번도 성공하지 못하면 자동으로 끄고 관리 권한자에게 앱 알림. 상대가 「그만 보내라」(410)고 답하면 바로 끔 | 고장 난 주소를 끝없이 두드리지 않게 |
| W5 | 보낸 기록 | 30일 보관. 결과 · 응답 번호 · 시각과 「다시 보내기」. 상대의 응답 본문은 저장하지 않음 | Stripe 30일 · GitHub 3일. 응답 본문에는 남의 정보가 들 수 있음 |
| W6 | 한도 | 회사마다 웹훅 5개 · 하루 10,000건을 안전 한도로. 요금제별 숫자는 요금제 설계 때(56 §15-3) | 한 회사가 다른 회사 발송을 늦추지 않게 |

## 3. 보내는 내용

[Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md) 규격을 따른다.

- 헤더 `webhook-id` · `webhook-timestamp` · `webhook-signature`. 서명 = `{id}.{timestamp}.{본문}` 의 HMAC-SHA256(base64, `v1,`).
- 비밀값은 `whsec_…`, Vault 에만 둔다. 만든 직후 한 번만 보여 주고 뒤에는 끝 4자리. 바꾸면 24시간 동안 옛 값 · 새 값 둘 다로 서명한다.
- 같은 사건을 다시 보낼 때 `webhook-id` 는 그대로다 — 받는 쪽이 중복을 거를 수 있다.
- 본문 `{ type, timestamp, data }`. `type` 은 알림 사건 키(`reservation.cancelled` 등), 시각은 ISO 8601, 금액은 숫자 + 회사 통화 코드, 회사 시간대(`timezone`)를 함께 싣는다.
- `data` 는 사건마다 **허용 칸 목록**으로만 만든다. 대기열 payload 를 그대로 내보내지 않는다(직원 이름 · 오류 원문 · 안쪽 값이 새지 않게). 20KB 안.
- 한 번 공개한 칸은 이름을 바꾸거나 빼지 않고 더하기만 한다. 사건별 칸 표는 아래 §3-1.

Zapier 의 받기 주소는 서명을 확인하지 않고 늘 200 을 준다. 서명은 직접 개발하는 고객용이고, 화면의 「보냄」은 「상대가 받았다」까지만 뜻한다.

### 3-1. 사건별 칸

모든 사건에 `timezone` · `currency`(회사 값)가 붙는다. 아래에 없는 칸은 알림에 있어도 나가지 않고, 표에 없는 사건은 이 두 칸만 나간다. 코드 기준은 `src/lib/notification-channels/webhook-payload.ts`.

| 사건(`type`) | `data` 칸 |
| --- | --- |
| `reservation.new` · `cancelled` · `same_day_new` · `same_day_cancel` | buildingName, roomLabel, checkInDate |
| `reservation.checkin_date_changed` | buildingName, roomLabel, fromDate, toDate |
| `checkin.completed` / `checkout.completed` | buildingName, roomLabel, roomCount, checkInDate / checkOutDate |
| `checkin.device_offline` | buildingName, lastSeenAt |
| `cleaning.assignment_changed` | buildingName, roomLabel, kind, workDate, lastWorkDate, roomCount |
| `cleaning.overdue` | buildingName, roomLabel, date, roomCount |
| `cleaning.started` · `completed` | buildingName, roomLabel, cleaningDate |
| `maintenance.urgent` · `resolved` | buildingName, roomLabel, isBuildingOnly |
| `lost_item.registered` · `returned` | buildingName, roomLabel |
| `lost_item.dispose_soon` / `disposed` | buildingName, roomLabel + dueDate, daysLeft / auto |
| `order.requested` | buildingName, itemCount, urgent |
| `leave.requested` | leaveType, startDate, endDate, daysCount |
| `attendance.late` | date, startTime |
| `attendance.clock_in` · `clock_out` | date, time |
| `guest_message.stalled` / `ai_handoff` | minutes / reasonCode |
| `board.reported` | targetType |
| `integration.disconnected` | provider |
| `integration.inventory_webhook_missing` | date, hours |
| `integration.translation_quota` | month, limit |
| `guest_ai.auto_send_stopped` | date, topicKey, reason(low_match · high_reask), count |
| `guest_ai.kb_gap` | topicKey, count, days, topics |
| `integration.review_sync_failed` | date, ageDays |
| `integration.price_key_error` | partial, failed, total |
| `system.automation_failed` · `health_alert` | kind |
| `daily_report.slack_result` | reportDate, reason |
| `webhook.test` | message, buildingName, roomLabel, checkInDate (보기 값) |

「예약 정보 포함」을 켜면 `reservation.*` 에 `data.booking` 이 붙는다: reservationNumber, guestName, amount, adults, children, checkInDate, checkOutDate, channel. `webhook.test` 에는 보기 값으로 붙는다. 꺼져 있던 때 쌓인 줄에는 나중에 켜도 붙지 않는다.

## 4. 서버

- 매분 틱이 할 일이 있을 때만 `/api/cron/webhooks` 를 부른다. 동시에 전체 10건 · 웹훅당 2건, 한 건은 10초에서 끊는다. 느린 웹훅에 줄이 밀려도 다른 회사 줄은 계속 나가야 한다.
- **대기열은 Slack 과 따로 둔다**(`notification_webhook_deliveries` 예정). 지금 `runSlackQueue` 는 한 줄씩 차례로 보내고 5번에서 포기한다 — 느린 고객 서버 하나가 모든 회사의 Slack 알림을 막게 된다. 집기는 회사 · 웹훅마다 돌아가며, 동시에 여러 건, 자기 시간 예산 안에서.
- 넣는 곳은 `fanOutToChannels` 그대로 — 채널의 제공자가 `webhook` 이면 새 대기열에 넣는다. 구독 · 건물 · 조건 · 기능 꺼짐 판정은 한 벌.
- Slack 과 다르게 해야 하는 것: 하루 한 번으로 접는 사건(`CHANNEL_DAILY_FOLD_EVENTS`)도 건마다 보낸다. 「이미 닫힌 일이면 건너뛰기」도 하지 않는다(일어난 사실을 보내는 것).
- 성공은 2xx 만. 3xx 는 따라가지 않고 실패. 4xx 도 다시 시도한다(Make 는 큐가 차면 400). 410 은 바로 끔. 429 · `retry-after` 는 다음 시각에 반영. 시간 제한 10초.
- 순서는 보장하지 않는다(다시 보내기 때문). 받는 쪽은 `timestamp` 로 가린다 — 안내 글에 적는다.
- 웹훅을 다시 켜면 꺼져 있던 동안의 사건은 자동으로 보내지 않는다. 기록에서 골라 다시 보낸다.
- 테스트 발송은 다시 시도하지 않고, 실패해도 자동 중지에 세지 않는다. 같은 줄의 재발송이 아직 나가는 중이면 또 누를 수 없다.
- 멈춘 웹훅으로는 대기 중이던 줄도 나가지 않는다. 자동 중지 알림은 저장에 성공할 때까지 다시 시도한다.
- 「예약 정보 포함」은 **보내는 순간의 설정**을 따른다 — 끈 뒤의 재시도 · 재발송에는 손님 이름 · 금액 · 인원 · 예약번호를 뺀다.
- 하루 한도(회사 시간대의 하루)를 넘은 사건은 줄을 남기지 않고 개수만 센다. 기록 맨 위에 「오늘 N건은 하루 한도를 넘어 발송하지 않음」을 보인다. 이 사건들은 재발송할 수 없다. 사용량 표(`notification_usage_daily`)는 UTC 하루라 두 숫자가 다를 수 있다.
- 멈춘 웹훅의 「발송하지 않음」 기록은 하루 한도를 쓰지 않는다.
- 서비스 점검 모드 중에도 발송은 계속한다(다른 크론과 같다 — 점검은 사람 접속만 막는다).

## 5. 보안

- 주소는 https · 443 포트만. 저장할 때와 **보낼 때마다** 내부망 주소를 막고 검사한 IP 로만 연결한다. 규칙은 `src/lib/ai/safe-fetch.ts` 의 것을 공용으로 빼서 쓴다(두 벌 금지).
- 주소 자체가 비밀이다(Zapier 주소를 아는 사람은 누구나 보낼 수 있음) → Vault 에 두고 화면에는 도메인 + 끝 4자리. 로그 · 활동 기록 · 오류에 주소 · 본문을 남기지 않는다.
- 만들기 · 고치기 · 시험 · 다시 보내기는 `integrations.manage`, 보기는 `integrations.read`. 서버와 RLS 에서 회사 확인. 새 표는 anon · authenticated 쓰기 없음.
- 새 주소는 시험 사건에 2xx 를 받은 **뒤에만** 저장한다. 실패한 시도는 아무것도 남기지 않는다. 시험 사건은 보기 값이고 `type` 은 `webhook.test`.
- 추가를 마치기 전에 나가면 지운다. 탭이 닫혀 남은 초안은 목록에 숨기고 30분 뒤 지운다(5개 한도를 먹지 않게).
- 내부망 주소와 이름을 찾을 수 없는 주소는 화면에 같은 오류 하나로 보인다(내부망을 더듬는 데 쓰이지 않게).
- URL 변경도 새 주소 시험이 성공해야 바뀐다. 실패하면 지금 주소로 계속 보낸다. 바뀌면 「3일 실패」는 처음부터 다시 센다.
- 서명 키를 바꾼 지 24시간 안에 또 바꾸면 처음 키가 바로 끊긴다 — 화면에서 알리고 확인받는다.
- 시험은 회사마다 1분에 5번(서버 여러 대에서도 맞게 DB 로 센다. 남의 서버를 두드리는 데 쓰이지 않게).
- 회사 해지 · 웹훅 삭제 때 비밀값 · 대기 중인 발송 · 기록을 지운다(56 §15-1). 활동 로그에 만들기 · 고치기 · 끄기 · 삭제를 남긴다.

## 6. 화면 (시안 확정 2026-12-24)

PC `/admin/settings/integrations` 와 모바일 설정 둘 다, ko · ja · en.

1. 목록 「알림 보내기」 묶음에 웹훅 줄 · 「채널 추가」에서 Slack / 웹훅 고르기
2. 웹훅 추가: 이름 · 주소 → 시험 → 비밀값 한 번 보기 · 복사
3. 웹훅 상세: 받을 알림(지금 화면 그대로) · 예약 정보 포함 · 보내는 내용 미리보기 · 비밀값 바꾸기 · 삭제
4. 보낸 기록: 결과 · 다시 보내기 · 빈 상태
5. 자동으로 꺼짐 안내와 다시 켜기 · 한도에 닿음 · 권한 없음

시안에서 정한 흐름(2026-12-24):

- 추가는 Slack 과 같은 3단계: 서비스 선택 → URL 확인 → 받을 알림 선택. 테스트 발송이 성공해야 넘어가고, 중간에 나가면 저장하지 않는다.
- 비밀값의 화면 이름은 **서명 키**. 연결을 확인한 화면에서 한 번 보여 준다. Zapier 고객에겐 필요 없으므로 따로 막는 단계를 두지 않는다.
- 연결 실패는 URL 칸 바로 아래에 까닭과 할 일을 적는다. 상세의 URL 은 도메인 + 끝 4자리.
- 웹훅에는 발송 언어가 없다(데이터만 보냄). 미리보기는 실제로 보낼 JSON 이다.
- 발송 기록: 전체 / 실패, 날짜별. 줄마다 시각 · 응답 · 결과, 실패 줄에 재발송. 「발송 실패」는 재시도 9번까지 끝난 것, 그 전은 「재시도 대기」와 다음 시각.
  - 자리: PC 는 상세의 「테스트 발송 · 변경」 바로 아래(「받을 알림」 위)에서 패널 안 화면으로 연다. 모바일은 「받을 알림」 카드 바로 아래 카드에서 다음 화면 `/mobile/settings/integrations/channels/[id]/log` 로 간다(뒤로 단추 없음, 태블릿은 오른쪽 칸).
  - 「실패 N」의 수는 「전체」를 보는 중에도 적는다. 다음 시도가 오늘이면 시각만, 다른 날이면 날짜까지. 하루 한도를 넘겨 보내지 않은 수는 목록 위 한 줄로 적는다.
  - 「더 보기」가 실패해도 받은 줄은 그대로 두고 아래에 「다시 시도」를 둔다.
- URL 변경: PC 는 패널 안 화면, 모바일은 바텀 시트.
- 웹훅을 못 읽었으면 빈 상태 대신 「불러오지 못함」 한 줄을 그리고, 「채널 추가」의 웹훅은 막고 까닭을 적는다.
- 서명 키를 24시간 안에 다시 재발급하면 처음 키가 바로 끊긴다고 확인을 받는다.
- 자동 중지: 「테스트 후 재개」와 「URL 변경」. 한도 5개에 닿으면 서비스 선택에서 웹훅을 고를 수 없고 까닭을 보인다. 추가하는 사이에 한도가 차면 마지막 「완료」에서 막고 까닭을 적으며, 만들던 것은 그대로 둔다. 보기 권한만 있으면 단추가 없다.
- 목록 「알림 채널」 제목 옆 Slack 표시는 뺀다(서비스가 둘이라). 태블릿에서 고른 줄은 옅은 배경만.
- **서비스 로고(2026-12-24 사용자 결정)**: 저장된 URL 의 호스트로 서버가 서비스를 가려 `zapier` · `make` · 없음만 화면에 넘긴다(URL 은 넘기지 않음). 고객이 고르지 않는다.
  - Zapier = 호스트가 정확히 `hooks.zapier.com`. **이름 옆 전체 로고**(목록 14px · 상세 20px 높이, 이름이 길면 상세에서는 아랫줄), 왼쪽 칸은 일반 웹훅 아이콘. [Zapier 로고 규정](https://brand.zapier.com/logo)이 아이콘을 파비콘 · 앱 스토어용으로 한정하고 그 밖에는 전체 로고를 쓰라고 하기 때문. 색 · 비율 바꾸지 않기, 둘레는 「z」 하나만큼 비우기.
  - Make = 왼쪽 흰 칸에 [공식 앱 아이콘](https://www.make.com/en/press). [로고 규정](https://www.make.com/brand-guidelines.pdf)은 남의 화면에서 흰 바탕 칸을 권하고, 전체 로고는 너비 96px 이상이어야 해서 목록에는 쓰지 않는다. 호스트가 `hook.make.com` 또는 `hook.<한 단어>.make.com` 일 때만 Make 로 본다(공식 문서 예시 `hook.we.make.com`). 실제 주소로는 아직 확인하지 못했다.
  - 그 밖의 주소(n8n · 자체 서버)와 서비스 선택의 「웹훅」 줄은 일반 아이콘.
  - 두 규정 모두 「연동 화면에 써도 된다」는 문장은 없다. 공식 파일을 그대로, 연결 대상을 가리키는 데만 쓰고 제휴처럼 보이는 문구는 붙이지 않는다.

## 7. 제품 영향

- 어느 회사든 주소만 넣으면 된다. 회사 값 · 시간대 · 통화 · 서비스 이름을 코드에 박지 않는다.
- 빈 회사: 웹훅 0개면 지금과 똑같다. Slack 을 연결하지 않은 회사도 웹훅만 쓸 수 있어야 한다.
- 회사별 사용량은 `slack` 과 나눠 `webhook` 으로 센다.

## 8. 구현 순서

0. 웹훅 발송은 **따로 도는 크론 길**(자기 경로 · 자기 시간 예산)로 둔다 — 지금 dispatch 는 60초 안에 푸시 · Slack 까지 하므로 10초씩 기다리는 주소가 끼면 안 된다. 할 일이 있을 때만 깨운다.
1. DB: 제공자 `webhook` 허용 · 발송 표 · 집기/끝내기 함수 · 권한 → 로컬 실제 역할 시험
2. 서버: 공용 안전 연결 · 서명 · 사건별 칸 · 대기열 처리 · 자동 끄기 · 30일 정리
3. 화면 PC · 모바일 (확정 시안대로)
4. 검사: 코드 리뷰 · RLS · 마이그레이션 영향 · i18n · 내부망 주소 막기 · 느린 서버가 Slack 을 늦추지 않는지 · 두 회사 섞이지 않음

운영 마이그레이션 → 코드 순서와 켜는 때는 구현 때 07 에 적는다. 각 단계의 커밋 · 푸시 · 운영 적용은 따로 허락.

## 9. 확인 못 한 것

- ~~실제 Zapier 주소로 보내기~~ — 2026-12-25 확인: 운영에서 「새 고객 메시지」(`guest_message.new`) 3건이 사람이 누르지 않고 Zapier 받기 주소로 나갔다. Zapier 안에서 그다음 앱까지 이어지는 자동화는 시험하지 않았다.
- 조사(2026-12-24, 공식 문서): [Zapier 웹훅](https://help.zapier.com/hc/en-us/articles/8496288690317-Trigger-Zap-workflows-from-webhooks) · [Zapier 한도](https://help.zapier.com/hc/en-us/articles/29972220283789-Webhooks-by-Zapier-rate-limits) · [Zapier 앱 공개 요건](https://docs.zapier.com/platform/publish/integration-publishing-requirements) · [Make](https://help.make.com/webhooks) · [n8n](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/) · [Stripe](https://docs.stripe.com/webhooks) · [GitHub](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/viewing-webhook-deliveries). Zapier 앱 공개에 필요한 최소 사용자 수는 확인 못 함.
