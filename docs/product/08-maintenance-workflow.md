# Maintenance Workflow

## 모바일 입력과 선택 (2026-12-17)

수리 종류와 긴급도 버튼은 높이를 최소 44px로 맞추고 제목·설명 입력 안내는 공통 보조 글자색을 쓴다.

## 현장 처리 저장 중 입력 보호 (2026-12-17)

사진 업로드와 저장이 끝날 때까지 현장 처리 영역을 잠근다. 저장 중 추가한 사진이나 메모가 저장 결과에서 빠지는 일을 막는다. 실패하면 기존 입력을 유지하고 다시 편집하거나 저장할 수 있다. `scripts/dev/mobile-handling-check.mjs`로 중복 저장과 실패 후 재시도를 확인한다.

## 모바일 등록 화면 (2026-12-17)

공백 없는 긴 요청자 이름은 칸 안에서 줄을 바꿔 표시한다. 세 언어와 네 가지 화면 너비를 `scripts/dev/mobile-request-layout.mjs`에서 검사한다.

## 모바일 등록 재시도 (2026-12-16)

등록 요청 중 연결이 끊기면 확인창에 오류를 표시한다. 저장 여부가 불확실하므로 처음 제출한 내용과 사진, 요청 ID로만 다시 보낸다. 이때 배경 터치나 아래로 쓸어내리기로는 닫히지 않는다. 목록 버튼을 눌렀을 때만 사진을 삭제하지 않고 요청 목록으로 돌아간다. 로그인과 완료 화면 이동은 그대로 따른다.


## Purpose

The maintenance workflow is used to report problems or field issues that regular staff or part-time staff cannot resolve themselves.

This includes broken items, missing items, facility issues, cleaning condition issues, and other operational problems that need follow-up.

## Required Fields

`maintenance_reports` 실제 컬럼 (2026-07-14 백엔드 연동 기준). 스키마 원본은
`docs/engineering/04-data-model.md`, 마이그레이션은 `supabase/migrations/202607160001_maintenance_backend.sql`.

```txt
id
organization_id
reported_by_user_id
room_label                -- 자유 텍스트. property_id / room_id FK는 없다.
is_building_only          -- 객실 없는 건물 단위(공용부) 신고
property_name             -- 건물명 스냅샷
issue_title
description
category                  -- maintenance_category enum (10종)
priority                  -- maintenance_priority enum (low/normal/high/urgent)
status                    -- maintenance_status enum (open/in_progress/closed/cancelled)
image_urls                -- 신고 사진 (≤5)
resolution_image_urls     -- 완료(수리 후) 사진 (≤5, 선택)
resolution_memo           -- 처리 메모 (신고 시 description과 별개)
completed_at              -- closed/cancelled 로 갈 때 기록, 재오픈 시 null
completed_by              -- 완료/무효를 처리한 사람
completed_by_admin        -- 관리자 예외 개입으로 종료됐는지
cleaning_session_id       -- 청소 중 신고 시 연동
reservation_id
guest_name
created_at
updated_at
```

**담당자(assignee) 컬럼은 없다** — 배정 개념 자체가 없다(아래 "성격" 절 참고).

> 이 문서는 오랫동안 위치를 `property_id`/`room_id` FK로, 메모를 `memo`로 적어 두었지만 실제 구현은
> 그런 적이 없다. 위 목록이 실제 스키마다.

## Field Meaning

### Room / Property

Required (building). Room is optional.

The request must be connected to a property (building) and, when applicable, a room/unit.

**Room dropdown collapses sub-units (2026-07-14):** the create form's room dropdown lists
`displayRoomLabel` (not `canonicalRoomLabel`), so Arakicho sub-units — 201 / 201_2 = the same physical
room with two Beds24 accounts — collapse to a single "201" entry, matching the reservation calendar's
room axis. Applies to the maintenance and lost-found **create forms** and the **cleaning-linked forms**
(`maintenance-linked-form.tsx` / `lost-found-linked-form.tsx`), which also collapse the inherited
session room to `displayRoomLabel`. The `cleaning_session_id` FK still links the report to the exact
cleaning session regardless of the room label, so linking is unaffected — only the displayed/stored
room label is normalized.

**Server validation must match (2026-07-14):** because the forms now submit the collapsed
`displayRoomLabel` ("201"), the create actions validate against `displayRoomLabel` too —
`createLostItem` (`item.displayRoomLabel === roomLabel`) and the reservation cross-check in both
`createLostItem` / `createMaintenanceReport` compare `getDisplayRoomLabel(...)` on both sides.
Otherwise, in periods when a room's only active Beds24 account is a "_2" sub-unit (base "201"
inactive), a "201" submission would fail catalog/reservation validation and the report would not save.
The manual **cleaning** start form (`manual-cleaning-form.tsx` / `buildManualRoomOptions`) likewise
collapses its room options to `displayRoomLabel` (keeping the canonical `sessionRoomLabel` as the stored
value for session matching). Cleaning's session↔reservation MATCHING keys stay canonical (unchanged).

**Shared display resolver fixed (2026-07-14):** `resolveRequestLocation` / `resolveRequestCatalogLocation`
(`src/lib/request-location.ts`) previously returned `canonicalRoomLabel` ("201_2") as the display value
on a catalog match. They now return `displayRoomLabel` ("201") and also match on `displayRoomLabel`
(so records stored as the collapsed "201" still recover their building). This fixes the **admin
maintenance/lost-found/orders lists** and the **cleaning + request Excel/PDF exports** (CSV export was
later removed org-wide — see "2026-07-14 어드민 수리/점검 내보내기" below), which route through
this helper, in one place. The `canonicalRoomLabel` field it returns stays canonical (matching consumers
like the linked forms are unaffected). **Attendance** room display (payroll export cleaning column,
work-context) already collapses via `summarizeCleaningRoomLabel`/`getDisplayRoomLabel` — OK. Still
pending: `admin-cleaning.ts` (`room: canonicalRoomLabel`, admin cleaning console — being rebuilt in a
separate track), and **historical records** already stored as "201_2" before these fixes show "201_2"
on their echo-path detail pages (a data-backfill item, not a code bug).

