import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// 운영자 띠가 떠 있을 때 화면 맨 위(top: 0)에 붙는 오른쪽 패널이 띠에 가리지 않게 내린다.
const css = readFileSync(join(process.cwd(), "src/components/service-pause/service-pause.css"), "utf8");

describe("점검 띠 아래로 내리는 오른쪽 패널", () => {
  it.each([".adm .panel", ".adm .ppr-panel", "[data-side-panel]", ".adm .admcal__panel"])("%s", (selector) => {
    expect(css).toContain(`html[data-sp-band] ${selector}`);
  });

  it("직원 호출 패널은 data-side-panel 을 단다", () => {
    const src = readFileSync(join(process.cwd(), "src/components/checkin-call/staff-call-views.tsx"), "utf8");
    expect(src).toMatch(/data-side-panel\s+className=\{`staff-call-enter fixed inset-y-0 right-0/);
  });
});
