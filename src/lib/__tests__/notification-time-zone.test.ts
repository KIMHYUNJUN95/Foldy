import { describe, expect, it } from "vitest";
import { buildNotificationViews, formatNotificationShortTime, notificationDayKey } from "@/lib/notifications/brief";
import { formatDateOnly, formatNotificationTimestamp } from "@/lib/notifications/display";
import { toAdminNotificationViews } from "@/lib/notifications/admin-views";
import { getDictionary } from "@/lib/i18n";
import type { NotificationRow } from "@/lib/notifications/types";

/**
 * 알림 시각은 **회사 시간대**(`organizations.timezone`)로 그린다 — 도쿄 고정 없음(2026-12-14, N5 빈 회사 시험에서 찾음).
 * 계약: `src/lib/notifications/brief.ts` · `display.ts` · `admin-views.ts`.
 */

const TOKYO = "Asia/Tokyo";
const NEW_YORK = "America/New_York";
const w = getDictionary("ko").mobile.notifications.w;

// 2026-12-14 15:47 UTC = 도쿄 12/15 00:47 · 뉴욕 12/14 10:47 (날짜가 갈린다).
const ISO = "2026-12-14T15:47:00Z";

describe("notificationDayKey · formatNotificationShortTime — 회사 시간대", () => {
  it("같은 순간이 도쿄 · 뉴욕에서 다른 날", () => {
    expect(notificationDayKey(ISO, TOKYO)).toBe("2026-12-15");
    expect(notificationDayKey(ISO, NEW_YORK)).toBe("2026-12-14");
  });

  it("오늘이면 오전/오후 — 도쿄 0:47 오전 · 뉴욕 10:47 오전", () => {
    expect(formatNotificationShortTime(ISO, "2026-12-15", w, TOKYO)).toBe(w.timeAm.replace("{time}", "12:47"));
    expect(formatNotificationShortTime(ISO, "2026-12-14", w, NEW_YORK)).toBe(w.timeAm.replace("{time}", "10:47"));
  });

  it("날짜 경계 — 뉴욕 자정 직전 · 직후", () => {
    // 뉴욕 12/14 23:59 (EST, UTC−5) = 12/15 04:59Z
    expect(notificationDayKey("2026-12-15T04:59:00Z", NEW_YORK)).toBe("2026-12-14");
    expect(notificationDayKey("2026-12-15T05:00:00Z", NEW_YORK)).toBe("2026-12-15");
    // 뉴욕 오늘 12/15 이면 12/14 23:59 는 「어제 23:59」
    expect(formatNotificationShortTime("2026-12-15T04:59:00Z", "2026-12-15", w, NEW_YORK)).toBe(
      w.timeYesterday.replace("{time}", "23:59"),
    );
  });

  it("그 전 날짜는 M/D(회사 날짜)", () => {
    expect(formatNotificationShortTime("2026-12-10T15:30:00Z", "2026-12-14", w, NEW_YORK)).toBe("12/10");
    expect(formatNotificationShortTime("2026-12-10T15:30:00Z", "2026-12-14", w, TOKYO)).toBe("12/11");
  });
});

describe("formatNotificationTimestamp — 펼친 전체 시각", () => {
  it.each([
    ["ko", TOKYO, "00:47"],
    ["ko", NEW_YORK, "10:47"],
    ["en", NEW_YORK, "10:47"],
    ["ja", TOKYO, "00:47"],
  ] as const)("%s · %s → %s", (locale, tz, clock) => {
    expect(formatNotificationTimestamp(ISO, locale, tz)).toContain(clock);
  });

  it("날짜도 회사 시간대 — 도쿄 15일 · 뉴욕 14일", () => {
    expect(formatNotificationTimestamp(ISO, "en", TOKYO)).toMatch(/12\/15\/2026/);
    expect(formatNotificationTimestamp(ISO, "en", NEW_YORK)).toMatch(/12\/14\/2026/);
  });
});

describe("formatDateOnly — 날짜만 있는 값은 시간대와 무관", () => {
  it("2026-12-14 는 어느 로캘에서도 14일", () => {
    expect(formatDateOnly("2026-12-14", "en")).toBe("Dec 14, 2026");
    expect(formatDateOnly("2026-12-14", "ko")).toContain("14");
    expect(formatDateOnly("2026-12-31", "ja")).toContain("31");
  });
});

describe("buildNotificationViews · toAdminNotificationViews — 회사 시간대로 오늘 · 줄 시각", () => {
  const row: NotificationRow = {
    id: "n1",
    organization_id: "o",
    recipient_user_id: "u",
    type: "board_activity",
    href: "/mobile/board/1",
    source_type: null,
    source_id: null,
    dedupe_key: null,
    payload: {},
    read_at: null,
    created_at: ISO,
  } as unknown as NotificationRow;
  const now = new Date("2026-12-14T16:00:00Z"); // 도쿄 12/15 01:00 · 뉴욕 12/14 11:00

  it("뉴욕 회사 — 오늘 12/14, 줄 dayKey 12/14, 전체 시각 10:47", () => {
    const { views, todayKey } = buildNotificationViews([row], { locale: "en", timeZone: NEW_YORK, now });
    expect(todayKey).toBe("2026-12-14");
    expect(views[0].dayKey).toBe("2026-12-14");
    const admin = toAdminNotificationViews([row], views, { locale: "en", timeZone: NEW_YORK });
    expect(admin[0].fullTime).toContain("10:47");
  });

  it("도쿄 회사 — 오늘 12/15, 전체 시각 00:47(회귀 없음)", () => {
    const { views, todayKey } = buildNotificationViews([row], { locale: "ko", timeZone: TOKYO, now });
    expect(todayKey).toBe("2026-12-15");
    expect(views[0].dayKey).toBe("2026-12-15");
    expect(toAdminNotificationViews([row], views, { locale: "ko", timeZone: TOKYO })[0].fullTime).toContain("00:47");
  });
});
