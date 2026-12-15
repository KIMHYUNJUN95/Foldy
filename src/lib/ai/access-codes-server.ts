/**
 * 방별 손님용 비밀번호 저장소(결정 11 — Supabase Vault + `access_codes`) 서버 도우미. docs/product/51a §10-9 · 54 §5-1 · §5-2.
 *
 * - 값은 Vault 에만. 표(`access_codes`)에는 참조 · 끝 2자리 · 확인 필요 표시만. 표 · 함수 모두 service_role 만(화면 JWT 불가).
 * - 값을 읽는 길은 `reveal_access_codes` 하나 — 부를 때마다 `access_code_reveals` 에 기록(누가 · 방 · 종류 · 이유). 결과를 로그에 싣지 않는다.
 * - 글 가리기는 `mask_access_codes` — 값을 돌려받지 않고 자리 표시로 바꾼 글만 받는다(기록 없음).
 * - 모든 쿼리에 organization_id 조건(service_role 은 RLS 를 건너뛴다).
 */

import "server-only";

import type { AccessCodeKind, AccessCodeStatus } from "@/lib/ai/kb-types";
import { roomBuildingOf } from "@/lib/ai/rooms-server";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = ReturnType<typeof getSupabaseServiceClient>;

export const ACCESS_CODE_KINDS: readonly AccessCodeKind[] = ["entry", "wifi_name", "wifi_password"];
export const ACCESS_CODE_VALUE_MAX = 200;

const COLUMNS = "id, building_id, room_id, kind, last2, needs_review, source_label, updated_at";

export type AccessCodeRow = {
  id: string;
  building_id: string;
  room_id: string | null;
  kind: AccessCodeKind;
  last2: string | null;
  needs_review: boolean;
  source_label: string | null;
  updated_at: string;
};

export function isAccessCodeKind(value: unknown): value is AccessCodeKind {
  return typeof value === "string" && (ACCESS_CODE_KINDS as readonly string[]).includes(value);
}

export function toAccessCodeStatus(row: AccessCodeRow, supportView: boolean): AccessCodeStatus {
  return {
    id: row.id,
    buildingId: row.building_id,
    roomId: row.room_id,
    kind: row.kind,
    last2: supportView ? null : row.last2,
    needsReview: row.needs_review,
    sourceLabel: row.source_label,
    updatedAt: row.updated_at,
  };
}

export async function loadAccessCodeRows(
  service: Service,
  organizationId: string,
  filter: { ids?: readonly string[]; buildingId?: string } = {},
): Promise<AccessCodeRow[]> {
  let query = service.from("access_codes").select(COLUMNS).eq("organization_id", organizationId).eq("audience", "guest");
  if (filter.ids) query = query.in("id", [...filter.ids]);
  if (filter.buildingId) query = query.eq("building_id", filter.buildingId);
  const { data, error } = await query.order("building_id").order("kind");
  if (error) throw new Error(`access codes read failed: ${error.code ?? "unknown"}`);
  return (data ?? []) as AccessCodeRow[];
}

export type WriteAccessCodeOutcome = { ok: true; id: string } | { ok: false; error: "forbidden" | "invalid" | "failed" };

/** 쓰기/바꾸기 — DB 함수가 조직 · 건물 · 방 · 권한(manage)을 다시 본다. */
export async function writeAccessCode(
  service: Service,
  organizationId: string,
  input: { buildingId: string; roomId: string | null; kind: AccessCodeKind; value: string },
  actorId: string,
): Promise<WriteAccessCodeOutcome> {
  const { data, error } = await service.rpc("write_access_code", {
    p_organization_id: organizationId,
    p_building_id: input.buildingId,
    p_room_id: input.roomId,
    p_kind: input.kind,
    p_secret: input.value,
    p_actor: actorId,
  });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "forbidden" };
    if (error.code === "22023") return { ok: false, error: "invalid" };
    console.error("[access-codes] write failed", { code: error.code ?? "unknown" });
    return { ok: false, error: "failed" };
  }
  return typeof data === "string" ? { ok: true, id: data } : { ok: false, error: "failed" };
}

/**
 * 값 꺼내기(기록 남김). `staff_view` = 사람이 「보기」(DB 가 manage 를 다시 본다), `ai_fill` = 서버가 손님 답장을 채우거나 가리기 목록을 만들 때.
 * 다른 회사 id 는 빈 결과. 실패하면 던진다 — 기록 없이 값이 나가는 길은 없다.
 */
export async function revealAccessCodes(
  service: Service,
  organizationId: string,
  ids: readonly string[],
  use: { reason: "staff_view" | "ai_fill"; actorId: string | null; conversationId?: string | null },
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await service.rpc("reveal_access_codes", {
    p_organization_id: organizationId,
    p_code_ids: [...ids],
    p_reason: use.reason,
    p_actor: use.actorId,
    p_conversation_id: use.conversationId ?? null,
  });
  if (error) {
    const reason = error.code === "42501" ? "forbidden" : "failed";
    throw new AccessCodeRevealError(reason);
  }
  const out = new Map<string, string>();
  for (const row of Array.isArray(data) ? (data as Array<{ code_id?: unknown; secret?: unknown }>) : []) {
    if (typeof row.code_id === "string" && typeof row.secret === "string") out.set(row.code_id, row.secret);
  }
  return out;
}

