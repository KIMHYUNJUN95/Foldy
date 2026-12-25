"use client";

import { displayRoleOf, displaySwitchableOrganizations } from "@/lib/support-mode";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import type { UIEvent } from "react";
import { Bell, Eye, MessageCircle, Plus } from "lucide-react";
import { useSession } from "@/components/providers/session-provider";
import { useStaffApp, useStaffBadgesSignal } from "@/components/native/staff-app-bridge";
import {
  createStaffChromeSender,
  postStaffWebMessage,
  STAFF_APP_TABBAR_ATTR,
  STAFF_APP_TABBAR_COVER_SELECTOR,
  STAFF_APP_TABBAR_OVERLAY,
} from "@/lib/staff-app";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { mobileDrawerItems, MobileMenuPanel } from "@/components/shell/mobile-menu-panel";
import { NAV_GLYPHS } from "@/components/shell/nav-glyphs";
import { MobileSideNav } from "@/components/shell/mobile-side-nav";
import { OrgSwitchSheet, type MobileOrgSwitchData } from "@/components/shell/org-switch-sheet";
import { BottomTabEditContext } from "@/components/shell/bottom-tab-edit-context";
import { QuickActions } from "@/components/shell/quick-actions";
import { quickActionTabLabel, sidebarLabels } from "@/lib/sidebar-i18n";
import "./quick-actions.css";
import { TabEditor } from "@/components/shell/tab-editor";
import { SPLIT_PANE_MESSAGE } from "@/lib/split-pane";
import { attachSwipeBack } from "@/lib/swipe-back/controller";
import { requestSwipeRate } from "@/lib/swipe-back/refresh-rate";
import { LOCK_DISTANCE, canStartSwipeBack } from "@/lib/swipe-back/history-model";
import { getHistoryIndex, getHistoryUrl } from "@/lib/swipe-back/history-tracker";
import { trackScreen } from "@/lib/swipe-back/snapshot-store";
import { updateBottomNavTabs } from "@/app/account/actions";
import {
  customizableBottomNavItems,
  getNavigationTabLabel,
  mergeSectionBadges,
  mobileNavActivityLog,
  mobileNavBugs,
  mobileOpsAdminNavigation,
  navigationPageTitle,
  type mobileSidebarNavigation,
  presentMobileNavItems,
  resolveBottomNavItems,
} from "@/config/navigation";
import { haptic } from "@/lib/haptics";
import { clearNavDirection, commitScreenEntrance, consumeScreenEntrance, setNavDirection, type ScreenEntrance } from "@/lib/nav-direction";
import { getDictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import "@/components/shell/pull-refresh.css";
import "./reveal.css";
import { useDrawerDragClose } from "@/components/shell/use-drawer-drag-close";
import { OfflinePill } from "@/components/shell/offline-pill";
import { AppBadgeSync } from "@/components/notifications/app-badge-sync";
import { useToastMotion } from "@/components/shell/use-toast-motion";
import { useNavBadges } from "@/components/shared/nav-badge-overrides";
import { useYuraChatEntry } from "@/components/ai/yura-chat-entry";
import { YuraFloat } from "@/components/ai/yura-float";
import { useYuraRestore } from "@/components/ai/yura-restore";

type MobileShellProps = {
  // 버그 신고는 사이드바 내비 목록에 없지만(로그아웃 옆 푸터에 있다)
  // 그 페이지들이 스스로 활성으로 표시하므로, 사이드바 id 와 함께 그 id 도 허용한다.
  activeItem?:
    | (typeof mobileSidebarNavigation)[number]["id"]
    | (typeof mobileOpsAdminNavigation)[number]["id"]
    | typeof mobileNavActivityLog.id
    | typeof mobileNavBugs.id;
  appearance?: "default" | "announcement" | "cleaning";
  children: React.ReactNode;
  title: string;
  /** 사이드바 내비 id 별 미처리 운영 건수(예: requests, notifications). */
  badges?: Partial<Record<string, number>>;
  /**
   * 자체 하단 고정 제출 바가 있는 생성 폼처럼, 집중하는 전체 화면 흐름에서는 하단 탭 바를 숨긴다
   * (안 그러면 탭 바와 겹친다). 기본은 false — 사이드 메뉴로 모든 기능에 닿을 수 있다.
   * true 이면 비울 탭 바가 없으므로 콘텐츠 아래 여백이 줄어든다.
   */
  hideBottomNav?: boolean;
  /**
   * 넓은 화면(펼친 폴드 · 가로 모드 · 태블릿)에서 본문을 **화면 폭 전부** 쓴다(2026-10-02 — 판매 캘린더). 기본은 셸 폭
   * 430px 고정(모든 화면 공통). 켜도 사이드 메뉴는 지금처럼 화면 전체를 덮고(뒤가 비치지 않게), 하단 탭 바는 560px 로
   * 가운데 — 탭 간격이 지나치게 벌어지지 않는다.
   */
  wide?: boolean;
  /**
   * 목록 화면 — 태블릿 가로에서 목록 · 상세 2분할(`SplitList`)을 쓰므로 그 폭에서는 본문 폭 제한을 푼다(폴드는 760px 그대로).
   */
  split?: boolean;
  /**
   * 로딩 자리 셸(`MobileShellPlaceholder` ← `loading.tsx`, 2026-10-21). 화면 데이터가 오기 전에 탭바 · 위 줄을 그대로 둔 채
   * 들어오는 전환을 먼저 시작한다. 스와이프 뒤로가기 · 밑그림 · 스크롤 위치 저장은 하지 않는다(진짜 화면이 한다).
   */
  placeholder?: boolean;
};

/**
 * 화면 들어오는 움직임(2026-10-21 네이티브 점검) — **본문 칸만** 움직인다. 탭바 · 위 줄은 화면마다 같은 자리에 같은 모양으로
 * 다시 그려지므로 움직이지 않으면 고정돼 보인다(네이티브 탭바처럼). 키프레임은 globals.css.
 */
const ENTRANCE_CLASS: Partial<Record<ScreenEntrance["kind"], string>> = {
  back: "screen-pop",
  forward: "screen-push",
  reveal: "screen-reveal",
  tab: "screen-tab",
};

/** 로딩 자리 셸이 진짜 화면의 모양을 흉내 내도록 — 경로별로 마지막에 그린 셸 설정 · 마지막 배지. */
type ShellHint = Pick<MobileShellProps, "activeItem" | "hideBottomNav" | "title" | "wide" | "split">;
const SHELL_HINTS = new Map<string, ShellHint>();
let lastBadges: Partial<Record<string, number>> = {};

export function getShellHint(pathname: string): { hint: ShellHint | undefined; badges: Partial<Record<string, number>> } {
  return { badges: lastBadges, hint: SHELL_HINTS.get(pathname) };
}

const PULL_THRESHOLD = 72;
const MAX_PULL = 120;
const MAX_DISPLAY_H = 60;
const REFRESH_DISPLAY_H = 52;
const SIDEBAR_TRANSITION_MS = 400;
/**
 * 넓은 화면(펼친 폴드 · 태블릿 · 가로 폰 — globals.css `fold:` 와 같은 600px). 여기서는 하단 탭 바 · 위 머리 대신 왼쪽
 * 레일 · 사이드바(`MobileSideNav`)가 메뉴라 **스크롤해도 숨기지 않는다**(숨길 크롬이 없다).
 */
const FOLD_QUERY = "(min-width: 600px)";

// 넓은 화면 레일은 기존 편집 버튼으로 바로 탭 편집기를 연다.
const EDIT_ICON = (
  <svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="4" y="4" width="6.5" height="6.5" rx="1.6" stroke="currentColor" strokeWidth="1.9" />
    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" stroke="currentColor" strokeWidth="1.9" />
    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" stroke="currentColor" strokeWidth="1.9" />
    <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6" stroke="currentColor" strokeWidth="1.9" />
  </svg>
);

/** 메뉴 서랍(과 직원 앱 배지 신호)이 쓰는 배지 — 합친 메뉴 값에, 서랍에서만 쓰는 고객 메시지 · 컴플레인 숫자를 원래 값으로. */
function withDrawerBadges(badges: Partial<Record<string, number>>, raw: Partial<Record<string, number>>) {
  return { ...badges, messages: raw.messages, complaints: raw.complaints };
}

/**
 * 셸 자체 오류 알림(하단 탭 저장 실패, 2026-10-26) — 탭바 위 짧은 알약. 움직임(사라짐 · 밀어서 치우기)은 모바일 토스트 공용
 * `useToastMotion`.
 */

function ShellErrorToast({ text, onDismiss, noTabBar }: { text: string; onDismiss: () => void; noTabBar: boolean }) {
  // 바깥 띠는 화면 폭 전체라 터치를 통과시키고(pointer-events-none), 움직임 · 밀어서 치우기는 알약에만 건다.
  const ref = useToastMotion<HTMLSpanElement>(onDismiss);
  return (
    <div
      className={cn(
        "pointer-events-none fixed inset-x-0 z-[90] flex justify-center px-6",
        // 직원 앱 안에는 웹 탭 바가 없다 — 화면 바닥 가까이(앱 탭 바가 웹 위에 겹쳐 있으면 웹 탭 바가 있을 때와 같은 자리).
        noTabBar ? "bottom-[calc(24px+env(safe-area-inset-bottom,0px))]" : "bottom-[calc(96px+env(safe-area-inset-bottom,0px))] fold:bottom-6",
      )}
      role="alert"
    >
      <span
        ref={ref}
        className="pointer-events-auto rounded-full bg-slate-900/92 px-[18px] py-2.5 text-[13px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(15,23,42,0.6)]">
        {text}
      </span>
    </div>
  );
}

/** 고무줄 저항: 빠르게 시작해 MAX_DISPLAY_H 에서 점근적으로 한계에 닿는다. */
function computeContentOffset(raw: number): number {
  if (raw <= 0) return 0;
  return MAX_DISPLAY_H * raw / (raw + MAX_PULL * 0.4);
}

// 입력칸을 누르는 순간은 포커스가 옮겨지기 전일 수 있다. 작성 중에는 주변을 당겨도 보호한다.
function isEditingField(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return Boolean(target.closest(
    'textarea, select, [role="textbox"], [role="searchbox"], input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"])',
  ));
}

// 안쪽 목록에서 시작한 손짓은 바깥 본문까지 전파돼도 새로고침으로 바꾸지 않는다.
// 맨 위에서만 셸 당김을 허용하는 격자는 data-pull-refresh-at-top으로 표시한다.
function innerScrollOwnsPull(target: EventTarget | null, outer: HTMLElement) {
  if (!(target instanceof Element) || !outer.contains(target)) return true;
  for (let node: Element | null = target; node && node !== outer; node = node.parentElement) {
    if (node.scrollTop !== 0) return true;
    if (node.hasAttribute("data-pull-refresh-at-top") || node.scrollHeight <= node.clientHeight) continue;
    const style = getComputedStyle(node);
    if (style.overflowY === "auto" || style.overflowY === "scroll") return true;
  }
  return false;
}

const PULL_RETURN = "translate var(--dur-panel) var(--ease-panel)";
const LOGO_RETURN = "translate var(--dur-panel) var(--ease-panel)";
const BAR_RETURN = "opacity var(--dur-expand) ease, transform var(--dur-panel) var(--ease-panel)";
const barTransform = (v: number) => `translateY(${(v - 1) * 6}px) scaleX(${0.3 + 0.7 * v})`;

function paintPull(surface: HTMLElement | null, logo: HTMLElement | null, distance: number, dragging: boolean, origin = 0) {
  if (!surface || !logo) return;
  const offset = origin + computeContentOffset(distance) * Math.max(0, 1 - origin / MAX_DISPLAY_H);
  surface.toggleAttribute("data-ptr-active", dragging);
  surface.style.transition = dragging ? "none" : PULL_RETURN;
  surface.style.willChange = dragging ? "transform" : "auto";
  surface.style.translate = `0 ${offset}px`;
  logo.style.transition = dragging ? "none" : LOGO_RETURN;
  logo.style.translate = `0 ${Math.max(0, offset / 2 - 25)}px`;
  const progress = Math.min(1, distance / PULL_THRESHOLD);
  const bars = logo.firstElementChild?.children;
  if (!bars) return;
  for (let k = 0; k < bars.length; k++) {
    const style = (bars[k] as HTMLElement).style;
    const v = Math.max(0, Math.min(1, (progress - k * 0.28) / 0.44));
    style.transition = dragging ? "none" : BAR_RETURN;
    style.opacity = String(v);
    style.transform = barTransform(v);
  }
}

// 라우트별 스크롤 복원. 앱은 창이 아니라 안쪽 div 를 스크롤하는데, Next 의
// 기본 스크롤 복원은 이를 추적하지 못해서 뒤로 가면 긴 목록에서 보던 위치를
// 항상 잃었다. 경로 기준 키이고 모듈 범위라 라우트별 셸 재마운트 사이에도 유지된다
// (셸은 페이지마다 그려지므로 이 Map 만 세션 동안 남는다).
const SCROLL_POSITIONS = new Map<string, number>();

// useSyncExternalStore 로 「지금 하이드레이션 중인가」를 읽는다 — 서버 · 하이드레이션 그림은 true, 그 뒤 클라이언트 그림은 false.
const noopSubscribe = () => () => {};
const hydratingOnClient = () => false;
const hydratingOnServer = () => true;

/**
 * 앱이 `<html>` 에 단 탭 바 표시(`STAFF_APP_TABBAR_ATTR`) — 회전 · 자판으로 언제든 바뀐다. 직원 앱이 아니면 늘 null(관찰도 없음).
 * 서버 · 하이드레이션 그림은 null(서버는 앱이 무엇을 달지 모른다).
 */
const noTabBarMode = () => null;
const readTabBarMode = () => document.documentElement.getAttribute(STAFF_APP_TABBAR_ATTR);
function subscribeTabBarMode(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributeFilter: [STAFF_APP_TABBAR_ATTR], attributes: true });
  return () => observer.disconnect();
}
function useStaffTabBarMode(staffApp: boolean): string | null {
  return useSyncExternalStore(
    staffApp ? subscribeTabBarMode : noopSubscribe,
    staffApp ? readTabBarMode : noTabBarMode,
    noTabBarMode,
  );
}

