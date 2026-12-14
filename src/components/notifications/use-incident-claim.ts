"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { getNotificationIncident } from "@/actions/notifications";
import { acknowledgeNotificationIncident } from "@/actions/notification-settings";
import { haptic } from "@/lib/haptics";
import {
  canClaim,
  incidentClaimReducer,
  incidentRemainingMs,
  initialClaimState,
  type IncidentSnapshot,
} from "@/lib/notifications/urgent";

/**
 * 급한 알림 하나의 「내가 맡을게요」 상태(N4) — 모바일 시트 · 대시보드 줄 · PC 토스트가 같이 쓴다.
 *
 * - 열릴 때 한 번 서버에서 지금 상태를 다시 읽는다(목록을 그린 뒤 누가 맡았을 수 있다).
 * - 맡기: 확인 전에는 `pending`(도는 표시만), 서버가 맡음을 확인하면 `done` + 성공 햅틱. 다른 사람이 먼저 맡았으면
 *   (`acknowledged: false`) 다시 읽어 「OO님이 맡음」. 실패면 버튼 그대로 + 한 줄.
 * - 부르는 곳이 새 상태를 넘기면(PC 토스트 — 종이 다시 읽음) 그 값으로 맞춘다. 다른 사람이 맡으면 「OO님이 맡음」.
 * - 남은 시간은 1초마다 다시 센다(열린 사건 · 다음 단계가 있을 때만). 0 이 되면 5초 뒤, 그 뒤 25초마다 최대
 *   `EXPIRED_REFRESH_MAX` 번 다시 읽어 넘어간 상태를 보여 준다(크론이 늦어도 「곧 넘어가요」에 멈추지 않게).
 */
const EXPIRED_REFRESH_FIRST_MS = 5000;
const EXPIRED_REFRESH_EVERY_MS = 25_000;
const EXPIRED_REFRESH_MAX = 4;

export function useIncidentClaim(initial: IncidentSnapshot | null, viewerName: string, options?: { refreshOnMount?: boolean }) {
  const [state, dispatch] = useReducer(incidentClaimReducer, initial, initialClaimState);
  const [now, setNow] = useState(() => Date.now());
  const incidentId = initial?.incidentId ?? null;
  const refreshOnMount = options?.refreshOnMount ?? true;

  const refresh = useCallback(async () => {
    if (!incidentId) return;
    const result = await getNotificationIncident(incidentId);
    if (result.ok) dispatch({ type: "sync", snapshot: result.snapshot });
  }, [incidentId]);

  // 부르는 곳이 새 상태를 넘겼다(외부 값과 맞추기). 처음 값은 이미 reducer 에 들어 있다.
  const lastInitial = useRef(initial);
  useEffect(() => {
    if (lastInitial.current === initial) return;
    lastInitial.current = initial;
    if (initial && initial.incidentId === incidentId) dispatch({ type: "sync", snapshot: initial });
  }, [initial, incidentId]);

  useEffect(() => {
    if (!refreshOnMount) return;
    // 서버 값으로 맞추기 — 외부 시스템(서버)과의 동기화라 effect 가 맞다.
    void refresh();
  }, [refresh, refreshOnMount]);

  const remaining = state.snapshot ? incidentRemainingMs(state.snapshot, now) : null;
  const ticking = remaining != null;
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  const expired = remaining === 0;
  useEffect(() => {
    if (!expired) return;
    // 넘길 시각이 지났다 — 엔진이 다음 단계로 넘겼는지 다시 읽는다(크론 1분 간격). 넘어가면 남은 시간이 다시 생겨 멈춘다.
    let cancelled = false;
    let tries = 0;
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(
        async () => {
          tries += 1;
          await refresh().catch(() => undefined);
          if (!cancelled && tries < EXPIRED_REFRESH_MAX) schedule();
        },
        tries === 0 ? EXPIRED_REFRESH_FIRST_MS : EXPIRED_REFRESH_EVERY_MS,
      );
    };
    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [expired, refresh]);

  const claim = useCallback(async () => {
    const snapshot = state.snapshot;
    if (!snapshot || !canClaim(state)) return;
    dispatch({ type: "claim_start" });
    try {
      const result = await acknowledgeNotificationIncident(snapshot.incidentKey);
      if (!result.ok) {
        dispatch({ type: "claim_fail", errorKey: result.errorKey });
        haptic("error");
        return;
      }
      if (result.acknowledged) {
        dispatch({ type: "claim_ok", myName: viewerName, at: new Date().toISOString() });
        haptic("success");
        return;
      }
      // 다른 사람이 먼저 맡았다 — 지금 상태를 다시 읽는다(실패 줄 대신 「OO님이 맡음」).
      const fresh = await getNotificationIncident(snapshot.incidentId);
      if (fresh.ok) dispatch({ type: "sync", snapshot: fresh.snapshot });
      else dispatch({ type: "claim_fail", errorKey: "failed" });
    } catch {
      dispatch({ type: "claim_fail", errorKey: "failed" });
    }
  }, [state, viewerName]);

  return { state, remaining, claim, refresh };
}
