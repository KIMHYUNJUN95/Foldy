// 손님 메시지 — 네이티브 화면. 폰 · 폴드는 목록 → 대화 → 손님 정보가 OS 스택으로 쌓이고(규칙은 messages/stack.ts), 태블릿(≥1000)은 목록 | 대화 두 칸.
// 두 칸의 오른쪽도 같은 스택이다 — 폭이 바뀌어도 대화 화면이 새로 만들어지지 않아 읽던 자리 · 쓰던 글이 남는다.
// 시험용 스위치(`EXPO_PUBLIC_NATIVE_MESSAGES=1`)를 켠 빌드에만 들어간다 — `shell/nativeScreens.ts`.
// 메시지 · 손님 정보는 메모리(`messages/store.ts`)에만 있다. 기기 저장소 · 로그에 남기지 않는다.
import type { FlashListRef } from '@shopify/flash-list';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { guestCopyFor, navTabLabel } from '../../i18n/copy';
import { useSession } from '../../session/SessionProvider';
import type { NativeScreenProps } from '../../shell/nativeScreens';
import { NativeStack, TabRoot } from '../../ui/NativeStack';
import { useReducedMotion } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { LIST_PANE_WIDTH } from '../layout';
import { onceOpener, splitAt } from '../model';
import { placeNamerOf, sessionBuildingNames } from '../places';
import { appeared, back as backOf, dismissed, follow, infoSheetOpen, NO_SCREENS, opened, screensOf, settled, toList } from '../stack';
import type { MessagesStore } from '../store';

import { Empty, gm, useNow } from './common';
import { createListPlace, InboxPane, type InboxItem } from './InboxPane';
import { InfoPane } from './InfoPane';
import { ThreadPane } from './ThreadPane';

