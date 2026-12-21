/**
 * 0-D — 고객 1번 회사의 `buildings` 시드 줄(**얼린 값**) · 시드 SQL 만들기(순수 함수, DB 없음).
 *
 * ① 때는 코드 상수(CALENDAR_BUILDING_ORDER · CANONICAL_TO_BUILDING_KEY · 사전 buildingLabels · PROPERTY_MAP_META ·
 * PROPERTY_LOCATIONS · PROPERTY_MAP_LABEL_NUDGE · GUEST_KEYBOX_BUILDINGS)에서 읽었다. ②(2026-12-07)에서 그 상수를 `src/` 에서
 * 지우면서 **그때 값을 그대로 여기 얼렸다** — 회사 값은 `src/` 에 남지 않고 이 개발용 파일 · 시드 SQL 에만 있다.
 * 출입 번호 · 비밀번호는 처음부터 넣지 않았다. 동등성 테스트: src/lib/__tests__/buildings-catalog-parity.test.ts
 * (지우기 전 이름 풀기 답은 buildings-seed-legacy-expect.json 에 얼림). 문서: docs/engineering/17-appendix/17c-0D.md §6 · §9.
 */
import type { BuildingMapStyle, RoomCodeStyle } from "@/lib/buildings/catalog-model";
import { getCanonicalPropertyName } from "@/lib/room-label-normalization";

/** `buildings` 한 줄(시드용 — id · 조직 · 시각 없음). */
export type BuildingSeedRow = {
  building_key: string;
  canonical_name: string;
  name_ko: string | null;
  name_ja: string | null;
  name_en: string | null;
  sort_order: number;
  kind: "hotel" | "house";
  status: "active";
  address_ko: string | null;
  address_ja: string | null;
  address_en: string | null;
  map_url: string | null;
  lat: number | null;
  lng: number | null;
  map_style: BuildingMapStyle;
  guest_keybox_visible: boolean;
} & BuildingGeneralizationSeed;

/** 0-D ⑤ S2 에서 더한 칸(마이그레이션 202701210101). */
export type BuildingGeneralizationSeed = {
  operational_excluded: boolean;
  checkin_enabled: boolean;
  room_code_style: RoomCodeStyle;
  room_code_prefix: string | null;
  payroll_summary_code: string | null;
  name_aliases: string[];
};

type LegacyBaseSeedRow = Omit<BuildingSeedRow, keyof BuildingGeneralizationSeed>;

/**
 * 0-D ⑤ S2(2026-12-21) — 코드에 아직 박혀 있는 고객 1번 규칙을 **그대로** 얼린 값(건물 키 → 새 칸). 여기 없는 키 = 기본값(규칙 없음).
 *   * 방 코드: `src/lib/automation/data.ts` cleaningRoomCode — AA · AB · K + 숫자 전부, T + 첫 숫자, 스테이아리는 숫자만(접두어 없음).
 *     오쿠보(건물 = 방) · 그 밖은 방 이름 그대로(raw).
 *   * 급여 코드: `src/lib/attendance-user-payroll-export.ts` CLEANING_EXPORT_RULES — AA · AB · KK · T2. 오쿠보 · 스테이아리는 방 이름 그대로(null).
 *     방 코드 접두어(K · T)와 급여 코드(KK · T2)는 지금 코드에서도 다르다 — 그대로 옮긴다(하나로 맞추는 건 결정 ◆3 의 대조 뒤).
 *   * 현장 운영 제외: `room-label-normalization.ts` isExcludedOperationalProperty · 체크인 앱 EXCLUDED_PROPERTY_KEYS — 한 곳.
 *   * 셀프 체크인: 체크인 앱 `building-key.ts` 의 키 목록에서 운영 제외 건물을 뺀 8곳(그 건물은 지금도 숙박 · 코드를 만들지 않는다).
 *   * 별칭(name_aliases)은 비워 둔다 — 이름 맞추기 규칙을 옮기는 S5 에서 채운다.
 */
const DEFAULT_GENERALIZATION: BuildingGeneralizationSeed = {
  operational_excluded: false,
  checkin_enabled: false,
  room_code_style: "raw",
  room_code_prefix: null,
  payroll_summary_code: null,
  name_aliases: [],
};

