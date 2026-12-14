import type { HandoffCopy } from "@/components/handoffs/handoff-view";

/** 메시지함에 넘길 「넘긴 일」 문구 — 토스트에 쓰는 것만(서버 페이지에서 골라 보낸다). */
export function inboxAutoCloseCopy(copy: HandoffCopy) {
  return { inboxMark: copy.inboxMark, inboxMarkOpen: copy.inboxMarkOpen, autoClosedToast: copy.autoClosedToast, autoClosedSavedToast: copy.autoClosedSavedToast, autoClosedManyToast: copy.autoClosedManyToast, autoClosedManySavedToast: copy.autoClosedManySavedToast, undo: copy.undo, reopenedToast: copy.reopenedToast, errors: copy.errors };
}
