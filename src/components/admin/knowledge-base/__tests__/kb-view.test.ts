import { describe, expect, it } from "vitest";
import type { AccessCodeStatus, KbCandidate, KbItemInput, KbItemSummary } from "@/lib/ai/kb-types";
import {
  accessRowsFor,
  canMergeCandidates,
  candidateAnswer,
  dayBefore,
  endingOn,
  groupCandidates,
  kbApproveRetry,
  kbCell,
  kbCoverage,
  kbDeferredSettles,
  kbDetailAfterSave,
  kbErrorKey,
  kbNeedsRefresh,
  kbRetryMayOpen,
  kbUndoOutcome,
  orderedLanguages,
  pendingByCell,
  rowMatches,
  shortDate,
  textMatches,
  topicLabel,
} from "../kb-view";

const TODAY = "2026-12-15";

function item(over: Partial<KbItemSummary>): KbItemSummary {
  return {
    id: "i1",
    topicKey: "wifi",
    scope: "building",
    buildingId: "b1",
    roomId: null,
    audience: "booked",
    status: "approved",
    state: "active",
    validFrom: null,
    validUntil: null,
    languages: [{ lang: "ko", machineTranslated: false }],
    translatedLangs: [],
    usage30d: 0,
    placeholders: [],
    version: 1,
    source: "manual",
    updatedAt: "2026-12-01T00:00:00Z",
    ...over,
  };
}

function cand(over: Partial<KbCandidate>): KbCandidate {
  return {
    id: "c1",
    source: "handoff",
    topicKey: "wifi",
    buildingId: "b1",
    roomId: null,
    question: null,
    answer: "답",
    bodies: {},
    groupKey: "wifi|b1",
    createdAt: "2026-12-10T00:00:00Z",
    ...over,
  };
}

const wifi = { key: "wifi", neverAuto: false };
const none = new Map<string, number>();

describe("kbCell — 상태 말 하나(승인 · 공통 · 비어 있음 · — · 사람이 답함)", () => {
  it("자동 금지 주제는 늘 「사람이 답함」", () => {
    const grid = { today: TODAY, items: [item({})] };
    expect(kbCell(grid, { key: "wifi", neverAuto: true }, "b1", none).tone).toBe("human");
  });

  it("건물 답 → 승인, 회사 답만 → 공통, 둘 다 없고 대기 후보 → 비어 있음, 아무것도 없으면 —", () => {
    const org = item({ id: "o", scope: "org", buildingId: null });
    expect(kbCell({ today: TODAY, items: [item({}), org] }, wifi, "b1", none).tone).toBe("approved");
    expect(kbCell({ today: TODAY, items: [org] }, wifi, "b1", none)).toMatchObject({ tone: "common", item: { id: "o" } });
    const pending = pendingByCell([cand({})]);
    expect(kbCell({ today: TODAY, items: [] }, wifi, "b1", pending)).toMatchObject({ tone: "empty", pending: 1 });
    expect(kbCell({ today: TODAY, items: [] }, wifi, "b1", none).tone).toBe("none");
  });

  it("방 답만 있어도 건물 칸은 승인(방 수 표시), 승인 전 · 직원 전용 · 끝난 항목은 안 센다", () => {
    const room = item({ id: "r", scope: "room", roomId: "r1" });
    expect(kbCell({ today: TODAY, items: [room] }, wifi, "b1", none)).toMatchObject({ tone: "approved", item: null, roomItems: 1 });
    for (const off of [item({ status: "draft", state: "draft" }), item({ audience: "staff_only" }), item({ state: "ended" })]) {
      expect(kbCell({ today: TODAY, items: [off] }, wifi, "b1", none).tone).toBe("none");
    }
  });

  it("회사 열 — 회사 답이면 승인, 없고 건물 답만 있으면 「건물마다」", () => {
    const org = item({ id: "o", scope: "org", buildingId: null, translatedLangs: ["en"] });
    expect(kbCell({ today: TODAY, items: [org] }, wifi, null, none)).toMatchObject({ tone: "approved", translated: true });
    expect(kbCell({ today: TODAY, items: [item({})] }, wifi, null, none).tone).toBe("perBuilding");
    expect(kbCell({ today: TODAY, items: [] }, wifi, null, pendingByCell([cand({ buildingId: null })])).tone).toBe("empty");
  });
});

