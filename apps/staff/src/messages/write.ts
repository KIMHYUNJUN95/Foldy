// 손님 메시지 쓰기 — 답장 · 메모 · 다시 보내기 · 처리 끝/나중에 · 번역. 화면과 떨어진 순수 모듈이라 시험으로 고정한다.
//
// 지키는 것
// - 중복 보내기 0: 답장은 누를 때 키를 한 번 만들고, 응답을 못 받았으면 같은 글 · 같은 사진일 때만 그 키로 다시 보낸다.
//   글이나 사진이 달라지면 새 키. 대화마다 한 번에 하나만 보낸다(두 번 누름 막기).
// - 메모 · 다시 보내기는 스스로 되풀이하지 않는다. 결과를 모르면 대화를 다시 읽어 확인한다.
// - 세대: 회사 바꾸기 · 로그아웃 · 세션 끝(`drop`) 뒤에 도착한 응답은 아무것도 건드리지 않는다(`dropped`).
// - 답장 · 메모에서 서버가 500 `failed` 를 주면 저장됐는지 알 수 없다 — 응답을 잃은 것과 같이 「결과 모름」으로 다룬다.
//   저장 전에 멈춘 것이 분명한 답(4xx · 503 `unavailable` · 점검)만 그냥 실패다.
// - 쓰던 글 · 키 · 초안 정보(id · 빈칸) · 업무 양식은 메모리에만 있고 `drop` 에서 모두 버린다. 본문은 로그에 찍지 않는다.
import type { ApiRequest, ApiResult } from '../core/api';
import { taskFailureView, type AssistDraft } from './assist';
import { taskFresh as freshForm, taskPress, taskSettle, taskStart, type TaskForm } from './taskForm';
import {
  GUEST_WRITE_LIMITS,
  guestMessageTranslationPath,
  guestNotesPath,
  guestOutboxRetryPath,
  guestPhotoUploadsPath,
  guestRepliesPath,
  guestReplyPreviewPath,
  guestStatePath,
  GUEST_CHECK_NOW_PATH,
  GUEST_STALL_PATH,
  guestAccessCodesPath,
  guestAssistDraftPath,
  guestAssistFeedbackPath,
  guestAssistPath,
  guestConversationAiPath,
  guestEvidenceTextPath,
  guestInsertsPath,
  guestTaskFormPath,
  guestTasksPath,
  isGuestAssistReason,
  isGuestWriteReason,
} from '../core/contract';
import type {
  AppGuestAccessCode,
  AppGuestAccessCodesSuccess,
  AppGuestAiToggleSuccess,
  AppGuestAiViewSuccess,
  AppGuestAssistDraftSuccess,
  AppGuestAssistFeedbackRequest,
  AppGuestAssistOverview,
  AppGuestAssistOverviewSuccess,
  AppGuestCheckNowSuccess,
  AppGuestComposerInserts,
  AppGuestConversationAiView,
  AppGuestEvidenceText,
  AppGuestEvidenceTextSuccess,
  AppGuestInsertsSuccess,
  AppGuestStallNotice,
  AppGuestStallSuccess,
  AppGuestTaskCreateRequest,
  AppGuestTaskCreateSuccess,
  AppGuestTaskFormSuccess,
  AppGuestTaskKind,
  AppGuestPhotoUploadsSuccess,
  AppGuestReplyPreviewSuccess,
  AppGuestReplySuccess,
  AppGuestStateRequest,
  AppGuestStateSuccess,
  AppGuestThread,
  AppGuestTranslationSuccess,
  AppGuestWriteOk,
} from '../core/contract';

const API_PREFIX = '/api/app/v1/';
const rel = (path: string) => (path.startsWith(API_PREFIX) ? path.slice(API_PREFIX.length) : path);

export type WriterDeps = {
  call: <T>(request: ApiRequest, signal: AbortSignal) => Promise<ApiResult<T>>;
  /** 저장소의 세대 — `drop` 마다 오른다. */
  epoch: () => number;
  /** 지금 회사가 정해져 있고 바꾸는 중이 아니다. */
  ready: () => boolean;
  newKey: () => string;
  /** 로그인이 흔들린 응답이면 앱 틀에 맡기고 `true`. */
  sessionFailure: (result: ApiResult<unknown>) => boolean;
  /** 열린 대화를 다시 읽는다(실패해도 던지지 않는다). */
  reread: (conversationId: string) => Promise<void>;
  thread: () => AppGuestThread | null;
  /** 보낸 사진을 치운다 — 입력 바가 화면에 없을 때도 불린다. */
  photosSent?: (conversationId: string, photoIds: readonly string[]) => void;
  /** 서버가 사진이 없다고 거절했다(`photo_missing`) — 어느 장인지 모르니 보낸 사진 모두를 다시 올릴 수 있게 한다. */
  photosMissing?: (conversationId: string, photoIds: readonly string[]) => void;
};

