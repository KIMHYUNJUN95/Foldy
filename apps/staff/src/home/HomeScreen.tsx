// 네이티브 홈의 자리 — 머리 · 날짜 · 처음 읽는 동안의 뼈대 · 오류와 다시 시도. 구역(출퇴근 · 체크인 · 청소 등)은 아직 없다.
// 자료는 메모리(`home/store.ts`)에만 있다. 웹 로그인을 기다리지 않는다.
import { useEffect, useRef, useSyncExternalStore, type ComponentRef } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import type { Copy } from '../i18n/copy';
import { Notice } from '../messages/ui/common';
import { useSession } from '../session/SessionProvider';
import type { NativeScreenProps } from '../shell/nativeScreens';
import { ScreenBar } from '../shell/ScreenBar';
import { AppText } from '../ui/AppText';
import { Button } from '../ui/Button';
import { TabRoot } from '../ui/NativeStack';
import { useReducedMotion } from '../ui/Press';
import { ui } from '../ui/tokens';
import type { HomeFailure, HomeStore } from './store';

export function HomeScreen(props: NativeScreenProps) {
  const { home } = useSession();
  return home ? <Home {...props} store={home} /> : null;
}

function failureCopy(t: Copy, failure: HomeFailure): { title: string; body: string } {
  if (failure === 'offline') return { title: t.networkTitle, body: t.errNetwork };
  if (failure === 'maintenance') return { title: t.pauseTitle, body: t.pauseBody };
  return { title: t.errorTitle, body: t.errorBody };
}

function Home({ store, visible, mode, tabBar, onMenu, registerRetap, scrollsToTop, notifications, initial, onNotifications, onAccount }: NativeScreenProps & { store: HomeStore }) {
  const { t } = useSession();
  const { width } = useWindowDimensions();
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const reduced = useReducedMotion();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    store.shown(visible);
  }, [store, visible]);
  useEffect(() => () => store.shown(false), [store]);

  // 앱 틀이 주는 함수는 그릴 때마다 새것이라 ref 로 잡아 둔다.
  const retap = useRef(registerRetap);
  useEffect(() => {
    retap.current = registerRetap;
  });
  useEffect(() => {
    retap.current(() => scroll.current?.scrollTo({ y: 0, animated: !reduced }));
    return () => retap.current(null);
  }, [reduced]);

  const { phase, data, stale } = state;
  const failure = phase === 'offline' || phase === 'maintenance' || phase === 'error' ? phase : phase === 'denied' ? 'error' : null;
  const problem = failure ? failureCopy(t, failure) : null;
  const staleText = stale ? failureCopy(t, stale).title.replace(/\n/g, ' ') : null;

  return (
    <TabRoot tabBar={tabBar}>
      <View style={styles.root}>
        {mode === 'tabs' ? (
          <ScreenBar t={t} notifications={notifications} initial={initial} onMenu={onMenu} onNotifications={onNotifications} onAccount={onAccount} />
        ) : null}
        <ScrollView
          ref={scroll}
          scrollsToTop={scrollsToTop}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.content, { paddingHorizontal: width >= 600 ? 28 : 20 }]}
          refreshControl={
            data ? <RefreshControl refreshing={state.refreshing} onRefresh={() => void store.reload()} tintColor={ui.primary} colors={[ui.primary]} /> : undefined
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
                <AppText accessibilityRole="header" style={styles.title}>
                  {data.dateTitle}
                </AppText>
                {staleText ? (
                  <Notice text={staleText} style={styles.stale}>
                    <AppText style={styles.staleText}>{staleText}</AppText>
                  </Notice>
                ) : null}
              </>
            ) : (
              <Skeleton label={t.loading} />
            )}
          </View>
        </ScrollView>
      </View>
    </TabRoot>
  );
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

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  content: { flexGrow: 1, paddingTop: 20, paddingBottom: 24 },
  column: { width: '100%', maxWidth: 760, alignSelf: 'center' },
  title: { fontSize: 26, lineHeight: 34, fontWeight: '700', color: ui.ink },
  stale: { marginTop: 8 },
  staleText: { fontSize: 13, lineHeight: 19, color: ui.muted },
  problem: { gap: 12, paddingTop: 28, maxWidth: 448, width: '100%', alignSelf: 'center' },
  problemTitle: { fontSize: 20, lineHeight: 28, fontWeight: '700', color: ui.ink },
  problemBody: { fontSize: 15, lineHeight: 23, color: ui.muted, marginBottom: 8 },
  row: { paddingVertical: 14, gap: 8 },
  bone: { height: 10, borderRadius: 5, backgroundColor: '#f4f4f7' },
  boneTitle: { width: 132, height: 28, borderRadius: 8, marginTop: 6, marginBottom: 20 },
});
