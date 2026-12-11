import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import {
  CAPABILITY_KEYS,
  capabilityAllowed,
  ORG_TIERS,
  SUPPORT_MODE_DENIED_CAPABILITIES,
  TIER_CAPABILITIES,
  tierCan,
  tiersWithCapability,
} from "@/config/capabilities";
import { computeCapabilities } from "@/lib/capabilities-server";

vi.mock("server-only", () => ({}));
import { canAccessMobileCleaning } from "@/lib/cleaning";

/**
 * 0-J J3 가드 (J-D10 · docs/engineering/17-appendix/17f-0J-roles.md §5 J3).
 *
 * ① 마이그레이션 모양: has_capability 본문 = has_tier_capability 위임(이름 · 인자 · security definer · search_path '' 그대로) ·
 *    개인 부여 · 막기 백업 표(복사만, 원래 표는 지우지 않음) · tier not null · 채우기 트리거는 null 일 때만 ·
 *    apply_membership_change 에 p_tier(재활성은 단계 유지, 회수 없음) · 옛 5인자 판 drop · 코드에 한글 없음.
 * ② 앱 판정: 단계 표 하나(`TIER_CAPABILITIES`)로 — tierCan · tiersWithCapability · computeCapabilities · 청소 화면 문.
 * 실제 DB 쪽은 scripts/dev/0j-j3-apply-check.sql · 0j-j3-role-sim.sql · g2-parity-check.sql.
 */
const path = process.env.J3_TIER_MIGRATION ?? "supabase/migrations/202612140101_j3_tier_capability_switch.sql";
const sql = readFileSync(path, "utf8");
const code = sql
  .split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n")
  .replace(/\s+/g, " ")
  .toLowerCase();

/** `create or replace function public.<name>(` 부터 그 함수 끝(`$function$;`)까지. */
function fnBody(name: string): string {
  const start = code.indexOf(`create or replace function public.${name}(`);
  if (start < 0) throw new Error(`${name} 정의가 없다`);
  const end = code.indexOf("$function$;", start);
  return code.slice(start, end);
}

