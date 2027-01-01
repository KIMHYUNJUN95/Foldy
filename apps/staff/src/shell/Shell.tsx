// 앱 틀 — 600 미만은 하단 탭, 600~1247 은 왼쪽 레일(78), 1248 이상(높이 600 이상)은 접는 248 사이드바.
// 탭 · 메뉴 · 회사 이름은 `/me` 가 준 것만 그린다(앱은 권한을 계산하지 않는다). 화면 본문은 앱 안 웹 화면이고,
// 네이티브로 옮긴 화면은 `nativeScreens.ts` 에 등록하면 그 자리에 대신 뜬다.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { StatusBar } from 'expo-status-bar';
import { AppState, BackHandler, Keyboard, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CLEANING_BOARD_SCREEN_ID, MY_ROOMS_SCREEN_ID, cleaningBoardSwap, myRoomsSwap } from '../core/cleaning';
import { ATTENDANCE_SCREEN_ID, attendanceSwap, backFromMenu, canRevertTo, isCapture, leavesCapture, menuOpener, withoutQrToken } from '../core/attendance';
import type { AppMeSuccess, StaffWebMessage } from '../core/contract';
import { backAction } from '../core/back';
import type { HandoffEvent } from '../core/handoff';
import { NO_COMPANION_SHEET, SHEET_SETTLE_MS, companionMounts, isRaised, sheetAwake, sheetModal, sheetSettled } from '../core/companion';
import { HOME_HREF, HOME_SCREEN_ID, homeCanSwitch, homeScreen, isHomeScreen, reopensMenuPane, swapHome } from '../core/home';
import { allRows, bottomTabs, buildMenu, sectionTabsOf, tabCandidates, type MenuGroupId, type MenuRow } from '../core/menu';
import { handleArea, inArea } from '../core/reveal';
import { panePresence } from '../core/paneVisibility';
import { isCalmScreen } from '../core/splash';
import { openNatives, resolveHref, servedRoutes } from '../core/nativeRoutes';
import { REQUESTS_SCREEN_ID, requestsSwap } from '../core/requests';
import { awayAfterShow, bodyView, nativePathStep, nextTarget, shownWhile, tabPress, type NativeTarget, type PaneFlags } from '../core/paneState';
import { screenScroll } from '../core/scrollTop';
import { quickActionsOf, tabsToSave } from '../core/tabEdit';
import { activeIdForPath, classifyNavigation } from '../core/urls';
import { RAIL_MIN_WIDTH, navModeOf, statusBarLight, statusStripDim, tabBarHeight, webTopLift } from '../core/layout';
import {
  NO_YURA,
  YURA_ASK_MS,
  YURA_HOME_LEFT,
  YURA_LINK_START,
  yuraBox,
  yuraDrawn,
  yuraHidUndo,
  yuraKept,
  yuraLinkStep,
  yuraSceneKey,
  yuraShown,
  yuraSignal,
  yuraSpare,
  yuraSpotFlags,
  type YuraHome,
  type YuraLinkEvent,
} from '../core/yura';
import { matchMessages } from '../messages/switch';
import { ScrollTopWatcher } from '../native/scrollTop';
import { useSession } from '../session/SessionProvider';
import { markPageShown, setCalm } from '../splash/signals';
import { Button } from '../ui/Button';
import { dropNotices, useAlertOpen, useConfirm } from '../ui/confirm';
import { MenuShield } from '../ui/NativeMenu';
import { SheetScope } from '../ui/NativeSheet';
import { StateScreen } from '../ui/StateScreen';
import { metrics, ui } from '../ui/tokens';
import { HandoffView } from '../web/HandoffView';
import { PagePlaceholder } from '../web/PagePlaceholder';
import { SignOutView } from '../web/SignOutView';
import { WebPane, type WebPaneHandle } from '../web/WebPane';
import { useKeyboardShown } from '../web/useKeyboardShown';
import { Dim } from './Dim';
import { BusyCover } from './BusyCover';
import { Companion, type CompanionHandle } from './Companion';
import { ACCOUNT_HREF, MenuPanel, NOTIFICATIONS_HREF } from './MenuPanel';
import { OrgSwitchSheet } from './OrgSwitchSheet';
import { QuickSheet, type QuickSheetState } from './QuickSheet';
import { Rail } from './Rail';
import { Reveal } from './Reveal';
import { TabBar } from './TabBar';
import { Toast } from './Toast';
import { YuraFloat } from '../yura/YuraFloat';
import { YuraUndoToast } from '../yura/YuraUndoToast';
import { haptic } from './haptic';
import { NATIVE_SCREENS } from './nativeScreens';
import { useScreenScrollsToTop, useScrollTopLayer } from './scrollTopLayers';

/** 탭에 없는 화면(메뉴 줄 · 알림 · 내 정보)이 뜨는 자리. */
const MENU_PANE = 'menu';
const SIGN_OUT_WAIT_MS = 3000;

type Badges = { notifications: number; items: Record<string, number> };
const NO_BADGES: Badges = { notifications: 0, items: {} };
const NO_TABS: readonly { id: string; href: string }[] = [];
const nothing = () => () => undefined;

/** 이 자리들의 기록을 뺀 새 표. 뺄 것이 없으면 그대로. */
const withoutPanes =
  (...ids: string[]) =>
  <T,>(current: Record<string, T>): Record<string, T> =>
    ids.some((id) => id in current) ? Object.fromEntries(Object.entries(current).filter(([id]) => !ids.includes(id))) : current;

const isAccount = (path: string | undefined) => path === '/account' || !!path?.startsWith('/account/');

