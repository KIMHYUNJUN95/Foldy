import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createYuraDeferQueue,
  readYuraSnapshotResponse,
  readYuraSnapshotOutcome,
  yuraMustDefer,
  YURA_DEFAULT_PREFS,
  YURA_HIDDEN_SNAPSHOT,
  settleYuraSnapshotRead,
  parseYuraPrefs,
  shouldShowBubble,
  yuraEventsBetween,
  yuraPrefsKey,
  clampYuraPoint,
  placeNearYura,
  placeYuraPanel,
  yuraHomeFromPoint,
  yuraMaxYAt,
  yuraPointFromHome,
  YURA_HOME_BOTTOM_LEFT,
  YURA_OBSTACLES,
  YURA_SIZE_PHONE,
  YURA_SIZE_WIDE,
  inYuraHideZone,
  yuraFloatSize,
  yuraHideZoneR,
  yuraRestoreVisible,
  yuraChatEntryVisible,
  yuraSnapshotPolls,
  yuraChatRefocusTarget,
  yuraChatShouldEnd,
  isSameYuraSpot,
  stepYuraHome,
  yuraRestSpot,
  type YuraArea,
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
  const base: YuraSnapshot = { visible: true, chat: true, manage: false, awaiting: 1, longWait: null, latestWaitingAt: "2026-12-14T01:00:00Z" };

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

  it("회사 AI 켜짐 = 도우미 키 AND 한 달 한도 > 0 AND 회사 스위치(세팅을 안 마쳤거나 멈춘 회사는 꺼짐)", () => {
    expect(orgGuestAiEnabled({ hasAssistKey: true, orgCapMicroUsd: 5_000_000, orgSwitchOn: true })).toBe(true);
    expect(orgGuestAiEnabled({ hasAssistKey: true, orgCapMicroUsd: 5_000_000, orgSwitchOn: false })).toBe(false);
    expect(orgGuestAiEnabled({ hasAssistKey: true, orgCapMicroUsd: 0, orgSwitchOn: true })).toBe(false);
    expect(orgGuestAiEnabled({ hasAssistKey: false, orgCapMicroUsd: 5_000_000, orgSwitchOn: true })).toBe(false);
  });
});

describe("개인 설정", () => {
  it("키는 사람 · 화면마다 다르다", () => {
    expect(yuraPrefsKey("u1", "mobile")).not.toBe(yuraPrefsKey("u2", "mobile"));
    expect(yuraPrefsKey("u1", "mobile")).not.toBe(yuraPrefsKey("u1", "admin"));
    expect(yuraPrefsKey("u1", "admin")).toContain("u1");
  });

  it("기본은 「중요할 때만」, 깨진 값은 기본으로", () => {
    expect(parseYuraPrefs(null)).toEqual({ ...YURA_DEFAULT_PREFS, hadPosition: false });
    expect(YURA_DEFAULT_PREFS.freq).toBe("important");
    expect(parseYuraPrefs("{broken")).toEqual({ ...YURA_DEFAULT_PREFS, hadPosition: false });
    expect(parseYuraPrefs(JSON.stringify({ freq: "loud", hiddenUntil: "x" }))).toEqual({ ...YURA_DEFAULT_PREFS, hadPosition: false });
    expect(parseYuraPrefs(JSON.stringify({ freq: "never", hiddenUntil: 9 }))).toEqual({ freq: "never", hiddenUntil: 9, hadPosition: false });
  });

  it("자리는 저장하지 않는다 — 예전에 저장된 side · lift 는 읽지 않고 지울 표시만", () => {
    const old = parseYuraPrefs(JSON.stringify({ side: "left", lift: 240, freq: "often", hiddenUntil: 0 }));
    expect(old).toEqual({ freq: "often", hiddenUntil: 0, hadPosition: true });
    expect(old).not.toHaveProperty("side");
    expect(old).not.toHaveProperty("lift");
    expect(Object.keys(YURA_DEFAULT_PREFS).sort()).toEqual(["freq", "hiddenUntil"]);
  });
});