const LEGACY_GENERALIZATION_BY_KEY: Readonly<Record<string, Partial<BuildingGeneralizationSeed>>> = {
  arakicho_a: { checkin_enabled: true, room_code_style: "digits", room_code_prefix: "AA", payroll_summary_code: "AA" },
  arakicho_b: { checkin_enabled: true, room_code_style: "digits", room_code_prefix: "AB", payroll_summary_code: "AB" },
  kabukicho: { checkin_enabled: true, room_code_style: "digits", room_code_prefix: "K", payroll_summary_code: "KK" },
  takadanobaba: { checkin_enabled: true, room_code_style: "first_digit", room_code_prefix: "T", payroll_summary_code: "T2" },
  stay_ari: { checkin_enabled: true, room_code_style: "digits" },
  okubo_a: { checkin_enabled: true },
  okubo_b: { checkin_enabled: true },
  okubo_c: { checkin_enabled: true },
  sano: { operational_excluded: true },
};

/**
 * 자동 알림(청소 명단 · 일일 리포트)의 건물 순서 — `automation/data.ts` LEGACY_BUILDING_ORDER_HINT 를 건물 키로 옮긴 것.
 * **캘린더 순서(지금 sort_order)와 다르다**(스테이아리 자리). sort_order 를 이 순서로 바꾸면 캘린더 · 목록 순서도 같이 바뀌므로
 * 시드는 기본으로 건드리지 않는다 — `--with-automation-order` 를 줄 때만 넣는다(결정 ◆5 확인 뒤).
 */
export const LEGACY_AUTOMATION_ORDER_KEYS: readonly string[] = [
  "arakicho_a",
  "arakicho_b",
  "kabukicho",
  "takadanobaba",
  "okubo_a",
  "okubo_b",
  "okubo_c",
  "stay_ari",
  "sano",
];

