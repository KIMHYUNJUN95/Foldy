// 화면이 밀려 들어오고 돌아가는 스택 — OS 의 것(iOS UINavigationController · Android Fragment)을 그대로 쓴다.
// 네이티브로 옮긴 화면의 「목록 → 상세」는 모두 이 부품으로 만든다. 머리는 화면이 직접 그린다(OS 내비게이션 막대는 숨김).
//
// - 쌓인 화면은 `screens` 가 정한다. 화면을 빼면 OS 가 움직이며 내보내고, 아래 화면이 다 나타나면 `onAppear` 가 온다.
// - iOS 밀어서 뒤로: 왼쪽 가장자리, iOS 26 부터는 화면 어디서나(OS 기본). 화면이 실제로 사라진 뒤에만 `onDismissed` 가 오고, 밀다가 놓으면 오지 않는다.
//   `onDismissed` 를 받으면 그 화면을 `screens` 에서 빼야 한다 — 같은 열쇠로는 다시 띄울 수 없다.
// - Android 뒤로 키는 여기서 받지 않는다. 앱 틀이 순서를 정해 화면에 맡긴다(`registerBack`).
// - 가려진 화면은 OS 가 창에서 떼어 둔다 — 상태 · 스크롤 자리는 남고 터치 · 화면 읽기에는 없다.
// - 스택은 늘 화면 끝까지 찬다. 하단 탭은 첫 화면이 `TabRoot` 로 안고 있어 함께 밀려 나가고 함께 돌아온다.
import { createContext, useMemo, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { useEvent, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { ScreenStack, ScreenStackItem } from 'react-native-screens';

import { useReducedMotion } from './Press';
import { ui } from './tokens';

type Props = {
  /** 아래부터 쌓인 순서. */
  screens: readonly { key: string; content: ReactNode }[];
  onDismissed: (key: string) => void;
  onAppear: (key: string) => void;
  /** 옆에 목록이 따로 있는 두 칸 — 움직임도, 밀어서 뒤로도 없다. */
  still: boolean;
  /** 왼쪽에 레일이 있어 스택이 화면 끝에서 시작하지 않는다. */
  besideRail: boolean;
};

// iOS 26 이전의 가장자리 손짓은 화면 끝에서만 시작한다 — 레일 옆 스택은 칸의 왼쪽 끝에서 밀게 한다.
const EDGE_ONLY_IOS = Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) < 26;
const PANE_EDGE = { end: 50 } as const;
const NO_BAR = { hidden: true } as const;

/** 이 화면이 뒤로 나가는 중인가(iOS — 밀고 있는 동안 포함). 자판에 붙은 줄이 쓴다(`ui/keyboardDock.ts`). */
export const ScreenLeavingContext = createContext<SharedValue<boolean> | null>(null);

export function NativeStack({ screens, onDismissed, onAppear, still, besideRail }: Props) {
  const reduced = useReducedMotion();
  // iOS 의 움직임 줄이기는 OS 가 스스로 따른다.
  const animation = still || (reduced && Platform.OS === 'android') ? 'none' : 'default';
  return (
    <ScreenStack style={styles.fill} nativeContainerStyle={styles.screen}>
      {screens.map(({ key, content }) => (
        <StackScreen
          key={key}
          id={key}
          animation={animation}
          still={still}
          paneEdge={EDGE_ONLY_IOS && besideRail}
          onDismissed={() => onDismissed(key)}
          onAppear={() => onAppear(key)}
        >
          {content}
        </StackScreen>
      ))}
    </ScreenStack>
  );
}

const AnimatedItem = Animated.createAnimatedComponent(ScreenStackItem);

type StackScreenProps = {
  id: string;
  animation: 'none' | 'default';
  still: boolean;
  paneEdge: boolean;
  onDismissed: () => void;
  onAppear: () => void;
  children: ReactNode;
};

function StackScreen({ id, animation, still, paneEdge, onDismissed, onAppear, children }: StackScreenProps) {
  const leaving = useSharedValue(false);
  // UI 스레드에서 바로 안다 — JS 로 돌아오는 신호는 몇 프레임 늦어 그사이 자판 줄이 내려앉는다.
  const onProgress = useEvent<{ closing: number; goingForward: number }>(
    (event) => {
      'worklet';
      leaving.set(event.closing === 1 && event.goingForward === 0);
    },
    ['onTransitionProgress'],
  );
  // 이름이 `onTransitionProgress` 가 아닌 것은 라이브러리의 reanimated 화면과 같은 까닭 — 그 이름은 Screen 이 스스로 쓴다.
  const watch = useMemo(() => (Platform.OS === 'ios' ? { onTransitionProgressReanimated: onProgress } : null), [onProgress]);
  return (
    <AnimatedItem
      {...watch}
      screenId={id}
      activityState={2}
      stackAnimation={animation}
      // 다른 상세로 바뀌면 새것이 들어오는 쪽으로 움직인다(기본은 뒤로 가는 움직임).
      replaceAnimation="push"
      gestureEnabled={!still}
      fullScreenSwipeEnabled={paneEdge ? true : undefined}
      gestureResponseDistance={paneEdge ? PANE_EDGE : undefined}
      headerConfig={NO_BAR}
      style={StyleSheet.absoluteFill}
      contentStyle={styles.screen}
      onDismissed={onDismissed}
      onAppear={onAppear}
      // 밀다가 놓으면 OS 가 진행 신호를 되돌려 주지 않는다.
      onGestureCancel={() => leaving.set(false)}
    >
      <ScreenLeavingContext.Provider value={leaving}>{children}</ScreenLeavingContext.Provider>
    </AnimatedItem>
  );
}

/** 스택의 첫 화면 + 하단 탭. 탭이 없는 폭(레일 · 사이드바)은 `tabBar` 가 null 이다. */
export type TabBarSlot = { bar: ReactNode; height: number } | null;

export function TabRoot({ tabBar, children }: { tabBar: TabBarSlot; children: ReactNode }) {
  return (
    <View style={styles.fill}>
      <View style={[styles.fill, { paddingBottom: tabBar?.height ?? 0 }]}>{children}</View>
      {tabBar?.bar}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  screen: { backgroundColor: ui.background },
});
