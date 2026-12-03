"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useToastMotion } from "@/components/shell/use-toast-motion";
import type { IntegrationRowTone } from "@/lib/integrations/status-rules";
import type { Dictionary } from "@/lib/i18n";

/** 설정 「연결」(PMS 0-C-3) 화면 조각 — 상태 낱말 · 로고 · 확인 창 · 결과 한 줄. 문서 56. */

export type IntegrationsCopy = Dictionary["integrations"];

export function ToneLabel({ tone, copy }: { tone: IntegrationRowTone; copy: IntegrationsCopy }) {
  return <span className={`itg-tone is-${tone}`}>{copy.tone[tone]}</span>;
}

export function ServiceLogo({ kind }: { kind: "slack" | "beds24" | "pricelabs" }) {
  const letter = kind === "slack" ? "S" : kind === "beds24" ? "B" : "P";
  return (
    <span className={`itg-logo is-${kind}`} aria-hidden="true">
      {letter}
    </span>
  );
}

/**
 * 가운데 확인 창(되돌릴 수 없는 끊기 등). 설정 `SettingsConfirm` 과 같은 모양 · 움직임, 액션은 직접 부른다.
 * okLabel · onConfirm 을 안 주면 알림만(단추 하나 = cancelLabel) — 지금은 할 수 없는 일을 까닭과 함께 알린다.
 */
type ConfirmModalProps = {
  open: boolean;
  title: string;
  body: ReactNode;
  cancelLabel: string;
  okLabel?: string;
  danger?: boolean;
  pending?: boolean;
  onCancel: () => void;
  onConfirm?: () => void;
};

export function ConfirmModal(props: ConfirmModalProps) {
  // 열 때마다 새로 붙인다 — 등장 움직임 상태(shown)가 매번 처음부터 시작한다.
  return props.open ? <ConfirmModalBody {...props} /> : null;
}

function ConfirmModalBody({ title, body, cancelLabel, okLabel, danger = false, pending = false, onCancel, onConfirm }: ConfirmModalProps) {
  const [shown, setShown] = useState(false);
  const okRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const canConfirm = Boolean(okLabel && onConfirm);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => {
      setShown(true);
      // 되돌릴 수 없는 단추(danger)에는 처음 포커스를 주지 않는다.
      (danger ? cancelRef.current : okRef.current ?? cancelRef.current)?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      opener?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 열 때 한 번만
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pending) onCancel();
      if (event.key !== "Tab") return;
      const items = Array.from(modalRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!modalRef.current?.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, onCancel]);

  // 상세 칸의 등장 움직임(transform)이 position: fixed 를 칸 안에 가두므로 body 로 꺼낸다 — 어두운 막이 화면 전체(탭 바 · 상단 바 위)를 덮는다.
  if (typeof document === "undefined") return null;
  return createPortal(
    <>
      <div className={`itg-scrim${shown ? " on" : ""}`} onClick={pending ? undefined : onCancel} aria-hidden="true" />
      <div ref={modalRef} className={`itg-modal${shown ? " on" : ""}`} role="alertdialog" aria-modal="true" aria-labelledby="itg-modal-title" data-native-back-overlay>
        <h2 id="itg-modal-title">{title}</h2>
        <p>{body}</p>
        <div className="itg-actions">
          <button type="button" ref={cancelRef} className={`itg-btn${canConfirm ? "" : " is-pri"}`} onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </button>
          {canConfirm ? (
            <button type="button" ref={okRef} className={`itg-btn ${danger ? "is-danger" : "is-pri"}`} onClick={onConfirm} disabled={pending}>
              {okLabel}
            </button>
          ) : null}
        </div>
      </div>
    </>,
    document.body,
  );
}

/** 결과 한 줄(토스트) — 공용 움직임(useToastMotion). 3.2초 뒤 저절로 닫힌다. */
export function useResultToast() {
  const [toast, setToast] = useState<{ id: number; text: string; bad: boolean } | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const ref = useToastMotion<HTMLDivElement>(dismiss);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(dismiss, 3200);
    return () => window.clearTimeout(timer);
  }, [toast, dismiss]);

  const show = useCallback((text: string, bad = false) => setToast({ id: Date.now(), text, bad }), []);
  const node = toast && typeof document !== "undefined" ? createPortal(
    <div key={toast.id} ref={ref} className={`itg-toast${toast.bad ? " is-bad" : ""}`} role="status" aria-live="polite">
      {toast.text}
    </div>,
    document.body,
  ) : null;
  return { show, node };
}
