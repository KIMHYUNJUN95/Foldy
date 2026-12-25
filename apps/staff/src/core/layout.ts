// 앱 틀의 폭 규칙 (docs/product/16-mobile-navigation.md 「직원 앱(React Native) 안 웹 화면」).
// 웹 화면 폭 = 기기 폭 − 앱 레일/사이드바. 웹의 2분할은 웹 폭 1000 이상에서 켜지므로 사이드바(248)는 1248 부터 쓴다.

export type NavMode = 'tabs' | 'rail' | 'sidebar';

export const RAIL_MIN_WIDTH = 600;
export const SIDEBAR_MIN_WIDTH = 1248;
export const SIDEBAR_MIN_HEIGHT = 600;
/** 시트를 가운데 카드로 띄우는 폭(웹의 tablet 과 같다). */
export const CARD_MIN_WIDTH = 1000;

export function navModeOf(width: number, height: number): NavMode {
  if (!(width >= RAIL_MIN_WIDTH)) return 'tabs';
  if (width >= SIDEBAR_MIN_WIDTH && height >= SIDEBAR_MIN_HEIGHT) return 'sidebar';
  return 'rail';
}

export function sheetCentredAt(width: number, height: number): boolean {
  return width >= CARD_MIN_WIDTH && height >= SIDEBAR_MIN_HEIGHT;
}

/**
 * 시트(아래 시트 · 가운데 카드)가 가질 수 있는 가장 큰 높이. 보통은 화면의 86%.
 * 가운데 카드는 자판 위에 남는 자리 가운데에 놓이므로 그 자리(위아래로 상태 줄만큼, 적어도 바탕 여백 24)를 넘지 않는다 —
 * 넘으면 위가 잘리고 아래(주 단추)가 자판 뒤로 들어간다. 아래 시트는 높이 안에 자판만큼의 아래 여백이 들어 있어 위쪽만 본다.
 */
export function sheetMaxHeight({ height, keyboard, top, centred }: { height: number; keyboard: number; top: number; centred: boolean }): number {
  const usual = Math.round(height * 0.86);
  const room = centred ? height - keyboard - 2 * Math.max(top, 24) : height - top - 8;
  return Math.min(usual, Math.max(120, room));
}

/**
 * 폰 하단 탭 바의 높이(안전 영역 포함) — 위 여백 12 + 줄 46(가운데 단추 26 + 간격 6 + 글자 14) + 아래 max(16, 안전 영역). 웹 `.tabbar` 와 같다.
 * 탭 바 글자는 기기 글자 크기를 따르지 않으므로 늘 이 값이다.
 */
export function tabBarHeight(bottomInset: number): number {
  return 58 + Math.max(16, bottomInset);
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
