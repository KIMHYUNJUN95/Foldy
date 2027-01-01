// 앱 「업무 요청」 읽기 API(목록 하나 · 종류별 상세 셋) — docs/planning/23a-rn-r2-design.md §7-31
//
// 토큰 → 세션 조립과 읽기 함수(`getOrg…` · `get…ById`) · 상태/시계/삭제 규칙은 진짜 코드다(가짜는 인증 서버 · DB). 보는 것: 웹과 같은
// 읽기 함수 결과를 쓰는지, 순서 · 묶음이 웹 목록 규칙과 같은지, 다른 회사 · 없는 id 가 not_found 인지, 목록에 손님 이름 · 송장번호가
// 없는지, 읽기 하나가 실패해도 그 구역만 error 인지, 비로그인 · 회사 없는 사람이 막히는지.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "./fake-supabase";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tokens: new Map<string, { sub: string; email: string }>(),
  identities: new Map<string, unknown>(),
  from: null as null | ((table: string) => unknown),
  failRead: new Set<string>(),
  catalog: undefined as unknown,
  canHandleMaintenance: false,
  canProcessOrders: false,
  cookieWrites: 0,
  search: "",
  permissionFails: false,
  names: {} as Record<string, Record<string, string>>,
}));

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: <T>(fn: T) => fn }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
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
    from: (table: string) => {
      if (!state.failRead.has(table)) return state.from?.(table);
      // 읽기 실패 흉내 — 어떤 체인이든 끝에서 오류를 돌려준다.
      const failed: Row = { then: (resolve: (value: unknown) => void) => resolve({ data: null, error: { code: "57014", message: "secret detail" } }) };
      const proxy: unknown = new Proxy(failed, { get: (target, key) => (key in target ? target[key as string] : () => proxy) });
      return proxy;
    },
  }),
}));
vi.mock("@/lib/env", () => ({ getPublicSupabaseEnv: () => ({ url: "https://proj.supabase.test", anonKey: "anon" }) }));
vi.mock("@/lib/auth-attempt-limit", () => ({ readAccountLock: async () => "clear" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => void (state.cookieWrites += 1), delete: () => void (state.cookieWrites += 1) }),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ from: (table: string) => state.from?.(table) }) }));
vi.mock("@/lib/identity-rows", async (orig) => ({
  ...(await orig<typeof import("@/lib/identity-rows")>()),
  getIdentityRows: async (userId: string) => state.identities.get(userId) ?? { profile: null, platformAdminRole: null, memberships: [] },
}));
vi.mock("@/lib/features", async (orig) => ({ ...(await orig<typeof import("@/lib/features")>()), getOrganizationFeatures: async () => [] }));
vi.mock("@/lib/buildings/catalog", async (orig) => ({ ...(await orig<typeof import("@/lib/buildings/catalog")>()), getSessionBuildingNames: async (_session: unknown, locale: string) => state.names[locale] ?? {} }));
vi.mock("@/lib/rooms", async (orig) => ({ ...(await orig<typeof import("@/lib/rooms")>()), getActiveRoomCatalog: async () => state.catalog }));
vi.mock("@/lib/maintenance-access", () => ({ canHandleMaintenance: async () => {
    if (state.permissionFails) throw new Error("secret detail");
    return state.canHandleMaintenance;
  },
}));
vi.mock("@/lib/order-permissions", () => ({ canProcessOrders: async () => {
    if (state.permissionFails) throw new Error("secret detail");
    return state.canProcessOrders;
  },
}));