describe("0-J J3 마이그레이션 모양", () => {
  it("J3 마이그레이션 파일은 하나뿐이다", () => {
    const files = readdirSync("supabase/migrations").filter((f) => f.includes("j3_tier_capability_switch"));
    expect(files).toEqual(["202612140101_j3_tier_capability_switch.sql"]);
  });

  it("begin · commit 으로 묶고 lock_timeout 을 둔다", () => {
    expect(code).toMatch(/^\s*begin;/);
    expect(code.trim().endsWith("commit;")).toBe(true);
    expect(code).toContain("set local lock_timeout");
  });

  it("비어 있는 tier 가 있으면 멈춘다(J2 가 먼저)", () => {
    expect(code).toMatch(/if exists \( ?select 1 from public\.memberships m where m\.tier is null ?\) then raise exception/);
  });

  it("has_capability 는 has_tier_capability 에 넘기기만 한다 — 이름 · 인자 · 반환 · security definer · search_path '' 그대로", () => {
    const body = fnBody("has_capability");
    expect(body).toContain("target_organization_id uuid, target_user_id uuid, target_capability text");
    expect(body).toContain("returns boolean");
    expect(body).toContain("security definer");
    expect(body).toContain("set search_path = ''");
    expect(body).toContain("select public.has_tier_capability(target_organization_id, target_user_id, target_capability);");
    // 예전 판정 재료는 더 보지 않는다.
    expect(body).not.toContain("capability_roles");
    expect(body).not.toContain("membership_permission_overrides");
    // 실행 권한은 건드리지 않는다(정책 91개가 그대로 따라온다).
    expect(code).not.toMatch(/revoke [^;]*on function public\.has_capability\(/);
    expect(code).not.toMatch(/grant [^;]*on function public\.has_capability\(/);
  });

  it("개인 부여 · 막기는 백업 표에 복사만 — 원래 표는 지우거나 고치지 않는다", () => {
    expect(code).toContain("create table if not exists public.membership_permission_overrides_j3_archive");
    expect(code).toMatch(/insert into public\.membership_permission_overrides_j3_archive [^;]* from public\.membership_permission_overrides o where o\.revoked_at is null/);
    expect(code).toContain("alter table public.membership_permission_overrides_j3_archive enable row level security");
    expect(code).toContain("revoke all on table public.membership_permission_overrides_j3_archive from public, anon, authenticated");
    expect(code).not.toMatch(/(delete from|update|truncate|drop table)[^;]*public\.membership_permission_overrides[ ;(]/);
  });

  it("tier 는 not null, 채우기 트리거는 비어 있을 때만 규칙으로 채운다(역할이 바뀌어도 다시 정하지 않음)", () => {
    expect(code).toContain("alter table public.memberships alter column tier set not null");
    const body = fnBody("memberships_fill_tier");
    expect(body).toContain("if new.tier is null then new.tier := public.default_tier_for_role(new.role);");
    expect(body).not.toContain("old.role");
    expect(body).toContain("set search_path = ''");
  });

  it("apply_membership_change: p_tier 추가 · 옛 5인자 판 drop · 재활성은 단계 유지 · 회수 없음 · 결과에 tier · service role 만", () => {
    expect(code).toContain(
      "drop function if exists public.apply_membership_change( uuid, uuid, public.organization_role, public.organization_role, public.membership_status );",
    );
    const body = fnBody("apply_membership_change");
    expect(body).toContain("p_tier public.org_tier default null");
    expect(body).toMatch(/v_tier := coalesce\( ?p_tier, case when v_role_changed then public\.default_tier_for_role\(p_role\) else v_m\.tier end ?\)/);
    expect(body).toContain("tier = v_tier");
    expect(body).not.toContain("membership_permission_overrides");
    expect(body).toContain("'revoked', '[]'::jsonb, 'tier', v_tier");
    expect(code).toMatch(/revoke all on function public\.apply_membership_change\([^)]*public\.org_tier ?\) from public, anon, authenticated/);
    expect(code).toMatch(/grant execute on function public\.apply_membership_change\([^)]*public\.org_tier ?\) to service_role/);
  });

  it("끝에서 has_capability = has_tier_capability · 실행 권한 · not null 을 확인한다", () => {
    expect(code).toContain("is distinct from public.has_tier_capability(m.organization_id, m.user_id, cp.capability)");
    expect(code).toContain("if not has_function_privilege('authenticated', 'public.has_capability(uuid, uuid, text)', 'execute') then");
    expect(code).toContain("raise exception 'j3: has_capability lost authenticated execute';");
    // 운영은 anon 실행이 이미 회수됨 — anon 을 요구하면 운영 적용이 멈춘다(2026-12-10)
    expect(code).not.toContain("has_function_privilege('anon', 'public.has_capability");
    expect(code).toContain("c.column_name = 'tier' and c.is_nullable = 'yes'");
  });

  it("정책은 숙소 · 방 개인 부여 정책 2개를 지우기만 — capability_roles · capability_tiers 는 건드리지 않는다(나머지 정책 · 공지 대상은 J4)", () => {
    const policyStatements = code.match(/(create|drop|alter) policy[^;]*;/g) ?? [];
    expect(policyStatements).toEqual([
      'drop policy if exists "override can manage properties" on public.properties;',
      'drop policy if exists "override can manage rooms" on public.rooms;',
    ]);
    expect(code).not.toMatch(/(insert into|update|delete from) public\.capability_(roles|tiers)/);
    // 끝 확인이 개인 부여를 보는 정책(함수 호출 · 표 직접 읽기, 보관 표 이름은 뺌)이 남았는지 본다.
    expect(code).toContain("from pg_policies p where coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%has_permission_override%'");
    expect(code).toContain("'membership_permission_overrides_j3_archive', '', 'g') ilike '%membership_permission_overrides%'");
    expect(code).toContain("raise exception 'j3: a policy still reads per-person overrides'");
  });

  it("셀프 체크인 받는 사람 규칙도 단계로 — has_tier_capability 를 부르고 개인 부여 표 · 역할 기본값은 읽지 않는다", () => {
    const start = code.indexOf("create or replace function checkin.member_can_receive(");
    expect(start).toBeGreaterThan(0);
    const body = code.slice(start, code.indexOf("$function$;", start));
    expect(body).toContain("public.has_tier_capability(p_organization_id, p_user_id, p_capability)");
    expect(body).toContain("u.banned_until > now()");
    expect(body).not.toContain("membership_permission_overrides");
    expect(body).not.toContain("capability_roles");
    expect(code).toContain("raise exception 'j3: a function still reads per-person overrides'");
  });

  it("셀프 체크인 받는 사람에서 활성 플랫폼 운영자는 뺀다(문서 46 · 05 — 단계 판정의 운영자 통과 G-D1 을 물려받지 않음)", () => {
    const start = code.indexOf("create or replace function checkin.member_can_receive(");
    const body = code.slice(start, code.indexOf("$function$;", start));
    expect(body).toContain("and not exists ( select 1 from public.platform_admins pa where pa.user_id = m.user_id and pa.is_active = true )");
    // 운영자 빼기는 단계 판정보다 먼저 · 같은 exists 안에서.
    expect(body.indexOf("public.platform_admins")).toBeLessThan(body.indexOf("public.has_tier_capability("));
  });

  it("끝 확인은 모든 스키마(시스템 · 확장 함수 빼고)의 함수에서 표 읽기와 has_permission_override 호출을 함께 보고, 허용은 public 의 두 개뿐", () => {
    expect(code).toContain("where n.nspname not in ('pg_catalog', 'information_schema')");
    expect(code).toContain("d.deptype = 'e'");
    expect(code).toContain("and not (n.nspname = 'public' and p.proname in ('has_permission_override', 'delete_membership_atomic'))");
    expect(code).toContain("p.prosrc ilike '%has_permission_override(%'");
    expect(code).toContain("regexp_replace(p.prosrc, 'membership_permission_overrides_j3_archive', '', 'g') ilike '%membership_permission_overrides%'");
  });

  it("마이그레이션 전체를 순서대로 따라가면 has_permission_override 를 부르는 정책이 하나도 남지 않는다", () => {
    // 정책 이름 · 표 → 마지막 상태(살아 있고 has_permission_override 를 부르는가). 마이그레이션 파일 순서 = 적용 순서.
    const live = new Map<string, boolean>();
    for (const file of readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort()) {
      const text = readFileSync(`supabase/migrations/${file}`, "utf8")
        .split("\n")
        .map((line) => line.replace(/--.*$/, ""))
        .join("\n")
        .replace(/\s+/g, " ")
        .toLowerCase();
      for (const m of text.matchAll(/(create|drop) policy (if exists )?("[^"]+"|[a-z0-9_]+) on ([a-z0-9_."]+)([^;]*);/g)) {
        const key = `${m[3].replace(/"/g, "")}@${m[4].replace(/"/g, "").replace(/^public\./, "")}`;
        if (m[1] === "drop") live.delete(key);
        else live.set(key, m[5].includes("has_permission_override"));
      }
    }
    expect([...live].filter(([, usesOverride]) => usesOverride).map(([key]) => key)).toEqual([]);
  });

  it("코드(주석 밖)에 한글이 없다", () => {
    const outside = sql
      .split("\n")
      .map((line) => line.replace(/--.*$/, ""))
      .join("\n");
    expect(outside).not.toMatch(/[가-힣]/);
  });
});

