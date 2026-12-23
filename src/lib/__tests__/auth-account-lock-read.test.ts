// R2-1 — readAccountLock(앱 엄격 확인): 사용자 id · 이메일 해시 둘 다로 찾고, 못 읽으면 unknown(닫힌 쪽).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const db = vi.hoisted(() => ({
  rows: [] as Array<{ id: number; user_id: string | null; email_hash: string | null }>,
  error: null as null | { message: string },
  throws: false,
  calls: [] as Array<{ table: string; or: string; is: [string, unknown] }>,
}));

vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: (table: string) => ({
      select: () => ({
        or: (filter: string) => ({
          is: (column: string, value: unknown) => ({
            limit: async () => {
              if (db.throws) throw new Error("network down");
              db.calls.push({ table, or: filter, is: [column, value] });
              const data = db.rows.filter(
                (row) => filter.includes(`user_id.eq.${row.user_id}`) || (row.email_hash !== null && filter.includes(`email_hash.eq.${row.email_hash}`)),
              );
              return { data: db.error ? null : data, error: db.error };
            },
          }),
        }),
      }),
    }),
  }),
}));

import { attemptHash, readAccountLock } from "@/lib/auth-attempt-limit";
import { describeRequestDevice } from "@/lib/activity-log";

beforeEach(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-only-key";
  db.rows = [];
  db.error = null;
  db.throws = false;
  db.calls = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("readAccountLock", () => {
  it("잠금이 없으면 clear — 풀리지 않은 잠금만 본다", async () => {
    await expect(readAccountLock({ userId: USER, email: "a@b.c" })).resolves.toBe("clear");
    expect(db.calls[0].table).toBe("auth_account_locks");
    expect(db.calls[0].is).toEqual(["unlocked_at", null]);
    expect(db.calls[0].or).toContain(`user_id.eq.${USER}`);
    expect(db.calls[0].or).toContain(`email_hash.eq.${attemptHash("email", "a@b.c")}`);
  });

  it("사용자 id 로 걸린 잠금 → locked", async () => {
    db.rows = [{ id: 1, user_id: USER, email_hash: null }];
    await expect(readAccountLock({ userId: USER, email: "a@b.c" })).resolves.toBe("locked");
  });

  it("이메일 해시로만 걸린 잠금(user_id 없음) → locked", async () => {
    db.rows = [{ id: 2, user_id: null, email_hash: attemptHash("email", "a@b.c") }];
    await expect(readAccountLock({ userId: USER, email: "a@b.c" })).resolves.toBe("locked");
  });

  it("남의 잠금은 내 것이 아니다", async () => {
    db.rows = [{ id: 3, user_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email_hash: attemptHash("email", "other@b.c") }];
    await expect(readAccountLock({ userId: USER, email: "a@b.c" })).resolves.toBe("clear");
  });

  it("못 읽으면 unknown — 오류 · 던짐 · 이상한 id", async () => {
    db.error = { message: "permission denied" };
    await expect(readAccountLock({ userId: USER, email: "a@b.c" })).resolves.toBe("unknown");
    db.error = null;
    db.throws = true;
    await expect(readAccountLock({ userId: USER, email: "a@b.c" })).resolves.toBe("unknown");
    db.throws = false;
    await expect(readAccountLock({ userId: "x,email_hash.neq.0", email: null })).resolves.toBe("unknown");
  });
});

describe("활동 로그 기기 칸 — X-Foldy-Client", () => {
  it("모양이 맞으면 User-Agent 앞에 붙인다", () => {
    expect(describeRequestDevice("Foldy/1 CFNetwork", "ios/1.2.3")).toBe("[Foldy ios/1.2.3] Foldy/1 CFNetwork");
    expect(describeRequestDevice(null, "android/2.0.1")).toBe("[Foldy android/2.0.1]");
  });
  it("모양이 틀리면 버린다(웹은 예전 그대로)", () => {
    expect(describeRequestDevice("Mozilla/5.0", null)).toBe("Mozilla/5.0");
    expect(describeRequestDevice("Mozilla/5.0", "ios/1.2.3] fake [admin")).toBe("Mozilla/5.0");
    expect(describeRequestDevice(null, "<script>")).toBeNull();
  });
});
