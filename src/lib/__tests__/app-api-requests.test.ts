// 앱 「업무 요청」 사진 보기 주소 API(`POST /api/app/v1/requests/photo-urls`) — docs/planning/23a-rn-r2-design.md §7-30
//
// 토큰 → 세션 조립과 사진 판정(`request-image-access`)은 진짜 코드다(가짜는 인증 서버 · DB · 저장소). 보는 것: 웹 사진 라우트와 같은
// 판정을 쓰는지, 다른 회사 · 제한 폴더 · 안 보이는 행의 사진을 막는지, 한도 · 경로 모양이 틀리면 400 인지, 답이 캐시에 남지 않는지,
// 기록에 경로 · 사용자가 남지 않는지.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tokens: new Map<string, { sub: string; email: string }>(),
  identities: new Map<string, unknown>(),
  objects: [] as { name: string; owner_id: string | null }[],
  bugs: [] as Row[],
  /** 사용자 권한으로 보이는 행 — 표 → (머리말 회사, 사용자 토큰)마다. */
  visible: [] as { table: string; org: string; token: string; image_urls: string[] }[],
  userClients: [] as { org: string | null; token: string | null }[],
  signed: [] as string[],
  signFails: false,
  serviceThrows: false,
  cookieWrites: 0,
}));

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: <T>(fn: T) => fn }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, _key: string, options?: { accessToken?: () => Promise<string>; global?: { headers?: Record<string, string> } }) => {
    const org = options?.global?.headers?.["x-foldy-org"] ?? null;
    let token: string | null = null;
    const entry = { org, token: null as string | null };
    if (options?.accessToken) state.userClients.push(entry);
    return {
      auth: {
        getClaims: async (jwt: string) => {
          const found = state.tokens.get(jwt);
          return found
            ? { data: { claims: { ...found, role: "authenticated" } }, error: null }
            : { data: null, error: { name: "AuthInvalidJwtError", status: 400, message: "invalid JWT" } };
        },
        getUser: async (jwt: string) => {
          const found = state.tokens.get(jwt);
          return found ? { data: { user: { id: found.sub, email: found.email } }, error: null } : { data: { user: null }, error: { status: 401, message: "bad" } };
        },
      },
      // 사용자 권한(RLS) 읽기 — 머리말 회사 · 토큰으로 보이는 행만.
      from: (table: string) => {
        const filters: Row = {};
        let urls: string[] = [];
        const builder = {
          select: () => builder,
          eq: (col: string, value: unknown) => ((filters[col] = value), builder),
          is: () => builder,
          overlaps: (_col: string, values: string[]) => ((urls = values), builder),
          limit: () => builder,
          maybeSingle: async () => {
            token = (await options?.accessToken?.()) ?? null;
            entry.token = token;
            const wantedOrg = (filters.organization_id ?? filters["tasks.organization_id"]) as string;
            const hit = state.visible.find(
              (row) => row.table === table && row.org === org && row.org === wantedOrg && row.token === token && row.image_urls.some((url) => urls.includes(url)),
            );
            return { data: hit ? { id: "row" } : null, error: null };
          },
        };
        return builder;
      },
    };
  },
}));
vi.mock("@/lib/env", () => ({ getPublicSupabaseEnv: () => ({ url: "https://proj.supabase.test", anonKey: "anon" }) }));
vi.mock("@/lib/auth-attempt-limit", () => ({ readAccountLock: async () => "clear" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => void (state.cookieWrites += 1), delete: () => void (state.cookieWrites += 1) }),
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => {
    if (state.serviceThrows) throw new Error(`down while signing ${"11111111-1111-4111-8111-111111111111"}/lost-items/x/secret.jpg for someone@example.com`);
    return {
      from: (table: string) => {
        const filters: Row = {};
        const builder = {
          select: () => builder,
          eq: (col: string, value: unknown) => ((filters[col] = value), builder),
          maybeSingle: async () => ({
            data: (table === "bug_reports" ? state.bugs : []).find((row) => Object.entries(filters).every(([k, v]) => row[k] === v)) ?? null,
            error: null,
          }),
        };
        return builder;
      },
      rpc: async (_fn: string, args: { p_names: string[] }) => ({ data: state.objects.filter((o) => args.p_names.includes(o.name)), error: null }),
      storage: {
        from: () => ({
          createSignedUrl: async (path: string, ttl: number) => {
            state.signed.push(`${ttl}:${path}`);
            return state.signFails
              ? { data: null, error: { message: "Object not found" } }
              : { data: { signedUrl: `https://proj.supabase.test/storage/v1/object/sign/request-images/${path}?token=t` }, error: null };
          },
        }),
      },
    };
  },
}));
vi.mock("@/lib/identity-rows", async (orig) => ({
  ...(await orig<typeof import("@/lib/identity-rows")>()),
  getIdentityRows: async (userId: string) => state.identities.get(userId) ?? { profile: null, platformAdminRole: null, memberships: [] },
}));
vi.mock("@/lib/features", async (orig) => ({ ...(await orig<typeof import("@/lib/features")>()), getOrganizationFeatures: async () => [] }));

