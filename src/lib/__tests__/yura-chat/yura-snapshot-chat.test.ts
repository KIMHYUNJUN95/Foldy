import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

/**
 * Y4b — 서버 한 장의 `chat`: 「유라에게 묻기」 입구는 손님 메시지 권한과 상관없이, 그 회사 사람이고 질문 문(`checkYuraChatGate`)이
 * 열릴 조건(모델 키 · 회사 AI 켜기 문 · 국외 처리 동의 · 회사 한도 0 아님)이면 열린다. 이번 달 한도를 다 쓴 것은 입구를 닫지 않는다.
 * 떠 있는 유라(`visible`)의 규칙은 그대로다. 문서 51b §12-1.
 */

vi.mock("server-only", () => ({}));

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "10000000-0000-4000-8000-000000000001";
const AI_ON = { organization_id: ORG, enabled: true, paused_at: null };

const h = vi.hoisted(() => ({ session: null as unknown, service: null as unknown, serviceReads: 0 }));
vi.mock("@/lib/session", async (original) => ({
  ...(await original<typeof import("@/lib/session")>()),
  getCurrentAppSession: async () => h.session,
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => {
    h.serviceReads += 1;
    return h.service;
  },
}));
vi.mock("@/lib/supabase/server", () => ({ getSessionSupabaseClient: async () => h.service }));

import { readYuraSnapshot } from "@/lib/ai-yura/yura-server";
import { canAskYura } from "@/lib/ai-yura/yura-access";

function signIn(capabilities: string[], settings: Record<string, unknown>[], over: Record<string, unknown> = {}, tables: Record<string, Record<string, unknown>[]> = {}) {
  h.service = createFakeSupabase({
    ai_consents: [{ id: "c0", kind: "overseas_processing", organization_id: ORG, revoked_at: null, signed_at: "2026-12-01T00:00:00Z", text_version: "v1" }],
    ai_org_settings: settings,
    guest_conversations: [],
    organization_settings: [],
    organizations: [{ id: ORG, name: "Sunrise" }],
    ...tables,
  }).client;
  h.session = { capabilities, organization: { id: ORG, name: "Sunrise" }, supportMode: null, user: { id: USER, name: "안나" }, ...over };
}

beforeEach(() => {
  h.session = null;
  h.serviceReads = 0;
  vi.stubEnv("GUEST_AI_FAKE", "1");
  vi.stubEnv("VOYAGE_API_KEY", "test");
});

describe("canAskYura — 순수 판정", () => {
  const open = { consentOk: true, hasModelKey: true, member: true, orgCapMicroUsd: 1, orgSwitchOn: true };
  it("그 회사 사람 AND 모델 키 AND 회사 AI 켜기 문 AND 동의 AND 회사 한도 0 아님일 때만", () => {
    expect(canAskYura(open)).toBe(true);
    expect(canAskYura({ ...open, member: false })).toBe(false);
    expect(canAskYura({ ...open, hasModelKey: false })).toBe(false);
    expect(canAskYura({ ...open, orgSwitchOn: false })).toBe(false);
    expect(canAskYura({ ...open, consentOk: false })).toBe(false);
    expect(canAskYura({ ...open, orgCapMicroUsd: 0 })).toBe(false);
  });
});