**Cleaning session-label displays collapsed (2026-07-14):** four feeds rendered the raw stored cleaning
**session** label ("아라키초A 201_2", canonical for matching) without collapsing. New shared helper
`getDisplaySessionRoomLabel` (`room-label-normalization.ts`) collapses it ("→ 아라키초A 201") and was
applied at: mobile home "today's activity" cleaning row + in-progress card (`src/app/mobile/page.tsx`
`localizeRoomLabel` now strips the sub-unit), admin dashboard-home in-progress cleaning card
(`src/lib/admin-dashboard.ts`), and the transport-reimbursement statement (`src/lib/transport-reimbursement.ts`).
Session↔reservation MATCHING keys stay canonical. This closes the third audit; no remaining code spot
(dashboard or mobile) shows "201_2" except the rebuild-pending admin cleaning console and pre-fix
historical data.

**Building-only reports (2026-07-14):** the mobile create form (`maintenance-create-form.tsx`) shows a
**"건물 전체"(whole building)** option at the top of the room dropdown — for common-area / building-level
issues with no specific room (also available for buildings that have no room catalog entries). Selecting
it sets `is_building_only = true` and stores the fixed value **`"-"`** as `room_label` (2026-10-26 — until then the
form stored the reporter's *translated* label "건물 전체" / "建物全体" / "Whole building" in `room_label`, so other-language
readers saw it untranslated). The dropdown value is a fixed token (`__building_only__`), never the label. Readers draw the
room slot from the flag — mobile list (`requests-filter-view.tsx`) and mobile detail (`requests/maintenance/[id]/page.tsx`)
show the viewer's `maintenance.form.roomBuildingOnly` (ko/ja/en), the admin console already shows no room. This also
fixes old rows whose `room_label` still holds a translated label. `property_name` still carries the building. The
linked/from-cleaning form keeps its fixed room and has no building-only option.

### Description

Optional (2026-11-16: 폼 · 서버 모두 선택 — 문서를 코드에 맞춤).

Free text explanation of the issue.

### Photos

Optional but strongly recommended when the issue is visual.

Implementation: photos are stored as `image_urls text[]` on the `maintenance_reports` table, uploaded to the `request-images` Supabase Storage bucket. Client-side compression is applied before upload.

Limit:

- Maximum 5 photos per maintenance report.
- Server check (2026-10-26): every URL must be our Storage `request-images` URL directly under
  `{orgId}/maintenance-reports/{requestId}/` (shared `isOwnStoragePublicUrl()`, `src/lib/storage-url-guard.ts`).
- **Upload owner = the client hook `usePhotoUpload` (2026-10-26).** If the insert fails the server no longer deletes the
  uploaded photos — the form re-sends the same request id and the same URLs, and the server used to delete them first, so
  the retried report pointed at deleted files. Photos are removed only when the user abandons the confirm sheet.

Compression:

- Resize long edge to max 1600px.
- Use JPEG/WebP compression around 70-80% quality.

### Priority

Required. Default `normal`.

DB enum `maintenance_priority`:

- low
- normal
- high
- urgent

> 2026-07-14 이전에는 신고 폼에 우선순위 칩 4개가 렌더됐지만 **폼에 실리지도 않았고**(hidden input이
> 없었다) 저장할 컬럼도 없었다. 사용자가 고른 값이 그대로 버려졌다. 이제 실제로 저장된다.

### Reported By

Required.

The app should automatically store the user who reported the issue.

### Status

Required.

Implemented DB enum values (maintenance_status) — **4-state as of 2026-07-14**:

- open (접수)
- in_progress (처리중)
- closed (완료)
- cancelled (무효)

**`resolved`는 2026-07-14에 폐기됐다.** 현장이 "해결"과 "완료"를 구분할 수 없어 두 상태가 실질적으로
같게 쓰였다. 마이그레이션 `202607160001`이 기존 `resolved` 행을 `closed`로 병합한 뒤 enum을 재생성한다
(되돌릴 수 없음). 대신 `cancelled`(무효)가 추가됐다 — 잘못된·중복 신고를 하드 삭제하는 대신 감사 흔적을
남기기 위해서다.

**재오픈 허용**: `closed`/`cancelled`를 다시 `open`/`in_progress`로 되돌릴 수 있다(실제로 안 고쳐진
경우). 재오픈하면 `completed_at` / `completed_by`가 초기화된다.

**완료시각 · 처리자는 "진행 → 종료"로 넘어가는 순간에만 찍는다(2026-10-26).** 이미 종료된 건의 메모 · 사진만 고치거나
완료 ↔ 무효로 바꿔도 `completed_at` / `completed_by` 는 그대로다(예전엔 다시 저장할 때마다 지금 시각 · 저장한 사람으로 덮였다).
저장은 화면을 열 때 본 상태(`expectedStatus`) 그대로일 때만 된다 — 그 사이 다른 사람이 상태를 바꿨으면
「방금 다른 사람이 이 신고를 바꿨어요」(`errors.status_conflict`)로 막고 덮어쓰지 않는다(`.eq("status", 읽은 상태)` 가드도 같이).

### Memo

Optional.

**처리 메모(`resolution_memo`)** — 현장이 확인·수리한 내용을 남긴다. 신고 시 작성하는 `description`과
별개이며, 신고 폼이 아니라 **상세 화면의 "현장 처리" 블록**에서 입력한다.

> 2026-07-14 이전에는 신고 폼에 "메모" 입력칸이 있었지만 `name` 속성이 없어 **아무것도 저장되지
> 않았다**. 그 죽은 입력칸은 제거됐다.

### Resolution photos

Optional. 완료(수리 후) 사진을 최대 5장 첨부할 수 있다. **강제가 아니다.**

- 신고 사진(`image_urls`)과 분리해 `resolution_image_urls`에 저장한다.
- 스토리지 경로도 분리: `{orgId}/maintenance-resolutions/{reportId}/{file}`
  (신고 사진은 `{orgId}/maintenance-reports/…`). 같은 `request-images` 버킷.
- 압축·용량·타입 정책은 신고 사진과 동일하다.
- **이어 붙이기(2026-10-26).** 현장 처리에서 저장할 때 새로 고른 사진만 보내고, 서버가 이미 저장된 사진 뒤에 붙인다
  (예전엔 새 목록으로 통째로 바꿔서 상태만 바꿔 다시 저장하면 이전 사진이 사라졌다). 합친 장수도 5장 — 넘으면
  `too_many_photos`. 업로더는 남은 장수(5 − 저장된 장수)만 고르게 하고, 다 찼으면 업로더 대신 안내 한 줄.
