import { beforeEach, describe, expect, it, vi } from "vitest";

// 건물 카탈로그 — 회사 id 가 uuid 가 아니면(플랫폼 관리자 "platform") DB 를 읽지 않는다(0-D ② 독립 검사, 22P02 + 오류 로그 방지).
vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("next/cache", () => ({
  revalidateTag: vi.fn(),
  unstable_cache: (fn: () => unknown) => fn,
}));

const from = vi.fn();
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ from }) }));

function rowsQuery(rows: unknown[]) {
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = () => q;
  q.order = () => q;
  q.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null });
  return q;
}

import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { EMPTY_BUILDING_CATALOG } from "@/lib/buildings/catalog-model";

describe("getOrgBuildingCatalog — 회사 id 확인", () => {
  beforeEach(() => {
    from.mockReset();
    from.mockImplementation(() => rowsQuery([]));
  });

  it.each(["platform", "not-a-uuid", "   ", "", null, undefined])("%s → 읽지 않고 빈 카탈로그", async (id) => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(getOrgBuildingCatalog(id as string | null | undefined)).resolves.toBe(EMPTY_BUILDING_CATALOG);
    expect(from).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("uuid 는 읽는다(빈 회사면 빈 카탈로그)", async () => {
    await expect(getOrgBuildingCatalog("00000000-0000-4000-8000-000000000001")).resolves.toBe(EMPTY_BUILDING_CATALOG);
    expect(from).toHaveBeenCalledWith("buildings");
  });
});
