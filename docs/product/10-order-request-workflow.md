# Order Request Workflow

## PC 배송일 동시 수정 보호 (2026-12-17)

배송일 수정 창을 열 때 단일 날짜와 기간 시작·끝의 원본 세 값을 보관한다. 실시간 갱신이 와도 처음 본 값으로 저장을 요청한다. 다른 직원이 먼저 바꿨으면 덮어쓰지 않고 변경 안내와 함께 목록을 다시 읽는다. 창을 닫고 다시 열면 최신 날짜를 기준으로 고칠 수 있다.

## 모바일 주문 처리 중 입력 보호 (2026-12-17)

반려·주문 처리·배송일 수정 요청을 보낸 뒤에는 응답이 올 때까지 시트를 닫거나 입력을 바꿀 수 없다. 통신 오류가 나면 반려 사유와 선택한 날짜를 유지한 채 잠금을 풀어 다시 보낼 수 있다. 권한 오류는 기존 권한 안내를 따른다. 저장 중 연속 누르기와 성공 후 시트가 닫히는 동안의 재전송도 차단한다.

배송일 수정은 시트를 열 때의 단일 날짜와 기간 시작·끝을 보관해 요청에 함께 보낸다. 서버에서 기존 날짜가 다르면 덮어쓰지 않고 `invalid_transition`을 반환한다. 화면은 최신 내용을 다시 읽지만 열린 시트의 기준은 유지한다. 닫고 다시 열면 갱신된 배송일을 기준으로 수정할 수 있다.

## 모바일 입력과 선택 (2026-12-17)

주문 긴급도 버튼과 품목 검색 링크는 높이를 최소 44px로 맞추고 입력 안내는 공통 보조 글자색을 쓴다.

## 모바일 등록 화면 (2026-12-17)

공백 없는 긴 요청자 이름은 칸 안에서 줄을 바꿔 표시한다. 세 언어와 네 가지 화면 너비를 `scripts/dev/mobile-request-layout.mjs`에서 검사한다.

## 모바일 등록 재시도 (2026-12-16)

등록 요청 중 연결이 끊기면 확인창에 오류를 표시한다. 저장 여부가 불확실하므로 처음 제출한 내용과 사진, 요청 ID로만 다시 보낸다. 이때 배경 터치나 아래로 쓸어내리기로는 닫히지 않는다. 목록 버튼을 눌렀을 때만 사진을 삭제하지 않고 요청 목록으로 돌아간다. 로그인과 완료 화면 이동은 그대로 따른다.
수량은 입력한 소수점을 보존하고 서버와 같은 규칙으로 사진 전송 전에 검사한다. 음수와 9999 초과 수량은 거부한다.


## 2026-12-07 메뉴 합치기 3/4 — PC 「비품 · 리넨」 (0-H, 커밋 `e40abcdd`)

- PC 사이드바 「주문/비품」 줄 이름이 「비품 · 리넨」으로 바뀌고, `/admin/orders` 맨 위에 「주문 | 리넨 반품」 탭 줄(공용 `AdminSectionTabs`)이 생겼다. 주문 화면 주소 · 보기 셋 · 권한은 그대로. 주문 내보내기 파일 제목은 「주문」(`admin.ordersTab`).
- 모바일 주문은 그대로 「요청」 화면의 「비품 주문」 종류 탭 — 같은 탭 줄 끝에 「리넨」 탭이 붙었다(문서 16 「메뉴 합치기 3/4」).

## 화이트 리디자인 (2026-10-14, 시안 Order-PC · OrderCal-PC · OrderAll-PC · OrderAct-PC · OrderEdit-PC · OrderNew-Phone · OrderConfirm-Phone · OrderDetail-Phone · OrderOffice-Phone · OrderProcess-Phone · OrderReject-Phone · OrderCalSheet-Phone · Order-Fold · Order-Tablet)

- **PC 보기 셋**(`orders-console.tsx`): **처리 중 · 배송 캘린더 · 전체 기록**(예전 현황 보드 · 목록·이력 · 배송 예정 · 완료). 예전 「완료」(주문 처리됨 + 거절)는 전체 기록의 상태 고르기로 합쳤다
  (`orders-board.tsx` · `orders-closed.tsx` 삭제). 보기 줄 하나에 탭(아이콘 없음) + 보기마다 고르기 — 처리 중: 「● 실시간 · 방금 갱신」 · 건물 · Excel · PDF / 배송 캘린더: 건물 /
  전체 기록: 기간(요청일, 기본 오늘까지 30일) · Excel · PDF, 아래 줄에 검색(품목 · 제목 · 요청자) · 상태 · 건물 · 긴급도 · 「n건 · 요청일 최신 순」. 건물 고르기는 세 보기가 함께 쓴다.
- **처리 중**(`orders-queue.tsx`): 숫자 다섯(승인 대기 · 가장 오래된 건 n일 / 주문 대기 / 긴급 / 이번 주 배송 · 오늘 n건 도착 예정 / 이번 달 주문 처리 · 배송일이 이번 달인 건) →
  **이번 주 배송 7칸**(월~일, 오늘 옅은 보라, 그날 배송 품목 이름 — 누르면 상세) → **승인 대기 · 주문 대기 두 묶음**(긴급 → 오래된 순). 줄: 「긴급 ·」 제목 / 품목 이름들 | 건물 | 요청자 | 「n시간 전 · n일 전」
  (주문 대기는 「요청 n일 전」 — 승인 시각은 저장되지 않는다) | 바탕 없는 보라 글자 버튼 [승인] · [주문 처리](누르면 바로 처리 창). 진하게 칠한 버튼은 상세 패널에만 둔다(hallmark 절제 점검).
- **배송 캘린더**(`orders-calendar.tsx`): 월~일 달력(세로선 없음, 주 사이 가로선만), 칸마다 배송 칩(품목 · 건물, 긴급은 빨강 글자, 2개 넘으면 +n), 오늘 보라 동그라미, 고른 날 옅은 보라 바탕 →
  오른쪽에 그날 배송 목록(제목 · 건물 · 신청자 · 상태 · 기간이면 M/D–M/D). 달 이동은 `shiftMonthKey()`. 예전 레인 막대 · 범례 · 안내 배지는 뺐다.
- **전체 기록**(`orders-list.tsx`): 상자 없는 표 — 요청일 · 제목(긴급이면 빨간 「긴급」) · 건물 · 요청자 · 상태(거절은 회색 「거절」) · 배송(M/D 또는 M/D–M/D).
- **상세 패널**(`orders-detail-panel.tsx`): 위 한 줄(긴급 · 상태) + 빨간 휴지통 · 닫기 → 제목 → 「건물 · 요청자 · 요청 시각」 → 품목(사진 썸네일 · 이름 · 상품 링크 주소 · 메모 · 수량 —
  VM 에 품목 사진 주소 `photoUrls` 추가) → 사유 · 거절 사유 · 배송 예정(없으면 「주문 처리 때 정해요」). 아래: 승인 대기 [거절][승인] · 주문 대기 [거절][주문 처리] · 주문 처리됨 [배송일 수정] ·
  거절 「관리자 예외 개입」 [다시 열기] + 「다시 열면 승인 대기로 돌아가고 거절 사유는 지워져요」, 공통으로 요청 수정 · 상태 정정 글자 버튼. 예전 칩 · 상자 · 진행 타임라인 · 능동 처리 상자 · 아래 「닫기」 제거.
