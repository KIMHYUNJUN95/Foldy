// 손님 메시지(읽기) — 네이티브 화면. 폰 · 폴드는 목록 → 대화, 태블릿(≥1000)은 목록 | 대화 두 칸.
// 시험용 스위치(`EXPO_PUBLIC_NATIVE_MESSAGES=1`)를 켠 빌드에만 들어간다 — `shell/nativeScreens.ts`.
// 메시지 · 손님 정보는 메모리(`messages/store.ts`)에만 있다. 기기 저장소 · 로그에 남기지 않는다.
import type { FlashListRef } from '@shopify/flash-list';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Animated, Easing, Keyboard, Platform, StyleSheet, useWindowDimensions, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { guestCopyFor, navTabLabel } from '../../i18n/copy';
import { useSession } from '../../session/SessionProvider';
import type { NativeScreenProps } from '../../shell/nativeScreens';
import { useReducedMotion } from '../../ui/Press';
import { DRAWER_EASING, ui } from '../../ui/tokens';
import { LIST_PANE_WIDTH } from '../layout';
import { onceOpener, splitAt } from '../model';
import { placeNamerOf, sessionBuildingNames } from '../places';
import type { MessagesStore } from '../store';

import { Empty, gm, useNow } from './common';
import { InboxPane, type InboxItem } from './InboxPane';
import { ThreadPane } from './ThreadPane';

/** 번들 확인(`scripts/check-bundle.mjs`)이 찾는 표식 — 스위치를 끈 번들에는 이 글자가 없어야 한다. */
const SCREEN_TEST_ID = 'native-messages-screen';

const EDGE_WIDTH = 28;

export function MessagesScreen(props: NativeScreenProps) {
  const session = useSession();
  const store = session.messages;
  const organizationId = session.phase.kind === 'ready' ? session.phase.me.organization.id : null;
  if (!store || !organizationId) return null;
  return <Screen {...props} store={store} organizationId={organizationId} />;
}

