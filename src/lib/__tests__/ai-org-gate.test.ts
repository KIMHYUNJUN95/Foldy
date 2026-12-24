import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
import { isOrgGuestAiEnabled } from "@/lib/ai-yura/yura-server";
import { buildAssistDraft, buildAssistOverview } from "@/lib/guest-messages/ai-assist-server";
import { startCandidateRun } from "@/lib/guest-messages/reply-candidates-server";
import { AI_SETUP_CONSENT_KINDS } from "@/lib/ai/setup-model";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";

/** 살아 있는 동의 줄 — AI 로 보내려면 동의 기록이 있어야 한다(51a §12-4, 2026-12-24). */
const liveConsents = (...orgs: string[]) =>
  orgs.flatMap((organization_id) =>
    AI_SETUP_CONSENT_KINDS.map((kind) => ({ id: `${organization_id}-${kind}`, organization_id, kind, text_version: AI_CONSENT_VERSIONS[kind], signed_at: "2026-12-01T00:00:00Z", signed_by: null, revoked_at: null, revoked_by: null })),
  );

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = { id: "c1", organization_id: ORG, channel: "airbnb", can_reply: true, status: "open", reservation_id: null } as never;
const ROW = { organization_id: ORG, enabled: true, paused_at: null };

function make(settings: Record<string, unknown>[], consents: Record<string, unknown>[] = liveConsents(ORG)) {
  return createFakeSupabase(
    { ai_org_settings: settings, ai_consents: consents, organization_settings: [], organizations: [{ id: ORG, name: "Sunrise" }], guest_messages: [], guest_conversations: [] },
    { guest_reply_candidate_run_start_v2: () => ({ data: [{ outcome: "started", run_id: "r1" }], error: null }) },
  );
}

/** 꺼짐 · 멈춤 · 줄 없음(새 회사) — 셋 다 모델 · 한도 예약에 닿지 않는다. */
const OFF = [
  ["줄 없음", []],
  ["세팅 전", [{ ...ROW, enabled: false }]],
  ["멈춤", [{ ...ROW, paused_at: "2026-12-16T00:00:00Z" }]],
  ["다른 회사만 켜짐", [{ ...ROW, organization_id: "22222222-2222-4222-8222-222222222222" }]],
] as const;

describe("회사 AI 문이 닫히면", () => {
  beforeEach(() => {
    vi.stubEnv("GUEST_AI_FAKE", "1");
    vi.stubEnv("VOYAGE_API_KEY", "test");
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
  });
  it.each(OFF)("%s — 초안 · 비슷한 답장 · 밤 후보 · 유라가 모두 멈춘다", async (_name, settings) => {
    const fake = make([...settings]);
    const db = fake.client as never;
    expect(await buildAssistDraft(db, ORG, CONVERSATION, { userId: "u1", lang: "ko", canSeeCodes: false } as never)).toEqual({ ok: false, errorKey: "unavailable" });
    expect(await buildAssistOverview(db, ORG, CONVERSATION)).toEqual({ kind: "unavailable" });
    expect(await startCandidateRun(db, ORG, "u1")).toEqual({ ok: false, error: "unavailable" });
    expect(await isOrgGuestAiEnabled(db, ORG)).toBe(false);
    expect(fake.rpcCalls).toEqual([]);
  });
  it("켜져 있어도 동의 기록이 없으면 초안 · 밤 후보가 멈춘다 — 모델 · 한도 예약에 닿지 않는다(2026-12-24)", async () => {
    const fake = make([ROW], []);
    const db = fake.client as never;
    expect(await buildAssistDraft(db, ORG, CONVERSATION, { userId: "u1", lang: "ko", canSeeCodes: false } as never)).toMatchObject({ ok: false });
    expect(await startCandidateRun(db, ORG, "u1")).toEqual({ ok: false, error: "consent_required" });
    expect(fake.rpcCalls).toEqual([]);
  });
  it("켜진 회사는 지금처럼 지나간다", async () => {
    const db = make([ROW]).client as never;
    expect(await buildAssistDraft(db, ORG, CONVERSATION, { userId: "u1", lang: "ko", canSeeCodes: false } as never)).not.toEqual({ ok: false, errorKey: "unavailable" });
    expect(await buildAssistOverview(db, ORG, CONVERSATION)).toEqual({ kind: "none" });
    expect(await startCandidateRun(db, ORG, "u1")).toEqual({ ok: true, runId: "r1" });
    expect(await isOrgGuestAiEnabled(db, ORG)).toBe(true);
  });
});