// 폰 390 × 844 비슷한 칸 — 머리 아래 60, 탭 바 윗변 760(바닥 선 = 760 − 상자 64 = 696).
const SIZE = 64;
const phone = (over: Partial<YuraArea> = {}): YuraArea => ({
  minX: 2,
  maxX: 390 - 2 - SIZE,
  minY: 60,
  floor: 820,
  obstacles: [{ left: 0, right: 390, top: 760 }],
  size: SIZE,
  ...over,
});

describe("자리 — 자유롭게 놓기", () => {
  it("처음 자리(null) = 오른쪽 아래 구석", () => {
    const area = phone();
    expect(yuraPointFromHome(area, null)).toEqual({ x: area.maxX, y: 760 - SIZE });
  });

  it("칸 안에 놓으면 그 자리 그대로", () => {
    const area = phone();
    const home = yuraHomeFromPoint(area, { x: 40, y: 300 });
    expect(home).toEqual({ side: "left", inset: 38, anchor: "top", lift: 240 });
    expect(yuraPointFromHome(area, home)).toEqual({ x: 40, y: 300 });
  });

  it("화면 밖 · 탭 바 위 · 머리 위로 걸치면 칸 안으로", () => {
    const area = phone();
    expect(clampYuraPoint(area, { x: -50, y: 10 })).toEqual({ x: 2, y: 60 });
    expect(clampYuraPoint(area, { x: 500, y: 900 })).toEqual({ x: area.maxX, y: 760 - SIZE });
    expect(yuraHomeFromPoint(area, { x: 500, y: 900 })).toEqual({ side: "right", inset: 0, anchor: "bottom", lift: 0 });
  });

  it("레일 · 사이드바 위에는 못 앉는다(칸 왼쪽 끝이 레일 오른쪽)", () => {
    const area = phone({ minX: 88, maxX: 700 });
    expect(clampYuraPoint(area, { x: 20, y: 200 }).x).toBe(88);
  });

  it("바닥은 가로 자리마다 — 오른쪽에만 있는 장애물(답장 칸)", () => {
    const area = phone({ obstacles: [{ left: 200, right: 390, top: 600 }] });
    expect(yuraMaxYAt(area, 20)).toBe(820 - SIZE);
    expect(yuraMaxYAt(area, 300)).toBe(600 - SIZE);
    expect(clampYuraPoint(area, { x: 300, y: 700 }).y).toBe(600 - SIZE);
  });

  it("화면 크기가 바뀌어도 가까운 구석 기준으로 다시 맞춘다(돌리기 · 창 줄이기)", () => {
    const wide: YuraArea = { minX: 0, maxX: 1200, minY: 64, floor: 800, obstacles: [], size: 68 };
    const home = yuraHomeFromPoint(wide, { x: 1100, y: 650 }); // 오른쪽 아래 근처
    expect(home).toEqual({ side: "right", inset: 100, anchor: "bottom", lift: 82 });
    const narrow: YuraArea = { ...wide, maxX: 600, floor: 500 };
    expect(yuraPointFromHome(narrow, home)).toEqual({ x: 500, y: 500 - 68 - 82 });
    // 저장된 자리보다 창이 작아지면 칸 안으로
    const tiny: YuraArea = { ...wide, maxX: 50, floor: 150 };
    const p = yuraPointFromHome(tiny, home);
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x).toBeLessThanOrEqual(50);
    expect(p.y).toBeGreaterThanOrEqual(64);
    expect(p.y).toBeLessThanOrEqual(150 - 68);
  });
});

