// 근태 홈의 왼쪽 칸 — 상태마다 고리와 단추. 규칙은 `attendance/view.ts` · `gate.ts`, 모습은 웹 attendance-home.tsx · clock-in-gate-panel.tsx.
import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeIn, Keyframe } from 'react-native-reanimated';

import type { AppAttendanceClock } from '../../core/contract';
import { fill, type AttendanceCopy } from '../../i18n/copy';
import { Notice } from '../../messages/ui/common';
import { AppText } from '../../ui/AppText';
import { gateView, nextGateTick } from '../gate';
import { leading, look, tight, warn } from '../look';
import type { AttendanceGate } from '../parse';
import type { BreakAction } from '../store';
import { breakOrdinal, leftParts, minutesText, ringSpoken, ringTimes, sourceText } from '../view';
import { ActionButton, Icon, TwoButtons, useServerTime } from './parts';
import { IdleRing, Ring } from './Ring';

export type PanelActions = {
  /** 촬영 화면을 연다(지금은 웹, 묶음 3 부터 네이티브). */
  onPunch: (mode: 'in' | 'out') => void;
  onBreak: (action: BreakAction) => void;
  onRetry: () => void;
  onTick: () => void;
};
type Shared = { t: AttendanceCopy; now: () => number; running: boolean; reduced: boolean; actions: PanelActions };

/** 초가 바뀌는 때는 센 시작에 맞춘다 — 서버 시계의 초에 맞추면 숫자가 늦게 넘어간다. */
const everySecond = (startedAt: string | null) => (at: number) => 1000 - (((at - (startedAt ? Date.parse(startedAt) : 0)) % 1000) + 1000) % 1000;

function Info({ rows }: { rows: { label: string; value: string; numbers: boolean }[] }) {
  return (
    <View style={styles.info}>
      {rows.map(({ label, value, numbers }) => (
        <View key={label} accessible accessibilityLabel={`${label}, ${value}`} style={styles.infoCell}>
          <AppText style={styles.infoLabel}>{label}</AppText>
          <AppText numbers={numbers} style={styles.infoValue}>
            {value}
          </AppText>
        </View>
      ))}
    </View>
  );
}

function RingState({ text, rest }: { text: string; rest: boolean }) {
  return (
    <View style={styles.state}>
      <View style={[styles.halo, rest && styles.haloRest]}>
        <View style={[styles.dot, rest && styles.dotRest]} />
      </View>
      <AppText style={[styles.stateText, rest && styles.stateRest]}>{text}</AppText>
    </View>
  );
}

export function OpenPanel({ t, clock, sending, now, running, reduced, actions }: Shared & { clock: AppAttendanceClock; sending: BreakAction | null }) {
  const rest = clock.state === 'on_break';
  const { clockInAt, openBreakStartedAt } = clock;
  const wait = useCallback((at: number) => everySecond(openBreakStartedAt ?? clockInAt)(at), [clockInAt, openBreakStartedAt]);
  const times = ringTimes(clock, useServerTime(now, running, wait));
  const busy = sending !== null;
  const ring = (
    <Ring pct={times.pct} tone={rest ? 'rest' : 'work'} reduced={reduced} label={ringSpoken(t, clock, times)}>
      <RingState text={rest ? t.ringOnBreak : t.ringWorking} rest={rest} />
      <AppText numbers numberOfLines={1} adjustsFontSizeToFit style={styles.big}>
        {times.big}
        {times.sec === null ? null : (
          <AppText numbers style={styles.sec}>
            :{times.sec}
          </AppText>
        )}
      </AppText>
      <AppText style={styles.ringLabel}>{rest ? t.ringWorkLabel : `${t.ringAccumLabel} · ${t.ringScaleNote}`}</AppText>
    </Ring>
  );
  if (rest) {
    return (
      <View>
        <View accessible accessibilityLabel={`${t.ringOnBreak}, ${t.breakWarning}`} style={styles.banner}>
          <Icon name="coffee" color={warn} size={18} />
          <View style={styles.fill}>
            <AppText style={styles.bannerTitle}>{t.ringOnBreak}</AppText>
            <AppText style={styles.bannerBody}>{t.breakWarning}</AppText>
          </View>
          <AppText numbers style={styles.bannerTime}>
            {times.breakNow}
          </AppText>
        </View>
        {ring}
        <Info
          rows={[
            { label: t.breakTotal, value: times.breakTotal, numbers: true },
            { label: t.breakCount, value: breakOrdinal(t, clock.breakCount), numbers: false },
          ]}
        />
        <ActionButton kind="off" icon="logout" label={t.clockOutDisabled} style={styles.offGap} />
        <ActionButton kind="main" icon="play" label={t.endBreak} disabled={busy} busy={busy} onPress={() => actions.onBreak('end')} />
      </View>
    );
  }
  return (
    <View>
      <View style={styles.hero}>{ring}</View>
      <Info
        rows={[
          { label: t.clockInSite, value: clock.siteName, numbers: false },
          { label: t.clockInTime, value: clock.clockInTimeLabel || '—', numbers: true },
        ]}
      />
      <TwoButtons>
        <ActionButton kind="soft" label={t.startBreak} disabled={busy} busy={busy} onPress={() => actions.onBreak('start')} style={styles.fill} />
        <ActionButton kind="main" label={t.clockOut} disabled={busy} onPress={() => actions.onPunch('out')} style={styles.fill} />
      </TwoButtons>
    </View>
  );
}

