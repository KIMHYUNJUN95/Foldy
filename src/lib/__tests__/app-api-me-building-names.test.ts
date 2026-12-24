// `GET /api/app/v1/me` 의 `buildingNames` — 세션 회사 · 보는 사람 언어, 못 읽어도 로그인 · 메뉴는 그대로.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  session: null as unknown,
  catalog: (async () => ({ all: [] })) as (session: unknown) => Promise<unknown>,
  asked: [] as unknown[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/app-api/auth", () => ({
  requireAppSession: async () => ({ ok: true, value: { session: m.session } }),
}));
vi.mock("@/lib/app-api/me", () => ({ buildAppMe: () => ({ ok: true, menu: { main: ["x"] }, capabilities: ["c"] }) }));
vi.mock("@/lib/buildings/catalog", () => ({
  getSessionBuildingCatalog: (session: unknown) => {
    m.asked.push(session);
    return m.catalog(session);
  },
}));
vi.mock("@/lib/session-context", () => ({ hasOrganizationContext: () => true }));

import { GET } from "@/app/api/app/v1/me/route";

const ORG_A = "a0000000-0000-4000-8000-00000000000a";
const ORG_B = "b0000000-0000-4000-8000-00000000000b";
const record = (key: string, canonicalName: string, names: object) => ({ id: key, key, canonicalName, names, sortOrder: 0, status: "active", address: { ko: "비밀 주소" }, mapUrl: "https://maps.example/x" });
const CATALOGS: Record<string, unknown[]> = {
  [ORG_A]: [record("kabukicho", "가부키초", { ko: "가부키초", ja: "歌舞伎町", en: "Kabukicho" })],
  [ORG_B]: [record("blue", "Blue Loft", { ko: "블루 로프트", ja: null, en: "Blue Loft" })],
};
const sessionOf = (organizationId: string, preferredLanguage: string) => ({ user: { preferredLanguage }, organization: { id: organizationId } });
const call = async () => {
  const response = await GET(new Request("https://app.test/api/app/v1/me"));
  return { status: response.status, body: await response.json() };
};

beforeEach(() => {
  m.asked = [];
  m.catalog = async (session) => ({ all: CATALOGS[(session as { organization: { id: string } }).organization.id] ?? [] });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/app/v1/me — buildingNames", () => {
  it.each([["ko", "가부키초"], ["ja", "歌舞伎町"], ["en", "Kabukicho"]])("보는 사람 언어(%s)로", async (locale, shown) => {
    m.session = sessionOf(ORG_A, locale);
    const out = await call();
    expect(out.status).toBe(200);
    expect(out.body.buildingNames.names["가부키초"]).toBe(shown);
    expect(out.body.buildingNames.names.kabukicho).toBe(shown);
    expect(out.body.menu.main).toEqual(["x"]);
    expect(JSON.stringify(out.body)).not.toMatch(/비밀 주소|maps\.example/);
  });

  it("토큰이 가리키는 세션의 회사만 읽는다 — 회사를 바꾸면 새 회사 이름만", async () => {
    m.session = sessionOf(ORG_A, "en");
    const a = await call();
    m.session = sessionOf(ORG_B, "en");
    const b = await call();
    expect(m.asked).toEqual([sessionOf(ORG_A, "en"), sessionOf(ORG_B, "en")]);
    expect(JSON.stringify(a.body.buildingNames)).not.toMatch(/Blue Loft/);
    expect(JSON.stringify(b.body.buildingNames)).not.toMatch(/Kabukicho|가부키초|歌舞伎町/);
    expect(b.body.buildingNames.names["blue loft"]).toBe("Blue Loft");
    expect(b.body.buildingNames.aliases).toBeUndefined();
  });

  it("빈 회사 = 빈 표", async () => {
    m.session = sessionOf("c0000000-0000-4000-8000-00000000000c", "ko");
    expect((await call()).body.buildingNames).toEqual({ names: {} });
  });

  it("카탈로그 읽기가 던져도 200 — 칸만 빠지고 메뉴 · 권한은 그대로, 오류 내용은 기록하지 않는다", async () => {
    m.session = sessionOf(ORG_A, "ko");
    m.catalog = async () => {
      throw new Error("secret detail");
    };
    const out = await call();
    expect(out.status).toBe(200);
    expect("buildingNames" in out.body).toBe(false);
    expect(out.body.menu.main).toEqual(["x"]);
    expect(out.body.capabilities).toEqual(["c"]);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret detail");
  });

  it("표를 만들다 던져도(이상한 줄) 200 — 칸만 빠진다", async () => {
    m.session = sessionOf(ORG_A, "ko");
    m.catalog = async () => ({ all: [null] });
    const out = await call();
    expect(out.status).toBe(200);
    expect("buildingNames" in out.body).toBe(false);
  });
});
