// 요청 목록 — 제목 · 바로가기 셋 · 종류 탭 · 전체/내 요청 · 필터 · 묶음 · 줄. 모양 · 순서 · 글자는 웹 목록(`/mobile/requests`)과 같다.
// 거르기 · 묶기는 view.ts, 글자 · 차례 · 권한은 서버 값 그대로. 새로 쓰기 · 리넨 · 배송 달력 · 보관 내역은 웹 화면으로 이어진다.
import { CalendarDays, ChevronDown, Package, ShoppingBag, ShoppingCart, Trash2, Wrench, type LucideIcon } from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import type { AppRequestKind, AppRequestRow } from '../../core/contract';
import {
  REQUEST_DELIVERY_CALENDAR_HREF,
  REQUEST_LOST_DISPOSED_HREF,
  REQUEST_LOST_RETURNED_HREF,
  REQUEST_NEW_LOST_HREF,
  REQUEST_NEW_MAINTENANCE_HREF,
  REQUEST_NEW_ORDER_HREF,
  requestKey,
  type RequestFilter,
  type RequestRef,
  type RequestTab,
} from '../../core/requests';
import { Separator, Unread } from '../../cleaning/ui/parts';
import type { Copy, RequestsCopy } from '../../i18n/copy';
import { Notice } from '../../messages/ui/common';
import { AppText } from '../../ui/AppText';
import { Button } from '../../ui/Button';
import { Press, useReducedMotion } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { req, toneBold, toneDot, toneDotColor, toneInk } from '../look';
import type { RequestsState } from '../store';
import { filterCount, requestsView, tabFadeShown, tabScrollTarget } from '../view';
import { useWebDelete } from '../webDelete';

const KIND_ICON: Record<AppRequestKind, LucideIcon> = { maintenance: Wrench, lost: Package, order: ShoppingCart };
const REF_KIND: Record<AppRequestKind, RequestRef['kind']> = { maintenance: 'maintenance', lost: 'lost-found', order: 'orders' };
const TABS: readonly RequestTab[] = ['all', 'maintenance', 'lost', 'orders'];
/** 줄의 글자가 시작하는 자리(안쪽 4 + 아이콘 칸 28 + 간격 12) — 구분선도 여기서 시작한다. 웹 `.rqw-row` 와 같다. */
const TEXT_START = 44;
/** 탭 줄 오른쪽 끝 흐림의 폭. */
const FADE = 32;

export const refOfRow = (row: Pick<AppRequestRow, 'kind' | 'id'>): RequestRef => ({ kind: REF_KIND[row.kind], id: row.id });

type Props = {
  state: RequestsState;
  filter: RequestFilter;
  onFilter: (next: RequestFilter) => void;
  onFilterSheet: () => void;
  c: RequestsCopy;
  t: Copy;
  /** 폰 머리(없으면 null) — 제목이 스크롤로 사라지면 작은 제목을 띄운다. */
  bar: ((compact: { text: string; shown: boolean }) => ReactNode) | null;
  side: number;
  top: number;
  bottom: number;
  /** 두 칸에서 열려 있는 줄 — 옅은 배경만 깐다. */
  picked: string | null;
  linenHref: string | null;
  scrollsToTop: boolean;
  attach: (node: ComponentRef<typeof ScrollView> | null) => void;
  pulling: boolean;
  onPull: () => void;
  onRetry: () => void;
  onOpen: (ref: RequestRef) => void;
  onOpenHref: (href: string) => void;
};

