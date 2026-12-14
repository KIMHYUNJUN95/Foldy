"use client";

/**
 * 「유라 다시 보기」 — 오늘 숨긴 유라를 바로 다시 띄운다(모바일 = 셸 왼쪽 메뉴 줄, 대시보드 = 사이드바 줄).
 * 보이는 조건: 유라를 볼 수 있는 사람(canView) + 서버 한 장이 보이라고 함 + 오늘 숨김. 그림(yura-art)은 불러오지 않는다.
 */

import { useEffect } from "react";
import type { YuraSurface } from "@/components/ai/yura-float-model";
import { initYuraFloatPrefs, setYuraFloatPrefs, useYuraFloatPrefs } from "@/components/ai/yura-float-store";
import { useYuraSnapshotPeek } from "@/components/ai/yura-snapshot";

export function useYuraRestore(surface: YuraSurface, userId: string, organizationId: string, canView: boolean) {
  const snapshot = useYuraSnapshotPeek(`${userId}:${organizationId}`, canView);
  const prefs = useYuraFloatPrefs();
  useEffect(() => {
    if (canView) initYuraFloatPrefs(userId, surface);
  }, [canView, userId, surface]);
  return {
    visible: canView && Boolean(snapshot?.visible) && prefs.hidden,
    restore: () => setYuraFloatPrefs({ hiddenUntil: 0 }),
  };
}