- **처리 창**(`orders-action-modal.tsx`, 분실물 처리 창 `.lfm` 껍데기): 제목 · 「제목 · 건물 · 품목 n · 총 m개」 · 설명 한 줄 → 칸 → [취소][확인]. **× 없음, 닫기는 「취소」 하나**(Esc · 바깥 누르기도 취소).
  주문 처리 · 배송일 수정 = [하루 | 기간] 토글 + 이름표 칸(고른 날짜) + 창 안 달력(월~일, 오늘 점, 기간은 옅은 보라로 이어짐). **승인 · 주문 처리 · 다시 열기 창의 메모 칸은 뺐다** —
  서버가 받지 않아 입력해도 버려지던 칸이다. 거절 = 거절 사유(요청자에게 보임), 상태 정정 = 4칸 토글 + 메모, 요청 수정 = 제목 + [보통|긴급] · 품목(이름 · 수량 · 휴지통 / 상품 링크 · 메모) · 품목 추가 · 사유.
- **모바일 요청 폼**(`/mobile/orders/new` · `order-create-form.tsx` · `order-item-row.tsx` · `order-form.css`): 아이콘 카드 대신 제목 「주문 요청」 + 한 줄 → 이름표 칸 건물(눌러서 고르기) · 요청자(자동) →
  품목 「n / 40」 + **「첫 품목 이름이 요청 제목이 돼요」**(제목 칸은 없다 — 서버 `createOrderRequest` 가 첫 품목 이름을 제목으로 쓴다) → 품목 줄: 이름표 칸 품목 이름 · 수량(−/+ 단추 제거, 숫자 키보드) /
  [쇼핑몰 검색](링크가 있으면 주소) · 사진(n/5) · × → 펼치면 상품 링크 + 붙여넣기 · 「Amazon에서 찾기 · IKEA에서 찾기」 · 메모(선택) → 긴급도 [보통|긴급] · 사유(선택) → [요청 보내기] →
  **확인 시트**(「요청을 보낼까요?」 · 건물 · 긴급도 · 요청자 · 품목 × 수량 · 품목 n개 / 총 m개 · [취소][요청 보내기]). 「추가 정보」 접기 · 상자 카드 · 분홍 버튼 제거. 폴드 · 태블릿은 520px 가운데 열.
  - 저장 중에는 확인 시트를 닫을 수 없다(2026-11-24) — 사진 올리는 중 · 저장 요청이 가는 중에는 [취소] · 바깥 누르기 · 아래로 끌기 · Esc · 뒤로가기가 먹지 않는다. 닫히면 방금 저장되는 기록의 사진을 지우기 때문(`canDismissConfirmSheet`).
- **모바일 상세**(`/mobile/requests/orders/[id]` · `order-detail.css`, 수리 상세의 `.mdw` 위에): 위 한 줄(긴급 · 상태) → 제목 → 「건물 · 요청자 · M/D HH:mm」 → 배송 예정(날짜 크게 + 오늘 · 내일 · n일 뒤,
  없으면 「주문 처리 때 정해요」) → 품목 줄(사진 · 이름 · 링크 주소 · 메모 · × 수량, 차례로 떠오름) → 사유 · 반려 사유 → **진행 3단 막대**(요청됨 · 승인됨 · 주문 처리됨, 채워지며 등장 — 누가 · 언제 기록은
  DB 에 없어 단계만, 반려면 회색 + 「반려로 끝난 요청이에요」). 예전 카드 · 배지 · 주문 id 줄 제거.
- **모바일 사무실 처리 줄**(`order-action-bar.tsx`, 처리 권한이 있을 때만): **지금 할 수 있는 버튼만** — 요청됨 [반려][승인], 승인됨 [반려][주문 처리], 주문 처리됨 [반려][배송일 수정], 종료 없음
  (예전엔 「승인」이 승인 뒤에도 보이는 등 세 버튼이 늘 떠 있었다). 승인은 바로 처리, 주문 처리 · 배송일 수정은 공용 `BottomSheet` 안 [하루|기간] + 일요일 시작 달력 + 「배송 예정 …」 합계 + 버튼,
  **반려는 사유를 받는 시트**(「요청을 반려할까요?」 · 반려 사유 · [그대로 두기][반려] — 예전엔 사유 없이 가운데 창으로 바로 반려). 성공하면 성공 진동 + 체크가 그려지는 한 줄 안내.
- **모바일 요청 목록 · 비품 주문 탭**(`requests-filter-view.tsx`): 날짜 묶음 대신 **「처리 중 · 오래된 순」(요청됨 · 승인됨) → 「배송 예정 · 가까운 순」(주문 처리됨 · 배송이 오늘 이후) → 「지난 요청」**
  (사용자 승인 2026-10-14). 줄 끝 정보는 배송 예정이면 「오늘 도착 · 내일 도착 · M/D 도착」(2026-11-27: 「M/D 요청」은 빼고 요청 날짜는 줄 오른쪽 상태 아래 「M/D」로 — `wReqOn` 키 삭제). 「전체」 · 수리 탭은 2026-11-27부터 「진행 중 · 끝남」 묶음(문서 16 「요청함 · 직원 목록 unslop」).
- **배송 캘린더 시트**(`order-delivery-calendar.tsx`): 머리 「배송 캘린더 · 이번 달 n건」 → 달 이동 → 일요일 시작 달력(배송 있는 날 보라 점, 고른 날 보라, 오늘 굵게) → 고른 날 「10월 10일 (토) 내일 · n건」 +
  줄(제목 / 건물 · 신청자 · 기간 | 상태). 예전 아이콘 머리 · 테두리 카드 · 주말 빨강/파랑 글자 제거.
- 움직임: 누르면 살짝 눌림, 줄 차례로 떠오름, 진행 막대 채워짐, 처리 창 살짝 커지며 등장, 시트 달력 날짜 누르면 가벼운 진동, 성공 진동 + 체크 그리기. `prefers-reduced-motion` 이면 끈다.

## unslop 다듬기 (2026-11-16)

색 · 글꼴 · 간격 · 셸은 그대로, 굵기와 줄 문구만 정리했다.