/** 실패 까닭 — 계약의 `reason`, 없으면 오류 키. 앱 쪽에서 붙이는 것: `empty` · `offline` · `maintenance`. */
export type WriteFailure = { kind: 'failed'; code: string; retryAfterSeconds: number | null };
type Common = { kind: 'busy' } | { kind: 'dropped' } | WriteFailure;

export type SendOutcome =
  | { kind: 'ok'; sendEnabled: boolean; duplicate: boolean; rest: string; sentPhotoIds: string[] }
  /** 응답을 못 받았다 — 보내졌는지 모른다. 글 · 키를 지켰고 대화를 다시 읽었다. */
  | { kind: 'unknown' }
  /** 앞의 답장 결과를 모르는데 글이나 사진이 달라졌다 — 새 답장으로 나가니 먼저 묻는다(`confirmed` 로 다시 부른다). */
  | { kind: 'confirm' }
  | Common;
export type SimpleOutcome = { kind: 'ok' } | { kind: 'unknown' } | Common;
export type StateOutcome = { kind: 'ok'; snoozeUntil: string | null } | Common;
export type TextOutcome = { kind: 'ok'; text: string } | Common;
export type PreviewOutcome = { kind: 'ok'; text: string; language: string } | Common;
export type SlotsOutcome = { kind: 'ok'; data: AppGuestPhotoUploadsSuccess } | Common;

export type OverviewOutcome = { kind: 'ok'; overview: AppGuestAssistOverview } | Common;
export type AssistDraftOutcome = { kind: 'ok'; data: AppGuestAssistDraftSuccess } | Common;
export type PlainOutcome = { kind: 'ok' } | Common;
export type InsertsOutcome = { kind: 'ok'; data: AppGuestComposerInserts } | Common;
export type CodesOutcome = { kind: 'ok'; codes: AppGuestAccessCode[] } | Common;
export type AiViewOutcome = { kind: 'ok'; view: AppGuestConversationAiView } | Common;
export type AiToggleOutcome = { kind: 'ok'; pausedUntil: string | null } | Common;
export type EvidenceOutcome = { kind: 'ok'; item: AppGuestEvidenceText } | Common;
export type TaskFormOutcome = { kind: 'ok'; data: AppGuestTaskFormSuccess } | Common;
/** `unknown` — 응답을 못 받았다. 만들어졌는지 모른다(같은 `submissionId` 로 다시 보내면 한 건). */
export type TaskCreateOutcome = { kind: 'ok'; data: AppGuestTaskCreateSuccess } | { kind: 'unknown' } | Common;
export type StallOutcome = { kind: 'ok'; stall: AppGuestStallNotice | null } | Common;
export type CheckNowOutcome = { kind: 'ok'; data: AppGuestCheckNowSuccess } | Common;

export type SendInput = {
  /** 입력 칸에 있던 글 — 보낸 뒤 그대로면 지운다. */
  text: string;
  /** 실제로 나갈 글(번역해서 보내면 번역문). */
  body: string;
  original: string | null;
  bodyLang: string | null;
  photos: readonly { id: string; path: string }[];
  /** AI 초안으로 쓴 답장이면 그 초안 — 서버가 초안과 답장을 잇는다. 키를 가르는 데는 쓰지 않는다. */
  assistDraftId?: string | null;
};

export type DraftMode = 'reply' | 'note';

/** 답장 번역 미리 보기 — `source` 는 번역을 부탁한 원문. 원문이 달라지면 버린다. */
export type DeskPreview = { status: 'loading' } | { status: 'ready'; source: string; text: string; language: string } | { status: 'failed'; source: string; code: string };
/**
 * 대화별 책상 — 입력 바가 그리는 것의 주인. 화면이 사라졌다 돌아와도(보내는 중 · 결과 모름) 같은 것을 본다.
 * 메모리에만 있고 `drop` 에서 모두 버린다.
 */
export type Desk = {
  reply: string;
  note: string;
  /** 번역해서 보낼 언어(없으면 원문 그대로). */
  target: string | null;
  preview: DeskPreview | null;
  /** 답장을 보냈는데 응답을 못 받았다 — 키를 지키고 있다. */
  unknown: boolean;
  /** 실패 안내는 답장과 메모가 따로다 — 한쪽의 결과가 다른 쪽 안내를 덮거나 지우지 않는다. */
  failReply: DeskFail | null;
  failNote: DeskFail | null;
  /** 지금 글을 만든 AI 초안의 정보(id · 확인할 곳 · 빈칸) — 글과 함께 지킨다. 초안의 글 자체는 `reply` 다. */
  assist: AssistDraft | null;
};
export type DeskFail = { code: string; retryAfterSeconds?: number };
const EMPTY_DESK: Desk = Object.freeze({ reply: '', note: '', target: null, preview: null, unknown: false, failReply: null, failNote: null, assist: null });
const deskIsEmpty = (desk: Desk) =>
  !desk.reply && !desk.note && desk.target === null && desk.preview === null && !desk.unknown && desk.failReply === null && desk.failNote === null && desk.assist === null;
