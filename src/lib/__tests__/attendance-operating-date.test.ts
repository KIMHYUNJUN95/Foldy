// 근태 운영일 — 근태 기록(operating_date)을 쓰고 읽는 모든 곳(출근 · 답하기 · 오래된 근무 · 알림 엔진 「근무 중」 · 크론)이 이 하나를 쓴다.
// 지금은 도쿄 날짜 — 근태 전체를 회사 시간대로 옮길 때 여기 한 곳만 바꾼다(24 「기록」 남은 일).
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const tz = vi.hoisted(() => ({ value: "America/New_York" }));
vi.mock("@/lib/org-locale", () => ({
  readOrgLocale: async () => ({ timezone: tz.value, currencyCode: "USD", countryCode: "US", defaultLocale: "en" }),
}));

import { attendanceOperatingDate } from "@/lib/attendance-operating-date";
import { loadRecipientContext } from "@/lib/notifications/engine-server";
import { catalogEntry } from "@/lib/notifications/catalog";

describe("attendanceOperatingDate", () => {
  it("지금은 회사와 상관없이 도쿄 달력 날짜", async () => {
    const now = new Date("2026-12-10T23:45:00Z"); // 도쿄 12-11 08:45 · 뉴욕 12-10 18:45
    expect(await attendanceOperatingDate("org-ny", now)).toBe("2026-12-11");
    expect(await attendanceOperatingDate("org-tokyo", new Date("2026-12-10T14:59:00Z"))).toBe("2026-12-10");
    expect(await attendanceOperatingDate("org-tokyo", new Date("2026-12-10T15:00:00Z"))).toBe("2026-12-11");
  });
});

describe("알림 엔진 「근무 중」 — 근태 기록과 같은 운영일로 찾는다", () => {
  it("뉴욕 회사여도 열린 근무는 근태 운영일(도쿄)로 거른다", async () => {
    const filters: Array<[string, string, unknown]> = [];
    const chain = (table: string) => {
      const q: Record<string, unknown> = {};
      const self = new Proxy(q, {
        get(_t, prop: string) {
          if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
          return (...args: unknown[]) => {
            if (prop === "eq" && table === "attendance_sessions") filters.push(["eq", String(args[0]), args[1]]);
            return self;
          };
        },
      });
      return self;
    };
    const service = { from: chain, rpc: async () => ({ data: [], error: null }) } as never;
    await loadRecipientContext(service, "org-ny", catalogEntry("checkin.staff_check")!, { now: new Date("2026-12-10T23:45:00Z") });
    expect(filters).toContainEqual(["eq", "operating_date", "2026-12-11"]);
  });
});
