import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { isOwnerOrCanManageAny } from "@/config/roles";
import { canChangeSuggestionStatus, canManageAnySuggestion, isSuggestionParticipant } from "@/lib/suggestions";
import { canEditTaskAsOwnerOrAuthor, canManageAnyTask, taskViewer } from "@/lib/tasks";

// 0-G G1(2026-12-08) — 예전 「주인 또는 개발자」 갈래는 「주인 또는 회사 권한 키(…manage_any)」로 바뀌었다. 17e §5-1.
describe("isOwnerOrCanManageAny", () => {
  it("lets the owner of the record through without the capability", () => {
    expect(isOwnerOrCanManageAny("u1", "u1", false)).toBe(true);
  });

  it("blocks someone else's record without the capability", () => {
    expect(isOwnerOrCanManageAny("u1", "u2", false)).toBe(false);
    expect(isOwnerOrCanManageAny("u1", null, false)).toBe(false);
    expect(isOwnerOrCanManageAny("u1", "", false)).toBe(false);
  });

  it("lets a holder of the manage-any capability through for anyone's record", () => {
    expect(isOwnerOrCanManageAny("u1", "u2", true)).toBe(true);
    expect(isOwnerOrCanManageAny("u1", null, true)).toBe(true);
  });
});

describe("suggestion.manage_any — 건의 받은 사람 자리 · 댓글 참여", () => {
  const parts = { authorId: "a", recipientId: "r", referenceIds: ["ref"] };

  it("키가 없으면 관계없는 사람은 참여자가 아니고 상태도 못 바꾼다", () => {
    const s = { user: { id: "x" }, capabilities: [] as string[] };
    expect(canManageAnySuggestion(s)).toBe(false);
    expect(isSuggestionParticipant(s, parts)).toBe(false);
    expect(canChangeSuggestionStatus(s, "r")).toBe(false);
  });
  it("받는 사람 · 작성자 · 참조는 키 없이도 참여자, 상태는 받는 사람만", () => {
    for (const id of ["a", "r", "ref"]) {
      expect(isSuggestionParticipant({ user: { id }, capabilities: [] }, parts)).toBe(true);
    }
    expect(canChangeSuggestionStatus({ user: { id: "r" }, capabilities: [] }, "r")).toBe(true);
    expect(canChangeSuggestionStatus({ user: { id: "a" }, capabilities: [] }, "r")).toBe(false);
  });
  it("키가 있으면 관계없는 건의도 참여 · 상태 변경", () => {
    const s = { user: { id: "x" }, capabilities: ["suggestion.manage_any"] };
    expect(canManageAnySuggestion(s)).toBe(true);
    expect(isSuggestionParticipant(s, parts)).toBe(true);
    expect(canChangeSuggestionStatus(s, "r")).toBe(true);
  });
});

describe("task.manage_any — 남의 할 일 · 프로젝트", () => {
  it("키가 없으면 남의 할 일은 못 고치고, 있으면 고친다", () => {
    const task = { createdByUserId: "other", projectOwnerUserId: null };
    expect(canEditTaskAsOwnerOrAuthor({ id: "me", canManageAny: false }, task.createdByUserId, task.projectOwnerUserId)).toBe(false);
    expect(canEditTaskAsOwnerOrAuthor({ id: "me", canManageAny: true }, task.createdByUserId, task.projectOwnerUserId)).toBe(true);
  });
  it("세션 키로 viewer 를 만든다", () => {
    const s = { user: { id: "me" }, capabilities: ["task.manage_any"] } as unknown as Parameters<typeof taskViewer>[0];
    expect(taskViewer(s)).toEqual({ id: "me", canManageAny: true });
    expect(canManageAnyTask({ capabilities: [] } as unknown as Parameters<typeof canManageAnyTask>[0])).toBe(false);
  });
});

describe("기본 역할 (사용자 결정 D1 · D2, 2026-12-09)", () => {
  it("suggestion.manage_any 는 기본 역할 없이 개인 부여만", async () => {
    const { roleCan, CAPABILITIES } = await import("@/config/capabilities");
    expect(CAPABILITIES["suggestion.manage_any"].roles).toEqual([]);
    expect(CAPABILITIES["suggestion.manage_any"].individualGrant).toBe(true);
    expect(roleCan("owner", "suggestion.manage_any")).toBe(false);
    expect(roleCan("senior_managing_director", "suggestion.manage_any")).toBe(false);
  });
  it("attendance.correction_takeover 는 대표 · 전무 기본, 사무 관리자는 아님", async () => {
    const { roleCan, CAPABILITIES } = await import("@/config/capabilities");
    expect(roleCan("owner", "attendance.correction_takeover")).toBe(true);
    expect(roleCan("senior_managing_director", "attendance.correction_takeover")).toBe(true);
    expect(roleCan("office_admin", "attendance.correction_takeover")).toBe(false);
    expect(CAPABILITIES["attendance.correction_takeover"].individualDeny).toBe(false);
  });
});
