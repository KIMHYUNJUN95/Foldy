import { describe, expect, it, vi } from "vitest";
import {
  buildingsOf,
  clearNewMessageFlag,
  closedIdsOfSendAndClose,
  countText,
  detailItemState,
  durationText,
  autoCloseToastText,
  bandShowsSendFailure,
  sendAndCloseToast,
  seenKey,
  initialSelection,
  markSeenOnce,
  waitUnlessAborted,
  optimisticClaim,
  reasonLabel,
  replaceItem,
  sectionsOf,
  timerLine,
} from "@/components/handoffs/handoff-view";
import { getDictionary, locales } from "@/lib/i18n";
import type { HandoffItem, HandoffQueue } from "@/lib/ai-handoffs/types";

const NOW = new Date("2026-12-14T06:00:00.000Z"); // 도쿄 15:00

function item(over: Partial<HandoffItem> = {}): HandoffItem {
  return {
    id: "h1",
    group: "unclaimed",
    status: "open",
    sourceProduct: "guest_message",
    sourceType: "guest_conversation",
    sourceId: "c1",
    reasonCode: "no_evidence",
    severity: "urgent",
    count: 1,
    conversationId: "c1",
    guestName: "Emma",
    channel: "airbnb",
    guestLanguage: "en",
    checkInDate: null,
    checkOutDate: null,
    roomLabel: "301",
    reservationId: null,
    buildingId: "b1",
    buildingKey: "k1",
    buildingCanonicalName: "B",
    dueAt: "2026-12-14T06:10:00.000Z",
    overdue: false,
    nextEscalationAt: null,
    assignedTo: null,
    assignedToName: null,
    assignedToMe: false,
    claimedAt: null,
    hasNewGuestMessage: false,
    lastGuestMessageAt: null,
    note: null,
    closeReason: null,
    resolvedAt: null,
    resolvedByName: null,
    undoable: false,
    suggestSaveAsKb: true,
    createdAt: "2026-12-14T05:55:00.000Z",
    updatedAt: "2026-12-14T05:55:00.000Z",
    ...over,
  };
}

function queue(items: HandoffItem[]): HandoffQueue {
  const by = (g: HandoffItem["group"]) => items.filter((i) => i.group === g);
  return {
    unclaimed: by("unclaimed"),
    mine: by("mine"),
    others: by("others"),
    done: by("done"),
    counts: { unclaimed: by("unclaimed").length, mine: by("mine").length, others: by("others").length, done: by("done").length, overdue: 0 },
    serverNow: NOW.toISOString(),
  };
}

const ko = getDictionary("ko").handoffs;
const en = getDictionary("en").handoffs;

