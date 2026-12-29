// 급여 금액 가리기 — 웹 `stayops:attendance:pay-amount-visible` 와 같은 뜻(기본 = 가림). 가렸는지만 기기에 적고 **금액은 어디에도 적지 않는다.**
// 로그아웃 · 회사 바꾸기 때 가림으로 돌아간다 — 같은 기기를 쓰는 다음 사람 · 다른 회사의 금액이 처음부터 보이지 않게. 순수 로직.
export function createPayMask(disk: { load: () => string | null; save: (text: string) => void }) {
  let masked: boolean | null = null;
  const listeners = new Set<() => void>();
  function getState(): boolean {
    if (masked !== null) return masked;
    try {
      masked = disk.load() !== 'shown';
    } catch {
      masked = true;
    }
    return masked;
  }
  function set(next: boolean) {
    masked = next;
    try {
      disk.save(next ? 'masked' : 'shown');
    } catch {
      // 이번 실행 동안만 지킨다.
    }
    for (const listener of [...listeners]) listener();
  }
  return {
    getState,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    toggle: () => set(!getState()),
    reset: () => {
      if (!getState()) set(true);
    },
  };
}

export type PayMask = ReturnType<typeof createPayMask>;
