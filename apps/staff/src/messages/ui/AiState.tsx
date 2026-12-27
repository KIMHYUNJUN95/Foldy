// 대화의 AI 상태 — 머리의 켜짐/꺼짐 표시와 멈추기 · 켜기, 입력 칸 위 한 줄, 답 아래 근거 표시와 근거 글 보기(웹 `ai-state` 의 모바일 모양).
// 근거 글은 누를 때만 받아 이 시트의 메모리에만 둔다.
import * as Haptics from 'expo-haptics';
import { Sparkles } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { AppGuestConversationAiView, AppGuestEvidenceChip, AppGuestEvidenceText, AppGuestMessageProvenance } from '../../core/contract';
import { fill, type Copy, type GuestCopy } from '../../i18n/copy';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { aiStatusOf, chipLabelsOf, evidenceChipLabel, highlightUsed } from '../assist';
import { headChip } from '../layout';
import type { Writer } from '../write';

import { gm, Sheet } from './common';
import { Row } from './SnoozeSheet';

const success = () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
const warn = () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);

type Args = {
  writer: Writer;
  conversationId: string | null;
  /** 바뀌면 다시 읽는다(새 말이 오면 근거 기록 · 넘긴 일이 달라진다). */
  refreshKey: string;
  copy: GuestCopy;
  onToast: (text: string) => void;
};

export function useAiState({ writer, conversationId, refreshKey, copy, onToast }: Args) {
  const [view, setView] = useState<AppGuestConversationAiView | null>(null);
  const [pending, setPending] = useState(false);
  const [reload, setReload] = useState(0);
  const ticket = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    const mine = (ticket.current += 1);
    if (!conversationId) return;
    void writer.aiView(conversationId).then((result) => {
      if (!alive.current || mine !== ticket.current) return;
      // 못 읽으면 앞서 읽은 것을 그대로 둔다 — 처음부터 못 읽었으면 AI 표시가 아예 없다.
      if (result.kind === 'ok') setView(result.view);
    });
  }, [writer, conversationId, refreshKey, reload]);

  const toggle = useCallback(
    async (paused: boolean) => {
      if (!conversationId || !view || !view.canToggle || pending) return;
      const before = view;
      // 먼저 바꿔 보이고, 서버가 거절하면 되돌린다.
      ticket.current += 1;
      setPending(true);
      setView({ ...before, paused, pausedByName: paused ? before.pausedByName : null });
      const result = await writer.aiToggle(conversationId, paused);
      if (!alive.current) return;
      setPending(false);
      if (result.kind === 'ok') {
        success();
        onToast(paused ? copy['aiState.turnedOff'] : copy['aiState.turnedOn']);
        setReload((n) => n + 1);
        return;
      }
      setView(before);
      if (result.kind === 'failed') {
        warn();
        onToast(copy['aiState.toggleFailed']);
      }
    },
    [view, pending, writer, conversationId, onToast, copy],
  );

  const provenance = useMemo(() => {
    const map = new Map<string, AppGuestMessageProvenance>();
    for (const item of view?.provenance ?? []) map.set(item.messageId, item);
    return map;
  }, [view]);

  return { view, pending, toggle, provenance };
}

export type AiState = ReturnType<typeof useAiState>;

/** 머리의 작은 표시 — 누르면 멈추기 · 켜기 시트. */
export function AiChip({ view, copy, onPress }: { view: AppGuestConversationAiView; copy: GuestCopy; onPress: () => void }) {
  const on = !view.paused;
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={copy['aiState.menuAria']} accessibilityValue={{ text: on ? copy['aiState.on'] : copy['aiState.off'] }} hitSlop={8} contentStyle={[styles.chip, on && styles.chipOn]}>
      <Sparkles size={12} color={on ? ui.active : ui.muted} strokeWidth={2} />
      <AppText numberOfLines={1} style={[styles.chipText, on && styles.chipTextOn]}>
        {on ? copy['aiState.on'] : copy['aiState.off']}
      </AppText>
    </Press>
  );
}

export function AiSheet({ open, onClose, ai, copy, t }: { open: boolean; onClose: () => void; ai: AiState; copy: GuestCopy; t: Copy }) {
  const view = ai.view;
  if (!view) return null;
  const locked = !view.canToggle || ai.pending;
  const pick = (paused: boolean) => {
    onClose();
    if (paused !== view.paused) void ai.toggle(paused);
  };
  const foot = view.supportView
    ? copy['aiState.supportViewOnly']
    : !view.canToggle
      ? copy['aiState.viewOnly']
      : [view.paused && view.pausedByName ? fill(copy['aiState.pausedBy'], { name: view.pausedByName }) : null, copy['aiState.whoCan']].filter(Boolean).join(' ');
  return (
    <Sheet open={open} onClose={onClose} closeLabel={t.close} title={copy['aiState.menuAria']}>
      <Row label={copy['aiState.menuOn']} selected={!view.paused} disabled={locked} onPress={() => pick(false)} />
      <Row label={copy['aiState.menuOff']} selected={view.paused} disabled={locked} onPress={() => pick(true)} />
      <AppText style={styles.sheetNote}>{foot}</AppText>
    </Sheet>
  );
}

