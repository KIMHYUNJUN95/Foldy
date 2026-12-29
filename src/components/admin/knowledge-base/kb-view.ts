/**
 * 지식베이스 화면(묶음 E0) 순수 판정 — 표 칸 상태 · 후보 묶기 · 거르기 · 오류 문구 키. 서버 import 없음(테스트 · 클라이언트 공용).
 * 상태 말은 하나로(시안): 승인 · 공통 · 비어 있음 · 곧 끝남 · 대기 · 번역 · — · 사람이 답함. docs/product/51a §10
 */
import type {
  AccessCodeKind,
  AccessCodeStatus,
  KbBuilding,
  KbCandidate,
  KbErrorKey,
  KbFailure,
  KbGrid,
  KbItemInput,
  KbItemSummary,
  KbScope,
  KbTextInput,
  KbTopic,
  KbUndoBlocked,
} from "@/lib/ai/kb-types";

/** 칸 상태 — `approved` 승인 · `common` 회사 공통 답이 대신 · `empty` 질문이 왔는데 답 없음(빨강) · `none` — · `human` 사람이 답함 · `perBuilding` 회사 칸인데 건물마다 답. */
export type KbCellTone = "approved" | "common" | "empty" | "none" | "human" | "perBuilding";

export type KbCell = {
  tone: KbCellTone;
  /** 이 칸에서 지금 쓰이는 항목(건물 · 회사). 방 항목만 있으면 null. */
  item: KbItemSummary | null;
  /** 방 단위 승인 항목 수(건물 칸만). */
  roomItems: number;
  /** 회사 손님 언어 중 번역해서 보내는 언어가 있다 → 「· 번역」. */
  translated: boolean;
  /** 7일 안에 끝나면 끝나는 날(YYYY-MM-DD) → 「곧 끝남 · 12/31」. */
  endingOn: string | null;
  /** 이 칸(주제 · 건물)의 승인 대기 후보 수 → 「대기 N」. */
  pending: number;
  /** 최근 30일, 답을 못 찾은 고객 질문 수 → 「질문 N건」. */
  questions: number;
};

export const KB_ENDING_SOON_DAYS = 7;
/** 이만큼 쓰인 답을 고치면 「많이 쓰인 답을 고칠까요」를 먼저 묻는다(결정 9). */
export const KB_HEAVY_USAGE = 20;
/** 승인 · 버리기 「되돌리기」 토스트 시간 — 보내기는 바로, 되돌리기는 서버가 10분 안에서 판정한다. */
export const KB_UNDO_MS = 5000;

