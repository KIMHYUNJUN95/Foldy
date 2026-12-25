"use client";

import "@/components/admin/ai-setup/ai-setup.css";
import { useEffect, useId, useRef, useState } from "react";
import type { AiAutoReplyCopy } from "@/lib/ai-auto-reply-i18n";
import { fill, waitSentence } from "./auto-reply-view";

/**
 * 자동 발송 동의 창(51d) — 회사가 처음 「자동 발송」을 고를 때 한 번. 브라우저의 모달 창이라 초점 가두기 · Esc 는 그대로 쓴다.
 * 부르는 쪽이 열 때마다 새 key 로 그린다. 닫힌 뒤에도 남겨 두면 사라지는 움직임이 이어진다.
 */
export function AutoSendConsentDialog({
  topicName,
  waitMinutes,
  ownWaits,
  copy,
  onAgree,
  onClose,
}: {
  topicName: string;
  waitMinutes: number;
  /** 기다리는 시간을 따로 정한 켜진 건물이 있다. */
  ownWaits: boolean;
  copy: AiAutoReplyCopy["consent"];
  /** 서명하고 켠다. 실패하면 창에 적을 이유, 성공하면 null. */
  onAgree: () => Promise<string | null>;
  onClose: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const agreeButton = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const [checked, setChecked] = useState(false);
  const [full, setFull] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    // 잃을 것이 없는 쪽에 첫 초점(되묻는 창과 같은 규칙).
    cancelButton.current?.focus();
  }, []);

  // 저장하는 동안 잠긴 버튼은 초점을 잃을 수 있다 — 실패해서 다시 풀리면 돌려준다.
  useEffect(() => {
    if (error && !saving && document.activeElement === document.body) agreeButton.current?.focus();
  }, [error, saving]);

  async function agree() {
    if (busy.current || !checked) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    const problem = await onAgree();
    busy.current = false;
    setSaving(false);
    if (problem === null) dialog.current?.close();
    else setError(problem);
  }

  const rows = [
    { term: copy.when, lines: ownWaits ? [waitSentence(waitMinutes, copy), copy.whenOwn] : [waitSentence(waitMinutes, copy)] },
    { term: copy.note, lines: [copy.noteBody] },
    { term: copy.stop, lines: [copy.stopBody] },
  ];
  return (
    <dialog
      ref={dialog}
      className="as-dialog as-dialog--ask"
      aria-labelledby={`${id}-h`}
      aria-describedby={`${id}-d`}
      onCancel={(event) => {
        // 저장하는 동안은 「취소」 버튼처럼 Esc 도 잠근다. 거듭 누르면 브라우저가 닫을 수 있어 부르는 쪽도 다시 본다.
        if (saving) event.preventDefault();
      }}
      onClose={onClose}
    >
      <h2 id={`${id}-h`}>{fill(copy.title, { name: topicName })}</h2>
      <dl id={`${id}-d`}>
        {rows.map((row) => (
          <div key={row.term}>
            <dt>{row.term}</dt>
            <dd>
              {row.lines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <div className="ar-agree">
        <label className="as-checkrow">
          <input type="checkbox" checked={checked} disabled={saving} onChange={(event) => setChecked(event.target.checked)} />
          <span className="as-checkrow__t">{copy.check}</span>
        </label>
        <div className="ar-agree__meta">
          <span>{copy.once}</span>
          <button type="button" className="gm-link" aria-expanded={full} aria-controls={`${id}-full`} onClick={() => setFull((was) => !was)}>
            {full ? copy.fullClose : copy.full}
          </button>
        </div>
        <ul className="ar-agree__full" id={`${id}-full`} hidden={!full}>
          {copy.terms.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      {error ? (
        <p className="ar-agree__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="as-dialog__foot">
        <button ref={cancelButton} type="button" className="gm-btn gm-btn--lg" disabled={saving} onClick={() => dialog.current?.close()}>
          {copy.cancel}
        </button>
        <button ref={agreeButton} type="button" className="gm-btn gm-btn--lg gm-btn--primary" disabled={!checked || saving} onClick={() => void agree()}>
          {copy.agree}
        </button>
      </div>
    </dialog>
  );
}
