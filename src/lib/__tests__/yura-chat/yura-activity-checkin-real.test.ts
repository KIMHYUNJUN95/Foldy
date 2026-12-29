/**
 * 유라 건물 이용 안내 · 활동 로그 · 셀프 체크인 보기(Y5-9b) — 화면 본체를 대역하지 않고 가짜 DB 위에서 도구를 돌려 화면 값과 비교한다.
 * 문서 51c 「Y5-9b 에서 정한 세부」. 도구 쪽 규칙(입력 · 근거 · 묶음 고르기)은 `yura-activity-checkin.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (read: unknown) => read }));

import { db, fakeClient, type FakeCall, resetDb } from "./yura-fake-db";
import { GUIDE_BLOCKS, GUIDE_KEPT, GUIDE_NOTICES, GUIDE_OVER, GUIDE_PARTLY, GUIDE_SECRETS } from "./yura-guide-examples";

const now = vi.hoisted(() => ({ dbLacks: [] as string[], guideMaskOff: false, logs: [] as unknown[][], session: null as unknown }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fakeClient(false) }));
vi.mock("@/lib/supabase/server", () => ({ getSessionSupabaseClient: async () => fakeClient(true), getSupabaseServerClient: async () => fakeClient(true) }));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => now.session, hasOrganizationContext: (session: { organization: { id: string } }) => session.organization.id.length > 0 }));
vi.mock("@/lib/admin-session", () => ({ getAdminSessionForApi: async () => ({ ok: true, session: now.session }) }));
vi.mock("@/actions/ai-handoffs", () => ({}));
vi.mock("@/actions/reservation-messages", () => ({}));
vi.mock("@/app/admin/announcements/actions", () => ({}));
vi.mock("@/app/admin/messages/auto-actions", () => ({}));
vi.mock("@/lib/guest-messages/inbox-server", () => ({}));
vi.mock("@/lib/guest-messages/saved-replies-server", () => ({}));
vi.mock("@/lib/ai-yura/tools/guide-mask", async (original) => {
  const real = await original<typeof import("@/lib/ai-yura/tools/guide-mask")>();
  return { ...real, maskGuideText: (text: string) => (now.guideMaskOff ? text : real.maskGuideText(text)) };
});
vi.mock("@/lib/capabilities-server", async (original) => {
  const real = await original<typeof import("@/lib/capabilities-server")>();
  return { ...real, memberCapabilities: async (...args: Parameters<typeof real.memberCapabilities>) => (await real.memberCapabilities(...args)).filter((key) => !now.dbLacks.includes(key)) };
});
vi.mock("@/lib/activity-log", () => ({ logActivity: () => void db.writes.push("activity"), logActivityAfterResponse: () => void db.writes.push("activity") }));

import { activityLogLoaders } from "@/lib/ai-yura/chat/activity-log-loaders";
import { buildingGuideLoaders } from "@/lib/ai-yura/chat/building-guide-loaders";
import { checkinLoaders } from "@/lib/ai-yura/chat/checkin-loaders";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { listActivityLogs } from "@/lib/activity-log-query";
import { computeCapabilities } from "@/lib/capabilities-server";
import { roomsText } from "@/lib/checkin/staff-view";
import { loadCheckinArrivals, loadCheckinStayDetail } from "@/lib/checkin/stays";

const KEYS = ["building_guide", "activity_log", "checkin", "checkin_calls"];
const TOOLS = YURA_BUNDLES.filter((bundle) => KEYS.includes(bundle.key)).flatMap((bundle) => bundle.tools);
const NAMES = TOOLS.map((tool) => tool.name);
const ORG = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const ID = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [BOSS, MGR, STAFF, TWIN] = [ID(1), ID(2), ID(3), ID(4)];
const [B1, B2] = [ID(41), ID(42)];
const [RES, RES2] = [ID(51), ID(52)];
const [STAY1, STAY2, STAY3, STAY_OTHER] = [ID(61), ID(62), ID(63), ID(69)];

type Tier = "admin" | "manager" | "staff";
const sessionOf = (tier: Tier = "admin", over: Record<string, unknown> = {}) => ({ capabilities: computeCapabilities(tier), enabledFeatures: [], organization: { id: ORG }, supportMode: null, user: { id: { admin: BOSS, manager: MGR, staff: STAFF }[tier], name: "나", orgTier: tier, preferredLanguage: "ko" }, ...over });
type Out = { ok: boolean; error?: string; data: Record<string, unknown>; evidence: unknown[] };
const run = async (name: string, input: Record<string, unknown> = {}, session: unknown = sessionOf(), surface = "admin") => {
  now.session = session;
  return (await runYuraTool(name, input, { context: null, session, surface, today: "2026-12-28" } as never, { ...buildingGuideLoaders, ...activityLogLoaders, ...checkinLoaders } as never, TOOLS)) as unknown as Out;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 결과의 깊은 칸을 견준다.
type Data = Record<string, any>;
const ok = async (name: string, input: Record<string, unknown> = {}, session: unknown = sessionOf(), surface = "admin"): Promise<Data> => {
  const result = await run(name, input, session, surface);
  expect(result.ok, `${name} ${JSON.stringify(result)}`).toBe(true);
  return result.data;
};
const table = (name: string) => db.tables[name] as Data[];
const row = (name: string, match: Data) => table(name).find((item) => Object.entries(match).every(([key, value]) => item[key] === value))!;
const failOn = (name: string, code: string | true = true) => void (db.fail = (call: FakeCall) => call.table === name && code);
const selectedColumns = (name: string) => db.calls.filter((call) => call.table === name).flatMap((call) => call.ops.filter(([op]) => op === "select").map(([, cols]) => String(cols))).join(", ");

const log = (n: number, over: Data = {}) => ({ action: "price.change", actor_kind: "user", actor_name: "김민수", actor_user_id: STAFF, changes: [], created_at: `2026-12-27T0${n % 10}:00:00Z`, error_code: null, expires_at: null, feature: "sales_calendar", group_key: null, id: ID(1000 + n), ip: "203.0.113.9", metadata: {}, organization_id: ORG, required_capability: null, result: "succeeded", retention_class: "staff", summary: null, system_source: null, target_id: null, target_label: null, target_type: null, user_agent: "UA-MARK", ...over });
const change = (field: string, before: unknown, after: unknown, subject?: unknown) => ({ after, before, field, ...(subject ? { subject } : {}) });
const building = (id: string, index: number, over: Data = {}) => ({ building_key: `b${index}`, canonical_name: `건물${index}`, extra_names: null, id, name_en: `House ${index}`, name_ja: null, name_ko: `하우스 ${index}`, organization_id: ORG, sort_order: index, status: "active", ...over });
const stay = (id: string, over: Data = {}) => ({ check_in_date: "2026-12-28", check_out_date: "2026-12-30", checked_in_at: null, checked_out_at: null, checked_out_by: null, checkin_code: "CODE-MARK", guest_count_expected: 2, id, organization_id: ORG, party_size: null, property_key: "b0", reservation_group_key: `HM-${id.slice(-2)}`, status: "pending", verified_at: null, verified_by: null, ...over });
const guest = (n: number, stay_id: string, over: Data = {}) => ({ address: "ADDRESS-MARK", age: 77, contact: "CONTACT-MARK", gender: "GENDER-MARK", guest_type: "adult", has_japan_address: false, id: ID(700 + n), is_representative: true, mrz_raw: "MRZ-MARK", mrz_valid: true, name_roman: "KIM LEAD", nationality: "NAT-MARK", next_dest: "NEXT-MARK", no_passport_reason: null, organization_id: ORG, passport_number: "PASSPORT-MARK", prev_stay: "PREV-MARK", source: "tablet", stay_id, stay_room_id: null, ...over });
const doc = (n: number, guest_id: string, kind: string, over: Data = {}) => ({ byte_size: 1, captured_at: "2026-12-28T00:00:00Z", captured_on: "2026-12-28", duration_s: null, guest_id, height: 1, id: `d-${n}`, kind, organization_id: ORG, replaced_by: null, storage_path: "PATH-MARK", width: 1, ...over });
const device = (n: number, over: Data = {}) => ({ app_version: "1", battery: 80, device_model: "MODEL-MARK", id: ID(800 + n), last_seen_at: "2026-12-28T04:55:00Z", name: `${n}층 태블릿`, organization_id: ORG, os_version: "17", property_key: "b0", registered_at: "2026-11-01T00:00:00Z", revoked_at: null, token_hash: "HASH-MARK", ...over });
const call = (n: number, over: Data = {}) => ({ accepted_at: null, accepted_by: null, created_at: "2026-12-28T04:59:50Z", device_id: ID(801), ended_at: null, ended_by: null, id: `call-${n}`, language: "ja", organization_id: ORG, property_key: "b0", ring_deadline_at: "2026-12-28T05:00:35Z", room_name: "ROOM-TOKEN-MARK", status: "ringing", stay_id: STAY1, step: "passport", ...over });
const settings = (property_key: string, over: Data = {}) => ({ idle_seconds_done: 45, idle_seconds_input: 300, languages: ["ja", "en"], mrz_autofill: true, organization_id: ORG, property_key, required_fields: {}, staff_call_enabled: true, staff_pin_hash: "PIN-MARK", support_contacts: { phone: "SUPPORT-MARK" }, terms_text: { ja: "TERMS-MARK" }, terms_version: 2, updated_at: "2026-12-01T00:00:00Z", updated_by: BOSS, verification_method: "video", video_seconds_per_guest: 6, welcome_text: { ja: "WELCOME-MARK" }, ...over });

/** 셀프 체크인 결과 어디에도 나오면 안 되는 값. */
const CHECKIN_MARKS = ["CODE-MARK", "ADDRESS-MARK", "CONTACT-MARK", "GENDER-MARK", "MRZ-MARK", "NAT-MARK", "NEXT-MARK", "PREV-MARK", "PASSPORT-MARK", "PATH-MARK", "MODEL-MARK", "HASH-MARK", "PIN-MARK", "SUPPORT-MARK", "TERMS-MARK", "WELCOME-MARK", "ROOM-TOKEN-MARK", "COMPANION"];

