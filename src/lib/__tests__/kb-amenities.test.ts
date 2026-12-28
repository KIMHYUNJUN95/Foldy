import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

import { beds24CodeKind, codedAirbnbMatches, isCodedAirbnbName, readBeds24Features } from "@/lib/ai/equipment-amenity-codes";
import { DEFAULT_EQUIPMENT_KINDS, equipmentAutoPromptText, equipmentBlocksAuto, equipmentPromptText, type EquipmentFact } from "@/lib/ai/equipment-model";
import { eqGroupKinds, eqGroups } from "@/components/admin/knowledge-base/kb-equipment-view";
import type { EquipmentKind } from "@/lib/ai/equipment-types";

const keys = new Set<string>(DEFAULT_EQUIPMENT_KINDS.map((kind) => kind.key));

describe("에어비앤비 이름 표", () => {
  it("작은 냉장고 · 유료 주차가 「없음」이어도 냉장고 · 주차장이 없다고 하지 않는다", () => {
    const off = ["MINI_FRIDGE", "PAID_PARKING_ON_PREMISES", "REFRIGERATOR"].map((name) => ({ name, present: false }));
    expect(codedAirbnbMatches(off, keys)).toEqual([{ name: "REFRIGERATOR", kind: "refrigerator" }]);
    expect(codedAirbnbMatches(off.map((row) => ({ ...row, present: true })), keys).map((row) => row.kind)).toEqual(["refrigerator", "parking", "refrigerator"]);
  });
  it("휴대용 와이파이만 있는 리스팅을 「와이파이 없음」으로 적지 않는다", () => {
    expect(codedAirbnbMatches([{ name: "WIRELESS_INTERNET", present: false }, { name: "POCKET_WIFI", present: true }], keys)).toEqual([{ name: "POCKET_WIFI", kind: "wifi" }]);
  });
  it("비슷하지만 다른 이름은 어느 항목도 아니고 AI 에도 묻지 않는다", () => {
    for (const name of ["LAUNDROMAT_NEARBY", "BABY_BATH", "COFFEE", "PAID_PARKING"]) {
      expect(codedAirbnbMatches([{ name, present: true }], keys)).toEqual([]);
      expect(isCodedAirbnbName(name, keys)).toBe(true);
    }
    expect(isCodedAirbnbName("SAUNA", keys)).toBe(false);
    expect(isCodedAirbnbName("constructor", keys)).toBe(false);
  });
  it("회사가 같은 이름을 직접 추가해 기본 항목이 빠졌으면 AI 가 맞춘다", () => {
    expect(isCodedAirbnbName("BIDET", new Set(["washer"]))).toBe(false);
  });
});

describe("Beds24 설정 읽기", () => {
  it("번호와 코드만 꺼낸다 — 묶음 안의 코드도, 다른 칸은 버린다", () => {
    const rows = readBeds24Features({ data: [{ id: 901, address: "x", featureCodes: [["ELEVATOR"], "WIFI"], roomTypes: [{ id: 11, featureCodes: [["BATHROOM", "BATH_COMBO_TUB_SHOWER"], ["TV"], [1]] }, { id: "a/b", featureCodes: [["TV"]] }] }, null] });
    expect(rows).toEqual([
      { externalPropertyId: "901", externalRoomId: null, codes: ["ELEVATOR", "WIFI"] },
      { externalPropertyId: "901", externalRoomId: "11", codes: ["BATHROOM", "BATH_COMBO_TUB_SHOWER", "TV"] },
    ]);
    expect(readBeds24Features({ data: "x" })).toEqual([]);
  });
  it("아는 코드 · 항목 키와 같은 코드만 — 나머지는 추측하지 않는다", () => {
    expect(["BATH_COMBO_TUB_SHOWER", "WIFI", "CO_DETECTOR", "BATHROOM", "BATH_TOILET", "SPICES", "toString"].map((code) => beds24CodeKind(code, keys))).toEqual(["bathtub", "wifi", "co_detector", null, null, null, null]);
  });
});

