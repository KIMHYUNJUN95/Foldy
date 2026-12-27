// 대화 목록 — 제목 · 찾기 · 상태/건물/채널 고르기 · 줄. 웹 `/mobile/messages` 목록과 같은 모양 · 같은 말.
import { FlashList, type FlashListRef, type ListRenderItem } from '@shopify/flash-list';
import { Bell, ChevronDown, Search, X } from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useState, type RefObject } from 'react';
import { ActivityIndicator, RefreshControl, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { GUEST_CHANNEL_FILTERS, GUEST_MESSAGES_LIMITS, type AppGuestConversationRow } from '../../core/contract';
import { fill, navLabel, type Copy, type GuestCopy, type Locale } from '../../i18n/copy';
import { Badge } from '../../shell/Badge';
import { Hamburger } from '../../shell/Hamburger';
import { AppText, AppTextInput } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { MAX_FONT_SCALE, ui } from '../../ui/tokens';
import { bookingStateLabel, channelDot, channelFilterLabel, channelName, lastLineText, outboxAlertText, searchHitText, waitBadge } from '../format';
import { sideGap } from '../layout';
import { emptyKind, liveRowState, statusIncludesDone, type InboxFilter } from '../model';
import type { PlaceNamer } from '../places';
import type { MessagesState, MessagesStore, SearchResult } from '../store';

import { COLUMN_MAX, Empty, gm, MenuSheet, Notice } from './common';
import { StallNotice } from './StallNotice';

export type InboxItem = { row: AppGuestConversationRow; match: SearchResult['match'] | null };

/** 목록에서 보던 자리 — 맨 위에 걸친 줄과, 그 줄의 윗선에서 내려온 만큼. */
type RowPlace = { id: string; into: number };
export type ListPlace = { read: () => RowPlace | null; write: (place: RowPlace | null) => void };

export function createListPlace(): ListPlace {
  let held: RowPlace | null = null;
  return {
    read: () => held,
    write: (place) => {
      held = place;
    },
  };
}

type Props = {
  listRef: RefObject<FlashListRef<InboxItem> | null>;
  /** 목록 칸이 새로 만들어져도(폭이 바뀌어 옆 칸으로 옮길 때 등) 보던 자리에서 시작한다. */
  place: ListPlace;
  scrollsToTop: boolean;
  store: MessagesStore;
  state: MessagesState;
  copy: GuestCopy;
  t: Copy;
  locale: Locale;
  now: Date;
  /** 태블릿 — 왼쪽 목록 칸. 고른 줄에 옅은 배경을 준다. */
  split: boolean;
  /** 폰 — 위에 메뉴 단추를 둔다(폴드 · 태블릿은 레일 · 사이드바에 있다). */
  showMenu: boolean;
  selectedId: string | null;
  bottomInset: number;
  /** 건물 · 방 이름을 그릴 때만 이 사람 언어로 바꾼다. 거르기로 보내는 값은 기준 이름 그대로다. */
  namer: PlaceNamer;
  /** 폰 머리의 알림 숫자 · 내 이름 첫 글자(웹 화면이 알려 준 값 — 앱이 세지 않는다). */
  notifications: number;
  initial: string;
  /** 「메시지 | 피드백」 탭 줄 — 서버가 둘 이상 줄 때만. */
  tabs: readonly { id: string; label: string }[];
  onTab: (id: string) => void;
  onNotifications: () => void;
  onAccount: () => void;
  onOpen: (id: string) => void;
  onMenu: () => void;
};

type Picker = 'status' | 'building' | 'channel' | null;

export function InboxPane({
  listRef,
  place,
  scrollsToTop,
  store,
  state,
  copy,
  t,
  locale,
  now,
  split,
  showMenu,
  selectedId,
  bottomInset,
  namer,
  notifications,
  initial,
  tabs,
  onTab,
  onNotifications,
  onAccount,
  onOpen,
  onMenu,
}: Props) {
  const { width } = useWindowDimensions();
  const side = sideGap({ width, pane: split ? 'list' : null });
  const [picker, setPicker] = useState<Picker>(null);
  const { filter, list, search } = state;
  const searching = search.active !== null;

  const items = useMemo<InboxItem[]>(
    () => (searching ? search.results.map(({ row, match }) => ({ row, match })) : (list?.rows ?? []).map((row) => ({ row, match: null }))),
    [searching, search.results, list],
  );

  // 처음 한 번만 정한다 — 그 뒤에는 스크롤이 주인이다.
  const [start] = useState(() => {
    const was = place.read();
    const index = was ? items.findIndex((item) => item.row.id === was.id) : -1;
    return was && index >= 0 ? { index, params: { viewOffset: was.into } } : null;
  });
  // 그 줄이 없어 맨 위에서 시작했으면 옛 자리를 잊는다.
  useEffect(() => {
    if (!start) place.write(null);
  }, [place, start]);
  const keepPlace = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const at = listRef.current;
      const y = event.nativeEvent.contentOffset.y;
      const index = y > 0 ? (at?.computeVisibleIndices().startIndex ?? -1) : -1;
      const row = items[index];
      const layout = row ? at?.getLayout(index) : undefined;
      place.write(at && row && layout ? { id: row.row.id, into: y - at.getFirstItemOffset() - layout.y } : null);
    },
    [items, listRef, place],
  );

  const renderItem = useCallback<ListRenderItem<InboxItem>>(
    ({ item, index }) => (
      <ConversationRow
        item={item}
        copy={copy}
        locale={locale}
        now={now}
        namer={namer}
        side={side}
        selected={split && item.row.id === selectedId}
        // 고른 줄의 위아래 구분선은 감춘다(웹과 같다).
        separator={index > 0 && !(split && (item.row.id === selectedId || items[index - 1]?.row.id === selectedId))}
        onOpen={onOpen}
      />
    ),
    [copy, locale, now, namer, split, side, selectedId, items, onOpen],
  );

  const statusLabel =
    filter.status === 'awaiting'
      ? list
        ? fill(copy.filterAwaitingCount, { n: list.awaitingCount })
        : copy.filterAwaiting
      : filter.status === 'snoozed'
        ? copy.filterSnoozed
        : filter.status === 'done'
          ? copy.filterDone
          : copy.filterAll;

  const tooShort = search.query.trim().length > 0 && !searching;
  const blocked = state.listPhase === 'denied' || state.listPhase === 'maintenance';

  const header = (
    <View style={[styles.head, { maxWidth: COLUMN_MAX + side * 2, paddingHorizontal: side, paddingTop: showMenu ? 20 : 24 }]}>
      <View>
        <AppText accessibilityRole="header" style={styles.title}>
          {navLabel(locale, 'messages') || copy.title}
        </AppText>
        {tabs.length > 1 ? (
          <View accessibilityRole="tablist" accessibilityLabel={navLabel(locale, 'messages') || copy.title} style={styles.tabs}>
            {tabs.map((tab) => {
              const on = tab.id === 'messages';
              return (
                <Press
                  key={tab.id}
                  onPress={on ? undefined : () => onTab(tab.id)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  style={styles.tabWrap}
                  contentStyle={[styles.tab, on && styles.tabOn]}
                  pressedStyle={on ? undefined : styles.pressed}
                >
                  <AppText numberOfLines={1} style={[styles.tabText, on && styles.tabTextOn]}>
                    {tab.label}
                  </AppText>
                </Press>
              );
            })}
          </View>
        ) : null}
      </View>
      {blocked ? null : (
        <>
          {/* 웹과 같이 찾기 칸 위. 찾는 중에도 그대로 둔다 — 사라지면 쓰던 찾기 칸이 위로 튄다. */}
          <StallNotice key={state.organizationId ?? 'none'} writer={store.writer} copy={copy} locale={locale} now={now} onChecked={() => void store.reload()} />
          <View style={styles.search}>
            <View style={styles.searchIcon} pointerEvents="none">
              <Search size={16} color={ui.muted} strokeWidth={2} />
            </View>
            <AppTextInput
              value={search.query}
              onChangeText={store.setSearch}
              placeholder={copy.searchPlaceholder}
              placeholderTextColor={ui.muted}
              accessibilityLabel={copy.searchLabel}
              maxLength={GUEST_MESSAGES_LIMITS.searchQueryMaxLength}
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              returnKeyType="search"
              // 검색어(손님 이름 · 전화번호일 수 있다)를 키보드 학습 · 자동 완성에 남기지 않는다.
              autoComplete="off"
              importantForAutofill="no"
              style={styles.searchInput}
            />
            {search.query.length > 0 ? (
              <Press onPress={() => store.setSearch('')} accessibilityRole="button" accessibilityLabel={copy.searchClear} style={styles.searchClear} contentStyle={styles.searchClearBox}>
                <X size={16} color={ui.muted} strokeWidth={2} />
              </Press>
            ) : null}
          </View>
          {tooShort ? <AppText style={styles.hint}>{copy.searchTooShort}</AppText> : null}
          <View style={styles.filters}>
            <FilterButton label={statusLabel} name={copy.filterStatus} strong onPress={() => setPicker('status')} />
            <FilterButton label={filter.building ? namer.building(filter.building) : copy.buildingAll} name={copy.filterBuilding} onPress={() => setPicker('building')} />
            <FilterButton label={channelFilterLabel(filter.channel, copy)} name={copy.filterChannel} onPress={() => setPicker('channel')} />
          </View>
          {state.stale && !searching ? (
            <Notice text={state.stale === 'offline' ? copy.offlineTitle : copy.loadFailed} style={styles.stale}>
              <AppText style={styles.staleText}>{state.stale === 'offline' ? copy.offlineTitle : copy.loadFailed}</AppText>
              <Press onPress={() => void store.reload()} accessibilityRole="button" contentStyle={styles.action}>
                <AppText style={styles.staleAction}>{copy.retryLoad}</AppText>
              </Press>
            </Notice>
          ) : null}
          {searching ? <SearchStatus search={search} copy={copy} onRetry={store.retrySearch} /> : null}
        </>
      )}
    </View>
  );

  const empty = searching ? (
    search.phase === 'ready' ? (
      <Empty title={copy.searchEmptyTitle} body={copy.searchEmptyBody} />
    ) : null
  ) : state.listPhase === 'denied' ? (
    <Empty title={copy.forbidden} />
  ) : state.listPhase === 'maintenance' ? (
    <Empty title={t.pauseTitle} body={t.pauseBody} action={{ label: t.retry, onPress: () => void store.reload() }} />
  ) : state.listPhase === 'offline' ? (
    <Empty title={copy.offlineTitle} body={copy.offlineBody} action={{ label: copy.retryLoad, onPress: () => void store.reload() }} />
  ) : state.listPhase === 'error' ? (
    <Empty title={copy.loadFailed} body={copy.loadFailedBody} action={{ label: copy.retryLoad, onPress: () => void store.reload() }} />
  ) : !list ? (
    <ListSkeleton label={copy.loading} side={side} />
  ) : emptyKind(filter) === 'awaiting' ? (
    <Empty title={copy.emptyAwaitingTitle} body={copy.emptyAwaitingBody} />
  ) : emptyKind(filter) === 'company' ? (
    <Empty title={t.emptyCompanyTitle} body={t.emptyCompanyBody} />
  ) : (
    <Empty title={copy.emptyOtherTitle} body={copy.emptyOtherBody} />
  );

  const paged = !searching && list !== null && list.rows.length > 0 && statusIncludesDone(filter.status);
  const footer = paged ? (
    <View style={styles.more}>
      {state.more === 'loading' ? (
        <View style={styles.moreRow}>
          <ActivityIndicator size="small" color={ui.muted} />
          <AppText style={styles.moreText}>{copy.listLoadingMore}</AppText>
        </View>
      ) : state.more === 'failed' ? (
        <View style={styles.moreRow}>
          <AppText style={styles.moreFailed}>{copy.listMoreFailed}</AppText>
          <Press onPress={() => void store.loadMore()} accessibilityRole="button" contentStyle={styles.moreButton}>
            <AppText style={styles.moreButtonText}>{copy.listLoadMore}</AppText>
          </Press>
        </View>
      ) : list.doneHasMore ? (
        <Press onPress={() => void store.loadMore()} accessibilityRole="button" contentStyle={styles.moreButton}>
          <AppText style={styles.moreButtonText}>{copy.listLoadMore}</AppText>
        </Press>
      ) : (
        <AppText style={styles.moreEnd}>{copy.listEnd}</AppText>
      )}
    </View>
  ) : null;

  const pick = (patch: Partial<InboxFilter>) => {
    setPicker(null);
    store.setFilter(patch);
  };

  return (
    <View style={[styles.root, split && styles.rootSplit]} accessibilityLabel={copy.listLabel}>
      {showMenu ? (
        <View style={styles.bar}>
          <Press onPress={onMenu} accessibilityRole="button" accessibilityLabel={t.menu} contentStyle={styles.barButton} pressedStyle={styles.pressed}>
            <Hamburger color={ui.ink} />
          </Press>
          {/* 알림 · 내 정보 — 웹 화면 머리와 같은 자리 · 모양. 누르면 앱의 웹 화면으로 연다. 레일 · 사이드바가 있으면 거기에 있다. */}
          <View style={styles.barActions}>
            <Press onPress={onNotifications} accessibilityRole="button" accessibilityLabel={notifications > 0 ? `${t.notifications}, ${notifications > 99 ? '99+' : notifications}` : t.notifications} contentStyle={styles.barAction}>
              <Bell color="#3a3746" size={21} />
              <Badge count={notifications} inset={9} />
            </Press>
            <Press onPress={onAccount} accessibilityRole="button" accessibilityLabel={t.account} contentStyle={styles.barAction}>
              <View style={styles.avatar}>
                <AppText maxFontSizeMultiplier={1.2} style={styles.avatarText}>
                  {initial}
                </AppText>
              </View>
            </Press>
          </View>
        </View>
      ) : null}
      <FlashList
        ref={listRef}
        scrollsToTop={scrollsToTop}
        initialScrollIndex={start?.index}
        initialScrollIndexParams={start?.params}
        onScroll={keepPlace}
        data={items}
        renderItem={renderItem}
        keyExtractor={keyOf}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={footer}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: 24 + bottomInset }}
        onEndReached={paged && list.doneHasMore && state.more === 'idle' ? () => void store.loadMore() : undefined}
        onEndReachedThreshold={0.6}
        refreshControl={
          blocked ? undefined : (
            <RefreshControl refreshing={state.refreshing} onRefresh={() => void store.reload()} tintColor={ui.primary} colors={[ui.primary]} />
          )
        }
      />
      <MenuSheet open={picker === 'status'} onClose={() => setPicker(null)} closeLabel={t.close} title={copy.filterStatus}>
        <Option label={list ? fill(copy.filterAwaitingCount, { n: list.awaitingCount }) : copy.filterAwaiting} on={filter.status === 'awaiting'} onPress={() => pick({ status: 'awaiting' })} />
        <Option label={copy.filterSnoozed} on={filter.status === 'snoozed'} onPress={() => pick({ status: 'snoozed' })} />
        <Option label={copy.filterDone} on={filter.status === 'done'} onPress={() => pick({ status: 'done' })} />
        <Option label={copy.filterAll} on={filter.status === 'all'} onPress={() => pick({ status: 'all' })} />
      </MenuSheet>
      <MenuSheet open={picker === 'building'} onClose={() => setPicker(null)} closeLabel={t.close} title={copy.filterBuilding}>
        <Option label={copy.buildingAll} on={filter.building === null} onPress={() => pick({ building: null })} />
        {(list?.buildings ?? []).map((name) => (
          <Option key={name} label={namer.building(name)} on={filter.building === name} onPress={() => pick({ building: name })} />
        ))}
      </MenuSheet>
      <MenuSheet open={picker === 'channel'} onClose={() => setPicker(null)} closeLabel={t.close} title={copy.filterChannel}>
        {GUEST_CHANNEL_FILTERS.map((value) => (
          <Option key={value} label={channelFilterLabel(value, copy)} on={filter.channel === value} onPress={() => pick({ channel: value })} />
        ))}
      </MenuSheet>
    </View>
  );
}

