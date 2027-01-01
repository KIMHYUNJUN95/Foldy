// 네이티브 홈 — 순서 · 모습은 웹 홈(src/app/mobile/page.tsx · home-screen.css)과 같다. 구역은 `home/ui`, 글과 배치 규칙은 `home/view.ts`.
// 건물 지도(`home/map`)는 볼 수 있는 사람에게만 자리가 있다. 팝업 공지는 동반 웹 화면이 띄운다.
// 자료는 메모리(`home/store.ts`)에만 있다. 웹 로그인을 기다리지 않는다.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { quickActionsOf } from '../core/tabEdit';
import { homeCopyFor, type Copy } from '../i18n/copy';
import { Notice } from '../messages/ui/common';
import { useSession } from '../session/SessionProvider';
import type { NativeScreenProps } from '../shell/nativeScreens';
import { ScreenBar } from '../shell/ScreenBar';
import { AppText } from '../ui/AppText';
import { Button } from '../ui/Button';
import { TabRoot } from '../ui/NativeStack';
import { useReducedMotion } from '../ui/Press';
import { ui } from '../ui/tokens';
import { MapSection, showsMap } from './map/ui/MapSection';
import type { HomeData } from './parse';
import type { HomeFailure, HomeStore } from './store';
import { Bands } from './ui/Bands';
import { Clock } from './ui/Clock';
import { SectionTitle, type Reload } from './ui/parts';
import { createScroller } from './ui/scroller';
import { Cleaning, ImportantNotice, Log, QuickActions } from './ui/Sections';
import { StaySheet, Stays, useStaySheet } from './ui/Stays';
import { homeLayout, type HomeLayout } from './view';

export function HomeScreen(props: NativeScreenProps) {
  const { home } = useSession();
  return home ? <Home {...props} store={home} /> : null;
}

function failureCopy(t: Copy, failure: HomeFailure): { title: string; body: string } {
  if (failure === 'offline') return { title: t.networkTitle, body: t.errNetwork };
  if (failure === 'maintenance') return { title: t.pauseTitle, body: t.pauseBody };
  return { title: t.errorTitle, body: t.errorBody };
}

