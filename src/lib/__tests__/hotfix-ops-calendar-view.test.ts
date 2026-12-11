import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { CAPABILITIES, TIER_CAPABILITIES, capabilityAllowed, tierCan, type OrgTier } from "@/config/capabilities";
import { adminNavigation, canSeeMobileNavItem, canSeeNavItem, mobileOpsAdminNavigation } from "@/config/navigation";
import { canViewBeds24Credit } from "@/lib/beds24/credit-access";
import { canAccessOpsAdmin, canViewOpsCalendar, canWriteOpsCalendar } from "@/lib/ops-admin";
import type { AppSession } from "@/lib/session";

/**
 * 핫픽스 「판매 캘린더 보기」(2026-12-11) — 새 키 `ops_calendar.view` 를 어드민 · 매니저 단계에 준다.
 * 판매 캘린더(PC · 모바일)만 이 키로 열리고, 매출 · 가동률 · 전표 · 자동화 · Beds24 크레딧은 `ops_admin.access`(어드민만) 그대로.
 * 근거: docs/planning/01-decision-log.md 2026-12-11 · docs/engineering/17-appendix/17f-0J-roles.md §3-1.
 */

const MIGRATION = "supabase/migrations/202612161101_hotfix_ops_calendar_view.sql";

/** 이 단계의 사람이 받는 세션 키 — 앱 판정(`capabilityAllowed`)을 그대로 쓴다. */
function capsForTier(tier: OrgTier | null): string[] {
  return Object.keys(CAPABILITIES).filter((key) =>
    capabilityAllowed({ capability: key as keyof typeof CAPABILITIES, orgTier: tier, platformOperator: false }),
  );
}

function sessionFor(tier: OrgTier | null, orgId = "org-a"): AppSession {
  return {
    organization: { id: orgId },
    capabilities: capsForTier(tier),
    user: { role: "cs_staff", platformOperator: false },
  } as unknown as AppSession;
}

describe("단계 표 — ops_calendar.view", () => {
  it("어드민 · 매니저는 판매 캘린더 보기를 갖고, 스태프는 없다", () => {
    expect(tierCan("admin", "ops_calendar.view")).toBe(true);
    expect(tierCan("manager", "ops_calendar.view")).toBe(true);
    expect(tierCan("staff", "ops_calendar.view")).toBe(false);
  });

  it("매출 · 가동률 · 자동화 문(ops_admin.access)은 여전히 어드민만", () => {
    expect(tierCan("admin", "ops_admin.access")).toBe(true);
    expect(tierCan("manager", "ops_admin.access")).toBe(false);
    expect(tierCan("staff", "ops_admin.access")).toBe(false);
    expect((TIER_CAPABILITIES.manager as readonly string[]).includes("ops_admin.access")).toBe(false);
  });

  it("레지스트리: 개인 부여 · 막기 없음(J-D10), 운영자 통과", () => {
    const policy = CAPABILITIES["ops_calendar.view"];
    expect(policy.individualGrant).toBe(false);
    expect(policy.individualDeny).toBe(false);
    expect(policy.platformBypass).toBe(true);
  });
});

describe("앱 판정 — 매니저는 판매 캘린더만, 스태프는 아무것도", () => {
  const admin = sessionFor("admin");
  const manager = sessionFor("manager");
  const staff = sessionFor("staff");
  const noTier = sessionFor(null);

  it("매니저: 판매 캘린더 보기 · 바꾸기 O, 운영 관리자 영역(매출 · 가동률 · 자동화) X, Beds24 크레딧 X", () => {
    expect(canViewOpsCalendar(manager)).toBe(true);
    expect(canWriteOpsCalendar(manager)).toBe(true);
    expect(canAccessOpsAdmin(manager)).toBe(false);
    expect(canViewBeds24Credit(manager)).toBe(false);
  });

  it("스태프 · 단계 없음: 판매 캘린더도 운영 관리자 영역도 없다", () => {
    for (const s of [staff, noTier]) {
      expect(canViewOpsCalendar(s)).toBe(false);
      expect(canWriteOpsCalendar(s)).toBe(false);
      expect(canAccessOpsAdmin(s)).toBe(false);
    }
  });

  it("어드민: 전부 그대로", () => {
    expect(canViewOpsCalendar(admin)).toBe(true);
    expect(canWriteOpsCalendar(admin)).toBe(true);
    expect(canAccessOpsAdmin(admin)).toBe(true);
  });

  it("바꾸기는 보기 + ops_calendar.write 둘 다(쓰기 키만으로는 안 된다)", () => {
    const writeOnly = { organization: { id: "org-a" }, capabilities: ["ops_calendar.write"] } as unknown as AppSession;
    expect(canWriteOpsCalendar(writeOnly)).toBe(false);
    const viewOnly = { organization: { id: "org-a" }, capabilities: ["ops_calendar.view"] } as unknown as AppSession;
    expect(canViewOpsCalendar(viewOnly)).toBe(true);
    expect(canWriteOpsCalendar(viewOnly)).toBe(false);
  });
});

