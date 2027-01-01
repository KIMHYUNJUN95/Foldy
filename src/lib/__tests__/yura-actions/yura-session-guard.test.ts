import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** 카드를 누른 뒤 회사를 바꿔도 원래 액션은 다른 회사의 세션을 받지 못한다 — 진짜 `getCurrentAppSession`. 문서 51c §3-3. */
const memo = vi.hoisted(() => new Map<unknown, unknown>());
const state = vi.hoisted(() => ({ org: "", reads: 0, user: "" as string | null }));
vi.mock("server-only", () => ({}));
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), // 진짜처럼 한 요청 안에서는 처음 값을 기억한다(요청이 끝나는 것은 memo.clear()).
  cache: <T,>(fn: () => T) => () => {
    if (!memo.has(fn)) memo.set(fn, fn());
    return memo.get(fn) as T;
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({ auth: { getClaims: async () => ((state.reads += 1), { data: state.user ? { claims: { sub: state.user } } : null, error: null }) } }),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/identity-rows", () => ({ getIdentityRows: async () => ({ memberships: [], platformAdminRole: null, profile: { id: state.user } }) }));
vi.mock("@/lib/app-api/session-core", () => ({ assembleAppSession: async () => ({ organization: { id: state.org }, user: { id: state.user } }) }));

import { runAsYuraAction, type YuraActionScope } from "@/lib/ai-yura/actions/action-context";
import { getCurrentAppSession } from "@/lib/session";

const scope = (): YuraActionScope => ({ card: { copy: "demo", proposed_at: "x" }, organizationId: "A", ref: "r", userId: "anna", via: "yura" });
beforeEach(() => {
  memo.clear();
  Object.assign(state, { org: "A", reads: 0, user: "anna" });
});

describe("유라 실행 중의 세션", () => {
  it("같은 회사 · 사람이면 준다 · 회사가 바뀌었거나 다른 사람이거나 로그아웃이면 주지 않는다", async () => {
    const same = scope();
    expect(await runAsYuraAction(same, getCurrentAppSession)).toMatchObject({ organization: { id: "A" } });
    expect(same).toMatchObject({ granted: true });
    const cases: Array<[Partial<typeof state>, string]> = [[{ org: "B" }, "company_changed"], [{ org: "A", user: "ben" }, "company_changed"], [{ user: null }, "no_permission"]];
    for (const [now, denied] of cases) {
      memo.clear();
      Object.assign(state, now);
      const own = scope();
      expect(await runAsYuraAction(own, getCurrentAppSession)).toBeNull();
      expect(own.denied).toBe(denied);
      expect(own.granted).toBeUndefined();
    }
  });

  it("한 요청 안에서 — 맥락 안에서 막혀도 맥락 밖의 세션은 정상이고, 앞서 읽어 둔 세션도 맥락 안에서는 막힌다", async () => {
    state.org = "B";
    expect(await runAsYuraAction(scope(), getCurrentAppSession)).toBeNull();
    expect(await getCurrentAppSession()).toMatchObject({ organization: { id: "B" } });
    expect(await runAsYuraAction(scope(), getCurrentAppSession)).toBeNull();
    expect(state.reads).toBe(1);
  });

  it("보통 요청은 그대로 — 어느 회사든 주고, 세션을 더 읽지 않는다", async () => {
    state.org = "B";
    expect(await getCurrentAppSession()).toMatchObject({ organization: { id: "B" } });
    expect(state.reads).toBe(1);
  });

  it("미들웨어는 세션 파일을 싣지 않는다(node:async_hooks 가 끌려오지 않게)", () => {
    expect(readFileSync(join(process.cwd(), "middleware.ts"), "utf8")).not.toMatch(/^import (?!type).*"@\/lib\/session"/m);
  });
});
