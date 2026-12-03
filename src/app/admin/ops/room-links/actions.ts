"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { requireAdminSession } from "@/lib/admin-session";
import { canAccessRoomLinks } from "@/lib/ops-admin";
import { loadBeds24RoomLinkNames, loadRoomLinkCanonicalBuildings } from "@/lib/room-links";
import {
  BUILDING_LINK_CHANNELS,
  type ManualNameError,
  parseRoomLinkInput,
  ROOM_LINK_CHANNELS,
  type RoomLinkChannel,
  type RoomLinkInputError,
  validateManualName,
} from "@/lib/room-links-model";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 룸 링크 저장 — 유닛 하나 × 채널 하나의 호스트 · 게스트 링크 · 메모 (2026-10-02).
 *
 * 도메인 계약: docs/product/35-room-links.md
 *
 * **권한을 매번 다시 본다**(`room_links.access`) — service-role 로 쓰므로 화면에서 버튼을 감추는 것은 막은 게
 * 아니다(CLAUDE.md §6). 유닛이 **이 조직의 것인지**도 직접 확인한다. 입력은 서버가 다시 검증한다
 * (`parseRoomLinkInput` — 채널 도메인 · URL 형식 · 메모 길이). 셋 다 비우면 그 줄을 지운다.
 *
 * 실패 사유는 코드로만 돌려준다 — 문구는 화면이 사전에서 고른다(ko/ja/en).
 */
export type SaveRoomLinkResult =
  | { ok: true; removed: boolean }
  | { ok: false; error: "forbidden" | "not_found" | "save_failed" | "conflict" | RoomLinkInputError };

const UNIQUE_VIOLATION = "23505";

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
  // 값은 위 두 액션이 검증 · 조직 확인을 마친 것만 들어온다.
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

export async function saveRoomListingLink(input: {
  roomId: string;
  /** `true` 면 `roomId` 는 직접 추가한 객실(`room_link_rooms.id`) — 2026-10-15. */
  manual?: boolean;
  channel: RoomLinkChannel;
  host: string;
  guest: string;
  memo: string;
  /** 화면이 본 그 줄의 `updated_at`(없던 줄이면 `null`) — 그 사이 바뀌었으면 `conflict`. */
  expectedUpdatedAt: string | null;
}): Promise<SaveRoomLinkResult> {
  const session = await requireAdminSession();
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
  const room = await supabase
    .from(manual ? "room_link_rooms" : "rooms")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("id", String(input.roomId ?? ""))
    .maybeSingle();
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
  revalidateRoomLinks();
  return written;
}

/**
 * 건물 단위 링크 저장 — Booking.com 엑스트라넷 · 손님용 페이지 · 메모 (2026-10-02).
 *
 * Booking.com 은 숙소(건물) 하나에 객실 타입이 붙어 링크가 건물마다 하나다(`building_listing_links`). 건물 키는
 * 캘린더와 같은 이름이고, **화면 목록과 같은 기준의 건물 이름만** 받는다(`loadRoomLinkCanonicalBuildings` = 이 회사 Beds24
 * 건물 ∪ 직접 추가 객실이 붙은 건물 — 2026-12-03 점검: 예전엔 한 회사의 건물 목록으로 막아 다른 회사는 저장할 수 없었다). 권한 · 입력 검증 · 동시 수정 막기는
 * 객실 링크와 같다. 셋 다 비우면 그 줄을 지운다.
 */
