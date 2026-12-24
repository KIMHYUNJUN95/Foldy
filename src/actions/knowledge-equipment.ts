"use server";

/**
 * 설비 체크표 액션(51a §10-18) — 대시보드 지식베이스 「설비 체크표」가 부른다.
 *
 * - 권한: 표 읽기 = 보기(지원 보기 포함) · 값 고치기 = 답장 권한(write) · 설비 더하기 / 지우기 · 주소 · 다시 채우기 = 참고 자료 넣기(referenceAdd).
 *   지원 보기(운영자)는 읽기만. 거절은 `forbidden` 으로 돌려준다(redirect 하지 않는다).
 * - 쓰기는 서비스 롤. 건물 · 객실 · 설비가 이 회사 것인지는 여기서 한 번, DB 함수가 한 번 더 본다.
 * - 한 객실을 여러 판매 유닛이 나눠 팔면 값은 그 객실의 모든 유닛에 같이 적힌다(결정 8).
 * - 에어비앤비 주소는 리스팅 번호만 꺼내 Beds24 API 로 읽는다. 에어비앤비 · 부킹닷컴 페이지는 읽지 않는다(일반 링크 읽기로도 넘기지 않는다).
 */

import { after } from "next/server";

import { addReferenceLink } from "@/actions/knowledge-reference";
import { canDoKbAction, type KbAction } from "@/config/ai-guest-policy";
import {
  DEFAULT_EQUIPMENT_KINDS,
  EQUIPMENT_LIMITS,
  expandToPhysicalRooms,
  isCustomKindKey,
  isDefaultKindKey,
  nameKey,
  newCustomKindKey,
  normalizeKindInput,
  parseListingUrl,
} from "@/lib/ai/equipment-model";
import {
  claimListingFill,
  defaultEquipmentDeps,
  fillEquipmentFromBeds24,
  fillEquipmentFromListing,
  hasLinkedListings,
  isListingMismatched,
  listingRoomIds,
  loadEquipmentContext,
  loadEquipmentGrid,
  releaseListingFill,
  fillEquipmentFromListings,
  runEquipmentFills,
  syncedListingLinksRecently,
  syncListingLinks,
  type ListingLinkSync,
} from "@/lib/ai/equipment-server";
import type {
  EquipmentFailure,
  EquipmentGridResult,
  EquipmentKindInput,
  EquipmentLinkResult,
  EquipmentSetInput,
  EquipmentSimpleResult,
} from "@/lib/ai/equipment-types";
import { isUuid } from "@/lib/ai/kb-model";
import { isOrgAiOn, overseasBlock } from "@/lib/ai/org-settings-server";
import { revalidateRoomLinks } from "@/lib/room-links-write";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Json } from "@/types/database";

type Gate = { ok: true; organizationId: string; userId: string; locale: string; capabilities: readonly string[]; supportView: boolean } | EquipmentFailure;

const fail = (error: EquipmentFailure["error"]): EquipmentFailure => ({ ok: false, error });
const forbidden = fail("forbidden");
const invalid = fail("invalid");
const failed = fail("failed");

/** 「다시 채우기」 한 번이 쓸 수 있는 시간 — 넘으면 남은 자료는 다음 누르기 · 매일 다시 읽기 때. */
const FILL_BUDGET_MS = 240_000;
/** 화면이 기다리는 동안 Beds24 에서 객실 연결을 읽는 시간. */
const LINK_SYNC_BUDGET_MS = 45_000;

async function gate(action: KbAction): Promise<Gate> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return forbidden;
  if (!canDoKbAction(action, session.capabilities, session.supportMode)) return forbidden;
  return {
    ok: true,
    organizationId: session.organization.id,
    userId: session.user.id,
    locale: session.user.preferredLanguage ?? "en",
    capabilities: session.capabilities,
    supportView: Boolean(session.supportMode),
  };
}

function logFailure(where: string, error: unknown) {
  console.error(`[equipment] ${where} failed`, error instanceof Error ? error.message : "unknown");
}

export async function getEquipmentGrid(): Promise<EquipmentGridResult> {
  const auth = await gate("read");
  if (!auth.ok) return auth;
  try {
    return await loadEquipmentGrid(getSupabaseServiceClient(), auth.organizationId, {
      locale: auth.locale,
      canEdit: canDoKbAction("write", auth.capabilities, auth.supportView),
      canManage: canDoKbAction("referenceAdd", auth.capabilities, auth.supportView),
      now: new Date(),
    });
  } catch (error) {
    logFailure("grid", error);
    return failed;
  }
}

