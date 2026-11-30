"use client";

/**
 * 답장 사진 화면 조각 — 「사진 넣기」 단추 · 넣은 사진 줄(답장 칸 위) · 대화의 보낸 사진 말풍선. 47 §5 「사진 붙이기」.
 * 움직임: 들어옴 scale .95 + 투명 200ms(@starting-style) · 뺌 150ms 뒤 남은 칸 FLIP 200ms · 줄인 움직임 설정이면 투명만.
 */

import { useCallback, useLayoutEffect, useRef, useState, useTransition } from "react";
import { ImageLightbox } from "@/components/shell/image-lightbox";
import { guestWrites } from "@/components/guest-messages/guest-writes";
import { fill, formatTime, type GmCopy } from "@/components/guest-messages/gm-format";
import { GmConfirm, errorText, type GmNotify } from "@/components/guest-messages/gm-common";
import { photoGroupView, type AttachItem } from "@/components/guest-messages/reply-photos-model";
import type { InboxMessage } from "@/lib/guest-messages/inbox-model";
import type { GuestMessageErrorKey } from "@/actions/guest-messages";
import { haptic } from "@/lib/haptics";

const LEAVE_MS = 150;
const RING_R = 12;
const RING_C = 2 * Math.PI * RING_R;

function ImageGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m21 16-5-5-9 9" />
    </svg>
  );
}

function XGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

function RetryGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5" />
    </svg>
  );
}

function AlertDot() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
      <path d="M12 7v6M12 17h.01" />
    </svg>
  );
}

/** 숨긴 파일 칸 + 단추. PC 는 글자 단추(`gm-btn`), 폰은 아이콘 칩(40×32). */
export function PhotoAddButton({
  variant,
  copy,
  disabled,
  onFiles,
}: {
  variant: "pc" | "phone";
  copy: GmCopy;
  disabled: boolean;
  onFiles: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <button
        type="button"
        className={variant === "pc" ? "gm-btn gm-att-btn" : "gm-chipbtn gm-chipbtn--icon gm-att-btn"}
        aria-label={variant === "pc" ? undefined : copy.photoAdd}
        disabled={disabled}
        onClick={() => {
          haptic("light");
          inputRef.current?.click();
        }}
      >
        <ImageGlyph />
        {variant === "pc" ? copy.photoAdd : null}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="gm-sr-only"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
    </>
  );
}

