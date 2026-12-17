import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it.each([
  ["mobile-ops-reservation-sheet", "checking", "mobile-ops-sheets-white", "msw-mv-loading"],
  ["mobile-automation-assign", "rooms === null", "mobile-automation-form", "maf-loading"],
])("%s은 목록 조회 중 공통 로더를 한 번만 사용한다", (name, condition, style, container) => {
  const dir = "src/components/mobile/ops/";
  const source = readFileSync(dir + name + ".tsx", "utf8");
  const css = readFileSync(dir + style + ".css", "utf8");
  const branch = source.split("{" + condition + " ? (").at(-1)?.split(") :")[0];
  expect(branch).toContain('className="' + container + '"');
  expect(branch?.match(/<FoldyLoader\s*\/>/g)).toHaveLength(1);
  expect(css).toContain("." + container + " > .fldr");
  expect(source + css).not.toMatch(/maf-skel|msw-skel|is-skel/);
});

it("예약 상세와 모바일 이력·가격 성과에만 공통 로더를 적용한다", () => {
  const read = (file: string) => readFileSync("src/components/" + file + ".tsx", "utf8");
  expect(read("mobile/ops/mobile-ops-reservation-sheet")).toMatch(/!detail && !loadFailed && \(\s*<div className="msw-sect msw-detail-loading">\s*<FoldyLoader \/>/);
  expect(read("mobile/ops/mobile-ops-calendar").match(/loadingFallback=\{<div className="msw-panel-loading"><FoldyLoader \/>/g)).toHaveLength(2);
  expect(read("admin/ops/ops-history-panel").match(/loadingFallback \?\? <ListSkeleton \/>/g)).toHaveLength(2);
  expect(read("admin/ops/ops-price-wins-panel")).toContain("loadingFallback ?? <ListLoading");
});