/** 출근 · 휴게 줄을 못 읽음 — 근무 중인지 모른다고 말하고, 두 단추를 같은 무게로 둔다. */
export function UnreadPanel({ t, busy, actions }: { t: AttendanceCopy; busy: boolean; actions: PanelActions }) {
  return (
    <View>
      <Notice text={t.loadError}>
        <AppText style={styles.unread}>{t.loadError}</AppText>
      </Notice>
      <ActionButton kind="main" label={busy ? t.retrying : t.retry} busy={busy} disabled={busy} onPress={actions.onRetry} />
      <TwoButtons style={styles.unreadGap}>
        <ActionButton kind="soft" label={t.clockIn} onPress={() => actions.onPunch('in')} style={styles.fill} />
        <ActionButton kind="soft" label={t.clockOut} onPress={() => actions.onPunch('out')} style={styles.fill} />
      </TwoButtons>
    </View>
  );
}

export function IdlePanel({ gate, busy, ...shared }: Shared & { gate: AttendanceGate | null; busy: boolean }) {
  const { t, reduced, actions } = shared;
  if (gate) return <GatePanel gate={gate} busy={busy} {...shared} />;
  return (
    <View>
      <View style={styles.hero}>
        <IdleRing text={t.ringIdleLabel} reduced={reduced} />
      </View>
      <ActionButton kind="main" icon="qr" label={t.clockIn} onPress={() => actions.onPunch('in')} />
    </View>
  );
}

/** 웹 `cgate-open` — 잠긴 것이 열리는 순간. */
const OPENED = new Keyframe({ 0: { opacity: 0, transform: [{ scale: 0.97 }] }, 100: { opacity: 1, transform: [{ scale: 1 }], easing: Easing.bezier(0.23, 1, 0.32, 1) } }).duration(260);