/** 입력 칸 위 한 줄 — 멈춤 · 사람이 응대 중 · 근거 없음 · 지식이 비어 있음. */
export function AiStatusLine({ ai, copy, onOpenHandoff }: { ai: AiState; copy: GuestCopy; onOpenHandoff: ((id: string) => void) | null }) {
  const view = ai.view;
  const status = aiStatusOf(view);
  if (!view || !status) return null;
  if (status === 'paused') {
    return (
      <View accessibilityLiveRegion="polite" style={styles.status}>
        <AppText style={styles.statusText}>{copy['aiState.pausedLine']}</AppText>
        {view.canToggle ? <Link label={copy['aiState.resume']} disabled={ai.pending} onPress={() => void ai.toggle(false)} /> : null}
      </View>
    );
  }
  if (status === 'human_active') {
    const name = view.humanActive?.name;
    return (
      <View style={styles.status}>
        <AppText style={styles.statusText}>{name ? fill(copy['aiState.humanActive'], { name }) : copy['aiState.humanActiveNoName']}</AppText>
      </View>
    );
  }
  if (status === 'no_evidence') {
    const handoff = view.handoff;
    return (
      <View style={styles.status}>
        <AppText style={styles.statusText}>{copy['aiState.noEvidence']}</AppText>
        {handoff && onOpenHandoff ? <Link label={copy['aiState.goHandoff']} onPress={() => onOpenHandoff(handoff.id)} /> : null}
      </View>
    );
  }
  return (
    <View style={[styles.status, styles.statusCol]}>
      <AppText style={[styles.statusText, styles.statusTitle]}>{copy['aiState.kbEmptyTitle']}</AppText>
      <AppText style={styles.statusText}>{copy['aiState.kbEmptyBody']}</AppText>
    </View>
  );
}

function Link({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Press onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled: Boolean(disabled) }} hitSlop={8} contentStyle={styles.link} pressedStyle={styles.pressed}>
      <AppText style={[styles.linkText, disabled && styles.linkOff]}>{label}</AppText>
    </Press>
  );
}

export type EvidenceOpen = { chip: AppGuestEvidenceChip; sentTexts: string[] };

/** 답 아래 근거 칩 줄 — AI 가 쓴 답에만. */
export function SourceChips({ chips, conflict, copy, onOpen }: { chips: AppGuestEvidenceChip[]; conflict: boolean; copy: GuestCopy; onOpen: (chip: AppGuestEvidenceChip) => void }) {
  const labels = useMemo(() => chipLabelsOf(copy), [copy]);
  if (chips.length === 0 && !conflict) return null;
  return (
    <View style={styles.chips}>
      {conflict ? (
        <AppText accessibilityHint={copy['aiState.referenceConflictHint']} style={styles.conflict}>
          {copy['aiState.referenceConflict']}
        </AppText>
      ) : null}
      {chips.map((chip, index) => {
        const label = evidenceChipLabel(chip, labels);
        return (
          <Press
            key={`${chip.kind}:${chip.id}:${index}`}
            onPress={() => onOpen(chip)}
            accessibilityRole="button"
            accessibilityLabel={`${copy['aiState.evidenceAria']}, ${label}`}
            hitSlop={6}
            contentStyle={[styles.ev, chip.deleted && styles.evGone]}
          >
            <AppText numberOfLines={1} style={[styles.evText, chip.deleted && styles.evTextGone]}>
              {label}
            </AppText>
          </Press>
        );
      })}
    </View>
  );
}

type Loaded = { status: 'loading' } | { status: 'failed' } | { status: 'gone' } | { status: 'ok'; item: AppGuestEvidenceText };

export function EvidenceSheet({ open, onClose, writer, copy, t }: { open: EvidenceOpen | null; onClose: () => void; writer: Writer; copy: GuestCopy; t: Copy }) {
  // 닫히는 움직임 동안 마지막 내용을 그대로 보여 준다.
  const [last, setLast] = useState<EvidenceOpen | null>(open);
  if (open && open !== last) setLast(open);
  const shown = open ?? last;
  return (
    <Sheet open={open !== null} onClose={onClose} closeLabel={t.close} title={shown ? `${copy['aiState.evidenceTitle']} · ${copy[`aiState.scope.${shown.chip.scope}`]}` : copy['aiState.evidenceTitle']}>
      {shown ? <EvidenceBody key={`${shown.chip.kind}:${shown.chip.id}`} open={shown} writer={writer} copy={copy} /> : null}
    </Sheet>
  );
}

