import { describe, expect, it } from "vitest";
import {
  ORG_SWITCH_IDLE,
  decideOrgPick,
  orgInitial,
  orgLogoColor,
  otherOrganizationCount,
  orgSwitchFailureKind,
  settleOrgSwitch,
  shouldShowOrgSwitch,
} from "@/lib/org-switch-view";

const A = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Alpha Stay" };
const B = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "베타 숙소" };
const C = { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", name: "ガンマ" };

describe("shouldShowOrgSwitch — 2곳 이상일 때만", () => {
  it.each([
    [undefined, false],
    [null, false],
    [[], false],
    [[A], false],
    [[A, B], true],
    [[A, B, C], true],
  ])("%j → %s", (list, expected) => {
    expect(shouldShowOrgSwitch(list as never)).toBe(expected);
  });
});

describe("otherOrganizationCount — 「N곳 더」", () => {
  it("지금 회사를 뺀 수", () => {
    expect(otherOrganizationCount([A, B, C], A.id)).toBe(2);
    expect(otherOrganizationCount([A, B], B.id)).toBe(1);
  });
  it("지금 회사가 목록에 없으면(플랫폼 세션) 전부", () => {
    expect(otherOrganizationCount([A, B], "platform")).toBe(2);
  });
});

describe("로고 칸", () => {
  it("첫 글자 · 빈 이름은 가운뎃점", () => {
    expect(orgInitial(" Alpha")).toBe("A");
    expect(orgInitial("베타")).toBe("베");
    expect(orgInitial("")).toBe("·");
  });
  it("색은 id 로 늘 같다", () => {
    expect(orgLogoColor(A.id)).toBe(orgLogoColor(A.id));
    expect(orgLogoColor(A.id)).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("decideOrgPick · settleOrgSwitch — 이동 상태", () => {
  it("지금 회사를 누르면 닫기만", () => {
    expect(decideOrgPick(ORG_SWITCH_IDLE, A.id, A.id)).toEqual({ action: "close" });
  });

  it("다른 회사 → 그 회사로 이동 중", () => {
    expect(decideOrgPick(ORG_SWITCH_IDLE, B.id, A.id)).toEqual({
      action: "switch",
      next: { status: "pending", targetId: B.id },
    });
  });

  it("이동 중에는 어떤 줄도 무시(두 번 보내기 막기) — 지금 회사도", () => {
    const pending = { status: "pending", targetId: B.id } as const;
    expect(decideOrgPick(pending, C.id, A.id)).toEqual({ action: "ignore" });
    expect(decideOrgPick(pending, B.id, A.id)).toEqual({ action: "ignore" });
    expect(decideOrgPick(pending, A.id, A.id)).toEqual({ action: "ignore" });
  });

  it("실패 뒤에는 다시 누를 수 있다", () => {
    expect(decideOrgPick({ status: "failed", targetId: B.id, kind: "error" }, B.id, A.id)).toMatchObject({ action: "switch" });
  });

  it("서버 실패 → failed(줄 되살림 · 안내), 성공 → 이동 중 유지(새로 불러오기까지 막아 둠)", () => {
    const pending = { status: "pending", targetId: B.id } as const;
    expect(settleOrgSwitch(pending, { ok: false, error: "failed" })).toEqual({
      status: "failed",
      targetId: B.id,
      kind: "error",
    });
    expect(settleOrgSwitch(pending, { ok: true })).toEqual(pending);
    expect(settleOrgSwitch(ORG_SWITCH_IDLE, { ok: false, error: "failed" })).toEqual(ORG_SWITCH_IDLE);
  });
});

describe("orgSwitchFailureKind — 낡은 목록과 일시 오류 나누기", () => {
  it("forbidden · invalid → unavailable(목록 새로 불러오기 · 다른 안내)", () => {
    expect(orgSwitchFailureKind("forbidden")).toBe("unavailable");
    expect(orgSwitchFailureKind("invalid")).toBe("unavailable");
  });
  it("failed · 그 밖 → error(다시 시도 안내)", () => {
    expect(orgSwitchFailureKind("failed")).toBe("error");
    expect(orgSwitchFailureKind("network")).toBe("error");
  });
  it("서버가 거절하면 failed 에 unavailable 이 실린다", () => {
    expect(settleOrgSwitch({ status: "pending", targetId: B.id }, { ok: false, error: "forbidden" })).toEqual({
      status: "failed",
      targetId: B.id,
      kind: "unavailable",
    });
  });
});
