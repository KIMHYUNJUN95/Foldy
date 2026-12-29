// 근태 홈의 색 · 치수 — 웹 `.att.att--home`(src/components/attendance/attendance.css)과 같은 값. 순수 파일(`__tests__/look.test.ts` 가 CSS 와 견준다).
// hsl · color-mix 로 적힌 웹 색은 같은 값의 16진수로 옮겼다(시험이 다시 계산한다).
export const look = {
  ink: '#16141f',
  soft: '#3a3746',
  muted: '#6b6878',
  faint: '#6f6c7c',
  track: '#ede7fc',
  primary: '#7a52e6',
  primaryInk: '#5a30cf',
  tint: '#f1ecfd',
  tile: '#f4f1fd',
  wash: '#f7f7f9',
  offFill: '#f4f4f7',
  offInk: '#76737f',
  lockFill: '#f0f0f4',
  sec: '#8b8898',
  chevron: '#b4b1bf',
  dot: '#d0cfd8',
  warnFill: '#fdf3e6',
  overFill: '#fdecee',
  overInk: '#9c2638',
  lateInk: '#a8590f',
  cardTitle: '#3b2a7a',
  cardBody: '#4a4658',
  expiredInk: '#ad2a3f',
  failInk: '#c0392b',
} as const;

/** 웹이 hsl 로 적은 색 — [16진수, 웹의 글]. */
export const FROM_HSL = {
  warn: ['#ae6e13', 'hsl(35 80% 38%)'],
  warnTitle: ['#955318', 'hsl(28 72% 34%)'],
  warnBody: ['#7e5f44', 'hsl(28 30% 38%)'],
  pay: ['#297a4c', 'hsl(146 50% 32%)'],
} as const;
export const warn = FROM_HSL.warn[0];
export const warnTitle = FROM_HSL.warnTitle[0];
export const warnBody = FROM_HSL.warnBody[0];
export const pay = FROM_HSL.pay[0];
/** 휴게 고리의 그라데이션(att-icons.tsx `attGradAmber`). */
export const AMBER = [
  ['#eba01e', 'hsl(38 84% 52%)'],
  ['#ab6617', 'hsl(32 76% 38%)'],
] as const;
/** 출근 전 QR 상자 바탕 — 웹 `color-mix(in oklab, 보라 8%, 흰색)`. */
export const IDLE_ICON_FILL = '#f3f2ff';
/** 퇴근 안내 시트의 아이콘 — 웹의 Tailwind amber-100 / amber-600. */
export const REMINDER = { fill: '#fef3c7', ink: '#d97706', fail: '#c4364b' } as const;

/** 글자와 바탕 — 대비 4.5:1 을 시험한다. 꺼진 단추 · 장식은 뺀다. */
export const TEXT_PAIRS: readonly (readonly [string, string])[] = [
  [look.ink, '#ffffff'],
  [look.muted, '#ffffff'],
  [look.faint, '#ffffff'],
  [look.primaryInk, '#ffffff'],
  [look.primaryInk, look.tint],
  ['#ffffff', look.primary],
  [look.soft, look.lockFill],
  [look.soft, look.warnFill],
  [warnTitle, look.warnFill],
  [warnBody, look.warnFill],
  [warnBody, look.overFill],
  [look.overInk, look.overFill],
  [look.cardTitle, look.tile],
  [look.cardBody, look.tile],
  [look.expiredInk, look.overFill],
  [look.lateInk, '#ffffff'],
  [look.failInk, '#ffffff'],
  [pay, '#ffffff'],
];

/** 웹에서 줄 높이를 따로 정하지 않은 글자 — Tailwind 기본값 1.5 를 물려받는다. 안 주면 글꼴 높이(1.3배)로 줄어든다. */
export const leading = (fontSize: number) => ({ fontSize, lineHeight: fontSize * 1.5 });

/** 앱 글꼴의 본래 높이(글자 크기의 배수) — `ui/__tests__/font.test.ts` 가 지킨다. */
export const FONT_HEIGHT = 1.3;
/**
 * 웹의 줄 높이(`box`)가 글꼴 높이보다 작은 글자. iOS 는 그런 `lineHeight` 를 가운데로 맞추지 않아 글자가 위로 올라간다.
 * 줄 높이는 글꼴 높이만큼 주고, 넘치는 몫은 위아래 여백에서 뺀다.
 */
export const tight = (fontSize: number, box = fontSize) => {
  const lineHeight = Math.ceil(fontSize * FONT_HEIGHT);
  return { fontSize, lineHeight, marginVertical: (box - lineHeight) / 2 };
};

/**
 * 가린 금액의 자국 — 웹은 투명 글자(15px) 뒤 8px 흐림 그림자(표준편차 4)다. 획이 가늘어 가장 진한 곳도 바탕의 1/4 쯤이다.
 * 글자 그림자는 iOS · Android 가 다르게 그려서 쓰지 않고, 끝이 둥근 옅은 선을 겹쳐 같은 모양(글자 줄처럼 가로로 고르고 위아래로 얇은 띠)을 만든다.
 * `width` = 줄에서 차지하는 글자 폭, `spread` = 밖으로 번지는 폭.
 */
export const SMEAR = {
  height: 12,
  spread: 8,
  /** 금액이 있을 때 · 값이 없을 때(웹의 `---`). 자릿수는 드러내지 않는다. */
  amount: { width: 60, opacity: 0.24 },
  none: { width: 27, opacity: 0.1 },
  /** 겹치는 선의 두께 — 숫자 높이의 띠를 표준편차 4 로 흐린 진하기를 같은 간격으로 나눈 값. */
  layers: [25.2, 20.8, 18.3, 16.3, 14.7, 13.2, 11.8, 10.4, 8.9, 7.4, 5.6, 3.2],
} as const;

export const RING = { size: 240, radius: 110, width: 12 } as const;
export const RING_LENGTH = 2 * Math.PI * RING.radius;
export const size = { gap: 22, foldMax: 520, tabletMax: 1080, tabletGap: 48, button: 50, buttonRadius: 14, row: 62, tile: 36, logRow: 52 } as const;