function seed() {
  resetDb();
  db.tables = {
    access_codes: [{ audience: "guest", building_id: B1, id: "ac-1", kind: "entry", needs_review: false, organization_id: ORG, room_id: "r-1" }, { audience: "guest", building_id: B1, id: "ac-2", kind: "entry", needs_review: true, organization_id: ORG, room_id: null }, { audience: "guest", building_id: B1, id: "ac-3", kind: "entry", needs_review: false, organization_id: ORG, room_id: null }],
    audit_logs: [],
    buildings: [building(B1, 0), building(B2, 1)],
    consents: [{ agreed_at: "2026-12-20T00:00:00Z", device_id: null, guest_id: null, id: "c-1", locale: "ja", organization_id: ORG, stay_id: STAY1, terms_version: 1 }],
    devices: [device(1), device(2, { last_seen_at: "2026-12-28T04:00:00Z" }), device(3, { battery: null, last_seen_at: null, property_key: "b1" }), device(4, { revoked_at: "2026-12-01T00:00:00Z" }), device(5, { name: "OTHER-COMPANY", organization_id: OTHER })],
    guest_documents: [doc(1, ID(701), "passport"), doc(2, ID(701), "face_video"), doc(3, ID(702), "passport", { replaced_by: "d-9" })],
    guests: [guest(1, STAY1), guest(2, STAY1, { address: "", is_representative: false, name_roman: "COMPANION" }), guest(3, STAY2, { age: null, name_roman: null })],
    invite_codes: [{ code: "WELCOME-7788", id: "inv-1", organization_id: ORG }],
    memberships: [[BOSS, "admin"], [MGR, "manager"], [STAFF, "staff"], [TWIN, "staff"]].map(([user_id, tier]) => ({ id: `m-${user_id}`, organization_id: ORG, status: "active", tier, user_id })),
    organizations: [ORG, OTHER].map((id) => ({ country_code: "US", currency_code: "USD", default_locale: "en", id, name: "Company", timezone: "America/Los_Angeles" })),
    platform_admins: [],
    profiles: [{ id: BOSS, name: "대표" }, { id: MGR, name: "박지영" }, { id: STAFF, name: "김민수" }, { id: TWIN, name: "이민수" }],
    properties: [],
    property_operation_infos: [
      {
        address_en: null, address_ja: null, address_ko: null, canonical_name: "건물0",
        guest_info: {
          checkIn: { en: "", ja: "", ko: "체크인은 15:00 부터입니다.\n현관 1234# 누르고 들어오세요." },
          directions: { en: "", ja: "", ko: "역 3번 출구에서 5분 걸어오세요. 편의점 옆 건물입니다." },
          freeText: { en: "", ja: "", ko: "열쇠함 비밀번호는 팔팔사이 입니다. 문의 010-1234-5678" },
          parking: { en: "Parking is 1,000 per day.", ja: "", ko: "" },
          // 번호 이야기가 아닌 글 속의 등록된 번호 — 공용 가리기가 지운다.
          luggage: { en: "", ja: "", ko: "짐은 4471 표시 옆 선반에 두세요." },
          wifiName: "WIFI-NAME-MARK", wifiPassword: "WIFI-PASS-MARK",
        },
        guest_info_updated_at: "2026-12-20T00:00:00Z", note: "STAFF-NOTE-MARK", organization_id: ORG, shared_access: "SHARED-5521", updated_at: "2026-12-20T00:00:00Z",
      },
      { address_en: null, address_ja: null, address_ko: null, canonical_name: "건물0", guest_info: { directions: { ko: "OTHER-COMPANY" } }, guest_info_updated_at: null, note: null, organization_id: OTHER, shared_access: null, updated_at: null },
    ],
    property_settings: [settings("b0")],
    reservations: [
      { guest_name: "Booked Name", id: RES, organization_id: ORG, original_reservation_id: "HM1", property_name: "건물0", raw_payload: {}, room_label: "101", source: "Airbnb", source_reservation_id: "SRC-1" },
      { guest_name: "Second Guest", id: RES2, organization_id: ORG, original_reservation_id: "HM2", property_name: "건물1", raw_payload: {}, room_label: "202", source: "Booking.com", source_reservation_id: "SRC-2" },
      { guest_name: "OTHER-COMPANY", id: ID(59), organization_id: OTHER, original_reservation_id: "HM9", property_name: "x", raw_payload: {}, room_label: "1", source: "Airbnb", source_reservation_id: "SRC-9" },
    ],
    rooms: [],
    sessions: [{ abandoned_at: null, finished_at: null, id: "s-1", organization_id: ORG, started_at: "2026-12-28T04:50:00Z", stay_id: STAY2 }],
    staff_calls: [call(1), call(2, { ring_deadline_at: "2026-12-28T04:59:59Z" }), call(3, { status: "accepted" }), call(4, { organization_id: OTHER })],
    stay_rooms: [{ id: "sr-1", organization_id: ORG, reservation_id: RES, room_label: "101", stay_id: STAY1 }, { id: "sr-2", organization_id: ORG, reservation_id: RES2, room_label: "202", stay_id: STAY2 }],
    stays: [stay(STAY1, { checked_in_at: "2026-12-28T03:00:00Z", status: "checked_in" }), stay(STAY2, { property_key: "b1", status: "in_progress" }), stay(STAY3, { status: "cancelled" }), stay(STAY_OTHER, { organization_id: OTHER }), stay(ID(64), { check_in_date: "2026-12-27" })],
  };
  db.rpcs = { mask_access_codes: ({ p_texts }) => (p_texts as string[]).map((text) => text.replaceAll("4471", "[code]")) };
}