function Screen({
  visible,
  mode,
  onMenu,
  target,
  onTabBar,
  registerBack,
  registerRetap,
  scrollsToTop,
  notifications,
  initial,
  tabs,
  onOpenHref,
  onNotifications,
  onAccount,
  store,
  organizationId,
}: NativeScreenProps & { store: MessagesStore; organizationId: string }) {
  const { locale, t, wantMessages, openMessage, phase, switching, ending, photos } = useSession();
  const capabilities = phase.kind === 'ready' ? phase.me.capabilities : null;
  // 답장 권한이 없으면 쓰는 것이 하나도 없다(서버도 다시 확인한다).
  const canReply = capabilities?.includes('guest_messages.reply') ?? false;
  const canManage = capabilities?.includes('guest_messages.manage') ?? false;
  // 건물 이름표는 지금 회사의 `/me` 것 — 회사를 바꾸면 새 표로 바뀐다. 그릴 때만 쓴다.
  const namer = useMemo(() => placeNamerOf(sessionBuildingNames({ phase })), [phase]);
  const tabRows = useMemo(() => tabs.map((tab) => ({ id: tab.id, label: navTabLabel(locale, tab.id) })), [tabs, locale]);
  const openTab = useCallback(
    (id: string) => {
      const tab = tabs.find((row) => row.id === id);
      if (tab) onOpenHref(tab.href);
    },
    [tabs, onOpenHref],
  );
  const insets = useSafeAreaInsets();
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const copy = useMemo(() => guestCopyFor(locale), [locale]);
  const now = useNow();

  // 두 칸은 웹의 태블릿 기준으로 정한다(레일 모드의 가로 태블릿도 두 칸).
  const window = useWindowDimensions();
  const split = splitAt(window.width, window.height);
  const threadId = state.thread.id;
  const covering = threadId !== null && !split;

  // 처음 보일 때 불러온다(다른 탭에 있는 동안은 부르지 않는다). 알림 · 링크로 온 대화는 그 뒤에 연다.
  const targetId = target?.id ?? null;
  const targetSeq = target?.seq ?? null;
  // 보이는 동안 스토어가 비워지면(회사 바꾸기가 거절됐을 때 등) 문지기가 다시 채운다 — `messages/gate.ts`.
  const [once] = useState(onceOpener);
  const wanted = visible || targetId !== null;
  useEffect(() => {
    wantMessages(wanted);
  }, [wantMessages, wanted, organizationId]);
  useEffect(() => () => wantMessages(false), [wantMessages]);
  useEffect(() => {
    // 문지기를 거친다 — 회사 바꾸는 중 · 끝내는 중이면 열지 않고, 끝난 뒤(같은 세션이 남았으면) 다시 해 본다.
    // 같은 목표는 한 번만 — 닫은 대화가 회사 바꾸기 거절 · 로그아웃 실패 뒤 다시 열리지 않는다.
    if (targetId === null || switching || ending) return;
    once(`${targetId}:${targetSeq}`, () => openMessage(targetId));
  }, [once, openMessage, organizationId, targetId, targetSeq, switching, ending]);
  // 목록 주소로 열렸으면 앞서 연 대화를 덮은 채 두지 않는다(그리기 전에 닫아 대화가 비치지 않게). 쓰던 답장은 남는다. 두 칸이면 목록이 이미 보인다.
  useLayoutEffect(() => {
    if (targetSeq === null || targetId !== null) return;
    once(`list:${targetSeq}`, () => {
      if (covering) {
        Keyboard.dismiss();
        store.closeThread();
      }
      return true;
    });
  }, [once, covering, store, targetId, targetSeq]);
  // 화면이 안 보이면 끊김 뒤 다시 읽기를 멈춘다(보이면 바로 한 번).
  useEffect(() => {
    store.shown(visible);
  }, [store, visible]);
  useEffect(() => () => store.shown(false), [store]);

  // 사진 주소는 30분쯤 뒤 끝난다 — 보고 있는 동안 1분마다 확인해, 끝났으면 대화를 다시 읽는다(스토어가 한 번만 부른다).
  useEffect(() => {
    if (visible) store.checkMedia();
  }, [now, visible, store]);

  // 앱 틀이 주는 함수는 그릴 때마다 새것이라 ref 로 잡아 둔다.
  const shell = useRef({ onTabBar, registerBack, registerRetap });
  useEffect(() => {
    shell.current = { onTabBar, registerBack, registerRetap };
  });

  // 폰에서 대화를 보는 동안은 하단 탭을 가린다.
  useEffect(() => {
    shell.current.onTabBar(covering);
  }, [covering]);
  useEffect(() => () => shell.current.onTabBar(false), []);

  const closer = useRef<(() => void) | null>(null);
  const setCloser = useCallback((close: (() => void) | null) => {
    closer.current = close;
  }, []);
  // 뒤로 단추 · Android 뒤로 — 대화에서 목록으로(움직임이 끝난 뒤 닫는다).
  const back = useCallback(() => {
    // 자판이 열린 채 목록으로 가면 자판이 목록 위에 남는다.
    Keyboard.dismiss();
    if (closer.current) closer.current();
    else store.closeThread();
  }, [store]);
  useEffect(() => {
    if (!covering) return;
    shell.current.registerBack(() => {
      back();
      return true;
    });
    return () => shell.current.registerBack(null);
  }, [covering, back]);

  // 탭 다시 누르기 — 대화가 목록을 덮고 있으면 목록으로(뒤로 단추와 같은 길이라 쓰던 답장은 남는다), 목록이 보이면 맨 위로.
  const listRef = useRef<FlashListRef<InboxItem>>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    shell.current.registerRetap(() => {
      if (covering) back();
      else listRef.current?.scrollToOffset({ offset: 0, animated: !reduced });
    });
    return () => shell.current.registerRetap(null);
  }, [covering, back, reduced]);

  const openThread = useCallback((id: string) => store.openThread(id), [store]);

  // iOS 는 탭 바가 가려지면(대화) · 레일/사이드바 모드면 아래 안전 영역을 화면이 직접 띄운다. Android 는 앱 틀이 띄운다.
  const bottomInset = Platform.OS === 'ios' ? insets.bottom : 0;
  const listBottom = mode === 'tabs' ? 0 : bottomInset;

  const list = (
    <InboxPane
      listRef={listRef}
      // 대화 화면은 받지 않는다(읽던 자리). 두 칸이면 목록 쪽만 켠다.
      scrollsToTop={scrollsToTop && !covering}
      store={store}
      state={state}
      copy={copy}
      t={t}
      locale={locale}
      now={now}
      split={split}
      showMenu={mode === 'tabs'}
      selectedId={split ? threadId : null}
      bottomInset={listBottom}
      namer={namer}
      notifications={notifications}
      initial={initial}
      tabs={tabRows}
      onTab={openTab}
      onNotifications={onNotifications}
      onAccount={onAccount}
      onOpen={openThread}
      onMenu={onMenu}
    />
  );

  return (
    <View testID={SCREEN_TEST_ID} style={[StyleSheet.absoluteFill, styles.root]}>
      {split ? (
        <View style={styles.split}>
          <View style={styles.listPane}>{list}</View>
          <View style={styles.threadPane}>
            {threadId ? (
              <ThreadPane
                key={threadId}
                store={store}
                thread={state.thread}
                copy={copy}
                t={t}
                locale={locale}
                now={now}
                onBack={null}
                bottomInset={bottomInset}
                namer={namer}
                canReply={canReply}
                canManage={canManage}
                photos={photos}
                onOpenHref={onOpenHref}
              />
            ) : (
              <View style={styles.pick}>
                <Empty title={copy.pickConversation} />
              </View>
            )}
          </View>
        </View>
      ) : (
        <>
          <View style={styles.fill} importantForAccessibility={covering ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={covering}>
            {list}
          </View>
          {threadId ? (
            <Slide key={threadId} onCloser={setCloser} onClosed={store.closeThread}>
              <ThreadPane
                store={store}
                thread={state.thread}
                copy={copy}
                t={t}
                locale={locale}
                now={now}
                onBack={back}
                bottomInset={bottomInset}
                namer={namer}
                canReply={canReply}
                canManage={canManage}
                photos={photos}
                onOpenHref={onOpenHref}
              />
            </Slide>
          ) : null}
        </>
      )}
    </View>
  );
}

