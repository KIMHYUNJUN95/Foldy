// 앱 틀 — 600 미만은 하단 탭, 600~1247 은 왼쪽 레일(78), 1248 이상(높이 600 이상)은 접는 248 사이드바.
// 탭 · 메뉴 · 회사 이름은 `/me` 가 준 것만 그린다(앱은 권한을 계산하지 않는다). 화면 본문은 앱 안 웹 화면이고,
// 네이티브로 옮긴 화면은 `nativeScreens.ts` 에 등록하면 그 자리에 대신 뜬다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { AppMeSuccess, StaffWebMessage } from '../core/contract';
import { backAction } from '../core/back';
import type { HandoffEvent } from '../core/handoff';
import { allRows, bottomTabs, buildMenu, sectionTabsOf, type MenuRow } from '../core/menu';
import { activeIdForPath, classifyNavigation } from '../core/urls';
import { navModeOf, sheetCentredAt } from '../core/layout';
import { MESSAGES_SCREEN_ID, nativeConversationFor, nativeInboxFor } from '../messages/switch';
import { useSession } from '../session/SessionProvider';
import { Button } from '../ui/Button';
import { Overlay } from '../ui/Overlay';
import { LoadingScreen, StateScreen } from '../ui/StateScreen';
import { metrics, ui } from '../ui/tokens';
import { HandoffView } from '../web/HandoffView';
import { WebPane, type WebPaneHandle } from '../web/WebPane';
import { Dim } from './Dim';
import { ConfirmDialog } from './ConfirmDialog';
import { ACCOUNT_HREF, MenuPanel, NOTIFICATIONS_HREF } from './MenuPanel';
import { OrgSwitchSheet } from './OrgSwitchSheet';
import { Rail } from './Rail';
import { TabBar } from './TabBar';
import { nativeScreenFor } from './nativeScreens';

/** 탭에 없는 화면(메뉴 줄 · 알림 · 내 정보)이 뜨는 자리. */
const MENU_PANE = 'menu';
const SIGN_OUT_WAIT_MS = 3000;

type Badges = { notifications: number; items: Record<string, number> };
const NO_BADGES: Badges = { notifications: 0, items: {} };
const NO_TABS: readonly { id: string; href: string }[] = [];

