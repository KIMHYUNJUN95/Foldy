import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";

type RpcResult = { data: unknown; error: { message: string } | null };
const db = vi.hoisted(() => ({
  rpcImpl: (async () => ({ data: 0, error: null })) as (name: string, args: Record<string, unknown>) => Promise<RpcResult>,
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  lockRows: [] as Array<{ email_hash: string }>,
  updates: [] as Array<{ values: Record<string, unknown>; filters: Array<[string, unknown]> }>,
  fail: false,
  inCalls: [] as string[][],
}));

vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    rpc: (name: string, args: Record<string, unknown>) => {
      db.rpcCalls.push({ name, args });
      return db.rpcImpl(name, args);
    },
    from: () => {
      const filters: Array<[string, unknown]> = [];
      let values: Record<string, unknown> | null = null;
      const q = {
        select: () => q,
        update: (v: Record<string, unknown>) => {
          values = v;
          return q;
        },
        in: (col: string, v: unknown) => (filters.push([`in:${col}`, v]), q),
        eq: (col: string, v: unknown) => (filters.push([`eq:${col}`, v]), q),
        is: (col: string, v: unknown) => (filters.push([`is:${col}`, v]), q),
        or: (v: string) => (filters.push(["or", v]), q),
        then: (resolve: (r: unknown) => void) => {
          if (db.fail) return resolve({ data: null, error: { message: "db down" } });
          if (values) {
            db.updates.push({ values, filters });
            return resolve({ data: [{ id: 1 }], error: null });
          }
          const wanted = (filters.find(([k]) => k === "in:email_hash")?.[1] ?? []) as string[];
          db.inCalls.push(wanted);
          return resolve({ data: db.lockRows.filter((r) => wanted.includes(r.email_hash)), error: null });
        },
      };
      return q;
    },
  }),
}));

import {
  LOGIN_RULES,
  RATE_LIMITS,
  attemptHash,
  beginLoginAttempt,
  LOCK_LOOKUP_CHUNK,
  findLockedEmails,
  finishLoginAttempt,
  takeRateLimit,
  unlockAccount,
} from "@/lib/auth-attempt-limit";

