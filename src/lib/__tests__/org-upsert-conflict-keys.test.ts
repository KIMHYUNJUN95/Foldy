/**
 * PMS 0-F 4단계 가드 — 조직 소유 표의 upsert 충돌 키가 다른 회사 행을 덮어 옮기지 못하게 (문서 17 §3 · 마이그레이션 202612070201).
 *
 * `insert … on conflict (<키>) do update` 는 키가 같은 다른 회사 행을 덮고 organization_id 까지 바꾼다. 그래서
 *  1. 충돌 키에 organization_id 가 있거나,
 *  2. `ignoreDuplicates: true`(do nothing)이거나,
 *  3. DB 가 증명하는 키(`ORG_UPSERT_CONFLICT_EXEMPTIONS` — 부모 복합 외래키 · 기본 키에 조직)여야 한다.
 * 실패하면: onConflict 에 organization_id 를 넣고(맞는 유니크 색인이 없으면 새 마이그레이션) — 부모 uuid 키면 복합 외래키를 더한 뒤 목록에 적는다.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ORG_OWNED_TABLES } from "@/lib/org-scope/owned-tables.generated";
import {
  ORG_UPSERT_CONFLICT_EXEMPTIONS,
  PRIMARY_KEY_CONFLICT,
  UNKNOWN_CONFLICT,
  findProjectUpsertConflicts,
  findUpsertConflicts,
  unexemptedConflicts,
} from "@/lib/org-scope/upsert-conflict-keys";

const root = path.resolve(__dirname, "../../..");
const owned = new Set<string>(ORG_OWNED_TABLES);
const findings = findProjectUpsertConflicts(root, owned);
const MIGRATION = readFileSync(path.join(root, "supabase/migrations/202612070201_org_conflict_keys.sql"), "utf8").replace(/--.*$/gm, "");

describe("upsert 충돌 키 검사기", () => {
  const scan = (code: string) => findUpsertConflicts("x.ts", code, new Set(["room_daily_rates", "beds24_deferred_refreshes"]));

  it("onConflict 문자열 · 같은 파일 상수 · 옵션 없음 · 읽을 수 없음을 나눈다", () => {
    const rows = scan(`
      const opts = { onConflict: "external_property_id" };
      a.from("beds24_deferred_refreshes").upsert(row, { onConflict: "organization_id, external_property_id" });
      a.from("beds24_deferred_refreshes").upsert(row, opts);
      a.from("room_daily_rates").upsert(row);
      a.from("room_daily_rates").upsert(row, { ...shared });
      a.from("not_owned").upsert(row, { onConflict: "x" });
    `);
    expect(rows.map((r) => [r.table, r.conflict, r.hasOrganization])).toEqual([
      ["beds24_deferred_refreshes", "organization_id,external_property_id", true],
      ["beds24_deferred_refreshes", "external_property_id", false],
      ["room_daily_rates", PRIMARY_KEY_CONFLICT, false],
      ["room_daily_rates", UNKNOWN_CONFLICT, false],
    ]);
  });

  it("ignoreDuplicates(do nothing)는 통과 · 조직 없는 do update 는 걸린다", () => {
    const rows = scan(`
      a.from("room_daily_rates").upsert(row, { onConflict: "room_id", ignoreDuplicates: true });
      a.from("beds24_deferred_refreshes").upsert(row, { onConflict: "external_property_id" });
    `);
    expect(unexemptedConflicts(rows, []).map((r) => r.conflict)).toEqual(["external_property_id"]);
  });
});

describe("조직 소유 표 upsert 충돌 키 (PMS 0-F 4단계)", () => {
  it("검사기가 실제로 upsert 를 찾는다(빈 결과로 조용히 통과하지 않음)", () => {
    expect(findings.length).toBeGreaterThan(40);
  });

  it("조직 없는 do update 충돌 키 = 0 (예외 목록 제외)", () => {
    const bad = unexemptedConflicts(findings).map((f) => `${f.file}:${f.line} ${f.table} (${f.conflict})`);
    expect(bad).toEqual([]);
  });

  it("Beds24 건물 번호 키는 organization_id 를 포함한다", () => {
    const beds24 = findings.filter((f) => f.table === "beds24_deferred_refreshes" || f.table === "beds24_property_rates_state");
    expect(beds24.length).toBeGreaterThanOrEqual(2);
    for (const f of beds24) expect(f.conflict).toBe("organization_id,external_property_id");
  });

  it("예외 목록에 낡은 줄이 없다(쓰는 곳이 사라지면 지운다)", () => {
    const used = new Set(findings.filter((f) => !f.hasOrganization).map((f) => `${f.table}|${f.conflict}`));
    const stale = ORG_UPSERT_CONFLICT_EXEMPTIONS.filter((e) => !used.has(`${e.table}|${e.conflict}`)).map((e) => e.table);
    expect(stale).toEqual([]);
  });

  it("「부모 복합 외래키」 예외(202612070201)는 마이그레이션에 그 외래키가 있다", () => {
    for (const e of ORG_UPSERT_CONFLICT_EXEMPTIONS) {
      if (e.kind !== "부모 복합 외래키" || !e.reason.includes("202612070201")) continue;
      const fk = e.reason.split(" ")[0];
      expect(MIGRATION, fk).toContain(`'${fk}'`);
      expect(MIGRATION).toContain(`'${e.table}'`);
    }
  });

  it("마이그레이션: 건물 번호 (회사, 번호) 유니크 색인 · 기본 키는 지우지 않음 · 외래키는 not valid → validate", () => {
    expect(MIGRATION).toMatch(/create unique index if not exists beds24_deferred_refreshes_org_property_uidx\s+on public\.beds24_deferred_refreshes \(organization_id, external_property_id\)/);
    expect(MIGRATION).toMatch(/create unique index if not exists beds24_property_rates_state_org_property_uidx\s+on public\.beds24_property_rates_state \(organization_id, external_property_id\)/);
    expect(MIGRATION).not.toMatch(/drop constraint\s+(if exists\s+)?\w*_pkey/);
    expect(MIGRATION).toMatch(/not valid/);
    expect(MIGRATION).toMatch(/validate constraint/);
  });
});
