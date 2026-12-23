import { StyleSheet, View } from 'react-native';

import { AppText } from '../ui/AppText';

/** 건수 배지 — 숫자는 웹 화면이 알려 준 것만 쓴다(앱이 세지 않는다). 0 이면 그리지 않는다. */
export function Badge({ count, inset = -6 }: { count: number; inset?: number }) {
  if (!(count > 0)) return null;
  return (
    <View style={[styles.badge, { top: inset < 0 ? -4 : inset, right: inset }]} accessibilityElementsHidden importantForAccessibility="no">
      <AppText maxFontSizeMultiplier={1.2} style={styles.text}>
        {count > 99 ? '99+' : String(count)}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#c4364b',
  },
  text: { fontSize: 10, lineHeight: 14, fontWeight: '700', color: '#ffffff' },
});
