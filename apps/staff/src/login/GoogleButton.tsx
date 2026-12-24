// Google 로그인 단추 — 웹 로그인의 Google 단추(.aw-btn--line)와 같은 치수 · 색. 로고는 Google 원색 그대로 둔다.
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AppText } from '../ui/AppText';
import { Press } from '../ui/Press';
import { ui } from '../ui/tokens';

function GoogleGlyph() {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24">
      <Path
        fill="#4285F4"
        d="M22.5 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h5.9a5.05 5.05 0 01-2.19 3.31v2.75h3.54c2.07-1.91 3.25-4.72 3.25-8.09z"
      />
      <Path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.54-2.75c-.98.66-2.24 1.05-3.74 1.05-2.87 0-5.3-1.94-6.17-4.55H2.18v2.84A11 11 0 0012 23z"
      />
      <Path fill="#FBBC05" d="M5.83 14.09a6.6 6.6 0 010-4.18V7.07H2.18a11 11 0 000 9.86l3.65-2.84z" />
      <Path
        fill="#EA4335"
        d="M12 4.75c1.62 0 3.07.56 4.21 1.65l3.14-3.14C17.45 1.46 14.97.5 12 .5A11 11 0 002.18 7.07l3.65 2.84C6.7 7.3 9.13 4.75 12 4.75z"
      />
    </Svg>
  );
}

type Props = { label: string; onPress: () => void; busy: boolean; disabled: boolean };

/** 진행 중에는 로고 자리에만 돌아가는 표시 — 글자와 단추 크기는 그대로라 화면이 흔들리지 않는다. */
export function GoogleButton({ label, onPress, busy, disabled }: Props) {
  const off = busy || disabled;
  return (
    <Press
      testID="login-google"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      contentStyle={[styles.box, disabled && !busy && styles.off]}
      pressedStyle={styles.pressed}
    >
      <View style={styles.glyph}>{busy ? <ActivityIndicator color={ui.muted} size="small" /> : <GoogleGlyph />}</View>
      <AppText style={styles.label}>{label}</AppText>
    </Press>
  );
}

const styles = StyleSheet.create({
  box: {
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e6e6eb',
    backgroundColor: '#ffffff',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  pressed: { backgroundColor: ui.pressFill },
  off: { opacity: 0.55 },
  glyph: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  label: { flexShrink: 1, fontSize: 15, fontWeight: '600', color: '#16141f', textAlign: 'center' },
});
