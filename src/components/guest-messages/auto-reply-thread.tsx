"use client";

/**
 * 대화 화면의 AI 대기 답 — 말풍선 · 상태 줄 · 수정 칸 · 「이 주제 끄기」. PC · 모바일 공용. docs/product/51d-ai-auto-reply.md §6.
 * 보낼지 말지의 판정은 언제나 서버(DB 함수)가 다시 한다 — 화면은 보여 주고 부탁만 한다.
 */

import "./auto-reply-thread.css";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  cancelAutoReply,
  listConversationAutoReply,
  listWaitingAutoReplies,
  sendAutoReplyNow,
  sendConfirmedAutoReply,
  setAutoReplyTopicMode,
} from "@/actions/ai-auto-reply";
import { EvidenceChips, type AutoTopicOff, type EvidenceOpen } from "@/components/guest-messages/ai-state";
import { useSession } from "@/components/providers/session-provider";
import { evidenceChipLabel } from "@/components/guest-messages/ai-state-model";
import { awaitsReply, splitAt, timeLeft, visibleAutoReply, waitingModes } from "@/components/guest-messages/auto-reply-thread-model";
import type { GmCopy } from "@/components/guest-messages/gm-format";
import { useNow } from "@/components/guest-messages/gm-parts";
import { composerDrafts, draftScope } from "@/lib/guest-messages/composer-draft";
import { scrollerOf } from "@/components/guest-messages/thread-follow";
import type { AutoReplyItemError, AutoReplyWaitingRow, ConversationAutoReplies, ConversationAutoReply } from "@/lib/ai/auto-reply-types";
import type { AutoReplyThreadCopy } from "@/lib/ai-auto-reply-i18n";
import type { InboxConversationRow, InboxMessage } from "@/lib/guest-messages/inbox-model";
import { MAX_REPLY_CHARS } from "@/lib/guest-messages/inbox-model";
import { haptic } from "@/lib/haptics";
import { withPaneQuiet } from "@/lib/split-pane";

/** 답을 기다리는 대화를 열어 둔 동안만 다시 읽는다 — AI 답은 새 메시지보다 늦게 만들어져 대화 신호만으로는 알 수 없다. */
const POLL_MS = 30_000;

type Notify = (message: string, action?: { label: string; onAction: () => void }) => void;

export type AutoReplyThread = {
  reply: ConversationAutoReply | null;
  /** 고치는 중인 답 — 그사이 닫혀도 쓰던 글을 지우지 않게 따로 든다. */
  editing: ConversationAutoReply | null;
  pending: boolean;
  /** 보내기 · 취소를 할 수 있는 사람인가(답장 권한, 지원 모드 아님). */
  canAct: boolean;
  startEdit: () => void;
  /** 닫는다. `discard` 가 아니면(Esc) 고친 글을 남겨 다시 열 때 돌려준다. */
  stopEdit: (discard?: boolean) => void;
  /** 이 답을 고치던 글 — 다른 대화에 다녀오거나 뒤로 갔다 와도 남는다(답장 칸과 같은 탭 보관소). */
  draftOf: (reply: ConversationAutoReply) => string;
  keepDraft: (reply: ConversationAutoReply, text: string) => void;
  /** 답장 칸의 key 에 붙인다 — 못 보낸 글을 답장 칸으로 옮겼을 때 칸이 보관된 글을 다시 읽게. */
  composerEpoch: number;
  /** 단추가 사라져 초점을 잃었을 때 돌아올 곳(화면에 안 보이는 상태 줄). */
  bindStatus: (el: HTMLElement | null) => void;
  bindEditButton: (el: HTMLElement | null) => void;
  dontSend: () => void;
  sendNow: () => void;
  sendEdited: (body: string) => void;
  topicOff: AutoTopicOff | null;
};