- 주소 검사는 공용 `isOwnStoragePublicUrl()`(`src/lib/storage-url-guard.ts`) — 우리 Supabase 호스트 · `request-images`
  버킷 · `{orgId}/maintenance-resolutions/{reportId}/{파일}` 바로 아래만 통과.
- 저장 중(사진 올리기부터 서버 저장까지) 버튼은 한 덩어리로 잠기고, 저장에 성공하면 고른 사진을 비운다. 저장이
  실패하면 방금 올린 사진을 저장소에서 지운다.

## Categories

DB enum `maintenance_category` (10종, 2026-07-14 확정). Default `other`.

> 모바일 폼에는 그전까지 **다른 8종**(electric / water / hvac / appliance / lock / internet /
> amenities / other)이 렌더됐지만, 서버 액션이 `formData`의 category를 읽지 않아 **한 번도 저장된 적이
> 없었다**. 따라서 아래 10종으로 교체하는 데 데이터 마이그레이션이 필요하지 않았다.

Confirmed categories:

- electric
- water
- air_conditioning_heating
- wifi
- furniture
- appliance
- cleaning_condition
- supplies
- damage
- other

Display labels:

```txt
electric: 전기 / 電気 / Electric
water: 수도 / 水道 / Water
air_conditioning_heating: 에어컨/난방 / エアコン・暖房 / AC & Heating
wifi: 와이파이 / Wi-Fi / Wi-Fi
furniture: 가구 / 家具 / Furniture
appliance: 가전 / 家電 / Appliance
cleaning_condition: 청소 상태 / 清掃状態 / Cleaning Condition
supplies: 소모품 / 消耗品 / Supplies
damage: 파손 / 破損 / Damage
other: 기타 / その他 / Other
```

## Important Product Note

This module is not only for repair work.

It should also support cases where:

- Something is broken
- Something is missing
- Something looks wrong
- A guest-facing issue needs follow-up
- Part-time staff cannot resolve the issue themselves
- The issue needs manager or office attention

## Creation Entry Points

Maintenance requests can be created from:

- Maintenance tab
- Quick action on mobile home
- Active cleaning timer
- Admin web
- ~~Reservation calendar linked action (`/mobile/maintenance/new?reservationId=...`)~~ — 대시보드 예약 패널의 수리 접수 링크는 **2026-12-11(N2.5)에 뺐다**. 대시보드는 모바일 화면으로 넘어가지 않고, 대시보드에는 수리 접수 화면이 없다. 모바일 안의 같은 주소는 그대로.

Implementation note (2026-07-09):
- The reservation-calendar linked action is now implemented.
- When entered from `/admin/calendar`, the mobile form pre-fills the building / room / guest
  context from the linked reservation and stores `reservation_id` when the submitted room context
  still matches that reservation server-side.
- Standalone manual creation still works without any reservation context.
- 저장 중에는 확인 시트를 닫을 수 없다(2026-11-24) — 사진 올리는 중 · 저장 요청이 가는 중에는 [취소] · 바깥 누르기 · 아래로 끌기 · Esc · 뒤로가기가 먹지 않는다. 닫히면 방금 저장되는 기록의 사진을 지우기 때문(`canDismissConfirmSheet`).

## Visibility

All users can create and view maintenance requests.

The Requests tab should include:

- All maintenance requests
- My registered maintenance requests

Default mobile behavior:

- `All` scope should be the default list mode in `/mobile/requests`.
- `My registered maintenance requests` should be available via an explicit scope filter/toggle.

## Status Change Permission

**상태를 바꾸는 권한 = 권한 키 `maintenance_status_change` 하나** (2026-11-10 정리 — 예전 목록은 실제와 달랐다).

- 역할 기본으로 받음: 개발자 · 어드민 · 오피스 관리자 · CS 관리자 · 현장 관리자
- 역할로는 못 받음: 아르바이트 리더(staff) · 아르바이트(part_time_staff) — 필요한 사람에게 개인 부여로 켠다(차단도 사람마다)
- **신고자 본인이라고 바꿀 수 있는 것은 아니다.** 키가 없으면 자기 신고도 상태 · 처리 칸 · 본문 · 사진을 못 바꾼다.
- 같은 키가 모바일 「현장 처리」(`updateMaintenanceHandling`) · PC 콘솔 강제 완료 / 무효(`applyMaintenanceException`) · DB 를 함께
  지킨다 — DB 트리거 `enforce_maintenance_report_processing`(202611100001)이 키 없는 사람의 수정과, 처음부터 처리된 상태로
  넣는 등록(`open` 이 아니거나 완료 칸 · 처리 메모 · 완료 사진이 채워진 INSERT)을 막는다. 외래 키 `on delete set null`(청소 기록 ·
  예약 · 처리자 프로필 삭제)은 막지 않는다. service_role · cron 은 통과.

**어디서 바꾸는가 (2026-07-14):** 현장이 **모바일 상세 화면의 "현장 처리" 블록**에서 바꾼다
(상태 + 처리 메모 + 완료 사진을 한 번에 저장). 어드민 콘솔의 예외 개입은 아래 별도 절 참고.

> 2026-07-14 이전에는 **모바일에 상태 변경 UI가 아예 없었다.** 상세 화면은 상태를 보여주기만 했고,
> 상태를 바꿀 수 있는 경로는 어드민 상세 페이지 하나뿐이었다 — 이 문서가 못박은 규칙이 구현된 적이
> 없었다. 또한 RLS UPDATE 정책에서 `staff`가 빠져 있었다(문서가 정답이라 정책을 정정했다).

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

남의 것 삭제 = 권한 키 `request.delete_any`(역할 기본: 개발자 · 어드민 · 오피스 · CS). 2026-11-10 까지 앱 · DB 표에 현장 관리자가
들어 있어 이 표와 반대로 열려 있었다 — 202611100001 이 뺐다. 삭제는 모바일 · PC 모두 공용 `src/actions/request-delete.ts` 하나로
(판정 `canDeleteRequestRecord`, 읽은 상태 그대로인 행만 지우고 지운 행 수 확인 — 0행이면 「그 사이 바뀜」).

### Entry point

- Delete button is accessible directly from the **request list view** (swipe action or icon button per card).
- Delete is also accessible from the request detail page.

### Deletion behavior

