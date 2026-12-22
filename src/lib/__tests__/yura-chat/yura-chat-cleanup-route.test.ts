import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/** 「유라에게 묻기」 결정 B — 빠진 사람의 대화를 30일 뒤 지우는 정리 작업(매일). 인증은 다른 크론과 같다(CRON_SECRET). */

const state = vi.hoisted(() => ({
  calls: [] as Array<{ name: string; args: unknown }>,
  result: { data: { cleared: 1, deleted: 2, marked: 3 } as unknown, error: null as unknown },
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    rpc: async (name: string, args: unknown) => {
      state.calls.push({ args, name });
      return state.result;
    },
  }),
}));

import { GET, POST } from "@/app/api/cron/yura-cleanup/route";

const CRON = "test-cron-secret";
const call = (handler: typeof GET, token?: string) =>
  handler(new NextRequest("http://localhost/api/cron/yura-cleanup", { headers: token ? { authorization: `Bearer ${token}` } : {}, method: handler === GET ? "GET" : "POST" }));

beforeEach(() => {
  state.calls = [];
  state.result = { data: { cleared: 1, deleted: 2, marked: 3 }, error: null };
  vi.stubEnv("CRON_SECRET", CRON);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("/api/cron/yura-cleanup", () => {
  it("CRON_SECRET 이 없으면 404, 값이 없거나 틀리면 403 — 정리를 돌리지 않는다", async () => {
    expect((await call(POST)).status).toBe(403);
    expect((await call(POST, "wrong")).status).toBe(403);
    vi.stubEnv("CRON_SECRET", "");
    expect((await call(POST, CRON)).status).toBe(404);
    expect(state.calls).toEqual([]);
  });

  it.each([["GET", GET], ["POST", POST]])("%s — 맞는 값이면 정리 함수를 한 번 부르고 건수를 돌려준다", async (_name, handler) => {
    const response = await call(handler, CRON);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ cleared: 1, deleted: 2, marked: 3, ok: true });
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0].name).toBe("yura_cleanup_orphans");
    // 보관 일수는 DB 함수 기본값(30일) — 라우트가 다른 값을 넘기지 않는다.
    expect(state.calls[0].args).toEqual({});
  });

  it("함수가 실패하면 500 — 오류 본문은 응답에 싣지 않는다", async () => {
    state.result = { data: null, error: { code: "57014", message: "secret detail" } };
    const response = await call(POST, CRON);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "cleanup_failed", ok: false });
  });

  it("vercel.json 에 하루 한 번 일정이 있다", () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: Array<{ path: string; schedule: string }> };
    const cron = config.crons.find((item) => item.path === "/api/cron/yura-cleanup");
    expect(cron?.schedule).toMatch(/^\d+ \d+ \* \* \*$/);
  });
});
