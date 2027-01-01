// 「유라에게 묻기」 화면의 순수 판정 (Y4). React · DOM · 서버를 모른다 — 시험은 src/components/ai/__tests__/yura-chat-model.test.ts.
import { YURA_CHAT_LIMITS, normalizeYuraContent, type YuraConversation, type YuraEvidenceRef, type YuraMessage } from "@/lib/ai-yura/chat/chat-model";
import type { YuraCardView } from "@/lib/ai-yura/actions/proposal-model";
import { isYuraCardView } from "@/components/ai/yura-chat/yura-card-model";
import {
  YURA_CHAT_BLOCK_REASONS,
  YURA_CHAT_EVIDENCE_KINDS,
  YURA_CHAT_TOOL_NAMES,
  type YuraChatBlockReason,
  type YuraChatEvidenceKind,
  type YuraChatToolName,
} from "@/lib/yura-chat-i18n";

export type YuraChatSurface = "admin" | "mobile";

// ── 이유 · 종류 좁히기 ─────────────────────────────────────────────────────

const BLOCK = new Set<string>(YURA_CHAT_BLOCK_REASONS);
const EVIDENCE = new Set<string>(YURA_CHAT_EVIDENCE_KINDS);
const TOOLS = new Set<string>(YURA_CHAT_TOOL_NAMES);

/** 서버가 준 이유 문자열 → 문구가 있는 이유. 모르는 값은 `failed`(뜻 모를 코드를 화면에 찍지 않는다). */
export function yuraBlockReason(error: unknown): YuraChatBlockReason {
  return typeof error === "string" && BLOCK.has(error) ? (error as YuraChatBlockReason) : "failed";
}

export function yuraEvidenceKind(kind: string): YuraChatEvidenceKind | "other" {
  return EVIDENCE.has(kind) ? (kind as YuraChatEvidenceKind) : "other";
}

export function yuraToolName(name: unknown): YuraChatToolName | "other" {
  return typeof name === "string" && TOOLS.has(name) ? (name as YuraChatToolName) : "other";
}

/** 다시 보내도 소용없는 이유 — 입력 칸을 잠근다(한도 · 꺼짐 · 권한). 그 밖에는 질문을 되돌려 놓고 다시 보낼 수 있다. */
export function yuraBlockLocksComposer(reason: YuraChatBlockReason): boolean {
  return (
    reason === "ai_off" ||
    reason === "cap_reached" ||
    reason === "cap_zero" ||
    reason === "consent_required" ||
    reason === "forbidden" ||
    reason === "unauthorized" ||
    reason === "yura_daily_reached" ||
    reason === "yura_guard_reached"
  );
}

// ── 근거 칩 주소 ───────────────────────────────────────────────────────────

const EVIDENCE_HREF = /^\/(admin|mobile)(\/[A-Za-z0-9_-]+)*$/;

/**
 * 근거 칩이 여는 주소. **대시보드 칩은 /admin, 모바일 칩은 /mobile 만** — 다른 쪽 주소면 링크를 만들지 않는다
 * (대시보드 · 모바일 완전 분리). 주소 모양이 이상해도 만들지 않는다(칩은 글자만 남는다).
 */
export function yuraEvidenceHref(surface: YuraChatSurface, evidence: YuraEvidenceRef): string | null {
  const href = evidence.href;
  if (!href || !EVIDENCE_HREF.test(href)) return null;
  if (href !== `/${surface}` && !href.startsWith(`/${surface}/`)) return null;
  const params = evidence.params;
  if (!params) return href;
  const query = new URLSearchParams();
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (typeof value === "string") query.set(key, value);
  }
  const text = query.toString();
  return text ? `${href}?${text}` : href;
}

// ── 목록 ───────────────────────────────────────────────────────────────────

const byRecent = (a: YuraConversation, b: YuraConversation) =>
  b.lastMessageAt.localeCompare(a.lastMessageAt) || b.createdAt.localeCompare(a.createdAt);