- Hard delete — record is permanently removed. 삭제 성공 뒤 신고 사진 · 처리 사진도 스토리지(`request-images`)에서 지운다(그 기록 폴더 `조직/폴더/기록 id/` 안의 파일만, 실패해도 삭제는 성공 — best-effort, 2026-11-25, `src/actions/request-delete.ts`).
- Show a confirmation modal before executing.
- Confirmation modal must include the record title/name to prevent accidental deletion.
- On success, navigate back to the list and refresh.

### Server-side enforcement

- RLS DELETE policy enforces ownership check for non-admin roles.
- Admin roles bypass ownership check but must still be authenticated org members.
- The server action validates role before executing the DELETE.

When created from an active cleaning timer, the request should automatically link to:

- Cleaning record
- Property
- Room/unit
- Reporter
- Reported time

## Open Questions

대부분 2026-07-14에 확정됐다. 남은 것은 알림 하나뿐이다.

| 질문 | 결론 |
| --- | --- |
| 긴급 건에 푸시 알림을 보낼 것인가? | **예 — 알림 일괄 N2(2026-12-11, 커밋 전).** 긴급도 「긴급」으로 저장되면 ★ 급한 알림 `maintenance.urgent`(받는 사람 = `maintenance_status_change`, 근무 중 먼저 → 10분 안에 확인 없으면 다음 사람, `docs/planning/24a` §2) — 앱 안 알림 + 「이 기기에서 알림 받기」를 켠 기기에 웹 푸시(잠금 화면 글 = 「긴급 수리 신고 · {건물 방} 에 급한 수리가 필요해요」, 손님 정보 없음). 누가 **상태를 바꾸거나**(접수 → 처리중 등), 어드민이 강제 완료 · 무효로 하거나, 신고를 지우면 넘기기가 멈춘다(메모 · 사진만 고친 저장은 그대로). 신고 저장은 알림 실패와 상관없이 그대로. 중요도는 만든 뒤 바꾸는 길이 없어 「긴급으로 올리기」 알림은 없다. |
| 완료 사진을 필수로 할 것인가? | **아니오.** 선택적 첨부만 허용 (`resolution_image_urls`, ≤5). |
| 비용을 추적할 것인가? | **아니오.** 범위 밖. |
| 담당자 배정을 지원할 것인가? | **아니오.** 배정 개념 자체를 두지 않는다. |
| 제출 후 본문(제목·설명·카테고리·우선순위·사진)을 수정할 수 있는가? | **아니오.** 편집 경로를 두지 않는다 — 접수된 신고는 사실 기록이다. 잘못 올린 건은 삭제(본인) 또는 무효 처리(어드민)로 정리한다. 상세에서 할 수 있는 쓰기는 "현장 처리"(상태·처리 메모·완료 사진)뿐이다. |

## 화이트 리디자인 (2026-10-13, 시안 Maint-PC · MaintList-PC · MaintDone-PC · Req-Phone · ReqDetail-Phone · Req-Fold · Req-Tablet)

- **PC 현황 보드**(`maintenance-console.tsx` · `maintenance-board.tsx`): 맨 위 보기 탭(현황 보드 · 목록·이력 · 완료, 아이콘 없음) + 「● 실시간 · 방금 갱신」(누르면 새로고침, 점이 은은하게 퍼짐) → 보드에서만 숫자 다섯(접수 · 처리중 · 긴급 · 오래된 미해결 · 완료) → 「처리는 보통 현장에서 · 예외만 여기서 · 정렬: 긴급 → 오래된 순」 한 줄(ja · en 도 같은 뜻).
  열은 상자 없이 점 · 이름 · 건수, 카드는 옅은 회색 바탕(고르면 옅은 보라) — 머리 한 줄(우선순위 · 분류 · 재실 중, 긴급은 숨쉬는 빨간 점) · 제목 · 호실 · 건물 · 신고자 | 사진 n · 경과(72시간 넘으면 주황 굵게). 누르면 살짝 눌림.
- **PC 상세 패널**(`maintenance-detail-panel.tsx`): 위 한 줄(우선순위 · 상태 · 분류) + 삭제(빨간 휴지통) · 닫기 → 제목 → 호실 · 건물(· 오래 방치) → 재실이면 경고 한 줄(게스트 · 숙박 기간) → 사진 → 설명 → 정보 줄(신고자 · 접수 시각 · 경과 · 완료 · 연동(청소 세션 / 예약) · 처리 메모) → 완료면 완료 사진 → 아래 「관리자 예외 개입」 강제 완료 · 무효 처리. 칩 · 상자 · 아래 「닫기」 버튼 제거.
- **모바일 요청 목록**(`requests-filter-view.tsx` · `/mobile/requests`): 옅은 타일 셋(분실물 등록 · 수리 요청 · 비품 주문) → 글자 탭 **전체** · 수리 요청 · 분실물 · 비품 주문(건수) → [전체 | 내 요청] 토글 · 기간/필터(주문이면 납품 달력) → 날짜 묶음의 **한 줄 행**(종류 아이콘 · 제목(긴급) · 「호실 · 건물 · 신고자 · 시각(어제 전이면 날짜)」 · 상태 색 글자 · 권한 있으면 작은 휴지통).
  (2026-11-27: 날짜 묶음 → 「진행 중 · 끝남」 묶음, 시각 → 줄 오른쪽 상태 아래 「M/D」, 긴급은 글자 하나 — 문서 16 「요청함 · 직원 목록 unslop」.)
  **「전체」 탭을 다시 넣었다**(예전 「한 종류씩만」 결정을 사용자 승인으로 바꿈 — 세 종류를 날짜순 한 목록으로, 기본값). 카드 · 사진 · 메모 · 배지 · 위 「열린 n건」 표시는 뺐다. 칸 모드에서 고른 줄은 테두리 대신 옅은 보라 바탕.
