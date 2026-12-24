import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { equipmentLiveSources, guestInboxLiveSources, guestLiveTopic, liveChangeFromBroadcast, liveChangeMatches } from "@/lib/live-sources";

/** 편의시설 표 실시간(51a §10-18) — 트리거가 회사마다 신호 하나를 보내고, 표 화면만 그 신호를 받는다. */
const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER = "bbbbbbbb-0000-4000-8000-000000000002";
const read = (file: string) => readFileSync(join(process.cwd(), "supabase/migrations", file), "utf8");
const sql = read("202702030101_equipment_live_signal.sql");
const signal = (organizationId: string, table = "equipment_values") => ({ table, eventType: "UPDATE", organization_id: organizationId });

describe("신호 거르기", () => {
  it("내 회사 편의시설 신호만 — 손님 메시지 목록은 같은 토픽이어도 무시한다", () => {
    const change = liveChangeFromBroadcast(signal(ORG))!;
    const sources = equipmentLiveSources(ORG);
    const heard = (entry: typeof change) => sources.some((line) => liveChangeMatches(line, entry));
    expect(new Set(sources.map((line) => line.topic))).toEqual(new Set([guestLiveTopic(ORG)]));
    // 트리거를 단 표와 화면이 듣는 표가 같다.
    expect(sources.map((line) => line.table).sort()).toEqual([...sql.matchAll(/'(equipment_[a-z_]+)'(?=[,\]])/g)].map((m) => m[1]).sort());
    expect(heard(change)).toBe(true);
    expect(heard(liveChangeFromBroadcast(signal(OTHER))!)).toBe(false);
    expect(heard({ table: "guest_messages", eventType: "INSERT", record: { organization_id: ORG } })).toBe(false);
    expect(guestInboxLiveSources(ORG).some((line) => liveChangeMatches(line, change))).toBe(false);
  });
  it("새 받기 · 보내기 정책을 만들지 않는다", () => {
    expect(sql).not.toMatch(/create policy|alter publication/i);
  });
});

/** 실제 Postgres — `FOLDY_PGLITE_DIR=/path npx vitest run src/lib/__tests__/equipment-live.test.ts` */
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
describe.skipIf(!PGLITE_DIR)("202702030101 — PGlite", () => {
  const B = (n: number, org = "b1") => `${org}000000-0000-4000-8000-00000000000${n}`;
  let db: { query: <T>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>; exec: (sql: string) => Promise<unknown> };
  const sent = async () => (await db.query<{ payload: unknown; topic: string; private: boolean }>("select payload, topic, private from public.sent order by n")).rows;
  const expected = (org: string, table?: string) => ({ payload: signal(org, table), topic: `guest-messages:${org}`, private: true });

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
      insert into public.buildings values ('${B(1)}', '${ORG}'), ('${B(2)}', '${ORG}'), ('${B(1, "b2")}', '${OTHER}');
      create table public.sent (n serial, payload jsonb, event text, topic text, private boolean);
      create schema realtime;
      create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql as
        'insert into public.sent (payload, event, topic, private) values (payload, event, topic, private)';
    `);
    const base = read("202701300101_ai_kb_equipment.sql");
    await db.exec(base.slice(0, base.indexOf("-- ── 3) 지식 찾기")) + base.slice(base.indexOf("create or replace function public.ai_equipment_store_findings(")));
    await db.exec(read("202702010101_equipment_beds24_amenities.sql"));
    await db.exec(sql);
    await db.exec(sql);
  }, 60_000);
  beforeEach(async () => {
    await db.exec("truncate public.sent");
  });

  const add = (org: string, building: string) => `('${org}', 'elevator', '${building}', 'present')`;
  it("여러 줄을 한 번에 써도 회사마다 신호 하나, 값은 싣지 않는다", async () => {
    await db.exec(`insert into public.equipment_values (organization_id, kind_key, building_id, value) values ${add(ORG, B(1))}, ${add(ORG, B(2))}, ${add(OTHER, B(1, "b2"))}`);
    const rows = await sent();
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(expect.arrayContaining([expected(ORG), expected(OTHER)]));
  });
  it("미확인으로 되돌리기(삭제)와 고치기도 알리고, 바뀐 줄이 없으면 보내지 않는다", async () => {
    await db.exec(`update public.equipment_values set value = 'absent' where building_id = '${B(1)}'`);
    await db.exec(`delete from public.equipment_values where building_id = '${B(1)}'`);
    await db.exec(`delete from public.equipment_values where building_id = '${B(1)}'`);
    expect(await sent()).toEqual([expected(ORG), expected(ORG)]);
  });
  it("자동 입력 저장 · 항목 숨기기도 알린다", async () => {
    await db.query("select public.ai_equipment_store_findings($1, 'beds24', null, null, $2::jsonb, 'key', 1, 0, null)", [ORG, JSON.stringify([{ kind_key: "elevator", building_id: B(1), room_id: null, value: "present", quote: "ELEVATOR", title: "Beds24" }])]);
    expect((await sent()).length).toBeGreaterThan(0);
    await db.exec(`truncate public.sent; insert into public.equipment_kinds_custom (organization_id, key, level, name) values ('${ORG}', 'bidet', 'room', '{}')`);
    expect(await sent()).toEqual([expected(ORG, "equipment_kinds_custom")]);
  });
  it("신호가 실패해도 쓰기는 끝난다", async () => {
    await db.exec("alter table public.sent rename to sent_off");
    await db.exec(`insert into public.equipment_values (organization_id, kind_key, building_id, value) values ${add(ORG, B(1))}`);
    await db.exec("alter table public.sent_off rename to sent");
    expect((await db.query("select 1 from public.equipment_values where building_id = $1", [B(1)])).rows).toHaveLength(1);
  });
});