describe("메뉴 — 판매 캘린더만 새 키, 나머지 운영 화면은 ops_admin.access", () => {
  const managerCaps = capsForTier("manager");
  const staffCaps = capsForTier("staff");

  it("PC 사이드바: 매니저에게 판매 캘린더만 보이고 가동률 · 매출 · 전표 · 자동화는 안 보인다", () => {
    const ops = adminNavigation.filter((item) => item.id.startsWith("ops-"));
    const visible = ops.filter((item) => canSeeNavItem(item, managerCaps)).map((item) => item.id);
    expect(visible).toEqual(["ops-calendar"]);
    expect(ops.filter((item) => canSeeNavItem(item, staffCaps))).toEqual([]);
  });

  it("모바일 운영 구역: 매니저에게 판매 캘린더(와 원래 단계 키인 룸 링크)만, 스태프에게는 없음", () => {
    const managerSession = { capabilities: managerCaps, user: { role: "cs_staff" as const, platformOperator: false } };
    const visible = mobileOpsAdminNavigation.filter((item) => canSeeMobileNavItem(item, managerSession)).map((item) => item.id);
    expect(visible.sort()).toEqual(["ops-calendar", "ops-room-links"]);
    const staffSession = { capabilities: staffCaps, user: { role: "part_time_staff" as const, platformOperator: false } };
    expect(mobileOpsAdminNavigation.filter((item) => canSeeMobileNavItem(item, staffSession))).toEqual([]);
  });
});

