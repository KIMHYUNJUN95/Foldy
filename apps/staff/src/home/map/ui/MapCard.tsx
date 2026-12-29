// 「오늘의 건물」 카드 — 실시간 표시와 수, 보기 셋, 건물 모형, 요약 줄, 실시간 활동 또는 고른 건물의 상세.
// 자료가 바뀔 때만 다시 그린다: 스크롤 · 초 시계 · 당김 표시는 이 카드를 건드리지 않는다(`memo` — 부르는 쪽은 바뀌지 않는 함수만 준다).
import { ChevronRight } from 'lucide-react-native';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type Ref } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';

import type { HomeCopy } from '../../../i18n/copy';
import { haptic } from '../../../shell/haptic';
import { AppText } from '../../../ui/AppText';
import { Press, useReducedMotion } from '../../../ui/Press';
import { ui } from '../../../ui/tokens';
import { TOUCH } from '../../ui/parts';
import type { Scroller } from '../../ui/scroller';
import type { BuildingMap } from '../parse';
import { map } from '../palette';
import { MAP_FILTERS, badgeOf, filterText, keepSelected, lotWidth, lotsOf, mapChanges, mapShape, mapTotals, occupancyText, summaryText, type MapFilter, type MapShape, type MapTotals } from '../view';
import { Detail } from './Detail';
import { Feed } from './Feed';
import { Figure, Live } from './parts';
import { Lot, VillageGrid } from './Village';

type Target = ComponentRef<typeof View>;
type Props = { t: HomeCopy; data: BuildingMap; scroller: Scroller; onOpenHref: (href: string) => void };

/** 테두리 1 을 뺀 안쪽 폭 — 웹의 컨테이너 폭과 같다. */
const inner = (width: number) => Math.max(0, width - 2);

