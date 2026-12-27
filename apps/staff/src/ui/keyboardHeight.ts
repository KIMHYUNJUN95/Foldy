import { useEffect, useState } from 'react';
import { Dimensions, Keyboard, Platform } from 'react-native';

import { keyboardEvents, keyboardHeight } from '../core/keyboard';

/** 자판 높이 — `enabled` 가 아니면 듣지 않는다(다시 그리지 않는다). */
export function useKeyboardHeight(enabled = true): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const measure = (at: { height: number; screenY: number; width: number } | null | undefined) => {
      const window = Dimensions.get('window');
      setHeight(keyboardHeight(at, window.height, Platform.OS === 'ios' ? window.width : undefined));
    };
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
