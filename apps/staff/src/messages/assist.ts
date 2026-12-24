// 메시지 쓰기 2차의 판정 — 웹(ai-assist-model · ai-state-model · guest-info-model · task-link-model · stall-notice)의 규칙을
// 옮긴 순수 로직. 출입 번호 · 초안 · 넣기 자료는 여기서도 기기에 저장하지 않고 로그에 남기지 않는다.
import type {
  AppGuestAccessCode,
  AppGuestAssistDraftSuccess,
  AppGuestCheckNowSuccess,
  AppGuestComposerInserts,
  AppGuestConversationAiView,
  AppGuestEvidenceChip,
  AppGuestMessageProvenance,
  AppGuestStallNotice,
} from '../core/contract';
import { fill, type GuestCopy } from '../i18n/copy';
import { webCopy } from '../i18n/webCopy.generated';

const SHARED = webCopy.shared;

// ── AI 초안 ───────────────────────────────────────────────────────────────────────────────────────

export type AssistCheck = { text: string; why: string };
export type AssistDraft = {
  draftId: string;
  checks: AssistCheck[];
  needsHuman: boolean;
  reason: string | null;
  /** 이 초안이 남긴 빈칸. 글에 남아 있으면 보내지 못한다. */
  placeholders: string[];
  wrong: 'none' | 'asking' | 'noted' | 'kept';
  /** 다시 만들기가 안 됐을 때 — 앞 초안과 글은 그대로 두고 한 줄로만 알린다. */
  redo?: 'fail' | 'cap' | 'consent' | 'direct';
};
export type AssistState =
  { kind: 'idle' } | { kind: 'loading' } | ({ kind: 'draft' } & AssistDraft) | { kind: 'direct'; reason: string | null } | { kind: 'cap' } | { kind: 'consent' } | { kind: 'fail' };

export type DraftResult = { kind: 'ok'; data: AppGuestAssistDraftSuccess } | { kind: 'failed'; code: string };

/** 화면을 떠난 뒤 · 손님이 새 말을 보낸 뒤 늦게 온 결과 — 초안일 때만 버렸다고 알린다(직접 답하라는 결과는 평가할 초안이 없다). */
export function lateDraftDiscardId(result: DraftResult): string | null {
  return result.kind === 'ok' && result.data.kind === 'draft' ? result.data.draftId : null;
}

/** 초안 쓰기 · 다시 시도는 입력 칸을 덮어쓴다 — 쓰던 글이 있으면 먼저 묻는다. */
export function overwriteNeedsConfirm(text: string): boolean {
  return text.trim() !== '';
}

/** 초안 만들기 결과 → 다음 상태 · 입력 칸에 넣을 글 · 버림으로 알릴 앞 초안. 자동으로 다시 부르지 않는다. */
export function resolveDraftResult(prev: AssistDraft | null, result: DraftResult): { state: AssistState; text: string | null; discardId: string | null; noQuestion: boolean } {
  if (result.kind === 'ok' && result.data.kind === 'draft') {
    const d = result.data;
    return {
      state: { kind: 'draft', draftId: d.draftId, checks: d.checks, needsHuman: d.needsHuman, reason: d.reason, placeholders: d.placeholders, wrong: 'none' },
      text: d.text,
      discardId: prev && prev.draftId !== d.draftId ? prev.draftId : null,
      noQuestion: false,
    };
  }
  const direct = result.kind === 'ok';
  const code = result.kind === 'failed' ? result.code : '';
  const cap = code === 'cap';
  // 회사의 AI 사용 동의가 없다 — 다시 눌러도 풀리지 않아 실패와 나눈다.
  const consent = code === 'consent_required';
  const noQuestion = !direct && code === 'invalid';
  if (prev) {
    const redo = direct ? 'direct' : cap ? 'cap' : consent ? 'consent' : noQuestion ? undefined : 'fail';
    return { state: { kind: 'draft', ...prev, wrong: 'none', ...(redo ? { redo } : {}) }, text: null, discardId: null, noQuestion };
  }
  let state: AssistState;
  if (result.kind === 'ok') state = { kind: 'direct', reason: result.data.reason };
  else if (cap) state = { kind: 'cap' };
  else if (consent) state = { kind: 'consent' };
  else if (noQuestion) state = { kind: 'idle' };
  else state = { kind: 'fail' };
  return { state, text: null, discardId: null, noQuestion };
}

