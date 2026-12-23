// R2-1 — 앱 · 서버가 같이 읽는 약속 폴더(src/lib/app-api/contract): 작은 파서와, 폴더가 서버 모듈을 끌어오지 않는다는 것.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  parseLogoutRequest,
  parsePasswordLoginRequest,
  parseSwitchOrganizationRequest,
} from "@/lib/app-api/contract/auth";
import { APP_API_ERROR_STATUS, isAppApiErrorKey } from "@/lib/app-api/contract/errors";
import {
  APP_WEB_SESSION_MAX_LENGTH,
  encodeAppWebSessionHeader,
  parseAppClientHeader,
  parseAppWebSessionHeader,
  parseBearerAuthorization,
} from "@/lib/app-api/contract/headers";

const JWT = "aaa.bbb.ccc";
const ORG = "11111111-1111-4111-8111-111111111111";

describe("약속 폴더 — 앱이 그대로 읽을 수 있다", () => {
  const dir = join(process.cwd(), "src/lib/app-api/contract");
  const files = readdirSync(dir).filter((name) => name.endsWith(".ts"));

  it("파일이 있다", () => {
    expect(files.length).toBeGreaterThanOrEqual(4);
  });

  it.each(files)("%s — 같은 폴더(./)만 가져오고 서버 모듈 · 경로 별칭 · zod 가 없다", (name) => {
    const source = readFileSync(join(dir, name), "utf8");
    const specifiers = [...source.matchAll(/\bfrom\s+["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']|\brequire\(\s*["']([^"']+)["']/g)].map(
      (m) => m[1] ?? m[2] ?? m[3],
    );
    for (const spec of specifiers) expect(spec, `${name}: ${spec}`).toMatch(/^\.\/[a-z-]+$/);
    expect(source).not.toMatch(/server-only|process\.env/);
  });
});

describe("X-Foldy-Client", () => {
  it("ios/1.2.3 · android/10.0.12 만 받는다", () => {
    expect(parseAppClientHeader("ios/1.2.3")).toEqual({ platform: "ios", version: "1.2.3" });
    expect(parseAppClientHeader("android/10.0.12")).toEqual({ platform: "android", version: "10.0.12" });
  });

  it.each(["", "web/1.2.3", "ios/1.2", "ios/1.2.3 ", " ios/1.2.3", "ios/1.2.3\nx", "ios/1.2.3<script>", "IOS/1.2.3", "ios/12345.1.1", null, undefined])(
    "%j 는 버린다",
    (value) => {
      expect(parseAppClientHeader(value)).toBeNull();
    },
  );
});

describe("Authorization: Bearer", () => {
  it("JWT 세 토막만", () => {
    expect(parseBearerAuthorization(`Bearer ${JWT}`)).toBe(JWT);
  });
  it.each([null, "", JWT, `bearer ${JWT}`, `Basic ${JWT}`, `Bearer  ${JWT}`, "Bearer aaa.bbb", "Bearer aaa.bbb.ccc.ddd", `Bearer ${JWT} x`, `Bearer ${"a".repeat(7000)}.b.c`])(
    "%j 거절",
    (value) => {
      expect(parseBearerAuthorization(value)).toBeNull();
    },
  );
});

describe("X-Foldy-Web-Session 모양(v1 <access> <refresh>)", () => {
  it("만든 것을 그대로 읽는다", () => {
    const value = encodeAppWebSessionHeader({ accessToken: JWT, refreshToken: "r_e-fresh1" });
    expect(value).toBe(`v1 ${JWT} r_e-fresh1`);
    expect(parseAppWebSessionHeader(value)).toEqual({ accessToken: JWT, refreshToken: "r_e-fresh1" });
  });
  it.each([
    null,
    "",
    `${JWT} refresh`,
    `v2 ${JWT} refresh`,
    `v1 ${JWT}`,
    `v1 ${JWT} refresh extra`,
    `v1  ${JWT} refresh`,
    `v1 notajwt refresh`,
    `v1 ${JWT} re fresh`,
    `v1 ${JWT} re;fresh`,
    `v1 ${JWT} ${"r".repeat(513)}`,
    `v1 ${"a".repeat(APP_WEB_SESSION_MAX_LENGTH)}.b.c refresh`,
  ])("%j 거절", (value) => {
    expect(parseAppWebSessionHeader(value)).toBeNull();
  });
});

describe("요청 몸통 파서 — 잘못된 모양", () => {
  it("비밀번호 로그인: 이메일은 소문자 · 공백 제거, 보안 문자는 없으면 null", () => {
    expect(parsePasswordLoginRequest({ email: "  Staff@Example.com ", password: "pw" })).toEqual({
      ok: true,
      value: { email: "staff@example.com", password: "pw", captchaToken: null },
    });
  });
  it.each([undefined, null, "x", 1, [], {}, { email: "a@b.c" }, { email: "nope", password: "pw" }, { email: 1, password: "pw" }, { email: "a@b.c", password: "" }, { email: "a@b.c", password: "p".repeat(1025) }, { email: "a@b.c", password: "pw", captchaToken: 3 }])(
    "비밀번호 로그인 %j 거절",
    (body) => {
      expect(parsePasswordLoginRequest(body).ok).toBe(false);
    },
  );
  it("로그아웃: 몸통이 없어도 된다, 있으면 JWT 모양", () => {
    expect(parseLogoutRequest(undefined)).toEqual({ ok: true, value: { webAccessToken: null } });
    expect(parseLogoutRequest({ webAccessToken: JWT })).toEqual({ ok: true, value: { webAccessToken: JWT } });
    expect(parseLogoutRequest({ webAccessToken: "x y" }).ok).toBe(false);
    expect(parseLogoutRequest("x").ok).toBe(false);
  });
  it.each([undefined, {}, { organizationId: "abc" }, { organizationId: 1 }, { organizationId: `${ORG}'; drop` }])("회사 바꾸기 %j 거절", (body) => {
    expect(parseSwitchOrganizationRequest(body).ok).toBe(false);
  });
  it("회사 바꾸기: UUID", () => {
    expect(parseSwitchOrganizationRequest({ organizationId: ORG.toUpperCase() })).toEqual({ ok: true, value: { organizationId: ORG } });
  });
});

describe("오류 키 → 상태 코드", () => {
  it("약속한 코드", () => {
    expect(APP_API_ERROR_STATUS.unauthorized).toBe(401);
    expect(APP_API_ERROR_STATUS.forbidden).toBe(403);
    expect(APP_API_ERROR_STATUS.locked).toBe(403);
    expect(APP_API_ERROR_STATUS.conflict).toBe(409);
    expect(APP_API_ERROR_STATUS.ip_limited).toBe(429);
    expect(APP_API_ERROR_STATUS.unavailable).toBe(503);
    expect(isAppApiErrorKey("locked")).toBe(true);
    expect(isAppApiErrorKey("toString")).toBe(false);
  });
});
