"use server";

import { revalidatePath } from "next/cache";

import { logActivityAfterResponse } from "@/lib/activity-log";
import { activityRoomsList } from "@/lib/activity-log-model";
import { getAdminSessionForApi } from "@/lib/admin-session";
import { canWriteOpsCalendar } from "@/lib/ops-admin";
import { hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 설정 › 판매 캘린더 — 회사마다 건물 · 방 규칙 저장(2026-12-07).
 *
 * 도메인 계약: `docs/product/33-calendar-write-features.md` → 「회사별 건물 · 방 규칙」
 *
 * - 권한: 매번 `ops_calendar.write`(`canWriteOpsCalendar`). 없으면 `forbidden`(redirect 하지 않는다).
 * - 대상: 이 회사의 건물 · 방만 — 서비스 키로 쓰되 `organization_id` 로 거르고, 한 줄도 안 바뀌면 `not_found`.
 *   보관한(archived) 건물은 `not_found`(화면에 안 보이는 건물에 규칙이 남지 않게).
 *   큰방은 캘린더 한 행 뒤의 유닛 id 전부를 한 번에 받는다 — 하나라도 이 회사 것이 아니면 아무것도 안 바꾸고 `not_found`.
 *   (표의 RLS 쓰기는 플랫폼 운영자 · `property_room_manage` 덮어쓰기 권한자뿐이라 일반 관리자는 서비스 키 + 여기 확인으로 쓴다.)
 * - 바꾸는 칸은 셋뿐: `properties.exclude_from_urgent_vacant` · `properties.exclude_from_sales_total` · `rooms.is_large`.
 */
export type SalesCalendarRuleResult = { ok: true } | { ok: false; error: "forbidden" | "invalid" | "not_found" | "save_failed" };

export type PropertyRuleKey = "urgent_vacant" | "sales_total";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function writeContext() {
  const auth = await getAdminSessionForApi();
  if (!auth.ok) return null;
  const { session } = auth;
  if (!hasOrganizationContext(session) || !canWriteOpsCalendar(session)) return null;
  return {
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    supabase: getSupabaseServiceClient(),
  };
}

type WriteContext = NonNullable<Awaited<ReturnType<typeof writeContext>>>;

/** 활동 로그(docs/product/57) — 건물 · 방 이름은 정규 이름 그대로(화면이 번역). */
async function logRule(
  ctx: WriteContext,
  entry: { action: string; targetType: string; targetId: string | null; field: string; value: boolean; metadata: Record<string, string | string[] | number> },
) {
  await logActivityAfterResponse({
    organizationId: ctx.organizationId,
    actorUserId: ctx.actorUserId,
    actorName: ctx.actorName,
    feature: "settings",
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    changes: [{ field: entry.field, before: !entry.value, after: entry.value }],
    metadata: entry.metadata,
  });
}

/** 규칙을 읽는 화면 — 판매 캘린더(PC · 모바일) · 매출 · 가동률 · 대시보드 홈 · 이 설정 화면. */
function revalidateRuleScreens() {
  revalidatePath("/admin/settings/sales-calendar");
  revalidatePath("/admin/ops", "layout");
  revalidatePath("/mobile/ops", "layout");
  revalidatePath("/admin");
}

export async function setPropertyRule(input: { propertyId: string; rule: PropertyRuleKey; value: boolean }): Promise<SalesCalendarRuleResult> {
  const ctx = await writeContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  if (
    typeof input?.propertyId !== "string" ||
    !UUID_RE.test(input.propertyId) ||
    (input.rule !== "urgent_vacant" && input.rule !== "sales_total") ||
    typeof input.value !== "boolean"
  ) {
    return { ok: false, error: "invalid" };
  }
  const patch =
    input.rule === "urgent_vacant" ? { exclude_from_urgent_vacant: input.value } : { exclude_from_sales_total: input.value };
  const { data, error } = await ctx.supabase
    .from("properties")
    .update(patch)
    .eq("id", input.propertyId)
    .eq("organization_id", ctx.organizationId)
    .neq("status", "archived")
    .select("id, name");
  if (error) {
    console.error("[sales-calendar-rules] property rule save failed", error.code);
    return { ok: false, error: "save_failed" };
  }
  if (!data || data.length === 0) return { ok: false, error: "not_found" };
  await logRule(ctx, {
    action: "settings.sales_property_rule",
    targetType: "property",
    targetId: input.propertyId,
    field: input.rule === "urgent_vacant" ? "exclude_from_urgent_vacant" : "exclude_from_sales_total",
    value: input.value,
    metadata: { building_name: data[0].name },
  });
  revalidateRuleScreens();
  return { ok: true };
}

/** 한 번에 받는 유닛 수 상한 — 캘린더 한 행 뒤 유닛은 보통 1~3개. */
const MAX_ROOM_IDS = 20;

export async function setRoomsLarge(input: { roomIds: string[]; value: boolean }): Promise<SalesCalendarRuleResult> {
  const ctx = await writeContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  const roomIds = Array.isArray(input?.roomIds) ? [...new Set(input.roomIds)] : [];
  if (
    roomIds.length === 0 ||
    roomIds.length > MAX_ROOM_IDS ||
    roomIds.some((id) => typeof id !== "string" || !UUID_RE.test(id)) ||
    typeof input.value !== "boolean"
  ) {
    return { ok: false, error: "invalid" };
  }
  // 전부 이 회사 것인지 먼저 본다 — 일부만 바뀌는 일이 없게.
  const owned = await ctx.supabase
    .from("rooms")
    .select("id, room_label, properties(name)")
    .in("id", roomIds)
    .eq("organization_id", ctx.organizationId);
  if (owned.error) {
    console.error("[sales-calendar-rules] large room check failed", owned.error.code);
    return { ok: false, error: "save_failed" };
  }
  if ((owned.data ?? []).length !== roomIds.length) return { ok: false, error: "not_found" };
  const { data, error } = await ctx.supabase
    .from("rooms")
    .update({ is_large: input.value })
    .in("id", roomIds)
    .eq("organization_id", ctx.organizationId)
    .select("id");
  if (error) {
    console.error("[sales-calendar-rules] large room save failed", error.code);
    return { ok: false, error: "save_failed" };
  }
  if (!data || data.length === 0) return { ok: false, error: "not_found" };
  const roomLabels = (owned.data ?? []).map((room) =>
    [room.properties?.name, room.room_label].filter(Boolean).join(" "),
  );
  await logRule(ctx, {
    action: "settings.sales_room_large",
    targetType: "room",
    targetId: roomIds.length === 1 ? roomIds[0] : null,
    field: "is_large",
    value: input.value,
    metadata: { rooms: activityRoomsList(roomLabels), count: roomIds.length },
  });
  revalidateRuleScreens();
  return { ok: true };
}