/** 번들 확인(`scripts/check-bundle.mjs`)이 찾는 표식 — 스위치를 끈 번들에는 이 글자가 없어야 한다. */
const SCREEN_TEST_ID = 'native-messages-screen';
/** 나가는 움직임(보통 0.35~0.5초)이 끝났다는 신호를 기다리는 한도. */
const LEAVE_LIMIT_MS = 1000;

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
  tabBar,
  onMenu,
  target,
  onTabBar,
  onYuraRoom,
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
  const [nav, setNav] = useState(NO_SCREENS);
  const shown = follow(nav, threadId, state.thread.data !== null);
  if (shown !== nav) setNav(shown);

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
    once(`${targetId}:${targetSeq}`, () => {
      if (!openMessage(targetId)) return false;
      setNav((current) => opened(current, targetId));
      return true;
    });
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
  const shell = useRef({ onTabBar, onYuraRoom, registerBack, registerRetap });
  useEffect(() => {
    shell.current = { onTabBar, onYuraRoom, registerBack, registerRetap };
  });

  // 폰에서 대화가 목록(하단 탭 포함)을 덮고 있다고 앱 틀에 알린다.
  useEffect(() => {
    shell.current.onTabBar(covering);
  }, [covering]);
  useEffect(() => () => shell.current.onTabBar(false), []);
  // 대화가 열려 있으면(넓은 화면의 오른쪽 칸 포함) 떠 있는 유라가 답장 칸 · 보내기 단추를 가리지 않게 숨는다.
  const threadOpen = threadId !== null;
  useEffect(() => {
    shell.current.onYuraRoom(threadOpen ? null : 0);
  }, [threadOpen]);
  useEffect(() => () => shell.current.onYuraRoom(0), []);

  // 대화를 닫는 정리는 화면이 실제로 사라진 뒤에만 — 밀다가 취소하면 아무 일도 없다.
  const gone = shown.leaving === 'gone' ? shown.threadId : null;
  useEffect(() => {
    if (gone !== null && store.getState().thread.id === gone) store.closeThread();
  }, [gone, store]);
  const onAppear = useCallback((key: string) => setNav((current) => appeared(current, key)), []);
  // 안 보이는 화면 · 두 칸에서는 나가는 움직임이 끝났다는 신호를 기다리지 않는다.
  const moving = shown.leaving === 'moving';
  if (moving && (!visible || split)) setNav(settled(shown));
  // 신호가 끝내 안 오면 여기서 끝낸다 — 대화가 빠진 채 갇히지 않게.
  useEffect(() => {
    if (!moving) return;
    const timer = setTimeout(() => setNav(settled), LEAVE_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [moving]);
  const onDismissed = useCallback((key: string) => setNav((current) => dismissed(current, key)), []);

  // 뒤로 단추 · Android 뒤로 — 손님 정보에서 대화로, 대화에서 목록으로.
  const back = useCallback(() => {
    // 자판이 열린 채 목록으로 가면 자판이 목록 위에 남는다.
    Keyboard.dismiss();
    setNav(backOf);
  }, []);
  const setInfo = useCallback((info: boolean) => {
    if (info) Keyboard.dismiss();
    setNav((current) => ({ ...current, info }));
  }, []);
  useEffect(() => {
    if (!covering) return;
    shell.current.registerBack(() => {
      back();
      return true;
    });
    return () => shell.current.registerBack(null);
  }, [covering, back]);

  // 탭 다시 누르기 — 대화 · 손님 정보가 목록을 덮고 있으면 목록으로(쓰던 답장은 남는다), 목록이 보이면 맨 위로.
  const listRef = useRef<FlashListRef<InboxItem>>(null);
  const [place] = useState(createListPlace);
  const reduced = useReducedMotion();
  useEffect(() => {
    shell.current.registerRetap(() => {
      if (covering) {
        Keyboard.dismiss();
        setNav(toList);
      } else listRef.current?.scrollToOffset({ offset: 0, animated: !reduced });
    });
    return () => shell.current.registerRetap(null);
  }, [covering, reduced]);

  const openThread = useCallback(
    (id: string) => {
      store.openThread(id);
      setNav((current) => opened(current, id));
    },
    [store],
  );

  // iOS 는 탭 바가 가려지면(대화) · 레일/사이드바 모드면 아래 안전 영역을 화면이 직접 띄운다. Android 는 앱 틀이 띄운다.
  const bottomInset = Platform.OS === 'ios' ? insets.bottom : 0;
  const listBottom = mode === 'tabs' ? 0 : bottomInset;

  const list = (
    <InboxPane
      listRef={listRef}
      place={place}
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

  const data = state.thread.data;
  const content = {
    root: () =>
      split ? (
        <View style={styles.pick}>
          <Empty title={copy.pickConversation} />
        </View>
      ) : (
        <TabRoot tabBar={tabBar}>{list}</TabRoot>
      ),
    thread: () => (
      <ThreadPane
        store={store}
        thread={state.thread}
        copy={copy}
        t={t}
        locale={locale}
        now={now}
        onBack={split ? null : back}
        bottomInset={bottomInset}
        namer={namer}
        canReply={canReply}
        canManage={canManage}
        photos={photos}
        info={infoSheetOpen(shown, { split, visible })}
        onInfo={setInfo}
        onOpenHref={onOpenHref}
      />
    ),
    info: () =>
      data ? (
        <InfoPane data={data} copy={copy} t={t} locale={locale} namer={namer} writer={visible ? store.writer : null} bottomInset={bottomInset} onBack={back} />
      ) : null,
  };

  return (
    <View testID={SCREEN_TEST_ID} style={[StyleSheet.absoluteFill, styles.root, split && styles.split]}>
      {split ? <View style={styles.listPane}>{list}</View> : null}
      <View style={styles.stack}>
        <NativeStack
          key={shown.cut}
          screens={screensOf(shown, split).map(({ kind, key }) => ({ key, content: content[kind]() }))}
          onDismissed={onDismissed}
          onAppear={onAppear}
          still={split}
          besideRail={mode !== 'tabs'}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: ui.background },
  split: { flexDirection: 'row' },
  listPane: { width: LIST_PANE_WIDTH, backgroundColor: gm.pane },
  stack: { flex: 1 },
  pick: { flex: 1, justifyContent: 'center' },
});
