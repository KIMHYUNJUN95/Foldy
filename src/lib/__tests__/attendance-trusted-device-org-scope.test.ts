// PMS 0-F 3단계 — 근태 기기 기억(`rememberTrustedDevice`)은 세션 조직의 기기 줄만 찾고 끊는다.
// 두 회사에 속한 사람이 B 회사에서 打刻하면, 같은 브라우저 쿠키에 묶여 있던 A 회사의 기기 신뢰를 B 쪽 동작이 끊으면 안 된다.
// 같은 회사에서 다른 사람이 打刻하면 이전 사람의 기기 신뢰는 그대로 끊는다(기존 동작).
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createComplaintsFakeDb } from "./complaints-fake-db";

vi.mock("server-only", () => ({}));

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => {
      jar.set(name, value);
    },
    delete: (opts: { name: string }) => {
      jar.delete(opts.name);
    },
  }),
}));

let db: ReturnType<typeof createComplaintsFakeDb>;
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({ from: (table: string) => db.client.from(table) }),
}));

const ORG_A = "org-a";
const ORG_B = "org-b";
const TOKEN = "device-token-a";
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const future = new Date(Date.now() + 86_400_000).toISOString();

beforeEach(() => {
  jar.clear();
  jar.set("stayops_att_device", TOKEN);
  db = createComplaintsFakeDb({
    tables: {
      attendance_trusted_devices: [
        {
          id: "dev-a",
          organization_id: ORG_A,
          user_id: "u1",
          token_hash: hash(TOKEN),
          device_label: null,
          revoked_at: null,
          expires_at: future,
          last_used_at: "2026-12-01T00:00:00Z",
        },
      ],
    },
  });
});

const deviceA = () => db.tables.attendance_trusted_devices.find((row) => row.id === "dev-a")!;

describe("rememberTrustedDevice — 조직 범위", () => {
  it("두 회사 소속인 사람이 B 회사에서 打刻해도 A 회사의 기기 신뢰는 끊지 않는다", async () => {
    const { rememberTrustedDevice } = await import("@/lib/attendance-trusted-device");
    await rememberTrustedDevice({ userId: "u1", organizationId: ORG_B, userAgent: null });
    expect(deviceA().revoked_at).toBeNull();
    expect(deviceA().last_used_at).toBe("2026-12-01T00:00:00Z");
    const rowsB = db.tables.attendance_trusted_devices.filter((row) => row.organization_id === ORG_B);
    expect(rowsB).toHaveLength(1);
    expect(rowsB[0]).toMatchObject({ user_id: "u1" });
    expect(jar.get("stayops_att_device")).not.toBe(TOKEN);
  });

  it("같은 회사에서 다른 사람이 打刻하면 이전 사람의 기기 신뢰를 끊는다(기존 동작)", async () => {
    const { rememberTrustedDevice } = await import("@/lib/attendance-trusted-device");
    await rememberTrustedDevice({ userId: "u2", organizationId: ORG_A, userAgent: null });
    expect(deviceA().revoked_at).not.toBeNull();
    expect(db.tables.attendance_trusted_devices.filter((row) => row.user_id === "u2")).toHaveLength(1);
  });

  it("같은 사람 · 같은 회사면 토큰은 그대로 두고 만료만 민다", async () => {
    const { rememberTrustedDevice } = await import("@/lib/attendance-trusted-device");
    await rememberTrustedDevice({ userId: "u1", organizationId: ORG_A, userAgent: null });
    expect(deviceA().revoked_at).toBeNull();
    expect(deviceA().last_used_at).not.toBe("2026-12-01T00:00:00Z");
    expect(db.tables.attendance_trusted_devices).toHaveLength(1);
    expect(jar.get("stayops_att_device")).toBe(TOKEN);
  });
});

const claims = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({ auth: { getClaims: claims } }),
}));

describe("resolveTrustedDevice — 회사와 로그인 상태", () => {
  it.each([
    ["활성 회사·로그아웃", "active", null, null, true],
    ["정지 회사", "suspended", null, null, false],
    ["회사 없음", null, null, null, false],
    ["로그인된 다른 직원", "active", { claims: { sub: "u2" } }, null, false],
    ["인증 확인 실패", "active", null, new Error("auth"), false],
  ] as const)("%s", async (_, status, data, error, allowed) => {
    claims.mockResolvedValue({ data, error });
    db.tables.memberships = [{
      user_id: "u1", organization_id: ORG_A, status: "active",
      organizations: status ? { status } : null,
    }];
    db.tables.profiles = [{ id: "u1", name: "Staff" }];
    const { resolveTrustedDevice } = await import("@/lib/attendance-trusted-device");
    const result = await resolveTrustedDevice();
    if (allowed) expect(result).toMatchObject({ userId: "u1", organizationId: ORG_A });
    else expect(result).toBeNull();
  });
});
