"use client";

/**
 * 떠 있는 유라 진입 — 셸마다 한 번(모바일 = MobileShell, 대시보드 = AdminShell). docs/product/16-mobile-navigation.md 「떠 있는 유라」.
 * 셸 번들에는 이 얇은 진입만 들어간다: 서버 한 장(`/api/yura/snapshot`)이 보이라고 할 때만 그림 · 본체(`yura-float-layer`)를 불러온다.
 * 스태프(`canView` 거짓)는 서버에 묻지도, 본체를 받지도 않는다. 칸(iframe — 태블릿 분할 · PC 모바일 보기) 안에서는 그리지 않는다.
 */

import { useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import type { YuraSurface } from "@/components/ai/yura-float-model";
import { useYuraSnapshot } from "@/components/ai/yura-snapshot";
import type { Dictionary } from "@/lib/i18n";

const YuraFloatLayer = dynamic(() => import("@/components/ai/yura-float-layer").then((m) => m.YuraFloatLayer), {
  ssr: false,
});

const noop = () => () => {};
const useTopWindow = () => useSyncExternalStore(noop, () => window.self === window.top, () => false);

export function YuraFloat({
  surface,
  userId,
  organizationId,
  copy,
  canView,
}: {
  surface: YuraSurface;
  userId: string;
  organizationId: string;
  /** 손님 메시지 문구 전체 — 유라 글(`assist.yura`)과 기다린 시간 글을 같이 쓴다. */
  copy: Dictionary["guestMessages"];
  /** 셸이 세션으로 먼저 거르는 값. 실제 판정은 서버 한 장. */
  canView: boolean;
}) {
  const top = useTopWindow();
  const owner = `${userId}:${organizationId}`;
  const snapshot = useYuraSnapshot(owner, canView && top);
  if (!snapshot?.visible) return null;
  return <YuraFloatLayer surface={surface} userId={userId} owner={owner} gm={copy} snapshot={snapshot} />;
}
