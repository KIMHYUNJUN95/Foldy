import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { canAccessRoomLinks } from "@/lib/ops-admin";
import { loadRoomLinkCanonicalBuildings } from "@/lib/room-links";
import {
  BUILDING_LINK_CHANNELS,
  parseRoomLinkInput,
  ROOM_LINK_CHANNELS,
  type RoomLinkChannel,
  type RoomLinkInputError,
} from "@/lib/room-links-model";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 룸 링크 저장의 본체 — 서버 전용(2026-12-03 판매 캘린더 OTA 바로가기에서 떼어 냄).
 *
 * 도메인 계약: docs/product/35-room-links.md
 *
 * 룸 링크 화면(`/admin/settings/properties/room-links` — 액션은 `src/app/admin/ops/room-links/actions.ts`)과 판매 캘린더의 「OTA 바로가기」(`src/actions/ops-ota-links.ts`)가 **같은
 * 저장 규칙**을 쓴다. 세션을 꺼내는 방법만 호출부가 고른다(관리자 화면 = `requireAdminSession`, 공용 액션 =
 * `getAdminSessionForApi` — 막히면 `forbidden`). 여기서도 `room_links.access` 를 **다시** 본다(호출부가 빠뜨려도 막힌다).
 *
 * 유닛 · 건물이 **이 조직의 것인지** 직접 확인하고, 입력은 `parseRoomLinkInput` 으로 다시 검증한다. 셋 다 비우면 그 줄을 지운다.
 * 실패 사유는 코드로만 돌려준다 — 문구는 화면이 사전에서 고른다(ko/ja/en).
 */
export type SaveRoomLinkResult =
  | { ok: true; removed: boolean }
  | { ok: false; error: "forbidden" | "not_found" | "save_failed" | "conflict" | RoomLinkInputError };

export const UNIQUE_VIOLATION = "23505";

/**
 * 링크 한 줄을 **화면이 본 버전일 때만** 쓰거나 지운다(2026-12-03 점검 — 두 사람이 같은 줄을 고치면 늦은 저장이 앞의
 * 저장을 말없이 덮었다). `property-operation-info.ts` 의 `expectedUpdatedAt` 과 같은 규칙:
 * - `expectedUpdatedAt = null` = 화면에서 줄이 없었다 → 새로 만든다. 그 사이 누가 만들었으면(23505) `conflict`.
 *   비우기(지우기)라면 그 사이 생긴 줄이 있을 때 `conflict`, 없으면 할 일 없음.
 * - 값이 있으면 `updated_at` 이 같은 줄만 고치거나 지운다. 0줄이면(누가 먼저 고쳤거나 지웠다) `conflict`.
 * `scope` 는 이 줄을 가리키는 조건(조직 · 대상 열 · 채널) — 호출부가 조직을 반드시 넣는다.
 */
async function writeLinkRow(args: {
  table: "room_listing_links" | "building_listing_links";
  scope: Record<string, string>;
  expectedUpdatedAt: string | null;
  values: Record<string, unknown> | null;
}): Promise<{ ok: true; removed: boolean } | { ok: false; error: "conflict" | "save_failed" }> {
  // 대상 열이 표마다 달라(room_id / manual_room_id / canonical_name / manual_building_id) 타입 없는 클라이언트로 쓴다 —
  // 값은 아래 두 함수가 검증 · 조직 확인을 마친 것만 들어온다.
  const supabase = getSupabaseServiceClient() as unknown as SupabaseClient;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST 필터 빌더 체인(표마다 열이 다름)
  const applyScope = (query: any) => {
    let q = query;
    for (const [column, value] of Object.entries(args.scope)) q = q.eq(column, value);
    return q;
  };

  if (args.values === null) {
    if (args.expectedUpdatedAt === null) {
      const existing = await applyScope(supabase.from(args.table).select("id")).limit(1);
      if (existing.error) return { error: "save_failed", ok: false };
      return existing.data?.length ? { error: "conflict", ok: false } : { ok: true, removed: true };
    }
    const removed = await applyScope(supabase.from(args.table).delete())
      .eq("updated_at", args.expectedUpdatedAt)
      .select("id");
    if (removed.error) return { error: "save_failed", ok: false };
    return removed.data?.length ? { ok: true, removed: true } : { error: "conflict", ok: false };
  }

  if (args.expectedUpdatedAt === null) {
    const inserted = await supabase.from(args.table).insert({ ...args.scope, ...args.values });
    if (inserted.error) {
      if (inserted.error.code === UNIQUE_VIOLATION) return { error: "conflict", ok: false };
      console.error("[room-links] insert failed", { code: inserted.error.code });
      return { error: "save_failed", ok: false };
    }
    return { ok: true, removed: false };
  }
  const updated = await applyScope(supabase.from(args.table).update(args.values))
    .eq("updated_at", args.expectedUpdatedAt)
    .select("id");
  if (updated.error) {
    console.error("[room-links] update failed", { code: updated.error.code });
    return { error: "save_failed", ok: false };
  }
  return updated.data?.length ? { ok: true, removed: false } : { error: "conflict", ok: false };
}