describe("handoff view", () => {
  it("copy exists in all three languages with the same keys", () => {
    const keys = Object.keys(getDictionary("ko").handoffs).sort();
    for (const locale of locales) {
      expect(Object.keys(getDictionary(locale).handoffs).sort()).toEqual(keys);
      expect(getDictionary(locale).navigation).toBeDefined();
    }
    expect(ko.title).toBe("넘긴 일");
    expect(getDictionary("ja").handoffs.title).toBe("引き継ぎ");
    expect(en.title).toBe("Handoffs");
  });

  it("formats durations", () => {
    expect(durationText(12, ko)).toBe("12분");
    expect(durationText(60, ko)).toBe("1시간");
    expect(durationText(65, en)).toBe("1 h 5 min");
  });

  it("unknown reason codes fall back instead of breaking", () => {
    expect(reasonLabel("no_evidence", ko)).toBe("근거 없음");
    expect(reasonLabel("brand_new_code", ko)).toBe(ko.reasons.other);
  });

  it("unclaimed: next escalation, then due time, then overdue in red", () => {
    expect(timerLine(item({ nextEscalationAt: "2026-12-14T06:04:00.000Z" }), NOW, "ko", ko)).toEqual({ text: "4분 뒤 다음 사람에게", late: false });
    const due = timerLine(item(), NOW, "ko", ko);
    expect(due.late).toBe(false);
    expect(due.text).toContain("까지 처리");
    expect(timerLine(item({ dueAt: "2026-12-14T05:48:00.000Z", overdue: true }), NOW, "ko", ko)).toEqual({ text: "기한 지남 · 12분", late: true });
  });

  it("mine and others", () => {
    expect(timerLine(item({ group: "mine", dueAt: "2026-12-14T05:55:00.000Z", overdue: true }), NOW, "ko", ko)).toEqual({
      text: "기한 지남 · 5분",
      late: true,
    });
    const other = timerLine(item({ group: "others", assignedToName: "Kim" }), NOW, "en", en);
    expect(other.late).toBe(false);
    expect(other.text.startsWith("Kim · due")).toBe(true);
  });

  it("overdue wording is the same everywhere — 「기한 지남 · N」, hours past 60 min", () => {
    const late = { dueAt: "2026-12-14T04:15:00.000Z", overdue: true };
    expect(timerLine(item({ group: "others", assignedToName: "최지우", ...late }), NOW, "ko", ko)).toEqual({
      text: "최지우 · 기한 지남 · 1시간 45분",
      late: true,
    });
    expect(timerLine(item(late), NOW, "en", en).text).toBe("Overdue · 1 h 45 min");
    expect(timerLine(item(late), NOW, "ja", getDictionary("ja").handoffs).text.startsWith("期限超過 · ")).toBe(true);
  });

  it("done shows close reason and who", () => {
    expect(
      timerLine(item({ group: "done", status: "resolved", closeReason: "inbox_reply", resolvedByName: "Lee" }), NOW, "ko", ko).text,
    ).toBe("메시지함에서 답함 · Lee");
  });

  it("filters, buildings and selection", () => {
    const q = queue([item(), item({ id: "h2", group: "mine", buildingKey: "k2", buildingCanonicalName: "A" })]);
    expect(sectionsOf(q, { source: "", building: "k2" }).unclaimed).toHaveLength(0);
    expect(sectionsOf(q, { source: "", building: "k2" }).mine).toHaveLength(1);
    expect(buildingsOf(q).map((b) => b.key)).toEqual(["k2", "k1"]);
    expect(initialSelection(q, null)).toBe("h2");
    expect(initialSelection(q, "h1")).toBe("h1");
    expect(initialSelection(q, "missing")).toBe("h2");
  });

  it("replaceItem moves a row between groups and recounts", () => {
    const q = queue([item()]);
    const next = replaceItem(q, optimisticClaim(q.unclaimed[0], "Me"));
    expect(next.unclaimed).toHaveLength(0);
    expect(next.mine[0].assignedToName).toBe("Me");
    expect(next.counts).toMatchObject({ unclaimed: 0, mine: 1 });
  });

  it("count wording — singular key for 1, plural otherwise (결정 5)", () => {
    expect(countText(1, en)).toBe("1 time");
    expect(countText(3, en)).toBe("3 times");
    expect(countText(3, ko)).toBe("3번");
    expect(countText(2, getDictionary("ja").handoffs)).toBe("2回");
  });

  it("send-and-close toast — undo only when I closed it; taken over / closed elsewhere just say it was sent", () => {
    expect(sendAndCloseToast({ closed: true, sendEnabled: true }, ko)).toEqual({ message: "보내고 닫았어요", undo: true });
    expect(sendAndCloseToast({ closed: false, sendEnabled: true, reason: "taken_over" }, ko)).toEqual({
      message: "보냈어요 · 다른 사람이 맡아서 닫지 않았어요",
      undo: false,
    });
    expect(sendAndCloseToast({ closed: false, sendEnabled: true, reason: "closed_elsewhere" }, en).undo).toBe(false);
    expect(sendAndCloseToast({ closed: false, sendEnabled: true, reason: "closed_elsewhere" }, en).message).toBe("Sent · Someone else already closed it");
    // 보내기 꺼짐 — 저장만 된 걸 가리지 않는다.
    expect(sendAndCloseToast({ closed: true, sendEnabled: false }, ko).message).toContain("저장했어요");
    expect(sendAndCloseToast({ closed: false, sendEnabled: false, reason: "taken_over" }, ko).message).toContain("저장했어요");
    expect(autoCloseToastText(false, ko)).toContain("저장했어요");
    expect(autoCloseToastText(true, ko)).toBe(ko.autoClosedToast);
  });

  it("band 「send failed」 only for real send failures, not validation blocks", () => {
    expect(bandShowsSendFailure("failed")).toBe(true);
    for (const key of ["assist_placeholder", "too_long", "photo_type", "booking_not_sendable", "translation_budget"]) {
      expect(bandShowsSendFailure(key)).toBe(false);
    }
  });

  it("seen dot — key changes when the guest writes again; clearing keeps newer fields", () => {
    const a = item({ id: "h1", group: "mine", assignedToMe: true, hasNewGuestMessage: true, lastGuestMessageAt: "2026-12-14T05:00:00.000Z" });
    expect(seenKey(a)).not.toBe(seenKey({ ...a, lastGuestMessageAt: "2026-12-14T05:10:00.000Z" }));
    // 점 끄기 응답이 오기 전에 일이 닫혔다 — 닫힌 상태를 덮지 않고 점만 끈다.
    const closed = { ...a, group: "done" as const, status: "resolved" as const };
    const next = clearNewMessageFlag(queue([closed]), "h1");
    expect(next?.done[0]).toMatchObject({ id: "h1", group: "done", status: "resolved", hasNewGuestMessage: false });
    expect(next?.mine).toHaveLength(0);
    expect(clearNewMessageFlag(queue([]), "h1")?.done).toHaveLength(0);
  });

  it("detail — gone from a refreshed queue counts as closed (no stale buttons)", () => {
    const first = item({ id: "h1", group: "unclaimed" });
    expect(detailItemState(null, first, false)).toEqual({ item: first, open: true });
    expect(detailItemState(null, first, true).open).toBe(false);
    const fresh = { ...first, group: "mine" as const };
    expect(detailItemState(fresh, first, true)).toEqual({ item: fresh, open: true });
    expect(detailItemState({ ...first, group: "done" }, first, true).open).toBe(false);
  });

  it("seen dot — sends the last guest message time; clears only when the server cleared; one retry after a failure", async () => {
    const a = item({ id: "h1", group: "mine", status: "claimed", assignedToMe: true, hasNewGuestMessage: true, lastGuestMessageAt: "2026-12-14T05:00:00.000Z" });
    const waits: number[] = [];
    const wait = async (ms: number) => {
      waits.push(ms);
    };
    // 실패 → 5초 뒤 한 번 더 → 성공(끔).
    const seen = new Set<string>();
    const mark = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValue({ ok: true, cleared: true });
    expect(await markSeenOnce(seen, a, mark, wait)).toBe(true);
    expect(waits).toEqual([5000]);
    expect(mark).toHaveBeenCalledTimes(2);
    expect(mark).toHaveBeenLastCalledWith("h1", "2026-12-14T05:00:00.000Z");
    // 끈 뒤 같은 키는 다시 부르지 않는다.
    expect(await markSeenOnce(seen, a, mark, wait)).toBe(false);
    expect(mark).toHaveBeenCalledTimes(2);

    // 두 번 다 실패(던짐 포함) — 끄지 않고 키를 지워 다음에 다시.
    const failing = vi.fn().mockRejectedValueOnce(new Error("net")).mockResolvedValueOnce({ ok: false }).mockResolvedValue({ ok: true, cleared: true });
    const seen2 = new Set<string>();
    expect(await markSeenOnce(seen2, a, failing, wait)).toBe(false);
    expect(failing).toHaveBeenCalledTimes(2);
    expect(await markSeenOnce(seen2, a, failing, wait)).toBe(true);

    // 서버가 그 뒤 새 말이 있어 남겼다(cleared: false) — 점을 끄지 않는다.
    const kept = vi.fn().mockResolvedValue({ ok: true, cleared: false });
    expect(await markSeenOnce(new Set(), a, kept, wait)).toBe(false);
    expect(kept).toHaveBeenCalledTimes(1);
  });

  it("seen dot — leaving the screen cancels the 5s retry and clears the key", async () => {
    const a = item({ id: "h3", status: "open", hasNewGuestMessage: true, lastGuestMessageAt: "2026-12-14T05:00:00.000Z" });
    const controller = new AbortController();
    const mark = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValue({ ok: true, cleared: true });
    const seen = new Set<string>();
    // 기다리는 사이 화면을 떠난다.
    const wait = (ms: number, signal?: AbortSignal) => {
      controller.abort();
      return waitUnlessAborted(ms, signal);
    };
    const started = Date.now();
    expect(await markSeenOnce(seen, a, mark, wait, controller.signal)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(mark).toHaveBeenCalledTimes(1);
    expect(seen.size).toBe(0);
  });

  it("seen dot — unclaimed (open) or mine only; others' and no-time items are skipped", async () => {
    const mark = vi.fn().mockResolvedValue({ ok: true, cleared: true });
    const wait = async () => {};
    const base = item({ id: "h2", hasNewGuestMessage: true, lastGuestMessageAt: "2026-12-14T05:00:00.000Z" });
    // 안 맡은 일(open) — 끈다(51a §9-3).
    expect(await markSeenOnce(new Set(), { ...base, status: "open", assignedToMe: false }, mark, wait)).toBe(true);
    // 다른 사람이 맡은 일 — 부르지 않는다.
    expect(await markSeenOnce(new Set(), { ...base, group: "others", status: "claimed", assignedToMe: false }, mark, wait)).toBe(false);
    // 시각 없음 · 새 말 없음 — 부르지 않는다.
    expect(await markSeenOnce(new Set(), { ...base, lastGuestMessageAt: null }, mark, wait)).toBe(false);
    expect(await markSeenOnce(new Set(), { ...base, hasNewGuestMessage: false }, mark, wait)).toBe(false);
    expect(mark).toHaveBeenCalledTimes(1);
  });

  it("send-and-close toast — several closed together says N and keeps undo", () => {
    expect(sendAndCloseToast({ closed: true, sendEnabled: true, closedIds: ["a", "b", "c"] }, ko)).toEqual({
      message: "보내고 넘긴 일 3건을 닫았어요",
      undo: true,
    });
    expect(sendAndCloseToast({ closed: true, sendEnabled: false, closedIds: ["a", "b"] }, en).message).toBe(
      "Saved — goes out when sending is on · Closed 2 handoffs",
    );
    expect(sendAndCloseToast({ closed: true, sendEnabled: true, closedIds: ["a"] }, ko).message).toBe("보내고 닫았어요");
    // 이 일이 맨 앞 · 중복 없음 · 서버가 안 주면 이 일 하나.
    expect(closedIdsOfSendAndClose("h1", ["h2", "h1", "h3"])).toEqual(["h1", "h2", "h3"]);
    expect(closedIdsOfSendAndClose("h1", undefined)).toEqual(["h1"]);
    for (const locale of locales) {
      const copy = getDictionary(locale).handoffs;
      expect(copy.sentClosedManyToast).toContain("{n}");
      expect(copy.savedClosedManyToast).toContain("{n}");
    }
  });

  it("ja saved toasts use the same 「 · 」 separator as other ja toasts", () => {
    const ja = getDictionary("ja").handoffs;
    for (const key of ["autoClosedSavedToast", "autoClosedManySavedToast", "savedClosedToast", "savedClosedManyToast", "savedNotClosedToast", "savedAlreadyClosedToast"] as const) {
      expect(ja[key]).not.toContain("・");
      expect(ja[key]).toContain(" · ");
    }
  });
});
