"use client";

// 「유라에게 묻기」 안에서만 쓰는 작은 부품 — 아이콘 · ⋯ 메뉴 · 가운데 확인 창 · 알림.
// 메뉴 · 확인 창은 <body> 로 보낸다: 바닥 시트는 transform 을 써서 그 안의 position: fixed 가 시트 기준이 된다.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useToastMotion } from "@/components/shell/use-toast-motion";

// ── 아이콘 ─────────────────────────────────────────────────────────────────

function Svg({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const YcIcon = {
  back: () => (
    <Svg>
      <path d="M15 5l-7 7 7 7" />
    </Svg>
  ),
  archive: () => (
    <Svg size={18}>
      <path d="M4 8h16v10.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5Z" />
      <path d="M3 4.5h18V8H3Z" />
      <path d="M10 12h4" />
    </Svg>
  ),
  chevron: () => (
    <Svg size={16}>
      <path d="m9 6 6 6-6 6" />
    </Svg>
  ),
  close: () => (
    <Svg>
      <path d="M6 6l12 12M18 6 6 18" />
    </Svg>
  ),
  compose: () => (
    <Svg>
      <path d="M12 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19h11a1.5 1.5 0 0 0 1.5-1.5V12" />
      <path d="M17.6 4.6a1.6 1.6 0 0 1 2.3 2.3L12.5 14.3 9.5 15l.7-3Z" />
    </Svg>
  ),
  link: () => (
    <Svg size={13}>
      <path d="M8 16 16 8M9.5 8H16v6.5" />
    </Svg>
  ),
  list: () => (
    <Svg>
      <path d="M4 7h16M4 12h16M4 17h10" />
    </Svg>
  ),
  more: () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5.5" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="18.5" cy="12" r="1.6" />
    </svg>
  ),
  search: () => (
    <Svg size={16}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </Svg>
  ),
  send: () => (
    <Svg size={18}>
      <path d="M12 19V5M6 11l6-6 6 6" />
    </Svg>
  ),
  star: ({ on = false }: { on?: boolean }) => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.9Z" />
    </svg>
  ),
  stop: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="5" y="5" width="14" height="14" rx="3" />
    </svg>
  ),
};

// ── ⋯ 메뉴 ─────────────────────────────────────────────────────────────────

export type YcMenuItem = { key: string; label: string; danger?: boolean; onSelect: () => void };

const MENU_WIDTH = 188;
const MENU_ITEM = 40;

