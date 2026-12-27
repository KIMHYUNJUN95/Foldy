// 웹 문서가 보여 줄 만해졌는가 — 앱의 자리 표시(web/PagePlaceholder)를 걷을 때. 답은 `parsePageGuardMessage` 가 `painted` 로 읽는다.
// 서버는 로딩 자리(셸 + `.fldr` 로더)를 먼저 보내고 본문을 이어 보낸다. 로더에서 걷으면 자리 표시 → 로더 → 본문으로 두 번 바뀌므로
// 본문이 그 자리에 들어온 뒤에 알린다. 셸이 없는 화면(계정 · 오류)은 문서를 다 읽었을 때다. 다 열리고 1.5초가 지나면 무조건 알린다.
// 홈은 날짜 제목이 먼저 오고 로더가 그 안에 있다 — 칸 안에 로더가 남아 있으면 기다린다. 다만 본문이 온 뒤로는 1.5초까지만(늦는 일부 때문에 다 가리지 않게).

export function pagePaintedScript(): string {
  return (
    `(function(){try{if(window.__foldyPainted||window.top!==window)return;window.__foldyPainted=true;` +
    `var d=document,done=false,sent=false,part=false,watch=null;` +
    `var send=function(){if(sent)return;sent=true;try{window.ReactNativeWebView.postMessage(JSON.stringify({foldyGuard:'painted'}));}catch(e){}};` +
    // 두 프레임 뒤 — 실제로 그려진 다음. 숨은 화면은 프레임이 멈출 수 있어 시간으로도 보낸다.
    `var go=function(){if(done)return;done=true;if(watch)watch.disconnect();` +
    `window.requestAnimationFrame(function(){window.requestAnimationFrame(send);});window.setTimeout(send,150);};` +
    `var check=function(){if(done)return;var c=d.querySelector('[data-shell-column]'),f=c&&c.firstElementChild;` +
    `if(!c){if(d.readyState!=='loading'&&!d.querySelector('.fldr'))go();return;}` +
    `if(!f||f.classList.contains('fldr'))return;` +
    `if(!c.querySelector('.fldr'))go();else if(!part){part=true;window.setTimeout(go,1500);}};` +
    `watch=new MutationObserver(check);watch.observe(d,{childList:true,subtree:true});` +
    `d.addEventListener('DOMContentLoaded',check);` +
    `var late=function(){window.setTimeout(go,1500);};` +
    `if(d.readyState==='complete')late();else window.addEventListener('load',late);check();` +
    `}catch(e){}})();true;`
  );
}