describe("기간 · 날짜", () => {
  it("7일 안에 끝나면 곧 끝남 날짜, 그보다 멀거나 지났으면 null", () => {
    expect(endingOn(item({ validUntil: "2026-12-22" }), TODAY)).toBe("2026-12-22");
    expect(endingOn(item({ validUntil: "2026-12-23" }), TODAY)).toBeNull();
    expect(endingOn(item({ validUntil: "2026-12-14" }), TODAY)).toBeNull();
    expect(endingOn(null, TODAY)).toBeNull();
  });

  it("dayBefore 는 월 · 해를 넘겨도 맞다(정책 바뀜: 새 답 전날 끝)", () => {
    expect(dayBefore("2027-01-01")).toBe("2026-12-31");
    expect(dayBefore("2028-03-01")).toBe("2028-02-29");
    expect(shortDate("2026-01-05")).toBe("1/5");
  });
});

describe("채운 정도 · 줄 거르기", () => {
  it("사람이 답하는 주제를 빼고 (주제 × 건물) 중 승인 · 공통 칸 비율", () => {
    const grid = {
      today: TODAY,
      topics: [
        { key: "wifi", name: null, custom: false, neverAuto: false },
        { key: "parking", name: null, custom: false, neverAuto: false },
        { key: "cancellation", name: null, custom: false, neverAuto: true },
      ],
      buildings: [
        { id: "b1", canonicalName: "A", name: "A", rooms: [] },
        { id: "b2", canonicalName: "B", name: "B", rooms: [] },
      ],
      items: [item({}), item({ id: "o", topicKey: "parking", scope: "org", buildingId: null })],
    };
    expect(kbCoverage(grid)).toBe(75);
    expect(kbCoverage({ ...grid, buildings: [] })).toBeNull();
  });

  it("필터 — 살펴볼 것(비어 있음 · 대기) · 곧 끝남 · 번역", () => {
    const base = { tone: "approved" as const, item: null, roomItems: 0, translated: false, endingOn: null, pending: 0 };
    expect(rowMatches("all", [base])).toBe(true);
    expect(rowMatches("attention", [base])).toBe(false);
    expect(rowMatches("attention", [{ ...base, pending: 2 }])).toBe(true);
    expect(rowMatches("attention", [{ ...base, tone: "empty" }])).toBe(true);
    expect(rowMatches("ending", [{ ...base, endingOn: "2026-12-20" }])).toBe(true);
    expect(rowMatches("translated", [{ ...base, translated: true }])).toBe(true);
    expect(textMatches("  WI ", ["Wi-Fi"])).toBe(true);
    expect(textMatches("", [])).toBe(true);
    expect(textMatches("주차", ["와이파이", null])).toBe(false);
  });
});

describe("승인 대기 — 묶음 · 합치기", () => {
  it("주제 모르는 후보는 표 칸 숫자에 안 센다", () => {
    const counts = pendingByCell([cand({}), cand({ id: "c2" }), cand({ id: "c3", topicKey: null })]);
    expect(counts.get("wifi|b1")).toBe(2);
    expect(counts.size).toBe(1);
  });

  it("묶음은 최근 후보가 있는 묶음 먼저, 같은 묶음끼리만 합쳐 승인", () => {
    const a = cand({ id: "a", createdAt: "2026-12-01T00:00:00Z" });
    const b = cand({ id: "b", groupKey: "parking|b1", createdAt: "2026-12-12T00:00:00Z" });
    const c = cand({ id: "c", createdAt: "2026-12-11T00:00:00Z" });
    expect(groupCandidates([a, b, c]).map((g) => g.map((x) => x.id))).toEqual([["b"], ["c", "a"]]);
    expect(canMergeCandidates([a, c])).toBe(true);
    expect(canMergeCandidates([a, b])).toBe(false);
    expect(canMergeCandidates([a])).toBe(false);
  });

  it("답 글 — answer › 기본 언어 bodies › 아무 언어", () => {
    expect(candidateAnswer(cand({ answer: "A" }), "ko")).toBe("A");
    expect(candidateAnswer(cand({ answer: null, bodies: { en: "E", ko: "K" } }), "ko")).toBe("K");
    expect(candidateAnswer(cand({ answer: null, bodies: { en: "E" } }), "ko")).toBe("E");
    expect(candidateAnswer(cand({ answer: null, bodies: {} }), "ko")).toBe("");
  });
});

