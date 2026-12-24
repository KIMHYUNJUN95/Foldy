# Beds24 Integration

## Current Context

The company uses Beds24 as its channel manager.

An internal company system already uses the Beds24 API. Foldy should connect to the same operational data source or integrate directly with Beds24, depending on the final architecture.

The current internal system is a separate web app with automation integrations across Google Sheets, Notion, Slack, and other APIs. It uses Firebase, React Native, and Node.js.

Foldy can integrate with Beds24 directly or through an independent sync service. It does not need to depend on the existing internal system because the product focus is different.

## Official API Direction

Beds24 currently provides API documentation and API V2 documentation.

Important initial research notes:

- Beds24 API V2 is the preferred direction for new integrations.
- Beds24 API usage should be minimized and rate-limited.
- The integration should avoid unnecessary repeated calls.
- Foldy should cache synced data locally instead of calling Beds24 every time the app opens a calendar view.

Official references:

- https://wiki.beds24.com/index.php/Category%3AAPI
- https://beds24.com/api/v2/
- https://www.beds24.de/api/

## Integration Goals

### First Goal: Read Data

Foldy should first read data from Beds24.

Needed data:

- Properties
- Rooms
- Bookings
- Guest stay dates
- Check-in dates
- Check-out dates
- Guest name
- Number of guests
- Guest phone number
- Reservation source/channel
- Occupancy
- Availability
- Reservation status

Reservation memo/notes are not required for the MVP reservation calendar.

### External Reviews: Read-only Collection (spec verified 2026-08-04)

Beds24가 제공하는 Airbnb 및 Booking.com 리뷰는 예약 동기화와 분리된 **저빈도 수집 작업**으로 다룬다.
Foldy UI는 Beds24를 실시간 조회하지 않고, 수집한 `external_reviews` 로컬 사본만 읽는다.

엔드포인트 계약은 Beds24 OpenAPI 스펙(`https://beds24.com/api/v2/apiV2.yaml`)에서 실측했다.

| | Airbnb | Booking.com |
|---|---|---|
| 엔드포인트 | `GET /channels/airbnb/reviews` | `GET /channels/booking/reviews` |
| Beds24 성숙도 | **Beta** | **Alpha** |
| 필수 파라미터 | `roomId` (룸타입 단위) | `propertyId` + `from`(YYYY-MM-DD) |
| 날짜 필터 | **없음** | 있음 |
| 페이지 | **객실당 50건 하드 상한, 페이지네이션 불가** (아래 참조) | 100건/응답, `pages.nextPageExists` |
| 응답 타입 | `airbnbReview` | `bookingReview` |

- **기본 주기: 룸타입/건물 단위 하루 1회.** API가 단위 파라미터를 필수로 요구하므로 "채널별 하루 1회"는
  성립하지 않는다. 1주기 호출 수 = `(Airbnb 활성 룸타입 수) + (Booking 연동 건물 수)`.
- **호출 키는 이미 로컬에 있다:** `rooms.external_room_id` → Airbnb `roomId`,
  `properties.external_property_id` → Booking `propertyId`. 값이 없는 객실·건물은 호출 대상에서 제외한다.
- **Airbnb는 건물 단위 호출이 불가능하다.** 스펙상 `/channels/airbnb/reviews`의 파라미터는 `roomId`
  하나뿐이고 `required: true`이며, `/channels/` 아래 리뷰 엔드포인트는 `airbnb/reviews`와
  `booking/reviews` 둘뿐이다(2026-08-05 재확인). Booking.com만 이미 건물 단위(`propertyId`)다.
- **대상 선별 규칙 (2026-08-05 추가).** 호출 수를 줄이는 유일한 방법이 대상 축소이므로, 예약 캘린더·
  객실 마스터가 쓰는 것과 **같은 집합**만 본다:
  `status = 'active'` + `isInactiveBeds24Room(external_minimum_stay)` 제외(최소 숙박 50박 이상은
  비활성 룸ID) + `isExcludedOperationalProperty()` 제외(사노) + 같은 `external_room_id`는 한 번만.
  2026-08-05 인벤토리 정상화 후 실측: 비활성 44 / 활성 84로 갈렸고, 조직당 Airbnb 42~52 +
  Booking 8 = **1주기 50~60회**, 하루 1회면 두 조직 합계 약 **110 크레딧/일**이다
  (요청당 비용은 `x-request-cost` 실측 1).
- **Airbnb는 객실당 리뷰 50건이 하드 상한이다 (2026-08-05 실측, 스펙이 틀렸다).**
  스펙은 "Maximum of 100"이라 적고 `pages` 객체를 노출하지만 둘 다 사실이 아니다:
  리뷰가 50건을 넘는 객실도 정확히 50건만 오고 `pages.nextPageExists`는 그때도 `false`이며,
  `?page=2` / `?page=3`은 **같은 50건을 그대로 돌려준다**(첫 id까지 동일). 즉 51번째 이후 과거
  리뷰에 도달할 방법이 Beds24에는 없다.
  - **과거 이력 전량 백필이 불가능하다.** 이미 50건이 찬 객실의 더 오래된 리뷰는 영구히 못 가져온다.
    수집 결과의 `truncatedTargets`가 그런 객실을 보고해 "완전한 척"하지 않게 한다.
  - **정기 수집에는 영향이 없다.** 하루에 한 객실에 50건이 새로 달릴 일은 없다.
  - 페이지 루프는 Airbnb에서 비활성화했다 — 돌면 같은 50건을 다시 받으며 크레딧만 쓴다.
  - 과거 Airbnb 리뷰가 꼭 필요하면 Airbnb 호스트 계정에서 직접 내보내는 수밖에 없다.
- **기간 제한은 Booking.com에만 적용한다.** Airbnb는 `from`이 없고 어차피 최대 50건이 전량으로
  오므로 받은 것을 절대 잘라내지 않는다(잘라내면 같은 크레딧을 쓰고 버리는 것이며, 상한 탓에
  다시 가져올 수도 없다). Booking.com은 정기 **30일**, `?full=1`이면 **730일**을 쓴다. 30일인
  이유는 리뷰가 체크아웃 며칠 뒤에 달리고 `last_change_timestamp`가 있는 걸 보면 수정도 되기
  때문이다 — 7일 창은 늦게 달린 리뷰를 놓친다. UPSERT라 겹쳐 받아도 무해하다.
- 중복 키: `(organization_id, provider, external_review_id)` UPSERT. 이미 수집한 리뷰를 중복 생성하지 않는다.
- **Airbnb 리뷰는 양방향이다.** `reviewer_role`이 게스트인 리뷰만 저장하고, `submitted=false` 또는
  `hidden=true`는 버린다. 걸러내지 않으면 호스트가 게스트에게 쓴 리뷰까지 수집된다.
- 매핑은 플랫폼마다 방식이 다르다. **Airbnb는 조회한 `roomId`로 객실이 확정**된다.
  **Booking.com은 객실 정보가 없고** `reservation_id`(Beds24 bookingId)를 같은 조직의
  `reservations.source_reservation_id`로 역조회해야 객실을 얻는다. 역조회 실패 시 객실을 추정하지 않고
  null로 둔다. **수집 시점에는 그대로 두고, 사후에 재연결한다** — 아래 「객실 재연결」 참조.
  (예약이 리뷰보다 늦게 도착하는 경우가 실제로 34건 있었다.)
- **Airbnb 예약 매칭 (2026-08-06 정정).** "Airbnb는 예약 ID가 없다"는 이전 기술은 틀렸다. 리뷰
  페이로드에 `reservation_confirmation_code`(예: `HMRWNK5RQW`)가 **2,214/2,214건 전부** 들어 있고,
  같은 코드가 우리 예약의 `raw_payload->>apiReference`에 저장돼 있다. 수집 시 조직 범위에서 이 코드로
  예약을 찾아 `reservation_id`와 `guest_display_name`을 채운다. **객실은 예약에서 가져오지 않는다** —
  조회한 `roomId`가 더 신뢰도 높은 확정값이다. 작성자 이름 자체는 Airbnb가 여전히 주지 않으며
  (`reviewer_id` 숫자 ID뿐), 표시되는 이름은 매칭된 예약의 값이다. 매칭 실패 시 둘 다 null.
  조회 비용은 `reservations_api_reference_idx` 부분 인덱스가 받친다.
- **예약 인덱스는 반드시 페이지네이션한다 (2026-08-06 수정).** PostgREST는 `range()` 없는 select를
  1000행에서 자른다. 예약이 2,000건을 넘는 조직에서 인덱스 절반이 비어 Booking.com 객실 역조회가
  조용히 실패하고 있었다. 수집 코드는 1000행 단위로 끝까지 읽는다.
- **수집은 조각내어 이어받는다 (2026-08-07 수정 — 그 전까지 크론이 한 번도 성공한 적 없음).**
  한 주기는 대상 71개를 순차 호출해 **실측 126초**가 걸리는데 Vercel Hobby 의 함수 상한은 **60초**다.
  단발 호출 버전은 예정 실행마다 `504 FUNCTION_INVOCATION_TIMEOUT` 으로 죽었고, 그때까지 DB 에
  쌓인 리뷰는 전부 로컬 수동 실행 결과였다.
  - 라우트가 `?offset=N&limit=M` 을 받아 **대상 M개(기본 12, 최대 40)** 만 처리하고
    `nextOrganizationId` / `nextOffset` / `done` 을 돌려준다. 워크플로가 `done` 까지 반복 호출한다.
  - **대상 정렬을 `id` 오름차순으로 고정했다.** PostgREST 는 정렬을 지정하지 않으면 순서를 보장하지
    않는다 — 호출마다 순서가 흔들리면 어떤 대상은 두 번 돌고 어떤 대상은 영영 안 돌아 **조용한
    누락**이 된다. 이어받기를 도입한 이상 정렬은 선택이 아니다.
  - 크레딧 부족으로 중단해도 `nextOffset` 은 **처리하지 못한 첫 대상**을 가리키므로 다음 주기가
    정확히 그 지점부터 이어받는다.
  - **총 Beds24 호출 수는 쪼개기 전과 같다**(호출 수 = 대상 수). 크레딧이 늘지 않는다.
  - 검증(2026-08-07): `offset=0,limit=2` → `nextOffset=2` / `offset=2,limit=2` → `nextOffset=4`(다른
    객실 처리 확인) / `offset=999` → `requests=0, nextOffset=null`(헛호출 없음).
- API 비용 통제: 응답 헤더 `x-request-cost`, `x-five-min-limit-remaining`,
  `x-five-min-limit-resets-in`을 수집 로그에 남긴다. 여유 크레딧이 낮으면 남은 대상을 다음 주기로
  미루고(중단 지점을 다음 주기가 이어받는다), 예약 웹훅 처리보다 우선하지 않는다.
  **이 이름은 2026-08-07에 정정한 것이다** — 그 전까지 코드와 이 문서가 함께 틀린 이름을 쓰고 있어
  저크레딧 가드가 한 번도 발동하지 않았다. 아래 「크레딧 헤더 이름이 틀려 있었다」 참조.
- 두 엔드포인트가 Beta/Alpha이므로 `raw_payload`를 항상 보존하고, 파싱 실패는 해당 리뷰 1건만 건너뛰고
  나머지 수집을 계속한다.
- 보안: API 토큰은 서버 전용 환경변수에서 재사용한다. 브라우저 요청, 클라이언트 로그, 문서에 토큰을 노출하지 않는다.

#### 수집 트리거 (구현 2026-08-04)

수집 로직은 `src/lib/beds24/reviews-sync.ts`의 `syncOrganizationReviews()`이고, 실행 경로는 두 개다.

| | 프로덕션 cron | 로컬 dev |
|---|---|---|
| 경로 | `GET/POST /api/beds24/reviews-sync` | `GET/POST /api/dev/beds24/sync-reviews` |
| 인증 | `Authorization: Bearer <CRON_SECRET>` (Vercel Cron 자동). GitHub Actions · 수동 실행도 같은 `CRON_SECRET` Bearer — **`/api/beds24/reconcile`과 동일 규약**. 웹훅 비밀값 · `?secret=` 은 2026-11-13 부터 안 받음(`docs/engineering/07` 「API 라우트별 비밀값」) | `ENABLE_LOCAL_DEV_TOOLS=true` + localhost + `BEDS24_WEBHOOK_SECRET` |
| 대상 | `organizationId` 미지정 시 `status='active'` 전 조직 | `organizationId` **필수** |
| 수집 창 | Booking 기본 30일, `?full=1`이면 730일 (Airbnb는 항상 전량) | `?sinceDays=N`(1–365) |

- **스케줄: 하루 1회 아침 8시 — GitHub Actions** (`.github/workflows/beds24-reviews-sync.yml`,
  `5 23 * * *` UTC = **08:05 Asia/Tokyo**). 하루 1회로 충분한 이유는 리뷰가 체크아웃 며칠 뒤에
  달려 실시간성이 필요 없고, Airbnb 50건 상한에 하루 만에 도달할 일도 없기 때문이다. `:05`인 것은
  Vercel task-reminder cron(23:00 UTC)과 reconcile(매 6시간 `:13`)을 피해 크레딧 창이 겹치지 않게
  하기 위해서다. **Vercel Cron을 쓰지 않는다.** 이유가 둘이다:
  (1) 이 프로젝트는 무료 Hobby 플랜이라 cron이 최대 2개·하루 1회로 제한되는데 그 두 자리는
  reconcile과 task reminders가 이미 쓰고 있고, 애초에 "하루 2회"를 표현할 수 없다.
  (2) 2026-07-22에 Vercel cron이 며칠간 아예 발화하지 않아 예약 5일치가 조용히 누락된 전례가 있다
  (`.github/workflows/beds24-reconcile.yml`, `docs/planning/01-decision-log.md`). 그래서 새 정기 작업은
  처음부터 외부 트리거로 건다. 수동 실행은 GitHub Actions의 `workflow_dispatch`(전량 수집은 `full` 입력)
  또는 아래 curl. 초기 도입이나 누락 복구는 `?full=1`로 Booking.com을 **180일**까지 다시 훑는다
  (`FULL_SINCE_DAYS` — 이전 문서의 730일은 옛 값). UPSERT라 반복 실행은 무해하다.
- **실제 실행은 8:05 보다 늦다** — GitHub 예약 실행은 부하에 따라 밀린다(2026-10-01 실측 10:58).
- **화면의 「지금 가져오기」 (2026-10-02)**: 게스트 피드백 → 외부 리뷰(대시보드 · 모바일)에서 누른 시점 기준으로
  같은 함수 · 같은 창(Booking.com 30일)을 돌린다. 계약은 `docs/product/25-complaint-workflow.md` →
  「지금 가져오기 (수동 수집)」. 정기 수집도 조직이 끝나면 `reviews_sync_done:<조직>` 을 남긴다(「마지막 수집」 ·
  10분 잠금에 포함).
- 두 시크릿이 모두 미설정이면 프로덕션 엔드포인트는 404(닫힘), 시크릿이 틀리면 403이다.
- `BEDS24_SYNC_PAUSED`가 켜져 있으면 인증 이전에 아무 호출도 하지 않고 `202 {ok:true, paused:true}`.
- 조직 단위로 격리해 실행한다. 한 조직이 실패해도 나머지는 계속 처리하고 실패는 응답 `failures[]`에 모인다
  (부분 실패 시 HTTP 207).
- 응답에 `creditsRemaining`과 `stoppedEarly`를 싣는다. 잔여 크레딧이 임계치 아래로 떨어져 `stoppedEarly`가
  참이 되면 남은 조직은 처리하지 않고 다음 주기가 이어받는다.
- 응답과 로그에는 토큰·시크릿을 절대 싣지 않는다. 수동 실행 예:
  `curl "$APP_URL/api/beds24/reviews-sync?full=1" -H "Authorization: Bearer $CRON_SECRET"`

위 수집은 외부 리뷰를 자동으로 `customer_complaints`로 만들지 않는다. 운영자가 필요할 때만 수동
컴플레인으로 전환·연결한다. 리뷰는 점수와 무관하게 전량 저장하며 위험도(Airbnb ≤3, Booking ≤7.0, 경계
포함)는 서버 계산 분류일 뿐 수집 필터가 아니다. 상세 제품 계약은
`docs/product/25-complaint-workflow.md`를 따른다.

## Company-Specific Active Room Rule

This is not a Beds24 platform rule. It is an internal Foldy/company operating rule and must be applied when importing room data.

Background:

- Some buildings have two different Beds24 room IDs for what the staff considers the same building/room set.
- Across the year, one room ID can be treated as active for a period while the other room ID is treated as inactive.
- We must only import rooms from the currently active room ID when building internal room/property data.

Active vs inactive rule:

- Use the minimum stay value from Beds24 as the discriminator.
- If the minimum stay is `50 nights or more`, that room ID must be treated as an **inactive room ID** for that period.
- If the minimum stay is a normal operational value such as `1`, `2`, or `3` nights, that room ID can be treated as the **active room ID** for that period.

Import rule:

- Foldy room/property sync must ignore room IDs marked inactive by this internal rule.
- Reservation calendar room axis, empty-room counts, and room master data should only use the active room ID set.
- Future Beds24 sync code must keep this rule configurable/documented because it is a company-specific convention, not a Beds24 guarantee.

Implementation (2026-05-24):

