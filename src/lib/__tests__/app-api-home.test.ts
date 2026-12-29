// 앱 홈 읽기 API(`/api/app/v1/home` · `/home/building-map`) — docs/planning/23a-rn-r2-design.md §7-18
//
// 웹 홈 페이지(쿠키 세션)를 실제로 그린 것과 앱 API(Bearer 세션) 응답을 **같은 가짜 DB · 같은 사람**으로 비교한다. 사용자 클라이언트는
// RLS 를 흉내 낸다(내 회사 줄만 · 스태프의 청소는 자기 것만 · 로그인 없으면 0줄) — 쿠키 클라이언트를 잘못 쓰면 자료가 비어 드러난다.
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));

type FakeClient = { from: (table: string) => unknown; rpc: (name: string, args: unknown) => unknown };
type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tokens: new Map<string, { sub: string; email: string }>(),
  cookieClaims: null as null | { sub: string; email?: string },
  identities: new Map<string, { memberships: { organization_id: string; tier: string; status: string }[] }>(),
  tables: {} as Record<string, Record<string, unknown>[]>,
  /** 읽기가 실패할 표 — `service:표` 또는 `user:표`. */
  failing: new Set<string>(),
  /** 읽은 표(`service:표` · `user:표`) — 같은 조회를 두 번 하지 않는지. */
  reads: [] as string[],
  cookieClients: 0,
  /** 요청 사이 캐시(건물 카탈로그). */
  cache: new Map<string, string>(),
  /** 앞의 n 번만 실패할 표. */
  failingTimes: new Map<string, number>(),
  /** 건물 카탈로그를 읽기 시작할 때 — 요청 도중 시각을 넘기는 데 쓴다. */
  onCatalogRead: null as null | (() => void),
}));

function failingQuery() {
  const result = { data: null, error: { code: "XX000", message: "secret detail" } };
  const query: unknown = new Proxy({}, { get: (_t, key) => (key === "then" ? (resolve: (v: unknown) => unknown) => Promise.resolve(resolve(result)) : () => query) });
  return query;
}
function clientOver(kind: "service" | "user", tables: Record<string, Row[]>): FakeClient {
  const fake = createFakeSupabase(tables, {
    org_support_access_grants: (args) => ({ data: (state.tables.support_grants ?? []).filter((row) => row.org === args.p_org), error: null }),
  }).client;
  return {
    from: (table) => {
      state.reads.push(`${kind}:${table}`);
      const left = state.failingTimes.get(`${kind}:${table}`) ?? 0;
      if (left > 0) state.failingTimes.set(`${kind}:${table}`, left - 1);
      return left > 0 || state.failing.has(`${kind}:${table}`) ? failingQuery() : fake.from(table);
    },
    rpc: async (name, args) => (state.failing.has(`${kind}:${name}`) ? { data: null, error: { code: "XX000" } } : fake.rpc(name, args)),
  };
}
/** RLS 흉내 — 활성 소속 회사(머리말이 있으면 그 회사)만, 스태프의 청소 기록은 자기 것만. 사람이 없으면 아무 줄도 없다. */
function userClient(userId: string | null, organizationHeader: string | null): FakeClient {
  const memberships = (userId ? state.identities.get(userId)?.memberships : null) ?? [];
  const tierOf = new Map(memberships.filter((m) => m.status === "active").map((m) => [m.organization_id, m.tier]));
  const visible = (table: string, row: Row) => {
    if (!userId) return false;
    if (table === "platform_notices" || table === "profiles") return true;
    const org = String(row.organization_id);
    if (!tierOf.has(org) || (organizationHeader && org !== organizationHeader)) return false;
    return table !== "cleaning_sessions" || tierOf.get(org) !== "staff" || row.staff_user_id === userId;
  };
  return clientOver("user", Object.fromEntries(Object.entries(state.tables).map(([table, rows]) => [table, rows.filter((row) => visible(table, row))])));
}

vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, _key: string, options?: { accessToken?: () => Promise<string>; global?: { headers?: Record<string, string> } }) => {
    const organizationHeader = options?.global?.headers?.["x-foldy-org"] ?? null;
    let bound: Promise<FakeClient> | null = null;
    const ready = () => (bound ??= (options?.accessToken?.() ?? Promise.resolve("")).then((token) => userClient(state.tokens.get(token)?.sub ?? null, organizationHeader)));
    return {
      auth: {
        getClaims: async (token: string) => {
          if (token === "head.expired.sign") throw new Error("JWT has expired");
          const found = state.tokens.get(token);
          return found
            ? { data: { claims: { sub: found.sub, email: found.email, role: "authenticated" } }, error: null }
            : { data: null, error: { name: "AuthInvalidJwtError", status: 400, message: "invalid JWT" } };
        },
        getUser: async (token: string) => {
          const found = state.tokens.get(token);
          return found ? { data: { user: { id: found.sub, email: found.email } }, error: null } : { data: { user: null }, error: { status: 401 } };
        },
      },
      // 토큰은 비동기로 온다 — 질의를 적어 두었다가 기다릴 때 돌린다.
      from: (table: string) => {
        const steps: [string, unknown[]][] = [];
        const query: unknown = new Proxy({}, {
          get: (_t, key: string) =>
            key === "then"
              ? (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
                  ready()
                    .then((client) => steps.reduce((q, [name, args]) => (q as Record<string, (...a: unknown[]) => unknown>)[name](...args), client.from(table)))
                    .then(resolve, reject)
              : (...args: unknown[]) => {
                  steps.push([key, args]);
                  return query;
                },
        });
        return query;
      },
      rpc: async (name: string, args: unknown) => (await ready()).rpc(name, args),
    };
  },
}));
vi.mock("@/lib/env", () => ({ getPublicSupabaseEnv: () => ({ url: "https://x.supabase.test", anonKey: "anon" }) }));
vi.mock("@/lib/auth-attempt-limit", () => ({ readAccountLock: async () => "clear" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} }),
}));
vi.mock("@/lib/supabase/server", () => {
  const make = (organizationId: string | null) => {
    state.cookieClients += 1;
    return {
      ...userClient(state.cookieClaims?.sub ?? null, organizationId),
      auth: { getClaims: async () => (state.cookieClaims ? { data: { claims: state.cookieClaims }, error: null } : { data: null, error: { message: "no session" } }) },
    };
  };
  return {
    SELECTED_ORGANIZATION_HEADER: "x-foldy-org",
    getSupabaseServerClient: async (options: { organizationId?: string } = {}) => make(options.organizationId ?? null),
    getSessionSupabaseClient: async (session: { organization: { id: string } }) => make(session.organization.id),
  };
});
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => clientOver("service", state.tables as Record<string, Row[]>) }));
vi.mock("@/lib/identity-rows", async (orig) => ({
  ...(await orig<typeof import("@/lib/identity-rows")>()),
  getIdentityRows: async (userId: string) => state.identities.get(userId) ?? { profile: null, platformAdminRole: null, memberships: [] },
}));
vi.mock("@/lib/features", async (orig) => ({ ...(await orig<typeof import("@/lib/features")>()), getOrganizationFeatures: async () => [] }));
/** 진짜 `unstable_cache` 처럼 — 성공한 값만 JSON 으로 남기고 던진 것은 남기지 않는다. 건물 로더(`buildings/catalog.ts`)는 진짜 코드다. */
vi.mock("next/cache", () => ({
  revalidateTag: () => {},
  revalidatePath: () => {},
  unstable_cache: (read: () => Promise<unknown>, key: string[]) => async () => {
    const id = key.join("|");
    if (!state.cache.has(id)) state.cache.set(id, JSON.stringify(await read()));
    return JSON.parse(state.cache.get(id)!);
  },
}));
/** 진짜 함수 그대로, 부르는 순간만 알린다 — 두 길 모두 `now` 를 정한 바로 뒤, 다른 읽기보다 먼저 부른다. */
vi.mock("@/lib/app-api/building-catalog", async (orig) => {
  const real = await orig<typeof import("@/lib/app-api/building-catalog")>();
  return {
    loadAppBuildingCatalog: (session: Parameters<typeof real.loadAppBuildingCatalog>[0]) => {
      state.onCatalogRead?.();
      return real.loadAppBuildingCatalog(session);
    },
  };
});
/** 회사마다 다른 시간대 — 안 적힌 회사는 도쿄, null 이면 못 읽음(진짜 도우미처럼 던진다). */
const timezones = vi.hoisted(() => new Map<string, string | null>());
vi.mock("@/lib/org-locale", () => ({
  getOrgLocale: async (organizationId: string) => {
    const timezone = timezones.has(organizationId) ? timezones.get(organizationId) : "Asia/Tokyo";
    if (!timezone) throw new Error("org_locale_read_failed: test");
    return { timezone };
  },
}));
// 웹 홈의 껍데기 — 본문(HomeBody)과 건물 지도는 진짜 코드를 부른다.
vi.mock("@/lib/nav-badges", () => ({ getMobileNavBadges: async () => ({}) }));
vi.mock("@/components/shell/mobile-shell", () => ({ MobileShell: () => null }));
vi.mock("@/components/shared/beds24-live-refresh", () => ({ Beds24LiveRefresh: function Beds24LiveRefresh() { return null; } }));
vi.mock("@/components/shared/live-refresh", () => ({ LiveRefresh: function LiveRefresh() { return null; } }));
vi.mock("@/components/announcements/announcement-popup", () => ({ AnnouncementPopup: () => null }));
vi.mock("@/components/admin/dashboard-building-map", () => ({ DashboardBuildingMap: () => null }));

import MobileHomePage from "@/app/mobile/page";
import { GET as mapRoute } from "@/app/api/app/v1/home/building-map/route";
import { GET as homeRoute } from "@/app/api/app/v1/home/route";
import { HomeBuildingMap } from "@/components/mobile/home-building-map";
import { HomeCheckInOut } from "@/components/mobile/home-checkinout";
import { loadHomeBands } from "@/components/shared/platform-notice-slot";
import { getHomePopupAnnouncements } from "@/lib/announcements";
import type { AppHomeActivity, AppHomeBuildingMapSuccess, AppHomeCleaningTask, AppHomeSuccess } from "@/lib/app-api/contract/home";
import { HOME_BUILDING_MAP_PATH, HOME_PATH } from "@/lib/app-api/contract/home";
import { resolveCleaningTaskLabel } from "@/lib/dashboard-format";
import { getActivityWhat } from "@/lib/home-activity";
import { getDictionary, type Dictionary, type Locale } from "@/lib/i18n";
import { getCurrentAppSession } from "@/lib/session";
import { buildLegacyBuildingSeedRows } from "../../../scripts/dev/buildings-seed-data";
import { seedRowToBuildingRow, TEST_BUILDING_ORDER, testBuildingNames } from "./fixtures/building-catalog";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const ORG_EMPTY = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-12-28T03:00:00.000Z");
const TODAY = "2026-12-28";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PEOPLE = {
  adminA: uuid(1), managerA: uuid(2), staffA: uuid(3),
  adminB: uuid(4), managerB: uuid(5), staffB: uuid(6),
  adminEmpty: uuid(7), managerEmpty: uuid(8), staffEmpty: uuid(9),
  multi: uuid(10), operatorOnly: uuid(11),
} as const;
type Person = keyof typeof PEOPLE;
const COMPANY_PEOPLE = (Object.keys(PEOPLE) as Person[]).filter((name) => name !== "operatorOnly");
const LOCALES: Locale[] = ["ko", "ja", "en"];
const tokenOf = (name: Person) => `head.${name}.sign`;
const [BUILDING_1, BUILDING_2] = TEST_BUILDING_ORDER;