- 굵기: 주문 CSS 네 파일(`orders-console.css` · `requests-list.css` · `order-detail.css` · `order-form.css`)의 700 이상은 모두 600. 위계는 크기 · 색으로. 배송일 큰 글자는 22px/700 → 17px/600.
- PC 처리 중 줄: 둘째 줄은 「품목 2개 · 나머지 품목」(하나면 「품목 1개」, ja `n品目`, en `n items`/`1 item`) — 제목과 겹치던 전체 품목 나열 제거. 제목이 첫 품목 이름과 같을 때만 첫 품목을 빼고, 관리자가 제목을 따로 고쳐 다르면 품목을 모두 보인다(개수는 항상 실제 개수, 품목이 없으면 둘째 줄을 그리지 않음). 건물 이름은 보통 굵기. 나이는 「2일 전」으로 통일(`wReqAgo` 키 삭제). 문구 조립은 `queueItemLine()`(테스트 `orders-queue-item-line.test.ts`).
- PC 배송 캘린더: 칩은 품목 이름만(건물은 오른쪽 목록 · 칩 `title`에 있음). 오늘이 선택된 날은 옅은 회색 배경(`#faf9fc`)이고 보라 칸 채움은 없다 — 오늘 표시는 보라 동그라미 하나. 칩 `title` · `aria-label`에 「품목 · 건물」.
- PC 전체 기록: 상태 칸 앞에 6px 점(승인 대기 보라 · 주문 대기 파랑 · 주문 처리됨 초록 · 거절 빨강). 색은 상태 값(`ow-gr__s--status`)에서 정함.
- 모바일 요청 목록: 처리 중 상태는 보라 글자 대신 옅은 글자 + 작은 보라 점. 줄 휴지통은 **그대로 둠** — 모바일 상세 화면(주문 · 시설 · 분실물)에는 삭제가 없어 줄에서만 지울 수 있다.
- 모바일 주문 상세: 사진 없는 품목은 빈 사진 칸을 그리지 않음(글이 왼쪽부터).

## Purpose

The order request workflow lets staff and part-time staff request amenities, supplies, equipment, or any other items needed for operations.

This workflow should use free-text input rather than a fixed item catalog because requested items can vary widely.

Requester-side UX priority:

- The person submitting an order request should experience the flow as a quick field request, not an office/admin form.
- Keep the requester form simple and fast.
- Office/admin processing can contain more workflow detail, but it should not make the requester-side form feel complicated.
- Price/cost fields are not part of the MVP order request workflow.
- Payment and shipment tracking workflows are not part of MVP.
- The purpose is to tell the office which items are needed, for which property/building, and who requested them.
- One order request can contain up to 40 requested item rows.

## Core Flow

```txt
Staff/part-time staff creates order request
Office Admin reviews request
Office Admin approves or rejects
If rejected / approved, the requester sees it in the request detail (no notification yet — approve / reject notifications are
deferred to the project-wide notification phase at the end of development; today only 「주문 처리」 and 「배송일 변경」 notify, 2026-11-10)
Office Admin processes the order (주문 처리) — marks status as ordered
Requester receives order-processed notification
```

Not included:

- Payment processing
- Delivery/shipping tracking states
- Receiving/arrival tracking states
- Price/cost calculation
- Inventory deduction

## Required Fields

Actual DB schema (`order_requests` table, migrations `202606010001`, `202606010002`, `202606020001`,
`202607190001`):

```txt
id                    uuid primary key
organization_id       uuid not null references organizations(id)
reported_by_user_id   uuid not null references profiles(id)
building_name         text not null
room_label            text not null default '-'
title                 text not null
description           text
reason                text
urgency               order_request_urgency not null default 'normal'  -- 'normal' | 'high'
status                order_request_status not null default 'requested'
items                 jsonb not null default '[]'     -- per-item imageUrls stored inside JSONB
delivery_date         date    -- single delivery date; populated when status transitions to 'ordered'
delivery_start_date   date    -- range start (mutually exclusive with delivery_date point mode)
delivery_end_date     date    -- range end; constraint: start <= end, both null or both set
admin_memo            text    -- admin exception-handling memo (reject reason / status-correction memo);
                                 added 2026-07-19 migration, distinct from requester reason/description
created_at            timestamptz not null default now()
updated_at            timestamptz not null default now()
```

Note: per-transition audit fields are not in the MVP schema. State history is tracked via the `status` enum value only.

Each item inside the `items` JSONB array:

```txt
id        string (client-generated UUID)
name      string (required)
quantity  string (required)
link      string (optional — absolute URL for product reference)
memo      string (optional — per-item note)
```

Item limit:

```txt
Maximum 40 items per order request
```

## Field Meaning

### Building / Room

`building_name` is required (free-text string, not a foreign key to `properties`).
`room_label` is optional (defaults to `'-'`).

Order requests are scoped to a building, not a room, in MVP.

### Title

Required. A short summary of the overall request (e.g. "Room 201 supplies").

### Items (JSONB)

Each item in the JSONB array contains:
- `name` (required): free-text item name
- `quantity` (required): numeric string
- `link` (optional): absolute product URL for the item — rendered per-item in the detail UI; only `https://` and `http://` URLs are rendered as clickable anchors
- `memo` (optional): per-item note

Multiple items:

- A single order request can include multiple item rows.
- Each row lets the requester enter item name and quantity quickly.
- Optional link/memo can be added without making the requester-side UI feel complex.
- The first item row is visible immediately.
- Adding more items is simple and fast.

### Quantity

Required. Free text or simple numeric string.

Price/cost:

- Do not ask the requester for price, estimated cost, unit cost, cost center, or budget information in MVP.
- Product link per item is enough when the requester knows where to buy.

### Photo

Per-item photo attachment implemented (2026-06-02).

- Up to 5 photos per item row.
- Photos are attached via a camera button next to the "쇼핑몰 검색 / Shop online / ショップ検索" toggle in the item form.
- Photos are uploaded to Supabase Storage (`request-images` bucket, `order-images/` path) on form submit.
- Image URLs are stored in `items[].imageUrls` inside the `items` JSONB column.
- The first photo of the first item with an image is shown as a thumbnail in the request list card.
- All photos are shown per-item in the request detail page.
- **Server check (2026-10-26):** `createOrderRequest` rejects (→ `?error=save_failed`) any item with more than 5 photos or
  a URL that is not our Storage `request-images` URL directly under `{orgId}/order-images/{requestId}/` (shared
  `isOwnStoragePublicUrl()`, `src/lib/storage-url-guard.ts`). Until then any `http(s)` string was stored and the per-item
  cap was client-only. Uploaded photos are owned by the client hook `usePhotoUpload` (removed when the confirm sheet is
  abandoned).
- **Mobile request list building filter (2026-10-26):** the 「건물」 filter on `/mobile/requests` compares building **keys**
  (canonical names via `getCanonicalPropertyName`) for orders, lost items and maintenance — it used to compare an order's
  canonical `building_name` with the translated label, so in ja/en every order disappeared when a building was picked.
  The same list's filter `BottomSheet` no longer adds its own `useBodyScrollLock` + Esc listener on top of the canonical
  sheet (which already does both) — the double lock could leave the page locked after closing.

### Urgency

`urgency` enum: `normal` (default) or `high`. Not yet surfaced as a UI filter in MVP.

### Reason

Optional.

Free-text reason for the request.

### Requested By

Required.

The app should automatically record the requester.

### Memo

Optional.

Used by requester or office/admin for additional notes.

### Delivery Date

**Required** when Office/Admin marks the request as `ordered` (주문 처리).

Meaning:

- Expected delivery date that requester and office should reference.
- Date-only (YYYY-MM-DD). Stored in `order_requests.delivery_date` (date column, nullable).
- Entered in the 주문 처리 confirmation modal at the time of status change.
- Displayed in the order detail page as "배송예정일 / 配送予定日 / Expected Delivery".
- Shown as a secondary metadata item in the requests list card when present.
- The delivery calendar is derived from this field and must follow a strict trigger rule:
  - only `delivery_date` (point) / `delivery_start_date`..`delivery_end_date` (range) drives the entry
  - no other order-request date field should create a calendar entry in the baseline design
  - if `delivery_date` is not entered, no calendar entry is created
