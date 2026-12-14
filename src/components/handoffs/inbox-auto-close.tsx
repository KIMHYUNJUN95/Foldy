"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef } from "react";
import { undoCloseHandoff } from "@/actions/ai-handoffs";
import { guestWrites } from "@/components/guest-messages/guest-writes";
import type { ReplySender, ReplySendResult } from "@/components/guest-messages/reply-send";
import { autoCloseToastText, handoffErrorText, type HandoffCopy } from "@/components/handoffs/handoff-view";
import { haptic } from "@/lib/haptics";
import { notifyPaneMutated } from "@/lib/split-pane";

export type InboxAutoCloseCopy = Pick<
  HandoffCopy,
  "inboxMark" | "inboxMarkOpen" | "autoClosedToast" | "autoClosedSavedToast" | "autoClosedManyToast" | "autoClosedManySavedToast" | "undo" | "reopenedToast" | "errors"
>;
type AutoCloseToastCopy = Pick<InboxAutoCloseCopy, "autoClosedToast" | "autoClosedSavedToast" | "autoClosedManyToast" | "autoClosedManySavedToast">;
type Notify = (message: string, action?: { label: string; onAction: () => void }) => void;

/**
 * 메시지함 답장이 열린 「넘긴 일」을 같이 닫으면(서버 `closedHandoffIds`) 「넘긴 일도 닫았어요 · 되돌리기」 토스트(51a §9 결정 — 자동 닫기 예).
 * 답장 칸의 `sendReply` 자리에 넣는다. copy 가 없으면(넘긴 일 권한 없음) 기본 보내기 그대로.
 */
export function useInboxAutoCloseSend(
  copy: InboxAutoCloseCopy | null | undefined,
  notify: Notify,
  /** 닫기 · 되돌리기 뒤 대화를 다시 읽는다 — 머리의 「넘긴 일」 표시가 따라 사라지고 돌아온다. */
  onChanged?: () => void,
): ReplySender {
  const changed = useRef(onChanged);
  // 부르는 쪽 토스트 함수는 그릴 때마다 새로 생긴다 — 보내기 함수가 매번 바뀌지 않게 최신 것만 ref 로 본다.
  const notifyRef = useRef(notify);
  useEffect(() => {
    changed.current = onChanged;
    notifyRef.current = notify;
  });
  return useMemo(() => {
    if (!copy) return guestWrites.sendReply;
    const toast: Notify = (message, action) => notifyRef.current(message, action);
    return (input) =>
      sendWithAutoCloseToast(guestWrites.sendReply, input, copy, toast, (ids) => {
        void undoAll(ids, copy, toast).then((reopened) => {
          if (reopened) changed.current?.();
        });
      });
  }, [copy]);
}

/**
 * 닫힌 넘긴 일을 모두 되돌린다 — 하나라도 실패하면 그 오류를 알리고(햅틱 error), 모두 되면 「다시 열었어요」. 열린 게 하나라도 있으면 true.
 */
export async function undoAll(ids: readonly string[], copy: Pick<InboxAutoCloseCopy, "reopenedToast" | "errors">, notify: Notify): Promise<boolean> {
  const results = await Promise.all(
    ids.map((id) => undoCloseHandoff(id).catch(() => ({ ok: false as const, error: "failed" as const }))),
  );
  const failure = results.find((result) => !result.ok);
  if (failure && !failure.ok) {
    haptic("error");
    notify(handoffErrorText(failure.error, copy));
  } else {
    haptic("success");
    notify(copy.reopenedToast);
  }
  const reopened = results.some((result) => result.ok);
  if (reopened) notifyPaneMutated();
  return reopened;
}

/** 함께 닫힌 넘긴 일 id — 새 `closedHandoffIds` 가 있으면 그것 전부, 없으면 예전 한 칸. */
export function closedIdsOf(result: { closedHandoffId?: string | null; closedHandoffIds?: string[] | null }): string[] {
  if (result.closedHandoffIds && result.closedHandoffIds.length > 0) return [...result.closedHandoffIds];
  return result.closedHandoffId ? [result.closedHandoffId] : [];
}

/** 토스트 문구 — 여러 건이면 「N건 닫았어요」, 보내기가 꺼져 있으면 「저장만 함」을 같은 토스트에(되돌리기는 그대로). */
export function autoCloseToastMessage(count: number, sendEnabled: boolean, copy: AutoCloseToastCopy): string {
  if (count > 1) return (sendEnabled ? copy.autoClosedManyToast : copy.autoClosedManySavedToast).replace("{n}", String(count));
  return autoCloseToastText(sendEnabled, copy);
}

/**
 * 보내기 → 넘긴 일이 같이 닫혔으면 「되돌리기」 토스트 하나를 띄우고 `toastShown` 을 실어 돌려준다 — 답장 칸이 「보냈어요」로 덮지 않게.
 */
export async function sendWithAutoCloseToast(
  send: ReplySender,
  input: Parameters<ReplySender>[0],
  copy: AutoCloseToastCopy & Pick<InboxAutoCloseCopy, "undo">,
  notify: Notify,
  onUndo: (handoffIds: string[]) => void,
): Promise<ReplySendResult> {
  const result = await send(input);
  if (!result.ok) return result;
  const ids = closedIdsOf(result);
  if (ids.length === 0) return result;
  notify(autoCloseToastMessage(ids.length, result.sendEnabled, copy), { label: copy.undo, onAction: () => onUndo(ids) });
  return { ...result, toastShown: true };
}

/**
 * 대화 머리의 작은 「넘긴 일」 표시 — 열린 넘긴 일이 있고 답할 권한(copy 있음)일 때만. 같은 쪽 화면으로만 간다
 * (PC `/admin/handoffs?handoff=` · 모바일 `/mobile/handoffs/<id>` — 대시보드 ↔ 모바일을 건너가지 않는다).
 */
export function HandoffInboxMark({
  copy,
  handoffId,
  surface,
}: {
  copy: InboxAutoCloseCopy | null | undefined;
  handoffId: string | null | undefined;
  surface: "admin" | "mobile";
}) {
  if (!copy || !handoffId) return null;
  const href = surface === "admin" ? `/admin/handoffs?handoff=${handoffId}` : `/mobile/handoffs/${handoffId}`;
  return (
    <Link href={href} className="gm-hfmark" aria-label={copy.inboxMarkOpen}>
      {copy.inboxMark}
    </Link>
  );
}
