import { describe, expect, it } from "vitest";
import type { KbImportJob, KbImportJobItem } from "@/lib/ai/kb-types";
import { toKbCandidate } from "@/lib/ai/kb-model";
import { canMergeCandidates, kbApproveRetry } from "../kb-view";
import {
  groupJobItems,
  kbImportButton,
  kbImportDay,
  kbImportTime,
  kbJobDoneToast,
  kbJobErrorKey,
  kbJobFinished,
  kbJobStartLabel,
  kbJobTone,
  kbRunErrorToast,
  kbRunSucceeded,
  kbWatchStep,
  knownKey,
} from "../kb-import-view";

const job = (over: Partial<KbImportJob> = {}): KbImportJob => ({
  id: "j1",
  trigger: "manual",
  status: "done",
  runDate: "2026-12-15",
  attempt: 1,
  startedAt: "2026-12-14T18:30:00Z",
  finishedAt: "2026-12-14T18:31:00Z",
  created: 0,
  skipped: 0,
  failed: 0,
  deferred: 0,
  errorCode: null,
  ...over,
});

const NOW = new Date("2026-12-15T03:00:00Z");

describe("「지금 가져오기」 버튼 상태", () => {
  it("권한 없음(매니저 · 지원 보기) → 숨김", () => {
    expect(kbImportButton({ canRun: false, running: true, cooldownUntil: null, needsConsent: false }, NOW)).toEqual({ kind: "hidden" });
  });
  it("도는 중 · 보내는 중 → running", () => {
    expect(kbImportButton({ canRun: true, running: true, cooldownUntil: null, needsConsent: false }, NOW).kind).toBe("running");
    expect(kbImportButton({ canRun: true, running: false, cooldownUntil: null, needsConsent: false }, NOW, true).kind).toBe("running");
  });
  it("동의가 빠졌으면 누르기 전에 이유 — 쉬는 시간보다 먼저, 권한 없는 사람에게는 어드민에게 알리라고", () => {
    const status = { canRun: true, running: false, cooldownUntil: "2026-12-15T03:10:00Z", needsConsent: true };
    expect(kbImportButton(status, NOW)).toEqual({ kind: "consent", staff: false });
    expect(kbImportButton({ ...status, canRun: false }, NOW)).toEqual({ kind: "consent", staff: true });
    expect(kbImportButton({ ...status, running: true }, NOW)).toEqual({ kind: "running" });
    expect(kbJobErrorKey("consent_required")).toBe("consent_required");
  });
  it("쉬는 시간이 남았으면 cooldown, 지났으면 ready", () => {
    expect(kbImportButton({ canRun: true, running: false, cooldownUntil: "2026-12-15T03:10:00Z", needsConsent: false }, NOW)).toEqual({
      kind: "cooldown",
      retryAt: "2026-12-15T03:10:00Z",
    });
    expect(kbImportButton({ canRun: true, running: false, cooldownUntil: "2026-12-15T02:59:00Z", needsConsent: false }, NOW).kind).toBe("ready");
  });
});

describe("실행 결과 말", () => {
  it("상태 → 말", () => {
    expect(kbJobTone(job({ status: "running" }))).toBe("running");
    expect(kbJobTone(job({ status: "queued" }))).toBe("running");
    expect(kbJobTone(job({ status: "cancelled" }))).toBe("cancelled");
    expect(kbJobTone(job({ status: "failed" }))).toBe("failed");
    expect(kbJobTone(job({ deferred: 2 }))).toBe("partial");
    expect(kbJobTone(job({ errorCode: "mask_unavailable" }))).toBe("partial");
    expect(kbJobTone(job({ created: 3 }))).toBe("done");
  });
  it("모르는 오류 코드는 failed 로, 없으면 null", () => {
    expect(kbJobErrorKey("no_connection")).toBe("no_connection");
    expect(kbJobErrorKey("weird")).toBe("failed");
    expect(kbJobErrorKey(null)).toBeNull();
  });
  it("항목은 정한 순서로 묶고 빈 묶음은 뺀다", () => {
    const item = (outcome: KbImportJobItem["outcome"], id: string): KbImportJobItem => ({
      id,
      sourceKind: "beds24_property_texts",
      itemKey: id,
      buildingId: null,
      field: "house_rules",
      lang: "ja",
      outcome,
      reasonKey: null,
      altKey: null,
      candidateId: null,
    });
    const groups = groupJobItems([item("skipped", "a"), item("imported", "b"), item("skipped", "c")]);
    expect(groups.map((g) => [g.outcome, g.items.length])).toEqual([
      ["imported", 1],
      ["skipped", 2],
    ]);
  });
  it("사전에 없는 키는 그리지 않는다", () => {
    const dict = { house_rules: "x" } as const;
    expect(knownKey("house_rules", dict)).toBe("house_rules");
    expect(knownKey("toString", dict)).toBeNull();
    expect(knownKey(null, dict)).toBeNull();
  });
});

