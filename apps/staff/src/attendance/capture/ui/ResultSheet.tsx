// 실패 · 확인 필요 시트 — 웹 `.capr`. 촬영 화면(전체 화면 창) 안에 직접 그린다: OS 시트는 앱 창에 붙어 이 창 뒤에 깔린다.
// 바탕 누르기 · 손잡이 끌어내리기 · Android 뒤로는 모두 `onDismiss` 다.
import { useEffect, useMemo, useState } from 'react';
import { Animated as Native, PanResponder, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Path, Rect } from 'react-native-svg';

import { Notice } from '../../../messages/ui/common';
import { AppText } from '../../../ui/AppText';
import { Press } from '../../../ui/Press';
import { leading, tight } from '../../look';
import { result as look } from '../captureLook';
import type { ResultView } from '../result';

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

function Mark({ view, reduced }: { view: ResultView; reduced: boolean }) {
  const tone = look.tone[view.tone];
  const pop = useSharedValue(reduced ? 1 : 0);
  const shake = useSharedValue(0);
  const shakes = view.tone === 'bad';
  useEffect(() => {
    if (reduced) return;
    pop.set(withTiming(1, { duration: 420, easing: EASE_OUT }));
    if (shakes) shake.set(withDelay(300, withSequence(...[-4, 4, -2, 0].map((to) => withTiming(to, { duration: 90, easing: Easing.inOut(Easing.quad) })))));
  }, [pop, reduced, shake, shakes]);
  const moving = useAnimatedStyle(() => ({ opacity: pop.get(), transform: [{ translateX: shake.get() }, { scale: 0.6 + 0.4 * pop.get() }] }));
  const size = view.icon === 'lock' ? 28 : 30;
  const line = { stroke: tone.ink, strokeWidth: view.icon === 'lock' ? 2 : 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <Animated.View style={[styles.mark, { backgroundColor: tone.fill }, moving]}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        {view.icon === 'lock' ? <Rect x={5} y={11} width={14} height={9} rx={2.5} {...line} /> : null}
        <Path d={view.icon === 'lock' ? 'M8 11V8a4 4 0 0 1 8 0v3' : view.icon === 'check' ? 'M5 12l5 5 9-10' : 'M12 7v6M12 17h.01'} {...line} />
      </Svg>
    </Animated.View>
  );
}

type Props = {
  view: ResultView;
  busy: boolean;
  busyLabel: string;
  settingsLabel: string;
  closeLabel: string;
  card: boolean;
  height: number;
  bottom: number;
  reduced: boolean;
  onPrimary: () => void;
  onDismiss: () => void;
  onLink: (href: string) => void;
  onSettings: () => void;
};

