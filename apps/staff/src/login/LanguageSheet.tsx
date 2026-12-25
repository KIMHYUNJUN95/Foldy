// 언어 고르기 — 오른쪽 위 「Language」 와 그 시트. 웹 language-sheet.tsx 와 같은 글 · 같은 모양.
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { sheetCentredAt } from '../core/layout';
import { LANGUAGE_NAMES, LANGUAGE_PICKER, LOCALES, type Copy, type Locale } from '../i18n/copy';
import { Sheet } from '../shell/Sheet';
import { haptic } from '../shell/haptic';
import { AppText } from '../ui/AppText';
import { Press } from '../ui/Press';
import { ui } from '../ui/tokens';
import { CheckIcon, GlobeIcon } from './icons';

export function LanguageButton({ locale, expanded, onPress }: { locale: Locale; expanded: boolean; onPress: () => void }) {
  return (
    <Press
      testID="login-language"
      accessibilityRole="button"
      accessibilityLabel={`${LANGUAGE_PICKER.title} (${LANGUAGE_NAMES[locale]})`}
      accessibilityState={{ expanded }}
      onPress={onPress}
      contentStyle={styles.pill}
      pressedStyle={styles.pillPressed}
    >
      <GlobeIcon size={20} color="#3a3746" />
      <AppText style={styles.pillText}>{LANGUAGE_PICKER.label}</AppText>
    </Press>
  );
}

type Props = { open: boolean; locale: Locale; t: Copy; onSelect: (locale: Locale) => void; onClose: () => void; onClosed: () => void };

export function LanguageSheet({ open, locale, t, onSelect, onClose, onClosed }: Props) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return (
    <Sheet
      open={open}
      centred={sheetCentredAt(width, height)}
      topInset={insets.top}
      bottomInset={insets.bottom}
      closeLabel={t.close}
      onClose={onClose}
      onClosed={onClosed}
      header={
        <AppText accessibilityRole="header" style={styles.title}>
          {LANGUAGE_PICKER.title}
        </AppText>
      }
    >
      <View accessibilityRole="radiogroup">
        {LOCALES.map((code) => {
          const on = code === locale;
          return (
            <Press
              key={code}
              testID={`login-language-${code}`}
              accessibilityRole="radio"
              accessibilityLabel={LANGUAGE_NAMES[code]}
              accessibilityState={{ checked: on }}
              onPress={() => {
                if (!on) haptic('light');
                onSelect(code);
              }}
              style={styles.space}
              contentStyle={[styles.row, on && styles.rowOn]}
            >
              <View style={[styles.mark, on && styles.markOn]}>
                <AppText style={[styles.markText, on && styles.markTextOn]}>{LANGUAGE_PICKER.mark[code]}</AppText>
              </View>
              <View style={styles.names}>
                <AppText style={styles.name}>{LANGUAGE_NAMES[code]}</AppText>
                <AppText style={styles.roman}>{LANGUAGE_PICKER.roman[code]}</AppText>
              </View>
              {on ? <CheckIcon size={20} color={ui.primary} /> : null}
            </Press>
          );
        })}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  pill: { minHeight: 44, paddingHorizontal: 10, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  pillPressed: { backgroundColor: '#f7f7f9' },
  pillText: { fontSize: 16, fontWeight: '500', color: '#3a3746' },
  title: { marginTop: 4, marginBottom: 14, fontSize: 15, lineHeight: 22, fontWeight: '600', color: ui.ink, textAlign: 'center' },
  space: { marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14 },
  /** 웹: 보라 8% + 흰색. */
  rowOn: { backgroundColor: '#f4f1fd' },
  mark: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f4f4f7' },
  markOn: { backgroundColor: ui.primary },
  markText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: '#3a3746' },
  markTextOn: { color: '#ffffff' },
  names: { flex: 1 },
  name: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: ui.ink },
  roman: { marginTop: 1, fontSize: 11.5, lineHeight: 17, fontWeight: '600', color: '#76737f' },
});