describe("표 위의 묶음", () => {
  const kind = (key: string, group: EquipmentKind["group"]): EquipmentKind => ({ key, name: key, custom: group === "custom", group, level: group === "building" ? "building" : "room" });
  it("객실 항목이 있는 묶음만 순서대로, 건물 항목은 어느 묶음에서나 보인다", () => {
    const kinds = [kind("elevator", "building"), kind("tv", "room"), kind("kettle", "kitchen")];
    expect(eqGroups(kinds)).toEqual(["kitchen", "room"]);
    expect(eqGroupKinds(kinds, "room").map((entry) => entry.key)).toEqual(["elevator", "tv"]);
    expect(eqGroupKinds(kinds, null).map((entry) => entry.key)).toEqual(["elevator"]);
  });
});

describe("손님 답장 문구", () => {
  const fact = (patch: Partial<EquipmentFact>): EquipmentFact => ({ kindKey: "bidet", name: "Bidet", names: ["Bidet"], value: "present", origin: "ai", core: false, ...patch });
  it("채널에서 온 새 항목은 승인된 답변을 덮지 않는 줄로, 미확인은 아예 넣지 않는다", () => {
    const text = equipmentPromptText([fact({})], true)!;
    expect(text).toContain("booking channels");
    expect(text).toContain("Bidet");
    expect(equipmentPromptText([fact({ value: null, origin: null })], true)).toBeNull();
  });
});

describe("자동 응답용 편의시설 줄(51d §5-12)", () => {
  const of = (over: Partial<EquipmentFact>): EquipmentFact => ({ kindKey: "wifi", name: "Wi-Fi", names: ["Wi-Fi"], value: "present", origin: "ai", core: false, ...over });
  it("사람이 정한 값만 사실로 준다 — AI 가 읽은 값은 이름만, 핵심 항목은 늘 직원에게", () => {
    const text = equipmentAutoPromptText([of({}), of({ kindKey: "elevator", name: "Elevator", core: true }), of({ kindKey: "safe", name: "Safe", value: null, origin: null, core: true }), of({ kindKey: "tv", name: "TV", value: "absent", origin: "human" })], true)!;
    expect(text).toContain("Confirmed by staff: [tv] TV: not available");
    expect(text).toContain("Not confirmed: [elevator] Elevator, [safe] Safe.");
    expect(text).toContain("No information here: [wifi] Wi-Fi.");
    expect(text).not.toMatch(/\[(wifi|elevator|safe)\][^,.;]*: (?:not )?available/);
    // 직원용 문구(확인할 점 · 확인해 드리겠다)는 자동용에 없다.
    expect(text).not.toContain("checks");
    expect(text).not.toContain("will check");
  });
  it("값이 없는 회사 · 값 없는 새 항목은 넣지 않는다", () => {
    expect(equipmentAutoPromptText([of({})], false)).toBeNull();
    expect(equipmentAutoPromptText([of({ value: null, origin: null })], true)).toBeNull();
  });
});

describe("자동 보내기 — 새 항목의 자료 값", () => {
  const wifi: EquipmentFact = { kindKey: "wifi", name: "Wi-Fi", names: ["Wi-Fi", "와이파이"], value: "present", origin: "ai", core: false };
  const block = (facts: EquipmentFact[], keys: string[] | null) => equipmentBlocksAuto({ guestText: "와이파이 비밀번호 알려주세요", facts, hasAnyData: true, keys });
  it("이름만 나온 질문은 막지 않고, 그 값에 기댄 답은 막는다 — 핵심 항목은 예전 그대로", () => {
    expect(block([wifi], [])).toBe(false);
    expect(block([wifi], null)).toBe(false);
    expect(block([wifi], ["wifi"])).toBe(true);
    expect(block([{ ...wifi, core: true }], null)).toBe(true);
    expect(block([{ ...wifi, origin: "human" }], ["wifi"])).toBe(false);
  });
});

const FILE = "202702010101_equipment_beds24_amenities.sql";
const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");

describe("202702010101 파일", () => {
  const sql = read(FILE).replace(/--.*$/gm, "");
  it("표를 만들거나 데이터를 지우지 않고, 함수는 service_role 만 부른다", () => {
    expect(sql).not.toMatch(/create table|drop table|drop column|truncate|update public/i);
    expect(sql).toContain("set local lock_timeout");
    expect(sql).toMatch(/revoke all on function public\.ai_equipment_store_findings\([^)]*\) from public, anon, authenticated;/);
    expect(sql).toMatch(/set search_path = ''/);
  });
});