/** 목록 묶음 — 즐겨찾기 먼저, 그다음 최근. 둘 다 마지막 말한 때 순. */
export function groupYuraConversations(items: readonly YuraConversation[]): {
  favorites: YuraConversation[];
  recent: YuraConversation[];
} {
  const favorites: YuraConversation[] = [];
  const recent: YuraConversation[] = [];
  for (const item of items) (item.favoritedAt ? favorites : recent).push(item);
  return { favorites: favorites.sort(byRecent), recent: recent.sort(byRecent) };
}

/** 목록에 한 줄을 넣거나 바꾼다(같은 id 는 하나만). */
export function upsertYuraConversation(items: readonly YuraConversation[], next: YuraConversation): YuraConversation[] {
  let found = false;
  const out = items.map((item) => {
    if (item.id !== next.id) return item;
    found = true;
    return next;
  });
  return found ? out : [next, ...out];
}

/** 이어 붙이기 — 이미 있는 id 는 건너뛴다(「더 보기」 사이에 새 대화가 생겨 한 칸 밀린 경우). */
export function appendYuraPage<T extends { id: string }>(items: readonly T[], page: readonly T[]): T[] {
  const seen = new Set(items.map((item) => item.id));
  return [...items, ...page.filter((item) => !seen.has(item.id))];
}

/**
 * 목록을 다시 읽을 때(다시 붙을 때 · 창으로 돌아올 때 · 답이 끝난 뒤) 한 번에 읽을 줄 수 — 들고 있던 만큼(적어도 한 쪽, 많아도 서버 한도).
 * 받은 창은 `mergeYuraFreshWindow` 로 합친다: 서버 한도(100줄)보다 많이 들고 있었으면 창 뒤의 줄은 그대로 남고, 「더 보기」가 창 끝부터 다시 맞춘다.
 */
export function yuraRefreshLimit(held: number, fallback: number = YURA_CHAT_LIMITS.listDefault, max: number = YURA_CHAT_LIMITS.listMax): number {
  return Math.min(Math.max(held, fallback), max);
}

/**
 * 목록 응답 순서 번호 — 목록을 읽을 때마다 `next()` 로 번호를 받고, 응답이 오면 `accept(번호)` 가 참일 때만 화면에 쓴다.
 * 이미 더 나중 요청의 응답을 썼으면 거짓(늦게 온 옛 응답이 새 목록을 덮지 않게). 화면(붙은 채팅)마다 하나.
 */
export function createYuraListSeq(): { next: () => number; accept: (seq: number) => boolean; applied: () => number } {
  let issued = 0;
  let applied = 0;
  return {
    accept(seq) {
      if (seq < applied) return false;
      applied = seq;
      return true;
    },
    /** 화면에 마지막으로 반영된 번호 — 「더 보기」가 기다리는 동안 목록이 바뀌었는지 볼 때(`readYuraMoreInOrder`). */
    applied: () => applied,
    next: () => ++issued,
  };
}

/**
 * 순서를 지켜 목록을 읽는다 — 보낼 때 번호를 받고, 답이 오면 화면에 써도 되는지(`apply`) 같이 돌려준다.
 * 읽었는데 더 나중 요청의 응답이 이미 반영됐으면 `apply` 는 거짓. 못 읽은 응답은 순서를 차지하지 않는다(오류 칸을 보일지는 화면이 정한다).
 * 화면의 목록 읽기(처음 읽기 · 목록 다시 열기 · 다시 읽기)는 모두 이것으로 읽는다.
 */
export async function readYuraListInOrder<R extends { ok: boolean }>(
  seq: ReturnType<typeof createYuraListSeq>,
  read: () => Promise<R>,
): Promise<{ apply: boolean; result: R }> {
  const mine = seq.next();
  const result = await read();
  return { apply: !result.ok || seq.accept(mine), result };
}

/**
 * 「더 보기」를 읽는다 — 기다리는 동안 목록이 다시 읽혀 반영됐으면(`apply` 거짓) 받은 쪽을 버린다.
 * 다시 읽으면 「다음 위치」가 창 끝으로 내려가므로, 그 전 위치로 읽어 온 쪽을 붙이면 줄이 어긋난다(150줄 · 위치 150 → 100 으로 내려갔는데
 * 150 부터의 쪽을 붙이면 100~149 를 건너뛴다). 버린 뒤에는 새 위치에서 「더 보기」를 다시 누르면 된다.
 * 「더 보기」 자신은 순서를 차지하지 않는다(그 전에 보낸 다시 읽기가 뒤에 와도 반영된다). 못 읽은 것은 화면이 알린다(`apply` 참).
 */
