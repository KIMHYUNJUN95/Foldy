import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1", "user-agent": "iPhone Safari" }),
}));

const inserted: unknown[][] = [];
let failInsert: "error" | "throw" | null = null;
let slowInsert = false;
let inFlight = 0;
let peakInFlight = 0;
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: (table: string) => ({
      insert: async (rows: unknown) => {
        expect(table).toBe("audit_logs");
        if (failInsert === "throw") throw new Error("network down");
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        if (slowInsert) await new Promise((resolve) => setTimeout(resolve, 2));
        inFlight -= 1;
        inserted.push(Array.isArray(rows) ? rows : [rows]);
        return { error: failInsert === "error" ? { message: "boom" } : null };
      },
    }),
  }),
}));

const afterCallbacks: Array<() => unknown> = [];
vi.mock("next/server", () => ({ after: (cb: () => unknown) => afterCallbacks.push(cb) }));

import { buildActivityInsert, logActivity, logActivityAfterResponse, logSystemActivities } from "@/lib/activity-log";

const ORG = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  inserted.length = 0;
  afterCallbacks.length = 0;
  failInsert = null;
  slowInsert = false;
  inFlight = 0;
  peakInFlight = 0;
});

describe("buildActivityInsert", () => {
  it("uuid 가 아닌 대상은 metadata.target_ref 로, 보관 · 민감 칸은 보내지 않는다(DB 가 정함)", () => {
    const row = buildActivityInsert(
      { organizationId: ORG, feature: "reservations", action: "reservation.created", targetType: "reservation", targetId: "HM123" },
      { kind: "system", source: "beds24" },
    );
    expect(row).toMatchObject({ target_id: null, metadata: { target_ref: "HM123" }, actor_kind: "system", system_source: "beds24", actor_user_id: null });
    expect(row).not.toHaveProperty("retention_class");
    expect(row).not.toHaveProperty("required_capability");
    expect(row).not.toHaveProperty("expires_at");
  });

  it("바뀐 값은 500칸까지, 넘치면 개수를 남긴다 · 잘못된 IP 는 버린다", () => {
    const changes = Array.from({ length: 501 }, (_, i) => ({ field: "price", before: i, after: i + 1 }));
    const row = buildActivityInsert(
      { organizationId: ORG, feature: "sales_calendar", action: "price.change", changes },
      { kind: "user", userId: ORG, name: "A" },
      { ip: "not an ip; drop table", userAgent: "x".repeat(900) },
    );
    expect((row.changes as unknown[]).length).toBe(500);
    expect(row.metadata).toMatchObject({ changes_truncated: 501 });
    expect(row.ip).toBeNull();
    expect(row.user_agent?.length).toBe(512);
  });

  it("IP 는 node:net isIP 로 — 모양만 비슷한 값은 버리고 줄은 남긴다", () => {
    const build = (ip: string) =>
      buildActivityInsert({ organizationId: ORG, feature: "sales_calendar", action: "price.change" }, { kind: "user", userId: ORG, name: "A" }, { ip, userAgent: null });
    expect(build("999.1.1.1").ip).toBeNull();
    expect(build("::::").ip).toBeNull();
    expect(build("abc").ip).toBeNull();
    expect(build("203.0.113.9").ip).toBe("203.0.113.9");
    expect(build("2001:db8::1").ip).toBe("2001:db8::1");
    expect(build("999.1.1.1").action).toBe("price.change");
  });
});

describe("logActivity", () => {
  it("요청 헤더의 첫 IP · 기기를 남긴다", async () => {
    await expect(logActivity({ organizationId: ORG, feature: "sales_calendar", action: "price.change", actorUserId: ORG })).resolves.toBe(true);
    expect(inserted[0][0]).toMatchObject({ ip: "203.0.113.9", user_agent: "iPhone Safari", actor_kind: "user" });
  });

  it("넣기 실패 · 예외에도 던지지 않고 false", async () => {
    failInsert = "error";
    await expect(logActivity({ organizationId: ORG, feature: "users", action: "member.role", actorUserId: ORG })).resolves.toBe(false);
    failInsert = "throw";
    await expect(
      logSystemActivities([{ organizationId: ORG, feature: "reservations", action: "reservation.created", source: "beds24" }]),
    ).resolves.toBe(false);
  });

  it("시스템 줄 여러 개는 줄마다 회사 id 를 적어 넣고 IP 는 남기지 않는다", async () => {
    await logSystemActivities([
      { organizationId: ORG, feature: "reservations", action: "reservation.created", source: "beds24" },
      { organizationId: ORG, feature: "reservations", action: "reservation.cancelled", source: "beds24" },
    ]);
    expect(inserted).toHaveLength(2);
    expect(inserted[0][0]).toMatchObject({ ip: null, user_agent: null, organization_id: ORG });
    expect(inserted[1][0]).toMatchObject({ organization_id: ORG, action: "reservation.cancelled" });
  });
});

describe("많은 줄 넣기", () => {
  it("수백 줄도 동시에 8개까지만 보내고 모두 넣는다", async () => {
    slowInsert = true;
    const entries = Array.from({ length: 30 }, () => ({ organizationId: ORG, feature: "tasks" as const, action: "task.delete", source: "cron" as const }));
    await expect(logSystemActivities(entries)).resolves.toBe(true);
    expect(inserted).toHaveLength(30);
    expect(peakInFlight).toBe(8);
  });
});

describe("logActivityAfterResponse", () => {
  it("헤더는 먼저 읽고, 넣기는 응답 뒤(after)로 미룬다", async () => {
    await logActivityAfterResponse({ organizationId: ORG, feature: "guest_messages", action: "guest_message.reply", actorUserId: ORG });
    expect(inserted).toHaveLength(0);
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]();
    expect(inserted[0][0]).toMatchObject({ ip: "203.0.113.9", user_agent: "iPhone Safari", action: "guest_message.reply" });
  });
});
