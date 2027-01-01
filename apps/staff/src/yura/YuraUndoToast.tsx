// 「유라를 오늘 숨겼어요 · 되돌리기」 — 유라 창에서 오늘은 숨기기를 고른 직후 5초(웹의 되돌리기 알림과 같은 말 · 시간).
// 모양 · 자리는 앱 틀의 알림 알약(shell/Toast.tsx)과 같고, 단추가 하나 있다.
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';

import { YURA_UNDO_MS } from '../core/yura';
import { AppText } from '../ui/AppText';
import { Press } from '../ui/Press';

export function YuraUndoToast({ text, undo, bottom, onUndo, onDone }: { text: string; undo: string; bottom: number; onUndo: () => void; onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, YURA_UNDO_MS);
    return () => clearTimeout(timer);
  }, [onDone]);
  return (
    <View pointerEvents="box-none" style={[styles.band, { bottom }]}>
      <Animated.View entering={FadeInDown.duration(220)} exiting={FadeOutDown.duration(180)} style={styles.pill}>
        <AppText accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.text}>
          {text}
        </AppText>
        <Press testID="yura-undo" accessibilityRole="button" onPress={onUndo} hitSlop={{ top: 12, bottom: 12, left: 8, right: 12 }} style={styles.action}>
          <AppText style={styles.actionText}>{undo}</AppText>
        </Press>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  band: { position: 'absolute', left: 0, right: 0, alignItems: 'center', paddingHorizontal: 24 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 14, maxWidth: '100%', borderRadius: 22, backgroundColor: '#0f172a', paddingLeft: 16, paddingRight: 14, paddingVertical: 10 },
  text: { flexShrink: 1, fontSize: 13, lineHeight: 19, fontWeight: '500', color: '#ffffff' },
  action: { minHeight: 20, justifyContent: 'center' },
  actionText: { fontSize: 13, lineHeight: 19, fontWeight: '700', color: '#c9b8ff' },
});
