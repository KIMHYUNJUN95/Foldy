/**
 * 「넘긴 일」 화면 글 만들기 — 순수 함수(DB · 세션 · React 없음). PC · 모바일이 같이 쓴다. docs/product/51a §4-3 · §9.
 * 남은 · 지난 분은 서버가 준 기한 · 넘김 시각과 지금의 ms 차이로 센다(시간대 무관). 「오후 6:29까지」 같은 시각 글만 `formatWhen`.
 */
import { fill, formatWhen } from "@/components/guest-messages/gm-format";
import type { HandoffCloseReason, HandoffErrorKey, HandoffGroup, HandoffItem, HandoffQueue } from "@/lib/ai-handoffs/types";
import type { Dictionary } from "@/lib/i18n";

export type HandoffCopy = Dictionary["handoffs"];

export const HANDOFF_GROUPS: readonly Exclude<HandoffGroup, "done">[] = ["unclaimed", "mine", "others"];

export function handoffErrorText(key: HandoffErrorKey, copy: Pick<HandoffCopy, "errors">): string {
  return copy.errors[key] ?? copy.errors.failed;
}

/** 「12분」 · 「1시간 5분」 · 「2시간」. */
export function durationText(minutes: number, copy: HandoffCopy): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return fill(copy.durMin, { n: m });
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest === 0 ? fill(copy.durHourOnly, { h }) : fill(copy.durHour, { h, m: rest });
}

/** 넘긴 이유 — 모르는 코드는 「사람 확인 필요」(새 이유가 서버에 먼저 생겨도 깨지지 않게). */
export function reasonLabel(code: string, copy: HandoffCopy): string {
  const reasons = copy.reasons as Record<string, string>;
  return reasons[code] ?? copy.reasons.other;
}

export function closeReasonLabel(reason: HandoffCloseReason | null, copy: HandoffCopy): string {
  if (!reason) return copy.closeReasons.already_replied;
  return copy.closeReasons[reason];
}

export function sourceLabel(item: Pick<HandoffItem, "sourceProduct">, copy: HandoffCopy): string {
  return copy.sources[item.sourceProduct];
}

function minutesBetween(fromMs: number, toIso: string): number {
  return Math.ceil((Date.parse(toIso) - fromMs) / 60_000);
}

export type TimerLine = { text: string; late: boolean };

/**
 * 줄 · 띠의 시간 글 — 묶음마다 다르다(시안 ②).
 * - 아무도 안 맡음: 기한 지남(빨강) → 「N분 뒤 다음 사람에게」 → 「HH:mm까지 처리」.
 * - 내가 맡음: 기한 지남(빨강 「기한 지남 · N분」) → 「HH:mm까지 처리」.
 * - 다른 사람: 「이름 · HH:mm까지」(지났으면 빨강 「N분 지남」).
 * - 끝난 일: 「닫은 이유 · 닫은 사람」.
 */
export function timerLine(item: HandoffItem, now: Date, locale: string, copy: HandoffCopy): TimerLine {
  const nowMs = now.getTime();
  const due = item.dueAt;
  const overdueMin = due ? Math.max(1, Math.floor((nowMs - Date.parse(due)) / 60_000)) : 0;
  const late = Boolean(due) && (item.overdue || Date.parse(due as string) <= nowMs);
  if (item.group === "done") {
    return {
      text: fill(copy.doneBy, { reason: closeReasonLabel(item.closeReason, copy), name: item.resolvedByName ?? copy.someone }),
      late: false,
    };
  }
  if (item.group === "others") {
    if (late) return { text: `${item.assignedToName ?? copy.someone} · ${fill(copy.overdue, { d: durationText(overdueMin, copy) })}`, late: true };
    return {
      text: fill(copy.ownerDue, { name: item.assignedToName ?? copy.someone, time: due ? formatWhen(due, locale, now) : "—" }),
      late: false,
    };
  }
  if (late) return { text: fill(copy.overdue, { d: durationText(overdueMin, copy) }), late: true };
  if (item.group === "unclaimed" && item.nextEscalationAt) {
    const left = Math.max(0, minutesBetween(nowMs, item.nextEscalationAt));
    if (left > 0) return { text: fill(copy.nextPerson, { d: durationText(left, copy) }), late: false };
  }
  return { text: due ? fill(copy.dueAt, { time: formatWhen(due, locale, now) }) : "", late: false };
}

