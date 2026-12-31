// 「오늘 내 방」의 부품 — 모양 · 수치는 웹(src/components/mobile/shift/shift.css 의 `.shf-*`)을 그대로 옮겼다.
// 웹과 다른 것은 하나뿐이다: 문 번호는 「번호 보기」를 눌러야 읽는다. 무엇을 그릴지는 `../view.ts` 가 정한다.
import { Check, ChevronRight } from 'lucide-react-native';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View, type TextStyle } from 'react-native';
import Reanimated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { leading, look } from '../../attendance/look';
import { useServerTime } from '../../attendance/ui/parts';
import type { AppMyRoom, AppMyRoomsStale } from '../../core/contract';
import { fill, type CleaningCopy, type Copy } from '../../i18n/copy';
import { Notice } from '../../messages/ui/common';
import { AppText } from '../../ui/AppText';
import { Press, useReducedMotion } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { shf } from '../look';
import type { CodeState, Sending } from '../store';
import { actionOf, blockedNote, elapsedSeconds, stateText, taskText, timerText, untilNextSecond, withText } from '../view';

const NUMBERS: TextStyle = { fontVariant: ['tabular-nums'] };

/** 공용 구분선 — 0.5px · #E4E3E9 · 글자가 시작하는 자리부터. */
export function Separator({ inset = 0 }: { inset?: number }) {
  return <View style={[styles.separator, { marginLeft: inset }]} />;
}

/** 청소 중 표시의 점 — 웹처럼 천천히 깜빡인다(움직임 줄이기면 가만히). */
function LiveDot() {
  const reduced = useReducedMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (reduced) return;
    opacity.value = withRepeat(withTiming(0.35, { duration: 1200, easing: Easing.inOut(Easing.ease) }), -1, true);
    return () => {
      cancelAnimation(opacity);
      opacity.value = 1;
    };
  }, [opacity, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Reanimated.View style={[styles.liveDot, style]} />;
}

/** 구역 머리말(13 · 회색). `live` = 청소 중(보라 + 점). */
export function SectionHead({ text, live = false, header = true }: { text: string; live?: boolean; header?: boolean }) {
  return (
    <View style={styles.cap}>
      {live ? <LiveDot /> : null}
      <AppText accessibilityRole={header ? 'header' : undefined} style={[styles.capText, live && styles.capLive]}>
        {text}
      </AppText>
    </View>
  );
}

/** 글 단추(「번호 보기」 · 「다시 시도」) — 누르는 곳은 44 이상. */
export function TextButton({ label, onPress, testID, disabled, accessibilityLabel }: { label: string; onPress: () => void; testID?: string; disabled?: boolean; accessibilityLabel?: string }) {
  return (
    <Press testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} hitSlop={6} contentStyle={styles.textButton}>
      <AppText style={[styles.link, disabled && styles.dim]}>{label}</AppText>
    </Press>
  );
}

/** 다른 화면으로 가는 줄(「목록에 없는 방」) — 보라 글 + 오른쪽 화살표. */
export function LinkRow({ label, onPress, testID, centered = false }: { label: string; onPress: () => void; testID?: string; centered?: boolean }) {
  return (
    <Press testID={testID} accessibilityRole="link" accessibilityLabel={label} onPress={onPress} contentStyle={[styles.other, centered && styles.otherCentered]} pressedStyle={styles.pressed}>
      <AppText style={centered ? styles.link : styles.otherText}>{label}</AppText>
      {centered ? null : <ChevronRight size={18} color={shf.chevron} />}
    </Press>
  );
}

type PillProps = { tone: 'pri' | 'ink' | 'gray'; label: string; onPress: () => void; wide: boolean; disabled?: boolean; busy?: boolean; testID?: string; role?: 'button' | 'link' };