function Home({ store, visible, mode, tabBar, onMenu, registerRetap, scrollsToTop, notifications, initial, onOpenHref, onNotifications, onAccount, yuraSpare }: NativeScreenProps & { store: HomeStore }) {
  const { t, locale } = useSession();
  const home = homeCopyFor(locale);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const layout = homeLayout(width, height);
  /** 당겨서 부른 다시 읽기만 위 표시를 돌린다 — 구역의 「다시 시도」로 화면이 밀려 내려가지 않게. */
  const [pulling, setPulling] = useState(false);
  /** 큰 제목이 끝나는 높이 · 그 아래로 스크롤했는가. */
  const titleEnd = useRef(0);
  const [titleGone, setTitleGone] = useState(false);
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const sheet = useStaySheet(state.data !== null);
  const reduced = useReducedMotion();
  const [scroller] = useState(createScroller);
  const attach = useCallback((node: ComponentRef<typeof ScrollView> | null) => scroller.attach(node), [scroller]);

  useEffect(() => {
    store.shown(visible);
  }, [store, visible]);
  useEffect(() => () => store.shown(false), [store]);

  // 앱 틀이 주는 함수는 그릴 때마다 새것이라 ref 로 잡아 둔다.
  const retap = useRef(registerRetap);
  const open = useRef(onOpenHref);
  useEffect(() => {
    retap.current = registerRetap;
    open.current = onOpenHref;
  });
  useEffect(() => {
    retap.current(() => scroller.toTop(!reduced));
    return () => retap.current(null);
  }, [reduced, scroller]);
  /** 지도 카드에 주는 함수는 바뀌지 않아야 한다 — 바뀌면 건물 모형이 모두 다시 그려진다. */
  const openHref = useCallback((href: string) => open.current(href), []);
  const retryMap = useCallback(() => void store.reloadMap(), [store]);

  const { phase, data, stale } = state;
  const failure = phase === 'offline' || phase === 'maintenance' || phase === 'error' ? phase : phase === 'denied' ? 'error' : null;
  const problem = failure ? failureCopy(t, failure) : null;
  const staleText = stale ? failureCopy(t, stale).title.replace(/\n/g, ' ') : null;

  const pull = () => {
    setPulling(true);
    void store.reload().finally(() => setPulling(false));
  };

  return (
    <TabRoot tabBar={tabBar}>
      <View style={styles.root}>
        {mode === 'tabs' ? (
          <ScreenBar t={t} notifications={notifications} initial={initial} compactTitle={{ text: home.title, shown: titleGone && !problem && data !== null }} onMenu={onMenu} onNotifications={onNotifications} onAccount={onAccount} />
        ) : null}
        <ScrollView
          ref={attach}
          scrollsToTop={scrollsToTop}
          showsVerticalScrollIndicator={false}
          onScroll={({ nativeEvent: { contentOffset } }) => {
            scroller.moved(contentOffset.y);
            setTitleGone(titleEnd.current > 0 && contentOffset.y > titleEnd.current);
          }}
          scrollEventThrottle={32}
          contentContainerStyle={[styles.content, layout === 'phone' ? [styles.contentPhone, { paddingBottom: 32 + yuraSpare }] : [styles.contentWide, { paddingRight: 28 + insets.right, paddingBottom: 40 + insets.bottom + yuraSpare }]]}
          refreshControl={
            data ? <RefreshControl refreshing={pulling && state.refreshing} onRefresh={pull} tintColor={ui.primary} colors={[ui.primary]} /> : undefined
          }
        >
          <View style={styles.column}>
            {problem ? (
              <View style={styles.problem}>
                <AppText accessibilityRole="header" style={styles.problemTitle}>
                  {problem.title}
                </AppText>
                <AppText style={styles.problemBody}>{problem.body}</AppText>
                <Button label={t.retry} onPress={() => void store.reload()} />
              </View>
            ) : data ? (
              <>
                <Bands t={home} bands={data.bands} onOpenHref={onOpenHref} />
                <View
                  style={styles.titleRow}
                  onLayout={({ nativeEvent: { layout: box } }) => {
                    titleEnd.current = PHONE_TOP + box.y + box.height;
                  }}
                >
                  <AppText accessibilityRole="header" style={[styles.title, { letterSpacing: locale === 'en' ? -0.68 : -0.17 }]}>
                    {data.dateTitle}
                  </AppText>
                  {layout === 'tablet' && data.notice.important.status === 'ok' ? (
                    <View style={styles.titleNotice}>
                      <ImportantNotice t={home} notice={data.notice.important.data} layout={layout} onOpenHref={onOpenHref} />
                    </View>
                  ) : null}
                </View>
                {staleText ? (
                  <Notice text={staleText} style={styles.stale}>
                    <AppText style={styles.staleText}>{staleText}</AppText>
                  </Notice>
                ) : null}
                <Sections
                  data={data}
                  layout={layout}
                  now={store.serverNow}
                  running={visible}
                  reload={{ onRetry: () => void store.reload(), busy: state.refreshing }}
                  onStay={sheet.show}
                  onOpenHref={onOpenHref}
                  map={showsMap(state.map) ? <MapSection t={home} loading={t.loading} map={state.map} scroller={scroller} onRetry={retryMap} onOpenHref={openHref} /> : null}
                />
              </>
            ) : (
              <Skeleton label={t.loading} />
            )}
          </View>
        </ScrollView>
        <StaySheet t={home} stays={data?.checkInOut ?? null} sheet={sheet} />
      </View>
    </TabRoot>
  );
}

type SectionsProps = {
  data: HomeData;
  layout: HomeLayout;
  now: () => number;
  running: boolean;
  reload: Reload;
  onStay: (kind: 'in' | 'out') => void;
  onOpenHref: (href: string) => void;
  /** 건물 지도 — 볼 수 없는 사람 · 건물 없는 회사면 null. */
  map: ReactNode;
};

