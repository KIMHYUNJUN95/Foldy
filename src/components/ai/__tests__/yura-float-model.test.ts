import { describe, expect, it } from "vitest";
import {
  createYuraDeferQueue,
  readYuraSnapshotResponse,
  yuraMustDefer,
  YURA_DEFAULT_PREFS,
  YURA_HIDDEN_SNAPSHOT,
  parseYuraPrefs,
  shouldShowBubble,
  yuraEventsBetween,
  yuraPrefsKey,
  type YuraEvent,
  type YuraSnapshot,
} from "@/components/ai/yura-float-model";
import { YURA_MOTION } from "@/components/ai/yura-motion";
import { canManageYura, canSeeYura, orgGuestAiEnabled } from "@/lib/ai-yura/yura-access";
import { TIER_CAPABILITIES } from "@/config/capabilities";
import { yuraStateOf } from "@/components/guest-messages/ai-assist-model";

const NOW = 1_800_000_000_000;
const ev = (kind: YuraEvent["kind"], id: string = kind, extra: Partial<YuraEvent> = {}): YuraEvent => ({
  id,
  kind,
  n: 1,
  conversationId: null,
  ...extra,
});
const empty = { shown: new Set<string>(), lastAt: 0 };

describe("말풍선 규칙", () => {
  it("기본 「중요할 때만」 — 오래 기다림 · 확인 필요만, 초안 · 새 손님은 아님", () => {
    const ctx = { freq: "important" as const, now: NOW, ledger: empty, manage: false };
    expect(shouldShowBubble(ev("waiting"), ctx)).toBe(true);
    expect(shouldShowBubble(ev("noEvidence"), ctx)).toBe(true);
    expect(shouldShowBubble(ev("drafts"), ctx)).toBe(false);
    expect(shouldShowBubble(ev("newWaiting"), ctx)).toBe(false);
  });

  it("「자주」는 초안 · 새 손님도, 「안 함」은 아무것도", () => {
    expect(shouldShowBubble(ev("drafts"), { freq: "often", now: NOW, ledger: empty, manage: false })).toBe(true);
    expect(shouldShowBubble(ev("newWaiting"), { freq: "often", now: NOW, ledger: empty, manage: false })).toBe(true);
    expect(shouldShowBubble(ev("waiting"), { freq: "never", now: NOW, ledger: empty, manage: true })).toBe(false);
  });

  it("90초 안에는 다음 말풍선이 없다", () => {
    const ledger = { shown: new Set<string>(), lastAt: NOW };
    expect(shouldShowBubble(ev("waiting"), { freq: "important", now: NOW + YURA_MOTION.bubbleGapMs - 1, ledger, manage: false })).toBe(false);
    expect(shouldShowBubble(ev("waiting"), { freq: "important", now: NOW + YURA_MOTION.bubbleGapMs, ledger, manage: false })).toBe(true);
    expect(YURA_MOTION.bubbleGapMs).toBe(90_000);
    expect(YURA_MOTION.bubbleMs).toBe(6000);
  });

  it("같은 말은 반복하지 않는다", () => {
    const ledger = { shown: new Set(["waiting:c1:t1"]), lastAt: 0 };
    expect(shouldShowBubble(ev("waiting", "waiting:c1:t1"), { freq: "often", now: NOW, ledger, manage: false })).toBe(false);
    expect(shouldShowBubble(ev("waiting", "waiting:c2:t1"), { freq: "often", now: NOW, ledger, manage: false })).toBe(true);
  });

  it("푸시로 나간 사건은 말풍선을 띄우지 않는다", () => {
    expect(shouldShowBubble(ev("waiting", "w", { pushed: true }), { freq: "often", now: NOW, ledger: empty, manage: true })).toBe(false);
  });

  it("사용량은 관리자만", () => {
    expect(shouldShowBubble(ev("usage"), { freq: "important", now: NOW, ledger: empty, manage: false })).toBe(false);
    expect(shouldShowBubble(ev("usage"), { freq: "important", now: NOW, ledger: empty, manage: true })).toBe(true);
  });
});

