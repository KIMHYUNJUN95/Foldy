// 「받는 통로 멈춤」 경고 — 손님 메시지가 한동안 들어오지 않았을 때만 목록 위에 보인다. 웹 `stall-notice.tsx` 와 같은 문구.
// 「지금 확인하기」는 누를 때 한 번만 부른다(스스로 다시 부르지 않는다). 결과는 이 줄 안에 적는다.
import * as Haptics from 'expo-haptics';
import { TriangleAlert } from 'lucide-react-native';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import type { AppGuestStallNotice } from '../../core/contract';
import type { GuestCopy } from '../../i18n/copy';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { checkNowFailureText, checkNowText, stallText } from '../assist';
import { formatWhen } from '../format';
import type { Writer } from '../write';

import { gm, Notice } from './common';

type Props = { writer: Writer; copy: GuestCopy; locale: string; now: Date; onChecked: () => void };

const buzz = (type: Haptics.NotificationFeedbackType) => void Haptics.notificationAsync(type).catch(() => undefined);

export function StallNotice({ writer, copy, locale, now, onChecked }: Props) {
  const [notice, setNotice] = useState<AppGuestStallNotice | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const checking = useSyncExternalStore(writer.subscribe, () => Object.keys(writer.getState().checking).length > 0);

  useEffect(() => {
    let cancelled = false;
    void writer.stall().then((outcome) => {
      // 못 읽으면 앞서 본 것을 그대로 둔다(경고를 읽기 실패로 지우지 않는다).
      if (!cancelled && outcome.kind === 'ok') setNotice(outcome.stall);
    });
    return () => {
      cancelled = true;
    };
  }, [writer, tick]);

  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  // 앱으로 돌아오면 다시 읽는다 — 그사이 통로가 살아났을 수 있다.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') setTick((n) => n + 1);
    });
    return () => sub.remove();
  }, []);

  const text = stallText(notice, copy, (iso) => formatWhen(iso, locale, now));
  if (!text) return null;

  const check = async () => {
    if (checking) return;
    setResult(null);
    const outcome = await writer.checkNow();
    // 기다리는 사이 이 화면이 닫혔으면(대화로 들어감 · 회사 바꿈) 닫힌 화면의 상태 · 목록을 건드리지 않는다.
    if (!shown.current) return;
    if (outcome.kind === 'ok') {
      const view = checkNowText(outcome.data, copy);
      // 성공 햅틱은 서버가 실제로 확인한 뒤에만.
      buzz(view.good ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
      setResult(view.text);
      setTick((n) => n + 1);
      onChecked();
      return;
    }
    if (outcome.kind !== 'failed') return;
    buzz(Haptics.NotificationFeedbackType.Error);
    setResult(checkNowFailureText(outcome.code, copy));
  };

  const sub = result ?? text.checked;
  return (
    <Notice text={result ?? text.line} style={styles.box}>
      <View style={styles.line}>
        <TriangleAlert size={14} color={gm.urgent} strokeWidth={2.2} style={styles.icon} />
        <AppText style={styles.text}>{text.line}</AppText>
      </View>
      <View style={styles.row}>
        <AppText style={styles.hint}>{sub ?? ''}</AppText>
        <Press onPress={() => void check()} disabled={checking} accessibilityRole="button" accessibilityState={{ disabled: checking, busy: checking }} contentStyle={[styles.action, checking && styles.actionOff]} pressedStyle={styles.actionPressed}>
          <AppText style={styles.actionText}>{checking ? copy.checkingNow : copy.checkNow}</AppText>
        </Press>
      </View>
    </Notice>
  );
}

// 웹 `.gm-stall` · `.gm-btn--sm`(손가락 화면 44).
const styles = StyleSheet.create({
  box: { borderRadius: 12, backgroundColor: gm.stall, paddingHorizontal: 14, paddingVertical: 12, gap: 6 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  icon: { marginTop: 3 },
  text: { flex: 1, fontSize: 13, lineHeight: 19.5, color: ui.ink },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  hint: { flexShrink: 1, marginRight: 'auto', fontSize: 12, lineHeight: 18, color: ui.muted },
  action: { minHeight: 44, minWidth: 44, borderRadius: 10, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: gm.fill },
  actionPressed: { backgroundColor: '#efeff3' },
  actionOff: { opacity: 0.45 },
  actionText: { fontSize: 12, lineHeight: 18, color: ui.ink },
});
