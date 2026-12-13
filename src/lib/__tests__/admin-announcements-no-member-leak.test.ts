import { describe, expect, it, vi } from "vitest";

/**
 * 0-J J4 리뷰 M2 — 공지 콘솔 데이터(클라이언트로 직렬화되는 값)에 다른 멤버의 고용 형태 · 단계 · 팀이 들어가지 않는다.
 * J5 ⑤ — 「받는 사람 n명」은 작성 창이 서버 액션(RPC `count_announcement_recipients`)으로 그때그때 센다.
 * 콘솔 데이터에는 공지 자신의 대상(단계 · 고용 형태 · 팀 id) · 대상 글자 · 회사 팀 이름 목록만 간다.
 */
const ORG = "org-1";
const ME = "user-admin";
const tables: Record<string, Record<string, unknown>[]> = {
  memberships: [{ organization_id: ORG, user_id: ME, role: "owner", status: "active" }],
  organizations: [{ id: ORG, name: "Org", created_at: "2026-01-01" }],
  announcements: [
    {
      id: "ann-1", organization_id: ORG, title: "t", content: "c", created_by_user_id: "user-writer",
      target_scope: "roles", target_roles: ["part_time_staff"], target_tiers: ["staff"], target_employment_types: ["hourly"],
      target_team_ids: [], status: "published", is_important: false, is_pinned: false, show_popup_on_app_open: false,
      popup_until: null, allow_comments: false, image_urls: [], published_at: "2026-12-01T00:00:00Z", archived_at: null,
      created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
    },
  ],
  profiles: [{ id: "user-writer", name: "Writer" }],
  teams: [{ id: "team-secret", organization_id: ORG, name: "Housekeeping", kind: "field", default_kind: null, name_is_default: false, sort_order: 0 }],
  announcement_reads: [],
  announcement_popup_dismissals: [],
};

function builder(table: string) {
  let rows = [...(tables[table] ?? [])];
  const b = {
    select: () => b,
    eq: (column: string, value: unknown) => {
      rows = rows.filter((row) => row[column] === value);
      return b;
    },
    in: (column: string, values: unknown[]) => {
      rows = rows.filter((row) => values.includes(row[column]));
      return b;
    },
    order: () => b,
    range: () => Promise.resolve({ data: rows, error: null }),
    maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
    then: (resolve: (value: { data: unknown; error: null }) => unknown) => resolve({ data: rows, error: null }),
  };
  return b;
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ from: builder }) }));
vi.mock("@/lib/capabilities-server", () => ({
  memberCapabilities: async () => ["admin_web.access", "announcement.create", "announcement.manage"],
}));
vi.mock("@/lib/announcement-audience-server", () => ({
  loadAnnouncementAudienceMembers: async () => [
    { userId: ME, role: "owner", tier: "admin", employmentType: "salaried", teamId: null },
    { userId: "user-writer", role: "part_time_staff", tier: "staff", employmentType: "hourly", teamId: "team-secret" },
    { userId: "user-other", role: "staff", tier: "staff", employmentType: "salaried", teamId: "team-secret" },
  ],
}));

import { getAdminAnnouncements } from "@/lib/admin-announcements";

describe("getAdminAnnouncements — 멤버 정보 없이 숫자만", () => {
  it("직렬화된 데이터에 고용 형태 · 단계 · 팀 · 다른 멤버 id 가 없다", async () => {
    const data = await getAdminAnnouncements({
      user: { id: ME, name: "Me", role: "owner" },
      organization: { id: ORG },
    } as never);
    expect(data.loadError).toBe(false);
    expect(data.announcements).toHaveLength(1);
    // 공지 자신의 대상 칸(target*)은 고른 값이라 빼고 본다 — 나머지에 멤버 정보가 없어야 한다.
    const json = JSON.stringify(data, (key, value) =>
      key.startsWith("target") || key === "teams" ? "<target>" : value,
    );
    for (const leak of ["employmentType", "employment_type", "hourly", "salaried", "teamId", "team-secret", "user-other", "authorAudience", "audienceGroups", "myAudience", "recipientCounts"]) {
      expect(json, leak).not.toContain(leak);
    }
    // 팀 메뉴 = 이 회사 팀의 id · 이름뿐(멤버 없음).
    expect(data.teams).toEqual([{ id: "team-secret", label: "Housekeeping" }]);
    expect(data.teamsOrganizationId).toBe(ORG);
    const ann = data.announcements[0];
    expect(ann.targetTiers).toEqual(["staff"]);
    expect(ann.targetEmploymentTypes).toEqual(["hourly"]);
    expect(typeof ann.targetText).toBe("string");
    expect(ann.targetText.length).toBeGreaterThan(0);
  });
});
