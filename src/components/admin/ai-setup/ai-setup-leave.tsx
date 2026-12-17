"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { AiSetupCopy } from "./ai-setup-view";

/** 이 클릭이 지금 탭에서 다른 화면으로 나가는 링크면 그 주소. */
function leavingHref(e: MouseEvent): string | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return null;
  const url = new URL(link.href, window.location.href);
  if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return null;
  return url.pathname + url.search + url.hash;
}

/**
 * 저장하지 않은 글이 있을 때 나가기 전에 묻는다 — 탭 닫기 · 새로 고침은 브라우저가, 앱 안 링크는 이 창이.
 * 브라우저 「뒤로」는 막지 않는다(App Router 에 안전하게 멈추는 방법이 없다).
 */
export function LeaveGuard({ unsaved, copy }: { unsaved: boolean; copy: AiSetupCopy["leave"] }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const leaving = useRef(false);
  /** 창을 띄우기 전 마지막으로 초점이 있던 마법사 안의 칸. */
  const lastField = useRef<HTMLElement | null>(null);
  const [href, setHref] = useState<string | null>(null);

  useEffect(() => {
    const track = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest(".as-main")) lastField.current = e.target;
    };
    document.addEventListener("focusin", track);
    return () => document.removeEventListener("focusin", track);
  }, []);

  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    const intercept = (e: MouseEvent) => {
      const to = leavingHref(e);
      if (!to) return;
      e.preventDefault();
      e.stopPropagation();
      setHref(to);
      leaving.current = false;
      // 브라우저의 모달 창 — 초점 가두기 · Esc 는 그대로 쓴다. 첫 초점은 글을 잃지 않는 쪽에 둔다
      // (React 의 autoFocus 는 속성을 남기지 않아 showModal 이 첫 버튼 「나가기」를 잡는다).
      dialog.current?.showModal();
      keep.current?.focus();
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", intercept, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", intercept, true);
    };
  }, [unsaved]);

  // 누른 사이드바 링크로 초점이 돌아가면 사이드바가 펼쳐진 채 단계 목록을 덮는다 → 적던 칸으로 돌려준다.
  const restore = () => {
    if (leaving.current) return;
    const field = lastField.current?.isConnected ? lastField.current : document.querySelector<HTMLElement>(".as-main h1");
    field?.focus({ preventScroll: true });
  };

  return (
    <dialog ref={dialog} onClose={restore} className="as-dialog" aria-labelledby="as-leave-h" aria-describedby="as-leave-p">
      <h2 id="as-leave-h">{copy.title}</h2>
      <p id="as-leave-p">{copy.body}</p>
      <div className="as-dialog__foot">
        <button
          type="button"
          className="gm-btn gm-btn--lg"
          onClick={() => {
            leaving.current = true;
            dialog.current?.close();
            if (href) router.push(href);
          }}
        >
          {copy.discard}
        </button>
        <button ref={keep} type="button" className="gm-btn gm-btn--lg gm-btn--primary" onClick={() => dialog.current?.close()}>
          {copy.keep}
        </button>
      </div>
    </dialog>
  );
}
