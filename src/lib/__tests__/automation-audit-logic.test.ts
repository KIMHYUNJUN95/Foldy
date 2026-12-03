import { describe, expect, it } from "vitest";

import {
  countAutoResends,
  eventPairsToSkip,
  failedRunPatch,
  manualDedupeSuffix,
  scheduledOutcome,
} from "@/lib/automation/delivery-state";
import { isScheduledSendDueNow, missedSendWindow } from "@/lib/automation/schedule";

/**
 * 자동화 실행기 논리 수정(2026-12-03 점검 4a~4e) — 틱과 같은 판정을 순수 함수로 따로 본다.
 * 도메인 계약: docs/product/36-automation-control.md 「점검 수정(2026-12-03)」.
 */

const job = (over: Partial<Parameters<typeof isScheduledSendDueNow>[0]> = {}) => ({
  enabled: true,
  lastDoneOn: null,
  nextWakeAt: null,
  retryUntil: "10:00",
  sendTime: "08:00",
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  ...over,
});
// 2026-12-03(목) 08:30 도쿄
const now = new Date("2026-12-02T23:30:00Z");

describe("4a 정시 발송 — 재시도 대기(nextWakeAt) 전에는 다시 보내지 않는다", () => {
  it("발송 창 안이고 대기 시각이 없거나 지났으면 보낸다", () => {
    expect(isScheduledSendDueNow(job(), now)).toBe(true);
    expect(isScheduledSendDueNow(job({ nextWakeAt: "2026-12-02T23:30:00Z" }), now)).toBe(true);
  });
  it("실패 뒤 5분 대기 중이면 매 분 다시 보내지 않는다", () => {
    expect(isScheduledSendDueNow(job({ nextWakeAt: "2026-12-02T23:33:00Z" }), now)).toBe(false);
  });
  it("발송 창 밖이면 대기 시각과 상관없이 아니다", () => {
    expect(isScheduledSendDueNow(job({ sendTime: "09:00" }), now)).toBe(false);
  });
});

describe("4c 정시 발송 결과 — 마감까지 보내는 중으로 남으면 「결과 모름」 경보", () => {
  it("실패가 있으면 send_failed", () => {
    expect(scheduledOutcome({ failed: 1, inFlight: 0, pastDeadline: false })).toEqual({ alert: "send_failed", done: false });
  });
  it("마감이 지났는데 보내는 중인 줄이 남으면 끝내되 result_unknown 경보", () => {
    expect(scheduledOutcome({ failed: 0, inFlight: 2, pastDeadline: true })).toEqual({ alert: "result_unknown", done: true });
  });
  it("마감 전 보내는 중이면 경보 없이 다시 본다", () => {
    expect(scheduledOutcome({ failed: 0, inFlight: 1, pastDeadline: false })).toEqual({ alert: null, done: false });
  });
  it("다 보냈으면 끝, 경보 없음", () => {
    expect(scheduledOutcome({ failed: 0, inFlight: 0, pastDeadline: false })).toEqual({ alert: null, done: true });
  });
});

describe("4b 실패한 줄 — 중복 방지 키를 놓아 준다(운영 경보 채널 포함)", () => {
  it("키가 있으면 #failed#id 로 바꾸고 원래 키는 meta.retryKey", () => {
    expect(failedRunPatch({ dedupeKey: "system:k:ops", meta: { health: "x" }, reason: "http_500", runId: "r1" })).toEqual({
      dedupe_key: "system:k:ops#failed#r1",
      meta: { health: "x", retryKey: "system:k:ops" },
      reason: "http_500",
      status: "failed",
    });
  });
  it("키가 없으면 null", () => {
    expect(failedRunPatch({ dedupeKey: null, meta: {}, reason: "fetch_failed", runId: "r1" }).dedupe_key).toBeNull();
  });
});

