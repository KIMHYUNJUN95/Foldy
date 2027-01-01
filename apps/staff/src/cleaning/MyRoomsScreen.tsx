// 네이티브 「오늘 내 방」(`/mobile/shift/today`) — 순서는 웹(src/components/mobile/shift/today-rooms-view.tsx)과 같다.
// 무엇을 그릴지는 `view.ts`, 자료와 쓰기는 `store.ts`. 문 번호는 누를 때 그 방 하나만 읽고 어디에도 남기지 않는다.
import { CalendarDays } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { leading, look } from '../attendance/look';
import { ATTENDANCE_HOME_HREF, CLEANING_BOARD_HREF, MY_ROOMS_SCREEN_ID, OLD_WORK_LIST_HREF, SHIFT_HREF, lostFoundHref, maintenanceHref } from '../core/cleaning';
import type { AppMyRoom } from '../core/contract';
import { createScroller } from '../home/ui/scroller';
import { homeLayout } from '../home/view';
import { cleaningCopyFor, fill, navLabel, type Copy } from '../i18n/copy';
import { Notice } from '../messages/ui/common';
import { Toast, type ToastData } from '../messages/ui/Toast';
import { useOpenOutside } from '../native/openOutside';
import { useSession } from '../session/SessionProvider';
import { haptic } from '../shell/haptic';
import type { NativeScreenProps } from '../shell/nativeScreens';
import { ScreenBar } from '../shell/ScreenBar';
import { AppText } from '../ui/AppText';
import { Button } from '../ui/Button';
import { TabRoot } from '../ui/NativeStack';
import { useReducedMotion } from '../ui/Press';
import { ui } from '../ui/tokens';
import { shf } from './look';
import type { CleaningStore, WriteOutcome } from './store';
import { DoneRow, LinkRow, ProgressBar, RoomAction, RoomDetail, RoomRow, SectionHead, StaleCard, Unread } from './ui/parts';
import { emptyBody, finishedMinutes, groupRooms, noticeOf, numberOf, panelOf, pickRoom, problemText, tomorrowOf } from './view';

export function MyRoomsScreen(props: NativeScreenProps) {
  const { cleaning } = useSession();
  return cleaning ? <MyRooms {...props} store={cleaning} /> : null;
}

function failureCopy(t: Copy, why: 'denied' | 'offline' | 'maintenance' | 'error'): { title: string; body: string } {
  if (why === 'denied') return { title: t.roomsDeniedTitle, body: t.roomsDeniedBody };
  if (why === 'offline') return { title: t.networkTitle, body: t.errNetwork };
  if (why === 'maintenance') return { title: t.pauseTitle, body: t.pauseBody };
  return { title: t.errorTitle, body: t.errorBody };
}