export function placeholdersLeft(text: string, placeholders: readonly string[]): string[] {
  return placeholders.filter((slot) => slot && text.includes(slot));
}

/** 보내기를 막는 빈칸 — 초안이 남긴 것 + 세 언어의 정해진 빈칸(초안이 없어도 붙여 넣은 글에 있으면 막는다). */
export function blockingSlots(text: string, draftPlaceholders: readonly string[] = []): string[] {
  return placeholdersLeft(text, [...new Set([...draftPlaceholders, ...SHARED.assistPlaceholders])]);
}

/** 아직 글에 남아 있는 「확인 필요」 수. */
export function checksLeft(text: string, checks: readonly { text: string }[]): number {
  return checks.filter((check) => {
    const needle = check.text.trim();
    return needle.length > 0 && text.includes(needle);
  }).length;
}

/** 이번 달 한도가 다시 열리는 달(다음 달 1일). `todayKey` = 운영 날짜 `YYYY-MM-DD`. */
export function capReopenDate(todayKey: string): { year: number; month: number } {
  const year = Number(todayKey.slice(0, 4));
  const month = Number(todayKey.slice(5, 7));
  return month >= 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}

/** 초안을 받은 뒤 글을 모두 지웠다 — 그 초안은 버린다. 이제 쓰는 글은 직원의 글이라 `assistDraftId` 를 싣지 않는다(웹과 같다). */
export function draftDroppedByEdit(state: AssistState, nextText: string): boolean {
  return state.kind === 'draft' && nextText.trim() === '';
}

/**
 * 글을 고쳤을 때 초안을 어떻게 할지. 모두 지우면 버리는데(`discard` — 서버에 버림으로 알린다),
 * 보내는 중이거나 결과를 모르는 답장의 초안은 이미 쓰였을 수 있어 알리지 않고 내려놓기만 한다(`release`).
 */
export function draftEraseAction(state: AssistState, nextText: string, held: boolean): 'keep' | 'discard' | 'release' {
  if (!draftDroppedByEdit(state, nextText)) return 'keep';
  return held ? 'release' : 'discard';
}

// ── 넣기 ──────────────────────────────────────────────────────────────────────────────────────────

export type InsertLang = 'ko' | 'ja' | 'en';
const isInsertLang = (value: string): value is InsertLang => value === 'ko' || value === 'ja' || value === 'en';

/** 넣을 글의 언어 — 번역해서 보내는 중이면 직원 말, 아니면 손님 말(ko · ja · en 밖이면 영어). */
export function insertLanguageFor(guestLanguage: string | null, translateTarget: string | null, staffLocale: string): InsertLang {
  if (translateTarget) return isInsertLang(staffLocale) ? staffLocale : 'en';
  const base = guestLanguage?.toLowerCase().split(/[-_]/)[0] ?? '';
  return isInsertLang(base) ? base : 'en';
}

/** 커서 자리에 넣는다(고른 글이 있으면 바꾼다). 앞 글이 빈칸으로 끝나지 않으면 한 칸 띄운다. 커서는 넣은 글 뒤. */
export function insertAt(text: string, selection: { start: number; end: number } | null, raw: string): { text: string; cursor: number } {
  const insert = raw.replace(/\r\n?/g, '\n');
  const start = Math.min(Math.max(selection?.start ?? text.length, 0), text.length);
  const end = Math.min(Math.max(selection?.end ?? start, start), text.length);
  const before = text.slice(0, start);
  const gap = before && !/\s$/.test(before) ? ' ' : '';
  return { text: `${before}${gap}${insert}${text.slice(end)}`, cursor: before.length + gap.length + insert.length };
}

// ── 넣기 자료 ─────────────────────────────────────────────────────────────────────────────────────

export type InsertShelfState = { status: 'idle' | 'loading' | 'failed'; data: AppGuestComposerInserts | null; partial: boolean };
export type InsertLoad = () => Promise<{ kind: 'ok'; data: AppGuestComposerInserts } | { kind: 'failed'; code: string } | { kind: 'dropped' } | { kind: 'busy' }>;

/** 추천 문구를 바로 넣는 데 필요한 것만 — 건물 정보와 직원용 번호는 뺀다. */
function repliesOnly(data: AppGuestComposerInserts): AppGuestComposerInserts {
  return { building: null, replies: data.replies, canEditBuilding: data.canEditBuilding };
}