describe("이름 · 언어 · 오류 키", () => {
  it("회사가 붙인 주제 이름 › i18n › 키", () => {
    expect(topicLabel({ key: "wifi", name: "인터넷" }, { wifi: "와이파이" })).toBe("인터넷");
    expect(topicLabel({ key: "wifi", name: null }, { wifi: "와이파이" })).toBe("와이파이");
    expect(topicLabel({ key: "custom_x", name: null }, {})).toBe("custom_x");
  });

  it("기본 언어 먼저, 겹치면 한 번만", () => {
    expect(orderedLanguages("ja", ["en", "ja", "ko"])).toEqual(["ja", "en", "ko"]);
  });

  it("모르는 오류는 failed", () => {
    expect(kbErrorKey("secret_like")).toBe("secret_like");
    expect(kbErrorKey("boom")).toBe("failed");
  });
});

describe("방 비밀번호 줄(결정 11)", () => {
  const building = { id: "b1", rooms: [{ id: "r1", label: "101" }, { id: "r2", label: "102" }] };
  const code = (over: Partial<AccessCodeStatus>): AccessCodeStatus => ({
    id: "k1",
    buildingId: "b1",
    roomId: "r1",
    kind: "entry",
    last2: "42",
    needsReview: false,
    sourceLabel: null,
    updatedAt: "2026-12-01T00:00:00Z",
    ...over,
  });

  it("출입 방법 · 와이파이 주제만, 다른 주제는 줄 없음", () => {
    expect(accessRowsFor("parking", building, [code({})]).rows).toEqual([]);
  });

  it("건물 공용 줄 먼저, 방마다 있음/없음, 다른 건물 · 다른 종류는 빼고 「확인 필요」는 따로 센다", () => {
    const codes = [
      code({ id: "shared", roomId: null }),
      code({ id: "k1" }),
      code({ id: "other", buildingId: "b2" }),
      code({ id: "wifi", kind: "wifi_password" }),
      code({ id: "review", roomId: null, needsReview: true, sourceLabel: "옛 101" }),
    ];
    const { rows, needsReview } = accessRowsFor("check_in_method", building, codes);
    expect(rows.map((r) => [r.roomId, r.code?.id ?? null])).toEqual([
      [null, "shared"],
      ["r1", "k1"],
      ["r2", null],
    ]);
    expect(needsReview).toBe(1);
  });

  it("와이파이는 방마다 이름 · 비밀번호 두 줄", () => {
    const { rows } = accessRowsFor("wifi", building, []);
    expect(rows.map((r) => `${r.roomId}:${r.kind}`)).toEqual(["r1:wifi_name", "r1:wifi_password", "r2:wifi_name", "r2:wifi_password"]);
  });
});

describe("되돌리기 토스트와 보내기 (리뷰 1)", () => {
  const op = { label: "Undo", onAction: () => undefined };
  const other = { label: "Undo", onAction: () => undefined };

  it("그 일의 토스트가 보이는 동안(멈춤 포함)은 보내지 않는다", () => {
    expect(kbDeferredSettles(op, op)).toBe(false);
  });
  it("토스트가 사라지거나 다른 토스트로 바뀌면 보낸다", () => {
    expect(kbDeferredSettles(op, null)).toBe(true);
    expect(kbDeferredSettles(op, undefined)).toBe(true);
    expect(kbDeferredSettles(op, other)).toBe(true);
  });
  it("기다리는 일이 없으면 보낼 것도 없다", () => {
    expect(kbDeferredSettles(null, op)).toBe(false);
    expect(kbDeferredSettles(null, null)).toBe(false);
  });
  it("이미 보낸 뒤 누른 되돌리기는 「이미 처리됨」", () => {
    expect(kbUndoOutcome(op, op)).toBe("undo");
    expect(kbUndoOutcome(null, op)).toBe("already");
    expect(kbUndoOutcome(other, op)).toBe("already");
  });
});