describe("말풍선 · 판 자리", () => {
  const view = { vw: 1280, vh: 800 };
  const box = { w: 220, h: 44 };
  const S2 = 68;
  const bodyTop = (y: number) => y + S2 * 0.12;
  const bodyBottom = (y: number) => y + S2 * 0.88;
  const inside = (p: { left: number; top: number; width: number }, h: number) =>
    p.left >= 8 && p.top >= 8 && p.left + p.width <= view.vw - 8 && p.top + h <= view.vh - 8;

  it("오른쪽 위 — 아래로 · 왼쪽으로 펼침, 유라를 가리지 않음", () => {
    const yura = { x: 1180, y: 80, size: S2 };
    const p = placeNearYura(yura, box, view);
    expect(p.vertical).toBe("below");
    expect(p.align).toBe("end");
    expect(p.top).toBeGreaterThanOrEqual(bodyBottom(yura.y));
    expect(inside(p, box.h)).toBe(true);
  });

  it("왼쪽 아래 — 위로 · 오른쪽으로 펼침", () => {
    const yura = { x: 30, y: 680, size: S2 };
    const p = placeNearYura(yura, box, view);
    expect(p.vertical).toBe("above");
    expect(p.align).toBe("start");
    expect(p.top + box.h).toBeLessThanOrEqual(bodyTop(yura.y));
    expect(inside(p, box.h)).toBe(true);
  });

  it("왼쪽 위 · 오른쪽 아래도", () => {
    expect(placeNearYura({ x: 30, y: 80, size: S2 }, box, view)).toMatchObject({ vertical: "below", align: "start" });
    expect(placeNearYura({ x: 1180, y: 680, size: S2 }, box, view)).toMatchObject({ vertical: "above", align: "end" });
  });

  it("가운데 근처면 유라 위 가운데", () => {
    const yura = { x: 640 - 34, y: 600, size: S2 };
    const p = placeNearYura(yura, box, view);
    expect(p.align).toBe("center");
    expect(p.left + p.width / 2).toBe(640);
    expect(p.tailX).toBe(110);
  });

  it("화면 끝에 붙어도 화면 안 · 꼬리는 유라 가운데를 가리킨다", () => {
    const yura = { x: -10, y: 300, size: S2 };
    const p = placeNearYura(yura, box, view);
    expect(p.left).toBe(8);
    expect(p.tailX).toBe(16); // 가운데(24)가 모서리 둥근 곳 안쪽이라 16 으로
    const right = placeNearYura({ x: 1240, y: 300, size: S2 }, box, view);
    expect(right.left + right.width).toBe(1272);
    expect(right.left + right.tailX).toBe(1240 + 34 > 1272 - 16 ? 1272 - 16 : 1240 + 34);
  });

  it("좁은 폰 — 넓은 말풍선은 화면 폭에 맞춘다", () => {
    const p = placeNearYura({ x: 300, y: 120, size: 64 }, { w: 500, h: 60 }, { vw: 390, vh: 844 });
    expect(p.width).toBe(374);
    expect(p.left).toBe(8);
    expect(p.vertical).toBe("below");
  });

  it("PC 판(높이 큼) — 고른 쪽 그대로, 남은 높이(room)가 판의 최대 높이", () => {
    const p = placeNearYura({ x: 100, y: 420, size: S2 }, { w: 360, h: 600 }, { vw: 1280, vh: 820, margin: 12, gap: 10, beside: false });
    expect(p.vertical).toBe("above");
    expect(p.room).toBe(Math.round(420 + S2 * 0.12 - 10 - 12));
    const low = placeNearYura({ x: 100, y: 100, size: S2 }, { w: 360, h: 280 }, { vw: 1280, vh: 820, margin: 12, gap: 10 });
    expect(low.vertical).toBe("below");
    expect(low.top).toBe(Math.round(100 + S2 * 0.88 + 10));
  });
});

