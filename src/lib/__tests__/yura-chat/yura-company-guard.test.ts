/**
 * 답 도중 회사를 바꾼 경우의 공용 장치 — 도구가 답한 뒤 「지금 회사」 가 도구 세션의 회사인지 한 번 본다(문서 51c 「Y5-7a 에서 정한 세부」).
 * 액션 여러 개가 세션을 스스로 다시 읽고(회사 = 그 순간의 회사), 쿠키 클라이언트의 RLS 도 그 순간의 회사를 본다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const identity = vi.hoisted(() => ({ calls: 0, read: async (): Promise<unknown> => null }));
vi.mock("@/lib/identity-rows", async (original) => ({ ...(await original<object>()), getIdentityRows: () => ((identity.calls += 1), identity.read()) }));

import { sameCompany } from "@/lib/ai-yura/chat/company-guard";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";

const [A, B, ME] = ["org-a", "org-b", "me"];
const session = { capabilities: [], organization: { id: A }, supportMode: null, user: { id: ME } } as never;
const member = (id: string, over: object = {}) => ({ joined_at: id === A ? "2026-01-01T00:00:00Z" : "2026-02-01T00:00:00Z", organization_id: id, organizations: { id, name: id, status: "active" }, status: "active", teams: null, tier: "admin", ...over });
const using = (lastUsed: string | null, memberships = [member(A), member(B)]) => void (identity.read = async () => ({ memberships, platformAdminRole: null, profile: { last_used_organization_id: lastUsed } }));

const tool = (result: unknown) => ({ ...YURA_BUNDLES[0]!.tools[0]!, name: "probe", risk: "read", run: async () => result }) as never;
const run = (result: unknown, loaders: object = { sameCompany }) => runYuraTool("probe", {}, { context: null, session, surface: "admin", today: "2026-12-25" } as never, loaders as never, [tool(result)]);
const OK = { data: { n: 1 }, evidence: [], ok: true };

beforeEach(() => {
  identity.calls = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("sameCompany", () => {
  it("세션과 같은 규칙 — 마지막에 쓴 회사, 없으면 가장 오래된 소속", async () => {
    using(A);
    expect(await sameCompany(session)).toBe(true);
    using(null);
    expect(await sameCompany(session)).toBe(true);
    using(B);
    expect(await sameCompany(session)).toBe(false);
    using(A, [member(A, { status: "removed" }), member(B)]);
    expect(await sameCompany(session)).toBe(false);
    using(A, []);
    expect(await sameCompany(session)).toBe(false);
  });
});

describe("runYuraTool", () => {
  it("그대로면 답, 바뀌었으면 failed — 「없음」 도 믿지 않는다", async () => {
    using(A);
    expect(await run(OK)).toEqual(OK);
    expect(await run({ error: "not_found", ok: false })).toEqual({ error: "not_found", ok: false });
    using(B);
    expect(await run(OK)).toEqual({ error: "failed", ok: false });
    expect(await run({ error: "not_found", ok: false })).toEqual({ error: "failed", ok: false });
  });
  it("프로필이 없으면 회사를 판정하지 않고 failed(세션도 만들지 않는다)", async () => {
    identity.read = async () => ({ memberships: [member(A)], platformAdminRole: null, profile: null });
    await expect(sameCompany(session)).rejects.toThrow();
    expect(await run(OK)).toEqual({ error: "failed", ok: false });
  });
  it("확인 읽기가 실패해도 failed", async () => {
    identity.read = async () => Promise.reject(new Error("boom"));
    expect(await run(OK)).toEqual({ error: "failed", ok: false });
  });
  it("도구 한 번에 한 번만 — 읽지 않고 거절한 답에는 읽지 않는다", async () => {
    using(A);
    await run(OK);
    expect(identity.calls).toBe(1);
    for (const error of ["no_permission", "invalid_input", "failed"]) await run({ error, ok: false });
    expect(identity.calls).toBe(1);
  });
});
