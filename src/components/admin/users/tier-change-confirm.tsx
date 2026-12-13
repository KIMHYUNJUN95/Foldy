"use client";

import { useEffect, useRef } from "react";
import { useAdminPanelA11y } from "../shared/use-admin-panel-a11y";

/**
 * 대시보드 가운데 확인 창(단계 바꾸기 · 비활성 · 삭제 공용 틀). `useAdminPanelA11y` 로 Esc 닫기 · Tab 가두기 · 닫을 때 누른 버튼으로 포커스 복원.
 * 첫 초점은 「그대로 두기」(`keepRef`) — Enter 한 번에 되돌릴 수 없는 일이 일어나지 않게. 저장 중엔 Esc · 바깥 누름 막음.
 */
export function AdminConfirmDialog({
  labelledBy,
  describedBy,
  pending,
  onCancel,
  children,
  keepLabel,
  confirmLabel,
  confirmClass,
  onConfirm,
}: {
  labelledBy: string;
  describedBy?: string;
  pending: boolean;
  onCancel: () => void;
  children: React.ReactNode;
  keepLabel: string;
  confirmLabel: string;
  confirmClass: "is-pri" | "is-danger";
  onConfirm: () => void;
}) {
  const dialogRef = useAdminPanelA11y<HTMLDivElement>(onCancel, { trapFocus: true, disabled: pending });
  const keepRef = useRef<HTMLButtonElement | null>(null);
  // 훅이 다음 프레임에 창 자체로 포커스를 옮긴다 — 그 뒤에 「그대로 두기」로.
  useEffect(() => {
    const id = requestAnimationFrame(() => keepRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <>
      <div className="modal-scrim on usw-scrim" onClick={pending ? undefined : onCancel} />
      <div
        ref={dialogRef}
        className="modal on usw-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
      >
        {children}
        <div className="usw-modal__f">
          <button ref={keepRef} type="button" className="usw-btn is-gray" disabled={pending} onClick={onCancel}>
            {keepLabel}
          </button>
          <button type="button" className={`usw-btn ${confirmClass}`} disabled={pending} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </>
  );
}

/** 단계 바꾸기 확인(J5 ③). */
export function TierChangeConfirm({
  copy,
  keepLabel,
  pending,
  onCancel,
  onConfirm,
}: {
  copy: { title: string; body: string; button: string };
  keepLabel: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AdminConfirmDialog
      labelledBy="usw-tier-t"
      describedBy="usw-tier-b"
      pending={pending}
      onCancel={onCancel}
      keepLabel={keepLabel}
      confirmLabel={copy.button}
      confirmClass="is-pri"
      onConfirm={onConfirm}
    >
      <div className="usw-modal__h">
        <h2 id="usw-tier-t">{copy.title}</h2>
      </div>
      <p id="usw-tier-b" className="usw-modal__b">
        {copy.body}
      </p>
    </AdminConfirmDialog>
  );
}
