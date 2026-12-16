// 알림 연결 묶음 3-b(24a §3-3 3순위) — 새 예약 · 체크인 완료 · 업무일지 Slack 실패. 체크아웃 완료는 보내는 곳이 없어 「준비 중」 그대로.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn() }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: vi.fn(async () => ({ timezone: "America/New_York" })) }));
vi.mock("@/lib/cleaning-assign/rooms", () => ({ loadAssignDayRooms: vi.fn(async () => []) }));
vi.mock("@/lib/buildings/catalog", () => {
  const harbor = {
    id: "b-1",
    key: "harbor-a",
    canonicalName: "Harbor A",
    names: { ko: "하버 A", ja: "ハーバーA", en: "Harbor A" },
  };
  return {
    getOrgBuildingCatalog: vi.fn(async () => ({
      lookup: (name: string) => (["harbor a", "harbor-a"].includes(name.trim().toLowerCase()) ? harbor : null),
      byKey: new Map([["harbor-a", harbor]]),
    })),
  };
});

import { enqueueNotification } from "@/lib/notifications/enqueue";
import { catalogEntry, eventKeyFromLegacy } from "@/lib/notifications/catalog";
import { resolveAdminNotificationHref } from "@/lib/notifications/admin-href";
import { eventNotificationText } from "@/lib/notifications/event-display";
import { isN3NotificationPayload } from "@/lib/notifications/types";
import { eventSource } from "@/lib/notifications/settings-model";
import {
  notifyReservationNotice,
  planReservationNewNotice,
  planReservationNotice,
  type ReservationNotice,
} from "@/lib/notifications/sources/reservations";
import { notifyCheckinCompleted } from "@/lib/notifications/sources/checkin-stays";
import { notifyDailyReportSlackFailed } from "@/lib/notifications/sources/daily-report";
import { getDictionary, type Locale } from "@/lib/i18n";
import { reservationNoticeFromResult } from "@/lib/beds24/process-webhook-booking";

const ORG = "11111111-2222-4333-8444-555555555555";
const STAY = "22222222-3333-4444-8555-666666666666";
const USER = "33333333-4444-4555-8666-777777777777";
const enqueue = vi.mocked(enqueueNotification);

type Response = { data?: unknown; error?: { code?: string; message?: string } | null };
/** 표마다 응답 목록(차례로) — 거른 조건을 기록한다. */
function fakeService(tables: Record<string, Response[]>) {
  const filters: Array<{ table: string; op: string; args: unknown[] }> = [];
  const from = (table: string) => {
    const res = () => {
      const queue = tables[table] ?? [];
      const next = queue.length > 1 ? queue.shift()! : (queue[0] ?? {});
      return Promise.resolve({ data: next.data ?? null, error: next.error ?? null });
    };
    const builder: Record<string, unknown> = {};
    for (const op of ["select", "eq", "neq", "not", "order", "limit", "is", "in", "gte"]) {
      builder[op] = (...args: unknown[]) => {
        filters.push({ table, op, args });
        return builder;
      };
    }
    builder.maybeSingle = () => res();
    builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => res().then(resolve, reject);
    return builder;
  };
  const service = { from, schema: () => ({ from }) };
  return { service: service as never, filters };
}

const orgFiltered = (filters: Array<{ table: string; op: string; args: unknown[] }>, table: string) =>
  filters.some((f) => f.table === table && f.op === "eq" && f.args[0] === "organization_id" && f.args[1] === ORG);

beforeEach(() => {
  enqueue.mockReset();
  enqueue.mockResolvedValue({ status: "queued", created: 1, failed: 0, pushQueued: 0 } as never);
});