const outside = vi.fn(async () => {
  throw new Error("outside call");
});
beforeEach(() => {
  Object.assign(now, { dbLacks: [], guideMaskOff: false, logs: [] });
  seed();
  for (const level of ["error", "warn", "info", "log"] as const) vi.spyOn(console, level).mockImplementation((...args) => void now.logs.push(args));
  vi.stubGlobal("fetch", outside);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T05:00:00Z"));
});
afterEach(() => {
  expect([...db.unknownOps]).toEqual([]);
  expect([...db.missingColumns]).toEqual([]);
  expect(db.writes).toEqual([]);
  expect(outside).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("공통 문", () => {
  const input: Record<string, Data> = { building_guest_guide: { property: "하우스 0" }, checkin_stay: { stayId: STAY1 } };
  it("세션에 남아 있어도 DB 에서 권한이 빠졌으면 아무것도 읽지 않는다", async () => {
    const needed: Record<string, string> = { activity_log: "activity_log.view", building_guest_guide: "admin_web.access", checkin_arrivals: "checkin.view", checkin_devices: "checkin.manage", checkin_settings: "checkin.manage", checkin_stay: "checkin.view", ringing_staff_calls: "checkin.call" };
    for (const name of NAMES) {
      now.dbLacks = [needed[name]!];
      db.calls.length = 0;
      expect((await run(name, input[name])).error, name).toBe("no_permission");
      expect(db.calls.map((item) => item.table).filter((item) => !["memberships", "profiles", "platform_admins"].includes(item)), name).toEqual([]);
    }
  });
  it("관리자 웹 접근만 빠지면 — 모바일 활동 로그와 호출은 그대로, 나머지는 막힌다", async () => {
    now.dbLacks = ["admin_web.access"];
    for (const name of NAMES) expect((await run(name, input[name])).ok, name).toBe(name === "ringing_staff_calls");
    expect((await run("activity_log", {}, sessionOf(), "mobile")).ok).toBe(true);
  });
  it("모든 읽기에 회사 조건이 있고, 다른 회사 것은 나오지 않는다", async () => {
    table("audit_logs").push(log(1, { organization_id: OTHER, target_label: "OTHER-COMPANY" }), log(2, { target_label: "101" }));
    for (const name of NAMES) expect(JSON.stringify(await ok(name, input[name])), name).not.toContain("OTHER-COMPANY");
    for (const item of db.calls.filter(({ table: name }) => !["profiles", "platform_admins", "organizations", "rpc.mask_access_codes"].includes(name))) expect(item.ops.some(([op, column, value]) => op === "eq" && column === "organization_id" && value === ORG), item.table).toBe(true);
  });
});

describe("건물 이용 안내", () => {
  const SECRETS = ["1234#", "4471", "팔팔사이", "1234-5678", "WIFI-NAME-MARK", "WIFI-PASS-MARK", "STAFF-NOTE-MARK", "SHARED-5521", "5521"];
  it("안내 글은 주되 등록되지 않은 번호도 가리고, 비밀 칸은 있는지 · 몇 개인지만", async () => {
    const data = await ok("building_guest_guide", { property: "하우스 0" });
    const text = JSON.stringify(data);
    for (const secret of SECRETS) expect(text, secret).not.toContain(secret);
    const section = (name: string) => data.material.find((item: Data) => item.section === name);
    expect(section("directions")).toEqual({ language: "ko", section: "directions", text: "역 3번 출구에서 5분 걸어오세요. 편의점 옆 건물입니다." });
    expect(section("checkIn")).toMatchObject({ partlyHidden: true });
    expect(section("checkIn").text).toBe("체크인은 15:00 부터입니다.\n[…]");
    expect(section("freeText").partlyHidden).toBe(true);
    expect(section("parking")).toMatchObject({ language: "en", text: "Parking is 1,000 per day." });
    expect(data).toMatchObject({ codeCounts: { room: 2 }, emptySections: ["checkOut", "trash"], property: "하우스 0", saved: { staffNote: true, wifiName: true, wifiPassword: true }, updatedAt: "2026-12-19T16:00-08:00" });
    expect(data.hiddenNote).toContain("calendar screen");
  });
  it("안내 글 규칙을 끄면 등록되지 않은 번호가 샌다 — 이 규칙이 막고 있다", async () => {
    now.guideMaskOff = true;
    const text = JSON.stringify(await ok("building_guest_guide", { property: "하우스 0" }));
    expect(SECRETS.some((secret) => text.includes(secret))).toBe(true);
  });
  const inFreeText = async (text: string) => {
    row("property_operation_infos", { canonical_name: "건물0", organization_id: ORG }).guest_info = { freeText: { en: "", ja: "", ko: text } };
    const [section] = (await ok("building_guest_guide", { property: "하우스 0" })).material;
    return section as Data;
  };
  it.each([0, 1, 2, 3])("로더의 전체 차례 — 비밀 이야기는 앞 글을 남기고 문단째 숨는다(%i)", async (part) => {
    const [before, after] = ["역에서 나오면 큰길이 보입니다. 편의점을 지나 골목으로 들어오시면 됩니다.", "건물 안에서는 조용히 해 주세요. 좋은 여행 되세요."];
    for (const text of [...GUIDE_SECRETS, ...GUIDE_BLOCKS, ...GUIDE_OVER].filter((_, index) => index % 4 === part)) {
      expect(await inFreeText(text), text).toMatchObject({ partlyHidden: true, text: "[…]" });
      // 뒤 글은 같은 문단이면 함께 숨을 수 있다 — 남는다면 뒤 글 그대로이고, 예문은 어느 쪽이든 한 글자도 안 남는다.
      const { text: seen } = await inFreeText(`${before}\n${text}\n${after}`);
      expect([`${before}\n[…]`, `${before}\n[…]\n${after}`], text).toContain(seen);
    }
    for (const [text, left] of GUIDE_PARTLY) expect((await inFreeText(text)).text, text).toBe(left);
  });
  it("로더의 전체 차례 — 길 안내 · 주소 · 시각 · 노선 번호는 그대로", async () => {
    for (const text of [...GUIDE_KEPT, ...GUIDE_NOTICES, GUIDE_NOTICES.slice(0, 12).join("\n"), GUIDE_NOTICES.slice(12).join("\n")]) {
      const section = await inFreeText(text);
      if (text.includes("://")) expect(section).toMatchObject({ partlyHidden: true, text: "maps.google.com/… 현관 지도" });
      else expect([section.text, section.partlyHidden], text).toEqual([text.normalize("NFKC").trim(), undefined]);
    }
    expect((await inFreeText("문의 010-1234-5678")).text).not.toContain("5678");
  });
  it("보관한 건물은 그렇다고 알리고, 이름이 겹쳐 다른 건물이 잡히면 답하지 않는다", async () => {
    row("buildings", { id: B1 }).status = "archived";
    expect(await ok("building_guest_guide", { property: "하우스 0" })).toMatchObject({ archived: true });
    const real = await import("@/lib/guest-messages/guest-info-server");
    const loaded = await real.loadBuildingGuestInfo(fakeClient(false) as never, ORG, "건물0");
    const spy = vi.spyOn(real, "loadBuildingGuestInfo").mockResolvedValue({ ...loaded!, canonicalName: "다른 건물" });
    expect((await run("building_guest_guide", { property: "하우스 0" })).error).toBe("failed");
    spy.mockRestore();
  });
  it("건물을 안 고르면 목록, 하나뿐이면 그 건물 · 모르는 이름은 못 찾음", async () => {
    expect(await ok("building_guest_guide")).toMatchObject({ chooseProperty: true, properties: ["하우스 0", "하우스 1"] });
    expect(await ok("building_guest_guide", { property: "없는 집" })).toMatchObject({ propertyNotFound: true });
    table("buildings").pop();
    expect((await ok("building_guest_guide")).property).toBe("하우스 0");
    db.tables.buildings = [];
    expect(await ok("building_guest_guide")).toEqual({ noProperties: true });
  });
  it("저장한 적 없는 건물 · 읽기 실패", async () => {
    expect(await ok("building_guest_guide", { property: "하우스 1" })).toMatchObject({ material: [], saved: { staffNote: false, wifiPassword: false } });
    for (const name of ["property_operation_infos", "access_codes", "buildings", "rpc.mask_access_codes"]) {
      failOn(name);
      expect((await run("building_guest_guide", { property: "하우스 0" })).error, name).toBe("failed");
    }
  });
});

describe("활동 로그", () => {
  const add = (...rows: Data[]) => void table("audit_logs").push(...rows);
  it("판매 캘린더 가격 — 누가 · 언제(회사 시간대) · 전 → 후(회사 통화)", async () => {
    add(log(3, { changes: [change("price", 120, 1500000, { date: "2026-12-31", room: "건물0 101" })], metadata: { rooms: ["건물0 101"] }, target_label: "건물0 101" }));
    const data = await ok("activity_log", { feature: "sales_calendar" });
    expect(data).toMatchObject({ from: "2026-12-21", timeZone: "America/Los_Angeles", to: "2026-12-27", total: 1 });
    expect(data.material[0]).toMatchObject({ at: "2026-12-26T19:00-08:00", feature: "sales_calendar", result: "succeeded", targets: ["하우스 0 101"], who: "김민수" });
    expect(data.material[0].changes[0]).toMatchObject({ after: "$1,500,000.00", before: "$120.00" });
    expect(data.material[0].changes[0].about).toContain("하우스 0 101");
  });
  it("화면 목록과 같은 줄만 센다 — 그 기능의 권한이 없으면 민감 줄은 없다", async () => {
    add(log(1), log(2, { feature: "payroll", action: "payroll_export", required_capability: "payroll.view" }), log(3, { feature: "hiring", action: "x.y", required_capability: "job_application.read" }));
    const session = sessionOf("admin", { capabilities: computeCapabilities("admin").filter((key) => key !== "payroll.view") });
    const screen = await listActivityLogs(session as never, { from: "2026-12-21", to: "2026-12-27" });
    const data = await ok("activity_log", {}, session);
    expect(data.total).toBe(screen.ok ? screen.rows.length : -1);
    expect(data.total).toBe(2);
    now.dbLacks = ["job_application.read", "payroll.view"];
    expect((await ok("activity_log")).total).toBe(1);
  });
  it("급여 · 시급 · 수당 · 교통비의 금액은 어디로도 나가지 않는다", async () => {
    const pay = (n: number, feature: string, action: string, over: Data = {}) => log(n, { action, changes: [change("amount", 18765, 19876), change("price", 18765, 19876), change("status", "18765", "19876"), change("name", "시급 18,765", "시급 19,876", "박지영 18,765엔")], feature, metadata: { amount: 18765, room: "수당 18765" }, target_label: "박지영 2026-11 18,765엔", ...over });
    add(pay(1, "wages", "hourly_rate_update"), pay(2, "payroll", "payroll_member_setting_update"), pay(3, "attendance", "attendance_allowance_created"), pay(4, "attendance", "attendance_transport_item_update"));
    const data = await ok("activity_log");
    expect(data.total).toBe(4);
    const text = JSON.stringify(data);
    for (const amount of ["18765", "18,765", "19876", "19,876"]) expect(text, amount).not.toContain(amount);
    // 이름에 금액이 섞인 대상은 직원으로 확인되지 않아 통째로 빠진다.
    expect(text).not.toContain("박지영");
    for (const entry of data.material) for (const item of entry.changes) expect(item).toMatchObject({ valueHidden: true });
    // 금액으로 찾아도 맞은 줄이 없다 — 「있다 · 없다」 로 맞혀 볼 수 없다.
    for (const search of ["18765", "18,765"]) expect((await ok("activity_log", { search })).total, search).toBe(0);
  });
  it("급여 줄의 대상 — 직원 이름으로 확인될 때만(그만둔 사람 포함)", async () => {
    row("memberships", { user_id: MGR }).status = "left";
    const pay = (n: number, target_label: string) => log(n, { action: "hourly_rate_set", feature: "wages", group_key: `g-${n}`, target_label });
    add(pay(1, "박지영"), pay(2, "월급 25만엔"), pay(3, "２５万円"), pay(4, "박지영 십만 원"), pay(5, "시급 1.2만"));
    const data = await ok("activity_log");
    expect(data.total).toBe(5);
    expect(data.material.flatMap((item: Data) => item.targets)).toEqual(["박지영"]);
    expect(JSON.stringify(data)).not.toMatch(/25|만엔|万円|십만|1\.2/);
    for (const search of ["25만엔", "십만"]) expect((await ok("activity_log", { search })).total, search).toBe(0);
    expect((await ok("activity_log", { search: "박지영" })).total).toBe(1);
  });
  it("손님 이름은 볼 수 있는 사람에게만 — 예약 줄의 대상 · 바뀐 이름", async () => {
    add(log(1, { action: "reservation.edit", changes: [change("guest_name", "Old Guest", "Booked Name")], feature: "reservations", metadata: { guest_name: "Booked Name", room: "건물0 101" }, target_id: RES, target_label: "Booked Name" }));
    expect(JSON.stringify(await ok("activity_log"))).toContain("Booked Name");
    now.dbLacks = ["guest_messages.view", "ops_admin.access"];
    const text = JSON.stringify(await ok("activity_log"));
    expect(text).toContain("하우스 0 101");
    expect(text).not.toMatch(/Booked Name|Old Guest/);
    expect((await ok("activity_log", { search: "Booked" })).total).toBe(0);
  });
  it("단계 변경은 전 → 후, 운영팀은 운영팀으로, 한 묶음에 실패가 있으면 실패로", async () => {
    add(
      log(1, { action: "member.tier", feature: "users", metadata: { tier_from: "staff", tier_to: "manager" }, target_label: "박지영" }),
      log(3, { action: "settings.update", actor_name: "지원 담당", actor_user_id: null, feature: "settings", metadata: { actor_kind: "foldy_support" } }),
      log(5, { action: "price.change", group_key: "g", result: "succeeded" }),
      log(6, { action: "price.change", group_key: "g", result: "succeeded" }),
      log(5, { action: "price.change", group_key: "g", id: ID(1500), result: "failed" }),
    );
    const { material } = await ok("activity_log");
    const of = (feature: string) => material.find((item: Data) => item.feature === feature);
    expect(of("users").changes).toMatchObject([{ after: "매니저", before: "스태프" }]);
    expect(of("settings").whoKind).toBe("platform_support");
    expect(of("sales_calendar")).toMatchObject({ count: 3, result: "failed" });
  });
  it("사전이 모르는 칸은 이름 없는 칸으로 나가지 않고 수만 센다", async () => {
    add(log(1, { changes: [change("brand_new_field", "1", "2"), change("another_new", "1", "2"), change("min_stay", 1, 2)] }));
    const data = await ok("activity_log");
    expect(data.material[0]).toMatchObject({ otherFields: 2 });
    expect(data.material[0].changes).toHaveLength(1);
    expect(data.material[0].changes[0].field).not.toBe("");
    expect(data.note).toContain("otherFields");
  });
  it("기간 — from 만 주면 오늘까지, 앞날 · 뒤집힌 기간은 까닭과 함께 읽지 않는다", async () => {
    add(log(1, { created_at: "2026-12-02T12:00:00Z" }), log(2, { created_at: "2026-12-26T12:00:00Z" }));
    expect(await ok("activity_log", { from: "2026-12-01" })).toMatchObject({ from: "2026-12-01", to: "2026-12-27", total: 2 });
    expect(await ok("activity_log", { from: "2026-12-01", to: "2026-12-31" })).toMatchObject({ to: "2026-12-27", total: 2 });
    expect(await ok("activity_log", { to: "2026-12-05" })).toMatchObject({ from: "2026-11-29", to: "2026-12-05", total: 1 });
    db.calls.length = 0;
    for (const [input, reason] of [[{ from: "2026-12-28" }, "future"], [{ from: "2026-12-10", to: "2026-12-01" }, "reversed"], [{ from: "2025-01-01" }, "too_long"]] as const) {
      const data = await ok("activity_log", input);
      expect(data).toMatchObject({ badPeriod: reason, today: "2026-12-27" });
      expect(data).not.toHaveProperty("total");
    }
    expect(db.calls.filter((item) => item.table === "audit_logs")).toEqual([]);
  });
  it("기간 상한 — 366일은 읽고 367일은 읽지 않는다", async () => {
    expect(await ok("activity_log", { from: "2025-12-27", to: "2026-12-27" })).toMatchObject({ from: "2025-12-27", total: 0 });
    expect(await ok("activity_log", { from: "2025-12-26", to: "2026-12-27" })).toMatchObject({ badPeriod: "too_long" });
  });
  it("찾는 말이 가린 값에만 맞으면 「더 있다」 · 「못 가린 옛 줄」 로도 드러나지 않는다", async () => {
    add(...Array.from({ length: 1001 }, (_, n) => log(n, { created_at: "2026-12-26T00:00:00Z", target_label: "분전함 4471" })));
    const hidden = await ok("activity_log", { search: "4471" });
    expect(hidden).toEqual(await ok("activity_log", { search: "4472" }));
    expect(await ok("activity_log", { search: "분전함" })).toMatchObject({ total: 1000, totalIsAtLeast: true });
    // 그만둔 사람 이름 자리에 넣어도 같다(본체의 찾기는 대상 이름도 본다).
    expect(await ok("activity_log", { person: "4471" })).toEqual(await ok("activity_log", { person: "4472" }));
    table("audit_logs").length = 0;
    table("reservations").push({ guest_name: "Booked Name", id: ID(53), organization_id: ORG, original_reservation_id: "HM1", property_name: "건물0", raw_payload: { id: "9002" }, room_label: "102", source: "Airbnb", source_reservation_id: "HM1::room::102" });
    add(log(1, { action: "reservation.edit", feature: "reservations", metadata: { target_ref: "HM1" }, target_label: "분전함 4471" }));
    expect(await ok("activity_log", { reservationId: RES })).toHaveProperty("unclearOldRecords", 1);
    expect(await ok("activity_log", { reservationId: RES, search: "분전함" })).toHaveProperty("unclearOldRecords", 1);
    for (const input of [{ search: "4471" }, { person: "4471" }]) expect(await ok("activity_log", { reservationId: RES, ...input })).not.toHaveProperty("unclearOldRecords");
  });
  it("화면이 다 거르지 못하는 물음은 링크가 답보다 넓다고 알린다", async () => {
    add(log(1, { actor_name: "최퇴사", actor_user_id: null, target_label: "건물0 101" }));
    const note = async (input: Data) => String((await ok("activity_log", input)).note ?? "");
    expect(await note({ person: "최퇴사", search: "101" })).toContain("shows more records than this answer");
    for (const input of [{ person: "최퇴사" }, { search: "101" }, { search: "분전함 4471" }, { person: "김민수", search: "101" }]) expect(await note(input)).not.toContain("shows more records");
    // 같은 이름이 둘이면 화면은 한 사람만 고를 수 있다.
    row("profiles", { id: TWIN }).name = "김민수";
    expect(await note({ person: "김민수" })).toContain("shows more records than this answer");
  });
  it("링크는 답과 같은 거르기로 화면을 연다", async () => {
    add(log(1, { target_label: "건물0 101" }));
    const params = async (input: Data) => ((await run("activity_log", input)).evidence as Data[])[0]!.params;
    expect(await params({ person: "김민수", search: "101" })).toEqual({ from: "2026-12-21", person: STAFF, q: "101", to: "2026-12-27" });
    expect(await params({ search: "하우스 0", who: "staff" })).toEqual({ from: "2026-12-21", q: "건물0", to: "2026-12-27", who: "staff" });
    expect(await params({ person: "최퇴사" })).toMatchObject({ q: "최퇴사" });
    expect(await params({ search: "분전함 4471" })).not.toHaveProperty("q");
    expect(await params({ person: "me", reservationId: RES })).toEqual({ feature: "reservations", person: BOSS, to: "2026-12-27" });
  });
  it("연락처 · 토큰 · 등록된 번호 · 초대 코드 · IP · 오류 코드 · metadata 는 나가지 않는다", async () => {
    const token = ["xo", "xb-"].join("") + "1".repeat(12) + "-" + "aB3".repeat(8);
    add(
      log(1, { action: "x.y", changes: [change("guest_phone", "010-1111-2222", "010-3333-4444"), change("notes", "NOTE-MARK", "NOTE-MARK2"), change("title", `현관 4471 ${token}`, "문의 010-5555-6666")], error_code: "ERR-MARK", feature: "other", metadata: { secret: "META-MARK" }, target_label: "분전함 4471" }),
      log(2, { action: "invite.delete", feature: "users", target_label: "DELETED-CODE-99" }),
      log(3, { action: "invite.create", feature: "users", target_label: "WELCOME-7788" }),
    );
    const text = JSON.stringify(await ok("activity_log"));
    for (const secret of ["1111-2222", "3333-4444", "5555-6666", "NOTE-MARK", token, "4471", "ERR-MARK", "META-MARK", "DELETED-CODE", "7788", "203.0.113.9", "UA-MARK"]) expect(text, secret).not.toContain(secret);
    for (const search of ["4471", "DELETED", "7788"]) expect((await ok("activity_log", { search })).total, search).toBe(0);
  });
  it("사람 — 정확한 이름 · 본인 · 여럿이면 되묻기 · 그만둔 사람은 기록의 이름으로", async () => {
    add(log(1), log(2, { actor_name: "이민수", actor_user_id: TWIN }), log(3, { actor_name: "대표", actor_user_id: BOSS }), log(4, { actor_name: "최퇴사", actor_user_id: null }), log(5, { actor_name: "대표", actor_user_id: BOSS, target_label: "최퇴사" }));
    expect((await ok("activity_log", { person: "김민수" })).total).toBe(1);
    expect((await ok("activity_log", { person: "me" })).total).toBe(2);
    expect(await ok("activity_log", { person: "민수" })).toMatchObject({ people: ["김민수", "이민수"], personUnclear: true });
    // 이름의 일부만 맞으면 누구 것인지 알린다.
    const near = await ok("activity_log", { person: "박지" });
    expect(near).toMatchObject({ personMatched: "박지영", total: 0 });
    expect(near.note).toContain("not the same name");
    expect(await ok("activity_log", { person: "박지영" })).not.toHaveProperty("personMatched");
    row("memberships", { user_id: MGR }).status = "left";
    expect((await ok("activity_log", { person: "박지영" })).note).toContain("No current staff member");
    const left = await ok("activity_log", { person: "최퇴사" });
    expect(left.total).toBe(1);
    expect(left.note).toContain("No current staff member");
    failOn("memberships");
    expect((await run("activity_log", { person: "김민수" })).ok).toBe(false);
  });
  const edit = (n: number, over: Data = {}) => log(n, { action: "reservation.edit", feature: "reservations", ...over });
  it("예약 한 건 — 기간 없이 그 예약의 줄만(대상 칸이 빈 옛 줄은 채널 번호로)", async () => {
    add(
      edit(1, { changes: [change("price", 100, 200)], created_at: "2026-08-01T00:00:00Z", metadata: { guest_name: "Booked Name", room: "건물0 101" }, target_id: RES }),
      edit(2, { metadata: { target_ref: "HM1" } }),
      edit(3, { metadata: { booking_id: "HM1" } }),
      edit(4, { metadata: { booking_id: "HM1", target_ref: "HM2" } }),
      edit(5, { target_id: RES2 }),
      edit(6, { metadata: { booking_id: "HM1" }, organization_id: OTHER }),
      edit(7, { feature: "sales_calendar", metadata: { target_ref: "HM1" } }),
      // 새 줄은 대상 칸과 채널 번호를 함께 적는다 — 두 번 세거나 「못 가림」 으로 세지 않는다.
      edit(8, { metadata: { booking_id: "HM1" }, target_id: RES }),
      edit(9, { metadata: { booking_id: "HM1", target_ref: "HM1" } }),
    );
    const data = await ok("activity_log", { reservationId: RES });
    expect(data.total).toBe(5);
    expect(data).not.toHaveProperty("unclearOldRecords");
    expect(data).not.toHaveProperty("from");
    expect(JSON.stringify(data)).toContain("$200.00");
    expect((await ok("activity_log", { reservationId: RES2 })).total).toBe(2);
    expect((await run("activity_log", { reservationId: ID(59) })).error).toBe("not_found");
    for (const name of ["reservations", "audit_logs"]) {
      failOn(name);
      expect((await run("activity_log", { reservationId: RES })).error, name).toBe("failed");
    }
  });
  it("예약 한 건 — 방이 여럿이면 화면의 판정대로 그 방 줄만, 못 가리는 줄은 수로 알린다", async () => {
    const SIBLING = ID(53);
    table("reservations").push({ guest_name: "Booked Name", id: SIBLING, organization_id: ORG, original_reservation_id: "HM1", property_name: "건물0", raw_payload: { id: "9002" }, room_label: "102", source: "Airbnb", source_reservation_id: "HM1::room::102" });
    add(edit(1, { metadata: { room: "건물0 101", target_ref: "HM1" } }), edit(2, { metadata: { room: "건물0 102", target_ref: "HM1::room::102" } }), edit(3, { metadata: { target_ref: "HM1" } }));
    const screen = await listActivityLogs(sessionOf() as never, { feature: "reservations", from: "2026-12-21", to: "2026-12-27" });
    const links = screen.ok ? screen.rows.map((item) => (item as Data).link_target_id ?? null) : [];
    for (const id of [RES, SIBLING]) {
      const data = await ok("activity_log", { reservationId: id });
      expect(data).toMatchObject({ total: links.filter((link) => link === id).length, unclearOldRecords: 1 });
      expect(data.total).toBe(1);
    }
  });
  it("예약 한 건 — 그 기능의 권한이 없으면 민감 줄은 없고, 기간 · 사람도 건다", async () => {
    add(edit(1, { target_id: RES }), edit(2, { required_capability: "payroll.view", target_id: RES }), edit(3, { created_at: "2026-11-01T00:00:00Z", target_id: RES }), edit(4, { actor_name: "대표", actor_user_id: BOSS, target_id: RES }));
    const total = async (input: Data) => (await ok("activity_log", { reservationId: RES, ...input })).total;
    expect(await total({})).toBe(4);
    expect(await total({ from: "2026-12-01" })).toBe(3);
    expect(await total({ to: "2026-11-30" })).toBe(1);
    expect(await total({ person: "me" })).toBe(1);
    now.dbLacks = ["payroll.view"];
    expect(await total({})).toBe(3);
  });
  it("찾는 말 — 건물은 보는 사람 언어로도, 기호뿐이면 모든 줄이 나오지 않는다", async () => {
    add(log(1, { target_label: "건물0 101" }), log(2, { target_label: "건물1 202" }));
    expect((await ok("activity_log", { search: "하우스 0" })).total).toBe(1);
    expect((await ok("activity_log", { search: "202" })).total).toBe(1);
    expect((await ok("activity_log", { search: "%%" })).total).toBe(0);
  });
  it("많으면 「적어도」 로 알리고, 읽기가 실패하면 실패다", async () => {
    add(...Array.from({ length: 1005 }, (_, index) => log(1, { action: index % 2 ? "price.change" : "x.y", id: ID(5000 + index) })));
    const data = await ok("activity_log");
    expect(data).toMatchObject({ total: 1000, totalIsAtLeast: true });
    expect(data.material).toHaveLength(20);
    expect(data.entriesOmitted).toBeGreaterThan(0);
    failOn("audit_logs");
    expect((await run("activity_log")).error).toBe("failed");
  });
});

describe("셀프 체크인 — 도착 · 한 건", () => {
  it("화면 본체와 같은 판정 — 수 · 묶음 · 명부 · 직원 확인", async () => {
    const data = await ok("checkin_arrivals");
    const screen = await loadCheckinArrivals(ORG, { date: "2026-12-28" });
    expect(data.summary).toEqual(screen.summary);
    expect(data.material.map((item: Data) => item.stayId)).toEqual(screen.rows.map((item) => item.stayId));
    for (const [index, item] of screen.rows.entries()) {
      const mine = data.material[index];
      expect(mine).toMatchObject({ group: item.group, leadGuest: item.leadName, partySize: item.partySize, reservationNumber: item.reservationNumber, rooms: item.roomLabels.join(", "), status: item.status });
      expect([mine.rosterCount, mine.rosterFilled, mine.staffCheckCount, mine.partyMismatch ?? false]).toEqual([item.rosterCount, item.rosterFilled, item.staffCheckCount, item.partyMismatch]);
    }
    expect(data.material[1]).toMatchObject({ property: "하우스 1", startedAt: "2026-12-27T20:50-08:00" });
  });
  /** 하루에 갈래마다 한 팀 — 화면 본체와 줄 전체를 견준다. */
  function manyStays() {
    const DAY = "2026-12-20";
    let n = 100;
    const team = (over: Data, guests: Data[] = [{}], more: { reservation?: Data; room?: string; docs?: string[] } = {}) => {
      n += 1;
      const [stayId, bookingId] = [ID(2000 + n), ID(3000 + n)];
      table("stays").push(stay(stayId, { check_in_date: DAY, checked_in_at: "2026-12-20T03:00:00Z", guest_count_expected: guests.length, reservation_group_key: `HM-${n}`, status: "checked_in", ...over }));
      table("reservations").push({ guest_name: `Booked ${n}`, id: bookingId, organization_id: ORG, original_reservation_id: `X${n}`, property_name: "건물0", raw_payload: {}, room_label: "101", source: "Airbnb", source_reservation_id: `X${n}`, ...more.reservation });
      table("stay_rooms").push({ id: ID(4000 + n), organization_id: ORG, reservation_id: bookingId, room_label: more.room ?? "101", stay_id: stayId });
      guests.forEach((item, index) => {
        n += 1;
        table("guests").push(guest(n, stayId, { is_representative: index === 0, name_roman: `GUEST ${n}`, ...item }));
        for (const kind of more.docs ?? ["passport", "face_video"]) table("guest_documents").push(doc(n * 10 + kind.length, ID(700 + n), kind));
      });
      return stayId;
    };
    const ids = {
      adultSaysChild: team({}, [{ no_passport_reason: "child", passport_number: null }]),
      booking: team({}, [{}], { reservation: { source: "Booking.com" } }),
      changedParty: team({ party_size: 3 }),
      child: team({}, [{}, { guest_type: "child", no_passport_reason: "child", passport_number: null }]),
      complete: team({}),
      expired: team({ checked_in_at: null, status: "expired" }),
      japan: team({}, [{ has_japan_address: true, nationality: null, passport_number: null }]),
      manual: team({}, [{}], { reservation: { source: "Direct" } }),
      noAge: team({}, [{ age: null }]),
      noPassport: team({}, [{ no_passport_reason: "camera", passport_number: null }]),
      paddedCountry: team({}, [{ nationality: "   " }]),
      pending: team({ checked_in_at: null, status: "pending" }, [{}], { docs: [] }),
      progress: team({ checked_in_at: null, status: "in_progress" }),
      tablet: team({}),
      unreadable: team({}, [{ mrz_valid: false }]),
      verified: team({ verified_at: "2026-12-20T05:00:00Z", verified_by: BOSS }, [{ mrz_valid: false }]),
    };
    table("sessions").push(...[["2026-12-20T01:00:00Z", null, null], ["2026-12-20T02:00:00Z", "2026-12-20T02:10:00Z", null], ["2026-12-20T03:00:00Z", null, "2026-12-20T03:10:00Z"]].map(([started_at, finished_at, abandoned_at], index) => ({ abandoned_at, finished_at, id: ID(5000 + index), organization_id: ORG, started_at, stay_id: ids.progress })));
    table("consents").push(...[[ids.complete, null], [ids.tablet, ID(801)]].map(([stay_id, device_id], index) => ({ agreed_at: "2026-12-19T00:00:00Z", device_id, guest_id: null, id: ID(5100 + index), locale: "ja", organization_id: ORG, stay_id, terms_version: 1 })));
    return { DAY, ids };
  }
  it("갈래마다 화면 본체와 같다 — 판독 실패 · 여권 없는 까닭 · 일본 주소 · 어린이 · 나이 · 바뀐 인원 · 확인함 · 기간 지남 · 끝난 세션 · 동의 · 채널", async () => {
    const { DAY, ids } = manyStays();
    const [data, screen] = [await ok("checkin_arrivals", { date: DAY }), await loadCheckinArrivals(ORG, { date: DAY })];
    expect(data.summary).toEqual(screen.summary);
    expect(data.material).toHaveLength(Object.keys(ids).length);
    for (const [index, item] of screen.rows.entries()) {
      const mine = data.material[index];
      expect([mine.stayId, mine.channel, mine.group, mine.status, mine.partySize, mine.rosterCount, mine.rosterFilled, mine.staffCheckCount, mine.partyMismatch ?? false, mine.verified ?? false, mine.startedAt ?? null, mine.leadGuest]).toEqual([
        item.stayId, item.channel, item.group, item.status, item.partySize, item.rosterCount, item.rosterFilled, item.staffCheckCount, item.partyMismatch, item.verifiedAt !== null, item.startedAt && "2026-12-19T17:00-08:00", item.leadName,
      ]);
      if (item.route) expect(mine.preRegistered ?? false, item.stayId).toBe(item.route === "pre_registered");
    }
    // 국적은 `char(3)` 칸 — 진짜 DB 는 공백 셋을 빈 글자와 같다고 보아, 빈 글자로 거르면 화면과 달라진다.
    const filters = db.calls.filter((item) => item.table === "guests").flatMap((item) => item.ops).filter(([op]) => op === "neq").map(([, column]) => column);
    expect(filters).toContain("address");
    expect(filters).not.toContain("nationality");
    // 갈래가 실제로 갈린다(모두 같은 값이라 통과하는 것이 아니다).
    const of = (id: string) => data.material.find((item: Data) => item.stayId === id);
    expect([ids.complete, ids.unreadable, ids.verified, ids.japan, ids.noPassport, ids.changedParty].map((id) => of(id).group)).toEqual(["done", "attention", "done", "done", "attention", "attention"]);
    expect([ids.complete, ids.booking, ids.manual].map((id) => of(id).channel)).toEqual(["airbnb", "booking", "manual"]);
    expect([ids.complete, ids.tablet].map((id) => of(id).preRegistered)).toEqual([true, undefined]);
    for (const id of Object.values(ids)) {
      const [one, detail] = [await ok("checkin_stay", { stayId: id }), await loadCheckinStayDetail(ORG, id, { includeDocuments: false })];
      expect(one.guests.map((item: Data) => [item.missing, item.needsStaffCheck, item.child ?? false]), id).toEqual(detail!.guests.map((item) => [item.missing, item.needsStaffCheck, item.guestType === "child"]));
    }
  });
  it("방 이름은 화면 줄과 같다 — 유닛 접미사 · 못 찾은 방 · 독채", async () => {
    const names = async (...labels: string[]) => {
      db.tables.stay_rooms = labels.map((room_label, index) => ({ id: ID(4900 + index), organization_id: ORG, reservation_id: RES, room_label, stay_id: STAY1 }));
      const mine = (await ok("checkin_stay", { stayId: STAY1 })).material;
      const screen = (await loadCheckinStayDetail(ORG, STAY1, { includeDocuments: false }))!.stay;
      expect([mine.property, mine.rooms].filter(Boolean).join(" · ")).toBe(roomsText({ localizedProperty: "하우스 0", propertyName: screen.propertyName, roomLabels: screen.roomLabels, unknownRoomLabel: "방 미확인" }));
      return mine.rooms;
    };
    expect(await names("(unknown)")).toBe("방 미확인");
    expect(await names("건물0")).toBeUndefined();
    expect(await names("101", "102")).toBe("101, 102");
    // 줄이 길면 방 단위로 자르고 나머지는 수로 — 잘린 방 번호는 없는 방이 된다.
    const many = Array.from({ length: 30 }, (_, index) => String(1001 + index));
    db.tables.stay_rooms = many.map((room_label, index) => ({ id: ID(4900 + index), organization_id: ORG, reservation_id: RES, room_label, stay_id: STAY1 }));
    const long = (await ok("checkin_stay", { stayId: STAY1 })).material;
    const shown = long.rooms.split(", ");
    expect(shown).toEqual(many.slice(0, shown.length));
    expect(shown.length + long.roomsOmitted).toBe(30);
    expect(shown.length).toBeGreaterThan(5);
    // 유닛 접미사를 떼는 건물(본체의 규칙).
    row("buildings", { id: B1 }).canonical_name = "아라키초A";
    expect(await names("401", "401_2_2")).toBe("401");
  });
  it("읽는 사이에 들어온 손님은 「다 채움」 이 아니라 「빠짐」 이 된다", async () => {
    const before = [...table("guests")];
    const late = guest(9, STAY1, { address: null, contact: null, gender: null, is_representative: false, name_roman: null });
    let seen = 0;
    for (const first of [0, 1, 2]) {
      let reads = 0;
      // 손님 표를 읽는 차례마다 새 손님이 보이는 때가 다르다.
      Object.defineProperty(db.tables, "guests", { configurable: true, enumerable: true, get: () => (reads++ === first ? [...before, late] : before) });
      const data = await ok("checkin_stay", { stayId: STAY1 });
      if (data.guests.length !== 3) continue;
      seen += 1;
      expect(data.guests[2].missing).toEqual(["name", "address", "gender", "age", "prev_stay", "next_dest", "nationality", "passport_number", "passport_photo"]);
    }
    expect(seen).toBeGreaterThan(0);
    Object.defineProperty(db.tables, "guests", { configurable: true, enumerable: true, value: before, writable: true });
  });
  it("한 건 — 빠진 칸은 종류만, 화면과 같다", async () => {
    const data = await ok("checkin_stay", { stayId: STAY1 });
    const screen = await loadCheckinStayDetail(ORG, STAY1, { includeDocuments: false });
    expect(data.guests.map((item: Data) => [item.missing, item.needsStaffCheck])).toEqual(screen!.guests.map((item) => [item.missing, item.needsStaffCheck]));
    expect(data.guests[1].missing).toEqual(["address", "passport_photo"]);
    for (const id of [STAY3, STAY_OTHER, ID(999)]) expect((await run("checkin_stay", { stayId: id })).error, id).toBe("not_found");
  });
  it("손님 개인 칸은 넘기지도, 값을 고르지도 않는다", async () => {
    const text = [await ok("checkin_arrivals"), await ok("checkin_stay", { stayId: STAY1 }), await ok("checkin_devices"), await ok("checkin_settings"), await ok("ringing_staff_calls")].map((item) => JSON.stringify(item)).join("\n");
    for (const mark of CHECKIN_MARKS) expect(text, mark).not.toContain(mark);
    expect(selectedColumns("guests")).not.toMatch(/(?<!japan_)address|contact|\bage\b|gender|passport_number|nationality|prev_stay|next_dest|mrz_raw|\*/);
    expect(selectedColumns("stays")).not.toMatch(/checkin_code|token|\*/);
    expect(selectedColumns("guest_documents")).not.toMatch(/storage|captured|\*/);
    expect(selectedColumns("property_settings")).not.toMatch(/pin|terms_text|welcome|contacts|\*/);
    expect(selectedColumns("devices")).not.toMatch(/token|\*/);
  });
  it("건물 · 날짜로 좁히고, 고를 수 없는 건물은 목록을 준다", async () => {
    expect((await ok("checkin_arrivals", { property: "하우스 1" })).summary.arrivals).toBe(1);
    expect((await ok("checkin_arrivals", { date: "2026-12-27" })).summary.arrivals).toBe(1);
    expect(await ok("checkin_arrivals", { property: "없는 집" })).toMatchObject({ properties: ["하우스 0", "하우스 1"], propertyNotFound: true });
  });
  it("체크아웃 칸이 없는 DB 에서도 읽는다", async () => {
    db.fail = (item) => item.table === "stays" && item.ops.some(([op, cols]) => op === "select" && String(cols).includes("checked_out_at")) && "42703";
    expect((await ok("checkin_arrivals")).summary.arrivals).toBe(2);
  });
  it("안 쓰는 회사는 「안 씀」, 쓰는 회사의 빈 날은 0건", async () => {
    expect((await ok("checkin_arrivals", { date: "2026-12-01" })).summary.arrivals).toBe(0);
    for (const name of ["stays", "devices", "property_settings"]) db.tables[name] = [];
    expect(await ok("checkin_arrivals")).toMatchObject({ notUsed: true });
  });
  it("표마다 읽기가 실패하면 실패 — 「빠진 것 없음」 이 되지 않는다", async () => {
    for (const name of ["stays", "stay_rooms", "guests", "guest_documents", "consents", "sessions", "reservations", "buildings"]) {
      failOn(name);
      expect((await run("checkin_arrivals")).error, name).toBe("failed");
    }
    db.fail = null;
    db.empty = (item) => item.table === "guests";
    expect((await run("checkin_arrivals")).error).toBe("failed");
  });
});

describe("셀프 체크인 — 기기 · 설정 · 호출", () => {
  it("기기 — 끊긴 것이 앞, 등록을 푼 기기는 없다", async () => {
    const data = await ok("checkin_devices");
    expect(data.summary).toEqual({ connected: 1, disconnected: 1, never: 1, total: 3 });
    expect(data.material.map((item: Data) => item.connection)).toEqual(["disconnected", "never", "connected"]);
    expect(data.material[2]).toEqual({ batteryPercent: 80, connection: "connected", lastSeenAt: "2026-12-27T20:55-08:00", name: "1층 태블릿", property: "하우스 0" });
  });
  it("설정 — 저장한 건물과 기본값인 건물", async () => {
    const data = await ok("checkin_settings");
    expect(data.material).toMatchObject([
      { languages: ["ja", "en"], property: "하우스 0", saved: true, secondsBeforeReset: { done: 45, input: 300 }, staffCalls: "on", staffPinSet: true, videoSecondsPerGuest: 6 },
      { property: "하우스 1", saved: false, staffCalls: "off", staffPinSet: false, videoSecondsPerGuest: 5 },
    ]);
    row("property_settings", { property_key: "b0" }).staff_call_enabled = false;
    expect((await ok("checkin_settings", { property: "하우스 0" })).material).toMatchObject([{ staffCalls: "off" }]);
    db.fail = (item) => item.table === "property_settings" && item.ops.some(([, column]) => column === "staff_call_enabled") && "42703";
    expect((await ok("checkin_settings")).material[0].staffCalls).toBe("not_ready");
    db.fail = (item) => item.table === "property_settings" && item.ops.some(([, column]) => column === "staff_call_enabled");
    expect((await run("checkin_settings")).error).toBe("failed");
  });
  it("지금 울리는 호출만 센다 — 시간이 지난 호출을 닫지(쓰지) 않는다", async () => {
    const data = await ok("ringing_staff_calls");
    expect(data).toMatchObject({ material: [{ device: "1층 태블릿", guestLanguage: "ja", property: "하우스 0", startedAt: "2026-12-27T20:59-08:00", step: "passport" }], ringing: 1 });
    expect(row("staff_calls", { id: "call-2" }).status).toBe("ringing");
    expect(db.writes).toEqual([]);
    vi.setSystemTime(new Date("2026-12-28T05:01:00Z"));
    expect((await ok("ringing_staff_calls")).ringing).toBe(0);
    failOn("staff_calls");
    expect((await run("ringing_staff_calls")).error).toBe("failed");
  });
  it("스키마가 없는 환경은 실패가 아니라 「아직 준비 안 됨」", async () => {
    for (const code of ["PGRST106", "PGRST205", "42P01", "3F000"]) {
      db.fail = (item) => ["stays", "devices", "property_settings", "staff_calls"].includes(item.table) && code;
      for (const [name, input] of [["checkin_arrivals", {}], ["checkin_stay", { stayId: STAY1 }], ["checkin_devices", {}], ["checkin_settings", {}], ["ringing_staff_calls", {}]] as const) expect(await ok(name, input), `${name} ${code}`).toMatchObject({ notReady: true });
    }
  });
});
