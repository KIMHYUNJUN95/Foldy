import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CAPABILITIES, SUPPORT_MODE_DENIED_CAPABILITIES, capabilityAllowed, tierCan, type Capability } from "@/config/capabilities";
import { ACTIVITY_ACTIONS, ACTIVITY_FEATURES, isActivityFeature } from "@/config/activity-log-features";
import {
  SUPPORT_MODE_COOKIE,
  SUPPORT_MODE_MAX_MS,
  SUPPORT_SCREEN_KINDS,
  buildSupportModeCookie,
  checkPlatformAccess,
  displayRoleOf,
  displayTierOf,
  displaySwitchableOrganizations,
  grantMatchesSupportMode,
  createSupportViewDeduper,
  isForeignOrigin,
  isPrefetchRequest,
  isSupportModeReadMethod,
  supportSessionRequestAllowed,
  supportViewLogPath,
  isSupportModeExemptPath,
  isSupportModeSecretPath,
  logSupportScreenView,
  isSupportModeWriteRequest,
  parseSupportModeCookie,
  resolveSupportMode,
  serializeSupportModeCookie,
  shouldSkipSideEffectWrite,
  supportScreenTarget,
} from "@/lib/support-mode";
import type { AppSession } from "@/lib/session";
import { legacyRoleForTier } from "@/lib/legacy-role-names";

const ORG = "11111111-1111-4111-8111-111111111111";
const GRANT = "33333333-3333-4333-8333-333333333333";
const NOW = Date.parse("2026-12-09T03:00:00Z");
const IN_1H = Math.floor((NOW + 60 * 60 * 1000) / 1000);

function cookie(org = ORG, grant = GRANT, expSec = IN_1H) {
  return `v1.${org}.${grant}.${expSec}`;
}

describe("지원 보기 쿠키 읽기(parseSupportModeCookie)", () => {
  it("쿠키 이름은 하나로 정해져 있다", () => {
    expect(SUPPORT_MODE_COOKIE).toBe("foldy-support");
  });

  it("없으면 none", () => {
    expect(parseSupportModeCookie(undefined, NOW)).toEqual({ status: "none" });
    expect(parseSupportModeCookie("", NOW)).toEqual({ status: "none" });
  });

  it("맞는 모양 + 안 지남 → active, 만료는 ISO", () => {
    expect(parseSupportModeCookie(cookie(), NOW)).toEqual({
      status: "active",
      value: { organizationId: ORG, grantId: GRANT, expiresAt: new Date(IN_1H * 1000).toISOString() },
    });
  });

  it("모양이 틀리면 invalid — 버전 · uuid · 숫자 · 칸 수", () => {
    expect(parseSupportModeCookie(`v2.${ORG}.${GRANT}.${IN_1H}`, NOW).status).toBe("invalid");
    expect(parseSupportModeCookie(`v1.not-a-uuid.${GRANT}.${IN_1H}`, NOW).status).toBe("invalid");
    expect(parseSupportModeCookie(`v1.${ORG}.${GRANT}.12ab`, NOW).status).toBe("invalid");
    expect(parseSupportModeCookie(`v1.${ORG}.${GRANT}`, NOW).status).toBe("invalid");
    expect(parseSupportModeCookie(`v1.${ORG}.${GRANT}.${IN_1H}.x`, NOW).status).toBe("invalid");
  });

  it("지난 쿠키는 expired(같은 초도 지난 것)", () => {
    expect(parseSupportModeCookie(cookie(ORG, GRANT, Math.floor(NOW / 1000)), NOW).status).toBe("expired");
    expect(parseSupportModeCookie(cookie(ORG, GRANT, Math.floor(NOW / 1000) - 10), NOW).status).toBe("expired");
  });

  it("24시간보다 먼 만료는 invalid — 승인은 최대 24시간이다", () => {
    const tooFar = Math.floor((NOW + SUPPORT_MODE_MAX_MS) / 1000) + 300; // 시계 어긋남 1분은 봐준다
    expect(parseSupportModeCookie(cookie(ORG, GRANT, tooFar), NOW).status).toBe("invalid");
  });

  it("serialize ↔ parse 왕복", () => {
    const value = { organizationId: ORG, grantId: GRANT, expiresAt: new Date(IN_1H * 1000).toISOString() };
    expect(parseSupportModeCookie(serializeSupportModeCookie(value), NOW)).toEqual({ status: "active", value });
  });
});