export function ListPane({ state, filter, onFilter, onFilterSheet, c, t, bar, side, top, bottom, picked, linenHref, scrollsToTop, attach, pulling, onPull, onRetry, onOpen, onOpenHref }: Props) {
  const { data } = state;
  const titleEnd = useRef(0);
  const [titleGone, setTitleGone] = useState(false);
  const blocked =
    state.phase === 'denied'
      ? { title: t.roomsDeniedTitle, body: null }
      : data
        ? null
        : state.phase === 'offline'
          ? { title: t.networkTitle, body: t.errNetwork }
          : state.phase === 'maintenance'
            ? { title: t.pauseTitle, body: t.pauseBody }
            : state.phase === 'error'
              ? { title: t.errorTitle, body: t.errorBody }
              : null;
  // 줄이 많은 목록 — 스크롤(작은 제목 띄우기)마다 다시 거르고 다시 그리지 않는다.
  const view = useMemo(() => (data ? requestsView(data, filter) : null), [data, filter]);
  const filters = filterCount(filter);
  const reduced = useReducedMotion();
  const onDelete = useWebDelete(t, onOpenHref);

  // 탭 줄 — 넘치면 오른쪽 끝을 흐리고, 고른 탭이 가려지면 보이는 자리로 민다(웹과 같다).
  const tabsRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const tabBox = useRef({ view: 0, content: 0, x: 0 });
  const tabSpots = useRef<Partial<Record<RequestTab, { x: number; width: number }>>>({});
  const [fade, setFade] = useState(false);
  const measureTabs = useCallback(() => setFade(tabFadeShown(tabBox.current.view, tabBox.current.content, tabBox.current.x)), []);
  useEffect(() => {
    const spot = tabSpots.current[filter.tab];
    if (!spot) return;
    const x = tabScrollTarget(spot, tabBox.current.view, tabBox.current.x, side);
    if (x !== null) tabsRef.current?.scrollTo({ x, animated: !reduced });
  }, [filter.tab, side, reduced]);
  const failedName: Record<AppRequestKind, string> | null = data ? { maintenance: data.labels.tabs.maintenance, lost: data.labels.tabs.lost, order: data.labels.tabs.orders } : null;

  return (
    <View testID="requests-screen" style={styles.root}>
      {bar ? bar({ text: c.title, shown: titleGone && !blocked }) : null}
      <ScrollView
        ref={attach}
        scrollsToTop={scrollsToTop}
        showsVerticalScrollIndicator={false}
        onScroll={({ nativeEvent: { contentOffset } }) => setTitleGone(titleEnd.current > 0 && contentOffset.y > titleEnd.current)}
        scrollEventThrottle={32}
        contentContainerStyle={[styles.content, { paddingTop: top, paddingHorizontal: side, paddingBottom: bottom }]}
        refreshControl={data ? <RefreshControl refreshing={pulling && state.refreshing} onRefresh={onPull} tintColor={ui.primary} colors={[ui.primary]} /> : undefined}
      >
        <View style={styles.column}>
          {blocked ? (
            <View testID={state.phase === 'denied' ? 'requests-denied' : 'requests-failed'} style={styles.problem}>
              <AppText accessibilityRole="header" style={styles.problemTitle}>
                {blocked.title.replace(/\n/g, ' ')}
              </AppText>
              {blocked.body ? <AppText style={styles.problemBody}>{blocked.body}</AppText> : null}
              <Button label={t.retry} onPress={onRetry} busy={state.refreshing} />
            </View>
          ) : (
            <>
              <View
                style={styles.titles}
                onLayout={({ nativeEvent: { layout: box } }) => {
                  titleEnd.current = top + box.y + 41;
                }}
              >
                <AppText accessibilityRole="header" style={styles.title}>
                  {c.title}
                </AppText>
                <AppText style={styles.sub}>{c.sub}</AppText>
                <View style={styles.tiles}>
                  <Tile testID="requests-new-lost" icon={ShoppingBag} label={c.newLost} onPress={() => onOpenHref(REQUEST_NEW_LOST_HREF)} />
                  <Tile testID="requests-new-maintenance" icon={Wrench} label={c.newMaintenance} onPress={() => onOpenHref(REQUEST_NEW_MAINTENANCE_HREF)} />
                  <Tile testID="requests-new-order" icon={ShoppingCart} label={c.newOrder} onPress={() => onOpenHref(REQUEST_NEW_ORDER_HREF)} />
                </View>
              </View>
              {!data || !view ? (
                <View testID="requests-loading" accessible accessibilityRole="progressbar" accessibilityLabel={t.loading} style={styles.bones}>
                  <View style={[styles.bone, styles.boneWide]} />
                  <View style={styles.bone} />
                  <View style={[styles.bone, styles.boneShort]} />
                  <View style={styles.bone} />
                </View>
              ) : (
                <View>
                  {/* 상태 줄 누르기는 아래 목록만 받는다. */}
                  <View style={{ marginHorizontal: -side }}>
                  <ScrollView
                    ref={tabsRef}
                    horizontal
                    scrollsToTop={false}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={[styles.tabs, { paddingHorizontal: side }]}
                    accessibilityRole="tablist"
                    scrollEventThrottle={32}
                    onLayout={({ nativeEvent }) => {
                      tabBox.current.view = nativeEvent.layout.width;
                      measureTabs();
                    }}
                    onContentSizeChange={(width) => {
                      tabBox.current.content = width;
                      measureTabs();
                    }}
                    onScroll={({ nativeEvent }) => {
                      tabBox.current.x = nativeEvent.contentOffset.x;
                      measureTabs();
                    }}
                  >
                    {TABS.map((tab) => {
                      const on = tab === filter.tab;
                      return (
                        <Press key={tab} testID={`requests-tab-${tab}`} onPress={() => onFilter({ ...filter, tab })} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${data.labels.tabs[tab]}, ${view.counts[tab]}`}
                          onLayout={({ nativeEvent }) => {
                            tabSpots.current[tab] = { x: nativeEvent.layout.x, width: nativeEvent.layout.width };
                          }}
                          contentStyle={[styles.tab, on && styles.tabOn]}
                        >
                          <AppText style={[styles.tabText, on && styles.tabTextOn]}>{data.labels.tabs[tab]}</AppText>
                          <AppText style={[styles.tabCount, on && styles.tabCountOn]}>
                            {view.counts[tab]}
                          </AppText>
                        </Press>
                      );
                    })}
                    {linenHref ? (
                      <Press testID="requests-linen" onPress={() => onOpenHref(linenHref)} accessibilityRole="link" contentStyle={styles.tab}>
                        <AppText style={styles.linen}>{c.linen}</AppText>
                      </Press>
                    ) : null}
                  </ScrollView>
                  {fade ? (
                    <Svg pointerEvents="none" width={FADE} height={44} style={styles.fade}>
                      <Defs>
                        <LinearGradient id="requests-tab-fade" x1="0" y1="0" x2="1" y2="0">
                          <Stop offset="0" stopColor={ui.background} stopOpacity={0} />
                          <Stop offset="1" stopColor={ui.background} stopOpacity={1} />
                        </LinearGradient>
                      </Defs>
                      <Rect width={FADE} height={44} fill="url(#requests-tab-fade)" />
                    </Svg>
                  ) : null}
                  </View>
                  <View style={styles.bar}>
                    <View style={styles.scope} accessibilityRole="radiogroup" accessibilityLabel={c.scopeGroup}>
                      {(['all', 'mine'] as const).map((scope) => {
                        const on = scope === filter.scope;
                        return (
                          <Press key={scope} testID={`requests-scope-${scope}`} onPress={() => onFilter({ ...filter, scope })} accessibilityRole="radio" accessibilityState={{ checked: on }} hitSlop={6} contentStyle={styles.scopeBox}>
                            <AppText style={[styles.scopeText, on && styles.scopeTextOn]}>{scope === 'all' ? c.all : c.mine}</AppText>
                          </Press>
                        );
                      })}
                    </View>
                    <View style={styles.barEnd}>
                      {filter.tab === 'orders' ? (
                        <Press testID="requests-delivery-calendar" onPress={() => onOpenHref(REQUEST_DELIVERY_CALENDAR_HREF)} accessibilityRole="button" accessibilityLabel={c.deliveryCalendar} contentStyle={styles.calendar}>
                          <CalendarDays size={18} color={req.pickedInk} strokeWidth={2} />
                        </Press>
                      ) : null}
                      <Press testID="requests-filter-open" onPress={onFilterSheet} accessibilityRole="button" accessibilityLabel={filters > 0 ? `${c.filter}, ${filters}` : c.filter} hitSlop={6} contentStyle={styles.filter}>
                        <AppText style={[styles.filterText, filters > 0 && styles.filterTextOn]}>{c.filter}</AppText>
                        {filters > 1 ? (
                          <View style={styles.filterBadge}>
                            <AppText style={styles.filterBadgeText}>
                              {filters}
                            </AppText>
                          </View>
                        ) : null}
                        <ChevronDown size={14} color={req.faint} strokeWidth={2} />
                      </Press>
                    </View>
                  </View>
                  {filter.tab === 'lost' ? (
                    <View style={styles.history}>
                      <Press testID="requests-lost-returned" onPress={() => onOpenHref(REQUEST_LOST_RETURNED_HREF)} accessibilityRole="link" accessibilityLabel={c.returned} contentStyle={styles.historyLink}>
                        <AppText style={styles.historyText}>{`${c.returned} ›`}</AppText>
                      </Press>
                      <Press testID="requests-lost-disposed" onPress={() => onOpenHref(REQUEST_LOST_DISPOSED_HREF)} accessibilityRole="link" accessibilityLabel={c.disposed} contentStyle={styles.historyLink}>
                        <AppText style={styles.historyText}>{`${c.disposed} ›`}</AppText>
                      </Press>
                    </View>
                  ) : null}
                  <View style={styles.notes}>
                    {state.stale ? (
                      <Notice text={t.roomsNotFresh}>
                        <AppText testID="requests-not-fresh" style={styles.note}>
                          {t.roomsNotFresh}
                        </AppText>
                      </Notice>
                    ) : null}
                    {view.failed.map((kind) => (
                      // 못 읽은 구역을 「없음」으로 그리지 않는다.
                      <Unread key={kind} testID={`requests-${kind}-error`} title={`${failedName?.[kind] ?? ''} · ${t.requestsFailedTitle}`} retry={t.retry} onRetry={onRetry} busy={state.refreshing} />
                    ))}
                    {view.truncated ? (
                      <AppText testID="requests-truncated" style={styles.note}>
                        {t.requestsTruncated}
                      </AppText>
                    ) : null}
                  </View>
                  {view.groups.length === 0 && view.failed.length === 0 ? (
                    <AppText testID="requests-empty" style={styles.empty}>
                      {c.empty}
                    </AppText>
                  ) : null}
                  {view.groups.map((group) => (
                    <View key={group.key} testID={`requests-group-${group.key}`}>
                      <View style={styles.groupHead}>
                        <AppText accessibilityRole="header" style={styles.groupTitle}>
                          {group.label}
                        </AppText>
                        <AppText style={styles.groupCount}>
                          {group.rows.length}
                        </AppText>
                      </View>
                      {group.rows.map((row, index) => (
                        <View key={`${row.kind}:${row.id}`}>
                          {index > 0 ? <Separator inset={TEXT_START} /> : null}
                          <Row row={row} meta={filter.tab === 'orders' ? row.tabMeta : row.meta} side={side} picked={picked === requestKey(refOfRow(row))} onOpen={onOpen} onDelete={onDelete} deleteLabel={t.requestsDeleteWebTitle} />
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
              )}
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function Tile({ icon: Icon, label, onPress, testID }: { icon: LucideIcon; label: string; onPress: () => void; testID: string }) {
  return (
    <Press testID={testID} style={styles.tileSlot} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} contentStyle={styles.tile}>
      <Icon size={17} color={ui.primary} strokeWidth={2} />
      <AppText style={styles.tileText}>{label}</AppText>
    </Press>
  );
}

type RowProps = { row: AppRequestRow; meta: readonly string[]; side: number; picked: boolean; onOpen: (ref: RequestRef) => void; onDelete: (kind: RequestRef['kind']) => void; deleteLabel: string };

/** 목록 한 줄 — 받은 값이 같으면 다시 그리지 않는다(줄 · 핸들러는 고정된 참조로 온다). */
const Row = memo(function Row({ row, meta, side, picked, onOpen, onDelete, deleteLabel }: RowProps) {
  const Icon = KIND_ICON[row.kind];
  const dot = toneDot[row.tone];
  return (
    // 눌림 · 고름 배경은 화면 여백까지 깐다(글자 자리는 그대로).
    <View style={[styles.rowWrap, { marginHorizontal: -side, paddingRight: row.canDelete ? side - 7 : 0 }, picked && styles.rowPicked]}>
      <Press
        testID="requests-row"
        scaleTo={0.99}
        onPress={() => onOpen(refOfRow(row))}
        accessibilityRole="button"
        accessibilityState={{ selected: picked }}
        accessibilityLabel={[row.title, row.urgentLabel, ...meta, row.statusLabel, row.dateLabel].filter(Boolean).join(', ')}
        style={styles.rowMain}
        contentStyle={[styles.row, { paddingLeft: side + 4, paddingRight: row.canDelete ? 4 : side + 4 }]}
        pressedStyle={picked ? undefined : styles.rowPressed}
      >
        <View style={styles.rowIcon}>
          <Icon size={19} color={ui.muted} strokeWidth={1.7} />
        </View>
        <View style={styles.rowText}>
          <AppText numberOfLines={1} style={styles.rowTitle}>
            {row.title}
            {row.urgentLabel ? <AppText style={styles.rowUrgent}>{`  ${row.urgentLabel}`}</AppText> : null}
          </AppText>
          {meta.length > 0 ? (
            <AppText numberOfLines={1} style={styles.rowMeta}>
              {meta.join(' · ')}
            </AppText>
          ) : null}
        </View>
        <View style={styles.rowEnd}>
          {row.statusLabel ? (
            <View style={styles.status}>
              {dot === 'none' ? null : <View style={[styles.dot, dot === 'ring' ? { borderWidth: 1.5, borderColor: toneDotColor[row.tone] } : { backgroundColor: toneDotColor[row.tone] }]} />}
              <AppText style={[styles.statusText, { color: toneInk[row.tone] }, toneBold[row.tone] && styles.statusBold]}>{row.statusLabel}</AppText>
            </View>
          ) : null}
          {row.dateLabel ? <AppText style={styles.rowDate}>{row.dateLabel}</AppText> : null}
        </View>
      </Press>
      {row.canDelete ? (
        // 서버가 지울 수 있다고 한 줄만. 삭제는 웹 목록에서 — 누르면 알림창이 먼저 알린다.
        <Press testID="requests-row-delete" onPress={() => onDelete(REF_KIND[row.kind])} accessibilityRole="button" accessibilityLabel={`${row.title}, ${deleteLabel}`} contentStyle={styles.rowDelete} pressedStyle={styles.rowDeletePressed}>
          <Trash2 size={15} color={req.faint} strokeWidth={2} />
        </Press>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  content: { flexGrow: 1 },
  column: { width: '100%', maxWidth: 760, alignSelf: 'center' },
  problem: { gap: 12, paddingTop: 24 },
  problemTitle: { fontSize: 22, lineHeight: 28, fontWeight: '600', color: ui.ink },
  problemBody: { fontSize: 15, lineHeight: 22, color: ui.muted },
  titles: { gap: 4, marginTop: 2, marginBottom: 12 },
  title: { fontSize: 34, lineHeight: 41, fontWeight: '600', letterSpacing: -0.68, color: ui.ink },
  sub: { fontSize: 15, lineHeight: 21, color: ui.muted },
  tiles: { flexDirection: 'row', gap: 8, paddingTop: 10 },
  tileSlot: { flex: 1 },
  tile: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 12, backgroundColor: req.tile },
  tileText: { flexShrink: 1, fontSize: 14, lineHeight: 17, fontWeight: '500', color: ui.ink },
  bones: { gap: 20, paddingTop: 8 },
  bone: { height: 10, borderRadius: 5, backgroundColor: req.track },
  boneWide: { height: 28, width: '60%' },
  boneShort: { width: '45%' },
  tabs: { gap: 20, alignItems: 'flex-end' },
  fade: { position: 'absolute', right: 0, top: 0 },
  tab: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 4, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: ui.ink },
  tabText: { fontSize: 15, lineHeight: 20, color: ui.muted },
  tabTextOn: { fontWeight: '600', color: ui.ink },
  tabCount: { fontSize: 15, lineHeight: 20, color: ui.muted, fontVariant: ['tabular-nums'] },
  tabCountOn: { fontWeight: '600', color: ui.primary },
  linen: { fontSize: 15, lineHeight: 20, color: ui.muted },
  bar: { minHeight: 44, marginTop: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  scope: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  scopeBox: { minHeight: 44, justifyContent: 'center' },
  scopeText: { fontSize: 15, lineHeight: 20, color: ui.muted },
  scopeTextOn: { fontWeight: '600', color: ui.ink },
  barEnd: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  calendar: { width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: req.picked },
  filter: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 4 },
  filterText: { fontSize: 15, lineHeight: 20, color: ui.muted },
  filterTextOn: { fontWeight: '600', color: req.pickedInk },
  filterBadge: { minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: ui.primary },
  filterBadgeText: { fontSize: 11, lineHeight: 14, fontWeight: '600', color: '#ffffff' },
  history: { flexDirection: 'row', gap: 16, marginTop: 12 },
  historyLink: { minHeight: 44, justifyContent: 'center' },
  historyText: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: ui.muted },
  notes: { gap: 10 },
  note: { fontSize: 13, lineHeight: 18, color: ui.muted },
  empty: { paddingVertical: 28, textAlign: 'center', fontSize: 15, lineHeight: 21, color: ui.muted },
  groupHead: { minHeight: 44, marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 6 },
  groupTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: -0.17, color: ui.ink },
  groupCount: { fontSize: 15, lineHeight: 22, fontWeight: '500', color: ui.muted },
  rowWrap: { flexDirection: 'row', alignItems: 'center' },
  rowMain: { flex: 1 },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  rowDelete: { width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  rowDeletePressed: { backgroundColor: ui.pressFill },
  rowPressed: { backgroundColor: '#faf9fc' },
  rowPicked: { backgroundColor: req.picked },
  rowIcon: { width: 28, alignItems: 'center' },
  rowText: { flex: 1, gap: 3 },
  rowTitle: { fontSize: 16, lineHeight: 22, fontWeight: '500', color: ui.ink },
  rowUrgent: { fontSize: 13, lineHeight: 22, fontWeight: '500', color: req.urgent },
  rowMeta: { fontSize: 13, lineHeight: 18, color: ui.muted },
  rowEnd: { alignItems: 'flex-end', gap: 4, maxWidth: '40%' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontSize: 13, lineHeight: 18 },
  statusBold: { fontWeight: '600' },
  rowDate: { fontSize: 13, lineHeight: 18, color: ui.muted, fontVariant: ['tabular-nums'] },
});
