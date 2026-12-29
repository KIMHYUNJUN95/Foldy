// 「답변 필요」 서버 액션(51a §10-19) — 권한 · 회사 분리 · 승인과 되돌리기 · 제외 · 예약 전 문의 · 가리기. 글은 모두 지어낸 것.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const B1 = "b1000000-0000-4000-8000-000000000001";
const B2 = "b2000000-0000-4000-8000-000000000002";
const ITEM = "e1000000-0000-4000-8000-000000000001";
const id = (n: number, kind = "a") => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const state = vi.hoisted(() => ({ session: null as unknown, db: null as unknown }));
const deepl = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => state.session, hasOrganizationContext: () => true }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => (state.db as { client: unknown }).client }));
vi.mock("@/lib/activity-log", () => ({ logActivityAfterResponse: vi.fn(async () => undefined) }));
vi.mock("@/lib/buildings/catalog", () => {
  const list = [{ id: "b1000000-0000-4000-8000-000000000001", canonicalName: "건물A" }, { id: "b2000000-0000-4000-8000-000000000002", canonicalName: "건물B" }];
  return { getOrgBuildingCatalog: async () => ({ list, all: list, byId: new Map(list.map((each) => [each.id, each])) }), getOrgBuildingNames: async () => ({}) };
});
vi.mock("@/lib/guest-messages/guest-info-server", () => ({ loadBuildingGuestInfos: async () => [{ canonicalName: "건물A", guestInfo: { wifiName: "DemoNet-5G", wifiPassword: "maple4477" }, sharedAccess: [] }] }));
vi.mock("@/lib/review-translate", async (original) => ({ ...(await original<object>()), createTranslationBudget: () => ({}), deeplTranslate: deepl }));

import {
  approveKnowledgeGap,
  dismissKnowledgeGap,
  listExcludedKnowledgeGaps,
  listKnowledgeGapQuestions,
  listKnowledgeGaps,
  restoreKnowledgeGap,
  saveKnowledgeGapAlert,
  translateKnowledgeGapQuestions,
  undoApproveKnowledgeGap,
} from "@/actions/knowledge-gaps";

const VIEW = "guest_messages.view";
const REPLY = "guest_messages.reply";
const MANAGE = "guest_messages.manage";
const as = (capabilities: string[], supportMode: unknown = null) => (state.session = { organization: { id: ORG }, user: { id: "u1", name: "직원", preferredLanguage: "ko" }, capabilities, supportMode });
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

type Row = Record<string, unknown>;
const ask = (n: number, over: Row = {}): Row => ({
  id: id(n, "c"), organization_id: ORG, guest_message_id: id(n), conversation_id: id(n, "d"), topic_key: "parking", building_id: B1, channel: "airbnb",
  body: null, reason_codes: ["no_answer"], guest_sent_at: daysAgo(n), gap_notified_at: null, gap_dismissed_at: null, gap_dismissed_by: null, ...over,
});
const knowledge = (over: Row = {}): Row => ({
  id: ITEM, organization_id: ORG, scope: "building", building_id: B1, room_id: null, topic_key: "parking", status: "approved", audience: "booked", source: "manual", source_ref: null,
  valid_from: null, valid_until: null, version: 1, approved_at: daysAgo(40), created_at: daysAgo(40), updated_at: daysAgo(40), ...over,
});

