import { toCheckinBuilding, type CheckinBuilding } from "../../buildings/model";

import data from "./customer1-buildings.json";

// 고객 1번 회사의 건물 줄 — 시드(`scripts/dev/buildings-seed-data.ts`)와 같은 값. 출입 번호 · 비밀번호는 없다.
// 루트 `src/lib/__tests__/checkin-cross-app.test.ts` 가 이 JSON 이 시드와 같은지 본다(시드를 고치면 같이 고친다).
export const CUSTOMER1_PROPERTY_NAMES: readonly string[] = data.propertyNames;

/** `public.buildings` 줄 모양(DB 가 돌려주는 그대로). */
export function customer1Rows(organizationId: string): Record<string, unknown>[] {
  return data.buildings.map((row, index) => ({ id: `${organizationId}-b${index}`, organization_id: organizationId, ...row }));
}

export function customer1Buildings(organizationId: string): CheckinBuilding[] {
  return customer1Rows(organizationId).map(toCheckinBuilding);
}

export function buildingRow(organizationId: string, key: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: `${organizationId}-${key}`,
    organization_id: organizationId,
    building_key: key,
    canonical_name: key,
    name_ko: null,
    name_ja: null,
    name_en: null,
    sort_order: 0,
    status: "active",
    guest_keybox_visible: false,
    operational_excluded: false,
    checkin_enabled: true,
    name_aliases: [],
    whole_unit: false,
    room_label_aliases: {},
    extra_names: {},
    ...over,
  };
}
