import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
import { canUsePastConversations, isOrgAiOn, loadAiConsents, loadDraftProfile, readOrgAiSwitch } from "@/lib/ai/org-settings-server";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";

function db(settings: Record<string, unknown>[], consents: Record<string, unknown>[] = []) {
  return createFakeSupabase({ ai_org_settings: settings, ai_consents: consents }).client as never;
}
/** 읽기가 앞의 n 번 실패하는 클라이언트. */
function flaky(failures: number) {
  let calls = 0;
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => (++calls <= failures ? { data: null, error: { code: "57014" } } : { data: { enabled: true, paused_at: null }, error: null }),
  };
  return { client: { from: () => query } as never, calls: () => calls };
}

describe("회사 AI 켜기 문", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));
  it("켜져 있고 멈추지 않은 그 회사만 on", async () => {
    const client = db([{ organization_id: ORG_A, enabled: true, paused_at: null }]);
    expect(await readOrgAiSwitch(client, ORG_A)).toBe("on");
    expect(await readOrgAiSwitch(client, ORG_B)).toBe("off");
    expect(await readOrgAiSwitch(db([{ organization_id: ORG_A, enabled: true, paused_at: "2026-12-16T00:00:00Z" }]), ORG_A)).toBe("off");
    expect(await readOrgAiSwitch(db([{ organization_id: ORG_A, enabled: false, paused_at: null }]), ORG_A)).toBe("off");
  });
  it("읽기가 한 번 실패하면 다시 읽고, 두 번 실패하면 unknown — 켜짐으로 보지 않는다", async () => {
    const once = flaky(1);
    expect(await isOrgAiOn(once.client, ORG_A)).toBe(true);
    const twice = flaky(2);
    expect(await readOrgAiSwitch(twice.client, ORG_A)).toBe("unknown");
    expect(twice.calls()).toBe(2);
  });
});

describe("동의 읽기", () => {
  it("지금 판 · 거두지 않은 · 그 회사 동의만 유효", async () => {
    const consent = (org: string, kind: keyof typeof AI_CONSENT_VERSIONS, over: Record<string, unknown> = {}) => ({ id: `${org}${kind}`, organization_id: org, kind, text_version: AI_CONSENT_VERSIONS[kind], signed_at: "2026-12-16T00:00:00Z", signed_by: null, revoked_at: null, ...over });
    const client = db([], [consent(ORG_A, "overseas_processing"), consent(ORG_A, "past_conversation_use", { revoked_at: "2026-12-16T01:00:00Z" }), consent(ORG_B, "past_conversation_use")]);
    const a = await loadAiConsents(client, ORG_A);
    expect([a.overseas_processing.signed, a.past_conversation_use.signed]).toEqual([true, false]);
  });
});

describe("지난 대화를 써도 되는 회사", () => {
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
  const on = { organization_id: ORG_A, enabled: true, paused_at: null };
  const past = (over: Record<string, unknown> = {}) => ({ id: "p", organization_id: ORG_A, kind: "past_conversation_use", text_version: AI_CONSENT_VERSIONS.past_conversation_use, signed_at: "2026-12-16T00:00:00Z", signed_by: null, revoked_at: null, revoked_by: null, ...over });
  const revoked = past({ revoked_at: "2026-12-17T00:00:00Z" });

  const overseas = past({ id: "o", kind: "overseas_processing", text_version: AI_CONSENT_VERSIONS.overseas_processing });

  it("동의 기록이 없는 켜진 회사는 안 됨(2026-12-24), 거둔 회사도 안 됨, 다시 동의하면 됨", async () => {
    expect(await canUsePastConversations(db([on]), ORG_A)).toBe(false);
    expect(await canUsePastConversations(db([on], [overseas]), ORG_A)).toBe(false);
    expect(await canUsePastConversations(db([on], [overseas, past()]), ORG_A)).toBe(true);
    expect(await canUsePastConversations(db([on], [overseas, revoked]), ORG_A)).toBe(false);
    expect(await canUsePastConversations(db([on], [overseas, revoked, past({ id: "p2" })]), ORG_A)).toBe(true);
  });
  it("다른 회사의 동의 · 거둠은 상관없다 · 멈춘 회사는 안 됨", async () => {
    expect(await canUsePastConversations(db([on], [overseas, past(), { ...revoked, organization_id: ORG_B }]), ORG_A)).toBe(true);
    expect(await canUsePastConversations(db([on], [overseas, { ...past(), organization_id: ORG_B }]), ORG_A)).toBe(false);
    expect(await canUsePastConversations(db([{ ...on, paused_at: "2026-12-17T00:00:00Z" }], [overseas, past()]), ORG_A)).toBe(false);
  });
  it("동의를 읽지 못하면 안 쓴다", async () => {
    const settings = { select: () => settings, eq: () => settings, maybeSingle: async () => ({ data: { enabled: true, paused_at: null }, error: null }) };
    const broken = { select: () => broken, eq: async () => ({ data: null, error: { code: "57014" } }) };
    expect(await canUsePastConversations({ from: (table: string) => (table === "ai_consents" ? broken : settings) } as never, ORG_A)).toBe(false);
  });
});

describe("초안에 넣는 회사 말투", () => {
  const row = { organization_id: ORG_A, guest_display_name: null, tone: "polite", emoji: false, languages: ["ko"], signature: {}, profile_saved_at: null };
  it("회사가 저장한 적 없으면 null(기본값 tone=polite 는 정한 게 아님)", async () => {
    expect(await loadDraftProfile(db([row]), ORG_A)).toBeNull();
    expect(await loadDraftProfile(db([]), ORG_A)).toBeNull();
  });
  it("저장했으면 돌려준다", async () => {
    expect(await loadDraftProfile(db([{ ...row, guest_display_name: "Sunrise", profile_saved_at: "2026-12-16T00:00:00Z" }]), ORG_A)).toMatchObject({ guestDisplayName: "Sunrise", tone: "polite" });
  });
});
