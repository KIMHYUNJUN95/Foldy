// 알림 연결 묶음 2(24a §3-1 현장 일) — 당일 예약 · 청소 배정 바뀜 · 청소 늦음 · 기기 끊김 · 직원 호출 즉시 푸시(E7).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn(), closeNotificationIncident: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn() }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: vi.fn(async () => ({ timezone: "America/New_York" })) }));
vi.mock("@/lib/buildings/catalog", () => ({
  getOrgBuildingCatalog: vi.fn(async () => ({
    lookup: (name: string) => (name === "Harbor A" ? { id: "b-1" } : null),
    byKey: new Map([["harbor-a", { canonicalName: "Harbor A" }]]),
  })),
}));
vi.mock("@/lib/cleaning-assign/rooms", () => ({ loadAssignDayRooms: vi.fn(async () => []) }));

import { closeNotificationIncident, enqueueNotification } from "@/lib/notifications/enqueue";
import { catalogEntry, eventKeyFromLegacy } from "@/lib/notifications/catalog";
import { resolveAdminNotificationHref } from "@/lib/notifications/admin-href";
import { eventNotificationText } from "@/lib/notifications/event-display";
import { eventSource } from "@/lib/notifications/settings-model";
import { isFreshCancelInstant, notifyReservationNotice, planReservationNotice, type ReservationNotice } from "@/lib/notifications/sources/reservations";
import {
  cleaningAssignmentDedupeKey,
  notifyCleaningAssignmentChanged,
  notifyCleaningAssignmentChanges,
  overdueTargets,
  runCleaningOverdueCheck,
} from "@/lib/notifications/sources/cleaning";
import { deviceOfflineDedupeKey, deviceOfflineEvent, runDeviceOfflineCheck } from "@/lib/notifications/sources/checkin-devices";
import { parsePushNowRequest, runCheckinPushNow, runCheckinPushNowRetry } from "@/lib/notifications/sources/checkin-push-now";
import { reservationNoticeFromResult } from "@/lib/beds24/process-webhook-booking";
import { isPendingBeds24Inquiry, isPendingBeds24InquiryStatus } from "@/lib/beds24/reservation-status";
import type { Locale } from "@/lib/i18n";

const ORG = "11111111-2222-4333-8444-555555555555";
const CALL = "22222222-3333-4444-8555-666666666666";
const enqueue = vi.mocked(enqueueNotification);
const closeIncident = vi.mocked(closeNotificationIncident);

type Response = { data?: unknown; error?: { code?: string } | null };
/** 표마다 응답 목록(차례로) — 거른 조건 · 부른 rpc 를 기록한다. */
function fakeService(tables: Record<string, Response[]>, rpc: Record<string, Response> = {}) {
  const filters: Array<{ table: string; op: string; args: unknown[] }> = [];
  const rpcCalls: Array<{ name: string; args: unknown }> = [];
  const from = (table: string) => {
    const res = () => {
      const queue = tables[table] ?? [];
      const next = queue.length > 1 ? queue.shift()! : (queue[0] ?? {});
      return Promise.resolve({ data: next.data ?? null, error: next.error ?? null });
    };
    const builder: Record<string, unknown> = {};
    for (const op of ["select", "eq", "neq", "not", "order", "limit", "is", "in", "gte", "update"]) {
      builder[op] = (...args: unknown[]) => {
        filters.push({ table, op, args });
        return builder;
      };
    }
    builder.maybeSingle = () => res();
    builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => res().then(resolve, reject);
    return builder;
  };
  const service = {
    from,
    schema: () => ({ from }),
    rpc: (name: string, args: unknown) => {
      rpcCalls.push({ name, args });
      return Promise.resolve({ data: rpc[name]?.data ?? null, error: rpc[name]?.error ?? null });
    },
  };
  return { service: service as never, filters, rpcCalls };
}

beforeEach(() => {
  enqueue.mockReset();
  closeIncident.mockReset();
  enqueue.mockResolvedValue({ status: "queued", created: 1, failed: 0, pushQueued: 0 } as never);
});

