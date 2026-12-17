import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it.each([
  ["handoffs/handoff-kb-sheet", "handoffs/handoffs", 1],
  ["activity-log/activity-log-detail", "activity-log/activity-log", 2],
] as const)("%s는 상세 영역 안에서 공통 로딩을 표시한다", (component, styles, count) => {
  const read = (path: string) => readFileSync(`src/components/${path}`, "utf8");
  const source = read(component + ".tsx");
  const css = read(styles + ".css");
  expect(source.match(/<FoldyLoader\s*\/>/g)).toHaveLength(count);
  expect(css).toMatch(/> \.fldr\s*\{\s*min-height: 100px/);
  expect(source + css).not.toContain("__skel");
});

it("관리자 활동 기록도 로더를 상세 영역 안에 둔다", () => {
  const css = readFileSync("src/components/activity-log/activity-log.css", "utf8");
  expect(css).toMatch(/\.adm \.content \.alg-rv > \.fldr:not\(\.fldr--fill\)\s*\{\s*position: static;\s*inset: auto;\s*min-height: 100px;/);
});
