import { beforeEach, describe, expect, it, vi } from "vitest";

/** 활동 로그(docs/product/57) 3단계 B — 로그인 성공은 세션이 고른 회사로 한 줄, 회사가 없으면 추측하지 않고 남기지 않는다. */
const state = vi.hoisted(() => ({
  after: vi.fn(async (entry: Record<string, unknown>) => void entry),
  session: null as null | { organization: { id: string }; user: { id: string } },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/activity-log", () => ({ logActivity: state.after, logActivityAfterResponse: state.after }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => state.session,
  hasOrganizationContext: (s: { organization: { id: string } }) => s.organization.id !== "platform",
}));

import { logLoginSucceeded } from "@/lib/activity-log-login";

beforeEach(() => {
  state.after.mockClear();
  state.session = null;
});

describe("logLoginSucceeded", () => {
  it("회사가 있는 세션이면 account.login 한 줄(응답 뒤)", async () => {
    state.session = { organization: { id: "org-1" }, user: { id: "user-1" } };
    await logLoginSucceeded("password");
    expect(state.after).toHaveBeenCalledTimes(1);
    expect(state.after.mock.calls[0][0]).toEqual({
      organizationId: "org-1",
      actorUserId: "user-1",
      feature: "account",
      action: "account.login",
      targetType: "account",
      targetId: "user-1",
      metadata: { method: "password" },
    });
  });

  it("회사가 없는 세션(플랫폼) · 세션 없음이면 남기지 않는다", async () => {
    state.session = { organization: { id: "platform" }, user: { id: "dev-1" } };
    await logLoginSucceeded("callback");
    state.session = null;
    await logLoginSucceeded("password");
    expect(state.after).not.toHaveBeenCalled();
  });
});