/** 누른 자리에서 자라는 작은 메뉴. Esc · 바깥 누름 · (버튼이 든 영역의) 스크롤로 닫히고, 닫히면 초점이 누른 버튼으로 돌아온다. */
export function YcMenu({
  label,
  items,
  className,
  children,
}: {
  label: string;
  items: YcMenuItem[];
  className?: string;
  children: ReactNode;
}) {
  const [place, setPlace] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const id = useId();
  const open = place !== null;

  const close = useCallback((refocus: boolean) => {
    setPlace(null);
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const toggle = () => {
    if (open) return close(false);
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const height = items.length * MENU_ITEM + 12;
    const up = rect.bottom + 6 + height > window.innerHeight - 8 && rect.top - 6 - height > 8;
    setPlace({
      left: Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)),
      top: up ? rect.top - 6 - height : rect.bottom + 6,
      up,
    });
  };

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus({ preventScroll: true });
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 뒤의 시트 · 패널까지 같이 닫히지 않게 여기서 멈춘다.
      event.stopPropagation();
      close(true);
    };
    const onResize = () => close(false);
    // 버튼이 든 영역이 스크롤될 때만 닫는다(버튼이 메뉴 밑에서 빠져나가므로). 답이 흐르며 대화가 저절로 내려가는 것처럼
    // 다른 영역의 스크롤에는 닫지 않는다 — 목록 줄 메뉴를 연 채로 답을 기다릴 수 있게.
    const onScroll = (event: Event) => {
      const trigger = triggerRef.current;
      if (trigger && event.target instanceof Node && event.target.contains(trigger)) close(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [close, open]);

  const onMenuKey = (event: React.KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Tab") return;
    event.preventDefault();
    const nodes = [...(menuRef.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];
    const at = nodes.indexOf(document.activeElement as HTMLElement);
    const step = event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey) ? -1 : 1;
    nodes[(at + step + nodes.length) % nodes.length]?.focus({ preventScroll: true });
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={className}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
      >
        {children}
      </button>
      {place
        ? createPortal(
            <div
              ref={menuRef}
              id={id}
              role="menu"
              aria-label={label}
              className="yc-menu"
              data-up={place.up ? "" : undefined}
              data-press-scope=""
              data-yura-own=""
              data-swipe-back="off"
              style={{ left: place.left, top: place.top, width: MENU_WIDTH }}
              onKeyDown={onMenuKey}
            >
              {items.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="menuitem"
                  className="yc-menu__item"
                  data-danger={item.danger ? "" : undefined}
                  onClick={() => {
                    close(true);
                    item.onSelect();
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

// ── 가운데 확인 창(되돌릴 수 없는 지우기) ──────────────────────────────────

export function YcConfirm({
  title,
  body,
  confirmLabel,
  cancelLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCancelRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const nodes = [...(cardRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [])];
      if (nodes.length === 0) return;
      event.preventDefault();
      const at = nodes.indexOf(document.activeElement as HTMLElement);
      nodes[(at + (event.shiftKey ? -1 : 1) + nodes.length) % nodes.length]?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      previous?.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div
      className="yc-confirm"
      data-press-scope=""
      data-yura-own=""
      data-swipe-back="off"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div ref={cardRef} className="yc-confirm__card" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId}>
        <h2 id={titleId} className="yc-confirm__title">
          {title}
        </h2>
        <p id={bodyId} className="yc-confirm__body">
          {body}
        </p>
        <div className="yc-confirm__row">
          <button ref={cancelRef} type="button" className="yc-btn" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className="yc-btn yc-btn--danger" disabled={busy} aria-busy={busy} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ── 알림 ───────────────────────────────────────────────────────────────────

export type YcToastState = { id: number; text: string; tone?: "error"; action?: { label: string; run: () => void } };

export function useYcToast() {
  const [toast, setToast] = useState<YcToastState | null>(null);
  const seq = useRef(0);
  const show = useCallback((text: string, extra: Omit<YcToastState, "id" | "text"> = {}) => {
    seq.current += 1;
    setToast({ id: seq.current, text, ...extra });
  }, []);
  const dismiss = useCallback(() => setToast(null), []);
  const id = toast?.id;
  const long = Boolean(toast?.action) || toast?.tone === "error";
  useEffect(() => {
    if (id === undefined) return;
    const timer = setTimeout(() => setToast((current) => (current?.id === id ? null : current)), long ? 6000 : 3200);
    return () => clearTimeout(timer);
  }, [id, long]);
  return { dismiss, show, toast };
}

/** 움직임(사라질 때 흐려짐 · 밀어서 치우기)은 공용 `useToastMotion` — 모양만 여기 것. 낭독은 숨긴 줄 하나가 맡는다(복제본이 두 번 읽히지 않게). */
export function YcToast({ toast, onDismiss }: { toast: YcToastState | null; onDismiss: () => void }) {
  const motionRef = useToastMotion<HTMLDivElement>(onDismiss);
  return (
    <>
      <p className="sr-only" role="status" aria-live="polite">
        {toast?.text ?? ""}
      </p>
      <div className="yc-toast-slot">
        {toast ? (
          <div key={toast.id} ref={motionRef} className="yc-toast toast-pop" data-tone={toast.tone}>
            <span>{toast.text}</span>
            {toast.action ? (
              <button
                type="button"
                className="yc-toast__action"
                onClick={() => {
                  toast.action?.run();
                  onDismiss();
                }}
              >
                {toast.action.label}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}
