/**
 * 지식베이스 「답변 필요」 순수 판정(51 F2 · F29, 51a §10-19) — 서버 import 없음(화면 · 서버 · 시험 공용).
 *
 * - 재료는 자동 응답 기록 중 **주제는 알지만 승인된 답을 못 찾은** 고객 글(답이 없는 주제는 `answer-core.ts` 의 `recordGapTopic` 이 적는다). 주제를 못 고른 글은 들어오지 않는다.
 * - 끝난 질문: 그 건물에 쓰이는 답이 질문 **뒤에** 승인됐거나, 직원이 제외했다. 저장하지 않고 볼 때마다 셈한다 — 답을 지우면 다시 보인다.
 * - AI 는 건물 답과 회사 공통 답을 함께 읽는다 — 어느 쪽이든 질문 뒤에 승인되면 끝난 것이고, 보완할 답은 건물 답이 먼저다.
 */

/** 목록이 읽는 가장 긴 기간(일) — 제외 내역 · 「한 번만 알림」도 이 안에서 본다. */
export const KB_GAP_LOOKBACK_DAYS = 90;
export const KB_GAP_PERIODS = [7, 30, KB_GAP_LOOKBACK_DAYS] as const;
/** 답 표 · 보기 이름 옆 숫자가 세는 기간. */
export const KB_GAP_DEFAULT_DAYS = 30;
/** 패널이 한 번에 여는 질문 수. */
export const KB_GAP_DETAIL_MAX = 20;
export const KB_GAP_ALERT_DAYS = [3, 7, 14, 30] as const;
export const KB_GAP_ALERT_COUNTS = [2, 3, 5, 10] as const;

/** 자동 응답 기록에서 「답을 못 찾음」을 뜻하는 이유. */
const GAP_REASONS: ReadonlySet<string> = new Set(["no_answer", "no_evidence"]);

export type KbGapKind = "missing" | "partial";
export type KbGapAlert = { enabled: boolean; days: number; count: number };

export type KbGapQuestion = { messageId: string; topicKey: string; buildingId: string | null; at: string };
/** 한 주제에서 고른 건물들의 질문(null = 건물을 모르는 대화). */
export type KbGapScope = { topicKey: string; buildingIds: readonly (string | null)[] };

/** 한 주제 · 한 건물의 남은 질문. */
export type KbGapGroup = {
  topicKey: string;
  /** null = 건물을 모르는 대화. */
  buildingId: string | null;
  kind: KbGapKind;
  /** 지금 이 건물에 쓰이는 답(건물 › 회사 공통). 객실 답만 있거나 없으면 null. */
  currentItemId: string | null;
  /** 최근 것부터. */
  times: string[];
  latestMessageId: string;
};

export type KbGapAnswer = { id: string; topicKey: string; scope: "org" | "building" | "room"; buildingId: string | null; audience: "booked" | "inquiry"; approvedAt: string | null };

export function isGapReply(row: { topic_key: string | null; body: string | null; reason_codes: readonly string[] | null }): boolean {
  return row.topic_key !== null && !row.body && (row.reason_codes ?? []).some((code) => GAP_REASONS.has(code));
}

const byRecent = (a: { at: string }, b: { at: string }) => Date.parse(b.at) - Date.parse(a.at);
const latest = (answers: readonly KbGapAnswer[]) =>
  answers.reduce<KbGapAnswer | null>((best, each) => (!best || Date.parse(each.approvedAt ?? "") > Date.parse(best.approvedAt ?? "") ? each : best), null);

/**
 * 이 주제 · 건물에 지금 쓰이는 답. `answers` 는 지금 쓰이는(승인 · 기간 안 · 직원 전용 아님) 답만.
 * AI 는 회사 공통 답과 건물 답을 함께 읽는다(좁은 답이 이김) — 어느 쪽이든 질문 뒤에 승인되면 끝난 것이다. `current` 는 보완할 답(건물 답 먼저).
 */
export function gapAnswerOf(answers: readonly KbGapAnswer[], topicKey: string, buildingId: string | null): { current: KbGapAnswer | null; reach: KbGapAnswer[]; answeredAt: number; roomsOnly: boolean } {
  const mine = answers.filter((each) => each.topicKey === topicKey);
  const own = buildingId ? mine.filter((each) => each.scope === "building" && each.buildingId === buildingId) : [];
  const org = mine.filter((each) => each.scope === "org");
  const reach = [...own, ...org];
  const current = latest(own) ?? latest(org);
  const last = latest(reach)?.approvedAt;
  return { current, reach, answeredAt: last ? Date.parse(last) : Number.NEGATIVE_INFINITY, roomsOnly: !current && buildingId !== null && mine.some((each) => each.scope === "room" && each.buildingId === buildingId) };
}

/** 답은 있지만 예약 고객에게만 쓰는 답 — 예약 전 문의라 못 쓴 것이면 답을 더 적어도 그대로다(그 질문은 뺀다). */
export function needsBookingCheck(question: KbGapQuestion, answers: readonly KbGapAnswer[]): boolean {
  const { reach, answeredAt } = gapAnswerOf(answers, question.topicKey, question.buildingId);
  return reach.length > 0 && reach.every((each) => each.audience === "booked") && Date.parse(question.at) > answeredAt;
}

