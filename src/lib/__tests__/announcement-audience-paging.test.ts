import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { loadAnnouncementAudienceMembers } from "@/lib/announcement-audience-server";

/**
 * 공지 받는 사람 읽기 — 1,000행 넘는 회사도 끝까지 읽는다(0-J J4 리뷰 L6). 가짜 클라이언트가 PostgREST 처럼 range 로 자른다.
 */
type Row = Record<string, unknown>;

function fakeClient(tables: Record<string, Row[]>) {
  const calls: { table: string; range: [number, number] | null; inCount: number | null }[] = [];
  const client = {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      const call = { table, range: null as [number, number] | null, inCount: null as number | null };
      calls.push(call);
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          rows = rows.filter((row) => row[column] === value);
          return builder;
        },
        in: (column: string, values: unknown[]) => {
          call.inCount = values.length;
          rows = rows.filter((row) => values.includes(row[column]));
          return builder;
        },
        order: (column: string) => {
          rows.sort((a, b) => String(a[column]).localeCompare(String(b[column])));
          return builder;
        },
        range: (from: number, to: number) => {
          call.range = [from, to];
          return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
        },
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
      };
      return builder;
    },
  };
  return { client: client as never, calls };
}

const ORG = "org-1";
function members(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    organization_id: ORG,
    status: "active",
    user_id: `u${String(i).padStart(5, "0")}`,
    tier: "staff",
    team_id: null,
  }));
}

describe("loadAnnouncementAudienceMembers — 페이지 나눠 읽기", () => {
  it("활성 멤버 2,345명을 1,000행씩 끝까지 읽는다", async () => {
    const { client, calls } = fakeClient({
      organizations: [{ id: ORG, timezone: "Asia/Tokyo" }],
      memberships: members(2345),
      employment_type_history: [],
    });
    const result = await loadAnnouncementAudienceMembers(client, ORG, { now: new Date("2026-12-11T00:00:00Z") });
    expect(result).toHaveLength(2345);
    expect(new Set(result.map((member) => member.userId)).size).toBe(2345);
    expect(calls.filter((call) => call.table === "memberships").map((call) => call.range)).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
    // 이력이 없으면 모두 정직원(J6c — 옛 역할로 정하지 않는다). 받는 사람 미리보기 수도 이 값으로 센다.
    expect(result.every((member) => member.employmentType === "salaried")).toBe(true);
  });

  it("사람 목록이 길면 `.in` 을 200명씩 나눠 묻고, 이력은 회사 전체로 읽는다", async () => {
    const all = members(450);
    const { client, calls } = fakeClient({
      organizations: [{ id: ORG, timezone: "Asia/Tokyo" }],
      memberships: all,
      employment_type_history: [],
    });
    const result = await loadAnnouncementAudienceMembers(client, ORG, { userIds: all.map((row) => String(row.user_id)) });
    expect(result).toHaveLength(450);
    expect(calls.filter((call) => call.table === "memberships").map((call) => call.inCount)).toEqual([200, 200, 50]);
    expect(calls.filter((call) => call.table === "employment_type_history").every((call) => call.inCount === null)).toBe(true);
  });

  it("이력이 있는 사람만 시급 — 미리보기 수(시급 대상)는 이력 줄로만 정해진다", async () => {
    const all = members(4);
    const { client } = fakeClient({
      organizations: [{ id: ORG, timezone: "Asia/Tokyo" }],
      memberships: all,
      employment_type_history: [
        { organization_id: ORG, user_id: "u00001", employment_type: "hourly", effective_from: "2026-01-01", effective_to: null },
      ],
    });
    const result = await loadAnnouncementAudienceMembers(client, ORG, { now: new Date("2026-12-11T00:00:00Z") });
    expect(result.filter((member) => member.employmentType === "hourly").map((member) => member.userId)).toEqual(["u00001"]);
  });
});
