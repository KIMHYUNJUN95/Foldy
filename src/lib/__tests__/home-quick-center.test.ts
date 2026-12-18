import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("유라 위치와 관계없이 빠른 실행 네 칸의 가운데에 아이콘을 배치한다", () => {
  const css = readFileSync("src/components/mobile/home-screen.css", "utf8");
  expect(css).toMatch(/\.hm__qa\s*\{[^}]*grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/);
  expect(css).toMatch(/\.hm__qa-item\s*\{[^}]*align-items:\s*center/);
  expect(css).not.toMatch(/\[data-yura-float[^\]]*\][^{]*\.hm__qa/);
});