- `BEDS24_INACTIVE_MIN_STAY_THRESHOLD = 50` constant in `src/lib/rooms.ts`.
- `isInactiveBeds24Room(minimumStay)` and `getActiveRoomLabels(organizationId, supabase)` in the same file.
- `rooms.external_minimum_stay int` column stores the Beds24 minimum stay for each room row.
- Safety rule in the query layer (`getActiveRoomLabels` / `getActiveRoomCatalog`):
  - Non-Beds24 rooms: always included if `status = 'active'`
  - Beds24 rooms with `external_minimum_stay >= 50`: **excluded** (long-stay/inactive listing)
  - Beds24 rooms with `external_minimum_stay < 50`: included
  - Beds24 rooms with `external_minimum_stay = NULL`: **included (active)** as of 2026-06-18.
    Rationale: webhook payloads do not carry minimumStay, so a freshly-synced room would
    otherwise be hidden — and its reservations dropped from the calendar — until a separate
    inventory sync runs. Unknown min-stay must never hide a real room; only an explicit
    `>= 50` marks a room inactive.
- Room sync is now live in `src/lib/beds24/room-sync.ts`:
  - `classifyBeds24Room(null | number)` — **null → active** (2026-06-18), >= 50 → inactive, 1..49 → active
  - `extractBeds24RoomSyncFields(payload)` — multi-key alias extraction for minimumStay and room fields
  - `syncBeds24PropertyAndRoom(organizationId, fields, supabase)` — property + room upsert
- The Beds24 webhook (`src/app/api/beds24/webhook/route.ts`) now calls `syncBeds24PropertyAndRoom` on every booking event before the reservation upsert.
- Property upsert key:
  - prefer `(organization_id, external_provider, external_property_id)` when Beds24 property ID is present
  - fall back to `(organization_id, name)` only when the payload omits `external_property_id`
- Room upsert key: `(organization_id, room_label)` unique constraint. Rotating room ID scenario: room_label stays stable, external_room_id and external_minimum_stay are updated in place.
- Inactive rooms are stored with `status = 'inactive'` for traceability (not omitted).
- First valid webhook arrival automatically creates the room master rows.
- Calendar authoritative mode activates once **classified** room master rows exist.
- Beds24 room rows created only from booking webhooks remain unclassified because booking webhooks do not include `minimumStay`.
- If all classified rows are inactive, the calendar stays in authoritative zero-room mode instead of falling back to reservation-observed rooms.

### Beds24 v2 Booking Webhook Field Names (Verified / Updated through 2026-06-02)

Beds24 v2 uses different field naming from v1 and other generic webhook formats.

| Beds24 v2 field | Type | Meaning | Notes |
|---|---|---|---|
| `bookId` | int | Booking ID | also: `apiReference` |
| `propId` | int | Property ID | also: `propertyId` |
| `propName` | string | Property name | may be absent |
| `unitId` | int | Unit/room ID | also: `roomId` |
| `unitName` | string | Unit/room name | may be absent |
| `firstNight` | string | First night (YYYY-MM-DD) | = check-in date |
| `lastNight` | string | Last night (YYYY-MM-DD) | **≠ check-out**; checkout = lastNight + 1 day |
| `referer` | string | Channel/source | "Booking.com", "Airbnb", "Direct", etc. |
| `guestFirstName` | string | Guest first name | also: `firstName` |
| `guestLastName` | string | Guest last name | also: `lastName` |
| `status` | int or string | Booking status | normalized by `resolveReservationStatusFromBeds24Record()` |
| `numAdult` | int | Adult count | stored in `reservations.raw_payload`, exposed to calendar UI via derived guest-count parsing |
| `guestPhone` | string | Phone number | stored in `reservations.raw_payload`, exposed to calendar UI via derived phone parsing |

Critical date conversion rule (implemented in `lastNightToCheckout()`):

```
check_out_date = lastNight + 1 calendar day
```

- `lastNight = "2026-06-04"` → `check_out_date = "2026-06-05"`
- Parsed as UTC to avoid local-timezone drift (regex `YYYY-MM-DD`, then `Date.UTC(y, m-1, d+1)`)
- Without this conversion, check_out_date is 1 day early → occupancy calculations incorrect

### minimumStay Gap: Not Available in Booking Webhook

`minimumStay` is a **room inventory setting** in Beds24. In the current Foldy implementation it can be sourced from:

```txt
GET /v2/properties?includeAllRooms=true
  -> data[].roomTypes[].minStay
```

Fallback source kept in code for future/date-specific expansion:

```
GET /v2/inventory/rooms/calendar?propId={propId}&start={date}&end={date}
```

It is **not included** in booking webhook payloads.

Verification update (2026-05-25):

- Real Beds24 `properties?includeAllRooms=true` responses contain `roomTypes[].id` and `roomTypes[].minStay`.
- Real `inventory/rooms/calendar` calls are currently returning room rows with empty `calendar: []` for the tested same-day request, so they are not yet sufficient on their own for authoritative classification.
- ~~Foldy now uses `properties?includeAllRooms=true` as the primary minimum-stay sync source~~ — **낡은 내용(2026-12-01 정정).** 지금은 **최소숙박 = 캘린더(`inventory/rooms/calendar?includeMinStay=true`), 방 이름 · 가격 연결 = `/properties`** 다. `/properties` 의 `minStay` 는 방 기본값(보통 1)이라 활성/비활성을 가를 수 없고, 캘린더가 실패했을 때 최소숙박이 **비어 있는 방만** 채우는 데 쓴다(아래 「2026-12-01 최소숙박 덮어쓰기 4곳」).

Booking room-identity correction (2026-05-26, extended 2026-06-02):

- Real `/bookings` responses in the connected account include the joinable Beds24 room key in `roomId`.
- `unitId` should be treated as a local unit index / fallback-only field, not as the primary join key to `rooms.external_room_id`.
- Historical missing-reservation-bar incidents were caused by storing reservations with fallback labels such as `"1"` after parsing `unitId` too aggressively.
- Recovery/backfill and webhook room resolution therefore:
  - prefer `roomId` / `room_id` when resolving Beds24 room identity
  - keep `unitId` / `unit_id` as fallback only
  - repair all Beds24-origin raw payload rows regardless of `reservations.source`, because real rows are stored with channel names like `Booking.com` and `Airbnb`
  - must distinguish between:
    - internal room identity (`canonicalRoomLabel`, used for authoritative matching)
    - display row label (`displayRoomLabel`, used by the mobile calendar row axis)

Arakicho room-label policy (2026-06-02):

- Internal Arakicho room keys preserve distinct unit identities such as `301`, `301_2`, `A301`, `A301_2`.
- The mobile calendar display layer strips numeric suffixes like `_2` for row presentation only:
  - `402` and `402_2` share one display row `402`
  - `A301` and `A301_2` share one display row `A301`
  - `A301` and `301` remain distinct because the letter prefix changes the real unit identity
- Current implementation:
  - `src/lib/room-label-normalization.ts`
    - `normalizeArakichoRoomKey()`
    - `getCanonicalRoomLabel()`
    - `getDisplayRoomLabel()`
  - `src/lib/rooms.ts` now carries both `canonicalRoomLabel` and `displayRoomLabel`
  - `src/app/mobile/calendar/page.tsx` maps reservations to display rows via `getDisplayRoomLabel()`

Reservation coverage correction (2026-05-26):

- The reservation backfill must load the **current month + next month operational overlap**, not just bookings that arrive inside the window.
- Backfill query strategy now uses an overlap-style request:
  - `arrivalTo={windowEndExclusive}`
  - `departureFrom={windowStart}`
- This captures reservations that started before the month but are still staying during the current operating window.
- Real `/bookings` responses are paginated:
  - envelope includes `pages.nextPageExists`
  - envelope includes `pages.nextPageLink`
- Backfill must follow `nextPageLink` until exhaustion; stopping at the first page truncates the result set at 100 bookings and under-populates the calendar.

### Webhook Processing Update (2026-06-02)

Webhook processing is now split into shared helpers instead of keeping all logic inside the route file:

- `src/app/api/beds24/webhook/route.ts`
  - verifies secret (`BEDS24_WEBHOOK_SECRET` via `x-beds24-webhook-secret` / Bearer / `?secret=`). **Fail-closed since 2026-11-13:** unset secret → `503 not_configured`, wrong/missing → `403` — nothing is stored. The same secret no longer opens any cron/job route (tick, reconcile, reviews-sync + health + relink, rates-sync, price-jobs/worker, recruit full sync); per-route table: `docs/engineering/07-environment-setup.md` 「API 라우트별 비밀값」
  - parses JSON body
  - extracts one or more booking candidates
  - runs each booking through `guardBeds24WebhookBooking()` (ordering + verify, below), then `processBeds24WebhookBooking()`
  - see 「2026-11-26 웹훅 순서 · 확인 · 상한」 below
- `src/lib/beds24/booking-payload.ts`
  - `extractBeds24BookingCandidates()` for strict backfill `/bookings` responses
  - `extractBeds24WebhookBookingCandidates()` for relaxed webhook parsing
  - sparse cancellation payloads are accepted when they carry a booking ID plus cancellation signals
- `src/lib/beds24/process-webhook-booking.ts`
  - shared single-booking webhook processor
  - room sync + inventory sync
  - cancelled-booking consistency handling
- `src/lib/beds24/reservation-lookup.ts`
  - source-agnostic original-booking lookup
  - `cancelReservationRowsByOriginalBookingId()`
  - `finalizeCancelledBookingConsistency()`

Cancellation consistency rule (current implementation):

- Booking identity is anchored on the original Beds24 booking ID (`toOriginalReservationId()`), not on the normalized channel source string.
- Cancellation handling is source-agnostic and must update all matching rows for:
  - exact original ID
  - `originalId::room::*` assignment-suffixed rows
  - **narrowed to the cancelled Beds24 booking's own id (2026-10-01)** — rows whose `raw_payload` id differs are
    group siblings (same channel reference, other room) and are never cancelled or deleted. See
    "2026-10-01 Group (multi-room) bookings" below.
- Sparse cancellation payloads may omit stay dates; if local rows already exist, cancellation should still succeed.
- If no local row exists and the payload is too sparse to create a meaningful cancelled row, the webhook returns a non-error "no local row" outcome instead of polluting reservations with incomplete duplicates.

### Token Handling Update (2026-05-25)

Beds24 inventory sync now supports two server-side auth paths:

- `BEDS24_API_TOKEN`: direct short-lived access token
- `BEDS24_API_REFRESH_TOKEN`: long-lived refresh token exchanged through `GET /v2/authentication/token`

Foldy preference:

- local/manual verification can use a direct `BEDS24_API_TOKEN`
- long-running environments should prefer `BEDS24_API_REFRESH_TOKEN`
- refreshed access tokens are cached in-memory until near expiry
- existing Beds24-linked properties can be reclassified without waiting for a fresh booking webhook:
  - dev-only route: `POST /api/dev/beds24/backfill-inventory`
  - guardrails: local development only, `ENABLE_LOCAL_DEV_TOOLS=true`, localhost-only, `x-beds24-webhook-secret` required
  - optional filter: `?organizationId=<uuid>`
  - helper: `backfillBeds24InventoryMinimumStay()` iterates existing Beds24 property rows and reuses the same minimum-stay sync logic
- full room-master bootstrap for **all buildings and all rooms** is also available:
  - dev-only route: `POST /api/dev/beds24/backfill-room-master`
  - source: `GET /properties?includeAllRooms=true`
  - behavior: upserts all Beds24 properties and all roomTypes into `properties`/`rooms` before reservation/webhook traffic — **방의 존재 · 이름 · 소속 · 가격 연결만**. 최소숙박 · 상태는 쓰지 않는다(새 방 = 비움 · active, 새 방이 생긴 건물만 캘린더 동기화 1회).
  - target: **`?organizationId=<uuid>` 필수**(없으면 400 `organization_id_required`, 2026-12-01). 「활성 회사 전부」 기본값은 없앴다.
- dev helper script:
  - `scripts/dev/beds24-backfill-inventory.sh`
  - example: `BEDS24_WEBHOOK_SECRET=... bash scripts/dev/beds24-backfill-inventory.sh`
  - `scripts/dev/beds24-backfill-room-master.sh`
  - example: `BEDS24_WEBHOOK_SECRET=... bash scripts/dev/beds24-backfill-room-master.sh <organization-uuid> [propertyId,...]` (회사 인자 필수)

Failure semantics now exposed in sync result:

- invalid direct access token -> `inventory:http-401`
- invalid refresh token -> `inventory:refresh-token-invalid`
- no inventory rows extracted -> `inventory:no-minimum-stay-rows`

Impact:

- Rooms synced via booking webhooks always have `external_minimum_stay = NULL`
- `classifyBeds24Room(null) = "active"` as of 2026-06-18 (was "inactive"). Webhook-created
  rooms are now immediately active so their reservations render; a later inventory sync can
  still flip them to inactive only if `minimumStay >= 50`.
- `getActiveRoomCatalog()` now counts any existing room row as classified (authoritative mode),
  and includes null-minStay beds24 rooms as active.

Required follow-up to activate authoritative mode:

1. Call `GET /v2/inventory/rooms/calendar` (today-basis, periodically or on demand)
2. For each room row, extract `minimumStay`
3. `UPDATE rooms SET external_minimum_stay = ?, status = active|inactive WHERE organization_id = ? AND external_room_id = ?`
4. After this, `getActiveRoomLabels()` returns active rooms → calendar switches automatically

Implementation update (2026-05-24, same day):

- `src/lib/beds24/inventory-sync.ts` now attempts a current-date inventory sync automatically after each booking webhook.
- Query strategy:
  - `GET /inventory/rooms/calendar?propId={propId}&from={today}&to={today}`
  - fallback query-key variants: `dateFrom/dateTo`, `start/end`
- Matching strategy:
  - inventory room rows are matched back to `rooms.external_room_id`
  - `external_minimum_stay` is updated in place
  - `status` is recomputed via `classifyBeds24Room(minimumStay)`
- Failure policy:
  - inventory sync failures do not block reservation upsert
  - webhook response now includes `inventorySync` metadata for local/dev verification

DB 부하 정리 (2026-10-19):

- 예약 웹훅의 최소숙박 동기화는 **응답 뒤**(`after()`)에, **건물마다 10분에 한 번만** 돈다
  (`syncBeds24InventoryMinimumStayThrottled`). 간격은 `beds24_sync_locks` 의 `inventory_min_stay:<조직>:<건물>` 행 만료
  시각으로 잰다(`beds24_try_lock`, 놓지 않음 — 만료가 곧 다음 실행 가능 시각). 최소숙박 반영은 예전보다 **최대 10분**
  늦어질 수 있다(그 건물의 다음 예약 웹훅 때 반영되는 것은 예전과 같다). 개발용 백필(`backfill-inventory`)은 간격 제한이 없다.
- 방은 한 번에 읽어(`rooms` SELECT 1회) **최소숙박이나 상태가 실제로 다른 방만** UPDATE 한다(`planInventoryRoomUpdates`).
  `updatedRooms` 는 이제 「실제로 바뀐 방 수」다(예전엔 매칭된 방 수와 같았다).
- 실시간 신호(`signalBeds24Change`)와 `beds24_webhook_events` 기록도 응답 뒤로 미뤘다. 예약을 저장한 다음에 신호를 보내는
  순서는 그대로다.
- 웹훅 한 건(기존 예약 수정 · 방/건물 이미 있음) 응답 전 DB 왕복: 약 23회(최대 39) → 약 12회. Beds24 API 호출은 응답 전 0회.
- 예약 방 이름 복구(`recoverReservationsRoomLabels`)는 `raw_payload` 통째 대신 방 번호 키 4개만 뽑아 `id >` 키셋으로 읽는다.
  고칠 행만 원문을 따로 읽는다. 판정 결과는 같다.
- `beds24_webhook_events.duration_ms` — 예약 웹훅 한 배치의 처리 시간(ms). 라우트가 `POST` 들어온 순간부터 응답 직전까지 재서
  `recordBeds24WebhookEvent({ durationMs })` 로 넘긴다(기록 자체는 응답 뒤 `after()` 라 포함되지 않는다). 마이그레이션
  `202610190005_beds24_webhook_duration.sql`(운영 적용 2026-10-19) 뒤에 코드를 붙였다. 가격 웹훅 · 예약 없는 배달(`recordBeds24WebhookRejection`)
  · 재조정 행은 null.

### Later Goal: Write Data

Writing data back to Beds24 should not be part of the first integration unless absolutely necessary.

Possible future write operations:

- Update internal notes
- Update booking-related operational status
- Create or modify booking data

These require careful permission, audit log, and error-handling design.

## Calendar Requirement

Foldy needs a calendar-style schedule view similar in spirit to TimeTree.

The calendar should help staff answer:

- Who is staying today?
- Which room/property is occupied?
- Which room/property is empty?
- Which guests check in today?
- Which guests check out today?
- Which guests are staying today?
- Which rooms/properties are empty today?
- Which rooms/properties need cleaning?
- Which reservations are connected to maintenance or special tasks?

Default stay time rules:

- Check-in time is fixed at 16:00.
- Check-out time is 10:00 by default.
- Early check-out can change the expected check-out time by about 1 to 3 hours.
- Early check-out changes are received by CS staff through guest communication and must be entered manually.

## Property Model Requirement