describe("말풍선 — 위아래에 다 안 들어가면 옆", () => {
  const S2 = 68;
  it("낮은 창 — 몸통을 덮지 않고 넓은 옆으로, 꼬리는 유라 가운데 높이", () => {
    const view = { vw: 1280, vh: 180 };
    const yura = { x: 100, y: 50, size: S2 };
    const box = { w: 220, h: 120 };
    const p = placeNearYura(yura, box, view);
    expect(p.vertical).toBe("right");
    expect(p.left).toBeGreaterThanOrEqual(yura.x + S2 * 0.85);
    expect(p.top).toBeGreaterThanOrEqual(8);
    expect(p.top + box.h).toBeLessThanOrEqual(view.vh - 8);
    expect(p.top + p.tailY).toBe(yura.y + S2 / 2);
    const right = placeNearYura({ x: 1150, y: 50, size: S2 }, box, view);
    expect(right.vertical).toBe("left");
    expect(right.left + right.width).toBeLessThanOrEqual(1150 + S2 * 0.15);
  });

  it("옆에도 안 들어가면 예전처럼 위/아래(화면 안으로)", () => {
    const p = placeNearYura({ x: 100, y: 50, size: S2 }, { w: 300, h: 120 }, { vw: 320, vh: 180 });
    expect(["above", "below"]).toContain(p.vertical);
  });

  it("PC 판은 옆을 따로 고른다(beside: false)", () => {
    const p = placeNearYura({ x: 100, y: 50, size: S2 }, { w: 220, h: 120 }, { vw: 1280, vh: 180, beside: false });
    expect(["above", "below"]).toContain(p.vertical);
    expect(placeYuraPanel({ x: 100, y: 50, size: S2 }, { w: 360, h: 400 }, { vw: 1280, vh: 300, margin: 12, gap: 10 }).mode).toBe("beside");
  });
});

describe("자리 — 키보드 · 판 버튼 · 숨기기 표적", () => {
  const SIZE2 = 64;
  const area: YuraArea = { minX: 2, maxX: 324, minY: 60, floor: 820, obstacles: [{ left: 0, right: 390, top: 760 }], size: SIZE2 };

  it("화살표 한 번 = 16px, 칸 끝에선 더 못 간다", () => {
    const up = stepYuraHome(area, null, 0, -16);
    expect(yuraPointFromHome(area, up)).toEqual({ x: 324, y: 760 - SIZE2 - 16 });
    const left = stepYuraHome(area, up, -64, 0);
    expect(yuraPointFromHome(area, left).x).toBe(324 - 64);
    expect(yuraPointFromHome(area, stepYuraHome(area, null, 16, 16))).toEqual(yuraPointFromHome(area, null));
  });

  it("「왼쪽 아래로」 · 같은 자리 판정", () => {
    expect(yuraPointFromHome(area, YURA_HOME_BOTTOM_LEFT)).toEqual({ x: 2, y: 760 - SIZE2 });
    expect(isSameYuraSpot(area, YURA_HOME_BOTTOM_LEFT, yuraHomeFromPoint(area, { x: 2, y: 696 }))).toBe(true);
    expect(isSameYuraSpot(area, null, YURA_HOME_BOTTOM_LEFT)).toBe(false);
    // 유라 한 칸 폭밖에 안 되는 칸 — 왼쪽 아래 = 오른쪽 아래
    const thin: YuraArea = { ...area, maxX: 2 };
    expect(isSameYuraSpot(thin, null, YURA_HOME_BOTTOM_LEFT)).toBe(true);
  });

  it("숨기기는 누른 점이 표적 원 안일 때만 — 원 밖 아래 가운데는 평범한 자리", () => {
    const zone = { x: 195, y: 700 };
    const S = YURA_SIZE_PHONE;
    const r = yuraHideZoneR(S);
    expect(inYuraHideZone({ x: 195, y: 700 }, zone, false, S)).toBe(true);
    expect(inYuraHideZone({ x: 195 + r, y: 700 }, zone, false, S)).toBe(true);
    expect(inYuraHideZone({ x: 195 + r + 2, y: 700 }, zone, false, S)).toBe(false);
    // 켜진 뒤엔 커진 원만큼 봐준다(경계에서 깜빡이지 않게)
    expect(inYuraHideZone({ x: 195 + r + 2, y: 700 }, zone, true, S)).toBe(true);
    expect(inYuraHideZone({ x: 195, y: 640 }, zone, true, S)).toBe(false);
  });

  it("표적 원은 유라 크기에 비례 — 처음 확정 64 → 28, 폰 72 → 32, 넓은 화면 88 → 39", () => {
    expect(yuraHideZoneR(64)).toBe(28);
    expect(yuraHideZoneR(YURA_SIZE_PHONE)).toBe(32);
    expect(yuraHideZoneR(YURA_SIZE_WIDE)).toBe(39);
    // 넓은 화면에선 폰 원 밖 점도 원 안
    expect(inYuraHideZone({ x: 36, y: 0 }, { x: 0, y: 0 }, false, YURA_SIZE_PHONE)).toBe(false);
    expect(inYuraHideZone({ x: 36, y: 0 }, { x: 0, y: 0 }, false, YURA_SIZE_WIDE)).toBe(true);
  });
});