describe("4e 지금 보내기 — 두 번 눌러도 한 번(짧은 구간 키)", () => {
  it("같은 30초 안이면 같은 키, 다음 구간이면 다른 키", () => {
    const a = manualDedupeSuffix("manual", new Date("2026-12-03T00:00:01Z"));
    expect(manualDedupeSuffix("manual", new Date("2026-12-03T00:00:20Z"))).toBe(a);
    expect(manualDedupeSuffix("manual", new Date("2026-12-03T00:00:31Z"))).not.toBe(a);
  });
  it("같은 30초 안이라도 내용이 바뀌었으면 다른 키(고친 정정본은 나간다)", () => {
    const at = new Date("2026-12-03T00:00:01Z");
    expect(manualDedupeSuffix("correction", at, "aaa")).toBe(manualDedupeSuffix("correction", new Date("2026-12-03T00:00:20Z"), "aaa"));
    expect(manualDedupeSuffix("correction", at, "aaa")).not.toBe(manualDedupeSuffix("correction", at, "bbb"));
  });
  it("정정본과 지금 보내기는 서로 막지 않는다", () => {
    const at = new Date("2026-12-03T00:00:01Z");
    expect(manualDedupeSuffix("correction", at)).not.toBe(manualDedupeSuffix("manual", at));
  });
});

describe("4e 하루 재전송 횟수 — 사람이 보낸 정정본은 세지 않는다", () => {
  it("자동 재전송 · 정정본만 분 단위로 센다", () => {
    const rows = [
      { actor_id: null, created_at: "2026-12-03T01:00:10Z", trigger: "resend" },
      { actor_id: null, created_at: "2026-12-03T01:00:40Z", trigger: "resend" },
      { actor_id: null, created_at: "2026-12-03T02:00:00Z", trigger: "correction" },
      { actor_id: "u1", created_at: "2026-12-03T03:00:00Z", trigger: "correction" },
      { actor_id: null, created_at: "2026-12-03T00:00:00Z", trigger: "scheduled" },
    ];
    expect(countAutoResends(rows)).toBe(2);
  });
});

describe("4e 이벤트 겹쳐 보기 — 최근 실패한 예약 × 채널은 재시도에 맡긴다", () => {
  const at = new Date("2026-12-03T03:00:00Z");
  it("보낸 것 · 2시간 안의 실패는 건너뛰고, 오래된 실패는 다시 본다", () => {
    const pairs = eventPairsToSkip(
      [
        { channel_key: "OPS", created_at: "2026-12-03T02:59:00Z", rid: "a", status: "sent" },
        { channel_key: "OPS", created_at: "2026-12-03T02:58:00Z", rid: "b", status: "failed" },
        { channel_key: "OPS", created_at: "2026-12-03T00:30:00Z", rid: "c", status: "failed" },
        { channel_key: null, created_at: "2026-12-03T02:58:00Z", rid: "d", status: "sent" },
      ],
      at,
    );
    expect([...pairs].sort()).toEqual(["a|OPS", "b|OPS"]);
  });
});

describe("5 마지막 재시도 창을 놓친 날 — 한 번 알린다", () => {
  // 2026-12-03(목) 10:01 도쿄 — 발송 창(08:00~10:00) 바로 뒤
  const after = new Date("2026-12-03T01:01:00Z");
  it("오늘 창 안에 깨기로 했는데 못 보내고 창이 지났으면 놓침", () => {
    expect(missedSendWindow(job({ nextWakeAt: "2026-12-03T00:55:00Z" }), after)).toBe(true);
  });
  it("오늘 이미 끝냈으면 아님", () => {
    expect(missedSendWindow(job({ lastDoneOn: "2026-12-03", nextWakeAt: "2026-12-03T00:55:00Z" }), after)).toBe(false);
  });
  it("깨기로 한 시각이 오늘 창 밖이면(시각을 바꿈 · 어제 것) 아님", () => {
    expect(missedSendWindow(job({ nextWakeAt: "2026-12-02T00:55:00Z" }), after)).toBe(false);
    expect(missedSendWindow(job({ nextWakeAt: "2026-12-03T01:30:00Z" }), after)).toBe(false);
  });
  it("오늘이 보내는 요일이 아니면 아님 · 아직 창 안이면 아님", () => {
    expect(missedSendWindow(job({ nextWakeAt: "2026-12-03T00:55:00Z", weekdays: [1] }), after)).toBe(false);
    expect(missedSendWindow(job({ nextWakeAt: "2026-12-03T00:55:00Z" }), new Date("2026-12-03T00:58:00Z"))).toBe(false);
  });
});