describe("서버 한 장 → 사건", () => {
  const base: YuraSnapshot = { visible: true, manage: false, awaiting: 1, longWait: null, latestWaitingAt: "2026-12-14T01:00:00Z" };

  it("숨김 한 장이면 사건 없음", () => {
    expect(yuraEventsBetween(null, YURA_HIDDEN_SNAPSHOT)).toEqual([]);
  });

  it("오래 기다림은 대화 · 시작 시각으로 같은 사건", () => {
    const next = { ...base, longWait: { conversationId: "c1", since: "t0", minutes: 75 } };
    const [first] = yuraEventsBetween(null, next);
    expect(first).toMatchObject({ kind: "waiting", id: "waiting:c1:t0", n: 75, conversationId: "c1" });
  });

  it("새로 기다리는 손님 — 처음 한 장에서는 말하지 않고, 숫자가 늘었을 때만", () => {
    expect(yuraEventsBetween(null, base)).toEqual([]);
    const more = { ...base, awaiting: 2, latestWaitingAt: "2026-12-14T02:00:00Z" };
    expect(yuraEventsBetween(base, more).map((e) => e.kind)).toEqual(["newWaiting"]);
    const fewer = { ...base, awaiting: 0, latestWaitingAt: "2026-12-14T02:00:00Z" };
    expect(yuraEventsBetween(base, fewer)).toEqual([]);
  });
});

describe("보이기 — 단계 3개 · 회사 AI", () => {
  it("매니저 · 어드민은 보이고 스태프는 안 보인다", () => {
    expect(canSeeYura(TIER_CAPABILITIES.admin, true)).toBe(true);
    expect(canSeeYura(TIER_CAPABILITIES.manager, true)).toBe(true);
    expect(canSeeYura(TIER_CAPABILITIES.staff, true)).toBe(false);
  });

  it("회사가 AI 를 끄면 누구에게도 안 보인다", () => {
    expect(canSeeYura(TIER_CAPABILITIES.admin, false)).toBe(false);
    expect(canSeeYura(TIER_CAPABILITIES.manager, false)).toBe(false);
  });

  it("AI 설정 줄은 guest_messages.manage 만", () => {
    expect(canManageYura(TIER_CAPABILITIES.admin)).toBe(true);
    expect(canManageYura(TIER_CAPABILITIES.manager)).toBe(TIER_CAPABILITIES.manager.includes("guest_messages.manage"));
    expect(canManageYura(TIER_CAPABILITIES.staff)).toBe(false);
  });

  it("회사 AI 켜짐 = 도우미 키 AND 한 달 한도 > 0 (빈 회사 · 한도 0 은 꺼짐)", () => {
    expect(orgGuestAiEnabled({ hasAssistKey: true, orgCapMicroUsd: 5_000_000 })).toBe(true);
    expect(orgGuestAiEnabled({ hasAssistKey: true, orgCapMicroUsd: 0 })).toBe(false);
    expect(orgGuestAiEnabled({ hasAssistKey: false, orgCapMicroUsd: 5_000_000 })).toBe(false);
  });
});

describe("개인 설정", () => {
  it("키는 사람 · 화면마다 다르다", () => {
    expect(yuraPrefsKey("u1", "mobile")).not.toBe(yuraPrefsKey("u2", "mobile"));
    expect(yuraPrefsKey("u1", "mobile")).not.toBe(yuraPrefsKey("u1", "admin"));
    expect(yuraPrefsKey("u1", "admin")).toContain("u1");
  });

  it("기본은 오른쪽 · 「중요할 때만」, 깨진 값은 기본으로", () => {
    expect(parseYuraPrefs(null)).toEqual(YURA_DEFAULT_PREFS);
    expect(YURA_DEFAULT_PREFS.freq).toBe("important");
    expect(parseYuraPrefs("{broken")).toEqual(YURA_DEFAULT_PREFS);
    expect(parseYuraPrefs(JSON.stringify({ side: "up", freq: "loud", lift: -20, hiddenUntil: "x" }))).toEqual(YURA_DEFAULT_PREFS);
    expect(parseYuraPrefs(JSON.stringify({ side: "left", freq: "never", lift: 40.4, hiddenUntil: 9 }))).toEqual({
      side: "left",
      freq: "never",
      lift: 40,
      hiddenUntil: 9,
    });
  });
});

describe("도우미 상태 → 유라 표정", () => {
  it("만드는 중 · 초안 · 확인 필요 · 직접 · 실패 · 한도 · 처음", () => {
    expect(yuraStateOf({ kind: "loading" } as never, false)).toBe("think");
    expect(yuraStateOf({ kind: "draft", needsHuman: false, checks: [] } as never, false)).toBe("draft");
    expect(yuraStateOf({ kind: "draft", needsHuman: true, checks: [] } as never, false)).toBe("alert");
    expect(yuraStateOf({ kind: "direct" } as never, false)).toBe("handoff");
    expect(yuraStateOf({ kind: "fail" } as never, false)).toBe("error");
    expect(yuraStateOf({ kind: "idle" } as never, true)).toBe("sleepy");
    expect(yuraStateOf({ kind: "idle" } as never, false)).toBe("idle");
  });
});

