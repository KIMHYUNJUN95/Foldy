import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { organizationRoles, type OrganizationRole } from "@/config/roles";
import {
  announcementAudience,
  announcementTargetCanonical,
  announcementTargetColumns,
  announcementTargetFromPicker,
  announcementTargetFromRoles,
  announcementTargetFromRow,
  isAnnouncementTarget,
  type AnnouncementAudienceMember,
} from "@/lib/announcement-target";

/**
 * 0-J J4 가드 (17f §5 「J4 결과」).
 * ① 마이그레이션 모양 · ② 살아 있는 RLS 정책 중 역할을 보는 것 = 0 (모든 마이그레이션을 차례로 다시 돌려 본 마지막 상태) ·
 * ③ 공지 대상(단계 · 고용 형태 · 팀) 판정 · ④ 옛 역할 → 새 대상 옮김 규칙의 TS ↔ SQL 짝(md5 — SQL 쪽은 scripts/dev/0j-j4-guard-sim.sql).
 */
const MIGRATION = "202612170101_j4_rls_capabilities.sql";
const DIR = "supabase/migrations";
const strip = (s: string) =>
  s
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");

describe("0-J J4 마이그레이션 모양", () => {
  const raw = readFileSync(`${DIR}/${MIGRATION}`, "utf8");
  const code = strip(raw).replace(/\s+/g, " ").toLowerCase();

  it("J4 마이그레이션 파일은 하나뿐이다", () => {
    expect(readdirSync(DIR).filter((f) => f.includes("_j4_"))).toEqual([MIGRATION]);
  });

  it("begin · commit 으로 묶고 lock_timeout 을 둔다", () => {
    expect(code).toMatch(/^\s*begin;/);
    expect(code.trim().endsWith("commit;")).toBe(true);
    expect(code).toContain("set local lock_timeout");
  });

  it("주석까지 영어 — 한글이 없다", () => {
    expect(raw).not.toMatch(/[가-힣]/);
  });

  it("security definer 함수는 모두 search_path = '' 이다", () => {
    const fns = code.split("create or replace function").slice(1);
    for (const fn of fns) {
      if (fn.includes("security definer")) expect(fn, fn.slice(0, 80)).toContain("set search_path = ''");
    }
  });

  it("새 TRUNCATE 권한을 주지 않는다", () => {
    expect(code).not.toMatch(/grant[^;]*truncate/);
  });

  it("회사 id(uuid 문자열)를 박지 않는다", () => {
    expect(code).not.toMatch(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/);
  });

  it("organizations 직접 수정 정책은 지운다(앱은 서비스 키로만 고친다)", () => {
    expect(code).toContain('drop policy if exists "owners can update organization" on public.organizations');
    expect(code).not.toMatch(/create policy "owners can update organization"/);
  });
});

/** 모든 마이그레이션의 create · drop · alter policy 를 차례로 다시 돌려 살아 있는 정책 본문을 만든다. */
function livePolicies(): Map<string, { file: string; body: string }> {
  const live = new Map<string, { file: string; body: string; cmd: string }>();
  const re =
    /\b(create|drop|alter)\s+policy\s+(?:if\s+exists\s+)?(?:"([^"]+)"|([A-Za-z0-9_]+))\s+on\s+((?:public|storage|realtime)\.)?"?([A-Za-z0-9_]+)"?/gi;
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = strip(readFileSync(`${DIR}/${file}`, "utf8"));
    for (const m of sql.matchAll(re)) {
      const key = `${(m[4] ?? "public.").slice(0, -1)}.${m[5]}|${m[2] ?? m[3]}`;
      const kind = m[1].toLowerCase();
      const body = sql.slice(m.index, sql.indexOf(";", m.index));
      if (kind === "drop") live.delete(key);
      else if (kind === "create") {
        const cmd = /\bfor\s+(select|insert|update|delete|all)\b/i.exec(body)?.[1]?.toLowerCase() ?? "all";
        live.set(key, { file, body, cmd });
      } else {
        const prev = live.get(key);
        const hasUsing = /\busing\b/i.test(body);
        const hasCheck = /\bwith\s+check\b/i.test(body);
        const replaces =
          (hasUsing && hasCheck) ||
          (hasUsing && (prev?.cmd === "select" || prev?.cmd === "delete")) ||
          (hasCheck && prev?.cmd === "insert");
        live.set(key, { file, cmd: prev?.cmd ?? "all", body: replaces ? body : `${prev?.body ?? ""} ${body}` });
      }
    }
  }
  return live;
}

/** 조직 역할을 보는 표현 — 멤버십 역할 칸 · 공지 대상 역할 · 역할 도우미. */
const ROLE_REF = /\.role\b|\brole\s*(=|in\b|<>)|target_roles|has_org_role|organization_role|request_image_folder_allows/i;