/** 알약 단추 — 높이 50 · 둥글기 끝까지. `wide` 가 아니면 글자 길이만큼. */
export function Pill({ tone, label, onPress, wide, disabled = false, busy = false, testID, role = 'button' }: PillProps) {
  const ink = tone === 'gray' ? shf.body : shf.white;
  const back = tone === 'pri' ? shf.primary : tone === 'ink' ? shf.inkButton : shf.grayButton;
  return (
    <Press
      testID={testID}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={wide ? styles.pillWide : styles.pillFit}
      contentStyle={[styles.pill, { backgroundColor: back }, busy ? styles.busy : disabled && styles.dim]}
    >
      <AppText style={[styles.pillText, { color: ink }]}>{label}</AppText>
    </Press>
  );
}

export type RoomActionProps = {
  room: AppMyRoom;
  /** 칸을 다 채우는가 — 폰의 하단 줄 · 태블릿 칸의 맨 아래. */
  wide: boolean;
  /** 글에 방 이름을 넣는가 — 폰의 하단 줄만(「101 청소 끝내기」). */
  withRoom: boolean;
  c: CleaningCopy;
  sending: Sending | null;
  /** 저장됐는지 모르는 쓰기가 있다 — 확인될 때까지 시작 · 끝내기를 누를 수 없다. */
  locked: boolean;
  onStart: () => void;
  onFinish: () => void;
  onRecord: () => void;
};

/** 방 하나에서 누를 것 — 시작(보라) · 끝내기(짙은 남색) · 기록 보기(회색), 누를 것이 없으면 까닭 한 줄. */
export function RoomAction({ room, wide, withRoom, c, sending, locked, onStart, onFinish, onRecord }: RoomActionProps) {
  const action = actionOf(room);
  const busy = sending !== null || locked;
  const thisRoom = sending !== null && sending.write !== 'close' && sending.roomKey === room.roomKey;
  if (action === 'blocked' || action === 'mate') {
    return <AppText style={[styles.note, wide && styles.noteWide]}>{action === 'mate' ? c.myMateCleaning : blockedNote(room, c)}</AppText>;
  }
  if (action === 'start') {
    const label = thisRoom ? c.myStarting : withRoom ? fill(c.startRoom, { room: room.roomName }) : c.startCleaning;
    return <Pill testID="rooms-start" tone="pri" label={label} onPress={onStart} wide={wide} disabled={busy} busy={thisRoom} />;
  }
  if (action === 'finish') {
    const label = thisRoom ? c.myFinishing : withRoom ? fill(c.myFinishRoom, { room: room.roomName }) : c.myFinish;
    return <Pill testID="rooms-finish" tone="ink" label={label} onPress={onFinish} wide={wide} disabled={busy} busy={thisRoom} />;
  }
  return <Pill testID="rooms-record" tone="gray" role="link" label={c.viewRecord} onPress={onRecord} wide={wide} />;
}

/** 방 수만큼 나뉜 진행 막대. 뜻은 옆의 글(「n개 중 d개 끝남」)이 전한다 — 막대는 읽어 주지 않는다. */
export function ProgressBar({ total, done }: { total: number; done: number }) {
  return (
    <View style={styles.bar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: total }, (_, index) => (
        <View key={index} style={[styles.barPiece, index < done && styles.barDone]} />
      ))}
    </View>
  );
}

type TimerProps = { room: AppMyRoom; c: CleaningCopy; now: () => number; running: boolean; pane: boolean; onLost: (sessionId: string) => void; onIssue: (sessionId: string) => void };

/**
 * 청소 중 — 큰 시간 옆에 시작 시각, 그 아래 분실물 · 고장 바로가기(내가 시작한 기록만).
 * 시간은 서버 시각으로 센다. 1초마다 다시 읽어 주지 않게 이름은 분 단위다.
 */
function TimerBlock({ room, c, now, running, pane, onLost, onIssue }: TimerProps) {
  const session = room.session!;
  const wait = useMemo(() => untilNextSecond(session.startedAt), [session.startedAt]);
  const at = useServerTime(now, running, wait);
  const seconds = elapsedSeconds(session.startedAt, at);
  const started = fill(c.myStartedAt, { time: session.startedTimeLabel });
  return (
    <View style={[styles.timer, pane && styles.timerPane]}>
      <View testID="rooms-timer" accessible accessibilityRole="timer" accessibilityLabel={`${fill(c.myTimerLabel, { n: Math.floor(seconds / 60) })}, ${started}`} style={styles.timerRow}>
        <AppText style={styles.timerText}>{timerText(seconds)}</AppText>
        <AppText style={styles.timerNote}>{started}</AppText>
      </View>
      {session.mine ? (
        <View style={styles.quick}>
          <QuickLink testID="rooms-lost" label={c.myLost} pane={pane} onPress={() => onLost(session.id)} />
          <QuickLink testID="rooms-issue" label={c.myIssue} pane={pane} onPress={() => onIssue(session.id)} />
        </View>
      ) : null}
    </View>
  );
}

