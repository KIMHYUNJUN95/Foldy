import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { CAPABILITY_KEYS, ORG_TIERS, TIER_CAPABILITIES, type OrgTier } from "@/config/capabilities";

/**
 * 0-J J1 가드 (J-D10 · docs/engineering/17-appendix/17f-0J-roles.md §5 J1).
 *
 * ① 시드 = 원본: 마이그레이션의 capability_tiers 시드 구간이 `TIER_CAPABILITIES` 와 단계마다 **정확히** 같다(빠짐 · 더함 · 중복 모두 깨짐).
 * ② 마이그레이션 모양: 단계 3개 · tier 칸은 비어 있어도 됨(기본값 · 채우기 없음) · RLS · 권한 · 함수 보안 설정 · has_capability 와
 *    기존 정책은 건드리지 않음. 실제 DB 쪽은 scripts/dev/0j-j1-apply-check.sql · 0j-j1-role-sim.sql.
 * 환경변수 J1_TIERS_MIGRATION 으로 다른 파일을 읽을 수 있다(변형해서 이 시험이 깨지는지 보는 용도).
 */
const path = process.env.J1_TIERS_MIGRATION ?? "supabase/migrations/202612120101_j1_org_tiers.sql";
const sql = readFileSync(path, "utf8");

const SEED_BEGIN = "-- >>> j1 capability_tiers seed";
const SEED_END = "-- <<< j1 capability_tiers seed";

function seedRows(): Array<{ capability: string; tier: string }> {
  const begin = sql.indexOf(SEED_BEGIN);
  const end = sql.indexOf(SEED_END);
  if (begin < 0 || end < begin) throw new Error(`${path} 에서 시드 구간을 찾지 못했다`);
  const block = sql.slice(begin, end);
  return [...block.matchAll(/\('([a-z_.]+)', '([a-z_]+)'::public\.org_tier\)/g)].map((m) => ({
    capability: m[1],
    tier: m[2],
  }));
}

/**
 * J1 뒤 마이그레이션이 덧붙인 단계 줄(`-- >>> capability_tiers additions` 구간, on conflict do nothing).
 * 운영 DB 의 capability_tiers = J1 시드 + 이 줄들이라, 원본(`TIER_CAPABILITIES`)과는 합친 것을 비교한다.
 *
 * J5 ④ 고치기(M1): 목록을 손으로만 두지 않는다 — `supabase/migrations/*.sql` 을 모두 훑어 주석 밖에
 * capability_tiers DML(insert · delete · update)이 있는 파일을 모은다. 모은 결과가 아래 목록과 다르면 실패한다
 * (새 마이그레이션이 단계 표를 바꾸면 이 목록 · `TIER_CAPABILITIES` 를 같이 고쳐야 통과).
 * 운영 DB 쪽 확인은 scripts/dev/capability-tiers-check.sql(읽기 전용).
 */
const J1_SEED_MIGRATION = "supabase/migrations/202612120101_j1_org_tiers.sql";
const LATER_TIER_MIGRATIONS = ["supabase/migrations/202612161101_hotfix_ops_calendar_view.sql"];
const ADD_BEGIN = "-- >>> capability_tiers additions";
const ADD_END = "-- <<< capability_tiers additions";
const TIER_DML = /\b(insert\s+into|delete\s+from|update)\s+(public\.)?capability_tiers\b/gi;

const stripSqlComments = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");

/** 주석 밖에 capability_tiers DML 이 있는 마이그레이션 파일(정렬). */
function scanTierDmlMigrations(dir = "supabase/migrations"): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => `${dir}/${name}`)
    .filter((file) => {
      TIER_DML.lastIndex = 0;
      return TIER_DML.test(stripSqlComments(readFileSync(file, "utf8")));
    });
}

