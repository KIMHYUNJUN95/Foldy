// 시트 — OS 의 것을 쓰는 공용 부품. iPhone 은 `UISheetPresentationController`, iPad 넓은 창은 OS 카드, Android 는 Material BottomSheet.
// 앱 창 맨 위에 뜨므로 어디서 불러도(OS 스택 안 · 레일 옆 · 네이티브 탭 안) 탭 바와 레일까지 덮는다.
// 손잡이 · 모서리 · 끌어내리기 · 바탕 누르기 · 뒤로 · 움직임은 OS 가 맡는다. 여닫기 순서와 크기 규칙은 core/sheetLife.ts.
// 라이브러리의 시험용 API 라 부르는 곳은 이 파일 하나다(시험이 지킨다) — 판을 올릴 때 여기만 다시 본다.
import { X } from 'lucide-react-native';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FormSheet } from 'react-native-screens/experimental';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { NO_SHEET, dismissed, followOpen, left, sheetFrame, sheetRise, type SheetLife } from '../core/sheetLife';
import { useSession } from '../session/SessionProvider';
import { useScrollTopLayer } from '../shell/scrollTopLayers';
import { AppText } from './AppText';
import { useKeyboardHeight } from './keyboardHeight';
import { Press } from './Press';
import { ui } from './tokens';

/** 이 화면이 보이는가 — 앱 틀이 네이티브 화면마다 준다. 다른 탭으로 옮기면 그 화면의 시트를 닫는다. */
export const SheetScope = createContext(true);

/** 다 내려갔다는 신호가 안 와도(뜨기 전에 닫힌 경우 등) 이때는 끝난 것으로 본다. */
const LEAVE_LIMIT_MS = 1000;
/** 네이티브에 붙었다는 신호를 놓쳐도 이때는 시트를 올린다. */
const ATTACH_LIMIT_MS = 300;
const IOS = Platform.OS === 'ios';
const PAD = Platform.OS === 'ios' && Platform.isPad;

type Props = {
  open: boolean;
  /** 어떻게 닫든 한 번 — 끌어내리기 · 바탕 · Android 뒤로 · 화면 읽기의 닫기 동작. 부른 쪽이 `open` 을 내린다. */
  onClose: () => void;
  /** 다 내려간 뒤 한 번. 다음 시트 · OS 화면(사진 고르기)은 여기서 연다 — 내려가는 중에 열면 iOS 가 무시한다. */
  onClosed?: () => void;
  /** 하는 중이라 닫지 못하게(iOS 만 — Android 시트는 막을 수 없으니 닫힌 뒤의 결과도 챙겨야 한다). */
  locked?: boolean;
  title?: string;
  /** 제목 자리에 직접 그린다(`title` 대신). 스크롤되지 않는다. */
  header?: ReactNode;
  children: ReactNode;
  /** 스크롤과 따로 늘 보이는 아래 자리 — 긴 양식의 안내와 주 단추. 자판이 열린 동안에는 입력 칸을 가리지 않게 스크롤 끝에 붙는다. */
  footer?: ReactNode;
};

export function NativeSheet({ open, onClose, onClosed, locked = false, title, header, children, footer = null }: Props) {
  const visible = useContext(SheetScope);
  const [life, setLife] = useState<SheetLife>(NO_SHEET);
  const next = followOpen(life, open && visible);
  if (next !== life) setLife(next);

  const now = useRef(life);
  const tell = useRef({ onClose, onClosed });
  useLayoutEffect(() => {
    now.current = life;
    tell.current = { onClose, onClosed };
  });

  // 이 화면이 가려졌다 — 돌아왔을 때 저절로 다시 뜨지 않게 부른 쪽에도 닫힘을 알린다.
  const hidden = open && !visible;
  useEffect(() => {
    if (hidden) tell.current.onClose();
  }, [hidden]);

  const shown = life.phase !== 'gone';
  const wasShown = useRef(false);
  useEffect(() => {
    if (wasShown.current && !shown) tell.current.onClosed?.();
    wasShown.current = shown;
  }, [shown]);

  const closing = life.phase === 'closing';
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setLife(left), LEAVE_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [closing]);

  const onNativeDismiss = () => {
    const after = dismissed(now.current, IOS);
    if (after === now.current) return;
    now.current = after;
    setLife(after);
    tell.current.onClose();
  };
  if (!shown) return null;
  return (
    <Shown
      open={life.phase === 'open'}
      locked={locked}
      title={title}
      header={header}
      footer={footer}
      onEscape={onClose}
      onNativeDismiss={onNativeDismiss}
      onLeft={() => setLife(left)}
    >
      {children}
    </Shown>
  );
}

type ShownProps = Pick<Props, 'title' | 'header' | 'footer' | 'children'> & {
  open: boolean;
  locked: boolean;
  onEscape: () => void;
  onNativeDismiss: () => void;
  onLeft: () => void;
};

/**
 * 지금까지 그린 것이 네이티브에 다 붙은 뒤 부른다. onLayout 은 붙기 전에도 올 수 있다 —
 * 붙이는 일은 이미 메인 줄에 서 있으므로, 그 뒤에 한 번 섰다가 돌아온다.
 */