describe("지원 보기 판정(resolveSupportMode)", () => {
  it("쿠키 없음 → 보통 세션, 지울 것 없음", () => {
    expect(resolveSupportMode(undefined, { isOperator: true, hasAccess: true, now: NOW })).toEqual({
      supportMode: null,
      clearCookie: false,
    });
  });

  it("운영자 + 서버가 접근 허락 → 지원 보기", () => {
    const result = resolveSupportMode(cookie(), { isOperator: true, hasAccess: true, now: NOW });
    expect(result.clearCookie).toBe(false);
    expect(result.supportMode).toEqual({
      organizationId: ORG,
      grantId: GRANT,
      expiresAt: new Date(IN_1H * 1000).toISOString(),
    });
  });

  it("운영자가 아니면 → 보통 세션 + 쿠키 지움(누가 쿠키를 만들어 넣어도 아무것도 안 열린다)", () => {
    expect(resolveSupportMode(cookie(), { isOperator: false, hasAccess: true, now: NOW })).toEqual({
      supportMode: null,
      clearCookie: true,
    });
  });

  it("서버가 접근 거절(회수 · 거절 · 만료) → 보통 세션 + 쿠키 지움", () => {
    expect(resolveSupportMode(cookie(), { isOperator: true, hasAccess: false, now: NOW })).toEqual({
      supportMode: null,
      clearCookie: true,
    });
  });

  it("시간이 지났거나 모양이 틀리면 서버에 묻지 않아도 → 보통 세션 + 쿠키 지움", () => {
    const expired = cookie(ORG, GRANT, Math.floor(NOW / 1000) - 1);
    expect(resolveSupportMode(expired, { isOperator: true, hasAccess: true, now: NOW })).toEqual({
      supportMode: null,
      clearCookie: true,
    });
    expect(resolveSupportMode("garbage", { isOperator: true, hasAccess: true, now: NOW })).toEqual({
      supportMode: null,
      clearCookie: true,
    });
  });
});

describe("쓰기 요청인가(isSupportModeWriteRequest)", () => {
  it("GET · HEAD · OPTIONS 는 읽기", () => {
    for (const method of ["GET", "HEAD", "OPTIONS", "get"]) {
      expect(isSupportModeWriteRequest(method, "/admin/users")).toBe(false);
    }
  });

  it("POST · PUT · PATCH · DELETE 는 어느 주소든 쓰기(서버 액션은 화면 주소로 오는 POST)", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "post"]) {
      expect(isSupportModeWriteRequest(method, "/admin/users")).toBe(true);
      expect(isSupportModeWriteRequest(method, "/api/orders/upload")).toBe(true);
      expect(isSupportModeWriteRequest(method, "/")).toBe(true);
    }
  });

  it("GET 인데 쓰는 자리 — Slack 연결 · 개발용 API 는 쓰기로 본다", () => {
    expect(isSupportModeWriteRequest("GET", "/api/integrations/slack/install")).toBe(true);
    expect(isSupportModeWriteRequest("GET", "/api/integrations/slack/callback")).toBe(true);
    expect(isSupportModeWriteRequest("GET", "/api/dev/attendance/seed-pay")).toBe(true);
    expect(isSupportModeWriteRequest("GET", "/api/dev/attendance/temp-qr")).toBe(true);
  });

  it("지원 보기 끝내기 자리만 막지 않는다", () => {
    expect(isSupportModeExemptPath("/api/support-mode/exit")).toBe(true);
    expect(isSupportModeExemptPath("/api/support-mode/exit/x")).toBe(false);
    expect(isSupportModeExemptPath("/admin/users")).toBe(false);
  });
});

