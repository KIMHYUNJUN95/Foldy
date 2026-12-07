import { beforeEach, describe, expect, it, vi } from "vitest";

/** 활동 로그(docs/product/57) — 클레임 해결은 결과가 난 뒤 한 줄, 실패하면 남기지 않는다. 조직 · 사람은 서버 세션에서. */
const state = vi.hoisted(() => ({ resolve: vi.fn(), log: vi.fn(async (entry: Record<string, unknown>) => void entry) }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/activity-log", () => ({ logActivity: state.log, logActivityAfterResponse: state.log }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({ organization: { id: "org-1" }, user: { id: "user-1", name: "Kim" }, capabilities: [] }),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/complaints", () => ({ resolveComplaint: (...args: unknown[]) => state.resolve(...args) }));
vi.mock("@/lib/external-reviews", () => ({ convertReviewToComplaint: vi.fn(), getExternalReview: vi.fn() }));
vi.mock("@/lib/review-translate", () => ({ translateReviewPart: vi.fn() }));

import { resolveComplaintAction } from "@/actions/complaints";

beforeEach(() => {
  state.resolve.mockReset();
  state.log.mockClear();
});

describe("resolveComplaintAction — 활동 로그", () => {
  it("해결되면 complaint.resolve 한 줄(open → resolved)", async () => {
    state.resolve.mockResolvedValue(undefined);
    await expect(resolveComplaintAction("c1")).resolves.toEqual({ ok: true });
    expect(state.log).toHaveBeenCalledTimes(1);
    expect(state.log.mock.calls[0][0]).toEqual({
      organizationId: "org-1",
      actorUserId: "user-1",
      actorName: "Kim",
      feature: "complaints",
      targetType: "customer_complaint",
      action: "complaint.resolve",
      targetId: "c1",
      changes: [{ field: "status", before: "open", after: "resolved" }],
    });
  });

  it("실패하면 로그 없이 error", async () => {
    state.resolve.mockRejectedValue(new Error("not_found"));
    await expect(resolveComplaintAction("c1")).resolves.toEqual({ error: "not_found" });
    expect(state.log).not.toHaveBeenCalled();
  });
});
