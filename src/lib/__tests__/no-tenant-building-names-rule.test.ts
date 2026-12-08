import { Linter, type Rule } from "eslint";
import { describe, expect, it } from "vitest";

import { tenantBuildingNamesRule } from "../../../eslint-rules/no-tenant-building-names.mjs";

// 0-D ② 가드 — 고객 회사 건물 이름 · 키를 코드 글자로 박으면 오류, 주석 · 다른 글자는 통과.
function errors(code: string): number {
  const linter = new Linter({ configType: "flat" });
  return linter.verify(code, [
    {
      plugins: { t: { rules: { r: tenantBuildingNamesRule as unknown as Rule.RuleModule } } },
      rules: { "t/r": "error" },
      languageOptions: { ecmaVersion: 2022, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } },
    },
  ]).length;
}

describe("no-tenant-building-names", () => {
  it.each([
    'const a = "아라키초A";',
    'const a = "歌舞伎町";',
    'const a = "Okubo B";',
    'const k = "arakicho_a";',
    "const t = `${x} STAY ARI Apartment Hotel`;",
    'const s = "사노";',
  ])("막는다: %s", (code) => {
    expect(errors(code)).toBeGreaterThan(0);
  });

  it.each([
    "// 아라키초A 는 주석이라 괜찮다\nconst a = 1;",
    'const a = "Building A 201";',
    'const a = "검사노트";',
    'const a = "Osaka";',
  ])("통과: %s", (code) => {
    expect(errors(code)).toBe(0);
  });
});
