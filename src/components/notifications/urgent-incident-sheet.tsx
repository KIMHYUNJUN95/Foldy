"use client";

import { useId, useState } from "react";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { useIncidentClaim } from "@/components/notifications/use-incident-claim";
import type { NotificationView } from "@/lib/notifications/grouping";
import {
  fillTemplate as fill,
  formatCountdown,
  formatIncidentClock,
  incidentDetailSteps,
  incidentPhase,
  type IncidentSnapshot,
  type IncidentStepKey,
} from "@/lib/notifications/urgent";
import type { Dictionary } from "@/lib/i18n";
import "./notification-white.css";

export type UrgentCopy = Dictionary["mobile"]["notifications"]["w"]["n4"];

export function stepLabel(copy: UrgentCopy, key: IncidentStepKey): string {
  return key === "onShift" ? copy.stepOnShift : key === "everyone" ? copy.stepEveryone : copy.stepAdmins;
}

/** 「넘어감」 줄 · 「지금 받은 사람」 — 1명이면 단수 글(en 「1 person」). */
export function escalatedText(copy: UrgentCopy, who: string, n: number): string {
  return fill(n === 1 ? copy.escalatedOne : copy.escalated, { who, n });
}
export function receivedNowText(copy: UrgentCopy, who: string, n: number): string {
  return fill(n === 1 ? copy.detailNowValueOne : copy.detailNowValue, { who, n });
}

/** 맡은 줄 — 나 · 먼저 맡은 다른 사람(내가 누르는 사이) · 이름 있는 사람 · 이름 모름. */
function takenText(copy: UrgentCopy, snap: IncidentSnapshot, lost: boolean, timeZone: string): string {
  const time = formatIncidentClock(snap.takenAt, timeZone);
  if (snap.takenByMe) return time ? fill(copy.takenMeLine, { time }) : copy.takenByMe;
  if (!snap.takenByName) return time ? fill(copy.takenSomeoneLine, { time }) : copy.takenSomeone;
  if (lost) return fill(copy.claimTakenOther, { name: snap.takenByName });
  return time ? fill(copy.takenLine, { name: snap.takenByName, time }) : fill(copy.takenBy, { name: snap.takenByName });
}

/**
 * 급한 알림 시트(N4, 4차 시안 6) — 공용 `BottomSheet`(폰 · 폴드 아래 시트, 태블릿 가운데 카드, X 없음).
 * 순서: 무슨 일인지 → 큰 「내가 맡을게요」 → 작게 「아무도 안 맡으면 7:42 뒤 OO에게 가요」. 「자세히 보기」를 펼치면 지금 받은 단계 · 다음 · 그다음.
 * 맡으면 체크 그리기 + 「OO님이 맡음 · 15:42 / 다른 사람에게 가던 알림은 멈췄어요」 + 여는 곳. 「30분 뒤 다시 알려요」는 엔진에 없어 뺐다.
 */
