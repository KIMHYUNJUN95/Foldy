// 「청소 현황」의 부품 — 모양 · 수치는 웹(src/components/mobile/cleaning-board/*)을 그대로 옮겼다.
// 무엇을 그릴지는 `../boardView.ts` 가 정한다. 여기에는 자료를 읽거나 보내는 코드가 없다.
import { ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, StyleSheet, View, type TextStyle } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import type { AppCleaningBoardPerson, AppCleaningBoardRow, AppCleaningBoardSummary } from '../../core/contract';
import { fill, type CleaningCopy, type Copy } from '../../i18n/copy';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import {
  BOARD_FILTERS,
  changeOf,
  changed,
  fillBoard,
  filterCount,
  filterLabel,
  orderCandidates,
  percentDone,
  personLock,
  personSub,
  ringOf,
  rowLabel,
  saveLabel,
  sheetHead,
  stateText,
  whoText,
  type BoardFilter,
  type BoardGroup,
  type Change,
} from '../boardView';
import { brd, shf } from '../look';

const NUMBERS: TextStyle = { fontVariant: ['tabular-nums'] };
const RING = 2 * Math.PI * 9;

/** 줄 앞의 상태 그림(22) — 끝남 · 청소 중(고리) · 대기 · 담당 없음. 뜻은 줄의 이름표가 읽는다. */
export function KindIcon({ row, nowMs }: { row: AppCleaningBoardRow; nowMs: number }) {
  if (row.kind === 'done')
    return (
      <Svg width={22} height={22} viewBox="0 0 22 22">
        <Circle cx={11} cy={11} r={10} fill={shf.primary} />
        <Path d="M6.5 11.3l3 3 6-6.6" stroke={shf.white} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </Svg>
    );
  if (row.kind === 'progress')
    return (
      <Svg width={22} height={22} viewBox="0 0 22 22">
        <Circle cx={11} cy={11} r={9} stroke={brd.ringTrack} strokeWidth={2.4} fill="none" />
        <Circle cx={11} cy={11} r={9} stroke={shf.primary} strokeWidth={2.4} strokeLinecap="round" fill="none" strokeDasharray={`${RING * ringOf(row, nowMs)} ${RING}`} transform="rotate(-90 11 11)" />
      </Svg>
    );
  if (row.kind === 'waiting')
    return (
      <Svg width={22} height={22} viewBox="0 0 22 22">
        <Circle cx={11} cy={11} r={9} stroke={shf.icon} strokeWidth={1.6} fill="none" />
      </Svg>
    );
  return (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      <Circle cx={11} cy={11} r={10} fill={shf.warnDot} />
      <Path d="M11 6.5v5.5" stroke={shf.white} strokeWidth={2} strokeLinecap="round" fill="none" />
      <Circle cx={11} cy={15.4} r={1.3} fill={shf.white} />
    </Svg>
  );
}

const PIECES = [
  ['done', shf.primary],
  ['progress', brd.progressPiece],
  ['waiting', brd.waitPiece],
  ['open', shf.warnDot],
] as const;

/** 진행 요약 — 「12곳 중 5곳」 · % · 네 색 막대. 숫자는 한 덩어리로 읽는다. */
export function Summary({ summary, c, t }: { summary: AppCleaningBoardSummary; c: CleaningCopy; t: Copy }) {
  const pct = percentDone(summary);
  const line = fillBoard(c.boardProgress, { n: summary.total, d: summary.done });
  const parts = BOARD_FILTERS.filter((filter) => filter !== 'all').map((filter) => `${filterLabel(c, filter)} ${filterCount(summary, filter)}`);
  return (
    <View testID="board-summary" style={styles.summary} accessible accessibilityRole="text" accessibilityLabel={[line, fill(t.boardSummaryLabel, { pct }), ...parts].join(', ')}>
      <View style={styles.summaryLine}>
        <AppText style={styles.summaryText}>{line}</AppText>
        <AppText style={styles.summaryPct}>{`${pct}%`}</AppText>
      </View>
      <View style={styles.bar}>
        {PIECES.map(([kind, color]) => (summary[kind] > 0 ? <View key={kind} style={[styles.barPiece, { flexGrow: summary[kind], backgroundColor: color }]} /> : null))}
      </View>
    </View>
  );
}

