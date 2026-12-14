"use client";

/**
 * 「넘긴 일」 PC · 모바일 공용 조각 — 큐 상태 · 줄 · 넘긴 이유 띠 · 닫는 이유 · 「다음부터 AI가 답하게」 · 빈 상태.
 * docs/product/51a §9 · 시안 ② R. 권한 · 조직 판정은 서버 액션(`src/actions/ai-handoffs.ts`)이 다시 본다.
 */

import Link from "next/link";
import { useCallback, useEffect, useId, useOptimistic, useRef, useState, useTransition } from "react";
import type { GuestMessageErrorKey } from "@/actions/guest-messages";
import {
  claimHandoff,
  closeHandoff,
  listHandoffs,
  markHandoffSeen,
  sendAndCloseHandoff,
  takeOverHandoff,
  undoCloseHandoff,
} from "@/actions/ai-handoffs";
import { Yura } from "@/components/ai/yura";
import { usePlaceLabel } from "@/components/guest-messages/gm-parts";
import type { ReplySender } from "@/components/guest-messages/reply-send";
import { undoAll } from "@/components/handoffs/inbox-auto-close";
import { fill } from "@/components/guest-messages/gm-format";
import {
  bandShowsSendFailure,
  clearNewMessageFlag,
  closedIdsOfSendAndClose,
  closeReasonLabel,
  countText,
  handoffErrorText,
  markSeenOnce,
  optimisticClaim,
  reasonLabel,
  replaceItem,
  sourceLabel,
  timerLine,
  type HandoffCopy,
} from "@/components/handoffs/handoff-view";
import { haptic } from "@/lib/haptics";
import { notifyPaneMutated, withPaneQuiet } from "@/lib/split-pane";
import {
  HANDOFF_CLOSE_REASONS,
  HANDOFF_NOTE_MAX,
  type HandoffErrorKey,
  type HandoffItem,
  type HandoffQueue,
  type HandoffUserCloseReason,
} from "@/lib/ai-handoffs/types";

export type HandoffNotify = (message: string, action?: { label: string; onAction: () => void }) => void;


/** 큐가 바뀌면 다시 읽는 간격 — 실시간 구독이 없어 1분마다 + 화면에 돌아올 때. */
const POLL_MS = 60_000;

/**
 * 큐 하나와 쓰기 — 맡기는 바로 반영(`useOptimistic`), 성공 햅틱은 서버 확인 뒤에만, 닫기는 줄을 접고(`data-leaving`) 되돌리기 토스트.
 */
