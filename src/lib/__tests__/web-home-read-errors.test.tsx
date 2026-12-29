// 웹 모바일 홈 · 근태 화면의 읽기 실패(2026-12-28) — 못 읽은 것을 「출근 전」 · 「근무 중」 · 저장된 옛 방 이름으로 그리지 않는다.
// 읽기 함수(attendance-sessions · home · rooms)와 두 페이지는 진짜 코드, DB 만 가짜다. docs/product/24 · 16.
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  failing: new Set<string>(),
  /** 앞의 n 번만 실패할 표. */
  failingTimes: new Map<string, number>(),
  reads: [] as string[],
  /** 실패 하나가 걸리는 시간(ms) — 시계를 그만큼 넘긴다. */
  failureMs: 0,
  locale: "ko" as "ko" | "ja" | "en",
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));
vi.mock("next/cache", () => ({ revalidateTag: () => {}, revalidatePath: () => {}, unstable_cache: (read: () => Promise<unknown>) => read }));
function client() {
  const fake = createFakeSupabase(state.tables, {}).client;
  const failed: unknown = new Proxy({}, {
    get: (_t, key) => (key === "then" ? (done: (v: unknown) => unknown) => Promise.resolve(done({ data: null, error: { code: "XX000", message: "secret detail" } })) : () => failed),
  });
  return {
    from: (table: string) => {
      state.reads.push(table);
      const left = state.failingTimes.get(table) ?? 0;
      if (left > 0) state.failingTimes.set(table, left - 1);
      const fails = left > 0 || state.failing.has(table);
      if (fails && state.failureMs) vi.setSystemTime(Date.now() + state.failureMs);
      return fails ? failed : fake.from(table);
    },
  };
}
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: client }));
vi.mock("@/lib/supabase/server", () => ({ getSessionSupabaseClient: async () => client(), getSupabaseServerClient: async () => client() }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({
    organization: { id: "11111111-1111-4111-8111-111111111111" },
    user: { id: "u-1", preferredLanguage: state.locale },
    capabilities: [],
  }),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/onboarding", () => ({ getOnboardingState: async () => ({ status: "ready" }) }));
vi.mock("@/lib/nav-badges", () => ({ getMobileNavBadges: async () => ({}) }));
vi.mock("@/lib/announcements", () => ({ getHomeImportantAnnouncement: async () => null, getHomePopupAnnouncements: async () => [] }));
vi.mock("@/lib/attendance-pay", () => ({ getMonthlyPayView: async () => null }));
vi.mock("@/lib/staff-documents/weekly-limit-server", () => ({ loadOwnWeeklyLimit: async () => null }));
vi.mock("@/lib/staff-documents/server", () => ({ loadOwnResidenceCardDaysLeft: async () => null }));
vi.mock("@/lib/attendance-first-start-server", () => ({ loadMobileClockInGate: async () => null }));
vi.mock("@/lib/notifications/attendance-reminders", () => ({ readMissingClockOutClock: async () => ({ pastReference: false, referenceTime: "18:30" }) }));
vi.mock("@/app/mobile/attendance/actions", () => ({ startBreak: vi.fn(), endBreak: vi.fn(), respondOpenSessionReminder: vi.fn() }));
vi.mock("@/components/shell/mobile-shell", () => ({ MobileShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/shared/platform-notice-slot", () => ({ HomeNoticeBands: () => null, loadHomeBands: () => null }));
vi.mock("@/components/shared/beds24-live-refresh", () => ({ Beds24LiveRefresh: () => null }));
vi.mock("@/components/shared/live-refresh", () => ({ LiveRefresh: () => null }));
vi.mock("@/components/announcements/announcement-popup", () => ({ AnnouncementPopup: () => null }));
vi.mock("@/components/mobile/home-building-map", () => ({ HomeBuildingMap: () => null }));

import MobileAttendancePage from "@/app/mobile/attendance/page";
import MobileHomePage from "@/app/mobile/page";
import { HomeCheckInOut } from "@/components/mobile/home-checkinout";
import { getDictionary } from "@/lib/i18n";

const ORG = "11111111-1111-4111-8111-111111111111";
const TODAY = "2026-12-28";
const LOCALES = ["ko", "ja", "en"] as const;

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T03:00:00.000Z"));
  state.failing.clear();
  state.failingTimes.clear();
  state.reads = [];
  state.failureMs = 0;
  state.locale = "ko";
  state.tables = {
    attendance_sessions: [{ id: "s-1", organization_id: ORG, user_id: "u-1", status: "open", operating_date: TODAY, clock_in_at: "2026-12-28T00:01:00+00:00", clock_in_site_id: "site-1" }],
    attendance_breaks: [{ organization_id: ORG, session_id: "s-1", started_at: "2026-12-28T02:00:00+00:00", ended_at: null }],
    attendance_sites: [{ id: "site-1", organization_id: ORG, name: "Front", properties: null }],
    buildings: [],
    // 저장된 방 이름은 202, Beds24 유닛(roomId)은 201 — 방 목록이 있어야 바른 방을 안다.
    rooms: ["201", "202"].map((label, i) => ({ id: `r-${i}`, organization_id: ORG, property_id: "p-1", properties: { name: "Blue Loft" }, external_room_id: String(1001 + i), room_label: label, status: "active", external_provider: "beds24", external_minimum_stay: 2 })),
    reservations: [{ id: "b-1", organization_id: ORG, guest_name: "Guest", property_name: "Blue Loft", room_label: "202", source: "Airbnb", check_in_date: TODAY, check_out_date: "2026-12-30", status: "confirmed", raw_payload: { roomId: "1001" } }],
    cleaning_sessions: [], lost_items: [], maintenance_reports: [], order_requests: [], linen_return_records: [],
  };
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function elementsOf(node: ReactNode, out: ReactElement<Row>[] = []): ReactElement<Row>[] {
  if (Array.isArray(node)) node.forEach((child) => elementsOf(child, out));
  else if (node && typeof node === "object" && "props" in node) {
    const element = node as ReactElement<Row>;
    out.push(element);
    elementsOf(element.props.children as ReactNode, out);
  }
  return out;
}
async function home() {
  const page = elementsOf(await MobileHomePage());
  const body = page.find((el) => typeof el.type === "function" && "data" in el.props && "dictionary" in el.props)!;
  const tree = elementsOf(await (body.type as (props: unknown) => Promise<ReactNode>)(body.props));
  const block = (name: string) => renderToStaticMarkup(tree.find((el) => el.props.className === `hm__blk hm__blk--${name}`)!).replace(/&#x27;/g, "'");
  const lists = tree.find((el) => el.type === HomeCheckInOut)?.props as { checkIns: { items: { place: string }[] }[] } | undefined;
  return { clock: block("hero"), stats: block("stats"), places: lists?.checkIns.flatMap((g) => g.items.map((i) => i.place)) };
}
const attendance = async () => renderToStaticMarkup(await MobileAttendancePage({ searchParams: Promise.resolve({}) })).replace(/&#x27;/g, "'");
const CAPTURE = 'href="/mobile/attendance/capture';

describe.each([["근무 줄", "attendance_sessions"], ["휴게 줄", "attendance_breaks"]])("%s 읽기가 계속 실패", (_name, table) => {
  it.each(LOCALES)("홈 출근 카드 — 못 읽었다고 보이고 누르면 근태 화면(%s)", async (locale) => {
    state.locale = locale;
    state.failing.add(table);
    const m = getDictionary(locale).mobile;
    const a = getDictionary(locale).attendance;
    const { clock } = await home();
    expect(clock).toContain(m.homeSectionLoadError);
    expect(clock).toContain(m.homeClockOpenCta);
    expect(clock).toContain('href="/mobile/attendance"');
    for (const wrong of [m.homeClockBefore, m.homeClockIdleTitle, m.homeClockIdleSub, a.ringWorking, a.ringOnBreak]) expect(clock).not.toContain(wrong);
  });

  it.each(LOCALES)("근태 화면 — 다시 시도가 먼저, 출근 · 퇴근 길은 같은 무게로 남는다(%s)", async (locale) => {
    state.locale = locale;
    state.failing.add(table);
    const m = getDictionary(locale).mobile;
    const html = await attendance();
    expect(html).toContain(m.homeSectionLoadError);
    expect(html).toMatch(new RegExp(`<button[^>]*>${m.homeRetry}</button>`));
    // 휴게만 못 읽은 근무자도 퇴근 촬영으로 갈 수 있다. 어느 쪽도 주된 단추가 아니고, 제목은 정상 화면과 같다.
    const copy = getDictionary(locale).attendance;
    for (const [mode, label] of [["in", copy.clockIn], ["out", copy.clockOut]]) expect(html).toContain(`<a class="breakbtn" href="/mobile/attendance/capture?mode=${mode}">${label}</a>`);
    expect(html).not.toMatch(/<a class="clockbtn/);
    // 휴게 중인지 모르는 화면이다 — 모두에게 휴게를 끝내라고 하지 않는다.
    expect(html).not.toContain(copy.breakWarning);
    expect(html).not.toContain(copy.ringIdleLabel);
    for (const path of ["history", "pay", "leave", "transport"]) expect(html).toContain(`href="/mobile/attendance/${path}"`);
    const title = (page: string) => page.match(/<h1[^>]*>(.*?)<\/h1>/)?.[1];
    // 다시 시도 = 같은 화면을 새로 읽기 — 풀렸으면 바로 원래 화면.
    state.failing.clear();
    const recovered = await attendance();
    expect(recovered).not.toContain(m.homeSectionLoadError);
    expect(title(html)).toBe(title(recovered));
  });

  it("한 번만 실패하면 다시 읽어 원래 상태(휴게 중)를 그린다", async () => {
    const { ringOnBreak } = getDictionary("ko").attendance;
    state.failingTimes.set(table, 1);
    expect((await home()).clock).toContain(ringOnBreak);
    state.failingTimes.set(table, 1);
    expect(await attendance()).toContain(ringOnBreak);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("오래 걸린 실패는 다시 읽지 않는다 — 클라이언트가 이미 여러 번 시도했다", async () => {
    const m = getDictionary("ko").mobile;
    state.failing.add(table);
    await home();
    expect(state.reads.filter((t) => t === table)).toHaveLength(2);
    state.reads = [];
    state.failureMs = 7000;
    expect((await home()).clock).toContain(m.homeSectionLoadError);
    expect(state.reads.filter((t) => t === table)).toHaveLength(1);
  });

  it("기록에는 오류 내용 · 사람이 남지 않는다", async () => {
    state.failing.add(table);
    await home();
    expect(errorSpy).toHaveBeenCalled();
    expect(JSON.stringify(errorSpy.mock.calls)).not.toMatch(/secret detail|u-1/);
  });
});

describe("읽힌 상태는 전과 같다", () => {
  it("근무 중 — 한 번만 읽는다", async () => {
    state.tables.attendance_breaks = [];
    const { ringWorking } = getDictionary("ko").attendance;
    expect((await home()).clock).toContain(ringWorking);
    expect(state.reads.filter((t) => t === "attendance_sessions")).toHaveLength(1);
    const html = await attendance();
    expect(html).toContain(ringWorking);
    expect(html).toContain(`${CAPTURE}?mode=out"`);
  });

  it.each(LOCALES)("근무 중인데 출근 시각이 없다 — 「아직 출근 전」이라고 하지 않는다(%s)", async (locale) => {
    state.locale = locale;
    state.tables.attendance_breaks = [];
    state.tables.attendance_sessions[0].clock_in_at = null;
    const { mobile: m, attendance: a } = getDictionary(locale);
    const { clock } = await home();
    expect(clock).toContain(a.ringWorking);
    expect(clock).toContain(`<div class="hm__ch-big">${m.homeClockOpenTitle}</div>`);
    expect(clock).not.toContain(m.homeClockIdleTitle);
  });

  it("진짜 출근 전 — 「출근 전」과 출근 단추, 다시 읽지 않는다", async () => {
    state.tables.attendance_sessions = [];
    const m = getDictionary("ko").mobile;
    const { clock } = await home();
    expect(clock).toContain(m.homeClockBefore);
    expect(clock).toContain(m.homeClockIdleTitle);
    expect(state.reads.filter((t) => t === "attendance_sessions")).toHaveLength(1);
    expect(await attendance()).toContain(`${CAPTURE}"`);
  });
});

describe("홈 체크인 · 체크아웃", () => {
  it("정상 — Beds24 유닛의 방", async () => {
    expect((await home()).places).toEqual(["201"]);
  });

  it.each(LOCALES)("방 목록을 못 읽으면 저장된 방(202)에 붙이지 않고 오류 + 다시 시도(%s)", async (locale) => {
    state.locale = locale;
    state.failing.add("rooms");
    const m = getDictionary(locale).mobile;
    const { places, stats } = await home();
    expect(places).toBeUndefined();
    expect(stats).toContain(m.homeSectionLoadError);
    expect(stats).toContain(m.homeRetry);
    state.failing.clear();
    expect((await home()).places).toEqual(["201"]);
    const logged = errorSpy.mock.calls.filter(([label]: unknown[]) => String(label).startsWith("[home]"));
    expect(logged).toEqual([["[home] check-in/out read failed", { organizationId: ORG, kind: "room_catalog_read_failed" }]]);
  });

  it("방을 등록하지 않은 회사 — 오류가 아니라 저장된 방 이름", async () => {
    state.tables.rooms = [];
    expect((await home()).places).toEqual(["202"]);
  });
});