const DOTS: Record<Exclude<BoardFilter, 'all'>, string> = { done: shf.primary, progress: brd.progressPiece, waiting: shf.icon, open: shf.warnDot };

/** 상태 거르기 — 가로로 밀어 본다. 고른 것은 옅은 바탕만. */
export function Filters({ summary, value, onChange, c, side }: { summary: AppCleaningBoardSummary; value: BoardFilter; onChange: (filter: BoardFilter) => void; c: CleaningCopy; side: number }) {
  return (
    <ScrollView
      horizontal
      testID="board-filters"
      accessibilityRole="tablist"
      accessibilityLabel={c.boardFilterLabel}
      showsHorizontalScrollIndicator={false}
      scrollsToTop={false}
      style={{ marginHorizontal: -side }}
      contentContainerStyle={[styles.filters, { paddingHorizontal: side - 8 }]}
    >
      {BOARD_FILTERS.map((filter) => {
        const on = filter === value;
        const count = filterCount(summary, filter);
        return (
          <Press
            key={filter}
            testID={`board-filter-${filter}`}
            accessibilityRole="tab"
            accessibilityLabel={`${filterLabel(c, filter)} ${count}`}
            accessibilityState={{ selected: on }}
            onPress={() => onChange(filter)}
            contentStyle={[styles.filter, on && styles.filterOn]}
          >
            {filter === 'all' ? null : <View style={[styles.filterDot, { backgroundColor: DOTS[filter] }]} />}
            <AppText style={styles.filterText}>{filterLabel(c, filter)}</AppText>
            <AppText style={styles.filterCount}>{count}</AppText>
          </Press>
        );
      })}
    </ScrollView>
  );
}

export type RowHands = {
  c: CleaningCopy;
  t: Copy;
  nowMs: number;
  /** 좁은 화면 — 담당이 둘 이상이면 「첫 사람 +N」. */
  narrow: boolean;
  /** 고른 줄(태블릿). */
  pickedKey: string | null;
  /** 확인 중이라 잠근 방. */
  unsettledKey: string | null;
  /** 담당을 바꿀 수 있는 상태인가 — 사람 목록을 못 읽었으면 아니다. */
  canEdit: boolean;
  onPick: (row: AppCleaningBoardRow) => void;
};

/** 방 한 줄 — 바꿀 수 있으면 줄 전체가 단추다. 담당 없는 방은 오른쪽에 「넣기」. */
export function BoardRow({ row, line, c, t, nowMs, narrow, pickedKey, unsettledKey, canEdit, onPick }: RowHands & { row: AppCleaningBoardRow; line: boolean }) {
  const checking = row.roomKey === unsettledKey;
  const pressable = row.editable && canEdit && !checking;
  const selected = row.roomKey === pickedKey;
  const open = row.kind === 'open';
  const who = narrow && row.people.length > 1 ? `${row.people[0].name} +${row.people.length - 1}` : whoText(row, c);
  const state = checking ? t.roomsChecking : stateText(row, nowMs, c);
  const label = checking ? `${rowLabel(row, nowMs, c)}, ${t.boardRoomUnsure}` : rowLabel(row, nowMs, c);
  const inside = (
    <>
      <KindIcon row={row} nowMs={nowMs} />
      <AppText style={styles.room}>{row.roomName}</AppText>
      <View style={styles.whoBox}>
        <AppText style={[styles.who, open && styles.whoOpen, row.kind === 'done' && styles.whoDone]}>{who}</AppText>
        {open && row.checkInText ? <AppText style={styles.small}>{row.checkInText}</AppText> : null}
      </View>
      {open && !checking ? (
        row.editable ? (
          <View testID={`board-put-${row.roomKey}`} style={[styles.put, !pressable && styles.dim]}>
            <AppText style={styles.putText}>{c.boardAdd}</AppText>
          </View>
        ) : null
      ) : (
        <AppText style={[styles.state, row.kind === 'progress' && !checking && styles.stateLive]}>{state}</AppText>
      )}
      {line ? <View style={styles.rowLine} /> : null}
    </>
  );
  if (!pressable)
    return (
      <View testID={`board-row-${row.roomKey}`} accessible accessibilityRole="text" accessibilityLabel={label} style={styles.row}>
        {inside}
      </View>
    );
  return (
    <Press
      testID={`board-row-${row.roomKey}`}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={fill(t.boardPutFor, { room: row.roomName })}
      accessibilityState={{ selected }}
      onPress={() => onPick(row)}
      scaleTo={0.99}
      style={styles.rowBleed}
      contentStyle={[styles.row, styles.rowInset, selected && styles.rowOn]}
      pressedStyle={selected ? undefined : styles.pressed}
    >
      {inside}
    </Press>
  );
}