function membership(orgId: string, tier: string, extra: Row = {}) {
  return {
    organization_id: orgId, tier, status: "active", joined_at: "2026-01-01T00:00:00Z",
    organizations: { id: orgId, name: `회사-${orgId.slice(0, 4)}`, status: "active" }, teams: null, ...extra,
  };
}
function person(name: Person, memberships: ReturnType<typeof membership>[], locale: Locale, extra: Row = {}, platformAdminRole: string | null = null) {
  state.identities.set(PEOPLE[name], {
    profile: {
      id: PEOPLE[name], name, birth_date: null, gender: null, phone_number: "", preferred_language: locale, last_used_organization_id: null,
      bottom_nav_tabs: null, can_generate_report: false, nationality: "KR", name_ko: "", name_ja: "", name_en: "", name_katakana: "", ...extra,
    },
    platformAdminRole,
    memberships,
  } as never);
}
function people(locale: Locale) {
  state.identities.clear();
  for (const [suffix, org] of [["A", ORG_A], ["B", ORG_B], ["Empty", ORG_EMPTY]] as const) {
    for (const tier of ["admin", "manager", "staff"] as const) person(`${tier}${suffix}` as Person, [membership(org, tier)], locale);
  }
  person("multi", [membership(ORG_A, "admin"), membership(ORG_B, "staff")], locale, { last_used_organization_id: ORG_B });
  person("operatorOnly", [], locale, {}, "admin");
}

/** 회사 하나의 자료 — 글자에 회사 이름표(`tag`)를 넣어 섞이면 드러나게. */
function company(org: string, tag: string, buildings: [string, string], base: number, staff: { admin: string; staff: string }) {
  const [one, two] = buildings;
  const id = (n: number) => uuid(base + n);
  const room = (n: number, property: string, label: string) => ({
    id: id(n), organization_id: org, property_id: id(90), properties: { name: property }, external_room_id: `${base + n}`, room_label: label,
    status: "active", external_provider: "beds24", external_minimum_stay: 2,
  });
  const reservation = (n: number, property: string, label: string, checkIn: string, checkOut: string, over: Row = {}) => ({
    id: id(n), organization_id: org, guest_name: `손님-${tag}-${n}`, property_name: property, room_label: label, source: "Airbnb",
    check_in_date: checkIn, check_out_date: checkOut, status: "confirmed", raw_payload: {}, created_at: "2026-12-01T00:00:00+00:00", ...over,
  });
  const cleaning = (n: number, who: string, label: string, over: Row = {}) => ({
    id: id(n), organization_id: org, staff_user_id: who, room_label: label, task_label: "checkout", cleaning_date: TODAY, status: "completed",
    started_at: "2026-12-28T00:30:00+00:00", completed_at: "2026-12-28T01:00:00+00:00", closed_without_cleaning: false, ...over,
  });
  return {
    rooms: [room(1, one, "201"), room(2, one, "202"), room(3, two, "101")],
    reservations: [
      reservation(10, one, "202", TODAY, "2026-12-30"),
      reservation(11, one, "201", TODAY, "2026-12-29"),
      reservation(12, two, "101", "2026-12-25", TODAY, { guest_name: null }),
      reservation(13, one, "201", TODAY, "2026-12-30", { status: "cancelled" }),
      reservation(14, two, "101", "2027-01-05", "2027-01-08", { created_at: "2026-12-28T02:00:00+00:00", source: "Booking.com" }),
    ],
    cleaning_sessions: [
      cleaning(20, staff.staff, `${one} 201`),
      cleaning(21, staff.admin, `${two} 101`, { task_label: "손님이 두고 간 침구", completed_at: "2026-12-28T02:30:00+00:00" }),
      cleaning(22, staff.staff, `${one} 202`, { status: "in_progress", completed_at: null, started_at: "2026-12-28T02:40:00+00:00", task_label: "deep_clean" }),
    ],
    lost_items: [{ id: id(30), organization_id: org, room_label: `${one} 201`, created_at: "2026-12-28T01:10:00+00:00" }],
    maintenance_reports: [{ id: id(31), organization_id: org, room_label: "-", property_name: two, is_building_only: true, created_at: "2026-12-28T01:20:00+00:00" }],
    order_requests: [{ id: id(32), organization_id: org, building_name: one, room_label: "-", created_at: "2026-12-28T01:30:00+00:00" }],
    linen_return_records: [{ id: id(33), organization_id: org, building_name: two, created_at: "2026-12-27T14:59:00+00:00" }],
    announcements: [
      { id: id(40), organization_id: org, title: `중요-${tag}`, content: "본문", status: "published", is_important: true, published_at: "2026-12-20T00:00:00+00:00", show_popup_on_app_open: true, popup_until: null, image_urls: [`https://img.test/${tag}.jpg`], is_pinned: false, created_at: "2026-12-20T00:00:00+00:00" },
      { id: id(41), organization_id: org, title: `읽은-${tag}`, content: "본문", status: "published", is_important: false, published_at: "2026-12-21T00:00:00+00:00", show_popup_on_app_open: true, popup_until: null, image_urls: [], is_pinned: false, created_at: "2026-12-21T00:00:00+00:00" },
    ],
    announcement_reads: Object.values(PEOPLE).map((user_id) => ({ organization_id: org, user_id, announcement_id: id(41) })),
    announcement_popup_dismissals: [],
    attendance_sessions: [
      { id: id(50), organization_id: org, user_id: staff.staff, status: "open", operating_date: TODAY, clock_in_at: "2026-12-28T00:01:00+00:00", clock_in_site_id: id(60) },
      { id: id(51), organization_id: org, user_id: staff.admin, status: "open", operating_date: TODAY, clock_in_at: "2026-12-28T00:30:00+00:00", clock_in_site_id: id(60) },
    ],
    attendance_breaks: [{ organization_id: org, session_id: id(51), started_at: "2026-12-28T02:00:00+00:00", ended_at: null }],
    attendance_sites: [{ id: id(60), organization_id: org, name: one, properties: null }],
    cleaning_assignments: [],
    support_grants: [
      { org, grant_id: id(70), operator_name: `운영자-${tag}`, reason: "문의\n확인", status: "requested", display_status: "requested", requested_at: "2026-12-28T01:00:00Z", decided_at: null, expires_at: null, revoked_at: null, duration_hours: 4, decision_note: null },
      { org, grant_id: id(71), operator_name: null, reason: "둘째", status: "requested", display_status: "requested", requested_at: "2026-12-28T02:00:00Z", decided_at: null, expires_at: null, revoked_at: null, duration_hours: 8, decision_note: null },
    ],
  } satisfies Record<string, Row[]>;
}
function seed() {
  const a = company(ORG_A, "AAA", [BUILDING_1, BUILDING_2], 1000, { admin: PEOPLE.adminA, staff: PEOPLE.staffA }) as Record<string, Row[]>;
  const b = company(ORG_B, "BBB", ["Blue Loft", "Blue Loft"], 2000, { admin: PEOPLE.adminB, staff: PEOPLE.staffB }) as Record<string, Row[]>;
  state.tables = Object.fromEntries(Object.keys(a).map((table) => [table, [...a[table], ...b[table]]]));
  const rows = buildLegacyBuildingSeedRows().map((row) => seedRowToBuildingRow(row, ORG_A));
  state.tables.buildings = [
    ...rows,
    {
      ...rows[0], id: "blue", organization_id: ORG_B, building_key: "blue", canonical_name: "Blue Loft", kind: "house", sort_order: 1,
      name_ko: "블루 로프트", name_ja: "ブルーロフト", name_en: "Blue Loft", name_aliases: [], map_style: { mapLabel: "BLUE", floors: 2, size: [2, 1] },
    },
  ] as Row[];
  state.tables.profiles = Object.entries(PEOPLE).map(([name, id]) => ({ id, name: `직원-${name}` }));
  state.tables.platform_notices = [
    { id: uuid(80), title_ko: "점검", title_ja: "メンテ", title_en: "Maintenance", body_ko: "내용", body_ja: "内容", body_en: "Details", severity: "warning", starts_at: "2026-12-27T00:00:00+00:00", ends_at: "2026-12-29T00:00:00+00:00", updated_at: "2026-12-27T00:00:00+00:00" },
  ];
}

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  state.tokens = new Map((Object.keys(PEOPLE) as Person[]).map((name) => [tokenOf(name), { sub: PEOPLE[name], email: `${name}@example.com` }]));
  state.cookieClaims = null;
  state.failing.clear();
  state.failingTimes.clear();
  state.cache.clear();
  state.onCatalogRead = null;
  people("ko");
  seed();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ── 부르는 도우미 ────────────────────────────────────────────────────────────────────────────────