export function useHandoffQueue({
  initial,
  copy,
  myName,
  notify,
  readOnly = false,
}: {
  initial: HandoffQueue | null;
  copy: HandoffCopy;
  myName: string | null;
  notify: HandoffNotify;
  /** 지원 보기(읽기만) — 1분 다시 읽기 · 새 말 점 끄기(쓰기)를 하지 않는다. 지원 세션은 서버 액션 요청을 받지 않는다. */
  readOnly?: boolean;
}) {
  const [queue, setQueue] = useState<HandoffQueue | null>(initial);
  // 서버가 큐를 새로 그려 주면(태블릿 2분할 오른쪽 칸 쓰기 → `SplitList` 의 router.refresh) 그것으로 — 따로 또 읽지 않는다.
  const [lastInitial, setLastInitial] = useState(initial);
  if (initial !== lastInitial) {
    setLastInitial(initial);
    if (initial) setQueue(initial);
  }
  const [shown, addOptimistic] = useOptimistic(queue, (current: HandoffQueue | null, item: HandoffItem) =>
    current ? replaceItem(current, item) : current,
  );
  const [pending, startTransition] = useTransition();
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [race, setRace] = useState<{ id: string; name: string } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  /** 한 번이라도 서버에서 다시 읽었나 — 한 건 화면이 「큐에서 빠짐 = 닫힘」을 판단한다(`detailItemState`). */
  const [refreshed, setRefreshed] = useState(false);

  const refresh = useCallback(async () => {
    try {
      // 읽기만 — 칸 안에서 돌 때 왼쪽 목록에 「바뀜」을 보내지 않는다.
      const result = await withPaneQuiet(() => listHandoffs());
      if (result.ok) {
        const { ok: _ok, ...next } = result;
        void _ok;
        setQueue(next);
        setLoadFailed(false);
        setRefreshed(true);
      } else setLoadFailed(true);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    if (readOnly) return;
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const id = window.setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh, readOnly]);

  const apply = useCallback((item: HandoffItem) => setQueue((current) => (current ? replaceItem(current, item) : current)), []);

  const findItem = (id: string) => {
    if (!shown) return null;
    return [...shown.unclaimed, ...shown.mine, ...shown.others, ...shown.done].find((item) => item.id === id) ?? null;
  };

  const claim = (id: string) => {
    const item = findItem(id);
    if (!item) return;
    setRace(null);
    startTransition(async () => {
      addOptimistic(optimisticClaim(item, myName));
      const result = await claimHandoff(id).catch(() => ({ ok: false as const, error: "failed" as const }));
      if (result.ok) {
        haptic("success");
        notifyPaneMutated();
        apply(result.item);
        notify(copy.claimedToast);
        return;
      }
      haptic("error");
      if (result.error === "already_claimed") {
        // 동시 맡기에서 짐 — 오류 창 없이 띠에 「방금 ○○님이 맡았어요」, 큐는 새로 읽는다.
        setRace({ id, name: ("claimedByName" in result && result.claimedByName) || copy.someone });
        await refresh();
        return;
      }
      notify(handoffErrorText(result.error, copy));
      if (result.error === "already_closed" || result.error === "not_found") await refresh();
    });
  };

  const takeOver = (id: string, onDone?: () => void) => {
    startTransition(async () => {
      const result = await takeOverHandoff(id).catch(() => ({ ok: false as const, error: "failed" as const }));
      if (result.ok) {
        haptic("success");
        notifyPaneMutated();
        apply(result.item);
        notify(copy.tookOverToast);
        onDone?.();
        return;
      }
      haptic("error");
      notify(handoffErrorText(result.error, copy));
      await refresh();
    });
  };

  const undo = (id: string) => {
    cancelLeave(id);
    startTransition(async () => {
      const result = await undoCloseHandoff(id).catch(() => ({ ok: false as const, error: "failed" as const }));
      setLeaving((prev) => without(prev, id));
      if (result.ok) {
        haptic("success");
        notifyPaneMutated();
        apply(result.item);
        notify(copy.reopenedToast);
        return;
      }
      haptic("error");
      notify(handoffErrorText(result.error, copy));
      await refresh();
    });
  };

  /** 한 답장으로 여러 건이 닫혔을 때 되돌리기 — 전부 다시 열고(메시지함과 같은 `undoAll`) 큐를 다시 읽는다. */
  const undoMany = (item: HandoffItem, ids: readonly string[]) => {
    cancelLeave(item.id);
    startTransition(async () => {
      // 「바뀜」 신호는 undoAll 이 이미 보낸다.
      await undoAll(ids, copy, notify);
      setLeaving((prev) => without(prev, item.id));
      await refresh();
    });
  };

  /** 접힘 모션 타이머 — 되돌리기를 누르거나 화면을 떠나면 지운다(늦게 돌아 다시 연 줄을 끝난 일로 옮기지 않게). */
  const leaveTimers = useRef(new Map<string, number>());
  useEffect(() => {
    const timers = leaveTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);
  const cancelLeave = (id: string) => {
    const timer = leaveTimers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    leaveTimers.current.delete(id);
  };

  /**
   * 내가 닫은 줄 — 접힘 모션 뒤 끝난 일로 옮기고 되돌리기 토스트. `closedIds` 가 여럿이면(같은 대화의 다른 열린 일도 함께 닫힘)
   * 모션 뒤 큐를 다시 읽어 나머지도 옮기고, 되돌리기는 그 전부에.
   */
  const settleClosed = (item: HandoffItem, message: string, closedIds: readonly string[] = [item.id]) => {
    const many = closedIds.length > 1;
    cancelLeave(item.id);
    setLeaving((prev) => new Set(prev).add(item.id));
    leaveTimers.current.set(
      item.id,
      window.setTimeout(() => {
        leaveTimers.current.delete(item.id);
        apply(item);
        setLeaving((prev) => without(prev, item.id));
        if (many) void refresh();
      }, 280),
    );
    notify(message, { label: copy.undo, onAction: () => (many ? undoMany(item, closedIds) : undo(item.id)) });
  };

  /** 닫기 — 성공하면 true(시트 · 팝오버를 닫는다). 기타 + 메모 없음은 서버도 거르지만 화면이 먼저 막는다. */
  const close = (id: string, reason: HandoffUserCloseReason, note: string): Promise<HandoffErrorKey | null> =>
    new Promise((resolve) => {
      startTransition(async () => {
        const result = await closeHandoff(id, reason, note.trim() || null).catch(() => ({ ok: false as const, error: "failed" as const }));
        if (result.ok) {
          haptic("success");
          notifyPaneMutated();
          settleClosed(result.item, copy.closedToast);
          resolve(null);
          return;
        }
        haptic("error");
        if (result.error !== "note_required") notify(handoffErrorText(result.error, copy));
        if (result.error === "already_closed" || result.error === "not_found" || result.error === "forbidden") await refresh();
        resolve(result.error);
      });
    });

  /** 손님이 또 보냄 점 — 안 맡은 일 · 내가 맡은 일을 열면 끈다(실패는 5초 뒤 한 번 더, 그다음은 조용히). */
  // 키는 id + 마지막 손님 말 시각 — 끈 뒤 손님이 또 보내면 다시 끈다. 결과는 지금 큐 기준으로 점만 끈다(그 사이 맡음 · 닫힘을 덮지 않게).
  const seen = useRef(new Set<string>());
  // 화면을 떠나면 5초 뒤 다시 시도를 취소한다.
  const seenAbort = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      seenAbort.current?.abort();
      seenAbort.current = null;
    },
    [],
  );
  const markSeen = useCallback((item: HandoffItem | null) => {
    if (readOnly || !item) return;
    seenAbort.current ??= new AbortController();
    // 점 끄기는 조용히 — 실제로 껐을 때만 왼쪽 목록에 「바뀜」(못 껐으면 다시 읽지 않게).
    const mark = (id: string, seenAt: string) => withPaneQuiet(() => markHandoffSeen(id, seenAt));
    void markSeenOnce(seen.current, item, mark, undefined, seenAbort.current.signal).then((cleared) => {
      if (!cleared) return;
      notifyPaneMutated();
      setQueue((current) => clearNewMessageFlag(current, item.id));
    });
  }, [readOnly]);

  return { queue: shown, pending, leaving, race, loadFailed, refreshed, refresh, claim, takeOver, close, settleClosed, markSeen, findItem };
}