function QuickLink({ label, onPress, testID, pane }: { label: string; onPress: () => void; testID: string; pane: boolean }) {
  return (
    <Press testID={testID} accessibilityRole="link" accessibilityLabel={label} onPress={onPress} style={styles.quickCell} contentStyle={[styles.quickLink, pane && styles.onPane]}>
      <AppText style={styles.quickText}>{label}</AppText>
    </Press>
  );
}

type CodeProps = { room: AppMyRoom; code: CodeState | null; t: Copy; onShow: () => void; onHide: () => void };

/**
 * 문 번호 — 누를 때 그 방 하나만 읽는다. 「못 읽었어요」와 「번호 없음」은 다른 글이다.
 * 번호는 화면을 떠나거나 앱이 뒤로 가면 스토어가 지운다(여기에 따로 담아 두지 않는다).
 */
function DoorCode({ room, code, t, onShow, onHide }: CodeProps) {
  const mine = code?.roomKey === room.roomKey ? code : null;
  if (!mine) return <TextButton testID="rooms-code-show" label={t.roomsCodeShow} accessibilityLabel={fill(t.roomsCodeShowFor, { room: room.roomName })} onPress={onShow} />;
  if (mine.status === 'loading')
    return (
      <AppText accessibilityState={{ busy: true }} style={styles.factQuiet}>
        {t.roomsCodeLoading}
      </AppText>
    );
  if (mine.status === 'ok')
    return (
      <View style={styles.codeOpen}>
        <Notice text={mine.doorCode} style={styles.codeBox}>
          <AppText testID="rooms-code-value" selectable={false} style={styles.code}>
            {mine.doorCode}
          </AppText>
        </Notice>
        <TextButton testID="rooms-code-hide" label={t.roomsCodeHide} onPress={onHide} />
      </View>
    );
  if (mine.status === 'failed')
    return (
      <View style={styles.codeOpen}>
        <Notice text={t.roomsCodeFailed} style={styles.codeBox}>
          <AppText testID="rooms-code-failed" style={styles.factFail}>
            {t.roomsCodeFailed}
          </AppText>
        </Notice>
        <TextButton testID="rooms-code-retry" label={t.retry} onPress={onShow} />
      </View>
    );
  const text = mine.status === 'refused' ? (mine.reason === 'support_mode' ? t.roomsCodeSupport : t.roomsCodeNotAssigned) : t.roomsCodeNone;
  return (
    <Notice text={text}>
      <AppText testID={mine.status === 'none' ? 'rooms-code-none' : 'rooms-code-refused'} style={styles.factQuiet}>
        {text}
      </AppText>
    </Notice>
  );
}

/** 사실 한 줄 — 이름 칸(88) + 값. 줄 아래에 구분선(`last` 면 없음). */
function Fact({ label, value, last, pane, keyWidth, onKeyWidth, children }: { label: string; value?: string; last: boolean; pane: boolean; keyWidth: number; onKeyWidth: (width: number) => void; children?: ReactNode }) {
  return (
    <View style={[styles.fact, pane && styles.factPane, last && styles.noLine]} accessible={value !== undefined} accessibilityLabel={value !== undefined ? `${label}, ${value}` : undefined}>
      {/* 이름 칸: 꺾이지 않게 제 폭으로 그린 뒤, 가장 긴 이름의 폭을 모든 줄이 같이 쓴다(값의 시작점이 같다). */}
      <AppText style={[styles.factKey, keyWidth > 0 && { width: keyWidth }]} onLayout={(event) => onKeyWidth(event.nativeEvent.layout.width)}>
        {label}
      </AppText>
      {value !== undefined ? <AppText style={styles.factValue}>{value}</AppText> : <View style={styles.factBox}>{children}</View>}
    </View>
  );
}