export type HandoffFilter = { source: string; building: string };

export const HANDOFF_FILTER_ALL = "";

export function matchesFilter(item: HandoffItem, filter: HandoffFilter): boolean {
  if (filter.source && item.sourceProduct !== filter.source) return false;
  if (filter.building && item.buildingKey !== filter.building) return false;
  return true;
}

export type HandoffSections = Record<HandoffGroup, HandoffItem[]>;

export function sectionsOf(queue: HandoffQueue | null, filter: HandoffFilter): HandoffSections {
  const pick = (list: HandoffItem[] | undefined) => (list ?? []).filter((item) => matchesFilter(item, filter));
  return {
    unclaimed: pick(queue?.unclaimed),
    mine: pick(queue?.mine),
    others: pick(queue?.others),
    done: pick(queue?.done),
  };
}

/** 고를 수 있는 건물 — 큐에 나온 건물만(정본 키 · 이름). 이름은 그리는 곳에서 바꾼다. */
export function buildingsOf(queue: HandoffQueue | null): { key: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const list of [queue?.unclaimed, queue?.mine, queue?.others, queue?.done]) {
    for (const item of list ?? []) {
      if (item.buildingKey && !seen.has(item.buildingKey)) seen.set(item.buildingKey, item.buildingCanonicalName ?? item.buildingKey);
    }
  }
  return [...seen.entries()].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
}

export function allItems(queue: HandoffQueue | null): HandoffItem[] {
  if (!queue) return [];
  return [...queue.unclaimed, ...queue.mine, ...queue.others, ...queue.done];
}

/** 처음 고를 줄 — 주소의 id, 없으면 내가 맡은 첫 줄 → 안 맡은 첫 줄 → 다른 사람 첫 줄. */
export function initialSelection(queue: HandoffQueue | null, requested: string | null): string | null {
  const items = allItems(queue);
  if (requested && items.some((item) => item.id === requested)) return requested;
  return queue?.mine[0]?.id ?? queue?.unclaimed[0]?.id ?? queue?.others[0]?.id ?? null;
}

/** 큐에서 한 줄을 바꿔 끼운다(묶음이 바뀌면 옮긴다). 서버가 돌려준 새 줄 기준. */
export function replaceItem(queue: HandoffQueue, next: HandoffItem): HandoffQueue {
  const without = (list: HandoffItem[]) => list.filter((item) => item.id !== next.id);
  const lists: Record<HandoffGroup, HandoffItem[]> = {
    unclaimed: without(queue.unclaimed),
    mine: without(queue.mine),
    others: without(queue.others),
    done: without(queue.done),
  };
  lists[next.group] = next.group === "done" ? [next, ...lists.done] : [...lists[next.group], next];
  return {
    ...queue,
    ...lists,
    counts: {
      unclaimed: lists.unclaimed.length,
      mine: lists.mine.length,
      others: lists.others.length,
      done: lists.done.length,
      overdue: [...lists.unclaimed, ...lists.mine, ...lists.others].filter((item) => item.overdue).length,
    },
  };
}

/** 이 줄을 「맡음」으로 바로 보이게(useOptimistic) — 서버가 확인하면 진짜 줄로 바뀐다. */
export function optimisticClaim(item: HandoffItem, myName: string | null): HandoffItem {
  return {
    ...item,
    group: "mine",
    status: "claimed",
    assignedToMe: true,
    assignedToName: myName ?? item.assignedToName,
    claimedAt: new Date().toISOString(),
    nextEscalationAt: null,
  };
}

/** 「N번」 — 한 번이면 단수 키(en 「1 time」), 아니면 「{n} times」(51a §9 결정 5). */
export function countText(n: number, copy: Pick<HandoffCopy, "countTimes" | "countTimesOne">): string {
  return n === 1 ? copy.countTimesOne : fill(copy.countTimes, { n });
}

/** 「새 손님 말」 점을 끈 기록 키 — 손님이 또 보내면(시각이 바뀌면) 다시 끈다. */
export function seenKey(item: Pick<HandoffItem, "id" | "lastGuestMessageAt">): string {
  return `${item.id}\u0000${item.lastGuestMessageAt ?? ""}`;
}

