// 네이티브 근태 홈(`/mobile/attendance`) — 순서 · 모습은 웹(src/components/attendance/attendance-home.tsx)과 같다.
// 출근 · 퇴근은 이 화면 위에 네이티브 촬영(`capture/`)을 연다. 규칙은 `view.ts` · `gate.ts`, 자료와 쓰기는 `store.ts`.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ATTENDANCE_SCREEN_ID } from '../core/attendance';
import { createScroller } from '../home/ui/scroller';
import { homeLayout } from '../home/view';
import { attendanceCopyFor, navLabel, type Copy } from '../i18n/copy';
import { Notice } from '../messages/ui/common';
import { useSession } from '../session/SessionProvider';
import { haptic } from '../shell/haptic';
import type { NativeScreenProps } from '../shell/nativeScreens';
import { ScreenBar } from '../shell/ScreenBar';
import { AppText } from '../ui/AppText';
import { Button } from '../ui/Button';
import { TabRoot } from '../ui/NativeStack';
import { useReducedMotion } from '../ui/Press';
import { ui } from '../ui/tokens';
import { leading, look, size, tight } from './look';
import type { PayMask } from './payMask';
import type { AttendanceStore, BreakAction, ReminderAnswer } from './store';
import { IdlePanel, OpenPanel, UnreadPanel, type PanelActions } from './ui/Panels';
import { ReminderSheet } from './ui/ReminderSheet';
import { IdCard, Notices, Shortcuts, TodayLog } from './ui/Side';
import { idCardText, monthOf, noticesOf, panelOf, problemText, todayLog } from './view';

/** 카메라 · 위치 부품은 처음 찍을 때 싣는다. */
function captureScreen() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('./capture/ui/CaptureScreen') as typeof import('./capture/ui/CaptureScreen')).CaptureScreen;
}

export function AttendanceScreen(props: NativeScreenProps) {
  const { attendance, payMask } = useSession();
  return attendance ? <Attendance {...props} store={attendance} payMask={payMask} /> : null;
}

function failureCopy(t: Copy, failure: 'offline' | 'maintenance' | 'error' | 'denied'): { title: string; body: string } {
  if (failure === 'offline') return { title: t.networkTitle, body: t.errNetwork };
  if (failure === 'maintenance') return { title: t.pauseTitle, body: t.pauseBody };
  return { title: t.errorTitle, body: t.errorBody };
}