describe("카탈로그 · 저장 종류 — 새 enum 없이 있는 종류를 나눠 쓴다", () => {
  it("새 예약은 예약 종류, 체크인 완료는 셀프 체크인 기기 종류, 업무일지 Slack 은 연결 종류", () => {
    expect(catalogEntry("reservation.new")?.legacyType).toBe("reservation_activity");
    expect(catalogEntry("checkin.completed")?.legacyType).toBe("checkin_device_activity");
    expect(catalogEntry("daily_report.slack_result")?.legacyType).toBe("integration_activity");
    expect(eventKeyFromLegacy("reservation_activity", { eventKey: "reservation.new" })).toBe("reservation.new");
    expect(eventKeyFromLegacy("checkin_device_activity", { eventKey: "checkin.completed" })).toBe("checkin.completed");
    expect(eventKeyFromLegacy("checkin_device_activity", {})).toBe("checkin.device_offline");
    expect(eventKeyFromLegacy("integration_activity", { eventKey: "daily_report.slack_result" })).toBe("daily_report.slack_result");
  });

  it("체크아웃 완료는 묶음 4-b 로 이어져 체크인 기기 종류에 eventKey 로 저장된다", () => {
    expect(catalogEntry("checkout.completed")?.legacyType).toBe("checkin_device_activity");
    expect(eventKeyFromLegacy("checkin_device_activity", { eventKey: "checkout.completed" })).toBe("checkout.completed");
    expect(eventSource("checkout.completed")).toBe("self_checkin"); // 셀프 체크인을 켠 회사만
  });

  it("개인 목록 기준 — 새 예약은 늘, 체크인 완료는 셀프 체크인, 업무일지는 업무일지 기능", () => {
    expect(eventSource("reservation.new")).toBeNull();
    expect(eventSource("checkin.completed")).toBe("self_checkin");
    expect(eventSource("daily_report.slack_result")).toBe("work_report");
  });
});

