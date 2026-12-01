import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  DATE_PICKER_DEFAULT_FIRST_YEAR,
  clampMonthKey,
  datePickerYears,
  isDateOutOfRange,
} from "@/lib/date-picker-years";

// 공용 날짜 시트 연도 바로 고르기(2026-12-01) — 범위 계산 + 머리 단추 · max 막기를 그려 본다.
// isValidBirthDate 가 든 onboarding 은 서버 Supabase 를 끌어온다 — 그리기 · 판정만 하므로 막는다.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn() }));
vi.mock("@/components/shell/bottom-sheet", () => ({
  BottomSheet: ({ header, children }: { header?: React.ReactNode; children: React.ReactNode | ((a: { close: () => void }) => React.ReactNode) }) => (
    <div>
      {header}
      {typeof children === "function" ? children({ close: () => {} }) : children}
    </div>
  ),
}));

const { DatePickerSheet } = await import("@/components/shell/date-picker-sheet");
const { getDictionary } = await import("@/lib/i18n");

describe("datePickerYears", () => {
  it("min · max 가 없으면 1940 ~ 오늘 해 + 10", () => {
    const years = datePickerYears({ today: "2026-12-01", value: "", cursorYear: 2026 });
    expect(years[0]).toBe(DATE_PICKER_DEFAULT_FIRST_YEAR);
    expect(years.at(-1)).toBe(2036);
    expect(years).toHaveLength(2036 - 1940 + 1);
  });
  it("생년월일(max = 오늘)은 오늘 해까지", () => {
    const years = datePickerYears({ today: "2026-12-01", value: "1999-09-11", cursorYear: 1999, max: "2026-12-01" });
    expect(years.at(-1)).toBe(2026);
    expect(years).toContain(1999);
  });
  it("min 을 주면 그 해부터", () => {
    expect(datePickerYears({ today: "2026-12-01", value: "", cursorYear: 2026, min: "2020-03-01" })[0]).toBe(2020);
  });
  it("이미 저장된 범위 밖 값 · 보던 해는 빠지지 않는다", () => {
    const years = datePickerYears({ today: "2026-12-01", value: "1931-01-01", cursorYear: 2041 });
    expect(years[0]).toBe(1931);
    expect(years.at(-1)).toBe(2041);
  });
});

describe("clampMonthKey · isDateOutOfRange", () => {
  it("해를 바꿔 max 달을 넘으면 max 달로 붙인다", () => {
    expect(clampMonthKey("2026-12", undefined, "2026-11-30")).toBe("2026-11");
    expect(clampMonthKey("1999-09", undefined, "2026-11-30")).toBe("1999-09");
    expect(clampMonthKey("2019-01", "2020-03-15")).toBe("2020-03");
  });
  it("날 범위는 양 끝 포함", () => {
    expect(isDateOutOfRange("2026-12-01", undefined, "2026-12-01")).toBe(false);
    expect(isDateOutOfRange("2026-12-02", undefined, "2026-12-01")).toBe(true);
    expect(isDateOutOfRange("2020-03-14", "2020-03-15")).toBe(true);
    expect(isDateOutOfRange("2020-03-14")).toBe(false);
  });
});

describe("DatePickerSheet 머리 = 연도 고르기 단추", () => {
  const labels = { title: "T", prevMonth: "PM", nextMonth: "NM", today: "TD", chooseYear: "CY" };
  const base = { labels, locale: "en", onClose: () => {}, onSelect: () => {}, today: "2026-12-01" };
  it("달 이름이 aria-expanded 단추이고 이름에 「연도 고르기」가 붙는다", () => {
    const html = renderToStaticMarkup(<DatePickerSheet {...base} value="1999-09-11" />);
    expect(html).toMatch(/<button aria-expanded="false" aria-label="September 1999 · CY" class="dps-head__btn"/);
    expect(html).toContain('aria-label="PM"');
  });
  it("max = 오늘이면 다음 달 화살표 · 오늘 뒤 날이 막힌다", () => {
    const html = renderToStaticMarkup(<DatePickerSheet {...base} max="2026-12-01" value="" />);
    expect(html).toMatch(/aria-label="NM" class="dps-nav" disabled=""/);
    expect(html).toMatch(/class="dps-day[^"]*" disabled=""[^>]*>2<\/button>/);
    expect(html).not.toMatch(/class="dps-day[^"]*" disabled=""[^>]*>1<\/button>/);
  });
  it("chooseYear 가 없으면 공용 문구(en 「Choose year」)로 채운다", () => {
    const html = renderToStaticMarkup(<DatePickerSheet {...base} labels={{ ...labels, chooseYear: undefined }} value="2026-12-10" />);
    expect(html).toContain('aria-label="December 2026 · Choose year"');
  });
});

