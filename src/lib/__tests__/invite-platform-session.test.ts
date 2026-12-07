import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getDictionary } from "@/lib/i18n";

// PMS 0-F: 조직 없는 플랫폼(개발자) 세션은 초대 코드를 만들 수만 있고 목록이 비어 끄기 · 지우기를 못 하는
// 반쪽 상태였다 — 두 화면 모두 만들기 폼을 숨기고 「회사를 고른 뒤 관리」 안내만 보인다(서버도 거절).
const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("초대 코드 — 플랫폼 세션", () => {
  it("PC · 모바일 화면 모두 플랫폼 세션이면 조직 목록을 비우고 만들기 대신 안내를 보인다", () => {
    const admin = read("src/app/admin/users/invites/page.tsx");
    const mobile = read("src/app/mobile/users/invites/page.tsx");
    for (const source of [admin, mobile]) {
      expect(source).toMatch(/const organizations = isPlatformSession\s*\?\s*\[\]/);
      expect(source).toContain("wInvPickCompany");
    }
    expect(admin).toMatch(/\{isPlatformSession \? null : \(\s*<InviteCreateForm/);
    expect(mobile).toContain("createDisabledNote={isPlatformSession ? c.wInvPickCompany : null}");
    expect(read("src/components/mobile/users/mobile-invites.tsx")).toMatch(/const form = createDisabledNote \?/);
  });

  it("안내 문구는 ko · ja · en 모두 있다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const text = getDictionary(locale).admin.users.console.wInvPickCompany;
      expect(typeof text).toBe("string");
      expect(text.length).toBeGreaterThan(5);
    }
  });
});
