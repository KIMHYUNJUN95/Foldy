import { describe, expect, it } from "vitest";

import { canSeeMobileNavItem, mobileSidebarNavigation } from "@/config/navigation";

/**
 * 모바일 설정 › 연결(0-C-3) — 메뉴와 페이지 문이 같은 두 조건을 본다:
 * `integrations.read` + 관리자 웹(`admin_web.access`). 화면의 서버 액션이 `getAdminSessionForApi()` 를 거치므로
 * 관리자 웹이 없는 사람에게 메뉴를 보이면 눌러도 모든 단추가 forbidden 이 된다. 문서 56 「권한」.
 */
const item = mobileSidebarNavigation.find((i) => i.id === "integrations")!;

describe("모바일 연결 메뉴 · 문", () => {
  it("integrations.read + admin_web.access 둘 다 있어야 보인다", () => {
    expect(canSeeMobileNavItem(item, { capabilities: ["integrations.read", "admin_web.access"] })).toBe(true);
    expect(canSeeMobileNavItem(item, { capabilities: ["integrations.read"] })).toBe(false);
    expect(canSeeMobileNavItem(item, { capabilities: ["admin_web.access"] })).toBe(false);
  });

  it("관리자 웹이 필요 없는 항목은 권한 키만 본다(디렉터리 · 사용자 관리)", () => {
    const directory = mobileSidebarNavigation.find((i) => i.id === "directory")!;
    expect(canSeeMobileNavItem(directory, { capabilities: [] })).toBe(true);
    const users = mobileSidebarNavigation.find((i) => i.id === "users")!;
    expect(canSeeMobileNavItem(users, { capabilities: ["user.manage"] })).toBe(true);
  });
});
