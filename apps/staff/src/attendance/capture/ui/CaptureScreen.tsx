// 네이티브 촬영(QR · 위치) — 모습 · 문구는 웹 `.capw`(src/components/attendance/attendance-capture.tsx)와 같다. 흐름은 `../flow.ts`, 보내기는 근태 자료(`store.ts`).
// 근태 홈 위에 앱 전체를 덮는 창으로 뜬다. 주소는 바뀌지 않는다 — `capture?mode=` · `?token=` 주소는 지금처럼 웹이 맡는다.
import { StatusBar } from 'expo-status-bar';
import { useContext, useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { AppState, Linking, Modal, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { homeLayout } from '../../../home/view';
import type { AttendanceCopy, Copy } from '../../../i18n/copy';
import { Notice } from '../../../messages/ui/common';
import { haptic } from '../../../shell/haptic';
import { AppText } from '../../../ui/AppText';
import { SheetScope } from '../../../ui/NativeSheet';
import { Press } from '../../../ui/Press';
import { leading, tight } from '../../look';
import type { AttendanceStore } from '../../store';
import { Icon } from '../../ui/parts';
import { FRAME, frameSize, scan } from '../captureLook';
import { cameraDown, cameraOn, createCaptureFlow, needsSettings, stepAside } from '../flow';
import { cameraPermission, locate } from '../native';
import { CORRECTION_PATH, gpsPill, isTooEarly, resultView, scanHint } from '../result';
import type { PunchMode } from '../verdict';
import { ClockDone } from './ClockDone';
import { ResultSheet } from './ResultSheet';
import { Scanner } from './Scanner';

let DevScan: ComponentType<{ onScan: (data: string) => void }> | null = null;
if (__DEV__) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  DevScan = (require('./DevScan') as typeof import('./DevScan')).DevScan;
}

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const EASE_IN_OUT = Easing.bezier(0.77, 0, 0.175, 1);
const CORNERS = [
  { key: 'tl', x: -1, y: -1 },
  { key: 'tr', x: 1, y: -1 },
  { key: 'bl', x: -1, y: 1 },
  { key: 'br', x: 1, y: 1 },
] as const;

function Corner({ x, y, breath, color }: { x: -1 | 1; y: -1 | 1; breath: SharedValue<number>; color: string }) {
  const moving = useAnimatedStyle(() => ({ transform: [{ translateX: x * FRAME.breathe * breath.get() }, { translateY: y * FRAME.breathe * breath.get() }] }));
  const [side, edge] = [x < 0 ? 'Left' : 'Right', y < 0 ? 'Top' : 'Bottom'] as const;
  const shape = {
    [side.toLowerCase()]: 0,
    [edge.toLowerCase()]: 0,
    [`border${side}Width`]: FRAME.cornerWidth,
    [`border${edge}Width`]: FRAME.cornerWidth,
    [`border${edge}${side}Radius`]: FRAME.cornerRadius,
  };
  return <Animated.View style={[styles.corner, shape, { borderColor: color }, moving]} />;
}

/** 사각 틀 — 바깥은 어둡게, 모서리는 숨 쉬고, 선이 위아래로 지난다. QR 을 잡으면 보라로 조여진다. */
function Frame({ size, veil, locked, down, reduced }: { size: number; veil: number; locked: boolean; down: boolean; reduced: boolean }) {
  const breath = useSharedValue(0);
  const line = useSharedValue(0);
  const grip = useSharedValue(0);
  const still = locked || down || reduced;
  useEffect(() => {
    if (still) {
      for (const value of [breath, line]) {
        cancelAnimation(value);
        value.set(0);
      }
      return;
    }
    breath.set(withRepeat(withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.ease) }), -1, true));
    line.set(withRepeat(withTiming(1, { duration: 2200, easing: EASE_IN_OUT }), -1, true));
    return () => {
      cancelAnimation(breath);
      cancelAnimation(line);
    };
  }, [breath, line, still]);
  useEffect(() => {
    grip.set(reduced ? Number(locked) : withTiming(Number(locked), { duration: 260, easing: EASE_OUT }));
  }, [grip, locked, reduced]);
  const gripped = useAnimatedStyle(() => ({ transform: [{ scale: 1 - (1 - FRAME.locked) * grip.get() }] }));
  const travel = size - FRAME.lineTravelInset;
  const passing = useAnimatedStyle(() => ({ transform: [{ translateY: travel * line.get() }] }));
  return (
    <Animated.View style={[styles.frame, { width: size, height: size }, gripped]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={{ position: 'absolute', top: -veil, left: -veil, width: size + veil * 2, height: size + veil * 2, borderWidth: veil, borderRadius: veil + FRAME.radius, borderColor: scan.veil }} />
      <View style={[StyleSheet.absoluteFill, down && styles.faded]}>
        {CORNERS.map(({ key, x, y }) => (
          <Corner key={key} x={x} y={y} breath={breath} color={locked ? scan.locked : '#ffffff'} />
        ))}
      </View>
      {locked || down ? null : <Animated.View style={[styles.line, passing]} />}
    </Animated.View>
  );
}

