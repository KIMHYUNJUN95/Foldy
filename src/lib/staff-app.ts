/**
 * 직원 앱(React Native) 안 웹 화면 — 웹이 앱에 신호를 보내는 한 곳. **순수하다**(React 없음).
 *
 * 도메인 계약: docs/product/16-mobile-navigation.md 「직원 앱(React Native) 안 웹 화면」 · 신호 모양은
 * `src/lib/app-api/contract/web-bridge.ts`.
 *
 * 앱 표시(UA `FoldyStaff/x.y.z`)는 화면 모양에만 쓴다 — 권한 · 로그인 판정에 쓰지 않는다. 지금 Capacitor 앱(`StayOpsApp`)과는
 * 다른 앱이라 `src/lib/native-app.ts` 의 판정과 섞지 않는다.
 */
import { isStaffAppUserAgent, type StaffWebMessage } from "@/lib/app-api/contract/web-bridge";
import type { VisibilityDocument } from "@/lib/while-visible";

export { isStaffAppUserAgent };

/** 서버가 첫 그림 전에 `<html>` 에 다는 표시 — CSS(`globals.css`)와 화면이 같은 값을 본다. */
export const STAFF_APP_HTML_ATTR = "data-staff-app";

/**
 * 앱이 `<html>` 에 다는 표시 — 앱이 왼쪽 레일 · 사이드바를 그리는 동안 `data-staff-app-nav="rail"`, 아니면 없음.
 * 웹 폭은 기기 폭에서 앱 레일을 뺀 값이라 웹의 `fold:` 기준이 앱과 어긋날 수 있다(기기 640 → 웹 562 = 폰 배치). 그때 웹 머리줄의
 * 햄버거 · 알림 · 내 정보가 앱 레일과 겹치지 않게 CSS(`globals.css`)가 이 표시로 숨긴다. 표시가 없으면 그대로 보인다(햄버거는 눌러도 앱 메뉴).
 */
export const STAFF_APP_NAV_ATTR = "data-staff-app-nav";

/**
 * 앱이 `<html>` 에 다는 표시 — 앱이 탭 바를 웹 화면 **위에 겹쳐** 그리는 동안 `data-staff-app-tabbar="overlay"` 와
 * `--staff-app-tabbar-h`(px, 아래 안전 영역 포함). 겹쳐 그릴 줄 아는 앱이지만 지금은 탭 바가 없으면(레일 · 사이드바 · 자판) 다른 값(`off`).
 * 아예 없으면 탭 바를 웹 화면 아래에 따로 두는 옛 앱(1.0.0) — 아무것도 달라지지 않는다. 자리 계산은 `globals.css` 한 곳.
 */
export const STAFF_APP_TABBAR_ATTR = "data-staff-app-tabbar";
export const STAFF_APP_TABBAR_OVERLAY = "overlay";

/**
 * 폰에서 하단 탭 자리를 덮는 웹 막대 — 알림 선택 · 투두 선택 · 판매 캘린더 선택 도구줄. 웹에서는 웹 탭 바를 덮거나 내리지만 앱의 탭 바는
 * 웹 위에 있어 거꾸로 막대를 가린다. 떠 있는 동안 앱 탭 바를 치운다(`chrome.scrolled`). 시트 · 창은 여기 넣지 않는다(`modal` 신호).
 */
export const STAFF_APP_TABBAR_COVER_SELECTOR = ".nfw-bar, .tkw-selact, .mops-dock";

type BridgeWindow = {
  ReactNativeWebView?: { postMessage?: (data: string) => void };
  self?: unknown;
  top?: unknown;
  document?: { documentElement?: { hasAttribute?: (name: string) => boolean } };
};

/** 맨 위 창인가 — 2분할 오른쪽 칸 · 미리보기(iframe) 안에서는 신호를 보내지 않는다(칸의 상세 화면이 목록 화면의 탭을 끄지 않게). */
function isTopFrame(win: BridgeWindow): boolean {
  try {
    if (win.self !== win.top) return false;
  } catch {
    return false;
  }
  return !win.document?.documentElement?.hasAttribute?.("data-pane");
}

