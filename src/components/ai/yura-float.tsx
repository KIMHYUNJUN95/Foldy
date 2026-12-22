"use client";

/**
 * 떠 있는 유라 진입 — 셸마다 한 번(모바일 = MobileShell, 대시보드 = AdminShell). docs/product/16-mobile-navigation.md 「떠 있는 유라」.
 * 셸 번들에는 이 얇은 진입만 들어간다: 서버 한 장(`/api/yura/snapshot`)이 보이라고 할 때만 그림 · 본체(`yura-float-layer`)를 불러온다.
 * 한 장은 로그인한 누구나 묻는다(Y4b) — 스태프는 유라는 안 보이지만 회사 AI 가 켜져 있으면 물을 수 있어서(`chat`), 그때는 본체 없이
 * 채팅만 붙이는 작은 조각(`yura-chat-only`)을 받는다. 칸(iframe — 태블릿 분할 · PC 모바일 보기) 안에서는 묻지도 그리지도 않는다.
 */

import { useEffect, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import type { YuraSurface } from "@/components/ai/yura-float-model";
import { setYuraChatOwner, yuraChatOwnerKey } from "@/components/ai/yura-chat/yura-chat-owner";
import { useYuraSnapshot } from "@/components/ai/yura-snapshot";
import type { Dictionary } from "@/lib/i18n";

const YuraFloatLayer = dynamic(() => import("@/components/ai/yura-float-layer").then((m) => m.YuraFloatLayer), {
  ssr: false,
});

const YuraChatOnly = dynamic(() => import("@/components/ai/yura-chat/yura-chat-only").then((m) => m.YuraChatOnly), {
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
  /** 셸이 세션으로 먼저 거르는 값(떠 있는 유라만). 실제 판정은 서버 한 장 — 「유라에게 묻기」(`chat`)는 이 값과 상관없다. */
  canView: boolean;
}) {
  const top = useTopWindow();
  const owner = yuraChatOwnerKey(userId, organizationId);
  const snapshot = useYuraSnapshot(owner, top);
  // 사람 · 회사가 바뀌면 「유라에게 묻기」의 지난 사람 것(열림 · 대화 · 쓰던 글 · 흐르던 답)을 그 순간 버린다 — 유라가 안 보이는
  // 사람으로 바뀌어도 알린다(A → B → A 로 돌아왔을 때 저절로 열리지 않게).
  useEffect(() => setYuraChatOwner(owner), [owner]);
  if (!snapshot) return null;
  if (canView && snapshot.visible) {
    return <YuraFloatLayer surface={surface} userId={userId} owner={owner} gm={copy} snapshot={snapshot} />;
  }
  // 유라는 안 보이지만 물을 수 있는 사람 — 메뉴 줄(「유라에게 묻기」)로 여는 채팅만 붙인다. 물을 수 없게 되면 서버 한 장이 채팅을 닫는다.
  return snapshot.chat ? <YuraChatOnly surface={surface} owner={owner} manage={snapshot.manage} /> : null;
}