/** 건물 한 묶음 — 머리(건물 · 끝난 수)와 줄들. 고른 줄과 그 윗줄은 구분선을 긋지 않는다. */
export function Building({ group, hands }: { group: BoardGroup; hands: RowHands }) {
  return (
    <View testID={`board-group-${group.buildingKey}`}>
      <View style={styles.groupHead}>
        <AppText accessibilityRole="header" style={styles.groupName}>
          {group.buildingLabel}
        </AppText>
        <AppText style={styles.groupCount}>{fillBoard(hands.c.boardProgress, { n: group.total, d: group.done })}</AppText>
      </View>
      {group.rows.map((row, index) => {
        const on = row.roomKey === hands.pickedKey;
        const beforeOn = group.rows[index + 1]?.roomKey === hands.pickedKey;
        return <BoardRow key={row.roomKey} row={row} line={!on && !beforeOn && index < group.rows.length - 1} {...hands} />;
      })}
    </View>
  );
}

/** 아래 링크 상자 — 청소 기록 · 내 청소 하기(웹 화면으로 연다). */
export function Links({ items }: { items: { label: string; testID: string; onPress: () => void }[] }) {
  return (
    <View style={styles.links}>
      {items.map((item, index) => (
        <Press key={item.testID} testID={item.testID} accessibilityRole="link" accessibilityLabel={item.label} onPress={item.onPress} scaleTo={0.99} contentStyle={styles.linkRow} pressedStyle={styles.linkPressed}>
          <AppText style={styles.linkText}>{item.label}</AppText>
          <ChevronRight size={18} color={shf.chevron} />
          {index < items.length - 1 ? <View style={styles.linkLine} /> : null}
        </Press>
      ))}
    </View>
  );
}

const LOAD_BARS = 4;

function PersonRow({ person, row, c, t, on, line, disabled, onToggle }: { person: AppCleaningBoardPerson; row: AppCleaningBoardRow; c: CleaningCopy; t: Copy; on: boolean; line: boolean; disabled: boolean; onToggle: () => void }) {
  const lock = personLock(person, row);
  const off = lock !== null || disabled;
  const sub = personSub(person, row, c);
  const bars = Math.max(LOAD_BARS, person.rooms.length);
  return (
    <Press
      testID={`board-person-${person.userId}`}
      accessibilityRole="checkbox"
      accessibilityLabel={`${person.name}, ${sub}, ${fill(t.boardPersonLoad, { n: person.load })}`}
      accessibilityState={{ checked: on, disabled: off }}
      disabled={off}
      onPress={onToggle}
      scaleTo={0.99}
      contentStyle={[styles.person, lock !== null && styles.locked]}
      pressedStyle={styles.pressed}
    >
      <View style={styles.personText}>
        <AppText style={styles.personName}>{person.name}</AppText>
        <AppText style={styles.small}>{sub}</AppText>
      </View>
      <View style={styles.load}>
        {Array.from({ length: bars }, (_, index) => (
          <View key={index} style={[styles.loadBar, index < person.rooms.length && styles.loadBarOn]} />
        ))}
      </View>
      <View style={[styles.check, on && styles.checkOn]}>
        {on ? (
          <Svg width={14} height={14} viewBox="0 0 14 14">
            <Path d="M3 7.3l2.6 2.6L11 4.4" stroke={shf.white} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </Svg>
        ) : null}
      </View>
      {line ? <View style={styles.personLine} /> : null}
    </Press>
  );
}

export type AssignProps = {
  row: AppCleaningBoardRow;
  people: readonly AppCleaningBoardPerson[];
  c: CleaningCopy;
  t: Copy;
  /** 이 방을 저장하는 중. */
  saving: boolean;
  /** 어느 방이든 저장하는 중 — 한 번에 하나만 저장하니 다른 방의 단추도 잠근다. */
  busy: boolean;
  onSave: (row: AppCleaningBoardRow, change: Change) => void;
};

