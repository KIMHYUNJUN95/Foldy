"use client";

import { useState } from "react";
import { createCandidateFromHandoff } from "@/actions/knowledge-base";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { haptic } from "@/lib/haptics";
import type { Dictionary } from "@/lib/i18n";
import { kbSheetResultKey } from "./handoff-view";

type KbSheetCopy = Dictionary["handoffs"]["kbSheet"];

/**
 * 「보내고 닫기」 뒤 「보낸 답을 지식베이스에 넣을까요」(묶음 E0, 51a §10). 승인 대기 후보만 만든다 — 바로 쓰이지 않고,
 * 승인 · 표 보기는 PC 지식베이스에서 한다(모바일 지식베이스 화면 · 링크 없음).
 */
export function HandoffKbSheet({
  handoffId,
  answer,
  place,
  copy,
  notify,
  onClose,
}: {
  handoffId: string;
  answer: string;
  /** 건물 · 방(이미 현지화된 글) — 어느 답인지 알아보게. */
  place: string;
  copy: KbSheetCopy;
  notify: (message: string) => void;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);

  // 닫기는 시트 안의 close 로 — 미끄러져 나간 뒤 onClose 가 불린다(바로 내리면 애니메이션 없이 사라진다).
  const send = async (close: () => void) => {
    setPending(true);
    const res = await createCandidateFromHandoff({ handoffId, answer });
    const key = kbSheetResultKey(res);
    // 성공 햅틱은 서버가 받아 준 뒤에만.
    if (key === "created" || key === "already") haptic("success");
    notify(copy[key]);
    // 같은 틱에서 막기를 풀고 닫는다 — 한 번에 렌더돼 막기가 풀린 상태로 닫힘 요청이 처리된다.
    setPending(false);
    close();
  };

  return (
    <BottomSheet onClose={onClose} dismissDisabled={pending} ariaLabel={copy.title} className="gm-root">
      {({ close }) => (
        <div className="gm-sheet hf-kbsheet">
          <h2 className="gm-sheet__title">{copy.title}</h2>
          <p className="hf-kbsheet__body">{copy.body}</p>
          <figure className="hf-kbsheet__preview" aria-label={copy.previewAria}>
            {place ? <figcaption>{place}</figcaption> : null}
            <blockquote>{answer}</blockquote>
          </figure>
          <div className="hf-mbar">
            <button type="button" className="gm-btn" disabled={pending} onClick={close}>
              {copy.skip}
            </button>
            <button
              type="button"
              className="gm-btn gm-btn--primary"
              disabled={pending}
              aria-busy={pending}
              onClick={() => void send(close)}
            >
              {copy.send}
            </button>
          </div>
          <p className="hf-kbsheet__foot">{copy.footnote}</p>
        </div>
      )}
    </BottomSheet>
  );
}
