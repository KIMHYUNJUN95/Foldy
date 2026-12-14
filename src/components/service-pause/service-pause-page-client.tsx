"use client";

import { useEffect, useRef, useState } from "react";
import { haptic } from "@/lib/haptics";
import type { ServicePauseState } from "@/lib/service-pause/types";
import type { ServicePauseLocale } from "./format";
import { ServicePauseScreen, type ServicePauseCopy } from "./service-pause-screen";
import { markServicePausePageMounted, useServicePauseLive } from "./use-service-pause-live";
import { useReopenSwap } from "./use-reopen-swap";

const REOPENED_HOLD_MS = 1000;

/**
 * 서버 점검 화면(`/service-pause`, 미들웨어 rewrite)의 살아 있는 부분 — 끝나면 「다시 열렸어요」 잠깐 → 원래 주소 다시 불러오기.
 * rewrite 라 주소창은 원래 주소다. 다시 불러오면 미들웨어가 통과시켜 원래 화면이 나온다(직접 연 `/service-pause` 는 서버가 홈으로).
 */
export function ServicePausePageClient({
  copy,
  locale,
  initial,
  signedIn,
}: {
  copy: ServicePauseCopy;
  locale: ServicePauseLocale;
  initial: ServicePauseState;
  signedIn: boolean;
}) {
  const [state, setState] = useState(initial);
  const [reopened, setReopened] = useState(false);
  const swap = useReopenSwap(reopened);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => markServicePausePageMounted(), []);

  useServicePauseLive(!reopened, (next) => {
    if (next.active) {
      setState(next);
      return;
    }
    setReopened(true);
    haptic("success");
  });

  useEffect(() => {
    if (!reopened) return;
    // rewrite 된 화면이라 소프트 새로 고침보다 전체 다시 불러오기가 확실하다(서비스 워커 캐시 · 다른 라우트 트리).
    const timer = window.setTimeout(() => window.location.reload(), REOPENED_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [reopened]);

  useEffect(() => {
    if (swap.entering) titleRef.current?.focus({ preventScroll: true });
  }, [swap.entering]);

  return (
    <main className="sp-page">
      <div className="sp-swap" data-entering={swap.entering ? "true" : undefined} data-leaving={swap.leaving ? "true" : undefined}>
        <ServicePauseScreen
          copy={copy}
          endsAt={state.endsAt}
          locale={locale}
          messages={state.messages}
          reopened={swap.shown}
          signOut={signedIn ? "form" : false}
          titleRef={titleRef}
        />
      </div>
    </main>
  );
}
