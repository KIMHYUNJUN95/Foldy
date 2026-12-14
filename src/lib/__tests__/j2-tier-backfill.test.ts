import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { DEFAULT_TIER_FOR_ROLE, defaultTierForRole, ORG_TIERS } from "@/config/capabilities";
import { organizationRoles } from "@/config/roles";

/**
 * 0-J J2 가드 (J-D10 · docs/engineering/17-appendix/17f-0J-roles.md §4 · §5 J2).
 *
 * ① 역할 → 단계 규칙 = 17f §4(문서 표를 직접 읽음) = TS `DEFAULT_TIER_FOR_ROLE` = 마이그레이션 `default_tier_for_role` (셋이 정확히 같다).
 * ② 마이그레이션 모양: 비어 있는 tier 만 채움 · 트리거(INSERT/UPDATE, invoker, search_path '') · tier not null 없음 ·
 *    개인 부여 · 막기 지우기 없음 · has_capability · 정책 · capability_roles 건드리지 않음 · 코드에 한글 없음.
 * ③ 앱 길: 회사 만들기(운영자 콘솔 createOpsOrganization)가 대표 멤버십에 tier 를 직접 넣는다.
 * 실제 DB 쪽은 scripts/dev/0j-j2-apply-check.sql · 0j-j2-role-sim.sql.
 * 환경변수 J2_TIER_MIGRATION 으로 다른 파일을 읽을 수 있다(변형해서 이 시험이 깨지는지 보는 용도).
 */
const path = process.env.J2_TIER_MIGRATION ?? "supabase/migrations/202612130101_j2_tier_backfill.sql";
const sql = readFileSync(path, "utf8");

/** 주석을 떼고 공백을 하나로 — 모양 검사용. */
const code = sql
  .split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n")
  .replace(/\s+/g, " ")
  .toLowerCase();

/**
 * 17f §4 표를 문서에서 직접 읽는다 — 「| 역할 · 역할 | 단계 | 고용 형태 |」 줄. 문서 · TS · 마이그레이션 셋 중 하나만 바뀌어도 깨진다.
 * 환경변수 J2_ROLES_DOC 으로 다른 문서를 읽을 수 있다(변형 시험용).
 */
const docPath = process.env.J2_ROLES_DOC ?? "docs/engineering/17-appendix/17f-0J-roles.md";
const TIER_LABEL: Record<string, string> = { 어드민: "admin", 매니저: "manager", 스태프: "staff" };

function docMapping(): Record<string, string> {
  const doc = readFileSync(docPath, "utf8");
  const start = doc.indexOf("## 4.");
  const end = doc.indexOf("\n## 5.", start);
  if (start < 0 || end < start) throw new Error(`${docPath} 에서 §4 를 찾지 못했다`);
  const out: Record<string, string> = {};
  for (const line of doc.slice(start, end).split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    if (cells.length < 4) continue;
    const roleCell = cells[1].replace(/\*/g, "");
    const tierCell = cells[2].replace(/\*/g, "");
    if (!(tierCell in TIER_LABEL) || !/^[a-z_]+( · [a-z_]+)*$/.test(roleCell)) continue;
    for (const role of roleCell.split(" · ")) {
      if (role in out) throw new Error(`17f §4 에 ${role} 가 두 번 나온다`);
      out[role] = TIER_LABEL[tierCell];
    }
  }
  return out;
}

const DOC_MAPPING = docMapping();

function migrationMapping(): Record<string, string> {
  const start = code.indexOf("create or replace function public.default_tier_for_role(");
  if (start < 0) throw new Error(`${path} 에 default_tier_for_role 이 없다`);
  const body = code.slice(start, code.indexOf("end", code.indexOf(" case ", start)) + 3);
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/when '([a-z_]+)'::public\.organization_role then '([a-z]+)'::public\.org_tier/g)) {
    if (m[1] in out) throw new Error(`${m[1]} 가 두 번 나온다`);
    out[m[1]] = m[2];
  }
  return out;
}

describe("0-J J2 역할 → 단계 규칙", () => {
  it("17f §4 표에서 역할 7개를 모두 읽었다", () => {
    expect(Object.keys(DOC_MAPPING).sort()).toEqual([...organizationRoles].sort());
  });

  it("TS 규칙 = 17f §4", () => {
    expect({ ...DEFAULT_TIER_FOR_ROLE }).toEqual(DOC_MAPPING);
  });

  it("마이그레이션 규칙 = 17f §4 (역할 7개 모두 · 단계는 3개 중 하나)", () => {
    const mapping = migrationMapping();
    expect(mapping).toEqual(DOC_MAPPING);
    expect(Object.keys(mapping).sort()).toEqual([...organizationRoles].sort());
    for (const tier of Object.values(mapping)) expect(ORG_TIERS).toContain(tier);
  });

  it("defaultTierForRole 은 표를 그대로 돌려준다", () => {
    for (const role of organizationRoles) expect(defaultTierForRole(role)).toBe(DOC_MAPPING[role]);
  });

  it("규칙 함수는 immutable · search_path '' · 빠진 역할이 있으면 멈춘다", () => {
    expect(code).toMatch(/function public\.default_tier_for_role\(p_role public\.organization_role\) returns public\.org_tier language sql immutable set search_path = ''/);
    expect(code).toContain("organization_role values without a tier mapping");
  });
});

