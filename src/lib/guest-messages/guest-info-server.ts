/**
 * 건물 정보 손님용 칸 — 읽기 · 저장(서버 전용, service_role + 조직 필터 명시). docs/product/47-guest-messaging.md §6-3
 *
 * 권한은 부르는 쪽이 먼저 본다(읽기: 메시지 보기 · 답장, 저장: `property_info.edit`).
 * 저장은 **손님용 칸(`guest_info`)만** 쓴다 — 출입 코드 · 운영 메모는 건드리지 않는다. 버전은 `guest_info_updated_at`
 * (202611130003 트리거가 손님용 칸이 바뀔 때만 올린다). 줄이 아직 없으면 카탈로그 주소 · 빈 출입 코드로 만든다.
 *
 * 건물 목록은 회사 건물 카탈로그(`buildings`, 0-D ② 2026-12-07) — 전엔 코드에 박힌 우리 회사 건물 · 출입 번호 기본값이었다.
 * 출입 번호는 저장된 줄(`property_operation_infos`)에서만 온다. 빈 회사 = 빈 목록.
 */

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import type { BuildingCatalog } from "@/lib/buildings/catalog-model";
import { propertyMapMetaBase, type PropertyAccessInfo, type PropertyMapMeta } from "@/lib/property-map-links";
import { mergePropertyMapMeta, type PropertyOperationInfoOverride } from "@/lib/property-operation-info-rules";
import { getCanonicalPropertyName } from "@/lib/room-label-normalization";
import { sanitizeGuestInfo, validateGuestInfoInput, type GuestInfo } from "@/lib/guest-messages/guest-info-model";
import type { Database, Json } from "@/types/database";

type Client = SupabaseClient<Database>;

const COLUMNS =
  "canonical_name, address_ko, address_ja, address_en, shared_access, note, updated_at, guest_info, guest_info_updated_at";

type Row = PropertyOperationInfoOverride & { guest_info: unknown; guest_info_updated_at: string | null };

export type BuildingGuestInfo = {
  canonicalName: string;
  /** 주소(저장된 줄 → 카탈로그 순) — 서버 안에서만(도우미 지시문). */
  address?: PropertyMapMeta["address"];
  guestInfo: GuestInfo;
  /** 손님용 칸 버전 — 저장할 때 「내가 본 버전」으로 다시 보낸다. null = 아직 저장 안 함. */
  guestInfoUpdatedAt: string | null;
  /** 직원용 — 공용 출입 코드(따로 표시) · 운영 메모 있음 여부. 방 출입 번호는 저장소(access_codes · Vault)에만 있다(51a §10-9). */
  sharedAccess: PropertyAccessInfo[];
  hasNote: boolean;
};

/**
 * 브라우저로 보내는 모양 — **출입 코드 값은 빼고 개수만**(고치기 패널은 「직원만 보는 정보: 공용 출입 코드 3개」만 보인다).
 * 코드 값은 서버 안(답장 칸 넣기 목록 — 권한 따로)에서만 쓴다.
 */
export type BuildingGuestInfoView = {
  canonicalName: string;
  guestInfo: GuestInfo;
  guestInfoUpdatedAt: string | null;
  sharedCodeCount: number;
  roomCodeCount: number;
  hasNote: boolean;
};

/** `roomCodeCount` = 저장소의 이 건물 방 출입 번호 줄 수(`countStoredRoomCodes`) — 값은 읽지 않는다. */
export function toGuestInfoView(building: BuildingGuestInfo, roomCodeCount: number): BuildingGuestInfoView {
  return {
    canonicalName: building.canonicalName,
    guestInfo: building.guestInfo,
    guestInfoUpdatedAt: building.guestInfoUpdatedAt,
    sharedCodeCount: building.sharedAccess.filter((access) => access.code.trim()).length,
    roomCodeCount,
    hasNote: building.hasNote,
  };
}

/** 저장소(access_codes)의 이 건물 방 손님용 출입 번호 줄 수(확인 필요 줄 포함) — 개수만, 값 · 기록 없음. */
export async function countStoredRoomCodes(db: Client, organizationId: string, canonicalName: string): Promise<number> {
  const building = (await getOrgBuildingCatalog(organizationId)).byCanonical.get(canonicalName);
  if (!building) return 0;
  const { count, error } = await db
    .from("access_codes")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("building_id", building.id)
    .eq("kind", "entry")
    .eq("audience", "guest")
    .or("room_id.not.is.null,needs_review.eq.true");
  if (error) throw new Error(`access codes count failed: ${error.code ?? "unknown"}`);
  return count ?? 0;
}

function untyped(client: Client): SupabaseClient {
  return client as unknown as SupabaseClient;
}

function toBuilding(base: PropertyMapMeta, row: Row | null): BuildingGuestInfo {
  const merged = mergePropertyMapMeta(base, row ?? undefined);
  return {
    canonicalName: base.canonicalName,
    address: merged.address,
    guestInfo: sanitizeGuestInfo(row?.guest_info),
    guestInfoUpdatedAt: row?.guest_info_updated_at ?? null,
    sharedAccess: merged.sharedAccess,
    hasNote: Boolean(merged.note?.trim()),
  };
}

/** 대화의 건물 이름(저장된 이름 · 별칭) → 이 회사 건물 정보 바탕. 모르는 건물(다른 회사 포함)이면 null. */
export function buildingBaseFor(
  catalog: Pick<BuildingCatalog, "lookup">,
  propertyName: string | null,
): PropertyMapMeta | null {
  if (!propertyName?.trim()) return null;
  const building = catalog.lookup(propertyName.trim()) ?? catalog.lookup(getCanonicalPropertyName(propertyName.trim()));
  return building ? propertyMapMetaBase(building) : null;
}

