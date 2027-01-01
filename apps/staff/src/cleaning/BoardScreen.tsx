// 「청소 현황」 — 오늘 청소할 방 전체와 담당. 배정 권한이 있는 사람만 연다(서버가 메뉴 줄로 정한다).
// 모양 · 문구 · 규칙은 웹(src/components/mobile/cleaning-board/*)과 같다. 무엇을 그릴지는 boardView.ts, 읽기 · 저장은 boardStore.ts.
// 폰 · 폴드는 줄을 누르면 시트, 태블릿은 오른쪽 칸에서 배정한다.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { leading, look } from '../attendance/look';
import { useServerTime } from '../attendance/ui/parts';
import { CLEANING_RECORDS_HREF, OLD_WORK_LIST_HREF } from '../core/cleaning';
import type { AppCleaningBoardPerson, AppCleaningBoardRow } from '../core/contract';
import { createScroller } from '../home/ui/scroller';
import { homeLayout } from '../home/view';
import { cleaningCopyFor, type Copy } from '../i18n/copy';
import { Notice } from '../messages/ui/common';
import { Toast, type ToastData } from '../messages/ui/Toast';
import { useSession } from '../session/SessionProvider';
import { haptic } from '../shell/haptic';
import type { NativeScreenProps } from '../shell/nativeScreens';
import { ScreenBar } from '../shell/ScreenBar';
import { AppText } from '../ui/AppText';
import { Button } from '../ui/Button';
import { useConfirm } from '../ui/confirm';
import { NativeSheet } from '../ui/NativeSheet';
import { TabRoot } from '../ui/NativeStack';
import { useReducedMotion } from '../ui/Press';
import { ui } from '../ui/tokens';
import type { BoardState, CleaningBoardStore, Seat } from './boardStore';
import { boardColumns, endText, groupBoard, needsClock, needsConfirm, warningOf, warningText, type BoardFilter, type Change, type SaveEnd } from './boardView';
import { brd, shf } from './look';
import { AssignPane, Building, Filters, Links, Summary, useAssign, type AssignProps, type RowHands } from './ui/boardParts';
import { Unread } from './ui/parts';

const PHONE_TOP = 20;
const SIDE = 20;
/** 탭 바 위로 솟은 「+」 단추의 높이. */
const PLUS_RISE = 16;
/** 목록 칸이 이만큼 넓으면 건물을 두 줄로 놓는다(웹 720 에서 좌우 여백을 뺀 값). */
/** 경과 시간을 다시 그리는 간격 — 웹과 같다. */
const everyHalfMinute = () => 30_000;

let toastSeq = 0;
const nextToastId = () => (toastSeq += 1);

const NO_ROWS: readonly AppCleaningBoardRow[] = [];
const NO_PEOPLE: readonly AppCleaningBoardPerson[] = [];

export function BoardScreen(props: NativeScreenProps) {
  const { cleaningBoard } = useSession();
  return cleaningBoard ? <Board {...props} store={cleaningBoard} /> : null;
}

function failureCopy(t: Copy, why: Exclude<BoardState['phase'], 'idle' | 'loading' | 'ready'>): { title: string; body: string } {
  if (why === 'denied') return { title: t.roomsDeniedTitle, body: t.boardDeniedBody };
  if (why === 'offline') return { title: t.networkTitle, body: t.errNetwork };
  if (why === 'maintenance') return { title: t.pauseTitle, body: t.pauseBody };
  return { title: t.errorTitle, body: t.errorBody };
}