const failOf = (out: WriteFailure): DeskFail => ({ code: out.code, ...(out.retryAfterSeconds != null ? { retryAfterSeconds: out.retryAfterSeconds } : {}) });
const FAIL_KEY = { reply: 'failReply', note: 'failNote' } as const;

/** 업무 양식에 적은 것 — 화면이 사라졌다 돌아와도 같은 양식을 잇는다. */
export type TaskFields = {
  /** 붙일 손님 말(고르지 않았으면 `null` — 마지막 말 하나). */
  picked: readonly string[] | null;
  title: string;
  body: string;
  titleDirty: boolean;
  bodyDirty: boolean;
  urgent: boolean | null;
  category: string;
  building: string | null;
  room: string | null;
};
export type TaskDraft = {
  kind: AppGuestTaskKind;
  form: TaskForm;
  fields: TaskFields;
  /** 처음 보낸 요청 — 결과를 모르는 동안에는 이것만 다시 보낸다(같은 id · 같은 내용이어야 한 건이다). */
  request: AppGuestTaskCreateRequest | null;
  /** 칸 아래에 보일 까닭(`missing_title` · `forbidden` …). 고치면 지운다. */
  problem: string | null;
};
export type TaskCreated = { kind: AppGuestTaskKind; mobileHref: string; linkFailed: boolean };
/** 대화별 업무 양식 — `created` 는 만들어졌다는 알림을 아직 못 보여 준 것(화면이 보여 준 뒤 `taskSeen`). */
export type TaskDesk = { draft: TaskDraft | null; created: TaskCreated | null };
const EMPTY_TASK: TaskDesk = Object.freeze({ draft: null, created: null });
/** `held` — 보내지 않았다(이미 보내는 중이거나, 확인이 먼저다). */
export type TaskSubmitOutcome = TaskCreateOutcome | { kind: 'held' };

/** 바깥 신호에 묶인 끊개 — 요청이 끝나면 `unlink` 로 리스너를 푼다(오래 사는 신호에 쌓이지 않게). */
function linked(signal?: AbortSignal) {
  const controller = new AbortController();
  if (!signal) return { controller, unlink: () => {} };
  if (signal.aborted) controller.abort();
  const onAbort = () => controller.abort();
  signal.addEventListener('abort', onAbort);
  return { controller, unlink: () => signal.removeEventListener('abort', onAbort) };
}

export type WriterState = {
  sending: Record<string, true>;
  noting: Record<string, true>;
  retrying: Record<string, true>;
  stating: Record<string, true>;
  drafting: Record<string, true>;
  toggling: Record<string, true>;
  tasking: Record<string, true>;
  checking: Record<string, true>;
};

const EMPTY: WriterState = { sending: {}, noting: {}, retrying: {}, stating: {}, drafting: {}, toggling: {}, tasking: {}, checking: {} };
/** 「지금 확인하기」는 회사에 하나다. */
const CHECK_ID = 'all';
const failed = (code: string, retryAfterSeconds: number | null = null): WriteFailure => ({ kind: 'failed', code, retryAfterSeconds });
/** 글자 수 — 서버와 같이 코드 포인트로 센다. */
export const charCount = (text: string) => Array.from(text).length;

