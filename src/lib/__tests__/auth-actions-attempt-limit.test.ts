import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// 로그인 · 가입 · 다시 보내기 · 재설정 액션이 Supabase Auth 를 부르기 전에 판정을 거치는지(2026-11-26 → 2026-12-02 잠금 · 보안 문자).
const limit = vi.hoisted(() => ({
  takeRateLimit: vi.fn<(...args: unknown[]) => Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }>>(
    async () => ({ allowed: true }),
  ),
  beginLoginAttempt: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ status: "allowed", attemptId: 7 })),
  finishLoginAttempt: vi.fn<(...args: unknown[]) => Promise<{ lockedNow: boolean; failures: number; locked: boolean }>>(
    async () => ({ lockedNow: false, failures: 1, locked: false }),
  ),
  unlockAccount: vi.fn(async () => ({ ok: true, unlocked: true })),
}));
vi.mock("@/lib/auth-attempt-limit", () => ({
  LOGIN_RULES: { captchaAfter: 3 },
  takeRateLimit: (...args: unknown[]) => limit.takeRateLimit(...args),
  beginLoginAttempt: (...args: unknown[]) => limit.beginLoginAttempt(...args),
  finishLoginAttempt: (...args: unknown[]) => limit.finishLoginAttempt(...args),
  unlockAccount: (...args: unknown[]) => limit.unlockAccount(...(args as [])),
}));

const turnstile = vi.hoisted(() => ({ verify: vi.fn(async () => true) }));
vi.mock("@/lib/turnstile", () => ({ verifyTurnstileToken: (...args: unknown[]) => turnstile.verify(...(args as [])) }));

const serviceAuth = vi.hoisted(() => ({
  resetPasswordForEmail: vi.fn<(...args: unknown[]) => Promise<{ error: { message: string } | null }>>(async () => ({ error: null as { message: string } | null })),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ auth: serviceAuth }) }));

const auth = vi.hoisted(() => ({
  signInWithPassword: vi.fn(async () => ({ error: { message: "Invalid login credentials" } as { message: string } | null })),
  signUp: vi.fn(async () => ({ data: { user: null }, error: null })),
  resend: vi.fn(async () => ({ error: null })),
  resetPasswordForEmail: vi.fn(async () => ({ error: null as { message: string } | null })),
  updateUser: vi.fn(async () => ({ error: null as { message: string } | null })),
  signOut: vi.fn(async () => ({ error: null })),
  getClaims: vi.fn(async () => ({
    data: { claims: { sub: "user-1", email: "staff@example.com", amr: [{ method: "recovery", timestamp: 1 }] as unknown } },
  })),
}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({ auth }) }));

