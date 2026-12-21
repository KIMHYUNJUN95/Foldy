// 탭으로 움직일 때의 공통 곡선. globals.css의 --ease-panel과 맞춘다.
export const PANEL_EASE = "cubic-bezier(0.25, 0.48, 0.3, 1)";

// 놓는 지점에서 목적지까지의 거리(px), 목적지 방향 속도(px/ms), 기본 시간(ms).
// 첫 기울기 y1/x1을 속도에 맞추고, 마지막은 수평으로 끝낸다.
export function panelMotion(distance: number, velocity: number, duration: number) {
  const remaining = Math.max(1, distance);
  const speed = Math.max(0, velocity);
  const time = Math.round(Math.min(duration, Math.max(150,
    Math.min(175 + remaining * 0.85, speed > 0 ? 2.4 * remaining / speed : duration))));
  const slope = Math.min(3, speed * time / remaining);
  return { duration: time, easing: `cubic-bezier(0.28, ${0.28 * slope}, 0.38, 1)` };
}