describe("늦게 보낸 승인 실패 (리뷰 3)", () => {
  const input: KbItemInput = {
    topicKey: "wifi",
    scope: "building",
    buildingId: "b1",
    roomId: null,
    texts: [{ lang: "ko", body: "고친 답" }],
    replacesItemId: null,
  };
  it("고친 글 · 주제 · 범위 · 오류를 그대로 들고 다시 연다", () => {
    const retry = kbApproveRetry(["c1", "c2"], input, { ok: false, error: "conflict", conflictItemId: "i9" });
    expect(retry).toEqual({
      ids: ["c1", "c2"],
      topicKey: "wifi",
      scope: "building",
      answer: "고친 답",
      texts: [{ lang: "ko", body: "고친 답" }],
      failure: { ok: false, error: "conflict", conflictItemId: "i9" },
    });
  });
  it("비밀값 오류도 다시 연다, 이미 결정된 후보는 열지 않는다", () => {
    expect(kbApproveRetry(["c1"], input, { ok: false, error: "secret_like" })?.failure.error).toBe("secret_like");
    expect(kbApproveRetry(["c1"], input, { ok: false, error: "already_decided" })).toBeNull();
  });
  it("충돌 · 낡음 · 이미 결정은 표를 다시 받는다", () => {
    expect(kbNeedsRefresh("conflict")).toBe(true);
    expect(kbNeedsRefresh("stale")).toBe(true);
    expect(kbNeedsRefresh("already_decided")).toBe(true);
    expect(kbNeedsRefresh("secret_like")).toBe(false);
    expect(kbNeedsRefresh("failed")).toBe(false);
  });
});

describe("저장 뒤 지금 답 (리뷰 5)", () => {
  it("지금 답을 고쳤으면 바로 넣는다", () => {
    expect(kbDetailAfterSave("i1", "i1")).toBe("set");
  });
  it("미래 날짜 새 답이면 지금 답을 다시 받는다", () => {
    expect(kbDetailAfterSave("i2", "i1")).toBe("refetch");
  });
  it("지금 답이 없으면 표를 새로 받은 뒤 정한다", () => {
    expect(kbDetailAfterSave("i2", null)).toBe("skip");
  });
});

describe("실패한 승인 패널 다시 열기 (재리뷰 1)", () => {
  it("패널이 닫혀 있으면 연다", () => {
    expect(kbRetryMayOpen(null, ["c1"], "c2")).toBe(true);
  });
  it("그 후보나 승인 뒤 넘어간 다음 후보를 보고 있으면 연다", () => {
    expect(kbRetryMayOpen({ kind: "candidate", ids: ["c1"] }, ["c1"], "c2")).toBe(true);
    expect(kbRetryMayOpen({ kind: "candidate", ids: ["c2"] }, ["c1"], "c2")).toBe(true);
    expect(kbRetryMayOpen({ kind: "candidate", ids: ["c1", "c3"] }, ["c1", "c3"], null)).toBe(true);
  });
  it("다른 칸 · 다른 후보를 보고 있으면 열지 않는다(토스트로 알림)", () => {
    expect(kbRetryMayOpen({ kind: "cell" }, ["c1"], "c2")).toBe(false);
    expect(kbRetryMayOpen({ kind: "candidate", ids: ["c9"] }, ["c1"], "c2")).toBe(false);
    expect(kbRetryMayOpen({ kind: "candidate", ids: ["c2"] }, ["c1"], null)).toBe(false);
  });
});
