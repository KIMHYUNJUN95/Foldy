// 웹 문서에 넣는 가로채기 — 앱 안 웹 화면이 아직 못 하는 두 가지를 막고 앱에 알린다.
// ① 빈 창 `window.open("")` + `document.write`: 창이 하나뿐인 웹뷰에서는 지금 화면을 덮어 빠져나올 수 없다. null 을 돌려준다(팝업 막힘과 같다).
// ② 페이지가 만든 파일(`blob:` · `data:`) 내려받기: 웹뷰가 조용히 버린다.
// ③ 새 문서가 시작됐다는 알림: Android 웹뷰는 주소만 바뀌어도(replaceState) `onLoadStart` 를 부른다. 그걸로 시트 표시를 지우면
//    열린 시트를 닫힌 것으로 안다. 새 문서마다 한 번 도는 이 스크립트가 직접 알린다.
// 앱이 넣고 앱이 읽는 신호라 웹 계약(`parseStaffWebMessage`)과 섞지 않는다.

/** `painted` 는 core/pagePainted.ts 가 보낸다. */
export type PageGuardNotice = 'window' | 'file' | 'document' | 'painted';

export function pageGuardScript(): string {
  return (
    `(function(){try{if(window.__foldyGuard)return;window.__foldyGuard=true;` +
    `var tell=function(k){try{window.ReactNativeWebView.postMessage(JSON.stringify({foldyGuard:k}));}catch(e){}};tell('document');` +
    `var open=window.open;window.open=function(u){var s=u===undefined||u===null?'':String(u);` +
    `if(!s||/^about:blank/i.test(s)){tell('window');return null;}` +
    `if(/^(blob|data):/i.test(s)){tell('file');return null;}return open.apply(window,arguments);};` +
    `var made=function(a){return !!a&&/^(blob|data):/i.test(a.href||'');};` +
    `var click=window.HTMLAnchorElement.prototype.click;` +
    `window.HTMLAnchorElement.prototype.click=function(){if(made(this)){tell('file');return;}return click.apply(this,arguments);};` +
    `window.document.addEventListener('click',function(e){var t=e.target;var a=t&&t.closest?t.closest('a[href]'):null;` +
    `if(made(a)){e.preventDefault();e.stopPropagation();tell('file');}},true);` +
    `}catch(e){}})();true;`
  );
}

export function parsePageGuardMessage(raw: unknown): PageGuardNotice | null {
  if (typeof raw !== 'string' || raw.length > 64) return null;
  try {
    const kind = (JSON.parse(raw) as { foldyGuard?: unknown } | null)?.foldyGuard;
    return kind === 'window' || kind === 'file' || kind === 'document' || kind === 'painted' ? kind : null;
  } catch {
    return null;
  }
}

/**
 * 주소만 바뀐 이동(문서는 그대로)을 놓치지 않게 — Android 웹뷰는 이때도 「읽는 중」 신호 하나만 보내고 끝낼 때가 있다
 * (`doUpdateVisitedHistory` 가 그 순간의 진행률로 `loading` 을 정한다). 「다 열림」이 따로 오지 않으므로 문서에 직접 묻는다.
 * 이미 다 열린 문서만 지금 주소를 답한다. 새 문서를 읽는 중이면 답하지 않는다 — 그때는 「다 열림」 신호가 온다.
 */
export function settledProbeScript(): string {
  return `(function(){try{if(document.readyState==='complete')window.ReactNativeWebView.postMessage(JSON.stringify({foldySettled:location.href}));}catch(e){}})();true;`;
}

/** 물음의 답 — 기다리던 주소와 같을 때만. 새 문서로 넘어가기 직전의 옛 문서가 답한 것은 버린다. */
export function settledUrl(raw: unknown, waiting: string | null): string | null {
  if (typeof raw !== 'string' || raw.length > 16_384 || !waiting) return null;
  try {
    return (JSON.parse(raw) as { foldySettled?: unknown } | null)?.foldySettled === waiting ? waiting : null;
  } catch {
    return null;
  }
}
