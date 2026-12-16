// 알림 묶음 4-b(2026-12-16) — 체크아웃 완료 · 출근 늦음 · 새 예약 개인 조건 · 회사별 알림 보관 기간.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn() }));

import { checkedOutTransition, type ProcessWebhookBookingResult } from "@/lib/beds24/process-webhook-booking";
import { dictionaries, type Locale } from "@/lib/i18n";
import { resolveAdminNotificationHref } from "@/lib/notifications/admin-href";
import { catalogEntry, eventKeyFromLegacy } from "@/lib/notifications/catalog";
import { eventNotificationText } from "@/lib/notifications/event-display";
import { planRecipients, type RecipientContext } from "@/lib/notifications/recipients";
import {
  DEFAULT_RETENTION_DAYS,
  RETENTION_DAY_OPTIONS,
  TRIGGER_MINUTE_EVENTS,
  companyEventEntries,
  companyTriggerOnly,
  eventSource,
  isRetentionDays,
  parseReservationFilter,
  reservationChannelOf,
  reservationMatchesFilter,
  reservationNights,
  validateReservationFilter,
} from "@/lib/notifications/settings-model";
import { checkoutDedupeKey } from "@/lib/notifications/sources/checkout";
import { ATTENDANCE_LATE_DEFAULT_MINUTES, lateTargets, minutesLabel, startMinutesOf } from "@/lib/notifications/sources/attendance-late";
import { isN3NotificationPayload } from "@/lib/notifications/types";

