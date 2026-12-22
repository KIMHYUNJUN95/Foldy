/**
 * 지식베이스 「검토 필요」 순수 규칙 — 서버 정리기(`kb-review-server.ts`) · 화면 · 메뉴 숫자 · 시험이 같이 쓴다(서버 import 없음). docs/product/51a §10-17.
 *
 * 지난 직원 답장 후보(`draft_body.kind = "past_reply"`)는 한 줄 = 비슷한 답장 한 묶음(근거)이다. AI 가 주제 · 건물을 정하고 같은 답끼리 묶어
 * `draft_body.review` 에 적으면, 화면은 (주제, 건물) 하나를 검토 한 건으로 보여 준다. 표 · 상태 값은 그대로다.
 *  - `review_state` 없음 = 아직 정리 전 · `sorted` = 주제까지 · `ready` = 검토 가능 · `excluded` = AI 가 제외(줄은 dismissed · 결정한 사람 없음).
 */
import type { KbCandidate, KbCandidateReview, KbReviewExcludedReason } from "@/lib/ai/kb-types";

export const KB_REVIEW_VERSION = 1;
/** 정리한 답을 만들어 두는 언어 — 직원 화면 언어. 회사 기본 언어가 다르면 더한다. */
export const KB_REVIEW_LANGS = ["ko", "ja", "en"] as const;
/** 검토 한 건이 가질 수 있는 근거 줄 수 — 승인 · 되돌리기 상한(`KB_LIMITS.candidatesPerApprove` · SQL)과 같다. */
export const KB_REVIEW_MAX_ROWS = 20;
/** 가장 최근 답보다 이만큼 오래된 답은 「이전 기준일 수 있음」. */
export const KB_REVIEW_STALE_DAYS = 30;

const MASK_RE = /\[…\]/;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** `draft_body` → 정리 결과. 지난 답장이 아니거나 아직 정리 전이면 null. */
export function readReview(draftBody: unknown): KbCandidateReview | null {
  const body = record(draftBody);
  const state = body?.review_state;
  if (!body || (state !== "sorted" && state !== "ready" && state !== "excluded")) return null;
  const review = record(body.review) ?? {};
  const texts: Record<string, string> = {};
  for (const [lang, text] of Object.entries(record(review.texts) ?? {})) if (typeof text === "string" && text.trim()) texts[lang] = text;
  const reason = review.reason;
  return {
    state,
    option: typeof review.option === "string" ? review.option : "",
    texts,
    needsBuilding: review.needs_building === true,
    check: review.check === true,
    excludedReason: reason === "one_off" || reason === "covered" || reason === "duplicate" ? (reason satisfies KbReviewExcludedReason) : null,
  };
}

/** 검토 한 건의 열쇠 — (주제, 건물). 주제를 못 정한 답은 줄마다 따로(서로 다른 이야기를 한 답으로 묶지 않게). */
export function reviewUnitKey(row: { id: string; topicKey: string | null; buildingId: string | null; needsBuilding: boolean }): string {
  if (!row.topicKey) return `row:${row.id}`;
  return `${row.topicKey}|${row.needsBuilding ? "?" : (row.buildingId ?? "org")}`;
}

export type KbReviewOption = {
  key: string;
  texts: Record<string, string>;
  ids: string[];
  rows: KbCandidate[];
  /** 직원 답장 수(묶음 횟수의 합) · 가장 최근 답장 시각. */
  count: number;
  latestAt: string | null;
  stale: boolean;
  /** 원문과 다른 숫자가 있거나 가려진 값(`[…]`)이 남음 — 바로 승인하지 않고 확인하게 한다. */
  check: boolean;
};

export type KbReviewUnit = {
  key: string;
  topicKey: string | null;
  buildingId: string | null;
  needsBuilding: boolean;
  options: KbReviewOption[];
  ids: string[];
  count: number;
  /** 지금 승인된 답(같은 칸) — 있으면 답변 불일치로 본다. */
  currentItemId: string | null;
  conflict: boolean;
};

export type KbReviewBuckets = {
  conflicts: KbReviewUnit[];
  fresh: KbReviewUnit[];
  /** 아직 정리하지 않은 지난 답장(원문). */
  unsorted: KbCandidate[];
  /** 지난 답장이 아닌 후보(숙소 글 · 넘긴 일 · 고친 답 …) — 하나씩 보던 목록 그대로. */
  others: KbCandidate[];
};

const DAY_MS = 86_400_000;

function toUnit(key: string, rows: KbCandidate[], currentItemId: string | null): KbReviewUnit {
  const groups = new Map<string, KbCandidate[]>();
  for (const row of rows) {
    const option = row.review?.option || row.id;
    groups.set(option, [...(groups.get(option) ?? []), row]);
  }
  const options = [...groups].map(([option, members]): KbReviewOption => {
    const sorted = [...members].sort((a, b) => latestOf(b).localeCompare(latestOf(a)));
    const texts = sorted[0].review?.texts ?? {};
    return {
      key: option,
      texts,
      ids: sorted.map((row) => row.id),
      rows: sorted,
      count: sorted.reduce((sum, row) => sum + countOf(row), 0),
      latestAt: latestOf(sorted[0]) || null,
      stale: false,
      check: sorted.some((row) => row.review?.check) || Object.values(texts).some((text) => MASK_RE.test(text)),
    };
  });
  const newest = options.reduce((max, option) => (option.latestAt && option.latestAt > max ? option.latestAt : max), "");
  for (const option of options) {
    option.stale = Boolean(newest && option.latestAt && Date.parse(newest) - Date.parse(option.latestAt) >= KB_REVIEW_STALE_DAYS * DAY_MS);
  }
  options.sort((a, b) => b.count - a.count || (b.latestAt ?? "").localeCompare(a.latestAt ?? ""));
  const head = rows[0];
  return {
    key,
    topicKey: head.topicKey,
    buildingId: head.buildingId,
    needsBuilding: Boolean(head.review?.needsBuilding),
    options,
    ids: options.flatMap((option) => option.ids),
    count: options.reduce((sum, option) => sum + option.count, 0),
    currentItemId,
    conflict: options.length > 1 || currentItemId !== null,
  };
}