/** 신호를 받을 앱이 있고 맨 위 창인가 — 관찰을 붙이기 전에 본다(브라우저에서 UA 만 꾸민 경우 아무것도 돌지 않게). */
export function canPostStaffWebMessage(win?: BridgeWindow): boolean {
  const target = win ?? (typeof window === "undefined" ? undefined : (window as unknown as BridgeWindow));
  return Boolean(target && typeof target.ReactNativeWebView?.postMessage === "function" && isTopFrame(target));
}

/**
 * 앱에 신호 하나를 보낸다. 받을 앱(`window.ReactNativeWebView`)이 없으면 — 브라우저 · PWA · 지금 Capacitor 앱 — 조용히 건너뛴다.
 * 보냈으면 true.
 */
export function postStaffWebMessage(message: StaffWebMessage, win?: BridgeWindow): boolean {
  const target = win ?? (typeof window === "undefined" ? undefined : (window as unknown as BridgeWindow));
  const bridge = target?.ReactNativeWebView;
  if (!target || !bridge || typeof bridge.postMessage !== "function") return false;
  if (!isTopFrame(target)) return false;
  try {
    bridge.postMessage(JSON.stringify(message));
    return true;
  } catch {
    return false;
  }
}

/**
 * 지금 화면이 하단 탭을 보여 주는 화면인가 — 셸의 `hideBottomNav` 와 같은 판정을 그대로 뒤집는다.
 * `scrolled`(탭 바를 잠깐 치움)는 셸만 싣는다 — 셸 없는 화면은 빼고 보낸다(앱은 false 로 본다).
 */
export function staffChromeMessage(hideBottomNav: boolean, scrolled?: boolean): StaffWebMessage {
  return { v: 1, type: "chrome", tabBar: !hideBottomNav, ...(scrolled === undefined ? {} : { scrolled }) };
}

export type StaffChromeState = { hideBottomNav: boolean; pathname: string; scrolled: boolean };

/**
 * 셸 하나의 `chrome` 신호 — 셸이 새로 붙었을 때 한 번, 그 뒤로는 주소 · 탭 화면 여부 · 숨김이 **바뀔 때만** 보낸다.
 * 셸마다 새로 만든다(로딩 자리 셸 → 진짜 셸로 바뀌면 새 셸의 값으로 다시 알린다). 못 보냈으면 기억하지 않는다.
 */
export function createStaffChromeSender(post: (message: StaffWebMessage) => boolean = postStaffWebMessage) {
  let lastKey: string | null = null;
  return {
    send({ hideBottomNav, pathname, scrolled }: StaffChromeState): boolean {
      // 탭이 없는 화면에서는 숨김이 뜻이 없다 — 스크롤해도 다시 보내지 않게 늘 false.
      const message = staffChromeMessage(hideBottomNav, !hideBottomNav && scrolled);
      const key = `${pathname}\n${JSON.stringify(message)}`;
      if (key === lastKey || !post(message)) return false;
      lastKey = key;
      return true;
    },
    /** 앱이 가진 값을 믿을 수 없을 때(뒤로 가기로 되살아난 문서) — 다음 `send` 는 같은 값이어도 보낸다. */
    forget() {
      lastKey = null;
    },
  };
}

const BADGE_ID_RE = /^[A-Za-z0-9_-]{1,60}$/;
const MAX_BADGE_ITEMS = 60;

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * 셸이 가진 배지(서랍과 같은 값)를 앱에 보낼 모양으로 — 건수만. 0 이상 정수가 아닌 값 · 이상한 키는 뺀다.
 * `notifications` 는 따로 싣고, 키를 정렬해 같은 값이면 같은 글이 되게 한다(바뀔 때만 보내려고).
 */
export function staffBadgesMessage(badges: Partial<Record<string, unknown>>): StaffWebMessage {
  const items: Record<string, number> = {};
  const ids = Object.keys(badges)
    .filter((id) => id !== "notifications" && id !== "__proto__" && BADGE_ID_RE.test(id) && isCount(badges[id]))
    .sort()
    .slice(0, MAX_BADGE_ITEMS);
  for (const id of ids) items[id] = badges[id] as number;
  return { v: 1, type: "badges", notifications: isCount(badges.notifications) ? badges.notifications : 0, items };
}

