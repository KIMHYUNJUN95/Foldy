import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { CAPABILITY_KEYS, ORG_TIERS, TIER_CAPABILITIES } from "@/config/capabilities";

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
 */
const LATER_TIER_MIGRATIONS = ["supabase/migrations/202612161101_hotfix_ops_calendar_view.sql"];
const ADD_BEGIN = "-- >>> capability_tiers additions";
const ADD_END = "-- <<< capability_tiers additions";

function laterTierRows(): Array<{ capability: string; tier: string }> {
  return LATER_TIER_MIGRATIONS.flatMap((file) => {
    const text = readFileSync(file, "utf8");
    const begin = text.indexOf(ADD_BEGIN);
    const end = text.indexOf(ADD_END);
    if (begin < 0 || end < begin) throw new Error(`${file} 에서 ${ADD_BEGIN} 구간을 찾지 못했다`);
    return [...text.slice(begin, end).matchAll(/\('([a-z_.]+)', '([a-z_]+)'::public\.org_tier\)/g)].map((m) => ({
      capability: m[1],
      tier: m[2],
    }));
  });
}

/** 주석을 떼고 공백을 하나로 — 모양 검사용. */
const code = sql
  .split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n")
  .replace(/\s+/g, " ")
  .toLowerCase();

describe("0-J J1 capability_tiers 시드(+ 뒤 덧붙임) = TIER_CAPABILITIES", () => {
  const rows = [...seedRows(), ...laterTierRows()];

  it("단계는 admin · manager · staff 셋뿐", () => {
    expect([...ORG_TIERS]).toEqual(["admin", "manager", "staff"]);
    expect(new Set(rows.map((r) => r.tier))).toEqual(new Set(ORG_TIERS));
  });

  it("단계마다 키 목록이 원본과 정확히 같다(순서 무관 · 중복 없음)", () => {
    for (const tier of ORG_TIERS) {
      const seeded = rows.filter((r) => r.tier === tier).map((r) => r.capability);
      expect(new Set(seeded).size, `${tier} 중복`).toBe(seeded.length);
      expect([...seeded].sort(), tier).toEqual([...TIER_CAPABILITIES[tier]].sort());
    }
  });

  it("개수: 어드민 = 모든 키 57 · 매니저 32 · 스태프 1 (J1 시드 56 · 31 · 1 + 핫픽스 ops_calendar.view 어드민 · 매니저)", () => {
    expect(TIER_CAPABILITIES.admin.length).toBe(CAPABILITY_KEYS.length);
    expect(CAPABILITY_KEYS.length).toBe(57);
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
