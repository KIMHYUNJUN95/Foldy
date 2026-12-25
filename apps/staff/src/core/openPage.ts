/**
 * 웹 화면을 이 주소로 보내는 스크립트. 이미 그 화면이면 맨 위로 올린다 — 웹 셸은 창이 아니라 안쪽 칸이 구르므로
 * (mobile-shell.tsx `data-shell-column` 의 부모) 그 칸을 올린다. 맨 위에 오면 웹이 위 줄을 되돌리고 앱 탭 바도 돌려놓으라고 알린다.
 */
export function openPageScript(href: string): string {
  const target = JSON.stringify(href);
  return (
    `(function(){try{var t=${target};if(location.pathname+location.search!==t){location.assign(t);return;}` +
    `var c=document.querySelector('[data-shell-column]');` +
    `var calm=window.matchMedia('(prefers-reduced-motion: reduce)').matches;` +
    `((c&&c.parentElement)||window).scrollTo({top:0,behavior:calm?'auto':'smooth'});}catch(e){}})();true;`
  );
}
