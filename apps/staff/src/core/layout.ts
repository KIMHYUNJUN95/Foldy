// 앱 틀의 폭 규칙 (docs/product/16-mobile-navigation.md 「직원 앱(React Native) 안 웹 화면」).
// 웹 화면 폭 = 기기 폭 − 앱 레일/사이드바. 웹의 2분할은 웹 폭 1000 이상에서 켜지므로 사이드바(248)는 1248 부터 쓴다.

export type NavMode = 'tabs' | 'rail' | 'sidebar';

export const RAIL_MIN_WIDTH = 600;
export const SIDEBAR_MIN_WIDTH = 1248;
export const SIDEBAR_MIN_HEIGHT = 600;
/** 목록과 상세를 나란히 두는 폭(웹의 tablet 과 같다). */
export const CARD_MIN_WIDTH = 1000;

export function navModeOf(width: number, height: number): NavMode {
  if (!(width >= RAIL_MIN_WIDTH)) return 'tabs';
  if (width >= SIDEBAR_MIN_WIDTH && height >= SIDEBAR_MIN_HEIGHT) return 'sidebar';
  return 'rail';
}

/**
 * 폰 하단 탭 바의 높이(안전 영역 포함) — 위 여백 12 + 줄 46(가운데 단추 26 + 간격 6 + 글자 14) + 아래 max(16, 안전 영역). 웹 `.tabbar` 와 같다.
 * 탭 바 글자는 기기 글자 크기를 따르지 않으므로 늘 이 값이다.
 */
export function tabBarHeight(bottomInset: number): number {
  return 58 + Math.max(16, bottomInset);
}

const inset = (value: number) => (value > 0 ? value : 0);

/**
 * 웹 화면 칸을 위로 올리는 높이(px). iOS 는 상태 줄 자리(y=0)까지 올린다 — 웹 셸이 `env(safe-area-inset-top)` 으로 그 자리를 비우고,
 * 웹의 밀어서 뒤로 · 전체 화면 창이 상태 줄까지 함께 움직인다(기존 앱과 같다). 동반 화면(Companion)도 같은 방식이다.
 * Android 는 0 — WebView 의 `env()` 가 상태 줄 높이를 주는지 버전마다 달라, 앱 틀이 비운다(지금 그대로).
 */
export function webTopLift(platform: string, topInset: number): number {
  return platform === 'ios' ? inset(topInset) : 0;
}

/** 웹 시트가 열린 동안 앱이 상태 줄 자리를 어둡게 덮을지. 웹 화면이 그 자리까지 찼으면 웹의 막이 이미 덮는다 — 두 번 덮지 않는다. */
export function statusStripDim(input: { dimmed: boolean; lift: number; native: boolean }): boolean {
  return input.dimmed && (input.native || !(input.lift > 0));
}

/**
 * 상태 줄 글자를 밝게 할 때인가 — 지금 보이는 웹 화면에 어두운 전체 화면 창(사진 크게 보기 · 촬영 · 통화)이 열려 있을 때만.
 * 창이 닫히면(닫기 · 뒤로 · 새 문서 · 화면 오류는 모두 `modal` 닫힘으로 온다) 남아 있는 `dark` 값과 상관없이 어두운 글자로 돌아간다.
 * `covered` = 앱 메뉴 · 동반 화면 · 로그아웃 · 회사 바꾸기처럼 밝은 화면이 그 위를 덮고 있다.
 */
export function statusBarLight(input: { modal: boolean; dark: boolean; native: boolean; covered: boolean }): boolean {
  return input.modal && input.dark && !input.native && !input.covered;
}

/**
 * 네이티브 스택(밀려 들어오는 화면)을 위로 올리는 높이(px). iOS 의 밀어서 뒤로가 상태 줄 자리까지 함께 움직이게 한다 — 안 올리면
 * 그 자리만 멈춰 있다. 올린 만큼 화면 안쪽을 다시 내리므로 내용의 자리는 같다. 두 칸(`still`)은 움직임이 없어 올리지 않는다.
 */
export function stackTopBleed(input: { platform: string; topInset: number; still: boolean }): number {
  return input.platform === 'ios' && !input.still ? inset(input.topInset) : 0;
}

/** `<html>` 에 표시를 다는 스크립트. 문서가 막 시작돼 `documentElement` 가 아직 없으면 생길 때 단다. */
function markerScript(state: string, apply: string): string {
  return (
    `(function(){try{${state}` +
    `var set=function(){var e=document.documentElement;if(!e)return false;${apply}return true;};` +
    `if(!set()){var o=new MutationObserver(function(){if(set())o.disconnect();});o.observe(document,{childList:true});}` +
    `}catch(e){}})();true;`
  );
}

/** 웹 문서에 「앱이 레일을 그리는 중」 표시를 달거나 떼는 스크립트. */
export function navMarkerScript(rail: boolean): string {
  return markerScript(
    `window.__foldyStaffNav=${rail ? `'rail'` : 'null'};`,
    `if(window.__foldyStaffNav==='rail'){e.setAttribute('data-staff-app-nav','rail')}else{e.removeAttribute('data-staff-app-nav')}`,
  );
}

/**
 * 웹 문서에 「앱 탭 바가 웹 화면 위에 겹쳐 있다」와 그 높이를 다는 스크립트 — 웹이 본문 아래를 그만큼 비운다(globals.css).
 * `height` 는 웹 화면 안에서 덮이는 높이(px). 탭 바가 없으면(레일 · 사이드바 · 자판) null → `off`(겹쳐 그릴 줄 아는 앱이지만 지금은 없다).
 */
export function tabBarMarkerScript(height: number | null): string {
  return markerScript(
    `window.__foldyStaffTabBar=${height === null ? 'null' : Math.round(height)};`,
    `var h=window.__foldyStaffTabBar;` +
      `if(h===null){e.setAttribute('data-staff-app-tabbar','off');e.style.removeProperty('--staff-app-tabbar-h')}` +
      `else{e.style.setProperty('--staff-app-tabbar-h',h+'px');e.setAttribute('data-staff-app-tabbar','overlay')}`,
  );
}
