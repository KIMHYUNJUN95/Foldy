"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import { SERVICE_PAUSE_CACHE_MS } from "@/lib/service-pause/core";
import { readServicePauseSignal } from "./format";
import { SERVICE_PAUSE_STATUS_API, SERVICE_PAUSE_TABLE, type ServicePauseState } from "@/lib/service-pause/types";

const POLL_MS = 60_000;

async function fetchStatus(): Promise<ServicePauseState | null> {
  try {
    const res = await fetch(SERVICE_PAUSE_STATUS_API, { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) return null;
    const body = (await res.json()) as ServicePauseState;
    return typeof body?.active === "boolean" ? body : null;
  } catch {
    return null;
  }
}

/**
 * 점검 상태 지켜보기 — 실시간(postgres_changes) + 화면이 다시 보일 때 · 60초마다 상태 API 확인(실시간이 끊긴 때의 보조 길).
 * 상태 API 는 서버 인스턴스마다 몇 초 캐시된다. 그래서
 * - 켜짐 신호: 실린 값으로 바로 덮는다(캐시된 옛 꺼짐을 기다리지 않게). 캐시가 지난 뒤 API 로 한 번 더 맞춘다.
 * - 꺼짐 신호: 캐시가 지난 뒤(모든 인스턴스가 새 값) 확인하고, 그게 꺼짐이면 그때 다시 연다 — 다시 연 뒤 화면 새로 받기가 옛 캐시에 걸리지 않게.
 * 확인이 겹치면 마지막으로 보낸 요청의 답만 쓴다.
 */
export function useServicePauseLive(enabled: boolean, onState: (state: ServicePauseState) => void) {
  const onStateRef = useRef(onState);
  useEffect(() => {
    onStateRef.current = onState;
  });

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let seq = 0;
    let awaitingOff = false;
    let followUp: number | undefined;

    const check = async (source: "follow-up" | "other") => {
      // 꺼짐 확인을 기다리는 동안은 다른 확인이 먼저 다시 열지 않게 한다.
      if (awaitingOff && source !== "follow-up") return;
      const id = ++seq;
      const state = await fetchStatus();
      if (cancelled || id !== seq || !state) return;
      if (source === "follow-up") awaitingOff = false;
      onStateRef.current(state);
    };
    const scheduleFollowUp = () => {
      window.clearTimeout(followUp);
      followUp = window.setTimeout(() => void check("follow-up"), SERVICE_PAUSE_CACHE_MS + 1_000);
    };
    const onChange = (payload: { new?: unknown }) => {
      const signal = readServicePauseSignal(payload.new);
      if (signal.kind === "on") {
        awaitingOff = false;
        seq += 1; // 날아가는 중인 옛 확인 답은 버린다
        onStateRef.current(signal.state);
      } else if (signal.kind === "off") {
        awaitingOff = true;
        seq += 1;
      } else {
        void check("other");
      }
      scheduleFollowUp();
    };

    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(`service-pause-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: SERVICE_PAUSE_TABLE }, onChange)
      .subscribe((status) => {
        // 끊겼다가 다시 붙으면 그사이 바뀐 걸 놓쳤을 수 있다.
        if (status === "SUBSCRIBED") void check("other");
      });

    const onVisible = () => {
      if (document.visibilityState === "visible") void check("other");
    };
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void check("other");
    }, POLL_MS);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
      window.clearTimeout(followUp);
      void supabase.removeChannel(channel);
    };
  }, [enabled]);
}

// 점검 화면(서버 rewrite)이 떠 있는지 — rewrite 중에는 usePathname 이 원래 주소라 이 표시로만 감시기 덮개를 끈다.
let pageMounted = 0;
const pageListeners = new Set<() => void>();

function emitPage() {
  for (const listener of pageListeners) listener();
}

export function markServicePausePageMounted(): () => void {
  pageMounted += 1;
  emitPage();
  return () => {
    pageMounted -= 1;
    emitPage();
  };
}

function subscribePage(listener: () => void) {
  pageListeners.add(listener);
  return () => {
    pageListeners.delete(listener);
  };
}

export function useServicePausePageMounted(): boolean {
  return useSyncExternalStore(
    subscribePage,
    () => pageMounted > 0,
    () => false,
  );
}