/**
 * 넣기 자료 선반 — 메모리에만 둔다. 건물 정보(직원용 번호 포함)는 넣기 시트가 열려 있는 동안만 들고 있고,
 * 닫으면 문구만 남긴다(`partial`). 추천 문구용 미리 읽기도 문구만 남긴다. 앱이 뒤로 가면 모두 지우고 늦은 답은 버린다.
 */
export function createInsertShelf(load: InsertLoad) {
  let state: InsertShelfState = { status: 'idle', data: null, partial: false };
  let turn = 0;
  let open = false;
  const listeners = new Set<() => void>();
  const set = (next: InsertShelfState) => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  const read = async (): Promise<AppGuestComposerInserts | null> => {
    const mine = ++turn;
    // 앞서 읽은 것은 그대로 두고 다시 읽는다.
    set({ ...state, status: 'loading' });
    const result = await load();
    if (mine !== turn) return null;
    if (result.kind !== 'ok') {
      set({ ...state, status: 'failed' });
      return null;
    }
    // 시트가 열려 있는지는 답이 온 지금 본다 — 기다리는 사이 닫았으면 번호를 남기지 않는다.
    const data = open ? result.data : repliesOnly(result.data);
    set({ status: 'idle', data, partial: !open });
    return data;
  };
  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** 넣기 시트를 열었다 — 열 때마다 다시 읽는다. */
    open() {
      open = true;
      return read();
    },
    /** 넣기 시트를 닫았다 — 건물 정보 · 직원용 번호를 지운다. */
    close() {
      open = false;
      if (state.data && !state.partial) set({ ...state, data: repliesOnly(state.data), partial: true });
    },
    /** 추천 문구가 누르면 바로 들어가게 미리 읽는다. */
    preload: read,
    /** 앱이 뒤로 갔다 · 화면을 떠났다. */
    hide() {
      turn += 1;
      set({ status: 'idle', data: null, partial: false });
    },
    /** 앱으로 돌아왔다 — 시트가 열려 있을 때만 다시 읽는다. */
    resume() {
      if (open) void read();
    },
  };
}
export type InsertShelf = ReturnType<typeof createInsertShelf>;

// ── 출입 번호 ─────────────────────────────────────────────────────────────────────────────────────

export type CodeVaultState = { phase: 'hidden' } | { phase: 'loading' } | { phase: 'shown'; codes: AppGuestAccessCode[] } | { phase: 'forbidden' } | { phase: 'failed' };
export type CodeLoad = (signal: AbortSignal) => Promise<{ kind: 'ok'; codes: AppGuestAccessCode[] } | { kind: 'failed'; code: string } | { kind: 'dropped' } | { kind: 'busy' }>;

/**
 * 출입 번호 보관함 — 누를 때만 받고 메모리에만 둔다. `wipe()`(숨기기 · 시트 닫기 · 대화/회사 바뀜 · 앱이 뒤로 감)는
 * 값을 버리고 가는 중인 요청을 끊는다. 늦게 온 답은 버린다.
 */
export function createCodeVault(load: CodeLoad) {
  let state: CodeVaultState = { phase: 'hidden' };
  let turn = 0;
  let controller: AbortController | null = null;
  const listeners = new Set<() => void>();
  const set = (next: CodeVaultState) => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async show() {
      const mine = ++turn;
      controller?.abort();
      const own = new AbortController();
      controller = own;
      set({ phase: 'loading' });
      const result = await load(own.signal);
      if (mine !== turn) return;
      controller = null;
      if (result.kind === 'ok') set({ phase: 'shown', codes: result.codes });
      else if (result.kind === 'failed') set({ phase: result.code === 'forbidden' ? 'forbidden' : 'failed' });
      else set({ phase: 'hidden' });
    },
    wipe() {
      turn += 1;
      controller?.abort();
      controller = null;
      if (state.phase !== 'hidden') set({ phase: 'hidden' });
    },
  };
}
export type CodeVault = ReturnType<typeof createCodeVault>;

// ── AI 상태 ───────────────────────────────────────────────────────────────────────────────────────

export type AiStatus = 'paused' | 'human_active' | 'no_evidence' | 'kb_empty';

/** 입력 칸 위 한 줄 — 멈춤 > 사람이 응대 중 > 근거 없음(넘긴 일) > 지식이 비어 있음(켤 수 있는 사람에게만). */
export function aiStatusOf(view: AppGuestConversationAiView | null): AiStatus | null {
  if (!view) return null;
  if (view.paused) return 'paused';
  if (view.humanActive) return 'human_active';
  if (view.handoff?.reasonCode === SHARED.noEvidenceReason) return 'no_evidence';
  if (view.kbEmpty && view.canToggle) return 'kb_empty';
  return null;
}

