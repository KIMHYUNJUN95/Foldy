// 홈 구역이 같이 쓰는 조각. 치수 · 색은 웹 홈(src/components/mobile/home-screen.css)과 같다.
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

import type { HomeCopy } from '../../i18n/copy';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { elapsedText } from '../view';

export const tone = { soft: '#3a3746', faint: '#6f6c7c', dim: '#b4b1bf', tile: '#f4f1fd', wash: '#f7f7f9' } as const;

/** 누르는 자리의 가장 작은 크기 — iOS 44, Android 48. */
export const TOUCH = Platform.OS === 'android' ? 48 : 44;

export type Reload = { onRetry: () => void; busy: boolean };

export function SectionTitle({ children, style }: { children: string; style?: StyleProp<TextStyle> }) {
  return (
    <AppText accessibilityRole="header" style={[styles.section, style]}>
      {children}
    </AppText>
  );
}

/** 이 구역을 못 읽었다 — 「없음」과 다른 말로, 다시 시도와 함께. */
export function LoadError({ t, reload, align, size = 14, style }: { t: HomeCopy; reload: Reload; align: 'center' | 'flex-start'; size?: 13 | 14 | 15; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ alignItems: align }, style]}>
      <AppText style={{ fontSize: size, lineHeight: size + 7, color: ui.muted, textAlign: align === 'center' ? 'center' : 'left' }}>{t.loadError}</AppText>
      <Press
        accessibilityRole="button"
        accessibilityState={{ disabled: reload.busy, busy: reload.busy }}
        disabled={reload.busy}
        onPress={reload.onRetry}
        contentStyle={styles.retry}
      >
        <AppText style={styles.retryText}>{reload.busy ? t.retrying : t.retry}</AppText>
      </Press>
    </View>
  );
}

/** 경과 시간. `now` 는 서버의 지금(`store.serverNow`). 화면이 안 보이면 멈추고, 다시 보이면 바로 맞춘다. */
export function Elapsed({ startedAt, now, running, render }: { startedAt: string; now: () => number; running: boolean; render: (text: string) => ReactNode }) {
  const [at, setAt] = useState(now);
  useEffect(() => {
    if (!running) return;
    const tick = () => setAt(now());
    const first = setTimeout(tick, 0);
    const every = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [now, running]);
  return render(elapsedText(startedAt, at));
}

const styles = StyleSheet.create({
  section: { fontSize: 17, lineHeight: 24, fontWeight: '600', letterSpacing: -0.17, color: ui.ink, marginBottom: 12 },
  // 글자와의 틈(웹 10)은 누르는 자리 안에 들어 있다.
  retry: { minHeight: TOUCH, minWidth: TOUCH, justifyContent: 'center' },
  retryText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: ui.primary },
});