export function useAutoReplyThread({
  organizationId,
  started,
  paused,
  conversationId,
  messages,
  copy,
  canReply,
  canManage,
  notify,
  onChanged,
}: {
  organizationId: string;
  /** 자동 응답을 시작한 회사인가 — 아니면 아무것도 묻지 않는다. */
  started: boolean;
  /** 이 대화의 AI 가 멈춰 있다 — 자동 발송 대기 답은 나가지 않으므로 숨긴다. */
  paused: boolean;
  conversationId: string | null;
  messages: readonly InboxMessage[];
  copy: AutoReplyThreadCopy;
  canReply: boolean;
  canManage: boolean;
  notify: Notify;
  onChanged: () => void;
}): AutoReplyThread {
  const { session } = useSession();
  const userId = session?.user.id ?? "";
  // 지원 모드는 읽기만 — 서버도 거절한다.
  const canAct = canReply && !session?.supportMode;
  const [state, setState] = useState<{ id: string; data: ConversationAutoReplies } | null>(null);
  const [edit, setEdit] = useState<{ id: string; reply: ConversationAutoReply } | null>(null);
  /** 방금 보내거나 취소한 답 — 늦게 온 옛 목록이 다시 그리지 않게. */
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [pending, startTransition] = useTransition();
  const [composerEpoch, setComposerEpoch] = useState(0);
  const statusRef = useRef<HTMLElement | null>(null);
  const editButtonRef = useRef<HTMLElement | null>(null);
  const bindStatus = useCallback((el: HTMLElement | null) => {
    statusRef.current = el;
  }, []);
  const bindEditButton = useCallback((el: HTMLElement | null) => {
    editButtonRef.current = el;
  }, []);
  const composerScope = draftScope(organizationId, `${userId}:${conversationId ?? ""}`);
  const draftKey = (replyId: string) => draftScope(organizationId, `${userId}:auto:${replyId}`);
  /** 화면이 바뀐 뒤 — 누른 단추가 사라져 초점이 갈 곳을 잃었을 때만 옮긴다. */
  const refocus = (to: () => HTMLElement | null) =>
    window.setTimeout(() => {
      if (!document.activeElement || document.activeElement === document.body) to()?.focus({ preventScroll: true });
    }, 60);
  const current = useRef(conversationId);
  const seq = useRef(0);

  const load = useCallback((id: string) => {
    const mine = ++seq.current;
    withPaneQuiet(() => listConversationAutoReply(id)).then(
      (result) => {
        if (current.current !== id || mine !== seq.current) return;
        if (result.ok) setState({ id, data: { replies: result.replies, active: result.active, autoTopics: result.autoTopics } });
      },
      () => {},
    );
  }, []);

  const lastMessageId = messages[messages.length - 1]?.id ?? "";
  useEffect(() => {
    current.current = conversationId;
    if (conversationId && started) load(conversationId);
  }, [conversationId, lastMessageId, load, started]);

  const data = state && state.id === conversationId ? state.data : null;
  const awaiting = awaitsReply(messages);
  const poll = Boolean(conversationId && data?.active && awaiting);
  useEffect(() => {
    if (!poll || !conversationId) return;
    const tick = () => {
      if (document.visibilityState === "visible") load(conversationId);
    };
    const id = window.setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [poll, conversationId, load]);

  const reply = useMemo(
    () => (data ? visibleAutoReply(data.replies.filter((each) => !closed.has(each.id) && !(paused && each.mode === "auto")), messages) : null),
    [data, closed, messages, paused],
  );
  const editing = edit && edit.id === conversationId ? edit.reply : null;

  const act = (target: ConversationAutoReply | null, work: (id: string) => Promise<{ ok: true } | { ok: false; error: AutoReplyItemError }>, okText: string, edited?: string) => {
    if (!target || !conversationId || pending) return;
    startTransition(async () => {
      const result = await work(target.id).catch(() => ({ ok: false as const, error: "failed" as const }));
      const here = current.current === conversationId;
      if (result.ok) {
        haptic("success");
        setClosed((prev) => new Set(prev).add(target.id));
        composerDrafts.clear(draftKey(target.id));
        setEdit(null);
        if (here) {
          onChanged();
          refocus(() => statusRef.current);
        }
      }
      if (!here) return;
      // 그사이 새 글이 와서 이 답은 닫혔다 — 고친 글을 빈 답장 칸으로 옮긴다. 답장 칸에 쓰던 글이 있으면 고치던 칸을 그대로 둔다.
      const moved = !result.ok && result.error === "superseded" && edited !== undefined && composerDrafts.get(composerScope) === null;
      if (moved) {
        composerDrafts.set(composerScope, edited);
        composerDrafts.clear(draftKey(target.id));
        setComposerEpoch((n) => n + 1);
        setEdit(null);
      }
      notify(result.ok ? okText : moved ? copy.movedToReply : copy.errors[result.error]);
      load(conversationId);
    });
  };

  const setTopic = (topicKey: string, name: string, mode: "draft" | "auto") => {
    if (!conversationId) return;
    startTransition(async () => {
      const result = await setAutoReplyTopicMode(topicKey, mode).catch(() => ({ ok: false as const, error: "failed" as const }));
      // 회사 전체 설정이라 그사이 다른 대화로 옮겼어도 결과를 알린다.
      const say = (text: string) => text.replace("{topic}", name);
      if (!result.ok) notify(result.error === "consent_required" ? copy.topicConsent : copy.topicFailed);
      else if (mode === "draft") notify(say(copy.topicOffToast), { label: copy.undo, onAction: () => setTopic(topicKey, name, "auto") });
      else notify(say(copy.topicOnToast));
      if (current.current) load(current.current);
    });
  };

  return {
    reply,
    editing,
    pending,
    canAct,
    startEdit: () => {
      if (reply && conversationId) setEdit({ id: conversationId, reply });
    },
    stopEdit: (discard = false) => {
      if (discard && editing) composerDrafts.clear(draftKey(editing.id));
      setEdit(null);
      refocus(() => editButtonRef.current ?? statusRef.current);
    },
    draftOf: (target) => composerDrafts.get(draftKey(target.id)) ?? target.body,
    keepDraft: (target, text) => {
      if (text === target.body) composerDrafts.clear(draftKey(target.id));
      else composerDrafts.set(draftKey(target.id), text);
    },
    composerEpoch,
    bindStatus,
    bindEditButton,
    dontSend: () => act(editing ?? reply, cancelAutoReply, copy.cancelled),
    sendNow: () => {
      if (reply) act(reply, reply.mode === "auto" ? sendAutoReplyNow : (id) => sendConfirmedAutoReply(id, reply.body), copy.sent);
    },
    sendEdited: (body) => act(editing, (id) => sendConfirmedAutoReply(id, body), copy.sent, body),
    topicOff:
      canManage && canAct && data && data.autoTopics.length > 0
        ? { label: copy.topicOff, aria: copy.topicOffAria, topics: new Set(data.autoTopics), pending, turnOff: (topicKey, name) => setTopic(topicKey, name, "draft") }
        : null,
  };
}

/** 대화 끝의 대기 말풍선 — 아직 고객에게 나가지 않았다. */
export function AutoReplyBubble({
  auto,
  copy,
  aiCopy,
  onOpenEvidence,
}: {
  auto: AutoReplyThread;
  copy: AutoReplyThreadCopy;
  aiCopy: GmCopy["aiState"];
  onOpenEvidence: (open: EvidenceOpen) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const reply = auto.reply;
  const id = reply?.id ?? null;
  // 맨 아래를 보고 있었으면 새로 생긴 말풍선까지 내려간다. 위를 읽는 중이면 자리를 지킨다.
  useLayoutEffect(() => {
    const el = box.current;
    const scroller = id ? scrollerOf(el) : null;
    if (!el || !scroller) return;
    const below = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (below <= el.offsetHeight + 160) scroller.scrollTop = scroller.scrollHeight;
  }, [id]);
  if (!reply || auto.editing) return null;
  return (
    <div className="gm-thread gm-autowait" ref={box}>
      <div className="gm-msg gm-msg--host" data-status="queued">
        <div className="gm-bubble gm-bubble--host" lang={reply.bodyLang ?? undefined}>
          {reply.body}
        </div>
        <span className="gm-msg__foot">
          {reply.mode === "auto" ? copy.waiting : copy.confirming}
        </span>
        {reply.evidence.length > 0 ? (
          <span className="gm-evrow">
            <EvidenceChips chips={reply.evidence} copy={aiCopy} onOpen={(chip) => onOpenEvidence({ chip, sentTexts: [reply.body] })} />
          </span>
        ) : reply.topicKey ? (
          <span className="gm-evrow">
            <span className="gm-evchip">
              <span className="gm-evchip__label">{evidenceChipLabel({ name: reply.topicName, topicKey: reply.topicKey }, aiCopy)}</span>
            </span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** 화면 읽기 프로그램용 상태 줄 — 늘 있는 자리에 글만 바꿔 넣어야 새 대기 답을 읽어 준다. 초점이 갈 곳을 잃었을 때도 여기로 온다. */
export function AutoReplyStatus({ auto, copy }: { auto: AutoReplyThread; copy: AutoReplyThreadCopy }) {
  return (
    <p className="gm-sr-only" role="status" tabIndex={-1} ref={(el) => auto.bindStatus(el)}>
      {auto.reply && !auto.editing ? (auto.reply.mode === "auto" ? copy.waiting : copy.confirming) : ""}
    </p>
  );
}

/** 답장 칸 위 한 줄 — 「12분 뒤 AI가 보내요」 / 「확인하면 고객에게 보내요」 + 단추 둘. 권한이 없으면 글만. */
export function AutoReplyLine({ auto, copy }: { auto: AutoReplyThread; copy: AutoReplyThreadCopy }) {
  const now = useNow(15_000);
  const reply = auto.reply;
  if (!reply || auto.editing) return null;
  const isAuto = reply.mode === "auto";
  const time = isAuto ? timeLeft(reply.sendAt, now, copy) : null;
  const strong = isAuto ? time : copy.confirmStrong;
  const [before, after] = isAuto ? splitAt(time ? copy.sendsIn : copy.sendsSoon, "{time}") : splitAt(copy.confirmLine, "{strong}");
  return (
    <div className="gm-autoline" data-yura-avoid="">
      <span className="gm-aichip__dot" data-on="" aria-hidden="true" />
      <span className="gm-autoline__text">
        {before}
        {strong ? <b>{strong}</b> : null}
        {after}
      </span>
      {auto.canAct ? (
        <span className="gm-autoline__acts">
          <button type="button" className="gm-autoline__btn" ref={(el) => auto.bindEditButton(isAuto ? null : el)} disabled={auto.pending} onClick={isAuto ? auto.dontSend : auto.startEdit}>
            {isAuto ? copy.dontSend : copy.edit}
          </button>
          <button type="button" className="gm-autoline__btn" data-main="" disabled={auto.pending} onClick={auto.sendNow}>
            {isAuto ? copy.sendNow : copy.send}
          </button>
        </span>
      ) : null}
    </div>
  );
}

/** 「수정」 — 답장 칸 자리에 AI 답을 채운 칸. 답장 칸은 숨기기만 한다(쓰던 글을 지키려고). */
export function AutoReplyEditor({ auto, copy }: { auto: AutoReplyThread; copy: AutoReplyThreadCopy }) {
  if (!auto.editing) return null;
  return <EditorBody key={auto.editing.id} auto={auto} reply={auto.editing} copy={copy} />;
}

function EditorBody({ auto, reply, copy }: { auto: AutoReplyThread; reply: ConversationAutoReply; copy: AutoReplyThreadCopy }) {
  const [text, setText] = useState(() => auto.draftOf(reply));
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const length = Array.from(text.trim()).length;
  return (
    <div className="gm-autoedit" data-yura-avoid="">
      <div className="gm-field">
        <label className="gm-field__label" htmlFor={id}>
          {copy.editLabel}
        </label>
        <textarea
          id={id}
          ref={field}
          className="gm-field__input"
          rows={5}
          lang={reply.bodyLang ?? undefined}
          value={text}
          aria-invalid={length > MAX_REPLY_CHARS || undefined}
          onChange={(event) => {
            setText(event.target.value);
            auto.keepDraft(reply, event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) auto.stopEdit();
          }}
        />
      </div>
      <div className="gm-autoedit__bar">
        <button type="button" className="gm-btn gm-btn--ghost" disabled={auto.pending} onClick={auto.dontSend}>
          {copy.dontSend}
        </button>
        <button type="button" className="gm-btn" disabled={auto.pending} onClick={() => auto.stopEdit(true)}>
          {copy.editCancel}
        </button>
        <button
          type="button"
          className="gm-btn gm-btn--primary"
          disabled={auto.pending || length === 0 || length > MAX_REPLY_CHARS}
          onClick={() => auto.sendEdited(text)}
        >
          {copy.send}
        </button>
      </div>
    </div>
  );
}

/** 작성칸 문구만 바꾼 복사본 — 대기 답이 있을 때 「직접 답하면 AI 답변은 취소돼요」. */
export function useComposerCopy(copy: GmCopy, thread: AutoReplyThreadCopy, waiting: boolean): GmCopy {
  return useMemo(() => (waiting ? { ...copy, replyPlaceholder: thread.placeholder } : copy), [copy, thread, waiting]);
}

/**
 * 목록 줄의 「AI 발송 대기 · 확인 대기」 — 줄 그리기는 공용(`ConversationRowBody`)이라 발송 표시 자리를 빌려 쓴다.
 * 목록이 바뀔 때(새 메시지 · 답장) · `refreshKey` 가 바뀔 때, 그리고 30초마다 읽는다(AI 답은 새 메시지보다 늦게 만들어진다).
 * 시작하지 않은 회사(`started` 거짓)는 묻지 않는다.
 */
export function useAutoReplyRows(rows: readonly InboxConversationRow[], copy: GmCopy, thread: AutoReplyThreadCopy, started: boolean, refreshKey: unknown = null) {
  const [waiting, setWaiting] = useState<readonly AutoReplyWaitingRow[]>([]);
  const key = rows.map((row) => `${row.id}:${row.lastMessageAt ?? ""}`).join("|");
  useEffect(() => {
    if (!key || !started) return;
    let alive = true;
    let turn = 0;
    const read = () => {
      if (document.visibilityState !== "visible") return;
      const mine = ++turn;
      withPaneQuiet(() => listWaitingAutoReplies()).then(
        (result) => {
          if (alive && mine === turn && result.ok) setWaiting(result.rows);
        },
        () => {},
      );
    };
    read();
    const timer = window.setInterval(read, POLL_MS);
    document.addEventListener("visibilitychange", read);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [key, refreshKey, started]);
  const marked = useMemo(() => {
    const modes = waitingModes(waiting, rows);
    return new Map(rows.filter((row) => modes.has(row.id)).map((row) => [row.id, { row: { ...row, outboxAlert: "queued" as const }, mode: modes.get(row.id) }]));
  }, [waiting, rows]);
  const autoCopy = useMemo(() => ({ ...copy, outboxQueuedShort: thread.waiting }), [copy, thread]);
  const confirmCopy = useMemo(() => ({ ...copy, outboxQueuedShort: thread.confirming }), [copy, thread]);
  return useCallback(
    (row: InboxConversationRow): { row: InboxConversationRow; copy: GmCopy } => {
      const mark = marked.get(row.id);
      if (!mark) return { row, copy };
      return { row: mark.row, copy: mark.mode === "auto" ? autoCopy : confirmCopy };
    },
    [marked, copy, autoCopy, confirmCopy],
  );
}