function without(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set);
  next.delete(id);
  return next;
}

export type SendAndCloseDone =
  | { closed: true; item: HandoffItem; sendEnabled: boolean; closedIds: string[] }
  | { closed: false; item: HandoffItem; sendEnabled: boolean; reason: "taken_over" | "closed_elsewhere" };

/**
 * 「보내고 닫기」 보내기 경로 — 답장 칸(`Composer`)의 `sendReply` 자리에 끼운다. 결과는 메시지함 답장과 같은 모양으로 돌려주어
 * 답장 칸이 햅틱 · 쓴 글 지키기 · 오류 표시를 그대로 한다. 사진도 `sendAndCloseHandoff` 한 길(5장까지).
 */
export function useSendAndClose({
  handoffId,
  learn,
  onDone,
  onStart,
  onSendFailed,
  onRejected,
}: {
  handoffId: string;
  learn: boolean;
  /** 답장이 나갔다(또는 보내기 꺼짐이라 저장됨) — `closed` 면 내가 닫음, 아니면 그 사이 남이 가져갔거나 닫음(되돌리기 없음). */
  onDone: (result: SendAndCloseDone) => void;
  /** 보내기 시작 — 지난번 「보내기 실패」 띠를 내린다. */
  onStart?: () => void;
  onSendFailed: () => void;
  /** 서버가 이 일을 지금 처리할 수 없다고 함(남이 맡음 · 이미 닫힘 · 없음) — 부르는 쪽이 넘긴 일 문구로 알리고 큐를 다시 읽는다. */
  onRejected: (error: HandoffErrorKey) => void;
}): ReplySender {
  const learnRef = useRef(learn);
  useEffect(() => {
    learnRef.current = learn;
  });
  const closedRef = useRef(onDone);
  const startRef = useRef(onStart);
  const failedRef = useRef(onSendFailed);
  const rejectedRef = useRef(onRejected);
  useEffect(() => {
    startRef.current = onStart;
    closedRef.current = onDone;
    failedRef.current = onSendFailed;
    rejectedRef.current = onRejected;
  });
  return useCallback(
    async (input) => {
      startRef.current?.();
      try {
        const result = await sendAndCloseHandoff({
          id: handoffId,
          body: input.body,
          idempotencyKey: input.idempotencyKey,
          original: input.original ?? null,
          bodyLang: input.bodyLang ?? null,
          // 초안에서 온 답장 — 서버가 자리 표시 검사 · 「그대로 / 고쳐 보냄」을 메시지함 답장과 같게 기록한다.
          assistDraftId: input.assistDraftId ?? null,
          // 사진도 같은 액션 한 길로 — 닫기 · 되돌리기 토스트 · KB 후보 판단이 글만 보낼 때와 같다(사진만이면 서버가 후보를 안 만듦).
          photos: input.photos && input.photos.length > 0 ? input.photos : null,
          saveAsKbCandidate: learnRef.current,
        });
        if (result.ok) {
          notifyPaneMutated();
          // onDone 이 토스트(닫았으면 되돌리기 포함)를 띄운다 — 답장 칸이 「보냈어요」로 덮지 않게 toastShown.
          closedRef.current(
            result.closed
              ? { closed: true, item: result.item, sendEnabled: result.sendEnabled, closedIds: closedIdsOfSendAndClose(result.item.id, result.closedHandoffIds) }
              : { closed: false, item: result.item, sendEnabled: result.sendEnabled, reason: result.reason },
          );
          return {
            ok: true,
            outboxId: result.outboxId,
            duplicate: false,
            sendEnabled: result.sendEnabled,
            closedHandoffId: result.closed ? result.item.id : null,
            toastShown: true,
          };
        }
        if (result.error === "forbidden" || result.error === "already_closed" || result.error === "not_found") {
          // 손님에게 안 나갔다 — 「보내기 실패」 띠 대신 넘긴 일 문구 한 번(답장 칸은 같은 토스트를 덮지 않음), 쓴 글은 남는다.
          rejectedRef.current(result.error);
          const errorKey: GuestMessageErrorKey = result.error === "forbidden" ? "forbidden" : result.error === "already_closed" ? "stale" : "not_found";
          return { ok: false, errorKey, toastShown: true };
        }
        if (result.error === "send_failed" && "sendErrorKey" in result) {
          // 검증에서 막힘(자리 표시 등)은 답장 칸이 알린다 — 띠 「보내기 실패」는 진짜 실패만.
          if (bandShowsSendFailure(result.sendErrorKey)) failedRef.current();
          return { ok: false, errorKey: result.sendErrorKey as GuestMessageErrorKey };
        }
        failedRef.current();
        return { ok: false, errorKey: "failed" };
      } catch {
        failedRef.current();
        return { ok: false, errorKey: "failed" };
      }
    },
    [handoffId],
  );
}