import { POST as photoUrlsRoute } from "@/app/api/app/v1/requests/photo-urls/route";
import { REQUEST_PHOTO_URLS_MAX, REQUEST_PHOTO_URLS_PATH, parseRequestPhotoUrls } from "@/lib/app-api/contract/requests";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const REC = uuid(900);
// mia = ORG_A 어드민(근태 관리 권한), aki · cho = ORG_A 스태프, beth = ORG_B 매니저, two = 두 회사 소속(지금 고른 회사는 ORG_A), op = 회사 없는 운영자.
const PEOPLE = { mia: uuid(1), aki: uuid(3), cho: uuid(4), beth: uuid(5), two: uuid(6), op: uuid(8) } as const;
type Person = keyof typeof PEOPLE;
const path = (folder: string, file = "a.jpg", org = ORG_A) => `${org}/${folder}/${REC}/${file}`;
const stored = (p: string) => `https://proj.supabase.test/storage/v1/object/public/request-images/${p}`;
type Tier = "admin" | "manager" | "staff";
const member = (org: string, tier: Tier) => ({
  organization_id: org, tier, status: "active", joined_at: "2026-01-01T00:00:00Z", organizations: { id: org, name: "회사", status: "active" }, teams: null,
});

function person(name: Person, orgs: string[], tier: Tier) {
  state.identities.set(PEOPLE[name], {
    profile: {
      id: PEOPLE[name], name, birth_date: null, gender: null, phone_number: "", preferred_language: "ko", last_used_organization_id: orgs[0] ?? null, bottom_nav_tabs: null,
      can_generate_report: false, nationality: "KR", name_ko: "", name_ja: "", name_en: "", name_katakana: "",
    },
    platformAdminRole: name === "op" ? "admin" : null,
    memberships: orgs.map((org) => member(org, tier)),
  });
}

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://proj.supabase.test");
  state.tokens = new Map((Object.keys(PEOPLE) as Person[]).map((name) => [`head.${name}.sign`, { sub: PEOPLE[name], email: `${name}@example.com` }]));
  state.identities = new Map();
  state.objects = [];
  state.bugs = [];
  state.visible = [];
  state.userClients = [];
  state.signed = [];
  state.signFails = false;
  state.serviceThrows = false;
  state.cookieWrites = 0;
  person("mia", [ORG_A], "admin");
  person("aki", [ORG_A], "staff");
  person("cho", [ORG_A], "staff");
  person("beth", [ORG_B], "manager");
  person("two", [ORG_A, ORG_B], "manager");
  person("op", [], "staff");
  errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  expect(state.cookieWrites).toBe(0);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

type Who = Person | "nobody" | null;
async function call(who: Who, body?: unknown) {
  const response = await photoUrlsRoute(
    new Request(`https://app.test${REQUEST_PHOTO_URLS_PATH}`, {
      method: "POST",
      headers: { ...(who ? { authorization: `Bearer head.${who}.sign` } : {}), "x-foldy-client": "ios/1.0.1", "user-agent": "FoldyStaff/5" },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }),
  );
  expect(response.headers.get("cache-control")).toBe("no-store");
  return { status: response.status, body: (await response.json()) as Row };
}
const urlsOf = async (who: Person, paths: string[]) => {
  const out = await call(who, { paths });
  expect(out.status).toBe(200);
  return (out.body.urls as { path: string; url: string | null }[]).map((item) => item.url);
};