- **모바일 수리 상세**(`/mobile/requests/maintenance/[id]` · `maintenance-handling-form.tsx`): 카드 대신 위 한 줄(우선순위 · 상태 · 분류 · 청소에서 등록) → 제목 → 「호실 · 건물 · 신고자 · 7/15 03:02」 → 연결된 예약 · 게스트 → 사진 → 설명 → 정보 줄 → (처리 결과) → **현장 처리**: 4칸 상태 토글 · 테두리 이름표 「처리 메모」 · 완료 사진 · 저장(저장되면 초록 체크 + 성공 진동, 2초 뒤 원래대로). 저장 · 권한 · 업로드 동작은 그대로.
- **수리 신고 폼**(`/mobile/maintenance/new` · `maintenance-create-form.tsx`, 2026-10-14 시안 MaintNew-Phone · MaintNewConfirm-Phone · MaintNew-Fold): 제목 「수리 신고」 + 한 줄 → 이름표 칸 건물 · 객실(맨 위 「건물 전체」, 칸 아래 안내 한 줄) → 문제 제목 → **카테고리는 3칸 타일**(사용자 승인) → 긴급도 4칸(긴급은 빨강) → 설명(선택) → 사진 → 신고자(자동) → [수리 신고 보내기] → 확인 시트(위치 · 카테고리 · 긴급도 · 사진 · [취소][보내기]). 「청소로 돌아가기」는 청소에서 넘어왔을 때만.

### HIG 다듬기 2차 — 모바일 요청 목록 (2026-10-19, 시안 A2Req-* · 지금 A2ReqNow-* 나란히)

기능 · 배치는 그대로, 크기 · 글자 · 줄만(`src/components/requests/requests-list.css`):
- 줄 사이 선: 모든 줄 **아래** · 화면 끝부터 긋던 것 → **줄 사이에만, 글자 시작점 44부터**(공용 구분선 규칙, 마지막 줄 아래 없음). 분실물 반환 · 폐기 내역 줄은 앞 아이콘이 없어 내용 여백부터. 칸 모드 고른 줄 위아래 선은 숨김.
- 날짜 묶음 제목 「오늘 · 어제 · 이전」 13/700 + 아래 줄 → **17/600 · 높이 44, 아래 줄 없음**, 건수 15.
- 줄 제목 15/600 → 16/500, 아래 줄 · 「긴급」 12 → 13. 상태 글자 13/600 그대로.
- 종류 탭 아래 끝까지 긋던 선은 뺐다(2026-10-20, 연차 신청 내역과 같게 — 고른 탭 밑줄만).
- 누르는 자리 44: 종류 탭(40 → 44) · 「전체 | 내 요청」(보이는 36) · 납품 달력 · 기간 버튼(36 → 44) · 반환 · 폐기 내역 링크 · 휴지통(보이는 30).
- **unslop 다듬기 (2026-11-16, 시안 캔버스 RJKNQ1BdHy5ssjBYp9iU74)**: 글자 굵기 700~900 → 600(제목 · 열 머리 · 버튼), 위치 · 신고자 · 경과는 400~500.
  PC 보드 열 머리 숫자는 테두리 없이 글자만, 목록 「번호」 열(신고 id 앞 6자리)과 신고자 이니셜 원은 뺐고, 우선순위 · 상태는 배경 알약 대신 6px 점(상태) · 글자(우선순위)로, 경과는 경고 삼각형 없이 색만. 한 채짜리 건물(방 이름 = 건물 이름)은 위치를 한 번만 — PC 목록 · 패널 · 검색은 `placeLine()` · `distinctRoom()`(`src/lib/place-label.ts`), 모바일 목록은 같은 값 한 번만 찍는 규칙.
  연동 정보 판정은 `linkedOf()`(`maintenance-console-data.ts`) 한 곳 — 예전엔 재실이면 예약 링크를 숨겨 위 재실 경고(예약 있음)와 아래 「연동된 청소 · 예약 없음」이 어긋났다. 이제 예약이 있으면 재실이어도 링크가 보인다.
  모바일 상세: 사진은 96px 가로 줄(`MaintenancePhotoStrip`, 공용 `AnnouncementImageGrid` 는 그대로), 「연결된 컨텍스트」 → 「연결된 예약」(`maintenance.linkedReservation`), 예약 ID(uuid) 줄과 머리줄과 겹치는 「건물」 줄 삭제, 제목 22/600.
  새 신고 폼 선택지 · 설명 placeholder 끝의 「…」 · 마침표 제거. 공용 요청 목록: 「폐기 예정」은 빨간 점 + 글자, 「내 등록」 → 「내 요청」 한 이름(`filterScopeMine` 키 삭제), 상태 글자 500.
  모바일 목록 줄의 휴지통은 **그대로 둔다** — 모바일 상세에는 삭제 버튼이 없어(삭제는 PC 패널 · 목록뿐) 빼면 모바일에서 지울 길이 없다.
- 글자 15: 위 설명 줄 · 바로 만들기 칸(아이콘 22) · 기간 · 필터 · 「전체 | 내 요청」 · 빈 화면.

## 설계 원칙 — 감시 + 이력 + 예외 개입 (확정, 2026-07-14)

수리·점검은 **관리자가 배정·처리하는 콘솔이 아니다.** 유지보수 인력도 결국 현장이라, 신청이 등록되면
**현장이 모바일에서 보고 직접 가서 처리**한다(확인 · 상태 갱신 · 처리 메모 · 완료 사진 전부 모바일).

- **배정 개념이 없다.** `assignee` 컬럼도, 배정 UI도 만들지 않는다.
- 대시보드의 역할 = **감시(oversight) + 이력(record) + 예외 개입**.
- **예외 개입 = 강제 완료 / 무효 처리 / 삭제** 3종. 청소의 강제완료와 같은 철학이다. 권한은 2026-11-10 부터 모바일 상태 바꾸기와
  **같은 키 `maintenance_status_change`** — 그 전엔 청소 강제완료 게이트(`cleaning.force_complete`)를 잘못 써서 모바일에서 못 바꾸는
  사람이 콘솔에서는 닫을 수 있었다. 키가 없으면 패널의 강제 완료 · 무효 단추가 안 보인다(서버가 다시 본다).
- 무효(`cancelled`)는 **삭제의 대안**이다. 잘못된·중복 신고를 하드 삭제하는 대신 감사 흔적을 남긴다.
  삭제는 정말 불필요할 때만.

구현 상세(3뷰 구성 · KPI · 파생 값 · 파일 목록)는 아래 "디자인 + 백엔드 연동" 절이 기준이다.

### 범위에서 제외

