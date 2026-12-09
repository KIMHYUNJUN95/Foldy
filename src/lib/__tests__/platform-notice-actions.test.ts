import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  user: { id: "11111111-1111-4111-8111-111111111111" } as { id: string } | null,
  role: "owner" as string | null,
  dbError: null as { code: string } | null,
  rows: 1,
  inserted: [] as unknown[],
  updated: [] as unknown[],
  deleted: 0,
}));

function chain(kind: "insert" | "update" | "delete") {
  const result = () => ({
    data: state.dbError || (kind !== "insert" && state.rows === 0) ? null : { id: "22222222-2222-4222-8222-222222222222" },
    error: state.dbError,
  });
  const q: Record<string, unknown> = {};
  q.eq = () => q;
  q.select = () => q;
  q.single = async () => result();
  q.maybeSingle = async () => result();
  return q;
}

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: () => ({
      insert: (v: unknown) => {
        state.inserted.push(v);
        return chain("insert");
      },
      update: (v: unknown) => {
        state.updated.push(v);
        return chain("update");
      },
      delete: () => {
        state.deleted += 1;
        return chain("delete");
      },
    }),
  }),
}));
vi.mock("@/lib/identity-rows", () => ({ getIdentityRows: async () => ({ platformAdminRole: state.role }) }));

import { createPlatformNotice, deletePlatformNotice, updatePlatformNotice } from "@/app/ops/notice-actions";

const input = {
  titleKo: "점검",
  titleJa: "メンテ",
  titleEn: "Maintenance",
  bodyKo: "내용",
  bodyJa: "内容",
  bodyEn: "Details",
  severity: "info",
  startsAt: "2026-12-11T00:00:00Z",
  endsAt: "2026-12-12T00:00:00Z",
};
const ID = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  state.user = { id: "11111111-1111-4111-8111-111111111111" };
  state.role = "owner";
  state.dbError = null;
  state.rows = 1;
  state.inserted = [];
  state.updated = [];
  state.deleted = 0;
});

describe("Foldy 안내 쓰기 액션", () => {
  it("운영자가 아니면 모두 forbidden — DB 를 건드리지 않는다", async () => {
    state.role = null;
    expect(await createPlatformNotice(input)).toEqual({ ok: false, error: "forbidden" });
    expect(await updatePlatformNotice(ID, input)).toEqual({ ok: false, error: "forbidden" });
    expect(await deletePlatformNotice(ID)).toEqual({ ok: false, error: "forbidden" });
    expect(state.inserted).toHaveLength(0);
    expect(state.updated).toHaveLength(0);
    expect(state.deleted).toBe(0);
  });

  it("로그인 안 됨 → forbidden", async () => {
    state.user = null;
    expect(await createPlatformNotice(input)).toEqual({ ok: false, error: "forbidden" });
  });

  it("운영자는 만들고 · 고치고 · 지운다(created_by = 본인)", async () => {
    expect(await createPlatformNotice(input)).toEqual({ ok: true, id: ID });
    expect(state.inserted[0]).toMatchObject({ created_by: "11111111-1111-4111-8111-111111111111", title_ja: "メンテ", severity: "info" });
    expect(await updatePlatformNotice(ID, input)).toEqual({ ok: true, id: ID });
    expect(await deletePlatformNotice(ID)).toEqual({ ok: true, id: ID });
  });

  it("잘못된 입력은 거절 — 쓰기 없음", async () => {
    expect(await createPlatformNotice({ ...input, titleEn: "" })).toEqual({ ok: false, error: "missing_text" });
    expect(await createPlatformNotice({ ...input, bodyKo: "\n\n\t" })).toEqual({ ok: false, error: "missing_text" });
    expect(await createPlatformNotice({ ...input, titleJa: "\u3000\u3000" })).toEqual({ ok: false, error: "missing_text" });
    expect(await updatePlatformNotice(ID, { ...input, titleEn: "\u3000" })).toEqual({ ok: false, error: "missing_text" });
    expect(await createPlatformNotice({ ...input, severity: "x" })).toEqual({ ok: false, error: "bad_severity" });
    expect(await createPlatformNotice({ ...input, endsAt: input.startsAt })).toEqual({ ok: false, error: "bad_range" });
    expect(await updatePlatformNotice(ID, { ...input, startsAt: "zzz" })).toEqual({ ok: false, error: "bad_dates" });
    expect(state.inserted).toHaveLength(0);
    expect(state.updated).toHaveLength(0);
  });

  it("id 모양이 이상하거나 줄이 없으면 not_found", async () => {
    expect(await updatePlatformNotice("nope", input)).toEqual({ ok: false, error: "not_found" });
    expect(await deletePlatformNotice("nope")).toEqual({ ok: false, error: "not_found" });
    state.rows = 0;
    expect(await updatePlatformNotice(ID, input)).toEqual({ ok: false, error: "not_found" });
    expect(await deletePlatformNotice(ID)).toEqual({ ok: false, error: "not_found" });
  });

  it("DB 가 막으면(42501) forbidden · 그 밖의 오류는 failed", async () => {
    state.dbError = { code: "42501" };
    expect(await createPlatformNotice(input)).toEqual({ ok: false, error: "forbidden" });
    state.dbError = { code: "XX000" };
    expect(await deletePlatformNotice(ID)).toEqual({ ok: false, error: "failed" });
  });
});