export type SourceLine =
  | { kind: 'none' }
  | { kind: 'auto' }
  | { kind: 'ai_auto'; chips: AppGuestEvidenceChip[] }
  | { kind: 'ai_draft'; name: string | null; chips: AppGuestEvidenceChip[] }
  | { kind: 'staff'; name: string };

/** 우리가 보낸 글의 출처 — 기록(provenance)이 먼저, 없으면 보내기 종류, 그다음 보낸 사람 이름. */
export function sourceLineOf(message: { outbox: { kind: string } | null; authorName: string | null }, provenance: AppGuestMessageProvenance | null): SourceLine {
  if (provenance?.source === 'auto_rule') return { kind: 'auto' };
  if (provenance?.source === 'ai_auto') return { kind: 'ai_auto', chips: provenance.evidence };
  if (provenance?.source === 'ai_draft') return { kind: 'ai_draft', name: message.authorName, chips: provenance.evidence };
  if (message.outbox?.kind === 'auto') return { kind: 'auto' };
  if (message.outbox?.kind === 'ai') return { kind: 'ai_auto', chips: [] };
  return message.authorName ? { kind: 'staff', name: message.authorName } : { kind: 'none' };
}

export type ChipLabels = { topics: Record<string, string>; topicFallback: string; refChip: string; refChipPage: string };

export function evidenceChipLabel(chip: AppGuestEvidenceChip, labels: ChipLabels): string {
  const name = chip.name.trim();
  if (chip.kind === 'reference') {
    const shown = name || labels.topicFallback;
    return chip.page != null ? fill(labels.refChipPage, { name: shown, page: chip.page }) : fill(labels.refChip, { name: shown });
  }
  if (name && name !== chip.topicKey) return name;
  return Object.prototype.hasOwnProperty.call(labels.topics, chip.topicKey) ? labels.topics[chip.topicKey] : labels.topicFallback;
}

/** 사전에서 `aiState.topics.*` 만 모은다(근거 칩 이름용). */
export function chipLabelsOf(copy: GuestCopy): ChipLabels {
  const topics: Record<string, string> = {};
  const prefix = 'aiState.topics.';
  for (const [key, value] of Object.entries(copy)) if (key.startsWith(prefix)) topics[key.slice(prefix.length)] = value;
  return { topics, topicFallback: copy['aiState.topicFallback'], refChip: copy['aiState.refChip'], refChipPage: copy['aiState.refChipPage'] };
}

const SENTENCE_END = new Set(['.', '!', '?', '。', '！', '？', '\n']);
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** 근거 글을 문장으로 나눠, 보낸 답장에 들어간 문장만 표시한다(8자보다 짧은 조각은 우연히 맞을 수 있어 뺀다). */
export function highlightUsed(body: string, sentTexts: readonly string[]): { text: string; used: boolean }[] {
  const haystacks = sentTexts.map(normalize).filter(Boolean);
  const pieces: string[] = [];
  let current = '';
  for (const char of body) {
    current += char;
    if (SENTENCE_END.has(char)) {
      pieces.push(current);
      current = '';
    }
  }
  if (current) pieces.push(current);
  const out: { text: string; used: boolean }[] = [];
  for (const piece of pieces) {
    const core = normalize(piece.replace(/[.!?。！？\s]+$/u, ''));
    const used = core.length >= 8 && haystacks.some((haystack) => haystack.includes(core));
    const last = out[out.length - 1];
    if (last && last.used === used) last.text += piece;
    else out.push({ text: piece, used });
  }
  return out;
}

// ── 업무 만들기 ───────────────────────────────────────────────────────────────────────────────────

function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : text;
}

/** 고른 손님 글로 제목 · 내용을 미리 채운다 — 번역문이 있으면 번역문을 먼저, 원문을 함께. */
export function buildTaskPrefill(
  messages: readonly { body: string; translated: string | null; timeLabel: string }[],
  labels: { guestSaid: string; original: string },
): { title: string; body: string } {
  const usable = messages
    .map((message) => ({ original: message.body.trim(), translated: message.translated?.trim() || null, timeLabel: message.timeLabel }))
    .filter((message) => message.original || message.translated);
  if (usable.length === 0) return { title: '', body: '' };
  const first = usable[0];
  const firstText =
    (first.translated || first.original)
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) ?? '';
  const parts = usable.map((message) => {
    const shown = message.translated || message.original;
    const head = `${labels.guestSaid.replace('{time}', message.timeLabel)}: ${shown}`;
    return message.translated && message.original && message.original !== message.translated ? `${head}\n${labels.original}: ${message.original}` : head;
  });
  return { title: clip(firstText, SHARED.prefillLimits.title), body: clip(parts.join('\n\n'), SHARED.prefillLimits.body) };
}