function Board({ store, visible, mode, tabBar, onMenu, registerRetap, scrollsToTop, notifications, initial, onOpenHref, onNotifications, onAccount, yuraSpare }: NativeScreenProps & { store: CleaningBoardStore }) {
  const { t, locale } = useSession();
  const c = cleaningCopyFor(locale);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const layout = homeLayout(width, height);
  const phone = layout === 'phone';
  const tablet = layout === 'tablet';
  const reduced = useReducedMotion();
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const data = state.data;

  const [pulling, setPulling] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const [filter, setFilter] = useState<BoardFilter>('all');
  // 고른 방 — 날짜와 함께 든다. 날이 바뀌었거나 그 방이 목록에서 사라지면 고르지 않은 것이 된다.
  const [picked, setPicked] = useState<{ today: string; roomKey: string } | null>(null);
  const [listWidth, setListWidth] = useState(0);
  const titleEnd = useRef(0);
  const [titleGone, setTitleGone] = useState(false);
  const [scroller] = useState(createScroller);
  const attach = useCallback((node: ComponentRef<typeof ScrollView> | null) => scroller.attach(node), [scroller]);
  const clearToast = useCallback(() => setToast(null), []);
  const asking = useRef(false);

  useEffect(() => {
    store.shown(visible);
  }, [store, visible]);
  useEffect(() => () => store.shown(false), [store]);

  const retap = useRef(registerRetap);
  useEffect(() => {
    retap.current = registerRetap;
  });
  useEffect(() => {
    retap.current(() => scroller.toTop(!reduced));
    return () => retap.current(null);
  }, [reduced, scroller]);

  const board = data?.board ?? null;
  const rows = board?.status === 'ok' ? board.data.rows : NO_ROWS;
  const summary = board?.status === 'ok' ? board.data.summary : null;
  const peopleOk = data?.people.status === 'ok' || data?.people.status === 'empty';
  const people = data?.people.status === 'ok' ? data.people.data : NO_PEOPLE;
  const nowMs = useServerTime(store.serverNow, visible && needsClock(rows), everyHalfMinute);

  const pickedKey = picked && data && picked.today === data.today ? picked.roomKey : null;
  const row = pickedKey && peopleOk && state.unsettled !== pickedKey ? (rows.find((item) => item.roomKey === pickedKey && item.editable) ?? null) : null;
  // 시트는 내려가는 동안에도 마지막 방을 그린다.
  const [sheetRow, setSheetRow] = useState<AppCleaningBoardRow | null>(null);
  if (row && row !== sheetRow) setSheetRow(row);
  const confirm = useConfirm(row?.roomKey ?? null);

  const say = (text: string, action?: ToastData['action']) => setToast({ id: nextToastId(), text, action });
  const pull = () => {
    setPulling(true);
    void store.reload().finally(() => setPulling(false));
  };
  const retry = () => void store.reload();
  const close = () => setPicked(null);
  // 시트가 스스로 닫혔다(방이 잠김 · 목록에서 빠짐) — 고른 방도 비운다. 남겨 두면 나중에 혼자 다시 열린다.
  const closed = () => {
    setSheetRow(null);
    setPicked(null);
  };

  const undoOf = (end: Extract<SaveEnd, { kind: 'done' }>): ToastData['action'] => ({
    label: c.myUndo,
    testID: 'board-undo',
    onPress: () => {
      // 다른 방을 저장하는 중이다 — 말없이 버리지 않고, 끝난 뒤 다시 누를 수 있게 되돌리기를 다시 내놓는다.
      if (store.writing()) {
        say(t.boardSaving, undoOf(end));
        return;
      }
      void store.save({ roomKey: end.roomKey, add: end.removed, remove: end.added }).then((back) => settle(back, true));
    },
  });

  const settle = (end: SaveEnd, undoing: boolean) => {
    if (end.kind === 'dropped') return;
    if (end.kind !== 'done') {
      haptic('error');
      say(endText(end, c, t));
      // 결과를 모른다 — 그 방은 다시 읽을 때까지 잠기니 시트도 닫는다. 거절은 시트를 열어 둔다(고쳐서 다시).
      // 되돌리기의 결과면 닫지 않는다 — 그사이 연 다른 방일 수 있다(그 방이면 잠겨서 스스로 닫힌다).
      if (end.kind === 'unsure' && !undoing) close();
      return;
    }
    if (undoing) haptic('light');
    else haptic('success');
    say(endText(end, c, t), !undoing && end.canUndo ? undoOf(end) : undefined);
    // 되돌리기가 끝났을 때는 닫지 않는다 — 그사이 연 다른 방의 시트일 수 있다.
    if (!tablet && !undoing) close();
  };

  const save = async (target: AppCleaningBoardRow, change: Change) => {
    if (asking.current || store.writing()) return;
    asking.current = true;
    try {
      const warning = warningOf(target, change, people);
      if (needsConfirm(warning)) {
        const text = warningText(c, warning, target);
        if (!(await confirm({ title: text.title, body: text.body, confirmLabel: text.confirm, cancelLabel: c.overKeep }))) return;
      }
      const seat = (userId: string): Seat => ({ userId, name: people.find((person) => person.userId === userId)?.name ?? target.people.find((person) => person.userId === userId)?.name ?? '' });
      settle(await store.save({ roomKey: target.roomKey, add: change.add.map(seat), remove: change.remove.map(seat) }), false);
    } finally {
      asking.current = false;
    }
  };

  const failed = state.phase === 'denied' ? state.phase : !data && (state.phase === 'offline' || state.phase === 'maintenance' || state.phase === 'error') ? state.phase : null;
  const blocked = failed ? failureCopy(t, failed) : null;
  const groups = groupBoard(rows, filter);
  const twoColumns = boardColumns(listWidth, groups.length) === 2;
  const hands: RowHands = {
    c,
    t,
    nowMs,
    narrow: phone,
    pickedKey: tablet ? (row?.roomKey ?? null) : null,
    unsettledKey: state.unsettled,
    canEdit: peopleOk,
    onPick: (item) => data && setPicked({ today: data.today, roomKey: item.roomKey }),
  };
  const onSave: AssignProps['onSave'] = (item, change) => void save(item, change);
  const underToast = tabBar ? PLUS_RISE + 8 : 16 + insets.bottom;
  const side = phone ? SIDE : tablet ? 40 : 32;

  return (
    <TabRoot tabBar={tabBar}>
      <View testID="board-screen" style={styles.root}>
        {mode === 'tabs' ? (
          <ScreenBar t={t} notifications={notifications} initial={initial} compactTitle={{ text: c.boardTitle, shown: titleGone && !blocked }} onMenu={onMenu} onNotifications={onNotifications} onAccount={onAccount} />
        ) : null}
        <View style={styles.split}>
          <View style={styles.root}>
            <ScrollView
              ref={attach}
              scrollsToTop={scrollsToTop}
              showsVerticalScrollIndicator={false}
              onScroll={({ nativeEvent: { contentOffset } }) => {
                scroller.moved(contentOffset.y);
                setTitleGone(titleEnd.current > 0 && contentOffset.y > titleEnd.current);
              }}
              scrollEventThrottle={32}
              contentContainerStyle={[styles.content, phone ? styles.contentPhone : tablet ? styles.contentTablet : styles.contentFold, { paddingBottom: (phone ? 24 : 32 + insets.bottom) + yuraSpare }]}
              refreshControl={data ? <RefreshControl refreshing={pulling && state.refreshing} onRefresh={pull} tintColor={ui.primary} colors={[ui.primary]} /> : undefined}
            >
              <View style={[styles.column, layout === 'fold' && width < 720 && styles.fold]} onLayout={({ nativeEvent: { layout: box } }) => setListWidth(box.width)}>
                {blocked ? (
                  <View testID={state.phase === 'denied' ? 'board-denied' : 'board-failed'} style={styles.problem}>
                    <AppText accessibilityRole="header" style={styles.problemTitle}>
                      {blocked.title.replace(/\n/g, ' ')}
                    </AppText>
                    <AppText style={styles.problemBody}>{blocked.body}</AppText>
                    <Button label={t.retry} onPress={retry} busy={state.refreshing} />
                  </View>
                ) : (
                  <>
                    <View
                      style={styles.titles}
                      onLayout={({ nativeEvent: { layout: box } }) => {
                        titleEnd.current = (phone ? PHONE_TOP : 0) + box.y + box.height;
                      }}
                    >
                      {data ? <AppText style={styles.date}>{data.todayLabel}</AppText> : null}
                      <View style={styles.titleLine}>
                        <AppText accessibilityRole="header" style={styles.title}>
                          {c.boardTitle}
                        </AppText>
                        {data?.live && !state.stale ? (
                          <View testID="board-live" style={styles.live}>
                            <View style={styles.liveDot} />
                            <AppText style={styles.liveText}>{c.boardLive}</AppText>
                          </View>
                        ) : null}
                      </View>
                    </View>
                    {!data ? (
                      <Skeleton label={t.loading} />
                    ) : (
                      <>
                        {state.stale ? (
                          <Notice text={t.roomsNotFresh}>
                            <AppText testID="board-not-fresh" style={styles.noteText}>
                              {t.roomsNotFresh}
                            </AppText>
                          </Notice>
                        ) : null}
                        {board?.status === 'error' ? (
                          // 못 읽은 것을 「방 없음」으로 그리지 않는다.
                          <Unread testID="board-rooms-error" title={t.boardRoomsError} body={t.boardRoomsErrorBody} retry={t.retry} onRetry={retry} busy={state.refreshing} />
                        ) : board?.status === 'empty' || !summary ? (
                          <Empty testID="board-empty" text={c.boardEmpty} />
                        ) : (
                          <>
                            <Summary summary={summary} c={c} t={t} />
                            {data.people.status === 'error' ? (
                              <Unread testID="board-people-error" title={t.boardPeopleError} retry={t.retry} onRetry={retry} busy={state.refreshing} />
                            ) : null}
                            <Filters summary={summary} value={filter} onChange={setFilter} c={c} side={side} />
                            {groups.length === 0 ? (
                              <Empty testID="board-empty-filter" text={c.boardEmptyFilter} />
                            ) : (
                              <View testID="board-list" style={[styles.groups, twoColumns && styles.groupsTwo]}>
                                {groups.map((group) => (
                                  <View key={group.buildingKey} style={twoColumns ? { width: (listWidth - 28) / 2 } : null}>
                                    <Building group={group} hands={hands} />
                                  </View>
                                ))}
                              </View>
                            )}
                          </>
                        )}
                        <Links
                          items={[
                            { label: c.boardRecords, testID: 'board-records', onPress: () => onOpenHref(CLEANING_RECORDS_HREF) },
                            { label: c.boardWork, testID: 'board-work', onPress: () => onOpenHref(OLD_WORK_LIST_HREF) },
                          ]}
                        />
                      </>
                    )}
                  </>
                )}
              </View>
            </ScrollView>
            <Toast toast={toast} onDone={clearToast} bottom={underToast} />
          </View>
          {tablet && data && !blocked ? (
            <View style={[styles.paneSlot, { marginRight: 16 + insets.right, marginBottom: 16 + insets.bottom }]}>
              <ScrollView scrollsToTop={false} style={styles.pane} contentContainerStyle={styles.paneContent} showsVerticalScrollIndicator={false}>
                {row ? (
                  <AssignPane row={row} people={people} c={c} t={t} saving={state.saving === row.roomKey} busy={state.saving !== null} onSave={onSave} />
                ) : (
                  <AppText testID="board-pane-empty" style={styles.paneEmpty}>
                    {c.boardPaneEmpty}
                  </AppText>
                )}
              </ScrollView>
            </View>
          ) : null}
        </View>
        {!tablet && sheetRow ? <AssignSheet row={row ?? sheetRow} people={people} c={c} t={t} saving={state.saving === (row ?? sheetRow).roomKey} busy={state.saving !== null} onSave={onSave} open={!!row} locked={state.saving !== null} onClose={close} onClosed={closed} /> : null}
      </View>
    </TabRoot>
  );
}

