"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { followNotificationTarget, unfollowNotificationTarget } from "@/actions/notification-settings";
import { getNotificationFollowId } from "@/actions/notifications";
import { useToastMotion } from "@/components/shell/use-toast-motion";
import { haptic } from "@/lib/haptics";
import type { FollowTarget } from "@/lib/notifications/catalog";
import "./notification-white.css";

export type FollowButtonCopy = {
  follow: string;
  following: string;
  undo: string;
  followFailed: string;
  unfollowToast: string;
  followToast: Record<FollowTarget, string>;
};

type Toast = { text: string; undo: boolean; key: number };

const TOAST_MS = 4000;

/**
 * 「따라가기」 버튼(N4, 4차 시안 10) — 수리 · 사람 상세 오른쪽 위. 누르면 「따라가는 중」, 토스트 「…바뀌면 알려 드려요 · 되돌리기」.
 * 서버가 확인한 뒤에만 바뀐 상태 · 성공 햅틱(낙관적으로 미리 바꾸지 않는다 — 버튼 글자가 되돌아가면 더 헷갈린다).
 * 따라갈 수 있는지(단계 · 카탈로그)는 서버가 판정해서 이 버튼을 그릴지 정한다 — 액션도 다시 판정한다.
 */
export function FollowButton({
  targetType,
  targetId,
  initialFollowId,
  copy,
  surface = "mobile",
}: {
  targetType: FollowTarget;
  targetId: string;
  initialFollowId: string | null;
  copy: FollowButtonCopy;
  surface?: "mobile" | "admin";
}) {
  const [followId, setFollowId] = useState<string | null>(initialFollowId);
  const [pending, startTransition] = useTransition();
  const [toast, setToast] = useState<Toast | null>(null);
  const following = Boolean(followId);
  // 토스트 타이머 — 새 토스트가 뜨거나 화면을 떠나면(언마운트) 지운다.
  const toastTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  function show(text: string, undo: boolean) {
    const key = Date.now();
    setToast({ text, undo, key });
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      toastTimer.current = null;
      setToast((t) => (t?.key === key ? null : t));
    }, TOAST_MS);
  }

  function follow() {
    startTransition(async () => {
      const result = await followNotificationTarget({ targetType, targetId, eventKey: null }).catch(() => null);
      if (!result?.ok) {
        haptic("error");
        show(copy.followFailed, false);
        return;
      }
      const read = await getNotificationFollowId({ targetType, targetId }).catch(() => null);
      // id 를 못 읽어도 따라가기는 된 상태 — 되돌리기만 못 한다(다음에 화면을 열면 서버가 id 를 준다).
      setFollowId(read?.ok && read.id ? read.id : "pending");
      haptic("success");
      show(copy.followToast[targetType], Boolean(read?.ok && read.id));
    });
  }

  function unfollow() {
    const id = followId;
    if (!id || id === "pending") return;
    startTransition(async () => {
      const result = await unfollowNotificationTarget(id).catch(() => null);
      if (!result?.ok) {
        haptic("error");
        show(copy.followFailed, false);
        return;
      }
      setFollowId(null);
      haptic("light");
      show(copy.unfollowToast, false);
    });
  }

  return (
    <>
      <button
        aria-pressed={following}
        className="nfw-follow"
        data-on={following ? "" : undefined}
        disabled={pending || followId === "pending"}
        onClick={following ? unfollow : follow}
        type="button"
      >
        {pending ? <span aria-hidden="true" className="nfw-follow__spin" /> : null}
        {following ? copy.following : copy.follow}
      </button>
      {toast ? (
        <FollowToast
          key={toast.key}
          onDismiss={() => setToast(null)}
          onUndo={
            toast.undo
              ? () => {
                  setToast(null);
                  unfollow();
                }
              : null
          }
          surface={surface}
          text={toast.text}
          undoLabel={copy.undo}
        />
      ) : null}
    </>
  );
}

function FollowToast({
  text,
  undoLabel,
  onUndo,
  onDismiss,
  surface,
}: {
  text: string;
  undoLabel: string;
  onUndo: (() => void) | null;
  onDismiss: () => void;
  surface: "mobile" | "admin";
}) {
  const ref = useToastMotion<HTMLDivElement>(onDismiss);
  return (
    <div aria-live="polite" className="nfw-ftoast" data-surface={surface} ref={ref} role="status">
      <span>{text}</span>
      {onUndo ? (
        <button className="nfw-ftoast__act" onClick={onUndo} type="button">
          {undoLabel}
        </button>
      ) : null}
    </div>
  );
}
