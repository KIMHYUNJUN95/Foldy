"use server";

/**
 * 방별 손님용 비밀번호 서버 액션(결정 11 — 암호화 저장소). docs/product/51a §10-9 · 54 §5-1 · §5-2.
 * PC 지식베이스 화면(방 칸 「손님용 비밀번호」)이 부른다.
 *
 * - 화면에는 값이 가지 않는다 — 상태(있음/없음 · 끝 2자리)만. 값은 `revealRoomAccessCode` 로 한 번에 하나, 관리 권한(manage 또는 property_info.edit)만, 누를 때마다 기록.
 * - 권한: `ACCESS_CODE_ACTION_CAPABILITY`(src/config/ai-guest-policy.ts). 지원 보기는 상태만(끝 2자리 없음), 쓰기 · 보기 forbidden.
 * - 조직 id 는 세션에서. service_role + 조직 조건, 쓰기 · 보기 DB 함수는 조직 · 권한을 한 번 더 본다.
 * - 지우기는 되돌릴 수 없다(하드 삭제 — Vault 값도 함께 지워짐). 보기 기록은 남는다.
 */

import { canDoAccessCodeAction, type AccessCodeAction } from "@/config/ai-guest-policy";
import {
  ACCESS_CODE_VALUE_MAX,
  AccessCodeRevealError,
  isAccessCodeKind,
  loadAccessCodeRows,
  revealAccessCodes,
  toAccessCodeStatus,
  writeAccessCode,
} from "@/lib/ai/access-codes-server";
import { isUuid } from "@/lib/ai/kb-model";
import { buildingBelongs, loadKbBuildings } from "@/lib/ai/kb-server";
import { roomBuildingOf } from "@/lib/ai/rooms-server";
import type {
  AccessCodeDeleteResult,
  AccessCodeListResult,
  AccessCodeRevealResult,
  AccessCodeSaveResult,
  KbFailure,
} from "@/lib/ai/kb-types";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Gate = { ok: true; organizationId: string; userId: string; locale: string; capabilities: readonly string[]; supportView: boolean } | KbFailure;

const forbidden: KbFailure = { ok: false, error: "forbidden" };
const invalid: KbFailure = { ok: false, error: "invalid" };
const notFound: KbFailure = { ok: false, error: "not_found" };
const failed: KbFailure = { ok: false, error: "failed" };

async function gate(action: AccessCodeAction): Promise<Gate> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return forbidden;
  if (!canDoAccessCodeAction(action, session.capabilities, session.supportMode)) return forbidden;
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
  console.error(`[room-access-codes] ${where}`, error instanceof Error ? error.message : "unknown");
}

export async function listRoomAccessCodes(): Promise<AccessCodeListResult> {
  const auth = await gate("read");
  if (!auth.ok) return auth;
  try {
    const service = getSupabaseServiceClient();
    const [buildings, rows] = await Promise.all([
      loadKbBuildings(service, auth.organizationId, auth.locale),
      loadAccessCodeRows(service, auth.organizationId),
    ]);
    return {
      ok: true,
      board: {
        buildings,
        codes: rows.map((row) => toAccessCodeStatus(row, auth.supportView)),
        canManage: canDoAccessCodeAction("manage", auth.capabilities, auth.supportView),
        supportView: auth.supportView,
      },
    };
  } catch (error) {
    logFailure("list", error);
    return failed;
  }
}