Foldy must support two accommodation structures:

### Multi-Room Building

Example:

- One hotel building
- Multiple rooms inside the building

### Standalone Property

Example:

- One Airbnb-style house
- The property itself acts like the bookable unit

## Internal Data Model Direction

Foldy should not directly depend on Beds24's external data shape everywhere in the app.

Recommended approach:

- Sync Beds24 data into internal tables
- Keep external IDs for mapping
- Use internal IDs in app features
- Keep sync metadata
- Prefer a backend sync layer rather than direct mobile-to-Beds24 calls

Example mapping fields:

```txt
externalProvider: "beds24"
externalPropertyId
externalRoomId
externalBookingId
externalChannel
lastSyncedAt
```

Additional mapping note:

- For buildings that rotate between two Beds24 room IDs, internal room master sync should store only the active room ID set for the current period.
- The inactive room ID set (minimum stay `>= 50`) should not be surfaced as active operational rooms in Foldy.

Reservation channel usage:

- Store the reservation source/channel when Beds24 provides it.
- Use the channel for calendar bar color mapping.
- Booking.com / Booking reservations should use a blue or blue-teal color family.
- Airbnb reservations should use a soft light pink color family.
- Direct/other channels should be mapped to a documented fallback color.

## Sync Strategy

Preferred strategy:

- Use Beds24 webhooks for reservation/booking change events.
- Avoid frequent polling because it can be less real-time and may increase server/API cost.
- Store only the reservation window needed for Foldy MVP.

Reservation window:

```txt
Current month + next 2 months
```

Fallback options:

- Manual refresh for admin/debug use
- Occasional reconciliation job if webhook delivery fails or data mismatch is suspected

Official research notes:

- Beds24 API V2 supports booking webhooks.
- Beds24 documentation recommends avoiding unnecessary high-frequency GET requests and using webhooks where appropriate.
- API calls should be kept to the minimum required for reasonable business usage.

## Key Risks

- API rate limits
- Data mismatch between Beds24 and internal app records
- Timezone handling
- Guest privacy
- Duplicate bookings
- Booking status changes
- Cancelled reservations
- Same-day check-in/check-out cleaning schedules
- Webhook delivery failure
- Webhook duplicate events
- Out-of-order webhook events
- Linked properties access can be disabled by default on Beds24 API tokens, which can silently omit buildings/reservations from API responses.

## Beds24 Token Scope Checklist (linked properties)

Beds24 API V2 linked properties are not guaranteed to be included by default in token access.

When creating or rotating a token, confirm all of the following are enabled:

- bookings
- bookings-personal
- inventory
- properties
- Allow linked properties

If reservation/building data is missing even though code paths are healthy, verify linked properties access first before debugging webhook/backfill code.

### Linked properties verification points (operational)

Use these checks right after token creation/rotation:

1. Call `GET /v2/properties?includeAllRooms=true` and confirm linked-building IDs/names are present.
2. Call bookings endpoint for the current operational overlap window and confirm reservations from linked buildings are returned.
3. Compare Beds24 dashboard building count vs API property count for the same account scope.
4. If API count is lower while webhook/backfill logs are healthy, treat token scope (`Allow linked properties`) as the primary suspect.

## Open Questions

- Should Foldy call Beds24 directly, or call the company's existing internal system?
- Which Beds24 API version is currently used by the internal system?
- Which data fields are already stored in the internal system?
- Is the existing Firebase project suitable for Foldy, or should Foldy use a separate Firebase project?
- Does the existing Node.js backend already expose internal APIs that Foldy can reuse?
- Should Foldy ignore the existing internal backend and build its own Beds24 sync pipeline?
- What exact Beds24 webhook events are available for the account/properties?
- Should we run a daily reconciliation job for current month + next 2 months?
- Do staff need offline access to calendar data?

## Reservation Visibility Rule

Foldy calendar should show only confirmed/valid reservations.

Cancelled reservations should be removed from the visible calendar and should not count as occupied.
- Which roles can see price/revenue information imported from Beds24?
- How should price/revenue fields be excluded from part-time staff views?

## 2026-05-26 Reservations Backfill (Current + Next Month)

- Added dev-only route: `POST /api/dev/beds24/backfill-reservations`
- Purpose: fetch real Beds24 bookings immediately (without waiting for webhook arrivals) and upsert into `reservations` for mobile calendar bars.
- Window policy: fixed to operational window (`current month start` -> `month after next start` exclusive).
- Guardrails: local development only, `ENABLE_LOCAL_DEV_TOOLS=true`, localhost-only, `x-beds24-webhook-secret` required.
- Script: `scripts/dev/beds24-backfill-reservations.sh`

## 2026-05-26 Reservation source canonicalization

- Dedup key remains the existing DB unique key:
  - `organization_id`
  - `source`
  - `source_reservation_id`
- For multi-room support, Foldy now stores a **room-assignment reservation key** in `source_reservation_id`:
  - `"{originalReservationId}::room::{room_label}"`
- UI surfaces must display the original reservation ID from raw payload (or the de-suffixed value), not the storage key.
- Beds24 channel strings can vary by casing/alias (`booking`, `Booking.com`, `API`, `airbnb`).
- Backfill + webhook now canonicalize source before reservation upsert:
  - `booking`, `booking.com`, `Booking.com` -> `Booking.com`
  - `airbnb`, `Airbnb` -> `Airbnb`
  - `api`, `API` -> `API`
  - others: trimmed original value
- This keeps future inserts stable for dedupe and UI channel labeling.

Canonical policy update (same day hardening):

- Known channels:
  - `booking`, `booking.com`, any casing -> `Booking.com`
  - `airbnb`, any casing -> `Airbnb`
  - `api`, any casing -> `API`
  - `direct`, any casing -> `Direct`
  - `agoda`, any casing -> `Agoda`
- Unknown channels:
  - trim + case normalization is applied so `foo`, `FOO`, `Foo` do not split dedupe keys.

## 2026-05-26 Webhook vs backfill responsibilities

- Webhook is the real-time path for reservation create/update/cancel events.
- Backfill is the correction path for:
  - initial load,
  - missing-data recovery,
  - operational overlap window re-sync (`current month + next month`, with overlap semantics).
- MVP policy: calendar correctness is not guaranteed by webhook-only delivery.
- Backfill is the reconciliation layer and must remain operational.

### Trust boundary (MVP)

- Trust webhook for event freshness (new/changed/cancelled reservation arrival timing).
- Trust backfill for completeness (gap fill and overlap-window consistency).
- Final calendar reliability in MVP = webhook + backfill together.
- Do not treat "webhook success only" as complete reservation coverage.

Operational troubleshooting order when reservations are missing:

1. Check token scope first (including linked properties).
2. Check webhook ingestion path (payload/secret/upsert logs).
3. Check backfill execution and overlap window result.
4. Compare Beds24 source booking payload with stored reservation source/id keys.

Quick fault isolation (webhook vs backfill):

- Symptom A: newest booking updates are delayed/missing -> inspect webhook first.
- Symptom B: older/overlap stays are missing while webhook is healthy -> inspect backfill window/pagination first.
- Symptom C: specific buildings are consistently absent in both paths -> inspect token scope (`Allow linked properties`) first.

## 2026-05-26 Multi-room reservation support

- Rare but valid Beds24 cases exist where one reservation ID appears on multiple room rows.
- Operational examples:
  - one guest occupies two or more rooms
  - the same reservation is shown on two room lines in the Beds24 room board
- Foldy must mirror this instead of collapsing the later room row over the earlier one.
- Reservation persistence is therefore room-assignment based:
  - one reservation ID may now be stored multiple times when `room_label` differs
  - webhook and backfill both derive a storage key per room assignment and save it into `source_reservation_id`
  - storage key format: `"{originalReservationId}::room::{room_label}"`
- Effect:
  - `301` and `401` can both exist for the same reservation ID
  - mobile overview room timeline no longer looks "missing" for multi-room reservations
  - list-style views may still require later UX dedupe/grouping policy if one guest spans multiple rooms

## 2026-05-26 Backfill pagination integrity + webhook room-label guard

- Backfill pagination integrity:
  - If any `nextPageLink` page fails (`http` error or request error), the run is no longer treated as success.
  - Partial-chain fetch is flagged as partial failure and exposed in result fields (`partial`, `failedPageUrl`, skipped reasons).
  - Dev backfill route now distinguishes `success`, `partial_failure`, and `no_data`.
- Webhook room-label guard:
  - Webhook no longer accepts numeric IDs (`unitId`/`roomId`) as room-label fallback sources.
  - Room-master sync receives display-label fields only; numeric ID-like labels are skipped to prevent `room_label = "1"` style pollution.
  - Reservation upsert remains enabled even when label resolution is unavailable, storing raw payload for later recovery.
- Recovery/backfill responsibility remains:
  - Recovery path still resolves room mapping by `roomId` first and `unitId` as fallback for historical repair.

## 2026-05-26 Beds24 reservation recovery fix

- Reservation backfill and repair routines must read `unitId`/`unit_id` as primary room identity keys for this Beds24 account.
- `roomId`-only recovery is insufficient because many real rows store `unitId` while `roomId` is absent.
- Re-running reservation backfill after this fix should repair historical rows whose `room_label` was incorrectly saved as `1` or property-level fallback text.

### Webhook-only operational freshness update (2026-05-26)

- Foldy now treats Beds24 booking webhooks as the primary production freshness path for reservation calendar updates.
- Reservation backfill remains available only as a manual/dev recovery tool, not as the normal operational source of freshness.
- Mobile calendar now subscribes to Supabase Realtime changes on `public.reservations` for the current organization and triggers a client `router.refresh()` when webhook-written rows change.
- To make this work in every environment, `public.reservations` must be present in the `supabase_realtime` publication.
- Migration added: `supabase/migrations/202605260002_enable_reservations_realtime.sql`.
- Expected behavior:
  - Beds24 webhook arrives -> reservation row upserted immediately
  - Supabase Realtime emits INSERT/UPDATE/DELETE
  - Open mobile calendar refreshes without manual page reload

### Cancellation propagation (webhook-main, verified 2026-05-26)

- `normalizeStatus()` in `src/app/api/beds24/webhook/route.ts` maps cancellation-family payloads to DB enum `cancelled`:
  - numeric `0`
  - text variants: `cancelled`, `canceled`, `cancel`
  - channel-style variants containing cancellation text (e.g. `Booking cancelled by guest`)
- `no_show` remains mapped to `no_show` (policy unchanged). It is not auto-converted to `cancelled`.
- Cancel webhook update behavior:
  - primary path: regular upsert using `(organization_id, source, source_reservation_id)` with room-assignment key.
  - fallback path (critical for sparse cancel payloads): if status is cancelled, existing rows with the same original reservation ID are searched (`exact id` + `::room::`-suffixed keys) and updated to `status = cancelled`.
  - this prevents duplicate/live rows when cancel payload omits room label / room id.
- Calendar visibility rule remains:
  - cancelled rows may remain in DB history,
  - mobile calendar query excludes them with `.neq("status", "cancelled")`.
- Realtime behavior:
  - webhook writes produce UPDATE/UPSERT changes in `public.reservations`,
  - mobile calendar subscribes with `event: "*"` and debounced `router.refresh()`,
  - hidden-tab updates are queued and refreshed immediately when the tab becomes visible.
## Temporary Sync Pause (2026-07-10, historical)

- Beds24 webhook/API ingestion is temporarily paused while the external webhook connection is
  intentionally disconnected.
- Foldy now short-circuits the production webhook and reconcile endpoints when
  `BEDS24_SYNC_PAUSED` is enabled.
- Existing reservation rows remain readable in the reservation calendar. The pause only affects new
  ingestion / reconciliation.
- Re-enable this only when the Beds24 webhook/API path is explicitly restored.

Status update:

- This section is historical only. Production was re-enabled on 2026-07-17 with
  `BEDS24_SYNC_PAUSED=false`, so live webhook ingestion and reconcile are currently active.

#### 휴면 룸타입 제외 (2026-08-07)

같은 물리 객실을 두 어카운트가 반년씩 번갈아 쓰는 구조라 **항상 절반이 비활성**이다. 비활성
어카운트는 예약이 안 들어오니 새 리뷰도 생기지 않는데, 매 주기 부르느라 크레딧의 약 30%가
낭비되고 있었다(실측 2026-08-07: 룸타입 64개 중 21개).

**판정 규칙 — 두 조건을 AND 로 건다.**

> 비활성 어카운트(`external_minimum_stay >= 50`) **이면서** 최근 **90일** 안에 리뷰가 하나도
> 없는 룸타입만 제외한다.

- **«마지막 리뷰가 오래됨» 하나만으로는 안 된다.** 폴링을 끊으면 새 리뷰를 볼 방법이 없어 한 번
  빠진 대상이 영원히 돌아오지 못한다. 실제로 `Arakicho A / 701` 은 **활성인데도** Airbnb 리뷰가
  314일째 없다(예약이 Booking 쪽으로만 들어온다). 이런 방을 빼면 나중에 Airbnb 리뷰가 달려도
  영영 못 가져온다.
- **`external_minimum_stay` 는 웹훅이 갱신한다** — 리뷰 폴링과 무관하다. 어카운트가 다시
  활성화되면 그 즉시 대상에 복귀한다. 이것이 진짜 자기 교정이다.
- 90일인 이유: 실측에서 제외 대상 21개의 마지막 리뷰가 모두 **120~273일 전**이고, 비활성이지만
  아직 리뷰가 들어오는 중인 방(`Kabukicho / K803`, 76일)은 유지된다. tail 여유가 충분하다.
- 판정 근거를 얻는 조회가 실패하면 **아무것도 빼지 않는다.** 조회 실패로 수집이 조용히 줄어드는
  것이 이 최적화로 아끼는 크레딧보다 훨씬 비싸다.
- 제외한 룸타입은 응답의 `dormantTargets` 로 드러낸다. 조용히 빠지면 «수집이 되고 있다»는 착각을
  만든다 — `truncatedTargets` 와 같은 이유다.

검증(2026-08-07): 대상 **70 → 49**, 제외 21개 전부 비활성. `Arakicho A / 701`(활성)과
`Kabukicho / K803`(비활성·76일)은 유지됐다.

#### 수집 정지 감지 (2026-08-07)

2026-08-06~07, 리뷰 수집 크론이 **한 번도 성공한 적이 없는데 이틀간 아무도 몰랐다.** 워크플로는
빨간불이었고 DB 는 비어가고 있었지만 알아챌 장치가 없었다. 크론 자체를 고친 것과 별개로,
**멈춘 것을 알아채는 장치**를 붙인다.

- 엔드포인트 `GET/POST /api/beds24/reviews-sync/health` (인증은 reconcile 과 동일 규약).
  `max(external_reviews.updated_at)` 이 **2일** 이상 오래되면 `stale: true` 를 반환한다.
- **기본 신호는 워크플로 로그의 `::warning::` 이다.** Slack 은 선택 사항 —
  `SLACK_OPS_ALERT_WEBHOOK_URL` 을 설정한 경우에만 추가로 보낸다. 이 변수는 업무일지 웹훅과
  **다른 채널**이어야 한다: 업무일지 채널은 현장 직원이 쓰는 곳이라 시스템 경보를 받는 사람이
  할 수 있는 일이 없고 일지만 밀어 올린다. 대상이 다르면 채널도 달라야 한다.
- **점검은 수집 밖에 있어야 한다.** 수집이 안 도는 것이 문제인데 수집이 스스로 알릴 수는 없다.
  그래서 **reconcile 워크플로**(하루 4회, 63회 연속 성공)가 마지막 스텝에서 이걸 부른다.
  `if: always()` 라 reconcile 이 실패해도 점검은 돈다. Beds24 크레딧을 쓰지 않는다(DB 한 줄 조회).
- **새 테이블을 만들지 않았다.** `external_reviews_set_updated_at` 트리거가 upsert 마다
  `updated_at` 을 갱신하고, 수집은 받아온 리뷰를 전부 다시 upsert 하므로 한 주기라도 성공하면
  `max(updated_at)` 이 움직인다. 즉 «마지막으로 수집이 테이블에 닿은 시각»을 실행 로그 테이블
  없이 알 수 있다. 실제로 이번 장애를 이 신호로 진단했다 — **이미 검증된 방법**이다.
- 리뷰가 한 건도 없는 조직은 «오래됐다» 고 말할 수 없으므로 알리지 않는다(갓 도입한 조직을 매일
  깨우지 않는다).
- 알림 실패는 본 작업을 실패로 만들지 않는다. 사유를 응답의 `notified` 에 실어 드러낸다.
- Slack 문구는 사전을 쓰지 않는다 — 화면이 아니라 운영 채널로 나가고, 크론 컨텍스트에는 «보는
  사람»이 없어 로케일을 고를 근거가 없다. `i18n-ignore` 사유를 코드에 남겼다.

#### 객실 재연결 (2026-08-07)

Airbnb 리뷰는 `roomId` 로 조회하므로 객실이 처음부터 확정이다(실측 0/2,215 미연결). **Booking.com
은 건물 단위(`propertyId`)로만 조회**돼서 객실을 예약을 거쳐 역추적해야 하는데, 그 역추적이
**165/253(65.2%)** 실패하고 있었다.

