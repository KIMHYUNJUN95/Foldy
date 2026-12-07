import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// 채용 지원서 입구 — 시크릿을 먼저 보고, 틀린 것만 IP 한도로 센다(2026-12-02).
const limit = vi.hoisted(() => ({
  take: vi.fn<(...args: unknown[]) => Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }>>(async () => ({
    allowed: true,
  })),
}));
vi.mock("@/lib/auth-attempt-limit", () => ({ takeRateLimit: (...args: unknown[]) => limit.take(...args) }));
vi.mock("@/lib/recruit/ingest", () => ({
  ingestJobApplication: vi.fn(async () => ({ ok: true, created: true })),
  resolveRecruitTargetResult: vi.fn(async () => ({ ok: true, target: { organizationId: "org-1", projectId: "proj-a1" } })),
}));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/recruit/applications/route";

const SECRET = "recruit-test-secret";

function call(secret: string) {
  return POST(
    new NextRequest("https://app.example/api/recruit/applications", {
      method: "POST",
      headers: { "x-recruit-webhook-secret": secret, "x-forwarded-for": "203.0.113.7", "content-type": "application/json" },
      body: JSON.stringify({ docId: "d1", document: { name: "A" } }),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.RECRUIT_WEBHOOK_SECRET = SECRET;
  limit.take.mockResolvedValue({ allowed: true });
});

describe("채용 입구 시크릿 맞혀 보기 제한", () => {
  it("맞는 시크릿은 한도를 보지도 세지도 않는다 — IP 가 막혀 있어도 통과", async () => {
    limit.take.mockResolvedValue({ allowed: false, retryAfterSeconds: 999 });
    const res = await call(SECRET);
    expect(res.status).not.toBe(429);
    expect(res.status).not.toBe(403);
    expect(limit.take).not.toHaveBeenCalled();
  });

  it("틀린 시크릿은 IP 로 한 번에 세고(보기만 하는 단계 없음) 403", async () => {
    const res = await call("wrong");
    expect(res.status).toBe(403);
    expect(limit.take).toHaveBeenCalledTimes(1);
    expect(limit.take).toHaveBeenCalledWith("recruit", { ip: "203.0.113.7" });
  });

  it("틀린 시크릿이 한도를 넘으면 429 + Retry-After", async () => {
    limit.take.mockResolvedValue({ allowed: false, retryAfterSeconds: 120 });
    const res = await call("wrong");
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("120");
  });
});