/** 줄 안쪽 좌우 여백 — 고른 줄의 옅은 배경이 글자보다 이만큼 넓다. */
const ROW_PAD = 8;

const keyOf = (item: InboxItem) => item.row.id;

function FilterButton({ label, name, strong, onPress }: { label: string; name: string; strong?: boolean; onPress: () => void }) {
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={`${name}: ${label}`} style={styles.filterWrap} contentStyle={styles.filter}>
      <AppText numberOfLines={1} style={[styles.filterText, strong && styles.filterStrong]}>
        {label}
      </AppText>
      <ChevronDown size={12} color={strong ? ui.ink : ui.muted} strokeWidth={2} />
    </Press>
  );
}

function Option({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} contentStyle={[styles.option, on && styles.optionOn]} pressedStyle={styles.pressed}>
      <AppText style={[styles.optionText, on && styles.optionTextOn]}>{label}</AppText>
    </Press>
  );
}

function SearchStatus({ search, copy, onRetry }: { search: MessagesState['search']; copy: GuestCopy; onRetry: () => void }) {
  if (search.phase === 'loading' && search.results.length === 0) return <AppText style={styles.status}>{copy.searchLoading}</AppText>;
  if (search.phase === 'error' || search.phase === 'offline') {
    return (
      <Notice text={search.phase === 'offline' ? copy.offlineTitle : copy.searchFailed} style={styles.statusRow}>
        <AppText style={styles.status}>{search.phase === 'offline' ? copy.offlineTitle : copy.searchFailed}</AppText>
        <Press onPress={onRetry} accessibilityRole="button" contentStyle={styles.action}>
          <AppText style={styles.staleAction}>{copy.retryLoad}</AppText>
        </Press>
      </Notice>
    );
  }
  return (
    <View style={styles.statusCol}>
      <View style={styles.statusRow}>
        <AppText style={styles.status}>{fill(copy.searchCount, { n: search.results.length })}</AppText>
        {search.truncated ? <AppText style={styles.status}>{copy.searchMore}</AppText> : null}
      </View>
      {search.bodyRecentOnly ? <AppText style={styles.status}>{copy.searchRecentOnly}</AppText> : null}
    </View>
  );
}