/** 목록 줄 몸통 — 이름 · 「N번」 · 건물·방 / 넘긴 이유 / 타이머 · 출처 · 새 메시지 점. */
export function HandoffRowBody({ item, now, locale, copy }: { item: HandoffItem; now: Date; locale: string; copy: HandoffCopy }) {
  const placeLabel = usePlaceLabel();
  const timer = timerLine(item, now, locale, copy);
  const place = placeLabel(item.buildingCanonicalName, item.roomLabel);
  return (
    <span className="gm-row__main">
      <span className="gm-row__top">
        <span className="gm-row__name" data-unread={item.group !== "done" ? "" : undefined}>
          {item.guestName || copy.guestFallback}
        </span>
        {item.count > 1 ? <span className="hf-row__count">{countText(item.count, copy)}</span> : null}
        {item.severity === "urgent" && item.group !== "done" ? <span className="hf-urgent">{copy.severityUrgent}</span> : null}
        {place ? <span className="hf-row__place">{place}</span> : null}
      </span>
      <span className="hf-row__reason">{reasonLabel(item.reasonCode, copy)}</span>
      <span className="hf-row__meta">
        {item.hasNewGuestMessage && item.group !== "done" ? <span className="hf-dot" role="img" aria-label={copy.newDot} /> : null}
        <span className={timer.late ? "hf-row__timer hf-late" : "hf-row__timer"}>{timer.text}</span>
        <span aria-hidden="true">·</span>
        <span>{sourceLabel(item, copy)}</span>
      </span>
    </span>
  );
}