describe("연도 고르기 · 날짜 칸 문구(ko · ja · en)", () => {
  it("공용 · 재류카드 키가 세 언어 모두 있다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const d = getDictionary(locale);
      expect(d.common.datePickerChooseYear).toBeTruthy();
      expect(d.common.datePickerPlaceholder).toBeTruthy();
      expect(d.common.datePickerPrevMonth).toBeTruthy();
      expect(d.common.datePickerNextMonth).toBeTruthy();
      expect(d.common.datePickerToday).toBeTruthy();
      expect(d.idCard.upChooseYear).toBeTruthy();
    }
  });
});

describe("생년월일 — 「오늘」 단추 없음 · 서버도 도쿄 날짜로 오늘을 거절", () => {
  const labels = { title: "T", prevMonth: "PM", nextMonth: "NM", today: "TD" };
  const base = { labels, locale: "ja", onClose: () => {}, onSelect: () => {}, today: "2026-12-01" };
  it("showToday={false} 면 「오늘」 단추가 없고, 기본은 있다", () => {
    expect(renderToStaticMarkup(<DatePickerSheet {...base} showToday={false} value="" />)).not.toContain("dps-today");
    expect(renderToStaticMarkup(<DatePickerSheet {...base} value="" />)).toContain("dps-today");
  });
  it("chooseYear 를 안 넘겨도 공용 문구로 이름이 채워진다(기존 소비처)", () => {
    const html = renderToStaticMarkup(<DatePickerSheet {...base} value="2026-12-10" />);
    expect(html).toContain(`· ${getDictionary("ja").common.datePickerChooseYear}"`);
  });
});

describe("isValidBirthDate — 도쿄 날짜 문자열 비교", () => {
  it("오늘(도쿄)은 거절, 어제는 통과, 형식 · 없는 날은 거절", async () => {
    const { isValidBirthDate } = await import("@/lib/onboarding");
    expect(isValidBirthDate("2026-12-01", "2026-12-01")).toBe(false);
    expect(isValidBirthDate("2026-11-30", "2026-12-01")).toBe(true);
    expect(isValidBirthDate("1999-09-11", "2026-12-01")).toBe(true);
    expect(isValidBirthDate("2027-01-01", "2026-12-01")).toBe(false);
    expect(isValidBirthDate("1999/09/11", "2026-12-01")).toBe(false);
    expect(isValidBirthDate("1999-13-40", "2026-12-01")).toBe(false);
    expect(isValidBirthDate("", "2026-12-01")).toBe(false);
  });
  it("도쿄 0~9시(UTC 로는 전날)에도 오늘은 거절 · 어제는 통과 — 예전엔 이 시간에 결과가 바뀌었다", async () => {
    const { isValidBirthDate } = await import("@/lib/onboarding");
    vi.useFakeTimers();
    try {
      // 2026-12-01 03:00 도쿄 = 2026-11-30 18:00 UTC
      vi.setSystemTime(new Date("2026-11-30T18:00:00Z"));
      expect(isValidBirthDate("2026-12-01")).toBe(false);
      expect(isValidBirthDate("2026-11-30")).toBe(true);
      // 2026-12-01 10:00 도쿄 = 2026-12-01 01:00 UTC — 같은 판정
      vi.setSystemTime(new Date("2026-12-01T01:00:00Z"));
      expect(isValidBirthDate("2026-12-01")).toBe(false);
      expect(isValidBirthDate("2026-11-30")).toBe(true);
      // 2026-11-30 23:59 도쿄 = 14:59 UTC — 아직 11-30 이 오늘
      vi.setSystemTime(new Date("2026-11-30T14:59:00Z"));
      expect(isValidBirthDate("2026-11-30")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