/** 지금 큐의 그 줄에서 새 말 점만 끈다 — 그 사이 바뀐 다른 칸(맡음 · 닫힘)은 덮지 않는다. */
export function clearNewMessageFlag(queue: HandoffQueue | null, id: string): HandoffQueue | null {
  const current = allItems(queue).find((item) => item.id === id);
  if (!queue || !current || !current.hasNewGuestMessage) return queue;
  return replaceItem(queue, { ...current, hasNewGuestMessage: false });
}

/**
 * 한 건 화면의 줄 — 다시 읽은 큐에 있으면 그것, 다시 읽었는데 빠졌으면 닫힌 것으로 본다(버튼 숨김 —
 * 예전 첫 줄로 되돌아가 맡기 · 답장이 다시 보이지 않게). 아직 다시 읽기 전이면 서버가 준 첫 줄.
 */
export function detailItemState(found: HandoffItem | null, initial: HandoffItem, refreshed: boolean): { item: HandoffItem; open: boolean } {
  if (found) return { item: found, open: found.group !== "done" };
  if (refreshed) return { item: initial, open: false };
  return { item: initial, open: initial.group !== "done" };
}

/**
 * 「보내고 닫기」가 끝난 뒤 토스트 — 되돌리기는 내가 닫았을 때만. 남이 그 사이 가져갔거나(`taken_over`) 이미 닫았으면(`closed_elsewhere`)
 * 답장은 나갔다고만 알린다. 회사 보내기가 꺼져 있으면 「저장만 함」을 같은 토스트 앞에 붙인다(답장이 안 나간 걸 가리지 않게).
 */
export function sendAndCloseToast(
  result:
    | { closed: true; sendEnabled: boolean; closedIds?: readonly string[] }
    | { closed: false; sendEnabled: boolean; reason: "taken_over" | "closed_elsewhere" },
  copy: Pick<
    HandoffCopy,
    | "sentClosedToast"
    | "savedClosedToast"
    | "sentClosedManyToast"
    | "savedClosedManyToast"
    | "sentNotClosedToast"
    | "savedNotClosedToast"
    | "sentAlreadyClosedToast"
    | "savedAlreadyClosedToast"
  >,
): { message: string; undo: boolean } {
  if (result.closed) {
    const count = result.closedIds?.length ?? 1;
    if (count > 1) {
      const template = result.sendEnabled ? copy.sentClosedManyToast : copy.savedClosedManyToast;
      return { message: template.replace("{n}", String(count)), undo: true };
    }
    return { message: result.sendEnabled ? copy.sentClosedToast : copy.savedClosedToast, undo: true };
  }
  if (result.reason === "taken_over") return { message: result.sendEnabled ? copy.sentNotClosedToast : copy.savedNotClosedToast, undo: false };
  return { message: result.sendEnabled ? copy.sentAlreadyClosedToast : copy.savedAlreadyClosedToast, undo: false };
}

/** 메시지함 답장이 넘긴 일을 같이 닫았을 때 문구 — 보내기가 꺼져 있으면 「저장만 함」까지 한 토스트에(되돌리기는 그대로). */
export function autoCloseToastText(sendEnabled: boolean, copy: Pick<HandoffCopy, "autoClosedToast" | "autoClosedSavedToast">): string {
  return sendEnabled ? copy.autoClosedToast : copy.autoClosedSavedToast;
}

/**
 * 띠의 「보내기 실패 · 쓴 답장은 남아 있어요」를 띄울 실패인가 — 진짜 보내기 실패만. 검증에서 막힌 것(자리 표시 · 너무 긺 · 사진 · 채널 등)은
 * 답장 칸이 이미 아래 줄 · 토스트로 알리므로 띠까지 겹치지 않는다.
 */
export function bandShowsSendFailure(errorKey: string): boolean {
  return errorKey === "failed";
}

/** 보내고 닫기로 닫힌 일 전부 — 이 일이 맨 앞, 서버가 안 주면 이 일 하나. */
export function closedIdsOfSendAndClose(id: string, closedHandoffIds: readonly string[] | null | undefined): string[] {
  const rest = (closedHandoffIds ?? []).filter((closedId) => closedId !== id);
  return [id, ...rest];
}

