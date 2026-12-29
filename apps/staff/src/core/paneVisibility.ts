// 앱이 숨긴 화면의 규칙 — 여기 한 곳. 다른 탭을 보는 동안에도 화면은 그 자리 그 크기로 살아 있다(쓰던 글 · 고른 칸 · 스크롤 자리).
//
// 스타일의 display none 은 쓰지 않는다: Fabric 이 그 아래 네이티브 뷰를 화면에서 떼어 돌려쓰기 함에 넣고(iOS), 웹 화면은 그때 없어져
// 돌아오면 처음부터 다시 열린다(RNCWebView `prepareForRecycle`). 목록의 스크롤 자리도 같이 사라진다.
// 예외: 5분 넘게 떠난 사이 새 배포가 있고 입력 중이 아니면, 돌아올 때 웹이 스스로 통째로 다시 연다(웹 resume-refresh.tsx).
// `zIndex` 로 보이는 화면을 올리지도 않는다 — 순서가 바뀌면 네이티브 뷰를 뗐다 다시 붙인다.

/** 화면의 맨 바깥 View 에 그대로 편다. `collapsable: false` — 값이 바뀌어도 네이티브 뷰가 합쳐지거나 갈라지지 않는다. */
export function panePresence(visible: boolean) {
  return {
    collapsable: false,
    pointerEvents: visible ? 'auto' : 'none',
    accessibilityElementsHidden: !visible,
    importantForAccessibility: visible ? 'auto' : 'no-hide-descendants',
    style: { opacity: visible ? 1 : 0 },
  } as const;
}

/**
 * 웹 문서에도 「숨었다 · 돌아왔다」를 알리는 스크립트. 웹 화면은 붙어 있는 한 스스로를 늘 보이는 것으로 안다 —
 * 그대로 두면 연 탭 수만큼 주기 조회 · 실시간 다시 읽기가 돈다. 웹은 이미 `document.visibilityState` 로 이런 일을 멈추고,
 * 돌아오면 밀린 것을 읽으므로 그 값만 맞춰 준다. 숨은 동안 앱이 뒤로 갔다 와도 깨어나지 않는다.
 *
 * - 숨길 때는 쓰던 칸에서 나온다(자판이 다음 화면에 남지 않게).
 * - 알리는 순간만 `<html data-pane>` 을 단다 — 웹 진입 모션(src/lib/entry-replay.ts)은 30초 넘게 숨었다 돌아오면 다시 나오는데,
 *   앱 안에서 탭을 옮긴 것은 다시 접속한 것이 아니다. 그 모션은 이 표시가 있으면 나오지 않는다. 같은 순간에 떼므로 그려지지 않는다.
 * - 2분할 오른쪽 칸(같은 출처 iframe)도 같이 바꾼다.
 */
export function paneVisibilityScript(visible: boolean): string {
  return (
    `(function(v){var set=function(w){try{var d=w.document,s=w.__foldyPane;if(!s){` +
    `var real=Object.getOwnPropertyDescriptor(w.Document.prototype,'visibilityState').get;` +
    `var state=function(){return s.away?'hidden':real.call(d);};` +
    `s=w.__foldyPane={away:false};s.last=state();s.state=state;` +
    `Object.defineProperty(d,'visibilityState',{configurable:true,get:state});` +
    `Object.defineProperty(d,'hidden',{configurable:true,get:function(){return state()!=='visible';}});` +
    // 기기가 낸 신호인데 웹이 보는 값이 그대로면(숨은 화면) 웹에 전하지 않는다.
    `d.addEventListener('visibilitychange',function(e){var n=state();if(e.isTrusted&&n===s.last)e.stopImmediatePropagation();s.last=n;},true);}` +
    `if(!v){var a=d.activeElement;if(a&&a!==d.body&&a.blur)a.blur();}` +
    `s.away=!v;if(s.state()!==s.last){var h=d.documentElement,mark=h&&!h.hasAttribute('data-pane');` +
    `if(mark)h.setAttribute('data-pane','');` +
    `try{d.dispatchEvent(new w.Event('visibilitychange',{bubbles:true}));}finally{if(mark)h.removeAttribute('data-pane');}}` +
    `}catch(e){}try{for(var i=0;i<w.length;i++)set(w[i]);}catch(e){}};set(window);})(${visible});true;`
  );
}

/** 쓰던 칸에서만 나온다 — 앞에서 물러났지만 깨어 있는 동반 화면(숨은 것이 아니라 `paneVisibilityScript(false)` 를 쓰지 않는다). */
export const WEB_BLUR =
  `(function(){var out=function(w){try{var d=w.document,a=d.activeElement;if(a&&a!==d.body&&a.blur)a.blur();}catch(e){}` +
  `try{for(var i=0;i<w.length;i++)out(w[i]);}catch(e){}};out(window);})();true;`;