/** ② 에서 얼린 값(2026-12-07, 지우기 직전 상수에서 생성). 새 건물은 여기 말고 설정 화면(④)에서 넣는다. */
const LEGACY_BUILDING_SEED_ROWS: readonly LegacyBaseSeedRow[] = [
  {
    "building_key": "arakicho_a",
    "canonical_name": "아라키초A",
    "name_ko": "아라키초A",
    "name_ja": "荒木町A",
    "name_en": "Arakicho A",
    "sort_order": 10,
    "kind": "hotel",
    "status": "active",
    "address_ko": "〒160-0007 Tokyo, Shinjuku City, Arakicho, 18−7 四谷長岡ビル",
    "address_ja": "〒160-0007 Tokyo, Shinjuku City, Arakicho, 18−7 四谷長岡ビル",
    "address_en": "〒160-0007 Tokyo, Shinjuku City, Arakicho, 18−7 四谷長岡ビル",
    "map_url": "https://www.google.com/maps/place/JJ+HOUSE+Arakicho/@35.6941824,139.7194752,14z/data=!3m1!5s0x60188cf2267f3533:0xa732e333ba61cefb!4m9!3m8!1s0x60188dfd04c8fbf5:0x245eac1d16d4743a!5m2!4m1!1i2!8m2!3d35.691589!4d139.7235419!16s%2Fg%2F11j6k7s5f9?entry=tts",
    "lat": 35.691589,
    "lng": 139.7235419,
    "map_style": {
      "floors": 8,
      "area": "아라키초"
    },
    "guest_keybox_visible": false
  },
  {
    "building_key": "arakicho_b",
    "canonical_name": "아라키초B",
    "name_ko": "아라키초B",
    "name_ja": "荒木町B",
    "name_en": "Arakicho B",
    "sort_order": 20,
    "kind": "hotel",
    "status": "active",
    "address_ko": "〒160-0007 Tokyo, Shinjuku City, Arakicho, 15−8 杉森ビル",
    "address_ja": "〒160-0007 Tokyo, Shinjuku City, Arakicho, 15−8 杉森ビル",
    "address_en": "〒160-0007 Tokyo, Shinjuku City, Arakicho, 15−8 杉森ビル",
    "map_url": "https://www.google.com/maps/place/%E3%80%92160-0007+Tokyo,+Shinjuku+City,+Arakich%C5%8D,+15%E2%88%928+%E6%9D%89%E6%A3%AE%E3%83%93%E3%83%AB/@35.6908858,139.7242438,19z/data=!4m6!3m5!1s0x60188cf233594aff:0x179d356351dc97be!8m2!3d35.6913069!4d139.7242565!16s%2Fg%2F12hm7hkzm?entry=tts&g_ep=EgoyMDI1MDMyNS4xIPu8ASoASAFQAw%3D%3D&skid=5e9601a3-6ea4-4d2a-a0e2-223b2972e774",
    "lat": 35.6913069,
    "lng": 139.7242565,
    "map_style": {
      "floors": 4,
      "area": "아라키초"
    },
    "guest_keybox_visible": false
  },
  {
    "building_key": "kabukicho",
    "canonical_name": "가부키초",
    "name_ko": "가부키초",
    "name_ja": "歌舞伎町",
    "name_en": "Kabukicho",
    "sort_order": 30,
    "kind": "hotel",
    "status": "active",
    "address_ko": "〒160-0021 Tokyo, Shinjuku City, Kabukicho, 2 Chome−41−12 泉ビル",
    "address_ja": "〒160-0021 Tokyo, Shinjuku City, Kabukicho, 2 Chome−41−12 泉ビル",
    "address_en": "〒160-0021 Tokyo, Shinjuku City, Kabukicho, 2 Chome−41−12 泉ビル",
    "map_url": "https://www.google.com/maps/place/JJ+HOUSE+KABUKICHO/@35.6941824,139.7194752,14z/data=!4m9!3m8!1s0x60188dcf23952c4b:0x1b670277b2224462!5m2!4m1!1i2!8m2!3d35.6979227!4d139.7025887!16s%2Fg%2F11svxlt6_p?entry=tts",
    "lat": 35.6979227,
    "lng": 139.7025887,
    "map_style": {
      "floors": 8
    },
    "guest_keybox_visible": false
  },
  {
    "building_key": "stay_ari",
    "canonical_name": "STAY ARI Apartment Hotel",
    "name_ko": "STAY ARI Apartment Hotel",
    "name_ja": "STAY ARI Apartment Hotel",
    "name_en": "STAY ARI Apartment Hotel",
    "sort_order": 40,
    "kind": "hotel",
    "status": "active",
    "address_ko": "1 Chome-9-26 Okubo, Shinjuku City, Tokyo 169-0072",
    "address_ja": "1 Chome-9-26 Okubo, Shinjuku City, Tokyo 169-0072",
    "address_en": "1 Chome-9-26 Okubo, Shinjuku City, Tokyo 169-0072",
    "map_url": "https://www.google.com/maps/search/?api=1&query=1%20Chome-9-26%20Okubo%2C%20Shinjuku%20City%2C%20Tokyo%20169-0072",
    "lat": 35.700054,
    "lng": 139.70488,
    "map_style": {
      "labelNudge": [
        -10,
        -56
      ],
      "floors": 3,
      "size": [
        2.3,
        1
      ],
      "mapLabel": "STAY ARI",
      "area": "오쿠보"
    },
    "guest_keybox_visible": true
  },
  {
    "building_key": "takadanobaba",
    "canonical_name": "다카다노바바",
    "name_ko": "다카다노바바",
    "name_ja": "高田馬場",
    "name_en": "Takadanobaba",
    "sort_order": 50,
    "kind": "hotel",
    "status": "active",
    "address_ko": "4 Chome-38-16 Takadanobaba, Shinjuku City, Tokyo 169-0075",
    "address_ja": "4 Chome-38-16 Takadanobaba, Shinjuku City, Tokyo 169-0075",
    "address_en": "4 Chome-38-16 Takadanobaba, Shinjuku City, Tokyo 169-0075",
    "map_url": "https://www.google.com/maps/place/Light+House/@35.7086048,139.7016972,16.5z/data=!4m6!3m5!1s0x60188dc4ad0a46ab:0x8df54927b465b695!8m2!3d35.7113447!4d139.6966335!16s%2Fg%2F11l4kslr29?entry=tts&g_ep=EgoyMDI0MDYwOS4wKgBIAVAD",
    "lat": 35.7113447,
    "lng": 139.6966335,
    "map_style": {
      "floors": 9
    },
    "guest_keybox_visible": true
  },
  {
    "building_key": "okubo_a",
    "canonical_name": "오쿠보A",
    "name_ko": "오쿠보A",
    "name_ja": "大久保A",
    "name_en": "Okubo A",
    "sort_order": 60,
    "kind": "house",
    "status": "active",
    "address_ko": "오쿠보B와 동일한 위치 (3개 건물 중 가장 왼쪽 집)",
    "address_ja": "オクボBと同じ場所（3棟のうち一番左の家）",
    "address_en": "Same location as Okubo B (leftmost house among the three buildings).",
    "map_url": "https://www.google.com/maps/place/Hotel+STAY+ARI+Highashi+Shinjuku/@35.6993611,139.7035311,16.64z/data=!4m9!3m8!1s0x60188d4a4ba67c23:0xe32142309aa2de59!5m2!4m1!1i2!8m2!3d35.7002401!4d139.706157!16s%2Fg%2F11vkft6rpq?entry=tts&g_ep=EgoyMDI2MDMyNC4wIPu8ASoASAFQAw%3D%3D&skid=e50d31ca-42e2-4891-b634-6737921a0629",
    "lat": 35.7002401,
    "lng": 139.70603,
    "map_style": {
      "floors": 2,
      "size": [
        0.72,
        0.72
      ],
      "area": "오쿠보",
      "adjoin": "오쿠보AB"
    },
    "guest_keybox_visible": true
  },
  {
    "building_key": "okubo_b",
    "canonical_name": "오쿠보B",
    "name_ko": "오쿠보B",
    "name_ja": "大久保B",
    "name_en": "Okubo B",
    "sort_order": 70,
    "kind": "house",
    "status": "active",
    "address_ko": "1 Chome-5-19 Okubo, Shinjuku City, Tokyo 169-0072",
    "address_ja": "1 Chome-5-19 Okubo, Shinjuku City, Tokyo 169-0072",
    "address_en": "1 Chome-5-19 Okubo, Shinjuku City, Tokyo 169-0072",
    "map_url": "https://www.google.com/maps/place/Hotel+STAY+ARI+Highashi+Shinjuku/@35.6993611,139.7035311,16.64z/data=!4m9!3m8!1s0x60188d4a4ba67c23:0xe32142309aa2de59!5m2!4m1!1i2!8m2!3d35.7002401!4d139.706157!16s%2Fg%2F11vkft6rpq?entry=tts&g_ep=EgoyMDI2MDMyNC4wIPu8ASoASAFQAw%3D%3D&skid=e50d31ca-42e2-4891-b634-6737921a0629",
    "lat": 35.7002401,
    "lng": 139.706157,
    "map_style": {
      "floors": 2,
      "size": [
        0.72,
        0.72
      ],
      "area": "오쿠보",
      "adjoin": "오쿠보AB"
    },
    "guest_keybox_visible": true
  },
  {
    "building_key": "okubo_c",
    "canonical_name": "오쿠보C",
    "name_ko": "오쿠보C",
    "name_ja": "大久保C",
    "name_en": "Okubo C",
    "sort_order": 80,
    "kind": "house",
    "status": "active",
    "address_ko": "1 Chome-13-1 Okubo, Shinjuku City, Tokyo 169-0072",
    "address_ja": "1 Chome-13-1 Okubo, Shinjuku City, Tokyo 169-0072",
    "address_en": "1 Chome-13-1 Okubo, Shinjuku City, Tokyo 169-0072",
    "map_url": "https://www.google.com/maps/place/%E9%9F%93%E5%9B%BD%E3%82%A2%E3%82%AF%E3%82%BB%E3%82%B5%E3%83%AA%E3%83%BC1%2F2/@35.699421,139.7022241,18z/data=!4m6!3m5!1s0x60188dd0e32d190f:0xed6ee9edd00c64cd!8m2!3d35.699386!4d139.7038418!16s%2Fg%2F11vbqj0_0w?entry=ttu&g_ep=EgoyMDI2MDUyMC4wIKXMDSoASAFQAw%3D%3D",
    "lat": 35.699386,
    "lng": 139.7038418,
    "map_style": {
      "floors": 2,
      "size": [
        0.72,
        0.72
      ],
      "area": "오쿠보"
    },
    "guest_keybox_visible": true
  },
  {
    "building_key": "sano",
    "canonical_name": "사노",
    "name_ko": "사노",
    "name_ja": "佐野",
    "name_en": "Sano",
    "sort_order": 90,
    "kind": "hotel",
    "status": "active",
    "address_ko": null,
    "address_ja": null,
    "address_en": null,
    "map_url": null,
    "lat": null,
    "lng": null,
    "map_style": {},
    "guest_keybox_visible": false
  }
];