// 웹 목록 컴포넌트를 그대로 그려 보기 위한 가짜(주소 · 링크 · 시트만). 줄을 만드는 코드는 진짜다.
vi.mock("next/navigation", () => ({
  usePathname: () => "/mobile/requests",
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock("next/link", async () => {
  const react = await import("react");
  return { default: ({ href, children, className }: { href: string; children: unknown; className?: string }) => react.createElement("a", { href, className }, children as never) };
});
vi.mock("@/components/shell/split-list", () => ({ useSplitPush: () => () => undefined }));
vi.mock("@/actions/request-delete", () => ({}));
vi.mock("@/components/shell/bottom-sheet", () => ({ BottomSheet: () => null }));
vi.mock("@/components/requests/order-delivery-calendar", () => ({ OrderDeliveryCalendar: () => null }));
vi.mock("@/components/requests/date-range-calendar", () => ({ DateRangeCalendar: () => null }));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { GET as listRoute } from "@/app/api/app/v1/requests/route";
import { RequestsFilterView } from "@/components/requests/requests-filter-view";
import { GET as lostRoute } from "@/app/api/app/v1/requests/lost-found/[id]/route";
import { GET as maintenanceRoute } from "@/app/api/app/v1/requests/maintenance/[id]/route";
import { GET as orderRoute } from "@/app/api/app/v1/requests/orders/[id]/route";
import { APP_NATIVE_SCREENS } from "@/lib/app-api/contract/me";
import { requestDetailPath, requestsListPath, type AppRequestRow, type AppRequestsListSuccess } from "@/lib/app-api/contract/requests";
import { nativeScreensFor } from "@/lib/app-api/native-screens";
import { getDictionary } from "@/lib/i18n";
import { getOrgLostItems } from "@/lib/lost-found";
import { getOrgMaintenanceReports } from "@/lib/maintenance-reports";
import { getOrgOrderRequests } from "@/lib/order-requests";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
// mia = ORG_A 어드민, aki · cho = ORG_A 스태프, beth = ORG_B 매니저, two = 두 회사 소속(지금 고른 회사는 ORG_A), op = 회사 없는 운영자.
const PEOPLE = { mia: uuid(1), aki: uuid(3), cho: uuid(4), beth: uuid(5), two: uuid(6), op: uuid(8) } as const;
type Person = keyof typeof PEOPLE;
type Tier = "admin" | "manager" | "staff";
const member = (org: string, tier: Tier) => ({
  organization_id: org, tier, status: "active", joined_at: "2026-01-01T00:00:00Z", organizations: { id: org, name: "회사", status: "active" }, teams: null,
});
function person(name: Person, orgs: string[], tier: Tier, language = "ko") {
  state.identities.set(PEOPLE[name], {
    profile: {
      id: PEOPLE[name], name, birth_date: null, gender: null, phone_number: "", preferred_language: language, last_used_organization_id: orgs[0] ?? null, bottom_nav_tabs: null,
      can_generate_report: false, nationality: "KR", name_ko: "", name_ja: "", name_en: "", name_katakana: "",
    },
    platformAdminRole: name === "op" ? "admin" : null,
    memberships: orgs.map((org) => member(org, tier)),
  });
}

// 운영 날짜 2027-03-10(도쿄 12:00).
const NOW = "2027-03-10T03:00:00Z";
const GUEST = "Guest Secret Name";
const TRACKING = "TRACK-SECRET-123";
const stored = (p: string) => `https://proj.supabase.test/storage/v1/object/public/request-images/${p}`;

const M1 = uuid(101), M2 = uuid(102), M_B = uuid(199);
const L1 = uuid(201), L2 = uuid(202), L3 = uuid(203), L_B = uuid(299);
const O1 = uuid(301), O2 = uuid(302), O3 = uuid(303), O4 = uuid(304), O5 = uuid(305), O_B = uuid(399);

function maintenance(id: string, over: Row = {}): Row {
  return {
    id, organization_id: ORG_A, category: "equipment", cleaning_session_id: null, completed_at: null, completed_by: null, completed_by_admin: false,
    created_at: "2027-03-09T01:00:00Z", description: "물이 샌다", guest_name: null, image_urls: [], is_building_only: false, issue_title: "수도 고장",
    priority: "normal", property_name: "가든", reported_by_user_id: PEOPLE.aki, reservation_id: null, resolution_image_urls: [], resolution_memo: null,
    room_label: "가든 201", status: "open", updated_at: "2027-03-09T01:00:00Z", ...over,
  };
}
function lost(id: string, over: Row = {}): Row {
  return {
    id, organization_id: ORG_A, category: "other", cleaning_session_id: null, created_at: "2027-03-08T01:00:00Z", found_at: "2027-03-08T01:00:00Z",
    guest_name: null, handled_at: null, handled_by: null, handled_by_admin: false, handling_image_urls: [], handling_memo: null, hold_reason: null,
    hold_until: null, image_urls: [], item_name: "우산", memo: null, property_name: "가든", reported_by_user_id: PEOPLE.aki, reservation_id: null,
    return_method: null, return_tracking_no: null, room_label: "가든 201", status: "stored", updated_at: "2027-03-08T01:00:00Z", ...over,
  };
}
function order(id: string, over: Row = {}): Row {
  return {
    id, organization_id: ORG_A, admin_memo: null, building_name: "가든", created_at: "2027-03-07T01:00:00Z", delivery_date: null, delivery_end_date: null,
    delivery_start_date: null, description: null, items: [{ id: "i1", name: "세제", quantity: "2", link: "", memo: "" }], reason: null,
    reported_by_user_id: PEOPLE.aki, room_label: "", status: "requested", title: "세제 주문", updated_at: "2027-03-07T01:00:00Z", urgency: "normal", ...over,
  };
}

let tables: Record<string, Row[]>;
function seed() {
  tables = {
    profiles: (Object.keys(PEOPLE) as Person[]).map((name) => ({ id: PEOPLE[name], name })),
    maintenance_reports: [
      maintenance(M1, { guest_name: GUEST, priority: "urgent", image_urls: [stored(`${ORG_A}/maintenance-reports/${M1}/a.jpg`), "https://elsewhere.test/x.jpg"] }),
      maintenance(M2, {
        created_at: "2027-03-05T01:00:00Z", status: "closed", completed_at: "2027-03-06T02:30:00Z", completed_by: PEOPLE.mia, resolution_memo: "교체함",
        reported_by_user_id: PEOPLE.cho, is_building_only: true, room_label: "",
      }),
      maintenance(M_B, { organization_id: ORG_B, issue_title: "다른 회사 고장", reported_by_user_id: PEOPLE.beth }),
    ],
    lost_items: [
      lost(L1, { guest_name: GUEST, found_at: "2027-03-08T01:00:00Z" }),
      lost(L2, { item_name: "지갑", found_at: "2027-02-01T01:00:00Z", created_at: "2027-02-01T01:00:00Z" }),
      lost(L3, {
        item_name: "충전기", found_at: "2027-03-01T01:00:00Z", created_at: "2027-03-01T01:00:00Z", status: "returned", guest_name: GUEST, return_method: "delivery",
        return_tracking_no: TRACKING, handled_at: "2027-03-02T05:00:00Z", handled_by: PEOPLE.mia, handling_memo: "택배로 보냄", reported_by_user_id: PEOPLE.cho,
      }),
      lost(L_B, { organization_id: ORG_B, item_name: "다른 회사 분실물", reported_by_user_id: PEOPLE.beth }),
    ],
    order_requests: [
      order(O1, { created_at: "2027-03-07T01:00:00Z" }),
      order(O2, { created_at: "2027-03-04T01:00:00Z", status: "approved", title: "수건 주문", reported_by_user_id: PEOPLE.cho }),
      order(O3, { created_at: "2027-03-03T01:00:00Z", status: "ordered", title: "휴지 주문", delivery_date: "2027-03-11" }),
      order(O4, { created_at: "2027-03-06T01:00:00Z", status: "ordered", title: "샴푸 주문", delivery_start_date: "2027-03-10", delivery_end_date: "2027-03-12" }),
      order(O5, { created_at: "2027-03-02T01:00:00Z", status: "closed", title: "반려된 주문", admin_memo: "재고 있음" }),
      order(O_B, { organization_id: ORG_B, title: "다른 회사 주문", reported_by_user_id: PEOPLE.beth }),
    ],
  };
  state.from = createFakeSupabase(tables).client.from as (table: string) => unknown;
}

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://proj.supabase.test");
  state.tokens = new Map((Object.keys(PEOPLE) as Person[]).map((name) => [`head.${name}.sign`, { sub: PEOPLE[name], email: `${name}@example.com` }]));
  state.identities = new Map();
  state.failRead = new Set();
  state.catalog = [{ propertyName: "가든", roomLabel: "가든 201", canonicalRoomLabel: "가든 201", displayRoomLabel: "201" }];
  state.canHandleMaintenance = false;
  state.canProcessOrders = false;
  state.cookieWrites = 0;
  state.search = "";
  state.permissionFails = false;
  state.names = { ko: {}, ja: { 가든: "ガーデン" }, en: { 가든: "Garden" } };
  person("mia", [ORG_A], "admin");
  person("aki", [ORG_A], "staff");
  person("cho", [ORG_A], "staff");
  person("beth", [ORG_B], "manager");
  person("two", [ORG_A, ORG_B], "manager");
  person("op", [], "staff");
  seed();
  errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  expect(state.cookieWrites).toBe(0);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

type Who = Person | "nobody" | null;
const requestOf = (who: Who, path: string) =>
  new Request(`https://app.test${path}`, {
    headers: { ...(who ? { authorization: `Bearer head.${who}.sign` } : {}), "x-foldy-client": "ios/1.0.1", "user-agent": "FoldyStaff/5" },
  });
async function read(response: Response) {
  expect(response.headers.get("cache-control")).toBe("no-store");
  return { status: response.status, body: (await response.json()) as Row };
}
const list = async (who: Who, query: Parameters<typeof requestsListPath>[0] = {}) => read(await listRoute(requestOf(who, requestsListPath(query))));
type Kind = "maintenance" | "lost-found" | "orders";
const ROUTES = { maintenance: maintenanceRoute, "lost-found": lostRoute, orders: orderRoute } as const;
const detail = async (who: Who, kind: Kind, id: string) =>
  read(await ROUTES[kind](requestOf(who, `/api/app/v1/requests/${kind}/${id}`), { params: Promise.resolve({ id }) }));

function rowsOf(body: Row): AppRequestRow[] {
  const success = body as unknown as AppRequestsListSuccess;
  return [success.maintenance, success.lost, success.orders].flatMap((section) => (section.status === "ok" ? section.data.rows : []));
}
const dataOf = (body: Row) => (body.detail as { status: string; data?: Row });

describe("목록 — 웹과 같은 줄 · 순서 · 묶음", () => {
  it("세 종류를 웹과 같은 읽기 결과로 돌려주고, 다른 회사 줄은 없다", async () => {
    const out = await list("aki");
    expect(out.status).toBe(200);
    const rows = rowsOf(out.body);
    expect(rows.map((row) => row.id).sort()).toEqual([M1, M2, L1, L2, L3, O1, O2, O3, O4, O5].sort());
    expect(out.body.today).toBe("2027-03-10");
    expect(out.body.filter).toEqual({ preset: "all", startDate: null, endDate: null });
    expect(out.body.buildings).toEqual([{ key: "가든", label: "가든" }]);
    expect((out.body.live as { sources: Row[] }).sources.map((source) => source.table).sort()).toEqual(["lost_items", "maintenance_reports", "order_requests"]);
    expect((out.body.live as { sources: Row[] }).sources.every((source) => source.filter === `organization_id=eq.${ORG_A}`)).toBe(true);
  });

  it("「전체」 차례는 기준 시각이 최근인 것부터(분실물은 발견 시각)", async () => {
    const rows = rowsOf((await list("aki")).body).sort((a, b) => a.allOrder - b.allOrder);
    expect(rows.map((row) => row.id)).toEqual([M1, L1, O1, O4, M2, O2, O3, O5, L3, L2]);
    expect(rows.map((row) => row.allOrder)).toEqual(rows.map((_, index) => index));
  });

  it("분실물 탭: 보관 중(남은 날 적은 순) → 끝남 · 주문 탭: 처리 중(오래된 순) → 배송 예정(배송일 빠른 순) → 지난 요청", async () => {
    const rows = rowsOf((await list("aki")).body);
    const tab = (kind: AppRequestRow["kind"]) => rows.filter((row) => row.kind === kind).sort((a, b) => a.tabOrder - b.tabOrder).map((row) => `${row.tabGroup}:${row.id}`);
    expect(tab("lost")).toEqual([`active:${L2}`, `active:${L1}`, `closed:${L3}`]);
    expect(tab("order")).toEqual([`active:${O2}`, `active:${O1}`, `deliv:${O4}`, `deliv:${O3}`, `past:${O5}`]);
    expect(tab("maintenance")).toEqual([`open:${M1}`, `done:${M2}`]);
  });

  it("줄의 글자 · 색 · 진행 여부는 웹과 같은 사전 · 규칙에서 나온다", async () => {
    const dictionary = getDictionary("ko");
    const rows = new Map(rowsOf((await list("aki")).body).map((row) => [row.id, row]));
    expect(rows.get(M1)).toMatchObject({
      kind: "maintenance", title: "수도 고장", statusLabel: dictionary.maintenance.statusLabels.open, done: false, active: true,
      urgentLabel: dictionary.maintenance.form.urgencies.urgent, dateLabel: "3/9", mine: true, buildingKey: "가든",
    });
    expect(rows.get(M1)?.meta).toContain("aki");
    expect(rows.get(M2)).toMatchObject({ done: true, active: false, tone: "done", mine: false, urgentLabel: null });
    expect(rows.get(M2)?.meta[0]).toBe(dictionary.maintenance.form.roomBuildingOnly);
    expect(rows.get(L1)).toMatchObject({ kind: "lost", statusLabel: dictionary.lostFound.statusLabels.stored, active: true, dateLabel: "3/8" });
    expect(rows.get(L1)?.meta.at(-1)).toMatch(/^D[-+]\d+$/);
    expect(rows.get(L3)).toMatchObject({ done: true, active: false, tabGroup: "closed" });
    // 주문: 「전체」 탭은 배송 기간, 주문 탭은 도착 글자.
    expect(rows.get(O4)?.meta.at(-1)).toContain(dictionary.mobile.orderDetail.deliveryDateShort);
    expect(rows.get(O4)?.tabMeta.at(-1)).toBe(dictionary.mobile.orderDetail.wArriveToday);
    expect(rows.get(O3)?.tabMeta.at(-1)).toBe(dictionary.mobile.orderDetail.wArriveTomorrow);
    expect(rows.get(O1)?.meta).toEqual(rows.get(O1)?.tabMeta);
    for (const row of rows.values()) expect(new Set(row.meta).size).toBe(row.meta.length);
  });

  it("탭 · 묶음 이름은 보는 사람 언어로(ko · ja · en)", async () => {
    for (const language of ["ko", "ja", "en"] as const) {
      person("aki", [ORG_A], "staff", language);
      const dictionary = getDictionary(language);
      const body = (await list("aki")).body as unknown as AppRequestsListSuccess;
      expect(body.labels.tabs).toEqual({
        all: dictionary.mobile.filterAll, maintenance: dictionary.mobile.filterMaintenance, lost: dictionary.mobile.filterLostFound, orders: dictionary.mobile.filterOrder,
      });
      expect(body.labels.groups.lost.active).toBe(dictionary.lostFound.groupActive);
      const o1 = rowsOf(body as unknown as Row).find((row) => row.id === O1);
      expect(o1?.statusLabel).toBe(dictionary.mobile.orderStatusLabels.requested);
    }
  });

  it("목록 어디에도 손님 이름 · 송장번호가 없다", async () => {
    const out = await list("mia");
    const text = JSON.stringify(out.body);
    expect(text).not.toContain(GUEST);
    expect(text).not.toContain(TRACKING);
    for (const row of rowsOf(out.body)) {
      expect(Object.keys(row)).not.toEqual(expect.arrayContaining(["guestName"]));
      expect(Object.keys(row).some((key) => /guest|tracking/i.test(key))).toBe(false);
    }
  });

  it("기간은 서버가 거른다 — 웹 주소와 같은 이름, 범위가 있으면 date 는 무시", async () => {
    const today = await list("aki", { date: "today" });
    expect(today.body.filter).toEqual({ preset: "today", startDate: null, endDate: null });
    expect(rowsOf(today.body)).toEqual([]);
    expect((today.body as unknown as AppRequestsListSuccess).orders).toEqual({ status: "empty" });

    const range = await list("aki", { date: "today", startDate: "2027-03-08", endDate: "2027-03-09" });
    expect(range.body.filter).toEqual({ preset: "all", startDate: "2027-03-08", endDate: "2027-03-09" });
    expect(rowsOf(range.body).map((row) => row.id).sort()).toEqual([M1, L1].sort());

    const bad = await read(await listRoute(requestOf("aki", "/api/app/v1/requests?date=nope&startDate=nope&endDate=20270309")));
    expect(bad.body.filter).toEqual({ preset: "all", startDate: null, endDate: null });
  });

  it("삭제 · 처리 가능 여부는 서버가 판정한다", async () => {
    state.canHandleMaintenance = true;
    const admin = (await list("mia")).body as unknown as AppRequestsListSuccess;
    expect(admin.can).toMatchObject({ handleMaintenance: true, processOrders: false, deleteAny: true });
    expect(rowsOf(admin as unknown as Row).every((row) => row.canDelete)).toBe(true);

    const staff = (await list("aki")).body as unknown as AppRequestsListSuccess;
    expect(staff.can.deleteAny).toBe(false);
    const rows = new Map(rowsOf(staff as unknown as Row).map((row) => [row.id, row]));
    expect(rows.get(M1)?.canDelete).toBe(true); // 내 것
    expect(rows.get(M2)?.canDelete).toBe(false); // 남의 것
    expect(rows.get(O1)?.canDelete).toBe(true); // 내 주문 · 요청됨
    expect(rows.get(O3)?.canDelete).toBe(false); // 내 주문이지만 이미 주문 처리됨
  });

  it("읽기 하나가 실패하면 그 구역만 error — 나머지는 그대로, 기록에 내용이 없다", async () => {
    state.failRead.add("lost_items");
    const body = (await list("aki")).body as unknown as AppRequestsListSuccess;
    expect(body.ok).toBe(true);
    expect(body.lost).toEqual({ status: "error" });
    expect(body.maintenance.status).toBe("ok");
    expect(body.orders.status).toBe("ok");
    expect(rowsOf(body as unknown as Row).some((row) => row.kind === "lost")).toBe(false);
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("secret detail");
  });

  it("1,000줄 상한에 닿으면 truncated 로 알린다", async () => {
    tables.maintenance_reports.push(...Array.from({ length: 1000 }, (_, index) => maintenance(uuid(5000 + index))));
    const body = (await list("aki")).body as unknown as AppRequestsListSuccess;
    expect(body.maintenance.status === "ok" && body.maintenance.data.truncated).toBe(true);
    expect(body.maintenance.status === "ok" && body.maintenance.data.rows.length).toBe(1000);
    expect(body.lost.status === "ok" && body.lost.data.truncated).toBe(false);
  });

  it("방 목록을 못 읽어도 줄은 온다(건물 선택지만 빈다)", async () => {
    state.catalog = undefined;
    const out = await list("aki");
    expect(out.body.buildings).toEqual([]);
    expect(rowsOf(out.body).length).toBe(10);
  });
});

describe("회사 · 로그인", () => {
  it("두 회사에 속한 사람은 지금 고른 회사 줄만 받는다", async () => {
    const rows = rowsOf((await list("two")).body);
    expect(rows.length).toBe(10);
    expect(rows.some((row) => [M_B, L_B, O_B].includes(row.id))).toBe(false);
    for (const [kind, id] of [["maintenance", M_B], ["lost-found", L_B], ["orders", O_B]] as const) {
      expect(dataOf((await detail("two", kind, id)).body)).toEqual({ status: "not_found" });
    }
  });

  it("다른 회사 사람은 자기 회사 줄만", async () => {
    const rows = rowsOf((await list("beth")).body);
    expect(rows.map((row) => row.id).sort()).toEqual([M_B, L_B, O_B].sort());
    expect(dataOf((await detail("beth", "maintenance", M1)).body)).toEqual({ status: "not_found" });
    expect(dataOf((await detail("beth", "lost-found", L1)).body)).toEqual({ status: "not_found" });
    expect(dataOf((await detail("beth", "orders", O1)).body)).toEqual({ status: "not_found" });
  });

  it("비로그인 · 틀린 토큰은 401, 회사 없는 운영자는 막힌다", async () => {
    for (const who of [null, "nobody"] as const) {
      expect((await list(who)).status).toBe(401);
      expect((await detail(who, "maintenance", M1)).status).toBe(401);
      expect((await detail(who, "lost-found", L1)).status).toBe(401);
      expect((await detail(who, "orders", O1)).status).toBe(401);
    }
    const operator = await list("op");
    expect(operator.status).toBe(403);
    expect(operator.body).toMatchObject({ ok: false, errorKey: "operator_only" });
    expect((await detail("op", "orders", O1)).status).toBe(403);
  });
});

describe("상세", () => {
  it("없는 id · uuid 가 아닌 id · 지워진 것은 not_found", async () => {
    for (const kind of ["maintenance", "lost-found", "orders"] as const) {
      expect(dataOf((await detail("aki", kind, uuid(777))).body)).toEqual({ status: "not_found" });
      expect(dataOf((await detail("aki", kind, "not-a-uuid")).body)).toEqual({ status: "not_found" });
    }
    // 하드 삭제 — 지워진 줄은 없는 줄이다.
    tables.maintenance_reports.splice(0, 1);
    tables.lost_items.splice(0, 1);
    tables.order_requests.splice(0, 1);
    expect(dataOf((await detail("aki", "maintenance", M1)).body)).toEqual({ status: "not_found" });
    expect(dataOf((await detail("aki", "lost-found", L1)).body)).toEqual({ status: "not_found" });
    expect(dataOf((await detail("aki", "orders", O1)).body)).toEqual({ status: "not_found" });
    expect(requestDetailPath("orders", "nope")).toBeNull();
    expect(requestDetailPath("orders", O1)).toBe(`/api/app/v1/requests/orders/${O1}`);
  });

  it("고장: 웹 상세 값 + 손님 이름 + 사진은 버킷 경로 + 서버가 판정한 can · basis", async () => {
    state.canHandleMaintenance = true;
    const dictionary = getDictionary("ko");
    const out = dataOf((await detail("aki", "maintenance", M1)).body);
    expect(out.status).toBe("ok");
    expect(out.data).toMatchObject({
      id: M1, kind: "maintenance", title: "수도 고장", status: "open", statusLabel: dictionary.maintenance.statusLabels.open, terminal: false,
      urgent: true, priorityLabel: dictionary.maintenance.form.urgencies.urgent, guestName: GUEST, description: "물이 샌다", reporterName: "aki",
      createdLabel: "3/9 10:00", photos: [`${ORG_A}/maintenance-reports/${M1}/a.jpg`], completed: null, mine: true,
      can: { handle: true, delete: true }, basis: { status: "open", updatedAt: "2027-03-09T01:00:00Z" },
    });

    const done = dataOf((await detail("aki", "maintenance", M2)).body).data;
    expect(done).toMatchObject({
      terminal: true, roomLabel: dictionary.maintenance.form.roomBuildingOnly, resolutionMemo: "교체함",
      completed: { at: "2027-03-06T02:30:00Z", label: "3/6 11:30", byName: "mia" }, mine: false, can: { handle: true, delete: false },
    });
  });

  it("분실물: 보관 시계 · 처리 기록 · 송장번호는 상세에만", async () => {
    const dictionary = getDictionary("ko");
    const open = dataOf((await detail("aki", "lost-found", L1)).body).data as Row;
    expect(open).toMatchObject({ id: L1, kind: "lost", title: "우산", terminal: false, guestName: GUEST, handled: null, foundLabel: "3/8 10:00", mine: true });
    const clock = open.clock as Row;
    expect(clock.headLabel).toBe(dictionary.lostFound.console.autoDueIn);
    expect(clock.storedDays).toBe(2);
    expect(clock.percent).toBeGreaterThanOrEqual(0);
    expect(clock.percent).toBeLessThanOrEqual(100);
    expect((open.nextStatuses as Row[]).map((next) => next.status)).toContain("returned");
    expect((open.can as Row).delete).toBe(true);

    const closed = dataOf((await detail("aki", "lost-found", L3)).body).data as Row;
    expect(closed).toMatchObject({
      terminal: true, clock: null, nextStatuses: [], editableMemo: "",
      handled: { byName: "mia", at: "2027-03-02T05:00:00Z", atLabel: "3/2 14:00", methodLabel: dictionary.lostFound.console.methodDelivery, trackingNo: TRACKING, memo: "택배로 보냄" },
      can: { delete: false },
    });
  });

  it("주문: 진행 단계 · 배송 · 품목 · 반려 사유", async () => {
    state.canProcessOrders = true;
    const dictionary = getDictionary("ko");
    const copy = dictionary.mobile.orderDetail;
    const raw = await detail("aki", "orders", O1);
    expect(raw.status).toBe(200);
    const requested = dataOf(raw.body).data as Row;
    expect(requested).toMatchObject({
      id: O1, kind: "order", title: "세제 주문", status: "requested", closed: false, urgentLabel: null,
      delivery: { start: null, end: null, label: copy.wDelivTbd, daysLeft: null, relativeLabel: null },
      placeLabel: "가든", reporterName: "aki", items: [{ id: "i1", name: "세제", quantity: "2", memo: "", link: null, photos: [] }],
      can: { handle: true, delete: true }, basis: { status: "requested" },
    });
    expect((requested.progress as Row).current).toBe(0);
    // 머리 줄과 진행 줄이 같은 시각을 쓴다 — 「요청 {t}」 는 진행 줄에서 화면이 붙인다(웹과 같다).
    expect(requested.createdLabel).toBe("3/7 10:00");

    const ordered = dataOf((await detail("aki", "orders", O3)).body).data as Row;
    expect(ordered).toMatchObject({ status: "ordered", delivery: { start: "2027-03-11", end: "2027-03-11", daysLeft: 1, relativeLabel: copy.wTomorrow }, can: { delete: false } });
    expect((ordered.progress as Row).current).toBe(2);

    const closed = dataOf((await detail("aki", "orders", O5)).body).data as Row;
    expect(closed).toMatchObject({ status: "closed", closed: true, adminMemo: "재고 있음" });
    expect((closed.progress as Row).current).toBe(-1);
  });

  it.each([
    ["maintenance", "maintenance_reports", M1],
    ["lost-found", "lost_items", L1],
    ["orders", "order_requests", O1],
  ] as const)("%s 읽기가 DB 오류면 not_found 가 아니라 500 failed(내용은 기록하지 않는다)", async (kind, table, id) => {
    state.failRead.add(table);
    const out = await detail("aki", kind, id);
    expect(out.status).toBe(500);
    expect(out.body).toMatchObject({ ok: false, errorKey: "failed" });
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("secret detail");
  });

  it("권한 계산이 던지면 목록 · 수리 · 주문 상세는 500 failed — 권한을 짐작해 내보내지 않는다", async () => {
    state.permissionFails = true;
    for (const out of [await list("aki"), await detail("aki", "maintenance", M1), await detail("aki", "orders", O1)]) {
      expect(out.status).toBe(500);
      expect(out.body).toMatchObject({ ok: false, errorKey: "failed" });
    }
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("secret detail");
  });

  it("처리 메모는 진행 중인 수리에도 온다(처리 폼이 미리 채우는 값)", async () => {
    tables.maintenance_reports.push(maintenance(uuid(120), { status: "in_progress", resolution_memo: " 부품 주문함 " }));
    const data = dataOf((await detail("aki", "maintenance", uuid(120))).body).data as Row;
    expect(data).toMatchObject({ terminal: false, completed: null, resolutionMemo: "부품 주문함" });
  });
});

describe("웹 읽기 함수와 같은 결과", () => {
  it("목록 줄은 웹 목록이 쓰는 읽기 함수의 결과와 같은 줄 · 같은 제목이다", async () => {
    const body = (await list("aki")).body;
    const rows = rowsOf(body);
    const session = { organization: { id: ORG_A }, user: { id: PEOPLE.aki } } as never;
    const client = { from: state.from } as never;
    const [webLost, webMaintenance, webOrders] = await Promise.all([
      getOrgLostItems(session, { datePreset: "all" }, client),
      getOrgMaintenanceReports(session, { datePreset: "all" }, client),
      getOrgOrderRequests(session, { datePreset: "all" }, client),
    ]);
    const pick = (kind: AppRequestRow["kind"]) => rows.filter((row) => row.kind === kind).map((row) => `${row.id}|${row.title}|${row.status}`).sort();
    expect(pick("lost")).toEqual(webLost.map((item) => `${item.id}|${item.item_name}|${item.status}`).sort());
    expect(pick("maintenance")).toEqual(webMaintenance.map((item) => `${item.id}|${item.issue_title}|${item.status}`).sort());
    expect(pick("order")).toEqual(webOrders.map((item) => `${item.id}|${item.title}|${item.status}`).sort());
  });
});

// ── 웹 목록과 맞대기 ───────────────────────────────────────────────────────────────────────────────────────────────────
// 줄 조립 규칙(작은 글자 차례 · 묶음 · 정렬 · 날짜 글자)은 웹에서는 `RequestsFilterView` 안에 있고 서버에는 옮겨 적은 것이다.
// 같은 자료로 웹 목록을 실제로 그려, 줄 순서 · 글자 · 묶음 · 탭 개수 · 삭제 버튼이 API 줄로 만든 화면과 같은지 본다.
type Shown = { groups: [string, number][]; rows: string[]; tabs: [string, number][] };
const decode = (text: string) =>
  text.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'");
const inner = (html: string, cls: string) => decode(new RegExp(`<span class="${cls}[^"]*">([\\s\\S]*?)</span>`).exec(html)?.[1] ?? "<missing>");

function parseWeb(html: string): Shown {
  const shown: Shown = { groups: [], rows: [], tabs: [] };
  for (const tab of html.matchAll(/<button role="tab"[^>]*>([^<]*)<span>(\d+)<\/span>/g)) shown.tabs.push([decode(tab[1]), Number(tab[2])]);
  const token = /<div class="rqw-gh"><span>([\s\S]*?)<\/span><b>(\d+)<\/b><\/div>|<a href="\/mobile\/requests\/[a-z-]+\/([0-9a-f-]{36})[^"]*" class="rqw-row">([\s\S]*?)<\/a>/g;
  for (const match of html.matchAll(token)) {
    if (match[3] === undefined) {
      shown.groups.push([decode(match[1]), Number(match[2])]);
      continue;
    }
    const body = match[4];
    const titleHtml = /<span class="rqw-row__t">([\s\S]*?)<\/span>/.exec(body)?.[1] ?? "<missing>";
    const urgent = /<em>(.*?)<\/em>/.exec(titleHtml)?.[1] ?? "";
    const tone = /rqw-row__s is-([a-z]+)/.exec(body)?.[1];
    shown.rows.push(
      [match[3], decode(titleHtml.replace(/<em>.*?<\/em>/, "")), decode(urgent), inner(body, "rqw-row__m"), inner(body, "rqw-row__s"), tone, inner(body, "rqw-row__d"), body.includes("rqw-row__del") ? "del" : "-"].join(" | "),
    );
  }
  return shown;
}

type Tab = "all" | "maintenance" | "lost-found" | "order";
/** 앱이 계약대로 그린다면 — 종류로 거르고, 차례 번호로 놓고, 묶음으로 나눈다. 규칙을 다시 만들지 않는다. */
function shownFromApi(body: AppRequestsListSuccess, tab: Tab): Shown {
  const all = rowsOf(body as unknown as Row);
  const kind = tab === "maintenance" ? "maintenance" : tab === "lost-found" ? "lost" : "order";
  const rows = (tab === "all" ? all : all.filter((row) => row.kind === kind)).sort((a, b) => (tab === "all" ? a.allOrder - b.allOrder : a.tabOrder - b.tabOrder));
  const groupOf = (row: AppRequestRow) => (tab === "all" ? (row.done ? "done" : "open") : row.tabGroup);
  const labels: Record<string, string> =
    tab === "lost-found" ? body.labels.groups.lost : tab === "order" ? body.labels.groups.orders : body.labels.groups.all;
  const order = tab === "lost-found" ? ["active", "closed"] : tab === "order" ? ["active", "deliv", "past"] : ["open", "done"];
  const grouped = order.map((key) => ({ key, rows: rows.filter((row) => groupOf(row) === key) })).filter((group) => group.rows.length > 0);
  const count = (k: AppRequestRow["kind"]) => all.filter((row) => row.kind === k).length;
  return {
    tabs: [[body.labels.tabs.all, all.length], [body.labels.tabs.maintenance, count("maintenance")], [body.labels.tabs.lost, count("lost")], [body.labels.tabs.orders, count("order")]],
    groups: grouped.map((group) => [labels[group.key], group.rows.length]),
    rows: grouped.flatMap((group) => group.rows).map((row) =>
      [row.id, row.title, row.urgentLabel ?? "", (tab === "all" ? row.meta : row.tabMeta).join(" · "), row.statusLabel, row.tone, row.dateLabel, row.canDelete ? "del" : "-"].join(" | "),
    ),
  };
}

async function renderWeb(who: Person, locale: "ko" | "ja" | "en", tab: Tab): Promise<Shown> {
  const dictionary = getDictionary(locale);
  const session = { organization: { id: ORG_A }, user: { id: PEOPLE[who] } } as never;
  const client = { from: state.from } as never;
  const [lostItems, maintenanceReports, orderRequests] = await Promise.all([
    getOrgLostItems(session, { datePreset: "all" }, client),
    getOrgMaintenanceReports(session, { datePreset: "all" }, client),
    getOrgOrderRequests(session, { datePreset: "all" }, client),
  ]);
  state.search = tab === "all" ? "" : `type=${tab}`;
  // `src/app/mobile/requests/page.tsx` 가 넘기는 것과 같은 사전 키.
  const props = {
    filterLabels: {
      filterAll: dictionary.mobile.filterAll, filterMaintenance: dictionary.mobile.filterMaintenance, filterLostFound: dictionary.mobile.filterLostFound,
      filterOrder: dictionary.mobile.filterOrder, groupOpen: dictionary.mobile.requestGroupOpen, groupDone: dictionary.mobile.requestGroupDone,
      openCountTemplate: dictionary.mobile.requestOpenCount, filterCustomRange: dictionary.mobile.filterCustomRange,
    },
    buildingLabels: state.names[locale] ?? {},
    currentUserId: PEOPLE[who],
    canDeleteAny: who === "mia",
    datePreset: "all",
    deleteCopy: { deleteAction: dictionary.mobile.deleteAction },
    locale,
    lostFoundCopy: { groupActive: dictionary.lostFound.groupActive, groupClosed: dictionary.lostFound.groupClosed, statusLabels: dictionary.lostFound.statusLabels },
    lostItems,
    maintenanceCopy: {
      buildingOnly: dictionary.maintenance.form.roomBuildingOnly, statusLabels: dictionary.maintenance.statusLabels, urgentLabel: dictionary.maintenance.form.urgencies.urgent,
    },
    maintenanceReports,
    orderRequests,
    orderCopy: {
      statusLabels: dictionary.mobile.orderStatusLabels, deliveryDateShort: dictionary.mobile.orderDetail.deliveryDateShort,
      groupActive: dictionary.mobile.orderDetail.wGroupActive, groupDeliv: dictionary.mobile.orderDetail.wGroupDeliv, groupPast: dictionary.mobile.orderDetail.wGroupPast,
      arriveToday: dictionary.mobile.orderDetail.wArriveToday, arriveTomorrow: dictionary.mobile.orderDetail.wArriveTomorrow, arriveOn: dictionary.mobile.orderDetail.wArriveOn,
    },
    deliveryCalendarCopy: {},
    roomCatalog: state.catalog ?? [],
  } as unknown as Parameters<typeof RequestsFilterView>[0];
  return parseWeb(renderToStaticMarkup(createElement(RequestsFilterView, props)));
}

describe("웹 목록을 그린 결과와 같다", () => {
  beforeEach(() => {
    // 갈래를 고루: 진행 중 수리 · 건물만 · 방 이름이 건물과 같은 줄 · 기한 지난 분실물 · 제목 없는 주문 · 받은 주문 · 지난 배송 · 먼 배송일.
    tables.maintenance_reports.push(
      maintenance(uuid(110), { status: "in_progress", created_at: "2027-03-09T15:30:00Z", issue_title: "에어컨 <점검> & 필터", room_label: "가든", reported_by_user_id: PEOPLE.cho }),
      maintenance(uuid(111), { status: "cancelled", created_at: "2027-01-02T01:00:00Z", property_name: null, room_label: "모르는 방 9" }),
    );
    tables.lost_items.push(
      lost(uuid(210), { status: "registered", item_name: "모자", found_at: "2027-03-09T16:00:00Z", created_at: "2027-03-09T16:10:00Z", reported_by_user_id: PEOPLE.cho }),
      lost(uuid(211), { status: "disposal_scheduled", item_name: "안경", found_at: "2026-12-01T01:00:00Z", created_at: "2026-12-01T01:00:00Z" }),
      lost(uuid(212), { status: "disposed", item_name: "장갑", found_at: "2026-11-01T01:00:00Z", created_at: "2026-11-01T01:00:00Z", room_label: "" }),
    );
    tables.order_requests.push(
      order(uuid(310), { title: "", created_at: "2027-03-08T20:00:00Z", items: [{ id: "a", name: "이름만 있는 품목" }], room_label: "가든 201", urgency: "high" }),
      order(uuid(311), { title: "받은 주문", status: "received", created_at: "2027-02-20T01:00:00Z", delivery_date: "2027-03-01", reported_by_user_id: PEOPLE.cho }),
      order(uuid(312), { title: "먼 배송", status: "ordered", created_at: "2027-03-01T01:00:00Z", delivery_start_date: "2027-04-02", delivery_end_date: "2027-04-05" }),
      order(uuid(313), { title: "날짜 없는 주문", status: "ordered", created_at: "2027-03-05T05:00:00Z", building_name: "" }),
      order(uuid(314), { title: "", items: [], created_at: "2027-03-01T05:00:00Z", status: "approved" }),
    );
  });

  for (const who of ["aki", "mia"] as const) {
    for (const locale of ["ko", "ja", "en"] as const) {
      it(`${who} · ${locale} — 네 탭의 줄 순서 · 글자 · 묶음 · 개수 · 삭제 버튼`, async () => {
        person(who, [ORG_A], who === "mia" ? "admin" : "staff", locale);
        const body = (await list(who)).body as unknown as AppRequestsListSuccess;
        expect(rowsOf(body as unknown as Row).length).toBe(20);
        for (const tab of ["all", "maintenance", "lost-found", "order"] as const) {
          const web = await renderWeb(who, locale, tab);
          expect(web.rows.length, `${tab} 웹 줄을 읽지 못함`).toBeGreaterThan(0);
          expect(web.rows.join("\n")).not.toContain("<missing>");
          expect(shownFromApi(body, tab), tab).toEqual(web);
        }
      });
    }
  }

  it("제목 없는 주문은 웹처럼 첫 품목 이름, 품목도 없으면 「-」", async () => {
    const rows = new Map(rowsOf((await list("aki")).body).map((row) => [row.id, row]));
    expect(rows.get(uuid(310))?.title).toBe("이름만 있는 품목");
    expect(rows.get(uuid(314))?.title).toBe("-");
  });

  it("주문 상세: 이름만 있는 품목도 수량 1로 남는다(웹 상세와 같다)", async () => {
    const data = dataOf((await detail("aki", "orders", uuid(310))).body).data as Row;
    expect(data.items).toEqual([{ id: "a", name: "이름만 있는 품목", quantity: "1", memo: "", link: null, photos: [] }]);
    expect(data.title).toBe("이름만 있는 품목");
    expect(data.itemCountLabel).toBe(getDictionary("ko").mobile.orderDetail.wItemCount.replace("{n}", "1"));
  });
});

describe("스위치 이름", () => {
  it("세 이름이 목록에 있고 기본은 꺼짐", () => {
    expect(APP_NATIVE_SCREENS).toEqual(expect.arrayContaining(["requests", "request-new", "order-new"]));
    vi.stubEnv("STAFF_NATIVE_SCREENS", "");
    const on = nativeScreensFor();
    expect(on).not.toContain("requests");
    expect(on).not.toContain("request-new");
    expect(on).not.toContain("order-new");
  });
});