/** 남은 질문을 주제 · 건물로 묶는다. `topics` 에 없는 주제(지운 주제 · 항상 직원 주제)는 빠진다. */
export function groupGaps(questions: readonly KbGapQuestion[], answers: readonly KbGapAnswer[], topics: ReadonlySet<string>): KbGapGroup[] {
  const groups = new Map<string, KbGapGroup>();
  const answered = new Map<string, number>();
  for (const question of [...questions].sort(byRecent)) {
    if (!topics.has(question.topicKey)) continue;
    const key = `${question.topicKey}|${question.buildingId ?? ""}`;
    if (!groups.has(key)) {
      const { current, answeredAt, roomsOnly } = gapAnswerOf(answers, question.topicKey, question.buildingId);
      answered.set(key, answeredAt);
      groups.set(key, {
        topicKey: question.topicKey,
        buildingId: question.buildingId,
        kind: current || roomsOnly ? "partial" : "missing",
        currentItemId: current?.id ?? null,
        times: [],
        latestMessageId: question.messageId,
      });
    }
    if (Date.parse(question.at) > answered.get(key)!) groups.get(key)!.times.push(question.at);
  }
  return [...groups.values()].filter((group) => group.times.length > 0);
}

export function gapSince(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString();
}

export const gapCount = (group: Pick<KbGapGroup, "times">, since: string): number => {
  const from = Date.parse(since);
  return group.times.filter((at) => Date.parse(at) >= from).length;
};

export type KbGapPart = { group: KbGapGroup; count: number };
export type KbGapRow = {
  key: string;
  topicKey: string;
  kind: KbGapKind;
  /** 건물별 — 많이 물은 순. */
  parts: KbGapPart[];
  count: number;
  latestAt: string;
  latestMessageId: string;
};

/** 목록 한 줄 = 주제 하나(답 없음 · 보완은 따로). 많이 물은 순 › 최근 순. */
export function gapRows(groups: readonly KbGapGroup[], filter: { since: string; buildingId: string | null }): KbGapRow[] {
  const rows = new Map<string, KbGapRow>();
  for (const group of groups) {
    if (filter.buildingId && group.buildingId !== filter.buildingId) continue;
    const count = gapCount(group, filter.since);
    if (count === 0) continue;
    const key = `${group.topicKey}|${group.kind}`;
    const row = rows.get(key) ?? { key, topicKey: group.topicKey, kind: group.kind, parts: [], count: 0, latestAt: group.times[0], latestMessageId: group.latestMessageId };
    row.parts.push({ group, count });
    row.count += count;
    if (Date.parse(group.times[0]) > Date.parse(row.latestAt)) {
      row.latestAt = group.times[0];
      row.latestMessageId = group.latestMessageId;
    }
    rows.set(key, row);
  }
  for (const row of rows.values()) row.parts.sort((a, b) => b.count - a.count || byRecent({ at: a.group.times[0] }, { at: b.group.times[0] }));
  return [...rows.values()].sort((a, b) => b.count - a.count || Date.parse(b.latestAt) - Date.parse(a.latestAt));
}

/** `since` ~ `until` = 남은 질문의 처음과 끝(여기까지 알림 표시). */
export type KbGapAlertHit = { topicKey: string; count: number; since: string; until: string };

/**
 * 알릴 주제 — 같은 건물에서 `days` 일 안에 `count` 건이 쌓였고, 남은 질문 중 이미 알린 것이 없을 때.
 * 여러 건물이 넘으면 가장 많은 건물의 수.
 */
export function gapAlerts(groups: readonly KbGapGroup[], notified: ReadonlySet<string>, alert: KbGapAlert, now: Date): KbGapAlertHit[] {
  if (!alert.enabled) return [];
  const since = gapSince(now, alert.days);
  const topics = new Map<string, KbGapGroup[]>();
  for (const group of groups) topics.set(group.topicKey, [...(topics.get(group.topicKey) ?? []), group]);
  const hits: KbGapAlertHit[] = [];
  for (const [topicKey, mine] of topics) {
    if (mine.some((group) => group.times.some((at) => notified.has(gapStamp(topicKey, group.buildingId, at))))) continue;
    const count = Math.max(...mine.map((group) => gapCount(group, since)));
    if (count >= alert.count) hits.push({ topicKey, count, ...spanOf(mine.flatMap((group) => group.times)) });
  }
  return hits.sort((a, b) => b.count - a.count);
}

function spanOf(times: readonly string[]): { since: string; until: string } {
  const sorted = [...times].sort((a, b) => Date.parse(a) - Date.parse(b));
  return { since: sorted[0], until: sorted[sorted.length - 1] };
}

export const gapStamp = (topicKey: string, buildingId: string | null, at: string) => `${topicKey}|${buildingId ?? ""}|${at}`;

export function normalizeGapAlert(raw: unknown): KbGapAlert | null {
  if (!raw || typeof raw !== "object") return null;
  const { enabled, days, count } = raw as Partial<Record<keyof KbGapAlert, unknown>>;
  if (typeof enabled !== "boolean" || !(KB_GAP_ALERT_DAYS as readonly unknown[]).includes(days) || !(KB_GAP_ALERT_COUNTS as readonly unknown[]).includes(count)) return null;
  return { enabled, days: days as number, count: count as number };
}