describe("새 예약(reservation.new)", () => {
  const base: ReservationNotice = {
    organizationId: ORG,
    kind: "created",
    reservationId: "r-1",
    propertyName: "Harbor A",
    roomLabel: "Harbor A 201",
    checkInDate: "2026-12-20",
  };

  it("앞으로 체크인하는 확정 예약만, 키는 예약마다 하나, 손님 이름 없음", () => {
    expect(planReservationNewNotice(base, "2026-12-15")).toEqual({
      eventKey: "reservation.new",
      dedupeKey: "reservation_new:r-1",
      payload: { reservationId: "r-1", buildingName: "Harbor A", roomLabel: "201", checkInDate: "2026-12-20" },
    });
  });

  it("오늘 체크인은 1순위 「당일 새 예약」 하나만, 지난 날 · 문의 · 바뀜 · 취소는 없음", () => {
    expect(planReservationNewNotice({ ...base, checkInDate: "2026-12-15" }, "2026-12-15")).toBeNull();
    expect(planReservationNotice({ ...base, checkInDate: "2026-12-15" }, "2026-12-15")?.eventKey).toBe("reservation.same_day_new");
    expect(planReservationNewNotice({ ...base, checkInDate: "2026-12-10" }, "2026-12-15")).toBeNull();
    expect(planReservationNewNotice({ ...base, pendingInquiry: true }, "2026-12-15")).toBeNull();
    expect(planReservationNewNotice({ ...base, kind: "updated" }, "2026-12-15")).toBeNull();
    expect(planReservationNewNotice({ ...base, kind: "cancelled" }, "2026-12-15")).toBeNull();
    expect(planReservationNewNotice({ ...base, reservationId: null }, "2026-12-15")).toBeNull();
    expect(planReservationNewNotice({ ...base, checkInDate: null }, "2026-12-15")).toBeNull();
  });

  it("건물을 따라가기한 사람 · 건물 범위 · 수기 예약은 만든 사람 빠짐(엔진)", async () => {
    const { service, filters } = fakeService({
      notification_follows: [{ data: [{ user_id: "u-follow", event_key: null }, { user_id: "u-other", event_key: "cleaning.started" }] }],
    });
    await notifyReservationNotice(service, { ...base, actorUserId: "boss" }, { now: new Date("2026-12-16T02:00:00Z") });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]![1]).toMatchObject({
      organizationId: ORG,
      eventKey: "reservation.new",
      actorUserId: "boss",
      followerUserIds: ["u-follow"],
      buildingId: "b-1",
      buildingUnknown: false,
      href: "/mobile/calendar?reservationId=r-1",
      sourceType: "reservation",
      sourceId: "r-1",
      dedupeKey: "reservation_new:r-1",
    });
    expect(orgFiltered(filters, "notification_follows")).toBe(true);
  });

  it("오늘(회사 시간대) 체크인이면 당일 새 예약 한 번만 넣는다", async () => {
    const { service } = fakeService({});
    // 2026-12-16 02:00Z = 뉴욕 12-15 21:00
    await notifyReservationNotice(service, { ...base, checkInDate: "2026-12-15" }, { now: new Date("2026-12-16T02:00:00Z") });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]![1].eventKey).toBe("reservation.same_day_new");
  });

  it("Beds24 로 처음 저장됐어도 예약 시각이 오래됐거나 없으면 새 예약 아님(연결 직후 · 놓친 웹훅이 늦게 옴)", () => {
    expect(planReservationNewNotice({ ...base, lateInsert: true }, "2026-12-15")).toBeNull();
    // 같은 배달이 오늘 체크인이면 1순위는 그대로(이 판정은 3순위만)
    expect(planReservationNotice({ ...base, checkInDate: "2026-12-15", lateInsert: true }, "2026-12-15")?.eventKey).toBe(
      "reservation.same_day_new",
    );
  });

  describe("저장 결과 → 새 예약 재료(예약 시각 창 24시간)", () => {
    const now = Date.parse("2026-12-15T12:00:00Z");
    const place = { organizationId: ORG, propertyName: "Harbor A", roomLabel: "Harbor A 201", checkInDate: "2026-12-20" };
    const inserted = {
      ok: true as const,
      mode: "upserted" as const,
      sourceReservationId: "HM1",
      originalReservationId: "HM1",
      mappedStatus: "confirmed" as const,
      reservationId: "r-1",
      activity: { ...place, kind: "created" as const, guestName: null, checkOutDate: null },
    };
    const notice = (payload: Record<string, unknown>, actor?: string) =>
      reservationNoticeFromResult(inserted as never, { payload, notificationActorUserId: actor }, now)!;

    it("최근 예약(24시간 안)만 새 예약", () => {
      expect(planReservationNewNotice(notice({ bookingTime: "2026-12-15T02:00:00Z" }), "2026-12-15")?.eventKey).toBe("reservation.new");
    });
    it("오래된 예약이 처음 들어옴 → 없음", () => {
      expect(planReservationNewNotice(notice({ bookingTime: "2026-11-01T02:00:00Z" }), "2026-12-15")).toBeNull();
    });
    it("예약 시각이 없거나 깨짐 → 없음(조용히)", () => {
      expect(planReservationNewNotice(notice({}), "2026-12-15")).toBeNull();
      expect(planReservationNewNotice(notice({ bookingTime: "nope" }), "2026-12-15")).toBeNull();
    });
    it("수기 예약 만들기는 늘 새 예약(예약 시각 안 봄)", () => {
      expect(planReservationNewNotice(notice({}, "boss"), "2026-12-15")?.eventKey).toBe("reservation.new");
    });
    it("문의 · 요청 → 확정은 확정 시점으로 판단(예약 시각 안 봄)", () => {
      const confirmed = reservationNoticeFromResult(
        { ...inserted, activity: undefined, confirmedFromInquiry: place } as never,
        { payload: { status: "confirmed", bookingTime: "2026-10-01T00:00:00Z" } },
        now,
      )!;
      expect(planReservationNewNotice(confirmed, "2026-12-15")?.eventKey).toBe("reservation.new");
    });
  });

  it("건물을 못 찾으면 건물 모름 — 따라가기 사람 없음(건물 범위로 줄인 사람에게 새지 않게)", async () => {
    const { service } = fakeService({});
    await notifyReservationNotice(service, { ...base, propertyName: "Nowhere", roomLabel: "Nowhere 1" }, { now: new Date("2026-12-16T02:00:00Z") });
    expect(enqueue.mock.calls[0]![1]).toMatchObject({ eventKey: "reservation.new", buildingId: null, buildingUnknown: true, followerUserIds: [] });
  });
});

