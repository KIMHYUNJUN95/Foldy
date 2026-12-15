// 알림 B1 — 서비스 워커 버튼 route(/api/notifications/action): 다른 사이트 막기 · JSON 만 · 지원 보기 403 · 성공 시 badge.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const mocks = vi.hoisted(() => ({
  session: null as unknown,
  ack: vi.fn(),
  read: vi.fn(),
  badge: vi.fn(),
}));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => mocks.session }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({}) }));
vi.mock("@/lib/notifications/settings-core", () => ({ acknowledgeNotificationIncidentForSession: mocks.ack }));
vi.mock("@/lib/notifications/inbox-core", () => ({
  markNotificationAsReadForSession: mocks.read,
  getNotificationBadgeForSession: mocks.badge,
}));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/notifications/action/route";

const ORIGIN = "https://app.example.test";
const member = { organization: { id: "org-1", name: "x" }, user: { id: "u-1" }, supportMode: null };

function req(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`${ORIGIN}/api/notifications/action`, {
    method: "POST",
    headers: { origin: ORIGIN, "sec-fetch-site": "same-origin", "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  mocks.session = member;
  mocks.ack.mockReset().mockResolvedValue({ ok: true });
  mocks.read.mockReset().mockResolvedValue({ result: { ok: true }, changed: true });
  mocks.badge.mockReset().mockResolvedValue({ ok: true, badge: 5, badgeOn: true });
});

describe("다른 사이트 · 형식 막기", () => {
  it("Origin 없음 · 다름 → 403", async () => {
    const noOrigin = new NextRequest(`${ORIGIN}/api/notifications/action`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "read", notificationId: "n" }),
    });
    expect((await POST(noOrigin)).status).toBe(403);
    expect((await POST(req({ action: "read", notificationId: "n" }, { origin: "https://evil.test" }))).status).toBe(403);
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("Sec-Fetch-Site cross-site → 403", async () => {
    expect((await POST(req({ action: "read", notificationId: "n" }, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
  });

  it("JSON 아님 → 415", async () => {
    expect((await POST(req("action=read", { "content-type": "application/x-www-form-urlencoded" }))).status).toBe(415);
  });

  it("모르는 동작 → 400", async () => {
    expect((await POST(req({ action: "delete" }))).status).toBe(400);
  });
});

describe("세션 · 지원 보기", () => {
  it("로그인 없음 → 401", async () => {
    mocks.session = null;
    expect((await POST(req({ action: "read", notificationId: "n" }))).status).toBe(401);
  });

  it("지원 보기는 「읽음」 · 「확인」 모두 403, core 를 부르지 않는다", async () => {
    mocks.session = { ...member, supportMode: { organizationId: "org-1" } };
    expect((await POST(req({ action: "read", notificationId: "n" }))).status).toBe(403);
    expect((await POST(req({ action: "ack", incidentKey: "k" }))).status).toBe(403);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.ack).not.toHaveBeenCalled();
  });
});

describe("성공 · badge", () => {
  it("읽음 성공 → 200 · badge", async () => {
    const res = await POST(req({ action: "read", notificationId: "n" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, badge: 5 });
  });

  it("확인 성공 · 숫자 끈 사람 → badge 0", async () => {
    mocks.badge.mockResolvedValue({ ok: true, badge: 5, badgeOn: false });
    const res = await POST(req({ action: "ack", incidentKey: "k" }));
    expect(await res.json()).toEqual({ ok: true, badge: 0 });
    expect(mocks.ack).toHaveBeenCalledWith(member, "k");
  });

  it("배지 읽기 실패면 badge 를 싣지 않는다", async () => {
    mocks.badge.mockResolvedValue({ ok: false, error: "failed" });
    expect(await (await POST(req({ action: "read", notificationId: "n" }))).json()).toEqual({ ok: true });
  });

  it("확인 forbidden → 403", async () => {
    mocks.ack.mockResolvedValue({ ok: false, errorKey: "forbidden" });
    expect((await POST(req({ action: "ack", incidentKey: "k" }))).status).toBe(403);
  });
});