- The calendar lives in the **mobile Requests area, order tab only** (not the reservation calendar).
  See "Delivery Calendar (Planned / Design — 2026-06-15)" below.

## Statuses

Current DB enum values (implemented):

- `requested`
- `approved`
- `ordered`
- `received`
- `closed`

Status meaning:

- `requested`: requester submitted request
- `approved`: office/admin approved request
- `ordered`: office/admin completed order processing (주문 처리 완료); this is the terminal active state in MVP
- `received`: item received — not shown as an active step in the current UI timeline; maps to the "ordered" progress position if encountered. In the admin operations console (`/admin/orders`, `getAdminOrders` VM layer, implemented 2026-07-16), `received` is explicitly **mapped/displayed as `ordered`** — the console exposes only 4 visible statuses (requested/approved/ordered/closed); `received` is kept in the DB enum for a possible future receiving-tracking feature but stays an inactive step everywhere in the UI.
- `closed`: request closed/rejected (terminal; timeline shown as neutral/inactive, not full-progress)

User-facing label policy:

- `ordered` is labeled **"주문 처리됨" (ko) / "注文済み" (ja) / "Ordered" (en)** — meaning order processing is complete.
- The action button that triggers the `ordered` transition is labeled **"주문 처리" (ko) / "注文処理" (ja) / "Process Order" (en)**.
- `received` is not an active operational step in MVP and is excluded from the timeline progress bar display; it renders identically to `ordered` in the progress bar.
- `closed` is shown with a neutral (muted) timeline bar — no steps highlighted. The status badge communicates the terminal state. This avoids a false "fully completed" impression for early-rejected requests.

Status transition rules (enforced server-side):

- `requested` → `approved` (approve action)
- `approved` → `ordered` (process order action; direct requested → ordered is not allowed)
- any non-`closed` → `closed` (reject action)

## Notifications

Required notifications:

### Approved — 미구현(알림 일괄 단계로 미룸)

When Office Admin approves a request: requester notification is **planned, not implemented** (2026-11-10 doc fix — this section used
to read as if it worked). Deferred to the end-of-development notification batch.

### Rejected — 미구현(알림 일괄 단계로 미룸)

When Office Admin rejects a request: requester notification with the rejection reason is **planned, not implemented**. The reason is
stored in `admin_memo` and shown on the request detail. Deferred to the notification batch.

> N3(2026-12-13): 반려(대시보드 `rejectOrder` · 모바일 `updateOrderRequestStatus` 의 closed 모두, 상태 조건 쓰기라 한 번) → 요청한 사람에게 `order.rejected`, 새 요청 → 주문 처리 권한자에게 `order.requested`(급함이면 제목이 「급한 주문 요청」) — `src/lib/notifications/sources/orders.ts` (커밋 전 · 운영 미적용 — 저장 종류(enum)는 마이그레이션 `202612230101` 에 들어 있다. 그 마이그레이션 적용 → 코드 배포 순서, 24 N3 줄 참고). 승인 알림은 여전히 없음.

### Order Processed (주문 처리)

When Office Admin marks the request as ordered (주문 처리):

- Requester receives in-app notification (implemented 2026-06-03)
- Content: order processing completed, delivery date included in payload
- Self-notification suppressed: no notification if processor = requester

### Delivery Date Updated (배송일 변경)

When an office role edits the delivery date of an already-`ordered` request (implemented 2026-06-15):

- Requester receives an in-app notification with the new delivery date.
- Implementation reuses the existing `order_processed` notification type (no enum migration) with a
  `kind: "delivery_updated"` payload flag; the display renders a "배송예정일 변경" title/body
  (`createOrderDeliveryUpdatedNotification`). The dedupe key includes the new delivery value so each
  distinct change produces a fresh notification.
- Self-notification suppressed: no notification if the editor = requester.

## Delivery Calendar (Implemented — 2026-06-15)

Current status:

- `delivery_date` is captured and stored when status transitions to `ordered` (implemented 2026-06-01).
- The detail page and requests list display `delivery_date` formatted in Asia/Tokyo timezone.
- The delivery **calendar view** is **implemented (2026-06-15)** — component
  `src/components/requests/order-delivery-calendar.tsx`, opened from the Requests order tab
  (`src/components/requests/requests-filter-view.tsx`).

Placement & entry point (as built):

- The delivery calendar lives **inside the mobile Requests area**, **not** in the reservation calendar
  (`/mobile/calendar`). The reservation calendar is a room-axis timeline keyed to guest reservations;
  building-scoped order deliveries do not fit that axis. (Supersedes the earlier "add to reservation
  calendar" plan; see also `docs/product/15-reservation-calendar.md`.)
- Entry point is a **calendar icon button next to the "내 요청" scope toggle**, shown **only on the
  비품주문 (order) tab**. **It must NOT appear on the 수리요청 (maintenance) or 분실물 (lost-found)
  tabs** — only order requests carry a delivery date. The icon is a high-quality, design-token-styled
  button (rounded, primary tint/ring/soft shadow, `CalendarDays`-style glyph).
- Tapping the icon opens a **popup (centered modal) with a large month calendar**. (This is a centered
  popup/dialog, so the bottom-sheet "drag-to-dismiss / no-X" rule does not apply; it closes via
  backdrop tap / Esc.) The popup shows: month navigation, a large month grid with a marker (●) on
  days that have deliveries, and — on tapping a marked day — that day's deliveries (building/room,
  title, requester, status; range deliveries show `~end`), each linking to the order detail.

Data / auto-registration rule:

- The calendar is **derived from `order_requests`** — no separate calendar/events table and no schema
  change. It queries the visible month for orders whose `delivery_date` (point) or
  `delivery_start_date`..`delivery_end_date` (range) falls in range.
- This satisfies the strict trigger: **only `delivery_date` creates a calendar entry**; if it is not
  set, nothing appears. Because the calendar reads the order row directly, the entry **auto-appears**
  when an admin saves the delivery date and **auto-updates** when it is edited — no extra write.
- Scope follows the existing requests toggle: **전체 (org)** by default with a **"내 요청"** filter
  (`reported_by_user_id`).

Editing (as built):

- The delivery date is editable after `ordered` from the **order detail page by office-level roles**
  (same permission as 주문 처리). The order action bar shows a **"배송일 수정"** action when
  `status === "ordered"`, reusing the existing delivery-date picker (exact / range) and persisting via
  a dedicated `updateOrderDeliveryDate` server action (`src/actions/orders.ts`) —
  status stays `ordered`, only the delivery columns change. The calendar reflects edits automatically
  (it reads the order rows). Editing **notifies the requester** (delivery-date-changed notification —
  see Notifications below); self-suppressed when the editor is the requester.
- i18n: `mobile.filterScopeMineRequest`, `mobile.deliveryCalendar.*`, and order-detail
  `actionEditDelivery / editDeliveryTitle / editDeliveryBody / successEditDelivery` (ko/ja/en).

