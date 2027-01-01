import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { config, middleware } from "../../../middleware";
import {
  SUPPORT_MODE_COOKIE,
  SUPPORT_MODE_METHOD_HEADER,
  SUPPORT_MODE_PATH_HEADER,
  isSupportModeSecretPath,
  isSupportModeWriteRequest,
} from "@/lib/support-mode";

/**
 * 0-G G3 — 지원 보기(읽기 전용)의 쓰기 막기가 **모든** 서버 액션 · 쓰기 라우트를 덮는지 증명한다.
 *
 * 막는 곳은 미들웨어 한 곳이다(`middleware.ts` → `supportModeWriteBlock`). 그래서 이 테스트는
 *  ① 미들웨어 matcher 가 모든 화면 주소(서버 액션이 POST 로 오는 곳) · 모든 route 주소를 지나게 하는지,
 *  ② 그 요청을 쓰기로 보는지(`isSupportModeWriteRequest`),
 *  ③ 미들웨어가 실제로 403 을 돌려주는지
 * 를 파일을 직접 훑어 확인한다. 새 화면 · 새 route 가 생겨도 이 테스트가 같이 훑는다.
 */

const ROOT = process.cwd();
const APP = join(ROOT, "src/app");
const SRC = join(ROOT, "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__") continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** 파일 경로 → 요청 주소. (그룹) 은 빼고, [x] · [...x] · [[...x]] 는 예시 값으로. */
function urlFor(file: string): string {
  const parts = relative(APP, file).split(sep).slice(0, -1);
  const segments = parts
    .filter((part) => !(part.startsWith("(") && part.endsWith(")")) && !part.startsWith("@"))
    .map((part) => (part.startsWith("[[...") || part.startsWith("[...") ? "a/b" : part.startsWith("[") ? "x" : part));
  return `/${segments.join("/")}`;
}

/** Next 가 matcher 를 바꾸는 방식(path-to-regexp)의 이 matcher 들에 대한 같은 뜻의 정규식. */
function matcherMatches(pathname: string): boolean {
  return config.matcher.some((pattern) => {
    if (pattern === "/") return pathname === "/";
    const inner = pattern.slice(1); // 앞 "/" 를 뺀 "(...)" 묶음
    return new RegExp(`^/${inner}$`).test(pathname);
  });
}