let tables: Record<string, Row[]>;
function seed(asks: Row[], items: Row[] = [], reservationStatus = "confirmed") {
  const conversations = asks.map((row) => ({ id: row.conversation_id, organization_id: row.organization_id, reservation_id: id(1, "f") }));
  const db = createFakeSupabase(
    {
      organizations: [{ id: ORG, timezone: "Asia/Tokyo", default_locale: "ko" }],
      ai_org_settings: [{ organization_id: ORG, languages: ["ko", "ja", "en"], kb_gap_alert: true, kb_gap_alert_days: 7, kb_gap_alert_count: 3 }],
      ai_auto_replies: asks,
      knowledge_items: items,
      knowledge_item_texts: items.map((each) => ({ id: `${each.id}-ko`, organization_id: ORG, item_id: each.id, lang: "ko", body: "주차장은 없어요.", machine_translated: false })),
      knowledge_topics_custom: [],
      knowledge_candidates: [],
      guest_conversations: conversations,
      reservations: [{ id: id(1, "f"), organization_id: ORG, status: "confirmed", raw_payload: { status: reservationStatus }, raw_status: reservationStatus }],
      guest_messages: asks.flatMap((row) => [
        { id: row.guest_message_id, organization_id: row.organization_id, conversation_id: row.conversation_id, direction: "guest", origin: null, body: "차를 댈 곳이 있나요?", body_lang: "ko", sent_at: row.guest_sent_at },
        { id: `${row.guest_message_id}-r`, organization_id: row.organization_id, conversation_id: row.conversation_id, direction: "host", origin: "staff", body: "옆 건물 주차장을 쓰세요. 와이파이는 maple4477 입니다.", body_lang: "ko", sent_at: new Date(Date.parse(String(row.guest_sent_at)) + 60_000).toISOString() },
      ]),
      properties: [], rooms: [], access_codes: [], ai_runs: [], translation_usage: [], guest_message_translations: [],
    },
    {
      ai_kb_usage_counts: () => ({ data: [], error: null }),
      mask_access_codes: (args) => ({ data: args.p_texts, error: null }),
      // 실제 함수처럼 새 항목을 지우고 후보를 대기로.
      ai_kb_undo_approve: (args, all) => {
        all.knowledge_items = all.knowledge_items.filter((each) => each.id !== args.p_item_id);
        for (const each of all.knowledge_candidates) if ((args.p_candidate_ids as unknown[]).includes(each.id)) Object.assign(each, { status: "pending", item_id: null });
        return { data: [{ status: "ok", restored_item_id: null }], error: null };
      },
    },
  );
  state.db = db;
  tables = db.tables;
}
const list = async () => {
  const res = await listKnowledgeGaps();
  if (!res.ok) throw new Error(res.error);
  return res.gaps;
};