export function UrgentIncidentSheet({
  view,
  snapshot,
  viewerName,
  copy,
  timeZone,
  onClose,
  onOpenTarget,
  onStale,
}: {
  view: NotificationView;
  snapshot: IncidentSnapshot;
  viewerName: string;
  copy: UrgentCopy;
  /** 회사 시간대(`organizations.timezone`) — 맡은 시각 「15:42」를 이 시간대로 그린다. */
  timeZone: string;
  onClose: () => void;
  onOpenTarget: ((href: string) => void) | null;
  /** 닫을 때 사건 상태가 처음 받은 것과 달라졌으면(맡음 · 끝남) 부른다 — 목록 줄의 「아직 아무도 안 맡음」을 새로 읽게. */
  onStale?: (latest: IncidentSnapshot) => void;
}) {
  const { state, remaining, claim } = useIncidentClaim(snapshot, viewerName);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const titleId = useId();
  const detailId = useId();
  const snap = state.snapshot ?? snapshot;
  const phase = incidentPhase(snap);
  const steps = incidentDetailSteps(snap);
  const pending = state.claim === "pending";
  const justClaimed = state.claim === "done";

  return (
    <BottomSheet
      ariaLabelledBy={titleId}
      dismissDisabled={pending}
      onClose={() => {
        onClose();
        if (snap.status !== snapshot.status) onStale?.(snap);
      }}
    >
      {({ close }) => (
        <div className="nfu" data-phase={phase}>
          <p className="nfu-tag">
            <span aria-hidden="true" className="nfw-urg__dot" />
            {copy.urgent}
          </p>
          <h2 className="nfu-t" id={titleId}>
            {view.title}
          </h2>
          {view.object ? <p className="nfu-o">{view.object}</p> : null}

          {phase === "taken" ? (
            <div className="nfu-done" role="status">
              <span aria-hidden="true" className="nfu-check" data-draw={justClaimed ? "" : undefined}>
                <svg fill="none" height="22" viewBox="0 0 24 24" width="22">
                  <path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.6" />
                </svg>
              </span>
              <div>
                <b>{takenText(copy, snap, state.claim === "lost", timeZone)}</b>
                <span>{copy.stopped}</span>
              </div>
            </div>
          ) : phase === "closed" ? (
            <p className="nfu-note" role="status">
              {copy.resolvedBody}
            </p>
          ) : (
            <>
              {phase === "escalated" ? (
                <p className="nfu-note">
                  {escalatedText(copy, stepLabel(copy, steps.now), snap.receivedNow)}
                </p>
              ) : null}
              <button
                aria-busy={pending || undefined}
                className="nfu-claim"
                disabled={pending}
                onClick={() => void claim()}
                type="button"
              >
                {pending ? <span aria-hidden="true" className="nfu-spin" /> : null}
                {pending ? copy.claiming : copy.claim}
              </button>
              {state.claim === "failed" ? (
                <p className="nfu-err" role="alert">
                  {copy.claimFailed}
                </p>
              ) : null}
              {remaining != null && steps.next ? (
                <p className="nfu-count">
                  {remaining > 0
                    ? fill(copy.countdown, { who: stepLabel(copy, steps.next), time: formatCountdown(remaining) })
                    : fill(copy.countdownSoon, { who: stepLabel(copy, steps.next) })}
                </p>
              ) : null}
            </>
          )}

          {phase === "taken" && view.href && onOpenTarget ? (
            <button
              className="nfu-open"
              onClick={() => {
                onOpenTarget(view.href as string);
                close();
              }}
              type="button"
            >
              {view.source ? fill(copy.openTargetNamed, { name: view.source }) : copy.openTarget}
            </button>
          ) : null}

          {phase === "open" || phase === "escalated" ? (
            <div className="nfu-more">
              <button
                aria-controls={detailId}
                aria-expanded={detailsOpen}
                className="nfu-more__btn"
                onClick={() => setDetailsOpen((open) => !open)}
                type="button"
              >
                {copy.details}
                <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 24 24" width="14">
                  <path d="M9 6l6 6-6 6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" />
                </svg>
              </button>
              <dl className="nfu-dl" data-open={detailsOpen ? "" : undefined} hidden={!detailsOpen} id={detailId}>
                <div>
                  <dt>{copy.detailNow}</dt>
                  <dd>{receivedNowText(copy, stepLabel(copy, steps.now), snap.receivedNow)}</dd>
                </div>
                <div>
                  <dt>{copy.detailNext}</dt>
                  <dd>{steps.next ? stepLabel(copy, steps.next) : copy.detailNone}</dd>
                </div>
                <div>
                  <dt>{copy.detailAfter}</dt>
                  <dd>{steps.after ? stepLabel(copy, steps.after) : copy.detailNone}</dd>
                </div>
              </dl>
            </div>
          ) : null}
        </div>
      )}
    </BottomSheet>
  );
}