const ROOT = join(__dirname, "..", "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const LOCALES: Locale[] = ["ko", "ja", "en"];
const FLAGS_ALL = { features: ["tasks", "work_report", "suggestions", "recruit"] as const, selfCheckin: true, guestAi: true };

describe("체크아웃 완료 — 카탈로그 · 글 · 링크", () => {
  it("체크인 기기 종류에 eventKey 로 저장 · 이어짐", () => {
    const entry = catalogEntry("checkout.completed")!;
    expect(entry.legacyType).toBe("checkin_device_activity");
    expect(eventKeyFromLegacy("checkin_device_activity", { eventKey: "checkout.completed" })).toBe("checkout.completed");
    expect(eventSource("checkout.completed")).toBe("self_checkin"); // 셀프 체크인을 켠 회사만
  });

  it("직원 확인 · Beds24 가 같은 키 — 먼저 온 쪽 한 번, 회사마다 다른 키", () => {
    expect(checkoutDedupeKey("org-1", "g-1")).toBe(checkoutDedupeKey("org-1", "g-1"));
    expect(checkoutDedupeKey("org-1", "g-1")).not.toBe(checkoutDedupeKey("org-2", "g-1"));
  });

  it("세 언어 글에 손님 이름 없음 · 자리 표시 남지 않음", () => {
    const payload = { eventKey: "checkout.completed", reservationId: "r", buildingName: "Harbor A", roomLabel: "201", roomCount: 1, checkOutDate: "2026-12-20" } as const;
    expect(isN3NotificationPayload(payload)).toBe(true);
    for (const locale of LOCALES) {
      const text = eventNotificationText(payload, locale, {})!;
      expect(text.title).not.toMatch(/\{[a-z]+\}/);
      expect(text.title.length).toBeGreaterThan(0);
    }
    expect(resolveAdminNotificationHref("/mobile/calendar", { type: "checkin_device_activity", payload })).toBe("/admin/calendar");
  });
});

describe("체크아웃 완료 — Beds24 웹훅 판정(폴링 없음)", () => {
  type Stored = Extract<ProcessWebhookBookingResult, { activity?: unknown }>;
  const base = {
    ok: true,
    mode: "upserted",
    sourceReservationId: "1",
    originalReservationId: "1",
    mappedStatus: "checked_out",
    reservationId: "r-1",
    activity: { organizationId: "org-1", kind: "updated", guestName: null, roomLabel: "201", checkInDate: null, checkOutDate: null, changes: [{ field: "status", before: "confirmed", after: "checked_out" }] },
  } as unknown as Stored;

  it("상태가 checked_out 으로 바뀐 배달만", () => {
    expect(checkedOutTransition(base)).toEqual({ organizationId: "org-1", reservationId: "r-1" });
  });

  it("상태가 안 바뀌었거나 · 새 예약 · 다른 상태면 아님", () => {
    const b = base;
    expect(checkedOutTransition({ ...b, activity: { ...b.activity!, changes: [{ field: "guest_name", before: "a", after: "b" }] } })).toBeNull();
    expect(checkedOutTransition({ ...b, activity: { ...b.activity!, kind: "created" } })).toBeNull();
    expect(checkedOutTransition({ ...b, mappedStatus: "confirmed" })).toBeNull();
    expect(checkedOutTransition({ ...b, reservationId: undefined })).toBeNull();
  });

  it("웹훅 처리기가 판정 뒤에 알림을 예약한다", () => {
    const src = read("src/lib/beds24/process-webhook-booking.ts");
    expect(src).toContain("scheduleReservationCheckedOut");
    expect(src).toContain("checkedOutTransition(result)");
  });
});

describe("출근 늦음 — 판정(순수)", () => {
  it("기본 10분 · 고를 수 있는 값 5/10/15/30/60", () => {
    expect(ATTENDANCE_LATE_DEFAULT_MINUTES).toBe(10);
    expect(TRIGGER_MINUTE_EVENTS["attendance.late"]!.options).toEqual([5, 10, 15, 30, 60]);
  });

  it("시작 + N분이 지나고 출근 기록이 없는 사람만", () => {
    const people = [
      { userId: "a", startMinutes: 540 },
      { userId: "b", startMinutes: 540 },
      { userId: "c", startMinutes: 600 },
    ];
    const out = lateTargets(people, { nowMinutes: 550, triggerMinutes: 10, clockedIn: new Set(["b"]) });
    expect(out.map((p) => p.userId)).toEqual(["a"]);
    expect(lateTargets(people, { nowMinutes: 549, triggerMinutes: 10, clockedIn: new Set() })).toEqual([]);
  });

  it("시작 시각 순서 — 신청 → 사람별 → 근무 조건 → 09:00", () => {
    const resolve = (_: string, person: number | null) => person ?? 9 * 60;
    const input = {
      applicationStart: new Map([["a", 480]]),
      ownerOf: new Map<string, string | null>([
        ["a", "o"],
        ["b", "o"],
        ["c", null],
      ]),
      ownerProfileStart: new Map([
        ["o|a", 600],
        ["o|b", 630],
      ]),
      resolve,
    };
    expect(startMinutesOf("a", input)).toBe(480);
    expect(startMinutesOf("b", input)).toBe(630);
    expect(startMinutesOf("c", input)).toBe(540);
    expect(minutesLabel(545)).toBe("09:05");
  });

  it("p3 · 근태 종류 · 회사 화면엔 「알리기 시작」만", () => {
    const entry = catalogEntry("attendance.late")!;
    expect(entry.priority).toBe(3);
    expect(entry.legacyType).toBe("attendance_activity");
    expect(companyTriggerOnly(entry)).toBe(true);
    expect(companyEventEntries(FLAGS_ALL).map((e) => e.key)).toContain("attendance.late");
    expect(companyTriggerOnly(catalogEntry("board.new_post")!)).toBe(false);
  });

  it("세 언어 글 · 링크는 사람 근태 화면", () => {
    const payload = { eventKey: "attendance.late", dayKey: "2026-12-16", userId: "u1", personName: "Kim", startTime: "09:00" } as const;
    expect(isN3NotificationPayload(payload)).toBe(true);
    expect(isN3NotificationPayload({ ...payload, startTime: "9" })).toBe(false);
    for (const locale of LOCALES) {
      const text = eventNotificationText(payload, locale, {})!;
      expect(text.title).not.toContain("Kim");
      expect(text.body).toContain("09:00");
      expect(dictionaries[locale].notificationBundle4b.lateHint).toContain("{n}");
    }
    expect(resolveAdminNotificationHref("/mobile/attendance", { type: "attendance_activity", payload })).toContain("/admin/attendance/staff/u1");
  });

  it("도시 이름을 박지 않는다 · 아침 요약 크론이 같이 부른다", () => {
    const src = read("src/lib/notifications/sources/attendance-late.ts");
    expect(src).not.toContain("Asia/Tokyo");
    expect(src).toContain('.eq("organization_id", organizationId)');
    expect(read("src/app/api/notifications/morning-summary/route.ts")).toContain("runAttendanceLateChecks");
  });
});

describe("새 예약 개인 조건", () => {
  it("채널 네 갈래", () => {
    expect(reservationChannelOf("Airbnb")).toBe("airbnb");
    expect(reservationChannelOf("Booking.com")).toBe("booking");
    expect(reservationChannelOf("Direct")).toBe("direct");
    expect(reservationChannelOf(null)).toBe("direct");
    expect(reservationChannelOf("beds24")).toBe("direct");
    expect(reservationChannelOf("Agoda")).toBe("other");
  });

  it("숙박 수는 날짜 키 차이", () => {
    expect(reservationNights("2026-12-01", "2026-12-04")).toBe(3);
    expect(reservationNights(null, "2026-12-04")).toBeNull();
  });

  it("빈 조건 = 모두 · 채널 · 숙박 수가 안 맞으면 뺀다 · 숙박 수를 모르면 통과", () => {
    const r = { source: "Airbnb", checkIn: "2026-12-01", checkOut: "2026-12-03" };
    expect(reservationMatchesFilter({ channels: [], minNights: null }, r)).toBe(true);
    expect(reservationMatchesFilter({ channels: ["booking"], minNights: null }, r)).toBe(false);
    expect(reservationMatchesFilter({ channels: ["airbnb"], minNights: 3 }, r)).toBe(false);
    expect(reservationMatchesFilter({ channels: ["airbnb"], minNights: 2 }, r)).toBe(true);
    expect(reservationMatchesFilter({ channels: [], minNights: 7 }, { ...r, checkOut: null })).toBe(true);
  });

  it("저장 검사 — 모르는 채널 · 없는 숙박 수는 거절, 네 개 모두 = 빈 조건", () => {
    expect(validateReservationFilter({ channels: ["airbnb", "x"], minNights: null })).toBeNull();
    expect(validateReservationFilter({ channels: [], minNights: 4 })).toBeNull();
    expect(validateReservationFilter({ channels: ["booking", "airbnb"], minNights: 3 })).toEqual({ channels: ["airbnb", "booking"], minNights: 3 });
    expect(validateReservationFilter({ channels: ["airbnb", "booking", "direct", "other"], minNights: null })).toEqual({ channels: [], minNights: null });
    expect(parseReservationFilter("junk")).toEqual({ channels: [], minNights: null });
  });

  it("엔진은 뺄 사람을 줄이기만 한다(따라가도 · 켜도 빠짐)", () => {
    const ctx: RecipientContext = {
      members: [
        { userId: "a", tier: "admin" },
        { userId: "m", tier: "manager" },
      ],
      duty: { clockedIn: new Set(), scheduled: new Set() },
      nowMinutes: 12 * 60,
      eventPrefs: new Map([["m", { mode: "on" }]]),
    };
    const plan = planRecipients({ entry: catalogEntry("reservation.new")!, followerUserIds: ["a"], excludeUserIds: ["a", "m"] }, ctx);
    expect(plan.recipients).toEqual([]);
    const kept = planRecipients({ entry: catalogEntry("reservation.new")!, followerUserIds: ["a"], excludeUserIds: ["m"] }, ctx);
    expect(kept.recipients.map((r) => r.userId)).toEqual(["a"]);
  });

  it("새 예약만 조건을 읽는다 · 회사 범위", () => {
    const src = read("src/lib/notifications/sources/reservations.ts");
    expect(src).toContain("reservationFilterExclusions");
    expect(src).toContain(".eq(\"event_key\", RESERVATION_FILTER_EVENT)");
  });
});

describe("회사별 알림 보관 기간", () => {
  it("30/90/180/365 · 기본 90", () => {
    expect([...RETENTION_DAY_OPTIONS]).toEqual([30, 90, 180, 365]);
    expect(DEFAULT_RETENTION_DAYS).toBe(90);
    expect(isRetentionDays(180)).toBe(true);
    expect(isRetentionDays(60)).toBe(false);
    expect(isRetentionDays("90")).toBe(false);
  });
});

describe("마이그레이션 202701100101", () => {
  const sql = read("supabase/migrations/202701100101_notif_bundle4b.sql");
  it("체크아웃 칸 · 보관 기간 · 개인 조건 · 늦음 알리기 시작", () => {
    expect(sql).toMatch(/checked_out_at\s+timestamptz/);
    expect(sql).toMatch(/checked_out_by\s+uuid/);
    expect(sql).toContain("retention_days");
    expect(sql).toMatch(/30,\s*90,\s*180,\s*365/);
    expect(sql).toContain("filters");
    expect(sql).toContain("'reservation.new'");
    expect(sql).toContain("'attendance.late'");
  });

  it("정리 함수는 회사마다 값(없으면 90) · 서비스 역할만 실행", () => {
    expect(sql).toMatch(/coalesce\([^)]*retention_days[^)]*90\)/);
    expect(sql).toMatch(/grant execute on function public\.notification_retention_cleanup\(\) to service_role/i);
    expect(sql).not.toMatch(/grant execute on function public\.notification_retention_cleanup\(\) to (anon|authenticated)/i);
  });
});
