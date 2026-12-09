import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// 0-G G1: 가짜 회사 "platform" 세션은 없앴다 — 초대 코드 화면은 늘 지금 세션 회사 하나만 만들고 보여 준다.
const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("초대 코드 — 세션 회사만", () => {
  it("PC · 모바일 화면 모두 세션 회사로 거르고, 플랫폼 세션 갈래가 없다", () => {
    for (const file of ["src/app/admin/users/invites/page.tsx", "src/app/mobile/users/invites/page.tsx"]) {
      const source = read(file);
      expect(source).toMatch(/const organizations = manageable\.filter\(\(organization\) => organization\.id === session\.organization\.id\)/);
      expect(source).not.toContain("isPlatformSession");
    }
  });
});
