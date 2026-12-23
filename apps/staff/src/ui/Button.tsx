import { ActivityIndicator, StyleSheet } from 'react-native';

import { AppText } from './AppText';
import { Press } from './Press';
import { ui } from './tokens';

type Props = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  kind?: 'primary' | 'quiet' | 'danger';
};

/** 큰 단추 — 웹 로그인 단추와 같은 치수(높이 52 · 모서리 14). 글자가 커지면 높이가 따라 늘어난다. */
export function Button({ label, onPress, disabled, busy, kind = 'primary' }: Props) {
  const off = disabled || busy;
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      contentStyle={[
        styles.box,
        kind === 'primary' && styles.primary,
        kind === 'danger' && styles.danger,
        kind === 'quiet' && styles.quiet,
        off && kind !== 'quiet' && styles.off,
      ]}
      pressedStyle={kind === 'primary' ? styles.primaryPressed : kind === 'quiet' ? styles.quietPressed : undefined}
    >
      {busy ? (
        <ActivityIndicator color={kind === 'quiet' ? ui.primary : off ? ui.disabledInk : '#ffffff'} />
      ) : (
        <AppText style={[styles.label, kind === 'quiet' && styles.quietLabel, off && kind !== 'quiet' && styles.offLabel]}>
          {label}
        </AppText>
      )}
    </Press>
  );
}

const styles = StyleSheet.create({
  box: { minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 12 },
  primary: { backgroundColor: ui.primary },
  primaryPressed: { backgroundColor: ui.primaryPress },
  danger: { backgroundColor: ui.danger },
  quiet: { backgroundColor: ui.pressFill },
  quietPressed: { backgroundColor: ui.ring },
  off: { backgroundColor: ui.disabledFill },
  label: { color: '#ffffff', fontSize: 16, fontWeight: '700', textAlign: 'center' },
  quietLabel: { color: ui.ink, fontWeight: '600' },
  offLabel: { color: ui.disabledInk },
});
