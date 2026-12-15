import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import { TIER_CAPABILITIES } from "@/config/capabilities";

vi.mock("server-only", () => ({}));

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const CONV_A = "ac0c0000-0000-4000-8000-00000000000a";
const CONV_B = "ac0c0000-0000-4000-8000-00000000000b";
const KB_A = "cb000000-0000-4000-8000-00000000000a";
const KB_B = "cb000000-0000-4000-8000-00000000000b";

type FakeSession = {
  organization: { id: string };
  user: { id: string; preferredLanguage: string };
  capabilities: string[];
  supportMode: unknown;
};
let session: FakeSession | null;
let service: ReturnType<typeof createFakeSupabase>;

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: vi.fn(async () => session),
  hasOrganizationContext: (value: unknown) => Boolean(value),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => service.client }));

import { getConversationAiView, getEvidenceText } from "@/actions/guest-conversation-ai";

const recent = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

function setup(kbItems = true) {
  service = createFakeSupabase({
    guest_conversations: [
      { id: CONV_A, organization_id: ORG_A, ai_paused_until: "infinity", ai_paused_by: "u-boss" },
      { id: CONV_B, organization_id: ORG_B, ai_paused_until: null, ai_paused_by: null },
    ],
    guest_messages: [
      { id: "m1", organization_id: ORG_A, conversation_id: CONV_A, direction: "host", origin: "staff", author_user_id: "u-other", ai_run_id: null, sent_at: recent(5) },
    ],
    ai_org_settings: [],
    ai_runs: [],
    ai_handoffs: [{ id: "h1", organization_id: ORG_A, conversation_id: CONV_A, reason_code: "no_evidence", status: "open", created_at: recent(1) }],
    memberships: [
      { organization_id: ORG_A, user_id: "u-boss" },
      { organization_id: ORG_A, user_id: "u-other" },
    ],
    profiles: [
      { id: "u-boss", name: "대표" },
      { id: "u-other", name: "민지" },
    ],
    knowledge_topics_custom: [],
    knowledge_items: kbItems
      ? [
          { id: KB_A, organization_id: ORG_A, topic_key: "checkin_time", scope: "org", status: "approved" },
          { id: KB_B, organization_id: ORG_B, topic_key: "secret", scope: "org", status: "approved" },
        ]
      : [],
    knowledge_item_texts: [
      { item_id: KB_A, organization_id: ORG_A, lang: "en", body: "Check-in is from 3 pm.", machine_translated: false },
      { item_id: KB_B, organization_id: ORG_B, lang: "en", body: "B secret", machine_translated: false },
    ],
  });
}

function sessionFor(tier: "admin" | "manager" | "staff", extra: Partial<FakeSession> = {}): FakeSession {
  return { organization: { id: ORG_A }, user: { id: "u-me", preferredLanguage: "ko" }, capabilities: [...TIER_CAPABILITIES[tier]], supportMode: null, ...extra };
}

beforeEach(() => setup());

describe("getConversationAiView — 화면 상태 한 번에(읽기)", () => {
  it.each([
    ["어드민", () => sessionFor("admin"), true],
    ["매니저", () => sessionFor("manager"), true],
    ["보기만(답장 권한 없음)", () => ({ ...sessionFor("staff"), capabilities: ["guest_messages.view"] }), false],
    ["운영자(지원 보기)", () => sessionFor("admin", { supportMode: { kind: "support" } }), false],
  ] as const)("%s — canToggle 은 끄기/켜기 액션과 같은 판정", async (_label, make, canToggle) => {
    session = make();
    const result = await getConversationAiView(CONV_A);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.view.canToggle).toBe(canToggle);
    expect(result.view.supportView).toBe(_label.startsWith("운영자"));
    expect(result.view.paused).toBe(true);
    expect(result.view.pausedByName).toBe("대표");
    expect(result.view.humanActive).toEqual({ name: "민지" });
    expect(result.view.kbEmpty).toBe(false);
  });

  it("넘긴 일은 답할 권한이 있을 때만 싣는다", async () => {
    session = sessionFor("manager");
    const manager = await getConversationAiView(CONV_A);
    expect(manager.ok && manager.view.handoff).toEqual({ id: "h1", reasonCode: "no_evidence" });
    session = { ...sessionFor("staff"), capabilities: ["guest_messages.view"] };
    const viewer = await getConversationAiView(CONV_A);
    expect(viewer.ok && viewer.view.handoff).toBeNull();
  });

  it("스태프(메시지 보기 권한 없음)는 forbidden", async () => {
    session = sessionFor("staff");
    expect(await getConversationAiView(CONV_A)).toEqual({ ok: false, error: "forbidden" });
  });

  it("남의 회사 대화는 not_found · 로그인 없음 forbidden · 빈 지식베이스", async () => {
    session = sessionFor("admin");
    expect(await getConversationAiView(CONV_B)).toEqual({ ok: false, error: "not_found" });
    session = null;
    expect(await getConversationAiView(CONV_A)).toEqual({ ok: false, error: "forbidden" });
    setup(false);
    session = sessionFor("admin");
    const empty = await getConversationAiView(CONV_A);
    expect(empty.ok && empty.view.kbEmpty).toBe(true);
  });
});