export async function readYuraMoreInOrder<R extends { ok: boolean }>(
  seq: ReturnType<typeof createYuraListSeq>,
  read: () => Promise<R>,
): Promise<{ apply: boolean; result: R }> {
  const base = seq.applied();
  const result = await read();
  return { apply: !result.ok || seq.applied() === base, result };
}

const yuraTime = (iso: string) => {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
};

/**
 * 서버 목록 순서(보관 안 한 목록 — `listYuraConversations`): 즐겨찾기 먼저 → 마지막 말한 때 내림차순 → id 내림차순.
 * `a` 가 `b` 보다 뒤에 오면 양수.
 */
function compareYuraServerOrder(a: YuraConversation, b: YuraConversation): number {
  const fav = Number(Boolean(b.favoritedAt)) - Number(Boolean(a.favoritedAt));
  if (fav !== 0) return fav;
  const time = yuraTime(b.lastMessageAt) - yuraTime(a.lastMessageAt);
  if (time !== 0) return time;
  return b.lastMessageAt.localeCompare(a.lastMessageAt) || b.id.localeCompare(a.id);
}

/**
 * 다시 읽은 창(맨 위부터 `yuraRefreshLimit` 줄)을 들고 있던 목록에 합친다.
 * - 서버에 더 없으면(다음 위치 없음) 받은 것이 전부다 — 통째로 바꾼다.
 * - 더 있으면: 창 + 「창의 마지막 줄보다 뒤에 오는, 창에 없는」 들고 있던 줄. 창 뒤로 밀려난 줄 · 「더 보기」로 읽어 둔 줄이 남는다
 *   (100줄 넘게 보던 목록이 다시 읽을 때마다 100줄로 줄지 않는다). 창 범위 안인데 창에 없는 줄은 사라진 것(삭제 · 보관)이라 뺀다.
 * - 다음 위치는 늘 서버가 준 것(창 끝)이다. 창 뒤에 남긴 줄은 서버와 맞춰 보지 않은 줄이라(다른 기기에서 지웠거나 순서가 바뀌었을 수
 *   있다) 줄 수로 위치를 잡으면 「더 보기」가 대화를 건너뛴다 — 「더 보기」가 창 끝부터 다시 읽어 `appendYuraOrderedPage` 로 맞춘다.
 */
export function mergeYuraFreshWindow(
  held: readonly YuraConversation[],
  fresh: { items: YuraConversation[]; nextCursor: string | null },
): { items: YuraConversation[]; nextCursor: string | null } {
  const last = fresh.items.at(-1);
  if (fresh.nextCursor === null || !last) return { items: fresh.items, nextCursor: fresh.nextCursor };
  const inWindow = new Set(fresh.items.map((item) => item.id));
  const tail = held.filter((item) => !inWindow.has(item.id) && compareYuraServerOrder(item, last) > 0);
  return { items: tail.length === 0 ? fresh.items : [...fresh.items, ...tail], nextCursor: fresh.nextCursor };
}

/**
 * 「더 보기」로 받은 쪽을 보관 안 한 목록에 넣는다 — 서버 순서로 제자리에.
 * - 받은 쪽의 첫 줄보다 앞에 오는 들고 있던 줄 + 받은 쪽 + 받은 쪽의 마지막 줄보다 뒤에 오는 들고 있던 줄.
 * - 같은 id 는 받은 것으로 바꾼다. 받은 쪽 범위 안인데 받은 쪽에 없는 줄은 서버에 없는 줄(다른 기기에서 지움 · 보관 · 자리 옮김)이라 뺀다.
 * - 마지막 쪽이면(다음 위치 없음) 그 뒤의 줄도 서버에 없는 줄이다 — 뺀다. 마지막 쪽이 비어 왔으면(창 뒤가 통째로 지워짐) 읽기 시작한
 *   위치(`offset` — 그 앞까지가 서버와 맞춘 줄) 뒤를 전부 뺀다.
 * 뒤쪽을 들고 있지 않은 보통 목록에서는 그냥 이어 붙이기와 같다(한 칸 밀려 겹친 줄은 하나만).
 */
