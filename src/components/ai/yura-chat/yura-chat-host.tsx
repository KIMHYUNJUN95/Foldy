"use client";

// 「유라에게 묻기」의 겉 — 모바일은 공용 바닥 시트(닫기 단추 없음 · 태블릿은 가운데 카드), 대시보드는 오른쪽에 떠 있는 패널.
// yura-float-layer.tsx 가 필요할 때만 불러온다(next/dynamic) — 평소 화면 묶음에 들어가지 않는다.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSession } from "@/components/providers/session-provider";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { yuraChatDictionary, yuraChatLocale } from "@/lib/yura-chat-i18n";
import { YuraChat } from "@/components/ai/yura-chat/yura-chat";
import type { YuraChatSurface } from "@/components/ai/yura-chat/yura-chat-model";
import { yuraChatStore } from "@/components/ai/yura-chat/yura-chat-store";
import "@/components/ai/yura-chat/yura-chat.css";

const CLOSE_MS = 150;

export default function YuraChatHost({
  surface,
  manage,
  onClose,
}: {
  surface: YuraChatSurface;
  manage: boolean;
  onClose: () => void;
}) {
  // 화면 언어는 서버가 <html lang> 에 적어 둔다 — 이 묶음은 브라우저에서만 돈다(ssr: false).
  const [locale] = useState(() => yuraChatLocale(document.documentElement.lang));
  const label = yuraChatDictionary[locale].panelLabel;
  // 회사 시간대 — 루트 레이아웃이 서버에서 읽어(`getOrgLocale`) 세션과 함께 내려 준 값. 여기서 DB 를 읽지 않는다.
  // 못 읽었으면(null) 전체 로그 화면과 같이 UTC 로 적는다 — 보는 기기의 시간대나 특정 도시로 몰래 떨어지지 않는다.
  const timeZone = useSession().orgClock?.timeZone ?? "UTC";

  if (surface === "mobile") {
    return (
      <BottomSheet
        onClose={onClose}
        ariaLabel={label}
        className="yc-sheet flex h-[92dvh] flex-col fold:max-w-[760px] tablet:h-[82dvh] tablet:max-w-[920px] [@media(max-height:560px)]:max-w-[760px]"
      >
        {({ close, dragHandleProps }) => (
          <div className="yc-frame">
            <YuraChat surface="mobile" manage={manage} locale={locale} timeZone={timeZone} onClose={close} headerProps={dragHandleProps} />
          </div>
        )}
      </BottomSheet>
    );
  }
  return <AdminPanel label={label} manage={manage} locale={locale} timeZone={timeZone} onClose={onClose} />;
}

/** 관리자 머리줄과, 그 안에서 펼쳐지는 것들(모두 `role="dialog"` · `role="listbox"` 로 그려진다). */
const HEADER = ".adm .top";
const HEADER_POPUPS = "[role='dialog'], [role='listbox']";

/**
 * 대시보드 패널 — 뒤 화면을 가리지 않는다(막 · 스크롤 잠금 없음): 근거 칩으로 화면을 열어 놓고 이어서 물을 수 있게.
 * `role="dialog"` 라서 떠 있는 유라는 이 패널이 열려 있는 동안 숨는다(같은 구석에서 겹치지 않게) — 유라는 머리줄 안에 있다.
 */
function AdminPanel({
  label,
  manage,
  locale,
  timeZone,
  onClose,
}: {
  label: string;
  manage: boolean;
  locale: ReturnType<typeof yuraChatLocale>;
  timeZone: string;
  onClose: () => void;
}) {
  const [closing, setClosing] = useState(false);
  // 사용자가 방금 연 것이 아니라 페이지를 옮겨 다시 붙은 것이면 등장 움직임 없이 그 자리에 있는다.
  const [resumed] = useState(() => !yuraChatStore.get().fresh);
  // 머리줄의 펼침 목록(알림 · 세계 시각 · Beds24 · 손님 검색)이 열려 있는 동안은 그 아래로 내려간다 — 패널이 그 목록을 가리지 않게.
  const [under, setUnder] = useState(() => document.querySelector(`${HEADER} :is(${HEADER_POPUPS})`) !== null);
  const ref = useRef<HTMLDivElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const close = useCallback(() => {
    if (timer.current) return;
    setClosing(true);
    timer.current = setTimeout(onClose, CLOSE_MS);
  }, [onClose]);

  useEffect(() => {
    // 연 곳을 적어 두었다가 닫힐 때 초점을 돌려준다(Esc 로 닫으면 <body> 로 떨어지지 않게). 연 곳이 그새 사라졌으면(유라의 판은
    // 채팅을 열며 닫힌다) 떠 있는 유라 쪽에서 유라 단추로 돌려준다(yura-float-layer.tsx).
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (timer.current) clearTimeout(timer.current);
      queueMicrotask(() => {
        const focused = document.activeElement;
        const lost = !focused || focused === document.body;
        if (lost && opener?.isConnected && !opener.closest("[inert]")) opener.focus({ preventScroll: true });
      });
    };
  }, []);

  useEffect(() => {
    const top = document.querySelector(HEADER);
    if (!top || typeof MutationObserver === "undefined") return;
    const check = () => setUnder(top.querySelector(HEADER_POPUPS) !== null);
    const observer = new MutationObserver(check);
    observer.observe(top, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    // Esc 는 초점이 패널 안에 있을 때만 닫는다 — 뒤 화면에서 누른 Esc 까지 가로채지 않는다.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (!ref.current?.contains(document.activeElement)) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  return createPortal(
    <div
      ref={ref}
      className="yc-panel"
      role="dialog"
      aria-label={label}
      data-closing={closing ? "" : undefined}
      data-resumed={resumed ? "" : undefined}
      data-under={under ? "" : undefined}
    >
      <YuraChat surface="admin" manage={manage} locale={locale} timeZone={timeZone} onClose={close} />
    </div>,
    document.body,
  );
}