const normalizeExpected = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

/** 링크 · 직접 추가가 바뀌면 PC · 모바일 룸 링크와 판매 캘린더(바로가기 · 예약 버튼의 숙소 ID)를 새로 그린다. */
export function revalidateRoomLinks() {
  revalidatePath("/admin/settings/properties/room-links");
  revalidatePath("/mobile/ops/room-links");
  revalidatePath("/admin/ops/calendar");
  revalidatePath("/mobile/ops/calendar");
}

export type SaveRoomListingLinkInput = {
  roomId: string;
  /** `true` 면 `roomId` 는 직접 추가한 객실(`room_link_rooms.id`) — 2026-10-15. */
  manual?: boolean;
  channel: RoomLinkChannel;
  host: string;
  guest: string;
  memo: string;
  /** 화면이 본 그 줄의 `updated_at`(없던 줄이면 `null`) — 그 사이 바뀌었으면 `conflict`. */
  expectedUpdatedAt: string | null;
};

export async function saveRoomListingLinkFor(
  session: AppSession,
  input: SaveRoomListingLinkInput,
): Promise<SaveRoomLinkResult> {
  if (!canAccessRoomLinks(session)) return { error: "forbidden", ok: false };
  if (!ROOM_LINK_CHANNELS.includes(input.channel)) return { error: "not_found", ok: false };

  const parsed = parseRoomLinkInput({
    channel: input.channel,
    guest: String(input.guest ?? ""),
    host: String(input.host ?? ""),
    memo: String(input.memo ?? ""),
  });
  if (!parsed.ok) return { error: parsed.error, ok: false };

  const supabase = getSupabaseServiceClient();
  const organizationId = session.organization.id;
  const manual = input.manual === true;
  // 활동 로그용 방 이름(`건물 방`)도 같은 읽기에서.
  let room: { data: { id: string; place: string | null } | null; error: unknown };
  if (manual) {
    const found = await supabase
      .from("room_link_rooms")
      .select("id, name, canonical_name")
      .eq("organization_id", organizationId)
      .eq("id", String(input.roomId ?? ""))
      .maybeSingle();
    room = { data: found.data ? { id: found.data.id, place: [found.data.canonical_name, found.data.name].filter(Boolean).join(" ") } : null, error: found.error };
  } else {
    const found = await supabase
      .from("rooms")
      .select("id, room_label, properties(name)")
      .eq("organization_id", organizationId)
      .eq("id", String(input.roomId ?? ""))
      .maybeSingle();
    const row = found.data as { id: string; room_label: string; properties: { name: string } | { name: string }[] | null } | null;
    const property = row ? (Array.isArray(row.properties) ? row.properties[0] : row.properties) : null;
    room = { data: row ? { id: row.id, place: [property?.name, row.room_label].filter(Boolean).join(" ") } : null, error: found.error };
  }
  if (room.error || !room.data) return { error: "not_found", ok: false };
  const roomColumn = manual ? "manual_room_id" : "room_id";

  const written = await writeLinkRow({
    expectedUpdatedAt: normalizeExpected(input.expectedUpdatedAt),
    scope: { channel: input.channel, organization_id: organizationId, [roomColumn]: room.data.id },
    table: "room_listing_links",
    values: parsed.empty
      ? null
      : {
          guest_url: parsed.guestUrl,
          host_url: parsed.hostUrl,
          listing_id: parsed.listingId,
          memo: parsed.memo,
          updated_at: new Date().toISOString(),
          updated_by: session.user.id,
        },
  });
  if (!written.ok) return written;
  await logLinkSaved(session, { kind: "room", channel: input.channel, removed: written.removed, place: room.data.place, targetId: room.data.id });
  revalidateRoomLinks();
  return written;
}

