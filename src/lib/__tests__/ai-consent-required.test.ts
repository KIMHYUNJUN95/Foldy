import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
import { aiImportBlock, canSendOverseas, canUsePastConversations, overseasBlock, pastUseBlock, translationBlock } from "@/lib/ai/org-settings-server";
import { consentAllows, consentStates, importBlocker } from "@/lib/ai/setup-model";
import { AI_CONSENT_VERSIONS, type AiSetupConsentKind } from "@/lib/ai/setup-types";

/**
 * 「동의 기록이 있어야 AI 가 돈다」(51a §12-4, 2026-12-24) — 부르는 쪽마다 다섯 상태를 본다:
 * 기록 없음 · 지금 판 동의 · 옛 판 동의(살아 있음) · 거둠 · 읽기 실패. 번역(DeepL)만 예전 규칙 그대로다.
 */
const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
type Row = Record<string, unknown>;

const row = (kind: AiSetupConsentKind, over: Row = {}): Row => ({ id: `${kind}-${String(over.text_version ?? "now")}`, organization_id: ORG, kind, text_version: AI_CONSENT_VERSIONS[kind], signed_at: "2026-12-16T00:00:00Z", signed_by: null, revoked_at: null, revoked_by: null, ...over });
/** 한 종류의 네 상태. */
const CASES = {
  none: () => [] as Row[],
  current: (kind: AiSetupConsentKind) => [row(kind)],
  older: (kind: AiSetupConsentKind) => [row(kind, { text_version: "2020-01-01" })],
  withdrawn: (kind: AiSetupConsentKind) => [row(kind, { revoked_at: "2026-12-17T00:00:00Z" })],
};
type Case = keyof typeof CASES;
const CASE_NAMES = Object.keys(CASES) as Case[];
const consents = (overseas: Case, past: Case = "current") => [...CASES[overseas]("overseas_processing"), ...CASES[past]("past_conversation_use")];
const ON = { organization_id: ORG, enabled: true, paused_at: null, setup_completed_at: "2026-12-16T00:00:00Z" };

function db(consentRows: Row[], settings: Row[] = [ON]) {
  return createFakeSupabase({ ai_org_settings: settings, ai_consents: consentRows }).client as never;
}
/** 동의 표만 못 읽는 클라이언트. */
function broken(settings: Row[] = [ON]) {
  const real = createFakeSupabase({ ai_org_settings: settings, ai_consents: [] }).client;
  const bad = { select: () => bad, eq: async () => ({ data: null, error: { code: "57014" } }) };
  return { from: (table: string) => (table === "ai_consents" ? bad : real.from(table)) } as never;
}

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));

describe("판정 하나 — consentAllows", () => {
  const state = (name: Case) => consentStates(CASES[name]("overseas_processing") as never).overseas_processing;
  it.each([
    ["signed", [false, true, false, false]],
    ["live", [false, true, true, false]],
    ["not_withdrawn", [true, true, true, false]],
  ] as const)("%s — 기록 없음 · 지금 판 · 옛 판 · 거둠", (rule, expected) => {
    expect(CASE_NAMES.map((name) => consentAllows(state(name), rule))).toEqual(expected);
  });
});

describe("해외 AI 로 보내기 전 마지막 문", () => {
  it.each([
    ["none", "consent_required"],
    ["current", null],
    ["older", null],
    ["withdrawn", "consent_required"],
  ] as const)("%s → %s", async (name, expected) => {
    expect(await overseasBlock(db(consents(name)), ORG)).toBe(expected);
    expect(await canSendOverseas(db(consents(name)), ORG)).toBe(expected === null);
  });
  it("읽지 못하면 막고, 거뒀다고 말하지 않는다", async () => {
    expect(await overseasBlock(broken(), ORG)).toBe("failed");
    expect(await canSendOverseas(broken(), ORG)).toBe(false);
  });
  it("다른 회사의 동의로는 통과하지 않는다 · 지난 대화 동의는 보지 않는다", async () => {
    expect(await overseasBlock(db(consents("current").map((item) => ({ ...item, organization_id: OTHER }))), ORG)).toBe("consent_required");
    expect(await overseasBlock(db(consents("current", "none")), ORG)).toBeNull();
  });
});