/**
 * 단계 표 DML 이 있는 모든 마이그레이션을 **파일 번호 순서대로** 적용해 본 최종 상태(pms-plan 요청, 고치기 1차).
 * insert = 더하기(on conflict do nothing 이면 이미 있으면 그대로) · delete = 빼기(조건 없음 = 비우기, `capability`/`tier` = · in 조건) ·
 * update = `set capability|tier = '…'` + 같은 조건. 이 밖의 모양은 시뮬레이터가 모르므로 **실패**한다(넓혀야 통과).
 */
type TierRow = { capability: string; tier: string };
const rowKey = (row: TierRow) => `${row.capability}|${row.tier}`;

function parseWhere(clause: string | undefined, file: string): (row: TierRow) => boolean {
  if (!clause || !clause.trim()) return () => true;
  const parts = clause.trim().split(/\s+and\s+/i);
  const tests = parts.map((part) => {
    const eq = part.match(/^(capability|tier)\s*=\s*'([a-z_.]+)'(?:::public\.org_tier)?$/i);
    if (eq) return (row: TierRow) => row[eq[1].toLowerCase() as keyof TierRow] === eq[2];
    const inList = part.match(/^(capability|tier)\s+in\s*\(([^)]*)\)$/i);
    if (inList) {
      const values = [...inList[2].matchAll(/'([a-z_.]+)'/g)].map((m) => m[1]);
      return (row: TierRow) => values.includes(row[inList[1].toLowerCase() as keyof TierRow]);
    }
    throw new Error(`${file}: 시뮬레이터가 모르는 capability_tiers 조건 「${part}」 — 테스트를 넓혀야 한다`);
  });
  return (row) => tests.every((test) => test(row));
}

function simulateTierTable(files: readonly string[]): TierRow[] {
  const table = new Map<string, TierRow>();
  for (const file of files) {
    const statements = stripSqlComments(readFileSync(file, "utf8")).split(";");
    for (const raw of statements) {
      const stmt = raw.replace(/\s+/g, " ").trim();
      TIER_DML.lastIndex = 0;
      if (!TIER_DML.test(stmt)) continue;
      const insert = stmt.match(/^insert into (?:public\.)?capability_tiers \(capability, tier\) values (.*?)( on conflict \(capability, tier\) do nothing)?$/i);
      if (insert) {
        for (const m of insert[1].matchAll(/\('([a-z_.]+)', '([a-z_]+)'::public\.org_tier\)/g)) {
          const row = { capability: m[1], tier: m[2] };
          if (table.has(rowKey(row)) && !insert[2]) throw new Error(`${file}: ${rowKey(row)} 중복 insert`);
          table.set(rowKey(row), row);
        }
        continue;
      }
      const del = stmt.match(/^delete from (?:public\.)?capability_tiers(?: where (.*))?$/i);
      if (del) {
        const match = parseWhere(del[1], file);
        for (const [key, row] of [...table]) if (match(row)) table.delete(key);
        continue;
      }
      const upd = stmt.match(/^update (?:public\.)?capability_tiers set (capability|tier) = '([a-z_.]+)'(?:::public\.org_tier)?(?: where (.*))?$/i);
      if (upd) {
        const match = parseWhere(upd[3], file);
        for (const [key, row] of [...table]) {
          if (!match(row)) continue;
          table.delete(key);
          const next = { ...row, [upd[1].toLowerCase()]: upd[2] } as TierRow;
          table.set(rowKey(next), next);
        }
        continue;
      }
      throw new Error(`${file}: 시뮬레이터가 모르는 capability_tiers 문장 「${stmt.slice(0, 120)}」`);
    }
  }
  return [...table.values()];
}

/** 주석을 떼고 공백을 하나로 — 모양 검사용. */
const code = sql
  .split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n")
  .replace(/\s+/g, " ")
  .toLowerCase();

/**
 * 0-J J6c 2단계 — 앱 권한 목록에서 빠졌지만 DB 표에는 3단계(지우기)까지 남는 키. DB 쪽 = 앱 목록 + 이것(어드민 줄만).
 * 3단계 마이그레이션이 줄을 지우면 이 목록도 비운다.
 */