export const MARK_SEEN_RETRY_MS = 5000;

/** 점을 끌 수 있는 일인가 — 51a §9-3: 안 맡은 일이거나 내가 맡은 일. */
export function canMarkSeen(item: HandoffItem): boolean {
  return item.hasNewGuestMessage && Boolean(item.lastGuestMessageAt) && (item.status === "open" || item.assignedToMe);
}

/** 기다리기 — 취소 신호가 오면 바로 끝난다(화면을 떠나면 다시 시도하지 않게). */
export function waitUnlessAborted(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

/**
 * 새 말 점 끄기 한 번 — 같은 키(id + 마지막 손님 말)는 한 번만 부른다. 서버가 실제로 껐다고(`cleared`) 할 때만 true.
 * 실패(오류 · 던짐)면 잠시 뒤 한 번 더, 그래도 안 되면 키를 지워 다음에 다시 시도. `signal` 이 취소되면(화면 떠남) 다시 시도하지 않고 키를 지운다.
 * `seenAt` = 화면이 본 마지막 손님 말 — 그 뒤 온 말의 점은 서버가 남긴다(`cleared: false`).
 */
export async function markSeenOnce(
  seen: Set<string>,
  item: HandoffItem,
  mark: (id: string, seenAt: string) => Promise<{ ok: true; cleared: boolean } | { ok: false }>,
  wait: (ms: number, signal?: AbortSignal) => Promise<void> = waitUnlessAborted,
  signal?: AbortSignal,
): Promise<boolean> {
  if (!canMarkSeen(item) || !item.lastGuestMessageAt) return false;
  const key = seenKey(item);
  if (seen.has(key)) return false;
  seen.add(key);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) {
      await wait(MARK_SEEN_RETRY_MS, signal);
      if (signal?.aborted) break;
    }
    try {
      const result = await mark(item.id, item.lastGuestMessageAt);
      if (result.ok) return result.cleared;
    } catch {
      // 한 번 더 시도한다.
    }
  }
  seen.delete(key);
  return false;
}

export type KbSheetResultKey = "created" | "already" | "notClosed" | "noReply" | "failed";

/** 「지식베이스에 넣을까요」 결과 → 토스트 문구 키. 이미 대기 중인 같은 답이면 새로 안 만들고 `already`. */
export function kbSheetResultKey(res: { ok: true; created: boolean } | { ok: false; error: string }): KbSheetResultKey {
  if (res.ok) return res.created ? "created" : "already";
  if (res.error === "not_closed") return "notClosed";
  if (res.error === "no_reply") return "noReply";
  return "failed";
}

/** 보내고 닫기 뒤 시트를 띄울 답 — 글이 있을 때만(사진만 보낸 답은 근거가 못 된다). */
export function kbSheetAnswer(body: string | null | undefined): string | null {
  const text = (body ?? "").trim();
  return text.length > 0 ? text : null;
}

/**
 * 시트 → `createCandidateFromHandoff` 입력. 답은 늘 시트가 가진 보낸 원문 — 서버 추천의 `answer` 는 가린 글이라 되돌려 보내지
 * 않는다. 추천을 못 받았으면(`picked` 없음) 범위 · 주제 없이 예전처럼, 주제 「모름」(빈 값)은 null.
 */
export function kbSheetPayload(
  handoffId: string,
  answer: string,
  picked: { scope: "org" | "building" | "room" | null; topicKey: string } | null,
): { handoffId: string; answer: string; scope?: "org" | "building" | "room" | null; topicKey?: string | null } {
  if (!picked) return { handoffId, answer };
  return { handoffId, answer, scope: picked.scope, topicKey: picked.topicKey || null };
}

/** 시트 미리 고르기를 기다리는 최대 시간 — 넘으면 예전 시트(고르기 없이)로. */
export const KB_SUGGESTION_TIMEOUT_MS = 6000;

/** 추천 요청을 시간 안에서만 기다린다 — 시간 초과 · 던짐은 null(시트가 막히지 않게). */
export function kbSuggestionWithin<T>(request: Promise<T>, ms: number = KB_SUGGESTION_TIMEOUT_MS): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    request.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