export function appendYuraOrderedPage(
  held: readonly YuraConversation[],
  page: { items: readonly YuraConversation[]; nextCursor: string | null },
  offset?: number,
): YuraConversation[] {
  const first = page.items[0];
  const last = page.items.at(-1);
  if (!first || !last) {
    const cut = page.nextCursor === null && offset !== undefined && Number.isInteger(offset) && offset >= 0;
    return cut ? held.slice(0, offset) : [...held];
  }
  const inPage = new Set(page.items.map((item) => item.id));
  const rest = held.filter((item) => !inPage.has(item.id));
  return [
    ...rest.filter((item) => compareYuraServerOrder(item, first) < 0),
    ...page.items,
    ...(page.nextCursor === null ? [] : rest.filter((item) => compareYuraServerOrder(item, last) > 0)),
  ];
}

/** 보관값(다시 붙을 때 먼저 보이는 직전 목록 · 대화)은 담을 때의 주인 것만 — 사람 · 회사가 다르면 없는 것으로 본다. */
export function yuraKeptFor<T extends { owner: string | null }>(kept: T | null, owner: string | null): T | null {
  return kept !== null && owner !== null && kept.owner === owner ? kept : null;
}

/** 메시지 합치기 — seq 순, 같은 id 는 하나만. */
export function mergeYuraMessages(a: readonly YuraMessage[], b: readonly YuraMessage[]): YuraMessage[] {
  const map = new Map<string, YuraMessage>();
  for (const message of a) map.set(message.id, message);
  for (const message of b) map.set(message.id, message);
  return [...map.values()].sort((x, y) => x.seq - y.seq);
}

// ── 답 흐름(ndjson) ────────────────────────────────────────────────────────

export type YuraStreamEvent =
  | { type: "start" }
  | { type: "tool"; name: string }
  | { type: "delta"; text: string }
  | { type: "discard" }
  | {
      type: "done";
      conversationId: string;
      created: boolean;
      userMessage: YuraMessage;
      assistantMessage: YuraMessage;
      grounded: boolean;
      /** 이 답 아래에 뜬 확인 카드. null = 카드가 왔는데 읽을 수 없는 모양(다시 읽어야 한다). */
      card?: YuraCardView | null;
      /** 그 때문에 닫힌 앞 카드. */
      closedCardId?: string | null;
    }
  | { type: "error"; error: string };

const isMessage = (value: unknown): value is YuraMessage =>
  !!value &&
  typeof value === "object" &&
  typeof (value as YuraMessage).id === "string" &&
  typeof (value as YuraMessage).content === "string" &&
  typeof (value as YuraMessage).seq === "number";

/** 한 줄 → 사건. 모양이 틀린 줄은 버린다(null). */
export function parseYuraStreamLine(line: string): YuraStreamEvent | null {
  const text = line.trim();
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const event = raw as Record<string, unknown>;
  switch (event.type) {
    case "start":
    case "discard":
      return { type: event.type };
    case "tool":
      return typeof event.name === "string" ? { name: event.name, type: "tool" } : null;
    case "delta":
      return typeof event.text === "string" ? { text: event.text, type: "delta" } : null;
    case "error":
      return { error: typeof event.error === "string" ? event.error : "failed", type: "error" };
    case "done": {
      if (typeof event.conversationId !== "string" || !isMessage(event.userMessage) || !isMessage(event.assistantMessage)) return null;
      const assistant = event.assistantMessage;
      return {
        assistantMessage: { ...assistant, evidence: Array.isArray(assistant.evidence) ? assistant.evidence : [] },
        ...(event.card ? { card: isYuraCardView(event.card) ? event.card : null, closedCardId: typeof event.closedCardId === "string" ? event.closedCardId : null } : {}),
        conversationId: event.conversationId,
        created: event.created === true,
        grounded: event.grounded !== false,
        type: "done",
        userMessage: { ...event.userMessage, evidence: Array.isArray(event.userMessage.evidence) ? event.userMessage.evidence : [] },
      };
    }
    default:
      return null;
  }
}

