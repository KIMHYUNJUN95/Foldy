"use server";

import { logActivityAfterResponse } from "@/lib/activity-log";
import type { ActivityChange } from "@/lib/activity-log-model";
import { requireAdminSession } from "@/lib/admin-session";
import { canAccessRoomLinks } from "@/lib/ops-admin";
import { loadBeds24RoomLinkNames, loadRoomLinkCanonicalBuildings } from "@/lib/room-links";
import {
  type ManualNameError,
  parseRoomLinkInput,
  type RoomLinkInputError,
  validateManualName,
} from "@/lib/room-links-model";
import {
  revalidateRoomLinks,
  type SaveBuildingListingLinkInput,
  saveBuildingListingLinkFor,
  type SaveRoomLinkResult,
  type SaveRoomListingLinkInput,
  saveRoomListingLinkFor,
  UNIQUE_VIOLATION,
} from "@/lib/room-links-write";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 룸 링크 저장 — 유닛 하나 × 채널 하나의 호스트 · 게스트 링크 · 메모 (2026-10-02).
 *
 * 도메인 계약: docs/product/35-room-links.md
 *
 * 저장 본체(권한 다시 보기 · 조직 확인 · 입력 검증 · 동시 수정 막기)는 `src/lib/room-links-write.ts` 에 있다 —
 * 판매 캘린더 「OTA 바로가기」(`src/actions/ops-ota-links.ts`)와 같은 규칙을 쓰려고 2026-12-03 떼어 냈다.
 * 이 화면은 관리자 웹 세션(`requireAdminSession`)으로 부른다.
 */
export type { SaveRoomLinkResult };

export async function saveRoomListingLink(input: SaveRoomListingLinkInput): Promise<SaveRoomLinkResult> {
  const session = await requireAdminSession();
  return saveRoomListingLinkFor(session, input);
}

/** 건물 단위 링크 저장 — Booking.com 엑스트라넷 · 손님용 페이지 · 메모. 규칙은 `saveBuildingListingLinkFor`. */
export async function saveBuildingListingLink(input: SaveBuildingListingLinkInput): Promise<SaveRoomLinkResult> {
  const session = await requireAdminSession();
  return saveBuildingListingLinkFor(session, input);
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

type ManualEntryContext = NonNullable<Awaited<ReturnType<typeof manualEntryContext>>>;

/** 활동 로그 — 직접 추가한 건물 · 객실 만들기 · 이름 바꾸기 · 지우기. */
async function logManualEntry(
  ctx: ManualEntryContext,
  args: { action: string; kind: "building" | "room"; id: string; place: string | null; changes?: ActivityChange[] },
) {
  await logActivityAfterResponse({
    organizationId: ctx.organizationId,
    actorUserId: ctx.session.user.id,
    actorName: ctx.session.user.name,
    feature: "sales_calendar",
    action: args.action,
    targetType: args.kind === "building" ? "room_link_building" : "room_link_room",
    targetId: args.id,
    targetLabel: args.place,
    changes: args.changes ?? [],
    metadata: args.kind === "building" ? { building_name: args.place } : { rooms: args.place ? [args.place] : [] },
  });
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
  await logManualEntry(ctx, { action: "room_link.building_add", kind: "building", id: inserted.data.id, place: checked.name });
  revalidateRoomLinks();
  return { id: inserted.data.id, ok: true };
}

export async function renameManualBuilding(input: { id: string; name: string }): Promise<ManualEntryResult> {
  const ctx = await manualEntryContext();
  if (!ctx) return { error: "forbidden", ok: false };
  const id = String(input.id ?? "");
  const owned = await ctx.supabase
    .from("room_link_buildings")
    .select("id, name")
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
  if (owned.data.name !== checked.name) {
    await logManualEntry(ctx, {
      action: "room_link.building_rename",
      kind: "building",
      id,
      place: checked.name,
      changes: [{ field: "name", before: owned.data.name, after: checked.name }],
    });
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
    .select("id, name");
  if (removed.error) return { error: "save_failed", ok: false };
  if (!removed.data?.length) return { error: "not_found", ok: false };
  await logManualEntry(ctx, { action: "room_link.building_delete", kind: "building", id, place: removed.data[0].name });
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
  let buildingName: string | null = null;
  if (manualBuildingId) {
    const owned = await ctx.supabase
      .from("room_link_buildings")
      .select("id, name")
      .eq("organization_id", ctx.organizationId)
      .eq("id", manualBuildingId)
      .maybeSingle();
    if (owned.error || !owned.data) return { error: "not_found", ok: false };
    buildingName = owned.data.name;
  } else {
    canonicalName = String(input.building ?? "");
    const listed = await loadRoomLinkCanonicalBuildings(ctx.organizationId).catch(() => null);
    if (!listed) return { error: "save_failed", ok: false };
    if (!listed.has(canonicalName)) return { error: "not_found", ok: false };
    buildingName = canonicalName;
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

  await logManualEntry(ctx, {
    action: "room_link.room_add",
    kind: "room",
    id: inserted.data.id,
    place: [buildingName, checked.name].filter(Boolean).join(" "),
    changes: parsed.empty ? [] : [{ field: "link", before: null, after: null }],
  });
  revalidateRoomLinks();
  return { id: inserted.data.id, ok: true };
}

export async function renameManualRoom(input: { id: string; name: string }): Promise<ManualEntryResult> {
  const ctx = await manualEntryContext();
  if (!ctx) return { error: "forbidden", ok: false };
  const id = String(input.id ?? "");
  const owned = await ctx.supabase
    .from("room_link_rooms")
    .select("id, name, canonical_name, manual_building_id")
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
  if (owned.data.name !== checked.name) {
    await logManualEntry(ctx, {
      action: "room_link.room_rename",
      kind: "room",
      id,
      place: [owned.data.canonical_name, checked.name].filter(Boolean).join(" "),
      changes: [{ field: "name", before: owned.data.name, after: checked.name }],
    });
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
    .select("id, name, canonical_name");
  if (removed.error) return { error: "save_failed", ok: false };
  if (!removed.data?.length) return { error: "not_found", ok: false };
  const gone = removed.data[0];
  await logManualEntry(ctx, { action: "room_link.room_delete", kind: "room", id, place: [gone.canonical_name, gone.name].filter(Boolean).join(" ") });
  revalidateRoomLinks();
  return { id, ok: true };
}