const requestHeaders = new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1", host: "app.example" });
vi.mock("next/headers", () => ({
  headers: async () => requestHeaders,
  cookies: async () => ({ get: () => undefined, set: () => {} }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
const device = vi.hoisted(() => ({ surface: "desktop" as "desktop" | "mobile" }));
vi.mock("@/lib/mobile-device", () => ({ getDeviceSurfaceFromHeaders: () => device.surface }));
const onboarding = vi.hoisted(() => ({ state: vi.fn(async () => ({ status: "ready", redirectTo: "/admin" })) }));
vi.mock("@/lib/onboarding", async (orig) => ({ ...(await orig<typeof import("@/lib/onboarding")>()), getOnboardingState: () => onboarding.state() }));
vi.mock("@/lib/attendance-trusted-device", () => ({ forgetTrustedDevice: vi.fn() }));

import {
  requestPasswordReset,
  resendSignupConfirmation,
  signInWithEmailPassword,
  signOut,
  signUpWithEmail,
  updatePassword,
} from "@/app/auth/actions";

const nowSec = () => Math.floor(Date.now() / 1000);

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
}

async function redirectOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return (error as Error).message.replace(/^redirect:/, "");
  }
  throw new Error("expected a redirect");
}

const signIn = (extra: Record<string, string> = {}) =>
  signInWithEmailPassword(form({ email: "Staff@Example.com", password: "x", next: "/admin", ...extra }));

beforeEach(() => {
  vi.clearAllMocks();
  auth.signInWithPassword.mockResolvedValue({ error: { message: "Invalid login credentials" } });
  limit.takeRateLimit.mockResolvedValue({ allowed: true });
  limit.beginLoginAttempt.mockResolvedValue({ status: "allowed", attemptId: 7 });
  limit.finishLoginAttempt.mockResolvedValue({ lockedNow: false, failures: 1, locked: false });
  serviceAuth.resetPasswordForEmail.mockResolvedValue({ error: null });
  auth.updateUser.mockResolvedValue({ error: null });
  device.surface = "desktop";
  auth.getClaims.mockResolvedValue({
    data: { claims: { sub: "user-1", email: "staff@example.com", amr: [{ method: "recovery", timestamp: nowSec() - 60 }] } },
  });
  turnstile.verify.mockResolvedValue(true);
});

describe("로그인 — 잠금 · 보안 문자 · IP 한도는 Supabase 보다 먼저", () => {
  it("잠긴 계정은 맞는 비밀번호라도 Supabase 를 부르지 않고 잠김 화면으로", async () => {
    limit.beginLoginAttempt.mockResolvedValue({ status: "locked", lockedNow: false });
    auth.signInWithPassword.mockResolvedValue({ error: null });
    const to = await redirectOf(() => signIn());
    expect(to).toContain("/auth/login?view=locked");
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect(serviceAuth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("이메일은 소문자로, IP 는 x-forwarded-for 첫 값으로 판정에 넘긴다", async () => {
    await redirectOf(() => signIn());
    expect(limit.beginLoginAttempt).toHaveBeenCalledWith({ email: "staff@example.com", ip: "203.0.113.7", captchaPassed: false });
  });

  it("보안 문자가 필요하면 Supabase 를 부르지 않고 captcha=1 로 돌려보낸다", async () => {
    limit.beginLoginAttempt.mockResolvedValue({ status: "needs_captcha" });
    const to = await redirectOf(() => signIn());
    expect(to).toContain("error=captcha_required");
    expect(to).toContain("captcha=1");
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("보안 문자 토큰은 서버가 확인한 결과만 판정에 쓴다 — 틀린 토큰이면 captcha_failed", async () => {
    turnstile.verify.mockResolvedValue(false);
    limit.beginLoginAttempt.mockResolvedValue({ status: "needs_captcha" });
    const to = await redirectOf(() => signIn({ "cf-turnstile-response": "bad-token" }));
    expect(turnstile.verify).toHaveBeenCalledWith("bad-token", "203.0.113.7");
    expect(limit.beginLoginAttempt).toHaveBeenCalledWith(expect.objectContaining({ captchaPassed: false }));
    expect(to).toContain("error=captcha_failed");
  });

  it("IP 한도면 남은 분을 붙여 돌려보낸다", async () => {
    limit.beginLoginAttempt.mockResolvedValue({ status: "ip_limited", retryAfterSeconds: 301 });
    const to = await redirectOf(() => signIn());
    expect(to).toContain("error=login_ip_limited");
    expect(to).toContain("retry=6");
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("틀린 비밀번호는 failure 로 적고, 3번째부터 보안 문자를 띄운다", async () => {
    limit.finishLoginAttempt.mockResolvedValue({ lockedNow: false, failures: 3, locked: false });
    const to = await redirectOf(() => signIn());
    expect(limit.finishLoginAttempt).toHaveBeenCalledWith(7, "failure", "staff@example.com");
    expect(to).toContain("error=invalid_credentials");
    expect(to).toContain("captcha=1");
  });

  it("10번째 실패로 잠기면 잠김 화면 + 주인에게 재설정 메일(서비스 클라이언트)", async () => {
    limit.finishLoginAttempt.mockResolvedValue({ lockedNow: true, failures: 10, locked: true });
    const to = await redirectOf(() => signIn());
    expect(to).toContain("view=locked");
    expect(limit.takeRateLimit).toHaveBeenCalledWith("lock_notice", { key: "staff@example.com", ip: null });
    expect(serviceAuth.resetPasswordForEmail).toHaveBeenCalledWith("staff@example.com", {
      redirectTo: expect.stringContaining("/auth/callback?flow=recovery&next=%2Fadmin"),
    });
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("잠금 안내 메일은 하루 한 번 — 오늘 이미 보냈으면 잠김 화면만", async () => {
    limit.finishLoginAttempt.mockResolvedValue({ lockedNow: true, failures: 10, locked: true });
    limit.takeRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 3600 });
    const to = await redirectOf(() => signIn());
    expect(to).toContain("view=locked");
    expect(serviceAuth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("맞는 비밀번호였어도 그 사이 다른 요청이 잠갔으면 세션을 닫고 잠김 화면으로", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null });
    limit.finishLoginAttempt.mockResolvedValue({ lockedNow: false, failures: 0, locked: true });
    const to = await redirectOf(() => signIn());
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(to).toContain("view=locked");
    expect(onboarding.state).not.toHaveBeenCalled();
  });

  it("성공하면 success 로 적는다(실패 세기 처음부터)", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null });
    const to = await redirectOf(() => signIn());
    expect(limit.finishLoginAttempt).toHaveBeenCalledWith(7, "success");
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(to).toBe("/admin");
  });

  it("Access Token 훅이 잠금으로 거절하면(account_locked) 세지 않고 잠김 화면으로", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { message: "account_locked" } });
    const to = await redirectOf(() => signIn());
    expect(limit.finishLoginAttempt).toHaveBeenCalledWith(7, "void", "staff@example.com");
    expect(to).toContain("/auth/login?view=locked");
    expect(to).toContain("email=staff%40example.com");
    expect(serviceAuth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("비밀번호와 무관한 Supabase 오류는 void(세지 않음), 영어 원문은 화면에 넘기지 않는다", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { message: "Database error querying schema" } });
    const to = await redirectOf(() => signIn());
    expect(limit.finishLoginAttempt).toHaveBeenCalledWith(7, "void", "staff@example.com");
    expect(to).toContain("error=generic");
    expect(to).not.toContain("Database");
  });

  it("DB 판정이 안 되면(attemptId=null) 그대로 로그인을 시도한다(fail open)", async () => {
    limit.beginLoginAttempt.mockResolvedValue({ status: "allowed", attemptId: null });
    auth.signInWithPassword.mockResolvedValue({ error: null });
    expect(await redirectOf(() => signIn())).toBe("/admin");
    expect(auth.signInWithPassword).toHaveBeenCalled();
  });
});

const rateLimited = [
  {
    name: "sign-up",
    action: "sign_up",
    run: () => signUpWithEmail(form({ email: "Staff@Example.com", password: "Harbor-river-2741" })),
    called: () => auth.signUp,
  },
  {
    name: "resend",
    action: "resend_signup",
    run: () => resendSignupConfirmation(form({ email: "Staff@Example.com" })),
    called: () => auth.resend,
  },
  {
    name: "reset",
    action: "password_reset",
    run: () => requestPasswordReset(form({ email: "Staff@Example.com" })),
    called: () => serviceAuth.resetPasswordForEmail,
  },
] as const;

describe.each(rateLimited)("$name — 시도 제한", ({ action, run, called }) => {
  it("이메일(소문자)과 IP 로 판정한다", async () => {
    await redirectOf(run);
    expect(limit.takeRateLimit).toHaveBeenCalledWith(action, { key: "staff@example.com", ip: "203.0.113.7" });
    expect(called()).toHaveBeenCalledTimes(1);
  });

  it("한도면 Supabase 를 부르지 않고 too_many_attempts + 남은 분", async () => {
    limit.takeRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 1800 });
    const to = await redirectOf(run);
    expect(to).toContain("error=too_many_attempts");
    expect(to).toContain("retry=30");
    expect(called()).not.toHaveBeenCalled();
  });
});

