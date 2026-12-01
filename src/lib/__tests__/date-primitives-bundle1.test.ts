import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { leaveGrantSchedule } from "@/components/admin/attendance/leave-grant-schedule";
import { leaveCalendarMonth } from "@/components/admin/attendance/leave-team-calendar";

/**
 * 공용 날짜 규칙 정리 1묶음(2026-12-01) — 달 이동은 `shiftMonthKey` 로만, 날짜 칸은 공용 피커 모양으로.
 * CLAUDE.md §4a.
 */

describe("leaveGrantSchedule (잔여 패널 부여 일정)", () => {
  it("입사 달에서 6/18/30/42/48(보너스)/54/66/78개월 뒤 달을 순서대로 낸다", () => {
    expect(leaveGrantSchedule("2024-04-01")).toEqual([
      { dateYm: "2024/10", amt: 10, kind: "base" },
      { dateYm: "2025/10", amt: 11, kind: "base" },
      { dateYm: "2026/10", amt: 12, kind: "base" },
      { dateYm: "2027/10", amt: 14, kind: "base" },
      { dateYm: "2028/04", amt: 4, kind: "bonus" },
      { dateYm: "2028/10", amt: 16, kind: "base" },
      { dateYm: "2029/10", amt: 18, kind: "base" },
      { dateYm: "2030/10", amt: 20, kind: "base" },
    ]);
  });

  it("말일 입사도 달이 굴러가지 않는다 — 8/31 + 6개월 = 2월(예전 Date 산술은 3월)", () => {
    expect(leaveGrantSchedule("2025-08-31")[0].dateYm).toBe("2026/02");
    expect(leaveGrantSchedule("2025-12-31")[0].dateYm).toBe("2026/06");
    expect(leaveGrantSchedule("2023-08-30")[0].dateYm).toBe("2024/02");
  });

  it("연말 입사는 해를 넘긴다", () => {
    expect(leaveGrantSchedule("2025-07-15")[0].dateYm).toBe("2026/01");
    expect(leaveGrantSchedule("2025-12-01")[1].dateYm).toBe("2027/06");
  });
});

describe("leaveCalendarMonth (휴가 캘린더 머리)", () => {
  const today = "2026-12-01";

  it("12월 → 다음 달은 다음 해 1월, 1월 → 이전 달은 전 해 12월", () => {
    expect(leaveCalendarMonth("2026-12", "m+1", today)).toBe("2027-01");
    expect(leaveCalendarMonth("2027-01", "m-1", today)).toBe("2026-12");
  });

  it("« » 는 정확히 한 해", () => {
    expect(leaveCalendarMonth("2026-03", "y-1", today)).toBe("2025-03");
    expect(leaveCalendarMonth("2026-12", "y+1", today)).toBe("2027-12");
  });

  it("오늘은 부모가 넘긴 도쿄 오늘의 달(기기 시계 아님)", () => {
    expect(leaveCalendarMonth("2020-05", "today", "2027-01-01")).toBe("2027-01");
  });

  it("같은 이동을 두 번 계산해도(StrictMode 업데이터 재실행) 결과가 같다 — 순수 함수", () => {
    const once = leaveCalendarMonth("2026-12", "m+1", today);
    expect(leaveCalendarMonth("2026-12", "m+1", today)).toBe(once);
  });
});

describe("소스 계약", () => {
  const read = (rel: string) => readFileSync(path.resolve(rel), "utf8");

  it("재류카드 만료일 · 생년월일은 공용 DatePickerSheet 로 고른다(네이티브 date 입력 없음)", () => {
    const src = read("src/components/identity/id-card-flow.tsx");
    expect(src).toContain("<DatePickerSheet");
    expect(src).toMatch(/DATE_FIELDS\.includes\(name\)\) \{[\s\S]*?aria-haspopup="dialog"/);
    expect(src).not.toContain('type="date"');
  });

  it("할 일 일정 팝오버 달력은 공용 .adp__ 격자 + shiftMonthKey 이고 Date.UTC 달 산술이 없다", () => {
    const src = read("src/components/admin/tasks/admin-tasks-console.tsx");
    const start = src.indexOf("function SchedulePopover(");
    const body = src.slice(start, src.indexOf('<div className="sch__exp">', start));
    expect(body).toContain('className="adp__grid"');
    expect(body).toContain("shiftMonthKey(p.calMonth, delta)");
    expect(body).not.toMatch(/new Date\(Date\.UTC\(cy/);
  });

  it("휴가 잔여 · 캘린더는 Date 로 달을 더하지 않는다", () => {
    expect(read("src/components/admin/attendance/leave-balance-view.tsx")).not.toMatch(/Date\.UTC\(hy/);
    expect(read("src/components/admin/attendance/leave-team-calendar.tsx")).not.toMatch(/setY\(\(yy\)/);
  });
});
