"use client";

import { useEffect, useRef } from "react";

import { getNotificationBadge } from "@/actions/notifications";
import { BADGE_SYNC_EVENT, setDeviceAppBadge } from "@/components/notifications/app-badge";
import { composeTabTitle } from "@/lib/notifications/b1-screen";
import type { DesktopSound } from "@/lib/notifications/native-settings";

/**
 * B1 대시보드 탭 제목 숫자(결정 ③, 문서 24b §4) — 「(3) Foldy」, 급한 알림이 오면 「(!) (3) Foldy」(탭을 다시 보면 「(!)」는 지운다).
 * - 숫자: `getNotificationBadge()`(안 읽은 수 + 내 「앱 아이콘 숫자」 · 「탭 제목 숫자」). 「숫자 끔」이면 0 — 아무것도 안 붙인다.
 * - 갱신: 처음 · 탭으로 돌아올 때 · 서비스 워커 `foldy-push` · `foldy-badge` 메시지 · 종 · 알림 화면의 읽음 · 지우기 뒤(`requestBadgeSync` 창 이벤트).
 * - 설치한 앱(PWA)이면 `navigator.setAppBadge` 도 같이(있을 때만).
 * - 열린 탭 소리(「열린 탭에서 소리」): 급한 것만 · 바로 이상 · 끔 — 짧은 두 음. 브라우저가 소리를 막으면(사용자가 한 번도 안 눌렀으면) 조용히 넘어간다.
 * 그리는 것이 없다 — 화면에는 아무것도 안 붙는다.
 */
export function AdminTabBadge() {
  const state = useRef<{ badge: number | null; enabled: boolean; appBadge: boolean; urgent: boolean; sound: DesktopSound }>({
    badge: null,
    enabled: true,
    appBadge: true,
    urgent: false,
    sound: "urgent",
  });

  useEffect(() => {
    let alive = true;
    const titleNode = () => document.querySelector("head > title");

    const apply = () => {
      const s = state.current;
      const next = composeTabTitle(document.title, { badge: s.badge, urgent: s.urgent, enabled: s.enabled });
      if (next !== document.title) document.title = next;
      if (typeof s.badge === "number") setDeviceAppBadge(s.appBadge ? s.badge : 0);
    };

    const refresh = async () => {
      try {
        const res = await getNotificationBadge();
        if (!alive || !res.ok) return;
        state.current = { ...state.current, badge: res.badge, enabled: res.badgeOn && res.tabBadge, appBadge: res.badgeOn, sound: asDesktopSound(res.desktopSound) };
        apply();
      } catch {
        // 못 읽으면 제목을 건드리지 않는다.
      }
    };

    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; level?: string; badge?: number | null } | null;
      if (!data || (data.type !== "foldy-push" && data.type !== "foldy-badge")) return;
      if (data.type === "foldy-push") {
        if (data.level === "urgent" && document.visibilityState !== "visible") state.current.urgent = true;
        if (document.visibilityState === "visible" && shouldChime(state.current.sound, data.level)) chime();
      }
      if (typeof data.badge === "number") {
        state.current.badge = data.badge;
        apply();
      } else {
        void refresh();
      }
    };

    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      state.current.urgent = false;
      void refresh();
    };

    // Next 가 화면을 옮길 때 <title> 을 새로 쓴다 — 숫자를 다시 붙인다(같으면 안 쓰므로 되풀이되지 않는다).
    const observer = new MutationObserver(() => apply());
    const watchTitle = () => {
      const node = titleNode();
      if (node) observer.observe(node, { childList: true, characterData: true, subtree: true });
    };
    watchTitle();
    const headObserver = new MutationObserver(() => {
      observer.disconnect();
      watchTitle();
      apply();
    });
    headObserver.observe(document.head, { childList: true });

    const onSync = () => void refresh();

    void refresh();
    navigator.serviceWorker?.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(BADGE_SYNC_EVENT, onSync);
    return () => {
      alive = false;
      observer.disconnect();
      headObserver.disconnect();
      navigator.serviceWorker?.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(BADGE_SYNC_EVENT, onSync);
      // 제목은 되돌리지 않는다 — 화면을 옮길 때마다 셸이 다시 붙어서 숫자가 깜빡이지 않게(다음 화면 제목은 Next 가 새로 쓴다).
    };
  }, []);

  return null;
}

function shouldChime(sound: DesktopSound, level: string | undefined): boolean {
  if (sound === "off") return false;
  if (sound === "urgent") return level === "urgent";
  return level === "urgent" || level === "immediate";
}

let audio: AudioContext | null = null;
function chime() {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    audio ??= new Ctor();
    if (audio.state === "suspended") void audio.resume().catch(() => {});
    const start = audio.currentTime;
    [880, 1318.5].forEach((freq, i) => {
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const t = start + i * 0.14;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      osc.connect(gain).connect(audio!.destination);
      osc.start(t);
      osc.stop(t + 0.34);
    });
  } catch {
    // 소리를 못 내면 넘어간다.
  }
}

function asDesktopSound(value: string): DesktopSound {
  return value === "off" || value === "immediate" ? value : "urgent";
}
