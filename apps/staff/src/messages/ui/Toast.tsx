// 대화 위에 잠깐 뜨는 알림 — 「보낼 차례에 넣었어요」 · 「처리 끝」(되돌리기). 읽던 것을 끊지 않고 차례가 오면 읽어 준다.
import { useEffect } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import Reanimated, { FadeInDown, FadeInUp, FadeOut, ReduceMotion } from 'react-native-reanimated';

import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';

export type ToastData = { id: number; text: string; action?: { label: string; onPress: () => void; testID?: string } };

const SHOW_MS = 4000;
/** 누를 것이 있으면 조금 더 둔다(되돌리기). */
const SHOW_WITH_ACTION_MS = 6500;

/** `bottom` 을 주면 화면 아래쪽(그만큼 띄워)에 뜬다 — 안 주면 위쪽(메시지 화면). */
export function Toast({ toast, onDone, bottom }: { toast: ToastData | null; onDone: () => void; bottom?: number }) {
  useEffect(() => {
    if (!toast) return;
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(toast.text, { queue: true });
    const id = setTimeout(onDone, toast.action ? SHOW_WITH_ACTION_MS : SHOW_MS);
    return () => clearTimeout(id);
  }, [toast, onDone]);

  if (!toast) return null;
  const action = toast.action;
  return (
    <View pointerEvents="box-none" style={[styles.layer, bottom !== undefined && { top: undefined, bottom }]}>
      <Reanimated.View
        key={toast.id}
        entering={(bottom !== undefined ? FadeInDown : FadeInUp).duration(180).reduceMotion(ReduceMotion.System)}
        exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.System)}
        accessibilityLiveRegion="polite"
        style={styles.toast}
      >
        <AppText style={styles.text}>{toast.text}</AppText>
        {action ? (
          <Press
            testID={action.testID}
            onPress={() => {
              onDone();
              action.onPress();
            }}
            accessibilityRole="button"
            hitSlop={8}
            contentStyle={styles.action}
          >
            <AppText style={styles.actionText}>{action.label}</AppText>
          </Press>
        ) : null}
      </Reanimated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', top: 8, left: 16, right: 16, alignItems: 'center', zIndex: 5 },
  toast: {
    maxWidth: 420,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    backgroundColor: '#26232f',
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 6,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  text: { flexShrink: 1, fontSize: 14, lineHeight: 20, color: '#ffffff', paddingRight: 8 },
  action: { minHeight: 36, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, borderRadius: 10 },
  actionText: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: '#cdbcff' },
});