- ❌ **담당자 배정** (배정 개념 없음)
- ❌ 관리자 능동 처리 콘솔 (처리는 모바일 현장)
- ❌ 완료 사진 **필수화** (선택적 첨부만 허용)
- ❌ 비용 추적
- ❌ **Excel/PDF 내보내기** (2026-07-14 확정 — 아래 "내보내기" 절)
- ❌ 급한 건 알림 발송 · **긴급 상시 배지** — 알림은 개발 완료 후 출시 전 단계에서 일괄 구현한다.
  그 전까지는 전부 테스트 버전이라 긴급 가시성은 알림 단계에서 처리한다. (유일하게 남은 후속 항목)

## 2026-07-14 어드민 수리·점검 대시보드 — 디자인 + 백엔드 연동 (완료)

> **상태:** 화면(디자인) 100% 이식 **+ 실데이터 연동 완료 + 모바일 현장 처리 UI 신설**.
> 청소 콘솔과 같은 순서를 따랐다 — 디자인 포팅 → 실데이터 연결.
>
> 마이그레이션 `202607160001_maintenance_backend.sql`은 **원격 Supabase에 적용 완료**(2026-07-14, 대표
> 직접 실행). 컬럼 22개 · enum 3종 · 인덱스 2개 · RLS/storage 정책 반영을 DB에서 직접 대조 확인했다.
> 적용 시점에 테이블 행이 0개였으므로 `resolved` → `closed` 병합과 건물 전체 backfill은 모두 0건이었다.
>
> ✅ **완료 확정 (2026-07-15).** 라이브 DB에 사진 첨부 테스트 신고 6건(상태 4종·긴급·72h 초과·건물
> 전체·완료사진 포함)을 삽입해, 신고 사진(`maintenance-reports/`)과 완료 사진
> (`maintenance-resolutions/`)의 스토리지 업로드·public 읽기를 실제로 검증했다 — 둘 다 인증 없이
> `HTTP 200 image/png`. 코드로 검증되지 않았던 마지막 경로(완료 사진 storage 정책)가 닫혔다.

`/admin/maintenance`가 기존 목록 카드 화면에서 **운영 콘솔**로 교체됐다. Claude Design 핸드오프
(`Foldy 수리 점검 (admin)/수리 점검 현황 (admin).html`)를 그대로 옮긴 것으로, 위 "설계 원칙" 절의
스펙을 화면으로 구현한 결과다.

### 구성 (3뷰)

- **KPI 스트립(5칸)**: 접수 · 처리중 · 긴급 · 오래된 미해결 · 완료.
- **현황 보드**: 상태 3칼럼 — **접수 / 처리중 / 무효**. 완료(closed)는 누적 데이터라 보드에서 빼고
  별도 "완료" 뷰에서만 본다. 카드에 우선순위·카테고리·사진 수·위치·재실 중·신고자·경과시간.
  정렬은 우선순위 → 오래된 순. 보드에만 「처리는 보통 현장에서 · 예외만 여기서」 안내 + 실시간 동기화 칩.
- **목록 · 이력**: 기간(공용 `AdminDateRangePicker`) + 상태·우선순위·카테고리·건물·신고자 드롭다운
  (`AdmDropdown`) + 검색. 완료 건은 제외.
- **완료**: 같은 필터바에서 상태 드롭다운만 빠지고, 완료시각·완료 처리자 컬럼이 추가된다.
- **우측 상세 패널**: 재실 경고 → 신고 사진 → 설명 → 기본 정보 → 처리 메모 → 완료 사진(closed 전용)
  → 연동(청소/예약) → 모바일 처리 안내 → **관리자 예외 개입**(강제 완료 / 무효 처리 / 삭제).
- **확인 모달** 3종: 강제 완료(`btn--pri`) · 무효 처리(`btn--warnsolid`) · 삭제(`btn--danger`).
  세 가지 모두 사유 메모(선택)를 받는다.

### 파생 값 (저장하지 않는다)

- **재실 중** = 연동 예약의 `check_in ≤ 오늘(Tokyo) < check_out`. 조회 시 계산.
- **오래된 미해결** = `open` 상태이면서 접수 후 **72시간** 초과.
  상수는 `MAINTENANCE_AGING_HOURS` (`src/lib/maintenance-constants.ts`).

둘 다 컬럼이 아니다. 저장하면 예약이 바뀌거나 시간이 흐를 때 즉시 낡은 값이 되기 때문에,
`src/lib/admin-maintenance.ts`가 조회할 때마다 계산해서 뷰모델에 실어 보낸다.

### 모바일 — 현장 처리 UI (신설)

이 콘솔은 "처리는 현장(모바일)"을 전제하는데, **그 모바일 UI가 존재한 적이 없었다.** 이번에 만들었다.

- 위치: `/mobile/requests/maintenance/[id]` 상세 화면 하단의 **"현장 처리"** 블록
  (`src/components/requests/maintenance-handling-form.tsx`).
- 한 번의 저장으로 **상태 + 처리 메모 + 완료 사진**을 같이 기록한다.
- 상태 칩 4개(접수 / 처리중 / 완료 / 무효). 무효를 고르면 "삭제가 아니라 기록은 남는다"는 안내가,
  종료 건을 다시 열면 "완료시각이 초기화된다"는 안내가 뜬다.
- `part_time_staff`에게는 폼 대신 읽기 전용 안내만 보인다. 서버 액션과 RLS가 최종 게이트다.
- 서버 액션: `updateMaintenanceHandling`(`src/app/mobile/requests/maintenance/actions.ts`).
- **2026-10-26 디버깅**: 완료 사진 이어 붙이기 · 완료시각은 진행 → 종료 때만 · 동시 변경 가드(`conflict`) ·
  올리는 동안 두 번 저장 막기 · 성공 후 고른 사진 비우기 · 실패 시 방금 올린 사진 삭제(위 Status · Resolution photos).

### 모바일 — 신청 폼의 "유령 필드" 수정

신청 폼에는 **카테고리 드롭다운·우선순위 칩·메모 입력이 렌더되고 있었지만 전부 저장되지 않았다.**

- **카테고리**: hidden input으로 제출은 됐지만 서버 액션이 읽지 않았다(컬럼도 없었다). → 10종으로
  교체하고 실제 저장.
- **우선순위**: `name` 속성이 없어 폼에 실리지도 않았다. → hidden input 추가, 실제 저장.
- **메모**: `name` 속성이 없었다. → 신고 메모가 아니라 **처리 메모**가 맞는 개념이므로 신청 폼에서
  제거하고 상세의 "현장 처리" 블록으로 옮겼다.