export type RoomDetailProps = {
  room: AppMyRoom;
  /** 머리말 — 「청소 중 · 건물」 · 「지금 할 방 · 건물」 · 건물만. */
  cap: string;
  /**
   * `inline` = 폰 · 폴드(배경 없이 본문 안). `pane` = 태블릿 오른쪽 칸(흰 상자로 묶인 줄 · 지도 줄 아래 단추).
   * 폰은 단추가 하단 줄에 따로 있어 `action` 이 false 다.
   */
  variant: 'inline' | 'pane';
  action: boolean;
  c: CleaningCopy;
  t: Copy;
  code: CodeState | null;
  sending: Sending | null;
  locked: boolean;
  /** 이 방의 상태를 확인하지 못했다 — 「청소 중」 점과 시간을 그리지 않는다. */
  checking: boolean;
  now: () => number;
  running: boolean;
  onStart: () => void;
  onFinish: () => void;
  onShowCode: () => void;
  onHideCode: () => void;
  onMap: (url: string) => void;
  onRecord: () => void;
  onLost: (sessionId: string) => void;
  onIssue: (sessionId: string) => void;
};

/** 방 하나 — 위에서 아래로 머리말 · 큰 이름 · 시간과 바로가기 · 사실 줄 · 지도 · 단추(웹과 같은 순서). */
export function RoomDetail({ room, cap, variant, action, c, t, code, sending, locked, checking, now, running, onStart, onFinish, onShowCode, onHideCode, onMap, onRecord, onLost, onIssue }: RoomDetailProps) {
  const pane = variant === 'pane';
  const [keyWidth, setKeyWidth] = useState(0);
  const onKeyWidth = (width: number) => setKeyWidth((before) => Math.max(before, Math.ceil(width)));
  const live = !checking && room.status === 'progress' && !room.skipReason;
  const timed = live && room.session?.status === 'in_progress';
  const task = taskText(room, c);
  const mapsUrl = room.mapsUrl;
  const rows: { key: string; label: string; value?: string; node?: ReactNode }[] = [];
  if (room.checkInText) rows.push({ key: 'in', label: c.factCheckin, value: room.checkInText });
  if (task) rows.push({ key: 'task', label: c.factTask, value: task });
  rows.push({ key: 'with', label: c.factWith, value: withText(room, c) });
  if (room.note) rows.push({ key: 'note', label: c.factNote, value: room.note });
  if (!room.skipReason) rows.push({ key: 'door', label: c.factDoor, node: <DoorCode room={room} code={code} t={t} onShow={onShowCode} onHide={onHideCode} /> });
  const facts = rows.map((row, index) => (
    <Fact key={row.key} label={row.label} value={row.value} pane={pane} keyWidth={keyWidth} onKeyWidth={onKeyWidth} last={pane && index === rows.length - 1}>
      {row.node}
    </Fact>
  ));
  const map = mapsUrl ? (
    <Press testID="rooms-map" accessibilityRole="link" accessibilityLabel={fill(t.roomsMapOpen, { room: room.roomName })} onPress={() => onMap(mapsUrl)} contentStyle={[styles.fact, pane && styles.mapCard]} pressedStyle={pane ? undefined : styles.pressed}>
      <AppText style={styles.mapText}>Google Maps</AppText>
      <ChevronRight size={18} color={shf.chevron} />
    </Press>
  ) : null;
  const button = <RoomAction room={room} wide={pane} withRoom={false} c={c} sending={sending} locked={locked} onStart={onStart} onFinish={onFinish} onRecord={onRecord} />;
  const name = (
    <View style={styles.nameLine}>
      <AppText accessibilityRole="header" style={styles.name}>
        {room.roomName}
      </AppText>
      {room.bigRoom ? <AppText style={styles.nameTag}>{c.bigRoom}</AppText> : null}
    </View>
  );
  const timer = timed ? <TimerBlock key={room.session!.id} room={room} c={c} now={now} running={running} pane={pane} onLost={onLost} onIssue={onIssue} /> : null;

  if (pane)
    return (
      <View testID="rooms-card" style={styles.paneBody}>
        <View style={styles.paneHead}>
          <AppText style={styles.paneCap}>{cap}</AppText>
          {name}
        </View>
        {timer}
        <View style={styles.paneList}>{facts}</View>
        {map}
        {button}
      </View>
    );
  return (
    <View testID="rooms-card">
      <SectionHead text={cap} live={live} header={false} />
      {name}
      {timer}
      <View>
        {facts}
        {map}
      </View>
      {action ? <View style={styles.inlineAction}>{button}</View> : null}
    </View>
  );
}

