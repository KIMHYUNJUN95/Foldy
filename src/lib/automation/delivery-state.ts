/**
 * 자동화 발송 상태 판정 — **순수하다**(실행기 `runner.ts` 가 DB 를 읽어 넘긴다).
 *
 * 도메인 계약: docs/product/36-automation-control.md 「발송 상태 — 보내는 중 · 정정본 판정」
 */

/** 중복 방지 키가 이미 잡혀 있을 때 — 그 줄이 끝난 것(보냄 · 건너뜀)이면 중복, 아니면 아직 보내는 중(죽었을 수도). */
export function claimConflictKind(existingStatus: string | null | undefined): "duplicate" | "in_flight" {
  return existingStatus === "sent" || existingStatus === "skipped" ? "duplicate" : "in_flight";
}

/** 정시 발송을 오늘 끝낼까 — 실패나 아직 끝나지 않은 줄이 있으면 마감 전까지 다시 본다. */
export function isScheduledRunDone(input: { failed: number; inFlight: number; pastDeadline: boolean }): boolean {
  return (input.failed === 0 && input.inFlight === 0) || input.pastDeadline;
}

/**
 * 정시 발송 결과 — 끝낼지 · 어떤 경보를 낼지(2026-12-03 점검 4c). 마감이 지났는데 「보내는 중」으로 남은 줄이 있으면
 * 도착했는지 알 수 없으므로 끝내되 「결과 모름」 경보를 낸다(전에는 조용히 끝났다).
 */
export function scheduledOutcome(input: { failed: number; inFlight: number; pastDeadline: boolean }): {
  done: boolean;
  alert: "send_failed" | "result_unknown" | null;
} {
  const done = isScheduledRunDone(input);
  if (input.failed > 0) return { alert: "send_failed", done };
  if (input.pastDeadline && input.inFlight > 0) return { alert: "result_unknown", done };
  return { alert: null, done };
}

/** 실패한 실행 줄 고치기 — 중복 방지 키를 놓아 주고(`#failed#id`) 원래 키는 `meta.retryKey` 에 남긴다. */
export function failedRunPatch(input: { dedupeKey: string | null; runId: string; meta: Record<string, unknown>; reason: string }): {
  dedupe_key: string | null;
  meta: Record<string, unknown>;
  reason: string;
  status: "failed";
} {
  return {
    dedupe_key: input.dedupeKey ? `${input.dedupeKey}#failed#${input.runId}` : null,
    meta: { ...input.meta, retryKey: input.dedupeKey },
    reason: input.reason,
    status: "failed",
  };
}

/**
 * 「지금 보내기」 · 「정정본 보내기」 중복 방지 꼬리 — 30초 구간 + 보낼 내용 지문(2026-12-03 점검 4e).
 * 같은 내용을 두 번 누름 · 두 탭에서 같이 누름은 한 통, 그 사이 담당자를 고친 정정본은 내용이 달라 나간다.
 */
const MANUAL_DEDUPE_MS = 30_000;

export function manualDedupeSuffix(trigger: "manual" | "correction", now: Date, contentKey = ""): string {
  const bucket = `${trigger}@${Math.floor(now.getTime() / MANUAL_DEDUPE_MS)}`;
  return contentKey ? `${bucket}#${contentKey}` : bucket;
}

/** 하루 재전송 상한에 세는 횟수 — 자동 재전송 · 자동 정정본만(사람이 보낸 것 = actor_id 있음은 빼고), 같은 분은 한 번. */
export function countAutoResends(rows: Array<{ trigger: string; actor_id: string | null; created_at: string }>): number {
  return new Set(
    rows.filter((row) => !row.actor_id && (row.trigger === "resend" || row.trigger === "correction")).map((row) => row.created_at.slice(0, 16)),
  ).size;
}

/** 이벤트 알림 실패분 재시도 창 — 이 안의 실패는 재시도가 맡는다. */
export const EVENT_RETRY_WINDOW_MS = 2 * 60 * 60 * 1000;

/**
 * 이벤트 훑기가 건너뛸 「예약 | 채널」 — 이미 보낸 것 + 재시도 창 안에서 실패한 것(재시도가 맡는다, 2026-12-03 점검 4e).
 * 실패한 줄을 겹쳐 보기가 다시 보내면 재시도와 둘이 같은 알림을 두드린다.
 */
export function eventPairsToSkip(
  rows: Array<{ channel_key: string | null; rid: string | null; status: string; created_at: string }>,
  now: Date,
): Set<string> {
  const floor = now.getTime() - EVENT_RETRY_WINDOW_MS;
  const pairs = new Set<string>();
  for (const row of rows) {
    if (!row.rid || !row.channel_key) continue;
    if (row.status === "sent" || (row.status === "failed" && Date.parse(row.created_at) >= floor)) pairs.add(`${row.rid}|${row.channel_key}`);
  }
  return pairs;
}

export type SentRunRow = {
  id: string;
  channel_key: string | null;
  locale: string | null;
  meta: Record<string, unknown>;
};

export function targetKey(channelKey: string, locale: string): string {
  return `${channelKey}|${locale}`;
}

/** 받는 곳 × 언어마다 마지막으로 보낸 줄. `rows` 는 최근 것부터. */
export function latestSentByTarget(rows: SentRunRow[]): Map<string, SentRunRow> {
  const latest = new Map<string, SentRunRow>();
  for (const row of rows) {
    if (!row.channel_key || !row.locale) continue;
    const key = targetKey(row.channel_key, row.locale);
    if (!latest.has(key)) latest.set(key, row);
  }
  return latest;
}

/**
 * 변동 재전송 · 정정본을 받을 곳과 그 중복 방지 꼬리.
 *
 * - 받는 곳 × 언어마다 **그곳에 마지막으로 보낸 내용**과 비교한다 — 한 곳만 실패했으면 그곳만 다시 받는다.
 * - 꼬리 = `<prefix>:<그곳에 마지막으로 보낸 줄 id>:<지문>` — A → B → A → B 처럼 같은 내용으로 되돌아가도 「직전에 보낸 줄」이
 *   달라 키가 새로 생긴다. 같은 판정이 두 번 돌면(틱 겹침 · 재시도) 같은 키라 한 통만 나간다.
 * - 오늘 아직 아무것도 못 받은 곳은 다른 곳에 정정본이 나갈 때만 같이 받는다.
 */
export function planFollowUpTargets(input: {
  targets: Array<{ channelKey: string; locale: string }>;
  latest: Map<string, SentRunRow>;
  differs: (meta: Record<string, unknown>) => boolean;
  prefix: string;
  fingerprint: string;
}): Map<string, string> {
  const plan = new Map<string, string>();
  const neverSent: string[] = [];
  for (const target of input.targets) {
    const key = targetKey(target.channelKey, target.locale);
    const last = input.latest.get(key);
    if (!last) neverSent.push(key);
    else if (input.differs(last.meta)) plan.set(key, `${input.prefix}:${last.id}:${input.fingerprint}`);
  }
  if (plan.size > 0) for (const key of neverSent) plan.set(key, `${input.prefix}:none:${input.fingerprint}`);
  return plan;
}