export function Shell({ me }: { me: AppMeSuccess }) {
  const { config, version, locale, t, epoch, webStage, switching, logout, webEvent, retryHandoff, saveBottomTabs, refreshMe, wantHome, home: homeStore, wantAttendance, attendance: attendanceStore, wantCleaning, cleaning: cleaningStore, wantCleaningBoard, cleaningBoard: boardStore } = useSession();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const mode = navModeOf(width, height);
  const origin = config?.origin ?? '';

  const tabs = useMemo(() => bottomTabs(me.bottomTabs), [me.bottomTabs]);
  const menu = useMemo(() => buildMenu(me.menu), [me.menu]);
  const candidates = useMemo(() => tabCandidates(me.menu), [me.menu]);
  const quickActions = useMemo(() => quickActionsOf(me.quickActions), [me.quickActions]);
  const known = useMemo(() => [...tabs, ...allRows(menu)], [tabs, menu]);
  // 이 사람에게 켜진 네이티브 화면. 주소를 여는 길은 모두 `resolveHref` 하나로 정한다.
  // 홈은 서버 스위치(`/me` 의 `nativeScreens`)로 켠다. 쓰는 중에 값이 바뀌면 하던 일이 끝난 뒤에 바꾼다(아래 `homeCanSwitch`) — `nativeHome` 은 지금 그리고 있는 쪽이다.
  const wantsNativeHome = servedRoutes(NATIVE_SCREENS, me.nativeScreens).some((screen) => screen.id === HOME_SCREEN_ID);
  const [nativeHome, setNativeHome] = useState(wantsNativeHome);
  // 근태도 같다 — 보고 있거나 보내는 중이면 미룬다(아래 `attendanceCanSwitch`).
  const wantsNativeAttendance = servedRoutes(NATIVE_SCREENS, me.nativeScreens).some((screen) => screen.id === ATTENDANCE_SCREEN_ID);
  const [nativeAttendance, setNativeAttendance] = useState(wantsNativeAttendance);
  // 「오늘 내 방」도 같다 — 보고 있거나 보내는 중이면 미룬다(`myRoomsSwap`).
  const wantsNativeRooms = servedRoutes(NATIVE_SCREENS, me.nativeScreens).some((screen) => screen.id === MY_ROOMS_SCREEN_ID);
  const [nativeRooms, setNativeRooms] = useState(wantsNativeRooms);
  // 「청소 현황」도 같다(`cleaningBoardSwap`).
  const wantsNativeBoard = servedRoutes(NATIVE_SCREENS, me.nativeScreens).some((screen) => screen.id === CLEANING_BOARD_SCREEN_ID);
  const [nativeBoard, setNativeBoard] = useState(wantsNativeBoard);
  // 「업무 요청」도 같다(`requestsSwap`) — 웹에서 요청을 쓰거나 처리하는 중에 갑자기 바뀌지 않는다.
  const wantsNativeRequests = servedRoutes(NATIVE_SCREENS, me.nativeScreens).some((screen) => screen.id === REQUESTS_SCREEN_ID);
  const [nativeRequests, setNativeRequests] = useState(wantsNativeRequests);
  const natives = useMemo(() => {
    const drawn: Record<string, boolean> = { [HOME_SCREEN_ID]: nativeHome, [ATTENDANCE_SCREEN_ID]: nativeAttendance, [MY_ROOMS_SCREEN_ID]: nativeRooms, [CLEANING_BOARD_SCREEN_ID]: nativeBoard, [REQUESTS_SCREEN_ID]: nativeRequests };
    const routes = NATIVE_SCREENS.filter((screen) => drawn[screen.id] ?? servedRoutes([screen], me.nativeScreens).length > 0);
    // 홈은 하단 탭 · 메뉴에 없는 사람도 있다.
    return openNatives(routes, [...known, { id: HOME_SCREEN_ID, href: HOME_HREF }]);
  }, [known, me.nativeScreens, nativeAttendance, nativeBoard, nativeHome, nativeRequests, nativeRooms]);
  const nativeOf = useCallback((id: string) => natives.find((screen) => screen.id === id) ?? null, [natives]);
  /** 네이티브 근태가 이 사람에게 있다(메뉴에도 있을 때). */
  const attendanceOn = nativeOf(ATTENDANCE_SCREEN_ID) !== null;
  const attendanceWriting = useSyncExternalStore(attendanceStore?.subscribe ?? nothing, () => attendanceStore?.writing() ?? false);
  /** 네이티브 「오늘 내 방」이 이 사람에게 있다(메뉴에도 있을 때). */
  const roomsOn = nativeOf(MY_ROOMS_SCREEN_ID) !== null;
  const roomsWriting = useSyncExternalStore(cleaningStore?.subscribe ?? nothing, () => cleaningStore?.writing() ?? false);
  /** 네이티브 「청소 현황」이 이 사람에게 있다(메뉴에 「청소」 줄이 있을 때 — 배정 권한). */
  const boardOn = nativeOf(CLEANING_BOARD_SCREEN_ID) !== null;
  const boardWriting = useSyncExternalStore(boardStore?.subscribe ?? nothing, () => boardStore?.writing() ?? false);
  const nativeTabs = useMemo(() => new Map(natives.map(({ id }) => [id, sectionTabsOf(me.menu, id)])), [me.menu, natives]);
  // 켤 때 · 로그인 직후 · 회사를 바꾼 뒤 모두 홈에서 시작한다(하단 탭의 첫 칸이 아니다).
  const home = useMemo(() => homeScreen(tabs, MENU_PANE, nativeHome), [nativeHome, tabs]);

  const [active, setActive] = useState(home.id);
  const [opened, setOpened] = useState<string[]>([home.id]);
  const [menuHref, setMenuHref] = useState(home.menuHref);
  /** 오르면 메뉴 자리의 웹 화면을 새로 연다. */
  const [menuRun, setMenuRun] = useState(0);
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [hiddenBar, setHiddenBar] = useState<Record<string, boolean>>({});
  const [badges, setBadges] = useState<Badges>(NO_BADGES);
  // 웹 시트가 열린 화면 — 그 화면을 보는 동안 앱 틀을 같이 어둡게 한다. 'call' = 열린 것이 직원 통화다.
  const [modal, setModal] = useState<Record<string, boolean | 'call'>>({});
  /** 열린 웹 창이 어두운 전체 화면인 화면 — `modal` 이 열려 있을 때만 뜻이 있다(읽는 곳은 `statusBarLight` 하나). */
  const [darkModal, setDarkModal] = useState<Record<string, boolean>>({});
  // 웹이 탭 바를 잠깐 치워 달라고 한 화면(아래로 스크롤 · 웹 선택 막대). 화면마다 따로 두고, 새 문서가 열리거나 화면이 닫히면 푼다.
  const [away, setAway] = useState<PaneFlags>({});
  // 첫 문서가 그려진 웹 화면 — 그 전까지 자리 표시를 덮는다.
  const [shown, setShown] = useState<PaneFlags>({});
  // 웹 화면은 로그인 넘기기가 끝난 동안만 붙어 있다. 떨어지면(연결 실패 · 다시 시도) 다음 첫 문서를 다시 기다린다.
  const webReady = webStage === 'moving' || webStage === 'entered';
  const stillShown = shownWhile(webReady, shown);
  if (stillShown !== shown) setShown(stillShown);
  // 동반 웹 화면의 시트 · 통화(core/companion.ts). 네이티브 화면을 보는 동안만 깨어 있다.
  const [companionSheet, setCompanionSheet] = useState(NO_COMPANION_SHEET);
  /** 네이티브 홈이 그려진 `epoch` — 동반 화면은 그 뒤에 띄운다. */
  const [drawnEpoch, setDrawnEpoch] = useState<number | null>(null);
  /** 동반 화면을 띄운 `epoch` — 한 번 떴으면 그대로 둔다. */
  const [companionEpoch, setCompanionEpoch] = useState<number | null>(null);
  const [drawer, setDrawer] = useState(false);
  // 웹과 같이 태블릿은 접힌 레일로 시작한다. `group` = 레일에서 고른 묶음(그 묶음을 펼친 채 사이드바를 연다).
  const [collapsed, setCollapsed] = useState(true);
  const [group, setGroup] = useState<MenuGroupId | null>(null);
  const [sheet, setSheet] = useState<QuickSheetState | null>(null);
  const [toast, setToast] = useState(false);
  // 떠 있는 유라(23a §7-29): 보일지는 동반 화면이 알려 준 값, 자리는 앱을 켜 둔 동안 네이티브 화면들이 함께 쓴다.
  const [yura, setYura] = useState(NO_YURA);
  const [yuraHome, setYuraHome] = useState<YuraHome | null>(null);
  const [yuraUndo, setYuraUndo] = useState(false);
  /** 유라를 눌렀는데 동반 화면이 끝내 붙지 못했다 — 연결 안내. */
  const [yuraNotice, setYuraNotice] = useState(false);
  const [front, setFront] = useState(() => AppState.currentState === 'active');
  /** 화면마다 유라가 비킬 자리 — 아래에 붙은 단추 줄의 높이, null 이면 숨긴다. */
  const [yuraRoom, setYuraRoom] = useState<Record<string, number | null>>({});
  const [orgSheet, setOrgSheet] = useState(false);
  const [leaving, setLeaving] = useState(false);
  /** 로그아웃하는데 웹 화면이 하나도 없다 — 웹 세션을 닫을 화면을 잠깐 띄운다. */
  const [closingWeb, setClosingWeb] = useState(false);
  const confirm = useConfirm(String(epoch));
  useEffect(() => dropNotices, [epoch]);
  const alertOpen = useAlertOpen();
  useScrollTopLayer(alertOpen || leaving);

  const panes = useRef(new Map<string, WebPaneHandle>());
  const companion = useRef<CompanionHandle>(null);
  const lastEscapeAt = useRef(0);
  const signOutWaiter = useRef<(() => void) | null>(null);
  // 네이티브 화면: 바로 열 것(대화 등) · 화면이 맡긴 Android 뒤로 · 탭 다시 누르기.
  const [nativeTarget, setNativeTarget] = useState<NativeTarget | null>(null);
  const nativeRetap = useRef(new Map<string, () => void>());
  const nativeBack = useRef(new Map<string, () => boolean>());
  /** 메뉴 자리의 웹 화면을 연 네이티브 화면(홈 제외) — Android 뒤로가 홈 대신 그리로 돌아간다. */
  const menuFrom = useRef<string | null>(null);

  // 회사가 바뀌거나 다시 들어오면(epoch) 앞 회사의 화면 · 배지 · 열린 창을 남기지 않는다.
  const [seenEpoch, setSeenEpoch] = useState(epoch);
  if (seenEpoch !== epoch) {
    setSeenEpoch(epoch);
    const start = homeScreen(tabs, MENU_PANE, wantsNativeHome);
    setNativeHome(wantsNativeHome);
    setNativeAttendance(wantsNativeAttendance);
    setNativeRooms(wantsNativeRooms);
    setNativeBoard(wantsNativeBoard);
    setNativeRequests(wantsNativeRequests);
    setCompanionSheet(NO_COMPANION_SHEET);
    setActive(start.id);
    setOpened([start.id]);
    setMenuHref(start.menuHref);
    setPaths({});
    setHiddenBar({});
    setBadges(NO_BADGES);
    setModal({});
    setAway({});
    setShown({});
    setDrawer(false);
    setGroup(null);
    setSheet(null);
    setToast(false);
    setOrgSheet(false);
    setNativeTarget(null);
    setYura(yuraKept(yura, { sameSession: false, companion: false }));
    setYuraHome(null);
    setYuraUndo(false);
    setYuraNotice(false);
    setYuraRoom({});
  }
  /** 이 자리의 주소 · 시트 · 탭 바 표시를 지운다(자리를 닫거나 새로 열 때). */
  const forgetPane = useCallback((id: string) => {
    const without = withoutPanes(id);
    setPaths(without);
    setHiddenBar(without);
    setModal(without);
    setAway(without);
    setShown(without);
  }, []);
  /** 메뉴 자리의 웹 화면을 이 주소로 새로 만든다 — 앞 화면이 기록에 남지 않는다. */
  const freshMenu = useCallback(
    (href: string) => {
      forgetPane(MENU_PANE);
      setMenuHref(href);
      setMenuRun((run) => run + 1);
    },
    [forgetPane],
  );
  /** 홈이 메뉴 자리에 뜨는 사람 — 그 자리에 다른 화면이 있으면 비우고 홈으로 새로 연다(판정은 core/home.ts). */
  const freshHome = useCallback(() => {
    if (reopensMenuPane(home, paths[MENU_PANE] ?? menuHref)) freshMenu(HOME_HREF);
  }, [freshMenu, home, menuHref, paths]);
  // 서버가 탭을 바꿔 보냈는데 보던 탭이 사라졌으면 홈으로.
  // 네이티브로 옮긴 화면은 탭이 아니어도(메뉴 줄) 제 자리를 갖는다 — 메뉴에서 사라졌으면 같이 닫는다.
  // 보고 있는 탭을 방금 하단 탭에서 뺀 경우(후보에는 남아 있다) 화면은 그대로 둔다.
  const removedTab = (id: string) => candidates.find((row) => row.id === id && opened.includes(id));
  if (active !== MENU_PANE && !tabs.some((tab) => tab.id === active) && !nativeOf(active) && !removedTab(active)) {
    setActive(home.id);
    setOpened((list) => (list.includes(home.id) ? list : [...list, home.id]));
    freshHome();
  }

  if (drawer && mode === 'sidebar') setDrawer(false);

  const menuAt = paths[MENU_PANE] ?? menuHref;
  const show = useCallback(
    (id: string) => {
      setActive(id);
      const closesMenu = leavesCapture({ on: attendanceOn, active, to: id, menuPane: MENU_PANE, path: menuAt });
      if (closesMenu) {
        forgetPane(MENU_PANE);
        setMenuHref('');
      }
      // 하단 탭에서 뺀 화면은 떠날 때 닫는다.
      const stays = (item: string) => item === id || (item === MENU_PANE && !closesMenu) || nativeOf(item) !== null || tabs.some((tab) => tab.id === item);
      setAway((current) => awayAfterShow(current, stays));
      setShown((current) => awayAfterShow(current, stays));
      setOpened((list) => {
        const kept = list.filter(stays);
        const next = kept.includes(id) ? kept : [...kept, id];
        return next.length === list.length && next.every((item, index) => item === list[index]) ? list : next;
      });
    },
    [active, attendanceOn, forgetPane, menuAt, nativeOf, tabs],
  );

  /** 주소로 네이티브 화면을 연다 — 그 안의 하나를 가리키면 그것을, 아니면 목록을. */
  const openNative = useCallback(
    (screen: string, target: string | null, search: string) => {
      setNativeTarget((current) => nextTarget(current, screen, target, search));
      show(screen);
    },
    [show],
  );

  const openTab = useCallback(
    (tab: MenuRow) => {
      // 보고 있는 탭을 다시 누르면 그 탭의 첫 화면으로(이미 첫 화면이면 맨 위로). 웹 탭의 규칙은 openPageScript, 네이티브는 화면이 맡긴 함수.
      if (tabPress(tab.id, active) === 'root') {
        haptic('light');
        panes.current.get(tab.id)?.open(tab.href, tab.id);
        nativeRetap.current.get(tab.id)?.();
      }
      show(tab.id);
    },
    [active, show],
  );

  const openHref = useCallback(
    (href: string) => {
      const tab = tabs.find((item) => item.href === href);
      const to = resolveHref(href, natives);
      if (to.kind === 'native') openNative(to.screen, to.target, to.search);
      else if (tab) {
        panes.current.get(tab.id)?.open(tab.href);
        show(tab.id);
      } else {
        menuFrom.current = menuOpener({ active, before: menuFrom.current, menuPane: MENU_PANE, homeId: HOME_SCREEN_ID, native: (id) => nativeOf(id) !== null });
        if (attendanceOn && isCapture(href)) {
          attendanceStore?.goPunch();
          freshMenu(href);
        } else {
          panes.current.get(MENU_PANE)?.open(href);
          setMenuHref((current) => current || href);
        }
        show(MENU_PANE);
      }
      setDrawer(false);
    },
    [active, attendanceOn, attendanceStore, freshMenu, nativeOf, natives, openNative, show, tabs],
  );

  const onMessage = useCallback((id: string, message: StaffWebMessage) => {
    if (message.type === 'open-menu') {
      // 숨은 화면이 뒤늦게 보낸 신호로 지금 화면 위에 메뉴를 열지 않는다.
      if (id === active) setDrawer(true);
    } else if (message.type === 'chrome') {
      const hide = !message.tabBar;
      // 같은 값이 거듭 와도 다시 그리지 않는다.
      setHiddenBar((current) => (!!current[id] === hide ? current : { ...current, [id]: hide }));
      const gone = !!message.scrolled;
      setAway((current) => (!!current[id] === gone ? current : { ...current, [id]: gone }));
    } else if (message.type === 'badges') {
      // 합치지 않고 통째로 바꾼다 — 없는 키는 0 이다.
      setBadges({ notifications: message.notifications, items: message.items });
    } else if (message.type === 'modal') {
      const next = message.open && message.call ? 'call' : message.open;
      setModal((current) => ((current[id] ?? false) === next ? current : { ...current, [id]: next }));
      const dark = message.open && message.dark === true;
      setDarkModal((current) => (!!current[id] === dark ? current : { ...current, [id]: dark }));
    }
  }, [active]);

  const pathsRef = useRef(paths);
  useEffect(() => {
    pathsRef.current = paths;
  }, [paths]);
  /** 네이티브 화면의 주소에서 오던 자리로 되돌리는 중인 웹 화면 — 같은 주소 신호가 거듭 와도 한 번만 되돌린다. */
  const returning = useRef(new Map<string, string>());
  /** 웹 화면이 마지막으로 알린 쿼리 — 네이티브가 받을 주소인지는 쿼리까지 봐야 안다(`?work=1` · `?app=web`). `paths` 에는 경로만 둔다. */
  const searches = useRef(new Map<string, string>());
  const onPath = useCallback(
    (id: string, path: string, search = '') => {
      // 웹 화면(알림 · 넘긴 일 · 링크 · 피드백의 「메시지」 탭)이 네이티브로 옮긴 화면의 주소로 가면 네이티브 화면이 받는다.
      const to = resolveHref(path + search, natives);
      if (to.kind === 'native') {
        const key = `${to.screen}:${to.target ?? ''}`;
        const pane = panes.current.get(id);
        const lastPath = pathsRef.current[id];
        const last = lastPath ? lastPath + (searches.current.get(id) ?? '') : lastPath;
        const before = last && resolveHref(last, natives).kind === 'web' ? last : null;
        const { take, revert } = nativePathStep({
          target: to.target ? 'detail' : 'root',
          visible: id === active,
          reverting: returning.current.get(id) === key,
          canGoBack: pane?.canGoBack() ?? false,
          hasBefore: canRevertTo(before, attendanceOn),
        });
        if (take) openNative(to.screen, to.target, to.search);
        // 되돌아갈 곳이 없는 웹 탭이 홈 · 근태 · 오늘 내 방으로 갔다 — 같은 화면의 웹 판이 남지 않게 닫는다. 다시 누르면 그 탭의 첫 화면부터 연다.
        if ((to.screen === HOME_SCREEN_ID || to.screen === ATTENDANCE_SCREEN_ID || to.screen === MY_ROOMS_SCREEN_ID || to.screen === CLEANING_BOARD_SCREEN_ID) && !revert && returning.current.get(id) !== key) {
          setOpened((list) => list.filter((item) => item !== id));
          forgetPane(id);
          if (id === MENU_PANE) setMenuHref('');
        }
        if (pane && revert) {
          returning.current.set(id, key);
          if (revert === 'back') pane.goBack();
          else if (before) pane.open(before);
        }
        return;
      }
      returning.current.delete(id);
      searches.current.set(id, search);
      // 화면이 열렸으면 처음 연 주소의 QR 토큰은 더 필요 없다 — 이 자리를 다시 만들 때 지난 QR 로 또 열리지 않게 지운다(토큰만 있던 주소는 근태 홈이 된다).
      if (id === MENU_PANE) setMenuHref(withoutQrToken);
      // 웹 계정 화면에서도 하단 탭을 고칠 수 있다 — 그 화면을 떠날 때 앱의 탭을 다시 읽는다.
      if (isAccount(pathsRef.current[id]) && !isAccount(path)) refreshMe();
      setPaths((current) => (current[id] === path ? current : { ...current, [id]: path }));
    },
    [active, attendanceOn, forgetPane, natives, openNative, refreshMe],
  );

  const onEvent = useCallback(
    (event: HandoffEvent) => {
      markPageShown(epoch);
      // 로그아웃 중에 웹이 로그인 주소로 가는 것은 기다리던 일이다 — 세션 끊김으로 다루지 않는다.
      // 거절(403 등) · 연결 실패도 여기서 끝낸다 — 더 기다려도 되지 않고, 기기의 웹 쿠키 · 저장소는 앱이 직접 지운다.
      if (signOutWaiter.current && event.type !== 'timeout' && classifyNavigation(event.url, origin).kind === 'login') {
        signOutWaiter.current();
        return;
      }
      webEvent(event);
    },
    [epoch, origin, webEvent],
  );

  const doLogout = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      await logout(
        () =>
          new Promise<void>((resolve) => {
            const pane = panes.current.get(active) ?? companion.current ?? [...panes.current.values()][0];
            const timer = setTimeout(done, SIGN_OUT_WAIT_MS);
            function done() {
              clearTimeout(timer);
              signOutWaiter.current = null;
              resolve();
            }
            signOutWaiter.current = done;
            if (pane) pane.signOut();
            else setClosingWeb(true);
          }),
      );
    } finally {
      // 끝나면 화면은 이미 로그인으로 바뀌었다(이 틀은 사라진다). 기기에서 지우다 실패해 틀이 남았으면 막을 걷는다.
      setLeaving(false);
      setClosingWeb(false);
    }
  }, [active, leaving, logout]);

  const askLogout = async () => {
    if (await confirm({ title: t.logoutConfirmTitle, body: t.logoutConfirmBody, confirmLabel: t.logout, cancelLabel: t.cancel, destructive: true })) await doLogout();
  };

  // 화면을 옮기면 쓰던 자판을 내린다(웹 화면의 자판은 WebPane 이 숨기며 내린다).
  useEffect(() => {
    Keyboard.dismiss();
  }, [active]);

  // 다른 탭으로 옮겨 계정 화면을 떠난 경우도 같다.
  const onAccountPage = isAccount(paths[active]);
  const wasOnAccount = useRef({ active, on: false });
  useEffect(() => {
    const before = wasOnAccount.current;
    wasOnAccount.current = { active, on: onAccountPage };
    if (before.on && before.active !== active) refreshMe();
  }, [active, onAccountPage, refreshMe]);

  const openSheet = (kind: QuickSheetState['kind']) => {
    const ids = tabs.map((tab) => tab.id);
    setSheet({ kind, open: true, ids, openedIds: ids });
  };
  /** 시트를 닫는다 — 탭을 고쳤으면 이때 저장한다. 화면에는 바로 반영되고 실패하면 되돌아온다. */
  const closeSheet = useCallback(() => {
    if (!sheet?.open) return;
    setSheet({ ...sheet, open: false });
    const ids = tabsToSave(sheet);
    if (!ids) return;
    void saveBottomTabs(ids).then((result) => {
      if (result !== 'failed') return;
      haptic('error');
      setToast(true);
    });
  }, [saveBottomTabs, sheet]);
  const hideToast = useCallback(() => setToast(false), []);
  const sheetOpen = !!sheet?.open;

  const nativeActive = nativeOf(active) !== null;
  // 앞에 나와 있는 동안에는 화면이 바뀌어도 재우지 않는다 — 통화가 숨은 채 이어지지 않게.
  const companionNow = sheetAwake(companionSheet, nativeHome && (nativeActive || isRaised(companionSheet)));
  if (companionNow !== companionSheet) setCompanionSheet(companionNow);
  const raised = nativeHome && isRaised(companionNow);
  const settling = companionNow.awake && !companionNow.settled;
  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setCompanionSheet(sheetSettled), SHEET_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [settling]);
  // 안내 · 통화가 앞에 나오면 열려 있던 앱 창을 닫는다(하단 탭을 고치던 중이면 저장된다). 회사 바꾸는 중의 시트는 그 일이 끝날 때까지 둔다.
  const makeRoom = useRef(() => {});
  useEffect(() => {
    makeRoom.current = () => {
      Keyboard.dismiss();
      setDrawer(false);
      closeSheet();
      if (!switching) setOrgSheet(false);
    };
  });
  useEffect(() => {
    if (raised) makeRoom.current();
  }, [raised]);
  // 유라 창에서 「오늘은 숨기기」를 골랐는지 알려면 신호가 온 때 창이 앞에 있었는지(방금 내려갔는지) 본다 — 숨김 · 창 닫힘 신호의 순서는 정해져 있지 않다.
  const yuraSeen = useRef({ signal: NO_YURA, raised: false, lowered: 0 });
  useEffect(() => {
    yuraSeen.current.signal = yura;
  }, [yura]);
  useEffect(() => {
    const seen = yuraSeen.current;
    seen.raised = raised;
    if (!raised) return;
    return () => {
      seen.lowered = Date.now();
    };
  }, [raised]);
  // 유라 누르기 — 동반 화면이 끊겨 있으면 요청 하나를 기억하고 바로 다시 붙여, 준비되면 연다(core/yura.ts yuraLinkStep).
  const yuraLink = useRef(YURA_LINK_START);
  const yuraAskTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const yuraEvent = useCallback((event: YuraLinkEvent) => {
    const { link, act } = yuraLinkStep(yuraLink.current, event);
    yuraLink.current = link;
    if (!link.ask && yuraAskTimer.current !== null) {
      clearTimeout(yuraAskTimer.current);
      yuraAskTimer.current = null;
    }
    if (act?.type === 'open') companion.current?.openYura(act.spot);
    else if (act?.type === 'reattach') {
      companion.current?.reattach();
      yuraAskTimer.current = setTimeout(() => {
        yuraAskTimer.current = null;
        const late = yuraLinkStep(yuraLink.current, { type: 'timeout' });
        yuraLink.current = late.link;
        if (late.act?.type === 'notice') setYuraNotice(true);
      }, YURA_ASK_MS);
    }
  }, []);
  const onCompanionDown = useCallback(() => yuraEvent({ type: 'down' }), [yuraEvent]);
  useEffect(
    () => () => {
      if (yuraAskTimer.current !== null) clearTimeout(yuraAskTimer.current);
    },
    [],
  );
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => setFront(next === 'active'));
    return () => subscription.remove();
  }, []);
  const hideYuraNotice = useCallback(() => setYuraNotice(false), []);
  const onCompanionMessage = useCallback((message: StaffWebMessage) => {
    if (message.type === 'badges') setBadges({ notifications: message.notifications, items: message.items });
    else if (message.type === 'modal') setCompanionSheet((current) => sheetModal(current, message.open));
    else if (message.type === 'yura') {
      const seen = yuraSeen.current;
      const next = yuraSignal(seen.signal, message);
      // 같은 값이어도 「문서가 준비됐다」는 뜻이다 — 기다리던 열기 요청이 있으면 여기서 연다.
      yuraEvent({ type: 'signal', openable: next.visible && !next.hidden });
      if (next === seen.signal) return;
      const undo = yuraHidUndo(seen.signal, next, seen.raised || Date.now() - seen.lowered < YURA_PANEL_GRACE_MS);
      seen.signal = next;
      setYura(next);
      setYuraUndo(undo);
    } else if (message.type === 'yura-spot') setYuraHome(message.spot === 'left' ? YURA_HOME_LEFT : null);
  }, [yuraEvent]);
  const hideYuraUndo = useCallback(() => setYuraUndo(false), []);
  /** 오늘 숨긴 유라를 다시 보이게 — 동반 화면이 숨김을 풀고 새 값을 알려 준다(웹 화면의 유라도 같이 돌아온다). */
  const showYura = useCallback(() => {
    setYuraUndo(false);
    setDrawer(false);
    companion.current?.showYura();
  }, []);
  // 홈 자료는 네이티브 홈이 켜져 있는 동안만.
  useEffect(() => wantHome(nativeHome), [nativeHome, wantHome]);
  useEffect(() => () => wantHome(false), [wantHome]);
  useEffect(() => wantAttendance(attendanceOn), [attendanceOn, wantAttendance]);
  useEffect(() => () => wantAttendance(false), [wantAttendance]);
  useEffect(() => wantCleaning(roomsOn), [roomsOn, wantCleaning]);
  useEffect(() => () => wantCleaning(false), [wantCleaning]);
  useEffect(() => wantCleaningBoard(boardOn), [boardOn, wantCleaningBoard]);
  useEffect(() => () => wantCleaningBoard(false), [wantCleaningBoard]);
  /** 네이티브 홈이 자리를 잡았다 — 실제로 그려질 두 프레임 뒤에 로고를 걷고 동반 화면을 띄운다. */
  const onHomeLayout = useCallback(() => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        markPageShown(epoch);
        setDrawnEpoch(epoch);
      }),
    );
  }, [epoch]);

  // Android 뒤로: 앱 창 닫기 → 웹 시트 닫기 → 웹 화면 뒤로 → 홈 → 앱 나가기(판정은 core/back.ts).
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // 네이티브 화면이 먼저 받는다(대화 · 사진 · 시트 닫기) — 앱 창이 열려 있거나 잠긴 동안은 아니다.
      if (!(raised || leaving || switching || orgSheet || sheetOpen || drawer) && nativeBack.current.get(active)?.()) return true;
      const pane = panes.current.get(active);
      const opener = backFromMenu({ active, menuPane: MENU_PANE, opener: menuFrom.current, native: (id) => nativeOf(id) !== null });
      const action = backAction({
        locked: leaving || switching,
        companion: raised,
        overlay: orgSheet || sheetOpen || drawer,
        modalOpen: !!modal[active] && !!pane,
        call: modal[active] === 'call' && !!pane,
        lastEscapeAt: lastEscapeAt.current,
        now: Date.now(),
        canGoBack: pane?.canGoBack() ?? false,
        onHome: isHomeScreen(home, active, paths[active] ?? (active === MENU_PANE ? menuHref : undefined)),
      });
      lastEscapeAt.current = action === 'escape' ? Date.now() : 0;
      if (action === 'close-overlay') {
        if (orgSheet) setOrgSheet(false);
        else if (sheetOpen) closeSheet();
        else setDrawer(false);
      } else if (action === 'companion-escape') companion.current?.closeSheet();
      else if (action === 'escape') pane?.closeSheet();
      else if (action === 'web-back') pane?.goBack();
      else if (action === 'home' && opener) show(opener);
      else if (action === 'home') {
        freshHome();
        show(home.id);
      }
      return action !== 'exit';
    });
    return () => subscription.remove();
  }, [active, closeSheet, drawer, freshHome, home, leaving, menuHref, modal, nativeOf, orgSheet, paths, raised, sheetOpen, show, switching]);

  const name = me.user.name?.trim() || me.user.email;
  const initial = Array.from(name || '·')[0] ?? '·';
  const activeId = activeIdForPath(paths[active] ?? '', known) ?? (active === MENU_PANE ? null : active);
  const sidebar = mode === 'sidebar' && !collapsed;
  const dimmed = !!modal[active] && !leaving;
  // 앱 메뉴 · 시트가 열린 동안 올라온 자판은 세지 않는다 — 뒤의 웹 화면을 다시 배치할 까닭이 없다.
  const covered = drawer || sheetOpen || orgSheet || alertOpen || leaving || raised;
  const keyboard = useKeyboardShown(covered);
  const companionUp =
    seenEpoch === epoch &&
    companionMounts({ nativeHome, homeOpen: opened.includes(HOME_SCREEN_ID), homeDrawn: drawnEpoch === epoch, webStage, up: companionEpoch === epoch });
  if (companionUp && companionEpoch !== epoch) setCompanionEpoch(epoch);
  // 동반 화면이 내려가면(연결 끊김 · 홈이 웹으로) 유라도 바로 사라진다 — 다시 붙으면 새로 알려 준다.
  // 셸이 동반 화면을 내렸으면 유라도 없다. 끊겨 다시 붙는 동안은 내린 것이 아니라 그대로 떠 있다(누르면 다시 붙여 연다).
  const yuraNow = yuraKept(yura, { sameSession: seenEpoch === epoch, companion: companionUp });
  if (yuraNow !== yura) {
    setYura(yuraNow);
    setYuraUndo(false);
  }
  if (seenEpoch === epoch && nativeHome !== wantsNativeHome) {
    const webHome = homeScreen(tabs, MENU_PANE).id;
    const menuPath = opened.includes(MENU_PANE) ? (paths[MENU_PANE] ?? menuHref) : undefined;
    // 메뉴 자리에 다른 화면이 있으면 그것은 홈이 아니다 — 바꿔도 그대로 남는다.
    const homePath = webHome === MENU_PANE && menuPath !== HOME_HREF ? undefined : paths[webHome];
    const sheetUp = wantsNativeHome ? homePath !== undefined && !!modal[webHome] : companionSheet.open;
    if (homeCanSwitch({ toNative: wantsNativeHome, path: homePath, sheet: sheetUp, keyboard })) {
      const next = swapHome({ toNative: wantsNativeHome, active, opened, tabs, menuPane: MENU_PANE, menuPath });
      const without = withoutPanes(...next.cleared);
      setNativeHome(wantsNativeHome);
      setCompanionSheet(NO_COMPANION_SHEET);
      setActive(next.active);
      setOpened(next.opened);
      setPaths(without);
      setHiddenBar(without);
      setModal(without);
      setAway(without);
      setShown(without);
      if (next.menuHref !== null) {
        setMenuHref(next.menuHref);
        setMenuRun((run) => run + 1);
      }
    }
  }
  if (seenEpoch === epoch && nativeAttendance !== wantsNativeAttendance) {
    const next = attendanceSwap({
      toNative: wantsNativeAttendance,
      active,
      activePath: active === MENU_PANE ? menuAt : paths[active],
      path: paths[ATTENDANCE_SCREEN_ID],
      sheet: !!modal[ATTENDANCE_SCREEN_ID],
      writing: attendanceWriting,
      opened,
    });
    if (next) {
      setNativeAttendance(wantsNativeAttendance);
      setOpened(next);
      forgetPane(ATTENDANCE_SCREEN_ID);
    }
  }
  if (seenEpoch === epoch && nativeRooms !== wantsNativeRooms) {
    const next = myRoomsSwap({
      toNative: wantsNativeRooms,
      active,
      activePath: active === MENU_PANE ? menuAt : paths[active],
      path: paths[MY_ROOMS_SCREEN_ID],
      sheet: !!modal[MY_ROOMS_SCREEN_ID],
      writing: roomsWriting,
      opened,
    });
    if (next) {
      setNativeRooms(wantsNativeRooms);
      setOpened(next);
      forgetPane(MY_ROOMS_SCREEN_ID);
    }
  }
  if (seenEpoch === epoch && nativeBoard !== wantsNativeBoard) {
    const next = cleaningBoardSwap({
      toNative: wantsNativeBoard,
      active,
      activePath: active === MENU_PANE ? menuAt : paths[active],
      path: paths[CLEANING_BOARD_SCREEN_ID],
      sheet: !!modal[CLEANING_BOARD_SCREEN_ID],
      writing: boardWriting,
      opened,
    });
    if (next) {
      setNativeBoard(wantsNativeBoard);
      setOpened(next);
      forgetPane(CLEANING_BOARD_SCREEN_ID);
    }
  }
  if (seenEpoch === epoch && nativeRequests !== wantsNativeRequests) {
    const next = requestsSwap({
      toNative: wantsNativeRequests,
      active,
      activePath: active === MENU_PANE ? menuAt : paths[active],
      path: paths[REQUESTS_SCREEN_ID],
      sheet: !!modal[REQUESTS_SCREEN_ID],
      writing: false,
      opened,
    });
    if (next) {
      setNativeRequests(wantsNativeRequests);
      setOpened(next);
      forgetPane(REQUESTS_SCREEN_ID);
    }
  }
  /** 이 화면은 하단 탭 화면인가 — 네이티브 화면은 상세가 탭을 덮고 있으면 아니다. */
  const tabScreen = mode === 'tabs' && !hiddenBar[active];
  // 웹 시트는 화면 바닥까지 내려오므로 그동안 탭 바를 치운다. Android 는 창이 자판만큼 줄어 탭 바가 자판 위로 올라오므로 자판에서도 치운다.
  const tabBarShown = tabScreen && !away[active] && !modal[active] && !(keyboard && Platform.OS === 'android');
  // 아래 안전 영역: iOS 는 웹이 env() 로 한 번 처리한다. Android 웹 화면은 그 값을 못 받는 판이 있어 앱이 늘 띄운다(탭 바가 숨고 나와도 크기는 그대로).
  const bottomPad = Platform.OS === 'ios' ? 0 : insets.bottom;
  // iOS 는 웹 화면 칸을 상태 줄 자리까지 올린다 — 웹의 밀어서 뒤로 · 전체 화면 창이 그 자리까지 함께 움직인다(core/layout.ts).
  const webLift = webTopLift(Platform.OS, insets.top);
  // 웹의 어두운 전체 화면 창이 상태 줄 자리까지 덮는 동안만 글자를 밝게 — 닫힘 · 탭 전환 · 로그아웃이면 얹은 것을 떼어 원래대로(core/layout.ts).
  const lightStatus = statusBarLight({ modal: !!modal[active], dark: !!darkModal[active], native: nativeActive, covered: drawer || raised || leaving || switching });
  const tabBarOver = tabBarHeight(insets.bottom) - bottomPad;
  // 네이티브 홈이 켜져 있으면 네이티브 화면은 웹 로그인을 기다리지 않는다(판정은 core/paneState.ts).
  const view = bodyView({ detached: nativeHome, webStage, nativeActive, shown: !!shown[active] });
  const onNative = nativeHome && nativeActive;
  const yuraTaken = yuraRoom[active];
  const yuraArea = yuraBox({
    width,
    height,
    insets,
    navWidth: mode === 'tabs' ? 0 : sidebar ? metrics.sidebarWidth : metrics.railWidth,
    tabBar: tabScreen ? tabBarHeight(insets.bottom) : 0,
    taken: yuraTaken ?? 0,
  });
  const yuraOn = yuraShown({ signal: yura, onNative: onNative && view.natives, companion: companionUp, covered: covered || switching, keyboard, detail: !!hiddenBar[active] || yuraTaken === null });
  const listSpare = yuraSpare(yura, width, height);
  // 기다리던 열기 요청은 화면이 달라지면 버린다 — 나중에 붙어서 갑자기 열리지 않게.
  const yuraScene = yuraSceneKey({ screen: active, covered, keyboard, locked: leaving || switching, epoch, front });
  useEffect(() => yuraEvent({ type: 'drop' }), [yuraScene, yuraEvent]);
  // iOS 상태 줄 누르기 — 메뉴 · 시트가 없을 때 이 화면의 무엇이 받는가. 웹 대화는 네이티브 스위치와 상관없이 읽던 자리를 지킨다.
  const scroller = screenScroll({ ready: (nativeActive ? view.natives : webReady) && !raised, native: nativeActive, webSheet: !!modal[active], keepsPlace: !!matchMessages(paths[active] ?? '')?.target });
  const screenScrolls = useScreenScrollsToTop(scroller);
  // 돌아왔을 때 로고를 다시 틀어도 되는 화면인가(판정은 core/splash.ts).
  const calm = isCalmScreen({
    entered: onNative || webStage === 'entered',
    covered,
    webSheet: !!modal[active],
    keyboard,
    native: nativeActive && active !== HOME_SCREEN_ID,
    tabBarHidden: !!hiddenBar[active],
    tabBarAway: !!away[active],
    locked: leaving || switching,
  });
  useEffect(() => {
    setCalm(calm);
    return () => setCalm(false);
  }, [calm]);

  /** 끌어서 메뉴를 여는 햄버거 자리 — 메뉴 단추가 보이는 화면에서만. */
  const onHandle = (x: number, y: number) => {
    if (mode === 'rail') return !dimmed && inArea(handleArea('rail', insets.top, insets.left), x, y);
    return tabBarShown && (onNative || webStage === 'entered') && inArea(handleArea(nativeActive ? 'native' : 'web', insets.top, insets.left), x, y);
  };

  const menuPanel = (side: boolean) => (
    <MenuPanel
      key={side ? `side:${epoch}:${group ?? ''}` : `menu:${epoch}`}
      open={side || drawer}
      menu={menu}
      me={me}
      activeId={activeId}
      locale={locale}
      t={t}
      badges={badges.items}
      initialGroup={side ? group : null}
      insets={insets}
      sidebar={
        side
          ? {
              notifications: badges.notifications,
              onNotifications: () => openHref(NOTIFICATIONS_HREF),
              onCollapse: () => {
                setGroup(null);
                setCollapsed(true);
              },
            }
          : undefined
      }
      onOpen={openHref}
      onSwitchCompany={() => {
        setDrawer(false);
        setOrgSheet(true);
      }}
      onLogout={() => {
        setDrawer(false);
        void askLogout();
      }}
      onShowYura={
        yura.visible && yura.hidden ? showYura : undefined
      }
    />
  );

  /** 하단 탭 하나 — 웹 화면이면 앱 틀이 위에 겹치고, 네이티브 화면이면 그 화면의 목록이 안는다. 보이는 것은 늘 하나다. */
  const tabBar = (shownNow: boolean, below: number) => (
    <TabBar
      tabs={tabs}
      activeId={activeId}
      locale={locale}
      t={t}
      bottomInset={insets.bottom}
      below={below}
      badges={badges.items}
      shown={shownNow}
      dimmed={dimmed}
      onTab={openTab}
      onCentre={() => openSheet('quick')}
    />
  );
  /** 지금 화면이 탭을 스스로 그리는가 — 네이티브 화면이 실제로 붙어 있을 때만(웹 로그인을 기다리는 동안은 앱 틀이 그린다). */
  const screenHasTabBar = nativeActive && view.natives;

  const body = () => {
    const failed = view.failed ? (
      <StateScreen key="unreachable" title={t.networkTitle} body={t.networkBody}>
        <Button label={t.retry} onPress={retryHandoff} />
      </StateScreen>
    ) : null;
    if (view.handoff) return <HandoffView />;
    if (!view.natives) return failed;
    const screens = opened.map((id) => {
      const tab = tabs.find((item) => item.id === id) ?? removedTab(id);
      const Native = nativeOf(id)?.component;
      if (Native) {
        const presence = panePresence(id === active);
        // 자리는 늘 화면 끝까지 — 탭은 화면의 목록이 안고 함께 움직인다. 상세가 덮고 있는 동안은 자판이 떠도 탭을 치우지 않는다(돌아올 때 뒤늦게 올라오지 않게).
        // 하단 탭이 없는 홈 · 근태는 OS 이동 줄 뒤까지 스크롤이 지나간다(iOS 는 자리가 원래 끝까지다). 자리의 크기는 그대로 둔다 — 숨은 웹 화면이 다시 그려지지 않게.
        const under = (id === HOME_SCREEN_ID || id === ATTENDANCE_SCREEN_ID || id === MY_ROOMS_SCREEN_ID || id === CLEANING_BOARD_SCREEN_ID) && mode !== 'tabs' ? { bottom: -bottomPad } : null;
        const typing = keyboard && Platform.OS === 'android' && id === active && !hiddenBar[id];
        return (
          <View key={`${epoch}:${id}`} onLayout={id === HOME_SCREEN_ID ? onHomeLayout : undefined} {...presence} style={[StyleSheet.absoluteFill, under, presence.style]}>
            <SheetScope.Provider value={id === active && !raised}>
              <Native
                visible={id === active}
                mode={mode}
                tabBar={mode === 'tabs' ? { bar: tabBar(!typing, bottomPad), height: tabBarOver } : null}
                onMenu={() => setDrawer(true)}
                target={nativeTarget?.screen === id ? nativeTarget : null}
                onTabBar={(hide) => setHiddenBar((current) => (!!current[id] === hide ? current : { ...current, [id]: hide }))}
                yuraSpare={listSpare}
                onYuraRoom={(taken) => setYuraRoom((current) => ((id in current ? current[id] : 0) === taken ? current : { ...current, [id]: taken }))}
                registerBack={(handler) => {
                  if (handler) nativeBack.current.set(id, handler);
                  else nativeBack.current.delete(id);
                }}
                registerRetap={(handler) => {
                  if (handler) nativeRetap.current.set(id, handler);
                  else nativeRetap.current.delete(id);
                }}
                scrollsToTop={id === active && scroller === 'native' && screenScrolls}
                notifications={badges.notifications}
                initial={initial}
                tabs={nativeTabs.get(id) ?? NO_TABS}
                onOpenHref={openHref}
                onNotifications={() => openHref(NOTIFICATIONS_HREF)}
                onAccount={() => openHref(ACCOUNT_HREF)}
              />
            </SheetScope.Provider>
          </View>
        );
      }
      const href = tab ? tab.href : menuHref;
      if (!href || !webReady) return null;
      return (
        <WebPane
          key={id === MENU_PANE ? `${epoch}:${id}:${menuRun}` : `${epoch}:${id}`}
          ref={(handle) => {
            if (handle) panes.current.set(id, handle);
            else panes.current.delete(id);
          }}
          origin={origin}
          version={version}
          href={href}
          visible={id === active}
          covered={covered}
          rail={mode !== 'tabs'}
          tabBar={mode === 'tabs' && !(keyboard && id === active) ? tabBarOver : null}
          lift={webLift}
          t={t}
          onEvent={onEvent}
          onPath={(path, search) => onPath(id, path, search)}
          onMessage={(message) => onMessage(id, message)}
          onShown={(next) => setShown((current) => (!!current[id] === next ? current : { ...current, [id]: next }))}
          onDocument={() => setAway((current) => (current[id] ? { ...current, [id]: false } : current))}
        />
      );
    });
    return failed ? [...screens, failed] : screens;
  };

  const busy = leaving || (switching && !orgSheet);
  return (
    <View style={styles.root}>
      {/* 앱 뿌리의 어두운 글자 위에 얹는다 — 떼면 OS 가 아래 것(어두운 글자)으로 돌아간다. */}
      {lightStatus ? <StatusBar style="light" /> : null}
      {/* 막이 덮는 동안 뒤는 읽히지 않는다(iOS 는 막의 `accessibilityViewIsModal`). */}
      <MenuShield importantForAccessibility={busy || raised ? 'no-hide-descendants' : 'auto'} style={styles.behind}>
        <Reveal
          open={drawer}
          enabled={mode !== 'sidebar'}
          onHandle={onHandle}
          menu={mode === 'sidebar' ? null : menuPanel(false)}
          closeLabel={t.close}
          onOpen={() => setDrawer(true)}
          onClose={() => setDrawer(false)}
        >
          <View style={styles.row}>
            {sidebar ? (
              <View style={{ width: metrics.sidebarWidth + insets.left }}>
                {menuPanel(true)}
                <Dim on={dimmed} />
              </View>
            ) : mode !== 'tabs' ? (
              <View>
                <Rail
                  tabs={tabs}
                  menu={menu}
                  activeId={activeId}
                  locale={locale}
                  t={t}
                  initial={initial}
                  expands={mode === 'sidebar'}
                  topInset={insets.top}
                  leftInset={insets.left}
                  bottomInset={insets.bottom}
                  badges={badges.items}
                  notifications={badges.notifications}
                  onMenu={() => (mode === 'sidebar' ? setCollapsed(false) : setDrawer(true))}
                  onEdit={() => openSheet('edit')}
                  onGroup={(id) => {
                    setGroup(id);
                    setCollapsed(false);
                  }}
                  onTab={openTab}
                  onOpen={(row) => openHref(row.href)}
                  onNotifications={() => openHref(NOTIFICATIONS_HREF)}
                  onAccount={() => openHref(ACCOUNT_HREF)}
                />
                <Dim on={dimmed} />
              </View>
            ) : null}
            <View style={[styles.main, { paddingTop: insets.top }]}>
              {/* 상태 줄 자리까지 화면 뒤에 깔린다. 터치 · 화면 읽기에는 없다. */}
              <ScrollTopWatcher
                enabled={scroller === 'web' && screenScrolls}
                onScrollToTop={() => panes.current.get(active)?.scrollToTop()}
                style={StyleSheet.absoluteFill}
              />
              <View style={[styles.stage, { marginBottom: bottomPad }]}>
                {body()}
                <PagePlaceholder
                  key={`placeholder:${epoch}:${active}`}
                  waiting={view.waiting}
                  label={t.loading}
                  initial={initial}
                  rail={mode !== 'tabs'}
                  wide={width - insets.left - (sidebar ? metrics.sidebarWidth : metrics.railWidth) >= RAIL_MIN_WIDTH}
                  bottom={mode === 'tabs' && screenHasTabBar ? tabBarOver : 0}
                />
              </View>
              <View style={[styles.statusStrip, { height: insets.top }]} pointerEvents="none">
                <Dim on={statusStripDim({ dimmed, lift: webLift, native: nativeActive })} />
              </View>
              {bottomPad > 0 ? (
                <View style={[styles.bottomStrip, { height: bottomPad }]} pointerEvents="none">
                  <Dim on={dimmed} />
                </View>
              ) : null}
              {mode === 'tabs' && !screenHasTabBar ? tabBar(tabBarShown, 0) : null}
            </View>
            {/* 떠 있는 유라 — 네이티브 화면 위에만. 화면과 함께 밀리도록 메뉴 끌기 안쪽에 둔다(웹 화면에서는 웹의 유라가 나온다). */}
            {yuraDrawn(yura) ? (
              <YuraFloat
                key={`yura:${epoch}`}
                box={yuraArea}
                home={yuraHome}
                shown={yuraOn}
                alert={yura.alert}
                label={t.yuraOpen}
                onOpen={() => {
                  haptic('light');
                  setYuraNotice(false);
                  yuraEvent({ type: 'tap', spot: yuraSpotFlags(yuraArea, yuraHome) });
                }}
                onMove={setYuraHome}
              />
            ) : null}
          </View>
        </Reveal>

        {sheet ? (
          <QuickSheet
            state={sheet}
            setState={setSheet}
            actions={quickActions}
            pool={[...tabs, ...candidates]}
            candidates={candidates}
            locale={locale}
            t={t}
            onOpenHref={(href) => {
              closeSheet();
              openHref(href);
            }}
            onClose={closeSheet}
          />
        ) : null}
        {toast ? <Toast text={t.bottomNavSaveFailed} bottom={(mode === 'tabs' ? 96 : 24) + insets.bottom} onDone={hideToast} /> : null}
        {yuraNotice && !toast ? <Toast text={t.errNetwork} bottom={(mode === 'tabs' ? 96 : 24) + insets.bottom} onDone={hideYuraNotice} /> : null}
        {yuraUndo && !toast && !yuraNotice ? (
          <YuraUndoToast
            text={t.yuraHiddenToast}
            undo={t.yuraUndo}
            bottom={(mode === 'tabs' ? 96 : 24) + insets.bottom}
            onUndo={showYura}
            onDone={hideYuraUndo}
          />
        ) : null}
        <OrgSwitchSheet
          open={orgSheet}
          me={me}
          onClose={() => setOrgSheet(false)}
        />
      </MenuShield>
      {/* 네이티브 홈의 동반 웹 화면 — 하단 탭 · 레일까지 덮는 맨 앞 자리에 투명하게 놓인다. */}
      {companionUp ? (
        <Companion
          key={`companion:${epoch}`}
          ref={companion}
          origin={origin}
          version={version}
          insets={insets}
          awake={companionNow.awake}
          raised={raised}
          webStage={webStage}
          held={leaving || switching}
          retryHandoff={retryHandoff}
          home={homeStore}
          onEvent={onEvent}
          onMessage={onCompanionMessage}
          onOpenHref={openHref}
          onAstray={refreshMe}
          onDown={onCompanionDown}
        />
      ) : null}
      {closingWeb ? <SignOutView origin={origin} version={version} onDone={() => signOutWaiter.current?.()} /> : null}
      {/* 회사 바꾸기는 시트가 보여 준다 — Android 에서 그 시트를 내렸을 때만 덮는다. */}
      {busy ? <BusyCover label={leaving ? t.logout : t.switching} /> : null}
    </View>
  );
}

/** 유라 창이 내려간 직후에 온 숨김 신호도 그 창에서 고른 것으로 본다(ms). */
const YURA_PANEL_GRACE_MS = 1500;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  behind: { flex: 1 },
  row: { flex: 1, flexDirection: 'row' },
  main: { flex: 1, backgroundColor: ui.background },
  stage: { flex: 1 },
  statusStrip: { position: 'absolute', top: 0, left: 0, right: 0 },
  bottomStrip: { position: 'absolute', bottom: 0, left: 0, right: 0 },
});