beforeEach(() => {
  db.rpcCalls.length = 0;
  db.lockRows = [];
  db.updates = [];
  db.fail = false;
  db.inCalls = [];
  db.rpcImpl = async () => ({ data: 0, error: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("attemptHash — 원문을 저장하지 않는다", () => {
  it("64자 HMAC, 이메일 대소문자 · 공백은 맞춘다", () => {
    const h = attemptHash("email", " Staff@Example.com ");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(attemptHash("email", "staff@example.com"));
  });

  it("서버 비밀값 없이 만든 그냥 sha256 과 다르다(사전 대입으로 되돌릴 수 없게)", () => {
    const plain = createHash("sha256").update("email|staff@example.com").digest("hex");
    expect(attemptHash("email", "staff@example.com")).not.toBe(plain);
  });

  it("종류가 다르면 같은 값도 다른 키", () => {
    expect(attemptHash("ip", "1.2.3.4")).not.toBe(attemptHash("user", "1.2.3.4"));
  });
});

describe("takeRateLimit", () => {
  it("한도 · 창 · 해시 키를 넘기고 원문은 넘기지 않는다", async () => {
    expect(await takeRateLimit("password_reset", { key: "Staff@Example.com", ip: "203.0.113.7" })).toEqual({ allowed: true });
    const { name, args } = db.rpcCalls[0];
    expect(name).toBe("take_rate_limit");
    expect(args).toMatchObject({
      p_action: "password_reset",
      p_key_kind: "email",
      p_window_seconds: 3600,
      p_key_limit: 3,
      p_ip_limit: 10,
    });
    expect(JSON.stringify(args)).not.toContain("example.com");
    expect(JSON.stringify(args)).not.toContain("203.0.113.7");
  });

  it("한도들: 가입 IP 1시간 5번, 초대 코드 사용자 10 · IP 30(10분)", () => {
    expect(RATE_LIMITS.sign_up).toMatchObject({ windowSeconds: 3600, perIp: 5 });
    expect(RATE_LIMITS.invite).toMatchObject({ windowSeconds: 600, keyKind: "user", perKey: 10, perIp: 30 });
  });

  it("키가 없으면 IP 만 센다", async () => {
    await takeRateLimit("recruit", { ip: "203.0.113.7" });
    expect(db.rpcCalls[0].args).toMatchObject({ p_key_hash: null });
    expect(db.rpcCalls[0].args.p_ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("직원 앱 Google 로그인 — IP 만, 비밀번호 로그인의 IP 한도와 같은 10분 30번", async () => {
    expect(RATE_LIMITS.app_google_login).toMatchObject({ windowSeconds: 600, perIp: 30 });
    await takeRateLimit("app_google_login", { ip: "203.0.113.7" });
    expect(db.rpcCalls[0].args).toMatchObject({
      p_action: "app_google_login",
      p_key_hash: null,
      p_window_seconds: 600,
      p_ip_limit: 30,
    });
    expect(db.rpcCalls[0].args.p_ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("잠금 안내 메일은 같은 이메일에 하루 한 번", async () => {
    expect(RATE_LIMITS.lock_notice).toMatchObject({ windowSeconds: 86400, keyKind: "email", perKey: 1 });
    await takeRateLimit("lock_notice", { key: "a@b.c", ip: null });
    expect(db.rpcCalls[0].args).toMatchObject({ p_action: "lock_notice", p_ip_hash: null, p_key_limit: 1 });
  });

  it("DB 가 남은 초를 돌려주면 막는다", async () => {
    db.rpcImpl = async () => ({ data: 420, error: null });
    expect(await takeRateLimit("sign_up", { key: "a@b.c", ip: null })).toEqual({ allowed: false, retryAfterSeconds: 420 });
  });

  it("DB 오류 · 예외면 통과(fail open)하고 로그를 남긴다", async () => {
    db.rpcImpl = async () => ({ data: null, error: { message: "db down" } });
    expect(await takeRateLimit("sign_up", { key: "a@b.c", ip: null })).toEqual({ allowed: true });
    db.rpcImpl = async () => {
      throw new Error("network");
    };
    expect(await takeRateLimit("sign_up", { key: "a@b.c", ip: null })).toEqual({ allowed: true });
    expect(console.error).toHaveBeenCalled();
  });
});

describe("beginLoginAttempt / finishLoginAttempt", () => {
  it("규칙(3번 보안 문자 · 10번 잠금 · IP 10분 30번)을 넘긴다", async () => {
    db.rpcImpl = async () => ({ data: [{ status: "allowed", attempt_id: 5, retry_after_seconds: 0, locked_now: false }], error: null });
    expect(await beginLoginAttempt({ email: "Staff@Example.com", ip: "203.0.113.7", captchaPassed: true })).toEqual({
      status: "allowed",
      attemptId: 5,
    });
    expect(db.rpcCalls[0].name).toBe("auth_login_begin");
    expect(db.rpcCalls[0].args).toMatchObject({
      p_email_hash: attemptHash("email", "staff@example.com"),
      p_captcha_passed: true,
      p_captcha_after: 3,
      p_lock_after: 10,
      p_ip_limit: 30,
      p_ip_window_seconds: 600,
      p_email: "Staff@Example.com", // DB 가 소문자로 바꿔 auth.users 의 id 만 찾는다(잠금 줄 user_id) — 저장하지 않음
    });
    expect(LOGIN_RULES).toMatchObject({ captchaAfter: 3, lockAfter: 10 });
  });

  it("상태를 그대로 옮긴다", async () => {
    for (const [row, want] of [
      [{ status: "locked", attempt_id: null, retry_after_seconds: 0, locked_now: true }, { status: "locked", lockedNow: true }],
      [{ status: "needs_captcha", attempt_id: null, retry_after_seconds: 0, locked_now: false }, { status: "needs_captcha" }],
      [{ status: "ip_limited", attempt_id: null, retry_after_seconds: 90, locked_now: false }, { status: "ip_limited", retryAfterSeconds: 90 }],
    ] as const) {
      db.rpcImpl = async () => ({ data: [row], error: null });
      expect(await beginLoginAttempt({ email: "a@b.c", ip: null, captchaPassed: false })).toEqual(want);
    }
  });

  it("DB 오류면 판정 없이 통과(attemptId=null), finish 는 아무것도 부르지 않는다", async () => {
    db.rpcImpl = async () => ({ data: null, error: { message: "db down" } });
    expect(await beginLoginAttempt({ email: "a@b.c", ip: null, captchaPassed: false })).toEqual({ status: "allowed", attemptId: null });
    db.rpcCalls.length = 0;
    expect(await finishLoginAttempt(null, "failure")).toEqual({ lockedNow: false, failures: 0, locked: false });
    expect(db.rpcCalls).toHaveLength(0);
  });

  it("finish 는 결과 · 실패 수 · 지금 잠김을 돌려준다", async () => {
    db.rpcImpl = async () => ({ data: [{ locked_now: true, failures: 10, locked: true }], error: null });
    expect(await finishLoginAttempt(5, "failure", "staff@example.com")).toEqual({ lockedNow: true, failures: 10, locked: true });
    expect(db.rpcCalls[0]).toMatchObject({
      name: "auth_login_finish",
      args: { p_attempt_id: 5, p_outcome: "failure", p_lock_after: 10, p_email: "staff@example.com" },
    });
  });

  it("성공 반영이 실패하면 한 번 더 부른다", async () => {
    let n = 0;
    db.rpcImpl = async () =>
      ++n === 1 ? { data: null, error: { message: "blip" } } : { data: [{ locked_now: false, failures: 0, locked: false }], error: null };
    expect(await finishLoginAttempt(5, "success")).toEqual({ lockedNow: false, failures: 0, locked: false });
    expect(db.rpcCalls).toHaveLength(2);
  });

  it("실패 · 무효 반영은 다시 부르지 않는다", async () => {
    db.rpcImpl = async () => ({ data: null, error: { message: "blip" } });
    await finishLoginAttempt(5, "failure");
    expect(db.rpcCalls).toHaveLength(1);
  });
});

describe("잠금 조회 · 풀기", () => {
  it("잠긴 이메일만 돌려준다(해시로 찾음)", async () => {
    db.lockRows = [{ email_hash: attemptHash("email", "locked@example.com") }];
    const locked = await findLockedEmails(["Locked@Example.com", "ok@example.com", ""]);
    expect([...locked]).toEqual(["locked@example.com"]);
  });

  it("해시를 50개씩 나눠 묻고 합친다(주소 길이)", async () => {
    const emails = Array.from({ length: 120 }, (_, i) => `user${i}@example.com`);
    db.lockRows = [emails[3], emails[77], emails[119]].map((e) => ({ email_hash: attemptHash("email", e) }));
    const locked = await findLockedEmails(emails);
    expect(LOCK_LOOKUP_CHUNK).toBe(50);
    expect(db.inCalls.map((c) => c.length)).toEqual([50, 50, 20]);
    expect([...locked].sort()).toEqual([emails[119], emails[3], emails[77]].sort());
  });

  it("빈 목록이면 묻지 않는다", async () => {
    expect((await findLockedEmails([])).size).toBe(0);
    expect(db.inCalls).toHaveLength(0);
  });

  it("읽기 실패면 빈 집합", async () => {
    db.fail = true;
    expect((await findLockedEmails(["a@b.c"])).size).toBe(0);
  });

  const USER = "6f1c2b9e-1d4a-4c3e-9b7a-0a1b2c3d4e5f";

  it("풀기는 아직 안 풀린 잠금만, 누가 · 어떻게를 남긴다 — 이메일 해시 또는 같은 계정 id 의 잠금(이메일을 바꾼 뒤 남은 것)까지", async () => {
    expect(await unlockAccount({ email: "Staff@Example.com", method: "admin", userId: USER, actorUserId: "admin1" })).toEqual({
      ok: true,
      unlocked: true,
    });
    const { values, filters } = db.updates[0];
    expect(values).toMatchObject({ unlock_method: "admin", unlocked_by: "admin1", user_id: USER });
    expect(filters).toEqual(
      expect.arrayContaining([
        ["or", `email_hash.eq.${attemptHash("email", "staff@example.com")},user_id.eq.${USER}`],
        ["is:unlocked_at", null],
      ]),
    );
  });

  it("계정 id 를 모르거나 uuid 가 아니면 이메일 해시로만 풀고 user_id 는 건드리지 않는다", async () => {
    for (const userId of [null, "u1,user_id.neq.x"]) {
      db.updates = [];
      await unlockAccount({ email: "Staff@Example.com", method: "password_reset", userId, actorUserId: null });
      const { values, filters } = db.updates[0];
      expect(values).not.toHaveProperty("user_id");
      expect(filters).toEqual([
        ["eq:email_hash", attemptHash("email", "staff@example.com")],
        ["is:unlocked_at", null],
      ]);
    }
  });
});
