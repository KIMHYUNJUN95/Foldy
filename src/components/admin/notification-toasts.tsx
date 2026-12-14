"use client";

import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  NORMAL_TOAST_MS,
  TAKEN_TOAST_MS,
  isUrgentToast,
  rendersAsUrgentToast,
  type AdminToastItem,
} from "@/lib/notifications/admin-toasts";
import { useIncidentClaim } from "@/components/notifications/use-incident-claim";
import { stepLabel, type UrgentCopy } from "@/components/notifications/urgent-incident-sheet";
import { adminNotificationsInlineHref, type AdminNotificationView } from "@/lib/notifications/admin-views";
import { fillTemplate as fill, formatCountdown, incidentDetailSteps, type IncidentSnapshot } from "@/lib/notifications/urgent";

/**
 * PC 토스트(N4, 4차 시안 8) — 종이 실시간 신호로 다시 읽었을 때 **새로 생긴 안 읽은 알림**만 오른쪽 아래에 띄운다.
 *
 * - 일반: 5초 뒤 사라짐(`role="status"`, polite). 누르면 그 알림을 대시보드 안에서 연다.
 * - 긴급(열린 사건): 누를 때까지 남음(`role="alert"`). 「내가 맡을게요」 · 「자세히」 + 아래 남은 시간. 맡으면(나든 다른 사람이든)
 *   초록 줄 「OO님이 맡음 · 2초 뒤 사라져요」로 바뀌고 2초 뒤 사라진다. 다른 사람이 맡은 건 종이 다시 읽은 사건 상태로 안다
 *   (`syncToastIncidents` → `snapshot` prop). 내가 누르는 사이 먼저 맡았으면 「OO님이 먼저 맡았어요」. 긴급이 떠 있으면 일반 토스트는 흐리게.
 * - 쌓임: 아래에서 위로(새 것이 아래), 오른쪽에서 16px · 0.18s 들어온다. 움직임 줄이기면 투명도만.
 * - 대시보드 안에서만 연다 — 모바일 화면 링크 없음(N2.5).
 */
export function AdminNotificationToasts({
  items,
  copy,
  urgentLabel,
  viewerName,
  onDismiss,
}: {
  items: readonly AdminToastItem[];
  copy: UrgentCopy;
  urgentLabel: string;
  viewerName: string;
  onDismiss: (id: string) => void;
}) {
  const hasUrgent = items.some(isUrgentToast);
  // 화면 맨 위 층(body)에 그린다 — 머리 줄의 흐림(backdrop-filter) 안에서는 `position: fixed` 가 머리 줄 기준이 된다.
  const onClient = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  if (!onClient) return null;
  return createPortal(
    <div aria-label={copy.toastRegion} className="nfw-tsts" role="region">
      {items.map((item) =>
        rendersAsUrgentToast(item) && item.snapshot ? (
          <UrgentToast
            copy={copy}
            key={item.view.id}
            onDismiss={() => onDismiss(item.view.id)}
            snapshot={item.snapshot}
            urgentLabel={urgentLabel}
            view={item.view}
            viewerName={viewerName}
          />
        ) : (
          <NormalToast
            copy={copy}
            dim={hasUrgent}
            key={item.view.id}
            onDismiss={() => onDismiss(item.view.id)}
            view={item.view}
          />
        ),
      )}
    </div>,
    document.body,
  );
}

const noopSubscribe = () => () => {};

/** 부모가 매번 새 함수를 넘겨도 타이머가 다시 시작되지 않게 — 마지막 함수만 기억한다. */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

function DismissButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button aria-label={label} className="nfw-tst__x" onClick={onClick} type="button">
      <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 24 24" width="14">
        <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeLinecap="round" strokeWidth="2.2" />
      </svg>
    </button>
  );
}

