/**
 * 변환 중 Esc 공용 막기.
 *
 * 한국어 · 일본어 입력기에서 변환 중 Esc 는 「변환 취소」다. 그런데 창 · 패널 · 시트의 Esc 리스너도 같은 키를 받아
 * 창이 닫히고 쓰던 내용이 사라졌다(2026-12-24). 파일마다 `isComposing` 을 보는 대신 window capture 맨 앞에서 한 번 끊는다.
 *
 * - **등록 순서가 전부다.** 같은 window capture 리스너끼리는 먼저 붙은 쪽이 먼저 불린다. 그래서 React effect 가 아니라
 *   하이드레이션 전에 도는 `src/instrumentation-client.ts` 에서 부른다.
 * - `preventDefault` 는 하지 않는다 — 입력기의 변환 취소는 그대로 돼야 한다.
 * - `keyCode === 229`: Safari 는 `compositionend` 를 keydown 보다 먼저 보낼 수 있어 그때는 `isComposing` 이 이미 false 다
 *   (WebKit 165004). 입력기가 처리한 키라는 표시로 229 만 남는다.
 */
const INSTALLED = Symbol.for("foldy.ime-escape-guard");

export function isImeEscape(event: Pick<KeyboardEvent, "key" | "isComposing" | "keyCode">): boolean {
  return event.key === "Escape" && (event.isComposing || event.keyCode === 229);
}

/** 여러 번 불러도(HMR 로 모듈이 새로 평가돼도) window 하나에 한 번만 붙는다. */
export function installImeEscapeGuard(target: Window): void {
  const marked = target as Window & { [INSTALLED]?: true };
  if (marked[INSTALLED]) return;
  marked[INSTALLED] = true;
  target.addEventListener(
    "keydown",
    (event) => {
      if (isImeEscape(event)) event.stopImmediatePropagation();
    },
    true,
  );
}
