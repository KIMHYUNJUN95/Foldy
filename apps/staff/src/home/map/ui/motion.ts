// 건물 지도의 움직임 — 웹 dashboard-building-map.css 와 같은 시간 · 곡선.
import { Easing, FadeInDown, Keyframe } from 'react-native-reanimated';

export const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

/** 펼친 자리가 들어올 때(`dhm-swap`). */
export const swapIn = (ms: number) => FadeInDown.duration(ms).easing(EASE_OUT).withInitialValues({ transform: [{ translateY: 6 }] });

/** 방 칸이 차례로(`dhm-rm`). 방이 많은 건물에서 끝 칸이 늦지 않게 24칸 뒤로는 함께 나온다. */
export const roomIn = (index: number) =>
  new Keyframe({
    0: { opacity: 0, transform: [{ scale: 0.9 }] },
    100: { opacity: 1, transform: [{ scale: 1 }], easing: EASE_OUT },
  })
    .duration(380)
    .delay(160 + Math.min(index, 24) * 22);