type RowProps = {
  room: AppMyRoom;
  number: string;
  c: CleaningCopy;
  /** 태블릿 — 줄을 눌러 오른쪽 칸에 연다. 폰 · 폴드의 줄은 웹처럼 누르는 곳이 아니다. */
  onPress?: () => void;
  selected?: boolean;
  /** 줄 아래 구분선 — 고른 줄과 그 앞 줄에는 긋지 않는다. */
  line?: boolean;
  /** 이 방의 상태를 확인하지 못했다 — 「대기」「청소 중」 대신 이 글(「확인 중」)을 쓴다. */
  checking?: string;
};

/** 목록의 방 한 줄 — 번호 원 · 이름 · 체크인 글 · 상태. 고른 줄은 옅은 바탕만(왼쪽 막대 없음). */
export function RoomRow({ room, number, c, onPress, selected = false, line = true, checking }: RowProps) {
  const state = checking ?? stateText(room, c);
  const off = room.skipReason !== null;
  const quiet = off || room.status === 'done';
  const label = [number, room.roomName, room.bigRoom ? c.bigRoom : null, room.checkInText, state].filter(Boolean).join(', ');
  const inside = (
    <>
      <View style={[styles.rowNumber, off ? styles.rowNumberOff : room.status === 'done' && styles.rowNumberDone]}>
        <AppText style={[styles.rowNumberText, quiet && styles.rowNumberTextOff]}>{number}</AppText>
      </View>
      <View style={[styles.rowMain, !line && styles.noLineColor]}>
        <View style={styles.rowText}>
          <AppText style={[styles.rowName, off && styles.rowNameOff]}>
            {room.roomName}
            {room.bigRoom ? <AppText style={styles.rowTag}>{`  ${c.bigRoom}`}</AppText> : null}
          </AppText>
          {room.checkInText ? (
            <AppText numberOfLines={1} style={styles.rowSub}>
              {room.checkInText}
            </AppText>
          ) : null}
        </View>
        <AppText style={[styles.rowState, quiet && styles.rowStateOff]}>{state}</AppText>
      </View>
    </>
  );
  if (!onPress)
    return (
      <View testID={`rooms-row-${number}`} accessible accessibilityLabel={label} style={styles.row}>
        {inside}
      </View>
    );
  return (
    <Press testID={`rooms-row-${number}`} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={onPress} scaleTo={0.99} style={styles.rowPick} contentStyle={[styles.row, styles.rowPickBody, selected && styles.rowOn]}>
      {inside}
    </Press>
  );
}

/** 끝난 방 한 줄 — 체크 원 · 이름 · 같이 한 사람, 누르면 기록으로. */
export function DoneRow({ room, c, last, onPress }: { room: AppMyRoom; c: CleaningCopy; last: boolean; onPress: () => void }) {
  const mates = withText(room, c);
  return (
    <Press accessibilityRole="link" accessibilityLabel={`${room.roomName}, ${stateText(room, c)}, ${mates}`} onPress={onPress} scaleTo={0.99} contentStyle={styles.done} pressedStyle={styles.pressed}>
      <View style={styles.doneMark}>
        <Check size={14} strokeWidth={3} color={shf.offInk} />
      </View>
      <View style={[styles.doneMain, last && styles.noLine]}>
        <AppText style={styles.doneName}>{room.roomName}</AppText>
        <AppText numberOfLines={1} style={styles.doneWith}>
          {mates}
        </AppText>
        <ChevronRight size={18} color={shf.chevron} />
      </View>
    </Press>
  );
}

