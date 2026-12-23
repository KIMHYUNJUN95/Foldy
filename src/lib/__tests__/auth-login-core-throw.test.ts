// R2-1 — 로그인 본체: Supabase 로그인이 던지면 그 시도를 「없던 일」로 닫고 다시 던진다(맞는 비밀번호를 실패로 세지 않게).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({ begin: vi.fn(), finish: vi.fn() }));
vi.mock("@/lib/auth-attempt-limit", () => ({
  LOGIN_RULES: { captchaAfter: 3 },
  beginLoginAttempt: m.begin,
  finishLoginAttempt: m.finish,
  takeRateLimit: vi.fn(),
}));
vi.mock("@/lib/turnstile", () => ({ verifyTurnstileToken: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));

import { runPasswordLogin } from "@/lib/app-api/login-core";

beforeEach(() => {
  vi.clearAllMocks();
  m.begin.mockResolvedValue({ status: "allowed", attemptId: 7 });
  m.finish.mockResolvedValue({ lockedNow: false, failures: 0, locked: false });
});

describe("runPasswordLogin — signIn 이 던질 때", () => {
  it("시도를 void 로 닫고 같은 오류를 다시 던진다", async () => {
    const boom = new TypeError("fetch failed");
    const sendLockNotice = vi.fn();
    await expect(
      runPasswordLogin({
        email: "staff@example.com",
        ip: null,
        captchaToken: "",
        signIn: async () => {
          throw boom;
        },
        closeSessions: async () => {},
        sendLockNotice,
      }),
    ).rejects.toBe(boom);
    expect(m.finish).toHaveBeenCalledTimes(1);
    expect(m.finish).toHaveBeenCalledWith(7, "void", "staff@example.com");
    expect(sendLockNotice).not.toHaveBeenCalled();
  });

  it("void 로 닫다가 또 실패해도 처음 오류를 던진다", async () => {
    const boom = new Error("auth down");
    m.finish.mockRejectedValue(new Error("db down"));
    await expect(
      runPasswordLogin({ email: "a@b.c", ip: null, captchaToken: "", signIn: async () => { throw boom; }, closeSessions: async () => {}, sendLockNotice: async () => {} }),
    ).rejects.toBe(boom);
  });
});
