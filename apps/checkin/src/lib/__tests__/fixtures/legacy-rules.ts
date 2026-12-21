// 건물 데이터로 옮기기 **전** 체크인 앱에 박혀 있던 고객 1번 규칙의 고정 사본(2026-12-21, 0-D ⑤ S3-2).
// 실행 코드가 아니다 — `buildings-parity.test.ts` 가 새 규칙(건물 데이터)과 결과가 같은지 볼 때만 쓴다. 고치지 않는다.

function normalize(value: string) {
  return value.replace(/\s+/g, "").replace(/[_()\-]/g, "").toLowerCase();
}

const RULES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["arakicho_a", ["아라키초a", "arakichoa", "荒木町a"]],
  ["arakicho_b", ["아라키초b", "arakichob", "荒木町b"]],
  ["kabukicho", ["가부키초", "kabukicho", "歌舞伎町"]],
  ["takadanobaba", ["다카다노바바", "타카다노바바", "takadanobaba", "高田馬場"]],
  ["okubo_a", ["오쿠보a", "okuboa", "okuboab棟", "okuboab동", "大久保a"]],
  ["okubo_b", ["오쿠보b", "okubob", "okuboba棟", "okuboba동", "大久保b"]],
  ["okubo_c", ["오쿠보c", "okuboc", "okubockr", "大久保c"]],
  ["sano", ["사노", "sano", "佐野"]],
  ["stay_ari", ["stayariapartmenthotel"]],
];

export function legacyBuildingKeyOf(propertyName: string): string | null {
  const key = normalize(propertyName);
  for (const [buildingKey, candidates] of RULES) {
    if (candidates.some((candidate) => key.includes(candidate))) return buildingKey;
  }
  return null;
}

export const LEGACY_BUILDING_KEYS: readonly string[] = RULES.map(([buildingKey]) => buildingKey);

const CANONICAL_NAME_BY_KEY: Readonly<Record<string, string>> = {
  arakicho_a: "아라키초A",
  arakicho_b: "아라키초B",
  kabukicho: "가부키초",
  takadanobaba: "다카다노바바",
  okubo_a: "오쿠보A",
  okubo_b: "오쿠보B",
  okubo_c: "오쿠보C",
  stay_ari: "STAY ARI Apartment Hotel",
  sano: "사노",
};

export function legacyCanonicalNameOf(buildingKey: string): string | null {
  return CANONICAL_NAME_BY_KEY[buildingKey] ?? null;
}

export const LEGACY_EXCLUDED_PROPERTY_KEYS: ReadonlySet<string> = new Set(["sano"]);
export const LEGACY_GUEST_KEYBOX_BUILDINGS: readonly string[] = ["stay_ari", "okubo_a", "okubo_b", "okubo_c", "takadanobaba"];

function normalizeArakichoRoomKey(raw: string): string {
  const compact = raw.trim().replace(/\s+/g, "");
  if (!compact) return compact;
  const withoutPrefix = compact
    .replace(/^(?:荒木町\s*[abAB]?|아라키초\s*[abAB]?|arakicho\s*[abAB]?)/iu, "")
    .replace(/^(?:room|unit|호|号室)/iu, "");
  const cleaned = (withoutPrefix || compact).replace(/-/g, "_").replace(/[()]/g, "");
  return cleaned.replace(/^[A-Za-z]+/, (match) => match.toUpperCase());
}

function stripBuildingCodePrefix(label: string): string {
  const matched = label.match(/^[A-Za-z]+(\d+)$/);
  return matched ? matched[1] : label;
}

export function legacyRoomForm(propertyKey: string, rawLabel: string) {
  const raw = rawLabel.trim();
  let display = raw;
  let unitName = false;

  if (propertyKey.startsWith("okubo_")) {
    display = legacyCanonicalNameOf(propertyKey) ?? raw;
    unitName = true;
  } else if (propertyKey === "arakicho_a" || propertyKey === "arakicho_b") {
    display = stripBuildingCodePrefix(normalizeArakichoRoomKey(raw).replace(/(?:_\d+)+$/, ""));
  } else if (propertyKey === "kabukicho") {
    display = raw.match(/\d+/)?.[0] ?? raw;
  } else if (propertyKey === "takadanobaba" && /^401[_-]2$/i.test(raw)) {
    display = "4";
  } else {
    display = stripBuildingCodePrefix(raw);
  }

  let matchKey = display.normalize("NFKC").replace(/\s+/g, "").toUpperCase();
  if (propertyKey === "takadanobaba") matchKey = matchKey.replace(/(?<=\d)F$/, "");
  return { display, matchKey, unitName };
}

/** 손님 화면 사전의 `buildings` 묶음(언어 → 건물 키 → 이름). */
export const LEGACY_BUILDING_NAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  ko: { arakicho_a: "아라키초A", arakicho_b: "아라키초B", kabukicho: "가부키초", takadanobaba: "다카다노바바", okubo_a: "오쿠보A", okubo_b: "오쿠보B", okubo_c: "오쿠보C", stay_ari: "STAY ARI Apartment Hotel", sano: "사노" },
  ja: { arakicho_a: "荒木町A", arakicho_b: "荒木町B", kabukicho: "歌舞伎町", takadanobaba: "高田馬場", okubo_a: "大久保A", okubo_b: "大久保B", okubo_c: "大久保C", stay_ari: "STAY ARI Apartment Hotel", sano: "佐野" },
  en: { arakicho_a: "Arakicho A", arakicho_b: "Arakicho B", kabukicho: "Kabukicho", takadanobaba: "Takadanobaba", okubo_a: "Okubo A", okubo_b: "Okubo B", okubo_c: "Okubo C", stay_ari: "STAY ARI Apartment Hotel", sano: "Sano" },
  "zh-Hans": { arakicho_a: "荒木町A", arakicho_b: "荒木町B", kabukicho: "歌舞伎町", takadanobaba: "高田马场", okubo_a: "大久保A", okubo_b: "大久保B", okubo_c: "大久保C", stay_ari: "STAY ARI Apartment Hotel", sano: "佐野" },
};