/** 하단 탭 자리를 덮는 웹 막대(선택 막대 등)가 떠 있는가 — 앱 탭 바가 웹 위에 겹칠 때만 본다(`STAFF_APP_TABBAR_COVER_SELECTOR`). */
function useTabBarCovered(enabled: boolean): boolean {
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let raf: number | null = null;
    const check = () => {
      raf = null;
      setCovered(
        [...document.querySelectorAll(STAFF_APP_TABBAR_COVER_SELECTOR)].some((el) => !el.closest("[data-swipe-back-underlay]")),
      );
    };
    const kick = () => {
      raf ??= window.requestAnimationFrame(check);
    };
    const observer = new MutationObserver(kick);
    observer.observe(document.body, { childList: true, subtree: true });
    kick();
    return () => {
      observer.disconnect();
      if (raf !== null) window.cancelAnimationFrame(raf);
    };
  }, [enabled]);
  return enabled && covered;
}

/** 하단 탭 바의 모양 · 숨는 움직임 — 웹 탭 바와 앱 안의 빈 자리(`StaffTabBarSlot`)가 같은 값을 쓴다. */
const tabBarClassName = (visible: boolean, wide: boolean) =>
  cn(
    "tabbar absolute inset-x-0 bottom-0 z-20 motion-reduce:transition-none! fold:hidden",
    wide && "mx-auto max-w-[560px]",
    !visible && "pointer-events-none",
  );
const tabBarStyle = (visible: boolean) => ({
  transform: visible ? "translateY(0)" : "translateY(calc(100% + 40px))",
  transition: "transform var(--dur-chrome) var(--ease-panel)",
});

/**
 * 앱이 웹 위에 겹쳐 그리는 탭 바의 **빈 자리** — 보이지 않고 눌리지 않는다. 화면들이 탭 바의 실제 상자(`nav.tabbar`)를 재서 자리를 잡으므로
 * (판매 캘린더 격자 · 자동화 저장 줄 · 드롭다운 · 유라) 같은 자리에 같은 이름의 상자를 둔다. 높이 · 켜고 끄기는 globals.css.
 * 옛 앱(표시 없음)에서는 `tabbar` 라는 이름을 달지 않아 아무도 찾지 못한다(지금과 같음).
 */