리뷰 payload 자체에는 객실 정보가 **없다.** 전 키 실측:
`url / reply / content / scoring / reviewer / review_id / reservation_id / created_timestamp /
last_change_timestamp`. 있는 건 예약번호뿐이다.

**원인은 둘이었고 성격이 다르다.**

1. **예약이 우리 DB에 없다 (128건).** `reservations` 는 «당월 + 향후 2개월» 창으로만 백필돼
   체크인 2026-04-22 이전 예약이 아예 없다. 그래서 2026-04 이전 Booking 리뷰는 매핑률이 0% 였다.
2. **리뷰가 예약보다 먼저 도착했다 (34건).** 수집 시점엔 예약이 없어 null 로 저장됐는데, Booking
   리뷰는 `from=최근날짜` 로만 다시 조회되므로 **오래된 리뷰는 파이프라인에 다시 올라오지 않는다.**
   재수집으로는 영영 안 채워진다 — 그래서 **재연결이 수집과 별개로 있어야 한다.**

**해법 — `src/lib/beds24/review-room-relink.ts` 한 함수.**

- 먼저 DB 안에서 푼다(크레딧 0): 리뷰의 `source_reservation_id` → 예약 → `room_label` → 객실.
- 그래도 예약을 못 찾으면 Beds24 `GET /bookings?apiReference=…` 로 조회해 `roomId` 를 얻고
  `rooms.external_room_id` 로 매핑한다. **`apiReference` 는 한 요청에 여러 개를 실을 수 있다** —
  실측 40개 배치 = 1크레딧. 128건 전수 조회가 **4요청·4크레딧**이었다.
- 같은 Beds24 객실이 우리 쪽 여러 행에 매핑돼 있으면(계정 2개인 객실) 리뷰의 건물과 일치하는
  행을 쓰고, 그래도 못 좁히면 **추정하지 않는다.**
- 한 예약이 여러 객실에 걸치면 객실은 비우고 예약 링크만 채운다. 하나를 고르는 순간 **틀린 객실에
  문제를 귀속**시키게 된다.

**상시 경로 vs 일회성 백필은 같은 함수다.** 두 벌로 만들면 한쪽만 고쳐진다. 차이는 인자뿐이다.

| | 호출 | `lookupMaxAgeDays` | 요청 상한 |
|---|---|---|---|
| 상시 | `syncOrganizationReviews` 끝(조직의 **마지막 조각**에서만) | 45 | 3 |
| 일회성 | `POST /api/beds24/reviews-sync/relink` | 제한 없음 | 40 |

- **나이 제한이 크레딧 안전장치다.** 영영 못 찾는 건(Beds24 에서 삭제된 예약 등)이 매일 크레딧을
  태우지 않도록, 상태 컬럼을 새로 만드는 대신 **나이로 스스로 빠지게** 했다. 45일이면 예약이 들어올
  시간으로 충분하고, 그때까지 못 찾았다면 앞으로도 못 찾는다.
- 조직의 **마지막 조각에서만** 도는 이유: 조각마다 돌면 예약 인덱스를 매번 다시 읽고 조회도
  중복된다. 재연결은 «수집이 한 바퀴 끝난 뒤» 한 번이면 충분하다.
- 라우트의 플래그는 `skipLookup` 이다. **`dryRun` 이라 부르지 않는다** — 이 경로도 DB 는 쓴다.
  `dryRun` 이라 이름 붙이면 «아무것도 안 바뀐다»로 읽혀 미리보기인 줄 알고 눌렀다가 데이터가
  바뀌는 사고가 난다.

**`status` 를 생략하면 Beds24 는 취소 예약을 뺀다 (2026-08-07 정정).**
첫 백필이 1건을 «Beds24 에도 없다» 고 잘못 결론지었는데, 실제로는 `status=cancelled` 인 예약이
멀쩡히 있었고 `roomId` 도 들어 있었다. 취소된 예약에도 리뷰는 달린다 — 일부만 묵고 나머지를
취소하는 식은 흔하다. 리뷰가 존재하는 이상 그 방을 가리키는 것이 맞으므로 취소분도 연결한다.
상태를 여러 개 실어도 **비용은 그대로 1** 이라 요청을 나누지 않고 전 상태를 한 번에 싣는다
(`status=new&status=request&status=confirmed&status=cancelled&status=black`).

**결과 (2026-08-07 실행):** 165 → **3건**. 잘못 붙은 건 0(리뷰 건물 ≠ 객실 건물 0건, 라벨 불일치 0건).

**남은 3건은 «못 찾은» 것이 아니라 «찾지 않기로 한» 것이다.** Beds24 는 다객실 예약을 `masterId`
로 묶인 여러 하위 예약으로 쪼개고(각각 자기 `roomId` 를 갖는다), **리뷰는 그 묶음 전체
(`apiReference`)에 달린다.** 어느 방에 대한 리뷰인지는 Beds24 에도 없다.

    ref 5516156558 → 401 / 201
    ref 6084505387 → 202 / 302 / 402 / 502 / 702
    ref 6787968477 → 401 / 301

하나를 고르는 순간 **없는 문제를 다른 방에 씌우게 된다.** 예약 링크만 채우고 객실은 비운다.

#### 크레딧 헤더 이름이 틀려 있었다 (2026-08-07)

같은 작업 중에 발견했다. 코드가 찾던 헤더 이름은

    X-RequestCost / X-FiveMinCreditLimit-Remaining / X-FiveMinCreditLimit-ResetsIn

인데 Beds24 가 실제로 내려주는 이름은

    x-request-cost / x-five-min-limit-remaining / x-five-min-limit-resets-in

이다(bookings·채널 리뷰 엔드포인트 동일하게 실측). 헤더 조회는 대소문자를 가리지 않지만
**이름 자체가 다르다.** 그래서 `creditsRemaining` 은 **항상 null** 이었고,
`MIN_REMAINING_CREDITS` 저크레딧 가드는 **한 번도 발동한 적이 없다.** 안전밸브가 달려 있는 줄
알았지 실제로는 닫혀 있었다.

`src/lib/beds24/credits.ts` 로 한 곳에 모으고 옛 이름도 같이 읽는다(비용 0의 보험).
`Number(null) === 0` 이라 «헤더 없음»과 «잔여 0»을 반드시 구분해야 한다 — 구분을 빼먹으면
잔여가 0으로 읽혀 수집이 통째로 멈춘다.

---

## 2026-09-11 새 건물(STAY ARI Apartment Hotel) 넣다가 드러난 복구 함수의 1,000행 천장

### 한 건물만 가져오고 싶었다

Beds24 에 새로 연 건물 **343112** 가 Foldy 에는 숫자 그대로 보였다 — `properties` 에 이름이
없어 `property_name` 이 외부 ID 로 떨어진 상태였다. 다른 건물은 멀쩡하므로 **이 건물만** 채워야
했는데, 방 마스터 백필은 「전 건물·전 객실」 뿐이라 다른 건물까지 같이 흔든다.

그래서 범위 필터를 넣었다:

- `syncBeds24PropertiesAndRoomMaster({ externalPropertyIds })` — 받아온 스냅샷을 그 건물만 남긴다
- `POST /api/dev/beds24/backfill-room-master?propertyId=343112` (쉼표로 여러 개)

필터는 **API 호출 뒤에** 건다. `/properties?includeAllRooms=true` 는 어차피 한 번에 전부
내려주고, 거르는 자리를 저장 직전으로 두면 「무엇을 저장할지」가 한 곳에만 있게 된다.

결과: 객실 26개 + 건물명 `STAY ARI Apartment Hotel` 이 들어왔고 다른 건물은 손대지 않았다.

### 그런데 예약이 두 갈래로 갈라졌다

방 마스터를 채운 뒤 예약 백필을 **넓은 창(2026-08-01 ~ 2027-03-01)으로 돌린 것이 화근이었다.**
요청은 「스테이아리만」이었는데 범위를 넓게 잡았고, 그 결과 같은 예약이 두 행이 됐다:

    HMTYR52AMK::room::(unknown)   property_name = "343112"                  (8월 구행)
    HMTYR52AMK::room::O106        property_name = "STAY ARI Apartment Hotel" (9월 신행)

`source_reservation_id` 는 `<apiReference>::room::<room_label>` 이다. 구행은 방을 못 찾아
`(unknown)` 으로 굳어 있었으므로 **키가 달라 upsert 가 겹치지 않고 새 행을 만든다.**

### 진짜 원인: 복구가 전체의 30%만 보고 있었다

`recoverReservationsRoomLabels()` 는 바로 이 상황을 위해 있다 — `raw_payload->>'roomId'` 로
방을 되찾아 `room_label` 과 `source_reservation_id` 를 고치고, 이미 고쳐진 행이 있으면 낡은
`(unknown)` 행을 지운다. 그런데 조회에 **상한이 없었다**:

```ts
let resQuery = supabase
  .from("reservations")
  .select("id, organization_id, source, source_reservation_id, room_label, raw_payload")
  .not("raw_payload", "is", null);
```

PostgREST 는 상한을 주지 않으면 **1,000행만** 돌려준다 — 오류도 경고도 없이. 예약이 3,505건인
상태에서 복구는 앞의 1,000건만 보고 끝났다(`recoveredRows: 219`, 남은 `(unknown)` 365건).

**이 결함이 조용한 이유**: 복구에서 「고칠 게 없다」와 「보지 못했다」는 겉보기가 같다. 둘 다
「처리 0건」으로 끝난다. 그래서 스테이아리를 넣기 전까지 아무도 몰랐다 — 예약이 1,000건을 넘긴
시점부터 이미 절반만 도는 함수였다.

**수정**: `.order("id")` + `.range()` 로 끝까지 페이지를 넘긴다. 정렬을 함께 넣어야 한다 —
순서가 불안정하면 페이지 경계에서 같은 행을 두 번 보거나 건너뛴다.

### 정리한 데이터 (673 → 585행)

전량을 한 건씩 대조한 뒤 트랜잭션 하나로 처리했다. 모든 행이 방 마스터로 해석됐고(해석 불가 0건),
이미 라벨이 있던 행은 마스터와 **전부 일치**했다(불일치 0건).

| 상태 | 건수 | 처리 |
| --- | --- | --- |
| 구행만 있음(짝 없음) | 469 | 건물명·호수·복합키를 제자리로 **갱신** |
| 신행만 있음 | 28 | 그대로 |
| 구·신행 한 쌍(중복) | 88 | 구행 **삭제** |

삭제 전에 `external_reviews` 2건이 그 구행을 가리키고 있었다. FK 가 `SET NULL` 이라 그냥 지우면
**리뷰의 예약 연결이 조용히 끊긴다.** 살아남는 신행으로 먼저 옮기고 지웠다.

되돌리기용 스냅샷: `_backup_ari_reservations_20260911` (673행, 정리 직전 상태).
**2026-12-24 운영에서 삭제** — 지우기 전 대조: 585행은 같은 id 로, 정리한 중복 88행은 같은 예약번호로 모두 `reservations` 에 남아 있었다.

검증 결과 — 585행 / `(unknown)` 0건 / `343112` 0건 / 중복키 0건 / 쓰인 객실 26종 = 마스터 26종 /
다른 건물 8곳 그대로.

### 남기는 교훈

1. **Supabase 조회에 상한을 안 주면 1,000행이다.** 전량을 훑는 배치·복구·집계는 페이지네이션을
   반드시 넣는다. 지금 행이 적어도 나중에 넘는다.
2. **요청 범위를 넘겨 실행하지 않는다.** 「이 건물만」이라는 요청에 전 기간 예약 백필을 돌린 것이
   중복의 직접 원인이었다.
3. **`processed` 가 정확히 1,000 이면 상한에 걸린 것이다.** 복구는 본 행 수를 이미 보고하고
   있었지만(`processed`), 1,000 이라는 숫자가 그럴듯해 보여 아무도 의심하지 않았다. 배치 결과에서
   딱 떨어지는 1,000·10,000 은 「그만큼 있었다」가 아니라 「거기서 잘렸다」로 먼저 읽는다.
4. **중복 행을 지우기 전에 그 행을 가리키는 것부터 옮긴다.** `external_reviews.reservation_id`
   FK 는 `SET NULL` 이라, 지우는 쪽은 성공으로 끝나고 리뷰 연결만 조용히 끊긴다. 복구 함수도
   같은 결함이 있어 같은 날 함께 고쳤다(옮기기 실패 시 삭제를 건너뛴다).

---

## 2026-09-11 캘린더 블락(차단)을 가져온다 — 예약이 아니라 인벤토리다

### 왜 지금까지 안 보였나

Beds24 캘린더에서 객실을 막으면 채널 판매가 멈춘다. 그런데 그 표현은 **예약이 아니다.**

    GET /inventory/rooms/calendar?propertyId=343112&includeNumAvail=true&includeOverride=true

    {"roomId":708665,"name":"O202","calendar":[
      {"from":"2026-09-23","to":"2026-09-26","numAvail":0,"override":"blackout"}
    ]}

명세(`https://beds24.com/api/v2/apiV2.yaml`)의 `override` enum:
`none | blackout | exception | noCheckIn | noCheckOut | noCheckInOrCheckOut`.

Beds24 에는 `status: "black"` 예약으로 막는 길도 있고 `/bookings` 기본 조회에 그 상태가 포함되지만,
**이 계정은 쓰지 않는다**(전 기간 조회 0건). 그래서 블락은 `/bookings` 로 절대 들어오지 않았고,
웹훅도 예약 이벤트만 보내므로 **이 경로가 유일한 입구다.** 예약처럼 「웹훅이 주 경로, 정합성은
안전망」이 아니라, 여기서 안 가져오면 영영 안 들어온다.

### `numAvail` 로 판별하면 안 된다

같은 응답의 `numAvail: 0` 은 「팔 수 없음」이라 **예약이 차 있어도 0** 이다. 실측(2026-09-11,
O103 9월): 빈 밤 15·23·24 만 `numAvail: 1` 이고 나머지는 전부 예약분이었다. 판별은
`override === "blackout"` 하나로만 한다.

### 「판매 미오픈」을 차단으로 오해하지 않기

조회 구간 끝까지 이어지는 blackout 은 차단이 아니라 **아직 판매를 안 연 기간**인 경우가 많다.
2026-09-11 실측에서 가부키초·아라키초B·오쿠보B·오쿠보C·스테이아리가 모두 `2027-03-01` 부터
같은 모양으로 잡혀 있었다(아라키초A·다카다노바바·사노·오쿠보A 는 아예 없음). 그것까지 그리면
그 달이 통째로 빗금이 되어 진짜 차단이 묻힌다.

그래서 **구간의 끝이 조회 창의 끝에 닿으면 건너뛴다**(`openEndedSkipped` 로 보고). 판매 기간을
늘리면 자연히 사라질 값이지 운영자가 알아야 할 차단이 아니다.

### 블락과 예약은 겹친다 — 정상이다

2026-09-23 O202·O203 이 그 예다. `override: blackout` 네 밤에 `channel: "direct"` 수기 예약
(「사장님 지인」)이 같이 있다. **채널 판매를 막아 두고 그 자리에 지인 예약을 넣는** 운영이다.
그래서 예약과 대조해 걸러내지 않는다 — 겹친다고 블락이 아닌 게 아니다.

### 구현

- `src/lib/beds24/room-blocks-sync.ts` — `syncBeds24RoomBlocks()`
  - 건물 목록을 먼저 받고 **건물당 캘린더 1회** 호출한다(방마다 부르면 크레딧을 낭비한다)
  - 창은 예약 백필과 동일: 당월 1일 ~ 2개월 뒤 말일 (`buildRoomBlockWindow`)
  - **창 안의 기존 행을 지우고 다시 넣는다.** 블락에는 「취소」 이벤트가 없다 — Beds24 에서 풀면
    응답에서 그냥 사라진다. upsert 만 하면 한번 생긴 블락이 영원히 남는다
  - Beds24 를 못 읽었으면(토큰·HTTP 실패) **기존 블락을 지우지 않는다.** 빈 결과와 「못 읽음」을
    구분하지 않으면 장애 한 번에 차단 표시가 통째로 사라진다
- `supabase/migrations/202609110001_room_blocks.sql` — `room_blocks` 테이블
  - 예약 테이블에 끼워 넣지 않는다. 손님도 채널도 예약번호도 없고, `reservations` 의 키는
    `<apiReference>::room::<room_label>` 라서 억지로 맞추면 합성 키를 또 만들어야 한다
    (2026-09-11 에 그 합성 키가 어긋나 같은 예약이 두 행이 된 일이 있다 — 위 절 참고)
  - `start_date`~`end_date` 는 **막힌 밤의 범위이며 양끝 포함**이다
- `POST /api/beds24/reconcile` 이 6시간마다 같이 돌린다(`.github/workflows/beds24-reconcile.yml`).
  **예약 정합성과 성패를 묶지 않는다** — 블락 실패로 워크플로가 빨간불이 되면 「예약이 안
  들어온다」는 진짜 신호가 묻힌다. 결과는 응답의 `roomBlocks` 에 따로 실린다
- 회귀 테스트: `src/lib/__tests__/room-block-window.test.ts`

첫 실행 결과(2026-09-11): 건물 9곳, 블락 2건(스테이아리 O202·O203 9/23~9/26), 미해결 방 0.

---

## 2026-09-16 정합성이 「날짜 창」에서 「바뀐 것만」으로 바뀌었다

