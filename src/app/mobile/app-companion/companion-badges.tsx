"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useStaffApp } from "@/components/native/staff-app-bridge";
import { useSession } from "@/components/providers/session-provider";
import { mergeSectionBadges } from "@/config/navigation";
import { createResumeLiveScheduler } from "@/lib/resume-live-refresh";
import { createStaffBadgeCourier, refreshStaffBadgesOnWake, staffPaneDocument } from "@/lib/staff-app";

/** 모바일 셸이 앱에 보내던 배지 신호(mobile-shell.tsx `withDrawerBadges` 와 같은 값). 그리는 것 없음. */
export function CompanionBadges({ badges }: { badges: Partial<Record<string, number>> }) {
  const enabled = useStaffApp();
  const { session } = useSession();
  const router = useRouter();
  const [courier] = useState(() => createStaffBadgeCourier());

  // 그릴 때마다 건넨다 — 같은 값은 보내는 쪽이 거른다. `badges` 는 서버에서 새로 읽을 때마다 새 객체다.
  useEffect(() => {
    if (!enabled || !session) return;
    courier.offer(badges, `${session.user.id}:${session.organization?.id ?? ""}`, {
      ...mergeSectionBadges(badges, session),
      messages: badges.messages,
      complaints: badges.complaints,
    });
  });

  useEffect(() => {
    if (enabled) return refreshStaffBadgesOnWake(staffPaneDocument(), createResumeLiveScheduler(router), courier);
  }, [courier, enabled, router]);
  return null;
}
