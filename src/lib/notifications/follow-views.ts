import "server-only";

/**
 * 「따라가는 것」 목록 읽기(단계 N4, 2026-12-14) — 모바일 알림 화면 · 대시보드 알림 화면의 「따라가는 것」 탭.
 *
 * - 내 따라가기 줄(`notification_follows`, 회사 = 세션 회사 · 사람 = 나)만 읽고, 대상 이름을 이 회사 표에서 찾는다.
 *   대상이 지워졌거나 이제 이 회사 것이 아니면 이름 없이(「이제 볼 수 없어요」) 줄만 남겨 「그만」으로 지울 수 있게 한다.
 * - 건물 이름은 데이터 — 건물 카탈로그(`buildingDisplayName`)로 보는 사람 언어로 바꾼다. 우리 회사 값은 없다.
 * - 주소는 화면별로: 모바일 = `/mobile/...`, 대시보드 = `/admin/...`(대시보드는 모바일로 넘어가지 않는다). 상세 화면이 없는
 *   대상(건물 · 예약)은 목록 화면으로 간다.
 *
 * 문서: docs/product/14-notification-design.md 「N4 알림 보이기 — 따라가기」
 */
import type { FollowTarget } from "@/lib/notifications/catalog";
import { buildingDisplayName, type BuildingCatalog } from "@/lib/buildings/catalog-model";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Locale } from "@/lib/i18n";

export type FollowView = {
  id: string;
  targetType: FollowTarget;
  targetId: string;
  /** 대상 이름(보는 사람 언어). null = 지워졌거나 볼 수 없음. */
  name: string | null;
  /** 둘째 줄(건물 · 방 등). */
  detail: string | null;
  href: string | null;
};

const MAX_FOLLOWS = 200;
const TYPES: readonly FollowTarget[] = ["person", "building", "reservation", "maintenance"];

type Surface = "mobile" | "admin";

/** `ref` = 사람이면 회원 id(membership), 건물이면 건물 열쇠(`buildings.building_key`) — 화면 주소가 쓰는 값. */
function hrefFor(surface: Surface, type: FollowTarget, targetId: string, ref: string | null): string | null {
  const id = encodeURIComponent(targetId);
  if (surface === "admin") {
    switch (type) {
      case "maintenance":
        return `/admin/maintenance?report=${id}`;
      case "person":
        return ref ? `/admin/users?member=${encodeURIComponent(ref)}` : null;
      case "reservation":
        return "/admin/calendar";
      case "building":
        // 대시보드 숙소 설정(`/admin/settings/properties?b=건물 열쇠`)에서 그 건물을 골라 연다.
        return ref ? `/admin/settings/properties?b=${encodeURIComponent(ref)}` : null;
    }
  }
  switch (type) {
    case "maintenance":
      return `/mobile/requests/maintenance/${id}`;
    case "person":
      return ref ? `/mobile/users/${encodeURIComponent(ref)}` : null;
    case "reservation":
      return "/mobile/calendar";
    case "building":
      return null;
  }
}

function placeOf(catalog: BuildingCatalog, propertyName: string | null, roomLabel: string | null, locale: Locale): string | null {
  const building = propertyName ? catalog.lookup(propertyName) : null;
  const place = building ? buildingDisplayName(building, locale) : propertyName;
  return [place, roomLabel].filter(Boolean).join(" ") || null;
}

