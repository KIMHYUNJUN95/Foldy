"use client";

/**
 * 직원 앱 동반 화면의 유라(설계 23a §7-29) — 떠 있는 유라는 **그리지 않는다.** 네이티브 화면(홈 · 근태 · 청소 · 메시지) 위의 유라는 앱이
 * 그리고, 이 조각은 두 가지만 한다.
 *
 * 1. 「그려도 되는가」를 앱에 알린다 — 웹과 같은 서버 한 장(`/api/yura/snapshot`의 `visible`) + 셸과 같은 세션 거름(`canView`) +
 *    이 기기의 「오늘은 숨기기」. 건수 · 손님 정보는 보내지 않는다(기다리는 손님이 있나 = 표정만).
 * 2. 앱의 유라를 누르면(`STAFF_APP_YURA_OPEN_EVENT`) 웹과 **같은 판**(`YuraFloatPanelSheet`)을 연다. 시트가 열리면 공용 감시가
 *    `modal` 신호를 보내 앱이 이 화면을 앞으로 올린다. 「유라에게 묻기」도 웹과 같은 채팅 화면이다.
 *
 * 숨겼다는 알림 · 「되돌리기」는 앱이 그린다 — 판이 닫히면 이 화면은 다시 뒤로 물러나 웹 토스트가 보이지 않는다.
 */

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useStaffApp } from "@/components/native/staff-app-bridge";
import { setYuraChatOwner, yuraChatOwnerKey } from "@/components/ai/yura-chat/yura-chat-owner";
import { selectYuraOpenFor, useYuraChatSession, yuraChatStore } from "@/components/ai/yura-chat/yura-chat-store";
import { yuraChatEntryVisible } from "@/components/ai/yura-float-model";
import {
  endOfLocalDay,
  initYuraFloatPrefs,
  setYuraFloatPrefs,
  showYuraAgain,
  useYuraFloatPrefs,
} from "@/components/ai/yura-float-store";
import { useYuraSnapshot, useYuraSnapshotSettled } from "@/components/ai/yura-snapshot";
import { STAFF_APP_YURA_OPEN_EVENT, STAFF_APP_YURA_SHOW_EVENT } from "@/lib/app-api/contract/web-bridge";
import type { Dictionary } from "@/lib/i18n";
import { postStaffWebMessage, sendStaffYura, staffPaneDocument, staffYuraPanel, staffYuraState, staffYuraVisible } from "@/lib/staff-app";

const loadLayer = () => import("@/components/ai/yura-float-layer");
const PanelSheet = dynamic(() => loadLayer().then((m) => m.YuraFloatPanelSheet), { ssr: false });
const YuraChatHost = dynamic(() => import("@/components/ai/yura-chat/yura-chat-host"), { ssr: false });

/** 앱이 알려 준 유라의 자리 — 판의 「처음 자리로」 · 「왼쪽 아래로」 줄을 고르는 데만 쓴다. */
type Spot = { moved: boolean; left: boolean };

function readSpot(event: Event): Spot {
  const detail: unknown = (event as CustomEvent).detail;
  const value = detail && typeof detail === "object" ? (detail as Record<string, unknown>) : {};
  return { moved: value.moved === true, left: value.left === true };
}