describe("사진 보기 주소 — 누가 여는가(웹 사진 라우트와 같은 판정)", () => {
  it("같은 회사 사람은 고장 · 분실물 · 주문 사진의 5분 주소를 보낸 순서대로 받는다", async () => {
    const paths = [path("maintenance-reports"), path("lost-items", "b.jpg"), path("order-images", "c.jpg"), path("maintenance-resolutions")];
    const out = await call("aki", { paths });
    expect(out.status).toBe(200);
    expect(out.body).toEqual({
      ok: true,
      expiresInSeconds: 300,
      urls: paths.map((p) => ({ path: p, url: `https://proj.supabase.test/storage/v1/object/sign/request-images/${p}?token=t` })),
    });
    expect(state.signed).toEqual(paths.map((p) => `300:${p}`));
    // 행을 볼 필요가 없는 폴더에서는 사용자 클라이언트를 만들지 않는다.
    expect(state.userClients).toEqual([]);
  });

  it("다른 회사 사진은 열리지 않는다 — 서명도 하지 않는다", async () => {
    expect(await urlsOf("aki", [path("lost-items", "a.jpg", ORG_B), path("lost-items")])).toEqual([null, expect.stringContaining("/sign/")]);
    expect(state.signed).toEqual([`300:${path("lost-items")}`]);
  });

  it("두 회사 소속이어도 지금 고른 회사의 사진만 — 다른 소속 회사 것은 null", async () => {
    expect(await urlsOf("two", [path("maintenance-reports", "a.jpg", ORG_B), path("maintenance-reports")])).toEqual([null, expect.any(String)]);
    expect(state.signed).toHaveLength(1);
  });

  it("근태 정정 사진은 올린 본인이나 근태 관리 권한만", async () => {
    const p = path("attendance-corrections");
    state.objects = [{ name: p, owner_id: PEOPLE.aki }];
    expect(await urlsOf("cho", [p])).toEqual([null]);
    expect(await urlsOf("aki", [p])).toEqual([expect.any(String)]);
    expect(await urlsOf("mia", [p])).toEqual([expect.any(String)]);
  });

  it("할 일 사진은 그 행이 보이는 사람이나 올린 사람만 — 읽기는 서버가 정한 회사를 실은 사용자 클라이언트로", async () => {
    const p = path("task-images");
    state.objects = [{ name: p, owner_id: PEOPLE.mia }];
    state.visible = [{ table: "tasks", org: ORG_A, token: "head.aki.sign", image_urls: [stored(p)] }];
    expect(await urlsOf("cho", [p])).toEqual([null]);
    expect(await urlsOf("aki", [p, path("task-images", "b.jpg")])).toEqual([expect.any(String), null]);
    expect(await urlsOf("mia", [p])).toEqual([expect.any(String)]);
    // 요청 하나에 사용자 클라이언트는 하나, 회사는 세션의 회사.
    expect(state.userClients).toEqual([
      { org: ORG_A, token: "head.cho.sign" },
      { org: ORG_A, token: "head.aki.sign" },
      { org: ORG_A, token: "head.mia.sign" },
    ]);
  });

  it("버그 사진은 신고한 사람 · 검토자만", async () => {
    const p = path("bug-reports");
    state.bugs = [{ id: REC, organization_id: ORG_A, reported_by_user_id: PEOPLE.aki }];
    expect(await urlsOf("cho", [p])).toEqual([null]);
    expect(await urlsOf("aki", [p])).toEqual([expect.any(String)]);
  });

  it("파일이 없어 서명이 안 되면 그 줄만 null — 까닭은 알려 주지 않는다", async () => {
    state.signFails = true;
    const out = await call("aki", { paths: [path("lost-items")] });
    expect(out).toEqual({ status: 200, body: { ok: true, expiresInSeconds: 300, urls: [{ path: path("lost-items"), url: null }] } });
  });
});