function EvidenceBody({ open, writer, copy }: { open: EvidenceOpen; writer: Writer; copy: GuestCopy }) {
  const { chip } = open;
  const labels = useMemo(() => chipLabelsOf(copy), [copy]);
  const kb = chip.kind === 'kb' && !chip.deleted;
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!kb) return;
    let live = true;
    void writer.evidence(chip.id).then((result) => {
      if (!live) return;
      if (result.kind === 'ok') setLoaded({ status: 'ok', item: result.item });
      else if (result.kind === 'failed' && result.code === 'not_found') setLoaded({ status: 'gone' });
      else setLoaded({ status: 'failed' });
    });
    return () => {
      live = false;
    };
  }, [kb, writer, chip.id, attempt]);

  const parts = useMemo(() => (loaded.status === 'ok' && loaded.item.body ? highlightUsed(loaded.item.body, open.sentTexts) : []), [loaded, open.sentTexts]);
  const name = <AppText style={styles.evName}>{evidenceChipLabel(chip, labels)}</AppText>;

  if (chip.deleted) {
    return (
      <View style={styles.body}>
        {name}
        <AppText style={styles.note}>{copy['aiState.evidenceDeleted']}</AppText>
      </View>
    );
  }
  if (chip.kind === 'reference') {
    return (
      <View style={styles.body}>
        {name}
        <AppText style={styles.note}>{copy['aiState.refEvidenceNote']}</AppText>
        <AppText style={styles.note}>{copy['aiState.refEvidenceLocked']}</AppText>
      </View>
    );
  }
  return (
    <View accessibilityLiveRegion="polite" style={styles.body}>
      {name}
      {loaded.status === 'loading' ? (
        <AppText style={styles.note}>{copy['aiState.evidenceLoading']}</AppText>
      ) : loaded.status === 'gone' ? (
        <AppText style={styles.note}>{copy['aiState.evidenceDeleted']}</AppText>
      ) : loaded.status === 'failed' ? (
        <View style={styles.failRow}>
          <AppText accessibilityRole="alert" style={[styles.note, styles.fail]}>
            {copy['aiState.evidenceFailed']}
          </AppText>
          <Link
            label={copy.retryLoad}
            onPress={() => {
              setLoaded({ status: 'loading' });
              setAttempt((n) => n + 1);
            }}
          />
        </View>
      ) : (
        <>
          {loaded.item.inUse ? null : <AppText style={styles.note}>{copy['aiState.evidenceInactive']}</AppText>}
          {parts.length === 0 ? (
            <AppText style={styles.note}>{copy['aiState.evidenceEmpty']}</AppText>
          ) : (
            <>
              <AppText selectable style={styles.text}>
                {parts.map((part, index) => (
                  <AppText key={index} style={part.used ? styles.used : undefined}>
                    {part.text}
                  </AppText>
                ))}
              </AppText>
              {parts.some((part) => part.used) ? (
                <View style={styles.legend}>
                  <View style={styles.swatch} />
                  <AppText style={styles.legendText}>{copy['aiState.evidenceUsed']}</AppText>
                </View>
              ) : null}
            </>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { minHeight: headChip.height, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: headChip.radius, paddingHorizontal: 8, backgroundColor: gm.fill },
  chipOn: { backgroundColor: gm.select },
  chipText: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: ui.muted },
  chipTextOn: { color: ui.active },
  sheetNote: { fontSize: 13, lineHeight: 19, color: ui.muted, paddingTop: 8 },
  // 웹 `.gm-aistatus--line` — 바탕 없이 입력 바 안, 도구 줄 위.
  status: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36, paddingHorizontal: 4, marginBottom: 8 },
  statusCol: { flexDirection: 'column', alignItems: 'flex-start', gap: 0 },
  statusText: { flexShrink: 1, fontSize: 13, lineHeight: 18, color: ui.muted },
  statusTitle: { fontWeight: '700', color: ui.ink },
  link: { minHeight: 32, justifyContent: 'center', borderRadius: 10, paddingHorizontal: 8 },
  linkText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: ui.active },
  linkOff: { color: ui.disabledInk },
  pressed: { backgroundColor: ui.pressFill },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 4, marginTop: 2 },
  conflict: { fontSize: 11, lineHeight: 15, fontWeight: '600', color: gm.urgent },
  ev: { minHeight: 22, maxWidth: 220, justifyContent: 'center', borderRadius: 7, paddingHorizontal: 7, backgroundColor: gm.fill },
  evGone: { backgroundColor: 'transparent', borderWidth: StyleSheet.hairlineWidth, borderColor: ui.separator },
  evText: { fontSize: 11, lineHeight: 15, color: ui.ink },
  evTextGone: { color: ui.muted, textDecorationLine: 'line-through' },
  body: { gap: 8, paddingBottom: 4 },
  evName: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: ui.ink },
  note: { fontSize: 14, lineHeight: 20, color: ui.muted },
  failRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  fail: { flex: 1, color: gm.urgent },
  text: { fontSize: 15, lineHeight: 23, color: ui.ink },
  used: { backgroundColor: gm.select },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 12, height: 12, borderRadius: 3, backgroundColor: gm.select },
  legendText: { fontSize: 12, lineHeight: 17, color: ui.muted },
});
