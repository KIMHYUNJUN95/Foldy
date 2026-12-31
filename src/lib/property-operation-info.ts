import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppSession } from "@/lib/session";
import { getSessionBuildingCatalog } from "@/lib/buildings/catalog";
import { propertyMapMetaBase, type PropertyMapMeta } from "@/lib/property-map-links";
import {
  classifyPropertyInfoReadError,
  cloneBasePropertyMapMeta,
  mergePropertyMapMeta,
  type PropertyInfoInput,
  type PropertyOperationInfoOverride,
  validatePropertyInfoInput,
} from "@/lib/property-operation-info-rules";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database, Json } from "@/types/database";

// 규칙(합치기 · 검사 · 오류 나누기)은 `property-operation-info-rules.ts` — 여기는 DB 읽기 · 쓰기만.

const SELECT_COLUMNS =
  "canonical_name, address_ko, address_ja, address_en, shared_access, note, updated_at";

function untyped(client: SupabaseClient<Database>): SupabaseClient {
  return client as unknown as SupabaseClient;
}

/**
 * 건물 운영 정보 — 읽기 실패를 **숨기지 않는다**(2026-11-12).
 *
 * 바탕은 회사 건물 카탈로그(0-D ②, 보관 건물 포함 — 예전 예약 패널이 주소를 그린다), 출입 번호 · 메모는 저장된 줄에서만.
 * 표가 없을 때(마이그레이션 전)는 카탈로그 바탕만(출입 번호 없음). 다른 오류면 `loadFailed: true` 와 빈 목록.
 */
export async function loadPropertyMapMeta(
  session: AppSession,
  /** 본인 권한 클라이언트 — 직원 앱 API 는 쿠키가 없어 토큰 클라이언트를 넘긴다(planning/23a §7-25). 없으면 웹 쿠키 클라이언트. */
  client?: SupabaseClient<Database>,
): Promise<{ items: PropertyMapMeta[]; loadFailed: boolean }> {
  const supabase = client ?? (await getSupabaseServerClient());
  const [catalog, { data, error }] = await Promise.all([
    getSessionBuildingCatalog(session),
    untyped(supabase)
      .from("property_operation_infos")
      .select(SELECT_COLUMNS)
      .eq("organization_id", session.organization.id),
  ]);
  const bases = catalog.all.map(propertyMapMetaBase);

  if (error) {
    if (classifyPropertyInfoReadError(error) === "missing_table") {
      return { items: bases.map(cloneBasePropertyMapMeta), loadFailed: false };
    }
    console.error("[property-operation-info] read failed", { code: error.code });
    return { items: [], loadFailed: true };
  }

  const overrideMap = new Map(
    ((data ?? []) as PropertyOperationInfoOverride[]).map((row) => [row.canonical_name, row]),
  );
  return {
    items: bases.map((item) => mergePropertyMapMeta(item, overrideMap.get(item.canonicalName))),
    loadFailed: false,
  };
}

/** 예전 모양(목록만) — 읽기 실패면 던진다(부르는 쪽이 `.catch` 로 처리, 룸 링크). */
export async function listPropertyMapMeta(session: AppSession): Promise<PropertyMapMeta[]> {
  const result = await loadPropertyMapMeta(session);
  if (result.loadFailed) throw new Error("property_info_read_failed");
  return result.items;
}

export type SavePropertyOperationInfoResult =
  | { ok: true; info: PropertyMapMeta }
  | { ok: false; error: "conflict"; current: PropertyMapMeta }
  | { ok: false; error: "invalid_input" | "invalid_property" | "save_failed" | "too_long" };

async function readCurrent(
  service: SupabaseClient,
  organizationId: string,
  base: PropertyMapMeta,
): Promise<PropertyMapMeta | null> {
  const { data, error } = await service
    .from("property_operation_infos")
    .select(SELECT_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("canonical_name", base.canonicalName)
    .maybeSingle();
  if (error) return null;
  return mergePropertyMapMeta(base, (data ?? undefined) as PropertyOperationInfoOverride | undefined);
}

/**
 * 저장 — 화면이 본 버전(`expectedUpdatedAt`)일 때만 고친다(2026-11-12).
 *
 * - `null` = 저장된 줄이 없던 화면 → 아직 없을 때만 만든다(겹치면 23505 → 충돌). 단, 겹친 줄이 손님용 정보 저장이 만든 줄
 *   (`staff_info_saved = false`, 직원 칸은 기본값)이면 그 줄을 고친다(2026-11-13).
 * - 값 = 그 `updated_at` 이 그대로일 때만 update. 0줄이면 누가 먼저 고친 것 → 충돌 + 최신 값.
 */
export async function savePropertyOperationInfo(input: {
  canonicalName: string;
  data: PropertyInfoInput;
  expectedUpdatedAt: string | null;
  session: AppSession;
}): Promise<SavePropertyOperationInfoResult> {
  // 이 회사 카탈로그에 있는 건물만(다른 회사 · 없는 이름은 거절).
  const building = (await getSessionBuildingCatalog(input.session)).byCanonical.get(input.canonicalName);
  if (!building) return { ok: false, error: "invalid_property" };
  const base = propertyMapMetaBase(building);

  const checked = validatePropertyInfoInput(base, input.data);
  if (!checked.ok) return { ok: false, error: checked.error };

  const organizationId = input.session.organization.id;
  const service = untyped(getSupabaseServiceClient());
  const values = {
    ...checked.value,
    shared_access: checked.value.shared_access as unknown as Json,
  };

  const conflict = async (): Promise<SavePropertyOperationInfoResult> => {
    const current = await readCurrent(service, organizationId, base);
    return current ? { ok: false, error: "conflict", current } : { ok: false, error: "save_failed" };
  };

  if (input.expectedUpdatedAt === null) {
    const { data, error } = await service
      .from("property_operation_infos")
      .insert({ ...values, canonical_name: input.canonicalName, organization_id: organizationId })
      .select(SELECT_COLUMNS)
      .single();
    if (error) {
      if (error.code === "23505") {
        // 손님용 정보 저장(손님 메시지 47 §6-3)이 먼저 줄을 만들었으면 직원 칸은 아직 기본값이다 — 그 줄이면 충돌 대신 고친다.
        // 사람이 직원 칸을 저장한 줄(`staff_info_saved = true`)이면 지금처럼 충돌.
        const adopted = await service
          .from("property_operation_infos")
          .update(values)
          .eq("organization_id", organizationId)
          .eq("canonical_name", input.canonicalName)
          .eq("staff_info_saved", false)
          .select(SELECT_COLUMNS)
          .maybeSingle();
        if (!adopted.error && adopted.data) return { ok: true, info: mergePropertyMapMeta(base, adopted.data as PropertyOperationInfoOverride) };
        return conflict();
      }
      console.error("[property-operation-info] insert failed", { code: error.code });
      return { ok: false, error: "save_failed" };
    }
    return { ok: true, info: mergePropertyMapMeta(base, data as PropertyOperationInfoOverride) };
  }

  const { data, error } = await service
    .from("property_operation_infos")
    .update(values)
    .eq("organization_id", organizationId)
    .eq("canonical_name", input.canonicalName)
    .eq("updated_at", input.expectedUpdatedAt)
    .select(SELECT_COLUMNS)
    .maybeSingle();
  if (error) {
    console.error("[property-operation-info] update failed", { code: error.code });
    return { ok: false, error: "save_failed" };
  }
  if (!data) return conflict();
  return { ok: true, info: mergePropertyMapMeta(base, data as PropertyOperationInfoOverride) };
}