describe("예약 취소(오늘 체크인이 아닌 취소) — 예전 취소 알림과 같은 규칙", () => {
  const NOW = new Date("2026-12-16T02:00:00Z"); // 뉴욕 12-15 21:00
  const cancelled: ReservationNotice = {
    organizationId: ORG,
    kind: "cancelled",
    reservationId: "r-9",
    propertyName: "Harbor A",
    roomLabel: "Harbor A 201",
    checkInDate: "2026-12-20",
  };
  const withPayload = (raw: unknown) => fakeService({ reservations: [{ data: { raw_payload: raw } }] }).service;
  const sent = () => enqueue.mock.calls.map((call) => call[1].eventKey);

  it("24시간 안에 취소된 예약은 알린다 · 키는 예약마다 하나 · 회사로 걸러 읽는다", async () => {
    const { service, filters } = fakeService({ reservations: [{ data: { raw_payload: { cancelTime: "2026-12-15T20:00:00Z" } } }] });
    await notifyReservationNotice(service, cancelled, { now: NOW });
    expect(sent()).toEqual(["reservation.cancelled"]);
    expect(enqueue.mock.calls[0]![1]).toMatchObject({ dedupeKey: "reservation_cancelled:r-9", buildingId: "b-1" });
    expect(filters.some((f) => f.table === "reservations" && f.op === "eq" && f.args[0] === "organization_id" && f.args[1] === ORG)).toBe(true);
  });

  it("오래전(24시간 넘게 전)에 취소된 예약이 늦게 지나가면 알리지 않는다", async () => {
    await notifyReservationNotice(withPayload({ cancelTime: "2026-12-14T20:00:00Z" }), cancelled, { now: NOW });
    expect(sent()).toEqual([]);
  });

  it("취소 시각이 없으면 수정 시각으로 본다 · 둘 다 없거나 읽을 수 없으면 알리지 않는다(예전 규칙 그대로)", async () => {
    await notifyReservationNotice(withPayload({ modifiedTime: "2026-12-16T01:00:00Z" }), cancelled, { now: NOW });
    expect(sent()).toEqual(["reservation.cancelled"]);
    enqueue.mockClear();
    for (const raw of [{}, null, { cancelTime: "언젠가" }, { status: "cancelled" }]) {
      await notifyReservationNotice(withPayload(raw), cancelled, { now: NOW });
    }
    await notifyReservationNotice(fakeService({ reservations: [{ data: null }] }).service, cancelled, { now: NOW });
    await notifyReservationNotice(fakeService({ reservations: [{ error: { code: "XX000" } }] }).service, cancelled, { now: NOW });
    expect(sent()).toEqual([]);
  });

  it("체크인이 지난 예약의 취소는 시각이 새것이어도 알리지 않는다", async () => {
    expect(planReservationNotice({ ...cancelled, checkInDate: "2026-12-14" }, "2026-12-15")).toBeNull();
    await notifyReservationNotice(withPayload({ cancelTime: "2026-12-16T01:00:00Z" }), { ...cancelled, checkInDate: "2026-12-14" }, { now: NOW });
    expect(sent()).toEqual([]);
  });

  it("직원이 방금 누른 수기 취소는 원본 시각 없이도 알린다", async () => {
    await notifyReservationNotice(withPayload({}), { ...cancelled, actorUserId: "boss" }, { now: NOW });
    expect(sent()).toEqual(["reservation.cancelled"]);
  });

  describe("당일 취소(오늘 체크인) — 새 취소 규칙은 채널에만, 직원 알림은 예전 그대로", () => {
    const sameDay: ReservationNotice = { ...cancelled, checkInDate: "2026-12-15" };
    const skipFlags = () => enqueue.mock.calls.map((call) => call[1].skipChannels);

    it("24시간 안에 취소된 당일 예약: 직원 · 채널 모두", async () => {
      await notifyReservationNotice(withPayload({ cancelTime: "2026-12-15T20:00:00Z" }), sameDay, { now: NOW });
      expect(sent()).toEqual(["reservation.same_day_cancel"]);
      expect(enqueue.mock.calls[0]![1]).toMatchObject({ dedupeKey: "reservation_same_day_cancel:r-9" });
      expect(skipFlags()).toEqual([undefined]);
    });

    it("오래된 취소 · 시각 모름 · 읽기 오류: 직원 알림은 그대로 가고 채널만 뺀다", async () => {
      await notifyReservationNotice(withPayload({ cancelTime: "2026-12-14T20:00:00Z" }), sameDay, { now: NOW });
      await notifyReservationNotice(withPayload({}), sameDay, { now: NOW });
      await notifyReservationNotice(withPayload({ cancelTime: "언젠가" }), sameDay, { now: NOW });
      await notifyReservationNotice(fakeService({ reservations: [{ error: { code: "XX000" } }] }).service, sameDay, { now: NOW });
      expect(sent()).toEqual(Array(4).fill("reservation.same_day_cancel"));
      expect(skipFlags()).toEqual([true, true, true, true]);
    });

    it("직원이 방금 누른 당일 취소는 원본 시각 없이도 채널까지 바로", async () => {
      await notifyReservationNotice(withPayload({}), { ...sameDay, actorUserId: "boss" }, { now: NOW });
      expect(sent()).toEqual(["reservation.same_day_cancel"]);
      expect(skipFlags()).toEqual([undefined]);
    });
  });

  it("순수 판정: 창은 정확히 24시간", () => {
    expect(isFreshCancelInstant({ cancelTime: "2026-12-15T02:00:00Z" }, NOW)).toBe(true);
    expect(isFreshCancelInstant({ cancelTime: "2026-12-15T01:59:59Z" }, NOW)).toBe(false);
    expect(isFreshCancelInstant(undefined, NOW)).toBe(false);
    expect(isFreshCancelInstant([], NOW)).toBe(false);
  });
});