const files = walk(SRC).filter((file) => /\.(ts|tsx)$/.test(file));
const routeFiles = files.filter((file) => file.startsWith(APP) && /[/\\]route\.ts$/.test(file));
const pageFiles = files.filter((file) => file.startsWith(APP) && /[/\\]page\.tsx$/.test(file));
const useServerFiles = files.filter((file) => /^\s*["']use server["'];?/m.test(readFileSync(file, "utf8").slice(0, 400)));

const WRITE_EXPORT = /export\s+(?:async\s+)?(?:function|const)\s+(POST|PUT|PATCH|DELETE)\b/g;
/** GET 인데 상태를 바꾸는 route(조사 2026-12-09). 지원 보기에서는 쓰기로 막는다. `/auth/callback` 은 로그인이라 뺀다. */
const GET_WRITE_ROUTES = [
  "/api/integrations/slack/install",
  "/api/integrations/slack/callback",
  "/api/dev/attendance/seed-pay",
  "/api/dev/attendance/temp-qr",
];

const desktopUA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const ORG = "11111111-1111-4111-8111-111111111111";
const GRANT = "33333333-3333-4333-8333-333333333333";

function supportRequest(url: string, method: string, expSec = Math.floor(Date.now() / 1000) + 3600, extra: Record<string, string> = {}) {
  return new NextRequest(new URL(url, "https://foldy.test"), {
    method,
    headers: {
      "user-agent": desktopUA,
      cookie: `${SUPPORT_MODE_COOKIE}=v1.${ORG}.${GRANT}.${expSec}`,
      ...extra,
    },
  });
}

describe("지원 보기 쓰기 막기 — 덮는 범위", () => {
  it("훑을 파일이 실제로 있다(빈 목록으로 통과하지 않게)", () => {
    expect(useServerFiles.length).toBeGreaterThan(50);
    expect(routeFiles.length).toBeGreaterThan(20);
    expect(pageFiles.length).toBeGreaterThan(50);
  });

  it("모든 쓰기 route(POST · PUT · PATCH · DELETE)가 미들웨어를 지나고 쓰기로 막힌다", () => {
    const writes: string[] = [];
    for (const file of routeFiles) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(WRITE_EXPORT)) {
        const url = urlFor(file);
        writes.push(`${match[1]} ${url}`);
        expect(matcherMatches(url), `${relative(ROOT, file)} 가 미들웨어를 지나지 않는다`).toBe(true);
        expect(isSupportModeWriteRequest(match[1], url), `${match[1]} ${url}`).toBe(true);
      }
    }
    expect(writes.length).toBeGreaterThan(25);
  });

  it("GET 인데 쓰는 route 도 막힌다(목록의 파일이 실제로 있다)", () => {
    const routeUrls = new Set(routeFiles.map(urlFor));
    for (const url of GET_WRITE_ROUTES) {
      expect(routeUrls.has(url), url).toBe(true);
      expect(matcherMatches(url)).toBe(true);
      expect(isSupportModeWriteRequest("GET", url)).toBe(true);
    }
  });

  it("모든 서버 액션 — 화면 주소로 오는 POST 라 모든 화면 주소가 미들웨어를 지나야 한다", () => {
    for (const file of pageFiles) {
      const url = urlFor(file);
      expect(matcherMatches(url), `${relative(ROOT, file)} 화면이 미들웨어를 지나지 않는다`).toBe(true);
      expect(isSupportModeWriteRequest("POST", url)).toBe(true);
    }
  });

  it("H1 둘째 막 — 모든 \"use server\" 파일이 세션 관문을 지난다(미들웨어를 비껴 와도 지원 보기 세션이 안 나온다)", () => {
    // 세션 관문: 직접 부르거나, 그것을 부르는 공용 관문을 거친다. 아래 OWN_ACCOUNT 는 회사 세션 없이 내 계정만 다루는 액션.
    const DIRECT = /\b(getCurrentAppSession|getAdminSessionForApi|requireAdminSession)\b/;
    const INDIRECT = /\b(requireAdminPageSession|assigner|runCheckinAction|getYuraChatAccess|resolveYuraChatAccess)\s*\(/;
    const OWN_ACCOUNT: Record<string, string> = {
      "src/app/auth/actions.ts": "로그인 · 로그아웃 — 내 계정(auth.getClaims)",
      "src/app/onboarding/actions.ts": "온보딩 — 아직 회사 세션 없음(auth.getUser)",
      "src/app/announcements/popup-actions.ts": "공지 팝업 닫기 — 사용자 클라이언트 · RLS(auth.getUser)",
      "src/app/ops/notice-actions.ts": "Foldy 안내 쓰기 — 운영자 전용, 회사 데이터 없음 · 사용자 클라이언트 + RLS(auth.getUser + platform_admins)",
      "src/app/ops/service-pause/actions.ts": "서비스 점검 켜기 · 끄기 — 운영자 전용, 회사 데이터 없음 · 사용자 클라이언트 + RLS(auth.getUser + platform_admins)",
      "src/app/ops/operators/actions.ts": "운영자 추가 · 해제 — 운영자 전용, 회사 데이터 없음 · 사용자 클라이언트 + ops_* RPC(auth.getUser + is_platform_admin)",
      "src/app/ops/console-actions.ts": "G5 운영자 콘솔 — 운영자 전용, 회사 세션을 쓰지 않음 · 기능 · 시간대 · 비상 접근은 ops_* RPC(is_platform_admin + 그 회사 로그), 회사 만들기 · 이름 · 지우기만 운영자 확인 뒤 service role(auth.getUser + platform_admins)",
    };
    const unguarded: string[] = [];
    for (const file of useServerFiles) {
      const rel = relative(ROOT, file).split(sep).join("/");
      const source = readFileSync(file, "utf8");
      if (DIRECT.test(source) || INDIRECT.test(source)) continue;
      if (rel in OWN_ACCOUNT) continue;
      unguarded.push(rel);
    }
    expect(unguarded).toEqual([]);
    for (const rel of Object.keys(OWN_ACCOUNT)) {
      expect(useServerFiles.map((f) => relative(ROOT, f).split(sep).join("/")), rel).toContain(rel);
    }
    // 공용 관문은 실제로 세션 판정을 부른다.
    for (const gate of ["src/lib/admin-page-auth.ts", "src/actions/cleaning-assign-guards.ts", "src/lib/checkin/server.ts", "src/lib/admin-session.ts", "src/lib/ai-yura/chat/chat-server.ts"]) {
      expect(readFileSync(join(ROOT, gate), "utf8"), gate).toMatch(/\b(getCurrentAppSession|getAdminSessionForApi)\(/);
    }
    // 세션 판정은 메서드 · 주소를 본다(서버 액션 POST · 비밀 경로 → 지원 보기 세션 없음).
    const session = readFileSync(join(ROOT, "src/lib/session.ts"), "utf8");
    expect(session).toContain("supportSessionRequestAllowed(await readForwardedRequest())");
  });

  it("유라 채팅 액션 — 내보낸 함수 하나하나가 withAccess( 를 거친다(새 액션이 관문 없이 더해지면 실패)", () => {
    const source = readFileSync(join(ROOT, "src/actions/yura-chat.ts"), "utf8");
    // "use server" 파일이라 값으로 내보낼 수 있는 것은 async 함수뿐이다 — 다른 모양의 내보내기는 없어야 한다.
    const valueExports = source.match(/^export\s+(?!type\b|interface\b)[^\n]*/gm) ?? [];
    expect(valueExports.filter((line) => !/^export async function \w+\(/.test(line))).toEqual([]);
    const parts = source.split(/^export async function /m).slice(1);
    expect(parts.length).toBe(valueExports.length);
    expect(parts.length).toBeGreaterThanOrEqual(11);
    const missing = parts
      .filter((body) => !/\breturn withAccess\(/.test(body))
      .map((body) => body.slice(0, body.indexOf("(")));
    expect(missing).toEqual([]);
    // withAccess 자체가 세션을 먼저 본다.
    const gate = source.slice(source.indexOf("async function withAccess"), source.indexOf("export async function"));
    expect(gate).toMatch(/const access = await getYuraChatAccess\(\);\s*if \(!access\) return FORBIDDEN;/);
  });

  it("유라 카드 · 회사 스위치 액션 — 내보낸 함수 하나하나가 세션 관문을 먼저 지난다", () => {
    const source = readFileSync(join(ROOT, "src/actions/yura-actions.ts"), "utf8");
    const valueExports = source.match(/^export\s+(?!type\b|interface\b)[^\n]*/gm) ?? [];
    expect(valueExports.filter((line) => !/^export async function \w+\(/.test(line))).toEqual([]);
    const parts = source.split(/^export async function /m).slice(1);
    expect(parts.length).toBe(valueExports.length);
    expect(parts.length).toBeGreaterThanOrEqual(7);
    // 카드 액션은 withCard( 로, 스위치 액션은 첫 줄에서 바로 관문을 지난다. 막히면 FORBIDDEN 으로 끝난다.
    const DIRECT_GATE = /^[^\n]*\n\s*const resolved = await resolveYuraChatAccess\(\);\s*if \(resolved\.status !== "ok"[^\n]*\) return FORBIDDEN;/;
    const missing = parts
      .filter((body) => !/\breturn withCard\(/.test(body) && !DIRECT_GATE.test(body))
      .map((body) => body.slice(0, body.indexOf("(")));
    expect(missing).toEqual([]);
    const gate = source.slice(source.indexOf("async function withCard"), source.indexOf("export async function"));
    expect(gate).toMatch(/const resolved = await resolveYuraChatAccess\(\);\s*if \(resolved\.status !== "ok"\) return FORBIDDEN;/);
  });

  it("matcher — 동적 주소의 이미지 이름(x.png)도 미들웨어를 지난다, 진짜 공개 이미지만 건너뛴다", () => {
    for (const url of ["/mobile/users/x.png", "/admin/x/y.png", "/api/x.png", "/api/integrations/slack/install", "/mobile/a.svg/b"]) {
      expect(matcherMatches(url), url).toBe(true);
    }
    const publicImages = walk(join(ROOT, "public"))
      .filter((file) => /\.(svg|png|jpg|jpeg|gif|webp)$/.test(file))
      .map((file) => `/${relative(join(ROOT, "public"), file).split(sep).join("/")}`);
    expect(publicImages.length).toBeGreaterThan(3);
    for (const url of publicImages) {
      expect(matcherMatches(url), url).toBe(false);
    }
    expect(matcherMatches("/_next/static/chunks/a.js")).toBe(false);
  });

  it("미들웨어는 공개 주소에서 일찍 돌아가기 **전에** 쓰기를 막는다", () => {
    const source = readFileSync(join(ROOT, "middleware.ts"), "utf8");
    const guardAt = source.indexOf("supportModeWriteBlock(request)");
    const earlyReturnAt = source.indexOf("if (!isProtectedPath(pathname) && !isAuthPage(pathname))");
    expect(guardAt).toBeGreaterThan(0);
    expect(earlyReturnAt).toBeGreaterThan(0);
    expect(guardAt).toBeLessThan(earlyReturnAt);
  });
});

describe("지원 보기 쓰기 막기 — 미들웨어 실제 동작", () => {
  it("서버 액션 POST(Next-Action) → 403", async () => {
    const res = await middleware(supportRequest("/admin/users", "POST", undefined, { "next-action": "abc" }));
    expect(res.status).toBe(403);
  });

  it("공개 주소의 쓰기 route 도 → 403(미들웨어가 일찍 돌아가기 전에)", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await middleware(supportRequest("/api/orders/upload", method));
      expect(res.status, method).toBe(403);
    }
  });

  it("GET 쓰기 route(Slack 연결) → 403 — 비밀 경로라 세션도 안 준다(R1)", async () => {
    for (const path of ["/api/integrations/slack/install", "/api/integrations/slack/callback"]) {
      const res = await middleware(supportRequest(path, "GET"));
      expect(res.status, path).toBe(403);
      expect(isSupportModeSecretPath(path), path).toBe(true);
    }
  });

  it("넘기는 메서드 · 주소 헤더는 바깥 값을 덮어쓴다(H1)", async () => {
    const res = await middleware(
      supportRequest("/api/build", "GET", undefined, { [SUPPORT_MODE_METHOD_HEADER]: "POST", [SUPPORT_MODE_PATH_HEADER]: "/x" }),
    );
    expect(res.headers.get(`x-middleware-request-${SUPPORT_MODE_METHOD_HEADER}`)).toBe("GET");
    expect(res.headers.get(`x-middleware-request-${SUPPORT_MODE_PATH_HEADER}`)).toBe("/api/build");
  });

  it("R1 경계 쿠키(최대 길이 + 60초를 막 넘김) — 응답에서 지우고, 넘기는 요청 쿠키에서도 뺀다", async () => {
    const expSec = Math.floor((Date.now() + 24 * 60 * 60 * 1000 + 60_000) / 1000) + 2;
    const res = await middleware(supportRequest("/api/build", "GET", expSec, { cookie: `${SUPPORT_MODE_COOKIE}=v1.${ORG}.${GRANT}.${expSec}; other=1` }));
    expect(res.headers.get("set-cookie") ?? "").toContain(`${SUPPORT_MODE_COOKIE}=;`);
    const forwardedCookie = res.headers.get("x-middleware-request-cookie") ?? "";
    expect(forwardedCookie).toContain("other=1");
    expect(forwardedCookie).not.toContain(SUPPORT_MODE_COOKIE);
  });

  it("끝내기 자리는 지나간다", async () => {
    const res = await middleware(supportRequest("/api/support-mode/exit", "POST"));
    expect(res.status).not.toBe(403);
  });

  it("로그아웃 자리(/auth/sign-out)도 지나간다", async () => {
    const res = await middleware(supportRequest("/auth/sign-out", "POST"));
    expect(res.status).not.toBe(403);
  });

  it("비밀값 화면은 읽기로도 열지 않고 표면 첫 화면으로 돌린다(303)", async () => {
    const admin = await middleware(supportRequest("/admin/settings/integrations?item=slack", "GET"));
    expect(admin.status).toBe(303);
    expect(new URL(admin.headers.get("location")!).pathname).toBe("/admin");
    const mobile = await middleware(supportRequest("/mobile/settings/integrations/beds24", "GET"));
    expect(mobile.status).toBe(303);
    expect(new URL(mobile.headers.get("location")!).pathname).toBe("/mobile");
  });

  it("지난 쿠키는 막지 않고 지운다", async () => {
    const res = await middleware(supportRequest("/api/orders/upload", "POST", Math.floor(Date.now() / 1000) - 5));
    expect(res.status).not.toBe(403);
    expect(res.headers.get("set-cookie") ?? "").toContain(`${SUPPORT_MODE_COOKIE}=;`);
  });

  it("쿠키가 없으면 쓰기도 그대로 지나간다", async () => {
    const res = await middleware(
      new NextRequest(new URL("/api/orders/upload", "https://foldy.test"), { method: "POST", headers: { "user-agent": desktopUA } }),
    );
    expect(res.status).not.toBe(403);
  });

  it("공개 주소 GET 은 막지 않는다", async () => {
    const res = await middleware(supportRequest("/api/build", "GET"));
    expect(res.status).not.toBe(403);
  });
});
