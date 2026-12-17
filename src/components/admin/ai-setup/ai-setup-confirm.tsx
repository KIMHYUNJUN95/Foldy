"use client";

import { Fragment, useId, useRef } from "react";

export type ConfirmRow = { term: string; lines: string[] };

/** 셋 이상을 늘어놓은 줄은 항목 사이에서만 줄이 바뀐다. 일본어 「・」 뒤에는 빈칸을 넣지 않는다. */
function Items({ text }: { text: string }) {
  const parts = text.split(/(?<= · |\u30fb)/);
  return parts.length < 3
    ? text
    : parts.map((part, i) => (
        <Fragment key={i}>
          <span className="as-dialog__item">{part.trimEnd()}</span>
          {part.endsWith(" ") ? " " : <wbr />}
        </Fragment>
      ));
}

/**
 * 누르면 되묻는 버튼 — 멈추는 것 · 남는 것을 적은 창을 띄우고, 확인하면 `onConfirm`.
 * 브라우저의 모달 창이라 초점 가두기 · Esc · 닫힌 뒤 누른 버튼으로 초점 돌려주기를 그대로 쓴다.
 */
export function ConfirmButton({
  label,
  srLabel,
  className,
  disabled,
  title,
  rows,
  cancel,
  confirm,
  danger = false,
  onConfirm,
  buttonProps,
}: {
  label: string;
  /** 화면낭독기에만 — 같은 이름의 버튼이 둘일 때 무엇의 버튼인지. */
  srLabel?: string;
  className: string;
  disabled?: boolean;
  title: string;
  rows: ConfirmRow[];
  cancel: string;
  confirm: string;
  danger?: boolean;
  onConfirm: () => void;
  buttonProps?: Record<`data-${string}`, string>;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        aria-haspopup="dialog"
        disabled={disabled}
        {...buttonProps}
        onClick={() => {
          dialog.current?.showModal();
          // React 의 autoFocus 는 속성을 남기지 않는다 — 잃을 것이 없는 쪽에 첫 초점을 둔다.
          cancelButton.current?.focus();
        }}
      >
        {label}
        {srLabel ? <span className="gm-sr-only"> {srLabel}</span> : null}
      </button>
      <dialog ref={dialog} className="as-dialog as-dialog--ask" aria-labelledby={`${id}-h`} aria-describedby={`${id}-d`}>
        <h2 id={`${id}-h`}>{title}</h2>
        <dl id={`${id}-d`}>
          {rows.map((row) => (
            <div key={row.term}>
              <dt>{row.term}</dt>
              <dd>
                {row.lines.map((line) => (
                  <p key={line}>
                    <Items text={line} />
                  </p>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        <div className="as-dialog__foot">
          <button ref={cancelButton} type="button" className="gm-btn gm-btn--lg" onClick={() => dialog.current?.close()}>
            {cancel}
          </button>
          <button
            type="button"
            className={`gm-btn gm-btn--lg ${danger ? "as-btn--danger" : "gm-btn--primary"}`}
            onClick={() => {
              dialog.current?.close();
              onConfirm();
            }}
          >
            {confirm}
          </button>
        </div>
      </dialog>
    </>
  );
}