### 창 밖은 안전망이 없었다

예약 정합성(`/api/beds24/reconcile`)은 **날짜 창**을 훑었다 — 당월 + 2개월. 그런데 **웹훅은
날짜와 무관하게 들어온다.** 그래서 창 밖 예약이 계속 쌓였다:

    2026-09-16 기준 — 3개월 창 밖 예약 223건, 가장 먼 것 2027-05-03

**그 223건은 안전망 밖이었다.** 웹훅을 한 번 놓치면 정합성 작업이 영영 못 줍는다. 2026-09-11 에
크리스마스 예약 3건(O102·O207·O210, 12/25~1/1)이 빠져 있던 것이 정확히 이 현상이다. 그때는
「창 밖이라 그렇다」고만 보고 넘어갔는데, **223건짜리 구멍이었다.**

### 창을 넓히는 대신 질문을 바꿨다

창을 12개월로 넓히는 방안을 먼저 검토했다. 그러나 훑는 양이 4배가 되고, 그래도 **창 밖은 여전히
못 본다** — 2022년 예약이 오늘 취소되면 어떤 창으로도 안 잡힌다.

Beds24 는 `modifiedFrom` 을 지원한다. **「이 시각 이후 바뀐 것만」**이다.

```
GET /bookings?modifiedFrom=2026-09-15T02:08:03
```

실측(2026-09-16):

| | |
| --- | --- |
| 24시간치 | **34건**, 요청 비용 **1** |
| 잡힌 도착일 범위 | **2026-09-15 ~ 2027-03-30** ← 3개월 창을 훌쩍 넘는다 |
| 3개월 창 방식 | 100건(첫 페이지), 요청 비용 1 |

기간 제한이 없어서 **날짜와 무관하게** 잡히고, 바뀐 게 없으면 거의 공짜다.

**취소분은 따로 불러야 한다 (2026-10-01 정정).** 처음에는 「취소도 수정이라 그대로 걸린다」고 적었는데
틀렸다. `status` 없이 `modifiedFrom` 만 주면 Beds24 는 **취소 예약을 빼고** 준다 — 같은 커서에서
974건 중 취소 0건, `&status=cancelled` 를 붙이면 319건. 그래서 웹훅을 놓친 취소(API 로 만든 예약,
referer `API` 에서 실제로 봤다 — 타카다노바바 6·7호실 2건이 우리 표에 confirmed 로 남아 있었다)는
정합성에서도 영원히 안 잡혔다.

증분 경로는 이제 두 번 묻는다(각각 페이지 끝까지):

```
GET /bookings?modifiedFrom=<커서−30분>&includeInvoiceItems=false   (활성분. 0건이면 옵션 없는 형식 한 번 더)
GET /bookings?modifiedFrom=<커서−30분>&status=cancelled             (취소분)
```

두 결과는 창 훑기와 같은 `mergeBookingRows` 로 **Beds24 자기 id** 기준으로 합치고, 같은 예약이
양쪽에 있으면 취소가 이긴다. 합친 뒤 반영은 기존 upsert 그대로 — 같은 키의 행이 `cancelled` 로 덮인다.
**어느 한쪽이라도 실패(페이지 끊김·요청 오류)하면 전체를 partial 로 보고 커서를 옮기지 않는다** —
활성분만 반영하고 커서를 옮기면 그 사이 취소가 다시 영원히 빠진다. 추가 비용은 조용한 날 요청 1회.
코드: `buildModifiedSinceUrls` / `combineModifiedSinceResults` (`reservations-backfill.ts`),
테스트 `beds24-incremental-cancelled.test.ts`.

### 동작

```
커서 있음  →  modifiedFrom = 커서 − 30분      (증분. 기본)
커서 없음  →  날짜 창 훑기                     (첫 실행·커서 손상 시 대비책)
기간 명시  →  그 기간 훑기                     (일회성 넓은 백필)
```

커서는 `beds24_sync_state.last_modified_cursor` 한 행에 있다.

**겹침 30분을 두는 이유**: 기준 시각은 우리 서버가 찍고 `modifiedTime` 은 Beds24 가 찍어 두 시계가
같지 않다. 게다가 **수집하는 중에** 수정된 예약도 있다. 딱 잘라 그 시각 이후만 보면 그런 예약이
영원히 안 잡힌다. 겹치면 같은 예약을 한두 번 더 읽을 뿐이고(유니크 키 upsert 라 안전하다),
놓치는 것보다 낫다. 채용 동기화에서 같은 이유로 같은 장치를 썼다.

**커서는 수집이 성공했을 때만 옮긴다.** 실패했는데 옮기면 그 사이의 변경을 영원히 건너뛴다 —
조용히 빠지는 종류라 제일 나쁘다. 커서는 **수집을 시작하기 전** 시각으로 잡는다(수집하는 동안
바뀐 것은 다음 번에 잡혀야 한다).

**기간을 명시한 일회성 백필은 커서를 건드리지 않는다.** 그건 과거를 메우는 작업이지 「어디까지
봤는가」를 앞당기는 작업이 아니다.

### `no_changes` 와 `no_data` 는 다르다

증분에서 **0건은 정상**이다(바뀐 게 없는 날). 창 훑기에서 0건이라야 이상 신호다. 둘을 구분하지
않으면 정상 실행이 매번 「데이터 없음」으로 보고돼 워크플로 로그가 늑대소년이 된다. 응답의
`incremental` 과 `mode: "no_changes"` 가 그 구분이다.

### Beds24 가 받는 형식

`modifiedFrom` 은 `YYYY-MM-DDTHH:MM:SS` 다. **밀리초와 `Z` 를 붙이면 거절당한다.**
회귀 테스트: `src/lib/__tests__/beds24-modified-cursor.test.ts`.

### 남은 것

창 훑기는 대비책으로만 남아 **평소에는 돌지 않는다.** 커서가 오래 멈춰 있는데 아무도 모르는
상황을 막으려면, 주기적인(예: 주 1회) 전량 훑기를 따로 두는 편이 낫다 — `last_full_sweep_at` 은
그 판단을 위해 미리 남겨 두었다.

## 2026-09-16 과거 예약 백필에서 드러난 두 가지

STAY ARI Manager 이전을 위해 2022년부터의 예약을 가져오다 발견했다
([31-stay-ari-migration-overview.md](../archive/31-stay-ari-migration-overview.md)).

### ① 이름이 지워진 예약을 통째로 버리고 있었다

2022년 구간을 받아 보니 **189건이 전부 거부됐다.** 사유는 `missing_required_fields` — 게스트
이름이 없어서였다.

원본을 보니 OTA 가 **개인정보 보관기간이 지나 이름을 지운** 상태였다:

```
{ id: 37068548, firstName: "", lastName: "",
  propertyId: 176431, arrival: "2022-12-28", departure: "2022-12-30", price: 56700 }
```

**날짜·건물·금액은 멀쩡하다.** 이름이 없다고 숙박이 없었던 것이 아니다 — 그 예약은 매출을 냈고
객실을 차지했다. 버리면 **매출과 가동률이 조용히 낮아진다.**

그래서 이름이 없으면 `(unknown)` 으로 채우고 살린다(방 이름을 못 찾을 때와 같은 표기).
정말로 못 쓰는 것 — **식별자·날짜가 없는 경우만** 버린다.

고친 뒤 같은 구간이 **189건 전부 저장**됐고, 방 이름도 전부 해석됐다(모름 0건).

### ② URL 폴백이 「0건」과 「형식이 안 통함」을 같게 봤다

창 훑기 URL 은 파라미터 이름을 몰라 **여러 형식을 차례로 시도**하고 「행이 나오면 그 형식이
맞다」고 판단했다. 그 판단에 구멍이 있다 — **0건은 「형식이 틀렸다」가 아니라 「그 기간에 예약이
없다」일 수 있다.**

2022년 1분기(실제로 0건인 구간)에서 터졌다:

```
① arrivalTo=2022-04-01&departureFrom=2022-01-01   → 0건 (정직한 답)
② from=2022-01-01&to=2022-04-01                   → Beds24 가 모르는 파라미터를 무시
                                                    → 기본 목록 1,315건
```

**엉뚱한 구간의 데이터를 그 구간의 결과로 받았다.** upsert 라 데이터가 깨지지는 않았지만,
크레딧을 낭비하고 「1분기에 1,315건」이라는 거짓 보고를 냈다.

`arrivalTo` / `departureFrom` / `arrivalFrom` 이 실제로 동작하는 것은 확인했으므로, **추측용
폴백을 없애고 형식 하나만 쓴다.** 형식이 틀리면 0건이 아니라 **오류로 드러나야** 한다.

> 증분 경로(`modifiedFrom`)는 이 함수를 쓰지 않는다 — `buildModifiedSinceUrls` 가 활성분·취소분(`status=cancelled`)을 따로 만든다.

## 2026-10-01 Group (multi-room) bookings — room move = same Beds24 id

**Incident.** Booking.com multi-room booking `5277809875` (one guest, rooms O309 + O305, 10/29→11/01) was split
by Beds24 into two bookings: master `93328947` (O309) and child `93328948` (`masterId = 93328947`, O305). Both
carry the same `apiReference`. Our storage key base is read `bookId → apiReference → … → id`, so both map to
`5277809875::room::<label>`. Four places then treated "same channel reference" as "same booking":

1. `dedupeBookingRecords()` (`booking-payload.ts`) — one response/webhook carrying both kept only the first.
2. `mergeBookingRows()` (backfill active + cancelled merge) — same collapse.
3. `deleteStaleRowsForSameBooking()` (webhook) — after upserting one room it deleted the other room's active row
   as a "stale row of a room move". Whichever webhook came last won.
4. `cancelReservationRowsByOriginalBookingId()` / `finalizeCancelledBookingConsistency()` — cancelling one room
   cancelled (or deleted) every room of the group and overwrote their `raw_payload`.

Prod had only `5277809875::room::O309`; the O305 child was missing from sales summary, occupancy, calendar bars
and cleaning.

**Rule.**

- "Same booking" = same Beds24 own id (`readBeds24OwnBookingId()`: `bookId` → `book_id` → `id`, in
  `src/lib/beds24/reservation-id.ts`). `apiReference` is a channel reference and is **not** a booking identity.
- A room move is recognized only when the row's `raw_payload` id equals the incoming booking's id. Rows without an
  id (legacy) keep the old behavior (`isSameBeds24Booking()` returns true when either side is unknown).
- Each group booking gets its own row `<base>::room::<its room label>`.
- Key collision (two different Beds24 bookings of one group on the same room label — e.g. both unresolved
  `(unknown)`, or a multi-unit room type): the plain key stays with whoever holds it; the other is stored as
  `<base>::room::<label>::bid::<beds24Id>` (`chooseStoredReservationId()`). A booking keeps its existing
  `::bid::` row even if the plain key frees up later (row id stability for reviews/tasks). Backfill resolves
  collisions deterministically: master (no `masterId`) first, then ascending Beds24 id.
  `toOriginalReservationId()` still returns `<base>` for suffixed keys; review linkers (`split("::")[0]`) and
  the ops search prefix match are unaffected.
- Unique constraint is unchanged: `unique (organization_id, source, source_reservation_id)`
  (`202605220001_reservations.sql`).

**Paths changed.** `process-webhook-booking.ts` (key choice, stale cleanup, cancel), `reservation-lookup.ts`
(`beds24BookingId` filter on every lookup/cancel/finalize), `reservations-backfill.ts` (merge by own id,
collision-aware key with a bulk exact-key owner lookup, recovery relabel no longer deletes a sibling's row —
`resolveRelabelTarget()`), `booking-payload.ts` (candidate dedupe by own id). Ops cancel
(`submitReservationCancel`) already targets one Beds24 id per row and needed no change.

**Audit / repair.** `scripts/dev/beds24-group-bookings-audit.ts` (read-only by default):

```bash
npx tsx scripts/dev/beds24-group-bookings-audit.ts            # dry run: yesterday-90d … today+365d (Tokyo)
npx tsx scripts/dev/beds24-group-bookings-audit.ts --json
npx tsx scripts/dev/beds24-group-bookings-audit.ts --apply    # DB only; re-runs the fixed backfill for the window
```

Two Beds24 list calls (active + cancelled, paginated). `--apply` never writes to Beds24; it calls
`backfillBeds24Reservations()` with an explicit window (cursor untouched). Under `tsx` the live-refresh signal
logs a `server-only` import error and is skipped — harmless.

Tests: `src/lib/__tests__/beds24-group-bookings.test.ts`.

## 2026-10-07 되살린 예약이 「취소」로 남던 것 · 과거 기간 다시 읽기

매출 · 가동률을 저쪽(STAY ARI)과 대조하다가(`docs/product/34-metrics-and-automation.md` 「저쪽과 숫자 대조」) 우리
DB 쪽 오류 세 가지가 드러났다. Beds24 원본을 직접 읽어 확인했고 **28건 모두 저쪽 · Beds24 가 맞고 우리가 틀렸다.**

### 1. 취소했다가 되살린 예약 — `cancelTime` 이 남는다

Beds24 는 예약을 취소했다가 다시 살려도 **`cancelTime` 을 지우지 않는다**(`status: "confirmed"` + `cancelTime` 있음 —
실측 7건: 86444948 가부키초 502 · 91904176 STAY ARI O308 · 아라키초B 4건 · 가부키초 603). 예전
`resolveReservationStatusFromBeds24Record()` 는 `cancelTime` 이 있으면 무조건 `cancelled` 로 적어서 그 예약이 판매
캘린더 · 청소 · 매출에서 빠졌다.

**규칙(2026-10-07)**: 명시적 상태(`status` · `statusText` …)가 **살아 있는 값**(`confirmed` · `new` · `request` ·
`inquiry` · `black` · 1~5)이면 그대로 따른다. `cancelTime` · 취소 `subStatus` 는 **상태 값이 없을 때만**(드문 취소
웹훅) 취소 신호다. 상태가 `cancelled`/`0` 이면 취소, `subStatus` 노쇼는 상태가 살아 있어도 노쇼. 테스트
`src/lib/__tests__/beds24-reservation-status.test.ts`. 웹훅 · 백필 · 증분이 모두 이 함수를 쓴다.

### 2. 묶음 예약 · 금액 빈칸 — 2026-10-01 이전 코드가 남긴 것

10/01 에 묶음(다객실) 예약 분리를 고쳤지만(`ded671a`) 과거 기간은 그때 앞뒤 1년만 다시 읽었다. 그 밖(2024-10 ~
2026-07)에 **행이 없는 확정 예약**(같은 채널 번호를 쓰는 묶음 · 이어진 번호)과 **금액이 빈 행**(묶음 분리 때
최소 원본만 들어간 것)이 남아 있었다.

**복구**: 고친 백필(`backfillBeds24Reservations`, 기간 명시 — 증분 커서는 안 건드린다)을 **2024-07 ~ 2027-11 을 두 달씩**
돌렸다(Beds24 읽기만, 한 번에 50쪽 상한 안 — 감사 스크립트를 2년 넘게 한 번에 돌리면 활성 50쪽에서 잘린다).
행 13,070 → 13,797.

### 3. 유령 행 7개 — 지웠다

같은 Beds24 예약이 두 행이던 것. 2026-05-26 출처 이름 정규화(`isuhyun123` → `Isuhyun123`)로 키가 바뀌어 **옛 소문자
출처 행 6개**가 갱신되지 않고 남았고(금액 빈칸), Airbnb 예약 하나(HMFEXK29BF)가 아라키초A 202 → 아라키초B 302 로
옮겼는데 **옛 방 행**이 남았다. 각 행마다 같은 Beds24 id 의 최신 행이 있는지 · 할 일/불만/수리/분실물/메모/리뷰
연결이 0 인지 확인하고 지웠다(원본 행은 작업 폴더에 백업).

결과: 2024-07 ~ 2026-09 확정 예약 약 11,000건이 저쪽 · Beds24 와 **상태 · 날짜 · 금액 · 방까지 같다.**

---

## 2026-10-20 기존 건물에 새 객실 넣기 (아라키초A 601)

Beds24 에 객실을 새로 만들어도 Foldy `rooms` 에는 **첫 예약 웹훅이 올 때까지 생기지 않는다.**
최소 숙박 동기화(`syncBeds24InventoryMinimumStay`)는 **이미 있는 방만** 고치기 때문이다.

~~**방 마스터 백필(`backfill-room-master`)은 쓰지 않는다** — `/properties` 의 `minStay`(기본값 1)를 그 건물
모든 방에 써서, 캘린더 최소 숙박 50박 이상으로 꺼 둔 방들이 잠깐 「사용」으로 뒤집힌다(아라키초A 는 11개).~~

> **2026-12-01: 원인 4곳 고침 · 백필 다시 써도 됨(회사 지정 필수).** 아래 「2026-12-01 최소숙박 덮어쓰기 4곳」 참고.
> `?organizationId=<uuid>&propertyId=<건물>` 로 그 건물만 돌리면 새 방은 비움 · active 로 들어가고, 새 방이 생긴 건물마다 캘린더 동기화를
> **건물별 10분 락 아래에서** 한 번 돈다. 락이 잡혀 있거나 캘린더가 실패하면 응답 `calendarFollowUp` 에 사유가 남는다(아래 표 e).

순서:

