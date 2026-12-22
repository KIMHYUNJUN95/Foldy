import { useEffect, useState } from 'react';
import { View } from 'react-native';

/**
 * 측정용(busy=1 일 때만 그려진다): 한 프레임쯤마다 레이아웃이 바뀌는 React 갱신을 일으킨다.
 * 실제 앱에서 새 메시지 · 글자 입력이 키보드 움직임과 겹치는 상황을 되풀이해 만든다.
 */
export function BusyProbe() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), 16);
    return () => clearInterval(timer);
  }, []);
  return <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, height: 1, width: 1 + (tick % 2) }} />;
}