/** 폰 · 폴드의 배정 시트 — 머리는 고정, 사람 목록만 스크롤, 저장 단추는 늘 아래에. */
function AssignSheet({ open, locked, onClose, onClosed, ...props }: AssignProps & { open: boolean; locked: boolean; onClose: () => void; onClosed: () => void }) {
  const { header, body, footer } = useAssign(props);
  return (
    <NativeSheet open={open} locked={locked} onClose={onClose} onClosed={onClosed} header={<View style={styles.sheetHead}>{header}</View>} footer={footer}>
      {body}
    </NativeSheet>
  );
}

function Empty({ testID, text }: { testID: string; text: string }) {
  return (
    <View testID={testID} style={styles.empty}>
      <AppText style={styles.emptyText}>{text}</AppText>
    </View>
  );
}

function Skeleton({ label }: { label: string }) {
  return (
    <View testID="board-loading" accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.bones}>
      <View style={[styles.bone, styles.boneWide]} />
      <View style={styles.bone} />
      <View style={[styles.bone, styles.boneShort]} />
      <View style={styles.bone} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  split: { flex: 1, flexDirection: 'row', backgroundColor: ui.background },
  content: { flexGrow: 1 },
  contentPhone: { paddingTop: PHONE_TOP, paddingHorizontal: SIDE, paddingBottom: 24 },
  contentFold: { paddingTop: 16, paddingHorizontal: 32 },
  contentTablet: { paddingTop: 24, paddingHorizontal: 40 },
  column: { width: '100%', alignSelf: 'center', gap: 20 },
  fold: { maxWidth: 536 },
  titles: { marginTop: 2, marginBottom: 6, gap: 2 },
  date: { ...leading(15), lineHeight: 20, color: shf.muted },
  titleLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 },
  title: { fontSize: 34, lineHeight: 41, fontWeight: '700', letterSpacing: -0.68, color: shf.ink },
  live: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: brd.liveDot },
  liveText: { fontSize: 13, lineHeight: 18, color: shf.muted },
  noteText: { fontSize: 13, lineHeight: 18, color: shf.muted },
  groups: { gap: 20 },
  groupsTwo: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 24, columnGap: 28 },
  paneSlot: { width: 380, marginTop: 16 },
  pane: { flexGrow: 0, borderRadius: 26, backgroundColor: shf.pane },
  paneContent: { paddingTop: 28, paddingHorizontal: 20, paddingBottom: 20 },
  paneEmpty: { fontSize: 15, lineHeight: 20, color: shf.muted, textAlign: 'center', paddingVertical: 40 },
  sheetHead: { paddingBottom: 12 },
  problem: { gap: 12, paddingTop: 28, maxWidth: 448, width: '100%', alignSelf: 'center' },
  problemTitle: { fontSize: 20, lineHeight: 28, fontWeight: '700', color: shf.ink },
  problemBody: { fontSize: 15, lineHeight: 23, color: shf.muted, marginBottom: 8 },
  empty: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 12 },
  emptyText: { fontSize: 15, lineHeight: 20, color: shf.muted, textAlign: 'center' },
  bones: { gap: 20 },
  bone: { height: 10, borderRadius: 5, backgroundColor: look.offFill },
  boneWide: { height: 28, width: '60%' },
  boneShort: { width: '45%' },
});
