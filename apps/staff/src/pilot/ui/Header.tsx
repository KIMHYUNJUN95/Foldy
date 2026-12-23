import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { LOCALES, LOCALE_SHORT, type Dictionary, type Locale } from '../i18n/dictionary';
import { colors, layout } from '../theme';

import { AppText } from '../../ui/AppText';

type Props = {
  t: Dictionary;
  guestName: string;
  placeLabel: string;
  locale: Locale;
  onChangeLocale: (locale: Locale) => void;
  topInset: number;
};

export const Header = memo(function Header({ t, guestName, placeLabel, locale, onChangeLocale, topInset }: Props) {
  const languageName: Record<Locale, string> = { ko: t.languageKo, ja: t.languageJa, en: t.languageEn };

  return (
    <View style={[styles.bar, { paddingTop: topInset }]}>
      <View style={styles.column}>
        <View style={styles.who}>
          <AppText accessibilityRole="header" numberOfLines={1} style={styles.name}>
            {guestName}
          </AppText>
          <AppText numberOfLines={1} style={styles.sub}>
            {`${t.channelDirect} · ${placeLabel}`}
          </AppText>
        </View>

        {/* 시험판 전용: 세 언어 레이아웃을 바로 바꿔 보기 위한 작은 전환 */}
        <View accessibilityRole="radiogroup" accessibilityLabel={t.languageSwitch} style={styles.languages}>
          {LOCALES.map((code) => {
            const selected = code === locale;
            return (
              <Pressable
                key={code}
                accessibilityRole="radio"
                accessibilityLabel={languageName[code]}
                accessibilityState={{ selected, checked: selected }}
                onPress={() => onChangeLocale(code)}
                style={({ pressed }) => [styles.language, pressed && styles.pressed]}
              >
                <View style={[styles.languageChip, selected && styles.languageChipOn]}>
                  <AppText style={[styles.languageLabel, selected && styles.languageLabelOn]}>{LOCALE_SHORT[code]}</AppText>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  bar: {
    backgroundColor: colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
    paddingHorizontal: 16,
  },
  column: {
    width: '100%',
    maxWidth: layout.columnMaxWidth - 32,
    alignSelf: 'center',
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  who: { flex: 1, minWidth: 0, paddingVertical: 8 },
  name: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: colors.ink },
  sub: { fontSize: 12, lineHeight: 16, color: colors.muted },
  languages: { flexDirection: 'row' },
  // 누르는 영역 44pt, 보이는 칩은 작게
  language: { minWidth: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  languageChip: { minWidth: 36, height: 30, paddingHorizontal: 6, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  languageChipOn: { backgroundColor: colors.select },
  languageLabel: { fontSize: 13, color: colors.muted },
  languageLabelOn: { color: colors.ink, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