describe("사진 보기 주소 — 세션 · 입력", () => {
  it("토큰이 없거나 틀리면 401, 회사 없는 운영자는 403", async () => {
    expect(await call(null, { paths: [path("lost-items")] })).toMatchObject({ status: 401, body: { ok: false, errorKey: "unauthorized" } });
    expect(await call("nobody", { paths: [path("lost-items")] })).toMatchObject({ status: 401 });
    expect(await call("op", { paths: [path("lost-items")] })).toMatchObject({ status: 403, body: { errorKey: "operator_only" } });
    expect(state.signed).toEqual([]);
  });

  it("한도를 넘거나 비었거나 모양이 틀리면 400 — 아무것도 서명하지 않는다", async () => {
    const many = Array.from({ length: REQUEST_PHOTO_URLS_MAX + 1 }, (_, i) => path("lost-items", `${i}.jpg`));
    for (const body of [undefined, "{", {}, { paths: [] }, { paths: many }, { paths: "x" }, { paths: [1] }, { paths: [""] }, { paths: ["x".repeat(301)] }]) {
      expect(await call("aki", body)).toEqual({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    }
    expect(state.signed).toEqual([]);
    expect((await call("aki", { paths: many.slice(1) })).status).toBe(200);
  });

  it("경로 장난은 하나만 섞여도 전체 400", async () => {
    const good = path("lost-items");
    const bad = [
      `${ORG_A}/lost-items/${REC}/../a.jpg`,
      // 칸 수(4)는 맞는 `..` — 칸 수 검사로는 안 걸리고 `.` · `..` 검사만 잡는다.
      `${ORG_A}/lost-items/../a.jpg`,
      `${ORG_A}/lost-items/${REC}/..`,
      `${ORG_A}/lost-items/${REC}/.`,
      `${ORG_A}/lost-items/${REC}`,
      `${ORG_A}/lost-items/${REC}/a.jpg/extra`,
      `${ORG_A}/unknown-folder/${REC}/a.jpg`,
      `not-a-uuid/lost-items/${REC}/a.jpg`,
      `${ORG_A}/lost-items/${REC}/a%2Fb.jpg`,
      `/${good}`,
      `${good}?x=1`,
      `https://proj.supabase.test/storage/v1/object/public/request-images/${good}`,
      `${ORG_A}/transport-reimbursements/${REC}/${REC}/a.jpg`,
    ];
    for (const p of bad) {
      expect(await call("aki", { paths: [good, p] })).toEqual({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    }
    expect(state.signed).toEqual([]);
  });

  it("같은 경로를 두 번 보내면 한 번만 답한다", async () => {
    const p = path("lost-items");
    expect(parseRequestPhotoUrls({ paths: [p, p] })).toEqual({ ok: true, value: { paths: [p] } });
    expect(await urlsOf("aki", [p, p])).toHaveLength(1);
  });

  it("서버 오류는 500 `failed` — 기록에 경로 · 사용자 · 메시지가 남지 않는다", async () => {
    state.serviceThrows = true;
    expect(await call("aki", { paths: [path("lost-items", "secret.jpg")] })).toEqual({ status: 500, body: { ok: false, errorKey: "failed" } });
    const logged = JSON.stringify(errorLog.mock.calls);
    expect(logged).toContain("photo-urls");
    for (const secret of ["secret.jpg", ORG_A, PEOPLE.aki, "example.com", "lost-items", "head.aki.sign"]) expect(logged).not.toContain(secret);
  });

  it("거절된 사진이 있어도 기록에 경로 · 사용자를 남기지 않는다", async () => {
    await urlsOf("aki", [path("lost-items", "a.jpg", ORG_B), path("attendance-corrections")]);
    const logged = JSON.stringify(errorLog.mock.calls);
    for (const secret of [ORG_B, REC, PEOPLE.aki, "a.jpg"]) expect(logged).not.toContain(secret);
  });
});

describe("사진 보기 주소 — 구조", () => {
  const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");

  it("웹 사진 라우트와 앱 API 가 같은 판정 함수를 부른다 — 판정을 따로 갖지 않는다", () => {
    const web = read("src/app/api/request-images/[...path]/route.ts");
    const app = read("src/lib/app-api/requests.ts");
    for (const source of [web, app]) {
      expect(source).toContain('from "@/lib/request-image-access"');
      for (const fn of ["checkRequestImageSegments(", "canOpenRequestImage(", "signRequestImage("]) expect(source).toContain(fn);
      expect(source).not.toContain("createSignedUrl");
      expect(source).not.toMatch(/capabilities\.includes|request_image_owners|bug_reports/);
    }
    // 앱 쪽은 쿠키 세션을 읽지 않는다.
    expect(app).not.toMatch(/getCurrentAppSession|getSupabaseServerClient|getSessionSupabaseClient|next\/headers/);
    expect(app).toContain('requireAppSession(request, "read")');
  });

  it("route 는 몸통만 부르고, 계약은 서버 모듈을 가져오지 않는다", () => {
    const route = read("src/app/api/app/v1/requests/photo-urls/route.ts");
    expect(route).toContain("handleRequestPhotoUrls(request)");
    expect(route).toContain('export const dynamic = "force-dynamic"');
    const contract = read("src/lib/app-api/contract/requests.ts");
    expect(contract).not.toMatch(/from "@\/|server-only/);
    expect(REQUEST_PHOTO_URLS_PATH).toBe("/api/app/v1/requests/photo-urls");
  });
});