/** 배정 판의 상태(누구를 골랐나 · 미신청을 펼쳤나) — 머리 · 목록 · 단추를 시트와 오른쪽 칸이 다르게 놓는다. */
export function useAssign({ row, people, c, t, saving, busy, onSave }: AssignProps) {
  const locked = saving || busy;
  const [picked, setPicked] = useState<string[]>(() => row.people.map((person) => person.userId));
  const [more, setMore] = useState(false);
  // 밖에서 이 방의 담당이 바뀌었다(남이 넣음 · 내 저장이 끝남) — 고른 것을 새 담당으로 되돌린다. 옛 표시로 남의 배정을 빼지 않게.
  const sign = `${row.roomKey}|${row.people.map((person) => person.userId).join(',')}`;
  const [seen, setSeen] = useState(sign);
  if (seen !== sign) {
    setSeen(sign);
    setPicked(row.people.map((person) => person.userId));
    setMore(false);
  }
  const head = sheetHead(row, c);
  const { today, others } = orderCandidates(people, row);
  const change = changeOf(row, picked);
  const dirty = changed(change);
  const toggle = (userId: string) => setPicked((current) => (current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId]));
  const list = (group: AppCleaningBoardPerson[]) =>
    group.map((person, index) => <PersonRow key={person.userId} person={person} row={row} c={c} t={t} on={picked.includes(person.userId)} line={index < group.length - 1} disabled={locked} onToggle={() => toggle(person.userId)} />);
  return {
    header: (
      <View style={styles.head}>
        <AppText style={[styles.headCap, head.warn && styles.headWarn]}>{head.cap}</AppText>
        <AppText accessibilityRole="header" style={styles.headTitle}>
          {head.title}
        </AppText>
        <AppText style={styles.headBody}>{head.body}</AppText>
      </View>
    ),
    body: (
      <View>
        <AppText accessibilityRole="header" style={styles.peopleHead}>
          {c.boardPeopleHead}
        </AppText>
        {today.length ? list(today) : <AppText style={styles.noPeople}>{c.boardNoPeople}</AppText>}
        {others.length && !more ? (
          <Press testID="board-more" accessibilityRole="button" accessibilityLabel={fillBoard(c.boardOthers, { n: others.length })} accessibilityState={{ expanded: false }} onPress={() => setMore(true)} contentStyle={styles.more} pressedStyle={styles.pressed}>
            <AppText style={styles.moreText}>{fillBoard(c.boardOthers, { n: others.length })}</AppText>
          </Press>
        ) : null}
        {others.length && more ? <View testID="board-others">{list(others)}</View> : null}
      </View>
    ),
    footer: (
      <View style={styles.foot}>
        <Press
          testID="board-save"
          accessibilityRole="button"
          accessibilityLabel={locked ? t.boardSaving : saveLabel(c, row, change, people)}
          accessibilityState={{ disabled: !dirty || locked, busy: locked }}
          disabled={!dirty || locked}
          onPress={() => onSave(row, change)}
          contentStyle={[styles.cta, !dirty && styles.ctaOff, locked && styles.busy]}
        >
          <AppText style={[styles.ctaText, !dirty && styles.ctaTextOff]}>{locked ? t.boardSaving : saveLabel(c, row, change, people)}</AppText>
        </Press>
        <AppText style={styles.willShow}>{c.boardWillShow}</AppText>
      </View>
    ),
  };
}