describe("쉬는 자리 — 다녀오기 · 비켜 서기 · 놓은 자리", () => {
  const area: YuraArea = { minX: 2, maxX: 324, minY: 60, floor: 820, obstacles: [{ left: 0, right: 390, top: 760 }], size: 64 };
  const dropped = yuraHomeFromPoint(area, { x: 40, y: 300 });

  it("다녀오기 중이면 줄 높이(가로는 집 그대로)", () => {
    expect(yuraRestSpot(area, dropped, { nudge: 0, tripY: 500, retreat: false })).toEqual({ x: 40, y: 468, scale: 1 });
  });

  it("사용자가 옮기면 다녀오기를 지운다 → 놓은 자리가 바로 이긴다", () => {
    const moved = yuraHomeFromPoint(area, { x: 200, y: 150 });
    expect(yuraRestSpot(area, moved, { nudge: 0, tripY: null, retreat: false })).toEqual({ x: 200, y: 150, scale: 1 });
  });

  it("답장 칸 비켜 서기가 가장 먼저 · 처음 자리 비켜 앉기는 위로", () => {
    expect(yuraRestSpot(area, dropped, { nudge: 0, tripY: 500, retreat: true })).toMatchObject({ y: 760 - 64, scale: 0.75 });
    expect(yuraRestSpot(area, null, { nudge: 29, tripY: null, retreat: false })).toEqual({ x: 324, y: 760 - 64 - 29, scale: 1 });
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

describe("PC 판 자리", () => {
  const view = { vw: 1280, vh: 800, margin: 12, gap: 10 };
  const S3 = 68;
  it("구석(오른쪽 아래)이면 위로 · 왼쪽으로 펼침", () => {
    const at = placeYuraPanel({ x: 1198, y: 716, size: S3 }, { w: 360, h: 440 }, view);
    expect(at.mode).toBe("above");
    expect(at.top + 440).toBeLessThanOrEqual(716 + S3 * 0.12);
    expect(at.left + 360).toBeLessThanOrEqual(1268);
  });
  it("가운데 높이라 위 · 아래 다 모자라면 옆으로 — 유라를 가리지 않음 · 화면 안", () => {
    const at = placeYuraPanel({ x: 296, y: 386, size: S3 }, { w: 360, h: 440 }, view);
    expect(at.mode).toBe("beside");
    expect(at.left).toBeGreaterThanOrEqual(296 + S3 * 0.85);
    expect(at.top).toBeGreaterThanOrEqual(12);
    expect(at.top + 440).toBeLessThanOrEqual(788);
  });
  it("옆도 모자라면(좁은 창) 고른 쪽에서 스크롤", () => {
    const at = placeYuraPanel({ x: 200, y: 300, size: S3 }, { w: 360, h: 600 }, { vw: 480, vh: 700, margin: 12, gap: 10 });
    expect(at.mode).toBe("below");
    expect(at.maxHeight).toBeLessThan(600);
  });
});

describe("떠 있는 유라 크기(2026-12-15 — 폰 72 · 넓은 화면 88)", () => {
  it("모바일은 폭 · 높이 모두 600 이상(폴드 · 태블릿)일 때만 88, 나머지 72 — 대시보드는 늘 88", () => {
    expect(yuraFloatSize("mobile", 390, 844)).toBe(72);
    expect(yuraFloatSize("mobile", 599, 900)).toBe(72);
    // 가로로 눕힌 폰
    expect(yuraFloatSize("mobile", 844, 390)).toBe(72);
    expect(yuraFloatSize("mobile", 600, 599)).toBe(72);
    expect(yuraFloatSize("mobile", 600, 600)).toBe(88);
    expect(yuraFloatSize("mobile", 680, 900)).toBe(88);
    expect(yuraFloatSize("mobile", 1194, 834)).toBe(88);
    // 대시보드 — 좁거나 낮은 창도
    expect(yuraFloatSize("admin", 390, 844)).toBe(88);
    expect(yuraFloatSize("admin", 1280, 400)).toBe(88);
    expect(yuraFloatSize("admin", 1440, 900)).toBe(88);
  });

  it("누를 칸(상자 전체)은 44 이상", () => {
    expect(YURA_SIZE_PHONE).toBeGreaterThanOrEqual(44);
    expect(YURA_SIZE_WIDE).toBeGreaterThanOrEqual(44);
  });
});

describe("「유라 다시 보이기」 줄 보임 조건", () => {
  it("볼 자격(셸 canView + 서버 한 장 visible) + 오늘 숨김일 때만", () => {
    expect(yuraRestoreVisible(true, { visible: true }, true)).toBe(true);
    // 숨기지 않았거나 자정이 지나 풀리면 줄도 없다
    expect(yuraRestoreVisible(true, { visible: true }, false)).toBe(false);
    // 스태프(셸이 거름) · 회사 AI 꺼짐(서버 visible false) · 한 장 아직 없음
    expect(yuraRestoreVisible(false, { visible: true }, true)).toBe(false);
    expect(yuraRestoreVisible(true, { visible: false }, true)).toBe(false);
    expect(yuraRestoreVisible(true, null, true)).toBe(false);
  });
});

describe("폰 탭 바 중앙 편집 버튼 비켜 놓기", () => {
  it("장애물에 탭 바와 솟은 편집 버튼 원이 같이 들어 있다", () => {
    const list = YURA_OBSTACLES.split(",").map((x) => x.trim());
    expect(list).toContain(".tabbar");
    expect(list).toContain(".tabbar__fab .circle");
  });

  it("아래 가운데(편집 버튼 위)는 바닥이 버튼 원 윗변까지 올라간다 — 구석은 탭 바 윗변", () => {
    const S = YURA_SIZE_PHONE;
    // 390 폭 · 탭 바 윗변 760(−6 간격) · 52px 원이 26px 솟음(169~221, 윗변 734 −6)
    const area: YuraArea = {
      minX: 2,
      maxX: 390 - 2 - S,
      minY: 60,
      floor: 820,
      obstacles: [
        { left: 0, right: 390, top: 754 },
        { left: 169, right: 221, top: 728 },
      ],
      size: S,
    };
    expect(yuraMaxYAt(area, 195 - S / 2)).toBe(728 - S);
    expect(yuraMaxYAt(area, 2)).toBe(754 - S);
    expect(yuraMaxYAt(area, area.maxX)).toBe(754 - S);
  });
});

// 2차 리뷰 1 — 조회 실패(503 · 로그인 HTML · 깨진 JSON)는 마지막 좋은 한 장을 덮지 않는다(채팅이 열려 있든 아니든). 다음 주기에 다시 읽는다.
describe("settleYuraSnapshotRead — 조회 실패는 마지막 좋은 한 장을 덮지 않는다", () => {
  const shown = { ...YURA_HIDDEN_SNAPSHOT, visible: true };
  const unread = { answered: false, value: YURA_HIDDEN_SNAPSHOT };
  it("실패했으면 직전의 한 장을 그대로 두고, 다시 읽을 것으로 표시한다", () => {
    expect(settleYuraSnapshotRead(shown, unread)).toEqual({ retry: true, value: shown });
    expect(settleYuraSnapshotRead(shown, unread).value).toBe(shown);
  });
  it("처음 읽기부터 실패면 숨김 한 장 — 그래도 다시 읽을 것으로 표시한다", () => {
    expect(settleYuraSnapshotRead(null, unread)).toEqual({ retry: true, value: YURA_HIDDEN_SNAPSHOT });
  });
  it("서버가 제대로 답한 숨김(200 + visible:false — AI 꺼짐 · 권한 회수)은 그대로 따른다", () => {
    expect(settleYuraSnapshotRead(shown, { answered: true, value: YURA_HIDDEN_SNAPSHOT })).toEqual({ retry: false, value: YURA_HIDDEN_SNAPSHOT });
  });
  it("제대로 답한 새 한 장은 늘 새것으로 바꾼다", () => {
    const next = { ...shown, awaiting: 3 };
    expect(settleYuraSnapshotRead(shown, { answered: true, value: next })).toEqual({ retry: false, value: next });
  });
  it("다시 읽을 것으로 표시된 한 장은 유라가 안 보여도 주기로 읽는다", () => {
    expect(yuraSnapshotPolls(YURA_HIDDEN_SNAPSHOT, true)).toBe(true);
    expect(yuraSnapshotPolls({ ...YURA_HIDDEN_SNAPSHOT, chat: true }, true)).toBe(true);
    expect(yuraSnapshotPolls(YURA_HIDDEN_SNAPSHOT, false)).toBe(false);
  });
  it("한 장을 읽는 곳(yura-snapshot.ts)이 이 판정으로 정한다 — 네트워크가 끊겨도 다시 읽을 것으로 표시", () => {
    const src = readFileSync(path.resolve("src/components/ai/yura-snapshot.ts"), "utf8");
    expect(src).toContain("settleYuraSnapshotRead(previous, outcome)");
    expect(src).toMatch(/yuraSnapshotPolls\(mine\?\.value \?\? null, mine\?\.retry\)/);
    expect(src).toMatch(/\.catch\(\(\) => \{[^}]*retry: true/);
  });
});

describe("readYuraSnapshotOutcome — 서버가 답한 것과 못 읽은 것을 가른다", () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  it("200 + visible 이 참 · 거짓으로 온 것만 답한 것", async () => {
    expect(await readYuraSnapshotOutcome(json({ visible: false }))).toEqual({ answered: true, value: YURA_HIDDEN_SNAPSHOT });
    expect((await readYuraSnapshotOutcome(json({ visible: true, manage: true }))).answered).toBe(true);
  });
  it("503 · HTML · 깨진 JSON · visible 없는 몸은 못 읽은 것(숨김 한 장)", async () => {
    for (const res of [
      json({ error: "maintenance" }, 503),
      new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }),
      new Response("{", { status: 200, headers: { "content-type": "application/json" } }),
      json({ manage: true }),
    ]) {
      expect(await readYuraSnapshotOutcome(res)).toEqual({ answered: false, value: YURA_HIDDEN_SNAPSHOT });
    }
  });
});

// ── Y4b — 「유라에게 묻기」 입구는 떠 있는 유라와 따로(손님 메시지 권한이 없어도 회사 AI 가 켜져 있으면) ──
describe("Y4b — 서버 한 장의 chat(물을 수 있나)", () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const askOnly = { ...YURA_HIDDEN_SNAPSHOT, chat: true };

  it("숨김 한 장은 물을 수도 없다", () => {
    expect(YURA_HIDDEN_SNAPSHOT.chat).toBe(false);
  });
  it("유라는 안 보여도(visible:false) chat:true 는 그대로 읽는다 — 손님 숫자 같은 다른 칸은 받지 않는다", async () => {
    expect(await readYuraSnapshotOutcome(json({ visible: false, chat: true, awaiting: 9, manage: false }))).toEqual({ answered: true, value: askOnly });
  });
  it("chat 이 없거나 참이 아니면 물을 수 없다(예전 서버 응답 포함)", async () => {
    expect((await readYuraSnapshotOutcome(json({ visible: false }))).value).toBe(YURA_HIDDEN_SNAPSHOT);
    expect((await readYuraSnapshotOutcome(json({ visible: false, chat: "yes" }))).value).toBe(YURA_HIDDEN_SNAPSHOT);
    expect((await readYuraSnapshotOutcome(json({ visible: true, manage: false }))).value.chat).toBe(false);
  });
  it("보이는 한 장도 chat 을 같이 싣는다", async () => {
    expect((await readYuraSnapshotOutcome(json({ visible: true, chat: true }))).value).toMatchObject({ visible: true, chat: true });
  });
  it("메뉴 줄은 chat 이 참일 때만 보인다 — 한 장이 아직 없으면 안 보인다", () => {
    expect(yuraChatEntryVisible(askOnly)).toBe(true);
    expect(yuraChatEntryVisible({ ...askOnly, visible: true })).toBe(true);
    expect(yuraChatEntryVisible(YURA_HIDDEN_SNAPSHOT)).toBe(false);
    expect(yuraChatEntryVisible({ ...YURA_HIDDEN_SNAPSHOT, visible: true })).toBe(false);
    expect(yuraChatEntryVisible(null)).toBe(false);
  });
  it("조회가 실패하면 물을 수만 있던 한 장도 그대로 둔다 — 제대로 답한 숨김은 따른다", () => {
    expect(settleYuraSnapshotRead(askOnly, { answered: false, value: YURA_HIDDEN_SNAPSHOT }).value).toBe(askOnly);
    expect(settleYuraSnapshotRead(askOnly, { answered: true, value: YURA_HIDDEN_SNAPSHOT }).value).toBe(YURA_HIDDEN_SNAPSHOT);
  });
  it("채팅을 닫을 때 — 서버가 제대로 답했고 유라도 안 보이고 물을 수도 없을 때만", () => {
    expect(yuraChatShouldEnd(true, YURA_HIDDEN_SNAPSHOT)).toBe(true);
    expect(yuraChatShouldEnd(true, askOnly)).toBe(false);
    expect(yuraChatShouldEnd(true, { ...YURA_HIDDEN_SNAPSHOT, visible: true })).toBe(false);
    expect(yuraChatShouldEnd(false, YURA_HIDDEN_SNAPSHOT)).toBe(false);
  });
});

describe("Y4b 리뷰 3 — 1분마다 다시 읽을 사람", () => {
  it("유라가 보이는 사람만 주기로 다시 읽는다(기다리는 손님 숫자). 아직 한 장이 없으면 읽는다", () => {
    expect(yuraSnapshotPolls({ ...YURA_HIDDEN_SNAPSHOT, chat: true, visible: true })).toBe(true);
    expect(yuraSnapshotPolls(null)).toBe(true);
  });
  it("유라가 안 보이는 사람(스태프 — 채팅 줄만 · 회사 AI 꺼짐)은 주기로 읽지 않는다 — 첫 읽기와 창으로 돌아올 때만", () => {
    expect(yuraSnapshotPolls({ ...YURA_HIDDEN_SNAPSHOT, chat: true })).toBe(false);
    expect(yuraSnapshotPolls(YURA_HIDDEN_SNAPSHOT)).toBe(false);
  });
});

describe("Y4b 리뷰 9 — PC 패널을 닫은 뒤 초점", () => {
  it("사이드바 줄로 열었으면 그 줄로 — 유라가 숨어 있든 아니든", () => {
    for (const hiddenToday of [true, false]) {
      for (const hiddenNow of [true, false]) {
        expect(yuraChatRefocusTarget({ hiddenNow, hiddenToday, origin: "entry" })).toBe("entry");
      }
    }
  });
  it("유라 판으로 열었으면 유라 버튼으로 — 잠깐 숨어 있으면 다시 나타날 때까지 기다린다", () => {
    expect(yuraChatRefocusTarget({ hiddenNow: false, hiddenToday: false, origin: "yura" })).toBe("yura");
    expect(yuraChatRefocusTarget({ hiddenNow: true, hiddenToday: false, origin: "yura" })).toBe("wait");
  });
  it("유라 판으로 연 뒤 오늘 숨겼으면 기다리지 않고 줄로(유라는 오늘 다시 안 나타난다)", () => {
    expect(yuraChatRefocusTarget({ hiddenNow: true, hiddenToday: true, origin: "yura" })).toBe("entry");
  });
});