describe("readYuraSnapshot — chat", () => {
  it("스태프(손님 메시지 권한 없음) · 회사 AI 켜짐 → 유라는 안 보이고 물을 수는 있다. 손님 숫자는 싣지 않는다", async () => {
    signIn([], [AI_ON]);
    expect(await readYuraSnapshot()).toEqual({ awaiting: null, chat: true, latestWaitingAt: null, longWait: null, manage: false, visible: false });
  });
  it("스태프 · 회사 AI 꺼짐(세팅 전 · 멈춤 · 줄 없는 새 회사) → 물을 수 없다", async () => {
    for (const settings of [[], [{ ...AI_ON, enabled: false }], [{ ...AI_ON, paused_at: "2026-12-16T00:00:00Z" }]]) {
      signIn([], settings);
      expect(await readYuraSnapshot()).toMatchObject({ chat: false, visible: false });
    }
  });
  it("매니저 · 회사 AI 켜짐 → 유라도 보이고 물을 수도 있다", async () => {
    signIn(["guest_messages.view"], [AI_ON]);
    expect(await readYuraSnapshot()).toMatchObject({ chat: true, visible: true });
  });
  it("운영자 지원 보기(그 회사 사람이 아님)는 물을 수 없다 — 권한이 없으면 회사 설정도 읽지 않는다", async () => {
    signIn([], [AI_ON], { supportMode: { organizationId: ORG } });
    expect(await readYuraSnapshot()).toMatchObject({ chat: false, visible: false });
    expect(h.serviceReads).toBe(0);
    signIn(["guest_messages.view"], [AI_ON], { supportMode: { organizationId: ORG } });
    expect(await readYuraSnapshot()).toMatchObject({ chat: false, visible: true });
  });
  it("로그인 안 함 · 회사 없음 → 숨김", async () => {
    expect(await readYuraSnapshot()).toMatchObject({ chat: false, visible: false });
    signIn([], [AI_ON], { organization: { id: "", name: "" } });
    expect(await readYuraSnapshot()).toMatchObject({ chat: false, visible: false });
  });

  // 리뷰(2026-12-22): 입구 조건을 질문 문(checkYuraChatGate)과 맞춘다 — 줄은 보이는데 누르면 막히는 일이 없게.
  it("국외 처리 동의를 거둔 회사 → 물을 수 없다(질문 문이 consent_required 로 막는 회사)", async () => {
    const revoked = { id: "c1", kind: "overseas_processing", organization_id: ORG, revoked_at: "2026-12-20T00:00:00Z", signed_at: "2026-12-01T00:00:00Z", text_version: "v1" };
    signIn([], [AI_ON], {}, { ai_consents: [revoked] });
    expect(await readYuraSnapshot()).toMatchObject({ chat: false, visible: false });
    signIn(["guest_messages.view"], [AI_ON], {}, { ai_consents: [revoked] });
    expect(await readYuraSnapshot()).toMatchObject({ chat: false });
  });
  it("답을 만드는 모델 키가 없으면 물을 수 없다 — 떠 있는 유라(임베딩 키)는 그대로", async () => {
    vi.stubEnv("GUEST_AI_FAKE", "0");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    signIn(["guest_messages.view"], [AI_ON]);
    expect(await readYuraSnapshot()).toMatchObject({ chat: false, visible: true });
  });
  it("임베딩 키가 없어도 모델 키가 있으면 물을 수 있다 — 떠 있는 유라는 안 보인다", async () => {
    vi.stubEnv("GUEST_AI_FAKE", "0");
    vi.stubEnv("VOYAGE_API_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    signIn(["guest_messages.view"], [AI_ON]);
    expect(await readYuraSnapshot()).toMatchObject({ chat: true, visible: false });
    signIn([], [AI_ON]);
    expect(await readYuraSnapshot()).toMatchObject({ chat: true, visible: false });
  });
  it("회사 한도가 0 이면 물을 수 없다(질문 문이 cap_zero 로 막는 회사)", async () => {
    signIn([], [AI_ON], {}, { organization_settings: [{ organization_id: ORG, guest_ai_monthly_cap_micro_usd: 0 }] });
    expect(await readYuraSnapshot()).toMatchObject({ chat: false, visible: false });
  });
});

// 2차 리뷰 4 — 「모델 키가 있나」는 입구(서버 한 장)와 질문 문이 같은 함수 하나로 본다.
describe("모델 키 판정은 한 곳", () => {
  it("서버 한 장과 질문 문이 같은 hasYuraModelKey 를 쓴다", async () => {
    const { readFileSync } = await import("node:fs");
    const read = (rel: string) => readFileSync(rel, "utf8");
    const gate = read("src/lib/ai-yura/chat/chat-gate.ts");
    const server = read("src/lib/ai-yura/yura-server.ts");
    expect(gate).toContain("if (!hasYuraModelKey()) return");
    expect(server).toContain("const hasModelKey = hasYuraModelKey();");
    expect(server).not.toContain("hasAnthropicKey");
  });
});
