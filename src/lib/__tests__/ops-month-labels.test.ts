import { describe, expect, it } from "vitest";
import { monthHeaderLabels } from "@/lib/ops-month-labels";

const days = (dates: string[]) =>
  dates.map((date, i) => ({ date, startsMonth: i > 0 && date.slice(0, 7) !== dates[i - 1].slice(0, 7) }));

describe("monthHeaderLabels", () => {
  it("11/30 하루짜리 앞 달 이름은 3칸 안에서 12월이 시작하면 숨긴다", () => {
    const out = monthHeaderLabels(days(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"]), "ko-KR");
    expect(out).toEqual([null, "12월", null, null]);
  });

  it("앞 달이 3칸 이상이면 둘 다 보인다", () => {
    const out = monthHeaderLabels(days(["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"]), "ko-KR");
    expect(out).toEqual(["11월", null, null, "12월"]);
  });

  it("ja 는 12月, en 은 Dec", () => {
    const d = days(["2026-12-01", "2026-12-02"]);
    expect(monthHeaderLabels(d, "ja-JP")[0]).toBe("12月");
    expect(monthHeaderLabels(d, "en-US")[0]).toBe("Dec");
  });

  it("마지막 달 이름은 뒤에 달이 없으니 그대로", () => {
    expect(monthHeaderLabels(days(["2026-12-31"]), "ko-KR")).toEqual(["12월"]);
  });
});
