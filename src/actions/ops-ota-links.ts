"use server";

import { getAdminSessionForApi } from "@/lib/admin-session";
import { canAccessRoomLinks, canViewOpsCalendar } from "@/lib/ops-admin";
import {
  type BookingHostPasteError,
  bookingHostSaveError,
  detectBookingHostPaste,
  detectPastedOtaLink,
  otaConnectInput,
  type PastedOtaLinkError,
  type RoomOtaLinks,
  selectRoomOtaLinks,
} from "@/lib/ops-ota-links-model";
import { loadRoomOtaRowSource } from "@/lib/room-links";
import { saveBuildingListingLinkFor, saveRoomListingLinkFor, type SaveRoomLinkResult } from "@/lib/room-links-write";
import type { AppSession } from "@/lib/session";

/**
 * 판매 캘린더 「OTA 바로가기」 — `/mobile` · `/admin` 판매 캘린더가 같이 부르는 공용 액션(2026-12-03).
 *
 * 도메인 계약: docs/product/35-room-links.md → 「판매 캘린더 OTA 바로가기」 · 권한: docs/engineering/05-rls-permissions.md
 *
 * **권한 A** — 판매 캘린더(`ops_calendar.view`, 핫픽스 2026-12-11 — 예전 `ops_admin.access`) **그리고** 룸 링크(`room_links.access`). 둘 중 하나라도 없으면 `forbidden`
 * (화면을 옮기지 않는다 — 공용 액션 규칙). 부를 때마다 다시 보고, 읽기 · 쓰기 모두 세션 조직의 것만 다룬다.
 * 행 키는 서버가 이 회사 룸 링크 목록에서 다시 찾는다 — 화면이 보낸 유닛 id 는 받지 않는다.
 */
async function requireOtaLinkSession(): Promise<AppSession | null> {
  const auth = await getAdminSessionForApi();
  if (!auth.ok) return null;
  const { session } = auth;
  if (!canViewOpsCalendar(session) || !canAccessRoomLinks(session)) return null;
  return session;
}

/** 이 회사의 객실 한 줄 + 그 건물 Booking.com 줄만 읽어(`loadRoomOtaRowSource`, 조직 조건 · 키 재확인) 링크를 고른다. */
async function findRoom(session: AppSession, roomKey: string) {
  const source = await loadRoomOtaRowSource(session, roomKey);
  return source ? selectRoomOtaLinks(source.building, source.row) : null;
}

export type LoadRoomOtaLinksResult =
  | { ok: true; links: RoomOtaLinks }
  | { ok: false; error: "forbidden" | "not_found" | "load_failed" };

/** 객실 하나의 Airbnb · Booking.com 링크(주소만). 시트 · 팝오버를 열 때 읽는다. */
export async function loadRoomOtaLinks(input: { roomKey: string }): Promise<LoadRoomOtaLinksResult> {
  const session = await requireOtaLinkSession();
  if (!session) return { error: "forbidden", ok: false };
  const roomKey = String(input?.roomKey ?? "").trim();
  if (!roomKey) return { error: "not_found", ok: false };
  try {
    const found = await findRoom(session, roomKey);
    if (!found) return { error: "not_found", ok: false };
    return { links: found.view, ok: true };
  } catch (error) {
    console.error("[ops-ota-links] load failed", error instanceof Error ? error.message : "unknown");
    return { error: "load_failed", ok: false };
  }
}

export type ConnectRoomOtaLinkResult =
  | { ok: true; links: RoomOtaLinks }
  | { ok: false; error: PastedOtaLinkError | "forbidden" | "not_found" | "load_failed" | "pick_account" | Exclude<SaveRoomLinkResult, { ok: true }>["error"] };

/**
 * 붙여 넣은 주소 하나로 이 객실(Airbnb) · 이 건물(Booking.com)을 연결한다 — **주소가 비어 있을 때만**(이미 있으면 `conflict`,
 * 고치기는 룸 링크 화면에서). 저장은 룸 링크와 같은 본체(`room-links-write.ts`)라 검증 · 조직 확인 · 동시 수정 막기가 같다.
 */