/** 사람 값 쓰기 — 여러 건물 / 객실을 한 트랜잭션으로. `value: null` = 사람 값을 지운다(자료가 말한 값이 있으면 그 값이 보인다). */
export async function setEquipment(input: EquipmentSetInput): Promise<EquipmentSimpleResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  if (!input || typeof input !== "object" || typeof input.kindKey !== "string") return invalid;
  if (input.value !== null && input.value !== "present" && input.value !== "absent") return invalid;
  if (!Array.isArray(input.targets) || input.targets.length === 0 || input.targets.length > EQUIPMENT_LIMITS.setTargets) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const context = await loadEquipmentContext(service, auth.organizationId);
    const kind = context.kinds.find((entry) => entry.key === input.kindKey && !entry.hidden);
    if (!kind) return fail("not_found");
    const buildingIds = new Set<string>();
    const roomIds = new Set<string>();
    const allRooms = context.buildings.flatMap((building) => building.rooms);
    for (const target of input.targets) {
      if (!target || typeof target !== "object") return invalid;
      if ("buildingId" in target) {
        // 설비 단위와 고친 칸이 맞아야 한다 — 객실 단위 설비를 건물 칸에 적지 않는다.
        if (kind.level !== "building" || !isUuid(target.buildingId) || !context.buildings.some((building) => building.id === target.buildingId)) return invalid;
        buildingIds.add(target.buildingId);
        continue;
      }
      if (kind.level !== "room" || !Array.isArray(target.roomIds) || target.roomIds.length === 0 || !target.roomIds.every(isUuid)) return invalid;
      const expanded = expandToPhysicalRooms(target.roomIds, allRooms);
      if (!expanded) return invalid;
      expanded.forEach((id) => roomIds.add(id));
    }
    if (roomIds.size > EQUIPMENT_LIMITS.setTargets * 8) return invalid;
    const { data, error } = await service.rpc("ai_equipment_set", {
      p_organization_id: auth.organizationId,
      p_actor: auth.userId,
      p_kind_key: kind.key,
      p_level: kind.level,
      p_value: input.value,
      p_building_ids: [...buildingIds],
      p_room_ids: [...roomIds],
    });
    if (error) throw new Error(`equipment set: ${error.code ?? "unknown"}`);
    return typeof data === "number" && data >= 0 ? { ok: true } : invalid;
  } catch (error) {
    logFailure("set", error);
    return failed;
  }
}

/** 회사가 설비를 더한다 — 이름은 회사가 적은 언어 그대로(언어 → 이름). 같은 이름이 이미 있으면 `duplicate`. `restoreKey` = 숨긴 기본 항목 다시 표시. */
export async function createEquipmentKind(input: EquipmentKindInput): Promise<EquipmentSimpleResult> {
  const auth = await gate("referenceAdd");
  if (!auth.ok) return auth;
  if (input && "restoreKey" in input) {
    if (!isDefaultKindKey(input.restoreKey)) return invalid;
    try {
      const { error } = await getSupabaseServiceClient().from("equipment_kinds_custom").delete().eq("organization_id", auth.organizationId).eq("key", input.restoreKey);
      if (error) throw new Error(`kind restore: ${error.code ?? "unknown"}`);
      return { ok: true };
    } catch (error) {
      logFailure("kind restore", error);
      return failed;
    }
  }
  const clean = normalizeKindInput(input);
  if (!clean) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const context = await loadEquipmentContext(service, auth.organizationId);
    if (context.kinds.filter((kind) => kind.custom).length >= EQUIPMENT_LIMITS.customKinds) return fail("limit");
    const wanted = new Set(Object.values(clean.name).map(nameKey));
    if (context.kinds.some((kind) => Object.values(kind.names).some((name) => wanted.has(nameKey(name))))) return fail("duplicate");
    const { error } = await service.from("equipment_kinds_custom").insert({
      organization_id: auth.organizationId,
      key: newCustomKindKey(crypto.randomUUID()),
      level: clean.level,
      name: clean.name as unknown as Json,
      created_by: auth.userId,
    });
    if (error) throw new Error(`kind insert: ${error.code ?? "unknown"}`);
    return { ok: true };
  } catch (error) {
    logFailure("kind create", error);
    return failed;
  }
}