describe("「지금 가져오기」 토스트", () => {
  it("새 후보 · 새 것 없음 · 실행 오류 · 거부", () => {
    expect(kbJobDoneToast(job({ created: 2 }))).toEqual({ kind: "created", n: 2 });
    expect(kbJobDoneToast(job())).toEqual({ kind: "nothing_new" });
    expect(kbJobDoneToast(job({ status: "cancelled", errorCode: "no_connection" }))).toEqual({ kind: "job_error", key: "no_connection" });
    // 일부 실패여도 만든 후보가 있으면 「n개 만듦」이 먼저.
    expect(kbJobDoneToast(job({ created: 1, errorCode: "mask_unavailable" }))).toEqual({ kind: "created", n: 1 });
    expect(kbRunErrorToast("cooldown")).toEqual({ kind: "import_error", key: "cooldown" });
    expect(kbRunErrorToast("forbidden")).toEqual({ kind: "error", key: "forbidden" });
  });
  it("동의가 빠져 못 시작하면 「AI 꺼짐」이 아니라 동의 안내", () => {
    expect(kbRunErrorToast("ai_disabled", true)).toEqual({ kind: "needs_consent" });
    expect(kbRunErrorToast("ai_disabled")).toEqual({ kind: "import_error", key: "ai_disabled" });
  });
  it("시작 직후(running · queued)는 아직 끝나지 않음 — 결과 토스트는 끝난 실행에서만", () => {
    expect(kbJobFinished(job({ status: "running" }))).toBe(false);
    expect(kbJobFinished(job({ status: "queued" }))).toBe(false);
    expect(kbJobFinished(job({ status: "done" }))).toBe(true);
    expect(kbJobFinished(job({ status: "failed" }))).toBe(true);
  });
  it("성공 햅틱은 서버가 끝냈다고 할 때만", () => {
    expect(kbRunSucceeded({ kind: "created", n: 1 })).toBe(true);
    expect(kbRunSucceeded({ kind: "nothing_new" })).toBe(true);
    expect(kbRunSucceeded({ kind: "job_error", key: "failed" })).toBe(false);
    expect(kbRunSucceeded({ kind: "import_error", key: "busy" })).toBe(false);
  });
});

describe("직접 실행 지켜보기", () => {
  it("지켜보던 실행이 끝났으면 그 결과", () => {
    expect(kbWatchStep("j1", true, [job({ created: 3 })])).toEqual({ kind: "done", toast: { kind: "created", n: 3 } });
    expect(kbWatchStep("j1", false, [job({ status: "failed", errorCode: "failed" })])).toEqual({ kind: "done", toast: { kind: "job_error", key: "failed" } });
  });
  it("아직 도는 중이면 기다림", () => {
    expect(kbWatchStep("j1", true, [job({ status: "running" })])).toEqual({ kind: "wait" });
    expect(kbWatchStep("j1", true, [])).toEqual({ kind: "wait" });
  });
  it("죽은 실행(줄은 running, 서버는 도는 중 아님) → 멈춤, 성공 토스트 없음", () => {
    expect(kbWatchStep("j1", false, [job({ status: "running" })])).toEqual({ kind: "stopped" });
    expect(kbWatchStep("j1", false, [job({ id: "other" })])).toEqual({ kind: "stopped" });
  });
});