Admin web (implemented):

- `/admin/orders` includes the implemented 배송 예정 캘린더 view and delivery-date actions. Mobile and
  admin read the same order delivery fields; there is no separate calendar-entry table or sync layer.

## Admin Surface

### Admin Console (`/admin/orders`) — replaced the old flat list (implemented 2026-07-16)

`/admin/orders` is now the **주문·비품 어드민 운영 콘솔** described above (4 views: 현황 보드 / 목록·이력
/ 배송 예정 캘린더 / 종결, KPI strip, right-side detail panel, 8 action modals) — see "주문·비품 어드민
운영 콘솔 (구현 완료 — 2026-07-16)" for the full spec. The pre-2026-07-16 flat list (Card + GET
filter form + table + export bar, each row linking to `/admin/orders/[id]`) no longer exists as the
page's UI; its filters and export behavior were carried into the console's 목록·이력 view.

- **Export = Excel + PDF (unchanged since 2026-07-14).** `OrdersExportBar`
  (`src/components/admin/orders/orders-export-bar.tsx`) renders the canonical `<AdminExportButtons>`,
  reused as-is inside the console. Server actions `exportOrdersWorkbook(filters)` /
  `exportOrdersReport(filters)` (`src/app/admin/orders/actions.ts`) — gated by `requireAdminSession()` +
  organization scope. The client sends only the current filter values; the server re-queries via
  `getOrgOrderRequests` so the file always matches the filtered screen. Columns: building / location /
  title / status / urgency / requester / created-at / item summary. Output uses the shared admin export
  builders (`src/lib/admin-table-workbook.ts` / `admin-table-report.ts`); language is resolved
  server-side from `session.user.preferredLanguage`. No CSV path exists.
- Each row/card opens the **right-side detail panel** in place (no navigation to a separate detail
  route) — see "우측 상세 패널" above.

### Admin Detail (`/admin/orders/[id]`) — removed (2026-07-17)

Added 2026-06-04 as a dedicated order detail page. As of the 2026-07-16 console rebuild, the console's
right-side detail panel provides full parity (and more — item link domain badges, urgency, exception
actions) with what this page showed, and no console UI linked to it anymore. The orphaned route file
(`src/app/admin/orders/[id]/page.tsx`) was **deleted on 2026-07-17**; the `[id]` directory no longer
exists under `/admin/orders`. The shared helpers it used (`OrderActionBar`, `getOrderRequestById`,
`parseOrderItems`) remain in use by the mobile order detail (`/mobile/requests/orders/[id]`).

Historical reference — what the page showed while it was the primary admin detail surface (2026-06-04
– 2026-07-16): order title/status badge/ID, building/room, requester, requested-at, expected delivery
date/range, memo/reason, requested items (name/quantity/link/images), status timeline (requested →
approved → ordered), action bar (Approve, Process Order with delivery date picker, Reject). It reused
`getOrderRequestById`, `parseOrderItems`, `OrderActionBar`, and `updateOrderRequestStatus` — all of
which the console also reuses.

## 주문·비품 어드민 운영 콘솔 (구현 완료 — 2026-07-16)

`/admin/orders`가 **구형 플랫 목록**(Card + GET 필터폼 + 테이블 + 내보내기 바)이라, 청소·수리·점검·
분실물이 모두 옮겨간 **운영 콘솔** 패턴에서 혼자 벗어나 있었다. 같은 공용 디자인 계약
(KPI strip + 뷰 전환 + 우측 상세 패널 + 공용 primitives)으로 재구축을 기획하고, **같은 사이클(2026-07-16)에
구현까지 완료했다.** 결정 근거는 `docs/planning/01-decision-log.md` → 2026-07-16.

구현 컴포넌트: `src/components/admin/orders/*`(8개 컴포넌트 + `orders-console.css` +
`orders-console-data.ts`) + VM 레이어 `src/lib/admin-orders.ts`(`getAdminOrders`) + 서버 액션
`src/app/admin/orders/actions.ts`. `/admin/orders` 페이지가 `AdminShell` + `<OrdersConsole>`로 전면
교체됐다. i18n: `dictionary.admin.orders.console`(ko/ja/en).

### 성격

분실물 콘솔과 같은 **감시(oversight) + 이력(record) + 능동 처리(active processing) + 예외 개입**.
사무실이 실제로 승인·거절·주문 처리를 하는 처리형 콘솔이다(수리·점검의 읽기 중심과 다르다).

### 재사용 (스키마·서버 로직 변경 최소화)

- **데이터**: `getOrgOrderRequests` / `getOrderRequestById` / `parseOrderItems`
  (`src/lib/order-requests.ts`) 그대로.
- **능동 처리 서버 액션**: `updateOrderRequestStatus`(승인/주문처리 — mobile orders actions) ·
  `updateOrderDeliveryDate`(배송일 수정) · `deleteOrderRequest`(삭제, delete-actions) 재사용.
- **신규 서버 액션 4종** (`src/app/admin/orders/actions.ts`, 구현 완료 — 계획했던 "재오픈 1종"에서
  범위가 커졌다): `rejectOrder` · `reopenOrder` · `correctOrderStatus` · `editOrder`. 모두
  `requireAdminSession()` + 역할 게이트(`canProcessOrders` — `src/lib/order-permissions.ts`, 모바일 처리와 같은 사무실 쪽 역할 +
  `order_processor` 예외. 2026-10-19 전까지 청소 강제완료 게이트를 잘못 써서 현장 관리자는 되고 CS 직원은 막혔다) + 조직 스코프 + UUID 검증,
  반환 `{ok:true}|{ok:false, reason:"forbidden"|"invalid"|"not_found"|"failed"}`. 상세는 아래
  "능동 처리 · 예외 개입 액션".
- **DB 스키마 변경 있음(구현 완료).** 마이그레이션 `202607190001_orders_console.sql`이
  `order_requests`에 `admin_memo text`(nullable) 컬럼을 추가했다 — 관리자 예외 개입 메모(거절 사유·
  상태정정 메모)를 저장하며 요청자용 `reason`/`description`과 구분된다. RLS 정책은 불변. `src/types/database.ts`의
  `order_requests` Row/Insert/Update에 반영 완료. 원격 Supabase에 적용 완료이며, 원격 마이그레이션 이력
  (`schema_migrations`)에도 `orders_console`(version `20260717005554`)로 등록됨(DDL은 `if not exists`라
  재적용 안전). 파일명 번호 `202607190001`은 lostfound 마이그레이션 뒤를 잇는 순차 스탬프이고, 실제
  구현일은 2026-07-16이다.
- 콘솔 껍데기(뷰 전환 + KPI + 상세 패널 + 모달)도 함께 구현했다.

### KPI strip (5)

승인 대기(`requested`) · 주문 대기(`approved`) · 긴급(`urgency='high'` 중 진행) · 이번주 배송 예정
(`delivery_date`/range가 이번 주) · 이번달 주문 처리(`ordered` 이번 달).

### 뷰 구성 (4) — 2026-10-14 화이트 리디자인에서 셋(처리 중 · 배송 캘린더 · 전체 기록)으로 바뀜, 위 「화이트 리디자인」 절

