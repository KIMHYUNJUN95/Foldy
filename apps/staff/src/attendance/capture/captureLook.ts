// 촬영 · 결과 · 완료 화면의 색 · 치수 · 움직임 — 웹 `.capw` · `.capr`(attendance.css) · `.cind`(clock-done.css)와 같은 값. 순수 파일(`__tests__/captureLook.test.ts` 가 견준다).
export const scan = {
  back: '#0e0d13',
  veil: 'rgba(14,13,19,.62)',
  hint: 'rgba(255,255,255,.82)',
  glass: 'rgba(255,255,255,.12)',
  closeFill: 'rgba(255,255,255,.1)',
  locked: '#b9a0fa',
  gpsWait: '#f5b83d',
  gpsOk: '#22a06b',
  gpsOkHalo: 'rgba(34,160,107,.25)',
  gpsBad: '#e5484d',
  ink: '#16141f',
} as const;

export const FRAME = { phone: 250, wide: 280, radius: 22, corner: 46, cornerWidth: 4, cornerRadius: 18, breathe: 3, lineInset: 16, lineTravelInset: 34, locked: 0.94 } as const;
/** 틀의 한 변 — 웹 `min(S, 66vw)`. 가로로 든 폰은 높이가 모자라 더 줄인다(웹에는 없다). */
export const frameSize = (width: number, height: number) => Math.min(width >= 600 ? FRAME.wide : FRAME.phone, width * 0.66, height < 500 ? height * 0.3 : Infinity);

export const result = {
  title: '#16141f',
  text: '#6b6878',
  primary: '#7a52e6',
  strongLink: '#5a30cf',
  tone: { ok: { fill: '#f1ecfd', ink: '#7a52e6' }, bad: { fill: '#fdecec', ink: '#e5484d' }, warn: { fill: '#fdf3e2', ink: '#b7791f' } },
} as const;

export const done = {
  dot: '#22a06b',
  ring: '#3dd68c',
  spark: '#b9a0fa',
  kicker: '#1f7a4d',
  colon: '#b4b1bf',
  bar: '#efeff3',
  barFrom: '#d9ccfb',
  primary: '#7a52e6',
  time: 84,
} as const;

/** 웹 CSS 의 스프링(`--sp` · `--spb`) — 감쇠 진동을 같은 간격으로 뽑은 값. */
export const SPRING = [0, 0.034, 0.123, 0.247, 0.39, 0.536, 0.677, 0.804, 0.912, 0.999, 1.064, 1.109, 1.136, 1.147, 1.146, 1.135, 1.119, 1.098, 1.077, 1.055, 1.036, 1.019, 1.005, 0.994, 0.986, 0.981, 0.979, 0.978, 0.979, 0.981, 0.984, 0.987, 0.991, 0.994, 0.996, 0.999, 1, 1.002, 1.003, 1.003, 1];
export const SPRING_BOUNCE = [0, 0.045, 0.16, 0.317, 0.49, 0.657, 0.801, 0.913, 0.989, 1.032, 1.047, 1.042, 1.024, 1.002, 0.982, 0.968, 0.962, 0.962, 0.968, 0.976, 0.985, 0.993, 0.999, 1.003, 1.005, 1.005, 1.004, 1.002, 1, 0.999, 0.998, 0.998, 0.998, 0.999, 0.999, 1, 1, 1, 1, 1, 1];

/** 표를 잇는 곡선 — 움직임 스레드에서 돈다. */
export function sampled(table: readonly number[], at: number): number {
  'worklet';
  const place = Math.min(Math.max(at, 0), 1) * (table.length - 1);
  const low = Math.min(Math.floor(place), table.length - 2);
  return table[low] + (table[low + 1] - table[low]) * (place - low);
}

/** 완료 화면의 차례(ms) — [늦춤, 길이]. */
export const TIMING = {
  open: [80, 560],
  dot: [520, 580],
  ring: [560, 740],
  spark: [600, 900],
  check: [680, 300],
  line1: [790, 700],
  line2: [860, 700],
  line3: [930, 700],
  digits: [1230, 760],
  digitsFirst: [1370, 760],
  digitStep: 60,
  underline: [1350, 550],
  button: [1550, 600],
  meta: [1650, 400],
  bar: [1750, 800],
  start: [1750, 420],
  startRing: [2250, 1000],
} as const;

/** 첫 출근의 불꽃 12개 — 웹과 같은 각도 · 거리 · 늦춤. */
export const SPARKS = Array.from({ length: 12 }, (_, index) => {
  const angle = ((-90 + (index - 5.5) * 14) * Math.PI) / 180;
  const reach = 70 + ((index * 37) % 5) * 14;
  const big = (index + 1) % 3 === 0;
  return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach, delay: (index % 4) * 30, size: big ? 6 : 4, color: big ? done.ring : done.spark };
});
