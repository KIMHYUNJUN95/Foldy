// 웹 세션을 닫는 스크립트. 늘 **우리 서버가 준 문서 안에서** 폼을 보낸다: 앱이 주소를 바로 POST 로 열면(Android `postUrl`) 보낸 문서가
// 없어 `Origin: null` 이 실리고, 서버(`/auth/sign-out`)는 다른 사이트의 요청으로 보고 거절한다.
import { SIGN_OUT_PATH } from './urls.ts';

const SUBMIT = `var f=document.createElement('form');f.method='POST';f.action='${SIGN_OUT_PATH}';document.body.appendChild(f);f.submit();`;

/** 이미 열린 우리 문서에 넣는다. */
export const SIGN_OUT = `(function(){try{${SUBMIT}}catch(e){}})();true;`;

/**
 * 문서가 시작될 때 넣는다 — 몸통이 생기는 대로 한 번 보낸다(다 불러오기를 기다리지 않는다). 어느 화면으로 넘어갔든 우리 문서면 된다.
 * `/auth/` 아래(로그인 화면)는 이미 나간 것이라 보내지 않는다.
 */
export const SIGN_OUT_ON_LOAD =
  `(function(){if(window.__foldySignOut||location.pathname.indexOf('/auth/')===0)return;window.__foldySignOut=true;` +
  `var go=function(){if(!document.body){setTimeout(go,30);return;}try{${SUBMIT}}catch(e){}};go();})();true;`;
