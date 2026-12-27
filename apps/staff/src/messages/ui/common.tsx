// 손님 메시지 화면이 같이 쓰는 작은 조각 — 색 · 시트 · 빈 상태 · 1분 시계.
import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Dimensions, Keyboard, Modal, Platform, ScrollView, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { sheetCentredAt, sheetMaxHeight } from '../../core/layout';
import { useScrollTopLayer } from '../../shell/scrollTopLayers';
import { AppText } from '../../ui/AppText';
import { Overlay } from '../../ui/Overlay';
import { Press } from '../../ui/Press';
import { metrics, ui } from '../../ui/tokens';
import { keyboardEvents, keyboardHeight } from '../layout';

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
  /** 받는 통로 멈춤 안내 바탕. */
  stall: '#fdf1f3',
  /** 비어 있어 못 누르는 보내기 — 보라 기운 없는 회색. */
  sendOff: '#ececf0',
  sendOffInk: '#9a98a6',
} as const;

/** 목록 줄 · 대화 줄이 같이 쓰는 가운데 기둥(폰 · 폴드) — 좌우 여백을 뺀 폭이다(웹 셸 `max-w-[760px]`). */
export const COLUMN_MAX = 760;
/** 시트가 닫히고(240ms) Modal 이 떨어진 뒤 다음 시트를 올릴 수 있는 때. */
export const SHEET_SWAP_MS = 320;

/** 기다린 시간 · 「지금 숙박 중」 같은 말이 1분마다 다시 계산되게. */
export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** 자판 높이 — 시트 안에 입력 칸이 있을 때 자판에 가리지 않게 시트를 그만큼 올린다. `enabled` 가 아니면 듣지 않는다(다시 그리지 않는다). */
export function useKeyboardHeight(enabled = true): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const measure = (at: { height: number; screenY: number } | null | undefined) => setHeight(keyboardHeight(at, Dimensions.get('window').height));
    // 같은 높이면 다시 그리지 않는다(상태가 그대로다).
    const events = keyboardEvents(Platform.OS);
    const subs = [
      ...events.show.map((name) => Keyboard.addListener(name, (event) => measure(event.endCoordinates))),
      ...events.hide.map((name) => Keyboard.addListener(name, () => setHeight(0))),
    ];
    // 자판을 연 채 화면을 돌리면 뜨는 신호가 먼저 지나갔을 수 있다 — 들을 때 한 번 잰다.
    measure(Keyboard.metrics());
    return () => {
      for (const sub of subs) sub.remove();
      // 듣기를 멈추면 잊는다 — 다시 들을 때 옛 높이로 시작하지 않게.
      setHeight(0);
    };
  }, [enabled]);
  return height;
}

type SheetProps = {
  open: boolean;
  onClose: () => void;
  closeLabel: string;
  title: string;
  children: ReactNode;
  /** 스크롤과 따로 늘 보이는 아래 자리 — 긴 양식의 안내와 주 단추가 화면 밖으로 밀리지 않게. 자판이 열린 동안에는 스크롤 끝에 붙는다. */
  footer?: ReactNode;
};

/** 아래 시트(태블릿은 가운데 카드) — 탭 바 · 레일 위까지 덮도록 Modal 안에 그린다. X 단추는 없다(바탕 · 뒤로 가기로 닫는다). */
export function Sheet({ open, onClose, closeLabel, title, children, footer = null }: SheetProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const centred = sheetCentredAt(width, height);
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  const keyboard = useKeyboardHeight();
  // 자판이 열려 있으면 아래 자리가 입력 칸을 가리므로 스크롤 안으로 넣는다.
  const typing = keyboard > 0;
  const scrollsToTop = useScrollTopLayer(open);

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
        panelStyle={[
          styles.panel,
          { maxHeight: sheetMaxHeight({ height, keyboard, top: insets.top, centred }) },
          centred ? [styles.card, { marginBottom: keyboard }] : [styles.sheet, { paddingBottom: Math.max(20, insets.bottom, keyboard + 12) }],
        ]}
      >
        {centred ? null : <View style={styles.handle} />}
        <AppText accessibilityRole="header" style={styles.title}>
          {title}
        </AppText>
        <ScrollView scrollsToTop={scrollsToTop} style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false} bounces={false} keyboardShouldPersistTaps="handled">
          {children}
          {footer && typing ? <View style={styles.footer}>{footer}</View> : null}
        </ScrollView>
        {footer && !typing ? <View style={styles.footer}>{footer}</View> : null}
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
  panel: { backgroundColor: ui.background, width: '100%', maxWidth: metrics.sheetMaxWidth, paddingHorizontal: 20 },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 10 },
  card: { borderRadius: 24, paddingVertical: 24 },
  handle: { alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: '#d9d7e0', marginBottom: 14 },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: ui.ink, marginBottom: 8 },
  // 고른 줄의 옅은 배경이 글자보다 12 바깥에서 시작하도록 — 스크롤 상자가 그만큼 넓다(글자 시작점은 제목과 같다).
  scroll: { flexGrow: 0, marginHorizontal: -12 },
  scrollContent: { paddingHorizontal: 12 },
  footer: { gap: 12, paddingTop: 12 },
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