const latestOf = (row: KbCandidate) => (row.importDraft?.kind === "past_reply" ? (row.importDraft.latestAt ?? "") : "");
const countOf = (row: KbCandidate) => (row.importDraft?.kind === "past_reply" ? row.importDraft.count : 1);

/** 검토 한 건의 내용 지문 — 패널을 연 뒤 목록이 새로 와서 달라졌는지 본다(본 것과 다른 내용을 승인하지 않게). */
export function reviewUnitSignature(unit: KbReviewUnit): string {
  return JSON.stringify([unit.currentItemId, unit.options.map((option) => [option.key, [...option.ids].sort(), Object.entries(option.texts).sort()])]);
}

/** 승인 대기 후보 전체 → 화면 구역. 묶음 순서는 근거가 많은 것부터. */
export function reviewBuckets(candidates: readonly KbCandidate[], currentItemOf: (topicKey: string, buildingId: string | null) => string | null): KbReviewBuckets {
  const units = new Map<string, KbCandidate[]>();
  const unsorted: KbCandidate[] = [];
  const others: KbCandidate[] = [];
  for (const row of candidates) {
    if (row.importDraft?.kind !== "past_reply") others.push(row);
    else if (row.review?.state !== "ready") unsorted.push(row);
    else {
      const key = reviewUnitKey({ ...row, needsBuilding: row.review.needsBuilding });
      units.set(key, [...(units.get(key) ?? []), row]);
    }
  }
  const all = [...units].map(([key, rows]) => {
    const { topicKey, buildingId, review } = rows[0];
    return toUnit(key, rows, topicKey && !review?.needsBuilding ? currentItemOf(topicKey, buildingId) : null);
  });
  all.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return { conflicts: all.filter((unit) => unit.conflict), fresh: all.filter((unit) => !unit.conflict), unsorted, others };
}

/** 사람이 볼 건수(보기 이름 · 메뉴 숫자) — 정리 안 된 답장은 몇 건이든 「정리하기」 한 건. */
export function reviewCount(buckets: KbReviewBuckets): number {
  return buckets.conflicts.length + buckets.fresh.length + buckets.others.length + (buckets.unsorted.length > 0 ? 1 : 0);
}

export type KbReviewCountRow = {
  id: string;
  topic_key: string | null;
  building_id: string | null;
  kind: unknown;
  review_state: unknown;
  needs_building: unknown;
};

/** DB 줄(가벼운 칸만) → `reviewCount` 와 같은 수. */
export function countReviewRows(rows: readonly KbReviewCountRow[]): number {
  const keys = new Set<string>();
  for (const row of rows) {
    if (row.kind !== "past_reply") keys.add(`other:${row.id}`);
    else if (row.review_state !== "ready") keys.add("unsorted");
    else {
      const needsBuilding = row.needs_building === true || row.needs_building === "true";
      keys.add(reviewUnitKey({ id: row.id, topicKey: row.topic_key, buildingId: row.building_id, needsBuilding }));
    }
  }
  return keys.size;
}

/** 보는 사람 언어 글 → 회사 기본 언어 → 아무 글. */
export function reviewText(texts: Readonly<Record<string, string>>, locale: string, baseLang: string): string {
  return texts[locale] ?? texts[baseLang] ?? Object.values(texts)[0] ?? "";
}

/**
 * 승인할 때 저장할 글 — 화면에서 본 글 + 회사 기본 언어 글. 고쳤으면 고친 언어 글만(다른 언어는 보낼 때 이 글을 번역해서 쓴다 —
 * 고치기 전 번역이 남아 서로 다른 답이 되지 않게).
 */
export function reviewApproveTexts(
  option: Pick<KbReviewOption, "texts"> | null,
  edited: string | null,
  locale: string,
  baseLang: string,
): Array<{ lang: string; body: string }> {
  if (edited !== null) return edited.trim() ? [{ lang: locale, body: edited.trim() }] : [];
  if (!option) return [];
  return [...new Set([baseLang, locale])].filter((lang) => option.texts[lang]).map((lang) => ({ lang, body: option.texts[lang] }));
}

export const hasMaskedValue = (text: string): boolean => MASK_RE.test(text);

// ── 숫자 판정 ──────────────────────────────────────────────────────────────────

function numbersIn(text: string): number[] {
  return [...text.normalize("NFKC").matchAll(/\d+/g)].map((match) => Number(match[0]));
}

/** 정리한 답에 원문에 없는 숫자가 있나 — 시각 표기 차이(오후 3시 ↔ 15:00)와 「:00」 은 봐준다. */
export function hasUnsupportedNumber(text: string, sources: readonly string[]): boolean {
  const known = new Set(sources.flatMap(numbersIn));
  return numbersIn(text).some((n) => n !== 0 && !known.has(n) && !(n <= 12 && known.has(n + 12)) && !(n > 12 && n <= 24 && known.has(n - 12)));
}
