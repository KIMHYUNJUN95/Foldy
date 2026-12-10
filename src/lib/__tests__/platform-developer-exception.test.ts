import { describe, expect, it } from "vitest";
import * as roles from "@/config/roles";
import { canPinBoardPosts, isOrgTopAdmin } from "@/config/roles";

// 0-G G1(2026-12-08, 17e §5-1) — 「개발자는 전부 가능」 역할 갈래는 없어졌다.
// 운영자는 session.user.platformOperator 로만 가리고, 회사 안 권한은 역할 기본 + 개인 부여 키로만 정한다.
describe("개발자 역할 갈래 삭제(0-G G1)", () => {
  it("예전 개발자 예외 함수는 더 없다", () => {
    expect("isPlatformDeveloper" in roles).toBe(false);
    expect("isOrgTopAdminOrPlatform" in roles).toBe(false);
    expect("isOwnerOrPlatformDeveloper" in roles).toBe(false);
  });

  it("역할 이름 developer_super_admin 은 대표급이 아니다", () => {
    expect(isOrgTopAdmin("developer_super_admin")).toBe(false);
    expect(isOrgTopAdmin("owner")).toBe(true);
    expect(isOrgTopAdmin("senior_managing_director")).toBe(true);
  });

  it("글 고정은 board.manage 키로만(0-J J3) — 역할 이름으로는 안 된다", () => {
    expect(canPinBoardPosts(["board.manage"])).toBe(true);
    expect(canPinBoardPosts(["board.moderate", "board.edit_any"])).toBe(false);
    expect(canPinBoardPosts(["cleaning.work"])).toBe(false);
    expect(canPinBoardPosts([])).toBe(false);
    expect(canPinBoardPosts(null)).toBe(false);
  });
});