describe("체크인 완료(checkin.completed) — 직원 「확인함」", () => {
  const notice = { organizationId: ORG, actorUserId: USER, stayId: STAY, propertyKey: "harbor-a", checkInDate: "2026-12-20" };

  it("예약 · 건물을 따라가기한 사람, 방 수, 키는 숙박마다 하나", async () => {
    const { service, filters } = fakeService({
      stay_rooms: [{ data: [{ reservation_id: "r-1", room_label: "201" }, { reservation_id: "r-2", room_label: "Harbor A 202" }] }],
      notification_follows: [
        { data: [{ user_id: "u-res", event_key: null }, { user_id: "u-x", event_key: "checkout.completed" }] },
        { data: [{ user_id: "u-bld", event_key: "checkin.completed" }, { user_id: "u-res", event_key: null }] },
      ],
    });
    await notifyCheckinCompleted(service, notice);
    expect(enqueue).toHaveBeenCalledTimes(1);
    const input = enqueue.mock.calls[0]![1];
    expect(input).toMatchObject({
      organizationId: ORG,
      eventKey: "checkin.completed",
      actorUserId: USER,
      buildingId: "b-1",
      buildingUnknown: false,
      href: "/mobile/calendar?reservationId=r-1",
      sourceType: "checkin_stay",
      sourceId: STAY,
      dedupeKey: `checkin_completed:${STAY}`,
      payload: { stayId: STAY, buildingName: "Harbor A", roomLabel: "201", roomCount: 2, checkInDate: "2026-12-20" },
    });
    expect([...(input.followerUserIds ?? [])].sort()).toEqual(["u-bld", "u-res"]);
    expect(orgFiltered(filters, "stay_rooms")).toBe(true);
    expect(orgFiltered(filters, "notification_follows")).toBe(true);
    expect(filters.some((f) => f.table === "notification_follows" && f.op === "in" && JSON.stringify(f.args[1]) === '["r-1","r-2"]')).toBe(true);
  });

  it("건물을 못 찾으면 건물 모름 · 예약 따라가기만", async () => {
    const { service } = fakeService({
      stay_rooms: [{ data: [{ reservation_id: "r-1", room_label: "201" }] }],
      notification_follows: [{ data: [{ user_id: "u-res", event_key: null }] }],
    });
    await notifyCheckinCompleted(service, { ...notice, propertyKey: "unknown" });
    expect(enqueue.mock.calls[0]![1]).toMatchObject({ buildingId: null, buildingUnknown: true, followerUserIds: ["u-res"] });
  });

  it("「확인함」이 처음 바뀐 뒤에만 응답 다음에 넣는다(이미 확인된 건은 다시 안 울림)", () => {
    const source = readFileSync(join(process.cwd(), "src/actions/checkin/stays.ts"), "utf8");
    const verify = source.slice(source.indexOf("export async function markCheckinStayVerified"), source.indexOf("export type RevealCheckinCodeResult"));
    expect(verify).toContain("scheduleCheckinCompleted(");
    expect(verify.indexOf("scheduleCheckinCompleted(")).toBeGreaterThan(verify.indexOf('logCheckinActivity(gate, "checkin.stay_verified"'));
  });
});

