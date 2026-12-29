import { readdirSync } from "node:fs";
import { join } from "node:path";

import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { isSupportModeSecretPath, supportSessionRequestAllowed, SUPPORT_MODE_COOKIE, SUPPORT_MODE_SECRET_PATH_PREFIXES } from "@/lib/support-mode";
import { middleware } from "../../../middleware";

/** 지원 보기 — 기록 주소와 실제로 열리는 주소가 달라질 수 있는 「변장 주소」는 자료를 주기 전에 막는다(문서 14 「지원 보기」 ③). */

const ID = "c1210000-0000-4000-8000-0000000000c1";
const ORIGIN = "http://localhost:3000";
const allowed = (pathname: string) => supportSessionRequestAllowed({ method: "GET", pathname });

const DISGUISED = [
  "/%6Dobile/messages",
  "/%61dmin/users",
  "/%6Dobile",
  "/mobile%2Fmessages",
  "/admin%2Fops%2Fcalendar",
  "/admin/ops%2Fcalendar",
  `/mobile/messages%2F${ID}`,
  `/mobile/tasks/%7B${ID}%7D`,
  `/mobile/tasks/{${ID}}`,
  `/mobile/tasks/%20${ID}`,
  "/mobile/messages/%ED%95%9C",
  "/mobile/messages/a%252Db",
  "/mobile/messages/a%3Fb",
  "/mobile/messages/%ZZ",
  `/mobile/messages/${"x".repeat(300)}`,
];

/** src/app 의 실제 화면 주소 전부 — 동적 칸은 uuid 로 채운다. */
function screenPaths(): string[] {
  const out: string[] = [];
  const walk = (dir: string, path: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name), /^\(.*\)$/.test(entry.name) ? path : `${path}/${entry.name.replace(/^\[.*\]$/, ID)}`);
      else if (entry.name === "page.tsx") out.push(path || "/");
    }
  };
  walk(join(process.cwd(), "src/app"), "");
  return out;
}
const isSecret = (path: string) => SUPPORT_MODE_SECRET_PATH_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

function request(path: string, support: boolean) {
  const cookie = `${SUPPORT_MODE_COOKIE}=v1.11111111-1111-4111-8111-111111111111.33333333-3333-4333-8333-333333333333.${Math.floor(Date.now() / 1000) + 3600}`;
  return new NextRequest(`${ORIGIN}${path}`, { headers: { "user-agent": "Mozilla/5.0 (Macintosh)", ...(support ? { cookie } : {}) } });
}

beforeAll(() => {
  // 세션 쿠키가 없어 Supabase 로 나가는 요청은 없다 — 클라이언트를 만들 값만 있으면 된다.
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:1");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("null", { status: 200, headers: { "content-type": "application/json" } })));
  return () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  };
});

describe("변장 주소 막기", () => {
  it.each(DISGUISED)("%s — 미들웨어는 표면 첫 화면으로, 세션은 지원 세션을 안 준다", async (path) => {
    expect(allowed(path)).toBe(false);
    const res = await middleware(request(path, true));
    expect(res.status).toBe(303);
    const target = new URL(res.headers.get("location") ?? "").pathname;
    expect(["/admin", "/mobile"]).toContain(target);
    // 돌아간 곳은 다시 걸리지 않는다.
    expect(isSupportModeSecretPath(target)).toBe(false);
  });

  it.each(DISGUISED)("%s — 지원 보기 쿠키가 없으면 전과 같다(표면 첫 화면으로 보내지 않음)", async (path) => {
    const res = await middleware(request(path, false));
    const location = res.headers.get("location");
    expect(["/admin", "/mobile"]).not.toContain(location ? new URL(location).pathname : null);
  });
});

describe("멀쩡한 주소는 막지 않는다", () => {
  it("실제 화면 전부(비밀 경로 제외)", () => {
    const paths = screenPaths().filter((path) => !isSecret(path));
    expect(paths.length).toBeGreaterThan(130);
    expect(paths.filter((path) => isSupportModeSecretPath(path) || !allowed(path))).toEqual([]);
  });

  it.each([
    "/mobile/",
    "/mobile/messages/",
    "/mobile//messages",
    "//mobile/messages",
    `/mobile/messages/${ID.replaceAll("-", "%2D")}`,
    `/mobile/messages/${ID.toUpperCase()}`,
    `/mobile/messages/${ID.replaceAll("-", "")}`,
    "/api/request-images/org/%ED%95%9C.png", // 화면 밖은 이 규칙과 무관
    "/ops",
  ])("%s", (path) => {
    expect(isSupportModeSecretPath(path)).toBe(false);
  });

  it("RSC 이동(_rsc 쿼리)과 한글 쿼리는 주소 판정에 들어가지 않는다", async () => {
    for (const path of ["/mobile/messages?_rsc=abc12", "/mobile/linen-return/list?building=%ED%95%9C%2F1"]) {
      const res = await middleware(request(path, true));
      expect(new URL(res.headers.get("location") ?? "").pathname, path).toBe("/auth/login"); // 막기를 지나 보통 로그인 확인까지 간다
    }
  });
});
