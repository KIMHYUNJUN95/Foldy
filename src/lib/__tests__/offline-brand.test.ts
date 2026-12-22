import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("연결 실패 화면은 외부 요청 없이 현재 앱 아이콘을 표시한다", () => {
  const html = readFileSync("capacitor-www/index.html", "utf8");
  const logo = readFileSync("capacitor-www/icon.png").toString("base64");
  expect(html).toContain(`src="data:image/png;base64,${logo}"`);
});