- **건물 전체 신고**: 그동안 신고자의 **언어로 번역된 문자열**("건물 전체" / "建物全体" /
  "Whole building")이 `room_label`에 저장돼, 조회하는 사람의 언어가 다르면 그대로 노출됐다. 이제
  `is_building_only` 불리언으로 정규화하고, 기존 행은 마이그레이션이 backfill한다.
  (2026-10-26: 그런데도 폼은 번역된 라벨을 `room_label` 에 계속 넣고 있었다 — 이제 `"-"` 를 저장하고 화면은 플래그로 그린다.)

### 내보내기 — 없다 (확정)

**수리·점검에는 Excel/PDF 내보내기가 없다** (2026-07-14, 사용자 결정). 급여·정산처럼 외부로 넘길
산출물이 아니라 현장이 처리하고 콘솔이 감시하는 운영 기록이라 내보낼 일이 없다고 판단했다.
버튼과 서버 액션(`exportMaintenanceWorkbook` / `exportMaintenanceReport`)을 **모두 삭제**했다.

`docs/product/05-admin-web-ia.md`의 "Excel + PDF 내보내기 — 절대 규칙"에 대한 **확정 예외**다.
그 규칙은 *내보내기를 제공하는 화면*이 두 포맷을 함께 내야 한다는 뜻이지, 모든 화면이 내보내기를
가져야 한다는 뜻이 아니다. 다시 필요해지면 공용 빌더(`buildAdminTableWorkbookBase64` /
`buildAdminTableReportHtml`)로 되살린다.

### 같이 고친 버그 (문서에도 없던 것)

- **`property_name` 컬럼에 마이그레이션이 없었다.** `database.ts`와 모바일 create 액션이 이미 쓰고
  있었는데 DDL이 어디에도 없었다(원격 DB에 대시보드로 직접 추가된 것으로 보인다). `supabase db reset`을
  하면 모바일 신청이 깨지는 상태였다. `add column if not exists`로 따라잡았다.
- **상태 변경이 조용히 실패했다.** `updateMaintenanceStatus`는 `requireAdminSession()`만 통과하면
  실행됐는데, RLS UPDATE 정책은 더 좁았다. RLS가 행을 걸러내면 Supabase는 **에러 없이 0행**을 돌려주므로,
  권한 없는 사용자(예: 남의 신고를 건드리는 `staff`)에게도 "변경됨"이라고 응답했다. 모든 쓰기 경로가
  이제 영향 행 수를 확인한다.
- **RLS UPDATE 정책에서 `staff`가 빠져 있었다.** 이 문서의 "Status Change Permission"은 Staff를
  포함하는데 정책은 아니었다. 문서를 정답으로 보고 정책에 추가했다.

### 파일

- `supabase/migrations/202607160001_maintenance_backend.sql` — 스키마 + RLS + storage 정책.
- `src/lib/maintenance-constants.ts` — 상태/우선순위/카테고리 상수 (클라이언트 안전).
  `maintenance-reports.ts`는 서버 전용 Supabase 클라이언트를 끌어오므로 상수를 분리했다.
- `src/lib/maintenance-reports.ts` — 조회 + 신고자/완료처리자 이름 배치 조인.
- `src/lib/admin-maintenance.ts` — **어드민 콘솔 실데이터 레이어**. 청소의 `admin-cleaning.ts` 패턴:
  조직 스코프, `loadError` 플래그(KPI가 0 대신 "–"), 프리젠테이션용 flat 뷰모델, 연동 예약·청소 배치 조회.
  재실 중·오래된 미해결을 **조회 시 파생**한다.
- `src/app/admin/maintenance/actions.ts` — 예외 개입(`applyMaintenanceException`) · 삭제 · 내보내기.
- `src/app/mobile/requests/maintenance/actions.ts` — 현장 처리(`updateMaintenanceHandling`).
- `src/components/admin/maintenance/` — 콘솔 6개 파일. `maintenance-console-data.ts`는 이제 목데이터가
  아니라 **표시 헬퍼**(상태/우선순위/카테고리 메타 맵, 정렬, Tokyo 시각 포맷터)다.
- `src/components/requests/maintenance-handling-form.tsx` — 모바일 현장 처리 블록.
- 공용 CSS 프리미티브(`.cviewbar` · `.lviews` · `.syncchip` · `.ctoolbar` · `.cstat` · `.rptile` ·
  `.hmeta` · `.opscell__v` 상태색 · `.panel .kv`)는 청소 전용 스타일시트에서 `admin-console.css`로
  **승격**했다 — 수리·점검이 두 번째 소비자가 됐기 때문.
- i18n: `dictionary.maintenance.console` + `dictionary.maintenance.handling` (ko/ja/en).

## 2026-07-14 (이전) `/admin/maintenance` 목록 — 폐기된 중간 단계

같은 날 하루 사이에 이 화면은 두 번 바뀌었다. 기록만 남긴다.

1. 구 목록 카드 화면의 네이티브 `<input type="date">`를 공용 `DateRangeFormField`로 바꾸고,
   CSV 링크를 실제 Excel/PDF(`MaintenanceExportBar`)로 교체했다.
2. 그 직후 화면 전체가 **운영 콘솔**로 교체되면서 위 목록 화면 · 필터 폼 · `MaintenanceExportBar`가
   전부 사라졌고, 이어서 사용자 결정으로 **내보내기 자체가 제거**됐다(서버 액션 포함).

따라서 `MaintenanceExportBar` · `exportMaintenanceWorkbook` · `exportMaintenanceReport`는 **현재 코드에
존재하지 않는다.** 되살릴 일이 생기면 공용 빌더(`src/lib/admin-table-workbook.ts` /
`admin-table-report.ts`)와 `<AdminExportButtons>`로 다시 만든다.

여전히 유효한 사실 하나: **구 CSV 경로(`/api/admin/export/*`)는 조직 전체에서 삭제됐다** — 청소 문서(07)·
주문 문서(10)와 동일한 export 통합 작업의 일부다.

## 2026-10-26 어드민 상태 변경 정합성

- ~~`updateMaintenanceStatus`(어드민 상세)~~ — **2026-11-10 삭제.** 권한 키 검사도 감사 흔적(처리 메모 덧붙이기)도 없이 아무 상태로나
  바꿀 수 있었다. 옛 주소 `/admin/maintenance/[id]` 는 콘솔로 넘긴다(`/admin/maintenance?report=<id>` → 그 건의 오른쪽 패널이 열린다).