describe("살아 있는 RLS 정책 — 역할 직접 보기 0개", () => {
  const live = livePolicies();

  it("다시 돌려 본 정책 수가 그럴듯하다(파서가 정책을 놓치지 않음)", () => {
    expect(live.size).toBeGreaterThan(180);
  });

  it("역할을 보는 정책이 없다", () => {
    const hits = [...live].filter(([, v]) => ROLE_REF.test(v.body)).map(([k, v]) => `${k} (${v.file})`);
    expect(hits).toEqual([]);
  });

  it("동적으로 만드는 정책(format)에도 역할이 없다", () => {
    for (const file of readdirSync(DIR).filter((f) => f.endsWith(".sql"))) {
      const sql = strip(readFileSync(`${DIR}/${file}`, "utf8"));
      for (const m of sql.matchAll(/format\(\s*'[^']*create policy[^;]*/gi)) {
        expect(ROLE_REF.test(m[0]), `${file}: ${m[0].slice(0, 80)}`).toBe(false);
      }
    }
  });

  it("공지 정책 여섯 개는 is_announcement_target 을 쓴다", () => {
    for (const key of [
      "public.announcements|members can read announcements",
      "public.announcement_comments|members can read visible announcement comments",
      "public.announcement_comments|targeted members can create announcement comments",
      "public.announcement_popup_dismissals|users can insert their own popup dismissals",
      "public.announcement_popup_dismissals|users can update their own popup dismissals",
      "public.announcement_reads|users can insert their own announcement reads",
    ]) {
      expect(live.get(key)?.body ?? "", key).toMatch(/is_announcement_target/);
    }
  });

  it("요청 사진 정책 두 개는 역할 없는 폴더 판정을 쓴다", () => {
    for (const key of [
      "storage.objects|org members can upload request images",
      "storage.objects|org members can delete request images",
    ]) {
      expect(live.get(key)?.body ?? "", key).toMatch(/request_image_folder_open\(/);
    }
  });

  it("organizations 수정 정책은 살아 있지 않다", () => {
    expect(live.has("public.organizations|owners can update organization")).toBe(false);
  });
});

// ── 공지 대상 ────────────────────────────────────────────────────────────────
const m = (userId: string, tier: AnnouncementAudienceMember["tier"], employmentType: AnnouncementAudienceMember["employmentType"], teamId: string | null = null): AnnouncementAudienceMember => ({
  userId,
  tier,
  employmentType,
  teamId,
});

describe("옛 역할 → 새 대상 옮김 규칙", () => {
  it("단계는 역할의 기본 단계를 모은다", () => {
    expect(announcementTargetFromRoles(["owner", "office_admin"])).toEqual({ tiers: ["admin"], employmentTypes: [], teamIds: [] });
    expect(announcementTargetFromRoles(["cs_staff", "owner"])).toEqual({ tiers: ["admin", "manager"], employmentTypes: [], teamIds: [] });
  });

  it("스태프 단계만 · 아르바이트만 → 시급", () => {
    expect(announcementTargetFromRoles(["part_time_staff"])).toEqual({ tiers: ["staff"], employmentTypes: ["hourly"], teamIds: [] });
  });

  it("스태프 단계만 · 직원만 → 시급 아님", () => {
    expect(announcementTargetFromRoles(["staff"])).toEqual({ tiers: ["staff"], employmentTypes: ["salaried"], teamIds: [] });
  });

  it("스태프 단계 두 역할 모두 → 고용 형태 제한 없음", () => {
    expect(announcementTargetFromRoles(["staff", "part_time_staff"])).toEqual({ tiers: ["staff"], employmentTypes: [], teamIds: [] });
  });

  it("다른 단계가 섞이면 고용 형태 제한 없음", () => {
    expect(announcementTargetFromRoles(["owner", "part_time_staff"])).toEqual({ tiers: ["admin", "staff"], employmentTypes: [], teamIds: [] });
  });

  it("빈 목록 · 모르는 값은 빈 대상", () => {
    expect(announcementTargetFromRoles([])).toEqual({ tiers: [], employmentTypes: [], teamIds: [] });
    expect(announcementTargetFromRoles(["nope" as OrganizationRole])).toEqual({ tiers: [], employmentTypes: [], teamIds: [] });
  });

  it("127가지 역할 조합 전체의 규칙 지문이 SQL 쪽과 같다(guard-sim 이 같은 md5 를 확인)", () => {
    expect(organizationRoles.length).toBe(7);
    const md5 = createHash("md5").update(announcementTargetCanonical()).digest("hex");
    expect(md5).toBe(J4_ROLE_MAPPING_MD5);
  });
});

describe("작성 창 저장 — 역할 칩(모양 그대로) → 새 대상 칸 + 옛 target_roles 같이(J6 까지)", () => {
  it("전체 = 세 칸 · 역할 모두 비움(고른 칩이 남아 있어도)", () => {
    const target = announcementTargetFromPicker("everyone", ["owner"]);
    expect(target).toEqual({ scope: "everyone", tiers: [], employmentTypes: [], teamIds: [] });
    expect(announcementTargetColumns(target, ["owner"])).toEqual({
      target_scope: "everyone",
      target_roles: [],
      target_tiers: [],
      target_employment_types: [],
      target_team_ids: [],
    });
  });

  it("고른 사람 = 옮김 규칙 그대로 + 옛 역할도 저장(옛 앱 · 되돌리기용)", () => {
    const target = announcementTargetFromPicker("roles", ["part_time_staff"]);
    expect(target).toEqual({ scope: "roles", tiers: ["staff"], employmentTypes: ["hourly"], teamIds: [] });
    expect(announcementTargetColumns(target, ["part_time_staff"])).toEqual({
      target_scope: "roles",
      target_roles: ["part_time_staff"],
      target_tiers: ["staff"],
      target_employment_types: ["hourly"],
      target_team_ids: [],
    });
  });
});

/** SQL `announcement_target_*_from_roles` 와 같은 지문 — scripts/dev/0j-j4-guard-sim.sql 도 이 값을 확인한다. */
const J4_ROLE_MAPPING_MD5 = "748a75387b063122968cbccf9a02af1a";

describe("공지 대상 판정 — 한 칸 안은 OR, 칸끼리는 AND", () => {
  const everyone = announcementTargetFromRow({ target_scope: "everyone", target_tiers: [], target_employment_types: [], target_team_ids: [] });
  const t = (tiers: string[], emp: string[], teams: string[]) =>
    announcementTargetFromRow({ target_scope: "roles", target_tiers: tiers, target_employment_types: emp, target_team_ids: teams });

  it("전체 대상은 멤버면 된다 · 멤버 아님은 안 된다", () => {
    expect(isAnnouncementTarget(everyone, m("a", "staff", "hourly"))).toBe(true);
    expect(isAnnouncementTarget(everyone, null)).toBe(false);
  });

  it("단계 칸 안은 OR", () => {
    const target = t(["admin", "manager"], [], []);
    expect(isAnnouncementTarget(target, m("a", "admin", "salaried"))).toBe(true);
    expect(isAnnouncementTarget(target, m("b", "manager", "salaried"))).toBe(true);
    expect(isAnnouncementTarget(target, m("c", "staff", "salaried"))).toBe(false);
  });

  it("칸끼리는 AND — 단계 + 고용 형태 + 팀", () => {
    const target = t(["staff"], ["hourly"], ["team-1"]);
    expect(isAnnouncementTarget(target, m("a", "staff", "hourly", "team-1"))).toBe(true);
    expect(isAnnouncementTarget(target, m("b", "staff", "salaried", "team-1"))).toBe(false);
    expect(isAnnouncementTarget(target, m("c", "staff", "hourly", "team-2"))).toBe(false);
    expect(isAnnouncementTarget(target, m("d", "staff", "hourly", null))).toBe(false);
  });

  it("빈 칸은 제한 없음 — 팀만 고르면 그 팀 전원", () => {
    const target = t([], [], ["team-1"]);
    expect(isAnnouncementTarget(target, m("a", "admin", "salaried", "team-1"))).toBe(true);
    expect(isAnnouncementTarget(target, m("b", "admin", "salaried", "team-2"))).toBe(false);
  });

  it("대상 칸이 모두 비면(잘못된 줄) 아무도 아니다", () => {
    expect(isAnnouncementTarget(t([], [], []), m("a", "admin", "salaried"))).toBe(false);
  });

  it("모르는 값은 버린다", () => {
    const target = t(["boss"], ["contract"], []);
    expect(target.tiers).toEqual([]);
    expect(target.employmentTypes).toEqual([]);
  });

  it("받는 사람 목록 — 쓴 사람은 뺀다", () => {
    const members = [m("me", "admin", "salaried"), m("x", "admin", "salaried"), m("y", "staff", "hourly")];
    expect(announcementAudience(t(["admin"], [], []), members, "me").map((u) => u.userId)).toEqual(["x"]);
    expect(announcementAudience(everyone, members, "me").map((u) => u.userId)).toEqual(["x", "y"]);
    expect(announcementAudience(everyone, members, null).map((u) => u.userId)).toEqual(["me", "x", "y"]);
  });
});
