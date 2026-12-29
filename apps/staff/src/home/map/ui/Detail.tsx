// 고른 건물의 상세 — 층 · 숫자 · 방 상태 · 오늘 일정 · 정비 진행, 그리고 캘린더와 청소로 가기.
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useEffect, useRef, type ComponentRef, type ReactNode, type Ref } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

import type { AppHomeMapBuilding, AppHomeRoomState } from '../../../core/contract';
import { fill, type HomeCopy } from '../../../i18n/copy';
import { AppText } from '../../../ui/AppText';
import { Press } from '../../../ui/Press';
import { TOUCH } from '../../ui/parts';
import { map, planTone, roomTone } from '../palette';
import { ROOM_GAP, floorsText, occupancyText, plansOf, roomColumns, type MapShape } from '../view';
import { EASE_OUT, roomIn, swapIn } from './motion';
import { Figure, TextLink } from './parts';

type Props = {
  t: HomeCopy;
  building: AppHomeMapBuilding;
  shape: MapShape;
  reduced: boolean;
  /** 열렸을 때 화면 읽기가 갈 제목. */
  headRef: Ref<ComponentRef<typeof View>>;
  onBack: () => void;
  onCalendar: () => void;
  onCleaning: () => void;
};

const GRADIENT = `linear-gradient(${map.gradientTop}, ${map.gradientEnd})`;

