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
 * 웹 문서에 「앱이 레일을 그리는 중」 표시를 달거나 떼는 스크립트.
 * 문서가 막 시작돼 `documentElement` 가 아직 없으면 생길 때 단다.
 */
export function navMarkerScript(rail: boolean): string {
  return (
    `(function(){try{window.__foldyStaffNav=${rail ? `'rail'` : 'null'};` +
    `var set=function(){var e=document.documentElement;if(!e)return false;` +
    `if(window.__foldyStaffNav==='rail'){e.setAttribute('data-staff-app-nav','rail')}else{e.removeAttribute('data-staff-app-nav')}return true;};` +
    `if(!set()){var o=new MutationObserver(function(){if(set())o.disconnect();});o.observe(document,{childList:true});}` +
    `}catch(e){}})();true;`
  );
}