describe("H1 · R1 — 세션이 지원 보기를 줘도 되는 요청(supportSessionRequestAllowed)", () => {
  it("GET · HEAD 만(대소문자 무시)", () => {
    expect(isSupportModeReadMethod("GET")).toBe(true);
    expect(isSupportModeReadMethod("head")).toBe(true);
    for (const m of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "", null, undefined]) {
      expect(isSupportModeReadMethod(m), String(m)).toBe(false);
    }
  });

  it("헤더 없는 multipart · urlencoded POST(Next 16 은 서버 액션으로 받는다)도 메서드만 보고 막는다", () => {
    expect(supportSessionRequestAllowed({ method: "POST", pathname: "/admin/users" })).toBe(false);
  });

  it("3차 — 넘긴 메서드가 GET 이어도 Next-Action · 폼 content-type 이면 막는다", () => {
    expect(supportSessionRequestAllowed({ method: "GET", pathname: "/admin/users", nextAction: "abc" })).toBe(false);
    expect(supportSessionRequestAllowed({ method: "GET", pathname: "/admin/users", nextAction: "" })).toBe(false);
    expect(
      supportSessionRequestAllowed({ method: "GET", pathname: "/admin/users", contentType: "application/x-www-form-urlencoded" }),
    ).toBe(false);
    expect(
      supportSessionRequestAllowed({ method: "GET", pathname: "/admin/users", contentType: "multipart/form-data; boundary=x" }),
    ).toBe(false);
    expect(supportSessionRequestAllowed({ method: "GET", pathname: "/admin/users", nextAction: null, contentType: null })).toBe(true);
  });

  it("메서드 · 주소를 못 읽으면 닫힌 쪽", () => {
    expect(supportSessionRequestAllowed({ method: null, pathname: "/admin" })).toBe(false);
    expect(supportSessionRequestAllowed({ method: "GET", pathname: null })).toBe(false);
    expect(supportSessionRequestAllowed({ method: "GET", pathname: "admin" })).toBe(false);
  });

  it("비밀 경로(Slack 연결 GET 포함)는 GET 이어도 세션 없음 — 미들웨어와 같은 판정", () => {
    for (const path of ["/api/integrations/slack/install", "/api/integrations/slack/callback", "/admin/settings/integrations"]) {
      expect(isSupportModeSecretPath(path), path).toBe(true);
      expect(supportSessionRequestAllowed({ method: "GET", pathname: path }), path).toBe(false);
    }
    expect(supportSessionRequestAllowed({ method: "GET", pathname: "/admin/users" })).toBe(true);
  });
});

describe("R4 — 지원 묶음 = 대표 기본 − 민감 키", () => {
  it("급여 · 계좌 · 시급 · 직원 서류 · 여권 키는 지원 보기에서 없음", () => {
    expect([...SUPPORT_MODE_DENIED_CAPABILITIES].sort()).toEqual(
      ["checkin.documents", "payroll.approve", "payroll.manage", "payroll.view", "staff_documents.view", "suggestion.manage_any", "wages.manage"].sort(),
    );
    for (const capability of SUPPORT_MODE_DENIED_CAPABILITIES) {
      expect(capabilityAllowed({ capability, orgTier: null, platformOperator: true, supportMode: true }), capability).toBe(false);
    }
  });

  it("0-J J3(R-J12): 어드민 단계 기본이 된 suggestion.manage_any 도 지원 보기에선 없다", () => {
    expect(tierCan("admin", "suggestion.manage_any")).toBe(true);
    expect(capabilityAllowed({ capability: "suggestion.manage_any", orgTier: null, platformOperator: true, supportMode: true })).toBe(false);
  });

  it("그 밖의 대표 기본 키는 그대로", () => {
    expect(capabilityAllowed({ capability: "user.manage", orgTier: null, platformOperator: true, supportMode: true })).toBe(true);
  });
});

describe("Origin 확인(isForeignOrigin)", () => {
  it("다르면 true, 같거나 없으면 false", () => {
    expect(isForeignOrigin("https://evil.test", "https://foldy.test")).toBe(true);
    expect(isForeignOrigin("https://foldy.test", "https://foldy.test")).toBe(false);
    expect(isForeignOrigin(null, "https://foldy.test")).toBe(false);
  });
});

