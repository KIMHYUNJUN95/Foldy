// 「오늘 내 방」의 색 — 웹 src/components/mobile/shift/shift.css 의 `.shf-*` 값 그대로(순수 파일).
/** 웹 `.shf-*` 가 쓰는 색 — `__tests__/screen.test.ts` 가 글자 대비를 다시 계산한다. */
export const shf = {
  ink: '#16141f',
  body: '#3a3746',
  muted: '#6b6878',
  primary: '#7a52e6',
  live: '#5a30cf',
  warnInk: '#b4500a',
  warnDot: '#f07b1a',
  piece: '#e5e5ea',
  /** 끝난 번호 · 안 하는 방 번호의 글자 — 웹은 끝난 번호가 #6b6878 이지만 대비(4.5)가 모자라 한 단 짙게 쓴다. */
  offInk: '#55525f',
  skipFill: '#ececf0',
  quick: '#f2f2f7',
  pane: '#f2f2f7',
  picked: '#f4f1fd',
  inkButton: '#2b2f55',
  grayButton: '#f4f4f7',
  chevron: '#c4c4c7',
  icon: '#c7c7cc',
  white: '#ffffff',
} as const;