function MyRooms({ store, visible, mode, tabBar, onMenu, registerRetap, scrollsToTop, notifications, initial, onOpenHref, onNotifications, onAccount, yuraSpare, onYuraRoom }: NativeScreenProps & { store: CleaningStore }) {
  const { t, locale } = useSession();
  const c = cleaningCopyFor(locale);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const layout = homeLayout(width, height);
  const reduced = useReducedMotion();
  const openOutside = useOpenOutside();
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [pulling, setPulling] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastData | null>(null);
  const titleEnd = useRef(0);
  const [titleGone, setTitleGone] = useState(false);
  const [scroller] = useState(createScroller);
  const attach = useCallback((node: ComponentRef<typeof ScrollView> | null) => scroller.attach(node), [scroller]);
  const clearToast = useCallback(() => setToast(null), []);

  // 보이는 동안만 읽는다. 안 보이면 스토어가 문 번호를 지운다.
  useEffect(() => {
    store.shown(visible);
  }, [store, visible]);
  useEffect(() => () => store.shown(false), [store]);

  // 앱 틀이 주는 함수는 그릴 때마다 새것이라 ref 로 잡아 둔다.
  const retap = useRef(registerRetap);
  useEffect(() => {
    retap.current = registerRetap;
  });
  useEffect(() => {
    retap.current(() => scroller.toTop(!reduced));
    return () => retap.current(null);
  }, [reduced, scroller]);

  const { data, sending } = state;
  const panel = panelOf(state);
  const day = data?.day.status === 'ok' ? data.day.data : null;
  const rooms = day?.rooms ?? NO_ROOMS;
  const groups = groupRooms(rooms);
  const shown = rooms.find((room) => room.roomKey === picked) ?? groups.current ?? pickRoom(rooms, null);
  const shownKey = shown?.roomKey ?? null;

  // 다른 방으로 넘어가면 앞 방의 번호를 지운다.
  useEffect(() => () => store.closeCode(), [store, shownKey]);

  const say = (text: string, action?: ToastData['action']) => setToast({ id: nextToastId(), text, action });

  /** 쓰기의 끝 — 성공 진동 · 알림은 서버에 남은 것을 확인한 뒤에만. 모르는 채로 끝나면 화면의 안내가 말한다(안내가 없으면 토스트가). */
  const settle = (outcome: WriteOutcome) => {
    if (outcome.kind === 'dropped') return;
    if (outcome.kind === 'unsure') {
      haptic('error');
      // 다시 읽기도 로그인 확인(401)으로 끝나면 화면이 비워져 안내 줄이 없다 — 아무 말 없이 끝내지 않는다.
      if (!store.getState().unsure) say(t.roomsUnsureTitle);
      return;
    }
    if (outcome.kind === 'failed') {
      // 이미 닫힌 지난 기록은 실패가 아니다.
      const closed = outcome.write === 'close' && outcome.why === 'active_not_found';
      haptic(closed ? 'light' : 'error');
      return say(problemText(outcome.why, outcome.write, c, t));
    }
    if (outcome.write === 'undo') return haptic('light');
    haptic('success');
    if (outcome.write === 'start') {
      setPicked(null);
      if (outcome.noClockIn) say(c.myNoClockIn, { label: c.myClockInGo, onPress: () => onOpenHref(ATTENDANCE_HOME_HREF) });
    } else if (outcome.write === 'finish') {
      setPicked(null);
      const { sessionId, roomName } = outcome;
      say(fill(c.myFinishedToast, { room: roomName, n: finishedMinutes(outcome.durationSeconds) }), {
        label: c.myUndo,
        onPress: () => void store.undo(sessionId, roomName).then(settle),
      });
    } else say(c.staleClosed);
  };

  const pull = () => {
    setPulling(true);
    void store.reload().finally(() => setPulling(false));
  };
  const retry = () => void store.reload();
  const pick = (room: AppMyRoom) => setPicked(room.roomKey);

  const blocked = panel.kind === 'problem' ? failureCopy(t, panel.why) : panel.kind === 'unread' ? failureCopy(t, 'error') : null;
  const notice = noticeOf(state);
  // 저장됐는지 모르는 동안에는 시작 · 끝내기 · 지난 기록 닫기를 잠근다(다시 읽어 확인되면 풀린다).
  const locked = state.unsure !== null;
  const checkingOf = (room: AppMyRoom) => (room.roomKey === state.unsettled ? t.roomsChecking : undefined);
  const phone = layout === 'phone';
  const tablet = layout === 'tablet';
  const title = navLabel(locale, MY_ROOMS_SCREEN_ID);
  const ready = !blocked && panel.kind !== 'loading' && day !== null && rooms.length > 0;
  // 폰 · 폴드는 웹처럼 지금 할 방만 크게 그린다. 태블릿은 고른 방을 오른쪽 칸에.
  const current = groups.current;
  const detail = tablet ? shown : current;
  const hands = detail
    ? {
        c,
        t,
        code: state.code,
        sending,
        locked,
        checking: detail.roomKey === state.unsettled,
        now: store.serverNow,
        running: visible,
        onStart: () => void store.start(detail.roomKey).then(settle),
        onFinish: () => void store.finish(detail.roomKey).then(settle),
        onShowCode: () => void store.openCode(detail.roomKey),
        onHideCode: store.closeCode,
        onMap: (url: string) => openOutside(url, 'web'),
        onRecord: () => onOpenHref(CLEANING_BOARD_HREF),
        onLost: (sessionId: string) => onOpenHref(lostFoundHref(sessionId)),
        onIssue: (sessionId: string) => onOpenHref(maintenanceHref(sessionId)),
      }
    : null;
  const capOf = (room: AppMyRoom) =>
    room.roomKey === state.unsettled ? `${t.roomsChecking} · ${room.buildingLabel}` : room.status === 'progress' ? `${c.stateProgressRoom} · ${room.buildingLabel}` : room.roomKey === current?.roomKey ? `${c.nowRoom} · ${room.buildingLabel}` : room.buildingLabel;
  const busy = state.refreshing || sending !== null;
  // 폰만: 시작 · 끝내기 단추를 탭 바 바로 위에 붙인다(가운데 동그란 단추가 바 위로 솟은 만큼 띄운다).
  const cta = phone && ready && current && hands ? current : null;
  // 아래에 붙은 단추 줄이 있으면 떠 있는 유라가 그 위로 비킨다(높이는 줄이 자리를 잡을 때 알린다).
  const yuraRoom = useRef(onYuraRoom);
  useEffect(() => {
    yuraRoom.current = onYuraRoom;
  });
  const ctaOn = cta !== null;
  useEffect(() => {
    if (!ctaOn) yuraRoom.current(0);
  }, [ctaOn]);
  useEffect(() => () => yuraRoom.current(0), []);
  const underToast = cta ? 12 : tabBar ? PLUS_RISE + 8 : 16 + insets.bottom;

  let body = null;
  if (data && data.day.status !== 'ok') {
    // 못 읽은 날을 「배정 없음」으로 그리지 않는다. 앞서 읽은 방 목록이 있으면 스토어가 그것을 두므로, 여기는 보여 줄 목록이 전혀 없을 때만 온다.
    body = <Unread testID="rooms-day-error" title={t.roomsDayError} body={t.roomsDayErrorBody} retry={t.retry} onRetry={retry} busy={busy} />;
  } else if (day && !rooms.length) {
    const tomorrow = tomorrowOf(day.tomorrow, c);
    body = (
      <View testID="rooms-empty" style={styles.empty}>
        <CalendarDays size={44} strokeWidth={1.6} color={shf.icon} style={styles.emptyIcon} />
        <AppText accessibilityRole="header" style={styles.emptyTitle}>
          {c.emptyTitle}
        </AppText>
        <AppText style={styles.emptyBody}>{emptyBody(day, c)}</AppText>
        {tomorrow.state ? <AppText style={styles.emptyNext}>{`${tomorrow.line} · ${tomorrow.state}`}</AppText> : null}
        <LinkRow centered testID="rooms-go-shift" label={c.goMyShift} onPress={() => onOpenHref(SHIFT_HREF)} />
        <LinkRow centered testID="rooms-other" label={c.myOtherCleaning} onPress={() => onOpenHref(OLD_WORK_LIST_HREF)} />
      </View>
    );
  } else if (day) {
    const tomorrow = tomorrowOf(day.tomorrow, c);
    const pickable = [...groups.work, ...groups.blocked];
    body = (
      <>
        {day.changedLastNight.map((change) => (
          <View key={change.at} style={styles.alert} accessible accessibilityRole="text">
            <View style={styles.alertDot} />
            <AppText style={styles.alertText}>
              <AppText style={styles.alertHead}>{c.changedLastNight}</AppText>
              {` · ${fill(c.changedBody, { time: change.timeLabel, rooms: change.roomNames.join(' · ') })}`}
            </AppText>
          </View>
        ))}
        {groups.work.length ? (
          <View testID="rooms-progress" style={styles.progress} accessible accessibilityLabel={`${fill(c.startAt, { time: day.startLabel })}, ${fill(c.progressDone, { n: groups.work.length, d: groups.done })}`}>
            <View style={styles.progressLine}>
              <AppText style={styles.progressStart}>{fill(c.startAt, { time: day.startLabel })}</AppText>
              <AppText style={styles.progressDone}>{fill(c.progressDone, { n: groups.work.length, d: groups.done })}</AppText>
            </View>
            <ProgressBar total={groups.work.length} done={groups.done} />
          </View>
        ) : (
          <View testID="rooms-all-skipped" style={styles.progress}>
            <AppText accessibilityRole="header" style={styles.progressStart}>
              {c.allSkippedTitle}
            </AppText>
            <AppText style={styles.progressNote}>{c.allSkippedBody}</AppText>
          </View>
        )}
        {!tablet && current && hands ? <RoomDetail key={current.roomKey} room={current} cap={capOf(current)} variant="inline" action={!phone} {...hands} /> : null}
        {!tablet && groups.rest.length ? (
          <View testID="rooms-list-rest">
            <SectionHead text={c.restRooms} />
            {groups.rest.map((room, index) => (
              <RoomRow key={room.roomKey} room={room} number={numberOf(groups, room)} c={c} checking={checkingOf(room)} line={index < groups.rest.length - 1} />
            ))}
          </View>
        ) : null}
        {!tablet && groups.doneRooms.length ? (
          <View testID="rooms-list-done">
            <SectionHead text={c.doneRooms} />
            {groups.doneRooms.map((room, index) => (
              <DoneRow key={room.roomKey} room={room} c={c} last={index === groups.doneRooms.length - 1} onPress={() => onOpenHref(CLEANING_BOARD_HREF)} />
            ))}
          </View>
        ) : null}
        {!tablet && groups.blocked.length ? (
          <View testID="rooms-list-skipped">
            <SectionHead text={c.skippedRooms} />
            {groups.blocked.map((room, index) => (
              <RoomRow key={room.roomKey} room={room} number={numberOf(groups, room)} c={c} checking={checkingOf(room)} line={index < groups.blocked.length - 1} />
            ))}
          </View>
        ) : null}
        {tablet ? (
          <View testID="rooms-list-all">
            {pickable.map((room, index) => {
              const on = room.roomKey === shownKey;
              const beforeOn = pickable[index + 1]?.roomKey === shownKey;
              return <RoomRow key={room.roomKey} room={room} number={numberOf(groups, room)} c={c} checking={checkingOf(room)} selected={on} line={!on && !beforeOn && index < pickable.length - 1} onPress={() => pick(room)} />;
            })}
          </View>
        ) : null}
        {day.mates.length ? (
          <View testID="rooms-mates">
            <SectionHead text={c.matesHead} />
            {day.mates.map((mate, index) => (
              <View key={`${mate.name}-${index}`} style={[styles.mate, index < day.mates.length - 1 && styles.mateLine]} accessible>
                <AppText numberOfLines={1} style={styles.mateName}>
                  {mate.name}
                </AppText>
                <AppText style={styles.mateRooms}>{mate.roomNames.join(' · ')}</AppText>
              </View>
            ))}
          </View>
        ) : null}
        {tomorrow.state ? (
          <View testID="rooms-tomorrow" style={styles.mate} accessible>
            <AppText style={styles.tomorrowKey}>{tomorrow.line}</AppText>
            <AppText style={styles.tomorrowValue}>{tomorrow.state}</AppText>
          </View>
        ) : null}
        <LinkRow testID="rooms-other" label={c.myOtherCleaning} onPress={() => onOpenHref(OLD_WORK_LIST_HREF)} />
      </>
    );
  }

  return (
    <TabRoot tabBar={tabBar}>
      <View testID="rooms-screen" style={styles.root}>
        {mode === 'tabs' ? (
          <ScreenBar t={t} notifications={notifications} initial={initial} compactTitle={{ text: title, shown: titleGone && !blocked }} onMenu={onMenu} onNotifications={onNotifications} onAccount={onAccount} />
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
              <View style={[styles.column, layout === 'fold' && styles.fold]}>
                {blocked ? (
                  <View testID={panel.kind === 'problem' && panel.why === 'denied' ? 'rooms-denied' : 'rooms-problem'} style={styles.problem}>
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
                      <AppText accessibilityRole="header" style={styles.title}>
                        {title}
                      </AppText>
                    </View>
                    {notice === 'unsure' ? <Unread testID="rooms-unsure" title={t.roomsUnsureTitle} body={t.roomsUnsureBody} retry={t.retry} onRetry={retry} busy={busy} /> : null}
                    {notice === 'notFresh' ? (
                      <Notice text={t.roomsNotFresh}>
                        <AppText testID="rooms-not-fresh" style={styles.noteText}>
                          {t.roomsNotFresh}
                        </AppText>
                      </Notice>
                    ) : null}
                    {data?.stale.status === 'ok' ? <StaleCard stale={data.stale.data} c={c} sending={sending} locked={locked} side={!phone} onClose={(cleaned) => void store.closeStale(cleaned).then(settle)} /> : null}
                    {data?.stale.status === 'error' ? <Unread testID="rooms-stale-error" title={t.roomsStaleError} retry={t.retry} onRetry={retry} busy={busy} /> : null}
                    {panel.kind === 'loading' ? <Skeleton label={t.loading} /> : body}
                  </>
                )}
              </View>
            </ScrollView>
            <Toast toast={toast} onDone={clearToast} bottom={underToast} />
          </View>
          {tablet && ready && detail && hands ? (
            // 상자는 내용 높이만큼(웹과 같다) — 자리(`paneSlot`)보다 길어지면 상자 안에서 스크롤한다.
            <View style={[styles.paneSlot, { marginRight: 16 + insets.right, marginBottom: 16 + insets.bottom }]}>
              <ScrollView
                scrollsToTop={false}
                style={styles.pane}
                contentContainerStyle={styles.paneContent}
                showsVerticalScrollIndicator={false}
                accessibilityLabel={`${detail.buildingLabel} ${detail.roomName}`}
              >
                <RoomDetail key={detail.roomKey} room={detail} cap={capOf(detail)} variant="pane" action {...hands} />
              </ScrollView>
            </View>
          ) : null}
        </View>
        {cta && hands ? (
          <View testID="rooms-cta" onLayout={(event) => yuraRoom.current(event.nativeEvent.layout.height)} style={[styles.cta, { paddingBottom: tabBar ? PLUS_RISE + 8 : 12 + insets.bottom }]}>
            <RoomAction room={cta} wide withRoom c={c} sending={sending} locked={locked} onStart={hands.onStart} onFinish={hands.onFinish} onRecord={hands.onRecord} />
          </View>
        ) : null}
      </View>
    </TabRoot>
  );
}

const NO_ROOMS: readonly AppMyRoom[] = [];

/** 처음 읽는 동안 — 카드와 줄의 자리. 방 수나 상태를 미리 그리지 않는다. */
function Skeleton({ label }: { label: string }) {
  return (
    <View testID="rooms-loading" accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.bones}>
      <View style={styles.boneCard} />
      {[0, 1, 2].map((index) => (
        <View key={index} style={styles.boneRow}>
          <View style={[styles.bone, { width: index % 2 === 0 ? '46%' : '38%' }]} />
          <View style={[styles.bone, { width: index % 2 === 0 ? '30%' : '24%' }]} />
        </View>
      ))}
    </View>
  );
}

/** 토스트 번호 — 같은 글을 다시 띄워도 새 토스트로 보이게 띄울 때마다(이벤트에서) 하나씩 센다. */
let toastSeq = 0;
const nextToastId = () => (toastSeq += 1);

/** 폰의 위 · 좌우 여백 — 홈 · 근태 네이티브 화면과 같다(하단 단추 줄도 같은 좌우). */
const PHONE_TOP = 20;
const SIDE = 20;

/** 탭 바 가운데 동그란 단추가 바 위로 솟은 높이 — 그 위에 놓는 것은 이만큼 띄운다. */
const PLUS_RISE = 16;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  split: { flex: 1, flexDirection: 'row', backgroundColor: ui.background },
  content: { flexGrow: 1 },
  contentPhone: { paddingTop: PHONE_TOP, paddingHorizontal: SIDE, paddingBottom: 24 },
  contentFold: { paddingTop: 16, paddingHorizontal: 32 },
  contentTablet: { paddingTop: 24, paddingHorizontal: 40 },
  column: { width: '100%', alignSelf: 'center', gap: 20 },
  fold: { maxWidth: 536 },
  // 머리 줄(메뉴 · 알림) 아래 간격과 날짜 ↔ 제목 사이는 근태 화면과 같다.
  titles: { marginTop: 2, marginBottom: 6, gap: 2 },
  date: { ...leading(15), lineHeight: 20, color: shf.muted },
  title: { fontSize: 34, lineHeight: 41, fontWeight: '700', letterSpacing: -0.68, color: shf.ink },
  noteText: { fontSize: 13, lineHeight: 18, color: shf.muted },
  alert: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, marginVertical: -6 },
  alertDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: shf.warnDot },
  alertText: { flex: 1, ...leading(15), lineHeight: 20, color: shf.ink },
  alertHead: { fontWeight: '600', color: shf.warnInk },
  progress: { gap: 10 },
  progressLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10 },
  progressStart: { flex: 1, fontSize: 17, lineHeight: 22, fontWeight: '600', color: shf.ink, fontVariant: ['tabular-nums'] },
  progressDone: { ...leading(15), color: shf.muted, fontVariant: ['tabular-nums'] },
  progressNote: { ...leading(15), lineHeight: 20, color: shf.muted },
  empty: { alignItems: 'center', gap: 8, paddingTop: 96, paddingHorizontal: 12, paddingBottom: 16 },
  emptyIcon: { marginBottom: 8 },
  emptyTitle: { fontSize: 22, lineHeight: 28, fontWeight: '700', color: shf.ink, textAlign: 'center' },
  emptyBody: { fontSize: 17, lineHeight: 22, color: shf.muted, textAlign: 'center' },
  emptyNext: { paddingTop: 18, ...leading(15), lineHeight: 20, color: shf.muted, textAlign: 'center' },
  mate: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingVertical: 6 },
  mateLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: ui.separator },
  mateName: { flexShrink: 1, maxWidth: '50%', fontSize: 17, lineHeight: 22, color: shf.ink },
  mateRooms: { flex: 1, ...leading(15), color: shf.muted, textAlign: 'right' },
  tomorrowKey: { ...leading(15), color: shf.muted },
  tomorrowValue: { flex: 1, ...leading(15), color: shf.ink },
  paneSlot: { width: 380, marginTop: 16 },
  pane: { flexGrow: 0, borderRadius: 26, backgroundColor: shf.pane },
  paneContent: { paddingTop: 28, paddingHorizontal: 20, paddingBottom: 20 },
  cta: { paddingTop: 10, paddingHorizontal: SIDE, backgroundColor: ui.background, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator },
  problem: { gap: 12, paddingTop: 28, maxWidth: 448, width: '100%', alignSelf: 'center' },
  problemTitle: { fontSize: 20, lineHeight: 28, fontWeight: '700', color: shf.ink },
  problemBody: { fontSize: 15, lineHeight: 23, color: shf.muted, marginBottom: 8 },
  bones: { gap: 20 },
  bone: { height: 10, borderRadius: 5, backgroundColor: look.offFill },
  boneCard: { height: 64, width: '40%', borderRadius: 12, backgroundColor: look.offFill },
  boneRow: { paddingVertical: 12, flexDirection: 'row', justifyContent: 'space-between' },
});
