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

/** 「청소 현황」만 쓰는 색 — 웹 src/components/mobile/cleaning-board/cleaning-board.css 의 값 그대로. 글자에 쓰는 것은 대비 시험에 있다. */
export const brd = {
  /** 담당 칸의 글. */
  who: '#3c3a46',
  /** 진행 막대 · 하루 몫 막대의 「청소 중」 조각. */
  progressPiece: '#b9a3f2',
  waitPiece: '#dcdce2',
  /** 청소 중 고리의 바탕. */
  ringTrack: '#e5ddfb',
  liveDot: '#34c759',
  /** 꺼진 저장 단추. */
  offFill: '#e4e3e9',
  offInk: '#55525f',
} as const;