/** 활동 로그 — 링크가 바뀌었다는 것만(주소 · 메모 값은 남기지 않는다). */
async function logLinkSaved(
  session: AppSession,
  args: { kind: "room" | "building"; channel: string; removed: boolean; place: string | null; targetId: string | null },
) {
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    feature: "sales_calendar",
    action: args.removed ? "room_link.clear" : "room_link.save",
    targetType: args.kind === "room" ? "room_listing_link" : "building_listing_link",
    targetId: args.targetId,
    targetLabel: args.place,
    changes: [{ field: "link", before: null, after: null }],
    metadata: { channel: args.channel, ...(args.kind === "room" ? { rooms: args.place ? [args.place] : [] } : { building_name: args.place }) },
  });
}

export type SaveBuildingListingLinkInput = {
  building: string;
  /** 직접 추가한 건물이면 그 id — 이때 `building` 은 보지 않는다(2026-10-15). */
  manualBuildingId?: string | null;
  channel: RoomLinkChannel;
  host: string;
  guest: string;
  memo: string;
  /** 화면이 본 그 줄의 `updated_at`(없던 줄이면 `null`) — 그 사이 바뀌었으면 `conflict`. */
  expectedUpdatedAt: string | null;
};

/**
 * 건물 단위 링크 저장 — Booking.com 엑스트라넷 · 손님용 페이지 · 메모 (2026-10-02).
 *
 * Booking.com 은 숙소(건물) 하나에 객실 타입이 붙어 링크가 건물마다 하나다(`building_listing_links`). 건물 키는
 * 캘린더와 같은 이름이고, **화면 목록과 같은 기준의 건물 이름만** 받는다(`loadRoomLinkCanonicalBuildings` = 이 회사 Beds24
 * 건물 ∪ 직접 추가 객실이 붙은 건물). 권한 · 입력 검증 · 동시 수정 막기는 객실 링크와 같다. 셋 다 비우면 그 줄을 지운다.
 */
export async function saveBuildingListingLinkFor(
  session: AppSession,
  input: SaveBuildingListingLinkInput,
): Promise<SaveRoomLinkResult> {
  if (!canAccessRoomLinks(session)) return { error: "forbidden", ok: false };
  if (!BUILDING_LINK_CHANNELS.includes(input.channel)) return { error: "not_found", ok: false };
  const building = String(input.building ?? "");
  const manualBuildingId = input.manualBuildingId ? String(input.manualBuildingId) : null;

  const parsed = parseRoomLinkInput({
    channel: input.channel,
    guest: String(input.guest ?? ""),
    host: String(input.host ?? ""),
    memo: String(input.memo ?? ""),
  });
  if (!parsed.ok) return { error: parsed.error, ok: false };

  const supabase = getSupabaseServiceClient();
  const organizationId = session.organization.id;
  let place: string | null = building || null;
  if (manualBuildingId) {
    const owned = await supabase
      .from("room_link_buildings")
      .select("id, name")
      .eq("organization_id", organizationId)
      .eq("id", manualBuildingId)
      .maybeSingle();
    if (owned.error || !owned.data) return { error: "not_found", ok: false };
    place = owned.data.name;
  } else {
    const listed = await loadRoomLinkCanonicalBuildings(organizationId).catch(() => null);
    if (!listed) return { error: "save_failed", ok: false };
    if (!listed.has(building)) return { error: "not_found", ok: false };
  }
  // 직접 추가한 건물은 id 로, Beds24 건물은 이름으로 붙는다(체크 제약 — 둘 중 하나만).
  const target = manualBuildingId
    ? { column: "manual_building_id" as const, value: manualBuildingId }
    : { column: "canonical_name" as const, value: building };

  const written = await writeLinkRow({
    expectedUpdatedAt: normalizeExpected(input.expectedUpdatedAt),
    scope: { channel: input.channel, organization_id: organizationId, [target.column]: target.value },
    table: "building_listing_links",
    values: parsed.empty
      ? null
      : {
          guest_url: parsed.guestUrl,
          host_url: parsed.hostUrl,
          listing_id: parsed.listingId,
          memo: parsed.memo,
          updated_at: new Date().toISOString(),
          updated_by: session.user.id,
        },
  });
  if (!written.ok) return written;
  await logLinkSaved(session, { kind: "building", channel: input.channel, removed: written.removed, place, targetId: manualBuildingId });
  revalidateRoomLinks();
  return written;
}
