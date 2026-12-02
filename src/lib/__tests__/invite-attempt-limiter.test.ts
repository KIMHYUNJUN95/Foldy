import { beforeEach, describe, expect, it, vi } from "vitest";
import { INVITE_CODE_MIN_LENGTH, generateInviteCode } from "@/lib/invite-code-gen";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.4, 10.0.0.1" }),
}));

const limiter = vi.hoisted(() => ({
  calls: [] as Array<{ action: string; subject: unknown }>,
  allowed: true,
}));
vi.mock("@/lib/auth-attempt-limit", () => ({
  takeRateLimit: async (action: string, subject: unknown) => {
    limiter.calls.push({ action, subject });
    return limiter.allowed ? { allowed: true } : { allowed: false, retryAfterSeconds: 120 };
  },
}));

import { takeInviteAttempt } from "@/lib/invite-attempt-limiter";

beforeEach(() => {
  limiter.calls = [];
  limiter.allowed = true;
});

describe("초대 코드 시도 제한 — DB(take_rate_limit)로 센다", () => {
  it("사용자 id 와 요청 IP 를 함께 'invite' 한도로 넘긴다(인스턴스 메모리 아님)", async () => {
    expect(await takeInviteAttempt("user-1")).toBe(true);
    expect(limiter.calls).toEqual([{ action: "invite", subject: { key: "user-1", ip: "198.51.100.4" } }]);
  });

  it("DB 판정이 막으면 false", async () => {
    limiter.allowed = false;
    expect(await takeInviteAttempt("user-1")).toBe(false);
  });
});

describe("초대 코드 최소 길이", () => {
  it("만들 수 있는 코드는 모두 최소 길이 이상", () => {
    for (const source of ["", "a", "haru", "arakicho-long-name"]) {
      expect(generateInviteCode(source).length).toBeGreaterThanOrEqual(INVITE_CODE_MIN_LENGTH);
    }
  });
});
