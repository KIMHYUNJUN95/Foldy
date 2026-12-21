"use server";

import { randomBytes } from "node:crypto";

import { revalidatePath } from "next/cache";

import { logActivityAfterResponse } from "@/lib/activity-log";
import { getAdminSessionForApi } from "@/lib/admin-session";
import { revalidateBuildingCatalog } from "@/lib/buildings/catalog";
import { BUILDING_COLUMNS, buildingRowToRecord, type BuildingRow } from "@/lib/buildings/catalog-model";
import { orgScoped } from "@/lib/org-scope/org-scoped";
import { sessionOrganizationId, type OrganizationId } from "@/lib/org-scope/organization-id";
import { hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { isOrgAdminTier } from "@/lib/user-management-gate";
import type { Json } from "@/types/database";

import {
  BUILDING_KEY_RE,
  autoLinkPairs,
  buildingDbError,
  canonicalNameFor,
  hasDuplicateProperty,
  isSameIdSet,
  normalizeBuildingInput,
  orderRepairPlan,
  planAutoLink,
  sameOrderSnapshot,
  samePairs,
  sortOrderFor,
  type BuildingFieldError,
  type OrderSnapshotEntry,
} from "./properties-model";

/**
 * 설정 › 숙소 정보(0-D ④) — 건물 만들기 · 고치기 · 순서 · 보관 · 복원 · Beds24 숙소 붙이기.
 *
 * - 권한: 매번 `getAdminSessionForApi()` → 회사 있음 → `property_info.edit`. 없으면 `forbidden`(redirect 하지 않는다).
 * - 대상: 이 회사의 건물 · 숙소만 — 서비스 키 + `orgScoped()`(organization_id 거름 자동). 다른 회사 id 는 `not_found`.
 *   (buildings 표는 authenticated 쓰기 GRANT 가 없다 — 쓰기는 여기뿐.)
 * - 키 · 기준 이름은 만들 때 한 번만 정한다(키는 DB 트리거도 막는다).
 * - 저장 뒤 `revalidateBuildingCatalog(orgId)` — 캘린더 · 목록 · 손님 안내가 바로 새 값을 읽는다.
 * 문서: docs/engineering/17-appendix/17c-0D.md ④
 */
export type PropertiesActionError =
  | "forbidden"
  | "invalid"
  | "invalid_key"
  | "duplicate_key"
  | "duplicate_name"
  | "not_found"
  | "stale"
  | "save_failed"
  | BuildingFieldError;

export type PropertiesActionResult = { ok: true } | { ok: false; error: PropertiesActionError };
/** `linkFailed` = 건물은 만들었지만 「건물로 만들기」의 숙소 붙이기만 못 했다(화면이 따로 알린다). */
export type CreateBuildingResult = { ok: true; key: string; linkFailed?: boolean } | { ok: false; error: PropertiesActionError };
export type RegenerateGuestLinkResult = { ok: true; guestLinkId: string } | { ok: false; error: PropertiesActionError };
/** 자동 연결 — `linked` 는 실제로 바뀐 숙소 줄 수(그사이 누가 먼저 붙인 줄은 빠진다). */
export type AutoLinkResult = { ok: true; linked: number } | { ok: false; error: PropertiesActionError };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BUILDINGS = 500;
const isUuid = (value: unknown): value is string => typeof value === "string" && UUID_RE.test(value);

async function writeContext() {
  const auth = await getAdminSessionForApi();
  if (!auth.ok) return null;
  const { session } = auth;
  if (!hasOrganizationContext(session) || !session.capabilities.includes("property_info.edit")) return null;
  const organizationId = sessionOrganizationId(session);
  if (!organizationId) return null;
  return {
    organizationId,
    actorUserId: session.user.id,
    actorName: session.user.name,
    adminTier: isOrgAdminTier(session.user),
  };
}

type WriteContext = NonNullable<Awaited<ReturnType<typeof writeContext>>>;

/** 이 회사로 묶인 service 클라이언트 — 모든 읽기 · 쓰기가 organization_id 조건을 자동으로 단다(0-F 검사기가 따라감). */
function scopedDb(ctx: WriteContext) {
  return orgScoped(getSupabaseServiceClient(), ctx.organizationId);
}

async function log(
  ctx: WriteContext,
  entry: { action: string; targetType: string; targetId: string | null; targetLabel?: string | null; metadata?: Record<string, Json> },
) {
  await logActivityAfterResponse({
    organizationId: ctx.organizationId,
    actorUserId: ctx.actorUserId,
    actorName: ctx.actorName,
    feature: "settings",
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    targetLabel: entry.targetLabel ?? null,
    metadata: entry.metadata ?? {},
  });
}

/** 건물이 바뀌면 다시 그릴 곳 — 카탈로그 캐시(태그) + 이 화면 + 이름 · 순서를 그리는 화면 묶음. */
function afterWrite(organizationId: OrganizationId) {
  revalidateBuildingCatalog(organizationId);
  revalidatePath("/admin/settings/properties", "layout");
  revalidatePath("/admin", "layout");
  revalidatePath("/mobile", "layout");
}

/**
 * 순서 겹침 고치기 — 만들기 · 복원 · 순서 저장이 동시에 일어나 활성 건물의 sort_order 가 같아졌으면 지금 순서대로 다시 매긴다.
 * (RPC · 잠금 없이 「쓴 뒤 확인」. 겹침이 없으면 읽기 한 번으로 끝.) 실패해도 본 작업은 이미 끝났으니 경고만.
 */
async function repairOrderCollisions(ctx: WriteContext): Promise<void> {
  const { data, error } = await scopedDb(ctx).from("buildings").select("id, sort_order, canonical_name").eq("status", "active");
  if (error || !data) {
    if (error) console.warn("[settings/properties] order recheck failed", error.code);
    return;
  }
  const plan = orderRepairPlan(data.map((row) => ({ id: row.id, sortOrder: row.sort_order, name: row.canonical_name })));
  if (plan.length === 0) return;
  const results = await Promise.all(
    plan.map((change) => scopedDb(ctx).from("buildings").update({ sort_order: change.sortOrder }).eq("id", change.id).select("id")),
  );
  const failed = results.find((result) => result.error);
  if (failed?.error) console.warn("[settings/properties] order repair failed", failed.error.code);
}

async function loadBuilding(ctx: WriteContext, id: string) {
  const { data, error } = await scopedDb(ctx).from("buildings").select(BUILDING_COLUMNS).eq("id", id).maybeSingle();
  if (error) {
    console.error("[settings/properties] building read failed", error.code);
    return { error: "save_failed" as const };
  }
  if (!data) return { error: "not_found" as const };
  return { building: buildingRowToRecord(data as unknown as BuildingRow) };
}

/**
 * 건물 정보 저장 — 이름 · 종류 · 지도 · 좌표 · 주소 + 운영 설정(현장 운영 제외 · 셀프 체크인 · 방 코드 · 급여 코드, 0-D ⑤ S2).
 * 운영 설정은 요청에 `operations` 가 있을 때만 바꾼다. 키 · 기준 이름은 건드리지 않는다.
 */
export async function saveBuildingAction(input: { id: string; form: unknown }): Promise<PropertiesActionResult> {
  const ctx = await writeContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  if (!isUuid(input?.id)) return { ok: false, error: "invalid" };
  const normalized = normalizeBuildingInput(input.form);
  if (!normalized.ok) return { ok: false, error: normalized.error };

  const { data, error } = await scopedDb(ctx)
    .from("buildings")
    .update(normalized.patch)
    .eq("id", input.id)
    .select("id, canonical_name");
  if (error) {
    console.error("[settings/properties] building save failed", error.code);
    return { ok: false, error: buildingDbError(error) };
  }
  if (!data || data.length === 0) return { ok: false, error: "not_found" };
  await log(ctx, { action: "settings.building_update", targetType: "building", targetId: input.id, targetLabel: data[0].canonical_name });
  afterWrite(ctx.organizationId);
  return { ok: true };
}

/**
 * 새 건물 — 키는 이때만 정한다. 순서는 활성 건물 맨 아래. `fromPropertyId` 가 있으면(「건물로 만들기」) 그 숙소를 바로 붙인다
 * — 그 숙소는 이 회사 것이고 아직 아무 건물에도 안 붙어 있어야 한다(아니면 아무것도 만들지 않는다).
 */
export async function createBuildingAction(input: { key: string; form: unknown; fromPropertyId?: string | null }): Promise<CreateBuildingResult> {
  const ctx = await writeContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  const key = typeof input?.key === "string" ? input.key.trim() : "";
  if (!BUILDING_KEY_RE.test(key)) return { ok: false, error: "invalid_key" };
  const normalized = normalizeBuildingInput(input.form);
  if (!normalized.ok) return { ok: false, error: normalized.error };
  const fromPropertyId = input.fromPropertyId ?? null;
  if (fromPropertyId !== null && !isUuid(fromPropertyId)) return { ok: false, error: "invalid" };

  if (fromPropertyId) {
    const property = await scopedDb(ctx).from("properties").select("id, building_id").eq("id", fromPropertyId).maybeSingle();
    if (property.error) {
      console.error("[settings/properties] property check failed", property.error.code);
      return { ok: false, error: "save_failed" };
    }
    if (!property.data) return { ok: false, error: "not_found" };
    if (property.data.building_id) return { ok: false, error: "stale" };
  }

  const last = await scopedDb(ctx)
    .from("buildings")
    .select("sort_order")
    .eq("status", "active")
    .order("sort_order", { ascending: false })
    .limit(1);
  if (last.error) {
    console.error("[settings/properties] order read failed", last.error.code);
    return { ok: false, error: "save_failed" };
  }
  const sortOrder = (last.data?.[0]?.sort_order ?? 0) + 10;
  const canonicalName = canonicalNameFor(normalized.patch);

  const inserted = await scopedDb(ctx)
    .from("buildings")
    .insert({
      ...normalized.patch,
      organization_id: ctx.organizationId,
      building_key: key,
      canonical_name: canonicalName,
      sort_order: sortOrder,
      status: "active" as const,
    })
    .select("id")
    .single();
  if (inserted.error || !inserted.data) {
    console.error("[settings/properties] building create failed", inserted.error?.code);
    return { ok: false, error: buildingDbError(inserted.error) };
  }
  const buildingId = inserted.data.id;
  // 동시에 두 건물을 만들면 같은 「맨 아래 + 10」이 나올 수 있다 — 쓴 뒤 겹침을 고친다.
  await repairOrderCollisions(ctx);

  let linkFailed = false;
  if (fromPropertyId) {
    const linked = await scopedDb(ctx)
      .from("properties")
      .update({ building_id: buildingId })
      .eq("id", fromPropertyId)
      .is("building_id", null)
      .select("id, name");
    if (linked.error || !linked.data || linked.data.length === 0) {
      // 건물은 만들어졌고 붙이기만 못 했다 — 건물은 남기고(목록에서 바로 붙일 수 있다) 화면에 따로 알린다.
      console.error("[settings/properties] link after create failed", linked.error?.code);
      linkFailed = true;
    } else {
      await log(ctx, {
        action: "settings.property_link",
        targetType: "property",
        targetId: fromPropertyId,
        targetLabel: linked.data[0].name,
        metadata: { building_name: canonicalName },
      });
    }
  }

  await log(ctx, {
    action: "settings.building_create",
    targetType: "building",
    targetId: buildingId,
    targetLabel: canonicalName,
    metadata: { building_key: key },
  });
  afterWrite(ctx.organizationId);
  return linkFailed ? { ok: true, key, linkFailed: true } : { ok: true, key };
}

/**
 * 순서 — 활성 건물 id 전부를 새 순서로 + 화면이 본 순서(`seen`: id → sort_order).
 * - 지금 DB 순서가 `seen` 과 하나라도 다르면 `stale`(그사이 누가 바꿈 — 화면은 「다시 불러와 주세요」).
 * - 줄마다 「아직 본 값 그대로일 때만」 바꾼다(`eq("sort_order", 본 값)`). 동시에 저장해 한 줄이라도 못 바꾸면
 *   겹침을 고친 뒤 `stale` — 섞인 순서를 성공이라고 하지 않는다.
 */
export async function reorderBuildingsAction(input: { ids: string[]; seen: OrderSnapshotEntry[] }): Promise<PropertiesActionResult> {
  const ctx = await writeContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  const ids = Array.isArray(input?.ids) ? input.ids : [];
  if (ids.length === 0 || ids.length > MAX_BUILDINGS || !ids.every(isUuid)) return { ok: false, error: "invalid" };
  const seen = Array.isArray(input?.seen) ? input.seen : [];
  if (
    seen.length === 0 ||
    seen.length > MAX_BUILDINGS ||
    !seen.every((row) => isUuid(row?.id) && Number.isSafeInteger(row?.sortOrder))
  ) {
    return { ok: false, error: "invalid" };
  }

  const current = await scopedDb(ctx).from("buildings").select("id, sort_order").eq("status", "active");
  if (current.error) {
    console.error("[settings/properties] order read failed", current.error.code);
    return { ok: false, error: "save_failed" };
  }
  const rows = current.data ?? [];
  // 다른 회사 id 가 섞이면 이 회사 활성 묶음과 달라진다 → 아무것도 바꾸지 않는다.
  if (!ids.every((id) => rows.some((row) => row.id === id))) return { ok: false, error: "not_found" };
  if (!isSameIdSet(ids, rows.map((row) => row.id))) return { ok: false, error: "stale" };
  const snapshot = rows.map((row) => ({ id: row.id, sortOrder: row.sort_order }));
  if (!sameOrderSnapshot(seen, snapshot)) return { ok: false, error: "stale" };

  const before = new Map(snapshot.map((row) => [row.id, row.sortOrder] as const));
  const changes = ids
    .map((id, index) => ({ id, sortOrder: sortOrderFor(index), was: before.get(id) ?? 0 }))
    .filter((change) => change.was !== change.sortOrder);
  const results = await Promise.all(
    changes.map((change) =>
      scopedDb(ctx)
        .from("buildings")
        .update({ sort_order: change.sortOrder })
        .eq("id", change.id)
        .eq("sort_order", change.was)
        .eq("status", "active")
        .select("id"),
    ),
  );
  const failed = results.find((result) => result.error);
  if (failed?.error) {
    console.error("[settings/properties] order save failed", failed.error.code);
    await repairOrderCollisions(ctx);
    afterWrite(ctx.organizationId);
    return { ok: false, error: "save_failed" };
  }
  const lost = results.some((result) => (result.data?.length ?? 0) === 0);
  if (lost) {
    await repairOrderCollisions(ctx);
    afterWrite(ctx.organizationId);
    return { ok: false, error: "stale" };
  }
  if (changes.length > 0) {
    await log(ctx, { action: "settings.building_order", targetType: "building", targetId: null, metadata: { count: ids.length } });
    await repairOrderCollisions(ctx);
  }
  afterWrite(ctx.organizationId);
  return { ok: true };
}

/** 보관 · 복원. 보관하면 캘린더 · 목록에서 빠진다(예전 기록 그대로). 복원하면 활성 맨 아래로. */
export async function setBuildingArchivedAction(input: { id: string; archived: boolean }): Promise<PropertiesActionResult> {
  const ctx = await writeContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  if (!isUuid(input?.id) || typeof input.archived !== "boolean") return { ok: false, error: "invalid" };
  const found = await loadBuilding(ctx, input.id);
  if ("error" in found) return { ok: false, error: found.error ?? "save_failed" };

  let patch: { status: "active" | "archived"; sort_order?: number } = { status: input.archived ? "archived" : "active" };
  if (!input.archived) {
    const last = await scopedDb(ctx)
      .from("buildings")
      .select("sort_order")
      .eq("status", "active")
      .order("sort_order", { ascending: false })
      .limit(1);
    if (last.error) {
      console.error("[settings/properties] order read failed", last.error.code);
      return { ok: false, error: "save_failed" };
    }
    patch = { ...patch, sort_order: (last.data?.[0]?.sort_order ?? 0) + 10 };
  }
  const { data, error } = await scopedDb(ctx).from("buildings").update(patch).eq("id", input.id).select("id");
  if (error) {
    console.error("[settings/properties] archive failed", error.code);
    return { ok: false, error: "save_failed" };
  }
  if (!data || data.length === 0) return { ok: false, error: "not_found" };
  // 복원도 「맨 아래 + 10」— 동시에 만들기 · 복원이 겹치면 다시 매긴다.
  if (!input.archived) await repairOrderCollisions(ctx);
  await log(ctx, {
    action: input.archived ? "settings.building_archive" : "settings.building_restore",
    targetType: "building",
    targetId: input.id,
    targetLabel: found.building.canonicalName,
  });
  afterWrite(ctx.organizationId);
  return { ok: true };
}

/** Beds24 숙소 하나를 활성 건물에 붙이기(또는 다른 건물로 옮기기). 숙소 · 건물 모두 이 회사 것이어야 한다. */
export async function linkPropertyAction(input: { propertyId: string; buildingId: string }): Promise<PropertiesActionResult> {
  const ctx = await writeContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  if (!isUuid(input?.propertyId) || !isUuid(input?.buildingId)) return { ok: false, error: "invalid" };
  const found = await loadBuilding(ctx, input.buildingId);
  if ("error" in found) return { ok: false, error: found.error ?? "save_failed" };
  if (found.building.status !== "active") return { ok: false, error: "not_found" };

  const { data, error } = await scopedDb(ctx)
    .from("properties")
    .update({ building_id: input.buildingId })
    .eq("id", input.propertyId)
    .select("id, name");
  if (error) {
    console.error("[settings/properties] link failed", error.code);
    return { ok: false, error: "save_failed" };
  }
  if (!data || data.length === 0) return { ok: false, error: "not_found" };
  await log(ctx, {
    action: "settings.property_link",
    targetType: "property",
    targetId: input.propertyId,
    targetLabel: data[0].name,
    metadata: { building_name: found.building.canonicalName },
  });
  afterWrite(ctx.organizationId);
  return { ok: true };
}

/**
 * 자동 연결 — 화면이 미리 보여 준 짝(`pairs`)을 받는다. 서버가 지금 데이터로 같은 계획(`planAutoLink`)을 다시 세워
 * 짝이 하나라도 다르면 `stale`(그사이 누가 바꿈 — 미리 보기를 다시 띄운다). 같으면 아직 안 붙은 숙소만 붙인다.
 */
export async function applyAutoLinkAction(input: { pairs: { propertyId: string; buildingId: string }[] }): Promise<AutoLinkResult> {
  const ctx = await writeContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  const pairs = Array.isArray(input?.pairs) ? input.pairs : [];
  if (pairs.length === 0 || pairs.length > MAX_BUILDINGS * 4 || !pairs.every((p) => isUuid(p?.propertyId) && isUuid(p?.buildingId))) {
    return { ok: false, error: "invalid" };
  }
  // 같은 숙소가 두 번 들어오면(겹친 짝) 미리 본 것과 같다고 볼 수 없다 — 거절.
  if (hasDuplicateProperty(pairs)) return { ok: false, error: "invalid" };

  const [buildingsResult, propertiesResult] = await Promise.all([
    scopedDb(ctx).from("buildings").select(BUILDING_COLUMNS),
    scopedDb(ctx).from("properties").select("id, name").is("building_id", null).neq("status", "archived"),
  ]);
  if (buildingsResult.error || propertiesResult.error) {
    console.error("[settings/properties] auto-link read failed", buildingsResult.error?.code, propertiesResult.error?.code);
    return { ok: false, error: "save_failed" };
  }
  const buildings = ((buildingsResult.data ?? []) as unknown as BuildingRow[]).map(buildingRowToRecord);
  const plan = autoLinkPairs(planAutoLink(propertiesResult.data ?? [], buildings));
  if (!samePairs(plan, pairs)) return { ok: false, error: "stale" };

  const results = await Promise.all(
    plan.map((pair) =>
      scopedDb(ctx).from("properties").update({ building_id: pair.buildingId }).eq("id", pair.propertyId).is("building_id", null).select("id"),
    ),
  );
  const failed = results.find((result) => result.error);
  if (failed?.error) {
    console.error("[settings/properties] auto-link save failed", failed.error.code);
    return { ok: false, error: "save_failed" };
  }
  // 실제로 바뀐 줄만 센다 — 그사이 누가 먼저 붙인 숙소는 `is(building_id, null)` 에 걸려 빠진다.
  const linked = results.reduce((sum, result) => sum + (result.data?.length ?? 0), 0);
  if (linked > 0) {
    await log(ctx, { action: "settings.property_auto_link", targetType: "property", targetId: null, metadata: { count: linked } });
  }
  afterWrite(ctx.organizationId);
  return { ok: true, linked };
}

const GUEST_LINK_TRIES = 3;

/**
 * 손님 체크인 링크 다시 만들기(0-D ⑤ S3-3) — 건물의 `guest_link_id` 를 새 무작위 id(16진수 10자)로 바꾼다.
 * - 어드민 단계만(`property_info.edit` 에 더해). 인쇄한 QR · 보낸 메시지가 모두 끊기는 일이라 건물 고치기보다 좁다.
 * - id 는 서버가 만든다 — 직접 고른 값은 받지 않는다.
 * - 옛 id 는 DB 트리거가 버린 목록(buildings_retired_guest_links)에 넣고, 버린 id · 쓰는 id 는 DB 가 23505 로 거절한다 → 다른 id 로 다시.
 * - `expected` = 화면이 본 지금 id. 그사이 바뀌었으면 `stale`(두 번 눌러 새 주소를 또 끊지 않는다).
 */
export async function regenerateGuestLinkAction(input: { id: string; expected: string }): Promise<RegenerateGuestLinkResult> {
  const ctx = await writeContext();
  if (!ctx || !ctx.adminTier) return { ok: false, error: "forbidden" };
  if (!isUuid(input?.id) || typeof input.expected !== "string" || !input.expected) return { ok: false, error: "invalid" };

  for (let attempt = 0; attempt < GUEST_LINK_TRIES; attempt++) {
    const guestLinkId = randomBytes(5).toString("hex");
    const { data, error } = await scopedDb(ctx)
      .from("buildings")
      .update({ guest_link_id: guestLinkId })
      .eq("id", input.id)
      .eq("guest_link_id", input.expected)
      .select("id, canonical_name");
    if (error?.code === "23505") continue;
    if (error) {
      console.error("[settings/properties] guest link regenerate failed", error.code);
      return { ok: false, error: "save_failed" };
    }
    if (!data?.length) {
      const { data: current } = await scopedDb(ctx).from("buildings").select("id").eq("id", input.id).maybeSingle();
      return { ok: false, error: current ? "stale" : "not_found" };
    }
    await log(ctx, {
      action: "settings.building_guest_link_regenerate",
      targetType: "building",
      targetId: input.id,
      targetLabel: data[0].canonical_name,
      metadata: { previousGuestLinkId: input.expected },
    });
    afterWrite(ctx.organizationId);
    return { ok: true, guestLinkId };
  }
  console.error("[settings/properties] guest link regenerate failed", "23505");
  return { ok: false, error: "save_failed" };
}
