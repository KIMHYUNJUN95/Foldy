import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// 공용 단일 날짜 피커(AdminDatePicker) 해 넘기기(2026-12-03 재류카드 점검 ④) — 만료일처럼 몇 년 뒤 날짜를 고르는 칸.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

const { AdminDatePickerHeader } = await import("@/components/admin/shared/admin-date-picker");

const labels = { prevMonth: "PM", nextMonth: "NM", today: "TD", prevYear: "PY", nextYear: "NY" };

describe("AdminDatePickerHeader", () => {
  it("yearStep 이 없으면 달 화살표 두 개뿐(기존 소비처 그대로)", () => {
    const html = renderToStaticMarkup(
      <AdminDatePickerHeader labels={labels} localeTag="en" month="2026-12" onMonthChange={() => {}} />,
    );
    expect(html).toContain('aria-label="PM"');
    expect(html).toContain('aria-label="NM"');
    expect(html).not.toContain('aria-label="PY"');
    expect(html).not.toContain('aria-label="NY"');
  });
  it("yearStep 이면 앞뒤 해 단추가 붙는다", () => {
    const html = renderToStaticMarkup(
      <AdminDatePickerHeader labels={labels} localeTag="en" month="2026-12" onMonthChange={() => {}} yearStep />,
    );
    expect(html).toContain('aria-label="PY"');
    expect(html).toContain('aria-label="NY"');
    expect(html).toContain("December 2026");
  });
});

describe("달 · 해 넘기기는 shiftMonthKey(도쿄 키 정수 산술)", () => {
  it("12월 → 1월, 1월 → 12월, ±12 = 해", async () => {
    const { adminDatePickerStep } = await import("@/components/admin/shared/admin-date-picker");
    expect(adminDatePickerStep("2026-12", 1)).toBe("2027-01");
    expect(adminDatePickerStep("2026-01", -1)).toBe("2025-12");
    expect(adminDatePickerStep("2026-03", 12)).toBe("2027-03");
    expect(adminDatePickerStep("2026-03", -12)).toBe("2025-03");
  });
});