const DB_ONLY_UNTIL_STAGE3: Record<OrgTier, readonly string[]> = { admin: ["permission.manage"], manager: [], staff: [] };
const dbKeysOf = (tier: OrgTier): string[] => [...TIER_CAPABILITIES[tier], ...DB_ONLY_UNTIL_STAGE3[tier]];

describe("0-J J1 capability_tiers 시드(+ 뒤 덧붙임) = TIER_CAPABILITIES", () => {
  // 마이그레이션 전체를 번호 순서대로 적용한 최종 상태(TIER_MIGRATIONS_DIR 로 다른 폴더를 줄 수 있다 — 변형 시험용).
  const rows = simulateTierTable(scanTierDmlMigrations(process.env.TIER_MIGRATIONS_DIR ?? "supabase/migrations"));

  it("단계는 admin · manager · staff 셋뿐", () => {
    expect([...ORG_TIERS]).toEqual(["admin", "manager", "staff"]);
    expect(new Set(rows.map((r) => r.tier))).toEqual(new Set(ORG_TIERS));
  });

  it("단계마다 키 목록이 원본과 정확히 같다(순서 무관 · 중복 없음)", () => {
    for (const tier of ORG_TIERS) {
      const seeded = rows.filter((r) => r.tier === tier).map((r) => r.capability);
      expect(new Set(seeded).size, `${tier} 중복`).toBe(seeded.length);
      expect([...seeded].sort(), tier).toEqual(dbKeysOf(tier).sort());
    }
  });

  it("개수: 앱 어드민 = 모든 키 56(J6c 2단계에서 permission.manage 빠짐) · 매니저 32 · 스태프 1, DB 는 3단계까지 어드민 57", () => {
    expect(TIER_CAPABILITIES.admin.length).toBe(CAPABILITY_KEYS.length);
    expect(CAPABILITY_KEYS.length).toBe(56);
    expect((CAPABILITY_KEYS as readonly string[]).includes("permission.manage")).toBe(false);
    expect(TIER_CAPABILITIES.manager.length).toBe(32);
    expect([...TIER_CAPABILITIES.staff]).toEqual(["cleaning.work"]);
    expect(seedRows().length).toBe(56 + 31 + 1);
    expect(rows.length).toBe(57 + 32 + 1);
  });

  it("매니저 · 스태프는 어드민의 부분집합, 어드민만의 키는 매니저에 없다", () => {
    const admin = new Set<string>(TIER_CAPABILITIES.admin);
    for (const key of [...TIER_CAPABILITIES.manager, ...TIER_CAPABILITIES.staff]) expect(admin.has(key), key).toBe(true);
    for (const key of ["permission.manage", "suggestion.manage_any", "payroll.view", "payroll.manage", "staff_documents.view"]) {
      expect((TIER_CAPABILITIES.manager as readonly string[]).includes(key), key).toBe(false);
    }
    for (const key of ["bug.review", "work_conditions.manage", "ops_calendar.view"]) {
      expect((TIER_CAPABILITIES.manager as readonly string[]).includes(key), key).toBe(true);
    }
  });

  it("시드는 표를 비우고 다시 넣는다(다시 돌려도 같은 결과)", () => {
    const block = sql.slice(sql.indexOf(SEED_BEGIN), sql.indexOf(SEED_END));
    expect(block).toMatch(/delete from public\.capability_tiers;/);
  });
});