describe("화면 기록 줄이기(M1, createSupportViewDeduper)", () => {
  it("기록 성공(markLogged) 뒤 같은 (승인, 주소) 는 10분 안에 다시 안 남긴다 — 쿼리는 같은 주소, 다른 주소 · 다른 승인은 따로", () => {
    const d = createSupportViewDeduper(10 * 60_000, 100);
    expect(d.shouldLog("g1", "/admin/users", NOW)).toBe(true);
    d.markLogged("g1", "/admin/users", NOW);
    expect(d.shouldLog("g1", "/admin/users?tab=x", NOW + 1000)).toBe(false);
    expect(d.shouldLog("g1", "/admin/orders", NOW + 1000)).toBe(true);
    expect(d.shouldLog("g2", "/admin/users", NOW + 1000)).toBe(true);
    expect(d.shouldLog("g1", "/admin/users", NOW + 10 * 60_000)).toBe(true);
  });

  it("3차 — 기록이 실패하거나 false 면(markLogged 안 부름) 다음 요청이 다시 시도한다", async () => {
    const d = createSupportViewDeduper(10 * 60_000, 100);
    const results = [{ data: null, error: { message: "x" } }, { data: false, error: null }, { data: true, error: null }];
    let calls = 0;
    const client = { rpc: async () => results[calls++]! };
    const attempt = async (now: number) => {
      if (!d.shouldLog(GRANT, "/admin/users", now)) return "skipped";
      const ok = await logSupportScreenView(client, { organizationId: ORG, grantId: GRANT, pathname: "/admin/users" });
      if (ok) d.markLogged(GRANT, "/admin/users", now);
      return ok ? "logged" : "failed";
    };
    expect(await attempt(NOW)).toBe("failed"); // 오류
    expect(await attempt(NOW + 1)).toBe("failed"); // false
    expect(await attempt(NOW + 2)).toBe("logged"); // true → 표시
    expect(await attempt(NOW + 3)).toBe("skipped");
    expect(calls).toBe(3);
  });

  it("미들웨어는 RPC 가 true 일 때만 markLogged 를 부른다", () => {
    const source = readFileSync(join(process.cwd(), "middleware.ts"), "utf8");
    expect(source).toMatch(/if \(logged\) supportViewDeduper\.markLogged\(/);
  });

  it("넘치면 오래된 것부터 버린다(다시 남길 수 있음 — 빠뜨리지 않는 쪽)", () => {
    const d = createSupportViewDeduper(10 * 60_000, 2);
    d.markLogged("g", "/a", NOW);
    d.markLogged("g", "/b", NOW);
    d.markLogged("g", "/c", NOW);
    expect(d.shouldLog("g", "/a", NOW + 1)).toBe(true);
    expect(d.shouldLog("g", "/c", NOW + 1)).toBe(false);
  });
});

describe("기록 주소 규칙(supportViewLogPath — DB log_platform_access_view 와 같음)", () => {
  const ID = "c1210000-0000-4000-8000-0000000000c1";
  const DB_RULE = /^\/(admin|mobile)(\/[A-Za-z0-9._~/-]*)?$/;

  it("맞는 주소는 쿼리 · 조각을 떼고 그대로", () => {
    expect(supportViewLogPath("/admin")).toBe("/admin");
    expect(supportViewLogPath("/mobile/users/abc-1_2.x~y?tab=1#a")).toBe("/mobile/users/abc-1_2.x~y");
    expect(supportViewLogPath(`/admin/${"x".repeat(293)}`)).toHaveLength(300);
  });

  it("글자 코드 주소는 한 번 풀어 실제로 열리는 주소로 남긴다", () => {
    expect(supportViewLogPath(`/mobile/messages/${ID.replaceAll("-", "%2D")}`)).toBe(`/mobile/messages/${ID}`);
    expect(supportViewLogPath(`/mobile/messages/%63${ID.slice(1)}`)).toBe(`/mobile/messages/${ID}`);
    expect(supportViewLogPath("/mobile/%6Dessages")).toBe("/mobile/messages");
  });

  it("대문자 · 붙임표 없는 uuid 는 상세가 열리므로 자르지 않고 그대로 남긴다", () => {
    for (const id of [ID.toUpperCase(), ID.replaceAll("-", "")]) {
      expect(supportViewLogPath(`/mobile/announcements/${id}`)).toBe(`/mobile/announcements/${id}`);
    }
  });

  it("풀어도 규칙에 안 맞는 칸부터는 버리고 맞는 앞부분으로 남긴다(기록을 건너뛰지 않음)", () => {
    for (const [raw, expected] of [
      ["/mobile/messages/%ED%95%9C", "/mobile/messages"], // 한글
      ["/mobile/messages/한", "/mobile/messages"],
      ["/mobile/messages/a b/c", "/mobile/messages"],
      ["/mobile/messages/a%2Fb", "/mobile/messages"], // 한 칸 안의 빗금 — 풀면 다른 주소로 보인다
      ["/mobile/messages/a%252Db", "/mobile/messages"], // 두 번 감싼 것은 한 번만 푼다
      ["/mobile/messages/a%3Fb", "/mobile/messages"],
      ["/mobile/messages/a%0Ab", "/mobile/messages"],
      [`/mobile/messages/%7B${ID}%7D`, "/mobile/messages"], // Next 가 `%7B` 로 다시 감싸 넘겨 상세가 안 열린다
      ["/mobile/messages/%ZZ", "/mobile/messages"], // 풀 수 없음
      ["/mobile/messages/%FF", "/mobile/messages"],
      [`/mobile/messages/${"x".repeat(300)}`, "/mobile/messages"], // 300자 넘김 — 칸 가운데를 자르지 않는다
      ["/admin/%ED%95%9C", "/admin"],
    ] as const) {
      expect(supportViewLogPath(raw), raw).toBe(expected);
      expect(supportViewLogPath(raw), raw).toMatch(DB_RULE);
    }
  });

  // `/%6Dobile/…` · `/mobile%2F…` 는 기록 전에 막힌다 — support-mode-disguised-path.test.ts.
  it("관리자 · 모바일 밖은 null", () => {
    for (const bad of ["/api/x", "/adminx", "/ops", "/", "/%6Dobile/messages", "/mobile%2Fmessages"]) expect(supportViewLogPath(bad), bad).toBeNull();
  });

  it("DB 로 넘기는 값 — 글자 코드 주소는 푼 주소와 종류로, 규칙에 안 맞으면 앞부분으로", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const client = { rpc: async (_fn: string, args: Record<string, unknown>) => (calls.push(args), { data: true, error: null }) };
    const log = (pathname: string) => logSupportScreenView(client, { organizationId: ORG, grantId: GRANT, pathname });
    await expect(log(`/mobile/messages/${ID.replaceAll("-", "%2D")}`)).resolves.toBe(true);
    await expect(log("/mobile/%6Dessages/%ED%95%9C")).resolves.toBe(true);
    await expect(log(`/admin/${"x".repeat(400)}`)).resolves.toBe(true);
    expect(calls.map((c) => [c.screen_surface, c.screen_kind, c.screen_path])).toEqual([
      ["mobile", "messages", `/mobile/messages/${ID}`],
      ["mobile", "messages", "/mobile/messages"],
      ["admin", "home", "/admin"],
    ]);
  });
});