beforeEach(() => {
  as([VIEW, REPLY, MANAGE]);
  deepl.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("권한 · 회사 분리", () => {
  it("보기만 있으면 읽기만, 지원 보기는 쓰지 못하고, 알림 설정은 관리 권한만", async () => {
    seed([ask(1)]);
    as([VIEW]);
    expect((await list()).canManageAlert).toBe(false);
    expect(await dismissKnowledgeGap({ topicKey: "parking", buildingIds: [B1], days: 30, until: daysAgo(0) })).toEqual({ ok: false, error: "forbidden" });
    as([VIEW, REPLY]);
    expect(await saveKnowledgeGapAlert({ enabled: false, days: 7, count: 3 })).toEqual({ ok: false, error: "forbidden" });
    as([VIEW, REPLY, MANAGE], { grantId: "g" });
    expect((await list()).groups).toHaveLength(1);
    expect(await approveKnowledgeGap({ topicKey: "parking", buildingId: B1, text: { lang: "ko", body: "글" }, replaces: null })).toEqual({ ok: false, error: "forbidden" });
    as([]);
    expect(await listKnowledgeGaps()).toEqual({ ok: false, error: "forbidden" });
  });
  it("다른 회사 질문은 읽지도 바꾸지도 않는다", async () => {
    seed([ask(1, { organization_id: ORG_B })]);
    expect((await list()).groups).toEqual([]);
    expect(await dismissKnowledgeGap({ topicKey: "parking", buildingIds: [B1], days: 30, until: daysAgo(0) })).toMatchObject({ ok: false });
    expect(await translateKnowledgeGapQuestions([id(1)], true)).toEqual({ ok: true, translations: {} });
    expect(tables.ai_auto_replies[0].gap_dismissed_at).toBeNull();
  });
});

describe("승인", () => {
  it("승인하면 그 건물 질문이 끝나고, 되돌리면 다시 나오며 검토 목록에 남는 것이 없다", async () => {
    seed([ask(1), ask(2, { building_id: B2 })]);
    const res = await approveKnowledgeGap({ topicKey: "parking", buildingId: B1, text: { lang: "ko", body: "옆 건물 주차장을 쓰세요." }, replaces: null });
    expect(res).toMatchObject({ ok: true, undo: { itemId: expect.any(String) } });
    expect(tables.knowledge_items[0]).toMatchObject({ topic_key: "parking", building_id: B1, scope: "building", status: "approved" });
    expect((await list()).groups.map((group) => group.buildingId)).toEqual([B2]);
    if (!res.ok || !res.undo) throw new Error("undo");
    // 가짜 DB 의 항목 번호는 uuid 가 아니다 — 진짜 모양으로 바꿔 되돌린다.
    tables.knowledge_items[0].id = ITEM;
    expect(await undoApproveKnowledgeGap({ ...res.undo, itemId: ITEM })).toEqual({ ok: true });
    expect(tables.knowledge_candidates).toEqual([]);
    expect((await list()).groups).toHaveLength(2);
  });
  it("승인이 막히면 후보를 남기지 않는다", async () => {
    seed([ask(1)], [knowledge()]);
    expect(await approveKnowledgeGap({ topicKey: "parking", buildingId: B1, text: { lang: "ko", body: "새 글" }, replaces: null })).toMatchObject({ ok: false, error: "conflict" });
    expect(tables.knowledge_candidates).toEqual([]);
  });
  it("보완은 지금 답을 어제로 끝내고 바꾼다 — 본 뒤에 바뀐 답이면 멈춘다", async () => {
    seed([ask(1)], [knowledge()]);
    expect((await list()).groups[0]).toMatchObject({ kind: "partial", currentItemId: ITEM });
    const input = { topicKey: "parking", buildingId: B1, text: { lang: "ko", body: "옆 건물 주차장을 쓰세요." } };
    expect(await approveKnowledgeGap({ ...input, replaces: { itemId: ITEM, version: 9 } })).toEqual({ ok: false, error: "stale" });
    expect(await approveKnowledgeGap({ ...input, buildingId: B2, replaces: { itemId: ITEM, version: 1 } })).toEqual({ ok: false, error: "invalid" });
    expect(await approveKnowledgeGap({ ...input, replaces: { itemId: ITEM, version: 1 } })).toMatchObject({ ok: true, undo: expect.any(Object) });
    expect(tables.knowledge_items.find((each) => each.id === ITEM)?.valid_until).not.toBeNull();
    expect((await list()).groups).toEqual([]);
  });
  it("오늘 시작한 답은 그 자리에서 고치고, 고친 때로 질문이 끝난다", async () => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date());
    seed([ask(0, { guest_sent_at: new Date(Date.now() - 1_000).toISOString() })], [knowledge({ valid_from: today, approved_at: new Date(Date.now() - 60_000).toISOString() })]);
    expect((await list()).groups).toHaveLength(1);
    expect(await approveKnowledgeGap({ topicKey: "parking", buildingId: B1, text: { lang: "ko", body: "옆 건물 주차장을 쓰세요." }, replaces: { itemId: ITEM, version: 1 } })).toMatchObject({ ok: true, undo: null });
    expect(tables.knowledge_items).toHaveLength(1);
    expect((await list()).groups).toEqual([]);
  });
});

describe("예약 전 문의", () => {
  it("예약 고객용 답이 이미 있으면 보완할 것으로 남기지 않는다 — 답이 없으면 남긴다", async () => {
    seed([ask(1)], [knowledge()], "inquiry");
    expect((await list()).groups).toEqual([]);
    seed([ask(1)], [], "inquiry");
    expect((await list()).groups).toHaveLength(1);
    seed([ask(1)], [knowledge({ audience: "inquiry" })], "inquiry");
    expect((await list()).groups).toHaveLength(1);
  });
});