function Pill({ text, tone, reduced }: { text: string; tone: 'wait' | 'ok' | 'bad'; reduced: boolean }) {
  const blink = useSharedValue(1);
  const waiting = tone === 'wait' && !reduced;
  useEffect(() => {
    if (waiting) blink.set(withRepeat(withTiming(0.3, { duration: 500, easing: Easing.inOut(Easing.ease) }), -1, true));
    else {
      cancelAnimation(blink);
      blink.set(1);
    }
    return () => cancelAnimation(blink);
  }, [blink, waiting]);
  const blinking = useAnimatedStyle(() => ({ opacity: blink.get() }));
  return (
    <Notice text={text} style={styles.pill}>
      <View style={[styles.halo, tone === 'ok' && { backgroundColor: scan.gpsOkHalo }]}>
        <Animated.View style={[styles.dot, { backgroundColor: tone === 'ok' ? scan.gpsOk : tone === 'bad' ? scan.gpsBad : scan.gpsWait }, blinking]} />
      </View>
      <AppText style={styles.pillText}>{text}</AppText>
    </Notice>
  );
}

type Props = {
  store: AttendanceStore;
  capture: { id: number; mode: PunchMode };
  /** 창이 열려 있는가 — 닫히는 동안(사라지는 움직임)에는 카메라 · 위치가 이미 꺼져 있다. */
  open: boolean;
  copy: AttendanceCopy;
  t: Copy;
  userName: string;
  reduced: boolean;
  onOpenHref: (href: string) => void;
};