async function call(route: (request: Request) => Promise<Response>, path: string, token: string | null, headers: Record<string, string> = {}) {
  state.cookieClients = 0;
  state.reads = [];
  const response = await route(new Request(`https://app.test${path}`, { headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } }));
  const text = await response.text();
  expect(response.headers.get("cache-control")).toBe("no-store");
  // 쿠키 클라이언트는 한 번도 만들지 않는다 — 만들면 토큰만 가진 앱에는 빈 자료가 간다.
  expect(state.cookieClients).toBe(0);
  return { status: response.status, body: JSON.parse(text), text };
}
const home = async (name: Person) => {
  const out = await call(homeRoute, HOME_PATH, tokenOf(name));
  expect(out.status).toBe(200);
  return out as { status: number; body: AppHomeSuccess; text: string };
};
const map = (name: Person) => call(mapRoute, HOME_BUILDING_MAP_PATH, tokenOf(name));

function elementsOf(node: ReactNode, out: ReactElement<Row>[] = []): ReactElement<Row>[] {
  if (Array.isArray(node)) node.forEach((child) => elementsOf(child, out));
  else if (node && typeof node === "object" && "props" in node) {
    const element = node as ReactElement<Row>;
    out.push(element);
    elementsOf(element.props.children as ReactNode, out);
  }
  return out;
}
/** 그 사람의 쿠키로 웹 홈을 진짜 그린다. */
async function web(name: Person) {
  state.cookieClaims = { sub: PEOPLE[name], email: `${name}@example.com` };
  try {
    const page = elementsOf(await MobileHomePage());
    const body = page.find((el) => typeof el.type === "function" && "data" in el.props && "dictionary" in el.props)!;
    const tree = elementsOf(await (body.type as (props: unknown) => Promise<ReactNode>)(body.props));
    const block = (part: string) => {
      const el = tree.find((node) => node.props.className === `hm__blk hm__blk--${part}`)!;
      return renderToStaticMarkup(el).replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, "|").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").split("|").filter(Boolean);
    };
    const session = (await getCurrentAppSession())!;
    const mapElement = tree.find((el) => el.type === HomeBuildingMap)!;
    const mapTree = elementsOf(await HomeBuildingMap(mapElement.props as never));
    return {
      title: renderToStaticMarkup(page.find((el) => el.type === "h1")!).replace(/<[^>]+>/g, ""),
      live: page.filter((el) => "organizationId" in el.props || "sources" in el.props).map((el) => el.props),
      clock: block("hero"), notice: block("notice"), task: block("task"), log: block("log"),
      checkInOut: tree.find((el) => el.type === HomeCheckInOut)?.props,
      popups: await getHomePopupAnnouncements(session),
      bands: await loadHomeBands(session),
      map: (mapTree.find((el) => "data" in el.props)?.props.data ?? null) as null | { buildings: { property: string; label: string; checkIns: number }[]; feed: Row[] },
    };
  } finally {
    state.cookieClaims = null;
  }
}

