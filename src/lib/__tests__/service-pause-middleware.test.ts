import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  active: false,
  userId: null as string | null,
  operator: false,
  rpcCalls: 0,
  rpcError: false,
  refreshed: false,
}));

vi.mock("@/lib/service-pause/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/service-pause/core")>();
  return {
    ...actual,
    getServicePauseState: async () => ({
      ...actual.SERVICE_PAUSE_OFF,
      active: state.active,
      endsAt: null,
    }),
  };
});

vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, opts: { cookies: { setAll: (c: unknown[]) => void } }) => ({
    auth: {
      getClaims: async () => {
        if (state.refreshed) opts.cookies.setAll([{ name: "sb-test-auth-token", value: "new", options: { path: "/" } }]);
        return { data: state.userId ? { claims: { sub: state.userId } } : null };
      },
    },
    rpc: async () => {
      state.rpcCalls += 1;
      return state.rpcError ? { data: null, error: { code: "PGRST000" } } : { data: state.operator, error: null };
    },
  }),
}));

import { middleware } from "../../../middleware";

function req(path: string, init: { method?: string; headers?: Record<string, string> } = {}) {
  return new NextRequest(new URL(path, "https://foldy.test"), { method: init.method ?? "GET", headers: init.headers });
}

let uid = 0;
beforeEach(() => {
  state.active = false;
  state.userId = null;
  state.operator = false;
  state.rpcCalls = 0;
  state.rpcError = false;
  state.refreshed = false;
  uid += 1;
});

describe("미들웨어 — 서비스 점검", () => {
  it("꺼져 있으면 지나간다", async () => {
    const res = await middleware(req("/api/client-errors", { method: "POST" }));
    expect(res.status).toBe(200);
  });

  it("켜져 있으면 화면은 주소 그대로 /service-pause 로 rewrite(상태값 없음 → 200) · no-store · Retry-After", async () => {
    state.active = true;
    const res = await middleware(req("/admin/calendar?x=1"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-rewrite")).toBe("https://foldy.test/service-pause");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("retry-after")).toBe("300");
  });

  it("API · 서버 액션은 503 JSON service_paused", async () => {
    state.active = true;
    for (const r of [req("/api/client-errors", { method: "POST" }), req("/mobile", { method: "POST", headers: { "Next-Action": "abc" } })]) {
      const res = await middleware(r);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "service_paused" });
    }
  });

  it("면제 주소(웹훅 · 크론 · 로그인 · 상태 API)는 켜져 있어도 지나간다", async () => {
    state.active = true;
    for (const path of ["/api/beds24/webhook", "/api/lost-found/purge", "/api/service-pause/status", "/service-pause"]) {
      const res = await middleware(req(path, { method: path.includes("webhook") ? "POST" : "GET" }));
      expect([path, res.status]).toEqual([path, 200]);
    }
    const login = await middleware(req("/auth/login"));
    expect(login.status).not.toBe(503);
  });

  it("운영자는 통과 · 운영자 판정은 사용자별로 캐시", async () => {
    state.active = true;
    state.userId = `op-${uid}`;
    state.operator = true;
    const first = await middleware(req("/api/client-errors", { method: "POST" }));
    const second = await middleware(req("/api/client-errors", { method: "POST" }));
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(state.rpcCalls).toBe(1);
  });

  it("로그인한 일반 사용자는 막힌다 · 갱신된 토큰 쿠키는 막는 응답에도 실린다", async () => {
    state.active = true;
    state.userId = `user-${uid}`;
    state.refreshed = true;
    const res = await middleware(req("/mobile"));
    expect(res.headers.get("x-middleware-rewrite")).toBe("https://foldy.test/service-pause");
    expect(res.cookies.get("sb-test-auth-token")?.value).toBe("new");
  });

  it("운영자 통과 때 갱신된 토큰 쿠키는 다음 단계 응답에 실린다", async () => {
    state.active = true;
    state.userId = `op2-${uid}`;
    state.operator = true;
    state.refreshed = true;
    const res = await middleware(req("/api/client-errors", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(res.cookies.get("sb-test-auth-token")?.value).toBe("new");
  });

  it("엉뚱한 주소로 온 Supabase 콜백(/?code=)은 막지 않고 /auth/callback 으로 보낸다", async () => {
    state.active = true;
    const res = await middleware(req("/?code=abc"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/auth/callback");
  });

  it("문서 이동 POST 는 점검 화면 rewrite, 서버 액션은 JSON", async () => {
    state.active = true;
    const nav = await middleware(req("/mobile/orders/share-target", { method: "POST", headers: { "Sec-Fetch-Mode": "navigate" } }));
    expect(nav.status).toBe(200);
    expect(nav.headers.get("x-middleware-rewrite")).toBe("https://foldy.test/service-pause");
  });

  it("multipart 문서 이동 POST 는 303 /service-pause(no-store · Retry-After), rewrite 하지 않는다", async () => {
    state.active = true;
    const res = await middleware(
      req("/mobile/orders/share-target?x=1", {
        method: "POST",
        headers: { "Sec-Fetch-Mode": "navigate", "Content-Type": "multipart/form-data; boundary=----x" },
      }),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://foldy.test/service-pause");
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("retry-after")).toBe("300");
  });

  it("운영자 판정 RPC 오류 — /ops 만 통과(서버 · RLS 가 다시 확인), 다른 주소는 막는다 · 오류는 캐시 안 함", async () => {
    state.active = true;
    state.userId = `err-${uid}`;
    state.rpcError = true;
    const ops = await middleware(req("/ops/service-pause", { method: "POST", headers: { "Next-Action": "a" } }));
    expect(ops.status).toBe(200);
    expect(ops.headers.get("x-middleware-rewrite")).toBeNull();
    const admin = await middleware(req("/admin"));
    expect(admin.headers.get("x-middleware-rewrite")).toBe("https://foldy.test/service-pause");
    expect(state.rpcCalls).toBe(2);
  });
});

describe("로그인이 만료된 보호 화면", () => {
  const path = "/mobile/orders/new?error=save_failed&view=blocked&item=1&item=2";

  it.each(["GET", "HEAD", "POST", "PUT", "DELETE"])("%s 요청은 원래 주소만 next로 전달한다", async (method) => {
    const res = await middleware(req(path, { method }));
    expect(res.status).toBe(["GET", "HEAD"].includes(method) ? 307 : 303);
    const url = new URL(res.headers.get("location")!);
    expect(url.pathname).toBe("/auth/login");
    expect([...url.searchParams]).toEqual([["next", path]]);
  });

  it("서버 액션은 로그인 HTML을 응답으로 읽지 않고 로그인 화면으로 이동한다", async () => {
    const res = await middleware(req(path, { method: "POST", headers: { "next-action": "test" } }));
    expect(res.status).toBe(303);
    expect(res.headers.has("location")).toBe(false);
    expect(res.headers.get("x-action-redirect")).toBe(
      "/auth/login?next=" + encodeURIComponent(path) + ";replace",
    );
  });
});