export function CaptureScreen({ store, capture, open, copy, t, userName, reduced, onOpenHref }: Props) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [flow] = useState(() =>
    createCaptureFlow({
      cameraPermission,
      locate,
      submit: (input) => store.submitPunch(capture.id, input),
      recheck: () => store.recheckPunch(capture.id),
      haptic,
    }),
  );
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');

  useEffect(() => {
    if (!open) return;
    flow.start();
    return flow.dispose;
  }, [flow, open]);
  useEffect(() => {
    let away = AppState.currentState === 'background';
    const subscription = AppState.addEventListener('change', (next) => {
      // iOS 의 `inactive`(권한 창 · 제어 센터)는 떠난 것이 아니다.
      if (next === 'background') {
        away = true;
        flow.paused();
      }
      setForeground(next !== 'background');
      if (next !== 'active' || !away) return;
      away = false;
      flow.resumed();
    });
    return () => subscription.remove();
  }, [flow]);

  const close = store.closeCapture;
  const go = (href: string) => {
    close();
    onOpenHref(href);
  };
  const settings = () => void Linking.openSettings().catch(() => undefined);

  const { outcome, stage } = state;
  const shown = outcome && outcome.kind !== 'done' ? resultView(outcome, state.gps, copy, t) : null;
  // 이 창은 앱의 모든 것 위에 뜬다 — 손님 통화 · 안내가 앞에 나오면 비켜야 받을 수 있다.
  // 비키는 사이 온 거절은 까닭을 홈에 한 줄로 남긴다. 기록된 것(완료 · 퇴근됨)과 확인하지 못한 것은 홈이 다시 읽어 보인다.
  const front = useContext(SheetScope);
  const note = shown && outcome?.kind !== 'closed' && outcome?.kind !== 'unsure' ? [shown.title, shown.lines[0]].filter(Boolean).join('\n') : null;
  useEffect(() => {
    if (open && !front) return stepAside(state.posting, () => store.stepAside(note), setTimeout, (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  }, [front, note, open, state.posting, store]);
  const primary = () => {
    if (shown?.primary.action === 'retry') flow.retry();
    else if (shown?.primary.action === 'recheck') void flow.recheck();
    else close();
  };
  // 시트를 내리면 — 다시 찍을 수 있는 까닭이면 다시 찍기, 아니면 홈(다시 찍어도 같은 답이거나 다시 찍으면 안 된다).
  const dismiss = () => (shown?.primary.action === 'retry' ? flow.retry() : close());
  const back = () => (shown ? dismiss() : close());

  const live = open && cameraOn(state, foreground);
  const down = cameraDown(state.camera) && stage === 'scan';
  const hint = scanHint(state, copy);
  const layout = homeLayout(width, height);

  return (
    <Modal
      visible={open}
      onRequestClose={back}
      animationType={reduced ? 'none' : 'fade'}
      presentationStyle="fullScreen"
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <StatusBar style={outcome?.kind === 'done' ? 'dark' : 'light'} />
      <View style={styles.root}>
        {live ? <Scanner key={state.run} onScan={flow.scanned} onFail={flow.cameraFailed} /> : null}
        <View
          style={[styles.page, { paddingTop: Math.max(height < 500 ? 12 : 56, insets.top), paddingBottom: Math.max(28, insets.bottom) }]}
          accessibilityElementsHidden={outcome !== null}
          importantForAccessibility={outcome ? 'no-hide-descendants' : 'auto'}
        >
          <View style={styles.top}>
            {isTooEarly(outcome) ? null : (
              <AppText accessibilityRole="header" style={styles.title}>
                {capture.mode === 'out' ? copy.scanTitleOut : copy.scanTitleIn}
              </AppText>
            )}
            <Notice text={hint}>
              <AppText style={styles.hint}>{hint}</AppText>
            </Notice>
          </View>
          <Frame size={frameSize(width, height)} veil={Math.max(width, height)} locked={stage !== 'scan'} down={down} reduced={reduced} />
          <Pill {...gpsPill(state.gps, copy, t)} reduced={reduced} />
          {down && state.camera !== 'blocked' ? (
            <Press accessibilityRole="button" accessibilityLabel={copy.captureRetryCamera} onPress={flow.retryCamera} style={styles.above} contentStyle={styles.retry}>
              <Icon name="refresh" color={scan.ink} size={16} />
              <AppText style={styles.retryText}>{copy.captureRetryCamera}</AppText>
            </Press>
          ) : null}
          {stage === 'scan' && needsSettings(state) ? (
            <Press accessibilityRole="button" onPress={settings} style={styles.above} contentStyle={styles.retry}>
              <AppText style={styles.retryText}>{t.openSettings}</AppText>
            </Press>
          ) : null}
          {DevScan && stage === 'scan' ? <DevScan onScan={flow.scanned} /> : null}
          <Press accessibilityRole="link" onPress={() => go(CORRECTION_PATH)} style={styles.bottom} contentStyle={styles.link}>
            <AppText style={styles.linkText}>{`${copy.scanNoQr} ›`}</AppText>
          </Press>
          <Press
            accessibilityRole="button"
            accessibilityLabel={t.close}
            onPress={close}
            style={[styles.close, { top: Math.max(12, insets.top), left: Math.max(12, insets.left) }]}
            contentStyle={styles.closeFace}
          >
            <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
              <Path d="M6 6l12 12M18 6L6 18" stroke="#ffffff" strokeWidth={2} strokeLinecap="round" />
            </Svg>
          </Press>
        </View>
        {shown ? (
          <ResultSheet
            view={shown}
            busy={state.checking}
            busyLabel={t.punchChecking}
            settingsLabel={t.openSettings}
            closeLabel={t.close}
            card={layout === 'tablet'}
            height={height}
            bottom={insets.bottom}
            reduced={reduced}
            onPrimary={primary}
            onDismiss={dismiss}
            onLink={go}
            onSettings={settings}
          />
        ) : null}
        {outcome?.kind === 'done' ? <ClockDone t={copy} punch={outcome.punch} userName={userName} date={outcome.punch.dateLabel} top={insets.top} bottom={insets.bottom} reduced={reduced} onHome={close} /> : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden', backgroundColor: scan.back },
  page: { flex: 1, alignItems: 'center', paddingHorizontal: 20 },
  top: { zIndex: 2, alignItems: 'center' },
  title: { ...leading(22), fontWeight: '600', letterSpacing: -0.44, color: '#ffffff', textAlign: 'center' },
  hint: { ...leading(14), maxWidth: 320, marginTop: 6, color: scan.hint, textAlign: 'center' },
  frame: { zIndex: 1, marginTop: 'auto' },
  corner: { position: 'absolute', width: FRAME.corner, height: FRAME.corner },
  faded: { opacity: 0.5 },
  line: { position: 'absolute', left: FRAME.lineInset, right: FRAME.lineInset, top: FRAME.lineInset, height: 2, borderRadius: 2, backgroundColor: '#ffffff', opacity: 0.9 },
  pill: { zIndex: 2, minHeight: 36, marginTop: 26, paddingHorizontal: 14, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: scan.glass },
  // 점(7) 둘레 4 의 테 — 자리는 웹과 같게 음수 여백으로 뺀다.
  halo: { width: 15, height: 15, borderRadius: 7.5, marginLeft: -4, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  pillText: { ...tight(13, 19.5), color: '#ffffff' },
  above: { zIndex: 2, marginTop: 14 },
  retry: { minHeight: 40, paddingHorizontal: 16, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#ffffff' },
  retryText: { fontSize: 14, fontWeight: '600', color: scan.ink },
  bottom: { zIndex: 2, marginTop: 'auto' },
  link: { minHeight: 44, paddingHorizontal: 18, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: scan.glass },
  linkText: { fontSize: 14, fontWeight: '500', color: '#ffffff', textAlign: 'center' },
  close: { position: 'absolute', zIndex: 4 },
  closeFace: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: scan.closeFill },
});
