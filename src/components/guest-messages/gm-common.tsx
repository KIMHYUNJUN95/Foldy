"use client";

/**
 * 손님 메시지 화면 공용 조각 — 오류 문구 · 가운데 확인 창. `gm-parts` 와 `reply-photo-parts` 가 같이 쓴다(서로 부르지 않게 따로 둠).
 */

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import type { GuestMessageErrorKey } from "@/actions/guest-messages";
import { fill, type GmCopy } from "@/components/guest-messages/gm-format";
import { MAX_REPLY_CHARS } from "@/lib/guest-messages/inbox-model";
import { REPLY_PHOTO_LIMITS } from "@/lib/guest-messages/reply-photos";
import { useBodyScrollLock } from "@/components/shell/use-body-scroll-lock";

export type GmNotify = (message: string, tone?: "ok" | "error") => void;

export function errorText(key: GuestMessageErrorKey, copy: GmCopy): string {
  switch (key) {
    case "forbidden":
      return copy.forbidden;
    case "too_long":
      return fill(copy.tooLong, { n: MAX_REPLY_CHARS });
    case "stale":
      return copy.stale;
    case "direct_booking":
      return copy.errDirectBooking;
    case "unknown_channel":
      return copy.errUnknownChannel;
    case "assist_placeholder":
      return copy.errAssistPlaceholder;
    case "not_found":
      return copy.notFound;
    case "translation_budget":
      return copy.translateBudget;
    case "translation_consent":
      return copy.translateConsent;
    case "translation_unavailable":
      return copy.translateFailed;
    case "photo_channel":
      return copy.errPhotoChannel;
    case "booking_not_sendable":
      return copy.errBookingNotSendable;
    case "too_many_photos":
      return fill(copy.errTooManyPhotos, { n: REPLY_PHOTO_LIMITS.maxCount });
    case "photo_missing":
      return copy.errPhotoMissing;
    case "photo_too_large":
      return fill(copy.errPhotoTooLarge, { n: Math.round(REPLY_PHOTO_LIMITS.maxBytes / (1024 * 1024)) });
    case "photo_type":
      return copy.errPhotoType;
    default:
      return copy.actionFailed;
  }
}

/**
 * 가운데 확인 창(되돌릴 수 없는 일 — CLAUDE.md 의 확인 모달 예외). Esc · 바깥 누르기로 닫힌다.
 * `<body>` 로 띄우고(스크롤 칸 · 목록 줄 접힘 안에 갇히지 않게) 뒤 화면 스크롤을 잠근다. `.gm-root` 를 붙여 색 변수를 받는다.
 */
export function GmConfirm({
  title,
  body,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    confirmRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      // 다른 곳이 이미 처리한 Esc(예: 패널이 이 확인 창을 연 바로 그 Esc — 같은 키가 window 까지 올라온다)는 무시.
      if (event.key === "Escape" && !event.defaultPrevented) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  useBodyScrollLock(true);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="gm-root gm-confirm" role="presentation" onClick={onCancel}>
      <div
        className="gm-confirm__card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <b id={titleId} className="gm-confirm__title">
          {title}
        </b>
        <p className="gm-confirm__body">{body}</p>
        <div className="gm-actions">
          <button type="button" className="gm-btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className="gm-btn gm-btn--primary"
            ref={confirmRef}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