export class AccessCodeRevealError extends Error {
  constructor(readonly reason: "forbidden" | "failed") {
    super(`access code reveal ${reason}`);
  }
}

/** 글 안의 저장된 값 → `{entry_code_room}` · `{wifi}`. 모양이 틀린 답이면 던진다(가리지 못한 글을 저장하지 않게). */
/** `mask_access_codes` 한 번에 받는 글 수 — SQL 함수의 `cardinality(p_texts) > 500` 막기와 같은 값(202701010102). */
export const MASK_ACCESS_CODES_BATCH = 500;

/** 같은 글은 한 번만, 500개씩 나눠 동시에 부르고 원래 순서로 되돌린다. 한 조각이라도 실패하면 던진다(부르는 쪽이 전체를 더 가림). */
export async function maskStoredAccessCodes(service: Service, organizationId: string, texts: readonly string[]): Promise<string[]> {
  if (texts.length === 0) return [];
  const unique = [...new Set(texts)];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += MASK_ACCESS_CODES_BATCH) batches.push(unique.slice(i, i + MASK_ACCESS_CODES_BATCH));
  const results = await Promise.all(
    batches.map(async (batch) => {
      const { data, error } = await service.rpc("mask_access_codes", { p_organization_id: organizationId, p_texts: batch });
      if (error) throw new Error(`access code mask failed: ${error.code ?? "unknown"}`);
      if (!Array.isArray(data) || data.length !== batch.length) throw new Error("access code mask failed: shape");
      return data.map((value, i) => (typeof value === "string" ? value : batch[i]));
    }),
  );
  const masked = new Map(unique.map((text, i) => [text, results[Math.floor(i / MASK_ACCESS_CODES_BATCH)][i % MASK_ACCESS_CODES_BATCH]]));
  return texts.map((text) => masked.get(text)!);
}

export type GuestAccessValues = {
  /** 이 방 손님용 출입 번호 → 없으면 건물 공용 번호 → 없으면 null(부르는 쪽이 옛 칸으로 대신). `includeEntry` 가 거짓이면 늘 null. */
  entryCode: string | null;
  wifiName: string | null;
  wifiPassword: string | null;
};

const EMPTY_VALUES: GuestAccessValues = { entryCode: null, wifiName: null, wifiPassword: null };

/**
 * 손님 답장 자리 표시 채우기용 — 대화의 방(room_id)이 있으면 그 방 값 먼저, 없으면 건물 공용 값. 확인 필요 줄은 채우기에 안 쓴다.
 * 실제로 채울 줄만 꺼낸다(`ai_fill` 기록도 그 줄만) — 출입 번호는 `includeEntry`(코드 볼 권한)일 때만.
 * 다른 값 가리기는 `maskStoredAccessCodes`(DB 안)로. `actorId` 는 부르는 쪽이 확인한 지금 사용자여야 한다.
 */
export async function loadGuestAccessValues(
  service: Service,
  organizationId: string,
  target: { roomId: string | null; buildingId: string | null },
  use: { actorId: string | null; conversationId: string | null; includeEntry: boolean },
): Promise<GuestAccessValues> {
  let buildingId = target.buildingId;
  if (target.roomId) buildingId = (await roomBuildingOf(service, organizationId, target.roomId))?.buildingId ?? buildingId;
  if (!buildingId) return EMPTY_VALUES;
  const rows = await loadAccessCodeRows(service, organizationId, { buildingId });
  const fillRow = (kind: AccessCodeKind): AccessCodeRow | null =>
    (target.roomId ? rows.find((row) => row.kind === kind && row.room_id === target.roomId) : undefined) ??
    rows.find((row) => row.kind === kind && row.room_id === null && !row.needs_review) ??
    null;
  const picked = {
    entry: use.includeEntry ? fillRow("entry") : null,
    wifi_name: fillRow("wifi_name"),
    wifi_password: fillRow("wifi_password"),
  };
  const ids = Object.values(picked).flatMap((row) => (row ? [row.id] : []));
  if (ids.length === 0) return EMPTY_VALUES;
  const values = await revealAccessCodes(service, organizationId, ids, {
    reason: "ai_fill",
    actorId: use.actorId,
    conversationId: use.conversationId,
  });
  const valueOf = (row: AccessCodeRow | null): string | null => {
    const value = row ? values.get(row.id)?.trim() : null;
    return value ? value : null;
  };
  return { entryCode: valueOf(picked.entry), wifiName: valueOf(picked.wifi_name), wifiPassword: valueOf(picked.wifi_password) };
}