function NormalToast({
  view,
  copy,
  dim,
  onDismiss,
}: {
  view: AdminNotificationView;
  copy: UrgentCopy;
  dim: boolean;
  onDismiss: () => void;
}) {
  const router = useRouter();
  const hovering = useRef(false);
  const dismissRef = useLatest(onDismiss);
  // 5초 뒤 사라짐 — 마우스가 올라가 있으면 기다린다(읽는 중에 사라지지 않게).
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!hovering.current) dismissRef.current();
    }, NORMAL_TOAST_MS);
    return () => window.clearInterval(timer);
  }, [dismissRef]);
  const href = view.href || adminNotificationsInlineHref(view.id);
  return (
    <div
      className="nfw-tst"
      data-dim={dim ? "" : undefined}
      onMouseEnter={() => {
        hovering.current = true;
      }}
      onMouseLeave={() => {
        hovering.current = false;
      }}
      role="status"
    >
      <button
        className="nfw-tst__body"
        onClick={() => {
          onDismiss();
          router.push(href);
        }}
        type="button"
      >
        <span className="nfw-tst__l1">
          <span className="nfw-tst__t">{view.title}</span>
          <time>{view.time}</time>
        </span>
        {view.object ? <span className="nfw-tst__o">{view.object}</span> : null}
      </button>
      <DismissButton label={copy.toastDismiss} onClick={onDismiss} />
    </div>
  );
}

function UrgentToast({
  view,
  snapshot,
  copy,
  urgentLabel,
  viewerName,
  onDismiss,
}: {
  view: AdminNotificationView;
  snapshot: IncidentSnapshot;
  copy: UrgentCopy;
  urgentLabel: string;
  viewerName: string;
  onDismiss: () => void;
}) {
  const router = useRouter();
  const { state, remaining, claim } = useIncidentClaim(snapshot, viewerName, {
    refreshOnMount: false,
  });
  const snap = state.snapshot ?? snapshot;
  const settled = snap.status !== "open";
  const pending = state.claim === "pending";
  const dismissRef = useLatest(onDismiss);

  // 맡음 · 해결됨 — 2초 보여 주고 사라진다.
  useEffect(() => {
    if (!settled) return;
    const timer = window.setTimeout(() => dismissRef.current(), TAKEN_TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [settled, dismissRef]);

  const steps = incidentDetailSteps(snap);
  const settledText =
    snap.status === "taken"
      ? snap.takenByMe
        ? copy.toastMeGone
        : !snap.takenByName
          ? copy.takenSomeone
          : state.claim === "lost"
            ? fill(copy.claimTakenOther, { name: snap.takenByName })
            : fill(copy.toastGone, { name: snap.takenByName })
      : copy.resolved;

  return (
    <div className="nfw-tst" data-urgent="">
      <div className="nfw-tst__in">
        {/* 읽어 주는 곳은 「무슨 일인지」만 — 1초마다 바뀌는 남은 시간은 넣지 않는다(매초 다시 읽힘). */}
        <div role="alert">
          <span className="nfw-tst__l1">
            <span className="nfw-urg">
              <span aria-hidden="true" className="nfw-urg__dot" />
              {urgentLabel}
            </span>
            <span className="nfw-tst__t">{view.title}</span>
            <time>{view.time}</time>
          </span>
          {view.object ? <span className="nfw-tst__w">{view.object}</span> : null}
        </div>
        {settled ? (
          <p className="nfw-tst__ok" role="status">
            <svg aria-hidden="true" fill="none" height="16" viewBox="0 0 24 24" width="16">
              <path d="M20 6 9 17l-5-5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.4" />
            </svg>
            {settledText}
          </p>
        ) : (
          <>
            <div className="nfw-tst__a">
              <button
                aria-busy={pending || undefined}
                className="nfw-tst__claim"
                disabled={pending}
                onClick={() => void claim()}
                type="button"
              >
                {pending ? <span aria-hidden="true" className="nfw-follow__spin" /> : null}
                {pending ? copy.claiming : copy.claim}
              </button>
              <button
                className="nfw-tst__more"
                onClick={() => {
                  onDismiss();
                  router.push(adminNotificationsInlineHref(view.id));
                }}
                type="button"
              >
                {copy.details}
              </button>
            </div>
            {state.claim === "failed" ? <p className="nfw-tst__err">{copy.claimFailed}</p> : null}
            {steps.next ? (
              <p className="nfw-tst__nx">
                {remaining != null && remaining > 0
                  ? fill(copy.countdown, {
                      who: stepLabel(copy, steps.next),
                      time: formatCountdown(remaining),
                    })
                  : fill(copy.countdownSoon, {
                      who: stepLabel(copy, steps.next),
                    })}
              </p>
            ) : null}
          </>
        )}
      </div>
      {settled ? null : <DismissButton label={copy.toastDismiss} onClick={onDismiss} />}
    </div>
  );
}
