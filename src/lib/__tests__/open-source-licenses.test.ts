import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import data from "@/lib/legal/open-source-licenses.json";

// 의존성을 추가 · 변경했는데 이 테스트가 깨지면 `npm run licenses:generate` 를 다시 돌려 결과를 커밋한다.
const pkg = JSON.parse(readFileSync(path.resolve("package.json"), "utf8")) as {
  dependencies: Record<string, string>;
};

describe("open-source-licenses.json", () => {
  it("package.json 의 모든 운영 의존성을 담고, 그 밖의 것은 없다", () => {
    expect(data.packages.map((p) => p.name).sort()).toEqual(Object.keys(pkg.dependencies).sort());
  });

  it("heic-to 가 LGPL 표시와 함께 들어 있다", () => {
    const heic = data.packages.find((p) => p.name === "heic-to");
    expect(heic).toBeDefined();
    expect(heic?.license).toMatch(/LGPL/);
    expect(heic?.lgpl).toBe(true);
    expect(heic?.repository).toContain("github.com/hoppergee/heic-to");
  });

  it("모든 항목에 버전 · 라이선스가 있고 UNKNOWN 이 없다", () => {
    for (const p of data.packages) {
      expect(p.version).toBeTruthy();
      expect(p.license).not.toBe("UNKNOWN");
    }
  });
});