/** 조각으로 오는 글자를 줄로 자른다 — 끝나지 않은 줄은 다음 조각까지 들고 있는다. */
export function createYuraLineBuffer() {
  let rest = "";
  return {
    push(chunk: string): string[] {
      rest += chunk;
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      return lines.filter((line) => line.trim() !== "");
    },
    flush(): string[] {
      const last = rest.trim();
      rest = "";
      return last ? [last] : [];
    },
  };
}

export type YuraStreamView = {
  /** idle = 안 보냄 · waiting = 보냈고 글자 전 · streaming = 글자 오는 중. */
  phase: "idle" | "waiting" | "streaming";
  text: string;
  /** 지금 쓰는 도구(「찾아보는 중」 줄). 글자가 오기 시작하면 지운다. */
  tool: string | null;
};

export const YURA_STREAM_IDLE: YuraStreamView = { phase: "idle", text: "", tool: null };
export const YURA_STREAM_WAITING: YuraStreamView = { phase: "waiting", text: "", tool: null };

/** 사건 하나를 화면 상태에 반영. `done` · `error` 는 호출부가 따로 처리하고 여기서는 idle 로 돌린다. */
export function reduceYuraStream(view: YuraStreamView, event: YuraStreamEvent): YuraStreamView {
  switch (event.type) {
    case "start":
      return view.phase === "idle" ? YURA_STREAM_WAITING : view;
    case "tool":
      return { ...view, phase: view.text ? "streaming" : "waiting", tool: event.name };
    case "delta":
      return { phase: "streaming", text: view.text + event.text, tool: null };
    case "discard":
      // 서버가 지금까지 흘린 글자를 버리라고 했다(도구를 쓰기 전의 말 · 다시 쓰는 답).
      return { phase: "waiting", text: "", tool: view.tool };
    case "done":
    case "error":
      return YURA_STREAM_IDLE;
  }
}

// ── 표시 ───────────────────────────────────────────────────────────────────

const DAY_KEY: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric" };
export const YURA_CHAT_CLOCK: Intl.DateTimeFormatOptions = { hour: "2-digit", hourCycle: "h23", minute: "2-digit" };
const MONTH_DAY: Intl.DateTimeFormatOptions = { day: "numeric", month: "numeric" };
const FULL_DAY: Intl.DateTimeFormatOptions = { day: "numeric", month: "numeric", year: "numeric" };
const zoneFormats = new Map<string, Intl.DateTimeFormat>();

/** 날짜 틀 — (언어 · 시간대 · 모양)마다 한 번만 만든다(목록 줄마다 새로 만들면 느리다). */
export const yuraZoneFormat = (locale: string, timeZone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
  const key = `${locale}|${timeZone}|${JSON.stringify(options)}`;
  let format = zoneFormats.get(key);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat(locale, { ...options, timeZone });
    } catch {
      // 읽을 수 없는 시간대(빈 값 · Intl 이 모르는 이름) — 던지지 않고 UTC 로.
      format = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
    }
    zoneFormats.set(key, format);
  }
  return format;
};

/**
 * 목록 · 기억의 날짜 — 오늘이면 시각, 올해면 월 · 일, 아니면 연 · 월 · 일. **회사 시간대**(`timeZone` — 서버가 읽은
 * `organizations.timezone`)로 적고 「오늘」 · 「올해」도 그 시간대로 가른다. 보는 기기의 시간대는 쓰지 않는다.
 */
export function formatYuraWhen(iso: string, locale: string, timeZone: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  // "2026-12-22" — 그 시간대의 날짜.
  const day = yuraZoneFormat("en-CA", timeZone, DAY_KEY);
  const [dateKey, nowKey] = [day.format(date), day.format(now)];
  if (dateKey === nowKey) return yuraZoneFormat(locale, timeZone, YURA_CHAT_CLOCK).format(date);
  if (dateKey.slice(0, 4) === nowKey.slice(0, 4)) return yuraZoneFormat(locale, timeZone, MONTH_DAY).format(date);
  return yuraZoneFormat(locale, timeZone, FULL_DAY).format(date);
}