function ymdToDays(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** 두 회사 날짜 사이 일수(b - a). 시간대 없는 날짜 키끼리라 UTC 셈이 안전하다. */
export function daysBetween(a: string, b: string): number {
  return ymdToDays(b) - ymdToDays(a);
}

/** 오늘 쓰이는 승인 항목인가 — 승인 · 기간 안 · 직원 전용 아님. */
export function isLive(item: KbItemSummary): boolean {
  return item.status === "approved" && item.state === "active" && item.audience !== "staff_only";
}

export function endingOn(item: KbItemSummary | null, today: string): string | null {
  if (!item?.validUntil) return null;
  const left = daysBetween(today, item.validUntil);
  return left >= 0 && left <= KB_ENDING_SOON_DAYS ? item.validUntil : null;
}

/** 후보 수 — (주제, 건물) 칸별. 회사 칸 = 건물 없음. 주제 모르는 후보는 표에 안 센다(승인 대기 목록에만). */
export function pendingByCell(candidates: readonly KbCandidate[]): Map<string, number> {
  const out = new Map<string, number>();
  const reviewed = new Set<string>();
  for (const c of candidates) {
    if (!c.topicKey) continue;
    const key = cellKey(c.topicKey, c.buildingId);
    // 정리한 지난 답장은 주제 · 건물 하나가 검토 한 건 — 근거 답장 수만큼 세지 않는다. 건물을 모르는 답은 어느 칸에도 안 센다.
    if (c.review) {
      if (c.review.needsBuilding || reviewed.has(key)) continue;
      reviewed.add(key);
    }
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

export function cellKey(topicKey: string, buildingId: string | null): string {
  return `${topicKey}|${buildingId ?? "org"}`;
}

/** 한 칸의 상태. `buildingId` null = 회사 공통 열. */
export function kbCell(
  grid: Pick<KbGrid, "items" | "today">,
  topic: Pick<KbTopic, "key" | "neverAuto">,
  buildingId: string | null,
  pending: ReadonlyMap<string, number>,
  /** 칸별 답 없는 질문 수(「답변 필요」 · `gapsByCell`). */
  gaps?: ReadonlyMap<string, number>,
): KbCell {
  const waiting = pending.get(cellKey(topic.key, buildingId)) ?? 0;
  const questions = topic.neverAuto ? 0 : (gaps?.get(cellKey(topic.key, buildingId)) ?? 0);
  const asked = waiting > 0 || questions > 0;
  const base = { roomItems: 0, translated: false, endingOn: null, pending: waiting, questions };
  if (topic.neverAuto) return { ...base, tone: "human", item: null };
  const live = grid.items.filter((i) => i.topicKey === topic.key && isLive(i));
  const org = live.find((i) => i.scope === "org") ?? null;
  if (buildingId === null) {
    if (org) {
      return { ...base, tone: "approved", item: org, translated: org.translatedLangs.length > 0, endingOn: endingOn(org, grid.today) };
    }
    const anyBuilding = live.some((i) => i.scope !== "org");
    return { ...base, tone: anyBuilding ? "perBuilding" : asked ? "empty" : "none", item: null };
  }
  const own = live.find((i) => i.scope === "building" && i.buildingId === buildingId) ?? null;
  const rooms = live.filter((i) => i.scope === "room" && i.buildingId === buildingId).length;
  if (own || rooms > 0) {
    return {
      ...base,
      tone: "approved",
      item: own,
      roomItems: rooms,
      translated: Boolean(own && own.translatedLangs.length > 0),
      endingOn: endingOn(own, grid.today),
    };
  }
  if (org) return { ...base, tone: "common", item: org, translated: org.translatedLangs.length > 0 };
  return { ...base, tone: asked ? "empty" : "none", item: null };
}

/**
 * 칸 패널 아래 버튼 — 답이 있으면 「기간 끝내기 · 고치기」, 없으면 「쓰기」, 쓰기 권한이 없으면 없음.
 * 자동 금지(항상 직원) 주제도 같다: AI 가 보내지 않을 뿐, 그 답은 직원이 보고 쓰므로 고칠 수 있어야 한다.
 */
export function kbPanelFoot(input: { canWrite: boolean; hasLive: boolean }): "edit" | "write" | "none" {
  if (!input.canWrite) return "none";
  return input.hasLive ? "edit" : "write";
}

/** 채운 정도 — 사람이 답하는 주제를 뺀 (주제 × 건물) 칸 중 답이 쓰이는(승인 · 공통) 칸 비율 0~100. 칸이 없으면 null. */
export function kbCoverage(grid: Pick<KbGrid, "items" | "today" | "topics" | "buildings">): number | null {
  const topics = grid.topics.filter((t) => !t.neverAuto);
  const total = topics.length * grid.buildings.length;
  if (total === 0) return null;
  const none = new Map<string, number>();
  let filled = 0;
  for (const t of topics) {
    for (const b of grid.buildings) {
      const tone = kbCell(grid, t, b.id, none).tone;
      if (tone === "approved" || tone === "common") filled += 1;
    }
  }
  return Math.round((filled / total) * 100);
}

export type KbRowFilter = "all" | "attention" | "ending" | "translated";

/** 줄(주제) 거르기 — 상태 필터 + 이름 · 답 찾기. `cells` 는 그 줄의 칸들(회사 열 포함). */
export function rowMatches(filter: KbRowFilter, cells: readonly KbCell[]): boolean {
  if (filter === "all") return true;
  if (filter === "attention") return cells.some((c) => c.tone === "empty" || c.pending > 0 || c.questions > 0);
  if (filter === "ending") return cells.some((c) => c.endingOn !== null);
  return cells.some((c) => c.translated);
}

export function textMatches(query: string, haystack: readonly (string | null | undefined)[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return haystack.some((h) => (h ?? "").toLowerCase().includes(q));
}

/** 후보를 묶음(`groupKey`)으로 — 묶음 순서는 가장 최근 후보 먼저, 묶음 안도 최근 먼저. */
export function groupCandidates(candidates: readonly KbCandidate[]): KbCandidate[][] {
  const groups = new Map<string, KbCandidate[]>();
  for (const c of [...candidates].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    groups.set(c.groupKey, [...(groups.get(c.groupKey) ?? []), c]);
  }
  return [...groups.values()];
}

/** 여러 후보를 한 답으로 합칠 수 있나 — 같은 묶음이어야 한다(같은 주제 · 건물). */
export function canMergeCandidates(selected: readonly KbCandidate[]): boolean {
  return selected.length > 1 && selected.every((c) => c.groupKey === selected[0].groupKey && !kbCandidateSolo(c));
}

/** 하나씩만 승인하는 후보 — Beds24 숙소 글(언어별 글 전부) · 「자료와 다름」(지금 자료를 바꿈). 합쳐 승인에서 뺀다. */
export function kbCandidateSolo(c: Pick<KbCandidate, "differsFromItemId" | "importDraft">): boolean {
  return Boolean(c.differsFromItemId) || c.importDraft?.kind === "beds24_text";
}

/** 후보의 답 글(기본 언어 → 아무 언어). */
export function candidateAnswer(c: KbCandidate, baseLang: string): string {
  if (c.answer) return c.answer;
  return c.bodies[baseLang] ?? Object.values(c.bodies)[0] ?? "";
}

/** 오류 키 → `knowledgeBase.errors` 의 문구 키. 모르는 키는 `failed`. */
export function kbErrorKey(key: KbErrorKey | string): KbErrorKey {
  const known: readonly KbErrorKey[] = [
    "forbidden",
    "invalid",
    "not_found",
    "conflict",
    "stale",
    "already_decided",
    "secret_like",
    "not_closed",
    "no_reply",
    "failed",
  ];
  return (known as readonly string[]).includes(key) ? (key as KbErrorKey) : "failed";
}

/** `M/D` — 회사 날짜 키를 짧게(표 칸 · 기간 줄). */
export function shortDate(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number);
  return `${m}/${d}`;
}

/** 어제(정책 바뀜: 새 답 시작 전날 지금 답이 끝난다 — 서버와 같은 셈). */
export function dayBefore(ymd: string): string {
  const days = ymdToDays(ymd) - 1;
  return new Date(days * 86_400_000).toISOString().slice(0, 10);
}

/** 주제 표시 이름 — 회사가 붙인 이름 › i18n 기본 이름 › 키. */
export function topicLabel(topic: Pick<KbTopic, "key" | "name">, names: Readonly<Record<string, string>>): string {
  return topic.name ?? names[topic.key] ?? topic.key;
}

/** 언어 줄 순서 — 회사 기본 언어 먼저, 나머지는 회사 손님 언어 순서. */
export function orderedLanguages(baseLang: string, languages: readonly string[]): string[] {
  return [baseLang, ...languages.filter((l) => l !== baseLang)];
}

/** 방 비밀번호 줄을 보여 줄 주제 — 출입 방법 · 와이파이만(결정 11). 다른 주제엔 비밀번호 줄이 없다. */
export const KB_TOPIC_ACCESS_KINDS: Readonly<Record<string, readonly AccessCodeKind[]>> = {
  check_in_method: ["entry"],
  wifi: ["wifi_name", "wifi_password"],
};

export type KbAccessRow = {
  /** null = 건물 공용 줄. */
  roomId: string | null;
  kind: AccessCodeKind;
  code: AccessCodeStatus | null;
};

/**
 * 한 건물 · 한 주제의 방 비밀번호 줄 — 건물 공용 줄(있을 때만, `withEmptyShared` 면 빈 줄도) 다음에 방 순서대로, 방마다 그 주제의 종류 하나씩.
 * 「확인 필요」(needsReview) 줄은 손님에게 쓰지 않으니 `review` 로 따로 모은다.
 */
export function accessRowsFor(
  topicKey: string,
  building: Pick<KbBuilding, "id" | "rooms">,
  codes: readonly AccessCodeStatus[],
  options: { withEmptyShared?: boolean } = {},
): { rows: KbAccessRow[]; needsReview: number; review: AccessCodeStatus[] } {
  const kinds = KB_TOPIC_ACCESS_KINDS[topicKey] ?? [];
  if (kinds.length === 0) return { rows: [], needsReview: 0, review: [] };
  const mine = codes.filter((c) => c.buildingId === building.id && kinds.includes(c.kind));
  const live = mine.filter((c) => !c.needsReview);
  const review = mine.filter((c) => c.needsReview);
  const rows: KbAccessRow[] = [];
  for (const kind of kinds) {
    const shared = live.find((c) => c.roomId === null && c.kind === kind) ?? null;
    if (shared || options.withEmptyShared) rows.push({ roomId: null, kind, code: shared });
  }
  for (const room of building.rooms) {
    for (const kind of kinds) rows.push({ roomId: room.id, kind, code: live.find((c) => c.roomId === room.id && c.kind === kind) ?? null });
  }
  return { rows, needsReview: review.length, review };
}

/** 서버(`ACCESS_CODE_VALUE_MAX`)와 같은 한도 — 서버 모듈은 화면에서 못 부르니 숫자만 맞춘다. */
export const ACCESS_CODE_INPUT_MAX = 200;

/** 저장 전 값 판정 — 앞뒤 공백을 떼고 비었거나 200자를 넘으면 `invalid`(서버도 같은 판정). */
export function accessCodeInputError(value: string): "invalid" | null {
  const v = value.trim();
  return v.length === 0 || v.length > ACCESS_CODE_INPUT_MAX ? "invalid" : null;
}

/** 저장 · 방 고르기 뒤 목록 — 같은 id 는 바꾸고, 없으면 더한다(값은 없고 상태만). */
export function upsertAccessCode(codes: readonly AccessCodeStatus[], code: AccessCodeStatus): AccessCodeStatus[] {
  return codes.some((c) => c.id === code.id) ? codes.map((c) => (c.id === code.id ? code : c)) : [...codes, code];
}

/** 방 고르기 목록에서 이미 그 종류 값이 있는 방(고르면 conflict) — 화면은 이 방들을 고를 수 없게 둔다. */
export function roomsWithKind(codes: readonly AccessCodeStatus[], buildingId: string, kind: AccessCodeKind): Set<string> {
  return new Set(
    codes.filter((c) => c.buildingId === buildingId && c.kind === kind && !c.needsReview && c.roomId).map((c) => c.roomId as string),
  );
}

// ── 되돌리기(서버 액션, 51a §10-10a) ──────────────────────────────────────────────

/**
 * 되돌리기 실패 문구 키 — 막힌 이유(`undoBlocked`: 10분 지남 · 그 사이 고침 · AI 가 씀 · 지난 대화 동의를 거둠)가 있으면 그것,
 * 이미 처리됨 · 권한 없음(승인한 사람만) · 없어짐은 「되돌릴 수 없어요」 한 줄, 그 밖은 실패.
 */
export function kbUndoFailKey(failure: KbFailure): KbUndoBlocked | "gone" | "failed" {
  if (failure.undoBlocked) return failure.undoBlocked;
  if (failure.error === "already_decided" || failure.error === "forbidden" || failure.error === "not_found") return "gone";
  return "failed";
}

/** 실패 뒤 표 · 후보를 다시 받아야 하는 오류(다른 사람이 먼저 바꿈). */
export function kbNeedsRefresh(error: KbErrorKey): boolean {
  return error === "conflict" || error === "stale" || error === "already_decided";
}

/** 승인이 실패했을 때 그 후보 패널에 붙이는 상태 — 고친 글 · 주제 · 범위를 그대로 두고 오류를 붙인다. */
export type KbApproveRetry = {
  ids: string[];
  topicKey: string;
  scope: KbScope;
  answer: string;
  /** 언어별 글(Beds24 숙소 글 후보) — 다시 열 때 모든 언어를 그대로. */
  texts?: KbTextInput[];
  failure: KbFailure;
};

/** 이미 결정된 후보(already_decided)는 붙일 것이 없다 — `null`(토스트로). */
export function kbApproveRetry(ids: string[], item: KbItemInput, failure: KbFailure): KbApproveRetry | null {
  if (failure.error === "already_decided") return null;
  return { ids, topicKey: item.topicKey, scope: item.scope, answer: item.texts[0]?.body ?? "", texts: item.texts, failure };
}

/**
 * 저장 뒤 패널에 보여 줄 「지금 답」 — 저장된 항목이 지금 쓰이는 답일 때만 바로 넣는다. 미래 날짜 새 답(정책 바꿈)이면
 * 지금 답이 아니므로 지금 답을 다시 받는다. 지금 답이 없으면 표를 새로 받은 뒤 정해진다.
 */
export function kbDetailAfterSave(savedId: string, liveId: string | null): "set" | "refetch" | "skip" {
  if (!liveId) return "skip";
  return savedId === liveId ? "set" : "refetch";
}

/** 비밀번호 줄의 편집 키 — 표 줄(`${roomId ?? "shared"}-${kind}`)과 같게. 「확인 필요」 줄은 편집하지 않으니 null. */
export function accessEditKey(code: AccessCodeStatus): string | null {
  return code.needsReview ? null : `${code.roomId ?? "shared"}-${code.kind}`;
}

/** 겹쳐 보낸 다시 받기 중 마지막에 시작한 것만 쓰게 — 늦게 온 옛 응답이 새 응답을 덮지 않는다. */
export function kbLatestGate() {
  let seq = 0;
  return { next: () => ++seq, isLatest: (n: number) => n === seq };
}

