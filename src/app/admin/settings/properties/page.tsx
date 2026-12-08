import { TriangleAlert } from "lucide-react";

import "@/components/admin/settings/settings-white.css";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { buildingRowToRecord, type BuildingRecord, type BuildingRow } from "@/lib/buildings/catalog-model";
import { rolesWithCapability } from "@/config/capabilities";
import { getDictionary } from "@/lib/i18n";
import { orgScoped } from "@/lib/org-scope/org-scoped";
import { sessionOrganizationId, type OrganizationId } from "@/lib/org-scope/organization-id";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

import { PropertiesConsole, type ConsoleProperty } from "./properties-console";
import { PropertyTabsFrame } from "./property-tabs";
import "./properties.css";

/**
 * 설정 › 숙소 정보 › 건물(0-D ④, 2026-12-07) — 회사의 건물 목록(순서 = 캘린더 순서) · 이름 3개 언어 · 종류 · 지도 · 주소 ·
 * 연결된 Beds24 숙소. 보기: 조직이 있는 관리자 누구나. 고치기: `property_info.edit` 만(액션이 다시 본다).
 * 읽기는 서비스 키 + `orgScoped()`(이 회사만) — 건물 표 RLS 읽기와 같은 범위. 새 회사(건물 · 숙소 없음)는 빈 화면 안내.
 * 문서: docs/product/05-admin-web-ia.md 「설정 › 숙소 정보」 · docs/engineering/17-appendix/17c-0D.md ④.
 */
export const dynamic = "force-dynamic";

/** 역할 이름을 늘 같은 순서로 보이게(대표 → 전무 → …). */
const ROLE_ORDER = ["owner", "senior_managing_director", "office_admin", "cs_staff", "field_manager", "staff", "part_time_staff"] as const;

type PageProps = { searchParams?: Promise<Record<string, string | string[] | undefined>> };

const BUILDING_COLUMNS =
  "id, organization_id, building_key, canonical_name, name_ko, name_ja, name_en, sort_order, kind, status, " +
  "address_ko, address_ja, address_en, map_url, lat, lng, map_style, timezone, country_code, guest_keybox_visible, " +
  "property_client_id, created_at, updated_at";

/** 회사 하나의 건물 · 숙소 · 방(활성) — orgScoped 로 organization_id 조건이 자동으로 붙는다. */
function loadCompanyRows(organizationId: OrganizationId) {
  const db = orgScoped(getSupabaseServiceClient(), organizationId);
  return Promise.all([
    db.from("buildings").select(BUILDING_COLUMNS).order("sort_order", { ascending: true }).order("canonical_name", { ascending: true }),
    db.from("properties").select("id, name, building_id, external_property_id").neq("status", "archived").order("name", { ascending: true }),
    db.from("rooms").select("property_id").eq("status", "active"),
  ]);
}

export default async function PropertiesSettingsPage({ searchParams }: PageProps) {
  const session = await requireAdminPageSession({ nextPath: "/admin/settings/properties" });
  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const settings = dictionary.admin.settings;
  const copy = settings.properties;
  const canEdit = session.capabilities.includes("property_info.edit") && sessionOrganizationId(session) !== null;
  // 보기 전용 안내 「{roles} 역할이 고칠 수 있어요」 — 회사마다 바뀌는 값이 아니라 역할 정책(capabilities.ts)에서 읽는다.
  const editorRoles = ROLE_ORDER.filter((role) => rolesWithCapability("property_info.edit").includes(role))
    .map((role) => dictionary.roles[role])
    .join(" · ");
  const rawKey = ((await searchParams) ?? {}).b;
  const initialKey = (Array.isArray(rawKey) ? rawKey[0] : rawKey) ?? null;

  // 플랫폼 가상 조직(운영자 화면)은 회사 데이터가 없다 — 읽지 않고 빈 회사처럼 보인다.
  const organizationId = sessionOrganizationId(session);
  const empty = { data: [], error: null } as const;
  const [buildingsResult, propertiesResult, roomsResult] = organizationId
    ? await loadCompanyRows(organizationId)
    : [empty, empty, empty];
  const loadFailed = Boolean(buildingsResult.error || propertiesResult.error || roomsResult.error);
  if (loadFailed) {
    console.error(
      "[settings/properties] read failed",
      buildingsResult.error?.code,
      propertiesResult.error?.code,
      roomsResult.error?.code,
    );
  }

  const buildings: BuildingRecord[] = loadFailed
    ? []
    : ((buildingsResult.data ?? []) as unknown as BuildingRow[]).map(buildingRowToRecord);
  const roomCount = new Map<string, number>();
  for (const room of (roomsResult.data ?? []) as { property_id: string }[]) {
    roomCount.set(room.property_id, (roomCount.get(room.property_id) ?? 0) + 1);
  }
  const properties: ConsoleProperty[] = loadFailed
    ? []
    : ((propertiesResult.data ?? []) as { id: string; name: string; building_id: string | null; external_property_id: string | null }[]).map((property) => ({
        id: property.id,
        name: property.name,
        externalId: property.external_property_id,
        buildingId: property.building_id,
        roomCount: roomCount.get(property.id) ?? 0,
      }));

  return (
    <PropertyTabsFrame
      session={session}
      locale={locale}
      settings={settings}
      active="buildings"
      aside={loadFailed ? null : canEdit ? copy.orderNote : copy.readOnlyTag}
    >
      {loadFailed ? (
        <p className="stw-flash is-red" role="alert">
          <TriangleAlert aria-hidden="true" />
          {copy.loadFailed}
        </p>
      ) : (
        <PropertiesConsole
          key={`${buildings.length}:${properties.length}`}
          copy={copy}
          locale={locale}
          canEdit={canEdit}
          editorRoles={editorRoles}
          buildings={buildings}
          properties={properties}
          initialKey={initialKey}
        />
      )}
    </PropertyTabsFrame>
  );
}