describe("capability_tiers 를 바꾸는 마이그레이션 전체 훑기 (J5 ④ M1)", () => {
  it("DML 이 있는 파일 = J1 시드 + 덧붙임 목록 — 목록에 없는 파일이 생기면 실패", () => {
    expect(scanTierDmlMigrations()).toEqual([J1_SEED_MIGRATION, ...LATER_TIER_MIGRATIONS].sort());
  });

  it("덧붙임 파일은 insert … on conflict do nothing 만, 그것도 표시 구간 안에서만", () => {
    for (const file of LATER_TIER_MIGRATIONS) {
      const text = readFileSync(file, "utf8");
      const begin = text.indexOf(ADD_BEGIN);
      const end = text.indexOf(ADD_END);
      expect(begin, file).toBeGreaterThanOrEqual(0);
      const outside = stripSqlComments(text.slice(0, begin) + text.slice(end));
      TIER_DML.lastIndex = 0;
      expect(TIER_DML.test(outside), `${file} 구간 밖 DML`).toBe(false);
      const inside = stripSqlComments(text.slice(begin, end)).toLowerCase();
      expect(inside, file).not.toMatch(/delete\s+from|update\s+(public\.)?capability_tiers/);
      expect(inside.replace(/\s+/g, " "), file).toContain("on conflict (capability, tier) do nothing");
    }
  });

  it("주석 안 DML 은 세지 않는다(훑기 자체 점검)", () => {
    expect(stripSqlComments("-- delete from public.capability_tiers;\n/* update capability_tiers */ select 1;")).not.toMatch(
      /capability_tiers/,
    );
  });
});

describe("운영 확인 SQL(scripts/dev/capability-tiers-check.sql) 기대값 = TS 원본", () => {
  it("단계마다 키 수 · md5(C 정렬 · 쉼표) 가 주석의 expected 줄과 같다", () => {
    const text = readFileSync("scripts/dev/capability-tiers-check.sql", "utf8");
    const expected = [...text.matchAll(/^-- expected: (\w+) (\d+) ([0-9a-f]{32})$/gm)].map((m) => `${m[1]} ${m[2]} ${m[3]}`);
    const actual = ORG_TIERS.map((tier) => {
      const keys = dbKeysOf(tier).sort();
      return `${tier} ${keys.length} ${createHash("md5").update(keys.join(",")).digest("hex")}`;
    });
    expect(expected).toEqual(actual);
  });

  it("읽기 전용 — select 밖의 문장이 없다", () => {
    const body = stripSqlComments(readFileSync("scripts/dev/capability-tiers-check.sql", "utf8")).toLowerCase();
    expect(body).not.toMatch(/\b(insert|update|delete|truncate|create|drop|alter|grant|revoke)\b/);
  });
});

