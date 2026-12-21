// 회사별 건물 데이터(`public.buildings`)에서 체크인 앱이 쓰는 칸과 판단(DB 없음 — 테스트로 덮는다). 읽기는 load.ts.
// 건물 이름 · 규칙은 코드에 두지 않는다 — 회사마다 `buildings` 줄에서 온다(0-D ⑤ S3-2).

export type CheckinBuilding = {
  organizationId: string;
  key: string;
  canonicalName: string;
  nameKo: string | null;
  nameJa: string | null;
  nameEn: string | null;
  /** ko · ja · en 밖 언어의 이름(언어 태그 → 이름). */
  extraNames: Readonly<Record<string, string>>;
  nameAliases: readonly string[];
  sortOrder: number;
  active: boolean;
  checkinEnabled: boolean;
  operationalExcluded: boolean;
  /** 독채 — 손님에게 방 번호 대신 건물 이름을 보여 준다. */
  wholeUnit: boolean;
  /** 방 이름 예외: 예약의 방 이름 → 손님에게 보일 방 번호. */
  roomLabelAliases: Readonly<Record<string, string>>;
  guestKeyboxVisible: boolean;
};

export const BUILDING_COLUMNS =
  "organization_id, building_key, canonical_name, name_ko, name_ja, name_en, extra_names, name_aliases, sort_order, status, checkin_enabled, operational_excluded, whole_unit, room_label_aliases, guest_keybox_visible";

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

function textRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" && entry.trim()) out[key] = entry.trim();
  }
  return out;
}

export function toCheckinBuilding(row: Record<string, unknown>): CheckinBuilding {
  return {
    organizationId: String(row.organization_id),
    key: String(row.building_key),
    canonicalName: String(row.canonical_name),
    nameKo: text(row.name_ko),
    nameJa: text(row.name_ja),
    nameEn: text(row.name_en),
    extraNames: textRecord(row.extra_names),
    nameAliases: Array.isArray(row.name_aliases) ? row.name_aliases.filter((alias): alias is string => typeof alias === "string") : [],
    sortOrder: typeof row.sort_order === "number" ? row.sort_order : 0,
    active: row.status === "active",
    checkinEnabled: row.checkin_enabled === true,
    operationalExcluded: row.operational_excluded === true,
    wholeUnit: row.whole_unit === true,
    roomLabelAliases: textRecord(row.room_label_aliases),
    guestKeyboxVisible: row.guest_keybox_visible === true,
  };
}

export function findBuilding(buildings: readonly CheckinBuilding[], key: string): CheckinBuilding | null {
  return buildings.find((building) => building.key === key) ?? null;
}

/** 숙박 · 체크인 코드를 만드는 건물인가 — 보관(archived) · 셀프 체크인 끔 · 현장 운영 제외는 만들지 않는다. */
export function usesSelfCheckin(building: CheckinBuilding): boolean {
  return building.active && building.checkinEnabled && !building.operationalExcluded;
}

function normalizeName(value: string) {
  return value.replace(/\s+/g, "").replace(/[_()\-]/g, "").toLowerCase();
}

const EXACT_NAME = Number.MAX_SAFE_INTEGER;

// 이름 칸(기준 이름 · 언어별 이름)은 통째로 같을 때만, 별칭은 들어 있으면 맞는다 — 짧은 건물 이름이 남의 이름 안에서 걸리지 않게.
function matchScore(building: CheckinBuilding, name: string): number {
  const names = [building.canonicalName, building.nameKo, building.nameJa, building.nameEn, ...Object.values(building.extraNames)];
  if (names.some((candidate) => candidate && normalizeName(candidate) === name)) return EXACT_NAME;
  let best = 0;
  for (const alias of building.nameAliases) {
    const needle = normalizeName(alias);
    if (needle && needle.length > best && name.includes(needle)) best = needle.length;
  }
  return best;
}

function tieOrder(a: CheckinBuilding, b: CheckinBuilding): number {
  return Number(usesSelfCheckin(b)) - Number(usesSelfCheckin(a)) || a.sortOrder - b.sortOrder || (a.key < b.key ? -1 : 1);
}

/**
 * 예약의 건물 이름(`public.reservations.property_name`, 자유 글) → 그 회사의 건물.
 * 여러 건물이 맞으면 가장 길게 맞은 쪽 → 셀프 체크인을 쓰는 건물(보관 · 꺼진 건물이 활성 건물을 가리지 않게) → 순서(`sort_order`) → 키.
 * 건물 목록은 한 회사 것만 넘긴다.
 */
export function matchBuilding(buildings: readonly CheckinBuilding[], propertyName: string): CheckinBuilding | null {
  const name = normalizeName(propertyName);
  if (!name) return null;
  let best: CheckinBuilding | null = null;
  let bestScore = 0;
  for (const building of buildings) {
    const score = matchScore(building, name);
    if (score === 0) continue;
    if (!best || score > bestScore || (score === bestScore && tieOrder(building, best) < 0)) {
      best = building;
      bestScore = score;
    }
  }
  return best;
}

/** 손님에게 보일 건물 이름 — 그 언어 이름이 없으면 영어, 영어도 없으면 기준 이름. */
export function buildingNameOf(building: CheckinBuilding, locale: string): string {
  const own = locale === "ko" ? building.nameKo : locale === "ja" ? building.nameJa : locale === "en" ? building.nameEn : building.extraNames[locale];
  return own ?? building.nameEn ?? building.canonicalName;
}