export async function connectRoomOtaLink(input: { roomKey: string; text: string }): Promise<ConnectRoomOtaLinkResult> {
  const session = await requireOtaLinkSession();
  if (!session) return { error: "forbidden", ok: false };
  const roomKey = String(input?.roomKey ?? "").trim();
  if (!roomKey) return { error: "not_found", ok: false };

  const detected = detectPastedOtaLink(String(input?.text ?? ""));
  if (!detected.ok) return { error: detected.error, ok: false };

  let found: Awaited<ReturnType<typeof findRoom>>;
  try {
    found = await findRoom(session, roomKey);
  } catch {
    return { error: "load_failed", ok: false };
  }
  if (!found) return { error: "not_found", ok: false };

  const payload = otaConnectInput(detected.link);
  let saved: SaveRoomLinkResult;
  if (payload.channel === "airbnb") {
    const target = found.targets.airbnbUnit;
    if (!target) return { error: "pick_account", ok: false };
    if (target.hasLink) return { error: "conflict", ok: false };
    // 주소가 빈 줄(메모만)이 있으면 그 줄의 updated_at 으로 고친다(메모 그대로), 없으면 새로 만든다.
    saved = await saveRoomListingLinkFor(session, {
      channel: "airbnb",
      expectedUpdatedAt: target.existing?.updatedAt ?? null,
      guest: payload.guest,
      host: payload.host,
      manual: target.manual,
      memo: target.existing?.memo ?? "",
      roomId: target.roomId,
    });
  } else {
    const target = found.targets.booking;
    if (target.hasLink) return { error: "conflict", ok: false };
    saved = await saveBuildingListingLinkFor(session, {
      building: target.building,
      channel: "booking",
      expectedUpdatedAt: target.existing?.updatedAt ?? null,
      guest: payload.guest,
      host: payload.host,
      manualBuildingId: target.manualBuildingId,
      memo: target.existing?.memo ?? "",
    });
  }
  if (!saved.ok) return { error: saved.error, ok: false };

  const after = await findRoom(session, roomKey).catch(() => null);
  if (!after) return { error: "load_failed", ok: false };
  return { links: after.view, ok: true };
}

export type ConnectBookingHostResult =
  | { ok: true; links: RoomOtaLinks }
  | {
      ok: false;
      error:
        | BookingHostPasteError
        | "forbidden"
        | "not_found"
        | "load_failed"
        | "stored_guest_invalid"
        | Exclude<SaveRoomLinkResult, { ok: true }>["error"];
    };

/**
 * Booking.com 묶음의 「관리 화면 연결」 — 손님 페이지만 저장된 건물에 **관리 화면 주소(숙소 ID)만** 채운다(2026-12-03).
 * - 붙인 주소가 숙소 ID(`hotel_id`)가 있는 Booking.com 관리 화면 주소가 아니면 `not_booking_host`(서버에서 다시 읽는다).
 * - 관리 화면 주소가 이미 있으면(저장된 주소 · 숙소 ID 로 만든 주소) `conflict` — 고치기는 룸 링크 화면.
 * - 저장된 **손님 주소 · 메모는 그대로** 다시 넣고, 그 줄의 `updated_at`(`expectedUpdatedAt`)일 때만 쓴다 — 그 사이 바뀌었으면 `conflict`.
 *   저장 본체는 룸 링크와 같은 `saveBuildingListingLinkFor`(권한 재확인 · 입력 재검증 · 조직 건물 확인).
 */
export async function connectBookingHostLink(input: { roomKey: string; text: string }): Promise<ConnectBookingHostResult> {
  const session = await requireOtaLinkSession();
  if (!session) return { error: "forbidden", ok: false };
  const roomKey = String(input?.roomKey ?? "").trim();
  if (!roomKey) return { error: "not_found", ok: false };

  const detected = detectBookingHostPaste(String(input?.text ?? ""));
  if (!detected.ok) return { error: detected.error, ok: false };

  let found: Awaited<ReturnType<typeof findRoom>>;
  try {
    found = await findRoom(session, roomKey);
  } catch {
    return { error: "load_failed", ok: false };
  }
  if (!found) return { error: "not_found", ok: false };

  const target = found.targets.booking;
  if (target.hasHost) return { error: "conflict", ok: false };
  const saved = await saveBuildingListingLinkFor(session, {
    building: target.building,
    channel: "booking",
    expectedUpdatedAt: target.existing?.updatedAt ?? null,
    guest: target.existing?.guestUrl ?? "",
    host: detected.link.id,
    manualBuildingId: target.manualBuildingId,
    memo: target.existing?.memo ?? "",
  });
  // 손님 주소 오류는 붙인 주소가 아니라 저장돼 있던 옛 손님 주소 문제 — 따로 알린다.
  if (!saved.ok) return { error: bookingHostSaveError(saved.error), ok: false };

  const after = await findRoom(session, roomKey).catch(() => null);
  if (!after) return { error: "load_failed", ok: false };
  return { links: after.view, ok: true };
}