describe("기록할 화면 종류 — DB 가 모르는 종류로 조용히 빠지지 않게", () => {
  /** 최신 DB 함수의 v_kinds. */
  const dbKinds = (() => {
    const dir = join(process.cwd(), "supabase/migrations");
    const latest = readdirSync(dir)
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .map((name) => readFileSync(join(dir, name), "utf8"))
      .filter((sql) => sql.includes("function public.log_platform_access_view("))
      .at(-1);
    const body = /v_kinds constant text\[\] := array\[([^\]]+)\]/.exec(latest ?? "")?.[1] ?? "";
    return [...body.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  })();

  it("앱의 종류 목록 = DB 함수의 목록", () => {
    expect(dbKinds.length).toBeGreaterThan(30);
    expect([...SUPPORT_SCREEN_KINDS].sort()).toEqual([...dbKinds].sort());
  });

  it("실제 화면의 첫 칸은 모두 목록에 있다(열지 않는 화면 제외)", () => {
    for (const surface of ["admin", "mobile"]) {
      const names = readdirSync(join(process.cwd(), "src/app", surface), { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !isSupportModeSecretPath(`/${surface}/${entry.name}`))
        .map((entry) => entry.name);
      expect(names.filter((name) => !dbKinds.includes(name)), surface).toEqual([]);
    }
  });

  it("목록에 없는 종류는 home 으로 넘겨 기록하고 주소는 그대로 둔다", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const client = { rpc: async (_fn: string, args: Record<string, unknown>) => (calls.push(args), { data: true, error: null }) };
    await expect(logSupportScreenView(client, { organizationId: ORG, grantId: GRANT, pathname: "/mobile/new-screen/1" })).resolves.toBe(true);
    expect(calls[0]).toMatchObject({ screen_kind: "home", screen_path: "/mobile/new-screen/1" });
  });
});

describe("미리 받기 판정(isPrefetchRequest) — 자료를 돌려주는 요청은 미리 받기로 보지 않는다", () => {
  // 정식 빌드(Next 16.4.6)에 실제로 보내 본 결과. 화면 자료가 온 조합은 모두 false 여야 한다.
  it.each([
    ["purpose 만", { purpose: "prefetch" }],
    ["sec-purpose(브라우저 미리 받기)", { "sec-purpose": "prefetch" }],
    ["sec-purpose(미리 그리기)", { "sec-purpose": "prefetch;prerender" }],
    ["RSC + purpose", { rsc: "1", purpose: "prefetch" }],
    ["next-router-prefetch 만(RSC 없음 → 문서 전체)", { "next-router-prefetch": "1" }],
    ["RSC 값이 1 이 아님", { rsc: "true", "next-router-prefetch": "1" }],
    ["RSC + 모르는 값(전체)", { rsc: "1", "next-router-prefetch": "0" }],
    ["RSC + segment 만(전체)", { rsc: "1", "next-router-segment-prefetch": "/mobile/messages/$d$id/__PAGE__" }],
    ["보통 이동", { rsc: "1" }],
    ["보통 문서", {}],
  ])("%s → 기록", (_name, headers) => {
    expect(isPrefetchRequest(new Headers(headers as Record<string, string>))).toBe(false);
  });

  it("Next 가 화면 본문을 빼고 주는 조합(RSC 1 + prefetch 1)만 미리 받기", () => {
    expect(isPrefetchRequest(new Headers({ rsc: "1", "next-router-prefetch": "1" }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ rsc: "1", "next-router-prefetch": "1", "next-router-segment-prefetch": "/_tree" }))).toBe(true);
  });
});