/** 마지막으로 앱에 보낸 배지(누구 것 + 값) — 화면을 옮겨 셸이 새로 붙어도 같은 값은 다시 보내지 않는다(문서를 새로 읽으면 비워진다). */
let lastBadgesKey: string | null = null;

/**
 * 배지를 앱에 보낸다 — 처음 한 번, 값이 바뀔 때, 사람 · 회사가 바뀔 때만. `identity`(사용자 + 회사)는 「같은 값인가」를 가리는 데만
 * 쓰고 신호에는 싣지 않는다. 보냈으면 true.
 */
export function sendStaffBadges(identity: string, badges: Partial<Record<string, unknown>>, win?: BridgeWindow): boolean {
  const message = staffBadgesMessage(badges);
  const key = `${identity}\n${JSON.stringify(message)}`;
  if (key === lastBadgesKey) return false;
  if (!postStaffWebMessage(message, win)) return false;
  lastBadgesKey = key;
  return true;
}

/** 앱이 가진 값을 믿을 수 없을 때(그사이 다른 웹 화면이 배지를 보냈을 수 있다) — 다음 `sendStaffBadges` 는 같은 값이어도 보낸다. */
export function forgetStaffBadges(): void {
  lastBadgesKey = null;
}

/**
 * 동반 화면의 배지 보내기. 쉬는 동안 웹 탭이 앱의 배지를 바꿔 놓았을 수 있다 — 깨어나면(`woke`) 갖고 있던 옛 값은 보내지 않고,
 * 새로 읽은 값(`source` 가 다른 객체)이 오면 전과 같은 값이어도 한 번 보낸다. 읽기가 실패하면 새 값이 오지 않으므로 앱의 값이 그대로 남는다.
 */
export function createStaffBadgeCourier(win?: BridgeWindow) {
  let last: object | null = null;
  let waiting = false;
  return {
    woke() {
      waiting = true;
    },
    offer(source: object, identity: string, badges: Partial<Record<string, unknown>>): boolean {
      if (waiting) {
        if (source === last) return false;
        waiting = false;
        forgetStaffBadges();
      }
      last = source;
      return sendStaffBadges(identity, badges, win);
    },
  };
}

/**
 * 앱이 숨긴 화면(`staffPaneDocument`)이 다시 보이면 서버에서 한 번 다시 읽는다. `scheduler` 는 공용 복귀 새로고침
 * (`createResumeLiveScheduler`)이라 실시간 구독 · 앱 복귀 읽기와 한 번으로 합쳐진다. 돌려준 함수로 그만둔다.
 */
export function refreshStaffBadgesOnWake(
  doc: VisibilityDocument,
  scheduler: { onSignal: (visible: boolean) => void; onHidden: () => void; onVisible: () => void; dispose: () => void },
  courier: { woke: () => void },
): () => void {
  let asleep = false;
  const onChange = () => {
    const hidden = doc.visibilityState === "hidden";
    if (hidden === asleep) return;
    asleep = hidden;
    if (hidden) {
      scheduler.onHidden();
      scheduler.onSignal(false); // 돌아오면 읽을 것이 있다고 적어 둔다
      return;
    }
    courier.woke();
    scheduler.onVisible();
  };
  onChange();
  doc.addEventListener("visibilitychange", onChange);
  return () => {
    doc.removeEventListener("visibilitychange", onChange);
    scheduler.dispose();
  };
}

/** 받은 뒤의 직원 통화 화면에 다는 표시 — `modal` 신호의 `call` 이 된다. 앱은 그동안 Android 뒤로를 거듭 눌러도 화면을 떠나지 않는다. */
export const STAFF_APP_CALL_ATTR = "data-staff-call-active";