function GatePanel({ t, gate, now, running, reduced, busy, actions }: Shared & { gate: AttendanceGate; busy: boolean }) {
  const wait = useCallback((at: number) => nextGateTick(gate, at), [gate]);
  const view = gateView(gate, useServerTime(now, running, wait, actions.onTick));
  // 이 화면에서 잠긴 것을 본 뒤에 열렸을 때만 전환 · 안내를 한다. 날이 끝나면 처음부터.
  const [sawLocked, setSawLocked] = useState(view.phase === 'locked');
  if (view.phase !== 'open' && sawLocked !== (view.phase === 'locked')) setSawLocked(view.phase === 'locked');
  const justOpened = view.phase === 'open' && sawLocked;
  useEffect(() => {
    if (justOpened && running) AccessibilityInfo.announceForAccessibility(t.gateNowOpen);
  }, [justOpened, running, t]);

  if (view.phase === 'expired') {
    return (
      <View>
        <View style={styles.hero}>
          <IdleRing text={t.ringIdleLabel} reduced={reduced} />
        </View>
        <ActionButton kind="locked" label={t.gateRecheck} busy={busy} disabled={busy} onPress={actions.onRetry} />
        <View style={styles.note}>
          <AppText style={styles.noteText}>{t.gateDayOver}</AppText>
        </View>
      </View>
    );
  }

  const locked = view.phase === 'locked';
  const source = sourceText(gate.source, t);
  const start = fill(t.gateStartsAt, { time: gate.startLabel });
  const late = !locked && view.lateMinutes > 0 ? minutesText(view.lateMinutes, t) : null;
  const parts = locked ? leftParts(view.left, t) : [];
  const entering = justOpened ? (reduced ? FadeIn.duration(120) : OPENED) : undefined;
  return (
    <View>
      {locked ? (
        <>
          <View style={styles.hero}>
            {/* 마지막 1분은 숫자가 매초 바뀐다 — 화면 읽기에는 여는 시각만 준다. */}
            <Ring pct={view.pct} butt reduced={reduced} label={`${t.ringIdleLabel}, ${t.gateUntilOpen}, ${gate.opensAtLabel}`}>
              <View style={styles.left}>
                {parts.map(([value, unit]) => (
                  <View key={unit} style={styles.leftPart}>
                    <AppText numbers style={[styles.leftNumber, parts.length > 1 && styles.leftNumberTwo]}>
                      {value}
                    </AppText>
                    <AppText style={styles.leftUnit}>{unit}</AppText>
                  </View>
                ))}
              </View>
              <AppText style={styles.ringLabel}>{t.gateUntilOpen}</AppText>
            </Ring>
          </View>
          <ActionButton kind="locked" icon="lock" label={fill(t.gateLockedButton, { time: gate.opensAtLabel })} />
        </>
      ) : (
        <Animated.View key="open" entering={entering}>
          <View style={styles.hero}>
            <IdleRing text={t.ringIdleLabel} reduced={reduced} />
          </View>
          <ActionButton kind="main" icon="qr" label={t.clockIn} onPress={() => actions.onPunch('in')} />
        </Animated.View>
      )}
      {/* 기준 시각은 그날 첫 출근에만 뜻이 있다. */}
      {gate.firstShift ? null : (
        <View style={styles.note}>
          <View accessible accessibilityLabel={[start, source].filter(Boolean).join(', ')} style={styles.start}>
            <AppText style={styles.startText}>{start}</AppText>
            {source ? (
              <View style={styles.source}>
                <AppText style={styles.sourceText}>{source}</AppText>
              </View>
            ) : null}
          </View>
          {locked ? <AppText style={styles.noteText}>{gate.openMinutes > 0 ? fill(t.gateOpensBefore, { n: gate.openMinutes }) : t.gateOpensAtStart}</AppText> : null}
          {late ? (
            <>
              <AppText style={styles.late}>{fill(t.gateLate, { left: late })}</AppText>
              <AppText style={styles.noteText}>{fill(t.gateLateHint, { left: late })}</AppText>
            </>
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hero: { marginBottom: 22 },
  state: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  // 웹은 그림자라 자리를 차지하지 않는다.
  halo: { width: 16, height: 16, margin: -4, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: look.tint },
  haloRest: { backgroundColor: look.warnFill },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: look.primary },
  dotRest: { backgroundColor: warn },
  stateText: { ...leading(15), fontWeight: '600', color: look.primaryInk },
  stateRest: { color: warn },
  big: { ...tight(34), fontWeight: '600', letterSpacing: -0.68, color: look.ink },
  sec: { color: look.sec },
  ringLabel: { ...leading(13), color: look.faint, textAlign: 'center' },
  info: { flexDirection: 'row', marginBottom: 18 },
  infoCell: { flex: 1, alignItems: 'center', paddingHorizontal: 4 },
  infoLabel: { fontSize: 13, lineHeight: 18, color: look.muted, textAlign: 'center' },
  infoValue: { marginTop: 2, fontSize: 17, lineHeight: 22, fontWeight: '600', color: look.ink, textAlign: 'center' },
  offGap: { marginBottom: 8 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 14, marginBottom: 14, borderRadius: 14, backgroundColor: look.warnFill },
  // 웹의 `b` 는 본문(16px) 줄 안에 있어 줄 높이가 24 다.
  bannerTitle: { fontSize: 12.5, lineHeight: 24, fontWeight: '600', color: warn },
  bannerBody: { marginTop: 2, ...leading(11.5), color: look.soft },
  bannerTime: { ...leading(15), fontWeight: '600', color: warn },
  unread: { marginBottom: 16, ...leading(15), color: look.muted, textAlign: 'center' },
  unreadGap: { marginTop: 10 },
  left: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  leftPart: { flexDirection: 'row', alignItems: 'baseline' },
  leftNumber: { ...tight(40), fontWeight: '600', letterSpacing: -0.8, color: look.ink },
  leftNumberTwo: { ...tight(32), letterSpacing: -0.64 },
  leftUnit: { ...tight(18), fontWeight: '600', color: look.muted },
  note: { marginTop: 14, alignItems: 'center', gap: 6 },
  noteText: { fontSize: 13, lineHeight: 19, color: look.muted, textAlign: 'center' },
  start: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', rowGap: 4, columnGap: 8 },
  startText: { fontSize: 14, lineHeight: 19, color: look.muted, fontVariant: ['tabular-nums'] },
  source: { paddingVertical: 2, paddingHorizontal: 8, borderRadius: 6, backgroundColor: look.lockFill },
  sourceText: { fontSize: 12, lineHeight: 18, fontWeight: '600', color: look.soft },
  late: { marginTop: 4, fontSize: 14, lineHeight: 19, fontWeight: '600', color: look.lateInk, textAlign: 'center' },
});
