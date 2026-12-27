import { memo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { FakeThreadSummary } from '../data/fakeThread';
import { fill, type Dictionary } from '../i18n/dictionary';
import { colors, layout } from '../theme';

import { AppText } from '../../ui/AppText';

type Props = {
  t: Dictionary;
  threads: FakeThreadSummary[];
  selectedId: string;
  topInset: number;
  bottomInset: number;
};

/** 태블릿 너비에서만 보이는 가짜 목록(보기 전용). 고른 줄은 옅은 보라 배경만 — 왼쪽 막대 · 세로 구분선 없음. */
export const ThreadListPane = memo(function ThreadListPane({ t, threads, selectedId, topInset, bottomInset }: Props) {
  return (
    <View style={[styles.pane, { paddingTop: topInset }]}>
      <AppText accessibilityRole="header" style={styles.title}>
        {t.threadListTitle}
      </AppText>
      <ScrollView scrollsToTop={false} contentContainerStyle={{ paddingBottom: bottomInset + 12 }} keyboardShouldPersistTaps="handled">
        {threads.map((thread) => {
          const selected = thread.id === selectedId;
          return (
            <View
              key={thread.id}
              accessible
              accessibilityState={{ selected }}
              accessibilityLabel={fill(t.threadA11y, { name: thread.guestName, place: thread.placeLabel, preview: thread.preview })}
              style={[styles.row, selected && styles.rowSelected]}
            >
              <AppText numberOfLines={1} style={styles.name}>
                {thread.guestName}
              </AppText>
              <AppText numberOfLines={1} style={styles.preview}>
                {thread.preview}
              </AppText>
              <AppText numberOfLines={1} style={styles.meta}>
                {thread.placeLabel}
              </AppText>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  pane: { width: layout.listPaneWidth, backgroundColor: colors.pane },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '600', color: colors.ink, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 10 },
  row: { marginHorizontal: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, minHeight: 64, justifyContent: 'center', gap: 2 },
  rowSelected: { backgroundColor: colors.select },
  name: { fontSize: 14, lineHeight: 20, color: colors.ink },
  preview: { fontSize: 13, lineHeight: 18, color: colors.muted },
  meta: { fontSize: 12, lineHeight: 16, color: colors.muted },
});