/** 2분할 오른쪽 칸(같은 출처 iframe) 안 문서가 「내 안에 시트 · 창이 열려 있다」를 맨 위 창에 넘기는 표시 — 칸의 `<iframe>` 요소에 단다. */
export const STAFF_APP_PANE_MODAL_ATTR = "data-staff-pane-modal";

/** 웹 시트 · 확인 창 · 전체 화면 창의 표식 — 스와이프 뒤로가기(`swipe-back/controller.ts`)와 같은 표식이다. */
export const STAFF_APP_OVERLAY_SELECTOR =
  '[aria-modal="true"], [role="dialog"], [role="alertdialog"], [data-native-back-overlay], dialog[open], iframe[data-staff-pane-modal="open"]';

/** 상태 줄 자리까지 어둡게 덮는 전체 화면 창(사진 크게 보기 · 촬영 · 통화)에 다는 표시 — `modal` 신호의 `dark` 가 된다. 앱은 그동안 상태 줄 글자를 밝게 한다. */
export const STAFF_APP_DARK_ATTR = "data-staff-dark";

/** 어두운 전체 화면 창 — 표시가 붙은 것과, 출퇴근 촬영의 어두운 화면(밝은 결과 화면 `capw--light` 은 아니다). */
export const STAFF_APP_DARK_SELECTOR = `[${STAFF_APP_DARK_ATTR}], .att.capw:not(.capw--light)`;

/** 닫힌 채 DOM 에 남은 것 · 지금 화면 것이 아닌 것 — 이 안에 있으면 열린 것으로 세지 않는다. */
const CLOSED_ANCESTOR_SELECTOR = '[data-swipe-back-underlay], [inert], [hidden], [aria-hidden="true"]';

type OverlayElement = {
  closest: (selector: string) => unknown;
  getBoundingClientRect: () => { bottom: number; height: number; left: number; right: number; top: number; width: number };
  matches?: (selector: string) => boolean;
};
type OverlayStyle = { display?: string; opacity?: string; visibility?: string };
export type StaffOverlayView = {
  elements: Iterable<OverlayElement>;
  height: number;
  styleOf: (element: OverlayElement) => OverlayStyle;
  width: number;
};

/**
 * 열린 시트 · 창이 있는가, 그 가운데 어두운 전체 화면 창이 있는가 — 판정은 여기 한 곳. 표식이 있어도 닫힌 것(숨김 · inert · 투명 · 화면 밖으로
 * 밀어 둔 패널)은 세지 않는다.
 */
export function staffOverlayState(view: StaffOverlayView): { open: boolean; dark: boolean } {
  let open = false;
  for (const element of view.elements) {
    if (element.closest(CLOSED_ANCESTOR_SELECTOR)) continue;
    const style = view.styleOf(element);
    if (style.display === "none" || style.visibility === "hidden" || Number.parseFloat(style.opacity ?? "1") === 0) continue;
    const r = element.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < view.width && r.top < view.height)) continue;
    open = true;
    if (element.matches?.(STAFF_APP_DARK_SELECTOR)) return { open, dark: true };
  }
  return { open, dark: false };
}

/** 열린 시트 · 창이 하나라도 있는가. */
export function hasOpenStaffOverlay(view: StaffOverlayView): boolean {
  return staffOverlayState(view).open;
}

type PaneWindow = BridgeWindow & {
  frameElement?: { removeAttribute: (name: string) => void; setAttribute: (name: string, value: string) => void } | null;
  parent?: unknown;
};

/**
 * 이 문서가 `modal` 판정에서 맡는 자리 — `top` 은 앱에 직접 보내고, `pane` 은 2분할 칸 안 문서라 열림 여부만 바깥 창에 넘긴다
 * (`reportStaffPaneModal`). 받을 앱이 없거나(브라우저 · PWA · 지금 Capacitor 앱) 다른 출처 틀 안이면 null — 관찰을 붙이지 않는다.
 */