type RowProps = {
  item: InboxItem;
  copy: GuestCopy;
  locale: string;
  now: Date;
  namer: PlaceNamer;
  side: number;
  selected: boolean;
  separator: boolean;
  onOpen: (id: string) => void;
};

/**
 * 줄의 글자를 만든다. 시계(`now`)는 1분마다 바뀌지만 대부분의 줄은 글자가 그대로다 —
 * 여기서는 글자만 계산하고, 그리는 일은 글자가 바뀐 줄만(`RowView` 가 값으로 비교) 한다.
 */
function ConversationRow({ item, copy, locale, now, namer, side, selected, separator, onOpen }: RowProps) {
  const { row, match } = item;
  const badge = waitBadge(row, copy, locale, now);
  const alert = outboxAlertText(row, copy);
  return (
    <RowView
      id={row.id}
      name={row.guestName || copy.guestUnknown}
      badge={badge.text}
      badgeUrgent={badge.tone === 'urgent'}
      unread={liveRowState(row, now) === 'awaiting'}
      line={
        match?.snippet
          ? fill(match.snippet.direction === 'guest' ? copy.prefixGuest : copy.prefixReply, { text: match.snippet.text })
          : lastLineText(row, copy, now) || ' '
      }
      alert={alert?.text ?? null}
      alertUrgent={!!alert?.urgent}
      channel={channelName(row.channel, copy)}
      dot={channelDot(row.channel)}
      meta={[namer.place(row.propertyName, row.roomLabel), bookingStateLabel(row, copy, now)].filter(Boolean).join(' · ')}
      hit={match ? searchHitText(match.hits, copy) : null}
      side={side}
      selected={selected}
      separator={separator}
      onOpen={onOpen}
    />
  );
}