/** 묶음 머리 「아무도 안 맡음 3」. */
export function HandoffSectionHead({ label, count }: { label: string; count: number }) {
  return (
    <div className="hf-sec" role="heading" aria-level={3}>
      {label} <b>{count}</b>
    </div>
  );
}

/** 넘긴 이유 · 타이머 · 상태 줄. 버튼 칸(`.hf-band__actions`)은 부르는 쪽이 `actions` 로 통째로 넘긴다. */
export function HandoffBand({
  item,
  now,
  locale,
  copy,
  race,
  actions,
  sendFailed,
}: {
  item: HandoffItem;
  now: Date;
  locale: string;
  copy: HandoffCopy;
  race: string | null;
  actions?: React.ReactNode;
  sendFailed?: boolean;
}) {
  const timer = timerLine(item, now, locale, copy);
  return (
    <section className="hf-band" aria-label={copy.whyLabel}>
      <div className="hf-band__top">
        <div className="hf-band__why">
          <span className="hf-band__kicker">{copy.whyLabel}</span>
          <span className="hf-band__reason">{reasonLabel(item.reasonCode, copy)}</span>
          <span className={timer.late ? "hf-band__timer hf-late" : "hf-band__timer"}>
            {item.group === "done" ? fill(copy.doneBy, { reason: closeReasonLabel(item.closeReason, copy), name: item.resolvedByName ?? copy.someone }) : timer.text}
          </span>
        </div>
        {actions ?? null}
      </div>
      {race ? (
        <p className="hf-band__race" role="status">
          {fill(copy.raceMsg, { name: race })}
        </p>
      ) : null}
      {sendFailed ? (
        <p className="hf-band__race hf-late" role="alert">
          {copy.failMsg} · {copy.failHint}
        </p>
      ) : null}
      {item.hasNewGuestMessage && item.group !== "done" ? (
        <p className="hf-band__new">
          <span className="hf-dot" aria-hidden="true" />
          {copy.newDot}
        </p>
      ) : null}
      {item.note ? <p className="hf-band__note">{item.note}</p> : null}
    </section>
  );
}