/** 이 회사 모든 건물(카탈로그 순서, 보관 포함 — 예전 대화도 그 건물 정보를 쓴다). 읽기 실패면 던진다 — 옛 출입 코드를 보이지 않게(15 「건물 정보」). */
export async function loadBuildingGuestInfos(db: Client, organizationId: string): Promise<BuildingGuestInfo[]> {
  const [catalog, { data, error }] = await Promise.all([
    getOrgBuildingCatalog(organizationId),
    untyped(db).from("property_operation_infos").select(COLUMNS).eq("organization_id", organizationId),
  ]);
  if (error) throw new Error(`property info read failed: ${error.code ?? "unknown"}`);
  const rows = new Map(((data ?? []) as Row[]).map((row) => [row.canonical_name, row]));
  return catalog.all.map(propertyMapMetaBase).map((base) => toBuilding(base, rows.get(base.canonicalName) ?? null));
}

export async function loadBuildingGuestInfo(db: Client, organizationId: string, propertyName: string | null): Promise<BuildingGuestInfo | null> {
  const base = buildingBaseFor(await getOrgBuildingCatalog(organizationId), propertyName);
  if (!base) return null;
  const { data, error } = await untyped(db)
    .from("property_operation_infos")
    .select(COLUMNS)
    .eq("organization_id", organizationId)
    .eq("canonical_name", base.canonicalName)
    .maybeSingle();
  if (error) throw new Error(`property info read failed: ${error.code ?? "unknown"}`);
  return toBuilding(base, (data as Row | null) ?? null);
}

export type SaveGuestInfoResult =
  | { ok: true; building: BuildingGuestInfo }
  | { ok: false; error: "conflict"; current: BuildingGuestInfo }
  | { ok: false; error: "invalid_input" | "invalid_property" | "too_long" | "save_failed" };

/**
 * 손님용 칸 저장 — 화면이 본 버전(`expectedUpdatedAt`)일 때만.
 * - `null`: 손님용 칸을 아직 저장한 적 없는 화면. 줄이 없으면 만들고(출입 코드는 빈 채로), 있으면 `guest_info_updated_at is null` 일 때만 고친다.
 * - 값: 그 버전일 때만 고친다. 0줄 → 누가 먼저 저장 → 충돌 + 최신 값.
 */
export async function saveBuildingGuestInfo(
  db: Client,
  organizationId: string,
  input: { canonicalName: string; guestInfo: unknown; expectedUpdatedAt: string | null },
): Promise<SaveGuestInfoResult> {
  // 이 회사 카탈로그에 있는 건물만(다른 회사 · 없는 이름은 거절).
  const building = (await getOrgBuildingCatalog(organizationId)).byCanonical.get(input.canonicalName);
  if (!building) return { ok: false, error: "invalid_property" };
  const base = propertyMapMetaBase(building);
  const checked = validateGuestInfoInput(input.guestInfo);
  if (!checked.ok) return { ok: false, error: checked.error };
  const value = checked.value as unknown as Json;
  const client = untyped(db);

  const conflict = async (): Promise<SaveGuestInfoResult> => {
    try {
      const current = await loadBuildingGuestInfo(db, organizationId, base.canonicalName);
      return current ? { ok: false, error: "conflict", current } : { ok: false, error: "save_failed" };
    } catch {
      return { ok: false, error: "save_failed" };
    }
  };

  if (input.expectedUpdatedAt === null) {
    const inserted = await client
      .from("property_operation_infos")
      .insert({
        organization_id: organizationId,
        canonical_name: base.canonicalName,
        address_ko: base.address.ko,
        address_ja: base.address.ja,
        address_en: base.address.en,
        shared_access: base.sharedAccess as unknown as Json,
        note: base.note ?? "",
        guest_info: value,
        // 직원이 저장한 줄이 아니다 — 「줄 없음」 화면에서 연 출입 코드 저장이 이 줄을 고칠 수 있게(property-operation-info.ts).
        staff_info_saved: false,
      })
      .select(COLUMNS)
      .maybeSingle();
    if (!inserted.error && inserted.data) return { ok: true, building: toBuilding(base, inserted.data as Row) };
    if (inserted.error && inserted.error.code !== "23505") {
      console.error("[guest-info] insert failed", { code: inserted.error.code });
      return { ok: false, error: "save_failed" };
    }
    const updated = await client
      .from("property_operation_infos")
      .update({ guest_info: value })
      .eq("organization_id", organizationId)
      .eq("canonical_name", base.canonicalName)
      .is("guest_info_updated_at", null)
      .select(COLUMNS)
      .maybeSingle();
    if (updated.error) {
      console.error("[guest-info] update failed", { code: updated.error.code });
      return { ok: false, error: "save_failed" };
    }
    return updated.data ? { ok: true, building: toBuilding(base, updated.data as Row) } : conflict();
  }

  const updated = await client
    .from("property_operation_infos")
    .update({ guest_info: value })
    .eq("organization_id", organizationId)
    .eq("canonical_name", base.canonicalName)
    .eq("guest_info_updated_at", input.expectedUpdatedAt)
    .select(COLUMNS)
    .maybeSingle();
  if (updated.error) {
    console.error("[guest-info] update failed", { code: updated.error.code });
    return { ok: false, error: "save_failed" };
  }
  return updated.data ? { ok: true, building: toBuilding(base, updated.data as Row) } : conflict();
}