type RowViewProps = {
  id: string;
  name: string;
  badge: string;
  badgeUrgent: boolean;
  unread: boolean;
  line: string;
  alert: string | null;
  alertUrgent: boolean;
  channel: string;
  dot: string;
  meta: string;
  hit: string | null;
  side: number;
  selected: boolean;
  separator: boolean;
  onOpen: (id: string) => void;
};

const RowView = memo(function RowView(p: RowViewProps) {
  return (
    <View style={[styles.rowOuter, rowOuterGap(p.side)]}>
      <Press
        onPress={() => p.onOpen(p.id)}
        accessibilityRole="button"
        accessibilityState={{ selected: p.selected }}
        accessibilityLabel={[p.name, p.badge, p.line.trim(), p.alert, p.channel, p.meta, p.hit].filter(Boolean).join(', ')}
        scaleTo={0.985}
        contentStyle={[styles.row, p.selected && styles.rowOn]}
        pressedStyle={p.selected ? undefined : styles.pressed}
      >
        <View style={styles.rowTop}>
          <AppText numberOfLines={1} style={[styles.name, p.unread && styles.nameUnread]}>
            {p.name}
          </AppText>
          <AppText style={[styles.wait, p.badgeUrgent && styles.urgent]}>{p.badge}</AppText>
        </View>
        <AppText numberOfLines={1} style={[styles.line, p.unread && styles.lineUnread]}>
          {p.line}
        </AppText>
        <View style={styles.meta}>
          {p.alert ? <AppText style={[styles.alert, p.alertUrgent && styles.urgent]}>{p.alert}</AppText> : null}
          <View style={styles.place}>
            <View style={[styles.dot, { backgroundColor: p.dot }]} />
            <AppText numberOfLines={1} style={styles.metaText}>
              <AppText style={styles.channel}>{p.channel}</AppText>
              {p.meta ? ` · ${p.meta}` : ''}
            </AppText>
          </View>
        </View>
        {p.hit ? (
          <AppText numberOfLines={1} style={styles.hit}>
            {p.hit}
          </AppText>
        ) : null}
      </Press>
      {p.separator ? <View pointerEvents="none" style={[styles.separator, { left: p.side, right: p.side }]} /> : null}
    </View>
  );
});

