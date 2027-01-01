// 「업무 요청」 — 목록과 상세 셋(수리 · 분실물 · 주문), 읽기만. 폰 · 폴드는 목록 위에 상세가 쌓이고(끌어서 뒤로),
// 태블릿은 목록과 상세가 나란히 선다. 새로 쓰기 · 처리 · 삭제 · 리넨 · 배송 달력 · 보관 내역은 웹 화면으로 이어진다.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react';
import { Platform, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LINEN_TAB_ID, NO_FILTER, requestFilterOf, requestKey, requestRefOf, type RequestFilter, type RequestRef } from '../../core/requests';
import { homeLayout } from '../../home/view';
import { fill, guestCopyFor, requestsCopyFor } from '../../i18n/copy';
import { LIST_PANE_WIDTH } from '../../messages/layout';
import { onceOpener } from '../../messages/model';
import { Empty } from '../../messages/ui/common';
import { useOpenOutside } from '../../native/openOutside';
import { useSession } from '../../session/SessionProvider';
import { ScreenBar } from '../../shell/ScreenBar';
import type { NativeScreenProps } from '../../shell/nativeScreens';
import { NativeStack, TabRoot } from '../../ui/NativeStack';
import { useReducedMotion } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { appeared, covering as coveringOf, dismissed, NO_SCREENS, opened, screensOf, settled, toList } from '../stack';
import type { RequestsStore } from '../store';
import { DetailPane } from './Detail';
import { FilterSheet } from './FilterSheet';
import { ListPane } from './ListPane';
import { PhotoViewer, type PhotoHands, type Viewing } from './Photos';

/** 닫는 움직임이 끝났다는 신호가 끝내 안 오면 여기서 끝낸다. */
const LEAVE_LIMIT_MS = 1000;

export function RequestsScreen(props: NativeScreenProps) {
  const session = useSession();
  const store = session.requests;
  const me = session.phase.kind === 'ready' ? session.phase.me : null;
  if (!store || !me) return null;
  // 회사 · 사람이 바뀌면 통째로 다시 만든다 — 필터 · 열린 상세가 다음 회사로 넘어가지 않는다.
  return <Screen key={`${me.organization.id}:${me.user.id}`} store={store} {...props} />;
}

