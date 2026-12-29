// 「답변 필요」 알림(51a §10-19) — 기준 · 한 번만 · 실패하면 다시 · 꺼 두기.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
const enqueue = vi.hoisted(() => vi.fn());
vi.mock("@/lib/buildings/catalog", () => ({ getOrgBuildingCatalog: async () => ({ list: [{ id: "b1", canonicalName: "건물A" }], all: [{ id: "b1" }], byId: new Map() }) }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: enqueue }));

import { KB_GAP_CHECK_MS, notifyKbGaps, resetKbGapMemo } from "@/lib/notifications/sources/kb-gap";

const ORG = "org-1";
const NOW = new Date("2027-01-31T00:00:00Z");
let n = 0;
const ask = (topic: string, day: number, over = {}) => ({
  id: `r${++n}`, organization_id: ORG, guest_message_id: `m${n}`, conversation_id: `c${n}`, topic_key: topic, building_id: "b1", channel: null, body: null, reason_codes: ["no_evidence"],
  guest_sent_at: `2027-01-${day}T09:00:00+00:00`, gap_notified_at: null, gap_dismissed_at: null, ...over,
});
let db: ReturnType<typeof createFakeSupabase>;
const setup = (asks: Array<Record<string, unknown>>, settings = {}) => {
  db = createFakeSupabase({
    organizations: [{ id: ORG, timezone: "Asia/Tokyo", default_locale: "ko" }],
    ai_org_settings: [{ organization_id: ORG, languages: ["ko"], kb_gap_alert: true, kb_gap_alert_days: 7, kb_gap_alert_count: 3, ...settings }],
    ai_auto_replies: asks,
    knowledge_items: [],
    knowledge_topics_custom: [{ organization_id: ORG, key: "c_pool", name: { ko: "수영장" }, never_auto: false }],
    guest_conversations: [],
    reservations: [],
  });
};
const run = (minutes = 0) => notifyKbGaps(db.client as never, ORG, new Date(NOW.getTime() + minutes * 60_000));
const again = KB_GAP_CHECK_MS / 60_000;
const marked = () => db.tables.ai_auto_replies.filter((row) => row.gap_notified_at !== null).length;

beforeEach(() => {
  resetKbGapMemo();
  enqueue.mockReset();
  enqueue.mockResolvedValue({ status: "queued", failed: 0 });
});

describe("notifyKbGaps", () => {
  it("기준이 차면 여러 주제를 알림 하나로, 처리할 때까지 한 번만", async () => {
    setup([...[26, 27, 28].map((d) => ask("parking", d)), ...[25, 26, 27, 28].map((d) => ask("c_pool", d)), ask("laundry", 28)]);
    await run();
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0][1]).toMatchObject({ eventKey: "guest_ai.kb_gap", organizationId: ORG, payload: { topicKey: "c_pool", topicName: { ko: "수영장" }, count: 4, days: 7, topics: 2 } });
    expect(marked()).toBe(7);
    db.tables.ai_auto_replies.push(ask("parking", 30));
    await run(again);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });
  it("고객 글은 싣지 않는다", async () => {
    setup([26, 27, 28].map((d) => ask("parking", d)));
    await run();
    expect(Object.keys(enqueue.mock.calls[0][1].payload).sort()).toEqual(["count", "days", "topicKey", "topicName", "topics"]);
  });
  it("일부를 못 넣으면 표시하지 않고 바로 다음 바퀴에 같은 열쇠로 다시", async () => {
    setup([26, 27, 28].map((d) => ask("parking", d)));
    enqueue.mockResolvedValueOnce({ status: "queued", failed: 1 });
    await run();
    expect(marked()).toBe(0);
    await run(1);
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(enqueue.mock.calls[1][1].dedupeKey).toBe(enqueue.mock.calls[0][1].dedupeKey);
    expect(marked()).toBe(3);
  });
  it("앱 알림을 끈 회사도 채널로 나갔으니 표시한다 — 저장하지 못한 것은 표시하지 않는다", async () => {
    setup([26, 27, 28].map((d) => ask("parking", d)));
    enqueue.mockResolvedValueOnce({ status: "failed", reason: "insert_failed", failed: 2 });
    await run();
    expect(marked()).toBe(0);
    enqueue.mockResolvedValueOnce({ status: "skipped", reason: "suppressed" });
    await run(again);
    expect(marked()).toBe(3);
  });
  it("운영을 끝낸 건물과 제품이 정한 직원 전용 주제는 세지 않는다", async () => {
    setup([...[26, 27, 28].map((d) => ask("parking", d, { building_id: "closed" })), ...[26, 27, 28].map((d) => ask("early_checkin", d))]);
    await run();
    expect(enqueue).not.toHaveBeenCalled();
  });
  it("꺼 둔 회사 · 제외한 질문 · 기준 미달은 알리지 않는다", async () => {
    setup([26, 27, 28].map((d) => ask("parking", d)), { kb_gap_alert: false });
    await run();
    setup([26, 27, 28].map((d) => ask("parking", d, d === 28 ? { gap_dismissed_at: "2027-01-29T00:00:00Z" } : {})));
    await run(again);
    expect(enqueue).not.toHaveBeenCalled();
  });
});