export function buildLegacyBuildingSeedRows(): BuildingSeedRow[] {
  return LEGACY_BUILDING_SEED_ROWS.map((row) => ({
    ...row,
    map_style: JSON.parse(JSON.stringify(row.map_style)) as BuildingMapStyle,
    ...DEFAULT_GENERALIZATION,
    ...LEGACY_GENERALIZATION_BY_KEY[row.building_key],
    name_aliases: [...(LEGACY_GENERALIZATION_BY_KEY[row.building_key]?.name_aliases ?? [])],
  }));
}

/**
 * 시드 SQL 의 정규식이 TS 매처와 같은 답을 내는지 확인할 이름들(적용할 때 DB 에서 먼저 검사 — 다르면 아무것도 안 쓴다).
 * 기대값은 생성할 때 `getCanonicalPropertyName` 으로 계산한다.
 */
export const LEGACY_MATCH_CORPUS: readonly string[] = [
  "아라키초A", "아라키초 A", "Arakicho A", "ARAKICHO_A 201", "荒木町A", "荒木町 A 301",
  "아라키초B", "Arakicho-B", "荒木町B",
  "가부키초", "Kabukicho Hotel", "歌舞伎町",
  "다카다노바바", "타카다노바바", "Takadanobaba", "高田馬場",
  "오쿠보A", "Okubo A", "Okubo_A", "大久保A棟", "okubo a",
  "오쿠보B", "Okubo B", "大久保B棟",
  "오쿠보C", "Okubo C", "OkuboCC", "Okubo_C (kr)", "大久保C",
  "Okubo Apartment", "Okubo Annex",
  "사노", "Sano", "佐野",
  "STAY ARI Apartment Hotel", "  STAY ARI Apartment Hotel  ",
  "Unknown Inn",
];

