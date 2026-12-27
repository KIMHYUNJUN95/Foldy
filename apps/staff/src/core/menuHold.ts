// 떠 있는 OS 메뉴와 뒤의 앱 화면 사이의 약속(그리기는 ui/NativeMenu.tsx).

export type MenuHold = ReturnType<typeof createMenuHold>;

export function createMenuHold() {
  const waits = new Set<object>();
  const listeners = new Set<() => void>();
  const touches = new Set<() => void>();
  const tell = () => listeners.forEach((listener) => listener());
  return {
    /** 고른 화면을 열기까지 기다린다 — 그사이 다른 단추를 눌러 두 화면이 겹치지 않게 앱의 누름을 막는다. 돌려준 함수로 푼다. */
    hold(): () => void {
      const mine = {};
      waits.add(mine);
      tell();
      return () => {
        if (waits.delete(mine)) tell();
      };
    },
    held: () => waits.size > 0,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** 앱 화면에 손이 닿았다 — 메뉴가 떠 있으면 올 수 없는 신호이므로, 떠 있다고 아는 메뉴는 이미 닫힌 것이다. */
    touched: () => touches.forEach((listener) => listener()),
    onTouch(listener: () => void): () => void {
      touches.add(listener);
      return () => void touches.delete(listener);
    },
  };
}
