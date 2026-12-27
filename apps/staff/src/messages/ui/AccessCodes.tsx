// 손님 정보의 출입 번호 — 「보기」를 누를 때만 받고, 가리거나 손님 정보를 닫거나 다른 탭으로 가거나 대화 · 회사가 바뀌거나 앱이 뒤로 가면 메모리에서 지운다.
// 번호는 이 화면 밖(저장소 · 로그 · 클립보드)으로 내보내지 않는다.
import * as Haptics from 'expo-haptics';
import { Lock } from 'lucide-react-native';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import type { GuestCopy } from '../../i18n/copy';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { createCodeVault } from '../assist';
import type { Writer } from '../write';

import { gm } from './common';

const tap = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);

export function AccessCodes({ writer, conversationId, copy }: { writer: Writer; conversationId: string; copy: GuestCopy }) {
  const vault = useMemo(() => createCodeVault((signal) => writer.accessCodes(conversationId, signal)), [writer, conversationId]);
  const view = useSyncExternalStore(vault.subscribe, vault.getState);

  // 손님 정보가 닫히거나(이 줄이 사라짐) 대화 · 회사가 바뀌면 지운다.
  useEffect(() => () => vault.wipe(), [vault]);
  // 앱이 뒤로 가면 지운다 — 앱 전환 화면에 번호가 남지 않게.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') vault.wipe();
    });
    return () => sub.remove();
  }, [vault]);

  const open = view.phase !== 'hidden';
  const toggle = () => {
    tap();
    if (open) vault.wipe();
    else void vault.show();
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Lock size={14} color={ui.muted} strokeWidth={2} />
        <AppText accessibilityRole="header" style={styles.title}>
          {copy.accessCodesTitle}
        </AppText>
        <Press onPress={toggle} accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={8} contentStyle={styles.toggle} pressedStyle={styles.pressed}>
          <AppText style={styles.toggleText}>{open ? copy.accessCodesHide : copy.accessCodesShow}</AppText>
        </Press>
      </View>
      {open ? null : (
        <AppText accessibilityElementsHidden importantForAccessibility="no" style={styles.mask}>
          ••••••
        </AppText>
      )}
      <View accessibilityLiveRegion="polite">
        {view.phase === 'loading' ? (
          <AppText style={styles.note}>{copy.loading}</AppText>
        ) : view.phase === 'forbidden' ? (
          <AppText style={styles.note}>{copy.forbidden}</AppText>
        ) : view.phase === 'failed' ? (
          <View style={styles.failRow}>
            <AppText accessibilityRole="alert" style={[styles.note, styles.fail]}>
              {copy.accessCodesFailed}
            </AppText>
            <Press onPress={() => void vault.show()} accessibilityRole="button" hitSlop={8} contentStyle={styles.toggle} pressedStyle={styles.pressed}>
              <AppText style={styles.toggleText}>{copy.retryLoad}</AppText>
            </Press>
          </View>
        ) : view.phase === 'shown' ? (
          view.codes.length === 0 ? (
            <AppText style={styles.note}>{copy.accessCodesEmpty}</AppText>
          ) : (
            view.codes.map((code, index) => (
              <View key={`${code.kind}:${index}`} accessible style={styles.row}>
                <AppText style={styles.label}>{code.label}</AppText>
                <AppText style={styles.code}>{code.code}</AppText>
              </View>
            ))
          )
        ) : null}
      </View>
      <AppText style={styles.hint}>{copy.accessCodesHint}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 8, paddingTop: 12, paddingBottom: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator, gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '700', color: ui.ink },
  toggle: { minHeight: 36, justifyContent: 'center', borderRadius: 10, paddingHorizontal: 10 },
  toggleText: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: ui.active },
  pressed: { backgroundColor: ui.pressFill },
  mask: { fontSize: 16, lineHeight: 22, letterSpacing: 2, color: ui.muted },
  note: { fontSize: 14, lineHeight: 20, color: ui.muted },
  failRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  fail: { flex: 1, color: gm.urgent },
  row: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, paddingVertical: 4 },
  label: { flexShrink: 1, fontSize: 14, lineHeight: 20, color: ui.muted },
  code: { fontSize: 17, lineHeight: 24, fontWeight: '600', color: ui.ink, fontVariant: ['tabular-nums'] },
  hint: { fontSize: 12, lineHeight: 17, color: ui.muted },
});