describe("0-J J2 마이그레이션 모양", () => {
  it("begin · commit 으로 묶고 lock_timeout 을 둔다", () => {
    expect(code.trim().startsWith("begin;")).toBe(true);
    expect(code.trim().endsWith("commit;")).toBe(true);
    expect(code).toContain("set local lock_timeout");
  });

  it("채우기는 비어 있는 tier 만 — 다른 줄 · 다른 칸은 그대로", () => {
    const fills = [...code.matchAll(/update public\.memberships m set tier = public\.default_tier_for_role\(m\.role\)([^;]*);/g)];
    expect(fills.length).toBe(1);
    expect(fills[0][1].trim()).toBe("where m.tier is null");
    // 채우는 동안 updated_at · left_at 트리거를 끄고 바로 다시 켠다
    for (const trg of ["memberships_set_updated_at", "memberships_track_left_at"]) {
      expect(code).toContain(`alter table public.memberships disable trigger ${trg};`);
      expect(code).toContain(`alter table public.memberships enable trigger ${trg};`);
    }
    expect(code.match(/disable trigger/g)?.length).toBe(code.match(/enable trigger/g)?.length);
  });

  it("트리거: before insert or update · invoker · search_path '' · 역할 바뀜(tier 안 정함) / null → 규칙", () => {
    expect(code).toContain(
      "create trigger memberships_fill_tier before insert or update on public.memberships for each row execute function public.memberships_fill_tier();",
    );
    const fn = code.slice(code.indexOf("create or replace function public.memberships_fill_tier()"));
    expect(fn).toMatch(/^create or replace function public\.memberships_fill_tier\(\) returns trigger language plpgsql security invoker set search_path = ''/);
    expect(fn).toContain("new.role is distinct from old.role and new.tier is not distinct from old.tier");
    expect(fn).toContain("elsif new.tier is null then");
  });

  it("tier not null 은 J3 — 이번엔 없다", () => {
    expect(code).not.toMatch(/set not null/);
    expect(code).not.toMatch(/alter column\s+tier/);
  });

  it("개인 부여 · 막기를 지우지 않는다(J3 · J6) — 기존 역할 변경 함수의 회수만 그대로", () => {
    expect(code).not.toMatch(/delete from public\.membership_permission_overrides/);
    expect(code).not.toMatch(/truncate[^;]*membership_permission_overrides/);
    expect(code.match(/update public\.membership_permission_overrides/g)?.length ?? 0).toBe(1);
    expect(code).toContain("v_revoke := v_role_changed or (p_status is not null and p_status <> 'active');");
  });

  it("has_capability · 정책 · capability_roles 는 건드리지 않는다", () => {
    expect(code).not.toMatch(/function public\.has_capability\(/);
    expect(code).not.toMatch(/\b(create|drop|alter) policy\b/);
    expect(code).not.toMatch(/(insert into|update|delete from) public\.capability_roles\b/);
    expect(code).not.toMatch(/(insert into|update|delete from) public\.capability_tiers\b/);
  });

  it("앱이 쓰는 두 함수는 역할을 정할 때 tier 도 정한다 · 실행 권한은 service role 만", () => {
    expect(code).toContain(
      "tier = case when v_role_changed then public.default_tier_for_role(p_role) else m.tier end",
    );
    expect(code).toContain("organization_id, user_id, role, tier, status, joined_at");
    // 'invited' 줄 활성화: 역할이 코드 역할로 바뀌거나 tier 가 비어 있으면 규칙대로
    expect(code).toContain(
      "role = v_invite.default_role, tier = case when m.role is distinct from v_invite.default_role or m.tier is null then public.default_tier_for_role(v_invite.default_role) else m.tier end,",
    );
    expect(code).toContain("public.default_tier_for_role(v_invite.default_role), 'active', now()");
    expect(code).toContain(
      "revoke all on function public.join_organization_with_invite_code(uuid, text) from public, anon, authenticated;",
    );
    expect(code).toMatch(/revoke all on function public\.apply_membership_change\([^)]*\) from public, anon, authenticated;/);
  });

  it("memberships 는 브라우저 역할이 쓸 수 없다(tier 포함)", () => {
    expect(code).toContain(
      "revoke insert, update, delete, truncate, references, trigger on table public.memberships from anon, authenticated;",
    );
    expect(code).not.toMatch(/grant [^;]*(insert|update)[^;]*on [^;]*public\.memberships[^;]* to (anon|authenticated)/);
  });

  it("코드(주석 밖)에 한글이 없다", () => {
    const stripped = sql
      .split("\n")
      .map((line) => line.replace(/--.*$/, ""))
      .join("\n");
    expect(stripped).not.toMatch(/[가-힣]/);
  });
});

describe("0-J J2 앱 길 — 회사 만들기", () => {
  const actions = readFileSync(process.env.J2_SETTINGS_ACTIONS ?? "src/app/ops/console-actions.ts", "utf8");

  it("createOpsOrganization 의 대표 멤버십이 tier 를 직접 넣는다", () => {
    const start = actions.indexOf("export async function createOpsOrganization");
    expect(start).toBeGreaterThan(-1);
    const body = actions.slice(start, actions.indexOf("\n}\n", start));
    // 대표 멤버십 객체 안에서 tier 는 정확히 defaultTierForRole("owner") 하나
    const membership = body.slice(body.indexOf("const membership: MembershipInsert = {"), body.indexOf("};", body.indexOf("const membership")));
    expect(membership).toContain('role: "owner",');
    expect(membership.match(/\btier:/g)?.length).toBe(1);
    expect(membership).toMatch(/\btier: defaultTierForRole\("owner"\),/);
    expect(actions).toMatch(/import \{[^}]*\bdefaultTierForRole\b[^}]*\} from "@\/config\/capabilities";/);
  });
});