export const MapCard = memo(function MapCard({ t, data, scroller, onOpenHref }: Props) {
  const reduced = useReducedMotion();
  const card = useRef<Target>(null);
  const panel = useRef<Target>(null);
  const heading = useRef<Target>(null);
  const toggle = useRef<Target>(null);
  const [boxes] = useState(() => new Map<string, Target>());
  const onNode = useCallback((property: string, node: Target | null) => void (node ? boxes.set(property, node) : boxes.delete(property)), [boxes]);
  /** 상세를 연 건물 — 닫으면 그 칸으로 돌아간다. 소식에서 열었으면 없다. */
  const opener = useRef<string | null>(null);
  const [shape, setShape] = useState<MapShape | null>(null);
  const [seen, setSeen] = useState(false);
  const [filter, setFilter] = useState<MapFilter>('status');
  const [selected, setSelected] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  // 바뀐 것만 한 번 움직인다(처음 그릴 땐 아니다). 이전 자료와의 비교는 그리는 중에 — React 가 권하는 방법이고 웹도 같다.
  const [prev, setPrev] = useState(data);
  const [pulses, setPulses] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  if (prev !== data) {
    const changes = mapChanges(prev, data);
    setPrev(data);
    setFresh(new Set(changes.feed));
    setSelected(keepSelected(selected, data.buildings));
    if (changes.buildings.length > 0) {
      const next = new Map(pulses);
      for (const property of changes.buildings) next.set(property, (next.get(property) ?? 0) + 1);
      setPulses(next);
    }
  }

  const measured = useCallback((width: number) => setShape((now) => (now && now.width === inner(width) ? now : mapShape(inner(width)))), []);
  useLayoutEffect(() => {
    card.current?.measure((_x, _y, width) => width > 0 && measured(width));
  }, [measured]);

  const look = useCallback(() => {
    if (card.current) scroller.ifVisible(card.current, () => setSeen(true));
  }, [scroller]);
  useEffect(() => (seen ? undefined : scroller.watch(look)), [look, scroller, seen]);

  const totals = useMemo(() => mapTotals(data.buildings), [data]);
  const lots = useMemo(() => lotsOf(data.buildings), [data]);
  const building = selected === null ? null : (data.buildings.find(({ property }) => property === selected) ?? null);
  const opened = building?.property ?? null;

  /** 펼친 자리를 보이게 하고 화면 읽기를 그리로 옮긴다(웹의 `focus()`). */
  const goTo = useCallback(
    (area: Target | null, reader = area) => {
      if (area) scroller.reveal(area, !reduced);
      if (reader) AccessibilityInfo.sendAccessibilityEvent(reader, 'focus');
    },
    [reduced, scroller],
  );
  /** 상세를 여닫은 뒤 갈 곳 — 새 자리가 놓인 다음에 옮긴다. */
  const next = useRef<'panel' | 'back' | 'stay' | null>(null);
  const shown = useRef(opened);
  useEffect(() => {
    // 누른 적 없이 닫혔다 = 보던 건물이 새 자료에서 사라졌다.
    const vanished = shown.current !== null && opened === null && next.current === null;
    const to = vanished ? 'vanished' : next.current;
    shown.current = opened;
    next.current = null;
    if (!to || to === 'stay') return;
    const frame = requestAnimationFrame(() => {
      if (to === 'panel') goTo(panel.current, heading.current);
      // 사람이 한 일이 아니므로 화면을 밀지 않고 읽는 자리만 옮긴다.
      else if (to === 'vanished') goTo(null, toggle.current);
      else goTo((opener.current !== null && boxes.get(opener.current)) || toggle.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [boxes, goTo, opened]);

  const pick = useCallback(
    (property: string, from: 'lot' | 'feed') => {
      haptic('light');
      opener.current = from === 'lot' ? property : null;
      next.current = property === opened ? 'stay' : 'panel';
      setSelected(property === opened ? null : property);
    },
    [opened],
  );
  const pickLot = useCallback((property: string) => pick(property, 'lot'), [pick]);
  const back = () => {
    next.current = 'back';
    setSelected(null);
  };
  const now = Date.parse(data.serverNow);
  const width = shape ? lotWidth(shape, lots.length) : 0;
  const openCleaning = () => onOpenHref('/mobile/cleaning');

  return (
    <View
      ref={card}
      collapsable={false}
      onLayout={(event) => {
        measured(event.nativeEvent.layout.width);
        if (!seen) look();
      }}
      style={styles.card}
    >
      {shape ? (
        <>
          <Head t={t} totals={totals} shape={shape} />
          <Filters t={t} filter={filter} shape={shape} onChange={setFilter} />
          <VillageGrid shape={shape}>
            {lots.map(({ building: b, model }, order) => {
              const badge = badgeOf(t, b, filter);
              return (
                <Lot
                  key={b.property}
                  property={b.property}
                  name={b.shortLabel}
                  badge={badge?.text ?? null}
                  tone={badge?.tone ?? 'quiet'}
                  pulse={pulses.get(b.property) ?? 0}
                  selected={b.property === opened}
                  seen={seen}
                  reduced={reduced}
                  order={order}
                  narrow={shape.columns === 2}
                  width={width}
                  onPress={pickLot}
                  onNode={onNode}
                  {...model}
                />
              );
            })}
          </VillageGrid>
          {building ? null : (
            <Summary ref={toggle} t={t} totals={totals} expanded={expanded} narrow={shape.columns === 2} onPress={() => setExpanded(!expanded)} />
          )}
          {building || expanded ? (
            <View ref={panel} collapsable={false} style={styles.panel}>
              {building ? (
                <Detail
                  key={building.property}
                  t={t}
                  building={building}
                  shape={shape}
                  reduced={reduced}
                  headRef={heading}
                  onBack={back}
                  onCalendar={() => onOpenHref(`/mobile/calendar?property=${encodeURIComponent(building.property)}`)}
                  onCleaning={openCleaning}
                />
              ) : (
                <Feed t={t} feed={data.feed} now={now} fresh={fresh} compact={shape.compact} reduced={reduced} onPick={(property) => pick(property, 'feed')} onCleaning={openCleaning} />
              )}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
});

function Head({ t, totals, shape }: { t: HomeCopy; totals: MapTotals; shape: MapShape }) {
  const narrow = shape.columns === 2;
  const figures = [
    [t['mapTerm.buildings'], totals.buildings],
    [t['mapTerm.rooms'], totals.rooms],
    [t['mapTerm.vacant'], totals.empty],
  ] as const;
  return (
    <View style={[styles.head, narrow && styles.headNarrow]}>
      <View style={narrow ? styles.whole : styles.push}>
        <Live text={t['map.live']} />
      </View>
      <View style={[styles.sum, shape.compact && styles.sumCompact]}>
        {figures.map(([name, value], index) => (
          <Figure
            key={name}
            name={name}
            value={String(value)}
            style={index > 0 && [styles.sumNext, shape.compact && styles.sumNextCompact]}
            nameStyle={[styles.sumName, shape.compact && styles.sumNameCompact]}
            valueStyle={[styles.sumValue, shape.compact && styles.sumValueCompact, index === 2 && styles.sumVacant]}
          />
        ))}
      </View>
      <Figure
        name={t['mapTerm.occupancy']}
        value={occupancyText(totals.rooms, totals.empty)}
        style={{ gap: narrow ? 3 : 6 }}
        nameStyle={[styles.occupancy, narrow && styles.occupancyNarrow]}
        valueStyle={[styles.occupancyValue, narrow && styles.occupancyValueNarrow]}
      />
    </View>
  );
}

function Filters({ t, filter, shape, onChange }: { t: HomeCopy; filter: MapFilter; shape: MapShape; onChange: (filter: MapFilter) => void }) {
  const side = shape.width * 0.03;
  return (
    <View accessibilityRole="tablist" accessibilityLabel={t['map.filterLabel']} style={[styles.filters, { marginHorizontal: side, gap: shape.width * 0.94 * 0.02 }]}>
      {MAP_FILTERS.map((key) => {
        const on = key === filter;
        return (
          <Press
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={filterText(t, key)}
            onPress={() => {
              if (on) return;
              haptic('light');
              onChange(key);
            }}
            style={styles.shrink}
            contentStyle={[styles.filter, shape.compact && styles.filterCompact, on && styles.filterOn]}
          >
            <AppText style={[styles.filterText, shape.compact && styles.filterTextCompact, on && styles.filterTextOn]}>{filterText(t, key)}</AppText>
          </Press>
        );
      })}
    </View>
  );
}

function Summary({ ref, t, totals, expanded, narrow, onPress }: { ref: Ref<Target>; t: HomeCopy; totals: MapTotals; expanded: boolean; narrow: boolean; onPress: () => void }) {
  const [cleaning, moves, activity] = summaryText(t, totals);
  const text = [styles.summaryText, narrow && styles.summaryTextNarrow];
  return (
    <Press ref={ref} accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={`${activity}, ${cleaning}, ${moves}`} onPress={onPress} scaleTo={0.985} contentStyle={[styles.summary, narrow && styles.summaryNarrow]}>
      <AppText style={text}>
        {t['mapTerm.cleaning']} <AppText style={[text, styles.bold]}>{`${totals.cleanDone} / ${totals.cleanTotal}`}</AppText>
      </AppText>
      <AppText style={text}>{moves}</AppText>
      <View style={styles.more}>
        <AppText style={[text, styles.moreText]}>{activity}</AppText>
        <View style={expanded && styles.turned}>
          <ChevronRight color={map.toggleMore} size={15} />
        </View>
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  card: { width: '100%', minHeight: 1, borderWidth: 1, borderColor: map.border, borderRadius: 24, overflow: 'hidden', backgroundColor: ui.background },
  shrink: { flexShrink: 1 },
  whole: { width: '100%' },
  push: { marginRight: 'auto' },
  bold: { fontWeight: '700' },

  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 20, paddingTop: 22, paddingHorizontal: 28, paddingBottom: 12 },
  headNarrow: { gap: 8, paddingVertical: 14, paddingHorizontal: 12 },
  sum: { maxWidth: '100%', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 16 },
  sumCompact: { columnGap: 8, marginTop: 3, marginBottom: 6 },
  sumNext: { paddingLeft: 16, borderLeftWidth: 1, borderLeftColor: map.sumRule },
  sumNextCompact: { paddingLeft: 8 },
  sumName: { fontSize: 15, lineHeight: 20, fontWeight: '500', marginRight: 7, color: map.sum },
  sumNameCompact: { fontSize: 12, lineHeight: 16, marginRight: 3 },
  sumValue: { fontSize: 26, lineHeight: 31, color: map.sumInk },
  sumValueCompact: { fontSize: 19, lineHeight: 23 },
  sumVacant: { color: map.vacant },
  occupancy: { fontSize: 13, lineHeight: 19, color: map.occupancy },
  occupancyNarrow: { fontSize: 12, lineHeight: 18 },
  occupancyValue: { fontSize: 18, lineHeight: 27, color: map.occupancyValue },
  occupancyValueNarrow: { fontSize: 16, lineHeight: 24 },

  filters: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: map.filterRule },
  filter: { flexGrow: 1, minHeight: TOUCH, justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 5, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  filterCompact: { paddingVertical: 6, paddingHorizontal: 3 },
  filterOn: { borderBottomColor: map.filterLine },
  filterText: { fontSize: 14, lineHeight: 21, fontWeight: '600', textAlign: 'center', color: map.filterOff },
  filterTextCompact: { fontSize: 12, lineHeight: 18 },
  filterTextOn: { color: map.filterOn },

  summary: { minHeight: TOUCH, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 20, paddingHorizontal: 28, borderTopWidth: 1, borderTopColor: map.rule },
  summaryNarrow: { paddingVertical: 16, paddingHorizontal: 12 },
  summaryText: { fontSize: 14, lineHeight: 21, color: map.toggle },
  summaryTextNarrow: { fontSize: 12, lineHeight: 18 },
  more: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  moreText: { fontWeight: '600', color: map.toggleMore },
  turned: { transform: [{ rotate: '90deg' }] },

  panel: { borderTopWidth: 1, borderTopColor: map.rule },
});
