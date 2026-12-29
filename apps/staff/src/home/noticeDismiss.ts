// Foldy 안내 닫기 — 웹(src/lib/platform-notice-dismiss.ts)과 같은 규칙: 안내 번호 + 고친 때로 기기에만 적는다.
// 고친 안내는 다시 보이고, 저장이 막히면 이번 실행 동안만 닫혀 있다. 순수 로직(저장소는 밖에서 넣는다).

type Notice = { id: string; updatedAt: string };

/** 저장소 한 칸의 크기에 맞춘 한도 — 웹 쿠키와 같다. */
const MAX_KEYS = 12;

const keyOf = ({ id, updatedAt }: Notice) => `${id}.${updatedAt}`;

export function createNoticeDismiss(disk: { load: () => string | null; save: (text: string) => void }) {
  let keys: ReadonlySet<string> | null = null;
  const listeners = new Set<() => void>();

  /** 처음 물을 때 읽는다. */
  function getState(): ReadonlySet<string> {
    if (keys) return keys;
    let saved: string | null = null;
    try {
      saved = disk.load();
    } catch {
      // 못 읽으면 안내가 다시 보일 뿐이다.
    }
    return (keys = new Set((saved ?? '').split('\n').filter(Boolean)));
  }

  function set(next: ReadonlySet<string>) {
    keys = next;
    try {
      disk.save([...next].slice(-MAX_KEYS).join('\n'));
    } catch {
      // 이번 실행 동안은 메모리의 값으로 닫혀 있다.
    }
    for (const listener of [...listeners]) listener();
  }

  return {
    getState,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    visible: <T extends Notice>(notices: readonly T[], dismissed: ReadonlySet<string>): T[] => notices.filter((notice) => !dismissed.has(keyOf(notice))),
    dismiss: (notice: Notice) => set(new Set([...getState(), keyOf(notice)])),
    /** 지금 나와 있는 안내가 아닌 기록을 지운다. 안내를 못 읽었을 때는 부르지 않는다. */
    keepOnly(notices: readonly Notice[]) {
      const now = new Set(notices.map(keyOf));
      const kept = [...getState()].filter((key) => now.has(key));
      if (kept.length !== getState().size) set(new Set(kept));
    },
  };
}

export type NoticeDismiss = ReturnType<typeof createNoticeDismiss>;
