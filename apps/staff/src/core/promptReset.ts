// 이름 · 카드 등록 안내는 「앱을 켤 때마다」 다시 뜬다(웹 identity-fill-prompt.tsx). 새 앱 안에서 웹은 「나중에」를 탭들이 함께 쓰는
// localStorage 에 적어 앱을 꺼도 남으므로, 앱이 켤 때 한 번 지운다.
// 「한 번」은 이번 실행 번호를 같은 저장소에 적어 가린다 — 어느 탭의 어느 문서에 넣어도 실행마다 첫 문서에서만 지워진다.

/** 웹 `staffPromptDismissSlot` 이 만드는 키의 앞부분. 어긋나면 시험이 실패한다. */
export const PROMPT_DISMISS_PREFIXES = ['foldy.identityPrompt.dismissed:', 'foldy.idCardPrompt.dismissed:'] as const;

const LAUNCH_KEY = 'foldy.app.launch';

/** 문서 내용보다 먼저 넣는다. `launch` 는 앱을 켤 때마다 다른 값. */
export function promptResetScript(launch: string): string {
  return (
    `(function(){try{var s=window.localStorage,k=${JSON.stringify(LAUNCH_KEY)},n=${JSON.stringify(launch)};` +
    `if(s.getItem(k)===n)return;var p=${JSON.stringify(PROMPT_DISMISS_PREFIXES)};` +
    `for(var i=s.length-1;i>=0;i--){var x=s.key(i);if(x&&p.some(function(q){return x.indexOf(q)===0;}))s.removeItem(x);}` +
    `s.setItem(k,n);}catch(e){}})();true;`
  );
}