describe("지원 보기 화면 기록", () => {
  it("platform_access 기능 — 사람 기록 2년, 민감 아님, 행동 이름이 있다", () => {
    expect(isActivityFeature("platform_access")).toBe(true);
    expect(ACTIVITY_FEATURES.platform_access.retention).toBe("staff");
    expect(ACTIVITY_FEATURES.platform_access.requiredCapability).toBeNull();
    expect(ACTIVITY_ACTIONS).toContain("platform_access.view");
  });

  it("화면 주소 → 표면 · 대상 종류(첫 칸). 관리자 · 모바일 밖은 기록하지 않는다", () => {
    expect(supportScreenTarget("/admin/attendance/payroll")).toEqual({ surface: "admin", kind: "attendance" });
    expect(supportScreenTarget("/mobile")).toEqual({ surface: "mobile", kind: "home" });
    expect(supportScreenTarget("/admin")).toEqual({ surface: "admin", kind: "home" });
    expect(supportScreenTarget("/mobile/users/abc")).toEqual({ surface: "mobile", kind: "users" });
    expect(supportScreenTarget("/ops")).toBeNull();
    expect(supportScreenTarget("/api/x")).toBeNull();
    expect(supportScreenTarget("/administrator")).toBeNull();
  });

  it("화면 기록은 DB RPC log_platform_access_view 하나로 — 인자 다섯 개, 검색어 없는 주소", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const client = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.push([fn, args]);
        return { data: true, error: null };
      },
    };
    await expect(
      logSupportScreenView(client, { organizationId: ORG, grantId: GRANT, pathname: "/admin/attendance/payroll?month=2026-11" }),
    ).resolves.toBe(true);
    expect(calls).toEqual([
      [
        "log_platform_access_view",
        {
          target_organization_id: ORG,
          access_grant_id: GRANT,
          screen_path: "/admin/attendance/payroll",
          screen_kind: "attendance",
          screen_surface: "admin",
        },
      ],
    ]);
  });

  it("관리자 · 모바일 화면이 아니면 부르지 않고, DB 가 false · 오류 · 예외여도 던지지 않는다", async () => {
    let called = 0;
    const ok = { rpc: async () => ((called += 1), { data: true, error: null }) };
    await expect(logSupportScreenView(ok, { organizationId: ORG, grantId: GRANT, pathname: "/ops" })).resolves.toBe(false);
    expect(called).toBe(0);
    const no = { rpc: async () => ({ data: false, error: null }) };
    await expect(logSupportScreenView(no, { organizationId: ORG, grantId: GRANT, pathname: "/admin" })).resolves.toBe(false);
    const err = { rpc: async () => ({ data: null, error: { code: "42501" } }) };
    await expect(logSupportScreenView(err, { organizationId: ORG, grantId: GRANT, pathname: "/admin" })).resolves.toBe(false);
    const boom = {
      rpc: async () => {
        throw new Error("net");
      },
    };
    await expect(logSupportScreenView(boom, { organizationId: ORG, grantId: GRANT, pathname: "/admin" })).resolves.toBe(false);
  });
});