/** 찾기 결과 조각에서 찾는 말 자리를 나눈다(굵게 그릴 부분). 대소문자 무시, 첫 자리만. */
export function splitYuraSnippet(snippet: string, query: string): [string, string, string] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [snippet, "", ""];
  const at = snippet.toLowerCase().indexOf(needle);
  if (at < 0) return [snippet, "", ""];
  return [snippet.slice(0, at), snippet.slice(at, at + needle.length), snippet.slice(at + needle.length)];
}

// ── 서버 액션 부르기 · 목록 위치 · 찾기 ─────────────────────────────────────

/**
 * 서버 액션이 던져도(연결 끊김 · 배포가 바뀜) 결과 모양으로 받는다 — 화면은 늘 `ok` 만 보면 된다.
 * 던진 채로 두면 낙관적으로 바꾼 줄이 안 돌아오고 확인 창 단추가 꺼진 채 남는다.
 */
export async function yuraSafe<T extends { ok: boolean }>(call: Promise<T> | (() => Promise<T>)): Promise<T | { ok: false; error: "failed" }> {
  try {
    return await (typeof call === "function" ? call() : call);
  } catch {
    return { error: "failed", ok: false };
  }
}

/** 목록은 offset 방식(「다음 시작 위치」 글자)이다 — 화면에서 줄을 빼면(삭제 · 보관) 그만큼 당겨야 다음 쪽이 한 줄을 건너뛰지 않는다. */
export function shiftYuraCursor(cursor: string | null, removed: number): string | null {
  if (cursor === null || removed <= 0 || !/^\d+$/.test(cursor)) return cursor;
  return String(Math.max(0, Number(cursor) - removed));
}

/** 다듬은 검색어가 실제로 바뀌었나 — 빈칸만 더한 것이면 다시 찾지 않는다(찾기 효과도 다시 돌지 않아 「불러오는 중」에 멈춘다). */
export function yuraSearchNeedsLoad(previous: string, next: string): boolean {
  const query = next.trim();
  return query !== "" && query !== previous.trim();
}

/**
 * 새 대화에서 물었는데 끝 줄을 못 받았다(멈춤 · 연결 끊김) — 서버에는 저장됐을 수 있다.
 * 묻기 전에는 없었고 그 뒤에 생긴 대화가 **하나뿐**이면 그 대화다(다시 물을 때 대화가 둘로 갈리지 않게). 둘 이상이면 고르지 않는다.
 */
export function findYuraNewConversation(
  knownIds: ReadonlySet<string>,
  items: readonly YuraConversation[],
  askedAt: number,
): YuraConversation | null {
  // 기기 시계와 서버 시계가 조금 달라도 놓치지 않게 1분 여유.
  const found = items.filter((item) => !knownIds.has(item.id) && Date.parse(item.createdAt) >= askedAt - 60_000);
  return found.length === 1 ? found[0] : null;
}

/**
 * 위에서 고른 대화가 정말 내 질문으로 시작하나 — 다른 창 · 다른 기기에서 같은 때에 만든 대화로 들어가지 않게,
 * 그 대화를 읽어 첫 사용자 글이 방금 물은 글과 같은지 본다. 서버가 질문을 저장할 때 쓰는 다듬기(`normalizeYuraContent`)를
 * 그대로 쓴다 — 저장될 수 없는 글(빈 글 · 너무 긴 글 · NUL)은 어느 대화와도 맞지 않는다.
 */
export function yuraFirstQuestionMatches(messages: readonly YuraMessage[], question: string): boolean {
  const first = messages.find((message) => message.role === "user");
  const asked = normalizeYuraContent(question, "user");
  return first !== undefined && asked !== null && normalizeYuraContent(first.content, "user") === asked;
}

// ── 화면을 옮겨도 남는 상태 ─────────────────────────────────────────────────

export type YuraDone = Extract<YuraStreamEvent, { type: "done" }>;
export type YuraAskOutcome = { ok: true; done: YuraDone } | { ok: false; reason: YuraChatBlockReason };