describe("재설정 메일 — 가입 여부 · 영어 원문을 드러내지 않는다", () => {
  it("한도 밖 Supabase 오류도 화면은 「보냈어요」", async () => {
    serviceAuth.resetPasswordForEmail.mockResolvedValue({ error: { message: "User not found" } });
    const to = await redirectOf(() => requestPasswordReset(form({ email: "nobody@example.com" })));
    expect(to).toContain("sent=reset");
    expect(to).not.toContain("User");
  });

  it("모든 재설정 메일은 서비스 클라이언트(암시적 흐름) — 링크가 요청한 브라우저에 묶이지 않는다", async () => {
    await redirectOf(() => requestPasswordReset(form({ email: "Staff@Example.com", next: "/admin", lang: "ja" })));
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
    expect(serviceAuth.resetPasswordForEmail).toHaveBeenCalledWith("staff@example.com", {
      redirectTo: "https://app.example/auth/callback?flow=recovery&next=%2Fadmin&lang=ja",
    });
  });
});

describe("Supabase 오류 코드", () => {
  it.each([
    ["Password should be at least 6 characters.", "weak_password"],
    ["Password is known to be weak and easy to guess, please choose a different one.", "weak_password"],
    ["Unable to validate email address: invalid format", "invalid_email"],
    ["Email address \"x@y\" is invalid", "invalid_email"],
    ["Signups not allowed for this instance", "signup_disabled"],
    ["User already registered", "email_already_exists"],
    ["Email rate limit exceeded", "rate_limit"],
    ["account_locked", "account_locked"],
    ["Something brand new", "generic"],
  ])("가입: %s → %s", async (message, code) => {
    auth.signUp.mockResolvedValue({ data: { user: null }, error: { message } } as never);
    const to = await redirectOf(() => signUpWithEmail(form({ email: "Staff@Example.com", password: "Harbor-river-2741" })));
    expect(to).toContain(`error=${code}`);
    auth.signUp.mockResolvedValue({ data: { user: null }, error: null });
  });

  it("새 비밀번호가 예전과 같으면 same_password", async () => {
    auth.updateUser.mockResolvedValue({ error: { message: "New password should be different from the old password." } });
    const to = await redirectOf(() => updatePassword(form({ password: "Harbor-river-2741", confirm: "Harbor-river-2741" })));
    expect(to).toContain("error=same_password");
  });
});

