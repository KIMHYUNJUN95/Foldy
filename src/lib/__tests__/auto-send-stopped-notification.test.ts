// 자동 발송 멈춤 알림 원본(51d §5-7) — 회사 시간대 하루 하나 · 회사가 만든 주제 이름 · 회사 분리 · 받는 사람 없음.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
const enqueue = vi.hoisted(() => vi.fn());
const zone = vi.hoisted(() => ({ timezone: "America/New_York" }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: enqueue }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: async () => ({ timezone: zone.timezone }) }));

import { notifyAutoSendStopped, resetAutoSendStoppedMemo } from "@/lib/notifications/sources/auto-send-stopped";

const ORG = "org-1";
const NOW = new Date("2026-12-15T12:00:00Z");
const stop = (topic_key: string, at: string, organization_id = ORG, extra = {}) => ({ organization_id, topic_key, building_id: null, channel: null, mode: "confirm", auto_stopped_at: at, auto_stopped_reason: "low_match", ...extra });
let db: ReturnType<typeof createFakeSupabase>;
const setup = (policies: Array<Record<string, unknown>>) => {
  db = createFakeSupabase({
    ai_auto_policies: policies,
    knowledge_topics_custom: [
      { organization_id: "org-2", key: "c_pool", name: { ko: "남의 이름" } },
      { organization_id: ORG, key: "c_pool", name: { ko: "수영장", en: "Pool", ja: "" } },
    ],
    notification_sent_marks: [],
  });
};
const notify = (now = NOW) => notifyAutoSendStopped(db.client as never, ORG, now);
const payloads = () => enqueue.mock.calls.map(([, input]) => input.payload);

beforeEach(() => {
  resetAutoSendStoppedMemo();
  enqueue.mockReset();
  enqueue.mockResolvedValue({ status: "queued", failed: 0 });
});

describe("notifyAutoSendStopped", () => {
  it("날짜는 회사 시간대 — UTC 로 같은 날이어도 뉴욕 날짜가 다르면 따로", async () => {
    setup([stop("parking", "2026-12-15T03:00:00Z"), stop("wifi", "2026-12-15T08:00:00Z")]);
    await notify();
    expect(payloads()).toEqual([expect.objectContaining({ dayKey: "2026-12-14", topicKey: "parking", count: 1 }), expect.objectContaining({ dayKey: "2026-12-15", topicKey: "wifi", count: 1 })]);
    expect(db.tables.notification_sent_marks.map((row) => row.mark_key)).toEqual([`auto_send_stopped:${ORG}:2026-12-14`, `auto_send_stopped:${ORG}:2026-12-15`]);
  });

  it("회사가 만든 주제는 이 회사의 저장된 이름만 싣는다", async () => {
    setup([stop("c_pool", "2026-12-15T08:00:00Z")]);
    await notify();
    expect(payloads()[0]).toMatchObject({ topicKey: "c_pool", topicName: { ko: "수영장", en: "Pool" } });
  });

  it("다른 회사 · 건물별 줄 · 이틀 지난 멈춤은 알리지 않는다", async () => {
    setup([stop("wifi", "2026-12-15T08:00:00Z", "org-2"), stop("wifi", "2026-12-15T08:00:00Z", ORG, { building_id: "b1" }), stop("parking", "2026-12-13T11:59:00Z")]);
    await notify();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("받는 사람이 없으면 이 서버에선 다시 보지 않고, 보냄 표시도 남기지 않는다", async () => {
    enqueue.mockResolvedValue({ status: "skipped", reason: "no_recipients" });
    setup([stop("wifi", "2026-12-15T08:00:00Z")]);
    await notify();
    await notify();
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(db.tables.notification_sent_marks).toEqual([]);
  });
});