describe("서버 다시 묻기(checkPlatformAccess — current_platform_access, Q3)", () => {
  const later = new Date(NOW + 60_000).toISOString();
  const mode = { organizationId: ORG, grantId: GRANT, expiresAt: new Date(Math.floor((NOW + 60_000) / 1000) * 1000).toISOString() };
  const rpcReturning = (data: unknown, error: unknown = null) => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    return {
      calls,
      client: {
        rpc: async (fn: string, args: Record<string, unknown>) => {
          calls.push([fn, args]);
          return { data, error };
        },
      },
    };
  };

  it("쿠키의 승인 id 와 같고 아직 안 지났으면 통과 — 인자는 { org }", async () => {
    const { client, calls } = rpcReturning([{ grant_id: GRANT, expires_at: later }]);
    await expect(checkPlatformAccess(client, mode, NOW)).resolves.toBe(true);
    expect(calls).toEqual([["current_platform_access", { org: ORG }]]);
  });

  it("다른 승인 id · 지난 만료 · 빈 답 · 오류 · 예외 · 모양 틀림은 모두 막힌다", async () => {
    const other = "44444444-4444-4444-8444-444444444444";
    await expect(checkPlatformAccess(rpcReturning([{ grant_id: other, expires_at: later }]).client, mode, NOW)).resolves.toBe(false);
    await expect(
      checkPlatformAccess(rpcReturning([{ grant_id: GRANT, expires_at: new Date(NOW).toISOString() }]).client, mode, NOW),
    ).resolves.toBe(false);
    await expect(checkPlatformAccess(rpcReturning([]).client, mode, NOW)).resolves.toBe(false);
    await expect(checkPlatformAccess(rpcReturning(null, { message: "x" }).client, mode, NOW)).resolves.toBe(false);
    await expect(checkPlatformAccess(rpcReturning({ grant_id: GRANT, expires_at: later }).client, mode, NOW)).resolves.toBe(false);
    await expect(checkPlatformAccess(rpcReturning([{ grant_id: GRANT, expires_at: "nope" }]).client, mode, NOW)).resolves.toBe(false);
    const boom = {
      rpc: async () => {
        throw new Error("net");
      },
    };
    await expect(checkPlatformAccess(boom, mode, NOW)).resolves.toBe(false);
  });

  it("grantMatchesSupportMode — 대소문자 차이는 같은 id", () => {
    expect(grantMatchesSupportMode([{ grant_id: GRANT.toUpperCase(), expires_at: later }], mode, NOW)).toBe(true);
  });

  it("R1 — 쿠키 만료가 DB 만료보다 늦으면 막힌다(같거나 이르면 통과)", () => {
    const dbExpires = new Date(NOW + 30_000).toISOString();
    expect(grantMatchesSupportMode([{ grant_id: GRANT, expires_at: dbExpires }], { grantId: GRANT, expiresAt: later }, NOW)).toBe(false);
    expect(grantMatchesSupportMode([{ grant_id: GRANT, expires_at: dbExpires }], { grantId: GRANT, expiresAt: dbExpires }, NOW)).toBe(true);
    expect(grantMatchesSupportMode([{ grant_id: GRANT, expires_at: later }], { grantId: GRANT, expiresAt: "nope" }, NOW)).toBe(false);
  });
});

describe("지원 보기 쿠키 만들기(buildSupportModeCookie, Q4)", () => {
  const expiresAt = new Date(NOW + 60 * 60 * 1000).toISOString();

  it("httpOnly · lax · / · Max-Age = 남은 초, 값은 읽기 함수와 왕복된다", () => {
    const built = buildSupportModeCookie({ organizationId: ORG, grantId: GRANT, expiresAt }, { now: NOW, secure: true });
    expect(built).toEqual({
      name: SUPPORT_MODE_COOKIE,
      value: cookie(),
      options: { httpOnly: true, sameSite: "lax", path: "/", secure: true, maxAge: 3600 },
    });
    expect(parseSupportModeCookie(built!.value, NOW)).toEqual({
      status: "active",
      value: { organizationId: ORG, grantId: GRANT, expiresAt },
    });
  });

  it("지난 · 24시간보다 먼 만료 · 틀린 id 는 만들지 않는다", () => {
    const ctx = { now: NOW, secure: false };
    expect(buildSupportModeCookie({ organizationId: ORG, grantId: GRANT, expiresAt: new Date(NOW - 1000).toISOString() }, ctx)).toBeNull();
    expect(
      buildSupportModeCookie(
        { organizationId: ORG, grantId: GRANT, expiresAt: new Date(NOW + SUPPORT_MODE_MAX_MS + 3_600_000).toISOString() },
        ctx,
      ),
    ).toBeNull();
    expect(buildSupportModeCookie({ organizationId: "nope", grantId: GRANT, expiresAt }, ctx)).toBeNull();
  });
});