1. Beds24 에서 쌍(`601` / `601_2`)을 다른 층처럼 맞춘다 — 안 팔 쪽은 캘린더 최소 숙박 50박 이상,
   그쪽 가격은 파는 쪽에 연결(`priceRules.priceLinking`).
2. `rooms` 에 두 행만 넣는다 — `room_label` · `name` · `external_room_id` · `external_price_source_room_id`
   (자기 자신에 연결된 쪽은 `null`) · `external_provider = 'beds24'`.
3. 최소 숙박 · 상태를 캘린더 값으로 맞춘다(50박 이상 → `inactive`).
4. 요금 백필(`POST /api/dev/beds24/backfill-rates`, Beds24 는 읽기만)로 `room_daily_rates` 12개월을 채운다.

601 은 다른 층과 방향이 반대다 — 다른 층은 `602`(끔) 가 가격 원본이고 `602_2` 를 파는데, 601 은 `601` 을 팔고
(2박 · 가격 원본) `601_2` 를 끈다(99박 · 가격은 `601` 을 따름). 두 방향 모두 같은 규칙(50박 이상 = 끔)으로 돈다.
결과: 601 한 줄, 요금 366일(2026-10-20 ~ 2027-10-20). 도어 비밀번호(`property-map-links.ts`)는 아직 없다.

## 2026-12-01 최소숙박 덮어쓰기 4곳 — 주인은 캘린더 하나

규칙: **최소숙박 · 상태(50박 이상 = `inactive`)의 주인은 캘린더 동기화(`inventory-sync.ts`) 하나다.** 방 마스터 ·
웹훅 방 동기화는 방의 존재 · 이름 · 소속 · 가격 연결만 맞춘다. 덮어쓰던 곳 4곳(+1)을 고쳤다(마이그레이션 없음).

| # | 어디 | 예전 | 지금 |
| --- | --- | --- | --- |
| a | `inventory-sync.ts` `fetchInventoryMinimumStays` · `planInventoryRoomUpdates` | 캘린더가 실패하면 `/properties` 기본값(1)으로 **저장값을 덮음** → 50/99박 은퇴 유닛이 1박 · active 로 | 결과에 출처 `source: "calendar" \| "room_default"`. `room_default` 면 **최소숙박이 비어 있는 행만** 채우고(`is null` 조건으로 쓰기), 값이 있는 방은 건너뛰어 `skippedBecauseDefault` 로 세고 경고 로그 |
| b | `room-sync.ts` `upsertRoom` 새 방 | 스냅숏 minStay(1)로 넣음 | `buildNewRoomInsert()`(`room-identity.ts`) — **비움 · active**. 새 방이 생긴 건물만 `syncBeds24InventoryMinimumStay` 1회 |
| b' | `room-sync.ts` `upsertRoom` 방 번호 없는 방(라벨 upsert) | 라벨이 겹치면 minStay · status 를 덮음(웹훅의 null → 비활성 방이 active) | 최소숙박 · 상태 칸을 보내지 않음 — 있는 방은 저장값 유지, 새 방은 DB 기본값(비움 · active) |
| c | `room-sync.ts` `syncBeds24PropertyRoomSnapshotForOrganization` 보고 숫자 | 스냅숏 minStay 로 활성/비활성을 셈(은퇴 유닛도 「활성」) | 동기화가 끝난 뒤 **저장된 `rooms.status`** 로 셈. 웹훅 `roomStatus` 도 저장값 |
| d | `properties-room-master-sync.ts` `backfillBeds24RoomMaster` | 회사를 안 주면 **활성 회사 전부**에 같은 Beds24 방을 씀 | `organizationId` 필수(없으면 Beds24 를 부르기 전에 throw). dev 라우트 400 `organization_id_required`, 스크립트 회사 인자 필수(값은 퍼센트 인코딩) |
| e | 새 방 뒤 캘린더 후속 동기화 | 결과를 버림 · 락 없이 호출 | 웹훅과 **같은 건물별 10분 락**(`inventoryWebhookSyncLockName`, 잡은 쪽 `beds24-room-master`)을 잡고 돈다. 결과는 `calendarFollowUp: {externalPropertyId, status, reason}[]` — `synced` · `default_only`(캘린더 실패 → 비어 있던 방만 `/properties` 기본값, **다음 캘린더 동기화가 성공하면 바로잡힘** — 단 락은 실패해도 10분 만료까지 남으므로, 그 사이 웹훅은 캘린더를 다시 읽지 않고 최대 10분 뒤 차례에 바로잡힌다) · `skipped`(락이 잡혀 있으면 `inventory:lock-held`, 캘린더를 부르지 않음 — 새 방은 비움 · active 로 다음 차례까지) · `failed`. `synced` 가 아니면 경고 로그. 보고 숫자는 처리한 방 id 를 겹침 없이 모아 100개씩 읽어 센다 |

**웹훅으로 처음 생긴 방**도 비움 · active 로 들어가고, 값은 그 건물의 **다음 (10분 간격) 캘린더 동기화**가 채운다 — 즉시 채워진다는 보장은 없다.

테스트: `beds24-inventory-room-updates.test.ts`(room_default 3개) · `beds24-room-insert-shape.test.ts` ·
`beds24-room-master-target.test.ts`(회사 필수 · 저장값으로 세기 · 새 방 → 캘린더 1회 · 라벨 방 보존 · 예외 → failed · 같은 방 두 번) ·
`beds24-minstay-real-paths.test.ts`(진짜 `syncBeds24InventoryMinimumStay` 를 가짜 DB 위에서: 기본값은 빈 방만 · 99박 보존, 새 방 → 락 → 캘린더 99박 · 락 잡힘 → skipped · 캘린더 실패 → default_only).

## 2026-11-18 크레딧 사용 기록 — 누가 · 어디에 · 얼마

Beds24 V2 크레딧은 **계정 단위 5분 창**(한도 200 — `x-five-min-limit` 헤더는 실측상 오지 않아 고정값)이고, 판매 캘린더 ·
요금 동기화 · 리뷰 수집 · 손님 메시지가 모두 같은 통을 쓴다. 지금까지는 마지막 값 하나(`beds24_sync_locks` 의 `account_credit`)뿐이라
「누가 다 썼나」를 알 수 없었다. 이제 **모든 Beds24 호출이 한 줄씩** 남긴다(`beds24_credit_usage`, 04 · 05).

### 기록 — `src/lib/beds24/credit-ledger.ts`

- **`beds24Fetch(url, init, hint)` 가 Beds24 를 부르는 유일한 fetch** 다. 동작은 `fetch` 그대로(응답 · 예외 그대로, 본문 안 읽음),
  그 사이에 기록만 더한다. **기록은 절대 던지지 않는다.** 호출마다 두 쓰기를 **바로 시작**하고, 둘 다 중단 시한 4초
  (`BEDS24_CREDIT_WRITE_TIMEOUT_MS` — supabase-js `abortSignal` + 같은 시한의 race)를 건 뒤 **그 호출이 속한 요청의 `after()`** 에 건다
  (요청 밖 — 스크립트 · 테스트 — 이면 이미 돌고 있는 promise 그대로). **요청 사이에 공유되는 상태는 없다**(앱 안 줄 · 버퍼 없음) — 순서는 DB 함수가 지킨다.
  - **계정 남은 값(`account_credit`) — 늦으면 안 된다.** 응답은 그 쓰기를 **최대 1초**(`BEDS24_ACCOUNT_CREDIT_WAIT_MS`) 기다린다.
    1초 근거: 부른 쪽 시간 제한 중 가장 짧은 것(웹훅 전달 10초 · 예약 되읽기 10초 · 예약 쓰기/옮기기 20초)의 10분의 1. 평소 RPC 한 번은
    수십 ms 라 거의 항상 안에 들어와 다음 읽기(`reconcile.ts` · `backfill.ts` · `channel-overview-server.ts`)가 방금 값을 보고,
    DB 가 막혀도 호출당 1초 넘게 사람 화면 · 방 잠금(90초) · 워커 예산을 먹지 않는다 — Beds24 가 이미 받은 예약을 우리 쪽이 시간 초과로
    실패 처리하는 일(중복 예약 위험)을 막는 선.
  - **사용 줄(`beds24_credit_usage`) — 늦어도 되지만 사라지면 안 된다.** 기다리지 않는다. 호출마다 자기 한 줄을 insert(`called_at` 은 호출 시각이라
    도착 순서는 상관없다). 묶음 · 모으기를 두지 않는 이유: 호출 수는 계정 한도(5분 200)에 묶여 한 요청의 동시 insert 가 많아야 수십~수백이고,
    호출 때 바로 시작하니 응답 끝에 한꺼번에 몰리지도 않는다. 줄마다 따로라 한 줄의 오류가 다른 줄을 잃게 하지 않는다.
  - 한 쓰기가 멈춰도 다른 호출 · 다른 요청의 기록은 막히지 않고, `after()` 가 maxDuration 까지 붙잡히지 않는다(4초 시한). 시한을 넘긴 기록은 버리고 로그만.
  - 한계: DB 가 연달아 막히면 호출마다 최대 1초가 쌓인다(호출 많은 루프 · 백필). 전역 차단기 없이는 막을 수 없어 그대로 둔다 — 이런 상황은 Beds24 쓰기 자체도 DB 저장에서 실패하는 장애라 따로 드러난다.
  - 같은 실행 안의 크레딧 판단은 여전히 응답 헤더를 직접 읽는다(`account_credit` 은 실행 시작에 한 번만 읽는다 — 손님 메시지 백필 preflight · 보정 조회).
- `account_credit` 쓰기는 DB 함수 `beds24_record_account_credit`(plpgsql, 줄 잠금 뒤 판정)이 정한다. 함수가 아직 없으면(마이그레이션 적용 전) 예전처럼 마지막 값이 이긴다.
  리셋 헤더가 없던 값은 앱이 만료를 「5분 뒤」로 채우고 `metadata.expiresEstimated = true` 로 표시한다(**추정**).
  **판정은 한 곳 — 관계(I, E) = 옛 창 · 같은 창 · 새 창**(`202611180004`, **운영 적용 2026-11-18**). E = 있는 줄, I = 들어온 값,
  「살아 있음」= `expires_at > now()`. 추정 값의 호출 시각 = 만료 − 300초, 진짜 창은 [만료 − 300초, 만료), 시계 여유 30초:

  | E | I | 관계 |
  | --- | --- | --- |
  | 진짜 | 진짜 | I 만료 < E 만료 − 30초 → 옛 창 · > E 만료 + 30초 → 새 창 · 그 사이 → 같은 창 |
  | 진짜 | 추정 | I 추정 만료 > E 만료 + 30초 → 같은 창(E 창 시작 30초 뒤 이후에 찍힘) · 아니면 옛 창 |
  | 추정 | 진짜 | E 추정 만료 > I 만료 + 30초 → 같은 창 · 아니면 새 창(E 가 앞 창) |
  | 추정 | 추정 | 가를 근거 없음 → 같은 창으로 다룬다(한계 ①) |

  한 규칙: 「진짜 창이 시작하고 30초 안에 찍힌 추정 값은 앞 창 값으로 본다」 — 두 방향이 같은 경계를 쓴다. 그 관계로 위에서부터:

  | # | 상황 | 결과 |
  | --- | --- | --- |
  | 1 | E 없음 | 쓴다(insert) |
  | 2 | E 지남 | 쓴다 — 통째로 I(지난 줄은 읽을 때 어차피 「없음」) |
  | 3 | E 살아 있음 · I 이미 지남(진짜 · 추정 모두) | **안 쓴다** — 그 창은 끝났다 |
  | 4 | 옛 창 | **안 쓴다** |
  | 5 | 새 창 | 쓴다 — 통째로 I(I 남은 값이 비어 있어도 — 앞 창 남은 값은 이 창에 맞지 않아 비운다, 화면은 「모름」) |
  | 6 | 같은 창 | 남은 값 = 작은 쪽(한쪽만 숫자면 그 값 — 빈 값은 같은 창 값을 지우지 않는다). 만료 · `resetsAt` · 추정 표시 = 진짜 쪽(둘 다 진짜 → I · 추정 E 와 진짜 I → I · 진짜 E 와 추정 I → E — 추정 만료는 진짜 창을 늘리지 않는다). 둘 다 추정 → **남기는 남은 값을 찍은 호출의 추정 만료**(만료가 판정 기준 시각이라 남은 값과 같은 호출이어야 이어 오는 진짜 값의 창을 맞게 가른다 — `least(E, I)` 는 더 이른 호출이 더 큰 값일 때 남은 값과 무관한 시각을 남긴다). I 에 없는 칸(`limit` 등)은 E 것을 남긴다. 바뀌는 것이 없으면(I 남은 값이 E 이하인 숫자가 아니고, 「추정 E · 진짜 I」도 아니면) **안 쓴다** |

  숫자 꺼내기는 `case when jsonb_typeof(...) = 'number'` 안에서만 한다.
  고친 까닭: 0003 은 줄마다 방향 한쪽씩 판정해 창이 다른 값이 「같은 창의 작은 값」으로 끼어드는 길이 셋 있었다 —
  (a) 옛 창 끝의 추정 E → 새 창 진짜 I(E 의 낮은 값을 남김), (b) 진짜 E(새 창) ← 늦게 온 옛 창 끝의 추정 I, (c) 진짜 E ← 이미 지난 추정 I.
  셋 다 그 뒤 같은 창의 진짜 값이 「더 큰 값」으로 버려져 **새 창 5분 내내 남은 값이 낮게 고정**됐다.
  남는 한계(원리상 — 헤더 없는 값에는 창을 가를 근거가 없다):
  - ① 추정끼리: 옛 창 끝의 추정 낮은 값(예: 3) 뒤에 새 창의 추정 값(190)만 오면 같은 창의 더 큰 값으로 버려져, **그 낮은 값을 찍은 호출 + 300초까지 최대 5분 남은 값이 낮게 고정**된다.
    그 사이 새 창의 진짜 값이 하나라도 오면 바로 풀린다(남긴 값의 호출이 새 창 시작 전이라 「새 창」으로 갈린다). 같은 창으로 보였다가 늦게 온 옛 창 끝 추정이
    더 작으면 그 값과 그 호출의 만료를 함께 남기므로, 이어 오는 진짜 값이 역시 「새 창」으로 풀어 준다.
  - ② 진짜 창 시작 30초 안에 찍힌 추정 값은 앞 창으로 본다: 진짜 E 뒤에 오면 버려지고(같은 창의 더 낮은 값이었다면 놓친다 — 보호가 한 호출만큼 늦다),
    추정 E 뒤에 같은 창 진짜 I 가 오면 통째로 바뀌어 남은 값이 잠깐 올라가거나 비워진다. 다음 진짜 값이 바로 고친다. 쿨다운은 429 · 저잔량 응답에서 호출부가 따로 켠다.
  - ③ 추정끼리 같은 창에서 더 작은 값이 더 늦은 호출이면 살아 있는 시간이 그 호출 + 300초로 늘어난다 — 그 값 자체의 추정 만료라 새로 들어온 추정과 같은 대우다. 진짜 E 의 만료는 추정이 늘리지 않는다.
  - ④ 같은 창 진짜끼리 둘 다 남은 값이 없으면 쓰지 않는다(바뀌는 것이 만료 30초 안쪽뿐).
  확인: PGlite(Postgres 17 WASM)에 0003 + 0004(두 번) 를 적용해 상황표 88개 통과 — 조합 격자(E 진짜/추정 × I 진짜/추정 × E 살아 있음/지남, 경계 ±30 · ±31초),
  위 (a)(b)(c) 와 이어지는 같은 창 값 순서, 한계 ①②④ 의 실제 결과, 추정끼리 이어진 뒤 진짜(도착 순서 양쪽 · 3개 이상) · limit 유지, RLS · 권한 · 창 집계 순서. 같은 스크립트가 0003 만으로는 실패(재현).
- 한계 — 늦음: 계정 값 쓰기가 1초를 넘기면 응답이 먼저 가므로, 보호(쿨다운 · 남은 값 판단)가 **최대 한 호출만큼** 늦을 수 있다. 4초 시한에 끊긴 쓰기는
  버려져, **다음 호출이 쓸 때까지** 반영되지 않는다.
- 한계 — 배포 순서: **마이그레이션(`202611180003`)을 먼저** 적용한다(운영 적용 2026-11-18). `202611180004` 는 함수 몸 · 정책 · 정렬만 바꿔 인자 · 반환 칸이 같으므로 앱 코드와 순서가 묶이지 않는다 — 다만 나눠 읽기(`.range()`)는 0004 의 전체 순서가 있어야 페이지가 겹치거나 빠지지 않으니 그 코드보다 먼저 적용한다. 코드가 먼저 나가면 RPC 가 없어(PGRST202) 대체 경로 — 예전처럼 마지막 값이 이기는 upsert — 로 돈다.
- 사람 id 가 FK 에 막히면(23503 — 방금 지워진 사람) id 만 비우고 한 번 더 넣는다. 이름 사본은 남는다.
- 남기는 것: 숫자 헤더 3개(`x-request-cost` · `x-five-min-limit-remaining` · `x-five-min-limit-resets-in` → `resets_at`)와 상태 코드뿐.
  토큰 · 헤더 원문 · 요청 본문은 남기지 않는다. 헤더 없는 응답(실패 · 일부 429)은 비용 null, 네트워크 오류는 상태 코드도 null.
  **빈 헤더(빈 문자열 · 공백만)도 「없음」(null)** 이다 — `Number("") === 0` 이라 예전엔 「남은 값 0」으로 읽혀 낮은 크레딧 판정을 잘못 켤 수 있었다
  (`readNumericHeader`, `src/lib/beds24/credits.ts`). 새 이름이 비었으면 옛 이름을 본다. 모든 호출부가 null 을 「헤더 없음」으로 이미 다룬다.