export type SeedTarget = { slug: string } | { name: string };

function sqlText(value: string | null): string {
  if (value === null) return "null";
  return `'${value.replace(/'/g, "''")}'`;
}

function sqlNumber(value: number | null): string {
  if (value === null) return "null";
  if (!Number.isFinite(value)) throw new Error(`숫자가 아니다: ${value}`);
  return String(value);
}

const sqlBool = (value: boolean) => (value ? "true" : "false");

function sqlTextArray(values: readonly string[]): string {
  return values.length === 0 ? "'{}'::text[]" : `array[${values.map((v) => sqlText(v)).join(", ")}]::text[]`;
}

/**
 * `getCanonicalPropertyName` 을 SQL 식으로(같은 순서 · 같은 규칙). `col` = text 식.
 * normalizeKey = 공백 · `_()-` 빼고 소문자. 오쿠보는 원래 글자에 대소문자 무시 정규식(뒤 글자만 본다).
 */
export function sqlCanonicalBuildingExpr(col: string): string {
  const nk = `lower(regexp_replace(${col}, '[[:space:]_()-]', '', 'g'))`;
  const any = (needles: string[]) => needles.map((n) => `strpos(${nk}, ${sqlText(n)}) > 0`).join(" or ");
  const okubo = (tail: string) => `${col} ~* ${sqlText(`(okubo|오쿠보|大久保)[[:space:]_()-]*${tail}`)}`;
  return [
    "case",
    `  when ${any(["아라키초a", "arakichoa", "荒木町a"])} then '아라키초A'`,
    `  when ${any(["아라키초b", "arakichob", "荒木町b"])} then '아라키초B'`,
    `  when ${any(["가부키초", "kabukicho", "歌舞伎町"])} then '가부키초'`,
    `  when ${any(["다카다노바바", "타카다노바바", "takadanobaba", "高田馬場"])} then '다카다노바바'`,
    `  when ${okubo("a(?![a-z])")} then '오쿠보A'`,
    `  when ${okubo("b(?![a-z])")} then '오쿠보B'`,
    `  when ${okubo("c(?:c|kr|(?![a-z]))")} then '오쿠보C'`,
    `  when ${any(["사노", "sano", "佐野"])} then '사노'`,
    `  else btrim(${col})`,
    "end",
  ].join("\n");
}