describe("지난 대화로 새 일 하기", () => {
  it.each(CASE_NAMES.flatMap((overseas) => CASE_NAMES.map((past) => [overseas, past] as const)))("해외 처리 %s · 지난 대화 %s", async (overseas, past) => {
    const live = (name: Case) => name === "current" || name === "older";
    const expected = live(overseas) && live(past) ? null : "consent_required";
    expect(await pastUseBlock(db(consents(overseas, past)), ORG)).toBe(expected);
    expect(await canUsePastConversations(db(consents(overseas, past)), ORG)).toBe(expected === null);
  });
  it("지난 대화 동의가 없는 회사도 AI 자체는 쓴다(결정 7)", async () => {
    expect(await pastUseBlock(db(consents("current", "none")), ORG)).toBe("consent_required");
    expect(await canSendOverseas(db(consents("current", "none")), ORG)).toBe(true);
  });
  it("거둔 것이 멈춤보다 먼저 · 기록이 없거나 동의가 있으면 멈춤 · AI 를 켠 적 없는 회사는 꺼짐", async () => {
    const paused = [{ ...ON, paused_at: "2026-12-17T00:00:00Z" }];
    expect(await pastUseBlock(db(consents("withdrawn", "current"), paused), ORG)).toBe("consent_required");
    expect(await pastUseBlock(db(consents("none", "none"), paused), ORG)).toBe("ai_disabled");
    expect(await pastUseBlock(db(consents("none", "none"), []), ORG)).toBe("ai_disabled");
    expect(await pastUseBlock(db(consents("current"), paused), ORG)).toBe("ai_disabled");
  });
  it("읽지 못하면 던지고(화면), 조용한 문은 닫힌다", async () => {
    await expect(pastUseBlock(broken(), ORG)).rejects.toThrow(/consents read failed/);
    expect(await canUsePastConversations(broken(), ORG)).toBe(false);
  });
});

describe("사람이 누른 가져오기", () => {
  const states = (overseas: Case, past: Case = "current") => consentStates(consents(overseas, past) as never);
  it("Beds24 — 쓰는 회사는 살아 있는 해외 처리 동의가 있어야(옛 판도 됨), 지난 대화 동의는 안 본다", () => {
    expect(CASE_NAMES.map((name) => importBlocker("beds24", states(name, "none"), ON))).toEqual(["consent_required", null, null, "consent_required"]);
  });
  it("Beds24 — 세팅 중인 회사와 지난 대화 가져오기는 지금 판 동의 둘 다", () => {
    const setup = { enabled: false, paused_at: null, setup_completed_at: null };
    expect(CASE_NAMES.map((name) => importBlocker("beds24", states(name), setup))).toEqual(["consent_required", null, "consent_required", "consent_required"]);
    expect(CASE_NAMES.map((name) => importBlocker("past", states(name), ON))).toEqual(["consent_required", null, "consent_required", "consent_required"]);
    expect(importBlocker("past", states("current", "older"), ON)).toBe("consent_required");
  });
  it("거둔 것이 멈춤보다 먼저 — 기록이 없는 멈춘 회사에는 멈춤을 말한다", () => {
    const paused = { ...ON, paused_at: "2026-12-17T00:00:00Z" };
    expect(importBlocker("beds24", states("withdrawn"), paused)).toBe("consent_required");
    expect(importBlocker("beds24", states("none"), paused)).toBe("ai_disabled");
    expect(importBlocker("beds24", states("older"), paused)).toBe("ai_disabled");
  });
  it("DB 에서 읽은 판정도 같다 · 읽지 못하면 던진다", async () => {
    expect(await aiImportBlock(db(consents("none", "none")), ORG, "beds24")).toBe("consent_required");
    expect(await aiImportBlock(db(consents("older", "none")), ORG, "beds24")).toBeNull();
    await expect(aiImportBlock(broken(), ORG, "beds24")).rejects.toThrow(/consents read failed/);
  });
});

describe("번역(DeepL)은 예전 그대로 — 거둔 회사만 막는다", () => {
  it.each([
    ["none", null],
    ["current", null],
    ["older", null],
    ["withdrawn", "consent_required"],
  ] as const)("%s → %s", async (name, expected) => {
    expect(await translationBlock(db(consents(name)), ORG)).toBe(expected);
  });
  it("읽지 못하면 막고, 거뒀다고 말하지 않는다", async () => {
    expect(await translationBlock(broken(), ORG)).toBe("failed");
  });
});

describe("과거 질문 · 답 백필 스크립트도 같은 문을 쓴다", () => {
  // 스크립트는 맨 위에서 바로 실행돼 불러올 수 없다 — 판정을 따로 만들지 않고 서버와 같은 함수를 부르는지만 본다.
  const source = readFileSync(join(process.cwd(), "scripts/dev/guest-reply-pairs-backfill.ts"), "utf8");
  it("동의 기록이 없는 회사를 통과시키던 옛 규칙(거둔 회사만 막기)을 쓰지 않는다", () => {
    expect(source).not.toContain("ai_consent_withdrawn");
    expect(source).toContain("canUsePastConversations(db, organizationId)");
  });
});

