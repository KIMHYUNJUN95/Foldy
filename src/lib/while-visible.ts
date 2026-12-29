// 보이는 동안만 하는 일. React 없음. 무엇을 「보임」으로 볼지는 넘기는 문서가 정한다(직원 통화 벨은 `staffPaneDocument`).

export type VisibilityDocument = {
  visibilityState: DocumentVisibilityState;
  addEventListener: (type: "visibilitychange", listener: () => void) => void;
  removeEventListener: (type: "visibilitychange", listener: () => void) => void;
};

const isVisible = (doc: Pick<VisibilityDocument, "visibilityState">) => doc.visibilityState === "visible";

/**
 * 보이는 동안만 `start` 를 켜 둔다(돌려준 함수로 끈다). 숨었다 다시 보이면 `before` 가 「아직 할 일이 있다」(true)고 할 때만 켠다.
 * `before` 가 실패하면 모르는 것이므로 켠다.
 */
export function runWhileVisible(doc: VisibilityDocument, { start, before }: { start: () => () => void; before: () => Promise<boolean> }): () => void {
  let stop: (() => void) | null = null;
  /** 숨거나 끝나면 오른다 — 기다리던 켜기를 버린다. */
  let turn = 0;
  const quiet = () => {
    turn += 1;
    stop?.();
    stop = null;
  };
  const onChange = () => {
    if (!isVisible(doc)) return quiet();
    if (stop) return;
    const mine = (turn += 1);
    const go = (still: boolean) => {
      if (still && mine === turn) stop = start();
    };
    void before().then(go, () => go(true));
  };
  if (isVisible(doc)) stop = start();
  doc.addEventListener("visibilitychange", onChange);
  return () => {
    doc.removeEventListener("visibilitychange", onChange);
    quiet();
  };
}
