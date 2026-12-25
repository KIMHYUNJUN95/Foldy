// 실패 알림 알약 — 웹 셸의 `ShellErrorToast` 와 같은 자리 · 모양. 3.2초 뒤 저절로 사라진다.
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';

import { AppText } from '../ui/AppText';

const SHOW_MS = 3200;

export function Toast({ text, bottom, onDone }: { text: string; bottom: number; onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, SHOW_MS);
    return () => clearTimeout(timer);
  }, [onDone]);
  return (
    <View pointerEvents="none" style={[styles.band, { bottom }]}>
      <Animated.View accessibilityRole="alert" accessibilityLiveRegion="assertive" entering={FadeInDown.duration(220)} exiting={FadeOutDown.duration(180)} style={styles.pill}>
        <AppText style={styles.text}>{text}</AppText>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  band: { position: 'absolute', left: 0, right: 0, alignItems: 'center', paddingHorizontal: 24 },
  pill: { borderRadius: 22, backgroundColor: '#0f172a', paddingHorizontal: 16, paddingVertical: 10 },
  text: { textAlign: 'center', fontSize: 13, lineHeight: 19, fontWeight: '500', color: '#ffffff' },
});