/** 같은 `submissionId` 로 다시 보내도 한 건으로 남는 시간(서버 확인: 약 10분). */
export const TASK_RESEND_SAFE_MS = 10 * 60 * 1000;

/** 처음 보낸 뒤 오래 지났으면 — 다시 보내기 전에 이미 만들어졌는지 확인하라고 알린다. */
export function taskResendStale(firstSentAt: number | null, now: number): boolean {
  return firstSentAt != null && now - firstSentAt >= TASK_RESEND_SAFE_MS;
}

export type TaskField = 'title' | 'building' | 'room';

/**
 * 업무 만들기 실패를 셋으로 가른다.
 * - `unknown`: 결과를 모른다(응답 잃음 · 500 · 503 …). 실제로는 만들어졌을 수 있어 같은 id 로만 다시 보낸다.
 * - `conflict`: 이 id 로 다른 내용이 이미 접수됐다 — 바로 새 id 를 만들지 않고 확인을 거친다.
 * - `refused`: 분명한 거절(입력 오류 · 권한 …). 만들어진 것이 없으니 고쳐서 다시 보낸다.
 */
export function taskFailureView(code: string): { outcome: 'unknown' | 'conflict' | 'refused'; field: TaskField | null } {
  switch (code) {
    case 'task_conflict':
      return { outcome: 'conflict', field: null };
    case 'missing_title':
      return { outcome: 'refused', field: 'title' };
    case 'missing_building':
      return { outcome: 'refused', field: 'building' };
    case 'invalid_room':
      return { outcome: 'refused', field: 'room' };
    case 'forbidden':
    case 'not_found':
    case 'invalid':
    case 'stale':
      return { outcome: 'refused', field: null };
    default:
      return { outcome: 'unknown', field: null };
  }
}

// ── 받는 통로 멈춤 ────────────────────────────────────────────────────────────────────────────────

export function stallText(notice: AppGuestStallNotice | null, copy: GuestCopy, when: (iso: string) => string): { line: string; checked: string | null } | null {
  if (!notice?.stalled) return null;
  return {
    line: notice.never ? copy.stallLineNever : fill(copy.stallLine, { h: notice.stallHours }),
    checked: notice.lastReconcileAt ? fill(copy.stallLineChecked, { time: when(notice.lastReconcileAt) }) : null,
  };
}

export function checkReasonText(code: string, copy: GuestCopy): string {
  switch (code) {
    case 'paused':
      return copy.reasonPaused;
    case 'cooldown':
      return copy.reasonCooldown;
    case 'low_credit':
      return copy.reasonLowCredit;
    case 'missing_env':
      return copy.reasonMissingEnv;
    case 'token':
      return copy.reasonToken;
    case 'rate_limited':
      return copy.reasonRateLimited;
    case 'http_error':
      return copy.reasonHttp;
    case 'request_error':
      return copy.reasonRequest;
    case 'max_pages':
      return copy.reasonMaxPages;
    case 'time_budget':
      return copy.reasonTimeBudget;
    default:
      return fill(copy.reasonOther, { code });
  }
}

/** 「지금 확인하기」 결과 — 한 쪽도 못 읽었고 까닭이 있으면 까닭을, 아니면 새 메시지 수를 알린다. */
export function checkNowText(result: AppGuestCheckNowSuccess, copy: GuestCopy): { text: string; good: boolean } {
  const reason = result.skipped ?? result.stoppedEarly;
  if (result.pages === 0 && reason) return { text: fill(copy.checkNowSkipped, { reason: checkReasonText(reason, copy) }), good: false };
  return { text: fill(copy.checkNowDone, { n: result.added }), good: result.pages > 0 };
}

export function checkNowFailureText(code: string, copy: GuestCopy): string {
  if (code === 'too_soon') return copy.checkNowTooSoon;
  if (code === 'forbidden') return copy.forbidden;
  return copy.checkNowFailed;
}
