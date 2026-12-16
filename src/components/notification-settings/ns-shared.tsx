"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { AdminTimePicker } from "@/components/admin/shared/admin-time-picker";
import { useToastMotion } from "@/components/shell/use-toast-motion";
import type { Dictionary } from "@/lib/i18n";
import type { NotificationSettingsResult } from "@/actions/notification-settings";

/** 알림 설정(N4) 화면 글 — `dictionary.notificationSettings` + 묶음 4-b 글(`b4` = `dictionary.notificationBundle4b`). */
export type NsCopy = Dictionary["notificationSettings"] & { b4: Dictionary["notificationBundle4b"] };

export const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.split(`{${key}}`).join(String(value)), template);

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function errorText(copy: NsCopy, result: NotificationSettingsResult): string {
  return result.ok ? "" : (copy.errors[result.errorKey] ?? copy.errors.failed);
}

type ToastState = { id: number; text: string; tone: "ok" | "error"; undo?: () => void } | null;

/**
 * 저장 토스트 — 서버가 저장을 확인한 뒤에만 띄운다(호출부가 `ok` 를 받은 뒤 `show`). 4초 뒤 사라지고, 밀어서 치울 수 있다.
 * 되돌리기(`undo`)가 있으면 오른쪽 글자 버튼.
 */
export function useNsToast() {
  const [toast, setToast] = useState<ToastState>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setToast(null);
  }, []);
  const show = useCallback((text: string, opts?: { tone?: "ok" | "error"; undo?: () => void }) => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: Date.now(), text, tone: opts?.tone ?? "ok", undo: opts?.undo });
    timer.current = setTimeout(() => setToast(null), opts?.undo ? 5000 : 3200);
  }, []);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return { toast, show, hide };
}

export function NsToast({ toast, undoLabel, onDismiss }: { toast: ToastState; undoLabel: string; onDismiss: () => void }) {
  const ref = useToastMotion<HTMLDivElement>(onDismiss);
  if (!toast) return null;
  const className = ["ns-toast", toast.undo ? "is-undo" : "", toast.tone === "error" ? "is-error" : ""].filter(Boolean).join(" ");
  return (
    <div aria-live={toast.tone === "error" ? "assertive" : "polite"} className={className} key={toast.id} ref={ref} role={toast.tone === "error" ? "alert" : "status"}>
      <span>{toast.text}</span>
      {toast.undo ? (
        <button
          className="ns-toast__act"
          onClick={() => {
            const undo = toast.undo;
            onDismiss();
            undo?.();
          }}
          type="button"
        >
          {undoLabel}
        </button>
      ) : null}
    </div>
  );
}

/**
 * 시각 한 칸 — 대시보드는 공용 `AdminTimePicker`(관리자 콘솔 공용 시간 선택), 모바일은 기기 시간 선택(type=time).
 * 값은 둘 다 "HH:MM"(빈 값 = "").
 */
/**
 * 저장이 끝난(pending 이 풀린) 다음에 부를 일 하나를 맡아 둔다. 저장 시트의 「저장하고 닫기」에 쓴다 —
 * 결과를 받은 자리는 아직 전환 안이라 `BottomSheet dismissDisabled={pending}` 가 닫기를 막는다(2026-12-14 화면 확인).
 */
export function useAfterPending(pending: boolean) {
  const queued = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (pending || !queued.current) return;
    const run = queued.current;
    queued.current = null;
    run();
  }, [pending]);
  return useCallback((fn: () => void) => {
    queued.current = fn;
  }, []);
}

export function NsTimeField({
  variant,
  label,
  value,
  onChange,
  invalid,
  describedBy,
}: {
  variant: "mobile" | "admin";
  label: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  if (variant === "admin") {
    return (
      <div className="ns-field">
        <span aria-hidden="true">{label}</span>
        <AdminTimePicker ariaLabel={label} onChange={onChange} value={value} />
      </div>
    );
  }
  return (
    <label className="ns-field">
      <span>{label}</span>
      <input aria-describedby={describedBy} aria-invalid={invalid} className="ns-input" onChange={(e) => onChange(e.target.value)} type="time" value={value} />
    </label>
  );
}

/** 켜고 끄는 스위치 — 진짜 checkbox(role=switch) 위에 그린 트랙. */
export function NsSwitch({
  checked,
  disabled,
  label,
  hint,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  hint?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="ns-switch">
      <span className="ns-switch__t">
        <b>{label}</b>
        {hint ? <span>{hint}</span> : null}
      </span>
      <input checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} role="switch" type="checkbox" />
      <span aria-hidden="true" className="ns-track" />
    </label>
  );
}

/** 가운데 확인 창(되돌릴 수 없는 큰 변경 — 「모두 추천으로 되돌리기」). Esc · 바깥 누르기로 닫힘. */
export function NsConfirm({
  title,
  body,
  confirmLabel,
  cancelLabel,
  pending,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [onCancel]);
  return (
    <div
      className="ns-scrim"
      data-native-back-overlay=""
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div aria-describedby="ns-confirm-body" aria-labelledby="ns-confirm-title" aria-modal="true" className="ns-dialog" role="alertdialog">
        <h2 id="ns-confirm-title">{title}</h2>
        <p id="ns-confirm-body">{body}</p>
        <div className="ns-actions">
          <button className="ns-btn" onClick={onCancel} ref={cancelRef} type="button">
            {cancelLabel}
          </button>
          <button aria-disabled={pending} className="ns-btn is-pri" onClick={() => !pending && onConfirm()} type="button">
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