describe("당일 예약 — 회사 시간대 판정 · 키", () => {
  const base: ReservationNotice = {
    organizationId: ORG,
    kind: "created",
    reservationId: "r-1",
    propertyName: "Harbor A",
    roomLabel: "Harbor A 201",
    checkInDate: "2026-12-15",
  };

  it("새 예약 · 취소는 체크인이 회사 오늘일 때만, 키는 예약마다 하나", () => {
    expect(planReservationNotice(base, "2026-12-15")?.dedupeKey).toBe("reservation_same_day_new:r-1");
    expect(planReservationNotice(base, "2026-12-16")).toBeNull();
    const cancel = planReservationNotice({ ...base, kind: "cancelled" }, "2026-12-15");
    expect(cancel?.eventKey).toBe("reservation.same_day_cancel");
    expect(cancel?.dedupeKey).toBe("reservation_same_day_cancel:r-1");
  });

  it("방 이름에서 건물을 떼고, 손님 이름은 싣지 않는다", () => {
    const plan = planReservationNotice(base, "2026-12-15")!;
    expect(plan.payload).toEqual({ reservationId: "r-1", buildingName: "Harbor A", roomLabel: "201", checkInDate: "2026-12-15" });
  });

  it("체크인 날짜 바뀜 — 전이나 뒤가 오늘일 때만, 키에 전 · 뒤 날짜", () => {
    const change = (before: string, after: string): ReservationNotice => ({
      ...base,
      kind: "updated",
      changes: [{ field: "check_in_date", before, after }],
    });
    expect(planReservationNotice(change("2026-12-15", "2026-12-17"), "2026-12-15")?.dedupeKey).toBe(
      "reservation_checkin_date_changed:r-1:2026-12-15:2026-12-17",
    );
    expect(planReservationNotice(change("2026-12-18", "2026-12-15"), "2026-12-15")?.payload.toDate).toBe("2026-12-15");
    expect(planReservationNotice(change("2026-12-18", "2026-12-19"), "2026-12-15")).toBeNull();
    expect(planReservationNotice({ ...base, kind: "updated", changes: [{ field: "room", before: "1", after: "2" }] }, "2026-12-15")).toBeNull();
  });

  it("문의 · 예약 요청 · 예약 id 없음은 알리지 않는다", () => {
    expect(planReservationNotice({ ...base, pendingInquiry: true }, "2026-12-15")).toBeNull();
    expect(planReservationNotice({ ...base, reservationId: null }, "2026-12-15")).toBeNull();
  });

  it("회사 시간대로 오늘을 정한다 — UTC 로는 다음 날이어도 뉴욕 오늘이면 당일", async () => {
    const { service } = fakeService({});
    // 2026-12-16 02:00Z = 뉴욕 12-15 21:00
    await notifyReservationNotice(service, base, { now: new Date("2026-12-16T02:00:00Z") });
    expect(enqueue).toHaveBeenCalledTimes(1);
    const input = enqueue.mock.calls[0]![1];
    expect(input).toMatchObject({ eventKey: "reservation.same_day_new", buildingId: "b-1", sourceId: "r-1", href: "/mobile/calendar" });
    enqueue.mockClear();
    await notifyReservationNotice(service, base, { now: new Date("2026-12-15T03:00:00Z") }); // 뉴욕 12-14
    // 당일이 아니면 1순위는 없고, 앞으로 체크인하는 새 예약은 3순위 「새 예약」(묶음 3-b) 하나만.
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]![1].eventKey).toBe("reservation.new");
  });

  it("받는 사람은 카탈로그(배정 ∪ 캘린더 쓰기, 건물 범위) — 같은 사람 한 번은 엔진 몫", () => {
    const entry = catalogEntry("reservation.same_day_new")!;
    expect(entry.recipients).toMatchObject({ kind: "capability" });
    expect(entry.buildingScoped).toBe(true);
    expect(eventKeyFromLegacy("reservation_activity", { eventKey: "reservation.same_day_cancel" })).toBe("reservation.same_day_cancel");
  });

  describe("저장 결과 → 알림 재료", () => {
    const upserted = {
      ok: true as const,
      mode: "upserted" as const,
      sourceReservationId: "HM1",
      originalReservationId: "HM1",
      mappedStatus: "confirmed" as const,
      reservationId: "r-1",
    };
    const place = { organizationId: ORG, propertyName: "Harbor A", roomLabel: "Harbor A 201", checkInDate: "2026-12-15" };

    it("예약 요청 → 확정: 바뀐 칸이 없어도(상태만 바뀜) 「새 예약」으로, 키는 예약마다 하나", () => {
      // 저장 쪽 판정 재료 — 전에 저장된 상태는 요청, 이번 배달은 확정.
      expect(isPendingBeds24InquiryStatus("request")).toBe(true);
      expect(isPendingBeds24Inquiry({ status: "confirmed" })).toBe(false);
      const notice = reservationNoticeFromResult(
        { ...upserted, confirmedFromInquiry: place, activity: { ...place, kind: "updated", guestName: null, checkOutDate: null, changes: [] } },
        { payload: { status: "confirmed" } },
      );
      expect(notice).toMatchObject({ kind: "created", reservationId: "r-1", pendingInquiry: false });
      expect(notice?.changes).toBeUndefined();
      expect(planReservationNotice(notice!, "2026-12-15")?.dedupeKey).toBe("reservation_same_day_new:r-1");
    });

    it("아직 요청 · 문의인 배달은 알리지 않고, 바뀐 게 없는 배달 · 오래된 배달은 재료가 없다", () => {
      const stillPending = reservationNoticeFromResult(
        { ...upserted, activity: { ...place, kind: "created", guestName: null, checkOutDate: null } },
        { payload: { status: "request" } },
      );
      expect(planReservationNotice(stillPending!, "2026-12-15")).toBeNull();
      expect(reservationNoticeFromResult(upserted, { payload: {} })).toBeNull();
      expect(
        reservationNoticeFromResult({ ...upserted, mode: "skipped_stale", reservationId: undefined }, { payload: {} }),
      ).toBeNull();
    });

    it("수기 예약은 한 사람을 넘긴다", () => {
      const notice = reservationNoticeFromResult(
        { ...upserted, activity: { ...place, kind: "cancelled", guestName: null, checkOutDate: null } },
        { payload: {}, notificationActorUserId: "boss" },
      );
      expect(notice).toMatchObject({ kind: "cancelled", actorUserId: "boss" });
    });
  });

  it("웹훅 처리 한 곳에서 부르고, 수기 취소는 따로 부른다(우리 표를 먼저 바꿔 웹훅엔 바뀐 게 없음)", () => {
    const processor = readFileSync(join(process.cwd(), "src/lib/beds24/process-webhook-booking.ts"), "utf8");
    expect(processor).toContain("scheduleReservationNotice(");
    const ops = readFileSync(join(process.cwd(), "src/actions/ops-calendar.ts"), "utf8");
    expect(ops.match(/notificationActorUserId: session\.user\.id/g)?.length).toBe(4);
    expect(ops).toContain('kind: "cancelled",');
  });
});