function Screen({
  store,
  visible,
  mode,
  tabBar,
  onMenu,
  target,
  onTabBar,
  yuraSpare,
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
}: NativeScreenProps & { store: RequestsStore }) {
  const { locale, t, wantRequests, switching, ending } = useSession();
  const c = requestsCopyFor(locale);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const layout = homeLayout(width, height);
  const phone = layout === 'phone';
  const split = layout === 'tablet';
  const reduced = useReducedMotion();
  const openOutside = useOpenOutside();
  const state = useSyncExternalStore(store.subscribe, store.getState);

  const [nav, setNav] = useState(NO_SCREENS);
  const [filter, setFilter] = useState<RequestFilter>(NO_FILTER);
  const [sheet, setSheet] = useState(false);
  const [viewing, setViewing] = useState<Viewing>(null);
  const [pulling, setPulling] = useState(false);
  const covering = coveringOf(nav, split);

  const targetId = target?.id ?? null;
  const targetSearch = target?.search ?? '';
  const targetSeq = target?.seq ?? null;
  const [once] = useState(onceOpener);
  const wanted = visible || targetSeq !== null;
  useEffect(() => {
    wantRequests(wanted);
  }, [wantRequests, wanted]);
  useEffect(() => () => wantRequests(false), [wantRequests]);

  // 알림 · 링크 · 메뉴의 주소를 한 번만 따른다 — 상세 주소면 그 상세, 목록 주소면 목록으로(쿼리가 있으면 그 탭 · 필터).
  // 회사 바꾸는 중 · 끝내는 중에는 열지 않는다.
  useLayoutEffect(() => {
    if (targetSeq === null || switching || ending) return;
    once(`${targetSeq}`, () => {
      const ref = requestRefOf(targetId);
      if (ref) setNav((current) => opened(current, ref));
      else {
        setNav(toList);
        if (targetSearch !== '') setFilter(requestFilterOf(targetSearch));
      }
      return true;
    });
  }, [once, targetId, targetSearch, targetSeq, switching, ending]);

  // 화면이 뜻하는 것(열린 상세 · 기간)을 스토어에 맞춘다 — 스토어는 주인이 바뀌면 비우므로 그 뒤에 다시 알려 준다.
  // 같은 값이면 스토어가 아무 일도 하지 않는다. 닫는 움직임 중에는 상세를 그대로 둔다(밀다가 취소할 수 있다).
  const owner = state.owner;
  useEffect(() => {
    if (owner === null) return;
    if (nav.ref && !nav.leaving) store.open(nav.ref);
    else if (!nav.ref) store.close();
    store.setRange(filter.range);
  }, [owner, nav.ref, nav.leaving, filter.range, store]);

  // 화면이 안 보이면 끊김 뒤 다시 읽기를 멈춘다(보이면 바로 한 번).
  useEffect(() => {
    void store.shown(visible);
  }, [store, visible]);
  useEffect(
    () => () => {
      void store.shown(false);
    },
    [store],
  );

  // 앱 틀이 주는 함수는 그릴 때마다 새것이라 ref 로 잡아 둔다.
  const shell = useRef({ onTabBar, onYuraRoom, registerBack, registerRetap });
  useEffect(() => {
    shell.current = { onTabBar, onYuraRoom, registerBack, registerRetap };
  });
  useEffect(() => {
    shell.current.onTabBar(covering);
  }, [covering]);
  useEffect(() => () => shell.current.onTabBar(false), []);
  // 상세가 열려 있으면(두 칸의 오른쪽 칸 포함) 유라가 「처리」 단추를 가리지 않게 숨는다. 목록에서는 보인다.
  const detailOpen = nav.ref !== null;
  useEffect(() => {
    shell.current.onYuraRoom(detailOpen ? null : 0);
  }, [detailOpen]);
  useEffect(() => () => shell.current.onYuraRoom(0), []);

  const onAppear = useCallback((key: string) => setNav((current) => appeared(current, key)), []);
  const onDismissed = useCallback((key: string) => setNav((current) => dismissed(current, key)), []);
  // 안 보이는 화면 · 두 칸에서는 나가는 움직임이 끝났다는 신호를 기다리지 않는다.
  const moving = nav.leaving === 'moving';
  if (moving && (!visible || split)) setNav(settled(nav));
  useEffect(() => {
    if (!moving) return;
    const timer = setTimeout(() => setNav(settled), LEAVE_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [moving]);

  const back = useCallback(() => setNav(toList), []);
  useEffect(() => {
    if (!covering) return;
    shell.current.registerBack(() => {
      back();
      return true;
    });
    return () => shell.current.registerBack(null);
  }, [covering, back]);

  // 탭 다시 누르기 — 상세가 목록을 덮고 있으면 목록으로, 목록이 보이면 맨 위로.
  const listRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const attach = useCallback((node: ComponentRef<typeof ScrollView> | null) => {
    listRef.current = node;
  }, []);
  useEffect(() => {
    shell.current.registerRetap(() => {
      if (covering) setNav(toList);
      else listRef.current?.scrollTo({ y: 0, animated: !reduced });
    });
    return () => shell.current.registerRetap(null);
  }, [covering, reduced]);

  const show = useCallback((ref: RequestRef) => setNav((current) => opened(current, ref)), []);
  const pull = useCallback(() => {
    setPulling(true);
    void store.reload().finally(() => setPulling(false));
  }, [store]);
  const reload = useCallback(() => void store.reload(), [store]);
  const reloadDetail = useCallback(() => void store.reloadDetail(), [store]);

  const photoCopy = guestCopyFor(locale);
  const hands: PhotoHands = {
    photos: state.photos,
    copy: { open: fill(photoCopy.photoOpen, { n: '{n}' }), alt: t.requestsPhoto, close: photoCopy.photoClose, failed: photoCopy.photoLoadFailed },
    onFailed: store.photoFailed,
    onOpen: (paths, index) => setViewing({ paths, index }),
  };

  // iOS 는 탭 바가 가려지면(상세) · 레일/사이드바 모드면 아래 안전 영역을 화면이 직접 띄운다. Android 는 앱 틀이 띄운다.
  const bottomInset = Platform.OS === 'ios' ? insets.bottom : 0;
  const linenHref = tabs.find((tab) => tab.id === LINEN_TAB_ID)?.href ?? null;
  const side = split ? 24 : phone ? 20 : 32;

  const list = (
    <ListPane
      state={state}
      filter={filter}
      onFilter={setFilter}
      onFilterSheet={() => setSheet(true)}
      c={c}
      t={t}
      bar={mode === 'tabs' ? (compactTitle) => <ScreenBar t={t} notifications={notifications} initial={initial} compactTitle={compactTitle} onMenu={onMenu} onNotifications={onNotifications} onAccount={onAccount} /> : null}
      side={side}
      top={phone ? 20 : split ? 28 : 16}
      bottom={(mode === 'tabs' ? 24 : 32 + bottomInset) + yuraSpare}
      picked={split && nav.ref ? requestKey(nav.ref) : null}
      linenHref={linenHref}
      // 상세는 받지 않는다(읽던 자리). 두 칸이면 목록 쪽만 켠다.
      scrollsToTop={scrollsToTop && !covering}
      attach={attach}
      pulling={pulling}
      onPull={pull}
      onRetry={reload}
      onOpen={show}
      onOpenHref={onOpenHref}
    />
  );

  const content = {
    root: () =>
      split ? (
        <View style={styles.pick}>
          <Empty title={t.requestsPick} />
        </View>
      ) : (
        <TabRoot tabBar={tabBar}>{list}</TabRoot>
      ),
    detail: () => (
      <DetailPane
        detail={state.detail}
        c={c}
        t={t}
        onBack={split ? null : back}
        bottomInset={bottomInset}
        busy={state.detail.phase === 'loading'}
        hands={hands}
        onRetry={reloadDetail}
        onOpenHref={onOpenHref}
        onOutside={(url) => openOutside(url, 'web')}
      />
    ),
  };

  return (
    <View style={[StyleSheet.absoluteFill, styles.root, split && styles.split]}>
      {split ? <View style={styles.listPane}>{list}</View> : null}
      <View style={styles.stack}>
        <NativeStack key={nav.cut} screens={screensOf(nav).map(({ kind, key }) => ({ key, content: content[kind]() }))} onDismissed={onDismissed} onAppear={onAppear} still={split} besideRail={mode !== 'tabs'} />
      </View>
      <FilterSheet
        open={sheet && visible}
        value={filter}
        today={state.data?.today ?? ''}
        buildings={state.data?.buildings ?? []}
        c={c}
        locale={locale}
        onApply={(next) => setFilter((current) => ({ ...current, ...next }))}
        onClose={() => setSheet(false)}
      />
      <PhotoViewer viewing={visible ? viewing : null} hands={hands} onClose={() => setViewing(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: ui.background },
  split: { flexDirection: 'row' },
  listPane: { width: LIST_PANE_WIDTH },
  stack: { flex: 1 },
  pick: { flex: 1, justifyContent: 'center' },
});