describe("업무일지 Slack 실패(daily_report.slack_result) — 실패일 때만", () => {
  it("보낸 사람을 따라가기한 사람, 키는 사람 · 날짜마다 하나, 본문은 싣지 않는다", async () => {
    const { service, filters } = fakeService({
      notification_follows: [{ data: [{ user_id: "u-boss", event_key: null }, { user_id: "u-no", event_key: "attendance.clock_in" }] }],
    });
    await notifyDailyReportSlackFailed(service, { organizationId: ORG, userId: USER, reportDate: "2026-12-16", reason: "error", actorUserId: USER });
    const input = enqueue.mock.calls[0]![1];
    expect(input).toMatchObject({
      organizationId: ORG,
      eventKey: "daily_report.slack_result",
      actorUserId: USER,
      followerUserIds: ["u-boss"],
      href: "/mobile/settings/integrations",
      sourceType: "daily_report",
      sourceId: USER,
      dedupeKey: `daily_report_slack_failed:${USER}:2026-12-16`,
      payload: { reportDate: "2026-12-16", reason: "error" },
    });
    expect(filters.some((f) => f.op === "eq" && f.args[0] === "target_type" && f.args[1] === "person")).toBe(true);
    expect(filters.some((f) => f.op === "in" && f.args[0] === "target_id" && JSON.stringify(f.args[1]) === JSON.stringify([USER]))).toBe(true);
    expect(orgFiltered(filters, "notification_follows")).toBe(true);
  });

  it("직접 보내기 · 예약 보내기 둘 다 실패 분기에서만 부른다", () => {
    const action = readFileSync(join(process.cwd(), "src/actions/task-report.ts"), "utf8");
    const failBranch = action.slice(action.indexOf("if (!posted.ok)"), action.indexOf("logDailyReportSent({"));
    expect(failBranch).toContain("scheduleDailyReportSlackFailed(");
    const tick = readFileSync(join(process.cwd(), "src/app/api/tasks/report-tick/route.ts"), "utf8");
    const tickFail = tick.slice(tick.indexOf("if (!posted.ok)"), tick.indexOf('await finish({ status: "sent" })'));
    expect(tickFail).toContain("scheduleDailyReportSlackFailed(");
  });
});

describe("표시 · 대시보드 주소", () => {
  const payloads = [
    { eventKey: "reservation.new", reservationId: "r-1", buildingName: "Harbor A", roomLabel: "201", checkInDate: "2026-12-20" },
    { eventKey: "checkin.completed", stayId: STAY, buildingName: "Harbor A", roomLabel: "201", roomCount: 2, checkInDate: "2026-12-20" },
    { eventKey: "daily_report.slack_result", reportDate: "2026-12-16", reason: "not_configured" },
  ];

  it("세 언어 모두 제목 · 대상이 있고 건물은 번역 이름으로", () => {
    for (const payload of payloads) expect(isN3NotificationPayload(payload)).toBe(true);
    for (const locale of ["ko", "ja", "en"] as Locale[]) {
      const localized = { ko: "하버 A", ja: "ハーバーA", en: "Harbor Alpha" }[locale];
      const names = { "Harbor A": localized };
      for (const payload of payloads) {
        const text = eventNotificationText(payload, locale, names);
        expect(text?.title, `${locale} ${payload.eventKey}`).toBeTruthy();
        expect(text?.object, `${locale} ${payload.eventKey}`).toBeTruthy();
        if ("buildingName" in payload) expect(text?.object).toContain(localized);
        const label = (getDictionary(locale).notificationSettings.events as Record<string, string>)[payload.eventKey];
        expect(label, `${locale} ${payload.eventKey} 설정 이름`).toBeTruthy();
      }
    }
    const checkin = eventNotificationText(payloads[1], "en", {})!;
    expect(checkin.object).toContain("+1");
  });

  it("대시보드 — 예약 캘린더 · 그날 체크인 · 연결 설정", () => {
    const href = (payload: Record<string, unknown>) => resolveAdminNotificationHref("/mobile/calendar", { payload } as never);
    expect(href(payloads[0])).toBe("/admin/calendar");
    expect(href(payloads[1])).toBe("/admin/checkin?date=2026-12-20");
    expect(href(payloads[2])).toBe("/admin/settings/integrations");
  });
});