type SlideProps = {
  /** 닫는 함수를 화면에 알려 준다(뒤로 단추 · Android 뒤로가 같은 길로 닫게). 사라질 때 null. */
  onCloser: (close: (() => void) | null) => void;
  onClosed: () => void;
  children: React.ReactNode;
};

type Drag = { x0: number; y0: number; x: number; at: number; vx: number; active: boolean };

/** 대화가 오른쪽에서 들어오고, 돌아갈 때 오른쪽으로 나간다. iOS 는 왼쪽 끝에서 밀어 돌아갈 수 있다. 움직임 줄이기면 바로 바뀐다. */
function Slide({ onCloser, onClosed, children }: SlideProps) {
  const { width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [x] = useState(() => new Animated.Value(width));
  const left = useRef(0);
  const leaving = useRef(false);
  const drag = useRef<Drag>({ x0: 0, y0: 0, x: 0, at: 0, vx: 0, active: false });

  useEffect(() => {
    if (leaving.current) return;
    if (reduced) {
      x.setValue(0);
      return;
    }
    const animation = Animated.timing(x, { toValue: 0, duration: 280, easing: Easing.bezier(...DRAWER_EASING), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [reduced, x]);

  const close = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    if (reduced) {
      onClosed();
      return;
    }
    Animated.timing(x, { toValue: width, duration: 220, easing: Easing.bezier(...DRAWER_EASING), useNativeDriver: true }).start(() => onClosed());
  }, [onClosed, reduced, width, x]);

  useEffect(() => {
    onCloser(close);
    return () => onCloser(null);
  }, [close, onCloser]);

  const settle = () => {
    drag.current.active = false;
    Animated.timing(x, { toValue: 0, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  };

  return (
    <Animated.View
      // 레일이 있는 폭(폴드)에서는 이 칸이 화면 왼쪽 끝에서 시작하지 않는다 — 칸의 왼쪽 끝을 재 둔다.
      onLayout={(event: LayoutChangeEvent) => {
        left.current = width - event.nativeEvent.layout.width;
      }}
      style={[StyleSheet.absoluteFill, styles.cover, { transform: [{ translateX: x }] }]}
      onStartShouldSetResponderCapture={(event: GestureResponderEvent) => {
        const { pageX, pageY, timestamp } = event.nativeEvent;
        drag.current = { x0: pageX, y0: pageY, x: pageX, at: timestamp, vx: 0, active: false };
        return false;
      }}
      // 왼쪽 끝에서 시작해 옆으로 민 것만 잡는다 — 대화의 세로 스크롤은 그대로 둔다.
      onMoveShouldSetResponderCapture={(event: GestureResponderEvent) => {
        if (Platform.OS !== 'ios' || leaving.current) return false;
        const d = drag.current;
        const dx = event.nativeEvent.pageX - d.x0;
        const dy = event.nativeEvent.pageY - d.y0;
        if (d.x0 - left.current >= EDGE_WIDTH || dx <= 8 || Math.abs(dx) <= Math.abs(dy) * 1.5) return false;
        d.active = true;
        return true;
      }}
      onResponderMove={(event: GestureResponderEvent) => {
        const d = drag.current;
        if (!d.active) return;
        const { pageX, timestamp } = event.nativeEvent;
        const dt = timestamp - d.at;
        if (dt > 0) d.vx = (pageX - d.x) / dt;
        d.x = pageX;
        d.at = timestamp;
        x.setValue(Math.max(0, pageX - d.x0));
      }}
      onResponderRelease={() => {
        const d = drag.current;
        if (!d.active) return;
        d.active = false;
        // 멀리 밀지 않아도 빠르게 튕기면 돌아간다.
        if (d.x - d.x0 > width / 3 || d.vx > 0.5) close();
        else settle();
      }}
      onResponderTerminate={settle}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: ui.background },
  fill: { flex: 1 },
  split: { flex: 1, flexDirection: 'row' },
  listPane: { width: LIST_PANE_WIDTH, backgroundColor: gm.pane },
  threadPane: { flex: 1, backgroundColor: ui.background },
  pick: { flex: 1, justifyContent: 'center' },
  cover: { backgroundColor: ui.background },
});
