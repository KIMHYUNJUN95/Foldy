"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { unfollowNotificationTarget } from "@/actions/notification-settings";
import { haptic } from "@/lib/haptics";
import type { FollowView } from "@/lib/notifications/follow-views";
import type { UrgentCopy } from "@/components/notifications/urgent-incident-sheet";
import "./notification-white.css";

const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.split(`{${key}}`).join(String(value)), template);

const COLLAPSE_MS = 280;

/**
 * 「따라가는 것」 목록(N4, 4차 시안 10) — 모바일 알림 화면 탭 · 대시보드 알림 화면 탭이 같이 쓴다.
 * 줄 = 이름 · 종류 · 언제 알려 주는지 + 「그만」. 그만은 줄이 접히며 빠지고(`.row-collapse`), 서버가 실패하면 다시 펴진다.
 */
export function FollowingList({ follows, copy }: { follows: FollowView[]; copy: UrgentCopy }) {
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState("");
  const [, startTransition] = useTransition();
  const rows = follows.filter((row) => !removed.has(row.id));

  function stop(row: FollowView) {
    setError("");
    setLeaving((prev) => new Set(prev).add(row.id));
    haptic("light");
    startTransition(async () => {
      const result = await unfollowNotificationTarget(row.id).catch(() => ({ ok: false as const }));
      if (!result.ok) {
        setLeaving((prev) => {
          const next = new Set(prev);
          next.delete(row.id);
          return next;
        });
        setError(copy.followFailed);
        haptic("error");
        return;
      }
      window.setTimeout(() => setRemoved((prev) => new Set(prev).add(row.id)), COLLAPSE_MS);
    });
  }

  return (
    <>
      <p className="nfw-intro">
        <b>{copy.introQ}</b>
        {copy.followIntroA}
      </p>
      {error ? (
        <p className="nfw-msg" role="alert">
          {error}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <div className="nfw-empty">
          <b>{copy.followEmpty}</b>
          <span>{copy.followEmptyBody}</span>
        </div>
      ) : (
        <ul className="nfw-fl" role="list">
          {rows.map((row) => {
            const name = row.name ?? copy.followMissing;
            const when = fill(copy.followWhen[row.targetType], { name });
            const meta = [copy.followType[row.targetType], row.detail].filter(Boolean).join(" · ");
            const body = (
              <>
                <b>{name}</b>
                <span>{when}</span>
                <small>{meta}</small>
              </>
            );
            return (
              <li className="row-collapse" data-leaving={leaving.has(row.id) ? "" : undefined} key={row.id}>
                <div className="nfw-fl__row">
                  {row.href ? (
                    <Link className="nfw-fl__tx" href={row.href}>
                      {body}
                    </Link>
                  ) : (
                    <div className="nfw-fl__tx">{body}</div>
                  )}
                  <button
                    aria-label={fill(copy.stopAria, { name })}
                    className="nfw-fl__stop"
                    disabled={leaving.has(row.id)}
                    onClick={() => stop(row)}
                    type="button"
                  >
                    {copy.stop}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