/** 앱이 사전으로 청소 종류를 그리는 방법 — 모르는 키는 「청소」. */
const taskText = (task: AppHomeCleaningTask, c: Dictionary["cleaning"]) =>
  !task ? "" : "text" in task ? task.text : resolveCleaningTaskLabel(task.key, c.taskOptions, c.taskUnknown);
function activityLines(items: AppHomeActivity[], d: Dictionary): string[] {
  return items.flatMap((item) => [
    getActivityWhat(item.type, d.mobile.homeActivityWhat, item.task && "key" in item.task ? item.task.key : null, taskText(item.task, d.cleaning)),
    ...(item.place ? [item.place] : []),
    item.timeLabel,
  ]);
}

// ── 시험 ─────────────────────────────────────────────────────────────────────────────────────────

describe("GET /home — 웹 홈이 그리는 것과 같은 값", () => {
  it.each(LOCALES.flatMap((locale) => COMPANY_PEOPLE.map((name) => [locale, name] as const)))("%s · %s", async (locale, name) => {
    people(locale);
    const shown = await web(name);
    const { body } = await home(name);
    const d = getDictionary(locale);
    const m = d.mobile;

    expect(body.dateTitle).toBe(shown.title);
    expect(body.today).toBe(TODAY);
    expect(body.serverNow).toBe(NOW.toISOString());

    if (body.clock.status === "ok") {
      expect(shown.clock).toContain(body.clock.data.state === "on_break" ? d.attendance.ringOnBreak : d.attendance.ringWorking);
      expect(shown.clock).toEqual(expect.arrayContaining([body.clock.data.siteName, body.clock.data.clockInTimeLabel]));
    } else {
      expect(body.clock).toEqual({ status: "empty" });
      expect(shown.clock).toContain(m.homeClockBefore);
    }

    if (body.notice.important.status === "ok") expect(shown.notice).toContain(body.notice.important.data.title);
    else expect([body.notice.important, shown.notice]).toEqual([{ status: "empty" }, []]);
    expect(body.notice.popups.status === "ok" ? body.notice.popups.data.map((p) => [p.id, p.title, p.content, p.isImportant, p.publishedAt, p.imageUrls]) : []).toEqual(
      shown.popups.map((p) => [p.id, p.title, p.content, p.isImportant, p.publishedAt, p.imageUrls]),
    );

    const groups = body.checkInOut.status === "ok" ? [body.checkInOut.data.checkIns.groups, body.checkInOut.data.checkOuts.groups] : [[], []];
    expect(groups).toEqual([shown.checkInOut?.checkIns, shown.checkInOut?.checkOuts]);

    if (body.cleaning.status === "ok") expect(shown.task).toEqual(expect.arrayContaining([body.cleaning.data.place, taskText(body.cleaning.data.task, d.cleaning)]));
    else expect([body.cleaning, shown.task.at(-1)]).toEqual([{ status: "empty" }, m.homeActiveTaskNone]);

    expect(shown.log.slice(1)).toEqual(body.activity.status === "ok" ? activityLines(body.activity.data, d) : [m.homeActivityEmpty]);

    expect(body.bands.platformNotices).toEqual({ status: "ok", data: shown.bands.notices });
    const [first] = shown.bands.supportPending;
    expect(body.bands.supportRequests).toEqual(
      first
        ? { status: "ok", data: { count: shown.bands.supportPending.length, operatorName: first.operatorName, reason: "문의 확인", durationHours: 4, href: "/mobile/settings/integrations/support-access" } }
        : { status: "empty" },
    );
    expect(shown.live).toEqual([{ organizationId: body.live.broadcast.topic.split(":")[1] }, { sources: body.live.tables }]);
  });

  it("비교가 빈 값끼리가 아니다 — 고정한 기대값", async () => {
    const names = testBuildingNames("ja");
    people("ja");
    const { body: staff } = await home("staffA");
    expect(staff.clock).toEqual({ status: "ok", data: { state: "working", clockInAt: "2026-12-28T00:01:00+00:00", clockInTimeLabel: "09:01", siteName: names[BUILDING_1] } });
    expect(staff.cleaning).toMatchObject({ status: "ok", data: { place: expect.stringContaining(names[BUILDING_1]), task: { key: "deep_clean" } } });
    expect(staff.checkInOut).toMatchObject({ status: "ok", data: { checkIns: { count: 2 }, checkOuts: { count: 1, groups: [{ label: names[BUILDING_2], items: [{ guestName: "" }] }] } } });
    expect(staff.bands.supportRequests).toEqual({ status: "empty" });
    const { body: admin } = await home("adminA");
    expect(admin.clock).toMatchObject({ status: "ok", data: { state: "on_break" } });
    expect(admin.bands.supportRequests).toMatchObject({ status: "ok", data: { count: 2, operatorName: "운영자-AAA" } });
    // 스태프는 자기 청소만, 어드민은 회사 전체. 린넨은 어제(도쿄 23:59) 것이라 빠진다.
    const kinds = (home: AppHomeSuccess) => (home.activity.status === "ok" ? home.activity.data.map((a) => a.type) : []);
    expect(kinds(staff)).toEqual(["order_requested", "maintenance_reported", "lost_item_reported", "cleaning_completed"]);
    expect(kinds(admin)).toEqual(["cleaning_completed", ...kinds(staff)]);
    expect(admin.activity).toMatchObject({ data: [{ task: { text: "손님이 두고 간 침구" }, timeLabel: "11:30" }, {}, {}, {}, {}] });
    expect(admin.notice.popups).toMatchObject({ status: "ok", data: [{ title: "중요-AAA" }] });
  });

  it("빈 회사 — 오류 없이 모두 empty(플랫폼 안내만 있다)", async () => {
    const { body } = await home("adminEmpty");
    for (const part of [body.clock, body.notice.important, body.notice.popups, body.checkInOut, body.cleaning, body.activity]) expect(part).toEqual({ status: "empty" });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("같은 조회를 두 번 하지 않는다 — 건물 카탈로그 한 번, 표마다 한 번", async () => {
    state.cache.clear();
    await home("staffA");
    expect(state.reads.filter((key) => key === "service:buildings")).toHaveLength(1);
    const counts = state.reads.reduce<Record<string, number>>((all, key) => ({ ...all, [key]: (all[key] ?? 0) + 1 }), {});
    // 공지(중요 · 팝업)와 청소(내 진행 중 · 오늘 기록)는 서로 다른 질의 둘이다.
    expect(Object.entries(counts).filter(([, n]) => n > 1)).toEqual([["user:announcements", 2], ["user:cleaning_sessions", 2]].sort() as never);
  });
});

describe("회사 격리", () => {
  it.each(COMPANY_PEOPLE)("%s — 다른 회사 글자가 한 글자도 없다", async (name) => {
    const mine = name === "multi" || name.endsWith("B") ? "BBB" : name.endsWith("A") ? "AAA" : null;
    const texts = [(await home(name)).text, (await map(name)).text];
    for (const tag of ["AAA", "BBB"].filter((t) => t !== mine)) for (const text of texts) expect(text).not.toContain(tag);
    if (mine) expect(texts[0]).toContain(mine);
  });

  it("요청이 회사를 고를 수 없다 — x-foldy-org · 주소의 회사 id 무시", async () => {
    const plain = await home("staffA");
    const forged = await call(homeRoute, `${HOME_PATH}?organizationId=${ORG_B}`, tokenOf("staffA"), { "x-foldy-org": ORG_B });
    expect(forged.body).toEqual(plain.body);
  });
});

describe("인증", () => {
  it.each([["토큰 없음", null], ["만료", "head.expired.sign"], ["위조", "head.nobody.sign"]])("%s → 401, 읽기 없음", async (_label, token) => {
    for (const [route, path] of [[homeRoute, HOME_PATH], [mapRoute, HOME_BUILDING_MAP_PATH]] as const) {
      const out = await call(route, path, token);
      expect(out).toMatchObject({ status: 401, body: { ok: false, errorKey: "unauthorized" } });
      expect(state.reads).toEqual([]);
    }
  });

  it("쿠키만 보낸 요청 → 401", async () => {
    state.cookieClaims = { sub: PEOPLE.adminA };
    expect((await call(homeRoute, HOME_PATH, null, { cookie: "sb-access-token=x" })).status).toBe(401);
  });

  it("회사 없는 운영자 → 403, 소속 정지 → 403", async () => {
    expect((await call(homeRoute, HOME_PATH, tokenOf("operatorOnly"))).body.errorKey).toBe("operator_only");
    person("staffA", [membership(ORG_A, "staff", { status: "suspended" })], "ko");
    expect((await call(homeRoute, HOME_PATH, tokenOf("staffA"))).status).toBe(403);
  });
});

describe("구역 하나가 실패해도 나머지는 온다", () => {
  const statuses = (body: AppHomeSuccess) => ({
    clock: body.clock.status, important: body.notice.important.status, popups: body.notice.popups.status, checkInOut: body.checkInOut.status,
    cleaning: body.cleaning.status, activity: body.activity.status, platformNotices: body.bands.platformNotices.status, supportRequests: body.bands.supportRequests.status,
  });
  it.each([
    ["service:attendance_sessions", ["clock"]],
    ["service:attendance_breaks", ["clock"]],
    ["service:reservations", ["checkInOut"]],
    ["user:rooms", ["checkInOut"]],
    ["user:lost_items", ["activity"]],
    ["user:cleaning_sessions", ["cleaning", "activity"]],
    ["user:announcements", ["important", "popups"]],
    ["service:announcement_reads", ["popups"]],
    ["service:announcement_popup_dismissals", ["popups"]],
    ["user:platform_notices", ["platformNotices"]],
    ["user:org_support_access_grants", ["supportRequests"]],
  ])("%s", async (table, broken) => {
    const before = statuses((await home("adminA")).body);
    state.failing.add(table);
    const { body, text } = await home("adminA");
    expect(statuses(body)).toEqual({ ...before, ...Object.fromEntries(broken.map((key) => [key, "error"])) });
    expect(text + JSON.stringify(errorSpy.mock.calls)).not.toContain("secret detail");
  });

  it("근무 중인 사람의 근무 줄을 못 읽으면 「출근 전」(empty)이 아니라 error — 웹 홈도 「출근 전」으로 그리지 않는다", async () => {
    expect((await home("staffA")).body.clock.status).toBe("ok");
    state.failing.add("service:attendance_sessions");
    expect((await home("staffA")).body.clock).toEqual({ status: "error" });
    const { clock } = await web("staffA");
    expect(clock).toContain(getDictionary("ko").mobile.homeSectionLoadError);
    expect(clock).not.toContain(getDictionary("ko").mobile.homeClockBefore);
  });
});

describe("건물 · 방 읽기 실패", () => {
  it("건물 카탈로그를 못 읽으면 이름만 저장된 글자로 대신한다 — 구역은 그대로 오고 실패를 기록한다", async () => {
    people("en");
    const before = (await home("staffA")).body;
    state.cache.clear();
    state.failing.add("service:buildings");
    const { body } = await home("staffA");
    expect(before.cleaning).toMatchObject({ status: "ok", data: { place: "Arakicho A 202" } });
    expect(body.cleaning).toMatchObject({ status: "ok", data: { place: `${BUILDING_1} 202` } });
    expect(body.clock.status).toBe("ok");
    expect(body.checkInOut).toMatchObject({ status: "ok", data: { checkIns: { count: 2 } } });
    expect(errorSpy.mock.calls.some((args: unknown[]) => String(args[0]).startsWith("[app-api]") && JSON.stringify(args[1]).includes("buildings"))).toBe(true);
  });

  it("방 목록을 못 읽으면 손님을 다른 방에 붙이지 않고 checkInOut 을 error 로 — 웹 홈도 목록을 그리지 않는다", async () => {
    // 예약에 저장된 방 이름은 202 인데 Beds24 유닛(roomId)은 201 — 방 목록이 있어야 바른 방을 안다.
    const row = state.tables.reservations.find((r) => r.id === uuid(1010))!;
    row.raw_payload = { roomId: "1001" };
    const placeOf = (groups: { items: { id: string; place: string }[] }[]) => groups.flatMap((g) => g.items).find((i) => i.id === row.id)?.place;
    const { body } = await home("staffA");
    expect(body.checkInOut.status === "ok" && placeOf(body.checkInOut.data.checkIns.groups)).toBe("201");
    state.failing.add("user:rooms");
    expect((await home("staffA")).body.checkInOut).toEqual({ status: "error" });
    expect((await web("staffA")).checkInOut).toBeUndefined();
  });

  it("방을 하나도 등록하지 않은 회사는 error 가 아니다 — 저장된 방 이름으로", async () => {
    state.tables.rooms = [];
    const { body } = await home("staffA");
    expect(body.checkInOut).toMatchObject({ status: "ok", data: { checkIns: { count: 2 } } });
  });

  it("방 목록을 못 읽으면 웹 홈은 지도를 그리지 않는다 — 손님이 옛 방 이름에 붙지 않는다", async () => {
    expect((await web("adminA")).map?.buildings.length).toBeGreaterThan(0);
    state.failing.add("user:rooms");
    expect((await web("adminA")).map).toBeNull();
  });

  it("배정을 못 읽어도 웹 지도는 전처럼 그린다", async () => {
    state.failing.add("service:cleaning_assignments");
    expect((await web("adminA")).map?.buildings.length).toBeGreaterThan(0);
  });
});

describe("요청 도중 자정을 넘겨도 한 날짜로 답한다", () => {
  const LAST_SECOND = new Date("2026-12-28T14:59:59.000Z");
  const cross = () => {
    vi.setSystemTime(LAST_SECOND);
    state.cache.clear();
    state.onCatalogRead = () => vi.setSystemTime(new Date("2026-12-28T15:00:01.000Z"));
  };
  it("/home — 날짜 · 근무 · 체크인 · 청소 · 기록 · 팝업이 모두 12월 28일 것", async () => {
    state.tables.announcements.find((a) => a.id === uuid(1040))!.popup_until = "2026-12-28T15:00:00+00:00";
    vi.setSystemTime(LAST_SECOND);
    const before = (await home("staffA")).body;
    cross();
    const { body } = await home("staffA");
    expect(new Date().toISOString()).toBe("2026-12-28T15:00:01.000Z");
    expect([body.today, body.serverNow]).toEqual([TODAY, LAST_SECOND.toISOString()]);
    expect([body.clock.status, body.checkInOut.status, body.cleaning.status, body.activity.status, body.notice.popups.status]).toEqual(["ok", "ok", "ok", "ok", "ok"]);
    expect(body).toEqual(before);
  });
  it("/home/building-map — 숫자가 today 의 것", async () => {
    vi.setSystemTime(LAST_SECOND);
    const before = (await map("adminB")).body;
    cross();
    const { body } = (await map("adminB")) as { body: AppHomeBuildingMapSuccess };
    expect(new Date().toISOString()).toBe("2026-12-28T15:00:01.000Z");
    expect(body).toEqual(before);
    expect(body).toMatchObject({ today: TODAY, buildings: [{ checkIns: 2, checkOuts: 1 }] });
  });
});

describe("GET /home/building-map", () => {
  it.each(LOCALES.flatMap((locale) => (["adminA", "managerA", "adminB", "managerB", "adminEmpty"] as Person[]).map((name) => [locale, name] as const)))("웹 지도와 같은 숫자 — %s · %s", async (locale, name) => {
    people(locale);
    const shown = (await web(name)).map ?? { buildings: [], feed: [] };
    const out = await map(name);
    expect(out.status).toBe(200);
    const body = out.body as AppHomeBuildingMapSuccess;
    expect(body.buildings).toHaveLength(shown.buildings.length);
    body.buildings.forEach((b, i) => {
      const { shortLabel, house, floors, wide, ...same } = b;
      expect(same).toEqual(shown.buildings[i]);
      expect([typeof shortLabel, typeof house, typeof wide, floors === null || typeof floors === "number"]).toEqual(["string", "boolean", "boolean", true]);
    });
    const without = (item: object, key: string) => Object.fromEntries(Object.entries(item).filter(([name]) => name !== key));
    expect(body.feed.map((item) => without(without(item, "place"), "timeLabel"))).toEqual(shown.feed.map((item) => without(item, "room")));
  });

  it("고정한 기대값 — 새 예약 · 청소 소식의 장소가 완성돼 온다", async () => {
    const { body } = (await map("adminB")) as { body: AppHomeBuildingMapSuccess };
    expect(body.buildings).toMatchObject([{ property: "Blue Loft", label: "블루 로프트", shortLabel: "BLUE", house: true, floors: 2, wide: true, checkIns: 2, checkOuts: 1 }]);
    expect(body.feed.length).toBeGreaterThan(0);
    for (const item of body.feed) expect(item.place).toMatch(/^BLUE \d{3}$/);
    // 시각 글자는 서버가 완성한다 — 웹 지도 카드가 그리는 모양(도쿄 · 0~23시)과 같다.
    const clock = new Intl.DateTimeFormat("ko", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Tokyo" });
    for (const item of body.feed) expect(item.timeLabel).toBe(clock.format(new Date(item.at)));
    expect(body.feed.find((item) => item.kind === "cleanDone")?.who).toMatch(/^직원-/);
  });

  it.each(["staffA", "staffB", "staffEmpty", "multi"] as Person[])("%s(스태프) → 403, 아무것도 읽지 않는다", async (name) => {
    expect(await map(name)).toMatchObject({ status: 403, body: { ok: false, errorKey: "forbidden" } });
    expect(state.reads).toEqual([]);
  });

  it("자정 바로 뒤의 소식은 24:05 가 아니라 00:05", async () => {
    for (const row of state.tables.cleaning_sessions) Object.assign(row, { status: "completed", completed_at: "2026-12-27T15:05:00+00:00" });
    const { body } = (await map("adminA")) as { body: AppHomeBuildingMapSuccess };
    const cleaned = body.feed.filter((item) => item.kind === "cleanDone");
    expect(cleaned.length).toBeGreaterThan(0);
    for (const item of cleaned) expect(item.timeLabel).toBe("00:05");
  });

  it("소식의 시각은 그 회사의 시간대 — 다른 회사 것은 그대로, 못 읽으면 도쿄로 넘기지 않고 500", async () => {
    for (const row of state.tables.cleaning_sessions) Object.assign(row, { status: "completed", completed_at: "2026-12-28T02:05:00+00:00" });
    const cleanedAt = async (name: Person) => {
      const { body } = (await map(name)) as { body: AppHomeBuildingMapSuccess };
      return [...new Set(body.feed.filter((item) => item.kind === "cleanDone").map((item) => item.timeLabel))];
    };
    try {
      timezones.set(ORG_A, "America/New_York");
      expect([await cleanedAt("adminA"), await cleanedAt("adminB")]).toEqual([["21:05"], ["11:05"]]);
      timezones.set(ORG_A, null);
      expect(await map("adminA")).toMatchObject({ status: 500, body: { ok: false, errorKey: "failed" } });
    } finally {
      timezones.clear();
    }
  });

  it("방이 하나뿐인 건물 — 방 이름 자리에 기준 이름이 아니라 지도 이름표가 온다", async () => {
    people("en");
    const whole = "오쿠보A";
    state.tables.rooms.push({ ...state.tables.rooms[0], id: uuid(1500), room_label: "okubo-unit", external_room_id: "1500", properties: { name: whole } });
    state.tables.reservations.push({ ...state.tables.reservations[0], id: uuid(1501), property_name: whole, room_label: "okubo-unit", created_at: "2026-12-28T02:50:00+00:00" });
    const { body } = (await map("managerA")) as { body: AppHomeBuildingMapSuccess };
    const building = body.buildings.find((b) => b.property === whole)!;
    expect(building).toEqual({
      property: whole, label: "Okubo A", shortLabel: "Okubo A", house: true, floors: 2, wide: false,
      rooms: [{ label: "Okubo A", state: "in" }], checkIns: 1, checkOuts: 0, empty: 0, cleanDone: 0, cleanTotal: 0,
      inRooms: ["Okubo A"], outRooms: [], cleanLeft: [],
    });
    expect(body.feed[0]).toMatchObject({ kind: "booking", property: whole, place: "Okubo A" });
    const usual = body.buildings.find((b) => b.property === BUILDING_1)!;
    expect([usual.label, usual.shortLabel, usual.house, usual.floors, usual.wide]).toEqual(["Arakicho A", "Arakicho A", false, 8, false]);
  });

  it("건물이 없는 회사 → 200 빈 목록, 건물 읽기 실패 → 500(빈 지도로 넘어가지 않는다)", async () => {
    expect(await map("adminEmpty")).toMatchObject({ status: 200, body: { ok: true, buildings: [], feed: [] } });
    state.failing.add("service:buildings");
    expect(await map("adminA")).toMatchObject({ status: 500, body: { ok: false, errorKey: "failed" } });
  });

  it("로더의 두 번 시도만 실패하고 곧 살아나도 그 요청은 500, 다음 요청은 정상(빈 결과가 캐시에 남지 않는다)", async () => {
    state.failingTimes.set("service:buildings", 2);
    expect((await map("adminA")).status).toBe(500);
    const next = await map("adminA");
    expect(next.status).toBe(200);
    expect((next.body as AppHomeBuildingMapSuccess).buildings.length).toBeGreaterThan(0);
  });

  it.each(["user:rooms", "service:reservations", "service:cleaning_assignments", "user:cleaning_sessions", "user:profiles"])("%s 실패 → 500 failed(빈 지도로 넘어가지 않는다)", async (table) => {
    state.failing.add(table);
    const out = await map("adminA");
    expect(out).toMatchObject({ status: 500, body: { ok: false, errorKey: "failed" } });
    expect(out.text + JSON.stringify(errorSpy.mock.calls.filter(([label]: unknown[]) => String(label).startsWith("[app-api]")))).not.toContain("secret detail");
  });
});