export function staffModalRole(win?: PaneWindow): "top" | "pane" | null {
  const target = win ?? (typeof window === "undefined" ? undefined : (window as unknown as PaneWindow));
  if (!target) return null;
  if (canPostStaffWebMessage(target)) return "top";
  try {
    if (target.self === target.top || !target.frameElement) return null;
    // 한 겹 칸만 — 바로 바깥이 앱과 이어진 맨 위 창일 때.
    const parent = target.parent as BridgeWindow | undefined;
    return parent && parent === target.top && canPostStaffWebMessage(parent) ? "pane" : null;
  } catch {
    return null; // 다른 출처
  }
}

/** 칸 안 문서 → 바깥 창: 내 `<iframe>` 요소에 표시를 달거나 뗀다. 바깥 창의 관찰이 이 표시를 다른 시트와 똑같이 센다. */
export function reportStaffPaneModal(open: boolean, win?: PaneWindow): boolean {
  const target = win ?? (typeof window === "undefined" ? undefined : (window as unknown as PaneWindow));
  try {
    const frame = target?.frameElement;
    if (!frame) return false;
    if (open) frame.setAttribute(STAFF_APP_PANE_MODAL_ATTR, "open");
    else frame.removeAttribute(STAFF_APP_PANE_MODAL_ATTR);
    return true;
  } catch {
    return false;
  }
}

/**
 * 지금 문서가 새 직원 앱 안인가(클라이언트 · React 밖에서도) — 기기 UA 로 본다. 서비스 워커가 내준 옛 HTML 에는 `<html data-staff-app>`
 * 이 없을 수 있어 표시가 아니라 UA 다. 화면 동작에만 쓴다(권한 · 로그인 판정 금지).
 */
export function isStaffAppClient(nav?: { userAgent?: string }): boolean {
  const target = nav ?? (typeof navigator === "undefined" ? undefined : navigator);
  return isStaffAppUserAgent(target?.userAgent ?? "");
}

/**
 * 「새 직원 앱이 이 웹 화면을 숨겼는가」만 보는 문서 — 직원 통화 벨이 쓴다. 숨긴 화면은 보이는 다른 웹 화면이 같은 호출을 울리므로 쉰다.
 * 브라우저 · PWA · 지금 Capacitor 앱은 늘 보이는 것으로 본다(다른 탭 · 뒤로 간 앱에서도 화면 벨이 호출을 아는 유일한 길이다). 직원 앱에서도
 * 앱 전체가 뒤로 간 것은 숨긴 것이 아니다. `__foldyPane` 은 앱이 넣는다(apps/staff paneVisibility).
 */
export function staffPaneDocument(
  win: { document: Pick<VisibilityDocument, "addEventListener" | "removeEventListener"> } = window,
  nav?: { userAgent?: string },
): VisibilityDocument {
  const staffApp = isStaffAppClient(nav);
  return {
    get visibilityState(): DocumentVisibilityState {
      return staffApp && (win as { __foldyPane?: { away?: boolean } }).__foldyPane?.away ? "hidden" : "visible";
    },
    addEventListener: (type, listener) => win.document.addEventListener(type, listener),
    removeEventListener: (type, listener) => win.document.removeEventListener(type, listener),
  };
}

/**
 * 「나중에」 같은 안내 닫음을 어디에 적을지. 브라우저 · PWA · 지금 앱은 전과 같이 켜 둔 동안만(sessionStorage, 원래 키).
 * 새 직원 앱은 탭마다 웹 화면이 따로라 sessionStorage 가 나뉜다 → 함께 쓰는 localStorage 에, 사람 + 회사를 붙인 키로 적는다
 * (사람 · 회사가 바뀌면 다시 뜬다. 앱은 로그아웃 · 회사 바꾸기 때 웹 저장소를 지운다).
 */
export function staffPromptDismissSlot(
  baseKey: string,
  staffApp: boolean,
  identity: { organizationId?: string | null; userId?: string | null },
): { key: string; storage: "local" | "session" } {
  if (!staffApp || !identity.userId) return { key: baseKey, storage: "session" };
  return { key: `${baseKey}:${identity.userId}:${identity.organizationId ?? ""}`, storage: "local" };
}

let lastModal: string | null = null;