type StaleProps = { stale: AppMyRoomsStale; c: CleaningCopy; sending: Sending | null; locked: boolean; side: boolean; onClose: (cleaned: boolean) => void };

/** 끝내지 못한 지난 청소 — 닫아야 오늘 방을 시작할 수 있다. 날짜 · 시각 글자는 서버가 준 것. `side` = 단추를 나란히(폴드부터). */
export function StaleCard({ stale, c, sending, locked, side, onClose }: StaleProps) {
  const closing = sending?.write === 'close' ? sending.cleaned : null;
  const busy = sending !== null || locked;
  const body = fill(c.staleBody, { room: stale.roomName, date: stale.dateLabel, time: stale.startedTimeLabel });
  return (
    <View testID="rooms-stale" accessibilityRole="alert" style={styles.stale}>
      <AppText accessibilityRole="header" style={styles.staleHead}>
        {c.staleHead}
      </AppText>
      <AppText style={styles.staleBody}>{body}</AppText>
      <AppText style={styles.staleHint}>{c.staleHint}</AppText>
      <View style={side ? styles.staleSide : styles.staleStack}>
        <Pill testID="rooms-stale-cleaned" tone="pri" label={closing === true ? c.staleClosing : c.staleCleaned} onPress={() => onClose(true)} wide={!side} disabled={busy} busy={closing === true} />
        <Pill testID="rooms-stale-not" tone="gray" label={closing === false ? c.staleClosing : c.staleNotCleaned} onPress={() => onClose(false)} wide={!side} disabled={busy} busy={closing === false} />
      </View>
    </View>
  );
}

/** 구역을 못 읽었을 때 — 「없음」이 아니라 「못 읽음」이라고 말한다(웹에 없는 앱만의 줄 — 지난 기록 줄과 같은 모양). */
export function Unread({ title, body, retry, onRetry, busy, testID }: { title: string; body?: string; retry: string; onRetry: () => void; busy: boolean; testID: string }) {
  return (
    <Notice text={title}>
      <View testID={testID}>
        <AppText style={styles.unreadTitle}>{title}</AppText>
        {body ? <AppText style={styles.staleBody}>{body}</AppText> : null}
        <TextButton testID={`${testID}-retry`} label={retry} onPress={onRetry} disabled={busy} />
      </View>
    </Notice>
  );
}

const LINE = { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: ui.separator } as const;