export function renderBuildingsSeedSql(target: SeedTarget, rows: readonly BuildingSeedRow[], corpus: readonly string[]): string {
  const orgFilter = "slug" in target ? `slug = ${sqlText(target.slug)}` : `name = ${sqlText(target.name)}`;
  const orgLabel = "slug" in target ? `slug ${target.slug}` : `name ${target.name}`;
  const values = rows
    .map((r) =>
      [
        "v_org",
        sqlText(r.building_key),
        sqlText(r.canonical_name),
        sqlText(r.name_ko),
        sqlText(r.name_ja),
        sqlText(r.name_en),
        sqlNumber(r.sort_order),
        sqlText(r.kind),
        sqlText(r.status),
        sqlText(r.address_ko),
        sqlText(r.address_ja),
        sqlText(r.address_en),
        sqlText(r.map_url),
        sqlNumber(r.lat),
        sqlNumber(r.lng),
        `${sqlText(JSON.stringify(r.map_style))}::jsonb`,
        r.guest_keybox_visible ? "true" : "false",
        sqlBool(r.operational_excluded),
        sqlBool(r.checkin_enabled),
        sqlText(r.room_code_style),
        sqlText(r.room_code_prefix),
        sqlText(r.payroll_summary_code),
        sqlTextArray(r.name_aliases),
      ].join(", "),
    )
    .map((line) => `    (${line})`)
    .join(",\n");
  const corpusValues = corpus
    .map((raw) => `      (${sqlText(raw)}, ${sqlText(getCanonicalPropertyName(raw))})`)
    .join(",\n");

  return `-- 0-D ① 건물 시드 — 자동 생성(scripts/dev/generate-buildings-seed.ts). 손으로 고치지 말고 다시 만든다.
-- 대상 조직: ${orgLabel} (id 를 박지 않고 이 조건으로 찾는다 — 정확히 한 곳이 아니면 멈춘다).
-- 하는 일:
--   1) 매처 동등성 검사 — 아래 정규식 SQL 이 앱 매처(getCanonicalPropertyName)와 같은 답인지 이름 ${corpus.length}개로 확인. 다르면 아무것도 안 쓴다.
--   2) buildings ${rows.length}줄 넣기 — 이미 있는 키 · 기준 이름은 건너뛴다(on conflict do nothing: 설정에서 고친 값을 덮지 않는다).
--   3) properties.building_id 채우기 — **비어 있는 줄만**, 숙소 이름을 같은 매처로 기준 이름으로 바꿔 같은 건물에. 못 맞춘 숙소는 null(가상 건물, ④).
-- 출입 번호 · 비밀번호는 없다. 여러 번 돌려도 결과가 같다.
-- 운영 적용은 사용자 허락 뒤(SQL Editor). 마이그레이션 202612080001 · 202701210101 이 먼저.

begin;

do $$
declare
  v_org uuid;
  v_orgs int;
  v_bad text;
  v_inserted int;
  v_linked int;
  v_unlinked int;
  v_conflicts int;
begin
  select count(*) into v_orgs from public.organizations where ${orgFilter};
  if v_orgs <> 1 then
    raise exception 'buildings seed: organization (${orgLabel.replace(/'/g, "''")}) matched % rows — stop', v_orgs;
  end if;
  select id into v_org from public.organizations where ${orgFilter};

  -- 1) 매처 동등성
  select string_agg(format('%s → %s (expected %s)', t.raw, t.got, t.expected), '; ') into v_bad
    from (
      select c.raw, c.expected, (${sqlCanonicalBuildingExpr("c.raw").replace(/\n/g, "\n        ")}) as got
        from (values
${corpusValues}
        ) as c(raw, expected)
    ) t
   where t.got is distinct from t.expected;
  if v_bad is not null then
    raise exception 'buildings seed: SQL matcher differs from app matcher: %', v_bad;
  end if;

  -- 2) 건물
  insert into public.buildings (
    organization_id, building_key, canonical_name, name_ko, name_ja, name_en, sort_order, kind, status,
    address_ko, address_ja, address_en, map_url, lat, lng, map_style, guest_keybox_visible,
    operational_excluded, checkin_enabled, room_code_style, room_code_prefix, payroll_summary_code, name_aliases
  ) values
${values}
  on conflict do nothing;
  get diagnostics v_inserted = row_count;

  -- 3) 숙소 → 건물 (비어 있는 줄만)
  update public.properties p
     set building_id = b.id
    from public.buildings b
   where p.organization_id = v_org
     and b.organization_id = v_org
     and p.building_id is null
     and b.canonical_name = (${sqlCanonicalBuildingExpr("p.name").replace(/\n/g, "\n                             ")});
  get diagnostics v_linked = row_count;

  select count(*) into v_unlinked from public.properties where organization_id = v_org and building_id is null;
  -- 이미 다른 건물에 이어진 숙소(설정에서 바꿨거나 예전 시드) — 덮지 않고 수만 알린다.
  select count(*) into v_conflicts
    from public.properties p
    join public.buildings b on b.id = p.building_id
   where p.organization_id = v_org
     and b.canonical_name <> (${sqlCanonicalBuildingExpr("p.name").replace(/\n/g, "\n                              ")});

  raise notice 'buildings seed (${orgLabel.replace(/'/g, "''")}): buildings inserted %, properties linked %, still unlinked %, linked elsewhere %',
    v_inserted, v_linked, v_unlinked, v_conflicts;
end;
$$;

commit;

-- 확인(읽기만):
--   select b.sort_order, b.building_key, b.canonical_name, b.name_ko, b.name_ja, b.name_en, b.kind, b.guest_keybox_visible,
--          (select count(*) from public.properties p where p.building_id = b.id) as properties
--     from public.buildings b join public.organizations o on o.id = b.organization_id
--    where o.${orgFilter} order by b.sort_order;
--   select p.name, p.external_property_id from public.properties p join public.organizations o on o.id = p.organization_id
--    where o.${orgFilter} and p.building_id is null order by p.name;   -- 가상 건물로 보일 숙소
`;
}