/** 회사가 더한 항목은 값과 함께 지운다. 기본 항목은 지우지 않고 **숨긴다**(값은 남고 `restoreKey` 로 다시 표시한다). */
export async function deleteEquipmentKind(key: string): Promise<EquipmentSimpleResult> {
  const auth = await gate("referenceAdd");
  if (!auth.ok) return auth;
  const preset = isDefaultKindKey(key) ? DEFAULT_EQUIPMENT_KINDS.find((kind) => kind.key === key) : undefined;
  if (!preset && !isCustomKindKey(key)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    if (preset) {
      const { error } = await service
        .from("equipment_kinds_custom")
        .upsert({ organization_id: auth.organizationId, key, level: preset.level, name: {}, created_by: auth.userId }, { onConflict: "organization_id,key", ignoreDuplicates: true });
      if (error) throw new Error(`kind hide: ${error.code ?? "unknown"}`);
      return { ok: true };
    }
    const removed = await service.from("equipment_kinds_custom").delete().eq("organization_id", auth.organizationId).eq("key", key).select("id");
    if (removed.error) throw new Error(`kind delete: ${removed.error.code ?? "unknown"}`);
    if ((removed.data ?? []).length === 0) return fail("not_found");
    // 설비 줄이 없으면 남은 값은 어디에도 보이지 않는다(표 · 프롬프트 모두 설비 목록에서 시작) — 그래도 남기지 않고 지운다.
    for (const table of ["equipment_values", "equipment_findings"] as const) {
      const { error } = await service.from(table).delete().eq("organization_id", auth.organizationId).eq("kind_key", key);
      if (error) console.error("[equipment] kind cleanup failed", table, error.code ?? "unknown");
    }
    return { ok: true };
  } catch (error) {
    logFailure("kind delete", error);
    return failed;
  }
}

/**
 * 주소 하나 붙여넣기 — 에어비앤비 리스팅이면 번호로 Beds24 에서 편의시설을 읽고, 다른 https 링크는 참고 자료(회사 전체)로 넣는다.
 * 번호를 못 꺼낸 채널 주소(짧은 주소 · 부킹닷컴 등)는 읽지 않고 `listing_unreadable` — 화면이 캡처 · PDF 올리기를 안내한다.
 */
export async function addEquipmentLink(input: { url: string }): Promise<EquipmentLinkResult> {
  const auth = await gate("referenceAdd");
  if (!auth.ok) return auth;
  const parsed = parseListingUrl(input?.url);
  if (parsed.kind === "invalid") return { ok: false, error: "invalid_url" };
  if (parsed.kind === "refused") return { ok: false, error: "listing_unreadable" };
  if (parsed.kind === "other") {
    // AI 를 끈 회사는 이 칸(자동 입력)으로 받지 않는다 — 넣어도 채워지지 않는데 된 것처럼 보인다. 참고 자료 탭에서는 그대로 넣을 수 있다.
    try {
      const service = getSupabaseServiceClient();
      const blocked = await overseasBlock(service, auth.organizationId);
      if (blocked) return blocked === "consent_required" ? fail("consent_required") : failed;
      if (!(await isOrgAiOn(service, auth.organizationId))) return fail("ai_disabled");
    } catch (error) {
      logFailure("add link", error);
      return failed;
    }
    const added = await addReferenceLink({ url: parsed.url, scope: "org" });
    if (added.ok) return { ok: true, kind: "reference" };
    switch (added.error) {
      case "forbidden":
      case "consent_required":
      case "invalid":
      case "busy":
      case "failed":
      case "links_full":
      case "invalid_url":
        return { ok: false, error: added.error };
      case "duplicate":
        return { ok: false, error: "link_exists" };
      case "not_https":
        return { ok: false, error: "invalid_url" };
      default:
        return failed;
    }
  }
  try {
    const service = getSupabaseServiceClient();
    const organizationId = auth.organizationId;
    const listingId = parsed.listingId;
    const blocked = await overseasBlock(service, organizationId);
    if (blocked) return blocked === "consent_required" ? fail("consent_required") : failed;
    // AI 를 끈 회사는 자동 채우기를 시작하지 않는다(§10-18) — Beds24 도 읽지 않는다.
    if (!(await isOrgAiOn(service, organizationId))) return fail("ai_disabled");
    const mismatchedBefore = await isListingMismatched(service, organizationId, listingId);
    if (mismatchedBefore || (await listingRoomIds(service, organizationId, listingId)).length === 0) {
      // 방금 확인했으면 Beds24 를 다시 부르지 않는다.
      if (await syncedListingLinksRecently(service, organizationId, new Date())) return { ok: false, error: mismatchedBefore ? "listing_mismatch" : "listing_not_linked" };
      // 룸 링크에 없어도 Beds24 가 우리 객실에 이어 둔 리스팅이면 받는다.
      const synced = await syncListingLinks(defaultEquipmentDeps(service), organizationId, { deadline: Date.now() + LINK_SYNC_BUDGET_MS });
      if (synced.added.size > 0) revalidateRoomLinks();
      if (synced.mismatched.has(listingId) || (mismatchedBefore && !synced.complete && !synced.matched.has(listingId))) return { ok: false, error: "listing_mismatch" };
      if ((await listingRoomIds(service, organizationId, listingId)).length === 0) return { ok: false, error: "listing_not_linked" };
    }
    // 같은 리스팅을 연달아 누르면 Beds24 를 그만큼 부른다 — 먼저 자리를 잡고(진행 중 · 직전 실행이 있으면 busy) 읽는다.
    const deps = defaultEquipmentDeps(service);
    if (!(await claimListingFill(deps, organizationId, listingId))) return fail("busy");
    // Beds24 읽기는 여기서 기다린다(연결이 없거나 못 읽으면 바로 알려 준다). 이름 맞추기(모델)는 뒤에서.
    let fetched: Awaited<ReturnType<typeof deps.fetchListing>>;
    try {
      fetched = await deps.fetchListing(organizationId, listingId);
    } catch (error) {
      await releaseListingFill(deps, organizationId, listingId, "listing_unreadable");
      throw error;
    }
    if (!fetched.ok) {
      await releaseListingFill(deps, organizationId, listingId, "listing_unreadable");
      return { ok: false, error: "listing_unreadable" };
    }
    after(async () => {
      const later = defaultEquipmentDeps(getSupabaseServiceClient());
      await fillEquipmentFromListing({ ...later, fetchListing: async () => fetched }, organizationId, listingId, { claimed: true });
    });
    return { ok: true, kind: "listing" };
  } catch (error) {
    logFailure("add link", error);
    return failed;
  }
}