export async function loadFollowViews(input: {
  organizationId: string;
  userId: string;
  locale: Locale;
  catalog: BuildingCatalog;
  surface: Surface;
}): Promise<FollowView[]> {
  try {
    const db = getSupabaseServiceClient();
    const { data, error } = await db
      .from("notification_follows")
      .select("id, target_type, target_id, created_at")
      .eq("organization_id", input.organizationId)
      .eq("user_id", input.userId)
      .order("created_at", { ascending: false })
      .limit(MAX_FOLLOWS);
    if (error) {
      console.error("[notifications] follows read failed", { code: error.code ?? "unknown" });
      return [];
    }
    const rows = (data ?? []).filter((row): row is typeof row & { target_type: FollowTarget } =>
      (TYPES as readonly string[]).includes(row.target_type),
    );
    const ids = (type: FollowTarget) => Array.from(new Set(rows.filter((row) => row.target_type === type).map((row) => row.target_id)));
    const personIds = ids("person");
    const reservationIds = ids("reservation");
    const maintenanceIds = ids("maintenance");
    const org = input.organizationId;

    // id 모양이 틀린 줄(uuid 아님)이 섞이면 표 읽기가 통째로 실패한다 → uuid 만 묻는다.
    const uuid = (list: string[]) => list.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    const [people, profiles, reservations, reports] = await Promise.all([
      personIds.length
        ? db.from("memberships").select("id, user_id").eq("organization_id", org).eq("status", "active").in("user_id", uuid(personIds))
        : null,
      personIds.length ? db.from("profiles").select("id, name").in("id", uuid(personIds)) : null,
      reservationIds.length
        ? db.from("reservations").select("id, guest_name, property_name, room_label").eq("organization_id", org).in("id", uuid(reservationIds))
        : null,
      maintenanceIds.length
        ? db.from("maintenance_reports").select("id, issue_title, property_name, room_label").eq("organization_id", org).in("id", uuid(maintenanceIds))
        : null,
    ]);

    const membershipOf = new Map((people?.data ?? []).map((row) => [row.user_id, row.id]));
    const nameOf = new Map((profiles?.data ?? []).map((row) => [row.id, row.name]));
    const reservationOf = new Map((reservations?.data ?? []).map((row) => [row.id, row]));
    const reportOf = new Map((reports?.data ?? []).map((row) => [row.id, row]));

    return rows.map((row) => {
      const base = { id: row.id, targetType: row.target_type, targetId: row.target_id };
      switch (row.target_type) {
        case "person": {
          const membershipId = membershipOf.get(row.target_id) ?? null;
          const name = membershipId ? (nameOf.get(row.target_id) ?? null) : null;
          return { ...base, name, detail: null, href: name ? hrefFor(input.surface, "person", row.target_id, membershipId) : null };
        }
        case "building": {
          const building = input.catalog.byId.get(row.target_id) ?? null;
          return {
            ...base,
            name: building ? buildingDisplayName(building, input.locale) : null,
            detail: null,
            href: building ? hrefFor(input.surface, "building", row.target_id, building.key) : null,
          };
        }
        case "reservation": {
          const reservation = reservationOf.get(row.target_id);
          return {
            ...base,
            name: reservation ? reservation.guest_name || null : null,
            detail: reservation ? placeOf(input.catalog, reservation.property_name, reservation.room_label, input.locale) : null,
            href: reservation ? hrefFor(input.surface, "reservation", row.target_id, null) : null,
          };
        }
        case "maintenance": {
          const report = reportOf.get(row.target_id);
          return {
            ...base,
            name: report ? report.issue_title || null : null,
            detail: report ? placeOf(input.catalog, report.property_name, report.room_label, input.locale) : null,
            href: report ? hrefFor(input.surface, "maintenance", row.target_id, null) : null,
          };
        }
      }
    });
  } catch (error) {
    console.error("[notifications] follows read threw", { message: error instanceof Error ? error.message : "unknown" });
    return [];
  }
}

/** 상세 화면 「따라가기」 버튼의 처음 상태 — 이 대상을 따라가는 내 줄 id(없으면 null). */
export async function loadFollowId(input: {
  organizationId: string;
  userId: string;
  targetType: FollowTarget;
  targetId: string;
}): Promise<string | null> {
  const { data, error } = await getSupabaseServiceClient()
    .from("notification_follows")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("user_id", input.userId)
    .eq("target_type", input.targetType)
    .eq("target_id", input.targetId)
    .is("event_key", null)
    .maybeSingle();
  if (error) return null;
  return data?.id ?? null;
}