export async function saveBuildingListingLink(input: {
  building: string;
  /** 직접 추가한 건물이면 그 id — 이때 `building` 은 보지 않는다(2026-10-15). */
  manualBuildingId?: string | null;
  channel: RoomLinkChannel;
  host: string;
  guest: string;
  memo: string;
  /** 화면이 본 그 줄의 `updated_at`(없던 줄이면 `null`) — 그 사이 바뀌었으면 `conflict`. */
  expectedUpdatedAt: string | null;
}): Promise<SaveRoomLinkResult> {
  const session = await requireAdminSession();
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
  if (manualBuildingId) {
    const owned = await supabase
      .from("room_link_buildings")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("id", manualBuildingId)
      .maybeSingle();
    if (owned.error || !owned.data) return { error: "not_found", ok: false };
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
  revalidateRoomLinks();
  return written;
}

// ── 건물 · 객실 직접 추가 (2026-10-15) ─────────────────────────────────
//
// Beds24 에 없는 건물 · 객실을 룸 링크에서만 만든다(`room_link_buildings` · `room_link_rooms`). 캘린더 · 청소 · 가동률 ·
// 매출은 `properties` / `rooms` 를 읽으므로 여기서 만든 것을 모른다(사용자 결정). 권한은 링크 고치기와 같은
// `room_links.access` — 매번 다시 보고, 대상이 이 조직의 것인지 직접 확인한다. Beds24 건물 · 객실은 지울 수 없다
// (이 표에 없으므로 지우기 액션이 찾지 못한다). 직접 추가한 건물을 지우면 그 객실 · 링크가 함께 지워진다(on delete cascade).

export type ManualEntryResult =
  | { ok: true; id: string }
  | { ok: false; error: "forbidden" | "not_found" | "save_failed" | ManualNameError | RoomLinkInputError };

async function manualEntryContext() {
  const session = await requireAdminSession();
  if (!canAccessRoomLinks(session)) return null;
  return { organizationId: session.organization.id, session, supabase: getSupabaseServiceClient() };
}

/** 건물 이름이 겹치면 안 되는 목록 — Beds24 건물 이름 전부 + 다른 직접 추가 건물. */
async function takenBuildingNames(
  ctx: NonNullable<Awaited<ReturnType<typeof manualEntryContext>>>,
  exceptId: string | null,
): Promise<string[] | null> {
  const [beds24, manual] = await Promise.all([
    loadBeds24RoomLinkNames(ctx.organizationId).catch(() => null),
    ctx.supabase.from("room_link_buildings").select("id, name").eq("organization_id", ctx.organizationId),
  ]);
  if (!beds24 || manual.error) return null;
  return [...beds24.keys(), ...(manual.data ?? []).filter((row) => row.id !== exceptId).map((row) => row.name)];
}

/** 객실 이름이 겹치면 안 되는 목록 — 같은 건물의 Beds24 객실(행 이름) + 같은 건물의 다른 직접 추가 객실. */
async function takenRoomNames(
  ctx: NonNullable<Awaited<ReturnType<typeof manualEntryContext>>>,
  building: { canonicalName: string | null; manualBuildingId: string | null },
  exceptId: string | null,
): Promise<string[] | null> {
  const manualQuery = ctx.supabase.from("room_link_rooms").select("id, name").eq("organization_id", ctx.organizationId);
  const [beds24, manual] = await Promise.all([
    building.canonicalName ? loadBeds24RoomLinkNames(ctx.organizationId).catch(() => null) : Promise.resolve(new Map()),
    building.manualBuildingId
      ? manualQuery.eq("manual_building_id", building.manualBuildingId)
      : manualQuery.eq("canonical_name", building.canonicalName ?? ""),
  ]);
  if (!beds24 || manual.error) return null;
  const beds24Labels: Iterable<string> = building.canonicalName ? (beds24.get(building.canonicalName) ?? []) : [];
  return [...beds24Labels, ...(manual.data ?? []).filter((row) => row.id !== exceptId).map((row) => row.name)];
}

/** 링크 · 직접 추가가 바뀌면 PC · 모바일 룸 링크 둘 다 새로 그린다. */
function revalidateRoomLinks() {
  revalidatePath("/admin/ops/room-links");
  revalidatePath("/mobile/ops/room-links");
}

export async function addManualBuilding(input: { name: string }): Promise<ManualEntryResult> {
  const ctx = await manualEntryContext();
  if (!ctx) return { error: "forbidden", ok: false };
  const taken = await takenBuildingNames(ctx, null);
  if (!taken) return { error: "save_failed", ok: false };
  const checked = validateManualName(input.name, taken);
  if (!checked.ok) return checked;

  const last = await ctx.supabase
    .from("room_link_buildings")
    .select("sort_order")
    .eq("organization_id", ctx.organizationId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  const inserted = await ctx.supabase
    .from("room_link_buildings")
    .insert({
      created_by: ctx.session.user.id,
      name: checked.name,
      organization_id: ctx.organizationId,
      sort_order: (last.data?.sort_order ?? -1) + 1,
    })
    .select("id")
    .single();
  if (inserted.error) {
    if (inserted.error.code === UNIQUE_VIOLATION) return { error: "name_taken", ok: false };
    console.error("[room-links] add building failed", inserted.error);
    return { error: "save_failed", ok: false };
  }
  revalidateRoomLinks();
  return { id: inserted.data.id, ok: true };
}

export async function renameManualBuilding(input: { id: string; name: string }): Promise<ManualEntryResult> {
  const ctx = await manualEntryContext();
  if (!ctx) return { error: "forbidden", ok: false };
  const id = String(input.id ?? "");
  const owned = await ctx.supabase
    .from("room_link_buildings")
    .select("id")
    .eq("organization_id", ctx.organizationId)
    .eq("id", id)
    .maybeSingle();
  if (owned.error || !owned.data) return { error: "not_found", ok: false };
  const taken = await takenBuildingNames(ctx, id);
  if (!taken) return { error: "save_failed", ok: false };
  const checked = validateManualName(input.name, taken);
  if (!checked.ok) return checked;

  const updated = await ctx.supabase
    .from("room_link_buildings")
    .update({ name: checked.name, updated_at: new Date().toISOString() })
    .eq("organization_id", ctx.organizationId)
    .eq("id", id);
  if (updated.error) {
    if (updated.error.code === UNIQUE_VIOLATION) return { error: "name_taken", ok: false };
    return { error: "save_failed", ok: false };
  }
  revalidateRoomLinks();
  return { id, ok: true };
}

/** 직접 추가한 건물 지우기 — 그 객실 · 링크(Airbnb · Booking.com)가 함께 지워진다. 되돌릴 수 없다(화면이 먼저 묻는다). */
export async function deleteManualBuilding(input: { id: string }): Promise<ManualEntryResult> {
  const ctx = await manualEntryContext();
  if (!ctx) return { error: "forbidden", ok: false };
  const id = String(input.id ?? "");
  const removed = await ctx.supabase
    .from("room_link_buildings")
    .delete()
    .eq("organization_id", ctx.organizationId)
    .eq("id", id)
    .select("id");
  if (removed.error) return { error: "save_failed", ok: false };
  if (!removed.data?.length) return { error: "not_found", ok: false };
  revalidateRoomLinks();
  return { id, ok: true };
}

/**
 * 객실 직접 추가 — Beds24 건물(`building` = 캘린더 이름) 또는 직접 추가한 건물(`manualBuildingId`)에.
 * 게스트 링크 · 호스트 링크(리스팅 ID 숫자만도 됨)는 선택이고, 넣으면 같은 검증(`parseRoomLinkInput`)을 거쳐 Airbnb 줄로 저장한다.
 * 링크 저장이 실패하면 방금 만든 객실을 지운다(반쪽 저장 없음).
 */
export async function addManualRoom(input: {
  building: string | null;
  manualBuildingId: string | null;
  name: string;
  guest: string;
  host: string;
}): Promise<ManualEntryResult> {
  const ctx = await manualEntryContext();
  if (!ctx) return { error: "forbidden", ok: false };

  const manualBuildingId = input.manualBuildingId ? String(input.manualBuildingId) : null;
  let canonicalName: string | null = null;
  if (manualBuildingId) {
    const owned = await ctx.supabase
      .from("room_link_buildings")
      .select("id")
      .eq("organization_id", ctx.organizationId)
      .eq("id", manualBuildingId)
      .maybeSingle();
    if (owned.error || !owned.data) return { error: "not_found", ok: false };
  } else {
    canonicalName = String(input.building ?? "");
    const listed = await loadRoomLinkCanonicalBuildings(ctx.organizationId).catch(() => null);
    if (!listed) return { error: "save_failed", ok: false };
    if (!listed.has(canonicalName)) return { error: "not_found", ok: false };
  }

  const taken = await takenRoomNames(ctx, { canonicalName, manualBuildingId }, null);
  if (!taken) return { error: "save_failed", ok: false };
  const checked = validateManualName(input.name, taken);
  if (!checked.ok) return checked;

  const parsed = parseRoomLinkInput({
    channel: "airbnb",
    guest: String(input.guest ?? ""),
    host: String(input.host ?? ""),
    memo: "",
  });
  if (!parsed.ok) return { error: parsed.error, ok: false };

  const inserted = await ctx.supabase
    .from("room_link_rooms")
    .insert({
      canonical_name: canonicalName,
      created_by: ctx.session.user.id,
      manual_building_id: manualBuildingId,
      name: checked.name,
      organization_id: ctx.organizationId,
    })
    .select("id")
    .single();
  if (inserted.error) {
    if (inserted.error.code === UNIQUE_VIOLATION) return { error: "name_taken", ok: false };
    console.error("[room-links] add room failed", inserted.error);
    return { error: "save_failed", ok: false };
  }

  if (!parsed.empty) {
    const link = await ctx.supabase.from("room_listing_links").insert({
      channel: "airbnb",
      guest_url: parsed.guestUrl,
      host_url: parsed.hostUrl,
      listing_id: parsed.listingId,
      manual_room_id: inserted.data.id,
      memo: null,
      organization_id: ctx.organizationId,
      updated_by: ctx.session.user.id,
    });
    if (link.error) {
      console.error("[room-links] add room link failed", link.error);
      await ctx.supabase
        .from("room_link_rooms")
        .delete()
        .eq("organization_id", ctx.organizationId)
        .eq("id", inserted.data.id);
      return { error: "save_failed", ok: false };
    }
  }

  revalidateRoomLinks();
  return { id: inserted.data.id, ok: true };
}

export async function renameManualRoom(input: { id: string; name: string }): Promise<ManualEntryResult> {
  const ctx = await manualEntryContext();
  if (!ctx) return { error: "forbidden", ok: false };
  const id = String(input.id ?? "");
  const owned = await ctx.supabase
    .from("room_link_rooms")
    .select("id, canonical_name, manual_building_id")
    .eq("organization_id", ctx.organizationId)
    .eq("id", id)
    .maybeSingle();
  if (owned.error || !owned.data) return { error: "not_found", ok: false };
  const taken = await takenRoomNames(
    ctx,
    { canonicalName: owned.data.canonical_name, manualBuildingId: owned.data.manual_building_id },
    id,
  );
  if (!taken) return { error: "save_failed", ok: false };
  const checked = validateManualName(input.name, taken);
  if (!checked.ok) return checked;

  const updated = await ctx.supabase
    .from("room_link_rooms")
    .update({ name: checked.name, updated_at: new Date().toISOString() })
    .eq("organization_id", ctx.organizationId)
    .eq("id", id);
  if (updated.error) {
    if (updated.error.code === UNIQUE_VIOLATION) return { error: "name_taken", ok: false };
    return { error: "save_failed", ok: false };
  }
  revalidateRoomLinks();
  return { id, ok: true };
}

/** 직접 추가한 객실 지우기 — 그 링크가 함께 지워진다. 되돌릴 수 없다(화면이 먼저 묻는다). */
export async function deleteManualRoom(input: { id: string }): Promise<ManualEntryResult> {
  const ctx = await manualEntryContext();
  if (!ctx) return { error: "forbidden", ok: false };
  const id = String(input.id ?? "");
  const removed = await ctx.supabase
    .from("room_link_rooms")
    .delete()
    .eq("organization_id", ctx.organizationId)
    .eq("id", id)
    .select("id");
  if (removed.error) return { error: "save_failed", ok: false };
  if (!removed.data?.length) return { error: "not_found", ok: false };
  revalidateRoomLinks();
  return { id, ok: true };
}