/** 줄 바탕은 글자보다 8 바깥에서 시작한다(웹 `.gm-mrows` margin −8 · 줄 안 여백 8). */
const rowOuterGap = (side: number) => ({ maxWidth: COLUMN_MAX + side * 2, paddingHorizontal: side - ROW_PAD });

/** 처음 불러오는 동안 — 줄 자리만 잡아 둔다(전체 화면 로더를 쓰지 않는다). */
function ListSkeleton({ label, side }: { label: string; side: number }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={[styles.rowOuter, rowOuterGap(side)]}>
      {[0, 1, 2, 3, 4, 5].map((index) => (
        <View key={index} style={styles.skeleton}>
          <View style={[styles.bone, { width: index % 2 === 0 ? '38%' : '30%' }]} />
          <View style={[styles.bone, { width: index % 3 === 0 ? '82%' : '68%' }]} />
          <View style={[styles.bone, { width: '46%' }]} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  rootSplit: { backgroundColor: gm.pane },
  // 웹 셸 머리 · 자리 표시(web/PagePlaceholder)와 같은 자리 — 높이 64 안에서 위 8 부터 48 짜리 줄, 메뉴 단추는 왼쪽 16, 내 정보 동그라미는 오른쪽 22 에서 끝난다.
  bar: { height: 64, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 16, paddingRight: 17 },
  // 보이는 크기는 웹과 같은 38, 누르는 자리는 44(옆 단추와 겹치지 않게 간격을 줄였다).
  barActions: { flexDirection: 'row', alignItems: 'center' },
  barAction: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ede7fc' },
  avatarText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: '#5a30cf' },
  // 화면 탭 줄 — 웹 `section-tabs.css` 와 같다(평평한 줄, 고른 탭만 옅은 보라 배경). 누르는 자리는 44.
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10, marginBottom: 2 },
  tabWrap: { minHeight: 44, justifyContent: 'center' },
  tab: { minHeight: 36, borderRadius: 10, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: ui.activeFill },
  tabText: { fontSize: 15, lineHeight: 20, fontWeight: '500', color: ui.muted },
  tabTextOn: { fontWeight: '600', color: ui.active },
  barButton: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  head: { width: '100%', alignSelf: 'center', paddingBottom: 8, gap: 12 },
  title: { fontSize: 34, lineHeight: 41, fontWeight: '600', letterSpacing: -0.68, color: ui.ink },
  search: { justifyContent: 'center' },
  searchIcon: { position: 'absolute', left: 13, zIndex: 1 },
  searchInput: { minHeight: 44, borderRadius: 12, backgroundColor: gm.field, paddingLeft: 38, paddingRight: 44, paddingVertical: 8, fontSize: 16, color: ui.ink },
  searchClear: { position: 'absolute', right: 0 },
  searchClearBox: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  hint: { marginTop: -6, paddingLeft: 2, fontSize: 12, lineHeight: 18, color: ui.muted },
  filters: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 },
  filterWrap: { maxWidth: '100%' },
  filter: { minHeight: 44, minWidth: 44, flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 2 },
  action: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  filterText: { flexShrink: 1, fontSize: 13, lineHeight: 18, color: ui.muted },
  filterStrong: { color: ui.ink, fontWeight: '600' },
  stale: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderRadius: 12, backgroundColor: gm.fill, paddingHorizontal: 12 },
  staleText: { flex: 1, fontSize: 13, lineHeight: 18, color: ui.ink },
  staleAction: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: ui.active },
  statusCol: { gap: 4 },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 4 },
  status: { fontSize: 12, lineHeight: 17, color: ui.muted },
  rowOuter: { width: '100%', alignSelf: 'center' },
  // 공용 구분선 — 0.5px · #E4E3E9 · 글자 시작점에서.
  separator: { position: 'absolute', top: 0, height: StyleSheet.hairlineWidth, backgroundColor: ui.separator },
  row: { paddingVertical: 12, paddingHorizontal: ROW_PAD, borderRadius: 12, gap: 3 },
  rowOn: { backgroundColor: gm.select },
  pressed: { backgroundColor: ui.pressFill },
  rowTop: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  name: { flex: 1, fontSize: 14, lineHeight: 21, color: ui.ink },
  nameUnread: { fontWeight: '600' },
  wait: { fontSize: 12, lineHeight: 18, color: ui.muted, fontVariant: ['tabular-nums'] },
  urgent: { color: gm.urgent },
  line: { fontSize: 13, lineHeight: 19.5, color: ui.muted },
  lineUnread: { color: ui.ink },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  alert: { fontSize: 12, lineHeight: 18, fontWeight: '600', color: ui.muted },
  dot: { width: 7, height: 7, borderRadius: 4 },
  place: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: { flex: 1, fontSize: 12, lineHeight: 18, color: ui.muted },
  channel: { color: ui.ink },
  hit: { fontSize: 12, lineHeight: 18, color: ui.active },
  more: { minHeight: 56, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8 },
  moreRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 10 },
  moreText: { fontSize: 13, lineHeight: 18, color: ui.muted },
  moreFailed: { fontSize: 13, lineHeight: 18, color: gm.urgent },
  moreButton: { minHeight: 44, borderRadius: 22, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: gm.select },
  moreButtonText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: ui.active },
  moreEnd: { fontSize: 12, lineHeight: 17, color: ui.muted },
  option: { minHeight: 48, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, justifyContent: 'center', marginBottom: 2 },
  optionOn: { backgroundColor: ui.activeFill },
  optionText: { fontSize: 16, lineHeight: 22, color: ui.ink },
  optionTextOn: { fontWeight: '600', color: ui.active },
  skeleton: { paddingVertical: 14, paddingHorizontal: ROW_PAD, gap: 8 },
  bone: { height: 10, borderRadius: 5, backgroundColor: gm.field },
});