const styles = StyleSheet.create({
  separator: { height: StyleSheet.hairlineWidth, minHeight: 0.5, backgroundColor: ui.separator },
  noLine: { borderBottomWidth: 0 },
  noLineColor: { borderBottomColor: 'transparent' },
  pressed: { backgroundColor: ui.pressFill },
  dim: { opacity: 0.5 },
  busy: { opacity: 0.7 },

  cap: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingBottom: 4 },
  capText: { flexShrink: 1, ...leading(13), lineHeight: 18, color: shf.muted },
  capLive: { color: shf.live, fontWeight: '600' },
  liveDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: shf.primary },

  textButton: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-start' },
  link: { fontSize: 17, lineHeight: 22, color: shf.primary },
  other: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  otherCentered: { justifyContent: 'center' },
  otherText: { flex: 1, ...leading(15), color: shf.primary },

  pillWide: { alignSelf: 'stretch' },
  pillFit: { alignSelf: 'flex-start', maxWidth: '100%' },
  pill: { minHeight: 50, paddingHorizontal: 28, paddingVertical: 8, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  pillText: { fontSize: 17, lineHeight: 22, fontWeight: '600', textAlign: 'center' },
  note: { minHeight: 50, ...leading(15), color: shf.muted, textAlignVertical: 'center', paddingVertical: 14 },
  noteWide: { textAlign: 'center' },

  bar: { flexDirection: 'row', gap: 4 },
  barPiece: { flex: 1, height: 4, borderRadius: 2, backgroundColor: shf.piece },
  barDone: { backgroundColor: shf.primary },

  nameLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10, paddingBottom: 6 },
  name: { fontSize: 56, lineHeight: 64, fontWeight: '700', letterSpacing: -1.12, color: shf.ink, flexShrink: 1, ...NUMBERS },
  nameTag: { fontSize: 17, lineHeight: 22, color: shf.muted },

  timer: { gap: 14, paddingTop: 2, paddingBottom: 14, ...LINE },
  timerPane: { paddingTop: 0, paddingHorizontal: 4, borderBottomWidth: 0 },
  timerRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10 },
  timerText: { fontSize: 34, lineHeight: 41, fontWeight: '600', color: shf.live, ...NUMBERS },
  timerNote: { ...leading(15), color: shf.muted, ...NUMBERS },
  quick: { flexDirection: 'row', gap: 10 },
  quickCell: { flex: 1 },
  quickLink: { minHeight: 44, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 12, backgroundColor: shf.quick, alignItems: 'center', justifyContent: 'center' },
  onPane: { backgroundColor: shf.white },
  quickText: { ...leading(15), fontWeight: '500', color: shf.ink, textAlign: 'center' },

  fact: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingVertical: 6, ...LINE },
  factPane: { paddingRight: 16 },
  factKey: { minWidth: 88, maxWidth: '50%', ...leading(15), color: shf.muted },
  factValue: { flex: 1, fontSize: 17, lineHeight: 22, color: shf.ink, ...NUMBERS },
  factBox: { flex: 1 },
  factQuiet: { fontSize: 17, lineHeight: 22, color: shf.muted },
  factFail: { fontSize: 17, lineHeight: 22, color: look.failInk },
  codeOpen: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 16 },
  codeBox: { flexShrink: 1 },
  code: { fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: 1, color: shf.ink, ...NUMBERS },
  mapText: { flex: 1, fontSize: 17, lineHeight: 22, color: shf.primary },
  mapCard: { paddingVertical: 0, paddingHorizontal: 16, borderBottomWidth: 0, borderRadius: 12, backgroundColor: shf.white },
  inlineAction: { paddingTop: 16 },

  paneBody: { gap: 20 },
  paneHead: { paddingHorizontal: 4 },
  paneCap: { ...leading(15), color: shf.muted },
  paneList: { paddingLeft: 16, borderRadius: 12, backgroundColor: shf.white },

  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 64 },
  rowPick: { marginHorizontal: -12 },
  rowPickBody: { paddingHorizontal: 12, borderRadius: 12 },
  rowOn: { backgroundColor: shf.picked },
  rowNumber: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: shf.primary },
  rowNumberDone: { backgroundColor: shf.piece },
  rowNumberOff: { backgroundColor: shf.skipFill },
  rowNumberText: { fontSize: 14, lineHeight: 18, fontWeight: '600', color: shf.white, ...NUMBERS },
  rowNumberTextOff: { color: shf.offInk },
  rowMain: { flex: 1, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, ...LINE },
  rowText: { flex: 1, gap: 2 },
  rowName: { fontSize: 17, lineHeight: 22, color: shf.ink, ...NUMBERS },
  rowNameOff: { color: shf.muted },
  rowTag: { ...leading(15), color: shf.muted },
  rowSub: { ...leading(15), lineHeight: 20, color: shf.muted },
  rowState: { ...leading(15), color: shf.primary, flexShrink: 0 },
  rowStateOff: { color: shf.muted, flexShrink: 1, maxWidth: '48%', textAlign: 'right' },

  done: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 },
  doneMark: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: shf.piece },
  doneMain: { flex: 1, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, ...LINE },
  doneName: { fontSize: 17, lineHeight: 22, color: shf.ink, ...NUMBERS },
  doneWith: { flex: 1, ...leading(15), color: shf.muted },

  stale: { gap: 12 },
  staleHead: { fontSize: 17, lineHeight: 22, fontWeight: '600', color: shf.warnInk },
  staleBody: { ...leading(15), lineHeight: 20, color: shf.body },
  staleHint: { ...leading(13), lineHeight: 18, color: shf.muted },
  staleStack: { gap: 8 },
  staleSide: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  unreadTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600', color: shf.warnInk, marginBottom: 4 },
});
