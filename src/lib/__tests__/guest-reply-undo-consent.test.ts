/** 지난 대화 동의를 거둔 회사 — 되돌리기가 승인한 답 · 건물 칸을 지우지 않는다(51a §12-4). DB 트리거 거절(55000)은 흉내, 진짜는 scripts/dev/ai-consent-revoke-role-sim.sql. */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
const info = vi.hoisted(() => ({ save: vi.fn(), building: null as unknown }));
const replies = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/guest-messages/guest-info-server", async (load) => ({
  ...(await load<object>()),
  loadBuildingGuestInfo: async () => info.building,
  saveBuildingGuestInfo: info.save,
}));
vi.mock("@/lib/guest-messages/saved-replies-server", async (load) => ({ ...(await load<object>()), createSavedReply: replies.create }));

import { emptyGuestInfo } from "@/lib/guest-messages/guest-info-model";
import { addSavedReplyCandidate, restoreDismissedCandidate, undoAddSavedReplyCandidate, undoGuestInfoCandidate } from "@/lib/guest-messages/reply-candidates-server";

const ORG = "11111111-1111-4111-8111-111111111111";
const applied = { ko: "11시", ja: "", en: "" };
let fake: ReturnType<typeof createFakeSupabase>;

/** 후보를 남은 것으로 돌리는 순간 DB 가 막는다(거둔 회사). 다른 갱신은 통과. */
function db(blocked: boolean) {
  const from = fake.client.from;
  return {
    ...fake.client,
    from(table: string) {
      const query = from(table);
      if (!blocked || table !== "guest_reply_candidates") return query;
      const update = query.update;
      query.update = (patch: Record<string, unknown>) => {
        if (patch.status !== "pending") return update(patch);
        const refuse: unknown = new Proxy({}, {
          get: (_target, key) => (key === "then" ? (resolve: (value: unknown) => unknown) => resolve({ data: null, error: { code: "55000" } }) : () => refuse),
        });
        return refuse as never;
      };
      return query;
    },
  } as never;
}

const candidate = (patch: Record<string, unknown>) => ({
  organization_id: ORG, title: {}, question: {}, bodies: {}, note: {}, options: [], evidence: [], ask_count: 0,
  decided_at: "2026-12-16T00:00:00Z", decided_by: "u1", result_saved_reply_id: null, applied_previous: null, ...patch,
});

describe("되돌리기 — 지난 대화 동의를 거둔 회사", () => {
  beforeEach(() => {
    info.save.mockReset().mockResolvedValue({ ok: true });
    replies.create.mockReset();
    info.building = { canonicalName: "B1", sharedAccess: [], guestInfo: { ...emptyGuestInfo(), checkOut: applied }, guestInfoUpdatedAt: "v1" };
    fake = createFakeSupabase({
      guest_reply_candidates: [
        candidate({ id: "reply", kind: "saved_reply", status: "added", result_saved_reply_id: "s1" }),
        candidate({ id: "info", kind: "guest_info", status: "added", property_name: "B1", field: "checkOut", applied_previous: { value: { ko: "", ja: "", en: "" }, applied } }),
        candidate({ id: "gone", kind: "saved_reply", status: "dismissed" }),
        candidate({ id: "new", kind: "saved_reply", status: "pending", decided_at: null, decided_by: null }),
      ],
      guest_message_saved_replies: [{ id: "s1", organization_id: ORG, created_at: "2026-12-16T00:00:00Z", updated_at: "2026-12-16T00:00:00Z" }],
    });
  });
  const row = (id: string) => fake.tables.guest_reply_candidates.find((item) => item.id === id);

  it("승인한 답은 지우지 않고 이유를 준다", async () => {
    expect(await undoAddSavedReplyCandidate(db(true), ORG, "reply")).toEqual({ ok: false, error: "consent_required" });
    expect(fake.tables.guest_message_saved_replies).toHaveLength(1);
    expect(row("reply")).toMatchObject({ status: "added", result_saved_reply_id: "s1" });
  });

  it("건물 칸도 그대로 두고 이유를 준다", async () => {
    expect(await undoGuestInfoCandidate(db(true), ORG, "info")).toEqual({ ok: false, error: "consent_required" });
    expect(info.save).not.toHaveBeenCalled();
  });

  it("뺀 후보도 되살리지 않는다", async () => {
    expect(await restoreDismissedCandidate(db(true), ORG, "gone", "saved_reply")).toEqual({ ok: false, error: "consent_required" });
  });

  it("추가 저장이 실패했는데 그 사이 거뒀으면 — 되돌릴 수 없는 후보는 지운다(추가됨으로 남지 않게)", async () => {
    replies.create.mockResolvedValue({ ok: false, error: "failed" });
    expect(await addSavedReplyCandidate(db(true), ORG, "u1", "new", { title: "a", bodies: { ko: "b", ja: "", en: "" } })).toEqual({ ok: false, error: "save_failed" });
    expect(row("new")).toBeUndefined();
  });

  it("거두지 않은 회사 — 예전처럼 되돌아가고, 건물 저장이 실패하면 「추가함」을 그대로 돌려놓는다", async () => {
    expect(await undoAddSavedReplyCandidate(db(false), ORG, "reply")).toMatchObject({ ok: true });
    expect(fake.tables.guest_message_saved_replies).toHaveLength(0);
    info.save.mockResolvedValue({ ok: false, error: "conflict" });
    expect(await undoGuestInfoCandidate(db(false), ORG, "info")).toEqual({ ok: false, error: "conflict" });
    expect(row("info")).toMatchObject({ status: "added", decided_by: "u1", applied_previous: { applied } });
  });
});