describe("getEvidenceText — 근거 글", () => {
  it("이 회사 항목만 · 남의 회사 항목은 not_found", async () => {
    session = { ...sessionFor("staff"), capabilities: ["guest_messages.view"] };
    const mine = await getEvidenceText(KB_A);
    expect(mine).toEqual({ ok: true, item: { id: KB_A, topicKey: "checkin_time", scope: "org", inUse: true, lang: "en", body: "Check-in is from 3 pm." } });
    expect(await getEvidenceText(KB_B)).toEqual({ ok: false, error: "not_found" });
    expect(await getEvidenceText("bad")).toEqual({ ok: false, error: "invalid" });
  });

  it("초안 · 보관 항목은 「지금은 쓰지 않음」(inUse false) — 지워짐(not_found)과 구분", async () => {
    session = sessionFor("manager");
    for (const status of ["draft", "archived"]) {
      service.tables.knowledge_items[0].status = status;
      const result = await getEvidenceText(KB_A);
      expect(result.ok && result.item.inUse).toBe(false);
    }
  });

  it("운영자 지원 보기도 읽는다(E0 결정 4 — 읽기 전용)", async () => {
    session = sessionFor("admin", { supportMode: { kind: "support" } });
    expect((await getEvidenceText(KB_A)).ok).toBe(true);
  });
});

describe("getConversationAiView — 운영자 지원 보기도 회사 사람과 같은 읽기(E0 결정 4)", () => {
  it("근거 칩 · 빈 KB 안내 · 출처 표시 모두 그대로, 끄기 · 켜기만 못 함", async () => {
    service.tables.guest_messages.push({
      id: "m2", organization_id: ORG_A, conversation_id: CONV_A, direction: "host", origin: "ai_auto", author_user_id: null, ai_run_id: "r1", sent_at: recent(60),
    });
    service.tables.ai_runs.push({ id: "r1", organization_id: ORG_A, decision: "auto", kb_evidence: [{ id: KB_A, topicKey: "checkin_time", scope: "org" }] });
    session = sessionFor("admin");
    const staff = await getConversationAiView(CONV_A);
    expect(staff.ok && staff.view.provenance.find((row) => row.messageId === "m2")?.evidence).toHaveLength(1);
    setup(false);
    service.tables.guest_messages.push({
      id: "m2", organization_id: ORG_A, conversation_id: CONV_A, direction: "host", origin: "ai_auto", author_user_id: null, ai_run_id: "r1", sent_at: recent(60),
    });
    service.tables.ai_runs.push({ id: "r1", organization_id: ORG_A, decision: "auto", kb_evidence: [{ id: KB_A, topicKey: "checkin_time", scope: "org" }] });
    session = sessionFor("admin", { supportMode: { kind: "support" } });
    const support = await getConversationAiView(CONV_A);
    expect(support.ok).toBe(true);
    if (!support.ok) return;
    expect(support.view.kbEmpty).toBe(true);
    expect(support.view.canToggle).toBe(false);
    const row = support.view.provenance.find((item) => item.messageId === "m2");
    expect(row?.source).toBe("ai_auto");
    expect(row?.evidence).toHaveLength(1);
  });
});