describe("문 · 액션 · 읽기 라우트가 판매 캘린더 판정을 쓴다", () => {
  const read = (p: string) => readFileSync(p, "utf8");

  it("판매 캘린더 문(PC · 모바일) · 읽기 라우트 · 보기 액션 · 검색 · OTA 바로가기는 canViewOpsCalendar", () => {
    expect(read("src/app/admin/ops/calendar/page.tsx")).toMatch(/requireOpsCalendarPage\(\)/);
    expect(read("src/app/admin/ops/ops-page-session.ts")).toMatch(/if \(!canViewOpsCalendar\(session\)\) redirect\("\/admin"\)/);
    expect(read("src/app/mobile/ops/calendar/page.tsx")).toMatch(/!canViewOpsCalendar\(session\) \|\| !hasAdminWebAccess\(session\)/);
    expect(read("src/app/api/ops/calendar/route-auth.ts")).toMatch(/!canViewOpsCalendar\(session\)/);
    expect(read("src/actions/ops-calendar.ts")).toMatch(/if \(!canViewOpsCalendar\(session\)\) return null;/);
    expect(read("src/actions/ops-calendar-search.ts")).toMatch(/if \(!canViewOpsCalendar\(session\)\) return null;/);
    expect(read("src/actions/ops-ota-links.ts")).toMatch(/!canViewOpsCalendar\(session\) \|\| !canAccessRoomLinks\(session\)/);
  });

  it("가동률 · 매출 · 전표 · 자동화 문은 그대로 canAccessOpsAdmin", () => {
    for (const screen of ["occupancy", "revenue", "ledger", "automation"]) {
      expect(read(`src/app/admin/ops/${screen}/page.tsx`), screen).toMatch(/requireOpsAdminPage\(/);
    }
    for (const screen of ["occupancy", "revenue", "automation"]) {
      expect(read(`src/app/mobile/ops/${screen}/page.tsx`), screen).toMatch(/!canAccessOpsAdmin\(session\)/);
    }
  });

  it("모바일 판매 캘린더는 Beds24 크레딧(자동화 쪽)을 canViewBeds24Credit 일 때만 그린다", () => {
    expect(read("src/app/mobile/ops/calendar/page.tsx")).toMatch(/canViewBeds24Credit\(session\)/);
  });
});

describe("마이그레이션 202612161101 — 덧붙이기만", () => {
  it("파일이 J3e(202612160101) 뒤 · J4(202612170101) 앞에 온다", () => {
    expect(existsSync(MIGRATION)).toBe(true);
    const name = MIGRATION.split("/").pop() ?? "";
    expect(name > "202612160101").toBe(true);
    expect(name < "202612170101").toBe(true);
  });

  const sql = existsSync(MIGRATION) ? readFileSync(MIGRATION, "utf8") : "";
  const code = sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .replace(/\s+/g, " ")
    .toLowerCase();

  it("한 트랜잭션 · lock_timeout", () => {
    expect(code.trim().startsWith("begin;")).toBe(true);
    expect(code).toContain("set local lock_timeout");
    expect(code.trim().endsWith("commit;")).toBe(true);
  });

  it("capability_tiers 에 어드민 · 매니저 두 줄만, on conflict do nothing", () => {
    const block = sql.slice(sql.indexOf("-- >>> capability_tiers additions"), sql.indexOf("-- <<< capability_tiers additions"));
    const rows = [...block.matchAll(/\('([a-z_.]+)', '([a-z_]+)'::public\.org_tier\)/g)].map((m) => `${m[1]}@${m[2]}`);
    expect(rows.sort()).toEqual(["ops_calendar.view@admin", "ops_calendar.view@manager"]);
    expect(code).toMatch(/insert into public\.capability_tiers \(capability, tier\) values [^;]* on conflict \(capability, tier\) do nothing;/);
  });

  it("옛 레지스트리(capability_policies · capability_roles)에도 등록, 지우기 · 비우기 없음", () => {
    expect(code).toMatch(/insert into public\.capability_policies [^;]*'ops_calendar\.view'[^;]* on conflict \(capability\) do nothing;/);
    expect(code).toMatch(/insert into public\.capability_roles [^;]*'ops_calendar\.view'[^;]* on conflict \(capability, role\) do nothing;/);
    expect(code).not.toMatch(/\bdelete from\b|\btruncate\b|\bdrop table\b|\bdrop function\b|\bupdate public\./);
  });

  it("판매 캘린더 기록 표 3개에 보기 키 select 정책을 더한다(기존 ops_admin 정책은 그대로)", () => {
    for (const table of ["beds24_price_jobs", "price_change_logs", "beds24_block_logs"]) {
      expect(code, table).toMatch(
        new RegExp(
          `create policy "sales calendar viewers can read organization [a-z ]+" on public\\.${table} for select to authenticated using \\( organization_id = any \\(\\(select public\\.capability_organization_ids\\('ops_calendar\\.view'\\)\\)::uuid\\[\\]\\) \\);`,
        ),
      );
    }
    expect(code).not.toMatch(/drop policy if exists "ops admins/);
  });

  it("권한을 넓히는 grant 없음 · 코드에 한글 없음", () => {
    expect(code).not.toMatch(/\bgrant\b/);
    const outside = sql
      .split("\n")
      .map((line) => line.replace(/--.*$/, ""))
      .join("\n");
    expect(outside).not.toMatch(/[가-힣]/);
  });
});

describe("i18n — 키 이름 · 설명 세 언어", () => {
  it("ko · ja · en 에 ops_calendar.view 문구가 있다", async () => {
    const { getDictionary } = await import("@/lib/i18n");
    for (const locale of ["ko", "ja", "en"] as const) {
      const text = JSON.stringify(getDictionary(locale));
      expect(text, locale).toContain('"ops_calendar.view"');
    }
  });
});
