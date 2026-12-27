// 자판 위에 붙는 줄(답장칸 · 「최신으로」) — 라이브러리의 KeyboardStickyView 와 같되, 화면을 밀어서 뒤로 가는 동안은 움직이지 않는다.
//
// iOS 는 밀어서 뒤로 갈 때 자판을 화면과 함께 옆으로 보낸다. keyboard-controller 는 자판 위치가 바뀌면 까닭을 가리지 않고
// 「끌어내려 닫는 중」(onKeyboardMoveInteractive)으로 알려, 그대로 따르면 줄이 자판 뒤로 내려앉는다.
// 자판을 끌어내려 닫기는 화면이 나가는 중이 아니므로 그대로 따라간다.
import { useContext } from 'react';
import { useKeyboardHandler, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { interpolate, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { ScreenLeavingContext } from './NativeStack';

export function useKeyboardDock({ closed, opened }: { closed: number; opened: number }) {
  const leaving = useContext(ScreenLeavingContext);
  const { height, progress } = useReanimatedKeyboardAnimation();
  /** 다 열렸을 때(닫혔으면 0)의 자판 높이. */
  const rest = useSharedValue(0);
  useKeyboardHandler(
    {
      onStart: (event) => {
        'worklet';
        if (!leaving?.get()) rest.set(event.height);
      },
      onEnd: (event) => {
        'worklet';
        if (!leaving?.get()) rest.set(event.height);
      },
    },
    [leaving],
  );
  return useAnimatedStyle(() => {
    const held = leaving?.get() ?? false;
    const y = held ? -rest.get() : height.get();
    const open = held ? (rest.get() > 0 ? 1 : 0) : progress.get();
    return { transform: [{ translateY: y + interpolate(open, [0, 1], [closed, opened]) }] };
  }, [closed, opened, leaving]);
}
