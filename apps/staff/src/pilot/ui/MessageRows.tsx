import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import type { DayRow, MessageRow } from '../data/rows';
import { fill, type Dictionary, type Locale } from '../i18n/dictionary';
import { colors, layout } from '../theme';

import { AppText } from '../../ui/AppText';
import { formatDay, formatTime } from './format';

type MessageProps = {
  row: MessageRow;
  t: Dictionary;
  locale: Locale;
  timeZone: string;
  /** 측정 모드에서 마지막 말풍선만 true. */
  measureGreen: boolean;
};

export const MessageBubbleRow = memo(function MessageBubbleRow({ row, t, locale, timeZone, measureGreen }: MessageProps) {
  const { message } = row;
  const isGuest = message.kind === 'guest';
  const isNote = message.kind === 'note';
  const time = formatTime(message.sentAt, locale, timeZone);
  const who = isGuest ? t.fromGuest : isNote ? t.noteBadge : t.fromStaff;

  return (
    <View style={[styles.row, row.groupStart ? styles.rowGroupStart : styles.rowGrouped]}>
      <View
        accessible
        accessibilityLabel={fill(t.messageA11y, { who, time, text: message.text })}
        style={[styles.column, isGuest ? styles.alignStart : styles.alignEnd]}
      >
        <View
          style={[
            styles.bubble,
            isGuest ? styles.bubbleGuest : isNote ? styles.bubbleNote : styles.bubbleStaff,
            measureGreen && styles.bubbleMeasure,
          ]}
        >
          <AppText style={[styles.text, isNote && styles.textNote]}>{message.text}</AppText>
        </View>
        {row.groupEnd ? <AppText style={styles.foot}>{isNote ? `${t.noteBadge} · ${time}` : time}</AppText> : null}
      </View>
    </View>
  );
});

type DayProps = { row: DayRow; locale: Locale; timeZone: string };

export const DaySeparatorRow = memo(function DaySeparatorRow({ row, locale, timeZone }: DayProps) {
  return (
    <View style={styles.day}>
      <AppText accessibilityRole="header" style={styles.dayLabel}>
        {formatDay(row.at, locale, timeZone)}
      </AppText>
    </View>
  );
});

const styles = StyleSheet.create({
  // 넓은 화면에서는 가운데 760 열. FlashList 칸 안에서는 margin 대신 padding 으로 간격을 준다.
  row: { width: '100%', maxWidth: layout.columnMaxWidth, alignSelf: 'center', paddingHorizontal: 16 },
  rowGroupStart: { paddingTop: 12 },
  rowGrouped: { paddingTop: 3 },
  column: { maxWidth: '82%', gap: 4 },
  alignStart: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  alignEnd: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  // .gm-mthread .gm-bubble: 15px / 1.55, 둥근 18 + 꼬리 모서리 6
  bubble: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18 },
  bubbleGuest: { backgroundColor: colors.fill, borderBottomLeftRadius: 6 },
  bubbleStaff: { backgroundColor: colors.select, borderBottomRightRadius: 6 },
  bubbleNote: { backgroundColor: colors.note, borderBottomRightRadius: 6 },
  bubbleMeasure: { backgroundColor: colors.measureGreen },
  text: { fontSize: 15, lineHeight: 23, color: colors.ink },
  textNote: { color: colors.noteInk },
  foot: { fontSize: 12, lineHeight: 16, color: colors.muted },
  day: { paddingTop: 16, paddingBottom: 4, alignItems: 'center' },
  dayLabel: { fontSize: 12, lineHeight: 16, color: colors.muted },
});