export function ResultSheet({ view, busy, busyLabel, settingsLabel, closeLabel, card, height, bottom, reduced, onPrimary, onDismiss, onLink, onSettings }: Props) {
  const [rise] = useState(() => new Native.Value(reduced ? 0 : 1));
  const [drag] = useState(() => new Native.Value(0));
  useEffect(() => {
    if (!reduced) Native.timing(rise, { toValue: 0, duration: 320, easing: Easing.bezierFn(0.32, 0.72, 0, 1), useNativeDriver: true }).start();
  }, [reduced, rise]);
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, { dx, dy }) => dy > 4 && dy > Math.abs(dx),
        onPanResponderMove: (_, { dy }) => drag.setValue(Math.max(0, dy)),
        onPanResponderRelease: (_, { dy, vy }) => {
          if (dy > 90 || vy > 0.6) onDismiss();
          else Native.spring(drag, { toValue: 0, bounciness: 0, useNativeDriver: true }).start();
        },
        onPanResponderTerminate: () => Native.spring(drag, { toValue: 0, bounciness: 0, useNativeDriver: true }).start(),
      }),
    [drag, onDismiss],
  );
  const offset = Native.add(rise.interpolate({ inputRange: [0, 1], outputRange: [0, card ? 40 : 420] }), drag);
  return (
    <View style={[StyleSheet.absoluteFill, card ? styles.middle : styles.end]} accessibilityViewIsModal>
      <Native.View style={[StyleSheet.absoluteFill, styles.scrim, { opacity: rise.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onDismiss} accessibilityRole="button" accessibilityLabel={closeLabel} />
      </Native.View>
      <Native.View
        onAccessibilityEscape={onDismiss}
        style={[styles.sheet, card ? styles.card : { paddingBottom: Math.max(20, bottom) }, { maxHeight: height * 0.88, transform: [{ translateY: offset }] }, card && { opacity: rise.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}
      >
        <View {...pan.panHandlers} style={styles.grab}>
          <View style={styles.handle} />
        </View>
        <ScrollView scrollsToTop={false} style={styles.scroll} contentContainerStyle={styles.body} bounces={false} showsVerticalScrollIndicator={false}>
          <Mark view={view} reduced={reduced} />
          <Notice text={[view.title, ...view.lines].join('. ')} style={styles.texts}>
            <AppText accessibilityRole="header" style={styles.title}>
              {view.title}
            </AppText>
            {view.lines.map((line) => (
              <AppText key={line} style={styles.line}>
                {line}
              </AppText>
            ))}
          </Notice>
          <Press
            accessibilityRole="button"
            accessibilityLabel={busy ? busyLabel : view.primary.label}
            accessibilityState={{ disabled: busy, busy }}
            disabled={busy}
            onPress={onPrimary}
            style={styles.wide}
            contentStyle={[styles.button, busy && styles.dim]}
          >
            <AppText style={styles.buttonText}>{busy ? busyLabel : view.primary.label}</AppText>
          </Press>
          {view.settings ? (
            <Press accessibilityRole="button" onPress={onSettings} contentStyle={styles.link}>
              <AppText style={[styles.linkText, styles.strong]}>{settingsLabel}</AppText>
            </Press>
          ) : null}
          {view.link ? (
            <Press accessibilityRole="link" onPress={() => onLink(view.link!.href)} contentStyle={styles.link}>
              <AppText style={[styles.linkText, view.link.strong && styles.strong]}>{view.link.label}</AppText>
            </Press>
          ) : null}
        </ScrollView>
      </Native.View>
    </View>
  );
}

const styles = StyleSheet.create({
  end: { justifyContent: 'flex-end', alignItems: 'center' },
  middle: { justifyContent: 'center', alignItems: 'center', padding: 24 },
  scrim: { backgroundColor: 'rgba(2, 6, 23, 0.45)' },
  sheet: { width: '100%', maxWidth: 460, paddingHorizontal: 20, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: '#ffffff' },
  card: { borderRadius: 24, paddingBottom: 20 },
  grab: { alignSelf: 'stretch', height: 30, alignItems: 'center', justifyContent: 'center' },
  handle: { width: 38, height: 5, borderRadius: 3, backgroundColor: '#e0e0e6' },
  scroll: { flexGrow: 0 },
  body: { alignItems: 'center', gap: 10, paddingTop: 8, paddingHorizontal: 4, paddingBottom: 4 },
  mark: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  texts: { alignSelf: 'stretch', alignItems: 'center', gap: 10 },
  title: { ...leading(22), marginTop: 4, fontWeight: '600', letterSpacing: -0.44, color: look.title, textAlign: 'center' },
  line: { ...leading(14), color: look.text, textAlign: 'center' },
  wide: { alignSelf: 'stretch', marginTop: 10 },
  button: { minHeight: 50, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: look.primary },
  buttonText: { fontSize: 16, fontWeight: '600', color: '#ffffff', textAlign: 'center' },
  dim: { opacity: 0.6 },
  // 웹은 안쪽 여백 6 — 손가락에는 낮아 높이만 44 로 늘렸다.
  link: { minHeight: 44, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  linkText: { ...tight(14, 21), fontWeight: '600', color: look.text, textAlign: 'center' },
  strong: { color: look.strongLink },
});