export function Detail({ t, building: b, shape, reduced, headRef, onBack, onCalendar, onCleaning }: Props) {
  const { split, boxed } = shape;
  const floors = floorsText(t, b);
  const plans = plansOf(t, b);
  const columns = roomColumns(shape);
  const rows = Array.from({ length: Math.ceil(b.rooms.length / columns) }, (_, row) => b.rooms.slice(row * columns, (row + 1) * columns));
  const figure = { style: boxed ? styles.statBoxed : undefined, nameStyle: [styles.statName, boxed && styles.statNameBoxed] };
  const value = (color: string) => [styles.statValue, boxed && styles.statValueBoxed, { color }];
  const legend: [AppHomeRoomState, string][] = [
    ['stay', t['map.legStay']],
    ['in', t['map.legIn']],
    ['clean', t['mapTerm.inProgress']],
    ['vacant', t['mapTerm.vacant']],
  ];
  const stateName = Object.fromEntries(legend) as Record<AppHomeRoomState, string>;

  return (
    <Animated.View entering={reduced ? undefined : swapIn(250)} style={split ? styles.split : styles.stack}>
      <View style={split && styles.overview}>
        <View style={styles.heading}>
          <View ref={headRef} accessible accessibilityRole="header" accessibilityLabel={[b.label, floors].filter(Boolean).join(', ')} style={styles.name}>
            <AppText style={styles.nameText}>{b.label}</AppText>
            {floors ? <AppText style={styles.floors}>{floors}</AppText> : null}
          </View>
          <Press accessibilityRole="button" accessibilityLabel={t['map.back']} onPress={onBack} contentStyle={styles.back}>
            <ChevronLeft color={map.link} size={14} />
            <AppText style={styles.backText}>{t['map.back']}</AppText>
          </Press>
        </View>

        <View style={[styles.stats, !split && styles.statsTight]}>
          <Pairs on={boxed}>
            <Figure name={t['map.statIn']} value={String(b.checkIns)} {...figure} valueStyle={value(map.statInk)} />
            <Figure name={t['map.statOut']} value={String(b.checkOuts)} {...figure} valueStyle={value(map.statInk)} />
          </Pairs>
          <Pairs on={boxed}>
            <Figure name={t['mapTerm.vacant']} value={String(b.empty)} {...figure} valueStyle={value(b.empty > 0 ? map.vacantStat : map.statInk)} />
            <Figure
              name={t['mapTerm.occupancy']}
              value={occupancyText(b.rooms.length, b.empty)}
              nameStyle={figure.nameStyle}
              style={boxed ? styles.statBoxed : styles.statEnd}
              valueStyle={value(map.occupancyValue)}
            />
          </Pairs>
        </View>

        <View style={styles.section}>
          <AppText accessibilityRole="header" style={styles.sectionTitle}>
            {fill(t['map.roomsN'], { n: b.rooms.length })}
          </AppText>
          {/* 색의 뜻 — 화면 읽기는 방마다 상태를 읽으므로 건너뛴다. */}
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.legend}>
            {legend.map(([state, name]) => (
              <View key={state} style={styles.legendItem}>
                <View style={[styles.swatch, { backgroundColor: roomTone[state].fill }, state === 'in' && styles.roomIn, state === 'vacant' && styles.filled]} />
                <AppText style={styles.legendText}>{name}</AppText>
              </View>
            ))}
          </View>
        </View>
        <View style={styles.rooms}>
          {rows.map((row, rowIndex) => (
            <View key={rowIndex} style={styles.roomRow}>
              {row.map((room, index) => (
                <Animated.View
                  key={`${room.label}/${index}`}
                  accessible
                  accessibilityLabel={`${room.label}, ${stateName[room.state]}`}
                  entering={reduced ? undefined : roomIn(rowIndex * columns + index)}
                  style={[styles.room, { backgroundColor: roomTone[room.state].fill }, room.state === 'in' && styles.roomIn, room.state === 'vacant' && [styles.filled, styles.roomVacant]]}
                >
                  <AppText style={[styles.roomText, { color: roomTone[room.state].ink }]}>{room.label}</AppText>
                </Animated.View>
              ))}
              {Array.from({ length: columns - row.length }, (_, spare) => (
                <View key={`spare${spare}`} style={styles.spare} />
              ))}
            </View>
          ))}
        </View>
      </View>

      <View style={split ? styles.plansSplit : styles.plansStack}>
        <View style={styles.section}>
          <AppText accessibilityRole="header" style={styles.sectionTitle}>
            {t['map.schedule']}
          </AppText>
          {plans.length === 0 ? <AppText style={styles.none}>{t['map.schNone']}</AppText> : null}
        </View>
        {plans.length > 0 ? (
          <View style={styles.plans}>
            {plans.map(({ tone, label, rooms }) => (
              <View key={tone} accessible style={styles.plan}>
                <View style={[styles.planDot, { backgroundColor: planTone[tone] }]} />
                <AppText style={styles.planLabel}>{label}</AppText>
                <AppText style={styles.planRooms}>{rooms}</AppText>
              </View>
            ))}
          </View>
        ) : null}
        {b.cleanTotal > 0 ? (
          <>
            <View accessible style={styles.section}>
              <AppText style={styles.sectionTitle}>{t['mapTerm.cleaning']}</AppText>
              <AppText style={styles.progress}>{`${b.cleanDone} / ${b.cleanTotal}`}</AppText>
            </View>
            <Bar part={b.cleanDone / b.cleanTotal} reduced={reduced} />
          </>
        ) : null}
        <View style={[styles.actions, split ? styles.actionsSplit : styles.actionsStack]}>
          <Press accessibilityRole="link" accessibilityLabel={t['map.openCal']} onPress={onCalendar} contentStyle={styles.goBox}>
            <View style={styles.go}>
              <AppText style={styles.goText}>{t['map.openCal']}</AppText>
              <ChevronRight color="#ffffff" size={15} />
            </View>
          </Press>
          <TextLink text={t['mapTerm.openCleaning']} size={13.5} onPress={onCleaning} />
        </View>
      </View>
    </Animated.View>
  );
}

/** 좁은 카드에서는 숫자를 둘씩 한 줄에, 넓으면 모두 한 줄에. */
function Pairs({ on, children }: { on: boolean; children: ReactNode }) {
  return on ? <View style={styles.pair}>{children}</View> : children;
}