describe("말 걸기 미루기 — 숨어 있을 땐 기록하지 않는다", () => {
  const base = { hiddenToday: false, scrollHidden: false, overlayOpen: false, panelOpen: false, typing: false, pressing: false };

  it("아무것도 막지 않으면 바로", () => {
    expect(yuraMustDefer(base)).toBe(false);
  });

  it.each(Object.keys(base) as (keyof typeof base)[])("%s 이면 미룬다", (key) => {
    expect(yuraMustDefer({ ...base, [key]: true })).toBe(true);
  });

  const snap = (extra: Partial<YuraSnapshot> = {}): YuraSnapshot => ({
    ...YURA_HIDDEN_SNAPSHOT,
    visible: true,
    awaiting: 1,
    longWait: { conversationId: "c1", since: "t", minutes: 90 },
    latestWaitingAt: "t",
    ...extra,
  });
  const waiting = { id: "waiting:c1:t", kind: "waiting" as const, n: 90, conversationId: "c1" };

  it("미룬 동안 기록(ledger)이 그대로라 보이게 되면 같은 사건을 말할 수 있다", () => {
    const queue = createYuraDeferQueue();
    const ledger = { shown: new Set<string>(), lastAt: 0 };
    // 숨어 있는 동안 — 기록하지 않고 미룬다.
    if (yuraMustDefer({ ...base, hiddenToday: true })) queue.hold(waiting, "u1:o1");
    expect(ledger.shown.size).toBe(0);
    expect(queue.peek()).toEqual(waiting);
    // 보이게 되면 꺼내서 규칙을 다시 거친다.
    const next = queue.take("u1:o1", snap());
    expect(next && shouldShowBubble(next, { freq: "important", now: 1_000_000, ledger, manage: false })).toBe(true);
    expect(queue.take("u1:o1", snap())).toBeNull();
  });

  it("새 사건이 오면 미룬 것을 갈아 끼운다", () => {
    const queue = createYuraDeferQueue();
    queue.hold({ id: "a", kind: "waiting", n: 1, conversationId: null }, "u1:o1");
    queue.hold({ id: "new:t", kind: "newWaiting", n: 1, conversationId: null }, "u1:o1");
    expect(queue.take("u1:o1", snap())?.id).toBe("new:t");
  });

  it("그 사이 답이 끝난 대화면 버린다", () => {
    const queue = createYuraDeferQueue();
    queue.hold(waiting, "u1:o1");
    expect(queue.take("u1:o1", snap({ longWait: null, awaiting: 0 }))).toBeNull();
    queue.hold({ id: "new:t", kind: "newWaiting", n: 1, conversationId: null }, "u1:o1");
    expect(queue.take("u1:o1", snap({ awaiting: 0 }))).toBeNull();
  });

  it("회사(사람)가 바뀌면 버린다 — 꺼낼 때도, 한 장이 바뀔 때(prune)도", () => {
    const queue = createYuraDeferQueue();
    queue.hold(waiting, "u1:o1");
    expect(queue.take("u1:o2", snap())).toBeNull();
    queue.hold(waiting, "u1:o1");
    queue.prune("u1:o2", snap());
    expect(queue.peek()).toBeNull();
    queue.hold(waiting, "u1:o1");
    queue.prune("u1:o1", { ...YURA_HIDDEN_SNAPSHOT });
    expect(queue.peek()).toBeNull();
    queue.hold(waiting, "u1:o1");
    queue.prune("u1:o1", snap());
    expect(queue.peek()).toEqual(waiting);
  });
});

describe("조회 응답 — 이상하면 조용히 숨김", () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("200 JSON 은 그대로", async () => {
    expect((await readYuraSnapshotResponse(json({ visible: true, manage: false, awaiting: 2 }))).visible).toBe(true);
  });

  it("점검 중 503 JSON · HTML · 깨진 JSON · 배열은 숨김", async () => {
    expect(await readYuraSnapshotResponse(json({ error: "maintenance" }, 503))).toEqual(YURA_HIDDEN_SNAPSHOT);
    expect(await readYuraSnapshotResponse(new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }))).toEqual(YURA_HIDDEN_SNAPSHOT);
    expect(await readYuraSnapshotResponse(new Response("{", { status: 200, headers: { "content-type": "application/json" } }))).toEqual(YURA_HIDDEN_SNAPSHOT);
    expect(await readYuraSnapshotResponse(json([1]))).toEqual(YURA_HIDDEN_SNAPSHOT);
    expect(await readYuraSnapshotResponse(json({ manage: true }))).toEqual(YURA_HIDDEN_SNAPSHOT);
  });
});