/** 태블릿 오른쪽 칸의 배정 판 — 머리 · 사람 · 단추를 차례로. */
export function AssignPane(props: AssignProps) {
  const { header, body, footer } = useAssign(props);
  return (
    <View testID="board-assign" style={styles.paneStack}>
      {header}
      {body}
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: { backgroundColor: ui.pressFill },
  dim: { opacity: 0.5 },
  busy: { opacity: 0.7 },
  summary: { gap: 10 },
  summaryLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 10 },
  summaryText: { fontSize: 22, lineHeight: 28, fontWeight: '600', color: shf.ink, ...NUMBERS },
  summaryPct: { fontSize: 15, lineHeight: 20, color: shf.muted, ...NUMBERS },
  bar: { flexDirection: 'row', height: 8, gap: 2, borderRadius: 4, overflow: 'hidden', backgroundColor: shf.quick },
  barPiece: { minWidth: 4, flexBasis: 0, borderRadius: 4 },
  filters: { gap: 4 },
  filter: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, borderRadius: 10 },
  filterOn: { backgroundColor: shf.quick },
  filterDot: { width: 8, height: 8, borderRadius: 4 },
  filterText: { fontSize: 15, lineHeight: 20, color: shf.muted },
  filterCount: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: shf.ink, ...NUMBERS },
  groupHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 10, paddingBottom: 4 },
  groupName: { flexShrink: 1, fontSize: 13, lineHeight: 18, fontWeight: '600', color: shf.muted },
  groupCount: { fontSize: 13, lineHeight: 18, color: shf.muted, ...NUMBERS },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  // 누르는 줄은 바탕이 글자 바깥 8 에서 시작한다(글자 자리는 그대로).
  rowBleed: { marginHorizontal: -8 },
  rowInset: { paddingHorizontal: 8, borderRadius: 12 },
  rowOn: { backgroundColor: shf.picked },
  // 공용 구분선 — 글자가 시작하는 자리(그림 22 + 간격 12)부터.
  rowLine: { position: 'absolute', left: 34, right: 0, bottom: 0, height: StyleSheet.hairlineWidth, minHeight: 0.5, backgroundColor: ui.separator },
  room: { minWidth: 52, maxWidth: '45%', flexShrink: 1, fontSize: 17, lineHeight: 22, fontWeight: '600', color: shf.ink, ...NUMBERS },
  whoBox: { flex: 1, minWidth: 0 },
  who: { fontSize: 15, lineHeight: 20, color: brd.who },
  whoOpen: { fontWeight: '600', color: shf.warnInk },
  whoDone: { color: shf.muted },
  small: { fontSize: 13, lineHeight: 18, color: shf.muted },
  state: { flexShrink: 0, maxWidth: '40%', fontSize: 15, lineHeight: 20, color: shf.muted, textAlign: 'right', ...NUMBERS },
  stateLive: { fontWeight: '600', color: shf.live },
  put: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999, backgroundColor: shf.picked },
  putText: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: shf.live },
  links: { borderRadius: 12, backgroundColor: shf.quick, overflow: 'hidden' },
  linkRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 16, paddingRight: 12, paddingVertical: 6 },
  linkPressed: { backgroundColor: shf.piece },
  linkText: { flex: 1, fontSize: 17, lineHeight: 22, color: shf.ink },
  linkLine: { position: 'absolute', left: 16, right: 0, bottom: 0, height: StyleSheet.hairlineWidth, minHeight: 0.5, backgroundColor: ui.separator },
  head: { gap: 4 },
  headCap: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: shf.muted },
  headWarn: { color: shf.warnInk },
  headTitle: { fontSize: 22, lineHeight: 28, fontWeight: '600', color: shf.ink },
  headBody: { fontSize: 15, lineHeight: 20, color: shf.muted },
  peopleHead: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: shf.muted, paddingBottom: 4 },
  noPeople: { fontSize: 15, lineHeight: 20, color: shf.muted, paddingVertical: 12 },
  person: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  locked: { opacity: 0.55 },
  personText: { flex: 1, minWidth: 0 },
  personName: { fontSize: 17, lineHeight: 22, fontWeight: '600', color: shf.ink },
  personLine: { position: 'absolute', left: 0, right: 0, bottom: 0, height: StyleSheet.hairlineWidth, minHeight: 0.5, backgroundColor: ui.separator },
  load: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  loadBar: { width: 5, height: 14, borderRadius: 2, backgroundColor: brd.offFill },
  loadBarOn: { backgroundColor: brd.progressPiece },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, borderColor: shf.icon, alignItems: 'center', justifyContent: 'center' },
  checkOn: { borderColor: shf.primary, backgroundColor: shf.primary },
  more: { minHeight: 48, justifyContent: 'center' },
  moreText: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: shf.primary },
  foot: { gap: 10 },
  cta: { minHeight: 50, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 14, backgroundColor: shf.primary },
  ctaOff: { backgroundColor: brd.offFill },
  ctaText: { fontSize: 17, lineHeight: 22, fontWeight: '600', color: shf.white, textAlign: 'center' },
  ctaTextOff: { color: brd.offInk },
  willShow: { fontSize: 13, lineHeight: 18, color: shf.muted, textAlign: 'center' },
  paneStack: { gap: 16 },
});
