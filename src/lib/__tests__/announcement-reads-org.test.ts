/**
 * PMS 0-F 3단계 — 공지 읽음 · 팝업 닫기 조회는 호출부가 넘긴 조직으로만 읽는다(현재 세션을 다시 찾지 않음).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const filters = vi.hoisted(() => [] as string[]);

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({}) }));
vi.mock("@/lib/supabase/service", () => {
  const builder: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "gt"]) {
    builder[m] = (...args: unknown[]) => {
      if (m !== "select") filters.push(`${m}:${String(args[0])}:${String(args[1])}`);
      return builder;
    };
  }
  builder.maybeSingle = async () => ({ data: null, error: null });
  builder.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
  return { getSupabaseServiceClient: () => ({ from: () => builder }) };
});

import { getAnnouncementReadAt, getPopupDismissals, getReadAnnouncementIds } from "@/lib/announcements";

const ORG = "org-a";

describe("공지 읽음 조회의 조직", () => {
  beforeEach(() => {
    filters.length = 0;
  });

  it("세 조회 모두 넘긴 조직으로 organization_id 조건을 건다", async () => {
    await getAnnouncementReadAt("a1", "u1", ORG);
    await getReadAnnouncementIds("u1", ["a1"], ORG);
    await getPopupDismissals("u1", ["a1"], ORG);
    expect(filters.filter((f) => f === `eq:organization_id:${ORG}`)).toHaveLength(3);
  });

  it("조직이 비면 읽지 않고 빈 결과", async () => {
    expect(await getAnnouncementReadAt("a1", "u1", "")).toBeNull();
    expect((await getReadAnnouncementIds("u1", ["a1"], "")).size).toBe(0);
    expect((await getPopupDismissals("u1", ["a1"], "")).size).toBe(0);
    expect(filters).toEqual([]);
  });
});