/**
 * 0-D ⑤ S2 — **이미 있는 건물 줄**의 새 칸(운영 제외 · 셀프 체크인 · 방 코드 · 급여 코드)만 채우는 SQL.
 * 조직은 slug · 이름 조건으로 찾고(정확히 한 곳이 아니면 멈춤) 줄은 `organization_id + building_key` 로만 고른다 — 다른 회사 줄은 못 건드린다.
 * 새 칸이 모두 기본값인 줄만 바꾼다(설정 화면에서 이미 고친 값을 덮지 않는다) → 여러 번 돌려도 결과가 같다.
 * `automationOrder` 를 켜면 sort_order 도 자동 알림 순서로 바꾼다 — 캘린더 · 목록 순서가 같이 바뀌니 확인한 뒤에만.
 */
export function renderBuildingsGeneralizationSeedSql(
  target: SeedTarget,
  rows: readonly BuildingSeedRow[],
  options: { automationOrder?: boolean } = {},
): string {
  const orgFilter = "slug" in target ? `slug = ${sqlText(target.slug)}` : `name = ${sqlText(target.name)}`;
  const targetValue = "slug" in target ? target.slug : target.name;
  // do $seed$ … $seed$ 본문을 깨는 글자는 막는다(조직 조건은 sqlText 로 따옴표 처리).
  if (targetValue.includes("$seed$")) throw new Error("organization slug/name must not contain $seed$");
  // 라벨은 주석 · raise 글에만 쓴다 — 줄바꿈(주석 탈출) · $ · %(raise 자리표시)를 뺀다.
  const orgLabel = ("slug" in target ? `slug ${target.slug}` : `name ${target.name}`).replace(/[\r\n$%]/g, "").replace(/'/g, "''");
  const updates = rows
    .map(
      (r) => `  update public.buildings
     set operational_excluded = ${sqlBool(r.operational_excluded)},
         checkin_enabled = ${sqlBool(r.checkin_enabled)},
         room_code_style = ${sqlText(r.room_code_style)},
         room_code_prefix = ${sqlText(r.room_code_prefix)},
         payroll_summary_code = ${sqlText(r.payroll_summary_code)}
   where organization_id = v_org and building_key = ${sqlText(r.building_key)}
     and operational_excluded = false and checkin_enabled = false
     and room_code_style = 'raw' and room_code_prefix is null and payroll_summary_code is null;
  get diagnostics v_rows = row_count;
  v_changed := v_changed + v_rows;
  if v_rows = 0 then
    raise notice 'buildings generalization seed: skipped % (no such building, or already edited)', ${sqlText(r.building_key)};
  end if;`,
    )
    .join("\n");
  const orderSql = options.automationOrder
    ? `
  -- 순서: 자동 알림 순서를 sort_order 로(캘린더 · 목록 순서도 같이 바뀐다). 여기 없는 건물은 그대로.
${LEGACY_AUTOMATION_ORDER_KEYS.filter((key) => rows.some((r) => r.building_key === key))
  .map(
    (key, index) =>
      `  update public.buildings set sort_order = ${sqlNumber((index + 1) * 10)}\n   where organization_id = v_org and building_key = ${sqlText(key)} and status = 'active';`,
  )
  .join("\n")}
`
    : "";

  const orderWarning = options.automationOrder
    ? `-- !! 경고(--with-automation-order): 이 SQL 은 활성 건물의 sort_order 를 **덮어쓴다** — 캘린더 · 목록 순서가 바뀐다.
-- !!   설정 화면에서 바꿔 둔 순서도 덮는다. 아래 목록에 없는 건물은 그대로라 순서 값이 서로 겹칠 수 있다(겹치면 이름순).
-- !!   돌리기 전에 지금 순서를 확인한다: select building_key, sort_order from public.buildings where organization_id = … order by sort_order;
`
    : "";

  return `${orderWarning}-- 0-D ⑤ S2 건물 새 칸 시드 — 자동 생성(scripts/dev/generate-buildings-seed.ts). 손으로 고치지 말고 다시 만든다.
-- 대상 조직: ${orgLabel} (id 를 박지 않고 이 조건으로 찾는다 — 정확히 한 곳이 아니면 멈춘다).
-- 하는 일: 이 조직의 건물 ${rows.length}줄을 건물 키로 골라 운영 제외 · 셀프 체크인 · 방 코드 방식/접두어 · 급여 코드를 채운다.
--   새 칸이 모두 기본값인 줄만 바꾼다(설정에서 고친 값을 덮지 않는다). 키가 없는 건물은 건너뛴다. 여러 번 돌려도 결과가 같다.
-- 출입 번호 · 비밀번호는 없다. 운영 적용은 사용자 허락 뒤(SQL Editor). 마이그레이션 202701210101 이 먼저.

begin;

do $seed$
declare
  v_org uuid;
  v_orgs int;
  v_rows int;
  v_changed int := 0;
begin
  select count(*) into v_orgs from public.organizations where ${orgFilter};
  if v_orgs <> 1 then
    raise exception 'buildings generalization seed: organization (${orgLabel}) matched % rows — stop', v_orgs;
  end if;
  select id into v_org from public.organizations where ${orgFilter};

${updates}
${orderSql}
  raise notice 'buildings generalization seed (${orgLabel}): rows changed %', v_changed;
end;
$seed$;

commit;

-- 확인(읽기만):
--   select b.building_key, b.operational_excluded, b.checkin_enabled, b.room_code_style, b.room_code_prefix, b.payroll_summary_code
--     from public.buildings b join public.organizations o on o.id = b.organization_id
--    where o.${orgFilter} order by b.building_key;
`;
}
