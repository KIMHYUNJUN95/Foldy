"use client";

import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import {
  STAFF_APP_CALL_ATTR,
  STAFF_APP_DARK_ATTR,
  STAFF_APP_OVERLAY_SELECTOR,
  STAFF_APP_PANE_MODAL_ATTR,
  postStaffWebMessage,
  reportStaffPaneModal,
  sendStaffBadges,
  sendStaffModal,
  staffChromeMessage,
  staffModalRole,
  staffOverlayState,
} from "@/lib/staff-app";

/**
 * 직원 앱(React Native) 안인가 — 서버가 요청의 UA(`FoldyStaff/x.y.z`)로 정해 내려 준다(`src/app/layout.tsx`).
 * 서버 그림과 첫 클라이언트 그림이 같은 값을 보므로 웹 탭 바가 잠깐 보였다 사라지지 않고 하이드레이션도 어긋나지 않는다.
 * 화면 모양에만 쓴다 — 권한 · 로그인 판정에 쓰지 않는다.
 */
const StaffAppContext = createContext(false);

export function StaffAppProvider({ value, children }: { value: boolean; children: ReactNode }) {
  return (
    <StaffAppContext.Provider value={value}>
      {value ? <StaffModalWatcher /> : null}
      {children}
    </StaffAppContext.Provider>
  );
}

export function useStaffApp(): boolean {
  return useContext(StaffAppContext);
}

/**
 * 「지금 화면이 하단 탭 화면인가」를 앱에 알린다 — 화면이 바뀔 때마다(셸이 새로 붙거나 주소 · 판정이 바뀔 때).
 * 앱 표시가 없거나 받을 앱이 없으면 아무것도 하지 않는다.
 */
export function useStaffChromeSignal(enabled: boolean, hideBottomNav: boolean, pathname: string) {
  useEffect(() => {
    if (!enabled) return;
    postStaffWebMessage(staffChromeMessage(hideBottomNav));
  }, [enabled, hideBottomNav, pathname]);
}

/**
 * 알림 · 메뉴 배지 숫자를 앱에 알린다 — 처음 한 번, 값이 바뀔 때, 사람 · 회사가 바뀔 때만(`sendStaffBadges`).
 * 로딩 자리 셸처럼 값이 없는 곳은 `enabled` 를 꺼서 부른다. `identity` 는 신호에 싣지 않는다.
 */
export function useStaffBadgesSignal(enabled: boolean, identity: string, badges: Partial<Record<string, number>>) {
  const payload = enabled ? JSON.stringify(badges) : null;
  useEffect(() => {
    if (payload === null) return;
    sendStaffBadges(identity, JSON.parse(payload) as Partial<Record<string, number>>);
  }, [identity, payload]);
}

/**
 * 셸을 쓰지 않는 `/mobile` 오류 · 없음 화면용 — 앞 화면(상세 · 입력)이 꺼 둔 앱 탭 바가 숨은 채 남지 않게 다시 켠다. 그리는 것 없음.
 */
export function StaffAppTabBarReset() {
  const staffApp = useStaffApp();
  useEffect(() => {
    if (staffApp) postStaffWebMessage(staffChromeMessage(false));
  }, [staffApp]);
  return null;
}

/**
 * 웹 시트 · 확인 창 · 전체 화면 창이 열려 있는지를 앱에 알린다 — 화면마다 붙이지 않고 여기 한 곳에서 본다(판정: `staffOverlayState` — 어두운 전체 화면 창인지도 함께).
 * 앱 모드이고 받을 앱이 있을 때만 붙는다. 문서를 새로 읽으면 지금 값을 한 번 꼭 보내고(앱에 남은 true 를 지운다), 화면이 바뀌거나
 * 문서를 떠날 때도 다시 본다.
 * 2분할 오른쪽 칸(같은 출처 iframe) 안 문서는 앱에 직접 보내지 않고 자기 `<iframe>` 요소에 표시만 단다 — 맨 위 창의 관찰이 그 표시를
 * 다른 시트와 똑같이 세어 합쳐 보낸다. 칸이 닫히면(요소가 사라짐) · 칸이 다른 화면으로 바뀌면(안쪽 문서가 떠나며 표시를 뗌) 풀린다.
 */
const CLOSED = { open: false, dark: false } as const;

function StaffModalWatcher() {
  const pathname = usePathname();
  const kickRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const role = staffModalRole();
    if (!role) return;
    const report = (state: { open: boolean; dark: boolean }, force?: boolean) => {
      if (role === "pane") reportStaffPaneModal(state.open);
      else sendStaffModal(state.open, { call: state.open && document.querySelector(`[${STAFF_APP_CALL_ATTR}]`) !== null, dark: state.dark, force });
    };
    let raf: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      const state = staffOverlayState({
        elements: document.querySelectorAll<HTMLElement>(STAFF_APP_OVERLAY_SELECTOR),
        height: window.innerHeight,
        styleOf: (element) => window.getComputedStyle(element as HTMLElement),
        width: window.innerWidth,
      });
      report(state);
    };
    const kick = () => {
      if (raf === null) {
        raf = window.requestAnimationFrame(() => {
          raf = null;
          check();
        });
      }
      // 밀려 들어오는 시트는 첫 프레임에 아직 화면 밖이다 — 조금 뒤 한 번 더 본다(끝나면 transitionend 가 또 부른다).
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        check();
      }, 140);
    };
    kickRef.current = kick;
    const observer = new MutationObserver(kick);
    observer.observe(document.body, {
      attributeFilter: [
        "aria-modal",
        "role",
        "data-native-back-overlay",
        "hidden",
        "aria-hidden",
        "inert",
        "open",
        "class",
        "data-state",
        "data-open",
        STAFF_APP_CALL_ATTR,
        STAFF_APP_DARK_ATTR,
        STAFF_APP_PANE_MODAL_ATTR,
      ],
      attributes: true,
      childList: true,
      subtree: true,
    });
    document.addEventListener("transitionend", kick, true);
    document.addEventListener("animationend", kick, true);
    // 뒤로 가기로 되살아난 문서(bfcache) — 앱이 가진 값을 믿을 수 없다.
    const onShow = () => {
      report(CLOSED, true);
      kick();
    };
    // 문서를 떠난다 — 다음 문서가 신호를 못 보내도 true 로 굳지 않게.
    const onHide = () => report(CLOSED);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("pagehide", onHide);
    // 새 문서의 첫 값 — 같은 값이어도 꼭 보낸다.
    report(CLOSED, true);
    kick();
    return () => {
      kickRef.current = null;
      observer.disconnect();
      document.removeEventListener("transitionend", kick, true);
      document.removeEventListener("animationend", kick, true);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("pagehide", onHide);
      if (raf !== null) window.cancelAnimationFrame(raf);
      if (timer !== null) clearTimeout(timer);
    };
  }, []);

  // 화면이 바뀌었다 — 시트를 연 채 옮겨도 남은 값으로 굳지 않게 다시 본다.
  useEffect(() => {
    kickRef.current?.();
  }, [pathname]);

  return null;
}