export function YuraFloatCompanion({
  userId,
  organizationId,
  copy,
  canView,
}: {
  userId: string;
  organizationId: string;
  copy: Dictionary["guestMessages"];
  /** 모바일 셸이 떠 있는 유라에 쓰는 것과 같은 세션 거름(`guest_messages.view`). 실제 판정은 서버 한 장. */
  canView: boolean;
}) {
  const enabled = useStaffApp();
  const owner = yuraChatOwnerKey(userId, organizationId);
  const snapshot = useYuraSnapshot(owner, enabled);
  const settled = useYuraSnapshotSettled(owner, enabled);
  const prefs = useYuraFloatPrefs();
  const chatOpen = useYuraChatSession(selectYuraOpenFor(owner));
  const [panel, setPanel] = useState<Spot | null>(null);

  useEffect(() => setYuraChatOwner(owner), [owner]);
  useEffect(() => {
    if (enabled) initYuraFloatPrefs(userId, "mobile");
  }, [enabled, userId]);

  const visible = staffYuraVisible({ enabled, canView, snapshot });
  const hidden = prefs.hidden;
  // null = 아직 모른다(한 장을 못 받았다 · 마지막 조회 실패) — 그동안은 앱이 가진 값을 건드리지 않는다.
  const state = staffYuraState({ enabled, canView, settled, snapshot, hidden });
  const known = state !== null;
  const shown = state?.visible ?? false;
  const alert = state?.alert ?? false;

  // 쉬다 깨어나면 같은 값이라도 다시 보낸다 — 그사이 앱 틀이 새로 붙었으면 앱은 아무것도 모른다. 저장된 숨김을 다시 읽는 것과 같은
  // 사건이라, 여기서는 표시만 하고 다시 읽은 값으로 아래에서 **한 번** 보낸다.
  const [wake, setWake] = useState(0);
  const sentWake = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    const doc = staffPaneDocument();
    const onWake = () => {
      if (doc.visibilityState === "visible") setWake((n) => n + 1);
    };
    doc.addEventListener("visibilitychange", onWake);
    return () => doc.removeEventListener("visibilitychange", onWake);
  }, [enabled]);

  // 바뀔 때마다 앱에 알린다(같은 값은 보내는 쪽이 거른다). 값을 알기 전에는 보내지 않는다 — 새로 읽힐 때 유라가 깜빡이지 않게.
  useEffect(() => {
    if (!known) return;
    sendStaffYura({ visible: shown, hidden, alert }, { force: sentWake.current !== wake });
    sentWake.current = wake;
  }, [alert, hidden, known, shown, wake]);

  // 보일 사람이면 판 조각을 미리 받아 둔다 — 처음 눌렀을 때 받느라 늦지 않게.
  useEffect(() => {
    if (visible) void loadLayer();
  }, [visible]);

  useEffect(() => {
    if (!enabled) return;
    const onOpen = (event: Event) => setPanel(readSpot(event));
    const onShow = () => showYuraAgain();
    window.addEventListener(STAFF_APP_YURA_OPEN_EVENT, onOpen);
    window.addEventListener(STAFF_APP_YURA_SHOW_EVENT, onShow);
    return () => {
      window.removeEventListener(STAFF_APP_YURA_OPEN_EVENT, onOpen);
      window.removeEventListener(STAFF_APP_YURA_SHOW_EVENT, onShow);
    };
  }, [enabled]);

  // 안 보이게 됐으면(권한 · AI 꺼짐 · 오늘 숨김) 열어 달라던 판도 비운다 — 다시 보이게 됐을 때 갑자기 열리지 않게.
  const open = staffYuraPanel(panel, { visible, hidden });
  if (open !== panel) setPanel(open);

  if (!visible || !snapshot) return null;
  const yura = copy.assist.yura;
  const moveTo = (spot: "corner" | "left") => {
    postStaffWebMessage({ v: 1, type: "yura-spot", spot });
    setPanel(spot === "corner" ? { moved: false, left: false } : { moved: true, left: true });
  };

  return (
    <>
      {open ? (
        <PanelSheet
          label={yura.float.panelLabel}
          onClose={() => setPanel(null)}
          copy={yura}
          awaiting={snapshot.awaiting}
          manage={false}
          messagesHref="/mobile/messages"
          atCorner={!open.moved}
          atLeftCorner={open.left}
          onResetHome={() => moveTo("corner")}
          onLeftCorner={() => moveTo("left")}
          onAsk={
            yuraChatEntryVisible(snapshot)
              ? () => {
                  setPanel(null);
                  yuraChatStore.open(owner, "yura");
                }
              : undefined
          }
          onHideToday={() => {
            setPanel(null);
            setYuraFloatPrefs({ hiddenUntil: endOfLocalDay() });
          }}
        />
      ) : null}
      {chatOpen ? <YuraChatHost surface="mobile" manage={snapshot.manage} onClose={() => yuraChatStore.close()} /> : null}
    </>
  );
}