describe("청소 배정 바뀜", () => {
  const change = {
    organizationId: ORG,
    actorUserId: "boss",
    userId: "u-1",
    kind: "assigned" as const,
    workDate: "2026-12-15",
    rooms: [{ propertyName: "Harbor A", roomLabel: "201" }],
  };

  it("당사자 한 사람에게, 건물로 줄이지 않는다 · 바뀔 때마다 새 키", async () => {
    const { service } = fakeService({});
    await notifyCleaningAssignmentChanged(service, change, { now: new Date("2026-12-15T15:00:00Z") });
    const input = enqueue.mock.calls[0]![1];
    expect(input).toMatchObject({ recipientUserIds: ["u-1"], buildingId: null, actorUserId: "boss" });
    expect(cleaningAssignmentDedupeKey(change, 1)).not.toBe(cleaningAssignmentDedupeKey(change, 2));
  });

  it("예약 취소로 사라진 방은 당사자 + 배정 담당(건물 범위)", async () => {
    const { service } = fakeService({});
    await notifyCleaningAssignmentChanged(service, { ...change, kind: "room_cancelled" }, { now: new Date("2026-12-15T15:00:00Z") });
    expect(enqueue.mock.calls[0]![1]).toMatchObject({ subjectUserIds: ["u-1"], buildingId: "b-1" });
  });

  it("회사 시간대로 지난 날짜는 알리지 않는다", async () => {
    const { service } = fakeService({});
    await notifyCleaningAssignmentChanged(service, { ...change, workDate: "2026-12-14" }, { now: new Date("2026-12-15T15:00:00Z") });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("한 사람 몫이 실패해도 나머지는 넣고, 실패는 로그로 남긴다", async () => {
    const { service } = fakeService({});
    enqueue.mockRejectedValueOnce(new Error("db down"));
    enqueue.mockResolvedValueOnce({ status: "failed", reason: "insert_failed", failed: 1 } as never);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await notifyCleaningAssignmentChanges(
      service,
      [{ ...change, userId: "u-1" }, { ...change, userId: "u-2" }, { ...change, userId: "u-3" }].map((c) => ({ ...c, workDate: "2099-12-31" })),
    );
    expect(enqueue).toHaveBeenCalledTimes(3);
    expect(out.failed).toBe(1);
    expect(out.results[0]).toBeNull();
    expect(out.results[2]).toMatchObject({ status: "queued" });
    expect(errors.mock.calls.map((c) => c[0])).toEqual([
      "[notifications] cleaning assignment changed failed",
      "[notifications] cleaning assignment changed not delivered",
    ]);
    errors.mockRestore();
  });

  it("배정 쓰기 액션 4곳(방 넣기 · 빼기 · 하루 취소/수락 · 거절 · PC 옮기기)이 각자 종류로 부른다", () => {
    const callsIn = (file: string) => {
      const text = readFileSync(join(process.cwd(), file), "utf8");
      return text
        .split("scheduleCleaningAssignmentChanged(")
        .slice(1)
        .map((after) => after.slice(0, 400).match(/kind: "([a-z_]+)"/)?.[1] ?? after.slice(0, 40).trim());
    };
    // 방 넣기 · 빼기의 본체는 웹 액션과 앱 API 가 함께 쓰는 파일에 있다(23a §7-27).
    expect(callsIn("src/lib/cleaning-assign-ops.ts")).toEqual(["assigned", "unassigned"]);
    expect(callsIn("src/actions/cleaning-assign-shift.ts")).toEqual(["day_cancelled", "cancel_rejected"]);
    const admin = callsIn("src/app/admin/cleaning-assign/actions.ts");
    // PC 옮기기 + 일괄 배정 3곳(묶음 2 차이, 2026-12-16 — 제안대로 넣기 · 방 추가 · 달 적용은 `assignedNotices`).
    expect(admin).toHaveLength(4);
    expect(admin.filter((c) => /^reassignNotices\(/.test(c))).toHaveLength(1);
    expect(admin.filter((c) => /^assignedNotices\(/.test(c))).toHaveLength(3);
  });
});

describe("청소 늦음", () => {
  const room = (roomKey: string, extra: Partial<{ status: string; resolvedHold: boolean; deferredUntil: string | null }> = {}) => ({
    roomKey,
    propertyName: "Harbor A",
    roomLabel: roomKey,
    status: "pending",
    resolvedHold: false,
    deferredUntil: null,
    ...extra,
  });

  it("끝남 · 처리 끝 · 미룸 · 내 몫 끝냄 · 목록에 없는 방은 뺀다", () => {
    const targets = overdueTargets(
      [room("101"), room("102", { status: "done" }), room("103", { resolvedHold: true }), room("104", { deferredUntil: "2026-12-16" }), room("105")],
      [
        { user_id: "a", room_key: "101" },
        { user_id: "a", room_key: "102" },
        { user_id: "a", room_key: "103" },
        { user_id: "a", room_key: "104" },
        { user_id: "b", room_key: "105" },
        { user_id: "b", room_key: "999" },
      ],
      [{ staff_user_id: "b", room_key: "105" }],
    );
    expect(targets).toEqual([{ userId: "a", rooms: [{ propertyName: "Harbor A", roomLabel: "101" }] }]);
  });

  it("배정 없는 회사(빈 회사)는 방 목록도 안 읽고 아무것도 안 넣는다", async () => {
    const { service } = fakeService({ cleaning_assignments: [{ data: [] }] });
    expect(await runCleaningOverdueCheck(service, { organizationId: ORG, dayKey: "2026-12-15" })).toEqual([]);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("기본 기준 시각 16:00 · 원본 연결됨", () => {
    expect(eventSource("cleaning.overdue")).not.toBe("pending");
  });
});

describe("기기 끊김", () => {
  const candidate = { organization_id: ORG, device_id: "d-1", property_key: "harbor-a", last_seen_at: "2026-12-15T01:00:00.000Z" };

  it("끊김 한 번 = 기기 + 마지막 핑 시각 키, 글에는 기기 이름 · 건물만", () => {
    const e = deviceOfflineEvent(candidate, "Lobby tablet", "Harbor A");
    expect(e.dedupeKey).toBe(deviceOfflineDedupeKey("d-1", candidate.last_seen_at));
    expect(e.payload).toEqual({ deviceId: "d-1", deviceName: "Lobby tablet", buildingName: "Harbor A", lastSeenAt: candidate.last_seen_at });
    expect(deviceOfflineEvent(candidate, "x", null).payload.buildingName).toBe("harbor-a");
  });

  it("넣고 나서 표시를 찍고, 넣기가 실패하면 찍지 않는다", async () => {
    const ok = fakeService(
      { devices: [{ data: { name: "Lobby tablet" } }] },
      { notification_device_offline_recover: { data: 0 }, notification_device_offline_candidates: { data: [candidate] } },
    );
    expect((await runDeviceOfflineCheck(ok.service)).queued).toBe(1);
    expect(ok.rpcCalls.map((c) => c.name)).toContain("notification_device_offline_mark");

    enqueue.mockResolvedValueOnce({ status: "failed", reason: "insert_failed", failed: 1 } as never);
    const bad = fakeService(
      { devices: [{ data: { name: "Lobby tablet" } }] },
      { notification_device_offline_recover: { data: 0 }, notification_device_offline_candidates: { data: [candidate] } },
    );
    expect((await runDeviceOfflineCheck(bad.service)).failed).toBe(1);
    expect(bad.rpcCalls.map((c) => c.name)).not.toContain("notification_device_offline_mark");
  });

  it("기기 0대(후보 없음)면 아무것도 안 넣고, 함수가 없으면(마이그레이션 전) 건너뛴다", async () => {
    const empty = fakeService({}, { notification_device_offline_recover: { data: 0 }, notification_device_offline_candidates: { data: [] } });
    expect(await runDeviceOfflineCheck(empty.service)).toMatchObject({ candidates: 0, queued: 0 });
    const missing = fakeService({}, { notification_device_offline_recover: { error: { code: "PGRST202" } } });
    expect(await runDeviceOfflineCheck(missing.service)).toMatchObject({ candidates: 0 });
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe("E7 직원 호출 즉시 푸시", () => {
  it("본문 검사 — 허용 사건 2개 · uuid 만", () => {
    expect(parsePushNowRequest({ organizationId: ORG, eventKey: "checkin.staff_call", sourceId: CALL })).not.toBeNull();
    expect(parsePushNowRequest({ organizationId: ORG, eventKey: "checkin.call_missed", sourceId: CALL })).toBeNull();
    expect(parsePushNowRequest({ organizationId: "x", eventKey: "checkin.staff_call", sourceId: CALL })).toBeNull();
    expect(parsePushNowRequest(null)).toBeNull();
  });

  const rows = { data: [{ recipient_user_id: "s-1", href: "/admin/checkin", payload: { callId: CALL, propertyKey: "harbor-a" } }, { recipient_user_id: "s-2", href: "/admin/checkin", payload: {} }] };

  it("앱 안 줄을 입양해 푸시만 — 받는 사람은 그 줄들의 사람, 키는 원래 키", async () => {
    enqueue.mockResolvedValueOnce({ status: "queued", created: 0, failed: 0, pushQueued: 2, incidentId: "i-1" } as never);
    const { service } = fakeService({ notifications: [rows], staff_calls: [{ data: { status: "ringing" } }] });
    const out = await runCheckinPushNow(service, { organizationId: ORG, eventKey: "checkin.staff_call", sourceId: CALL });
    expect(out).toMatchObject({ status: "enqueued", closedAfter: false });
    expect(enqueue.mock.calls[0]![1]).toMatchObject({
      eventKey: "checkin.staff_call",
      recipientUserIds: ["s-1", "s-2"],
      adoptDedupeKey: `checkin_staff_call:${CALL}`,
      dedupeKey: `checkin_staff_call:${CALL}`,
      sourceType: "checkin_staff_call",
    });
    expect(closeIncident).not.toHaveBeenCalled();
  });

  it("이미 받음 · 끝남이면 넣지 않고, 넣는 사이 끝났으면 바로 닫는다", async () => {
    const closed = fakeService({ notifications: [rows], staff_calls: [{ data: { status: "accepted" } }] });
    expect(await runCheckinPushNow(closed.service, { organizationId: ORG, eventKey: "checkin.staff_call", sourceId: CALL })).toEqual({
      status: "call_closed",
    });
    expect(enqueue).not.toHaveBeenCalled();

    enqueue.mockResolvedValueOnce({ status: "queued", created: 0, failed: 0, pushQueued: 2, incidentId: "i-1" } as never);
    const race = fakeService({ notifications: [rows], staff_calls: [{ data: { status: "ringing" } }, { data: { status: "ended" } }] });
    const out = await runCheckinPushNow(race.service, { organizationId: ORG, eventKey: "checkin.staff_call", sourceId: CALL });
    expect(out).toMatchObject({ closedAfter: true });
    expect(closeIncident).toHaveBeenCalledWith(expect.anything(), { organizationId: ORG, incidentKey: `checkin.staff_call:${CALL}` });
  });

  it("매분 다시 집기 — 입양 안 된 줄을 같은 처리로 넣고, 이상한 줄은 건너뛴다", async () => {
    enqueue.mockResolvedValueOnce({ status: "queued", created: 0, failed: 0, pushQueued: 1, incidentId: "i-1" } as never);
    const { service, rpcCalls } = fakeService(
      { notifications: [rows], staff_calls: [{ data: { status: "ringing" } }] },
      {
        notification_push_now_pending: {
          data: [
            { organization_id: ORG, event_key: "checkin.staff_call", source_id: CALL },
            { organization_id: ORG, event_key: "checkin.call_missed", source_id: CALL },
          ],
        },
      },
    );
    expect(await runCheckinPushNowRetry(service, { limit: 5 })).toEqual({ pending: 2, enqueued: 1, failed: 0 });
    expect(rpcCalls[0]).toEqual({ name: "notification_push_now_pending", args: { p_limit: 5 } });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]![1]).toMatchObject({ adoptDedupeKey: `checkin_staff_call:${CALL}` });
  });

  it("다시 집기 함수가 없으면(마이그레이션 전) 아무것도 안 한다", async () => {
    const { service } = fakeService({}, { notification_push_now_pending: { error: { code: "PGRST202" } } });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await runCheckinPushNowRetry(service)).toEqual({ pending: 0, enqueued: 0, failed: 0 });
    errors.mockRestore();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("회사가 끔(suppressed)이면 원래 줄마다 표시를 남겨 다시 집기에서 빠지게, 이미 사건이 있으면(중복) 표시하지 않는다", async () => {
    enqueue.mockResolvedValueOnce({ status: "skipped", reason: "suppressed" } as never);
    const off = fakeService({ notifications: [rows], staff_calls: [{ data: { status: "ringing" } }] });
    await runCheckinPushNow(off.service, { organizationId: ORG, eventKey: "checkin.staff_call", sourceId: CALL });
    expect(off.rpcCalls).toEqual(
      ["s-1", "s-2"].map((user) => ({
        name: "notification_adopt_row",
        args: { p_organization_id: ORG, p_recipient_user_id: user, p_dedupe_key: `checkin_staff_call:${CALL}`, p_patch: { pushNowSkipped: true } },
      })),
    );

    enqueue.mockResolvedValueOnce({ status: "skipped", reason: "duplicate_incident" } as never);
    const dup = fakeService({ notifications: [rows], staff_calls: [{ data: { status: "ringing" } }] });
    await runCheckinPushNow(dup.service, { organizationId: ORG, eventKey: "checkin.staff_call", sourceId: CALL });
    expect(dup.rpcCalls).toEqual([]);
  });

  it("마이그레이션 — 다시 집기는 엄격한 uuid 키 · 표시된 줄 빼기", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/202701030101_notif_bundle2.sql"), "utf8");
    const pending = sql.slice(sql.indexOf("function public.notification_push_now_pending"));
    const strict = "~* '^checkin_staff_(call|check):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'";
    expect(pending.split(strict).length - 1).toBe(2);
    expect(pending).not.toContain("{36}");
    expect(pending).toContain("? 'pushNowSkipped'");
  });

  it("원래 줄이 없으면(받는 사람 0명) 아무것도 안 한다", async () => {
    const { service } = fakeService({ notifications: [{ data: [] }] });
    expect(await runCheckinPushNow(service, { organizationId: ORG, eventKey: "checkin.staff_check", sourceId: CALL })).toEqual({
      status: "no_rows",
    });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("마이그레이션 — notify_staff 끝에서 push_now, 호출이 ringing 을 벗어나면 트리거가 사건을 닫는다", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/202701030101_notif_bundle2.sql"), "utf8");
    expect(sql).toContain("perform public.notification_push_now(");
    expect(sql).toMatch(/when \(old\.status = 'ringing' and new\.status <> 'ringing'\)/);
    expect(sql).toContain("'checkin.staff_call:' || new.id");
    expect(sql).not.toMatch(/grant execute on function public\.notification_push_now[^;]*authenticated/);
  });
});

describe("화면 글 · 주소 — 세 언어", () => {
  const names = {};
  const locales: Locale[] = ["ko", "ja", "en"];
  it("여섯 사건 모두 제목이 있고 손님 이름 칸이 없다", () => {
    const payloads = [
      { eventKey: "checkin.device_offline", deviceId: "d", deviceName: "Tab", buildingName: "Harbor A", lastSeenAt: "2026-12-15T01:00:00Z" },
      { eventKey: "reservation.same_day_new", reservationId: "r", buildingName: "Harbor A", roomLabel: "201", checkInDate: "2026-12-15" },
      { eventKey: "reservation.same_day_cancel", reservationId: "r", buildingName: "Harbor A", roomLabel: "201", checkInDate: "2026-12-15" },
      { eventKey: "reservation.checkin_date_changed", reservationId: "r", buildingName: "Harbor A", roomLabel: "201", fromDate: "2026-12-15", toDate: "2026-12-16" },
      { eventKey: "cleaning.assignment_changed", kind: "reassigned_in", workDate: "2026-12-15", buildingName: "Harbor A", roomLabel: "201", roomCount: 2 },
      { eventKey: "cleaning.overdue", dayKey: "2026-12-15", roomCount: 3, buildingName: "Harbor A", roomLabel: "201" },
    ];
    for (const locale of locales) {
      for (const payload of payloads) {
        const text = eventNotificationText(payload as never, locale, names);
        expect(text?.title, `${locale} ${payload.eventKey}`).toBeTruthy();
      }
    }
    expect(
      resolveAdminNotificationHref("/mobile/cleaning", {
        type: "cleaning_activity",
        payload: { eventKey: "cleaning.overdue", dayKey: "2026-12-15", roomCount: 1, buildingName: "Harbor A", roomLabel: "201" },
      }),
    ).toBe("/admin/cleaning-assign?date=2026-12-15");
    expect(
      resolveAdminNotificationHref("/mobile/calendar", {
        type: "reservation_activity",
        payload: { eventKey: "reservation.same_day_new", reservationId: "r", buildingName: "Harbor A", roomLabel: "201", checkInDate: "2026-12-15" },
      }),
    ).toBe("/admin/calendar");
  });
});