1. **현황 보드** — 처리 파이프라인 3칼럼: **승인 대기(requested) / 주문 대기(approved) / 주문 완료
   (ordered)**. 카드 정렬은 긴급 건 우선, 동률이면 오래된 요청 우선. `closed`·`received`는 보드에 없다.
2. **목록·이력** — 전 상태. 필터: 기간(공용 `AdminDateRangePicker`) · 상태 · 건물 · 요청자 · **긴급도** +
   검색(품목·제목·요청자).
3. **배송 예정 (캘린더)** — 어드민에 그동안 없던 **배송 캘린더**를 콘솔 뷰로 신설(그간 모바일 전용이던
   공백 해소). `delivery_date`(point) / `delivery_start_date`..`delivery_end_date`(range)에서 **파생**
   (별도 테이블·스키마 변경 없음, `order_requests` 직접 조회). 월 그리드 + 배송 있는 날 마커(●) + 날짜
   탭 시 그날 배송 목록(**어느 건물 · 누가 신청 · 무슨 비품(제목) · 언제 배송 · 상태**, range는 `~end`)이
   상세로 링크. 조직 전체 스코프.
   - **건물별로 볼 수 있어야 한다(요구사항 2026-07-16).** 캘린더에 **건물 필터**(전체 / 특정 건물)를 두어,
     특정 건물의 배송만 마커·목록으로 좁혀 본다. 날짜별 배송 목록은 건물 라벨을 항상 표기한다.
   - 관리자는 여기서 "어느 건물에 · 누가 신청한 · 어떤 비품이 · 언제 배송되는지"를 한 화면에서 관리한다.
4. **종결** — `ordered`(주문 완료) + `closed`(거절/종결) 아카이브.

### 능동 처리 · 예외 개입 액션

- **승인** — `requested → approved` (`updateOrderRequestStatus` 재사용).
- **거절** — `rejectOrder({orderId, reason})` (**신규**). 진행 중 건을 `closed` + `admin_memo`=사유로
  전환하고 배송 3컬럼(`delivery_date`/`delivery_start_date`/`delivery_end_date`)을 null로 초기화한다.
  이미 `closed`면 `invalid`.
- **주문 처리** — `approved → ordered`, **배송일(point/range) 필수 입력**(공용 날짜 피커,
  `updateOrderRequestStatus` 재사용).
- **배송일 수정** — `updateOrderDeliveryDate`, `ordered` 상태에서 배송 컬럼만 갱신(상태 불변).
- **재오픈(reopen)** — `reopenOrder({orderId})` (**신규**). `closed` 건을 `requested`로 되돌린다(관리자
  실수·재요청 대응, 분실물 복원과 같은 예외 개입 개념). 배송 컬럼과 `admin_memo`를 함께 초기화한다(아직
  주문 전 단계로 돌아가므로). `closed`가 아니면 `invalid`. (문서 하단 Open Question "거절 건 재제출"을
  해소한다.)
- **상태 정정(correct)** — `correctOrderStatus({orderId, status, memo})` (**신규**). 임의 상태로
  직접 정정한다. `requested`/`approved`로 정정하면 배송 컬럼을 null로 초기화하고, `closed`가 아니면
  `admin_memo`도 null로 초기화한다.
- **요청 수정(edit)** — `editOrder({orderId, title, urgency, reason, items})` (**신규**). 제목·긴급도·
  사유·품목을 관리자가 직접 수정한다. 품목의 사진(`imageUrls`)과 `id`는 이름 우선(인덱스 폴백)으로 기존
  값을 보존한다. 이름이 빈 품목은 제거하며, 결과가 0개면 `invalid`.
- **삭제(예외 개입)** — `deleteOrderRequest` 재사용. 기존 상태별 권한 제약(`ordered`/`received`는
  어드민만) + 확인 모달 + 하드 삭제 그대로.

### 긴급도(urgency) 노출 (신규 — 지금까지 UI 미노출)

`urgency='high'` 건에 **긴급 배지**(danger 톤) + 목록의 **긴급도 필터** + 보드·목록 **정렬 우선순위**
(긴급 먼저). DB enum(`high`/`normal`)은 그대로, 표시만 추가한다.

### 우측 상세 패널 — 모바일 전 기능을 대시보드에서 전부 관리 (요구사항 2026-07-16)

요청자가 **모바일에서 넣은 모든 것**을 관리자가 상세 패널에서 그대로 보고 처리할 수 있어야 한다(대칭).

- 주문 기본정보: 건물/객실 · 요청자 · 요청일시 · **긴급도 배지** · 사유/메모.
- **품목 리스트**: 이름 · 수량 · **상품 링크** · 메모 · **품목별 사진**.
  - **상품 링크는 클릭 가능한 앵커(새 탭)로 열 수 있어야 한다.** 모바일은 요청자가 **Amazon(코자파)·
    IKEA(jp) 검색**으로 상품을 찾아 링크를 붙인다 — URL 호스트로 도메인을 판별해
    (`OrderLinkDomain = "amazon" | "ikea" | "other"`, `src/components/requests/order-item-row.tsx`)
    색 배지(Amazon 주황 · IKEA 파랑 · 기타)로 표시한다. **콘솔 상세도 동일하게 도메인 배지 + 클릭 링크**
    로 렌더한다(현 어드민 상세는 링크 클릭은 되지만 도메인 배지가 없어, 콘솔에서 배지를 추가한다).
    링크는 `https://`/`http://` 절대 URL만 앵커로 렌더(기존 안전 규칙 유지).
- 배송일(point/range) · 상태 타임라인(requested → approved → ordered; `received`는 ordered 위치로 접힘,
  `closed`는 중립).
- **능동 처리 존**: 승인 → (사무실이 실제 주문) → **배송일 기입** → 배송일 수정. 상태에 따라 버튼 노출.
- **예외 개입**: 재오픈(거절 되돌리기) · 삭제.

즉 요청자가 모바일에서 만든 주문(품목·링크·사진·긴급도·건물)을 관리자가 대시보드 한 곳에서 **승인 →
주문 → 배송일 기입 → 캘린더 자동 반영**까지 끝낸다.

**8종 액션 모달**로 구현됐다: approve · reject · process · editdeliv(배송일 수정) · reopen · correct ·
edit · delete. 배송일은 단일/기간 토글 + 공용 피커(하루 `AdminDatePicker` · 기간 `AdminDateRangePicker`, 2026-11-10 — 그 전엔 창 안에
따로 그린 달력이었다). 배송 캘린더 보기의 달 이동도 공용 `AdminMonthPicker`. KPI strip은 위 "KPI strip (5)"
정의 그대로 5칸 구현됐다.

### 구 상세 라우트 상태 — 삭제 완료 (2026-07-17)

`src/app/admin/orders/[id]/page.tsx`(구 모바일식 상세 페이지)는 콘솔 우측 상세 패널이 완전히 대체하여
인바운드 링크가 0이던 **고아 라우트**였고, **2026-07-17에 파일·`[id]` 디렉토리를 삭제**했다. 삭제로
인해 죽는 헬퍼는 없다(`OrderActionBar`·`getOrderRequestById`·`parseOrderItems`는 모바일 주문 상세
`/mobile/requests/orders/[id]`에서 계속 사용). 이제 `/admin/orders` 아래에는 `page.tsx`와 `actions.ts`만
남는다.

