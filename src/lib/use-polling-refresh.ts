"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * 화면이 보이는 동안 일정 간격으로 `router.refresh()` — 그리고 탭 · 앱으로 돌아올 때 한 번 더.
 *
 * 급여 결재 · 지급 화면(PC `/admin/attendance` 급여 단계 · `/mobile/payroll`)이 쓴다(2026-12-02 급여 점검).
 * 급여 테이블(`payroll_rounds` · `payroll_payment_checks` 등)은 RLS SELECT 정책이 없고 서버(서비스 키)만 읽으므로
 * Supabase realtime 신호를 받을 수 없다 — 그래서 실시간 구독 대신 가벼운 폴링으로 다른 사람의 결재 · 체크를 따라간다.
 * 숨겨진 탭에서는 돌지 않는다(서버 렌더 낭비 방지).
 */
export function usePollingRefresh(enabled: boolean, intervalMs = 30_000) {
  const router = useRouter();
  useEffect(() => {
    if (!enabled) return;
    let last = Date.now();
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      last = Date.now();
      router.refresh();
    };
    const timer = setInterval(tick, intervalMs);
    const onVisible = () => {
      // 잠깐 다른 탭을 봤다 돌아온 거면(간격의 절반 안) 다시 읽지 않는다.
      if (document.visibilityState === "visible" && Date.now() - last > intervalMs / 2) tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, intervalMs, router]);
}
