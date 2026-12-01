import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PersonShiftLegend } from "@/components/admin/cleaning-assign/person-shift-parts";
import { getCleaningAssignCopy } from "@/lib/cleaning-assign-i18n";

// 사람별 시프트 범례(2026-12-01 unslop) — 세 언어 모두 점 4개 라벨이 실제로 그려지는지.
const EXPECT = {
  ko: ["배정", "신청 · 배정 전", "일한 날", "확인할 날"],
  ja: ["配置済み", "申請 · 配置前", "勤務済み", "要確認"],
  en: ["Assigned", "Applied", "Worked", "Check"],
} as const;

describe("PersonShiftLegend", () => {
  for (const locale of ["ko", "ja", "en"] as const) {
    it(`${locale} 라벨 4개`, () => {
      const html = renderToString(<PersonShiftLegend copy={getCleaningAssignCopy(locale)} />);
      expect(html.match(/<li>/g)).toHaveLength(4);
      for (const label of EXPECT[locale]) expect(html).toContain(label);
      expect(html).toContain('class="psc-legend"');
    });
  }
});