function Attendance({ store, payMask, visible, mode, tabBar, onMenu, registerRetap, scrollsToTop, notifications, initial, onOpenHref, onNotifications, onAccount, yuraSpare }: NativeScreenProps & { store: AttendanceStore; payMask: PayMask }) {
  const { t, locale, phase } = useSession();
  const copy = attendanceCopyFor(locale);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const layout = homeLayout(width, height);
  const reduced = useReducedMotion();
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const masked = useSyncExternalStore(payMask.subscribe, payMask.getState);
  const [pulling, setPulling] = useState(false);
  const titleEnd = useRef(0);
  const [titleGone, setTitleGone] = useState(false);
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

  const actions = useMemo<PanelActions>(() => {
    const rest = async (action: BreakAction) => {
      const result = await (action === 'start' ? store.startBreak() : store.endBreak());
      // 성공 진동은 서버에 남은 것을 확인한 뒤에만.
      if (result !== 'dropped') haptic(result === 'done' ? 'success' : 'error');
    };
    return { onPunch: store.openCapture, onBreak: (action) => void rest(action), onRetry: () => void store.reload(), onTick: store.recheckGate };
  }, [store]);

  const answer = async (response: ReminderAnswer) => {
    const sessionId = state.prompt?.sessionId;
    const result = await store.answerReminder(response);
    if (result === 'dropped') return;
    if (response === 'still_working') haptic(result === 'done' ? 'success' : 'error');
    else if (sessionId) open.current(`/mobile/attendance/correction?sessionId=${encodeURIComponent(sessionId)}`);
  };
  const pull = () => {
    setPulling(true);
    void store.reload().finally(() => setPulling(false));
  };

  const { data, stale, capture } = state;
  // 창이 사라지는 동안에도 마지막 내용을 잡아 둔다. 다음에 열 때는 `id` 가 달라 새로 시작한다.
  const [last, setLast] = useState<{ capture: NonNullable<typeof capture>; Screen: ReturnType<typeof captureScreen> } | null>(null);
  if (capture && capture.id !== last?.capture.id) setLast({ capture, Screen: captureScreen() });
  const panel = panelOf(state);
  const blocked = panel.kind === 'problem' ? failureCopy(t, panel.failure) : null;
  const problem = state.problem ? problemText(copy, state.problem) : state.note;
  const staleText = stale ? failureCopy(t, stale).title.replace(/\n/g, ' ') : null;
  const card = data ? idCardText(copy, data.idCard) : null;
  const shared = { t: copy, now: store.serverNow, running: visible && !capture, reduced, actions };
  // 웹의 큰 제목 · 스크롤 뒤 작은 제목과 같은 이름(하단 탭의 짧은 이름이 아니다).
  const title = navLabel(locale, ATTENDANCE_SCREEN_ID);

  // 웹 `att-gap`. 못 읽은 글은 위 여백이 24 인데, 한 칸일 때는 제목 아래 6 과 겹쳐진다(CSS 여백 겹침).
  const main = (
    <View style={[layout === 'tablet' && styles.cell, { paddingTop: panel.kind !== 'unread' ? size.gap : layout === 'tablet' ? 24 : 18 }]}>
      {panel.kind === 'unread' ? <UnreadPanel t={copy} busy={state.refreshing} actions={actions} /> : null}
      {panel.kind === 'idle' ? <IdlePanel gate={panel.gate} busy={state.refreshing} {...shared} /> : null}
      {panel.kind === 'working' || panel.kind === 'on_break' ? <OpenPanel key={panel.clock.sessionId} clock={panel.clock} sending={state.sending} {...shared} /> : null}
      {problem ? (
        <Notice text={problem}>
          <AppText style={styles.failed}>{problem}</AppText>
        </Notice>
      ) : null}
      <Notices items={noticesOf(copy, data)} />
    </View>
  );
  const side = (
    <View style={layout === 'tablet' && styles.cell}>
      {card ? <IdCard t={copy} card={card} onOpen={() => onOpenHref('/account/id-card')} /> : null}
      <Shortcuts t={copy} month={monthOf(data)} loading={!data && state.refreshing} masked={masked} onMask={payMask.toggle} onOpenHref={onOpenHref} first={layout === 'tablet' && !card} />
      {layout === 'tablet' ? <TodayLog t={copy} rows={todayLog(copy, panel)} /> : null}
    </View>
  );

  return (
    <TabRoot tabBar={tabBar}>
      <View style={styles.root}>
        {mode === 'tabs' ? (
          <ScreenBar t={t} notifications={notifications} initial={initial} compactTitle={{ text: title, shown: titleGone && !blocked }} onMenu={onMenu} onNotifications={onNotifications} onAccount={onAccount} />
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
          refreshControl={data ? <RefreshControl refreshing={pulling && state.refreshing} onRefresh={pull} tintColor={ui.primary} colors={[ui.primary]} /> : undefined}
        >
          <View style={[styles.column, layout === 'fold' && styles.fold, layout === 'tablet' && styles.tablet]}>
            {blocked ? (
              <View style={styles.problem}>
                <AppText accessibilityRole="header" style={styles.problemTitle}>
                  {blocked.title}
                </AppText>
                <AppText style={styles.problemBody}>{blocked.body}</AppText>
                <Button label={t.retry} onPress={() => void store.reload()} />
              </View>
            ) : (
              <>
                <View
                  style={styles.greet}
                  onLayout={({ nativeEvent: { layout: box } }) => {
                    titleEnd.current = PHONE_TOP + box.y + box.height;
                  }}
                >
                  <AppText accessibilityRole="header" style={styles.title}>
                    {title}
                  </AppText>
                  {data ? <AppText style={styles.date}>{data.todayLabel}</AppText> : null}
                </View>
                {staleText ? (
                  <Notice text={staleText} style={styles.stale}>
                    <AppText style={styles.staleText}>{staleText}</AppText>
                  </Notice>
                ) : null}
                {panel.kind === 'loading' ? (
                  <Skeleton label={t.loading} />
                ) : (
                  <View style={layout === 'tablet' && styles.pair}>
                    {main}
                    {side}
                  </View>
                )}
              </>
            )}
          </View>
        </ScrollView>
        <ReminderSheet t={copy} prompt={state.prompt} onAnswer={(response) => void answer(response)} onClose={store.closePrompt} />
        {last ? (
          <last.Screen
            key={last.capture.id}
            store={store}
            capture={last.capture}
            open={capture?.id === last.capture.id}
            copy={copy}
            t={t}
            userName={phase.kind === 'ready' ? phase.me.user.name : ''}
            reduced={reduced}
            onOpenHref={(href) => open.current(href)}
          />
        ) : null}
      </View>
    </TabRoot>
  );
}

/** 처음 읽는 동안 — 고리와 줄의 자리. 숫자나 상태를 미리 그리지 않는다. */
function Skeleton({ label }: { label: string }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.bones}>
      <View style={styles.boneRing} />
      <View style={[styles.bone, styles.boneButton]} />
      {[0, 1, 2].map((index) => (
        <View key={index} style={styles.boneRow}>
          <View style={[styles.bone, { width: index % 2 === 0 ? '38%' : '30%' }]} />
          <View style={[styles.bone, { width: index % 2 === 0 ? '62%' : '54%' }]} />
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
  column: { width: '100%', alignSelf: 'center' },
  fold: { maxWidth: size.foldMax },
  tablet: { maxWidth: size.tabletMax },
  greet: { marginTop: 2, marginBottom: 6 },
  title: { ...tight(34, 41), fontWeight: '600', letterSpacing: -0.68, color: look.ink },
  date: { marginTop: 2, ...leading(15), color: look.faint },
  bones: { marginTop: size.gap },
  pair: { flexDirection: 'row', gap: size.tabletGap },
  cell: { flex: 1 },
  failed: { marginTop: 8, ...leading(14), color: look.failInk, textAlign: 'center' },
  stale: { marginTop: 8 },
  staleText: { fontSize: 13, lineHeight: 19, color: look.muted },
  problem: { gap: 12, paddingTop: 28, maxWidth: 448, width: '100%', alignSelf: 'center' },
  problemTitle: { fontSize: 20, lineHeight: 28, fontWeight: '700', color: look.ink },
  problemBody: { fontSize: 15, lineHeight: 23, color: look.muted, marginBottom: 8 },
  bone: { height: 10, borderRadius: 5, backgroundColor: look.offFill },
  boneRing: { width: 240, height: 240, borderRadius: 120, borderWidth: 12, borderColor: look.offFill, alignSelf: 'center', marginBottom: 22 },
  boneButton: { height: size.button, borderRadius: size.buttonRadius, marginBottom: 24 },
  boneRow: { paddingVertical: 14, gap: 8 },
});