- `applyMaintenanceException`(강제 완료 / 무효): `open`/`in_progress` 건에만 적용(`.in("status", …)`). 이미 종결된 건은 `stale`(2026-11-10, 예전 `invalid`) — 완료시각·처리자를 덮어쓰지 않는다.

## 2026-11-10 점검 정리

- **권한 한 키로**: 위 「Status Change Permission」. 콘솔 단추도 키를 따른다.
- **실패 토스트**: 저장 실패에 「불러오지 못했어요」(errS)가 뜨던 것을 공용 `adminActionErrorMessage`(`src/components/admin/shared/admin-action-error.ts`)
  로 — 권한 없음 · 그 사이 바뀜 · 저장 못 함 세 가지(`admin.shared.actionForbidden / actionStale / actionFailed`, ko/ja/en).
- **연동된 청소 · 예약**: 토스트만 뜨던 것을 진짜 링크로 — 청소 `/admin/cleaning?date=<그날>`, 예약 `/admin/calendar?month=<체크인 달>&property=<건물>`.
  안 쓰게 된 `tLink` 문구는 지웠다.
- **등록 검사**: 모바일 등록이 건물 · 방을 활성 방 카탈로그와 대조한다(분실물 · 주문과 같은 방식). 「건물 전체」는 건물이 카탈로그에 있을 때만.
  같은 요청 id 로 다시 보내면(첫 번째가 이미 저장됨) 내 행일 때 성공으로 넘긴다(`isOwnResentRequest`, `src/lib/request-resend.ts`).
- **완료 사진 경합**: 모바일 처리 저장이 읽은 상태 + 읽은 `updated_at` 그대로일 때만 쓴다 — 두 사람이 동시에 사진을 올리면 늦은 쪽이 먼저 쓴
  사진을 지우던 것을 「그 사이 바뀜(conflict)」으로 막는다.

## 실시간 갱신 (2026-10-29)

- 요청 목록 · 상세(PC · 모바일) · 모바일 홈 활동 · PC 대시보드가 새로고침 없이 바뀐다 — 누가 올리거나 상태를 바꾸면 열어 둔 화면에 바로 보인다.
  `requestLiveSources()` (`src/lib/live-sources.ts`) → `<LiveRefresh>`. 남이 **지운** 건은 다음 갱신 때 빠진다(삭제 신호 없음).
  공용 규칙: `docs/product/16-mobile-navigation.md` 「실시간 갱신 — 공용」.

## 손님 메시지에서 만들기 (2026-11-13, 커밋 `fd7c9eae`)

- 손님 메시지 대화의 「업무 만들기 → 수리 · 점검」이 신고를 만든다. 검사 · 저장은 모바일 신고 폼과 **같은 함수** `createMaintenanceRecord`(`src/lib/maintenance-create.ts`) — 폼 액션 `createMaintenanceReport` 는 폼 값을 읽고 결과 코드를 예전 redirect 주소로 바꾸기만 한다(검사 순서 · 내용 · 오류 코드 그대로). 권한도 그대로(조직 구성원 + 메시지를 보려면 `guest_messages.view`).
- 건물 · 방은 대화의 예약에서 미리 채우고, 직원이 고른 자리가 예약과 같을 때만 예약을 잇는다. 손님 사진은 옮기지 않는다(Beds24 에 있음). 「급함」 처음 값 = 숙박 중인 손님.
- **같은 요청 id 로 두 번 와도 신고 한 건** — 메시지 화면이 만든 요청 id(`submissionId`)로 기존 중복 막기 규칙을 그대로 쓴다(응답이 끊겨 다시 눌러도 한 건). 돌려받은 신고가 이 사람이 10분 안에 만든 것이 아니면 대화에 잇지 않는다(`conflict`, 47 §5-7).
- 상세(PC 패널 · 모바일)에 **「손님 메시지에서 · 손님 이름」** 링크 — 메시지에서 만든 신고이고 보는 사람이 `guest_messages.view` 를 가졌을 때만. PC `?report=<id>` 로 패널이 바로 열린다. 신고를 끝내면(`closed`) 그 대화 답장 칸에 「해결됐어요」 초안이 들어간다(보내지 않음). 문서 47 §6-4 · §5-7. 링크는 `guest_message_links`(202611130005, 운영 적용 2026-11-13).

## 등록 폼 unslop 다듬기 (2026-12-01, 시안 https://claude.ai/artifact/6Zu1WapgxDVznJPz22sASm)

- **수리 신고 폼**: 왼쪽 = 위치(건물 · 객실 · 안내) + 무엇(제목 · 종류 · 긴급도) / 오른쪽 = 설명 · 사진 · 보내는 사람 · 오류 · 「수리 신고 보내기」. 폰에서는 설명이 사진 바로 앞으로 옮겨졌다(승인된 순서).
- 이름표 「카테고리」 → 「종류」(ja 種類 · en Type). 종류는 3칸 격자 대신 글자 폭 알약이 줄바꿈(높이 40 · 좌우 16 · 반지름 12). 청소상태 → 「청소 상태」(ko, 어드민 목록 · 필터도 같이). 긴급도는 한 줄 4칸 세그먼트(고른 것은 흰 칸, 「긴급」은 빨간 글자).
- 자리 표시 글을 세 폼이 같게(건물 선택 · 건물을 먼저 골라 주세요 · 객실 선택, 끝에 「…」 · 마침표 없음). 「보내는 사람 {이름}」은 칸이 아니라 보내기 단추 바로 위 조용한 한 줄(`RequesterLine`) — 세 폼 같은 자리. 서버 값은 원래 읽기 전용 칸이 보내지 않았고(보고자는 서버가 세션에서 채움) 숨은 입력도 그대로다.
- 폴드(≥600px): 한 열 600px. 태블릿(≥1000px · ≥600px 높이): 최대 980px 왼쪽 정렬, 제목 28/34, 폼은 두 칸(1.15fr | 1fr, 간격 56) · 오른쪽 칸은 `sticky top 24`. 폰 · 폴드는 같은 묶음이 한 열로 쌓이고 구분선은 그대로(`.ofw-col-r > .ofw-sec:first-child`). 불만 접수 폼은 `.is-split` 을 쓰지 않아 그대로.
- 누르면 `scale(.97)`(160ms), 움직임 줄이기에서는 끈다.
