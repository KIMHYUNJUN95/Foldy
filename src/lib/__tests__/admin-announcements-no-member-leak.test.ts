import { describe, expect, it, vi } from "vitest";

/**
 * 0-J J4 리뷰 M2 — 공지 콘솔 데이터(클라이언트로 직렬화되는 값)에 다른 멤버의 고용 형태 · 단계 · 팀이 들어가지 않는다.
 * 「받는 사람 n명」은 서버가 센 숫자 표(`recipientCountsByOrg` · 공지마다 `recipientCounts`)로만 간다.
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
import { announcementTargetFromPicker, announcementTargetKey } from "@/lib/announcement-target";

describe("getAdminAnnouncements — 멤버 정보 없이 숫자만", () => {
  it("직렬화된 데이터에 고용 형태 · 단계 · 팀 · 다른 멤버 id 가 없다", async () => {
    const data = await getAdminAnnouncements({
      user: { id: ME, name: "Me", role: "owner" },
      organization: { id: ORG },
    } as never);
    expect(data.loadError).toBe(false);
    expect(data.announcements).toHaveLength(1);
    // 숫자 표의 열쇠(대상 모양 — 「roles|staff|hourly|」)는 고를 수 있는 대상이라 빼고 본다. 값은 모두 숫자.
    const json = JSON.stringify(data, (key, value) =>
      key === "recipientCounts" || key === "recipientCountsByOrg" ? "<counts>" : value,
    );
    for (const leak of ["employmentType", "employment_type", "hourly", "salaried", "tier", "teamId", "team-secret", "user-other", "authorAudience", "audienceGroups", "myAudience"]) {
      expect(json, leak).not.toContain(leak);
    }
    const countsJson = JSON.stringify([data.recipientCountsByOrg, data.announcements[0].recipientCounts]);
    expect(countsJson).not.toContain("team-secret");
    expect(countsJson).not.toContain("user-");
    // 숫자 표 — 새 공지(나 = 쓴 사람 뺌)와 이 공지(쓴 사람 = 시급 스태프 뺌).
    const hourlyKey = announcementTargetKey(announcementTargetFromPicker("roles", ["part_time_staff"]));
    expect(data.recipientCountsByOrg[ORG][hourlyKey]).toBe(1);
    expect(data.announcements[0].recipientCounts[hourlyKey]).toBe(0);
    expect(data.announcements[0].recipientCounts[announcementTargetKey(announcementTargetFromPicker("everyone", []))]).toBe(2);
    for (const counts of [data.recipientCountsByOrg[ORG], data.announcements[0].recipientCounts]) {
      expect(Object.values(counts).every((value) => Number.isInteger(value))).toBe(true);
    }
  });
});
