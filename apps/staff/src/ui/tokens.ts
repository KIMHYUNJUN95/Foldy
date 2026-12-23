// 앱 틀의 색 · 치수 — 웹 셸(src/app/globals.css 의 탭 바 · 레일 · 메뉴 · 로그인 규칙)과 같은 값. 순수 파일.
export const ui = {
  background: '#ffffff',
  ink: '#16141f',
  muted: '#6b6878',
  line: '#e0e0e6',
  separator: '#E4E3E9',
  primary: '#7A52E6',
  primaryPress: '#5a30cf',
  /** 고른 항목의 글자 · 아이콘(흰 바탕에서 4.5:1 이상). */
  active: '#5a30cf',
  menuActive: '#6334ce',
  activeFill: '#f2edff',
  ring: '#eee8fc',
  fabFill: '#f1ecfd',
  fabInk: '#7652ce',
  disabledFill: '#e6e1f5',
  disabledInk: '#8b80ac',
  danger: '#c5282e',
  dangerFill: '#fdecec',
  pressFill: '#f6f5f9',
  scrim: 'rgba(15, 23, 42, 0.38)',
} as const;

export const metrics = {
  loginMaxWidth: 400,
  railWidth: 78,
  sidebarWidth: 248,
  drawerMaxWidth: 320,
  sheetMaxWidth: 460,
} as const;

/** 서랍 · 시트 움직임 — cubic-bezier(0.32, 0.72, 0, 1). */
export const DRAWER_EASING = [0.32, 0.72, 0, 1] as const;
export const DRAWER_MS = 280;

/** 기기 글자 크기를 따르는 위쪽 한도 — 웹(native-shell-bridge 의 TEXT_ZOOM_MAX)과 같다. */
export const MAX_FONT_SCALE = 1.35;