function StaffTabBarSlot({ known, visible, wide }: { known: boolean; visible: boolean; wide: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const className = tabBarClassName(visible, wide);
  // 첫 하이드레이션 그림은 표시를 모른다(`known` = false). 화면들이 effect 에서 상자를 찾기 전에 이름을 먼저 달아 둔다.
  useLayoutEffect(() => {
    if (readTabBarMode() !== null) ref.current?.setAttribute("class", className);
  }, [className]);
  return (
    <nav ref={ref} aria-hidden="true" data-staff-tabbar-slot="" className={known ? className : undefined} style={tabBarStyle(visible)}>
      <span className="tabbar__fab"><span className="circle" /></span>
    </nav>
  );
}


export function MobileShell({
  activeItem,
  appearance = "default",
  children,
  title: suppliedTitle,
  badges: serverBadges,
  hideBottomNav = false,
  wide = false,
  split = false,
  placeholder = false,
}: MobileShellProps) {
  // 서버 숫자 + 그 뒤 화면이 서버 액션으로 읽은 더 새 숫자(손님 메시지 — 라우터 캐시로 돌아온 옛 목록의 숫자를 덮는다).
  const rawBadges = useNavBadges(serverBadges);
  const lastScrollYRef = useRef(0);
  const hideAccumRef = useRef(0);
  const showAccumRef = useRef(0);
  const scrollFrame = useRef<number | null>(null);
  const [headerVisible, setHeaderVisible] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarChromeLocked, setSidebarChromeLocked] = useState(false);
  const [tabSheet, setTabSheet] = useState<"quick" | "edit" | null>(null);
  const editingTabs = tabSheet === "edit";
  const tabTrigger = useRef<HTMLElement | null>(null);
  const tabTitle = useRef<HTMLParagraphElement>(null);
  const openTabSheet = useCallback((mode: "quick" | "edit") => {
    if (!tabTrigger.current && document.activeElement instanceof HTMLElement) {
      tabTrigger.current = document.activeElement;
    }
    setTabSheet(mode);
  }, []);
  const openTabEditor = useCallback(() => openTabSheet("edit"), [openTabSheet]);
  useEffect(() => {
    if (tabSheet) {
      tabTitle.current?.focus({ preventScroll: true });
    } else {
      tabTrigger.current?.focus({ preventScroll: true });
      tabTrigger.current = null;
    }
  }, [tabSheet]);
  const closeTabSheet = useCallback(() => setTabSheet(null), []);
  // 회사 바꾸기 시트 — 메뉴 서랍 줄 · 태블릿 사이드바 줄이 같은 시트 하나를 연다(PMS 0-B UI).
  const [orgSheetOpen, setOrgSheetOpen] = useState(false);
  const [isReadyToRefresh, setReadyToRefresh] = useState(false);
  const [isRefreshPending, startRefreshTransition] = useTransition();
  const router = useRouter();
  const pathname = usePathname();
  // 새 직원 앱(React Native) 안 — 하단 탭 · 레일 · 사이드바 · 메뉴 서랍은 앱이 그린다. 서버가 UA 로 정해 내려 주므로 첫 그림부터 같다.
  // 화면 모양에만 쓴다(권한 · 로그인과 무관). docs/product/16-mobile-navigation.md 「직원 앱(React Native) 안 웹 화면」.
  const staffApp = useStaffApp();
  // 하이드레이션 중이면 true — 서버와 같은 「움직임 없음」으로 첫 그림을 맞춘다(`consumeScreenEntrance` 머리말).
  const hydrating = useSyncExternalStore(noopSubscribe, hydratingOnClient, hydratingOnServer);
  const [entrance] = useState(() => consumeScreenEntrance(pathname, placeholder, hydrating));
  // 화면에 붙었다 — 그리다 버려진 셸이 다시 불러도 같은 등장을 받게 해 두던 것을 비운다(`commitScreenEntrance`).
  useEffect(() => {
    commitScreenEntrance(pathname, placeholder);
    // 마운트 때 한 번만(등장은 마운트 때 정해진다).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [entranceDone, setEntranceDone] = useState(false);
  const entranceClass = entranceDone ? undefined : ENTRANCE_CLASS[entrance.kind];
  useLayoutEffect(() => {
    if (!entranceClass || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const release = requestSwipeRate(window);
    const timer = window.setTimeout(release, 380);
    return () => {
      window.clearTimeout(timer);
      release();
    };
  }, [entranceClass]);
  // 네이티브 스크롤은 브라우저에 맡기고, 상하단 바 및 새로고침 복귀 전환 동안만 요청한다.
  const previousChrome = useRef({ headerVisible, isRefreshPending });
  useLayoutEffect(() => {
    const previous = previousChrome.current;
    previousChrome.current = { headerVisible, isRefreshPending };
    if (previous.headerVisible === headerVisible && previous.isRefreshPending === isRefreshPending) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const release = requestSwipeRate(window);
    const timer = window.setTimeout(release, 420);
    return () => {
      window.clearTimeout(timer);
      release();
    };
  }, [headerVisible, isRefreshPending]);
  const scrollElRef = useRef<HTMLDivElement | null>(null);
  /**
   * 위 줄 작은 제목(HIG 다듬기 2차, 2026-10-19 — iOS Large Title). 화면의 큰 제목(`[data-large-title]` 또는 첫 `h1`)이
   * 위 줄 아래로 스크롤돼 사라지면, 위 줄 가운데에 그 제목(`data-compact-title` 이 있으면 그 값)을 작게 띄운다.
   * 맨 위로 돌아오면 다시 숨긴다. 앱 이름(「Foldy」)은 위 줄에 쓰지 않는다 — HIG 「Don't title windows with your app name」.
   */
  const [compactTitle, setCompactTitle] = useState("");
  const [largeTitleGone, setLargeTitleGone] = useState(false);
  const mainRef = useRef<HTMLElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const revealRef = useRef<HTMLDivElement | null>(null);
  const touchStartYRef = useRef(0);
  const touchStartXRef = useRef(0);
  const isPullingRef = useRef(false);
  const pullDistanceRef = useRef(0);
  const pullOrigin = useRef(0);
  // PTR 은 맨 위에서 시작한 제스처에서만 켤 수 있다. scrollTop 이 0보다 커지는 순간 해제하여,
  // 손가락을 댄 채 관성/고무줄로 0까지 돌아와도 오래된 기준점으로 PTR 이 켜지지 않는다.
  const ptrEligibleRef = useRef(false);
  const sidebarChromeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pullIndicator = useRef<HTMLSpanElement>(null);
  const pullRate = useRef<(() => void) | null>(null);
  const pullTimer = useRef<number | null>(null);
  const { session } = useSession();
  const title = (session && navigationPageTitle(pathname, session.user.preferredLanguage)) ?? suppliedTitle;
  // 합친 메뉴(0-H)는 품은 화면 중 이 사람에게 보이는 것의 숫자만 더해 한 줄에 보인다.
  const badges = useMemo(() => mergeSectionBadges(rawBadges, session), [rawBadges, session]);
  // 이 화면이 하단 탭 화면인지 · 탭 바를 잠깐 치울지 앱에 알린다(로딩 자리 셸도 같은 판정으로 — 앱 탭이 늦게 바뀌지 않게).
  // 숨김은 위 줄과 같은 값(`headerVisible`) 하나로 정한다 — 새 셸은 늘 보이는 채로 시작하므로 화면을 옮기면 앱 탭 바도 함께 돌아온다.
  const tabBarMode = useStaffTabBarMode(staffApp);
  const tabBarOverlay = tabBarMode === STAFF_APP_TABBAR_OVERLAY;
  const tabBarCovered = useTabBarCovered(tabBarOverlay && !hideBottomNav);
  const [chromeSender] = useState(() => createStaffChromeSender());
  const tabBarAway = !headerVisible || tabBarCovered;
  useEffect(() => {
    if (!staffApp) return;
    const send = () => chromeSender.send({ hideBottomNav, pathname, scrolled: tabBarAway });
    send();
    // 뒤로 가기로 되살아난 문서(bfcache) — 앱은 그 사이 다른 문서의 값을 갖고 있다.
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      chromeSender.forget();
      send();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [chromeSender, hideBottomNav, pathname, staffApp, tabBarAway]);
  // 앱이 그리는 메뉴 · 탭 · 레일의 배지 — 서랍과 같은 값. 로딩 자리 셸 · 세션 없는 동안 · 서버 숫자를 못 받은 셸은 보내지 않는다(빈 값으로 배지를 지우지 않게).
  useStaffBadgesSignal(
    staffApp && !placeholder && Boolean(session) && serverBadges !== undefined,
    `${session?.user.id ?? ""}:${session?.organization?.id ?? ""}`,
    withDrawerBadges(badges, rawBadges),
  );

  // 큰 제목 관찰 — 화면이 바뀌거나(경로 · 탭 다시 누름) 내용이 늦게 들어와도(스트리밍) 찾을 때까지 몇 번 다시 본다.
  useEffect(() => {
    const root = scrollElRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    let io: IntersectionObserver | null = null;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const attach = () => {
      const el = root.querySelector<HTMLElement>("[data-large-title], h1");
      if (!el) {
        // 새 화면에 큰 제목이 (아직) 없다 — 앞 화면의 작은 제목을 남기지 않는다.
        setCompactTitle("");
        setLargeTitleGone(false);
        return false;
      }
      setCompactTitle((el.dataset.compactTitle ?? el.textContent ?? "").trim());
      // 위 줄(64px) 아래로 완전히 지나가면 「사라짐」.
      io = new IntersectionObserver(([entry]) => setLargeTitleGone(!entry.isIntersecting), {
        root,
        rootMargin: "-64px 0px 0px 0px",
      });
      io.observe(el);
      return true;
    };
    // 첫 시도도 타이머로 — 효과 본문에서 바로 setState 하지 않는다(react-hooks/set-state-in-effect).
    for (const ms of [0, 120, 400, 1200]) {
      timers.push(
        setTimeout(() => {
          if (!io) attach();
        }, ms),
      );
    }
    return () => {
      timers.forEach(clearTimeout);
      io?.disconnect();
    };
  }, [pathname]);

  // 사용자 맞춤 하단 탭(가운데 "추가" 편집 시트로 바꾼다).
  const initialNavIds = resolveBottomNavItems(session?.user.bottomNavTabs).map(
    (item) => item.id,
  );
  const [navTabIds, setNavTabIds] = useState<string[]>(initialNavIds);
  const savedNavRef = useRef<string[]>(initialNavIds);
  const sheetWasOpenRef = useRef(false);
  const [, startNavSave] = useTransition();
  const [navSaveFailed, setNavSaveFailed] = useState(false);
  const dismissNavSaveFailed = useCallback(() => setNavSaveFailed(false), []);
  useEffect(() => {
    if (!navSaveFailed) return;
    const timer = setTimeout(() => setNavSaveFailed(false), 3200);
    return () => clearTimeout(timer);
  }, [navSaveFailed]);

  const clearSidebarChromeTimer = useCallback(() => {
    if (sidebarChromeTimerRef.current) {
      clearTimeout(sidebarChromeTimerRef.current);
      sidebarChromeTimerRef.current = null;
    }
  }, []);

  const menuTrigger = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (sidebarOpen) {
      drawerRef.current?.focus({ preventScroll: true });
    } else if (menuTrigger.current) {
      menuTrigger.current.focus({ preventScroll: true });
      menuTrigger.current = null;
    }
  }, [sidebarOpen]);

  const openSidebar = useCallback(() => {
    // 직원 앱 안에는 웹 서랍이 없다 — 앱의 네이티브 메뉴를 열라는 신호만 보낸다.
    if (staffApp) {
      postStaffWebMessage({ v: 1, type: "open-menu" });
      return;
    }
    menuTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    clearSidebarChromeTimer();
    setSidebarChromeLocked(true);
    setSidebarOpen(true);
  }, [clearSidebarChromeTimer, staffApp]);

  const closeSidebar = useCallback(() => {
    clearSidebarChromeTimer();
    setSidebarOpen(false);
    sidebarChromeTimerRef.current = setTimeout(() => {
      setSidebarChromeLocked(false);
      sidebarChromeTimerRef.current = null;
    }, SIDEBAR_TRANSITION_MS);
  }, [clearSidebarChromeTimer]);

  const updateVisibility = useCallback((currentY: number) => {
    const delta = currentY - lastScrollYRef.current;

    if (currentY <= 8) {
      setHeaderVisible(true);
      hideAccumRef.current = 0;
      showAccumRef.current = 0;
    } else if (delta > 4) {
      hideAccumRef.current += delta;
      showAccumRef.current = 0;
      if (hideAccumRef.current > 64) {
        setHeaderVisible(false);
      }
    } else if (delta < -4) {
      showAccumRef.current += Math.abs(delta);
      hideAccumRef.current = 0;
      if (showAccumRef.current > 36) {
        setHeaderVisible(true);
      }
    } else {
      hideAccumRef.current = 0;
      showAccumRef.current = 0;
    }

    lastScrollYRef.current = currentY;
  }, []);

  // 스크롤 이벤트마다 새로 만들지 않는다 — 한 번 만든 MediaQueryList 의 `matches` 는 화면 폭이 바뀌면 저절로 갱신된다.
  const foldMqlRef = useRef<MediaQueryList | null>(null);
  const latestScrollY = useRef(0);
  useEffect(() => () => {
    if (scrollFrame.current !== null) window.cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = null;
  }, []);
  const requestVisibilityUpdate = useCallback(
    (currentY: number) => {
      foldMqlRef.current ??= window.matchMedia(FOLD_QUERY);
      if (foldMqlRef.current.matches) {
        if (scrollFrame.current !== null) window.cancelAnimationFrame(scrollFrame.current);
        scrollFrame.current = null;
        lastScrollYRef.current = currentY;
        setHeaderVisible(true);
        return;
      }
      latestScrollY.current = currentY;
      if (scrollFrame.current !== null) return;
      scrollFrame.current = window.requestAnimationFrame(() => {
        scrollFrame.current = null;
        updateVisibility(latestScrollY.current);
      });
    },
    [updateVisibility],
  );

  // 복원 키는 경로만이 아니라 전체 url(경로 + 쿼리)로 잡는다 — 목록 화면은 한 경로에서도 쿼리(?view=, ?month=, ?date=)에 따라
  // 내용이 달라서, 경로만의 키는 다른(더 길거나 짧은)
  // 변형에서 저장한 위치를 복원했다.
  const routeKey = useCallback(
    () =>
      typeof window !== "undefined"
        ? window.location.pathname + window.location.search
        : pathname,
    [pathname],
  );

  const handleContentScroll = (event: UIEvent<HTMLDivElement>) => {
    const top = event.currentTarget.scrollTop;
    if (placeholder) return requestVisibilityUpdate(top);
    const key = routeKey();
    // 뒤로 가기 복원을 위해 현재 위치를 기억한다. 지운 뒤 다시 넣어 이 키가 가장 최근이 되게 하고
    // (Map 은 삽입 순서를 유지한다) Map 이 무한히 커지지 않도록 개수를 제한한다.
    SCROLL_POSITIONS.delete(key);
    SCROLL_POSITIONS.set(key, top);
    if (SCROLL_POSITIONS.size > 30) {
      SCROLL_POSITIONS.delete(SCROLL_POSITIONS.keys().next().value as string);
    }
    // 대화 맨 끝에서 탭 막대가 내려가면 브라우저가 늘어난 높이만큼 scrollTop을
    // 줄인다. 끝에 그대로 있는 동안 이 보정을 위로 쓸어 올린 동작으로 세지 않는다.
    if (activeItem === "messages" && !headerVisible && top > 8 && top < lastScrollYRef.current &&
        top >= event.currentTarget.scrollHeight - event.currentTarget.clientHeight - 1) {
      lastScrollYRef.current = top;
    }
    requestVisibilityUpdate(top);
  };

  // 마운트할 때 이 라우트에 저장된 스크롤 위치를 복원한다(네이티브 뒤로 가기 동작). 셸이 마운트될 때
  // 한 번 실행된다(라우트 이동마다 셸이 다시 마운트된다). layout effect 라서 처음 그려진 프레임이 이미
  // 저장된 위치에 있다 — 스와이프 뒤로 뒤에는 화면이 손가락 바로 밑에 있던 밑그림과 같아야 한다.
  //
  // 2026-10-21: **앞으로 들어온 화면(push)은 맨 위에서** 시작한다 — 네이티브 앱에서 새로 연 화면은 늘 맨 위다. 예전에는 링크로 다시
  // 들어와도 지난번 위치로 내려가 있었다. 되돌아온 화면(뒤로 · 스와이프) · 탭 전환 · 같은 화면은 그대로 복원.
  const restoreScroll = !placeholder && entrance.direction !== "forward";
  useLayoutEffect(() => {
    const el = scrollElRef.current;
    if (!el || !restoreScroll) return;
    const saved = SCROLL_POSITIONS.get(routeKey());
    if (saved && saved > 0) {
      el.scrollTop = saved;
      lastScrollYRef.current = el.scrollTop; // 첫 스크롤 이벤트에서 큰 델타가 튀지 않게 한다
    }
  }, [pathname, restoreScroll, routeKey]);

  // 로딩 자리 셸이 다음에 이 경로를 흉내 낼 수 있게.
  useEffect(() => {
    if (placeholder) return;
    SHELL_HINTS.set(pathname, { activeItem, hideBottomNav, split, title, wide });
    lastBadges = rawBadges;
  }, [activeItem, rawBadges, hideBottomNav, pathname, placeholder, split, title, wide]);

  // 연속 입력은 화면과 로고에 바로 반영한다. React에는 안내 문구가 바뀔 때만 알린다.
  const stopPullRate = useCallback(() => {
    if (pullTimer.current !== null) window.clearTimeout(pullTimer.current);
    pullTimer.current = null;
    pullRate.current?.();
    pullRate.current = null;
  }, []);

  const mouseDragRef = useRef(false);
  const suppressClickRef = useRef(false);
  const cancelPull = useCallback(() => {
    mouseDragRef.current = false;
    suppressClickRef.current = false;
    ptrEligibleRef.current = false;
    if (!isPullingRef.current) return;
    isPullingRef.current = false;
    pullDistanceRef.current = 0;
    setReadyToRefresh(false);
    paintPull(surfaceRef.current, pullIndicator.current, 0, false);
    pullTimer.current = window.setTimeout(stopPullRate, 420);
  }, [stopPullRate]);

  useEffect(() => {
    const onHide = () => {
      cancelPull();
      stopPullRate();
    };
    const onVisibility = () => {
      if (document.hidden) onHide();
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      stopPullRate();
    };
  }, [cancelPull, stopPullRate]);

  const shellY = isRefreshPending
    ? `calc(env(safe-area-inset-top, 0px) + ${REFRESH_DISPLAY_H}px)`
    : "0px";

  function handleTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length !== 1) return cancelPull();
    if (sidebarOpen || isRefreshPending || document.documentElement.hasAttribute("data-gesture")) return cancelPull();
    if (isEditingField(e.target) || isEditingField(document.activeElement)) return cancelPull();
    ptrEligibleRef.current = e.currentTarget.scrollTop <= 0 && !innerScrollOwnsPull(e.target, e.currentTarget);
    if (!ptrEligibleRef.current) return;
    touchStartYRef.current = e.touches[0].clientY;
    touchStartXRef.current = e.touches[0].clientX;
    isPullingRef.current = false;
  }

  function handleTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length !== 1) return cancelPull();
    if (isRefreshPending || !ptrEligibleRef.current) return;
    // 한 손짓은 한 동작만 맡는다. 뒤로가기의 네이티브 리스너가 React보다 먼저 방향을 정한다.
    if (document.documentElement.hasAttribute("data-gesture") || e.currentTarget.scrollTop > 0 || isEditingField(document.activeElement)) {
      return cancelPull();
    }
    const deltaY = e.touches[0].clientY - touchStartYRef.current;
    const deltaX = Math.abs(e.touches[0].clientX - touchStartXRef.current);
    if (!isPullingRef.current) {
      if (Math.hypot(deltaX, deltaY) < LOCK_DISTANCE) return;
      if (deltaY <= deltaX) return cancelPull();
      // 놓은 직후 다시 당겨도 보이는 위치에서 시작한다. 새로고침 기준 거리는 새 손짓만 센다.
      const surface = surfaceRef.current;
      const parent = surface?.parentElement;
      const y = surface && parent ? surface.getBoundingClientRect().top - parent.getBoundingClientRect().top : 0;
      pullOrigin.current = Math.max(0, y);
      isPullingRef.current = true;
      if (pullTimer.current !== null) window.clearTimeout(pullTimer.current);
      pullTimer.current = null;
      pullRate.current ??= requestSwipeRate(window);
    }
    const ready = deltaY >= PULL_THRESHOLD;
    if (ready !== (pullDistanceRef.current >= PULL_THRESHOLD)) {
      setReadyToRefresh(ready);
      if (ready) haptic("light");
    }
    pullDistanceRef.current = Math.max(0, deltaY);
    paintPull(surfaceRef.current, pullIndicator.current, pullDistanceRef.current, true, pullOrigin.current);
  }

  // PC 「모바일 보기」(iframe) 안에서는 마우스로 끌어내려도 당겨서 새로고침(2026-10-15 사용자 지적 — 마우스는 터치 이벤트가 없어
  // 미리보기에서만 안 됐다). 마우스 포인터를 손가락처럼 같은 처리로 넘긴다. 진짜 폰 · 태블릿 칸(data-pane)에는 영향 없음.
  const inPreviewRef = useRef(false);
  useEffect(() => {
    try {
      inPreviewRef.current = window.self !== window.top && !document.documentElement.hasAttribute("data-pane");
    } catch {
      inPreviewRef.current = true; // 다른 출처 부모 — 그래도 미리보기다.
    }
  }, []);
  const asTouch = (e: React.PointerEvent<HTMLDivElement>) =>
    ({ target: e.target, currentTarget: e.currentTarget, touches: [{ clientX: e.clientX, clientY: e.clientY }] }) as unknown as React.TouchEvent<HTMLDivElement>;
  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== "mouse" || e.button !== 0 || !inPreviewRef.current) return;
    mouseDragRef.current = true;
    suppressClickRef.current = false;
    handleTouchStart(asTouch(e));
  }
  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!mouseDragRef.current) return;
    handleTouchMove(asTouch(e));
    if (isPullingRef.current) {
      suppressClickRef.current = true;
      e.preventDefault(); // 끄는 동안 글자 선택 안 되게
    }
  }
  function handlePointerUp() {
    if (!mouseDragRef.current) return;
    mouseDragRef.current = false;
    handleTouchEnd();
  }

  function handlePointerCancel() {
    // 실제 터치 스크롤에서도 pointercancel이 먼저 오므로 마우스 미리보기만 처리한다.
    if (mouseDragRef.current) cancelPull();
  }

  function handleTouchEnd(e?: React.TouchEvent<HTMLDivElement>) {
    if (e?.touches.length) return cancelPull();
    ptrEligibleRef.current = false;
    if (!isPullingRef.current) return;
    const dist = pullDistanceRef.current;
    const suppressClick = suppressClickRef.current;
    cancelPull();
    suppressClickRef.current = suppressClick;
    if (dist >= PULL_THRESHOLD && !isEditingField(document.activeElement)) {
      haptic("light");
      startRefreshTransition(() => { router.refresh(); });
    }
  }

  // ─────────────────────────────────────────────────────────────────────────

  useEffect(() => {
    // 이 앱은 overflow-hidden 셸과 안쪽 스크롤 컨테이너를 쓰며
    // 창 스크롤을 쓰지 않는다. window "scroll" 이나 "resize" 를 들으면
    // 매번 scrollY=0 이 넘어와 headerVisible→true 로 되돌리고
    // 스크롤 뒤로 숨김을 취소해 버린다. 캘린더 뷰가 보내는 커스텀 mobile-shell-scroll 이벤트와
    // 콘텐츠 div 의 onScroll 핸들러만 쓴다.
    const onShellScroll = (event: Event) => {
      const detail = event as CustomEvent<{ scrollTop?: number }>;
      if (typeof detail.detail?.scrollTop !== "number") return;
      requestVisibilityUpdate(detail.detail.scrollTop);
    };

    window.addEventListener("mobile-shell-scroll", onShellScroll as EventListener);

    return () => {
      window.removeEventListener("mobile-shell-scroll", onShellScroll as EventListener);
    };
  }, [requestVisibilityUpdate]);

  // 열린 메뉴를 왼쪽으로 밀어 닫기(2026-10-21 네이티브 점검) — docs/product/16-mobile-navigation.md 「메뉴 끌어 닫기」.
  useDrawerDragClose({ revealRef, drawerRef, onOpen: openSidebar, onClose: closeSidebar, open: sidebarOpen });

  useEffect(() => {
    if (!sidebarOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !orgSheetOpen) {
        closeSidebar();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeSidebar, sidebarOpen, orgSheetOpen]);

  useEffect(() => () => clearSidebarChromeTimer(), [clearSidebarChromeTimer]);

  // 스와이프 엔진은 화면마다 한 번 붙는다 — 최신 router · 사용자는 ref 로 본다.
  const swipeDepsRef = useRef({ router, userId: session?.user.id ?? "" });
  useEffect(() => {
    swipeDepsRef.current = { router, userId: session?.user.id ?? "" };
  });

  // 화면 스와이프 뒤로가기(2026-10-08) — 제스처 엔진을 붙이고, 이 화면의 복제본을 한가할 때 만들어 두었다가 떠날 때 맡긴다
  // (다음 화면에서 밀 때 아래에 깔린다). 뒤로 떠날 때(기록 번호가 줄었을 때)는 맡기지 않는다 — 그 화면으로 다시 「뒤로」 올
  // 일이 없다. 2분할 칸 안에서는 둘 다 하지 않는다. docs/product/16-mobile-navigation.md 「뒤로가기 — 화면 스와이프」
  useLayoutEffect(() => {
    const main = mainRef.current;
    const surface = surfaceRef.current;
    if (placeholder || !main || !surface || document.documentElement.hasAttribute("data-pane")) return;
    const ownIndex = getHistoryIndex();
    const ownUrl = getHistoryUrl(ownIndex);
    const capture = trackScreen(main, swipeDepsRef.current.userId);
    const detach = attachSwipeBack({
      isSwipeScreen: () => canStartSwipeBack(window.location.pathname),
      main,
      replace: (url) => swipeDepsRef.current.router.replace(url),
      surface,
    });
    return () => {
      detach();
      if (ownUrl && getHistoryIndex() >= ownIndex) capture.commit(ownIndex, ownUrl);
      capture.dispose();
    };
  }, [placeholder]);

  // 2분할 오른쪽 칸(`html[data-pane]`) 안이면 주소가 바뀔 때마다 부모 목록에 알린다 — 상세 밖으로 가면 부모가 칸을 닫는다.
  useEffect(() => {
    if (!document.documentElement.hasAttribute("data-pane")) return;
    window.parent.postMessage(
      { kind: "nav", path: window.location.pathname + window.location.search, type: SPLIT_PANE_MESSAGE },
      window.location.origin,
    );
  }, [pathname]);

  // 시트가 닫힐 때(어떤 닫기 경로든) 바뀐 하단 바 편집을 저장한다.
  useEffect(() => {
    if (editingTabs) {
      sheetWasOpenRef.current = true;
      return;
    }
    if (!sheetWasOpenRef.current) return;
    sheetWasOpenRef.current = false;

    if (JSON.stringify(navTabIds) === JSON.stringify(savedNavRef.current)) {
      return;
    }
    const next = navTabIds;
    const previous = savedNavRef.current;
    savedNavRef.current = next;
    startNavSave(async () => {
      // 오프라인 · 서버 오류로 액션이 던지면 오류 화면으로 튕기지 않게 잡는다(2026-10-26). 실패하면 탭을 저장 전으로 되돌리고 알린다.
      let ok = false;
      try {
        ok = (await updateBottomNavTabs(next)).ok;
      } catch {
        ok = false;
      }
      if (ok) {
        router.refresh();
        return;
      }
      if (savedNavRef.current === next) savedNavRef.current = previous;
      setNavTabIds((current) => (current === next ? previous : current));
      haptic("error");
      setNavSaveFailed(true);
    });
  }, [editingTabs, navTabIds, router, startNavSave]);

  // 「유라 다시 보이기」 메뉴 줄 — 오늘 숨겼을 때만(볼 수 있는 사람 · 회사 AI 켜짐).
  const yuraRestore = useYuraRestore(
    "mobile",
    session?.user.id ?? "",
    session?.organization?.id ?? "",
    Boolean(session?.capabilities.includes("guest_messages.view")),
  );

  // 「유라에게 묻기」 메뉴 줄 — 손님 메시지 권한과 상관없이 회사 AI 가 켜져 있으면(서버 한 장의 chat). 51b §12-1.
  const yuraChat = useYuraChatEntry(session?.user.id ?? "", session?.organization?.id ?? "");

  // 떠 있는 유라가 셸 머리(스크롤) · 메뉴(열림 ~ 닫히는 움직임 끝)를 따라 숨게 — html 속성 두 개로만 알린다.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.shellChrome = headerVisible ? "shown" : "hidden";
    if (sidebarChromeLocked) root.dataset.shellMenu = "";
    else delete root.dataset.shellMenu;
  }, [headerVisible, sidebarChromeLocked]);
  useEffect(
    () => () => {
      delete document.documentElement.dataset.shellChrome;
      delete document.documentElement.dataset.shellMenu;
    },
    [],
  );

  if (!session) return null;

  void appearance;

  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  // 서랍(폰 · 폴드 레일의 햄버거)과 태블릿 사이드바(서랍 없음)가 같은 줄을 쓴다.
  const yuraActionItems = [
    ...(yuraChat.visible
      ? [{ id: "yura-chat", label: dictionary.guestMessages.assist.yura.float.askYura, icon: MessageCircle, onSelect: yuraChat.open }]
      : []),
    ...(yuraRestore.visible
      ? [{ id: "yura-restore", label: dictionary.guestMessages.assist.yura.float.showAgain, icon: Eye, onSelect: yuraRestore.restore }]
      : []),
  ];
  // 회사 바꾸기(PMS 0-B UI) — 서버가 실은 목록(2곳 이상일 때만 줄 · 시트가 그려진다).
  const orgSwitchData: MobileOrgSwitchData = {
    copy: {
      chooseCompany: dictionary.orgSwitch.chooseCompany,
      failed: dictionary.orgSwitch.failed,
      moreCount: dictionary.orgSwitch.moreCount,
      switchCompany: dictionary.orgSwitch.switchCompany,
      switching: dictionary.orgSwitch.switching,
      unavailable: dictionary.orgSwitch.unavailable,
    },
    currentId: session.organization.id,
    organizations: displaySwitchableOrganizations(session),
    roleLabels: dictionary.roles,
  };

  // 사용자 맞춤 하단 탭을 가운데 FAB 기준 왼쪽 / 오른쪽으로 나눈다.
  // 권한이 붙은 항목은 권한이 없으면 하단 바에 고정돼 있어도 그리지 않는다(운영 관리자 메뉴는 애초에 후보가 아니다).
  // 판매 캘린더 페이지는 권한 키에 더해 **관리자 웹 역할**도 요구한다(쓰기 액션이 `requireAdminSession` 을 거친다).
  // 메뉴도 같은 두 조건으로 거른다 — 키만 받은 현장 역할에게 메뉴를 보여 주면 눌러도 홈으로 튕긴다(2026-10-01).
  // 설정 › 연결(0-C-3)도 같은 두 조건(서버 액션이 관리자 세션을 거친다) — 사이드 메뉴도 이 필터를 쓴다.
  // 합친 메뉴 줄(0-H)은 탭 하나라도 보이면 보이고, 첫 탭을 못 보면 보이는 탭 화면 모양으로(`presentMobileNavItems`).
  const opsNavItems = presentMobileNavItems(mobileOpsAdminNavigation, session);
  const bottomItems = presentMobileNavItems(resolveBottomNavItems(navTabIds), session);
  const menuItems = mobileDrawerItems(session);
  const drawerActive = /^\/mobile\/complaints(?:\/|$)/.test(pathname) ? "complaints" : activeItem;
  const drawerBadges = withDrawerBadges(badges, rawBadges);
  // 로그(2026-12-07) — 메뉴 서랍 맨 아래(계정 설정 · 문의 · 버그 신고 위) · 태블릿 사이드바 운영 묶음 뒤. 권한 없으면 빈 목록.
  const pinnedNavItems = presentMobileNavItems([mobileNavActivityLog], session);
  const splitAt = Math.ceil(bottomItems.length / 2);
  const leftTabs = bottomItems.slice(0, splitAt);
  const rightTabs = bottomItems.slice(splitAt);
  const topChromeVisible = headerVisible;

  const renderTab = (item: (typeof bottomItems)[number]) => {
    const Icon = item.icon;
    const isActive = item.id === activeItem;
    const count = badges[item.id] ?? 0;
    return (
      <Link
        key={item.id}
        aria-current={isActive ? "page" : undefined}
        className={cn("tabbar__item", isActive && "is-active")}
        href={item.href}
        // 이미 있는 탭을 다시 누르면 **그 탭의 기본 화면으로 되돌린다**(네이티브 앱 관례).
        //
        // 예전에는 스크롤만 맨 위로 올렸는데, 목록 화면은 `?view=` `?date=` `?month=` 같은 쿼리로
        // 상태를 들고 있어서 "완료·기록 탭을 보다가 투두이스트를 다시 눌렀는데 그대로"인 상황이
        // 됐다. 지금 URL 이 탭 기본 주소와 다르면 기본 주소로 이동해 필터·뷰를 초기화하고,
        // 이미 기본 주소면 맨 위로 스크롤한다(더 되돌릴 상태가 없으므로).
        onClick={(event) => {
          if (!isActive) return;
          event.preventDefault();
          haptic("light");
          setSidebarOpen(false);

          const el = scrollElRef.current;
          const reduce =
            typeof window !== "undefined" &&
            window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          const current = window.location.pathname + window.location.search;

          // 같은 경로를 다시 누르면 셸이 그대로 남아 캡처 단계의 탭 방향이 다음 상세 이동으로 넘어간다.
          // 하위 화면에서 탭 첫 화면으로 돌아갈 때만 기존 탭 방향을 유지한다.
          if (window.location.pathname === item.href.split("?")[0]) clearNavDirection();
          if (current !== item.href) {
            // 되돌아갈 때 예전 스크롤 위치가 복원되면 "리셋"이 아니게 되므로 저장분을 버린다.
            SCROLL_POSITIONS.delete(item.href);
            el?.scrollTo({ top: 0, behavior: "auto" });
            router.push(item.href);
            return;
          }

          el?.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
          // 전체 화면을 다시 만들면 입력하던 글과 첨부가 사라진다. 필요한 화면만 보기 상태를 되돌린다.
          window.dispatchEvent(new CustomEvent("foldy:tab-retap", { detail: item.id }));
        }}
      >
        <span className="ico">
          {/* 왼쪽 레일 · 사이드바와 같은 고르기 — 그림 표(`NAV_GLYPHS`)에 없으면 메뉴 아이콘 그대로(크기는 globals.css). */}
          {NAV_GLYPHS[item.glyph ?? item.id] ?? <Icon aria-hidden="true" data-menu-icon="" />}
          {count > 0 && <span className="tabbar__dot"><span className="sr-only">{count}</span></span>}
        </span>
        {/* 탭바만 축약형을 쓴다 — 사이드 메뉴·편집 시트는 정식 이름 그대로. */}
        <span className="lbl">{getNavigationTabLabel(item, locale)}</span>
      </Link>
    );
  };

  return (
    <main
      aria-label={title}
      className="h-dvh overflow-hidden bg-background text-foreground"
      ref={mainRef}
    >

      {/* 하단 탭 저장 실패 알림 — 셸(당겨서 새로고침으로 transform 이 걸리는 판) 밖에 두어 화면 기준으로 고정한다. */}
      {navSaveFailed ? <ShellErrorToast onDismiss={dismissNavSaveFailed} noTabBar={staffApp && (!tabBarOverlay || hideBottomNav)} text={dictionary.common.bottomNavSaveFailed} /> : null}

      {/* 떠 있는 유라 — 보이기는 서버(손님 메시지 보기 단계 AND 회사 AI 켜짐), 셸마다 한 번. 16 「떠 있는 유라」.
          유라가 안 보이는 스태프도 회사 AI 가 켜져 있으면 메뉴 줄로 여는 채팅은 여기서 붙는다. */}
      <YuraFloat
        surface="mobile"
        userId={session.user.id}
        organizationId={session.organization.id}
        copy={dictionary.guestMessages}
        canView={session.capabilities.includes("guest_messages.view")}
      />

      {/* Option-B PTR 표시기 — 맨 위 고정, 셸 전체가 내려오면서 드러난다 */}
      {/* 셸(헤더 + 콘텐츠 + 하단 내비)이 함께 이동하고, 이 고정 레이어가
          그 위에 열리는 틈을 채운다. 배경을 캔버스와 맞춰 드러나는 모습이 매끄럽다. */}
      <div
        aria-atomic="true"
        aria-live="polite"
        data-ptr-indicator=""
        // 당기는 동안 바뀌는 띠 — 스와이프 뒤로가기 밑그림 다시 찍기에서 뺀다(snapshot-store).
        data-snapshot-ignore=""
        className="pointer-events-none fixed inset-x-0 top-0 z-[1] flex flex-col items-center justify-start bg-background"
        style={{
          height: `calc(env(safe-area-inset-top, 0px) + ${REFRESH_DISPLAY_H}px)`,
          // 셸이 내려올 때 보이도록 콘텐츠를 노치/상태 바 아래로 민다.
          paddingTop: "env(safe-area-inset-top, 0px)",
        }}
      >
        {/* 로고 막대(2026-10-15, 시안 Motion-C-Pull-Phone) — 당긴 만큼 위에서부터 하나씩, 다 모이면 딸깍,
            새로고침 중엔 공용 로더처럼 숨 쉼. 막대 묶음은 벌어진 틈의 가운데에 둔다. */}
        <span
          aria-hidden="true"
          ref={pullIndicator}
          className={cn("ptrb-w", isReadyToRefresh && !isRefreshPending && "is-ready")}
          style={{
            translate: `0 ${isRefreshPending ? REFRESH_DISPLAY_H / 2 - 25 : 0}px`,
            transition: LOGO_RETURN,
          }}
        >
          <span className={cn("ptrb", isRefreshPending && "is-busy")}>
            {[0, 1, 2].map((k) => {
              const v = isRefreshPending ? 1 : 0;
              return (
                <i
                  key={k}
                  style={{
                    opacity: v,
                    transform: barTransform(v),
                    transition: BAR_RETURN,
                  }}
                />
              );
            })}
          </span>
        </span>
        <span className="sr-only">
          {isRefreshPending
            ? dictionary.mobile.homeRefreshing
            : isReadyToRefresh
              ? dictionary.mobile.homeReleaseToRefresh
              : ""}
        </span>
      </div>

      {/* 폰 = 430px 한 줄. 넓은 화면(`fold:`)은 폭 전부 — 왼쪽 레일/사이드바 + 본문(2026-10-05 태블릿 · 폴드 적응형). */}
      <div
        data-shell-frame=""
        ref={revealRef}
        data-reveal={sidebarOpen ? "open" : "closed"}
        // 탭바 · 사이드 메뉴 · 레일에서 고른 이동은 탭 전환 — 화면을 밀어 넣지 않고 내용만 바꾼다(네이티브 탭바).
        onClickCapture={(event) => {
          const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
          if (link?.closest(".tabbar, aside, [data-shell-sidenav]")) setNavDirection("tab");
          // 합친 메뉴의 화면 탭 줄(`SectionTabs`, 0-H)도 탭 전환 — 지금 탭을 다시 누르면 이동이 없어 방향을 남기지 않는다(다음 이동의 밀어 넣기가 사라짐).
          else if (link?.closest("[data-section-tabs]") && link.getAttribute("aria-current") !== "page") setNavDirection("tab");
        }}
        className={cn(
          "relative mx-auto flex h-full w-full flex-col overflow-hidden fold:max-w-none fold:flex-row",
          wide ? "max-w-none" : "max-w-[430px]",
        )}
      >
        {staffApp ? null : (
        <aside
          aria-label={dictionary.common.menu}
          // 열려 있을 때만 — 앱(Android) 뒤로가기 버튼이 먼저 메뉴를 닫게 한다(NativeShellBridge, 2026-10-06).
          data-native-back-overlay={sidebarOpen ? "" : undefined}
          // 닫혀 있으면 화면 밖에 있어도 화면 읽기(VoiceOver · TalkBack)와 키보드가 메뉴 20여 개를 본문보다 먼저 읽었다 — 닫힌 동안은 없는
          // 것으로(inert). 열려 있으면 뒤 화면을 읽지 않게 모달로 알린다(2026-10-22 접근성 점검).
          inert={!sidebarOpen}
          role={sidebarOpen ? "dialog" : undefined}
          aria-modal={sidebarOpen ? true : undefined}
          ref={drawerRef}
          className="reveal-menu flex flex-col overflow-hidden bg-background px-4 text-foreground"
          tabIndex={-1}
        >
          <MobileMenuPanel
            initialGroup=""
            activeItem={drawerActive}
            session={session}
            badges={drawerBadges}
            frequentItems={bottomItems}
            labels={{
              accountSettings: dictionary.common.accountSettings,
              clear: dictionary.common.clear,
              close: dictionary.common.close,
              comms: dictionary.common.menuGroupComms,
              frequent: dictionary.common.menuFrequent,
              search: dictionary.common.menuSearch,
              searchEmpty: dictionary.common.menuSearchEmpty,
              work: dictionary.common.menuGroupWork,
            }}
            locale={locale}
            menuItems={menuItems}
            onClose={closeSidebar}
            open={sidebarOpen}
            opsItems={opsNavItems}
            pinnedItems={pinnedNavItems}
            actionItems={yuraActionItems}
            opsTitle={sidebarLabels[locale].ops}
            orgSwitch={{ ...orgSwitchData, onOpen: () => setOrgSheetOpen(true) }}
            userName={session.user.name}
            userSub={[session.organization.name, dictionary.roles[displayRoleOf(session)]].filter(Boolean).join(" · ")}
          />
        </aside>
        )}

        {staffApp ? null : <div className="reveal-shade" aria-hidden="true" onClick={closeSidebar} />}
        <div className="reveal-page flex h-full w-full flex-col fold:flex-row" inert={sidebarOpen || tabSheet !== null}>
          {/* 직원 앱 안에서는 왼쪽 레일 · 사이드바도 앱이 웹 화면 밖에 그린다 — 넓은 폭의 웹은 본문만 그린다. */}
          {staffApp ? null : (
          <MobileSideNav
            session={session}
            activeItem={drawerActive}
            badges={drawerBadges}
            editIcon={EDIT_ICON}
            labels={{
              account: dictionary.common.account,
              collapse: dictionary.common.collapseMenu,
              edit: dictionary.common.edit,
              editBottomBar: dictionary.common.editBottomBar,
              expand: dictionary.common.expandMenu,
              logout: dictionary.common.logout,
              menu: dictionary.common.menu,
              notifications: dictionary.navigation.utility.notifications,
            }}
            locale={locale}
            menuItems={menuItems}
            onEdit={openTabEditor}
            onMenu={openSidebar}
            opsItems={opsNavItems}
            pinnedItems={pinnedNavItems}
            actionItems={yuraActionItems}
            opsTitle={sidebarLabels[locale].ops}
            orgSwitch={{ ...orgSwitchData, onOpen: () => setOrgSheetOpen(true) }}
            tabItems={bottomItems}
            tabActiveItem={activeItem}
            tabBadges={badges}
            userName={session.user.name}
            userRole={dictionary.roles[displayRoleOf(session)]}
          />
          )}

          <div
            className="relative flex h-full w-full flex-col overflow-hidden bg-background pt-[env(safe-area-inset-top)] fold:min-w-0 fold:flex-1"
            // 뒤로가기와 당겨서 새로고침이 방향에 따라 번갈아 맡는 판.
            data-swipe-surface=""
            // 당겨서 새로고침이 판을 움직이는 동안 — 스와이프 뒤로가기가 시작하지 않는다(controller `canBegin`).
            data-ptr-active={isRefreshPending ? "" : undefined}
            ref={surfaceRef}
            style={{
              // z-index: 2 로 이 쌓임 맥락을 고정 PTR 표시기(z-1) 위에 올려,
              // contentOffset = 0 일 때 헤더가 가려지지 않게 한다. 당기는 동안에는 셸이
              // 내려가며 맨 위 틈으로 표시기가 드러난다.
              zIndex: 2,
              translate: `0 ${shellY}`,
              // 새로고침 뒤 0px을 지나 위로 튀면 하단에 틈이 생기므로 제자리에서 멈춘다.
              transition: PULL_RETURN,
              willChange: isRefreshPending ? "transform" : "auto",
            }}
          >
            {/* 상단 바 — OVERLAY(하단 탭 바와 같은 방식). 예전에는 흐름 안의 h-16
                블록이었고 안쪽 내용만 스크롤하면 흐려져서 64px 자리가 계속 차지됐다.
                이제는 절대 위치로 놓여 아래로 스크롤하면 완전히 위로 올라가고(위로 스크롤하면 다시 내려와),
                콘텐츠가 그 공간을 되찾는다 — 하단 바와 똑같다. 스크롤
                컨테이너는 이를 비키도록 항상 같은 위 패딩을 가지므로 레이아웃이 튀지
                않는다(높이는 변하지 않고 오버레이만 움직인다). */}
            <div
              data-shell-top=""
              className={cn(
                "absolute inset-x-0 top-[env(safe-area-inset-top)] z-30 h-16 overflow-hidden border-0 motion-reduce:transition-none!",
                // 넓은 화면은 레일 · 사이드바가 메뉴 · 알림 · 내 정보를 맡는다(직원 앱 안에서는 앱이 그리는 레일 · 사이드바).
                "fold:hidden",
                !topChromeVisible && "pointer-events-none",
              )}
              style={{
                transform: topChromeVisible
                  ? "translateY(0)"
                  : "translateY(calc(-100% - env(safe-area-inset-top)))",
                // 상단과 하단은 나타날 때와 사라질 때 같은 속도로 움직인다.
                transition: "transform var(--dur-chrome) var(--ease-panel)",
              }}
            >
              <div
                className="relative h-16 bg-background px-4 pt-2"
                // 넓은 모드는 가로 화면에서 노치 · 카메라 옆까지 간다 — 그 밑에 메뉴 버튼이 숨지 않게 안전 영역만큼 민다.
                style={wide ? { paddingLeft: "calc(1rem + env(safe-area-inset-left))", paddingRight: "calc(1rem + env(safe-area-inset-right))" } : undefined}
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-[linear-gradient(180deg,var(--background)_0%,color-mix(in_oklab,var(--background)_82%,transparent)_55%,transparent_100%)]"
                />
                {/* 세 줄 메뉴(가운데 짧게) · 가운데 작은 제목(큰 제목이 스크롤로 사라졌을 때만) · 알림 · 내 이니셜 동그라미.
                    예전 왼쪽 「Foldy」 글자는 뺐다(HIG 다듬기 2차 — 위 줄에는 앱 이름 대신 화면 이름). */}
                <span
                  aria-hidden={!largeTitleGone}
                  className={cn("shell-title", largeTitleGone && compactTitle && "is-on")}
                >
                  {compactTitle}
                </span>
                <div className="relative flex h-12 w-full items-center justify-between pr-1">
                  <div className="relative z-10 flex items-center gap-1">
                    <button
                      aria-label={dictionary.common.menu}
                      className="flex size-11 items-center justify-center rounded-[12px] text-foreground transition-colors hover:bg-black/[0.04]"
                      // 끌어서 서랍 열기의 손잡이 — 직원 앱 안에는 서랍이 없어 손잡이도 없다(누르면 앱 메뉴 신호만).
                      data-reveal-handle={staffApp ? undefined : ""}
                      // 앱이 레일 · 사이드바를 그리는 폭인데 웹 폭이 폰 배치로 떨어지면(웹 폭 = 기기 폭 − 앱 레일) 메뉴가 두 개가 된다 —
                      // 앱이 `html[data-staff-app-nav="rail"]` 을 달면 이 단추와 알림 · 내 정보를 숨긴다(globals.css). 화면 제목은 남는다.
                      data-staff-app-menu={staffApp ? "" : undefined}
                      data-swipe-back="off"
                      aria-expanded={staffApp ? undefined : sidebarOpen}
                      onClick={openSidebar}
                      type="button"
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M3 6h18M3 12h12M3 18h18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                      </svg>
                    </button>
                  </div>

                  {/* 알림 벨 — 상단 바 바로가기, 프로필 왼쪽. 앱이 레일을 그리는 동안은 햄버거와 함께 숨는다(앱 레일이 맡음). */}
                  <div className="relative z-10 flex items-center gap-1.5" data-staff-app-menu={staffApp ? "" : undefined}>
                    <Link
                      aria-label={dictionary.navigation.utility.notifications}
                      className="relative flex size-[38px] items-center justify-center text-[#3a3746] transition-colors hover:text-foreground"
                      href="/mobile/notifications"
                    >
                      <Bell className="size-[21px]" aria-hidden="true" />
                      {(badges.notifications ?? 0) > 0 ? (
                        <span
                          aria-label={String(badges.notifications)}
                          className="absolute right-[6px] top-[6px] flex min-w-[14px] items-center justify-center rounded-full bg-rose-500 px-[3px] text-[9px] font-semibold leading-[14px] text-white"
                        >
                          {(badges.notifications ?? 0) > 99 ? "99+" : badges.notifications}
                        </span>
                      ) : null}
                    </Link>
                    <Link
                      aria-label={dictionary.onboarding.profileTitle}
                      className="flex size-[38px] items-center justify-center"
                      href="/account?mode=mobile"
                    >
                      <span className="flex size-[34px] items-center justify-center rounded-full bg-[#ede7fc] text-[13px] font-semibold text-[#5a30cf]">
                        {Array.from(session.user.name?.trim() || "·")[0]}
                      </span>
                    </Link>
                  </div>
                </div>
              </div>
            </div>

            {/* Pull-to-refresh 래퍼 — 콘텐츠는 평소처럼 스크롤된다. 위의 바깥 셸 div 가
                translateY 를 가지므로 크롬 전체(헤더 + 콘텐츠 + 하단 내비)가 함께
                내려온다(Option-B 전체 화면 당기기). 맨 위의 고정 표시기는
                셸이 내려가면서 드러난다. 여기에는 translateY 가 없고 그라디언트 커튼도 필요 없다. */}
            <div className="relative flex-1 overflow-hidden">
              <OfflinePill label={dictionary.common.offlineBanner} />
              {/* B1 앱 아이콘 숫자 맞추기(문서 24b §8) — 그리는 것 없음 */}
              {session ? <AppBadgeSync /> : null}
              <div
                data-shell-scroll=""
                data-tabbar={(staffApp && !tabBarOverlay) || hideBottomNav || !topChromeVisible ? "hidden" : "shown"}
                // 직원 앱의 하단 탭 화면 — 앱 탭 바가 웹 위에 겹치는 동안만 아래 여백 · `--tabbar-h` 를 비운다(globals.css).
                data-staff-app-tabs={staffApp && !hideBottomNav ? "" : undefined}
                className={cn(
                  "h-full overflow-y-auto overscroll-y-contain bg-background px-5 pt-[84px] text-foreground fold:px-7 fold:pt-6",
                  // 가로 이동은 브라우저가 쓰지 않는다 — 화면 스와이프 뒤로가기의 touchmove 를 언제나 막을 수 있게(안쪽 가로 스크롤 영역은 그대로).
                  "touch-pan-y touch-pinch-zoom",
                  // 스크롤바를 숨긴다. 실제 기기에서는 쉴 때 보이지 않는 오버레이 스크롤바인데,
                  // 데스크톱(그리고 어드민의 아이폰 모양 미리보기)에서는 항상 자리를 차지하는 막대가
                  // 생겨 폭 390px 중 15px 을 먹고 기기처럼 보이지도 않는다.
                  // 같은 파일의 측면 메뉴 스크롤러가 이미 이렇게 하고 있다 — 그쪽에 맞춘다.
                  "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
                  // 직원 앱 안에는 웹 탭 바가 없다 — 탭 바만큼 비우던 아래 여백을 두지 않는다(아래 안전 영역은 앱 탭이 맡는다).
                  // 앱 탭 바가 웹 위에 겹치면 globals.css 가 `data-staff-app-tabs` 를 보고 웹 탭 바가 있을 때와 같은 여백을 준다.
                  hideBottomNav ? "pb-8" : staffApp ? "pb-8 fold:pb-10" : "pb-[124px] fold:pb-10",
                )}
                onScroll={handleContentScroll}
                // 넓은 모드(가로 · 폴드) — 본문도 노치 · 카메라 옆 안전 영역만큼 안쪽으로(세로에서는 0 이라 그대로).
                style={wide ? { paddingLeft: "calc(1.25rem + env(safe-area-inset-left))", paddingRight: "calc(1.25rem + env(safe-area-inset-right))" } : undefined}
                onTouchEnd={handleTouchEnd}
                onTouchCancel={cancelPull}
                onTouchMove={handleTouchMove}
                onTouchStart={handleTouchStart}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={handlePointerUp}
                onPointerCancel={handlePointerCancel}
                onClickCapture={(e) => {
                  // 끌어내린 뒤 손을 뗀 자리가 링크여도 열리지 않게.
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false;
                    e.preventDefault();
                    e.stopPropagation();
                  }
                }}
                ref={scrollElRef}
              >
                {/* 아직 넓은 화면용으로 다듬지 않은 화면은 가운데 760px 한 줄로(폰 화면이 끝없이 늘어나지 않게). `wide` 화면은 폭 전부. */}
                <div
                  className={cn(wide ? undefined : cn("fold:mx-auto fold:max-w-[760px]", split && "tablet:max-w-none"), entranceClass)}
                  data-shell-column=""
                  // 끝나면 클래스를 뗀다 — `animation-fill-mode: both` 가 남기는 transform 이 이 칸을 `position: fixed` 자손의
                  // 기준 상자로 만든다(스와이프 뒤로가기 · 시트 · 고정 막대).
                  onAnimationEnd={(event) => {
                    if (event.target === event.currentTarget) setEntranceDone(true);
                  }}
                >
                  <BottomTabEditContext.Provider value={openTabEditor}>{children}</BottomTabEditContext.Provider>
                </div>
              </div>
            </div>

            {hideBottomNav ? null : staffApp ? (
              <StaffTabBarSlot known={tabBarMode !== null} visible={topChromeVisible} wide={wide} />
            ) : (
              <nav
                aria-label={dictionary.common.tabBarLabel}
                className={tabBarClassName(topChromeVisible, wide)}
                style={tabBarStyle(topChromeVisible)}
              >
                <div className="tabbar__side">{leftTabs.map(renderTab)}</div>
                <button
                  aria-label={locale === "ja" ? `${quickActionTabLabel[locale]}（${dictionary.mobile.homeQuickActionsTitle}）` : dictionary.mobile.homeQuickActionsTitle}
                  aria-haspopup="dialog"
                  aria-expanded={tabSheet !== null}
                  className="tabbar__fab"
                  onClick={() => openTabSheet("quick")}
                  type="button"
                >
                  <span className="circle"><Plus aria-hidden="true" size={28} strokeWidth={1.8} /></span>
                  <span className="lbl">{quickActionTabLabel[locale]}</span>
                </button>
                <div className="tabbar__side">{rightTabs.map(renderTab)}</div>
              </nav>
            )}

            {tabSheet && (
              <BottomSheet
                ariaLabel={editingTabs ? dictionary.common.editBottomBar : dictionary.mobile.homeQuickActionsTitle}
                header={
                  <div className="te-head">
                    <p className="te-head__title" ref={tabTitle} tabIndex={-1}>
                      {editingTabs ? dictionary.common.tabEditTitle : dictionary.mobile.homeQuickActionsTitle}
                    </p>
                    {editingTabs && <p className="te-head__sub">{dictionary.common.tabEditSub}</p>}
                  </div>
                }
                onClose={closeTabSheet}
              >
                {editingTabs ? (
                  <TabEditor
                    candidates={presentMobileNavItems(customizableBottomNavItems, session)}
                    ids={navTabIds}
                    labels={{
                      addable: dictionary.common.tabEditAddable,
                      done: dictionary.common.tabEditDone,
                      full: dictionary.common.bottomBarFull,
                      remove: dictionary.common.tabEditRemove,
                    }}
                    locale={locale}
                    setIds={setNavTabIds}
                  />
                ) : (
                  <QuickActions
                    locale={locale}
                    capabilities={session.capabilities}
                    onNavigate={closeTabSheet}
                    onEdit={openTabEditor}
                  />
                )}
              </BottomSheet>
            )}

            {/* 회사 고르기 시트 — 서랍 줄 · 태블릿 사이드바 줄이 함께 쓰는 하나. */}
            <OrgSwitchSheet data={orgSwitchData} onClose={() => setOrgSheetOpen(false)} open={orgSheetOpen} />

          </div>
        </div>
      </div>
    </main>
  );
}