export function Shell({ me }: { me: AppMeSuccess }) {
  const { config, version, locale, t, epoch, webStage, switching, logout, webEvent, retryHandoff } = useSession();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const mode = navModeOf(width, height);
  const origin = config?.origin ?? '';

  const tabs = useMemo(() => bottomTabs(me.bottomTabs), [me.bottomTabs]);
  const menu = useMemo(() => buildMenu(me.menu), [me.menu]);
  const known = useMemo(() => [...tabs, ...allRows(menu)], [tabs, menu]);
  const firstId = tabs[0]?.id ?? MENU_PANE;

  const [active, setActive] = useState(firstId);
  const [opened, setOpened] = useState<string[]>([firstId]);
  const [menuHref, setMenuHref] = useState(tabs[0] ? '' : '/mobile');
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [hiddenBar, setHiddenBar] = useState<Record<string, boolean>>({});
  const [badges, setBadges] = useState<Badges>(NO_BADGES);
  // 웹 시트가 열린 화면 — 그 화면을 보는 동안 앱 틀을 같이 어둡게 한다.
  const [modal, setModal] = useState<Record<string, boolean>>({});
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [orgSheet, setOrgSheet] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const panes = useRef(new Map<string, WebPaneHandle>());
  const lastEscapeAt = useRef(0);
  const signOutWaiter = useRef<(() => void) | null>(null);
  // 네이티브 화면: 바로 열 대화 · 화면이 맡긴 Android 뒤로.
  const [nativeTarget, setNativeTarget] = useState<{ id: string; seq: number } | null>(null);
  const nativeBack = useRef(new Map<string, () => boolean>());

  // 회사가 바뀌거나 다시 들어오면(epoch) 앞 회사의 화면 · 배지 · 열린 창을 남기지 않는다.
  const [seenEpoch, setSeenEpoch] = useState(epoch);
  if (seenEpoch !== epoch) {
    setSeenEpoch(epoch);
    setActive(firstId);
    setOpened([firstId]);
    setMenuHref(tabs[0] ? '' : '/mobile');
    setPaths({});
    setHiddenBar({});
    setBadges(NO_BADGES);
    setModal({});
    setDrawer(false);
    setOrgSheet(false);
    setConfirm(false);
    setNativeTarget(null);
  }
  // 서버가 탭을 바꿔 보냈는데 보던 탭이 사라졌으면 첫 탭으로.
  // 네이티브로 옮긴 화면은 탭이 아니어도(메뉴 줄) 제 자리를 갖는다 — 메뉴에서 사라졌으면 같이 닫는다.
  const nativeOpen = (id: string) => nativeScreenFor(id) !== null && known.some((row) => row.id === id);
  if (active !== MENU_PANE && !tabs.some((tab) => tab.id === active) && !nativeOpen(active)) {
    setActive(firstId);
    setOpened((list) => (list.includes(firstId) ? list : [...list, firstId]));
  }

  const show = useCallback((id: string) => {
    setActive(id);
    setOpened((list) => (list.includes(id) ? list : [...list, id]));
  }, []);

  const openTab = useCallback(
    (tab: MenuRow) => {
      // 보고 있는 탭을 다시 누르면 그 탭의 첫 화면으로(이미 첫 화면이면 맨 위로).
      if (tab.id === active) panes.current.get(tab.id)?.open(tab.href);
      show(tab.id);
    },
    [active, show],
  );

  const openHref = useCallback(
    (href: string) => {
      const tab = tabs.find((item) => item.href === href);
      const native = known.find((item) => item.href === href && nativeScreenFor(item.id) !== null);
      if (native) show(native.id);
      else if (tab) {
        panes.current.get(tab.id)?.open(tab.href);
        show(tab.id);
      } else {
        const pane = panes.current.get(MENU_PANE);
        if (pane) pane.open(href);
        setMenuHref((current) => current || href);
        show(MENU_PANE);
      }
      setDrawer(false);
    },
    [known, show, tabs],
  );

  const onMessage = useCallback((id: string, message: StaffWebMessage) => {
    if (message.type === 'open-menu') setDrawer(true);
    else if (message.type === 'chrome') {
      const hide = !message.tabBar;
      // 같은 값이 거듭 와도 다시 그리지 않는다.
      setHiddenBar((current) => (!!current[id] === hide ? current : { ...current, [id]: hide }));
    } else if (message.type === 'badges') {
      // 합치지 않고 통째로 바꾼다 — 없는 키는 0 이다.
      setBadges({ notifications: message.notifications, items: message.items });
    } else if (message.type === 'modal') {
      setModal((current) => (!!current[id] === message.open ? current : { ...current, [id]: message.open }));
    }
  }, []);

  const messageTabs = useMemo(() => sectionTabsOf(me.menu, MESSAGES_SCREEN_ID), [me.menu]);
  const pathsRef = useRef(paths);
  useEffect(() => {
    pathsRef.current = paths;
  }, [paths]);
  const messagesNative = nativeScreenFor(MESSAGES_SCREEN_ID) !== null && known.some((row) => row.id === MESSAGES_SCREEN_ID);
  /** 대화 주소에서 오던 자리로 되돌리는 중인 웹 화면 — 같은 주소 신호가 거듭 와도 한 번만 되돌린다. */
  const returning = useRef(new Map<string, string>());
  const onPath = useCallback(
    (id: string, path: string) => {
      // 웹 화면(알림 · 넘긴 일 · 링크)이 대화를 열려 하면, 스위치가 켜진 번들에서만 네이티브 화면이 받는다.
      const conversation = nativeConversationFor(path, messagesNative);
      if (conversation && returning.current.get(id) === conversation) return;
      returning.current.delete(id);
      if (conversation) {
        setNativeTarget((current) => ({ id: conversation, seq: (current?.seq ?? 0) + 1 }));
        show(MESSAGES_SCREEN_ID);
        // 웹 화면은 오던 자리로 돌려 둔다(돌아왔을 때 대화가 두 번 보이지 않게).
        const pane = panes.current.get(id);
        if (pane?.canGoBack()) {
          returning.current.set(id, conversation);
          pane.goBack();
        }
        return;
      }
      // 웹 화면의 탭 줄(피드백 → 「메시지」)이 메시지 목록으로 가려 하면 네이티브 화면으로 돌아온다.
      // 웹 탭은 기록을 바꿔치기(replace)해서 뒤로 가기로는 못 돌린다 — 보던 주소를 다시 연다.
      if (nativeInboxFor(path, messagesNative)) {
        show(MESSAGES_SCREEN_ID);
        const before = pathsRef.current[id];
        if (before && !nativeInboxFor(before, true)) panes.current.get(id)?.open(before);
        return;
      }
      setPaths((current) => (current[id] === path ? current : { ...current, [id]: path }));
    },
    [messagesNative, show],
  );

  const onEvent = useCallback(
    (event: HandoffEvent) => {
      // 로그아웃 중에 웹이 로그인 주소로 가는 것은 기다리던 일이다 — 세션 끊김으로 다루지 않는다.
      // 거절(403 등) · 연결 실패도 여기서 끝낸다 — 더 기다려도 되지 않고, 기기의 웹 쿠키 · 저장소는 앱이 직접 지운다.
      if (signOutWaiter.current && event.type !== 'timeout' && classifyNavigation(event.url, origin).kind === 'login') {
        signOutWaiter.current();
        return;
      }
      webEvent(event);
    },
    [origin, webEvent],
  );

  const doLogout = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    await logout(
      () =>
        new Promise<void>((resolve) => {
          const pane = panes.current.get(active) ?? [...panes.current.values()][0];
          if (!pane) return resolve();
          const timer = setTimeout(done, SIGN_OUT_WAIT_MS);
          function done() {
            clearTimeout(timer);
            signOutWaiter.current = null;
            resolve();
          }
          signOutWaiter.current = done;
          pane.signOut();
        }),
    );
    // 여기까지 오면 화면은 이미 로그인으로 바뀌었다(이 틀은 사라진다).
  }, [active, leaving, logout]);

  // Android 뒤로: 앱 창 닫기 → 웹 시트 닫기 → 웹 화면 뒤로 → 첫 탭 → 앱 나가기(판정은 core/back.ts).
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // 네이티브 화면이 먼저 받는다(대화 · 사진 · 시트 닫기) — 앱 창이 열려 있거나 잠긴 동안은 아니다.
      if (!(leaving || switching || confirm || orgSheet || drawer) && nativeBack.current.get(active)?.()) return true;
      const pane = panes.current.get(active);
      const action = backAction({
        locked: leaving || switching,
        overlay: confirm || orgSheet || drawer,
        modalOpen: !!modal[active] && !!pane,
        lastEscapeAt: lastEscapeAt.current,
        now: Date.now(),
        canGoBack: pane?.canGoBack() ?? false,
        onFirstTab: active === firstId,
      });
      lastEscapeAt.current = action === 'escape' ? Date.now() : 0;
      if (action === 'close-overlay') {
        if (confirm) setConfirm(false);
        else if (orgSheet) setOrgSheet(false);
        else setDrawer(false);
      } else if (action === 'escape') pane?.closeSheet();
      else if (action === 'web-back') pane?.goBack();
      else if (action === 'first-tab') show(firstId);
      return action !== 'exit';
    });
    return () => subscription.remove();
  }, [active, confirm, drawer, firstId, leaving, modal, orgSheet, show, switching]);

  const name = me.user.name?.trim() || me.user.email;
  const initial = Array.from(name || '·')[0] ?? '·';
  const activeId = activeIdForPath(paths[active] ?? '', known) ?? (active === MENU_PANE ? null : active);
  const tabBarShown = mode === 'tabs' && !hiddenBar[active];
  const sidebar = mode === 'sidebar' && !collapsed;
  const dimmed = !!modal[active] && !leaving;
  // 탭 바가 없을 때 아래 안전 영역: iOS 는 웹이 env() 로 한 번 처리한다. Android 웹 화면은 그 값을 못 받는 판이 있어 앱이 띄운다.
  const bottomPad = tabBarShown || Platform.OS === 'ios' ? 0 : insets.bottom;

  const menuPanel = (onCollapse?: () => void) => (
    <MenuPanel
      menu={menu}
      me={me}
      activeId={activeId}
      locale={locale}
      t={t}
      badges={badges.items}
      topInset={insets.top}
      bottomInset={insets.bottom}
      onCollapse={onCollapse}
      onOpen={(row) => openHref(row.href)}
      onAccount={openHref}
      onSwitchCompany={() => {
        setDrawer(false);
        setOrgSheet(true);
      }}
      onLogout={() => {
        setDrawer(false);
        setConfirm(true);
      }}
    />
  );

  const body = () => {
    if (webStage === 'unreachable') {
      return (
        <StateScreen title={t.networkTitle} body={t.networkBody}>
          <Button label={t.retry} onPress={retryHandoff} />
        </StateScreen>
      );
    }
    if (webStage !== 'moving' && webStage !== 'entered') {
      return (
        <>
          <LoadingScreen label={t.loading} />
          <HandoffView />
        </>
      );
    }
    return opened.map((id) => {
      const tab = tabs.find((item) => item.id === id);
      const Native = id !== MENU_PANE && known.some((row) => row.id === id) ? nativeScreenFor(id) : null;
      if (Native) {
        return (
          <Native
            key={`${epoch}:${id}`}
            visible={id === active}
            mode={mode}
            onMenu={() => setDrawer(true)}
            target={id === MESSAGES_SCREEN_ID ? nativeTarget : null}
            onTabBar={(hide) => setHiddenBar((current) => (!!current[id] === hide ? current : { ...current, [id]: hide }))}
            registerBack={(handler) => {
              if (handler) nativeBack.current.set(id, handler);
              else nativeBack.current.delete(id);
            }}
            notifications={badges.notifications}
            initial={initial}
            tabs={id === MESSAGES_SCREEN_ID ? messageTabs : NO_TABS}
            onOpenHref={openHref}
            onNotifications={() => openHref(NOTIFICATIONS_HREF)}
            onAccount={() => openHref(ACCOUNT_HREF)}
          />
        );
      }
      const href = tab ? tab.href : menuHref;
      if (!href) return null;
      return (
        <WebPane
          key={`${epoch}:${id}`}
          ref={(handle) => {
            if (handle) panes.current.set(id, handle);
            else panes.current.delete(id);
          }}
          origin={origin}
          version={version}
          href={href}
          visible={id === active}
          rail={mode !== 'tabs'}
          t={t}
          onEvent={onEvent}
          onPath={(path) => onPath(id, path)}
          onMessage={(message) => onMessage(id, message)}
        />
      );
    });
  };

  return (
    <View style={styles.root}>
      <View style={styles.row}>
        {sidebar ? (
          <View style={styles.sidebar}>
            {menuPanel(() => setCollapsed(true))}
            <Dim on={dimmed} />
          </View>
        ) : mode !== 'tabs' ? (
          <View>
            <Rail
              tabs={tabs}
              activeId={activeId}
              locale={locale}
              t={t}
              initial={initial}
              expands={mode === 'sidebar'}
              topInset={insets.top}
              badges={badges.items}
              notifications={badges.notifications}
              bottomInset={insets.bottom}
              onMenu={() => (mode === 'sidebar' ? setCollapsed(false) : setDrawer(true))}
              onTab={openTab}
              onNotifications={() => openHref(NOTIFICATIONS_HREF)}
              onAccount={() => openHref(ACCOUNT_HREF)}
            />
            <Dim on={dimmed} />
          </View>
        ) : null}
        <View style={[styles.main, { paddingTop: insets.top }]}>
          <View style={[styles.stage, { marginBottom: bottomPad }]}>{body()}</View>
          <View style={[styles.statusStrip, { height: insets.top }]} pointerEvents="none">
            <Dim on={dimmed} />
          </View>
          {bottomPad > 0 ? (
            <View style={[styles.bottomStrip, { height: bottomPad }]} pointerEvents="none">
              <Dim on={dimmed} />
            </View>
          ) : null}
          {tabBarShown ? (
            <View>
              <TabBar
                tabs={tabs}
                activeId={activeId}
                locale={locale}
                t={t}
                bottomInset={insets.bottom}
                badges={badges.items}
                onTab={openTab}
                onCentre={() => setDrawer(true)}
                dimmed={dimmed}
              />
              <Dim on={dimmed} />
            </View>
          ) : null}
        </View>
      </View>

      <Overlay open={drawer && !sidebar} onClose={() => setDrawer(false)} closeLabel={t.close} from="left" panelStyle={styles.drawer}>
        {menuPanel()}
      </Overlay>
      <OrgSwitchSheet
        open={orgSheet}
        centred={sheetCentredAt(width, height)}
        me={me}
        bottomInset={insets.bottom}
        onClose={() => setOrgSheet(false)}
      />
      <ConfirmDialog
        open={confirm}
        title={t.logoutConfirmTitle}
        body={t.logoutConfirmBody}
        confirmLabel={t.logout}
        cancelLabel={t.cancel}
        closeLabel={t.close}
        busy={leaving}
        onConfirm={() => void doLogout()}
        onCancel={() => setConfirm(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  row: { flex: 1, flexDirection: 'row' },
  sidebar: {
    width: metrics.sidebarWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: 'rgba(0,0,0,0.08)',
  },
  main: { flex: 1, backgroundColor: ui.background },
  stage: { flex: 1 },
  statusStrip: { position: 'absolute', top: 0, left: 0, right: 0 },
  bottomStrip: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  drawer: { width: '86%', maxWidth: metrics.drawerMaxWidth, height: '100%', backgroundColor: ui.background },
});