describe("시각은 회사 시간대 벽시계로", () => {
  it("UTC 18:30 → 도쿄 다음 날 03:30, 뉴욕은 같은 날 13:30", () => {
    expect(kbImportTime("2026-12-14T18:30:00Z", "en-US", "Asia/Tokyo")).toBe("12/15, 03:30");
    expect(kbImportTime("2026-12-14T18:30:00Z", "en-US", "America/New_York", false)).toBe("13:30");
    expect(kbImportDay("2026-12-14T18:30:00Z", "en-US", "Asia/Tokyo")).toBe("12/15");
    expect(kbImportDay("2026-12-14T18:30:00Z", "en-US", "America/New_York")).toBe("12/14");
  });
  it("빈 값 · 이상한 값은 —", () => {
    expect(kbImportTime(null, "ko-KR", "Asia/Tokyo")).toBe("—");
    expect(kbImportDay("nope", "ko-KR", "Asia/Tokyo")).toBe("—");
  });
  it("회사 시간대 없음 · 잘못된 이름 → — (화면이 멈추지 않음)", () => {
    expect(kbImportTime("2026-12-14T18:30:00Z", "en-US", null)).toBe("—");
    expect(kbImportDay("2026-12-14T18:30:00Z", "en-US", null)).toBe("—");
    expect(kbImportTime("2026-12-14T18:30:00Z", "en-US", "Mars/Olympus")).toBe("—");
    expect(kbImportDay("2026-12-14T18:30:00Z", "en-US", "Mars/Olympus")).toBe("—");
  });
  it("시작 칸 — 시작 못 한 실행 · 시간대 없음은 그날 회사 날짜", () => {
    expect(kbJobStartLabel(job(), "en-US", "Asia/Tokyo")).toBe("12/15, 03:30");
    expect(kbJobStartLabel(job({ startedAt: null }), "en-US", "Asia/Tokyo")).toBe("12/15");
    expect(kbJobStartLabel(job(), "en-US", null)).toBe("12/15");
    expect(kbJobStartLabel(job({ startedAt: null, runDate: "bad" }), "en-US", "Asia/Tokyo")).toBe("—");
  });
});

describe("가져온 후보 모양", () => {
  it("Beds24 숙소 글 — 칸 이름 · 언어별 글 · 자료와 다름", () => {
    const c = toKbCandidate({
      id: "c1",
      source: "beds24_import",
      topic_key: "house_rules",
      building_id: null,
      room_id: null,
      draft_body: { kind: "beds24_text", external_property_id: "123", field: "house_rules", bodies: { ja: "禁煙", en: "No smoking" } },
      created_at: "2026-12-15T00:00:00Z",
      differs_from_item_id: "item-1",
    });
    expect(c.importDraft).toEqual({ kind: "beds24_text", externalPropertyId: "123", field: "house_rules" });
    expect(c.bodies).toEqual({ ja: "禁煙", en: "No smoking" });
    expect(c.differsFromItemId).toBe("item-1");
  });
  it("지난 답장 — 횟수는 최소 1, 다른 후보는 importDraft 없음", () => {
    const past = toKbCandidate({
      id: "c2",
      source: "past_conversation",
      topic_key: null,
      building_id: null,
      room_id: null,
      draft_body: { kind: "past_reply", question: "q", answer: "a", count: 0, lang: "ko", latest_at: "2026-12-01T00:00:00Z" },
      created_at: "2026-12-15T00:00:00Z",
    });
    expect(past.importDraft).toEqual({ kind: "past_reply", count: 1, lang: "ko", latestAt: "2026-12-01T00:00:00Z" });
    expect(past.differsFromItemId).toBeNull();
    const plain = toKbCandidate({ id: "c3", source: "handoff", topic_key: null, building_id: null, room_id: null, draft_body: { answer: "x" }, created_at: "x" });
    expect(plain.importDraft).toBeNull();
  });
  it("합쳐 승인 — Beds24 숙소 글 · 자료와 다름은 빼고, 같은 묶음 보통 후보만", () => {
    const base = { source: "handoff" as const, topic_key: null, building_id: null, room_id: null, draft_body: { answer: "x" }, created_at: "2026-12-15T00:00:00Z" };
    const a = toKbCandidate({ ...base, id: "a" });
    const b = toKbCandidate({ ...base, id: "b" });
    const beds = toKbCandidate({ ...base, id: "c", source: "beds24_import" as const, draft_body: { kind: "beds24_text", external_property_id: "1", field: "house_rules", bodies: { ja: "x" } } });
    const differs = toKbCandidate({ ...base, id: "d", differs_from_item_id: "item-1" });
    expect(canMergeCandidates([a, { ...b, groupKey: a.groupKey }])).toBe(true);
    expect(canMergeCandidates([a, { ...beds, groupKey: a.groupKey }])).toBe(false);
    expect(canMergeCandidates([a, { ...differs, groupKey: a.groupKey }])).toBe(false);
  });
  it("늦게 보낸 승인이 실패하면 언어별 글을 모두 들고 다시 연다", () => {
    const retry = kbApproveRetry(["c1"], { topicKey: "house_rules", scope: "org", texts: [{ lang: "ja", body: "禁煙" }, { lang: "en", body: "No smoking" }] }, { ok: false, error: "conflict" });
    expect(retry?.texts).toHaveLength(2);
  });
});