/** 답장 칸 위 넣은 사진 줄. PC 72px · 폰 64px(가로로 넘김, 스크롤바 없음) · 폴드 이상 72px. */
export function ReplyPhotoStrip({
  items,
  variant,
  copy,
  canAdd,
  addDisabled = false,
  max,
  onAdd,
  onRemove,
  onRetry,
  onConvert,
}: {
  items: readonly AttachItem[];
  variant: "pc" | "phone";
  copy: GmCopy;
  canAdd: boolean;
  /** 보내는 중 · 번역 확인 중 — 칸은 두고 누르지 못하게. */
  addDisabled?: boolean;
  max: number;
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
  /** 큰 GIF → 「멈춘 사진으로」(Airbnb 대화에서 3MB 넘는 GIF). */
  onConvert?: (id: string) => void;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const addRef = useRef<HTMLInputElement | null>(null);
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const firstRects = useRef<Map<string, DOMRect> | null>(null);

  const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const nodes = () => Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-flip]") ?? []);

  const removeWithMotion = useCallback(
    (id: string) => {
      haptic("light");
      setLeaving((prev) => new Set(prev).add(id));
      window.setTimeout(() => {
        if (!reduced()) {
          const rects = new Map<string, DOMRect>();
          for (const node of nodes()) if (node.dataset.flip !== id) rects.set(node.dataset.flip as string, node.getBoundingClientRect());
          firstRects.current = rects;
        }
        onRemove(id);
        setLeaving((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, LEAVE_MS);
    },
    [onRemove],
  );

  // FLIP — 뺀 칸 자리를 남은 칸이 미끄러져 채운다(transform 만).
  useLayoutEffect(() => {
    const first = firstRects.current;
    if (!first) return;
    firstRects.current = null;
    for (const node of nodes()) {
      const before = first.get(node.dataset.flip as string);
      if (!before) continue;
      const after = node.getBoundingClientRect();
      const dx = before.left - after.left;
      if (Math.abs(dx) < 0.5) continue;
      node.style.transition = "none";
      node.style.transform = `translateX(${dx}px)`;
      requestAnimationFrame(() => {
        node.style.transition = "transform 200ms var(--gm-ease)";
        node.style.transform = "";
      });
    }
  }, [items]);

  return (
    <div className={`gm-att gm-att--${variant}`} role="group" aria-label={copy.photoAttached} data-swipe-back="off">
      <ul className="gm-att__list" ref={listRef}>
        {items.map((item, index) => {
          const n = index + 1;
          return (
            <li
              key={item.id}
              className="gm-att__item"
              data-flip={item.id}
              data-status={item.status}
              data-leaving={leaving.has(item.id) ? "" : undefined}
            >
              {/* 미리 보기는 이 기기의 blob 주소라 next/image 를 쓰지 않는다. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="gm-att__img" src={item.previewUrl} alt="" draggable={false} />
              {item.status === "uploading" ? (
                <span
                  className="gm-att__veil"
                  role="progressbar"
                  aria-label={fill(copy.photoUploading, { n })}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(item.progress * 100)}
                >
                  <svg className="gm-att__ring" width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
                    <circle cx="15" cy="15" r={RING_R} fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="3" />
                    <circle
                      cx="15"
                      cy="15"
                      r={RING_R}
                      fill="none"
                      stroke="#fff"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeDasharray={RING_C}
                      strokeDashoffset={RING_C * (1 - item.progress)}
                      transform="rotate(-90 15 15)"
                    />
                  </svg>
                </span>
              ) : null}
              {item.status === "gif_choice" ? (
                <button
                  type="button"
                  className="gm-att__veil gm-att__veil--choice"
                  aria-label={fill(copy.photoGifStillAria, { n })}
                  title={copy.photoGifTooLarge}
                  onClick={() => {
                    haptic("light");
                    onConvert?.(item.id);
                  }}
                >
                  <span className="gm-att__retry gm-att__retry--choice">{copy.photoGifStillAction}</span>
                </button>
              ) : null}
              {item.note === "still" && item.status !== "gif_choice" ? (
                <span className="gm-att__badge" title={copy.photoGifStill}>
                  <span aria-hidden="true">{copy.photoGifStillBadge}</span>
                  <span className="gm-sr-only">{fill(copy.photoGifStillItem, { n })}</span>
                </span>
              ) : null}
              {item.status === "failed" ? (
                <button
                  type="button"
                  className="gm-att__veil gm-att__veil--failed"
                  aria-label={fill(copy.photoRetryAria, { n })}
                  onClick={() => {
                    haptic("light");
                    onRetry(item.id);
                  }}
                >
                  <RetryGlyph />
                  <span className="gm-att__retry">{variant === "pc" ? copy.photoRetryUpload : copy.photoRetryShort}</span>
                </button>
              ) : null}
              <button
                type="button"
                className="gm-att__x"
                aria-label={fill(copy.photoRemove, { n })}
                onClick={() => removeWithMotion(item.id)}
              >
                <XGlyph />
              </button>
            </li>
          );
        })}
        {canAdd ? (
          <li className="gm-att__item gm-att__item--add" data-flip="__add">
            <button
              type="button"
              className="gm-att__add"
              disabled={addDisabled}
              aria-label={fill(copy.photoCount, { n: items.length, max })}
              onClick={() => {
                haptic("light");
                addRef.current?.click();
              }}
            >
              <span aria-hidden="true">＋</span>
              <span className="gm-att__count" aria-hidden="true">
                {items.length}/{max}
              </span>
            </button>
            <input
              ref={addRef}
              type="file"
              accept="image/*"
              multiple
              className="gm-sr-only"
              aria-hidden="true"
              tabIndex={-1}
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (files.length > 0) onAdd(files);
              }}
            />
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/**
 * 대화의 우리가 보낸 사진 — 같은 답장의 사진 줄을 받은 사진과 같은 `gm-photos` 칸 하나로.
 * 보내는 중: 말풍선 0.72 + 사진마다 고리. 못 보냄: 그 사진에만 표시 + 「사진 n장 보내지 못했어요」 + 「다시 보내기」(못 보낸 것만).
 */
export function SentPhotoGroup({
  conversationId,
  messages,
  copy,
  locale,
  channel,
  canReply,
  sendEnabled,
  notify,
  onChanged,
}: {
  conversationId: string;
  sendEnabled: boolean;
  messages: readonly InboxMessage[];
  copy: GmCopy;
  locale: string;
  channel: string;
  canReply: boolean;
  notify: GmNotify;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [broken, setBroken] = useState<ReadonlySet<number>>(new Set());
  const [confirmUncertain, setConfirmUncertain] = useState(false);
  const [pending, startTransition] = useTransition();
  const close = useCallback(() => setOpen(null), []);
  const view = photoGroupView(messages);

  const photos = messages.flatMap((message) =>
    message.images.filter((image) => image.outgoing).map((image) => ({ message, image })),
  );
  const viewableIndexes = photos.flatMap((photo, i) => (photo.image.unavailable || broken.has(i) ? [] : [i]));
  const viewable = viewableIndexes.map((i) => photos[i].image.full);
  const openAt = open === null ? null : Math.max(0, viewableIndexes.indexOf(open));

  const status = view.pending ? "sending" : view.failedCount > 0 ? "failed" : view.uncertainCount > 0 ? "uncertain" : "sent";
  const last = messages[messages.length - 1];

  const retryAll = (ids: readonly string[], confirm: boolean) => {
    startTransition(async () => {
      let failure: GuestMessageErrorKey | null = null;
      for (const id of ids) {
        const result = await guestWrites.retry(conversationId, id, confirm ? { confirmUncertain: true } : undefined);
        if (!result.ok) failure = failure ?? result.errorKey;
      }
      if (failure) {
        haptic("error");
        notify(errorText(failure, copy), "error");
      } else {
        haptic("success");
        notify(copy.retryToast);
      }
      onChanged();
    });
  };

  const foot = (() => {
    if (status === "sending") {
      const onlyQueued = messages.every((m) => m.outbox?.status !== "sending");
      return onlyQueued ? (
        <span className="gm-status">
          {copy.queuedLabel} · {sendEnabled ? copy.queuedHint : copy.queuedHintDisabled}
        </span>
      ) : (
        <>{copy.sendingLabel}</>
      );
    }
    if (status === "failed")
      return (
        <span className="gm-urgent gm-status">
          {view.failedCount === 1 ? copy.photoSendFailedOne : fill(copy.photoSendFailed, { n: view.failedCount })}
        </span>
      );
    if (status === "uncertain") return <span className="gm-urgent gm-status">{fill(copy.uncertainLabel, { channel })}</span>;
    return (
      <>
        {formatTime(last.sentAt, locale)} · {copy.sentLabel}
      </>
    );
  })();

  return (
    <div className="gm-msg gm-msg--host" data-status={status}>
      <div className="gm-bubble gm-bubble--host">
        <span className="gm-photos" data-count={Math.min(photos.length, 3)}>
          {photos.map(({ message, image }, i) => {
            const n = i + 1;
            const rowStatus = message.outbox?.status ?? "sent";
            const marker =
              rowStatus === "queued" || rowStatus === "sending" ? (
                <span className="gm-photo__ring" aria-hidden="true" />
              ) : rowStatus === "failed" || rowStatus === "uncertain" ? (
                <span className="gm-photo__fail" aria-hidden="true">
                  <AlertDot />
                </span>
              ) : null;
            if (image.unavailable || broken.has(i)) {
              return (
                <span key={message.id + i} className="gm-photo gm-photo--broken">
                  <span className="gm-photo__msg">{copy.photoLoadFailed}</span>
                  {marker}
                </span>
              );
            }
            const label =
              rowStatus === "failed"
                ? `${fill(copy.photoOpen, { n })} · ${copy.outboxFailedShort}`
                : fill(copy.photoOpen, { n });
            return (
              <button key={message.id + i} type="button" className="gm-photo" aria-label={label} onClick={() => setOpen(i)}>
                {/* 서명 URL 이라 next/image 최적화를 쓰지 않는다. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className="gm-photo__img"
                  src={image.thumb}
                  alt={fill(copy.photoSentAlt, { n })}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  suppressHydrationWarning
                  onError={() => setBroken((prev) => new Set(prev).add(i))}
                />
                {marker}
              </button>
            );
          })}
        </span>
      </div>
      <span className="gm-msg__foot gm-sep-list gm-sep-list--end">
        <span>{foot}</span>
        {last.authorName ? <span>{last.authorName}</span> : null}
      </span>
      {canReply && (view.retryIds.length > 0 || (view.failedCount === 0 && view.uncertainIds.length > 0)) ? (
        <div className="gm-msg__tools">
          <span className="gm-msg__buttons">
            <button
              type="button"
              className="gm-btn gm-btn--sm"
              disabled={pending}
              onClick={() => (view.retryIds.length > 0 ? retryAll(view.retryIds, false) : setConfirmUncertain(true))}
            >
              {copy.retry}
            </button>
          </span>
        </div>
      ) : null}
      {confirmUncertain ? (
        <GmConfirm
          title={copy.retryUncertainTitle}
          body={copy.retryUncertainBody}
          confirmLabel={copy.retryUncertainConfirm}
          cancelLabel={copy.confirmCancel}
          onCancel={() => setConfirmUncertain(false)}
          onConfirm={() => {
            setConfirmUncertain(false);
            retryAll(view.uncertainIds, true);
          }}
        />
      ) : null}
      {viewable.length > 0 ? <ImageLightbox urls={viewable} openIndex={openAt} onClose={close} closeLabel={copy.photoClose} /> : null}
    </div>
  );
}