function afterMount(done: () => void) {
  scheduleOnUI(() => {
    'worklet';
    scheduleOnRN(done);
  });
}

/** 떠 있는 동안만 있다 — 닫힌 시트의 내용은 남지 않고, 자판도 듣지 않는다. */
function Shown({ open, locked, title, header, footer, onEscape, onNativeDismiss, onLeft, children }: ShownProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const { t } = useSession();
  const scrollsToTop = useScrollTopLayer(open);
  /** 시트의 실제 폭 — 뜨기 전에는 모르므로 처음 높이는 어림 폭으로 잰다. */
  const [measured, setMeasured] = useState(0);
  /** iPad 카드의 높이(자판과 겹친 만큼을 셀 때). */
  const [card, setCard] = useState(0);
  const [attached, setAttached] = useState(!IOS);
  const { top, bottom, left: insetLeft, right: insetRight } = insets;
  const frame = sheetFrame({ os: Platform.OS, pad: PAD, width, height, top, bottom, left: insetLeft, right: insetRight, keyboard, card });
  // iPad 창 폭이 바뀌면 내용을 감싸는 네이티브 상자가 새로 붙는다 — 붙은 것을 다시 본다.
  const [fit, setFit] = useState(frame.fit);
  if (fit !== frame.fit) {
    setFit(frame.fit);
    setAttached(!IOS);
  }
  const [raised, setRaised] = useState(false);
  const rise = sheetRise({ os: Platform.OS, fit: frame.fit, attached, open, raised });
  if (rise.isOpen && !raised) setRaised(true);
  const typing = keyboard > 0;
  const box = { paddingTop: frame.padTop, paddingBottom: frame.padBottom, paddingLeft: frame.padLeft, paddingRight: frame.padRight };

  useEffect(() => {
    if (attached) return;
    const timer = setTimeout(() => afterMount(() => setAttached(true)), ATTACH_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [attached, fit]);

  // 올리기 전에 닫혔으면 내려가는 신호가 오지 않는다 — 바로 끝낸다.
  const neverRose = !open && !raised;
  useEffect(() => {
    if (neverRose) onLeft();
  }, [neverRose, onLeft]);

  return (
    <FormSheet
      isOpen={rise.isOpen}
      detents={frame.fit ? 'fitToContents' : LARGE}
      prefersGrabberVisible
      preventNativeDismiss={locked}
      nativeContainerStyle={CONTAINER}
      onNativeDismiss={onNativeDismiss}
      // iOS 의 `onDidDisappear` 는 다른 창에 덮였을 때도 온다 — 다 내려간 것은 `onDismiss` 로 안다. Android 에는 `onDismiss` 가 없다.
      onDismiss={onLeft}
      onDidDisappear={IOS ? undefined : onLeft}
    >
      {frame.fit ? <View style={{ height: rise.extra }} onLayout={(event) => setMeasured(event.nativeEvent.layout.width)} /> : null}
      <View
        onAccessibilityEscape={open && !locked ? onEscape : undefined}
        onLayout={(event) => {
          if (!attached) afterMount(() => setAttached(true));
          if (!frame.fit) setCard(event.nativeEvent.layout.height);
        }}
        style={[box, frame.fit ? { width: measured || frame.width, maxHeight: frame.maxHeight } : styles.fill]}
      >
        <View style={styles.top}>
          {frame.close ? (
            <Press
              accessibilityRole="button"
              accessibilityLabel={t.close}
              accessibilityState={{ disabled: locked }}
              disabled={locked}
              onPress={onEscape}
              style={styles.close}
              contentStyle={[styles.closeIcon, locked && styles.closeOff]}
            >
              <X color={ui.muted} size={22} strokeWidth={2} />
            </Press>
          ) : null}
          <View style={styles.topText}>
            {title ? (
              <AppText accessibilityRole="header" style={styles.title}>
                {title}
              </AppText>
            ) : null}
            {header}
          </View>
        </View>
        <ScrollView
          alwaysBounceVertical={false}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          scrollsToTop={scrollsToTop}
          showsVerticalScrollIndicator={false}
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
        >
          {children}
          {footer && typing ? <View style={styles.footer}>{footer}</View> : null}
        </ScrollView>
        {footer && !typing ? <View style={styles.footer}>{footer}</View> : null}
      </View>
    </FormSheet>
  );
}

const LARGE = [1];
const CONTAINER = { backgroundColor: ui.background };

const styles = StyleSheet.create({
  fill: { flex: 1 },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: ui.ink, marginBottom: 8 },
  top: { flexDirection: 'row', alignItems: 'flex-start' },
  topText: { flex: 1 },
  // 누르는 자리는 44, 그림은 첫 줄 가운데 · 왼쪽 여백 선에 맞춘다(iOS 는 닫기가 앞쪽).
  close: { marginTop: -11, marginLeft: -11 },
  closeIcon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  closeOff: { opacity: 0.4 },
  // 고른 줄의 옅은 배경이 글자보다 12 바깥에서 시작하도록 — 스크롤 상자가 그만큼 넓다(글자 시작점은 제목과 같다).
  scroll: { flexGrow: 0, flexShrink: 1, marginHorizontal: -12 },
  scrollContent: { paddingHorizontal: 12 },
  footer: { gap: 12, paddingTop: 12 },
});