describe("0-J J1 마이그레이션 모양", () => {
  it("enum org_tier = admin, manager, staff", () => {
    expect(code).toContain("create type public.org_tier as enum ('admin', 'manager', 'staff')");
  });

  it("memberships.tier 는 비어 있어도 되는 칸 — not null · 기본값 · 채우기 없음", () => {
    expect(code).toContain("alter table public.memberships add column if not exists tier public.org_tier;");
    expect(code).not.toMatch(/add column if not exists tier public\.org_tier (not null|default)/);
    expect(code.match(/alter table public\.memberships/g)?.length).toBe(1);
    expect(code).not.toMatch(/update public\.memberships/);
    expect(code).not.toMatch(/alter column tier/);
  });

  it("capability_tiers: RLS 켜짐 · anon 없음 · authenticated 읽기만 · 정책은 select 하나", () => {
    expect(code).toContain("alter table public.capability_tiers enable row level security;");
    expect(code).toContain("revoke all on table public.capability_tiers from anon;");
    expect(code).toContain(
      "revoke insert, update, delete, truncate, references, trigger on table public.capability_tiers from authenticated;",
    );
    expect(code).toContain("grant select on table public.capability_tiers to authenticated;");
    // 쓰기 권한을 anon · authenticated · public 에 주는 grant 는 어느 표 · 함수든 없어야 한다.
    expect(code).not.toMatch(/grant [^;]*(insert|update|delete|truncate|all)[^;]* to (anon|authenticated|public)/);
    expect(code).toContain(
      'create policy "capability tiers: readable by signed-in users" on public.capability_tiers for select to authenticated using (true);',
    );
    expect(code).not.toMatch(/disable row level security/);
  });

  it("정책은 capability_tiers 것 하나만 만든다(다른 표 정책은 건드리지 않음)", () => {
    const created = [...code.matchAll(/create policy "[^"]+" on (public\.[a-z_]+)/g)].map((m) => m[1]);
    expect(created).toEqual(["public.capability_tiers"]);
    const dropped = [...code.matchAll(/drop policy if exists "[^"]+" on (public\.[a-z_]+)/g)].map((m) => m[1]);
    expect(dropped).toEqual(["public.capability_tiers"]);
  });

  it("has_tier_capability: stable · security definer · search_path 비움 · anon/public 실행 없음", () => {
    expect(code).toContain(
      "create or replace function public.has_tier_capability(p_org uuid, p_user uuid, p_key text) returns boolean language sql stable security definer set search_path = ''",
    );
    expect(code).toContain("revoke all on function public.has_tier_capability(uuid, uuid, text) from public, anon;");
    expect(code).toContain("grant execute on function public.has_tier_capability(uuid, uuid, text) to authenticated, service_role;");
    // 로그인 사용자는 자기 자신만 · 활성 멤버십만.
    expect(code).toContain("(auth.uid() is null or p_user = auth.uid())");
    expect(code).toMatch(/m\.status = 'active'/);
  });

  it("has_tier_capability 본문: 개인 부여 표를 보지 않고 · 활성 멤버십 · 활성 운영자만 본다", () => {
    const start = code.indexOf("create or replace function public.has_tier_capability");
    const end = code.indexOf("$function$;", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const body = code.slice(start, end);
    expect(body).not.toMatch(/membership_permission_overrides/);
    expect(body.match(/m\.status = 'active'/g)?.length).toBe(2);
    expect(body).toMatch(/pa\.is_active = true/);
    expect(body).toMatch(/from public\.capability_tiers ct/);
  });

  it("capability_tiers 넣기는 시드 구간 안에만 있다", () => {
    const begin = sql.indexOf(SEED_BEGIN);
    const end = sql.indexOf(SEED_END);
    const outside = (sql.slice(0, begin) + sql.slice(end))
      .split("\n")
      .map((line) => line.replace(/--.*$/, ""))
      .join("\n")
      .toLowerCase();
    expect(outside).not.toMatch(/insert\s+into\s+public\.capability_tiers/);
    expect(sql.slice(begin, end).match(/insert into public\.capability_tiers/g)?.length).toBe(1);
  });

  it("DB 에 한국어 글을 넣지 않는다(Q9) — 주석 밖 SQL 에 한글 없음(comment on 문자열은 영어)", () => {
    const stripped = sql
      .split("\n")
      .map((line) => line.replace(/--.*$/, ""))
      .join("\n");
    expect(stripped).not.toMatch(/[\uac00-\ud7a3]/);
  });

  it("has_capability 와 다른 함수는 다시 정의하지 않는다", () => {
    const functions = [...code.matchAll(/create (?:or replace )?function (public\.[a-z_]+)/g)].map((m) => m[1]);
    expect(functions).toEqual(["public.has_tier_capability"]);
    expect(code).not.toMatch(/drop function/);
  });

  it("묶음(role_templates) · 개인 부여 표를 만들지 않는다(J-D10)", () => {
    expect(code).not.toMatch(/role_templates/);
    const tables = [...code.matchAll(/create table (?:if not exists )?(public\.[a-z_]+)/g)].map((m) => m[1]);
    expect(tables).toEqual(["public.capability_tiers"]);
  });

  it("한 트랜잭션 · 잠금 대기 제한", () => {
    expect(code.trim().startsWith("begin; set local lock_timeout = '5s';")).toBe(true);
    expect(code.trim().endsWith("commit;")).toBe(true);
  });
});
