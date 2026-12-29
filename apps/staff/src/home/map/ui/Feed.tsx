// 실시간 활동 — 최근 소식. 누르면 그 건물의 상세가 열린다. 웹은 높이 400 안에서 따로 스크롤하지만, 소식은 많아야 8줄이고
// 스크롤 안의 스크롤은 손가락을 가두므로 앱은 그대로 펼친다.
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

import type { AppHomeMapFeedItem } from '../../../core/contract';
import type { HomeCopy } from '../../../i18n/copy';
import { AppText } from '../../../ui/AppText';
import { Press } from '../../../ui/Press';
import { TOUCH } from '../../ui/parts';
import { feedTone, map } from '../palette';
import { feedRow } from '../view';
import { EASE_OUT, swapIn } from './motion';
import { Live, TextLink } from './parts';

type Props = {
  t: HomeCopy;
  feed: readonly AppHomeMapFeedItem[];
  now: number;
  /** 이번에 새로 들어온 소식. */
  fresh: ReadonlySet<string>;
  compact: boolean;
  reduced: boolean;
  onPick: (property: string) => void;
  onCleaning: () => void;
};

export function Feed({ t, feed, now, fresh, compact, reduced, onPick, onCleaning }: Props) {
  return (
    <Animated.View entering={reduced ? undefined : swapIn(420)} style={compact ? styles.paneCompact : styles.pane}>
      <View style={styles.head}>
        <AppText accessibilityRole="header" style={styles.title}>
          {t['mapTerm.activity']}
        </AppText>
        <Live text={t['map.live']} />
      </View>
      {feed.length === 0 ? (
        <AppText style={styles.empty}>{t['map.feedEmpty']}</AppText>
      ) : (
        <View style={styles.list}>
          {feed.map((item) => (
            <Row key={item.id} t={t} item={item} now={now} fresh={fresh.has(item.id) && !reduced} compact={compact} onPick={onPick} />
          ))}
        </View>
      )}
      <TextLink text={t['mapTerm.openCleaning']} onPress={onCleaning} />
    </Animated.View>
  );
}

function Row({ t, item, now, fresh, compact, onPick }: { t: HomeCopy; item: AppHomeMapFeedItem; now: number; fresh: boolean; compact: boolean; onPick: (property: string) => void }) {
  const { kind, place, sub, time } = feedRow(t, item, now);
  const { ink, fill } = feedTone[item.kind];
  const enter = useSharedValue(fresh ? 0 : 1);
  const glow = useSharedValue(fresh ? 1 : 0);
  useEffect(() => {
    // 새 줄로 생길 때 한 번(웹 `dhm-new`) — 450ms 에 들어오고, 옅은 보라가 1.8초에 걸쳐 가신다.
    enter.set(withTiming(1, { duration: 450, easing: EASE_OUT }));
    glow.set(withDelay(450, withTiming(0, { duration: 1350, easing: EASE_OUT })));
  }, [enter, glow]);
  const box = useAnimatedStyle(() => ({ opacity: enter.get(), transform: [{ translateY: -10 * (1 - enter.get()) }] }));
  const tint = useAnimatedStyle(() => ({ opacity: glow.get() }));
  const tag = (
    <View style={[styles.tag, !compact && styles.tagWide, { backgroundColor: fill }]}>
      <AppText style={[styles.tagText, compact && styles.tagTextCompact, { color: ink }]}>{kind}</AppText>
    </View>
  );
  const name = (
    <AppText numberOfLines={2} style={[styles.place, compact && styles.fill]}>
      {place}
    </AppText>
  );
  return (
    <Animated.View style={[styles.line, box]}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.glow, tint]} />
      <Press
        accessibilityRole="button"
        accessibilityLabel={[kind, place, sub, time].filter(Boolean).join(', ')}
        onPress={() => onPick(item.property)}
        scaleTo={0.985}
        contentStyle={[styles.row, compact && styles.rowCompact]}
      >
        <View style={styles.fill}>
          {compact ? (
            <View style={styles.top}>
              {name}
              {tag}
            </View>
          ) : (
            <>
              {tag}
              {name}
            </>
          )}
          {sub ? (
            <AppText numberOfLines={2} style={styles.sub}>
              {sub}
            </AppText>
          ) : null}
        </View>
        <AppText style={styles.time}>{time}</AppText>
      </Press>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pane: { paddingTop: 22, paddingHorizontal: 22, paddingBottom: 6 },
  paneCompact: { paddingTop: 15, paddingHorizontal: 16, paddingBottom: 4 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 },
  title: { flexShrink: 1, fontSize: 15, lineHeight: 22, fontWeight: '600', letterSpacing: -0.3, color: map.ink },
  empty: { marginTop: 8, fontSize: 13, lineHeight: 19, color: map.muted },
  list: { marginHorizontal: -10, gap: 4 },
  line: { borderTopWidth: 1, borderTopColor: map.feedRule },
  glow: { backgroundColor: 'rgba(122, 82, 230, 0.12)' },
  row: { minHeight: Math.max(56, TOUCH), flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 14, paddingHorizontal: 10 },
  rowCompact: { paddingVertical: 10 },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 4 },
  tag: { flexShrink: 0, paddingVertical: 4, paddingHorizontal: 8, borderRadius: 6 },
  tagWide: { alignSelf: 'flex-start', marginBottom: 8 },
  tagText: { fontSize: 12, lineHeight: 18, fontWeight: '700' },
  tagTextCompact: { fontSize: 11, lineHeight: 16 },
  place: { fontSize: 13.5, lineHeight: 20, fontWeight: '600', letterSpacing: -0.27, color: map.ink },
  sub: { marginTop: 3, fontSize: 12, lineHeight: 18, color: map.muted },
  time: { fontSize: 12, lineHeight: 18, fontVariant: ['tabular-nums'], color: map.time },
});