describe("제외", () => {
  it("본 기간 · 본 질문까지만 빼고, 한 번에 뺀 만큼 되돌린다", async () => {
    seed([ask(1), ask(3), ask(20), ask(3, { id: id(30, "c"), guest_message_id: id(30), conversation_id: id(30, "d"), building_id: B2 })]);
    const until = String(tables.ai_auto_replies[1].guest_sent_at);
    const res = await dismissKnowledgeGap({ topicKey: "parking", buildingIds: [B1], days: 7, until });
    expect(res).toMatchObject({ ok: true, count: 1 });
    expect(tables.ai_auto_replies.map((row) => row.gap_dismissed_at !== null)).toEqual([false, true, false, false]);
    const excluded = await listExcludedKnowledgeGaps();
    expect(excluded).toMatchObject({ ok: true, excluded: [{ topicKey: "parking", buildingIds: [B1], count: 1, question: "차를 댈 곳이 있나요?" }] });
    if (!res.ok) throw new Error();
    expect(await restoreKnowledgeGap({ topicKey: "parking", dismissedAt: res.dismissedAt })).toEqual({ ok: true });
    expect(tables.ai_auto_replies.every((row) => row.gap_dismissed_at === null)).toBe(true);
    expect(await restoreKnowledgeGap({ topicKey: "parking", dismissedAt: res.dismissedAt })).toEqual({ ok: false, error: "already_decided" });
  });
  it("모양이 틀린 입력은 받지 않는다", async () => {
    seed([ask(1)]);
    for (const bad of [{ topicKey: "X!" }, { buildingIds: [] }, { buildingIds: ["x"] }, { days: 8 }, { until: "now" }])
      expect(await dismissKnowledgeGap({ topicKey: "parking", buildingIds: [B1], days: 30, until: daysAgo(0), ...bad })).toEqual({ ok: false, error: "invalid" });
  });
});

describe("질문과 답장", () => {
  it("직원 답장의 와이파이 값은 가리고, 고른 건물 것만 준다", async () => {
    seed([ask(1), ask(2, { building_id: B2 })]);
    const res = await listKnowledgeGapQuestions({ topicKey: "parking", buildingIds: [B1], days: 30 });
    if (!res.ok) throw new Error(res.error);
    expect(res.exchanges).toHaveLength(1);
    expect(res.exchanges[0].question).toBe("차를 댈 곳이 있나요?");
    expect(res.exchanges[0].reply).toContain("옆 건물 주차장");
    expect(JSON.stringify(res)).not.toContain("maple4477");
  });
  it("보는 사람 언어인 글은 번역하지 않고, 한도에 막히면 원문으로 둔다", async () => {
    seed([ask(1)]);
    expect(await translateKnowledgeGapQuestions([id(1)], true)).toEqual({ ok: true, translations: {} });
    expect(deepl).not.toHaveBeenCalled();
    for (const row of tables.guest_messages) Object.assign(row, { body: "Is there a parking spot near the building?", body_lang: "en" });
    deepl.mockResolvedValue({ status: "skipped", reason: "budget_exhausted" });
    expect(await translateKnowledgeGapQuestions([id(1)], true)).toEqual({ ok: true, translations: {} });
    expect(deepl).toHaveBeenCalled();
  });
});

it("알림 설정 — 고를 수 있는 값만 저장", async () => {
  seed([]);
  expect(await saveKnowledgeGapAlert({ enabled: true, days: 14, count: 5 })).toEqual({ ok: true, alert: { enabled: true, days: 14, count: 5 } });
  expect(tables.ai_org_settings[0]).toMatchObject({ kb_gap_alert_days: 14, kb_gap_alert_count: 5, languages: ["ko", "ja", "en"] });
  expect(await saveKnowledgeGapAlert({ enabled: true, days: 8, count: 5 })).toEqual({ ok: false, error: "invalid" });
});