/** 보낸 질문 하나 — 답이 흐르는 동안, 그리고 끝난 결과를 화면이 가져갈 때까지. */
export type YuraChatAsk = {
  /** 물을 때의 대화(null = 새 대화). */
  conversationId: string | null;
  question: string;
  startedAt: number;
  view: YuraStreamView;
  outcome: YuraAskOutcome | null;
};

/**
 * 대시보드는 페이지마다 셸이 새로 붙는다 — 열림 · 지금 대화 · 쓰던 글 · 목록 펼침 · 흐르는 답을 컴포넌트 밖에 둔다
 * (yura-chat-store.ts). `owner` = 사람 · 회사: 바뀌면 지난 사람 것은 전부 버린다.
 */
export type YuraChatSession = {
  owner: string | null;
  open: boolean;
  /**
   * 사용자가 방금 열었다(아직 화면이 받아 가지 않음). 입력 칸 초점 · 패널 등장 움직임은 이때만 —
   * 페이지를 옮겨 화면이 다시 붙을 때는 초점을 뺏지 않고 조용히 그 자리에 있는다.
   */
  fresh: boolean;
  currentId: string | null;
  draft: string;
  listOpen: boolean;
  ask: YuraChatAsk | null;
};

export const YURA_SESSION_EMPTY: YuraChatSession = {
  ask: null,
  currentId: null,
  draft: "",
  fresh: false,
  listOpen: false,
  open: false,
  owner: null,
};

export type YuraSessionAction =
  | { type: "open"; owner: string }
  | { type: "close" }
  | { type: "settle" }
  | { type: "owner"; owner: string }
  | { type: "end" }
  | { type: "current"; id: string | null }
  | { type: "draft"; text: string }
  | { type: "restoreDraft"; question: string }
  | { type: "list"; open: boolean }
  | { type: "askStart"; question: string; conversationId: string | null; startedAt: number }
  | { type: "askView"; view: YuraStreamView }
  | { type: "askEnd"; outcome: YuraAskOutcome }
  | { type: "askClear" };

export function reduceYuraSession(state: YuraChatSession, action: YuraSessionAction): YuraChatSession {
  switch (action.type) {
    case "open":
      if (state.owner !== action.owner) return { ...YURA_SESSION_EMPTY, fresh: true, open: true, owner: action.owner };
      return state.open ? state : { ...state, fresh: true, open: true };
    case "close":
      return state.open || state.fresh ? { ...state, fresh: false, open: false } : state;
    case "settle":
      return state.fresh ? { ...state, fresh: false } : state;
    case "owner":
      // 셸이 지금 사람 · 회사를 알린다. 바뀌었으면 열지 않았어도 전부 버린다(A → B → A 로 돌아와도 저절로 열리지 않게).
      return state.owner === null || state.owner === action.owner ? state : YURA_SESSION_EMPTY;
    case "end":
      // 유라가 내려갔다(AI 끔 · 권한 회수) — 닫고 흐르던 답도 버린다. 쓰던 글 · 보던 대화는 같은 사람 것이라 둔다.
      return state.open || state.fresh || state.ask ? { ...state, ask: null, fresh: false, open: false } : state;
    case "current":
      return state.currentId === action.id ? state : { ...state, currentId: action.id };
    case "draft":
      return state.draft === action.text ? state : { ...state, draft: action.text };
    case "restoreDraft":
      // 그 사이 새로 쓴 글이 있으면 덮지 않는다.
      return state.draft.trim() ? state : { ...state, draft: action.question };
    case "list":
      return state.listOpen === action.open ? state : { ...state, listOpen: action.open };
    case "askStart":
      return {
        ...state,
        ask: {
          conversationId: action.conversationId,
          outcome: null,
          question: action.question,
          startedAt: action.startedAt,
          view: YURA_STREAM_WAITING,
        },
      };
    case "askView":
      return state.ask && !state.ask.outcome ? { ...state, ask: { ...state.ask, view: action.view } } : state;
    case "askEnd":
      return state.ask && !state.ask.outcome ? { ...state, ask: { ...state.ask, outcome: action.outcome, view: YURA_STREAM_IDLE } } : state;
    case "askClear":
      return state.ask ? { ...state, ask: null } : state;
  }
}