/** 구역의 자리. 화면 읽기도 보이는 순서대로 간다. */
function Sections({ data, layout, now, running, reload, onStay, onOpenHref, map }: SectionsProps) {
  const { t, locale, phase } = useSession();
  const home = homeCopyFor(locale);
  const quickActions = phase.kind === 'ready' ? phase.me.quickActions : null;
  const actions = useMemo(() => quickActionsOf(quickActions), [quickActions]);
  const important = data.notice.important;

  const clock = <Clock t={home} clock={data.clock} now={now} running={running} onOpenHref={onOpenHref} />;
  const notice = important.status === 'ok' ? <ImportantNotice t={home} notice={important.data} layout={layout} onOpenHref={onOpenHref} /> : null;
  const stays = (
    <>
      <SectionTitle>{home.stays}</SectionTitle>
      <Stays t={home} stays={data.checkInOut} reload={reload} align={layout === 'tablet' ? 'flex-start' : 'center'} onOpen={onStay} />
    </>
  );
  const cleaning = (
    <>
      <SectionTitle>{home.cleaning}</SectionTitle>
      <Cleaning t={home} cleaning={data.cleaning} now={now} running={running} reload={reload} />
    </>
  );
  // 할 수 있는 것이 하나도 없으면 제목만 남기지 않는다.
  const quick =
    actions.length > 0 ? (
      <>
        <SectionTitle>{home.quick}</SectionTitle>
        <QuickActions t={t} actions={actions} narrow={layout === 'fold'} onOpenHref={onOpenHref} />
      </>
    ) : null;
  const log = (
    <>
      <SectionTitle>{home.log}</SectionTitle>
      <Log t={home} activity={data.activity} reload={reload} />
    </>
  );

  if (layout === 'phone') {
    return (
      <>
        {clock}
        <Block>{notice}</Block>
        <Block>{stays}</Block>
        <Block>{cleaning}</Block>
        <Block>{quick}</Block>
        <Block>{map}</Block>
        <Block>{log}</Block>
      </>
    );
  }
  const attendance = (
    <>
      <SectionTitle>{home.clockTitle}</SectionTitle>
      {clock}
    </>
  );
  if (layout === 'fold') {
    return (
      <>
        {notice}
        <View style={[styles.pair, styles.foldRow]}>
          <View style={styles.cell}>{attendance}</View>
          <View style={styles.cell}>{stays}</View>
        </View>
        <View style={[styles.pair, styles.foldRow]}>
          {quick ? <View style={styles.cell}>{quick}</View> : null}
          <View style={styles.cell}>{cleaning}</View>
        </View>
        {map ? <View style={styles.foldRow}>{map}</View> : null}
        <View style={styles.foldLog}>{log}</View>
      </>
    );
  }
  return (
    <>
      <View style={[styles.pair, styles.tabletRow]}>
        <View style={styles.work}>
          <View>{attendance}</View>
          <View>{stays}</View>
          {quick ? <View>{quick}</View> : null}
          <View>{cleaning}</View>
        </View>
        <View style={styles.record}>{log}</View>
      </View>
      {map ? <View style={styles.foldRow}>{map}</View> : null}
    </>
  );
}

/** 폰의 구역 하나 — 앞 구역과 가는 선으로 나눈다. 그릴 것이 없으면 선도 없다. */
function Block({ children }: { children: ReactNode }) {
  return children ? <View style={styles.block}>{children}</View> : null;
}

/** 처음 읽는 동안 — 웹 화면의 자리 표시(web/PagePlaceholder)와 같은 모양. */
function Skeleton({ label }: { label: string }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label}>
      <View style={[styles.bone, styles.boneTitle]} />
      {[0, 1, 2, 3].map((index) => (
        <View key={index} style={styles.row}>
          <View style={[styles.bone, { width: index % 2 === 0 ? '38%' : '30%' }]} />
          <View style={[styles.bone, { width: index % 3 === 0 ? '82%' : '68%' }]} />
          <View style={[styles.bone, { width: '46%' }]} />
        </View>
      ))}
    </View>
  );
}

const PHONE_TOP = 20;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  content: { flexGrow: 1, paddingBottom: 32 },
  contentPhone: { paddingTop: PHONE_TOP, paddingHorizontal: 20 },
  contentWide: { paddingTop: 24, paddingLeft: 28 },
  column: { width: '100%', maxWidth: 1200, alignSelf: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 24, marginTop: 4, marginBottom: 18 },
  title: { flexShrink: 1, fontSize: 34, lineHeight: 41, fontWeight: '600', color: ui.ink },
  titleNotice: { width: '45%', maxWidth: 360 },
  block: { marginTop: 20, paddingTop: 20, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator },
  pair: { flexDirection: 'row', gap: 56 },
  cell: { flex: 1 },
  foldRow: { marginTop: 22 },
  foldLog: { marginTop: 22, paddingTop: 26, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator },
  tabletRow: { marginTop: 6 },
  work: { flex: 5, gap: 28 },
  record: { flex: 6 },
  stale: { marginTop: -8, marginBottom: 16 },
  staleText: { fontSize: 13, lineHeight: 19, color: ui.muted },
  problem: { gap: 12, paddingTop: 28, maxWidth: 448, width: '100%', alignSelf: 'center' },
  problemTitle: { fontSize: 20, lineHeight: 28, fontWeight: '700', color: ui.ink },
  problemBody: { fontSize: 15, lineHeight: 23, color: ui.muted, marginBottom: 8 },
  row: { paddingVertical: 14, gap: 8 },
  bone: { height: 10, borderRadius: 5, backgroundColor: '#f4f4f7' },
  boneTitle: { width: 132, height: 28, borderRadius: 8, marginTop: 6, marginBottom: 20 },
});