export function createWriter(deps: WriterDeps) {
  let state: WriterState = EMPTY;
  let desks = new Map<string, Desk>();
  let tasks = new Map<string, TaskDesk>();
  let tickets = new Map<string, number>();
  let keys = new Map<string, { key: string; of: string; assistDraftId: string | null }>();
  let controllers = new Set<AbortController>();
  let previews = new Map<string, AbortController>();
  const listeners = new Set<() => void>();

  function flag(group: keyof WriterState, id: string, on: boolean) {
    const next = { ...state[group] };
    if (on) next[id] = true;
    else delete next[id];
    state = { ...state, [group]: next };
    notify();
  }

  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  const desk = (id: string): Desk => desks.get(id) ?? EMPTY_DESK;
  function setDesk(id: string, patch: Partial<Desk>) {
    const next = { ...desk(id), ...patch };
    if (deskIsEmpty(next)) desks.delete(id);
    else desks.set(id, next);
    notify();
  }

  /**
   * 요청 하나를 세대 안에서 돌린다. 세대가 바뀌었으면 `dropped`, 로그인이 흔들렸으면 앱 틀에 맡기고 `dropped`.
   * 나머지 실패는 `handle` 이 고른다(없으면 까닭을 그대로 돌려준다).
   */
  async function run<T, O>(
    request: { method: 'GET' | 'POST' | 'PUT'; path: string; body?: unknown },
    guard: { group: keyof WriterState; id: string } | null,
    done: (data: T, alive: () => boolean) => O | Promise<O>,
    lost?: (alive: () => boolean) => Promise<O | Common>,
    refused?: (code: string) => void | Promise<void>,
    own?: AbortController,
    /** 서버 500(`failed`, 까닭 없음)도 응답을 잃은 것처럼 다룬다 — 저장된 뒤에 난 오류일 수 있다. */
    uncertain = false,
  ): Promise<O | Common> {
    if (!deps.ready()) return { kind: 'dropped' };
    if (guard && state[guard.group][guard.id]) return { kind: 'busy' };
    const mine = deps.epoch();
    const alive = () => deps.epoch() === mine;
    const controller = own ?? new AbortController();
    controllers.add(controller);
    if (guard) flag(guard.group, guard.id, true);
    try {
      const result = await deps.call<T>({ method: request.method, path: rel(request.path), ...(request.body !== undefined ? { body: request.body } : {}) }, controller.signal);
      if (!alive() || result.kind === 'aborted') return { kind: 'dropped' };
      if (result.kind === 'ok') {
        const out = await done(result.data, alive);
        return alive() ? out : { kind: 'dropped' };
      }
      if (deps.sessionFailure(result)) return { kind: 'dropped' };
      const blind =
        uncertain && result.kind === 'error' && result.errorKey === 'failed' && !(result.reason && (isGuestWriteReason(result.reason) || isGuestAssistReason(result.reason)));
      if (result.kind === 'network' || blind) {
        const out = lost ? await lost(alive) : failed('offline');
        return alive() ? out : { kind: 'dropped' };
      }
      if (result.kind === 'maintenance') return failed('maintenance');
      const code = result.reason && (isGuestWriteReason(result.reason) || isGuestAssistReason(result.reason)) ? result.reason : result.errorKey;
      await refused?.(code);
      return alive() ? failed(code, result.retryAfterSeconds) : { kind: 'dropped' };
    } finally {
      controllers.delete(controller);
      // 세대가 바뀌었으면 `drop` 이 이미 비웠다 — 새 세대의 같은 대화 표시를 지우지 않는다.
      if (guard && alive()) flag(guard.group, guard.id, false);
    }
  }

  async function send(conversationId: string, input: SendInput, options?: { confirmed?: boolean }): Promise<SendOutcome> {
    const body = input.body.trim();
    const paths = input.photos.map((photo) => photo.path);
    if (!body && paths.length === 0) return failed('empty');
    if (charCount(body) > GUEST_WRITE_LIMITS.replyMaxChars) return failed('too_long');
    if (!deps.ready()) return { kind: 'dropped' };
    if (state.sending[conversationId]) return { kind: 'busy' };

    const original = input.original?.trim() || null;
    const of = [body, original ?? '', input.bodyLang ?? '', ...paths].join('\0');
    let held = keys.get(conversationId);
    // 결과를 모르는 답장이 있는데 내용이 달라졌다 — 새 키로 나가면 손님에게 두 번 갈 수 있다. 먼저 묻는다.
    if (held && held.of !== of && desk(conversationId).unknown && !options?.confirmed) return { kind: 'confirm' };
    if (!held || held.of !== of) {
      held = { key: deps.newKey(), of, assistDraftId: input.assistDraftId ?? null };
      keys.set(conversationId, held);
    }
    const mine = held;
    // 같은 답장을 다시 보낼 때는 처음 실었던 초안 id 를 그대로 싣는다 — 화면이 새로 떠서 잊었더라도.
    const assistDraftId = input.assistDraftId ?? mine.assistDraftId;
    const forget = () => {
      if (keys.get(conversationId) === mine) keys.delete(conversationId);
    };
    const out = await run<AppGuestReplySuccess, SendOutcome>(
      {
        method: 'POST',
        path: guestRepliesPath(conversationId),
        body: {
          idempotencyKey: mine.key,
          ...(body ? { body } : {}),
          ...(original ? { original } : {}),
          ...(input.bodyLang ? { bodyLang: input.bodyLang } : {}),
          ...(paths.length > 0 ? { photos: paths } : {}),
          ...(assistDraftId ? { assistDraftId } : {}),
        },
      },
      { group: 'sending', id: conversationId },
      (data) => {
        forget();
        const now = desk(conversationId);
        // 보내는 동안 고친 글은 지우지 않는다 — 그때는 미리 보기도 이미 새 글의 것이다.
        const same = now.reply === input.text;
        // 보낸 글이 초안에서 나온 것이면 그 초안은 쓰였다 — 고친 글이 남았더라도 초안 정보는 비운다.
        setDesk(conversationId, { ...(same ? { reply: '', preview: null } : {}), unknown: false, failReply: null, assist: null });
        if (same) cancelPreview(conversationId);
        const sentPhotoIds = input.photos.map((photo) => photo.id);
        if (sentPhotoIds.length > 0) deps.photosSent?.(conversationId, sentPhotoIds);
        void deps.reread(conversationId);
        return { kind: 'ok', sendEnabled: data.sendEnabled, duplicate: data.duplicate, rest: desk(conversationId).reply, sentPhotoIds };
      },
      async (alive) => {
        // 화면이 없어도 남는다 — 돌아왔을 때 같은 글 · 같은 사진 · 같은 키로 다시 보낼 수 있게.
        if (alive()) setDesk(conversationId, { unknown: true, failReply: null });
        await deps.reread(conversationId);
        return { kind: 'unknown' };
      },
      async (code) => {
        if (code === 'photo_missing')
          deps.photosMissing?.(
            conversationId,
            input.photos.map((photo) => photo.id),
          );
        if (code !== 'stale') return;
        // 같은 키로 다른 글이 이미 들어갔거나 대화가 바뀌었다 — 이 키는 더 쓰지 않고, 글은 지킨다.
        forget();
        setDesk(conversationId, { unknown: false });
        await deps.reread(conversationId);
      },
      undefined,
      true,
    );
    if (out.kind === 'failed') setDesk(conversationId, { failReply: failOf(out) });
    return out;
  }

  const noteIds = (conversationId: string, body: string) => {
    const thread = deps.thread();
    if (!thread || thread.conversation.id !== conversationId) return null;
    return new Set(thread.messages.filter((message) => message.direction === 'internal' && message.body.trim() === body).map((message) => message.id));
  };

  async function note(conversationId: string, text: string): Promise<SimpleOutcome> {
    const body = text.trim();
    if (!body) return failed('empty');
    if (charCount(body) > GUEST_WRITE_LIMITS.noteMaxChars) return failed('too_long');
    const before = noteIds(conversationId, body);
    const saved = () => {
      const now = desk(conversationId);
      setDesk(conversationId, { ...(now.note.trim() === body ? { note: '' } : {}), failNote: null });
    };
    const out = await run<AppGuestWriteOk, SimpleOutcome>(
      { method: 'POST', path: guestNotesPath(conversationId), body: { body } },
      { group: 'noting', id: conversationId },
      () => {
        saved();
        void deps.reread(conversationId);
        return { kind: 'ok' };
      },
      async (alive) => {
        // 다시 보내지 않는다 — 다시 읽어서 같은 글의 새 메모가 보이면 저장된 것이다.
        await deps.reread(conversationId);
        if (!alive()) return { kind: 'dropped' };
        const after = noteIds(conversationId, body);
        if (before && after && [...after].some((id) => !before.has(id))) {
          saved();
          return { kind: 'ok' };
        }
        return { kind: 'unknown' };
      },
      undefined,
      undefined,
      true,
    );
    if (out.kind === 'unknown') setDesk(conversationId, { failNote: { code: 'unknown' } });
    else if (out.kind === 'failed') setDesk(conversationId, { failNote: failOf(out) });
    return out;
  }

  function retry(conversationId: string, outboxId: string, confirmUncertain: boolean): Promise<SimpleOutcome> {
    return run<AppGuestWriteOk, SimpleOutcome>(
      { method: 'POST', path: guestOutboxRetryPath(outboxId), body: confirmUncertain ? { confirmUncertain: true } : {} },
      { group: 'retrying', id: outboxId },
      () => {
        void deps.reread(conversationId);
        return { kind: 'ok' };
      },
      async () => {
        await deps.reread(conversationId);
        return { kind: 'unknown' };
      },
      async (code) => {
        if (code === 'stale') await deps.reread(conversationId);
      },
    );
  }

  function setState(conversationId: string, request: AppGuestStateRequest): Promise<StateOutcome> {
    return run<AppGuestStateSuccess, StateOutcome>({ method: 'PUT', path: guestStatePath(conversationId), body: request }, { group: 'stating', id: conversationId }, (data) => {
      void deps.reread(conversationId);
      return { kind: 'ok', snoozeUntil: data.snoozeUntil };
    });
  }

  function translate(messageId: string, lang: string | null): Promise<TextOutcome> {
    return run<AppGuestTranslationSuccess, TextOutcome>({ method: 'POST', path: guestMessageTranslationPath(messageId), body: lang ? { lang } : {} }, null, (data) => ({
      kind: 'ok',
      text: data.text,
    }));
  }

  /** 답장 번역 미리 보기 — 대화마다 마지막 것만 산다. */
  function preview(conversationId: string, text: string, targetLang: string | null): Promise<PreviewOutcome> {
    previews.get(conversationId)?.abort();
    const controller = new AbortController();
    previews.set(conversationId, controller);
    return run<AppGuestReplyPreviewSuccess, PreviewOutcome>(
      { method: 'POST', path: guestReplyPreviewPath(conversationId), body: { text, ...(targetLang ? { targetLang } : {}) } },
      null,
      (data) => (previews.get(conversationId) === controller ? { kind: 'ok', text: data.text, language: data.language } : { kind: 'dropped' }),
      undefined,
      undefined,
      controller,
    ).finally(() => {
      if (previews.get(conversationId) === controller) previews.delete(conversationId);
    });
  }

  function cancelPreview(conversationId: string) {
    previews.get(conversationId)?.abort();
    previews.delete(conversationId);
    tickets.set(conversationId, (tickets.get(conversationId) ?? 0) + 1);
  }

  /** 책상의 글을 책상의 언어로 번역해 미리 보기에 올린다. 기다리는 사이 글 · 언어가 바뀌면 결과를 버린다. */
  async function requestPreview(conversationId: string): Promise<void> {
    const source = desk(conversationId).reply.trim();
    if (!source) return;
    cancelPreview(conversationId);
    const ticket = tickets.get(conversationId);
    setDesk(conversationId, { preview: { status: 'loading' } });
    const out = await preview(conversationId, source, desk(conversationId).target);
    if (tickets.get(conversationId) !== ticket) return;
    if (out.kind === 'ok') setDesk(conversationId, { preview: { status: 'ready', source, text: out.text, language: out.language } });
    else if (out.kind === 'failed') setDesk(conversationId, { preview: { status: 'failed', source, code: out.code } });
    else if (desks.has(conversationId)) setDesk(conversationId, { preview: null });
  }

  function dropPreview(conversationId: string) {
    cancelPreview(conversationId);
    if (desk(conversationId).preview) setDesk(conversationId, { preview: null });
  }

  function setDraft(conversationId: string, text: string, mode: DraftMode = 'reply') {
    const now = desk(conversationId);
    if (now[mode] === text) return;
    const patch: Partial<Desk> = { [mode]: text };
    if (now[FAIL_KEY[mode]]) patch[FAIL_KEY[mode]] = null;
    if (mode === 'reply' && now.preview && (now.preview.status === 'loading' || now.preview.source !== text.trim())) {
      // 원문이 달라졌다 — 기다리던 번역도, 받아 둔 번역문도 옛 글의 것이다.
      cancelPreview(conversationId);
      patch.preview = null;
    }
    setDesk(conversationId, patch);
  }

  function setTarget(conversationId: string, target: string | null) {
    if (desk(conversationId).target === target) return;
    cancelPreview(conversationId);
    setDesk(conversationId, { target, preview: null });
  }

  function editPreview(conversationId: string, text: string) {
    const now = desk(conversationId).preview;
    if (now?.status === 'ready') setDesk(conversationId, { preview: { ...now, text } });
  }

  /** 사진 올릴 자리 받기 — `signal` 로 한 묶음을 끊을 수 있다. */
  function photoSlots(conversationId: string, mimes: readonly string[], signal?: AbortSignal): Promise<SlotsOutcome> {
    const { controller, unlink } = linked(signal);
    return run<AppGuestPhotoUploadsSuccess, SlotsOutcome>(
      { method: 'POST', path: guestPhotoUploadsPath(conversationId), body: { mimes: [...mimes] } },
      null,
      (data) => ({ kind: 'ok', data }),
      undefined,
      undefined,
      controller,
    ).finally(unlink);
  }

  // ── 2차: AI 도움 · 넣기 · 출입 번호 · AI 상태 · 업무 · 받는 통로 ──────────────────────────────
  // 읽기도 같은 세대 규칙을 탄다. 초안 만들기 · 평가 · 지금 확인하기 · 업무 만들기는 스스로 되풀이하지 않는다.
  // 초안의 글 · 출입 번호 · 넣기 자료는 여기 담아 두지 않는다(부른 화면이 메모리에만 들고 있다가 버린다).
  // 초안 정보(id · 빈칸)만 글과 함께 책상에 둔다 — 대화를 나갔다 와도 그 글이 어느 초안에서 왔는지 안다.

  const get = <T, O>(path: string, done: (data: T) => O) => run<T, O>({ method: 'GET', path }, null, done);

  const assistOverview = (conversationId: string): Promise<OverviewOutcome> =>
    get<AppGuestAssistOverviewSuccess, OverviewOutcome>(guestAssistPath(conversationId), (data) => ({ kind: 'ok', overview: data.overview }));

  /** 부를 때마다 AI 한도를 쓴다 — 대화마다 한 번에 하나, 실패해도 다시 부르지 않는다. */
  const assistDraft = (conversationId: string): Promise<AssistDraftOutcome> =>
    run<AppGuestAssistDraftSuccess, AssistDraftOutcome>({ method: 'POST', path: guestAssistDraftPath(conversationId) }, { group: 'drafting', id: conversationId }, (data) => ({
      kind: 'ok',
      data,
    }));

  const assistFeedback = (draftId: string, request: AppGuestAssistFeedbackRequest): Promise<PlainOutcome> =>
    run<AppGuestWriteOk, PlainOutcome>({ method: 'POST', path: guestAssistFeedbackPath(draftId), body: request }, null, () => ({ kind: 'ok' }));

  const inserts = (conversationId: string): Promise<InsertsOutcome> =>
    get<AppGuestInsertsSuccess, InsertsOutcome>(guestInsertsPath(conversationId), (data) => ({ kind: 'ok', data: data.data }));

  /** 출입 번호 — 누를 때만 부른다. `signal` 로 끊으면(시트 닫기 · 앱이 뒤로 감) 결과를 버린다. */
  function accessCodes(conversationId: string, signal?: AbortSignal): Promise<CodesOutcome> {
    const { controller, unlink } = linked(signal);
    return run<AppGuestAccessCodesSuccess, CodesOutcome>(
      { method: 'POST', path: guestAccessCodesPath(conversationId) },
      null,
      (data) => ({ kind: 'ok', codes: data.codes }),
      undefined,
      undefined,
      controller,
    ).finally(unlink);
  }

  const aiView = (conversationId: string): Promise<AiViewOutcome> =>
    get<AppGuestAiViewSuccess, AiViewOutcome>(guestConversationAiPath(conversationId), (data) => ({ kind: 'ok', view: data.view }));

  const aiToggle = (conversationId: string, paused: boolean): Promise<AiToggleOutcome> =>
    run<AppGuestAiToggleSuccess, AiToggleOutcome>(
      { method: 'PUT', path: guestConversationAiPath(conversationId), body: { paused } },
      { group: 'toggling', id: conversationId },
      (data) => ({ kind: 'ok', pausedUntil: data.pausedUntil }),
    );

  const evidence = (itemId: string): Promise<EvidenceOutcome> =>
    get<AppGuestEvidenceTextSuccess, EvidenceOutcome>(guestEvidenceTextPath(itemId), (data) => ({ kind: 'ok', item: data.item }));

  const taskForm = (conversationId: string): Promise<TaskFormOutcome> =>
    get<AppGuestTaskFormSuccess, TaskFormOutcome>(guestTaskFormPath(conversationId), (data) => ({ kind: 'ok', data }));

  /**
   * 업무 만들기 — `submissionId` 는 화면이 양식을 열 때 한 번 만든다. 응답을 잃으면 `unknown` 만 돌려주고
   * 스스로 다시 보내지 않는다(화면이 적은 내용과 같은 id 를 지킨 채 「다시 시도」를 보여 준다).
   */
  const createTask = (conversationId: string, request: AppGuestTaskCreateRequest): Promise<TaskCreateOutcome> =>
    run<AppGuestTaskCreateSuccess, TaskCreateOutcome>(
      { method: 'POST', path: guestTasksPath(conversationId), body: request },
      { group: 'tasking', id: conversationId },
      (data) => ({ kind: 'ok', data }),
      async () => ({ kind: 'unknown' }),
    );

  // ── 업무 양식: 대화별로 남는다 — 화면이 없어도 보낸 결과를 여기서 매듭짓는다 ───────────────────
  const taskDesk = (id: string): TaskDesk => tasks.get(id) ?? EMPTY_TASK;
  function setTask(id: string, patch: Partial<TaskDesk>) {
    const next = { ...taskDesk(id), ...patch };
    if (!next.draft && !next.created) tasks.delete(id);
    else tasks.set(id, next);
    notify();
  }

  /** 종류를 골라 양식을 연다. 같은 종류면 쓰던 양식과 id 를 잇고, 결과를 모르는 양식이 있으면 바꾸지 않는다(새 id 로 나가면 두 건이 될 수 있다). */
  function taskBegin(conversationId: string, kind: AppGuestTaskKind, newId: string, fields: TaskFields) {
    const now = taskDesk(conversationId).draft;
    if (now && (now.form.phase !== 'editing' || now.kind === kind)) return;
    setTask(conversationId, { draft: { kind, form: taskStart(newId), fields, request: null, problem: null } });
  }

  /** 적은 것을 고친다 — 잠긴 양식(보내는 중 · 결과 모름 · 확인 필요)은 고쳐지지 않는다. */
  function taskEdit(conversationId: string, patch: Partial<TaskFields>) {
    const now = taskDesk(conversationId).draft;
    if (!now || now.form.phase !== 'editing') return;
    const keys = Object.keys(patch) as (keyof TaskFields)[];
    if (now.problem === null && keys.every((key) => now.fields[key] === patch[key])) return;
    setTask(conversationId, { draft: { ...now, fields: { ...now.fields, ...patch }, problem: null } });
  }

  function taskProblem(conversationId: string, problem: string | null) {
    const now = taskDesk(conversationId).draft;
    if (now && now.problem !== problem) setTask(conversationId, { draft: { ...now, problem } });
  }

  /** 만들기 · 다시 시도. 스스로 되풀이하지 않는다. 결과를 모르는 양식은 처음 보낸 요청을 그대로 다시 보낸다. */
  async function taskSubmit(conversationId: string, request: AppGuestTaskCreateRequest, now: number): Promise<TaskSubmitOutcome> {
    const before = taskDesk(conversationId).draft;
    if (!before) return { kind: 'dropped' };
    const pressed = taskPress(before.form, now);
    if (!pressed.send) return { kind: 'held' };
    const sent = before.request ?? request;
    const mine: TaskDraft = { ...before, form: pressed.form, request: sent, problem: null };
    setTask(conversationId, { draft: mine });
    const out = await createTask(conversationId, sent);
    // 세대가 바뀌었으면 `drop` 이 이미 비웠다. 그 사이 다른 양식이 됐으면 건드리지 않는다.
    if (out.kind === 'dropped' || taskDesk(conversationId).draft !== mine) return out;
    if (out.kind === 'ok') {
      setTask(conversationId, { draft: null, created: { kind: mine.kind, mobileHref: out.data.mobileHref, linkFailed: out.data.linkFailed } });
      return out;
    }
    // 겹친 호출 — 보낸 것이 없다. 누르기 전으로 되돌린다(「만드는 중」에 멈추지 않게).
    if (out.kind === 'busy') {
      setTask(conversationId, { draft: before });
      return out;
    }
    const outcome = out.kind === 'unknown' ? 'unknown' : taskFailureView(out.code).outcome;
    const refused = outcome === 'refused';
    // 분명한 거절은 만들어진 것이 없다 — 고친 내용으로 처음부터 다시 보낼 수 있게 요청을 놓는다.
    setTask(conversationId, {
      draft: { ...mine, form: taskSettle(mine.form, outcome), request: refused ? null : sent, problem: refused && out.kind === 'failed' ? out.code : null },
    });
    return out;
  }

  /** 「새 양식으로」 — 업무 목록에서 확인한 뒤에만 새 id. 적은 내용은 그대로 둔다. */
  function taskFresh(conversationId: string, now: number, newId: string) {
    const draft = taskDesk(conversationId).draft;
    if (!draft) return;
    const form = freshForm(draft.form, now, newId);
    if (form !== draft.form) setTask(conversationId, { draft: { ...draft, form, request: null, problem: null } });
  }

  /** 만들어졌다고 알렸다. */
  function taskSeen(conversationId: string) {
    if (taskDesk(conversationId).created) setTask(conversationId, { created: null });
  }

  function setAssist(conversationId: string, assist: AssistDraft | null) {
    if (desk(conversationId).assist !== assist) setDesk(conversationId, { assist });
  }

  const stall = (): Promise<StallOutcome> => get<AppGuestStallSuccess, StallOutcome>(GUEST_STALL_PATH, (data) => ({ kind: 'ok', stall: data.stall }));

  const checkNow = (): Promise<CheckNowOutcome> =>
    run<AppGuestCheckNowSuccess, CheckNowOutcome>({ method: 'POST', path: GUEST_CHECK_NOW_PATH }, { group: 'checking', id: CHECK_ID }, (data) => ({ kind: 'ok', data }));

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** 대화의 책상 — 바뀌지 않았으면 같은 객체다(`useSyncExternalStore` 로 읽는다). */
    desk,
    /** 이 대화의 글 · 사진 · 키를 지켜야 한다 — 보내는 중이거나 결과를 모른다. */
    holds: (conversationId: string) => Boolean(state.sending[conversationId]) || desk(conversationId).unknown,
    draft: (conversationId: string, mode: DraftMode = 'reply') => desk(conversationId)[mode],
    setDraft,
    setTarget,
    requestPreview,
    dropPreview,
    editPreview,
    send,
    note,
    retry,
    setState,
    translate,
    preview,
    cancelPreview,
    photoSlots,
    assistOverview,
    assistDraft,
    assistFeedback,
    inserts,
    accessCodes,
    aiView,
    aiToggle,
    evidence,
    taskForm,
    createTask,
    /** 대화의 업무 양식 — 바뀌지 않았으면 같은 객체다. */
    taskDesk,
    taskBegin,
    taskEdit,
    taskProblem,
    taskSubmit,
    taskFresh,
    taskSeen,
    setAssist,
    stall,
    checkNow,
    /** 회사 바꾸기 · 로그아웃 · 세션 끝 — 진행 중인 쓰기를 끊고 쓰던 글 · 키를 버린다. 저장소가 세대를 올린 뒤 부른다. */
    drop() {
      for (const controller of controllers) controller.abort();
      controllers = new Set();
      previews = new Map();
      tickets = new Map();
      keys = new Map();
      if (state !== EMPTY || desks.size > 0 || tasks.size > 0) {
        desks = new Map();
        tasks = new Map();
        state = EMPTY;
        notify();
      }
    },
  };
}

export type Writer = ReturnType<typeof createWriter>;