/**
 * 자동 입력을 뒤에서 돌린다. 글 · 설비 · 객실이 그대로인 자료는 건너뛴다(비용 없음).
 * `sources`(기본) = 「자료에서 다시 입력」 · `listings` = 「등록된 리스팅에서 입력」(회사 룸 링크의 리스팅 중 아직 못 읽은 것만 이어서).
 */
export async function runEquipmentFill(input?: { from?: "sources" | "listings" }): Promise<EquipmentSimpleResult> {
  const from = input?.from ?? "sources";
  // 이 액션과 뒤에서 도는 일이 페이지 시간 한도(300초) 하나를 나눠 쓴다.
  const deadline = Date.now() + FILL_BUDGET_MS;
  if (from !== "sources" && from !== "listings") return invalid;
  const auth = await gate("referenceAdd");
  if (!auth.ok) return auth;
  try {
    const service = getSupabaseServiceClient();
    const organizationId = auth.organizationId;
    const blocked = await overseasBlock(service, organizationId);
    if (blocked) return blocked === "consent_required" ? fail("consent_required") : failed;
    if (!(await isOrgAiOn(service, organizationId))) return fail("ai_disabled");
    const staleBefore = new Date(Date.now() - 10 * 60_000).toISOString();
    const running = await service
      .from("equipment_fill_runs")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("status", "running")
      .gte("started_at", staleBefore)
      .limit(1);
    if (running.error) throw new Error(`runs read: ${running.error.code ?? "unknown"}`);
    if ((running.data ?? []).length > 0) return fail("busy");
    let synced: ListingLinkSync | undefined;
    if (from === "listings") {
      if (!(await hasLinkedListings(service, organizationId))) {
        // 룸 링크가 비어 있는 회사 — 가져올 것이 있는지 여기서 확인해 바로 알려 준다.
        synced = await syncListingLinks(defaultEquipmentDeps(service), organizationId, { deadline: Date.now() + LINK_SYNC_BUDGET_MS });
        if (synced.added.size > 0) revalidateRoomLinks();
        else {
          // 리스팅이 없어도 Beds24 숙소 · 객실 설정에 적힌 편의시설은 넣는다.
          const settings = await fillEquipmentFromBeds24(defaultEquipmentDeps(service), organizationId, { deadline });
          if (settings.ok && (settings.filled > 0 || settings.skipped)) return { ok: true };
          return fail(settings.ok && synced.read && synced.complete ? "no_listings" : "beds24_unavailable");
        }
      }
    }
    after(async () => {
      const deps = defaultEquipmentDeps(getSupabaseServiceClient());
      if (from === "listings") {
        await fillEquipmentFromBeds24(deps, organizationId, { deadline });
        await fillEquipmentFromListings(deps, organizationId, { mode: "remaining", deadline, synced });
      } else await runEquipmentFills(deps, organizationId, { deadline });
    });
    return { ok: true };
  } catch (error) {
    logFailure("fill", error);
    return failed;
  }
}