/**
 * 17f §3-1 「단계 (제품 공통 · 고정)」 두 번째 표의 「매니저도 (어드민 · 매니저)」 칸에서 키를 읽는다 — 코드의 표가 아니라 승인된 문서가 기준.
 */
const DOC_MANAGER_KEYS: string[] = (() => {
  const doc = readFileSync("docs/engineering/17-appendix/17f-0J-roles.md", "utf8");
  const start = doc.indexOf("| 영역 | 매니저도 (어드민 · 매니저) | 어드민만 |");
  if (start < 0) throw new Error("17f §3-1 매니저 표가 없다");
  const rows = doc.slice(start).split("\n").slice(2);
  const keys: string[] = [];
  for (const row of rows) {
    if (!row.startsWith("|")) break;
    const managerCell = row.split("|")[2] ?? "";
    for (const m of managerCell.matchAll(/`([a-z_]+(?:\.[a-z_]+)?)`/g)) keys.push(m[1]);
  }
  return keys;
})();

describe("0-J J3 앱 판정 = 단계 표 하나", () => {
  it("스태프 단계는 cleaning.work 하나, 어드민 단계는 모든 키", () => {
    expect(CAPABILITY_KEYS.filter((key) => tierCan("staff", key))).toEqual(["cleaning.work"]);
    expect(CAPABILITY_KEYS.every((key) => tierCan("admin", key))).toBe(true);
  });

  it("매니저 단계: 사용자 관리 · 게시판 관리 · 청소는 있고, 보정 넘겨받기 · 제안 전체 관리는 없다", () => {
    expect(tierCan("manager", "user.manage")).toBe(true);
    expect(tierCan("manager", "board.moderate")).toBe(true);
    expect(tierCan("manager", "cleaning.work")).toBe(true);
    expect(tierCan("manager", "attendance.correction_takeover")).toBe(false);
    expect(tierCan("manager", "suggestion.manage_any")).toBe(false);
  });

  it("매니저 단계 = 17f §3-1 표 「매니저도」 칸 32개 그대로(핫픽스 ops_calendar.view 포함) · 스태프 = [cleaning.work] · 어드민 = 모든 키", () => {
    expect(DOC_MANAGER_KEYS).toHaveLength(32);
    expect([...TIER_CAPABILITIES.manager].sort()).toEqual([...DOC_MANAGER_KEYS].sort());
    expect([...TIER_CAPABILITIES.staff]).toEqual(["cleaning.work"]);
    expect([...TIER_CAPABILITIES.admin].sort()).toEqual([...CAPABILITY_KEYS].sort());
    expect(tierCan("manager", "payroll.view")).toBe(false);
  });

  it("tiersWithCapability 는 17f 표에서 읽은 기대값과 같다", () => {
    for (const key of CAPABILITY_KEYS) {
      const expected = [
        "admin",
        ...(DOC_MANAGER_KEYS.includes(key) ? ["manager"] : []),
        ...(key === "cleaning.work" ? ["staff"] : []),
      ];
      expect(tiersWithCapability(key), key).toEqual(expected);
    }
    expect(tiersWithCapability("cleaning.work")).toEqual(["admin", "manager", "staff"]);
    expect(tiersWithCapability("attendance.correction_takeover")).toEqual(["admin"]);
    expect(tiersWithCapability("payroll.view")).toEqual(["admin"]);
  });

  it("computeCapabilities: 멤버 아님 = 없음 · 단계 표 · 운영자 + 멤버 = 모든 키 · 지원 보기 = 어드민 − 민감 키", () => {
    expect(computeCapabilities(null)).toEqual([]);
    expect(computeCapabilities(null, true)).toEqual([]);
    expect(computeCapabilities("staff")).toEqual(["cleaning.work"]);
    expect(new Set(computeCapabilities("manager"))).toEqual(new Set(TIER_CAPABILITIES.manager));
    expect(computeCapabilities("staff", true)).toEqual([...CAPABILITY_KEYS]);
    const support = computeCapabilities(null, false, true);
    expect(support).toEqual(CAPABILITY_KEYS.filter((k) => !(SUPPORT_MODE_DENIED_CAPABILITIES as readonly string[]).includes(k)));
    expect(support).not.toContain("payroll.view");
  });

  it("capabilityAllowed(운영자 아님)는 17f 표 기대값과 같다 — 같은 단계면 권한도 같다", () => {
    const expected = (tier: (typeof ORG_TIERS)[number], key: string) =>
      tier === "admin" || (tier === "manager" && DOC_MANAGER_KEYS.includes(key)) || (tier === "staff" && key === "cleaning.work");
    for (const tier of ORG_TIERS) {
      for (const capability of CAPABILITY_KEYS) {
        expect(capabilityAllowed({ capability, orgTier: tier, platformOperator: false }), `${tier} ${capability}`).toBe(
          expected(tier, capability),
        );
      }
    }
    expect(capabilityAllowed({ capability: "payroll.view", orgTier: "manager", platformOperator: false })).toBe(false);
    expect(capabilityAllowed({ capability: "payroll.view", orgTier: null, platformOperator: false })).toBe(false);
  });

  it("청소 화면 문은 cleaning.work 키 — 역할을 보지 않는다", () => {
    expect(canAccessMobileCleaning(["cleaning.work"])).toBe(true);
    expect(canAccessMobileCleaning(computeCapabilities("staff"))).toBe(true);
    expect(canAccessMobileCleaning(computeCapabilities("admin"))).toBe(true);
    expect(canAccessMobileCleaning([])).toBe(false);
    expect(canAccessMobileCleaning(null)).toBe(false);
  });
});