/** 저장/바꾸기 — 같은 (건물, 방 또는 건물 공용, 종류)는 한 줄(값만 바뀜). 빈 값은 저장하지 않는다(지우기를 쓴다). */
export async function saveRoomAccessCode(input: unknown): Promise<AccessCodeSaveResult> {
  const auth = await gate("manage");
  if (!auth.ok) return auth;
  const raw = (input ?? {}) as Record<string, unknown>;
  const buildingId = raw.buildingId;
  const roomId = raw.roomId ?? null;
  const value = typeof raw.value === "string" ? raw.value.trim() : "";
  if (!isUuid(buildingId) || (roomId !== null && !isUuid(roomId)) || !isAccessCodeKind(raw.kind)) return invalid;
  if (!value || value.length > ACCESS_CODE_VALUE_MAX) return invalid;
  try {
    const service = getSupabaseServiceClient();
    if (!(await buildingBelongs(auth.organizationId, buildingId))) return invalid;
    if (roomId !== null && (await roomBuildingOf(service, auth.organizationId, roomId))?.buildingId !== buildingId) return invalid;
    const written = await writeAccessCode(service, auth.organizationId, { buildingId, roomId, kind: raw.kind, value }, auth.userId);
    if (!written.ok) return { ok: false, error: written.error };
    const [row] = await loadAccessCodeRows(service, auth.organizationId, { ids: [written.id] });
    return row ? { ok: true, code: toAccessCodeStatus(row, false) } : failed;
  } catch (error) {
    logFailure("save", error);
    return failed;
  }
}

/** 「확인 필요」 줄에 방 고르기 — 값은 그대로 두고 그 방 줄이 된다. 그 방에 같은 종류가 이미 있으면 conflict. */
export async function assignRoomAccessCode(input: unknown): Promise<AccessCodeSaveResult> {
  const auth = await gate("manage");
  if (!auth.ok) return auth;
  const raw = (input ?? {}) as Record<string, unknown>;
  if (!isUuid(raw.id) || !isUuid(raw.roomId)) return invalid;
  const id = raw.id;
  const roomId = raw.roomId;
  try {
    const service = getSupabaseServiceClient();
    const [row] = await loadAccessCodeRows(service, auth.organizationId, { ids: [id] });
    if (!row) return notFound;
    if (!row.needs_review) return invalid;
    if ((await roomBuildingOf(service, auth.organizationId, roomId))?.buildingId !== row.building_id) return invalid;
    const { data, error } = await service
      .from("access_codes")
      .update({ room_id: roomId, needs_review: false, source_label: null, updated_by: auth.userId })
      .eq("organization_id", auth.organizationId)
      .eq("id", id)
      .eq("needs_review", true)
      .select("id");
    if (error) {
      if (error.code === "23505") return { ok: false, error: "conflict" };
      throw new Error(`assign: ${error.code ?? "unknown"}`);
    }
    if (!Array.isArray(data) || data.length === 0) return { ok: false, error: "stale" };
    const [updated] = await loadAccessCodeRows(service, auth.organizationId, { ids: [id] });
    return updated ? { ok: true, code: toAccessCodeStatus(updated, false) } : failed;
  } catch (error) {
    logFailure("assign", error);
    return failed;
  }
}

/** 지우기(하드 삭제) — Vault 값도 트리거로 지워진다. 옛 칸은 비었다(E0g) — 그 방은 비어 있게 된다. */
export async function deleteRoomAccessCode(id: unknown): Promise<AccessCodeDeleteResult> {
  const auth = await gate("manage");
  if (!auth.ok) return auth;
  if (!isUuid(id)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const { data, error } = await service
      .from("access_codes")
      .delete()
      .eq("organization_id", auth.organizationId)
      .eq("id", id)
      .select("id");
    if (error) throw new Error(`delete: ${error.code ?? "unknown"}`);
    return Array.isArray(data) && data.length > 0 ? { ok: true, id } : notFound;
  } catch (error) {
    logFailure("delete", error);
    return failed;
  }
}

/** 값 보기 — 관리 권한(manage 또는 property_info.edit)만, 한 번에 하나, 부를 때마다 보기 기록(staff_view). 값은 로그에 남기지 않는다. */
export async function revealRoomAccessCode(id: unknown): Promise<AccessCodeRevealResult> {
  const auth = await gate("manage");
  if (!auth.ok) return auth;
  if (!isUuid(id)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const values = await revealAccessCodes(service, auth.organizationId, [id], { reason: "staff_view", actorId: auth.userId });
    const value = values.get(id);
    return value === undefined ? notFound : { ok: true, id, value };
  } catch (error) {
    if (error instanceof AccessCodeRevealError && error.reason === "forbidden") return forbidden;
    logFailure("reveal", error);
    return failed;
  }
}
