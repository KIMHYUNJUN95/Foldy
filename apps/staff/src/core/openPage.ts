// 웹 셸은 창이 아니라 안쪽 칸이 구른다(mobile-shell.tsx `data-shell-column` 의 부모) — 그 칸을 올린다.
// 맨 위에 오면 웹이 위 줄을 되돌리고 앱 탭 바도 돌려놓으라고 알린다.
const TO_TOP =
  `var c=document.querySelector('[data-shell-column]');` +
  `var calm=window.matchMedia('(prefers-reduced-motion: reduce)').matches;` +
  `((c&&c.parentElement)||window).scrollTo({top:0,behavior:calm?'auto':'smooth'});`;

/** 보고 있는 웹 화면을 맨 위로(상태 줄 누르기). */
export function scrollTopScript(): string {
  return `(function(){try{${TO_TOP}}catch(e){}})();true;`;
}

/**
 * 웹 화면을 이 주소로 보내는 스크립트. 이미 그 화면이면 맨 위로 올린다.
 * `retapId` — 하단 탭을 다시 눌렀을 때 그 탭의 id. 웹 탭 바와 같이 첫 화면에서만 `foldy:tab-retap` 을 알린다(할 일은 보기를 「오늘」로 되돌린다).
 */
export function openPageScript(href: string, retapId?: string): string {
  const retap = retapId ? `window.dispatchEvent(new CustomEvent('foldy:tab-retap',{detail:${JSON.stringify(retapId)}}));` : '';
  return `(function(){try{var t=${JSON.stringify(href)};if(location.pathname+location.search!==t){location.assign(t);return;}${TO_TOP}${retap}}catch(e){}})();true;`;
}