/**
 * 「웹 시트 · 창이 열려 있다 / 다 닫혔다」를 앱에 보낸다 — 바뀔 때만. `call` = 열린 것이 받은 통화다, `dark` = 열린 것이 어두운 전체 화면 창이다
 * (둘 다 닫혔으면 뜻이 없다). `force` 는 문서를 새로 읽었을 때처럼 앱이 가진 값을 믿을 수 없을 때.
 */
export function sendStaffModal(open: boolean, options?: { call?: boolean; dark?: boolean; force?: boolean; win?: BridgeWindow }): boolean {
  const message: StaffWebMessage = {
    v: 1,
    type: "modal",
    open,
    ...(open && options?.call ? { call: true } : null),
    ...(open && options?.dark ? { dark: true } : null),
  };
  const key = JSON.stringify(message);
  if (!options?.force && key === lastModal) return false;
  if (!postStaffWebMessage(message, options?.win)) return false;
  lastModal = key;
  return true;
}

let lastYura: string | null = null;

/**
 * 「네이티브 화면 위에 유라를 그려도 되는가」를 앱에 보낸다(동반 화면만, 23a §7-29) — 바뀔 때만. 안 보이는 사람은 숨김 · 표정을 싣지 않는다.
 * `force` 는 앱이 가진 값을 믿을 수 없을 때(쉬다 깨어난 동반 화면 — 그사이 앱 틀이 새로 붙었을 수 있다).
 */
export function sendStaffYura(
  state: { visible: boolean; hidden: boolean; alert: boolean },
  options?: { force?: boolean; win?: BridgeWindow },
): boolean {
  const message: StaffWebMessage = !state.visible
    ? { v: 1, type: "yura", visible: false, hidden: false }
    : { v: 1, type: "yura", visible: true, hidden: state.hidden, ...(state.alert ? { alert: true } : {}) };
  const key = JSON.stringify(message);
  if (!options?.force && key === lastYura) return false;
  if (!postStaffWebMessage(message, options?.win)) return false;
  lastYura = key;
  return true;
}

/** 동반 화면에서 유라를 다뤄도 되는 사람인가 — 직원 앱 · 세션 거름(`canView`) · 서버 한 장의 `visible` 셋 다. */
export function staffYuraVisible(input: { enabled: boolean; canView: boolean; snapshot: { visible: boolean } | null }): boolean {
  return input.enabled && input.canView && input.snapshot?.visible === true;
}

/**
 * 앱에 보낼 유라 상태. **null = 아직 모른다 — 보내지 않는다**(한 장을 못 받았다 · 마지막 조회가 실패했다). 문서가 새로 읽힐 때마다
 * 「안 보임」부터 보내면 앱의 유라가 사라졌다 돌아온다. 「안 보임」은 확정됐을 때만 — 권한이 없거나, 서버가 제대로 답한 숨김.
 * `settled` = 들고 있는 한 장이 서버가 제대로 답한 것이다(`useYuraSnapshotSettled`).
 */
export function staffYuraState(input: {
  enabled: boolean;
  canView: boolean;
  settled: boolean;
  snapshot: { visible: boolean; awaiting: number | null } | null;
  hidden: boolean;
}): { visible: boolean; hidden: boolean; alert: boolean } | null {
  if (!input.enabled) return null;
  if (!input.canView) return { visible: false, hidden: false, alert: false };
  if (!input.snapshot || !input.settled) return null;
  if (!staffYuraVisible(input)) return { visible: false, hidden: false, alert: false };
  return { visible: true, hidden: input.hidden, alert: (input.snapshot.awaiting ?? 0) > 0 };
}

/** 열어 둘 유라 판 — 보이는 사람이 오늘 숨기지 않았을 때만. 아니면 비운다(다시 보이게 됐을 때 갑자기 열리지 않게). */
export function staffYuraPanel<T>(panel: T | null, at: { visible: boolean; hidden: boolean }): T | null {
  return at.visible && !at.hidden ? panel : null;
}

/** 시험 전용 — 모듈이 기억하는 「마지막으로 보낸 값」을 비운다. */
export function resetStaffSignalMemoryForTest() {
  lastBadgesKey = null;
  lastModal = null;
  lastYura = null;
}
