import { describe, expect, it } from "vitest";

import type { YuraBundleChoice } from "@/lib/ai-yura/tools/bundle-levels";
import { YURA_BUNDLES, YURA_CORE_BUNDLE_KEY } from "@/lib/ai-yura/tools/registry";
import { YURA_BUNDLES_WITHOUT_ROW, YURA_LEVEL_ROW_KEYS, YURA_LEVEL_ROWS, yuraLevelRowOf } from "@/lib/ai-yura/tools/bundle-rows";
import { yuraLevelCounts, yuraLevelRows } from "@/lib/yura-level-rows";
import { getYuraLevelsCopy, yuraRowSub } from "@/lib/yura-levels-i18n";

/** 설정 「유라가 할 수 있는 일」 — 묶음을 줄로 모으는 규칙(51b §11-5). */
const bundle = (key: string, level: YuraBundleChoice["level"], levels: YuraBundleChoice["levels"] = ["off", "read"]): YuraBundleChoice => ({ changes: [], key, level, levels });

describe("묶음 → 줄", () => {
  it("모든 묶음이 정확히 한 줄에 있거나, 줄이 없는 까닭이 적혀 있다 — 새 묶음을 등록하면 둘 중 하나를 해야 한다", () => {
    const listed = [...Object.values(YURA_LEVEL_ROWS).flat(), ...Object.keys(YURA_BUNDLES_WITHOUT_ROW)];
    expect([...listed].sort()).toEqual(YURA_BUNDLES.map((item) => item.key).sort());
    for (const reason of Object.values(YURA_BUNDLES_WITHOUT_ROW)) expect(reason.trim()).toBeTruthy();
  });
  it("핵심 말고 줄이 없는 묶음은 줄이 있는 묶음의 조각만 모은다 — 그래야 어느 줄에서든 끌 수 있다", () => {
    for (const item of YURA_BUNDLES) {
      if (item.key === YURA_CORE_BUNDLE_KEY || !Object.hasOwn(YURA_BUNDLES_WITHOUT_ROW, item.key)) continue;
      expect(item.combines?.length).toBeGreaterThan(0);
      for (const part of item.combines ?? []) expect(yuraLevelRowOf(part), part).not.toBeNull();
    }
  });
  it("회사에 묶음이 하나도 없는 줄은 나오지 않고, 저장할 묶음은 서버가 준 것만이다", () => {
    expect(yuraLevelRows([bundle("suggestions", "read"), bundle("cleaning", "read")]).map((row) => [row.key, row.keys])).toEqual([
      ["cleaning", ["cleaning"]],
      ["tasks", ["suggestions"]],
    ]);
  });
  it("줄의 값은 가장 높은 묶음의 값이고, 할 수 있는 데까지 맞춰져 있으면 섞인 것이 아니다", () => {
    const [row] = yuraLevelRows([bundle("cleaning", "write", ["off", "read", "write"]), bundle("linen", "read")]);
    expect(row).toMatchObject({ level: "write", levels: ["off", "read", "write"], mixed: false });
  });
  it("꺼진 묶음이 섞이면 높은 값을 보이고 섞였다고 알린다", () => {
    expect(yuraLevelRows([bundle("cleaning", "read"), bundle("linen", "off")])[0]).toMatchObject({ level: "read", mixed: true });
  });
  it("중요 작업은 이미 켜져 있을 때만 보인다 — 확인 창 없이 새로 켤 수 없다", () => {
    const all: YuraBundleChoice["levels"] = ["off", "read", "write", "high"];
    expect(yuraLevelRows([bundle("payroll", "write", all)])[0].levels).toEqual(["off", "read", "write"]);
    expect(yuraLevelRows([bundle("payroll", "high", all)])[0].levels).toEqual(all);
  });
  it("요약은 높은 단계부터 센다", () => {
    expect(yuraLevelCounts(yuraLevelRows([bundle("cleaning", "read"), bundle("news", "off"), bundle("tasks", "read")]))).toEqual([
      { count: 2, level: "read", mixed: false },
      { count: 1, level: "off", mixed: false },
    ]);
    // 섞인 줄은 따로 센다(「일부만 조회 1」).
    expect(yuraLevelCounts(yuraLevelRows([bundle("cleaning", "read"), bundle("linen", "off"), bundle("tasks", "read")]))).toEqual([
      { count: 1, level: "read", mixed: false },
      { count: 1, level: "read", mixed: true },
    ]);
  });
  it("모르는 묶음 키는 줄이 없다", () => {
    expect(yuraLevelRowOf("handoffs")).toBe("messages");
    expect(yuraLevelRowOf("gone")).toBeNull();
  });
});

describe("문구", () => {
  it("세 언어 모두 줄 · 단계 · 안내가 채워져 있고 한국어에 한자가 없다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const copy = getYuraLevelsCopy(locale);
      expect(Object.keys(copy.rows).sort()).toEqual([...YURA_LEVEL_ROW_KEYS].sort());
      const texts = [copy.title, copy.note, copy.summaryAll, copy.partial, copy.loadFailed, copy.retry, copy.savedToast, ...Object.values(copy.levels), ...Object.values(copy.levelNotes), ...Object.values(copy.rows).map((row) => row.name), ...YURA_LEVEL_ROW_KEYS.map((key) => yuraRowSub(copy, key, YURA_LEVEL_ROWS[key]))];
      for (const text of texts) expect(text?.trim()).toBeTruthy();
      if (locale === "ko") expect(texts.join("")).not.toMatch(/\p{Script=Han}/u);
    }
  });

  it("줄 설명은 회사에 있는 묶음의 것만 말한다 — 조각이 없는 언어는 없다", () => {
    const ko = getYuraLevelsCopy("ko");
    expect(yuraRowSub(ko, "users", ["people", "activity_log", "recruit"])).toBe("직원 정보 · 초대 · 활동 이력 · 채용");
    expect(yuraRowSub(ko, "users", ["people", "activity_log"])).toBe("직원 정보 · 초대 · 활동 이력");
    expect(yuraRowSub(getYuraLevelsCopy("en"), "tasks", ["suggestions"])).toBe("Suggestions");
    for (const locale of ["ja", "en"] as const) expect(Object.keys(getYuraLevelsCopy(locale).subs)).toEqual(Object.keys(ko.subs));
  });

  it("할 일 · 업무일지 · 제안함을 끈 회사에는 업무 관리 줄이 없다", () => {
    expect(yuraLevelRows([bundle("my_day", "read"), bundle("news", "read")]).map((row) => row.key)).toEqual(["news"]);
  });
});