/** 실제 Postgres — `FOLDY_PGLITE_DIR=/path npx vitest run src/lib/__tests__/kb-amenities.test.ts` */
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
describe.skipIf(!PGLITE_DIR)("202702010101 — PGlite", () => {
  const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
  const OTHER = "bbbbbbbb-0000-4000-8000-000000000002";
  const BLD = "b1000000-0000-4000-8000-000000000001";
  let db: { query: <T>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>; exec: (sql: string) => Promise<unknown> };
  const store = (kind: string, listing: string | null, findings: unknown[]) =>
    db.query<{ n: number }>("select public.ai_equipment_store_findings($1, $2, null, $3, $4::jsonb, 'key', 1, 0, null) as n", [ORG, kind, listing, JSON.stringify(findings)]);
  const row = (value = "present") => ({ kind_key: "elevator", building_id: BLD, room_id: null, value, quote: "ELEVATOR", title: "Beds24" });

  beforeAll(async () => {
    const { PGlite } = await import(/* @vite-ignore */ pathToFileURL(join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist/index.js")).href);
    db = new PGlite();
    await db.exec(`
      create schema auth; create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql as 'select null::uuid';
      create function public.has_capability(uuid, uuid, text) returns boolean language sql as 'select true';
      create function public.platform_access_organization_ids() returns uuid[] language sql as 'select null::uuid[]';
      create function public.selected_organization_ids() returns uuid[] language sql as 'select null::uuid[]';
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.organizations (id uuid primary key);
      create table public.buildings (id uuid primary key, organization_id uuid, unique (id, organization_id));
      create table public.rooms (id uuid primary key, organization_id uuid, unique (id, organization_id));
      create table public.knowledge_sources (id uuid primary key, organization_id uuid, content_hash text, unique (id, organization_id));
      insert into public.organizations values ('${ORG}'), ('${OTHER}');
      insert into public.buildings values ('${BLD}', '${ORG}');
    `);
    // 표 · 권한과 저장 함수만 — 지식 찾기 함수는 이 시험과 상관없는 표가 필요하다.
    const base = read("202701300101_ai_kb_equipment.sql");
    await db.exec(base.slice(0, base.indexOf("-- ── 3) 지식 찾기")) + base.slice(base.indexOf("create or replace function public.ai_equipment_store_findings(")));
    await db.exec(read(FILE));
    await db.exec(read(FILE));
  }, 60_000);

  it("Beds24 자료는 통째로 바뀌고 실행 기록은 회사에 하나 — 리스팅 자료는 건드리지 않는다", async () => {
    await store("listing", "12345678", [row("absent")]);
    await store("beds24", null, [row()]);
    await store("beds24", null, [row()]);
    expect((await db.query("select source_kind, value from public.equipment_findings order by 1")).rows).toEqual([{ source_kind: "beds24", value: "present" }, { source_kind: "listing", value: "absent" }]);
    expect((await db.query("select source_kind from public.equipment_fill_runs order by 1")).rows).toEqual([{ source_kind: "beds24" }, { source_kind: "listing" }]);
    await store("beds24", null, []);
    expect((await db.query("select source_kind from public.equipment_findings")).rows).toEqual([{ source_kind: "listing" }]);
  });
  it("기본 항목 숨김은 이름 없는 줄만 받는다", async () => {
    const add = (key: string, name: string) => db.query("insert into public.equipment_kinds_custom (organization_id, key, level, name) values ($1, $2, 'room', $3::jsonb)", [ORG, key, name]);
    await add("bidet", "{}");
    await expect(add("towels", '{"en":"x"}')).rejects.toThrow(/key_check/);
    await expect(add("custom_x", "{}")).rejects.toThrow(/check/);
    await add("custom_abc123", '{"en":"Dishwasher"}');
  });
  it("로그인한 사용자는 함수를 부를 수 없다", async () => {
    const { rows } = await db.query<{ a: boolean; s: boolean }>("select has_function_privilege('authenticated', p.oid, 'execute') as a, has_function_privilege('service_role', p.oid, 'execute') as s from pg_proc p where proname = 'ai_equipment_store_findings'");
    expect(rows).toEqual([{ a: false, s: true }]);
  });
});