function Bar({ part, reduced }: { part: number; reduced: boolean }) {
  const filled = useSharedValue(reduced ? part : 0);
  const opened = useRef(false);
  useEffect(() => {
    if (reduced) filled.set(part);
    // 처음에는 비어 있다 차오르고, 그 뒤 값이 바뀌면 지금 자리에서 잇는다.
    else if (opened.current) filled.set(withTiming(part, { duration: 700, easing: EASE_OUT }));
    else filled.set(withDelay(300, withTiming(part, { duration: 900, easing: EASE_OUT })));
    opened.current = true;
  }, [filled, part, reduced]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleX: filled.get() }] }));
  return (
    <View style={styles.bar}>
      <Animated.View style={[styles.barFill, style]} />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { padding: 14, gap: 14 },
  split: { flexDirection: 'row', paddingVertical: 20, paddingHorizontal: 24, gap: 24 },
  overview: { flex: 3 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 },
  name: { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10 },
  nameText: { flexShrink: 1, fontSize: 19, lineHeight: 28, fontWeight: '700', color: map.detailInk },
  floors: { fontSize: 13, lineHeight: 19, color: map.muted },
  back: { minHeight: TOUCH, minWidth: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 6 },
  backText: { fontSize: 13, lineHeight: 19, color: map.link },

  stats: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 18, rowGap: 8, marginBottom: 16, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12, backgroundColor: map.statFill },
  statsTight: { columnGap: 12, rowGap: 6, marginBottom: 12, paddingVertical: 9, paddingHorizontal: 10 },
  pair: { width: '100%', flexDirection: 'row', gap: 12 },
  statBoxed: { flex: 1, justifyContent: 'space-between', gap: 6 },
  statEnd: { marginLeft: 'auto', gap: 6 },
  statName: { fontSize: 13, lineHeight: 19, marginRight: 6, color: map.stat },
  statNameBoxed: { fontSize: 12, lineHeight: 18, marginRight: 0 },
  statValue: { fontSize: 17, lineHeight: 25 },
  statValueBoxed: { fontSize: 15, lineHeight: 22 },

  section: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 },
  sectionTitle: { fontSize: 13, lineHeight: 19, fontWeight: '600', color: map.ink },
  legend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendText: { fontSize: 12, lineHeight: 18, color: map.time },
  swatch: { width: 8, height: 8, borderRadius: 3 },
  rooms: { gap: ROOM_GAP },
  roomRow: { flexDirection: 'row', gap: ROOM_GAP },
  room: { flex: 1, minHeight: 30, alignItems: 'center', justifyContent: 'center', padding: 4, borderRadius: 10 },
  spare: { flex: 1 },
  roomIn: { borderWidth: 1.5, borderColor: map.roomInRing },
  filled: { experimental_backgroundImage: GRADIENT },
  roomVacant: { boxShadow: '0 6px 14px -8px rgba(91, 43, 214, 0.8)' },
  roomText: { fontSize: 12, lineHeight: 18, fontWeight: '600', textAlign: 'center', fontVariant: ['tabular-nums'] },

  plansStack: { paddingTop: 14, borderTopWidth: 1, borderTopColor: map.planRule },
  plansSplit: { flex: 2, justifyContent: 'center', paddingTop: 6, paddingLeft: 24, borderLeftWidth: 1, borderLeftColor: map.planRule },
  none: { flexShrink: 1, fontSize: 13, lineHeight: 19, color: map.muted },
  plans: { gap: 2, marginBottom: 10 },
  plan: { minHeight: 22, flexDirection: 'row', alignItems: 'center', gap: 10 },
  planDot: { width: 7, height: 7, borderRadius: 3.5 },
  planLabel: { minWidth: 72, fontSize: 13, lineHeight: 19, color: map.planLabel },
  planRooms: { flex: 1, fontSize: 13, lineHeight: 19, fontWeight: '600', color: map.ink },
  progress: { fontSize: 13, lineHeight: 19, fontWeight: '600', fontVariant: ['tabular-nums'], color: map.planLabel },
  bar: { height: 6, borderRadius: 3, overflow: 'hidden', marginBottom: 10, backgroundColor: 'rgba(122, 82, 230, 0.1)' },
  barFill: { height: '100%', borderRadius: 3, transformOrigin: 'left center', backgroundColor: map.filterLine, experimental_backgroundImage: `linear-gradient(90deg, ${map.barStart}, ${map.filterLine})` },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  actionsSplit: { columnGap: 16, paddingTop: 5 },
  actionsStack: { columnGap: 10, paddingTop: 1 },
  goBox: { minHeight: TOUCH, justifyContent: 'center' },
  go: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 16, paddingRight: 12, borderRadius: 19, backgroundColor: '#7a51e8', experimental_backgroundImage: GRADIENT, boxShadow: '0 10px 20px -10px rgba(91, 43, 214, 0.8)' },
  goText: { fontSize: 13.5, lineHeight: 20, fontWeight: '600', color: '#ffffff' },
});