- **누가**: 호출 지점이 아니라 바깥 범위(`withBeds24CreditScope`, AsyncLocalStorage)가 정한다. 범위 안의 모든 호출(토큰 갱신 · 되읽기 포함)이 그 사람 몫.
  - 사람: 판매 캘린더 차단(되돌리기 포함) · 수기 예약 만들기/고치기/옮기기/취소(`src/actions/ops-calendar.ts`), 손님 메시지 「지금 확인」 · 이력 가져오기(`guest-messages-settings.ts` · `guest-messages-backfill.ts`),
    리뷰 「지금 수집」(`review-sync-actions.ts`), **판매 캘린더를 열 때 낡은 창 당기기**(`scheduleOpsCalendarOpenRefresh` — 연 사람).
  - 요금 작업 워커(`runNextPriceJob`): **작업을 요청한 사람**(`requested_by`) — 크론이 보냈든 「지금 보내기」를 눌렀든.
  - 손님 메시지 보내기(outbox): 한 번의 묶음이 한 직원의 답장만이면 그 직원, 아니면 자동(`guest_messages_outbox`). 이름 읽기가 실패해도 자동으로 남긴다(던지지 않음).
  - 그 밖(크론 · 웹훅 · 백필 · 안전망)은 `{ kind: "auto", job }`. **자동 범위의 job(크론 · 워커 입구)이 호출 지점 job 보다 이긴다** — 요금 작업 크론은 `price_job`,
    발송은 `guest_messages_outbox` 로 남는다. 범위가 없을 때만 호출 지점 힌트(`rates_sync` · `reviews_sync` · `reservations_sync` · `room_blocks_sync` · `room_master_sync` · `guest_messages_reconcile` …).
  - Beds24 를 부르는 서버 액션 · 화면 전체를 훑어 확인(2026-11-18): 위 목록 밖에서 Beds24 를 부르는 사람 경로는 없다.
    `loadReservationMoveTargets` · `loadReservationMoveMonth` · `loadRoomAvailability` 는 우리 표만 읽는다. 가격 · 최소숙박은 큐 → 워커(요청한 사람), 답장은 큐 → outbox.
- **어디에**: 호출 지점 힌트 > 범위 > URL 짐작. 기능 10개는 `BEDS24_CREDIT_FEATURES`(`credit-usage-types.ts`).
- 조직: 힌트 > 범위. 조직을 정할 수 없는 계정 전체 작업(토큰 갱신 · 전 조직 크론)은 null.
- 손님 메시지 쪽은 주입형 fetch 구조 그대로 — 기본 `fetchImpl` 을 `createBeds24LedgerFetch(hint)` 로 바꿨다(테스트 주입은 그대로).
  `createBeds24LedgerFetch` 는 문자열 · URL 입력만 쓴다 — `Request` 를 넘기면 url 만 쓰고 method · headers · body 는 버린다(지금 호출부는 모두 문자열 URL + init).
  `recordGuestMessageCredit` 의 `account_credit` 중복 기록은 뺐다(채널 사본 · 저잔량 쿨다운은 그대로).
- 기록하지 않는 것: `webhook-forward.ts`(우리 쪽 전달, Beds24 API 아님) · 손님 메시지 사진 복사(`media-copy-server.ts`, 파일 URL) · `scripts/dev/*`(로컬 스크립트).

### 읽기 — `credit-usage-read.ts` · `credit-usage-model.ts` · 액션 `src/actions/beds24-credit.ts`

- 액션 `loadBeds24CreditSummary()` · `loadBeds24CreditDetail(range)` — `canViewBeds24Credit`(`src/lib/beds24/credit-access.ts`: 조직 있음 · `ops_admin.access` · 관리 웹)
  만, 아니면 `forbidden`(redirect 없음, 플랫폼 계정 포함). PC 상단 게이지(`src/app/admin/layout.tsx`)도 같은 함수로 켠다. 조직은 세션에서만.
  Beds24 를 부르지 않는다(우리 기록만).
- 창 묶기는 DB 함수 `beds24_credit_usage_windows`(service role 전용): `resets_at` 이 60초 넘게 벌어지면 새 창, 헤더 없는 줄은 호출 시각이 드는 창에 붙인다.
  읽는 줄 = **이 조직 줄 + 조직 없는 줄**. 범위 시작에 걸친 창은 통째로 센다(반쪽만 세면 「밖」이 부푼다).
  결과 순서는 묶음 키 전부(창 · `actor_kind` · `actor_user_id` · `actor_job` · `feature`, `202611180004`) — 나눠 읽어도 줄이 겹치거나 빠지지 않는다.
  한계: 이웃 창의 `resets_at` 이 60초 이하로만 벌어지면 두 창이 합쳐진다 — 지금 헤더로는 일어나지 않는다.
  **페이지로 끝까지 읽는다**(`readAllPages`, `src/lib/supabase/read-all-pages.ts` — 1,000줄씩). PostgREST 는 1,000줄에서 오류 없이 자르고
  줄이 옛 창부터라, 한 번만 읽으면 **지금 창 · 헤더 없는 줄부터** 빠져 7일 · 오늘 합계 · 누가 · 어디에가 적게 나오고 지금 창 사용량이 통째로
  「Foldy 밖」으로 잡혔다(상세는 범위와 상관없이 도쿄 오늘 0시부터 읽어 5분 · 1시간 범위도 해당). 상한 5만 줄(`BEDS24_CREDIT_WINDOW_MAX_ROWS`)을
  **넘는 줄이 실제로 있으면**(상한 자리에서 한 줄 더 물어 본다) 자르지 않고 오류를 던진다 — 정확히 5만 줄이면 정상이다. 페이지 경계가 흔들리지 않게 바깥 요청에도 함수 안 정렬과 같은 순서(`window_resets_at` nulls last · `actor_kind` ·
  `actor_user_id` nulls last · `actor_job` nulls last · `feature` — group by 키 전부, `202611180004`)를 `.order()` 로 건다. 페이지마다 새로 집계하므로 그 사이
  새 묶음이 앞에 끼면 같은 키 줄이 두 장에 겹쳐 올 수 있어, 묶음 키로 한 줄만 남긴다(뒤 장 값).
  **모든 장이 같은 범위를 본다** — 범위 끝(`p_to`)은 읽기 시각 하나다. 예전 `+60초`는 근거 기록이 없었고(시계 차이 대비로 보임), 읽는 사이
  시작된 호출이 장 사이에 끼어 지금 창의 키(`resets_at` 최댓값)를 바꿨다 → 앞 장 옛 키 · 뒷 장 새 키로 한 창이 둘로 갈라져 쓴 양 · 「Foldy 밖」이 부풀었다.
  끝을 고정해도 그 전 시각으로 찍힌 줄이 늦게 들어오는 틈(사용 줄 insert 는 `after()`, 서버 시계 차이)은 남아서, 읽은 뒤 **60초 안의 창 키는 가장 큰 키로 합친다**
  (한 결과 안에서 다른 창의 키는 60초 넘게 떨어져 있어 — 위 창 가르기 기준과 같다 — 정상 결과는 바뀌지 않는다).
  남는 한계: 장 사이에 늦게 들어온 줄 때문에 앞 장에 들어갈 줄이 밀려 뒷 장 범위 밖으로 빠지거나 장마다 다른 시점의 값이 섞이는 것은 막지 못한다(한 번의 읽기를
  한 시점으로 고정하려면 DB 쪽 변경이 필요 — 들어온 시각 칸 또는 한 번에 다 돌려주는 함수). 다음 새로고침에 맞춰진다.
  시계가 앞선 서버가 찍은 줄은 다음 새로고침에 보인다. 최근 호출 목록은 한 장씩 읽어(아래) 해당 없음.
- **최근 호출 목록(2026-11-18)** — `getBeds24CreditCalls(org, { range, filter, cursor })`(`credit-usage-read.ts`) · 공용 액션 `loadBeds24CreditCalls`
  (권한 · 조직은 상세와 같음). 기간 시작부터 `called_at desc, id desc` 로 51줄을 물어 50줄 + 「더 있음」(개수는 세지 않음). 상세(`recentCalls`)는 거르기 없는 첫 장.
  커서는 DB 가 준 `called_at` 문자열 그대로(µs 포함 — ms 로 줄이면 같은 ms 줄이 빠진다) + `id`, 조건은 조직 조건과 한 `or` 안의 `and` 로
  `called_at < X or (called_at = X and id < Y)`. 커서 · 거르기 값은 PostgREST 필터 글자에 들어가서 모양을 엄격히 본다(`isBeds24CreditCursor` ·
  `isBeds24CreditCallFilter`, `credit-usage-model.ts`) — 틀리면 `invalid`. 거르기: 사람 `actor_user_id = id`, 자동 작업 `actor_user_id is null`(누가 집계와 같은 기준), 기능 `feature = x`.
  **새 색인 없음** — `called_at desc` 색인을 위에서부터 훑고 id 는 같은 시각끼리만 정렬한다. 기록이 30일 보관이고 하루 수천 줄이라(실측 7일 463줄, 2026-11-18)
  드문 기능 · 사람으로 걸러도 7일치 훑기가 가볍다. 사람 거르기는 `actor_user_id` 부분 색인도 있다.
  색인은 `called_at` 하나만 — 줄 대부분이 한 조직 + 조직 없음이라 조직 색인은 거르지 못한다(실측 21만 줄에서도 플래너가 안 씀).
- 계산(순수 함수, `credit-usage-model.ts`):
  - 한 창 사용량 = 한도 − 그 창의 가장 낮은 남은 값. **Foldy 밖** = 그 값 − 우리 비용(0 아래로 안 감, 0 이면 줄 없음) — 다른 조직 · Beds24 화면 · 다른 앱.
  - 남은 값을 모르는 창(헤더 없는 줄만)은 우리 비용만.
  - 게이지: 쿨다운이면 「쉬는 중」, **리셋 시각이 지났으면 가득(200)**, 기록이 없으면 「모름」. 50 아래 주의 · 10 아래 쉬는 중.
  - 지금 창(요약 팝오버 · 상세의 마지막 막대 · 「5분」 범위의 합계 · 누가): 이 조직 기록에 지금 창이 없어도 계정 값이 유효하면(리셋 전)
    `한도 − 남은 값` 을 「Foldy 밖」으로 둔 창 하나를 더한다 — 한 함수(`withAccountCurrentWindow`)라 세 곳이 늘 같은 값이다.
    계정 값이 지났으면 0. 지난 막대 · 1시간 · 오늘 · 7일은 기록만 쓴다.
    한계: 기록을 켠 직후 첫 창은 켜기 전에 우리가 쓴 몫도 「Foldy 밖」으로 보인다(기록이 없어 나눌 수 없다).
  - 막대: 최근 1시간 5분 칸 12개. 칸 기준은 **지금 창의 시작**(리셋 − 5분)에서 5분씩 거슬러 간다 — 지금 창이 늘 마지막 칸이다.
    지금 창이 없으면 시계 5분 칸. 창은 시작한 칸에(이웃 창의 시작은 5분 넘게 떨어져 한 칸에 창은 하나), 칸 값은 한도(200)에서 자른다.
  - 쉰 때: 그 창에서 429 를 받았거나 남은 값이 10 아래로 내려간 첫 시각(추정), 길이 ≈ 그때부터 리셋까지.
    헤더 없는 429(창 밖)도 쉰 때로 세고 막대는 stop — 리셋 시각을 몰라 길이는 null.
  - 기간 「오늘」 · 「7일」은 도쿄 날짜 경계(`tokyoDayStart`, 7일 = 오늘 포함).
- 보관 30일 — pg_cron `beds24-credit-usage-purge`(매일 도쿄 0:35) 가 지운다(하드 삭제).

### 토큰이 늘어나면 할 일

지금은 토큰 하나라 모든 줄이 `credential_key = 'main'` 이다. 하위 계정 · 다른 토큰으로 기능마다 크레딧을 나눠 쓰게 되면:

1. 그 토큰을 쓰는 호출 지점 힌트에 `credentialKey` 를 넘긴다(`Beds24CreditHint.credentialKey`).
2. `account_credit` 줄과 쿨다운(`api_cooldown`)은 지금 main 전용이다 — 토큰마다 줄 이름을 나눌지 정한다(기록 함수는 main 일 때만 갱신한다).
3. 읽기(`credit-usage-read.ts`)는 지금 'main' 만 읽는다. 창 계산 함수(`groupBeds24CreditWindows`)와 DB 함수는 이미 키를 받으니, 키마다 따로 계산해 화면에 토큰별 게이지를 둔다.

## 2026-11-26 웹훅 순서 · 확인 · 상한 (보안 점검)

웹훅 인증은 공유 비밀값 하나다(서명 · 시각 · nonce 없음). 그 값은 Beds24 설정 화면과 — `?secret=` 로 보내면 — 주소가 남는
로그에도 보인다. 아는 사람이 예전 배달을 다시 보내거나 취소 · 날짜 바꾸기를 지어내면 예약이 덮이고 손님 자동 안내가 다시 계획된다
(실제 Beds24 메시지가 손님에게 나갈 수 있다). 그래서 예약 하나마다 처리 전에 `src/lib/beds24/webhook-booking-guard.ts` 를 지난다.

- **순서.** 들어온 예약의 Beds24 `modifiedTime` 이 그 예약(같은 Beds24 자기 번호)의 저장된 행 `raw_payload->>modifiedTime`
  중 가장 새 값보다 **엄격히 오래됐으면** 덮지 않는다 — 결과 모드 `skipped_stale`(성공으로 셈, 응답 `stale` 수, 로그
  `skip:stale_delivery` 에 번호 · 시각만). 같은 시각(같은 배달 재전송)은 그대로 적용한다. 어느 쪽이든 시각이 없으면 판단하지 않는다.
  근거: `modifiedTime` 은 `GET /bookings` 와 웹훅이 같은 예약 객체로 싣고, 우리는 그 객체를 `raw_payload` 에 그대로 저장한다
  (예약 상세 `modifiedAt` · 자동화 취소 시각이 이미 이 값을 읽는다). 비교하는 두 값 모두 Beds24 시계다.