### 범위 밖 / 후속

- **알림**은 이번에 붙이지 않는다 — 개발 막바지 **알림 일괄 구현 단계**에서 처리(프로젝트 전역 방침).
  지금 동작하는 알림은 **주문 처리 · 배송일 변경 둘뿐**이다(승인 · 거절 알림은 구현된 적이 없다 — 2026-11-10 문서 정정).
- **입고/도착 추적(`received` 활성화) · 비품 카탈로그 · 재고 · 단가**는 이번 콘솔 재구축 범위 밖(별도
  워크플로 확장 과제). `received`는 콘솔에서 계속 비활성 단계로 둔다.
- **내보내기(Excel/PDF)**: 기존 `OrdersExportBar` + 공용 export primitives를 콘솔에서도 그대로 유지
  (분실물과 달리 주문은 내보내기가 필요한 기존 기능).

## Visibility

All users can create and view order requests.

The Requests tab should include:

- All order requests
- My registered order requests

## Status Change Permission

Can change status:

- Developer / Super Admin
- Owner
- Office Admin
- CS Staff

Cannot change status:

- Field Manager
- Staff
- Part-time Staff

Enforcement (2026-10-19): app gate `canProcessOrders` (`src/lib/order-permissions.ts`) is shared by the mobile
processing actions and the admin console's reject / reopen / correct / edit actions. The DB trigger
`order_requests_processing_guard` (migration `202610190006`) blocks changes to `status`, `delivery_*` and `admin_memo`
by anyone else even through a direct API call — the row-level UPDATE policy alone let the requester and Field Manager
change them.

Permission registry (2026-10-20): the `order_processor` capability's role defaults no longer include `field_manager`
(`src/config/capabilities.ts` + `capability_roles`, migration `202610200001`). Before this, the user-management screen showed
Field Managers as 「역할로 받음 · 켜짐」 for 주문 처리 although every real gate refused them. A specific Field Manager can still be
given 주문 처리 by individual grant. Owner-equivalent 전무 processes orders like Owner.

Important:

- Part-time Staff can register and view order requests but cannot approve, reject, or mark as ordered.
- Order request approval, rejection, and ordered/completed processing are office-level actions.
- CS Staff is treated as office-level for order request processing in MVP.

## Edit and Delete Permission

### Who can delete

| Role | Own records | Others' records |
|---|---|---|
| developer_super_admin | ✅ | ✅ |
| owner | ✅ | ✅ |
| office_admin | ✅ | ✅ |
| cs_staff | ✅ | ✅ |
| field_manager | ✅ | ❌ |
| staff | ✅ | ❌ |
| part_time_staff | ✅ | ❌ |

"Others' records" = `request.delete_any`. Until 2026-11-10 the registry and DB role table still gave it to field_manager (opposite to
this table) — migration 202611100001 removed it.

### Entry point

- Delete button is accessible directly from the **request list view** (icon button per card).
- Delete is also accessible from the request detail page.

### Deletion behavior

- Hard delete — record is permanently removed.
- Show a confirmation modal before executing.
- Confirmation modal must include the order title to prevent accidental deletion.
- On success, remove the card from the list and refresh.

### Status constraint

- Orders in `ordered` or `received` status: only admin roles can delete (the order may already be placed externally).
- Orders in `requested`, `approved`, or `closed` status: owner can delete.
- The mobile list shows the trash button by the same rule — one shared helper, `canDeleteRequestRecord()` (`src/lib/request-delete-rule.ts`), so UI and server cannot drift (2026-11-10). "Admin" = the `request.delete_any` capability, never a hardcoded role list.
- Removing a row collapses it immediately (`.row-collapse`), light haptic on success, error haptic + row restored on failure.

### Photo limit

- Order photos are capped at **5 per item** (not per order) — intended, keep as is (`order-item-row.tsx`).

### Server-side enforcement

- RLS DELETE policy enforces ownership check for non-admin roles.
- Admin roles bypass ownership check but must still be authenticated org members.
- The server action validates role before executing the DELETE.

## Open Questions

- ~~Should rejected requests be editable and resubmitted?~~ → **해소·구현 완료(2026-07-16):** 어드민 콘솔의
  **재오픈(reopen)** 액션으로 `closed → requested` 되돌리기를 지원한다. 위 "주문·비품 어드민 운영 콘솔"
  참고.
- Should quantity have unit input, such as boxes, pieces, sets?
- Should `delivery_date` allow time input in a post-MVP phase?
- Should photo attachment be added to order requests (deferred)?

## Resolved Design Decisions

- Approval IS required: `requested → approved → ordered` is the enforced path; direct `requested → ordered` is blocked server-side.
- Field Manager cannot process status; only office-level roles can (owner, office_admin, cs_staff, developer_super_admin).
- Items are stored as a single JSONB array, not individual rows, for MVP simplicity.
- `delivery_date` is required (not optional) when marking as ordered.
- **어드민 주문 콘솔 재구축 (2026-07-16 기획 확정, 같은 사이클에 구현 완료):** `/admin/orders`를 운영
  콘솔(4뷰: 현황 보드/목록·이력/배송 예정 캘린더/종결)로 재구축. 배송 캘린더를 어드민에도 신설, 긴급도
  배지+필터+정렬 노출, 거절/재오픈/상태정정/요청수정 4종 신규 서버 액션 추가. `order_requests`에
  `admin_memo` 컬럼 추가(스키마 변경). 상세는 위 "주문·비품 어드민 운영 콘솔" 절.

## 2026-10-26 어드민 예외 개입 · 내보내기 정합성

- 거절(`rejectOrder`) · 재오픈(`reopenOrder`) · 상태 정정(`correctOrderStatus`)은 읽은 상태로 조건부 업데이트(`.eq("status", 읽은 값)`)하고 0행이면 `stale`(동시 변경, 2026-11-10 전엔 `invalid`).
- 정정으로 `ordered` 로 보내려면 배송일이 이미 있어야 한다(없으면 `invalid`). 거절 사유(`admin_memo`)는 종결 건을 되돌릴 때만 지우고, 거절 시 사유를 비워 두면 기존 메모를 유지한다.
- Excel/PDF 내보내기는 기간 · 상태 외에 **긴급도 · 건물 · 검색어**(전체 기록 보기)도 서버에서 같이 거른다 — 화면에 보이는 목록과 같은 결과.

## 2026-11-10 점검 정리

- **실패 이유**: 콘솔 처리 액션은 읽은 뒤 상태가 바뀌었으면 `stale`(예전 `invalid`)을 돌려주고, 콘솔 토스트는 공용 `adminActionErrorMessage`
  (`admin.shared.actionForbidden / actionStale / actionFailed`)로 권한 없음 · 그 사이 바뀜 · 저장 못 함을 나눠 보여 준다(예전엔 「불러오지 못했어요」).