describe("0-J J3 — 셀프 체크인 받는 사람은 앱이 아니라 DB 한 곳에서(운영자 빼기가 앱과 어긋나지 않게)", () => {
  // memberIdsWithCapability 는 근태 · 직원 서류 알림이 같이 쓰고 그쪽은 G2(e112f114)부터 운영자를 넣는다 — 바꾸지 않는다.
  // 셀프 체크인 받는 사람은 checkin.notify_staff → member_can_receive(운영자 빼기) 만 정하므로, 체크인 코드가 앱 쪽 받는 사람 계산을 쓰면 안 된다.
  const read = (p: string) => readFileSync(p, "utf8");
  const checkinFiles = [
    "src/lib/checkin/staff-call-server.ts",
    "src/lib/checkin/staff-call.ts",
    "src/actions/checkin/calls.ts",
  ];

  it("체크인 통화 코드는 memberIdsWithCapability 를 쓰지 않고, 놓친 통화 알림은 DB notify_staff 로 보낸다", () => {
    for (const f of checkinFiles) expect(read(f), f).not.toContain("memberIdsWithCapability");
    const server = read("src/lib/checkin/staff-call-server.ts");
    expect(server).toContain('rpc("notify_staff"');
  });

  it("memberIdsWithCapability 를 부르는 곳은 근태 · 직원 서류 알림뿐(운영자 포함이 의도된 곳)", () => {
    const callers: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = `${dir}/${e.name}`;
        if (e.isDirectory()) {
          if (e.name !== "__tests__") walk(p);
        } else if (/\.(ts|tsx)$/.test(e.name) && read(p).includes("memberIdsWithCapability(")) callers.push(p);
      }
    };
    walk("src");
    expect(callers.sort()).toEqual([
      "src/lib/attendance-review.ts",
      "src/lib/capabilities-server.ts",
      "src/lib/notifications/id-document-reminders.ts",
    ]);
  });
});