- **확인(되읽기).** 상태를 바꾸는 배달 — 저장된 행이 없음(새 예약), 상태(취소 · 되살림 등) · 체크인 · 체크아웃 · Beds24 방 번호가
  저장된 어느 행과도 다름, 또는 `modifiedTime` 이 지금보다 10분 넘게 미래 — 은 본문을 믿지 않고 `fetchBeds24BookingById`
  (`GET /bookings?id=`, 판매 캘린더가 쓰기 뒤 되읽기에 이미 쓰는 것, **1 크레딧** — `x-request-cost` 실측 1, 시한 5초)로 그 예약
  한 건을 읽어 **읽은 값**을 처리기에 넘긴다(응답 `verified` 수). 메시지만 온 배달처럼 상태가 그대로면 부르지 않는다(크레딧 0).
  예상 사용량: 새 예약 1건 · 취소 1건 · 날짜/방 변경 1건마다 1 크레딧(5분 200 통에서). **주기 조회는 없다.**
  - **못 읽음(사용자 결정 2026-11-26).** 429 · 시한 · 토큰 없음 · 그 밖의 Beds24 오류면 **본문을 예전처럼 적용**한다 — 새 예약 ·
    취소가 정합 작업까지 늦지 않게. 다만 그 배달의 그 예약은 **자동 안내를 계획하지 않는다**(지어낸 배달로 손님에게 메시지가 나가지
    않게). 로그 `verify_unavailable_applied`(번호만), 응답 `verifyUnavailableApplied` 수. 낡은 배달 판정은 그 전에 그대로 돈다.
  - **「확인 못 함」 표시(사용자 결정 2026-11-26, 마이그레이션 없음).** 「못 읽음」으로 적용한 행의 `raw_payload` 에
    `_foldy_unverified_at`(적용 시각, `src/lib/beds24/unverified-marker.ts`)을 남긴다. 표시된 예약은 **Beds24 에서 읽은 값으로 다시
    쓰일 때까지** 자동 안내를 계획 · 큐에 넣지 않는다. 지우는 길: Beds24 에서 읽은 값을 쓰는 경로는 모두 `raw_payload` 를 통째로
    바꾼다 — 확인된 웹훅(되읽은 값) · 매일 정합 · 백필(`reservations-backfill.ts` 일괄 upsert) · 판매 캘린더 되읽기(`ops-calendar.ts` →
    처리기) · 없는 예약 취소(저장된 값에서 표시를 지움). 합치기(`jsonb_set` · `||`)로 쓰는 곳은 없다(마이그레이션 포함 확인).
    **이어 붙임:** 확인이 필요 없는 배달(상태 · 날짜 · 방 그대로, 메시지만 온 배달 등)도 본문으로 통째로 덮으므로, 가드가 저장 행의
    표시를 읽어(`carryUnverifiedAt`) 처리기가 다시 남긴다 — Beds24 확인 없이 표시가 지워지지 않게. 그룹 예약은 Beds24 예약 번호별로
    본다(표시된 방만 빠지고 같은 묶음의 다른 방은 계획). 남는 한계: 다른 키(방 이름 바뀜 등)로 새 행이 생기면 옛 표시 행이 남아 그
    번호의 안내를 계속 막을 수 있다(더 막는 쪽, 손님에게 잘못 나가지는 않음).
  - **매일 다시 읽기(3차 감사 2026-11-26).** 증분 정합은 `modifiedFrom` 커서로 읽어 Beds24 에서 실제로 안 바뀐 예약(지어낸 배달)은
    다시 읽지 않는다 — 그대로면 표시 · 지어낸 값이 영영 남는다. 그래서 `/api/beds24/reconcile` 이 증분 · 블락 뒤에
    `recheckUnverifiedBeds24Reservations()`(`src/lib/beds24/unverified-recheck.ts`)를 돈다: Beds24 건물이 연결된 조직(또는
    `organizationId`)의 `raw_payload->>_foldy_unverified_at is not null` 행을 `coalesce(_foldy_recheck_at, _foldy_unverified_at)`
    오래된 순으로, 예약 번호(`readBeds24OwnBookingId`)로 줄여 최대 `UNVERIFIED_RECHECK_LIMIT`(20)개를 `allStatuses` 로 번호 읽기
    (1 크레딧씩, 최대 하루 20). 있으면 일반 처리기(표시 지워짐) · 엄격한 없음이면 `loadStoredCancelPayload` 로 취소 · 못 읽음이면
    그대로 다음 날. 웹훅과 같은 차단기(429 한 번 · 크레딧 10 미만이면 그만). 적용 뒤에도 같은 번호의 다른 행에 표시가 남으면 풀지
    않고 기록만(`leftoverMarked`, 그 행 값은 지어낸 것일 수 있다). 실패해도 정합 결과와 묶지 않는다(응답 `unverifiedRecheck`). 표시
    행 찾기는 인덱스 없이 조직 예약을 훑는다(하루 한 번).
    - **돌아가며 읽기(4차 감사).** 읽었는데도 표시가 남은 행(못 읽음 · 다른 키의 옛 행)에는 `raw_payload._foldy_recheck_at`(그 시각)을
      적는다 — 같은 20개가 매일 앞자리를 차지해 다른 예약이 굶지 않게. 적기 직전에 그 행을 다시 읽고 `updated_at` 이 같을 때만 쓴다
      (그사이 웹훅이 Beds24 값으로 바꾼 행을 옛 값으로 되돌리지 않게). PostgREST 는 `coalesce` 로 정렬하지 못해 「아직 안 읽은 행
      (표시 시각 순)」 · 「읽은 행(다시 읽은 시각 순)」을 따로 앞 100행씩 읽어 합친다. Beds24 값으로 쓰이면 `raw_payload` 가 통째로
      바뀌어 이 키도 지워진다. 확인 없이 이어 붙일 때(`carryUnverifiedAt`)는 이 시각을 표시 값으로 이어 붙여 순서가 앞으로 돌아가지 않는다.
    - **시간(4차 감사).** 정합 라우트(상한 60초)가 시작 시각을 잡고 예산을 `min(15초, 45초 − 지난 시간)`
      (`unverifiedRecheckBudgetMs`)으로 준다. 8초(`UNVERIFIED_RECHECK_MIN_BUDGET_MS`)가 안 남으면 아예 건너뛰고
      `stoppedReason: "skipped_time"`. 예산 안에서도 한 번 읽기 시한(5초)이 들어갈 자리가 없으면 더 읽지 않는다(`budget`).
  - **낡은 배달 판정에서 표시 행은 뺀다.** 표시 행의 `modifiedTime` 은 지어낸 것일 수 있어(미래 쪽 10분 안) 진짜 배달을 낡았다고
    막지 않게 「가장 새 시각」 비교에 쓰지 않는다.
  - **`status=inquiry` 를 받는지 기록이 없다.** 저장소 · 문서에서 실제로 확인된 것은 5개(`new · request · confirmed · cancelled ·
    black`, 위 2026-08-07) 뿐이다. 그래서 `allStatuses` 읽기가 HTTP 400 이면 `inquiry` 를 뺀 5개로 **한 번만** 다시 읽는다(최대 2
    크레딧, 시한은 둘을 합쳐 5초). 그것도 실패면 던진다 → 「못 읽음」. **다시 읽은 결과에 그 번호가 없으면 `not_found` 가 아니라
    `unexpected_response`(「못 읽음」)** — 문의를 빼고 읽었으니 「없음」이 아니라 「모름」이다. 예전에는 저장값으로 취소해서 살아 있는
    문의 예약이 취소될 수 있었다(4차 감사 버그, 웹훅 확인 · 매일 다시 읽기 둘 다). Beds24 가 모르는 상태를 400 없이 조용히
    무시하는지는 실제 호출로 확인하지 않았다.
  - **차단기.** 한 배달에서 확인 읽기가 429 를 한 번 받으면 그 배달의 나머지는 부르지 않고 위 「못 읽음」 길로 간다. 처음 확인이 필요할
    때 한 번 마지막 계정 크레딧 기록(`beds24_sync_locks` 의 `account_credit` 줄, `readBeds24AccountCredit` — 새 표 없음)을 읽어
    남은 값이 `LOW_CREDIT_THRESHOLD`(10) 미만이면 그 배달은 처음부터 부르지 않는다. 기록이 없거나 읽기 실패면 막지 않는다.
  - **확인 읽기는 모든 상태를 싣는다(재감사 2026-11-26).** `fetchBeds24BookingById(id, { allStatuses: true })` 가
    `status=new&status=request&status=confirmed&status=cancelled&status=black&status=inquiry` 를 붙인다(여러 개여도 1 크레딧 —
    위 「`status` 를 생략하면 Beds24 는 취소 예약을 뺀다」). 응답은 엄격히 읽는다: `not_found` 는 2xx · `success !== false` ·
    `data` 가 배열 · 그 안에 `id` 가 같은 행이 **없을 때만**. 그 밖의 모양은 `unexpected_response` → 「못 읽음」(본문 적용).
    그룹 예약은 여러 행이 오므로 첫 행이 아니라 번호가 같은 행을 쓴다. 판매 캘린더(`src/actions/ops-calendar.ts`)는 옵션 없이 예전 그대로.
  - **없는 예약(사용자 결정 2026-11-26).** Beds24 가 「없음」이라 하면: 그 조직에 그 Beds24 예약(같은 자기 번호)의 저장된 행이 있으면
    그 행의 **저장된 원래 값**에 `status: "cancelled"` 만 얹어(명시 상태 키는 지움, 본문 값은 쓰지 않음) 일반 처리기 → 일반 취소 경로
    (`processCancelledWebhookBooking` · 방 재고 · 청소 정합 그대로)로 취소한다. 자동 안내는 계획하지 않는다. 로그
    `verify_not_found_cancelled`. 저장된 행이 없거나 배달에 Beds24 번호가 없으면 쓰지 않고 `verify_not_found` 실패로 기록만 한다.
- **남는 위험.** 상태를 안 바꾸는 칸(이름 · 전화 · 인원 · 금액 등 `raw_payload`)은 확인 없이 적용된다 — 비밀값을 아는 사람이 지어낼 수
  있다. 모든 배달을 되읽으면 메시지 배달마다 1 크레딧이라 하지 않았다. 「못 읽음」 때는 상태를 바꾸는 본문도 적용된다(자동 안내만
  막음 — 사용자 결정, 정합 작업이 나중에 바로잡는다).
  **손님 메시지 받기(47)는 이 확인을 거치지 않는다(고치지 않음, 알려진 위험).** `src/lib/guest-messages/webhook-ingest.ts:117`
  부근 — 지어내거나 낡은 배달의 메시지 본문도 그대로 대화에 들어간다(낡은 배달로 건너뛴 예약의 메시지 포함). 메시지는 Beds24 메시지
  번호로 중복만 거른다.
- **상한.** 한 배달에 예약 10개(`BEDS24_WEBHOOK_MAX_BOOKINGS`), 그리고 처리 시간 예산 20초(`BOOKING_LOOP_BUDGET_MS`) — 예산을
  넘긴 뒤의 예약은 `over_delivery_cap` 실패로 남고 정합 작업이 복구한다(Beds24 는 보통 한 배달에 예약 하나). 20초 근거: 예산 직전에
  시작한 마지막 한 건이 확인 읽기 5초 + DB ~2초 → 루프 최대 ~27초, 응답 뒤(`after()`) 일 = 결과 기록 ~1초 + 메시지 받기 ~3초 +
  사진 복사 예산 20초 ≈ 24초, 합 ~51초로 `maxDuration` 60초 안에 ~9초 여유. 가드가 던지면(DB 읽기 실패) 그 예약은
  `upsert_failed`(`guard_failed`)로 남고 다음 예약은 계속한다.
  실패 배치 원문(`beds24_webhook_events.raw_payload`)도 거절 배달과 같은 20,000자 상한(넘으면 표본 4,000자 + 길이).
- **전달 URL.** `BEDS24_PRICE_WEBHOOK_FORWARD_URL` 은 **가격 배달만** 넘긴다(예약 후보가 없고 `extractPriceWebhookSignal` 이 신호를
  읽은 배달, GET 도 같다). 예약 본문(손님 전화 · 메일 · 주소)은 넘기지 않는다.
- **`?secret=` 를 없애려면 (사용자 할 일, 지금은 그대로 받음).** 비교는 이미 상수 시간(`requestMatchesSecret` → `safeEqualSecret`)이고
  주소를 로그에 남기지 않는다. 다만 Vercel · Beds24 쪽 요청 로그에는 주소가 남는다. Beds24 의 예약 웹훅(Booking Webhook) 설정
  화면(건물마다 — 정확한 메뉴 이름은 계정 화면에서 확인)에서 주소 칸의 `?secret=…` 를 지우고, 같은 화면의 커스텀 헤더 칸에 `x-beds24-webhook-secret: <값>` 을 넣는다. 재고(가격) 웹훅
  (V1 GET, 주소 한 줄만 받음)은 헤더 칸이 없을 수 있어 확인이 필요하다. 모든 건물이 헤더로 오는 것을 `beds24_webhook_events` 로 확인한 뒤에
  route 의 `query: true` 를 지운다.
- 코드: `src/app/api/beds24/webhook/route.ts` · `src/lib/beds24/webhook-booking-guard.ts` · 테스트
  `src/lib/__tests__/beds24-webhook-booking-guard.test.ts` · `beds24-webhook-route-limits.test.ts`.

## 2026-12-02 회사별 연결(PMS 0-C-1) — 초대 코드로 연결 · 토큰 갱신 (커밋 전 · 운영 DB 적용 전)

기준 문서: `docs/engineering/17-appendix/17b-0C.md` 「0-C-1 구현(202612020012)」(흐름 · 결과 키 · 확인 대기 · 0-C-2 로 넘기는 것).

- **지금 env 토큰(`BEDS24_API_TOKEN` · `BEDS24_API_REFRESH_TOKEN`)으로 도는 동기화 · 웹훅 · 크론은 바뀌지 않는다.** 이 단계는 회사가 초대 코드로 연결 줄을 만들고 refresh token 을 Vault 에 넣는 것까지 — 그 토큰으로 동기화하는 건 0-C-2.
- 호출하는 Beds24 엔드포인트(근거: apiV2.yaml): `GET /authentication/setup`(헤더 `code` · `deviceName` → `token` · `expiresIn` · `refreshToken`) · `GET /authentication/details`(헤더 `token` → `validToken` · `token.ownerId` · `token.scopes` · `token.onlyPropertyId`) · `GET /authentication/token`(헤더 `refreshToken` → `token` · `expiresIn`, 새 `refreshToken` 이 오면 Vault 에 저장) · `DELETE /authentication/token`(실패 정리 · 다시 연결 뒤 옛 토큰) · `GET /properties?includeAllRooms=true`(쪽 넘김) · `GET /accounts?includeUsage=true`(`usage.numProperties`).
- **폴링 없음** — 연결할 때 한 번 · 토큰이 필요할 때 갱신만. access token 은 서버 메모리(연결 id 별)에만, 만료 60초 전부터 새로 받음.
- 크레딧 기록: 모든 호출이 `beds24Fetch` 를 지나며 `credential_key = 'integration:<연결 id>'` 로 `beds24_credit_usage` 에 남는다(누가 = 연결한 사람, 회사 = 세션 회사). `'main'` 계정 크레딧 줄(`beds24_sync_locks.account_credit`)은 건드리지 않음 — 연결판 계정 크레딧 줄은 0-C-2.
- 토큰 · 초대 코드는 응답 · 로그 · `metadata` 에 없다. 로그는 상태 코드 · 오류 코드만.
- 범위 확인: 예약용 = `read/write:bookings` · `read:bookings-personal` · `read:bookings-financial` · `read/write:inventory` · `read:properties` · `read:accounts`, 손님 메시지 = `read/write:bookings` · `read:bookings-personal` · `read:properties`. `all:X` 를 read + write 로 보는 것은 실제 토큰 확인 전 가정.
- 코드: `src/lib/beds24/integration-rules.ts` · `integration-adapter.ts` · `integration-store.ts` · `integration-store-types.ts` · `src/actions/beds24-connection.ts`. 시험: `src/lib/__tests__/beds24-integration-*.test.ts`(fetch 가짜만 — 실제 Beds24 호출 없음).

## 2026-12-07 연결 주소 웹훅 설정 화면(회사별)

- 회사마다 Beds24 에 넣을 것은 설정 「연결」 → Beds24 상세 「실시간 받기」에서 만든다: URL 칸 = 연결 주소 `…/api/beds24/webhook/<연결 id>`(비밀 없음), カスタムヘッダー 칸 = `x-beds24-webhook-secret: <비밀값>` 한 줄(만든 때 한 번만 보임, **`:` 까지 그대로** — 콜론이 빠지면 Beds24 가 보내지 않는다, 2026-12-08 운영 확인). 연결 주소는 `?secret=` 도 받는다(헤더를 못 넣는 다른 PMS 용, 둘 다면 헤더가 이김). 동작: `docs/product/56-integrations-settings.md` §5-2, 서버: `docs/engineering/17-appendix/17b-0C.md` 「웹훅 설정 화면 구현」.
- 「마지막 신호」 = `organization_integrations.last_webhook_at`(인증 통과 배달, 1분에 한 번까지 적음). 받기 경로 · 처리 방식(웹훅 우선)은 바뀌지 않았다.

## 2026-12-15 AI 지식베이스 가져오기(묶음 E1) — 숙소 글 하루 한 번 (커밋 전 · 운영 미적용)

- 부르는 것: `GET /properties?includeTexts=property`(쪽 넘김 최대 5쪽) 하나. `beds24Fetch` 를 지나 크레딧 기록(feature `rooms_sync` · action `properties.texts.get` · job `kb_import`, 수동 실행이면 누른 사람). 자격은 회사별 `inBeds24OrganizationScope` — 연결 없는 회사는 부르지 않는다.
- 때: 회사 시간대 06:00 이 지난 뒤 하루 한 번(기존 1분 틱이 판정 — 새 cron 없음) + 어드민 「지금 가져오기」(10분 쿨다운). 숙소 글이 바뀌었다는 웹훅이 Beds24 에 없어서 하루 한 번 읽고 숙소 · 칸 · 언어별 해시로 바뀐 것만 후보로 만든다 — **잦은 폴링 아님**(51a 결정 29 고침).
- 회사의 AI 손님 메시지가 켜진 회사(`ai_org_settings.enabled`)만 읽는다 — 꺼진 회사는 매일 판정에서 빠지고 「지금 가져오기」는 `ai_disabled`. 오늘 「지금 가져오기」가 끝까지 성공했으면 그날 매일 실행은 건너뛴다.
- 하루 읽기 상한: 매일 실행이 일시 실패(`beds24_unavailable` · `mask_unavailable` · `stale` · `start_failed`)면 30분 뒤 다시, 최대 2번 — **하루 매일 실행 최대 3번**(DB `attempt` 1~3 check + 고유 인덱스로 보장). 그 밖 실패는 그날 다시 안 함.
- 시간: 틱 한 번에 회사 1곳. 요청마다 `AbortSignal.timeout(남은 시간)`, 틱 마감에서 15초를 남기고 남은 시간이 5초 미만이면 다음 쪽을 읽지 않는다(라우트 수명 60초 안). 2쪽 이후 시간 초과는 이미 읽은 쪽을 살리고 일시 실패로 끝낸다. 「지금 가져오기」도 마감 45초. 쪽마다 실행 줄 하트비트(`updated_at`).
- 지난 손님 대화는 Beds24 를 다시 부르지 않고 이미 저장된 `guest_messages` 에서 읽는다(크레딧 0).
- 아직 확인 못 함: `includeTexts=property` 응답의 칸 이름 · 모양(실제 호출 금지라 별칭 여러 개로 받게 만듦 — `src/lib/ai/kb-import-model.ts` `BEDS24_TEXT_FIELDS`). 운영 첫 실행 뒤 `ai_import_job_items` 로 맞는지 본다.
- 토큰 · 비밀값은 로그 · 오류 · 실행 기록에 남지 않는다(오류는 코드만).