describe("새 비밀번호를 정하면 로그인 잠금도 풀린다 — 메일 링크 세션만", () => {
  it("재설정 메일로 들어와 비밀번호를 바꾸면 그 이메일 잠금을 password_reset 으로 푼다", async () => {
    const to = await redirectOf(() => updatePassword(form({ password: "Harbor-river-2741", confirm: "Harbor-river-2741" })));
    expect(to).toContain("sent=password_updated");
    expect(limit.unlockAccount).toHaveBeenCalledWith({
      email: "staff@example.com",
      method: "password_reset",
      userId: "user-1",
      actorUserId: "user-1",
    });
  });

  it("메일 확인 코드(otp) 세션도 푼다", async () => {
    auth.getClaims.mockResolvedValue({
      data: { claims: { sub: "user-1", email: "staff@example.com", amr: [{ method: "otp", timestamp: nowSec() - 120 }] } },
    });
    await redirectOf(() => updatePassword(form({ password: "Harbor-river-2741", confirm: "Harbor-river-2741" })));
    expect(limit.unlockAccount).toHaveBeenCalledTimes(1);
  });

  it("메일 링크 확인이 1시간보다 오래됐으면 풀지 않는다", async () => {
    auth.getClaims.mockResolvedValue({
      data: { claims: { sub: "user-1", email: "staff@example.com", amr: [{ method: "recovery", timestamp: nowSec() - 60 * 60 - 5 }] } },
    });
    const to = await redirectOf(() => updatePassword(form({ password: "Harbor-river-2741", confirm: "Harbor-river-2741" })));
    expect(auth.updateUser).toHaveBeenCalledTimes(1);
    expect(to).toContain("sent=password_updated");
    expect(limit.unlockAccount).not.toHaveBeenCalled();
  });

  it.each([
    ["시각 없는 객체", [{ method: "recovery" }]],
    ["문자열만", ["otp"]],
  ])("메일 링크 확인 시각이 없으면(%s) 풀지 않는다", async (_label, amr) => {
    auth.getClaims.mockResolvedValue({ data: { claims: { sub: "user-1", email: "staff@example.com", amr } } });
    await redirectOf(() => updatePassword(form({ password: "Harbor-river-2741", confirm: "Harbor-river-2741" })));
    expect(limit.unlockAccount).not.toHaveBeenCalled();
  });

  it("바꾼 뒤 이 기기 세션만 닫고 로그인 화면으로 — PC 는 next 유지", async () => {
    const to = await redirectOf(() =>
      updatePassword(form({ password: "Harbor-river-2741", confirm: "Harbor-river-2741", next: "/admin/attendance", lang: "ja" })),
    );
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(to).toBe("/auth/login?view=email&next=%2Fadmin%2Fattendance&lang=ja&sent=password_updated");
  });

  it("모바일에서도 로그인 화면으로, 모바일 next 유지", async () => {
    device.surface = "mobile";
    const to = await redirectOf(() =>
      updatePassword(form({ password: "Harbor-river-2741", confirm: "Harbor-river-2741", next: "/mobile/attendance" })),
    );
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(to).toBe("/auth/login?view=email&next=%2Fmobile%2Fattendance&sent=password_updated");
  });

  it("비밀번호 바꾸기에 실패하면 세션을 닫지 않는다", async () => {
    auth.updateUser.mockResolvedValue({ error: { message: "New password should be different from the old password." } });
    const to = await redirectOf(() => updatePassword(form({ password: "Harbor-river-2741", confirm: "Harbor-river-2741" })));
    expect(to).toContain("error=same_password");
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("그냥 로그인한 세션(password)은 비밀번호만 바꾸고 잠금은 그대로", async () => {
    auth.getClaims.mockResolvedValue({
      data: { claims: { sub: "user-1", email: "staff@example.com", amr: [{ method: "password", timestamp: 1 }] } },
    });
    const to = await redirectOf(() => updatePassword(form({ password: "Harbor-river-2741", confirm: "Harbor-river-2741" })));
    expect(auth.updateUser).toHaveBeenCalledTimes(1);
    expect(to).toContain("sent=password_updated");
    expect(limit.unlockAccount).not.toHaveBeenCalled();
  });
});

describe("로그아웃 — 이 기기만 (2026-12-07)", () => {
  it("다른 기기 세션은 건드리지 않는다 — scope local", async () => {
    await redirectOf(() => signOut(form({ next: "/auth/login" })));
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