describe("지원 세션 표시 · 부수 쓰기 건너뛰기", () => {
  const user = {
    id: "u",
    email: "op@example.com",
    name: "운영자",
    orgTier: "admin",
    preferredLanguage: "ko",
    platformOperator: true,
  } as unknown as AppSession["user"];
  const supportMode = { organizationId: ORG, grantId: GRANT, expiresAt: new Date(NOW + 60_000).toISOString() };

  it("표시 역할은 지원 세션이면 support, 운영자면 개발자(J-D7), 아니면 단계에서 만든 옛 이름표 키(0-J J6c)", () => {
    expect(displayRoleOf({ user, supportMode })).toBe("support");
    expect(displayRoleOf({ user, supportMode: null })).toBe("developer_super_admin");
    const member = { ...user, platformOperator: false } as AppSession["user"];
    expect(displayRoleOf({ user: member, supportMode: null })).toBe(legacyRoleForTier("admin"));
    const staff = { ...member, orgTier: "staff" } as AppSession["user"];
    expect(displayRoleOf({ user: staff, supportMode: null })).toBe(legacyRoleForTier("staff"));
  });

  it("표시 단계(displayTierOf) — 지원 세션 support, 운영자 developer, 그 밖엔 멤버십 단계", () => {
    expect(displayTierOf({ user, supportMode })).toBe("support");
    expect(displayTierOf({ user, supportMode: null })).toBe("developer");
    const member = { ...user, platformOperator: false } as AppSession["user"];
    expect(displayTierOf({ user: member, supportMode: null })).toBe("admin");
    expect(displayTierOf({ user: { ...member, orgTier: null } as AppSession["user"], supportMode: null })).toBeNull();
  });

  it("회사 바꾸기 줄 — 운영자면 줄마다 개발자, 지원 세션 · 일반 멤버는 그대로", () => {
    const orgs = [{ id: ORG, name: "A", role: "owner" }] as unknown as NonNullable<AppSession["switchableOrganizations"]>;
    expect(displaySwitchableOrganizations({ user, supportMode: null, switchableOrganizations: orgs })[0].role).toBe("developer_super_admin");
    expect(displaySwitchableOrganizations({ user, supportMode, switchableOrganizations: orgs })[0].role).toBe("owner");
    const member = { ...user, platformOperator: false } as AppSession["user"];
    expect(displaySwitchableOrganizations({ user: member, supportMode: null, switchableOrganizations: orgs })[0].role).toBe("owner");
  });

  it("shouldSkipSideEffectWrite — 지원 세션에서만 true", () => {
    expect(shouldSkipSideEffectWrite({ supportMode })).toBe(true);
    expect(shouldSkipSideEffectWrite({ supportMode: null })).toBe(false);
    expect(shouldSkipSideEffectWrite(null)).toBe(false);
  });

  it("비밀값 화면(연동 · 초대 코드 · 출퇴근 QR)은 지원 보기에서 열지 않는다", () => {
    for (const path of [
      "/admin/settings/integrations",
      "/mobile/settings/integrations/slack",
      "/mobile/settings/integrations/beds24",
      "/admin/settings/invite-codes",
      "/admin/users/invites",
      "/mobile/users/invites",
      "/admin/settings/attendance/print",
      "/mobile/app-companion",
    ]) {
      expect(isSupportModeSecretPath(path)).toBe(true);
    }
    // 글자 코드로 바꿔 써도 같은 주소다. 풀 수 없으면 막는다.
    for (const path of ["/mobile/app%2Dcompanion", "/mobile/app%2dcompanion", "/admin/settings/integr%61tions", "/admin/settings%2Fintegrations", "/mobile/%", "/admin/%E0%A4%A"]) {
      expect(isSupportModeSecretPath(path), path).toBe(true);
    }
    // 한글 칸은 기록 규칙에 안 맞아 막는다 — 이런 화면은 없다(건물은 `?b=` 로 고른다).
    expect(isSupportModeSecretPath(`/admin/properties/${encodeURIComponent("아라키초A")}`)).toBe(true);
    expect(isSupportModeSecretPath("/mobile/%61ttendance")).toBe(false);
    expect(isSupportModeSecretPath("/admin/settings")).toBe(false);
    expect(isSupportModeSecretPath("/admin/settings/integrationsX")).toBe(false);
    expect(isSupportModeSecretPath("/admin/attendance")).toBe(false);
  });

  it("로그아웃 자리는 쓰기 막기에서 빠진다", () => {
    expect(isSupportModeExemptPath("/auth/sign-out")).toBe(true);
    expect(isSupportModeExemptPath("/auth/sign-out/x")).toBe(false);
  });
});

describe("지원 세션 권한 = 어드민 단계 − 민감 키(capabilityAllowed supportMode, 0-J J3)", () => {
  const keys = Object.keys(CAPABILITIES) as Capability[];

  it("모든 키에서 어드민 단계 − 민감 키와 같다 — 단계 · 운영자 통과 · 멤버십을 보지 않는다", () => {
    const sensitive = new Set<Capability>(SUPPORT_MODE_DENIED_CAPABILITIES);
    for (const capability of keys) {
      const expected = !sensitive.has(capability) && tierCan("admin", capability);
      for (const orgTier of [null, "admin", "manager", "staff"] as const) {
        for (const platformOperator of [false, true]) {
          expect(capabilityAllowed({ capability, orgTier, platformOperator, supportMode: true }), capability).toBe(expected);
        }
      }
    }
  });

  it("급여 · 재류카드 · 체크인 서류 같은 민감 키는 없고, 그 밖의 어드민 키는 있다", () => {
    const allowed = (capability: Capability) =>
      capabilityAllowed({ capability, orgTier: null, platformOperator: true, supportMode: true });
    for (const capability of SUPPORT_MODE_DENIED_CAPABILITIES) expect(allowed(capability), capability).toBe(false);
    expect(keys.filter(allowed).length).toBe(keys.length - SUPPORT_MODE_DENIED_CAPABILITIES.length);
  });
});

