import { describe, expect, it } from "vitest";

import { computeNextWake, isScheduledSendDue, isoWeekdayOf, missedSendWindow, nextScheduledSend, staleNextWake } from "@/lib/automation/schedule";
import { AUTOMATION_WEEK, canEnableWithWeekdays, hasSendWeekday, weekdayLineOf } from "@/lib/automation/weekday-line";

/** 자동화 목록의 「보내는 요일」 줄 — docs/product/36-automation-control.md 「화면 — 관제실」 왼쪽 목록. */
describe("weekdayLineOf", () => {
  it("요일 값은 발송 판정과 같다 — 1 = 월요일 … 7 = 일요일", () => {
    expect(isoWeekdayOf("2026-10-05")).toBe(1); // 월
    expect(isoWeekdayOf("2026-10-11")).toBe(7); // 일
    expect(AUTOMATION_WEEK).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("7일 모두 = 매일 · 없으면 none", () => {
    expect(weekdayLineOf([1, 2, 3, 4, 5, 6, 7])).toEqual({ kind: "daily" });
    expect(weekdayLineOf([7, 3, 1, 5, 2, 6, 4])).toEqual({ kind: "daily" });
    expect(weekdayLineOf([])).toEqual({ kind: "none" });
  });

  it("이어진 3일 이상 한 묶음 = 범위", () => {
    expect(weekdayLineOf([1, 2, 3, 4, 5])).toEqual({ from: 1, kind: "range", to: 5 });
    expect(weekdayLineOf([5, 6, 7])).toEqual({ from: 5, kind: "range", to: 7 });
    expect(weekdayLineOf([2, 3, 4, 5, 6, 7])).toEqual({ from: 2, kind: "range", to: 7 });
    expect(weekdayLineOf([4, 2, 3])).toEqual({ from: 2, kind: "range", to: 4 }); // 저장 순서와 무관
  });

  it("1 ~ 2일 · 띄엄띄엄 = 하나씩(한 주 순서)", () => {
    expect(weekdayLineOf([3])).toEqual({ days: [3], kind: "list" });
    expect(weekdayLineOf([6, 7])).toEqual({ days: [6, 7], kind: "list" });
    expect(weekdayLineOf([5, 1, 3])).toEqual({ days: [1, 3, 5], kind: "list" });
    expect(weekdayLineOf([1, 2, 3, 5])).toEqual({ days: [1, 2, 3, 5], kind: "list" }); // 묶음 + 하나 = 범위 아님
    expect(weekdayLineOf([1, 2, 3, 5, 6, 7])).toEqual({ days: [1, 2, 3, 5, 6, 7], kind: "list" }); // 묶음 둘
  });

  it("주 끝을 넘어 이어지는 묶음(토 · 일 · 월)은 범위로 치지 않는다", () => {
    expect(weekdayLineOf([6, 7, 1])).toEqual({ days: [1, 6, 7], kind: "list" });
    expect(weekdayLineOf([7, 1, 2, 3])).toEqual({ days: [1, 2, 3, 7], kind: "list" });
  });

  it("중복 · 주에 없는 값은 버린다", () => {
    expect(weekdayLineOf([1, 1, 2, 2, 3])).toEqual({ from: 1, kind: "range", to: 3 });
    expect(weekdayLineOf([0, 8])).toEqual({ kind: "none" });
    expect(weekdayLineOf([0, 1, 2, 3, 4, 5, 6, 7])).toEqual({ kind: "daily" });
  });

  it("한 주의 순서를 넘기면 그 순서로 — 일요일 시작이면 일 ~ 화가 한 묶음", () => {
    const sundayFirst = [7, 1, 2, 3, 4, 5, 6];
    expect(weekdayLineOf([7, 1, 2], sundayFirst)).toEqual({ from: 7, kind: "range", to: 2 });
    expect(weekdayLineOf([5, 6, 7], sundayFirst)).toEqual({ days: [7, 5, 6], kind: "list" });
  });
});

/** 보내는 요일이 없으면 켤 수 없다(2026-12-24) — 화면 · 서버 액션이 이 판정 하나를 쓴다. */
describe("hasSendWeekday · canEnableWithWeekdays", () => {
  it("요일이 하나라도 있으면 된다", () => {
    expect(hasSendWeekday([1, 2, 3, 4, 5, 6, 7])).toBe(true);
    expect(hasSendWeekday([7])).toBe(true);
    expect(canEnableWithWeekdays([3])).toEqual({ ok: true });
  });

  it("0개 · 범위 밖 값만 있으면 안 된다(weekdayLineOf 의 none 과 같은 뜻)", () => {
    for (const days of [[], [0], [8, 9], [0, 8]]) {
      expect(hasSendWeekday(days)).toBe(false);
      expect(weekdayLineOf(days)).toEqual({ kind: "none" });
      expect(canEnableWithWeekdays(days)).toEqual({ error: "no_weekdays", ok: false });
    }
    expect(hasSendWeekday([0, 8, 2])).toBe(true);
  });
});

describe("이미 「켜짐 + 요일 없음」인 줄 — 틱은 보내지도 깨지도 않는다", () => {
  const row = { enabled: true, lastDoneOn: null, nextWakeAt: null, recheckUntil: "18:00", retryUntil: "09:00", sendTime: "06:30", timeZone: "Asia/Tokyo", weekdays: [] as number[] };

  it("한 주 내내 발송 창 안이어도 보내지 않고, 다음에 깰 시각도 없다", () => {
    for (let day = 5; day <= 11; day += 1) {
      const now = new Date(`2026-10-${String(day).padStart(2, "0")}T22:00:00Z`); // 도쿄 다음 날 07:00 — 창 안
      expect(isScheduledSendDue(row, now)).toBe(false);
      expect(nextScheduledSend(row, now)).toBeNull();
      expect(computeNextWake(row, now)).toBeNull();
      expect(computeNextWake(row, now, { retryAfterFailure: true })).toBeNull();
      expect(missedSendWindow(row, now)).toBe(false);
      expect(staleNextWake(row, now)).toBeNull();
    }
  });

  it("예전에 저장된 「다음에 깰 시각」이 남아 있으면 비운다", () => {
    const now = new Date("2026-10-05T22:00:00Z");
    expect(staleNextWake({ ...row, nextWakeAt: "2026-10-06T21:30:00.000Z" }, now)).toEqual({ nextWakeAt: null });
  });
});

/** 목록 · 상세 머리 · 확인 창이 같은 `whenLineOf` 를 쓴다 — 화면이 「매일 HH:MM」을 직접 만들면 요일 있는 리포트가 「매일」로 보인다(모바일 상세 머리 회귀). */
describe("요일 줄은 whenLineOf 한 곳에서만", () => {
  it("자동화 화면 파일은 copy.whenDaily 를 직접 채우지 않는다", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const files = [
      "src/components/admin/ops/automation-console.tsx",
      "src/components/mobile/ops/mobile-automation.tsx",
      "src/components/mobile/ops/mobile-automation-settings.tsx",
    ];
    for (const file of files) {
      const text = readFileSync(join(process.cwd(), file), "utf8");
      expect(text, file).not.toMatch(/copy\.whenDaily/);
    }
  });
});
