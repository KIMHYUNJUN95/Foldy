import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({
  cap: null as "zero" | "reached" | "throw" | null,
  capOrg: 100,
  consent: null as "consent_required" | "failed" | null,
  fake: false,
  key: true,
  memory: true as boolean | null,
  orgSwitch: "on" as "on" | "off" | "unknown",
  seen: [] as string[],
}));
vi.mock("@/lib/ai/org-settings-server", () => ({
  overseasBlock: async (_service: unknown, org: string) => (state.seen.push(`consent:${org}`), state.consent),
  readOrgAiSwitch: async (_service: unknown, org: string) => (state.seen.push(`switch:${org}`), state.orgSwitch),
}));
vi.mock("@/lib/guest-messages/ai-assist-server", () => ({
  assistCapReached: async () => {
    if (state.cap === "throw") throw new Error("read failed");
    return state.cap === "reached";
  },
  guestAiCapsFor: async (_service: unknown, org: string) => {
    state.seen.push(`cap:${org}`);
    if (state.capOrg < 0) throw new Error("read failed");
    return { orgCapMicroUsd: state.cap === "zero" ? 0 : state.capOrg };
  },
}));
vi.mock("@/lib/ai-yura/chat/chat-store", () => ({
  readYuraMemoryEnabled: async (_service: unknown, org: string) => (state.seen.push(`memory:${org}`), state.memory),
}));
vi.mock("@/lib/guest-messages/ai-config", () => ({ hasAnthropicKey: () => state.key, isGuestAiFake: () => state.fake }));

import { checkYuraChatGate } from "@/lib/ai-yura/chat/chat-gate";

/** 「유라에게 묻기」 Y1 — 모델을 부르기 전 문. 회사 AI 의 기존 판정(동의 · 켜기 문 · 한도)을 그대로 쓴다. 문서 51b §5. */

const ORG = "00000000-0000-4000-8000-00000000000a";
const gate = () => checkYuraChatGate({} as never, ORG, new Date("2026-12-22T00:00:00Z"));

beforeEach(() => Object.assign(state, { cap: null, capOrg: 100, consent: null, fake: false, key: true, memory: true, orgSwitch: "on", seen: [] }));

describe("유라 채팅 문", () => {
  it("동의 · 켜짐 · 한도 안이면 통과 — 그 회사로만 묻는다", async () => {
    expect(await gate()).toEqual({ memory: true, ok: true });
    expect(state.seen.sort()).toEqual([`cap:${ORG}`, `consent:${ORG}`, `memory:${ORG}`, `switch:${ORG}`]);
  });
  it("동의를 거뒀으면 막는다(다른 것보다 먼저)", async () => {
    Object.assign(state, { cap: "reached", consent: "consent_required", orgSwitch: "off" });
    expect(await gate()).toEqual({ ok: false, reason: "consent_required" });
  });
  it("회사 AI 가 꺼졌거나 멈췄으면 막는다 — 세팅 전인 새 회사도 같다", async () => {
    Object.assign(state, { cap: "zero", orgSwitch: "off" });
    expect(await gate()).toEqual({ ok: false, reason: "ai_off" });
  });
  it("한도 0 · 한도 다 씀을 나눠 알려 준다", async () => {
    state.cap = "zero";
    expect(await gate()).toEqual({ ok: false, reason: "cap_zero" });
    state.cap = "reached";
    expect(await gate()).toEqual({ ok: false, reason: "cap_reached" });
  });
  it("한도를 빼고 보기(skipCap — 기억 저장 직전): 한도 0 · 다 씀 · 읽기 실패여도 통과, 한도는 읽지도 않는다", async () => {
    const noCap = () => checkYuraChatGate({} as never, ORG, new Date("2026-12-22T00:00:00Z"), { skipCap: true });
    for (const cap of ["zero", "reached", "throw"] as const) {
      state.cap = cap;
      state.seen.length = 0;
      expect(await noCap()).toEqual({ memory: true, ok: true });
      expect(state.seen.some((line) => line.startsWith("cap:"))).toBe(false);
    }
    // 동의 · 멈춤 · 기억 설정은 그대로 본다.
    state.consent = "consent_required";
    expect(await noCap()).toEqual({ ok: false, reason: "consent_required" });
    state.consent = null;
    state.orgSwitch = "off";
    expect(await noCap()).toEqual({ ok: false, reason: "ai_off" });
    state.orgSwitch = "on";
    state.memory = false;
    expect(await noCap()).toEqual({ memory: false, ok: true });
  });
  it("확인하지 못하면 켜짐으로 보지 않는다", async () => {
    state.consent = "failed";
    expect(await gate()).toEqual({ ok: false, reason: "failed" });
    Object.assign(state, { consent: null, orgSwitch: "unknown" });
    expect(await gate()).toEqual({ ok: false, reason: "failed" });
  });
  it("동의를 거둔 회사는 켜기 문 · 한도를 읽지 못해도 consent_required", async () => {
    Object.assign(state, { cap: "throw", consent: "consent_required", orgSwitch: "unknown" });
    expect(await gate()).toEqual({ ok: false, reason: "consent_required" });
  });
  it("꺼진 회사는 한도를 읽지 못해도 ai_off(앞 단계의 이유가 먼저)", async () => {
    Object.assign(state, { cap: "throw", orgSwitch: "off" });
    expect(await gate()).toEqual({ ok: false, reason: "ai_off" });
  });
  it("동의를 읽지 못하면 다른 것이 막혀 있어도 failed", async () => {
    Object.assign(state, { cap: "zero", consent: "failed", orgSwitch: "off" });
    expect(await gate()).toEqual({ ok: false, reason: "failed" });
  });
  it("한도를 읽지 못하면 통과시키지 않는다(failed)", async () => {
    state.cap = "throw";
    expect(await gate()).toEqual({ ok: false, reason: "failed" });
    Object.assign(state, { cap: null, capOrg: -1 });
    expect(await gate()).toEqual({ ok: false, reason: "failed" });
  });
  it("플랫폼에 모델 키가 없으면 회사 설정을 읽기 전에 막는다(가짜 모델 모드는 통과)", async () => {
    state.key = false;
    expect(await gate()).toEqual({ ok: false, reason: "unavailable" });
    expect(state.seen).toEqual([]);
    state.fake = true;
    expect(await gate()).toEqual({ memory: true, ok: true });
  });
  it("회사가 유라 기억을 껐거나 설정을 읽지 못하면 기억 없이 답한다", async () => {
    state.memory = false;
    expect(await gate()).toEqual({ memory: false, ok: true });
    state.memory = null;
    expect(await gate()).toEqual({ memory: false, ok: true });
  });
});
