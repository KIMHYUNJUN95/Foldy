// 손님 메시지 화면이 같이 쓰는 작은 조각 — 색 · 시트 · 빈 상태 · 1분 시계.
import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Modal, Platform, ScrollView, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { sheetCentredAt } from '../../core/layout';
import { AppText } from '../../ui/AppText';
import { Overlay } from '../../ui/Overlay';
import { Press } from '../../ui/Press';
import { metrics, ui } from '../../ui/tokens';

/** 웹 손님 메시지 화면(guest-messages.css)의 색 그대로. */
export const gm = {
  fill: '#f7f7f9',
  select: '#f3effd',
  urgent: '#c4364b',
  pane: '#fafafb',
  note: '#f4f4f6',
  noteInk: '#3d3a48',
  field: '#f4f4f7',
  tile: 'rgba(22,20,31,0.06)',
} as const;

/** 목록 줄 · 대화 줄이 같이 쓰는 가운데 기둥(폰 · 폴드). */
export const COLUMN_MAX = 760;

/** 기다린 시간 · 「지금 숙박 중」 같은 말이 1분마다 다시 계산되게. */
export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

type SheetProps = { open: boolean; onClose: () => void; closeLabel: string; title: string; children: ReactNode };

/** 아래 시트(태블릿은 가운데 카드) — 탭 바 · 레일 위까지 덮도록 Modal 안에 그린다. X 단추는 없다(바탕 · 뒤로 가기로 닫는다). */
export function Sheet({ open, onClose, closeLabel, title, children }: SheetProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const centred = sheetCentredAt(width, height);
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);

  useEffect(() => {
    if (open) return;
    // 닫히는 움직임(220ms)이 끝난 뒤에 Modal 을 뗀다.
    const id = setTimeout(() => setShown(false), 240);
    return () => clearTimeout(id);
  }, [open]);

  if (!shown) return null;
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Overlay
        open={open}
        onClose={onClose}
        closeLabel={closeLabel}
        from={centred ? 'center' : 'bottom'}
        panelStyle={[styles.panel, centred ? styles.card : [styles.sheet, { paddingBottom: Math.max(20, insets.bottom) }]]}
      >
        {centred ? null : <View style={styles.handle} />}
        <AppText accessibilityRole="header" style={styles.title}>
          {title}
        </AppText>
        <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false} bounces={false}>
          {children}
        </ScrollView>
      </Overlay>
    </Modal>
  );
}

type EmptyProps = { title: string; body?: string; action?: { label: string; onPress: () => void }; busy?: boolean };

/** 빈 · 오류 · 연결 끊김 — 웹의 `.gm-empty` 와 같은 배치. */
export function Empty({ title, body, action, busy }: EmptyProps) {
  return (
    <View style={styles.empty} accessibilityState={busy ? { busy: true } : undefined}>
      <AppText style={styles.emptyTitle}>{title}</AppText>
      {body ? <AppText style={styles.emptyBody}>{body}</AppText> : null}
      {action ? (
        <Press onPress={action.onPress} accessibilityRole="button" style={styles.emptyAction} contentStyle={styles.emptyActionBox} pressedStyle={styles.emptyActionPressed}>
          <AppText style={styles.emptyActionText}>{action.label}</AppText>
        </Press>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: ui.background, width: '100%', maxWidth: metrics.sheetMaxWidth, paddingHorizontal: 20, maxHeight: '86%' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 10 },
  card: { borderRadius: 24, paddingVertical: 24 },
  handle: { alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: '#d9d7e0', marginBottom: 14 },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: ui.ink, marginBottom: 8 },
  scroll: { flexGrow: 0 },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 48, paddingHorizontal: 16 },
  emptyTitle: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: ui.ink, textAlign: 'center' },
  emptyBody: { fontSize: 13, lineHeight: 19, color: ui.muted, textAlign: 'center' },
  emptyAction: { marginTop: 8 },
  emptyActionBox: { minHeight: 44, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 14, backgroundColor: gm.select, alignItems: 'center', justifyContent: 'center' },
  emptyActionPressed: { backgroundColor: '#e9e1fb' },
  emptyActionText: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: ui.active },
});

/**
 * 조용한 알림 — 「연결 안 됨 · 못 불러옴」 같은 상태 줄. 읽던 것을 끊지 않고(alert 역할이 아니다) 차례가 오면 읽어 준다.
 * Android 는 live region, iOS 는 나타날 때 · 글자가 바뀔 때 한 번 알린다(줄 서서 읽게).
 */
export function Notice({ text, style, children }: { text: string; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  useEffect(() => {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });
  }, [text]);
  return (
    <View style={style} accessibilityLiveRegion="polite">
      {children}
    </View>
  );
}