/** 닫는 이유 고르기 — 기본 「이미 답함」, 「기타」는 메모 필수. PC 팝오버 · 폰 시트가 같이 쓴다. */
export function HandoffClosePicker({
  copy,
  pending,
  onSubmit,
}: {
  copy: HandoffCopy;
  pending: boolean;
  onSubmit: (reason: HandoffUserCloseReason, note: string) => Promise<HandoffErrorKey | null>;
}) {
  const [reason, setReason] = useState<HandoffUserCloseReason>("already_replied");
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState(false);
  const noteId = useId();
  const submit = async () => {
    if (reason === "other" && !note.trim()) {
      setNoteError(true);
      haptic("error");
      return;
    }
    const error = await onSubmit(reason, note);
    if (error === "note_required") setNoteError(true);
  };
  return (
    <div className="hf-close">
      <div role="radiogroup" aria-label={copy.closeTitle}>
        {HANDOFF_CLOSE_REASONS.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={reason === value}
            className="hf-close__item"
            onClick={() => {
              haptic("light");
              setReason(value);
              setNoteError(false);
            }}
          >
            <span className="hf-close__radio" aria-hidden="true" />
            {copy.closeReasons[value]}
          </button>
        ))}
      </div>
      <div className="hf-close__note">
        <label htmlFor={noteId}>
          {copy.note}
          {reason === "other" ? <span>· {copy.noteRequired}</span> : null}
        </label>
        <textarea
          id={noteId}
          value={note}
          maxLength={HANDOFF_NOTE_MAX}
          placeholder={copy.notePlaceholder}
          aria-invalid={noteError || undefined}
          onChange={(event) => {
            setNote(event.target.value);
            if (event.target.value.trim()) setNoteError(false);
          }}
        />
        {noteError ? (
          <p className="hf-close__err" role="alert">
            {copy.noteError}
          </p>
        ) : null}
      </div>
      <div className="hf-close__go">
        <button type="button" className="gm-btn gm-btn--primary" disabled={pending} onClick={() => void submit()}>
          {copy.closeGo}
        </button>
      </div>
    </div>
  );
}

/** 「다음부터 AI가 답하게」 — 근거 없음으로 넘긴 일은 미리 켜져 있다(서버 `suggestSaveAsKb`). */
export function LearnSwitch({ checked, onChange, copy }: { checked: boolean; onChange: (next: boolean) => void; copy: HandoffCopy }) {
  const labelId = useId();
  const hintId = useId();
  return (
    <div className="hf-learn">
      <span className="hf-learn__text">
        <b id={labelId}>{copy.toggle}</b>
        <span id={hintId}>{copy.toggleHint}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={hintId}
        className="hf-switch"
        data-press="off"
        onClick={() => {
          haptic("light");
          onChange(!checked);
        }}
      />
    </div>
  );
}

/** 빈 큐 — AI 가 다 처리 중(유라 「idle」) 또는 회사 AI 꺼짐(「off」, 관리 권한이 있으면 설정 링크). */
export function HandoffEmpty({
  copy,
  aiEnabled,
  canManage,
  messagesHref,
  settingsHref,
}: {
  copy: HandoffCopy;
  aiEnabled: boolean;
  canManage: boolean;
  messagesHref: string;
  settingsHref: string | null;
}) {
  if (!aiEnabled) {
    return (
      <div className="hf-empty">
        <Yura state="off" size={72} />
        <b>{copy.offTitle}</b>
        <span>{canManage ? copy.offBody : copy.offStaff}</span>
        {canManage && settingsHref ? (
          <Link className="gm-btn gm-btn--primary gm-btn--lg" href={settingsHref}>
            {copy.offAction}
          </Link>
        ) : null}
      </div>
    );
  }
  return (
    <div className="hf-empty">
      <Yura state="idle" size={72} />
      <b>{copy.emptyTitle}</b>
      <span>{copy.emptyBody}</span>
      <Link className="gm-btn gm-btn--lg" href={messagesHref}>
        {copy.emptyAction}
      </Link>
    </div>
  );
}

export function ChevronGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}