- **정정 → 종결**: 거절과 같은 규칙으로 배송일(`delivery_date` · `delivery_start_date` · `delivery_end_date`)을 비운다.
- **내용 수정(`editOrder`)**: 종결(`closed`) 건은 고치지 않는다(다시 열기 뒤에) — 패널에서도 「요청 수정」이 안 보인다. 화면이 보낸 품목
  목록을 그대로 저장하고, 품목 사진 · id 는 예전처럼 이름이 같거나 같은 자리의 기존 품목에서 물려받는다. 이름 · 수량이 빈 예전 품목은
  원래부터 화면에 안 보이고 저장 때 빠진다(예전 동작 그대로). 품목 규칙은 모바일 등록과 같은 `src/lib/order-item-rules.ts` 하나 —
  이름 필수, 수량은 **0보다 크고 9999 이하인 숫자(소수 허용 — 예전에 저장된 1.5 도 통과)**, 품목명 120자 · 메모 1000자 · 링크 2000자,
  보낸 품목 40개까지(`ORDER_ITEM_LIMITS.maxItems` — 서버 · PC 수정 창 · 모바일 등록 폼 · 「n / 최대」 글이 같이 씀). 걸리면
  `invalid_item`(「품목을 확인해 주세요…」, 주문 콘솔 사전 `wInvalidItem`) · `too_many_items`(`wTooManyItems`). 동시 편집은 행 전체로
  본다 — 창을 연 때의 `updated_at`(`AdminOrderVM.updatedAt`)을 보내 그대로일 때만(읽은 상태 + `updated_at` 조건부 update) 쓰고, 다르면
  `stale`. 모바일 등록은 예전엔 `Number(quantity) > 0` 만 봐서 「1e3」 같은 글이 들어가고 틀린 품목이 말없이 빠졌다 — 이제
  `?error=invalid_item`.
- **처리 창 구조**: 주문 처리 창(`.modal.lfm.owm`)은 transform 가운데 정렬 · 바깥 스크롤을 쓰지 않는다(inset + margin auto, 들어올 때
  opacity 만, `overflow: visible`) — 공용 날짜 피커(기간 `.calpop` 은 fixed, 하루 `.adp__pop` 은 absolute)가 창 안에 그대로 뜨게.
  분실물 처리 창이 되는 이유(`overflow: visible`)와 같다. 요청 수정 창(날짜 피커 없음)만 창 안 스크롤. 하루 달력은 이 창 안에서만
  위로 연다(`.modal.lfm.owm .adp__pop { top: auto; bottom: calc(100% + 6px) }` — 날짜 칸이 창 아래쪽이라 1280×700 에서 아래로 열면
  잘렸다). Esc 는 창이 캡처 단계에서 열린 피커(`.adp__pop` · `.calpop`)가 있으면 무시하고 피커만 닫힌다. 배송일 단추는 분실물 창과
  같은 모양(`.lfm__nf--date`).
- **배송일 수정**: `received`(화면엔 `ordered` 로 보임)도 받는다 — 단추는 보이는데 저장이 막혀 있었다.
- **재검증**: `updateOrderRequestStatus`(승인 · 주문 · 거절) · `updateOrderDeliveryDate` 도 `/mobile/requests` · 상세 · `/admin/orders` 를
  재검증한다. 콘솔의 `router.refresh()` 는 뺐다.
- **내보내기 — 처리 중 보기**: 그 보기에는 기간 고르기가 없는데 숨은 기본 30일이 같이 넘어가 한 달 넘은 요청이 파일에서 빠졌다. 이제
  `scope: "open"` — 기간 없이 **종결 안 된 주문 전부**(건물 고르기만 따름). 전체 기록 보기는 그대로(기간 · 상태 · 긴급도 · 건물 · 검색어).
  규칙은 `src/lib/orders-export-filter.ts`.
- **DB — 등록 막기**: 주문 처리 권한(`order_processor`)이 없으면 `requested` · 빈 배송일 · 빈 관리자 메모로만 INSERT 된다(트리거
  `enforce_order_request_insert`, 202611100001). 예전 보호 트리거는 UPDATE 만 봤다.
- **다시 보내기**: 같은 요청 id 로 다시 보내면(첫 번째가 이미 저장됨) 내 행일 때 성공으로 넘긴다(`isOwnResentRequest`).
- **삭제**: 공용 `src/actions/request-delete.ts` 가 `canDeleteRequestRecord` 하나로 판정하고, 읽은 상태 그대로인 행만 지우며 지운 행 수를 본다
  (읽은 뒤 `ordered` 로 넘어간 주문을 작성자가 지우던 틈을 막음).

## 실시간 갱신 (2026-10-29)

- 요청 목록 · 상세(PC · 모바일) · 모바일 홈 활동 · PC 대시보드가 새로고침 없이 바뀐다 — 누가 올리거나 상태를 바꾸면 열어 둔 화면에 바로 보인다.
  `requestLiveSources()` (`src/lib/live-sources.ts`) → `<LiveRefresh>`. 남이 **지운** 건은 다음 갱신 때 빠진다(삭제 신호 없음).
  공용 규칙: `docs/product/16-mobile-navigation.md` 「실시간 갱신 — 공용」.

## 등록 폼 unslop 다듬기 (2026-12-01, 시안 https://claude.ai/artifact/6Zu1WapgxDVznJPz22sASm)

- **주문 요청 폼**: 왼쪽 = 건물 + 품목 / 오른쪽 = 긴급도 · 사유 · 보내는 사람 · 오류 · 「주문 요청 보내기」(확인 시트의 보내기도 같은 문구). 보내는 사람은 맨 위 칸에서 보내기 위 한 줄로 이동. 긴급도 `.ofw-seg` 는 전체 폭 2칸(높이 38 · 반지름 12/9).
- 건물 고르기 자리 표시 글은 수리 · 분실물과 같은 「건물 선택」.
- 자리 표시 글을 세 폼이 같게(건물 선택 · 건물을 먼저 골라 주세요 · 객실 선택, 끝에 「…」 · 마침표 없음). 「보내는 사람 {이름}」은 칸이 아니라 보내기 단추 바로 위 조용한 한 줄(`RequesterLine`) — 세 폼 같은 자리. 서버 값은 원래 읽기 전용 칸이 보내지 않았고(보고자는 서버가 세션에서 채움) 숨은 입력도 그대로다.
- 폴드(≥600px): 한 열 600px. 태블릿(≥1000px · ≥600px 높이): 최대 980px 왼쪽 정렬, 제목 28/34, 폼은 두 칸(1.15fr | 1fr, 간격 56) · 오른쪽 칸은 `sticky top 24`. 폰 · 폴드는 같은 묶음이 한 열로 쌓이고 구분선은 그대로(`.ofw-col-r > .ofw-sec:first-child`). 불만 접수 폼은 `.is-split` 을 쓰지 않아 그대로.
- 누르면 `scale(.97)`(160ms), 움직임 줄이기에서는 끈다.

### 2026-12-22 품목 사진
품목별 5장 한도에 준비 중인 사진도 포함한다. 준비 중 기존 사진을 지우면 남은 목록에만 새 사진을 더한다. 모든 품목의 사진 준비가 끝나야 보내기 확인창을 열 수 있다. 품목 삭제와 화면 이탈 때 미리보기 주소를 해제한다.
